import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {autoShots,features} from './auto-shots.mjs';
import {audioEvidence,peakFilter,pictureRect,shotEvidence} from './evidence.mjs';
import {matchReferences} from './evidence-match.mjs';

const gray=level=>Buffer.alloc(192*192,level);
const detail=gray(0).map((_,i)=>((i%192>>2)+(i/192>>2))%2?36:178);
const square=pictureRect({width:200,height:200});
const context=(frames,boxes)=>({frames,rect:square,boxes,step:.5,
  samples:frames.map((frame,i)=>features(frame,frames[i-1],!!boxes?.[i]?.length))});

test('phone rotation, dim area and face avoidance refer to the picture, not square padding',()=>{
  const rect=pictureRect({width:1920,height:1080,side_data_list:[{rotation:-90}]});
  assert.deepEqual(rect,{x:42,y:0,width:108,height:192});
  const photo=gray(0).map((_,i)=>i%192>=42 && i%192<150?55:0);
  const data=shotEvidence({start:0,end:1},{...context([photo,photo],[[[62,145,22,22]],[]]),rect});
  assert.equal(data.brightness,55);
  assert.equal(data.faceRatio,.5);
  assert.equal(data.captionZone,'top');
  assert(data.issues.some(i=>i.code==='face-caption' && i.at===0));
  assert.equal(data.audio,false);
  assert(!('peakDb'in data));
  assert(!('offsetMs'in data));
});


test('when every subtitle band intersects a face, prefer least overlap and time it precisely',()=>{
  const frames=Array(6).fill(detail), top=[55,20,31,32], bottom=[55,132,30,26], middle=[62,82,26,24];
  const boxes=[[bottom],[bottom],[bottom],[top],[top],[middle]];
  const result=shotEvidence({start:0,end:3},context(frames,boxes));
  assert.equal(result.captionZone,'middle');
  assert(result.issues.some(i=>i.code==='caption-risk'&&i.at===2.5));
  assert(result.issues.some(i=>i.code==='face-caption'&&i.at===0));
});

test('issues stay on their own shot with sparse sampling reported honestly',()=>{
  const base=context([gray(4),gray(245),gray(18),gray(66),...Array(6).fill(detail)]);
  const first=shotEvidence({start:0,end:1},base);
  assert.equal(first.samples,2);
  assert(first.issues.some(i=>i.code==='black'&&i.at===0));
  assert(first.issues.some(i=>i.code==='bright'&&i.at===.5));
  assert(first.issues.some(i=>i.code==='motion'));
  const next=shotEvidence({start:1,end:5},base);
  assert(next.issues.every(i=>i.at>=1 && i.at<5));
  assert(next.issues.some(i=>i.code==='dark'&&i.at===1));
  assert(next.issues.some(i=>i.code==='blur'&&i.at===1.5));
  assert(next.issues.some(i=>i.code==='freeze'&&i.at===2));
  const sparse=shotEvidence({start:2,end:3},{...base,step:4});
  assert.equal(sparse.samples,0);
  assert.deepEqual(sparse.issues.map(i=>i.code),['sparse']);
});

test('audio windows, shifts and silence are measured on the source clock',()=>{
  const text=[
    '[Parsed_ametadata_3 @ x] frame:0 pts:0 pts_time:0.5',
    '[Parsed_ametadata_3 @ x] lavfi.astats.Overall.Peak_level=-7.500000',
    '[Parsed_ametadata_3 @ x] frame:1 pts:9 pts_time:2.25',
    '[Parsed_ametadata_3 @ x] lavfi.astats.Overall.Peak_level=-0.100000',
    '[silencedetect @ x] silence_end: 5.25 | silence_duration: 2.2',
    '[Parsed_ametadata_3 @ x] frame:2 pts:11 pts_time:3.5',
    '[Parsed_ametadata_3 @ x] lavfi.astats.Overall.Peak_level=-inf',
  ].join('\n');
  const sound=audioEvidence(text,{start_time:2.25},{start_time:2.45},{start_time:2});
  assert.equal(sound.offsetMs,200);
  const data={...context(Array(10).fill(detail)),sound};
  const a=shotEvidence({start:0,end:2},data);
  const b=shotEvidence({start:2,end:5},data);
  assert.equal(a.peakDb,-7.5);
  assert.equal(b.peakDb,-.1);
  assert.equal(a.offsetMs,200);
  assert(b.issues.some(i=>i.code==='silence' && i.at===2.8));
  assert(b.issues.some(i=>i.code==='peak' && i.at===2));
  assert(!a.issues.some(i=>i.code==='peak'));
  assert(!('offsetMs'in shotEvidence({start:2,end:5},{...data,sound:audioEvidence('',{},{},{})})));
  assert.match(peakFilter({sample_rate:16000},21600),/n=115200/);
});

test('unselected detail path is rejected before any media can be read',async()=>{
  let reads=0;
  const editor={readable(){reads++},HttpError:Error};
  for(const silentPaths of [['../no.mov'],'yes',null,['other.mov'],[false],['main.mp4','main.mp4']]) {
    await assert.rejects(autoShots(editor,'.',{paths:['main.mp4'],evidence:true,silentPaths},new AbortController().signal));
  }
  assert.equal(reads,0);
});

test('the strongest geometric match is attached only to a main frame',async()=>{
  const a={path:'a.mov',evidence:{}},b={path:'b.mov',evidence:{}};
  const frames=[a,a,b,b].map((shot,i)=>({shot,image:detail,at:i}));
  await matchReferences(frames,['b.mov'],async()=>Buffer.from('[[17,2],[0,-1]]'));
  assert.equal(a.evidence.reference,undefined);
  await matchReferences(frames,['b.mov'],async()=>Buffer.from('[[25,2],[56,3]]'));
  assert.deepEqual(a.evidence.reference,{path:'b.mov',at:3,inliers:56});
  assert.equal(b.evidence.reference,undefined);
});

test('local FFmpeg integration preserves plain requests and skips ASR only on designated detail clips',async t=>{
  if(['ffmpeg','ffprobe'].some(tool=>spawnSync(tool,['-version'],{windowsHide:true}).status!==0)) return t.skip('needs FFmpeg');
  const dir=mkdtempSync(join(tmpdir(),'bf-evidence-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const file=join(dir,'source.mp4');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=128x96:d=3:r=12','-f','lavfi','-i',
    'sine=frequency=440:sample_rate=16000:d=3','-af','volume=0:enable=gte(t\\,1)','-c:a','aac','-c:v','libx264','-threads','1',file],
    {windowsHide:true,timeout:30000});
  let calls=0;
  const editor={readable:()=>file,HttpError:Error,offlineWords:async()=>{calls++;return {words:[{start:0,end:.3,token:'a'},{start:.5,end:1,token:'b'}]}}};
  const scan=body=>autoShots(editor,dir,{paths:['main.mp4'],...body},new AbortController().signal);
  const plain=await scan({});
  assert(!('evidence'in plain.shots[0]));
  const result=await scan({paths:['main.mp4','detail.mp4'],silentPaths:['detail.mp4'],evidence:true,english:true,maxShots:2});
  assert.equal(calls,1);
  assert.equal(result.shots.length,2);
  assert.equal(result.shots[0].words.length,2);
  assert(!('words'in result.shots[1]));
  for(const {evidence:s} of result.shots) {
    assert.equal(s.audio,true);assert(s.peakDb<0);
    assert(s.issues.some(i=>i.code==='black'));
    assert(s.issues.some(i=>i.code==='silence'));
    assert(!s.reference);
  }
});
