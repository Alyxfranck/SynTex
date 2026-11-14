import { StateField, type EditorState, type Range } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import { errorMessage } from "./files.ts";
import { readNoteImage } from "../platform/notes.ts";

class MathWidget extends WidgetType {
  private readonly tex: string;
  private readonly display: boolean;
  private readonly position: number;
  private readonly readOnly: boolean;
  constructor(tex: string, display: boolean, position: number, readOnly: boolean) {
    super();
    this.tex = tex;
    this.display = display;
    this.position = position;
    this.readOnly = readOnly;
  }
  eq(other: MathWidget) { return this.tex === other.tex && this.display === other.display && this.position === other.position && this.readOnly === other.readOnly; }
  toDOM(view: EditorView) {
    const element = document.createElement(this.display ? "div" : "span");
    element.className = this.display ? "md-math-block" : "md-math-inline";
    katex.render(this.tex, element, { displayMode: this.display, throwOnError: false, trust: false });
    if (!this.readOnly) {
      element.addEventListener("mousedown", (event) => {
        event.preventDefault();
        view.dispatch({ selection: { anchor: this.position }, scrollIntoView: true });
        view.focus();
      });
    }
    return element;
  }
  ignoreEvent() { return false; }
}

class ImageWidget extends WidgetType {
  private objectUrl: string | null = null;
  private destroyed = false;
  private readonly notePath: string;
  private readonly source: string;
  private readonly alt: string;
  private readonly position: number;
  private readonly readOnly: boolean;
  constructor(notePath: string, source: string, alt: string, position: number, readOnly: boolean) {
    super();
    this.notePath = notePath;
    this.source = source;
    this.alt = alt;
    this.position = position;
    this.readOnly = readOnly;
  }
  eq(other: ImageWidget) { return this.notePath === other.notePath && this.source === other.source && this.alt === other.alt && this.position === other.position && this.readOnly === other.readOnly; }
  toDOM(view: EditorView) {
    const container = document.createElement("span");
    container.className = "md-image";
    const image = document.createElement("img");
    image.alt = this.alt;
    container.appendChild(image);
    if (!this.readOnly) {
      container.addEventListener("mousedown", (event) => {
        event.preventDefault();
        view.dispatch({ selection: { anchor: this.position }, scrollIntoView: true });
        view.focus();
      });
    }
    const showError = (error: unknown) => {
      if (this.destroyed) return;
      container.textContent = `Image unavailable: ${this.alt || this.source}`;
      container.title = errorMessage(error);
      container.classList.add("md-image-error");
    };
    image.onerror = () => showError(new Error("Could not display image"));
    if (/^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/i.test(this.source)) {
      image.src = this.source;
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(this.source) || this.source.startsWith("//")) {
      showError(new Error("External images are not loaded automatically"));
    } else {
      try {
        const source = decodeURIComponent(this.source);
        void readNoteImage(this.notePath, source).then((bytes) => {
          if (this.destroyed) return;
          const extension = source.split(".").pop()?.toLowerCase();
          const mime = extension === "jpg" ? "image/jpeg"
            : extension && /^(?:png|jpeg|gif|webp|bmp)$/.test(extension) ? `image/${extension}`
            : "application/octet-stream";
          this.objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
          image.src = this.objectUrl;
        }).catch(showError);
      } catch (error) {
        showError(error);
      }
    }
    return container;
  }
  destroy() {
    this.destroyed = true;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
  }
  ignoreEvent() { return false; }
}

class MarkerWidget extends WidgetType {
  private readonly text: string;
  private readonly kind: string;
  constructor(text: string, kind: string) {
    super();
    this.text = text;
    this.kind = kind;
  }
  eq(other: MarkerWidget) { return this.text === other.text && this.kind === other.kind; }
  toDOM() {
    const element = document.createElement("span");
    element.className = `md-marker md-marker-${this.kind}`;
    if (this.kind === "ordered") element.textContent = this.text;
    if (this.kind === "checked") element.setAttribute("aria-label", "Completed task");
    if (this.kind === "unchecked") element.setAttribute("aria-label", "Incomplete task");
    return element;
  }
  ignoreEvent() { return false; }
}

class TableWidget extends WidgetType {
  private readonly rows: string[][];
  private readonly position: number;
  private readonly readOnly: boolean;
  constructor(rows: string[][], position: number, readOnly: boolean) {
    super();
    this.rows = rows;
    this.position = position;
    this.readOnly = readOnly;
  }
  eq(other: TableWidget) {
    return this.position === other.position && this.readOnly === other.readOnly && JSON.stringify(this.rows) === JSON.stringify(other.rows);
  }
  toDOM(view: EditorView) {
    const wrapper = document.createElement("div");
    wrapper.className = "md-table";
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const body = document.createElement("tbody");
    this.rows.forEach((cells, index) => {
      const row = document.createElement("tr");
      for (const cell of cells) {
        const element = document.createElement(index === 0 ? "th" : "td");
        element.textContent = cell;
        row.appendChild(element);
      }
      (index === 0 ? head : body).appendChild(row);
    });
    table.append(head, body);
    wrapper.appendChild(table);
    if (!this.readOnly) {
      wrapper.addEventListener("mousedown", (event) => {
        event.preventDefault();
        view.dispatch({ selection: { anchor: this.position }, scrollIntoView: true });
        view.focus();
      });
    }
    return wrapper;
  }
  ignoreEvent() { return false; }
}

function decorations(state: EditorState, notePath: string, readOnly: boolean) {
  const ranges: Range<Decoration>[] = [];
  const active = state.selection.ranges.map((selection) => ({
    from: state.doc.lineAt(selection.from).from,
    to: state.doc.lineAt(selection.to).to,
  }));
  const isActive = (from: number, to: number) => !readOnly && active.some((line) => from <= line.to && to >= line.from);
  const tree = syntaxTree(state);
  const mathRanges: { from: number; to: number }[] = [];

  const text = state.doc.toString();
  const math = /(^|[^\\])(\$\$([\s\S]+?)\$\$|\$([^\n$]+?)\$)/g;
  for (const match of text.matchAll(math)) {
    const from = match.index + match[1].length;
    const to = from + match[2].length;
    if (isActive(from, to)) continue;
    let node = tree.resolveInner(from, 1);
    let excluded = false;
    while (node) {
      if (["FencedCode", "CodeBlock", "InlineCode", "Image", "Link", "Table", "HTMLBlock", "HTMLTag"].includes(node.name)) {
        excluded = true;
        break;
      }
      if (!node.parent) break;
      node = node.parent;
    }
    if (excluded) continue;
    const display = Boolean(match[3]);
    const multiline = match[2].includes("\n");
    if (multiline && (state.doc.lineAt(from).text.trim() !== "$$" || state.doc.lineAt(to).text.trim() !== "$$")) continue;
    mathRanges.push({ from, to });
    ranges.push(Decoration.replace({
      widget: new MathWidget((match[3] ?? match[4]).trim(), display, from, readOnly),
      block: multiline,
    }).range(from, to));
  }

  tree.iterate({
    enter(node) {
      const { name, from, to } = node;
      if (mathRanges.some((mathRange) => from >= mathRange.from && to <= mathRange.to)) return false;
      if (/^ATXHeading[1-6]$/.test(name)) {
        ranges.push(Decoration.line({ class: `md-heading md-heading-${name.slice(-1)}` }).range(state.doc.lineAt(from).from));
      }
      if (name === "Table" && !isActive(from, to)) {
        const rows = [
          ...node.node.getChildren("TableHeader"),
          ...node.node.getChildren("TableRow"),
        ].map((row) => row.getChildren("TableCell").map((cell) => state.sliceDoc(cell.from, cell.to)));
        ranges.push(Decoration.replace({ widget: new TableWidget(rows, from, readOnly), block: true }).range(from, to));
        return false;
      }
      if (name === "Image" && !isActive(from, to)) {
        const url = node.node.getChild("URL");
        if (url) {
          const raw = state.sliceDoc(from, to);
          const alt = /^!\[([^\]]*)\]/.exec(raw)?.[1] ?? "";
          const source = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, "");
          ranges.push(Decoration.replace({ widget: new ImageWidget(notePath, source, alt, from, readOnly) }).range(from, to));
          return false;
        }
      }
      if (!isActive(from, to) && ["ListMark", "TaskMarker", "QuoteMark"].includes(name)) {
        const text = state.sliceDoc(from, to);
        const kind = name === "QuoteMark" ? "quote"
          : name === "TaskMarker" ? (/\[x\]/i.test(text) ? "checked" : "unchecked")
          : /^\d/.test(text) ? "ordered" : "bullet";
        ranges.push(Decoration.replace({ widget: new MarkerWidget(text, kind) }).range(from, to));
        return false;
      }
      const styles: Record<string, string> = {
        StrongEmphasis: "md-strong",
        Emphasis: "md-emphasis",
        Strikethrough: "md-strike",
        InlineCode: "md-inline-code",
        Link: "md-link",
      };
      if (styles[name]) ranges.push(Decoration.mark({ class: styles[name] }).range(from, to));
      if (!isActive(from, to) && ["HeaderMark", "EmphasisMark", "CodeMark", "CodeInfo", "StrikethroughMark"].includes(name)) {
        ranges.push(Decoration.replace({}).range(from, to));
      }
      if (name === "Link" && !isActive(from, to)) {
        const marks = node.node.getChildren("LinkMark");
        if (marks.length >= 2) {
          ranges.push(Decoration.replace({}).range(marks[0].from, marks[0].to));
          ranges.push(Decoration.replace({}).range(marks[1].from, to));
          return false;
        }
      }
    },
  });

  return Decoration.set(ranges, true);
}

export function markdownPreview(notePath: string, readOnly = false) {
  return StateField.define({
    create: (state) => decorations(state, notePath, readOnly),
    update(value, transaction) {
      return transaction.docChanged || transaction.selection || syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? decorations(transaction.state, notePath, readOnly) : value;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}
