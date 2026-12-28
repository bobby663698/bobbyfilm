import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laySteps } from '../actions.mjs';

test("steps thought out on a stale rev are read again and laid on the board as it is now (once)", async () => {
  const calls = [];
  const ask = async (ops, base) => {
    calls.push([ops === undefined ? 'read' : 'ops', base]);
    if (ops === undefined) return { ok: true, canvas: { nodes: [{ id: 'mine', x: 400, y: 0, text: 'mine' }], edges: [] }, rev: 'r2' };
    if (base === 'r1') return { ok: false, code: 3, rev: 'r2', canvas: { nodes: [], edges: [] }, text: 'the board changed' };
    return { ok: true, added: ['n'], rev: 'r3', canvas: { nodes: [{ id: 'mine' }, { id: 'n' }], edges: [] } };
  };
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'r1');
  assert.equal(answer.ok, true);
  assert.equal(again, undefined);
  assert.deepEqual(calls, [['ops', 'r1'], ['read', undefined], ['ops', 'r2']], 'the second try hands back the rev as it is now');
});

test('when the board changes again meanwhile, nothing is taken and the caller is told', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: true, rev: 'r2' } : { ok: false, code: 3, rev: 'r3', text: 'moved again' });
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'r1');
  assert.equal(again, true);
  assert.equal(answer.ok, false);
});

test('other failures are not retried', async () => {
  const calls = [];
  const ask = async (ops) => { calls.push(ops); return { ok: false, code: 2, text: 'bad step' }; };
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'r1');
  assert.equal(answer.code, 2);
  assert.equal(again, undefined);
  assert.equal(calls.length, 1);
});

test('a read that fails after a conflict is given back as it is', async () => {
  const ask = async (ops) => (ops === undefined ? { ok: false, code: 2, text: 'no editor' } : { ok: false, code: 3, rev: 'r2' });
  const { answer, again } = await laySteps(ask, [{ op: 'add' }], 'r1');
  assert.equal(answer.ok, false);
  assert.equal(answer.text, 'no editor');
  assert.equal(again, undefined);
});
