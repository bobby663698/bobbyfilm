// @ts-check
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerMemoryIpc } from './memory-ipc.mjs';

const target = 'assistant-a/service-1';
const opts = (owner, sender = 1) => ({ sender: { id: sender }, owner });
const entry = { id: 'm1', scope: 'project', scopeId: 'A', category: 'audio', taskKinds: ['audio'], key: 'audio.voice', value: 'original', text: 'M-481 keep original', sourceKind: 'user', enabled: true };

test('M01/M03/M07: preview, one-shot consume, revocation and a second window', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-ipc-'));
  try {
    let clock = 1000;
    const api = registerMemoryIpc({ dataDir: dir, fromPage: () => true, now: () => clock, ownerOf: (event) => event.owner || 'local-machine', log: () => {} });
    /** @type {Map<string, (e: any, o: any) => any>} */
    const handlers = new Map();
    api.register((channel, fn) => { handlers.set(channel, fn); return () => handlers.delete(channel); });
    const call = (channel, event, o) => handlers.get(channel)(event, o);
    await call('desktop:memory:set-enabled', opts(), { enabled: true });
    await call('desktop:memory:allow-target', opts(), { target, allowed: true });
    await call('desktop:memory:upsert', opts(), { entry });

    const p = call('desktop:memory:preview', opts(), { projectId: 'A', target, task: 'audio' });
    assert.deepEqual(p.entries.map((e) => e.id), ['m1']);
    assert.match(p.block, /M-481/);
    const used = call('desktop:memory:consume', opts(), { previewId: p.previewId, ids: ['m1'] });
    assert.match(used.block, /M-481/);
    assert.throws(() => call('desktop:memory:consume', opts(), { previewId: p.previewId, ids: ['m1'] }), (e) => e.code === 'PREVIEW_EXPIRED');

    /* M07: another window cannot consume a preview made here */
    const p2 = call('desktop:memory:preview', opts(), { projectId: 'A', target, task: 'audio' });
    assert.throws(() => call('desktop:memory:consume', opts('x', 2), { previewId: p2.previewId, ids: ['m1'] }), (e) => e.code === 'NO_PERMISSION');

    /* M03: revoking the target advances its generation; the old preview can no longer be sent */
    await call('desktop:memory:allow-target', opts(), { target, allowed: false });
    assert.equal(call('desktop:memory:preview', opts(), { projectId: 'A', target, task: 'audio' }).entries.length, 0);
    assert.throws(() => call('desktop:memory:consume', opts(), { previewId: p2.previewId, ids: ['m1'] }), (e) => e.code === 'PREVIEW_STALE');

    /* M07: a stale revision from another window is rejected, and the old file is kept */
    await call('desktop:memory:allow-target', opts(), { target, allowed: true });
    const saved = call('desktop:memory:list', opts(), {});
    await assert.rejects(() => call('desktop:memory:upsert', opts(), { entry: { ...entry, value: 'changed' }, revision: 0 }), (e) => e.code === 'STALE_REV');
    assert.equal(call('desktop:memory:list', opts(), {}).entries[0].value, 'original');
    assert.equal(call('desktop:memory:list', opts('x', 2), {}).entries.length, 0, 'a second owner sees none of this owner\'s preferences');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('M02/P02: ordinary list is scoped to the current project and its bound profile; management sees all', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-memory-scope-'));
  try {
    const api = registerMemoryIpc({ dataDir: dir, fromPage: () => true, ownerOf: () => 'local-machine', log: () => {} });
    const handlers = new Map();
    api.register((channel, fn) => handlers.set(channel, fn));
    const call = (channel, o) => handlers.get(channel)({ sender: { id: 1 } }, o);
    await call('desktop:memory:set-enabled', { enabled: true });
    await call('desktop:memory:bind-profile', { projectId: 'A', profileId: 'lily' });
    await call('desktop:memory:bind-profile', { projectId: 'B', profileId: 'tom' });
    await call('desktop:memory:upsert', { entry: { id: 'pa', scope: 'project', scopeId: 'A', category: 'general', taskKinds: [], key: 'a', value: 'A', text: 'A private', sourceKind: 'user' } });
    await call('desktop:memory:upsert', { entry: { id: 'pb', scope: 'project', scopeId: 'B', category: 'general', taskKinds: [], key: 'b', value: 'B', text: 'B private', sourceKind: 'user' } });
    await call('desktop:memory:upsert', { entry: { id: 'pl', scope: 'profile', scopeId: 'lily', category: 'general', taskKinds: [], key: 'l', value: 'L', text: 'Lily style', sourceKind: 'user' } });
    await call('desktop:memory:upsert', { entry: { id: 'pt', scope: 'profile', scopeId: 'tom', category: 'general', taskKinds: [], key: 't', value: 'T', text: 'Tom style', sourceKind: 'user' } });
    await call('desktop:memory:upsert', { entry: { id: 'g', scope: 'general', scopeId: '', category: 'general', taskKinds: [], key: 'g', value: 'G', text: 'Everyone', sourceKind: 'user' } });

    const a = call('desktop:memory:list', { projectId: 'A' });
    assert.deepEqual(a.entries.map((e) => e.id).sort(), ['g', 'pa', 'pl'], 'A sees only its own, its profile and general');
    assert.ok(!a.entries.some((e) => e.id === 'pb' || e.id === 'pt'), 'B private and Tom style stay out of A');
    const c = call('desktop:memory:list', { projectId: 'C' });
    assert.deepEqual(c.entries.map((e) => e.id), ['g'], 'an unbound project sees only general');
    const all = call('desktop:memory:list', { projectId: 'A', manage: true });
    assert.equal(all.entries.length, 5, 'management explicitly sees everything');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
