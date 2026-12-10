import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WorkerPort } from "../engine/client.js";
import { MediaClient, MediaRpcError } from "./client.js";
import { demuxMedia } from "./demux.js";
import { MediaDemuxError } from "./limits.js";
import { MediaWorkerHandler } from "./worker-handler.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../../../fixtures/media");

async function loadFixture(name: string): Promise<Blob> {
  const buf = await fs.readFile(path.join(FIXTURES_DIR, name));
  return new Blob([buf]);
}

function createMockWorkerPort(handler: MediaWorkerHandler): WorkerPort {
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();
  return {
    postMessage(message: unknown) {
      void handler.handleMessage(message).then((response) => {
        const evt = { data: response } as MessageEvent<unknown>;
        for (const l of listeners) {
          l(evt);
        }
      });
    },
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    terminate() {
      listeners.clear();
    },
  };
}

describe("demuxMedia (P5-T03)", () => {
  it("demuxes H.264/AAC MP4 fixture to sample tables", async () => {
    const blob = await loadFixture("h264_aac.mp4");
    const res = await demuxMedia(blob);

    expect(res.formatName).toBe("MP4");
    expect(res.durationSeconds).toBeCloseTo(2.0, 1);
    expect(res.video).not.toBeNull();
    expect(res.video?.decoderCodec).toMatch(/^avc1\./);
    expect(res.video?.width).toBe(320);
    expect(res.video?.height).toBe(240);
    expect(res.video?.isVfr).toBe(false);
    expect(res.video?.samples).toHaveLength(60);
    expect(res.video?.samples.filter((s) => s.isKeyframe).length).toBeGreaterThanOrEqual(1);
    expect(res.audio).not.toBeNull();
    expect(res.audio?.decoderCodec).toMatch(/^mp4a\./);
    expect(res.audio?.sampleRate).toBe(48000);
    expect(res.audio?.samples.length).toBeGreaterThan(90);
  });

  it("demuxes HEVC MOV fixture", async () => {
    const blob = await loadFixture("hevc_aac.mov");
    const res = await demuxMedia(blob);

    expect(res.formatName).toContain("QuickTime");
    expect(res.video?.decoderCodec).toMatch(/^hvc1\./);
    expect(res.video?.samples).toHaveLength(60);
    expect(res.audio?.decoderCodec).toMatch(/^mp4a\./);
  });

  it("demuxes VFR phone clip and preserves variable frame durations", async () => {
    const blob = await loadFixture("vfr_phone.mp4");
    const res = await demuxMedia(blob);

    expect(res.video).not.toBeNull();
    expect(res.video?.isVfr).toBe(true);
    expect(res.video?.samples).toHaveLength(75);
    expect(res.video?.minFrameDurationSeconds).toBeCloseTo(1 / 60, 3);
    expect(res.video?.maxFrameDurationSeconds).toBeCloseTo(1 / 15, 3);
  });

  it("demuxes VP9/Opus WebM fixture", async () => {
    const blob = await loadFixture("vp9_opus.webm");
    const res = await demuxMedia(blob);

    expect(res.formatName).toBe("WebM");
    expect(res.video?.decoderCodec).toMatch(/^vp09\./);
    expect(res.video?.samples).toHaveLength(60);
    expect(res.audio?.decoderCodec).toBe("opus");
    expect(res.audio?.samples.length).toBeGreaterThan(95);
  });

  it("enforces hard limits (file size, header read, dimensions, duration, samples, packets)", async () => {
    const blob = await loadFixture("h264_aac.mp4");

    await expect(demuxMedia(blob, { maxFileBytes: 1024 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_FILE_TOO_LARGE",
    });

    await expect(demuxMedia(blob, { maxHeaderReadBytes: 64 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_HEADER_TOO_LARGE",
    });

    await expect(demuxMedia(blob, { maxVideoPixels: 1000 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_DIMENSIONS_EXCEEDED",
    });

    await expect(demuxMedia(blob, { maxDurationSeconds: 0.5 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_DURATION_EXCEEDED",
    });

    await expect(demuxMedia(blob, { maxVideoSamples: 10 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_SAMPLE_COUNT_EXCEEDED",
    });

    await expect(demuxMedia(blob, { maxPacketBytes: 10 })).rejects.toMatchObject({
      name: "MediaDemuxError",
      code: "LIMIT_PACKET_TOO_LARGE",
    });
  });

  it("rejects non-media bytes with UNSUPPORTED_CONTAINER", async () => {
    const garbage = new Blob([new Uint8Array(256).fill(0x55)]);
    await expect(demuxMedia(garbage)).rejects.toBeInstanceOf(MediaDemuxError);
    await expect(demuxMedia(garbage)).rejects.toMatchObject({
      code: "UNSUPPORTED_CONTAINER",
    });
  });
});

describe("MediaClient + MediaWorkerHandler RPC", () => {
  it("handles ping, demux, and structured limit errors over worker RPC", async () => {
    const handler = new MediaWorkerHandler();
    const client = new MediaClient(createMockWorkerPort(handler));

    expect(await client.ping()).toBe(true);

    const blob = await loadFixture("h264_aac.mp4");
    const result = await client.demux(blob);
    expect(result.video?.samples).toHaveLength(60);

    await expect(client.demux(blob, { maxVideoSamples: 5 })).rejects.toBeInstanceOf(MediaRpcError);
    await expect(client.demux(blob, { maxVideoSamples: 5 })).rejects.toMatchObject({
      code: "LIMIT_SAMPLE_COUNT_EXCEEDED",
    });

    client.dispose();
  });
});
