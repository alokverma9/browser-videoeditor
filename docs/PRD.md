# PRD — FrameForge

> **Status:** v1.0 (initial) · **Doc owner:** repository owner · **Last updated:** 2026-12-09
> Companion docs: [TECH_STACK](TECH_STACK.md) · [ARCHITECTURE](ARCHITECTURE.md) · [SECURITY](SECURITY.md) · [DECISIONS](DECISIONS.md)

---

## 1. Summary

FrameForge is a **browser-based, local-first video editor** with two differentiators:

1. **Git-like version control for timelines** — commit, branch, compare and restore edit states without duplicating media.
2. **A safe AI editing assistant** — the AI proposes edits as validated, previewable, reversible operations. It never mutates a project silently.

Editing, preview and export run on the user's device (Rust/WASM, WebCodecs, WebGPU). Footage is never uploaded unless the user explicitly opts into a cloud feature.

## 2. Problem

| Pain | Today | FrameForge answer |
|---|---|---|
| Creators keep `final_v7_REAL_final.prj` copies | Duplicate project files, no real history | Commits + branches over a content-addressed store |
| "Make a Short from this 40-minute recording" is slow and manual | Hours of scrubbing and cutting | AI proposes cuts/captions; user approves |
| AI editors are black boxes | Edits applied blindly, hard to undo | Proposal → preview → approve → single-transaction undo |
| Cloud editors need uploads of private footage | Privacy risk, slow, costly | Local-first; text-only AI context by default |

## 3. Target users

| Persona | Needs | Priority |
|---|---|---|
| **Solo short-form creator** (talking-head, podcast clips, tutorials) | Fast captions, silence removal, 9:16 variants, non-destructive experimenting | **Primary** |
| **Privacy-sensitive editor** (journalist, lawyer, educator) | Footage never leaves the device | Secondary |
| **Developer / portfolio reviewer** | Clean architecture, readable public repo | Secondary (shapes repo quality) |

**Not targeted in v1:** broadcast/film colorists, multicam editors, mobile-first editors, enterprise teams.

## 4. Goals and non-goals

**Goals**
- G1. A reliable local editor: import → edit → preview → export, with zero data loss on crash.
- G2. Version control that is *understandable to editors* (history, compare, restore) before it is *powerful* (merge).
- G3. AI assistance that is auditable: every AI change is a recorded, reversible operation batch.
- G4. $0 infrastructure for the free tier; paid services only where mandatory.
- G5. A public repo that reads like professional software engineering (docs, tests, CI, clean history).

**Non-goals (v1):** Premiere/Resolve parity, generative video, real-time multi-user collaboration, cloud rendering, native/mobile apps, plugin marketplace.

## 5. Feature list

Priority: **M** must-have · **S** should-have · **C** could-have (post-1.0).

| ID | Feature | Pri | Phase |
|---|---|---|---|
| F-01 | Import H.264/AAC MP4/MOV and WebM; codec-support probe with clear failure UX | M | P5 |
| F-02 | Multitrack timeline: insert, trim, split, move (ripple/overwrite), delete, gaps | M | P2, P6 |
| F-03 | Unlimited undo/redo with coalescing | M | P2, P6 |
| F-04 | Real-time preview (video + mixed audio), scrubbing, J/K/L shortcuts | M | P6 |
| F-05 | Transform (position/scale/crop), opacity, text overlays, manual captions | M | P6 |
| F-06 | Audio gain, fades, waveform display | M | P6 |
| F-07 | Autosave, crash recovery, backup-to-folder export | M | P4 |
| F-08 | Export 1080p/720p H.264+AAC MP4, 16:9 and 9:16; resumable, cancelable | M | P7 |
| F-09 | Commit, history, restore, structural diff | M | P8 |
| F-10 | Branches, switch, compare view (A \| B wipe) | M | P9 |
| F-11 | AI assistant (BYOK): remove silence, auto-captions (local Whisper), set gain, trim to duration, vertical reframe | M | P10–P11 |
| F-12 | AI proposal approval UI generated *deterministically* from operations | M | P10–P11 |
| F-13 | Three-way merge with visual conflict resolution | S | P12 |
| F-14 | Accounts (OAuth), cloud sync of project objects (not media by default) | S | P13 |
| F-15 | Hosted AI with credits (idempotent, rate-limited) | S | P13 |
| F-16 | Landing page + docs site content | S | P14 |
| F-17 | Keyframes and effects library; OTIO import/export; scene detection; speaker detection | C | post-1.0 |
| F-18 | Team collaboration, shared projects | C | post-1.0 |

## 6. Key user stories (with acceptance criteria)

**US-1 Import & edit.** *As a creator I import a 2 GB 1080p file and start cutting immediately.*
- AC: first frame visible ≤ 5 s on reference machine; editing is possible while proxies/hash backfill run in the background; unsupported codecs show a specific, actionable message.

**US-2 Never lose work.** *As a creator, if my tab crashes I lose almost nothing.*
- AC: reopening restores state with ≤ 2 s of edits lost; two tabs on one project → second tab is read-only; "Clear site data" warning appears before first import.

**US-3 Branch an idea.** *As a creator I try a faster-paced cut without risking the original.*
- AC: create branch in < 1 s; switch preserves uncommitted work per branch; compare view plays both side by side from one compositor.

**US-4 AI proposal.** *As a creator I type "remove silences and add captions"; I see exactly what will change, then approve.*
- AC: proposal shows a deterministic list ("Remove 14 ranges totalling 38.2 s", "Add 212 captions"); nothing applies before approval; approving creates one undo step and one commit candidate; stale proposals (project changed) are rebased or invalidated with a reason.

**US-5 Export.** *As a creator I export a 9:16 MP4 without uploading footage.*
- AC: export is cancelable and resumable after tab reload; output matches preview within the parity tolerance defined in [TESTING](TESTING.md).

## 7. Success criteria

**Performance budgets** (hypotheses — measured and recorded in `docs/BENCHMARKS.md` in P14; a miss > 20 % triggers a human decision per [HUMAN_APPROVAL](../.agent/HUMAN_APPROVAL.md)). Reference machine: 4-core CPU, 16 GB RAM, integrated GPU, current Chrome stable.

| Metric | Target |
|---|---|
| First frame after importing 2 GB 1080p H.264 | ≤ 5 s |
| Scrub/playback, 1 video + 1 audio track | ≥ 30 fps |
| Scrub/playback, 4 video tracks | ≥ 24 fps |
| Single op apply on 10k-item timeline (Rust bench, p95) | ≤ 1 ms |
| Clip drag frame time on 500-item timeline (p95) | ≤ 16 ms |
| Export 1080p30 (hardware encode) | ≥ 1× realtime |
| Tab memory editing a 1-hour source | ≤ 1.5 GB |
| Data loss in crash-injection suite | 0 |
| AI plans passing schema + invariant validation (eval set) | ≥ 95 % |
| AI plans applied without explicit approval | 0 |

**Quality gates:** all items in [TESTING](TESTING.md) coverage table; zero open High/Critical findings in [SECURITY](SECURITY.md) gate; WCAG 2.2 AA on core flows.

**Portfolio gates:** CI green on `main`; ≥ 15 ADRs; README with architecture diagram, demo GIF, honest limitations; conventional-commit history; tagged releases per phase.

## 8. Out of scope (explicit)

Multicam; color grading/LUTs; HDR/10-bit pipelines (HDR input → SDR tone-mapped or rejected with message); 4K export in v1; ProRes/DNxHD; generative video/image; server-side rendering; real-time collaboration; mobile browsers; Safari/Firefox support (unsupported-browser screen only).

## 9. Constraints and assumptions

- **Browsers:** desktop Chrome/Edge, current and previous stable. Others see the unsupported screen (UI_UX_GUIDELINES §1 and §3).
- **Cost:** free tiers only until a feature is *mandatory* to ship ([DEPLOYMENT](DEPLOYMENT.md) §6).
- **Hardware:** WebGPU and WebCodecs hardware paths required; no Canvas2D fallback compositor in v1.
- **Time model:** integer ticks, never floats, in persisted/hashed state ([ARCHITECTURE](ARCHITECTURE.md) §4).

## 10. Privacy promise (must stay true — it is marketed)

1. Imported footage, project files and exports stay on the device unless the user enables cloud sync for that project.
2. Local features (editing, silence detection, captions via on-device Whisper) never touch the network.
3. AI planning sends **text only** — a transcript excerpt and a timeline summary — with filenames/metadata stripped, to the provider the user configured (BYOK) or to the hosted proxy (after consent).
4. Any feature that sends data off-device shows a per-project consent prompt naming exactly what is sent.

## 11. Risks

| Risk | Impact | Mitigation | Phase |
|---|---|---|---|
| Codec/container support gaps (HEVC, VFR phones) | Import fails for common footage | Probe + proxy/transcode path; Phase 5 spike before UI | P5 |
| Browser storage eviction | Lost projects | Folder mirror, `persist()`, quota guard | P4 |
| Preview ≠ export | Trust loss | One compositor, parity tests | P6–P7 |
| Merge semantics unsound | Corrupt timelines | Post-merge invariant check; conservative auto-merge | P12 |
| AI prompt injection via transcript/metadata | Unwanted edits | Untrusted-data framing, risk classes, deterministic approval UI | P10 |
| Scope creep | Never ships | Phase gates; features not in §5 need approval | all |

## 12. Release plan

| Version | Contents |
|---|---|
| v0.7.0 | Local editor MVP (P0–P7) |
| v0.9.0 | Version control: history, branches, compare (P8–P9) |
| v0.11.0 | AI assistant (BYOK, local Whisper) (P10–P11) |
| v0.12.0 | Merge (P12) |
| v0.13.0 | Accounts, sync, hosted AI (P13) |
| v0.14.0 | Hardening + landing page (P14) |
| v1.0.0 | Deployed (P15) |
