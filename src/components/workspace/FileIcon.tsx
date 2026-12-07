import { FileCode2, FileText, Folder, FolderOpen, NotebookText } from "lucide-react";
import type { WorkspaceEntry } from "@/core/types";

type FileIconProps = { entry: WorkspaceEntry; expanded?: boolean };

export function FileIcon({ entry, expanded = false }: FileIconProps) {
  if (entry.isDirectory) {
    const Icon = expanded ? FolderOpen : Folder;
    return <Icon size={15} />;
  }
  if (entry.kind === "latex") return <FileCode2 size={15} />;
  return entry.kind === "markdown" ? <NotebookText size={15} /> : <FileText size={15} />;
}
