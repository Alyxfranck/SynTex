# SynTex

SynTex is a desktop workspace for reading PDFs and editing Markdown or text
documents. It is built with Tauri, React, TypeScript, Vite, and PDF.js.

## Screenshots

### PDF workspace

![SynTex PDF workspace](./public/Screenshot%202026-12-02%20153909.png)

Browse folders, open PDFs, view bookmarks, change pages and zoom, and switch to
dark mode for the PDF canvas.

### Split view

![SynTex Markdown and PDF split view](./public/Screenshot%202026-12-02%20154045.png)

Read a PDF and edit a Markdown document side by side, resize the panes, and
switch between open tabs.

## Features

- Open a folder selected through the native Tauri dialog and browse its files.
- Read PDFs with page navigation, zoom controls, and PDF bookmarks.
- Apply a dark-mode inversion filter to PDF pages.
- Edit Markdown or text files with an editing and read-only preview mode.
- Autosave changes and resolve conflicts when a file changes externally.
- Support local images referenced by Markdown notes.
- Use split view to keep two documents visible at the same time.
- Switch tabs with keyboard shortcuts and resize panes with the divider.

Folder access is limited to folders selected in the native dialog. Symlinks are
not shown. External images are not loaded automatically. Files with mixed line
endings must first be converted to consistent LF or CRLF.

Folder access requires the Tauri desktop app; the browser preview only shows the
interface.

## Prerequisites

- [Node.js](https://nodejs.org/) with [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install)
- Tauri platform dependencies for your operating system

Install the project dependencies before running or building it:

```bash
pnpm install
```

## Commands

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Vite frontend development server. |
| `pnpm tauri dev` | Start the SynTex desktop app in development mode. |
| `pnpm build` | Type-check and build the frontend into `dist/`. |
| `pnpm preview` | Preview the built frontend locally. |
| `pnpm tauri build` | Create a release desktop application bundle. |
| `pnpm tauri` | Run a Tauri CLI command. |

For normal desktop development, run:

```bash
pnpm tauri dev
```

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+S` | Save the current document immediately. |
| `Ctrl+D` | Toggle PDF dark mode. |
| `Ctrl+Tab` | Switch to the next open tab. |
| `Ctrl+Shift+Tab` | Switch to the previous open tab. |
| Arrow keys on divider | Resize split view with the keyboard. |

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/)
- [Tauri VS Code extension](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode)
- [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
