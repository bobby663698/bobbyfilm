// @ts-check
/** Real film writes in separate project roots through the installed plugin's route table. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import routes from '../server.mjs';
import { revOf } from './film.mjs';

const original = '<section><video id="a" src="assets/0612.mp4#t=0,4"></video>'
  + '<video id="b" src="assets/0612.mp4#t=1,2" at="4"></video></section>'
  + '<section locked><video id="c" src="assets/0612.mp4#t=2,4"></video></section>\n';
const input = { brightness: 0.1 };
const ask = { scope: 'single', clipId: 'a', capability: 'color.adjust', input, protectedClipIds: ['b'] };
const prefix = 'assist/refine/';
const conflict = { status: 409 };

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bf-refine-'));
  const file = (id = 'p') => join(dir, id, 'bobbyfilm.html');
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const id of ['p', 'q']) {
    await mkdir(join(dir, id));
    await writeFile(file(id), original);
  }
  class HttpError extends Error {
    constructor(status, message, detail) {
      super(message);
      Object.assign(this, { status, ...detail });
    }
  }
  const api = routes({ project: async id => ({ path: join(dir, id) }), readJson: async req => req, HttpError });
  const call = (path, body, project = 'p') => api['POST /projects/:project/' + path]({
    req: JSON.parse(JSON.stringify(body)), params: { project },
  });
  const preview = (body = ask) => call(prefix + 'preview', body);
  const confirm = (plan, project = 'p') => call(prefix + 'confirm', { plan, confirmCount: plan.affected }, project);
  const apply = async () => confirm(await preview());
  const get = (id = 'p') => readFile(file(id), 'utf8');
  const review = async content => {
    await mkdir(join(dir, 'p', '.bobbyfilm'), { recursive: true });
    await writeFile(join(dir, 'p', '.bobbyfilm', 'screening.json'), content);
  };
  return { call, preview, confirm, apply, get, file, review, api };
}

test('refine requires a numeric count and the issued preview for this project', async t => {
  const { preview, confirm, call, get } = await setup(t);
  const plan = await preview();
  for (const count of [undefined, null, false, '1', 0, 2]) {
    await assert.rejects(call(prefix + 'confirm', { plan, confirmCount: count }), { ...conflict, reason: 'COUNT_MISMATCH' });
  }
  await assert.rejects(confirm(plan, 'q'), conflict);
  const edited = structuredClone(plan);
  edited.ops[0].edits[0].clip = 'b';
  await assert.rejects(confirm(edited), conflict);
  assert.equal(await get(), original);
  assert.equal(await get('q'), original);
});

test('refine undo refuses missing base, stale base and an old snapshot paired with a newer revision', async t => {
  const { apply, call, get } = await setup(t);
  const applied = await apply();
  const later = await call('edit', { base: applied.rev, ops: [
    { op: 'insert', clip: { id: 'after0612', src: 'assets/0612.mp4', at: 5, time: [1, 2] }, track: { insert: 1 } },
  ] });
  const kept = await get();
  assert.match(kept, /after0612/);
  for (const base of [undefined, applied.rev, later.rev]) {
    await assert.rejects(call(prefix + 'undo', { ...applied.undo, base }), conflict);
    assert.equal(await get(), kept);
  }
});

test('refine undo binds the batch, project, snapshot and applied revision and succeeds only once', async t => {
  const { apply, call, get, file } = await setup(t);
  const applied = await apply();
  const undo = { ...applied.undo, base: applied.rev };
  const changed = await get();
  assert.notEqual(changed, original);
  await writeFile(file('q'), changed);
  await assert.rejects(call(prefix + 'undo', undo, 'q'), conflict);
  await assert.rejects(call(prefix + 'undo', { ...undo, batchId: 'other' }), conflict);
  const unrelated = original.replace('0612', 'another');
  await assert.rejects(call(prefix + 'undo', { ...undo, rev: revOf(unrelated), text: unrelated }), conflict);
  assert.equal(await get(), changed);
  assert.equal(await get('q'), changed);
  const parallel = await Promise.allSettled([call(prefix + 'undo', undo), call(prefix + 'undo', undo)]);
  assert.equal(parallel.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(await get(), original);
  await assert.rejects(call(prefix + 'undo', undo), conflict);
  const again = await apply();
  assert.equal(again.rev, applied.rev);
  await assert.rejects(call(prefix + 'undo', undo), conflict);
  await call(prefix + 'undo', { ...again.undo, base: again.rev });
  assert.equal(await get(), original);
});

test('retry takes only an issued failure subset, including after a partial commit', async t => {
  const { call, preview, confirm, get } = await setup(t);
  const plan = await preview({ scope: 'batch', annotations: [
    { clipId: 'a', capability: 'color.adjust', input },
    { clipId: 'b', capability: 'eq.dry', input: {} },
    { clipId: 'c', capability: 'color.adjust', input },
  ] });
  const retry = (previous, clipIds, extra = {}) => call(prefix + 'retry', {
    previous, clipIds, capability: 'color.adjust', input, ...extra,
  });
  const only = await retry(plan, ['a', 'b', 'b', 'c']);
  assert.deepEqual(only.affectedClipIds, ['b']);
  await assert.rejects(retry(plan, ['a']), { reason: 'NOTHING_TO_RETRY' });
  await assert.rejects(retry(plan, []), { reason: 'NOTHING_TO_RETRY' });
  await assert.rejects(retry({ ...plan, failed: [{ clipId: 'a' }] }, ['a']));
  const protectedNow = await retry(plan, ['b'], { protectedClipIds: ['b'] });
  assert.deepEqual(protectedNow.affectedClipIds, []);
  assert.equal(await get(), original);
  const applied = await confirm(plan);
  const after = await retry(applied.refine, ['a', 'b']);
  assert.deepEqual(after.affectedClipIds, ['b']);
  assert.equal(await get(), applied.text);
});

test('capability undo requires its own applied revision and cannot erase a later edit', async t => {
  const { call, get } = await setup(t);
  const args = { name: 'color.adjust', input: { ...input, clipId: 'a' } };
  const applied = await call('capability/apply', args);
  await assert.rejects(call('capability/undo', applied.undo), conflict);
  const later = await call('edit', { base: applied.rev, ops: [
    { op: 'insert', clip: { id: 'other', src: 'assets/0612.mp4', at: 5, time: [1, 2] }, track: { insert: 1 } },
  ] });
  await assert.rejects(call('capability/undo', { ...applied.undo, base: later.rev }), conflict);
  assert.match(await get(), /other/);
  const second = await call('capability/apply', { ...args, input: { brightness: 0.3, clipId: 'a' } });
  await call('capability/undo', { ...second.undo, base: second.rev });
  assert.equal(await get(), later.text);
});

test('single-project refinement cannot write past a new approval or a damaged screening file', async t => {
  const { preview, confirm, get, review } = await setup(t);
  const plan = await preview();
  for (const store of [{ items: [{ state: 'approved' }] }, { confirmed: true }]) {
    await review(JSON.stringify(store));
    await assert.rejects(confirm(plan), { ...conflict, reason: 'CONFIRMED_VERSION' });
    assert.equal(await get(), original);
  }
  await review('{');
  await assert.rejects(confirm(plan), { ...conflict, reason: 'REVIEW_UNAVAILABLE' });
  assert.equal(await get(), original);
});

test('single-project undo queues behind an in-flight approval, retaining the receipt on rejection', async t => {
  const { apply, get, review, api, call } = await setup(t);
  const applied = await apply();
  const kept = await get();
  await review(JSON.stringify({ items: [{ id: 'output', state: 'pending' }] }));
  const approve = api['POST /projects/:project/screening/*']({
    req: { method: 'POST', action: 'state', id: 'output', state: 'approved' },
    res: { writeHead: status => assert.equal(status, 200), end: () => {} },
    params: { project: 'p', '*': '' },
  });
  const undo = () => call(prefix + 'undo', { ...applied.undo, base: applied.rev });
  await Promise.all([approve, assert.rejects(undo(), { ...conflict, reason: 'CONFIRMED_VERSION' })]);
  assert.equal(await get(), kept);
  await review('{');
  await assert.rejects(undo(), { ...conflict, reason: 'REVIEW_UNAVAILABLE' });
  assert.equal(await get(), kept);
  await review(JSON.stringify({ items: [{ id: 'output', state: 'needsFix' }] }));
  await undo();
  assert.equal(await get(), original);
});
