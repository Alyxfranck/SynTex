import type { MarkdownTab } from "@/core/types";

/** Stands in until the CodeMirror editor is built. */
export function MarkdownPlaceholder({ tab }: { tab: MarkdownTab }) {
  return (
    <div className="empty-state">
      <p>{tab.title}</p>
      <span>Markdown editor coming soon</span>
    </div>
  );
}
