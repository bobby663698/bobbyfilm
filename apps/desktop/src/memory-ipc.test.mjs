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
