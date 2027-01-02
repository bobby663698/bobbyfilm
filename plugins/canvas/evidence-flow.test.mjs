import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {autoShots,features} from './auto-shots.mjs';
import {pictureRect,shotEvidence} from './evidence.mjs';

const size=192;
const ground=Buffer.alloc(size*size).map((_,i)=>{
  const x=i%size,y=Math.floor(i/size);
  return 60+((x*13+y*31+Math.floor(x/8)*Math.floor(y/7)*19)%97);
});
const local=offset=>ground.map((v,i)=>Math.abs((i%size)-offset)<20 && Math.abs(Math.floor(i/size)-90)<24?217:v);
const translated=shift=>ground.map((_,i)=>ground[i-(i%size)+((i%size+shift+size)%size)]);
const action=[62,70,78,86,94,102].map(local);
const pan=[0,4,8,12,16,20].map(translated);
const shake=[0,5,0,5,0,5].map(translated);
const analyze=(frames,step=.5,rect=pictureRect({width:192,height:192}))=>shotEvidence(
  {start:0,end:step*frames.length},
  {frames,rect,step,samples:frames.map((f,i)=>features(f,frames[i-1],false))},
);

test('partial movement, camera translation and reversals give distinct motion evidence',()=>{
  const a=analyze(action),b=analyze(pan),c=analyze(shake);
  assert.ok(a.flow.local>=.75 && a.flow.global===0 && a.flow.jitter===0);
  assert.ok(b.flow.global>=.75 && b.flow.local===0 && b.flow.jitter===0);
  assert.ok(c.flow.global>=.75 && c.flow.jitter>=.5);
  assert.ok(c.issues.some(i=>i.code==='shake'));
  assert.ok(!b.issues.some(i=>i.code==='shake'));
});

test('letterboxes, static frames and sparse sampling cannot manufacture action',()=>{
  const rect=pictureRect({width:108,height:192});
  const padded=shake.map(f=>f.map((v,i)=>i%size>=42&&i%size<150?ground[i]:v));
  assert.deepEqual(analyze(padded,.5,rect).flow,{pairs:5,local:0,global:0,jitter:0});
  assert.equal(analyze([ground],.5).flow.pairs,0);
  assert.equal(analyze(action,3).flow.pairs,0);
  const flash=ground.map(v=>v+40);
  assert.equal(analyze([ground,flash,ground]).flow.local,0);
});

test('FFmpeg scan compares actual detail footage, not paths, and returns no grey samples',async t=>{
  if(['ffmpeg','ffprobe'].some(exe=>spawnSync(exe,['-version'],{windowsHide:true}).status!==0))return t.skip('needs FFmpeg');
  const dir=mkdtempSync(join(tmpdir(),'bf-flow-'));
  const names=['main.mkv','action.mkv','near.mkv','shake.mkv','different.mkv'];
  t.after(()=>{for(const name of names)if(existsSync(join(dir,name)))unlinkSync(join(dir,name));rmdirSync(dir);});
  const similar=action.map(f=>f.map(v=>v+1));
  const changed=action.map(f=>f.map((v,i)=>i%size>62&&i%size<91&&Math.floor(i/size)>90?46:v));
  for(const [i,frames] of [action,action,similar,shake,changed].entries()){
    execFileSync('ffmpeg',['-v','error','-f','rawvideo','-pix_fmt','gray','-s','192x192','-r','2','-i','pipe:0',
      '-c:v','ffv1','-threads','1',join(dir,names[i])],{input:Buffer.concat(frames),windowsHide:true,timeout:30000});
  }
  const scan=await autoShots({readable:join,HttpError:Error},dir,
    {paths:names,maxShots:5,silentPaths:names.slice(1),evidence:true},new AbortController().signal);
  const [main,first,copy,bad,different]=scan.shots.map(s=>s.evidence);
  assert.equal(main.duplicate,undefined);
  assert.equal(first.duplicate,undefined);
  assert.ok(first.flow.local>=.75);
  assert.deepEqual(copy.duplicate,{path:'action.mkv',start:0});
  assert.equal(different.duplicate,undefined);
  assert.ok(bad.flow.jitter>=.5);
  assert.doesNotMatch(JSON.stringify(scan),/sketch|signature|fingerprint|image|Buffer|pixels/);
});
