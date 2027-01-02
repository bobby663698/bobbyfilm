import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cuePlain,readVtt} from '@bobbyfilm/film/page';
import {draftVtt} from './canvas-captions.ts';

const mark=(token:string,start:number,end:number)=>({token,start,end});
const path='assets/example.mov';
const style={captions:'bold' as const,zone:'top' as const,motion:true};
const part=(words:ReturnType<typeof mark>[])=>({path,mtimeMs:1,start:0,end:4,words});
const render=(parts:ReturnType<typeof part>[],repairCaptions?:boolean)=>{
  const ops=parts.map((p,i)=>({op:'insert' as const,track:0,clip:{src:path,time:[p.start,p.end] as [number,number]},at:7.3+4*i}));
  const text=draftVtt(ops,parts,{...style,repairCaptions});
  assert.ok(text);
  return readVtt(text);
};

test('opt in only, keep every word, exact timing, styles and separate lines for paired short sentences',()=>{
  const parts=[part([mark('Look.',.1,.94),mark('<b> & more.',1,1.27)])];
  const original=render(parts);
  assert.deepEqual(original,render(parts,false));
  assert.equal(original.cues.length,2);
  const revised=render(parts,true);
  assert.equal(revised.cues.length,1);
  assert.equal(revised.cues[0]!.settings,original.cues[0]!.settings);
  assert.deepEqual(revised.styles,original.styles);
  assert.equal(cuePlain(revised.cues[0]!.text),'Look.\n<b> & more.');
  assert.deepEqual([revised.cues[0]!.start,revised.cues[0]!.end],[7.4,8.57]);
  assert.deepEqual(render(parts),original);
});

test('a silence, a shot boundary and inseparable dense text cannot be stretched or hidden as tiny flashes',()=>{
  const dense=mark('Longworded.',1.8,2);
  for(const parts of [
    [part([mark('Hello.',0,1),dense])],
    [part([mark('Short.',3,4)]),part([mark('Longworded.',0,.2)])],
    [part([mark('Many',0,.1),mark('words',.1,.2),mark('here.',.2,.3)])],
    [part([mark('W'.repeat(80),0,2)])],
  ]) assert.deepEqual(render(parts,true),render(parts));
});

test('overlong balanced lines are rewrapped only at word boundaries with no loss of prices',()=>{
  const long='ill ill ill ill ill ill ill ill ill ill $2,500';
  const words=long.split(' ').map((w,i)=>mark(w,i*.24,i*.24+.2));
  const thin={...style,captions:'clean' as const};
  const raw=part(words);
  const run=(repairCaptions:boolean)=>readVtt(draftVtt([{op:'insert',at:2,track:0,clip:{src:path,time:[0,4]}}],[raw],{...thin,repairCaptions})!).cues;
  assert.ok(run(false).some(c=>c.text.split('\n').some(s=>s.length>42)));
  const fixed=run(true);
  assert.ok(fixed.every(c=>c.text.split('\n').every(s=>s.length<=42)));
  assert.equal(fixed.map(c=>cuePlain(c.text)).join(' ').replace(/\s+/g,' '),long);
});


test('a zero-length token can remain anchored to its next word, never become a new timing window',()=>{
  const support=part([mark('Which one?',.02,.72),mark('The',.88,.88),mark('black.',.88,1.16)]);
  const adjusted=render([support],true);
  assert.equal(adjusted.cues.length,1);
  assert.equal(adjusted.cues[0]!.text,'Which one?\nThe black.');
  assert.deepEqual([adjusted.cues[0]!.start,adjusted.cues[0]!.end],[7.32,8.46]);
  const loose=part([mark('Which one?',.02,.72),mark('The',.80,.80),mark('black.',.88,1.16)]);
  assert.deepEqual(render([loose],true),render([loose]));
});
