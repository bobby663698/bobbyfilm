#!/usr/bin/env node
/**
 * Catches a shipped build whose main process calls a method its helper no longer has: the v1.0.0 startup crash was
 * `main.mjs` calling `tabs.offSidebar()` while the packaged `tabs.mjs` had no such method. A black window with a
 * TypeError in editor.log is what the person sees; this check fails before a release is packed instead.
 *
 * It reads the source (not a built asar), collects every `tabs.<name>(` call in main.mjs, creates the helper with its
 * own defaults, and fails on any method that is absent or not a function. No Electron import: createTabs is built to
 * be loadable under plain node (its own tests do so).
 *
 *   node scripts/check-main-api.mjs
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(import.meta.dirname, '..');
const MAIN = join(ROOT, 'apps/desktop/src/main.mjs');
const TABS = join(ROOT, 'apps/desktop/src/tabs.mjs');

const main = readFileSync(MAIN, 'utf8');
/* every `tabs.name(` in main.mjs; `tabs?.name(` too. Word chars only, so `tabs.list().map` cannot fool it. */
const called = new Set();
for (const m of main.matchAll(/\btabs\??\.([A-Za-z_$][\w$]*)\s*\(/g)) called.add(m[1]);

const { createTabs } = await import(pathToFileURL(TABS).href);
const tabs = createTabs();
const missing = [...called].filter((name) => typeof tabs[name] !== 'function');

/* A main process that calls no tab methods at all means this check went blind (a moved call site, a renamed file). */
const problems = [];
if (!called.size) problems.push('no tabs.*() calls found in main.mjs: the check is not reading the right call site');
for (const name of missing) problems.push(`main.mjs calls tabs.${name}() but createTabs() has no such method`);

console.log(`tabs API: ${called.size} methods called by main.mjs, ${called.size - missing.length} present`);
if (problems.length) {
  for (const p of problems) console.error(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log('  all called methods exist');
}
