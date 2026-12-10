import { demuxMedia } from "./demux.js";
import { MediaDemuxError } from "./limits.js";
import { MEDIA_PROTOCOL_VERSION, MediaRequestSchema, type MediaResponse } from "./rpc.js";

/**
 * Stateless handler for Media Worker RPC messages.
 * Separated from `DedicatedWorkerGlobalScope` so it can be unit-tested in Node/Vitest.
 */
export class MediaWorkerHandler {
  async handleMessage(raw: unknown): Promise<MediaResponse> {
    const parsed = MediaRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const id =
        typeof raw === "object" && raw !== null && "id" in raw && typeof raw.id === "string"
          ? raw.id
          : "unknown";
      return {
        protocolVersion: MEDIA_PROTOCOL_VERSION,
        kind: "response",
        id,
        type: "error",
        code: "INVALID_REQUEST",
        message: parsed.error.issues[0]?.message ?? "Invalid media worker request",
      };
    }

    const req = parsed.data;
    try {
      switch (req.type) {
        case "ping":
          return {
            protocolVersion: MEDIA_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "pong",
            ready: true,
          };
        case "demux": {
          const result = await demuxMedia(req.file, req.limits);
          return {
            protocolVersion: MEDIA_PROTOCOL_VERSION,
            kind: "response",
            id: req.id,
            type: "demuxed",
            result,
          };
        }
      }
    } catch (err) {
      if (err instanceof MediaDemuxError) {
        return {
          protocolVersion: MEDIA_PROTOCOL_VERSION,
          kind: "response",
          id: req.id,
          type: "error",
          code: err.code,
          message: err.message,
        };
      }
      return {
        protocolVersion: MEDIA_PROTOCOL_VERSION,
        kind: "response",
        id: req.id,
        type: "error",
        code: "MEDIA_WORKER_ERROR",
        message: err instanceof Error ? err.message : "Unknown media worker error",
      };
    }
  }
}
