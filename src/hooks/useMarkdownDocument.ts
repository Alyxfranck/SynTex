import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../lib/files.ts";
import { readNote, saveNote } from "../platform/notes.ts";

const AUTOSAVE_DELAY_MS = 800;
type SaveStatus = "loading" | "saved" | "pending" | "saving" | "conflict" | "error";
export type MarkdownHandle = { flush: () => Promise<boolean>; save: () => Promise<boolean> };

function lineSeparator(text: string): string {
  const crlf = text.includes("\r\n");
  if ((crlf && /(^|[^\r])\n|\r(?!\n)/.test(text)) || (!crlf && text.includes("\r"))) {
    throw new Error("Mixed or unsupported line endings. Convert the file to LF or CRLF before editing.");
  }
  return crlf ? "\r\n" : "\n";
}

export function useMarkdownDocument(
  path: string,
  onLoad: (text: string) => void,
  onChange: (text: string) => void,
  onSaved: (text: string) => void,
  autosaveDelayMs = AUTOSAVE_DELAY_MS,
) {
  const [document, setDocument] = useState<{ text: string; separator: string; revision: number } | null>(null);
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [message, setMessage] = useState("");
  const callbacks = useRef({ onLoad, onChange, onSaved });
  callbacks.current = { onLoad, onChange, onSaved };
  const current = useRef("");
  const saved = useRef("");
  const loaded = useRef(false);
  const mounted = useRef(false);
  const blocked = useRef(false);
  const pending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const applyLoaded = useCallback((text: string) => {
    const separator = lineSeparator(text);
    current.current = text;
    saved.current = text;
    loaded.current = true;
    blocked.current = false;
    setDocument((previous) => ({ text, separator, revision: (previous?.revision ?? 0) + 1 }));
    setMessage("");
    setStatus("saved");
    callbacks.current.onLoad(text);
  }, []);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    void readNote(path).then((text) => {
      if (active) applyLoaded(text);
    }).catch((error: unknown) => {
      if (active) {
        console.error("Could not open note:", error);
        setMessage(`Could not open note: ${errorMessage(error)}`);
        setStatus("error");
      }
    });
    return () => {
      active = false;
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, [path, applyLoaded]);

  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    while (pending.current || (loaded.current && current.current !== saved.current)) {
      if (blocked.current) return false;
      if (!pending.current) {
        const draft = current.current;
        const expected = saved.current;
        if (mounted.current) setStatus("saving");
        pending.current = saveNote(path, expected, draft).then((success) => {
          if (!success) {
            blocked.current = true;
            if (mounted.current) {
              setMessage("The file changed on disk. Autosave is paused to protect your edits.");
              setStatus("conflict");
            }
            return false;
          }
          saved.current = draft;
          callbacks.current.onSaved(draft);
          return true;
        }).catch((error: unknown) => {
          console.error("Could not save note:", error);
          blocked.current = true;
          if (mounted.current) {
            setMessage(`Could not save note: ${errorMessage(error)}`);
            setStatus("error");
          }
          return false;
        });
      }
      const operation = pending.current;
      const success = await operation;
      if (pending.current === operation) pending.current = null;
      if (!success) return false;
    }
    if (loaded.current && mounted.current) setStatus("saved");
    return true;
  }, [path]);

  const edit = useCallback((text: string) => {
    current.current = text;
    callbacks.current.onChange(text);
    if (blocked.current) return;
    setStatus(text === saved.current && !pending.current ? "saved" : "pending");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), autosaveDelayMs);
  }, [flush, autosaveDelayMs]);

  const retry = useCallback(() => {
    blocked.current = false;
    setMessage("");
    void flush();
  }, [flush]);

  const reload = useCallback(async () => {
    try {
      const before = current.current;
      const text = await readNote(path);
      if (current.current !== before) {
        setMessage("The note was edited while reloading. Your edits were kept; try again.");
        setStatus("conflict");
        blocked.current = true;
        return;
      }
      applyLoaded(text);
    } catch (error) {
      console.error("Could not reload note:", error);
      setMessage(`Could not reload note: ${errorMessage(error)}`);
      setStatus("error");
    }
  }, [applyLoaded, path]);

  const overwrite = useCallback(async () => {
    try {
      const disk = await readNote(path);
      saved.current = disk;
      blocked.current = false;
      setMessage("");
      await flush();
    } catch (error) {
      console.error("Could not check the current note:", error);
      setMessage(`Could not check the current note: ${errorMessage(error)}`);
      setStatus("error");
    }
  }, [flush, path]);

  return { document, status, message, edit, flush, retry, reload, overwrite };
}
