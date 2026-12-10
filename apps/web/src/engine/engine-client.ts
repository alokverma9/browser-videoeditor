import { EngineClient } from "./client.js";
import { connectEngineClient } from "./store.js";

let sharedClient: EngineClient | null = null;
let disconnectStore: (() => void) | null = null;

/**
 * Returns the singleton browser [`EngineClient`] connected to [`useProjectStore`].
 */
export function getEngineClient(): EngineClient {
  if (sharedClient === null) {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
      type: "module",
    });
    sharedClient = new EngineClient(worker);
    disconnectStore = connectEngineClient(sharedClient);
  }
  return sharedClient;
}

/** Disposes the singleton [`EngineClient`] (useful for HMR or tests). */
export function disposeEngineClient(): void {
  disconnectStore?.();
  disconnectStore = null;
  sharedClient?.dispose();
  sharedClient = null;
}

/** Convenience ping using the singleton [`EngineClient`]. */
export function pingEngine(): Promise<string> {
  return getEngineClient().ping();
}
