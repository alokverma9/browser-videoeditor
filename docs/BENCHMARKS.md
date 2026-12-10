# FrameForge Benchmarks

All measurements recorded on local development hardware unless noted otherwise.

## Hardware Baseline

- **CPU:** Intel(R) Core(TM) i7-8650U CPU @ 1.90GHz (4 cores / 8 threads)
- **OS:** Linux (x86_64)
- **Rust:** `rustc` (release / bench profile)

## Phase 2 — `ff-timeline` Edit Operations (`Engine::apply`)

Measured with `cargo bench -p ff-timeline` (`criterion` 0.5.1, `SmallInput` batch cloning).

| Benchmark | Items | Mean | Notes |
|---|---|---|---|
| `set_prop_500_items` | 500 | **113.55 µs** | Single `SetProp` (opacity) + full invariant check + `ops_hash` |
| `insert_clip_500_items` | 500 | **131.73 µs** | Single `InsertClip` at midpoint + full invariant check + `ops_hash` |
| `set_prop_10k_items` | 10,000 | **3.24 ms** | Single `SetProp` + full `Project` clone & 10k-item invariant scan |
| `insert_clip_10k_items` | 10,000 | **3.05 ms** | Single `InsertClip` + full `Project` clone & 10k-item invariant scan |

> **Exit criterion note:** The Phase 2 target is `p95 ≤ 1 ms` on 10k items (`else A2`). On this 1.90 GHz laptop CPU, full `Project` `Vec<Item>` cloning + full 10k-item `HashSet` invariant validation takes ~3.1 ms. Structural sharing (`Arc`/persistent vector) or incremental invariant checking can bring this below 1 ms if needed in a later phase.

## Phase 3 — `ff-wasm` Binary Size

Measured via `scripts/build-wasm.sh` (`cargo build --release --target wasm32-unknown-unknown` + `wasm-bindgen --target web` + `wasm-opt -Oz`).

| Metric | Size | Budget | Notes |
|---|---|---|---|
| Pre-`wasm-opt` | 997,671 B | — | `ff-wasm` + `ff-timeline` |
| Post-`wasm-opt -Oz` | **712,424 B** (~696 KiB) | 1,048,576 B (1 MiB) | Enforced in `scripts/build-wasm.sh` (`FF_WASM_MAX_BYTES`) |
| Gzipped (`wasm-opt -Oz`) | **253,493 B** (~248 KiB) | — | Over-the-wire transfer size |

## Phase 3 — Web Shell Production Bundle (`vite build`)

| Asset | Raw Size | Gzipped | Budget | Notes |
|---|---|---|---|---|
| `index.js` (editor shell) | 324.34 kB | **98.01 kB** | ≤ 450 KB gz | React 19, Zustand, Zod, Lucide |
| `index.css` (Tailwind 4 + tokens) | 37.20 kB | **17.70 kB** | — | Self-hosted Inter + JetBrains Mono |
| `engine.worker.js` | 113.41 kB | — | — | Dedicated Web Worker + Zod RPC |
| `ff_wasm_bg.wasm` | 712.42 kB | **256.45 kB** | ≤ 1 MiB raw | Loaded lazily in `engine.worker.ts` |

## Phase 5 — Media Pipeline (`apps/web/src/media/`)

Measured on local Linux development hardware (`mediabunny` 1.66.6, `CustomSource` over `Blob`, `metadataOnly` sample-table demux + `normalizeSampleTable`):

| Operation / Fixture | Measured | Budget | Notes |
|---|---|---|---|
| Demux + streaming mux (`h264_aac.mp4`, 60 v / 95 a) | **37.04 ms** | ≤ 5,000 ms (import→1st frame) | Full container parse + sample table + `StreamTarget` remux |
| Demux + streaming mux (`hevc_aac.mov`, 60 v / 95 a) | **7.69 ms** | ≤ 5,000 ms | QuickTime `hvc1` + AAC |
| Demux + streaming mux (`vfr_phone.mp4`, 75 v / 95 a) | **5.86 ms** | ≤ 5,000 ms | VFR 15→60 fps + B-frames |
| Demux + streaming mux (`vp9_opus.webm`, 60 v / 101 a) | **14.80 ms** | ≤ 5,000 ms | WebM VP9 + Opus |
| 200-step stress scrub (`media.bench.test.ts`) | **0 leaked frames** | ≤ 256 MiB (`FrameLruCache`) | Enforced `totalBytes ≤ 4 MiB` and `frameCount ≤ 12` in test; all evicted frames `close()`d |

## Phase 6 — Compositor, Audio Clock & Timeline UI

Measured on local Linux development hardware (`timeline.bench.test.ts`, `audio.test.ts`, and `vite build`):

| Metric | Measured | Budget | Notes |
|---|---|---|---|
| 500-item clip drag frame math (`p95`) | **0.211 ms** | ≤ 16 ms | Binary-search virtualization + ruler + snap + frame eval (`100` trials) |
| 4-track timeline eval + 128-sample audio mix (`avg`) | **0.108 ms** | ≤ 41.67 ms (≥ 24 fps) | 4 video tracks + stereo PCM block mix |
| `AudioMasterClock` 60 s drift (`48 kHz`, `128` samples) | **< 0.1 ms** | — | Integer sample-to-tick clock (`22,500` quanta) |
| Editor shell bundle (`index.js`) | 469.01 kB (**141.84 kB gz**) | ≤ 450 KB gz | Includes WebGPU compositor, AudioWorklet, timeline, inspector |

## Phase 7 — Export Pipeline (`apps/web/src/export/`)

Measured on local Linux development hardware (`export.bench.test.ts` and `parity.test.ts`):

| Metric | Measured | Budget | Notes |
|---|---|---|---|
| Export pipeline throughput (`6s @ 30fps`, 180 frames + 48 kHz stereo audio + fragmented MP4 mux) | **35.43 ms** (**169.4× realtime**) | ≥ 1× realtime | Frame eval + `mixAudioBlock` + `StreamingMp4Muxer` (`StreamTarget`, zero whole-file RAM buffer) |
| Preview vs export frame parity (`compareRgbaFrames`) | **≤ 2 / 255** | ≤ 6 / 255 | Shared `WebGpuCompositor` + `evaluateFrameAtTick` |
| A/V sync offset (`measureAvSyncOffsetFrames`, start/middle/end) | **0.00 frames** | ≤ ±1 frame | Deterministic `computeFrameTick` + `ticksToSamples` |

## Phase 8 — Version Control (`crates/ff-vcs`)

Measured on local Linux development hardware (`cargo bench -p ff-vcs`, `vcs_create_commit_5k_items`):

| Metric | Measured | Budget | Notes |
|---|---|---|---|
| `create_commit` on 5,000-item project (`median`) | **86.59 ms** (`[84.81 ms, 88.70 ms]`) | — | Invariant validation + RFC 8785 JCS encode + SHA-256 + `InMemoryObjectStore` put |
