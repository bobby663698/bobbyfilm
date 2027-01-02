import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { editorRequest } from '../packages/bobbyfilm/editor/server/creator-hub.mjs';

test('operator package: roles, review, key replacement, comments, revoke, rotate and identity preservation', { timeout: 45000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-deploy-'));
  const script = name => fileURLToPath(new URL('./creator-' + name + '.mjs', import.meta.url));
  const file = name => join(dir, name + '.json');
  const execute = (cmd, ...args) => execFileSync(process.execPath, [script(cmd), ...args], {stdio:'pipe', encoding:'utf8'});
  const manage = (op,id,target=id) => execute('members',op,dir,id,id === 'reviewer' ? 'moderator' : 'member', file(target));
  let service;
  t.after(async () => {
    if (service && service.exitCode === null && service.signalCode === null) {
      const stopped = once(service,'exit');
      service.kill();
      await stopped;
    }
    rmSync(dir, {recursive:true, force:true});
  });
  manage('add','reviewer');
  assert.throws(()=> manage('disable','reviewer'));
  service = spawn(process.execPath, [script('service'),join(dir,'data'),file('members'),'0'], {stdio:['ignore','pipe','inherit']});
  const [msg] = await Promise.race([once(service.stdout,'data'), once(service,'exit').then(()=>{throw Error('Service failed');})]);
  const base = 'http://127.0.0.1:' + String(msg).trim().split(' ').at(-1);
  const act = (id, body={}) => editorRequest(body, {
    BOBBYFILM_CREATORS_URL:base, BOBBYFILM_CREATOR_KEY:JSON.parse(readFileSync(file(id),'utf8')).key,
  });
  manage('add','author');
  manage('add','reader');
  assert.throws(()=>manage('add','other','reader'));
  assert.throws(()=>manage('add','author','duplicate'));
  for (const id of ['reader','author','reviewer']) {
    assert.equal(execute('client',base,file(id)).trim(),'Creator connection verified');
    await act(id,{op:'profile',name:id});
  }
  const {posts:[{id}]} = await act('author',{op:'submit',kind:'skill',url:'https://example.org/skill',title:'Skill'});
  await assert.rejects(act('reader',{op:'approve',id}),{status:403});
  assert.equal((await act('reader')).posts.length,0);
  await act('reviewer',{op:'approve',id});
  await act('reader',{op:'comment',id,text:'Useful'});
  manage('rotate','reader','new_reader');
  await assert.rejects(act('reader'),{status:401});
  assert.equal((await act('new_reader')).posts[0].comments[0].text,'Useful');
  manage('disable','author');
  await assert.rejects(act('author'),{status:401});
  assert.throws(()=>manage('add','author','reuse'));
  manage('rotate','author','restored');
  assert.equal((await act('restored')).me.id,'author');
  await act('restored',{op:'remove',id});
  assert.deepEqual((await act('new_reader')).posts,[]);
});
