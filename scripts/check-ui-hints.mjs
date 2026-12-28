#!/usr/bin/env node
/**
 * No always-visible instructional paragraph in the daily editor UI.
 * Explanations belong in `title` / `Tooltip`, so the screen stays quiet.
 * Status warnings and conditional empty states are allowed (they carry a condition on the same line).
 *
 *   node scripts/check-ui-hints.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'plugins/cut/src/components');
const INSTRUCTION = /可以|用于|用来|点击|拖动|右键|双击|按方向键/;
const zh = JSON.parse(readFileSync(join(ROOT, 'plugins/cut/i18n/zh-CN.json'), 'utf8'));
const flat = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) =>
  v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]);
const texts = new Map(flat(zh));

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.tsx')) files.push(p);
  }
};
walk(DIR);

const hits = [];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!/<p\b[^>]*>\{t\('([^']+)'\)\}<\/p>/.test(line)) return;
    if (/\?|&&|\|\|/.test(line)) return;
    const key = /<p\b[^>]*>\{t\('([^']+)'\)\}<\/p>/.exec(line)[1];
    const text = texts.get(key);
    if (typeof text === 'string' && INSTRUCTION.test(text)) {
      hits.push(`${file.slice(ROOT.length + 1)}:${i + 1}  ${key}  ${text}`);
    }
  });
}

if (hits.length) {
  console.error(`UI instructional paragraphs left: ${hits.length}`);
  for (const h of hits) console.error(`  ${h}`);
  process.exitCode = 1;
} else {
  console.log('UI HINTS CLEAN  scanned', files.length, 'components');
}
