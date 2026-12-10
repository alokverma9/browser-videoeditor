import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openFrameForgeDb, RefConflictError, StorageDb } from "./idb";
import { InMemoryBroadcastHub, InMemoryLockManager, ProjectLock } from "./lock";
import { InMemoryFsDirHandle, OpfsObjectStore } from "./opfs";
import {
  CommitProtocolError,
  type CommitProtocolStep,
  DEFAULT_GC_GRACE_PERIOD_MS,
  executeCommitProtocol,
  runProjectGc,
} from "./vcs-protocol";

const encoder = new TextEncoder();

describe("VCS commit protocol & GC", () => {
  let db: StorageDb;
  let objectStore: OpfsObjectStore;
  const projectId = "0193a5a0-0000-7000-8000-000000000001";

  beforeEach(async () => {
    const raw = await openFrameForgeDb(`ff-vcs-test-${crypto.randomUUID()}`);
    db = new StorageDb(raw);
    objectStore = new OpfsObjectStore(new InMemoryFsDirHandle("root"));
    await db.putProject({
      projectId,
      name: "VCS Test",
      createdAt: 1000,
      updatedAt: 1000,
      schemaVersion: 1,
      engineVersion: "0.1.0",
      headRef: "refs/heads/main",
    });
  });

  afterEach(() => {
    db.close();
  });

  it("executes full commit protocol and rejects stale CAS", async () => {
    const res1 = await executeCommitProtocol(
      { objectStore, db },
      {
        projectId,
        refName: "refs/heads/main",
        expectedRefVersion: null,
        parents: [],
        snapshotBytes: encoder.encode('{"snap":1}'),
        opsBytes: encoder.encode('{"ops":[]}'),
        commitBytes: encoder.encode('{"commit":1}'),
        message: "Initial",
        author: "local",
        committedAt: 1000,
        engineVersion: "0.1.0",
        schemaVersion: 1,
      },
    );

    expect(res1.ref.version).toBe(1);
    expect(await objectStore.hasObject(projectId, res1.snapshotHash)).toBe(true);
    expect(await objectStore.hasObject(projectId, res1.opsHash)).toBe(true);
    expect(await objectStore.hasObject(projectId, res1.commitHash)).toBe(true);

    // Stale expectedRefVersion = null must fail with RefConflictError
    await expect(
      executeCommitProtocol(
        { objectStore, db },
        {
          projectId,
          refName: "refs/heads/main",
          expectedRefVersion: null,
          parents: [res1.commitHash],
          snapshotBytes: encoder.encode('{"snap":2}'),
          opsBytes: encoder.encode('{"ops":[1]}'),
          commitBytes: encoder.encode('{"commit":2}'),
          message: "Second",
          author: "local",
          committedAt: 2000,
          engineVersion: "0.1.0",
          schemaVersion: 1,
        },
      ),
    ).rejects.toThrow(RefConflictError);

    // Ref still points to res1
    const head = await db.getRef(projectId, "refs/heads/main");
    expect(head?.commitHash).toBe(res1.commitHash);
  });

  it("injects failure at every protocol step without corrupting refs or existing commits", async () => {
    const base = await executeCommitProtocol(
      { objectStore, db },
      {
        projectId,
        refName: "refs/heads/main",
        expectedRefVersion: null,
        parents: [],
        snapshotBytes: encoder.encode('{"snap":"base"}'),
        opsBytes: encoder.encode('{"ops":"base"}'),
        commitBytes: encoder.encode('{"commit":"base"}'),
        message: "Base",
        author: "local",
        committedAt: 1000,
        engineVersion: "0.1.0",
        schemaVersion: 1,
      },
    );

    const steps: CommitProtocolStep[] = [
      "beforeSnapshotWrite",
      "afterSnapshotWrite",
      "beforeOpsWrite",
      "afterOpsWrite",
      "beforeCommitWrite",
      "afterCommitWrite",
      "beforeIdbTx",
      "afterIdbTx",
    ];

    for (const failStep of steps) {
      await expect(
        executeCommitProtocol(
          {
            objectStore,
            db,
            injectFault: (step) => {
              if (step === failStep) {
                throw new Error(`injected-fault:${failStep}`);
              }
            },
          },
          {
            projectId,
            refName: "refs/heads/main",
            expectedRefVersion: 1,
            parents: [base.commitHash],
            snapshotBytes: encoder.encode(`{"snap":"${failStep}"}`),
            opsBytes: encoder.encode(`{"ops":"${failStep}"}`),
            commitBytes: encoder.encode(`{"commit":"${failStep}"}`),
            message: `Fail at ${failStep}`,
            author: "local",
            committedAt: 2000,
            engineVersion: "0.1.0",
            schemaVersion: 1,
          },
        ),
      ).rejects.toThrow(`injected-fault:${failStep}`);

      const head = await db.getRef(projectId, "refs/heads/main");
      if (failStep === "afterIdbTx") {
        // IDB transaction already committed before afterIdbTx fault
        expect(head?.version).toBe(2);
        // Reset back for remaining assertions if needed
        break;
      } else {
        expect(head?.version).toBe(1);
        expect(head?.commitHash).toBe(base.commitHash);
      }
    }
  });

  it("blocks commit and GC when ProjectLock is read-only", async () => {
    const locks = new InMemoryLockManager();
    const hub = new InMemoryBroadcastHub();
    const writerLock = new ProjectLock({
      projectId,
      tabId: "tab-writer",
      locks,
      createChannel: (name) => hub.createChannel(name),
    });
    const readerLock = new ProjectLock({
      projectId,
      tabId: "tab-reader",
      locks,
      createChannel: (name) => hub.createChannel(name),
    });

    await writerLock.acquire();
    await readerLock.acquire();
    expect(readerLock.currentMode).toBe("read-only");

    await expect(
      executeCommitProtocol(
        { objectStore, db, lock: readerLock },
        {
          projectId,
          refName: "refs/heads/main",
          expectedRefVersion: null,
          parents: [],
          snapshotBytes: encoder.encode("{}"),
          opsBytes: encoder.encode("[]"),
          commitBytes: encoder.encode("{}"),
          message: "Blocked",
          author: "local",
          committedAt: 1000,
          engineVersion: "0.1.0",
          schemaVersion: 1,
        },
      ),
    ).rejects.toThrow(CommitProtocolError);

    await expect(
      runProjectGc({ objectStore, db, lock: readerLock }, { projectId }),
    ).rejects.toThrow(CommitProtocolError);

    await writerLock.close();
    await readerLock.close();
  });

  it("sweeps old unreachable objects and spares in-flight objects within grace period (race test)", async () => {
    const keep = await executeCommitProtocol(
      { objectStore, db },
      {
        projectId,
        refName: "refs/heads/main",
        expectedRefVersion: null,
        parents: [],
        snapshotBytes: encoder.encode('{"keep":true}'),
        opsBytes: encoder.encode('{"ops":"keep"}'),
        commitBytes: encoder.encode('{"commit":"keep"}'),
        message: "Keep",
        author: "local",
        committedAt: 1000,
        engineVersion: "0.1.0",
        schemaVersion: 1,
      },
    );

    // Simulate an old orphaned snapshot written 20 days ago
    const oldOrphanBytes = encoder.encode('{"oldOrphan":true}');
    const nowMs = 20 * 24 * 60 * 60 * 1000;
    await objectStore
      .putObject(
        projectId,
        "sha256:6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
        encoder.encode("1"),
      )
      .catch(() => {});
    const oldHash = await (await import("./opfs")).contentHashOf(oldOrphanBytes);
    await objectStore.putObject(projectId, oldHash, oldOrphanBytes);
    await db.putObjectIndex({
      projectId,
      hash: oldHash,
      kind: "snapshot",
      size: oldOrphanBytes.byteLength,
      createdAt: 1000,
    });

    // Simulate an in-flight commit object written 1 second ago (not yet linked to any ref)
    const freshBytes = encoder.encode('{"freshInFlight":true}');
    const freshHash = await (await import("./opfs")).contentHashOf(freshBytes);
    await objectStore.putObject(projectId, freshHash, freshBytes);
    await db.putObjectIndex({
      projectId,
      hash: freshHash,
      kind: "snapshot",
      size: freshBytes.byteLength,
      createdAt: nowMs - 1000,
    });

    const report = await runProjectGc(
      { objectStore, db },
      { projectId, nowMs, gracePeriodMs: DEFAULT_GC_GRACE_PERIOD_MS },
    );

    expect(report.reachableCount).toBe(3);
    expect(report.sweptHashes).toContain(oldHash);
    expect(report.sparedByGraceCount).toBeGreaterThanOrEqual(1);
    expect(await objectStore.hasObject(projectId, keep.commitHash)).toBe(true);
    expect(await objectStore.hasObject(projectId, oldHash)).toBe(false);
    expect(await objectStore.hasObject(projectId, freshHash)).toBe(true);
  });
});
