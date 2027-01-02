import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BookOpen, Check, ChevronRight, CircleAlert, Clapperboard, Download, FileCheck2, FolderOpen,
  Layers3, ListChecks, Loader2, Pencil, Plus, RefreshCw, ScanSearch, Search, ShieldCheck, Trash2, Upload, UserRound, X } from 'lucide-react';
import { desktopBridge, type RosterAgent } from '../lib/desktop-bridge';
import { app } from '../app-bridge';
import { chatLayer } from '../lib/chat-layer';
import { blankRole, builtInRole, coreSkills, departmentDefaults, exportRoles, getRoles, importProfiles, loadRoleSkills,
  mayEdit, registryWarning, saveRoles, scanSkills, skillTitle, subscribeRoles, type TeamRole, type TeamSkill } from './registry';
import './team-manager.css';

type Props = { project:string; agent:string; onClose:()=>void; onSelect:(role:TeamRole)=>void };
const icons = new Map([
  ['control',Layers3], ['editorial',Pencil], ['production',Clapperboard], ['review',ShieldCheck], ['research',ScanSearch],
]);
const message = (e: unknown) => e instanceof Error ? e.message : '请重试。';
function download(profiles: TeamRole[]) {
  const url=URL.createObjectURL(new Blob([exportRoles(profiles)],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url;
  a.download='BobbyFilm-roles.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 30000);
}

function ExecutionFields({ role, update, roster, agent }: {
  role:TeamRole; update:(r:TeamRole)=>void; roster:RosterAgent[]; agent:string;
}) {
  const agents=roster.filter(r=>r.shown || r.id===role.agent || r.id===agent);
  const active=agents.find(r=>r.id===(role.agent || agent));
  const models=active?.catalog?.models.filter(m=>m.shown) || active?.byok?.models ||
    active?.bobbyfilm?.models.filter(m=>m.shown) || [];
  return <>
    <div className="tm-pair">
      <label>执行程序<select value={role.agent} onChange={e=>update({...role,agent:e.target.value,model:''})}>
        <option value="">跟随对话 · {agents.find(a=>a.id===agent)?.name || agent}</option>
        {role.agent && !active && <option value={role.agent}>{role.agent} · 未检测到</option>}
        {agents.map(a=><option key={a.id} value={a.id}>{a.name}{a.status==='ready'?'':' · 尚未就绪'}</option>)}
      </select></label>
      <label>模型<select value={role.model} onChange={e=>update({...role,model:e.target.value})}>
        <option value="">跟随对话</option>
        {role.model && !models.some(m=>m.id===role.model) && <option value={role.model}>{role.model} · 未检测到</option>}
        {models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
      </select></label>
    </div>
    <p>带到对话时，指定的程序和模型需与当前对话一致。聊天工具权限由原执行程序控制。</p>
  </>;
}

function RoleConfig({ role, update, roster, agent, catalog }: {
  role:TeamRole; update:(r:TeamRole)=>void; roster:RosterAgent[]; agent:string; catalog:TeamSkill[];
}) {
  const permissions=role.permissions;
  const options = [...catalog,...role.skills.filter(name=>!catalog.some(s=>s.name===name)).map(name=>({
    name,title:skillTitle(name),description:'技能暂不可用',source:'缺失',available:false,scripts:0,
  }))];
  return <div className="tm-form">
    <div className="tm-name">
      <label>角色名称<input value={role.name} maxLength={40} placeholder="输入部门或专项名称"
        onChange={e=>update({...role,name:e.target.value})}/></label>
      <label className="tm-checkbox"><input type="checkbox" checked={role.enabled}
        onChange={e=>update({...role,enabled:e.target.checked})}/>启用</label>
    </div>
    <label>工作职责<textarea value={role.duty} maxLength={3000} placeholder="描述工作范围、交接方式和验收要求" rows={3}
      onChange={e=>update({...role,duty:e.target.value})}/></label>
    <ExecutionFields {...{role,update,roster,agent}}/>
    <fieldset><legend>角色权限</legend>
      <div className="tm-checks">
        {([['read','读取项目'],['edit','修改工程']] as const).map(([flag,title])=>
          <label key={flag} className="tm-checkbox"><input type="checkbox" checked={permissions[flag]}
            disabled={flag!=='read' && (!mayEdit(role.id)||!permissions.read)}
            onChange={e=>update({...role,permissions:{...permissions,[flag]:e.target.checked,
              ...(flag==='read' && !e.target.checked ? {edit:false,preview:false}:{})}})}/>{title}</label>)}
      </div>
      <p>{mayEdit(role.id)?'':'该部门仅可读取。'}本机队列仅由剪辑包装部执行时间线写入，不上传、不付费、不发布。带到对话后，角色权限只作为工作要求写入草稿。</p>
    </fieldset>
    <fieldset><legend>绑定技能 · {role.skills.length}</legend>
      <div className="tm-skills">
        {options.map(s=><label className="tm-checkbox" key={s.name} title={s.name+' · '+s.description}>
          <input type="checkbox" checked={role.skills.includes(s.name)} disabled={!s.available&&!role.skills.includes(s.name)}
            onChange={e=>update({...role,skills:e.target.checked?[...role.skills,s.name]:role.skills.filter(v=>v!==s.name)})}/>
          <span>{s.title}<small>{s.available?s.source:'未启用或缺失'}{s.scripts>0?' · 含脚本':''}</small></span>
        </label>)}
      </div>
      <p>绑定前请核对来源。扫描和读取测试不会执行技能中的脚本。</p>
    </fieldset>
  </div>;
}

export function AgentManager({project,agent,onClose,onSelect}: Props) {
  const roles=React.useSyncExternalStore(subscribeRoles,getRoles);
  const [tab,setTab]=React.useState<'roles'|'skills'>('roles');
  const [query,setQuery]=React.useState('');
  const [draft,setDraft]=React.useState<TeamRole|null>(null);
  const [imports,setImports]=React.useState<TeamRole[]|null>(null);
  const [remove,setRemove]=React.useState(false);
  const [restore,setRestore]=React.useState(false);
  const [testing,setTesting]=React.useState(false);
  const [note,setNote]=React.useState('');
  const [error,setError]=React.useState('');
  const [catalog,setCatalog]=React.useState<TeamSkill[]>([]);
  const [roster,setRoster]=React.useState<RosterAgent[]>([]);
  const [scanning,setScanning]=React.useState(true);
  const [scanProblem,setScanProblem]=React.useState('');
  const [epoch,setEpoch]=React.useState(0);
  const dialog=React.useRef<HTMLDialogElement>(null);
  const file=React.useRef<HTMLInputElement>(null);
  const generation=React.useRef(0);
  const target=draft?.agent || agent;

  React.useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  React.useEffect(()=>{
    let current=true;
    const agents=desktopBridge()?.agents;
    void agents?.list().then(list=>{ if(current)setRoster(list); }).catch(()=>{});
    const unsubscribe=agents?.onChange(setRoster);
    return ()=>{current=false; unsubscribe?.();};
  },[]);
  React.useEffect(()=>{
    let current=true;
    setScanning(true);setScanProblem('');setCatalog([]);
    scanSkills(project,target).then(list=>{ if(current)setCatalog(list); },
      e=>{ if(current)setScanProblem(message(e)); }).finally(()=>{ if(current)setScanning(false); });
    return ()=>{current=false;};
  },[project,target,epoch]);
  const reset=()=>{
    generation.current++;
    setTesting(false);setDraft(null);setImports(null);setRemove(false);setRestore(false);setNote('');setError('');
  };
  const close=()=>{if (draft || imports || restore) reset(); else onClose();};
  const update=(r:TeamRole)=>{
    generation.current++;
    setTesting(false);setNote('');setError('');setRemove(false);setDraft(r);
  };
  const save=(next:TeamRole[],info:string)=>{
    try {saveRoles(next);reset();setQuery('');setNote(info);}
    catch(e){setError(message(e));}
  };
  const edit=(role:TeamRole)=>{ reset();setDraft(role); };
  const test=async(role:TeamRole)=>{
    const ticket=++generation.current;
    setTesting(true);setError('');setNote('');
    try {
      if (!role.skills.length) throw Error('请先绑定要测试的技能。');
      const pages=await loadRoleSkills({...role,enabled:true},project,role.agent||agent);
      if (ticket===generation.current) setNote('已读取 '+pages.length+' 份技能说明。未运行模型或脚本。');
    } catch(e) {if(ticket===generation.current)setError(message(e));}
    finally {if(ticket===generation.current)setTesting(false);}
  };
  const load=async(f:File)=>{
    reset();
    const ticket=++generation.current;
    try {
      if(f.size>512*1024) throw Error('文件过大，请选择 512 KB 以内的角色配置。');
      const raw=await f.text();
      if (ticket===generation.current) setImports(importProfiles(raw,getRoles()));
    } catch(e) {if (ticket===generation.current) setError(message(e));}
  };
  const available=new Set(catalog.filter(s=>s.available).map(s=>s.name));
  const find=(...terms:string[])=>terms.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const matches=roles.filter(r=>find(r.name,r.duty,...r.skills,...r.skills.map(skillTitle)));
  const skills=catalog.filter(s=>find(s.name,s.title,s.source,s.description));
  const existing=draft && roles.some(r=>r.id===draft.id);
  const inside=!!(draft||imports||restore);
  return createPortal(<dialog ref={dialog} className="bf-team-manager" data-team-manager="" aria-labelledby="team-dialog-title"
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>e.stopPropagation()}>
    <header>
      {inside && <button type="button" aria-label="返回" onClick={reset}><ArrowLeft/></button>}
      <h2 id="team-dialog-title">{draft?existing?'配置角色':'创建智能体':imports?'确认导入':restore?'恢复默认部门':'我的智能体'}</h2>
      {!inside && <span className="tm-total">{roles.filter(r=>r.enabled).length} 已启用</span>}
      <button className="tm-end" type="button" aria-label={inside?'取消':'关闭'} onClick={close}><X/></button>
    </header>
    {!inside && <>
      <nav aria-label="管理内容">
        <button aria-pressed={tab==='roles'} onClick={()=>{reset();setTab('roles');setQuery('');}}>剪辑团队</button>
        <button aria-pressed={tab==='skills'} onClick={()=>{reset();setTab('skills');setQuery('');}}>技能库</button>
        <span className="tm-end">{scanning?'正在扫描…':scanProblem?'扫描失败':'核心技能 '+coreSkills.filter(k=>available.has(k)).length+' / '+coreSkills.length}</span>
      </nav>
      <div className="tm-bar">
        <label className="tm-query"><Search/><input value={query} aria-label="搜索" onChange={e=>setQuery(e.target.value)} placeholder={tab==='roles'?'搜索角色、职责或技能':'搜索技能名称或用途'}/></label>
        <button aria-label="扫描本机" disabled={scanning} onClick={()=>{reset();setEpoch(n=>n+1);}}><RefreshCw/><span>扫描本机</span></button>
        {tab==='roles'?<>
          <button aria-label="导入" onClick={()=>file.current?.click()}><Upload/><span>导入</span></button>
          <input hidden ref={file} type="file" accept=".json,application/json" onChange={e=>{
            const selected=e.target.files?.[0];e.target.value='';if(selected)void load(selected);
          }}/>
          <button aria-label="导出" disabled={!roles.length} onClick={()=>download(roles)}><Download/><span>导出</span></button>
          <button className="tm-primary" aria-label="创建智能体" onClick={()=>edit(blankRole())}><Plus/><span>创建智能体</span></button>
        </>:<button aria-label="个人技能文件夹" onClick={()=>void app.skills.reveal().catch(()=>setError('无法打开技能文件夹。'))}><FolderOpen/><span>个人技能文件夹</span></button>}
      </div>
    </>}
    {(scanProblem || error || note || registryWarning()) && <div role="status" className={'tm-alert'+(error || scanProblem || registryWarning()?' tm-bad':'')}>
      {error || scanProblem || registryWarning()?<CircleAlert/>:<Check/>}
      {error || scanProblem || note || '无法读取角色偏好，默认部门已停用。请检查本机存储。'}
    </div>}
    <section key={draft?.id ?? (inside?'confirm':tab)} className="tm-content">
      {draft?<RoleConfig {...{role:draft,update,roster,agent,catalog}}/>:imports?<>
        <p>请核对每个角色的职责和绑定技能。导入仅新增停用的只读副本，不覆盖现有配置。</p>
        {imports.map(r=><article key={r.id}><UserRound/><div><strong>{r.name}</strong><p>{r.duty}</p><small>{r.skills.map(skillTitle).join('、') || '未绑定技能'}</small></div></article>)}
      </>:restore?<p>恢复五个内置部门的默认职责、权限与技能绑定。自建角色保留，原有部门配置可先导出备份。</p>
      :tab==='roles'?<>
        {!matches.length && <p>没有匹配的角色。可以新建或导入角色配置。</p>}
        {matches.map(r=>{
          const Icon=icons.get(r.id) || UserRound;
          const missing=r.skills.filter(n=>!available.has(n)).length;
          return <article key={r.id} data-team-role={r.id}>
            <span className="tm-symbol"><Icon/></span>
            <div className="tm-entry">
              <div className="tm-title"><strong>{r.name}</strong>
                <button type="button" role="switch" aria-checked={r.enabled} aria-label={r.name+'启用状态'} onClick={()=>
                  save(roles.map(v=>v.id===r.id?{...r,enabled:!r.enabled}:v),r.name+(r.enabled?'已停用':'已启用'))}>
                  <i/>{r.enabled?'已启用':'已停用'}
                </button>
              </div>
              <p>{r.duty}</p>
              <small>{r.agent||'跟随对话'} · {r.skills.length} 项技能 · {r.permissions.edit?'允许编辑':r.permissions.read?'只读':'禁止读取'}
                {r.agent && r.agent!==agent ? <em> · 需切换执行程序</em> :
                  !scanning && !scanProblem && !!missing && <em> · 缺少 {missing} 项</em>}</small>
            </div>
            <div className="tm-actions">
              <button aria-label={'配置'+r.name} onClick={()=>edit(r)}>配置</button>
              <button aria-label={'指派'+r.name} disabled={!r.enabled || !r.permissions.read}
                onClick={()=>{onSelect(r);onClose();}}>指派<ChevronRight/></button>
            </div>
          </article>;
        })}
      </>:<>
        {!scanning && !skills.length && <p>没有匹配的技能。</p>}
        {skills.map(s=><article key={s.name} data-skill={s.name}>
          <span className="tm-symbol"><BookOpen/></span>
          <div className="tm-entry"><strong>{s.title}</strong><p>{s.description}</p>
            <small>{s.source} · {s.name} {s.scripts>0?' · '+s.scripts+' 个脚本':''}</small>
            <p>{roles.filter(r=>r.skills.includes(s.name)).map(r=>r.name).join('、') || '尚未绑定角色'}</p>
          </div>
          {s.available?<small><FileCheck2/>已检测到</small>:<em>未启用或缺失</em>}
        </article>)}
      </>}
    </section>
    <footer>
      {draft?<>{remove?<><strong>删除该角色及其配置？</strong>
        <button className="tm-end" onClick={()=>setRemove(false)}>取消</button>
        <button className="tm-bad" onClick={()=>save(roles.filter(r=>r.id!==draft.id),'已删除 '+draft.name)}>确认删除</button>
      </>:<>
        {existing && !builtInRole(draft.id) && <button className="tm-bad" onClick={()=>setRemove(true)}><Trash2/>删除</button>}
        <button className="tm-end" disabled={testing || scanning} onClick={()=>void test(draft)}>
          {testing?<Loader2/>:<ListChecks/>}测试读取</button>
        <button className="tm-primary" disabled={testing} onClick={()=>save(existing?roles.map(r=>r.id===draft.id?draft:r):[...roles,draft],'已保存 '+draft.name)}>保存配置</button>
      </>}</>:imports?<><button className="tm-end" onClick={reset}>取消</button>
        <button className="tm-primary" onClick={()=>save([...roles,...imports],'已导入 '+imports.length+' 个角色，请核对后启用。')}>导入 {imports.length} 个角色</button>
      </>:restore?<><button className="tm-end" onClick={reset}>取消</button>
        <button className="tm-primary" onClick={()=>save([...departmentDefaults(),...roles.filter(r=>!builtInRole(r.id))],'已恢复内置部门')}>确认恢复</button>
      </>:<>
        <span>{tab==='roles'?'角色配置保存在本机。启用后可指派任务。':'扫描当前项目、本机技能库及当前程序允许的技能。'}</span>
        {tab==='roles' && <button className="tm-end" onClick={()=>{reset();setRestore(true);}}>恢复默认部门</button>}
      </>}
    </footer>
  </dialog>,chatLayer());
}
