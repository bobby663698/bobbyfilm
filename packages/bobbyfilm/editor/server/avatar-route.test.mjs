import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { voiceOwner, parseAvatarDraft, avatarKey, alignAvatarSubtitles, planAvatarToCut, readAvatarDraft, avatarRoute } from './avatar-route.mjs';

const draft = (over = {}) => ({
  identity: 'host-01', picture: 'assets/host-01.png', voice: 'host-01-voice',
  license: { scope: 'presenter-own-photo-and-voice', languages: ['zh-CN', 'en'] },
  language: 'zh-CN', script: '你好，欢迎来到今天的产品介绍。', ...over,
});

function call(method, body, url = '/api/avatar') {
  const req = { method, url, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
  const res = { status: 0, payload: null, writeHead(status) { this.status = status; }, end(text) { this.payload = text ? JSON.parse(text) : null; } };
  return { req, res };
}

test('voice ownership separates Lily from new presenters and requires a real licence scope', () => {
  assert.equal(voiceOwner('lily'), 'lily');
  assert.equal(voiceOwner('Lily.zh-CN'), 'lily');
  assert.equal(voiceOwner('host-01-voice'), 'presenter');
  assert.equal(voiceOwner(''), null);
  const ok = parseAvatarDraft(draft());
  assert.equal(ok.ok, true);
  assert.equal(ok.draft.voiceOwner, 'presenter');
  assert.equal(ok.idempotencyKey, avatarKey(ok.draft));
  assert.equal(parseAvatarDraft(draft({ license: { scope: '', languages: ['zh-CN'] } })).reason, 'NEED_LICENSE_SCOPE');
  assert.equal(parseAvatarDraft(draft({ language: 'fr' })).reason, 'LANGUAGE_OUT_OF_LICENSE');
  assert.equal(parseAvatarDraft(draft({ picture: '../secret.png' })).reason, 'PICTURE_NOT_AUTHORISED_ASSET');
  assert.equal(parseAvatarDraft(draft({ picture: 'https://example.com/face.png' })).reason, 'PICTURE_NOT_AUTHORISED_ASSET');
  assert.equal(parseAvatarDraft(draft({ voice: 'lily-zh' })).draft.voiceOwner, 'lily');
  assert.notEqual(parseAvatarDraft(draft({ script: '另一句' })).idempotencyKey, ok.idempotencyKey);
});

test('subtitles align to the actual generated audio and keep the last sentence', () => {
  const words = [
    { text: '你好', start: 0, end: 0.4 },
    { text: '欢迎', start: 0.4, end: 0.9 },
    { text: ' products ', start: 0.9, end: 1.6 },
  ];
  const aligned = alignAvatarSubtitles({ audioDuration: 3.2, words, language: 'zh-CN' });
  assert.equal(aligned.ok, true);
  assert.equal(aligned.scaled, false);
  assert.equal(aligned.cues.length, 3);
  assert.equal(aligned.cues.at(-1).end, 1.6);
  assert.match(aligned.vtt, /^WEBVTT/);
  assert.match(aligned.vtt, /00:00:00\.900 --> 00:00:01\.600/);
  const shrunk = alignAvatarSubtitles({ audioDuration: 0.8, words });
  assert.equal(shrunk.scaled, true);
  assert.ok(shrunk.cues.at(-1).end <= 0.8);
  assert.equal(alignAvatarSubtitles({ audioDuration: 0, words }).ok, false);
});

test('handoff to Cut marks generated audio and original sound separately', () => {
  const hand = planAvatarToCut({ path: 'assets/avatar-01.mp4', audioSource: 'fal-ai/kling-avatar-v2', originalAudioSource: 'assets/host-01-raw.wav', duration: 6.5 });
  assert.equal(hand.ok, true);
  assert.deepEqual(hand.clip.time, [0, 6.5]);
  assert.equal(hand.provenance.generatedAudio, 'fal-ai/kling-avatar-v2');
  assert.equal(hand.provenance.originalAudio, 'assets/host-01-raw.wav');
  assert.equal(planAvatarToCut({ path: '../x.mp4', audioSource: 'x' }).ok, false);
});

test('route keeps the draft and its real failure reason without billing twice', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-avatar-'));
  try {
    const saved = parseAvatarDraft(draft());
    const r1 = call('POST', { ...saved.draft, idempotencyKey: saved.idempotencyKey, failure: 'provider unavailable: no API key' });
    assert.equal(await avatarRoute(r1.req, r1.res, dir, 'avatar'), true);
    assert.equal(r1.res.status, 200);
    const r2 = call('GET');
    assert.equal(await avatarRoute(r2.req, r2.res, dir, 'avatar'), true);
    assert.equal(r2.res.payload.draft.failure, 'provider unavailable: no API key');
    assert.equal(r2.res.payload.idempotencyKey, saved.idempotencyKey);
    assert.equal((await readAvatarDraft(dir)).ok, true);
    const r3 = call('POST', { audioDuration: 1.5, words: [{ text: '你好', start: 0, end: 1.5 }] }, '/api/avatar/align');
    assert.equal(await avatarRoute(r3.req, r3.res, dir, 'avatar/align'), true);
    assert.equal(r3.res.payload.cues[0].text, '你好');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
