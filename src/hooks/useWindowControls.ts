import { closeWindow, minimizeWindow, toggleMaximizeWindow } from "@/platform/window";

export function useWindowControls() {
  return {
    minimize: () => void minimizeWindow(),
    toggleMaximize: () => void toggleMaximizeWindow(),
    close: () => void closeWindow(),
  };
}
