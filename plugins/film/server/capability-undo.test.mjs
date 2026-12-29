import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planApply } from './capability-apply.mjs';
import { changeProjectFilm, readProjectFilm, revOf } from './film.mjs';
import { applyOps } from './ops.mjs';
import { FILM_FILE } from '../lib/film-doc.mjs';

test('an exact undo snapshot restores the film byte for byte without keyframe style residue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bf-undo-'));
  const base = '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n  <video id="c1" src="assets/c.mp4#t=0,3"></video>\n</section>\n</body>\n</html>\n';
  try {
    await writeFile(join(root, FILM_FILE), base, 'utf8');
    const before = await readProjectFilm(root);
    const ops = planApply(before.value, 'anim.keyframes', {
      clipId: 'c1', op: 'copy', at: 0,
      keys: [{ t: 0, prop: 'opacity', v: 0 }, { t: 1, prop: 'opacity', v: 1 }],
    });
    const made = await changeProjectFilm(root, (value) => ({ value: applyOps(value, ops) }), { ops });
    assert.ok(made);
    assert.match(made.text, /@keyframes c1--opacity/);
    const snapshot = { text: before.text, rev: before.rev };
    assert.equal(revOf(snapshot.text), snapshot.rev);
    const undone = await changeProjectFilm(root, () => ({ value: before.value, doc: before.doc }),
      { undo: true, exactText: snapshot.text });
    assert.ok(undone);
    assert.equal(await readFile(join(root, FILM_FILE), 'utf8'), base);
    assert.equal(undone.text, base);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
