import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ClipboardPaste, Copy, Scissors, TextSelect } from "lucide-react";

type GlobalMenuState = {
  x: number;
  y: number;
  editable: boolean;
  selectedText: string;
  target: HTMLElement | null;
};

function findEditable(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof HTMLElement)) return null;
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
    return node.readOnly || node.disabled ? null : node;
  }
  return node.closest<HTMLElement>("[contenteditable='true'], [contenteditable='']");
}

function getSelectedText(target: HTMLElement | null): string {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    return target.value.slice(start, end);
  }
  return window.getSelection()?.toString() ?? "";
}

async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback when Clipboard API is unavailable or restricted.
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

export function AppContextMenu() {
  const [menu, setMenu] = useState<GlobalMenuState | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();

      const editableEl = findEditable(event.target);
      const target = editableEl ?? (event.target instanceof HTMLElement ? event.target : null);
      const selectedText = getSelectedText(editableEl);

      if (!editableEl && !selectedText) {
        setMenu(null);
        return;
      }

      setMenu({
        x: event.clientX,
        y: event.clientY,
        editable: editableEl !== null,
        selectedText,
        target,
      });
    };

    const onCopyShortcut = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "c") return;
      if (findEditable(document.activeElement)) return;
      const selectedText = window.getSelection()?.toString() ?? "";
      if (!selectedText) return;
      event.preventDefault();
      void copyTextToClipboard(selectedText);
    };

    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onCopyShortcut);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onCopyShortcut);
    };
  }, []);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    setPos({
      left: Math.max(pad, Math.min(menu.x, window.innerWidth - rect.width - pad)),
      top: Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad)),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  if (!menu) return null;

  const hasSelection = menu.selectedText.length > 0;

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

  async function handleCopy() {
    const text = menu?.selectedText ?? "";
    setMenu(null);
    if (text) await copyTextToClipboard(text);
  }

  async function handleCut() {
    const target = menu?.target ?? null;
    const text = menu?.selectedText ?? "";
    setMenu(null);
    if (!text) return;
    await copyTextToClipboard(text);
    target?.focus();
    document.execCommand("delete");
  }

  async function handlePaste() {
    const target = menu?.target ?? null;
    setMenu(null);
    const text = await navigator.clipboard.readText().catch(() => "");
    if (!text) return;
    target?.focus();
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? start;
      target.setRangeText(text, start, end, "end");
      target.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      document.execCommand("insertText", false, text);
    }
  }

  function handleSelectAll() {
    const target = menu?.target ?? null;
    setMenu(null);
    target?.focus();
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      target.select();
    } else {
      document.execCommand("selectAll");
    }
  }

  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label="Edit actions"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={onMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.editable && (
        <button role="menuitem" disabled={!hasSelection} onClick={() => void handleCut()}>
          <Scissors size={14} />
          <span>Cut</span>
        </button>
      )}
      <button role="menuitem" disabled={!hasSelection} onClick={() => void handleCopy()}>
        <Copy size={14} />
        <span>Copy</span>
      </button>
      {menu.editable && (
        <>
          <button role="menuitem" onClick={() => void handlePaste()}>
            <ClipboardPaste size={14} />
            <span>Paste</span>
          </button>
          <div className="context-menu-sep" role="separator" />
          <button role="menuitem" onClick={handleSelectAll}>
            <TextSelect size={14} />
            <span>Select All</span>
          </button>
        </>
      )}
    </div>
  );
}
