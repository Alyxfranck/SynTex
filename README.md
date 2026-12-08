# SynTex

SynTex is a desktop workspace for reading PDFs and editing Markdown, LaTeX, or text
documents. It is built with Tauri, React, TypeScript, Vite, PDF.js, and Tectonic.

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

- **PDF Reader** — Page navigation, zoom controls, bookmarks, and a dark-mode inversion filter for PDF pages.
- **LaTeX Editor & Live PDF Compile** — Edit `.tex` files with syntax highlighting and line numbers, compile to PDF with the bundled [Tectonic](https://tectonic-typesetting.github.io/) engine (no TeX Live or MiKTeX install needed), auto-compile on save, `Ctrl+Shift+B` for a full compile, clickable compiler errors that jump to the line, and live side-by-side PDF refresh in split view.
- **Markdown & Text Editor** — Edit and read-only preview modes, local image support, `Ctrl+N` for new notes (defaults to the active workspace), autosave, and conflict resolution for external edits.
- **Workspaces & Split View** — Native folder picker, sidebar views for workspaces, search, and open editors, side-by-side split view with a resizable divider, tab shortcuts, and up to 8 recent workspaces on the home screen.
- **Workspace Search** — Search across open workspaces: file names, Markdown/text contents, and the text inside PDFs (including scanned PDFs with OCR on Windows). Several words match files that contain all of them; use "quotes" for a phrase. Options for match case, whole word, regular expressions, and include/exclude patterns. Results are grouped by file; a note match jumps to its line, and a PDF match opens the page with the match highlighted.

### Good to know

- **Desktop app required**: File and folder access needs the Tauri desktop app; the browser preview only shows the UI.
- **File safety**: Access is limited to folders chosen in the native dialog. Symlinks are hidden, external images are not loaded automatically, and files with mixed line endings must be converted to LF or CRLF first.
- **How search works**: A background worker keeps a local SQLite full-text index (in the app data folder) of the open folders: it scans a folder when it opens, follows the exact file changes reported by the folder watcher, and reads the PDF you just opened first. Searching uses this index, so it stays fast. The search panel shows indexing progress, and results may be incomplete until it finishes. Note search therefore uses saved files only (not unsaved edits) and skips hidden items, symlinks, and text files over 5 MB.
- **Search limits**: Up to 300 results are shown (the panel says when a list is cut off), and a search is stopped after 5 seconds. Searching is case-insensitive unless "Match case" is on. Indexed text of folders you closed stays on disk but is not searched.
- **PDF reading is isolated**: PDFs come from unknown sources, so SynTex reads them with [PDFium](https://pdfium.googlesource.com/pdfium/) in a separate helper process (the app starts itself in a helper mode). A damaged PDF that crashes or hangs PDFium is stopped after a timeout and does not affect the app. PDFs over 500 MB are skipped.
- **Scanned PDFs (OCR)**: PDFs without a text layer are recognized with the text recognition built into Windows (`Windows.Media.Ocr`), after normal indexing is done. It needs an OCR language installed in Windows, reads the first 100 pages of each PDF, and can be turned off with the "Read scanned PDFs (OCR)" checkbox in the search panel. Other platforms have no OCR yet, so scans are only found by file name there. Damaged or password-protected PDFs cannot be searched by content; they are counted in the search panel.
- **PDFium library**: `pnpm fetch:pdfium` downloads a pinned, checksum-verified build from [pdfium-binaries](https://github.com/bblanchon/pdfium-binaries) into `src-tauri/resources/` (not committed). It runs automatically before `pnpm tauri dev` and `pnpm tauri build`, and the library and its licenses are bundled with the app. Run it once yourself before `cargo test`. Only the Windows x64 build has been tested; the script also pins Windows arm64, Linux and macOS builds.
- **LaTeX & Tectonic**: `pnpm fetch:tectonic` downloads a pinned, checksum-verified [Tectonic](https://github.com/tectonic-typesetting/tectonic) binary (`tectonic@0.17.0`) into `src-tauri/resources/` (not committed) and runs automatically before `pnpm tauri dev` and `pnpm tauri build`. Tectonic downloads any needed LaTeX packages on first use and caches them locally; subsequent compiles run offline (`--only-cached`) and reuse intermediate `.aux` files in a hidden app-cache folder so only the final `.pdf` is written next to your `.tex` file.

## Architecture & Tech Stack

SynTex splits the app into a **TypeScript / React frontend** (the interface) and
a **Rust backend** (native file access, folder watching, and saved app state),
connected through Tauri.

![SynTex Architecture](./docs/architecture.svg)

### What is written in what

| Area | Location | Language / Tech | What it does |
| --- | --- | :---: | --- |
| **UI & Views** | `src/components/`, `src/App.tsx` | ![TypeScript](./docs/icons/ts.svg) ![React](./docs/icons/react.svg) | Layout, resizable sidebar, tabs, split view, PDF viewer (PDF.js), Markdown editor (CodeMirror 6 + KaTeX), LaTeX editor. |
| **Styling** | `src/App.css` | ![CSS](./docs/icons/css.svg) ![Tailwind CSS](./docs/icons/tailwind.svg) | Theme colors, typography, layout styling, and PDF dark mode styles. |
| **State & Logic** | `src/hooks/`, `src/lib/`, `src/core/` | ![TypeScript](./docs/icons/ts.svg) | App state hooks, shortcuts, tab and split-view helpers, PDF outline parsing, shared types. |
| **Tauri Bridge** | `src/platform/` | ![TypeScript](./docs/icons/ts.svg) | Typed wrappers that call Rust commands and listen for Tauri events. |
| **Desktop Backend** | `src-tauri/src/` | ![Rust](./docs/icons/rust.svg) ![Tauri](./docs/icons/tauri.svg) | Native file/folder dialogs, file reading/saving, recursive folder watching, Tectonic LaTeX compilation, search index (SQLite) with a background indexer, isolated PDF reading (PDFium) and OCR, saved reading positions and recent workspaces. |
| **App Entry (Web)** | `index.html`, `vite.config.ts` | ![HTML](./docs/icons/html.svg) ![TypeScript](./docs/icons/ts.svg) ![Vite](./docs/icons/vite.svg) | Webview entry page and frontend bundler setup. |
| **Tests** | `tests/` | ![JavaScript](./docs/icons/js.svg) | Automated tests for Markdown editing, LaTeX tabs, PDF outlines, and split view. |
| **Configuration** | `package.json`, `tsconfig*.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` | ![JSON](./docs/icons/json.svg) ![TOML](./docs/icons/toml.svg) | Dependencies, TypeScript compiler settings, Rust crate settings, and Tauri desktop app config. |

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
| `pnpm fetch:pdfium` | Download the pinned PDFium library into `src-tauri/resources/` (needed for PDF search and for `cargo test`). |
| `pnpm fetch:tectonic` | Download the pinned Tectonic LaTeX engine into `src-tauri/resources/` (needed for `.tex` compilation). |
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
| `Ctrl+N` | Create a new Markdown note. |
| `Ctrl+Shift+F` | Open the search view and focus the search box (arrow keys move through results). |
| `Ctrl+S` | Save the current note or `.tex` file (immediately triggers a fast LaTeX compile); for a new note, choose a name and folder. |
| `Ctrl+Shift+B` | Compile the active LaTeX (`.tex`) file and open its PDF in split view. |
| `Ctrl+D` | Toggle PDF dark mode. |
| `Ctrl+Tab` | Switch to the next open tab. |
| `Ctrl+Shift+Tab` | Switch to the previous open tab. |
| Arrow keys on divider | Resize split view with the keyboard. |

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/)
- [Tauri VS Code extension](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode)
- [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
