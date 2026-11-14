import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

function withWindow(action: (window: ReturnType<typeof getCurrentWindow>) => Promise<void>): Promise<void> {
  return isTauri() ? action(getCurrentWindow()) : Promise.resolve();
}

export const minimizeWindow = () => withWindow((window) => window.minimize());
export const toggleMaximizeWindow = () => withWindow((window) => window.toggleMaximize());
export const closeWindow = () => withWindow((window) => window.close());
export const openExternalUrl = async (url: string): Promise<void> => {
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs are allowed");
  }

  if (isTauri()) {
    await openUrl(parsedUrl.href);
  } else {
    window.open(parsedUrl.href, "_blank", "noopener,noreferrer");
  }
};
