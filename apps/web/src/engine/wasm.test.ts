import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Engine, initSync, ping } from "../wasm/pkg/ff_wasm.js";

const PROJECT_ID = "0193a1f2-0000-7000-8000-000000000001";
const SEQ_ID = "0193a1f2-0000-7000-8000-000000000002";
const TRACK_ID = "0193a1f2-0000-7000-8000-000000000003";
const GAP_ID = "0193a1f2-0000-7000-8000-000000000004";

beforeAll(() => {
  const wasmPath = resolve(import.meta.dirname, "../wasm/pkg/ff_wasm_bg.wasm");
  const wasmBytes = readFileSync(wasmPath);
  initSync({ module: wasmBytes });
});

describe("ff-wasm engine", () => {
  it("loads the compiled WASM module and responds to ping", () => {
    expect(ping()).toBe("frameforge-engine/0.1.0");
  });

  it("creates an empty project, dispatches ops, and supports undo/redo", () => {
    const engine = Engine.createEmpty(PROJECT_ID, "Smoke");
    try {
      const initialHash = engine.stateHash();
      expect(engine.canUndo()).toBe(false);
      expect(engine.canRedo()).toBe(false);

      const opsJson = JSON.stringify([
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

      const patch = JSON.parse(engine.dispatch(opsJson)) as {
        changed: boolean;
        view: { revision: number; sequences: Array<{ duration: number }> };
      };
      expect(patch.changed).toBe(true);
      expect(patch.view.revision).toBe(1);
      expect(patch.view.sequences[0]?.duration).toBe(705_600_000);
      expect(engine.canUndo()).toBe(true);

      const undone = JSON.parse(engine.undo()) as {
        changed: boolean;
        view: { stateHash: string; sequences: unknown[] };
      };
      expect(undone.changed).toBe(true);
      expect(undone.view.stateHash).toBe(initialHash);
      expect(undone.view.sequences).toHaveLength(0);
      expect(engine.canRedo()).toBe(true);

      const redone = JSON.parse(engine.redo()) as {
        changed: boolean;
        view: { sequences: unknown[] };
      };
      expect(redone.changed).toBe(true);
      expect(redone.view.sequences).toHaveLength(1);
    } finally {
      engine.free();
    }
  });

  it("maps engine errors to structured JSON codes", () => {
    const engine = Engine.createEmpty(PROJECT_ID, "Errors");
    try {
      let caught: unknown;
      try {
        engine.dispatch("[]");
      } catch (err) {
        caught = err;
      }
      expect(typeof caught).toBe("string");
      const parsed = JSON.parse(caught as string) as { code: string; message: string };
      expect(parsed.code).toBe("OP_EMPTY_BATCH");
    } finally {
      engine.free();
    }
  });
});
