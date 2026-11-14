import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { errorMessage, normalizePath } from "@/lib/files";
import { closeWorkspace, onWorkspaceChanged, openFile, openWorkspace } from "@/platform/workspace";
import type { WorkspaceChanges } from "@/hooks/useWorkspaceChanges";
import type { Workspace, WorkspaceEntry } from "@/core/types";

const NO_CHANGES: WorkspaceChanges = { versions: new Map() };

/** Owns the open workspace roots and their change notifications. */
export function useWorkspace() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [error, setError] = useState("");
  const [changes, setChanges] = useState<WorkspaceChanges>(NO_CHANGES);
  const operationInProgress = useRef(false);
  const [busy, setBusy] = useState(false);

  function beginOperation() {
    if (operationInProgress.current) return false;
    operationInProgress.current = true;
    setBusy(true);
    return true;
  }

  function endOperation() {
    operationInProgress.current = false;
    setBusy(false);
  }

  const chooseWorkspace = useCallback(async (): Promise<boolean> => {
    if (!beginOperation()) return false;
    setError("");
    try {
      const picked = await openWorkspace();
      if (picked) {
        setWorkspaces((current) => current.some((workspace) => workspace.id === picked.id) ? current : [...current, picked]);
      }
      return picked !== null;
    } catch (err) {
      setError(`Could not open folder: ${errorMessage(err)}`);
      return false;
    } finally {
      endOperation();
    }
  }, []);

  const chooseFile = useCallback(async (): Promise<WorkspaceEntry | null> => {
    if (!beginOperation()) return null;
    setError("");
    try {
      return await openFile();
    } catch (err) {
      setError(`Could not open file: ${errorMessage(err)}`);
      return null;
    } finally {
      endOperation();
    }
  }, []);

  const removeWorkspace = useCallback(async (workspace: Workspace) => {
    if (!beginOperation()) return;
    setError("");
    try {
      await closeWorkspace(workspace.id);
      setWorkspaces((current) => current.filter((root) => root.id !== workspace.id));
    } catch (err) {
      setError(`Could not remove folder: ${errorMessage(err)}`);
    } finally {
      endOperation();
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void onWorkspaceChanged((change) => {
      if (!active) return;
      setChanges((current) => {
        const versions = new Map(current.versions);
        for (const dir of change.dirs) {
          const path = normalizePath(dir);
          versions.set(path, (versions.get(path) ?? 0) + 1);
        }
        return { versions };
      });
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch((err: unknown) => {
      if (active) setError(`Could not listen for folder changes: ${errorMessage(err)}`);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  return { workspaces, error, changes, busy, chooseWorkspace, chooseFile, removeWorkspace };
}
