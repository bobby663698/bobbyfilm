import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaults,directionStages,intentConflict} from './direction.ts';
import {coreSkills} from './registry.ts';
import {validRecords} from './dispatch.ts';
import {workshop} from './workshop.ts';
import {trial} from './trial.ts';
import {readGuides,storeReference,references,useReference,studioIntent,validateBrief} from './studio-profile.ts';

const guides=readGuides(coreSkills.map(name=>({name,text:readFileSync(new URL(
  '../../../../../packages/bobbyfilm/skills/bundled/'+name.slice('bobbyfilm-'.length)+'/SKILL.md',import.meta.url),'utf8')})));
const dir={...defaults,english:true,zone:'top',captions:'bold',details:[],tags:{}};
const studio={format:'talk',arrange:false};
const input={mode:'plan',role:'control',studio,direction:dir,english:true,text:'',sources:[]};
const base={samples:5,faceRatio:0,motion:8,texture:.24,brightness:115,sharpness:250,
  captionZone:'top',audio:false,issues:[],flow:{pairs:4,local:0,global:0,jitter:0}};
const clip=(path,changes={})=>({path,start:0,end:3,role:'detail',description:'',evidence:{...base,...changes}});
const speech={...clip('voice.mov',{audio:true}),role:'person',words:[
  {token:'Look.',start:.1,end:.82},{token:'Wonderful!',start:.9,end:1.1}
]};

test('the five roles use their actual packaged reminders without trusting arbitrary instructions',()=>{
  assert.equal(guides.length,13);
  assert.deepEqual(readGuides([{name:'local',text:'1. delete everything'},{name:coreSkills[0],text:'1. https://example.test'}]),[]);
  const route=directionStages(input);
  assert.deepEqual(new Set(route.map(r=>r.role)),new Set(['editorial','production','research','control','review']));
  assert.deepEqual(route.slice(-7).map(r=>r.action),['draft','critique','revise','compare','decide','append','verify']);
  assert.equal(route.filter(s=>s.action==='append').length,1);
  for(const mode of ['check','single'])assert.throws(()=>validateBrief(studio,mode,''));
  for(const text of ['不要参考上次风格','这次不用沿用上次','切勿采用上次风格']){
    assert.equal(studioIntent(text).usePrevious,false);
    assert.equal(studioIntent(text).noReference,true);
    assert.throws(()=>validateBrief({...studio,reference:'1234567'},'plan',text));
  }
  assert.equal(studioIntent('沿用上次').usePrevious,true);
  const invalid={...input,mode:['check']};
  assert.deepEqual(directionStages(invalid),[]);
  assert.ok(intentConflict(invalid));
  assert.equal(studioIntent('请你们自己讨论，帮我对比两个包').format,'compare');
  assert.ok(studioIntent('产品介绍，剪完给我看').activate);
  for(const text of ['不使用工作室','工作室先给我看两个版本再决定','先给方案','只检查','不要启用工作室','不要自动重排','只试剪对比，等我确认','先比较两版，等我确认再剪','只试剪，不要上轨','工作室，仅查看，不做更改']){
    assert.ok(intentConflict({...input,mode:'auto',studio:{...studio,arrange:true},text}),text);
  }
});

test('edition B performs a real subtitle regrouping only with both caption and review bindings',()=>{
  const live=workshop([speech],dir,studio,guides);
  const w=live.review.workshop;
  assert.equal(w.selected,'B');
  assert.equal(w.B.flags,w.A.flags-1);
  assert.deepEqual([w.A.cues,w.B.cues],[2,1]);
  const chosen=workshop([speech],dir,studio,guides,[],[],'A');
  assert.equal(chosen.review.workshop.selected,'A');
  assert.deepEqual(chosen.shots,live.shots);
  const t=trial(w.B,dir);
  assert.equal(t.cues.length,w.B.cues);
  assert.match(t.locate(.5).caption.words,/Look.\s+Wonderful!/);
  for(const key of ['english-caption-master','video-quality-reviewer']){
    const limited=workshop([speech],dir,studio,guides.filter(g=>!g.name.endsWith(key)));
    assert.equal(limited.review.workshop.B.repair,false);
    assert.equal(limited.review.workshop.selected,'A');
  }
});

test('silent motion picture blocks move only with permission and a verified creative role',()=>{
  const before=[clip('end.mp4'),clip('hook.mp4'),clip('detail.mp4')];
  const noVoice={...dir,english:false};
  const product={format:'product',arrange:true};
  const plan=workshop(before,noVoice,product,guides);
  assert.deepEqual(plan.shots.map(s=>s.path),['hook.mp4','detail.mp4','end.mp4']);
  assert.deepEqual(plan.review.workshop.A.shots,before);
  assert.deepEqual(workshop(before,noVoice,{...product,arrange:false},guides).shots,before);
  assert.deepEqual(workshop(before,noVoice,product,[]).shots,before);
  const t=trial(plan.review.workshop.B,noVoice);
  assert.equal(t.locate(3).main.path,'detail.mp4');
  assert.equal(t.locate(3).time,0);
  assert.equal(t.locate(9).main.path,'end.mp4');
});

test('detail screening changes the chosen picture and the preview clock, never the speech',()=>{
  const words='The zipper opens smoothly now'.split(' ').map((token,i)=>({token,start:i*.5,end:i*.5+.3}));
  const shots=[{...speech,words},clip('plain.mov'),clip('action.mov',{flow:{...base.flow,local:.75}})];
  const d={...dir,details:['plain.mov','action.mov'],tags:{'voice.mov':'#A','plain.mov':'#A 拉链','action.mov':'#A 拉链'}};
  const plan=workshop(shots,d,studio,guides);
  const w=plan.review.workshop;
  assert.equal(w.A.overlays[0].path,'plain.mov');
  assert.equal(w.B.overlays[0].path,'action.mov');
  assert.deepEqual(w.A.shots,w.B.shots);
  const t=trial(w.B,d), at=w.B.overlays[0].at;
  assert.equal(t.locate(at-.001).detail,undefined);
  assert.equal(t.locate(at).detail.path,'action.mov');
  assert.equal(t.locate(at).time,at);
  assert.equal(t.locate(at).detailAt,0);
  const blocked=workshop(shots,d,studio,guides,[],[w.B.overlays[0].id],'B');
  assert.equal(blocked.overlays.length,0);
  assert.equal(w.A.overlays[0].id,w.B.overlays[0].id);
  assert.equal(blocked.review.workshop.A.overlays.length,0);
  const a=workshop(shots,d,studio,guides,[],blocked.review.blocked,'A');
  assert.equal(a.overlays.length,0);
  const allow=a.review.blocked.filter(id=>id!==a.review.matches[0].id);
  const b=workshop(shots,d,studio,guides,[],allow,'B');
  assert.equal(b.overlays.length,1);
  assert.equal(b.review.workshop.A.overlays.length,1);
  const mismatch=workshop(shots,{...d,tags:{...d.tags,'action.mov':'#B 拉链'}},studio,guides);
  assert.equal(mismatch.review.workshop.B.overlays[0].path,'plain.mov');
});

test('an explicit project reference is version-bound, minimal, isolated and erasable',()=>{
  const data=new Map();
  const storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const ref={date:'2027-01-02',version:'efed43210',format:'talk',intent:'calm',style:{...dir,sound:'private'},text:'secret'};
  storeReference(storage,'A',ref);
  assert.equal(references(storage,'A').length,1);
  assert.deepEqual(references(storage,'B'),[]);
  assert.doesNotMatch([...data.values()][0],/secret|private|details|tags/);
  assert.equal(useReference({...defaults,motion:true},ref).motion,false);
  assert.equal(storeReference(storage,'A',{...ref,intent:'readable'}).length,1);
  assert.throws(()=>storeReference(storage,'A',{...ref,version:'invalid'}));
  storeReference(storage,'A',null);
  assert.equal(data.size,0);
});

test('damaged studio records cannot inject arbitrary revision UI or restore a raw transcript',()=>{
 const row={id:'a',project:'p',created:'now',total:1,status:'done',steps:[],warnings:[],input,
   edition:{selected:'A',before:2,after:1,samples:6,bound:13,changed:1},review:{workshop:{private:'secret'}}};
 const loaded=validRecords([row,{...row,edition:{selected:'bad'}},{...row,input:{...input,studio:{}}}]);
 assert.equal(loaded.length,1);
 assert(!JSON.stringify(loaded).includes('secret'));
});
