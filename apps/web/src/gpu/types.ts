export type LayerSource =
  | VideoFrame
  | ImageBitmap
  | OffscreenCanvas
  | HTMLCanvasElement
  | { kind: "solid"; rgba: [number, number, number, number] };

export interface LayerTransform {
  /** Normalized X offset in parts-per-million (-1_000_000 = -canvasWidth, 1_000_000 = +canvasWidth). */
  xPpm: number;
  /** Normalized Y offset in parts-per-million. */
  yPpm: number;
  /** X scale in parts-per-million (1_000_000 = 1.0x). */
  scaleXPpm: number;
  /** Y scale in parts-per-million (1_000_000 = 1.0x). */
  scaleYPpm: number;
  /** Rotation in micro-degrees (1_000_000 = 1 degree). */
  rotationMicroDeg: number;
}

export interface LayerCrop {
  /** Top crop fraction in ppm (0..1_000_000). */
  topPpm: number;
  /** Right crop fraction in ppm (0..1_000_000). */
  rightPpm: number;
  /** Bottom crop fraction in ppm (0..1_000_000). */
  bottomPpm: number;
  /** Left crop fraction in ppm (0..1_000_000). */
  leftPpm: number;
}

export interface CompositorLayer {
  id: string;
  kind: "video" | "image" | "caption" | "solid";
  source: LayerSource;
  width: number;
  height: number;
  transform: LayerTransform;
  /** Opacity in parts-per-million (0..1_000_000). */
  opacityPpm: number;
  crop: LayerCrop;
}

export interface CompositorFrame {
  width: number;
  height: number;
  /** Clear color RGBA in 0..1 linear/sRGB space (default black opaque). */
  background?: [number, number, number, number];
  /** Layers in bottom-to-top Z order. */
  layers: CompositorLayer[];
}

export const IDENTITY_TRANSFORM: LayerTransform = {
  xPpm: 0,
  yPpm: 0,
  scaleXPpm: 1_000_000,
  scaleYPpm: 1_000_000,
  rotationMicroDeg: 0,
};

export const ZERO_CROP: LayerCrop = {
  topPpm: 0,
  rightPpm: 0,
  bottomPpm: 0,
  leftPpm: 0,
};
