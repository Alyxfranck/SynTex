import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bold,
  Columns2,
  Crosshair,
  Download,
  Eraser,
  Heading2,
  Image,
  Italic,
  List,
  ListOrdered,
  Play,
  RefreshCw,
  Sigma,
  Terminal,
} from "lucide-react";
import type { EditorView } from "@codemirror/view";
import "katex/dist/katex.min.css";
import { FindBar } from "@/components/layout/FindBar";
import type { LatexCompileResult, LatexDiagnostic, LatexReferences, LatexTab } from "@/core/types";
import type { LatexOutlineSidebarState } from "@/components/latex/LatexOutline";
import { errorMessage } from "@/lib/files";
import { parseLatexOutline, parseTexRootDirective, resolveRelativeTexPath } from "@/lib/latexOutline";
import { clearLatexCache, compileLatex, exportLatexPdf, scanLatexReferences, synctexForward } from "@/platform/latex";
import { useEditorFind } from "@/hooks/useEditorFind";
import { useLatexEditor } from "@/hooks/useLatexEditor";
import { useMarkdownDocument, type MarkdownHandle } from "@/hooks/useMarkdownDocument";

type Props = {
  tab: LatexTab;
  active: boolean;
  focused: boolean;
  closing: boolean;
  /** Optional workspace-level main .tex file chosen by the user. */
  workspaceMainTex: string | null;
  onLoad: (text: string) => void;
  onChange: (text: string) => void;
  onSaved: (text: string) => void;
  register: (id: string, handle: MarkdownHandle | null) => void;
  onCompiled: (pdfPath: string, openBeside: boolean) => void;
  onSyncTexForward: (pdfPath: string, page: number, x: number, y: number) => void;
  onOutlineChange: (outline: LatexOutlineSidebarState) => void;
  navigation: { line: number; token: number } | null;
};

function LatexSurface({
  text,
  separator,
  onChange,
  editorRef,
  diagnostics,
  references,
  mathPreview,
  onCursorLineChange,
}: {
  text: string;
  separator: string;
  onChange: (text: string) => void;
  editorRef: { current: EditorView | null };
  diagnostics: LatexDiagnostic[];
  references: LatexReferences;
  mathPreview: boolean;
  onCursorLineChange: (line: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useLatexEditor(container, text, separator, onChange, {
    diagnostics,
    references,
    mathPreview,
    onCursorLineChange,
  });
  useEffect(() => {
    editorRef.current = editor.current;
    return () => { editorRef.current = null; };
  });
  return <div className="markdown-editor latex-editor" ref={container} />;
}

export function LatexEditor({
  tab,
  active,
  focused,
  closing,
  workspaceMainTex,
  onLoad,
  onChange,
  onSaved,
  register,
  onCompiled,
  onSyncTexForward,
  onOutlineChange,
  navigation,
}: Props) {
  const [autoCompile, setAutoCompile] = useState(true);
  const [mathPreview, setMathPreview] = useState(true);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<LatexCompileResult | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);
  const [references, setReferences] = useState<LatexReferences>({ citations: [], labels: [] });

  const editor = useRef<EditorView | null>(null);
  const find = useEditorFind(editor, focused, String(tab.content.length));
  const lastNavigation = useRef<number | null>(null);
  const compileSeq = useRef(0);
  const onCompiledRef = useRef(onCompiled);
  onCompiledRef.current = onCompiled;
  const onOutlineChangeRef = useRef(onOutlineChange);
  onOutlineChangeRef.current = onOutlineChange;

  // Resolve main .tex target: % !TEX root takes precedence, then workspace main .tex, else this file.
  const compileTarget = useMemo(() => {
    const directive = parseTexRootDirective(tab.content);
    if (directive) return resolveRelativeTexPath(tab.path, directive);
    return workspaceMainTex ?? tab.path;
  }, [tab.content, tab.path, workspaceMainTex]);

  const compileTargetRef = useRef(compileTarget);
  compileTargetRef.current = compileTarget;

  const refreshReferences = useCallback(() => {
    const main = compileTargetRef.current === tab.path ? null : compileTargetRef.current;
    void scanLatexReferences(tab.path, main)
      .then((refs) => setReferences(refs))
      .catch(() => {});
  }, [tab.path]);

  useEffect(() => {
    refreshReferences();
  }, [refreshReferences, compileTarget]);

  const runCompile = useCallback(async (openBeside: boolean, fast: boolean) => {
    const seq = ++compileSeq.current;
    setCompiling(true);
    setCompileError("");
    setNotice("");
    try {
      const compiled = await compileLatex(compileTargetRef.current, fast);
      if (seq !== compileSeq.current || compiled.superseded) return;
      setResult(compiled);
      if (compiled.ok && compiled.pdfPath) {
        onCompiledRef.current(compiled.pdfPath, openBeside);
      }
    } catch (err) {
      if (seq !== compileSeq.current) return;
      setCompileError(errorMessage(err));
    } finally {
      if (seq === compileSeq.current) setCompiling(false);
    }
  }, []);

  const autoCompileRef = useRef(autoCompile);
  autoCompileRef.current = autoCompile;
  const compiledOnSave = useRef(false);

  const handleSaved = useCallback((savedText: string) => {
    onSaved(savedText);
    refreshReferences();
    if (autoCompileRef.current) {
      compiledOnSave.current = true;
      void runCompile(false, true);
    }
  }, [onSaved, refreshReferences, runCompile]);

  const { document, status, message, edit, flush, retry, reload, overwrite } = useMarkdownDocument(
    tab.path,
    onLoad,
    onChange,
    handleSaved,
    700,
  );

  const saveAndCompile = useCallback(async () => {
    compiledOnSave.current = false;
    const saved = await flush();
    if (!saved) return false;
    if (!compiledOnSave.current) {
      void runCompile(false, true);
    }
    return true;
  }, [flush, runCompile]);

  const compileWithSave = useCallback(async (openBeside: boolean, fast = false) => {
    const saved = await flush();
    if (!saved) return;
    await runCompile(openBeside, fast);
  }, [flush, runCompile]);

  const jumpToLine = useCallback((lineNumber: number) => {
    const view = editor.current;
    if (!view) return;
    const clamped = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
    const line = view.state.doc.line(clamped);
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    view.focus();
  }, []);

  const handleForwardSync = useCallback(async () => {
    setNotice("");
    const view = editor.current;
    const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : cursorLine;
    const main = compileTargetRef.current === tab.path ? null : compileTargetRef.current;
    const pdfPath = result?.pdfPath ?? compileTargetRef.current.replace(/\.tex$/i, ".pdf");
    try {
      const target = await synctexForward(tab.path, line, main);
      if (!target) {
        setNotice("Compile the document once to enable SyncTeX jumping.");
        return;
      }
      onSyncTexForward(pdfPath, target.page, target.x, target.y);
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }, [cursorLine, onSyncTexForward, result?.pdfPath, tab.path]);

  const handleClearCache = useCallback(async () => {
    setNotice("");
    try {
      await clearLatexCache(compileTargetRef.current);
      setNotice("Build cache cleared.");
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }, []);

  const handleExportPdf = useCallback(async () => {
    setNotice("");
    const pdfPath = result?.pdfPath ?? compileTargetRef.current.replace(/\.tex$/i, ".pdf");
    try {
      const exported = await exportLatexPdf(pdfPath);
      if (exported) setNotice("PDF exported.");
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }, [result?.pdfPath]);

  // Live LaTeX outline reported to the Bookmarks sidebar
  const outlineItems = useMemo(() => parseLatexOutline(tab.content), [tab.content]);
  useEffect(() => {
    if (!active) return;
    onOutlineChangeRef.current({
      tabId: tab.id,
      items: outlineItems,
      cursorLine,
      onNavigate: jumpToLine,
    });
  }, [active, tab.id, outlineItems, cursorLine, jumpToLine]);

  useEffect(() => {
    if (!active || !document || !navigation || lastNavigation.current === navigation.token) return;
    jumpToLine(navigation.line);
    lastNavigation.current = navigation.token;
  }, [active, document, navigation, jumpToLine]);

  useEffect(() => {
    register(tab.id, { flush, save: saveAndCompile });
    return () => register(tab.id, null);
  }, [tab.id, flush, saveAndCompile, register]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        void compileWithSave(true);
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "j") {
        event.preventDefault();
        void handleForwardSync();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, compileWithSave, handleForwardSync]);

  // Toolbar formatting helpers
  function wrapSelection(before: string, after: string, fallback = "") {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to) || fallback;
    view.dispatch({
      changes: { from, to, insert: `${before}${selected}${after}` },
      selection: { anchor: from + before.length, head: from + before.length + selected.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  function insertSnippet(snippet: string, cursorOffset = snippet.length) {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + cursorOffset },
      scrollIntoView: true,
    });
    view.focus();
  }

  const errorCount = result?.diagnostics.filter((item) => item.severity === "error").length ?? 0;
  const warningCount = result?.diagnostics.filter((item) => item.severity === "warning").length ?? 0;
  const isSubFile = compileTarget !== tab.path;

  const statusText = compiling
    ? "Compiling…"
    : compileError
      ? "Compile failed"
      : notice
        ? notice
        : result
          ? result.ok
            ? `Compiled (${(result.durationMs / 1000).toFixed(1)}s)`
            : `${errorCount || 1} error${errorCount === 1 ? "" : "s"}`
          : status === "saving"
            ? "Saving…"
            : status === "pending"
              ? "Unsaved changes"
              : status === "saved"
                ? "Saved"
                : "";

  return (
    <div className={`markdown-pane ${active ? "active" : ""}`} inert={!active || closing}>
      <div className="markdown-toolbar">
        <div className="markdown-tools latex-tools">
          <button
            className="latex-action"
            title={isSubFile ? `Compile main file (${compileTarget}) (Ctrl+Shift+B)` : "Compile LaTeX (Ctrl+Shift+B)"}
            aria-label="Compile LaTeX"
            disabled={!document || compiling}
            onClick={() => void compileWithSave(true)}
          >
            <Play size={13} />
            <span>Compile</span>
          </button>
          <button
            title={autoCompile ? "Auto-compile on save: On" : "Auto-compile on save: Off"}
            aria-label="Auto-compile on save"
            aria-pressed={autoCompile}
            onClick={() => setAutoCompile((value) => !value)}
          >
            <RefreshCw size={14} />
          </button>
          <button
            title="Jump to PDF position (SyncTeX, Ctrl+J)"
            aria-label="Jump to PDF position"
            disabled={!document}
            onClick={() => void handleForwardSync()}
          >
            <Crosshair size={14} />
          </button>
          <button
            title="Open compiled PDF in split view"
            aria-label="Open compiled PDF in split view"
            disabled={!document || compiling}
            onClick={() => {
              if (result?.pdfPath) onCompiled(result.pdfPath, true);
              else void compileWithSave(true);
            }}
          >
            <Columns2 size={15} />
          </button>
          <span className="toolbar-divider" aria-hidden="true" />
          <button title="Section" aria-label="Section" onClick={() => wrapSelection("\\section{", "}", "Section")}><Heading2 size={14} /></button>
          <button title="Bold" aria-label="Bold" onClick={() => wrapSelection("\\textbf{", "}")}><Bold size={14} /></button>
          <button title="Italic" aria-label="Italic" onClick={() => wrapSelection("\\textit{", "}")}><Italic size={14} /></button>
          <button
            title={mathPreview ? "Inline math preview: On" : "Inline math preview: Off"}
            aria-label="Toggle inline math preview"
            aria-pressed={mathPreview}
            onClick={() => setMathPreview((value) => !value)}
          >
            <Sigma size={14} />
          </button>
          <button title="Bulleted list" aria-label="Bulleted list" onClick={() => insertSnippet("\\begin{itemize}\n  \\item \n\\end{itemize}", 24)}><List size={14} /></button>
          <button title="Numbered list" aria-label="Numbered list" onClick={() => insertSnippet("\\begin{enumerate}\n  \\item \n\\end{enumerate}", 26)}><ListOrdered size={14} /></button>
          <button title="Insert figure" aria-label="Insert figure" onClick={() => insertSnippet("\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}", 75)}><Image size={14} /></button>
          <span className="toolbar-divider" aria-hidden="true" />
          <button title="Export compiled PDF" aria-label="Export compiled PDF" disabled={!document} onClick={() => void handleExportPdf()}><Download size={14} /></button>
          <button title="Clear LaTeX build cache" aria-label="Clear LaTeX build cache" disabled={!document || compiling} onClick={() => void handleClearCache()}><Eraser size={14} /></button>
          <button
            className="latex-log-btn"
            title={
              compileError || errorCount > 0 || warningCount > 0
                ? `Toggle compile log (${errorCount} error${errorCount === 1 ? "" : "s"}, ${warningCount} warning${warningCount === 1 ? "" : "s"})`
                : "Toggle compile log"
            }
            aria-label="Toggle compile log"
            aria-pressed={showLog}
            onClick={() => setShowLog((value) => !value)}
          >
            <Terminal size={14} />
            {(compileError || errorCount > 0 || warningCount > 0) && (
              <span className="latex-log-dot" aria-hidden="true" />
            )}
          </button>
        </div>
        <div className="markdown-status" role="status">
          {isSubFile && <span className="latex-root-badge" title={`Compiles ${compileTarget}`}>Main linked</span>}
          <span>{statusText}</span>
        </div>
      </div>

      {status === "conflict" && (
        <div className="markdown-conflict" role="alert">
          <span>{message}</span>
          <div className="markdown-conflict-actions">
            <button onClick={() => void reload()}>Load disk version</button>
            <button onClick={() => void overwrite()}>Keep my edits</button>
          </div>
        </div>
      )}
      {status === "error" && (
        <div className="markdown-error" role="alert">
          <span>{message}</span>
          {document && <button onClick={retry}>Retry save</button>}
        </div>
      )}

      <div className="markdown-body">
        <FindBar {...find} />
        <div className="markdown-surface">
          {document && (
            <LatexSurface
              key={`${tab.path}:${document.revision}`}
              text={document.text}
              separator={document.separator}
              onChange={edit}
              editorRef={editor}
              diagnostics={result?.diagnostics ?? []}
              references={references}
              mathPreview={mathPreview}
              onCursorLineChange={setCursorLine}
            />
          )}
        </div>
      </div>

      {showLog && (
        <div className="latex-log" role="region" aria-label="LaTeX compiler output">
          <div className="latex-log-header">
            <span>
              Compiler output
              {result && ` — ${errorCount} error${errorCount === 1 ? "" : "s"}, ${warningCount} warning${warningCount === 1 ? "" : "s"}`}
            </span>
            <button onClick={() => setShowLog(false)}>Hide</button>
          </div>
          {compileError && (
            <div className="latex-log-error">
              <AlertCircle size={13} />
              <span>{compileError}</span>
            </div>
          )}
          {result && result.diagnostics.length > 0 && (
            <div className="latex-diagnostics">
              {result.diagnostics.map((item, idx) => (
                <button
                  key={`${item.severity}-${item.line ?? "none"}-${idx}`}
                  className={`latex-diagnostic ${item.severity}`}
                  disabled={item.line === null}
                  onClick={() => item.line !== null && jumpToLine(item.line)}
                >
                  <span className="latex-diagnostic-loc">{item.line !== null ? `L${item.line}` : item.severity}</span>
                  <span className="latex-diagnostic-msg">{item.message}</span>
                </button>
              ))}
            </div>
          )}
          {result?.rawLog && <pre className="latex-raw-log">{result.rawLog}</pre>}
          {!compileError && !result && <p className="latex-log-empty">Press Compile (Ctrl+Shift+B) to build this document.</p>}
        </div>
      )}
    </div>
  );
}
