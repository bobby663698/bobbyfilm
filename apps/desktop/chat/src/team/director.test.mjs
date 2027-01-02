import { test } from 'node:test';
import assert from 'node:assert/strict';
import { direct } from './director.ts';

const clip=(path,start=0,end=start+3)=>({
  path,start,end,role:'context',description:'',
  evidence:{samples:6,faceRatio:0,motion:3,texture:.08,brightness:105,sharpness:34,captionZone:'bottom',audio:false,issues:[]}
});
const speech=(text,start=0,path='main.mov')=>{
  const words=text.split(' ').map((token,i)=>({token,start:start+i*.5,end:start+i*.5+.4}));
  const shot=clip(path,start,start+words.length/2);
  return {...shot,words,evidence:{...shot.evidence,audio:true}};
};
const paths=xs=>xs.map(s=>s.path);
const tags={'a.mov':'#A 结尾','b.mov':'#A 展示整体','c.mov':'#A 拉链特写','d.mov':'#A 试背'};
const files=Object.keys(tags).map(p=>clip(p));

test('format changes the proposed visual order without editing the source, duration or source continuity',()=>{
  const source=[files[0],clip('b.mov',10,11),clip('b.mov',11,13),files[3],files[2]];
  const original=structuredClone(source);
  const plan=direct(source,tags,'product',true);
  assert.equal(plan.reordered,true);
  assert.deepEqual(paths(plan.shots),['b.mov','b.mov','c.mov','d.mov','a.mov']);
  assert.deepEqual(plan.beats.map(b=>b.at),[0,1,3,6,9]);
  assert.deepEqual(plan.beats.map(b=>b.start),[10,11,0,0,0]);
  assert.deepEqual(plan.shots,[source[1],source[2],source[4],source[3],source[0]]);
  const vlog=direct(source,tags,'vlog',true);
  assert.deepEqual(paths(vlog.shots),['b.mov','b.mov','d.mov','c.mov','a.mov']);
  assert.deepEqual(source,original);
  assert.deepEqual(direct(source,tags,'product',false).shots,source);
});

test('missing, contradictory and risky signals leave the entire selection in place',()=>{
  const first=files[0];
  const risky=changes=>({...first,evidence:{...first.evidence,...changes}});
  for(const part of [
    {...first,words:[{token:'outro',start:1,end:2}]},risky({audio:true}),risky({audio:undefined}),
    {...first,evidence:undefined},risky({issues:[{code:'motion',at:2,message:'jump'}]}),
    risky({samples:0}),risky({brightness:NaN}),clip('unknown.mov')
  ]){
    const list=[part,...files.slice(1)];
    const result=direct(list,tags,'product',true);
    assert.deepEqual(result.shots,list);
    assert.ok(result.warnings.length);
    assert.equal(result.reordered,false);
  }
  for(const change of ['不要当结尾','开头与结尾','#B 结尾','结尾 原顺序']){
    const hold=direct(files,{...tags,'a.mov':change},'product',true);
    assert.equal(hold.reordered,false,change);
    assert.deepEqual(hold.shots,files);
  }
});

test('interleaved or repeated source ranges cannot be silently regrouped',()=>{
  for(const list of [[...files,clip('a.mov',4)],[files[0],clip('a.mov',1),...files.slice(1)]]){
    assert.deepEqual(direct(list,tags,'product',true).shots,list);
  }
});

test('valid speech stays in order with sentence-level questions, evidence, comparisons, turns and conclusions',()=>{
  const text='Which bag should I choose? This zipper opens. It is larger than mine. But only sometimes. My pick is this one.';
  const shot=speech(text,40);
  const out=direct([shot],{},'compare',true);
  assert.deepEqual(out.shots,[shot]);
  assert.deepEqual(out.beats.map(b=>b.kind),['hook','detail','compare','turn','close']);
  assert.deepEqual(out.beats.map(b=>b.at),[0,2.5,4,6.5,8]);
  assert.ok(out.beats.every(b=>b.path===shot.path && b.start>=40 && b.end<=shot.end && b.start<b.end));
  assert.match(out.beats[1].reason,/拉链/);
  assert.doesNotMatch(JSON.stringify(out.beats),/which bag|This zipper|choose/i);
});

test('a cross-shot negation, correction or limiting clause cannot become a product claim',()=>{
  const first=speech('This zipper',14);
  const second=speech('is not included.',19);
  const out=direct([first,second],{},'product',false);
  assert.ok(out.beats.every(b=>b.kind!=='detail'&&/否定|限定/.test(b.reason)));
  assert.equal(out.beats.at(-1).at,1);
  for (const phrase of ['The zipper costs $300.','This strap might be short.','The zipper sorry the buckle.']) {
    const plan=direct([speech(phrase)],{},'product',false);
    assert.match(plan.beats[0].reason,/核听/);
  }
});

test('motion, face and texture supply tentative roles only, never fabricated visual facts',()=>{
  const source=[clip('a.mov'),clip('b.mov')];
  Object.assign(source[0].evidence,{motion:13,faceRatio:.7});
  source[1].evidence.texture=.2;
  const out=direct(source,{},'vlog',true);
  assert.equal(out.beats[0].kind,'action');
  assert.match(out.beats[0].reason,/人脸/);
  assert.match(out.beats[1].reason,/纹理/);
  assert.equal(out.reordered,false);
  assert.match(out.warnings.join(' '),/结果|结尾/);
});

test('filename labels can guide silent sequences while unknown outcomes and lone subjects remain explicit',()=>{
  const plan=direct([clip('end.mp4'),clip('hook.mp4'),clip('detail.mp4')],{},'product',true);
  assert.deepEqual(paths(plan.shots),['hook.mp4','detail.mp4','end.mp4']);
  assert.match(direct([speech('Look at the strap.')],{},'compare',false).warnings.join(' '),/比较|对比/);
  assert.match(direct([speech('Why?')],{},'talk',false).warnings.join(' '),/回答|结论/);
});

test('invalid ranges and unusable word timestamps fail before an edit can be planned',()=>{
  for(const input of [[],[clip('',0,1)],[clip('a',-1,1)],[clip('a',12,11)],[clip('a',0,NaN)],
    [{...files[1],words:[{token:'x',start:5,end:6}]}]])assert.throws(()=>direct(input,{},'talk',true));
});

test('spoken negations across a pause still protect the neighbouring details',()=>{
  const list=[speech('There is no',0),clip('main.mov',1.5,2.5),speech('zipper included.',2.5)];
  const plan=direct(list,{},'product',true);
  assert.deepEqual(plan.beats.map(b=>b.at),[0,1.5,2.5]);
  assert.equal(plan.beats.at(-1).kind,'turn');
  assert.match(plan.beats.at(-1).reason,/核听/);
});

test('conflicting collection leads or contrary filename and tag labels stop an automatic rearrangement',()=>{
  for (const list of [
    [clip('Speedy_outro.mov'),clip('Neverfull_hook.mov')],
    [clip('outro.mov'),clip('intro.mov')]
  ]){
    const plan=direct(list,{'outro.mov':'#A 结尾','intro.mov':'#A 整体展示'},'product',true);
    assert.equal(plan.reordered,false);
    assert.ok(plan.warnings.length);
  }
});

test('language about sequencing is not a spoken denial',()=>{
  const plan=direct([speech('After walking I checked the zipper.')],{},'product',false);
  assert.equal(plan.beats[0].kind,'detail');
});
