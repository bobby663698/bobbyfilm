import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewSpeech} from './speech-intelligence.ts';
import {analyzeStory,applyCuts,matchDetails} from './story.ts';
import {direct} from './director.ts';

function clip(line,path='main.mov',start=0) {
  const words=line?line.split(/\s+/).map((token,i)=>({token,start:start+i*.5,end:start+i*.5+.3})):[];
  return {path,start,end:start+Math.max(words.length*.5,1),words,role:'person',description:'ignored ASR: $5,000'};
}
const read=(line)=>reviewSpeech([clip(line)]).paragraphs;
const flagged=(arr,flag)=>arr.filter(p=>p.flags.includes(flag));

test('timed transcript is authoritative, preserved in order, and never recovered from stale descriptions',()=>{
  const input=[clip('','first.mov'),clip('Does it fit? It fits my phone.', 'main.mov',21)];
  const snapshot=structuredClone(input);
  const r=reviewSpeech(input);
  assert.equal(r.words,7);
  assert.deepEqual(r.paragraphs.map(p=>[p.start,p.end,p.at,p.until,p.text]),[
    [21,22.3,1,2.3,'Does it fit?'],[22.5,24.3,2.5,4.3,'It fits my phone.'],
  ]);
  assert.equal(flagged(r.paragraphs,'price').length,0);
  assert.deepEqual(input,snapshot);
  assert.deepEqual(reviewSpeech(input),r);
  assert.equal(reviewSpeech([clip('')]).paragraphs.length,0);
});

test('unpunctuated speech splits at a meaningful pause and a new point, never at a fixed time limit',()=>{
  const shot=clip('I carry my camera and an extra lens inside but the side pocket is narrow overall I would take this one');
  const p=reviewSpeech([shot]).paragraphs;
  assert.ok(p.some(x=>x.text.startsWith('but the side')));
  assert.ok(p.some(x=>x.text.startsWith('overall')&&x.flags.includes('conclusion')));
  assert.ok(p[0].text.endsWith('inside'));
  const quiet=clip('Look here The bag is closed');
  quiet.words.slice(2).forEach(w=>{w.start+=1.1;w.end+=1.1;});
  quiet.end+=1.1;
  assert.equal(reviewSpeech([quiet]).paragraphs.length,2);
  const long=clip('The entire inside pocket holds the wallet along with my headphones and glasses and an extra pack of tissues with room for business cards');
  assert.equal(reviewSpeech([long]).paragraphs.length,1);
});

test('adjacent source ranges form a sentence, while skipped source time is never played back',()=>{
  const a=clip('The zipper is','main.mov',8);
  const b=clip('not included.',a.path,a.end);
  const together=reviewSpeech([a,b]).paragraphs;
  assert.equal(together.length,1);
  assert.ok(together[0].flags.includes('negation'));
  const fresh=clip('not included.',a.path,a.end+4.5);
  const apart=reviewSpeech([a,fresh]).paragraphs;
  assert.equal(apart.length,2);
  assert.ok(apart.every(p=>p.protected));
  assert.ok(apart[0].end<=a.end && apart[1].start>=fresh.start);
  assert.equal(apart[1].at,1.5);
  const repeated=reviewSpeech([a,a]).paragraphs;
  assert.equal(repeated.length,2);
  assert.notEqual(repeated[0].id,repeated[1].id);
});

test('sentence paraphrases are listening leads, not deletion requests',()=>{
  const main=clip('The inside pocket fits my phone. Look at the corners. My phone fits in the interior pocket.');
  const p=reviewSpeech([main]).paragraphs;
  assert.deepEqual(flagged(p,'duplicate').map(x=>x.at),[p[0].at,p[2].at]);
  assert.equal(p[2].relatedAt,p[0].at);
  assert.match(p[2].reason,/重复|相近/);
  assert.ok(p.every(x=>x.suggestion.length));
  assert.equal(analyzeStory([main],{}).cuts.length,0);
  for(const line of ['I like this bag. I like this strap.','It fits my phone. It fits my wallet.',
    'The strap is black. The strap is red.', 'It has a zipper. Does it have a zipper?']){
    assert.equal(flagged(read(line),'duplicate').length,0,line);
  }
});

test('mismatched prices and opposed feature claims direct the editor to both sides of the comparison',()=>{
  for(const line of ['The price is $1,200. The price is $1,250.',
    'The strap is removable. The strap is not removable.',
    'This bag has a zipper. It has no zipper.',
    'The zipper works. The zipper is broken.',
    'It fits a laptop. It does not fit a laptop.']){
    const p=read(line);
    assert.equal(flagged(p,'conflict').length,2,line);
    assert.equal(p[0].relatedAt,p[1].at);
    assert.equal(p[1].relatedAt,p[0].at);
    assert.ok(p.every(s=>s.review&&s.protected&&!s.flags.includes('duplicate')));
    assert.match(p[1].suggestion,/两|对照/);
  }
});

test('do not collapse different objects, units, sales, asks or separate takes into contradictions',()=>{
  for(const line of ['It was $1,200. Now it costs $950.', 'The price is $1,200. It is $1200.00.',
    'The Speedy 25 costs $400. The Speedy 30 costs $500.',
    'The bag is $450. The strap is $110.',
    'The price is £400. The price is $500.',
    'The first one is $300. The other is $400.',
    'Does it have a zipper? There is no zipper.',
    'There is no strap. The zipper works.',
    'The zipper works. The front pocket does not close.']){
    assert.equal(flagged(read(line),'conflict').length,0,line);
  }
  const files=[clip('It costs $980.','a.mov'),clip('It costs $890.','b.mov')];
  assert.equal(flagged(reviewSpeech(files).paragraphs,'conflict').length,0);
  assert.equal(flagged(reviewSpeech(files,{'a.mov':'#A','b.mov':'#B'}).paragraphs,'conflict').length,0);
  assert.equal(flagged(reviewSpeech(files,{'a.mov':'#A','b.mov':'#A'}).paragraphs,'conflict').length,2);
});

test('corrections, named objects, negations, qualifications and conclusions are protected from automatic cutting',()=>{
  for(const [line,flag] of [['This is um Chanel today.','name'], ['Look um at Louis Vuitton.','name'],
    ['Look um my final pick is here.','conclusion'],['I recommend um this bag.','conclusion'],
    ['The price is um $1,500.','price'],['It um might fit.','condition'],['It um doesn’t fit.','negation'],
    ['It costs um ten dollars, sorry, twelve.','correction']]){
    const clips=[clip(line)];
    const p=reviewSpeech(clips).paragraphs;
    assert.ok(p.some(v=>v.flags.includes(flag)&&v.protected),line);
    assert.ok(p.some(v=>v.flags.includes('filler')),line);
    assert.equal(analyzeStory(clips,{}).cuts.filter(c=>c.safe).length,0,line);
  }
  const paired=read('The price is $890. Sorry, I meant $980.');
  assert.equal(paired[1].relatedAt,0);
  assert.ok(paired.every(x=>x.review&&x.protected));
  assert.ok(read('It costs $300, sorry, $350.')[0].flags.includes('conflict'));
  assert.equal(flagged(read('I like that bag.'),'filler').length,0);
});

test('keep punctuation around initials, decimal amounts, names and genuine sentence endings',()=>{
  const p=read('Mr. Smith quoted $1,250.50 today. Overall, I prefer this one.');
  assert.equal(p.length,2);
  assert.equal(p[0].text,'Mr. Smith quoted $1,250.50 today.');
  assert.ok(p[0].flags.includes('price')&&p[0].flags.includes('name'));
  assert.ok(p[1].flags.includes('conclusion'));
  assert.equal(direct([clip('Mr. Smith checked the bag.')],{},'talk',false).beats.length,1);
});

test('unreliable word clocks warn without authorizing a splice or fabricating a range',()=>{
  const shot=clip('No um zipper.');
  shot.words[0].end=0;
  const p=reviewSpeech([shot]);
  assert.equal(p.words,3);
  assert.ok(p.paragraphs[0].flags.includes('timing'));
  assert.ok(p.paragraphs[0].protected);
  assert.equal(analyzeStory([shot],{}).cuts.filter(c=>c.safe).length,0);
  shot.words[1].start=NaN;
  assert.ok(reviewSpeech([shot]).warnings.length);
  assert.equal(reviewSpeech([shot]).paragraphs.length,0);
  const left=clip('There is no');left.words[0].end=0;
  const right=clip('zipper here',left.path,left.end);
  const source=clip('','detail.mov');delete source.words;
  assert.equal(matchDetails([left,right],[source],{'main.mov':'#A','detail.mov':'#A zipper'}).length,0);
});

test('manual review after a real splice uses only retained words and remaps both halves',()=>{
  const s=clip('Look um here. My final pick is this bag.');
  const c=analyzeStory([s],{}).cuts;
  assert.equal(c[0].safe,true);
  const kept=applyCuts([s],[c[0]]);
  const r=reviewSpeech(kept);
  assert.equal(r.words,s.words.length-1);
  assert.equal(r.paragraphs.map(p=>p.text).join(' '),'Look here. My final pick is this bag.');
  assert.equal(r.paragraphs.at(-1).at,1.2);
});


test('spoken prices compare within the same currency and identity without rewriting the source',()=>{
  for(const [a,b,conflict] of [
    ['one thousand two hundred and fifty dollars','$1,250.00',false],
    ['two hundred dollars','three hundred dollars',true],
    ['two hundred and fifty dollars','$240',true],
    ['250','280',true],
    ['two hundred dollars','two hundred pounds',false],
    ['one hundred dollars and fifty cents','$100',false],
  ]){
    const line='The price is '+a+'. The price is '+b+'.';
    const rows=read(line);
    assert.equal(flagged(rows,'conflict').length,conflict?2:0,line);
    assert.equal(rows.map(x=>x.text).join(' '),line);
    assert.ok(rows.every(p=>p.protected));
  }
  for(const line of ['The black bag costs $200. The red bag costs $250.',
    'My Louis Vuitton costs $220. My Chanel costs $300.','That Speedy is $450. The Dior is $700.']){
    assert.equal(flagged(read(line),'conflict').length,0,line);
  }
});

test('an opposing claim prevents a previously safe filler trim without suppressing manual review',()=>{
  const s=clip('The zipper um works. The zipper is broken.');
  const p=read('The zipper um works. The zipper is broken.');
  assert.ok(p.every(row=>row.flags.includes('conflict')&&row.protected));
  const [c]=analyzeStory([s],{}).cuts;
  assert.ok(c&&!c.safe);
  assert.match(c.reason,/对照/);
  const manual=applyCuts([s],[c]);
  assert.deepEqual(manual.flatMap(s=>s.words.map(w=>w.token)),['The','zipper','works.','The','zipper','is','broken.']);
});

test('overlap at a punctuation boundary is reported even when it separates two thoughts',()=>{
  const s=clip('Great. Look.');
  s.words[0].end=.58;
  const result=reviewSpeech([s]);
  assert.equal(flagged(result.paragraphs,'timing').length,2);
});
