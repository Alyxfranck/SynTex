import { useEffect, useRef, useState, type MouseEvent } from "react";
import { BookOpen, ChevronDown, ChevronRight, Files, Search, X } from "lucide-react";
import { WorkspaceRoot } from "@/components/workspace/WorkspaceRoot";
import { WorkspaceSearch } from "@/components/workspace/WorkspaceSearch";
import {
  WorkspaceActionPopover,
  WorkspaceContextMenu,
  type ContextTarget,
  type FileClipboard,
  type WorkspaceActionDialog,
} from "@/components/workspace/WorkspaceContextMenu";
import { FileIcon } from "@/components/workspace/FileIcon";
import { PdfBookmarks } from "@/components/pdf/PdfBookmarks";
import { LatexOutline, type LatexOutlineSidebarState } from "@/components/latex/LatexOutline";
import { errorMessage, normalizePath } from "@/lib/files";
import {
  createWorkspaceDir,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  duplicateWorkspaceFile,
  pasteWorkspaceEntry,
  renameWorkspaceEntry,
  revealInFileManager,
} from "@/platform/workspace";
import { isTabDirty } from "@/core/types";
import type { SearchIndexStatus, Tab, Workspace, WorkspaceEntry, WorkspaceSearchFile, WorkspaceSearchHit } from "@/core/types";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";

type SidebarProps = {
  workspaces: Workspace[];
  error: string;
  busy: boolean;
  selectedPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
  onOpenFileBeside: (file: WorkspaceEntry) => void;
  onEntryRenamed: (oldPath: string, newPath: string, newName: string, isDirectory: boolean) => void;
  onEntryDeleted: (deletedPath: string, isDirectory: boolean) => void;
  onRemoveWorkspace: (workspace: Workspace) => void;
  outline: PdfOutlineSidebarState | null;
  latexOutline: LatexOutlineSidebarState | null;
  mainTexByWorkspace: Record<string, string>;
  onToggleMainTex: (filePath: string) => void;
  tabs: Tab[];
  activeId: string | null;
  onActivateTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onSearchResult: (file: WorkspaceSearchFile, hit: WorkspaceSearchHit | null) => void;
  searchIndex: SearchIndexStatus;
  searchIndexVersion: number;
  ocrEnabled: boolean;
  onOcrChange: (enabled: boolean) => void;
  /** Each new value switches to the search view and focuses its search box. */
  searchFocusToken: number;
};

export function Sidebar({
  workspaces,
  error,
  busy,
  selectedPath,
  onSelectFile,
  onOpenFileBeside,
  onEntryRenamed,
  onEntryDeleted,
  onRemoveWorkspace,
  outline,
  latexOutline,
  mainTexByWorkspace,
  onToggleMainTex,
  tabs,
  activeId,
  onActivateTab,
  onCloseTab,
  onSearchResult,
  searchIndex,
  searchIndexVersion,
  ocrEnabled,
  onOcrChange,
  searchFocusToken,
}: SidebarProps) {
  const [expanded, setExpanded] = useState(true);
  const [panel, setPanel] = useState<"workspace" | "search" | "editors">("workspace");
  const [contextTarget, setContextTarget] = useState<ContextTarget | null>(null);
  const [clipboard, setClipboard] = useState<FileClipboard | null>(null);
  const [dialog, setDialog] = useState<WorkspaceActionDialog | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [sidebarNotice, setSidebarNotice] = useState("");
  const previousCount = useRef(workspaces.length);

  useEffect(() => {
    if (workspaces.length > previousCount.current) setExpanded(true);
    previousCount.current = workspaces.length;
  }, [workspaces.length]);

  useEffect(() => {
    if (searchFocusToken > 0) setPanel("search");
  }, [searchFocusToken]);

  function openContextMenu(event: MouseEvent, entry: WorkspaceEntry, isRoot: boolean) {
    setSidebarNotice("");
    setContextTarget({ entry, isRoot, x: event.clientX, y: event.clientY });
  }

  function openDialog(next: WorkspaceActionDialog) {
    setActionError("");
    setSidebarNotice("");
    setDialog(next);
  }

  async function runDirectAction(task: () => Promise<void>) {
    setSidebarNotice("");
    try {
      await task();
    } catch (err) {
      setSidebarNotice(errorMessage(err));
    }
  }

  async function handleSubmitName(rawName: string) {
    if (!dialog || dialog.kind === "delete") return;
    setActionBusy(true);
    setActionError("");
    try {
      if (dialog.kind === "new-file") {
        const created = await createWorkspaceFile(dialog.dir, rawName);
        setDialog(null);
        onSelectFile(created);
      } else if (dialog.kind === "new-latex") {
        const trimmed = rawName.trim();
        const texName = trimmed.toLowerCase().endsWith(".tex") ? trimmed : `${trimmed}.tex`;
        const created = await createWorkspaceFile(dialog.dir, texName);
        setDialog(null);
        onSelectFile(created);
      } else if (dialog.kind === "new-folder") {
        await createWorkspaceDir(dialog.dir, rawName);
        setDialog(null);
      } else if (dialog.kind === "rename") {
        const renamed = await renameWorkspaceEntry(dialog.entry.path, rawName);
        onEntryRenamed(dialog.entry.path, renamed.path, renamed.name, renamed.isDirectory);
        if (clipboard?.path === dialog.entry.path) {
          setClipboard({ ...clipboard, path: renamed.path, name: renamed.name });
        }
        setDialog(null);
      }
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!dialog || dialog.kind !== "delete") return;
    setActionBusy(true);
    setActionError("");
    try {
      await deleteWorkspaceEntry(dialog.entry.path);
      onEntryDeleted(dialog.entry.path, dialog.entry.isDirectory);
      if (clipboard?.path === dialog.entry.path) setClipboard(null);
      setDialog(null);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setActionBusy(false);
    }
  }

  async function handlePaste(targetDir: WorkspaceEntry) {
    if (!clipboard) return;
    await runDirectAction(async () => {
      const result = await pasteWorkspaceEntry(clipboard.path, targetDir.path, clipboard.mode);
      if (clipboard.mode === "cut") {
        onEntryRenamed(clipboard.path, result.path, result.name, result.isDirectory);
        setClipboard(null);
      }
    });
  }

  const cutPath = clipboard?.mode === "cut" ? clipboard.path : null;
  const combinedError = error || sidebarNotice;

  return (
    <>
      <nav className="sidebar-toolbar" aria-label="Sidebar views">
        <button aria-label="Workspace" aria-pressed={panel === "workspace"} title="Workspace" onClick={() => setPanel("workspace")}><Files size={16} /></button>
        <button aria-label="Search" aria-pressed={panel === "search"} title="Search" onClick={() => setPanel("search")}><Search size={16} /></button>
        <button aria-label="Open editors" aria-pressed={panel === "editors"} title="Open editors" onClick={() => setPanel("editors")}><BookOpen size={16} /></button>
      </nav>
      {combinedError && <p className="sidebar-error" role="alert">{combinedError}</p>}
      <div className="sidebar-view" hidden={panel !== "workspace"}>
        {workspaces.length > 0 && (
          <button className="section-label section-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>Workspace</span>
          </button>
        )}
        {workspaces.length > 0 && (
          <div className="file-browser" hidden={!expanded} onContextMenu={(event) => event.preventDefault()}>
            {workspaces.map((workspace) => (
              <WorkspaceRoot
                key={workspace.id}
                workspace={workspace}
                selectedPath={selectedPath}
                cutPath={cutPath}
                busy={busy}
                onSelectFile={onSelectFile}
                onRemove={onRemoveWorkspace}
                onContextMenu={openContextMenu}
              />
            ))}
          </div>
        )}
        {outline && <PdfBookmarks key={outline.tabId} outline={outline} />}
        {!outline && latexOutline && <LatexOutline key={latexOutline.tabId} outline={latexOutline} />}
      </div>
      <div className="sidebar-view" hidden={panel !== "search"}>
        <WorkspaceSearch
          workspaces={workspaces}
          index={searchIndex}
          indexVersion={searchIndexVersion}
          ocrEnabled={ocrEnabled}
          onOcrChange={onOcrChange}
          active={panel === "search"}
          focusToken={searchFocusToken}
          onOpen={onSearchResult}
        />
      </div>
      {panel === "editors" && (
        <div className="sidebar-panel">
          <h2 className="section-label">Open editors</h2>
          {tabs.length === 0 && <p className="sidebar-hint">No open editors.</p>}
          <div className="sidebar-results">
            {tabs.map((tab) => (
              <div className={`sidebar-editor ${tab.id === activeId ? "selected" : ""}`} key={tab.id}>
                <button className="sidebar-editor-open" title={tab.path ?? tab.title} onClick={() => onActivateTab(tab.id)}>
                  <FileIcon entry={{ name: tab.title, path: tab.path ?? "", kind: tab.kind, isDirectory: false }} />
                  <span>{tab.title}</span>
                  {isTabDirty(tab) && <span className="tab-dirty" aria-label="Unsaved changes" />}
                </button>
                <button className="sidebar-editor-close" aria-label={`Close ${tab.title}`} title={`Close ${tab.title}`} onClick={() => onCloseTab(tab.id)}><X size={13} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
      {contextTarget && (
        <WorkspaceContextMenu
          target={contextTarget}
          clipboard={clipboard}
          isMainTex={Object.values(mainTexByWorkspace).some(
            (p) => normalizePath(p) === normalizePath(contextTarget.entry.path),
          )}
          onClose={() => setContextTarget(null)}
          onOpenBeside={onOpenFileBeside}
          onNewFile={(dir) => openDialog({ kind: "new-file", dir: dir.path, dirName: dir.name })}
          onNewLatex={(dir) => openDialog({ kind: "new-latex", dir: dir.path, dirName: dir.name })}
          onNewFolder={(dir) => openDialog({ kind: "new-folder", dir: dir.path, dirName: dir.name })}
          onToggleMainTex={(entry) => onToggleMainTex(entry.path)}
          onRename={(entry) => openDialog({ kind: "rename", entry })}
          onDuplicate={(entry) => void runDirectAction(async () => { await duplicateWorkspaceFile(entry.path); })}
          onCut={(entry) => setClipboard({ path: entry.path, name: entry.name, isDirectory: entry.isDirectory, mode: "cut" })}
          onCopy={(entry) => setClipboard({ path: entry.path, name: entry.name, isDirectory: entry.isDirectory, mode: "copy" })}
          onPaste={(dir) => void handlePaste(dir)}
          onReveal={(entry) => void runDirectAction(() => revealInFileManager(entry.path))}
          onCopyPath={(entry) => void runDirectAction(() => navigator.clipboard.writeText(entry.path))}
          onDelete={(entry) => openDialog({ kind: "delete", entry })}
        />
      )}
      {dialog && (
        <WorkspaceActionPopover
          dialog={dialog}
          busy={actionBusy}
          error={actionError}
          onCancel={() => { if (!actionBusy) setDialog(null); }}
          onSubmitName={(value) => void handleSubmitName(value)}
          onConfirmDelete={() => void handleConfirmDelete()}
        />
      )}
    </>
  );
}
