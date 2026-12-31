import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deriveReviewSuggestions, parseSrtWords, buildReviewReport } from './host-review-advisor.mjs';
import { hostAutocutRoute, planRoughCut } from './host-autocut.mjs';

const timed = (text, seconds = 10) => {
  const x = parseSrtWords(text, seconds);
  return deriveReviewSuggestions({ meta: { duration: seconds } }, x.words, 'cue');
};
const srt = 'WEBVTT\n\n00:00.210 --> 00:00.570\n开始！\n\n00:01.260 --> 00:03.170\nリュックはいかがでしょうか？';
test('a Chinese slate does not consume the Japanese opening question or turn a cue into word timing', () => {
  const x = timed(srt);
  assert.deepEqual(x.filter(r=>r.kind==='slate').map(r=>[r.startMs,r.endMs]), [[210,570]]);
  assert.ok(x.some(r=>r.kind==='question'&&r.state==='protect'&&r.startMs===1260));
  assert.ok(x.some(r=>r.kind==='opening'&&r.quote.includes('リュック')));
  assert.ok(!timed('00:00:00,010 --> 00:00:01,900\n开始介绍这款包吧').some(r=>r.kind==='slate'));
  assert.ok(!timed('00:00:00,010 --> 00:00:01,900\nTake two bags with you.').some(r=>r.kind==='slate'));
});
test('an explicit correction and repeat are review-only, distinct options stay protected', () => {
  const lines = ['00:00.200 --> 00:01.200\n这款手袋很轻', '00:01.550 --> 00:02.700\n这款手袋很轻！',
    '00:02.900 --> 00:04.300\n不对，我说错了。','00:04.400 --> 00:05.820\n这款包只有两只。'];
  const items=timed(lines.join('\n\n'));
  assert.ok(items.some(x=>x.kind==='repeat'&&x.startMs===200&&x.endMs===2700));
  assert.ok(items.some(x=>x.kind==='restart'&&x.startMs<=2900&&x.endMs>=4300));
  assert.ok(items.every(x=>!x.allowAutoCut));
  const y=timed('00:00.250 --> 00:02.080\nThis is the brown bag.\n\n00:02.500 --> 00:04.800\nThis is the blue bag.');
  assert.ok(y.some(x=>x.kind==='contrast'&&x.state==='protect'));
  assert.ok(!y.some(x=>x.kind==='repeat'));
});
test('temporary packing and an accessory are different signals, quiet evidence uses only the actual intersection', () => {
  const x=timed('00:01.250 --> 00:02.350\n先把填充纸拿出来。\n\n00:03.000 --> 00:05.000\n这是原装防尘袋和肩带。');
  assert.ok(x.some(q=>q.kind==='object'&&q.signal==='transcript'&&q.startMs===1250));
  assert.ok(x.some(q=>q.kind==='detail'&&q.state==='protect'));
  const spans=deriveReviewSuggestions({ meta:{duration:8},sound:{quiet:[[2.3,4.7]]},movement:[
    {start:4.6,end:5.6,kind:'object',detail:'transient'}]},[[0,1,'Hello.',null],[5,6,'strap',null]]);
  assert.deepEqual(spans.filter(q=>q.kind==='gap').map(q=>[q.startMs,q.endMs]),[[2300,4700]]);
  assert.ok(spans.find(q=>q.kind==='object')?.overlap.includes('detail'));
  assert.ok(spans.every(q=>q.allowAutoCut===false));
  assert.ok(planRoughCut(spans.map(x=>({...x,confidence:1}))).points.every(q=>q.action!=='remove'));
});
function wav() {
  const x=Buffer.alloc(44+16000*2*4);
  x.write('RIFF');x.writeUInt32LE(x.length-8,4);x.write('WAVEfmt ',8);x.writeUInt32LE(16,16);
  x.writeUInt16LE(1,20);x.writeUInt16LE(1,22);x.writeUInt32LE(16000,24);x.writeUInt32LE(32000,28);
  x.writeUInt16LE(2,32);x.writeUInt16LE(16,34);x.write('data',36);x.writeUInt32LE(x.length-44,40);
  return x;
}
test('review uses the actual digest and only one unambiguous sidecar, can run with text disabled, never saves a plan', async () => {
  const dir=await mkdtemp(join(tmpdir(),'bf-advisor-'));
  try {
    const media=join(dir,'host.wav');
    await writeFile(media,wav());await writeFile(join(dir,'host.vtt'),srt);
    const call=async extra=>{
      let answer;
      const request={method:'POST',async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({stage:'review-suggestions',save:false,input:{file:'host.wav',motion:false,audio:false,...extra}}));}};
      const res={writeHead(){}, end(b){answer=JSON.parse(String(b))}};
      await hostAutocutRoute(request,res,dir,'host-autocut');return answer.result;
    };
    const first=await call({});
    assert.ok(first.items.some(q=>q.kind==='slate'&&q.startMs===210));
    assert.equal(first.coverage.sound,false);assert.equal(first.coverage.text,true);
    assert.equal(first.transcriptBinding,'unverified');
    assert.ok((await call({autoTranscript:false})).coverage.text===false);
    assert.ok((await call({transcript:false})).coverage.text===false);
    await writeFile(join(dir,'host.srt'),srt);const ambiguous=await call({});
    assert.equal(ambiguous.coverage.text,false);
    assert.ok(ambiguous.limits.includes('AMBIGUOUS_TRANSCRIPT'));
    assert.equal((await call({transcript:'host.vtt'})).coverage.text,true);
    await assert.rejects(buildReviewReport(media,{sha256:'f'.repeat(64)}),/HASH_MISMATCH/);
    assert.deepEqual((await readdir(dir)).sort(),['host.srt','host.vtt','host.wav']);assert.deepEqual(await readFile(media),wav());
  } finally {await rm(dir,{recursive:true,force:true})}
});
