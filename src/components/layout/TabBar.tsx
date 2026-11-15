import { X } from "lucide-react";
import { isTabDirty } from "@/core/types";
import type { Tab, TabId } from "@/core/types";

type TabBarProps = {
  tabs: Tab[];
  activeId: TabId | null;
  otherVisibleId: TabId | null;
  onActivate: (id: TabId) => void;
  onClose: (id: TabId) => void;
};

export function TabBar({ tabs, activeId, otherVisibleId, onActivate, onClose }: TabBarProps) {
  if (tabs.length === 0) return null;

  return (
    <div className="tab-bar" role="tablist">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === activeId}
          className={`tab ${tab.id === activeId ? "active" : tab.id === otherVisibleId ? "visible" : ""}`}
          title={tab.path ?? tab.title}
          tabIndex={0}
          onClick={() => onActivate(tab.id)}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              onActivate(tab.id);
            }
          }}
          onAuxClick={(event) => event.button === 1 && onClose(tab.id)}
        >
          <span className="tab-title">{tab.title}</span>
          {isTabDirty(tab) && <span className="tab-dirty" aria-label="Unsaved changes" />}
          <button
            className="tab-close"
            aria-label={`Close ${tab.title}`}
            onClick={(event) => {
              event.stopPropagation();
              onClose(tab.id);
            }}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
