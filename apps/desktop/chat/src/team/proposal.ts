import { analyzeStory, applyCuts, matchDetails, type StoryShot } from './story.ts';
import { zones, short, type Direction } from './direction.ts';

export type Issue={path:string;at:number;code:string;message:string;timeline?:number};
export type Visual=NonNullable<StoryShot['evidence']> & {reference?:{path:string;at:number;inliers:number}};
export type Review={
  workshop?:import('./workshop.ts').Comparison;
  sources:{path:string;role:string;start:number;end:number;evidence?:Visual}[];
  cuts:ReturnType<typeof analyzeStory>['cuts'];
  topics:ReturnType<typeof analyzeStory>['topics'];
  matches:ReturnType<typeof matchDetails>;
  selected:string[];
  blocked:string[];
  zone:Exclude<Direction['zone'],'auto'>;
  before:number;duration:number;issues:Issue[];
};
export const lengthOf=(list:{start:number;end:number}[])=>Math.round(list.reduce((t,s)=>t+s.end-s.start,0)*1000)/1000;
export function partition(shots:StoryShot[],direction:Direction){
  const details=shots.filter(s=>direction.details.includes(s.path));
  const main=shots.filter(s=>!direction.details.includes(s.path));
  if(!main.length)throw Error('没有可以使用的主片。');
  return {main,details};
}

function layoutZone(main:StoryShot[],dir:Direction,overlays:Review['matches'],details:StoryShot[]) {
  if(dir.zone!=='auto')return dir.zone;
  const votes={bottom:0,top:0,middle:0};
  const score=(shot:StoryShot,seconds:number)=>{
    const e=shot.evidence;
    if(!e||seconds<=0)return;
    votes[e.captionZone]+=seconds;
    // A detected face counts more than a texture preference, even on a short cutaway.
    if(e.issues.some(i=>i.code==='face-caption')&&e.captionZone!=='bottom')votes.bottom-=lengthOf(main)+1;
  };
  let cursor=0;
  for(const shot of main){
    const end=cursor+shot.end-shot.start;
    const covered=overlays.reduce((n,m)=>n+Math.max(0,Math.min(end,m.at+m.end-m.start)-Math.max(cursor,m.at)),0);
    score(shot,end-cursor-covered);cursor=end;
  }
  for(const m of overlays){
    const source=details.find(d=>d.path===m.path&&d.start<=m.start+.001&&d.end>=m.end-.001);
    if(source)score(source,m.end-m.start);
  }
  return (Object.keys(votes) as (keyof typeof votes)[]).sort((a,b)=>votes[b]-votes[a])[0]!;
}
function issuesOf(main:StoryShot[],matches:Review['matches'],details:StoryShot[],dir:Direction,zone:Review['zone']) {
  const issues:Issue[]=[];
  const seen=new Set<string>();
  const add=(v:Issue)=>{
    const key=[v.path,v.code,Math.floor(v.at*10)].join('|');
    if(!seen.has(key)){issues.push(v);seen.add(key);}
  };
  const scan=(s:StoryShot,at:number,start:number,end:number,detail=false)=>{
    const e=s.evidence;
    if(!e)return;
    for(const v of e.issues){
      const audio=['peak','offset','silence'].includes(v.code);
      if(detail&&audio)continue;
      const timeline=at+v.at-start;
      if(!detail&&!audio&&matches.some(m=>timeline>=m.at&&timeline<m.at+m.end-m.start))continue;
      if(v.code==='caption-risk'&&!dir.english)continue;
      if(v.code==='face-caption'&&(!dir.english||zone!=='bottom'))continue;
      if(v.at>=start && v.at<end)add({...v,path:s.path,timeline:at+v.at-start});
    }
    if(!detail&&!e.audio)add({code:'no-audio',message:'此主片没有音轨，请核对是否需要原声。',at:start,path:s.path,timeline:at});
    if(dir.english&&e.captionZone!==zone && (detail||s.words?.length)){
      add({code:'layout',message:'当前字幕在'+zones[zone]+'，抽样建议检查'+zones[e.captionZone]+'的留白。',at:start,path:s.path,timeline:at});
    }
  };
  let cursor=0;
  for(const s of main){scan(s,cursor,s.start,s.end);cursor+=s.end-s.start;}
  for(const m of matches){
    const s=details.find(s=>s.path===m.path&&s.start<=m.start+.001&&s.end>=m.end-.001);
    if(s)scan(s,m.at,m.start,m.end,true);
  }
  return issues.slice(0,80);
}

// Local agents operate on the same intervals. Changing a cut always rebuilds B-roll
// timing and the return-to-source map. Never reuse an earlier plan's offsets.
export const detailKey=(m:Review['matches'][number])=>JSON.stringify([m.id,m.path,m.start,m.end]);
export function propose(source:StoryShot[],dir:Direction,selected?:string[],blocked:string[]=[],approved?:ReadonlySet<string>) {
  const {main,details}=partition(source,dir);
  const notes=analyzeStory(main,dir.tags);
  const cuts=dir.english&&dir.cleanup!=='keep'?notes.cuts:[];
  const chosen=new Set(selected??[]);
  let active=main;
  if(!selected && dir.cleanup==='tight'){
    // Recheck each combination: safe suggestions can overlap one another.
    for(const candidate of cuts.filter(c=>c.safe).slice(0,64)){
      try{
        const next=applyCuts(main,cuts.filter(c=>chosen.has(c.id)||c.id===candidate.id));
        if(next.length>64 || lengthOf(next)<lengthOf(main)*.75)continue;
        chosen.add(candidate.id);active=next;
      }catch{ /* leave incompatible suggestions unselected */ }
    }
  }else if(chosen.size){
    const remove=cuts.filter(c=>chosen.has(c.id));
    if(remove.length!==chosen.size)throw Error('方案已更新，请重新选择剪口。');
    active=applyCuts(main,remove);
  }
  if(!active.length||active.length>64)throw Error('请减少删减点或分批操作，每次最多写入 64 个片段。');
  const matches=details.length?matchDetails(active,details,dir.tags):[];
  if(dir.confirmDetails)blocked=matches.filter(m=>!approved?.has(detailKey(m))).map(m=>m.id);
  const overlays=matches.filter(m=>!blocked.includes(m.id));
  const zone=layoutZone(active,dir,overlays,details);
  const review:Review={sources:source.map(({path,start,end,role,evidence})=>({path,start,end,role,evidence})),
    cuts,topics:notes.topics,matches,selected:[...chosen],blocked,zone,
    before:lengthOf(main),duration:lengthOf(active),issues:issuesOf(active,overlays,details,dir,zone)};
  return {shots:active,review,overlays};
}

export function explain(plan:Review,dir:Direction) {
  const notes:string[]=[];
  if(dir.details.length){
    for(const path of dir.details)if(!plan.matches.some(m=>m.path===path)){
      notes.push(short(path)+' 未匹配到有依据的讲解，不追加到主片。请核对标签、口播和款号。');
    }
  }
  if(plan.cuts.some(c=>!c.safe))notes.push('有需核听的口播候选，默认保留，按原片核对后再选。');
  if(plan.issues.length)notes.push('检测到 '+plan.issues.length+' 个抽样复查点，请核对画面和声音。');
  return notes;
}
