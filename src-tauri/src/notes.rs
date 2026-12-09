use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_fs::FsExt;

const SHARING_RETRY_ATTEMPTS: usize = 12;
const SHARING_RETRY_DELAY: Duration = Duration::from_millis(30);

fn is_sharing_violation(err: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        err.raw_os_error() == Some(32)
    }
    #[cfg(not(windows))]
    {
        let _ = err;
        false
    }
}

fn retry_sharing_violation<T>(mut op: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for attempt in 0..SHARING_RETRY_ATTEMPTS {
        match op() {
            Ok(val) => return Ok(val),
            Err(err) if is_sharing_violation(&err) && attempt + 1 < SHARING_RETRY_ATTEMPTS => {
                std::thread::sleep(SHARING_RETRY_DELAY);
            }
            Err(err) => return Err(err),
        }
    }
    unreachable!()
}

static TEMP_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub struct NoteStore(Mutex<()>);

fn check_note_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    let ext = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if !["md", "markdown", "txt", "tex"].iter().any(|allowed| ext.eq_ignore_ascii_case(allowed)) {
        return Err("Not a Markdown, LaTeX, or text file".into());
    }
    if !app.fs_scope().is_allowed(path) {
        return Err("File is outside the selected folders and files".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn read_note(app: AppHandle, path: String) -> Result<String, String> {
    let path = Path::new(&path);
    check_note_path(&app, path)?;
    fs::read_to_string(path).map_err(|err| err.to_string())
}

fn save_if_unchanged(path: &Path, expected: &str, content: &str) -> Result<bool, String> {
    let mut options = OpenOptions::new();
    options.read(true);
    // Allow concurrent readers (Tectonic, search indexer) while preventing other writers from changing the file.
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0x00000001 | 0x00000004);
    }
    let mut original = retry_sharing_violation(|| options.open(path)).map_err(|err| err.to_string())?;
    let metadata = original.metadata().map_err(|err| err.to_string())?;
    let mut current = String::new();
    original.read_to_string(&mut current).map_err(|err| err.to_string())?;
    if current != expected {
        return Ok(false);
    }
    if metadata.permissions().readonly() {
        return Err("The file is read-only".into());
    }

    let parent = path.parent().ok_or("File has no parent directory")?;
    let temp = parent.join(format!(
        ".syntex-note-{}-{}.tmp",
        std::process::id(),
        TEMP_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|err| err.to_string())?;
    let result = (|| {
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::set_permissions(&temp, metadata.permissions())?;
        drop(file);
        retry_sharing_violation(|| fs::rename(&temp, path))?;
        Ok::<(), std::io::Error>(())
    })();
    if let Err(err) = result {
        if temp.exists() {
            if let Err(cleanup) = fs::remove_file(&temp) {
                return Err(format!("{err}; could not remove temporary file: {cleanup}"));
            }
        }
        return Err(err.to_string());
    }
    Ok(true)
}

#[tauri::command]
pub async fn save_note(
    app: AppHandle,
    store: State<'_, NoteStore>,
    latex: State<'_, crate::latex::LatexState>,
    path: String,
    expected: String,
    content: String,
) -> Result<bool, String> {
    let path = Path::new(&path);
    check_note_path(&app, path)?;
    if path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("tex")) {
        latex.cancel_compile(path);
    }
    let _guard = store.0.lock().map_err(|err| err.to_string())?;
    save_if_unchanged(path, &expected, &content)
}

#[tauri::command]
pub async fn read_note_image(app: AppHandle, note_path: String, source: String) -> Result<Vec<u8>, String> {
    let note = Path::new(&note_path);
    check_note_path(&app, note)?;
    let source = Path::new(&source);
    if source.is_absolute() {
        return Err("Image path must be relative to the note".into());
    }
    let parent = note.parent().ok_or("Note has no parent directory")?;
    let image = fs::canonicalize(parent.join(source)).map_err(|err| err.to_string())?;
    let note_dir = fs::canonicalize(parent).map_err(|err| err.to_string())?;
    if !image.starts_with(&note_dir) && !app.fs_scope().is_allowed(&image) {
        return Err("Image is outside the note folder and open workspaces".into());
    }
    let extension = image.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    if !["png", "jpg", "jpeg", "gif", "webp", "bmp"].iter().any(|allowed| extension.eq_ignore_ascii_case(allowed)) {
        return Err("Unsupported image format".into());
    }
    fs::read(image).map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_only_if_disk_content_matches_and_preserves_existing_file_on_conflict() {
        let path = std::env::temp_dir().join(format!("syntex-note-test-{}.md", std::process::id()));
        fs::write(&path, "original\r\n").unwrap();
        assert!(save_if_unchanged(&path, "original\r\n", "edited\r\n").unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), "edited\r\n");
        fs::write(&path, "external").unwrap();
        assert!(!save_if_unchanged(&path, "edited\r\n", "my draft").unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
        fs::remove_file(path).unwrap();
    }
}
