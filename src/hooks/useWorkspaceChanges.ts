import { createContext, useContext } from "react";

export type WorkspaceChanges = {
  /** Bumped on every watcher event. */
  version: number;
  /** Normalized paths of folders whose contents changed. */
  dirs: ReadonlySet<string>;
};

export const WorkspaceChangesContext = createContext<WorkspaceChanges>({
  version: 0,
  dirs: new Set(),
});

export function useWorkspaceChanges(): WorkspaceChanges {
  return useContext(WorkspaceChangesContext);
}
