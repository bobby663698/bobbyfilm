import {test} from 'node:test';
import assert from 'node:assert/strict';
import {consult,ticket,ask,readAdvice,suggestedCheck,validAdvisors} from './consult.ts';
import {choices,compareEdits,editTrace,validTrace} from './edit-learning.ts';
import {directionStages,defaults,styleOnly} from './direction.ts';
import {validBrief,validateBrief,useReference} from './studio-profile.ts';
import {departmentDefaults} from './registry.ts';
import {workshop} from './workshop.ts';
import {detailKey} from './proposal.ts';
const role={...departmentDefaults()[3],id:'custom-'+crypto.randomUUID(),name:'商品顾问',duty:'私人职责'};
const seat={role:role.id,focus:'product'},brief={arrange:false,format:'product',advisors:[seat]};
const evidence={audio:false,samples:6,texture:.18,motion:3,faceRatio:0,sharpness:180,
  captionZone:'bottom',brightness:126,issues:[],flow:{pairs:4,local:0,global:0,jitter:0}};
const main={path:'private/voice.mov',role:'person',start:0,end:3,evidence:{...evidence,audio:true},
  words:'The zipper opens smoothly now'.split(' ').map((token,i)=>({token,start:i*.5,end:i*.5+.3}))};
const asset={path:'private/bag.mov',role:'detail',start:0,end:3,evidence};
const other={...asset,path:'other.mov',evidence:{...evidence,flow:{...evidence.flow,local:.85}}};
const dir={...defaults,english:true,details:[asset.path,other.path],
  tags:{[main.path]:'#private',[asset.path]:'#private 拉链',[other.path]:'#private 拉链'}};
const guides=['video-quality-reviewer','luxury-product-research'].map(id=>({name:'bobbyfilm-local-'+id,rule:'private',title:id}));
const clips=[main,asset,other];

test('custom seats explicitly selected in plan mode have no timeline step',()=>{
  assert.equal(suggestedCheck(role),'product');
  assert(validBrief(brief));assert(validAdvisors([seat]));
  assert(!validAdvisors([seat,seat]));
  for(const bad of [null,{},[{...seat,focus:'edit'}],[{...seat,role:'production'}],[{...seat,write:true}]]){
    assert.equal(validBrief({...brief,advisors:bad}),false);
  }
  assert.throws(()=>validateBrief(brief,'auto',''));
  const route=directionStages({studio:brief,direction:dir,mode:'plan',role:'control',english:true});
  assert.deepEqual(route.filter(s=>s.role===role.id).map(s=>s.action),['consult']);
  assert.deepEqual(route.filter(s=>s.action==='append').map(s=>s.role),['production']);
});
test('an advisory packet excludes file names, role text, tags, raw speech and skill texts',()=>{
  const {review:p}=workshop(clips,dir,brief,guides,[],[],'B');
  const t=ticket(p,crypto.randomUUID());
  assert.equal(t.options.length,2);
  assert(!/opens|smoothly|private|mov|私人职责|bobbyfilm-local/.test(ask(t)));
  assert.deepEqual(consult(p,seat,role).proposals,[]);
  assert.throws(()=>consult(p,seat,{...role,enabled:false}));
  assert.throws(()=>consult(p,seat,{...role,permissions:{read:false}}));
  assert.throws(()=>ticket(p,'abc'));
});
test('advice is limited to a single existing, non-destructive option from this exact request',()=>{
  const {review}=workshop(clips,dir,brief,guides);
  const t=ticket(review,crypto.randomUUID());
  const good={draft:t.key,pick:2,why:'避免无关镜头。'};
  assert.equal(readAdvice(JSON.stringify(good),t).option.kind,'match');
  assert.equal(readAdvice(JSON.stringify({...good,pick:0}),t),null);
  for(const patch of [{draft:crypto.randomUUID()},{pick:99},{pick:'1'},{pick:-1},{pick:1.1},{why:'a'.repeat(121)},{why:'  '},{command:'edit'},{path:'voice.mov'}]){
    assert.throws(()=>readAdvice(JSON.stringify({...good,...patch}),t));
  }
  assert.throws(()=>readAdvice('not json',t));
});
test('manual cutaway mode only reuses the same confirmed source interval on a version switch',()=>{
  const direction=useReference(dir,{intent:'details'});
  assert.equal(styleOnly(direction).confirmDetails,true);
  const plan=(granted)=>workshop(clips,{...dir,...direction},brief,guides,[],[],'A',granted);
  const {review}=plan();
  assert.deepEqual(review.workshop.A.overlays,[]);
  assert.deepEqual(review.workshop.B.overlays,[]);
  const pick=review.matches[0];
  const check=plan(new Set([detailKey(pick)])).review.workshop;
  assert.equal(check.A.overlays.length,1);
  assert.equal(check.B.overlays.length,0);
  assert.equal(plan(new Set([detailKey({...pick,end:pick.end-.2})])).overlays.length,0);
  assert.equal(useReference({...dir,cleanup:'keep'},{intent:'manual'}).cleanup,'keep');
});
test('edit observations separate a moved shot, an obscured source and removed motion',()=>{
  const {review}=workshop(clips,dir,brief,guides,[],[],'A');
  const learning=editTrace(review,['cut-demo']);
  assert(validTrace(learning));assert(!validTrace({...learning,details:[{start:-1}]}));
  assert.deepEqual(choices(learning).map(e=>e.intent),['manual']);
  const job={learning,after:'A',status:'done',written:true,at:4,input:{direction:{motion:true}},shots:[main]};
  const part=learning.details[0];
  const clipsOnDisk=[{src:main.path,time:[0,3],at:4},{src:part.path,time:[part.start,part.end],at:5.1}];
  const saved={rev:'B',problems:[],tracks:[{clips:clipsOnDisk}]};
  assert.deepEqual(compareEdits(job,saved).map(e=>e.intent),[undefined,'calm']);
  assert.deepEqual(compareEdits(job,{...saved,rev:'A'}).map(e=>e.intent),[undefined]);
  clipsOnDisk[1].disabled=true;
  assert.deepEqual(compareEdits(job,saved).map(e=>e.intent),['details']);
  clipsOnDisk[0].disabled=true;
  assert.throws(()=>compareEdits(job,saved));
});
