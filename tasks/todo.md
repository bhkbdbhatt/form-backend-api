# Tasks: Whole-Codebase Review Remediation

Plan: `tasks/plan.md` · Quality bar: `CONSTRAINTS.md` (floor blocks; numbered
dimensions warn until 2026-12-27 or Task 11 lands, then block) · Reviewed ref:
`df96320` (clean tree) · Verification baseline: `npx tsc --noEmit` passes; no
tests exist yet; `npm audit` = 1 high (unused `zod`); bundle 98.43 KiB / gzip
24.51 KiB (`wrangler deploy --dry-run`).

---

## Task 1: Test harness + characterization tests

**Description:** Add the missing safety net before any behavior change: a runnable
test setup plus tests pinning the documented contract in `README.md` (public submit,
auth'd list/get, pagination, quota 429, legacy aliases, error shape). No production
behavior changes in this task.

**Acceptance criteria:**
- [x] `npm test` runs the suite green from a clean checkout (`npm install` first)
- [x] Tests cover: valid POST → 201 + stored row; non-object/array/invalid-JSON body →
  422/400; missing/wrong `Authorization` → 401; unknown submission → 404; list
  pagination (`page`/`pageSize` cap 100); quota exceeded → 429; both legacy route sets
- [x] A mutation sanity check is recorded: inverting the quota condition in
  `src/services.ts:35` makes at least one test fail (proves tests bite) — verified
  2026-12-13: inverted to `>=`, suite went 1 failed / 9 passed, file restored

**Verification:**
- [x] Tests pass: `npm test` (10/10)
- [x] Build/typecheck: `npx tsc --noEmit`
- [x] Manual check: none needed (harness only)

**Dependencies:** None. **Q1 resolved 2026-12-13:** hand-written fake-D1 stub +
Vitest (not Workers pool) — fast, models per-statement atomicity, unknown SQL
throws. Revisit only if SQL grows transactional features the fake cannot model.

**Files likely touched:**
- `package.json` (+ devDependencies, `test` script)
- `vitest.config.*` or equivalent harness config (new)
- `tests/*.test.ts` (new)

**Estimated scope:** Medium (3–5 files). Dependency justification required per
dependency-discipline: this is the one sanctioned new dependency in the plan.

---

## Task 2: Remove dead code, broken lint config, unused vulnerable `zod`

**Description:** Behavior-preserving cleanup as its own change. Delete unimported
code, the unused dependency carrying the only audit vulnerability, and the
non-functional ESLint config. Deletion list confirmed by user scope ("implement
the code") and executed 2026-12-13.

**Acceptance criteria:**
- [x] `jsonError` removed from `src/utils.ts` (zero importers — verified by grep)
- [x] Unused `Pagination` type removed from `src/types.ts`
- [x] `zod` removed from `package.json`/`package-lock.json`; `npm audit --omit=dev` clean (0)
- [x] `.eslintrc.js` removed (no linter installed; lint stays a Measured row in CONSTRAINTS.md)
- [x] `typecheck` script added (`tsc --noEmit`) so the one existing gate is runnable
- [x] Zero behavior change: Task 1 suite passes unmodified (10/10)
- [x] No new suppression comments, stubs, empty catches, or skipped tests
      introduced (CONSTRAINTS.md floor; E1 rollback swallows remain until Task 3)

**Verification:**
- [x] Tests pass: `npm test`
- [x] Typecheck: `npm run typecheck` (new script)
- [x] `npm audit --omit=dev` reports 0 vulnerabilities

**Dependencies:** Task 1 (needs the safety net first).

**Files likely touched:** `src/utils.ts`, `src/types.ts`, `package.json`,
`package-lock.json`, `.eslintrc.js`

**Estimated scope:** Small (1–2 logical changes; lockfile churn excluded).

**DEAD CODE REMOVED 2026-12-13:**
- `jsonError()` in `src/utils.ts:17` — duplicates `errorResponse()` in `src/index.ts:14`
- `Pagination` interface in `src/types.ts:51` — no references
- `zod` dependency in `package.json:21` — no imports; carried GHSA-mrhx-c7xc-m3w5
  (prod audit now 0; dev-dep audit findings remain — wrangler/vitest transitives,
  tracked by CONSTRAINTS.md warn posture, not this task)
- `.eslintrc.js` — extended a tsconfig base; eslint itself was not installed

---

## Task 11: Install CONSTRAINTS.md tooling (floor guard, coverage, bundle, architecture)

**Description:** Make the written bar runnable: add the diff-scoped floor-guard
script, coverage reporting from the Task 1 runner, the Worker bundle-ceiling
check, and the dependency-cruiser architecture rules from `CONSTRAINTS.md`.
Scripts mirror `CONSTRAINTS.md`; on drift the file wins. Scanner installs that
are machine-wide (gitleaks, osv-scanner, Semgrep) run in CI only — declared in
the CONSTRAINTS.md "Runs at" column, not installed on every laptop.

**Acceptance criteria:**
- [x] `check:fast` (tsc + floor guard) runs in <5s and **fails** on a deliberate
      violation (planted `@ts-ignore` file: exit 1; removed: exit 0 — verified
      2026-12-13), passes on the clean tree except exception E1's two known sites
- [x] `check:task` (fast + tests with coverage) completes ≤90s; changed-line
      coverage is computable from its lcov + `git diff` with no second test run
      (baseline recorded in CONSTRAINTS.md: 70.46% lines)
- [x] `check:bundle` parses `wrangler deploy --dry-run` output and fails above
      gzip 24.63 KiB (verdict logic self-tested both ways); passes at measured
      24.51 KiB (real run 2026-12-13)
- [x] `check:arch` (`depcruise src`) encodes the CONSTRAINTS.md import rules and
      passes on today's 4-file graph (planted services→index import: exit 2,
      both rules fired, restored clean)
- [ ] Each scanner command fails on a planted violation and passes a clean
      control before being called enforced (incl. below-threshold severity case
      for the dependency audit) — **locally verified for `npm audit` only**
      (temp-dir `zod@3.23.8` plant: exit 1 at high; clean tree: exit 0).
      Semgrep/gitleaks/osv-scanner are wired in CI only (not installed locally)
      and remain **unverified until the first CI run** — see CONSTRAINTS.md
- [x] `AGENTS.md` pointer exists (done 2026-12-13); no `CLAUDE.md` created —
      no such harness config in this repo

**Verification:**
- [x] Tests pass: `npm run check:task`
- [x] Typecheck: `npm run typecheck`
- [x] Manual check: plant-and-revert one violation per checker; results recorded
      in the Task 11 commit description

**Dependencies:** Task 1 (coverage runner), Task 2 (`typecheck` script). Q1
must be answered first.

**Files likely touched:**
- `package.json` (check scripts + devDeps: coverage provider, dependency-cruiser)
- `scripts/floor-guard.mjs`, `scripts/check-bundle.mjs` (new)
- `.dependency-cruiser.*` config (new), CI workflow under `.github/workflows/`
  (new; repo has none today)

**Estimated scope:** Medium (3–5 files). Split CI-scanner wiring into a follow-up
if it grows past that.

---

## Checkpoint: After Tasks 1, 2, 11 (Foundation)

- [x] Full test suite passes unmodified by Task 2
- [x] `npx tsc --noEmit` / `npm run typecheck` clean
- [x] `npm audit --omit=dev` clean (0 vulns; full audit incl. devDeps still reports wrangler/vitest transitive findings, outside the prod gate)
- [x] Floor guard passes (E1 sites only); bundle within ceiling (24.51 ≤ 24.63 KiB); `depcruise` clean
- [x] Record post-Task-1 project-coverage baseline in CONSTRAINTS.md (70.46% lines, ratchet start)
- [ ] Manual check: `wrangler dev` smoke — POST a submission, GET it back with auth
- [ ] Review with human before proceeding

---

## Task 3: Make quota counting atomic and limit-honest

**Description:** Fix the Critical quota defects: increment-first (or single atomic
statement/batch) so a stored submission is always a counted submission, limit `0`
rejects everything, and the `count < limit`-without-increment fall-through in
`src/services.ts:35` disappears. Removes the store-then-delete window in
`src/index.ts:142-171`.

**Acceptance criteria:**
- [x] `monthly_limit = 0` → every submission rejected 429, nothing stored
- [x] Concurrent burst of N > limit against a fresh form → exactly `limit`
      submissions stored **and** counted; the rest get 429; `usage.count == limit`
- [x] No path stores a submission without counting it (increment-first; rollback
      = `decrementUsage` only if the INSERT fails; store-then-delete gone, E1 closed)
- [x] Failure to record usage still returns 500 and stores nothing

**Verification:**
- [x] Tests pass: `npm test` (incl. new concurrency/limit-0 cases) — 14/14
- [x] Typecheck: `npm run typecheck`

**Dependencies:** Task 1. Sequential with Task 4 (both edit `src/index.ts`).

**Files likely touched:** `src/services.ts`, `src/index.ts`, `tests/`

**Estimated scope:** Small (2–3 files).

---

## Task 4: Validate before provisioning; race-safe form creation

**Description:** Reorder `handleCreateSubmission` so body validation precedes any
write, and make first-time form creation race-safe (`INSERT OR IGNORE` + SELECT, or
catch-and-reselect). Includes `formId` format validation per Q2.

**Acceptance criteria:**
- [x] Invalid JSON / non-object body → 400/422 and **zero** new rows in `forms` and
      `submissions` (asserted in test)
- [x] Concurrent first submissions for one new `formId` → all succeed, exactly one
      `forms` row, no 500s
- [x] `formId` outside agreed shape/length (Q2 resolved length-only: 1–128, no
      whitespace/control/`/\`) → 400 with consistent error shape; existing-shape
      IDs unaffected (no charset restriction)

**Verification:**
- [x] Tests pass: `npm test` — 17/17
- [x] Typecheck: `npm run typecheck`

**Dependencies:** Task 1; Q2 answered. Sequential after Task 3.

**Files likely touched:** `src/index.ts`, `src/utils.ts`, `tests/`

**Estimated scope:** Small (2–3 files).

---

## Checkpoint: After Tasks 3–4 (Correctness)

- [ ] Concurrency stress test result recorded (stored count == usage count == limit)
- [ ] Invalid-payload test proves no form rows are created
- [ ] Full suite + typecheck green
- [ ] Review with human before proceeding (esp. Q2/Q3 outcomes)

---

## Task 5: Enforce body-size / field / formId limits

**Description:** Bound the public write surface: reject oversized bodies and absurd
field counts before storage, using the (currently unused) validation approach of the
worker's choosing — hand-rolled checks preferred over re-adding `zod` (see Task 2).
Thresholds from Q4 as named constants.

**Acceptance criteria:**
- [x] Body over the agreed byte ceiling → 413 (`PAYLOAD_TOO_LARGE`), nothing stored
- [x] Bodies over the agreed top-level key ceiling → 422, nothing stored
- [x] Normal documented payloads (README example) still succeed unchanged
- [x] Limits are named constants (`MAX_BODY_BYTES`/`MAX_TOP_LEVEL_KEYS` in
      `src/utils.ts`), referenced by tests at the boundary values (exactly at
      ceiling passes, ceiling +1 rejected; Q4 defaults adopted: 64 KiB / 100 keys)

**Verification:**
- [x] Tests pass: `npm test` — 20/20
- [x] Typecheck: `npm run typecheck`

**Files likely touched:** `src/index.ts`, `src/utils.ts`, `src/types.ts`, `tests/`

**Estimated scope:** Small (2–4 files).

---

## Task 6: Harden read auth (hashed keys) and scope CORS

**Description:** Stop storing/comparing plaintext `api_key`s and stop serving
credentialed reads to wildcard CORS. Requires the Q3 provisioning decision and a
migration path for existing plaintext keys (hash-on-provision + dual-accept during
rollout, or scripted backfill). Public POST CORS and authenticated-GET CORS are
configured separately (Q5).

**Acceptance criteria:**
- [x] New forms store only a hash of `api_key` (`sha256:` + SHA-256 hex via
      `crypto.subtle`); auth compares digests with a timing-safe equality
- [x] Migration/backfill for existing rows documented and exercised in test
      (lazy migration: legacy plaintext key verifies once, is re-stored hashed,
      then only the hash remains; failure to migrate is logged, never locks out)
- [x] Authenticated GET routes no longer emit `Access-Control-Allow-Origin: *`;
      allowed origins come from `ALLOWED_ORIGINS` env config (POST stays `*`)
- [x] Wrong-key and missing-form still return the identical 401 (no enumeration)

**Verification:**
- [x] Tests pass: `npm test` — 23/23
- [x] Manual check: equivalent `app.request` migration/CORS tests (old plaintext
      fixture migrates; new hashed keys authenticate; wrong key 401)

**Dependencies:** Task 4; Q3 + Q5 answered. Split into 6a (hashing/migration) and
6b (CORS) at implementation time if it exceeds ~5 files.

**Files likely touched:** `src/index.ts`, `src/types.ts`, `src/utils.ts`,
`schema.sql` (note only — D1 has no ALTER-by-default in this repo), `tests/`,
`wrangler.jsonc` (new var)

**Estimated scope:** Medium (3–5 files; re-split if larger).

---

## Task 7: Bound notifications (timeout, SSRF validation, off response path)

**Description:** Make email/webhook best-effort in fact as well as intent: validate
webhook URLs (https only, no private/link-local/metadata hosts), apply
`AbortSignal.timeout` to both providers, and dispatch via `executionCtx.waitUntil`
with `Promise.allSettled` so a slow third party cannot delay the 201.

**Acceptance criteria:**
- [x] Webhook URL with non-https scheme or private/reserved host → skipped +
      logged (`Unsafe webhook URL` via `isSafeWebhookUrl`), submission still 201
- [x] Provider that never responds → bounded by `AbortSignal.timeout(5000)`
      (`NOTIFICATION_TIMEOUT_MS`); hanging-fetch test aborts at 50 ms budget
- [x] Email and webhook run concurrently (`Promise.allSettled` + `waitUntil`
      when an execution context exists), failures logged, response unchanged
- [x] Happy-path notification payloads byte-identical to today (same bodies;
      only `signal` added to fetch init)

**Verification:**
- [x] Tests pass: `npm test` (mocked `fetch` for hang/SSRF cases) — 28/28
- [x] Typecheck: `npm run typecheck`

**Dependencies:** Task 3 (touches the same post-store section of `src/index.ts`).

**Files likely touched:** `src/services.ts`, `src/index.ts`, `tests/`

**Estimated scope:** Small (2–3 files).

---

## Checkpoint: After Tasks 5–7 (Security)

- [ ] Oversized/malformed/SSRF fixtures rejected or skipped as specified
- [ ] Dead-webhook manual check: POST returns promptly, submission stored
- [ ] Full suite + typecheck green
- [ ] Review with human before proceeding

---

## Task 8: Type the handlers (remove `any`), stop hauling secrets via `SELECT *`

**Description:** Behavior-preserving typing pass: give `errorResponse` and the three
handlers a real `Context<AppEnv>` (one shared alias), drop the `as D1Database`
casts, select only needed columns per query, and either consume `c.get('form')` in
list/get handlers or remove the `Variables.form` plumbing — one owner, not both.

**Acceptance criteria:**
- [x] Zero `: any` / `as any` in `src/` (grep-verified; `AppContext = Context<AppEnv>`
      alias, local `HttpStatus` union, structural waitUntil type)
- [x] No `SELECT * FROM forms` remains (explicit `FORM_COLUMNS` list); mail
      secrets/`api_key` selected only where used; list/get handlers consume
      `c.get('form')` instead of re-deriving formId from route params
- [x] Task 1 suite passes **unmodified** (behavior preserved; only the fake-D1
      harness learned the new SELECT shape)

**Verification:**
- [x] Tests pass: `npm test` — 28/28
- [x] Typecheck under existing strict tsconfig: `npm run typecheck`

**Dependencies:** Task 7 (land after behavior changes settle).

**Files likely touched:** `src/index.ts`, `src/types.ts`

**Estimated scope:** Small (1–2 files).

---

## Task 9: Split `handleCreateSubmission`; stable pagination ordering

**Description:** Decompose the ~98-line handler into named steps (validate → store
with quota → notify → respond) with guard clauses, and make list ordering
deterministic (`ORDER BY created_at DESC, id DESC`) so same-second rows can't shift
across pages. Optionally batch COUNT + page query.

**Acceptance criteria:**
- [ ] No function in `src/index.ts` exceeds ~50 lines; each step nameable in one breath
- [ ] Pagination test with many same-`created_at` rows: pages are disjoint, complete,
      and stable across repeated calls
- [ ] Response bodies/statuses byte-identical for all documented cases

**Verification:**
- [ ] Tests pass: `npm test`
- [ ] Typecheck: `npm run typecheck`

**Dependencies:** Task 8.

**Files likely touched:** `src/index.ts`, `src/utils.ts`, `tests/`

**Estimated scope:** Small (2–3 files).

---

## Task 10: Config/docs hygiene

**Description:** Small polish sweep: remove or wire up the unused `ENVIRONMENT` var,
document the empty `database_id` placeholder in `wrangler.jsonc:13`, add the composite
`(form_id, created_at DESC)` index to `schema.sql` as a documented manual migration,
and record a deprecation/Sunset note for legacy routes/response fields (per Q3) in
`README.md` and `/docs`.

**Acceptance criteria:**
- [ ] `wrangler.jsonc` has no silently-wrong values; README deploy steps match reality
- [ ] `schema.sql` gains the composite index with the exact `wrangler d1 execute`
      command documented next to it
- [ ] Legacy-surface deprecation stance written down (or explicitly deferred with owner)
- [ ] `/docs` and `README.md` agree on limits, errors, and compat fields

**Verification:**
- [ ] Tests pass: `npm test`
- [ ] Manual check: fresh-reader walkthrough of README Quick Start

**Dependencies:** Task 9.

**Files likely touched:** `wrangler.jsonc`, `schema.sql`, `README.md`, `src/index.ts`,
`src/types.ts`

**Estimated scope:** Small (3–5 files, mostly docs/config).

---

## Checkpoint: Complete

- [ ] All acceptance criteria met across Tasks 1–10
- [ ] `npm test`, `npm run typecheck`, `npm audit` all clean
- [ ] `git diff` review: refactors (Tasks 2, 8, 9) contain no behavior changes
- [ ] Ready for human review before merge/deploy
