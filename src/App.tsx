import { useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { Sidebar } from "@/components/layout/Sidebar";
import { TabBar } from "@/components/layout/TabBar";
import { TitleBar } from "@/components/layout/TitleBar";
import { MarkdownPlaceholder } from "@/components/markdown/MarkdownPlaceholder";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { WorkspaceChangesContext } from "@/hooks/useWorkspaceChanges";
import { usePdfTheme } from "@/hooks/usePdfTheme";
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
  const { tabs, activeTab, activate, openFile: openTab, closeTab, switchTab, updatePdfPosition } = useTabs();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outline, setOutline] = useState<PdfOutlineSidebarState | null>(null);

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
    { key: "w", action: () => activeTab && closeTab(activeTab.id) },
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
            error={error}
            busy={busy}
            selectedPath={activeTab?.path ?? null}
            outline={activeTab?.kind === "pdf" && outline?.tabId === activeTab.id ? outline : null}
            onSelectFile={(file) => void openTab(file)}
            onRemoveWorkspace={(workspace) => void removeWorkspace(workspace)}
          />
        }
      >
        <TabBar tabs={tabs} activeId={activeTab?.id ?? null} onActivate={activate} onClose={closeTab} />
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
          {activeTab?.kind === "markdown" && <MarkdownPlaceholder tab={activeTab} />}
          {!activeTab && <EmptyState onOpenFile={openFile} onOpenFolder={openWorkspace} />}
        </div>
      </AppShell>
    </WorkspaceChangesContext.Provider>
  );
}

export default App;
