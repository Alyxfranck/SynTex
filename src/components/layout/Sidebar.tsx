import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { WorkspaceRoot } from "@/components/workspace/WorkspaceRoot";
import { PdfBookmarks } from "@/components/pdf/PdfBookmarks";
import type { Workspace, WorkspaceEntry } from "@/core/types";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";

type SidebarProps = {
  workspaces: Workspace[];
  error: string;
  busy: boolean;
  selectedPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
  onRemoveWorkspace: (workspace: Workspace) => void;
  outline: PdfOutlineSidebarState | null;
};

export function Sidebar({ workspaces, error, busy, selectedPath, onSelectFile, onRemoveWorkspace, outline }: SidebarProps) {
  const [expanded, setExpanded] = useState(true);
  const previousCount = useRef(workspaces.length);
  useEffect(() => {
    if (workspaces.length > previousCount.current) setExpanded(true);
    previousCount.current = workspaces.length;
  }, [workspaces.length]);

  return (
    <>
      {workspaces.length > 0 && (
        <button className="section-label section-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>Workspace</span>
        </button>
      )}
      {error && <p className="sidebar-error" role="alert">{error}</p>}
      {workspaces.length > 0 && (
        <div className="file-browser" hidden={!expanded}>
          {workspaces.map((workspace) => (
            <WorkspaceRoot key={workspace.id} workspace={workspace} selectedPath={selectedPath} busy={busy} onSelectFile={onSelectFile} onRemove={onRemoveWorkspace} />
          ))}
        </div>
      )}
      {outline && <PdfBookmarks key={outline.tabId} outline={outline} />}
    </>
  );
}
