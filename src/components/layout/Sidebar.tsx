import { ChevronDown } from "lucide-react";
import { FileTree } from "@/components/workspace/FileTree";
import type { Workspace, WorkspaceEntry } from "@/core/types";

type SidebarProps = {
  workspace: Workspace | null;
  error: string;
  selectedPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
};

export function Sidebar({ workspace, error, selectedPath, onSelectFile }: SidebarProps) {
  return (
    <>
      {workspace && (
        <div className="section-label" title={workspace.path}>
          <ChevronDown size={14} />
          <span>{workspace.name}</span>
        </div>
      )}
      {error && <p className="sidebar-error" role="alert">{error}</p>}
      {workspace && (
        <div className="file-browser">
          <FileTree key={workspace.path} path={workspace.path} selectedPath={selectedPath} onSelectFile={onSelectFile} />
        </div>
      )}
    </>
  );
}
