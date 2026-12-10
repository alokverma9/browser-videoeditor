export interface FrameParityResult {
  match: boolean;
  maxChannelDelta: number;
  meanChannelDelta: number;
  pixelCount: number;
}

/**
 * Compares two RGBA8 frame buffers (preview vs export) per `TESTING.md` §7.
 * Default tolerance is `<= 6` per channel (covers 8-bit sRGB / GPU rounding).
 */
export function compareRgbaFrames(
  previewRgba: Uint8ClampedArray | Uint8Array,
  exportRgba: Uint8ClampedArray | Uint8Array,
  maxAllowedDelta = 6,
): FrameParityResult {
  if (previewRgba.length !== exportRgba.length) {
    throw new RangeError(
      `Frame buffer size mismatch: ${previewRgba.length} vs ${exportRgba.length}`,
    );
  }
  const pixelCount = Math.floor(previewRgba.length / 4);
  if (pixelCount === 0) {
    return { match: true, maxChannelDelta: 0, meanChannelDelta: 0, pixelCount: 0 };
  }

  let maxDelta = 0;
  let totalDelta = 0;
  for (let i = 0; i < previewRgba.length; i++) {
    const d = Math.abs((previewRgba[i] ?? 0) - (exportRgba[i] ?? 0));
    if (d > maxDelta) maxDelta = d;
    totalDelta += d;
  }

  return {
    match: maxDelta <= maxAllowedDelta,
    maxChannelDelta: maxDelta,
    meanChannelDelta: totalDelta / previewRgba.length,
    pixelCount,
  };
}

/**
 * Measures A/V sync offset in frames between a video flash frame index
 * and the detected audio click sample index.
 */
export function measureAvSyncOffsetFrames(options: {
  videoFlashFrame: number;
  audioClickSample: number;
  fps: number;
  sampleRate: number;
}): number {
  const { videoFlashFrame, audioClickSample, fps, sampleRate } = options;
  const audioFrame = (audioClickSample / sampleRate) * fps;
  return Math.abs(videoFlashFrame - audioFrame);
}
