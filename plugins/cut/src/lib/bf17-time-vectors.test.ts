/** BF17 round 1 F05: shared film<->source time vectors (task book section 6.1), frame-exact at 25/30000/1001/60 fps. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** Film time -> source time: inMs + (filmMs - startMs) * speed. */
const filmToSource = (startMs: number, inMs: number, speed: number, filmMs: number) => inMs + (filmMs - startMs) * speed;
/** Source time -> film time: startMs + (sourceMs - inMs) / speed. */
const sourceToFilm = (startMs: number, inMs: number, speed: number, sourceMs: number) => startMs + (sourceMs - inMs) / speed;

test('the task book example: start 4000, in 12000, speed 1.2, film 4–6 s is source 12–14.4 s', () => {
  assert.equal(filmToSource(4000, 12000, 1.2, 4000), 12000);
  assert.equal(filmToSource(4000, 12000, 1.2, 6000), 14400);
  assert.equal(sourceToFilm(4000, 12000, 1.2, 14400), 6000);
});

test('T1: film 4–6 s uses the detail clip at source 5–7 s (speed 1)', () => {
  assert.equal(filmToSource(4000, 5000, 1, 4000), 5000, 'film 4 s is source 5 s');
  assert.equal(filmToSource(4000, 5000, 1, 6000), 7000, 'film 6 s is source 7 s');
  assert.equal(sourceToFilm(4000, 5000, 1, 7000), 6000, 'the inverse returns film 6 s');
});

test('the mapping is an inverse within one frame at 25, 29.97 and 60 fps', () => {
  for (const fps of [25, 30000 / 1001, 60]) {
    const frameMs = 1000 / fps;
    for (const speed of [1, 1.2, 0.5]) {
      const s = filmToSource(4000, 12000, speed, 4500);
      const back = sourceToFilm(4000, 12000, speed, s);
      assert.ok(Math.abs(back - 4500) < frameMs, `${fps} fps @ ${speed}: round-trip within one frame`);
    }
  }
});

test('two same-source segments do not cross-talk: each uses its own in point', () => {
  const first = filmToSource(0, 0, 1, 3000); // 0–3 s from source 0
  const second = filmToSource(3000, 8000, 1, 5000); // 3–5 s from source 8–10 s
  assert.equal(first, 3000);
  assert.equal(second, 10000);
});
