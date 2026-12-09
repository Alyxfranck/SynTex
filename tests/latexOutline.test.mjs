import test from "node:test";
import assert from "node:assert/strict";
import {
  activeLatexOutlineId,
  parseLatexOutline,
  parseTexRootDirective,
  resolveRelativeTexPath,
} from "../src/lib/latexOutline.ts";

test("parseLatexOutline builds nested sections and ignores comments", () => {
  const tex = [
    "% \\section{Commented Out}",
    "\\section{Introduction}",
    "Some text.",
    "\\subsection*{Background}",
    "\\subsubsection{Details}",
    "\\section[Short]{Methods \\& Results}",
  ].join("\n");

  const items = parseLatexOutline(tex);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Introduction");
  assert.equal(items[0].line, 2);
  assert.equal(items[0].children.length, 1);
  assert.equal(items[0].children[0].title, "Background");
  assert.equal(items[0].children[0].children[0].title, "Details");
  assert.equal(items[1].title, "Methods \\& Results");
  assert.equal(items[1].line, 6);

  assert.equal(activeLatexOutlineId(items, 1), null);
  assert.equal(activeLatexOutlineId(items, 2), items[0].id);
  assert.equal(activeLatexOutlineId(items, 4), items[0].children[0].id);
  assert.equal(activeLatexOutlineId(items, 5), items[0].children[0].children[0].id);
  assert.equal(activeLatexOutlineId(items, 10), items[1].id);
});

test("parseTexRootDirective and resolveRelativeTexPath resolve multi-file roots", () => {
  const text = "% !TEX root = ../main.tex\n\\section{Chapter 1}\n";
  assert.equal(parseTexRootDirective(text), "../main.tex");
  assert.equal(
    resolveRelativeTexPath("C:\\docs\\chapters\\ch1.tex", "../main.tex"),
    "C:\\docs\\main.tex",
  );
  assert.equal(
    resolveRelativeTexPath("/docs/chapters/ch1.tex", "../main.tex"),
    "/docs/main.tex",
  );
});
