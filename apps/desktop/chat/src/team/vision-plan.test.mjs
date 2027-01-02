import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankDetails} from './vision-plan.ts';
import {matchDetails} from './story.ts';

const still={pairs:4,local:0,global:0,jitter:0};
const active={...still,local:.75};
const base={samples:5,faceRatio:0,motion:8,texture:.24,brightness:115,sharpness:250,
  captionZone:'bottom',audio:false,issues:[],flow:still};
const detail=(path,e={})=>({path,role:'detail',description:'',start:0,end:2.5,evidence:{...base,...e}});
const words='The zipper opens smoothly now'.split(' ').map((token,i)=>({token,start:i*.5,end:i*.5+.3}));
const main={...detail('main.mov',{audio:true}),role:'person',words};
const tags={'main.mov':'#A','plain.mov':'#A 拉链','action.mov':'#A 拉链','wrong.mov':'#B 拉链','extra.mov':'#A 底部'};
const order=(list,labels=tags)=>rankDetails([main,...list],list.map(s=>s.path),labels);

test('score only orders valid alternatives, never grants product or feature identity',()=>{
  const list=[detail('plain.mov'),detail('wrong.mov',{flow:active}),detail('extra.mov',{flow:active}),
    detail('action.mov',{flow:active})];
  const original=structuredClone(list);
  const {shots,ranked}=order(list);
  assert.deepEqual(list,original);
  assert.equal(shots[0],main);
  assert.equal(ranked.length,4);
  assert.ok(ranked.find(s=>s.path==='action.mov').score>ranked.find(s=>s.path==='plain.mov').score);
  assert.equal(matchDetails([shots[0]],shots.slice(1),tags)[0].path,'action.mov');
  assert.equal(matchDetails([main],[shots.find(s=>s.path==='wrong.mov')],tags).length,0);
  assert.equal(matchDetails([main],[shots.find(s=>s.path==='extra.mov')],tags).length,0);
});

test('multiple source cuts are retained exactly, and shaky, sparse or unusable details are sent for review',()=>{
  const other={...main,path:'b.mov'};
  const action=detail('action.mov',{flow:active});
  const request=[other,detail('shake',{flow:{pairs:4,global:1,jitter:.8,local:0}}),action,main,
    detail('blur',{issues:[{code:'blur',at:1}]}),{...action,start:3,end:3.7},detail('unknown',{samples:0}),
    detail('black',{brightness:3}),detail('bad',{sharpness:NaN}),{...detail('old'),evidence:undefined}];
  const paths=request.filter(s=>s!==other&&s!==main).map(s=>s.path);
  const {shots,ranked}=rankDetails(request,paths,tags);
  assert.deepEqual(shots.slice(0,2),[other,main]);
  assert.equal(shots.length,request.length);
  assert.deepEqual(ranked.filter(s=>!s.avoid).map(s=>[s.path,s.start]),[['action.mov',0]]);
  assert.ok(ranked.every(s=>Number.isFinite(s.score)&&s.score>=0&&s.score<=100&&s.reason&&s.label));
});

test('equivalent shots keep the clearer take, conflicting item identifiers require confirmation',()=>{
  const original=detail('plain.mov',{sharpness:55});
  const duplicate=detail('action.mov',{sharpness:400,duplicate:{path:'plain.mov',start:0}});
  const {ranked}=order([original,duplicate]);
  assert.equal(ranked.filter(q=>!q.avoid).length,1);
  assert.equal(ranked[0].path,'action.mov');
  assert.match(ranked[1].reason,/相似|重复/);
  const conflict=order([original,duplicate],{...tags,'action.mov':'#C 拉链'}).ranked;
  assert.ok(conflict.every(q=>q.avoid&&q.reason.includes('编号')));
});

test('muted detail audio cannot block a clear shot, and no flow does not imply an action',()=>{
  const shot=detail('silent',{flow:undefined,issues:[{code:'offset',at:0},{code:'peak',at:1}]});
  const {ranked}=order([shot]);
  assert.equal(ranked[0].avoid,false);
  assert.doesNotMatch(ranked[0].label,/动作|局部移动/);
  assert.deepEqual(rankDetails([main],[],{}),{shots:[main],ranked:[]});
});
