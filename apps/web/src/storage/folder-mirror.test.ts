import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureMirrorPermission,
  mirrorProjectToFolder,
  restoreFromMirrorFolder,
} from "./folder-mirror.js";
import { type ProjectRecord, StorageDb } from "./idb.js";
import { contentHashOf, InMemoryFsDirHandle, OpfsObjectStore } from "./opfs.js";

describe("FolderMirror backup & restore", () => {
  let db: StorageDb;
  let store: OpfsObjectStore;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await StorageDb.open(`mirror-test-${Math.random().toString(36).slice(2)}`);
    store = new OpfsObjectStore(new InMemoryFsDirHandle());
  });

  afterEach(() => {
    db.close();
  });

  it("mirrors objects & commits to disk and restores them into fresh storage", async () => {
    const mirrorRoot = new InMemoryFsDirHandle("backup");
    const snapBytes = new TextEncoder().encode('{"snapshot":1}');
    const snapHash = await contentHashOf(snapBytes);
    await store.putObject("proj-1", snapHash, snapBytes);

    const project: ProjectRecord = {
      projectId: "proj-1",
      name: "Mirror Demo",
      createdAt: 100,
      updatedAt: 200,
      schemaVersion: 1,
      engineVersion: "0.1.0",
      headRef: "refs/heads/main",
    };

    const commit = {
      projectId: "proj-1",
      hash: snapHash,
      parents: [],
      snapshotHash: snapHash,
      opsHash: snapHash,
      message: "v1",
      author: "local",
      committedAt: 200,
      engineVersion: "0.1.0",
      schemaVersion: 1,
    };

    const res = await mirrorProjectToFolder(project, [commit], [snapHash], store, mirrorRoot);
    expect(res).toEqual({ objectsWritten: 1, commitsWritten: 1 });

    // Restore into a fresh DB + OPFS store
    globalThis.indexedDB = new IDBFactory();
    const freshDb = await StorageDb.open(`mirror-restore-${Math.random().toString(36).slice(2)}`);
    const freshStore = new OpfsObjectStore(new InMemoryFsDirHandle());

    const restored = await restoreFromMirrorFolder(mirrorRoot, freshDb, freshStore);
    expect(restored).toEqual({ projectsRestored: 1, objectsRestored: 1 });
    expect((await freshDb.getProject("proj-1"))?.name).toBe("Mirror Demo");
    expect(await freshStore.getObject("proj-1", snapHash)).toEqual(snapBytes);
    freshDb.close();
  });

  it("requests permission re-grant when queryPermission returns prompt", async () => {
    const handle = new InMemoryFsDirHandle("backup") as InMemoryFsDirHandle & {
      queryPermission?: (d: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
      requestPermission?: (d: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
    };
    handle.queryPermission = async () => "prompt";
    handle.requestPermission = async () => "granted";
    expect(await ensureMirrorPermission(handle, true)).toBe(true);

    handle.requestPermission = async () => "denied";
    expect(await ensureMirrorPermission(handle, true)).toBe(false);
  });
});
