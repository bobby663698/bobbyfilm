import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateTimeline, checkTimeline, isolateTimeline, findLastValidVersion, recoverTimeline, readQuarantine, restoreQuarantined } from './timeline-recovery.mjs';
import { saveVersion } from './history.mjs';

const film = (title) => `<html><body data-bobbyfilm-page="title"><h1>${title}</h1></body></html>`;
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const clean = async (dir) => {
  for (let i = 0; i < 20; i++) {
    try { await rm(dir, { recursive: true, force: true }); return; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
};

test('validation catches broken film documents without executing them', () => {
  assert.equal(validateTimeline(film('ok')).ok, true);
  assert.equal(validateTimeline('').reason, 'EMPTY_TIMELINE');
  assert.equal(validateTimeline('<section><video src="a.mp4">').reason, 'UNCLOSED_SECTION');
  assert.equal(validateTimeline('<html><script>let x = 1;').reason, 'UNCLOSED_SCRIPT_OR_STYLE');
  assert.equal(validateTimeline('<section><div data-mask-keyframes="{bad"></div></section>').ok, false);
  assert.equal(validateTimeline('<html><body>hello\0world</body></html>').reason, 'BINARY_CONTENT');
});

test('a damaged timeline is isolated, the last valid version is restored, and quarantine stays recoverable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-recover-'));
  try {
    await writeFile(join(dir, 'bobbyfilm.html'), film('first'));
    const first = await saveVersion(dir, { message: 'first' });
    await writeFile(join(dir, 'bobbyfilm.html'), film('second'));
    const second = await saveVersion(dir, { message: 'second' });
    await writeFile(join(dir, 'bobbyfilm.html'), '<section><video src="a.mp4"><script>broken');

    assert.equal((await checkTimeline(dir)).ok, false);
    const iso = await isolateTimeline(dir);
    assert.equal(iso.ok, true);
    assert.equal(read(join(dir, 'bobbyfilm.html')), null, 'damaged file moved aside, not deleted');
    assert.equal((await readQuarantine(dir)).length, 1);
    assert.equal((await isolateTimeline(dir)).reason, 'NO_TIMELINE_TO_ISOLATE', 'isolating twice never deletes or clobbers');

    const recovery = await recoverTimeline(dir);
    assert.equal(recovery.ok, true);
    assert.equal(recovery.commit, second, 'the newest valid version is chosen');
    assert.equal(read(join(dir, 'bobbyfilm.html')), film('second'));
    assert.ok(Array.isArray(recovery.skipped), 'skipped versions are reported with reasons');
    assert.ok(first !== second);

    const name = (await readQuarantine(dir))[0].name;
    const restored = await restoreQuarantined(dir, name);
    assert.equal(restored.ok, true);
    assert.equal(restored.check.ok, false, 'the quarantined file can be brought back for manual review');
    assert.equal((await readQuarantine(dir)).length, 0);
  } finally {
    await clean(dir);
  }
});

test('findLastValidVersion skips damaged versions in history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-recover2-'));
  try {
    await writeFile(join(dir, 'bobbyfilm.html'), film('good'));
    const good = await saveVersion(dir, { message: 'good' });
    await writeFile(join(dir, 'bobbyfilm.html'), '<section>broken');
    const bad = await saveVersion(dir, { message: 'bad' });
    const found = await findLastValidVersion(dir);
    assert.equal(found.ok, true);
    assert.equal(found.commit, good);
    assert.ok(found.skipped.some((s) => s.commit === bad && s.reason === 'UNCLOSED_SECTION'));
  } finally {
    await clean(dir);
  }
});
