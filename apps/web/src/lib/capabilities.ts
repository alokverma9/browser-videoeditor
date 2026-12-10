export interface BrowserCapabilities {
  wasm: boolean;
  worker: boolean;
  webCodecs: boolean;
  webGpu: boolean;
  crossOriginIsolated: boolean;
  /** Minimum requirements for the Phase 3 WASM engine shell. */
  canRunEngine: boolean;
  /** Full editor requirements (WASM + Workers + WebGPU). */
  canRunEditor: boolean;
  /** Missing feature names for diagnostics and unsupported screens. */
  missingFeatures: string[];
}

/**
 * Probes browser APIs required by FrameForge.
 * `crossOriginIsolated` is informational only (ADR-0019: no SharedArrayBuffer required).
 */
export function checkBrowserCapabilities(): BrowserCapabilities {
  const wasm = typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function";
  const worker = typeof Worker === "function";
  const webCodecs = typeof VideoDecoder === "function";
  const webGpu = typeof navigator !== "undefined" && "gpu" in navigator;
  const crossOriginIsolated =
    typeof globalThis.crossOriginIsolated === "boolean" ? globalThis.crossOriginIsolated : false;

  const missingFeatures: string[] = [];
  if (!wasm) missingFeatures.push("WebAssembly");
  if (!worker) missingFeatures.push("Web Workers");
  if (!webCodecs) missingFeatures.push("WebCodecs");
  if (!webGpu) missingFeatures.push("WebGPU");

  return {
    wasm,
    worker,
    webCodecs,
    webGpu,
    crossOriginIsolated,
    canRunEngine: wasm && worker,
    canRunEditor: wasm && worker && webGpu,
    missingFeatures,
  };
}
