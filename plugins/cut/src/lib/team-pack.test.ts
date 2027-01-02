import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, filmHtml, readFilmFile } from '@bobbyfilm/film';
import { readVtt, cueLayout, cuePlain, cueRule, type TimelineTrack } from '@bobbyfilm/film/page';
import type { TeamRequest } from 'bobbyfilm/editor';
import { checkTransfer } from '../../../../packages/bobbyfilm/editor/ui/src/lib/team-cut.ts';
import { draftVtt } from './canvas-captions.ts';
import { canvasSequence } from './canvas-sequence.ts';
import { teamLayers, teamMedia } from './team-pack.ts';

const video = {path:'assets/talk.MOV',kind:'video' as const,size:300,mtimeMs:11,durationMs:5000,missing:false};
const detail = {...video,path:'assets/detail.mp4'};
const sound = {...video,kind:'audio' as const,path:'assets/soft.wav',durationMs:3300};
const words = 'Open the bag. Check the inside pocket and the zip.'.split(' ').map((token,i)=>({
  token,start:(1000+i*240)/1000,end:(1220+i*240)/1000,
}));
const shot = {path:video.path,start:1,end:4,role:'person',description:'',words};
const style = {captions:'clean' as const,zone:'bottom' as const,motion:true,sound:sound.path};
const request:TeamRequest = {rev:'v1',sources:[video,detail],shots:[shot],captions:true,follow:true,soundSource:sound,styling:style,
  overlays:[{path:detail.path,at:0.4,start:1.6,end:2.1},{path:detail.path,at:1.6,start:2.8,end:4.2}]};
const tracks = [{docIndex:0,lane:'video',role:'video',blocks:[{endMs:2000}]},
  {docIndex:1,lane:'bed',role:'audio',locked:true,blocks:[{endMs:5046}]}] as TimelineTrack[];
const film = {stage:{w:540,h:960},tracks:[{clips:[{src:'assets/old.mp4',id:'old',time:[0,2]}]},
  {locked:true,clips:[{src:'assets/bed.mp3',id:'bed',time:[0,5.046]}]}]};
const run = (req:TeamRequest) => checkTransfer(req,'v1',[video,detail],[sound]);

test('project snapshot exposes paths for eligible video and audio lists only, without preview URLs',()=>{
  const media=teamMedia([{...video,url:'preview:local'},{...detail,link:{missing:true}},sound,{...detail,kind:'image'}] as never);
  assert.equal(media.sources.length,2);
  assert.equal(media.sounds.length,1);
  assert.equal(media.sources[1]!.missing,true);
  assert.equal(media.sounds[0]!.path,sound.path);
  assert.equal(JSON.stringify(media).includes('preview:local'),false);
});

test('full Film round trip keeps the voice, exact placement and duration and does not modify a locked track',()=>{
  run(request);
  const plan=canvasSequence([video],tracks,film.stage,[shot]);
  assert.ok('ops' in plan);
  const extra=teamLayers(plan.ops,request);
  const text=draftVtt(plan.ops,[{...shot,mtimeMs:11}],style);
  assert.ok(text);
  const cues=readVtt(text).cues;
  assert.equal(cues[0]!.start,5.046);
  assert.ok(cues.at(-1)!.end<=8.046);
  const ops=[...plan.ops,...extra,{op:'captions',at:0,captions:{src:'captions/speech.vtt',kind:'captions'}}];
  const parsed=readFilmFile(filmHtml(applyOps(structuredClone(film) as never,ops as never)));
  assert.deepEqual(parsed.problems,[]);
  const [caption,fx,details,main,locked]=parsed.value!.tracks;
  assert.equal(caption!.captions!.src,'captions/speech.vtt');
  assert.equal(main!.clips[0]!.src,'assets/old.mp4');
  assert.deepEqual(locked,film.tracks[1]);
  const talking=main!.clips[1]!;
  assert.deepEqual([talking.at,talking.time,talking.volume,talking.overrides],[5.046,[1,4],undefined,undefined]);
  assert.deepEqual(details!.clips.map(c=>[c.src,c.at,c.time,c.volume,c.style]),[
    [detail.path,5.446,[1.6,2.1],0,'object-fit: cover'],[detail.path,6.646,[2.8,4.2],0,'object-fit: cover'],
  ]);
  assert.deepEqual(details!.clips[0]!.overrides,[{fade:[.125,.125]}]);
  const accent=fx!.clips[0]!;
  assert.deepEqual([accent.src,accent.at,accent.time,accent.volume],[sound.path,5.446,[0,2],0.12]);
  assert.equal(fx!.clips.length,1);
});

test('independent audio is optional, starts at the first cutaway and cannot overrun the programme',()=>{
  const plan=canvasSequence([video],[],null,[shot]);
  assert.ok('ops' in plan);
  assert.deepEqual(teamLayers(plan.ops,{...request,styling:undefined,overlays:undefined}),[]);
  const silent=teamLayers(plan.ops,{...request,styling:{...style,sound:undefined,motion:false}});
  assert.equal(silent.length,2);
  assert.ok(silent.every(op=>op.op==='insert' && op.clip?.volume===0 && !op.clip.overrides));
  const tail={...request,overlays:[{path:detail.path,at:2.7,start:.1,end:.4}]};
  run(tail);
  const cue=teamLayers(plan.ops,tail)[1]!;
  assert.ok(cue.op==='insert');
  assert.deepEqual(cue.clip!.time,[0,.3]);
  assert.equal(cue.at,2.7);
  assert.throws(()=>teamLayers([],request));
  assert.throws(()=>teamLayers(plan.ops,{...request,shots:[{...shot,end:3.9}]}));
});

test('detail overlays and accents require current snapshots, positive ranges and non-overlapping positions',()=>{
  assert.throws(()=>run({...request,sources:[video]}));
  for(const diff of [{missing:true},{mtimeMs:12},{size:8},{durationMs:1003}]) {
    assert.throws(()=>checkTransfer(request,'v1',[video,{...detail,...diff}],[sound]));
    assert.throws(()=>checkTransfer(request,'v1',[video,detail],[{...sound,...diff}]));
  }
  assert.throws(()=>run({...request,soundSource:undefined}));
  assert.throws(()=>run({...request,styling:{...style,sound:video.path}}));
  for(const diff of [{start:-1},{end:6},{at:2.7},{at:NaN},{at:1.3},{at:-1},{end:1.6},{path:sound.path}])
    assert.throws(()=>run({...request,overlays:[{...request.overlays![0]!,...diff},request.overlays![1]!]}));
  assert.throws(()=>run({...request,styling:{...style,zone:'invalid' as never}}));
});

test('English captions keep source text and clock with editable presets, safe text and controlled positions',()=>{
  const plan=canvasSequence([video],[],null,[shot]);
  assert.ok('ops' in plan);
  const variants=[['classic','top',16],['bold','middle',50],['clean','bottom',78]] as const;
  for(const [captions,zone,top] of variants) {
    const text=draftVtt(plan.ops,[{...shot,mtimeMs:11}],{captions,zone,motion:captions==='bold'});
    assert.ok(text);
    const vtt=readVtt(text);
    assert.equal(vtt.cues.map(c=>cuePlain(c.text)).join(' ').replace(/\s+/g,' '),words.map(w=>w.token).join(' '));
    assert.equal(vtt.cues[0]!.start,0);
    assert.equal(vtt.cues.at(-1)!.end,2.38);
    assert.ok(vtt.cues.every(c=>cueLayout(c.settings).top===top));
    assert.ok(vtt.cues.some(c=>c.text.includes('\n')));
    assert.ok(vtt.cues.every(c=>c.text.split('\n').length<=2));
    assert.equal(cueRule(vtt,'::cue')['--in'],captions==='bold'?'bfTeamRise':undefined);
  }
  assert.equal(draftVtt(plan.ops,[{...shot,mtimeMs:11,words:[]}],style),null);
  const text=draftVtt(plan.ops,[{...shot,mtimeMs:11,words:[{token:'<b> & </b>',start:1,end:1.9}]}],style);
  assert.match(text!,/&lt;b&gt; &amp; &lt;\/b&gt;/);
});

test('use a newly probed accent duration only after identity validation, then pin it during caption creation',()=>{
  const pending={...request,soundSource:{...sound,durationMs:undefined}};
  const resolved=run(pending);
  assert.equal(resolved.soundSource?.durationMs,sound.durationMs);
  assert.equal(pending.soundSource.durationMs,undefined);
  const plan=canvasSequence([video],[],null,[shot]);
  assert.ok('ops' in plan);
  const accent=teamLayers(plan.ops,resolved).at(-1)!;
  assert.ok(accent.op==='insert');
  assert.deepEqual(accent.clip?.time,[0,2]);
  assert.throws(()=>checkTransfer(pending,'v1',[video,detail],[{...sound,mtimeMs:12}]));
  assert.throws(()=>checkTransfer(resolved,'v1',[video,detail],[{...sound,durationMs:555}]));
  assert.throws(()=>checkTransfer(pending,'v1',[video,detail],[pending.soundSource]));
});
