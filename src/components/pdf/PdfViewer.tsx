import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, ZoomIn, ZoomOut } from "lucide-react";
import "pdfjs-dist/web/pdf_viewer.css";
import { Button } from "@/components/ui/button";
import { usePdfDocument } from "@/hooks/usePdfDocument";
import { usePdfViewer } from "@/hooks/usePdfViewer";
import { useShortcuts } from "@/hooks/useShortcuts";
import type { PdfPosition, PdfTab } from "@/core/types";

type PdfViewerProps = {
  tab: PdfTab;
  /** Every open PDF stays mounted so switching tabs is instant; only the active one is shown. */
  active: boolean;
  dark: boolean;
  onPositionChange: (position: PdfPosition) => void;
};

export function PdfViewer({ tab, active, dark, onPositionChange }: PdfViewerProps) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const { doc, error } = usePdfDocument(tab.path);
  const { page, numPages, scale, ready, goToPage, zoomIn, zoomOut, resetZoom } = usePdfViewer({
    doc,
    container,
    viewer,
    initialPosition: tab.position,
    onPositionChange,
  });
  const [pageText, setPageText] = useState("1");

  useEffect(() => setPageText(String(page)), [page]);

  useShortcuts(
    [
      { key: "=", action: zoomIn },
      { key: "+", shift: true, action: zoomIn },
      { key: "-", action: zoomOut },
      { key: "0", action: resetZoom },
    ],
    active,
  );

  function commitPage() {
    const target = Number.parseInt(pageText, 10);
    if (Number.isNaN(target)) setPageText(String(page));
    else goToPage(Math.min(Math.max(target, 1), numPages));
  }

  return (
    <div className={`pdf-pane ${active ? "active" : ""}`} inert={!active}>
      <header className="viewer-toolbar">
        <div className="document-title">
          <FileText size={14} />
          <span title={tab.title}>{tab.title}</span>
        </div>
        <div className="viewer-controls">
          <Button variant="ghost" size="icon-sm" aria-label="Previous page" title="Previous Page" disabled={!doc || page <= 1} onClick={() => goToPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <div className="page-info">
            <input
              className="page-input"
              type="number"
              min={1}
              max={numPages || undefined}
              value={pageText}
              disabled={!doc}
              aria-label="Page number"
              onChange={(event) => setPageText(event.target.value)}
              onBlur={commitPage}
              onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            />
            <span>/</span>
            <span>{numPages}</span>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Next page" title="Next Page" disabled={!doc || page >= numPages} onClick={() => goToPage(page + 1)}>
            <ChevronRight />
          </Button>
          <span className="separator" />
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom Out (Ctrl+-)" disabled={!doc} onClick={zoomOut}>
            <ZoomOut />
          </Button>
          <span className="zoom-level">{Math.round(scale * 100)}%</span>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom In (Ctrl+=)" disabled={!doc} onClick={zoomIn}>
            <ZoomIn />
          </Button>
        </div>
      </header>
      <div className={`document-area ${dark ? "pdf-dark" : ""} ${ready ? "ready" : ""}`}>
        <div className="viewer-container" ref={container}>
          <div className="pdfViewer" ref={viewer} />
        </div>
        {error ? (
          <div className="document-message error" role="alert">{error}</div>
        ) : (
          <div className="pdf-loading" role="status" aria-label="Opening PDF" aria-hidden={ready}>
            <div className="spinner" />
          </div>
        )}
      </div>
    </div>
  );
}
