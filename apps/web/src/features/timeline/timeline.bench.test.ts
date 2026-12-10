import type { ItemView, SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { mixAudioBlock, TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import { evaluateFrameAtTick } from "../../gpu/timeline-eval.js";
import { computeRulerMarks, filterVisibleItems, findSnapTick } from "./timeline-math.js";

const defaultProps = {
  transform: { x: 0, y: 0, scale_x: 1_000_000, scale_y: 1_000_000, rotation_micro_deg: 0 },
  opacity: 1_000_000,
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  gain: 0,
  effects: [],
  fade_in: 0,
  fade_out: 0,
};

function make500ItemSequence(): SequenceView {
  const items: ItemView[] = [];
  for (let i = 0; i < 500; i++) {
    const id = `01900000-0000-7000-8000-${String(i + 1).padStart(12, "0")}`;
    items.push({
      id,
      start: i * TICKS_PER_SECOND,
      duration: TICKS_PER_SECOND,
      item: {
        type: "clip",
        id,
        asset_id: "01900000-0000-7000-8000-000000000999",
        source_range: { start: 0, end: TICKS_PER_SECOND },
        duration: TICKS_PER_SECOND,
        linked_to: null,
        props: defaultProps,
      },
    });
  }

  return {
    id: "01900000-0000-7000-8000-000000000001",
    name: "500-item Seq",
    timebase: { num: 30, den: 1 },
    width: 1920,
    height: 1080,
    duration: 500 * TICKS_PER_SECOND,
    tracks: [
      {
        id: "01900000-0000-7000-8000-000000000010",
        kind: "video",
        name: "V1",
        duration: 500 * TICKS_PER_SECOND,
        flags: { muted: false, solo: false, locked: false, hidden: false },
        items,
        transitions: [],
      },
    ],
  };
}

describe("Phase 6 performance budgets", () => {
  it("keeps 500-item clip drag frame math well under 16 ms p95", () => {
    const seq = make500ItemSequence();
    const track = seq.tracks[0];
    expect(track).toBeDefined();
    if (!track) return;

    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const candidateTick = i * TICKS_PER_SECOND + 123_456;
      const t0 = performance.now();
      filterVisibleItems(track.items, candidateTick, candidateTick + 10 * TICKS_PER_SECOND);
      computeRulerMarks(candidateTick, candidateTick + 10 * TICKS_PER_SECOND, 64, 0);
      findSnapTick(seq, candidateTick, 50 * TICKS_PER_SECOND, track.items[0]?.id ?? null, 64);
      evaluateFrameAtTick(seq, candidateTick);
      times.push(performance.now() - t0);
    }

    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)] ?? 0;
    console.info(`[bench] 500-item drag math p95=${p95.toFixed(3)}ms (budget <= 16ms)`);
    expect(p95).toBeLessThan(16);
  });

  it("evaluates 4-track timeline and mixes 128-sample audio blocks within 24fps budget", () => {
    const base = make500ItemSequence();
    const vTrack = base.tracks[0];
    if (!vTrack) return;
    const seq4: SequenceView = {
      ...base,
      tracks: [
        vTrack,
        { ...vTrack, id: "01900000-0000-7000-8000-000000000011", name: "V2" },
        { ...vTrack, id: "01900000-0000-7000-8000-000000000012", name: "V3" },
        { ...vTrack, id: "01900000-0000-7000-8000-000000000013", name: "V4" },
      ],
    };

    const pcm = new Float32Array(128).fill(0.25);
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);

    const t0 = performance.now();
    for (let f = 0; f < 100; f++) {
      evaluateFrameAtTick(seq4, f * (TICKS_PER_SECOND / 30));
      mixAudioBlock(
        [
          {
            id: "a1",
            startSample: 0,
            durationSamples: 48_000,
            linearGain: 0.8,
            fadeInSamples: 0,
            fadeOutSamples: 0,
            channels: [pcm, pcm],
          },
        ],
        f * 128,
        128,
        outL,
        outR,
      );
    }
    const avgMs = (performance.now() - t0) / 100;
    console.info(
      `[bench] 4-track eval + audio block avg=${avgMs.toFixed(3)}ms (budget <= 41.67ms)`,
    );
    expect(avgMs).toBeLessThan(41.67);
  });
});
