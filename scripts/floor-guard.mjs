#!/usr/bin/env node
// Diff-scoped floor guard (CONSTRAINTS.md): flags new suppression comments,
// stubs/empty catches, and skipped tests in added lines.
// Exit: 0 clean, 1 violations, 2 scanner error.
// Usage: node scripts/floor-guard.mjs [--all]
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SELF = 'scripts/floor-guard.mjs';
const SCAN_ROOTS = ['src', 'tests', 'scripts'];
const PATTERNS = [
  ['ts-suppression', /@ts-(ignore|expect-error|nocheck)/],
  ['eslint-disable', /eslint-disable/],
  ['istanbul-ignore', /istanbul ignore/],
  ['stryker-disable', /Stryker disable/i],
  ['nosemgrep', /nosemgrep/],
  ['gitleaks-allow', /gitleaks:allow/],
  ['not-implemented-stub', /Not implemented/],
  ['skipped-test', /(?:^|[^\w.])(?:it|test|describe|xit|xtest|xdescribe)\.skip\(|(?:^|[^\w.])(?:xit|xtest|xdescribe)\(/],
  ['empty-catch', /catch\s*(?:\([^)]*\)\s*)?\{\s*\}/],
  ['empty-catch-swallow', /\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/],
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

function scanLine(file, line, lineno, findings) {
  for (const [name, re] of PATTERNS) {
    if (!re.test(line)) continue;
    findings.push(`${file}:${lineno} [${name}] ${line.trim()}`);
  }
}

function main() {
  const all = process.argv.includes('--all');
  const findings = [];
  try {
    if (all) {
      for (const root of SCAN_ROOTS) {
        for (const p of walk(root)) {
          const file = relative('.', p).replaceAll('\\', '/');
          if (file === SELF) continue;
          readFileSync(p, 'utf8')
            .split('\n')
            .forEach((line, i) => scanLine(file, line, i + 1, findings));
        }
      }
    } else {
      // Added lines in tracked diff vs HEAD.
      const diff = git(['diff', 'HEAD', '--unified=0', '--', ...SCAN_ROOTS]);
      let file = null;
      let newLine = 0;
      for (const raw of diff.split('\n')) {
        const m = raw.match(/^\+\+\+ b\/(.+)$/);
        if (m) {
          file = m[1];
          continue;
        }
        const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
        if (h) {
          newLine = Number(h[1]);
          continue;
        }
        if (file && raw.startsWith('+') && !raw.startsWith('+++')) {
          if (file !== SELF) scanLine(file, raw.slice(1), newLine, findings);
          newLine += 1;
        } else if (raw.startsWith(' ')) {
          newLine += 1;
        }
      }
      // Untracked files count as fully added.
      const untracked = git(['ls-files', '--others', '--exclude-standard', '--', ...SCAN_ROOTS]);
      for (const file of untracked.split('\n').filter(Boolean)) {
        if (file === SELF) continue;
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, i) => scanLine(file, line, i + 1, findings));
      }
    }
  } catch (err) {
    console.error(`floor-guard: scanner error: ${err.message}`);
    process.exit(2);
  }
  if (findings.length > 0) {
    console.error('floor-guard: violations found:\n' + findings.join('\n'));
    process.exit(1);
  }
  console.log('floor-guard: clean');
}

main();
