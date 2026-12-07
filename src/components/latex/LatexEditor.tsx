import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Columns2, Play, RefreshCw, Terminal } from "lucide-react";
import type { EditorView } from "@codemirror/view";
import type { LatexCompileResult, LatexTab } from "@/core/types";
import { errorMessage } from "@/lib/files";
import { compileLatex } from "@/platform/latex";
import { useLatexEditor } from "@/hooks/useLatexEditor";
import { useMarkdownDocument, type MarkdownHandle } from "@/hooks/useMarkdownDocument";

type Props = {
  tab: LatexTab;
  active: boolean;
  closing: boolean;
  onLoad: (text: string) => void;
  onChange: (text: string) => void;
  onSaved: (text: string) => void;
  register: (id: string, handle: MarkdownHandle | null) => void;
  onCompiled: (pdfPath: string, openBeside: boolean) => void;
  navigation: { line: number; token: number } | null;
};

function LatexSurface({ text, separator, onChange, editorRef }: {
  text: string;
  separator: string;
  onChange: (text: string) => void;
  editorRef: { current: EditorView | null };
}) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useLatexEditor(container, text, separator, onChange);
  useEffect(() => {
    editorRef.current = editor.current;
    return () => { editorRef.current = null; };
  });
  return <div className="markdown-editor latex-editor" ref={container} />;
}

export function LatexEditor({ tab, active, closing, onLoad, onChange, onSaved, register, onCompiled, navigation }: Props) {
  const [autoCompile, setAutoCompile] = useState(true);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState("");
  const [result, setResult] = useState<LatexCompileResult | null>(null);
  const [showLog, setShowLog] = useState(false);
  const editor = useRef<EditorView | null>(null);
  const lastNavigation = useRef<number | null>(null);
  const compileSeq = useRef(0);
  const onCompiledRef = useRef(onCompiled);
  onCompiledRef.current = onCompiled;

  const runCompile = useCallback(async (openBeside: boolean, fast: boolean) => {
    const seq = ++compileSeq.current;
    setCompiling(true);
    setCompileError("");
    try {
      const compiled = await compileLatex(tab.path, fast);
      if (seq !== compileSeq.current || compiled.superseded) return;
      setResult(compiled);
      if (!compiled.ok) {
        setShowLog(true);
      } else if (compiled.pdfPath) {
        onCompiledRef.current(compiled.pdfPath, openBeside);
      }
    } catch (err) {
      if (seq !== compileSeq.current) return;
      setCompileError(errorMessage(err));
      setShowLog(true);
    } finally {
      if (seq === compileSeq.current) setCompiling(false);
    }
  }, [tab.path]);

  const autoCompileRef = useRef(autoCompile);
  autoCompileRef.current = autoCompile;
  const compiledOnSave = useRef(false);

  const handleSaved = useCallback((savedText: string) => {
    onSaved(savedText);
    if (autoCompileRef.current) {
      compiledOnSave.current = true;
      void runCompile(false, true);
    }
  }, [onSaved, runCompile]);

  const { document, status, message, edit, flush, retry, reload, overwrite } = useMarkdownDocument(
    tab.path,
    onLoad,
    onChange,
    handleSaved,
    350,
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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, compileWithSave]);

  const errorCount = result?.diagnostics.filter((item) => item.severity === "error").length ?? 0;
  const warningCount = result?.diagnostics.filter((item) => item.severity === "warning").length ?? 0;

  const statusText = compiling
    ? "Compiling…"
    : compileError
      ? "Compile failed"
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
            title="Compile LaTeX (Ctrl+Shift+B)"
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
          <button
            title="Toggle compile log"
            aria-label="Toggle compile log"
            aria-pressed={showLog}
            onClick={() => setShowLog((value) => !value)}
          >
            <Terminal size={14} />
          </button>
        </div>
        <div className="markdown-status" role="status">{statusText}</div>
      </div>

      {status === "error" && (
        <div className="markdown-error" role="alert">
          <span>{message}</span>
          <button onClick={() => void retry()}>Retry</button>
        </div>
      )}
      {status === "conflict" && (
        <div className="markdown-error" role="alert">
          <span>{message}</span>
          <button onClick={() => void reload()}>Reload</button>
          <button onClick={() => void overwrite()}>Keep my changes</button>
        </div>
      )}

      {document ? (
        <div className="markdown-surface">
          <LatexSurface
            key={`${tab.path}:${document.revision}`}
            text={document.text}
            separator={document.separator}
            onChange={edit}
            editorRef={editor}
          />
        </div>
      ) : (
        status === "loading" && <div className="document-message">Loading LaTeX file…</div>
      )}

      {showLog && (
        <div className="latex-log" role="region" aria-label="LaTeX compiler output">
          <div className="latex-log-head">
            <span>
              Compiler output
              {(errorCount > 0 || warningCount > 0) && ` · ${errorCount} errors, ${warningCount} warnings`}
            </span>
            <button onClick={() => setShowLog(false)}>Close</button>
          </div>
          <div className="latex-log-body">
            {compileError && <p className="latex-log-error">{compileError}</p>}
            {result && result.diagnostics.length > 0 && (
              <div className="latex-diagnostics">
                {result.diagnostics.map((item, idx) => (
                  <button
                    key={`${item.severity}:${item.line ?? "x"}:${idx}`}
                    className={`latex-diagnostic ${item.severity}`}
                    disabled={item.line === null}
                    onClick={() => { if (item.line !== null) jumpToLine(item.line); }}
                  >
                    <AlertCircle size={13} />
                    {item.line !== null && <span className="latex-diag-line">L{item.line}</span>}
                    <span className="latex-diag-msg">{item.message}</span>
                  </button>
                ))}
              </div>
            )}
            {result?.rawLog && <pre className="latex-raw-log">{result.rawLog}</pre>}
            {!compileError && !result && <p className="latex-log-empty">Click Compile (Ctrl+Shift+B) to build the PDF with Tectonic.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
