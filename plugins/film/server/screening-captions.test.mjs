import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { subtitlesForExport, subtitlesForScreening } from './captions.mjs';
import { subtitlesVtt } from './caption-tracks.mjs';
import { FILM_SUBTITLE_DEFAULT } from './film-subtitle.mjs';

const original = 'WEBVTT\n\n00:00:00.230 --> 00:00:00.890\nQA start\n\n00:00:01.200 --> 00:00:02.300\nQA details\n';
const translation = original.replace('QA start', '测试开场').replace('QA details', '测试细节');
const line = { startMs: 230, durMs: 660, text: 'QA start' };
const cues = [line, { startMs: 1200, durMs: 1100, text: 'QA details' }];
const generated = subtitlesVtt(cues, FILM_SUBTITLE_DEFAULT);

function fixture({ track = generated, alt = translation, altTime = 3, sourceTime = 1, src = 'a' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bf-screen-captions-'));
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, 'captions'));
  const put = (name, value, time) => {
    const path = join(root, name);
    writeFileSync(path, value);
    const epoch = 1700000000 + time;
    utimesSync(path, epoch, epoch);
  };
  put('assets/a.mp4', 'clip', sourceTime);
  put('assets/b.mp4', 'other', 1);
  put('assets/a.vtt', original, 2);
  put('assets/a.zh-CN.vtt', alt, altTime);
  put('assets/b.vtt', original, 2);
  if (track) put('captions/words.vtt', track, 4);
  put('bobbyfilm.html', '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=360, height=640"></head><body>' +
    (track ? '<section><track kind="captions" src="captions/words.vtt"></section>' : '') +
    '<section><video id="v1" src="assets/' + src + '.mp4#t=0,3"></video></section></body></html>', 5);
  return root;
}

test('screening restores matching source translations to an automatic track without touching export or files', async () => {
  const root = fixture();
  const before = await subtitlesForExport(root);
  assert.deepEqual(before.cues, cues);
  const shown = await subtitlesForScreening(root);
  assert.deepEqual(shown, [{ ...line, alt: { 'zh-CN': '测试开场' } }, { ...cues[1], alt: { 'zh-CN': '测试细节' } }]);
  assert.deepEqual(await subtitlesForExport(root), before);
  assert.equal(readFileSync(join(root, 'captions/words.vtt'), 'utf8'), generated);
});

test('screening respects a supplied track, edits and retiming even when a source transcript matches', async () => {
  for (const track of [original, generated.replace('QA details', 'user correction'), generated.replace('00:00:02.300', '00:00:02.200')]) {
    const root = fixture({ track });
    const shown = await subtitlesForScreening(root);
    assert.equal(shown.length, 2);
    assert.deepEqual(shown, (await subtitlesForExport(root)).cues);
    assert.equal(readFileSync(join(root, 'captions/words.vtt'), 'utf8'), track);
  }
});

test('screening never borrows another clip, an old take, a later translation or mismatched sidecar intervals', async () => {
  for (const options of [{ src: 'b' }, { sourceTime: 3 }, { altTime: 1 }, { altTime: 5 },
    { alt: translation.replace('00:00:00.890', '00:00:00.880') }, { alt: translation.replace('00:00:01.200', '00:00:01.210') }]) {
    const root = fixture(options);
    assert.deepEqual(await subtitlesForScreening(root), cues);
  }
});

test('projects without an explicit track keep matching translations and reject shifted sidecars', async () => {
  const aligned = await subtitlesForScreening(fixture({ track: null }));
  assert.equal(aligned[0].alt['zh-CN'], '测试开场');
  const late = await subtitlesForScreening(fixture({ track: null, alt: translation.replace('00:00:00.890', '00:00:00.980') }));
  assert.equal(late[0].alt, undefined);
});

test('hidden caption tracks never fall back to speech or its translations in screening', async () => {
  const root = fixture();
  const path = join(root, 'bobbyfilm.html');
  const html = readFileSync(path, 'utf8').replace('<section><track', '<section hidden><track');
  writeFileSync(path, html);
  assert.deepEqual(await subtitlesForScreening(root), []);
});
