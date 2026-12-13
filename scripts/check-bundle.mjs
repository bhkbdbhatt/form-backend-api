#!/usr/bin/env node
// Worker bundle ceiling (CONSTRAINTS.md): gzip size from
// `wrangler deploy --dry-run` must stay <= ceiling (today 24.51 KiB + 0.5%).
// Exit: 0 within ceiling, 1 over ceiling, 2 scanner/parse error.
// Usage: node scripts/check-bundle.mjs [--ceiling KIB] [--self-test]
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const ceilingIdx = args.indexOf('--ceiling');
const CEILING_KIB = ceilingIdx >= 0 ? Number(args[ceilingIdx + 1]) : 24.63;

export function parseTotalUpload(text) {
  const m = text.match(/Total Upload:\s*([\d.]+) KiB\s*\/\s*gzip:\s*([\d.]+) KiB/);
  if (!m) return null;
  return { rawKiB: Number(m[1]), gzipKiB: Number(m[2]) };
}

export function verdict(gzipKiB, ceilingKiB) {
  return gzipKiB <= ceilingKiB ? 0 : 1;
}

if (args.includes('--self-test')) {
  const sample = 'Total Upload: 98.43 KiB / gzip: 24.51 KiB';
  const parsed = parseTotalUpload(sample);
  const ok = parsed && verdict(parsed.gzipKiB, 24.63) === 0 && verdict(parsed.gzipKiB, 1) === 1;
  console.log(`self-test: parsed=${JSON.stringify(parsed)} pass=${Boolean(ok)}`);
  process.exit(ok ? 0 : 2);
}

const outdir = mkdtempSync(join(tmpdir(), 'fb-bundle-'));
const result = spawnSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', outdir], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
  timeout: 280_000,
});
const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
if (result.error) {
  console.error(`check-bundle: wrangler failed to run: ${result.error.message}`);
  process.exit(2);
}
const parsed = parseTotalUpload(output);
if (!parsed) {
  console.error('check-bundle: could not parse "Total Upload" from wrangler output');
  console.error(output.slice(-2000));
  process.exit(2);
}
console.log(`bundle: raw ${parsed.rawKiB} KiB / gzip ${parsed.gzipKiB} KiB (ceiling ${CEILING_KIB} KiB)`);
if (verdict(parsed.gzipKiB, CEILING_KIB) !== 0) {
  console.error('check-bundle: gzip exceeds CONSTRAINTS.md ceiling — raise it only by editing CONSTRAINTS.md with a reason');
  process.exit(1);
}
console.log('check-bundle: within ceiling');
