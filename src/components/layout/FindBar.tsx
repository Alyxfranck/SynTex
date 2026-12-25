import { useEffect, useRef } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, X } from "lucide-react";

type FindBarProps = {
  open: boolean;
  focusToken: number;
  query: string;
  caseSensitive: boolean;
  current: number;
  total: number;
  onQueryChange: (query: string) => void;
  onToggleCaseSensitive: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
};

export function FindBar({
  open,
  focusToken,
  query,
  caseSensitive,
  current,
  total,
  onQueryChange,
  onToggleCaseSensitive,
  onNext,
  onPrevious,
  onClose,
}: FindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open, focusToken]);

  if (!open) return null;

  const trimmed = query.length > 0;
  const countLabel = !trimmed ? "" : total > 0 ? `${current} / ${total}` : "No results";

  return (
    <div
      className="find-bar"
      role="search"
      aria-label="Find in document"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) onPrevious();
          else onNext();
        }
      }}
    >
      <div className="find-bar-input-wrap">
        <input
          ref={inputRef}
          className="find-bar-input"
          type="text"
          placeholder="Find"
          aria-label="Find in document"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        <button
          type="button"
          className="find-bar-toggle"
          title="Match Case"
          aria-label="Match Case"
          aria-pressed={caseSensitive}
          onClick={onToggleCaseSensitive}
        >
          <CaseSensitive size={14} />
        </button>
      </div>
      {countLabel && (
        <span className={`find-bar-count ${total === 0 ? "empty" : ""}`} role="status">
          {countLabel}
        </span>
      )}
      <button
        type="button"
        className="find-bar-btn"
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        disabled={total === 0}
        onClick={onPrevious}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className="find-bar-btn"
        title="Next match (Enter)"
        aria-label="Next match"
        disabled={total === 0}
        onClick={onNext}
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        className="find-bar-btn"
        title="Close (Escape)"
        aria-label="Close find bar"
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </div>
  );
}
