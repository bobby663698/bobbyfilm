import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftVtt } from './canvas-captions.ts';
import { canvasSequence } from './canvas-sequence.ts';
test('English draft follows reordered footage at an existing timeline offset, never injecting markup', () => {
  const file = {kind:'video' as const, path:'assets/bag.mp4', durationMs:8000};
  const part = {path:file.path,mtimeMs:1, start:4, end:7, words:[{token:'<Hello>', start:4.31,end:5.11}]};
  const next = {...part,start:0,end:1,words:[{token:'Last.', start:.2,end:.9}]};
  const plan = canvasSequence([file,file], [{docIndex:0,lane:'a',role:'video',blocks:[{endMs:2000}]}] as never, undefined,[part,next]);
  assert.ok('ops' in plan);
  const text = draftVtt(plan.ops,[part,next]);
  assert.match(text!,/00:00:02.310 --> 00:00:03.110\n&lt;Hello&gt;/);
  assert.match(text!,/00:00:05.200 --> 00:00:05.900\nLast\./);
  assert.equal(draftVtt(plan.ops,[next,part]),null);
  assert.equal(draftVtt(plan.ops,[part,{...next,words:part.words}]),null);
  assert.equal(draftVtt(plan.ops,[part]),null);
});
