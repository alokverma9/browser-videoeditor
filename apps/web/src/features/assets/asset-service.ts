import type { AssetRecord, StorageDb } from "../../storage/idb.js";
import { sha256Hex } from "../../storage/opfs.js";
import { streamFileSha256 } from "./sha256-stream.js";

const FINGERPRINT_SLICE_BYTES = 64 * 1024;

export interface ImportedFileInput {
  file: File;
  handle?: FileSystemFileHandle;
}

export interface HashProgress {
  assetId: string;
  bytesHashed: number;
  totalBytes: number;
}

export type HashRunner = (
  assetId: string,
  file: Blob,
  onProgress: (p: HashProgress) => void,
) => Promise<string>;

/**
 * Computes a fast O(1) head+tail+size+mtime fingerprint for provisional IDs and relinking.
 */
export async function computeFileFingerprint(
  file: Blob & { lastModified?: number },
): Promise<string> {
  const size = file.size;
  const head = new Uint8Array(
    await file.slice(0, Math.min(FINGERPRINT_SLICE_BYTES, size)).arrayBuffer(),
  );
  const tailStart = Math.max(0, size - FINGERPRINT_SLICE_BYTES);
  const tail =
    tailStart > 0
      ? new Uint8Array(await file.slice(tailStart, size).arrayBuffer())
      : new Uint8Array(0);

  const header = new TextEncoder().encode(`${size}:${file.lastModified ?? 0}:`);
  const combined = new Uint8Array(header.byteLength + head.byteLength + tail.byteLength);
  combined.set(header, 0);
  combined.set(head, header.byteLength);
  combined.set(tail, header.byteLength + head.byteLength);

  return sha256Hex(combined);
}

/**
 * Default in-process hash runner; browser callers can pass a `HashWorker` runner.
 */
export const inProcessHashRunner: HashRunner = async (assetId, file, onProgress) => {
  return streamFileSha256(file, (bytesHashed, totalBytes) => {
    onProgress({ assetId, bytesHashed, totalBytes });
  });
};

/**
 * Imports files by storing their provisional `AssetRecord` and `FileSystemFileHandle`,
 * then streaming SHA-256 in the background to backfill `contentHash`.
 */
export async function importAssets(
  projectId: string,
  inputs: ImportedFileInput[],
  db: StorageDb,
  options?: {
    hashRunner?: HashRunner;
    onProgress?: (p: HashProgress) => void;
    onBackfill?: (asset: AssetRecord) => void;
  },
): Promise<{ assets: AssetRecord[]; hashingDone: Promise<void> }> {
  const runner = options?.hashRunner ?? inProcessHashRunner;
  const created: AssetRecord[] = [];

  for (const input of inputs) {
    const assetId = crypto.randomUUID();
    const fingerprint = await computeFileFingerprint(input.file);
    const record: AssetRecord = {
      projectId,
      assetId,
      name: input.file.name,
      size: input.file.size,
      mtime: input.file.lastModified,
      fingerprint,
      streams: [],
      codecs: [],
      status: "ok",
    };
    await db.putAsset(record);
    if (input.handle) {
      await db.putHandle(projectId, assetId, input.handle);
    }
    created.push(record);
  }

  const hashingDone = (async () => {
    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      const record = created[i];
      if (!input || !record) continue;
      const contentHash = await runner(record.assetId, input.file, (p) => {
        options?.onProgress?.(p);
      });
      const updated: AssetRecord = { ...record, contentHash };
      await db.putAsset(updated);
      options?.onBackfill?.(updated);
    }
  })();

  return { assets: created, hashingDone };
}

/**
 * Verifies stored `FileSystemFileHandle`s for a project and marks missing files as `missing`.
 */
export async function verifyProjectAssetHandles(
  projectId: string,
  db: StorageDb,
): Promise<AssetRecord[]> {
  const assets = await db.listAssets(projectId);
  const results: AssetRecord[] = [];

  for (const asset of assets) {
    const handle = await db.getHandle(projectId, asset.assetId);
    let ok = false;
    if (handle) {
      try {
        await handle.getFile();
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok && asset.status !== "missing") {
      const updated: AssetRecord = { ...asset, status: "missing" };
      await db.putAsset(updated);
      results.push(updated);
    } else {
      results.push(asset);
    }
  }

  return results;
}

export type RelinkResult =
  | {
      ok: true;
      matchedBy: "contentHash" | "size+mtime+fingerprint" | "size+fingerprint";
      asset: AssetRecord;
    }
  | { ok: false; reason: "mismatch" | "not_found" };

/**
 * Relinks a missing asset to a newly picked `File` + `FileSystemFileHandle`
 * (matching by contentHash, or size+mtime+fingerprint, or size+fingerprint for renamed/moved files).
 */
export async function relinkAsset(
  projectId: string,
  assetId: string,
  candidateFile: File,
  candidateHandle: FileSystemFileHandle | undefined,
  db: StorageDb,
): Promise<RelinkResult> {
  const existing = await db.getAsset(projectId, assetId);
  if (!existing) {
    return { ok: false, reason: "not_found" };
  }

  const candidateFp = await computeFileFingerprint(candidateFile);
  let matchedBy: "contentHash" | "size+mtime+fingerprint" | "size+fingerprint" | null = null;

  if (existing.contentHash) {
    const candidateHash = await streamFileSha256(candidateFile);
    if (candidateHash === existing.contentHash) {
      matchedBy = "contentHash";
    }
  }

  if (!matchedBy && candidateFile.size === existing.size && candidateFp === existing.fingerprint) {
    matchedBy =
      candidateFile.lastModified === existing.mtime ? "size+mtime+fingerprint" : "size+fingerprint";
  }

  if (!matchedBy) {
    return { ok: false, reason: "mismatch" };
  }

  const updated: AssetRecord = {
    ...existing,
    name: candidateFile.name,
    mtime: candidateFile.lastModified,
    fingerprint: candidateFp,
    status: "ok",
  };
  await db.putAsset(updated);
  if (candidateHandle) {
    await db.putHandle(projectId, assetId, candidateHandle);
  }
  return { ok: true, matchedBy, asset: updated };
}
