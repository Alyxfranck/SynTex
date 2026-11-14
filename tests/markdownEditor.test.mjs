import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownPreview } from "../src/lib/markdownPreview.ts";
import { useMarkdownDocument } from "../src/hooks/useMarkdownDocument.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = globalThis;

function decorations(text, anchor, readOnly = false) {
  const field = markdownPreview("C:\\notes\\note.md", readOnly);
  const state = EditorState.create({
    doc: text,
    selection: { anchor },
    extensions: [markdown({ base: markdownLanguage }), field],
  });
  const result = [];
  for (const cursor = state.field(field).iter(); cursor.value; cursor.next()) {
    result.push({ from: cursor.from, to: cursor.to, widget: cursor.value.spec?.widget?.constructor.name, css: cursor.value.spec?.class });
  }
  return result;
}

test("visual editing reveals the active line and preview hides it without changing source", () => {
  const text = "# Heading\n**bold** and $x^2$\n- item\n![alt](image.png)";
  const active = decorations(text, 0);
  const preview = decorations(text, 0, true);
  assert.ok(!active.some((range) => range.from === 0 && range.to === 1));
  assert.ok(preview.some((range) => range.from === 0 && range.to === 1));
  assert.ok(preview.some((range) => range.widget === "MathWidget"));
  assert.ok(preview.some((range) => range.widget === "ImageWidget"));
  assert.ok(preview.some((range) => range.widget === "MarkerWidget"));
  assert.equal(text, "# Heading\n**bold** and $x^2$\n- item\n![alt](image.png)");
});

test("math preview skips code and handles display math and CRLF documents", () => {
  const text = "`$code$`\n```\n$x$\n```\n$$\nx+y\n$$\nend";
  const result = decorations(text, text.length);
  const math = result.filter((range) => range.widget === "MathWidget");
  assert.equal(math.length, 1);
  assert.equal(text.slice(math[0].from, math[0].to), "$$\nx+y\n$$");
  const state = EditorState.create({ doc: "a\r\nb\r\n", extensions: [EditorState.lineSeparator.of("\r\n")] });
  assert.equal(state.sliceDoc(), "a\r\nb\r\n");
});

async function mountDocument(invoke) {
  window.__TAURI_INTERNALS__ = { invoke };
  let hook;
  const observed = { loaded: [], changed: [], saved: [] };
  function Harness() {
    hook = useMarkdownDocument("C:\\notes\\note.md",
      (text) => observed.loaded.push(text),
      (text) => observed.changed.push(text),
      (text) => observed.saved.push(text));
    return null;
  }
  let renderer;
  await act(async () => { renderer = create(React.createElement(Harness)); });
  return { get hook() { return hook; }, observed, renderer };
}

test("flush waits for an in-flight save even if the user reverts while it is pending", async () => {
  const saves = [];
  let finishFirst;
  const instance = await mountDocument(async (command, args) => {
    if (command === "read_note") return "original";
    if (command === "save_note") {
      saves.push(args);
      if (saves.length === 1) return new Promise((resolve) => { finishFirst = resolve; });
      return true;
    }
    throw new Error(`Unexpected command ${command}`);
  });
  await act(async () => { instance.hook.edit("new"); });
  let first;
  await act(async () => { first = instance.hook.flush(); await Promise.resolve(); });
  await act(async () => { instance.hook.edit("original"); });
  let second;
  await act(async () => { second = instance.hook.flush(); await Promise.resolve(); });
  await act(async () => {
    finishFirst(true);
    assert.equal(await first, true);
    assert.equal(await second, true);
  });
  assert.deepEqual(saves.map(({ expected, content }) => [expected, content]), [
    ["original", "new"], ["new", "original"],
  ]);
  assert.equal(instance.hook.status, "saved");
  await act(async () => instance.renderer.unmount());
});

test("external changes pause autosave until the user explicitly keeps their edits", async () => {
  let disk = "original";
  const saves = [];
  const instance = await mountDocument(async (command, args) => {
    if (command === "read_note") return disk;
    if (command === "save_note") {
      saves.push(args);
      if (args.expected !== disk) return false;
      disk = args.content;
      return true;
    }
    throw new Error(`Unexpected command ${command}`);
  });
  await act(async () => { instance.hook.edit("draft"); });
  disk = "external";
  await act(async () => { assert.equal(await instance.hook.flush(), false); });
  assert.equal(instance.hook.status, "conflict");
  assert.equal(disk, "external");
  await act(async () => { assert.equal(await instance.hook.flush(), false); });
  assert.equal(saves.length, 1);
  await act(async () => { await instance.hook.overwrite(); });
  assert.equal(disk, "draft");
  assert.equal(instance.hook.status, "saved");
  await act(async () => instance.renderer.unmount());
});
