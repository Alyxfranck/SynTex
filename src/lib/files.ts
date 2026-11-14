import type { WorkspaceEntry } from "@/core/types";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Makes paths from the file system and from watcher events comparable. */
export function normalizePath(path: string): string {
  return path.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
}

/** Folders first, then names in natural order (file2 before file10). */
export function sortEntries(entries: WorkspaceEntry[]): WorkspaceEntry[] {
  return [...entries].sort(
    (a, b) =>
      Number(b.isDirectory) - Number(a.isDirectory) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
  );
}
