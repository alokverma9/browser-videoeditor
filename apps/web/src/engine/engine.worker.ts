import init, { ping } from "../wasm/pkg/ff_wasm.js";

export interface PingRequest {
  id: number;
  type: "ping";
}

export type EngineResponse =
  | { id: number; type: "pong"; version: string }
  | { id: number; type: "error"; message: string };

let readyPromise: Promise<void> | null = null;

function ensureInitialized(): Promise<void> {
  if (readyPromise === null) {
    const promise = init().then(() => undefined);
    readyPromise = promise;
    return promise;
  }
  return readyPromise;
}

self.addEventListener("message", async (event: MessageEvent<PingRequest>) => {
  const { id, type } = event.data;
  if (type !== "ping") {
    const response: EngineResponse = {
      id,
      type: "error",
      message: `Unknown request type: ${String(type)}`,
    };
    self.postMessage(response);
    return;
  }

  try {
    await ensureInitialized();
    const version = ping();
    const response: EngineResponse = { id, type: "pong", version };
    self.postMessage(response);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const response: EngineResponse = { id, type: "error", message };
    self.postMessage(response);
  }
});
