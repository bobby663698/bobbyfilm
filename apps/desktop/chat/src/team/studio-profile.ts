import {validAdvisors,type Advisor} from './consult.ts';
import {styleOnly, type Style} from './direction.ts';
import {coreSkills,skillTitle} from './registry.ts';

export const formats={talk:'口播讲解',product:'商品展示',vlog:'行动记录',compare:'多款对比'};
export type Format=keyof typeof formats;
export type Brief={format:Format;arrange:boolean;reference?:string;advisors?:Advisor[]};
export const intentions={
  manual:'逐处确认口播删减',details:'逐处确认特写',keep:'保留原话与停顿',readable:'简洁字幕并自动避让',calm:'减少动效',style:'沿用这版风格'
};
export type Intent=keyof typeof intentions;
export type Lesson={version:string;format:Format;intent:Intent;style:Style;date:string};
const key=(project:string)=>'bf.team.references.1:'+encodeURIComponent(project);
const versionId=(key:unknown):key is string=>typeof key==='string'&&/^[0-9a-f]{7,64}$/i.test(key);
export function validBrief(value:any):value is Brief{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
    (value.advisors===undefined||validAdvisors(value.advisors))&&typeof value.format==='string'&&Object.hasOwn(formats,value.format)&&
    typeof value.arrange==='boolean'&&(value.reference===undefined||versionId(value.reference));
}
export function studioIntent(message:string) {
  const text=message.toLowerCase();
  const format:Format|undefined=/对比|比较|哪[款个]|versus|compare/.test(text)?'compare':
    /vlog|探店|开箱|旅行|行动记录/.test(text)?'vlog':
    /商品|广告|产品|介绍包|带货|product/.test(text)?'product':
    /口播|talking head|讲解/.test(text)?'talk':undefined;
  const preserve=/原顺序|原次序|不调序|按顺序|(?:别|不要|不用|禁止|不能|不许|不)[^，。,.]{0,9}(?:排序|调序|重排|顺序|重新排|编排)|keep (?:the )?(?:original )?order/i.test(text);
  const noStudio=/(?:不要|不用|别|关闭|不使用|不需要|无需|不启用|禁止)[^，。,.]{0,6}(?:工作室|自动返工|自主编导|自动编导)/.test(text);
  const arrange=!preserve&&/自动排序|自动编排|重排镜头|重新排列|调整顺序|重新排序|重排素材/.test(text);
  const noReference=/(?:别|不|勿|无需|禁止|关闭|清除|拒绝)[^，。,.]{0,10}(?:参考|沿用|采用|上次|上版|旧版|照搬)/.test(text);
  const usePrevious=!noReference&&!noStudio&&/(?:参考|沿用|采用|照着|按)(?:我)?(?:上次|上版|上一版)|上次风格/.test(text);
  return {format,arrange,preserve,noStudio,noReference,usePrevious,activate:!noStudio&&(/智能体工作室|自动返工|自己讨论|自主编导|自动编导|自主剪辑|剪完给我看/.test(text)||arrange)};
}
export function validateBrief(brief:Brief,mode:string,text:string) {
  if (!validBrief(brief)||!['plan','auto'].includes(mode)) throw Error('工作室需要团队模式，请重新选择。');
  if(brief.advisors?.length&&mode!=='plan')throw Error('自建顾问只参与试剪，请选「先出方案」。');
  const command=studioIntent(text);
  if(command.noReference&&brief.reference)throw Error('要求中已排除历史偏好，请先取消参考。');
  if(command.noStudio)throw Error('要求中已排除工作室，请关闭智能体工作室。');
  if(command.preserve&&brief.arrange)throw Error('要求中指定了原顺序，请关闭镜头重排。');
}

function sanitize(x:any):Lesson|null {
  if(!x||!versionId(x.version)||typeof x.intent!=='string'||!Object.hasOwn(intentions,x.intent)||
    typeof x.format!=='string'||!Object.hasOwn(formats,x.format)||
    !x.style||typeof x.style!=='object'||typeof x.date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(x.date))return null;
  return {version:x.version,format:x.format,intent:x.intent,style:styleOnly(x.style),date:x.date};
}
export function references(storage:Pick<Storage,'getItem'>,project:string):Lesson[]{
  try {
    const rows=JSON.parse(storage.getItem(key(project))??'[]');
    return Array.isArray(rows)?rows.slice(0,20).map(sanitize).filter((v):v is Lesson=>!!v):[];
  }catch{return [];}
}
export function storeReference(storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>,project:string,row:Lesson|null){
  if(!row){storage.removeItem(key(project));return [];}
  const next=sanitize(row);
  if(!next)throw Error('无法确认版本，请检查历史。');
  const list=[next,...references(storage,project).filter(r=>r.version!==next.version)].slice(0,20);
  storage.setItem(key(project),JSON.stringify(list));
  return list;
}
export function useReference(style:Style,lesson:Lesson):Style {
  const current=styleOnly(style);
  if(lesson.intent==='style') return styleOnly(lesson.style);
  if(lesson.intent==='manual')return {...current,cleanup:current.cleanup==='keep'?'keep':'review'};
  if(lesson.intent==='details')return {...current,confirmDetails:true};
  if(lesson.intent==='keep')return {...current,cleanup:'keep'};
  if(lesson.intent==='calm')return {...current,motion:false};
  return {...current,english:true,captions:'clean',zone:'auto'};
}

export type Guide={name:string;title:string;rule:string};
// These are reminders displayed as plain text, never executable agent instructions.
export function readGuides(pages:{name:string;text:string}[]):Guide[]{
  return pages.flatMap(p=>{
    if(!coreSkills.includes(p.name))return [];
    const first=p.text.match(/^1[.、]\s*([^\r\n<>]{2,80})$/mu)?.[1]?.trim();
    if(!first||/https?:|[\\/\x00-\x1f]|token|password|key=|密钥/i.test(first))return [];
    return [{name:p.name,title:skillTitle(p.name),rule:first}];
  });
}
export const hasGuide=(guides:Guide[],id:string)=>guides.some(g=>g.name==='bobbyfilm-local-'+id);
export function workshopRoute(input:{english:boolean;details:boolean}) {
  return [
    {role:'editorial',action:'outline'},
    ...(input.english?[{role:'editorial',action:'speech'}] as const:[]),
    {role:'research',action:'screen'},
    ...(input.details?[{role:'research',action:'match'}] as const:[]),
    {role:'production',action:'draft'},
    {role:'review',action:'critique'},
    {role:'production',action:'revise'},
    {role:'review',action:'compare'},
    {role:'control',action:'decide'},
  ] as const;
}
