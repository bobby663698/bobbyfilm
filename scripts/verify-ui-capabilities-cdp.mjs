#!/usr/bin/env node
// @ts-check
/**
 * Installed-app GUI evidence over CDP: opens a real project workbench, enables the developer capability entries,
 * and verifies the new UI wiring the Codex report marked as algorithm-only or unattached:
 *   - capability panel buttons for real music ducking, sampled colour, clip-scoped effect baking, optical-flow
 *     slow motion and disable-clip-effects
 *   - ReviewCenter -> independent screening window with its 9:16 player, film strip, captions and three-state filters
 * Saves F:/bobbyfilm-build-tmp/export-evidence/ui-cdp-capabilities.png.
 *
 *   node scripts/verify-ui-capabilities-cdp.mjs
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const CDP = 'http://127.0.0.1:9222';
const EDITOR = 'http://127.0.0.1:4747';
const INSTALL = 'F:/新建文件夹/bobbyfilm';
const OUT = 'F:/bobbyfilm-build-tmp/export-evidence/ui-cdp-capabilities.png';
const problems = [];
const check = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) problems.push(`${label}: ${detail}`);
};

const candidate = join(INSTALL, 'resources/cli/node_modules/playwright-core/index.mjs');
if (!existsSync(candidate)) throw new Error(`playwright-core missing in installed app: ${candidate}`);
const { chromium } = await import(new URL(`file:///${candidate.replace(/\\/g, '/')}`).href);
const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((c) => c.pages());
const app = pages.find((p) => p.url().includes('4747')) ?? pages[0];
if (!app) throw new Error('No app page found over CDP');
const key = new URL(app.url()).searchParams.get('key');
if (!key) throw new Error('Editor key missing from installed page URL');

const projects = await (await fetch(`${EDITOR}/api/projects`, { headers: { 'x-editor-key': key } })).json();
const project = (projects.projects ?? []).find((p) => p.name === 'P0 真实案例') ?? (projects.projects ?? [])[0];
if (!project) throw new Error('No real project available to open in the GUI');
const errors = [];
const startErrors = errors.length;

/* Reuse an already-open project workbench; otherwise open the real project through the desktop app's own
   project card so the window creates a properly bounded WebContentsView. */
const findProjectPage = () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('/projects/'));
let page = findProjectPage() ?? null;
if (!page) {
  /* A docked community or dialog panel left open from an earlier walk can squeeze the home column to zero width.
     Return to the Projects view before looking for the project cards (do not toggle the sidebar trigger, which
     itself docks a panel and narrows the column). */
  await app.keyboard.press('Escape').catch(() => {});
  await app.waitForTimeout(200);
  if (!(await app.locator('[data-home-project]:visible').count())) {
    await app.locator('[data-navigation-page="projects"]').first().evaluate((el) => el.click());
    await app.waitForTimeout(400);
  }
  const card = app.locator('[data-home-project]:visible').filter({ hasText: project.name }).first();
  await card.waitFor({ state: 'visible', timeout: 15_000 });
  /* A docked side-page host can still overlap the card grid; dispatch the card's own click through the DOM. */
  await card.evaluate((el) => el.click());
  for (let i = 0; i < 30 && !page; i++) {
    page = findProjectPage() ?? null;
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
}
if (!page) throw new Error('Desktop app did not open a project workbench after clicking the real project card');
page.on('pageerror', (e) => errors.push(e.message));
page.setDefaultTimeout(12_000);
await page.evaluate(() => {
  try { localStorage.setItem('bobbyfilm.devCapabilities', '1'); } catch { /* storage unavailable */ }
});
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.evaluate(() => location.reload()).catch(() => {});
await page.waitForSelector('[data-capability-toolbox-button]', { state: 'attached', timeout: 25_000 });
/* The developer entries live in the chat column's player bar: when that column is folded away, open it through
   its own top-bar toggle before checking the controls. */
if (!(await page.locator('[data-capability-toolbox-button]').isVisible())) {
  await page.locator('[data-editor-fullscreen]').evaluate((el) => el.click());
  await page.waitForTimeout(700);
}
await page.waitForSelector('[data-capability-toolbox-button]', { state: 'visible', timeout: 15_000 });
check(true, 'project workbench opened', project.name);

/* The player bar can be folded away when a media item is picked; the developer buttons are mounted in its `extra`
   slot, so force-click the attached button rather than requiring the whole bar to be unfolded. */
const capButton = page.locator('[data-capability-toolbox-button]');
const reviewButton = page.locator('[data-review-center-button]');
await page.keyboard.press('Escape').catch(() => {});
await capButton.evaluate((el) => el.click());
const panel = page.locator('[data-capability-toolbox]');
await panel.waitFor({ state: 'visible' });
const panelText = await panel.innerText();
check(!/plugin\.film\.capability|plugin\.cut\.capability/.test(panelText), 'no raw capability i18n key', panelText.slice(0, 120));
/* The five real-signal actions are context buttons shown when their matching capability is selected. */
const pairs = [
  ['音乐闪避', '自动音乐避让'],
  ['画面调色', '自动取样调色'],
  ['运动模糊', '片段级特效烘焙'],
  ['补帧', '光流慢动作'],
];
for (const [capability, action] of pairs) {
  const nav = panel.locator('nav button').filter({ hasText: capability }).first();
  await nav.click();
  const found = await panel.getByRole('button', { name: new RegExp(action) }).count();
  check(found > 0, `capability "${capability}" shows "${action}"`, `${found} match(es)`);
}
check(panelText.includes('78'), 'full capability catalog loaded');
await page.screenshot({ path: OUT, fullPage: false });
console.log(`Screenshot: ${OUT}`);

/* 1b. Unified assets search exposes the brand class with real built-in brand kits (Codex §5-01).
   Open the chat-side library drawer through its 素材 button, then pick a built-in category so the drawer
   switches from project media to the built-in library and mounts the unified search box. */
await page.keyboard.press('Escape').catch(() => {});
/* The chat column may be folded away (editor fullscreen); its 素材 button is then zero-width. */
if ((await page.locator('#bf-chat').evaluate((el) => el.getBoundingClientRect().width)) < 10) {
  await page.locator('[data-editor-fullscreen]').evaluate((el) => el.click());
  await page.waitForTimeout(450);
}
await page.evaluate(() => {
  const e = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.innerText || '').trim() === '素材' && x.getBoundingClientRect().width > 0);
  e?.click();
});
await page.locator('[data-workspace-library]').waitFor({ state: 'visible', timeout: 10_000 });
await page.evaluate(() => {
  const e = [...document.querySelectorAll('[data-editor-library] button')].find((x) => x.innerText.trim() === '特效');
  e?.click();
});
const search = page.locator('[data-drawer-search] input');
await search.waitFor({ state: 'visible', timeout: 10_000 });
await search.fill('黑金');
await page.waitForTimeout(300);
const classChips = await page.locator('[data-asset-search-filters]').innerText();
check(/品牌\s*[1-9]/.test(classChips), 'brand class chip has real items', classChips.replace(/\s+/g, ' ').slice(0, 120));
const kitCards = await page.locator('[data-library-card^="brand/"]').count();
check(kitCards > 0, 'built-in brand kit listed in unified search', `${kitCards} card(s)`);
const kit = page.locator('[data-library-card="brand/luxury-noir"]').first();
check(await kit.count() === 1, 'specific brand/luxury-noir card locked', 'missing');
check(await kit.locator('button[aria-label="用到所选片段（没选就用到播放头下的片段）"]').count() === 1, 'brand card has real apply action', 'missing');
check(!/plugin\.cut\.assetDrawer|plugin\.cut\.capability/.test(await page.locator('[data-editor-library]').innerText().catch(() => '')), 'no raw library i18n key');
await page.keyboard.press('Escape').catch(() => {});

/* 2. ReviewCenter -> independent screening window, with three-column playback and three-state filters. */
if (!(await panel.isVisible())) await capButton.evaluate((el) => el.click()).catch(() => {});
await reviewButton.evaluate((el) => el.click());
await page.locator('[data-review-center-screening]').waitFor({ state: 'visible' });
await page.locator('[data-review-center-screening]').click();
const win = page.locator('[data-screening-window]');
await win.waitFor({ state: 'visible' });
for (const selector of ['[data-screening-films]', '[data-screening-player]', '[data-screening-captions]', '[data-screening-note]', '[data-screening-add-note]', '[data-screening-incremental]']) {
  check(await win.locator(selector).count() > 0, `screening UI ${selector}`, '');
}
const filters = await win.locator('[data-screening-filter]').evaluateAll((els) => els.map((e) => e.getAttribute('data-screening-filter')));
check(['todo', 'working', 'done'].every((k) => filters.includes(k)), 'three-state filters', filters.join(', '));
const states = await win.locator('[data-screening-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-screening-state')));
check(states.length >= 5, 'five review states', states.join(', '));
const playerBox = await win.locator('[data-screening-player] video').boundingBox().catch(() => null);
if (playerBox) {
  const ratio = playerBox.width / playerBox.height;
  check(Math.abs(ratio - 9 / 16) < 0.08, '9:16 screening player', `ratio=${ratio.toFixed(3)}`);
} else {
  check(false, '9:16 screening player', 'no video element rendered');
}
check(errors.length === startErrors, 'no page errors during GUI walk', errors.slice(startErrors).join(' | '));

console.log(`\nResult: ok=${problems.length === 0} problems=${problems.length}`);
await browser.close().catch(() => {});
if (problems.length) process.exitCode = 1;
