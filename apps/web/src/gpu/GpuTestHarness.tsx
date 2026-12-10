import { useEffect, useState } from "react";
import { renderCaptionSurface } from "./caption-texture.js";
import { WebGpuCompositor } from "./compositor.js";
import { IDENTITY_TRANSFORM, ZERO_CROP } from "./types.js";
import { initWebGpu } from "./webgpu-init.js";

export interface GoldenTestResult {
  adapterInfo: string;
  isFallbackAdapter: boolean;
  centerBlendRgba: [number, number, number, number];
  croppedEdgeRgba: [number, number, number, number];
  captionCenterRgba: [number, number, number, number];
}

/**
 * Minimal WebGPU golden-frame verification harness mounted at `/__gpu-test` for E2E tests.
 */
export function GpuTestHarness() {
  const [status, setStatus] = useState<string>("running");
  const [result, setResult] = useState<GoldenTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const gpu = await initWebGpu();
      if (!gpu.ok) {
        if (!cancelled) {
          setStatus("unavailable");
          setError(gpu.reason);
        }
        return;
      }

      const compositor = new WebGpuCompositor(gpu.device, gpu.presentationFormat);
      try {
        // Scene 1: 64x64 red background + 50% opacity green foreground cropped 25% on left/right
        const pixels1 = await compositor.renderToRgbaBytes({
          width: 64,
          height: 64,
          background: [0, 0, 0, 1],
          layers: [
            {
              id: "bg",
              kind: "solid",
              source: { kind: "solid", rgba: [1, 0, 0, 1] },
              width: 64,
              height: 64,
              transform: IDENTITY_TRANSFORM,
              opacityPpm: 1_000_000,
              crop: ZERO_CROP,
            },
            {
              id: "fg",
              kind: "solid",
              source: { kind: "solid", rgba: [0, 1, 0, 1] },
              width: 64,
              height: 64,
              transform: IDENTITY_TRANSFORM,
              opacityPpm: 500_000,
              crop: { leftPpm: 250_000, rightPpm: 250_000, topPpm: 0, bottomPpm: 0 },
            },
          ],
        });

        const centerIdx = (32 * 64 + 32) * 4;
        const edgeIdx = (32 * 64 + 4) * 4;

        // Scene 2: 256x144 dark background + caption overlay
        const captionSurface = renderCaptionSurface("Welcome back", 256, 144);
        const pixels2 = await compositor.renderToRgbaBytes({
          width: 256,
          height: 144,
          background: [0, 0, 0, 1],
          layers: [
            {
              id: "cap",
              kind: "caption",
              source: captionSurface,
              width: 256,
              height: 144,
              transform: IDENTITY_TRANSFORM,
              opacityPpm: 1_000_000,
              crop: ZERO_CROP,
            },
          ],
        });
        const capY = Math.round(144 * 0.86);
        const capIdx = (capY * 256 + 128) * 4;

        if (!cancelled) {
          setResult({
            adapterInfo: gpu.adapterInfo.description,
            isFallbackAdapter: gpu.isFallbackAdapter,
            centerBlendRgba: [
              pixels1[centerIdx] ?? 0,
              pixels1[centerIdx + 1] ?? 0,
              pixels1[centerIdx + 2] ?? 0,
              pixels1[centerIdx + 3] ?? 0,
            ],
            croppedEdgeRgba: [
              pixels1[edgeIdx] ?? 0,
              pixels1[edgeIdx + 1] ?? 0,
              pixels1[edgeIdx + 2] ?? 0,
              pixels1[edgeIdx + 3] ?? 0,
            ],
            captionCenterRgba: [
              pixels2[capIdx] ?? 0,
              pixels2[capIdx + 1] ?? 0,
              pixels2[capIdx + 2] ?? 0,
              pixels2[capIdx + 3] ?? 0,
            ],
          });
          setStatus("done");
        }
      } catch (err) {
        if (!cancelled) {
          setStatus("error");
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        compositor.destroy();
        gpu.device.destroy();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="p-4 bg-canvas text-ink font-mono text-xs">
      <div data-testid="gpu-status">{status}</div>
      {error && <div data-testid="gpu-error">{error}</div>}
      {result && <pre data-testid="gpu-result">{JSON.stringify(result)}</pre>}
    </main>
  );
}
