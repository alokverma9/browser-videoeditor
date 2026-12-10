import type { WorkerPort } from "../engine/client.js";
import type { DemuxResult } from "./demux.js";
import type { DemuxLimitsOverrides } from "./limits.js";
import {
  MEDIA_PROTOCOL_VERSION,
  type MediaRequest,
  type MediaResponse,
  MediaResponseSchema,
} from "./rpc.js";

export class MediaRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MediaRpcError";
    this.code = code;
  }
}

type Pending = {
  resolve: (resp: MediaResponse) => void;
  reject: (err: Error) => void;
};

type MediaRequestPayload =
  | { type: "ping" }
  | { type: "demux"; file: Blob; limits?: DemuxLimitsOverrides };

/** Typed RPC client for communicating with the Media Worker. */
export class MediaClient {
  private readonly worker: WorkerPort;
  private readonly pending = new Map<string, Pending>();
  private nextId = 1;
  private disposed = false;

  private readonly onMessage = (event: MessageEvent<unknown>) => {
    const parsed = MediaResponseSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    const msg = parsed.data;
    const entry = this.pending.get(msg.id);
    if (!entry) {
      return;
    }
    this.pending.delete(msg.id);
    if (msg.type === "error") {
      entry.reject(new MediaRpcError(msg.code, msg.message));
    } else {
      entry.resolve(msg);
    }
  };

  constructor(worker: WorkerPort) {
    this.worker = worker;
    this.worker.addEventListener("message", this.onMessage);
  }

  private request(payload: MediaRequestPayload): Promise<MediaResponse> {
    if (this.disposed) {
      return Promise.reject(new MediaRpcError("CLIENT_DISPOSED", "MediaClient is disposed"));
    }
    const id = `media-req-${this.nextId++}`;
    const msg: MediaRequest = {
      ...payload,
      protocolVersion: MEDIA_PROTOCOL_VERSION,
      id,
    };
    return new Promise<MediaResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(msg);
    });
  }

  async ping(): Promise<boolean> {
    const resp = await this.request({ type: "ping" });
    if (resp.type !== "pong") {
      throw new MediaRpcError("UNEXPECTED_RESPONSE", `Expected pong, got ${resp.type}`);
    }
    return resp.ready;
  }

  async demux(file: Blob, limits?: DemuxLimitsOverrides): Promise<DemuxResult> {
    const resp = await this.request(
      limits ? { type: "demux", file, limits } : { type: "demux", file },
    );
    if (resp.type !== "demuxed") {
      throw new MediaRpcError("UNEXPECTED_RESPONSE", `Expected demuxed, got ${resp.type}`);
    }
    return resp.result;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.terminate();
    for (const entry of this.pending.values()) {
      entry.reject(new MediaRpcError("CLIENT_DISPOSED", "MediaClient disposed"));
    }
    this.pending.clear();
  }
}
