import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, normalizePath } from "@/lib/files";
import { onWorkspaceChanged, openFile, openWorkspace, watchWorkspace } from "@/platform/workspace";
import type { WorkspaceChanges } from "@/hooks/useWorkspaceChanges";
import type { Workspace, WorkspaceEntry } from "@/core/types";

const NO_CHANGES: WorkspaceChanges = { version: 0, dirs: new Set() };

/** Owns the opened folder, its native watcher, and the change notifications. */
export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [changes, setChanges] = useState<WorkspaceChanges>(NO_CHANGES);
  // One native dialog at a time, however it was triggered (button, menu or shortcut).
  const dialogOpen = useRef(false);

  const chooseWorkspace = useCallback(async (): Promise<boolean> => {
    if (dialogOpen.current) return false;
    dialogOpen.current = true;
    setError("");
    try {
      const picked = await openWorkspace();
      if (picked) setWorkspace(picked);
      return picked !== null;
    } catch (err) {
      setError(`Could not open folder: ${errorMessage(err)}`);
      return false;
    } finally {
      dialogOpen.current = false;
    }
  }, []);

  const chooseFile = useCallback(async (): Promise<WorkspaceEntry | null> => {
    if (dialogOpen.current) return null;
    dialogOpen.current = true;
    setError("");
    try {
      return await openFile();
    } catch (err) {
      setError(`Could not open file: ${errorMessage(err)}`);
      return null;
    } finally {
      dialogOpen.current = false;
    }
  }, []);

  useEffect(() => {
    if (!workspace) return;
    setChanges(NO_CHANGES);
    watchWorkspace(workspace.path).catch((err: unknown) =>
      setError(`Could not watch folder: ${errorMessage(err)}`),
    );
    return onWorkspaceChanged((change) =>
      setChanges((current) => ({
        version: current.version + 1,
        dirs: new Set(change.dirs.map(normalizePath)),
      })),
    );
  }, [workspace]);

  return { workspace, error, changes, chooseWorkspace, chooseFile };
}
