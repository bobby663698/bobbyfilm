import {test} from 'node:test';
import assert from 'node:assert/strict';
import {departmentDefaults} from './registry.ts';
import {mention,stages,enabledRole,inspect,validateInputs,validRecords,recovered} from './dispatch.ts';
import {bindTeamCut,teamCut,checkTransfer} from '../../../../../packages/bobbyfilm/editor/ui/src/lib/team-cut.ts';

const roles=departmentDefaults();
const video={path:'assets/test.mov',mtimeMs:2,size:500,missing:false};
const shot={path:video.path,start:4,end:6,words:[],role:'product'};
const request={rev:'v1',sources:[video],shots:[shot],captions:true,follow:false};
test('route only named teams, prefer the longest exact name including spaces',()=>{
  const imported={...roles[0],id:'custom',name:'总控部 · 1'};
  assert.deepEqual(mention('@总控部 · 1，做方案',[...roles,imported]),{id:'custom',text:'做方案'});
  assert.deepEqual(mention('＠编导部：做方案',roles),{id:'editorial',text:'做方案'});
  assert.equal(mention('交给 @编导部 看',roles),null);
  assert.equal(mention('@编导部文件',roles),null);
  assert.equal(mention('@任何文件',roles),null);
});
test('only production may append, check and custom modes stay read only',()=>{
  assert.deepEqual(stages('check','production'),[{role:'review',action:'verify'}]);
  assert.deepEqual(stages('single','custom'),[{role:'custom',action:'summary'}]);
  assert.deepEqual(stages('plan','research'),stages('auto','control'));
  assert.throws(()=>enabledRole(roles,{role:'control',action:'append'}));
  const copy=structuredClone(roles);
  copy.find(r=>r.id==='production').permissions.edit=false;
  assert.throws(()=>enabledRole(copy,{role:'production',action:'append'}));
  copy[1].enabled=false;
  assert.throws(()=>enabledRole(copy,{role:'editorial',action:'scan'}));
});
test('empty, missing and oversized input stop before analyzing',()=>{
  for(const sources of [[],[{...video,missing:true}],Array(33).fill(video)])
    assert.throws(()=>validateInputs({mode:'auto',role:'control',sources}));
  validateInputs({mode:'check',role:'review',sources:[]});
});
test('a stale unmount cannot unbind the next active editor',()=>{
  const first={},second={};
  const closeA=bindTeamCut('a',first);
  const closeB=bindTeamCut('a',second);
  closeA();assert.equal(teamCut('a'),second);closeB();assert.throws(()=>teamCut('a'));
});
test('strict transfer rejects stale files, unknown clips, missing words and invalid times',()=>{
  checkTransfer(request,'v1',[video]);
  assert.throws(()=>checkTransfer(request,'v2',[video]));
  for (const changed of [{mtimeMs:3},{size:3},{missing:true}])
    assert.throws(()=>checkTransfer(request,'v1',[{...video,...changed}]));
  for(const changed of [{words:null},{path:'else'},{end:NaN},{end:Infinity},{start:7},{start:-1}])
    assert.throws(()=>checkTransfer({...request,shots:[{...shot,...changed}]},'v1',[video]));
});
test('review compares exact intervals and the newly written caption track',()=>{
  const disk={rev:'v2',problems:[],tracks:[{captions:'a.vtt',clips:[]},{clips:[{src:video.path,at:7,time:[4,6]}]}]};
  const expected={shots:[shot],at:7,captions:'a.vtt',before:'v1'};
  assert.deepEqual(inspect(disk,expected),{clips:1,captions:1});
  for(const changed of [{at:8},{captions:'b.vtt'},{before:'v2'},{shots:[{...shot,end:6.3}]}])
    assert.throws(()=>inspect(disk,{...expected,...changed}));
  assert.throws(()=>inspect({...disk,problems:['broken']}));
});
test('damaged receipts do not crash a project or silently replay an interrupted write',()=>{
  const row={id:'x',project:'a',created:'2027-01-02',input:{mode:'check',role:'review',text:'ok',sources:[]},
    total:1,status:'working',steps:[],warnings:[],writing:true};
  const all=recovered(validRecords([row,undefined,{status:'done'},{...row,shots:[{}]},{...row,steps:[null]}]));
  assert.equal(all.length,1);assert.equal(all[0].status,'interrupted');assert.match(all[0].reason,/禁止自动重放/);
  assert.deepEqual(validRecords({}),[]);
});
