# SynTex Checklist

## PDF

continuous scroll, zoom, search, outline, remembered position, darkmode. annotations ( highlights, comments), 

PDF bookmarks show the active document's embedded outline in the sidebar. Nested
entries can be expanded, and selecting a destination navigates within the PDF.
External outline links open in the system's default application.

### PDF annotation toolbar

- [ ] Add text, highlight, and draw tools.
- [ ] Open a popover when a tool is selected.
- [ ] Offer color and thickness controls for highlighting and drawing.
- [ ] Offer text-specific options, including color and font size.



## Markdown 

open, edit and save, math, and images. 
wysiwyg editor.

Editor decision: CodeMirror 6 edits the original Markdown source directly, with
visual formatting and syntax revealed near the cursor. A separate read-only
preview is available. Notes autosave, with a conflict warning if the file
changes on disk; closing a tab or window waits for pending saves. Initial
support includes headings, inline formatting, lists, tables, KaTeX math and
local images. External images are not loaded automatically. Mixed line endings
must be converted to LF or CRLF before editing.

## Sprint 2: Rich text documents

Add a TipTap (ProseMirror) editor for Word-style documents with a rich-text toolbar. This will be a new file kind and tab type, separate from Markdown. Decide the file format and how it is saved when sprint 2 starts.

## Shared:
 folder tree, tabs, split view, and light/dark theme.

The sidebar supports multiple open workspace folders. Each root can be expanded
or removed independently and is watched recursively for filesystem changes.
Removing a root from the sidebar does not close its open document tabs.

Split view displays two different open documents side by side. The focused pane
controls tab selection, shortcuts and PDF bookmarks. The divider can be
resized with the pointer or keyboard, and closing split view keeps the focused
document visible without closing other tabs.
****

### Structure of ui components 

componntes are in a hierarchical structure, with base components for common UI elements and feature-specific components for PDFs and Markdown.

hooks in a separate directory handle stateful logic and side effects, keeping the UI components focused on rendering.

```text
src/
  components/
    ui/          base shadcn components (button, card)
    layout/      AppShell, TitleBar, Sidebar, TabBar, EmptyState
    workspace/   FileTree, FileTreeItem, FileIcon
    pdf/         PdfViewer
    markdown/    MarkdownEditor
  hooks/         useTabs, useWorkspace, useWorkspaceChanges, useDirectoryEntries,
                 usePdfDocument, usePdfViewer, usePdfTheme, useShortcuts,
                 usePreventPageZoom, useWindowControls
  platform/      typed wrappers around Tauri commands and events
  lib/           pure helpers (paths, sorting, tab logic, class names)
  core/          shared types
src-tauri/src/
  workspace.rs   open file/folder, list folder, recursive watcher (notify)
  state.rs       app state file (reading positions), atomic writes
```

Rules: components only render and call hooks; hooks own state and side effects; only `platform/` talks to Tauri commands.
