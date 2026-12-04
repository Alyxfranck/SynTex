import { useRef, useState, type CSSProperties, type ReactNode } from "react";

type AppShellProps = {
  titleBar: ReactNode;
  sidebar: ReactNode;
  sidebarOpen: boolean;
  children: ReactNode;
};

const DEFAULT_SIDEBAR_WIDTH = 240;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 520;
const STORAGE_KEY = "syntex.sidebarWidth";

function clampSidebarWidth(width: number) {
  const viewportMax = typeof window !== "undefined" ? Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - 260) : MAX_SIDEBAR_WIDTH;
  return Math.round(Math.min(MAX_SIDEBAR_WIDTH, viewportMax, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

function loadSidebarWidth() {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_WIDTH) return clampSidebarWidth(saved);
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

export function AppShell({ titleBar, sidebar, sidebarOpen, children }: AppShellProps) {
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth);
  const [resizing, setResizing] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const commitWidth = (next: number) => {
    const clamped = clampSidebarWidth(next);
    setSidebarWidth(clamped);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage access errors.
    }
  };

  const updateFromClientX = (clientX: number) => {
    const left = layoutRef.current?.getBoundingClientRect().left ?? 0;
    commitWidth(clientX - left);
  };

  const stopResizing = () => {
    dragging.current = false;
    setResizing(false);
  };

  const layoutStyle = { "--sidebar-w": `${sidebarWidth}px` } as CSSProperties;

  return (
    <div className="app">
      {titleBar}
      <div className="main-layout" ref={layoutRef} style={layoutStyle}>
        <aside className={`app-sidebar ${sidebarOpen ? "" : "collapsed"} ${resizing ? "resizing" : ""}`} inert={!sidebarOpen}>
          <div className="sidebar-content">{sidebar}</div>
        </aside>
        {sidebarOpen && (
          <div
            className={`sidebar-resizer ${resizing ? "active" : ""}`}
            role="separator"
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onDoubleClick={() => commitWidth(DEFAULT_SIDEBAR_WIDTH)}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              dragging.current = true;
              setResizing(true);
              event.currentTarget.setPointerCapture(event.pointerId);
              updateFromClientX(event.clientX);
            }}
            onPointerMove={(event) => {
              if (dragging.current) updateFromClientX(event.clientX);
            }}
            onPointerUp={stopResizing}
            onPointerCancel={stopResizing}
            onLostPointerCapture={stopResizing}
            onKeyDown={(event) => {
              let next = sidebarWidth;
              if (event.key === "ArrowLeft") next -= 16;
              else if (event.key === "ArrowRight") next += 16;
              else if (event.key === "Home") next = MIN_SIDEBAR_WIDTH;
              else if (event.key === "End") next = MAX_SIDEBAR_WIDTH;
              else return;
              event.preventDefault();
              commitWidth(next);
            }}
          />
        )}
        <main className="viewer">{children}</main>
      </div>
    </div>
  );
}
