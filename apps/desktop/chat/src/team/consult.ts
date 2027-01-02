import type {TeamRole} from './registry.ts';
import type {Review} from './proposal.ts';

export const specialties={speech:'口播保真',product:'同件特写',picture:'画面复查',captions:'字幕复查',overall:'综合复核'};
export type Advisor={role:string;focus:keyof typeof specialties};

export function validAdvisors(list:unknown):list is Advisor[]{
  return Array.isArray(list)&&list.length<=6&&list.every(v=>v&&typeof v==='object'&&Object.keys(v).length===2&&
    typeof v.role==='string'&&/^custom-[0-9a-f-]{36}$/i.test(v.role)&&typeof v.focus==='string'&&Object.hasOwn(specialties,v.focus))
    &&new Set(list.map(v=>v.role)).size===list.length;
}

// Only suggest a check. The user assigns it explicitly. Neither role duties nor skill files are commands.
export function suggestedCheck(role:TeamRole):Advisor['focus']{
  const duties=[role.name,role.duty,...role.skills].join(' ');
  if(/字幕|caption|subtitl/i.test(duties))return 'captions';
  if(/口播|原话|核听|talking-head|speech|配音|人声/i.test(duties))return 'speech';
  if(/商品|同件|产品|包款|特写|product|sku/i.test(duties))return 'product';
  if(/构图|画面|人像|framing|portrait|visual/i.test(duties))return 'picture';
  return 'overall';
}

export type Operation={kind:'cut'|'match'|'edition';id:string;title:string;at?:number};
export type Opinion={role:string;name:string;focus:Advisor['focus'];note:string;proposals:Operation[];at?:number};
export function consult(plan:Review,seat:Advisor,role:TeamRole):Opinion{
  if(role.id!==seat.role||!role.enabled||!role.permissions.read)throw Error('顾问未就绪，请重新勾选。');
  const w=plan.workshop;
  if(!w)throw Error('请先完成工作室初稿。');
  const base={role:role.id,name:role.name,focus:seat.focus};
  const current=w[w.selected];
  const alternative:Operation[]=w.selected===w.recommended?[]:
    [{kind:'edition',id:w.recommended,title:'对照推荐版 '+w.recommended}];
  const restore:Operation[]=plan.cuts.filter(c=>plan.selected.includes(c.id)).map(c=>({
    kind:'cut',id:c.id,title:'恢复原话 · 源片 '+c.start.toFixed(2)+' 秒起'+(c.safe?'':' · 需核听')
  }));
  const omit:Operation[]=current.overlays.map(m=>({kind:'match',id:m.id,at:m.at,title:'撤下此处「'+m.label+'」特写'}));
  const flags=w.visual.events.filter(e=>e.kind==='quality'||e.kind==='gap'||e.kind==='obstruction');
  const spoken=w.speech.paragraphs.filter(s=>s.review);
  if(seat.focus==='speech'){
    return {...base,note:spoken.length+' 段建议核听，'+restore.length+' 处拟删。恢复后重新计算特写和字幕。',at:spoken[0]?.at,proposals:restore};
  }
  if(seat.focus==='product'){
    // Match on a single explicit identifier, not an inferred model name.
    const inspect=omit.filter((_,i)=>!w.numbered.includes(current.overlays[i]!.id));
    return {...base,note:omit.length+' 处特写中，'+inspect.length+' 处缺少明确的同件编号配对。编号由素材标注提供。',at:(inspect[0]??omit[0])?.at,proposals:inspect};
  }
  if(seat.focus==='picture'){
    const risky=omit.filter((_,i)=>{
      const m=current.overlays[i]!;
      return flags.some(e=>e.layer==='detail'&&e.path===m.path&&e.at<m.at+m.end-m.start&&e.until>m.at);
    });
    return {...base,note:flags.length+' 个抽样风险区间，其中涉及 '+risky.length+' 个特写。',at:flags[0]?.at,proposals:risky};
  }
  if(seat.focus==='captions'){
    const layout=plan.issues.filter(i=>['layout','face-caption','caption-risk'].includes(i.code));
    return {...base,note:current.cues?current.cues+' 组字幕，'+layout.length+' 个排版提示。请对照字幕与手势。':'当前方案没有英文字幕。',
      at:layout[0]?.timeline,proposals:current.cues&&w.B.repair&&w.selected==='A'&&w.recommended==='B'?alternative:[]};
  }
  return {...base,note:'建议 '+w.recommended+' 版。'+spoken.length+' 段口播待核，'+flags.length+' 个画面区间需复看。',
    proposals:alternative,at:spoken[0]?.at??flags[0]?.at};
}

export type Ticket={key:string;options:Operation[];summary:string};
export type Advice={option:Operation;why:string};
export function ticket(plan:Review,key:string):Ticket{
  const w=plan.workshop;
  if(!w||!/^[a-f\d-]{36}$/i.test(key))throw Error('当前没有有效试剪版本。');
  const options:Operation[]=[
    {kind:'edition' as const,id:w.selected==='A'?'B':'A',title:'切换到 '+(w.selected==='A'?'B 修订稿':'A 初稿')},
    ...plan.cuts.filter(c=>plan.selected.includes(c.id)).map(c=>({kind:'cut' as const,id:c.id,title:'恢复原话 · 源片 '+c.start.toFixed(2)+' 秒起'})),
    ...w[w.selected].overlays.map(m=>({kind:'match' as const,id:m.id,title:'撤下 '+m.at.toFixed(2)+' 秒的「'+m.label+'」特写',at:m.at})),
  ].slice(0,32);
  // Only descriptive, anonymous evidence crosses the draft boundary. Paths, prompts and ASR are excluded.
  const summary='当前 '+w.selected+' 版，初稿 '+w.A.flags+' 项提示 / '+w.A.cues+' 组字幕，修订稿 '+w.B.flags+' 项提示 / '+w.B.cues+
    ' 组字幕。'+w.speech.paragraphs.filter(p=>p.review).length+' 段建议核听。'+
    '含价格、否定或改口的段落 '+w.speech.paragraphs.filter(p=>p.flags.some(f=>['price','negation','correction'].includes(f))).length+
    ' 段。画面风险时长合计 '+(w.A.visualRisk??0)+' / '+(w.B.visualRisk??0)+' 秒，重叠分别计。当前 '+w[w.selected].overlays.length+
    ' 个特写中有 '+w.numbered.length+' 个与主片编号一致。抽样不能证明连续观感。';
  return {key,options,summary};
}

export function ask(t:Ticket){
  return [
    '请只审阅以下试剪摘要，不读写文件、不执行工具、不联网。仅可推荐列表内的一项，或放弃建议。',
    t.summary,...t.options.map((o,i)=>String(i+1)+'. '+o.title),
    '请仅返回一行 JSON，pick 为建议编号，无建议填 0。why 写 120 字以内的一句话，说明依据及待核条件。',
    JSON.stringify({draft:t.key,pick:0,why:'说明理由'}),
  ].join('\n');
}
export function readAdvice(raw:string,t:Ticket):Advice|null{
  if(!raw||raw.length>1024)throw Error('未读到对应审稿回复，或内容过长。');
  let v;
  try{v=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1'));}catch{throw Error('请使用草稿中约定的 JSON 格式。');}
  if(!v||v.draft!==t.key)throw Error('回复不属于当前试剪版本，请重新征询。');
  if(Object.keys(v).length!==3||!Number.isInteger(v.pick)||v.pick<0||v.pick>t.options.length||
      typeof v.why!=='string'||!v.why.trim()||v.why.length>120||/[\x00-\x1F\u202a-\u202e\u2066-\u2069]/.test(v.why))
    throw Error('只能选择当前已有操作，并提供 120 字以内的理由。');
  return v.pick?{option:t.options[v.pick-1]!,why:v.why.trim()}:null;
}
