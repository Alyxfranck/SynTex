import { useState, type MouseEvent } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, X } from "lucide-react";
import { FileTree } from "@/components/workspace/FileTree";
import type { Workspace, WorkspaceEntry } from "@/core/types";

type Props = {
  workspace: Workspace;
  selectedPath: string | null;
  cutPath: string | null;
  busy: boolean;
  onSelectFile: (file: WorkspaceEntry) => void;
  onRemove: (workspace: Workspace) => void;
  onContextMenu: (event: MouseEvent, entry: WorkspaceEntry, isRoot: boolean) => void;
};

export function WorkspaceRoot({ workspace, selectedPath, cutPath, busy, onSelectFile, onRemove, onContextMenu }: Props) {
  const [expanded, setExpanded] = useState(false);
  const rootEntry: WorkspaceEntry = { name: workspace.name, path: workspace.path, isDirectory: true };

  return (
    <div className="workspace-root">
      <div
        className="workspace-root-row"
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onContextMenu(event, rootEntry, true);
        }}
      >
        <button className="workspace-root-toggle" title={workspace.path} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {expanded ? <FolderOpen size={14} /> : <Folder size={14} />}
          <span className="tree-name">{workspace.name}</span>
        </button>
        <button className="workspace-root-remove" aria-label={`Remove ${workspace.name} from sidebar`} title="Remove from sidebar" disabled={busy} onClick={() => onRemove(workspace)}>
          <X size={12} />
        </button>
      </div>
      {expanded && (
        <FileTree
          path={workspace.path}
          depth={1}
          selectedPath={selectedPath}
          cutPath={cutPath}
          onSelectFile={onSelectFile}
          onContextMenu={onContextMenu}
        />
      )}
    </div>
  );
}
