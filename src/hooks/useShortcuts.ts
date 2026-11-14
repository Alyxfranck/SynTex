import { useEffect, useRef } from "react";

export type Shortcut = {
  /** Compared case-insensitively with KeyboardEvent.key. */
  key: string;
  shift?: boolean;
  action: () => void;
};

/** Registers Ctrl (or Cmd) shortcuts for the whole window. Does nothing while `enabled` is false. */
export function useShortcuts(shortcuts: Shortcut[], enabled = true) {
  const latest = useRef({ shortcuts, enabled });
  latest.current = { shortcuts, enabled };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!latest.current.enabled || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const match = latest.current.shortcuts.find(
        (shortcut) => shortcut.key.toLowerCase() === event.key.toLowerCase() && Boolean(shortcut.shift) === event.shiftKey,
      );
      if (!match) return;
      event.preventDefault();
      match.action();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
