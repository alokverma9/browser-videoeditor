import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StorageDb } from "../../storage/idb.js";
import { contentHashOf } from "../../storage/opfs.js";
import { importAssets, relinkAsset, verifyProjectAssetHandles } from "./asset-service.js";
import { streamFileSha256 } from "./sha256-stream.js";

describe("Streaming SHA-256 & Asset Import / Relink", () => {
  let db: StorageDb;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await StorageDb.open(`asset-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(() => {
    db.close();
  });

  it("streaming SHA-256 matches Web Crypto SHA-256 across chunk boundaries", async () => {
    const payload = new Uint8Array(1500);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 31) & 0xff;
    }
    const blob = new Blob([payload]);
    const progressCalls: number[] = [];
    const actual = await streamFileSha256(blob, (hashed) => progressCalls.push(hashed), 256);
    const expected = await contentHashOf(payload);
    expect(actual).toBe(expected);
    expect(progressCalls.at(-1)).toBe(1500);
  });

  it("imports with provisional ID, backfills contentHash, detects missing, and relinks renamed file", async () => {
    const bytes = new TextEncoder().encode("synthetic-video-payload-123456");
    const file = new File([bytes], "clip.mp4", { lastModified: 1000 });
    const handleStore = new Map<string, FileSystemFileHandle>();
    db.putHandle = async (projectId, assetId, handle) => {
      handleStore.set(`${projectId}:${assetId}`, handle);
    };
    db.getHandle = async (projectId, assetId) => handleStore.get(`${projectId}:${assetId}`);
    db.deleteHandle = async (projectId, assetId) => {
      handleStore.delete(`${projectId}:${assetId}`);
    };

    const fakeHandle = {
      kind: "file",
      name: "clip.mp4",
      getFile: async () => file,
    } as unknown as FileSystemFileHandle;

    const { assets, hashingDone } = await importAssets(
      "proj-1",
      [{ file, handle: fakeHandle }],
      db,
    );
    expect(assets).toHaveLength(1);
    const asset = assets[0];
    expect(asset?.contentHash).toBeUndefined();
    expect(asset?.status).toBe("ok");

    await hashingDone;
    const backfilled = await db.getAsset("proj-1", asset?.assetId ?? "");
    expect(backfilled?.contentHash).toBe(await contentHashOf(bytes));

    // Simulate missing handle
    await db.deleteHandle("proj-1", asset?.assetId ?? "");
    const verified = await verifyProjectAssetHandles("proj-1", db);
    expect(verified[0]?.status).toBe("missing");

    // Relink renamed file with same bytes
    const renamedFile = new File([bytes], "clip-renamed.mp4", { lastModified: 2000 });
    const newHandle = {
      kind: "file",
      name: "clip-renamed.mp4",
      getFile: async () => renamedFile,
    } as unknown as FileSystemFileHandle;

    const relinked = await relinkAsset("proj-1", asset?.assetId ?? "", renamedFile, newHandle, db);
    expect(relinked.ok).toBe(true);
    if (relinked.ok) {
      expect(relinked.matchedBy).toBe("contentHash");
      expect(relinked.asset.name).toBe("clip-renamed.mp4");
      expect(relinked.asset.status).toBe("ok");
    }

    // Mismatched file should fail relink
    const wrongFile = new File([new TextEncoder().encode("different")], "wrong.mp4");
    const badRelink = await relinkAsset("proj-1", asset?.assetId ?? "", wrongFile, undefined, db);
    expect(badRelink).toEqual({ ok: false, reason: "mismatch" });
  });
});
