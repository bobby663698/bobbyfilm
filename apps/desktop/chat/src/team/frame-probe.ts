import type {StoryShot} from './story.ts';

type Region={path:string;at:number;start:number;end:number};
type Plan={shots:StoryShot[];overlays:Region[];duration:number;zone:'top'|'bottom'|'middle'};
type Size={w:number;h:number};
type Point={at:number;path:string;source:number;cover:boolean;caption:boolean};
type Result={sampled:number;failed:number;issues:{at:number;reason:string}[]};
const within=(s:Region,at:number)=>at>=s.at&&at<s.at+s.end-s.start;
const valid=(s:Region)=>s.path&&Number.isFinite(s.at)&&s.at>=0&&Number.isFinite(s.start)&&
  Number.isFinite(s.end)&&s.end>s.start&&s.start>=0;
const round=(n:number)=>Math.round(n*1000)/1000;

function samplePoints(plan:Plan):Point[]{
  if(!(plan.duration>0)||!Number.isFinite(plan.duration))return [];
  const main:Region[]=[],spoken:{start:number;end:number}[]=[];
  let at=0;
  for(const shot of plan.shots){
    const region={path:shot.path,start:shot.start,end:shot.end,at};
    if(!valid(region))return [];
    main.push(region);
    for(const w of shot.words??[]){
      if(w.start>=shot.start&&w.end<=shot.end&&w.start<w.end&&w.token.trim())
        spoken.push({start:at+w.start-shot.start,end:at+w.end-shot.start});
    }
    at=round(at+shot.end-shot.start);
  }
  const overlays=plan.overlays.filter(valid);
  const duration=Math.min(plan.duration,at);
  const points:Point[]=[];
  function add(t:number){
    if(t<0||t>=duration||points.length>=6||points.some(p=>Math.abs(p.at-t)<.12))return;
    const overlay=overlays.find(o=>within(o,t));
    const source=overlay??main.find(m=>within(m,t));
    if(!source)return;
    points.push({at:t,path:source.path,source:source.start+t-source.at,cover:!!overlay,
      caption:spoken.some(w=>w.start<=t&&t<w.end)});
  }
  const centers=spoken.map(w=>(w.start+w.end)/2);
  const inserts=overlays.map(o=>{
    const middle=o.at+(o.end-o.start)/2;
    const central=centers.filter(t=>Math.abs(middle-t)<(o.end-o.start)*.3);
    return central.reduce((best,t)=>Math.abs(t-middle)<Math.abs(best-middle)?t:best,central[0]??middle);
  });
  function spread(list:number[],limit:number){
    const n=Math.min(limit,list.length);
    for(let k=0;k<n;k++)add(list[Math.floor((k+.5)*list.length/n)]);
  }
  spread(inserts,centers.length?3:6);
  spread(centers,6-points.length);
  spread(inserts,6);
  spread(centers,6);
  for(const fraction of [.1,.9,.5,.3,.7,.2,.8])add(duration*fraction);
  return points.sort((a,b)=>a.at-b.at);
}

function mediaURL(raw:string){
  if(!raw)return '';
  const parsed=new URL(raw,location.href);
  if(parsed.username||parsed.password)return '';
  if(parsed.protocol==='blob:')return parsed.origin===location.origin?parsed.href:'';
  // Editor serves a project's files from its own loopback port. The trusted
  // media resolver supplies this URL, the project service grants Editor CORS.
  if(parsed.origin!==location.origin&&(
    parsed.protocol!==location.protocol||!/^\/p\/[^/]+\/.+/.test(parsed.pathname)||
    parsed.searchParams.get('bf-original')!=='1'||!parsed.port
  ))return '';
  return /^https?:$/.test(parsed.protocol)&&['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)
    ?parsed.href:'';
}

function waitFor(video:HTMLVideoElement,event:'loadedmetadata'|'seeked'|'canplay',start:()=>void,
  signal:AbortSignal,deadline:number) {
  return new Promise<void>((resolve,reject)=>{
    const finish=(ok:boolean)=>{
      clearTimeout(timer);
      video.removeEventListener(event,done);
      video.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);
      if(ok)resolve();else reject(new Error('媒体暂时无法抽样'));
    };
    const done=()=>finish(true),fail=()=>finish(false);
    const timer=setTimeout(fail,Math.min(2500,Math.max(0,deadline-Date.now())));
    video.addEventListener(event,done);
    video.addEventListener('error',fail);
    signal.addEventListener('abort',fail,{once:true});
    if(signal.aborted)return fail();
    try{start();}catch{fail();}
  });
}

// A source preview, not the composited render. Approximate the centered main
// picture or cover crop before measuring edge density at the requested band.
function inspect(video:HTMLVideoElement,canvas:HTMLCanvasElement,point:Point,zone:Plan['zone'],stage?:Size) {
  const w=video.videoWidth,h=video.videoHeight;
  if(!w||!h||video.readyState<2||Math.abs(video.currentTime-point.source)>.08)throw Error('没有可用源帧');
  const ratio=stage&&stage.w>0&&stage.h>0&&Number.isFinite(stage.w/stage.h)?stage.w/stage.h:w/h;
  const width=canvas.width=Math.max(8,Math.round(160*Math.min(1,ratio)));
  const height=canvas.height=Math.max(8,Math.round(160*Math.min(1,1/ratio)));
  const scale=(point.cover?Math.max:Math.min)(width/w,height/h);
  const x=(width-w*scale)/2,y=(height-h*scale)/2;
  const c=canvas.getContext('2d',{willReadFrequently:true});
  if(!c)throw Error('无法取样');
  c.drawImage(video,x,y,w*scale,h*scale);
  const data=c.getImageData(0,0,width,height).data;
  const at={top:.16,middle:.5,bottom:.78}[zone];
  let count=0,black=0,white=0,edges=0,band=0;
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const k=(j*width+i)*4;
    if(data[k+3]<250)continue;
    const light=(p:number)=>(data[p]*.21+data[p+1]*.72+data[p+2]*.07);
    const v=light(k);
    count++;
    if(v<11)black++;
    if(v>244)white++;
    if(point.caption&&j>0&&i>0&&i>width*.08&&i<width*.92&&Math.abs(j/height-at)<.1&&
      data[k-1]>=250&&data[k-width*4+3]>=250){
      band++;
      if(Math.abs(v-light(k-4))+Math.abs(v-light(k-width*4))>65)edges++;
    }
  }
  if(!count)throw Error('画面未就绪');
  if(black/count>.965)return '源帧接近全黑，请核对闪黑或淡出。';
  if(white/count>.965)return '源帧接近全白，请核对曝光或淡入。';
  if(band>40&&edges/band>.34)return '预计字幕位置的源画面纹理密集，请核对文字可读性。';
  return '';
}

// Use only the editor's active, local media handles. No play(), snapshots,
// image exports or unbounded waits. Abort propagates to stop the team queue.
export async function probePlan(plan:Plan,url:(path:string)=>string,signal:AbortSignal,stage?:Size,prepare?:(path:string,signal:AbortSignal)=>Promise<string>):Promise<Result>{
  signal.throwIfAborted();
  const points=samplePoints(plan);
  const out:Result={sampled:0,failed:points.length,issues:[]};
  if(typeof document==='undefined'||!points.length)return out;
  let deadline=Date.now()+8000;
  const canvas=document.createElement('canvas');
  try{
    for(const path of new Set(points.map(p=>p.path))){
      signal.throwIfAborted();
      if(Date.now()>=deadline)break;
      const video=document.createElement('video');
      try{
        const src=mediaURL(url(path));
        if(!src)continue;
        video.crossOrigin='anonymous';
        video.muted=true;video.playsInline=true;video.preload='auto';
        try{await waitFor(video,'loadedmetadata',()=>{video.src=src;},signal,deadline);}
        catch(error){signal.throwIfAborted();if(!prepare)throw error;}
        // Chromium may play only the audio stream of an HEVC camera file.
        if(prepare&&(!video.videoWidth||!video.videoHeight)){
          const copy=mediaURL(await prepare(path,AbortSignal.any([signal,AbortSignal.timeout(20000)])));
          if(!copy)continue;
          deadline=Date.now()+8000;
          await waitFor(video,'loadedmetadata',()=>{video.src=copy;},signal,deadline);
        }
        for(const point of points.filter(p=>p.path===path)){
          signal.throwIfAborted();
          if(Date.now()>=deadline)break;
          if(Number.isFinite(video.duration)&&point.source>=video.duration)continue;
          // Some decoders send seeked before a decoded frame is available for
          // drawImage. One failed seek must not discard later positions.
          try{
            await waitFor(video,'seeked',()=>{video.currentTime=point.source;},signal,deadline);
            if(video.readyState<2)await waitFor(video,'canplay',()=>{},signal,deadline);
            signal.throwIfAborted();
            const reason=inspect(video,canvas,point,plan.zone,stage);
            if(reason)out.issues.push({at:round(point.at),reason:(point.cover?'特写 · ':'主片 · ')+reason});
            out.sampled++;out.failed--;
          }catch(problem){signal.throwIfAborted();if(video.error||video.seeking)break;}
        }
      }catch{signal.throwIfAborted();}
      finally{
        video.pause();video.removeAttribute('src');video.load();
      }
    }
  }finally{canvas.width=canvas.height=0;}
  signal.throwIfAborted();
  out.issues.sort((a,b)=>a.at-b.at);
  return out;
}
