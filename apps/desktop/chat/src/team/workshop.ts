import {propose,partition, type Review} from './proposal.ts';
import type {Direction} from './direction.ts';
import type {StoryShot} from './story.ts';
import {hasGuide, type Brief, type Guide} from './studio-profile.ts';
import {direct} from './director.ts';
import {rankDetails} from './vision-plan.ts';
import {reviewCues} from './cue-plan.ts';
import {reviewSpeech} from './speech-intelligence.ts';
import {visualDirector} from './visual-director.ts';
import type {Opinion} from './consult.ts';

type Plan=ReturnType<typeof propose>;
type Change={at:number;reason:string};
type Version='A'|'B';
export type Sheet={
  probe?:Awaited<ReturnType<typeof import('./frame-probe.ts').probePlan>>;
  shots:StoryShot[];overlays:Review['matches'];zone:Review['zone'];duration:number;
  flags:number;cues:number;repair:boolean;visualRisk?:number;
};
export type Comparison={
  speech:ReturnType<typeof reviewSpeech>;visual:ReturnType<typeof visualDirector>;numbered:string[];
  opinions:Opinion[];draft?:string;
  selected:Version;recommended:Version;A:Sheet;B:Sheet;changes:Change[];warnings:string[];
  beats:ReturnType<typeof direct>['beats'];ranked:ReturnType<typeof rankDetails>['ranked'];
  guides:Guide[];samples:number;
};

export function buildOutline(source:StoryShot[],dir:Direction,brief:Brief,guides:Guide[]){
  const {main}=partition(source,dir);
  return direct(main,dir.tags,brief.format,brief.arrange&&hasGuide(guides,'creative-director'));
}
function review(plan:Plan,dir:Direction,repair:boolean) {
  const {shots,overlays,review:r}=plan;
  const checked=dir.english?reviewCues(shots,{captions:dir.captions,zone:r.zone,motion:dir.motion}):null;
  const use=!!(repair&&checked?.applied);
  const sheet:Sheet={
    shots,overlays,zone:r.zone,duration:r.duration,repair:use,
    flags:r.issues.length+(checked?(use?checked.after:checked.before):0),
    cues:checked?(use?checked.afterCount:checked.beforeCount):0,
  };
  return {sheet,changes:use&&checked?checked.changes:[]};
}

function sameRetainedAudio(a:StoryShot[],b:StoryShot[]){
  const key=(s:StoryShot)=>JSON.stringify([s.path,s.start,s.end,(s.words??[]).map(w=>[w.start,w.end,w.token])]);
  const sound=(s:StoryShot)=>s.evidence?.audio!==false||!!s.words?.length;
  return a.length===b.length&&JSON.stringify(a.map(key).sort())===JSON.stringify(b.map(key).sort())&&
    JSON.stringify(a.filter(sound).map(key))===JSON.stringify(b.filter(sound).map(key));
}

export function workshop(source:StoryShot[],dir:Direction,brief:Brief,guides:Guide[],
    selected?:string[],blocked:string[]=[],version?:Version,approved?:ReadonlySet<string>){
  const can=(name:string)=>hasGuide(guides,name);
  const warnings:string[]=[];
  const changes:Change[]=[];
  const initial=propose(source,dir,selected,blocked,approved);
  const original=review(initial,dir,false).sheet;
  const outline=buildOutline(source,dir,brief,guides);
  warnings.push(...outline.warnings);
  const {ranked}=rankDetails(source,dir.details,dir.tags);
  const {details}=partition(source,dir);
  const visual=can('luxury-product-research')&&can('video-quality-reviewer');
  const candidates=details.flatMap(s=>{
    const q=ranked.find(v=>v.path===s.path&&v.start===s.start&&v.end===s.end);
    if(!q||!visual)return [s];
    if(q.avoid)return [];
    return [{...s,selectionScore:q.score,...(q.preferred&&{start:q.preferred.start,end:q.preferred.end})}];
  });
  if(!visual&&details.length)warnings.push('缺少素材研究或审片技能，保留原特写排序。');
  if(brief.arrange&&!can('creative-director'))warnings.push('未绑定内容编导技能，保持原顺序。');
  if(dir.english&&!can('english-caption-master'))warnings.push('未绑定英文字幕技能，保留初稿分组。');
  if(outline.reordered)changes.push({at:0,reason:'按内容结构调整独立无声素材的出场顺序，保留全部源区间。'});
  const ordered=[...outline.shots,...candidates];
  const make=(d:Direction)=>propose(ordered,d,initial.review.selected,blocked,approved);
  let revised=make(dir);
  if(dir.english&&dir.zone==='auto'&&can('smart-framing')&&can('video-quality-reviewer')){
    const cost=(p:Plan)=>{
      const risk=visualDirector(p.shots,p.overlays,source,p.review.zone);
      const occupied=risk.events.filter(e=>e.kind==='obstruction').reduce((t,e)=>t+(e.until-e.at),0);
      return occupied*4+p.review.issues.reduce((n,i)=>n+(i.code==='face-caption'?1000:i.code==='layout'?1:0),0);
    };
    const first=revised.review.zone;
    for(const zone of ['bottom','top','middle'] as const){
      const candidate=propose(ordered,{...dir,zone},initial.review.selected,revised.review.blocked,approved);
      if(cost(candidate)<cost(revised))revised=candidate;
    }
    if(revised.review.zone!==first)changes.push({at:0,reason:'调整自动字幕位置，减少抽样画面的布局冲突。'});
  }
  if(!sameRetainedAudio(initial.shots,revised.shots)||Math.abs(initial.review.duration-revised.review.duration)>.001){
    throw Error('返工改变了应保留的原声顺序或源区间，已停止。');
  }
  const same=(a:Review['matches'][number],b:Review['matches'][number])=>
    a.path===b.path&&a.at===b.at&&a.start===b.start&&a.end===b.end;
  for(const m of initial.overlays)if(!revised.overlays.some(n=>same(m,n))){
    changes.push({at:m.at,reason:revised.overlays.some(n=>n.at===m.at)?
      '重新选择「'+m.label+'」的画面，优先采用评分更高的同部位候选。':
      '撤下「'+m.label+'」候选，保留这里的主片画面。'});
  }
  for(const m of revised.overlays)if(!initial.overlays.some(n=>n.at===m.at)){
    changes.push({at:m.at,reason:'补充可用的「'+m.label+'」特写。'});
  }
  if(revised.review.zone!==initial.review.zone&&!changes.some(c=>c.reason.includes('字幕位置')))
    changes.push({at:0,reason:'根据更新的画面重新选择字幕位置。'});
  const update=review(revised,dir,can('english-caption-master')&&can('video-quality-reviewer'));
  changes.push(...update.changes);
  const B=update.sheet;
  const seen=(sheet:Sheet)=>visualDirector(sheet.shots,sheet.overlays,source,sheet.zone);
  const firstView=seen(original),secondView=seen(B);
  const risk=(v:typeof firstView)=>Math.round(100*v.events.reduce((sum,e)=>
    sum+(['quality','gap','obstruction'].includes(e.kind)?e.until-e.at:0),0))/100;
  original.visualRisk=risk(firstView);B.visualRisk=risk(secondView);
  const moreRisk=B.visualRisk>original.visualRisk+.01;
  const recommended=changes.length&&B.flags<=original.flags&&!moreRisk?'B':'A';
  if(moreRisk)warnings.push('修订稿的画面风险区间增加，建议先看初稿。');
  if(B.flags>original.flags)warnings.push('修订后复查提示增加，已推荐初稿。请对照后决定。');
  const chosen=version??recommended;
  const result=chosen==='A'?initial:revised;
  const live=direct(result.shots,dir.tags,brief.format,false);
  const speech=reviewSpeech(result.shots,dir.tags);
  const visualPlan=chosen==='A'?firstView:secondView;
  const tag=(path:string)=>{
    const ids=(dir.tags[path]??'').normalize('NFKC').toLowerCase().match(/#[\p{L}\d_-]+/gu);
    return ids?.length===1?ids[0]:undefined;
  };
  const numbered=result.overlays.filter(m=>{
    let at=0;
    for(const s of result.shots){
      const end=at+s.end-s.start;
      if(m.at>=at-.001&&m.at+m.end-m.start<=end+.001)return !!tag(m.path)&&tag(m.path)===tag(s.path);
      at=end;
    }
    return false;
  }).map(m=>m.id);
  const comparison:Comparison={speech,visual:visualPlan,numbered,opinions:[],A:original,B,selected:chosen,recommended,changes:changes.sort((a,b)=>a.at-b.at),
    guides:[...guides],beats:live.beats,ranked,warnings:[...new Set(warnings)],
    samples:source.reduce((n,s)=>n+(s.evidence?.samples??0),0)};
  result.review.workshop=comparison;
  return result;
}

export function measureDraft(plan:Plan,dir:Direction,repair=false){
  return review(plan,dir,repair).sheet;
}
