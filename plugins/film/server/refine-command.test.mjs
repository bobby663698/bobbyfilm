import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createBatchRefine } from './batch-refine.mjs';
import { createRefineWrites } from './assist-refine-writes.mjs';

class HttpError extends Error {
  constructor(status,message) { super(message);this.status=status; }
}
const initial='<section><video id="v1" src="take.mp4#t=0,3"></video><video id="v2" at="3" src="take.mp4#t=3,6"></video></section>\n'+
  '<section locked><video id="locked" at="6" src="take.mp4#t=0,1"></video></section>\n'+
  '<section><audio id="voice" src="take.mp4#t=0,6"></audio></section>\n';
const batchIds=['p','q','r'];
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'bf-command-'));
  const prior=process.env.BOBBYFILM_USER_DATA;
  process.env.BOBBYFILM_USER_DATA=join(dir,'userdata');
  t.after(()=>{if(prior===undefined)delete process.env.BOBBYFILM_USER_DATA;else process.env.BOBBYFILM_USER_DATA=prior;});
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=id=>join(dir,id,'bobbyfilm.html');
  const text=id=>readFile(file(id),'utf8');
  const review=(id,state)=>writeFile(join(dir,id,'.bobbyfilm','screening.json'),JSON.stringify({items:[{state}]}));
  for(const id of batchIds){
    await mkdir(join(dir,id,'.bobbyfilm'),{recursive:true});
    await writeFile(file(id),initial);await writeFile(join(dir,id,'take.mp4'),'identity-'+id);
  }
  const samples=[];
  const editor={HttpError,project:async id=>({id,path:join(dir,id)})};
  const service=createBatchRefine(editor,createRefineWrites(HttpError),async data=>{
    samples.push(data);return {before:'before',after:'after'};
  });
  const preview=(scope,ids,command,atMs=0,extra={})=>service.preview({scope,ids,batchIds,atMs,command,...extra},new AbortController().signal);
  const confirm=(p,count=p.ready.length)=>service.confirm({token:p.token,ids:p.ready,count});
  return {service,preview,confirm,samples,file,text,review};
}

test('one sentence previews and writes only the specified clip, film, selection or frozen batch',async t=>{
  const {service,preview,confirm,samples,text}=await setup(t);
  for(const [scope,ids,command,clips] of [
    ['current-clip',['p'],'把当前片段提亮10%，对比度降低5%',1],
    ['single',['q'],'这条视频亮度提高10%',2],
    ['selected',['p','r'],'选中的视频亮度 +10%',2],
    ['batch',batchIds,'整批提亮10%',2],
  ]){
    const p=await preview(scope,ids,command,scope==='current-clip'?3500:0);
    assert.deepEqual(p.ready,ids);
    assert.equal(p.scope,scope);
    assert.equal(p.values.brightness,10);
    if(scope==='current-clip'){
      assert.equal(p.values.contrast,-5);
      assert.equal(samples.at(-1).range[0],3.5);
    }
    for(const id of batchIds)assert.equal(await text(id),initial);
    await assert.rejects(confirm(p,0),{status:409});
    const result=await confirm(p);
    assert.equal(result.items.length,ids.length);
    for(const row of result.items){
      assert.equal(row.status,'applied');
      assert.equal(row.count,clips);
      const edited=await text(row.id);
      assert.equal((edited.match(/--fx-brightness:\s*110%/g)??[]).length,clips);
      if(clips===1)assert.match(edited,/id="v2"[^>]+--fx-brightness/);
      assert.match(edited,/<audio id="voice" src="take.mp4#t=0,6"><\/audio>/);
      assert.match(edited,/<video id="locked" at="6" src="take.mp4#t=0,1"><\/video>/);
      await service.undo({id:row.id,receipt:row.receipt});
    }
    for(const id of batchIds)assert.equal(await text(id),initial);
  }
});

test('commands require a precise supported action, exact scope and valid subset',async t=>{
  const {preview,text,samples}=await setup(t);
  for(const cmd of ['','亮一点','整批提亮10%','亮度提高51%','提亮0%','亮度+10%，删除音轨','提亮10%并降噪','亮度+10%，亮度-2%','<script>','提亮3.4%','increase brightness by -10%']){
    await assert.rejects(preview('single',['p'],cmd),{status:400});
  }
  for(const [scope,ids] of [['wrong',['p']],['batch',['p']],['selected',['p','else']],['single',['p','q']],['current-clip',[]]]){
    await assert.rejects(preview(scope,ids,'提亮10%'),{status:400});
  }
  await assert.rejects(preview('current-clip',['p'],'提亮10%',-1),{status:400});
  await assert.rejects(preview('single',['p'],'提亮10%',0,{html:'anything'}),{status:400});
  assert.equal(samples.length,0);
  for(const id of batchIds)assert.equal(await text(id),initial);
});

test('clip time never broadens to all videos when missing, ambiguous or locked',async t=>{
  const {preview,file}=await setup(t);
  for(const [atMs,status] of [[6050,'locked'],[18000,'empty']]){
    const p=await preview('current-clip',['p'],'提亮10%',atMs);
    assert.equal(p.token,null);assert.equal(p.items[0].status,status);
  }
  await writeFile(file('p'),initial+'<section><video id="another" src="take.mp4#t=0,3"></video></section>');
  const p=await preview('current-clip',['p'],'提亮10%',100);
  assert.equal(p.token,null);assert.equal(p.items[0].status,'ambiguous');
});

test('five languages express an identical bounded color operation',async t=>{
  const {preview}=await setup(t);
  for(const cmd of ['亮度提高10%，饱和度降低5%','increase brightness by 10% and lower saturation by 5%','subir brillo 10% y bajar saturación 5%','明るさを10%上げる、彩度を5%下げる','밝기 10% 높이기, 채도 5% 낮추기']){
    const p=await preview('single',['p'],cmd);
    assert.deepEqual(p.values,{brightness:10,contrast:0,saturate:-5});
  }
});

test('the command snapshot survives retries without touching newly approved or edited projects',async t=>{
  const {preview,confirm,service,review,file,text}=await setup(t);
  const p=await preview('batch',batchIds,'整批提亮10%');
  await review('q','approved');
  await writeFile(file('r'),initial+'<!-- keep -->');
  const first=await confirm(p);
  assert.deepEqual(first.items.map(r=>r.status),['applied','approved','conflict']);
  const kept=await text('p');
  const retry=await preview('selected',['r'],'提亮10%');
  assert.deepEqual((await confirm(retry)).items.map(r=>r.status),['applied']);
  assert.equal(await text('q'),initial);assert.equal(await text('p'),kept);
  await writeFile(file('p'),kept+'<!-- later -->');
  await assert.rejects(service.undo({id:'p',receipt:first.items[0].receipt}),{status:409});
  assert.equal(await text('p'),kept+'<!-- later -->');
});
test('current clip does not fall through a locked or absent picture to a hidden track or a disabled instance',async t=>{
  const {preview,confirm,samples,file,text}=await setup(t);
  const locked='<section locked><video id="A" src="take.mp4#t=0,4"></video></section>\n';
  for(const background of [
    '<section hidden><video id="B" src="take.mp4#t=0,2"></video></section>\n',
    '<section><video id="B" disabled src="take.mp4#t=0,2"></video></section>\n',
  ]){
    for(const prefix of [locked,'']){
      const source=prefix+background;
      await writeFile(file('p'),source);
      const p=await preview('current-clip',['p'],'提亮10%',500);
      assert.deepEqual(p.ready,[]);
      assert.equal(p.token,null);
      assert.equal(p.items[0].status,prefix?'locked':'empty');
      await assert.rejects(confirm(p),{status:409});
      assert.equal(samples.length,0);
      assert.equal(await text('p'),source);
    }
  }
});

test('current clip cannot silently redirect to an editable overlapping track while another picture is locked',async t=>{
  const {preview,samples,file,text}=await setup(t);
  const html='<section locked><video id="one" src="take.mp4#t=0,4"></video></section>\n'+
    '<section><video id="two" src="take.mp4#t=0,2"></video></section>\n';
  await writeFile(file('p'),html);
  const p=await preview('current-clip',['p'],'提亮10%',500);
  assert.equal(p.items[0].status,'ambiguous');
  assert.equal(p.token,null);assert.equal(samples.length,0);
  assert.equal(await text('p'),html);
});

test('hidden and disabled clips stay byte-identical through all scopes; audio-muted video remains visible',async t=>{
  const {service,preview,confirm,file,text}=await setup(t);
  const hidden='<section hidden>\n  <video id="invisible" src="take.mp4#t=0,3"></video>\n</section>\n';
  const disabled='<section>\n  <video id="inactive" disabled src="take.mp4#t=0,3"></video>\n</section>\n';
  const html=hidden+disabled+'<section muted>\n  <video id="shown" src="take.mp4#t=0,3"></video>\n</section>\n';
  for(const id of batchIds)await writeFile(file(id),html);
  for(const scope of ['current-clip','single','selected','batch']){
    const ids=scope==='batch'?batchIds:scope==='selected'?['p','q']:['p'];
    const p=await preview(scope,ids,'提亮10%',scope==='current-clip'?500:0);
    assert.deepEqual(p.ready,ids);
    const out=await confirm(p);
    for(const row of out.items){
      assert.equal(row.count,1);assert.equal(row.locked,0);
      const changed=await text(row.id);
      assert.ok(changed.includes(hidden));assert.ok(changed.includes(disabled));
      assert.match(changed,/id="shown"[^>]*--fx-brightness/);
      await service.undo({id:row.id,receipt:row.receipt});
      assert.equal(await text(row.id),html);
    }
  }
});

test('current clip uses the same half-open millisecond and frame boundaries as Film, including preview end',async t=>{
  const {service,preview,confirm,samples,file,text}=await setup(t);
  for(const [start,trim,extra] of [['0.1','0,0.2',''],['0.1','0,0.4',' speed="2" data-bobbyfilm-frame-cut="30"']]){
    const source='<section><video id="one" at="'+start+'" src="take.mp4#t='+trim+'"'+extra+'></video>'+
      '<video id="two" at="0.3" src="take.mp4#t=0,1"></video></section>\n';
    await writeFile(file('p'),source);
    for(const [atMs,id,end] of [[300,'two',1.3],[299,'one',0.3]]){
      const p=await preview('current-clip',['p'],'提亮10%',atMs);
      assert.deepEqual(p.ready,['p']);
      assert.equal(p.atMs,atMs);
      assert.deepEqual(samples.at(-1).range,[atMs===299?0.2:0.3,end]);
      assert.equal(samples.at(-1).frameMs,atMs===299?40:400);
      const [from,to]=samples.at(-1).range;
      assert.ok(Math.round(to*30)>Math.round(from*30));
      const row=(await confirm(p)).items[0];
      assert.equal(row.status,'applied');assert.equal(row.count,1);
      const changed=await text('p');
      assert.equal((changed.match(/--fx-brightness:\s*110%/g)??[]).length,1);
      assert.equal((changed.match(/brightness\(var\(--fx-brightness, 100%\)\)/g)??[]).length,1);
      assert.match(changed,new RegExp('id="'+id+'"[^>]*--fx-brightness'));
      await service.undo({id:'p',receipt:row.receipt});
      assert.equal(await text('p'),source);
    }
  }
});

test('at the last millisecond the comparison window cannot borrow a neighbouring or overlapping frame',async t=>{
  const {preview,file,text,samples,confirm,service}=await setup(t);
  const source='<section><video id="one" at="0.1" src="take.mp4#t=0,0.2"></video>'+
    '<video id="two" at="0.3" src="take.mp4#t=0,1"></video></section>\n'+
    '<section locked><video id="under" src="take.mp4#t=0,0.24"></video></section>\n';
  await writeFile(file('p'),source);
  const p=await preview('current-clip',['p'],'提亮10%',299);
  assert.equal(p.atMs,299);
  assert.deepEqual(p.ready,['p']);
  const [from,to]=samples.at(-1).range;
  assert.deepEqual([Math.round(from*30),Math.round(to*30)],[8,9]);
  assert.equal(samples.at(-1).frameMs,0);
  assert.ok(from>=0.24 && to<=0.3);
  const row=(await confirm(p)).items[0];
  assert.equal(row.status,'applied');assert.equal(row.count,1);
  const edited=await text('p');
  assert.match(edited,/id="one"[^>]*--fx-brightness/);
  assert.equal((edited.match(/--fx-brightness:\s*110%/g)??[]).length,1);
  assert.equal((edited.match(/brightness\(var\(--fx-brightness, 100%\)\)/g)??[]).length,1);
  await service.undo({id:'p',receipt:row.receipt});
  assert.equal(await text('p'),source);
  const subframe=source.replace('0,0.24','0,0.29');
  await writeFile(file('p'),subframe);
  const blocked=await preview('current-clip',['p'],'提亮10%',299);
  assert.equal(blocked.token,null);
  assert.equal(samples.length,1);
  assert.equal(await text('p'),subframe);
});
