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
| Types | Zero type errors | `npx tsc --noEmit` | every edit (BUILD, <5s) | Today: **pass** (exit 0). `typecheck` script added by Task 2 |
| Floor guard | No new suppressions/stubs/skips/secrets in the diff | floor-guard script from Task 11 (diff-scoped, exit 0/1/2); until then the grep in the Floor-verification note below | every edit (BUILD) | Today: pass with E1 |
| Coverage (changed lines) | ≥ 80% of changed lines covered, once a runner exists | `vitest run --coverage` intersected with `git diff` (no second test run) | task end (VERIFY, ≤90s), CI | *Pending install*: Task 1 harness + Task 11 wiring. Today: no runner, 0% — warn-only by posture |
| Security: dependencies | Nothing at **high** or above | `npm audit --omit=dev` (local, today); `osv-scanner scan source -r .` (CI, Task 11) | task end, CI (SHIP) | Today: **fail** — 1 high via unused `zod` (GHSA-mrhx-c7xc-m3w5), cleared by Task 2. Warn until 2026-12-27, then blocks |
| Security: secrets | No secrets in source | `gitleaks dir . --redact --no-banner` (CI-only install, Task 11) | CI (SHIP) | *Pending install*. Today: manual grep clean, no tool |
| Security: code | Nothing at high/critical (incl. legacy `ERROR`) | `semgrep scan --config p/default --strict` scoped to changed paths (CI, Task 11) | REVIEW, CI | *Pending install* |
| Performance: bundle | Worker gzip ≤ **24.63 KiB** (= today's 24.51 KiB + 0.5% ratchet tolerance) | `npx wrangler deploy --dry-run` → parse `Total Upload` (wrapped by `check:bundle`, Task 11) | task end, CI | Today: **pass** — measured 98.43 KiB / gzip 24.51 KiB at `df96320` (wrangler 3.114). Raising the ceiling requires editing this row with a reason |
| Architecture | `services.ts` → `types` only; `utils.ts` → no `src/` imports; `types.ts` → nothing; `index.ts` → anything in `src/` | `depcruise src` (Task 11) | task end, CI | *Pending install*. Today: passes by inspection of the 4 files' imports; no tool |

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
| Project coverage | 0% (no test runner exists) | Must not fall below the baseline recorded when Task 1 lands; ratchet tolerance 0.5% |
| Worker bundle (raw / gzip) | 98.43 KiB / 24.51 KiB (`wrangler deploy --dry-run`) | Must not grow past the ceiling above without a CONSTRAINTS.md edit |
| Lint findings | No working linter (`.eslintrc.js` extends a tsconfig; eslint not installed) | Zero errors once Task 2/11 installs one; tool choice recorded there |
| Dependency vulnerabilities ≥ high | 1 (unused `zod`) | → 0 via Task 2; enforced row above owns the gate |

Scripts to be added by Task 11 must mirror this file (convenience only):

```json
{
  "scripts": {
    "check:fast": "tsc --noEmit && node scripts/floor-guard.mjs",
    "check:task": "npm run check:fast && vitest run --coverage",
    "check:bundle": "node scripts/check-bundle.mjs",
    "check:arch": "depcruise src",
    "check:full": "npm run check:task && npm run check:bundle && npm run check:arch && npm audit --omit=dev"
  }
}
```

Floor-verification note (until the Task 11 guard exists): search the diff for
`@ts-ignore|eslint-disable|istanbul ignore|Stryker disable|nosemgrep|gitleaks:allow|Not implemented|catch\(\(\) => \{\}\)|\.skip\(` — any hit blocks merge
unless an Exceptions row covers that path.

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|----|------|------|--------|-------|---------|
| E1 | No empty-catch swallows | `src/index.ts:160,166` (`.catch(() => {})` on rollback deletes) | Best-effort rollback in the store-then-delete quota flow; removed entirely by the increment-first redesign in `tasks/todo.md` Task 3 | repo maintainer | 2027-03-13 (90 days) or when Task 3 lands, whichever is sooner |

Exception lifetime default: 90 days. An exception with no owner or an expiry
over a year out is itself a review finding.
