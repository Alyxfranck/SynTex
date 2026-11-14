use notify_debouncer_mini::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, DebouncedEvent, Debouncer,
};
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_fs::FsExt;

const WATCH_DEBOUNCE: Duration = Duration::from_millis(300);

/// Folders the user picked in this session. Every path coming from the
/// webview is checked against them before it is listed or watched.
#[derive(Default)]
pub struct WorkspaceState {
    roots: Mutex<Vec<PathBuf>>,
    watcher: Mutex<Option<Debouncer<RecommendedWatcher>>>,
    dialog_open: AtomicBool,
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
    path: String,
    name: String,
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

fn file_kind(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    match ext.as_str() {
        "pdf" => Some("pdf"),
        "md" | "markdown" | "txt" => Some("markdown"),
        _ => None,
    }
}

fn ensure_in_workspace(state: &WorkspaceState, path: &str) -> Result<PathBuf, String> {
    let canonical = fs::canonicalize(path).map_err(|err| err.to_string())?;
    let roots = state.roots.lock().map_err(|err| err.to_string())?;
    if roots.iter().any(|root| canonical.starts_with(root)) {
        Ok(canonical)
    } else {
        Err("Path is outside the opened folders".to_string())
    }
}

#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceState>,
) -> Result<Option<Workspace>, String> {
    let Some(_guard) = DialogGuard::acquire(&state.dialog_open) else {
        return Ok(None);
    };
    // rfd directly, as the original Viewer did: the dialog plugin builds the dialog on the main UI thread first.
    // Parenting it to the window makes it modal, so the app can't be clicked while it is open.
    let Some(picked) = rfd::AsyncFileDialog::new().set_parent(&window).pick_folder().await else {
        return Ok(None);
    };
    let path = picked.path().to_path_buf();
    let canonical = fs::canonicalize(&path).map_err(|err| err.to_string())?;

    app.fs_scope()
        .allow_directory(&path, true)
        .map_err(|err| err.to_string())?;

    {
        let mut roots = state.roots.lock().map_err(|err| err.to_string())?;
        if !roots.contains(&canonical) {
            roots.push(canonical);
        }
    }

    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    Ok(Some(Workspace {
        path: path.to_string_lossy().to_string(),
        name,
    }))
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
        .add_filter("Documents", &["pdf", "md", "markdown", "txt"])
        .add_filter("PDF Files", &["pdf"])
        .add_filter("Markdown & Text", &["md", "markdown", "txt"])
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

fn changed_dirs(events: &[DebouncedEvent]) -> Vec<String> {
    let dirs: BTreeSet<String> = events
        .iter()
        .filter_map(|event| event.path.parent())
        .map(|dir| dir.to_string_lossy().to_string())
        .collect();
    dirs.into_iter().collect()
}

/// Watches the folder recursively and emits `workspace-changed` with the
/// folders whose contents changed. Replaces any previous watcher.
#[tauri::command]
pub async fn watch_workspace(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    path: String,
) -> Result<(), String> {
    ensure_in_workspace(&state, &path)?;

    let emitter = app.clone();
    let mut debouncer = new_debouncer(WATCH_DEBOUNCE, move |result: DebounceEventResult| {
        let Ok(events) = result else { return };
        let dirs = changed_dirs(&events);
        if !dirs.is_empty() {
            let _ = emitter.emit("workspace-changed", WorkspaceChange { dirs });
        }
    })
    .map_err(|err| err.to_string())?;

    debouncer
        .watcher()
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|err| err.to_string())?;

    *state.watcher.lock().map_err(|err| err.to_string())? = Some(debouncer);
    Ok(())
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
        state.roots.lock().unwrap().push(fs::canonicalize(&inside).unwrap());

        assert!(ensure_in_workspace(&state, inside.to_str().unwrap()).is_ok());
        assert!(ensure_in_workspace(&state, outside.to_str().unwrap()).is_err());

        fs::remove_dir_all(&inside).unwrap();
        fs::remove_dir_all(&outside).unwrap();
    }
}
