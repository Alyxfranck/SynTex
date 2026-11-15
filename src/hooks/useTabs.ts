import { useCallback, useRef, useState } from "react";
import { createTab } from "@/lib/tabs";
import { closeInSplit, initialSplitView, selectTab, switchInSplit, toggleSplit, type PaneSide } from "@/lib/splitView";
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
    if (latest.current.tabs.some((tab) => tab.id === entry.path)) {
      activate(entry.path);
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

  const closeTab = useCallback((id: TabId) => {
    const { tabs: current } = latest.current;
    setView((view) => closeInSplit(view, current, id));
    setTabs((tabs) => tabs.filter((tab) => tab.id !== id));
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
      tab.id === id && tab.kind === "markdown" ? { ...tab, content, savedContent: content } : tab,
    ));
  }, []);

  const updateMarkdown = useCallback((id: TabId, content: string) => {
    setTabs((current) => current.map((tab) =>
      tab.id === id && tab.kind === "markdown" ? { ...tab, content } : tab,
    ));
  }, []);

  const markMarkdownSaved = useCallback((id: TabId, savedContent: string) => {
    setTabs((current) => current.map((tab) =>
      tab.id === id && tab.kind === "markdown" ? { ...tab, savedContent } : tab,
    ));
  }, []);

  const activeTab = tabs.find((tab) => tab.id === view[view.focused]) ?? null;

  return { tabs, activeTab, view, activate, focusPane, toggleSplitView, openFile, closeTab, switchTab, updatePdfPosition, loadMarkdown, updateMarkdown, markMarkdownSaved };
}
