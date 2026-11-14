use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

const STATE_VERSION: u32 = 1;
const MAX_READING_POSITIONS: usize = 500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadingPosition {
    page: u32,
    zoom: f64,
    offset: f64,
    saved_at: u64,
}

/// Everything persisted between sessions. Fields this version doesn't know
/// about are kept in `other`, so newer or older builds never drop each other's data.
#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
struct AppState {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    reading_positions: BTreeMap<String, ReadingPosition>,
    #[serde(flatten)]
    other: Map<String, Value>,
}

/// The state file is loaded on first use and kept in memory afterwards.
#[derive(Default)]
pub struct StateStore {
    state: Mutex<Option<AppState>>,
}

fn load_state(path: &Path) -> AppState {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Writes to a temporary file and renames it over the real one, so a crash
/// mid-write can never leave a half-written state file.
fn save_state(path: &Path, state: &AppState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(state).map_err(|err| err.to_string())?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, bytes).map_err(|err| err.to_string())?;
    fs::rename(&temp, path).map_err(|err| err.to_string())
}

fn prune_positions(state: &mut AppState) {
    if state.reading_positions.len() <= MAX_READING_POSITIONS {
        return;
    }
    let mut by_age: Vec<(String, u64)> = state
        .reading_positions
        .iter()
        .map(|(key, position)| (key.clone(), position.saved_at))
        .collect();
    by_age.sort_by_key(|(_, saved_at)| *saved_at);
    let excess = by_age.len() - MAX_READING_POSITIONS;
    for (key, _) in by_age.into_iter().take(excess) {
        state.reading_positions.remove(&key);
    }
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("state.json"))
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn get_reading_position(
    app: AppHandle,
    store: State<'_, StateStore>,
    key: String,
) -> Result<Option<ReadingPosition>, String> {
    let path = state_path(&app)?;
    let mut guard = store.state.lock().map_err(|err| err.to_string())?;
    let state = guard.get_or_insert_with(|| load_state(&path));
    Ok(state.reading_positions.get(&key).cloned())
}

#[tauri::command]
pub async fn set_reading_position(
    app: AppHandle,
    store: State<'_, StateStore>,
    key: String,
    position: ReadingPosition,
) -> Result<(), String> {
    let path = state_path(&app)?;
    let mut guard = store.state.lock().map_err(|err| err.to_string())?;
    let state = guard.get_or_insert_with(|| load_state(&path));
    state.version = STATE_VERSION;
    state.reading_positions.insert(key, position);
    prune_positions(state);
    save_state(&path, state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("syntex-state-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("state.json")
    }

    fn position(page: u32, saved_at: u64) -> ReadingPosition {
        ReadingPosition { page, zoom: 1.25, offset: -8.5, saved_at }
    }

    #[test]
    fn saved_positions_survive_a_reload_and_unknown_fields_are_kept() {
        let path = temp_file("roundtrip");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{"version":1,"pdfTheme":"dark"}"#).unwrap();

        let mut state = load_state(&path);
        state.reading_positions.insert("c:/a.pdf".into(), position(7, 10));
        save_state(&path, &state).unwrap();

        let reloaded = load_state(&path);
        assert_eq!(reloaded.reading_positions["c:/a.pdf"], position(7, 10));
        assert_eq!(reloaded.other["pdfTheme"], "dark");
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_corrupt_or_missing_file_starts_empty() {
        let path = temp_file("corrupt");
        assert!(load_state(&path).reading_positions.is_empty());

        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{ not json").unwrap();
        assert!(load_state(&path).reading_positions.is_empty());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn only_the_most_recent_positions_are_kept() {
        let mut state = AppState::default();
        for i in 0..(MAX_READING_POSITIONS as u64 + 3) {
            state.reading_positions.insert(format!("f{i}"), position(1, i));
        }
        prune_positions(&mut state);

        assert_eq!(state.reading_positions.len(), MAX_READING_POSITIONS);
        assert!(!state.reading_positions.contains_key("f0"));
        assert!(state.reading_positions.contains_key("f502"));
    }
}
