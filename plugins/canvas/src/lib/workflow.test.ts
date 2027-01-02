import { studioStarters } from './workflow-starters.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputsOf, readCanvasDoc } from './canvas.ts';
import { asWorkflow, bindInput, inputSlot, shotWorkflow, workflowDoc } from './workflow.ts';

const board = readCanvasDoc({
  nodes: [
    { id: 'g', x: -80, y: 300, group: 'local project' },
    { id: 'a', x: 0, y: 0, parent: 'g', path: 'assets/private.png', title: 'client name' },
    { id: 'b', x: 700, y: 0, parent: 'g', make: 'video', prompt: 'Slow push', via: 'personal',
      opts: { ratio: '9:16', sec: 7, mask: 'private.png', voice: 'not-shared' }, model: 'abc', path: 'assets/movie.mp4', versions: ['assets/movie.mp4'] },
    { id: 'c', x: 1400, y: 0, parent: 'g', cut: true },
    { id: 'd', x: 0, y: 99, text: 'not selected' },
  ],
  edges: [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'c' }],
});

test('a shared workflow keeps connections and settings, removing files, service routes, and unrelated notes', () => {
  const data = asWorkflow(board, 'Product', new Set(['g']));
  assert.ok(data);
  assert.equal(data.nodes.length, 3);
  assert.doesNotMatch(JSON.stringify(data), /private|personal|movie|client|local project|not-shared|not selected/);
  const opened = workflowDoc(data)!;
  const slot = opened.nodes.find(inputSlot)!;
  const video = opened.nodes.find(n => n.make)!;
  assert.deepEqual(video.opts, { ratio: '9:16', sec: 7 });
  assert.equal(video.path, undefined);
  assert.equal(opened.nodes.filter(n => n.group === 'Product').length, 1);
  assert.ok(opened.nodes.every(n => !board.nodes.some(old => old.id === n.id)));
  const rebound = bindInput(opened, slot.id, 'assets/new.png');
  assert.deepEqual(inputsOf(rebound, video.id, () => 'image'), [{ from: slot.id, media: 'image', path: 'assets/new.png' }]);
  assert.equal(opened.nodes.find(inputSlot)?.path, undefined);
  assert.equal(bindInput(opened, video.id, 'assets/new.png'), opened);
});

test('an input from outside the saved group becomes a slot, never a private file or hidden note', () => {
  const doc = {
    ...board,
    nodes: [...board.nodes, {id: 'ext', x: -90, y: 200, path: 'assets/private-reference.jpg'}],
    edges: [...board.edges, {id: 'e3', from: 'ext', to: 'b'}, {id: 'e4', from: 'd', to: 'b'}],
  };
  const exported = asWorkflow(doc,'One group', new Set(['g']))!;
  assert.doesNotMatch(JSON.stringify(exported), /private|not selected/);
  const opened = workflowDoc(exported)!;
  assert.equal(opened.nodes.filter(inputSlot).length, 2);
  assert.equal(opened.nodes.filter(n => n.text === '' && !inputSlot(n)).length, 1);
  assert.equal(opened.edges.length, 4);
});

test('unknown actions, cyclic or ambiguous dependencies, and unbounded graphs cannot be imported', () => {
  const data = asWorkflow(board, 'A', new Set(['g']))!;
  for (const malformed of [
    { ...data, nodes: [null] },
    { ...data, nodes: data.nodes.concat(data.nodes[0]!) },
    { ...data, nodes: [{ ...data.nodes[0], kind: 'run' }] },
    { ...data, nodes: [{ ...data.nodes[0], x: Infinity }] },
    { ...data, nodes: [{ ...data.nodes[0], ratio: '3:0' }] },
    { ...data, nodes: [{ ...data.nodes[0], text: 'a'.repeat(4001) }] },
    { ...data, edges: data.edges.concat(data.edges[0]!) },
    { ...data, edges: data.edges.concat({ from: 's1', to: 's0', order: 2 }) },
    { ...data, edges: [{ from: 's2', to: 's0', order: 0 }] },
    { ...data, edges: [{ from: 's0', to: 'missing', order: 0 }] },
  ]) assert.equal(workflowDoc(malformed), null);
  const injected = { ...data, nodes: data.nodes.map(n => ({ ...n, path: 'private', via: 'private', versions: ['private'], opts: { mask: 'private' } })) };
  assert.doesNotMatch(JSON.stringify(workflowDoc(injected)), /private/);
});

test('a voice-over storyboard creates one source slot, distinct visual chains and an ordered cut without running them', () => {
  const opened = workflowDoc(shotWorkflow('Demo', ['A','B','C'], '9:16', true, true))!;
  const cut = opened.nodes.find(n => n.cut)!;
  const steps = opened.edges.filter(e => e.to === cut.id).map(e => opened.nodes.find(n => n.id === e.from)!);
  assert.deepEqual(steps.map(n => n.make), ['video','video','video','tts']);
  assert.deepEqual(steps.map(n => n.prompt), ['A','B','C','']);
  assert.ok(steps.every(n => !n.path && !n.versions));
  assert.equal(opened.nodes.filter(inputSlot).length, 1);
  const narrated = workflowDoc(shotWorkflow('Demo', ['A'], '9:16', false, true, 'Look here.'))!;
  const script = narrated.nodes.find(n => n.text === 'Look here.')!;
  const targets = narrated.edges.filter(e => e.from === script.id).map(e => narrated.nodes.find(n => n.id === e.to)?.make);
  assert.deepEqual(targets, ['tts']);
  assert.ok(!JSON.stringify(shotWorkflow('Demo', ['A'], '9:16', false, false, 'Look here.')).includes('Look here.'));
});

test('all six project starters produce editable local graphs with a cut and replaceable sources', () => {
  const presets = studioStarters((_zh, en) => en);
  assert.equal(presets.length, 6);
  for (const preset of presets) {
    const doc = workflowDoc(preset.workflow)!;
    const cut = doc.nodes.find(n => n.cut)!;
    assert.ok(doc.edges.some(e => e.to === cut.id), preset.id);
    assert.ok(doc.nodes.every(n => !n.path && !n.versions && !n.via), preset.id);
    assert.equal(doc.nodes.filter(inputSlot).length, preset.slots, preset.id);
    if (preset.id === 'vlog') assert.ok(doc.nodes.some(n => n.title?.includes('Action')));
  }
});
