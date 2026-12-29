#!/usr/bin/env node
/**
 * Real UI smoke over CDP on the installed app started with --remote-debugging-port=9222.
 * Checks the rendered main page, its visible controls, translation keys, community banner and page errors,
 * then clicks the main navigation entries and reports any error each one raises. Saves one screenshot.
 *
 *   node scripts/verify-ui-cdp.mjs [--cdp http://127.0.0.1:9222] [--install F:/新建文件夹/bobbyfilm]
 */
import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const CDP = at('--cdp', 'http://127.0.0.1:9222');
const INSTALL = at('--install', 'F:/新建文件夹/bobbyfilm');
const OUT = at('--out', 'F:/bobbyfilm-build-tmp/export-evidence');
mkdirSync(OUT, { recursive: true });

const candidate = join(INSTALL, 'resources/cli/node_modules/playwright-core/index.mjs');
const { chromium } = await import(new URL(`file:///${candidate.replace(/\\/g, '/')}`).href);
const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((c) => c.pages());
const page = pages.find((p) => p.url().includes('127.0.0.1:4747')) ?? pages[0];
if (!page) throw new Error('No app page found over CDP');

const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const allowed = ['bobbyfilm.com', 'bobbyfilm.dev', '127.0.0.1', 'localhost', 'example.com', 'README.md', 'package.json', 'plugin.json', 'dev.bobbyfilm'];
const FILE_EXT = /\.(?:json|html?|mjs|js|tsx?|css|md|txt|srt|vtt|mp4|mov|mkv|webm|mp3|wav|m4a|png|jpe?g|webp|gif|svg|cube|ya?ml|csv|xml|zip|exe)$/i;
const rawKeys = (text) => [...new Set(text.match(/\b[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+){1,4}\b/g) ?? [])]
  .filter((k) => !allowed.some((a) => k.startsWith(a) || k === a))
  .filter((k) => /^[a-z]/.test(k) && k.includes('.') && !FILE_EXT.test(k));

let failures = 0;
const ok = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures += 1;
};

const info = await page.evaluate(() => ({
  url: location.href,
  title: document.title,
  root: document.getElementById('root')?.children?.length ?? -1,
  text: document.body?.innerText ?? '',
  buttons: [...document.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim()).filter(Boolean),
  links: [...document.querySelectorAll('a')].map((a) => (a.getAttribute('aria-label') || a.innerText || '').trim()).filter(Boolean),
}));
ok('main page mounted', info.root > 0, `root=${info.root} title=${info.title}`);
ok('no community banner', !/现在读不到社区|读不到社区的插件和技能/.test(info.text));
ok('no raw i18n key', rawKeys(info.text).length === 0, rawKeys(info.text).slice(0, 5).join(', '));
ok('has interactive controls', info.buttons.length + info.links.length >= 8, `${info.buttons.length} buttons / ${info.links.length} links`);
ok('no initial page errors', errors.length === 0, errors.join(' | '));

const shot = join(OUT, 'ui-cdp-main.png');
await page.keyboard.press('Escape').catch(() => {});
await page.screenshot({ path: shot, fullPage: false, timeout: 10_000 }).catch(() => {});
console.log(`Screenshot: ${shot}`);
console.log(`Visible controls: ${[...new Set([...info.buttons, ...info.links])].slice(0, 30).join(' · ')}`);

/* Click main navigation entries that are visible in either language, then check for errors and raw keys. */
const NAV = ['项目', 'Projects', '素材', 'Assets', '连接器', 'Connectors', '社区', 'Community', '审片', 'Screening', '设置', 'Settings'];
const clicked = [];
const labels = [...new Set([...info.buttons, ...info.links])];
for (const word of NAV) {
  const label = labels.find((l) => l === word || l.startsWith(`${word} `) || l.includes(word));
  if (!label || clicked.includes(label)) continue;
  const before = errors.length;
  try {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(150);
    const locator = page.getByRole('button', { name: label, exact: true });
    if (await locator.count() === 0) continue;
    await locator.first().click({ timeout: 2500, force: true });
    await page.waitForTimeout(250);
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    ok(`nav "${label}"`, errors.length === before && !/现在读不到社区|读不到社区的插件和技能/.test(text) && rawKeys(text).length === 0,
      errors.length > before ? errors.slice(before).join(' | ') : rawKeys(text).slice(0, 4).join(', '));
    clicked.push(label);
  } catch (e) {
    ok(`nav "${label}"`, false, String(e.message).split('\n')[0]);
  }
  if (clicked.length >= 6) break;
}
ok('at least one navigation entry exercised', clicked.length > 0, clicked.join(' · '));

/* Walk a real project workbench if one is already open in the installed app (or reached with --deep).
   This covers the editor's inspector, timeline, library and export entries without synthetic fixtures. */
const projectPage = () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('/projects/'));
const walkProject = async (target, label) => {
  const errs = [];
  target.on('pageerror', (e) => errs.push(e.message));
  const view = await target.evaluate(() => ({
    root: document.getElementById('root')?.children?.length ?? -1,
    text: document.body?.innerText ?? '',
    buttons: [...new Set([...document.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim()).filter(Boolean))],
    tabs: [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()),
  }));
  ok(`${label} mounted`, view.root > 0, `root=${view.root}, ${view.buttons.length} controls, ${view.tabs.length} tabs`);
  ok(`${label} no raw i18n key`, rawKeys(view.text).length === 0, rawKeys(view.text).slice(0, 5).join(', '));
  ok(`${label} no page errors`, errs.length === 0, errs.join(' | '));
  const shot2 = join(OUT, 'ui-cdp-project.png');
  await target.screenshot({ path: shot2, fullPage: false });
  console.log(`Screenshot: ${shot2}`);
  console.log(`Project controls: ${view.buttons.slice(0, 40).join(' · ')}`);
  const entries = ['属性', '信息', '素材库', '版本历史', '导出', '剪辑设置', '新建对话'];
  let exercised = 0;
  for (const entry of entries) {
    const before = errs.length;
    try {
      const loc = target.getByRole('button', { name: entry, exact: true }).first();
      if (await loc.count() === 0) continue;
      await loc.click({ timeout: 2500, force: true });
      await target.waitForTimeout(250);
      const text = await target.evaluate(() => document.body?.innerText ?? '');
      ok(`${label} control "${entry}"`, errs.length === before && rawKeys(text).length === 0,
        errs.length > before ? errs.slice(before).join(' | ') : rawKeys(text).slice(0, 4).join(', '));
      exercised += 1;
      await target.keyboard.press('Escape').catch(() => {});
    } catch (e) {
      ok(`${label} control "${entry}"`, false, String(e.message).split('\n')[0]);
    }
    if (exercised >= 5) break;
  }
  ok(`${label} workbench exercised`, exercised > 0, `${exercised} controls`);
};
if (projectPage()) await walkProject(projectPage(), 'project workbench');

/* Optionally open the first project card and exercise the editor's workbench navigation (--deep).
   The default stays on the main page: the HomeChat launcher and the library grid render overlapping project cards,
   so a blind card click can hit a launcher item that deliberately does not navigate. */
if (args.includes('--deep')) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const cards = page.locator('[data-home-project]:visible');
  const card = info.buttons.find((b) => b.startsWith('继续 ')) ?? 'project card';
  if (await cards.count() > 0) {
    const before = errors.length;
    try {
      await cards.first().click({ timeout: 5000 });
    } catch (e) {
      ok(`open project "${card}"`, false, String(e.message).split('\n')[0]);
      await browser.close().catch(() => {});
      process.exit(failures === 0 ? 0 : 1);
    }
    await page.waitForTimeout(2400);
    const view = await page.evaluate(() => ({
      text: document.body?.innerText ?? '',
      buttons: [...document.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim()).filter(Boolean),
    }));
    ok(`open project "${card}"`, errors.length === before && rawKeys(view.text).length === 0 && view.buttons.length >= 8,
      errors.length > before ? errors.slice(before).join(' | ') : `${view.buttons.length} buttons, raw=${rawKeys(view.text).slice(0, 4).join(', ')}`);
    const shot2 = join(OUT, 'ui-cdp-project.png');
    await page.screenshot({ path: shot2, fullPage: false });
    console.log(`Screenshot: ${shot2}`);
    console.log(`Project controls: ${[...new Set(view.buttons)].slice(0, 40).join(' · ')}`);
    const deepLabels = [...new Set(view.buttons)];
    let deepClicked = 0;
    for (const word of ['素材', 'Assets', '连接器', 'Connectors', '社区', 'Community', '审片', 'Screening', '对话', 'Chat', '设置', 'Settings', '导出', 'Export']) {
      const label = deepLabels.find((l) => l === word || l.startsWith(`${word} `) || l.includes(word));
      if (!label) continue;
      const errBefore = errors.length;
      try {
        await page.getByRole('button', { name: label, exact: true }).first().click({ timeout: 2500, force: true });
        await page.waitForTimeout(300);
        const text = await page.evaluate(() => document.body?.innerText ?? '');
        ok(`workbench "${label}"`, errors.length === errBefore && rawKeys(text).length === 0,
          errors.length > errBefore ? errors.slice(errBefore).join(' | ') : rawKeys(text).slice(0, 4).join(', '));
        deepClicked += 1;
      } catch (e) {
        ok(`workbench "${label}"`, false, String(e.message).split('\n')[0]);
      }
      if (deepClicked >= 6) break;
    }
    ok('workbench navigation exercised', deepClicked > 0, `${deepClicked} entries`);
  }
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} check(s) failed`}`);
await browser.close().catch(() => {});
process.exit(failures === 0 ? 0 : 1);
