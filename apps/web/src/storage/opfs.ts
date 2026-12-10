/**
 * Minimal File System Access / OPFS directory & file handle interfaces so
 * `OpfsObjectStore` works against both `navigator.storage.getDirectory()` and
 * in-memory test doubles.
 */
export interface FsWritableStream {
  write(data: Uint8Array | ArrayBuffer | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

export interface FsFile {
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly size: number;
}

export interface FsFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<FsFile>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<FsWritableStream>;
  move?(destination: FsDirHandle, newName?: string): Promise<void>;
}

export interface FsDirHandle {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, FsDirHandle | FsFileHandle]>;
}

export class ObjectStoreIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObjectStoreIntegrityError";
  }
}

export interface ObjectStore {
  putObject(projectId: string, hash: string, bytes: Uint8Array): Promise<void>;
  getObject(projectId: string, hash: string): Promise<Uint8Array | null>;
  hasObject(projectId: string, hash: string): Promise<boolean>;
  listObjects(projectId: string): Promise<string[]>;
  deleteObject(projectId: string, hash: string): Promise<boolean>;
  writeWalEntry(projectId: string, seq: number, bytes: Uint8Array): Promise<void>;
  readWalEntry(projectId: string, seq: number): Promise<Uint8Array | null>;
  listWalEntries(projectId: string): Promise<number[]>;
  deleteWalEntriesUpTo(projectId: string, maxSeq: number): Promise<void>;
  writeCheckpoint(projectId: string, seq: number, bytes: Uint8Array): Promise<void>;
  readCheckpoint(projectId: string, seq: number): Promise<Uint8Array | null>;
  listCheckpoints(projectId: string): Promise<number[]>;
  deleteProjectData(projectId: string): Promise<void>;
}

const HASH_RE = /^sha256:([0-9a-f]{64})$/;

/**
 * Validates and extracts the 64-char lowercase hex digest from `sha256:<hex>`.
 */
export function parseSha256Hex(hash: string): string {
  const match = HASH_RE.exec(hash);
  if (!match?.[1]) {
    throw new ObjectStoreIntegrityError(`Invalid content hash format: ${hash}`);
  }
  return match[1];
}

/**
 * Computes lowercase hex SHA-256 of `bytes` using Web Crypto.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Computes `sha256:<hex>` content ID for `bytes`.
 */
export async function contentHashOf(bytes: Uint8Array): Promise<string> {
  return `sha256:${await sha256Hex(bytes)}`;
}

function isNotFoundError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "NotFoundError" ||
      ("code" in err && (err as { code?: string }).code === "ENOENT"))
  );
}

/**
 * OPFS-backed implementation of `ObjectStore` following `DATABASE_SCHEMA.md` A.2:
 * - `/projects/<projectId>/objects/<aa>/<bb>/<sha256-hex>`
 * - `/projects/<projectId>/wal/<seq>.ops`
 * - `/projects/<projectId>/checkpoints/<seq>.snapshot`
 *
 * Every write uses a temporary file → verify size (and hash for objects) → rename.
 */
export class OpfsObjectStore implements ObjectStore {
  constructor(private readonly root: FsDirHandle) {}

  static async openBrowser(): Promise<OpfsObjectStore> {
    const root = (await navigator.storage.getDirectory()) as unknown as FsDirHandle;
    return new OpfsObjectStore(root);
  }

  async putObject(projectId: string, hash: string, bytes: Uint8Array): Promise<void> {
    const hex = parseSha256Hex(hash);
    const actualHex = await sha256Hex(bytes);
    if (actualHex !== hex) {
      throw new ObjectStoreIntegrityError(
        `Hash mismatch before write: expected ${hex}, got ${actualHex}`,
      );
    }

    const shardDir = await this.ensureDir([
      "projects",
      projectId,
      "objects",
      hex.slice(0, 2),
      hex.slice(2, 4),
    ]);
    if (await this.fileExists(shardDir, hex)) {
      return;
    }
    await this.writeVerifiedAtomic(shardDir, hex, bytes, hex);
  }

  async getObject(projectId: string, hash: string): Promise<Uint8Array | null> {
    const hex = parseSha256Hex(hash);
    const shardDir = await this.tryGetDir([
      "projects",
      projectId,
      "objects",
      hex.slice(0, 2),
      hex.slice(2, 4),
    ]);
    if (!shardDir) return null;

    const bytes = await this.tryReadFile(shardDir, hex);
    if (!bytes) return null;

    const actualHex = await sha256Hex(bytes);
    if (actualHex !== hex) {
      throw new ObjectStoreIntegrityError(
        `Corrupt object ${hash} in project ${projectId}: got ${actualHex}`,
      );
    }
    return bytes;
  }

  async hasObject(projectId: string, hash: string): Promise<boolean> {
    const hex = parseSha256Hex(hash);
    const shardDir = await this.tryGetDir([
      "projects",
      projectId,
      "objects",
      hex.slice(0, 2),
      hex.slice(2, 4),
    ]);
    if (!shardDir) return false;
    return this.fileExists(shardDir, hex);
  }

  async listObjects(projectId: string): Promise<string[]> {
    const objectsDir = await this.tryGetDir(["projects", projectId, "objects"]);
    if (!objectsDir) return [];
    const hashes: string[] = [];
    for await (const [, aaHandle] of objectsDir.entries()) {
      if (aaHandle.kind !== "directory") continue;
      for await (const [, bbHandle] of aaHandle.entries()) {
        if (bbHandle.kind !== "directory") continue;
        for await (const [name, fileHandle] of bbHandle.entries()) {
          if (fileHandle.kind === "file" && /^[0-9a-f]{64}$/.test(name)) {
            hashes.push(`sha256:${name}`);
          }
        }
      }
    }
    return hashes.sort();
  }

  async deleteObject(projectId: string, hash: string): Promise<boolean> {
    const hex = parseSha256Hex(hash);
    const shardDir = await this.tryGetDir([
      "projects",
      projectId,
      "objects",
      hex.slice(0, 2),
      hex.slice(2, 4),
    ]);
    if (!shardDir) return false;
    try {
      await shardDir.removeEntry(hex);
      return true;
    } catch (err) {
      if (isNotFoundError(err)) return false;
      throw err;
    }
  }

  async writeWalEntry(projectId: string, seq: number, bytes: Uint8Array): Promise<void> {
    const walDir = await this.ensureDir(["projects", projectId, "wal"]);
    await this.writeVerifiedAtomic(walDir, `${seq}.ops`, bytes);
  }

  async readWalEntry(projectId: string, seq: number): Promise<Uint8Array | null> {
    const walDir = await this.tryGetDir(["projects", projectId, "wal"]);
    if (!walDir) return null;
    return this.tryReadFile(walDir, `${seq}.ops`);
  }

  async listWalEntries(projectId: string): Promise<number[]> {
    const walDir = await this.tryGetDir(["projects", projectId, "wal"]);
    if (!walDir) return [];
    const seqs: number[] = [];
    for await (const [name, handle] of walDir.entries()) {
      if (handle.kind === "file" && name.endsWith(".ops") && !name.startsWith(".tmp-")) {
        const parsed = Number.parseInt(name.slice(0, -4), 10);
        if (Number.isInteger(parsed) && parsed >= 0) {
          seqs.push(parsed);
        }
      }
    }
    return seqs.sort((a, b) => a - b);
  }

  async deleteWalEntriesUpTo(projectId: string, maxSeq: number): Promise<void> {
    const walDir = await this.tryGetDir(["projects", projectId, "wal"]);
    if (!walDir) return;
    const seqs = await this.listWalEntries(projectId);
    for (const seq of seqs) {
      if (seq <= maxSeq) {
        await walDir.removeEntry(`${seq}.ops`);
      }
    }
  }

  async writeCheckpoint(projectId: string, seq: number, bytes: Uint8Array): Promise<void> {
    const dir = await this.ensureDir(["projects", projectId, "checkpoints"]);
    await this.writeVerifiedAtomic(dir, `${seq}.snapshot`, bytes);
  }

  async readCheckpoint(projectId: string, seq: number): Promise<Uint8Array | null> {
    const dir = await this.tryGetDir(["projects", projectId, "checkpoints"]);
    if (!dir) return null;
    return this.tryReadFile(dir, `${seq}.snapshot`);
  }

  async listCheckpoints(projectId: string): Promise<number[]> {
    const dir = await this.tryGetDir(["projects", projectId, "checkpoints"]);
    if (!dir) return [];
    const seqs: number[] = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "file" && name.endsWith(".snapshot") && !name.startsWith(".tmp-")) {
        const parsed = Number.parseInt(name.slice(0, -9), 10);
        if (Number.isInteger(parsed) && parsed >= 0) {
          seqs.push(parsed);
        }
      }
    }
    return seqs.sort((a, b) => a - b);
  }

  async deleteProjectData(projectId: string): Promise<void> {
    const projectsDir = await this.tryGetDir(["projects"]);
    if (!projectsDir) return;
    try {
      await projectsDir.removeEntry(projectId, { recursive: true });
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
    }
  }

  private async writeVerifiedAtomic(
    dir: FsDirHandle,
    targetName: string,
    bytes: Uint8Array,
    expectedSha256Hex?: string,
  ): Promise<void> {
    const tmpName = `.tmp-${targetName}-${crypto.randomUUID()}`;
    const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
    try {
      const writable = await tmpHandle.createWritable();
      try {
        await writable.write(bytes);
        await writable.close();
      } catch (err) {
        await writable.abort?.(err);
        throw err;
      }

      // Verify size and optional SHA-256 before renaming.
      const writtenFile = await tmpHandle.getFile();
      if (writtenFile.size !== bytes.byteLength) {
        throw new ObjectStoreIntegrityError(
          `Size mismatch after write to ${tmpName}: expected ${bytes.byteLength}, got ${writtenFile.size}`,
        );
      }
      if (expectedSha256Hex !== undefined) {
        const writtenBytes = new Uint8Array(await writtenFile.arrayBuffer());
        const actualHex = await sha256Hex(writtenBytes);
        if (actualHex !== expectedSha256Hex) {
          throw new ObjectStoreIntegrityError(
            `Digest mismatch after write to ${tmpName}: expected ${expectedSha256Hex}, got ${actualHex}`,
          );
        }
      }

      if (typeof tmpHandle.move === "function") {
        await tmpHandle.move(dir, targetName);
      } else {
        const destHandle = await dir.getFileHandle(targetName, { create: true });
        const destWritable = await destHandle.createWritable();
        await destWritable.write(bytes);
        await destWritable.close();
        await dir.removeEntry(tmpName);
      }
    } catch (err) {
      await dir.removeEntry(tmpName).catch(() => {});
      throw err;
    }
  }

  private async ensureDir(segments: string[]): Promise<FsDirHandle> {
    let cur = this.root;
    for (const seg of segments) {
      cur = await cur.getDirectoryHandle(seg, { create: true });
    }
    return cur;
  }

  private async tryGetDir(segments: string[]): Promise<FsDirHandle | null> {
    let cur = this.root;
    for (const seg of segments) {
      try {
        cur = await cur.getDirectoryHandle(seg, { create: false });
      } catch (err) {
        if (isNotFoundError(err)) return null;
        throw err;
      }
    }
    return cur;
  }

  private async tryReadFile(dir: FsDirHandle, name: string): Promise<Uint8Array | null> {
    try {
      const handle = await dir.getFileHandle(name, { create: false });
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  private async fileExists(dir: FsDirHandle, name: string): Promise<boolean> {
    try {
      await dir.getFileHandle(name, { create: false });
      return true;
    } catch (err) {
      if (isNotFoundError(err)) return false;
      throw err;
    }
  }
}

function makeNotFoundError(name: string): Error {
  const err = new Error(`Entry not found: ${name}`);
  err.name = "NotFoundError";
  return err;
}

/**
 * In-memory `FsDirHandle` implementation for Vitest unit tests and crash-injection harnesses.
 */
export class InMemoryFsDirHandle implements FsDirHandle {
  readonly kind = "directory" as const;
  readonly children = new Map<string, InMemoryFsDirHandle | InMemoryFsFileHandle>();

  constructor(readonly name: string = "") {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsDirHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "directory") {
        throw new Error(`Expected directory at ${name}, found file`);
      }
      return existing;
    }
    if (options?.create) {
      const dir = new InMemoryFsDirHandle(name);
      this.children.set(name, dir);
      return dir;
    }
    throw makeNotFoundError(name);
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "file") {
        throw new Error(`Expected file at ${name}, found directory`);
      }
      return existing;
    }
    if (options?.create) {
      const file = new InMemoryFsFileHandle(name, this);
      this.children.set(name, file);
      return file;
    }
    throw makeNotFoundError(name);
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const existing = this.children.get(name);
    if (!existing) throw makeNotFoundError(name);
    if (existing.kind === "directory" && existing.children.size > 0 && !options?.recursive) {
      throw new Error(`Directory ${name} is not empty`);
    }
    this.children.delete(name);
  }

  async *entries(): AsyncIterableIterator<[string, FsDirHandle | FsFileHandle]> {
    for (const entry of this.children.entries()) {
      yield entry;
    }
  }
}

class InMemoryFsFileHandle implements FsFileHandle {
  readonly kind = "file" as const;
  private data: Uint8Array = new Uint8Array(0);

  constructor(
    public name: string,
    private parent: InMemoryFsDirHandle,
  ) {}

  async getFile(): Promise<FsFile> {
    const copy = new Uint8Array(this.data.byteLength);
    copy.set(this.data);
    return {
      size: copy.byteLength,
      arrayBuffer: async () => copy.buffer,
    };
  }

  async createWritable(): Promise<FsWritableStream> {
    const chunks: Uint8Array[] = [];
    return {
      write: async (chunk) => {
        if (typeof chunk === "string") {
          chunks.push(new TextEncoder().encode(chunk));
        } else if (chunk instanceof ArrayBuffer) {
          chunks.push(new Uint8Array(chunk));
        } else {
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          chunks.push(copy);
        }
      },
      close: async () => {
        const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        this.data = merged;
      },
      abort: async () => {},
    };
  }

  async move(destination: FsDirHandle, newName?: string): Promise<void> {
    if (!(destination instanceof InMemoryFsDirHandle)) {
      throw new Error("InMemoryFsFileHandle.move requires InMemoryFsDirHandle");
    }
    const targetName = newName ?? this.name;
    this.parent.children.delete(this.name);
    this.name = targetName;
    this.parent = destination;
    destination.children.set(targetName, this);
  }
}
