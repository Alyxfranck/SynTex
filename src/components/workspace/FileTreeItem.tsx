import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { FileIcon } from "@/components/workspace/FileIcon";
import { FileTree } from "@/components/workspace/FileTree";
import type { WorkspaceEntry } from "@/core/types";

type FileTreeItemProps = {
  entry: WorkspaceEntry;
  depth: number;
  selectedPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
};

export function FileTreeItem({ entry, depth, selectedPath, onSelectFile }: FileTreeItemProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <li>
      <button
        className={`tree-item ${selectedPath === entry.path ? "selected" : ""}`}
        style={{ paddingLeft: `${12 + depth * 16}px` }}
        onClick={() => (entry.isDirectory ? setExpanded(!expanded) : onSelectFile(entry))}
        aria-expanded={entry.isDirectory ? expanded : undefined}
        title={entry.name}
      >
        {entry.isDirectory ? (
          expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />
        ) : (
          <span className="tree-spacer" />
        )}
        <FileIcon entry={entry} expanded={expanded} />
        <span className="tree-name">{entry.name}</span>
      </button>
      {entry.isDirectory && expanded && (
        <FileTree path={entry.path} depth={depth + 1} selectedPath={selectedPath} onSelectFile={onSelectFile} />
      )}
    </li>
  );
}
