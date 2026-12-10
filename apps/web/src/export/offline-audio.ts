import type { SequenceView } from "@frameforge/schemas";
import { type AudioMixClip, mixAudioBlock, TICKS_PER_SECOND } from "../audio/mixer-core.js";
import { milliDbToLinear } from "../gpu/timeline-eval.js";

export interface DecodedAssetAudio {
  sampleRate: number;
  channels: readonly Float32Array[];
}

export type AudioSourceResolver = (
  assetId: string,
  sourceStartTick: number,
  durationTicks: number,
  sampleRate: number,
) => Promise<DecodedAssetAudio | null> | DecodedAssetAudio | null;

export interface OfflineAudioBlock {
  startSample: number;
  sampleCount: number;
  left: Float32Array;
  right: Float32Array;
}

/**
 * Converts integer timeline ticks to integer audio samples at `sampleRate`.
 */
export function ticksToSamples(ticks: number, sampleRate: number): number {
  if (ticks <= 0 || sampleRate <= 0) return 0;
  return Math.round((ticks * sampleRate) / TICKS_PER_SECOND);
}

/**
 * Builds sample-accurate `AudioMixClip`s from a `SequenceView`,
 * respecting solo/mute flags, milli-dB gain, fade-in/fade-out, and crossfades.
 */
export async function collectSequenceAudioMixClips(options: {
  sequence: SequenceView;
  sampleRate: number;
  resolveAudio: AudioSourceResolver;
}): Promise<AudioMixClip[]> {
  const { sequence, sampleRate, resolveAudio } = options;
  const hasSolo = sequence.tracks.some((t) => t.kind === "audio" && t.flags.solo);
  const clips: AudioMixClip[] = [];

  for (const track of sequence.tracks) {
    if (track.kind !== "audio" && track.kind !== "video") continue;
    if (track.flags.muted) continue;
    if (track.kind === "audio" && hasSolo && !track.flags.solo) continue;

    for (const entry of track.items) {
      if (entry.item.type !== "clip" || entry.duration <= 0) continue;
      const decoded = await resolveAudio(
        entry.item.asset_id,
        entry.item.source_range.start,
        entry.duration,
        sampleRate,
      );
      if (!decoded || decoded.channels.length === 0) continue;

      const startSample = ticksToSamples(entry.start, sampleRate);
      const durationSamples = Math.max(1, ticksToSamples(entry.duration, sampleRate));
      let fadeInSamples = ticksToSamples(entry.item.props.fade_in, sampleRate);
      let fadeOutSamples = ticksToSamples(entry.item.props.fade_out, sampleRate);

      for (const tr of track.transitions) {
        if (tr.duration <= 0) continue;
        const trSamples = ticksToSamples(tr.duration, sampleRate);
        if (tr.left_item_id === entry.id) {
          fadeOutSamples = Math.max(fadeOutSamples, trSamples);
        }
        if (tr.right_item_id === entry.id) {
          fadeInSamples = Math.max(fadeInSamples, trSamples);
        }
      }

      clips.push({
        id: entry.id,
        startSample,
        durationSamples,
        linearGain: milliDbToLinear(entry.item.props.gain),
        fadeInSamples,
        fadeOutSamples,
        channels: decoded.channels,
      });
    }
  }

  return clips;
}

/**
 * Renders deterministic, sample-accurate stereo PCM blocks for `[startSample, endSample)`.
 * Shared DSP core (`mixAudioBlock`) ensures parity with live AudioWorklet playback.
 */
export function* renderOfflineAudioBlocks(options: {
  clips: readonly AudioMixClip[];
  startSample: number;
  endSample: number;
  blockSize?: number;
}): Generator<OfflineAudioBlock> {
  const { clips, startSample, endSample } = options;
  const blockSize = Math.max(64, options.blockSize ?? 1024);

  for (let cursor = startSample; cursor < endSample; cursor += blockSize) {
    const count = Math.min(blockSize, endSample - cursor);
    const left = new Float32Array(count);
    const right = new Float32Array(count);
    mixAudioBlock(clips, cursor, count, left, right);
    yield {
      startSample: cursor,
      sampleCount: count,
      left,
      right,
    };
  }
}
