import type { LatexOutlineItem } from "../core/types.ts";

const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
};

const SECTION_RE = /\\(part|chapter|section|subsection|subsubsection)\*?(?:\[[^\]]*\])?\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/;
const TEX_ROOT_RE = /^\s*%\s*!TEX\s+root\s*=\s*(.+?)\s*$/i;

function stripLatexComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "%" && (i === 0 || line[i - 1] !== "\\")) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Parses LaTeX sectioning commands into a nested outline tree. */
export function parseLatexOutline(text: string): LatexOutlineItem[] {
  const roots: LatexOutlineItem[] = [];
  const stack: LatexOutlineItem[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const clean = stripLatexComment(lines[i]);
    const match = SECTION_RE.exec(clean);
    if (!match) continue;
    const level = SECTION_LEVELS[match[1]];
    const title = match[2].replace(/\s+/g, " ").trim();
    if (!title) continue;
    const item: LatexOutlineItem = {
      id: `tex-${i + 1}-${title}`,
      title,
      line: i + 1,
      level,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    if (stack.length === 0) roots.push(item);
    else stack[stack.length - 1].children.push(item);
    stack.push(item);
  }
  return roots;
}

/** Returns the id of the deepest outline item at or before `cursorLine`. */
export function activeLatexOutlineId(items: LatexOutlineItem[], cursorLine: number): string | null {
  let active: string | null = null;
  function walk(list: LatexOutlineItem[]) {
    for (const item of list) {
      if (item.line <= cursorLine) {
        active = item.id;
        walk(item.children);
      }
    }
  }
  walk(items);
  return active;
}

/** Reads a `% !TEX root = relative/path.tex` directive from the first 20 lines of a `.tex` file. */
export function parseTexRootDirective(text: string): string | null {
  const lines = text.split(/\r?\n/, 20);
  for (const line of lines) {
    const match = TEX_ROOT_RE.exec(line);
    if (match) return match[1].trim();
  }
  return null;
}

/** Resolves a relative `% !TEX root` path against the current `.tex` file's path. */
export function resolveRelativeTexPath(currentPath: string, relativeRoot: string): string {
  if (/^([a-zA-Z]:[\\/]|\/)/.test(relativeRoot)) return relativeRoot;
  const sep = currentPath.includes("\\") ? "\\" : "/";
  const parts = currentPath.replace(/\\/g, "/").split("/");
  parts.pop(); // remove filename
  for (const segment of relativeRoot.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join(sep);
}
