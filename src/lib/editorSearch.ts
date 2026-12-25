import { RangeSetBuilder, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

export type EditorSearchMatch = {
  from: number;
  to: number;
};

type SearchHighlightSpec = {
  matches: EditorSearchMatch[];
  activeIndex: number;
};

const setSearchHighlights = StateEffect.define<SearchHighlightSpec | null>();

const matchMark = Decoration.mark({ class: "cm-find-match" });
const activeMatchMark = Decoration.mark({ class: "cm-find-match cm-find-match-current" });

export const editorSearchExtension = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlights)) {
        const spec = effect.value;
        if (!spec || spec.matches.length === 0) return Decoration.none;
        const builder = new RangeSetBuilder<Decoration>();
        for (let i = 0; i < spec.matches.length; i++) {
          const { from, to } = spec.matches[i];
          if (from < to && to <= tr.state.doc.length) {
            builder.add(from, to, i === spec.activeIndex ? activeMatchMark : matchMark);
          }
        }
        return builder.finish();
      }
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function findMatchesInText(doc: Text, query: string, caseSensitive: boolean): EditorSearchMatch[] {
  if (!query) return [];
  const source = doc.toString();
  const haystack = caseSensitive ? source : source.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: EditorSearchMatch[] = [];
  let offset = 0;
  while (offset <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) break;
    matches.push({ from: idx, to: idx + needle.length });
    offset = idx + Math.max(1, needle.length);
  }
  return matches;
}

export function applyEditorSearch(
  view: EditorView | null,
  query: string,
  caseSensitive: boolean,
  activeIndex: number,
  scrollToActive = true,
): { current: number; total: number } {
  if (!view) return { current: 0, total: 0 };
  if (!query) {
    view.dispatch({ effects: setSearchHighlights.of(null) });
    return { current: 0, total: 0 };
  }
  const matches = findMatchesInText(view.state.doc, query, caseSensitive);
  if (matches.length === 0) {
    view.dispatch({ effects: setSearchHighlights.of(null) });
    return { current: 0, total: 0 };
  }
  const normalized = ((activeIndex % matches.length) + matches.length) % matches.length;
  const active = matches[normalized];
  view.dispatch({
    effects: [
      setSearchHighlights.of({ matches, activeIndex: normalized }),
      ...(scrollToActive ? [EditorView.scrollIntoView(active.from, { y: "center" })] : []),
    ],
  });
  return { current: normalized + 1, total: matches.length };
}

export function clearEditorSearch(view: EditorView | null) {
  if (!view) return;
  view.dispatch({ effects: setSearchHighlights.of(null) });
}
