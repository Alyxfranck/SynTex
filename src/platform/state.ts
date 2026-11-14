import { invoke, isTauri } from "@tauri-apps/api/core";
import { normalizePath } from "@/lib/files";
import type { PdfPosition } from "@/core/types";

/** Returns null when nothing was saved, or when running outside the desktop app. */
export async function loadReadingPosition(path: string): Promise<PdfPosition | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<PdfPosition | null>("get_reading_position", { key: normalizePath(path) });
  } catch (err) {
    console.error("Could not load reading position:", err);
    return null;
  }
}

export async function saveReadingPosition(path: string, position: PdfPosition): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("set_reading_position", { key: normalizePath(path), position });
  } catch (err) {
    console.error("Could not save reading position:", err);
  }
}
