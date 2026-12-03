//! The background indexer. One worker thread keeps the search index (see
//! `index_db`) current: it reconciles the open folders when they open, follows
//! the exact file changes reported by the folder watchers, reads the PDF the
//! user just opened first, and recognizes scanned PDFs (OCR) when nothing else
//! is waiting. PDFs are read in helper processes (see `pdf_extract`).

use crate::index_db::{
    self, FileRow, STATUS_BLANK, STATUS_EMPTY, STATUS_ERROR, STATUS_OCR, STATUS_OK,
};
use crate::pdf_extract::{self, ExtractError, ExtractMode, Extraction};
use crate::workspace::{self, WorkspaceState};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashSet, VecDeque};
use std::fs;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::Condvar;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

const STATUS_EVENT: &str = "search-index-status";
const MAX_NOTE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_PDF_BYTES: u64 = 500 * 1024 * 1024;
/// More changed paths than this are handled by looking at the whole folder again.
const MAX_CHANGED_PATHS: usize = 2000;
const PUBLISH_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Serialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub running: bool,
    /// Searchable files in the open folders.
    pub total: usize,
    /// Files read in this run (including the ones already done).
    pub pending: usize,
    /// Files read, recognized or removed so far in this run.
    pub updated: usize,
    /// Scanned PDFs waiting for or done with OCR in this run.
    pub ocr_pending: usize,
    pub ocr_done: usize,
    /// PDFs without any text (scans that are not recognized, or blank pages).
    pub no_text: usize,
    pub failed: usize,
    pub ocr_available: bool,
    pub ocr_enabled: bool,
    pub error: Option<String>,
}

#[derive(Default)]
struct Work {
    reconcile: bool,
    changed: Vec<PathBuf>,
    priority: Vec<PathBuf>,
    ocr_refresh: bool,
}

impl Work {
    fn is_empty(&self) -> bool {
        !self.reconcile && !self.ocr_refresh && self.changed.is_empty() && self.priority.is_empty()
    }
}

#[derive(Default)]
pub struct IndexState {
    work: Mutex<Work>,
    wake: Condvar,
    status: Mutex<IndexStatus>,
    started: AtomicBool,
    ocr_enabled: AtomicBool,
}

impl IndexState {
    pub fn snapshot(&self) -> IndexStatus {
        let mut status = self
            .status
            .lock()
            .map(|status| status.clone())
            .unwrap_or_default();
        status.ocr_available = crate::ocr::AVAILABLE;
        status.ocr_enabled = self.ocr_enabled.load(Ordering::SeqCst);
        status
    }

    fn store(&self, status: IndexStatus) {
        if let Ok(mut current) = self.status.lock() {
            *current = status;
        }
    }

    fn request(&self, change: impl FnOnce(&mut Work)) {
        if let Ok(mut work) = self.work.lock() {
            change(&mut work);
            self.wake.notify_one();
        }
    }
}

/// A list of paths to work on without duplicates; urgent paths go to the front.
#[derive(Default)]
struct Queue {
    items: VecDeque<PathBuf>,
    queued: HashSet<PathBuf>,
}

impl Queue {
    fn push_back(&mut self, path: PathBuf) {
        if self.queued.insert(path.clone()) {
            self.items.push_back(path);
        }
    }

    fn push_front(&mut self, path: PathBuf) {
        if !self.queued.insert(path.clone()) {
            self.items.retain(|item| *item != path);
        }
        self.items.push_front(path);
    }

    fn pop(&mut self) -> Option<PathBuf> {
        let path = self.items.pop_front()?;
        self.queued.remove(&path);
        Some(path)
    }

    fn retain(&mut self, keep: impl Fn(&Path) -> bool) {
        self.items.retain(|path| keep(path));
        self.queued.retain(|path| keep(path));
    }

    fn clear(&mut self) {
        self.items.clear();
        self.queued.clear();
    }

    fn len(&self) -> usize {
        self.items.len()
    }

    fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

pub type Extractor<'a> = &'a dyn Fn(ExtractMode, &Path) -> Result<Extraction, ExtractError>;

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Stored(&'static str),
    Unchanged,
    Removed,
    /// The reader itself cannot work (for example no PDFium library); nothing was stored.
    Unavailable(String),
}

fn modified_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// Reads one file into the index unless it is already up to date.
pub fn index_file(
    conn: &mut Connection,
    path: &Path,
    extract: Extractor,
) -> Result<Outcome, String> {
    let key = path.to_string_lossy().to_string();
    let Some(kind) = workspace::file_kind(path) else {
        return Ok(Outcome::Unchanged);
    };
    let Ok(metadata) = fs::metadata(path) else {
        index_db::delete_file(conn, &key)?;
        return Ok(Outcome::Removed);
    };
    let (size, mtime) = (metadata.len() as i64, modified_millis(&metadata));
    if let Some(row) = index_db::file_row(conn, &key)? {
        if row.size == size && row.mtime == mtime && row.kind == kind {
            return Ok(Outcome::Unchanged);
        }
    }
    let row = |status: &str| FileRow {
        kind: kind.to_string(),
        size,
        mtime,
        status: status.to_string(),
    };
    let too_large = metadata.len()
        > if kind == "pdf" {
            MAX_PDF_BYTES
        } else {
            MAX_NOTE_BYTES
        };
    let (status, pages): (&'static str, Vec<(u32, String)>) = if too_large {
        (STATUS_ERROR, Vec::new())
    } else if kind == "pdf" {
        match extract(ExtractMode::Text, path) {
            Ok(extraction) if extraction.pages.is_empty() => (STATUS_EMPTY, Vec::new()),
            Ok(extraction) => (STATUS_OK, extraction.pages),
            Err(ExtractError::Unavailable(message)) => return Ok(Outcome::Unavailable(message)),
            Err(ExtractError::Failed(message)) => {
                eprintln!("Could not index {}: {message}", path.display());
                (STATUS_ERROR, Vec::new())
            }
        }
    } else {
        match fs::read_to_string(path) {
            Ok(text) if text.is_empty() => (STATUS_OK, Vec::new()),
            Ok(text) => (STATUS_OK, vec![(0, text)]),
            Err(_) => (STATUS_ERROR, Vec::new()),
        }
    };
    index_db::store_file(conn, &key, &row(status), &pages)?;
    Ok(Outcome::Stored(status))
}

/// Recognizes the text of a scanned PDF that has no text layer.
pub fn ocr_file(conn: &mut Connection, path: &Path, extract: Extractor) -> Result<Outcome, String> {
    let key = path.to_string_lossy().to_string();
    let Some(row) = index_db::file_row(conn, &key)? else {
        return Ok(Outcome::Removed);
    };
    if row.status != STATUS_EMPTY {
        return Ok(Outcome::Unchanged);
    }
    match extract(ExtractMode::Ocr, path) {
        Ok(extraction) => {
            let status = if extraction.pages.is_empty() {
                STATUS_BLANK
            } else {
                STATUS_OCR
            };
            index_db::store_file(
                conn,
                &key,
                &FileRow {
                    status: status.to_string(),
                    ..row
                },
                &extraction.pages,
            )?;
            Ok(Outcome::Stored(status))
        }
        Err(ExtractError::Unavailable(message)) => Ok(Outcome::Unavailable(message)),
        Err(ExtractError::Failed(message)) => {
            eprintln!("Could not recognize {}: {message}", path.display());
            Ok(Outcome::Unchanged)
        }
    }
}

#[derive(Debug, Default)]
pub struct Plan {
    pub to_index: Vec<PathBuf>,
    pub stale: Vec<String>,
}

/// Compares the supported files below `roots` with the index. Files that are
/// new or changed must be read; entries of files that are gone are stale.
pub fn plan_reconcile(roots: &[PathBuf], known: &BTreeMap<String, FileRow>) -> Plan {
    let prefixes: Vec<String> = roots
        .iter()
        .map(|root| index_db::root_prefix(root))
        .collect();
    let mut plan = Plan::default();
    let mut seen = BTreeSet::new();
    let skipped = workspace::walk_files(roots.to_vec(), |path, _, kind| {
        let key = path.to_string_lossy().to_string();
        seen.insert(key.clone());
        let unchanged = fs::metadata(path).ok().is_some_and(|metadata| {
            known.get(&key).is_some_and(|row| {
                row.size == metadata.len() as i64
                    && row.mtime == modified_millis(&metadata)
                    && row.kind == kind
            })
        });
        if !unchanged {
            plan.to_index.push(path.to_path_buf());
        }
        ControlFlow::Continue(())
    });
    // A folder that could not be read may hide files, so only clean up after a complete walk.
    if skipped == 0 {
        plan.stale = known
            .keys()
            .filter(|path| {
                !seen.contains(*path) && prefixes.iter().any(|prefix| path.starts_with(prefix))
            })
            .cloned()
            .collect();
    }
    plan
}

#[derive(Debug, PartialEq)]
pub enum Change {
    Index(PathBuf),
    ScanFolder(PathBuf),
    Remove(String),
    RemoveBelow(String),
}

fn under_roots(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| path.starts_with(root))
}

fn is_hidden_below_root(path: &Path, roots: &[PathBuf]) -> bool {
    roots
        .iter()
        .find_map(|root| path.strip_prefix(root).ok())
        .is_some_and(|relative| {
            relative
                .components()
                .any(|part| part.as_os_str().to_string_lossy().starts_with('.'))
        })
}

/// What a watcher event for `path` means for the index.
pub fn classify_change(path: &Path, roots: &[PathBuf]) -> Vec<Change> {
    if !under_roots(path, roots)
        || roots.iter().any(|root| root == path)
        || is_hidden_below_root(path, roots)
    {
        return Vec::new();
    }
    match fs::symlink_metadata(path) {
        Err(_) => vec![
            Change::Remove(path.to_string_lossy().to_string()),
            Change::RemoveBelow(index_db::root_prefix(path)),
        ],
        Ok(metadata) if metadata.file_type().is_symlink() => Vec::new(),
        Ok(metadata) if metadata.is_dir() => vec![Change::ScanFolder(path.to_path_buf())],
        Ok(_) if workspace::file_kind(path).is_some() => vec![Change::Index(path.to_path_buf())],
        Ok(_) => Vec::new(),
    }
}

fn library_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(resources) = app.path().resource_dir() {
        dirs.push(resources.join("resources"));
        dirs.push(resources);
    }
    if let Some(parent) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
    {
        dirs.push(parent.join("resources"));
        dirs.push(parent);
    }
    // `tauri dev` runs from the build folder, so also look in the source tree.
    if cfg!(debug_assertions) {
        dirs.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    }
    dirs
}

/// What the worker needs from its surroundings: the app provides it, tests fake it.
pub struct Host {
    pub state: Arc<IndexState>,
    pub db: PathBuf,
    /// Folders to look in for the PDFium library.
    pub lib_dirs: Vec<PathBuf>,
    /// The folders that are open right now.
    pub roots: Box<dyn Fn() -> Vec<PathBuf> + Send>,
    /// Called with every new status.
    pub on_status: Box<dyn Fn(&IndexStatus) + Send>,
}

struct Worker {
    host: Host,
    queue: Queue,
    ocr_queue: Queue,
    batch_done: usize,
    ocr_done: usize,
    ocr_batch: usize,
    error: Option<String>,
    /// Set when PDFium cannot be used; PDFs are skipped (and tried again at the next scan).
    pdf_blocked: bool,
    ocr_blocked: bool,
    last_publish: Instant,
}

impl Worker {
    fn new(host: Host) -> Self {
        Self {
            host,
            queue: Queue::default(),
            ocr_queue: Queue::default(),
            batch_done: 0,
            ocr_done: 0,
            ocr_batch: 0,
            error: None,
            pdf_blocked: false,
            ocr_blocked: false,
            last_publish: Instant::now(),
        }
    }

    fn announce(&self, status: IndexStatus) {
        self.host.state.store(status);
        (self.host.on_status)(&self.host.state.snapshot());
    }

    fn publish(&mut self, conn: &Connection, roots: &[PathBuf], force: bool) {
        if !force && self.last_publish.elapsed() < PUBLISH_INTERVAL {
            return;
        }
        self.last_publish = Instant::now();
        let prefixes: Vec<String> = roots
            .iter()
            .map(|root| index_db::root_prefix(root))
            .collect();
        let counts = index_db::counts(conn, &prefixes).unwrap_or_default();
        let running = !self.queue.is_empty() || !self.ocr_queue.is_empty();
        self.announce(IndexStatus {
            running,
            total: counts.files,
            pending: self.batch_done + self.queue.len(),
            updated: self.batch_done + self.ocr_done,
            ocr_pending: self.ocr_batch,
            ocr_done: self.ocr_done,
            no_text: counts.no_text,
            failed: counts.failed,
            error: self.error.clone(),
            ..IndexStatus::default()
        });
    }

    fn run(mut self) {
        let db = self.host.db.clone();
        let exe = std::env::current_exe().ok();
        let lib_dirs = self.host.lib_dirs.clone();
        let extract = move |mode: ExtractMode, path: &Path| match &exe {
            Some(exe) => {
                let timeout = match mode {
                    ExtractMode::Text => pdf_extract::TEXT_TIMEOUT,
                    ExtractMode::Ocr => pdf_extract::OCR_TIMEOUT,
                };
                pdf_extract::extract_in_child(exe, mode, path, &lib_dirs, timeout)
            }
            None => Err(ExtractError::Unavailable(
                "Could not find the SynTex program file.".to_string(),
            )),
        };
        let mut conn = {
            let mut attempt = 0;
            loop {
                match index_db::open_db(&db) {
                    Ok(conn) => break conn,
                    Err(_) if attempt < 4 => {
                        attempt += 1;
                        std::thread::sleep(Duration::from_millis(250));
                    }
                    Err(err) => {
                        self.error = Some(format!("Could not open the search index: {err}"));
                        self.announce(IndexStatus {
                            error: self.error.clone(),
                            ..IndexStatus::default()
                        });
                        return;
                    }
                }
            }
        };
        let state = self.host.state.clone();
        loop {
            let work = {
                let Ok(mut guard) = state.work.lock() else {
                    return;
                };
                if self.queue.is_empty() && self.ocr_queue.is_empty() {
                    while guard.is_empty() {
                        let Ok(next) = state.wake.wait(guard) else {
                            return;
                        };
                        guard = next;
                    }
                }
                std::mem::take(&mut *guard)
            };
            let roots = (self.host.roots)();
            let prefixes: Vec<String> = roots
                .iter()
                .map(|root| index_db::root_prefix(root))
                .collect();
            let ocr_enabled = state.ocr_enabled.load(Ordering::SeqCst);
            let idle = self.queue.is_empty() && self.ocr_queue.is_empty();
            if idle && !work.is_empty() {
                self.batch_done = 0;
                self.ocr_done = 0;
                self.ocr_batch = 0;
                self.error = None;
            }
            self.apply(&mut conn, &roots, &prefixes, work, ocr_enabled);
            self.queue.retain(|path| under_roots(path, &roots));
            self.ocr_queue.retain(|path| under_roots(path, &roots));

            let mut error = None;
            if let Some(path) = self.queue.pop() {
                let skipped_pdf = self.pdf_blocked && workspace::file_kind(&path) == Some("pdf");
                let outcome = if skipped_pdf {
                    Ok(Outcome::Unchanged)
                } else {
                    index_file(&mut conn, &path, &extract)
                };
                match outcome {
                    Ok(Outcome::Stored(status)) => {
                        self.batch_done += 1;
                        if status == STATUS_EMPTY && ocr_enabled && !self.ocr_blocked {
                            self.ocr_queue.push_back(path);
                            self.ocr_batch += 1;
                        }
                    }
                    Ok(Outcome::Removed) => self.batch_done += 1,
                    Ok(Outcome::Unchanged) => {}
                    Ok(Outcome::Unavailable(message)) => {
                        self.pdf_blocked = true;
                        error = Some(message);
                    }
                    Err(err) => error = Some(format!("Could not update the search index: {err}")),
                }
            } else if ocr_enabled && !self.ocr_blocked {
                if let Some(path) = self.ocr_queue.pop() {
                    match ocr_file(&mut conn, &path, &extract) {
                        Ok(Outcome::Stored(_)) | Ok(Outcome::Removed) => self.ocr_done += 1,
                        Ok(Outcome::Unchanged) => {}
                        Ok(Outcome::Unavailable(message)) => {
                            self.ocr_queue.clear();
                            self.ocr_blocked = true;
                            error = Some(message);
                        }
                        Err(err) => {
                            error = Some(format!("Could not update the search index: {err}"))
                        }
                    }
                }
            } else {
                self.ocr_queue.clear();
            }
            if error.is_some() {
                self.error = error;
            }
            let finished = self.queue.is_empty() && self.ocr_queue.is_empty();
            self.publish(&conn, &roots, finished);
        }
    }

    /// Turns the new requests into queued work.
    fn apply(
        &mut self,
        conn: &mut Connection,
        roots: &[PathBuf],
        prefixes: &[String],
        work: Work,
        ocr_enabled: bool,
    ) {
        if work.reconcile {
            self.ocr_blocked = false;
            self.pdf_blocked = false;
            match index_db::known_files(conn, prefixes) {
                Ok(known) => self.queue_plan(conn, plan_reconcile(roots, &known)),
                Err(err) => self.error = Some(format!("Could not read the search index: {err}")),
            }
        }
        let many = work.changed.len() > MAX_CHANGED_PATHS;
        for path in work.changed.iter().filter(|_| !many) {
            for change in classify_change(path, roots) {
                match change {
                    Change::Index(path) => self.queue.push_back(path),
                    Change::ScanFolder(folder) => {
                        let folder_prefix = [index_db::root_prefix(&folder)];
                        if let Ok(known) = index_db::known_files(conn, &folder_prefix) {
                            self.queue_plan(conn, plan_reconcile(&[folder], &known));
                        }
                    }
                    Change::Remove(key) => {
                        if index_db::delete_file(conn, &key).is_ok() {
                            self.batch_done += 1;
                        }
                    }
                    Change::RemoveBelow(prefix) => {
                        if let Ok(removed) = index_db::delete_below(conn, &prefix) {
                            self.batch_done += removed;
                        }
                    }
                }
            }
        }
        if many {
            if let Ok(known) = index_db::known_files(conn, prefixes) {
                self.queue_plan(conn, plan_reconcile(roots, &known));
            }
        }
        for path in work.priority {
            if under_roots(&path, roots) && workspace::file_kind(&path).is_some() {
                self.queue.push_front(path);
            }
        }
        if (work.reconcile || work.ocr_refresh) && ocr_enabled {
            self.ocr_blocked = false;
            self.ocr_queue.clear();
            if let Ok(paths) = index_db::pdfs_needing_ocr(conn, prefixes) {
                for path in paths {
                    self.ocr_queue.push_back(PathBuf::from(path));
                }
                self.ocr_batch = self.ocr_done + self.ocr_queue.len();
            }
        }
    }

    fn queue_plan(&mut self, conn: &mut Connection, plan: Plan) {
        for stale in plan.stale {
            if index_db::delete_file(conn, &stale).is_ok() {
                self.batch_done += 1;
            }
        }
        for path in plan.to_index {
            self.queue.push_back(path);
        }
    }
}

/// Starts the worker thread once.
fn start_worker(host: Host) {
    if host.state.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let worker = Worker::new(host);
    std::thread::spawn(move || worker.run());
}

/// Called by the folder watchers with the files that changed.
pub fn notify_changed(app: &AppHandle, paths: Vec<PathBuf>) {
    let state = app.state::<Arc<IndexState>>();
    if state.started.load(Ordering::SeqCst) {
        state.request(|work| work.changed.extend(paths));
    }
}

#[tauri::command]
pub fn start_search_index(app: AppHandle, state: State<'_, Arc<IndexState>>) -> IndexStatus {
    let db = match index_db::db_path(&app) {
        Ok(db) => db,
        Err(err) => {
            return IndexStatus {
                error: Some(format!("Search index unavailable: {err}")),
                ..state.snapshot()
            };
        }
    };
    let roots_app = app.clone();
    let status_app = app.clone();
    start_worker(Host {
        state: Arc::clone(&state),
        db,
        lib_dirs: library_dirs(&app),
        roots: Box::new(move || {
            workspace::search_roots(&roots_app.state::<WorkspaceState>()).unwrap_or_default()
        }),
        on_status: Box::new(move |status| {
            if let Err(err) = status_app.emit(STATUS_EVENT, status) {
                eprintln!("Could not emit index status: {err}");
            }
        }),
    });
    state.request(|work| work.reconcile = true);
    state.snapshot()
}

/// Reads this file before the rest, for example because the user just opened it.
#[tauri::command]
pub fn prioritize_search_index(state: State<'_, Arc<IndexState>>, path: String) {
    state.request(|work| work.priority.push(PathBuf::from(path)));
}

#[tauri::command]
pub fn set_pdf_ocr(state: State<'_, Arc<IndexState>>, enabled: bool) {
    state.ocr_enabled.store(enabled, Ordering::SeqCst);
    state.request(|work| work.ocr_refresh = true);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index_db::{known_files, open_db};

    fn test_directory(name: &str) -> PathBuf {
        let nonce = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "syntex-index-{name}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fake_pdf_text(path: &Path) -> Result<Extraction, ExtractError> {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        match name.as_str() {
            "scan.pdf" => Ok(Extraction::default()),
            "broken.pdf" => Err(ExtractError::Failed("damaged".to_string())),
            _ => Ok(Extraction {
                pages: vec![(1, format!("text of {name}"))],
            }),
        }
    }

    #[test]
    fn queue_has_no_duplicates_and_urgent_paths_go_first() {
        let mut queue = Queue::default();
        for name in ["a", "b", "c", "a"] {
            queue.push_back(PathBuf::from(name));
        }
        assert_eq!(queue.len(), 3);
        queue.push_front(PathBuf::from("c"));
        assert_eq!(queue.len(), 3);
        assert_eq!(queue.pop(), Some(PathBuf::from("c")));
        queue.push_front(PathBuf::from("z"));
        assert_eq!(queue.pop(), Some(PathBuf::from("z")));
        queue.retain(|path| path != Path::new("a"));
        assert_eq!(queue.pop(), Some(PathBuf::from("b")));
        assert_eq!(queue.pop(), None);
    }

    #[test]
    fn indexes_notes_and_pdfs_and_skips_unchanged_files() {
        let dir = test_directory("files");
        let mut conn = open_db(&dir.join("index.sqlite3")).unwrap();
        let note = dir.join("note.md");
        fs::write(&note, "# Title\nhello world").unwrap();
        fs::write(dir.join("a.pdf"), b"%PDF").unwrap();
        fs::write(dir.join("scan.pdf"), b"%PDF").unwrap();
        fs::write(dir.join("broken.pdf"), b"%PDF").unwrap();
        let fake = |_: ExtractMode, path: &Path| fake_pdf_text(path);

        assert_eq!(
            index_file(&mut conn, &note, &fake).unwrap(),
            Outcome::Stored(STATUS_OK)
        );
        assert_eq!(
            index_file(&mut conn, &note, &fake).unwrap(),
            Outcome::Unchanged
        );
        assert_eq!(
            index_file(&mut conn, &dir.join("a.pdf"), &fake).unwrap(),
            Outcome::Stored(STATUS_OK)
        );
        assert_eq!(
            index_file(&mut conn, &dir.join("scan.pdf"), &fake).unwrap(),
            Outcome::Stored(STATUS_EMPTY)
        );
        assert_eq!(
            index_file(&mut conn, &dir.join("broken.pdf"), &fake).unwrap(),
            Outcome::Stored(STATUS_ERROR)
        );

        let counts = index_db::counts(&conn, &[index_db::root_prefix(&dir)]).unwrap();
        assert_eq!((counts.files, counts.no_text, counts.failed), (4, 1, 1));

        fs::remove_file(&note).unwrap();
        assert_eq!(
            index_file(&mut conn, &note, &fake).unwrap(),
            Outcome::Removed
        );
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missing_library_is_not_stored_as_a_damaged_pdf() {
        let dir = test_directory("library");
        let mut conn = open_db(&dir.join("index.sqlite3")).unwrap();
        fs::write(dir.join("a.pdf"), b"%PDF").unwrap();
        let unavailable =
            |_: ExtractMode, _: &Path| Err(ExtractError::Unavailable("no library".to_string()));
        let outcome = index_file(&mut conn, &dir.join("a.pdf"), &unavailable).unwrap();
        assert_eq!(outcome, Outcome::Unavailable("no library".to_string()));
        assert!(
            known_files(&conn, &[index_db::root_prefix(&dir)])
                .unwrap()
                .is_empty()
        );
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn scanned_pdfs_get_their_text_from_ocr() {
        let dir = test_directory("ocr");
        let mut conn = open_db(&dir.join("index.sqlite3")).unwrap();
        let scan = dir.join("scan.pdf");
        fs::write(&scan, b"%PDF").unwrap();
        let fake = |mode: ExtractMode, path: &Path| match mode {
            ExtractMode::Text => fake_pdf_text(path),
            ExtractMode::Ocr => Ok(Extraction {
                pages: vec![(2, "recognized words".to_string())],
            }),
        };
        index_file(&mut conn, &scan, &fake).unwrap();
        assert_eq!(
            ocr_file(&mut conn, &scan, &fake).unwrap(),
            Outcome::Stored(STATUS_OCR)
        );
        assert_eq!(
            ocr_file(&mut conn, &scan, &fake).unwrap(),
            Outcome::Unchanged
        );
        let counts = index_db::counts(&conn, &[index_db::root_prefix(&dir)]).unwrap();
        assert_eq!(counts.no_text, 0);
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reconcile_finds_new_changed_and_deleted_files() {
        let dir = test_directory("plan");
        let mut conn = open_db(&dir.join("index.sqlite3")).unwrap();
        let folder = dir.join("docs");
        fs::create_dir_all(folder.join(".hidden")).unwrap();
        fs::write(folder.join("keep.md"), "keep").unwrap();
        fs::write(folder.join("gone.md"), "gone").unwrap();
        fs::write(folder.join(".hidden").join("secret.md"), "secret").unwrap();
        let fake = |_: ExtractMode, path: &Path| fake_pdf_text(path);
        let roots = vec![folder.clone()];
        let prefixes = vec![index_db::root_prefix(&folder)];

        let first = plan_reconcile(&roots, &known_files(&conn, &prefixes).unwrap());
        assert_eq!(first.to_index.len(), 2);
        for path in &first.to_index {
            index_file(&mut conn, path, &fake).unwrap();
        }
        let second = plan_reconcile(&roots, &known_files(&conn, &prefixes).unwrap());
        assert!(second.to_index.is_empty() && second.stale.is_empty());

        fs::remove_file(folder.join("gone.md")).unwrap();
        fs::write(folder.join("keep.md"), "keep, but longer now").unwrap();
        fs::write(folder.join("new.md"), "new").unwrap();
        let third = plan_reconcile(&roots, &known_files(&conn, &prefixes).unwrap());
        assert_eq!(third.to_index.len(), 2);
        assert_eq!(
            third.stale,
            vec![folder.join("gone.md").to_string_lossy().to_string()]
        );
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn watcher_events_are_turned_into_index_changes() {
        let dir = test_directory("changes");
        let roots = vec![dir.clone()];
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("a.md"), "a").unwrap();
        fs::write(dir.join("a.exe"), "a").unwrap();
        fs::write(dir.join(".git").join("b.md"), "b").unwrap();

        assert_eq!(
            classify_change(&dir.join("a.md"), &roots),
            vec![Change::Index(dir.join("a.md"))]
        );
        assert_eq!(
            classify_change(&dir.join("sub"), &roots),
            vec![Change::ScanFolder(dir.join("sub"))]
        );
        assert!(classify_change(&dir.join("a.exe"), &roots).is_empty());
        assert!(classify_change(&dir.join(".git").join("b.md"), &roots).is_empty());
        assert!(classify_change(Path::new("elsewhere.md"), &roots).is_empty());
        let gone = classify_change(&dir.join("old.md"), &roots);
        assert_eq!(gone.len(), 2);
        assert!(matches!(&gone[0], Change::Remove(path) if path.ends_with("old.md")));
        fs::remove_dir_all(dir).unwrap();
    }

    /// Runs the real worker thread and a real folder watcher together.
    #[test]
    fn the_worker_indexes_a_folder_and_follows_file_changes() {
        use notify_debouncer_mini::DebounceEventResult;

        let dir = test_directory("worker");
        let db = dir.join("index.sqlite3");
        let folder = dir.join("docs");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("first.md"), "the first note about apples").unwrap();

        let workspaces = Arc::new(WorkspaceState::default());
        let state = Arc::new(IndexState::default());
        let watcher_state = Arc::clone(&state);
        workspace::add_workspace(&workspaces, &folder, move |result: DebounceEventResult| {
            if let Ok(events) = result {
                watcher_state.request(|work| {
                    work.changed
                        .extend(events.iter().map(|event| event.path.clone()))
                });
            }
        })
        .unwrap();
        let roots = workspace::search_roots(&workspaces).unwrap();
        let roots_workspaces = Arc::clone(&workspaces);
        start_worker(Host {
            state: Arc::clone(&state),
            db: db.clone(),
            lib_dirs: Vec::new(),
            roots: Box::new(move || workspace::search_roots(&roots_workspaces).unwrap_or_default()),
            on_status: Box::new(|_| {}),
        });
        state.request(|work| work.reconcile = true);

        let found = |query: &str| -> Vec<String> {
            crate::search::run_search(&db, &roots, query, &Default::default(), &Default::default())
                .map(|output| output.files.into_iter().map(|file| file.name).collect())
                .unwrap_or_default()
        };
        let wait_for = |what: &str, check: &dyn Fn() -> bool| {
            let started = Instant::now();
            while !check() {
                assert!(
                    started.elapsed() < Duration::from_secs(20),
                    "timed out waiting for: {what}"
                );
                std::thread::sleep(Duration::from_millis(100));
            }
        };

        wait_for("the first scan", &|| found("apples") == vec!["first.md"]);
        wait_for("the final status", &|| {
            let status = state.snapshot();
            !status.running && status.total == 1
        });

        // A new file, an edit and a deletion are picked up from the watcher alone.
        fs::write(folder.join("second.md"), "a second note about pears").unwrap();
        wait_for("the new file", &|| found("pears") == vec!["second.md"]);
        fs::write(folder.join("first.md"), "the first note, now about oranges").unwrap();
        wait_for("the edit", &|| {
            found("oranges") == vec!["first.md"] && found("apples").is_empty()
        });
        fs::remove_file(folder.join("second.md")).unwrap();
        wait_for("the deletion", &|| found("pears").is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
