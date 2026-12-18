/**
 * Editor's own things as references (lib/own-references): a file, an example, a voice. What the agent is told of each,
 * its pill, its card, its link and its id are what the app's chat made of them itself before references were the
 * plugins'. The film's are the film library's (plugins/film/src/lib/film-references.test.ts), a board's node the
 * canvas's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup } from '../i18n/index.ts';
import { commandOfOwn, factsOf, OWN_KIND_OWNER, referenceOf, editorRefOf } from './own-references.ts';
import type { EditorRef } from './host.ts';

/* Node inherits this machine's locale (zh-CN here); the English card below is the default table. */
Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true });
Object.defineProperty(navigator, 'languages', { value: ['en-US'], configurable: true });

const file: EditorRef = { kind: 'file', path: 'assets/image/logo.png', fileKind: 'image', w: 1200, h: 400 };

test('a file: its link, what the agent is told of it, its pill and its card', () => {
  const r = referenceOf(file);
  assert.deepEqual([r.id, r.link, r.owner, r.kind, r.label, r.detail, r.icon], ['assets/image/logo.png', 'assets/image/logo.png', 'library', 'file', 'logo.png', '1200×400', 'paperclip']);
  assert.equal(r.facts, 'file assets/image/logo.png (image, 1200×400)');
  assert.deepEqual(r.card, { title: 'File', rows: [['Path', 'assets/image/logo.png'], ['Kind', 'image'], ['Size', '1200×400']] });
  /* each of Editor's own kinds is the library's or the examples' */
  assert.deepEqual(OWN_KIND_OWNER, { file: 'library', voice: 'library', example: 'examples' });
  /* a reference of anyone else's is not taken for one of Editor's own */
  assert.equal(editorRefOf({ ...r, owner: 'local/grade' }), null);
  /* the chat's own pill of a file of the project is that file */
  assert.deepEqual(editorRefOf({ owner: '', kind: 'file', link: 'assets/a.png' }), { kind: 'file', path: 'assets/a.png', fileKind: '' });
  /* in each of Editor's languages */
  for (const [language, title] of [['zh-CN', '文件'], ['ja', 'ファイル'], ['ko', '파일'], ['es', 'Archivo']]) {
    assert.equal(lookup('references.title.file', language as 'zh-CN'), title);
  }
});

test('a file a service made says who made it and the words it was asked with, and keeps them', () => {
  const made: EditorRef = { ...file, kind: 'file', path: 'assets/image/fox.png', made: { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' } };
  assert.equal(referenceOf(made).facts, 'file assets/image/fox.png (image, 1200×400) · made by fal.ai flux-2 · prompt "a fox in \\"snow\\""');
  assert.equal(factsOf({ ...made, made: { prompt: 'a fox' } }), 'file assets/image/fox.png (image, 1200×400) · prompt "a fox"');
  const kept = editorRefOf(JSON.parse(JSON.stringify(referenceOf(made))));
  assert.deepEqual(kept?.kind === 'file' ? kept.made : null, { prompt: 'a fox in "snow"', by: 'fal.ai', model: 'flux-2' });
});

test('an example, or a part of it; a voice of the library: named, and how the agent goes on with them', () => {
  const part: EditorRef = { kind: 'example', id: 'bobbyfilm-intro', title: 'bobbyfilm intro', url: 'https://github.com/bobbyfilm/examples/tree/main/bobbyfilm-intro', folder: '/cache/examples/bobbyfilm-intro', start: 16.12, end: 31.6, segment: 'S4-Editor' };
  const whole: EditorRef = { kind: 'example', id: 'one-prompt', title: 'One Prompt', url: 'https://github.com/bobbyfilm/examples/tree/main/one-prompt', folder: '/cache/examples/one-prompt' };
  const r = referenceOf(part);
  assert.deepEqual([r.id, r.owner, r.label, r.detail, r.link], ['examples:example:bobbyfilm-intro:16.12-31.6', 'examples', 'bobbyfilm intro', 'S4-Editor', undefined]);
  assert.match(r.facts, /^example "bobbyfilm intro" \(another bobbyfilm project, not this one: read its files for how it is made, its README\.md first\) · folder \/cache\/examples\/bobbyfilm-intro · its 16\.120–31\.600 s \("S4-Editor"\) · source https:\/\/github\.com\//);
  assert.match(referenceOf(whole).facts, / · the whole of it · source /);
  assert.match(referenceOf({ ...whole, folder: undefined }).facts, /could not be fetched: read it at its source · the whole of it · source https:/);
  const voice: EditorRef = { kind: 'voice', provider: 'cartesia', service: 'Cartesia', id: 'db6b0ed5', name: 'Skylar', via: 'bobbyfilm', models: ['cartesia/sonic-3.6'], language: 'en-US', description: 'Friendly guide' };
  const v = referenceOf(voice);
  assert.deepEqual([v.id, v.owner, v.label, v.detail, v.card!.text], ['library:voice:cartesia/db6b0ed5', 'library', 'Skylar', 'Cartesia', ['Friendly guide']]);
  assert.match(v.facts, /^voice "Skylar" of Cartesia for voice-over, id `db6b0ed5` · speaks en-US · speak in it with `bobbyfilm get tts --via bobbyfilm --model cartesia\/sonic-3\.6 --voice db6b0ed5`/);
  assert.match(referenceOf({ ...voice, id: 'Aanya', provider: 'inworld', service: 'Inworld', name: 'Aanya', via: null, models: [] }).facts, /not connected: the person connects Inworld or bobbyfilm in Editor's Settings › Services first/);
});

test('pressed, each goes where it is, as the chat sent it before', () => {
  assert.deepEqual(commandOfOwn(file), { type: 'show-file', path: 'assets/image/logo.png' });
  assert.deepEqual(commandOfOwn({ kind: 'example', id: 'e', title: 'E', url: 'https://x' }), { type: 'show-examples', open: { kind: 'example', id: 'e' } });
  assert.deepEqual(commandOfOwn({ kind: 'voice', provider: 'p', service: 'P', id: 'v', name: 'V', via: null, models: [] }), { type: 'settings', section: 'providers' });
});
