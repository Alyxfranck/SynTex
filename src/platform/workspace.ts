import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { RecentWorkspace, SearchIndexStatus, SearchOptions, WorkspaceChange, WorkspaceEntry, WorkspaceOpenResult, WorkspaceSearchResponse } from "@/core/types";

export function requireDesktop(): void {
  if (!isTauri()) throw new Error("Open SynTex in the desktop app to use folders.");
}

/** Shows the native folder picker. Resolves to null when cancelled. */
export function openWorkspace(): Promise<WorkspaceOpenResult | null> {
  requireDesktop();
  return invoke<WorkspaceOpenResult | null>("open_workspace");
}

export function openRecentWorkspace(id: string): Promise<WorkspaceOpenResult> {
  requireDesktop();
  return invoke<WorkspaceOpenResult>("open_recent_workspace", { id });
}

export function listRecentWorkspaces(): Promise<RecentWorkspace[]> {
  requireDesktop();
  return invoke<RecentWorkspace[]>("get_recent_workspaces");
}

export function removeRecentWorkspace(id: string): Promise<void> {
  requireDesktop();
  return invoke<void>("remove_recent_workspace", { id });
}

export function saveNewNote(initialDirectory: string | null, content: string): Promise<WorkspaceEntry | null> {
  requireDesktop();
  return invoke<WorkspaceEntry | null>("save_new_note", { initialDirectory, content });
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

export function createWorkspaceFile(dir: string, name: string): Promise<WorkspaceEntry> {
  requireDesktop();
  return invoke<WorkspaceEntry>("create_workspace_file", { dir, name });
}

export function createWorkspaceDir(dir: string, name: string): Promise<WorkspaceEntry> {
  requireDesktop();
  return invoke<WorkspaceEntry>("create_workspace_dir", { dir, name });
}

export function renameWorkspaceEntry(path: string, newName: string): Promise<WorkspaceEntry> {
  requireDesktop();
  return invoke<WorkspaceEntry>("rename_workspace_entry", { path, newName });
}

export function deleteWorkspaceEntry(path: string): Promise<void> {
  requireDesktop();
  return invoke<void>("delete_workspace_entry", { path });
}

export function duplicateWorkspaceFile(path: string): Promise<WorkspaceEntry> {
  requireDesktop();
  return invoke<WorkspaceEntry>("duplicate_workspace_file", { path });
}

export function pasteWorkspaceEntry(sourcePath: string, targetDir: string, mode: "copy" | "cut"): Promise<WorkspaceEntry> {
  requireDesktop();
  return invoke<WorkspaceEntry>("paste_workspace_entry", { sourcePath, targetDir, mode });
}

export function revealInFileManager(path: string): Promise<void> {
  requireDesktop();
  return revealItemInDir(path);
}

export function searchWorkspaces(query: string, options: SearchOptions): Promise<WorkspaceSearchResponse> {
  requireDesktop();
  return invoke<WorkspaceSearchResponse>("search_workspaces", { query, options });
}

/** Starts (or schedules) bringing the search index up to date for the open folders. */
export function startSearchIndex(): Promise<SearchIndexStatus> {
  requireDesktop();
  return invoke<SearchIndexStatus>("start_search_index");
}

/** Reads this file before the others, for example because it was just opened. */
export function prioritizeSearchIndex(path: string): Promise<void> {
  requireDesktop();
  return invoke<void>("prioritize_search_index", { path });
}

export function setPdfOcr(enabled: boolean): Promise<void> {
  requireDesktop();
  return invoke<void>("set_pdf_ocr", { enabled });
}

export function onSearchIndexStatus(callback: (status: SearchIndexStatus) => void): Promise<() => void> {
  requireDesktop();
  return listen<SearchIndexStatus>("search-index-status", (event) => callback(event.payload));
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
