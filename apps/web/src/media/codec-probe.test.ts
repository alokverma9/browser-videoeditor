import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type MediaProber,
  mapMediaErrorToUserMessage,
  probeCodecMatrix,
  probeDemuxedMedia,
} from "./codec-probe.js";
import { demuxMedia } from "./demux.js";
import { MediaDemuxError } from "./limits.js";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../../../fixtures/media");

describe("codec-probe (P5-T04)", () => {
  it("reports unavailable WebCodecs cleanly when global decoders are absent", async () => {
    const matrix = await probeCodecMatrix(null);
    expect(matrix.webCodecsAvailable).toBe(false);
    expect(matrix.entries.length).toBe(6);
    expect(matrix.entries.every((e) => !e.supported)).toBe(true);
  });

  it("builds a capability matrix from WebCodecs prober", async () => {
    const mockProber: MediaProber = {
      isVideoConfigSupported: async (cfg) => ({
        supported: !cfg.codec.startsWith("hvc1"),
        hardwareAccelerated: cfg.codec.startsWith("avc1"),
      }),
      isAudioConfigSupported: async () => ({ supported: true }),
    };

    const matrix = await probeCodecMatrix(mockProber);
    expect(matrix.webCodecsAvailable).toBe(true);
    expect(matrix.entries.find((e) => e.id === "h264")?.supported).toBe(true);
    expect(matrix.entries.find((e) => e.id === "h264")?.hardwareAccelerated).toBe(true);
    expect(matrix.entries.find((e) => e.id === "hevc")?.supported).toBe(false);
    expect(matrix.entries.find((e) => e.id === "aac")?.supported).toBe(true);
  });

  it("probes demuxed fixture tracks and detects unsupported codecs", async () => {
    const buf = await fs.readFile(path.join(FIXTURES_DIR, "hevc_aac.mov"));
    const demux = await demuxMedia(new Blob([buf]));

    const prober: MediaProber = {
      isVideoConfigSupported: async (cfg) => ({ supported: !cfg.codec.startsWith("hvc1") }),
      isAudioConfigSupported: async () => ({ supported: true }),
    };

    const res = await probeDemuxedMedia(demux, prober);
    expect(res.supported).toBe(false);
    expect(res.videoSupported).toBe(false);
    expect(res.audioSupported).toBe(true);
    expect(res.unsupportedCodecs[0]).toMatch(/^hvc1\./);
  });

  it("maps media errors and unsupported codecs to CONTENT.md §7 messages", () => {
    const codecErr = mapMediaErrorToUserMessage("hvc1.1.6.L60.90");
    expect(codecErr.code).toBe("E_CODEC_UNSUPPORTED");
    expect(codecErr.message).toContain("hvc1.1.6.L60.90");
    expect(codecErr.action).toBe("Choose another file");

    const limitErr = mapMediaErrorToUserMessage(
      new MediaDemuxError("LIMIT_DIMENSIONS_EXCEEDED", "too big"),
    );
    expect(limitErr.code).toBe("E_MEDIA_TOO_LARGE_PARSE");

    const corruptErr = mapMediaErrorToUserMessage(
      new MediaDemuxError("UNSUPPORTED_CONTAINER", "bad box"),
    );
    expect(corruptErr.code).toBe("E_MEDIA_CORRUPT");
  });
});
