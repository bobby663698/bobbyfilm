/** Real editor and browser with an isolated, simulated installed catalog. No writes to installed skills. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';

test('an installed skill and plugin announce new releases once, including after a reload', { timeout: 100000 }, async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'bf-update-preview-'));
  const before = {...process.env};
  let browser, editor;
  t.after(async () => {
    await browser?.close();
    await editor?.close();
    for (const key of new Set([...Object.keys(process.env), ...Object.keys(before)])) {
      if (!key.startsWith('BOBBYFILM_')) continue;
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    await rm(tmp, { recursive:true, force:true, maxRetries:5, retryDelay:250 });
  });
  for (const name of ['HOME','SHARED_HOME','LIBRARY','SAVED','EXPORTS','TRASH_DIR','LIBRARY_CACHE','SKILLS']) {
    process.env['BOBBYFILM_' + name] = join(tmp, name);
  }
  for (const key of ['EXAMPLES_INDEX','CREATORS_URL','CREATOR_KEY','SKILLS_INDEX']) delete process.env['BOBBYFILM_' + key];
  process.env.BOBBYFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  process.env.BOBBYFILM_API_URL = 'http://127.0.0.1:1';
  process.env.BOBBYFILM_NO_UPDATE_CHECK = '1';
  const { filmHtml } = await import('../../plugins/film/lib/film-doc.mjs');
  const { openProject } = await import('../../packages/bobbyfilm/editor/server/projects.mjs');
  const { startEditor } = await import('../../packages/bobbyfilm/editor/server/server.mjs');
  const folder = join(tmp, 'LIBRARY', 'Creator update preview');
  await mkdir(folder, {recursive:true});
  await writeFile(join(folder,'bobbyfilm.html'), filmHtml({ stage:{ w:640,h:360 }, tracks:[] }));
  const project = await openProject(folder);
  editor = await startEditor({port:0, openBrowser:()=>{}, editorDir:process.env.BOBBYFILM_TEST_EDITOR_DIR});
  browser = await chromium.launch({headless:true, executablePath:process.env.BOBBYFILM_TEST_CHROME || undefined});
  const page = await browser.newPage({viewport:{width:1440,height:900}, locale:'zh-CN', reducedMotion:'reduce'});
  page.setDefaultTimeout(18000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  let offers = [], writes = 0;
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== editor.origin) return route.abort();
    if (pathname === '/api/skills' && route.request().method() === 'GET') {
      const response = await route.fetch();
      const body = await response.json();
      return route.fulfill({response, json:{...body, skills:[...body.skills,...offers]}});
    }
    if (pathname.startsWith('/api/skills/') && pathname !== '/api/skills/catalog' && route.request().method() !== 'GET') {
      writes++;
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem('bobbyfilm.language','zh-CN');
    window.bobbyfilmHost = {version:1, name:'Test', onCommand(callback) { window.testCommand = callback; }};
  });
  const directory = page.locator('[data-creator-directory]');
  const notice = directory.locator('[data-creator-updates]');
  const open = async () => {
    await page.waitForFunction(() => typeof window.testCommand === 'function');
    await page.evaluate(() => window.testCommand({ type:'show-examples', open:{kind:'community',tab:'featured'} }));
    await directory.waitFor();
  };
  const shot = async label => {
    const out = process.env.BOBBYFILM_PROJECT_SCREENSHOTS;
    if (!out) return;
    await mkdir(out,{recursive:true});
    await page.screenshot({path:join(out,label+'.png')});
  };
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('bobbyfilm:skills-changed')));
  await page.goto(editor.origin + '/projects/' + project.id + '?key=' + editor.key);
  await open();
  assert.equal(await notice.count(),0);
  const skill = {uid:'localqa/style-cut',name:'style-cut',source:'official',installed:true,description:'Test',scripts:0,
    version:'1.0.0',update:{version:'1.1.0',commit:'a'.repeat(40)}};
  const plugin = {...skill,uid:'localqa/film-mix',name:'film-mix',page:true,update:{version:'2.0.0',commit:'b'.repeat(40),needsBobbyFilm:'9.0.0'}};
  offers = [skill,plugin,{...skill,uid:'localqa/retired',name:'retired',revoked:{reason:'rights'}}];
  await refresh();
  await notice.waitFor();
  assert.match(await notice.innerText(), /插件 × 1 .*技能 × 1/);
  await notice.scrollIntoViewIfNeeded();
  await shot('updates');
  await notice.locator('button').click();
  const modal = page.locator('[data-creator-dialog]');
  const detail = await modal.innerText();
  assert.match(detail, /1\.0\.0 → 1\.1\.0/);
  assert.match(detail, /1\.0\.0 → 2\.0\.0/);
  assert.match(detail, /兼容性/);
  assert.doesNotMatch(detail, /retired/);
  await shot('details');
  await page.keyboard.press('Escape');
  await modal.waitFor({state:'hidden'});
  await page.reload();
  await open();
  await directory.getByText(/可用更新.*2/).waitFor();
  assert.equal(await notice.count(),0);
  offers = [{...skill,update:{version:'1.2.0',commit:'c'.repeat(40)}},plugin];
  await refresh();
  await notice.waitFor();
  assert.match(await notice.innerText(), /技能 × 1/);
  assert.doesNotMatch(await notice.innerText(), /插件/);
  offers = [];
  await refresh();
  await notice.waitFor({state:'hidden'});
  assert.equal(writes,0);
  assert.deepEqual(errors,[]);
});
