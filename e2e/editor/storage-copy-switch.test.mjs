/** Real-browser check of DS09: moving the projects folder offers copy-and-switch (originals kept) first, tells what move does, and switches to verified copies. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { startEditor } from '../../packages/bobbyfilm/editor/server/server.mjs';
import { listProjects } from '../../packages/bobbyfilm/editor/server/projects.mjs';

const screenshotDir = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;

test('changing the projects folder copies and switches by default, keeping originals, and states what moving does', { timeout: 120_000 }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'bf-storage-copy-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  let editor, browser;
  try {
    for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
    mkdirSync(process.env.BOBBYFILM_TRASH_DIR, { recursive: true });
    const alpha = join(process.env.BOBBYFILM_LIBRARY, 'Alpha');
    mkdirSync(join(alpha, '.bobbyfilm'), { recursive: true });
    writeFileSync(join(alpha, 'bobbyfilm.html'), '{"stage":{"w":1080,"h":1920},"tracks":[]}');
    writeFileSync(join(alpha, 'take.wav'), 'the take');
    writeFileSync(join(alpha, '.bobbyfilm', 'id'), 'alpha-project-id');
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem('bobbyfilm.language')) localStorage.setItem('bobbyfilm.language', 'en');
      window.openAccountSettings = () => window.dispatchEvent(new CustomEvent('bobbyfilm-test-open-settings'));
      window.bobbyfilmHost = {
        version: 1,
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        settings: { onOpen: (listener) => { window.addEventListener('bobbyfilm-test-open-settings', listener); return () => {}; } },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    /* a browser has no folder dialog: the path is typed (the settings page's fallback) */
    await page.route(/\/api\/pick-folder(?:\?|$)/, (route) => route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ error: 'no folder dialog here' }) }));

    await page.goto(`${editor.origin}/?key=${editor.key}`);
    await page.evaluate(() => window.openAccountSettings());
    const settings = page.getByRole('dialog').first();
    await settings.waitFor();
    await settings.locator('[data-storage-row]').click();

    const target = join(scratch, 'NewPlace');
    await settings.getByRole('button', { name: 'Change…', exact: true }).click();
    const field = settings.locator('input[aria-label="Projects folder"]');
    await field.waitFor();
    await field.fill(target);
    await settings.getByRole('button', { name: 'Save', exact: true }).click();

    const ask = page.getByRole('dialog', { name: 'Move your projects too?' });
    await ask.waitFor();
    const askText = await ask.innerText();
    assert.match(askText, /Copy & switch copies them to .*checks every file \(list, size, checksum\)/i, 'states that a copy is checked first');
    assert.match(askText, /Move renames folders on the same disk;.*Trash/i, 'states what moving does on one disk and across disks');
    const keepButton = ask.getByRole('button', { name: 'Copy & switch (keep originals)', exact: true });
    await keepButton.waitFor();
    await ask.getByRole('button', { name: 'Move (recycle old folders)', exact: true }).waitFor();
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'DS09-copy-switch.png'), fullPage: false });
    await keepButton.click();

    await settings.getByText(/Copied 1 projects and switched to the copies\. Originals stay untouched/).waitFor();
    assert.equal(readFileSync(join(alpha, 'take.wav'), 'utf8'), 'the take', 'the original folder is untouched');
    assert.equal(readFileSync(join(target, 'Alpha', 'take.wav'), 'utf8'), 'the take', 'the copy holds the files');
    assert.equal(readFileSync(join(target, 'Alpha', '.bobbyfilm', 'id'), 'utf8'), 'alpha-project-id');
    const listed = await listProjects();
    assert.equal(listed.find((p) => p.id === 'alpha-project-id')?.path, join(target, 'Alpha'), 'the project is the copy now');

    /* moving on the same disk renames the folder: the old one is gone from the old library */
    const second = join(scratch, 'SecondPlace');
    await settings.getByRole('button', { name: 'Change…', exact: true }).click();
    await field.waitFor();
    await field.fill(second);
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    const askMove = page.getByRole('dialog', { name: 'Move your projects too?' });
    await askMove.waitFor();
    await askMove.getByRole('button', { name: 'Move (recycle old folders)', exact: true }).click();
    await settings.getByText(/Moved 1 projects\./).waitFor();
    assert.equal(existsSync(join(target, 'Alpha')), false, 'same-disk move renames the folder away');
    assert.equal(readFileSync(join(second, 'Alpha', 'take.wav'), 'utf8'), 'the take');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close?.();
    for (const name of names) delete process.env[`BOBBYFILM_${name}`];
    for (const [name, value] of saved) if (value !== undefined) process.env[`BOBBYFILM_${name}`] = value;
    rmSync(scratch, { recursive: true, force: true });
  }
});
