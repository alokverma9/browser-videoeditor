import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync, Engine as WasmEngine } from "../wasm/pkg/ff_wasm.js";
import { StorageDb } from "./idb.js";
import { InMemoryFsDirHandle, OpfsObjectStore } from "./opfs.js";
import { recoverProject, WalManager } from "./wal.js";

const PROJECT_ID = "0193a1f2-0000-7000-8000-000000000001";
const SEQ_ID = "0193a1f2-0000-7000-8000-000000000002";
const TRACK_ID = "0193a1f2-0000-7000-8000-000000000003";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s;
  };
}

function uuidFromInt(n: number): string {
  return `0193a1f2-0000-7000-8000-${String(n).padStart(12, "0")}`;
}

describe("WAL property: recovered state >= flushed WAL", () => {
  beforeAll(() => {
    const wasmPath = resolve(import.meta.dirname, "../wasm/pkg/ff_wasm_bg.wasm");
    initSync({ module: readFileSync(wasmPath) });
  });

  it("matches exact stateHash across 15 randomized op sequences and checkpoint intervals", async () => {
    for (let trial = 1; trial <= 15; trial++) {
      globalThis.indexedDB = new IDBFactory();
      const db = await StorageDb.open(`prop-${trial}`);
      const store = new OpfsObjectStore(new InMemoryFsDirHandle());
      const rand = lcg(trial * 997);
      const checkpointInterval = (rand() % 5) + 1;
      const opCount = (rand() % 12) + 3;

      const engine = WasmEngine.createEmpty(PROJECT_ID, "Prop");
      const wal = new WalManager({
        projectId: PROJECT_ID,
        db,
        store,
        checkpointInterval,
      });

      const setupOps = [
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
      ];
      const setupRes = JSON.parse(engine.dispatch(JSON.stringify(setupOps), undefined)) as {
        opsHash: string;
      };
      await wal.append(setupOps, setupRes.opsHash, engine);

      const gapIds: string[] = [];
      for (let i = 0; i < opCount; i++) {
        const gid = uuidFromInt(trial * 100 + i);
        const dur = ((rand() % 5) + 1) * 23_520_000;
        const ops = [
          {
            op: "insert_gap",
            seq_id: SEQ_ID,
            track_id: TRACK_ID,
            index: gapIds.length,
            gap_id: gid,
            duration: dur,
          },
        ];
        gapIds.push(gid);
        const res = JSON.parse(engine.dispatch(JSON.stringify(ops), undefined)) as {
          opsHash: string;
        };
        await wal.append(ops, res.opsHash, engine);
      }

      const expectedHash = engine.stateHash();
      const recovered = await recoverProject({
        projectId: PROJECT_ID,
        db,
        store,
        loadFromSnapshot: (json) => new WasmEngine(json),
        loadInitial: async () => WasmEngine.createEmpty(PROJECT_ID, "Prop"),
      });

      expect(recovered.engine.stateHash()).toBe(expectedHash);
      db.close();
    }
  });
});
