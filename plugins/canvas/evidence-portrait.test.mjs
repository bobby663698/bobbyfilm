import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {autoShots,features} from './auto-shots.mjs';
import {pictureRect,shotEvidence} from './evidence.mjs';
import {attachPortraits} from './evidence-portrait.mjs';

test('evidence carries time, face visibility, occlusion and local changes but no portraits',()=>{
  const size=192;
  const base=Buffer.alloc(size*size).map((_,i)=>60+((i*13+Math.floor(i/size)*31)%97));
  const frames=[60,60,80,100,100].map(offset=>base.map((v,i)=>
    Math.abs((i%size)-offset)<20&&Math.abs(Math.floor(i/size)-90)<24?217:v));
  const context={frames,rect:pictureRect({width:192,height:192}),step:.5,
    boxes:[[],[[40,130,35,36]],[],[],[]],samples:frames.map((f,i)=>features(f,frames[i-1],i===1))};
  const cut={start:0,end:2.5};
  assert.equal(shotEvidence(cut,context).track,undefined);
  const {track}=shotEvidence(cut,{...context,director:true});
  assert.equal(track.faceChecked,true);
  assert.equal(track.frames[1].at,.5);
  assert.equal(track.frames[1].face,true);
  assert.ok(track.frames[1].blocked.includes('bottom'));
  assert.equal(track.frames[2].motion,'local');
  assert.equal(track.frames[4].motion,'still');
  assert.equal(shotEvidence(cut,{...context,boxes:null,director:true}).track.faceChecked,false);
  const idle=Array.from({length:8},()=>base);
  const freeze=shotEvidence({start:0,end:4},{...context,frames:idle,director:true,boxes:null,
    samples:idle.map((f,i)=>features(f,idle[i-1],false))});
  assert.ok(freeze.track.frames.every(f=>f.risk==='freeze'));
  assert.doesNotMatch(JSON.stringify(track),/image|Buffer|pixels|boxes|mask/);
});

test('the trusted bundled model runs locally and only coarse measurements are returned',async t=>{
  if(['ffmpeg','ffprobe'].some(exe=>spawnSync(exe,['-version'],{windowsHide:true}).status!==0))return t.skip('needs FFmpeg');
  const dir=mkdtempSync(join(tmpdir(),'bf-portrait-'));
  const file=join(dir,'shot.mkv');
  t.after(()=>{if(existsSync(file))unlinkSync(file);rmdirSync(dir);});
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x192:rate=8:duration=2',
    '-c:v','ffv1','-threads','1',file],{windowsHide:true,timeout:30000});
  const editor={readable:join,HttpError:Error};
  const scan=extra=>autoShots(editor,dir,{paths:['shot.mkv'],maxShots:1,evidence:true,...extra},new AbortController().signal);
  const base=await scan({});
  assert.equal(base.shots[0].evidence.track,undefined);
  const result=await scan({visualDirector:true});
  const frames=result.shots[0].evidence.track.frames;
  const checked=frames.filter(f=>f.portrait!=null);
  assert.ok(checked.length>0&&checked.length<=3,JSON.stringify(result.warnings));
  assert.ok(checked.every(f=>f.portrait>=0&&f.portrait<=1));
  assert.doesNotMatch(JSON.stringify(result),/image|Buffer|pixels|boxes|mask|rgb|onnx|https?:/);
});

test('cancelled inference never starts a worker',async()=>{
  await assert.rejects(attachPortraits([],AbortSignal.abort()),{name:'AbortError'});
});
