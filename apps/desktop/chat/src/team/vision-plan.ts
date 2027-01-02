import type {StoryShot} from './story.ts';
import {detailWindow} from './visual-director.ts';

type Flow={pairs:number;local:number;global:number;jitter:number};
type Sample=NonNullable<StoryShot['evidence']>&{flow?:Flow;duplicate?:{path:string;start:number}};
type Rank={path:string;start:number;end:number;score:number;label:string;reason:string;avoid:boolean;
  preferred?:{start:number;end:number;reason:string}};
type Candidate={shot:StoryShot;rank:Rank;codes:string[];sameAs?:string};
const key=(s:{path:string;start:number})=>JSON.stringify([s.path,s.start]);
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const risk=new Map([
  ['black','疑似黑屏'],['dark','曝光偏低'],['bright','曝光过高'],['blur','边缘模糊'],
  ['freeze','连续抽样近乎静止'],['shake','整体运动反复换向'],['sparse','抽样间隔过长'],
  ['motion','帧间变化过大'],
]);

function scoreShot(s:StoryShot,e:Sample|undefined):Rank {
  const {path,start,end}=s;
  const stop=(reason:string):Rank=>({path,start,end,score:0,label:'待核画面',reason,avoid:true});
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end-start<.75)return stop('源片不足 0.75 秒或时间无效');
  if(!e||!Number.isInteger(e.samples)||e.samples<2)return stop('缺少可比较的抽帧');
  if(![e.sharpness,e.texture,e.faceRatio,e.motion,e.brightness].every(Number.isFinite))return stop('画面指标不完整');
  const preferred=detailWindow(s);
  if(preferred===null)return stop('未找到足够连续、可用的画面区间');
  const issue=e.issues.find(i=>i.at>=(preferred?.start??start) && i.at<(preferred?.end??end) && risk.has(i.code));
  if(issue)return stop(risk.get(issue.code)!+'，请回放原片');
  if(!preferred&&(e.brightness<26||e.brightness>242||s.role==='other'))return stop('画面曝光异常');
  if(!preferred&&e.sharpness<18 && e.texture<.05)return stop('细节不足，无法判断清晰度');
  const flow=e.flow;
  const measured=flow&&Number.isInteger(flow.pairs)&&flow.pairs>=2&&
    [flow.local,flow.global,flow.jitter].every(n=>Number.isFinite(n)&&n>=0&&n<=1)?flow:undefined;
  if(measured && measured.pairs>=3 && measured.jitter>=.4)return stop('画面多次整体反向移动');
  // Saturate detail scores: a noisy or highly patterned surface should not
  // dominate a clean, legible close-up that shows local motion.
  const crisp=clamp(Math.log2(1+Math.max(e.sharpness,0)/18)/5);
  const texture=clamp(e.texture/.14);
  const change=measured?.local??0, camera=measured?.global??0;
  const label=change>=.3?'局部变化':camera>=.5?'整体移动':measured?'变化较少':'画面候选';
  const exposure=clamp(Math.min(e.brightness-26,242-e.brightness)/42);
  const value=24+22*crisp+9*texture+10*exposure+6*clamp((end-start)/2.6)+
    22*clamp(change/.6)-12*camera-15*(measured?.jitter??0)-9*clamp(e.motion/42);
  const motion=measured?'局部变化 '+Math.round(change*100)+'%，整体移动 '+Math.round(camera*100)+'%':'运动样本有限';
  const reason=e.samples+' 帧抽样，'+motion+'，'+(crisp>.6?'边缘较清晰':'请核对细节');
  return {path,start,end,score:Math.round(100*clamp(value/100)),label,reason,avoid:false,...(preferred&&{preferred})};
}

// Preserve every source range. Only rank cutaways. The product, spoken topic
// and negation checks remain mandatory in matchDetails regardless of score.
export function rankDetails(shots:StoryShot[],details:string[],tags:Record<string,string>):{shots:StoryShot[];ranked:Rank[]} {
  const paths=new Set(details);
  const main:StoryShot[]=[],options:Candidate[]=[];
  for(const s of shots){
    if(!paths.has(s.path)){main.push(s);continue;}
    const e=s.evidence as Sample|undefined;
    const raw=Object.hasOwn(tags,s.path)&&typeof tags[s.path]==='string'?tags[s.path]:'';
    const codes=raw.normalize('NFKC').toLowerCase().match(/#[\p{L}\d_-]+/gu)??[];
    const rank=scoreShot(s,e);
    options.push({shot:s,rank,codes,sameAs:e?.duplicate?key(e.duplicate):undefined});
  }
  const groups=new Map<string,Candidate[]>();
  for(const candidate of options){
    const group=candidate.sameAs??key(candidate.shot);
    const list=groups.get(group)??[];
    list.push(candidate);
    groups.set(group,list);
  }
  const bestFirst=(a:Candidate,b:Candidate)=>Number(a.rank.avoid)-Number(b.rank.avoid)||b.rank.score-a.rank.score;
  for(const group of groups.values()){
    if(group.length<2)continue;
    const conflict=new Set(group.flatMap(c=>c.codes)).size>1;
    // Prefer the marked shot in a tie. Do not treat a near duplicate as an
    // additional viewing angle or silently choose between conflicting IDs.
    group.sort((a,b)=>bestFirst(a,b)||b.codes.length-a.codes.length);
    for(const c of group.slice(conflict?0:1)){
      c.rank.avoid=true;
      delete c.rank.preferred;
      c.rank.label=conflict?'编号冲突':'近重复';
      c.rank.reason=conflict?'抽样画面相似但实物编号冲突，请核对标签':'开头、中段和结尾抽样相似，不重复使用';
    }
  }
  options.sort(bestFirst);
  return {shots:[...main,...options.map(({shot,rank})=>({...shot,selectionScore:rank.avoid?-100:rank.score}))],
    ranked:options.map(o=>o.rank)};
}
