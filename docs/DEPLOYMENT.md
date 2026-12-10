# DEPLOYMENT — FrameForge

> **Deployment is the LAST phase (P15).** Until then everything runs locally; Docker Compose provides the backing services. No agent touches a cloud account without explicit approval (A3, [HUMAN_APPROVAL](../.agent/HUMAN_APPROVAL.md)). Costs: **$0 on free tiers**; paid services only where §6 says mandatory.

## 1. Environments

| Env | Where | Data | Phase |
|---|---|---|---|
| **local** | developer machine + Docker Compose | disposable | P0–P14 |
| **ci** | GitHub Actions runners (+ service containers) | ephemeral | P0+ |
| **production** | Cloudflare (Workers + static assets + R2) + Neon | real users | **P15 only** |

No staging environment in v1 (cost/complexity). Preview checks happen locally and in CI; first production deploy is gated and smoke-tested (§5).

## 2. Local development with Docker (P0+)

**What runs where**

| Component | How | Port (127.0.0.1) |
|---|---|---|
| PostgreSQL 17 | Docker Compose (`postgres`) | 5432 |
| MinIO (S3-compatible, stands in for R2) + bucket init | Docker Compose (`minio`, `minio-init`) | 9000 (API), 9001 (console) |
| Web (Vite) | host: `pnpm dev` | 5173 |
| API (Hono on workerd) | host: `pnpm dev:api` (`wrangler dev`) | 8787 |

Why apps run on the host: WebGPU/WebCodecs need the real browser/GPU, HMR is faster, and `wrangler dev` runs the same runtime as production (ADR-0022).

**Compose requirements (`docker-compose.dev.yml`, built in P0-T06)**
- Images pinned by version tag **and** digest (recorded in TECH_STACK §9): `postgres:17-alpine`, `cgr.dev/chainguard/minio`, and `pgsty/mc` for one-shot bucket/user init; `restart: unless-stopped`.
- Ports published only on `127.0.0.1`; no default credentials reused anywhere else.
- Named volumes (`ff_pgdata`, `ff_minio`); healthchecks for both services; `minio-init` creates the bucket and a restricted dev user.
- Env from `.env` (untracked); `.env.example` committed with dummy values.

**Commands**
```bash
cp .env.example .env            # first time; edit if needed
pnpm dev:infra                  # docker compose -f docker-compose.dev.yml up -d --wait
pnpm db:migrate                 # applies Drizzle migrations to local Postgres (P13+)
pnpm dev                        # web
pnpm dev:api                    # api (P11/P13+)
pnpm dev:infra:down             # stop (keeps data) — volume deletion is A3
```

## 3. Environment variables

All variables prefixed `FF_`. Validated with Zod at startup (fail fast with a readable message). **Names only here; values never committed.**

| Variable | Used by | Local | Production source |
|---|---|---|---|
| `FF_DATABASE_URL` | api | `postgres://…@127.0.0.1:5432/frameforge` | Neon connection string (Worker secret) |
| `FF_S3_ENDPOINT` / `FF_S3_BUCKET` / `FF_S3_ACCESS_KEY_ID` / `FF_S3_SECRET_ACCESS_KEY` / `FF_S3_REGION` | api | MinIO values | R2 S3 API credentials (Worker secrets) |
| `FF_AUTH_SECRET` | api | random dev value | Worker secret (≥ 32 random bytes) |
| `FF_AUTH_GITHUB_ID/SECRET`, `FF_AUTH_GOOGLE_ID/SECRET` | api | dev OAuth apps | prod OAuth apps (Worker secrets) |
| `FF_WEB_ORIGIN` / `FF_API_ORIGIN` | api, web | `http://localhost:5173` / `:8787` | prod origins |
| `FF_LLM_PROVIDER` / `FF_LLM_API_KEY` | api (hosted AI) | optional dev key | Worker secret |
| `FF_AI_KILL_SWITCH` | api | `0` | `0/1`, flip to disable hosted AI |
| `FF_LOG_LEVEL` | all | `debug` | `info` |

## 4. CI/CD

| Workflow | Trigger | Does | Phase |
|---|---|---|---|
| `ci.yml` | PR + push to `main` | rust fmt/clippy/nextest, wasm build, pnpm lint/typecheck/test, Playwright e2e | P0 |
| `security.yml` | PR + push + weekly | gitleaks, cargo-audit/deny, pnpm audit, osv-scanner | P0 |
| `fuzz.yml` | manual/weekly | short fuzz runs | P2 |
| `deploy.yml` | manual dispatch / tag `v*` | build → test → **manual approval** → migrate → deploy → smoke | **P15** |

Rules: actions pinned by SHA · `permissions: contents: read` default · deploy job uses a GitHub **environment** with required reviewer (the owner) · least-privilege Cloudflare API token (Workers deploy + R2 for this project only) · no secrets in logs · artifacts never contain `.env`.

## 5. Production architecture (P15)

```
Browser ──HTTPS──▶ Cloudflare Worker (static assets + API routes)
                       ├─▶ Neon Postgres (TLS)
                       ├─▶ R2 (presigned URLs; browser uploads/downloads directly)
                       └─▶ LLM provider (hosted AI only; key in Worker secret)
```
- Web build output served as Workers static assets with `_headers` (CSP etc. from SECURITY §3.1). WASM served with `application/wasm`, long-cache hashed filenames.
- API Worker routes under `/v1/*` and `/api/auth/*`; same registrable domain as the web app (cookie scope).
- R2 bucket private; access only through short-lived presigned URLs; CORS allows our web origin only.
- Migrations run from CI with the owner's approval step, **before** the new Worker version receives traffic; migrations are forward-compatible (expand → migrate → contract across releases).

### P15 steps (human-executed unless noted; each external action is A3)
1. **Preflight (§6).** 2. Create Cloudflare account/project, Neon project, R2 bucket, prod OAuth apps. 3. Agent prepares `wrangler.jsonc`, `_headers`, workflow files. 4. Human sets secrets (`wrangler secret put …`, GitHub environment secrets). 5. Dry-run deploy to a `*.workers.dev` URL. 6. Run migrations (approved). 7. Smoke tests (health, OAuth login, create project, sync round trip, hosted AI with a tiny credit). 8. Enable alerts + kill switch tested. 9. Attach custom domain (optional, paid ≈ domain fee). 10. Tag `v1.0.0`.

## 6. Cost guardrails (free-first)

**Preflight checklist (P15-T01) — re-verify against current official pricing pages before deploying:**
- [ ] Cloudflare Workers Free: requests/day and CPU-time limits fit expected traffic; static asset serving limits understood.
- [ ] R2 Free: 10 GB storage / operation quotas; **default sync excludes media**; per-user storage limit 1 GiB (DATABASE_SCHEMA `user_quota`).
- [ ] Neon Free: storage/compute limits; scale-to-zero cold start acceptable.
- [ ] LLM: hosted AI **off by default** until credits/limits configured; free-tier provider limits are *not guaranteed* — treat as best-effort.
- [ ] Billing alerts set on every account; no payment method attached unless a paid plan is approved.

**Mandatory-spend triggers (needs A2/A3 + owner decision):** exceeding free quotas with real users · commercial-use terms on any free tier changing · needing backups/PITR beyond free retention · custom domain · LLM costs for hosted AI · media sync beyond 10 GB (R2 storage priced per GB-month; egress free).

**Kill switches:** `FF_AI_KILL_SWITCH`, per-user quota to 0, API rate limits, and disabling `sync/*` routes by config flag — all tested in P15-T08.

## 7. Backups and recovery

- Postgres: Neon free retention is limited → scheduled `pg_dump` (CI job or local) **encrypted and stored privately, never in the repo or CI artifacts**; restore drill in P15-T06.
- R2: objects are content-addressed and re-uploadable from clients; no extra backup in v1.
- Clients keep the authoritative copy of projects (local-first); folder mirror protects local data.
- Document RPO/RTO honestly in the README ("best effort, free tier").

## 8. Rollback

- **Worker:** redeploy previous version (Cloudflare versions/rollback) or re-run `deploy.yml` on the previous tag.
- **DB:** forward-fix policy; expand/contract migrations mean the previous Worker version stays compatible with the new schema; destructive steps only after a full release cycle (A3).
- **Static assets:** versioned with the Worker release.
- Rehearse in P15-T09; record timings in this file.

## 9. Observability (free)

Cloudflare analytics/logs within free limits; structured API logs with redaction (SECURITY §4); no third-party telemetry in v1; public status = README badge + GitHub Issues. Add alerts for error rate and quota usage; review monthly.

## 10. Release checklist

CHANGELOG generated (git-cliff) · Phase-End Gate passed · security gate clean · version tag by the human · GitHub release notes · README links updated · post-release smoke · TRACK.md updated.
