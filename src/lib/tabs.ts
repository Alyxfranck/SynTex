import { DEFAULT_PDF_POSITION } from "@/core/types";
import type { MarkdownTab, PdfPosition, Tab, TabId, WorkspaceEntry } from "@/core/types";

/** Tabs opened from disk use path ids; new-note tabs keep unique ids after saving. */
export function createTab(entry: WorkspaceEntry, position: PdfPosition | null): Tab {
  if (entry.kind === "markdown") {
    return { id: entry.path, kind: "markdown", path: entry.path, title: entry.name, content: "", savedContent: "", mtime: null };
  }
  if (entry.kind === "latex") {
    return { id: entry.path, kind: "latex", path: entry.path, title: entry.name, content: "", savedContent: "", mtime: null };
  }
  return {
    id: entry.path,
    kind: "pdf",
    path: entry.path,
    title: entry.name,
    position: position ?? DEFAULT_PDF_POSITION,
    hasUnsavedAnnotations: false,
  };
}

export function createMarkdownDraftTab(defaultSaveDirectory: string | null): MarkdownTab {
  return {
    id: `draft:${crypto.randomUUID()}`,
    kind: "markdown",
    path: null,
    title: "Untitled.md",
    defaultSaveDirectory,
    content: "",
    savedContent: "",
    mtime: null,
  };
}

/** The tab to show after closing `closedId`: the one to its left, else the new first tab. */
export function activeAfterClose(tabs: Tab[], closedId: TabId, activeId: TabId | null): TabId | null {
  if (activeId !== closedId) return activeId;
  const index = tabs.findIndex((tab) => tab.id === closedId);
  const remaining = tabs.filter((tab) => tab.id !== closedId);
  return remaining[Math.max(0, index - 1)]?.id ?? null;
}

/** Next (or previous) tab, wrapping around. */
export function adjacentTabId(tabs: Tab[], activeId: TabId | null, step: 1 | -1): TabId | null {
  if (tabs.length === 0) return null;
  const index = tabs.findIndex((tab) => tab.id === activeId);
  if (index === -1) return tabs[step === 1 ? 0 : tabs.length - 1].id;
  return tabs[(index + step + tabs.length) % tabs.length].id;
}
