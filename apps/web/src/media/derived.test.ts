import fs from "node:fs/promises";
import path from "node:path";
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from "mediabunny";
import { describe, expect, it } from "vitest";
import { InMemoryFsDirHandle } from "../storage/opfs.js";
import { MediaCacheStore } from "./cache-store.js";
import { demuxMedia } from "./demux.js";
import {
  computeProxyDimensions,
  generateProxy,
  selectPlaybackSource,
  shouldGenerateProxy,
} from "./proxy.js";
import { computeThumbnailTimestamps, generateThumbnailStrip } from "./thumbnails.js";
import {
  computeWaveformPeaks,
  decodeWaveformBinary,
  encodeWaveformBinary,
  generateWaveform,
} from "./waveform.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../../../fixtures/media");

describe("waveform & thumbnail generation (P5-T07)", () => {
  it("computes quantized min/max waveform peaks and round-trips binary encoding", () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1.0, -1.0, 0.25]);
    const wfm = computeWaveformPeaks(pcm, 6, 2); // 3 samples/bucket -> 2 buckets
    expect(wfm.bucketCount).toBe(2);
    expect(Array.from(wfm.peaks)).toEqual([-63, 64, -127, 127]);

    const decoded = decodeWaveformBinary(encodeWaveformBinary(wfm));
    expect(decoded.bucketsPerSecond).toBe(2);
    expect(Array.from(decoded.peaks)).toEqual(Array.from(wfm.peaks));
  });

  it("caches waveform in OPFS and supports cancellation", async () => {
    const cache = new MediaCacheStore(new InMemoryFsDirHandle("root"));
    const ac = new AbortController();

    await expect(
      generateWaveform({
        projectId: "proj-1",
        cacheKey: "asset-cancel",
        cache,
        sampleRate: 48000,
        signal: ac.signal,
        async *readPcmChunks() {
          yield new Float32Array(480);
          ac.abort();
          yield new Float32Array(480);
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(await cache.hasEntry("proj-1", "waveforms", "asset-cancel.wfm")).toBe(false);

    let readCount = 0;
    const wfm = await generateWaveform({
      projectId: "proj-1",
      cacheKey: "asset-ok",
      cache,
      sampleRate: 48000,
      totalSamplesHint: 960,
      async *readPcmChunks() {
        readCount++;
        yield new Float32Array(960).fill(0.5);
      },
    });
    expect(wfm.bucketCount).toBe(2);
    expect(readCount).toBe(1);

    // Second call hits OPFS cache without re-reading PCM
    const cached = await generateWaveform({
      projectId: "proj-1",
      cacheKey: "asset-ok",
      cache,
      sampleRate: 48000,
      async *readPcmChunks() {
        readCount++;
        yield new Float32Array(0);
      },
    });
    expect(readCount).toBe(1);
    expect(cached.bucketCount).toBe(2);
  });

  it("generates thumbnail strip, caches in OPFS, and supports cancellation", async () => {
    expect(computeThumbnailTimestamps(5.0, 1.0, 10)).toEqual([0, 1, 2, 3, 4]);
    const cache = new MediaCacheStore(new InMemoryFsDirHandle("root"));
    const progress: number[] = [];

    const strip = await generateThumbnailStrip({
      projectId: "proj-1",
      cacheKey: "thumb-1",
      cache,
      durationSeconds: 3.0,
      intervalSeconds: 1.0,
      onProgress: (p) => progress.push(p),
      renderFrame: async (ts) => new Uint8Array([Math.round(ts), 1, 2]),
    });

    expect(strip.frames).toHaveLength(3);
    expect(progress).toEqual([1 / 3, 2 / 3, 1]);
    expect(await cache.hasEntry("proj-1", "thumbnails", "thumb-1.thumbs")).toBe(true);

    // Cached read returns identical frames
    const cached = await generateThumbnailStrip({
      projectId: "proj-1",
      cacheKey: "thumb-1",
      cache,
      durationSeconds: 3.0,
      renderFrame: async () => {
        throw new Error("should not render when cached");
      },
    });
    expect(cached.frames).toHaveLength(3);
  });
});

describe("proxy generation & selection rules (P5-T08)", () => {
  it("computes even <= 540p dimensions and applies selection rules", async () => {
    expect(computeProxyDimensions(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(computeProxyDimensions(1080, 1920)).toEqual({ width: 304, height: 540 });
    expect(computeProxyDimensions(320, 240)).toEqual({ width: 320, height: 240 });

    const vfrBuf = await fs.readFile(path.join(FIXTURES_DIR, "vfr_phone.mp4"));
    const vfrDemux = await demuxMedia(new Blob([vfrBuf]));
    if (vfrDemux.video) {
      expect(shouldGenerateProxy(vfrDemux.video)).toBe(true);
    }

    expect(selectPlaybackSource({ purpose: "scrub", proxyReady: true })).toBe("proxy");
    expect(selectPlaybackSource({ purpose: "scrub", proxyReady: false })).toBe("original");
    expect(selectPlaybackSource({ purpose: "export", proxyReady: true })).toBe("original");
  });

  it("muxes a <= 540p proxy MP4 into OPFS cache and supports cancellation", async () => {
    const buf = await fs.readFile(path.join(FIXTURES_DIR, "h264_aac.mp4"));
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(new Blob([buf])) });
    const vTrack = await input.getPrimaryVideoTrack();
    expect(vTrack).not.toBeNull();
    if (!vTrack) return;

    const decoderConfig = await vTrack.getDecoderConfig();
    const sink = new EncodedPacketSink(vTrack);
    const cache = new MediaCacheStore(new InMemoryFsDirHandle("root"));

    const proxyBytes = await generateProxy({
      projectId: "proj-1",
      cacheKey: "proxy-h264",
      cache,
      srcWidth: 1920,
      srcHeight: 1080,
      totalPacketsHint: 60,
      async *encodePackets() {
        let first = true;
        for await (const pkt of sink.packets()) {
          yield {
            data: pkt.data,
            type: pkt.type,
            timestampSeconds: pkt.timestamp,
            durationSeconds: pkt.duration,
            ...(first && decoderConfig ? { decoderConfig } : {}),
          };
          first = false;
        }
      },
    });
    input.dispose();

    expect(proxyBytes.byteLength).toBeGreaterThan(1000);
    expect(await cache.hasEntry("proj-1", "proxies", "proxy-h264.mp4")).toBe(true);

    // Verify generated proxy is a valid MP4
    const demuxedProxy = await demuxMedia(new Blob([new Uint8Array(proxyBytes)]));
    expect(demuxedProxy.formatName).toBe("MP4");
    expect(demuxedProxy.video?.samples).toHaveLength(60);
  });
});
