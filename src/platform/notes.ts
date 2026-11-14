import { invoke } from "@tauri-apps/api/core";

export const readNote = (path: string) => invoke<string>("read_note", { path });
export const saveNote = (path: string, expected: string, content: string) =>
  invoke<boolean>("save_note", { path, expected, content });
export const readNoteImage = (notePath: string, source: string) =>
  invoke<number[]>("read_note_image", { notePath, source });
