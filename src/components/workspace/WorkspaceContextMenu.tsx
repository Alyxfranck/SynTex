import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Copy,
  FileCode2,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Link,
  Pencil,
  Pin,
  Scissors,
  Trash2,
} from "lucide-react";
import type { WorkspaceEntry } from "@/core/types";

export type ContextTarget = {
  entry: WorkspaceEntry;
  isRoot: boolean;
  x: number;
  y: number;
};

export type FileClipboard = {
  path: string;
  name: string;
  isDirectory: boolean;
  mode: "copy" | "cut";
};

export type WorkspaceActionDialog =
  | { kind: "new-file"; dir: string; dirName: string }
  | { kind: "new-latex"; dir: string; dirName: string }
  | { kind: "new-folder"; dir: string; dirName: string }
  | { kind: "rename"; entry: WorkspaceEntry }
  | { kind: "delete"; entry: WorkspaceEntry };

type MenuProps = {
  target: ContextTarget;
  clipboard: FileClipboard | null;
  isMainTex: boolean;
  onClose: () => void;
  onOpenBeside: (entry: WorkspaceEntry) => void;
  onNewFile: (dir: WorkspaceEntry) => void;
  onNewLatex: (dir: WorkspaceEntry) => void;
  onNewFolder: (dir: WorkspaceEntry) => void;
  onToggleMainTex: (entry: WorkspaceEntry) => void;
  onRename: (entry: WorkspaceEntry) => void;
  onDuplicate: (entry: WorkspaceEntry) => void;
  onCut: (entry: WorkspaceEntry) => void;
  onCopy: (entry: WorkspaceEntry) => void;
  onPaste: (dir: WorkspaceEntry) => void;
  onReveal: (entry: WorkspaceEntry) => void;
  onCopyPath: (entry: WorkspaceEntry) => void;
  onDelete: (entry: WorkspaceEntry) => void;
};

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
const revealLabel = isMac ? "Reveal in Finder" : "Reveal in Explorer";

export function WorkspaceContextMenu({
  target,
  clipboard,
  isMainTex,
  onClose,
  onOpenBeside,
  onNewFile,
  onNewLatex,
  onNewFolder,
  onToggleMainTex,
  onRename,
  onDuplicate,
  onCut,
  onCopy,
  onPaste,
  onReveal,
  onCopyPath,
  onDelete,
}: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.x, top: target.y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(target.x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(target.y, window.innerHeight - rect.height - pad));
    setPos({ left, top });
  }, [target.x, target.y]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown"
      ? (index + 1) % items.length
      : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  function run(action: () => void) {
    onClose();
    action();
  }

  const { entry, isRoot } = target;

  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label={`Actions for ${entry.name}`}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onKeyDown={onMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {entry.isDirectory ? (
        <>
          <button role="menuitem" onClick={() => run(() => onNewFile(entry))}>
            <FilePlus size={14} />
            <span>New Note</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onNewLatex(entry))}>
            <FileCode2 size={14} />
            <span>New LaTeX File</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onNewFolder(entry))}>
            <FolderPlus size={14} />
            <span>New Folder</span>
          </button>
          {clipboard && (
            <button role="menuitem" onClick={() => run(() => onPaste(entry))}>
              <ClipboardPaste size={14} />
              <span>Paste</span>
            </button>
          )}
          <div className="context-menu-sep" role="separator" />
          {!isRoot && (
            <>
              <button role="menuitem" onClick={() => run(() => onRename(entry))}>
                <Pencil size={14} />
                <span>Rename</span>
              </button>
              <button role="menuitem" onClick={() => run(() => onCut(entry))}>
                <Scissors size={14} />
                <span>Cut</span>
              </button>
              <button role="menuitem" onClick={() => run(() => onCopy(entry))}>
                <Copy size={14} />
                <span>Copy</span>
              </button>
              <div className="context-menu-sep" role="separator" />
            </>
          )}
          <button role="menuitem" onClick={() => run(() => onReveal(entry))}>
            <FolderOpen size={14} />
            <span>{revealLabel}</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onCopyPath(entry))}>
            <Link size={14} />
            <span>Copy Path</span>
          </button>
          {!isRoot && (
            <>
              <div className="context-menu-sep" role="separator" />
              <button className="danger" role="menuitem" onClick={() => run(() => onDelete(entry))}>
                <Trash2 size={14} />
                <span>Delete</span>
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <button role="menuitem" onClick={() => run(() => onOpenBeside(entry))}>
            <Columns2 size={14} />
            <span>Open in Split View</span>
          </button>
          {entry.kind === "latex" && (
            <button role="menuitem" onClick={() => run(() => onToggleMainTex(entry))}>
              <Pin size={14} />
              <span>{isMainTex ? "Clear Main .tex File" : "Set as Main .tex File"}</span>
            </button>
          )}
          <div className="context-menu-sep" role="separator" />
          <button role="menuitem" onClick={() => run(() => onRename(entry))}>
            <Pencil size={14} />
            <span>Rename</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onDuplicate(entry))}>
            <ClipboardCopy size={14} />
            <span>Duplicate</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onCut(entry))}>
            <Scissors size={14} />
            <span>Cut</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onCopy(entry))}>
            <Copy size={14} />
            <span>Copy</span>
          </button>
          <div className="context-menu-sep" role="separator" />
          <button role="menuitem" onClick={() => run(() => onReveal(entry))}>
            <FolderOpen size={14} />
            <span>{revealLabel}</span>
          </button>
          <button role="menuitem" onClick={() => run(() => onCopyPath(entry))}>
            <Link size={14} />
            <span>Copy Path</span>
          </button>
          <div className="context-menu-sep" role="separator" />
          <button className="danger" role="menuitem" onClick={() => run(() => onDelete(entry))}>
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        </>
      )}
    </div>
  );
}

type DialogProps = {
  dialog: WorkspaceActionDialog;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmitName: (value: string) => void;
  onConfirmDelete: () => void;
};

export function WorkspaceActionPopover({
  dialog,
  busy,
  error,
  onCancel,
  onSubmitName,
  onConfirmDelete,
}: DialogProps) {
  const initialValue = dialog.kind === "rename" ? dialog.entry.name : "";
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (dialog.kind === "delete") {
      confirmRef.current?.focus();
    } else if (inputRef.current) {
      inputRef.current.focus();
      if (dialog.kind === "rename" && !dialog.entry.isDirectory) {
        const dot = dialog.entry.name.lastIndexOf(".");
        inputRef.current.setSelectionRange(0, dot > 0 ? dot : dialog.entry.name.length);
      } else {
        inputRef.current.select();
      }
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dialog, busy, onCancel]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (dialog.kind === "delete") onConfirmDelete();
    else onSubmitName(value);
  }

  const title =
    dialog.kind === "new-file"
      ? `New Note in ${dialog.dirName}`
      : dialog.kind === "new-latex"
        ? `New LaTeX File in ${dialog.dirName}`
        : dialog.kind === "new-folder"
          ? `New Folder in ${dialog.dirName}`
          : dialog.kind === "rename"
            ? `Rename ${dialog.entry.isDirectory ? "Folder" : "File"}`
            : `Delete ${dialog.entry.isDirectory ? "Folder" : "File"}`;

  const submitLabel =
    dialog.kind === "delete"
      ? busy ? "Moving..." : "Move to Trash"
      : dialog.kind === "rename"
        ? busy ? "Renaming..." : "Rename"
        : busy ? "Creating..." : "Create";

  return (
    <div
      className="popover-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <form className="popover-dialog" role="dialog" aria-modal="true" aria-label={title} onSubmit={onSubmit}>
        <h3>{title}</h3>
        {dialog.kind === "delete" ? (
          <p className="popover-copy">
            Move <strong>{dialog.entry.name}</strong> to {isMac ? "Trash" : "the Recycle Bin"}?
            {dialog.entry.isDirectory && " Everything inside this folder will also be moved."}
          </p>
        ) : (
          <input
            ref={inputRef}
            className="popover-input"
            value={value}
            disabled={busy}
            placeholder={
              dialog.kind === "new-file"
                ? "notes.md"
                : dialog.kind === "new-latex"
                  ? "paper.tex"
                  : dialog.kind === "new-folder"
                    ? "Folder name"
                    : "New name"
            }
            onChange={(event) => setValue(event.target.value)}
          />
        )}
        {error && <p className="popover-error" role="alert">{error}</p>}
        <div className="popover-actions">
          <button type="button" className="popover-btn" disabled={busy} onClick={onCancel}>Cancel</button>
          <button
            ref={confirmRef}
            type="submit"
            className={`popover-btn ${dialog.kind === "delete" ? "danger" : "primary"}`}
            disabled={busy || (dialog.kind !== "delete" && !value.trim())}
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
