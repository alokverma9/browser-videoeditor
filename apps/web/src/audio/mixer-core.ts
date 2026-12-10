export const TICKS_PER_SECOND = 705_600_000;

export interface AudioMixClip {
  id: string;
  /** Timeline start in integer audio samples at `sampleRate`. */
  startSample: number;
  /** Duration in integer audio samples at `sampleRate`. */
  durationSamples: number;
  /** Linear gain multiplier (0..4). */
  linearGain: number;
  fadeInSamples: number;
  fadeOutSamples: number;
  /** Mono or stereo PCM channels. */
  channels: readonly Float32Array[];
}

/**
 * Mixes overlapping `AudioMixClip`s into `outLeft` and `outRight` for `[blockStartSample, blockStartSample + blockSize)`.
 * Pure deterministic DSP function shared by the AudioWorklet and offline export.
 */
export function mixAudioBlock(
  clips: readonly AudioMixClip[],
  blockStartSample: number,
  blockSize: number,
  outLeft: Float32Array,
  outRight: Float32Array,
): void {
  outLeft.fill(0);
  outRight.fill(0);
  const blockEndSample = blockStartSample + blockSize;

  for (const clip of clips) {
    const clipEnd = clip.startSample + clip.durationSamples;
    if (clipEnd <= blockStartSample || clip.startSample >= blockEndSample) continue;
    if (clip.channels.length === 0 || clip.linearGain <= 0) continue;

    const chL = clip.channels[0];
    const chR = clip.channels[1] ?? chL;
    if (!chL || !chR) continue;

    const overlapStart = Math.max(blockStartSample, clip.startSample);
    const overlapEnd = Math.min(blockEndSample, clipEnd);

    for (let s = overlapStart; s < overlapEnd; s++) {
      const localIdx = s - clip.startSample;
      const outIdx = s - blockStartSample;
      if (localIdx < 0 || localIdx >= chL.length) continue;

      let env = clip.linearGain;
      if (clip.fadeInSamples > 0 && localIdx < clip.fadeInSamples) {
        env *= localIdx / clip.fadeInSamples;
      }
      if (clip.fadeOutSamples > 0 && localIdx > clip.durationSamples - clip.fadeOutSamples) {
        env *= Math.max(0, (clip.durationSamples - localIdx) / clip.fadeOutSamples);
      }

      outLeft[outIdx] = (outLeft[outIdx] ?? 0) + (chL[localIdx] ?? 0) * env;
      outRight[outIdx] = (outRight[outIdx] ?? 0) + (chR[localIdx] ?? 0) * env;
    }
  }

  for (let i = 0; i < blockSize; i++) {
    const l = outLeft[i] ?? 0;
    const r = outRight[i] ?? 0;
    outLeft[i] = Math.max(-1, Math.min(1, l));
    outRight[i] = Math.max(-1, Math.min(1, r));
  }
}

/**
 * Sample-accurate audio master clock.
 * Advances timeline ticks from the audio hardware/worklet clock so video frames
 * schedule against audio without cumulative drift.
 */
export class AudioMasterClock {
  private anchorTick = 0;
  private anchorTimeSec = 0;
  private playbackRate = 1;
  private playing = false;
  private maxTick = Number.MAX_SAFE_INTEGER;

  setDurationTicks(durationTicks: number): void {
    this.maxTick = Math.max(0, durationTicks);
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  seek(tick: number, currentTimeSec: number): void {
    this.anchorTick = Math.max(0, Math.min(this.maxTick, Math.round(tick)));
    this.anchorTimeSec = currentTimeSec;
  }

  play(currentTimeSec: number, rate = 1): void {
    this.anchorTick = this.nowTick(currentTimeSec);
    this.anchorTimeSec = currentTimeSec;
    this.playbackRate = rate;
    this.playing = true;
  }

  pause(currentTimeSec: number): void {
    this.anchorTick = this.nowTick(currentTimeSec);
    this.anchorTimeSec = currentTimeSec;
    this.playing = false;
  }

  setRate(rate: number, currentTimeSec: number): void {
    this.anchorTick = this.nowTick(currentTimeSec);
    this.anchorTimeSec = currentTimeSec;
    this.playbackRate = rate;
  }

  nowTick(currentTimeSec: number): number {
    if (!this.playing) return this.anchorTick;
    const elapsedSec = Math.max(0, currentTimeSec - this.anchorTimeSec);
    const deltaTicks = Math.round(elapsedSec * this.playbackRate * TICKS_PER_SECOND);
    return Math.max(0, Math.min(this.maxTick, this.anchorTick + deltaTicks));
  }
}

/**
 * Formats an integer tick count as `HH:MM:SS:FF` given a sequence frame rate.
 */
export function formatTickTimecode(tick: number, fpsNum: number, fpsDen: number): string {
  const safeTick = Math.max(0, Math.round(tick));
  const fps = Math.max(1, fpsNum / Math.max(1, fpsDen));
  const totalSeconds = safeTick / TICKS_PER_SECOND;
  const totalFrames = Math.floor(totalSeconds * fps + 1e-6);
  const fpsInt = Math.max(1, Math.round(fps));

  const frames = totalFrames % fpsInt;
  const totalWholeSec = Math.floor(totalFrames / fpsInt);
  const secs = totalWholeSec % 60;
  const mins = Math.floor(totalWholeSec / 60) % 60;
  const hours = Math.floor(totalWholeSec / 3600);

  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}
