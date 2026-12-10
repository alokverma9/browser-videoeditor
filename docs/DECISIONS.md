# DECISIONS — Architecture Decision Log

> Append-only. Never edit an accepted ADR's decision — **supersede** it with a new ADR that links back. New ADRs: next number, status `Proposed` until the human approves (A2), then `Accepted`. Statuses: Proposed · Accepted · Superseded · Rejected · **Pending** (needs a spike).
> ADRs 0001–0022 are the **initial** decisions made when the spec pack was written (2026-12-09) after a pre-production design review; the owner may override any of them via a superseding ADR.

**Template**
```
### ADR-00NN — Title
Status · Date · Phase
Context: …  Decision: …  Consequences: … (+/−)  Alternatives rejected: …
```

---

### ADR-0001 — Working name: FrameForge
Accepted · 2026-12-09 · P0. **Context:** earlier drafts used two names. **Decision:** repo, crates and docs use *FrameForge*; the product name may change before 1.0 (trademark/domain check pending). **Consequences:** cheap rename only if identifiers avoid the brand in persisted formats (use `ff-`/`FF_` prefixes).

### ADR-0002 — Vite SPA, not Next.js
Accepted · P0. **Context:** the editor is a client-only app (WASM, workers, WebCodecs, WebGPU); SSR/RSC add bundler friction and no value. **Decision:** Vite + React SPA; landing is a route in the same app. **Consequences:** + simpler worker/WASM bundling, static hosting; − landing SEO via prerender later if needed.

### ADR-0003 — Rust owns project state; UI is a read-only projection
Accepted · P3. **Context:** two sources of truth (Zustand vs Rust) cause drift and boundary-serialization cost. **Decision:** engine worker holds persistent state; UI sends intents (op batches) and receives patches; Zustand holds the projection + UI-only state. **Consequences:** + determinism, atomic transactions; − every state need goes through the RPC.

### ADR-0004 — Integer tick time model
Accepted · P1. **Context:** floats and frame-integers break sample-accurate audio, VFR sources and fps changes. **Decision:** `i64` ticks at a fixed rate divisible by common frame/sample rates; source times in the source's timebase; conversions via checked rational math. **Consequences:** + exact, mergeable; − conversion helpers everywhere (centralized, property-tested).

### ADR-0005 — UUIDv7 IDs minted by the caller and stored in ops
Accepted · P1–P2. **Context:** counter IDs (`clip_001`) collide across branches/devices; RNG inside the engine breaks replay. **Decision:** UUIDv7 for all entities, generated outside the engine and carried in the op. **Consequences:** + replay/merge/cherry-pick safe; − ops slightly larger.

### ADR-0006 — Canonical JCS encoding, SHA-256, no floats in hashed state
Accepted · P1. **Context:** float formatting/key order change hashes; multiple hash algorithms complicate sync; S3-style storage verifies SHA-256/CRC. **Decision:** RFC 8785 JCS bytes → SHA-256 → `sha256:<hex>`; fixed-point/rationals only; **migrations never rewrite stored objects** — readers upgrade in memory. **Consequences:** + stable IDs, storage-side verification; − slower than BLAKE3 (acceptable; streaming in worker).

### ADR-0007 — Tracks are ordered item lists (clip | gap); positions are derived
Accepted · P1. **Context:** absolute `timeline_start` makes every ripple edit touch hundreds of clips (hash churn, noisy diffs, phantom merge conflicts). **Decision:** sequential model like OTIO; start = prefix sum of durations. **Consequences:** + local edits, clean diffs/merges; − start-time queries need prefix sums (cached in views).

### ADR-0008 — Variants are sequences; VCS branches are history/alternatives
Accepted · P1/P9. **Context:** modeling "YouTube vs Reels" as branches causes perpetual merge conflicts and cross-merges with different dimensions/fps. **Decision:** variants are additional sequences sharing the asset pool; branches capture alternative edits of the project. Merge requires identical sequence settings. **Consequences:** + sane conflicts; − "reframe" is a sequence feature, not a VCS feature.

### ADR-0009 — Commits store snapshot **and** ops batch; per-branch workspace refs
Accepted · P8. **Context:** snapshot-only commits cannot support cherry-pick, revert, or "why did the AI do this"; dirty trees on branch switch lose work. **Decision:** commit = `snapshot_hash` + `ops_hash`; each branch has an auto-saved workspace ref; switching never discards. **Consequences:** + auditability; − more objects (deduped, GC'd).

### ADR-0010 — Media referenced in place; OPFS for objects/proxies/caches
Accepted · P4. **Context:** copying multi-GB files into OPFS doubles disk use and hits quota; browser data clearing is catastrophic for sole copies. **Decision:** `FileSystemFileHandle` references with relink by size/mtime/fingerprint then hash; OPFS only for derived/immutable objects; folder mirror for backups. **Consequences:** + no duplication; − permission re-grant UX, Chromium-only API (acceptable, PRD §9).

### ADR-0011 — Single-writer Web Lock + crash-consistent commit protocol
Accepted · P4/P8. **Context:** OPFS + IndexedDB have no cross-store transaction; two tabs corrupt state; GC races with commits. **Decision:** exclusive per-project Web Lock; write → verify → rename → single IDB transaction with CAS; GC only under lock with grace period. **Consequences:** + provable recovery; − second tab is read-only.

### ADR-0012 — One WebGPU compositor for preview and export; no Canvas2D fallback in v1
Accepted · P6–P7. **Context:** two renderers drift (blends, color); fallbacks double testing. **Decision:** single WGSL pipeline; no WebGPU ⇒ unsupported screen. **Consequences:** + WYSIWYG; − excludes browsers/GPUs without WebGPU.

### ADR-0013 — Demux/mux library selection
Accepted · P5 (see `docs/spikes/media-pipeline.md`). **Context:** WebCodecs has no container support. **Decision:** use `mediabunny` (`^1.66.6`, MPL-2.0) as the primary demux/mux library, with `mp4box` (BSD-3-Clause) as an optional ISOBMFF fallback behind our demux adapter interface. Enforce hard parse limits (max pixels, sample count, packet bytes, header read budget) in our media worker wrapper. **Consequences:** + single zero-dep TS library for MP4/MOV/WebM/MKV demux & streaming mux with VFR PTS; − hard limits must be enforced in our wrapper layer.

### ADR-0014 — AI = intents → deterministic expander → primitives; deterministic approval UI
Accepted · P10. **Context:** model output is non-deterministic and attacker-influenced; `remove_silence`-style ops depend on analysis. **Decision:** the model only emits schema-validated *intents*; the engine runs analysis once, emits concrete primitives with base-revision coordinates, classifies risk, and renders the approval list from ops. Approval is required for all risk classes in v1. **Consequences:** + safe, replayable, auditable; − less "magic" autonomy.

### ADR-0015 — AI data policy: local-first, text-only context, BYOK first
Accepted · P11/P13. **Context:** "privacy-first" must remain true. **Decision:** local silence detection and local Whisper by default; AI planning sends text only (no media/filenames/metadata) with per-project consent; BYOK before hosted. **Consequences:** + marketable promise; − local model download size.

### ADR-0016 — Free-first hosting: Cloudflare Workers + Neon + R2; Vercel Hobby and Supabase free rejected
Accepted · P15. **Context:** Vercel Hobby is non-commercial only; Supabase free pauses and caps active projects. **Decision:** Cloudflare for static assets + API Worker, Neon Postgres, R2 object storage (zero egress); verify free-tier limits again in P15-T01. **Consequences:** + $0 start; − provider-specific config (`wrangler`), re-evaluate if limits change.

### ADR-0017 — Auth: Better Auth with OAuth only (GitHub/Google)
Accepted · P13. **Context:** no free transactional-email dependency wanted; redirect OAuth avoids popup/COOP issues. **Decision:** Better Auth + Postgres sessions, OAuth providers only in v1. **Consequences:** + $0, self-hosted data; − no email/password until an email service is approved.

### ADR-0018 — No `wasm-pack`; use `cargo` + `wasm-bindgen` CLI + `wasm-opt`
Accepted · P0/P3. **Context:** the rustwasm org was sunset; wasm-pack is no longer a maintained path. **Decision:** `scripts/build-wasm.sh`. **Consequences:** + fewer moving parts; − a few lines of build script.

### ADR-0019 — No WASM threads / SharedArrayBuffer in v1; cross-origin isolation off
Accepted · P3. **Context:** COOP/COEP break popups/embeds and add deployment friction; parallelism is available through workers. **Decision:** single-threaded WASM per worker; revisit only with benchmark evidence (e.g., ONNX runtime threading) via a new ADR. **Consequences:** + simpler hosting/auth; − some inference slower.

### ADR-0020 — Tenant-scoped object dedup
Accepted · P13. **Context:** global hash-based dedup is an authorization bypass and an existence oracle. **Decision:** objects keyed `{owner}/{hash}`; identical "not found/not yours" responses; no cross-tenant dedup. **Consequences:** + safe; − some duplicate storage across users.

### ADR-0021 — Public-repo hygiene: agent workspace local-only; Conventional Commits; deployment last
Accepted · P0. **Context:** the repo is public and reviewed by recruiters/peers; agent bookkeeping and tool configs are not product artifacts. **Decision:** `.agent/`, `.claude/`, `.cursor/`, `.agents/`, `.mcp.json` are gitignored; atomic Conventional Commits on `phase/NN-*` branches; Phase-End Gate before the human pushes; deployment is the final phase. **Consequences:** + clean history; − `.agent/` needs its own backup (see START_HERE).

### ADR-0022 — Docker Compose for local infra only; app processes run on the host
Accepted · P0. **Context:** WebGPU/WebCodecs need a real browser on the host; Workers run best via `wrangler dev` (workerd). **Decision:** Compose provides Postgres 17 + MinIO (+ init); web (Vite) and API (`wrangler dev`) run on the host against it. **Consequences:** + fast HMR, prod-like runtime; − two process types to start (`pnpm dev` scripts wrap this).

---

## Log of owner approvals

| Date | ADR/Item | Decision | Approved by |
|---|---|---|---|
| 2026-12-10 | ADR-0013 (P5-T01) | Option 1: `mediabunny` primary + `mp4box` optional ISOBMFF fallback | Owner |

*(The agent records approvals here when the human grants an A2/A3 request; see `.agent/HUMAN_APPROVAL.md` §6.)*
