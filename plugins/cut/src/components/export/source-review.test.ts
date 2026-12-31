import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineBlock } from '@bobbyfilm/film/page';
import { sourceLocation, reviewBlockAt } from './source-review.ts';

const src = 'assets/A.mp4';
const clip = {id:'wanted',src,at:4,time:[10,14] as [number,number]};
const film = {tracks:[{clips:[{...clip,id:'audio',sound:true as const},clip]}]};
const target = {projectId:'one', rev:'r1', clipId:'wanted', src, atMs:5200, sourceMs:11200};
const video:TimelineBlock = {title:'A',id:'v1',kind:'video',clipId:'wanted',src,startMs:4000,endMs:8000,inMs:10000};
const audio:TimelineBlock = {...video,id:'voice1',kind:'voice',clipId:'audio'};
const overlay:TimelineBlock = {...video,id:'v2',clipId:'overlay',src:'assets/B.mp4'};

test('a source finding resolves the same trimmed video even underneath other layers and its own audio',()=>{
  const point=sourceLocation('one','r1',film,src,11.2);
  assert.deepEqual(point,target);
  assert.equal(reviewBlockAt([audio,overlay,video],5200,'one','r1',point!),video);
  assert.equal(reviewBlockAt([audio,overlay,video],5200,'one','r1'),null);
  assert.equal(reviewBlockAt([audio,video],5200,'one','r1'),null);
  assert.equal(reviewBlockAt([video],5200,'one','r1'),video);
  assert.equal(reviewBlockAt([video],8000,'one','r1'),null);
});

test('never fall back to another layer, a moved clip, or a stale revision',()=>{
  for (const stale of [{...target,projectId:'two'},{...target,rev:'r2'},{...target,clipId:'other'},{...target,src:'assets/B.mp4'},{...target,sourceMs:10000}])
    assert.equal(reviewBlockAt([audio,video],5200,'one','r1',stale),null);
  for(const mismatch of [{off:true},{disabled:true},{speed:1.5},{reverse:true},{startMs:3800},{endMs:5200},{inMs:9900}])
    assert.equal(reviewBlockAt([overlay,{...video,...mismatch}],5200,'one','r1',target),null);
  assert.equal(reviewBlockAt([overlay],5200,'one','r1',target),null);
});

test('reject repeated, retimed or hidden source use and honour the open end of a trim',()=>{
  assert.equal(sourceLocation('one','r1',film,src,14),null);
  assert.equal(sourceLocation('one','r1',film,src,10)?.atMs,4000);
  assert.equal(sourceLocation('one','r1',{tracks:[{clips:[clip,{...clip,id:'repeat',at:14}]}]},src,11),null);
  assert.equal(sourceLocation('one','r1',{tracks:[{clips:[clip],hidden:true}]},src,11),null);
  for(const changed of [{speed:2},{reverse:true as const},{disabled:true as const},{attrs:{'data-speed-ramp':'linear'}}])
    assert.equal(sourceLocation('one','r1',{tracks:[{clips:[{...clip,...changed}]}]},src,11),null);
});

