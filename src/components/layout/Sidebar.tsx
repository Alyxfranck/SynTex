import { useEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronRight, Files, Search, X } from "lucide-react";
import { WorkspaceRoot } from "@/components/workspace/WorkspaceRoot";
import { WorkspaceSearch } from "@/components/workspace/WorkspaceSearch";
import { FileIcon } from "@/components/workspace/FileIcon";
import { PdfBookmarks } from "@/components/pdf/PdfBookmarks";
import { isTabDirty } from "@/core/types";
import type { SearchIndexStatus, Tab, Workspace, WorkspaceEntry, WorkspaceSearchFile, WorkspaceSearchHit } from "@/core/types";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";

type SidebarProps = {
  workspaces: Workspace[];
  error: string;
  busy: boolean;
  selectedPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
  onRemoveWorkspace: (workspace: Workspace) => void;
  outline: PdfOutlineSidebarState | null;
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

export function Sidebar({ workspaces, error, busy, selectedPath, onSelectFile, onRemoveWorkspace, outline, tabs, activeId, onActivateTab, onCloseTab, onSearchResult, searchIndex, searchIndexVersion, ocrEnabled, onOcrChange, searchFocusToken }: SidebarProps) {
  const [expanded, setExpanded] = useState(true);
  const [panel, setPanel] = useState<"workspace" | "search" | "editors">("workspace");
  const previousCount = useRef(workspaces.length);
  useEffect(() => {
    if (workspaces.length > previousCount.current) setExpanded(true);
    previousCount.current = workspaces.length;
  }, [workspaces.length]);
  useEffect(() => {
    if (searchFocusToken > 0) setPanel("search");
  }, [searchFocusToken]);

  return (
    <>
      <nav className="sidebar-toolbar" aria-label="Sidebar views">
        <button aria-label="Workspace" aria-pressed={panel === "workspace"} title="Workspace" onClick={() => setPanel("workspace")}><Files size={16} /></button>
        <button aria-label="Search" aria-pressed={panel === "search"} title="Search" onClick={() => setPanel("search")}><Search size={16} /></button>
        <button aria-label="Open editors" aria-pressed={panel === "editors"} title="Open editors" onClick={() => setPanel("editors")}><BookOpen size={16} /></button>
      </nav>
      {error && <p className="sidebar-error" role="alert">{error}</p>}
      <div className="sidebar-view" hidden={panel !== "workspace"}>
      {workspaces.length > 0 && (
        <button className="section-label section-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>Workspace</span>
        </button>
      )}
      {workspaces.length > 0 && (
        <div className="file-browser" hidden={!expanded}>
          {workspaces.map((workspace) => (
            <WorkspaceRoot key={workspace.id} workspace={workspace} selectedPath={selectedPath} busy={busy} onSelectFile={onSelectFile} onRemove={onRemoveWorkspace} />
          ))}
        </div>
      )}
      {outline && <PdfBookmarks key={outline.tabId} outline={outline} />}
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
    </>
  );
}
