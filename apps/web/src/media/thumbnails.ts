import type { MediaCacheStore } from "./cache-store.js";

export interface ThumbnailFrame {
  timestampSeconds: number;
  /** Encoded image bytes (e.g. WebP/JPEG). */
  imageBytes: Uint8Array;
}

export interface ThumbnailStrip {
  width: number;
  height: number;
  frames: ThumbnailFrame[];
}

export const DEFAULT_THUMB_WIDTH = 160;
export const DEFAULT_THUMB_HEIGHT = 90;
export const DEFAULT_THUMB_INTERVAL_SECONDS = 1.0;
export const DEFAULT_MAX_THUMBS = 120;

/**
 * Computes evenly spaced thumbnail timestamps for a clip duration.
 */
export function computeThumbnailTimestamps(
  durationSeconds: number,
  intervalSeconds = DEFAULT_THUMB_INTERVAL_SECONDS,
  maxThumbnails = DEFAULT_MAX_THUMBS,
): number[] {
  if (durationSeconds <= 0 || intervalSeconds <= 0 || maxThumbnails <= 0) {
    return [];
  }
  const rawCount = Math.max(1, Math.ceil(durationSeconds / intervalSeconds));
  const count = Math.min(maxThumbnails, rawCount);
  const step = durationSeconds / count;
  const timestamps: number[] = [];
  for (let i = 0; i < count; i++) {
    timestamps.push(Number((i * step).toFixed(4)));
  }
  return timestamps;
}

function encodeThumbnailStrip(strip: ThumbnailStrip): Uint8Array {
  const headerJson = JSON.stringify({
    width: strip.width,
    height: strip.height,
    entries: strip.frames.map((f) => ({
      timestampSeconds: f.timestampSeconds,
      byteLength: f.imageBytes.byteLength,
    })),
  });
  const headerBytes = new TextEncoder().encode(headerJson);
  const payloadBytes = strip.frames.reduce((acc, f) => acc + f.imageBytes.byteLength, 0);
  const out = new Uint8Array(4 + headerBytes.byteLength + payloadBytes);
  const view = new DataView(out.buffer);
  view.setUint32(0, headerBytes.byteLength, false);
  out.set(headerBytes, 4);
  let offset = 4 + headerBytes.byteLength;
  for (const frame of strip.frames) {
    out.set(frame.imageBytes, offset);
    offset += frame.imageBytes.byteLength;
  }
  return out;
}

function decodeThumbnailStrip(bytes: Uint8Array): ThumbnailStrip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(0, false);
  const headerJson = new TextDecoder().decode(bytes.subarray(4, 4 + headerLen));
  const parsed = JSON.parse(headerJson) as {
    width: number;
    height: number;
    entries: Array<{ timestampSeconds: number; byteLength: number }>;
  };
  let offset = 4 + headerLen;
  const frames: ThumbnailFrame[] = parsed.entries.map((entry) => {
    const slice = bytes.slice(offset, offset + entry.byteLength);
    offset += entry.byteLength;
    return { timestampSeconds: entry.timestampSeconds, imageBytes: slice };
  });
  return { width: parsed.width, height: parsed.height, frames };
}

export interface GenerateThumbnailsOptions {
  projectId: string;
  cacheKey: string;
  cache: MediaCacheStore;
  durationSeconds: number;
  width?: number;
  height?: number;
  intervalSeconds?: number;
  maxThumbnails?: number;
  renderFrame: (timestampSeconds: number, width: number, height: number) => Promise<Uint8Array>;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/**
 * Generates or loads a cached thumbnail strip, supporting cancellation via `AbortSignal`.
 */
export async function generateThumbnailStrip(
  options: GenerateThumbnailsOptions,
): Promise<ThumbnailStrip> {
  const {
    projectId,
    cacheKey,
    cache,
    durationSeconds,
    width = DEFAULT_THUMB_WIDTH,
    height = DEFAULT_THUMB_HEIGHT,
    intervalSeconds = DEFAULT_THUMB_INTERVAL_SECONDS,
    maxThumbnails = DEFAULT_MAX_THUMBS,
    renderFrame,
    signal,
    onProgress,
  } = options;

  const cached = await cache.getBytes(projectId, "thumbnails", `${cacheKey}.thumbs`);
  if (cached) {
    onProgress?.(1);
    return decodeThumbnailStrip(cached);
  }

  const timestamps = computeThumbnailTimestamps(durationSeconds, intervalSeconds, maxThumbnails);
  const frames: ThumbnailFrame[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    if (signal?.aborted) {
      throw new DOMException("Thumbnail generation canceled", "AbortError");
    }
    const ts = timestamps[i];
    if (ts === undefined) continue;
    const imageBytes = await renderFrame(ts, width, height);
    frames.push({ timestampSeconds: ts, imageBytes });
    onProgress?.((i + 1) / timestamps.length);
  }

  const strip: ThumbnailStrip = { width, height, frames };
  await cache.putBytes(projectId, "thumbnails", `${cacheKey}.thumbs`, encodeThumbnailStrip(strip));
  return strip;
}
