import { COMPOSITOR_WGSL } from "./shaders.js";
import type { CompositorFrame, CompositorLayer, LayerSource } from "./types.js";

const PPM_ONE = 1_000_000;
const UNIFORM_FLOATS = 12;
const UNIFORM_BYTE_LENGTH = 64; // 16-byte aligned (48 bytes used, padded to 64)

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/**
 * Computes the 12-float uniform buffer payload for a compositor layer.
 * Pure math — safe to unit-test without a WebGPU device.
 */
export function buildLayerUniforms(
  layer: CompositorLayer,
  canvasWidth: number,
  canvasHeight: number,
): Float32Array {
  const safeCanvasW = Math.max(1, canvasWidth);
  const safeCanvasH = Math.max(1, canvasHeight);
  const safeLayerW = Math.max(1, layer.width);
  const safeLayerH = Math.max(1, layer.height);

  const canvasAspect = safeCanvasW / safeCanvasH;
  const layerAspect = safeLayerW / safeLayerH;

  let fitX = 1;
  let fitY = 1;
  if (layer.kind !== "solid") {
    if (layerAspect > canvasAspect) {
      fitY = canvasAspect / layerAspect;
    } else if (layerAspect < canvasAspect) {
      fitX = layerAspect / canvasAspect;
    }
  }

  const scaleX = (layer.transform.scaleXPpm / PPM_ONE) * fitX;
  const scaleY = (layer.transform.scaleYPpm / PPM_ONE) * fitY;
  const offsetX = layer.transform.xPpm / PPM_ONE;
  const offsetY = layer.transform.yPpm / PPM_ONE;

  const cropLeft = clamp01(layer.crop.leftPpm / PPM_ONE);
  const cropTop = clamp01(layer.crop.topPpm / PPM_ONE);
  const cropRight = clamp01(layer.crop.rightPpm / PPM_ONE);
  const cropBottom = clamp01(layer.crop.bottomPpm / PPM_ONE);

  const rotationRad = (layer.transform.rotationMicroDeg / PPM_ONE) * (Math.PI / 180);
  const opacity = clamp01(layer.opacityPpm / PPM_ONE);

  const data = new Float32Array(UNIFORM_FLOATS);
  data[0] = scaleX;
  data[1] = scaleY;
  data[2] = offsetX;
  data[3] = offsetY;
  data[4] = cropLeft;
  data[5] = cropTop;
  data[6] = cropRight;
  data[7] = cropBottom;
  data[8] = rotationRad;
  data[9] = opacity;
  data[10] = canvasAspect;
  data[11] = 0;
  return data;
}

function isSolidSource(
  source: LayerSource,
): source is { kind: "solid"; rgba: [number, number, number, number] } {
  return (
    typeof source === "object" && source !== null && "kind" in source && source.kind === "solid"
  );
}

/**
 * Shared WebGPU compositor used by both live Preview and Phase 7 Export (ADR-0012).
 */
export class WebGpuCompositor {
  private readonly device: GPUDevice;
  private readonly format: GPUTextureFormat;
  private readonly pipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly bindGroupLayout: GPUBindGroupLayout;
  private destroyed = false;

  constructor(device: GPUDevice, format: GPUTextureFormat) {
    this.device = device;
    this.format = format;

    const shaderModule = device.createShaderModule({
      label: "frameforge-compositor-shader",
      code: COMPOSITOR_WGSL,
    });

    this.bindGroupLayout = device.createBindGroupLayout({
      label: "frameforge-compositor-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" },
        },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: "frameforge-compositor-layout",
      bindGroupLayouts: [this.bindGroupLayout],
    });

    this.pipeline = device.createRenderPipeline({
      label: "frameforge-compositor-pipeline",
      layout: pipelineLayout,
      vertex: {
        module: shaderModule,
        entryPoint: "vs_main",
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_main",
        targets: [
          {
            format: this.format,
            blend: {
              color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
                operation: "add",
              },
              alpha: {
                srcFactor: "one",
                dstFactor: "one-minus-src-alpha",
                operation: "add",
              },
            },
          },
        ],
      },
      primitive: {
        topology: "triangle-list",
      },
    });

    this.sampler = device.createSampler({
      label: "frameforge-compositor-sampler",
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });
  }

  /**
   * Renders a `CompositorFrame` into a `GPUCanvasContext`.
   */
  renderToCanvas(context: GPUCanvasContext, frame: CompositorFrame): void {
    const texture = context.getCurrentTexture();
    this.renderToTexture(texture.createView(), frame);
  }

  /**
   * Renders a `CompositorFrame` into the given target `GPUTextureView`.
   */
  renderToTexture(targetView: GPUTextureView, frame: CompositorFrame): void {
    if (this.destroyed) return;

    const bg = frame.background ?? [0, 0, 0, 1];
    const transientTextures: GPUTexture[] = [];
    const transientBuffers: GPUBuffer[] = [];

    const encoder = this.device.createCommandEncoder({
      label: "frameforge-compositor-encoder",
    });

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          clearValue: { r: bg[0], g: bg[1], b: bg[2], a: bg[3] },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    pass.setPipeline(this.pipeline);

    for (const layer of frame.layers) {
      if (layer.opacityPpm <= 0) continue;

      const texture = this.uploadLayerSource(layer);
      transientTextures.push(texture);

      const uniformData = buildLayerUniforms(layer, frame.width, frame.height);
      const uniformBuffer = this.device.createBuffer({
        size: UNIFORM_BYTE_LENGTH,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(
        uniformBuffer,
        0,
        uniformData.buffer,
        uniformData.byteOffset,
        uniformData.byteLength,
      );
      transientBuffers.push(uniformBuffer);

      const bindGroup = this.device.createBindGroup({
        layout: this.bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: texture.createView() },
        ],
      });

      pass.setBindGroup(0, bindGroup);
      pass.draw(6);
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);

    void this.device.queue
      .onSubmittedWorkDone()
      .then(() => {
        for (const tex of transientTextures) tex.destroy();
        for (const buf of transientBuffers) buf.destroy();
      })
      .catch(() => {
        // Device destroyed or lost before work completed
      });
  }

  /**
   * Renders a `CompositorFrame` offscreen and reads back tight RGBA8 bytes.
   * Used for golden-frame parity tests and headless verification.
   */
  async renderToRgbaBytes(frame: CompositorFrame): Promise<Uint8ClampedArray> {
    const width = Math.max(1, Math.round(frame.width));
    const height = Math.max(1, Math.round(frame.height));

    const offscreen = this.device.createTexture({
      size: [width, height, 1],
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });

    this.renderToTexture(offscreen.createView(), frame);

    const bytesPerPixel = 4;
    const unpaddedBytesPerRow = width * bytesPerPixel;
    const alignedBytesPerRow = Math.ceil(unpaddedBytesPerRow / 256) * 256;
    const bufferSize = alignedBytesPerRow * height;

    const readback = this.device.createBuffer({
      size: bufferSize,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: offscreen },
      { buffer: readback, bytesPerRow: alignedBytesPerRow, rowsPerImage: height },
      [width, height, 1],
    );
    this.device.queue.submit([encoder.finish()]);

    await readback.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(readback.getMappedRange());
    const out = new Uint8ClampedArray(width * height * 4);
    const isBgra = this.format === "bgra8unorm" || this.format === "bgra8unorm-srgb";

    for (let y = 0; y < height; y++) {
      const srcRow = y * alignedBytesPerRow;
      const dstRow = y * width * 4;
      for (let x = 0; x < width; x++) {
        const s = srcRow + x * 4;
        const d = dstRow + x * 4;
        if (isBgra) {
          out[d] = mapped[s + 2] ?? 0;
          out[d + 1] = mapped[s + 1] ?? 0;
          out[d + 2] = mapped[s] ?? 0;
          out[d + 3] = mapped[s + 3] ?? 255;
        } else {
          out[d] = mapped[s] ?? 0;
          out[d + 1] = mapped[s + 1] ?? 0;
          out[d + 2] = mapped[s + 2] ?? 0;
          out[d + 3] = mapped[s + 3] ?? 255;
        }
      }
    }

    readback.unmap();
    readback.destroy();
    offscreen.destroy();
    return out;
  }

  private uploadLayerSource(layer: CompositorLayer): GPUTexture {
    if (isSolidSource(layer.source)) {
      const tex = this.device.createTexture({
        size: [1, 1, 1],
        format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      const [r, g, b, a] = layer.source.rgba;
      const pixel = new Uint8Array([
        Math.round(clamp01(r) * 255),
        Math.round(clamp01(g) * 255),
        Math.round(clamp01(b) * 255),
        Math.round(clamp01(a) * 255),
      ]);
      this.device.queue.writeTexture(
        { texture: tex },
        pixel,
        { bytesPerRow: 4, rowsPerImage: 1 },
        [1, 1, 1],
      );
      return tex;
    }

    const w = Math.max(1, Math.round(layer.width));
    const h = Math.max(1, Math.round(layer.height));
    const tex = this.device.createTexture({
      size: [w, h, 1],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });

    try {
      this.device.queue.copyExternalImageToTexture(
        { source: layer.source as GPUCopyExternalImageSource },
        { texture: tex },
        [w, h],
      );
    } catch {
      // Fallback for OffscreenCanvas/HTMLCanvasElement when copyExternalImageToTexture is unsupported
      if ("getContext" in layer.source && typeof layer.source.getContext === "function") {
        const ctx2d = layer.source.getContext("2d") as
          | OffscreenCanvasRenderingContext2D
          | CanvasRenderingContext2D
          | null;
        if (ctx2d) {
          const img = ctx2d.getImageData(0, 0, w, h);
          this.device.queue.writeTexture(
            { texture: tex },
            img.data,
            { bytesPerRow: w * 4, rowsPerImage: h },
            [w, h, 1],
          );
        }
      }
    }
    return tex;
  }

  destroy(): void {
    this.destroyed = true;
  }
}
