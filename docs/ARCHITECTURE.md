# ARCHITECTURE — FrameForge

> Source of truth for structure and data flow. If code and this doc disagree, **stop and raise it** (A2) — do not silently pick one. Rationale for each major choice is in [DECISIONS](DECISIONS.md).

## 1. System context

```mermaid
flowchart LR
  subgraph Browser["Browser (desktop Chrome/Edge)"]
    UI["React UI<br/>(main thread)"]
    ENG["Engine Worker<br/>Rust/WASM: timeline, ops, vcs"]
    MED["Media Worker<br/>demux · decode · WebGPU compose · encode"]
    HASH["Hash Worker<br/>streaming SHA-256"]
    STO[("IndexedDB + OPFS")]
    FS[("User media files<br/>FileSystemFileHandle")]
  end
  API["API Worker (Hono)<br/>Cloudflare Workers"]
  PG[("Postgres")]
  OBJ[("R2 / MinIO")]
  LLM["LLM provider"]
  UI <-->|"typed RPC (versioned)"| ENG
  UI <--> MED
  ENG <--> STO
  MED --> FS
  HASH --> FS
  UI -.->|"text-only AI context (BYOK)"| LLM
  UI -.->|"opt-in sync / hosted AI"| API
  API --> PG
  API -->|"presigned URLs"| OBJ
  API -.-> LLM
```

Solid = always local. Dashed = opt-in network paths (see [SECURITY](SECURITY.md) §6 data-flow table).

## 2. Repository layout

```
frameforge/
├── AGENTS.md  README.md  LICENSE  CHANGELOG.md
├── Cargo.toml  rust-toolchain.toml  deny.toml
├── package.json  pnpm-workspace.yaml  biome.json
├── lefthook.yml  commitlint.config.cjs  cliff.toml
├── docker-compose.dev.yml  .env.example
├── crates/
│   ├── ff-timeline/   # pure logic: time, ids, model, canonical encoding, migrations,
│   │                  #   invariants, edit primitives, undo/redo, limits
│   ├── ff-vcs/        # objects, commits, refs, diff, merge, gc (storage-agnostic trait)
│   └── ff-wasm/       # thin wasm-bindgen façade; NO business logic
├── apps/
│   ├── web/           # Vite SPA
│   │   └── src/{app,routes,features/{editor,timeline,preview,assets,ai,vcs,account,landing},
│   │            engine,storage,media,gpu,audio,ui,lib}
│   └── api/           # Hono Worker
│       └── src/{index.ts,routes,middleware,db,services,llm,storage}  + drizzle/
├── packages/schemas/  # Zod schemas shared by web+api (API DTOs, AI intents/plan, project import)
├── docs/              # public docs (this folder)
├── scripts/           # build-wasm.sh, dev helpers, fixture generators
├── fixtures/          # small CC0 media + golden hash vectors (≤ 5 MB total)
└── .github/           # workflows, PR template, dependabot
```

**Crate policy:** start with 3 crates. Splitting `ff-timeline` (e.g. `ff-ops`, `ff-format`) requires an ADR and must be justified by compile-time or ownership pain, not aesthetics.

## 3. Thread and ownership model

| Context | Owns | Never does |
|---|---|---|
| **Main thread (React)** | DOM, input, panels, read-only `ProjectView` projection, UI-only state (selection, zoom, panel layout) | decode, hash, parse media, mutate project state |
| **Engine Worker (WASM)** | **The project state** (persistent/immutable structures), op application, undo/redo, VCS, commit protocol, storage I/O | touch the DOM, call the network |
| **Media Worker(s)** | demux, decoder pool, frame cache, WebGPU compositor (`OffscreenCanvas`), encoder, muxer | change project state |
| **Hash Worker** | streaming SHA-256 of imported files | anything else |
| **AI-local Worker** | Whisper inference, VAD helpers | network |

- **Rust owns state (ADR-0003).** UI sends **intents** (op batches); Engine returns **patches** to `ProjectView`. Zustand holds the projection — it is never a second source of truth.
- **RPC:** typed, versioned message protocol (`protocolVersion` in every message). Transfer `VideoFrame`/`ArrayBuffer` by ownership transfer, not copy.
- **No WASM threads / SharedArrayBuffer in v1 (ADR-0019).** Parallelism = multiple workers.
- A single **Web Lock** (`ff:project:<id>`) is held by the tab that owns a project; other tabs open read-only (ADR-0011).

## 4. Project model (`ff-timeline`)

```
Project { schema_version, id, name, assets: Map<AssetId, AssetRef>, sequences: Vec<Sequence>, settings }
Sequence { id, name, timebase: Ticks/s, width, height, tracks: Vec<Track> }
Track { id, kind: Video|Audio|Caption, items: Vec<Item>, flags }          // ordered
Item  = Clip { id, asset_id, source_range: Range<Tick>, duration: Tick, props } | Gap { id, duration }
props = transform, opacity, crop, gain, effects[], …   (fixed-point values only)
```

**Rules (non-negotiable):**
1. **Positions are derived.** A track is an ordered list of items with durations; an item's start = sum of previous durations (ADR-0007). A ripple edit changes one item, not hundreds.
2. **Time = `i64` ticks** at a fixed high-resolution tick rate that divides common frame and audio rates exactly (ADR-0004). Source times are expressed in the *source's* timebase and converted with checked rational math. Audio trims are sample-accurate.
3. **IDs are UUIDv7, minted by the caller and stored inside the op** (ADR-0005). Replaying an op log reproduces identical IDs. No counters, no RNG in the engine.
4. **No floats in persisted or hashed state.** Use fixed-point (e.g. parts-per-million) or rationals (ADR-0006).
5. **Variants (YouTube vs. Reels) are sequences** inside one project sharing the asset pool; VCS branches are for history and alternatives of a project, not for derived formats (ADR-0008).
6. **Limits** (enforced on load/import/API): max sequences 32, tracks/sequence 64, items/track 20 000, effects/clip 32, project JSON ≤ 32 MB, nesting depth ≤ 16. Values in `ff-timeline::limits`.

### 4.1 Invariants (checked after every transaction, merge, import)
- Items on a track have non-negative durations; no overlaps are representable (structure prevents it).
- Every `Clip.asset_id` exists in `assets` (or is flagged *missing*, never dangling silently).
- `source_range` lies within the asset's known duration (when known).
- IDs unique within the project.
- Caption items only on Caption tracks; audio-only items not on Video tracks unless linked.
- Sequence dimensions/timebase > 0.
A violation **rejects the whole transaction**.

### 4.2 Canonical encoding and hashing
- Objects are serialized with **RFC 8785 JCS**, then hashed with **SHA-256** → content ID `sha256:<64 hex>`.
- Schema migration **never rewrites history** (ADR-0006): stored objects keep their original `schema_version`; readers upgrade in memory (v1→vN chain). New commits write the current version. Each schema version has a fixture in `fixtures/schema/` and a golden-hash test.

## 5. Edit pipeline

1. UI builds an **op batch** (`Vec<Op>`, caller-minted IDs, coordinates relative to the current revision).
2. Engine clones the persistent state (O(1) structural sharing), applies ops sequentially, runs invariants.
3. On success: swap state pointer, push **one** undo entry (inverse batch), append the batch to the **WAL**, emit a `ProjectView` patch. On any error: discard the clone — nothing changed.
4. All engine functions return `Result`. A panic is a bug; the worker is restartable from the last WAL checkpoint.

Primitives and inverses: [API_SPEC](API_SPEC.md) Appendix A. UI gestures (drag/trim) hold transient UI state and dispatch **one** op on pointer-up so each gesture is one undo entry.

## 6. Persistence and crash safety

**Browser stores** (details: [DATABASE_SCHEMA](DATABASE_SCHEMA.md) Part A):
- IndexedDB `frameforge`: project index, refs, commit index, asset records, file handles, settings, AI conversations.
- OPFS: `projects/<id>/{objects,wal,proxies,exports-tmp}`, `cache/{thumbs,waveforms,models}`.
- Media: **referenced in place** via `FileSystemFileHandle` (ADR-0010); relink by size + mtime + head/tail fingerprint, then by content hash.

**Working state vs commits.** Autosave appends op batches to the **WAL** (fsync-style flush every ≤ 1 s or N ops) and writes periodic **checkpoints** (compaction). A **commit** is a user-visible, named, immutable snapshot + op batch.

**Commit protocol (ADR-0011)** — executed under the project's exclusive Web Lock:
1. Write objects to OPFS temp names → 2. verify size+hash → 3. finalize (rename) →
4. **One IndexedDB transaction** inserts the commit row and moves the ref with compare-and-swap on the expected parent.
Startup recovery scans for objects newer than the last ref update and for incomplete WAL tails.

**GC:** mark-and-sweep under the exclusive lock only; roots = refs, workspace refs, checkpoints, open proposals; never delete objects younger than the grace period (default 14 days).

**Dirty working tree (ADR-0009):** each branch has an auto-saved *workspace ref*; switching branches never discards edits. Commits contain `snapshot_hash` **and** `ops_hash` so cherry-pick, revert and "why did the AI do this" have data.

**Quota guard:** `navigator.storage.persist()` at first project; block imports/proxy generation when `estimate()` headroom < 2× requested size; one-click **folder mirror** (`showDirectoryPicker`) writes every commit to real disk.

## 7. Media pipeline

`File` → **Hash Worker** (streaming SHA-256; editing starts immediately under a provisional asset ID = random UUID + size + mtime + fingerprint; content hash backfilled) → **Media Worker**: demux (ADR-0013) → codec probe (`VideoDecoder.isConfigSupported`) → PTS-based timestamps normalised to the sequence timebase (VFR safe) → proxy generation (short-GOP, ≤ 540p) in the background → waveform + thumbnail strips cached in OPFS.

**Playback/preview:** decoder pool with a hard budget and eviction; decoded-frame LRU bounded by GPU memory budget; the **audio clock is master**, video frames are scheduled against it. Scrubbing uses proxies when available.

**Compositor (ADR-0012):** one WebGPU pipeline used by *preview and export*. If WebGPU is unavailable → unsupported screen (no divergent fallback).

**Export:** same compositor → WebCodecs encode → streaming mux to `FileSystemWritableFileStream` (or OPFS then move). Render in GOP-aligned segments with checkpoints (resumable). Holds Wake Lock + Web Lock. Offline audio mix with sample-accurate edits.

## 8. Version control (`ff-vcs`)

- Objects: `Snapshot` (project canonical bytes, possibly split per sequence), `OpsBatch`, `Commit {parents[], snapshot_hash, ops_hash, author, message, engine_version, schema_version, time}`. IDs are content hashes.
- Storage-agnostic `ObjectStore` trait; implementations: in-memory (tests), OPFS-backed (via JS bridge), remote (sync).
- **Diff:** structural, item-sequence-aware (matches by ID; reports *split/trim/move/ripple* semantically; aggregates large AI edits into range summaries).
- **Merge (P12):** merge-base via virtual-base strategy for criss-cross histories; three-way merge over item lists keyed by ID + per-property merge; **post-merge invariant check — failures become conflicts**; auto-merge only for provably independent changes; restricted to identical sequence settings.
- Timeline of phases: history/restore (P8) → branches/compare (P9) → merge (P12).

## 9. AI architecture

```
user prompt ─▶ context builder (timeline summary + transcript slice; filenames/metadata stripped;
                              wrapped as UNTRUSTED data)
            ─▶ LlmProvider (BYOK browser-direct | hosted proxy)  → returns INTENTS (JSON, schema-validated)
            ─▶ Expander (engine, deterministic): runs local analysis once (silence ranges, cuts, caption timing)
                          → concrete PRIMITIVE ops (coordinates relative to base_rev)
            ─▶ Risk classifier (engine) → class per op batch
            ─▶ Proposal { base_rev, ops_hash, risk, analysis_results }
            ─▶ Approval UI generated from OPS by deterministic code (never from model text)
            ─▶ user approves → apply as ONE transaction → one undo step → optional commit
```

- Stale handling: proposal carries `base_rev`; on drift, **auto-rebase** if touched clip IDs/ranges are disjoint, else invalidate with a reason. One open proposal per project; others queue.
- Model-authored text (captions, overlays) is always shown literally in the approval UI.
- Limits: ≤ 200 ops/proposal, ≤ 3 revise loops, token/credit caps ([SECURITY](SECURITY.md) §5).

## 10. Backend (P13) and sync

- API is a thin Hono Worker; **authorization is app-level on every query** (`owner_id`/`project_id` scoping) with Postgres RLS as optional defense-in-depth.
- **Sync protocol:** client sends a *commit manifest* (all object hashes) → server answers the *missing set* from the `objects` table (one query) → client uploads via presigned URLs (size/hash conditions) → `finalize` verifies sizes/states and **moves the ref with `expected_old_head` CAS**; mismatch → `409` → client pulls, merges, pushes.
- Dedup is **tenant-scoped** (`{owner_id}/{hash}`), never global (ADR-0020).
- Media sync is opt-in with quotas; default sync = project objects only.

## 11. Cross-cutting

| Concern | Approach |
|---|---|
| Error model | Rust `thiserror` enums → stable error codes → UI messages ([CONTENT](CONTENT.md)); API uses RFC 9457 `problem+json` |
| Logging | `tracing` (engine), structured JSON logs (API); **no PII, no transcripts, no filenames** |
| Diagnostics | "Copy diagnostics" bundle: engine/schema version, codec matrix, op-log tail, storage estimate, no media/text |
| Crash loops | IDB `unclean_exits` counter → **safe mode** (no auto-load of media/decoders) after 2 consecutive unclean exits |
| Feature flags | compile-time Cargo features + a typed `flags` module; no remote flag service |
| Config | `.env.example` lists every variable; validated with Zod at startup |

## 12. Third-party services (all free-tier, all optional until their phase)

| Service | Used for | Phase | Fallback |
|---|---|---|---|
| Cloudflare Workers/R2 | API + object storage | P13 local (MinIO), P15 live | any S3-compatible store |
| Neon Postgres | metadata | P13 local (Docker), P15 live | any Postgres 17 |
| GitHub / OAuth apps | login | P13 | — |
| Gemini API | default LLM for dev/BYOK | P11 | any provider behind `LlmProvider` |
| Hugging Face model hosting | Whisper weights (cached locally) | P11 | self-hosted copy |
