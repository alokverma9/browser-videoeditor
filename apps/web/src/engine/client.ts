import {
  ENGINE_PROTOCOL_VERSION,
  type EngineEvent,
  EngineOutboundMessageSchema,
  type EnginePatchResult,
  type EngineRequest,
  type EngineResponse,
  type Op,
  type ProjectView,
} from "@frameforge/schemas";

export interface WorkerPort {
  postMessage: (message: unknown) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<unknown>) => void) => void;
  removeEventListener: (type: "message", listener: (event: MessageEvent<unknown>) => void) => void;
  terminate: () => void;
}

export class EngineRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EngineRpcError";
    this.code = code;
  }
}

type PendingRequest = {
  resolve: (response: EngineResponse) => void;
  reject: (err: Error) => void;
};

type EngineRequestPayload =
  | { type: "ping" }
  | { type: "createEmpty"; projectId: string; name: string }
  | { type: "loadProject"; projectJson: string }
  | { type: "dispatch"; ops: Op[]; coalesceKey?: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "getView" };

/** Typed RPC client for communicating with the Engine Worker. */
export class EngineClient {
  private readonly worker: WorkerPort;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly eventListeners = new Set<(event: EngineEvent) => void>();
  private nextId = 1;
  private disposed = false;

  private readonly onMessage = (event: MessageEvent<unknown>) => {
    const parsed = EngineOutboundMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    const msg = parsed.data;
    if (msg.kind === "event") {
      for (const listener of this.eventListeners) {
        listener(msg);
      }
      return;
    }

    const entry = this.pending.get(msg.id);
    if (!entry) {
      return;
    }
    this.pending.delete(msg.id);
    if (msg.type === "error") {
      entry.reject(new EngineRpcError(msg.code, msg.message));
    } else {
      entry.resolve(msg);
    }
  };

  constructor(worker: WorkerPort) {
    this.worker = worker;
    this.worker.addEventListener("message", this.onMessage);
  }

  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private request(payload: EngineRequestPayload): Promise<EngineResponse> {
    if (this.disposed) {
      return Promise.reject(new EngineRpcError("CLIENT_DISPOSED", "EngineClient is disposed"));
    }
    const id = `req-${this.nextId++}`;
    const message: EngineRequest = {
      ...payload,
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      id,
    };

    return new Promise<EngineResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(message);
    });
  }

  async ping(): Promise<string> {
    const resp = await this.request({ type: "ping" });
    if (resp.type !== "pong") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected pong, got ${resp.type}`);
    }
    return resp.version;
  }

  async createEmpty(projectId: string, name: string): Promise<ProjectView> {
    const resp = await this.request({ type: "createEmpty", projectId, name });
    if (resp.type !== "view") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected view, got ${resp.type}`);
    }
    return resp.view;
  }

  async loadProject(projectJson: string): Promise<ProjectView> {
    const resp = await this.request({ type: "loadProject", projectJson });
    if (resp.type !== "view") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected view, got ${resp.type}`);
    }
    return resp.view;
  }

  async dispatch(ops: Op[], coalesceKey?: string): Promise<EnginePatchResult> {
    const payload: EngineRequestPayload =
      coalesceKey !== undefined
        ? { type: "dispatch", ops, coalesceKey }
        : { type: "dispatch", ops };
    const resp = await this.request(payload);
    if (resp.type !== "patch") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected patch, got ${resp.type}`);
    }
    return resp.result;
  }

  async undo(): Promise<EnginePatchResult> {
    const resp = await this.request({ type: "undo" });
    if (resp.type !== "patch") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected patch, got ${resp.type}`);
    }
    return resp.result;
  }

  async redo(): Promise<EnginePatchResult> {
    const resp = await this.request({ type: "redo" });
    if (resp.type !== "patch") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected patch, got ${resp.type}`);
    }
    return resp.result;
  }

  async getView(): Promise<ProjectView> {
    const resp = await this.request({ type: "getView" });
    if (resp.type !== "view") {
      throw new EngineRpcError("UNEXPECTED_RESPONSE", `Expected view, got ${resp.type}`);
    }
    return resp.view;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.worker.removeEventListener("message", this.onMessage);
    for (const entry of this.pending.values()) {
      entry.reject(new EngineRpcError("CLIENT_DISPOSED", "EngineClient was disposed"));
    }
    this.pending.clear();
    this.eventListeners.clear();
    this.worker.terminate();
  }
}
