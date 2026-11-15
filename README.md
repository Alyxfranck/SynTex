# SynTex

A basic desktop PDF viewer built with Tauri and PDF.js.

Run `pnpm install`, then `pnpm tauri dev`. Choose **Open folder** to browse
folders and PDFs in the sidebar. Select a PDF to read it, use the toolbar to
change pages or zoom, and use Ctrl+D to toggle PDF dark mode.
Folder access is limited to folders selected in the native dialog. Symlinks
are not shown. PDF dark mode applies an inversion filter to page canvases.

Open an existing Markdown or text file to edit it with visual formatting. The
eye button switches to a read-only preview; Markdown markers appear near the
cursor while editing. Changes autosave, and Ctrl+S saves immediately. If the
file changes externally, autosave pauses and offers conflict resolution.
Local images relative to the note are supported; external images are not
loaded automatically. Files with mixed line endings must first be converted to
consistent LF or CRLF.

Use the split-view button or View menu to show two documents side by side.
Click a pane, then choose a tab or open a file to change that pane. Selecting a
tab already visible in the other pane focuses it instead. Drag the divider (or
focus it and use the arrow keys) to resize the panes. Closing split view keeps
the focused document visible; all other tabs remain open.
Use Ctrl+Tab or Ctrl+Shift+Tab to switch between open tabs.

Folder access requires the Tauri desktop app; the browser preview only shows
the interface.

## Development

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
