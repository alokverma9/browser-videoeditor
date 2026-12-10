# PROJECT_FORMAT — FrameForge Project Format (v1)

> Authoritative specification of the persisted `FrameForge` project model, canonical encoding, content hashing, limits, and schema migration rules (`ff-timeline`).

## 1. Design principles

1. **Deterministic by construction:** No floats, no `HashMap` iteration order, no system clock, and no RNG inside the engine ([ADR-0004](DECISIONS.md), [ADR-0005](DECISIONS.md), [ADR-0006](DECISIONS.md)).
2. **Derived positions:** Tracks are ordered lists of items (`clip | gap | caption`); an item's start tick is the prefix sum of preceding item durations ([ADR-0007](DECISIONS.md)).
3. **Immutable history:** Schema migrations upgrade older documents in memory on read and never rewrite stored objects ([ADR-0006](DECISIONS.md)).

## 2. Time representation

- **Tick rate:** `TICKS_PER_SECOND = 705_600_000` Hz ("flicks"). This integer rate divides common frame rates (`24`, `25`, `30`, `48`, `50`, `60`, `120`, `24000/1001`, `30000/1001`, `60000/1001`) and audio sample rates (`44100`, `48000`, `88200`, `96000`, `192000`) with zero remainder.
- **`Tick(i64)`:** Serializes as a JSON integer. All arithmetic uses `checked_*` helpers and `i128` intermediates.
- **`Rational { num: i64, den: i64 }`:** Normalized with `den > 0`. Used for sequence frame rates and source media timebases.

## 3. Identifiers

All entity IDs are **UUIDv7** (RFC 9562 version 7, RFC 4122 variant), minted by the caller outside the engine and serialized as lowercase hyphenated UUID strings:

- `ProjectId`, `SequenceId`, `TrackId`, `ItemId`, `AssetId`, `EffectId`, `TransitionId`, `CaptionId`.

## 4. Fixed-point values

Persisted numeric properties never use IEEE 754 `f32`/`f64`:

- **`Ppm(i32)`:** Parts-per-million (`1_000_000` = `1.0` / `100%`), used for opacity, normalized coordinates, scale, and crop insets.
- **`MilliDb(i32)`:** Milli-decibels (`0` = `0.0 dB` unity gain, `-96_000` = `-96.0 dB` silence floor).
- **`rotation_micro_deg: i32`:** Clockwise rotation in micro-degrees (`1_000_000` = `1°`).

The only `f64` boundary is `from_f64_lossy` / `to_f64` in `ff_timeline::fixed`, used exclusively by UI code.

## 5. Schema v1 structure

```text
Project
├── schema_version: u32 (1)
├── id: ProjectId
├── name: String
├── assets: BTreeMap<AssetId, AssetRef>
├── sequences: Vec<Sequence>
└── settings: ProjectSettings { default_sequence_id: Option<SequenceId>, audio_sample_rate: i64 }
```

- **`AssetRef`:** `{ id, kind: video|audio|video_audio|image, duration: Option<Tick>, source_timebase: Option<Rational>, width, height, content_hash: Option<String>, missing: bool }`
- **`Sequence`:** `{ id, name, timebase: Rational, width: u32, height: u32, tracks: Vec<Track> }`
- **`Track`:** `{ id, kind: video|audio|caption, name, items: Vec<Item>, transitions: Vec<Transition>, flags: TrackFlags }`
- **`Item` (tagged by `"type"`):**
  - `"clip"`: `{ id, asset_id, source_range: { start, end }, duration, linked_to: Option<ItemId>, props: ClipProps }`
  - `"gap"`: `{ id, duration }`
  - `"caption"`: `{ id, caption_id, duration, text, style_ref }`

## 6. Hard limits (`ff_timeline::limits`)

| Limit | Value |
|---|---|
| `MAX_SEQUENCES` | `32` |
| `MAX_TRACKS_PER_SEQUENCE` | `64` |
| `MAX_ITEMS_PER_TRACK` | `20_000` |
| `MAX_EFFECTS_PER_CLIP` | `32` |
| `MAX_PROJECT_JSON_BYTES` | `32 MiB` (`33_554_432` bytes) |
| `MAX_NESTING_DEPTH` | `16` |
| `MAX_CAPTION_TEXT_LEN` | `500` characters |

## 7. Invariants (`ff_timeline::invariants`)

Every transaction, migration, and import rejects the entire operation if any invariant fails:

1. All item durations, source ranges, and fade durations are non-negative; track duration sums do not overflow `i64`.
2. Every `Clip.asset_id` exists in `Project.assets` (missing files are flagged `missing: true` rather than removed), and map keys match `AssetRef.id`.
3. When `AssetRef.duration` is known, `clip.source_range.end <= asset.duration`.
4. All `SequenceId`, `TrackId`, `ItemId`, `EffectId`, `TransitionId`, and `CaptionId` values are unique within the project; `default_sequence_id` and `linked_to` targets exist.
5. `Caption` items appear only on `Caption` tracks; `Caption` tracks contain only `Caption` or `Gap` items; audio-only assets appear on `Video` tracks only when linked (`linked_to.is_some()`); image assets do not appear on `Audio` tracks.
6. Sequence `width > 0`, `height > 0`, `timebase > 0`, and `audio_sample_rate > 0`.
7. `opacity` and `crop` insets lie within `0..=1_000_000` ppm (`top + bottom <= 1_000_000`, `left + right <= 1_000_000`); transitions reference adjacent items on the same track with `0 < duration <= min(left.duration, right.duration)`.

## 8. Canonical encoding and content hashing

- **Canonical bytes:** [RFC 8785 JCS](https://www.rfc-editor.org/rfc/rfc8785) via `serde_json_canonicalizer` (UTF-8, sorted keys, no insignificant whitespace).
- **Content ID:** `sha256:<64 lowercase hex>` computed over the JCS bytes.
- **Golden vectors:** Pinned in `fixtures/hash-vectors.json` and cross-checked by both Rust (`ff_timeline::canonical::tests`) and an independent TypeScript verifier (`fixtures/verify-hash-vectors.test.mts`).

## 9. Versioning and migration

- `CURRENT_SCHEMA_VERSION = 1` (fixture: `fixtures/schema/v1/timeline-project.json`).
- `ff_timeline::migrate::read_project` enforces byte size and JSON nesting limits, validates `schema_version`, upgrades `v1 -> v2 -> ... -> vN` in memory, and runs `validate_invariants`.
- Documents with `schema_version == 0` or `schema_version > CURRENT_SCHEMA_VERSION` are rejected with `MigrateError::UnsupportedVersion`.

## Appendix A — `OpError` taxonomy (`ff_timeline::error`)

Every failed transaction returns an `OpError` with a stable machine-readable code (`OpError::code()`):

| Code | Variant | Meaning |
|---|---|---|
| `OP_EMPTY_BATCH` | `EmptyBatch` | Op batch is empty |
| `OP_SEQUENCE_NOT_FOUND` | `SequenceNotFound` | Target sequence does not exist |
| `OP_SEQUENCE_ALREADY_EXISTS` | `SequenceAlreadyExists` | Sequence ID already exists |
| `OP_TRACK_NOT_FOUND` | `TrackNotFound` | Target track does not exist |
| `OP_TRACK_ALREADY_EXISTS` | `TrackAlreadyExists` | Track ID already exists |
| `OP_TRACK_KIND_MISMATCH` | `TrackKindMismatch` | Track kind incompatible with op |
| `OP_ITEM_NOT_FOUND` | `ItemNotFound` | Target item does not exist on track |
| `OP_ITEM_ALREADY_EXISTS` | `ItemAlreadyExists` | Item ID already exists on track |
| `OP_INDEX_OUT_OF_BOUNDS` | `IndexOutOfBounds` | Insertion/roll index out of range |
| `OP_INVALID_DURATION` | `InvalidDuration` | Non-positive or invalid duration |
| `OP_INVALID_SPLIT_POINT` | `InvalidSplitPoint` | Split tick outside `(0, duration)` |
| `OP_CANNOT_MERGE` | `CannotMerge` | Items not adjacent or not contiguous in same source |
| `OP_SOURCE_OUT_OF_BOUNDS` | `SourceOutOfBounds` | Trim/slip exceeds source bounds |
| `OP_EFFECT_NOT_FOUND` | `EffectNotFound` | Target effect not found on clip |
| `OP_EFFECT_ALREADY_EXISTS` | `EffectAlreadyExists` | Effect ID already exists on clip |
| `OP_CAPTION_NOT_FOUND` | `CaptionNotFound` | Target caption not found on track |
| `OP_CAPTION_ALREADY_EXISTS` | `CaptionAlreadyExists` | Caption/item ID already exists |
| `OP_TRANSITION_NOT_ADJACENT` | `TransitionNotAdjacent` | Transition items are not adjacent |
| `OP_INVALID_PROP_TARGET` | `InvalidPropTarget` | Property path incompatible with target |
| `OP_INVALID_PROP_VALUE` | `InvalidPropValue` | Property value type/range mismatch |
| `OP_ARITHMETIC_OVERFLOW` | `ArithmeticOverflow` | Checked tick/fixed-point arithmetic overflow |
| `OP_INVARIANT_VIOLATION` | `InvariantViolation` | Resulting state failed model invariants |
