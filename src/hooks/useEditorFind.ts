import { useCallback, useEffect, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { useShortcuts } from "@/hooks/useShortcuts";
import { applyEditorSearch, clearEditorSearch } from "@/lib/editorSearch";

export function useEditorFind(
  editorRef: { current: EditorView | null },
  focused: boolean,
  contentKey: string,
) {
  const [open, setOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);
  const [counts, setCounts] = useState({ current: 0, total: 0 });

  const openFind = useCallback(() => {
    const view = editorRef.current;
    if (view) {
      const { from, to } = view.state.selection.main;
      if (from !== to) {
        const selected = view.state.sliceDoc(from, to).trim();
        if (selected && !selected.includes("\n") && selected.length <= 120) {
          setQuery(selected);
          setMatchIndex(0);
        }
      }
    }
    setOpen(true);
    setFocusToken((token) => token + 1);
  }, [editorRef]);

  const closeFind = useCallback(() => {
    setOpen(false);
    setCounts({ current: 0, total: 0 });
    clearEditorSearch(editorRef.current);
    editorRef.current?.focus();
  }, [editorRef]);

  const onQueryChange = useCallback((next: string) => {
    setQuery(next);
    setMatchIndex(0);
  }, []);

  const onToggleCaseSensitive = useCallback(() => {
    setCaseSensitive((prev) => !prev);
    setMatchIndex(0);
  }, []);

  const onNext = useCallback(() => {
    setMatchIndex((idx) => idx + 1);
  }, []);

  const onPrevious = useCallback(() => {
    setMatchIndex((idx) => idx - 1);
  }, []);

  useShortcuts([{ key: "f", action: openFind }], focused);

  useEffect(() => {
    if (!open) return;
    setCounts(applyEditorSearch(editorRef.current, query, caseSensitive, matchIndex, true));
  }, [open, query, caseSensitive, matchIndex, editorRef]);

  // Re-highlight if the document text changes while the find bar is open (without stealing scroll)
  useEffect(() => {
    if (!open || !query) return;
    setCounts(applyEditorSearch(editorRef.current, query, caseSensitive, matchIndex, false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  return {
    open,
    focusToken,
    query,
    caseSensitive,
    current: counts.current,
    total: counts.total,
    onQueryChange,
    onToggleCaseSensitive,
    onNext,
    onPrevious,
    onClose: closeFind,
  };
}
