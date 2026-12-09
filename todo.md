# SynTex TODO

## LaTeX Editor — Minor Fixes & Polish

- [ ] **SyncTeX accuracy & feedback**: Fine-tune vertical scroll alignment when jumping from `.tex` to PDF (`Ctrl+J`), and show a brief status hint if inverse search finds no match on a double-click.
- [ ] **Autocomplete polish**:
  - [ ] Keep `Tab` cycling smoothly between snippet placeholders (e.g. `\frac{num}{den}`) after accepting a completion.
  - [ ] Add more math & document snippets (matrices, cases, theorem/proof environments, `\usepackage` suggestions).
- [ ] **Inline math preview**:
  - [ ] Handle multi-line display math blocks cleanly without cursor flicker when arrowing across lines.
  - [ ] Remember the inline math preview toggle (`Σ`) preference across sessions.
- [ ] **Toolbar ergonomics**:
  - [ ] Make the LaTeX toolbar wrap or scroll cleanly on narrow split panes without clipping buttons.
  - [ ] Show the linked main `.tex` filename on hover/click when editing a sub-file.
- [ ] **Compile log & diagnostics**:
  - [ ] Clear stale error squiggles immediately when a clean compile finishes.
  - [ ] Allow copying individual error messages from the compiler log.
