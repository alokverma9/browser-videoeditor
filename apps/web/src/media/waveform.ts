import type { MediaCacheStore } from "./cache-store.js";

export interface WaveformData {
  bucketsPerSecond: number;
  bucketCount: number;
  /** Interleaved [min, max, min, max, ...] quantized to [-127, 127]. */
  peaks: Int8Array;
}

const WAVEFORM_MAGIC = 0x57464d31; // "WFM1"

/**
 * Downsamples mono/interleaved float PCM in [-1, 1] into quantized Int8 min/max peak pairs.
 */
export function computeWaveformPeaks(
  pcm: Float32Array,
  sampleRate: number,
  bucketsPerSecond = 100,
): WaveformData {
  if (sampleRate <= 0 || bucketsPerSecond <= 0) {
    throw new RangeError("sampleRate and bucketsPerSecond must be positive");
  }
  if (pcm.length === 0) {
    return { bucketsPerSecond, bucketCount: 0, peaks: new Int8Array(0) };
  }

  const samplesPerBucket = Math.max(1, Math.floor(sampleRate / bucketsPerSecond));
  const bucketCount = Math.ceil(pcm.length / samplesPerBucket);
  const peaks = new Int8Array(bucketCount * 2);

  for (let b = 0; b < bucketCount; b++) {
    const start = b * samplesPerBucket;
    const end = Math.min(pcm.length, start + samplesPerBucket);
    let min = 1;
    let max = -1;
    for (let i = start; i < end; i++) {
      const s = pcm[i] ?? 0;
      if (s < min) min = s;
      if (s > max) max = s;
    }
    peaks[b * 2] = Math.max(-127, Math.min(127, Math.round(min * 127)));
    peaks[b * 2 + 1] = Math.max(-127, Math.min(127, Math.round(max * 127)));
  }

  return { bucketsPerSecond, bucketCount, peaks };
}

export function encodeWaveformBinary(data: WaveformData): Uint8Array {
  const buf = new ArrayBuffer(12 + data.peaks.byteLength);
  const view = new DataView(buf);
  view.setUint32(0, WAVEFORM_MAGIC, false);
  view.setUint32(4, data.bucketsPerSecond, false);
  view.setUint32(8, data.bucketCount, false);
  new Uint8Array(buf, 12).set(
    new Uint8Array(data.peaks.buffer, data.peaks.byteOffset, data.peaks.byteLength),
  );
  return new Uint8Array(buf);
}

export function decodeWaveformBinary(bytes: Uint8Array): WaveformData {
  if (bytes.byteLength < 12) {
    throw new Error("Invalid waveform binary: too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== WAVEFORM_MAGIC) {
    throw new Error("Invalid waveform binary: bad magic");
  }
  const bucketsPerSecond = view.getUint32(4, false);
  const bucketCount = view.getUint32(8, false);
  const expectedLen = 12 + bucketCount * 2;
  if (bytes.byteLength < expectedLen) {
    throw new Error("Invalid waveform binary: truncated peaks");
  }
  const peaks = new Int8Array(bucketCount * 2);
  peaks.set(new Int8Array(bytes.buffer, bytes.byteOffset + 12, bucketCount * 2));
  return { bucketsPerSecond, bucketCount, peaks };
}

export interface GenerateWaveformOptions {
  projectId: string;
  cacheKey: string;
  cache: MediaCacheStore;
  sampleRate: number;
  bucketsPerSecond?: number;
  /** Yields PCM chunks sequentially; checked for cancellation between chunks. */
  readPcmChunks: () => AsyncIterable<Float32Array>;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  totalSamplesHint?: number;
}

/**
 * Generates or loads a cached waveform strip, supporting cancellation via `AbortSignal`.
 */
export async function generateWaveform(options: GenerateWaveformOptions): Promise<WaveformData> {
  const {
    projectId,
    cacheKey,
    cache,
    sampleRate,
    bucketsPerSecond = 100,
    readPcmChunks,
    signal,
    onProgress,
    totalSamplesHint,
  } = options;

  const cached = await cache.getBytes(projectId, "waveforms", `${cacheKey}.wfm`);
  if (cached) {
    onProgress?.(1);
    return decodeWaveformBinary(cached);
  }

  const chunkPeaks: Int8Array[] = [];
  let totalBuckets = 0;
  let processedSamples = 0;

  for await (const chunk of readPcmChunks()) {
    if (signal?.aborted) {
      throw new DOMException("Waveform generation canceled", "AbortError");
    }
    const part = computeWaveformPeaks(chunk, sampleRate, bucketsPerSecond);
    chunkPeaks.push(part.peaks);
    totalBuckets += part.bucketCount;
    processedSamples += chunk.length;
    if (totalSamplesHint && totalSamplesHint > 0) {
      onProgress?.(Math.min(0.99, processedSamples / totalSamplesHint));
    }
  }

  const merged = new Int8Array(totalBuckets * 2);
  let offset = 0;
  for (const p of chunkPeaks) {
    merged.set(p, offset);
    offset += p.length;
  }

  const result: WaveformData = { bucketsPerSecond, bucketCount: totalBuckets, peaks: merged };
  await cache.putBytes(projectId, "waveforms", `${cacheKey}.wfm`, encodeWaveformBinary(result));
  onProgress?.(1);
  return result;
}
