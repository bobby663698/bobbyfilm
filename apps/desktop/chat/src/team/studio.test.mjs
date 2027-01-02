import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, directionOf, directionStages, interpret, intentConflict, preference, remember } from './direction.ts';
import { inspect, validRecords } from './dispatch.ts';
import { inspectCaptions, projectIssues, verifyLayers } from './quality.ts';
import { propose } from './proposal.ts';

const direction={...defaults,english:true,details:['close.mp4'],tags:{'main.mov':'#A','close.mp4':'#A 拉链'}};
const input={direction,english:true,role:'control',mode:'plan',text:'',sources:[{path:'main.mov'},{path:'close.mp4'}]};
const words='Look um the zipper opens smoothly'.split(' ').map((token,i)=>({token,start:i*.5,end:i*.5+.3}));
const main={path:'main.mov',start:0,end:4,words,role:'person',description:'',
  evidence:{audio:true,captionZone:'bottom',motion:0,issues:[]}};
const detail={path:'close.mp4',start:1,end:4,role:'detail',description:'',
  evidence:{audio:false,captionZone:'top',motion:1,issues:[{at:1.3,code:'face-caption',message:'face'}]}};

test('the production role cannot override read-only or approval instructions',()=>{
  for(const text of ['只检查字幕','别动我的时间线','不要改工程','do not edit the timeline','审核一下，只读']){
    assert.equal(interpret(text,defaults).mode,'check',text);
    assert.ok(intentConflict({...input,text,role:'production',mode:'single'}));
    assert.equal(intentConflict({...input,text,mode:'check'}),'');
  }
  assert.ok(intentConflict({...input,text:'先给方案',mode:'auto'}));
  assert.equal(intentConflict({...input,text:'先给方案'}),'');
});

test('negative directions override saved settings and are checked again at execution',()=>{
  const active={...direction,cleanup:'tight',motion:true,sound:{path:'ping.wav'}};
  for(const text of ['别删重复','不用删除口头禅','别自动去重','保留所有停顿','do not trim']){
    assert.equal(interpret(text,active).style.cleanup,'keep',text);
    assert.ok(intentConflict({...input,direction:active,text}));
  }
  const off=interpret('不加字幕，不用动效，不用特写，别加音效',active);
  assert.deepEqual([off.style.english,off.style.motion,off.noDetails,off.noSound],[false,false,true,true]);
  for (const text of ['不要加字幕','别加转场','不加音效','不加特写',"don't add captions"])
    assert.ok(intentConflict({...input,text,direction:active}),text);
  const set=interpret('先出方案，去掉重复口播，英文字幕加粗靠上，加动效',defaults);
  assert.deepEqual(set.style,{english:true,cleanup:'tight',zone:'top',captions:'bold',motion:true});
});

test('stage selection respects role boundaries and the available sources',()=>{
  assert.deepEqual(directionStages(input).map(s=>s.action),['brief','inventory','scan','speech','match','decide','append','verify']);
  assert.deepEqual(directionStages({...input,mode:'check'}),[{role:'review',action:'verify'}]);
  const plan=directionStages({...input,role:'editorial',mode:'single',english:false,direction:{...direction,details:[]}});
  assert.deepEqual(plan,[{role:'editorial',action:'scan'},{role:'editorial',action:'decide'}]);
  assert.throws(()=>directionOf({...input,sources:input.sources.slice(0,1)}));
  assert.throws(()=>directionOf({...input,sources:input.sources.slice(1)}));
});

test('only style settings survive preference save and raw previews never return from history',()=>{
  const db=new Map();
  const store={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
  remember(store,{...direction,notes:'secret',sound:{path:'private.wav'}});
  assert.deepEqual(preference(store),{...defaults,english:true});
  assert.doesNotMatch([...db.values()][0],/private|secret|\.mp4|#A/);
  remember(store,null);
  assert.equal(preference(store),null);
  assert.equal(preference({getItem:()=>'{'}),null);
  const row={id:'1',project:'test',input,created:'now',status:'done',total:8,steps:[],warnings:[],review:{excerpt:'private'}};
  assert.equal(validRecords([row])[0].review,undefined);
  assert.equal(validRecords([{...row,summary:{issues:[{}]}}]).length,0);
});

test('a confirmed trim shifts the detail in the plan and blocking it recomputes caption clearance',()=>{
  const p=propose([main,detail],direction);
  assert.equal(p.review.zone,'top');
  assert.equal(p.overlays.length,1);
  assert.equal(p.review.selected.length,0);
  const t=propose([main,detail],direction,[p.review.cuts[0].id]);
  assert.ok(t.overlays[0].at<p.overlays[0].at);
  assert.equal(t.review.duration,3.7);
  const b=propose([main,detail],direction,t.review.selected,[t.overlays[0].id]);
  assert.equal(b.overlays.length,0);
  assert.equal(b.review.zone,'bottom');
  const keep=propose([main,detail],{...direction,cleanup:'keep'});
  assert.equal(keep.review.cuts.length,0);
  assert.equal(keep.review.duration,4);
  assert.throws(()=>propose([main,detail],direction,['stale-id']));
});

test('each cue is verified against its own retained words after timeline translation',()=>{
  const expected={shots:[{...main,words:words.slice(0,2)}],at:4};
  const file={src:'a.vtt',text:'WEBVTT\n\n00:00:04.000 --> 00:00:04.800\nLook um\n'};
  assert.deepEqual(inspectCaptions(file,expected),{count:1,issues:[]});
  assert.throws(()=>inspectCaptions({...file,text:file.text.replace('Look','Book')},expected));
  const shifted=inspectCaptions({...file,text:file.text.replace('04.800','05.800')},expected);
  assert.ok(shifted.issues.some(i=>i.code==='sync'));
  assert.throws(()=>inspectCaptions({...file,text:file.text.replace('04.000','03.900')},expected));
});

test('unexpected mutes, retiming, hidden or disabled clips and inverted layers stop verification',()=>{
  const clip={src:main.path,at:8,time:[0,4]};
  const overlay={src:detail.path,at:9,time:[1,3],volume:0,cover:true,motion:true};
  const sound={src:'hit.wav',at:9,time:[0,.3],volume:.12};
  const state={rev:'next',problems:[],tracks:[{clips:[sound]},{clips:[overlay]},{clips:[clip]}]};
  const check=s=>{
    inspect(s,{shots:[main],at:8,before:'old'});
    verifyLayers(s,8,[{path:detail.path,at:1,start:1,end:3}],'hit.wav',[main],true);
  };
  check(state);
  for (const [track,props] of [[0,{volume:1}],[1,{disabled:true}],[1,{motion:false}],[1,{volume:1}],[2,{reverse:true}],[2,{speed:2}],[2,{volume:0}]]){
    const copy=structuredClone(state);
    Object.assign(copy.tracks[track].clips[0],props);
    assert.throws(()=>check(copy));
  }
  for(const [track,props] of [[0,{muted:true}],[1,{hidden:true}],[2,{muted:true}]]){
    const copy=structuredClone(state);
    Object.assign(copy.tracks[track],props);
    assert.throws(()=>check(copy));
  }
  assert.throws(()=>check({...state,tracks:state.tracks.toReversed()}));
});

test('repeated source use maps to each timeline occurrence without inventing speed-adjusted timestamps',()=>{
  const scan={...main,evidence:{issues:[{at:2,code:'peak'},{at:2.5,code:'blur'}]}};
  const clip={src:main.path,at:10,time:[1,3]};
  const state={tracks:[{clips:[clip,{...clip,at:20,volume:0},{...clip,at:40,speed:2,volume:0}]}]};
  assert.deepEqual(projectIssues(state,[scan]).map(i=>i.timeline),[11,11.5,21.5,undefined]);
});
