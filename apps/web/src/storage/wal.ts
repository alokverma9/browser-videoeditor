import type { StorageDb, WalMetaRecord } from "./idb.js";
import type { ObjectStore } from "./opfs.js";

export interface WalEntry {
  seq: number;
  ops: unknown[];
  opsHash: string;
  timestamp: number;
}

export interface WalEngineAdapter {
  exportSnapshot(): string;
  applyReplay(opsJson: string): void;
  stateHash(): string;
}

export interface WalHooks {
  onBeforeStep?: (step: WalStepName) => void;
}

export type WalStepName =
  | "before_wal_write"
  | "after_wal_write_before_meta"
  | "before_checkpoint_write"
  | "after_checkpoint_write_before_meta"
  | "after_checkpoint_meta_before_wal_prune";

export interface WalManagerOptions {
  projectId: string;
  db: StorageDb;
  store: ObjectStore;
  checkpointInterval?: number;
  hooks?: WalHooks;
}

const DEFAULT_CHECKPOINT_INTERVAL = 20;

/**
 * Manages append-only WAL entries, periodic snapshot checkpoints, and crash recovery.
 */
export class WalManager {
  readonly projectId: string;
  private readonly db: StorageDb;
  private readonly store: ObjectStore;
  private readonly checkpointInterval: number;
  private readonly hooks: WalHooks | undefined;

  private lastSeq = 0;
  private lastCheckpointSeq = 0;

  constructor(options: WalManagerOptions) {
    this.projectId = options.projectId;
    this.db = options.db;
    this.store = options.store;
    this.checkpointInterval = options.checkpointInterval ?? DEFAULT_CHECKPOINT_INTERVAL;
    this.hooks = options.hooks;
  }

  get currentSeq(): number {
    return this.lastSeq;
  }

  get currentCheckpointSeq(): number {
    return this.lastCheckpointSeq;
  }

  async initFromMeta(): Promise<void> {
    const meta = await this.db.getWalMeta(this.projectId);
    if (meta) {
      this.lastSeq = meta.lastSeq;
      this.lastCheckpointSeq = meta.lastCheckpointSeq;
    }
  }

  /**
   * Appends an already-applied op batch to the WAL and updates `wal_meta`.
   * Triggers a checkpoint when `lastSeq - lastCheckpointSeq >= checkpointInterval`.
   */
  async append(
    ops: unknown[],
    opsHash: string,
    engine?: WalEngineAdapter,
    now = Date.now(),
  ): Promise<number> {
    const nextSeq = this.lastSeq + 1;
    const entry: WalEntry = { seq: nextSeq, ops, opsHash, timestamp: now };
    const bytes = new TextEncoder().encode(JSON.stringify(entry));

    this.hooks?.onBeforeStep?.("before_wal_write");
    await this.store.writeWalEntry(this.projectId, nextSeq, bytes);

    this.hooks?.onBeforeStep?.("after_wal_write_before_meta");
    const meta: WalMetaRecord = {
      projectId: this.projectId,
      lastSeq: nextSeq,
      lastCheckpointSeq: this.lastCheckpointSeq,
      lastFlushAt: now,
    };
    await this.db.putWalMeta(meta);
    this.lastSeq = nextSeq;

    if (engine && this.lastSeq - this.lastCheckpointSeq >= this.checkpointInterval) {
      await this.checkpoint(engine, now);
    }

    return nextSeq;
  }

  /**
   * Writes a full canonical snapshot checkpoint at `lastSeq` and prunes older WAL entries.
   */
  async checkpoint(engine: WalEngineAdapter, now = Date.now()): Promise<number> {
    const seq = this.lastSeq;
    const snapshotBytes = new TextEncoder().encode(engine.exportSnapshot());

    this.hooks?.onBeforeStep?.("before_checkpoint_write");
    await this.store.writeCheckpoint(this.projectId, seq, snapshotBytes);

    this.hooks?.onBeforeStep?.("after_checkpoint_write_before_meta");
    await this.db.putWalMeta({
      projectId: this.projectId,
      lastSeq: seq,
      lastCheckpointSeq: seq,
      lastFlushAt: now,
    });
    this.lastCheckpointSeq = seq;

    this.hooks?.onBeforeStep?.("after_checkpoint_meta_before_wal_prune");
    await this.store.deleteWalEntriesUpTo(this.projectId, seq);

    return seq;
  }
}

export interface RecoveryResult<TEngine extends WalEngineAdapter> {
  engine: TEngine;
  checkpointSeq: number;
  replayedSeqs: number[];
  skippedCorruptSeqs: number[];
}

/**
 * Recovers a project on open from the latest valid OPFS checkpoint + any newer WAL entries.
 */
export async function recoverProject<TEngine extends WalEngineAdapter>(options: {
  projectId: string;
  db: StorageDb;
  store: ObjectStore;
  loadFromSnapshot: (snapshotJson: string) => TEngine;
  loadInitial: () => Promise<TEngine>;
  now?: number;
}): Promise<RecoveryResult<TEngine>> {
  const { projectId, db, store, loadFromSnapshot, loadInitial } = options;
  const now = options.now ?? Date.now();

  const checkpoints = await store.listCheckpoints(projectId);
  let engine: TEngine | null = null;
  let checkpointSeq = 0;

  for (let i = checkpoints.length - 1; i >= 0; i--) {
    const seq = checkpoints[i];
    if (seq === undefined) continue;
    const bytes = await store.readCheckpoint(projectId, seq);
    if (!bytes) continue;
    try {
      const json = new TextDecoder().decode(bytes);
      engine = loadFromSnapshot(json);
      checkpointSeq = seq;
      break;
    } catch {
      // Fall back to an earlier checkpoint if this one is unreadable/corrupt.
    }
  }

  if (!engine) {
    engine = await loadInitial();
    checkpointSeq = 0;
  }

  const walSeqs = await store.listWalEntries(projectId);
  const replayedSeqs: number[] = [];
  const skippedCorruptSeqs: number[] = [];

  for (const seq of walSeqs) {
    if (seq <= checkpointSeq) continue;
    const bytes = await store.readWalEntry(projectId, seq);
    if (!bytes) continue;
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<WalEntry>;
      if (!Array.isArray(parsed.ops)) {
        skippedCorruptSeqs.push(seq);
        continue;
      }
      engine.applyReplay(JSON.stringify(parsed.ops));
      replayedSeqs.push(seq);
    } catch {
      skippedCorruptSeqs.push(seq);
    }
  }

  const lastSeq = replayedSeqs.at(-1) ?? checkpointSeq;
  await db.putWalMeta({
    projectId,
    lastSeq,
    lastCheckpointSeq: checkpointSeq,
    lastFlushAt: now,
  });

  return {
    engine,
    checkpointSeq,
    replayedSeqs,
    skippedCorruptSeqs,
  };
}
