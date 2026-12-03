import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { EMPTY_SEARCH_INDEX_STATUS, type SearchIndexStatus, type Workspace } from "@/core/types";
import { errorMessage } from "@/lib/files";
import { onSearchIndexStatus, setPdfOcr, startSearchIndex } from "@/platform/workspace";

const START_DELAY_MS = 1000;
const OCR_STORAGE_KEY = "syntex.pdfOcr";

function loadOcrSetting(): boolean {
  try {
    return window.localStorage.getItem(OCR_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * Keeps the search index current: asks the backend to scan the open folders,
 * follows its progress, and holds the OCR setting. `version` increases when a
 * run finished after changing the index, so an open search can refresh.
 */
export function useSearchIndex(workspaces: Workspace[]) {
  const [status, setStatus] = useState<SearchIndexStatus>(EMPTY_SEARCH_INDEX_STATUS);
  const [version, setVersion] = useState(0);
  const [ocrEnabled, setOcrEnabledState] = useState(loadOcrSetting);
  const wasRunning = useRef(false);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void onSearchIndexStatus((next) => {
      if (!active) return;
      setStatus(next);
      if (wasRunning.current && !next.running && next.updated > 0) setVersion((current) => current + 1);
      wasRunning.current = next.running;
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch((err: unknown) => {
      if (active) setStatus((current) => ({ ...current, error: `Could not follow indexing: ${errorMessage(err)}` }));
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void setPdfOcr(ocrEnabled).catch((err: unknown) => {
      if (active) setStatus((current) => ({ ...current, error: `Could not change the OCR setting: ${errorMessage(err)}` }));
    });
    return () => { active = false; };
  }, [ocrEnabled]);

  useEffect(() => {
    if (!isTauri()) return;
    if (workspaces.length === 0) {
      setStatus((current) => ({ ...EMPTY_SEARCH_INDEX_STATUS, ocrAvailable: current.ocrAvailable }));
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void startSearchIndex().then((next) => {
        if (active) setStatus((current) => (current.running ? current : next));
      }).catch((err: unknown) => {
        if (active) setStatus((current) => ({ ...current, error: `Could not start indexing: ${errorMessage(err)}` }));
      });
    }, START_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [workspaces]);

  const setOcrEnabled = useCallback((enabled: boolean) => {
    setOcrEnabledState(enabled);
    try {
      window.localStorage.setItem(OCR_STORAGE_KEY, enabled ? "on" : "off");
    } catch {
      // The setting still applies for this session.
    }
  }, []);

  return { status, version, ocrEnabled, setOcrEnabled };
}
