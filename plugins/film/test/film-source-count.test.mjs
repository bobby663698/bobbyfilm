import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmSourceCount } from '../lib/film-videos.mjs';

test('a project counts each video source once: cuts, subtitles, sounds and pages do not add films', () => {
  const root = mkdtempSync(join(tmpdir(), 'bf-films-'));
  mkdirSync(join(root, 'assets'));
  const sources = Array.from({ length: 14 }, (_, i) => `assets/${String(i + 1).padStart(2, '0')}.mp4`);
  for (const src of [...sources, 'assets/old-06.mp4', 'assets/music.mp3', 'assets/title.html']) writeFileSync(join(root, src), 'x');
  const clip = (src, extra = {}) => ({ src, ...extra });
  const cut = (src, time, at) => ({ src, time, at });
  /* one clip per film, each cut in two (two clips of the same file), a sound track, a page title and a caption track */
  const tracks = [
    { clips: sources.flatMap((src) => [cut(src, [0, 4], 0), cut(src, [4, 8], 10)]) },
    { clips: [clip('assets/music.mp3')] },
    { clips: [clip('assets/title.html')] },
  ];
  assert.equal(filmSourceCount(root, { tracks }), 14);
  /* a version swap: film 06 played from its old version's file is still one film for that slot */
  const swapped = { tracks: [{ clips: [...sources.slice(0, 5), 'assets/old-06.mp4', ...sources.slice(6)].map((src) => clip(src)) }] };
  assert.equal(filmSourceCount(root, swapped), 14);
  /* a page or a sound alone is no film */
  assert.equal(filmSourceCount(root, { tracks: [{ clips: [clip('assets/music.mp3')] }, { clips: [clip('assets/title.html')] }] }), 0);
});
