import { File as FileIcon, Folder, FolderPlus, X } from "lucide-react";
import type { RecentWorkspace } from "@/core/types";

type EmptyStateProps = {
  onOpenFile: () => void;
  onOpenFolder: () => void;
  recentWorkspaces: RecentWorkspace[];
  busy: boolean;
  error: string;
  onOpenRecent: (workspace: RecentWorkspace) => void;
  onRemoveRecent: (workspace: RecentWorkspace) => void;
};

/** Home screen with quick actions and recently opened folders. */
export function EmptyState({
  onOpenFile,
  onOpenFolder,
  recentWorkspaces,
  busy,
  error,
  onOpenRecent,
  onRemoveRecent,
}: EmptyStateProps) {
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
      {error && <p className="home-error" role="alert">{error}</p>}
      {recentWorkspaces.length > 0 && (
        <section className="home-recent" aria-label="Recent workspaces">
          <h2>Recent workspaces</h2>
          <div className="home-recent-list">
            {recentWorkspaces.map((workspace) => (
              <div className="home-recent-item" key={workspace.id}>
                <button
                  className="home-recent-open"
                  disabled={busy}
                  onClick={() => onOpenRecent(workspace)}
                  title={workspace.path}
                >
                  <Folder size={15} />
                  <span>
                    <strong>{workspace.name}</strong>
                    <small>{workspace.path}</small>
                  </span>
                </button>
                <button
                  className="home-recent-remove"
                  disabled={busy}
                  onClick={() => onRemoveRecent(workspace)}
                  aria-label={`Remove ${workspace.name} from recent workspaces`}
                  title="Remove from recent workspaces"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
