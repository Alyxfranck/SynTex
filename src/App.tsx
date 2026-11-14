import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { flushSync } from "react-dom";
import { AppShell } from "@/components/layout/AppShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { Sidebar } from "@/components/layout/Sidebar";
import { TabBar } from "@/components/layout/TabBar";
import { TitleBar } from "@/components/layout/TitleBar";
import { MarkdownEditor } from "@/components/markdown/MarkdownEditor";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { WorkspaceChangesContext } from "@/hooks/useWorkspaceChanges";
import { usePdfTheme } from "@/hooks/usePdfTheme";
import type { MarkdownHandle } from "@/hooks/useMarkdownDocument";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";
import { usePreventPageZoom } from "@/hooks/usePreventPageZoom";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useTabs } from "@/hooks/useTabs";
import { useWorkspace } from "@/hooks/useWorkspace";
import "./App.css";

function App() {
  usePreventPageZoom();
  const { pdfTheme, togglePdfTheme } = usePdfTheme();
  const { workspaces, error, changes, busy, chooseWorkspace, chooseFile, removeWorkspace } = useWorkspace();
  const { tabs, activeTab, activate, openFile: openTab, closeTab, switchTab, updatePdfPosition, loadMarkdown, updateMarkdown, markMarkdownSaved } = useTabs();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outline, setOutline] = useState<PdfOutlineSidebarState | null>(null);
  const [closeError, setCloseError] = useState("");
  const [closingWindow, setClosingWindow] = useState(false);
  const markdownHandles = useRef(new Map<string, MarkdownHandle>());

  const registerMarkdown = useCallback((id: string, handle: MarkdownHandle | null) => {
    if (handle) markdownHandles.current.set(id, handle);
    else markdownHandles.current.delete(id);
  }, []);

  const requestCloseTab = useCallback(async (id: string) => {
    const handle = markdownHandles.current.get(id);
    if (handle && !await handle.flush()) {
      activate(id);
      return;
    }
    closeTab(id);
  }, [activate, closeTab]);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let allowClose = false;
    let closing = false;
    let unlisten: (() => void) | undefined;
    const window = getCurrentWindow();
    void window.onCloseRequested(async (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      flushSync(() => setClosingWindow(true));
      for (const [id, handle] of markdownHandles.current) {
        if (!await handle.flush()) {
          activate(id);
          closing = false;
          setClosingWindow(false);
          return;
        }
      }
      allowClose = true;
      try {
        await window.close();
      } catch (error) {
        console.error("Could not close the window:", error);
        setCloseError(`Could not close the window: ${String(error)}`);
        allowClose = false;
        closing = false;
        setClosingWindow(false);
      }
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch((error: unknown) => {
      console.error("Could not protect unsaved notes:", error);
      setCloseError(`Could not protect unsaved notes: ${String(error)}`);
    });
    return () => { active = false; unlisten?.(); };
  }, [activate]);

  async function openWorkspace() {
    if (await chooseWorkspace()) setSidebarOpen(true);
  }

  async function openFile() {
    const file = await chooseFile();
    if (file) await openTab(file);
  }

  const toggleSidebar = () => setSidebarOpen((open) => !open);
  const goHome = () => activate(null);

  useShortcuts([
    { key: "b", action: toggleSidebar },
    { key: "h", action: goHome },
    { key: "d", action: togglePdfTheme },
    { key: "o", action: () => void openFile() },
    { key: "o", shift: true, action: () => void openWorkspace() },
    { key: "w", action: () => activeTab && void requestCloseTab(activeTab.id) },
    { key: "s", action: () => activeTab && void markdownHandles.current.get(activeTab.id)?.flush() },
    { key: "Tab", action: () => switchTab(1) },
    { key: "Tab", shift: true, action: () => switchTab(-1) },
  ]);

  return (
    <WorkspaceChangesContext.Provider value={changes}>
      <AppShell
        sidebarOpen={sidebarOpen}
        titleBar={
          <TitleBar
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            onHome={goHome}
            onOpenFile={openFile}
            onOpenFolder={openWorkspace}
            onTogglePdfDark={togglePdfTheme}
          />
        }
        sidebar={
          <Sidebar
            workspaces={workspaces}
            error={error || closeError}
            busy={busy}
            selectedPath={activeTab?.path ?? null}
            outline={activeTab?.kind === "pdf" && outline?.tabId === activeTab.id ? outline : null}
            onSelectFile={(file) => void openTab(file)}
            onRemoveWorkspace={(workspace) => void removeWorkspace(workspace)}
          />
        }
      >
        <TabBar tabs={tabs} activeId={activeTab?.id ?? null} onActivate={activate} onClose={(id) => void requestCloseTab(id)} />
        <div className="pane-stack">
          {tabs.map(
            (tab) =>
              tab.kind === "pdf" && (
                <PdfViewer
                  key={tab.id}
                  tab={tab}
                  active={tab.id === activeTab?.id}
                  dark={pdfTheme === "dark"}
                  onPositionChange={(position) => updatePdfPosition(tab.id, position)}
                  onOutlineChange={setOutline}
                />
              ),
          )}
          {tabs.map((tab) => tab.kind === "markdown" && (
            <MarkdownEditor
              key={tab.id}
              tab={tab}
              active={tab.id === activeTab?.id}
              closing={closingWindow}
              onLoad={(text) => loadMarkdown(tab.id, text)}
              onChange={(text) => updateMarkdown(tab.id, text)}
              onSaved={(text) => markMarkdownSaved(tab.id, text)}
              register={registerMarkdown}
            />
          ))}
          {!activeTab && <EmptyState onOpenFile={openFile} onOpenFolder={openWorkspace} />}
        </div>
      </AppShell>
    </WorkspaceChangesContext.Provider>
  );
}

export default App;
