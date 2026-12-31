import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { CANVAS_FILE, CanvasOpError, agentCanvasRoute, applyCanvasOps, canvasRoute, parseCanvas, readCanvas, revOf, writeCanvas } from '../boards.mjs';

test('a canvas keeps notes and project files as nodes, and edges between nodes it has', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'a', x: 10.4, y: -20.6, w: 300, text: 'Opening: the city wakes' },
      { id: 'b', x: 400, y: 0, w: 5, path: 'assets/dawn.mp4' },
      { id: 'a', x: 0, y: 0, text: 'same id again' },
      { id: 'c', x: 0, y: 0, path: '../outside.png' },
      { id: 'd', x: 0, y: 0, path: '.bobbyfilm/canvas.json' },
      { id: 'e', x: Infinity, y: 0, text: 'nowhere' },
      { id: 'f', x: 0, y: 0 },
      null,
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'e2', from: 'a', to: 'b' },
      { id: 'e3', from: 'b', to: 'b' },
      { id: 'e4', from: 'a', to: 'c' },
    ],
  }), {
    nodes: [
      { id: 'a', x: 10, y: -21, w: 300, text: 'Opening: the city wakes' },
      { id: 'b', x: 400, y: 0, w: 40, path: 'assets/dawn.mp4' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  });
  assert.deepEqual(parseCanvas([]), { nodes: [], edges: [] });
});

test('a note keeps its color, and none for gray or one it does not know', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'a', x: 0, y: 0, text: 'tinted', color: 'blue' },
      { id: 'b', x: 0, y: 0, text: 'plain', color: 'gray' },
      { id: 'c', x: 0, y: 0, text: 'odd', color: 'teal' },
    ],
    edges: [],
  }).nodes, [
    { id: 'a', x: 0, y: 0, text: 'tinted', color: 'blue' },
    { id: 'b', x: 0, y: 0, text: 'plain' },
    { id: 'c', x: 0, y: 0, text: 'odd' },
  ]);
});

test('a group has a name and a color of the board\'s; a node is in a group only when that group is there', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'g', x: 0, y: 0, w: 600, h: 400, group: ' Opening ', color: 'blue' },
      { id: 'h', x: 0, y: 500, group: 'Ending', color: 'mauve', parent: 'g' },
      { id: 'a', x: 20, y: 40, text: 'in it', parent: 'g' },
      { id: 'b', x: 20, y: 40, path: 'assets/a.mp4', parent: 'gone' },
      { id: 'c', x: 20, y: 40, text: 'in a note', parent: 'a' },
    ],
    edges: [],
  }).nodes, [
    { id: 'g', x: 0, y: 0, w: 600, h: 400, group: 'Opening', color: 'blue' },
    { id: 'h', x: 0, y: 500, group: 'Ending', color: 'gray' },
    { id: 'a', x: 20, y: 40, parent: 'g', text: 'in it' },
    { id: 'b', x: 20, y: 40, path: 'assets/a.mp4' },
    { id: 'c', x: 20, y: 40, text: 'in a note' },
  ]);
});

test('a project keeps its canvas in .bobbyfilm/canvas.json, outside bobbyfilm.html', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-canvas-'));
  try {
    assert.deepEqual(await readCanvas(root), { nodes: [], edges: [] }, 'none yet');
    const kept = await writeCanvas(root, { nodes: [{ id: 'n', x: 1, y: 2, text: 'hi' }], edges: [] });
    assert.deepEqual(kept, { nodes: [{ id: 'n', x: 1, y: 2, text: 'hi' }], edges: [] });
    assert.deepEqual(JSON.parse(readFileSync(join(root, CANVAS_FILE), 'utf8')), kept);
    assert.deepEqual(await readCanvas(root), kept);
    await assert.rejects(writeCanvas(root, 'nope'), /canvas: \{ nodes/);
    /* a file written wrong reads as an empty board */
    mkdirSync(join(root, '.bobbyfilm'), { recursive: true });
    writeFileSync(join(root, CANVAS_FILE), '{ not json');
    assert.deepEqual(await readCanvas(root), { nodes: [], edges: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a making node keeps what it made in the project, the one shown among them; an edge its place', () => {
  const kept = parseCanvas({
    nodes: [
      { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', model: 'seedance', opts: { sec: 6, frames: true, x: 1 },
        versions: ['assets/video/a.mp4', '../out.mp4', 'assets/video/b.mp4'], path: 'assets/video/a.mp4', by: { agent: 'codex' } },
      { id: 'n', x: 0, y: 0, text: 'cold' },
      { id: 'q', x: 0, y: 0, make: 'hologram', path: 'assets/a.png' },
    ],
    edges: [{ id: 'e', from: 'n', to: 'm', order: 2 }, { id: 'f', from: 'q', to: 'm', order: -1 }],
  });
  assert.deepEqual(kept.nodes[0], { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', model: 'seedance', opts: { sec: 6, frames: true },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4'], path: 'assets/video/a.mp4', by: { agent: 'codex' } });
  assert.deepEqual(kept.nodes[2], { id: 'q', x: 0, y: 0, path: 'assets/a.png' }, 'not a kind it can make: a file');
  assert.deepEqual(kept.edges, [{ id: 'e', from: 'n', to: 'm', order: 2 }, { id: 'f', from: 'q', to: 'm' }]);
});

test("an agent's steps: added where they go, wired in order, kept as its", async () => {
  const exists = async (/** @type {string} */ path) => ['assets/a.png', 'assets/image/b.png'].includes(path);
  const { canvas, added } = await applyCanvasOps({ nodes: [{ id: 'n0', x: 0, y: 0, w: 240, h: 140, text: 'there' }], edges: [] }, [
    { op: 'add', kind: 'note', id: 'mood', text: 'cold blue dawn' },
    { op: 'add', kind: 'file', id: 'ref', path: 'assets/a.png', x: 400, y: 220 },
    { op: 'add', kind: 'video', id: 'shot', prompt: 'a slow push in', inputs: ['ref', 'mood'], opts: { sec: 6 } },
    { op: 'version', id: 'shot', path: 'assets/image/b.png' },
    { op: 'add', kind: 'group', id: 'g', name: 'Opening', color: 'blue', around: ['mood', 'ref'] },
    { op: 'set', id: 'mood', text: 'warm dusk' },
  ], { by: { agent: 'codex', session: 's1' }, exists });
  assert.deepEqual(added, ['mood', 'ref', 'shot', 'g']);
  const by = (/** @type {string} */ id) => /** @type {any} */ (canvas.nodes.find((n) => n.id === id));
  assert.deepEqual({ x: by('mood').x + by('g').x, y: by('mood').y + by('g').y }, { x: 0, y: 220 }, 'below what was there, where it stays in its group');
  assert.equal(by('mood').text, 'warm dusk');
  assert.equal(by('mood').parent, 'g');
  assert.deepEqual(by('mood').by, { agent: 'codex', session: 's1' });
  assert.equal(by('n0').by, undefined, 'what was there is as it was');
  assert.equal(by('shot').x, 400 + 622 + 80, 'right of its inputs: a picture is 622 wide (350 high, 16:9) until resized');
  assert.deepEqual(by('shot').versions, ['assets/image/b.png']);
  assert.deepEqual(canvas.edges.map((e) => [e.from, e.to, e.order]), [['ref', 'shot', 0], ['mood', 'shot', 1]]);
});

test("an agent's steps are all taken or none, and a wrong one says which and why", async () => {
  const exists = async () => false;
  const board = { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] };
  const wrong = async (/** @type {unknown[]} */ ops, /** @type {RegExp} */ said) =>
    assert.rejects(applyCanvasOps(board, ops, { exists }), (e) => e instanceof CanvasOpError && said.test(e.message));
  await wrong([{ op: 'add', kind: 'note', id: 'b' }, { op: 'wire', from: 'b', to: 'zzz' }], /step 2: there is no node "zzz"/);
  await wrong([{ op: 'add', kind: 'file', path: 'assets/none.png' }], /step 1: assets\/none.png is not in the project/);
  await wrong([{ op: 'add', kind: 'hologram' }], /kind is one of/);
  await wrong([{ op: 'set', id: 'a', prompt: 'x' }], /a note node has no prompt/);
  await wrong([{ op: 'version', id: 'a', path: 'assets/x.png' }], /does not make anything/);
  await wrong([{ op: 'add', kind: 'note', id: 'a' }], /there is a node a on the board already/);
  assert.deepEqual(board, { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] }, 'nothing was changed');
});

test('a cut keeps only that it is one, with its place', () => {
  assert.deepEqual(parseCanvas({ nodes: [{ id: 'c', x: 1, y: 2, w: 320, cut: true, text: 'ignored' }], edges: [] }).nodes, [{ id: 'c', x: 1, y: 2, w: 320, cut: true }]);
});

test('a project has as many canvases as are made: named, copied, renamed, the first one stays first, deleted into the trash', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-boards-'));
  const trash = mkdtempSync(join(tmpdir(), 'bf-trash-'));
  const before = process.env.BOBBYFILM_TRASH_DIR;
  process.env.BOBBYFILM_TRASH_DIR = trash;
  const call = async (method, rest, body, show = false) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    const was = await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, rest, show ? new URL(`http://local/${rest}?show=1`) : undefined);
    return was ? JSON.parse(res.body) : null;
  };
  try {
    writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
    await writeCanvas(root, { nodes: [{ id: 'n', x: 0, y: 0, text: 'first' }], edges: [] });
    const main = await call('GET', 'canvas/main');
    assert.deepEqual(await call('GET', 'canvases'), { boards: [{ id: 'main', nodes: 1, rev: main.rev }] });
    const copy = await call('POST', 'canvases', { name: 'Shots', from: 'main' });
    assert.equal(copy.name, 'Shots');
    const empty = await call('POST', 'canvases', {});
    assert.deepEqual((await call('GET', 'canvases')).boards, [{ id: 'main', nodes: 1, rev: main.rev }, { id: copy.id, name: 'Shots', nodes: 1, rev: copy.rev }, { id: empty.id, nodes: 0, rev: empty.rev }]);
    /* written without a name, a board keeps its name; every read carries the board's rev */
    const snapshot = await call('GET', `canvas/${copy.id}`);
    await call('PUT', `canvas/${copy.id}`, { nodes: [], edges: [], base: snapshot.rev });
    const readBack = await call('GET', `canvas/${copy.id}`, undefined, true);
    assert.equal(typeof readBack.rev, 'string');
    assert.deepEqual({ ...readBack, rev: undefined }, { nodes: [], edges: [], name: 'Shots', rev: undefined });
    const rename = (name, base) => call('PATCH', `canvases/${copy.id}`, { name, base });
    const stale = (e) => e.status === 409;
    await assert.rejects(rename('blind'), stale);
    const renamed = await rename('Storyboard', readBack.rev);
    assert.equal(renamed.id, copy.id);
    assert.equal(renamed.name, 'Storyboard');
    assert.notEqual(renamed.rev, readBack.rev);
    await assert.rejects(rename('old', readBack.rev), stale);
    await assert.rejects(call('DELETE', `canvases/${copy.id}`, { base: readBack.rev }), stale);
    await assert.rejects(call('DELETE', 'canvases/main'), stale);
    assert.equal((await call('GET', `canvas/${copy.id}`)).rev, renamed.rev);
    await assert.rejects(call('GET', 'canvas/nope'), (e) => e.status === 404);
    /* an agent's steps go to the board shown */
    let changed = '';
    const ask = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ops: [{ op: 'add', kind: 'note', text: 'from the agent' }] }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (ask), /** @type {any} */ (res), (r) => { changed = r; });
    assert.equal(changed, root);
    assert.deepEqual((await readCanvas(root, copy.id)).nodes.map((n) => n.text), ['from the agent']);
    assert.equal((await readCanvas(root)).nodes.length, 1);
    /* the first deleted: the next is made the first; the last one stays */
    const after = await call('DELETE', 'canvases/main', { base: main.rev });
    const promoted = await call('GET', 'canvas/main');
    assert.deepEqual(after.boards, [{ id: 'main', name: 'Storyboard', nodes: 1, rev: promoted.rev }, { id: empty.id, nodes: 0, rev: empty.rev }]);
    assert.equal(readFileSync(join(trash, 'canvas.json'), 'utf8').includes('first'), true);
    await assert.rejects(call('DELETE', 'canvases/main', { base: main.rev }), stale);
    await call('DELETE', `canvases/${empty.id}`, { base: empty.rev });
    await assert.rejects(call('DELETE', 'canvases/main', { base: promoted.rev }), stale);
  } finally {
    if (before === undefined) delete process.env.BOBBYFILM_TRASH_DIR; else process.env.BOBBYFILM_TRASH_DIR = before;
    rmSync(root, { recursive: true, force: true });
    rmSync(trash, { recursive: true, force: true });
  }
});

test('a picture node keeps its GIF, its SVG and what of its picture it redraws', () => {
  const [n] = parseCanvas({ nodes: [{ id: 'p', x: 0, y: 0, make: 'image', opts: { format: 'gif', gifFrames: 6, frameMs: 120, mask: 'assets/mask.png', markup: '../out.png' } }], edges: [] }).nodes;
  assert.deepEqual(/** @type {any} */ (n).opts, { format: 'gif', gifFrames: 6, frameMs: 120, mask: 'assets/mask.png' });
  const [odd] = parseCanvas({ nodes: [{ id: 'q', x: 0, y: 0, make: 'image', opts: { format: 'jpg', gifFrames: 40, frameMs: 5 } }], edges: [] }).nodes;
  assert.equal(/** @type {any} */ (odd).opts, undefined, 'what the format does not take is left out');
});

test("an agent's nodes laid on each other are moved apart, and a group grows round what is in it", async () => {
  const exists = async () => true;
  const { canvas } = await applyCanvasOps({ nodes: [], edges: [] }, [
    { op: 'add', kind: 'group', id: 'g', name: 'Shots', x: 0, y: 0, w: 400, h: 300 },
    { op: 'add', kind: 'note', id: 'n', text: 'brief', group: 'g', x: 32, y: 52 },
    { op: 'add', kind: 'image', id: 'a', prompt: 'one', group: 'g', x: 600, y: 52 },
    { op: 'add', kind: 'image', id: 'b', prompt: 'two', group: 'g', x: 700, y: 52 },
  ], { by: { agent: 'claude' }, exists });
  const at = (id) => /** @type {any} */ (canvas.nodes.find((n) => n.id === id));
  assert.ok(at('b').x >= at('a').x + 622, 'the second picture is clear of the first (622 wide)');
  const g = at('g');
  for (const id of ['n', 'a', 'b']) assert.ok(at(id).x + (at(id).w ?? 622) <= g.w && at(id).y + (at(id).h ?? 350) <= g.h, `${id} is inside its group`);
});

test("a board has a rev: the same while it holds the same, new after a change; an agent's steps on a stale rev are not laid over the person's change", async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-rev-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  const askAgent = async (body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ...body }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), () => {});
    return JSON.parse(res.body);
  };
  try {
    await writeCanvas(root, { nodes: [{ id: 'a', x: 0, y: 0, text: 'mine' }], edges: [] });
    const read = await askAgent({});
    assert.equal(read.ok, true);
    assert.equal(read.rev, revOf(await readCanvas(root)));
    assert.equal(revOf({ nodes: [], edges: [] }), revOf({ nodes: [], edges: [] }), 'the same board hashes the same');
    assert.equal((await askAgent({})).rev, read.rev, 'nothing changed, the same rev');
    /* the person moves their note: the rev changes */
    await writeCanvas(root, { nodes: [{ id: 'a', x: 400, y: 0, text: 'mine' }], edges: [] });
    const moved = (await askAgent({})).rev;
    assert.notEqual(moved, read.rev);
    /* steps thought out on the old rev are refused, nothing written, the board and rev as they are now come back */
    const stale = await askAgent({ base: read.rev, ops: [{ op: 'add', kind: 'note', id: 'n', text: 'agent' }] });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 3);
    assert.equal(stale.rev, moved);
    assert.equal(stale.canvas.nodes[0].x, 400);
    const untouched = await readCanvas(root);
    assert.equal(untouched.nodes.length, 1, 'nothing was written');
    assert.equal(untouched.nodes[0].x, 400, "the person's move stays");
    /* on the rev as it is now, the steps are taken, and the rev moves on */
    const done = await askAgent({ base: moved, ops: [{ op: 'add', kind: 'note', id: 'n', text: 'agent' }] });
    assert.equal(done.ok, true);
    assert.deepEqual(done.added, ['n']);
    assert.equal(done.rev, revOf(await readCanvas(root)));
    assert.notEqual(done.rev, moved);
    assert.equal((await readCanvas(root)).nodes[0].x, 400);
    assert.equal((await readCanvas(root)).nodes.length, 2);
    /* an independent addition does not touch existing nodes */
    const plain = await askAgent({ ops: [{ op: 'add', kind: 'note', id: 'p', text: 'plain' }] });
    assert.equal(plain.ok, true);
    assert.equal((await readCanvas(root)).nodes.length, 3);
    /* a base that is not text is a wrong command, not a conflict */
    const bad = await askAgent({ base: 7, ops: [{ op: 'add', kind: 'note', text: 'x' }] });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/** A request through the routes as the page and the command make them. */
function caller(root) {
  const call = async (method, rest, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    const done = rest === 'agent' ? await agentCanvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), () => {}) : await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, rest);
    return done === false ? null : JSON.parse(res.body);
  };
  return {
    ui: (method, board, body) => call(method, `canvas/${board}`, body),
    agent: (extra = {}) => call('POST', 'agent', { folder: root, ...extra }),
    copy: (body) => call('POST', 'canvases', body),
    manage: (method, id, body) => call(method, `canvases/${id}`, body),
  };
}

test('a rename, an edit and deletion competing over the same revision cannot both land', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-race-manage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const c = caller(root);
  const main = await c.ui('PUT', 'main', { nodes: [{ id: 'n', x: 1, y: 2, text: 'first' }], edges: [] });
  const both = await Promise.allSettled([
    c.manage('PATCH', 'main', { base: main.rev, name: 'manual' }),
    c.ui('PUT', 'main', { nodes: [], edges: [], base: main.rev }),
  ]);
  const accepted = both.filter((r) => r.status === 'fulfilled' && !r.value.stale);
  assert.equal(accepted.length, 1);
  assert.equal((await c.ui('GET', 'main')).rev, accepted[0].value.rev);
});

test("a window's write over an older rev is refused, the board as it is now comes back with what an agent added, and merging keeps both changes", async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-stale-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  try {
    await writeCanvas(root, { nodes: [{ id: 'first', x: 0, y: 0, text: 'note' }], edges: [] });
    const c = caller(root);
    /* the window reads the board */
    const read = await c.ui('GET', 'main');
    /* the person moves the note: written over the rev read */
    const moved = await c.ui('PUT', 'main', { nodes: [{ ...read.nodes[0], x: 100 }], edges: [], base: read.rev });
    assert.equal(moved.stale, undefined);
    assert.equal(moved.nodes[0].x, 100);
    assert.notEqual(moved.rev, read.rev);
    /* an agent adds a note, over the rev it read after the move */
    const added = await c.agent({ base: moved.rev, ops: [{ op: 'add', kind: 'note', id: 'current', text: 'from the agent' }] });
    assert.equal(added.ok, true);
    assert.deepEqual(added.canvas.nodes.map((n) => n.id), ['first', 'current']);
    /* the window, still on its old snapshot and old rev, writes a further move: refused, nothing lost */
    const stale = await c.ui('PUT', 'main', { nodes: [{ ...read.nodes[0], x: 150 }], edges: [], base: moved.rev });
    assert.equal(stale.stale, true);
    assert.equal(stale.rev, added.rev, 'the rev as it is now');
    assert.deepEqual(stale.canvas.nodes.map((n) => n.id), ['first', 'current'], 'what the agent added comes back to merge with');
    const kept = await readCanvas(root);
    assert.deepEqual(kept.nodes.map((n) => n.id), ['first', 'current'], 'the stale write wrote nothing');
    assert.equal(kept.nodes[0].x, 100);
    /* written over the rev as it is now, the board as it came back lands (what the page merges first, see
       src/lib/canvas.test.ts mergeCanvasDocs: the window's move on top, the agent's note kept) */
    const saved = await c.ui('PUT', 'main', { nodes: [{ ...stale.canvas.nodes[0], x: 150 }, stale.canvas.nodes[1]], edges: [], base: stale.rev });
    assert.equal(saved.stale, undefined);
    assert.deepEqual(saved.nodes.map((n) => n.id), ['first', 'current']);
    assert.equal(saved.nodes[0].x, 150);
    /* a base that is not text is a wrong request */
    await assert.rejects(c.ui('PUT', 'main', { nodes: [], edges: [], base: 5 }), (e) => e.status === 400);
    /* A snapshot with no ancestor cannot be merged safely. */
    await assert.rejects(c.ui('PUT', 'main', { nodes: [{ id: 'p', x: 0, y: 0, text: 'plain' }], edges: [] }), (e) => e.status === 409);
    assert.deepEqual(await c.ui('GET', 'main'), saved);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an unversioned PUT can initialize a board once, never replace an existing board or revive an emptied one', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-board-init-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const c = caller(root);
  const put = (nodes, base) => c.ui('PUT', 'main', { nodes, edges: [], base });
  const first = [{ id: 'a', x: 443, y: 0, text: 'human' }];
  const stored = await put(first);
  assert.deepEqual(stored.nodes, first);
  await assert.rejects(put([]), (e) => e.status === 409);
  assert.deepEqual(await c.ui('GET', 'main'), stored);
  const empty = await put([], stored.rev);
  await assert.rejects(put(first), (e) => e.status === 409);
  assert.deepEqual(await c.ui('GET', 'main'), empty);
});

test('without base no agent step may change existing nodes, their grouping or their wires', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-board-agent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  const c = caller(root);
  const initial = await c.ui('PUT', 'main', {
    nodes: [{ id: 'a', x: 443, y: 0, text: 'human' }, { id: 'b', x: 0, y: 0, make: 'image', prompt: 'photo' }],
    edges: [{ id: 'e', from: 'a', to: 'b' }],
  });
  const before = readFileSync(join(root, CANVAS_FILE));
  for (const ops of [
    [{ op: 'set', id: 'a', text: 'old', x: 21 }],
    [{ op: 'remove', id: 'a' }],
    [{ op: 'add', kind: 'note', text: 'new' }, { op: 'remove', id: 'b' }],
    [{ op: 'unwire', from: 'a', to: 'b' }],
    [{ op: 'wire', from: 'b', to: 'a' }],
    [{ op: 'add', kind: 'group', around: ['a'] }],
    [{ op: 'version', id: 'b', path: 'assets/a.png' }],
    [{ op: 'add', kind: 'note', id: 'a', text: 'other' }],
  ]) {
    const result = await c.agent({ ops });
    assert.equal(result.code, 3, JSON.stringify(ops));
    assert.equal(result.conflict, true);
    assert.equal(result.rev, initial.rev);
    assert.deepEqual(readFileSync(join(root, CANVAS_FILE)), before);
  }
  const saved = await c.agent({ base: initial.rev, ops: [{ op: 'set', id: 'a', text: 'new' }] });
  assert.equal(saved.ok, true);
  assert.equal(saved.canvas.nodes[0].text, 'new');
});

test('an independent addition keeps the exact geometry of existing groups', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-board-add-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  const c = caller(root);
  const initial = await c.ui('PUT', 'main', {
    nodes: [{ id: 'group', group: 'manual', x: 100, y: 99, w: 100, h: 100 },
      { id: 'child', parent: 'group', x: 2, y: 3, text: 'human' }],
    edges: [],
  });
  const { ok, canvas } = await c.agent({ ops: [{ op: 'add', kind: 'note', text: 'new' }] });
  assert.equal(ok, true);
  assert.deepEqual(canvas.nodes.slice(0, 2), initial.nodes);
  assert.equal(canvas.nodes.length, 3);
});

test('a damaged file is not an empty board and cannot be replaced by an initial PUT or an agent append', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bf-damaged-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  mkdirSync(join(root, '.bobbyfilm'));
  const c = caller(root);
  for (const broken of ['{', '{}']) {
    writeFileSync(join(root, CANVAS_FILE), broken);
    await assert.rejects(c.ui('PUT', 'main', { nodes: [], edges: [] }), (e) => e.status === 409);
    await assert.rejects(c.agent({ ops: [{ op: 'add', kind: 'note', text: 'next' }] }), (e) => e.status === 409);
    assert.equal(readFileSync(join(root, CANVAS_FILE), 'utf8'), broken);
  }
});

test('two writes over the same rev at once: one lands, the other is told it is stale and nothing of either is lost', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-race-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  try {
    await writeCanvas(root, { nodes: [{ id: 'first', x: 0, y: 0, text: 'note' }], edges: [] });
    const c = caller(root);
    const read = await c.ui('GET', 'main');
    const [a, b] = await Promise.all([
      c.ui('PUT', 'main', { nodes: [{ id: 'first', x: 0, y: 0, text: 'note' }, { id: 'from-a', x: 300, y: 0, text: 'a' }], edges: [], base: read.rev }),
      c.ui('PUT', 'main', { nodes: [{ id: 'first', x: 0, y: 0, text: 'note' }, { id: 'from-b', x: 300, y: 0, text: 'b' }], edges: [], base: read.rev }),
    ]);
    const landed = [a, b].filter((r) => r.stale === undefined);
    const refused = [a, b].filter((r) => r.stale === true);
    assert.equal(landed.length, 1, 'exactly one of the two writes landed');
    assert.equal(refused.length, 1, 'the other was refused as stale');
    assert.equal(refused[0].rev, landed[0].rev);
    assert.deepEqual(refused[0].canvas.nodes.map((n) => n.id), landed[0].nodes.map((n) => n.id), 'the refused one gets the board as it now is');
    const kept = await readCanvas(root);
    assert.equal(kept.nodes.length, 2);
    assert.ok(kept.nodes.some((n) => n.id === 'from-a' || n.id === 'from-b'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a copy of a board is a board of its own: its rev differs, and an agent\'s steps on the first board go to the first board even after the person opened the copy', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-copy-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  try {
    await writeCanvas(root, { name: '06', nodes: [{ id: 'first', x: 0, y: 0, text: '06' }], edges: [] });
    const c = caller(root);
    /* the agent reads the board shown */
    const source = await c.agent();
    assert.equal(source.board, 'main');
    assert.match(source.rev, /^main:[0-9a-f]{16}$/);
    /* the person copies it (same name, same contents) and opens the copy */
    const duplicate = await c.copy({ name: '06', from: 'main' });
    const switched = await c.ui('GET', duplicate.id);
    assert.notEqual(switched.rev, source.rev, 'the same contents on another board have a rev of their own');
    assert.equal(revOf(await readCanvas(root, duplicate.id), duplicate.id), switched.rev);
    /* the agent's steps, thought out on the board it read, land there — not on the copy the person switched to */
    const visited = await c.agent({ base: source.rev, ops: [{ op: 'add', kind: 'note', id: 'afterSwitch', text: '06' }] });
    assert.equal(visited.ok, true);
    assert.equal(visited.board, 'main');
    assert.deepEqual((await readCanvas(root)).nodes.map((n) => n.id), ['first', 'afterSwitch']);
    assert.deepEqual((await readCanvas(root, duplicate.id)).nodes.map((n) => n.id), ['first'], 'the copy is untouched');
    /* naming another board than base came from is refused, not sent to the wrong one */
    const wrong = await c.agent({ base: visited.rev, board: duplicate.id, ops: [{ op: 'add', kind: 'note', id: 'nope', text: 'x' }] });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.code, 2);
    assert.match(wrong.text, /from board main, not/);
    assert.deepEqual((await readCanvas(root, duplicate.id)).nodes.map((n) => n.id), ['first']);
    /* steps on the copy with the copy's own rev land on the copy */
    const onCopy = await c.agent({ base: switched.rev, board: duplicate.id, ops: [{ op: 'add', kind: 'note', id: 'onCopy', text: 'x' }] });
    assert.equal(onCopy.ok, true);
    assert.equal(onCopy.board, duplicate.id);
    assert.deepEqual((await readCanvas(root, duplicate.id)).nodes.map((n) => n.id), ['first', 'onCopy']);
    assert.deepEqual((await readCanvas(root)).nodes.map((n) => n.id), ['first', 'afterSwitch']);
    /* an empty board made new, two of them: each has its own rev and takes its own steps */
    const e1 = await c.copy({});
    const e2 = await c.copy({});
    const r1 = await c.agent({ board: e1.id });
    const r2 = await c.agent({ board: e2.id });
    assert.notEqual(r1.rev, r2.rev);
    assert.equal(r1.board, e1.id);
    /* a board that is not there, and a base that is not a rev of ours, are wrong commands */
    const gone = await c.agent({ board: 'nope', ops: [{ op: 'add', kind: 'note', text: 'x' }] });
    assert.equal(gone.code, 2);
    const badBase = await c.agent({ base: 'not-a-rev:zz', ops: [{ op: 'add', kind: 'note', text: 'x' }] });
    assert.equal(badBase.code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a read for data does not change the board the person has in front of them; only the page's own read (show=1) does", async () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-show-'));
  writeFileSync(join(root, 'bobbyfilm.html'), '<!doctype html>');
  const call = async (method, rest, body, show = false) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    const was = await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, rest, show ? new URL(`http://local/${rest}?show=1`) : undefined);
    return was ? JSON.parse(res.body) : null;
  };
  const agentRead = async (extra = {}) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ...extra }))]), { method: 'POST' });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), () => {});
    return JSON.parse(res.body);
  };
  try {
    await writeCanvas(root, { nodes: [{ id: 'm', x: 0, y: 0, text: 'main' }], edges: [] });
    const copy = await call('POST', 'canvases', { name: '副本', from: 'main' });
    /* the person opens the copy: the page's read says so */
    await call('GET', `canvas/${copy.id}`, undefined, true);
    const active = await agentRead();
    assert.equal(active.board, copy.id);
    /* a background read of the main board (a making node landing, an agent's check) changes nothing */
    await call('GET', 'canvas/main');
    const after = await agentRead();
    assert.equal(after.board, copy.id, 'the background read left the shown board as it was');
    assert.equal(after.rev, active.rev);
    /* the person switches back to main: the page's read says so */
    await call('GET', 'canvas/main', undefined, true);
    assert.equal((await agentRead()).board, 'main');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a card keeps its instance (which card it is, apart from its id), and a bad one is left out', () => {
  const parsed = parseCanvas({ nodes: [
    { id: 'a', x: 0, y: 0, make: 'image', prompt: 'bag', inst: 'i1' },
    { id: 'b', x: 100, y: 0, make: 'image', prompt: 'bag', inst: '' },
    { id: 'c', x: 200, y: 0, make: 'image', prompt: 'bag', inst: 'x'.repeat(49) },
  ], edges: [] });
  assert.equal(parsed.nodes[0].inst, 'i1');
  assert.equal('inst' in parsed.nodes[1], false);
  assert.equal('inst' in parsed.nodes[2], false);
  /* the same board with another instance is another revision: a write read before it is stale */
  const one = revOf(parsed, 'main');
  const other = revOf(parseCanvas({ nodes: [{ id: 'a', x: 0, y: 0, make: 'image', prompt: 'bag', inst: 'i2' }, parsed.nodes[1], parsed.nodes[2]], edges: [] }), 'main');
  assert.notEqual(one, other);
});
