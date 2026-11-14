  import { useEffect, useState } from "react";
import { errorMessage, normalizePath, sortEntries } from "@/lib/files";
import { listDirectory } from "@/platform/workspace";
import { useWorkspaceChanges } from "@/hooks/useWorkspaceChanges";
import type { WorkspaceEntry } from "@/core/types";

type DirectoryState = { entries: WorkspaceEntry[] | null; error: string };

/** Lists one folder and reloads it when the watcher reports a change inside it. */
export function useDirectoryEntries(path: string): DirectoryState {
  const changes = useWorkspaceChanges();
  const [state, setState] = useState<DirectoryState>({ entries: null, error: "" });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    if (changes.dirs.has(normalizePath(path))) setReloadCount((count) => count + 1);
  }, [changes, path]);

  useEffect(() => {
    let active = true;
    listDirectory(path)
      .then((items) => {
        if (active) setState({ entries: sortEntries(items), error: "" });
      })
      .catch((err: unknown) => {
        if (active) setState((current) => ({ ...current, error: errorMessage(err) }));
      });
    return () => {
      active = false;
    };
  }, [path, reloadCount]);

  return state;
}
