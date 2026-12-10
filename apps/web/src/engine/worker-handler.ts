import {
  ENGINE_PROTOCOL_VERSION,
  type EngineEvent,
  type EngineOutboundMessage,
  type EnginePatchResult,
  EnginePatchResultSchema,
  EngineRequestSchema,
  type EngineResponse,
  type ProjectView,
  ProjectViewSchema,
} from "@frameforge/schemas";

export interface WasmEngineInstance {
  dispatch(opsJson: string, coalesceKey?: string | null): string;
  undo(): string;
  redo(): string;
  view(): string;
  free(): void;
}

export interface WasmBindings {
  ensureInitialized: () => Promise<void>;
  ping: () => string;
  createEmpty: (projectId: string, name: string) => WasmEngineInstance;
  fromProjectJson: (projectJson: string) => WasmEngineInstance;
}

function parseWasmError(err: unknown): { code: string; message: string } {
  if (typeof err === "string") {
    try {
      const parsed = JSON.parse(err) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === "string" && typeof parsed.message === "string") {
        return { code: parsed.code, message: parsed.message };
      }
    } catch {
      // Fall through to generic message
    }
    return { code: "WASM_ERROR", message: err };
  }
  if (err instanceof Error) {
    return { code: "WASM_ERROR", message: err.message };
  }
  return { code: "WASM_ERROR", message: String(err) };
}

function makeErrorResponse(id: string, code: string, message: string): EngineResponse {
  return {
    protocolVersion: ENGINE_PROTOCOL_VERSION,
    kind: "response",
    id,
    type: "error",
    code,
    message,
  };
}

/**
 * Creates a pure message handler for the Engine Worker, decoupled from `self`
 * so it can be unit-tested with mock workers and real WASM bindings.
 */
export function createEngineMessageHandler(
  bindings: WasmBindings,
  postMessage: (msg: EngineOutboundMessage) => void,
) {
  let engine: WasmEngineInstance | null = null;

  const emitEvent = (event: EngineEvent) => {
    postMessage(event);
  };

  const replaceEngine = (next: WasmEngineInstance) => {
    if (engine !== null) {
      engine.free();
    }
    engine = next;
  };

  const requireEngine = (): WasmEngineInstance => {
    if (engine === null) {
      throw JSON.stringify({
        code: "ENGINE_NOT_LOADED",
        message: "No project is currently loaded in the engine.",
      });
    }
    return engine;
  };

  const handleRequest = async (raw: unknown): Promise<void> => {
    const parsed = EngineRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const fallbackId =
        typeof raw === "object" && raw !== null && "id" in raw && typeof raw.id === "string"
          ? raw.id
          : "unknown";
      postMessage(
        makeErrorResponse(
          fallbackId,
          "INVALID_RPC_REQUEST",
          parsed.error.issues.map((i) => i.message).join("; "),
        ),
      );
      return;
    }

    const req = parsed.data;

    try {
      await bindings.ensureInitialized();

      switch (req.type) {
        case "ping": {
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "pong",
            version: bindings.ping(),
          });
          return;
        }
        case "createEmpty": {
          const next = bindings.createEmpty(req.projectId, req.name);
          replaceEngine(next);
          const view: ProjectView = ProjectViewSchema.parse(JSON.parse(next.view()));
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "view",
            view,
          });
          emitEvent({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "event",
            event: "viewUpdated",
            view,
            opsHash: null,
          });
          return;
        }
        case "loadProject": {
          const next = bindings.fromProjectJson(req.projectJson);
          replaceEngine(next);
          const view: ProjectView = ProjectViewSchema.parse(JSON.parse(next.view()));
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "view",
            view,
          });
          emitEvent({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "event",
            event: "viewUpdated",
            view,
            opsHash: null,
          });
          return;
        }
        case "dispatch": {
          const active = requireEngine();
          const rawPatch = active.dispatch(JSON.stringify(req.ops), req.coalesceKey ?? null);
          const result: EnginePatchResult = EnginePatchResultSchema.parse(JSON.parse(rawPatch));
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "patch",
            result,
          });
          if (result.changed) {
            emitEvent({
              protocolVersion: ENGINE_PROTOCOL_VERSION,
              kind: "event",
              event: "viewUpdated",
              view: result.view,
              opsHash: result.opsHash,
            });
          }
          return;
        }
        case "undo": {
          const active = requireEngine();
          const result: EnginePatchResult = EnginePatchResultSchema.parse(
            JSON.parse(active.undo()),
          );
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "patch",
            result,
          });
          if (result.changed) {
            emitEvent({
              protocolVersion: ENGINE_PROTOCOL_VERSION,
              kind: "event",
              event: "viewUpdated",
              view: result.view,
              opsHash: result.opsHash,
            });
          }
          return;
        }
        case "redo": {
          const active = requireEngine();
          const result: EnginePatchResult = EnginePatchResultSchema.parse(
            JSON.parse(active.redo()),
          );
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "patch",
            result,
          });
          if (result.changed) {
            emitEvent({
              protocolVersion: ENGINE_PROTOCOL_VERSION,
              kind: "event",
              event: "viewUpdated",
              view: result.view,
              opsHash: result.opsHash,
            });
          }
          return;
        }
        case "getView": {
          const active = requireEngine();
          const view: ProjectView = ProjectViewSchema.parse(JSON.parse(active.view()));
          postMessage({
            protocolVersion: ENGINE_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "view",
            view,
          });
          return;
        }
      }
    } catch (err: unknown) {
      const { code, message } = parseWasmError(err);
      postMessage(makeErrorResponse(req.id, code, message));
      emitEvent({
        protocolVersion: ENGINE_PROTOCOL_VERSION,
        kind: "event",
        event: "engineError",
        code,
        message,
      });
    }
  };

  return {
    handleRequest,
    dispose: () => {
      if (engine !== null) {
        engine.free();
        engine = null;
      }
    },
  };
}
