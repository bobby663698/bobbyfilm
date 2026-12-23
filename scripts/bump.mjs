// @ts-check
/**
 * Bump the version in every package.json of the app in one place, so no release can ship with a stale CLI copy.
 * Usage: node scripts/bump.mjs 1.9.8
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next ?? '')) {
  console.error('usage: node scripts/bump.mjs <major.minor.patch>');
  process.exit(1);
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const rel of ['package.json', 'apps/desktop/package.json', 'packages/bobbyfilm/package.json']) {
  const file = join(repo, rel);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!data.version) continue;
  if (data.version === next) continue;
  data.version = next;
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  console.log(`${rel}: ${next}`);
}
const versions = ['apps/desktop/package.json', 'packages/bobbyfilm/package.json']
  .map((rel) => JSON.parse(readFileSync(join(repo, rel), 'utf8')).version);
if (!versions.every((v) => v === next)) throw new Error(`version mismatch: ${versions.join(', ')}`);
console.log(`bump: OK (${next})`);
