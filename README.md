# SynTex

A basic desktop PDF viewer built with Tauri and PDF.js.

Run `pnpm install`, then `pnpm tauri dev`. Choose **Open folder** to browse
folders and PDFs in the sidebar. Select a PDF to read it, use the toolbar to
change pages or zoom, and use the sidebar toggle for light or dark mode.
Folder access is limited to folders selected in the native dialog. Symlinks
are not shown. PDF.js applies its page color override in dark mode; image-heavy
or scanned PDFs may not change colors.

Folder access requires the Tauri desktop app; the browser preview only shows
the interface.

## Development

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
