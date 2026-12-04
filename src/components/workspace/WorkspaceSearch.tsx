import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CaseSensitive, ChevronDown, ChevronRight, Ellipsis, Regex, WholeWord } from "lucide-react";
import { FileIcon } from "@/components/workspace/FileIcon";
import { errorMessage } from "@/lib/files";
import { searchWorkspaces } from "@/platform/workspace";
import {
  DEFAULT_SEARCH_OPTIONS,
  type SearchIndexStatus,
  type SearchOptions,
  type Workspace,
  type WorkspaceSearchFile,
  type WorkspaceSearchHit,
  type WorkspaceSearchResponse,
} from "@/core/types";

type Props = {
  workspaces: Workspace[];
  index: SearchIndexStatus;
  /** Changes when the search index changed, so the current search is run again. */
  indexVersion: number;
  ocrEnabled: boolean;
  onOcrChange: (enabled: boolean) => void;
  /** True while the search view is the visible one. */
  active: boolean;
  /** Each new value asks for the search box to be focused. */
  focusToken: number;
  onOpen: (file: WorkspaceSearchFile, hit: WorkspaceSearchHit | null) => void;
};

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function Highlighted({ text, needle }: { text: string; needle: string | null }) {
  const start = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (!needle || start < 0) return <>{text}</>;
  return <>{text.slice(0, start)}<mark>{text.slice(start, start + needle.length)}</mark>{text.slice(start + needle.length)}</>;
}

function hitLabel(hit: WorkspaceSearchHit) {
  if (hit.page !== null) return `p. ${hit.page}`;
  if (hit.line !== null) return `${hit.line}`;
  return "";
}

export function WorkspaceSearch({ workspaces, index, indexVersion, ocrEnabled, onOcrChange, active, focusToken, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<SearchOptions>(DEFAULT_SEARCH_OPTIONS);
  const [showFilters, setShowFilters] = useState(false);
  const [response, setResponse] = useState<WorkspaceSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const handledFocus = useRef(0);

  useEffect(() => {
    if (!active || focusToken === handledFocus.current) return;
    handledFocus.current = focusToken;
    input.current?.focus();
    input.current?.select();
  }, [active, focusToken]);

  useEffect(() => {
    let current = true;
    const term = query.trim();
    setError("");
    if (!term || workspaces.length === 0) {
      setResponse(null);
      setLoading(false);
      return () => { current = false; };
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      void searchWorkspaces(term, options).then((result) => {
        if (current) setResponse(result);
      }).catch((err: unknown) => {
        if (current) {
          setResponse(null);
          setError(errorMessage(err));
        }
      }).finally(() => {
        if (current) setLoading(false);
      });
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [query, options, workspaces, indexVersion]);

  function toggle(option: "caseSensitive" | "wholeWord" | "regex") {
    setOptions((previous) => ({ ...previous, [option]: !previous[option] }));
  }

  function toggleCollapsed(path: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  function moveFocus(from: HTMLElement, step: 1 | -1) {
    const items = Array.from(results.current?.querySelectorAll<HTMLElement>("[data-result]") ?? []);
    const next = items.indexOf(from) + step;
    if (next < 0) input.current?.focus();
    else items[Math.min(next, items.length - 1)]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target === input.current) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        results.current?.querySelector<HTMLElement>("[data-result]")?.focus();
      } else if (event.key === "Escape") {
        setQuery("");
      }
      return;
    }
    if (!target.hasAttribute("data-result")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(target, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape") {
      input.current?.focus();
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && target.dataset.file) {
      const isCollapsed = collapsed.has(target.dataset.file);
      if ((event.key === "ArrowLeft") !== isCollapsed) toggleCollapsed(target.dataset.file);
    }
  }

  const textDone = Math.max(0, index.updated - index.ocrDone);
  const indexing = index.running && index.pending > 0 && textDone < index.pending;
  const recognizing = index.running && index.ocrEnabled && index.ocrPending > index.ocrDone;
  const matchedTotal = response?.files.length ?? 0;

  return (
    <div className="sidebar-panel" onKeyDown={onKeyDown}>
      <h2 className="section-label">Search</h2>
      <div className="sidebar-search">
        <div className="sidebar-search-box">
          <input
            ref={input}
            aria-label="Search workspaces"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="sidebar-search-toggles">
            <button aria-label="Match case" title="Match Case" aria-pressed={options.caseSensitive} onClick={() => toggle("caseSensitive")}><CaseSensitive size={14} /></button>
            <button aria-label="Match whole word" title="Match Whole Word" aria-pressed={options.wholeWord} onClick={() => toggle("wholeWord")}><WholeWord size={14} /></button>
            <button aria-label="Use regular expression" title="Use Regular Expression" aria-pressed={options.regex} onClick={() => toggle("regex")}><Regex size={14} /></button>
          </div>
        </div>
        <div className="sidebar-search-actions">
          <button aria-label="Toggle search details" title="Toggle Search Details" aria-pressed={showFilters} onClick={() => setShowFilters((shown) => !shown)}>
            <Ellipsis size={15} />
          </button>
        </div>
      </div>
      {showFilters && (
        <div className="sidebar-search-filters">
          <label className="sidebar-filter-field">
            <span>files to include</span>
            <input aria-label="Files to include" placeholder="e.g. *.md, notes" value={options.include} onChange={(event) => setOptions((previous) => ({ ...previous, include: event.target.value }))} />
          </label>
          <label className="sidebar-filter-field">
            <span>files to exclude</span>
            <input aria-label="Files to exclude" placeholder="e.g. archive" value={options.exclude} onChange={(event) => setOptions((previous) => ({ ...previous, exclude: event.target.value }))} />
          </label>
          {index.ocrAvailable && (
            <label className="sidebar-check">
              <input type="checkbox" checked={ocrEnabled} onChange={(event) => onOcrChange(event.target.checked)} />
              <span>Read scanned PDFs (OCR)</span>
            </label>
          )}
        </div>
      )}
      {workspaces.length === 0 && <p className="sidebar-hint">Open a folder to search.</p>}
      {indexing && <p className="sidebar-hint" role="status">Indexing {textDone} / {index.pending}…</p>}
      {recognizing && <p className="sidebar-hint" role="status">OCR {index.ocrDone} / {index.ocrPending}…</p>}
      {index.error && <p className="sidebar-error" role="alert">{index.error}</p>}
      {loading && <p className="sidebar-hint" role="status">Searching…</p>}
      {error && <p className="sidebar-error" role="alert">{error}</p>}
      {response && (
        <div className="sidebar-results" ref={results}>
          <p className="sidebar-hint" role="status">
            {plural(response.resultCount, "result", "results")} in {plural(matchedTotal, "file", "files")}
          </p>
          {response.truncated && <p className="sidebar-error" role="status">{response.truncated}</p>}
          {response.files.map((file) => {
            const isCollapsed = collapsed.has(file.path);
            return (
              <div className="search-file" key={file.path}>
                <div className="search-file-row">
                  <button className="search-chevron" data-result data-file={file.path} tabIndex={-1} aria-label={isCollapsed ? `Expand ${file.name}` : `Collapse ${file.name}`} aria-expanded={!isCollapsed} onClick={() => toggleCollapsed(file.path)}>
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <button className="search-file-open" data-result tabIndex={-1} title={file.path} onClick={() => onOpen(file, null)}>
                    <FileIcon entry={{ name: file.name, path: file.path, kind: file.kind, isDirectory: false }} />
                    <span>{file.name}</span>
                  </button>
                  <span className="search-count">{file.hits.length || 1}</span>
                </div>
                {!isCollapsed && file.hits.map((hit, position) => (
                  <button className="sidebar-result" data-result tabIndex={-1} key={`${hit.page ?? hit.line ?? "name"}:${position}`} title={file.path} onClick={() => onOpen(file, hit)}>
                    <small className="search-hit-label">{hitLabel(hit)}</small>
                    <small className="search-hit-preview"><Highlighted text={hit.preview} needle={hit.matched} /></small>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
