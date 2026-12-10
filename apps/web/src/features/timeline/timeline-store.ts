import { create } from "zustand";

export type TransientDragKind = "move" | "trim-start" | "trim-end";

export interface TransientDragState {
  kind: TransientDragKind;
  trackId: string;
  itemId: string;
  /** Original item start in ticks. */
  origStartTick: number;
  /** Original item duration in ticks. */
  origDurationTick: number;
  /** Proposed new start in ticks (for move or trim-start). */
  currentStartTick: number;
  /** Proposed new duration in ticks. */
  currentDurationTick: number;
  /** Target track ID for move (if moved across tracks). */
  targetTrackId: string;
}

export interface TimelineUiState {
  activeSequenceId: string | null;
  selectedItemIds: string[];
  primarySelectedItemId: string | null;
  pixelsPerSecond: number;
  scrollLeftPx: number;
  scrollTopPx: number;
  snapEnabled: boolean;
  snapGuideTick: number | null;
  transientDrag: TransientDragState | null;
  announcement: string;
  setActiveSequenceId: (id: string | null) => void;
  selectItem: (id: string, mode?: "replace" | "toggle" | "range", allOrderedIds?: string[]) => void;
  clearSelection: () => void;
  setPixelsPerSecond: (pps: number) => void;
  setScroll: (leftPx: number, topPx: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSnapGuideTick: (tick: number | null) => void;
  setTransientDrag: (drag: TransientDragState | null) => void;
  announce: (msg: string) => void;
}

export const MIN_PIXELS_PER_SECOND = 8;
export const MAX_PIXELS_PER_SECOND = 480;

export const useTimelineStore = create<TimelineUiState>((set) => ({
  activeSequenceId: null,
  selectedItemIds: [],
  primarySelectedItemId: null,
  pixelsPerSecond: 64,
  scrollLeftPx: 0,
  scrollTopPx: 0,
  snapEnabled: true,
  snapGuideTick: null,
  transientDrag: null,
  announcement: "",
  setActiveSequenceId: (activeSequenceId) => set({ activeSequenceId }),
  selectItem: (id, mode = "replace", allOrderedIds = []) =>
    set((s) => {
      if (mode === "toggle") {
        const exists = s.selectedItemIds.includes(id);
        const next = exists
          ? s.selectedItemIds.filter((x) => x !== id)
          : [...s.selectedItemIds, id];
        return {
          selectedItemIds: next,
          primarySelectedItemId:
            next.length > 0 ? (exists ? (next[next.length - 1] ?? null) : id) : null,
        };
      }
      if (mode === "range" && s.primarySelectedItemId && allOrderedIds.length > 0) {
        const a = allOrderedIds.indexOf(s.primarySelectedItemId);
        const b = allOrderedIds.indexOf(id);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          const slice = allOrderedIds.slice(lo, hi + 1);
          return { selectedItemIds: slice, primarySelectedItemId: id };
        }
      }
      return { selectedItemIds: [id], primarySelectedItemId: id };
    }),
  clearSelection: () => set({ selectedItemIds: [], primarySelectedItemId: null }),
  setPixelsPerSecond: (pps) =>
    set({
      pixelsPerSecond: Math.max(MIN_PIXELS_PER_SECOND, Math.min(MAX_PIXELS_PER_SECOND, pps)),
    }),
  setScroll: (scrollLeftPx, scrollTopPx) =>
    set({
      scrollLeftPx: Math.max(0, scrollLeftPx),
      scrollTopPx: Math.max(0, scrollTopPx),
    }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setSnapGuideTick: (snapGuideTick) => set({ snapGuideTick }),
  setTransientDrag: (transientDrag) => set({ transientDrag }),
  announce: (announcement) => set({ announcement }),
}));
