import {test} from 'node:test';
import assert from 'node:assert/strict';
import { blankRole, coreSkills, departmentDefaults, exportRoles, getRoles, importProfiles, loadRoleSkills, registryWarning, saveRoles, scanSkills, subscribeRoles } from './registry.ts';

function API() {
  const required=coreSkills.map(name=>({name,uid:'bobbyfilm/'+name.slice('bobbyfilm-'.length),source:'official',
    description:name,folder:'',scripts:[]}));
  const listing={bobbyfilm:required,own:{agent:'codex',filtered:true,skills:[
    {name:'allowed',description:'custom',allowed:true},{name:'blocked',description:'private',allowed:false},
  ]}};
  return {
    listing, list:async()=>listing,
    texts:async(_p,_a,names)=>names.map(name=>({name,text:'<skill full-name="bobbyfilm/'+name.slice('bobbyfilm-'.length)+'">Read</skill>'})),
  };
}

test('five departments have unique bindings for all thirteen core workflows and only two may request edits',async()=>{
  const roles=departmentDefaults();
  assert.deepEqual(roles.map(r=>r.id),['control','editorial','production','review','research']);
  assert.deepEqual(roles.flatMap(r=>r.skills),coreSkills);
  assert.equal(new Set(coreSkills).size,13);
  assert.deepEqual(roles.filter(r=>r.permissions.edit).map(r=>r.id),['control','production']);
  for (const role of roles) {
    const texts=await loadRoleSkills(role,'p','codex',API());
    assert.deepEqual(texts.map(t=>t.name),role.skills);
  }
});

test('explicitly disabled or missing skills, same-name imitations and incomplete reads fail before delegation',async()=>{
  const role=departmentDefaults()[0];
  const api=API();
  const list=await scanSkills('p','codex',api);
  assert.ok(list.some(s=>s.name==='allowed'));
  assert.ok(!list.some(s=>s.name==='blocked'));
  await assert.rejects(loadRoleSkills({...role,enabled:false},'p','codex',api),/启用/);
  await assert.rejects(loadRoleSkills({...role,agent:'claude'},'p','codex',api),/切换/);
  await assert.rejects(loadRoleSkills({...role,skills:['blocked']},'p','codex',api),/缺失/);
  await assert.rejects(loadRoleSkills(role,'p','codex',{...api,texts:async()=>[]}),/读取失败/);
  await assert.rejects(loadRoleSkills(role,'p','codex',{...api,texts:async()=>[{name:role.skills[0],text:'renamed'}]}),/来源不匹配/);
  const forged='<skill name="copy" full-name="other/copy">full-name="bobbyfilm/local-editing-director"</skill>';
  await assert.rejects(loadRoleSkills(role,'p','codex',{...api,texts:async()=>[{name:role.skills[0],text:forged}]}),/来源不匹配/);
  api.listing.bobbyfilm[0].source='project';
  await assert.rejects(loadRoleSkills(role,'p','codex',api),/缺失/);
});

test('role import is additive, never takes over a department or grants permissions',()=>{
  const roles=departmentDefaults();
  const seed={...roles[0], permissions:{...roles[0].permissions,network:true,publish:true,paid:true}};
  const parsed=importProfiles(JSON.stringify({format:'bobbyfilm.roles',version:1,roles:[{...seed,secret:'never copy'}]}),roles);
  assert.match(parsed[0].id,/^custom-/);
  assert.notEqual(parsed[0].name,roles[0].name);
  assert.equal(parsed[0].enabled,false);
  assert.deepEqual(parsed[0].permissions,blankRole().permissions);
  assert(!exportRoles(parsed).includes('never copy'));
  assert.throws(()=>importProfiles('',roles));
  assert.throws(()=>importProfiles('{"roles":[]}',roles));
  assert.throws(()=>importProfiles(exportRoles([roles[0],roles[0]]),roles),/重复/);
  assert.throws(()=>importProfiles('x'.repeat(600000),roles));
  assert.throws(()=>exportRoles([{...seed,skills:['../file']}]));
  assert.throws(()=>exportRoles([{...seed,enabled:'true'}]));
  assert.throws(()=>exportRoles([{...seed,name:'@spoof'}]));
  assert.throws(()=>exportRoles([{...seed,name:'＠spoof'}]));
});

test('reserved operations remain unavailable and removing read also blocks editing',async()=>{
  const [control]=departmentDefaults();
  const changed={...control,permissions:{read:false,edit:true,preview:true,network:true,paid:true,publish:true}};
  const exported=JSON.parse(exportRoles([changed])).roles[0];
  assert.deepEqual(exported.permissions,{read:false,edit:false,preview:false,network:false,paid:false,publish:false});
  await assert.rejects(loadRoleSkills(exported,'p','codex',API()),/读取/);
});

test('persistent changes notify listeners, corrupted storage fails closed and unwritable storage leaves cache intact',()=>{
  const original=globalThis.window;
  let stored=null,called=0,listener=null;
  try {
    globalThis.window={localStorage:{setItem:(_k,v)=>{stored=v;},getItem:()=>stored},
      addEventListener:(_k,l)=>{listener=l;},removeEventListener:()=>{listener=null;}};
    const unsubscribe=subscribeRoles(()=>called++);
    const extra={...blankRole(),name:'测试部',duty:'测试任务'};
    const roles=departmentDefaults();
    roles[3].permissions.edit=true;
    saveRoles([...roles,extra]);
    assert.equal(getRoles()[3].permissions.edit,false);
    assert.equal(getRoles().at(-1).name,'测试部');
    assert.equal(called,1);
    const current=getRoles();
    assert.equal(current,getRoles());
    globalThis.window.localStorage.setItem=()=>{throw Error('storage full');};
    assert.throws(()=>saveRoles(roles),/尚未保存/);
    assert.equal(current,getRoles());
    stored='not json';
    listener({key:null});
    assert(getRoles().every(r=>!r.enabled));
    assert(registryWarning());
    unsubscribe();
    assert.equal(listener,null);
  } finally { globalThis.window=original; }
});
