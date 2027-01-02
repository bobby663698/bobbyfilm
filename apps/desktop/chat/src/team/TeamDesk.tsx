import React from 'react';
import { UsersRound, Play, Archive, ArrowRight, ChevronDown, Pause, Square, Download, History, Crosshair, CircleCheck, CircleDot, AlertCircle, Circle, RotateCcw } from 'lucide-react';
import { app, type Project } from '../app-bridge';
import type { ProjectVersion } from '../components/project-version';
import { teamCut, type TeamSource } from 'bobbyfilm/editor-ui/lib/team-cut.ts';
import { getRoles, subscribeRoles, loadRoleSkills, skillTitle, type TeamRole } from './registry';
import { AgentManager } from './AgentManager';
import { actions, modes, stages, terminal, recovered, validRecords, type Mode, type RecordItem } from './dispatch';
import { runTeam, type Control } from './run';
import './team.css';

const states={working:'执行中',paused:'暂停中',approval:'待确认',stopped:'已停止',error:'需要处理',done:'流程完成',interrupted:'已中断'};
const clock=(iso:string)=>new Date(iso).toLocaleTimeString('zh-CN',{hour12:false});
const errorText=(e:unknown)=>e instanceof Error?e.message:'未能执行，请检查当前工程。';
type View='talk'|'run'|'result';
export type DeskHandle={open:(role?:string,text?:string)=>boolean;manage:()=>void};
type Props={project:Project;session:string;agent:string;model:string;busy:boolean;turns:ProjectVersion[];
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
  const data={...job,scope:'本机任务记录 · 非用户认可或发布证明'};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='BobbyFilm-'+job.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
const short=(name:string)=>name.split('/').pop()??name;
function Evidence({job,jump,history}:{job:RecordItem;jump:(at:number)=>void;history:()=>void}) {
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
    {!terminal(job.status)&&stages(job.input.mode,job.input.role).slice(job.steps.length).map(s=>
      <div key={s.action} className="td-wait"><Circle size={14}/>{actions[s.action]}</div>)}
    {job.reason&&<p className="td-warning">{job.reason}</p>}
    {job.warnings.map((s,i)=><p key={i} className="td-warning">{s}</p>)}
    {!!job.shots?.length&&<details open={job.status==='approval'} className="td-fold">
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
  const {project,agent,model,busy,turns,hide}=props;
  const roles=React.useSyncExternalStore(subscribeRoles,getRoles);
  const [view,setView]=React.useState<View>('talk');
  const [manager,setManager]=React.useState(false);
  const [role,setRole]=React.useState('control');
  const [mode,setMode]=React.useState<Mode>('auto');
  const [text,setText]=React.useState('');
  const [english,setEnglish]=React.useState(false);
  const [follow,setFollow]=React.useState(false);
  const [error,setError]=React.useState('');
  const [media,setMedia]=React.useState<TeamSource[]>([]);
  const [selected,setSelected]=React.useState<string[]>([]);
  const [log,setLog]=React.useState(()=>records(project.path));
  const logs=React.useRef(log);
  const mounted=React.useRef(true);
  const handoffKey=JSON.stringify([props.session,role,agent,model,busy,text,mode,view,manager]);
  const currentKey=React.useRef(handoffKey);currentKey.current=handoffKey;
  const flags=React.useRef({follow,busy});flags.current={follow,busy};
  const chosen=roles.find(r=>r.id===role);
  const current=log[0];
  const active=current&&!terminal(current.status);
  const writes=mode==='auto'||mode==='plan'||(mode==='single'&&role==='production');
  const needsMedia=mode!=='check'&&(mode!=='single'||['production','control','editorial','research'].includes(role));
  const change=(v:View)=>{setView(v);props.onPanel(v!=='talk');setError('');};
  const refresh=()=>{
    try {
      const all=teamCut(project.id).state().sources;setMedia(all);
      setSelected(old=>old.length?old.filter(p=>all.some(f=>f.path===p&&!f.missing)):all.length===1&&!all[0]!.missing?[all[0]!.path]:[]);
      setError('');
    }catch(e){setMedia([]);setSelected([]);setError(errorText(e));}
  };
  const show=(id?:string,message?:string)=>{
    app.setChatOpen(true);app.setAssetsOpen(false);
    if (id && message!==undefined && text.trim() && message!==text && current?.input.text!==text.trim() && !active) {
      change('run');setError('执行面板已有备注。请先处理这份备注，再回到对话指派。');return false;
    }
    if(id&&!active&&!running.has(project.path)){setRole(id);setMode(id==='control'?'auto':id==='review'?'check':'single');if(message!==undefined)setText(message);}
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
    try {localStorage.setItem(keyOf(project.path),JSON.stringify(list));}
    catch {if(mounted.current)setError('本机存储空间不足，请导出本次回执。');}
    window.dispatchEvent(new CustomEvent('bf-team-changed',{detail:{folder:project.path,list}}));
  };
  const start=()=>{
    if(running.has(project.path)||busy)return;
    const slot:{job?:RecordItem;control?:Control}={};
    running.set(project.path,slot);
    setError('');
    const job=runTeam({text:text.trim(),mode,role,english,sources:needsMedia?media.filter(f=>selected.includes(f.path)):[]},{
      project:project.id,folder:project.path,agent,report:persist,follow:()=>flags.current.follow,
      busy:()=>flags.current.busy||!mounted.current,
    });
    slot.control=job.control;
    void job.done.finally(()=>{if(running.get(project.path)===slot)running.delete(project.path);});
  };
  const handoff=async()=>{
    if(!chosen||!text.trim()||busy||active||running.has(project.path))return;
    try{
      if(chosen.model&&chosen.model!==model) throw Error('请先在对话中切换到 '+chosen.model+'。');
      await loadRoleSkills(chosen,project.path,agent);
      if(!mounted.current)return;
      if(currentKey.current!==handoffKey || running.has(project.path) ||
        JSON.stringify(getRoles().find(r=>r.id===role))!==JSON.stringify(chosen))
        throw Error('对话、任务或角色已更改，请核对后再试。');
      props.delegate(chosen,text.trim());setText('');change('talk');
    } catch(e){setError(errorText(e));}
  };
  const history=()=>window.dispatchEvent(new CustomEvent('bf-team-history',{detail:project.id}));
  const jump=(job:RecordItem,at:number)=>{
    try{
      const cut=teamCut(project.id);
      if(!job.after||job.after!==cut.state().rev)throw Error('当前工程版本已变化，请在版本记录核对后再定位。');
      cut.seek(at);setError('');
    }catch(e){setError(errorText(e));}
  };
  const record=(j:RecordItem)=><Evidence job={j} jump={at=>jump(j,at)} history={history}/>;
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
          {active&&current?<>{record(current)}
            <div className="td-actions td-sticky">
              {current.writing?<span>正在提交单次编辑…</span>:<>
                {current.status==='working'?<button onClick={()=>running.get(project.path)?.control?.pause()}><Pause size={13}/>暂停派工</button>:
                <button className="td-primary" data-team-resume="" onClick={()=>running.get(project.path)?.control?.resume()}><Play size={13}/>{current.status==='approval'?'确认追加到时间线':'继续'}</button>}
                <button onClick={()=>running.get(project.path)?.control?.stop()}><Square size={12}/>停止</button>
              </>}
            </div>
            {current.status==='paused'&&<p>当前分析可完成，不再派出下一步。停止会取消分析。</p>}
          </>:<>
            <div className="td-options">
              <select aria-label="工作方式" value={mode} onChange={e=>{setMode(e.target.value as Mode);setError('');}}>
                {Object.entries(modes).map(([id,n])=><option key={id} value={id}>{n}</option>)}
              </select>
              <select aria-label="指派部门" disabled={mode!=='single'} value={mode==='check'?'review':mode==='single'?role:'control'} onChange={e=>setRole(e.target.value)}>
                {roles.map(r=><option key={r.id} value={r.id} disabled={!r.enabled}>{r.name}</option>)}
              </select>
            </div>
            <textarea rows={2} value={text} maxLength={1500} onChange={e=>setText(e.target.value)} placeholder="任务备注，或在对话中输入 @编导部 和要求" aria-label="工作要求"/>
            <p className="td-muted">本机按下列步骤执行，备注只写入回执。自由指令请选「单独执行」，带到对话后发送。</p>
            <div className="td-flow">{stages(mode,role).map(s=><span key={s.action}>{actions[s.action]}</span>)}</div>
            {needsMedia&&<>
              <div className="td-line"><strong>项目视频 · {selected.length}/{media.length}</strong>
                <button onClick={refresh}><RotateCcw size={13}/>刷新</button></div>
              <div className="td-media">
                {!media.length&&<p>请在剪辑页导入视频后刷新。</p>}
                {media.length>1&&<button onClick={()=>setSelected(selected.length?[]:media.filter(f=>!f.missing).slice(0,32).map(f=>f.path))}>{selected.length?'清空选择':'全选前 32 条'}</button>}
                {media.map(f=><label key={f.path} title={f.path}><input type="checkbox" disabled={f.missing||selected.length>=32&&!selected.includes(f.path)} checked={selected.includes(f.path)}
                  onChange={e=>setSelected(e.target.checked?[...selected,f.path]:selected.filter(p=>p!==f.path))}/><span>{short(f.path)}</span><small>{f.missing?'离线':f.durationMs?(f.durationMs/1000).toFixed(1)+' s':''}</small></label>)}
              </div>
            </>}
            {(writes||mode==='single'&&role==='editorial')&&<label><input data-team-english="" type="checkbox" checked={english} onChange={e=>setEnglish(e.target.checked)}/>本机英文转写{writes?'与字幕草稿':''} · 单条 ≤ 15 分钟</label>}
            {writes&&<p className="td-muted">按素材列表顺序追加至当前时间线末尾，保留原片。{mode==='plan'?'写入前等待确认。':'先保存回退点。'}</p>}
            {busy&&<p>请先等当前对话任务结束。</p>}
            <div className="td-actions">
              <button className="td-primary" data-team-start="" disabled={busy||needsMedia&&!selected.length||mode==='single'&&!chosen?.enabled} onClick={start}><Play size={13}/>
                {mode==='plan'?'生成方案':writes?'开始本机剪辑':mode==='check'?'核对工程':'运行本机步骤'}</button>
              {mode==='single'&&<button title="在原聊天中填入职责和技能，审阅后自行发送" disabled={!chosen?.enabled||busy||!text.trim()} onClick={()=>void handoff()}>带到对话<ArrowRight size={13}/></button>}
            </div>
            {mode==='single'&&<p className="td-muted">对话使用 {agent} {model} 的权限与计费设置。这里只准备草稿。</p>}
            {current&&<><hr/><h4>最近一次执行</h4>{record(current)}</>}
          </>}
        </>:<>
          <div className="td-line"><h3>工作成果</h3><button onClick={history}><History size={14}/>历史版本</button></div>
          <p className="td-muted">本机保留最近 40 条协作任务。对话操作沿用原会话记录。</p>
          {!log.length&&!turns.length&&<p className="td-empty"><Archive size={25}/>还没有执行记录</p>}
          {log.map((job,i)=><details className="td-fold" key={job.id} open={i===0}>
            <summary>{new Date(job.created).toLocaleString('zh-CN')} · {states[job.status]}</summary>
            {record(job)}
            {job.status==='interrupted'&&!job.written&&!job.writing&&!active&&<button onClick={()=>{show(job.input.role,job.input.text);setMode(job.input.mode);setSelected(job.input.sources.map(s=>s.path));setEnglish(job.input.english);}}>恢复设置并重新核对</button>}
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
