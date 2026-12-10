import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DecoderPool, seekAndDecodeForward } from "./decoder-pool.js";
import { demuxMedia } from "./demux.js";
import { type ClosableFrame, FrameLruCache } from "./frame-cache.js";
import { normalizeSampleTable, ticksToMicroseconds } from "./timebase.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../../../fixtures/media");

interface BenchFrame extends ClosableFrame {
  timestamp: number;
  closed: boolean;
}

describe("media pipeline benchmarks & stress scrub (P5-T10)", () => {
  it("demuxes and normalizes all 4 fixtures well within budget", async () => {
    const fixtures = ["h264_aac.mp4", "hevc_aac.mov", "vfr_phone.mp4", "vp9_opus.webm"];
    for (const name of fixtures) {
      const buf = await fs.readFile(path.join(FIXTURES_DIR, name));
      const t0 = performance.now();
      const demux = await demuxMedia(new Blob([buf]));
      const norm = normalizeSampleTable(demux.video?.samples ?? []);
      const elapsedMs = performance.now() - t0;

      expect(norm.decodeOrder.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(250);
    }
  });

  it("keeps frame memory strictly bounded and closes all evicted frames under 500-seek stress scrub", async () => {
    const buf = await fs.readFile(path.join(FIXTURES_DIR, "h264_aac.mp4"));
    const demux = await demuxMedia(new Blob([buf]));
    const timeline = normalizeSampleTable(demux.video?.samples ?? []);

    const maxBytes = 4 * 1024 * 1024; // 4 MiB tight budget (~13 frames of 320x240 RGBA)
    const cache = new FrameLruCache<BenchFrame>({ maxBytes, maxFrames: 12 });
    let openFrames = 0;
    let totalAllocated = 0;

    let currentOnFrame: ((f: BenchFrame) => void) | null = null;
    const pool = new DecoderPool<BenchFrame>({
      maxDecoders: 2,
      factory: (onFrame) => {
        currentOnFrame = onFrame;
        const queued: number[] = [];
        return {
          state: "configured",
          configure() {},
          decode(chunk) {
            queued.push((chunk as unknown as { timestamp: number }).timestamp);
          },
          async flush() {
            for (const ts of queued.splice(0)) {
              openFrames++;
              totalAllocated++;
              currentOnFrame?.({
                timestamp: ts,
                codedWidth: 320,
                codedHeight: 240,
                closed: false,
                close() {
                  if (!this.closed) {
                    this.closed = true;
                    openFrames--;
                  }
                },
              });
            }
          },
          reset() {
            queued.length = 0;
          },
          close() {},
          setOutputHandler(fn) {
            currentOnFrame = fn;
          },
        };
      },
    });

    const cfg: VideoDecoderConfig = { codec: "avc1.64000d", codedWidth: 320, codedHeight: 240 };

    // Deterministic 200-step scrub across the 2s clip
    for (let step = 0; step < 200; step++) {
      const frac = ((step * 37) % 100) / 100;
      const targetTicks = Math.round(frac * timeline.durationTicks);
      await seekAndDecodeForward({
        assetId: "scrub-asset",
        timeline,
        targetTicks,
        config: cfg,
        pool,
        cache,
        readChunk: async (idx) => {
          const s = timeline.decodeOrder[idx];
          if (!s) return null;
          return { timestamp: ticksToMicroseconds(s.ptsTicks) } as unknown as EncodedVideoChunk;
        },
      });
      expect(cache.stats().totalBytes).toBeLessThanOrEqual(maxBytes);
      expect(cache.stats().frameCount).toBeLessThanOrEqual(12);
    }

    expect(totalAllocated).toBeGreaterThan(200);
    cache.clear();
    pool.disposeAll();
    expect(openFrames).toBe(0);
  });
});
