import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyHistory, remember, undo } from './canvas.ts';
import { applyShotChange, localShotChange, readShotChange } from './shot-change.ts';
import { orderForCut } from './storyboard.ts';

const visuals = ['a','b','c','d'];
const initial = orderForCut({ nodes: [...visuals, 'voice'].map((id, i) => ({ id, x: i * 720, y: 200, path: id + '.png' })), edges: [] }, null, [...visuals, 'voice'], { x: 3500, y: 300 });
const ids = [...visuals, 'voice'];
const types = ['image', 'video', 'image', 'video', 'audio'] as const;

test('local command swaps only the two requested shots and rejects invalid or unverified references', () => {
  const command = localShotChange('把第二段和第四段交换', types)!;
  assert.deepEqual(command, { op: 'swap', a: 2, b: 4 });
  const next = applyShotChange(initial.doc, initial.id, ids, types, command, { x: 0, y: 0 }, 'Revision');
  assert.deepEqual(next.doc.edges.map(e => e.from), ['a','d','c','b','voice']);
  assert.deepEqual(next.doc.nodes, initial.doc.nodes);
  assert.deepEqual(localShotChange('交换第2和第4镜', types), command);
  assert.deepEqual(localShotChange('Swap shots 2 and 4', types), command);
  assert.equal(localShotChange('交换第2和第8镜', types), null);
  assert.equal(readShotChange({ op: 'swap', a: 2, b: 5 }, types), null);
  assert.equal(readShotChange({ op: 'replace', shot: 2, prompt: 'new shot', path: 'private' }, types), null);
  assert.equal(readShotChange({ op: 'run', shot: 1 }, types), null);
});

test('replacement creates only an unrun branch and keeps the original source, other cut wires and undo snapshot', () => {
  const cmd = localShotChange('只把第三镜换成产品近景', types)!;
  assert.deepEqual(cmd, { op: 'replace', shot: 3, prompt: '产品近景' });
  const next = applyShotChange(initial.doc, initial.id, ids, types, cmd, { x: 0, y: 800 }, '镜头 3');
  assert.ok(next.group);
  assert.deepEqual(next.doc.nodes.slice(0, initial.doc.nodes.length), initial.doc.nodes);
  assert.equal(next.doc.nodes.filter(n => n.make).length, 1);
  assert.ok(next.doc.nodes.filter(n => n.make).every(n => !n.path && !n.versions));
  assert.deepEqual(next.doc.edges.filter(e => e.to === initial.id && e.order !== 2), initial.doc.edges.filter(e => e.order !== 2));
  assert.deepEqual(undo(remember(emptyHistory(),initial.doc),next.doc)?.doc, initial.doc);
});
