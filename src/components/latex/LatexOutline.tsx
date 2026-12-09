import { useState } from "react";
import { BookMarked, ChevronDown, ChevronRight, Hash } from "lucide-react";
import type { LatexOutlineItem } from "@/core/types";
import { activeLatexOutlineId } from "@/lib/latexOutline";

export type LatexOutlineSidebarState = {
  tabId: string;
  items: LatexOutlineItem[];
  cursorLine: number;
  onNavigate: (line: number) => void;
};

function OutlineNode({
  item,
  depth,
  activeId,
  onNavigate,
}: {
  item: LatexOutlineItem;
  depth: number;
  activeId: string | null;
  onNavigate: (line: number) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const hasChildren = item.children.length > 0;

  return (
    <li>
      <div
        className={`bookmark-row ${activeId === item.id ? "selected" : ""}`}
        style={{ paddingLeft: `${6 + depth * 12}px` }}
      >
        {hasChildren ? (
          <button
            className="bookmark-toggle"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${item.title}`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="bookmark-toggle-spacer" />
        )}
        <button
          className="bookmark-link"
          title={`${item.title} (line ${item.line})`}
          onClick={() => onNavigate(item.line)}
        >
          {hasChildren ? <BookMarked size={14} /> : <Hash size={13} />}
          <span className="tree-name">{item.title}</span>
        </button>
      </div>
      {hasChildren && expanded && (
        <ul className="tree">
          {item.children.map((child) => (
            <OutlineNode
              key={child.id}
              item={child}
              depth={depth + 1}
              activeId={activeId}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function LatexOutline({ outline }: { outline: LatexOutlineSidebarState }) {
  const [expanded, setExpanded] = useState(true);
  if (outline.items.length === 0) return null;
  const activeId = activeLatexOutlineId(outline.items, outline.cursorLine);

  return (
    <>
      <button
        className="section-label section-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Bookmarks</span>
      </button>
      {expanded && (
        <div className="bookmark-browser">
          <ul className="tree">
            {outline.items.map((item) => (
              <OutlineNode
                key={item.id}
                item={item}
                depth={0}
                activeId={activeId}
                onNavigate={outline.onNavigate}
              />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
