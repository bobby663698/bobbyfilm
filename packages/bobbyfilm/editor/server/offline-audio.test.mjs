import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import local from './providers/local.mjs';
import { audioPaths, audioVoices, offlineAudio } from './offline-audio.mjs';
import { privateVoiceAlias, routeVoice } from './voice-route.mjs';

test('offline voice identifiers cannot fall through to another speech service', () => {
  for (const voice of ['af_heart','af_bella']) {
    assert.equal(privateVoiceAlias(voice, [{uid:'private',name:voice.replace('_',' ')}]),voice);
    const routed = routeVoice({ voice, provider:{id:'other',name:'other'}, model:'remote', named:true, offered:[], voices:[] });
    assert.equal(routed.service,'local');
    assert.ok(routed.refuse);
  }
});

test('local audio is opt-in, lists only installed voices and rejects unexpected input before spawning', async t => {
  const dir = mkdtempSync(join(tmpdir(),'offline-audio-'));
  const was = process.env.BOBBYFILM_OFFLINE_AUDIO;
  t.after(async () => {
    if (was === undefined) delete process.env.BOBBYFILM_OFFLINE_AUDIO;
    else process.env.BOBBYFILM_OFFLINE_AUDIO=was;
    rmSync(dir,{recursive:true,force:true});
    await local.refresh();
  });
  process.env.BOBBYFILM_OFFLINE_AUDIO='relative.json';
  assert.equal(audioPaths(),null);
  process.env.BOBBYFILM_OFFLINE_AUDIO=join(dir,'config.json');
  const root=join(dir,'model');
  mkdirSync(root);
  const paths = Object.fromEntries(['python','runtime','kokoro','whisper','espeakData','espeakLibrary'].map(k=>[k,root]));
  writeFileSync(process.env.BOBBYFILM_OFFLINE_AUDIO,JSON.stringify(paths));
  assert.deepEqual(audioVoices(),[]);
  for(const file of ['model.onnx','af_heart.bin','model.bin','tokenizer.json','config.json']) writeFileSync(join(root,file),'');
  await local.refresh();
  assert.ok(local.verbs.includes('tts'));
  assert.deepEqual(local.libraryVoices().map(v=>v.id),['af_heart']);
  assert.deepEqual((await local.run('voice',{},{})).receipt.voices.map(v=>v.voiceId),['af_heart']);
  const signal = new AbortController().signal;
  assert.throws(()=>offlineAudio(dir,signal,{op:'tts',voice:'../x',text:'a'}),/voice/);
  assert.throws(()=>offlineAudio(dir,signal,{op:'tts',voice:'af_heart',text:'x'.repeat(4001)}),/4000/);
  await assert.rejects(local.run('tts',{}, {model:'faster-whisper-tiny.en'}),/unavailable/);
});
