import type { FsDirHandle } from "../storage/opfs.js";

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function isNotFound(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "NotFoundError" ||
      ("code" in err && (err as { code?: string }).code === "ENOENT"))
  );
}

/**
 * OPFS-backed cache for derived media artifacts (waveforms, thumbnail strips, proxies)
 * scoped to `projects/<projectId>/media-cache/`.
 */
export class MediaCacheStore {
  private readonly root: FsDirHandle;

  constructor(root: FsDirHandle) {
    this.root = root;
  }

  private async getCacheDir(
    projectId: string,
    subdir: string,
    create: boolean,
  ): Promise<FsDirHandle | null> {
    try {
      const projects = await this.root.getDirectoryHandle("projects", { create });
      const proj = await projects.getDirectoryHandle(sanitizeKey(projectId), { create });
      const cache = await proj.getDirectoryHandle("media-cache", { create });
      return await cache.getDirectoryHandle(subdir, { create });
    } catch (err) {
      if (!create && isNotFound(err)) return null;
      throw err;
    }
  }

  async putBytes(
    projectId: string,
    subdir: "waveforms" | "thumbnails" | "proxies",
    key: string,
    bytes: Uint8Array,
  ): Promise<void> {
    const dir = await this.getCacheDir(projectId, subdir, true);
    if (!dir) return;
    const safeName = sanitizeKey(key);
    const tmpName = `${safeName}.tmp-${crypto.randomUUID()}`;
    const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
    const writable = await tmpHandle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (err) {
      await writable.abort?.(err);
      throw err;
    }
    if (tmpHandle.move) {
      await tmpHandle.move(dir, safeName);
    } else {
      const target = await dir.getFileHandle(safeName, { create: true });
      const tw = await target.createWritable();
      await tw.write(bytes);
      await tw.close();
      await dir.removeEntry(tmpName);
    }
  }

  async getBytes(
    projectId: string,
    subdir: "waveforms" | "thumbnails" | "proxies",
    key: string,
  ): Promise<Uint8Array | null> {
    const dir = await this.getCacheDir(projectId, subdir, false);
    if (!dir) return null;
    try {
      const handle = await dir.getFileHandle(sanitizeKey(key), { create: false });
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async hasEntry(
    projectId: string,
    subdir: "waveforms" | "thumbnails" | "proxies",
    key: string,
  ): Promise<boolean> {
    const bytes = await this.getBytes(projectId, subdir, key);
    return bytes !== null;
  }

  async deleteEntry(
    projectId: string,
    subdir: "waveforms" | "thumbnails" | "proxies",
    key: string,
  ): Promise<void> {
    const dir = await this.getCacheDir(projectId, subdir, false);
    if (!dir) return;
    try {
      await dir.removeEntry(sanitizeKey(key));
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
}
