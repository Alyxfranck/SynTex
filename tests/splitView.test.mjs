import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  server: { middlewareMode: true, watch: null },
  appType: "custom",
  logLevel: "error",
});
const { useTabs } = await server.ssrLoadModule("/src/hooks/useTabs.ts");
after(() => server.close());

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const file = (name) => ({ name, path: `C:\\notes\\${name}`, kind: "markdown", isDirectory: false });

async function mountTabs() {
  let hook;
  function Harness() {
    hook = useTabs();
    return null;
  }
  let renderer;
  await act(async () => { renderer = create(React.createElement(Harness)); });
  return { get hook() { return hook; }, renderer };
}

test("split view focuses visible tabs, replaces only the focused pane, and preserves tabs on collapse", async () => {
  const instance = await mountTabs();
  const a = file("a.md");
  const b = file("b.md");
  const c = file("c.md");
  await act(async () => { await instance.hook.openFile(a); });
  await act(async () => { await instance.hook.openFile(b); });
  await act(async () => { await instance.hook.openFile(c); });
  await act(async () => { instance.hook.toggleSplitView(); });
  assert.deepEqual(instance.hook.view, { split: true, focused: "left", left: c.path, right: a.path });

  await act(async () => { instance.hook.activate(a.path); });
  assert.equal(instance.hook.view.focused, "right");
  assert.equal(instance.hook.activeTab.id, a.path);
  await act(async () => { instance.hook.activate(b.path); });
  assert.deepEqual(instance.hook.view, { split: true, focused: "right", left: c.path, right: b.path });
  await act(async () => { await instance.hook.openFile(c); });
  assert.equal(instance.hook.view.focused, "left");
  assert.equal(instance.hook.view.right, b.path);

  await act(async () => { instance.hook.toggleSplitView(); });
  assert.deepEqual(instance.hook.view, { split: false, focused: "left", left: c.path, right: null });
  assert.equal(instance.hook.tabs.length, 3);
  await act(async () => instance.renderer.unmount());
});

test("closing visible and hidden tabs never duplicates the other pane and an empty pane can open a file", async () => {
  const instance = await mountTabs();
  const a = file("a.md");
  const b = file("b.md");
  const c = file("c.md");
  await act(async () => { await instance.hook.openFile(a); });
  await act(async () => { await instance.hook.openFile(b); });
  await act(async () => { await instance.hook.openFile(c); });
  await act(async () => { instance.hook.toggleSplitView(); });
  await act(async () => { instance.hook.closeTab(b.path); });
  assert.deepEqual(instance.hook.view, { split: true, focused: "left", left: c.path, right: a.path });
  await act(async () => { await instance.hook.openFile(b); });
  await act(async () => { instance.hook.activate(c.path); });
  await act(async () => { instance.hook.closeTab(c.path); });
  assert.deepEqual(instance.hook.view, { split: true, focused: "left", left: b.path, right: a.path });
  await act(async () => { instance.hook.closeTab(b.path); });
  assert.deepEqual(instance.hook.view, { split: true, focused: "left", left: null, right: a.path });
  await act(async () => { await instance.hook.openFile(c); });
  assert.equal(instance.hook.view.left, c.path);
  assert.equal(instance.hook.view.right, a.path);
  await act(async () => { instance.hook.closeTab(a.path); });
  assert.equal(instance.hook.view.right, null);
  assert.equal(instance.hook.activeTab.id, c.path);
  await act(async () => instance.renderer.unmount());
});

test("split view can start empty and tab cycling focuses the other visible document", async () => {
  const instance = await mountTabs();
  const a = file("a.md");
  const b = file("b.md");
  await act(async () => { instance.hook.toggleSplitView(); });
  await act(async () => { instance.hook.focusPane("right"); });
  await act(async () => { await instance.hook.openFile(a); });
  await act(async () => { instance.hook.focusPane("left"); });
  await act(async () => { await instance.hook.openFile(b); });
  await act(async () => { instance.hook.switchTab(-1); });
  assert.equal(instance.hook.activeTab.id, a.path);
  assert.equal(instance.hook.view.focused, "right");
  await act(async () => { instance.hook.activate(null); });
  assert.equal(instance.hook.view.right, null);
  assert.equal(instance.hook.view.left, b.path);
  await act(async () => instance.renderer.unmount());
});
