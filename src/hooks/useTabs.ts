import { useCallback, useRef, useState } from "react";
import { createMarkdownDraftTab, createTab } from "@/lib/tabs";
import { normalizePath } from "@/lib/files";
import { closeInSplit, initialSplitView, openInBesidePane, selectTab, switchInSplit, toggleSplit, type PaneSide } from "@/lib/splitView";
import { loadReadingPosition, saveReadingPosition } from "@/platform/state";
import type { PdfPosition, Tab, TabId, WorkspaceEntry } from "@/core/types";

/** Open tabs, the active one, and the saved reading position of each PDF. */
export function useTabs() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [view, setView] = useState(initialSplitView);
  const latest = useRef({ tabs });
  latest.current = { tabs };

  const activate = useCallback((id: TabId | null) => {
    setView((current) => selectTab(current, id));
  }, []);

  const openFile = useCallback(async (entry: WorkspaceEntry) => {
    const existing = latest.current.tabs.find((tab) => tab.path === entry.path);
    if (existing) {
      activate(existing.id);
      return;
    }
    // Show the tab right away; the saved position loads while the PDF itself is being read.
    setTabs((current) => (current.some((tab) => tab.id === entry.path) ? current : [...current, createTab(entry, null)]));
    activate(entry.path);

    if (entry.kind !== "pdf") return;
    const saved = await loadReadingPosition(entry.path);
    if (!saved) return;
    setTabs((current) =>
      current.map((tab) =>
        tab.id === entry.path && tab.kind === "pdf" && tab.position.savedAt === 0 ? { ...tab, position: saved } : tab,
      ),
    );
  }, [activate]);

  const openFileBeside = useCallback(async (entry: WorkspaceEntry) => {
    const existing = latest.current.tabs.find((tab) => tab.path === entry.path);
    const id = existing ? existing.id : entry.path;
    if (!existing) {
      setTabs((current) => (current.some((tab) => tab.id === entry.path) ? current : [...current, createTab(entry, null)]));
    }
    setView((current) => openInBesidePane(current, id));

    if (entry.kind !== "pdf" || existing) return;
    const saved = await loadReadingPosition(entry.path);
    if (!saved) return;
    setTabs((current) =>
      current.map((tab) =>
        tab.id === entry.path && tab.kind === "pdf" && tab.position.savedAt === 0 ? { ...tab, position: saved } : tab,
      ),
    );
  }, []);

  const newMarkdownTab = useCallback((defaultSaveDirectory: string | null) => {
    const tab = createMarkdownDraftTab(defaultSaveDirectory);
    setTabs((current) => [...current, tab]);
    activate(tab.id);
    return tab.id;
  }, [activate]);

  const saveMarkdownDraft = useCallback((id: TabId, entry: WorkspaceEntry, content: string) => {
    setTabs((current) => current.map((tab) => {
      if (tab.id !== id || tab.kind !== "markdown" || tab.path !== null) return tab;
      if (entry.kind === "latex") {
        return { id: tab.id, kind: "latex", path: entry.path, title: entry.name, content, savedContent: content, mtime: null };
      }
      return { ...tab, path: entry.path, title: entry.name, content, savedContent: content, defaultSaveDirectory: null };
    }));
  }, []);

  const closeTab = useCallback((id: TabId) => {
    const { tabs: current } = latest.current;
    setView((view) => closeInSplit(view, current, id));
    setTabs((tabs) => tabs.filter((tab) => tab.id !== id));
  }, []);

  const syncRenamedPath = useCallback((oldPath: string, newPath: string, newName: string, isDirectory: boolean) => {
    const normalizedOld = normalizePath(oldPath);
    setTabs((current) => current.map((tab) => {
      if (!tab.path) return tab;
      const normalizedTab = normalizePath(tab.path);
      if (!isDirectory && normalizedTab === normalizedOld) {
        return { ...tab, path: newPath, title: newName };
      }
      if (isDirectory && normalizedTab.startsWith(`${normalizedOld}/`)) {
        const suffix = tab.path.slice(oldPath.length);
        return { ...tab, path: `${newPath}${suffix}` };
      }
      return tab;
    }));
  }, []);

  const closeDeletedPath = useCallback((deletedPath: string, isDirectory: boolean) => {
    const normalizedDeleted = normalizePath(deletedPath);
    const matches = (path: string | null) => {
      if (!path) return false;
      const normalized = normalizePath(path);
      return normalized === normalizedDeleted || (isDirectory && normalized.startsWith(`${normalizedDeleted}/`));
    };
    const { tabs: current } = latest.current;
    const toClose = current.filter((tab) => matches(tab.path)).map((tab) => tab.id);
    if (toClose.length === 0) return;
    setView((view) => {
      let nextView = view;
      let remaining = current;
      for (const id of toClose) {
        nextView = closeInSplit(nextView, remaining, id);
        remaining = remaining.filter((tab) => tab.id !== id);
      }
      return nextView;
    });
    setTabs((tabs) => tabs.filter((tab) => !toClose.includes(tab.id)));
  }, []);

  const switchTab = useCallback((step: 1 | -1) => {
    const { tabs: current } = latest.current;
    setView((view) => switchInSplit(view, current, step));
  }, []);

  const toggleSplitView = useCallback(() => {
    const { tabs: current } = latest.current;
    setView((view) => toggleSplit(view, current));
  }, []);

  const focusPane = useCallback((side: PaneSide) => {
    setView((view) => view.focused === side || (side === "right" && !view.split) ? view : { ...view, focused: side });
  }, []);

  /** Remembers the position in memory (for tab switches) and on disk (for the next session). */
  const updatePdfPosition = useCallback((id: TabId, position: PdfPosition) => {
    setTabs((current) => current.map((tab) => (tab.id === id && tab.kind === "pdf" ? { ...tab, position } : tab)));
    void saveReadingPosition(id, position);
  }, []);

  const loadMarkdown = useCallback((id: TabId, content: string) => {
    setTabs((current) => current.map((tab) =>
      tab.id === id && (tab.kind === "markdown" || tab.kind === "latex") ? { ...tab, content, savedContent: content } : tab,
    ));
  }, []);

  const updateMarkdown = useCallback((id: TabId, content: string) => {
    setTabs((current) => current.map((tab) =>
      tab.id === id && (tab.kind === "markdown" || tab.kind === "latex") ? { ...tab, content } : tab,
    ));
  }, []);

  const markMarkdownSaved = useCallback((id: TabId, savedContent: string) => {
    setTabs((current) => current.map((tab) =>
      tab.id === id && (tab.kind === "markdown" || tab.kind === "latex") ? { ...tab, savedContent } : tab,
    ));
  }, []);

  const activeTab = tabs.find((tab) => tab.id === view[view.focused]) ?? null;

  return {
    tabs,
    activeTab,
    view,
    activate,
    focusPane,
    toggleSplitView,
    openFile,
    openFileBeside,
    newMarkdownTab,
    saveMarkdownDraft,
    closeTab,
    syncRenamedPath,
    closeDeletedPath,
    switchTab,
    updatePdfPosition,
    loadMarkdown,
    updateMarkdown,
    markMarkdownSaved,
  };
}
