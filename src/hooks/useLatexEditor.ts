import { useEffect, useRef, type RefObject } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StreamLanguage, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";

type LatexState = {
  inMath: boolean;
};

/** Lightweight LaTeX tokenizer for CodeMirror 6 (commands, comments, math, braces). */
const latexLanguage = StreamLanguage.define<LatexState>({
  startState: () => ({ inMath: false }),
  token(stream, state) {
    if (stream.eatSpace()) return null;

    if (stream.peek() === "%") {
      stream.skipToEnd();
      return "comment";
    }

    if (stream.match("$$")) {
      state.inMath = !state.inMath;
      return "meta";
    }

    if (stream.eat("$")) {
      state.inMath = !state.inMath;
      return "meta";
    }

    if (stream.eat("\\")) {
      if (stream.match(/^[a-zA-Z@]+\*?/)) {
        return "keyword";
      }
      stream.next();
      return "keyword";
    }

    if (stream.match(/^[{}[\]]/)) {
      return "bracket";
    }

    if (state.inMath) {
      stream.match(/^[^%$\\{}[\]]+/);
      return "string";
    }

    stream.match(/^[^%$\\{}[\]\s]+/);
    return null;
  },
});

export function useLatexEditor(
  container: RefObject<HTMLDivElement | null>,
  text: string,
  separator: string,
  onChange: (text: string) => void,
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
          lineNumbers(),
          EditorView.lineWrapping,
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          latexLanguage,
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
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
  }, [container, text, separator]);

  return editorRef;
}
