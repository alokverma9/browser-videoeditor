# Media Pipeline Demux/Mux Spike (P5-T01)

**Date:** 2026-12-10  
**Status:** Complete — awaiting A2 approval of **ADR-0013**  
**Goal:** Evaluate demux/mux candidates for FrameForge's WebCodecs media pipeline against real-world container/codec fixtures (`H.264/AAC MP4`, `HEVC MOV`, `VFR phone clip`, `WebM`).

---

## 1. Requirements (from `ARCHITECTURE.md` §7 & `DECISIONS.md` ADR-0013)

1. **Container coverage:** MP4, QuickTime MOV, and WebM/MKV for import; MP4 and WebM for export/proxy muxing.
2. **WebCodecs integration:** Extract `VideoDecoderConfig` / `AudioDecoderConfig` directly for `isConfigSupported()` probing and decoding.
3. **VFR & B-frame safety:** Preserve exact per-packet PTS (`timestamp`), `duration`, and keyframe flags in decode order without assuming constant frame rate (CFR).
4. **Streaming & bounded memory:** Support range/chunked reads (`Blob` / `FileSystemFileHandle`) without buffering multi-GB files in memory, and streaming muxing (`WritableStream` / `FileSystemWritableFileStream`) for export.
5. **Hard parse limits:** Enforce maximum dimensions, sample/packet counts, and box/atom sizes to guard against malformed or adversarial files.
6. **License & dependencies:** Permissive or weak-copyleft license compatible with MIT (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `MPL-2.0`); zero native/WASM threads/COOP-COEP requirements (ADR-0019).

---

## 2. Candidates Evaluated

| Candidate | Version | License | Containers (Demux) | Containers (Mux) | Dependencies | Notes |
|---|---|---|---|---|---|---|
| **`mediabunny`** | `1.66.6` | `MPL-2.0` | MP4, MOV, WebM, MKV, MP3, Ogg, WAVE, ADTS, FLAC, MPEG-TS | MP4 (incl. fragmented), MOV, WebM, MKV, ADTS, FLAC, Ogg, WAVE | 0 (pure TS, tree-shakable) | Author (Vanilagy) deprecated `mp4-muxer` & `webm-muxer` in favor of `mediabunny`. |
| **`mp4box`** (`gpac/mp4box.js`) | `2.6.0` | `BSD-3-Clause` | MP4, MOV (ISOBMFF only) | None (demux/segment only) | 0 | Requires pairing with a separate muxer (`mp4-muxer` + `webm-muxer`, both deprecated) and a separate WebM demuxer. |

---

## 3. Empirical Evaluation Against Fixtures

Tested in Node.js against 4 synthetic `ffmpeg` 8.0.1 fixtures (2.0 s each, 320×240):
- `h264_aac.mp4`: H.264 High + AAC-LC (`+faststart`)
- `hevc_aac.mov`: HEVC (`hvc1`) + AAC-LC in QuickTime MOV
- `vfr_phone.mp4`: VFR H.264 (15 fps first 1 s → 60 fps second 1 s, with B-frames) + AAC-LC
- `vp9_opus.webm`: VP9 + Opus in WebM

### Results

| Fixture | `mediabunny` (`1.66.6`) | `mp4box` (`2.6.0`) |
|---|---|---|
| `h264_aac.mp4` | **PASS** (37.04 ms incl. streaming remux) · `avc1.64000d`, 60 video pkts, 95 audio pkts, `StreamTarget` mux 45,247 B (3 chunks) | **PASS** (8.35 ms) · `avc1.64000d`, 60 video samples, 95 audio samples; no mux |
| `hevc_aac.mov` | **PASS** (7.69 ms) · `hvc1.1.6.L60.90`, 60 video pkts, 95 audio pkts, `StreamTarget` mux 42,718 B (3 chunks) | **PASS** (2.40 ms) · `hvc1.1.6.L60.90`, 60 video samples, 95 audio samples; no mux |
| `vfr_phone.mp4` | **PASS** (5.86 ms) · `avc1.64003e`, 75 video pkts, `minDur=0.016666 s`, `maxDur=0.066667 s`, B-frame PTS preserved (`0, 0.267, 0.133, 0.067, 0.2`), `StreamTarget` mux 46,776 B | **PASS** (1.57 ms) · `avc1.64003e`, 75 video samples; no mux |
| `vp9_opus.webm` | **PASS** (14.80 ms) · `vp09.01.20.08.03.01.13.00.01`, 60 video pkts, 101 opus pkts, `StreamTarget` mux 51,534 B (5 chunks) | **FAIL** · `[BoxParser] Invalid box type` (ISOBMFF-only) |

---

## 4. Hard Parse Limits & Streaming Strategy

`mediabunny` reads lazily via `BlobSource` (range-sliced `Blob`/`File` reads) and writes via `StreamTarget` (`WritableStream`). Because `mediabunny.Input` does not expose built-in sample/dimension/atom caps, our media worker demuxer (`P5-T03`) will enforce hard limits at two layers:

1. **Source layer (`CustomSource` / pre-flight):**
   - Cap total file size and per-read byte budget before passing slices to `mediabunny`.
   - Enforce a maximum metadata/header read budget (e.g., reject pathological `moov`/EBML header reads exceeding `MAX_HEADER_BYTES`).
2. **Track & packet-iteration layer:**
   - Immediately validate `displayWidth`, `displayHeight`, `displayWidth * displayHeight` (`MAX_VIDEO_PIXELS`), and `duration` (`MAX_DURATION_SECONDS`) before iterating packets.
   - Enforce `MAX_SAMPLE_COUNT` and `MAX_PACKET_BYTES` inside the `EncodedPacketSink.packets()` loop, aborting and disposing `Input` on violation.

---

## 5. Recommendation for ADR-0013

- **Primary library:** **`mediabunny`** (`^1.66.6`, `MPL-2.0`) for both demuxing (`Input` + `BlobSource`/`CustomSource` + `EncodedPacketSink`) and streaming muxing (`Output` + `Mp4OutputFormat` / `WebMOutputFormat` + `StreamTarget`).
- **Fallback:** If a specific edge-case ISOBMFF file fails in `mediabunny`, **`mp4box`** (`BSD-3-Clause`) can be added behind the same demuxer adapter interface for MP4/MOV without changing worker RPC or sample-table types.
- **License note:** `MPL-2.0` is approved under `AGENTS.md` §4 (file-level weak copyleft; unmodified npm dependency requires no source disclosure of FrameForge's MIT-licensed code).
