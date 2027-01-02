import type { Mode, Input, Stage } from './dispatch.ts';
import {validateBrief,workshopRoute} from './studio-profile.ts';
import { knownMode,stages } from './dispatch.ts';
import type { TeamSource } from 'bobbyfilm/editor-ui/lib/team-cut.ts';

export type Style = {
  cleanup:'keep'|'review'|'tight';
  captions:'classic'|'clean'|'bold';
  zone:'auto'|'top'|'middle'|'bottom';
  motion:boolean;confirmDetails?:boolean;
  english:boolean;
};
export type Direction = Style & {
  details:string[];
  tags:Record<string,string>;
  sound?:TeamSource;
};
export const defaults:Style={cleanup:'review',captions:'clean',zone:'auto',motion:false,english:false};
export const zones={auto:'自动避让',top:'上方',middle:'中部',bottom:'下方'};
export const looks={classic:'原版',clean:'简洁',bold:'醒目'};
export const pace={keep:'保留原话',review:'逐项选择',tight:'优先精简'};
export const preferenceKey='bf.team.style.1';
export function styleOnly(v:Partial<Style>):Style {
  const pick=<K extends string>(list:Record<K,string>,key:K|undefined,fallback:K)=>
    typeof key==='string'&&Object.hasOwn(list,key)?key:fallback;
  return {...(v.confirmDetails===true&&{confirmDetails:true}),cleanup:pick(pace,v.cleanup,defaults.cleanup),captions:pick(looks,v.captions,defaults.captions),
    zone:pick(zones,v.zone,defaults.zone),motion:v.motion===true,english:v.english===true};
}
// Store only explicitly chosen style preferences, never transcript, prompts, product names or paths.
export function preference(storage:Pick<Storage,'getItem'>):Style|null {
  try {
    const state=JSON.parse(storage.getItem(preferenceKey)??'null');
    return state?.version===1 && state.style ? styleOnly(state.style) : null;
  } catch {return null;}
}
export function remember(storage:Pick<Storage,'setItem'|'removeItem'>,value:Style|null) {
  if(!value) storage.removeItem(preferenceKey);
  else storage.setItem(preferenceKey,JSON.stringify({version:1,style:styleOnly(value)}));
}
export const short=(file:string)=>file.split(/[\\/]/).pop()??file;
export const stamp=(seconds:number)=>{
  const n=Math.round(Math.max(0,seconds)*100);
  return String(Math.floor(n/6000)).padStart(2,'0')+':'+String(Math.floor(n/100)%60).padStart(2,'0')+'.'+String(n%100).padStart(2,'0');
};
export const labelStyle=(s:Style)=>[s.english?'英文字幕 · '+looks[s.captions]+' · '+zones[s.zone]:'原声无字幕',s.english?pace[s.cleanup]:'',s.motion?'轻动效':'无动效'].filter(Boolean).join(' / ');

// Intents have explicit, visible interpretations. No keyword can silently grant write permissions.
export function interpret(message:string,base:Style) {
  const text=message.trim().toLowerCase();
  const next=styleOnly(base);
  const hints:string[]=[];
  let mode:Mode|undefined;
  const deny='(?:别|不要|不用|不需要|不要再|不想|无需|不许|禁止|不能|不可|请勿|勿|无需再|不用再|不)';
  const veto=(what:string)=>new RegExp(deny+'(?:再|去|自动|进行|给我|帮我|直接|随便|擅自|做|添加|加上|加|生成|打开|开|启用|使用|用|做成|出|配|执行|任何|英文|多余的|新的|额外的|轻|这段|去掉|删去|切掉|我的|做任何|\\s){0,6}(?:'+what+')','u').test(text);
  if(/(?:不|别|禁止|不要|不能|无需|不许|请勿)(?:再|自动|帮我|直接|做|做任何|进行|去|给我|任何|对工程|对项目|\s){0,6}(?:更改|改动|上轨|写入|修改|动原片|提交|落盘)|(?:仅|只)(?:做)?(?:查看|复查)|只(?:做)?(?:检查|审[核片]|复核|质检|分析|看|读)|仅(?:分析|审核|检查|复核|看|审片)|检查时间线|检查字幕|review only|audit only|read.only|只读|(?:don't|do not|never|no)\s+(?:edit|write|modify|change|append)/.test(text)||veto('修改|改动|写入|(?:动|改)(?:我的|当前|原来(?:的)?)?(?:时间线|工程|项目|原片)|编辑|剪辑|追加')){
    mode='check';hints.push('只检查现有时间线');
  } else if(/方案|先看看|先预览|试剪|试播|对照两版|比较两版|先比较|看两版|先选版|等我|先给我看|再决定|选两版|先给.{0,12}看|再确认|先发我|先让我|待确认|确认后|确认再|先确认|让我选|先看|确认前|preview only|after approval|不要写入|不写入|先别剪|预审|preview|先分析/.test(text)){
    mode='plan';hints.push('写入前确认');
  }
  const preserve=veto('删|剪掉|去掉|精简|精剪|去重|去口头|缩短|裁掉|跳过|移除|删除|剪口|剪短')||
    /保留(?:全部|所有|原话|口头禅|重复|停顿|口播|整段)|一字不删|原话不动|少剪|keep all|(?:do not|don't|never|no)\s+(?:cut|remove|trim|delete|tighten)/.test(text);
  const trim=/删除?|去掉|精剪|简洁口播|剪掉|精简|去重复|去口头禅|remove (?:fillers?|repeats?)|tighten/.test(text);
  if(preserve){next.cleanup='keep';hints.push('保留原话');}
  else if(trim&&/重复|废话|口头|改口|口播|精简|精剪|停顿|fillers?|repeats?|tighten/.test(text)) {
    next.cleanup='tight';next.english=true;hints.push('英文口播精简');
  }
  const noCaptions=veto('字幕|转写|英文字幕')||/关(?:闭)?(?:英文)?字幕|无字幕|(?:do not|don't|never|no)\s+(?:(?:create|add|generate) )?(?:captions|subtitles)|不转写/.test(text);
  const noMotion=veto('动画|动效|转场|淡入|淡出')||/关(?:闭)?(?:掉)?(?:动效|动画|转场)|无动效|(?:do not|don't|never|no)\s+(?:add )?(?:motion|transitions)/.test(text);
  if(noCaptions){
    next.english=false;next.cleanup='keep';hints.push('关闭英文转写与字幕');
  }else if(/字幕|英文转写|captions|subtitles/.test(text)){
    next.english=true;hints.push('英文转写');
    if(/醒目|加粗|大字|大一点|大点|bold/.test(text)) next.captions='bold';
    else if(/简洁|小一点|小点|clean/.test(text))next.captions='clean';
    else if(/经典|原版/.test(text))next.captions='classic';
    if(/自动避让|自动位置/.test(text))next.zone='auto';
    else if(/居中|中间|中部/.test(text))next.zone='middle';
    else if(/移到上|放上|上方|顶部|靠上|字幕上移/.test(text))next.zone='top';
    else if(/移到下|放下|下方|底部|靠下|字幕下移/.test(text))next.zone='bottom';
    hints.push(looks[next.captions]+' · '+zones[next.zone]);
  }
  if(/动效|动画|淡入|转场|motion/.test(text)){
    next.motion=!noMotion;
    hints.push(next.motion?'轻动效':'无动效');
  }
  const noSound=veto('音效|提示音|声音效果')||/无音效|只保留原声|(?:do not|don't|never|no)\s+(?:add )?(?:sfx|sound effects)/.test(text);
  const noDetails=veto('特写|细节镜头|插图|叠加|画中画|补充镜头')||/no b-roll/.test(text);
  if(!noDetails&&/特写|细节镜头|b-roll|broll/.test(text))hints.push('请在素材中指定特写');
  if(!noSound&&/音效|sfx/.test(text))hints.push('请核对项目音效选择');
  if(noSound)hints.push('不加提示音');
  if(noDetails)hints.push('不使用特写');
  return {style:next,mode,hints,preserve,noCaptions,noMotion,noSound,noDetails};
}

export function intentConflict(input:Pick<Input,'mode'|'role'|'text'|'english'|'direction'|'studio'>){
  if(!knownMode(input.mode))return '工作方式无效，请重新选择。';
  if(input.studio){
    try{validateBrief(input.studio,input.mode,input.text);}catch(e){return e instanceof Error?e.message:'工作室设置有误';}
  }
  const write=input.mode==='auto'||input.mode==='plan'||input.mode==='single'&&input.role==='production';
  if(!write)return '';
  const d=input.direction;
  const note=interpret(input.text,d??defaults);
  if(note.mode==='check')return '要求中包含只读检查。请切换到「仅分析审核」。';
  if(note.mode==='plan'&&input.mode!=='plan')return '要求中包含先确认。请切换到「先出方案」。';
  if(note.noCaptions&&input.english)return '要求中已排除字幕，请关闭英文转写。';
  if(note.preserve&&input.english&&d&&d.cleanup!=='keep')return '要求中需要保留原话，请把口播剪口设为「保留原话」。';
  if(note.noMotion&&d?.motion)return '要求中不使用动效，请取消轻动效。';
  if(note.noSound&&d?.sound)return '要求中不使用音效，请取消提示音。';
  if(note.noDetails&&d?.details.length)return '要求中不使用特写，请取消选择特写素材。';
  return '';
}

export function directionStages(input:Pick<Input,'mode'|'role'|'direction'|'english'|'studio'>):Stage[] {
  const flow:Stage[]=[];
  const single=input.mode==='single';
  for(const step of stages(input.mode,input.role)){
    flow.push(step);
    if(step.action!=='scan'||!input.direction)continue;
    if(input.studio&&!single){
      for(const stage of workshopRoute({english:input.english,details:!!input.direction.details.length})){
        if(stage.action==='decide'&&Array.isArray(input.studio.advisors)){
          for(const seat of input.studio.advisors.slice(0,6))if(seat?.role)flow.push({role:seat.role,action:'consult'});
        }
        flow.push(stage);
      }
      continue;
    }
    if(input.english)flow.push({role:single?input.role:'editorial',action:'speech'});
    if(input.direction.details.length)flow.push({role:single?input.role:'research',action:'match'});
    flow.push({role:single?input.role:'control',action:'decide'});
  }
  return flow;
}
export function directionOf(input:Input):Direction {
  const d=input.direction;
  if(!d)return {...defaults,english:input.english,details:[],tags:{},captions:'classic',cleanup:'keep'};
  const paths=new Set(input.sources.map(f=>f.path));
  if(input.english!==d.english||d.details.some(p=>!paths.has(p))||paths.size!==input.sources.length)
    throw Error('素材或转写设置已变化，请重新选择。');
  if(paths.size&&d.details.length>=paths.size)throw Error('请至少保留一条主片，特写素材只进画面轨。');
  if(d.sound?.missing)throw Error('音效已离线，请重新选择。');
  return {...d,...styleOnly(d)};
}
