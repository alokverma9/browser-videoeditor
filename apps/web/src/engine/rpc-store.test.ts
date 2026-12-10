import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENGINE_PROTOCOL_VERSION } from "@frameforge/schemas";
import { beforeAll, describe, expect, it } from "vitest";
import { Engine, initSync, ping } from "../wasm/pkg/ff_wasm.js";
import { EngineClient, type EngineRpcError, type WorkerPort } from "./client.js";
import {
  connectEngineClient,
  selectCanRedo,
  selectCanUndo,
  selectLastError,
  selectProjectName,
  selectRevision,
  selectSequenceById,
  selectSequences,
  useProjectStore,
} from "./store.js";
import { createEngineMessageHandler } from "./worker-handler.js";

const PROJECT_ID = "0193a1f2-0000-7000-8000-000000000001";
const SEQ_ID = "0193a1f2-0000-7000-8000-000000000002";
const TRACK_ID = "0193a1f2-0000-7000-8000-000000000003";
const GAP_ID = "0193a1f2-0000-7000-8000-000000000004";

beforeAll(() => {
  const wasmPath = resolve(import.meta.dirname, "../wasm/pkg/ff_wasm_bg.wasm");
  initSync({ module: readFileSync(wasmPath) });
});

function createMockWorkerPort(): { port: WorkerPort; emitReady: () => void } {
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();

  const emit = (data: unknown) => {
    const evt = { data } as MessageEvent<unknown>;
    for (const listener of listeners) {
      listener(evt);
    }
  };

  const handler = createEngineMessageHandler(
    {
      ensureInitialized: async () => undefined,
      ping,
      createEmpty: (projectId, name) => Engine.createEmpty(projectId, name),
      fromProjectJson: (projectJson) => new Engine(projectJson),
    },
    emit,
  );

  const port: WorkerPort = {
    postMessage: (msg) => {
      void handler.handleRequest(msg);
    },
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
    terminate: () => {
      handler.dispose();
      listeners.clear();
    },
  };

  return {
    port,
    emitReady: () =>
      emit({
        protocolVersion: ENGINE_PROTOCOL_VERSION,
        kind: "event",
        event: "ready",
        version: ping(),
      }),
  };
}

describe("EngineClient RPC + ProjectStore", () => {
  it("drives createEmpty -> dispatch -> undo -> redo and updates Zustand store", async () => {
    useProjectStore.getState()._reset();
    const { port, emitReady } = createMockWorkerPort();
    const client = new EngineClient(port);
    const disconnect = connectEngineClient(client);

    try {
      emitReady();
      expect(useProjectStore.getState().status).toBe("ready");
      expect(useProjectStore.getState().engineVersion).toBe("frameforge-engine/0.1.0");

      const version = await client.ping();
      expect(version).toBe("frameforge-engine/0.1.0");

      await client.createEmpty(PROJECT_ID, "RPC Test");
      expect(selectProjectName(useProjectStore.getState())).toBe("RPC Test");
      expect(selectRevision(useProjectStore.getState())).toBe(0);
      expect(selectCanUndo(useProjectStore.getState())).toBe(false);

      await client.dispatch([
        {
          op: "create_sequence",
          seq_id: SEQ_ID,
          settings: {
            name: "Main",
            timebase: { num: 30, den: 1 },
            width: 1920,
            height: 1080,
          },
        },
        {
          op: "add_track",
          seq_id: SEQ_ID,
          track_id: TRACK_ID,
          kind: "video",
          name: "V1",
          index: 0,
        },
        {
          op: "insert_gap",
          seq_id: SEQ_ID,
          track_id: TRACK_ID,
          index: 0,
          gap_id: GAP_ID,
          duration: 705_600_000,
        },
      ]);

      const afterDispatch = useProjectStore.getState();
      expect(selectRevision(afterDispatch)).toBe(1);
      expect(selectSequences(afterDispatch)).toHaveLength(1);
      expect(selectSequenceById(SEQ_ID)(afterDispatch)?.duration).toBe(705_600_000);
      expect(selectCanUndo(afterDispatch)).toBe(true);
      expect(selectCanRedo(afterDispatch)).toBe(false);

      await client.undo();
      const afterUndo = useProjectStore.getState();
      expect(selectSequences(afterUndo)).toHaveLength(0);
      expect(selectCanUndo(afterUndo)).toBe(false);
      expect(selectCanRedo(afterUndo)).toBe(true);

      await client.redo();
      expect(selectSequences(useProjectStore.getState())).toHaveLength(1);
    } finally {
      disconnect();
      client.dispose();
    }
  });

  it("rejects invalid RPC requests and propagates structured EngineRpcError", async () => {
    useProjectStore.getState()._reset();
    const { port } = createMockWorkerPort();
    const client = new EngineClient(port);
    const disconnect = connectEngineClient(client);

    try {
      await expect(client.getView()).rejects.toMatchObject({
        name: "EngineRpcError",
        code: "ENGINE_NOT_LOADED",
      } satisfies Partial<EngineRpcError>);
      expect(selectLastError(useProjectStore.getState())?.code).toBe("ENGINE_NOT_LOADED");
    } finally {
      disconnect();
      client.dispose();
    }
  });
});
