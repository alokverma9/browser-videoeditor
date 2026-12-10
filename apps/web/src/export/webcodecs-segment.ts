import type { SequenceView } from "@frameforge/schemas";
import type { AudioMixClip } from "../audio/mixer-core.js";
import type { FsWritableStream } from "../storage/opfs.js";
import { renderOfflineAudioBlocks } from "./offline-audio.js";
import type { FrameSourceResolver, OffscreenExportRenderer } from "./offline-video.js";
import { computeFrameDurationUs, computeFrameTimestampUs } from "./presets.js";
import { StreamingMp4Muxer } from "./streaming-mux.js";
import type { ExportPreset } from "./types.js";

export interface EncodeSegmentOptions {
  sequence: SequenceView;
  preset: ExportPreset;
  renderer: OffscreenExportRenderer;
  resolveVideoSource: FrameSourceResolver;
  audioClips: readonly AudioMixClip[];
  startFrame: number;
  endFrame: number;
  startSample: number;
  endSample: number;
  writable: FsWritableStream;
  videoConfig: VideoEncoderConfig;
  audioConfig: AudioEncoderConfig;
  signal?: AbortSignal;
}

/**
 * Encodes a GOP-aligned segment `[startFrame, endFrame)` and `[startSample, endSample)`
 * using WebCodecs `VideoEncoder` (H.264) + `AudioEncoder` (AAC) and streams directly
 * into `StreamingMp4Muxer` without holding whole-file buffers in memory.
 */
export async function encodeSegmentToMp4(options: EncodeSegmentOptions): Promise<number> {
  const {
    sequence,
    preset,
    renderer,
    resolveVideoSource,
    audioClips,
    startFrame,
    endFrame,
    startSample,
    endSample,
    writable,
    videoConfig,
    audioConfig,
    signal,
  } = options;

  const hasAudio = endSample > startSample;
  const muxer = new StreamingMp4Muxer({ writable, hasAudio });
  await muxer.start();

  const pendingMuxWrites: Promise<void>[] = [];
  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      pendingMuxWrites.push(
        muxer.addVideoPacket(
          {
            data,
            type: chunk.type === "key" ? "key" : "delta",
            timestampSeconds: chunk.timestamp / 1_000_000,
            durationSeconds: (chunk.duration ?? computeFrameDurationUs(preset.fps)) / 1_000_000,
          },
          meta?.decoderConfig,
        ),
      );
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });
  videoEncoder.configure(videoConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (hasAudio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        pendingMuxWrites.push(
          muxer.addAudioPacket(
            {
              data,
              type: chunk.type === "key" ? "key" : "delta",
              timestampSeconds: chunk.timestamp / 1_000_000,
              durationSeconds: (chunk.duration ?? 0) / 1_000_000,
            },
            meta?.decoderConfig,
          ),
        );
      },
      error: (err) => {
        encodeError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioConfig);
  }

  try {
    const frameDurationUs = computeFrameDurationUs(preset.fps);
    const keyInterval = Math.max(1, Math.round(preset.fps * preset.keyframeIntervalSec));

    for (let f = startFrame; f < endFrame; f++) {
      if (signal?.aborted) {
        throw new Error("Export aborted");
      }
      if (encodeError) throw encodeError;

      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 2));
      }

      const canvas = await renderer.renderFrameAtIndex({
        sequence,
        frameIndex: f,
        fps: preset.fps,
        resolveSource: resolveVideoSource,
      });
      const relativeFrame = f - startFrame;
      const timestampUs = computeFrameTimestampUs(relativeFrame, preset.fps);
      const vf = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      videoEncoder.encode(vf, { keyFrame: relativeFrame % keyInterval === 0 });
      vf.close();
    }

    if (audioEncoder && hasAudio) {
      for (const block of renderOfflineAudioBlocks({
        clips: audioClips,
        startSample,
        endSample,
        blockSize: 1024,
      })) {
        if (signal?.aborted) {
          throw new Error("Export aborted");
        }
        if (encodeError) throw encodeError;

        const planar = new Float32Array(block.sampleCount * 2);
        planar.set(block.left, 0);
        planar.set(block.right, block.sampleCount);

        const relSample = block.startSample - startSample;
        const timestampUs = Math.round((relSample * 1_000_000) / preset.sampleRate);
        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate: preset.sampleRate,
          numberOfFrames: block.sampleCount,
          numberOfChannels: 2,
          timestamp: timestampUs,
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();
      }
    }

    await videoEncoder.flush();
    if (audioEncoder) {
      await audioEncoder.flush();
    }
    if (encodeError) throw encodeError;

    await Promise.all(pendingMuxWrites);
    return await muxer.finalize();
  } finally {
    if (videoEncoder.state !== "closed") {
      videoEncoder.close();
    }
    if (audioEncoder && audioEncoder.state !== "closed") {
      audioEncoder.close();
    }
  }
}
