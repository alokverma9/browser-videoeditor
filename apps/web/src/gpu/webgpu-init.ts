export interface WebGpuAdapterInfo {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

export type WebGpuInitResult =
  | {
      ok: true;
      adapter: GPUAdapter;
      device: GPUDevice;
      presentationFormat: GPUTextureFormat;
      adapterInfo: WebGpuAdapterInfo;
      isFallbackAdapter: boolean;
    }
  | {
      ok: false;
      code: "E_GPU_UNAVAILABLE";
      reason: string;
    };

function readAdapterInfo(adapter: GPUAdapter): WebGpuAdapterInfo {
  const info = (adapter as { info?: Partial<GPUAdapterInfo> }).info;
  return {
    vendor: info?.vendor ?? "unknown",
    architecture: info?.architecture ?? "unknown",
    device: info?.device ?? "unknown",
    description: info?.description ?? "WebGPU Adapter",
  };
}

/**
 * Initializes WebGPU adapter and device for the compositor.
 * Tries high-performance hardware adapter first, then software fallback adapter.
 */
export async function initWebGpu(
  gpu: GPU | undefined = typeof navigator !== "undefined" ? navigator.gpu : undefined,
  onDeviceLost?: (reason: string) => void,
): Promise<WebGpuInitResult> {
  if (!gpu || typeof gpu.requestAdapter !== "function") {
    return {
      ok: false,
      code: "E_GPU_UNAVAILABLE",
      reason: "WebGPU API (navigator.gpu) is not available in this browser.",
    };
  }

  let isFallbackAdapter = false;
  let adapter = await gpu.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  if (!adapter) {
    adapter = await gpu.requestAdapter({ forceFallbackAdapter: true }).catch(() => null);
    isFallbackAdapter = adapter !== null;
  }

  if (!adapter) {
    return {
      ok: false,
      code: "E_GPU_UNAVAILABLE",
      reason: "No compatible WebGPU adapter was found.",
    };
  }

  let device: GPUDevice;
  try {
    device = await adapter.requestDevice();
  } catch (err) {
    return {
      ok: false,
      code: "E_GPU_UNAVAILABLE",
      reason: err instanceof Error ? err.message : "Failed to create WebGPU device.",
    };
  }

  if (onDeviceLost && device.lost) {
    void device.lost.then((info) => {
      if (info.reason !== "destroyed") {
        onDeviceLost(info.message || `GPU device lost (${info.reason})`);
      }
    });
  }

  const presentationFormat =
    typeof gpu.getPreferredCanvasFormat === "function"
      ? gpu.getPreferredCanvasFormat()
      : "bgra8unorm";

  return {
    ok: true,
    adapter,
    device,
    presentationFormat,
    adapterInfo: readAdapterInfo(adapter),
    isFallbackAdapter,
  };
}
