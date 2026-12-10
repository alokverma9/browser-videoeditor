import { describe, expect, it, vi } from "vitest";
import { initWebGpu } from "./webgpu-init.js";

describe("initWebGpu", () => {
  it("returns E_GPU_UNAVAILABLE when navigator.gpu is missing", async () => {
    const result = await initWebGpu(undefined);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("E_GPU_UNAVAILABLE");
    }
  });

  it("returns E_GPU_UNAVAILABLE when no hardware or fallback adapter is found", async () => {
    const mockGpu = {
      requestAdapter: vi.fn().mockResolvedValue(null),
      getPreferredCanvasFormat: vi.fn().mockReturnValue("bgra8unorm"),
    } as unknown as GPU;

    const result = await initWebGpu(mockGpu);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("E_GPU_UNAVAILABLE");
    }
    expect(mockGpu.requestAdapter).toHaveBeenCalledTimes(2);
  });

  it("falls back to software adapter when high-performance adapter is null", async () => {
    const mockDevice = {
      lost: new Promise<GPUDeviceLostInfo>(() => {}),
    } as unknown as GPUDevice;
    const mockAdapter = {
      info: {
        vendor: "google",
        architecture: "swiftshader",
        device: "cpu",
        description: "SwiftShader",
      },
      requestDevice: vi.fn().mockResolvedValue(mockDevice),
    } as unknown as GPUAdapter;

    const mockGpu = {
      requestAdapter: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(mockAdapter),
      getPreferredCanvasFormat: vi.fn().mockReturnValue("rgba8unorm"),
    } as unknown as GPU;

    const result = await initWebGpu(mockGpu);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.isFallbackAdapter).toBe(true);
      expect(result.presentationFormat).toBe("rgba8unorm");
      expect(result.adapterInfo.architecture).toBe("swiftshader");
    }
  });

  it("invokes onDeviceLost when device is unexpectedly lost", async () => {
    let resolveLost!: (info: GPUDeviceLostInfo) => void;
    const lostPromise = new Promise<GPUDeviceLostInfo>((res) => {
      resolveLost = res;
    });
    const mockDevice = { lost: lostPromise } as unknown as GPUDevice;
    const mockAdapter = {
      requestDevice: vi.fn().mockResolvedValue(mockDevice),
    } as unknown as GPUAdapter;
    const mockGpu = {
      requestAdapter: vi.fn().mockResolvedValue(mockAdapter),
      getPreferredCanvasFormat: vi.fn().mockReturnValue("bgra8unorm"),
    } as unknown as GPU;

    const onLost = vi.fn();
    const result = await initWebGpu(mockGpu, onLost);
    expect(result.ok).toBe(true);

    resolveLost({ reason: "unknown", message: "Driver reset" } as GPUDeviceLostInfo);
    await Promise.resolve();
    expect(onLost).toHaveBeenCalledWith("Driver reset");
  });
});
