import type {RecordItem,Saved} from './dispatch.ts';
import type {Review} from './proposal.ts';
import type {Intent} from './studio-profile.ts';

type Part={path:string;start:number;end:number;at:number};
export type EditTrace={
  restored:number;hidden:number;changedCuts:number;details:Part[];
  paragraphs:number;listen:number;visual:number;portraits:number;advisors:number;
};
export function validTrace(v:any):v is EditTrace{
  if(!v||typeof v!=='object'||!Array.isArray(v.details)||v.details.length>64)return false;
  return ['restored','hidden','changedCuts','paragraphs','listen','visual','portraits','advisors'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0)
    &&v.details.every((c:Part)=>c&&typeof c.path==='string'&&[c.at,c.start,c.end].every(n=>Number.isFinite(n)&&n>=0)&&c.end>c.start);
}
export function editTrace(plan:Review,first:string[]):EditTrace{
  const w=plan.workshop!;
  const restored=first.filter(id=>!plan.selected.includes(id)).length;
  const details=w[w.selected].overlays.map(({path,start,end,at})=>({path,start,end,at}));
  return {restored,changedCuts:restored+plan.selected.filter(id=>!first.includes(id)).length,
    hidden:plan.matches.filter(m=>plan.blocked.includes(m.id)).length,details,
    paragraphs:w.speech.paragraphs.length,listen:w.speech.paragraphs.filter(p=>p.review).length,
    visual:w.visual.events.length,portraits:w.visual.portraitSamples,advisors:w.opinions.length};
}
export type Observation={message:string;intent?:Intent;at?:number};
export function choices(t:EditTrace):Observation[]{
  const list:Observation[]=[];
  if(t.restored)list.push({message:'试剪时恢复了 '+t.restored+' 处拟删的原话。',intent:'manual'});
  if(t.hidden)list.push({message:'本版有 '+t.hidden+' 处特写未采用。',intent:'details'});
  return list;
}

// Compare the actual source intervals, not just track indexes. Moving a whole track
// should not be remembered as removing footage. A missing match is ambiguous.
export function compareEdits(job:RecordItem,disk:Saved):Observation[]{
  if(!job.after||job.status!=='done'||!job.written||!job.learning||!job.shots?.length||job.at==null||
      !disk?.rev||disk.problems.length)throw Error('缺少可比的版本或工程有解析问题。');
  if(job.after===disk.rev)return [{message:'当前时间线与写入时的版本一致。'}];
  const near=(a:number,b:number)=>Math.abs(a-b)<.002;
  const trace=job.learning;
  const all=disk.tracks.filter(t=>!t.hidden&&!t.captions).flatMap(t=>t.clips.filter(c=>!c.disabled&&c.time?.length===2&&!c.reverse&&(c.speed??1)===1));
  const exact=(part:Pick<Part,'path'|'start'|'end'>)=>all.filter(c=>c.src===part.path&&near(c.time![0]!,part.start)&&near(c.time![1]!,part.end));
  if(!job.shots.some(s=>exact(s).length===1))throw Error('找不到可唯一对应的主片区间，可能已恢复旧版或重剪。暂不推断偏好。');
  const notes:Observation[]=[];
  let changed=0;
  for(const s of job.shots)if(!exact(s).length)changed++;
  if(changed)notes.push({message:changed+' 段主片已剪短、拆分或不再匹配。如需逐处选择剪口，可记下此偏好。',intent:'manual'});
  for(const detail of trace.details){
    const matches=exact(detail);
    if(!matches.length)notes.push({message:'原 '+(job.at+detail.at).toFixed(2)+' 秒的特写已修改或不可见。',intent:'details'});
    else if(matches.length===1){
      const c=matches[0]!;
      if(!near(job.at+detail.at,c.at))notes.push({message:'特写已从 '+(job.at+detail.at).toFixed(2)+' 秒移到 '+c.at.toFixed(2)+' 秒。',at:c.at});
      if(job.input.direction?.motion&&!c.motion)notes.push({message:'这段特写的动效已关闭。',intent:'calm',at:c.at});
    }
  }
  if(job.captions&&!disk.tracks.some(t=>!t.hidden&&t.captions===job.captions))
    notes.push({message:'原字幕轨已隐藏或替换。未读取字幕正文。'});
  return notes.length?notes:[{message:'版本有变化，未发现明确的区间或轨道取舍。未比较字幕文字和音色。'}];
}
