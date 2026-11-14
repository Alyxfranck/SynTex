import { createContext, useContext } from "react";

export type WorkspaceChanges = {
  /** Latest change sequence for each normalized folder path. */
  versions: ReadonlyMap<string, number>;
};

export const WorkspaceChangesContext = createContext<WorkspaceChanges>({
  versions: new Map(),
});

export function useWorkspaceChanges(): WorkspaceChanges {
  return useContext(WorkspaceChangesContext);
}
