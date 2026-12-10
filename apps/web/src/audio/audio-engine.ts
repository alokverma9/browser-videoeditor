import { AudioMasterClock, TICKS_PER_SECOND } from "./mixer-core.js";

/**
 * Manages the Web Audio `AudioContext`, `AudioWorkletNode` (`frameforge-mixer`),
 * and `AudioMasterClock` with a monotonic fallback clock for headless environments.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private readonly clock = new AudioMasterClock();
  private initialized = false;

  async init(sampleRate = 48_000): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (typeof AudioContext === "undefined") return;
    try {
      const ctx = new AudioContext({ sampleRate });
      this.ctx = ctx;
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === "function") {
        await ctx.audioWorklet.addModule("/worklets/mixer-processor.js");
        const node = new AudioWorkletNode(ctx, "frameforge-mixer", {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.connect(ctx.destination);
        this.workletNode = node;
      }
    } catch {
      // Fallback to monotonic performance.now() clock if AudioContext is blocked/unavailable
    }
  }

  private getClockTimeSec(): number {
    if (this.ctx) return this.ctx.currentTime;
    return (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;
  }

  setDurationTicks(durationTicks: number): void {
    this.clock.setDurationTicks(durationTicks);
  }

  async play(rate = 1): Promise<void> {
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    this.clock.play(this.getClockTimeSec(), rate);
    this.workletNode?.port.postMessage({ type: "play", rate });
  }

  pause(): void {
    this.clock.pause(this.getClockTimeSec());
    this.workletNode?.port.postMessage({ type: "pause" });
  }

  seek(tick: number): void {
    this.clock.seek(tick, this.getClockTimeSec());
    const sampleRate = this.ctx?.sampleRate ?? 48_000;
    const sample = Math.round((tick / TICKS_PER_SECOND) * sampleRate);
    this.workletNode?.port.postMessage({ type: "seek", sample });
  }

  setRate(rate: number): void {
    this.clock.setRate(rate, this.getClockTimeSec());
    this.workletNode?.port.postMessage({ type: "play", rate });
  }

  getCurrentTick(): number {
    return this.clock.nowTick(this.getClockTimeSec());
  }

  isPlaying(): boolean {
    return this.clock.isPlaying();
  }

  getPlaybackRate(): number {
    return this.clock.getPlaybackRate();
  }

  dispose(): void {
    this.workletNode?.disconnect();
    this.workletNode = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
