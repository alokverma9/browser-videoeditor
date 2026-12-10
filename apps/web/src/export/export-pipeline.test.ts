import type { SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../audio/mixer-core.js";
import {
  createExportJob,
  ExportStateError,
  MemoryExportJobStore,
  OpfsExportJobStore,
  transitionExportJob,
} from "./job-state.js";
import {
  collectSequenceAudioMixClips,
  renderOfflineAudioBlocks,
  ticksToSamples,
} from "./offline-audio.js";
import { buildExportCompositorFrame } from "./offline-video.js";
import {
  computeExportFrameCount,
  computeFrameDurationUs,
  computeFrameTick,
  computeFrameTimestampUs,
  getExportPreset,
} from "./presets.js";

function makeTestSequence(): SequenceView {
  return {
    id: "seq-1",
    name: "Main",
    width: 1920,
    height: 1080,
    timebase: { num: 30, den: 1 },
    duration: TICKS_PER_SECOND * 2,
    tracks: [
      {
        id: "track-v1",
        kind: "video",
        name: "V1",
        duration: TICKS_PER_SECOND * 2,
        flags: { muted: false, solo: false, hidden: false, locked: false },
        transitions: [],
        items: [
          {
            id: "clip-1",
            start: 0,
            duration: TICKS_PER_SECOND * 2,
            item: {
              type: "clip",
              id: "clip-1",
              asset_id: "asset-1",
              source_range: { start: 0, end: TICKS_PER_SECOND * 2 },
              duration: TICKS_PER_SECOND * 2,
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
      {
        id: "track-c1",
        kind: "caption",
        name: "Captions",
        duration: TICKS_PER_SECOND,
        flags: { muted: false, solo: false, hidden: false, locked: false },
        transitions: [],
        items: [
          {
            id: "cap-1",
            start: 0,
            duration: TICKS_PER_SECOND,
            item: {
              type: "caption",
              id: "cap-1",
              caption_id: "c1",
              duration: TICKS_PER_SECOND,
              text: "Hello export",
              style_ref: "default",
            },
          },
        ],
      },
    ],
  };
}

describe("P7-T01 export job state machine & persistence", () => {
  it("transitions through queued -> running -> paused -> running -> done", () => {
    let job = createExportJob({
      jobId: "job-1",
      projectId: "proj-1",
      sequenceId: "seq-1",
      presetId: "1080p",
      outputFileName: "export.mp4",
      totalFrames: 60,
      totalSamples: 96_000,
      nowMs: 1000,
    });
    expect(job.status).toBe("queued");

    job = transitionExportJob(job, { type: "START" }, 1100);
    expect(job.status).toBe("running");

    job = transitionExportJob(
      job,
      {
        type: "CHECKPOINT",
        checkpoint: {
          segmentIndex: 0,
          startFrame: 0,
          endFrame: 30,
          startSample: 0,
          endSample: 48_000,
          bytesWritten: 1024,
        },
      },
      1200,
    );
    expect(job.completedFrames).toBe(30);
    expect(job.nextSegmentIndex).toBe(1);

    job = transitionExportJob(job, { type: "PAUSE" }, 1300);
    expect(job.status).toBe("paused");

    job = transitionExportJob(job, { type: "RESUME" }, 1400);
    expect(job.status).toBe("running");

    job = transitionExportJob(job, { type: "COMPLETE" }, 1500);
    expect(job.status).toBe("done");
    expect(job.completedFrames).toBe(60);
    expect(job.completedSamples).toBe(96_000);
  });

  it("rejects invalid transitions and out-of-order checkpoints", () => {
    const job = createExportJob({
      jobId: "job-2",
      projectId: "proj-1",
      sequenceId: "seq-1",
      presetId: "720p",
      outputFileName: "out.mp4",
      totalFrames: 30,
      totalSamples: 48_000,
    });
    expect(() => transitionExportJob(job, { type: "COMPLETE" })).toThrow(ExportStateError);

    const running = transitionExportJob(job, { type: "START" });
    expect(() =>
      transitionExportJob(running, {
        type: "CHECKPOINT",
        checkpoint: {
          segmentIndex: 2,
          startFrame: 0,
          endFrame: 30,
          startSample: 0,
          endSample: 48_000,
          bytesWritten: 512,
        },
      }),
    ).toThrow(ExportStateError);
  });

  it("persists and lists resumable jobs in MemoryExportJobStore and OpfsExportJobStore", async () => {
    const mem = new MemoryExportJobStore();
    const job = transitionExportJob(
      createExportJob({
        jobId: "job-3",
        projectId: "proj-1",
        sequenceId: "seq-1",
        presetId: "9:16",
        outputFileName: "vertical.mp4",
        totalFrames: 60,
        totalSamples: 96_000,
      }),
      { type: "START" },
    );
    const failed = transitionExportJob(job, {
      type: "FAIL",
      errorCode: "E_EXPORT_FAILED",
      errorMessage: "Encoder reset",
    });
    await mem.save(failed);

    const loaded = await mem.load("proj-1", "job-3");
    expect(loaded?.status).toBe("failed");
    expect(loaded?.errorCode).toBe("E_EXPORT_FAILED");

    const resumable = await mem.listResumable("proj-1");
    expect(resumable).toHaveLength(1);
    expect(resumable[0]?.jobId).toBe("job-3");

    // Also verify OpfsExportJobStore with a missing root returns empty cleanly
    const emptyOpfs = new OpfsExportJobStore(async () => {
      throw new Error("no opfs");
    });
    expect(await emptyOpfs.listResumable("proj-1")).toEqual([]);
  });
});

describe("P7-T02 deterministic frame timing & compositor frame building", () => {
  it("computes exact preset dimensions and deterministic frame ticks/timestamps", () => {
    expect(getExportPreset("1080p")).toMatchObject({ width: 1920, height: 1080, fps: 30 });
    expect(getExportPreset("720p")).toMatchObject({ width: 1280, height: 720, fps: 30 });
    expect(getExportPreset("9:16")).toMatchObject({ width: 1080, height: 1920, fps: 30 });

    expect(computeExportFrameCount(TICKS_PER_SECOND * 2, 30)).toBe(60);
    expect(computeFrameTick(0, 30)).toBe(0);
    expect(computeFrameTick(30, 30)).toBe(TICKS_PER_SECOND);
    expect(computeFrameTimestampUs(15, 30)).toBe(500_000);
    expect(computeFrameDurationUs(30)).toBe(33_333);
  });

  it("builds CompositorFrame with video and caption layers matching preview evaluation", async () => {
    const seq = makeTestSequence();
    let disposed = false;

    const { frame, disposers } = await buildExportCompositorFrame({
      sequence: seq,
      tick: 0,
      width: 1920,
      height: 1080,
      resolveSource: () => ({
        source: { kind: "solid", rgba: [1, 0, 0, 1] },
        width: 1920,
        height: 1080,
        dispose: () => {
          disposed = true;
        },
      }),
      renderCaption: () => ({ kind: "solid", rgba: [1, 1, 1, 1] }),
    });

    expect(frame.layers).toHaveLength(2);
    expect(frame.layers[0]?.kind).toBe("video");
    expect(frame.layers[1]?.kind).toBe("caption");
    for (const d of disposers) d();
    expect(disposed).toBe(true);
  });
});

describe("P7-T03 sample-accurate offline audio mix", () => {
  it("mixes sequence audio clips sample-accurately across block boundaries", async () => {
    const seq = makeTestSequence();
    const sampleRate = 48_000;
    const pcm = new Float32Array(sampleRate * 2).fill(0.5);

    const clips = await collectSequenceAudioMixClips({
      sequence: seq,
      sampleRate,
      resolveAudio: () => ({
        sampleRate,
        channels: [pcm, pcm],
      }),
    });
    expect(clips).toHaveLength(1);
    expect(clips[0]?.startSample).toBe(0);
    expect(clips[0]?.durationSamples).toBe(ticksToSamples(TICKS_PER_SECOND * 2, sampleRate));

    const blocks = Array.from(
      renderOfflineAudioBlocks({
        clips,
        startSample: 0,
        endSample: 2048,
        blockSize: 1024,
      }),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.sampleCount).toBe(1024);
    expect(blocks[0]?.left[0]).toBeCloseTo(0.5, 5);
    expect(blocks[1]?.startSample).toBe(1024);
    expect(blocks[1]?.right[1023]).toBeCloseTo(0.5, 5);
  });
});
