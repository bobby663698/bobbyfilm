import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rename, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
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
  const prior = process.env.BOBBYFILM_USER_DATA;
  process.env.BOBBYFILM_USER_DATA = join(dir,'userdata');
  t.after(() => { if (prior === undefined) delete process.env.BOBBYFILM_USER_DATA; else process.env.BOBBYFILM_USER_DATA=prior; });
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = id => join(dir,id,'bobbyfilm.html');
  const review = (id, content) => writeFile(join(dir,id,'.bobbyfilm','screening.json'),content);
  const editor = {HttpError, project: async id => ({id,name:id,path:join(dir,id)})};
  for (const id of ['a','b','c']) {
    await mkdir(join(dir,id,'.bobbyfilm'),{recursive:true});
    await writeFile(file(id),original);
    await writeFile(join(dir,id,'a.mp4'),'take-a');
  }
  const reopen = () => createBatchRefine(editor,createRefineWrites(HttpError),sample);
  const service = reopen();
  const preview = (query=request) => service.preview(query, new AbortController().signal);
  const confirm = p => service.confirm({token:p.token,ids:p.ready,count:p.ready.length});
  const text = id => readFile(file(id),'utf8');
  return {service, file, text, review, preview, confirm, reopen, editor, dir};
}

test('a new process restores the exact pre-edit text, never an old preview or another project’s receipt',async t=>{
  const {service,preview,confirm,text,dir,reopen}=await fixture(t);
  const expired=await preview({...request,ids:['c']});
  const result=await confirm(await preview());
  const beforeB=await text('b');
  const calls=JSON.stringify({dir,expired,rows:result.items});
  const child=`
    import assert from 'node:assert/strict';
    import { join } from 'node:path';
    import { createBatchRefine } from '${new URL('./batch-refine.mjs',import.meta.url)}';
    import { createRefineWrites } from '${new URL('./assist-refine-writes.mjs',import.meta.url)}';
    class HttpError extends Error { constructor(status) { super(); this.status=status; } }
    const {dir,expired,rows}=JSON.parse(process.argv[1]);
    const editor={HttpError,project:async id=>({id,path:join(dir,id)})};
    const service=createBatchRefine(editor,createRefineWrites(HttpError),async()=>assert.fail('no automatic preview'));
    const {items}=await service.state({ids:['a','b','c']});
    assert.deepEqual(items.map(r=>r.status),['applied','applied','idle']);
    assert.deepEqual(items.slice(0,2),rows);
    assert.ok(!JSON.stringify(items).includes('<section'));
    await assert.rejects(service.confirm({token:expired.token,ids:['c'],count:1}),{status:409});
    await assert.rejects(service.undo({id:'a',receipt:rows[1].receipt}),{status:409});
    await service.undo({id:'a',receipt:rows[0].receipt});
  `;
  await promisify(execFile)(process.execPath,['--input-type=module','-e',child,calls],{windowsHide:true});
  assert.equal(await text('a'),original);
  assert.equal(await text('b'),beforeB);
  await assert.rejects(service.undo({id:'a',receipt:result.items[0].receipt}),{status:409});
  const fresh=reopen();
  assert.deepEqual((await fresh.state({ids:['a','b','c']})).items.map(r=>r.status),['restored','applied','idle']);
  const same=()=>reopen().undo({id:'b',receipt:result.items[1].receipt});
  const outcomes=await Promise.allSettled([same(),same()]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(outcomes.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(await text('b'),original);
});

test('mixed batch preview keeps the already applied receipt, counts and undo without applying it twice',async t=>{
  const {preview,confirm,text,reopen,file}=await fixture(t);
  const a=(await confirm(await preview({...request,ids:['a']}))).items[0];
  assert.equal(a.count,1);
  assert.equal(a.locked,1);
  const edited=await text('a');
  const service=reopen();
  const mixed=()=>service.preview({...request,scope:'batch',atMs:0,batchIds:request.ids},new AbortController().signal);
  const p=await mixed();
  assert.deepEqual(p.ready,['b']);
  assert.deepEqual(p.items[0],a);
  assert.equal(p.first,'b');
  assert.equal(await text('a'),edited);
  const b=(await service.confirm({token:p.token,ids:p.ready,count:1})).items[0];
  assert.equal(await text('a'),edited);
  const full=await mixed();
  assert.deepEqual(full.items,[a,b]);
  assert.equal(full.token,null);
  assert.deepEqual(full.ready,[]);
  await service.undo({id:'a',receipt:a.receipt});
  assert.equal(await text('a'),original);
  // A prior receipt must still be checked against current media before being shown again.
  const source=join(file('b'),'..','a.mp4');
  await rename(source,source+'.old');
  await writeFile(source,'take-b');
  const changed=await mixed();
  assert.equal(changed.items[1].status,'conflict');
  assert.equal(changed.items[1].receipt,null);
  await assert.rejects(service.undo({id:'b',receipt:b.receipt}),{status:409});
});

test('a newer receipt supersedes a service’s old in-memory state even if film bytes repeat',async t=>{
  const {service,reopen,preview,confirm,text}=await fixture(t);
  const ids=['a'];
  const a=(await confirm(await preview({...request,ids}))).items[0];
  const edited=await text('a');
  const next=reopen();
  await next.undo({id:'a',receipt:a.receipt});
  const p=await next.preview({...request,ids},new AbortController().signal);
  const b=(await next.confirm({token:p.token,ids,count:1})).items[0];
  assert.equal(await text('a'),edited);
  assert.notEqual(a.receipt,b.receipt);
  assert.deepEqual((await service.state({ids})).items,[b]);
  await assert.rejects(service.undo({id:'a',receipt:a.receipt}),{status:409});
  await service.undo({id:'a',receipt:b.receipt});
  assert.equal(await text('a'),original);
});

test('ordinary single-film undo cannot bypass the batch journal with a copy of a receipt',async t=>{
  const {editor,dir,text}=await fixture(t);
  const writes=createRefineWrites(HttpError);
  const service=createBatchRefine(editor,writes,sample);
  const ids=['a'];
  const {token}=await service.preview({...request,ids},new AbortController().signal);
  const {items}=await service.confirm({token,ids,count:1});
  const kept=await text('a');
  const store=join(dir,'userdata','batch-refine');
  const record=JSON.parse(await readFile(join(store,(await readdir(store))[0]),'utf8'));
  await assert.rejects(writes.undo('a',join(dir,'a'),record.undo,true),{status:409});
  assert.equal(await text('a'),kept);
  await service.undo({id:'a',receipt:items[0].receipt});
  assert.equal(await text('a'),original);
});

test('after a restart, manual edits, approval and media replacement protect each project independently',async t=>{
  const {file,review,text,preview,confirm,reopen}=await fixture(t);
  const ids=['a','b','c'];
  const {items}=await confirm(await preview({...request,ids}));
  const manual=await text('a')+'<!-- user change -->';
  await writeFile(file('a'),manual);
  await review('b','{"items":[{"state":"approved"}]}');
  const source=join(file('c'),'..','a.mp4');
  await rename(source,source+'.old');
  await writeFile(source,'take-c');
  const kept=await Promise.all(ids.map(text));
  const restore=i=>reopen().undo({id:ids[i],receipt:items[i].receipt});
  for(const i of [0,1,2])await assert.rejects(restore(i),{status:409});
  const state=await reopen().state({ids});
  assert.deepEqual(state.items.map(row=>row.status),['conflict','approved','conflict']);
  assert.ok(state.items.every(row=>row.receipt===null));
  assert.deepEqual(await Promise.all(ids.map(text)),kept);
  await review('b','{}');
  await restore(1);
  assert.equal(await text('b'),original);
  assert.equal(await text('a'),manual);
});

test('a failed pair is re-previewed explicitly; cancelled and completed projects do not run again',async t=>{
  const {editor,file,dir,preview,text,reopen}=await fixture(t);
  await mkdir(join(dir,'d'));
  await writeFile(file('d'),original);
  await writeFile(join(dir,'d','a.mp4'),'take-d');
  const ids=['a','b','c','d'];
  const control=new AbortController();
  const writes=createRefineWrites(HttpError);
  const applied=[];
  const service=createBatchRefine(editor,{...writes,apply:async(id,...args)=>{
    applied.push(id);
    if(id==='c')control.abort();
    if(id==='b'||id==='c')throw new Error('simulated write failure');
    return writes.apply(id,...args);
  }},sample);
  const p=await service.preview({...request,ids},new AbortController().signal);
  const result=await service.confirm({token:p.token,ids,count:4},control.signal);
  assert.deepEqual(result.items.map(r=>r.status),['applied','failed','failed','cancelled']);
  assert.deepEqual(applied,['a','b','c']);
  const saved=await text('a');
  const fresh=reopen();
  const state=await fresh.state({ids});
  assert.deepEqual(state.items,result.items);
  const failures=state.items.filter(r=>r.status==='failed').map(r=>r.id);
  assert.deepEqual(failures,['b','c']);
  assert.deepEqual(state.items.filter(r=>r.retry).map(r=>r.id),failures);
  assert.equal(state.items[1].retry.batch,state.items[2].retry.batch);
  assert.deepEqual(state.items[1].retry.values,request.values);
  await writeFile(file('c'),original+'<!-- before retry -->');
  const retry=await fresh.preview({...request,ids:failures},new AbortController().signal);
  assert.deepEqual(retry.ready,['b','c']);
  await assert.rejects(fresh.confirm({token:retry.token,ids,count:4}),{status:409});
  const retried=await fresh.confirm({token:retry.token,ids:failures,count:2});
  assert.deepEqual(retried.items.map(r=>r.status),['applied','applied']);
  assert.equal(await text('a'),saved);
  assert.equal(await text('d'),original);
  assert.deepEqual((await reopen().state({ids})).items.map(r=>r.status),['applied','applied','applied','cancelled']);
  await reopen().undo({id:'c',receipt:retried.items[1].receipt});
  assert.equal(await text('c'),original+'<!-- before retry -->');
  assert.deepEqual((await preview({...request,ids:['a','b']})).ready,[]);
});

test('explicit stop keeps the completed film and cancels only the unstarted remainder',async t=>{
  const {editor,text,reopen}=await fixture(t);
  const writes=createRefineWrites(HttpError);
  const started=Promise.withResolvers(), gate=Promise.withResolvers();
  const service=createBatchRefine(editor,{...writes,apply:async(...args)=>{
    const result=await writes.apply(...args);
    started.resolve();
    await gate.promise;
    return result;
  }},sample);
  const ids=['a','b','c'];
  const preview=()=>service.preview({...request,ids},new AbortController().signal);
  const discarded=await preview();
  service.cancel({token:discarded.token});
  await assert.rejects(service.confirm({ids,count:3,token:discarded.token}),{status:409});
  const {token}=await preview();
  const running=service.confirm({ids,count:3,token});
  await started.promise;
  try {
    assert.throws(()=>service.cancel({token:'wrong'}),{status:409});
    assert.deepEqual(service.cancel({token}),{cancelled:true});
  } finally { gate.resolve(); }
  const {items}=await running;
  assert.deepEqual(items.map(r=>r.status),['applied','cancelled','cancelled']);
  assert.ok(items.every(r=>!r.retry));
  assert.deepEqual((await reopen().state({ids})).items,items);
  assert.equal(await text('b'),original);
  assert.equal(await text('c'),original);
  await reopen().undo({id:'a',receipt:items[0].receipt});
  assert.equal(await text('a'),original);
});

test('a cancelled preview yields no token even if the last comparison finished after cancellation',async t=>{
  const {editor,text,reopen}=await fixture(t);
  const controller=new AbortController();
  const service=createBatchRefine(editor,createRefineWrites(HttpError),async data=>{
    controller.abort();
    return sample(data);
  });
  await assert.rejects(service.preview({...request,ids:['a']},controller.signal),{name:'AbortError'});
  assert.equal((await reopen().state({ids:['a']})).items[0].status,'idle');
  assert.equal(await text('a'),original);
});

test('unwritable storage blocks confirmation; a damaged snapshot never replaces a film',async t=>{
  const {dir,preview,confirm,reopen,text}=await fixture(t);
  const query={...request,ids:['a']};
  const store=join(dir,'userdata','batch-refine');
  await mkdir(join(dir,'userdata'));
  const p=await preview(query);
  await writeFile(store,'directory unavailable');
  assert.notEqual((await confirm(p)).items[0].status,'applied');
  assert.equal(await text('a'),original);
  await rm(store);
  const applied=await confirm(await preview(query));
  const kept=await text('a');
  const file=join(store,(await readdir(store))[0]);
  const record=JSON.parse(await readFile(file,'utf8'));
  record.undo.text+='<!-- invalid -->';
  await writeFile(file,JSON.stringify(record));
  await assert.rejects(reopen().undo({id:'a',receipt:applied.items[0].receipt}),{status:409});
  assert.equal((await reopen().state({ids:['a']})).items[0].receipt,null);
  assert.equal(await text('a'),kept);
});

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
