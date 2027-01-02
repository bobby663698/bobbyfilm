import {test} from 'node:test';
import assert from 'node:assert/strict';
import {probePlan} from './frame-probe.ts';

const plan={shots:[{path:'main',start:10,end:17,words:[{start:11,end:11.6,token:'A'},{start:13,end:14,token:'B'}]}],
  overlays:[{path:'detail',at:3,start:20,end:21}],duration:7,zone:'bottom'};
const media=p=>'/p/test/'+p;
const signal=()=>new AbortController().signal;
function browser(t,mode='ok'){
  const videos=[],seeks=[];
  const canvas={getContext(){return this;},drawImage(video){this.video=video;},
    getImageData(x,y,w,h){
      const data=new Uint8ClampedArray(4*w*h);
      for(let i=0;i<w*h;i++){
        const value=this.video.url.endsWith('detail')?0:mode==='white'?255:Math.floor(i/w)>h*.66?i%2*200+24:128;
        data.fill(value,4*i,4*i+3);data[4*i+3]=255;
      }
      return {data};
    }};
  class Video extends EventTarget{
    videoWidth=192;videoHeight=108;readyState=4;duration=25;
    set src(v){this.url=v;if(mode==='audio-only')this.videoWidth=v.includes('/playback')?320:0;queueMicrotask(()=>this.dispatchEvent(new Event('loadedmetadata')));}
    set currentTime(v){
      this.time=v;
      if(mode==='loading'){
        this.readyState=1;
        setTimeout(()=>{this.readyState=4;this.dispatchEvent(new Event('canplay'));},5);
      }
      if(mode==='one-missed'&&seeks.length===0)this.time=v+.2;
      seeks.push([this.url.split('/').at(-1),v]);
      if(mode!=='stuck')queueMicrotask(()=>this.dispatchEvent(new Event('seeked')));
    }
    get currentTime(){return this.time;}
    pause(){this.paused=true;}removeAttribute(k){this.removed=k;}load(){this.released=true;}
  }
  globalThis.location=new URL('http://127.0.0.1:3000/');
  globalThis.document={createElement(k){
    if(k==='canvas')return canvas;
    const v=new Video();videos.push(v);return v;
  }};
  t.after(()=>{
    delete globalThis.document;delete globalThis.location;
    assert.equal(canvas.width,0);
    assert.ok(videos.every(v=>v.paused&&v.removed==='src'&&v.released));
  });
  return {videos,seeks};
}
test('server-side probe reports unavailable samples without trying to load sources',async()=>{
  const out=await probePlan(plan,()=>assert.fail(),signal());
  assert.equal(out.sampled,0);assert.equal(out.failed,6);
});
test('probe maps source times to the visible layer and prioritizes speech',async t=>{
  const {seeks}=browser(t);
  const out=await probePlan(plan,media,signal(),{w:192,h:108});
  assert.equal(out.sampled,6);assert.equal(out.failed,0);
  assert.ok(seeks.some(([name,at])=>name==='detail'&&at===20.5));
  assert.ok(!seeks.some(([name,at])=>name==='main'&&at>=13&&at<14));
  assert.ok(out.issues.some(i=>i.at===3.5&&i.reason.includes('全黑')));
  assert.ok(out.issues.some(i=>i.at===1.3&&i.reason.includes('字幕')));
  const safe=await probePlan({...plan,zone:'top'},media,signal());
  assert.ok(!safe.issues.some(i=>i.reason.includes('字幕')));
});
test('a white frame is reported and an external media URL is never assigned',async t=>{
  const {seeks}=browser(t,'white');
  const out=await probePlan(plan,p=>p==='detail'?'https://example.org/sample':media(p),signal());
  assert.ok(out.failed>0&&out.sampled>0);
  assert.equal(seeks.length,out.sampled);
  assert.ok(out.issues.every(i=>i.reason.includes('全白')));
});
test('an isolated Editor project media origin can be sampled but unrelated local ports cannot',async t=>{
  const {videos}=browser(t);
  const result=await probePlan(plan,p=>'http://127.0.0.1:3011/p/test/'+p+'?bf-original=1',signal());
  assert.equal(result.sampled,6);
  assert(videos.every(v=>v.crossOrigin==='anonymous'));
  for(const src of ['http://127.0.0.1:3022/api/file','http://127.0.0.1:3011/p/test/a.mp4','http://example.invalid:3011/p/test/a?bf-original=1']){
    const response=await probePlan(plan,()=>src,signal());
    assert.equal(response.sampled,0);
  }
});
test('a late first decode can recover or fail individually without hiding the rest',async t=>{
  const {seeks}=browser(t,'one-missed');
  const out=await probePlan(plan,media,signal());
  assert.equal(seeks.length,6);
  assert.equal(out.sampled,5);assert.equal(out.failed,1);
});
test('wait for a drawable frame when seeked arrives before canplay',async t=>{
  browser(t,'loading');
  const out=await probePlan(plan,media,signal());
  assert.equal(out.sampled,6);assert.equal(out.failed,0);
});
test('camera clip with advancing sound but no picture uses a local playable copy',async t=>{
  browser(t,'audio-only');
  const before=await probePlan(plan,media,signal());
  assert.equal(before.sampled,0);
  const files=[];
  const out=await probePlan(plan,media,signal(),undefined,async(path,s)=>{
    assert(!s.aborted);files.push(path);return '/api/projects/sample/playback?path='+path;
  });
  assert.equal(out.sampled,6);
  assert.deepEqual(new Set(files),new Set(['detail','main']));
});
test('cancel during a stalled seek rejects and releases the decoder',async t=>{
  browser(t,'stuck');
  const controller=new AbortController();
  const pending=probePlan(plan,media,controller.signal);
  setTimeout(()=>controller.abort(),5);
  await assert.rejects(pending,{name:'AbortError'});
});
test('seek timeout leaves no pending frame work',async t=>{
  browser(t,'stuck');
  const timeout=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',fn=>timeout(fn,5));
  assert.deepEqual(await probePlan(plan,media,signal()),{sampled:0,failed:6,issues:[]});
});
