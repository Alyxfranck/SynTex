mod notes;
pub(crate) mod state;
mod workspace;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .manage(workspace::WorkspaceState::default())
        .manage(state::StateStore::default())
        .manage(notes::NoteStore::default())
        .invoke_handler(tauri::generate_handler![
            state::get_recent_workspaces,
            state::remove_recent_workspace,
            state::get_reading_position,
            state::set_reading_position,
            notes::read_note,
            notes::save_note,
            notes::read_note_image,
            workspace::open_workspace,
            workspace::open_recent_workspace,
            workspace::close_workspace,
            workspace::open_file,
            workspace::save_new_note,
            workspace::list_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}
