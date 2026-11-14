import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

test("CodeMirror renders visual Markdown and edits the original source", async () => {
  const dom = new JSDOM("<!doctype html><div id='editor'></div>", { pretendToBeVisual: true });
  const { window } = dom;
  const keys = ["window", "document", "MutationObserver", "HTMLElement", "Node", "DOMRect", "getComputedStyle"];
  const globals = [...keys, "requestAnimationFrame", "cancelAnimationFrame", "navigator"];
  const originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let view;
  try {
  for (const key of keys) {
    globalThis[key] = key === "window" ? window : window[key];
  }
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = () => new window.DOMRect();
  window.HTMLElement.prototype.getClientRects = () => [];
  Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });

  const { EditorState } = await import("@codemirror/state");
  const { EditorView } = await import("@codemirror/view");
  const { markdown, markdownLanguage } = await import("@codemirror/lang-markdown");
  const { markdownPreview } = await import("../src/lib/markdownPreview.ts");
  const source = "# Heading\n**bold** and $x^2$\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nend";
  view = new EditorView({
    parent: document.getElementById("editor"),
    state: EditorState.create({
      doc: source,
      selection: { anchor: source.length },
      extensions: [markdown({ base: markdownLanguage }), markdownPreview("C:\\note.md")],
    }),
  });
    assert.ok(document.querySelector(".md-heading"));
    assert.ok(document.querySelector(".md-strong"));
    assert.ok(document.querySelector(".katex"));
    assert.equal(document.querySelectorAll(".md-table td").length, 2);
    assert.equal(view.state.sliceDoc(), source);
    const position = source.lastIndexOf("end");
    view.dispatch({ changes: { from: position, to: position + 3, insert: "updated" } });
    assert.equal(view.state.sliceDoc(), source.slice(0, position) + "updated");
    assert.ok(view.state.sliceDoc().startsWith("# Heading\n**bold**"));
  } finally {
    try {
      view?.destroy();
    } finally {
      try {
        dom.window.close();
      } finally {
        for (const [key, descriptor] of originals) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else delete globalThis[key];
        }
      }
    }
  }
});
