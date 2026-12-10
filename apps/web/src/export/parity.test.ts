import type { SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../audio/mixer-core.js";
import { collectSequenceAudioMixClips, renderOfflineAudioBlocks } from "./offline-audio.js";
import { buildExportCompositorFrame } from "./offline-video.js";
import { compareRgbaFrames, measureAvSyncOffsetFrames } from "./parity.js";
import { computeFrameTick } from "./presets.js";

function makeSyncSequence(): SequenceView {
  const clipProps = {
    transform: { x: 0, y: 0, scale_x: 1_000_000, scale_y: 1_000_000, rotation_micro_deg: 0 },
    opacity: 1_000_000,
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    gain: 0,
    effects: [],
    fade_in: 0,
    fade_out: 0,
  };

  // Place 1-frame flash + click markers at start (0s), middle (5s), and end (9.5s)
  const markerStarts = [0, TICKS_PER_SECOND * 5, Math.round(TICKS_PER_SECOND * 9.5)];
  const markerDur = Math.round(TICKS_PER_SECOND / 30);

  return {
    id: "seq-sync",
    name: "AV Sync Test",
    width: 1280,
    height: 720,
    timebase: { num: 30, den: 1 },
    duration: TICKS_PER_SECOND * 10,
    tracks: [
      {
        id: "v1",
        kind: "video",
        name: "V1",
        duration: TICKS_PER_SECOND * 10,
        flags: { muted: false, solo: false, hidden: false, locked: false },
        transitions: [],
        items: markerStarts.map((start, i) => ({
          id: `v-marker-${i}`,
          start,
          duration: markerDur,
          item: {
            type: "clip" as const,
            id: `v-marker-${i}`,
            asset_id: "flash-asset",
            source_range: { start: 0, end: markerDur },
            duration: markerDur,
            linked_to: null,
            props: clipProps,
          },
        })),
      },
      {
        id: "a1",
        kind: "audio",
        name: "A1",
        duration: TICKS_PER_SECOND * 10,
        flags: { muted: false, solo: false, hidden: false, locked: false },
        transitions: [],
        items: markerStarts.map((start, i) => ({
          id: `a-marker-${i}`,
          start,
          duration: markerDur,
          item: {
            type: "clip" as const,
            id: `a-marker-${i}`,
            asset_id: "click-asset",
            source_range: { start: 0, end: markerDur },
            duration: markerDur,
            linked_to: null,
            props: clipProps,
          },
        })),
      },
    ],
  };
}

describe("P7-T08 preview vs export parity and A/V sync", () => {
  it("compares RGBA frame buffers within documented per-channel tolerance", () => {
    const preview = new Uint8ClampedArray([128, 64, 32, 255, 255, 0, 0, 255]);
    const exportSame = new Uint8ClampedArray([129, 63, 33, 255, 253, 2, 1, 255]);
    const exportDiff = new Uint8ClampedArray([100, 64, 32, 255, 255, 0, 0, 255]);

    const ok = compareRgbaFrames(preview, exportSame, 6);
    expect(ok.match).toBe(true);
    expect(ok.maxChannelDelta).toBe(2);

    const bad = compareRgbaFrames(preview, exportDiff, 6);
    expect(bad.match).toBe(false);
    expect(bad.maxChannelDelta).toBe(28);
  });

  it("verifies A/V sync within ±1 frame at start, middle, and end of sequence", async () => {
    const seq = makeSyncSequence();
    const fps = 30;
    const sampleRate = 48_000;
    const totalSamples = sampleRate * 10;

    // 1-frame impulse click PCM
    const clickPcm = new Float32Array(1600);
    clickPcm[0] = 1.0;

    const audioClips = await collectSequenceAudioMixClips({
      sequence: seq,
      sampleRate,
      resolveAudio: () => ({ sampleRate, channels: [clickPcm, clickPcm] }),
    });

    // Render full offline audio and find impulse sample indices
    const clickSamples: number[] = [];
    for (const block of renderOfflineAudioBlocks({
      clips: audioClips,
      startSample: 0,
      endSample: totalSamples,
      blockSize: 1024,
    })) {
      for (let i = 0; i < block.sampleCount; i++) {
        if ((block.left[i] ?? 0) > 0.9) {
          clickSamples.push(block.startSample + i);
        }
      }
    }

    expect(clickSamples).toHaveLength(3);

    // Find video flash frames at start (0), middle (150), end (285)
    const expectedFrames = [0, 150, 285];
    for (let idx = 0; idx < expectedFrames.length; idx++) {
      const targetFrame = expectedFrames[idx] ?? 0;
      const tick = computeFrameTick(targetFrame, fps);
      const { frame } = await buildExportCompositorFrame({
        sequence: seq,
        tick,
        width: 1280,
        height: 720,
        resolveSource: () => ({
          source: { kind: "solid", rgba: [1, 1, 1, 1] },
          width: 1280,
          height: 720,
        }),
      });
      expect(frame.layers).toHaveLength(1);

      const offset = measureAvSyncOffsetFrames({
        videoFlashFrame: targetFrame,
        audioClickSample: clickSamples[idx] ?? 0,
        fps,
        sampleRate,
      });
      expect(offset).toBeLessThanOrEqual(1);
    }
  });
});
