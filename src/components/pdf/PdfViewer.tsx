import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import "pdfjs-dist/web/pdf_viewer.css";
import { FindBar } from "@/components/layout/FindBar";
import { Button } from "@/components/ui/button";
import { usePdfDocument } from "@/hooks/usePdfDocument";
import { usePdfOutline, type PdfOutlineSidebarState } from "@/hooks/usePdfOutline";
import { usePdfViewer } from "@/hooks/usePdfViewer";
import { useShortcuts } from "@/hooks/useShortcuts";
import { errorMessage } from "@/lib/files";
import { openExternalUrl } from "@/platform/window";
import type { PdfOutlineItem, PdfPosition, PdfTab } from "@/core/types";

type PdfViewerProps = {
  tab: PdfTab;
  /** Every open PDF stays mounted so switching tabs is instant. */
  active: boolean;
  focused: boolean;
  dark: boolean;
  onPositionChange: (position: PdfPosition) => void;
  onOutlineChange: (outline: PdfOutlineSidebarState) => void;
  /** Page to show, for example from a search result or SyncTeX jump; each new `token` is one request. */
  navigation: { page: number; term: string | null; synctex?: { x: number; y: number } | null; token: number } | null;
  /** Incrementing this reloads the PDF bytes from disk (e.g. after a LaTeX compile). */
  reloadToken?: number;
  /** Called when the user double-clicks a PDF page to jump back to the `.tex` source via SyncTeX. */
  onSyncTexInverse?: (pdfPath: string, page: number, x: number, y: number) => void;
};

const CSS_UNITS = 96 / 72;

export function PdfViewer({ tab, active, focused, dark, onPositionChange, onOutlineChange, navigation, reloadToken = 0, onSyncTexInverse }: PdfViewerProps) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const { doc, error } = usePdfDocument(tab.path, reloadToken);
  const outline = usePdfOutline(doc);
  const { page, numPages, scale, ready, goToPage, find, findAgain, clearFind, findMatches, goToDestination, zoomIn, zoomOut, resetZoom } = usePdfViewer({
    doc,
    container,
    viewer,
    initialPosition: tab.position,
    onPositionChange,
  });
  const [pageText, setPageText] = useState("1");
  const [bookmarkError, setBookmarkError] = useState("");
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusToken, setFindFocusToken] = useState(0);
  const [findQuery, setFindQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const handledNavigation = useRef<number | null>(null);

  useEffect(() => {
    setHasLoadedOnce(false);
  }, [tab.path]);

  useEffect(() => {
    if (ready) setHasLoadedOnce(true);
  }, [ready]);

  useEffect(() => {
    if (!ready || !navigation || handledNavigation.current === navigation.token) return;
    handledNavigation.current = navigation.token;
    goToPage(navigation.page);
    // The search starts at the page we just went to, so the highlighted match is on that page.
    if (navigation.term) find(navigation.term);
    if (navigation.synctex && viewer.current) {
      const { y } = navigation.synctex;
      const targetPage = navigation.page;
      const timer = window.setTimeout(() => {
        const pageEl = viewer.current?.querySelector<HTMLElement>(`.page[data-page-number="${targetPage}"]`);
        if (!pageEl) return;
        const marker = document.createElement("div");
        marker.className = "synctex-flash";
        marker.style.top = `${Math.max(0, y * scale * CSS_UNITS - 10)}px`;
        pageEl.appendChild(marker);
        window.setTimeout(() => marker.remove(), 1400);
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [ready, navigation, goToPage, find, scale]);

  const navigateBookmark = useCallback((item: PdfOutlineItem) => {
    setBookmarkError("");
    const navigation = item.destination !== null
      ? item.page !== null
        ? goToDestination(item.destination)
        : Promise.reject(new Error("The bookmark destination could not be resolved"))
      : item.url ? openExternalUrl(item.url) : Promise.reject(new Error("Bookmark has no destination"));
    void navigation.catch((err: unknown) => {
      console.error("Could not open PDF bookmark:", err);
      setBookmarkError(`Could not open bookmark: ${errorMessage(err)}`);
    });
  }, [goToDestination]);

  useEffect(() => {
    if (focused) {
      onOutlineChange({
        tabId: tab.id,
        items: outline?.items ?? [],
        page,
        ready,
        error: outline?.error || bookmarkError,
        onNavigate: navigateBookmark,
      });
    }
  }, [focused, tab.id, outline, page, ready, bookmarkError, navigateBookmark, onOutlineChange]);

  useEffect(() => setPageText(String(page)), [page]);

  const openFind = useCallback(() => {
    const selected = window.getSelection()?.toString().trim();
    if (selected && !selected.includes("\n") && selected.length <= 120) {
      setFindQuery(selected);
    }
    setFindOpen(true);
    setFindFocusToken((token) => token + 1);
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    clearFind();
    container.current?.focus();
  }, [clearFind]);

  useEffect(() => {
    if (!findOpen || !ready) return;
    find(findQuery, findCaseSensitive);
  }, [findOpen, ready, findQuery, findCaseSensitive, find]);

  useShortcuts(
    [
      { key: "f", action: openFind },
      { key: "=", action: zoomIn },
      { key: "+", shift: true, action: zoomIn },
      { key: "-", action: zoomOut },
      { key: "0", action: resetZoom },
    ],
    focused,
  );

  function commitPage() {
    const target = Number.parseInt(pageText, 10);
    if (Number.isNaN(target)) setPageText(String(page));
    else goToPage(Math.min(Math.max(target, 1), numPages));
  }

  return (
    <div className={`pdf-pane ${active ? "active" : ""}`} inert={!active}>
      <header className="viewer-toolbar">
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
      <div className={`document-area ${dark ? "pdf-dark" : ""} ${ready || hasLoadedOnce ? "ready" : ""}`}>
        <FindBar
          open={findOpen}
          focusToken={findFocusToken}
          query={findQuery}
          caseSensitive={findCaseSensitive}
          current={findMatches.current}
          total={findMatches.total}
          onQueryChange={setFindQuery}
          onToggleCaseSensitive={() => setFindCaseSensitive((v) => !v)}
          onNext={() => findAgain(findQuery, findCaseSensitive, false)}
          onPrevious={() => findAgain(findQuery, findCaseSensitive, true)}
          onClose={closeFind}
        />
        <div
          className="viewer-container"
          ref={container}
          tabIndex={0}
          aria-label="PDF pages"
          onDoubleClick={(event) => {
            if (!onSyncTexInverse || !ready) return;
            const target = event.target instanceof HTMLElement ? event.target : null;
            const pageEl = target?.closest<HTMLElement>(".page[data-page-number]");
            if (!pageEl) return;
            const pageNum = Number.parseInt(pageEl.dataset.pageNumber ?? "", 10);
            if (!Number.isFinite(pageNum) || pageNum < 1) return;
            const rect = pageEl.getBoundingClientRect();
            const pdfX = (event.clientX - rect.left) / (scale * CSS_UNITS);
            const pdfY = (event.clientY - rect.top) / (scale * CSS_UNITS);
            onSyncTexInverse(tab.path, pageNum, pdfX, pdfY);
          }}
        >
          <div className="pdfViewer" ref={viewer} />
        </div>
        {error ? (
          <div className="document-message error" role="alert">{error}</div>
        ) : (
          <div className="pdf-loading" role="status" aria-label="Opening PDF" aria-hidden={ready || hasLoadedOnce}>
            <div className="spinner" />
          </div>
        )}
      </div>
    </div>
  );
}
