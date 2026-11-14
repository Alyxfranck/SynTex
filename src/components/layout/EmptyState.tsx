import { File as FileIcon, FolderPlus } from "lucide-react";

type EmptyStateProps = { onOpenFile: () => void; onOpenFolder: () => void };

/** The home screen: quick actions only, like the original Viewer. */
export function EmptyState({ onOpenFile, onOpenFolder }: EmptyStateProps) {
  return (
    <div className="home">
      <button className="home-action" onClick={onOpenFile}>
        <FileIcon size={16} />
        <span>Open File</span>
        <kbd>Ctrl+O</kbd>
      </button>
      <button className="home-action" onClick={onOpenFolder}>
        <FolderPlus size={16} />
        <span>Open Folder</span>
        <kbd>Ctrl+Shift+O</kbd>
      </button>
    </div>
  );
}
