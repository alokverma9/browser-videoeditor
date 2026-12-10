# VERSION_CONTROL — FrameForge

> Content-addressed version control model for FrameForge timelines (`crates/ff-vcs`, `apps/web/src/storage/vcs-protocol.ts`).

## 1. Content-Addressed Objects

Every VCS object is serialized to **RFC 8785 JCS** canonical UTF-8 bytes and hashed with **SHA-256** (`sha256:<64 lowercase hex>`):

- **`Snapshot`**: `{ schema_version, project }` — complete deterministic `ff-timeline` project state.
- **`OpsBatch`**: `{ schema_version, ops[] }` — canonical list of edit operations since the parent commit.
- **`Commit`**: `{ parents[], snapshot_hash, ops_hash, author, message, engine_version, schema_version, committed_at_ms }`.

## 2. Refs & Compare-and-Swap (CAS)

Refs are stored in IndexedDB (`refs` object store, key `[projectId, refName]`) with a monotonically increasing `version` counter:

- **`refs/heads/<branch>`**: Immutable commit history head for `<branch>` (default `refs/heads/main`).
- **`refs/workspace/<branch>`**: Auto-saved working state pointer for `<branch>` so switching branches never discards edits (ADR-0009).

Every ref update uses `compare_and_swap(expected_version, new_commit)` inside a single IndexedDB `readwrite` transaction. Stale writes fail with `E_VCS_REF_CONFLICT` / `RefConflictError`.

## 3. Crash-Consistent Commit Protocol

Executed exclusively while holding the project's Web Lock (`ff:project:<id>` in `writer` mode):

1. Write `Snapshot`, `OpsBatch`, and `Commit` bytes to OPFS (`/projects/<id>/objects/<aa>/<bb>/<hex>`) via temp file → size + SHA-256 verification → atomic rename, and record metadata in IDB `objects`.
2. In **one IndexedDB `readwrite` transaction** (`commitRefUpdateCas`), insert the `commits` row, advance `refs` with CAS on `version`, and update `projects.updatedAt`.

If a crash occurs at any step before the IDB transaction commits, the ref is untouched and any unreferenced OPFS objects are reclaimed by GC after the grace period.

## 4. Log, Restore, Revert & Structural Diff

- **Log walk**: Priority-queue traversal by `committed_at_ms` descending (tie-broken by `ContentId`).
- **Restore**: Loads the target commit's `Snapshot`, runs in-memory schema migration (`read_project`) and invariant checks, and updates the active workspace ref via CAS. The UI offers an **Undo** toast to return to the pre-restore snapshot.
- **Revert**: Loads the target commit's `OpsBatch`, computes exact inverse operations against its parent state, applies them atomically to the `Engine`, and creates a new commit.
- **Structural Diff v1**: Matches sequences, tracks, and items by `UUIDv7` ID, reporting `SequenceAdded/Removed`, `TrackAdded/Removed`, `ItemAdded/Removed/Moved/Trimmed`, and `ItemPropertyChanged`. Large edits exceeding a threshold are aggregated into per-track summaries (`aggregate_diff`).

## 5. Garbage Collection (GC)

Mark-and-sweep GC runs only under the exclusive writer lock:

- **Roots**: All `refs/heads/*`, `refs/workspace/*`, WAL checkpoints, and extra pinned roots (e.g. open AI proposals).
- **Grace period**: Objects younger than **14 days** (`DEFAULT_GC_GRACE_PERIOD_MS`) are never swept, protecting in-flight writes.
