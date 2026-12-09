//! Compiling LaTeX (`.tex`) files to PDF using the bundled Tectonic engine.

use flate2::read::GzDecoder;
use regex::Regex;
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_fs::FsExt;

const COMPILE_TIMEOUT: Duration = Duration::from_secs(90);

#[cfg(windows)]
const TECTONIC_BIN: &str = "tectonic.exe";
#[cfg(not(windows))]
const TECTONIC_BIN: &str = "tectonic";

/// Tracks the latest compile generation per `.tex` file so stale compiles are killed.
#[derive(Default)]
pub struct LatexState {
    generations: Mutex<HashMap<PathBuf, Arc<AtomicU64>>>,
}

impl LatexState {
    fn next_generation(&self, path: &Path) -> Result<(Arc<AtomicU64>, u64), String> {
        let mut map = self.generations.lock().map_err(|err| err.to_string())?;
        let counter = map
            .entry(path.to_path_buf())
            .or_insert_with(|| Arc::new(AtomicU64::new(0)))
            .clone();
        let generation = counter.fetch_add(1, Ordering::SeqCst) + 1;
        Ok((counter, generation))
    }

    /// Signals any in-flight compile for `path` to stop so it releases the `.tex` file.
    pub fn cancel_compile(&self, path: &Path) {
        if let Ok(map) = self.generations.lock() {
            if let Some(counter) = map.get(path) {
                counter.fetch_add(1, Ordering::SeqCst);
            }
        }
    }
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LatexDiagnostic {
    pub line: Option<u32>,
    pub severity: &'static str,
    pub message: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LatexCompileResult {
    pub ok: bool,
    pub superseded: bool,
    pub pdf_path: Option<String>,
    pub diagnostics: Vec<LatexDiagnostic>,
    pub raw_log: String,
    pub duration_ms: u64,
}

fn check_tex_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    let ext = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if !ext.eq_ignore_ascii_case("tex") {
        return Err("Not a LaTeX (.tex) file.".into());
    }
    if !app.fs_scope().is_allowed(path) {
        return Err("File is outside the selected folders and files.".into());
    }
    Ok(())
}

fn check_executable(path: &Path) -> Result<PathBuf, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            if meta.permissions().mode() & 0o111 == 0 {
                return Err(format!(
                    "Bundled Tectonic at {} is not executable. Reinstall SynTex or run `chmod +x` on it.",
                    path.display()
                ));
            }
        }
    }
    Ok(path.to_path_buf())
}

fn find_tectonic(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        for candidate in [
            resource_dir.join("resources").join(TECTONIC_BIN),
            resource_dir.join(TECTONIC_BIN),
        ] {
            if candidate.is_file() {
                return check_executable(&candidate);
            }
        }
    }

    let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(TECTONIC_BIN);
    if dev_path.is_file() {
        return check_executable(&dev_path);
    }

    // Fallback to a globally installed `tectonic` binary if present on PATH.
    if Command::new(TECTONIC_BIN)
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok()
    {
        return Ok(PathBuf::from(TECTONIC_BIN));
    }

    Err(format!(
        "Tectonic compiler ({TECTONIC_BIN}) not found. Run `pnpm fetch:tectonic` to download it."
    ))
}

fn cache_dir_key(tex_path: &Path) -> String {
    let mut hasher = DefaultHasher::new();
    tex_path.to_string_lossy().to_lowercase().hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn build_cache_dir(app: &AppHandle, tex_path: &Path) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("syntex"));
    let dir = base.join("latex-cache").join(cache_dir_key(tex_path));
    fs::create_dir_all(&dir).map_err(|err| format!("Could not create LaTeX cache folder: {err}"))?;
    Ok(dir)
}

fn needs_network_fallback(log: &str) -> bool {
    let lower = log.to_lowercase();
    lower.contains("not in cache")
        || lower.contains("only-cached")
        || lower.contains("offline")
        || lower.contains("failed to open")
        || lower.contains("cannot find")
        || lower.contains("not found")
        || lower.contains("bundle")
}

fn is_offline_network_error(log: &str) -> bool {
    let lower = log.to_lowercase();
    lower.contains("failed to lookup address")
        || lower.contains("dns error")
        || lower.contains("could not resolve")
        || lower.contains("network is unreachable")
        || lower.contains("connection refused")
        || lower.contains("error sending request")
        || lower.contains("failed to download")
        || lower.contains("could not connect")
        || lower.contains("no such host")
}

fn parse_diagnostics(log: &str) -> Vec<LatexDiagnostic> {
    static FILE_LINE_RE: OnceLock<Regex> = OnceLock::new();
    static TEX_LINE_RE: OnceLock<Regex> = OnceLock::new();

    let file_line_re = FILE_LINE_RE.get_or_init(|| {
        Regex::new(r"^(error|warning):\s+.*?:(\d+):\s*(.+)$").expect("valid regex")
    });
    let tex_line_re = TEX_LINE_RE.get_or_init(|| {
        Regex::new(r"^l\.(\d+)\b").expect("valid regex")
    });

    let mut diagnostics: Vec<LatexDiagnostic> = Vec::new();
    for raw_line in log.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(caps) = file_line_re.captures(trimmed) {
            let severity = if &caps[1] == "error" { "error" } else { "warning" };
            let line = caps[2].parse::<u32>().ok();
            let message = caps[3].trim().to_string();
            diagnostics.push(LatexDiagnostic { line, severity, message });
        } else if let Some(rest) = trimmed.strip_prefix("error:") {
            let message = rest.trim().to_string();
            if !message.is_empty() {
                diagnostics.push(LatexDiagnostic {
                    line: None,
                    severity: "error",
                    message,
                });
            }
        } else if let Some(rest) = trimmed.strip_prefix("warning:") {
            let message = rest.trim().to_string();
            if !message.is_empty() {
                diagnostics.push(LatexDiagnostic {
                    line: None,
                    severity: "warning",
                    message,
                });
            }
        } else if let Some(caps) = tex_line_re.captures(trimmed) {
            if let (Some(line_num), Some(last)) = (caps[1].parse::<u32>().ok(), diagnostics.last_mut()) {
                if last.line.is_none() {
                    last.line = Some(line_num);
                }
            }
        }
    }
    diagnostics
}

enum RunOutcome {
    Finished { ok: bool, log: String },
    Superseded,
}

fn run_tectonic(
    binary: &Path,
    tex_path: &Path,
    work_dir: &Path,
    out_dir: &Path,
    only_cached: bool,
    single_pass: bool,
    counter: &AtomicU64,
    expected_gen: u64,
) -> Result<RunOutcome, String> {
    if counter.load(Ordering::SeqCst) != expected_gen {
        return Ok(RunOutcome::Superseded);
    }

    let mut cmd = Command::new(binary);
    cmd.arg("--color")
        .arg("never")
        .arg("--synctex")
        .arg("--keep-intermediates")
        .arg("--outdir")
        .arg(out_dir);
    if only_cached {
        cmd.arg("--only-cached");
    }
    if single_pass {
        cmd.arg("--reruns").arg("0");
    }
    cmd.arg(tex_path)
        .current_dir(work_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("Could not start Tectonic: {err}"))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_thread = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(mut pipe) = stdout_pipe.take() {
            let _ = pipe.read_to_string(&mut buf);
        }
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(mut pipe) = stderr_pipe.take() {
            let _ = pipe.read_to_string(&mut buf);
        }
        buf
    });

    let started = Instant::now();
    let status = loop {
        if counter.load(Ordering::SeqCst) != expected_gen {
            let _ = child.kill();
            let _ = child.wait();
            let _ = out_thread.join();
            let _ = err_thread.join();
            return Ok(RunOutcome::Superseded);
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() >= COMPILE_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_thread.join();
                    let _ = err_thread.join();
                    return Err("LaTeX compilation timed out after 90 seconds.".into());
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(err) => {
                let _ = child.kill();
                let _ = out_thread.join();
                let _ = err_thread.join();
                return Err(format!("Could not wait for Tectonic: {err}"));
            }
        }
    };

    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    let mut combined = String::new();
    if !stderr.trim().is_empty() {
        combined.push_str(stderr.trim());
    }
    if !stdout.trim().is_empty() {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str(stdout.trim());
    }
    Ok(RunOutcome::Finished {
        ok: status.success(),
        log: combined,
    })
}

#[tauri::command]
pub async fn compile_latex(
    app: AppHandle,
    state: State<'_, LatexState>,
    path: String,
    fast: Option<bool>,
) -> Result<LatexCompileResult, String> {
    let tex_path = PathBuf::from(&path);
    check_tex_path(&app, &tex_path)?;
    let work_dir = tex_path
        .parent()
        .ok_or("LaTeX file has no parent folder.")?
        .to_path_buf();
    let cache_dir = build_cache_dir(&app, &tex_path)?;
    let binary = find_tectonic(&app)?;
    let (counter, expected_gen) = state.next_generation(&tex_path)?;

    let stem = tex_path
        .file_stem()
        .ok_or("LaTeX file has no file name.")?
        .to_os_string();
    let mut aux_name = stem.clone();
    aux_name.push(".aux");
    let has_aux = cache_dir.join(&aux_name).is_file();
    let single_pass = fast.unwrap_or(false) && has_aux;

    let started = Instant::now();
    let tex_for_task = tex_path.clone();
    let work_for_task = work_dir.clone();
    let cache_for_task = cache_dir.clone();
    let counter_for_task = counter.clone();

    let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<RunOutcome, String> {
        // Try offline cache mode first for minimal latency; fall back to online if a new package is needed.
        match run_tectonic(
            &binary,
            &tex_for_task,
            &work_for_task,
            &cache_for_task,
            true,
            single_pass,
            &counter_for_task,
            expected_gen,
        )? {
            RunOutcome::Superseded => Ok(RunOutcome::Superseded),
            RunOutcome::Finished { ok: true, log } => Ok(RunOutcome::Finished { ok: true, log }),
            RunOutcome::Finished { ok: false, log } if needs_network_fallback(&log) => {
                match run_tectonic(
                    &binary,
                    &tex_for_task,
                    &work_for_task,
                    &cache_for_task,
                    false,
                    single_pass,
                    &counter_for_task,
                    expected_gen,
                )? {
                    RunOutcome::Finished { ok: false, log: net_log }
                        if is_offline_network_error(&net_log) =>
                    {
                        Err("First LaTeX compile needs an internet connection to download packages. Once cached, compiling works offline.".into())
                    }
                    other => Ok(other),
                }
            }
            RunOutcome::Finished { ok: false, log } => Ok(RunOutcome::Finished { ok: false, log }),
        }
    })
    .await
    .map_err(|err| format!("Compile task failed: {err}"))??;

    let duration_ms = started.elapsed().as_millis() as u64;
    let (ok, raw_log) = match outcome {
        RunOutcome::Superseded => {
            return Ok(LatexCompileResult {
                ok: false,
                superseded: true,
                pdf_path: None,
                diagnostics: Vec::new(),
                raw_log: String::new(),
                duration_ms,
            });
        }
        RunOutcome::Finished { ok, log } => (ok, log),
    };

    let diagnostics = parse_diagnostics(&raw_log);
    let mut pdf_name = stem.clone();
    pdf_name.push(".pdf");
    let cached_pdf = cache_dir.join(&pdf_name);
    let target_pdf = tex_path.with_extension("pdf");

    if ok && cached_pdf.is_file() {
        fs::copy(&cached_pdf, &target_pdf)
            .map_err(|err| format!("Could not write compiled PDF: {err}"))?;
    }

    let pdf_path = if target_pdf.is_file() {
        if let Err(err) = app.fs_scope().allow_file(&target_pdf) {
            eprintln!("Could not allow compiled PDF in fs scope: {err}");
        }
        Some(target_pdf.to_string_lossy().to_string())
    } else {
        None
    };

    Ok(LatexCompileResult {
        ok: ok && pdf_path.is_some(),
        superseded: false,
        pdf_path,
        diagnostics,
        raw_log,
        duration_ms,
    })
}

// ---------- SyncTeX (forward & inverse) ----------

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncTexForwardResult {
    pub page: u32,
    pub x: f64,
    pub y: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncTexInverseResult {
    pub tex_path: String,
    pub line: u32,
}

#[derive(Debug, Clone)]
struct SyncTexNode {
    tag: u32,
    line: u32,
    page: u32,
    x: f64,
    y: f64,
}

#[derive(Debug, Default)]
struct SyncTexData {
    inputs: HashMap<u32, PathBuf>,
    nodes: Vec<SyncTexNode>,
}

fn normalize_cmp_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = resolved.to_string_lossy().replace('\\', "/");
    let stripped = s.strip_prefix("//?/").unwrap_or(&s);
    if cfg!(windows) {
        stripped.to_lowercase()
    } else {
        stripped.to_string()
    }
}

fn parse_synctex_content(text: &str, base_dir: &Path) -> SyncTexData {
    let mut data = SyncTexData::default();
    let mut unit: f64 = 1.0;
    let mut magnification: f64 = 1000.0;
    let mut page: u32 = 0;

    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("Unit:") {
            if let Ok(v) = rest.trim().parse::<f64>() {
                if v > 0.0 {
                    unit = v;
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("Magnification:") {
            if let Ok(v) = rest.trim().parse::<f64>() {
                if v > 0.0 {
                    magnification = v;
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("Input:") {
            if let Some((tag_str, path_str)) = rest.split_once(':') {
                if let Ok(tag) = tag_str.trim().parse::<u32>() {
                    let raw_path = PathBuf::from(path_str.trim());
                    let resolved = if raw_path.is_absolute() {
                        raw_path
                    } else {
                        base_dir.join(raw_path)
                    };
                    data.inputs.insert(tag, resolved);
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix('{') {
            if let Ok(p) = rest.trim().parse::<u32>() {
                page = p;
            }
            continue;
        }
        if line.starts_with('}') {
            continue;
        }
        if page == 0 {
            continue;
        }
        let first = line.as_bytes()[0];
        if !matches!(first, b'x' | b'h' | b'v' | b'k' | b'g' | b'(' | b'[') {
            continue;
        }
        // Format: <kind><tag>,<line>[,<col>]:<h>,<v>[:<W>,<H>,<D>]
        let body = &line[1..];
        let Some((lhs, rhs)) = body.split_once(':') else {
            continue;
        };
        let mut lhs_parts = lhs.split(',');
        let Some(tag) = lhs_parts.next().and_then(|s| s.parse::<u32>().ok()) else {
            continue;
        };
        let Some(src_line) = lhs_parts.next().and_then(|s| s.parse::<u32>().ok()) else {
            continue;
        };
        if src_line == 0 {
            continue;
        }
        let coords = rhs.split(':').next().unwrap_or("");
        let mut coord_parts = coords.split(',');
        let Some(h_raw) = coord_parts.next().and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        let Some(v_raw) = coord_parts.next().and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        let scale = (magnification / 1000.0) * (unit / 65536.0);
        data.nodes.push(SyncTexNode {
            tag,
            line: src_line,
            page,
            x: h_raw * scale,
            y: v_raw * scale,
        });
    }
    data
}

fn load_synctex_for_main(app: &AppHandle, main_tex: &Path) -> Result<Option<SyncTexData>, String> {
    let cache_dir = build_cache_dir(app, main_tex)?;
    let work_dir = main_tex.parent().unwrap_or_else(|| Path::new("."));
    let stem = main_tex
        .file_stem()
        .ok_or("LaTeX file has no file name.")?
        .to_os_string();

    let mut gz_name = stem.clone();
    gz_name.push(".synctex.gz");
    let gz_path = cache_dir.join(&gz_name);
    if gz_path.is_file() {
        let file = fs::File::open(&gz_path).map_err(|err| err.to_string())?;
        let mut decoder = GzDecoder::new(file);
        let mut text = String::new();
        decoder.read_to_string(&mut text).map_err(|err| err.to_string())?;
        return Ok(Some(parse_synctex_content(&text, work_dir)));
    }

    let mut plain_name = stem;
    plain_name.push(".synctex");
    let plain_path = cache_dir.join(&plain_name);
    if plain_path.is_file() {
        let text = fs::read_to_string(&plain_path).map_err(|err| err.to_string())?;
        return Ok(Some(parse_synctex_content(&text, work_dir)));
    }

    Ok(None)
}

#[tauri::command]
pub async fn synctex_forward(
    app: AppHandle,
    tex_path: String,
    line: u32,
    main_tex_path: Option<String>,
) -> Result<Option<SyncTexForwardResult>, String> {
    let tex = PathBuf::from(&tex_path);
    check_tex_path(&app, &tex)?;
    let main_tex = main_tex_path.map(PathBuf::from).unwrap_or_else(|| tex.clone());
    check_tex_path(&app, &main_tex)?;

    let Some(data) = load_synctex_for_main(&app, &main_tex)? else {
        return Ok(None);
    };
    let target_norm = normalize_cmp_path(&tex);
    let matching_tags: BTreeSet<u32> = data
        .inputs
        .iter()
        .filter(|(_, p)| normalize_cmp_path(p) == target_norm)
        .map(|(tag, _)| *tag)
        .collect();
    if matching_tags.is_empty() {
        return Ok(None);
    }

    let best = data
        .nodes
        .iter()
        .filter(|node| matching_tags.contains(&node.tag))
        .min_by_key(|node| node.line.abs_diff(line));

    Ok(best.map(|node| SyncTexForwardResult {
        page: node.page,
        x: node.x,
        y: node.y,
    }))
}

#[tauri::command]
pub async fn synctex_inverse(
    app: AppHandle,
    pdf_path: String,
    page: u32,
    x: f64,
    y: f64,
    main_tex_path: Option<String>,
) -> Result<Option<SyncTexInverseResult>, String> {
    let pdf = PathBuf::from(&pdf_path);
    if !app.fs_scope().is_allowed(&pdf) {
        return Err("PDF is outside the selected folders and files.".into());
    }
    let main_tex = main_tex_path
        .map(PathBuf::from)
        .unwrap_or_else(|| pdf.with_extension("tex"));
    if !main_tex.is_file() {
        return Ok(None);
    }
    check_tex_path(&app, &main_tex)?;

    let Some(data) = load_synctex_for_main(&app, &main_tex)? else {
        return Ok(None);
    };

    let mut best: Option<(&SyncTexNode, f64)> = None;
    for node in data.nodes.iter().filter(|n| n.page == page) {
        let Some(input_path) = data.inputs.get(&node.tag) else {
            continue;
        };
        if !input_path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("tex"))
        {
            continue;
        }
        let dy = node.y - y;
        let dx = node.x - x;
        // Weight vertical proximity more heavily than horizontal proximity for lines of text.
        let dist = dy * dy * 4.0 + dx * dx;
        if best.is_none_or(|(_, best_dist)| dist < best_dist) {
            best = Some((node, dist));
        }
    }

    let Some((node, _)) = best else {
        return Ok(None);
    };
    let Some(path) = data.inputs.get(&node.tag) else {
        return Ok(None);
    };
    if !app.fs_scope().is_allowed(path) {
        return Ok(None);
    }
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.clone());
    let cleaned = resolved
        .to_string_lossy()
        .strip_prefix(r"\\?\")
        .map(str::to_string)
        .unwrap_or_else(|| resolved.to_string_lossy().to_string());
    Ok(Some(SyncTexInverseResult {
        tex_path: cleaned,
        line: node.line,
    }))
}

// ---------- Citations (.bib) & Labels (\label) ----------

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LatexCitation {
    pub key: String,
    pub title: String,
    pub author: String,
    pub year: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LatexLabel {
    pub name: String,
    pub file: String,
    pub line: u32,
}

#[derive(Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LatexReferences {
    pub citations: Vec<LatexCitation>,
    pub labels: Vec<LatexLabel>,
}

fn extract_bib_field(body: &str, field: &str) -> String {
    let pattern = format!(r#"(?is)\b{field}\s*=\s*(?:\{{([^{{}}]*)\}}|"([^"]*)"|(\d+))"#);
    let Ok(re) = Regex::new(&pattern) else {
        return String::new();
    };
    re.captures(body)
        .and_then(|caps| caps.get(1).or(caps.get(2)).or(caps.get(3)))
        .map(|m| m.as_str().split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_default()
}

fn parse_bib_entries(content: &str) -> Vec<LatexCitation> {
    static ENTRY_RE: OnceLock<Regex> = OnceLock::new();
    let entry_re = ENTRY_RE.get_or_init(|| {
        Regex::new(r"(?i)@([a-z]+)\s*\{\s*([^,\s{}]+)\s*,").expect("valid regex")
    });
    let mut results = Vec::new();
    let matches: Vec<_> = entry_re.captures_iter(content).collect();
    for (idx, caps) in matches.iter().enumerate() {
        let entry_type = caps[1].to_lowercase();
        if matches!(entry_type.as_str(), "comment" | "preamble" | "string") {
            continue;
        }
        let key = caps[2].trim().to_string();
        let start = caps.get(0).map(|m| m.end()).unwrap_or(0);
        let end = matches
            .get(idx + 1)
            .and_then(|next| next.get(0))
            .map(|m| m.start())
            .unwrap_or(content.len());
        let body = &content[start..end];
        results.push(LatexCitation {
            key,
            title: extract_bib_field(body, "title"),
            author: extract_bib_field(body, "author"),
            year: extract_bib_field(body, "year"),
        });
    }
    results
}

fn scan_tex_labels_and_deps(
    tex_path: &Path,
    content: &str,
    labels: &mut Vec<LatexLabel>,
    bib_paths: &mut BTreeSet<PathBuf>,
    sub_tex_paths: &mut Vec<PathBuf>,
) {
    static LABEL_RE: OnceLock<Regex> = OnceLock::new();
    static INPUT_RE: OnceLock<Regex> = OnceLock::new();
    static BIB_RE: OnceLock<Regex> = OnceLock::new();

    let label_re = LABEL_RE.get_or_init(|| Regex::new(r"\\label\{([^{}]+)\}").expect("valid regex"));
    let input_re = INPUT_RE.get_or_init(|| Regex::new(r"\\(?:input|include)\{([^{}]+)\}").expect("valid regex"));
    let bib_re = BIB_RE.get_or_init(|| Regex::new(r"\\(?:bibliography|addbibresource)\{([^{}]+)\}").expect("valid regex"));

    let base_dir = tex_path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = tex_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    for (idx, raw_line) in content.lines().enumerate() {
        // Strip comments (ignoring escaped \%)
        let line = raw_line.split('%').next().unwrap_or("");
        for caps in label_re.captures_iter(line) {
            let name = caps[1].trim().to_string();
            if !name.is_empty() {
                labels.push(LatexLabel {
                    name,
                    file: file_name.clone(),
                    line: (idx + 1) as u32,
                });
            }
        }
        for caps in input_re.captures_iter(line) {
            let raw = caps[1].trim();
            let mut candidate = base_dir.join(raw);
            if candidate.extension().is_none() {
                candidate.set_extension("tex");
            }
            if candidate.is_file() {
                sub_tex_paths.push(candidate);
            }
        }
        for caps in bib_re.captures_iter(line) {
            for part in caps[1].split(',') {
                let raw = part.trim();
                if raw.is_empty() {
                    continue;
                }
                let mut candidate = base_dir.join(raw);
                if candidate.extension().is_none() {
                    candidate.set_extension("bib");
                }
                if candidate.is_file() {
                    bib_paths.insert(candidate);
                }
            }
        }
    }
}

#[tauri::command]
pub async fn scan_latex_references(
    app: AppHandle,
    tex_path: String,
    main_tex_path: Option<String>,
) -> Result<LatexReferences, String> {
    let tex = PathBuf::from(&tex_path);
    check_tex_path(&app, &tex)?;

    let mut queue = vec![tex.clone()];
    if let Some(main) = main_tex_path {
        let main_path = PathBuf::from(main);
        if app.fs_scope().is_allowed(&main_path) && main_path.is_file() {
            queue.push(main_path);
        }
    }

    let mut visited = BTreeSet::new();
    let mut labels = Vec::new();
    let mut bib_paths = BTreeSet::new();

    // Also pick up any `.bib` files in the active `.tex` folder.
    if let Some(parent) = tex.parent() {
        if let Ok(entries) = fs::read_dir(parent) {
            for item in entries.flatten() {
                let p = item.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("bib"))
                {
                    bib_paths.insert(p);
                }
            }
        }
    }

    while let Some(current) = queue.pop() {
        let norm = normalize_cmp_path(&current);
        if !visited.insert(norm) || visited.len() > 64 {
            continue;
        }
        if !app.fs_scope().is_allowed(&current) {
            continue;
        }
        let Ok(content) = fs::read_to_string(&current) else {
            continue;
        };
        let mut sub_files = Vec::new();
        scan_tex_labels_and_deps(&current, &content, &mut labels, &mut bib_paths, &mut sub_files);
        queue.extend(sub_files);
    }

    let mut seen_keys = BTreeSet::new();
    let mut citations = Vec::new();
    for bib in bib_paths {
        if !app.fs_scope().is_allowed(&bib) {
            continue;
        }
        if let Ok(content) = fs::read_to_string(&bib) {
            for entry in parse_bib_entries(&content) {
                if seen_keys.insert(entry.key.clone()) {
                    citations.push(entry);
                }
            }
        }
    }

    citations.sort_by(|a, b| a.key.cmp(&b.key));
    labels.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(LatexReferences { citations, labels })
}

// ---------- Cache Cleanup & Export PDF ----------

#[tauri::command]
pub async fn clear_latex_cache(app: AppHandle, path: String) -> Result<(), String> {
    let tex_path = PathBuf::from(&path);
    check_tex_path(&app, &tex_path)?;
    let cache_dir = build_cache_dir(&app, &tex_path)?;
    if cache_dir.is_dir() {
        fs::remove_dir_all(&cache_dir)
            .map_err(|err| format!("Could not clear LaTeX cache: {err}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn export_latex_pdf(
    app: AppHandle,
    window: WebviewWindow,
    pdf_path: String,
) -> Result<Option<String>, String> {
    let source = PathBuf::from(&pdf_path);
    if !app.fs_scope().is_allowed(&source) {
        return Err("PDF is outside the selected folders and files.".into());
    }
    if !source.is_file() {
        return Err("Compiled PDF not found. Compile the document first.".into());
    }
    let default_name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "document.pdf".to_string());

    let Some(picked) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("PDF Document", &["pdf"])
        .set_file_name(&default_name)
        .save_file()
        .await
    else {
        return Ok(None);
    };

    let mut dest = picked.path().to_path_buf();
    if dest.extension().is_none() {
        dest.set_extension("pdf");
    }
    fs::copy(&source, &dest).map_err(|err| format!("Could not export PDF: {err}"))?;
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_file_line_and_tex_line_diagnostics() {
        let log = "\
note: running TeX
warning: paper.tex:12: Overfull \\hbox (2.1pt too wide)
error: Undefined control sequence.
l.42 \\badcommand
";
        let items = parse_diagnostics(log);
        assert_eq!(items.len(), 2);
        assert_eq!(
            items[0],
            LatexDiagnostic {
                line: Some(12),
                severity: "warning",
                message: "Overfull \\hbox (2.1pt too wide)".into(),
            }
        );
        assert_eq!(
            items[1],
            LatexDiagnostic {
                line: Some(42),
                severity: "error",
                message: "Undefined control sequence.".into(),
            }
        );
    }

    #[test]
    fn empty_log_produces_no_diagnostics() {
        assert!(parse_diagnostics("note: Writing paper.pdf\n").is_empty());
    }

    #[test]
    fn detects_when_cached_compile_needs_network_fallback() {
        assert!(needs_network_fallback("error: file `tikz.sty' not found"));
        assert!(needs_network_fallback("error: bundle file is not in cache"));
        assert!(!needs_network_fallback("error: Undefined control sequence.\nl.12 \\foo"));
    }
}
