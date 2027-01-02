import type {StoryShot} from './story.ts';

type Zone='top'|'middle'|'bottom';
type Frame={
  at:number;face:boolean;motion:'local'|'mixed'|'camera'|'reverse'|'still'|'change'|'unknown';
  clarity:number;risk:string;blocked:Zone[];busy:Zone[];
  portrait?:number;occupied?:Zone[];
};
type Track={step:number;faceChecked:boolean;frames:Frame[]};
type Region={path:string;start:number;end:number;at:number};
type Mark=Region&{until:number;kind:'face'|'action'|'obstruction'|'gap'|'quality';
  label:string;reason:string;layer:'main'|'detail'};
type Window={start:number;end:number;reason:string};
const round=(t:number)=>Math.round(t*1000)/1000;
const bounds=(s:{start:number;end:number})=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.start<s.end;
const sourceTrack=(s?:StoryShot)=>(s?.evidence as {track?:Track}|undefined)?.track;
const watch=new Map([
  ['black','接近全黑'],['bright','接近全白'],['dark','曝光偏低'],['shake','整体反向移动'],
  ['motion','相邻画面差异较大'],['freeze','画面可能静止'],['blur','边缘信息不足'],
]);

function readTrack(t?:Track):t is Track{
  return !!t&&Number.isFinite(t.step)&&t.step>0&&Array.isArray(t.frames)&&t.frames.length<=300&&
    t.frames.every((f,i,a)=>!!f&&Number.isFinite(f.at)&&f.at>=0&&(!i||f.at>a[i-1].at)&&
      Number.isFinite(f.clarity)&&f.clarity>=0&&f.clarity<=100&&Array.isArray(f.busy)&&Array.isArray(f.blocked));
}

// Select a single contiguous, source-relative window, never splice or
// extrapolate across an unobserved gap. The semantic gate still owns placement.
export function detailWindow(s:StoryShot):Window|null|undefined{
  const track=sourceTrack(s);
  if(!track)return undefined; // legacy scan, retain the old screening policy
  if(!readTrack(track)||track.step>1||!bounds(s)||s.role==='other')return null;
  const {step}=track;
  const frames=track.frames.filter(f=>f.at>=s.start&&f.at<s.end);
  const problems=s.evidence?.issues.filter(i=>watch.has(i.code))??[];
  let winner:Window|undefined;
  let best=-Infinity;
  // Prefer a stable lead-in, several local changes and a stable exit. A
  // tightly textured or static view alone is not evidence of a demonstration.
  for(let i=0;i<frames.length;i++){
    const start=frames[i].at;
    let count=0,local=0,pan=0,clarity=0,face=0;
    for(let j=i;j<frames.length&&frames[j].at<start+2.6;j++){
      const f=frames[j];
      if(f.risk||f.motion==='reverse'||j>i&&Math.abs(f.at-frames[j-1].at-step)>.002)break;
      count++;clarity+=f.clarity;
      if(f.face)face++;
      if(j>i&&f.motion==='local')local++;
      if(j>i&&['camera','mixed'].includes(f.motion))pan++;
      const next=frames[j+1];
      const clear=!next||(!next.risk&&next.motion!=='reverse'&&next.at-f.at<=step+.002);
      const end=round(Math.min(s.end,start+2.6,f.at+(clear?step:step/2),next?.at??Infinity));
      const span=end-start;
      if(count<2||span<.75||problems.some(p=>p.at>=start&&p.at<end))continue;
      const settled=f.motion==='still'&&local>=2;
      const value=12*span+clarity/count*.22+Math.min(3,local)*6+(settled?5:0)-
        pan*7-7*face/count-(frames[i].motion==='local'?4:0);
      if(value<=best)continue;
      best=value;
      const hint=local>=2?'连续局部变化'+(settled?'后回稳':''):pan?'伴随整体移动':'未见明显晃动';
      winner={start,end,reason:count+' 帧连续抽样，'+hint+'，请核对具体部位'};
    }
  }
  return winner??null;
}

// Resolve the visible source at each segment. Word timings stay on the
// programme audio even while a silent insert covers the speaker.
export function visualDirector(shots:StoryShot[],overlays:Region[],sources:StoryShot[],zone:Zone){
  const main:Region[]=[],words:{start:number;end:number}[]=[];
  let length=0;
  for(const shot of shots){
    if(!bounds(shot))continue;
    main.push({at:length,path:shot.path,start:shot.start,end:shot.end});
    for(const w of shot.words??[])if(bounds(w)&&w.start>=shot.start&&w.end<=shot.end)
      words.push({start:round(length+w.start-shot.start),end:round(length+w.end-shot.start)});
    length=round(length+shot.end-shot.start);
  }
  const inserts=overlays.filter(s=>bounds(s)&&Number.isFinite(s.at)&&s.at>=0&&s.at<length);
  const endOf=(s:Region)=>round(s.at+s.end-s.start);
  const edges=[...new Set([...main,...inserts].flatMap(r=>[r.at,Math.min(length,endOf(r))]))].sort((a,b)=>a-b);
  const notes:Mark[]=[];
  let sampled=0,portraitSamples=0,faceChecked=main.length>0;
  for(let i=0;i+1<edges.length;i++){
    const a=edges[i],b=edges[i+1],middle=(a+b)/2;
    const visible=(s:Region)=>middle>=s.at&&middle<endOf(s);
    const detail=inserts.find(visible),clip=detail??main.find(visible);
    if(!clip||b<=a)continue;
    const layer=detail?'detail':'main';
    const source=(t:number)=>round(clip.start+t-clip.at);
    const timeline=(t:number)=>round(clip.at+t-clip.start);
    const start=source(a),end=source(b);
    const original=sources.find(s=>s.path===clip.path&&s.start<=start+.0001&&s.end>=end-.0001);
    const track=sourceTrack(original);
    const mark=(kind:Mark['kind'],label:string,reason:string,from=start,to=end)=>{
      const x=round(Math.max(start,from)),y=round(Math.min(end,to));
      if(y>x)notes.push({at:timeline(x),until:timeline(y),path:clip.path,start:x,end:y,layer,kind,label,reason});
    };
    if(!readTrack(track)){
      faceChecked=false;mark('gap','无逐时抽样','缺少这段的可用画面记录，请回放原片。');continue;
    }
    const {step}=track;
    const frames=track.frames.filter(f=>f.at>=start&&f.at<end);
    sampled+=frames.length;
    portraitSamples+=frames.filter(f=>Number.isFinite(f.portrait)).length;
    if(!track.faceChecked||!frames.length)faceChecked=false;
    if(step>1||frames.length<2)mark('gap','抽样有限',frames.length+' 帧，间隔 '+step+' 秒，难以判断短时变化。');
    else{
      let cursor=start;
      for(const f of frames){
        if(f.at-cursor>step+.002)mark('gap','抽样间断','这段没有连续画面证据。',cursor+step,f.at);
        cursor=f.at;
      }
      if(end-cursor>step+.002)mark('gap','抽样间断','未覆盖到镜头结尾。',cursor+step,end);
    }
    function groups(key:(f:Frame,j:number)=>string,emit:(k:string,from:number,to:number,j:number,n:number)=>void){
      for(let j=0;j<frames.length;){
        const k=key(frames[j],j);
        if(!k){j++;continue;}
        let next=j+1;
        while(step<=1&&next<frames.length&&Math.abs(frames[next].at-frames[next-1].at-step)<.002&&key(frames[next],next)===k)next++;
        emit(k,frames[j].at,Math.min(end,frames[next-1].at+Math.min(step,.5)),j,next-j);
        j=next;
      }
    }
    const hasPortrait=(f:Frame)=>f.portrait!=null&&f.portrait>=.08&&f.portrait<.94;
    groups(f=>track!.faceChecked&&f.face?'face':hasPortrait(f)?'portrait':'',(k,x,y,_j,n)=>{
      if(k==='face')mark('face','人脸可见线索',n+' 帧检出正面人脸，请核对人物在做什么。',x,y);
      else mark('face','疑似人像区域','本机人像模型在 '+n+' 帧发现前景，需核对主体。',x,y);
    });
    groups(f=>f.risk,(k,x,y)=>mark('quality',watch.get(k)??'画面需复查','源画面抽样提示，请核对上下文。',x,y));
    if(step<=1)groups((f,j)=>j&&f.motion==='local'&&!f.risk&&
      Math.abs(f.at-frames[j-1].at-step)<.002&&!frames[j-1].risk?'local':'',(_k,x,y,j,n)=>{
      if(n<2)return;
      const next=frames[j+n];
      const settled=next&&next.motion==='still'&&!next.risk&&Math.abs(next.at-frames[j+n-1].at-step)<.002;
      mark('action','连续局部变化',n+' 组相邻抽帧出现局部移动'+(settled?'，随后回稳':'，结束动作待核对')+'。',x,y);
    });
    groups(f=>{
      const x=timeline(f.at),y=Math.min(b,x+Math.min(.5,step));
      if(!words.some(w=>w.end>x&&w.start<y))return '';
      if(track!.faceChecked&&f.blocked.includes(zone))return '人脸';
      if(hasPortrait(f)&&f.occupied?.includes(zone))return '疑似人像';
      return f.busy.includes(zone)?'密集纹理':'';
    },(k,x,y)=>mark('obstruction','字幕位置待核','口播时段的预定字幕区有'+k+'，请在实际画幅核对。',x,y));
  }
  // Bound the desk output while retaining urgent warnings before descriptive notes.
  const order={obstruction:0,quality:1,gap:2,action:3,face:4};
  const events=notes.sort((a,b)=>order[a.kind]-order[b.kind]||a.at-b.at).slice(0,90).sort((a,b)=>a.at-b.at);
  return {events,sampled,portraitSamples,faceChecked,omitted:notes.length-events.length};
}
