import type { ItemView, SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import {
  computeVisibleTickRange,
  filterVisibleItems,
  findSnapTick,
  hitTestTimeline,
  pxToTick,
  tickToPx,
} from "./timeline-math.js";

const defaultProps = {
  transform: { x: 0, y: 0, scale_x: 1_000_000, scale_y: 1_000_000, rotation_micro_deg: 0 },
  opacity: 1_000_000,
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  gain: 0,
  effects: [],
  fade_in: 0,
  fade_out: 0,
};

function makeClipItem(idNum: number, startSec: number, durSec: number): ItemView {
  const id = `01900000-0000-7000-8000-${String(idNum).padStart(12, "0")}`;
  return {
    id,
    start: startSec * TICKS_PER_SECOND,
    duration: durSec * TICKS_PER_SECOND,
    item: {
      type: "clip",
      id,
      asset_id: "01900000-0000-7000-8000-000000000999",
      source_range: { start: 0, end: durSec * TICKS_PER_SECOND },
      duration: durSec * TICKS_PER_SECOND,
      linked_to: null,
      props: defaultProps,
    },
  };
}

describe("timeline-math virtualization and hit testing", () => {
  it("converts ticks <-> pixels accurately", () => {
    expect(tickToPx(TICKS_PER_SECOND, 100)).toBe(100);
    expect(pxToTick(100, 100)).toBe(TICKS_PER_SECOND);
    const range = computeVisibleTickRange(200, 400, 100);
    expect(range.startTick).toBe(2 * TICKS_PER_SECOND);
    expect(range.endTick).toBe(6 * TICKS_PER_SECOND);
  });

  it("binary-search virtualizes 20,000 items to only the visible slice", () => {
    const items: ItemView[] = [];
    for (let i = 0; i < 20_000; i++) {
      items.push(makeClipItem(i + 1, i, 1));
    }
    const t0 = performance.now();
    const visible = filterVisibleItems(items, 5000 * TICKS_PER_SECOND, 5010 * TICKS_PER_SECOND);
    const dt = performance.now() - t0;

    expect(visible).toHaveLength(10);
    expect(visible[0]?.start).toBe(5000 * TICKS_PER_SECOND);
    expect(visible[9]?.start).toBe(5009 * TICKS_PER_SECOND);
    expect(dt).toBeLessThan(10);
  });

  it("hit-tests ruler, trim handles, and clip body", () => {
    const seq: SequenceView = {
      id: "01900000-0000-7000-8000-000000000001",
      name: "Seq",
      timebase: { num: 30, den: 1 },
      width: 1920,
      height: 1080,
      duration: 10 * TICKS_PER_SECOND,
      tracks: [
        {
          id: "01900000-0000-7000-8000-000000000010",
          kind: "video",
          name: "V1",
          duration: 5 * TICKS_PER_SECOND,
          flags: { muted: false, solo: false, locked: false, hidden: false },
          items: [makeClipItem(1, 1, 2)], // x=100..300 at 100 pps
          transitions: [],
        },
      ],
    };

    expect(hitTestTimeline(seq, 50, 10, 0, 0, 100).kind).toBe("ruler");
    expect(hitTestTimeline(seq, 102, 40, 0, 0, 100).kind).toBe("trim-start");
    expect(hitTestTimeline(seq, 200, 40, 0, 0, 100).kind).toBe("item");
    expect(hitTestTimeline(seq, 298, 40, 0, 0, 100).kind).toBe("trim-end");
  });

  it("snaps to playhead and neighboring clip edges", () => {
    const seq: SequenceView = {
      id: "01900000-0000-7000-8000-000000000001",
      name: "Seq",
      timebase: { num: 30, den: 1 },
      width: 1920,
      height: 1080,
      duration: 10 * TICKS_PER_SECOND,
      tracks: [
        {
          id: "01900000-0000-7000-8000-000000000010",
          kind: "video",
          name: "V1",
          duration: 4 * TICKS_PER_SECOND,
          flags: { muted: false, solo: false, locked: false, hidden: false },
          items: [makeClipItem(1, 2, 2)],
          transitions: [],
        },
      ],
    };

    // 1.96s is 4px away from 2.0s at 100 pps (threshold 8px) -> snaps to 2.0s
    const snapped = findSnapTick(
      seq,
      Math.round(1.96 * TICKS_PER_SECOND),
      5 * TICKS_PER_SECOND,
      null,
      100,
    );
    expect(snapped).toBe(2 * TICKS_PER_SECOND);
  });
});
