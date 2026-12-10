import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DB_VERSION,
  openFrameForgeDb,
  type ProjectRecord,
  RefConflictError,
  StorageDb,
} from "./idb.js";

function makeProject(id: string, updatedAt = 1000): ProjectRecord {
  return {
    projectId: id,
    name: `Project ${id}`,
    createdAt: 1000,
    updatedAt,
    schemaVersion: 1,
    engineVersion: "0.1.0",
    headRef: "refs/heads/main",
  };
}

describe("IndexedDB schema v1 & StorageDb", () => {
  let dbName: string;
  let storage: StorageDb;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    dbName = `frameforge-test-${Math.random().toString(36).slice(2)}`;
    storage = await StorageDb.open(dbName);
  });

  afterEach(() => {
    storage.close();
  });

  it("creates all 10 schema v1 object stores", async () => {
    const raw = await openFrameForgeDb(dbName);
    expect(raw.version).toBe(DB_VERSION);
    expect(Array.from(raw.objectStoreNames).sort()).toEqual([
      "ai_conversations",
      "assets",
      "commits",
      "diagnostics",
      "handles",
      "objects",
      "projects",
      "refs",
      "settings",
      "wal_meta",
    ]);
    raw.close();
  });

  it("creates, lists (by updatedAt desc), and cascades deleteProject", async () => {
    await storage.putProject(makeProject("p1", 100));
    await storage.putProject(makeProject("p2", 300));
    await storage.putProject(makeProject("p3", 200));

    const list = await storage.listProjects();
    expect(list.map((p) => p.projectId)).toEqual(["p2", "p3", "p1"]);

    await storage.putRefCas("p2", "refs/heads/main", "sha256:aaa", null);
    await storage.putWalMeta({
      projectId: "p2",
      lastSeq: 5,
      lastCheckpointSeq: 2,
      lastFlushAt: 500,
    });
    await storage.putAsset({
      projectId: "p2",
      assetId: "a1",
      name: "clip.mp4",
      size: 1024,
      mtime: 10,
      fingerprint: "fp1",
      streams: [],
      codecs: ["avc1"],
      status: "ok",
    });

    await storage.deleteProject("p2");
    expect(await storage.getProject("p2")).toBeUndefined();
    expect(await storage.listRefs("p2")).toEqual([]);
    expect(await storage.getWalMeta("p2")).toBeUndefined();
    expect(await storage.listAssets("p2")).toEqual([]);
  });

  it("enforces compare-and-swap on ref updates", async () => {
    const r1 = await storage.putRefCas("p1", "refs/heads/main", "sha256:111", null);
    expect(r1.version).toBe(1);

    await expect(storage.putRefCas("p1", "refs/heads/main", "sha256:222", null)).rejects.toThrow(
      RefConflictError,
    );

    await expect(storage.putRefCas("p1", "refs/heads/main", "sha256:222", 2)).rejects.toThrow(
      RefConflictError,
    );

    const r2 = await storage.putRefCas("p1", "refs/heads/main", "sha256:222", 1);
    expect(r2.version).toBe(2);
    expect(r2.commitHash).toBe("sha256:222");
  });

  it("commits and updates ref atomically with commitRefUpdateCas", async () => {
    await storage.putProject(makeProject("p1", 100));
    const ref = await storage.commitRefUpdateCas(
      {
        projectId: "p1",
        hash: "sha256:c1",
        parents: [],
        snapshotHash: "sha256:s1",
        opsHash: "sha256:o1",
        message: "Initial commit",
        author: "local",
        committedAt: 999,
        engineVersion: "0.1.0",
        schemaVersion: 1,
      },
      "refs/heads/main",
      null,
    );
    expect(ref.version).toBe(1);
    const commits = await storage.listCommits("p1");
    expect(commits).toHaveLength(1);
    expect(commits[0]?.hash).toBe("sha256:c1");
    const project = await storage.getProject("p1");
    expect(project?.updatedAt).toBe(999);
  });

  it("tracks unclean exits in diagnostics", async () => {
    expect(await storage.incrementUncleanExits()).toBe(1);
    expect(await storage.incrementUncleanExits()).toBe(2);
    await storage.resetUncleanExits();
    expect(await storage.getDiagnostic<number>("unclean_exits")).toBe(0);
  });
});
