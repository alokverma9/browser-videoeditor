# API_SPEC — FrameForge

> Server API (Hono on Cloudflare Workers) introduced in **P13**; AI endpoint hosted mode also P13. Source of truth for request/response shapes is **Zod schemas in `packages/schemas`**; an OpenAPI document is generated from them (P13-T11) and must match this file.
> Appendix A (edit primitives) and B (AI intents) are used **client-side** from P2/P10 — they define the engine contract.

## 1. Conventions

- Base path `/v1`. JSON only (`application/json`), UTF-8. Timestamps ISO-8601 UTC. Hashes `sha256:<64 hex>`.
- **Auth:** session cookie (Better Auth; `HttpOnly; Secure; SameSite=Lax`) issued via `/api/auth/*` (OAuth redirect flow — GitHub/Google). Mutating requests require `Origin` match + CSRF token header `X-CSRF-Token`.
- **Errors:** RFC 9457 `application/problem+json`:
  ```json
  { "type": "https://frameforge.dev/problems/ref-conflict", "title": "Reference changed",
    "status": 409, "code": "REF_CONFLICT", "detail": "Remote head moved.", "requestId": "01J…" }
  ```
  Stable `code` values: `UNAUTHENTICATED, FORBIDDEN, NOT_FOUND, VALIDATION_FAILED, REF_CONFLICT, QUOTA_EXCEEDED, RATE_LIMITED, INSUFFICIENT_CREDITS, UPLOAD_EXPIRED, HASH_MISMATCH, IDEMPOTENCY_REPLAY, PROVIDER_ERROR, INTERNAL`.
- **Idempotency:** `Idempotency-Key: <uuid>` required on `POST /v1/ai/plan` and `POST …/sync/finalize`; replay returns the original response.
- **Rate limits** (returned via `RateLimit-*` headers, `429 RATE_LIMITED`): defaults — auth endpoints 10/min/IP; general API 120/min/user; `ai/plan` 10/min/user + credit check; uploads 60/min/user. Tunable in config; enforced at the edge + per-user.
- **Pagination:** cursor-based `?limit=50&cursor=…` (max 200).
- **Limits:** request body ≤ 1 MB for JSON endpoints; presigned object size per `kind` (snapshot/ops ≤ 32 MB; assets per quota).
- **Never** accept storage keys, owner IDs, or hashes-as-authorization from the client; the server derives them.

## 2. Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/healthz` | none | Liveness (no dependency details) |
| GET | `/v1/me` | session | Current user, plan, quota, credit balance |
| GET | `/v1/projects` | session | List own projects |
| POST | `/v1/projects` | session | Create remote project |
| GET | `/v1/projects/:id` | session+owner | Project metadata |
| PATCH | `/v1/projects/:id` | session+owner | Rename |
| DELETE | `/v1/projects/:id` | session+owner | Soft delete |
| GET | `/v1/projects/:id/refs` | session+owner | List refs |
| GET | `/v1/projects/:id/commits` | session+owner | Commit log (paged) |
| POST | `/v1/projects/:id/sync/plan` | session+owner | Send manifest, receive missing object set |
| POST | `/v1/uploads` | session | Presign upload(s) for missing objects |
| POST | `/v1/projects/:id/sync/finalize` | session+owner | Verify objects, insert commits, CAS-move ref |
| POST | `/v1/projects/:id/sync/download` | session+owner | Presign downloads for a commit's objects |
| POST | `/v1/ai/plan` | session | Hosted LLM planning (SSE stream) |
| POST | `/v1/consents` | session | Record/revoke consent |
| DELETE | `/v1/me` | session (recent login) | Delete account + data |

### 2.1 Examples

**POST `/v1/projects`**
```json
// request
{ "name": "Podcast ep 12" }
// 201
{ "id": "0193a1f2-…", "name": "Podcast ep 12", "createdAt": "2026-12-09T10:00:00Z" }
```

**POST `/v1/projects/:id/sync/plan`**
```json
// request — everything the commit(s) reference
{ "ref": "refs/heads/main", "expectedOldHead": "sha256:ab12…",
  "commits": [ { "hash": "sha256:c0ffee…", "parents": ["sha256:ab12…"],
                 "snapshotHash": "sha256:11…", "opsHash": "sha256:22…",
                 "message": "Tighten intro", "engineVersion": "0.9.0", "schemaVersion": 1,
                 "committedAt": "2026-12-09T09:58:00Z" } ],
  "objects": [ { "hash": "sha256:11…", "kind": "snapshot", "size": 48211 },
               { "hash": "sha256:22…", "kind": "ops", "size": 3120 } ] }
// 200 — one DB query answers this
{ "missing": ["sha256:22…"], "quotaRemainingBytes": 1073000000 }
```

**POST `/v1/uploads`** → `{ "uploads": [ { "hash": "sha256:22…", "url": "https://…", "method": "PUT", "headers": { "x-amz-checksum-sha256": "…", "Content-Length": "3120" }, "expiresAt": "…" } ] }`
Server constrains size and checksum in the presign; keys are `{owner}/{hash}`.

**POST `/v1/projects/:id/sync/finalize`** (with `Idempotency-Key`) → `200 { "ref": "refs/heads/main", "head": "sha256:c0ffee…", "version": 7 }` · `409 REF_CONFLICT { "remoteHead": "sha256:…" }` → client pulls, merges (P12), retries · `422 HASH_MISMATCH` if an object is missing/unverified.

**POST `/v1/ai/plan`** (SSE; text/event-stream)
```json
// request
{ "baseRev": "sha256:c0ffee…", "prompt": "Remove silences and add captions",
  "context": { "timelineSummary": { "durationMs": 1832000, "tracks": 3, "clips": 41 },
               "transcript": [ { "startMs": 0, "endMs": 4200, "text": "…" } ] },
  "consentId": "…" }
// events
event: delta   data: {"text":"…partial…"}
event: plan    data: { "intents": [ … Appendix B … ], "usage": { "credits": 12 } }
event: error   data: { "code": "PROVIDER_ERROR" }
```
Server: validates consent; estimates cost; **reserves credits** in the ledger (idempotent); calls provider with the stripped context; validates model output against the intents schema; settles/refunds. Context size capped (default 60 KB); excess → `VALIDATION_FAILED`.

## 3. Authorization matrix (v1)

| Resource | Rule |
|---|---|
| project, refs, commits, uploads | `project.owner_id == session.user.id` (checked in the query, not after) |
| objects | `owner_id == session.user.id` only; no cross-tenant lookup or dedup |
| ai/plan | authenticated + consent + credits; per-user and per-IP rate limit |
| /v1/me DELETE | requires session age < 10 min; cascades |

## 4. Webhooks / external callbacks

None in v1. (Any future provider webhook must verify signatures and be idempotent — see SECURITY §4.)

---

## Appendix A — Edit primitives (engine contract, P2)

All ops carry caller-minted UUIDv7 IDs for anything they create; positions in **ticks**; values fixed-point. Every op has a **pure inverse** and is validated against invariants (ARCHITECTURE §4.1).

| Op | Params | Inverse | Notes |
|---|---|---|---|
| `add_track` | `seq_id, track_id, kind, index` | `remove_track` | |
| `remove_track` | `seq_id, track_id` | `add_track` + re-insert items | inverse carries removed items |
| `insert_clip` | `seq_id, track_id, index, clip_id, asset_id, source_range, duration, mode: insert\|overwrite` | `remove_item` (restoring overwritten) | overwrite stores displaced items in inverse |
| `insert_gap` | `seq_id, track_id, index, gap_id, duration` | `remove_item` | |
| `remove_item` | `seq_id, track_id, item_id, mode: ripple\|lift` | `insert_*` | `lift` leaves a gap |
| `split_item` | `seq_id, track_id, item_id, at: Tick, new_id` | `merge_items` | `new_id` is the right half |
| `merge_items` | `seq_id, track_id, left_id, right_id` | `split_item` | only if contiguous in the same source |
| `trim_item` | `seq_id, track_id, item_id, edge: start\|end, delta: Tick, mode: ripple\|roll\|slip` | `trim_item(−delta)` | respects source bounds |
| `move_item` | `seq_id, from_track, to_track, item_id, index, mode` | `move_item` back | cross-track kind check |
| `set_prop` | `target, path, value` | `set_prop(old)` | `path` from a typed allowlist; fixed-point only |
| `add_effect` / `remove_effect` | `target, effect_id, kind, params` | each other | ≤ 32/clip |
| `set_transition` | `seq_id, track_id, between: [id,id], kind, duration` | restore previous | v1: crossfade |
| `add_caption` / `edit_caption` / `remove_caption` | `track_id, caption_id, range, text, style_ref` | each other | text length ≤ 500 |
| `set_gain` | `target, gain_db_milli` | `set_gain(old)` | milli-dB integer |
| `create_sequence` / `delete_sequence` | `seq_id, settings` | each other | variants (ADR-0008) |
| `set_sequence_settings` | `seq_id, width, height, timebase` | restore | not allowed through merge |

**Transaction:** `apply(batch: Vec<Op>) -> Result<Patch, OpError>`; all-or-nothing; one undo entry; batch serialized canonically and hashed as `ops_hash`.

## Appendix B — AI intents (P10)

The model returns **intents**, never primitives. The engine's expander converts them. Coordinates are in **base-revision timeline ticks or (asset_id, source ms)**; the field `coordinateSpace` must be `"base_revision"`.

| Intent | Params | Expander output |
|---|---|---|
| `remove_silence` | `scope: {sequenceId, range?}, thresholdDb (−60..−20), minSilenceMs (200..5000), paddingMs (0..500)` | list of ripple-deletes computed by local analysis (ranges stored in the proposal) |
| `add_captions` | `transcriptId, stylePreset, maxCharsPerLine (16..60)` | `add_caption` ops from the stored transcript |
| `set_audio_gain` | `target: {clipId\|trackId}, gainDb (−30..+12)` or `percent (−90..+100)` | `set_gain` (percent → dB by fixed formula in engine) |
| `keep_ranges` | `ranges: [{assetId, startMs, endMs}] (≤ 200)` | trims/removals so only those source ranges remain, in order |
| `trim_to_duration` | `targetMs, strategy: "keep_ranges"` (requires prior `keep_ranges`) | validation only (duration check) |
| `add_text_overlay` | `text (≤ 120), range, preset` | `add_caption`-class op on an overlay track |
| `reframe_vertical` | `sequenceId, aspect: "9:16", focus: "center"` | `create_sequence` variant + transform props (v1: center crop) |

```json
{ "baseRev": "sha256:c0ffee…", "coordinateSpace": "base_revision",
  "title": "Tighten intro and add captions",
  "intents": [
    { "type": "remove_silence", "scope": { "sequenceId": "…" }, "thresholdDb": -40, "minSilenceMs": 600, "paddingMs": 80 },
    { "type": "add_captions", "transcriptId": "…", "stylePreset": "bold-lower", "maxCharsPerLine": 32 }
  ] }
```

**Validation order:** JSON → Zod schema → intent-specific bounds → expander → engine invariants → risk classification. Any failure ⇒ "nothing changed" + retry path. **Risk classes:** `low` (gain, caption style), `medium` (adds text, removes < 10 % of duration), `high` (removes ≥ 10 % duration, track removal, any `reframe_vertical`) — v1 requires explicit approval for **all** classes (no auto-apply).
