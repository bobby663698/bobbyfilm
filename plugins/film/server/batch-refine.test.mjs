import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBatchRefine } from './batch-refine.mjs';
import { createRefineWrites } from './assist-refine-writes.mjs';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const original = '<section><video id="a" src="a.mp4#t=0,3"></video></section>'
  + '<section locked><video id="locked" src="locked.mp4#t=0,3"></video></section>'
  + '<section><audio id="audio" src="audio.wav#t=0,3"></audio></section>\n';
const request = { ids: ['a','b'], values: { brightness: -12, contrast: 8, saturate: 0 } };
const sample = async ({ candidate }) => {
  assert.match(candidate, /--fx-brightness:\s*88%/);
  return { before: 'before', after: 'after' };
};
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bf-refine-multi-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = id => join(dir,id,'bobbyfilm.html');
  const review = (id, content) => writeFile(join(dir,id,'.bobbyfilm','screening.json'),content);
  const editor = {HttpError, project: async id => ({id,name:id,path:join(dir,id)})};
  for (const id of ['a','b','c']) {
    await mkdir(join(dir,id,'.bobbyfilm'),{recursive:true});
    await writeFile(file(id),original);
    await writeFile(join(dir,id,'a.mp4'),'take-a');
  }
  const service = createBatchRefine(editor,createRefineWrites(HttpError),sample);
  const preview = (query=request) => service.preview(query, new AbortController().signal);
  const confirm = p => service.confirm({token:p.token,ids:p.ready,count:p.ready.length});
  const text = id => readFile(file(id),'utf8');
  return {service, file, text, review, preview, confirm};
}

test('three independent films: count, project binding, exact undo, duplicate requests and locked tracks',async t=>{
  const {service,preview,confirm,text}=await fixture(t);
  const p=await preview();
  assert.deepEqual(p.ready,['a','b']);
  assert.equal(p.first,'a');
  assert.ok(!JSON.stringify(p).includes('bobbyfilm.html'));
  assert.equal(await text('a'),original);
  await assert.rejects(service.confirm({token:p.token,ids:p.ready,count:1}),{status:409});
  await assert.rejects(service.confirm({token:p.token,ids:['a','c'],count:2}),{status:409});
  const both=await Promise.allSettled([confirm(p),confirm(p)]);
  assert.equal(both.filter(r=>r.status==='fulfilled').length,1);
  for(const id of p.ready){
    const saved=await text(id);
    assert.match(saved,/--fx-brightness/);
    assert.match(saved,/<section locked>\s*<video id="locked" src="locked.mp4#t=0,3"><\/video>\s*<\/section>/);
    assert.match(saved,/<audio id="audio" src="audio.wav#t=0,3"><\/audio>/);
  }
  assert.equal(await text('c'),original);
  const rows=(await service.state({ids:['a','b']})).items;
  await assert.rejects(service.undo({id:'b',receipt:rows[0].receipt}),{status:409});
  await service.undo({id:'a',receipt:rows[0].receipt});
  assert.equal(await text('a'),original);
  assert.notEqual(await text('b'),original);
  await service.undo({id:'b',receipt:rows[1].receipt});
  assert.equal(await text('b'),original);
});

test('confirmation skips newly approved films, retries failed entries only and preserves later edits',async t=>{
  const {service,preview,confirm,review,file,text}=await fixture(t);
  const p=await preview();
  await review('b',JSON.stringify({items:[{state:'approved'}]}));
  const result=await confirm(p);
  assert.deepEqual(result.items.map(i=>i.status),['applied','approved']);
  assert.equal(await text('b'),original);
  await review('b',JSON.stringify({items:[{state:'needsFix'}]}));
  const retry=await preview({...request,ids:['b']});
  await writeFile(file('b'),original+'<!-- late -->');
  assert.equal((await confirm(retry)).items[0].status,'conflict');
  const changed=await text('a');
  await review('a',JSON.stringify({items:[{state:'approved'}]}));
  const undo=()=>service.undo({id:'a',receipt:result.items[0].receipt});
  await assert.rejects(undo,{status:409});
  assert.equal(await text('a'),changed);
  await review('a','{}');
  await writeFile(file('a'),changed+'<!-- later -->');
  await assert.rejects(undo,{status:409});
  assert.equal(await text('a'),changed+'<!-- later -->');
});

test('invalid requests cannot supply markup, duplicate targets or evade approval',async t=>{
  const {preview,review,text}=await fixture(t);
  await assert.rejects(preview({...request,html:'<b>override</b>'}),{status:400});
  await assert.rejects(preview({...request,ids:['a','a']}),{status:400});
  await assert.rejects(preview({...request,values:{...request.values,brightness:'100'}}),{status:400});
  await review('a','{');
  await review('b',JSON.stringify({items:[{state:'approved'}]}));
  const p=await preview();
  assert.equal(p.token,null);
  assert.deepEqual(p.items.map(i=>i.status),['review','approved']);
  assert.equal(await text('a'),original);
});

test('same-path video replacement invalidates preview even if HTML, size and file name are unchanged', async t=>{
  const {preview,confirm,file,text}=await fixture(t);
  const p=await preview();
  assert.deepEqual(p.ready,['a','b']);
  const source=join(file('b'),'..','a.mp4');
  await rename(source,source+'.old');
  await writeFile(source,'take-b');
  const r=await confirm(p);
  assert.deepEqual(r.items.map(i=>i.status),['applied','conflict']);
  assert.equal(await text('b'),original);
  await rm(source);
  const missing=await preview({...request,ids:['b']});
  assert.deepEqual(missing.ready,[]);
  assert.equal(missing.items[0].status,'conflict');
});

test('an audio clip referencing the same MP4 and a pure audio project are untouched, locked targets are counted',async t=>{
  const {file,text,preview,confirm}=await fixture(t);
  const audio='<section>\n  <audio id="music" src="a.mp4#t=0,3"></audio>\n</section>';
  await writeFile(file('a'),'<section>\n  <video id="x" src="a.mp4#t=0,3"></video>\n</section>\n'+audio+'\n<section locked>\n  <video id="z" src="a.mp4#t=0,3"></video>\n</section>\n');
  await writeFile(file('b'),audio+'\n');
  const p=await preview();
  assert.deepEqual(p.ready,['a']);
  assert.equal(p.items[0].count,1);
  assert.equal(p.items[0].locked,1);
  const result=await confirm(p);
  assert.equal(result.items[0].locked,1);
  assert.ok((await text('a')).includes(audio));
  assert.equal(await text('b'),audio+'\n');
});

test('reopening drops the outdated receipt after manual edits and allows a fresh preview',async t=>{
  const {service,file,text,preview,confirm}=await fixture(t);
  const query={...request,ids:['a']};
  const result=await confirm(await preview(query));
  const old=result.items[0].receipt;
  const manual=(await text('a'))+'<!--manual-->';
  await writeFile(file('a'),manual);
  assert.equal((await service.state({ids:['a']})).items[0].receipt,null);
  await assert.rejects(service.undo({id:'a',receipt:old}),{status:409});
  assert.equal(await text('a'),manual);
  assert.deepEqual((await preview(query)).ready,['a']);
});
