import type { SampleEntry } from "./demux.js";

/**
 * Fixed high-resolution tick rate in ticks per second (705,600,000 Hz, "flicks").
 * Must match `ff_timeline::time::TICKS_PER_SECOND` in Rust.
 */
export const TICKS_PER_SECOND = 705_600_000;
const TICKS_PER_SECOND_BIG = 705_600_000n;

export interface NormalizedSample {
  /** Original decode-order index in the demuxed sample table. */
  decodeIndex: number;
  sequenceNumber: number;
  /** Normalized presentation timestamp in integer ticks (>= 0). */
  ptsTicks: number;
  /** Duration in integer ticks (>= 0). */
  durationTicks: number;
  isKeyframe: boolean;
  byteLength: number;
}

export interface NormalizedTimeline {
  /** Minimum raw PTS in ticks subtracted to normalize start to 0. */
  ptsOffsetTicks: number;
  /** Total normalized duration in ticks. */
  durationTicks: number;
  /** Samples in decode order (for feeding WebCodecs decoders). */
  decodeOrder: NormalizedSample[];
  /** Indices into `decodeOrder` sorted by `ptsTicks` ascending (for seeking/presentation). */
  presentationOrder: number[];
}

/**
 * Converts a source PTS integer in `num / den` seconds per unit to integer ticks,
 * matching `ff_timeline::time::source_pts_to_ticks` (truncating toward zero).
 */
export function sourcePtsToTicks(pts: bigint, num: bigint, den: bigint): bigint {
  if (den <= 0n || num <= 0n) {
    throw new RangeError("source timebase must be strictly positive");
  }
  return (pts * num * TICKS_PER_SECOND_BIG) / den;
}

/**
 * Converts WebCodecs microseconds to integer ticks using exact BigInt arithmetic.
 */
export function microsecondsToTicks(us: number): number {
  if (!Number.isFinite(us)) {
    throw new RangeError("microseconds must be finite");
  }
  const roundedUs = BigInt(Math.round(us));
  const ticks = (roundedUs * TICKS_PER_SECOND_BIG) / 1_000_000n;
  return Number(ticks);
}

/**
 * Converts seconds (floating-point container timestamp) to integer ticks.
 * Only used at the demuxer boundary; all downstream timeline math uses integer ticks.
 */
export function secondsToTicks(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    throw new RangeError("seconds must be finite");
  }
  return Math.round(seconds * TICKS_PER_SECOND);
}

/**
 * Converts integer ticks to seconds for WebCodecs / Web Audio scheduling.
 */
export function ticksToSeconds(ticks: number): number {
  return ticks / TICKS_PER_SECOND;
}

/**
 * Converts integer ticks to WebCodecs microseconds.
 */
export function ticksToMicroseconds(ticks: number): number {
  return Math.round((ticks * 1_000_000) / TICKS_PER_SECOND);
}

/**
 * Normalizes a demuxed sample table into integer ticks, handling:
 * - B-frames (decode order != presentation order)
 * - VFR (per-sample durations preserved; zero durations inferred from next PTS)
 * - Non-zero starting PTS / edit-list offsets (shifted so presentation starts at 0 ticks)
 */
export function normalizeSampleTable(samples: readonly SampleEntry[]): NormalizedTimeline {
  if (samples.length === 0) {
    return {
      ptsOffsetTicks: 0,
      durationTicks: 0,
      decodeOrder: [],
      presentationOrder: [],
    };
  }

  let minRawPts = Number.POSITIVE_INFINITY;
  const rawPts = new Array<number>(samples.length);
  const rawDur = new Array<number>(samples.length);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!s) continue;
    const pts = secondsToTicks(s.ptsSeconds);
    rawPts[i] = pts;
    rawDur[i] = Math.max(0, secondsToTicks(s.durationSeconds));
    if (pts < minRawPts) {
      minRawPts = pts;
    }
  }

  const ptsOffsetTicks = Number.isFinite(minRawPts) ? minRawPts : 0;

  const decodeOrder: NormalizedSample[] = samples.map((s, i) => ({
    decodeIndex: i,
    sequenceNumber: s.sequenceNumber,
    ptsTicks: (rawPts[i] ?? 0) - ptsOffsetTicks,
    durationTicks: rawDur[i] ?? 0,
    isKeyframe: s.isKeyframe,
    byteLength: s.byteLength,
  }));

  const presentationOrder = decodeOrder.map((_, i) => i);
  presentationOrder.sort((a, b) => {
    const sa = decodeOrder[a];
    const sb = decodeOrder[b];
    if (!sa || !sb) return 0;
    if (sa.ptsTicks !== sb.ptsTicks) return sa.ptsTicks - sb.ptsTicks;
    return sa.decodeIndex - sb.decodeIndex;
  });

  // Backfill any zero-duration samples using delta to next presentation sample.
  for (let p = 0; p < presentationOrder.length - 1; p++) {
    const currIdx = presentationOrder[p];
    const nextIdx = presentationOrder[p + 1];
    if (currIdx === undefined || nextIdx === undefined) continue;
    const curr = decodeOrder[currIdx];
    const next = decodeOrder[nextIdx];
    if (curr && next && curr.durationTicks === 0 && next.ptsTicks > curr.ptsTicks) {
      curr.durationTicks = next.ptsTicks - curr.ptsTicks;
    }
  }

  const lastPresIdx = presentationOrder[presentationOrder.length - 1];
  const lastSample = lastPresIdx !== undefined ? decodeOrder[lastPresIdx] : undefined;
  const durationTicks = lastSample ? lastSample.ptsTicks + lastSample.durationTicks : 0;

  return {
    ptsOffsetTicks,
    durationTicks,
    decodeOrder,
    presentationOrder,
  };
}

/**
 * Finds the latest keyframe whose `ptsTicks <= targetTicks` (in presentation order)
 * and returns its `decodeIndex`, or `0` if none is found.
 */
export function findKeyframeDecodeIndex(timeline: NormalizedTimeline, targetTicks: number): number {
  let bestDecodeIdx = 0;
  let bestPts = -1;

  for (const idx of timeline.presentationOrder) {
    const sample = timeline.decodeOrder[idx];
    if (!sample) continue;
    if (sample.ptsTicks > targetTicks) break;
    if (sample.isKeyframe && sample.ptsTicks >= bestPts) {
      bestPts = sample.ptsTicks;
      bestDecodeIdx = sample.decodeIndex;
    }
  }

  return bestDecodeIdx;
}
