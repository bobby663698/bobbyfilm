import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readOnOpen} from './open-read.ts';
test('a transient cold project read can retry once with a fresh signal',async()=>{
  for(const error of [new DOMException('elapsed','TimeoutError'),{status:503},{status:504}]){
    const seen=new Set();
    const value=await readOnOpen(async signal=>{assert(!seen.has(signal));seen.add(signal);if(seen.size===1)throw error;return 1;},()=>true);
    assert.equal(value,1);assert.equal(seen.size,2);
  }
});
test('an adopted snapshot, missing project, permission failure or user cancellation cannot retry',async()=>{
  for(const [err,live] of [[{status:503},false],[{status:401},true],[{status:404},true],[{status:410},true],[{name:'AbortError'},true]]){
    let calls=0;
    await assert.rejects(readOnOpen(async()=>{calls++;throw err;},()=>live));
    assert.equal(calls,1);
  }
  let failures=0;
  await assert.rejects(readOnOpen(async()=>{failures++;throw {status:503};},()=>true));
  assert.equal(failures,2);
});
