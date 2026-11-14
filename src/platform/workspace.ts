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
  return invoke<WorkspaceEntry[]>("list_dir", { path });
}

/** Watches the folder recursively, replacing any previous watch. */
export function watchWorkspace(path: string): Promise<void> {
  return invoke<void>("watch_workspace", { path });
}

/** Returns a function that stops listening. */
export function onWorkspaceChanged(callback: (change: WorkspaceChange) => void): () => void {
  const unlisten = listen<WorkspaceChange>("workspace-changed", (event) => callback(event.payload));
  return () => void unlisten.then((stop) => stop());
}
