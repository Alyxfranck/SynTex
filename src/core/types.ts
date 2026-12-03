
// Core domain types for SynTex. Plain data only: PDF.js documents and editor
// instances live in the feature components, never in these types.

// ---------- Files and workspace ----------

export type FileKind = "pdf" | "markdown";

export type WorkspaceEntry = {
  name: string;
  path: string;
  isDirectory: boolean;
  /** Only set for supported files; directories and other files have no kind. */
  kind?: FileKind;
};

export type Workspace = {
  /** Canonical native identity, used to deduplicate and close this root. */
  id: string;
  path: string;
  name: string;
};

export type RecentWorkspace = Workspace & {
  lastOpenedAt: number;
};

export type WorkspaceOpenResult = {
  workspace: Workspace;
  recentError: string | null;
};

/** Emitted by the native watcher: folders whose contents changed. */
export type WorkspaceChange = {
  dirs: string[];
};

// ---------- PDF theme ----------

/** The app chrome is always black and white; this only recolors PDF pages. */
export type PdfTheme = "light" | "dark";

// ---------- PDF ----------

/**
 * Remembered reading position for one PDF: the most visible page, how far the
 * view is scrolled past that page's top (CSS px at `zoom`), and the zoom.
 */
export type PdfPosition = {
  page: number;
  /** pdf.js scale, 1 = 100%. */
  zoom: number;
  offset: number;
  /** Epoch ms; 0 means nothing was saved for this file yet. */
  savedAt: number;
};

export const DEFAULT_PDF_POSITION: PdfPosition = { page: 1, zoom: 1, offset: 0, savedAt: 0 };

export type PdfOutlineItem = {
  id: string;
  title: string;
  /** 1-based page number, or null when the destination can't be resolved. */
  page: number | null;
  destination: string | unknown[] | null;
  url: string | null;
  children: PdfOutlineItem[];
};

export type PdfSearchState = {
  query: string;
  matchCount: number;
  /** 1-based index of the current match; 0 when there are no matches. */
  currentMatch: number;
};

export type PdfAnnotationTool = "none" | "highlight" | "comment" | "draw";

// ---------- Tabs ----------

export type TabId = string;

type BaseTab = {
  id: TabId;
  /** Absolute path on disk, or null for a new, unsaved note. */
  path: string | null;
  title: string;
};

export type PdfTab = BaseTab & {
  kind: "pdf";
  path: string;
  position: PdfPosition;
  /** True when annotations were added or changed and not yet written to the file. */
  hasUnsavedAnnotations: boolean;
};

export type MarkdownTab = BaseTab & {
  kind: "markdown";
  /** Suggested folder for the first save of an untitled note. */
  defaultSaveDirectory?: string | null;
  /** Current editor text. */
  content: string;
  /** Text last read from or written to disk; used to derive the dirty flag. */
  savedContent: string;
  /** File modification time (ms) when last read or written, to detect external edits. */
  mtime: number | null;
};

export type Tab = PdfTab | MarkdownTab;

// ---------- Panes (split view) ----------

export type PaneId = string;

export type Pane = {
  id: PaneId;
  tabs: Tab[];
  activeTabId: TabId | null;
};

export type SplitDirection = "horizontal" | "vertical";

export type Layout = {
  /** One pane, or two when the view is split. */
  panes: Pane[];
  activePaneId: PaneId;
  splitDirection: SplitDirection;
};

// ---------- Persistence ----------

export const PERSISTED_STATE_VERSION = 1;

/** What is saved between sessions. Reading positions are keyed by file path. */
export type PersistedState = {
  version: typeof PERSISTED_STATE_VERSION;
  pdfTheme: PdfTheme;
  recentWorkspaces: RecentWorkspace[];
  readingPositions: Record<string, PdfPosition>;
};

// ---------- Helpers ----------

export function isMarkdownDirty(tab: MarkdownTab): boolean {
  return tab.content !== tab.savedContent;
}

export function isTabDirty(tab: Tab): boolean {
  return tab.kind === "markdown" ? isMarkdownDirty(tab) : tab.hasUnsavedAnnotations;
}
