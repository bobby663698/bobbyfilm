import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visualDirector} from './visual-director.ts';
import {rankDetails} from './vision-plan.ts';
import {matchDetails} from './story.ts';

const frame=(at,more={})=>({at,clarity:77,face:false,motion:'still',blocked:[],busy:[],risk:'',...more});
const shot=(path,start,end,frames,more={})=>({path,start,end,role:'detail',description:'',
  evidence:{samples:frames.length,motion:12,texture:.23,faceRatio:.1,sharpness:350,brightness:118,captionZone:'bottom',
    audio:false,issues:[],track:{step:.5,faceChecked:true,frames},...more}});

test('show visible source time only, clipping detection intervals to overlays and retained words',()=>{
  const frames=Array.from({length:10},(_,i)=>frame(10+i/2,{face:true,blocked:['bottom']}));
  const s=shot('talk',10,15,frames);
  const voice={...s,start:11,end:14,words:[{start:11.5,end:13.6,token:'detail'}]};
  const d=shot('extra',20,21,[frame(20,{portrait:.48,occupied:['bottom']}),frame(20.5,{risk:'blur'})]);
  const covers=[{at:1,path:'extra',start:20,end:21}];
  const v=visualDirector([voice],covers,[s,d],'bottom');
  assert.equal(v.sampled,6);assert.equal(v.portraitSamples,1);
  assert.equal(v.faceChecked,true);
  assert.ok(v.events.every(e=>e.start>=11&&e.until<=3&&e.at>=0&&e.at<e.until));
  assert.ok(v.events.filter(e=>e.layer==='main').every(e=>e.until<=1||e.at>=2));
  assert.ok(v.events.some(e=>e.kind==='quality'&&e.path==='extra'&&e.at===1.5&&e.start===20.5));
  assert.ok(v.events.some(e=>e.kind==='obstruction'&&e.path==='extra'&&e.at===1));
  assert.ok(v.events.some(e=>e.kind==='face'&&e.layer==='main'&&e.at===2&&e.start===13));
  assert.ok(!visualDirector([voice],covers,[s,d],'top').events.some(e=>e.kind==='obstruction'));
  assert.ok(!visualDirector([{...voice,words:[]}],covers,[s,d],'bottom').events.some(e=>e.kind==='obstruction'));
});

test('motion needs consecutive sampled changes, never invented across a splice',()=>{
  const frames=['still','local','local','still','still','local'].map((motion,i)=>frame(2+i/2,{motion}));
  const s=shot('s',2,5,frames);
  const report=visualDirector([s],[],[s],'bottom');
  const action=report.events.filter(e=>e.kind==='action');
  assert.equal(action.length,1);assert.equal(action[0].start,2.5);
  assert.match(action[0].reason,/回稳/);
  assert.equal(visualDirector([{...s,start:2.5}],[],[s],'bottom').events.filter(e=>e.kind==='action').length,0);
});

test('insufficient sampling and missing detector are reported independently',()=>{
  const a=shot('a',0,3,[frame(0),frame(2)]);
  a.evidence.track.step=2;a.evidence.track.faceChecked=false;
  const b={path:'b',start:0,end:1,role:'detail',description:''};
  const report=visualDirector([a,b],[],[a,b],'top');
  assert.equal(report.faceChecked,false);
  assert.equal(report.portraitSamples,0);
  assert.deepEqual(report.events.filter(e=>e.kind==='gap').map(e=>e.at),[0,3]);
  assert.equal(rankDetails([a],['a'],{}).ranked[0].avoid,true);
});

test('pick the usable part of a tagged detail; avoid a bad head and tail and preserve semantic checks',()=>{
  const frames=Array.from({length:12},(_,i)=>frame(10+i/2,{
    risk:i<3?'black':i>9?'blur':'',motion:[5,6,7].includes(i)?'local':'still'}));
  const d=shot('extra',10,16,frames,{issues:[{code:'black',at:10},{code:'blur',at:15}]});
  const original=structuredClone(d);
  const tags={extra:'#A 拉链',talk:'#A'};
  const {ranked}=rankDetails([d],['extra'],tags);
  const r=ranked[0];
  assert.equal(r.avoid,false);assert.ok(r.preferred);
  const {start,end}=r.preferred;
  assert.ok(start>=11.5&&end<=15&&start<=12.5&&end>=14);
  assert.deepEqual(d,original);
  const words='This zipper opens very easily'.split(' ').map((token,i)=>({token,start:i*.5,end:i*.5+.25}));
  const speech={...shot('talk',0,4,[]),words};
  const chosen={...d,start,end,selectionScore:r.score};
  assert.equal(matchDetails([speech],[chosen],tags)[0].start,start);
  assert.equal(matchDetails([speech],[chosen],{...tags,extra:'#B 拉链'}).length,0);
  assert.equal(matchDetails([speech],[chosen],{...tags,extra:'#A 底部'}).length,0);
});

test('never suggest over missing samples, sparse frames, or a known visual fault',()=>{
  const a=shot('a',0,5,[frame(0),frame(2),frame(4)]);
  const b=shot('b',0,1,[frame(0),frame(.5)],{issues:[{code:'black',at:.25}]});
  const c=shot('c',0,1,[frame(.5),frame(0)]);
  const q=rankDetails([a,b,c],['a','b','c'],{}).ranked;
  assert.ok(q.every(r=>r.avoid&&!r.preferred));
});
