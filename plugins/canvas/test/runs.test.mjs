import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

/* board.ts and canvas-api.ts in Node: React and Editor's browser pieces are stubbed, the rest is the real source */
const boardUrl = new URL('../src/components/board.ts', import.meta.url).href;
const apiUrl = new URL('../src/lib/canvas-api.ts', import.meta.url).href;
const fixtures = {
  react: 'export default { createContext: () => ({}) }',
  'bobbyfilm/editor': 'export const keyOf = null, makerName = null, madeWithOf = null, modelsOf = null, resolvePick = null, wayOf = null;'
    + 'export const makeMedia = (...args) => globalThis.fakeMake(...args);'
    + 'export const pluginApi = () => ({ get: (p) => globalThis.send("GET", p), put: (p, d) => globalThis.send("PUT", p, d), post: (p, d) => globalThis.send("POST", p, d), patch: (p, d) => globalThis.send("PATCH", p, d), delete: (p) => globalThis.send("DELETE", p) });',
  '../lib/canvas-media-recovery': 'export const pendingCanvasMedia = (...args) => globalThis.fakePending(...args);',
};
const hooks = registerHooks({
  resolve(s, c, next) {
    if (c.parentURL === boardUrl || c.parentURL === apiUrl) {
      if (s in fixtures) return { url: 'data:text/javascript,' + encodeURIComponent(fixtures[s]), shortCircuit: true };
      if (s.startsWith('../lib/')) return { url: new URL(s + '.ts', c.parentURL).href, shortCircuit: true };
    }
    return next(s);
  },
});
const { startRun, leaveRun, cancelRun, runs, runErrors, runKey, shownBoards } = await import(boardUrl);
const { canvasApi } = await import(apiUrl);
const { canvasRoute, readCanvas, writeCanvas } = await import('../boards.mjs');
const { withVersion } = await import('../src/lib/canvas.ts');
hooks.deregister();

const tick = () => new Promise((r) => setImmediate(r));
const original = () => ({ nodes: [{ id: 'a', x: 0, y: 0, make: 'image', prompt: 'blue bag', inst: 'i1' }], edges: [] });
const nodeOf = (doc) => doc.nodes.find((n) => n.id === 'a');

/** a project folder, the real routes behind canvasApi, and makeMedia held until the test lets it answer */
async function project() {
  const root = mkdtempSync(join(tmpdir(), 'bf-runs-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  await writeCanvas(root, original());
  const waiting = [];
  globalThis.fakeMake = (_folder, _verb, _args, _opts, signal) => new Promise((resolve, reject) => {
    const one = { resolve: (path) => resolve(JSON.stringify({ src: path })), reject };
    waiting.push(one);
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  globalThis.send = async (method, p, doc) => {
    const uri = new URL(p, 'https://localhost');
    const parts = uri.pathname.split('/').filter(Boolean);
    const rest = parts[3] ? 'canvas/' + parts[3] : 'canvases';
    const req = Object.assign(Readable.from(doc ? [Buffer.from(JSON.stringify(doc))] : []), { method });
    const res = { writeHead(n) { this.code = n; }, end(b) { this.body = b; } };
    await canvasRoute(req, res, root, rest, uri);
    return JSON.parse(res.body);
  };
  const copy = await canvasApi.newCanvasBoard('p', { name: 'copy', from: 'main' });
  /* what the page shows: the cards on the shown board, by the same checks as CanvasView's registration */
  const cards = new Map([[ 'main', [structuredClone(nodeOf(original()))] ], [ 'copy', [structuredClone(nodeOf(original()))] ]]);
  let shown = 'main';
  const ask = (d) => JSON.stringify({ make: d.make ?? '', ...(typeof d.prompt === 'string' ? { prompt: d.prompt } : {}), ...(d.via ? { via: d.via } : {}), ...(d.model ? { model: d.model } : {}), ...(d.preset ? { preset: d.preset } : {}), ...(d.opts && Object.keys(d.opts).length ? { opts: Object.keys(d.opts).sort().map((k) => [k, d.opts[k]]) } : {}) });
  const register = () => shownBoards.set('p', {
    get board() { return shown; },
    take: (id, made, guard) => {
      const card = cards.get(shown).find((n) => n.id === id);
      if (!card || card.make !== guard.kind) return false;
      if (guard.inst !== undefined && card.inst !== guard.inst) return false;
      if (guard.ask) { const want = JSON.parse(guard.ask); const have = JSON.parse(ask(card)); if (Object.keys(want).some((k) => JSON.stringify(want[k]) !== JSON.stringify(have[k]))) return false; }
      Object.assign(card, withVersion(card, made));
      return true;
    },
    kindOf: (id) => cards.get(shown).find((n) => n.id === id)?.make,
    instOf: (id) => cards.get(shown).find((n) => n.id === id)?.inst,
    askOf: (id) => { const card = cards.get(shown).find((n) => n.id === id); return card ? ask(card) : undefined; },
  });
  register();
  return { root, copy: copy.id, waiting, cards, show: (b) => { shown = b; }, off: () => shownBoards.delete('p') };
}
const say = { nothing: 'nothing came back', balance: 'top up' };

test('a run rechecks its originating visit after the saved card and recovery lookups, before sending', async () => {
  const p = await project();
  try {
    let allowed = true;
    const permit = { canSubmit: () => allowed, accepts: () => true };
    const card = p.cards.get('main')[0];
    delete card.prompt; // forces the saved-card read
    const pending = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key', say, 'main', undefined, permit);
    allowed = false;
    assert.equal((await pending).reason, 'changed');
    card.prompt = 'blue bag';
    for (const resumed of [true, false]) {
      let cleared = false;
      allowed = true;
      globalThis.fakePending = async () => {
        allowed = false;
        return { resumed, finish() { cleared = true; } };
      };
      const result = await startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key', say, 'main', { scope: 'mock' }, permit);
      assert.equal(result.reason, 'changed');
      assert.equal(cleared, !resumed, 'a marker for an earlier request must survive');
    }
    assert.equal(p.waiting.length, 0);
    assert.equal(runs.has(runKey('p', 'main', 'a')), false);
  } finally { delete globalThis.fakePending; p.off(); }
});

test('a result cannot overwrite a closed board whose upstream input was replaced', async () => {
  const p = await project();
  try {
    const permit = { canSubmit: () => true, accepts: doc => doc.edges.length === 0 };
    const pending = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key', say, 'main', undefined, permit);
    await tick();
    p.show(p.copy);
    const changed = original();
    changed.nodes.push({ id: 'words', x: 0, y: 400, text: 'different input' });
    changed.edges.push({ id: 'wire', from: 'words', to: 'a' });
    await writeCanvas(p.root, changed);
    p.waiting[0].resolve('assets/previous.png');
    assert.deepEqual(await pending, { made: true, placed: false, reason: 'changed' });
    assert.equal(nodeOf(await readCanvas(p.root, 'main')).path, undefined);
  } finally { p.off(); }
});

test('the same card id on two boards makes at once, and stopping on one board leaves the other waiting', async () => {
  const p = await project();
  try {
    const mainRun = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-main', say, 'main');
    await tick();
    assert.equal(runs.has(runKey('p', 'main', 'a')), true);
    const copyRun = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-copy', say, p.copy);
    await tick();
    assert.equal(runs.has(runKey('p', p.copy, 'a')), true);
    assert.notEqual(runs.get(runKey('p', 'main', 'a')).task, runs.get(runKey('p', p.copy, 'a')).task);
    /* a second run of the same card on the same board is refused */
    const twice = await startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-again', say, 'main');
    assert.deepEqual(twice, { made: false, placed: false, reason: 'busy' });
    /* stopping on the copy stops the copy's task only (it is the board shown now) */
    p.show(p.copy);
    leaveRun('p', 'a');
    assert.equal(runs.has(runKey('p', p.copy, 'a')), false);
    assert.equal(runs.has(runKey('p', 'main', 'a')), true);
    p.waiting[1].resolve('assets/copy.png');
    assert.deepEqual(await copyRun, { made: true, placed: false, reason: 'stopped' });
    assert.equal(nodeOf(await readCanvas(p.root, p.copy)).path, undefined);
    p.waiting[0].resolve('assets/main.png');
    assert.deepEqual(await mainRun, { made: true, placed: true });
    assert.equal(nodeOf(await readCanvas(p.root, 'main')).path, 'assets/main.png');
    assert.equal(nodeOf(await readCanvas(p.root, p.copy)).path, undefined);
    assert.equal(p.cards.get('copy').find((n) => n.id === 'a').path, undefined);
  } finally { p.off(); }
});

test('a board not shown takes the file over its revision, onto the card that asked only', async () => {
  const p = await project();
  try {
    const run = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-main', say, 'main');
    await tick();
    p.show(p.copy);
    p.waiting[0].resolve('assets/old.png');
    assert.deepEqual(await run, { made: true, placed: true });
    assert.equal(nodeOf(await readCanvas(p.root, 'main')).path, 'assets/old.png');
    assert.equal(nodeOf(await readCanvas(p.root, p.copy)).path, undefined);
    assert.equal(p.cards.get('main').find((n) => n.id === 'a').path, undefined);
  } finally { p.off(); }
});

test('a card gone, put back as another instance, changed in kind or asking something else does not take the old result', async () => {
  for (const [label, changed] of [
    ['recreated with the same id and kind', { id: 'a', x: 440, y: 180, make: 'image', prompt: 'blue bag', inst: 'i2' }],
    ['another kind', { id: 'a', x: 0, y: 0, make: 'video', prompt: 'blue bag', inst: 'i1' }],
    ['asking something else', { id: 'a', x: 0, y: 0, make: 'image', prompt: 'red wallet', inst: 'i1' }],
    ['moved only: the same card', null],
  ]) {
    const p = await project();
    try {
      const run = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-main', say, 'main');
      await tick();
      p.show(p.copy);
      const next = changed ?? { ...nodeOf(original()), x: 340 };
      await writeCanvas(p.root, { nodes: [next], edges: [] });
      p.waiting[0].resolve('assets/old.png');
      const outcome = await run;
      const saved = nodeOf(await readCanvas(p.root, 'main'));
      if (changed) {
        assert.deepEqual(outcome, { made: true, placed: false, reason: 'changed' }, label);
        assert.equal(saved.path, undefined, label);
        assert.equal(saved.versions, undefined, label);
      } else {
        assert.deepEqual(outcome, { made: true, placed: true }, label);
        assert.equal(saved.path, 'assets/old.png', label);
        assert.equal(saved.x, 340, label);
      }
    } finally { p.off(); }
  }
});

test('the board on show takes a result only onto the card that asked, and cancel asks the service to stop', async () => {
  const p = await project();
  try {
    const run = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-main', say, 'main');
    await tick();
    /* the card on the shown board turned into a clip while it was being made */
    p.cards.get('main')[0].make = 'video';
    p.waiting[0].resolve('assets/old.png');
    assert.deepEqual(await run, { made: true, placed: false, reason: 'changed' });
    assert.equal(nodeOf(await readCanvas(p.root, 'main')).path, undefined);
    assert.equal(p.cards.get('main')[0].path, undefined);

    const cancelled = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-two', say, 'main');
    await tick();
    const task = runs.get(runKey('p', 'main', 'a')).task;
    cancelRun('p', 'main', 'a', 'not-this-task');
    assert.equal(runs.has(runKey('p', 'main', 'a')), true);
    cancelRun('p', 'main', 'a', task);
    assert.equal(runs.has(runKey('p', 'main', 'a')), false);
    assert.deepEqual(await cancelled, { made: false, placed: false, reason: 'cancelled' });
    assert.equal(runErrors.get(runKey('p', 'main', 'a')), undefined);
  } finally { p.off(); }
});

test('a card known only by its kind is read as it is kept: the same card takes the file, a card put back with another ask does not', async () => {
  for (const [label, next, want] of [
    ['the same card moved', { id: 'a', x: 340, y: 0, make: 'image', prompt: 'blue bag', inst: 'i1' }, { made: true, placed: true }],
    ['put back asking something else', { id: 'a', x: 440, y: 180, make: 'image', prompt: 'replacement card', inst: 'i1' }, { made: true, placed: false, reason: 'changed' }],
    ['removed', null, { made: true, placed: false, reason: 'gone' }],
  ]) {
    const p = await project();
    try {
      /* the page knows the card by its kind alone (no prompt, no instance): as an older page or a fixture gives it */
      let shown = 'main';
      shownBoards.set('p', {
        get board() { return shown; },
        take: () => false,
        kindOf: () => 'image',
        askOf: () => JSON.stringify({ make: 'image' }),
      });
      const run = startRun('p', p.root, 'a', { verb: 'image', args: {} }, {}, 'key-main', say, 'main');
      await tick();
      shown = p.copy;
      await writeCanvas(p.root, { nodes: next ? [next] : [], edges: [] });
      p.waiting[0].resolve('assets/old.png');
      const outcome = await run;
      assert.deepEqual(outcome, want, label);
      const saved = nodeOf(await readCanvas(p.root, 'main'));
      if (want.placed) assert.equal(saved.path, 'assets/old.png', label);
      else assert.equal(saved?.path, undefined, label);
    } finally { p.off(); }
  }
});
