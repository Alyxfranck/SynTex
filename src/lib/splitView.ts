import type { Tab, TabId } from "@/core/types";
import { activeAfterClose, adjacentTabId } from "@/lib/tabs";

export type PaneSide = "left" | "right";

export type SplitView = {
  split: boolean;
  focused: PaneSide;
  left: TabId | null;
  right: TabId | null;
};

export const initialSplitView: SplitView = { split: false, focused: "left", left: null, right: null };

export function selectTab(view: SplitView, id: TabId | null): SplitView {
  if (id !== null && view.split) {
    if (view.left === id) return { ...view, focused: "left" };
    if (view.right === id) return { ...view, focused: "right" };
  }
  return { ...view, [view.focused]: id };
}

export function toggleSplit(view: SplitView, tabs: Tab[]): SplitView {
  if (view.split) {
    return { split: false, focused: "left", left: view[view.focused], right: null };
  }
  return {
    split: true,
    focused: "left",
    left: view.left,
    right: tabs.find((tab) => tab.id !== view.left)?.id ?? null,
  };
}

export function closeInSplit(view: SplitView, tabs: Tab[], id: TabId): SplitView {
  const side = view.left === id ? "left" : view.split && view.right === id ? "right" : null;
  if (!side) return view;
  const other = side === "left" ? view.right : view.left;
  const candidates = tabs.filter((tab) => tab.id !== other);
  return { ...view, [side]: activeAfterClose(candidates, id, id) };
}

export function switchInSplit(view: SplitView, tabs: Tab[], step: 1 | -1): SplitView {
  return selectTab(view, adjacentTabId(tabs, view[view.focused], step));
}

/** Shows `id` in the opposite split pane (enabling split view if needed) without stealing focus. */
export function openInBesidePane(view: SplitView, id: TabId): SplitView {
  if (!view.split) {
    return { split: true, focused: "left", left: view.left, right: id };
  }
  if (view.left === id || view.right === id) return view;
  const other: PaneSide = view.focused === "left" ? "right" : "left";
  return { ...view, [other]: id };
}
