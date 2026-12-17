import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Checks that the five language tables hold the same words: every key in one is in the others, and the other way
 * round. A key that is only in English shows up in the interface as its own path (`timeline.split`), which reads as
 * a mistake rather than as a word.
 *
 *   node --experimental-strip-types scripts/check-i18n.mjs [i18n-dir]
 */
const dir = process.argv[2] ?? 'D:/bobbyfilm/packages/bobbyfilm/editor/ui/src/i18n';

/** The key paths of a table, as `a.b.c`. */
const paths = (value, prefix = '') => {
  const out = [];
  for (const [k, v] of Object.entries(value ?? {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...paths(v, p));
    else out.push(p);
  }
  return out;
};

const files = readdirSync(dir).filter((n) => n.endsWith('.ts') && n !== 'index.ts' && n !== 'words.ts');
const tables = new Map();
for (const f of files) {
  const code = f.replace(/\.ts$/, '');
  const module = await import(pathToFileURL(join(dir, f)).href);
  /* the table is the only export there is */
  const table = Object.values(module).find((v) => v && typeof v === 'object' && !Array.isArray(v));
  if (!table) throw new Error(`no table found in ${f}`);
  tables.set(code, paths(table));
}

const english = tables.get('en') ?? [];
const englishSet = new Set(english);
const problems = [];

for (const [code, keys] of tables) {
  const set = new Set(keys);
  const missing = english.filter((k) => !set.has(k));
  const extra = keys.filter((k) => !englishSet.has(k));
  if (missing.length) {
    problems.push(`${code}: ${missing.length} word(s) English has and it does not:\n    ${missing.slice(0, 12).join('\n    ')}${missing.length > 12 ? `\n    ... and ${missing.length - 12} more` : ''}`);
  }
  if (extra.length) {
    problems.push(`${code}: ${extra.length} word(s) it has and English does not:\n    ${extra.slice(0, 12).join('\n    ')}${extra.length > 12 ? `\n    ... and ${extra.length - 12} more` : ''}`);
  }
}

console.log('language tables:');
for (const [code, keys] of tables) console.log(`  ${code.padEnd(8)} ${keys.length} words`);
console.log();
if (!problems.length) {
  console.log('all the languages hold the same words');
} else {
  console.log(`${problems.length} difference(s):\n`);
  for (const p of problems) console.log(p + '\n');
  process.exitCode = 1;
}
