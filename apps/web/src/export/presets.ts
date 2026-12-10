import { TICKS_PER_SECOND } from "../audio/mixer-core.js";
import type { ExportPreset, ExportPresetId } from "./types.js";

export const EXPORT_PRESETS: Record<ExportPresetId, ExportPreset> = {
  "1080p": {
    id: "1080p",
    label: "1080p HD (16:9)",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitrateBps: 8_000_000,
    audioBitrateBps: 192_000,
    sampleRate: 48_000,
    keyframeIntervalSec: 2,
  },
  "720p": {
    id: "720p",
    label: "720p HD (16:9)",
    width: 1280,
    height: 720,
    fps: 30,
    videoBitrateBps: 4_000_000,
    audioBitrateBps: 160_000,
    sampleRate: 48_000,
    keyframeIntervalSec: 2,
  },
  "9:16": {
    id: "9:16",
    label: "Vertical 1080×1920 (9:16)",
    width: 1080,
    height: 1920,
    fps: 30,
    videoBitrateBps: 8_000_000,
    audioBitrateBps: 192_000,
    sampleRate: 48_000,
    keyframeIntervalSec: 2,
  },
};

export function getExportPreset(id: ExportPresetId): ExportPreset {
  return EXPORT_PRESETS[id];
}

/**
 * Computes total export frame count for a sequence duration in integer ticks.
 */
export function computeExportFrameCount(durationTicks: number, fps: number): number {
  if (durationTicks <= 0 || fps <= 0) return 0;
  return Math.max(1, Math.ceil((durationTicks * fps) / TICKS_PER_SECOND));
}

/**
 * Computes the deterministic timeline tick for `frameIndex` at `fps`.
 */
export function computeFrameTick(frameIndex: number, fps: number): number {
  if (frameIndex <= 0 || fps <= 0) return 0;
  return Math.round((frameIndex * TICKS_PER_SECOND) / fps);
}

/**
 * Computes deterministic presentation timestamp in microseconds for WebCodecs `VideoFrame`.
 */
export function computeFrameTimestampUs(frameIndex: number, fps: number): number {
  if (frameIndex <= 0 || fps <= 0) return 0;
  return Math.round((frameIndex * 1_000_000) / fps);
}

/**
 * Computes deterministic frame duration in microseconds for WebCodecs `VideoFrame`.
 */
export function computeFrameDurationUs(fps: number): number {
  if (fps <= 0) return 0;
  return Math.round(1_000_000 / fps);
}
