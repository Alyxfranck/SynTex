import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";

function withWindow(action: (window: ReturnType<typeof getCurrentWindow>) => Promise<void>): Promise<void> {
  return isTauri() ? action(getCurrentWindow()) : Promise.resolve();
}

export const minimizeWindow = () => withWindow((window) => window.minimize());
export const toggleMaximizeWindow = () => withWindow((window) => window.toggleMaximize());
export const closeWindow = () => withWindow((window) => window.close());
