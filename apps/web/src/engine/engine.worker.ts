import { ENGINE_PROTOCOL_VERSION } from "@frameforge/schemas";
import init, { Engine, ping } from "../wasm/pkg/ff_wasm.js";
import { createEngineMessageHandler, type WasmBindings } from "./worker-handler.js";

let readyPromise: Promise<void> | null = null;

function ensureInitialized(): Promise<void> {
  if (readyPromise === null) {
    const promise = init().then(() => undefined);
    readyPromise = promise;
    return promise;
  }
  return readyPromise;
}

const bindings: WasmBindings = {
  ensureInitialized,
  ping,
  createEmpty: (projectId, name) => Engine.createEmpty(projectId, name),
  fromProjectJson: (projectJson) => new Engine(projectJson),
};

const handler = createEngineMessageHandler(bindings, (msg) => {
  self.postMessage(msg);
});

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  void handler.handleRequest(event.data);
});

void ensureInitialized()
  .then(() => {
    self.postMessage({
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      kind: "event",
      event: "ready",
      version: ping(),
    });
  })
  .catch((err: unknown) => {
    self.postMessage({
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      kind: "event",
      event: "engineError",
      code: "WASM_INIT_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
  });
