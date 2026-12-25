import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { flushSync } from "react-dom";
import { AppShell } from "@/components/layout/AppShell";
import { AppContextMenu } from "@/components/layout/AppContextMenu";
import { EmptyState } from "@/components/layout/EmptyState";
import { Sidebar } from "@/components/layout/Sidebar";
import { SplitDivider } from "@/components/layout/SplitDivider";
import { TabBar } from "@/components/layout/TabBar";
import { TitleBar } from "@/components/layout/TitleBar";
import { MarkdownEditor } from "@/components/markdown/MarkdownEditor";
import { LatexEditor } from "@/components/latex/LatexEditor";
import type { LatexOutlineSidebarState } from "@/components/latex/LatexOutline";
import { PdfViewer } from "@/components/pdf/PdfViewer";
import { synctexInverse } from "@/platform/latex";
import { WorkspaceChangesContext } from "@/hooks/useWorkspaceChanges";
import { usePdfTheme } from "@/hooks/usePdfTheme";
import { useSearchIndex } from "@/hooks/useSearchIndex";
import type { MarkdownHandle } from "@/hooks/useMarkdownDocument";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";
import { usePreventPageZoom } from "@/hooks/usePreventPageZoom";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useTabs } from "@/hooks/useTabs";
import { useWorkspace } from "@/hooks/useWorkspace";
import { normalizePath } from "@/lib/files";
import type { PaneSide } from "@/lib/splitView";
import { adjacentTabId } from "@/lib/tabs";
import { saveNewNote } from "@/platform/workspace";
import type { WorkspaceSearchFile, WorkspaceSearchHit } from "@/core/types";
import { prioritizeSearchIndex } from "@/platform/workspace";
import "./App.css";

function App() {
  usePreventPageZoom();
  const { pdfTheme, togglePdfTheme } = usePdfTheme();
  const { workspaces, recentWorkspaces, error, changes, busy, chooseWorkspace, openRecent, removeRecent, chooseFile, removeWorkspace } = useWorkspace();
  const { tabs, activeTab, view, activate, focusPane, toggleSplitView, openFile: openTab, openFileBeside, newMarkdownTab, saveMarkdownDraft, closeTab, syncRenamedPath, closeDeletedPath, switchTab, updatePdfPosition, loadMarkdown, updateMarkdown, markMarkdownSaved } = useTabs();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outline, setOutline] = useState<PdfOutlineSidebarState | null>(null);
  const [latexOutline, setLatexOutline] = useState<LatexOutlineSidebarState | null>(null);
  const [mainTexByWorkspace, setMainTexByWorkspace] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem("syntex.mainTexByWorkspace");
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [closeError, setCloseError] = useState("");
  const [closingWindow, setClosingWindow] = useState(false);
  const [splitPosition, setSplitPosition] = useState(50);
  const [searchNavigation, setSearchNavigation] = useState<{ path: string; line: number | null; page: number | null; term: string | null; synctex?: { x: number; y: number } | null; token: number } | null>(null);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [pdfReloadTokens, setPdfReloadTokens] = useState<Record<string, number>>({});
  const navigationToken = useRef(0);
  const { status: searchIndex, version: searchIndexVersion, ocrEnabled, setOcrEnabled } = useSearchIndex(workspaces);
  const activePath = activeTab?.path ?? null;

  // A document that is open should be searchable first.
  useEffect(() => {
    if (!isTauri() || !activePath) return;
    void prioritizeSearchIndex(activePath).catch((error: unknown) => console.error("Could not prioritize indexing:", error));
  }, [activePath]);
  const paneStack = useRef<HTMLDivElement>(null);
  const markdownHandles = useRef(new Map<string, MarkdownHandle>());
  const documentFrames = useRef(new Map<string, HTMLDivElement>());
  const pendingTabFocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    const id = pendingTabFocus.current;
    if (!id) return;
    pendingTabFocus.current = null;
    if (activeTab?.id !== id) return;
    const frame = documentFrames.current.get(id);
    const target = frame?.querySelector<HTMLElement>(".markdown-surface:not([hidden]) .cm-content[contenteditable='true'], .viewer-container");
    (target ?? frame)?.focus();
  });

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

  async function reopenWorkspace(id: string) {
    if (await openRecent(id)) setSidebarOpen(true);
  }

  async function openFile() {
    const file = await chooseFile();
    if (file) await openTab(file);
  }

  function openSearchResult(file: WorkspaceSearchFile, hit: WorkspaceSearchHit | null) {
    const existing = tabs.find((tab) => tab.path && normalizePath(tab.path) === normalizePath(file.path));
    const path = existing?.path ?? file.path;
    setSearchNavigation(
      hit && (hit.line !== null || hit.page !== null)
        ? { path, line: hit.line, page: hit.page, term: hit.matched, token: ++navigationToken.current }
        : null,
    );
    void openTab({ name: file.name, path, kind: file.kind, isDirectory: false });
  }

  function focusSearch() {
    setSidebarOpen(true);
    setSearchFocusToken((token) => token + 1);
  }

  function workspaceRootForPath(filePath: string): string | null {
    const normalizedFile = normalizePath(filePath);
    const matching = workspaces
      .filter((workspace) => {
        const root = normalizePath(workspace.path);
        return normalizedFile === root || normalizedFile.startsWith(`${root}/`);
      })
      .sort((a, b) => normalizePath(b.path).length - normalizePath(a.path).length)[0];
    return matching?.path ?? null;
  }

  function currentWorkspaceDirectory() {
    const activePath = activeTab?.path;
    if (activePath) {
      const match = workspaceRootForPath(activePath);
      if (match) return match;
    }
    return workspaces[workspaces.length - 1]?.path ?? null;
  }

  function toggleMainTex(filePath: string) {
    const root = workspaceRootForPath(filePath);
    if (!root) return;
    const key = normalizePath(root);
    setMainTexByWorkspace((current) => {
      const next = { ...current };
      if (next[key] && normalizePath(next[key]) === normalizePath(filePath)) {
        delete next[key];
      } else {
        next[key] = filePath;
      }
      try {
        window.localStorage.setItem("syntex.mainTexByWorkspace", JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  function mainTexForFile(filePath: string): string | null {
    const root = workspaceRootForPath(filePath);
    if (!root) return null;
    return mainTexByWorkspace[normalizePath(root)] ?? null;
  }

  function handleSyncTexForward(pdfPath: string, page: number, x: number, y: number) {
    const existing = tabs.find((tab) => tab.path && normalizePath(tab.path) === normalizePath(pdfPath));
    const path = existing?.path ?? pdfPath;
    const name = path.split(/[\\/]/).pop() ?? path;
    setSearchNavigation({ path, line: null, page, term: null, synctex: { x, y }, token: ++navigationToken.current });
    void openFileBeside({ name, path, kind: "pdf", isDirectory: false });
  }

  function handleSyncTexInverse(pdfPath: string, page: number, x: number, y: number) {
    const main = mainTexForFile(pdfPath);
    void synctexInverse(pdfPath, page, x, y, main).then((hit) => {
      if (!hit) return;
      const existing = tabs.find((tab) => tab.path && normalizePath(tab.path) === normalizePath(hit.texPath));
      const path = existing?.path ?? hit.texPath;
      const name = path.split(/[\\/]/).pop() ?? path;
      setSearchNavigation({ path, line: hit.line, page: null, term: null, token: ++navigationToken.current });
      void openFileBeside({ name, path, kind: "latex", isDirectory: false });
    }).catch(() => {});
  }

  function createMarkdownNote() {
    pendingTabFocus.current = newMarkdownTab(currentWorkspaceDirectory());
  }

  async function saveDraft(id: string, content: string, initialDirectory: string | null): Promise<boolean> {
    const entry = await saveNewNote(initialDirectory, content);
    if (!entry) return false;
    saveMarkdownDraft(id, entry, content);
    return true;
  }

  const handleLatexCompiled = useCallback((pdfPath: string, openBeside: boolean) => {
    const key = normalizePath(pdfPath);
    setPdfReloadTokens((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
    if (openBeside) {
      const name = pdfPath.split(/[/\\]/).pop() || "output.pdf";
      void openFileBeside({ name, path: pdfPath, kind: "pdf", isDirectory: false });
    }
  }, [openFileBeside]);

  const toggleSidebar = () => setSidebarOpen((open) => !open);
  const goHome = () => activate(null);
  const otherVisibleId = view.split ? view[view.focused === "left" ? "right" : "left"] : null;
  const paneSides: PaneSide[] = view.split ? ["left", "right"] : ["left"];
  const paneStyle = (side: PaneSide) => view.split
    ? side === "left"
      ? { left: 0, width: `${splitPosition}%` }
      : { left: `${splitPosition}%`, width: `${100 - splitPosition}%` }
    : { left: 0, width: "100%" };
  const switchAndFocusTab = (step: 1 | -1) => {
    pendingTabFocus.current = adjacentTabId(tabs, activeTab?.id ?? null, step);
    switchTab(step);
  };

  useShortcuts([
    { key: "b", action: toggleSidebar },
    { key: "f", shift: true, action: focusSearch },
    { key: "h", action: goHome },
    { key: "d", action: togglePdfTheme },
    { key: "o", action: () => void openFile() },
    { key: "o", shift: true, action: () => void openWorkspace() },
    { key: "n", action: createMarkdownNote },
    { key: "w", action: () => activeTab && void requestCloseTab(activeTab.id) },
    { key: "s", action: () => activeTab && void markdownHandles.current.get(activeTab.id)?.save() },
    { key: "Tab", action: () => switchAndFocusTab(1) },
    { key: "Tab", shift: true, action: () => switchAndFocusTab(-1) },
  ]);

  return (
    <WorkspaceChangesContext.Provider value={changes}>
      <AppShell
        sidebarOpen={sidebarOpen}
        titleBar={
          <TitleBar
            sidebarOpen={sidebarOpen}
            split={view.split}
            onToggleSidebar={toggleSidebar}
            onHome={goHome}
            onOpenFile={openFile}
            onOpenFolder={openWorkspace}
            onTogglePdfDark={togglePdfTheme}
            onToggleSplit={toggleSplitView}
          />
        }
        sidebar={
          <Sidebar
            workspaces={workspaces}
            error={error || closeError}
            busy={busy}
            selectedPath={activeTab?.path ?? null}
            outline={activeTab?.kind === "pdf" && outline?.tabId === activeTab.id ? outline : null}
            latexOutline={activeTab?.kind === "latex" && latexOutline?.tabId === activeTab.id ? latexOutline : null}
            mainTexByWorkspace={mainTexByWorkspace}
            onToggleMainTex={toggleMainTex}
            onSelectFile={(file) => void openTab(file)}
            onOpenFileBeside={(file) => void openFileBeside(file)}
            onEntryRenamed={syncRenamedPath}
            onEntryDeleted={closeDeletedPath}
            onRemoveWorkspace={(workspace) => void removeWorkspace(workspace)}
            tabs={tabs}
            activeId={activeTab?.id ?? null}
            onActivateTab={activate}
            onCloseTab={(id) => void requestCloseTab(id)}
            onSearchResult={openSearchResult}
            searchIndex={searchIndex}
            searchIndexVersion={searchIndexVersion}
            ocrEnabled={ocrEnabled}
            onOcrChange={setOcrEnabled}
            searchFocusToken={searchFocusToken}
          />
        }
      >
        <TabBar tabs={tabs} activeId={activeTab?.id ?? null} otherVisibleId={otherVisibleId} onActivate={activate} onClose={(id) => void requestCloseTab(id)} />
        <div className={`pane-stack ${view.split ? "split" : ""}`} ref={paneStack}>
          {tabs.map((tab) => {
            const side: PaneSide | null = view.left === tab.id ? "left" : view.split && view.right === tab.id ? "right" : null;
            const visible = side !== null;
            return (
              <div
                key={tab.id}
                ref={(element) => {
                  if (element) documentFrames.current.set(tab.id, element);
                  else documentFrames.current.delete(tab.id);
                }}
                className={`document-frame ${visible ? "" : "hidden"} ${view.split && side === view.focused ? "focused" : ""}`}
                style={paneStyle(side ?? "left")}
                role="region"
                aria-label={`${side === "right" ? "Right" : "Left"} pane: ${tab.title}`}
                tabIndex={visible ? 0 : -1}
                inert={!visible}
                onPointerDownCapture={() => { if (side) focusPane(side); }}
                onFocusCapture={() => { if (side) focusPane(side); }}
              >
                {tab.kind === "pdf" ? (
                  <PdfViewer
                    tab={tab}
                    active={visible}
                    focused={tab.id === activeTab?.id}
                    dark={pdfTheme === "dark"}
                    onPositionChange={(position) => updatePdfPosition(tab.id, position)}
                    onOutlineChange={setOutline}
                    navigation={searchNavigation?.path === tab.path && searchNavigation.page !== null ? { page: searchNavigation.page, term: searchNavigation.term, synctex: searchNavigation.synctex, token: searchNavigation.token } : null}
                    reloadToken={pdfReloadTokens[normalizePath(tab.path)] ?? 0}
                    onSyncTexInverse={handleSyncTexInverse}
                  />
                ) : tab.kind === "latex" ? (
                  <LatexEditor
                    tab={tab}
                    active={visible}
                    focused={tab.id === activeTab?.id}
                    closing={closingWindow}
                    workspaceMainTex={mainTexForFile(tab.path)}
                    onLoad={(text) => loadMarkdown(tab.id, text)}
                    onChange={(text) => updateMarkdown(tab.id, text)}
                    onSaved={(text) => markMarkdownSaved(tab.id, text)}
                    register={registerMarkdown}
                    onCompiled={handleLatexCompiled}
                    onSyncTexForward={handleSyncTexForward}
                    onOutlineChange={setLatexOutline}
                    navigation={searchNavigation?.path === tab.path && searchNavigation.line !== null ? { line: searchNavigation.line, token: searchNavigation.token } : null}
                  />
                ) : (
                  <MarkdownEditor
                    tab={tab}
                    active={visible}
                    focused={tab.id === activeTab?.id}
                    closing={closingWindow}
                    onLoad={(text) => loadMarkdown(tab.id, text)}
                    onChange={(text) => updateMarkdown(tab.id, text)}
                    onSaved={(text) => markMarkdownSaved(tab.id, text)}
                    register={registerMarkdown}
                    onSaveDraft={saveDraft}
                    navigation={searchNavigation?.path === tab.path && searchNavigation.line !== null ? { line: searchNavigation.line, token: searchNavigation.token } : null}
                  />
                )}
              </div>
            );
          })}
          {paneSides.map((side) =>
            view[side] === null && (
              <div
                key={`empty-${side}`}
                className={`document-frame empty-pane ${view.split && side === view.focused ? "focused" : ""}`}
                style={paneStyle(side)}
                role="region"
                aria-label={`${side === "left" ? "Left" : "Right"} pane: empty`}
                tabIndex={0}
                onPointerDownCapture={() => focusPane(side)}
                onFocusCapture={() => focusPane(side)}
              >
                {view.split ? (
                  <div className="split-empty">
                    <span>Select a tab or open a file</span>
                    <button onClick={() => void openFile()}>Open File</button>
                  </div>
                ) : (
                  <EmptyState
                    onOpenFile={openFile}
                    onOpenFolder={openWorkspace}
                    recentWorkspaces={recentWorkspaces}
                    busy={busy}
                    error={error || closeError}
                    onOpenRecent={(workspace) => void reopenWorkspace(workspace.id)}
                    onRemoveRecent={(workspace) => void removeRecent(workspace)}
                  />
                )}
              </div>
            ),
          )}
          {view.split && <SplitDivider container={paneStack} position={splitPosition} onChange={setSplitPosition} />}
        </div>
      </AppShell>
      <AppContextMenu />
    </WorkspaceChangesContext.Provider>
  );
}

export default App;
