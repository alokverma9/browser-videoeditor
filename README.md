# FrameForge

**FrameForge** is a browser-based, local-first video editor with Git-like version control for timelines and an approval-gated AI assistant.

- **Local-first & deterministic:** Your timeline and edit history live in a Rust/WASM engine (`ff-timeline`, `ff-vcs`), persisted locally in IndexedDB and OPFS.
- **Browser-native media:** WebCodecs decoding/encoding and WebGPU compositing run in dedicated Web Workers.
- **Versioned timelines:** Content-addressed snapshots, branches, structural diffs, and three-way merge for video edits.
- **Safe AI assistant:** Structured, approval-gated edit proposals rather than opaque destructive changes.

## Project Status

| Milestone | Scope | Status |
|---|---|---|
| Phase 0 | Foundation: repo, tooling, Docker, CI | Done |
| `v0.7.0` | Local editor MVP (timeline, media, WebGPU preview, H.264/AAC export) | Ready (Phase 7 complete) |
| `v0.9.0` | Version control: commits, branches, visual compare | Planned |
| `v0.11.0` | AI assistant (approval-gated commands, BYOK + local Whisper) | Planned |
| `v0.12.0` | Three-way timeline merge & conflict UI | Planned |
| `v0.13.0` | Optional backend, accounts & project sync (local Docker) | Planned |
| `v0.14.0` | Hardening, security gate & landing page | Planned |
| `v1.0.0` | Production deployment | Planned |

## Quickstart

### Prerequisites

- **Node.js** `24.x` (see `.nvmrc`) and **pnpm** `12.x` (`corepack enable`)
- **Rust** `1.99+` with `wasm32-unknown-unknown` target (configured via `rust-toolchain.toml`)
- **wasm-bindgen-cli**, **binaryen** (`wasm-opt`), **cargo-nextest**, **cargo-deny**, **cargo-audit**, **gitleaks**
- **Docker** (for local Postgres + MinIO backing services)

### Setup & Verification

```bash
pnpm install
pnpm build:wasm
pnpm check
```

### Run Locally

```bash
# Start web dev server (http://localhost:5173)
pnpm dev

# Optional: start local Postgres 17 + MinIO (requires .env)
cp .env.example .env
pnpm dev:infra
```

## Architecture & Documentation

- [Architecture](docs/ARCHITECTURE.md) — system boundaries, Rust/WASM engine, workers, and media pipeline
- [Product Requirements](docs/PRD.md) — goals, non-goals, and performance budgets
- [Tech Stack](docs/TECH_STACK.md) — approved languages, libraries, and pinned versions
- [Security](docs/SECURITY.md) — threat model, CSP, and boundary validation
- [Deployment](docs/DEPLOYMENT.md) — local Docker stack and production architecture

## Contributing

See [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md) for branching, Conventional Commits, pre-commit hooks, and PR checklist rules.

## License

MIT — see [LICENSE](LICENSE).
