import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Checks that every word the interface asks for is there: each `t('a.b.c')` in the sources must be a key of the
 * English table (and so of the others, which hold the same). A key that is not there comes back as itself, and the
 * interface shows `timeline.split` where a word should be.
 *
 *   node --experimental-strip-types scripts/check-i18n-used.mjs [ui-dir]
 */
const uiDir = process.argv[2] ?? 'D:/bobbyfilm/packages/bobbyfilm/editor/ui/src';
const i18nDir = join(uiDir, 'i18n');

/** The key paths of a table, as `a.b.c`. */
const paths = (value, prefix = '') => {
  const out = new Set();
  for (const [k, v] of Object.entries(value ?? {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const x of paths(v, p)) out.add(x);
    else out.add(p);
  }
  return out;
};

const module = await import(pathToFileURL(join(i18nDir, 'en.ts')).href);
const english = paths(Object.values(module).find((v) => v && typeof v === 'object' && !Array.isArray(v)));

/** The files that may ask for a word. */
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') && !name.includes('.test.')) files.push(p);
  }
};
walk(uiDir);

/* `t('a.b')`, `t("a.b")` and `t(\`a.b\`)`: the word asked for */
const asked = /(?:\bt|\btranslate)\(\s*['"`]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"`]/g;

const missing = new Map();
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const rel = relative(uiDir, file).replace(/\\/g, '/');
  for (const m of text.matchAll(asked)) {
    const key = m[1];
    if (english.has(key)) continue;
    if (!missing.has(key)) missing.set(key, []);
    missing.get(key).push(rel);
  }
}

console.log(`checked ${files.length} files against ${english.size} words`);
console.log();
if (!missing.size) {
  console.log('every word the interface asks for is there');
} else {
  console.log(`${missing.size} word(s) asked for but not in the table:`);
  for (const [key, where] of missing) console.log(`  ${key}  (${where.length} place(s): ${where.slice(0, 3).join(', ')})`);
  process.exitCode = 1;
}
