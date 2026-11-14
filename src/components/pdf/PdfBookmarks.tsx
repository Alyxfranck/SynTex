import { useState } from "react";
import { BookMarked, ChevronDown, ChevronRight, Folder } from "lucide-react";
import type { PdfOutlineItem } from "@/core/types";
import { activeOutlineId } from "@/lib/pdfOutline";
import type { PdfOutlineSidebarState } from "@/hooks/usePdfOutline";

function BookmarkItem({ item, depth, activeId, ready, onNavigate }: {
  item: PdfOutlineItem;
  depth: number;
  activeId: string | null;
  ready: boolean;
  onNavigate: (item: PdfOutlineItem) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasChildren = item.children.length > 0;
  const canNavigate = item.destination !== null || item.url !== null;

  return (
    <li>
      <div className={`bookmark-row ${activeId === item.id ? "selected" : ""}`} style={{ paddingLeft: `${6 + depth * 12}px` }}>
        {hasChildren ? (
          <button className="bookmark-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${item.title}`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : <span className="bookmark-toggle-spacer" />}
        <button className="bookmark-link" title={item.title} disabled={(!canNavigate && !hasChildren) || (item.destination !== null && !ready)} onClick={() => canNavigate ? onNavigate(item) : setExpanded(!expanded)}>
          {hasChildren ? <Folder size={14} /> : <BookMarked size={14} />}
          <span className="tree-name">{item.title}</span>
        </button>
      </div>
      {hasChildren && expanded && (
        <ul className="tree">
          {item.children.map((child) => <BookmarkItem key={child.id} item={child} depth={depth + 1} activeId={activeId} ready={ready} onNavigate={onNavigate} />)}
        </ul>
      )}
    </li>
  );
}

export function PdfBookmarks({ outline }: { outline: PdfOutlineSidebarState }) {
  const [expanded, setExpanded] = useState(true);
  if (!outline.items.length && !outline.error) return null;
  const activeId = activeOutlineId(outline.items, outline.page);

  return (
    <>
      <button className="section-label section-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Bookmarks</span>
      </button>
      {expanded && (
        <div className="bookmark-browser">
          {outline.error && <p className="tree-message error" role="alert">{outline.error}</p>}
          <ul className="tree">
            {outline.items.map((item) => (
              <BookmarkItem key={item.id} item={item} depth={0} activeId={activeId} ready={outline.ready} onNavigate={outline.onNavigate} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
