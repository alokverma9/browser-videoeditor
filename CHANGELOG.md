# Changelog

All notable changes to **FrameForge** are documented in this file.

## [v0.7.0] — Local Editor MVP (Phases 0–7)

- **Foundation & Engine (`ff-timeline`, `ff-wasm`):** Deterministic integer-tick timeline model, canonical RFC 8785 JCS hashing, edit operations with exact inverses, and Rust/WASM worker bridge.
- **Local Persistence & Crash Safety:** IndexedDB metadata store, OPFS content-addressed object store + WAL + checkpoints, exclusive single-writer Web Lock with multi-tab takeover, folder mirror backup, and Safe Mode.
- **Media Pipeline:** `mediabunny` demuxing with hard parse limits, WebCodecs capability probing, VFR-safe PTS normalization, LRU decoder/frame pool, waveforms, thumbnail strips, and ≤ 540p short-GOP proxies.
- **Compositor, Preview & Timeline UI:** Shared WebGPU compositor, `AudioWorklet` mixer with sample-accurate `AudioMasterClock`, virtualized Canvas timeline, Inspector, captions, crossfades, and keyboard shortcuts.
- **Export (MVP):** Resumable segment-checkpointed export state machine, offscreen WebGPU compositor render loop, sample-accurate offline audio mix, WebCodecs H.264 + AAC encode probe, streaming fragmented MP4 muxer (`StreamTarget`), Export dialog (1080p, 720p, 9:16), parity & A/V sync tests, and Playwright E2E.
