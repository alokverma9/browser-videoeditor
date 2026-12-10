import type { SequenceView } from "@frameforge/schemas";
import { renderCaptionSurface } from "../gpu/caption-texture.js";
import type { WebGpuCompositor } from "../gpu/compositor.js";
import { type EvaluatedVideoClip, evaluateFrameAtTick } from "../gpu/timeline-eval.js";
import {
  type CompositorFrame,
  type CompositorLayer,
  IDENTITY_TRANSFORM,
  type LayerSource,
  ZERO_CROP,
} from "../gpu/types.js";
import { computeFrameTick } from "./presets.js";

export interface ResolvedLayerSource {
  source: LayerSource;
  width: number;
  height: number;
  /** Optional cleanup callback (e.g. closing a temporary VideoFrame). */
  dispose?: () => void;
}

export type FrameSourceResolver = (
  clip: EvaluatedVideoClip,
  timelineTick: number,
) => Promise<ResolvedLayerSource | null> | ResolvedLayerSource | null;

export interface RenderSurface {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  context: GPUCanvasContext;
}

/**
 * Pure builder that constructs the `CompositorFrame` for an export frame
 * using the exact same `evaluateFrameAtTick` + `renderCaptionSurface` logic as Preview.
 */
export async function buildExportCompositorFrame(options: {
  sequence: SequenceView;
  tick: number;
  width: number;
  height: number;
  resolveSource: FrameSourceResolver;
  renderCaption?: (text: string, width: number, height: number) => LayerSource;
}): Promise<{ frame: CompositorFrame; disposers: Array<() => void> }> {
  const { sequence, tick, width, height, resolveSource } = options;
  const captionFn = options.renderCaption ?? renderCaptionSurface;
  const evaluated = evaluateFrameAtTick(sequence, tick);
  const layers: CompositorLayer[] = [];
  const disposers: Array<() => void> = [];

  for (const clip of evaluated.videoLayers) {
    const resolved = await resolveSource(clip, tick);
    if (!resolved) continue;
    if (resolved.dispose) {
      disposers.push(resolved.dispose);
    }
    layers.push({
      id: clip.itemId,
      kind: "video",
      source: resolved.source,
      width: resolved.width,
      height: resolved.height,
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
    const surface = captionFn(cap.text, width, height);
    layers.push({
      id: `caption:${cap.itemId}`,
      kind: "caption",
      source: surface,
      width,
      height,
      transform: IDENTITY_TRANSFORM,
      opacityPpm: 1_000_000,
      crop: ZERO_CROP,
    });
  }

  return {
    frame: {
      width,
      height,
      background: [0, 0, 0, 1],
      layers,
    },
    disposers,
  };
}

/**
 * Offscreen render loop that drives the shared `WebGpuCompositor` (ADR-0012)
 * at deterministic frame timestamps.
 */
export class OffscreenExportRenderer {
  private readonly compositor: WebGpuCompositor;
  private readonly context: GPUCanvasContext;
  private readonly canvas: OffscreenCanvas | HTMLCanvasElement;
  private readonly width: number;
  private readonly height: number;

  constructor(options: {
    compositor: WebGpuCompositor;
    context: GPUCanvasContext;
    canvas: OffscreenCanvas | HTMLCanvasElement;
    width: number;
    height: number;
  }) {
    this.compositor = options.compositor;
    this.context = options.context;
    this.canvas = options.canvas;
    this.width = options.width;
    this.height = options.height;
  }

  async renderFrameAtIndex(options: {
    sequence: SequenceView;
    frameIndex: number;
    fps: number;
    resolveSource: FrameSourceResolver;
  }): Promise<OffscreenCanvas | HTMLCanvasElement> {
    const tick = computeFrameTick(options.frameIndex, options.fps);
    const { frame, disposers } = await buildExportCompositorFrame({
      sequence: options.sequence,
      tick,
      width: this.width,
      height: this.height,
      resolveSource: options.resolveSource,
    });
    try {
      this.compositor.renderToCanvas(this.context, frame);
    } finally {
      for (const dispose of disposers) {
        dispose();
      }
    }
    return this.canvas;
  }
}
