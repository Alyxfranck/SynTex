import { useEffect, useRef, type RefObject } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { editorSearchExtension } from "@/lib/editorSearch";
import { markdownPreview } from "@/lib/markdownPreview";

export function useMarkdownEditor(
  container: RefObject<HTMLDivElement | null>,
  path: string,
  text: string,
  separator: string,
  onChange: (text: string) => void,
  readOnly = false,
) {
  const changeRef = useRef(onChange);
  const editorRef = useRef<EditorView | null>(null);
  changeRef.current = onChange;

  useEffect(() => {
    if (!container.current) return;
    const editor = new EditorView({
      parent: container.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.lineSeparator.of(separator),
          EditorView.lineWrapping,
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown({ base: markdownLanguage }),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          editorSearchExtension,
          markdownPreview(path, readOnly),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) changeRef.current(update.state.sliceDoc());
          }),
        ],
      }),
    });
    editorRef.current = editor;
    return () => {
      editor.destroy();
      editorRef.current = null;
    };
  }, [container, path, text, separator, readOnly]);
  return editorRef;
}
