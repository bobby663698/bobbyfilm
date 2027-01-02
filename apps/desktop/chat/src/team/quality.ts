import {cuePlain,readVtt} from 'bobbyfilm/kernel/webvtt';
import type {Saved} from './dispatch.ts';
import type {Issue,Review} from './proposal.ts';
import type {StoryShot} from './story.ts';

type Track=Saved['tracks'][number];
type Clip=Track['clips'][number];
const near=(a:number,b:number)=>Math.abs(a-b)<.002;
function active(track:Track,clip:Clip) {
  return !track.hidden&&!clip.disabled;
}
export function verifyLayers(state:Saved,at:number,matches:Review['matches'],sound?:string,shots:StoryShot[]=[],motion=false) {
  const first=shots[0];
  const main=first?state.tracks.findIndex(t=>!t.hidden&&t.clips.some(c=>c.src===first.path&&near(c.at,at)&&!c.disabled)):state.tracks.length;
  for(const part of matches) {
    const hit=state.tracks.some((t,index)=>index<main&&t.clips.some(c=>active(t,c)&&c.src===part.path&&near(c.at,at+part.at)&&
      !c.reverse&&(c.speed??1)===1&&c.cover&&(!motion||c.motion)&&
      c.time?.length===2&&near(c.time[0]!,part.start)&&near(c.time[1]!,part.end)&&c.volume===0));
    if(!hit)throw Error('未找到与方案相符的静音特写，请复查新轨。');
  }
  if(sound&&!state.tracks.some(t=>!t.muted&&t.clips.some(c=>active(t,c)&&!c.reverse&&(c.speed??1)===1&&c.src===sound&&
    near(c.at,at+(matches[0]?.at??0))&&c.volume!=null&&near(c.volume,.12)&&c.time?.length===2&&c.time[0]===0&&c.time[1]!>0&&c.time[1]!<=2)))throw Error('音效轨或音量未按方案写入。');
}

export type TimedTrack={src:string;text:string};
export function inspectCaptions(file:TimedTrack,expected?:{shots:StoryShot[];at:number},limit=40){
  const {cues}=readVtt(file.text);
  const issues:Issue[]=[];
  const add=(at:number,code:string,message:string)=>issues.push({code,message,path:file.src,at,timeline:at});
  let last=-1;
  let plain='';
  if(!cues.length)add(0,'empty','字幕轨为空或格式异常。');
  for(const cue of cues){
    const text=cuePlain(cue.text);
    const duration=cue.end-cue.start;
    if(cue.start<last-.002)add(cue.start,'overlap','字幕时间窗重叠，请检查可读性。');
    if(duration<=0||!text.trim())add(cue.start,'invalid','字幕为空或持续时间无效。');
    else if(text.replace(/\s/g,'').length/duration>24&&text.length>8)add(cue.start,'fast','英文字幕阅读时间偏短。');
    const rows=text.split('\n');
    if(rows.length>2||rows.some(s=>s.length>42))add(cue.start,'wrap','字幕可能超过两行或接近画面边缘。');
    plain+=' '+text;last=cue.end;
  }
  if(expected) {
    const words=expected.shots.flatMap(s=>s.words??[]);
    const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
    if(!cues.length||norm(plain)!==norm(words.map(w=>w.token).join(' ')))throw Error('落盘字幕与保留的转写词不一致，请检查字幕轨。');
    let at=expected.at;
    const timed=expected.shots.flatMap(shot=>{
      const ticks=(shot.words??[]).flatMap(w=>norm(w.token).split(' ').map(()=>({
        start:at+w.start-shot.start,end:at+w.end-shot.start
      })));
      at+=shot.end-shot.start;
      return ticks;
    });
    let cursor=0;
    for(const cue of cues){
      const span=norm(cuePlain(cue.text)).split(' ').length;
      const first=timed[cursor],final=timed[cursor+span-1];
      if(!first||!final||Math.abs(first.start-cue.start)>.06||Math.abs(final.end-cue.end)>.06){
        add(cue.start,'sync','这组字幕的时间边界与对应口播词不一致。');
      }
      cursor+=span;
    }
    if(cues[0]!.start<expected.at-.003||last>at+.003)throw Error('字幕时间超出新增镜头范围。');
  }
  return {count:cues.length,issues:issues.slice(0,limit)};
}

// Convert source sample times to the edited timeline, also for reused clips.
// Avoid inventing times for unsupported compound or retimed media.
export function projectIssues(state:Saved,scans:StoryShot[]) {
  const issues:Issue[]=[];
  const seen=new Set<string>();
  for(const track of state.tracks)for(const clip of track.clips){
    if(!clip.src||!active(track,clip))continue;
    const source=clip.src;
    const start=clip.time?.[0]??0,end=clip.time?.[1]??Infinity;
    for(const s of scans.filter(s=>s.path===source)){
      for(const i of s.evidence?.issues??[]){
        if(i.at<start||i.at>=end)continue;
        if((track.muted||clip.volume===0)&&['offset','peak','silence'].includes(i.code))continue;
        if(['caption-risk','face-caption'].includes(i.code)&&!state.tracks.some(t=>!!t.captions&&!t.hidden))continue;
        const id=[source,clip.at,i.code,i.at].join('|');
        if(seen.has(id))continue;
        seen.add(id);
        issues.push({...i,path:source,timeline:clip.reverse||clip.speed!==undefined&&clip.speed!==1?undefined:clip.at+i.at-start});
      }
    }
  }
  return issues.slice(0,80);
}
