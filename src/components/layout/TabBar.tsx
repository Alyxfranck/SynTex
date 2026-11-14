import { X } from "lucide-react";
import { isTabDirty } from "@/core/types";
import type { Tab, TabId } from "@/core/types";

type TabBarProps = {
  tabs: Tab[];
  activeId: TabId | null;
  onActivate: (id: TabId) => void;
  onClose: (id: TabId) => void;
};

export function TabBar({ tabs, activeId, onActivate, onClose }: TabBarProps) {
  if (tabs.length === 0) return null;

  return (
    <div className="tab-bar" role="tablist">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === activeId}
          className={`tab ${tab.id === activeId ? "active" : ""}`}
          title={tab.path ?? tab.title}
          onClick={() => onActivate(tab.id)}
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
