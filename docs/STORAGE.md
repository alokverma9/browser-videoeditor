# STORAGE — Local Persistence & Crash Safety

> **Status:** Implemented in Phase 4 (`apps/web/src/storage/`, `apps/web/src/features/assets/`). See [DATABASE_SCHEMA](DATABASE_SCHEMA.md) Part A for the exact IndexedDB store table and OPFS directory tree.

---

## 1. Storage Architecture Overview

FrameForge stores all project state locally on the user's device using two complementary browser stores:

1. **IndexedDB (`frameforge`, v1)** via `StorageDb` (`apps/web/src/storage/idb.ts`):
   - Stores structured indexes, compare-and-swap (CAS) refs, commit metadata, asset records, `FileSystemFileHandle` references, WAL metadata (`wal_meta`), AI conversations, settings, and diagnostics (`unclean_exits`).
   - **Never stores media bytes.**
   - Every ref update (`putRefCas`, `commitRefUpdateCas`) runs inside a single IndexedDB readwrite transaction with CAS on `version`.

2. **Origin Private File System (OPFS)** via `OpfsObjectStore` (`apps/web/src/storage/opfs.ts`):
   - Stores immutable content-addressed objects (`/projects/<projectId>/objects/<aa>/<bb>/<sha256-hex>`), append-only WAL entries (`/projects/<projectId>/wal/<seq>.ops`), and periodic snapshot checkpoints (`/projects/<projectId>/checkpoints/<seq>.snapshot`).
   - **Atomic write protocol:** every write targets a `.tmp-<name>-<uuid>` file, verifies byte length (and SHA-256 digest for content-addressed objects) after closing, and atomically renames (`FileSystemFileHandle.move`) into place. Failed or interrupted writes leave only `.tmp-*` files that are ignored during recovery.

---

## 2. Single-Writer Web Lock & Multi-Tab Takeover

- `ProjectLock` (`apps/web/src/storage/lock.ts`) acquires an exclusive Web Lock named `ff:project:<projectId>` using `navigator.locks.request(..., { mode: "exclusive", ifAvailable: true })`.
- If the lock is already held by another tab, the new tab transitions to `read-only` mode, displays `ReadOnlyBanner`, and disables mutating actions.
- **Explicit takeover ("Edit here instead"):** after user confirmation, the read-only tab sends `{ type: "takeover-request", projectId, senderTabId }` over `BroadcastChannel("ff:project-lock:<projectId>")` and requests the exclusive lock. The writer tab flushes pending WAL entries, releases its lock, and transitions itself to `read-only`.

---

## 3. Write-Ahead Log (WAL), Checkpoints & Crash Recovery

- **Autosave (`AutosaveScheduler`):** queues dispatched op batches and flushes them to OPFS within `<= 1000 ms` (default `300–400 ms` debounce, `1000 ms` max wait) and on `pagehide`/`beforeunload`/lock-yield. Consecutive write failures surface `E_STORAGE_WRITE` in `StorageStatusChip` with a backup prompt.
- **WAL Append (`WalManager.append`):**
  1. Write `{ seq, ops, opsHash, timestamp }` atomically to `wal/<seq>.ops`.
  2. Update `wal_meta` in IndexedDB (`lastSeq`, `lastFlushAt`).
- **Checkpoints & Compaction (`WalManager.checkpoint`):**
  1. Export canonical snapshot JSON (`WasmEngine.exportSnapshot()`).
  2. Write atomically to `checkpoints/<seq>.snapshot`.
  3. Update `wal_meta.lastCheckpointSeq = seq` in IndexedDB.
  4. Delete WAL entries with `seq <= lastCheckpointSeq`.
- **Recovery on Open (`recoverProject`):**
  1. Scan `checkpoints/` in descending sequence order; load the newest valid checkpoint (falling back to earlier checkpoints or initial state if corrupt).
  2. Scan `wal/` in ascending sequence order for `seq > checkpointSeq` and replay each valid batch onto the engine.
  3. Synchronize `wal_meta` in IndexedDB.

---

## 4. Asset Handles, Streaming Hash & Relink

- **Reference-in-place (ADR-0010):** media files are never copied into OPFS or IndexedDB. `importAssets` stores an `AssetRecord` and `FileSystemFileHandle` in IndexedDB.
- **Provisional ID & Fingerprinting:** each imported file gets a UUIDv4/v7 `assetId` and an O(1) `fingerprint` (SHA-256 of `size:mtime:` + first 64 KiB + last 64 KiB) so editing can begin immediately.
- **Streaming SHA-256 (`hash.worker.ts` / `sha256-stream.ts`):** hashes the file in 1 MiB chunks with O(1) memory, reports progress, and backfills `contentHash` (`sha256:<hex>`) on `AssetRecord`.
- **Relink (`relinkAsset`):** if a handle becomes unreadable (`status: "missing"`), the user can pick the moved or renamed file. Matching checks `contentHash` first, then `size + mtime + fingerprint`, then `size + fingerprint`.

---

## 5. Quota Guards, Folder Mirror & Safe Mode

- **Persistent storage & headroom guard (`quota.ts`):** calls `navigator.storage.persist()` on project creation and blocks imports/proxies with `E_STORAGE_FULL` when `navigator.storage.estimate()` headroom is `< 2x` the requested size.
- **Folder Mirror (`folder-mirror.ts`):** writes `<projectId>/project.json`, `commits/<hex>.json`, and verified `objects/<aa>/<bb>/<hex>` to a user-selected directory (`showDirectoryPicker`), with `queryPermission`/`requestPermission` re-grant and full verified restore (`restoreFromMirrorFolder`).
- **Safe Mode (`safe-mode.ts`):** increments `diagnostics.unclean_exits` on session open and resets it to `0` on clean exit (`pagehide`/`beforeunload`). After `>= 2` consecutive unclean exits, the editor opens in Safe Mode without auto-loading media or decoders.
