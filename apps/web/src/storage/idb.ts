import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
  type StoreNames,
} from "idb";

export const DB_NAME = "frameforge";
export const DB_VERSION = 1;

export interface ProjectRecord {
  projectId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  schemaVersion: number;
  engineVersion: string;
  headRef: string;
  cloud?: {
    remoteId: string;
    lastSyncedCommit: string;
  };
}

export interface RefRecord {
  projectId: string;
  refName: string;
  commitHash: string;
  version: number;
}

export interface CommitRecord {
  projectId: string;
  hash: string;
  parents: string[];
  snapshotHash: string;
  opsHash: string;
  message: string;
  author: string;
  committedAt: number;
  engineVersion: string;
  schemaVersion: number;
}

export interface ObjectIndexRecord {
  projectId: string;
  hash: string;
  kind: "snapshot" | "ops" | "commit";
  size: number;
  createdAt: number;
}

export type AssetStatus = "ok" | "missing" | "unsupported";

export interface AssetStreamInfo {
  kind: "video" | "audio" | "subtitle";
  codec: string;
  width?: number;
  height?: number;
  sampleRate?: number;
  channels?: number;
}

export interface AssetRecord {
  projectId: string;
  assetId: string;
  name: string;
  size: number;
  mtime: number;
  fingerprint: string;
  contentHash?: string;
  durationTicks?: number;
  streams: AssetStreamInfo[];
  codecs: string[];
  status: AssetStatus;
}

export interface HandleRecord {
  projectId: string;
  assetId: string;
  handle: FileSystemFileHandle;
}

export interface WalMetaRecord {
  projectId: string;
  lastSeq: number;
  lastCheckpointSeq: number;
  lastFlushAt: number;
}

export interface AiConversationRecord {
  projectId: string;
  convId: string;
  messages: unknown[];
  proposalRefs: string[];
}

export interface KeyValueRecord {
  key: string;
  value: unknown;
}

export interface FrameForgeDB extends DBSchema {
  projects: {
    key: string;
    value: ProjectRecord;
    indexes: { updatedAt: number };
  };
  refs: {
    key: [string, string];
    value: RefRecord;
    indexes: { projectId: string };
  };
  commits: {
    key: [string, string];
    value: CommitRecord;
    indexes: {
      projectId: string;
      project_committedAt: [string, number];
    };
  };
  objects: {
    key: [string, string];
    value: ObjectIndexRecord;
    indexes: {
      project_kind: [string, string];
      createdAt: number;
    };
  };
  assets: {
    key: [string, string];
    value: AssetRecord;
    indexes: {
      projectId: string;
      contentHash: string;
    };
  };
  handles: {
    key: [string, string];
    value: HandleRecord;
  };
  wal_meta: {
    key: string;
    value: WalMetaRecord;
  };
  ai_conversations: {
    key: [string, string];
    value: AiConversationRecord;
    indexes: { projectId: string };
  };
  settings: {
    key: string;
    value: KeyValueRecord;
  };
  diagnostics: {
    key: string;
    value: KeyValueRecord;
  };
}

export class RefConflictError extends Error {
  constructor(projectId: string, refName: string, expected: number | null, actual: number | null) {
    super(
      `Ref CAS conflict for ${projectId}/${refName}: expected version ${String(expected)}, found ${String(actual)}`,
    );
    this.name = "RefConflictError";
  }
}

type UpgradeTx = IDBPTransaction<FrameForgeDB, Array<StoreNames<FrameForgeDB>>, "versionchange">;

type MigrationFn = (db: IDBPDatabase<FrameForgeDB>, tx: UpgradeTx) => void;

const MIGRATIONS: Record<number, MigrationFn> = {
  1: (db) => {
    const projects = db.createObjectStore("projects", { keyPath: "projectId" });
    projects.createIndex("updatedAt", "updatedAt");

    const refs = db.createObjectStore("refs", { keyPath: ["projectId", "refName"] });
    refs.createIndex("projectId", "projectId");

    const commits = db.createObjectStore("commits", { keyPath: ["projectId", "hash"] });
    commits.createIndex("projectId", "projectId");
    commits.createIndex("project_committedAt", ["projectId", "committedAt"]);

    const objects = db.createObjectStore("objects", { keyPath: ["projectId", "hash"] });
    objects.createIndex("project_kind", ["projectId", "kind"]);
    objects.createIndex("createdAt", "createdAt");

    const assets = db.createObjectStore("assets", { keyPath: ["projectId", "assetId"] });
    assets.createIndex("projectId", "projectId");
    assets.createIndex("contentHash", "contentHash");

    db.createObjectStore("handles", { keyPath: ["projectId", "assetId"] });
    db.createObjectStore("wal_meta", { keyPath: "projectId" });

    const aiConversations = db.createObjectStore("ai_conversations", {
      keyPath: ["projectId", "convId"],
    });
    aiConversations.createIndex("projectId", "projectId");

    db.createObjectStore("settings", { keyPath: "key" });
    db.createObjectStore("diagnostics", { keyPath: "key" });
  },
};

/**
 * Opens the `frameforge` IndexedDB database and runs any pending schema migrations.
 */
export async function openFrameForgeDb(
  name: string = DB_NAME,
): Promise<IDBPDatabase<FrameForgeDB>> {
  return openDB<FrameForgeDB>(name, DB_VERSION, {
    upgrade(db, oldVersion, newVersion, transaction) {
      const target = newVersion ?? DB_VERSION;
      for (let v = oldVersion + 1; v <= target; v++) {
        const migrate = MIGRATIONS[v];
        if (migrate) {
          migrate(db, transaction);
        }
      }
    },
  });
}

/**
 * Typed wrapper around IndexedDB stores for FrameForge local persistence.
 */
export class StorageDb {
  constructor(private readonly db: IDBPDatabase<FrameForgeDB>) {}

  static async open(name: string = DB_NAME): Promise<StorageDb> {
    const db = await openFrameForgeDb(name);
    return new StorageDb(db);
  }

  close(): void {
    this.db.close();
  }

  async listProjects(): Promise<ProjectRecord[]> {
    const all = await this.db.getAllFromIndex("projects", "updatedAt");
    return all.reverse();
  }

  async getProject(projectId: string): Promise<ProjectRecord | undefined> {
    return this.db.get("projects", projectId);
  }

  async putProject(project: ProjectRecord): Promise<void> {
    await this.db.put("projects", project);
  }

  async deleteProject(projectId: string): Promise<void> {
    const tx = this.db.transaction(
      [
        "projects",
        "refs",
        "commits",
        "objects",
        "assets",
        "handles",
        "wal_meta",
        "ai_conversations",
      ],
      "readwrite",
    );
    await tx.objectStore("projects").delete(projectId);
    await tx.objectStore("wal_meta").delete(projectId);

    await deleteRangeByPrefix(tx.objectStore("refs"), projectId);
    await deleteRangeByPrefix(tx.objectStore("commits"), projectId);
    await deleteRangeByPrefix(tx.objectStore("objects"), projectId);
    await deleteRangeByPrefix(tx.objectStore("assets"), projectId);
    await deleteRangeByPrefix(tx.objectStore("handles"), projectId);
    await deleteRangeByPrefix(tx.objectStore("ai_conversations"), projectId);

    await tx.done;
  }

  async getRef(projectId: string, refName: string): Promise<RefRecord | undefined> {
    return this.db.get("refs", [projectId, refName]);
  }

  async listRefs(projectId: string): Promise<RefRecord[]> {
    return this.db.getAllFromIndex("refs", "projectId", projectId);
  }

  /**
   * Atomically updates or creates a ref using compare-and-swap on `version`.
   * Pass `expectedVersion = null` when creating a new ref.
   */
  async putRefCas(
    projectId: string,
    refName: string,
    commitHash: string,
    expectedVersion: number | null,
  ): Promise<RefRecord> {
    const tx = this.db.transaction("refs", "readwrite");
    const store = tx.objectStore("refs");
    const existing = await store.get([projectId, refName]);
    const actualVersion = existing?.version ?? null;
    if (actualVersion !== expectedVersion) {
      tx.abort();
      void tx.done.catch(() => {});
      throw new RefConflictError(projectId, refName, expectedVersion, actualVersion);
    }
    const next: RefRecord = {
      projectId,
      refName,
      commitHash,
      version: (expectedVersion ?? 0) + 1,
    };
    await store.put(next);
    await tx.done;
    return next;
  }

  /**
   * Atomically inserts a commit record and advances the target ref with CAS.
   */
  async commitRefUpdateCas(
    commit: CommitRecord,
    refName: string,
    expectedVersion: number | null,
  ): Promise<RefRecord> {
    const tx = this.db.transaction(["commits", "refs", "projects"], "readwrite");
    const refStore = tx.objectStore("refs");
    const existing = await refStore.get([commit.projectId, refName]);
    const actualVersion = existing?.version ?? null;
    if (actualVersion !== expectedVersion) {
      tx.abort();
      void tx.done.catch(() => {});
      throw new RefConflictError(commit.projectId, refName, expectedVersion, actualVersion);
    }
    await tx.objectStore("commits").put(commit);
    const nextRef: RefRecord = {
      projectId: commit.projectId,
      refName,
      commitHash: commit.hash,
      version: (expectedVersion ?? 0) + 1,
    };
    await refStore.put(nextRef);

    const project = await tx.objectStore("projects").get(commit.projectId);
    if (project) {
      await tx.objectStore("projects").put({ ...project, updatedAt: commit.committedAt });
    }
    await tx.done;
    return nextRef;
  }

  async listCommits(projectId: string): Promise<CommitRecord[]> {
    return this.db.getAllFromIndex(
      "commits",
      "project_committedAt",
      IDBKeyRange.bound([projectId, 0], [projectId, Number.MAX_SAFE_INTEGER]),
    );
  }

  async getObjectIndex(projectId: string, hash: string): Promise<ObjectIndexRecord | undefined> {
    return this.db.get("objects", [projectId, hash]);
  }

  async putObjectIndex(record: ObjectIndexRecord): Promise<void> {
    await this.db.put("objects", record);
  }

  async listObjectIndex(projectId: string): Promise<ObjectIndexRecord[]> {
    const all = await this.db.getAll("objects");
    return all.filter((r) => r.projectId === projectId);
  }

  async deleteObjectIndex(projectId: string, hash: string): Promise<void> {
    await this.db.delete("objects", [projectId, hash]);
  }

  async getWalMeta(projectId: string): Promise<WalMetaRecord | undefined> {
    return this.db.get("wal_meta", projectId);
  }

  async putWalMeta(meta: WalMetaRecord): Promise<void> {
    await this.db.put("wal_meta", meta);
  }

  async listAssets(projectId: string): Promise<AssetRecord[]> {
    return this.db.getAllFromIndex("assets", "projectId", projectId);
  }

  async getAsset(projectId: string, assetId: string): Promise<AssetRecord | undefined> {
    return this.db.get("assets", [projectId, assetId]);
  }

  async putAsset(asset: AssetRecord): Promise<void> {
    await this.db.put("assets", asset);
  }

  async findAssetsByContentHash(contentHash: string): Promise<AssetRecord[]> {
    return this.db.getAllFromIndex("assets", "contentHash", contentHash);
  }

  async getHandle(projectId: string, assetId: string): Promise<FileSystemFileHandle | undefined> {
    const row = await this.db.get("handles", [projectId, assetId]);
    return row?.handle;
  }

  async putHandle(projectId: string, assetId: string, handle: FileSystemFileHandle): Promise<void> {
    await this.db.put("handles", { projectId, assetId, handle });
  }

  async deleteHandle(projectId: string, assetId: string): Promise<void> {
    await this.db.delete("handles", [projectId, assetId]);
  }

  async getSetting<T = unknown>(key: string): Promise<T | undefined> {
    const row = await this.db.get("settings", key);
    return row?.value as T | undefined;
  }

  async putSetting(key: string, value: unknown): Promise<void> {
    await this.db.put("settings", { key, value });
  }

  async getDiagnostic<T = unknown>(key: string): Promise<T | undefined> {
    const row = await this.db.get("diagnostics", key);
    return row?.value as T | undefined;
  }

  async putDiagnostic(key: string, value: unknown): Promise<void> {
    await this.db.put("diagnostics", { key, value });
  }

  async incrementUncleanExits(): Promise<number> {
    const tx = this.db.transaction("diagnostics", "readwrite");
    const store = tx.objectStore("diagnostics");
    const current = await store.get("unclean_exits");
    const next = (typeof current?.value === "number" ? current.value : 0) + 1;
    await store.put({ key: "unclean_exits", value: next });
    await tx.done;
    return next;
  }

  async resetUncleanExits(): Promise<void> {
    await this.db.put("diagnostics", { key: "unclean_exits", value: 0 });
  }
}

async function deleteRangeByPrefix(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store: {
    openCursor: (range?: IDBKeyRange) => Promise<{
      key: unknown;
      delete: () => Promise<void>;
      continue: () => Promise<unknown>;
    } | null>;
  },
  projectId: string,
): Promise<void> {
  const range = IDBKeyRange.bound([projectId, ""], [projectId, "\uffff"]);
  let cursor = await store.openCursor(range);
  while (cursor) {
    await cursor.delete();
    cursor = (await cursor.continue()) as typeof cursor;
  }
}
