import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeSubtitleText, parseCaptionText, planWordCaptions, writeVtt, writeCaptions, spokenTxt, readSubtitleFile } from './captions-command.mjs';

test('GBK subtitle bytes keep their Chinese body instead of turning into replacement characters', () => {
  const gbk = Buffer.concat([Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n', 'ascii'), Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xbb, 0xb6, 0xd3, 0xad])]);
  const decoded = decodeSubtitleText(gbk);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.encoding, 'gb18030');
  assert.match(decoded.text, /你好，欢迎/);
  const parsed = parseCaptionText(decoded.text);
  assert.equal(parsed.cues[0].text, '你好，欢迎');
  assert.equal(parsed.cues[0].start, 0);
});

test('WebVTT header, first cue, Korean spaces and same-start two lines survive', () => {
  const vtt = [
    'WEBVTT - exported', 'NOTE keep this header', 'STYLE', '::cue { color: white; }', '',
    '00:00:00.000 --> 00:00:01.200', '안녕 하세요', '',
    '00:00:01.500 --> 00:00:02.500', '第一行', '第二行', '',
  ].join('\n');
  const parsed = parseCaptionText(vtt);
  assert.equal(parsed.header[0], 'WEBVTT - exported');
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].text, '안녕 하세요');
  assert.equal(parsed.cues[1].text, '第一行\n第二行');
  assert.match(writeVtt(parsed.cues, parsed.header), /NOTE keep this header/);
  assert.match(writeVtt(parsed.cues, parsed.header), /00:00:00\.000 --> 00:00:01\.200/);
  const twoLines = parseCaptionText('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\n\n00:00:00.000 --> 00:00:01.000\nB\n');
  assert.deepEqual(twoLines.cues.map((c) => c.text), ['A', 'B']);
});

test('word timestamps become captions and a spoken TXT, written beside the film', async () => {
  const words = [
    { text: '你好', start: 0, end: 0.4 },
    { text: '，欢迎', start: 0.4, end: 0.9 },
    { text: '안녕', start: 1.2, end: 1.5 },
    { text: '하세요', start: 1.2, end: 1.8 },
  ];
  const planned = planWordCaptions(words, { maxChars: 24 });
  assert.equal(planned.cues.length, 2);
  assert.equal(planned.cues[0].text, '你好，欢迎');
  assert.ok(planned.cues[1].text.includes('\n'), 'same-start words stay on separate lines');
  assert.match(spokenTxt(planned.cues), /你好，欢迎/);
  const dir = await mkdtemp(join(tmpdir(), 'bf-captions-'));
  try {
    const made = await writeCaptions({ dir, words, name: 'film-06' });
    assert.equal(made.ok, true);
    const vtt = await readFile(made.subtitle, 'utf8');
    assert.match(vtt, /^WEBVTT/);
    assert.match(vtt, /00:00:00\.000 --> 00:00:00\.900/);
    const txt = await readFile(made.txt, 'utf8');
    assert.match(txt, /你好，欢迎/);
    const back = await readSubtitleFile(made.subtitle);
    assert.equal(back.cues.length, 2);
    assert.equal(back.txt, txt);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
