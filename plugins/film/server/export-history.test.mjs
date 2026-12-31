import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {rememberExport, exportsForReview, reviewFile} from './export-history.mjs';
import {screeningRoute} from './screening.mjs';

test('restart recovers only trusted project-local receipts, notes and approval at the same output version',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bf-history-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const home=join(root,'editor'), file=join(root,'clip.mp4'), html=join(root,'bobbyfilm.html');
  await writeFile(file,'movie');await writeFile(html,'<section></section>');
  const job={project:'p',id:'0123456789ab',status:'done',kind:'video',label:'film',ask:{kind:'video'},outputs:[file],
    at:Date.now()+1000,finishedAt:Date.now()+3000,bytes:5};
  const list=(live=[],id='p',path=root)=>exportsForReview(id,path,live,home);
  const call=async(body,live=[])=>{
    const res={writeHead(status){assert.equal(status,200)},end(json){this.body=JSON.parse(json)}};
    await screeningRoute({method:body?'POST':'GET',url:'/screening'},res,root,'screening',async()=>body,
      {project:'p',jobs:await list(live),captions:async()=>[]});
    return res.body;
  };
  await rememberExport(root,job,home);
  assert.equal((await list([job])).length,1);
  const item=(await call(null,[job])).items[0];assert.equal(item.canRefine,true);
  await call({itemId:item.id,projectId:'p',note:'Check',frameMs:230},[job]);
  await call({action:'state',id:item.id,state:'approved'},[job]);
  assert.equal((await list())[0].previousSession,true);
  const restored=await call();assert.equal(restored.visible[0].id,item.id);
  assert.equal(restored.visible[0].state,'approved');assert.equal(restored.notes[0].sourceVersion,item.version);
  assert.equal(await reviewFile('p',root,[],job.id,item.version,home),file);
  assert.equal(await reviewFile('p',root,[],job.id,'bad',home),null);
  assert.equal(await reviewFile('p',root,[],job.id,null,home),null);
  assert.equal(await reviewFile('p',root,[job],job.id,null,home),file);
  assert.deepEqual(await list([],'other'),[]);assert.deepEqual(await list([],'p',join(root,'wrong')),[]);
  await writeFile(html,'<section>edited</section>');await utimes(html,new Date(job.at-1000),new Date(job.at-1000));
  assert.equal((await call()).items[0].canRefine,false);
  await writeFile(file,'other');assert.equal(await reviewFile('p',root,[],job.id,item.version,home),null);
  assert.equal((await call()).items.length,0);assert.equal((await call()).notes[0].note,'Check');
  assert.equal(await readFile(file,'utf8'),'other');
});
test('partial exports and missing timeline identity never forward playhead as project time',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bf-time-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const home=join(root,'editor'),file=join(root,'v.mp4');await writeFile(file,'v');
  await writeFile(join(root,'bobbyfilm.html'),'<section></section>');
  const j={project:'p',id:'0123456789ab',kind:'video',label:'film',outputs:[file],status:'done',
    at:Date.now()+1000,finishedAt:Date.now()+3000,ask:{kind:'video',range:[1,2]}};
  await rememberExport(root,j,home);
  const res={writeHead(){},end(body){this.store=JSON.parse(body)}};
  await screeningRoute({method:'GET',url:'/screening'},res,root,'screening',async()=>{},
    {project:'p',jobs:await exportsForReview('p',root,[],home)});
  assert.equal(res.store.visible[0].canRefine,false);
});
