import { useEffect } from "react";

const ZOOM_KEYS = new Set(["=", "+", "-", "_", "0"]);

/**
 * The webview must receive zoom gestures for the PDF viewer to see them, which
 * also enables its native page zoom. Cancel that everywhere so only the PDF
 * zooms and the app chrome never scales.
 */
export function usePreventPageZoom() {
  useEffect(() => {
    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    }
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && ZOOM_KEYS.has(event.key)) event.preventDefault();
    }
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
