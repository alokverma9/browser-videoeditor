import { describe, expect, it, vi } from "vitest";
import type { FsWritableStream } from "../storage/opfs.js";
import { probeExportEncodeSupport } from "./encode-probe.js";
import { planExportSegments, runResumableExport } from "./export-runner.js";
import { MemoryExportJobStore } from "./job-state.js";
import { getExportPreset } from "./presets.js";
import { StreamingMp4Muxer } from "./streaming-mux.js";

function createMemoryWritable(): {
  writable: FsWritableStream;
  getBytes: () => Uint8Array;
  closed: () => boolean;
} {
  let buf = new Uint8Array(0);
  let isClosed = false;

  const writeAt = (pos: number, data: Uint8Array) => {
    const needed = pos + data.byteLength;
    if (needed > buf.byteLength) {
      const next = new Uint8Array(needed);
      next.set(buf);
      buf = next;
    }
    buf.set(data, pos);
  };

  return {
    writable: {
      async write(input: unknown) {
        if (
          typeof input === "object" &&
          input !== null &&
          "type" in input &&
          "position" in input &&
          "data" in input
        ) {
          const rec = input as { position: number; data: Uint8Array };
          writeAt(rec.position, rec.data);
          return;
        }
        if (input instanceof Uint8Array) {
          writeAt(buf.byteLength, input);
        }
      },
      async close() {
        isClosed = true;
      },
    },
    getBytes: () => buf,
    closed: () => isClosed,
  };
}

describe("P7-T04 encode config probe", () => {
  it("reports unavailable cleanly when WebCodecs globals are absent", async () => {
    const support = await probeExportEncodeSupport(getExportPreset("1080p"));
    expect(support.videoSupported).toBe(false);
    expect(support.audioSupported).toBe(false);
    expect(support.reason).toContain("WebCodecs");
  });

  it("probes VideoEncoder and AudioEncoder when mocked globals exist", async () => {
    const origVE = globalThis.VideoEncoder;
    const origAE = globalThis.AudioEncoder;
    try {
      globalThis.VideoEncoder = {
        isConfigSupported: vi.fn(async (cfg: VideoEncoderConfig) => ({
          supported: true,
          config: cfg,
        })),
      } as unknown as typeof VideoEncoder;
      globalThis.AudioEncoder = {
        isConfigSupported: vi.fn(async (cfg: AudioEncoderConfig) => ({
          supported: true,
          config: cfg,
        })),
      } as unknown as typeof AudioEncoder;

      const support = await probeExportEncodeSupport(getExportPreset("9:16"));
      expect(support.videoSupported).toBe(true);
      expect(support.audioSupported).toBe(true);
      expect(support.videoConfig?.width).toBe(1080);
      expect(support.videoConfig?.height).toBe(1920);
      expect(support.audioConfig?.sampleRate).toBe(48_000);
    } finally {
      globalThis.VideoEncoder = origVE;
      globalThis.AudioEncoder = origAE;
    }
  });
});

describe("P7-T05 streaming MP4 muxer", () => {
  it("streams fragmented MP4 chunks to FsWritableStream without whole-file RAM buffers", async () => {
    const mem = createMemoryWritable();
    const muxer = new StreamingMp4Muxer({
      writable: mem.writable,
      hasAudio: true,
    });
    await muxer.start();
    await muxer.addVideoPacket(
      {
        data: new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0x88]),
        type: "key",
        timestampSeconds: 0,
        durationSeconds: 1 / 30,
      },
      {
        codec: "avc1.4d4028",
        codedWidth: 1280,
        codedHeight: 720,
        description: new Uint8Array([
          1, 0x4d, 0x40, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x4d, 0x40, 0x28, 0x01, 0x00, 0x02,
          0x68, 0xee,
        ]),
      },
    );
    await muxer.addAudioPacket(
      {
        data: new Uint8Array([0x21, 0x10, 0x04, 0x60]),
        type: "key",
        timestampSeconds: 0,
        durationSeconds: 1024 / 48_000,
      },
      {
        codec: "mp4a.40.2",
        sampleRate: 48_000,
        numberOfChannels: 2,
        description: new Uint8Array([0x11, 0x90]),
      },
    );

    const bytesWritten = await muxer.finalize();
    const out = mem.getBytes();
    expect(mem.closed()).toBe(true);
    expect(bytesWritten).toBeGreaterThan(100);
    expect(out.byteLength).toBe(bytesWritten);
    // Verify MP4 ftyp box header
    const ftyp = new TextDecoder().decode(out.slice(4, 8));
    expect(ftyp).toBe("ftyp");
  });
});

describe("P7-T06 segment checkpoints, resume after reload, and cancel", () => {
  it("resumes from the next uncompleted segment after simulated reload failure", async () => {
    const store = new MemoryExportJobStore();
    const preset = getExportPreset("720p"); // 30fps, 2s keyframe -> 60 frames/segment
    const segments = planExportSegments({
      totalFrames: 150,
      totalSamples: 240_000,
      preset,
    });
    expect(segments).toHaveLength(3);

    const processedInRun1: number[] = [];
    await expect(
      runResumableExport({
        jobStore: store,
        projectId: "proj-1",
        sequenceId: "seq-1",
        preset,
        outputFileName: "video.mp4",
        totalFrames: 150,
        totalSamples: 240_000,
        processSegment: async (seg) => {
          processedInRun1.push(seg.segmentIndex);
          if (seg.segmentIndex === 1) {
            throw new Error("Simulated tab reload / crash");
          }
          return {
            segmentIndex: seg.segmentIndex,
            startFrame: seg.startFrame,
            endFrame: seg.endFrame,
            startSample: seg.startSample,
            endSample: seg.endSample,
            bytesWritten: 2048,
            opfsSegmentFile: `seg-${seg.segmentIndex}.mp4`,
          };
        },
      }),
    ).rejects.toThrow("Simulated tab reload");

    expect(processedInRun1).toEqual([0, 1]);

    // Simulate reload: discover resumable job from store
    const resumable = await store.listResumable("proj-1");
    expect(resumable).toHaveLength(1);
    const savedJob = resumable[0];
    expect(savedJob?.nextSegmentIndex).toBe(1);
    expect(savedJob?.completedFrames).toBe(60);

    const processedInRun2: number[] = [];
    const finalJob = await runResumableExport({
      jobStore: store,
      projectId: "proj-1",
      sequenceId: "seq-1",
      preset,
      outputFileName: "video.mp4",
      totalFrames: 150,
      totalSamples: 240_000,
      resumeJob: savedJob,
      processSegment: async (seg) => {
        processedInRun2.push(seg.segmentIndex);
        return {
          segmentIndex: seg.segmentIndex,
          startFrame: seg.startFrame,
          endFrame: seg.endFrame,
          startSample: seg.startSample,
          endSample: seg.endSample,
          bytesWritten: 2048,
          opfsSegmentFile: `seg-${seg.segmentIndex}.mp4`,
        };
      },
    });

    // Only segments 1 and 2 are processed on resume!
    expect(processedInRun2).toEqual([1, 2]);
    expect(finalJob.status).toBe("done");
    expect(finalJob.completedFrames).toBe(150);
    expect(finalJob.segments).toHaveLength(3);
  });

  it("cancels cleanly via AbortSignal and marks job canceled", async () => {
    const store = new MemoryExportJobStore();
    const preset = getExportPreset("720p");
    const controller = new AbortController();

    const result = await runResumableExport({
      jobStore: store,
      projectId: "proj-1",
      sequenceId: "seq-1",
      preset,
      outputFileName: "canceled.mp4",
      totalFrames: 120,
      totalSamples: 192_000,
      signal: controller.signal,
      processSegment: async (seg) => {
        controller.abort();
        return {
          segmentIndex: seg.segmentIndex,
          startFrame: seg.startFrame,
          endFrame: seg.endFrame,
          startSample: seg.startSample,
          endSample: seg.endSample,
          bytesWritten: 1024,
        };
      },
    });

    expect(result.status).toBe("canceled");
    expect(result.completedFrames).toBe(60);
  });
});
