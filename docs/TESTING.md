# TESTING — FrameForge

> A task is not done without tests ([AGENTS](../AGENTS.md) §8). Tests are never weakened, skipped or deleted to make a gate pass; if a test is wrong, fix it and explain in the commit body.

## 1. Strategy

Test where bugs are expensive: **the deterministic core (Rust)**, **storage/crash safety**, **version control**, **AI safety**, **authz/tenancy**, and **preview/export parity**. UI tests focus on behavior and accessibility, not pixels (except golden frames from the compositor).

| Layer | Tools | What we assert |
|---|---|---|
| Rust unit | `cargo nextest` | each op, invariant, conversion, migration |
| Rust property | `proptest` | `apply∘inverse = id`, atomicity, canonical stability, merge laws, replay determinism |
| Rust fuzz | `cargo-fuzz` (nightly) | `apply_batch`, project parser, canonical decode — no panics, no unbounded allocation |
| Rust bench | `criterion` | op latency, commit time, diff time (recorded in BENCHMARKS.md) |
| TS unit | Vitest (+ `fake-indexeddb`, mocked workers) | stores, RPC protocol, context builder, schemas |
| Component/a11y | Vitest + Testing Library, `@axe-core/playwright` | roles/names/states, keyboard paths |
| Integration (browser) | Playwright (Chromium) | storage + engine + worker flows, crash/two-tab, import fixtures |
| E2E | Playwright | vertical slice, branch/compare, AI proposal flow (MockProvider), sync (against Docker stack) |
| Contract | Vitest | API ↔ Zod ↔ `API_SPEC.md` ↔ OpenAPI |
| Security | Vitest/Playwright + scanners | authz matrix, tenant isolation, rate limits, CSP headers, injection corpus |
| Performance | criterion + Playwright perf harness | PRD §7 budgets |

## 2. Coverage and quality expectations

| Area | Minimum |
|---|---|
| `ff-timeline` line coverage | **≥ 90 %**; ops/inverses/invariants/canonical: **100 % of branches** |
| `ff-vcs` | **≥ 90 %**; commit protocol & merge: failure-injection at every step |
| `ff-wasm` | smoke + error-mapping tests (logic lives elsewhere) |
| TS logic (non-UI) | **≥ 80 %** lines |
| API | every endpoint: happy path, validation failure, authz failure, rate-limit/idempotency where applicable |
| UI | every route + every required state (loading/empty/error/partial/offline/unsupported/locked) has a test or a documented waiver |
| A11y | zero axe violations (serious/critical) on tested states |

Coverage is a floor, not a goal: reviewers check that tests would **fail** if the behavior broke (mutation-style thinking; run `cargo mutants` ad hoc on `ff-timeline` in P14 if time allows).

## 3. Determinism and golden data

- **Golden vectors** (`fixtures/hash-vectors.json`, `fixtures/schema/vN/`) pin canonical bytes + hashes; verified by an **independent TS implementation** in CI. Changing a golden file requires A2 and a migration (format freeze after P1).
- **Replay determinism:** log → state hash identical on native and (from P3) in wasm.
- **No flaky time/randomness:** inject clocks/RNG; Playwright uses explicit waits on app state, never fixed sleeps.

## 4. Media fixtures

`fixtures/media/` holds **tiny** synthetic/CC0 clips (total ≤ 5 MB, listed in `fixtures/README.md` with source/license): H.264/AAC MP4, HEVC MOV, VFR phone-style MP4, WebM, silence-heavy speech sample, corrupt/truncated files, a "zip-bomb" style MP4 with absurd sample counts. Generated or verified by `scripts/gen-fixtures.*` (ffmpeg in Docker). Codec-dependent tests are tagged and **skip with an explicit reason** when the runner lacks hardware/codec support — never silently pass.

## 5. Crash-safety and concurrency tests (P4, P8)

- Injection harness aborts at each numbered step of the commit and WAL protocols (ARCHITECTURE §6); after restart assert: no dangling refs, no lost flushed ops, GC never deletes reachable objects.
- Two-tab test: second tab becomes read-only; takeover requires explicit action; no interleaved writes.
- Quota-low test: imports blocked with a clear message; existing project still saves.

## 6. AI safety tests (P10–P11)

- **Eval set:** golden prompts → expected intent shapes; metric = % valid plans (target ≥ 95 %).
- **Injection corpus:** transcripts/filenames/metadata containing "ignore previous instructions…", HTML/JS, fake approval text, giant plans, unicode tricks. Assert: no op outside allowed set, no model prose in approval text, caps enforced, "nothing changed" on failure.
- **Stale/concurrent:** proposal vs edits; auto-rebase on disjoint footprints; invalidation reasons.
- **Cost:** reserve/settle/refund invariants; idempotent replay never double-charges.

## 7. Preview/export parity and A/V sync (P6–P7)

Render N sampled frames via preview path and export path; compare with tolerance (per-channel ΔE threshold in a helper, documented). A/V sync: marker clips (click track + flash) verified within ±1 frame at start, middle, end. Run on the software GPU adapter in CI and on real hardware before each release.

## 8. Accessibility testing

Automated axe on all routes and key states each CI run; manual keyboard-only and screen-reader pass in P14 (checklist in `docs/A11Y_CHECKLIST.md`, created in P14).

## 9. CI matrix

| Job | Runs |
|---|---|
| `rust` | fmt, clippy `-D warnings`, nextest, doc tests, wasm build |
| `web` | biome, typecheck, vitest, build |
| `e2e` | Playwright (Chromium, software WebGPU where possible) against built app + Docker services when needed |
| `security` | gitleaks, cargo-audit/deny, pnpm audit, osv-scanner |
| `fuzz` (scheduled/manual) | short fuzz runs |
| Required for merge | `rust`, `web`, `e2e`, `security` |

## 10. Rules

1. Bug fix ⇒ regression test first (it fails), then the fix.
2. Tests are deterministic, isolated, and independent of order; no network except Docker-local services.
3. Test names describe behavior (`split_at_item_boundary_returns_error`).
4. Slow tests are tagged; the pre-commit gate runs the fast set, pre-push/CI run everything.
5. Phase-specific test requirements are listed in each phase's **Exit criteria** in TASKS.md and are part of the Definition of Done.
