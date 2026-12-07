import type { MouseEvent } from "react";
import { FileTreeItem } from "@/components/workspace/FileTreeItem";
import { useDirectoryEntries } from "@/hooks/useDirectoryEntries";
import type { WorkspaceEntry } from "@/core/types";

type FileTreeProps = {
  path: string;
  depth?: number;
  selectedPath: string | null;
  cutPath: string | null;
  onSelectFile: (file: WorkspaceEntry) => void;
  onContextMenu: (event: MouseEvent, entry: WorkspaceEntry, isRoot: boolean) => void;
};

export function FileTree({ path, depth = 0, selectedPath, cutPath, onSelectFile, onContextMenu }: FileTreeProps) {
  const { entries, error } = useDirectoryEntries(path);

  if (!entries) {
    return error
      ? <p className="tree-message error" role="alert">Could not read folder: {error}</p>
      : <p className="tree-message">Loading folder...</p>;
  }
  if (!entries.length) return <p className="tree-message">No folders, PDFs or notes here.</p>;

  return (
    <ul className="tree">
      {entries.map((entry) => (
        <FileTreeItem
          key={entry.path}
          entry={entry}
          depth={depth}
          selectedPath={selectedPath}
          cutPath={cutPath}
          onSelectFile={onSelectFile}
          onContextMenu={onContextMenu}
        />
      ))}
    </ul>
  );
}
