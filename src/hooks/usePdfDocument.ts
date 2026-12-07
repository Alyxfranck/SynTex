import { useEffect, useState } from "react";
import { readFile } from "@tauri-apps/plugin-fs";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { errorMessage } from "@/lib/files";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Loads a PDF from disk and releases it when the path or reload token changes or the viewer unmounts. */
export function usePdfDocument(path: string, reloadToken = 0) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let loadingTask: ReturnType<typeof pdfjs.getDocument> | undefined;

    async function load() {
      setError("");
      try {
        const data = await readFile(path);
        if (!active) return;
        const assetUrl = new URL("pdfjs/", window.location.href).href;
        loadingTask = pdfjs.getDocument({
          data,
          cMapUrl: `${assetUrl}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${assetUrl}standard_fonts/`,
          wasmUrl: `${assetUrl}wasm/`,
        });
        const loaded = await loadingTask.promise;
        if (active) setDoc(loaded);
      } catch (err) {
        if (active) setError(`Could not open PDF: ${errorMessage(err)}`);
      }
    }

    void load();
    return () => {
      active = false;
      if (loadingTask) {
        void loadingTask.destroy().catch((err: unknown) => console.error("Could not close PDF:", err));
      }
    };
  }, [path, reloadToken]);

  return { doc, error };
}
