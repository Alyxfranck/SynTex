import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PdfOutlineItem } from "@/core/types";
import { errorMessage } from "@/lib/files";
import { loadPdfOutline } from "@/lib/pdfOutline";

export type PdfOutlineSidebarState = {
  tabId: string;
  items: PdfOutlineItem[];
  page: number;
  ready: boolean;
  error: string;
  onNavigate: (item: PdfOutlineItem) => void;
};

export function usePdfOutline(doc: PDFDocumentProxy | null) {
  const [result, setResult] = useState<{ doc: PDFDocumentProxy; items: PdfOutlineItem[]; error: string } | null>(null);

  useEffect(() => {
    if (!doc) return;
    let active = true;
    void loadPdfOutline(doc).then(
      (items) => { if (active) setResult({ doc, items, error: "" }); },
      (error: unknown) => {
        if (active) {
          console.error("Could not load PDF bookmarks:", error);
          setResult({ doc, items: [], error: `Could not load bookmarks: ${errorMessage(error)}` });
        }
      },
    );
    return () => { active = false; };
  }, [doc]);

  return result?.doc === doc ? result : null;
}
