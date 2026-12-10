import type { SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import {
  buildMoveItemOps,
  buildRemoveItemOps,
  buildSplitAtPlayheadOps,
  buildTrimItemOps,
  buildTrimToPlayheadOps,
} from "./timeline-ops.js";

const defaultProps = {
  transform: { x: 0, y: 0, scale_x: 1_000_000, scale_y: 1_000_000, rotation_micro_deg: 0 },
  opacity: 1_000_000,
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  gain: 0,
  effects: [],
  fade_in: 0,
  fade_out: 0,
};

const seq: SequenceView = {
  id: "01900000-0000-7000-8000-000000000001",
  name: "Seq 1",
  timebase: { num: 30, den: 1 },
  width: 1920,
  height: 1080,
  duration: 4 * TICKS_PER_SECOND,
  tracks: [
    {
      id: "01900000-0000-7000-8000-000000000010",
      kind: "video",
      name: "V1",
      duration: 4 * TICKS_PER_SECOND,
      flags: { muted: false, solo: false, locked: false, hidden: false },
      items: [
        {
          id: "01900000-0000-7000-8000-000000000101",
          start: 0,
          duration: 2 * TICKS_PER_SECOND,
          item: {
            type: "clip",
            id: "01900000-0000-7000-8000-000000000101",
            asset_id: "01900000-0000-7000-8000-000000000201",
            source_range: { start: 0, end: 2 * TICKS_PER_SECOND },
            duration: 2 * TICKS_PER_SECOND,
            linked_to: null,
            props: defaultProps,
          },
        },
        {
          id: "01900000-0000-7000-8000-000000000102",
          start: 2 * TICKS_PER_SECOND,
          duration: 2 * TICKS_PER_SECOND,
          item: {
            type: "clip",
            id: "01900000-0000-7000-8000-000000000102",
            asset_id: "01900000-0000-7000-8000-000000000202",
            source_range: { start: 0, end: 2 * TICKS_PER_SECOND },
            duration: 2 * TICKS_PER_SECOND,
            linked_to: null,
            props: defaultProps,
          },
        },
      ],
      transitions: [],
    },
  ],
};

describe("timeline-ops builders", () => {
  it("builds split_item op when playhead is strictly inside clip", () => {
    expect(buildSplitAtPlayheadOps(seq, "01900000-0000-7000-8000-000000000101", 0)).toBeNull();
    const ops = buildSplitAtPlayheadOps(
      seq,
      "01900000-0000-7000-8000-000000000101",
      TICKS_PER_SECOND,
    );
    expect(ops).toHaveLength(1);
    expect(ops?.[0]).toMatchObject({ op: "split_item", at: TICKS_PER_SECOND });
  });

  it("builds ripple/lift remove, trim, trim-to-playhead, and move ops", () => {
    const rm = buildRemoveItemOps(seq, "01900000-0000-7000-8000-000000000101", "ripple");
    expect(rm?.[0]).toMatchObject({ op: "remove_item", mode: "ripple" });

    const trim = buildTrimItemOps(seq, "01900000-0000-7000-8000-000000000101", "end", -1000);
    expect(trim?.[0]).toMatchObject({ op: "trim_item", delta: -1000 });

    const trimTo = buildTrimToPlayheadOps(
      seq,
      "01900000-0000-7000-8000-000000000101",
      "end",
      TICKS_PER_SECOND,
    );
    expect(trimTo?.[0]).toMatchObject({ op: "trim_item", delta: -TICKS_PER_SECOND });

    const move = buildMoveItemOps(
      seq,
      "01900000-0000-7000-8000-000000000101",
      "01900000-0000-7000-8000-000000000010",
      1,
    );
    expect(move?.[0]).toMatchObject({ op: "move_item", index: 1 });
  });
});
