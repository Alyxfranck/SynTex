import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import type { PdfPosition } from "@/core/types";

const DEFAULT_SCALE = "1";
const DRAWING_DELAY = 100;
const WHEEL_THROTTLE_MS = 20;
const POSITION_DEBOUNCE_MS = 300;
/** Reveal the document anyway if the first page hasn't reported rendering by then. */
const READY_TIMEOUT_MS = 2500;

type Options = {
  doc: PDFDocumentProxy | null;
  container: RefObject<HTMLDivElement | null>;
  viewer: RefObject<HTMLDivElement | null>;
  /** Where to resume; only read when the document opens. savedAt === 0 means start at the top. */
  initialPosition: PdfPosition;
  /** Called shortly after scrolling or zooming stops. */
  onPositionChange: (position: PdfPosition) => void;
};

/**
 * Continuous-scroll PDF viewing on pdf.js's own PDFViewer (text layer, links,
 * cursor-anchored zoom), the same engine the original Viewer uses.
 */
export function usePdfViewer({ doc, container, viewer: viewerElement, initialPosition, onPositionChange }: Options) {
  const viewerRef = useRef<PDFViewer | null>(null);
  const linkServiceRef = useRef<PDFLinkService | null>(null);
  const eventBusRef = useRef<EventBus | null>(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [findMatches, setFindMatches] = useState({ current: 0, total: 0 });
  /** True once the saved position is restored and the page you land on is drawn. */
  const [ready, setReady] = useState(false);
  const initialRef = useRef(initialPosition);
  const restoreStarted = useRef(false);
  // The saved position may arrive after the tab opens; use the latest one until restoring begins.
  if (!restoreStarted.current) initialRef.current = initialPosition;
  const changeRef = useRef(onPositionChange);
  changeRef.current = onPositionChange;

  useEffect(() => {
    const containerEl = container.current;
    const viewerEl = viewerElement.current;
    if (!doc || !containerEl || !viewerEl) return;
    restoreStarted.current = false;
    setReady(false);

    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus });
    const findController = new PDFFindController({ linkService, eventBus });
    const viewer = new PDFViewer({
      container: containerEl,
      viewer: viewerEl,
      eventBus,
      linkService,
      findController,
      textLayerMode: 2,
      annotationMode: 2,
      annotationEditorMode: 0,
      removePageBorders: false,
    });
    linkService.setViewer(viewer);
    viewerRef.current = viewer;
    linkServiceRef.current = linkService;
    eventBusRef.current = eventBus;
    setFindMatches({ current: 0, total: 0 });

    const onMatchesCount = (event: { matchesCount?: { current: number; total: number } }) => {
      if (event.matchesCount) setFindMatches({ current: event.matchesCount.current, total: event.matchesCount.total });
    };
    eventBus.on("updatefindmatchescount", onMatchesCount);
    eventBus.on("updatefindcontrolstate", onMatchesCount);

    // Nothing is reported until the saved position has been restored, so the
    // intermediate scroll positions during loading never overwrite it.
    let restored = false;
    let positionTimer: number | undefined;
    // The document stays hidden until the page we land on has been drawn at the final scale.
    const rendered = new Set<number>();
    let targetPage = 1;
    let readyTimer: number | undefined;

    function maybeReady() {
      if (!restored || !rendered.has(targetPage)) return;
      window.clearTimeout(readyTimer);
      setReady(true);
    }

    function currentPosition(): PdfPosition | null {
      const pageNumber = viewer.currentPageNumber;
      const pageView = viewer.getPageView(pageNumber - 1);
      if (!pageView) return null;
      return {
        page: pageNumber,
        zoom: viewer.currentScale,
        offset: containerEl!.scrollTop - pageView.div.offsetTop,
        savedAt: Date.now(),
      };
    }

    function reportPosition() {
      positionTimer = undefined;
      const position = restored ? currentPosition() : null;
      if (position) changeRef.current(position);
    }

    function schedulePositionReport() {
      if (!restored) return;
      window.clearTimeout(positionTimer);
      positionTimer = window.setTimeout(reportPosition, POSITION_DEBOUNCE_MS);
    }

    function restorePosition() {
      const saved = initialRef.current;
      targetPage = Math.min(Math.max(saved.savedAt > 0 ? saved.page : 1, 1), viewer.pagesCount);
      if (saved.savedAt > 0) {
        const pageView = viewer.getPageView(targetPage - 1);
        if (pageView) containerEl!.scrollTop = pageView.div.offsetTop + saved.offset;
      }
      restored = true;
      maybeReady();
    }

    eventBus.on("pagesinit", () => {
      restoreStarted.current = true;
      const saved = initialRef.current;
      viewer.currentScaleValue = saved.savedAt > 0 ? String(saved.zoom) : DEFAULT_SCALE;
      readyTimer = window.setTimeout(() => setReady(true), READY_TIMEOUT_MS);
      // Page sizes follow the new scale on the next frame; scroll once they have.
      requestAnimationFrame(restorePosition);
    });
    eventBus.on("pagerendered", (event: { pageNumber: number }) => {
      rendered.add(event.pageNumber);
      maybeReady();
    });
    eventBus.on("pagechanging", (event: { pageNumber: number }) => setPage(event.pageNumber));
    eventBus.on("scalechanging", (event: { scale: number }) => {
      rendered.clear();
      setScale(event.scale);
      schedulePositionReport();
    });
    containerEl.addEventListener("scroll", schedulePositionReport, { passive: true });

    setPage(1);
    viewer.setDocument(doc);
    linkService.setDocument(doc, null);

    // Same wheel zoom as the original Viewer: accumulate deltas, throttle to 20ms,
    // and let pdf.js scale around the cursor with a deferred canvas redraw.
    let lastFire = 0;
    let accumulated = 0;
    let origin: [number, number] | null = null;
    let trailing: number | undefined;

    function fireZoom() {
      lastFire = performance.now();
      const delta = accumulated;
      const at = origin;
      accumulated = 0;
      origin = null;
      if (delta === 0) return;
      viewer.updateScale({ steps: delta < 0 ? 1 : -1, drawingDelay: DRAWING_DELAY, origin: at ?? undefined });
    }

    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      accumulated += event.deltaY;
      origin = [event.clientX, event.clientY];
      if (performance.now() - lastFire >= WHEEL_THROTTLE_MS) {
        fireZoom();
      } else {
        window.clearTimeout(trailing);
        trailing = window.setTimeout(fireZoom, WHEEL_THROTTLE_MS);
      }
    }
    containerEl.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.clearTimeout(trailing);
      window.clearTimeout(readyTimer);
      containerEl.removeEventListener("wheel", onWheel);
      containerEl.removeEventListener("scroll", schedulePositionReport);
      if (positionTimer !== undefined) {
        window.clearTimeout(positionTimer);
        reportPosition();
      }
      restored = false;
      viewer.setDocument(null as never);
      linkService.setDocument(null as never, null);
      viewerRef.current = null;
      linkServiceRef.current = null;
      eventBusRef.current = null;
    };
  }, [doc, container, viewerElement]);

  const goToPage = useCallback((target: number) => {
    const viewer = viewerRef.current;
    if (viewer && target >= 1 && target <= viewer.pagesCount) viewer.currentPageNumber = target;
  }, []);

  /** Highlights `query` in the document and scrolls to its first match from the current page on. */
  const find = useCallback((query: string, caseSensitive = false) => {
    if (!query) {
      setFindMatches({ current: 0, total: 0 });
      eventBusRef.current?.dispatch("findbarclose", { source: viewerRef.current });
      return;
    }
    eventBusRef.current?.dispatch("find", {
      source: viewerRef.current,
      type: "",
      query,
      caseSensitive,
      entireWord: false,
      highlightAll: true,
      findPrevious: false,
      matchDiacritics: false,
    });
  }, []);

  const findAgain = useCallback((query: string, caseSensitive: boolean, findPrevious: boolean) => {
    if (!query) return;
    eventBusRef.current?.dispatch("find", {
      source: viewerRef.current,
      type: "again",
      query,
      caseSensitive,
      entireWord: false,
      highlightAll: true,
      findPrevious,
      matchDiacritics: false,
    });
  }, []);

  const clearFind = useCallback(() => {
    setFindMatches({ current: 0, total: 0 });
    eventBusRef.current?.dispatch("findbarclose", { source: viewerRef.current });
  }, []);

  const goToDestination = useCallback(async (destination: string | unknown[]) => {
    if (!linkServiceRef.current) throw new Error("The PDF is not ready for navigation");
    await linkServiceRef.current.goToDestination(destination);
  }, []);

  const zoomIn = useCallback(() => viewerRef.current?.increaseScale({ drawingDelay: DRAWING_DELAY }), []);
  const zoomOut = useCallback(() => viewerRef.current?.decreaseScale({ drawingDelay: DRAWING_DELAY }), []);
  const resetZoom = useCallback(() => {
    if (viewerRef.current) viewerRef.current.currentScaleValue = DEFAULT_SCALE;
  }, []);

  return { page, numPages: doc?.numPages ?? 0, scale, ready, goToPage, find, findAgain, clearFind, findMatches, goToDestination, zoomIn, zoomOut, resetZoom };
}
