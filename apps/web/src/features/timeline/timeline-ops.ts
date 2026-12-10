import type { ItemView, Op, SequenceView } from "@frameforge/schemas";
import { getEngineClient } from "../../engine/engine-client.js";
import type { PersistenceSession } from "../../storage/session.js";
import { useTimelineStore } from "./timeline-store.js";

export function mintTimelineUuidV7(): string {
  const raw = crypto.randomUUID();
  return `${raw.slice(0, 14)}7${raw.slice(15)}`;
}

export interface LocatedItem {
  trackIndex: number;
  trackId: string;
  itemIndex: number;
  entry: ItemView;
}

export function locateItem(sequence: SequenceView, itemId: string): LocatedItem | null {
  for (let ti = 0; ti < sequence.tracks.length; ti++) {
    const track = sequence.tracks[ti];
    if (!track) continue;
    for (let ii = 0; ii < track.items.length; ii++) {
      const entry = track.items[ii];
      if (entry && entry.id === itemId) {
        return { trackIndex: ti, trackId: track.id, itemIndex: ii, entry };
      }
    }
  }
  return null;
}

/**
 * Builds a `split_item` op if `playheadTick` lies strictly inside the item.
 */
export function buildSplitAtPlayheadOps(
  sequence: SequenceView,
  itemId: string,
  playheadTick: number,
): Op[] | null {
  const loc = locateItem(sequence, itemId);
  if (!loc || loc.entry.item.type === "gap") return null;
  const offset = playheadTick - loc.entry.start;
  if (offset <= 0 || offset >= loc.entry.duration) return null;
  return [
    {
      op: "split_item",
      seq_id: sequence.id,
      track_id: loc.trackId,
      item_id: loc.entry.id,
      at: offset,
      new_id: mintTimelineUuidV7(),
    },
  ];
}

/**
 * Builds a `remove_item` op (`ripple` or `lift`).
 */
export function buildRemoveItemOps(
  sequence: SequenceView,
  itemId: string,
  mode: "ripple" | "lift",
): Op[] | null {
  const loc = locateItem(sequence, itemId);
  if (!loc) return null;
  return [
    {
      op: "remove_item",
      seq_id: sequence.id,
      track_id: loc.trackId,
      item_id: loc.entry.id,
      mode,
    },
  ];
}

/**
 * Builds a `trim_item` op (`start` or `end` edge, `ripple` mode).
 */
export function buildTrimItemOps(
  sequence: SequenceView,
  itemId: string,
  edge: "start" | "end",
  deltaTicks: number,
): Op[] | null {
  if (deltaTicks === 0) return null;
  const loc = locateItem(sequence, itemId);
  if (!loc || loc.entry.item.type === "gap") return null;
  return [
    {
      op: "trim_item",
      seq_id: sequence.id,
      track_id: loc.trackId,
      item_id: loc.entry.id,
      edge,
      delta: Math.round(deltaTicks),
      mode: "ripple",
    },
  ];
}

/**
 * Builds a `trim_item` op to trim the selected item's start or end edge to `playheadTick`.
 */
export function buildTrimToPlayheadOps(
  sequence: SequenceView,
  itemId: string,
  edge: "start" | "end",
  playheadTick: number,
): Op[] | null {
  const loc = locateItem(sequence, itemId);
  if (!loc || loc.entry.item.type === "gap") return null;
  const delta =
    edge === "start"
      ? playheadTick - loc.entry.start
      : playheadTick - (loc.entry.start + loc.entry.duration);
  return buildTrimItemOps(sequence, itemId, edge, delta);
}

/**
 * Builds a `move_item` op moving an item to `targetTrackId` at `targetIndex`.
 */
export function buildMoveItemOps(
  sequence: SequenceView,
  itemId: string,
  targetTrackId: string,
  targetIndex: number,
): Op[] | null {
  const loc = locateItem(sequence, itemId);
  if (!loc) return null;
  return [
    {
      op: "move_item",
      seq_id: sequence.id,
      from_track: loc.trackId,
      to_track: targetTrackId,
      item_id: loc.entry.id,
      index: Math.max(0, targetIndex),
      mode: "insert",
    },
  ];
}

/**
 * Dispatches an atomic op batch to the WASM engine, records WAL/autosave,
 * and posts a polite live-region announcement.
 */
export async function dispatchTimelineOps(
  ops: Op[],
  announcement: string,
  session?: PersistenceSession | null,
): Promise<boolean> {
  if (ops.length === 0) return false;
  const patch = await getEngineClient().dispatch(ops);
  if (patch.changed) {
    if (patch.opsHash && session) {
      session.recordEdit(ops, patch.opsHash);
    }
    useTimelineStore.getState().announce(announcement);
    return true;
  }
  return false;
}
