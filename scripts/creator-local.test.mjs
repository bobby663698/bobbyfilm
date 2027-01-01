import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { editorRequest } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

test('three separate local creator roles survive a service restart and revoke access', { timeout: 30000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bobby-creator-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = String(probe.address().port);
  const endpoint = 'http://127.0.0.1:' + port;
  await new Promise(resolve => probe.close(resolve));
  const cli = fileURLToPath(new URL('./creator-local.mjs', import.meta.url));
  const run = (op, role) => execFileSync(process.execPath, [cli, op, dir, port, role], {stdio:['ignore','pipe','pipe'], encoding:'utf8'});
  const start = async () => {
    const proc = spawn(process.execPath, [cli, 'serve', dir, port], {stdio:['ignore','pipe','inherit']});
    await Promise.race([once(proc.stdout,'data'), once(proc,'exit').then(() => { throw Error('service exited'); })]);
    return proc;
  };
  let service;
  const stop = async () => {
    if (service && service.exitCode === null && service.signalCode === null) {
      const ended = once(service, 'exit');
      service.kill(); await ended;
    }
  };
  t.after(async () => { await stop(); rmSync(dir,{recursive:true,force:true}); });
  run('init', 'author');
  assert.throws(() => run('init', 'author'));
  const members = JSON.parse(readFileSync(join(dir,'members.json'),'utf8'));
  const act = (role, req={}) => editorRequest(req, { BOBBYFILM_CREATORS_URL:endpoint,
    BOBBYFILM_CREATOR_KEY:members.find(m=>m.id===role).key });
  service = await start();
  for (const role of ['author','moderator','reader']) {
    assert.equal(JSON.parse(run('check',role)).role,role);
    await act(role,{op:'profile', name:role});
  }
  assert.equal((await fetch(endpoint+'/v1/creators')).status,401);
  await act('reader',{op:'follow',id:'author',on:true});
  const {posts:[{id}]} = await act('author',{op:'submit',title:'QA',description:'Local',kind:'workflow',reuse:true,
    workflow:{name:'Demo',version:1,nodes:[{id:'input',kind:'input',x:0,y:0}],edges:[]}});
  assert.equal((await act('reader')).posts.length,0);
  await assert.rejects(act('author',{op:'approve',id}),{status:403});
  await act('moderator',{op:'approve',id});
  assert.equal((await act('reader')).notifications[0].type,'new');
  await act('reader',{op:'like',id,on:true});
  await act('reader',{op:'comment',id,text:'Reviewed'});
  await stop();
  service = await start();
  const item = (await act('reader')).posts[0];
  assert.equal(item.workflow.name,'Demo');
  assert.equal(item.likes,1);
  assert.equal(item.comments[0].text,'Reviewed');
  await act('author',{op:'remove',id});
  assert.equal((await act('reader')).posts.length,0);
});
