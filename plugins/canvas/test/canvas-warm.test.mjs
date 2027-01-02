import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@bobbyfilm/film';
import { openProject } from 'bobbyfilm/kernel/server/projects';
import { startEditor } from 'bobbyfilm/server';
import { showWorkbench } from 'bobbyfilm/testing/show-workbench';

async function withBoard(nodes, run, prepare) {
  const scratch = await mkdtemp(join(tmpdir(), 'bf-canvas-warm-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`BOBBYFILM_${name}`, process.env[`BOBBYFILM_${name}`]]));
  for (const name of names) process.env[`BOBBYFILM_${name}`] = join(scratch, name.toLowerCase());
  let editor, browser;
  try {
    const root = join(process.env.BOBBYFILM_LIBRARY, 'Board');
    await mkdir(join(root, '.bobbyfilm'), { recursive: true });
    await writeFile(join(root, 'page.html'), '<body style="background:#234"><script>window.film={duration:3,frame(){}}</script>');
    await writeFile(join(root, 'bobbyfilm.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 3] }] }] }));
    const board = JSON.stringify({ nodes, edges: [] });
    const file = join(root, '.bobbyfilm', 'canvas.json');
    await writeFile(file, board);
    if (prepare) await prepare(root);
    const project = await openProject(root);
    editor = await startEditor({ port: 0, openBrowser: () => {}, editorDir: process.env.BOBBYFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, executablePath: process.env.BOBBYFILM_TEST_CHROME || undefined, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const page = await context.newPage();
    /* the CI's Mac runner, on its three cores, can take past 8 s after a load to hold the top bar still for a press */
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await run({ page, url: `${editor.origin}/projects/${project.id}?key=${editor.key}`, path: `/api/plugins/canvas/projects/${project.id}/boards/main`, file, board });
    } catch (error) {
      console.error(await page.evaluate(() => ({
        ready: document.querySelector('[data-editor-canvas]')?.getAttribute('data-canvas-ready'),
        mode: document.querySelector('[data-work-mode]')?.getAttribute('data-work-mode'),
        loading: document.querySelector('[data-canvas-loading]')?.textContent,
      })), errors);
      throw error;
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await editor?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('the canvas starts with actionable modes and a wheel zooms around its pointer without moving a newly added generator', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url }) => {
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    const surface = page.locator('[data-editor-canvas][data-canvas-ready="1"]');
    await surface.waitFor();
    const mode = (name) => surface.locator(`[data-canvas-mode="${name}"]`);
    await surface.getByRole('button', { name: 'Import media', exact: true }).waitFor();
    assert.equal(await mode('free').getAttribute('aria-pressed'), 'true');
    for (const name of ['story', 'workflow', 'free']) {
      await mode(name).click();
      assert.equal(await mode(name).getAttribute('aria-pressed'), 'true');
    }
    const bounds = await surface.boundingBox();
    const viewport = surface.locator('.react-flow__viewport');
    const view = () => viewport.evaluate((el) => {
      const matrix = new DOMMatrix(getComputedStyle(el).transform);
      return { x: matrix.e, y: matrix.f, scale: matrix.a };
    });
    const x = Math.round(bounds.width * 0.15), y = Math.round(bounds.height * 0.23);
    const before = await view();
    await page.mouse.move(bounds.x + x, bounds.y + y);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);
    const zoom = await view();
    assert.ok(zoom.scale > before.scale);
    for (const [at, axis] of [[x, 'x'], [y, 'y']]) {
      assert.ok(Math.abs((at - before[axis]) / before.scale - (at - zoom[axis]) / zoom.scale) < 1, 'world point under mouse stays put');
    }
    await page.keyboard.press('Control+1');
    await page.waitForTimeout(260);
    assert.equal((await view()).scale, 1);
    const drag = async (button) => {
      await page.mouse.move(bounds.x + x, bounds.y + y);
      await page.mouse.down({ button });
      await page.mouse.move(bounds.x + x + 65, bounds.y + y + 40, { steps: 5 });
      await page.mouse.up({ button });
    };
    const actual = await view();
    await drag('left');
    assert.deepEqual(await view(), actual, 'left drag on empty space does not pan');
    await drag('middle');
    assert.ok(Math.abs((await view()).x - actual.x - 65) < 2, 'middle mouse pans');
    await page.keyboard.down('Space');
    await drag('left');
    await page.keyboard.up('Space');
    assert.ok(Math.abs((await view()).x - actual.x - 130) < 2, 'Space + drag pans');
    await page.mouse.wheel(0, -1200);
    await page.waitForTimeout(300);
    const close = await view();
    await surface.getByRole('button', { name: 'Video', exact: true }).click();
    await page.waitForTimeout(450);
    assert.deepEqual(await view(), close, 'adding a generator leaves the view unchanged');
    await page.keyboard.press('f');
    await page.waitForTimeout(320);
    assert.ok((await view()).scale < close.scale, 'F frames the selected generator');
    await page.keyboard.press('Control+d');
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(320);
    assert.equal(await surface.locator('.react-flow__node-make').count(), 2);
    await page.keyboard.press('Delete');
    assert.equal(await surface.locator('.react-flow__node-make').count(), 1);
    await page.keyboard.press('Control+z');
    assert.equal(await surface.locator('.react-flow__node-make').count(), 2);
  });
});

test('marquee selection, dragging with the hand, and restoring a board view leave the original notes untouched', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'a', text: 'Sketch', x: 0, y: 0 }, { id: 'b', text: 'Cut', x: 450, y: 0 }], async ({ page, url, file, board }) => {
    const open = async () => {
      await page.goto(url);
      await page.locator('[data-work-mode]').waitFor();
      await showWorkbench(page, 'canvas');
      await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
    };
    await open();
    const a = page.getByTestId('rf__node-a');
    const b = page.getByTestId('rf__node-b');
    const start = await a.boundingBox(), end = await b.boundingBox();
    await page.mouse.move(start.x - 20, start.y - 20);
    await page.mouse.down();
    await page.mouse.move(end.x + 35, end.y + 35, { steps: 8 });
    await page.mouse.up();
    assert.equal(await page.locator('.react-flow__node.selected').count(), 2);
    await page.keyboard.press('Escape');
    await page.keyboard.press('h');
    await page.mouse.move(start.x + 40, start.y + 40);
    await page.mouse.down();
    await page.mouse.move(start.x + 105, start.y + 50, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.press('v');
    const moved = await b.boundingBox();
    assert.ok(Math.abs(moved.x - end.x - 65) < 2, 'dragging from a note with the hand pans the entire board');
    await open();
    await b.waitFor({ state: 'visible' });
    const reopened = await b.boundingBox();
    assert.ok(Math.abs(reopened.x - moved.x) < 2, `the persisted view is restored (${moved.x} → ${reopened.x})`);
    assert.equal(await readFile(file, 'utf8'), board, 'no view or selection is saved into the project');
  });
});

test('a workflow creation starts saving immediately, reports a failed save and merges other edits on retry', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url, path, file }) => {
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    const surface = page.locator('[data-editor-canvas][data-canvas-ready="1"]');
    await surface.waitFor();
    await surface.locator('[data-canvas-mode="workflow"]').click();
    await surface.locator('[data-workflow-idea]').fill('Paper boat on a lake');
    let requests = 0;
    await page.route(request => request.pathname === path, async route => {
      if (route.request().method() === 'PUT' && ++requests === 1) {
        await route.fulfill({ status: 503, json: { error: 'Disk unavailable' } });
      } else await route.continue();
    });
    await surface.locator('[data-workflow-create]').click();
    const retry = surface.getByRole('button', { name: 'Not saved · Retry' });
    await retry.waitFor();
    await surface.getByRole('button', { name: 'Fit to view', exact: true }).click();
    await page.waitForTimeout(350);
    const panel = await surface.locator('[data-canvas-panel="workflow"]').boundingBox();
    const group = await surface.locator('.react-flow__node-frame').boundingBox();
    assert.ok(group.x + group.width <= panel.x, 'the workflow panel does not cover the last shot after fitting');
    assert.equal(await surface.getAttribute('data-canvas-dirty'), '1');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).nodes.length, 0);
    await writeFile(file, JSON.stringify({ nodes: [{ id: 'external', text: 'Keep this note', x: 10, y: 20 }], edges: [] }));
    await retry.click();
    await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
    const stored = JSON.parse(await readFile(file, 'utf8'));
    assert.ok(stored.nodes.some(node => node.text === 'Keep this note'));
    assert.ok(stored.nodes.some(node => node.make === 'video'));
    assert.ok(requests >= 3, 'failed, stale, then merged');
    await page.reload();
    await page.locator('[data-work-mode]').waitFor();
    await showWorkbench(page, 'canvas');
    await surface.waitFor();
    await surface.locator('[data-canvas-mode="workflow"]').click();
    await surface.getByLabel('Workflow group').waitFor();
    await surface.locator('[data-canvas-mode="free"]').click();
    await page.keyboard.press('Control+0');
    await surface.getByTestId('rf__node-external').waitFor();
  });
});

async function withTwoBoards(run) {
  const first = { name: 'Alpha', nodes: [{ id: 'a', text: 'Private note Alpha', x: 0, y: 0 }], edges: [] };
  const second = { name: 'Beta', nodes: [{ id: 'b', text: 'Private note Beta', x: 0, y: 0 }], edges: [] };
  let otherFile;
  await withBoard(first.nodes, async ({ page, url, path, file }) => {
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    const canvas = page.locator('[data-editor-canvas]');
    const ready = page.locator('[data-editor-canvas][data-canvas-ready="1"]');
    await ready.getByTestId('rf__node-a').waitFor();
    const switchToBeta = async () => {
      await ready.getByRole('button', { name: 'Alpha', exact: true }).click();
      await page.locator('[role="button"]').filter({ hasText: /^Beta$/ }).click();
    };
    await run({ page, canvas, ready, path, file, switchToBeta, secondPath: path.replace(/main$/, 'demo') });
    assert.deepEqual(JSON.parse(await readFile(otherFile, 'utf8')), second, 'no changes on the second board');
  }, async root => {
    const folder = join(root, '.bobbyfilm');
    await mkdir(join(folder, 'canvases'));
    otherFile = join(folder, 'canvases', 'demo.json');
    await writeFile(join(folder, 'canvas.json'), JSON.stringify(first));
    await writeFile(otherFile, JSON.stringify(second));
  });
}

test('switching boards isolates the pending read and a failed GET from edits, workflow sharing and history', { timeout: 120_000 }, async () => {
  await withTwoBoards(async ({ page, canvas, ready, switchToBeta, secondPath }) => {
    const gate = Promise.withResolvers();
    const methods = [];
    await page.route(u => u.pathname === secondPath, async route => {
      methods.push(route.request().method());
      if (methods.length !== 1) return route.continue();
      await gate.promise;
      return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    });
    await ready.locator('[data-canvas-mode="workflow"]').click();
    await ready.locator('[data-canvas-panel="workflow"]').waitFor();
    const isolated = async () => {
      assert.equal(await canvas.getAttribute('data-canvas-ready'), '0');
      assert.equal(await canvas.getByText('Private note Alpha').count(), 0);
      assert.equal(await canvas.locator('.react-flow__node, [data-canvas-mode], [data-canvas-panel], [data-workflow-create], input[type=file]').count(), 0);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+d');
      await page.keyboard.press('Control+z');
    };
    try {
      await switchToBeta();
      await canvas.locator('[data-canvas-loading]').waitFor();
      await isolated();
    } finally { gate.resolve(); }
    await canvas.locator('[data-canvas-load-failed]').waitFor();
    await isolated();
    await canvas.getByRole('button', { name: 'Back to Alpha' }).waitFor();
    await canvas.getByRole('button', { name: 'Load again' }).click();
    await ready.getByTestId('rf__node-b').waitFor();
    await page.keyboard.press('Control+z');
    assert.equal(await ready.locator('.react-flow__node').count(), 1);
    assert.equal(await ready.getByTestId('rf__node-a').count(), 0);
    assert.deepEqual(methods, ['GET', 'GET']);
  });
});

test('a failed switch can return to the previous board and a new board still opens its name field', { timeout: 120_000 }, async () => {
  await withTwoBoards(async ({ page, canvas, ready, switchToBeta, secondPath }) => {
    await page.route(u => u.pathname === secondPath, route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
    await switchToBeta();
    await canvas.getByRole('button', { name: 'Back to Alpha' }).click();
    await ready.getByTestId('rf__node-a').waitFor();
    await ready.getByRole('button', { name: 'Alpha', exact: true }).click();
    await page.getByRole('button', { name: 'New canvas', exact: true }).click();
    const name = page.locator('.of-menu input');
    await name.fill('Gamma');
    await name.press('Enter');
    await ready.getByRole('button', { name: 'Gamma', exact: true }).waitFor();
    assert.equal(await ready.locator('.react-flow__node').count(), 0);
  });
});

test('adding a second workflow keeps the viewport and offers to locate only the newest group', { timeout: 120_000 }, async () => {
  await withTwoBoards(async ({ page, ready }) => {
    await page.setViewportSize({ width: 1080, height: 700 });
    await ready.locator('[data-canvas-mode="workflow"]').click();
    const panel = ready.locator('[data-workflow-scroll]');
    const addStarter = async id => {
      const starter = panel.locator('[data-workflow-starter="' + id + '"]');
      if (!(await starter.locator('summary').isVisible())) await panel.locator('summary').filter({ hasText: 'Reuse a template' }).click();
      await starter.locator('summary').click();
      await starter.getByRole('button', { name: 'Add to board' }).click();
      await page.locator('[data-editor-canvas][data-canvas-ready="1"][data-canvas-dirty="0"]').waitFor();
    };
    const locate = ready.getByRole('button', { name: 'Locate new group', exact: true });
    const view = () => ready.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
    await addStarter('talk');
    await locate.waitFor();
    const before = await view();
    await addStarter('product');
    await page.waitForFunction(() => document.querySelector('[data-workflow-scroll]')?.scrollTop === 0);
    const target = await panel.getByLabel('Workflow group').inputValue();
    assert.equal(await view(), before, 'adding another group does not jump the camera');
    await locate.click();
    await page.waitForTimeout(350);
    assert.notEqual(await view(), before);
    const frame = await ready.getByTestId('rf__node-' + target).boundingBox();
    const pane = await ready.boundingBox();
    const inspector = await ready.locator('[data-canvas-panel]').boundingBox();
    const middle = pane.x + (inspector.x - pane.x) / 2;
    assert.ok(Math.abs(frame.x + frame.width / 2 - middle) < 3, 'only the new group is centered in the usable area');
    assert.equal(await locate.count(), 0);
  });
});

test('switching boards preserves an undo made while a PUT is pending, including save failure and retry', { timeout: 120_000 }, async () => {
  await withTwoBoards(async ({ page, ready, path, file, switchToBeta, secondPath }) => {
    const gate = Promise.withResolvers();
    const writes = [];
    const reads = [];
    let refuse = true;
    page.on('request', req => { if (new URL(req.url()).pathname === secondPath) reads.push(req.method()); });
    await page.route(u => u.pathname === path, async route => {
      if (route.request().method() === 'PUT') {
        writes.push(route.request().postDataJSON().nodes.length);
        if (writes.length === 1) await gate.promise;
        else if (refuse) return route.fulfill({ status: 503, json: { error: 'Disk unavailable' } });
      }
      return route.continue();
    });
    try {
      await ready.locator('[data-canvas-mode="workflow"]').click();
      const idea = ready.locator('[data-workflow-idea]');
      if (!await idea.isVisible()) await ready.locator('summary').filter({ hasText: 'Start from a brief' }).click();
      await idea.fill('First');
      const pending = page.waitForRequest(req => req.method() === 'PUT' && new URL(req.url()).pathname === path);
      await ready.locator('[data-workflow-create]').click();
      await pending;
      await switchToBeta();
      await page.keyboard.press('Control+z');
      await ready.locator('.react-flow__node-frame').waitFor({ state: 'detached' });
      assert.equal(await ready.locator('.react-flow__node').count(), 1);
    } finally { gate.resolve(); }
    const retry = ready.getByRole('button', { name: 'Not saved · Retry' });
    await retry.waitFor();
    assert.deepEqual(reads, [], 'a switch must not discard unsaved work');
    assert.ok(writes[0] > 1 && writes[1] === 1, 'write the undo after the in-flight save, never replay stale nodes');
    refuse = false;
    await retry.click();
    await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
    const stored = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(stored.nodes.map(n => n.id), ['a']);
    assert.equal(stored.nodes[0].text, 'Private note Alpha');
    await switchToBeta();
    await ready.getByTestId('rf__node-b').waitFor();
    assert.deepEqual(reads, ['GET']);
  });
});

test('an open video node picks up a service sign-in without reloading the canvas', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A camera moves toward the sea.' }], async ({ page, url }) => {
    let status = 'disconnected';
    /* a model BobbyFilm's credits run, named by its maker and its id there (Editor's catalog) */
    const model = 'volcengine/seedance-fast';
    const name = 'Seedance 2.0 Fast';
    await page.context().route((requestUrl) => requestUrl.pathname.startsWith('/api/providers'), async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/providers/bobbyfilm/sign-in' && route.request().method() === 'POST') status = 'waiting';
      const connected = status === 'connected';
      await route.fulfill({ json: {
        providers: [{ id: 'bobbyfilm', name: 'BobbyFilm', verbs: ['video'], models: { video: [{ id: model, name }] },
          source: connected ? 'file' : null, signIn: true, account: null, keysUrl: '', pricingUrl: '', env: '', envKey: false, last4: null }],
        catalog: { video: [{ key: model, name, maker: 'volcengine', recommended: true, ways: [{ via: 'bobbyfilm', model, pays: 'credits', ready: connected }] }] },
        defaults: { video: { key: model, via: connected ? 'bobbyfilm' : null, model, chosen: false } },
        use: { video: connected ? 'bobbyfilm' : null }, model: { video: connected ? model : null }, custom: [],
        signingIn: { provider: status === 'waiting' ? 'bobbyfilm' : null, error: null, errorFor: null }, librarySearch: null,
      } });
    });
    const openNode = async (tab) => {
      await tab.goto(url);
      await tab.locator('[data-work-mode]').waitFor();
      await showWorkbench(tab, 'canvas');
      await tab.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
      await tab.getByTestId('rf__node-video').click();
      await tab.getByRole('button', { name: 'Connect a service', exact: true }).waitFor();
    };
    await openNode(page);
    const other = await page.context().newPage();
    other.setDefaultTimeout(20_000);
    try {
      await openNode(other);
      await page.getByRole('button', { name: 'Connect a service', exact: true }).click();
      /* the model menu lists it under BobbyFilm, not connected yet: choosing it opens Settings › Services on BobbyFilm's card */
      const line = page.locator(`[data-model="bobbyfilm|${model}"]`);
      assert.match(await line.textContent(), /Seedance 2\.0 Fast/);
      await line.click();
      const settings = page.getByRole('dialog', { name: 'Services', exact: true });
      const provider = page.getByRole('dialog', { name: 'BobbyFilm', exact: true });
      await provider.getByRole('button', { name: 'Connect', exact: true }).click();
      await provider.getByText('Finish signing in in your browser…').waitFor();
      await provider.getByRole('button', { name: 'Done', exact: true }).click();
      await settings.getByRole('button', { name: 'Done', exact: true }).click();
      status = 'connected';
      // The modal is gone before the external browser finishes. Both canvases are already open.
      for (const tab of [page, other]) {
        await tab.getByRole('button', { name: /^Seedance 2\.0 Fast/ }).waitFor();
        assert.equal(await tab.getByRole('button', { name: 'Connect a service', exact: true }).count(), 0);
        assert.equal(await tab.getByPlaceholder(/^Describe how the camera moves/).inputValue(), 'A camera moves toward the sea.');
      }
    } finally {
      await other.close();
    }
  });
});

for (const change of ['switch', 'return', 'prompt', 'version', 'none']) {
  test('group generation stays with the confirmed board and inputs · ' + change, { timeout: 120_000 }, async () => {
    // Even identical node and instance ids on the other board must not authorize a second request.
    const graph = name => ({ name, nodes: [
      { id: 'g', x: 0, y: 0, w: 1900, h: 550, group: 'Test' },
      { id: 'n', parent: 'g', x: 32, y: 56, text: name + ' image' },
      ...(change === 'version' ? [{ id: 'second', parent: 'g', x: 472, y: 660, make: 'image', inst: 'second', prompt: 'Hold this step' }] : []),
      { id: 'i', parent: 'g', x: 472, y: 56, make: 'image', inst: 'same-image',
        ...(change === 'version' && name === 'Alpha' ? { path: 'assets/old.png', versions: ['assets/old.png'], made: 'outdated' } : {}),
        ...(name === 'Beta' ? { path: 'assets/beta.png', versions: ['assets/beta.png'] } : {}) },
      { id: 'v', parent: 'g', x: 1192, y: 56, make: 'video', inst: 'same-video', prompt: name + ' motion' },
    ], edges: [{ id: 'e1', from: 'n', to: 'i', order: 0 }, { id: 'e2', from: 'i', to: 'v', order: 0 }] });
    let beta;
    await withBoard([], async ({ page, file, url }) => {
      const gate = Promise.withResolvers();
      const requests = [];
      const verbs = ['image', 'video'];
      const pairs = fn => Object.fromEntries(verbs.map(verb => [verb, fn(verb)]));
      const spec = verb => ({ ratios: ['16:9'], refs: 2, frames: verb === 'video' });
      const via = 'bobbyfilm';
      const model = verb => 'test/' + verb;
      await page.route('**/api/providers', route => route.fulfill({ json: {
        providers: [{ id: via, name: 'Test', source: 'file', verbs, models: pairs(v => [{ id: model(v), name: v, spec: spec(v) }]) }],
        catalog: pairs(v => [{ key: model(v), name: v, maker: 'test', recommended: true,
          ways: [{ via, model: model(v), pays: 'credits', ready: true, spec: spec(v) }] }]),
        defaults: pairs(v => ({ key: model(v), via, model: model(v), chosen: true })),
        use: pairs(() => via), model: pairs(model), custom: [], signingIn: { provider: null, error: null, errorFor: null }, librarySearch: null,
      } }));
      await page.route('**/api/get', async route => {
        const body = route.request().postDataJSON();
        requests.push(body);
        const second = body.args.prompt === 'Hold this step';
        if (body.verb === 'image' && (change !== 'version' || second)) await gate.promise;
        const src = second ? 'assets/second.png' : body.verb === 'image' ? 'assets/alpha.png' : 'assets/alpha.mp4';
        await route.fulfill({ json: { ok: true, text: JSON.stringify({ src }) } });
      });
      await page.goto(url);
      await page.locator('[data-work-mode="cut"]').waitFor();
      await showWorkbench(page, 'canvas');
      const ready = page.locator('[data-editor-canvas][data-canvas-ready="1"]');
      const board = name => ready.getByRole('button', { name, exact: true });
      const switchTo = async (from, to) => {
        await board(from).click();
        await page.locator('[role=button]').filter({ hasText: new RegExp('^' + to + '$') }).click();
        await board(to).waitFor();
      };
      await ready.locator('[data-canvas-mode="workflow"]').click();
      const submitted = page.waitForRequest('**/api/get');
      const delivered = page.waitForResponse('**/api/get');
      try {
        await ready.getByRole('button', { name: /Run group in order/ }).click();
        await submitted;
        if (change === 'prompt') {
          await ready.getByTitle('Alpha motion').first().click();
          const prompt = ready.getByPlaceholder(/^Describe how the camera moves/).first();
          await prompt.fill('Unconfirmed change');
          await prompt.blur();
          await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
        } else if (change === 'version') {
          const image = ready.getByTestId('rf__node-i');
          await image.getByRole('button', { name: '2', exact: true }).click();
          await image.getByTitle('Version 1 of 2').click();
          await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
        } else if (change === 'switch' || change === 'return') {
          await switchTo('Alpha', 'Beta');
          await page.getByText(/Canvas switched\. No more steps/).first().waitFor();
          if (change === 'return') await switchTo('Beta', 'Alpha');
        }
      } finally { gate.resolve(); }
      await delivered;
      if (change === 'prompt' || change === 'version') await page.getByText(/The workflow changed/).first().waitFor();
      const load = async path => JSON.parse(await readFile(path, 'utf8')).nodes;
      const pathOf = (nodes, id) => nodes.find(n => n.id === id).path;
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline && !pathOf(await load(file), change === 'none' ? 'v' : change === 'version' ? 'second' : 'i')) await page.waitForTimeout(100);
      const first = await load(file), other = await load(beta);
      assert.equal(pathOf(first, 'i'), change === 'version' ? 'assets/old.png' : 'assets/alpha.png');
      if (change === 'version') assert.equal(pathOf(first, 'second'), 'assets/second.png');
      assert.equal(pathOf(first, 'v'), change === 'none' ? 'assets/alpha.mp4' : undefined);
      assert.equal(pathOf(other, 'i'), 'assets/beta.png');
      assert.equal(pathOf(other, 'v'), undefined);
      assert.deepEqual(requests.map(r => r.verb), change === 'none' ? ['image', 'video'] : change === 'version' ? ['image', 'image'] : ['image']);
      assert.ok(!JSON.stringify(requests).match(/beta|unconfirmed/i));
    }, async root => {
      const folder = join(root, '.bobbyfilm');
      await mkdir(join(folder, 'canvases'));
      beta = join(folder, 'canvases', 'beta.json');
      await writeFile(join(folder, 'canvas.json'), JSON.stringify(graph('Alpha')));
      await writeFile(beta, JSON.stringify(graph('Beta')));
    });
  });
}

test('new videos keep the ratio picked while the canvas stays open, including their generation requests', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A camera moves toward the sea.' }], async ({ page, url, file }) => {
    const requests = [];
    await page.context().route('**/api/providers', (route) => route.fulfill({ json: {
      providers: [{ id: 'bobbyfilm', name: 'BobbyFilm', verbs: ['video'], source: 'file',
        models: { video: [{ id: 'test/test-video', name: 'Test video', spec: { ratios: ['16:9', '9:16', '1:1'], frames: false, refs: 0 } }] } }],
      catalog: { video: [{ key: 'test/test-video', name: 'Test video', maker: 'test', recommended: true,
        ways: [{ via: 'bobbyfilm', model: 'test/test-video', pays: 'credits', ready: true, spec: { ratios: ['16:9', '9:16', '1:1'], frames: false, refs: 0 } }] }] },
      defaults: { video: { key: 'test/test-video', via: 'bobbyfilm', model: 'test/test-video', chosen: true } },
      use: { video: 'bobbyfilm' }, model: { video: 'test/test-video' }, custom: [],
      signingIn: { provider: null, error: null, errorFor: null }, librarySearch: null,
    } }));
    await page.context().route('**/api/get', async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true, text: JSON.stringify({ src: 'assets/test-video.mp4' }) } });
    });
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
    await page.getByTestId('rf__node-video').click();
    const spec = (ratio) => page.getByRole('button', { name: new RegExp(`^${ratio} ·`) });
    const pickRatio = async (from, to) => {
      await spec(from).click();
      await page.getByRole('button', { name: to, exact: true }).click();
      await spec(to).click();
    };
    const make = async (ratio) => {
      await spec(ratio).waitFor();
      const response = page.waitForResponse('**/api/get');
      await page.getByRole('button', { name: 'Make', exact: true }).click();
      await response;
      await page.getByRole('button', { name: 'Make', exact: true }).waitFor();
      assert.equal(requests.at(-1).args['aspect-ratio'], ratio);
    };
    const addVideo = async () => {
      /* the toolbar at the board's foot adds a node of each kind with one click */
      await page.getByRole('button', { name: 'Video', exact: true }).click();
      const selected = page.locator('.react-flow__node-make.selected');
      await selected.waitFor();
      await page.getByPlaceholder(/^Describe how the camera moves/).fill('Another shot of the sea.');
      return selected.getAttribute('data-id');
    };
    await pickRatio('16:9', '9:16');
    const viewport = page.locator('[data-editor-canvas] .react-flow__viewport');
    const beforeGeneration = await viewport.getAttribute('style');
    await make('9:16');
    await page.getByRole('button', { name: 'Ready · View nodes (1)' }).waitFor();
    assert.equal(await viewport.getAttribute('style'), beforeGeneration, 'background generation did not reframe the board');
    await make('9:16');
    const second = await addVideo();
    await make('9:16');
    await pickRatio('9:16', '1:1');
    const kept = page.waitForResponse((response) => {
      const request = response.request();
      if (!response.ok() || request.method() !== 'PUT' || !new URL(request.url()).pathname.endsWith('/boards/main')) return false;
      const videos = request.postDataJSON().nodes.filter((n) => n.make === 'video');
      return videos.length === 3 && videos.find((n) => n.id === 'video')?.opts?.ratio === '9:16'
        && videos.filter((n) => n.opts?.ratio === '1:1').length === 2;
    });
    const third = await addVideo();
    await make('1:1');
    await kept;
    const doc = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(doc.nodes.find((n) => n.id === 'video').opts.ratio, '9:16', 'later picks leave earlier videos unchanged');
    assert.equal(doc.nodes.find((n) => n.id === second).opts.ratio, '1:1');
    assert.equal(doc.nodes.find((n) => n.id === third).opts.ratio, '1:1');
    assert.deepEqual(requests.map((r) => r.args['aspect-ratio']), ['9:16', '9:16', '9:16', '1:1']);
  });
});

test('the edit warms a fitted hidden canvas without writing it; the first switch reuses that board', { timeout: 120_000 }, async () => {
  /* Overlap forces the display layout to change, so warming cannot silently save that change. */
  const nodes = ['One', 'Two'].map((text, i) => ({ id: `n${i}`, x: 0, y: 0, w: 350, h: 200, text }));
  await withBoard(nodes, async ({ page, url, path, file, board }) => {
    await page.addInitScript(() => {
      localStorage.setItem('bobbyfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 380, libraryHeight: 280, chatWidth: 420 }));
    });
    const requests = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname === path) requests.push(r.method()); });
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor({ state: 'visible' });
    await page.locator('.react-flow__node').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('[data-editor-canvas]')?.dataset.canvasReady === '1');
    await page.waitForTimeout(800); // past the normal autosave delay
    assert.deepEqual(requests, ['GET'], 'only reads the current board, with no warm-up writes');
    assert.equal(await readFile(file, 'utf8'), board);
    assert.equal(await page.locator('[data-work-mode="cut"]').count(), 1, 'still on the edit');
    assert.equal(await page.locator('.react-flow__node').evaluateAll((list) => list.some((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))), false);
    const viewport = page.locator('[data-editor-canvas] .react-flow__viewport');
    const fitted = await viewport.getAttribute('style');
    const frame = page.locator('[data-viewer-picture] iframe').first();
    await frame.waitFor({ state: 'visible' });
    const size = await frame.evaluate((el) => el.getBoundingClientRect().width);
    await page.evaluate(() => {
      window.__editTimeline = document.querySelector('[data-workspace-timeline]');
      window.__editFrame = document.querySelector('[data-viewer-picture] iframe');
    });
    await showWorkbench(page, 'canvas');
    assert.equal(await frame.evaluate((el) => el.getBoundingClientRect().width), size, 'the hidden editor keeps its own size');
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => window.__editTimeline === document.querySelector('[data-workspace-timeline]')
      && window.__editFrame === document.querySelector('[data-viewer-picture] iframe')), true, 'timeline and preview stay mounted');
    assert.equal(await page.locator('[data-canvas-loading]').count(), 0, 'the first switch is already prepared');
    assert.equal(await page.locator('.react-flow__node').count(), 2);
    assert.equal(await viewport.getAttribute('style'), fitted, 'no first-open refit');
    await showWorkbench(page, 'cut');
    await showWorkbench(page, 'canvas');
    assert.equal(await viewport.getAttribute('style'), fitted, 'switching back also preserves the view');
    await page.waitForTimeout(800); // opening or changing layouts must stay clean past the autosave window too
    assert.equal(await readFile(file, 'utf8'), board);
    assert.deepEqual(requests, ['GET'], 'no second load on switching');
  });
});

test('opening before warm-up shows a canvas loading surface until an empty board is ready', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url, path }) => {
    /* Do not run optional idle work: exercise the immediate first click, on a slow connection. */
    await page.addInitScript(() => {
      window.requestIdleCallback = () => 1;
      window.cancelIdleCallback = () => {};
    });
    let release;
    const hold = new Promise((done) => { release = done; });
    await page.route((request) => request.pathname === path, async (route) => { await hold; await route.continue(); });
    try {
      await page.goto(url);
      // Test the first click while the board request is held, independently of frame scheduling on the runner.
      await page.locator('[data-work-mode="cut"]').waitFor();
      await showWorkbench(page, 'canvas', { dispatch: true });
      const loading = page.locator('[data-canvas-loading]');
      await loading.waitFor({ state: 'visible' });
      assert.equal(await loading.getAttribute('aria-busy'), 'true');
      assert.notEqual(await loading.evaluate((el) => getComputedStyle(el).backgroundImage), 'none');
      release();
      await page.waitForFunction(() => document.querySelector('[data-editor-canvas]')?.dataset.canvasReady === '1');
      await loading.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-work-mode="canvas"]').count(), 1);
    } finally { release(); }
  });
});

test('a failed optional canvas preload leaves the edit usable', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url }) => {
    /* the canvas's code is its workbench's module (built as workbench-canvas), loaded as it is warmed */
    const warming = page.waitForRequest((request) => /\/assets\/workbench-canvas-[^/]+\.js$/.test(new URL(request.url()).pathname));
    await page.route('**/assets/workbench-canvas-*.js', (route) => route.abort());
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor({ state: 'visible' });
    await warming;
    await page.waitForTimeout(1800); // also cover the old delayed preload's unhandled rejection
    assert.equal(await page.locator('[data-work-mode="cut"]').isVisible(), true);
    assert.equal(await page.locator('[data-editor-canvas]').count(), 0);
  });
});

test('storyboard tools open the real Cut panels without appending media or starting a job', { timeout: 130_000 }, async () => {
  await withBoard([], async ({ page, url }) => {
    const requests = [];
    page.on('request', request => {
      if (request.method() === 'POST' && /\/(exports|captions|transcribe)(?:\?|$)/.test(request.url())) requests.push(new URL(request.url()).pathname);
    });
    await page.goto(url);
    await page.locator('[data-block-id]').first().waitFor();
    for (const [tool, selector] of [['captions','[data-captions-new-track]'], ['review','[data-review-center]'], ['export','[data-export-backdrop]']]) {
      await showWorkbench(page, 'canvas');
      await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
      await page.locator('[data-canvas-mode="story"]').click();
      await page.locator('[data-cut-tool="' + tool + '"]').click();
      await page.locator('[data-work-mode="cut"]').waitFor();
      if (tool === 'captions') await page.getByRole('tab', { name: 'By hand', exact: true }).click();
      await page.locator(selector).first().waitFor({ state: 'visible' });
      if (tool === 'review') await page.locator('[data-review-center-close]').click();
    }
    assert.deepEqual(requests, []);
  });
});

test('storyboard reorder survives reopening and transfers as one undoable cut; a reusable workflow never runs on import', { timeout: 150_000 }, async () => {
  await withBoard([
    { id: 'b', x: 700, y: 0, path: 'assets/b.svg' },
    { id: 'a', x: 0, y: 0, path: 'assets/a.svg' },
  ], async ({ page, url, file }) => {
    const open = async () => {
      await page.goto(url);
      await page.locator('[data-work-mode]').waitFor();
      await showWorkbench(page, 'canvas');
      await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
      await page.locator('[data-canvas-mode="story"]').click();
    };
    const board = async () => JSON.parse(await readFile(file, 'utf8'));
    const film = async () => readFilmFile(await readFile(join(process.env.BOBBYFILM_LIBRARY, 'Board', 'bobbyfilm.html'), 'utf8')).doc;
    const shots = () => page.locator('[data-shot-id]').evaluateAll(list => list.map(el => el.dataset.shotId));
    const waitFor = async (check, what) => {
      for (let i = 0; i < 120; i++) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    await open();
    await page.locator('[data-story-create]').click();
    await page.locator('[data-shot-id]').nth(1).waitFor();
    assert.deepEqual(await shots(), ['a','b']);
    const suggest = async instruction => {
      await page.locator('[data-canvas-panel="story"] summary').filter({ hasText: 'Edit shots with words' }).click();
      await page.locator('[data-story-instruction]').fill(instruction);
      await page.locator('[data-story-proposal]').waitFor();
    };
    await suggest('交换第一镜和第二镜');
    assert.deepEqual(await shots(), ['a','b'], 'nothing changes during preview');
    await page.locator('[data-story-apply]').click();
    await waitFor(async () => (await shots())[0] === 'b', 'local swap applied');
    await page.locator('[data-shot-id="a"] [title="Move earlier"]').click();
    await page.locator('[data-shot-id="a"] [title="Move later"]').click();
    await waitFor(async () => (await board()).edges.find(e => e.from === 'b')?.order === 0, 'cut order not written');
    await open();
    await page.locator('[data-shot-id]').nth(1).waitFor();
    assert.deepEqual(await shots(), ['b','a']);
    await page.locator('[data-shot-id="b"] [data-story-replace]').click();
    await page.locator('[data-story-file]').selectOption('assets/a.svg');
    await waitFor(async () => (await shots())[0] !== 'b', 'one input was replaced');
    assert.ok((await board()).nodes.some(n => n.id === 'b' && n.path === 'assets/b.svg'), 'original source kept');
    await page.keyboard.press((process.platform === 'darwin' ? 'Meta' : 'Control') + '+z');
    await waitFor(async () => (await shots())[0] === 'b', 'replacement is reversible');
    await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
    await waitFor(async () => (await board()).edges.find(e => e.order === 0)?.from === 'b', 'replacement undo persisted');
    await page.locator('[data-story-send]').click();
    await page.locator('[data-work-mode="cut"]').waitFor();
    await waitFor(async () => (await film()).tracks[0].clips.length === 3, 'both shots appended');
    const clips = (await film()).tracks[0].clips;
    assert.deepEqual(clips.map(c => [c.src, c.at ?? 0]), [['page.html',0],['assets/b.svg',3],['assets/a.svg',7]]);
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(mod + '+z');
    await waitFor(async () => (await film()).tracks[0].clips.length === 1, 'one undo restores the original film');
    await showWorkbench(page, 'canvas');
    await page.locator('[data-canvas-mode="story"]').click();
    await suggest('把第一镜换成产品近景');
    await page.locator('[data-story-apply]').click();
    await waitFor(async () => (await board()).nodes.some(n => n.make === 'image' && n.prompt === '产品近景' && !n.path), 'revised shot waiting for generation');
    assert.equal((await film()).tracks[0].clips.length, 1, 'only the board has changed');
    await page.locator('[data-canvas-mode="story"]').click();
    assert.equal(await page.locator('[data-story-send]').isDisabled(), true);
    await page.keyboard.press(mod + '+z');
    await waitFor(async () => (await shots())[0] === 'b', 'undo restores the original shot and wiring');
    await page.locator('[data-canvas-mode="workflow"]').click();
    const panel = page.locator('[data-canvas-panel="workflow"]');
    await panel.locator('summary').filter({ hasText: 'Start from a brief' }).click();
    await panel.locator('[data-workflow-idea]').fill('Close up of a paper boat\nWide shot of the river');
    await panel.getByRole('button', { name: 'Reference', exact: true }).click();
    await panel.locator('[data-workflow-create]').click();
    await panel.getByLabel('◇ Input 1').selectOption('assets/a.svg');
    await waitFor(async () => (await board()).nodes.some(n => n.parent && n.path === 'assets/a.svg'), 'input bound');
    await panel.locator('summary').filter({ hasText: 'Save and share' }).click();
    await panel.getByPlaceholder('Workflow name').fill('Boat study');
    await panel.getByRole('button', { name: 'Save locally' }).click();
    await panel.locator('summary').filter({ hasText: 'Reuse a template' }).click();
    await panel.getByLabel('Local templates').selectOption({ index: 1 });
    await panel.getByRole('button', { name: 'Add', exact: true }).click();
    await waitFor(async () => (await board()).nodes.some(n => n.group === 'Boat study'), 'workflow restored');
    const saved = (await board()).nodes;
    const group = saved.find(n => n.group === 'Boat study');
    const steps = saved.filter(n => n.parent === group.id);
    assert.equal(steps.filter(n => n.make).length, 4);
    assert.ok(steps.every(n => !n.path && !n.versions));
    assert.equal(steps.filter(n => n.title === '◇ Input 1').length, 1);
    const starters = panel.locator('[data-workflow-starter]');
    assert.equal(await starters.count(), 6);
    const template = panel.locator('[data-workflow-starter="talk"]');
    await template.locator('summary').click();
    assert.equal((await board()).nodes.length, saved.length, 'previewing the starter creates no nodes');
    await template.getByRole('button', { name: 'Add to board' }).click();
    await panel.getByLabel('◇ Input 1 · Question').selectOption('assets/a.svg');
    await panel.getByLabel('◇ Input 2 · Evidence').selectOption('assets/b.svg');
    await panel.getByLabel('◇ Input 3 · Demo').selectOption('assets/a.svg');
    await panel.getByLabel('◇ Input 4 · Answer').selectOption('assets/b.svg');
    await panel.getByRole('button', { name: 'Review shots and cut order' }).click();
    await page.locator('[data-shot-id]').nth(3).waitFor();
    assert.equal((await shots()).length, 4);
    assert.equal(await page.locator('[data-story-send]').isEnabled(), true);
  }, async root => {
    await mkdir(join(root, 'assets'), { recursive: true });
    for (const file of ['a', 'b']) await writeFile(join(root, 'assets', file + '.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="navy"/></svg>');
  });
});

test('storyboard rejects partial sequences from the cut card and its context menu', { timeout: 90_000 }, async () => {
  await withBoard([], async ({ page, url }) => {
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
    const card = page.getByTestId('rf__node-cut');
    const text = 'Send to the edit';
    const blocked = page.getByText('Bind inputs, finish generation or remove unavailable shots first.', { exact: true });
    await card.click();
    await page.getByRole('button', { name: text }).click();
    await blocked.waitFor({ timeout: 5000 });
    await blocked.waitFor({ state: 'hidden' });
    await card.click({ button: 'right' });
    await page.getByRole('menuitem', { name: text }).click();
    await blocked.waitFor({ timeout: 5000 });
    assert.equal(await page.locator('[data-work-mode="canvas"]').count(), 1);
    const film = readFilmFile(await readFile(join(process.env.BOBBYFILM_LIBRARY, 'Board', 'bobbyfilm.html'), 'utf8')).doc;
    assert.deepEqual(film.tracks[0].clips.map(c => c.src), ['page.html']);
  }, async root => {
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="navy"/></svg>');
    const nodes = [
      { id: 'first', x: 0, y: 0, path: 'assets/a.svg' },
      { id: 'waiting', x: 0, y: 440, make: 'video', prompt: 'An ungenerated shot' },
      { id: 'cut', x: 720, y: 100, cut: true },
    ];
    const edges = [{ id: 'one', from: 'first', to: 'cut', order: 0 }, { id: 'two', from: 'waiting', to: 'cut', order: 1 }];
    await writeFile(join(root, '.bobbyfilm', 'canvas.json'), JSON.stringify({ nodes, edges }));
  });
});

test('storyboard previews and inserts all six workflow starters without running a generator', { timeout: 150_000 }, async () => {
  await withBoard([], async ({ page, url, file }) => {
    const runs = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && /\/(generate|write|agent-write|jobs|run)(\/|$)/.test(path)) runs.push(path);
    });
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-editor-canvas][data-canvas-ready="1"]').waitFor();
    await page.locator('[data-canvas-mode="workflow"]').click();
    const panel = page.locator('[data-canvas-panel="workflow"]');
    const board = async () => JSON.parse(await readFile(file, 'utf8'));
    const cases = [
      ['talk', 'Luxury explainer', 4, 0, 4],
      ['animation', 'Animation', 0, 7, 4],
      ['product', 'Product spot', 1, 6, 3],
      ['drama', 'Short drama', 1, 8, 4],
      ['vlog', 'English vlog', 5, 0, 5],
      ['montage', 'Montage', 6, 0, 6],
    ];
    for (const [id, title, inputs, generators, shots] of cases) {
      const starter = panel.locator('[data-workflow-starter="' + id + '"]');
      if (!(await starter.locator('summary').isVisible())) await panel.locator('summary').filter({ hasText: 'Reuse a template' }).click();
      await starter.locator('summary').click();
      assert.ok(!(await board()).nodes.some(n => n.group === title), 'preview leaves the board unchanged');
      await starter.getByRole('button', { name: 'Add to board' }).click();
      await panel.getByLabel('Workflow group').locator('option').filter({ hasText: title }).waitFor({ state: 'attached' });
      await page.locator('[data-editor-canvas][data-canvas-dirty="0"]').waitFor();
      const doc = await board();
      const frame = doc.nodes.find(n => n.group === title);
      assert.ok(frame, title + ' was not saved');
      const steps = doc.nodes.filter(n => n.parent === frame.id);
      assert.equal(steps.filter(n => n.make).length, generators, title);
      assert.equal(steps.filter(n => n.title?.startsWith('◇ Input ')).length, inputs, title);
      assert.equal(doc.edges.filter(e => e.to === steps.find(n => n.cut)?.id).length, shots, title);
      assert.ok(steps.every(n => !n.path && !n.versions), 'no generated or imported files');
    }
    assert.equal((await board()).nodes.filter(n => n.group).length, 6);
    assert.deepEqual(runs, []);
  });
});
