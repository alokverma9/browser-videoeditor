import type { SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../audio/mixer-core.js";
import type { FsWritableStream } from "../storage/opfs.js";
import { collectSequenceAudioMixClips, renderOfflineAudioBlocks } from "./offline-audio.js";
import { buildExportCompositorFrame } from "./offline-video.js";
import { computeFrameTick } from "./presets.js";
import { StreamingMp4Muxer } from "./streaming-mux.js";

function createCountingNullWritable(): FsWritableStream {
  return {
    async write() {
      // Discard bytes immediately (streaming null sink)
    },
    async close() {},
  };
}

describe("P7-T09 export pipeline benchmarks (>= 1x realtime)", () => {
  it("evaluates, mixes, and muxes 6s @ 30fps (180 frames) well above 1x realtime", async () => {
    const durationSec = 6;
    const fps = 30;
    const totalFrames = durationSec * fps;
    const sampleRate = 48_000;
    const totalSamples = durationSec * sampleRate;

    const seq: SequenceView = {
      id: "seq-bench",
      name: "Bench",
      width: 1920,
      height: 1080,
      timebase: { num: 30, den: 1 },
      duration: TICKS_PER_SECOND * durationSec,
      tracks: [
        {
          id: "v1",
          kind: "video",
          name: "V1",
          duration: TICKS_PER_SECOND * durationSec,
          flags: { muted: false, solo: false, hidden: false, locked: false },
          transitions: [],
          items: [
            {
              id: "c1",
              start: 0,
              duration: TICKS_PER_SECOND * durationSec,
              item: {
                type: "clip",
                id: "c1",
                asset_id: "a1",
                source_range: { start: 0, end: TICKS_PER_SECOND * durationSec },
                duration: TICKS_PER_SECOND * durationSec,
                linked_to: null,
                props: {
                  transform: {
                    x: 0,
                    y: 0,
                    scale_x: 1_000_000,
                    scale_y: 1_000_000,
                    rotation_micro_deg: 0,
                  },
                  opacity: 1_000_000,
                  crop: { top: 0, right: 0, bottom: 0, left: 0 },
                  gain: 0,
                  effects: [],
                  fade_in: 0,
                  fade_out: 0,
                },
              },
            },
          ],
        },
      ],
    };

    const pcm = new Float32Array(totalSamples).fill(0.25);
    const clips = await collectSequenceAudioMixClips({
      sequence: seq,
      sampleRate,
      resolveAudio: () => ({ sampleRate, channels: [pcm, pcm] }),
    });

    const muxer = new StreamingMp4Muxer({
      writable: createCountingNullWritable(),
      hasAudio: true,
    });
    await muxer.start();

    const t0 = performance.now();
    for (let f = 0; f < totalFrames; f++) {
      await buildExportCompositorFrame({
        sequence: seq,
        tick: computeFrameTick(f, fps),
        width: 1920,
        height: 1080,
        resolveSource: () => ({
          source: { kind: "solid", rgba: [0.2, 0.4, 0.6, 1] },
          width: 1920,
          height: 1080,
        }),
      });
      await muxer.addVideoPacket(
        {
          data: new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0x88]),
          type: f % 60 === 0 ? "key" : "delta",
          timestampSeconds: f / fps,
          durationSeconds: 1 / fps,
        },
        f === 0
          ? {
              codec: "avc1.4d4028",
              codedWidth: 1920,
              codedHeight: 1080,
              description: new Uint8Array([
                1, 0x4d, 0x40, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x4d, 0x40, 0x28, 0x01, 0x00,
                0x02, 0x68, 0xee,
              ]),
            }
          : undefined,
      );
    }

    let firstAudio = true;
    for (const block of renderOfflineAudioBlocks({
      clips,
      startSample: 0,
      endSample: totalSamples,
      blockSize: 1024,
    })) {
      await muxer.addAudioPacket(
        {
          data: new Uint8Array([0x21, 0x10, 0x04, 0x60]),
          type: "key",
          timestampSeconds: block.startSample / sampleRate,
          durationSeconds: block.sampleCount / sampleRate,
        },
        firstAudio
          ? {
              codec: "mp4a.40.2",
              sampleRate,
              numberOfChannels: 2,
              description: new Uint8Array([0x11, 0x90]),
            }
          : undefined,
      );
      firstAudio = false;
    }

    const bytesWritten = await muxer.finalize();
    const elapsedMs = performance.now() - t0;
    const realtimeFactor = (durationSec * 1000) / Math.max(0.01, elapsedMs);

    console.info(
      `[bench] export pipeline 6s@30fps: ${elapsedMs.toFixed(2)}ms (${realtimeFactor.toFixed(1)}x realtime, ${bytesWritten} bytes)`,
    );
    expect(realtimeFactor).toBeGreaterThanOrEqual(1);
    expect(bytesWritten).toBeGreaterThan(1000);
  });
});
