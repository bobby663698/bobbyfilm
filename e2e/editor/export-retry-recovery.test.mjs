/** Real-browser checks of partial batch failure, cover failure and cancel/history refusal (P1-5 / CUT13-15). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { showWorkbench } from '../../packages/bobbyfilm/editor/show-workbench.mjs';
import { openProject } from '../../packages/bobbyfilm/editor/server/projects.mjs';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
const ffmpeg = process.env.BOBBYFILM_TEST_FFMPEG ?? 'ffmpeg';
const skip = (() => { try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); return false; } catch { return 'ffmpeg is needed'; } })();

async function setup() {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-export-recovery-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  await mkdir(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
  await mkdir(process.env.BOBBYFILM_EXPORTS, { recursive: true });
  const root = join(process.env.BOBBYFILM_LIBRARY, 'Recovery');
  await mkdir(join(root, 'covers', '16x9'), { recursive: true });
  await mkdir(join(root, '.bobbyfilm'), { recursive: true });
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=1',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'bars.mp4')]);
  await writeFile(join(root, 'bobbyfilm.html'), filmHtml({
    stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'c1', src: 'bars.mp4', time: [0, 1] }] }],
  }));
  await writeFile(join(root, 'covers', '16x9', 'bobbyfilm.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  await writeFile(join(root, '.bobbyfilm', 'covers.json'), JSON.stringify({ main: 'covers/16x9' }));
  const project = await openProject(root);
  const editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
  });
  await page.goto(`${editor.origin}/projects/${project.id}?key=${editor.key}`);
  await page.locator('[data-work-mode]').first().waitFor();
  await showWorkbench(page, 'cut');
  const close = async () => {
    await browser.close();
    await editor.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    await rm(scratch, { recursive: true, force: true });
  };
  const openTray = async () => {
    const trigger = page.locator('[data-export-queue-trigger]').first();
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    await page.locator('[data-export-queue]').waitFor();
  };
  return { scratch, root, project, editor, browser, page, errors, openTray, api: `${editor.origin}/api/plugins/film/projects/${project.id}`, close };
}

test('CUT13: a refused timeline shows accepted, failed and untried, and retries only the rest', { timeout: 180_000, skip }, async () => {
  const ctx = await setup();
  try {
    const { page, api } = ctx;
    /* create three more timelines so A/B/C/D are all selectable in the export window */
    const auth = { 'x-editor-key': ctx.editor.key, 'content-type': 'application/json' };
    for (const name of ['B', 'C', 'D']) {
      const res = await fetch(`${api}/timelines`, { method: 'POST', headers: auth, body: JSON.stringify({ name }) });
      assert.equal(res.status, 200);
    }
    const submitted = [];
    let refuseC = true;
    await page.route('**/api/plugins/film/projects/*/exports', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON();
      const asks = Array.isArray(body.jobs) ? body.jobs : [body];
      const name = asks[0]?.name ?? '';
      submitted.push(name);
      if (refuseC && name === 'C') {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'C unavailable' }) });
      }
      return route.continue();
    });
    await page.reload();
    await page.locator('[data-work-mode]').first().waitFor();
    await showWorkbench(page, 'cut');
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: /^Timelines:/ }).click();
    /* Popover portals its card to body, so look on the page rather than inside the dialog. */
    const timelines = page.locator('[data-export-timelines]');
    for (const name of ['B', 'C', 'D']) await timelines.getByText(name, { exact: true }).click();
    await dialog.getByRole('button', { name: /^Timelines:/ }).click();
    await dialog.locator('[data-export-submit]').click();
    await dialog.locator('[data-export-retry-unsent]').waitFor();
    const summary = await dialog.innerText();
    assert.match(summary, /2 accepted, 1 failed, 1 not tried: C unavailable/, 'accepted, failed and untried are all shown');
    assert.match(submitted[0], /Timeline/, 'the main timeline is submitted first');
    assert.deepEqual(submitted.slice(1, 3), ['B', 'C'], 'D was not attempted after C was refused');
    assert.equal(await dialog.locator('[data-export-submit]').isDisabled(), true,
      'the primary button cannot re-submit the already accepted timelines');
    /* the two accepted jobs are registered in the tray right away */
    await ctx.openTray();
    const tray = page.locator('[data-export-queue]');
    assert.equal(await tray.getByRole('button', { name: 'Cancel', exact: true }).count(), 2,
      'the two accepted jobs are in the tray right away, and the refused and untried ones are not');
    await page.keyboard.press('Escape');
    await dialog.locator('[data-export-retry-unsent]').waitFor();
    refuseC = false;
    await dialog.locator('[data-export-retry-unsent]').click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(submitted.slice(3), ['C', 'D'], 'only failed and untried timelines are submitted on retry');
    assert.deepEqual(ctx.errors, []);
  } finally { await ctx.close(); }
});

test('CUT14: a failed cover does not close the export window or re-encode the video', { timeout: 180_000, skip }, async () => {
  const ctx = await setup();
  try {
    const { page } = ctx;
    let coverCalls = 0, failCover = true;
    await page.route('**/api/plugins/film/projects/*/covers/draw', async (route) => {
      coverCalls += 1;
      if (failCover) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'cover refused' }) });
      return route.continue();
    });
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await dialog.waitFor();
    /* the covers load asynchronously; wait for them so the main cover is ticked before exporting */
    await dialog.locator('[data-export-cover-tick]').first().waitFor();
    await dialog.getByRole('button', { name: 'Export', exact: true }).last().click();
    await dialog.locator('[data-export-retry-cover]').waitFor();
    assert.equal(coverCalls, 1);
    assert.match(await dialog.innerText(), /The video was exported, but the cover failed: cover refused/);
    assert.equal(await dialog.getByRole('button', { name: 'Export', exact: true }).last().isDisabled(), true,
      'the video is not re-encoded while only the cover is missing');
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-5-cover-failed.png'), fullPage: false });
    failCover = false;
    await dialog.locator('[data-export-retry-cover]').click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(coverCalls, 2, 'only the cover was drawn again');
    await ctx.openTray();
    await page.locator('[data-export-queue]').getByText('Recovery').first().waitFor();
    await page.locator('[data-export-queue] [data-export-review]').first().waitFor();
    assert.deepEqual(ctx.errors, []);
  } finally { await ctx.close(); }
});

test('CUT15: cancel and historical retry refusals show their real reason and last check time', { timeout: 180_000, skip }, async () => {
  const ctx = await setup();
  try {
    const { page } = ctx;
    let failCancel = true, failAgain = true;
    await page.route('**/api/plugins/film/projects/*/exports/**', async (route) => {
      const req = route.request();
      if (req.method() === 'DELETE' && failCancel) {
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'cancel refused by engine' }) });
      }
      return route.continue();
    });
    await page.route('**/api/plugins/film/projects/*/exports*', async (route) => {
      const req = route.request();
      if (req.method() === 'GET' && failAgain) {
        const res = await route.fetch();
        const body = await res.json();
        body.exports = [{
          id: 'hist-1', project: ctx.project.id, name: 'Recovery', label: 'Historical',
          kind: 'video', status: 'failed', previousSession: true, error: 'engine crashed', outputs: [],
        }, ...(body.exports ?? [])];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      }
      return route.continue();
    });
    await page.route('**/api/plugins/film/projects/*/exports/*/again', async (route) => {
      if (failAgain) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'no saved ask' }) });
      return route.continue();
    });
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Export', exact: true }).last().click();
    await dialog.waitFor({ state: 'detached' });
    await ctx.openTray();
    const tray = page.locator('[data-export-queue]');
    const cancelBtn = tray.getByRole('button', { name: 'Cancel', exact: true }).first();
    await cancelBtn.click();
    await tray.locator('[data-export-action-error]').first().waitFor();
    assert.match(await tray.locator('[data-export-action-error]').first().innerText(), /cancel refused by engine/);
    /* the real-state refresh then stamps the time it checked the queue */
    await tray.locator('[data-export-action-error]').filter({ hasText: 'Checked' }).first().waitFor();
    /* the historical failed row can be asked to continue; when its parameters are gone the refusal is stated plainly */
    await tray.locator('[data-export-again]').first().click();
    await tray.locator('[data-export-action-error]').filter({ hasText: 'no saved ask' }).first().waitFor();
    assert.match(await tray.locator('[data-export-action-error]').filter({ hasText: 'no saved ask' }).first().innerText(), /Copy settings/);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'P1-5-refusals.png'), fullPage: false });
    assert.deepEqual(ctx.errors, []);
  } finally { await ctx.close(); }
});
