import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Workspace, WorkspaceChange, WorkspaceEntry } from "@/core/types";

export function requireDesktop(): void {
  if (!isTauri()) throw new Error("Open SynTex in the desktop app to use folders.");
}

/** Shows the native folder picker. Resolves to null when cancelled. */
export function openWorkspace(): Promise<Workspace | null> {
  requireDesktop();
  return invoke<Workspace | null>("open_workspace");
}

/** Shows the native file picker. Resolves to null when cancelled. */
export function openFile(): Promise<WorkspaceEntry | null> {
  requireDesktop();
  return invoke<WorkspaceEntry | null>("open_file");
}

export function listDirectory(path: string): Promise<WorkspaceEntry[]> {
  requireDesktop();
  return invoke<WorkspaceEntry[]>("list_dir", { path });
}

/** Removes one workspace and stops its watcher. */
export function closeWorkspace(id: string): Promise<void> {
  requireDesktop();
  return invoke<void>("close_workspace", { id });
}

export function onWorkspaceChanged(callback: (change: WorkspaceChange) => void): Promise<() => void> {
  requireDesktop();
  return listen<WorkspaceChange>("workspace-changed", (event) => callback(event.payload));
}
