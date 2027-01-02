import {draftVtt} from '../../../../../packages/bobbyfilm/editor/ui/src/lib/team-cues.ts';
import {inspectCaptions} from './quality.ts';
import type {StoryShot} from './story.ts';

type Style={captions:'classic'|'clean'|'bold';zone:'top'|'middle'|'bottom';motion:boolean};
type Changes={at:number;reason:string}[];
type CueReview={before:number;after:number;beforeCount:number;afterCount:number;applied:boolean;changes:Changes};

function audit(text:string,shots:StoryShot[]){
  // Do not apply the UI's default 40-warning cap to the decision.
  return inspectCaptions({src:'draft.vtt',text},{shots,at:0},Infinity);
}

export function previewText(shots:StoryShot[],style:Style,repairCaptions:boolean):string {
  const ops:Parameters<typeof draftVtt>[0]=[];
  let next=0;
  const draft=shots.map(s=>{
    ops.push({op:'insert',track:0,at:next/1000,clip:{src:s.path,time:[s.start,s.end]}});
    next+=Math.round(s.end*1000)-Math.round(s.start*1000);
    return {path:s.path,start:s.start,end:s.end,mtimeMs:0,words:s.words??[]};
  });
  return draftVtt(ops,draft,{...style,repairCaptions})??'';
}

export function reviewCues(shots:StoryShot[],style:Style):CueReview {
  const original=(before:number,beforeCount:number):CueReview=>({
    before,after:before,beforeCount,afterCount:beforeCount,applied:false,changes:[],
  });
  if(!shots.some(s=>s.words?.length))return original(0,0);
  const raw=previewText(shots,style,false);
  if(!raw)throw Error('初稿字幕的词时间无效，请先检查转写。');
  const a=audit(raw,shots);
  const fallback=original(a.issues.length,a.count);
  if(!a.issues.length || a.issues.some(i=>i.code!=='fast'&&i.code!=='wrap'))return fallback;
  const candidate=previewText(shots,style,true);
  if(!candidate || candidate===raw)return fallback;
  let b;
  try{b=audit(candidate,shots);}catch{return fallback;}
  const key=(i:{at:number;code:string})=>i.at+'-'+i.code;
  const initial=new Set(a.issues.map(key));
  if(b.issues.length>=a.issues.length || b.issues.some(i=>!initial.has(key(i))))return fallback;
  const pending=new Set(b.issues.map(key));
  const changes=a.issues.filter(i=>!pending.has(key(i))).map(i=>({at:i.at,
    reason:i.code==='fast'?'按相邻原词重新分组，缓解字幕阅读过快。':'调整英文字幕换行，减少单行超长。'}));
  return {before:a.issues.length,after:b.issues.length,beforeCount:a.count,afterCount:b.count,applied:true,changes};
}
