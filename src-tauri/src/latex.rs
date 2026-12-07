//! Compiling LaTeX (`.tex`) files to PDF using the bundled Tectonic engine.

use regex::Regex;
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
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

fn find_tectonic(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        for candidate in [
            resource_dir.join("resources").join(TECTONIC_BIN),
            resource_dir.join(TECTONIC_BIN),
        ] {
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }

    let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(TECTONIC_BIN);
    if dev_path.is_file() {
        return Ok(dev_path);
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

    let outcome = tauri::async_runtime::spawn_blocking(move || {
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
                run_tectonic(
                    &binary,
                    &tex_for_task,
                    &work_for_task,
                    &cache_for_task,
                    false,
                    single_pass,
                    &counter_for_task,
                    expected_gen,
                )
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
