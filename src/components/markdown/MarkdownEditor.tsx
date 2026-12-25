import { useCallback, useEffect, useRef, useState } from "react";
import { Bold, Code, Eye, Heading2, Italic, List, ListOrdered, Pencil, Quote } from "lucide-react";
import type { EditorView } from "@codemirror/view";
import "katex/dist/katex.min.css";
import { FindBar } from "@/components/layout/FindBar";
import type { MarkdownTab } from "@/core/types";
import { errorMessage } from "@/lib/files";
import { useEditorFind } from "@/hooks/useEditorFind";
import { useMarkdownDocument, type MarkdownHandle } from "@/hooks/useMarkdownDocument";
import { useMarkdownEditor } from "@/hooks/useMarkdownEditor";

type Props = {
  tab: MarkdownTab;
  active: boolean;
  focused: boolean;
  closing: boolean;
  onLoad: (text: string) => void;
  onChange: (text: string) => void;
  onSaved: (text: string) => void;
  register: (id: string, handle: MarkdownHandle | null) => void;
  onSaveDraft: (id: string, content: string, initialDirectory: string | null) => Promise<boolean>;
  navigation: { line: number; token: number } | null;
};

type FileProps = Omit<Props, "tab"> & { tab: MarkdownTab & { path: string } };

function hasSavedPath(tab: MarkdownTab): tab is MarkdownTab & { path: string } {
  return tab.path !== null;
}

function EditorSurface({ path, text, separator, onChange, readOnly = false, editorRef }: {
  path: string;
  text: string;
  separator: string;
  onChange: (text: string) => void;
  readOnly?: boolean;
  editorRef?: React.RefObject<EditorView | null>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const view = useMarkdownEditor(container, path, text, separator, onChange, readOnly);
  useEffect(() => {
    if (editorRef) editorRef.current = view.current;
    return () => { if (editorRef) editorRef.current = null; };
  }, [editorRef, view]);
  return <div className="markdown-editor" ref={container} />;
}

export function MarkdownEditor(props: Props) {
  if (hasSavedPath(props.tab)) return <FileMarkdownEditor {...props} tab={props.tab} />;
  return <DraftMarkdownEditor {...props} />;
}

function FileMarkdownEditor({ tab, active, focused, closing, onLoad, onChange, onSaved, register, navigation }: FileProps) {
  const { document, status, message, edit, flush, retry, reload, overwrite } = useMarkdownDocument(tab.path, onLoad, onChange, onSaved);
  const [preview, setPreview] = useState(false);
  const editor = useRef<EditorView | null>(null);
  const previewEditor = useRef<EditorView | null>(null);
  const findEditor = useRef<EditorView | null>(null);
  findEditor.current = preview ? previewEditor.current : editor.current;
  const find = useEditorFind(findEditor, focused, `${tab.content.length}:${preview}`);
  const lastNavigation = useRef<number | null>(null);

  useEffect(() => {
    if (!active || !document || !navigation || lastNavigation.current === navigation.token) return;
    if (preview) {
      setPreview(false);
      return;
    }
    const view = editor.current;
    if (!view) return;
    const line = view.state.doc.line(Math.min(navigation.line, view.state.doc.lines));
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    view.focus();
    lastNavigation.current = navigation.token;
  }, [active, document, navigation, preview]);

  useEffect(() => {
    register(tab.id, { flush, save: flush });
    return () => register(tab.id, null);
  }, [tab.id, flush, register]);

  function wrapSelection(before: string, after = before) {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    if (
      from >= before.length &&
      view.state.sliceDoc(from - before.length, from) === before &&
      view.state.sliceDoc(to, to + after.length) === after
    ) {
      view.dispatch({
        changes: [{ from: from - before.length, to: from }, { from: to, to: to + after.length }],
        selection: { anchor: from - before.length, head: to - before.length },
        scrollIntoView: true,
      });
      view.focus();
      return;
    }
    view.dispatch({
      changes: { from, to, insert: `${before}${selected}${after}` },
      selection: { anchor: from + before.length, head: to + before.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  function prefixLine(prefix: string) {
    const view = editor.current;
    if (!view) return;
    const selection = view.state.selection.main;
    const first = view.state.doc.lineAt(selection.from).number;
    const last = view.state.doc.lineAt(selection.to).number;
    const lines = Array.from({ length: last - first + 1 }, (_, index) => view.state.doc.line(first + index));
    const remove = lines.every((line) => line.text.startsWith(prefix));
    view.dispatch({
      changes: lines.filter((line) => remove || !line.text.startsWith(prefix)).map((line) => ({
        from: line.from,
        to: line.from + (remove ? prefix.length : 0),
        insert: remove ? "" : prefix,
      })),
      scrollIntoView: true,
    });
    view.focus();
  }

  return (
    <div className={`markdown-pane ${active ? "active" : ""}`} inert={!active || closing}>
      <div className="markdown-toolbar">
        <div className="markdown-tools">
          <button title="Heading" aria-label="Heading" disabled={!document || preview} onClick={() => prefixLine("## ")}><Heading2 size={15} /></button>
          <button title="Bold" aria-label="Bold" disabled={!document || preview} onClick={() => wrapSelection("**")}><Bold size={15} /></button>
          <button title="Italic" aria-label="Italic" disabled={!document || preview} onClick={() => wrapSelection("*")}><Italic size={15} /></button>
          <button title="Inline code" aria-label="Inline code" disabled={!document || preview} onClick={() => wrapSelection("`")}><Code size={15} /></button>
          <button title="Bulleted list" aria-label="Bulleted list" disabled={!document || preview} onClick={() => prefixLine("- ")}><List size={15} /></button>
          <button title="Numbered list" aria-label="Numbered list" disabled={!document || preview} onClick={() => prefixLine("1. ")}><ListOrdered size={15} /></button>
          <button title="Quote" aria-label="Quote" disabled={!document || preview} onClick={() => prefixLine("> ")}><Quote size={15} /></button>
          <button title={preview ? "Edit" : "Preview"} aria-label={preview ? "Edit" : "Preview"} aria-pressed={preview} disabled={!document} onClick={() => setPreview(!preview)}>
            {preview ? <Pencil size={15} /> : <Eye size={15} />}
          </button>
        </div>
        <div className="markdown-status" role="status">
          {status === "loading" && "Opening note..."}
          {status === "pending" && "Unsaved changes"}
          {status === "saving" && "Saving..."}
          {status === "saved" && "Saved"}
        </div>
      </div>
      {message && (
        <div className="markdown-error" role="alert">
          <span>{message}</span>
          {status === "conflict" ? (
            <>
              <button onClick={() => {
                if (window.confirm("Replace your edits with the current file on disk?")) void reload();
              }}>Reload from disk</button>
              <button onClick={() => {
                if (window.confirm("Replace the current file on disk with your edits?")) void overwrite();
              }}>Keep my edits</button>
            </>
          ) : document ? <button onClick={retry}>Retry save</button> : <button onClick={() => void reload()}>Retry opening</button>}
        </div>
      )}
      {document && (
        <div className="markdown-body">
          <FindBar {...find} />
          <div className="markdown-surface" hidden={preview}>
            <EditorSurface key={document.revision} path={tab.path} text={document.text} separator={document.separator} onChange={edit} editorRef={editor} />
          </div>
          {preview && (
            <div className="markdown-surface">
              <EditorSurface path={tab.path} text={tab.content} separator={document.separator} onChange={edit} editorRef={previewEditor} readOnly />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DraftMarkdownEditor({ tab, active, focused, closing, onChange, register, onSaveDraft }: Props) {
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const initialText = useRef(tab.content);
  const editor = useRef<EditorView | null>(null);
  const previewEditor = useRef<EditorView | null>(null);
  const findEditor = useRef<EditorView | null>(null);
  findEditor.current = preview ? previewEditor.current : editor.current;
  const find = useEditorFind(findEditor, focused, `${tab.content.length}:${preview}`);
  const currentTab = useRef(tab);
  const saveDraftRef = useRef(onSaveDraft);
  currentTab.current = tab;
  saveDraftRef.current = onSaveDraft;

  const save = useCallback(async () => {
    setMessage("");
    setSaving(true);
    try {
      return await saveDraftRef.current(
        currentTab.current.id,
        currentTab.current.content,
        currentTab.current.defaultSaveDirectory ?? null,
      );
    } catch (error) {
      console.error("Could not save new note:", error);
      setMessage(`Could not save note: ${errorMessage(error)}`);
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const flush = useCallback(() => currentTab.current.content ? save() : Promise.resolve(true), [save]);

  function wrapSelection(before: string, after = before) {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    if (
      from >= before.length &&
      view.state.sliceDoc(from - before.length, from) === before &&
      view.state.sliceDoc(to, to + after.length) === after
    ) {
      view.dispatch({
        changes: [{ from: from - before.length, to: from }, { from: to, to: to + after.length }],
        selection: { anchor: from - before.length, head: to - before.length },
        scrollIntoView: true,
      });
      view.focus();
      return;
    }
    view.dispatch({
      changes: { from, to, insert: `${before}${selected}${after}` },
      selection: { anchor: from + before.length, head: to + before.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  function prefixLine(prefix: string) {
    const view = editor.current;
    if (!view) return;
    const selection = view.state.selection.main;
    const first = view.state.doc.lineAt(selection.from).number;
    const last = view.state.doc.lineAt(selection.to).number;
    const lines = Array.from({ length: last - first + 1 }, (_, index) => view.state.doc.line(first + index));
    const remove = lines.every((line) => line.text.startsWith(prefix));
    view.dispatch({
      changes: lines.map((line) => ({
        from: line.from,
        to: line.from + (remove ? prefix.length : 0),
        insert: remove ? "" : prefix,
      })),
      scrollIntoView: true,
    });
    view.focus();
  }

  useEffect(() => {
    register(tab.id, { flush, save });
    return () => register(tab.id, null);
  }, [tab.id, flush, register, save]);

  return (
    <div className={`markdown-pane ${active ? "active" : ""}`} inert={!active || closing}>
      <div className="markdown-toolbar">
        <div className="markdown-tools">
          <button title="Heading" aria-label="Heading" disabled={preview} onClick={() => prefixLine("## ")}><Heading2 size={15} /></button>
          <button title="Bold" aria-label="Bold" disabled={preview} onClick={() => wrapSelection("**")}><Bold size={15} /></button>
          <button title="Italic" aria-label="Italic" disabled={preview} onClick={() => wrapSelection("*")}><Italic size={15} /></button>
          <button title="Inline code" aria-label="Inline code" disabled={preview} onClick={() => wrapSelection("`")}><Code size={15} /></button>
          <button title="Bulleted list" aria-label="Bulleted list" disabled={preview} onClick={() => prefixLine("- ")}><List size={15} /></button>
          <button title="Numbered list" aria-label="Numbered list" disabled={preview} onClick={() => prefixLine("1. ")}><ListOrdered size={15} /></button>
          <button title="Quote" aria-label="Quote" disabled={preview} onClick={() => prefixLine("> ")}><Quote size={15} /></button>
          <button title={preview ? "Edit" : "Preview"} aria-label={preview ? "Edit" : "Preview"} aria-pressed={preview} onClick={() => setPreview(!preview)}>
            {preview ? <Pencil size={15} /> : <Eye size={15} />}
          </button>
        </div>
        <div className="markdown-status" role="status">
          {saving ? "Saving..." : tab.content ? "Unsaved changes" : "New note"}
        </div>
      </div>
      {message && (
        <div className="markdown-error" role="alert">
          <span>{message}</span>
          <button onClick={() => void save()}>Retry save</button>
        </div>
      )}
      <div className="markdown-body">
        <FindBar {...find} />
        <div className="markdown-surface" hidden={preview}>
          <EditorSurface key={tab.id} path={tab.id} text={initialText.current} separator="\n" onChange={onChange} editorRef={editor} />
        </div>
        {preview && (
          <div className="markdown-surface">
            <EditorSurface path={tab.id} text={tab.content} separator="\n" onChange={onChange} editorRef={previewEditor} readOnly />
          </div>
        )}
      </div>
    </div>
  );
}
