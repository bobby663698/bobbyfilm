import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laySteps } from '../actions.mjs';

test("steps thought out on a stale rev are read again and laid on the board as it is now (once)", async () => {
  const calls = [];
  const ask = async (ops, base, board) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, board]);
    if (ops === undefined) return { ok: true, canvas: { nodes: [{ id: 'mine', x: 400, y: 0, text: 'mine' }], edges: [] }, rev: 'main:r2', board: 'main' };
    if (base === 'main:r1') return { ok: false, code: 3, rev: 'main:r2', board: 'main', canvas: { nodes: [], edges: [] }, text: 'the board changed' };
    return { ok: true, added: ['n'], rev: 'main:r3', board: 'main', canvas: { nodes: [{ id: 'mine' }, { id: 'n' }], edges: [] } };
  };
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'main:r1');
  assert.equal(answer.ok, true);
  assert.equal(again, undefined);
  assert.deepEqual(calls, [['ops', 'main:r1', undefined], ['read', undefined, 'main'], ['ops', 'main:r2', 'main']], 'the retry stays on the board base was read from, at its rev as it is now');
});

test('a board asked for explicitly is the one read again and written, even when base names another', async () => {
  const calls = [];
  const ask = async (ops, base, board) => {
    calls.push([ops === undefined ? 'read' : 'ops', base, board]);
    if (ops === undefined) return { ok: true, canvas: { nodes: [], edges: [] }, rev: 'k3x9:r2', board: 'k3x9' };
    if (base !== 'k3x9:r2') return { ok: false, code: 3, rev: 'k3x9:r2', board: 'k3x9' };
    return { ok: true, added: ['n'], rev: 'k3x9:r3', board: 'k3x9', canvas: { nodes: [{ id: 'n' }], edges: [] } };
  };
  const { answer } = await laySteps(ask, [{ op: 'add' }], 'main:r1', 'k3x9');
  assert.equal(answer.ok, true);
  assert.deepEqual(calls, [['ops', 'main:r1', 'k3x9'], ['read', undefined, 'k3x9'], ['ops', 'k3x9:r2', 'k3x9']]);
});

test('when the board changes again meanwhile, nothing is taken and the caller is told', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: true, rev: 'main:r2', board: 'main' } : { ok: false, code: 3, rev: 'main:r3', board: 'main', text: 'moved again' });
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'main:r1');
  assert.equal(again, true);
  assert.equal(answer.ok, false);
});

test('other failures are not retried', async () => {
  const calls = [];
  const ask = async (ops) => { calls.push(ops); return { ok: false, code: 2, text: 'bad step' }; };
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'main:r1');
  assert.equal(answer.code, 2);
  assert.equal(again, undefined);
  assert.equal(calls.length, 1);
});

test('a read that fails after a conflict is given back as it is', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: false, code: 2, text: 'no editor' } : { ok: false, code: 3, rev: 'main:r2', board: 'main' });
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'main:r1');
  assert.equal(answer.ok, false);
  assert.equal(answer.text, 'no editor');
  assert.equal(again, undefined);
});
