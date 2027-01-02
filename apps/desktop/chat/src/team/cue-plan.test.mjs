import {inspectCaptions} from './quality.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewCues,previewText} from './cue-plan.ts';

const style={captions:'bold',zone:'top',motion:true};
const main=(path='clip.mp4',start=1)=>({path,start,end:start+3,role:'person',description:'',
  words:[{token:'Look.',start:start+.1,end:start+.82},{token:'Wonderful!',start:start+.9,end:start+1.1}]});

test('review compares the actual draft and timed revision after edits and repeated source use',()=>{
  const shots=[main(),main('other.mp4',4),main()];
  const snapshot=structuredClone(shots);
  const r=reviewCues(shots,style);
  assert.deepEqual([r.before,r.after,r.beforeCount,r.afterCount,r.applied],[3,0,6,3,true]);
  assert.equal(r.changes.length,3);
  assert.ok(r.changes.every((c,i)=>c.at>=i*3&&c.at<i*3+1.1 && /字幕/.test(c.reason)));
  assert.deepEqual(shots,snapshot);
  assert.deepEqual(r,reviewCues(shots,style));
  assert.doesNotMatch(JSON.stringify(r),/Wonderful|clip.mp4/);
});

test('no transcript, no safe alternative or no reading issue leaves the first version intact',()=>{
  const solo=main();
  for (const shot of [{...solo,words:[]},{...solo,words:[solo.words[0]]},{...solo,words:[solo.words[1]]}]) {
    const r=reviewCues([shot],style);
    assert.equal(r.applied,false);
    assert.equal(r.after,r.before);
    assert.equal(r.afterCount,r.beforeCount);
    assert.deepEqual(r.changes,[]);
  }
});

test('do not substitute new warnings for an unresolved original cue',()=>{
  const isolated=main();
  isolated.words.shift();
  const r=reviewCues([main(),isolated],style);
  assert.deepEqual([r.before,r.after,r.beforeCount,r.afterCount,r.applied],[2,1,3,2,true]);
  assert.equal(r.changes.length,1);
});

test('dense project checks do not hide issues beyond the single-view cap',()=>{
  const r=reviewCues(Array.from({length:53},()=>main()),style);
  assert.equal(r.before,53);
  assert.equal(r.after,0);
  assert.equal(r.afterCount,53);
});


test('a trailing word-clock warning after 40 reading alerts still blocks the revision',()=>{
  const solo=main();
  const isolated={...solo,words:[solo.words[1]]};
  const shifted={...solo,words:[solo.words[0],{token:'Wait.',start:1.65,end:2.5}]};
  const r=reviewCues([solo,...Array(43).fill(isolated),shifted],style);
  assert.equal(r.applied,false);
  assert.equal(r.before,45);
  assert.equal(r.after,r.before);
});

test('initial and repaired preview match the actual source words on the shifted timeline',()=>{
  const shots=[{...main(),words:[]},main('q.mp4',5)];
  for(const [version,count] of [[false,2],[true,1]]){
    const text=previewText(shots,style,version);
    const read=inspectCaptions({src:'testing.vtt',text},{shots,at:0});
    assert.equal(read.count,count);
    assert.equal(read.issues.filter(i=>i.code!=='fast').length,0);
    assert.match(text,/00:00:03\.100 -->/);
    assert.match(text,/00:00:04\.100 line:16%/);
  }
});
