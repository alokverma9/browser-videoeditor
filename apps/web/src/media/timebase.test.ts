import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { demuxMedia } from "./demux.js";
import {
  findKeyframeDecodeIndex,
  microsecondsToTicks,
  normalizeSampleTable,
  secondsToTicks,
  sourcePtsToTicks,
  TICKS_PER_SECOND,
  ticksToMicroseconds,
  ticksToSeconds,
} from "./timebase.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../../../fixtures/media");

describe("timebase & PTS normalization (P5-T05)", () => {
  it("matches Rust TICKS_PER_SECOND and exact source_pts_to_ticks conversions", () => {
    expect(TICKS_PER_SECOND).toBe(705_600_000);

    // 1 frame at 24000/1001 fps: 1001/24000 s -> 29,429,400 ticks (exact)
    expect(sourcePtsToTicks(1n, 1001n, 24000n)).toBe(29_429_400n);
    // 1 frame at 30000/1001 fps: 1001/30000 s -> 23,543,520 ticks (exact)
    expect(sourcePtsToTicks(1n, 1001n, 30000n)).toBe(23_543_520n);
    // 1 frame at 60 fps: 1/60 s -> 11,760,000 ticks (exact)
    expect(sourcePtsToTicks(1n, 1n, 60n)).toBe(11_760_000n);
    // 1024 audio samples at 44100 Hz -> 16,384,000 ticks (exact)
    expect(sourcePtsToTicks(1024n, 1n, 44_100n)).toBe(16_384_000n);
    // 90 kHz MPEG-TS/MP4 timescale: 90,000 ticks at 1/90000 = 1.0 s
    expect(sourcePtsToTicks(90_000n, 1n, 90_000n)).toBe(705_600_000n);
  });

  it("converts microseconds and seconds to ticks cleanly", () => {
    expect(microsecondsToTicks(1_000_000)).toBe(TICKS_PER_SECOND);
    expect(microsecondsToTicks(500_000)).toBe(TICKS_PER_SECOND / 2);
    expect(secondsToTicks(1.0)).toBe(TICKS_PER_SECOND);
    expect(ticksToSeconds(TICKS_PER_SECOND)).toBe(1.0);
    expect(ticksToMicroseconds(TICKS_PER_SECOND)).toBe(1_000_000);
  });

  it("normalizes VFR + B-frame samples from vfr_phone.mp4 into monotonic presentation order", async () => {
    const buf = await fs.readFile(path.join(FIXTURES_DIR, "vfr_phone.mp4"));
    const demux = await demuxMedia(new Blob([buf]));
    const samples = demux.video?.samples ?? [];
    const norm = normalizeSampleTable(samples);

    expect(norm.decodeOrder).toHaveLength(75);
    expect(norm.presentationOrder).toHaveLength(75);
    expect(norm.durationTicks).toBeGreaterThan(TICKS_PER_SECOND * 1.9);

    // Presentation order must be strictly non-decreasing
    for (let i = 1; i < norm.presentationOrder.length; i++) {
      const prevIdx = norm.presentationOrder[i - 1];
      const currIdx = norm.presentationOrder[i];
      const prev = prevIdx !== undefined ? norm.decodeOrder[prevIdx] : undefined;
      const curr = currIdx !== undefined ? norm.decodeOrder[currIdx] : undefined;
      expect(prev).toBeDefined();
      expect(curr).toBeDefined();
      if (prev && curr) {
        expect(curr.ptsTicks).toBeGreaterThanOrEqual(prev.ptsTicks);
      }
    }

    // Keyframe seek returns valid decode index
    expect(findKeyframeDecodeIndex(norm, TICKS_PER_SECOND)).toBe(0);
  });

  it("shifts non-zero starting PTS to 0 and backfills zero durations", () => {
    const norm = normalizeSampleTable([
      {
        sequenceNumber: 0,
        ptsSeconds: 10.0,
        durationSeconds: 0,
        isKeyframe: true,
        byteLength: 100,
      },
      {
        sequenceNumber: 1,
        ptsSeconds: 10.1,
        durationSeconds: 0.05,
        isKeyframe: false,
        byteLength: 50,
      },
      {
        sequenceNumber: 2,
        ptsSeconds: 10.05,
        durationSeconds: 0.05,
        isKeyframe: false,
        byteLength: 50,
      },
    ]);

    expect(norm.ptsOffsetTicks).toBe(secondsToTicks(10.0));
    expect(norm.decodeOrder[0]?.ptsTicks).toBe(0);
    // Backfilled from next presentation sample (10.05 - 10.0 = 0.05s)
    expect(norm.decodeOrder[0]?.durationTicks).toBe(secondsToTicks(0.05));
    expect(norm.presentationOrder).toEqual([0, 2, 1]);
  });
});
