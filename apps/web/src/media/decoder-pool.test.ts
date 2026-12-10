import { describe, expect, it } from "vitest";
import { DecoderPool, type ManagedDecoder, seekAndDecodeForward } from "./decoder-pool.js";
import { type ClosableFrame, FrameLruCache } from "./frame-cache.js";
import { normalizeSampleTable, TICKS_PER_SECOND, ticksToMicroseconds } from "./timebase.js";

interface MockFrame extends ClosableFrame {
  timestamp: number;
  closed: boolean;
}

function makeMockFrame(timestampUs: number, width = 320, height = 240): MockFrame {
  return {
    timestamp: timestampUs,
    codedWidth: width,
    codedHeight: height,
    closed: false,
    close() {
      this.closed = true;
    },
  };
}

describe("FrameLruCache (P5-T06)", () => {
  it("evicts LRU frames and calls close() when GPU memory budget is exceeded", () => {
    // Budget for 2 frames of 10x10 RGBA (400 bytes each = 800 bytes)
    const cache = new FrameLruCache<MockFrame>({ maxBytes: 800, maxFrames: 10 });
    const f1 = makeMockFrame(0, 10, 10);
    const f2 = makeMockFrame(33_333, 10, 10);
    const f3 = makeMockFrame(66_666, 10, 10);

    expect(cache.set("a:0", f1, 400)).toBe(true);
    expect(cache.set("a:1", f2, 400)).toBe(true);
    // Touch a:0 so a:1 becomes LRU
    expect(cache.get("a:0")).toBe(f1);

    expect(cache.set("a:2", f3, 400)).toBe(true);
    expect(f2.closed).toBe(true);
    expect(f1.closed).toBe(false);
    expect(f3.closed).toBe(false);
    expect(cache.stats().evictions).toBe(1);
    expect(cache.stats().totalBytes).toBe(800);

    cache.clear();
    expect(f1.closed).toBe(true);
    expect(f3.closed).toBe(true);
  });
});

describe("DecoderPool & keyframe seek (P5-T06)", () => {
  it("evicts least-recently-used decoders and calls close() when pool is full", () => {
    const created: Array<{ closed: boolean }> = [];
    const pool = new DecoderPool<MockFrame>({
      maxDecoders: 2,
      factory: () => {
        const rec = { closed: false };
        created.push(rec);
        const dec: ManagedDecoder<MockFrame> = {
          state: "configured",
          configure() {},
          decode() {},
          async flush() {},
          reset() {},
          close() {
            rec.closed = true;
            (this as { state: string }).state = "closed";
          },
        };
        return dec;
      },
    });

    const cfg: VideoDecoderConfig = { codec: "avc1.64000d", codedWidth: 320, codedHeight: 240 };
    pool.acquire(
      "asset-1",
      cfg,
      () => {},
      () => {},
    );
    pool.acquire(
      "asset-2",
      cfg,
      () => {},
      () => {},
    );
    // Touch asset-1 so asset-2 is LRU
    pool.acquire(
      "asset-1",
      cfg,
      () => {},
      () => {},
    );
    pool.acquire(
      "asset-3",
      cfg,
      () => {},
      () => {},
    );

    expect(created[0]?.closed).toBe(false);
    expect(created[1]?.closed).toBe(true);
    expect(created[2]?.closed).toBe(false);
    expect(pool.stats()).toEqual({ activeDecoders: 2, maxDecoders: 2, evictions: 1 });

    pool.disposeAll();
    expect(created[0]?.closed).toBe(true);
    expect(created[2]?.closed).toBe(true);
  });

  it("seeks to keyframe and decodes forward to target timestamp", async () => {
    const timeline = normalizeSampleTable([
      {
        sequenceNumber: 0,
        ptsSeconds: 0.0,
        durationSeconds: 0.5,
        isKeyframe: true,
        byteLength: 10,
      },
      {
        sequenceNumber: 1,
        ptsSeconds: 0.5,
        durationSeconds: 0.5,
        isKeyframe: false,
        byteLength: 5,
      },
      {
        sequenceNumber: 2,
        ptsSeconds: 1.0,
        durationSeconds: 0.5,
        isKeyframe: true,
        byteLength: 10,
      },
      {
        sequenceNumber: 3,
        ptsSeconds: 1.5,
        durationSeconds: 0.5,
        isKeyframe: false,
        byteLength: 5,
      },
    ]);

    const decodedSeq: number[] = [];
    let currentOnFrame: ((f: MockFrame) => void) | null = null;
    const pool = new DecoderPool<MockFrame>({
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
              currentOnFrame?.(makeMockFrame(ts, 320, 240));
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

    const cache = new FrameLruCache<MockFrame>({ maxBytes: 10 * 1024 * 1024, maxFrames: 20 });
    const targetTicks = Math.round(1.5 * TICKS_PER_SECOND);

    const frame = await seekAndDecodeForward({
      assetId: "clip-1",
      timeline,
      targetTicks,
      config: { codec: "avc1.64000d", codedWidth: 320, codedHeight: 240 },
      pool,
      cache,
      readChunk: async (decodeIndex) => {
        decodedSeq.push(decodeIndex);
        const s = timeline.decodeOrder[decodeIndex];
        if (!s) return null;
        return { timestamp: ticksToMicroseconds(s.ptsTicks) } as unknown as EncodedVideoChunk;
      },
    });

    // Should start at keyframe index 2 (1.0s) and decode forward through index 3 (1.5s), skipping 0 & 1!
    expect(decodedSeq).toEqual([2, 3]);
    expect(frame).not.toBeNull();
    expect(frame?.timestamp).toBe(1_500_000);
    cache.clear();
    pool.disposeAll();
  });
});
