import {validTrace,type EditTrace} from './edit-learning.ts';
import {validBrief,type Brief} from './studio-profile.ts';
import type { Direction } from './direction.ts';
import type { Review,Issue } from './proposal.ts';
import type { TeamRole } from './registry.ts';
import type { TeamSource, TeamShot } from 'bobbyfilm/editor-ui/lib/team-cut.ts';

export const modes = {auto:'自动协作', single:'单独执行', plan:'先出方案', check:'仅分析审核'};
export type Mode = keyof typeof modes;
export type Action = 'brief'|'inventory'|'scan'|'append'|'verify'|'summary'|'speech'|'match'|'decide'|'outline'|'screen'|'draft'|'critique'|'revise'|'compare'|'consult';
export type Stage = {role:string; action:Action};
export const actions:Record<Action,string> = {
  consult:'核对专项建议',brief:'核对任务与素材', inventory:'核对本机素材来源', scan:'拆镜与口播分析', append:'追加到可编辑时间线',
  speech:'筛选重复、填充与改口',match:'按同款与讲解匹配特写',decide:'检查方案与字幕位置',
  outline:'规划内容结构',screen:'筛选动作与画面',draft:'制作初稿',critique:'检查初稿',revise:'调整镜头与字幕',compare:'复查改动',
  verify:'复查剪口、声画与字幕', summary:'整理技能与任务说明',
};
export const plans:Record<string,Action[]> = {control:['brief'],editorial:['scan'],production:['scan','append'],research:['inventory'],review:['verify']};
export const knownMode=(mode:unknown):mode is Mode=>typeof mode==='string'&&Object.hasOwn(modes,mode);
export function stages(mode:Mode,role:string):Stage[] {
  if(!knownMode(mode)||typeof role!=='string')return [];
  if (mode==='single') return (Object.hasOwn(plans,role) ? plans[role]! : ['summary' as const]).map(action=>({role,action}));
  if (mode==='check') return [{role:'review',action:'verify'}];
  return [{role:'control',action:'brief'},{role:'research',action:'inventory'},{role:'editorial',action:'scan'},
    {role:'production',action:'append'},{role:'review',action:'verify'}];
}
export function enabledRole(roles:TeamRole[],stage:Stage) {
  const r=roles.find(r=>r.id===stage.role);
  if (!r?.enabled || !r.permissions.read) throw Error((r?.name||'部门')+' 未启用或未允许读取，请检查「我的智能体」。');
  if (stage.action==='append' && (r.id!=='production'||!r.permissions.edit)) throw Error('剪辑包装部未获时间线写入权限。');
  return r;
}

export function mention(text:string, roles:TeamRole[]) {
  const content=text.trim().replace(/^[@＠]/u,'');
  if (text.trim()===content) return null;
  const aliases:Record<string,string>={编导部:'editorial',字幕部:'production',剪辑部:'production',审片部:'review',素材部:'research'};
  const names=[...roles.map(r=>r.name),...Object.keys(aliases)].sort((a,b)=>b.length-a.length);
  const name=names.find(n=>content.startsWith(n)&&/^(?:$|[\s，,:：])/u.test(content.slice(n.length)));
  if (!name) return null;
  const r=roles.find(role=>role.name===name)??roles.find(role=>role.id===aliases[name]);
  return r ? {id:r.id,text:content.slice(name.length).replace(/^[\s，,:：]+/u,'')} : null;
}

export type Saved = {rev:string;problems:string[];tracks:{captions?:string;locked:boolean;hidden?:boolean;muted?:boolean;clips:{src?:string;at:number;time?:number[];volume?:number;disabled?:boolean;speed?:number;reverse?:boolean;motion?:boolean;cover?:boolean}[]}[]};
export function inspect(saved:Saved,expected?:{shots:TeamShot[];at:number;captions?:string;before:string}) {
  const clips=saved.tracks.filter(t=>!t.hidden).flatMap(t=>t.clips.filter(c=>!c.disabled));
  if (saved.problems.length) throw Error('工程解析异常 · '+saved.problems[0]);
  if (!clips.length) throw Error('时间线为空，暂无可审核片段。');
  if (expected) {
    if (expected.before===saved.rev) throw Error('未检测到新版本，请核对时间线。');
    let at=expected.at;
    for (const shot of expected.shots) {
      const found=saved.tracks.some(t=>!t.hidden && !t.muted && t.clips.some(c=>!c.disabled &&
        !c.reverse && (c.speed??1)===1 && (c.volume??1)===1 && c.src===shot.path && Math.abs(c.at-at)<.002 && c.time?.length===2 &&
        Math.abs(c.time[0]!-shot.start)<.002 && Math.abs(c.time[1]!-shot.end)<.002));
      if (!found) throw Error('磁盘复查未找到原速、原音量的预期片段 · '+at.toFixed(3)+' 秒。请核对工程，不会自动重复追加。');
      at+=shot.end-shot.start;
    }
    if (expected.captions && !saved.tracks.some(t=>!t.hidden&&t.captions===expected.captions)) throw Error('未找到预期字幕轨。');
  }
  return {clips:clips.length,captions:saved.tracks.filter(t=>!t.hidden&&t.captions).length};
}

export type Input={mode:Mode;role:string;text:string;sources:TeamSource[];english:boolean;direction?:Direction;studio?:Brief};
export type Status='working'|'paused'|'approval'|'stopped'|'error'|'done'|'interrupted';
export type Entry={name:string;action:Action;started:string;finished?:string;skills:string[];detail?:string;error?:string};
export type RecordItem={
  id:string;project:string;input:Input;status:Status;created:string;updated:string;steps:Entry[];total:number;
  // The working review contains ASR excerpts. Never serialize it into a receipt.
  review?:Review;learning?:EditTrace;
  edition?:{selected:'A'|'B';before:number;after:number;changed:number;samples:number;bound:number};
  summary?:{removed:number;seconds:number;overlays:number;zone:string;audio:boolean;checked:number;issues:Issue[]};
  reason?:string;before?:string;after?:string;checkpoint?:string;version?:string;writing?:boolean;written?:boolean;
  at?:number;captions?:string;shots?:{path:string;start:number;end:number;role:string}[];warnings:string[];
};
export const terminal=(s:Status)=>['done','error','stopped','interrupted'].includes(s);
export function validRecords(value:unknown):RecordItem[] {
  if (!Array.isArray(value)) return [];
  const string=(v:unknown)=>typeof v==='string';
  return value.filter(r=>r && string(r.id) && string(r.project) && string(r.created) && Number.isInteger(r.total) &&
    string(r.status) && (terminal(r.status)||['paused','working','approval'].includes(r.status)) &&
    (r.learning==null||validTrace(r.learning)) &&
    (r.edition==null||(['A','B'].includes(r.edition.selected)&&[r.edition.before,r.edition.after,r.edition.changed,r.edition.samples,r.edition.bound].every(x=>Number.isSafeInteger(x)&&x>=0))) &&
    r.input && (r.input.studio==null||validBrief(r.input.studio)) && string(r.input.text) && string(r.input.role) && knownMode(r.input.mode) &&
    Array.isArray(r.input.sources) && r.input.sources.every((s:TeamSource)=>s&&string(s.path)) &&
    Array.isArray(r.steps) && r.steps.every((s:Entry)=>s && string(s.name) && string(s.started) &&
      string(s.action) && Object.hasOwn(actions,s.action) && Array.isArray(s.skills) && s.skills.every(string) &&
      [s.detail,s.error,s.finished].every(x=>x==null||string(x))) &&
    (r.summary==null || (typeof r.summary==='object' && string(r.summary.zone) &&
      [r.summary.removed,r.summary.seconds,r.summary.overlays,r.summary.checked].every(Number.isFinite) &&
      Array.isArray(r.summary.issues) && r.summary.issues.every((i:Issue)=>i && string(i.message) && string(i.code) && string(i.path) &&
        Number.isFinite(i.at) && (i.timeline==null || Number.isFinite(i.timeline))))) &&
    Array.isArray(r.warnings) && r.warnings.every(string) &&
    [r.before,r.after,r.version,r.checkpoint,r.captions,r.reason].every(x=>x==null||string(x)) &&
    (r.shots==null || Array.isArray(r.shots)&&r.shots.every((s:TeamShot)=>s && string(s.path) && Number.isFinite(s.start) && Number.isFinite(s.end)))
  ).slice(0,40).map(r=>({...r,review:undefined}));
}
export function recovered(rows:RecordItem[]) {
  return rows.map(r=>terminal(r.status)?r:{...r,status:'interrupted' as const,reason:r.writing||r.written?
    '上次写入可能已生效。请先核对工程，禁止自动重放。':'上次执行中断。可以重新分析当前素材。'});
}

export function validateInputs(input:Input) {
  if(!knownMode(input.mode)||typeof input.role!=='string')throw Error('工作方式无效，请重新选择。');
  if(input.mode==='check'||(input.mode==='single' && !['production','editorial','research','control'].includes(input.role))) return;
  if(!input.sources.length || input.sources.length>32 || input.sources.some(f=>f.missing)) throw Error('请选择 1 至 32 个可读取的项目视频。');
}
