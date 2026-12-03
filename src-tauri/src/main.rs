// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The app starts itself again to read PDFs in a separate process.
    if let Some(code) = syntex_lib::pdf_extract::run_helper_if_requested() {
        std::process::exit(code);
    }
    syntex_lib::run()
}
