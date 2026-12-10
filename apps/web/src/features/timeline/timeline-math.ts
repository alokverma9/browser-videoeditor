import type { ItemView, SequenceView } from "@frameforge/schemas";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";

export const RULER_HEIGHT_PX = 28;
export const TRACK_HEIGHT_PX = 52;
export const CLIP_HEIGHT_PX = 44;
export const TRACK_HEADER_WIDTH_PX = 160;
export const TRIM_HANDLE_HIT_PX = 6;

export function tickToPx(tick: number, pixelsPerSecond: number): number {
  return (tick / TICKS_PER_SECOND) * pixelsPerSecond;
}

export function pxToTick(px: number, pixelsPerSecond: number): number {
  if (pixelsPerSecond <= 0) return 0;
  return Math.max(0, Math.round((px / pixelsPerSecond) * TICKS_PER_SECOND));
}

export function computeVisibleTickRange(
  scrollLeftPx: number,
  viewportWidthPx: number,
  pixelsPerSecond: number,
): { startTick: number; endTick: number } {
  const startTick = pxToTick(Math.max(0, scrollLeftPx), pixelsPerSecond);
  const endTick = pxToTick(Math.max(0, scrollLeftPx + viewportWidthPx), pixelsPerSecond);
  return { startTick, endTick };
}

/**
 * Binary-search virtualization over sorted `ItemView[]` to return only items
 * intersecting `[startTick, endTick]` in O(log N + K) time.
 */
export function filterVisibleItems(
  items: readonly ItemView[],
  startTick: number,
  endTick: number,
): ItemView[] {
  if (items.length === 0 || endTick <= startTick) return [];

  // Binary search for first item with (start + duration) > startTick
  let lo = 0;
  let hi = items.length - 1;
  let firstIdx = items.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const item = items[mid];
    if (!item) break;
    if (item.start + item.duration > startTick) {
      firstIdx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  const visible: ItemView[] = [];
  for (let i = firstIdx; i < items.length; i++) {
    const item = items[i];
    if (!item) break;
    if (item.start >= endTick) break;
    visible.push(item);
  }
  return visible;
}

export interface RulerMark {
  tick: number;
  xPx: number;
  major: boolean;
  label: string;
}

const NICE_STEP_SECONDS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export function computeRulerMarks(
  startTick: number,
  endTick: number,
  pixelsPerSecond: number,
  scrollLeftPx: number,
): RulerMark[] {
  const minMajorPx = 80;
  const minMajorSec = minMajorPx / Math.max(1, pixelsPerSecond);
  const majorSec =
    NICE_STEP_SECONDS.find((s) => s >= minMajorSec) ??
    NICE_STEP_SECONDS[NICE_STEP_SECONDS.length - 1] ??
    60;
  const minorSec = majorSec / 4;
  const minorTickStep = Math.max(1, Math.round(minorSec * TICKS_PER_SECOND));

  const firstStep = Math.floor(startTick / minorTickStep);
  const lastStep = Math.ceil(endTick / minorTickStep);
  const marks: RulerMark[] = [];

  for (let step = firstStep; step <= lastStep; step++) {
    if (step < 0) continue;
    const tick = step * minorTickStep;
    const xPx = tickToPx(tick, pixelsPerSecond) - scrollLeftPx;
    const major = step % 4 === 0;
    let label = "";
    if (major) {
      const totalSec = tick / TICKS_PER_SECOND;
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      label =
        majorSec < 1
          ? `${mins}:${secs.toFixed(1).padStart(4, "0")}`
          : `${String(mins).padStart(2, "0")}:${String(Math.floor(secs)).padStart(2, "0")}`;
    }
    marks.push({ tick, xPx, major, label });
  }
  return marks;
}

export type TimelineHit =
  | { kind: "ruler"; tick: number }
  | { kind: "empty" }
  | { kind: "track"; trackId: string; trackIndex: number; tick: number }
  | {
      kind: "item" | "trim-start" | "trim-end";
      trackId: string;
      trackIndex: number;
      item: ItemView;
    };

/**
 * Hit-tests a pointer coordinate `(xPx, yPx)` relative to the timeline canvas (excluding track headers).
 */
export function hitTestTimeline(
  sequence: SequenceView | null,
  xPx: number,
  yPx: number,
  scrollLeftPx: number,
  scrollTopPx: number,
  pixelsPerSecond: number,
): TimelineHit {
  const tick = pxToTick(xPx + scrollLeftPx, pixelsPerSecond);
  if (yPx < RULER_HEIGHT_PX) {
    return { kind: "ruler", tick };
  }
  if (!sequence) return { kind: "empty" };

  const trackIndex = Math.floor((yPx - RULER_HEIGHT_PX + scrollTopPx) / TRACK_HEIGHT_PX);
  const track = sequence.tracks[trackIndex];
  if (!track) return { kind: "empty" };

  const visible = filterVisibleItems(track.items, tick, tick + 1);
  const hitItem = visible[0];
  if (!hitItem || hitItem.item.type === "gap") {
    return { kind: "track", trackId: track.id, trackIndex, tick };
  }

  const itemLeftPx = tickToPx(hitItem.start, pixelsPerSecond) - scrollLeftPx;
  const itemRightPx = tickToPx(hitItem.start + hitItem.duration, pixelsPerSecond) - scrollLeftPx;
  const itemWidthPx = itemRightPx - itemLeftPx;

  if (itemWidthPx >= TRIM_HANDLE_HIT_PX * 3) {
    if (xPx - itemLeftPx <= TRIM_HANDLE_HIT_PX) {
      return { kind: "trim-start", trackId: track.id, trackIndex, item: hitItem };
    }
    if (itemRightPx - xPx <= TRIM_HANDLE_HIT_PX) {
      return { kind: "trim-end", trackId: track.id, trackIndex, item: hitItem };
    }
  }

  return { kind: "item", trackId: track.id, trackIndex, item: hitItem };
}

/**
 * Finds the nearest snap point (playhead or clip edges) within `thresholdPx`.
 * Returns `null` if nothing is within threshold.
 */
export function findSnapTick(
  sequence: SequenceView,
  candidateTick: number,
  playheadTick: number,
  excludeItemId: string | null,
  pixelsPerSecond: number,
  thresholdPx = 8,
): number | null {
  const thresholdTicks = pxToTick(thresholdPx, pixelsPerSecond);
  let bestTick: number | null = null;
  let bestDist = thresholdTicks + 1;

  const check = (t: number) => {
    const d = Math.abs(t - candidateTick);
    if (d <= thresholdTicks && d < bestDist) {
      bestDist = d;
      bestTick = t;
    }
  };

  check(0);
  check(playheadTick);
  for (const track of sequence.tracks) {
    for (const entry of track.items) {
      if (entry.id === excludeItemId || entry.item.type === "gap") continue;
      check(entry.start);
      check(entry.start + entry.duration);
    }
  }

  return bestTick;
}
