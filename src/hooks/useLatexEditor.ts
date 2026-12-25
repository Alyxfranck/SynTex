import { useEffect, useRef, type RefObject } from "react";
import { Compartment, EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, lineNumbers, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { StreamLanguage, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { acceptCompletion, autocompletion, snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import katex from "katex";
import { editorSearchExtension } from "@/lib/editorSearch";
import type { LatexDiagnostic, LatexReferences } from "@/core/types";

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

// ---------- Autocomplete ----------

const LATEX_SNIPPETS: Completion[] = [
  snippetCompletion("\\section{${title}}\n${}", { label: "\\section", detail: "Section heading", type: "keyword" }),
  snippetCompletion("\\subsection{${title}}\n${}", { label: "\\subsection", detail: "Subsection heading", type: "keyword" }),
  snippetCompletion("\\subsubsection{${title}}\n${}", { label: "\\subsubsection", detail: "Subsubsection", type: "keyword" }),
  snippetCompletion("\\chapter{${title}}\n${}", { label: "\\chapter", detail: "Chapter heading", type: "keyword" }),
  snippetCompletion("\\textbf{${text}}", { label: "\\textbf", detail: "Bold text", type: "function" }),
  snippetCompletion("\\textit{${text}}", { label: "\\textit", detail: "Italic text", type: "function" }),
  snippetCompletion("\\emph{${text}}", { label: "\\emph", detail: "Emphasized text", type: "function" }),
  snippetCompletion("\\texttt{${code}}", { label: "\\texttt", detail: "Monospace text", type: "function" }),
  snippetCompletion("\\frac{${num}}{${den}}", { label: "\\frac", detail: "Fraction", type: "function" }),
  snippetCompletion("\\sqrt{${x}}", { label: "\\sqrt", detail: "Square root", type: "function" }),
  snippetCompletion("\\sum_{${i=1}}^{${n}}", { label: "\\sum", detail: "Summation", type: "function" }),
  snippetCompletion("\\int_{${a}}^{${b}}", { label: "\\int", detail: "Integral", type: "function" }),
  snippetCompletion("\\lim_{${x \\to \\infty}}", { label: "\\lim", detail: "Limit", type: "function" }),
  snippetCompletion("\\mathbb{${R}}", { label: "\\mathbb", detail: "Blackboard bold", type: "function" }),
  snippetCompletion("\\mathcal{${L}}", { label: "\\mathcal", detail: "Calligraphic", type: "function" }),
  snippetCompletion("\\text{${text}}", { label: "\\text", detail: "Text in math", type: "function" }),
  snippetCompletion("\\label{${key}}", { label: "\\label", detail: "Define label", type: "keyword" }),
  snippetCompletion("\\ref{${key}}", { label: "\\ref", detail: "Reference label", type: "keyword" }),
  snippetCompletion("\\eqref{${key}}", { label: "\\eqref", detail: "Equation reference", type: "keyword" }),
  snippetCompletion("\\cite{${key}}", { label: "\\cite", detail: "Citation", type: "keyword" }),
  snippetCompletion("\\includegraphics[width=${0.8}\\textwidth]{${file}}", { label: "\\includegraphics", detail: "Insert image", type: "function" }),
  snippetCompletion("\\usepackage{${package}}", { label: "\\usepackage", detail: "Load package", type: "keyword" }),
  snippetCompletion("\\input{${file}}", { label: "\\input", detail: "Include TeX file", type: "keyword" }),
  snippetCompletion("\\begin{${env}}\n  ${}\n\\end{${env}}", { label: "\\begin", detail: "Environment block", type: "keyword" }),
  snippetCompletion("\\begin{equation}\n  ${}\n\\end{equation}", { label: "\\begin{equation}", detail: "Numbered equation", type: "keyword" }),
  snippetCompletion("\\begin{align*}\n  ${}\n\\end{align*}", { label: "\\begin{align*}", detail: "Aligned equations", type: "keyword" }),
  snippetCompletion("\\begin{itemize}\n  \\item ${}\n\\end{itemize}", { label: "\\begin{itemize}", detail: "Bulleted list", type: "keyword" }),
  snippetCompletion("\\begin{enumerate}\n  \\item ${}\n\\end{enumerate}", { label: "\\begin{enumerate}", detail: "Numbered list", type: "keyword" }),
  snippetCompletion("\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{${file}}\n  \\caption{${caption}}\n  \\label{fig:${label}}\n\\end{figure}", { label: "\\begin{figure}", detail: "Figure block", type: "keyword" }),
  snippetCompletion("\\begin{table}[htbp]\n  \\centering\n  \\begin{tabular}{${lcc}}\n    \\hline\n    ${A} & ${B} & ${C} \\\\\n    \\hline\n  \\end{tabular}\n  \\caption{${caption}}\n  \\label{tab:${label}}\n\\end{table}", { label: "\\begin{table}", detail: "Table block", type: "keyword" }),
  ...([
    "\\alpha", "\\beta", "\\gamma", "\\delta", "\\epsilon", "\\varepsilon", "\\theta",
    "\\lambda", "\\mu", "\\pi", "\\rho", "\\sigma", "\\tau", "\\phi", "\\varphi", "\\omega",
    "\\Gamma", "\\Delta", "\\Theta", "\\Lambda", "\\Sigma", "\\Omega",
    "\\leq", "\\geq", "\\neq", "\\approx", "\\equiv", "\\infty", "\\partial", "\\nabla",
    "\\cdot", "\\times", "\\pm", "\\to", "\\mapsto", "\\Rightarrow", "\\iff",
    "\\in", "\\notin", "\\subset", "\\subseteq", "\\cup", "\\cap", "\\forall", "\\exists",
    "\\left(", "\\right)", "\\item", "\\centering", "\\caption", "\\maketitle", "\\tableofcontents",
  ].map((label): Completion => ({ label, type: "constant" }))),
];

const ENVIRONMENTS = [
  "equation", "equation*", "align", "align*", "gather", "gather*",
  "itemize", "enumerate", "description", "figure", "table", "tabular",
  "abstract", "proof", "theorem", "lemma", "definition", "corollary",
  "matrix", "pmatrix", "bmatrix", "cases", "verbatim", "quote", "center",
];

function createLatexCompletionSource(refsRef: { current: LatexReferences }) {
  return (context: CompletionContext): CompletionResult | null => {
    // 1. \cite{...} / \citep{...} / \citet{...} / \parencite{...} / \textcite{...}
    const citeMatch = context.matchBefore(/\\(?:cite|citep|citet|parencite|textcite|autocite)\*?(?:\[[^\]]*\])*\{[^{}]*/);
    if (citeMatch) {
      const open = citeMatch.text.lastIndexOf("{");
      const comma = citeMatch.text.lastIndexOf(",");
      const from = citeMatch.from + Math.max(open, comma) + 1;
      const options: Completion[] = refsRef.current.citations.map((c) => ({
        label: c.key,
        detail: [c.year, c.author].filter(Boolean).join(" · "),
        info: c.title || undefined,
        type: "variable",
      }));
      if (options.length === 0) return null;
      return { from, options };
    }

    // 2. \ref{...} / \eqref{...} / \pageref{...} / \autoref{...} / \cref{...}
    const refMatch = context.matchBefore(/\\(?:ref|eqref|pageref|autoref|cref|Cref)\{[^{}]*/);
    if (refMatch) {
      const open = refMatch.text.lastIndexOf("{");
      const from = refMatch.from + open + 1;
      const options: Completion[] = refsRef.current.labels.map((l) => ({
        label: l.name,
        detail: `${l.file}:${l.line}`,
        type: "variable",
      }));
      if (options.length === 0) return null;
      return { from, options };
    }

    // 3. \begin{env} -> auto-closes \end{env}
    const beginMatch = context.matchBefore(/\\begin\{[a-zA-Z*]*/);
    if (beginMatch) {
      const from = beginMatch.from + "\\begin{".length;
      const options: Completion[] = ENVIRONMENTS.map((env) =>
        snippetCompletion(`${env}}\n  \${}\n\\end{${env}}`, {
          label: env,
          detail: "environment",
          type: "keyword",
        }),
      );
      return { from, options };
    }

    // 4. General \command completion
    const cmdMatch = context.matchBefore(/\\[a-zA-Z*]*/);
    if (!cmdMatch || (cmdMatch.from === cmdMatch.to && !context.explicit)) return null;
    return {
      from: cmdMatch.from,
      options: LATEX_SNIPPETS,
    };
  };
}

// ---------- Inline KaTeX Math Preview ----------

class LatexMathWidget extends WidgetType {
  constructor(private readonly latex: string, private readonly displayMode: boolean) {
    super();
  }

  eq(other: LatexMathWidget) {
    return other.latex === this.latex && other.displayMode === this.displayMode;
  }

  toDOM() {
    const el = document.createElement(this.displayMode ? "div" : "span");
    el.className = this.displayMode ? "md-math-block" : "md-math-inline";
    try {
      katex.render(this.latex, el, { displayMode: this.displayMode, throwOnError: false });
    } catch {
      el.textContent = this.latex;
    }
    return el;
  }
}

const MATH_PATTERN =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\begin\{(equation\*?|align\*?|gather\*?)\}([\s\S]+?)\\end\{\3\}|(?<!\\)\$([^\n$]+?)(?<!\\)\$/g;

function buildMathDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  const text = doc.toString();
  const sel = view.state.selection.main;
  const activeStartLine = doc.lineAt(sel.from).number;
  const activeEndLine = doc.lineAt(sel.to).number;

  MATH_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MATH_PATTERN.exec(text)) !== null) {
    const from = match.index;
    const to = from + match[0].length;
    // Skip if inside a % comment on that line
    const lineObj = doc.lineAt(from);
    const beforeInLine = lineObj.text.slice(0, from - lineObj.from);
    if (/(^|[^\\])%/.test(beforeInLine)) continue;

    const startLine = lineObj.number;
    const endLine = doc.lineAt(to).number;
    // Reveal raw LaTeX while cursor is on any line of the math block
    if (endLine >= activeStartLine && startLine <= activeEndLine) continue;

    let expr = "";
    let displayMode = false;
    if (match[1] !== undefined) {
      expr = match[1].trim();
      displayMode = true;
    } else if (match[2] !== undefined) {
      expr = match[2].trim();
      displayMode = true;
    } else if (match[4] !== undefined) {
      const env = match[3];
      expr = env.startsWith("align")
        ? `\\begin{aligned}${match[4]}\\end{aligned}`
        : match[4].trim();
      displayMode = true;
    } else if (match[5] !== undefined) {
      expr = match[5].trim();
      displayMode = false;
    }
    if (!expr) continue;

    builder.add(
      from,
      to,
      Decoration.replace({
        widget: new LatexMathWidget(expr, displayMode),
        block: displayMode && from === lineObj.from && to === doc.lineAt(to).to,
      }),
    );
  }
  return builder.finish();
}

const inlineMathPreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildMathDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildMathDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------- Hook ----------

export function useLatexEditor(
  container: RefObject<HTMLDivElement | null>,
  text: string,
  separator: string,
  onChange: (text: string) => void,
  options: {
    diagnostics?: LatexDiagnostic[];
    references?: LatexReferences;
    mathPreview?: boolean;
    onCursorLineChange?: (line: number) => void;
  } = {},
) {
  const changeRef = useRef(onChange);
  const cursorLineRef = useRef(options.onCursorLineChange);
  const referencesRef = useRef<LatexReferences>(options.references ?? { citations: [], labels: [] });
  const editorRef = useRef<EditorView | null>(null);
  const mathCompartment = useRef(new Compartment());

  changeRef.current = onChange;
  cursorLineRef.current = options.onCursorLineChange;
  referencesRef.current = options.references ?? { citations: [], labels: [] };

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
          keymap.of([{ key: "Tab", run: acceptCompletion }, ...defaultKeymap, ...historyKeymap]),
          latexLanguage,
          editorSearchExtension,
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          autocompletion({
            override: [createLatexCompletionSource(referencesRef)],
          }),
          mathCompartment.current.of(options.mathPreview ? inlineMathPreviewPlugin : []),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) changeRef.current(update.state.sliceDoc());
            if (update.selectionSet || update.docChanged) {
              const line = update.state.doc.lineAt(update.state.selection.main.head).number;
              cursorLineRef.current?.(line);
            }
          }),
        ],
      }),
    });
    editorRef.current = editor;
    return () => {
      editor.destroy();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, text, separator]);

  // Toggle inline math preview without recreating the editor
  useEffect(() => {
    const view = editorRef.current;
    if (!view) return;
    view.dispatch({
      effects: mathCompartment.current.reconfigure(options.mathPreview ? inlineMathPreviewPlugin : []),
    });
  }, [options.mathPreview]);

  // Push Tectonic diagnostics as inline squiggles & hover tooltips
  useEffect(() => {
    const view = editorRef.current;
    if (!view) return;
    const doc = view.state.doc;
    const cmDiagnostics: Diagnostic[] = [];
    for (const item of options.diagnostics ?? []) {
      const lineNum = Math.max(1, Math.min(item.line ?? 1, doc.lines));
      const line = doc.line(lineNum);
      cmDiagnostics.push({
        from: line.from,
        to: Math.max(line.from, line.to),
        severity: item.severity === "error" ? "error" : "warning",
        message: item.message,
      });
    }
    view.dispatch(setDiagnostics(view.state, cmDiagnostics));
  }, [options.diagnostics]);

  return editorRef;
}
