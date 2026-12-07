import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  server: { middlewareMode: true, watch: null },
  appType: "custom",
  logLevel: "error",
});

const { createTab } = await server.ssrLoadModule("/src/lib/tabs.ts");
const { initialSplitView, openInBesidePane, selectTab } = await server.ssrLoadModule("/src/lib/splitView.ts");
const { isTabDirty } = await server.ssrLoadModule("/src/core/types.ts");
after(() => server.close());

test("createTab creates a latex tab and tracks dirty state", () => {
  const tab = createTab({ name: "paper.tex", path: "/docs/paper.tex", isDirectory: false, kind: "latex" }, null);
  assert.equal(tab.kind, "latex");
  assert.equal(tab.id, "/docs/paper.tex");
  assert.equal(isTabDirty(tab), false);
  assert.equal(isTabDirty({ ...tab, content: "\\section{Intro}" }), true);
});

test("openInBesidePane opens compiled PDF in the opposite split pane without stealing focus", () => {
  const single = selectTab(initialSplitView, "/docs/paper.tex");
  const paired = openInBesidePane(single, "/docs/paper.pdf");
  assert.deepEqual(paired, {
    split: true,
    focused: "left",
    left: "/docs/paper.tex",
    right: "/docs/paper.pdf",
  });

  // Calling again when already visible is a no-op.
  assert.deepEqual(openInBesidePane(paired, "/docs/paper.pdf"), paired);

  // When focused on the right pane, the beside pane is the left pane.
  const focusedRight = { ...paired, focused: "right" };
  assert.deepEqual(openInBesidePane(focusedRight, "/docs/other.pdf"), {
    split: true,
    focused: "right",
    left: "/docs/other.pdf",
    right: "/docs/paper.pdf",
  });
});
