import { useCallback, useRef, useState } from "react";
import { activeAfterClose, adjacentTabId, createTab } from "@/lib/tabs";
import { loadReadingPosition, saveReadingPosition } from "@/platform/state";
import type { PdfPosition, Tab, TabId, WorkspaceEntry } from "@/core/types";

/** Open tabs, the active one, and the saved reading position of each PDF. */
export function useTabs() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<TabId | null>(null);
  const latest = useRef({ tabs, activeId });
  latest.current = { tabs, activeId };

  const openFile = useCallback(async (entry: WorkspaceEntry) => {
    if (latest.current.tabs.some((tab) => tab.id === entry.path)) {
      setActiveId(entry.path);
      return;
    }
    // Show the tab right away; the saved position loads while the PDF itself is being read.
    setTabs((current) => (current.some((tab) => tab.id === entry.path) ? current : [...current, createTab(entry, null)]));
    setActiveId(entry.path);

    if (entry.kind !== "pdf") return;
    const saved = await loadReadingPosition(entry.path);
    if (!saved) return;
    setTabs((current) =>
      current.map((tab) =>
        tab.id === entry.path && tab.kind === "pdf" && tab.position.savedAt === 0 ? { ...tab, position: saved } : tab,
      ),
    );
  }, []);

  const closeTab = useCallback((id: TabId) => {
    const { tabs: current, activeId: active } = latest.current;
    setActiveId(activeAfterClose(current, id, active));
    setTabs((tabs) => tabs.filter((tab) => tab.id !== id));
  }, []);

  const switchTab = useCallback((step: 1 | -1) => {
    const { tabs: current, activeId: active } = latest.current;
    setActiveId(adjacentTabId(current, active, step));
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

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;

  return { tabs, activeTab, activate: setActiveId, openFile, closeTab, switchTab, updatePdfPosition, loadMarkdown, updateMarkdown, markMarkdownSaved };
}
