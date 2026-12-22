// @ts-check
/* BF17 A01: the local action reads one registered project's film state, paged, and never another project's record. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = await mkdtemp(join(tmpdir(), 'bf-a01-home-'));
process.env.BOBBYFILM_HOME = home;
const { assistRead } = await import('./actions.mjs');

const film = `<!doctype html><html><body><section>
<video id="host" src="assets/host.mp4#t=0,12"></video>
</section><section><video id="detail" src="assets/detail.mp4#t=5,7"></video></section></body></html>`;

test('A01: reads the registered project revision, tracks and clips; an unregistered project is refused', async () => {
  const aPath = join(home, 'proj-a');
  await mkdir(aPath, { recursive: true });
  await writeFile(join(aPath, 'bobbyfilm.html'), film);
  await writeFile(join(aPath, 'captions.vtt'), 'WEBVTT');
  await writeFile(join(home, 'editor.json'), JSON.stringify({ version: 1, recent: [{ id: 'proj-a', path: aPath, openedAt: Date.now() }], folders: [] }, null, 2));

  const out = await assistRead({}, { project: 'proj-a', cwd: home, run: 'bobbyfilm', say: () => {} });
  assert.equal(out.ok, true, JSON.stringify(out.lines));
  assert.equal(out.data.projectId, 'proj-a');
  assert.ok(out.data.rev);
  assert.equal(out.data.tracks.length, 2);
  assert.deepEqual(out.data.clips.map((c) => c.id), ['host', 'detail']);
  const page = await assistRead({ offset: 1, limit: 1 }, { project: 'proj-a', cwd: home, run: 'bobbyfilm', say: () => {} });
  assert.deepEqual(page.data.clips.map((c) => c.id), ['detail']);
  assert.equal(page.data.total, 2, 'the total is reported before paging');
  const denied = await assistRead({ projectId: 'proj-b-never' }, { project: 'proj-a', cwd: home, run: 'bobbyfilm', say: () => {} });
  assert.equal(denied.ok, false, 'another project is never read through this action');
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
