import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoShots, features, splitShots } from './auto-shots.mjs';

const scene = Array.from({length:20}, (_,i) => ({ change:i===4 ? 95 : 1, face:i<4, texture:.2, bright:90 }));
test('shot count is bounded, cuts are ordered and never empty', () => {
  const cuts = splitShots(scene,10,.5,[],2,false);
  assert.deepEqual(cuts.map(c=>[c.start,c.end,c.role]), [[0,2,'person'],[2,10,'detail']]);
  assert.equal(splitShots(scene,10,.5,[[3,5]],1,true).length,1);
  assert.deepEqual(splitShots(scene,10,.5,[[3,5]],4,true).map(c=>c.end).at(-1),10);
  const gray = Buffer.alloc(192**2,70);
  assert.deepEqual(features(gray,gray,false), {face:false,change:0,texture:0,bright:70});
});
test('ignore a visual change inside speech, trim only verified quiet interiors', () => {
  const words = [{token:'One.',start:.5,end:3},{token:'Two.',start:5,end:9}];
  const cuts = splitShots(scene,10,.5,[[3.1,4.9]],4,true,words);
  assert.deepEqual(cuts.map(c=>[c.start,c.end]),[[0,3.38],[4.62,10]]);
  const gesture = scene.map((s,i)=>i===8 ? {...s,change:22} : s);
  assert.deepEqual(splitShots(gesture,10,.5,[[3.1,4.9]],4,true,words).map(c=>[c.start,c.end]),[[0,4],[4,10]]);
  assert.match(cuts[0].description,/One\./);
  assert.deepEqual(splitShots(scene,10,.5,[],4,true,words).map(c=>[c.start,c.end]),[[0,4],[4,10]]);
});
test('reject invalid batches and abort before decoding', async () => {
  const editor = {HttpError: Error, readable: (_root,p) => { if (p.includes('..')) throw Error('outside'); return p; }};
  for (const bad of [null,{}, {paths:[]},{paths:['clip.m3u8']},{paths:Array(33).fill('clip.mp4')},
    {paths:['a.mp4'],maxShots:65},{paths:['../a.mp4']},{paths:['ok.mp4',null]}]) {
    await assert.rejects(autoShots(editor,'.',bad,new AbortController().signal));
  }
  await assert.rejects(autoShots(editor,'.',{paths:['a.mov']},AbortSignal.abort()),{name:'AbortError'});
});

test('long silent footage: refine both coarse scene boundaries without requesting transcription', async t => {
  if (['ffmpeg','ffprobe'].some(tool=>spawnSync(tool,['-version'],{windowsHide:true}).status!==0)) return t.skip('needs FFmpeg');
  const root=mkdtempSync(join(tmpdir(),'bf-long-source-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const readable=(dir,name)=>join(dir,name);
  const common={windowsHide:true,timeout:90000};
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=160x90:d=400:r=2','-f','lavfi','-i','color=white:s=160x90:d=400:r=2','-f','lavfi','-i','color=blue:s=160x90:d=400:r=2','-f','lavfi','-i','anullsrc=r=16000:cl=mono:d=1200','-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-map','3:a','-c:a','aac','-c:v','libx264','-preset','veryfast','-threads','2',join(root,'long.mp4')],common);
  const result=await autoShots({readable,HttpError:Error},root,{paths:['long.mp4'],english:true},new AbortController().signal);
  assert.equal(result.shots.length,3);
  assert.equal(result.shots[0].start,0);assert.equal(result.shots.at(-1).end,1200);
  assert(Math.abs(result.shots[1].start-400)<.01);assert(Math.abs(result.shots[2].start-800)<.01);
  assert(result.warnings.some(w=>w.includes('15')));
});
