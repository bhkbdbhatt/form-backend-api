# Constraints

Last reviewed: 2026-12-13 by repo maintainer
Quality bar for `form-backend-api`. Read before writing code (see `AGENTS.md`).
`CONSTRAINTS.md` is canonical; scripts in `package.json` are convenience wrappers
and lose on drift. Tightening this file is silent; loosening it must be loud
(own row in the PR/commit description). This file does not get weakened to make
a change pass.

Enforcement posture (decided 2026-12-13): the **floor blocks always**. Every
numbered dimension below **warns until 2026-12-27, then blocks**, and blocks
immediately once its Task 11 tooling lands, whichever is sooner. Dimensions
whose tooling is not yet installed are marked *pending install (Task 11)* —
they are specified here, not yet enforced, and must not be reported as passing.

## Floor (always enforced, no setup required)

- No new suppression comments: `@ts-ignore`, `@ts-expect-error` without a linked
  reason, `eslint-disable`, `istanbul ignore`, `Stryker disable`, `nosemgrep`,
  `gitleaks:allow`, `# noqa`, `# type: ignore`
- No unimplemented stubs: `throw new Error("Not implemented")`, empty
  `catch {}`, and `.catch(() => {})` swallowing a failure into silence
- No skipped or deleted tests without a reason in the commit message
- No secrets in source (API keys, tokens, `.env` values); report a leaked
  secret by rule + location only, never by value (`--redact` is not optional)
- No weakening of this file, coverage thresholds, or severity levels in the
  same change that is failing them

Floor status today: **passes with exception E1** (below). Verified 2026-12-13:
zero suppression comments, stubs, test skips, or secrets in `src/`; the only
empty-catch swallows are the two rollback deletes covered by E1.

## Enforced with numbers

| Dimension | Rule | Checked by | Runs at | Status/install |
|-----------|------|-----------|---------|----------------|
| Types | Zero type errors | `npm run typecheck` (`tsc --noEmit`) | every edit (BUILD, <5s) | **Pass** — verified repeatedly, exit 0 |
| Floor guard | No new suppressions/stubs/skips/secrets in the diff | `node scripts/floor-guard.mjs` (diff-scoped, exit 0/1/2; `--all` for full scan) | every edit (BUILD) | **Pass with E1** — planted `@ts-ignore` file verified exit 1 on 2026-12-13, clean exit 0 after removal |
| Coverage (changed lines) | ≥ 80% of changed lines covered | `vitest run --coverage` (v8, lcov in `coverage/`) intersected with `git diff` at review (no second test run; intersection is manual until scripted) | task end (VERIFY, ≤90s), CI | **Reporting installed** (Task 11). Baseline 2026-12-13: **70.46% lines** project-wide (`services.ts` notifications uncovered — Tasks 5/7 tests target this). Changed-line ≥80% applies per task diff |
| Security: dependencies | Nothing at **high** or above | `npm audit --omit=dev --audit-level=high` (local + CI); `osv-scanner scan source -r .` (CI workflow, pending first CI run) | task end, CI (SHIP) | **Pass (prod)** — 0 vulnerabilities `--omit=dev` since Task 2 removed `zod`. Planted control verified: temp project with `zod@3.23.8` audits exit 1 at high. Full audit incl. devDeps still reports findings (wrangler/vitest transitives) — outside this row's `--omit=dev` scope, tracked by warn posture |
| Security: secrets | No secrets in source | `gitleaks dir . --redact --no-banner` (CI workflow step, pending first CI run) | CI (SHIP) | **CI-wired, unverified until first CI run**. Locally: manual grep clean, no tool installed |
| Security: code | Nothing at high/critical (incl. legacy `ERROR`) | `semgrep scan --config p/default --strict` (CI workflow step, pending first CI run) | REVIEW, CI | **CI-wired, unverified until first CI run** |
| Performance: bundle | Worker gzip ≤ **24.63 KiB** (= 24.51 KiB measured at `df96320` + 0.5% ratchet tolerance) | `npm run check:bundle` (wrangler dry-run → parse `Total Upload`) | task end, CI | **Pass** — 98.43 KiB / gzip 24.51 KiB re-verified 2026-12-13 post-Tasks 1–2 (zod was never bundled). Raising the ceiling requires editing this row with a reason, in the same commit that grows the bundle |
| Architecture | `services.ts` → `types` only; `utils.ts` → no `src/` imports; `types.ts` → nothing; `index.ts` → anything in `src/` | `npm run check:arch` (`depcruise src`, `.dependency-cruiser.cjs`) | task end, CI | **Pass** — planted `services.ts → index.ts` import verified exit 2 firing both rules, restored clean 2026-12-13 |

Lifecycle budgets (decided 2026-12-13): BUILD = types + floor guard on changed
files, <5s. VERIFY = related tests + changed-line coverage, ≤90s at task end.
REVIEW = everything + scoped Semgrep, minutes OK. SHIP = CI-only scanners
(osv, gitleaks, bundle, architecture). Anything slower moves *down* this table,
never into BUILD.

Excluded, with reason: accessibility (axe) and LCP/CLS (Lighthouse) — this repo
is a JSON API with no pages and no URL for either tool to run against. Revisit
if a dashboard/preview UI is added; the bundle budget is the performance
dimension that applies to a Worker API today.

## Measured, not yet enforced

| Metric | Today (2026-12-13, `df96320`) | Direction |
|--------|-------------------------------|-----------|
| Project coverage (lines) | **70.46%** (105/149, measured 2026-12-13 after Tasks 1+11; `index.ts` 80.58%, `services.ts` 25%, `utils.ts` 100%) | Must not fall below 69.96% (baseline − 0.5pt tolerance) without a CONSTRAINTS.md edit; expected to rise as Tasks 5/7 add notification/limit tests |
| Worker bundle (raw / gzip) | 98.43 KiB / 24.51 KiB (`wrangler deploy --dry-run`, re-verified 2026-12-13) | Must not grow past the ceiling above without a CONSTRAINTS.md edit |
| Lint findings | No linter installed (broken `.eslintrc.js` deleted by Task 2; never replaced) | Zero errors once a linter is installed; tool choice recorded there. Until then `tsc` strict + floor guard are the static gates |
| Dependency vulnerabilities ≥ high (prod, `--omit=dev`) | **0** since Task 2 | Must stay 0; enforced row above owns the gate |

Scripts added by Task 11 mirror this file (convenience only; on drift this file wins):

```json
{
  "scripts": {
    "check:fast": "npm run typecheck && node scripts/floor-guard.mjs",
    "check:task": "npm run check:fast && vitest run --coverage",
    "check:bundle": "node scripts/check-bundle.mjs",
    "check:arch": "depcruise src",
    "check:full": "npm run check:task && npm run check:bundle && npm run check:arch && npm audit --omit=dev"
  }
}
```

Floor-verification note (fallback if the guard itself is in question): search the diff for
`@ts-ignore|eslint-disable|istanbul ignore|Stryker disable|nosemgrep|gitleaks:allow|Not implemented|catch\(\(\) => \{\}\)|\.skip\(` — any hit blocks merge
unless an Exceptions row covers that path.

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|----|------|------|--------|-------|---------|
| E1 | No empty-catch swallows | `src/index.ts:160,166` (`.catch(() => {})` on rollback deletes) | Best-effort rollback in the store-then-delete quota flow; removed entirely by the increment-first redesign in `tasks/todo.md` Task 3 | repo maintainer | 2027-03-13 (90 days) or when Task 3 lands, whichever is sooner |

Exception lifetime default: 90 days. An exception with no owner or an expiry
over a year out is itself a review finding.
