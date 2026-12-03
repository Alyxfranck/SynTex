//! The local search index: one SQLite file with a row per indexed file and the
//! extracted text per page (notes are stored as a single page 0). The text is
//! also kept in an FTS5 table with the trigram tokenizer, so any part of a word
//! can be found quickly.

use rusqlite::{Connection, params};
use std::collections::BTreeMap;
use std::fs;
use std::path::{MAIN_SEPARATOR, Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

const SCHEMA_VERSION: i64 = 2;

/// How a file ended up in the index.
pub const STATUS_OK: &str = "ok";
/// A PDF without a text layer (for example a scan), not recognized (yet).
pub const STATUS_EMPTY: &str = "empty";
/// A PDF whose text came from OCR.
pub const STATUS_OCR: &str = "ocr";
/// A PDF that has no text even after OCR.
pub const STATUS_BLANK: &str = "blank";
pub const STATUS_ERROR: &str = "error";

#[derive(Clone, Debug, PartialEq)]
pub struct FileRow {
    pub kind: String,
    pub size: i64,
    pub mtime: i64,
    pub status: String,
}

#[derive(Default, Debug, PartialEq, Clone, Copy)]
pub struct Counts {
    pub files: usize,
    pub no_text: usize,
    pub failed: usize,
}

pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("search-index.sqlite3"))
        .map_err(|err| err.to_string())
}

fn sql_err(err: rusqlite::Error) -> String {
    err.to_string()
}

fn user_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(sql_err)
}

/// Opens the index, creating or upgrading it when needed. Several connections
/// (the indexer and every search) may do this at the same moment: a database
/// that is already up to date is only opened, and creating it is serialized.
pub fn open_db(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let conn = Connection::open(path).map_err(sql_err)?;
    conn.busy_timeout(Duration::from_secs(10))
        .map_err(sql_err)?;
    if user_version(&conn)? == SCHEMA_VERSION {
        return Ok(conn);
    }
    // Switching to WAL can be refused while another connection is doing the same; it is not essential.
    for _ in 0..20 {
        if conn
            .query_row("PRAGMA journal_mode = WAL", [], |row| {
                row.get::<_, String>(0)
            })
            .is_ok()
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    conn.execute_batch("BEGIN IMMEDIATE").map_err(sql_err)?;
    let created = (|| -> Result<(), String> {
        if user_version(&conn)? == SCHEMA_VERSION {
            return Ok(());
        }
        // The index only holds data that can be rebuilt from the files.
        conn.execute_batch(
            "DROP TABLE IF EXISTS pdf_fts; DROP TABLE IF EXISTS pdf_pages; DROP TABLE IF EXISTS pdf_docs;
             DROP TABLE IF EXISTS pages_fts; DROP TABLE IF EXISTS pages; DROP TABLE IF EXISTS files;
             CREATE TABLE files(
                 path TEXT PRIMARY KEY, kind TEXT NOT NULL, size INTEGER NOT NULL,
                 mtime INTEGER NOT NULL, status TEXT NOT NULL);
             CREATE TABLE pages(
                 id INTEGER PRIMARY KEY, path TEXT NOT NULL, page INTEGER NOT NULL, text TEXT NOT NULL);
             CREATE INDEX pages_path ON pages(path);
             CREATE VIRTUAL TABLE pages_fts USING fts5(
                 text, content='pages', content_rowid='id', tokenize='trigram');
             CREATE TRIGGER pages_ai AFTER INSERT ON pages BEGIN
                 INSERT INTO pages_fts(rowid, text) VALUES (new.id, new.text);
             END;
             CREATE TRIGGER pages_ad AFTER DELETE ON pages BEGIN
                 INSERT INTO pages_fts(pages_fts, rowid, text) VALUES ('delete', old.id, old.text);
             END;",
        )
        .map_err(sql_err)?;
        conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))
            .map_err(sql_err)
    })();
    match created {
        Ok(()) => conn.execute_batch("COMMIT").map_err(sql_err)?,
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK");
            return Err(err);
        }
    }
    Ok(conn)
}

/// `root` followed by a path separator, so `C:\notes` does not also match `C:\notes-old`.
pub fn root_prefix(root: &Path) -> String {
    let mut prefix = root.to_string_lossy().to_string();
    if !prefix.ends_with(MAIN_SEPARATOR) {
        prefix.push(MAIN_SEPARATOR);
    }
    prefix
}

/// SQL that is true for paths below any of the prefixes, and its parameters
/// (a length and the prefix for each). `column` is the path column to test.
pub fn prefix_clause(column: &str, prefixes: &[String]) -> (String, Vec<rusqlite::types::Value>) {
    use rusqlite::types::Value;
    if prefixes.is_empty() {
        return ("0".to_string(), Vec::new());
    }
    let clause = prefixes
        .iter()
        .map(|_| format!("substr({column}, 1, ?) = ?"))
        .collect::<Vec<_>>()
        .join(" OR ");
    let mut values = Vec::new();
    for prefix in prefixes {
        values.push(Value::Integer(prefix.chars().count() as i64));
        values.push(Value::Text(prefix.clone()));
    }
    (format!("({clause})"), values)
}

pub fn known_files(
    conn: &Connection,
    prefixes: &[String],
) -> Result<BTreeMap<String, FileRow>, String> {
    let (clause, values) = prefix_clause("path", prefixes);
    let mut statement = conn
        .prepare(&format!(
            "SELECT path, kind, size, mtime, status FROM files WHERE {clause}"
        ))
        .map_err(sql_err)?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(values), |row| {
            Ok((
                row.get::<_, String>(0)?,
                FileRow {
                    kind: row.get(1)?,
                    size: row.get(2)?,
                    mtime: row.get(3)?,
                    status: row.get(4)?,
                },
            ))
        })
        .map_err(sql_err)?;
    rows.collect::<Result<_, _>>().map_err(sql_err)
}

pub fn file_row(conn: &Connection, path: &str) -> Result<Option<FileRow>, String> {
    let mut statement = conn
        .prepare("SELECT kind, size, mtime, status FROM files WHERE path = ?1")
        .map_err(sql_err)?;
    let mut rows = statement
        .query_map([path], |row| {
            Ok(FileRow {
                kind: row.get(0)?,
                size: row.get(1)?,
                mtime: row.get(2)?,
                status: row.get(3)?,
            })
        })
        .map_err(sql_err)?;
    rows.next().transpose().map_err(sql_err)
}

/// Replaces everything stored for `path` in one transaction.
pub fn store_file(
    conn: &mut Connection,
    path: &str,
    row: &FileRow,
    pages: &[(u32, String)],
) -> Result<(), String> {
    let tx = conn.transaction().map_err(sql_err)?;
    tx.execute("DELETE FROM pages WHERE path = ?1", [path])
        .map_err(sql_err)?;
    {
        let mut insert = tx
            .prepare("INSERT INTO pages(path, page, text) VALUES (?1, ?2, ?3)")
            .map_err(sql_err)?;
        for (page, text) in pages {
            insert.execute(params![path, page, text]).map_err(sql_err)?;
        }
    }
    tx.execute(
        "INSERT INTO files(path, kind, size, mtime, status) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, size = excluded.size,
             mtime = excluded.mtime, status = excluded.status",
        params![path, row.kind, row.size, row.mtime, row.status],
    )
    .map_err(sql_err)?;
    tx.commit().map_err(sql_err)
}

pub fn delete_file(conn: &mut Connection, path: &str) -> Result<(), String> {
    let tx = conn.transaction().map_err(sql_err)?;
    tx.execute("DELETE FROM pages WHERE path = ?1", [path])
        .map_err(sql_err)?;
    tx.execute("DELETE FROM files WHERE path = ?1", [path])
        .map_err(sql_err)?;
    tx.commit().map_err(sql_err)
}

/// Removes every file at or below `prefix` (a folder that was deleted or moved away).
pub fn delete_below(conn: &mut Connection, prefix: &str) -> Result<usize, String> {
    let len = prefix.chars().count() as i64;
    let tx = conn.transaction().map_err(sql_err)?;
    tx.execute(
        "DELETE FROM pages WHERE substr(path, 1, ?1) = ?2",
        params![len, prefix],
    )
    .map_err(sql_err)?;
    let removed = tx
        .execute(
            "DELETE FROM files WHERE substr(path, 1, ?1) = ?2",
            params![len, prefix],
        )
        .map_err(sql_err)?;
    tx.commit().map_err(sql_err)?;
    Ok(removed)
}

/// PDFs waiting for OCR below the given folders.
pub fn pdfs_needing_ocr(conn: &Connection, prefixes: &[String]) -> Result<Vec<String>, String> {
    let (clause, values) = prefix_clause("path", prefixes);
    let mut statement = conn
        .prepare(&format!(
            "SELECT path FROM files WHERE kind = 'pdf' AND status = '{STATUS_EMPTY}' AND {clause} ORDER BY path"
        ))
        .map_err(sql_err)?;
    let rows = statement
        .query_map(rusqlite::params_from_iter(values), |row| {
            row.get::<_, String>(0)
        })
        .map_err(sql_err)?;
    rows.collect::<Result<_, _>>().map_err(sql_err)
}

pub fn counts(conn: &Connection, prefixes: &[String]) -> Result<Counts, String> {
    let (clause, values) = prefix_clause("path", prefixes);
    let mut statement = conn
        .prepare(&format!(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN kind = 'pdf' AND status IN ('{STATUS_EMPTY}', '{STATUS_BLANK}') THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN status = '{STATUS_ERROR}' THEN 1 ELSE 0 END), 0)
             FROM files WHERE {clause}"
        ))
        .map_err(sql_err)?;
    statement
        .query_row(rusqlite::params_from_iter(values), |row| {
            Ok(Counts {
                files: row.get::<_, i64>(0)? as usize,
                no_text: row.get::<_, i64>(1)? as usize,
                failed: row.get::<_, i64>(2)? as usize,
            })
        })
        .map_err(sql_err)
}
