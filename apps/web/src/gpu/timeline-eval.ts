import type { ClipProps, SequenceView, TrackView } from "@frameforge/schemas";

const PPM_ONE = 1_000_000;

export interface EvaluatedVideoClip {
  trackId: string;
  itemId: string;
  assetId: string;
  /** Source tick to decode/sample at this timeline tick. */
  sourceTick: number;
  /** Effective opacity in ppm (0..1_000_000), including fade_in/fade_out and crossfade. */
  effectiveOpacityPpm: number;
  props: ClipProps;
}

export interface EvaluatedAudioClip {
  trackId: string;
  itemId: string;
  assetId: string;
  /** Source tick corresponding to `tick`. */
  sourceTick: number;
  /** Clip start on timeline in ticks. */
  timelineStart: number;
  /** Clip duration on timeline in ticks. */
  timelineDuration: number;
  /** Linear gain multiplier (0..4) computed from milli-dB, fades, and crossfades. */
  linearGain: number;
  props: ClipProps;
}

export interface EvaluatedCaption {
  trackId: string;
  itemId: string;
  captionId: string;
  text: string;
  styleRef: string;
}

export interface EvaluatedFrame {
  tick: number;
  videoLayers: EvaluatedVideoClip[];
  audioClips: EvaluatedAudioClip[];
  captions: EvaluatedCaption[];
}

function clampPpm(v: number): number {
  if (v <= 0) return 0;
  if (v >= PPM_ONE) return PPM_ONE;
  return Math.round(v);
}

/**
 * Computes fade multiplier in ppm (0..1_000_000) for a position `offset` inside a clip of `duration`.
 */
export function computeFadePpm(
  offset: number,
  duration: number,
  fadeIn: number,
  fadeOut: number,
): number {
  if (duration <= 0) return 0;
  let factor = 1;
  if (fadeIn > 0 && offset < fadeIn) {
    factor = Math.min(factor, Math.max(0, offset / fadeIn));
  }
  if (fadeOut > 0 && offset > duration - fadeOut) {
    factor = Math.min(factor, Math.max(0, (duration - offset) / fadeOut));
  }
  return clampPpm(factor * PPM_ONE);
}

/**
 * Converts milli-decibels to linear amplitude multiplier.
 * -60_000 mB (-60 dB) or lower is treated as silence (0).
 */
export function milliDbToLinear(milliDb: number): number {
  if (milliDb <= -60_000) return 0;
  const db = milliDb / 1000;
  return 10 ** (db / 20);
}

function computeCrossfadeMultiplierPpm(
  track: TrackView,
  itemId: string,
  itemStart: number,
  itemDuration: number,
  tick: number,
): number {
  let factor = 1;
  const itemEnd = itemStart + itemDuration;

  for (const tr of track.transitions) {
    if (tr.duration <= 0) continue;
    // Outgoing clip fades out over the last `tr.duration` ticks
    if (tr.left_item_id === itemId) {
      const fadeStart = itemEnd - tr.duration;
      if (tick >= fadeStart && tick < itemEnd) {
        const t = (tick - fadeStart) / tr.duration;
        factor = Math.min(factor, Math.max(0, 1 - t));
      }
    }
    // Incoming clip fades in over the first `tr.duration` ticks
    if (tr.right_item_id === itemId) {
      const fadeEnd = itemStart + tr.duration;
      if (tick >= itemStart && tick < fadeEnd) {
        const t = (tick - itemStart) / tr.duration;
        factor = Math.min(factor, Math.min(1, Math.max(0, t)));
      }
    }
  }
  return clampPpm(factor * PPM_ONE);
}

/**
 * Evaluates all active video layers, audio clips, and captions at a given timeline `tick`.
 * Track order: index 0 is bottom-most video layer; higher indices render on top.
 * Audio solo/mute flags are respected.
 */
export function evaluateFrameAtTick(sequence: SequenceView, tick: number): EvaluatedFrame {
  const videoLayers: EvaluatedVideoClip[] = [];
  const audioClips: EvaluatedAudioClip[] = [];
  const captions: EvaluatedCaption[] = [];

  const anySoloAudio = sequence.tracks.some((t) => t.kind === "audio" && t.flags.solo);

  for (const track of sequence.tracks) {
    if (track.flags.hidden) continue;

    if (track.kind === "video") {
      for (const entry of track.items) {
        if (entry.item.type !== "clip") continue;
        const end = entry.start + entry.duration;
        if (tick < entry.start || tick >= end) continue;

        const offset = tick - entry.start;
        const sourceTick = entry.item.source_range.start + offset;
        const fadePpm = computeFadePpm(
          offset,
          entry.duration,
          entry.item.props.fade_in,
          entry.item.props.fade_out,
        );
        const crossfadePpm = computeCrossfadeMultiplierPpm(
          track,
          entry.id,
          entry.start,
          entry.duration,
          tick,
        );
        const combinedPpm = Math.round(
          (entry.item.props.opacity * fadePpm * crossfadePpm) / (PPM_ONE * PPM_ONE),
        );

        videoLayers.push({
          trackId: track.id,
          itemId: entry.id,
          assetId: entry.item.asset_id,
          sourceTick,
          effectiveOpacityPpm: clampPpm(combinedPpm),
          props: entry.item.props,
        });
      }
    } else if (track.kind === "audio") {
      if (track.flags.muted) continue;
      if (anySoloAudio && !track.flags.solo) continue;

      for (const entry of track.items) {
        if (entry.item.type !== "clip") continue;
        const end = entry.start + entry.duration;
        if (tick < entry.start || tick >= end) continue;

        const offset = tick - entry.start;
        const sourceTick = entry.item.source_range.start + offset;
        const fadePpm = computeFadePpm(
          offset,
          entry.duration,
          entry.item.props.fade_in,
          entry.item.props.fade_out,
        );
        const crossfadePpm = computeCrossfadeMultiplierPpm(
          track,
          entry.id,
          entry.start,
          entry.duration,
          tick,
        );
        const baseGain = milliDbToLinear(entry.item.props.gain);
        const linearGain = baseGain * (fadePpm / PPM_ONE) * (crossfadePpm / PPM_ONE);

        audioClips.push({
          trackId: track.id,
          itemId: entry.id,
          assetId: entry.item.asset_id,
          sourceTick,
          timelineStart: entry.start,
          timelineDuration: entry.duration,
          linearGain,
          props: entry.item.props,
        });
      }
    } else if (track.kind === "caption") {
      for (const entry of track.items) {
        if (entry.item.type !== "caption") continue;
        const end = entry.start + entry.duration;
        if (tick < entry.start || tick >= end) continue;

        captions.push({
          trackId: track.id,
          itemId: entry.id,
          captionId: entry.item.caption_id,
          text: entry.item.text,
          styleRef: entry.item.style_ref,
        });
      }
    }
  }

  return { tick, videoLayers, audioClips, captions };
}
