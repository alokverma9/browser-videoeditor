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
