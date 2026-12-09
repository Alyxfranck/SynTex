mod index_db;
mod indexer;
mod latex;
mod notes;
mod ocr;
pub mod pdf_extract;
mod search;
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
        .manage(latex::LatexState::default())
        .manage(std::sync::Arc::new(indexer::IndexState::default()))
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
            workspace::create_workspace_file,
            workspace::create_workspace_dir,
            workspace::rename_workspace_entry,
            workspace::delete_workspace_entry,
            workspace::duplicate_workspace_file,
            workspace::paste_workspace_entry,
            workspace::list_dir,
            search::search_workspaces,
            indexer::start_search_index,
            indexer::prioritize_search_index,
            indexer::set_pdf_ocr,
            latex::compile_latex,
            latex::synctex_forward,
            latex::synctex_inverse,
            latex::scan_latex_references,
            latex::clear_latex_cache,
            latex::export_latex_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}
