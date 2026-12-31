import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveFilter, filterItems, upsertNote, validNote, revisionSheet, compareVersions, incrementalTargets, pinQueueVersion, readScreening, writeScreening, screeningRoute,
} from './screening.mjs';

test('three quick filters map to the five internal states', () => {
  assert.deepEqual(resolveFilter('todo').states, ['pending', 'recheck']);
  assert.deepEqual(resolveFilter('working').states, ['needsFix', 'fixing']);
  assert.deepEqual(resolveFilter('done').states, ['approved']);
  assert.equal(resolveFilter('todo').label, '待审核');
  assert.equal(resolveFilter('working').label, '需返修');
  assert.equal(resolveFilter('recheck').label, '待复查');
  const items = [
    { id: 'a', state: 'pending' }, { id: 'b', state: 'needsFix' },
    { id: 'c', state: 'fixing' }, { id: 'd', state: 'recheck' }, { id: 'e', state: 'approved' },
  ];
  assert.deepEqual(filterItems(items, 'todo').map((x) => x.id), ['a', 'd']);
  assert.deepEqual(filterItems(items, 'working').map((x) => x.id), ['b', 'c']);
  assert.deepEqual(filterItems(items, 'done').map((x) => x.id), ['e']);
  assert.equal(filterItems(items, 'all').length, 5);
});

test('notes keep author, source version and result; a selected revision sheet is readable', () => {
  let store = upsertNote({ notes: [] }, { itemId: 'cut-12', author: '小林', sourceVersion: 'v3', state: 'needsFix', note: '包扣遮挡', frameMs: 3400, rangeMs: [3400, 4800] });
  store = upsertNote(store, { itemId: 'cut-13', author: '阿明', sourceVersion: 'v3', state: 'approved', result: '已重剪', note: '字幕对齐' });
  assert.equal(store.notes.length, 2);
  assert.equal(store.notes[0].sourceVersion, 'v3');
  assert.equal(store.notes[0].author, '小林');
  const sheet = revisionSheet(store, ['cut-12']);
  assert.match(sheet, /返修单/);
  assert.match(sheet, /3\.40s–4\.80s/);
  assert.match(sheet, /来源版本：v3/);
  assert.match(sheet, /包扣遮挡/);
  assert.doesNotMatch(sheet, /字幕对齐/);
});

test('comparison exists only for two versions and maps duration changes; incremental export skips unchanged', () => {
  assert.equal(compareVersions({ id: 'v1', durationMs: 10000 }, null).canCompare, false);
  assert.equal(compareVersions({ id: 'v1', durationMs: 10000 }, { id: 'v1', durationMs: 10000 }).canCompare, false);
  const cmp = compareVersions({ id: 'v1', durationMs: 10000 }, { id: 'v2', durationMs: 15000 });
  assert.equal(cmp.canCompare, true);
  assert.equal(cmp.mapPosition(2000), 3000);
  const jobs = incrementalTargets([
    { id: 'a', version: 'v2' }, { id: 'a', version: 'v2' },
    { id: 'b', version: 'v2' }, { id: 'c', version: 'v2' }, { id: 'd', version: 'v3' },
  ], [
    { id: 'a', version: 'v2', status: 'done' },
    { id: 'b', version: 'v1', status: 'done' },
    { id: 'c', version: 'v2', status: 'failed' },
  ]);
  assert.deepEqual(jobs.map((j) => [j.id, j.reason]), [['b', 'changed'], ['c', 'broken'], ['d', 'new']]);
  assert.equal(pinQueueVersion({ id: 'a' }, 'v2').queuedVersion, 'v2');
  assert.equal(pinQueueVersion({ id: 'a', queuedVersion: 'v1' }, 'v2').queuedVersion, 'v1');
});

test('screening records persist in the project and survive a reload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bf-screen-'));
  try {
    const store = upsertNote(await readScreening(dir), { itemId: 'clip-1', author: '质检', sourceVersion: 'v5', note: '首帧偏暗' });
    await writeScreening(dir, store);
    const back = JSON.parse(await readFile(join(dir, '.bobbyfilm', 'screening.json'), 'utf8'));
    assert.equal(back.notes[0].sourceVersion, 'v5');
    assert.equal((await readScreening(dir)).notes.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('single-version comparison never throws; a 9.1 s note keeps its text, film, time and revision sheet', async () => {
  const cmp = compareVersions({ id: 'v1', durationMs: 9100 }, null);
  assert.equal(cmp.canCompare, false);
  assert.equal(cmp.mapPosition(9100), 9100);
  assert.equal(validNote({ text: '', filmId: '06', time: 9100 }), false);
  assert.equal(validNote({ text: '包扣遮挡', filmId: '06', time: 0 }), true);
  assert.equal(validNote({ text: '包扣遮挡', filmId: '06', time: 9100 }), true);

  const dir = await mkdtemp(join(tmpdir(), 'bf-screen-route-'));
  try {
    const call = async (body) => {
      const res = { status: 0, payload: null, writeHead(s) { this.status = s; }, end(t) { this.payload = JSON.parse(t); } };
      const req = { method: 'POST', url: '/api/screening' };
      assert.equal(await screeningRoute(req, res, dir, 'screening', async () => body), true);
      return res;
    };
    const saved = await call({ text: '9.1秒处英文重复字幕', filmId: '06', time: 9100, projectId: 'p1', version: 'v2', author: '质检' });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.note.note, '9.1秒处英文重复字幕');
    assert.equal(saved.payload.note.frameMs, 9100);
    assert.equal(saved.payload.note.itemId, '06');
    assert.equal(saved.payload.note.projectId, 'p1');
    assert.equal(saved.payload.note.sourceVersion, 'v2');
    const bad = await call({ text: '', filmId: '06', time: 9100 });
    assert.equal(bad.status, 422);
    const compared = await call({ action: 'compare', original: { id: 'v1', durationMs: 9100 }, modified: null, atMs: 9100 });
    assert.equal(compared.status, 200);
    assert.equal(compared.payload.canCompare, false);
    assert.equal(compared.payload.mappedMs, 9100);
    const sheet = await call({ action: 'sheet', ids: ['06'] });
    assert.match(sheet.payload.sheet, /9\.10s/);
    assert.match(sheet.payload.sheet, /9\.1秒处英文重复字幕/);
    assert.match(sheet.payload.sheet, /项目：p1/);
    assert.match(sheet.payload.sheet, /来源版本：v2/);
    const again = await readScreening(dir);
    assert.equal(again.notes.length, 1);
    assert.equal(again.notes[0].frameMs, 9100);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('registered finished exports populate screening without seeding, pin approval and notes to the file version', async t => {
  const {writeFile}=await import('node:fs/promises');
  const root=await mkdtemp(join(tmpdir(),'bf-screen-fresh-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,'first.mp4');
  await writeFile(file,'fixture-A');
  await writeFile(join(root,'bobbyfilm.html'),'<section></section>');
  const video={id:'test-output',project:'p',kind:'video',status:'done',outputs:[file],at:Date.now()+1000,ask:{}};
  const jobs=[video, {...video,id:'audio',kind:'audio'}, {...video,id:'waiting',status:'running'},
    {...video,id:'another',project:'other'}, {...video,id:'missing',outputs:[join(root,'gone.mp4')]},
    {...video,id:'unsafe',outputs:['../../file.mp4']}, {...video,id:'nonmovie',outputs:[join(root,'bobbyfilm.html')]}];
  const call=async body=>{
    const res={status:0,payload:null,writeHead(code){this.status=code},end(data){this.payload=JSON.parse(data)}};
    const req={method:body?'POST':'GET',url:'/api/screening'};
    await screeningRoute(req,res,root,'screening',async()=>body,{
      project:'p',jobs,captions:async()=>[{startMs:230,durMs:670,text:'one',alt:{zh:'一'}}],
    });
    return res;
  };
  const got=(await call()).payload;
  assert.equal(got.items.length,1);
  assert.equal(got.visible[0].outputId,video.id);
  assert.equal(got.visible[0].state,'pending');
  assert.equal(got.cues[0].startMs,230);
  assert.equal(got.cues[0].endMs,900);
  assert.equal(got.cues[0].translation,'一');
  assert.equal(JSON.stringify(got).includes('bf-screen-fresh-'),false);
  await assert.rejects(readFile(join(root,'.bobbyfilm','screening.json')),{code:'ENOENT'});
  const id=got.items[0].id;
  assert.equal((await call({action:'state',id,state:'approved'})).status,200);
  assert.equal((await call({itemId:id,note:'original',frameMs:230})).status,200);
  assert.equal((await call()).payload.items[0].state,'approved');
  await writeFile(file,'different output');
  const updated=(await call()).payload;
  assert.notEqual(updated.visible[0].id,id);
  assert.equal(updated.visible[0].state,'pending');
  assert.equal((await call({action:'state',id,state:'pending'})).status,422);
  assert.equal((await call({action:'state',id:updated.visible[0].id,state:'needsFix'})).status,200);
  const saved=await readScreening(root);
  assert.equal(saved.items.find(item=>item.id===id).state,'approved');
  assert.equal(saved.notes[0].itemId,id);
  assert.equal(saved.notes[0].note,'original');
  jobs.length=0;
  assert.deepEqual((await call()).payload.visible,[]);
  assert.equal((await call()).payload.notes.length,1);
});

test('existing manual screening entries keep their playback, author, marks and selection',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bf-screen-old-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const old={id:'old',file:'old.mp4',state:'approved',version:'1'};
  await writeScreening(root,{items:[old],notes:[{author:'QA',itemId:'old'}],selection:['old']});
  const reply={writeHead(){},end(body){this.got=JSON.parse(body)}};
  await screeningRoute({method:'GET',url:'/screening'},reply,root,'screening',async()=>{}, {project:'p',jobs:[]});
  assert.deepEqual(reply.got.visible,[old]);
  assert.deepEqual(reply.got.selection,['old']);
  assert.equal(reply.got.notes[0].author,'QA');
});

test('screening guards old exports against changed, missing or unparseable caption sidecars',async t=>{
  const {mkdir,writeFile,utimes}=await import('node:fs/promises');
  const root=await mkdtemp(join(tmpdir(),'bf-screen-sidecar-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'captions'));
  const movie=join(root,'review.mp4'),html=join(root,'bobbyfilm.html'),at=Date.now()+30000;
  await writeFile(movie,'clip fixture');
  const cue={startMs:230,durMs:450,text:'test'};
  const job={project:'p',kind:'video',id:'old',status:'done',outputs:[movie],at};
  const get=async(captions=async()=>[cue])=>{
    const res={writeHead(status){assert.equal(status,200)},end(text){this.body=JSON.parse(text)}};
    await screeningRoute({method:'GET',url:'/screening'},res,root,'screening',async()=>{},{
      project:'p',jobs:[job,{...job,id:'later',at:at+30000}],captions,
    });
    return res.body.visible.map(i=>[i.outputId,i.useProjectCues]);
  };
  const both=[['old',true],['later',true]],later=[['old',false],['later',true]],neither=[['old',false],['later',false]];
  for(const rel of ['captions/first take.vtt','captions/a.srt']){
    const file=join(root,rel);
    await writeFile(html,"<section><track kind='captions' src='"+rel+"'></section>");
    await writeFile(file,'WEBVTT\n\n00:00:00.230 --> 00:00:00.680\ntest\n');
    assert.deepEqual(await get(),both);
    await utimes(file,new Date(at+8000),new Date(at+8000));
    assert.deepEqual(await get(),later);
    assert.deepEqual(await get(async()=>{throw Error('bad captions')}),neither);
  }
  for(const input of ['<track src="captions/missing.vtt">','<track src="../outside.srt">','<track src=','<track data-src="captions/a.srt">']){
    await writeFile(html,input);assert.deepEqual(await get(),neither);
  }
  await writeFile(html,'<video src="review.mp4"></video>');
  assert.equal((await get(async()=>[])).length,2);
  await writeFile(join(root,'review.vtt'),'WEBVTT\n\n00:00:00.230 --> 00:00:00.680\ntest\n');
  await writeFile(join(root,'review.ja.vtt'),'WEBVTT\n\n00:00:00.230 --> 00:00:00.680\ntest\n');
  assert.deepEqual(await get(),both);
  await utimes(join(root,'review.ja.vtt'),new Date(at+8000),new Date(at+8000));
  assert.deepEqual(await get(),later);
});
