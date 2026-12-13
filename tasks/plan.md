# Implementation Plan: Whole-Codebase Review Remediation (form-backend-api)

Source spec: none — scope confirmed by user: five-axis review of the whole codebase at
HEAD `df96320`, then break findings into verifiable tasks. This round is **plan only**:
no code changes, no deletions (see "Dead Code Hygiene" in the review below).

## Overview

`form-backend-api` is a small Cloudflare Workers + Hono + D1 form-backend (541 LOC:
`src/index.ts` 330, `src/services.ts` 114, `src/types.ts` 56, `src/utils.ts` 41).
Public `POST /forms/:formId/submissions` stores arbitrary JSON, enforces a per-form
monthly quota via an atomic-ish `usage` table, and fires optional Resend/SendGrid
email + webhook notifications. Authenticated GETs list/read submissions. Legacy
`/form/...` routes delegate to the same handlers (good reuse).

The review found the happy path sound (parameterized SQL throughout, consistent error
shape, enumeration-safe auth, capped pagination), but three load-bearing problems:
(1) the quota counter can undercount/accept over-limit submissions under concurrency,
(2) auto-created forms are write-only forever (generated `api_key` is never disclosed)
and can be squatted by anyone who submits first, and (3) there are zero tests, so
nothing currently proves behavior. Remediation is sequenced: safety net first
(characterization tests + dead-code removal as its own change), then quota/provisioning
correctness, then security hardening, then behavior-preserving simplification.
The quality bar for all of it is `CONSTRAINTS.md` (added 2026-12-13): floor rules
block always, numbered dimensions (changed-line coverage, dependency/secret/code
scanning, Worker bundle ceiling, architecture boundaries) warn until 2026-12-27
or until Task 11 tooling lands, then block.

## Review Findings (five axes, severity-labeled)

### Correctness

- **Critical:** Quota can be bypassed/undercounted — `src/services.ts:35` returns
  `usage.count < monthlyLimit` **without incrementing** after a lost insert race (that
  submission is stored by `src/index.ts:143` but never counted).
- **Critical:** `monthly_limit = 0` still accepts the first submission —
  `src/services.ts:21-27` returns `true` on successful INSERT of `count = 1` with no
  limit check.
- **Critical:** Store-then-delete quota flow (`src/index.ts:142-171`) exposes an
  over-limit submission to concurrent reads, and `.catch(() => {})` on rollback can
  orphan it permanently while usage stays uncounted.
- **Required:** New-form race — `getOrCreateForm` (`src/index.ts:98-112`) does
  SELECT → plain INSERT → SELECT; concurrent first submissions for one new `formId`
  make the loser throw (unhandled → `onError` 500) even though the form now exists.
- **Required:** Validation ordering — form auto-creation (`src/index.ts:116`) runs
  *before* JSON/object validation (`src/index.ts:122-135`), so invalid/garbage
  payloads still create form rows.
- **Required:** Unstable pagination — list orders by `created_at DESC` only
  (`src/index.ts:267`) at 1-second resolution (`src/index.ts:140`), so same-second
  submissions can repeat/vanish across pages.
- **FYI:** Corrupt stored JSON is silently mapped to `data: null`
  (`src/index.ts:27-31`) with no log line.

### Security

- **Critical:** Auto-created forms are unreadable by design — the generated `api_key`
  (`src/index.ts:104`) is stored and never returned; no endpoint provisions forms or
  rotates keys. Anyone can also *squat* a victim's intended `formId` by submitting
  first, permanently locking the owner out of reads.
- **Required:** No body-size, key-count, or `formId` validation anywhere
  (`src/index.ts:114-135`, `src/utils.ts:39-41` checks top-level shape only);
  `zod` is declared but unused. Unauthenticated storage/cost exhaustion vector.
- **Required:** Wildcard CORS `app.use('/*', cors())` (`src/index.ts:12`) also covers
  the authenticated GETs.
- **Required:** `sendWebhook` fetches an arbitrary URL with no scheme/host/private-IP
  validation and no timeout (`src/services.ts:101-114`); today `webhook_url` is only
  settable via direct DB writes, which limits exposure but not the design risk.
- **Optional:** Plaintext `api_key` at rest (`schema.sql:4`) compared with `!==`
  (`src/index.ts:244`); plaintext per-form mail API keys (`schema.sql:9-10`).
- **Nit:** `X-Forwarded-For` fallback (`src/utils.ts:12`) stores the raw spoofable
  header (comma-list included) when `CF-Connecting-IP` is absent.

### Architecture / Readability / Simplification

- **Required:** Dead code — `jsonError` (`src/utils.ts:17-28`) duplicates
  `errorResponse` (`src/index.ts:14-23`) and is never imported; `Pagination`
  (`src/types.ts:51-56`) is never used; `zod` (`package.json:21`) is never imported
  and is the sole `npm audit` finding (high, GHSA-mrhx-c7xc-m3w5); `ENVIRONMENT`
  (`src/types.ts:3`, `wrangler.jsonc:7`) is never read; `c.set('form')`
  (`src/index.ts:249`) is never consumed (`c.get('form')` has zero callers);
  `.eslintrc.js` extends `@tsconfig/strictest/tsconfig.json` (a tsconfig, not an
  ESLint config) with eslint not installed and no lint script.
- **Required:** `handleCreateSubmission` is ~98 lines mixing provisioning, parsing,
  storage, quota, notifications, and response (`src/index.ts:114-212`).
- **Optional:** `c: any` on all four handler helpers (`src/index.ts:14,114,253,285`)
  discards the `AppEnv` typing that already exists; repeated `c.env.DB as D1Database`
  casts (`src/index.ts:115,254,286`) despite `Env.DB` already being `D1Database`.
- **Optional:** `SELECT *` on `forms` (`src/index.ts:99,110,242`) drags mail secrets
  and `api_key` into code paths that don't need them.
- **FYI (good):** Legacy routes correctly delegate to shared handlers
  (`src/index.ts:215-222,303-318`); backward-compat response fields are documented in
  `README.md:34-43,64-74` but have no deprecation/Sunset plan.

### Performance

- **Required:** Email and webhook are awaited serially before the 201 response
  (`src/index.ts:175-196`) — user latency is coupled to third-party uptime; no
  `waitUntil`, no parallelism, no timeout (see also Security).
- **Optional:** Up to 3 sequential D1 round-trips for quota (`src/services.ts:11-33`)
  plus insert/rollback; COUNT + SELECT list queries are sequential
  (`src/index.ts:258-270`) and could batch/`Promise.all`.
- **Nit:** Separate indexes on `submissions(form_id)` and `(created_at)`
  (`schema.sql:36-37`) vs. a composite `(form_id, created_at DESC)` for the list query.
  Deep `page` offsets are uncapped (`src/utils.ts:30-37`).

### Verification status (reviewer-run, this round)

- `npx tsc --noEmit` → exit 0 (only existing gate).
- No test files, no `test`/`lint`/`typecheck` scripts in `package.json:6-10`.
- `npm audit --omit=dev` → 1 high vulnerability, via unused `zod`.
- Therefore no mutation check was possible: with zero tests, inverting the quota
  condition in `src/services.ts:35` stays green by construction. Adding the safety
  net is Task 1.

### Positive findings (keep)

Parameterized queries everywhere (no injection surface); single consistent error
shape via `errorResponse`; identical 401 for missing-form vs wrong-key
(`src/index.ts:244-247`); pagination capped at 100; notifications never fail an
accepted submission; rollback *attempt* on usage failure; `/` and `/docs` route
discovery.

## Architecture Decisions

- **Characterization before fixes:** land tests that pin current intended behavior
  (from `README.md`) before changing quota/provisioning logic, so Tasks 3–4 are
  verified against behavior, not opinion. Test harness choice is an open question
  (Workers pool vs. fake-D1 stub) — see Open Questions.
- **Refactors separate from fixes** (per code-review + simplification skills):
  dead-code removal (Task 2) and typing/splitting (Tasks 8–9) are behavior-preserving
  changes landed independently of the correctness/security fixes.
- **Quota becomes increment-first/atomic:** replace store-then-delete with an atomic
  increment-then-store (decrement only on store failure). This removes the
  visible-over-limit window and the free-submission race in one move.
- **Validate at the boundary, before any writes:** body shape/size and `formId`
  format are checked before form provisioning or storage.
- **Notifications move off the response path:** `executionCtx.waitUntil` +
  `Promise.allSettled` + `AbortSignal.timeout`, preserving "accepted submission
  always returns 201".
- **No new dependencies beyond the test harness** (dependency discipline): removing
  `zod` is preferred over upgrading it; any harness dep must be justified in Task 1.
- **`CONSTRAINTS.md` is the quality bar** (constraint-driven-development, 2026-12-13):
  floor (no new suppressions/stubs/skips/secrets, no empty-catch silences) blocks
  always; changed-line coverage ≥80%, no dependency findings ≥high, Worker gzip
  ≤24.63 KiB (today 24.51 KiB measured + 0.5%), and import-boundary rules are
  enforced with numbers and named commands. Tooling for coverage/scanners/bundle/
  architecture lands in Task 11; until then those rows are specified-but-pending,
  never reported as passing. Accessibility/LCP/CLS explicitly excluded — JSON API,
  no URL to run axe/Lighthouse against.

## Dependency Graph

```
Task 1 (tests) ──┬─► Task 3 (quota) ──► Task 7 (notifications) ──► Checkpoint
                 ├─► Task 4 (provision/validate) ──► Task 5 (limits) ──► Checkpoint
Task 2 (dead code, independent) ──► Task 11 (constraint tooling) ──► Checkpoint (foundation)
Task 11 also needs Task 1 (coverage runner) for its coverage row
Task 6 (auth/CORS hardening, depends on Task 4's provisioning decision)
Task 8 (typing) ──► Task 9 (split handler / stable pagination) ──► Task 10 (config/docs)
```

Tasks 3 and 4 both edit `src/index.ts` handler flow — sequence them, don't parallelize.

## Task List

See `tasks/todo.md` for full task cards (acceptance criteria, verification, files).

### Phase 1: Foundation
- [ ] Task 1: Test harness + characterization tests
- [ ] Task 2: Remove dead code, broken lint config, unused vulnerable `zod`
- [ ] Task 11: Install `CONSTRAINTS.md` tooling (floor guard, coverage, bundle ceiling, architecture check)

### Checkpoint: Foundation (after Tasks 1, 2, 11)
- [ ] Tests pass, `tsc --noEmit` clean, `npm audit` clean, manual smoke of POST→GET flow
- [ ] CONSTRAINTS.md checkers green (floor guard, bundle ceiling, architecture), or
      explicitly still inside their warn-until-2026-12-27 window with the date recorded

### Phase 2: Correctness (quota + provisioning)
- [ ] Task 3: Make quota counting atomic and limit-honest
- [ ] Task 4: Validate before provisioning; race-safe form creation

### Checkpoint: Correctness
- [ ] Concurrent-load test: exactly `limit` submissions stored/counted, rest 429
- [ ] Invalid payloads create zero form/submission rows

### Phase 3: Security hardening
- [ ] Task 5: Enforce body-size / field / formId limits
- [ ] Task 6: Harden read auth (hashed keys) and scope CORS
- [ ] Task 7: Bound notifications (timeout, SSRF validation, off response path)

### Checkpoint: Security
- [ ] Oversized/malformed inputs rejected with consistent error shape
- [ ] Slow/dead webhook no longer delays or fails submissions

### Phase 4: Simplification (behavior-preserving)
- [ ] Task 8: Type the handlers (remove `any`), stop hauling secrets via `SELECT *`
- [ ] Task 9: Split `handleCreateSubmission`; stable pagination ordering
- [ ] Task 10: Config/docs hygiene (wrangler vars, composite index, legacy Sunset note)

### Checkpoint: Complete
- [ ] All acceptance criteria met; full test suite + typecheck green
- [ ] Ready for human review before merge/deploy

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Quota rewrite changes accepted/rejected counts for forms near limits | Med | Characterization tests first (Task 1); atomic-increment design (Task 3); ship behind tests, not by flag (single-module Worker) |
| New `formId` validation rejects existing production IDs | High | Open question Q2: inspect real IDs before enforcing charset; if unsure, enforce length-only |
| Hashing `api_key`s locks out existing forms | High | Task 6 includes backfill/dual-accept migration step; never hash in place without a migration plan |
| Removing "dead" code that is actually used externally (legacy fields) | Med | Task 2 removes only unimported code/deps; compat response fields stay until a Sunset decision (Q3) |
| Test harness (Workers pool) is heavy/slow in CI | Low | Open question Q1; fallback is a faithful fake-D1 stub covering the 8 SQL statements used |
| D1 schema/index changes need manual `wrangler d1 execute` in each env | Low | Task 10 documents the exact commands; code must not depend on index for correctness |
| Constraint bar set above today's reality (0% coverage, 1 high vuln) goes red forever and gets ignored | Med | `CONSTRAINTS.md` uses ratchets (must-not-fall / must-not-grow) + warn-until-2026-12-27 posture; fixed numbers apply to *changed* lines and new findings, not whole-repo inheritance |
| Agent games the bar (weakens thresholds, skips tests, adds suppressions to reach green) | Med | Floor blocks suppressions/stubs/skips/secrets and local weakening of `CONSTRAINTS.md`; review diffs it against the branch point; at least the dependency/secret/bundle checks are external to the project's own tests |

## Open Questions

- **Q1 (Task 1):** Test harness — `@cloudflare/vitest-pool-workers` (real D1/SQLite,
  heavier) or a hand-written fake `D1Database` stub (fast, risks SQL drift)?
- **Q2 (Task 4):** What `formId` shapes exist in production today? Charset restriction
  (`[A-Za-z0-9_-]{1,128}`) is proposed but must not orphan existing forms.
- **Q3 (Tasks 6, 10):** Provisioning model — who issues `api_key`s and how does the
  owner learn them? (Admin endpoint? Seed-on-deploy? Return-once on creation?) This
  decides whether auto-create survives at all. Also: deprecation timeline for legacy
  routes/response fields?
- **Q4 (Task 5):** Acceptable payload ceilings — proposed starting defaults: 64 KB
  body, 100 top-level keys, 128-char `formId`. Confirm or adjust.
- **Q5 (Task 6):** CORS policy for the public POST (any-origin is arguably the product)
  vs. authenticated GETs (allowlist via env var?). Is there a known frontend origin list?

## Resolved 2026-12-13 (constraint interview — recorded in CONSTRAINTS.md)

- **Dimensions enforced:** changed-line coverage, security scanning (deps/secrets/code),
  Worker bundle budget, architecture boundaries. Accessibility + LCP/CLS excluded:
  JSON API, no URL/UI to run axe/Lighthouse against.
- **Failure posture:** floor blocks always; numbered dimensions warn until
  2026-12-27 or Task 11 tooling lands, then block.
- **Targets:** measure-and-hold ratchets (coverage today 0%, bundle today
  24.51 KiB gzip) plus fixed floors (types = 0 errors, vulns < high,
  changed-line coverage ≥ 80% once the Task 1 runner exists).
- **Time budgets:** BUILD (types + floor guard) <5s per edit; VERIFY (tests +
  changed-line coverage) ≤90s at task end; scanners/bundle/architecture in
  REVIEW/CI.
