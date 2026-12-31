import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputsOf } from './canvas.ts';
import { arrangeShots, orderForCut, proposeOrder, replaceShotFile, resolveCut } from './storyboard.ts';

test('every cut entry point requires one available project file for every original incoming wire', () => {
  const first = { id: 'source', x: 0, y: 0, path: 'assets/a.png' };
  const second = { id: 'second', x: 0, y: 400, path: 'assets/b.png' };
  const { doc, id } = orderForCut({ nodes: [first, second], edges: [] }, null, ['second', 'source'], { x: 800, y: 0 });
  const file = (path: string) => ({ path, name: path, size: 128, dir: '', mtimeMs: 0, kind: 'image' as const });
  const a = file(first.path), b = file(second.path);
  assert.deepEqual(resolveCut({ ...doc, edges: [...doc.edges].reverse() }, id, [a, b]).sequence, [b, a]);
  assert.equal(resolveCut(doc, id, [a]).sequence, null, 'file was removed');
  assert.equal(resolveCut(doc, id, [a, { ...b, link: { to: 'unavailable', missing: true } }]).sequence, null);
  assert.equal(resolveCut(doc, id, [a, { ...b, kind: 'other' }]).sequence, null);
  assert.equal(resolveCut(doc, 'not-a-cut', [a, b]).sequence, null);
  assert.equal(resolveCut({ ...doc, edges: [] }, id, [a, b]).sequence, null);
  for (const replacement of [[], [{ ...second, path: undefined, make: 'video' as const }], [{ ...second, path: undefined, text: '◇ Input 1' }]]) {
    const nodes = [...doc.nodes.filter(n => n.id !== second.id), ...replacement];
    const result = resolveCut({ ...doc, nodes }, id, [a, b]);
    assert.equal(result.rows.length, 2);
    assert.equal(result.sequence, null);
  }
});

test('a new sequence uses real media in reading order without moving original cards', () => {
  const doc = { nodes: [
    { id: 'b', x: 440, y: 1, path: 'assets/2.jpg' },
    { id: 'g', x: 10, y: 0, group: 'sample' },
    { id: 'a', x: 20, y: 0, parent: 'g', path: 'assets/1.jpg' },
    { id: 'c', x: 0, y: 200, path: 'assets/3.jpg' },
    { id: 'd', x: 300, y: -500, text: 'notes' },
  ], edges: [] };
  const sorted = arrangeShots(doc, new Set());
  assert.deepEqual(sorted.map(n => n.id), ['a', 'b', 'c']);
  const next = orderForCut(doc, null, sorted.map(n => n.id), { x: 1000, y: 100 });
  assert.equal(doc.edges.length, 0);
  assert.deepEqual(next.doc.nodes.slice(0, -1), doc.nodes);
  assert.deepEqual(inputsOf(next.doc, next.id, () => 'image').map(i => i.from), ['a', 'b', 'c']);
  const reordered = orderForCut(next.doc, next.id, ['b', 'a'], { x: 0, y: 0 });
  assert.deepEqual(inputsOf(reordered.doc, next.id, () => 'image').map(i => i.from), ['b', 'a']);
  assert.equal(reordered.doc.nodes.length, next.doc.nodes.length);
  assert.deepEqual(arrangeShots(doc, new Set(['g', 'c'])).map(n => n.id), ['a', 'c']);
});

test('replacing a project source affects exactly one slot of one cut; another cut and the generator stay untouched', () => {
  const original = { id: 'v', x: 0, y: 0, make: 'video' as const, path: 'a.mp4', versions: ['a.mp4'] };
  const a = orderForCut({ nodes: [original], edges: [] }, null, ['v'], { x: 800, y: 0 });
  const b = orderForCut(a.doc, null, ['v'], { x: 800, y: 500 });
  const replaced = replaceShotFile(b.doc, a.id, 'v', 'b.mp4', { x: 1600, y: 0 });
  assert.deepEqual(replaced.doc.nodes[0], original);
  assert.equal(replaced.doc.nodes.find(n => n.id === replaced.id)?.path, 'b.mp4');
  assert.equal(replaced.doc.edges.find(e => e.to === a.id)?.from, replaced.id);
  assert.equal(replaced.doc.edges.find(e => e.to === b.id)?.from, 'v');
  assert.equal(replaceShotFile(replaced.doc, a.id, 'v', 'other.mp4', { x: 0, y: 0 }).doc, replaced.doc);
});

test('shot classification is batched and the director must account for every visual exactly once', async () => {
  const shots = Array.from({ length: 7 }, (_, i) => 'assets/' + i + '.jpg');
  const batches: string[][] = [];
  const signal = new AbortController().signal;
  const proposal = await proposeOrder(shots, 'detail first', 'en', 5, async (_prompt, files) => {
    batches.push(files);
    return JSON.stringify(files.length ? files.map((_, i) => ({ index: i + 1, role: 'detail', description: 'seam' })) : [3,2,1,4,5,6,7]);
  }, signal);
  assert.deepEqual(batches, [shots.slice(0,5), shots.slice(5), []]);
  assert.deepEqual(proposal?.map(s => s.index), [2,1,0,3,4,5,6]);
  assert.equal(await proposeOrder(['assets/1.jpg'], '', 'zh-CN', 5, async () => '[{"index":2,"role":"detail","description":"x"}]', signal), null);
});
