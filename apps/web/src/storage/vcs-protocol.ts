import type { CommitRecord, ObjectIndexRecord, RefRecord, StorageDb } from "./idb";
import type { ProjectLock } from "./lock";
import { contentHashOf, type ObjectStore } from "./opfs";

export const DEFAULT_GC_GRACE_PERIOD_MS = 14 * 24 * 60 * 60 * 1000;

export type CommitProtocolStep =
  | "beforeSnapshotWrite"
  | "afterSnapshotWrite"
  | "beforeOpsWrite"
  | "afterOpsWrite"
  | "beforeCommitWrite"
  | "afterCommitWrite"
  | "beforeIdbTx"
  | "afterIdbTx";

export type FaultInjector = (step: CommitProtocolStep) => void | Promise<void>;

export class CommitProtocolError extends Error {
  constructor(
    public readonly code: "E_VCS_READ_ONLY" | "E_VCS_FAULT" | "E_VCS_CORRUPT",
    message: string,
  ) {
    super(message);
    this.name = "CommitProtocolError";
  }
}

export interface CommitBundleInput {
  projectId: string;
  refName: string;
  expectedRefVersion: number | null;
  parents: string[];
  snapshotBytes: Uint8Array;
  opsBytes: Uint8Array;
  commitBytes: Uint8Array;
  message: string;
  author: string;
  committedAt: number;
  engineVersion: string;
  schemaVersion: number;
}

export interface CommitProtocolResult {
  commitHash: string;
  snapshotHash: string;
  opsHash: string;
  ref: RefRecord;
}

function assertWriterLock(lock?: ProjectLock): void {
  if (lock && lock.currentMode !== "writer") {
    throw new CommitProtocolError(
      "E_VCS_READ_ONLY",
      "Cannot commit or run GC while project lock is not in writer mode.",
    );
  }
}

async function putIndexedObject(
  objectStore: ObjectStore,
  db: StorageDb,
  projectId: string,
  kind: ObjectIndexRecord["kind"],
  bytes: Uint8Array,
  createdAt: number,
): Promise<string> {
  const hash = await contentHashOf(bytes);
  await objectStore.putObject(projectId, hash, bytes);
  await db.putObjectIndex({
    projectId,
    hash,
    kind,
    size: bytes.byteLength,
    createdAt,
  });
  return hash;
}

/**
 * Executes the crash-consistent commit protocol (ARCHITECTURE.md §6):
 * 1. Verify exclusive writer lock
 * 2. Write snapshot, ops, and commit objects to OPFS (temp -> verify -> rename)
 * 3. Atomically insert commit record and advance ref via CAS in one IDB transaction
 */
export async function executeCommitProtocol(
  deps: {
    objectStore: ObjectStore;
    db: StorageDb;
    lock?: ProjectLock;
    injectFault?: FaultInjector;
  },
  input: CommitBundleInput,
): Promise<CommitProtocolResult> {
  assertWriterLock(deps.lock);
  const fault = deps.injectFault;

  await fault?.("beforeSnapshotWrite");
  const snapshotHash = await putIndexedObject(
    deps.objectStore,
    deps.db,
    input.projectId,
    "snapshot",
    input.snapshotBytes,
    input.committedAt,
  );
  await fault?.("afterSnapshotWrite");

  await fault?.("beforeOpsWrite");
  const opsHash = await putIndexedObject(
    deps.objectStore,
    deps.db,
    input.projectId,
    "ops",
    input.opsBytes,
    input.committedAt,
  );
  await fault?.("afterOpsWrite");

  await fault?.("beforeCommitWrite");
  const commitHash = await putIndexedObject(
    deps.objectStore,
    deps.db,
    input.projectId,
    "commit",
    input.commitBytes,
    input.committedAt,
  );
  await fault?.("afterCommitWrite");

  const commitRecord: CommitRecord = {
    projectId: input.projectId,
    hash: commitHash,
    parents: input.parents,
    snapshotHash,
    opsHash,
    message: input.message,
    author: input.author,
    committedAt: input.committedAt,
    engineVersion: input.engineVersion,
    schemaVersion: input.schemaVersion,
  };

  await fault?.("beforeIdbTx");
  const ref = await deps.db.commitRefUpdateCas(
    commitRecord,
    input.refName,
    input.expectedRefVersion,
  );
  await fault?.("afterIdbTx");

  return {
    commitHash,
    snapshotHash,
    opsHash,
    ref,
  };
}

export interface BrowserGcConfig {
  projectId: string;
  nowMs?: number;
  gracePeriodMs?: number;
  extraRoots?: string[];
}

export interface BrowserGcReport {
  reachableCount: number;
  sweptHashes: string[];
  sparedByGraceCount: number;
}

/**
 * Mark-and-sweep GC for a project's OPFS + IDB object store under writer lock.
 * Roots: all IDB refs (heads + workspace), WAL checkpoint refs, and extraRoots.
 */
export async function runProjectGc(
  deps: {
    objectStore: ObjectStore;
    db: StorageDb;
    lock?: ProjectLock;
  },
  config: BrowserGcConfig,
): Promise<BrowserGcReport> {
  assertWriterLock(deps.lock);
  const nowMs = config.nowMs ?? Date.now();
  const gracePeriodMs = config.gracePeriodMs ?? DEFAULT_GC_GRACE_PERIOD_MS;

  const refs = await deps.db.listRefs(config.projectId);
  const commits = await deps.db.listCommits(config.projectId);
  const commitMap = new Map<string, CommitRecord>(commits.map((c) => [c.hash, c]));

  const marked = new Set<string>();
  const stack: string[] = [];

  for (const r of refs) {
    if (!marked.has(r.commitHash)) {
      marked.add(r.commitHash);
      stack.push(r.commitHash);
    }
  }
  for (const extra of config.extraRoots ?? []) {
    if (!marked.has(extra)) {
      marked.add(extra);
      stack.push(extra);
    }
  }

  while (stack.length > 0) {
    const id = stack.pop();
    if (!id) continue;
    const commit = commitMap.get(id);
    if (!commit) continue;
    marked.add(commit.snapshotHash);
    marked.add(commit.opsHash);
    for (const parent of commit.parents) {
      if (!marked.has(parent)) {
        marked.add(parent);
        stack.push(parent);
      }
    }
  }

  const indexRecords = await deps.db.listObjectIndex(config.projectId);
  const createdMap = new Map<string, number>(indexRecords.map((r) => [r.hash, r.createdAt]));
  const storedHashes = await deps.objectStore.listObjects(config.projectId);

  const sweptHashes: string[] = [];
  let sparedByGraceCount = 0;

  for (const hash of storedHashes) {
    if (marked.has(hash)) continue;
    const createdAt = createdMap.get(hash) ?? nowMs;
    if (nowMs - createdAt < gracePeriodMs) {
      sparedByGraceCount += 1;
      continue;
    }
    await deps.objectStore.deleteObject(config.projectId, hash);
    await deps.db.deleteObjectIndex(config.projectId, hash);
    sweptHashes.push(hash);
  }

  return {
    reachableCount: marked.size,
    sweptHashes,
    sparedByGraceCount,
  };
}
