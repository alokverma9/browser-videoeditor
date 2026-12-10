# TECH_STACK — FrameForge

> **Rule for agents:** do not introduce a library, framework or service that is not listed here without an approved ADR ([HUMAN_APPROVAL](../.agent/HUMAN_APPROVAL.md) → A2). If a choice below says *candidate*, decide it via the named spike + ADR — do not guess.

## 1. Version policy

- Exact versions live in lockfiles (`Cargo.lock`, `pnpm-lock.yaml`), `rust-toolchain.toml`, `.nvmrc`, and the `packageManager` field. **Commit lockfiles.**
- The "Pin" column below is the *minimum major* the code targets. In **P0-T10** the agent verifies current stable versions (via Context7 / registries) and fills the **Version record** table (§9).
- Upgrades: one dependency group per commit, `chore(deps): …`, with tests green. Majors need A1 logging; breaking changes need A2.

## 2. Languages and runtimes

| Layer | Choice | Pin | Notes |
|---|---|---|---|
| Core engine | **Rust**, edition 2024 | stable ≥ 1.88 via `rust-toolchain.toml`, target `wasm32-unknown-unknown` | `#![forbid(unsafe_code)]` by default |
| Web/API | **TypeScript** strict | 5.x | `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` |
| Runtime (tooling) | **Node.js** | current LTS (verify P0) | `.nvmrc` |
| Package manager | **pnpm** workspaces | 10.x | `corepack enable` |

## 3. Core engine (Rust → WASM)

| Concern | Use | Avoid |
|---|---|---|
| WASM build | `cargo build --target wasm32-unknown-unknown` → `wasm-bindgen` CLI → `wasm-opt` (binaryen) via `scripts/build-wasm.sh` | **`wasm-pack`** (unmaintained upstream; extra layer we do not need — ADR-0018) |
| JS interop | `wasm-bindgen`, `js-sys`, `web-sys` (only needed features), `serde-wasm-bindgen` | hand-rolled FFI |
| Serialization | `serde`, `serde_json`; canonical bytes via RFC 8785 JCS (`serde_json_canonicalizer`, verify in P1) | floats in hashed state; `HashMap` iteration order in encoded data (use `BTreeMap`) |
| Hashing | `sha2` (SHA-256) everywhere — one algorithm (ADR-0006) | mixing hash algorithms |
| IDs | `uuid` v7 | counters (`clip_001`), random IDs minted inside ops replay |
| Persistent state | `rpds` or `im` (structural sharing) for cheap clone-and-swap transactions | deep-cloning whole projects |
| Errors | `thiserror`; `Result` everywhere | `unwrap`/`expect`/`panic!` in non-test code (wasm panics abort the module) |
| Arithmetic | `i64` ticks + `checked_*` ops | unchecked `as` casts on time values |
| Tests | `cargo nextest`, `proptest`, `criterion`, `cargo-fuzz` (nightly, CI-optional) | — |
| Lint | `rustfmt`, `clippy -D warnings`, `cargo-deny`, `cargo-audit` | — |
| Logging | `tracing` (+ no PII fields) | `println!` |

## 4. Web app (`apps/web`)

| Concern | Use | Notes |
|---|---|---|
| Build | **Vite** SPA | **Not Next.js** — no SSR value for a client-side editor (ADR-0002) |
| UI | **React 19** + TypeScript | Compiler/transition features only if profiling shows need |
| Styling | **Tailwind CSS 4** + CSS variables from [DESIGN_SYSTEM](DESIGN_SYSTEM.md) | no CSS-in-JS runtime |
| Components | **shadcn/ui** (Radix primitives) for chrome; custom Canvas/WebGPU for timeline & preview | Aceternity *free* components for the landing page only |
| Motion | `motion` (Framer Motion successor) | respect `prefers-reduced-motion` |
| State | **Zustand 5** — *read-only projection* of engine state + UI-only state | **Rust owns project state** (ADR-0003); never duplicate it in Zustand |
| Server state | **TanStack Query** | API calls only |
| Validation | **Zod** at every boundary (API, imports, AI output) | schemas shared via `packages/schemas` |
| Routing | React Router (data mode) | `/` landing, `/app` editor, `/app/p/:id` project |
| Fonts | `@fontsource/inter`, `@fontsource/jetbrains-mono` (self-hosted) | no third-party font requests (privacy) |
| Icons | `lucide-react` | — |
| Concurrency | Dedicated Web Workers: **engine**, **media**, **hash**, **ai-local** | no WASM threads / SharedArrayBuffer in v1 (ADR-0019); cross-origin isolation is **off** unless an ADR proves need |

## 5. Media pipeline

| Concern | Use | Notes |
|---|---|---|
| Decode/encode | **WebCodecs** | hardware paths; probe with `isConfigSupported` |
| Compositing | **WebGPU** (WGSL) in a worker via `OffscreenCanvas` | single compositor for preview *and* export; no Canvas2D fallback in v1 (ADR-0012) |
| Audio | **Web Audio** + `AudioWorklet` mixer; audio clock is master | offline mix for export |
| Demux/mux | **Candidate:** `mediabunny` (fallback: `mp4box.js` + a muxer) | **Decide in P5 spike → ADR-0013.** WebCodecs has *no* container support |
| Local transcription | **Candidate:** Whisper via `@huggingface/transformers` (WebGPU, WASM fallback) | Decide in P11 spike; model downloaded on demand, cached in OPFS, size shown to user |
| Silence detection | In-engine RMS/VAD (Rust) | no network |
| Avoid | `ffmpeg.wasm` (size, threads/COOP-COEP demands, license complexity) | only via ADR as a last-resort transcode fallback |

## 6. Storage (browser)

IndexedDB (via `idb`) for indexes/refs/metadata; **OPFS** for objects, WAL, proxies, caches; `FileSystemFileHandle` for imported media (reference in place, ADR-0010); `navigator.locks` for single-writer. **Avoid** `localStorage`/`sessionStorage` for project data.

## 7. Backend (`apps/api`, introduced P11–P13; deployed P15)

| Concern | Use | Notes |
|---|---|---|
| Runtime | **Cloudflare Workers** (workerd) | same runtime locally via `wrangler dev` |
| Framework | **Hono 4** | + `@hono/zod-validator` |
| Database | **PostgreSQL 17** — Neon (free) in prod, Docker locally | **Not Supabase free** (pauses, 2-project cap) — ADR-0016 |
| ORM/migrations | **Drizzle ORM** + `drizzle-kit` | SQL migrations committed, reviewed by hand |
| DB driver | `@neondatabase/serverless` (prod) / `pg` or `postgres` (local) behind one interface | |
| Auth | **Better Auth** (OAuth: GitHub, Google; no email service in v1) | cookies HttpOnly/Secure/SameSite=Lax |
| Object storage | **Cloudflare R2** (prod) / **MinIO** (local) via S3 API presigned URLs (`aws4fetch`) | tenant-namespaced keys |
| Rate limiting | Workers Rate Limiting binding (verify free-plan availability in P13) | + per-user credit ledger |
| LLM | Provider-agnostic `LlmProvider` interface; **Gemini** first (dev/free), BYOK in browser, hosted proxy later | structured output via JSON schema |
| Hosting | Cloudflare Workers static assets (web) + Worker (API) | **Not Vercel Hobby** (non-commercial only) — ADR-0016 |

## 8. Tooling

| Concern | Use |
|---|---|
| Lint/format (TS, JSON, CSS) | **Biome 2** |
| Tests (TS) | **Vitest**, **Playwright** (Chromium), `@axe-core/playwright`, `fake-indexeddb` |
| Git hooks | **lefthook** (pre-commit: fmt/lint/gitleaks-staged; commit-msg: commitlint; pre-push: tests) |
| Commit lint | `@commitlint/cli` + `config-conventional` |
| Changelog | **git-cliff** |
| Secret scan | **gitleaks** |
| Dependency scan | `cargo-audit`, `cargo-deny`, `pnpm audit`, **osv-scanner** |
| CI | **GitHub Actions** (free for public repos); actions pinned by commit SHA |
| Local infra | **Docker Compose** (Postgres, MinIO) — [DEPLOYMENT](DEPLOYMENT.md) §2 |
| Design lint | `npx @google/design.md lint docs/DESIGN_SYSTEM.md` |

## 9. Version record (filled in P0-T10 — agent must replace every `TBD`)

| Tool | Version | Verified on |
|---|---|---|
| Rust toolchain | `1.99.1` (`edition = "2024"`, `wasm32-unknown-unknown`) | 2026-12-10 |
| wasm-bindgen / binaryen | `wasm-bindgen 0.2.130` / `wasm-opt 120` | 2026-12-10 |
| Node.js / pnpm | `Node 24.22.1` / `pnpm 12.21.0` | 2026-12-10 |
| TypeScript / Vite / React | `TypeScript 7.0.2` / `Vite 8.4.2` / `React 19.2.4` | 2026-12-10 |
| Tailwind / Zustand / Zod | `tailwindcss 4.3.5` / `zustand 5.1.0` / `zod 4.6.7` | 2026-12-10 |
| Hono / Drizzle / Better Auth | `hono 5.0.1` / `drizzle-orm 0.45.4` / `better-auth 1.7.30` | 2026-12-10 |
| PostgreSQL image / MinIO image (pinned by digest) | `postgres:17-alpine@sha256:cc4e2396139bef278ab10859a6c70354cdf388d845381a01ca0aadce12f104c0` / `cgr.dev/chainguard/minio:latest@sha256:f0c756e741c11dc1f85618403c28c39915cd5618ce41437aac80dfdfc4579d6d` / `pgsty/mc:latest@sha256:a06865b0188e26e91e710f38ade6025c71de209a90035607822f1518f949e6b9` | 2026-12-10 |
| Playwright / Vitest / Biome | `@playwright/test 1.65.2` / `vitest 4.1.12` / `@biomejs/biome 2.6.10` | 2026-12-10 |

## 10. Global "avoid" list

Next.js · wasm-pack · ffmpeg.wasm (without ADR) · Redux · moment/lodash (use platform APIs) · class-based React · `any` · `localStorage` for project data · floating-point in persisted state · `Date.now()`/`Math.random()` inside the engine (inject clock/RNG) · telemetry/analytics SDKs (none in v1) · any service with a paid tier turned on without approval.
