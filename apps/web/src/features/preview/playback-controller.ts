import type { SequenceView } from "@frameforge/schemas";
import { AudioEngine } from "../../audio/audio-engine.js";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import { renderCaptionSurface } from "../../gpu/caption-texture.js";
import type { WebGpuCompositor } from "../../gpu/compositor.js";
import { evaluateFrameAtTick } from "../../gpu/timeline-eval.js";
import { type CompositorLayer, IDENTITY_TRANSFORM, ZERO_CROP } from "../../gpu/types.js";
import { usePlaybackStore } from "./playback-store.js";

const SHUTTLE_FORWARD_RATES = [1, 2, 4] as const;
const SHUTTLE_REVERSE_RATES = [-1, -2, -4] as const;

/**
 * Computes ticks per single frame for a sequence timebase.
 */
export function ticksPerFrame(timebase: SequenceView["timebase"]): number {
  return Math.max(1, Math.round((TICKS_PER_SECOND * timebase.den) / Math.max(1, timebase.num)));
}

export type FrameResolver = (
  assetId: string,
  sourceTick: number,
) => VideoFrame | ImageBitmap | null;

/**
 * Coordinates audio master clock, WebGPU compositor rendering, transport controls
 * (play/pause/seek/J-K-L/frame-step), and dropped-frame metrics.
 */
export class PlaybackController {
  private readonly audio: AudioEngine;
  private compositor: WebGpuCompositor | null = null;
  private canvasContext: GPUCanvasContext | null = null;
  private sequence: SequenceView | null = null;
  private frameResolver: FrameResolver = () => null;

  private rafId: number | null = null;
  private lastFrameIndex: number | null = null;
  private renderedFrames = 0;
  private droppedFrames = 0;
  private fpsWindowStartMs = 0;
  private fpsWindowFrames = 0;
  private currentFps = 0;
  private avgFrameTimeMs = 0;

  constructor(audio: AudioEngine = new AudioEngine()) {
    this.audio = audio;
  }

  async initAudio(): Promise<void> {
    await this.audio.init();
  }

  attachCompositor(compositor: WebGpuCompositor | null, context: GPUCanvasContext | null): void {
    this.compositor = compositor;
    this.canvasContext = context;
    this.renderCurrentFrame();
  }

  setSequence(sequence: SequenceView | null): void {
    this.sequence = sequence;
    this.audio.setDurationTicks(sequence?.duration ?? 0);
    const current = usePlaybackStore.getState().playheadTick;
    if (sequence && current > sequence.duration) {
      this.seek(sequence.duration);
    } else {
      this.renderCurrentFrame();
    }
  }

  setFrameResolver(resolver: FrameResolver): void {
    this.frameResolver = resolver;
  }

  async play(rate = 1): Promise<void> {
    await this.audio.init();
    this.audio.setDurationTicks(this.sequence?.duration ?? 0);
    await this.audio.play(rate);
    usePlaybackStore.getState().setPlaying(true, rate);
    this.lastFrameIndex = null;
    this.fpsWindowStartMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.fpsWindowFrames = 0;
    this.startLoop();
  }

  pause(): void {
    this.audio.pause();
    const tick = this.audio.getCurrentTick();
    usePlaybackStore.getState().setPlayheadTick(tick);
    usePlaybackStore.getState().setPlaying(false, 1);
    this.stopLoop();
    this.renderCurrentFrame();
  }

  async togglePlay(): Promise<void> {
    if (usePlaybackStore.getState().playing) {
      this.pause();
    } else {
      await this.play(1);
    }
  }

  seek(tick: number): void {
    const maxTick = this.sequence?.duration ?? Number.MAX_SAFE_INTEGER;
    const clamped = Math.max(0, Math.min(maxTick, Math.round(tick)));
    this.audio.seek(clamped);
    this.lastFrameIndex = null;
    usePlaybackStore.getState().setPlayheadTick(clamped);
    this.renderCurrentFrame();
  }

  stepFrames(deltaFrames: number): void {
    if (usePlaybackStore.getState().playing) {
      this.pause();
    }
    const tb = this.sequence?.timebase ?? { num: 30, den: 1 };
    const step = ticksPerFrame(tb) * deltaFrames;
    const current = usePlaybackStore.getState().playheadTick;
    this.seek(current + step);
  }

  /** J key: reverse shuttle (-1x, -2x, -4x). */
  async shuttleReverse(): Promise<void> {
    const { playing, playbackRate } = usePlaybackStore.getState();
    if (!playing || playbackRate >= 0) {
      await this.play(SHUTTLE_REVERSE_RATES[0]);
      return;
    }
    const idx = SHUTTLE_REVERSE_RATES.indexOf(
      playbackRate as (typeof SHUTTLE_REVERSE_RATES)[number],
    );
    const next = SHUTTLE_REVERSE_RATES[Math.min(SHUTTLE_REVERSE_RATES.length - 1, idx + 1)] ?? -4;
    this.audio.setRate(next);
    usePlaybackStore.getState().setPlaying(true, next);
  }

  /** K key: stop shuttle. */
  shuttleStop(): void {
    this.pause();
  }

  /** L key: forward shuttle (1x, 2x, 4x). */
  async shuttleForward(): Promise<void> {
    const { playing, playbackRate } = usePlaybackStore.getState();
    if (!playing || playbackRate <= 0) {
      await this.play(SHUTTLE_FORWARD_RATES[0]);
      return;
    }
    const idx = SHUTTLE_FORWARD_RATES.indexOf(
      playbackRate as (typeof SHUTTLE_FORWARD_RATES)[number],
    );
    const next = SHUTTLE_FORWARD_RATES[Math.min(SHUTTLE_FORWARD_RATES.length - 1, idx + 1)] ?? 4;
    this.audio.setRate(next);
    usePlaybackStore.getState().setPlaying(true, next);
  }

  /**
   * Advances one scheduling tick using the audio master clock.
   * Exposed for deterministic unit testing of frame scheduling and dropped-frame metrics.
   */
  tickOnce(nowMs: number): void {
    if (!this.audio.isPlaying()) return;
    const tick = this.audio.getCurrentTick();
    usePlaybackStore.getState().setPlayheadTick(tick);

    const seq = this.sequence;
    if (seq) {
      const rate = this.audio.getPlaybackRate();
      if (rate > 0 && tick >= seq.duration && seq.duration > 0) {
        this.pause();
        return;
      }
      if (rate < 0 && tick <= 0) {
        this.pause();
        return;
      }

      const frameDur = ticksPerFrame(seq.timebase);
      const frameIndex = Math.floor(tick / frameDur);
      if (this.lastFrameIndex !== null && rate === 1 && frameIndex > this.lastFrameIndex + 1) {
        this.droppedFrames += frameIndex - this.lastFrameIndex - 1;
      }
      if (frameIndex !== this.lastFrameIndex) {
        this.lastFrameIndex = frameIndex;
        const t0 = typeof performance !== "undefined" ? performance.now() : nowMs;
        this.renderAtTick(seq, tick);
        const dt = (typeof performance !== "undefined" ? performance.now() : nowMs) - t0;
        this.avgFrameTimeMs = this.avgFrameTimeMs === 0 ? dt : this.avgFrameTimeMs * 0.8 + dt * 0.2;
        this.renderedFrames += 1;
        this.fpsWindowFrames += 1;
      }
    }

    const elapsed = nowMs - this.fpsWindowStartMs;
    if (elapsed >= 500) {
      this.currentFps = Math.round((this.fpsWindowFrames * 1000) / Math.max(1, elapsed));
      this.fpsWindowStartMs = nowMs;
      this.fpsWindowFrames = 0;
    }

    usePlaybackStore.getState().setMetrics({
      fps: this.currentFps,
      droppedFrames: this.droppedFrames,
      renderedFrames: this.renderedFrames,
      frameTimeMs: Number(this.avgFrameTimeMs.toFixed(2)),
    });
  }

  renderCurrentFrame(): void {
    const seq = this.sequence;
    if (!seq) return;
    const tick = usePlaybackStore.getState().playheadTick;
    this.renderAtTick(seq, tick);
  }

  private renderAtTick(seq: SequenceView, tick: number): void {
    if (!this.compositor || !this.canvasContext) return;
    const evaluated = evaluateFrameAtTick(seq, tick);
    const layers: CompositorLayer[] = [];

    for (const clip of evaluated.videoLayers) {
      const frame = this.frameResolver(clip.assetId, clip.sourceTick);
      layers.push({
        id: clip.itemId,
        kind: frame ? "video" : "solid",
        source: frame ?? { kind: "solid", rgba: [0.16, 0.24, 0.38, 1] },
        width: frame && "displayWidth" in frame ? frame.displayWidth : seq.width,
        height: frame && "displayHeight" in frame ? frame.displayHeight : seq.height,
        transform: {
          xPpm: clip.props.transform.x,
          yPpm: clip.props.transform.y,
          scaleXPpm: clip.props.transform.scale_x,
          scaleYPpm: clip.props.transform.scale_y,
          rotationMicroDeg: clip.props.transform.rotation_micro_deg,
        },
        opacityPpm: clip.effectiveOpacityPpm,
        crop: {
          topPpm: clip.props.crop.top,
          rightPpm: clip.props.crop.right,
          bottomPpm: clip.props.crop.bottom,
          leftPpm: clip.props.crop.left,
        },
      });
    }

    for (const cap of evaluated.captions) {
      const surface = renderCaptionSurface(cap.text, seq.width, seq.height);
      layers.push({
        id: cap.itemId,
        kind: "caption",
        source: surface,
        width: seq.width,
        height: seq.height,
        transform: IDENTITY_TRANSFORM,
        opacityPpm: 1_000_000,
        crop: ZERO_CROP,
      });
    }

    this.compositor.renderToCanvas(this.canvasContext, {
      width: seq.width,
      height: seq.height,
      background: [0.04, 0.05, 0.06, 1],
      layers,
    });
  }

  private startLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== "function") return;
    const step = (nowMs: number) => {
      this.tickOnce(nowMs);
      if (this.audio.isPlaying()) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  dispose(): void {
    this.stopLoop();
    this.audio.dispose();
  }
}

let sharedController: PlaybackController | null = null;

export function getPlaybackController(): PlaybackController {
  if (!sharedController) {
    sharedController = new PlaybackController();
  }
  return sharedController;
}
