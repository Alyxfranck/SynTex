import { Columns2, File as FileIcon, FolderOpen, House, Minus, Moon, PanelLeft, Square, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWindowControls } from "@/hooks/useWindowControls";

type TitleBarProps = {
  sidebarOpen: boolean;
  split: boolean;
  onToggleSidebar: () => void;
  onHome: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onTogglePdfDark: () => void;
  onToggleSplit: () => void;
};

const MENU_CLASS = "titlebar-menu w-auto min-w-48";

export function TitleBar({ sidebarOpen, split, onToggleSidebar, onHome, onOpenFile, onOpenFolder, onTogglePdfDark, onToggleSplit }: TitleBarProps) {
  const { minimize, toggleMaximize, close } = useWindowControls();

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left">
        <button className={`titlebar-icon-btn ${sidebarOpen ? "active" : ""}`} title="Toggle sidebar (Ctrl+B)" aria-label="Toggle sidebar" aria-pressed={sidebarOpen} onClick={onToggleSidebar}>
          <PanelLeft size={14} />
        </button>
        <button className="titlebar-icon-btn" title="Home (Ctrl+H)" aria-label="Home" onClick={onHome}>
          <House size={14} />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger className="titlebar-text-btn">File</DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CLASS}>
            <DropdownMenuItem onClick={onHome}>
              <House /> Home
              <DropdownMenuShortcut>Ctrl+H</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onOpenFile}>
              <FileIcon /> Open File...
              <DropdownMenuShortcut>Ctrl+O</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpenFolder}>
              <FolderOpen /> Open Folder...
              <DropdownMenuShortcut>Ctrl+Shift+O</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger className="titlebar-text-btn">View</DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CLASS}>
            <DropdownMenuItem onClick={onToggleSidebar}>
              <PanelLeft /> Toggle Sidebar
              <DropdownMenuShortcut>Ctrl+B</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onTogglePdfDark}>
              <Moon /> Toggle PDF Dark Mode
              <DropdownMenuShortcut>Ctrl+D</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onToggleSplit}>
              <Columns2 /> {split ? "Close Split View" : "Split View"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="titlebar-drag" data-tauri-drag-region />
      <div className="titlebar-controls">
        <button className="window-btn" title={split ? "Close split view" : "Split view"} aria-label={split ? "Close split view" : "Split view"} aria-pressed={split} onClick={onToggleSplit}>
          <Columns2 size={14} />
        </button>
        <button className="window-btn" aria-label="Minimize" onClick={minimize}>
          <Minus size={14} />
        </button>
        <button className="window-btn" aria-label="Maximize" onClick={toggleMaximize}>
          <Square size={11} />
        </button>
        <button className="window-btn close" aria-label="Close" onClick={close}>
          <X size={14} />
        </button>
      </div>
    </header>
  );
}
