use crate::state;
use notify_debouncer_mini::{
    DebounceEventHandler, DebounceEventResult, DebouncedEvent, Debouncer, new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_fs::FsExt;

const WATCH_DEBOUNCE: Duration = Duration::from_millis(300);

/// Folders the user picked in this session. Every path coming from the
/// webview is checked against them before it is listed or watched.
#[derive(Default)]
pub struct WorkspaceState {
    roots: Mutex<BTreeMap<PathBuf, OpenWorkspace>>,
    dialog_open: AtomicBool,
}

struct OpenWorkspace {
    path: PathBuf,
    _watcher: Debouncer<RecommendedWatcher>,
}

/// Allows one native file dialog at a time; released when dropped.
struct DialogGuard<'a>(&'a AtomicBool);

impl<'a> DialogGuard<'a> {
    fn acquire(flag: &'a AtomicBool) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Self(flag))
    }
}

impl Drop for DialogGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub(crate) id: String,
    pub(crate) path: String,
    pub(crate) name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceOpenResult {
    workspace: Workspace,
    recent_error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    name: String,
    path: String,
    is_directory: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
}

#[derive(Serialize, Clone)]
struct WorkspaceChange {
    dirs: Vec<String>,
}

pub(crate) fn file_kind(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    match ext.as_str() {
        "pdf" => Some("pdf"),
        "md" | "markdown" | "txt" => Some("markdown"),
        "tex" => Some("latex"),
        _ => None,
    }
}

pub(crate) fn search_roots(state: &WorkspaceState) -> Result<Vec<PathBuf>, String> {
    let roots = state.roots.lock().map_err(|err| err.to_string())?;
    let mut ordered: Vec<_> = roots.iter().collect();
    ordered.sort_by_key(|(canonical, _)| canonical.components().count());
    let mut selected: Vec<&PathBuf> = Vec::new();
    let mut paths = Vec::new();
    for (canonical, workspace) in ordered {
        if selected.iter().any(|root| canonical.starts_with(root)) {
            continue;
        }
        selected.push(canonical);
        paths.push(workspace.path.clone());
    }
    Ok(paths)
}

/// Visits every supported file below `roots` (name and kind are passed along).
/// Hidden entries and symlinks are skipped, like in the folder tree. Returns how
/// many folders or entries could not be read.
pub(crate) fn walk_files(
    roots: Vec<PathBuf>,
    mut visit: impl FnMut(&Path, &str, &'static str) -> ControlFlow<()>,
) -> usize {
    let mut skipped = 0;
    let mut visited = BTreeSet::new();
    let mut pending = roots;
    while let Some(dir) = pending.pop() {
        if !visited.insert(dir.clone()) {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            skipped += 1;
            continue;
        };
        for item in entries {
            let Ok(item) = item else {
                skipped += 1;
                continue;
            };
            let name = item.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(file_type) = item.file_type() else {
                skipped += 1;
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let path = item.path();
            if file_type.is_dir() {
                pending.push(path);
            } else if file_type.is_file() {
                if let Some(kind) = file_kind(&path) {
                    if visit(&path, &name, kind).is_break() {
                        return skipped;
                    }
                }
            }
        }
    }
    skipped
}

fn ensure_in_workspace(state: &WorkspaceState, path: &str) -> Result<PathBuf, String> {
    let canonical = fs::canonicalize(path).map_err(|err| err.to_string())?;
    let roots = state.roots.lock().map_err(|err| err.to_string())?;
    if roots.keys().any(|root| canonical.starts_with(root)) {
        Ok(canonical)
    } else {
        Err("Path is outside the opened folders".to_string())
    }
}

pub(crate) fn add_workspace(
    state: &WorkspaceState,
    path: &Path,
    handler: impl DebounceEventHandler,
) -> Result<Workspace, String> {
    let canonical = fs::canonicalize(path).map_err(|err| err.to_string())?;
    let mut roots = state.roots.lock().map_err(|err| err.to_string())?;
    if !roots.contains_key(&canonical) {
        let mut watcher = new_debouncer(WATCH_DEBOUNCE, handler).map_err(|err| err.to_string())?;
        watcher.watcher().watch(path, RecursiveMode::Recursive).map_err(|err| err.to_string())?;
        roots.insert(canonical.clone(), OpenWorkspace { path: path.to_path_buf(), _watcher: watcher });
    }

    let open = roots.get(&canonical).ok_or("Workspace was not registered")?;
    let name = open.path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| open.path.to_string_lossy().to_string());
    Ok(Workspace {
        id: canonical.to_string_lossy().to_string(),
        path: open.path.to_string_lossy().to_string(),
        name,
    })
}

fn remove_workspace(state: &WorkspaceState, id: &str) -> Result<(), String> {
    let removed = state.roots.lock().map_err(|err| err.to_string())?
        .remove(Path::new(id))
        .ok_or("Workspace is not open")?;
    drop(removed);
    Ok(())
}

fn register_workspace(
    app: &AppHandle,
    state: &WorkspaceState,
    path: &Path,
) -> Result<Workspace, String> {
    app.fs_scope()
        .allow_directory(path, true)
        .map_err(|err| err.to_string())?;

    let emitter = app.clone();
    add_workspace(
        state,
        path,
        move |result: DebounceEventResult| match result {
            Ok(events) => {
                let dirs = changed_dirs(&events);
                if !dirs.is_empty() {
                    if let Err(err) = emitter.emit("workspace-changed", WorkspaceChange { dirs }) {
                        eprintln!("Could not emit workspace change: {err}");
                    }
                }
                crate::indexer::notify_changed(&emitter, events.iter().map(|event| event.path.clone()).collect());
            }
            Err(err) => eprintln!("Workspace watcher error: {err}"),
        },
    )
}

fn open_and_remember_workspace(
    app: &AppHandle,
    workspace_state: &WorkspaceState,
    state_store: &state::StateStore,
    path: &Path,
) -> Result<WorkspaceOpenResult, String> {
    let workspace = register_workspace(app, workspace_state, path)?;
    let recent_error = state::remember_workspace(
        app,
        state_store,
        workspace.id.clone(),
        workspace.path.clone(),
        workspace.name.clone(),
    )
    .err();
    Ok(WorkspaceOpenResult {
        workspace,
        recent_error,
    })
}

#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceState>,
    store: State<'_, state::StateStore>,
) -> Result<Option<WorkspaceOpenResult>, String> {
    let Some(_guard) = DialogGuard::acquire(&state.dialog_open) else {
        return Ok(None);
    };
    // rfd directly, as the original Viewer did: the dialog plugin builds the dialog on the main UI thread first.
    // Parenting it to the window makes it modal, so the app can't be clicked while it is open.
    let Some(picked) = rfd::AsyncFileDialog::new().set_parent(&window).pick_folder().await else {
        return Ok(None);
    };
    let path = picked.path().to_path_buf();
    Ok(Some(open_and_remember_workspace(
        &app, &state, &store, &path,
    )?))
}

#[tauri::command]
pub async fn open_recent_workspace(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    store: State<'_, state::StateStore>,
    id: String,
) -> Result<WorkspaceOpenResult, String> {
    let recent = state::find_recent_workspace(&app, &store, &id)?
        .ok_or_else(|| "This folder is no longer in recent workspaces.".to_string())?;
    let path =
        fs::canonicalize(&recent.path).map_err(|err| format!("Could not reopen folder: {err}"))?;
    if path.to_string_lossy() != recent.id {
        return Err("The folder path no longer matches its saved workspace.".to_string());
    }
    open_and_remember_workspace(&app, &state, &store, &path)
}

#[tauri::command]
pub async fn close_workspace(state: State<'_, WorkspaceState>, id: String) -> Result<(), String> {
    remove_workspace(&state, &id)
}

/// Lets the user pick a single PDF or note, and grants read access to just that file.
#[tauri::command]
pub async fn open_file(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceState>,
) -> Result<Option<WorkspaceEntry>, String> {
    let Some(_guard) = DialogGuard::acquire(&state.dialog_open) else {
        return Ok(None);
    };
    let Some(picked) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("Documents", &["pdf", "md", "markdown", "txt", "tex"])
        .add_filter("PDF Files", &["pdf"])
        .add_filter("Markdown & Text", &["md", "markdown", "txt"])
        .add_filter("LaTeX Files", &["tex"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = picked.path().to_path_buf();
    let kind = file_kind(&path).ok_or("Unsupported file type")?;

    app.fs_scope()
        .allow_file(&path)
        .map_err(|err| err.to_string())?;

    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    Ok(Some(WorkspaceEntry {
        name,
        path: path.to_string_lossy().to_string(),
        is_directory: false,
        kind: Some(kind),
    }))
}

#[tauri::command]
pub async fn save_new_note(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceState>,
    initial_directory: Option<String>,
    content: String,
) -> Result<Option<WorkspaceEntry>, String> {
    let Some(_guard) = DialogGuard::acquire(&state.dialog_open) else {
        return Ok(None);
    };

    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("Markdown, LaTeX and text", &["md", "markdown", "txt", "tex"])
        .set_file_name("Untitled.md");
    if let Some(directory) = initial_directory {
        let canonical = fs::canonicalize(directory).map_err(|err| err.to_string())?;
        let roots = state.roots.lock().map_err(|err| err.to_string())?;
        if !roots.contains_key(&canonical) {
            return Err("The default save folder is not an open workspace.".to_string());
        }
        dialog = dialog.set_directory(canonical);
    }

    let Some(picked) = dialog.save_file().await else {
        return Ok(None);
    };
    let mut path = picked.path().to_path_buf();
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if extension.is_empty() {
        path.set_extension("md");
    } else if !["md", "markdown", "txt", "tex"]
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    {
        return Err("Save the file as a .md, .markdown, .txt, or .tex file.".to_string());
    }

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|err| {
            if err.kind() == std::io::ErrorKind::AlreadyExists {
                "A file with that name already exists. Choose a different name.".to_string()
            } else {
                err.to_string()
            }
        })?;
    let write_result = file.write_all(content.as_bytes()).and_then(|_| file.sync_all());
    drop(file);
    if let Err(err) = write_result {
        if let Err(cleanup) = fs::remove_file(&path) {
            return Err(format!("{err}; could not remove incomplete note: {cleanup}"));
        }
        return Err(err.to_string());
    }
    if let Err(err) = app.fs_scope().allow_file(&path) {
        if let Err(cleanup) = fs::remove_file(&path) {
            return Err(format!("{err}; could not remove unsaved note: {cleanup}"));
        }
        return Err(err.to_string());
    }

    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let kind = file_kind(&path).unwrap_or("markdown");
    Ok(Some(WorkspaceEntry {
        name,
        path: path.to_string_lossy().to_string(),
        is_directory: false,
        kind: Some(kind),
    }))
}

/// Lists one folder level: sub-folders plus supported files. Hidden entries and
/// symlinks are skipped. Sorting is left to the webview.
fn read_entries(path: &str) -> Result<Vec<WorkspaceEntry>, String> {
    let mut entries = Vec::new();
    for item in fs::read_dir(path).map_err(|err| err.to_string())? {
        let Ok(item) = item else { continue };
        let Ok(file_type) = item.file_type() else { continue };
        if file_type.is_symlink() {
            continue;
        }

        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }

        let item_path = item.path();
        let kind = if file_type.is_file() { file_kind(&item_path) } else { None };
        if !file_type.is_dir() && kind.is_none() {
            continue;
        }

        entries.push(WorkspaceEntry {
            name,
            path: item_path.to_string_lossy().to_string(),
            is_directory: file_type.is_dir(),
            kind,
        });
    }
    Ok(entries)
}

#[tauri::command]
pub async fn list_dir(
    state: State<'_, WorkspaceState>,
    path: String,
) -> Result<Vec<WorkspaceEntry>, String> {
    ensure_in_workspace(&state, &path)?;
    read_entries(&path)
}

fn validate_entry_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("Name cannot be empty.".to_string());
    }
    if name.starts_with('.') {
        return Err("Names cannot start with a dot.".to_string());
    }
    if name.contains('/') || name.contains('\\') || name.chars().any(|ch| matches!(ch, '<' | '>' | ':' | '"' | '|' | '?' | '*')) {
        return Err("Name contains invalid characters.".to_string());
    }
    let mut components = Path::new(name).components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(name.to_string()),
        _ => Err("Invalid file or folder name.".to_string()),
    }
}

fn ensure_not_symlink(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    if meta.file_type().is_symlink() {
        return Err("Symlinks are not supported.".to_string());
    }
    Ok(meta)
}

fn is_workspace_root(state: &WorkspaceState, canonical: &Path) -> Result<bool, String> {
    let roots = state.roots.lock().map_err(|err| err.to_string())?;
    Ok(roots.contains_key(canonical))
}

fn entry_from_path(path: &Path, is_directory: bool) -> WorkspaceEntry {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let kind = if is_directory { None } else { file_kind(path) };
    WorkspaceEntry {
        name,
        path: path.to_string_lossy().to_string(),
        is_directory,
        kind,
    }
}

fn emit_dirs_changed(app: &AppHandle, dirs: Vec<&Path>, paths: Vec<PathBuf>) {
    let unique: BTreeSet<String> = dirs
        .into_iter()
        .map(|dir| dir.to_string_lossy().to_string())
        .collect();
    if !unique.is_empty() {
        let _ = app.emit(
            "workspace-changed",
            WorkspaceChange {
                dirs: unique.into_iter().collect(),
            },
        );
    }
    if !paths.is_empty() {
        crate::indexer::notify_changed(app, paths);
    }
}

fn unique_copy_path(target_dir: &Path, original_name: &str, is_directory: bool) -> PathBuf {
    let direct = target_dir.join(original_name);
    if !direct.exists() {
        return direct;
    }
    let (stem, ext) = if is_directory {
        (original_name.to_string(), String::new())
    } else {
        let p = Path::new(original_name);
        let stem = p
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| original_name.to_string());
        let ext = p
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        (stem, ext)
    };
    let first = target_dir.join(format!("{stem} copy{ext}"));
    if !first.exists() {
        return first;
    }
    for index in 2..10_000 {
        let candidate = target_dir.join(format!("{stem} copy {index}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    target_dir.join(format!("{stem} copy {}{ext}", std::process::id()))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir(dst).map_err(|err| err.to_string())?;
    for item in fs::read_dir(src).map_err(|err| err.to_string())? {
        let item = item.map_err(|err| err.to_string())?;
        let file_type = item.file_type().map_err(|err| err.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let target = dst.join(item.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&item.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(item.path(), &target).map_err(|err| err.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn create_workspace_file(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    dir: String,
    name: String,
) -> Result<WorkspaceEntry, String> {
    let dir_canonical = ensure_in_workspace(&state, &dir)?;
    if !dir_canonical.is_dir() {
        return Err("Target is not a folder.".to_string());
    }
    let clean_name = validate_entry_name(&name)?;
    let mut path = PathBuf::from(&dir).join(&clean_name);
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if extension.is_empty() {
        path.set_extension("md");
    } else if !["md", "markdown", "txt", "tex"]
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    {
        return Err("Create a .md, .markdown, .txt, or .tex file.".to_string());
    }
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|err| {
            if err.kind() == std::io::ErrorKind::AlreadyExists {
                "A file with that name already exists.".to_string()
            } else {
                err.to_string()
            }
        })?;
    if path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("tex")) {
        let title = path
            .file_stem()
            .map(|stem| stem.to_string_lossy().replace('_', " "))
            .unwrap_or_else(|| "Untitled".to_string());
        let template = format!(
            "\\documentclass{{article}}\n\\usepackage[utf8]{{inputenc}}\n\\usepackage{{amsmath,amssymb}}\n\n\\title{{{title}}}\n\\date{{}}\n\n\\begin{{document}}\n\\maketitle\n\n\\section{{Introduction}}\n\n\\end{{document}}\n"
        );
        let _ = file.write_all(template.as_bytes());
    }
    drop(file);
    emit_dirs_changed(&app, vec![Path::new(&dir)], vec![path.clone()]);
    Ok(entry_from_path(&path, false))
}

#[tauri::command]
pub async fn create_workspace_dir(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    dir: String,
    name: String,
) -> Result<WorkspaceEntry, String> {
    let dir_canonical = ensure_in_workspace(&state, &dir)?;
    if !dir_canonical.is_dir() {
        return Err("Target is not a folder.".to_string());
    }
    let clean_name = validate_entry_name(&name)?;
    let path = PathBuf::from(&dir).join(&clean_name);
    fs::create_dir(&path).map_err(|err| {
        if err.kind() == std::io::ErrorKind::AlreadyExists {
            "A folder with that name already exists.".to_string()
        } else {
            err.to_string()
        }
    })?;
    emit_dirs_changed(&app, vec![Path::new(&dir)], vec![path.clone()]);
    Ok(entry_from_path(&path, true))
}

#[tauri::command]
pub async fn rename_workspace_entry(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    path: String,
    new_name: String,
) -> Result<WorkspaceEntry, String> {
    let source = PathBuf::from(&path);
    let meta = ensure_not_symlink(&source)?;
    let canonical = ensure_in_workspace(&state, &path)?;
    if is_workspace_root(&state, &canonical)? {
        return Err("Cannot rename a workspace root folder.".to_string());
    }
    let clean_name = validate_entry_name(&new_name)?;
    let parent = source
        .parent()
        .ok_or_else(|| "Item has no parent folder.".to_string())?;
    let target = parent.join(&clean_name);
    let is_directory = meta.is_dir();
    if !is_directory && file_kind(&target).is_none() {
        return Err("File name must end with .pdf, .md, .markdown, .txt, or .tex.".to_string());
    }
    let old_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if old_name == clean_name {
        return Ok(entry_from_path(&source, is_directory));
    }
    let case_only = old_name.eq_ignore_ascii_case(&clean_name);
    if target.exists() && !case_only {
        return Err("An item with that name already exists.".to_string());
    }
    fs::rename(&source, &target).map_err(|err| err.to_string())?;
    emit_dirs_changed(&app, vec![parent], vec![source.clone(), target.clone()]);
    Ok(entry_from_path(&target, is_directory))
}

#[tauri::command]
pub async fn delete_workspace_entry(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    path: String,
) -> Result<(), String> {
    let source = PathBuf::from(&path);
    ensure_not_symlink(&source)?;
    let canonical = ensure_in_workspace(&state, &path)?;
    if is_workspace_root(&state, &canonical)? {
        return Err("Cannot delete a workspace root folder.".to_string());
    }
    let parent = source.parent().map(Path::to_path_buf);
    trash::delete(&source).map_err(|err| err.to_string())?;
    if let Some(parent) = parent {
        emit_dirs_changed(&app, vec![&parent], vec![source]);
    }
    Ok(())
}

#[tauri::command]
pub async fn duplicate_workspace_file(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    path: String,
) -> Result<WorkspaceEntry, String> {
    let source = PathBuf::from(&path);
    let meta = ensure_not_symlink(&source)?;
    if !meta.is_file() {
        return Err("Only files can be duplicated.".to_string());
    }
    ensure_in_workspace(&state, &path)?;
    let parent = source
        .parent()
        .ok_or_else(|| "File has no parent folder.".to_string())?;
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "File has no name.".to_string())?;
    let target = unique_copy_path(parent, &name, false);
    fs::copy(&source, &target).map_err(|err| err.to_string())?;
    emit_dirs_changed(&app, vec![parent], vec![target.clone()]);
    Ok(entry_from_path(&target, false))
}

#[tauri::command]
pub async fn paste_workspace_entry(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    source_path: String,
    target_dir: String,
    mode: String,
) -> Result<WorkspaceEntry, String> {
    if mode != "copy" && mode != "cut" {
        return Err("Paste mode must be 'copy' or 'cut'.".to_string());
    }
    let source = PathBuf::from(&source_path);
    let meta = ensure_not_symlink(&source)?;
    let source_canonical = ensure_in_workspace(&state, &source_path)?;
    let target_dir_canonical = ensure_in_workspace(&state, &target_dir)?;
    if !target_dir_canonical.is_dir() {
        return Err("Destination is not a folder.".to_string());
    }
    let is_directory = meta.is_dir();
    if is_directory && target_dir_canonical.starts_with(&source_canonical) {
        return Err("Cannot paste a folder inside itself.".to_string());
    }
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "Item has no name.".to_string())?;
    let target_dir_path = PathBuf::from(&target_dir);

    if mode == "cut" {
        if is_workspace_root(&state, &source_canonical)? {
            return Err("Cannot move a workspace root folder.".to_string());
        }
        let source_parent = source
            .parent()
            .ok_or_else(|| "Item has no parent folder.".to_string())?;
        if source_parent
            .canonicalize()
            .map(|p| p == target_dir_canonical)
            .unwrap_or(false)
        {
            return Ok(entry_from_path(&source, is_directory));
        }
        let target = target_dir_path.join(&name);
        if target.exists() {
            return Err("An item with that name already exists in the destination folder.".to_string());
        }
        if fs::rename(&source, &target).is_err() {
            if is_directory {
                copy_dir_recursive(&source, &target)?;
                fs::remove_dir_all(&source).map_err(|err| err.to_string())?;
            } else {
                fs::copy(&source, &target).map_err(|err| err.to_string())?;
                fs::remove_file(&source).map_err(|err| err.to_string())?;
            }
        }
        emit_dirs_changed(&app, vec![source_parent, &target_dir_path], vec![source.clone(), target.clone()]);
        Ok(entry_from_path(&target, is_directory))
    } else {
        let target = unique_copy_path(&target_dir_path, &name, is_directory);
        if is_directory {
            copy_dir_recursive(&source, &target)?;
        } else {
            fs::copy(&source, &target).map_err(|err| err.to_string())?;
        }
        emit_dirs_changed(&app, vec![&target_dir_path], vec![target.clone()]);
        Ok(entry_from_path(&target, is_directory))
    }
}

fn changed_dirs(events: &[DebouncedEvent]) -> Vec<String> {
    let dirs: BTreeSet<String> = events
        .iter()
        .filter_map(|event| event.path.parent())
        .map(|dir| dir.to_string_lossy().to_string())
        .collect();
    dirs.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn temp_workspace(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("syntex-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn lists_folders_and_supported_files_only() {
        let dir = temp_workspace("list");
        fs::create_dir(dir.join("sub")).unwrap();
        fs::create_dir(dir.join(".hidden")).unwrap();
        for file in ["a.pdf", "b.MD", "c.txt", "d.png", ".e.pdf"] {
            fs::write(dir.join(file), "x").unwrap();
        }

        let mut found: Vec<(String, bool, Option<&str>)> = read_entries(dir.to_str().unwrap())
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.is_directory, e.kind))
            .collect();
        found.sort();

        assert_eq!(
            found,
            vec![
                ("a.pdf".to_string(), false, Some("pdf")),
                ("b.MD".to_string(), false, Some("markdown")),
                ("c.txt".to_string(), false, Some("markdown")),
                ("sub".to_string(), true, None),
            ]
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reports_the_folder_of_a_change_in_a_nested_folder() {
        let dir = temp_workspace("watch");
        let nested = dir.join("a").join("b");
        fs::create_dir_all(&nested).unwrap();

        let (tx, rx) = mpsc::channel();
        let mut debouncer = new_debouncer(Duration::from_millis(100), tx).unwrap();
        debouncer.watcher().watch(&dir, RecursiveMode::Recursive).unwrap();

        fs::write(nested.join("note.md"), "hello").unwrap();

        let events = rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
        assert!(changed_dirs(&events).contains(&nested.to_string_lossy().to_string()));

        drop(debouncer);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_one_dialog_can_be_open_at_a_time() {
        let flag = AtomicBool::new(false);
        let first = DialogGuard::acquire(&flag);
        assert!(first.is_some());
        assert!(DialogGuard::acquire(&flag).is_none());

        drop(first);
        assert!(DialogGuard::acquire(&flag).is_some());
    }

    #[test]
    fn rejects_paths_outside_opened_folders() {
        let inside = temp_workspace("inside");
        let outside = temp_workspace("outside");
        let state = WorkspaceState::default();
        let (tx, _rx) = mpsc::channel();
        let workspace = add_workspace(&state, &inside, tx).unwrap();

        assert!(ensure_in_workspace(&state, inside.to_str().unwrap()).is_ok());
        assert!(ensure_in_workspace(&state, outside.to_str().unwrap()).is_err());

        remove_workspace(&state, &workspace.id).unwrap();
        fs::remove_dir_all(&inside).unwrap();
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn watches_multiple_roots_and_removes_them_independently() {
        let first = temp_workspace("multi-first");
        let second = temp_workspace("multi-second");
        let first_nested = first.join("nested");
        let second_nested = second.join("nested");
        fs::create_dir_all(&first_nested).unwrap();
        fs::create_dir_all(&second_nested).unwrap();

        let state = WorkspaceState::default();
        let (tx, rx) = mpsc::channel();
        let first_root = add_workspace(&state, &first, tx.clone()).unwrap();
        let second_root = add_workspace(&state, &second, tx.clone()).unwrap();
        let duplicate = add_workspace(&state, &first.join("."), tx).unwrap();
        assert_eq!(first_root.id, duplicate.id);
        assert_eq!(state.roots.lock().unwrap().len(), 2);

        fs::write(first_nested.join("one.pdf"), "a").unwrap();
        fs::write(second_nested.join("two.md"), "b").unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        let mut changed = BTreeSet::new();
        while !changed.contains(&first_nested.to_string_lossy().to_string())
            || !changed.contains(&second_nested.to_string_lossy().to_string())
        {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            let events = rx.recv_timeout(remaining).unwrap().unwrap();
            changed.extend(changed_dirs(&events));
        }
        assert!(changed.contains(&first_nested.to_string_lossy().to_string()));
        assert!(changed.contains(&second_nested.to_string_lossy().to_string()));

        remove_workspace(&state, &first_root.id).unwrap();
        assert!(ensure_in_workspace(&state, first.to_str().unwrap()).is_err());
        assert!(ensure_in_workspace(&state, second.to_str().unwrap()).is_ok());
        let last_file = second_nested.join("three.md");
        fs::write(&last_file, "c").unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            let events = rx.recv_timeout(remaining).unwrap().unwrap();
            if events.iter().any(|event| event.path == last_file) {
                break;
            }
        }

        remove_workspace(&state, &second_root.id).unwrap();
        fs::remove_dir_all(&first).unwrap();
        fs::remove_dir_all(&second).unwrap();
    }

    #[test]
    fn removing_parent_keeps_explicitly_opened_child_authorized() {
        let parent = temp_workspace("overlap");
        let child = parent.join("child");
        fs::create_dir(&child).unwrap();
        let state = WorkspaceState::default();
        let (tx, _rx) = mpsc::channel();
        let parent_root = add_workspace(&state, &parent, tx.clone()).unwrap();
        let child_root = add_workspace(&state, &child, tx).unwrap();

        remove_workspace(&state, &parent_root.id).unwrap();
        assert!(ensure_in_workspace(&state, parent.to_str().unwrap()).is_err());
        assert!(ensure_in_workspace(&state, child.to_str().unwrap()).is_ok());
        remove_workspace(&state, &child_root.id).unwrap();
        fs::remove_dir_all(&parent).unwrap();
    }
}
