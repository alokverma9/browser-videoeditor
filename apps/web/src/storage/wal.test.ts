import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initSync, Engine as WasmEngine } from "../wasm/pkg/ff_wasm.js";
import { StorageDb } from "./idb.js";
import { InMemoryFsDirHandle, OpfsObjectStore } from "./opfs.js";
import { recoverProject, WalManager, type WalStepName } from "./wal.js";

const PROJECT_ID = "0193a1f2-0000-7000-8000-000000000001";
const SEQ_ID = "0193a1f2-0000-7000-8000-000000000002";
const TRACK_ID = "0193a1f2-0000-7000-8000-000000000003";

class SimulatedCrashError extends Error {
  constructor(step: WalStepName) {
    super(`Simulated crash at ${step}`);
    this.name = "SimulatedCrashError";
  }
}

function makeGapOp(gapId: string, duration: number) {
  return {
    op: "insert_gap",
    seq_id: SEQ_ID,
    track_id: TRACK_ID,
    index: 0,
    gap_id: gapId,
    duration,
  };
}

function makeSetupOps() {
  return [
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
}

function makeGapId(n: number): string {
  return `0193a1f2-0000-7000-8000-${String(n).padStart(12, "0")}`;
}

describe("WAL, checkpoints & crash-injection recovery", () => {
  let db: StorageDb;
  let store: OpfsObjectStore;

  beforeAll(() => {
    const wasmPath = resolve(import.meta.dirname, "../wasm/pkg/ff_wasm_bg.wasm");
    initSync({ module: readFileSync(wasmPath) });
  });

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await StorageDb.open(`wal-test-${Math.random().toString(36).slice(2)}`);
    store = new OpfsObjectStore(new InMemoryFsDirHandle());
  });

  afterEach(() => {
    db.close();
  });

  it("recovers identical state across checkpoints and WAL replay", async () => {
    const engine = WasmEngine.createEmpty(PROJECT_ID, "Demo");
    const wal = new WalManager({
      projectId: PROJECT_ID,
      db,
      store,
      checkpointInterval: 3,
    });

    const batches: unknown[][] = [
      makeSetupOps(),
      [makeGapOp(makeGapId(1), 705_600_000)],
      [makeGapOp(makeGapId(2), 705_600_000)],
      [makeGapOp(makeGapId(3), 705_600_000)],
      [makeGapOp(makeGapId(4), 705_600_000)],
    ];

    for (const batch of batches) {
      const res = JSON.parse(engine.dispatch(JSON.stringify(batch), undefined)) as {
        opsHash: string;
      };
      await wal.append(batch, res.opsHash, engine);
    }

    expect(wal.currentCheckpointSeq).toBe(3);
    expect(await store.listWalEntries(PROJECT_ID)).toEqual([4, 5]);

    const recovered = await recoverProject({
      projectId: PROJECT_ID,
      db,
      store,
      loadFromSnapshot: (json) => new WasmEngine(json),
      loadInitial: async () => WasmEngine.createEmpty(PROJECT_ID, "Demo"),
    });

    expect(recovered.checkpointSeq).toBe(3);
    expect(recovered.replayedSeqs).toEqual([4, 5]);
    expect(recovered.skippedCorruptSeqs).toEqual([]);
    expect(recovered.engine.stateHash()).toBe(engine.stateHash());
  });

  const crashSteps: WalStepName[] = [
    "before_wal_write",
    "after_wal_write_before_meta",
    "before_checkpoint_write",
    "after_checkpoint_write_before_meta",
    "after_checkpoint_meta_before_wal_prune",
  ];

  it.each(crashSteps)(
    "recovers with zero loss of flushed ops when crashing at %s",
    async (crashStep) => {
      let crashed = false;
      const engine = WasmEngine.createEmpty(PROJECT_ID, "Demo");
      const wal = new WalManager({
        projectId: PROJECT_ID,
        db,
        store,
        checkpointInterval: 2,
        hooks: {
          onBeforeStep: (step) => {
            if (!crashed && step === crashStep) {
              crashed = true;
              throw new SimulatedCrashError(step);
            }
          },
        },
      });

      // Apply & flush batch 1 (always succeeds before checkpoint interval 2)
      const batch1 = makeSetupOps();
      const res1 = JSON.parse(engine.dispatch(JSON.stringify(batch1), undefined)) as {
        opsHash: string;
      };
      if (crashStep === "before_wal_write" || crashStep === "after_wal_write_before_meta") {
        // Crash happens on batch 1 itself
        await expect(wal.append(batch1, res1.opsHash, engine)).rejects.toThrow(SimulatedCrashError);
        const expectedBeforeCrash =
          crashStep === "before_wal_write"
            ? WasmEngine.createEmpty(PROJECT_ID, "Demo").stateHash()
            : engine.stateHash();

        const recovered = await recoverProject({
          projectId: PROJECT_ID,
          db,
          store,
          loadFromSnapshot: (json) => new WasmEngine(json),
          loadInitial: async () => WasmEngine.createEmpty(PROJECT_ID, "Demo"),
        });
        expect(recovered.engine.stateHash()).toBe(expectedBeforeCrash);
        return;
      }

      await wal.append(batch1, res1.opsHash, engine);

      // Batch 2 triggers checkpoint (interval = 2)
      const batch2 = [makeGapOp(makeGapId(10), 705_600_000)];
      const res2 = JSON.parse(engine.dispatch(JSON.stringify(batch2), undefined)) as {
        opsHash: string;
      };
      await expect(wal.append(batch2, res2.opsHash, engine)).rejects.toThrow(SimulatedCrashError);

      // Both batch1 and batch2 were already written to WAL before checkpoint started,
      // so recovery MUST reproduce the exact state after batch2.
      const recovered = await recoverProject({
        projectId: PROJECT_ID,
        db,
        store,
        loadFromSnapshot: (json) => new WasmEngine(json),
        loadInitial: async () => WasmEngine.createEmpty(PROJECT_ID, "Demo"),
      });
      expect(recovered.engine.stateHash()).toBe(engine.stateHash());
    },
  );
});
