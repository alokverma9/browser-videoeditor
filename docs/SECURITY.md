# SECURITY — FrameForge

> Applies to code, CI, docs and operations. Security is a **per-phase gate** (§8), not a final-phase activity. Findings of **Medium or higher** stop the phase (A2).

## 1. Scope and threat model

**Assets:** user footage and projects (confidentiality, integrity, availability); BYOK API keys; account sessions; AI credits/quota; infrastructure budget ($0 goal); repository integrity (public).

**Actors:** (a) curious/malicious *other user*; (b) malicious *content* (footage, imported projects, fonts, subtitles, transcripts, filenames, LLM output); (c) anonymous internet attacker/abuser; (d) supply-chain attacker (dependency, GitHub Action, agent skill/MCP); (e) our own mistakes (secrets in git, over-broad tokens).

**Trust boundaries:** browser ↔ API · browser ↔ LLM provider · API ↔ DB/object store · repo ↔ CI ↔ production · agent ↔ filesystem/network.

| STRIDE | Example threat | Primary control |
|---|---|---|
| Spoofing | Session theft / CSRF | HttpOnly+Secure+SameSite cookies, CSRF header, short session age for sensitive ops |
| Tampering | Presign tampering; op log edited; imported project crafted | Server-built keys & size/hash conditions; canonical hashes; schema validation + limits |
| Repudiation | "I didn't delete that project" | `audit_log` for security-relevant events |
| Info disclosure | IDOR on projects; cross-tenant dedup oracle; transcripts in logs | Owner-scoped queries; tenant-scoped objects; log redaction |
| DoS | Giant MP4/project JSON; AI cost drain; upload spam | Parser limits; rate limits; credit ledger; quotas; kill switch |
| Elevation | Prompt injection → destructive edits; XSS → key theft | Intent→op pipeline + approval; strict CSP; no HTML from model output |

## 2. Principles

1. Validate at **every** boundary; reject by default. 2. Untrusted text is **data**, never instructions. 3. Least privilege (tokens, scopes, CORS, CSP, DB roles). 4. Deterministic engine, no ambient authority (no clock/RNG/network inside). 5. Fail closed and say "nothing changed". 6. No secrets in code, logs, URLs or diagnostics. 7. Every security control has a test.

## 3. Client-side controls

**3.1 Headers / CSP** (set in dev server and `public/_headers`; verified by test):
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; font-src 'self'; connect-src 'self' <API origin> <allowlisted LLM origins> <model-weight host>; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` — allow `style-src-attr 'unsafe-inline'` only if a verified library requires it (P3-T09). Plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` (deny camera/mic/geolocation/etc.), `Cross-Origin-Opener-Policy: same-origin-allow-popups`, HSTS in production. `Cross-Origin-Embedder-Policy`/cross-origin isolation stays **off** unless an ADR proves need (ADR-0019).

**3.2 Untrusted media parsing:** hard limits before allocation (max sample count, atom/box size, dimensions, track count, duration); parse in a worker; time/memory budget with abort; fuzz targets (P14); never `eval`/`Function`; unsupported or malformed input yields a specific error, never a crash loop (safe mode, ARCHITECTURE §11).

**3.3 Imported projects / sync downloads:** Zod + Rust validators + `limits` (ARCHITECTURE §4); unknown fields rejected; schema version check; invariants verified before load; **never** auto-execute anything from a project.

**3.4 Rendering text:** React escaping only; no `dangerouslySetInnerHTML`; chat/markdown rendering uses a sanitizing renderer with raw HTML disabled; captions drawn to canvas/GPU textures, not DOM.

**3.5 Storage:** project data is private to the origin; BYOK key in `settings` store (§5.3); no secrets in `localStorage`; diagnostics/folder-mirror exclude keys and text content flags.

## 4. API and backend controls (P13+)

| Area | Requirement |
|---|---|
| AuthN | Better Auth, OAuth redirect flow; secure cookie flags; session rotation on login; logout invalidates server-side |
| AuthZ | Every query scoped by `owner_id`/project ownership **inside the SQL**; never "fetch then check"; IDOR test per endpoint |
| CSRF/CORS | Mutations require `Origin` match + CSRF header; CORS allowlist = our web origin(s) only; no wildcard with credentials |
| Input validation | Zod on every request (body, query, params, headers); body size caps; reject unknown keys; hash/ID format checks |
| SQL | Drizzle/parameterized only; no string-built SQL; DB role with least privilege; migrations reviewed by hand |
| Rate limiting | Edge + per-user limits per API_SPEC §1; auth endpoints strictest; `429` with `RateLimit-*`; abuse logging (no PII) |
| Uploads | Presign server-side: key `{owner}/{hash}`, `Content-Length` and checksum conditions, short expiry (≤ 15 min), per-user concurrency cap; `finalize` verifies sizes/state via DB, never trusts client claims |
| Dedup | **Tenant-scoped only** (ADR-0020). No "exists?" oracle across users; responses identical for "not yours" and "not found" |
| Idempotency | Required on credit-spending and finalize endpoints; replay-safe ledger (`UNIQUE(user_id, idempotency_key, kind)`) |
| Errors | RFC 9457; no stack traces/SQL/paths to clients; `requestId` for correlation |
| Logging | Structured; **never** log transcripts, prompts, captions, filenames, keys, cookies, presigned URLs; IPs only as rotating-salt hashes |
| Webhooks (future) | Verify signature + timestamp tolerance, idempotent handlers, replay window |
| Deletion | Account delete cascades; object purge job; documented limits (DATABASE_SCHEMA B.3) |

## 5. AI, secrets and cost abuse

**5.1 Prompt-injection defenses (ADR-0014):** (1) context builder wraps transcript/metadata as delimited untrusted data and strips filenames/metadata; (2) model emits **intents only**, schema-validated; (3) the **engine** expands intents to primitives and classifies risk; (4) approval UI text is generated from ops, **not** from model prose — model-authored strings (captions/overlays) are shown literally; (5) v1 requires explicit approval for **all** risk classes; (6) caps: ≤ 200 ops/proposal, ≤ 3 revise loops, bounded context size; (7) injection corpus in CI (P10-T08); (8) the model has **no tools, no network, no file access**.

**5.2 Cost/abuse:** hosted AI requires consent + auth + credits; pre-flight cost estimate, **reserve → settle/refund** ledger with idempotency keys; per-user/IP/org rate limits; context windowing; global **kill switch** (env flag) for hosted AI; signup abuse controls on free tier (OAuth only reduces throwaway accounts).

**5.3 BYOK keys:** stored only in IndexedDB `settings` on the user's device; sent only to the selected provider origin (allowlisted in CSP `connect-src`); never synced, logged, mirrored, or included in diagnostics; "Forget key" in settings; cleared on sign-out option. Optional passphrase encryption via WebCrypto is an **A2** decision. UI states plainly: a browser-held key is only as safe as the device.

**5.4 Secrets handling (all environments):** `.env.example` has dummy values only; real values in untracked `.env` (local) / `wrangler secret` and GitHub environment secrets (prod); **gitleaks** pre-commit + CI + full-history scan at phase end; rotate immediately if ever committed (A3: history rewrite only with human approval); secret names documented, values never.

## 6. Privacy and data-flow table (must match the marketed promise; PRD §10)

| Feature | Leaves device? | What exactly | Destination | Gate |
|---|---|---|---|---|
| Edit, preview, export, version control | No | — | — | — |
| Silence removal | No | — | — | — |
| Local captions (Whisper) | Download only | Model weights (no user data) | model host (cached in OPFS) | size shown before download |
| AI planning — BYOK | Yes (text only) | transcript excerpt + timeline summary; **no filenames/metadata/media** | user-chosen provider | per-project consent |
| AI planning — hosted | Yes (text only) | same | our API → provider | per-project consent + auth |
| Cloud sync | Yes | project objects (snapshots, ops, commits — includes clip names, caption text) | our API/R2 | per-project consent |
| Media sync | Yes | asset bytes | R2 (tenant-scoped) | separate consent + quota |
| Account | Yes | OAuth profile id/email | our DB | sign-in |
| Diagnostics | Only if user copies/sends | versions, codec matrix, error codes | user-chosen | manual |
| Telemetry/analytics/crash reports | **None in v1** | — | — | any addition = A2 + privacy doc update |

Any new network call not in this table is a **blocking defect** (A2).

## 7. Supply chain and repository security

- Lockfiles committed; installs in CI use `--frozen-lockfile` / `--locked`; `pnpm` lifecycle scripts disabled by default (`ignore-scripts`), allowlist reviewed.
- GitHub Actions pinned by commit SHA; `permissions: contents: read` by default; no `pull_request_target` with untrusted code; Dependabot for actions + deps.
- New dependency checklist (AGENTS §4): license, maintenance, size, audit results, maintainer reputation; avoid tiny single-purpose packages.
- **Agent skills / MCP servers are executable supply chain:** read `SKILL.md` before install, prefer audited/reputable sources, pin versions, least-privilege tokens, never connect any MCP to production data (`.agent/SKILLS_AND_MCP.md`).
- Branch protection on `main` (human setup): required checks, no force-push, signed commits recommended.
- Public-repo hygiene gate each phase (AGENTS §8).

## 8. Security gate (run every phase end; full run in P14)

```bash
gitleaks detect --redact                     # secrets, full history
cargo audit && cargo deny check              # advisories, licenses, bans, sources
pnpm audit --audit-level=moderate            # JS advisories
osv-scanner --lockfile=pnpm-lock.yaml --lockfile=Cargo.lock
cargo clippy --workspace --all-targets -- -D warnings
pnpm lint && pnpm typecheck
pnpm test && cargo nextest run --workspace   # includes authz/tenancy/injection suites
```

| Theme (OWASP Top 10 categories) | Verify |
|---|---|
| Broken access control | IDOR suite; tenant isolation; role checks; presign scope |
| Cryptographic failures | TLS only, secure cookies, no custom crypto (WebCrypto/`sha2` only), keys not logged |
| Injection | Parameterized SQL; schema validation; no HTML from model; CSP test |
| Insecure design | Threat model current; approval gate tests; limits tests |
| Security misconfiguration | Headers test; CORS allowlist test; no debug in prod; least-privilege tokens |
| Vulnerable/outdated components & supply chain | audit/deny/osv clean; pinned actions; lockfile review |
| Identification & auth failures | session fixation/rotation tests; OAuth state/PKCE; rate-limited auth |
| Software & data integrity | hash verification; golden vectors; signed release tags; no unsigned CI artifacts deployed |
| Logging & monitoring | audit log events present; redaction tests; kill switch tested |
| SSRF / unsafe consumption | API makes outbound calls only to configured provider hosts; response size/time caps |

**P14 additionally:** OWASP ZAP baseline against the local API (Docker), fuzz campaigns, manual review of CSP/headers, review against OWASP ASVS (Level 2 for API/auth parts), dependency license audit.

**Phase-specific checks:** P3 CSP/headers · P4 storage/lock/crash · P5 parser limits/fuzz seeds · P10 injection corpus · P11 BYOK key handling · P13 authz/tenancy/ledger/idempotency/presign · P15 prod config, secrets, rollback.

## 9. Reporting a vulnerability

Use GitHub **Private vulnerability reporting** (Security tab → "Report a vulnerability") on this repository. Please do not open public issues for security problems. Expect acknowledgement within 7 days. Supported version: latest release on `main`.

## 10. Incident basics

Suspected secret leak → revoke/rotate first, then investigate (A3 for history rewrite). Suspected abuse of hosted AI → flip kill switch, review ledger, add limits. Data-exposure bug → disable affected endpoint, patch, write post-mortem in `docs/` (no user data), disclose per policy. Record every incident and its fix in DECISIONS.md.
