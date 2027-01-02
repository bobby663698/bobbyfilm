import React from 'react';
import {Check,CornerUpRight,UsersRound,Mic,ScanEye} from 'lucide-react';
import {teamCut} from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import {short,stamp} from './direction';
import {intentions,type Intent} from './studio-profile';
import type {RecordItem} from './dispatch';
import type {Review} from './proposal';
import {type TeamRole} from './registry';
import {readAdvice,ticket,specialties,suggestedCheck,type Advisor,type Advice,type Operation} from './consult';
import {choices,compareEdits,type Observation} from './edit-learning';
import './director-panel.css';

export function TeamSeats({roles,seats,set,manage,agent}:{roles:TeamRole[];seats:Advisor[];set:(v:Advisor[])=>void;manage:()=>void;agent:string}){
  const eligible=roles.filter(r=>r.id.startsWith('custom-')&&r.enabled&&r.permissions.read&&(!r.agent||r.agent===agent));
  const missing=seats.filter(s=>!eligible.some(r=>r.id===s.role));
  return <details className="ws-info" data-seats="">
    <summary>自建顾问 · 已选 {seats.length} 位</summary>
    <small>按你选的专项检查试剪稿。使用已启用的本机角色，核对绑定技能，只提供建议。</small>
    {eligible.map(r=>{
      const seat=seats.find(s=>s.role===r.id);
      return <div className="dr-seat" key={r.id}>
        <label title={r.duty}><input type="checkbox" checked={!!seat} disabled={!seat&&seats.length>=6}
          onChange={()=>set(seat?seats.filter(s=>s!==seat):[...seats,{role:r.id,focus:suggestedCheck(r)}])}/>{r.name}</label>
        {seat?<select aria-label={r.name+' 专项'} value={seat.focus}
          onChange={e=>set(seats.map(s=>s===seat?{...s,focus:e.target.value as Advisor['focus']}:s))}>
          {Object.entries(specialties).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>:<small>{specialties[suggestedCheck(r)]}</small>}
      </div>;
    })}
    {!eligible.length&&<p>当前执行程序没有可用的自建角色。可在「我的智能体」新建或导入，再启用读取权限。</p>}
    {!!missing.length&&<button onClick={()=>set(seats.filter(s=>!missing.includes(s)))}>移除 {missing.length} 位已不可用的顾问</button>}
    <button onClick={manage}><UsersRound size={13}/>管理角色</button>
  </details>;
}

export function LearnEdits({job,pick}:{job:RecordItem;pick:(s:Intent)=>void}){
  const [observed,set]=React.useState<Observation[]>([]);
  const [busy,working]=React.useState(false);
  const [error,warn]=React.useState('');
  const [revision,compared]=React.useState('');
  if(!job.learning)return null;
  const compare=async()=>{
    working(true);warn('');set([]);
    try{
      const cut=teamCut(job.project);
      const start=cut.state();
      const res=await fetch('/api/plugins/film/projects/'+encodeURIComponent(job.project)+'/team-check',{cache:'no-store'});
      if(!res.ok)throw Error('请先打开对应项目。');
      const disk=await res.json();
      if(disk.rev!==start.rev||disk.rev!==cut.state().rev)throw Error('时间线尚未保存或正在变化。请稍后再比。');
      if(job.input.sources.some(s=>!start.sources.some(x=>!x.missing&&x.path===s.path&&x.size===s.size&&x.mtimeMs===s.mtimeMs)))
        throw Error('原素材已变化，不能推断上次剪辑取舍。');
      compared(disk.rev);set(compareEdits(job,disk));
    }catch(e){warn(e instanceof Error?e.message:'无法对照当前版本。');}
    finally{working(false);}
  };
  const t=job.learning;
  return <div className="dr-learn">
    <small>{t.paragraphs} 段口播 · {t.listen} 段待核听 · {t.portraits} 次人像抽样 · {t.advisors} 位自建顾问</small>
    <button data-compare-edits="" disabled={busy} onClick={()=>void compare()}>{busy?'正在读取时间线…':'对照我的修改'}</button>
    {error&&<p role="alert">{error}</p>}
    {[...choices(t),...observed].map((o,i)=><p key={i}>{o.message}
      {o.intent&&<button onClick={()=>{
        try{
          if(observed.includes(o)&&revision!==teamCut(job.project).state().rev)throw Error('时间线有变化，请重新对照。');
          pick(o.intent!);
        }catch{warn('请重新对照当前时间线。');}
      }}>选用「{intentions[o.intent]}」</button>}</p>)}
    <small>选择只会预填下方偏好，点「记下」才保存。移动、拆分与删除都可能影响比对。</small>
  </div>;
}

export type ConsultBridge={
  roles:TeamRole[];agent:string;model:string;modelId:string;busy:boolean;
  previous?:string;
  requestId:(draft:string,role:string)=>string;
  request:(r:TeamRole,draft:string)=>Promise<void>;
  response:(draft:string)=>string;
  apply:(o:Operation,draft:string,reply?:{role:string;request:string})=>void;
};
function AskRole({plan,bridge}:{plan:Review;bridge:ConsultBridge}){
  const [id,select]=React.useState(bridge.previous??'review');
  const [pending,set]=React.useState(false);
  const [advice,receive]=React.useState<(Advice&{request:string})|null>(null);
  const [message,notice]=React.useState('');
  const [raw,text]=React.useState('');
  const t=ticket(plan,plan.workshop!.draft!);
  const eligible=bridge.roles.filter(r=>r.enabled&&r.permissions.read&&(!r.agent||r.agent===bridge.agent));
  const role=eligible.find(r=>r.id===id);
  const mismatch=role?.model&&role.model!==bridge.modelId;
  const send=async()=>{
    if(!role||pending||mismatch)return;
    set(true);notice('');
    try{await bridge.request(role,t.key);}
    catch(e){notice(e instanceof Error?e.message:'未生成草稿。');}
    finally{set(false);}
  };
  const read=(pasted:boolean)=>{
    receive(null);notice('');
    try{
      const request=bridge.requestId(t.key,id);
      const result=readAdvice(pasted?raw:bridge.response(request),{...t,key:request});
      receive(result?{...result,request}:null);
      if(!result)notice('本次回复建议保留当前方案。');
    }catch(e){notice(e instanceof Error?e.message:'无法读取建议。');}
  };
  return <details className="ws-info" data-ask="">
    <summary>请对话智能体审稿</summary>
    <div className="dr-seat">
      <select aria-label="审稿角色" value={id} onChange={e=>{select(e.target.value);notice('');receive(null);}}>
        {!eligible.some(r=>r.id===id)&&<option value={id}>选择角色</option>}
        {eligible.map(r=><option value={r.id} key={r.id}>{r.name}</option>)}
      </select>
      <button data-ask-draft="" disabled={pending||!role||!!mismatch||bridge.busy} onClick={()=>void send()}><CornerUpRight size={13}/>填入对话草稿</button>
    </div>
    <small>{mismatch?'请在对话切换到绑定模型 '+role?.model+'。':bridge.agent+' · '+(bridge.model||'默认模型')}</small>
    <small>仅准备草稿。摘要不附原片、路径或转写正文。手动发送沿用对话权限、上下文和计费设置。仅采用角色专项，不附角色原文或技能。</small>
    <button data-ask-read="" disabled={bridge.busy} onClick={()=>read(false)}>读取本次审稿的最新回复</button>
    <details><summary>也可手动粘贴建议</summary>
      <textarea rows={2} maxLength={1024} aria-label="审稿回复" value={raw} onChange={e=>{text(e.target.value);receive(null);}}/>
      <button disabled={!raw||bridge.busy} onClick={()=>read(true)}>检查建议</button>
    </details>
    {message&&<p role="status">{message}</p>}
    {advice&&<div className="dr-opinion"><p>{advice.why}</p>
      <button data-adopt="" disabled={bridge.busy} onClick={()=>{
        try{bridge.apply(advice.option,t.key,{role:id,request:advice.request});}catch(e){notice(e instanceof Error?e.message:'无法修改。');}
      }}>试用建议 · {advice.option.title}</button></div>}
    <small>仅调整当前试剪稿。修改后需重新征询，确认追加由你操作。</small>
  </details>;
}
export function DirectorPanel({plan,open,bridge}:{plan:Review;open:(t:number)=>void;bridge:ConsultBridge}){
  const [all,showAll]=React.useState(false);
  const [limit,more]=React.useState(35);
  const [next,step]=React.useState(0);
  const [problem,warn]=React.useState('');
  const w=plan.workshop!;
  const speech=w.speech,visual=w.visual;
  const listen=speech.paragraphs.filter(s=>s.review);
  const watch=visual.events.filter(e=>e.kind==='quality'||e.kind==='gap'||e.kind==='obstruction');
  const queue=[
    ...listen.map(s=>({at:s.at,title:s.title,priority:s.flags.some(v=>['conflict','correction','price','negation'].includes(v))?0:2})),
    ...watch.map(e=>({at:e.at,title:e.label,priority:e.kind==='quality'||(e.kind==='obstruction'&&/人脸|人像/.test(e.reason))?1:3}))
  ].sort((a,b)=>a.priority-b.priority||a.at-b.at);
  const point=queue[next%queue.length];
  const active=speech.paragraphs.filter(s=>all||!listen.length||s.review);
  return <section className="dr-board" data-director="">
    <div className="dr-title"><strong>导演复查</strong><small>{w.selected} 版 · 点时间试播</small></div>
    {point&&<div className="dr-first">
      <button data-next-review="" onClick={()=>{open(Math.max(0,point.at-.3));step(next+1);}}>
        <span>{next?'下一处':'优先复看'}</span><time>{stamp(point.at)}</time>{point.title}
      </button>
    </div>}
    {speech.words>0&&<details className="ws-info" data-speech="">
      <summary><Mic size={13}/> 口播 · {listen.length} 段待核听</summary>
      <div className="td-line"><small>{speech.words} 个转写词 · {speech.paragraphs.length} 段</small>
        {listen.length>0&&<button onClick={()=>showAll(!all)}>{all?'只看疑点':'看全部段落'}</button>}</div>
      <div className="dr-scroll">{active.slice(0,limit).map(s=><article key={s.id}>
        <button className="dr-jump" onClick={()=>open(Math.max(0,s.at-.3))}><time>{stamp(s.at)}</time>{s.title}</button>
        <p lang="en">{s.text}</p>
        <small>{s.reason} {s.suggestion}</small>
        {s.relatedAt!=null&&<button onClick={()=>open(Math.max(0,s.relatedAt!-.3))}>对照 {stamp(s.relatedAt)} 的说法</button>}
      </article>)}{active.length>limit&&<button onClick={()=>more(limit+35)}>继续查看 · 剩余 {active.length-limit} 段</button>}</div>
    </details>}
    {speech.warnings.map((s,i)=><small key={i}>{s}</small>)}
    <details className="ws-info" data-visual="">
      <summary><ScanEye size={14}/> 画面 · {watch.length} 个区间待复看</summary>
      <small>当前剪辑抽样 {visual.sampled} 帧 · 人像分割 {visual.portraitSamples} 帧 · {visual.faceChecked?'已抽查人脸':'人脸抽样有缺口'}</small>
      <small>按画面变化推测，不能确认人物身份、具体动作或包款。{visual.omitted?'另有 '+visual.omitted+' 条未展开。':''}</small>
      <div className="dr-scroll">{visual.events.map((e,i)=><article key={i}>
        <button className="dr-jump" onClick={()=>open(Math.max(0,e.at-.25))}><time>{stamp(e.at)}</time>{e.label}</button>
        <small>{e.layer==='detail'?'特写':'主片'} · {short(e.path)} · 源片 {stamp(e.start)} – {stamp(e.end)}</small>
        <p>{e.reason}</p>
      </article>)}</div>
    </details>
    {w.opinions.map(o=><details key={o.role} data-advisor="" className="ws-info">
      <summary>{o.name} · {specialties[o.focus]}</summary>
      <p>{o.note}</p>
      {o.at!=null&&<button onClick={()=>open(o.at!)}>查看 {stamp(o.at)}</button>}
      {o.proposals.map((p,i)=><button key={i} disabled={bridge.busy} onClick={()=>{
        try{bridge.apply(p,w.draft!);}catch(e){warn(e instanceof Error?e.message:'无法应用');}
      }}><Check size={12}/>{p.title}</button>)}
    </details>)}
    {problem&&<small role="alert">{problem}</small>}
    {w.draft&&<AskRole key={w.draft} plan={plan} bridge={bridge}/>}
  </section>;
}
