import React from 'react';
import { UsersRound, Play, Archive, ArrowRight, ChevronDown, Pause, Square, Download, History, Crosshair, CircleCheck, CircleDot, AlertCircle, Circle, RotateCcw } from 'lucide-react';
import { app, type Project } from '../app-bridge';
import type { ProjectVersion } from '../components/project-version';
import { teamCut, type TeamSource } from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import { getRoles, subscribeRoles, loadRoleSkills, skillTitle, type TeamRole } from './registry';
import { AgentManager } from './AgentManager';
import { actions, modes, terminal, recovered, validRecords, type Mode, type RecordItem } from './dispatch';
import { runTeam, type Control } from './run';
import './team.css';
import {TeamSeats,type ConsultBridge} from './DirectorPanel';
import {ticket,ask,specialties,suggestedCheck} from './consult';
import {Settings,EditionReceipt,TeamProgress,Compare,loadReferences} from './WorkshopView';
import {studioIntent,storeReference,useReference,formats,type Brief,type Lesson} from './studio-profile';
import { StyleControls, Feedback, Findings, PlanReview, readPreference } from './Studio';
import { defaults, directionStages, interpret, intentConflict, styleOnly, type Direction, type Style } from './direction';

const states={working:'执行中',paused:'暂停中',approval:'待确认',stopped:'已停止',error:'需要处理',done:'流程完成',interrupted:'已中断'};
const clock=(iso:string)=>new Date(iso).toLocaleTimeString('zh-CN',{hour12:false});
const errorText=(e:unknown)=>e instanceof Error?e.message:'未能执行，请检查当前工程。';
type View='talk'|'run'|'result';
export type DeskHandle={open:(role?:string,text?:string)=>boolean;manage:()=>void};
type Props={project:Project;session:string;agent:string;model:string;busy:boolean;turns:ProjectVersion[];
  modelId?:string;reviewReply?:(draft:string)=>string;reviewDraft?:(words:string)=>void;
  delegate:(r:TeamRole,text:string)=>void; hide:boolean; onPanel:(open:boolean)=>void};
const keyOf=(folder:string)=>'bf.team.records.1:'+encodeURIComponent(folder);
// An accepted write may finish after its project tab has unmounted. Keep its lock and
// latest state until the server answers, including when the same tab is reopened.
const running = new Map<string,{job?:RecordItem;control?:Control}>();
function records(folder:string) {
  let rows:RecordItem[]=[];
  try {rows=recovered(validRecords(JSON.parse(localStorage.getItem(keyOf(folder))??'[]')));}
  catch { /* a damaged local log must not stop the editor */ }
  const active = running.get(folder)?.job;
  return active ? [active,...rows.filter(row=>row.id!==active.id)].slice(0,40) : rows;
}
function exportRecord(job:RecordItem) {
  const data={...job,review:undefined,scope:'本机任务记录 · 非用户认可或发布证明'};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='BobbyFilm-'+job.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
const short=(name:string)=>name.split('/').pop()??name;
function Evidence({job,jump,history,set}:{job:RecordItem;jump:(at:number)=>void;history:()=>void;set:(s:Style)=>void}) {
  let cursor=job.at??0;
  const finished=job.steps.filter(s=>s.finished&&!s.error).length;
  return <section className="td-record" data-team-status={job.status}>
    <div className="td-line"><strong>{job.input.text||modes[job.input.mode]}</strong><span className="td-tag">{states[job.status]}</span></div>
    <div className="td-line td-muted"><span>{modes[job.input.mode]} · 本机工具</span><span>{finished} / {job.total} 步</span></div>
    <progress value={finished} max={job.total}/>
    {job.steps.map((s,i)=><details key={i} className="td-step">
      <summary>{s.error?<AlertCircle size={15}/>:s.finished?<CircleCheck size={15}/>:<CircleDot size={15}/>}
        <span>{s.name}<small>{actions[s.action]}</small></span><ChevronDown size={14}/></summary>
      <div>{clock(s.started)} {s.finished?'– '+clock(s.finished):''}
        <p>{s.detail}</p><p>{s.error}</p>
        {s.skills.length>0&&<p>已读取技能 · {s.skills.map(skillTitle).join('、')}</p>}
      </div>
    </details>)}
    {!terminal(job.status)&&directionStages(job.input).slice(job.steps.length).map(s=>
      <div key={s.role+'-'+s.action} className="td-wait"><Circle size={14}/>{actions[s.action]}</div>)}
    {terminal(job.status)&&<Findings job={job} jump={jump}/>}
    {terminal(job.status)&&<Feedback job={job} set={set}/>}
    {job.reason&&<p className="td-warning">{job.reason}</p>}
    {job.warnings.map((s,i)=><p key={i} className="td-warning">{s}</p>)}
    {!!job.shots?.length&&<details open={job.status==='approval'&&!job.review} className="td-fold">
      <summary>分镜清单 · {job.shots.length} 段</summary>
      {job.shots.map((s,i)=>{
        const at=cursor; cursor+=s.end-s.start;
        return <button key={i} className="td-shot" disabled={!job.written} onClick={()=>jump(at)} title={s.path}>
          <span>{i+1} · {short(s.path)}</span><span>{s.start.toFixed(2)} – {s.end.toFixed(2)} s</span>
        </button>;
      })}
    </details>}
    {(job.after||job.checkpoint)&&<details className="td-fold"><summary>工程版本与检查范围</summary>
      <p>操作前 · {job.before?.slice(0,12)}<br/>操作后 · {job.after?.slice(0,12)??'未记录'}</p>
      {job.checkpoint&&<p>回退点 · {job.checkpoint.slice(0,12)}</p>}
      {job.version&&<p>保存版本 · {job.version.slice(0,12)}</p>}
      {job.captions&&<p>{job.captions}</p>}<p>未代替真人审片、用户确认或发布。</p>
    </details>}
    {terminal(job.status)&&<div className="td-actions">
      <button onClick={()=>exportRecord(job)}><Download size={14}/>导出回执</button>
      <button onClick={history}><History size={14}/>版本与恢复</button>
    </div>}
  </section>;
}

export const TeamDesk=React.forwardRef<DeskHandle,Props>(function TeamDesk(props,ref){
  const {project,agent,model,modelId='',busy,turns,hide}=props;
  const roles=React.useSyncExternalStore(subscribeRoles,getRoles);
  const [view,setView]=React.useState<View>('talk');
  const [manager,setManager]=React.useState(false);
  const [role,setRole]=React.useState('control');
  const [mode,setMode]=React.useState<Mode>('plan');
  const [text,setText]=React.useState('');
  const [style,setStyle]=React.useState<Style>(()=>readPreference()??defaults);
  const [details,setDetails]=React.useState<string[]>([]);
  const [tags,setTags]=React.useState<Record<string,string>>({});
  const [sounds,setSounds]=React.useState<TeamSource[]>([]);
  const [sound,setSound]=React.useState('');
  const [ready,setReady]=React.useState<boolean|null>(null);
  const [scanId,bumpScan]=React.useReducer((n:number)=>n+1,0);
  React.useEffect(()=>{
    if(view!=='run')return;
    const controller=new AbortController();
    void fetch('/api/plugins/canvas/projects/'+encodeURIComponent(project.id)+'/local-analysis',{
      signal:controller.signal,cache:'no-store'
    }).then(async r=>r.ok?(await r.json()).english===true:null).then(v=>{
      if(!controller.signal.aborted)setReady(v);
    }).catch(()=>{if(!controller.signal.aborted)setReady(null);});
    return ()=>controller.abort();
  },[view,project.id,scanId]);
  const [interpreted,setInterpreted]=React.useState('');
  const [workshop,setWorkshop]=React.useState<Brief>();
  const [library,setLibrary]=React.useState(()=>loadReferences(project.path));
  const studio=mode==='plan'||mode==='auto'?workshop:undefined;
  const beforeReference=React.useRef<Style|null>(null);
  const adjust=(v:Style)=>{beforeReference.current=null;setInterpreted('');setStyle(v);setWorkshop(w=>w?{...w,reference:undefined}:w);};
  const useSaved=(r:Lesson)=>{
    beforeReference.current??=style;
    setStyle(useReference(beforeReference.current,r));setWorkshop(w=>({...w,format:r.format,arrange:w?.arrange??false,reference:r.version}));
    setInterpreted('已采用本项目参考 · '+r.version.slice(0,8));
  };
  const clearSaved=()=>{
    try{setLibrary(storeReference(localStorage,project.path,null));setWorkshop(w=>w?{...w,reference:undefined}:w);setInterpreted('已清除参考记录。当前选项保留。');}
    catch{setError('本机存储不可用，未清除。');}
  };
  const english=style.english;
  const [follow,setFollow]=React.useState(false);
  const [error,setError]=React.useState('');
  const [media,setMedia]=React.useState<TeamSource[]>([]);
  const [selected,setSelected]=React.useState<string[]>([]);
  const [log,setLog]=React.useState(()=>records(project.path));
  const logs=React.useRef(log);
  const mounted=React.useRef(true);
  const handoffKey=JSON.stringify([props.session,role,agent,model,modelId,busy,text,mode,view,manager]);
  const currentKey=React.useRef(handoffKey);currentKey.current=handoffKey;
  const flags=React.useRef({follow,busy});flags.current={follow,busy};
  const chosen=roles.find(r=>r.id===role);
  const current=log[0];
  const active=current&&!terminal(current.status);
  const writes=mode==='auto'||mode==='plan'||(mode==='single'&&role==='production');
  const needsMedia=mode!=='check'&&(mode!=='single'||['production','control','editorial','research'].includes(role));
  const canAnalyze=writes||mode==='single'&&role==='editorial';
  const wants=canAnalyze&&english;
  const direction:Direction={...style,english:wants,
    details:canAnalyze?details.filter(p=>selected.includes(p)):[],
    tags:Object.fromEntries(Object.entries(tags).filter(([p,t])=>selected.includes(p)&&t.trim())),
    sound:writes?sounds.find(s=>s.path===sound):undefined};
  const recipe=interpret(text,style);
  const command=studioIntent(text);
  const conflict=intentConflict({mode,role,text,english:wants,direction,studio});
  const recognized=!!(recipe.hints.length||command.activate||command.noStudio||command.noReference||command.usePrevious||command.format||command.preserve);
  const flow=directionStages({mode,role,direction,english:wants,studio});
  const applyIntent=(words:string,manager=false)=>{
    const request=studioIntent(words);
    const format=request.format??workshop?.format??'talk';
    const reference=request.usePrevious?library.find(r=>r.format===format):undefined;
    const remove=request.noReference||request.noStudio||request.format&&workshop?.format!==format;
    const base=remove&&workshop?.reference?(beforeReference.current??defaults):style;
    if(remove)beforeReference.current=null;
    if(reference)beforeReference.current??=base;
    const found=interpret(words,reference?useReference(beforeReference.current??base,reference):base);
    if(request.noReference)found.hints.push('本次不采用历史参考');
    if(request.usePrevious&&!reference)found.hints.push('本项目没有此类型的参考');
    if(request.noStudio){setWorkshop(undefined);found.hints.push('关闭工作室');}
    else if((request.activate||workshop||reference)&&(manager||mode==='auto'||mode==='plan')&&found.mode!=='check'){
      setWorkshop({format,advisors:workshop?.advisors,arrange:!request.preserve&&(request.arrange||!!workshop?.arrange),reference:reference?.version??(remove?undefined:workshop?.reference)});
      if(manager&&!found.mode)setMode('plan');
      found.hints.push('工作室 · '+formats[format]);
      if(reference)found.hints.push('参考 '+reference.version.slice(0,8));
    }
    setStyle(found.style);
    if(found.mode && (manager||writes||found.mode==='check') && (manager||mode!=='check'))setMode(found.mode);

    if(found.noSound)setSound('');
    if(found.noDetails){setSelected(old=>old.filter(p=>!details.includes(p)));setDetails([]);}
    setInterpreted(found.hints.length?'已设置 · '+found.hints.join(' / '):'未找到可直接执行的要求。可手动选项或带到对话。');
  };
  const change=(v:View)=>{setView(v);props.onPanel(v!=='talk');setError('');};
  const refresh=()=>{
    bumpScan();
    try {
      const state=teamCut(project.id).state();
      const all=state.sources;setMedia(all);
      setSounds(state.sounds??[]);
      if(sound&&!state.sounds?.some(s=>s.path===sound&&!s.missing))setSound('');
      setSelected(old=>old.length?old.filter(p=>all.some(f=>f.path===p&&!f.missing)):all.length===1&&!all[0]!.missing?[all[0]!.path]:[]);
      setError('');
    }catch(e){setMedia([]);setSounds([]);setSelected([]);setError(errorText(e));}
  };
  const show=(id?:string,message?:string)=>{
    app.setChatOpen(true);app.setAssetsOpen(false);
    if (id && message!==undefined && text.trim() && message!==text && current?.input.text!==text.trim() && !active) {
      change('run');setError('执行面板已有备注。请先处理这份备注，再回到对话指派。');return false;
    }
    if(id&&!active&&!running.has(project.path)){
      setRole(id);setMode(id==='control'?'plan':id==='review'?'check':'single');
      if(message!==undefined){
        setText(message);setInterpreted('');
        if(id==='control'||id==='production')applyIntent(message,true);
      }
    }
    change('run');if(!active)refresh();
    return !active&&!running.has(project.path);
  };
  React.useImperativeHandle(ref,()=>({open:show,manage:()=>setManager(true)}));
  React.useEffect(()=>{
    mounted.current=true;
    const open=(e:Event)=>{
      if((e as CustomEvent).detail!==project.id)return;
      app.setChatOpen(true);app.setAssetsOpen(false);change('result');
    };
    const changed=(e:Event)=>{
      const data=(e as CustomEvent<{folder:string;list:RecordItem[]}>).detail;
      if(data?.folder!==project.path)return;
      logs.current=data.list;setLog(data.list);
    };
    window.addEventListener('bf-team-records',open);
    window.addEventListener('bf-team-changed',changed);
    return ()=>{
      mounted.current=false; running.get(project.path)?.control?.stop();
      window.removeEventListener('bf-team-records',open);
      window.removeEventListener('bf-team-changed',changed);
    };
  },[project.id,project.path]);
  const persist=(r:RecordItem)=>{
    const slot=running.get(project.path);
    if (slot) slot.job=r;
    const merged=new Map([...logs.current,...records(project.path)].map(row=>[row.id,row]));
    const list=[r,...[...merged.values()].filter(x=>x.id!==r.id).sort((a,b)=>b.created.localeCompare(a.created))].slice(0,40);
    logs.current=list;
    try {localStorage.setItem(keyOf(project.path),JSON.stringify(list.map(({review,...receipt})=>receipt)));}
    catch {if(mounted.current)setError('本机存储空间不足，请导出本次回执。');}
    window.dispatchEvent(new CustomEvent('bf-team-changed',{detail:{folder:project.path,list}}));
  };
  const needSourceError=()=>needsMedia&&!selected.some(p=>!direction.details.includes(p));
  const start=()=>{
    if(running.has(project.path)||busy)return;
    if(conflict){setError(conflict);return;}
    if(ready===false&&wants){setError('本机英文转写未就绪，请先启用本机模型或关闭转写。');return;}
    if(needSourceError()){setError('至少选择一条主片。特写不会进入主讲音轨。');return;}
    const slot:{job?:RecordItem;control?:Control}={};
    running.set(project.path,slot);
    setError('');
    const job=runTeam({text:text.trim(),mode,role,english:wants,direction,studio,sources:needsMedia?media.filter(f=>selected.includes(f.path)):[]},{
      project:project.id,folder:project.path,agent,report:persist,follow:()=>flags.current.follow,
      busy:()=>flags.current.busy||!mounted.current,
    });
    slot.control=job.control;
    void job.done.finally(()=>{if(running.get(project.path)===slot)running.delete(project.path);});
  };
  const handoff=async()=>{
    if(!chosen||!text.trim()||busy||active||running.has(project.path))return;
    try{
      if(chosen.model&&chosen.model!==modelId) throw Error('请先在对话中切换到 '+chosen.model+'。');
      await loadRoleSkills(chosen,project.path,agent);
      if(!mounted.current)return;
      if(currentKey.current!==handoffKey || running.has(project.path) ||
        JSON.stringify(getRoles().find(r=>r.id===role))!==JSON.stringify(chosen))
        throw Error('对话、任务或角色已更改，请核对后再试。');
      props.delegate(chosen,text.trim());setText('');change('talk');
    } catch(e){setError(errorText(e));}
  };
  const asked=React.useRef<{draft:string;request:string;role:string;binding:string;session:string;agent:string;modelId:string}|null>(null);
  const verifyDraft=(draft:string)=>{
    const slot=running.get(project.path);
    const job=slot?.job;
    if(!mounted.current||flags.current.busy||!slot?.control||!job||job.status!=='approval'||!job.review||
       job.review.workshop?.draft!==draft||job.before!==teamCut(project.id).state().rev)
      throw Error('试剪已过期或对话忙，请回到当前版本。');
    return {control:slot.control,review:job.review};
  };
  const latestRequest=(draft:string,role:string)=>{
    verifyDraft(draft);
    const q=asked.current;
    if(!q||q.draft!==draft||q.role!==role||q.session!==props.session||q.agent!==agent||q.modelId!==modelId||
       q.binding!==JSON.stringify(getRoles().find(r=>r.id===q.role)))
      throw Error('本次没有匹配的对话草稿，或角色、模型、会话已经改变。');
    return q.request;
  };
  const bridge:ConsultBridge={
    roles,agent,model,modelId,busy,
    previous:asked.current?.draft===current?.review?.workshop?.draft?asked.current?.role:undefined,
    request:async(r,draft)=>{
      verifyDraft(draft);
      if(r.model&&r.model!==modelId)throw Error('请先切换到角色指定的模型。');
      const binding=JSON.stringify(r);
      await loadRoleSkills(r,project.path,agent);
      verifyDraft(draft);
      if(currentKey.current!==handoffKey||JSON.stringify(getRoles().find(x=>x.id===r.id))!==binding)
        throw Error('对话、角色或试剪版本有变化，请重试。');
      if(!props.reviewDraft)throw Error('当前窗口未连接对话，请在桌面版审稿。');
      const request=crypto.randomUUID();
      const actual=verifyDraft(draft).review;
      const focus=specialties[actual.workshop?.opinions.find(o=>o.role===r.id)?.focus??suggestedCheck(r)];
      props.reviewDraft('本次专项 · '+focus+'。'+ask(ticket(actual,request)));
      asked.current={draft,request,role:r.id,binding,session:props.session,agent,modelId};
      change('talk');
    },
    requestId:latestRequest,
    response:request=>props.reviewReply?.(request)??'',
    apply:(op,draft,reply)=>{
      if(reply&&latestRequest(draft,reply.role)!==reply.request)throw Error('已重新征询，请核对最新回复。');
      const {control,review}=verifyDraft(draft);
      const choices=[...ticket(review,draft).options,...review.workshop!.opinions.flatMap(o=>o.proposals)];
      if(!choices.some(p=>p.kind===op.kind&&p.id===op.id))throw Error('建议已失效，请重新核对。');
      control.choose(op.kind,op.id);
    }
  };
  const history=()=>window.dispatchEvent(new CustomEvent('bf-team-history',{detail:project.id}));
  const jump=(job:RecordItem,at:number)=>{
    try{
      const cut=teamCut(project.id);
      if(!job.after||job.after!==cut.state().rev)throw Error('当前工程版本已变化，请在版本记录核对后再定位。');
      cut.seek(at);setError('');
    }catch(e){setError(errorText(e));}
  };
  const record=(j:RecordItem)=><>
    {terminal(j.status)&&j.edition&&<EditionReceipt key={j.id} job={j} folder={project.path} update={setLibrary}/>}
    <Evidence job={j} jump={at=>jump(j,at)} history={history} set={adjust}/></>;
  return <>
    {!hide&&<div className="td-root" data-team-desk="" data-view={view}>
      <div className="td-head">
        {(['talk','run','result'] as const).map((k,i)=><button type="button" key={k} data-team-tab={k} aria-pressed={view===k}
          onClick={()=>k==='run'?show():change(k)}>{['对话','执行','成果'][i]}{k==='run'&&active&&<i/>}</button>)}
        <button type="button" data-team-manage="" onClick={()=>setManager(true)}><UsersRound size={15}/>我的智能体</button>
      </div>
      {view!=='talk'&&<div className="td-body">
        {error&&<p role="alert" className="td-warning">{error}</p>}
        {view==='run'?<>
          <div className="td-line"><h3>剪辑团队</h3><button aria-pressed={follow} data-team-follow="" onClick={()=>setFollow(!follow)}
            title="勾选后，写入完成时跳到新增镜头"><Crosshair size={14}/>跟随{follow?'已开':''}</button></div>
          {active&&current?<>{current.input.studio&&current.status!=='approval'&&<TeamProgress job={current}/>}
            {current.status==='approval'&&current.review?.workshop&&<Compare job={current} project={project.id} bridge={bridge} choose={v=>running.get(project.path)?.control?.choose('edition',v)}/>}
            {current.status==='approval'&&current.review&&
              <PlanReview plan={current.review} project={project.id} choose={(type,id)=>running.get(project.path)?.control?.choose(type,id)}/>}
            {record(current)}
            <div className="td-actions td-sticky">
              {current.writing?<span>正在提交单次编辑…</span>:<>
                {current.status==='working'?<button onClick={()=>running.get(project.path)?.control?.pause()}><Pause size={13}/>暂停派工</button>:
                <button className="td-primary" disabled={busy} data-team-resume="" onClick={()=>running.get(project.path)?.control?.resume()}><Play size={13}/>{current.status==='approval'?'确认追加到时间线':'继续'}</button>}
                <button onClick={()=>running.get(project.path)?.control?.stop()}><Square size={12}/>{current.input.studio?'停止并接管':'停止'}</button>
              </>}
            </div>
            {current.status==='paused'&&<p>当前分析可完成，不再派出下一步。停止会取消分析。</p>}
          </>:<>
            <div className="td-options">
              <select aria-label="工作方式" value={mode} onChange={e=>{setMode(e.target.value as Mode);setInterpreted('');setError('');}}>
                {Object.entries(modes).map(([id,n])=><option key={id} value={id}>{n}</option>)}
              </select>
              <select aria-label="指派部门" disabled={mode!=='single'} value={mode==='check'?'review':mode==='single'?role:'control'} onChange={e=>{setRole(e.target.value);setInterpreted('');}}>
                {roles.map(r=><option key={r.id} value={r.id} disabled={!r.enabled}>{r.name}</option>)}
              </select>
            </div>
            <textarea rows={2} value={text} maxLength={1500} onChange={e=>{setText(e.target.value);setInterpreted('');}} placeholder="例：先出方案，去重复口播，英文字幕加粗"  aria-label="工作要求"/>
            <div className="st-brief">
              <span>{interpreted||(recipe.hints.length?'可识别 · '+recipe.hints.join(' · '):'本机按下方选项执行，其他文字只作备注。')}</span>
              {text.trim()&&<button data-direct-apply="" disabled={!recognized} onClick={()=>applyIntent(text)}>识别并设置</button>}
            </div>
            {(mode==='plan'||mode==='auto')&&<Settings brief={studio} saved={library} set={b=>{
              if(workshop?.reference&&!b?.reference){setStyle(beforeReference.current??defaults);beforeReference.current=null;}
              setWorkshop(b);setInterpreted('');setError('');
            }} apply={useSaved} clear={clearSaved}/>}
            {studio&&mode==='plan'&&<TeamSeats roles={roles} agent={agent} seats={studio.advisors??[]} manage={()=>setManager(true)}
              set={advisors=>{setWorkshop({...studio,advisors});setError('');}}/>}
            {studio&&mode==='auto'&&!!studio.advisors?.length&&<button onClick={()=>setMode('plan')}>切回先出方案，核对自建顾问</button>}
            {conflict&&<p className="td-warning" data-intent-conflict="">{conflict}</p>}
            <details className="st-route"><summary>查看分工 · {flow.length} 步</summary>
              <div className="td-flow">{flow.map(s=><span key={s.role+'-'+s.action}>{s.action==='consult'?roles.find(r=>r.id===s.role)?.name:actions[s.action]}</span>)}</div>
            </details>
            {needsMedia&&<>
              <div className="td-line"><strong>项目视频 · {selected.length}/{media.length}</strong>
                <button onClick={refresh}><RotateCcw size={13}/>刷新</button></div>
              <div className="td-media">
                {!media.length&&<p>请在剪辑页导入视频后刷新。</p>}
                {media.length>1&&<button onClick={()=>setSelected(selected.length?[]:media.filter(f=>!f.missing).slice(0,32).map(f=>f.path))}>{selected.length?'清空选择':'全选前 32 条'}</button>}
                {media.map(f=><div key={f.path} className="st-file">
                  <div><label title={f.path}><input type="checkbox" disabled={f.missing||selected.length>=32&&!selected.includes(f.path)} checked={selected.includes(f.path)}
                    onChange={e=>setSelected(e.target.checked?[...selected,f.path]:selected.filter(p=>p!==f.path))}/><span>{short(f.path)}</span><small>{f.missing?'离线':f.durationMs?(f.durationMs/1000).toFixed(1)+' s':''}</small></label>
                    {canAnalyze&&selected.includes(f.path)&&media.length>1&&<select aria-label={short(f.path)+' 用途'} value={details.includes(f.path)?'detail':'main'} data-media-purpose=""
                      onChange={e=>setDetails(e.target.value==='detail'?[...details,f.path]:details.filter(p=>p!==f.path))}>
                      <option value="main">主片</option><option value="detail">特写</option></select>}
                  </div>
                  {canAnalyze&&selected.includes(f.path)&&<input type="text" maxLength={80} aria-label={short(f.path)+' 标签'} data-media-tag=""
                    placeholder={details.includes(f.path)?'同件编号和部位，如 #A 拉链':'可选，款名或同件编号，如 #A'} value={tags[f.path]??''}
                    onChange={e=>setTags({...tags,[f.path]:e.target.value})}/>}
                </div>)}
              </div>
              {direction.details.length>0&&<p className="td-muted">同一件实物请标相同编号。特写仅在讲到对应部位时叠加，默认静音。{!wants?'请开启英文转写以匹配口播。':''}</p>}
            </>}
            {canAnalyze&&<StyleControls ready={ready} style={style} set={adjust} sounds={sounds} sound={sound} selectSound={setSound} writes={writes}/>}
            {writes&&<p className="td-muted">保留原片，先保存回退点。{mode==='plan'?'确认方案后追加至时间线末尾。':'此模式直接追加。想逐段确认请选择「先出方案」。'}</p>}
            {mode==='check'&&<p className="td-muted">只读检查当前工程。抽样画面、检测音轨、复查字幕时间与排版风险。不会改动时间线。</p>}
            {busy&&<p>请先等当前对话任务结束。</p>}
            <div className="td-actions">
              <button className="td-primary" data-team-start="" disabled={busy||!!conflict||wants&&ready===false||needSourceError()||mode==='single'&&!chosen?.enabled} onClick={start}><Play size={13}/>
                {mode==='plan'?(studio?'试剪并对照两版':'生成方案'):writes?'开始本机剪辑':mode==='check'?'核对工程':'运行本机步骤'}</button>
              {mode==='single'&&<button title="在原聊天中填入职责和技能，审阅后自行发送" disabled={!chosen?.enabled||busy||!text.trim()} onClick={()=>void handoff()}>带到对话<ArrowRight size={13}/></button>}
            </div>
            {mode==='single'&&<p className="td-muted">对话使用 {agent} {model} 的权限与计费设置。这里只准备草稿。</p>}
            {current&&<><hr/><h4>最近一次执行</h4>
              {current.review&&current.status==='done'&&!current.written&&<PlanReview plan={current.review} project={project.id}/>}
              {record(current)}</>}
          </>}
        </>:<>
          <div className="td-line"><h3>工作成果</h3><button onClick={history}><History size={14}/>历史版本</button></div>
          <p className="td-muted">本机保留最近 40 条协作任务。对话操作沿用原会话记录。</p>
          {!log.length&&!turns.length&&<p className="td-empty"><Archive size={25}/>还没有执行记录</p>}
          {log.map((job,i)=><details className="td-fold" key={job.id} open={i===0}>
            <summary>{new Date(job.created).toLocaleString('zh-CN')} · {states[job.status]}</summary>
            {record(job)}
            {job.status==='interrupted'&&!job.written&&!job.writing&&!active&&<button onClick={()=>{if(!show(job.input.role,job.input.text))return;setMode(job.input.mode);setWorkshop(job.input.studio);setSelected(job.input.sources.map(s=>s.path));setStyle(styleOnly({...job.input.direction,english:job.input.english}));
              setDetails(Array.isArray(job.input.direction?.details)?job.input.direction.details.filter(s=>typeof s==='string'):[]);
              setTags(Object.fromEntries(Object.entries(job.input.direction?.tags??{}).filter(([,v])=>typeof v==='string')));setSound('');}}>恢复设置并重新核对</button>}
          </details>)}
          {!!turns.length&&<h4>本次对话</h4>}
          {[...turns].reverse().map(t=><details key={t.assetId} className="td-fold"><summary>{t.title||t.prompt||t.label}</summary>
            <p>{t.agent} · {t.model} · {t.status==='active'?'运行中':t.outcome||t.status}</p>
            {t.fileChanges?.map(f=><p key={f.path}>{f.change} · {f.path}</p>)}
            <button onClick={()=>change('talk')}>回到对话查看</button>
          </details>)}
        </>}
      </div>}
    </div>}
    {manager&&<AgentManager project={project.path} agent={agent} onClose={()=>setManager(false)} onSelect={r=>{setManager(false);show(r.id);setMode('single');}}/>}
  </>;
});
