
// Core domain types for SynTex. Plain data only: PDF.js documents and editor
// instances live in the feature components, never in these types.

// ---------- Files and workspace ----------

export type FileKind = "pdf" | "markdown" | "latex";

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

export type SearchOptions = {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  /** Comma-separated patterns such as `*.md, notes`; empty means everything. */
  include: string;
  exclude: string;
};

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false, include: "", exclude: "" };

export type WorkspaceSearchHit = {
  /** 1-based line of a note match. */
  line: number | null;
  /** 1-based page of a PDF match. */
  page: number | null;
  preview: string;
  /** The text that matched, used to highlight it in a PDF. */
  matched: string | null;
};

export type WorkspaceSearchFile = {
  name: string;
  path: string;
  kind: FileKind;
  /** The file name itself matches. */
  nameMatch: boolean;
  hits: WorkspaceSearchHit[];
};

/** Progress of the background job that keeps the search index current. */
export type SearchIndexStatus = {
  running: boolean;
  /** Searchable files in the open folders. */
  total: number;
  /** Files to read in the current run, including those already read. */
  pending: number;
  /** Files read, recognized or removed so far in the current run. */
  updated: number;
  ocrPending: number;
  ocrDone: number;
  /** PDFs without any text (scans that are not recognized, or blank). */
  noText: number;
  failed: number;
  ocrAvailable: boolean;
  ocrEnabled: boolean;
  error: string | null;
};

export const EMPTY_SEARCH_INDEX_STATUS: SearchIndexStatus = {
  running: false, total: 0, pending: 0, updated: 0, ocrPending: 0, ocrDone: 0, noText: 0, failed: 0, ocrAvailable: false, ocrEnabled: false, error: null,
};

export type WorkspaceSearchResponse = {
  files: WorkspaceSearchFile[];
  resultCount: number;
  /** Why the list is incomplete, if it is. */
  truncated: string | null;
  index: SearchIndexStatus;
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

// ---------- LaTeX ----------

export type LatexDiagnostic = {
  line: number | null;
  severity: "error" | "warning";
  message: string;
};

export type LatexCompileResult = {
  ok: boolean;
  superseded: boolean;
  pdfPath: string | null;
  diagnostics: LatexDiagnostic[];
  rawLog: string;
  durationMs: number;
};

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

export type LatexTab = BaseTab & {
  kind: "latex";
  path: string;
  content: string;
  savedContent: string;
  mtime: number | null;
};

export type SyncTexForwardResult = {
  page: number;
  x: number;
  y: number;
};

export type SyncTexInverseResult = {
  texPath: string;
  line: number;
};

export type LatexCitation = {
  key: string;
  title: string;
  author: string;
  year: string;
};

export type LatexLabel = {
  name: string;
  file: string;
  line: number;
};

export type LatexReferences = {
  citations: LatexCitation[];
  labels: LatexLabel[];
};

export type LatexOutlineItem = {
  id: string;
  title: string;
  line: number;
  level: number;
  children: LatexOutlineItem[];
};

export type Tab = PdfTab | MarkdownTab | LatexTab;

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

export function isMarkdownDirty(tab: MarkdownTab | LatexTab): boolean {
  return tab.content !== tab.savedContent;
}

export function isTabDirty(tab: Tab): boolean {
  return tab.kind === "pdf" ? tab.hasUnsavedAnnotations : isMarkdownDirty(tab);
}
