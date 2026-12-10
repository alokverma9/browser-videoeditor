import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutosaveScheduler } from "./autosave.js";
import { StorageDb } from "./idb.js";
import {
  checkStorageHeadroom,
  dismissSiteDataWarning,
  requestPersistentStorage,
  shouldShowSiteDataWarning,
} from "./quota.js";
import { enterSessionSafeModeCheck, markSessionCleanExit } from "./safe-mode.js";

describe("AutosaveScheduler", () => {
  it("flushes within <= 1s and retries on failure without dropping items", async () => {
    vi.useFakeTimers();
    let shouldFail = true;
    const written: unknown[] = [];

    const scheduler = new AutosaveScheduler({
      flushDelayMs: 300,
      maxWaitMs: 1000,
      writeBatch: async (items) => {
        if (shouldFail) {
          throw new Error("Disk full");
        }
        written.push(...items);
      },
    });

    scheduler.enqueue({ ops: [{ op: "test" }], opsHash: "sha256:1" });
    expect(scheduler.getSnapshot().pendingCount).toBe(1);

    await vi.advanceTimersByTimeAsync(350);
    expect(scheduler.getSnapshot().state).toBe("error");
    expect(scheduler.getSnapshot().consecutiveFailures).toBe(1);
    expect(scheduler.getSnapshot().pendingCount).toBe(1);

    shouldFail = false;
    await scheduler.flush();
    expect(scheduler.getSnapshot().state).toBe("saved");
    expect(scheduler.getSnapshot().pendingCount).toBe(0);
    expect(written).toHaveLength(1);

    scheduler.dispose();
    vi.useRealTimers();
  });
});

describe("Quota guards & site data warning", () => {
  let db: StorageDb;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await StorageDb.open(`quota-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(() => {
    db.close();
  });

  it("blocks when headroom < 2x requested size and allows when >= 2x", async () => {
    const mockStorage = {
      persist: async () => true,
      persisted: async () => false,
      estimate: async () => ({ usage: 800, quota: 1000 }), // 200 headroom
    };

    expect(await requestPersistentStorage(mockStorage)).toBe(true);

    const blocked = await checkStorageHeadroom(150, mockStorage); // needs 300
    expect(blocked).toEqual({
      ok: false,
      code: "E_STORAGE_FULL",
      headroom: 200,
      required: 300,
    });

    const allowed = await checkStorageHeadroom(100, mockStorage); // needs 200
    expect(allowed).toEqual({ ok: true, headroom: 200 });
  });

  it("tracks pre-import site data warning dismissal", async () => {
    const mockStorage = { persisted: async () => false };
    expect(await shouldShowSiteDataWarning(db, mockStorage)).toBe(true);
    await dismissSiteDataWarning(db);
    expect(await shouldShowSiteDataWarning(db, mockStorage)).toBe(false);
  });
});

describe("Safe mode unclean_exits counter", () => {
  let db: StorageDb;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await StorageDb.open(`safemode-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(() => {
    db.close();
  });

  it("enters safe mode after 2 consecutive unclean exits and resets on clean exit", async () => {
    const s1 = await enterSessionSafeModeCheck(db);
    expect(s1.safeMode).toBe(false);
    expect(s1.uncleanExits).toBe(1);

    // Crash #1 (no clean exit)
    const s2 = await enterSessionSafeModeCheck(db);
    expect(s2.safeMode).toBe(false);
    expect(s2.uncleanExits).toBe(2);

    // Crash #2 (no clean exit) -> 3rd open enters safe mode!
    const s3 = await enterSessionSafeModeCheck(db);
    expect(s3.safeMode).toBe(true);

    // Clean exit resets counter
    await markSessionCleanExit(db);
    const s4 = await enterSessionSafeModeCheck(db);
    expect(s4.safeMode).toBe(false);
    expect(s4.uncleanExits).toBe(1);
  });
});
