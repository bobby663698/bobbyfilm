/** Department profiles are local user preferences. They contain no conversation history or credentials.
 * Resolve names through the same enabled catalog the chat composer is given, again on every dispatch. */
import type { SkillListing } from '../app-bridge.ts';

export type TeamAccess = {
  read: boolean; edit: boolean; preview: boolean; network: boolean; paid: boolean; publish: boolean;
};
export type TeamRole = {
  id: string; name: string; duty: string; skills: string[];
  enabled: boolean; agent: string; model: string; permissions: TeamAccess;
};
export type TeamSkill = {
  name: string; title: string; source: string; description: string; scripts: number; available: boolean; uid: string;
};
type Bridge = {
  list(project: string, agent: string): Promise<SkillListing>;
  texts(project: string, agent: string, names: string[]): Promise<{name:string; text:string}[]>;
};

const prefix = 'bobbyfilm-local-';
const titles: Record<string,string> = {
  'editing-director':'英文 IP 剪辑总控 V2', 'editing-memory':'项目反馈复盘',
  'creative-director':'内容编导', 'talking-head-editor':'口播精剪', 'reference-video-analyst':'参考视频分析',
  'batch-video-editor':'批量主播剪辑', 'english-caption-master':'英文字幕', 'motion-packaging':'动态包装',
  'portrait-enhance':'人像与商品保真', 'smart-framing':'构图与运镜', 'audio-post':'人声与配乐',
  'video-quality-reviewer':'独立审片', 'luxury-product-research':'奢侈品商品研究',
};
export const coreSkills = Object.keys(titles).map(id=>prefix+id);
export const skillTitle = (name: string) => coreSkills.includes(name) ? titles[name.slice(prefix.length)]! : name;
const key = 'bobbyfilm.team.profiles.v1';
const limit = 80;
const defaultAccess = (edit = false): TeamAccess => ({read:true, edit, preview:false, network:false, paid:false, publish:false});

export function blankRole(): TeamRole {
  return { id:'custom-'+crypto.randomUUID(), name:'', duty:'', skills:[], enabled:false,
    agent:'', model:'', permissions:defaultAccess() };
}

export function departmentDefaults(): TeamRole[] {
  const role = (id: string, name: string, duty: string, skills: string[], edit=false): TeamRole => ({
    id, name, duty, skills: skills.map(s=>prefix+s), enabled:true, agent:'', model:'', permissions:defaultAccess(edit),
  });
  return [
    role('control','总控部','分配任务、记录实际接单与交接，协调返修。区分技术检查、实际看听、用户认可和发布授权。',['editing-director','editing-memory'],true),
    role('editorial','IP内容编导部','对照英文逐词转写和真实画面，提出有源时间码依据的剪辑方案。参考视频分析按需调用。',['creative-director','talking-head-editor','reference-video-analyst']),
    role('production','剪辑包装部','按方案生成可编辑工程，保护锁定轨与旧版本。处理人像、画幅、字幕、动效和独立音轨。',['batch-video-editor','english-caption-master','motion-packaging','portrait-enhance','smart-framing','audio-post'],true),
    role('review','质量审核部','独立核对同版成片、剪口、字幕和声音，报告时间码、问题及未覆盖范围。不代替用户认可。',['video-quality-reviewer']),
    role('research','商品研究与素材部','按证据核对款式与可见细节，区分同件实拍、同款与跨款。联网查证另需授权。',['luxury-product-research']),
  ];
}
const builtins = new Set(departmentDefaults().map(r=>r.id));
export const builtInRole = (id: string) => builtins.has(id);
export const mayEdit = (id: string) => !builtins.has(id) || id === 'control' || id === 'production';

function invalid(): never { throw Error('配置不完整或格式不受支持，请检查角色名称、职责和技能。'); }
function record(v: unknown): v is Record<string,unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
const skName = /^[a-z0-9][a-z0-9_.:-]{0,149}$/i;

function validate(value: unknown): TeamRole {
  if (!record(value)) invalid();
  const {id,name,duty,enabled,agent,model,skills,permissions} = value;
  if (typeof id!=='string' || !(builtins.has(id) || /^custom-[a-f\d-]{36}$/i.test(id)) ||
      typeof name!=='string' || !name.trim() || name.length>40 || /[\u0000-\u001F@＠]/.test(name) ||
      typeof duty!=='string' || !duty.trim() || duty.length>3000 || duty.includes('\0') ||
      typeof enabled!=='boolean' || typeof agent!=='string' || (agent && !skName.test(agent)) ||
      typeof model!=='string' || model.length>150 || /[\u0000-\u001F]/.test(model) ||
      !Array.isArray(skills) || skills.length>40 || skills.some(n=>typeof n!=='string'|| !skName.test(n)) ||
      !record(permissions) || Object.keys(defaultAccess()).some(k=>typeof permissions[k]!=='boolean')) invalid();
  // Only reading and editing can be requested here. Reserved actions are unavailable, even by importing JSON.
  const read = permissions.read === true;
  const edit = mayEdit(id) && read && permissions.edit === true;
  return {id,name:name.trim(),duty:duty.trim(),enabled,agent,model:model.trim(),skills:[...new Set(skills)],
    permissions:{...defaultAccess(), read, edit}};
}

function parse(raw: string): TeamRole[] {
  if (!raw || raw.length>512*1024) invalid();
  let decoded: unknown;
  try { decoded = JSON.parse(raw.replace(/^\uFEFF/,'')); } catch { invalid(); }
  if (!record(decoded) || decoded.format!=='bobbyfilm.roles' || decoded.version!==1 ||
    !Array.isArray(decoded.roles) || decoded.roles.length>limit) invalid();
  const roles = decoded.roles.map(validate);
  if (new Set(roles.map(r=>r.id)).size!==roles.length || new Set(roles.map(r=>r.name.toLowerCase())).size!==roles.length)
    throw Error('角色名称或编号重复，请使用不同的名称。');
  return roles;
}

export function exportRoles(roles: readonly TeamRole[]) {
  return JSON.stringify({format:'bobbyfilm.roles',version:1,roles:roles.map(validate)},null,2);
}

/** Import is additive. Even our own export is an untrusted file and cannot replace an installed role by id. */
export function importProfiles(raw: string, installed: readonly TeamRole[]): TeamRole[] {
  const incoming = parse(raw);
  if (!incoming.length) throw Error('文件中没有角色。');
  if (installed.length + incoming.length > limit) throw Error('最多保留 80 个角色。');
  const used = new Set(installed.map(r=>r.name.toLowerCase()));
  return incoming.map(r=>{
    let name=r.name;
    for (let k=1; used.has(name.toLowerCase()); k++) name=r.name.slice(0,32)+' · '+k;
    used.add(name.toLowerCase());
    return {...r,id:blankRole().id,name,enabled:false,permissions:defaultAccess()};
  });
}

let cached: TeamRole[] | undefined;
let corrupted = false;
const listeners = new Set<()=>void>();
export function getRoles(): TeamRole[] {
  if (cached) return cached;
  try {
    const raw = typeof window!=='undefined' ? window.localStorage.getItem(key) : null;
    cached = raw===null ? departmentDefaults() : parse(raw);
    corrupted = false;
  } catch {
    // Never enable a role whose saved settings could not be read.
    cached = departmentDefaults().map(r=>({...r,enabled:false}));
    corrupted = true;
  }
  return cached;
}
export const registryWarning = () => corrupted;
export function subscribeRoles(listener:()=>void) {
  listeners.add(listener);
  const changed = (e:StorageEvent) => {
    if (e.key===key || e.key===null) { cached=undefined; listener(); }
  };
  if (typeof window!=='undefined') window.addEventListener('storage',changed);
  return () => { listeners.delete(listener); if (typeof window!=='undefined') window.removeEventListener('storage',changed); };
}

export function saveRoles(roles: TeamRole[]) {
  if (roles.length>limit) throw Error('最多保留 80 个角色。');
  const json=exportRoles(roles);
  const checked=parse(json);
  try { window.localStorage.setItem(key,json); }
  catch { throw Error('本机存储不可用，尚未保存更改。'); }
  cached=checked;
  corrupted=false;
  listeners.forEach(listener=>listener());
}

function bridge(): Bridge {
  const b=typeof window==='undefined' ? undefined : (window as unknown as {bobbyfilmDesktop?:{skills?:Bridge}}).bobbyfilmDesktop?.skills;
  if (!b) throw Error('当前窗口无法连接桌面技能库，请在 BobbyFilm 桌面应用中重试。');
  return b;
}

/** Only present enabled skills from the composer's actual catalog. Keep missing core bindings
 * visible so a different folder with the same label cannot impersonate a bundled workflow. */
export async function scanSkills(project:string, agent:string, api:Bridge=bridge()): Promise<TeamSkill[]> {
  const listing=await api.list(project, agent);
  const known = new Map<string,TeamSkill>(coreSkills.map(name=>[name,{
    name, title:skillTitle(name), description:'请检查软件资源和技能启用状态。', scripts:0,
    uid:'bobbyfilm/'+name.slice('bobbyfilm-'.length), source:'内置', available:false,
  }]));
  for (const s of listing.bobbyfilm) {
    const uid=(s as {uid?:string}).uid ?? '';
    if (!skName.test(s.name)) continue;
    if (coreSkills.includes(s.name) && (s.source!=='official' || uid!==known.get(s.name)?.uid)) continue;
    const title = s.shown?.title;
    known.set(s.name,{name:s.name,description:s.description,uid,scripts:s.scripts.length,
      title:title?.['zh-CN'] || title?.zh || title?.en || skillTitle(s.name),
      source: s.source==='project'?'项目':s.source==='mine'?'个人':'内置',available:true});
  }
  for (const s of listing.own.skills) {
    if (known.has(s.name) || (listing.own.filtered && !s.allowed) || !skName.test(s.name)) continue;
    known.set(s.name,{name:s.name,source:agent,uid:agent+'/'+s.name,title:s.name,description:s.description,
      scripts:0,available:true});
  }
  return [...known.values()];
}

export async function loadRoleSkills(role:TeamRole, project:string, agent:string, api:Bridge=bridge()) {
  if (!role.enabled || !role.permissions.read) throw Error('请先启用角色并允许读取。');
  if (role.agent && role.agent!==agent) throw Error('请先切换到角色指定的执行程序。');
  if (!role.skills.length) return [];
  const available=new Set((await scanSkills(project, agent, api)).filter(s=>s.available).map(s=>s.name));
  const missing=role.skills.filter(n=>!available.has(n));
  if (missing.length) throw Error('技能未启用或缺失：'+missing.map(skillTitle).join('、'));
  const texts=await api.texts(project,agent,role.skills);
  const named=new Map(texts.map(t=>[t.name,t.text]));
  return role.skills.map(name=>{
    const text=named.get(name);
    if (!text?.trim()) throw Error(skillTitle(name)+' 读取失败，请重新扫描。');
    if (coreSkills.includes(name)) {
      const uid = /^<skill (?:name="[^"]+" )?full-name="([^"]+)"/.exec(text)?.[1];
      if (uid!=='bobbyfilm/'+name.slice('bobbyfilm-'.length))
        throw Error(skillTitle(name)+' 来源不匹配，请重新扫描。');
    }
    return {name,text};
  });
}
