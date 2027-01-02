import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyzeStory,applyCuts,matchDetails} from './story.ts';

function shot(sentence, path='main.mov', start=0) {
  const parts=sentence.split(' ').filter(Boolean);
  const words=parts.map((token,i)=>({token,start:start+i/2,end:start+i/2+.3}));
  return {path,start,end:start+parts.length/2+1,role:'person',description:'实拍 · ASR: '+sentence,words};
}
const cutList=s=>analyzeStory([s],{}).cuts;
const source=(path='closeup.mov')=>({path,start:3,end:8,description:'',role:'detail'});
const tags={'main.mov':'#A','closeup.mov':'#A 拉链'};

test('a clear filler and an exact phrase recurrence preserve the retained original words and their source time',()=>{
  const main=shot('Look um now here is the here is the bag', 'main.mov', 12);
  const before=structuredClone(main);
  const candidates=cutList(main);
  assert.deepEqual(candidates.map(c=>[c.kind,c.start,c.end,c.safe]),[
    ['filler',12.5,12.8,true],['repeat',13.5,14.8,true],
  ]);
  const output=applyCuts([main],candidates);
  assert.deepEqual(output.flatMap(s=>s.words).map(w=>w.token),['Look','now','here','is','the','bag']);
  assert.equal(output.at(-1).words[0].start,15);
  assert.ok(output.every(s=>s.start>=12 && s.end<=main.end && !s.description.includes(' um')));
  assert.deepEqual(main,before);
});

test('negation, quantities, price, comparative terms, model name and hesitation require human review',()=>{
  for(const text of ['not','only','never','except','about','twenty','30%','$399','than','might','can’t','Speedy']) {
    const candidate=cutList(shot('Look um '+text+' here'))[0];
    assert.equal(candidate.safe,false,text);
  }
  assert.equal(cutList(shot('The the strap'))[0].safe,false);
  const continuous=shot('look um here');
  continuous.words[0].end=.5;
  assert.equal(cutList(continuous)[0].safe,false);
  const action=shot('look um here');
  action.evidence={motion:25,issues:[]};
  assert.equal(cutList(action)[0].safe,false);
});

test('a correction is never automatically approved and never replaces the spoken price',()=>{
  for(const text of ['It costs $150 sorry $250 today','The strap is short I mean long today','First take let me start over this bag']) {
    const s=shot(text);
    const cuts=cutList(s);
    assert.equal(cuts.length,1);
    assert.equal(cuts[0].kind,'restart');assert.equal(cuts[0].safe,false);
    assert.deepEqual(applyCuts([s],cuts.filter(c=>c.safe)),[s]);
  }
});

test('invalid timing, cross-file repetitions, silent shots and words overlapping a possible splice are ignored',()=>{
  const s=shot('This uh is fine');
  s.words[0].end=.6;
  assert.equal(cutList(s).length,0);
  s.words[0].end=NaN;
  assert.equal(cutList(s).length,0);
  assert.equal(analyzeStory([shot('look here'),shot('look here','other.mp4'),source()],{}).cuts.length,0);
  assert.equal(cutList(shot('um')).length,0);
});

test('stale, duplicated, ambiguous and destructive proposals fail without partial edits',()=>{
  const main=shot('Here um look', 'main.mov', 10);
  const c=cutList(main)[0];
  for(const changed of [{start:8},{end:12.8},{start:10.6},{path:'other.mov'},{excerpt:'word'},{start:NaN},{start:10.19}]) {
    assert.throws(()=>applyCuts([main],[{...c,...changed}]));
  }
  assert.throws(()=>applyCuts([main],[c,c]),/重叠/);
  assert.throws(()=>applyCuts([main,{...main}],[c]),/唯一/);
  assert.throws(()=>applyCuts([main],[{...c,start:10,end:main.words.at(-1).end,excerpt:'Here um look'}]),/全部/);
  assert.throws(()=>applyCuts([...Array.from({length:63},(_,i)=>source(String(i))),main],[c]),/64/);
  assert.throws(()=>applyCuts([],[]));
  assert.equal(main.words.length,3);
  assert.equal(cutList(shot('Look um here is the here is the bag')).length,1);
});

test('topics refer to spoken words, local labels or basenames, never directories or old shot descriptions',()=>{
  const main=shot('Open the Speedy 25 then try it on and check the date code','Neverfull/clip.MOV',7);
  main.description='ASR: zipper';
  const topics=analyzeStory([main],{[main.path]:'五金'}).topics;
  assert.equal(topics.find(x=>x.label==='打开').at,7);
  assert.equal(topics.find(x=>x.label==='款式候选 · speedy25').at,8);
  assert.equal(topics.find(x=>x.label==='上身展示').at,9.5);
  assert.equal(topics.find(x=>x.label==='标识').at,12.5);
  assert.match(topics.find(x=>x.label==='五金').basis,/标签/);
  assert.ok(topics.every(x=>!x.label.includes('neverfull') && x.label!=='拉链'));
});

test('a detail follows the actual word on the edited timeline, using independent source and output times',()=>{
  const intro=shot('First the bag','intro.mp4',30);
  const main=shot('Look um the zipper works smoothly now','main.mov',10);
  const kept=applyCuts([intro,main],cutList(main));
  const found=matchDetails(kept,[source()],tags);
  assert.equal(found.length,1);
  assert.equal(found[0].start,3);
  assert.equal(found[0].at,2.5+1.5-.3-.12);
  assert.ok(found[0].end<=8 && found[0].at+found[0].end-found[0].start<=2.5+4.5-.3);
  assert.match(found[0].reason,/编号/);
  assert.equal(found[0].label,'拉链');
});

test('filename and spoken model agree, unknown or conflicting objects never receive a detail',()=>{
  const main=shot('The Speedy 25 zipper works now');
  assert.equal(matchDetails([main],[source('Speedy_25_zipper.mp4')],{}).length,1);
  for(const path of ['Speedy_30_zipper.mp4','Neverfull_zipper.mp4','Speedy_25_pocket.mp4','zipper.mp4','Speedy_25_zipper_Alma.mp4']) {
    assert.deepEqual(matchDetails([main],[source(path)],{}),[],path);
  }
  assert.deepEqual(matchDetails([main],[source('Alma_zipper.mp4')],{'main.mov':'#A','Alma_zipper.mp4':'#A'}),[]);
  assert.deepEqual(matchDetails([main],[source()],{'main.mov':'#A','closeup.mov':'#B 拉链'}),[]);
  assert.deepEqual(matchDetails([main],[source()],{'main.mov':'#A 黑色','closeup.mov':'#A 红色 拉链'}),[]);
  assert.deepEqual(matchDetails([main],[source()],{'main.mov':'#A LV','closeup.mov':'#A Dior 拉链'}),[]);
});

test('missing timing, negated evidence, same file, short or damaged inserts are not suggested',()=>{
  const main=shot('The zipper works now');
  assert.deepEqual(matchDetails([source('main.mov')],[source()],tags),[]);
  assert.deepEqual(matchDetails([shot('There is no zipper here')],[source()],tags),[]);
  assert.deepEqual(matchDetails([main],[source('main.mov')],{'main.mov':'#A zipper'}),[]);
  for(const update of [{end:3.2},{role:'other'},{evidence:{issues:[{at:3.1}],motion:0,faceRatio:0,texture:.3}}]) {
    assert.deepEqual(matchDetails([main],[{...source(),...update}],tags),[]);
  }
});

test('no source is reused and no detail overlaps another on the output timeline',()=>{
  const main=shot('zipper strap this is a very lovely bag with zipper and strap');
  const details=[source(),source('strap.mp4')];
  const matches=matchDetails([main],details,{...tags,'strap.mp4':'#A'});
  assert.equal(matches.length,2);
  assert.equal(new Set(matches.map(x=>x.path)).size,2);
  assert.ok(matches[0].at+matches[0].end-matches[0].start<=matches[1].at);
});

test('muted details ignore audio and pending layout warnings, but skip visual failures in the selected range',()=>{
  const s=shot('Look at the zipper now');
  const issues=['peak','offset','silence','face-caption','caption-risk'].map(code=>({code,at:3.2}));
  const detail={...source(),evidence:{issues,motion:1,faceRatio:0,texture:.4}};
  assert.equal(matchDetails([s],[detail],tags).length,1);
  issues.push({code:'black',at:5.7});
  assert.equal(matchDetails([s],[detail],tags).length,1);
  issues.push({code:'blur',at:3.2});
  assert.equal(matchDetails([s],[detail],tags).length,0);
});

test('declining an overlay stays bound to the source mention after earlier dialogue is shortened',()=>{
  const s=shot('Here um check the zipper now');
  const first=matchDetails([s],[source()],tags)[0];
  const second=matchDetails(applyCuts([s],cutList(s)),[source()],tags)[0];
  assert.equal(first.id,second.id);
  assert.notEqual(first.at,second.at);
  assert.equal(matchDetails([s],[source()],{'main.mov':'#A-1','closeup.mov':'#A-2 拉链'}).length,0);
});

test('local image matches rank and trim only otherwise eligible details, never infer product identity alone',()=>{
  const main=shot('The zipper works with this fabric');
  main.evidence={reference:{path:'new.mov',at:7.6,inliers:28}};
  const files=[source(), source('new.mov')];
  const named={...tags,'new.mov':'#A 拉链'};
  const preferred=matchDetails([main],files,named);
  assert.equal(preferred.length,1);
  assert.equal(preferred[0].path,'new.mov');
  assert.ok(preferred[0].start<=7.6 && preferred[0].end>=7.6 && preferred[0].end<=8);
  assert.match(preferred[0].reason,/局部画面相似/);
  for(const wrong of ['#B 拉链','#A 提手','拉链']){
    assert.equal(matchDetails([main],files,{...named,'new.mov':wrong})[0].path,'closeup.mov');
  }
  assert.deepEqual(matchDetails([main],files,{}),[]);
});

test('a cut between a negation and its subject does not imply a visible detail',()=>{
  const left=shot('There is no');
  const right=shot('zipper here','main.mov',left.end);
  const joined=[left,right];
  assert.deepEqual(matchDetails(joined,[source()],tags),[]);
  assert.match(analyzeStory(joined,{}).topics.find(t=>t.label==='拉链').basis,/否定/);
  const positive=[shot('There is a'),right];
  assert.equal(matchDetails(positive,[source()],tags).length,1);
});

test('removing a hesitation in a negative sentence does not create a new affirmative match',()=>{
  const s=shot('There is no um zipper here');
  const cuts=cutList(s);
  assert.equal(cuts.length,1);
  assert.equal(cuts[0].safe,false);
  const edited=applyCuts([s],cuts);
  assert.deepEqual(edited.flatMap(seg=>seg.words.map(w=>w.token)),['There','is','no','zipper','here']);
  assert.deepEqual(matchDetails(edited,[source()],tags),[]);
  const affirmative=shot('There is a um zipper here');
  assert.equal(matchDetails(applyCuts([affirmative],cutList(affirmative)),[source()],tags).length,1);
});

test('deny absent or disputed details even when the qualification follows a subject or a shot boundary',()=>{
  for (const line of ['The zipper is not included','The zipper is missing','The zipper isn’t included',
    'The zipper does not come with this bag','The zipper is sold separately','The zipper was removed',
    'There is no longer an original gold tone brass zipper on it']) {
    assert.deepEqual(matchDetails([shot(line)],[source()],tags),[],line);
  }
  const intro=shot('The zipper');
  const denied=shot('is not included','main.mov',intro.end);
  assert.deepEqual(matchDetails([intro,denied],[source()],tags),[]);
  assert.equal(matchDetails([shot('The zipper is included')],[source()],tags).length,1);
  assert.equal(matchDetails([shot('No strap. There is a zipper here')],[source()],tags).length,1);
  assert.equal(matchDetails([shot('Look at the zipper. No strap here')],[source()],tags).length,1);
  assert.equal(matchDetails([shot('There is no','earlier.mov'),shot('zipper here')],[source()],tags).length,1);
});

test('both sides of a shot boundary guard prices, qualifications and corrections against automatic trimming',()=>{
  for (const line of ['No','only','$250','Not even','possibly','I think','roughly','cannot','Speedy','sorry']) {
    const intro=shot(line);
    const ending=shot('um look here now','main.mov',intro.end);
    const [c]=analyzeStory([intro,ending],{}).cuts;
    assert.equal(c.safe,false,line);
    const repeated=shot('See the See the');
    const [r]=analyzeStory([repeated,shot(line,'main.mov',repeated.end)],{}).cuts;
    assert.equal(r.safe,false,line);
  }
  const intro=shot('That was $250.');
  const [allowed]=analyzeStory([intro,shot('um look here','main.mov',intro.end)],{}).cuts;
  assert.equal(allowed.safe,true);
});
