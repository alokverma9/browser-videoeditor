import type { EngineResponse, PingRequest } from "./engine.worker.js";

/**
 * Spawns the engine Web Worker and sends a single ping request to verify
 * that the Rust/WASM module loads and responds.
 */
export function pingEngine(): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
      type: "module",
    });

    const request: PingRequest = { id: 1, type: "ping" };

    worker.addEventListener("message", (event: MessageEvent<EngineResponse>) => {
      worker.terminate();
      if (event.data.type === "pong") {
        resolve(event.data.version);
      } else {
        reject(new Error(event.data.message));
      }
    });

    worker.addEventListener("error", (event: ErrorEvent) => {
      worker.terminate();
      reject(new Error(event.message || "Engine worker failed to load"));
    });

    worker.postMessage(request);
  });
}
