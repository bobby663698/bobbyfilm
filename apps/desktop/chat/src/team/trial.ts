import {cuePlain,readVtt} from 'bobbyfilm/kernel/webvtt';
import {previewText} from './cue-plan.ts';
import type {Comparison} from './workshop.ts';
import type {Direction} from './direction.ts';

type Sheet=Comparison['A'];
export function trial(sheet:Sheet,dir:Direction){
  const {shots,overlays,zone,repair}=sheet;
  let cursor=0;
  const clips=shots.map(s=>{
    const at=cursor/1000;
    cursor+=Math.round(s.end*1000)-Math.round(s.start*1000);
    return {path:s.path,start:s.start,end:s.end,at,until:cursor/1000};
  });
  const text=dir.english?previewText(shots,{captions:dir.captions,motion:dir.motion,zone},repair):'';
  const cues=text?readVtt(text).cues.map(c=>({start:c.start,end:c.end,words:cuePlain(c.text)})):[];
  const locate=(seconds:number)=>{
    const at=Math.max(0,Math.min(cursor/1000-.001,seconds));
    const main=clips.find(c=>c.until>at)!;
    const detail=overlays.find(o=>o.at<=at&&o.at+o.end-o.start>at);
    const caption=cues.find(c=>at>=c.start&&at<c.end);
    return {at,main,time:main.start+at-main.at,detail,detailAt:detail?detail.start+at-detail.at:0,caption};
  };
  return {locate,clips,cues,duration:cursor/1000};
}
