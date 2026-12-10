import { describe, expect, it } from "vitest";
import {
  contentHashOf,
  InMemoryFsDirHandle,
  ObjectStoreIntegrityError,
  OpfsObjectStore,
} from "./opfs.js";

describe("OpfsObjectStore", () => {
  it("stores and retrieves content-addressed objects in sharded directories", async () => {
    const root = new InMemoryFsDirHandle();
    const store = new OpfsObjectStore(root);
    const bytes = new TextEncoder().encode('{"hello":"frameforge"}');
    const hash = await contentHashOf(bytes);

    expect(await store.hasObject("p1", hash)).toBe(false);
    await store.putObject("p1", hash, bytes);
    expect(await store.hasObject("p1", hash)).toBe(true);

    const readBack = await store.getObject("p1", hash);
    expect(readBack).toEqual(bytes);

    // Verify sharded path: projects/p1/objects/<aa>/<bb>/<hex>
    const hex = hash.slice("sha256:".length);
    const projectsDir = await root.getDirectoryHandle("projects");
    const p1Dir = await projectsDir.getDirectoryHandle("p1");
    const objDir = await p1Dir.getDirectoryHandle("objects");
    const aaDir = await objDir.getDirectoryHandle(hex.slice(0, 2));
    const bbDir = await aaDir.getDirectoryHandle(hex.slice(2, 4));
    const fileHandle = await bbDir.getFileHandle(hex);
    expect(fileHandle.name).toBe(hex);
  });

  it("rejects hash mismatches on write and detects corruption on read", async () => {
    const root = new InMemoryFsDirHandle();
    const store = new OpfsObjectStore(root);
    const bytes = new TextEncoder().encode("valid");
    const badHash = `sha256:${"0".repeat(64)}`;

    await expect(store.putObject("p1", badHash, bytes)).rejects.toThrow(ObjectStoreIntegrityError);

    const goodHash = await contentHashOf(bytes);
    await store.putObject("p1", goodHash, bytes);

    // Corrupt the stored file directly
    const hex = goodHash.slice("sha256:".length);
    const shard = await (
      await (
        await (
          await (await root.getDirectoryHandle("projects")).getDirectoryHandle("p1")
        ).getDirectoryHandle("objects")
      ).getDirectoryHandle(hex.slice(0, 2))
    ).getDirectoryHandle(hex.slice(2, 4));
    const handle = await shard.getFileHandle(hex);
    const w = await handle.createWritable();
    await w.write(new TextEncoder().encode("corrupted"));
    await w.close();

    await expect(store.getObject("p1", goodHash)).rejects.toThrow(ObjectStoreIntegrityError);
  });

  it("manages WAL entries and checkpoints in sequence order", async () => {
    const root = new InMemoryFsDirHandle();
    const store = new OpfsObjectStore(root);

    await store.writeWalEntry("p1", 3, new Uint8Array([3]));
    await store.writeWalEntry("p1", 1, new Uint8Array([1]));
    await store.writeWalEntry("p1", 2, new Uint8Array([2]));

    expect(await store.listWalEntries("p1")).toEqual([1, 2, 3]);
    expect(await store.readWalEntry("p1", 2)).toEqual(new Uint8Array([2]));

    await store.deleteWalEntriesUpTo("p1", 2);
    expect(await store.listWalEntries("p1")).toEqual([3]);

    await store.writeCheckpoint("p1", 2, new Uint8Array([9, 9]));
    expect(await store.listCheckpoints("p1")).toEqual([2]);
    expect(await store.readCheckpoint("p1", 2)).toEqual(new Uint8Array([9, 9]));

    await store.deleteProjectData("p1");
    expect(await store.listWalEntries("p1")).toEqual([]);
    expect(await store.listCheckpoints("p1")).toEqual([]);
  });
});
