import { mountBridge, type BridgeMessage } from "./agent/bridge.ts";
import { api, $, el, type Project, type Shot, type Template, type ExportResult } from "./api.ts";
import { mountChat, type ToolResult } from "./chat.ts";

type View = "editor" | "projects" | "templates" | "assets" | "community";

const timecode = $("bf-timecode");
const dot = $("bf-agent-dot");
const canvas = $("bf-canvas");
const libraryList = $("bf-library-list");
const assetList = $("bf-asset-list");
const inspectorBody = $("bf-inspector-body");
const trackheadList = $("bf-trackhead-list");
const tracksBody = $("bf-tracks-body");
const ruler = $("bf-ruler");
const playhead = $("bf-playhead");

let dir = "";
let project: Project = { version: 1, title: "", fps: 30, resolution: "1080p",
                         aspect: "16:9", duration_seconds: 0, shots: [] };
let shotIds: string[] = [];
let assets: string[] = [];
let templates: Template[] = [];
let projects: { dir: string; project: Project }[] = [];
let frame = 0;
let fps = 30;
let zoom = 75;
let playing = false;
let selected = -1;
let stageId = "";
let stageReady = false;
let stageFrame: HTMLIFrameElement | null = null;
let lastTime = 0;
let view: View = "editor";
let inspectorTab: "clip" | "project" | "settings" = "clip";
let chatOpen = true;
let rev = 0;

const px = (f: number) => (f / fps) * zoom;
const seconds = (f: number) => f / fps;
function code(f: number): string {
  const total = Math.floor(f / fps);
  return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60, f % fps]
    .map(n => String(n).padStart(2, "0")).join(":");
}
function clipAt(s: number): Shot | undefined {
  return [...project.shots].sort((a, b) => b.in - a.in).find(c => s >= c.in && s < c.out);
}
function status(text: string): void {
  $("bf-agent-status").textContent = text;
}
function setStatus(connected: boolean, working = false): void {
  dot.dataset.state = working ? "working" : connected ? "connected" : "offline";
  dot.title = working ? "智能体 · 工作中" : connected ? "智能体 · 已连接" : "智能体 · 离线";
  status(dot.title);
}
function activity(m: BridgeMessage): void {
  if (m.type === "agent.status") setStatus(true, true);
  if (m.type === "render.progress") {
    const pct = Math.round(Number(m.payload.percent ?? 0));
    status(`渲染中 ${pct}%`);
    ($("bf-agent-bar-fill") as HTMLElement).style.width = `${pct}%`;
  }
  if (m.type === "file.changed") {
    const id = String(m.payload.id ?? "");
    status(`镜头已更新：${id}`);
    if (id && id === stageId) void loadStage(id);
    setStatus(true);
  }
  if (m.type === "conflict") status("冲突：人手编辑优先，请重读镜头再写");
  if (m.type === "chat.message") chat?.external(String(m.payload.text ?? ""));
}
const token = (window as unknown as { __BOBBY_TOKEN__?: string }).__BOBBY_TOKEN__ ?? "";
const bridge = mountBridge({
  url: "ws://127.0.0.1:4510/bridge", token,
  onMessage: activity, onStatus: c => setStatus(c),
});
const send = (type: string, payload: Record<string, unknown>) => bridge.send(type, "editor", payload);

/* ───────── 舞台 ───────── */
function stageDocument(html: string, base: string): string {
  const boot = `<base href="${base}"><script>
    window.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'bobbyfilm.draw' && typeof window.draw === 'function') window.draw(e.data.t);
    });
    window.addEventListener('DOMContentLoaded', function () {
      parent.postMessage({ type: 'bobbyfilm.stage.ready' }, '*');
      if (typeof window.draw === 'function') window.draw(0);
    });
  <\/script>`;
  return /<head[^>]*>/i.test(html)
    ? html.replace(/<head[^>]*>/i, m => m + boot)
    : `<head>${boot}</head>` + html;
}
window.addEventListener("message", e => {
  if (e.data?.type === "bobbyfilm.stage.ready") { stageReady = true; drawStage(); }
});
async function loadStage(id: string): Promise<void> {
  if (!api || !dir) return;
  const [html, base] = await Promise.all([api.readShot(dir, id), api.shotBase(dir, id)]);
  if (!html) return;
  stageReady = false;
  stageId = id;
  if (!stageFrame) {
    stageFrame = document.createElement("iframe");
    stageFrame.className = "bf-stage-frame";
    stageFrame.setAttribute("allow", "autoplay; fullscreen");
    canvas.replaceChildren(stageFrame);
  }
  stageFrame.srcdoc = stageDocument(html, base);
  $("bf-stage-label").textContent = `舞台 · ${id}`;
  $("bf-stage-meta").textContent = `${project.aspect} · ${project.resolution} · draw(t)`;
}
function drawStage(): void {
  if (!stageReady || !stageFrame?.contentWindow) return;
  const clip = clipAt(seconds(frame));
  if (clip && clip.id !== stageId) { void loadStage(clip.id); return; }
  const t = clip ? Math.max(0, seconds(frame) - clip.in) : 0;
  stageFrame.contentWindow.postMessage({ type: "bobbyfilm.draw", t }, "*");
}

/* ───────── 视图切换 ───────── */
const HOME_TITLES: Record<Exclude<View, "editor">, [string, string]> = {
  projects: ["项目", "本机上的影片，每个都是这台电脑上的一个文件夹。"],
  templates: ["模板", "八套可直接开片的影片骨架，选一个就生成新项目。"],
  assets: ["资源库", "当前项目的素材；导入后可拖进镜头或时间轴。"],
  community: ["社区", "技能、MCP 工具与智能体桥接。"],
};
function showView(v: View): void {
  view = v;
  const editor = v === "editor";
  $("bf-home").hidden = editor;
  $("bf-editor-row").hidden = !editor;
  $("bf-timeline").hidden = !editor;
  for (const b of $("bf-nav-items").querySelectorAll<HTMLElement>(".bf-nav-row"))
    b.dataset.active = String(b.dataset.view === v);
  if (!editor) {
    const [title, sub] = HOME_TITLES[v];
    $("bf-home-title").textContent = title;
    $("bf-home-sub").textContent = sub;
    void renderHome(v);
  }
}
function card(art: string, tint: string, title: string, sub: string, tag: string, onClick: () => void): HTMLElement {
  const b = el("button", "bf-card");
  const a = el("div", "bf-card-art", art);
  a.style.background = tint;
  const body = el("div", "bf-card-body");
  body.append(el("div", "bf-card-title", title), el("div", "bf-card-sub", sub),
              el("span", "bf-card-tag", tag));
  b.append(a, body);
  b.addEventListener("click", onClick);
  return b;
}
const TINTS = ["#3a2d4b", "#2e4353", "#3f3a52", "#4a3a2f", "#2c4a3c", "#43304a", "#2f4650", "#4a4030"];

async function renderHome(v: Exclude<View, "editor">): Promise<void> {
  const grid = $("bf-card-grid");
  const actions = $("bf-home-actions");
  actions.replaceChildren();
  grid.replaceChildren();
  const addAction = (label: string, fn: () => void) => {
    const b = el("button", "bf-btn bf-btn--primary", label);
    b.addEventListener("click", fn);
    actions.append(b);
  };

  if (v === "projects") {
    if (api) projects = await api.listProjects();
    addAction("＋ 新建项目", () => void createFrom("product", project.title || "未命名项目"));
    addAction("打开外部项目", () => void doOpen());
    if (!projects.length) grid.append(el("div", "bf-empty", "还没有项目，点「新建项目」从模板开一个。"));
    for (const [i, p] of projects.entries())
      grid.append(card("▦", TINTS[i % TINTS.length], p.project.title,
        `${p.project.fps}fps · ${p.project.duration_seconds}s · ${p.project.shots.length} 个镜头`,
        p.project.resolution, () => { void load(p.dir); showView("editor"); }));
    return;
  }
  if (v === "templates") {
    if (api) templates = await api.listTemplates();
    for (const [i, t] of templates.entries())
      grid.append(card("◇", TINTS[i % TINTS.length], t.name,
        `${t.aspect} · ${t.fps}fps · ${t.duration}s`, t.id,
        () => void createFrom(t.id, t.name)));
    return;
  }
  if (v === "assets") {
    if (api && dir) assets = await api.listAssets(dir);
    addAction("＋ 导入素材", () => void importAssets());
    for (const [i, name] of assets.entries()) {
      const ext = name.split(".").pop()?.toLowerCase() ?? "";
      const icon = ["png","jpg","jpeg","webp","gif","svg"].includes(ext) ? "▣"
        : ["mp3","wav","m4a"].includes(ext) ? "♫" : "▶";
      grid.append(card(icon, TINTS[i % TINTS.length], name,
        `assets/${name}`, ext, () => void loadStage(stageId)));
    }
    if (!assets.length) grid.append(el("div", "bf-empty", "素材为空，点「导入素材」添加图片 / 视频 / 音频。"));
    renderAssets();
    return;
  }
  const items: [string, string, string, string][] = [
    ["✳", "智能体桥接", "ws://127.0.0.1:4510/bridge · v:1 消息 · 断线指数退避", "bridge"],
    ["◈", "MCP 工具 9 个", "open / list_shots / read_shot / write_shot / set_caption / set_timing / get_selection / preview_frame / render", "mcp"],
    ["◇", "Skill", "skills add bobbyfilm/bobbyfilm · AGENTS.md 手册", "skill"],
    ["▤", "影片规范 v1", "bobbyfilm.html · project.bobby.json · draw(t) · 逐帧并行渲染", "spec"],
  ];
  for (const [i, [art, title, sub, tag]] of items.entries())
    grid.append(card(art, TINTS[i % TINTS.length], title, sub, tag, () => { inspectorTab = "settings"; renderInspector(); }));
  addAction("打开智能体窗口", () => setChat(true));
}

async function createFrom(templateId: string, title: string): Promise<void> {
  if (!api) return;
  const made = await api.createProject(templateId, `${title} · 副本`);
  if (made) { await load(made); showView("editor"); status(`已从 ${templateId} 新建项目`); }
}
async function importAssets(): Promise<void> {
  if (!api || !dir) return;
  const added = await api.importAssets(dir);
  if (added.length) {
    assets = await api.listAssets(dir);
    renderAssets();
    status(`导入 ${added.length} 个素材`);
    if (view === "assets") void renderHome("assets");
  }
}

/* ───────── 导航项目 / 镜头库 / 素材 ───────── */
async function renderNavProjects(): Promise<void> {
  if (!api) return;
  projects = await api.listProjects();
  const box = $("bf-nav-projects");
  box.replaceChildren();
  for (const p of projects.slice(0, 12)) {
    const b = el("button", "bf-nav-project", `▦  ${p.project.title}`);
    b.dataset.active = String(p.dir === dir);
    b.addEventListener("click", () => { void load(p.dir); showView("editor"); });
    box.append(b);
  }
  if (!projects.length) box.append(el("div", "bf-empty", "暂无项目"));
}
function renderLibrary(): void {
  libraryList.replaceChildren();
  for (const id of shotIds) {
    const item = el("button", "bf-shot");
    item.dataset.active = String(id === stageId);
    item.append(el("span", "bf-shot-thumb"));
    const name = el("span", "bf-shot-name", id);
    item.append(name);
    const clip = project.shots.find(s => s.id === id);
    if (clip) item.title = `${clip.in.toFixed(2)}s → ${clip.out.toFixed(2)}s · ${clip.track}`;
    item.addEventListener("click", () => { void loadStage(id); status(`预览镜头：${id}`); renderLibrary(); });
    libraryList.append(item);
  }
  if (!shotIds.length) libraryList.append(el("div", "bf-empty", "拖入素材或新建镜头"));
}
function renderAssets(): void {
  assetList.replaceChildren();
  for (const name of assets.slice(0, 20)) {
    const row = el("div", "bf-asset");
    row.append(el("span", "bf-asset-icon", "▣"), el("span", "bf-asset-name", name));
    assetList.append(row);
  }
  if (!assets.length) assetList.append(el("div", "bf-empty", "未导入素材"));
}

/* ───────── 时间轴 ───────── */
function kindOf(s: Shot): string {
  if (s.kind) return s.kind;
  if (s.track === "captions") return "text";
  if (s.track === "audio") return "audio";
  return s.id.startsWith("cap") ? "text" : "page";
}
function renderTimeline(): void {
  trackheadList.replaceChildren();
  tracksBody.replaceChildren();
  ruler.replaceChildren();
  const duration = Math.max(project.duration_seconds, ...project.shots.map(s => s.out), 1);
  for (let s = 0; s <= Math.ceil(duration); s++) {
    const mark = el("span", "bf-ruler-mark", `${s}s`);
    mark.style.left = `${s * zoom}px`;
    ruler.append(mark);
  }
  const tracks = [...new Set(project.shots.map(s => s.track || "video-1"))];
  if (!tracks.length) tracks.push("video-1", "captions");
  for (const track of tracks) {
    trackheadList.append(el("div", "bf-track-label", track));
    const row = el("div", "bf-track");
    row.dataset.track = track;
    project.shots.forEach((shot, i) => {
      if ((shot.track || "video-1") !== track) return;
      const clip = el("div", "bf-clip", shot.id);
      clip.dataset.selected = String(i === selected);
      clip.dataset.kind = kindOf(shot);
      clip.style.left = `${shot.in * zoom}px`;
      clip.style.width = `${Math.max(12, (shot.out - shot.in) * zoom)}px`;
      clip.title = `${shot.id} · ${shot.in.toFixed(2)}s → ${shot.out.toFixed(2)}s`;
      clip.addEventListener("click", ev => {
        ev.stopPropagation();
        selected = i; inspectorTab = "clip";
        renderTimeline(); renderInspector();
        send("selection.changed", { shot: shot.id, rev });
      });
      row.append(clip);
    });
    tracksBody.append(row);
  }
  playhead.style.left = `${px(frame)}px`;
  $("bf-zoom-label").textContent = `${Math.round(zoom / 75 * 100)}%`;
  $("bf-transport-meta").textContent = `${fps} fps · ${project.resolution} · ${project.aspect}`;
}
function renderInspector(): void {
  inspectorBody.replaceChildren();
  const tabs = el("div", "bf-tabs");
  for (const [key, label] of [["clip", "片段"], ["project", "项目"], ["settings", "设置"]] as const) {
    const b = el("button", "bf-tab", label);
    b.dataset.active = String(inspectorTab === key);
    b.addEventListener("click", () => { inspectorTab = key; void renderInspectorAsync(); });
    tabs.append(b);
  }
  inspectorBody.append(tabs);
  void renderInspectorAsync();
}
async function renderInspectorAsync(): Promise<void> {
  const field = (label: string, value: string | number, on: (v: string) => void, type = "text") => {
    const wrap = el("label", "bf-field-row");
    const input = el("input", "bf-field") as HTMLInputElement;
    input.type = type; input.value = String(value);
    input.addEventListener("change", () => on(input.value));
    wrap.append(el("span", "", label), input);
    inspectorBody.append(wrap);
  };
  const select = (label: string, options: string[], value: string, on: (v: string) => void) => {
    const wrap = el("label", "bf-field-row");
    const s = el("select", "bf-field") as HTMLSelectElement;
    for (const o of options) {
      const opt = el("option", "", o) as HTMLOptionElement;
      opt.value = o; opt.selected = o === value;
      s.append(opt);
    }
    s.addEventListener("change", () => on(s.value));
    wrap.append(el("span", "", label), s);
    inspectorBody.append(wrap);
  };
  const note = (text: string) => inspectorBody.append(el("p", "bf-note", text));

  inspectorBody.querySelectorAll(".bf-field-row, .bf-note, .bf-btn, .bf-empty, .bf-inspector-head").forEach(n => n.remove());

  if (inspectorTab === "settings") {
    inspectorBody.append(el("div", "bf-inspector-head", "本地设置 · models.json"));
    let models: Record<string, unknown> = {};
    if (api) models = await api.readModels();
    field("桥接地址", String(models.bridge_url ?? "ws://127.0.0.1:4510/bridge"), v => {
      models.bridge_url = v; if (api) void api.writeModels(models);
    });
    field("渲染线程", Number(models.render_workers ?? 8), v => {
      models.render_workers = Number(v) || 8; if (api) void api.writeModels(models);
    }, "number");
    for (const k of ["openai_key", "elevenlabs_key", "google_key"]) {
      field(k, String(models[k] ?? ""), v => { models[k] = v; if (api) void api.writeModels(models); });
    }
    note(`智能体桥：ws://127.0.0.1:4510/bridge\n消息 v:1 · rev ${rev}\nMCP 工具 9 个\n密钥留空即禁用对应能力`);
    const b = el("button", "bf-btn", "打开项目目录");
    b.addEventListener("click", () => { if (api && dir) void api.reveal(dir); });
    inspectorBody.append(b);
    return;
  }
  if (inspectorTab === "project") {
    inspectorBody.append(el("div", "bf-inspector-head", "项目参数"));
    field("片名", project.title, v => { project.title = v; void save(); $("bf-project-title").textContent = v; });
    field("帧率", project.fps, v => {
      const n = [24, 25, 30, 60].includes(Number(v)) ? Number(v) : fps;
      project.fps = n; fps = n; void save(); renderTimeline(); seek(0);
    }, "number");
    select("分辨率", ["480p", "720p", "1080p", "4k"], project.resolution, v => {
      project.resolution = v; void save(); renderTimeline();
    });
    field("时长（秒）", project.duration_seconds, v => {
      project.duration_seconds = Number(v) || 0; void save(); renderTimeline();
    }, "number");
    note(`目录 ${dir}\n规范 bobbyfilm.html · draw(t)\n${project.aspect} · ${shotIds.length} 镜头\n素材 ${assets.length} 个`);
    return;
  }
  const shot = project.shots[selected];
  if (!shot) { inspectorBody.append(el("div", "bf-empty", "选中一个片段查看属性")); return; }
  inspectorBody.append(el("div", "bf-inspector-head", `片段 · ${shot.id}`));
  field("镜头 ID", shot.id, v => {
    if (!shotIds.includes(v)) return;
    const old = shot.id; shot.id = v;
    if (stageId === old) void loadStage(v);
    void save(); renderTimeline(); renderLibrary();
  });
  field("入点（秒）", shot.in, v => { shot.in = Number(v) || 0; void save(); renderTimeline(); }, "number");
  field("出点（秒）", shot.out, v => { shot.out = Number(v) || 0; void save(); renderTimeline(); }, "number");
  select("轨道", [...new Set([...project.shots.map(s => s.track), "video-1", "video-2", "captions", "audio"])],
    shot.track, v => { shot.track = v; void save(); renderTimeline(); });
  const b = el("button", "bf-btn", "在舞台预览此镜头");
  b.addEventListener("click", () => void loadStage(shot.id));
  inspectorBody.append(b);
  note(`时间码 ${code(frame)}\n帧 ${frame} / ${Math.round(project.duration_seconds * fps)}\n类型 ${kindOf(shot)}`);
}

async function save(): Promise<void> {
  if (api && dir) await api.saveProject(dir, project);
  rev++;
  $("bf-agent-rev").textContent = `rev ${rev}`;
  send("shot.write", { id: project.shots[selected]?.id ?? "", rev });
}

/* ───────── 播放与定位 ───────── */
function seek(f: number): void {
  const total = Math.max(1, Math.round(project.duration_seconds * fps));
  frame = Math.min(total - 1, Math.max(0, Math.round(f)));
  const c = code(frame);
  timecode.textContent = c;
  $("bf-transport-code").textContent = c;
  playhead.style.left = `${px(frame)}px`;
  drawStage();
  send("cursor.moved", { frame, seconds: seconds(frame) });
}
function tick(now: number): void {
  if (playing && lastTime) {
    const next = frame + ((now - lastTime) / 1000) * fps;
    const total = Math.max(1, Math.round(project.duration_seconds * fps));
    if (next >= total) { playing = false; seek(0); }
    else seek(next);
  }
  lastTime = now;
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

/* ───────── 项目加载 ───────── */
async function load(dirPath?: string | null): Promise<void> {
  if (!api) { status("请在 bobbyfilm 桌面应用里打开以加载项目"); return; }
  const data = await api.loadProject(dirPath ?? undefined);
  dir = data.dir;
  project = data.project;
  shotIds = data.shots;
  fps = Number(project.fps) || 30;
  frame = 0; rev = 0;
  selected = project.shots.length ? 0 : -1;
  canvas.dataset.aspect = project.aspect;
  $("bf-project-title").textContent = project.title || "未命名";
  $("bf-agent-rev").textContent = "rev 0";
  renderLibrary(); renderTimeline(); renderInspector();
  assets = await api.listAssets(dir);
  renderAssets();
  void renderNavProjects();
  timecode.textContent = code(0);
  status(`${project.title || "未命名"} · ${fps}fps · ${shotIds.length} 个镜头 · ${project.resolution}`);
  const first = clipAt(0)?.id ?? shotIds[0];
  if (first) await loadStage(first);
  seek(0);
}

/* ───────── 本地 MCP 工具（智能体真执行） ───────── */
const ok = (data: unknown, summary: string, changes?: ToolResult["changes"]): ToolResult =>
  ({ ok: true, data, summary, changes });
const fail = (summary: string): ToolResult => ({ ok: false, data: null, summary });

async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const shot = project.shots[selected];
  const id = String(args.id ?? shot?.id ?? shotIds[0] ?? "");
  switch (name) {
    case "bobbyfilm.open": {
      if (!api) return fail("本地文件桥未加载");
      if (args.list || !args.template) {
        const list = await api.listTemplates();
        return ok(list, `可用模板 ${list.length} 套：${list.map(t => `${t.name}(${t.id})`).join("、")}`);
      }
      const made = await api.createProject(String(args.template), `智能体 · ${args.template}`);
      if (!made) return fail("模板不存在");
      await load(made); showView("editor");
      return ok({ dir: made, title: project.title }, `已按 ${args.template} 新建并打开「${project.title}」`);
    }
    case "list_shots":
      return ok(project.shots, `共 ${project.shots.length} 个镜头：${project.shots.map(s => `${s.id}[${s.in}-${s.out}s/${s.track}]`).join("、") || "（空）"}`);
    case "read_shot": {
      if (!api || !id) return fail("没有指定镜头");
      const html = await api.readShot(dir, id);
      return html ? ok(html.slice(0, 4000), `读到镜头 ${id}，${html.length} 字符，导出 draw(t) 规范`) : fail(`镜头 ${id} 不存在`);
    }
    case "write_shot": {
      if (!api || !id) return fail("没有指定镜头");
      const text = String(args.text ?? "").trim();
      const html = await api.readShot(dir, id);
      if (!html || !text) return fail("镜头或文本为空");
      const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const next = /<body[^>]*>([\s\S]*?)<\/body>/i.test(html)
        ? html.replace(/(<body[^>]*>)([\s\S]*?)(<\/body>)/i,
            (_m, a, _b, c) => a + `<div id="s" style="font:600 48px sans-serif;color:#F5A623">${escaped}</div>` + c)
        : html + `<div id="s">${escaped}</div>`;
      await api.writeShot(dir, id, next);
      await loadStage(id);
      await save();
      return ok({ id, bytes: next.length }, `镜头 ${id} 已改写为「${text}」，舞台已刷新`,
        [{ path: `shots/${id}/index.html`, added: 1, removed: 1, kind: "modified" }]);
    }
    case "set_caption": {
      const text = String(args.text ?? "").trim();
      if (!text) return fail("字幕文本为空");
      const capId = `cap-${project.shots.filter(s => s.id.startsWith("cap-")).length + 1}`;
      const at = shot ? shot.in : 0;
      const end = shot ? shot.out : Math.max(2, project.duration_seconds);
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:transparent;color:#fff;font:600 42px/1.4 sans-serif;text-shadow:0 2px 8px #000}</style></head><body><div id="c">${text.replace(/</g, "&lt;")}</div><script>window.draw=function(t){document.getElementById('c').style.opacity=String(Math.min(1,t/0.3));};<\/script></body></html>`;
      if (api) await api.writeShot(dir, capId, html);
      project.shots.push({ id: capId, in: at, out: end, track: "captions", kind: "text" });
      shotIds.push(capId);
      selected = project.shots.length - 1;
      await save(); renderLibrary(); renderTimeline(); renderInspector();
      return ok({ id: capId, in: at, out: end }, `已在 captions 轨加字幕「${text}」（${at}–${end}s）`,
        [{ path: `shots/${capId}/index.html`, added: 8, removed: 0, kind: "added" },
         { path: "project.bobby.json", added: 1, removed: 0, kind: "modified" }]);
    }
    case "set_timing": {
      if (!shot) return fail("没有选中片段");
      const i = Number(args.in ?? 0);
      const o = Number(args.out ?? (i + 2));
      shot.in = Math.max(0, i);
      shot.out = Math.max(shot.in + 0.1, o);
      project.duration_seconds = Math.max(project.duration_seconds, shot.out);
      await save(); renderTimeline(); renderInspector();
      return ok(shot, `片段 ${shot.id} 调整为 ${shot.in}–${shot.out}s`,
        [{ path: "project.bobby.json", added: 2, removed: 2, kind: "modified" }]);
    }
    case "get_selection":
      return ok({ shot, frame, seconds: seconds(frame), rev },
        shot ? `选中 ${shot.id}（${shot.in}–${shot.out}s / ${shot.track}），播放头第 ${frame} 帧` : "当前没有选中片段");
    case "preview_frame": {
      const f = args.frame !== undefined ? Number(args.frame)
        : args.seconds !== undefined ? Number(args.seconds) * fps : frame;
      seek(f);
      const c = clipAt(seconds(frame));
      if (c) await loadStage(c.id);
      return ok({ frame, timecode: code(frame), shot: c?.id }, `播放头定位到第 ${frame} 帧（${code(frame)}），舞台显示 ${c?.id ?? "空"}`);
    }
    case "render": {
      const r = await doExport();
      if (!r) return fail("本地文件桥未加载");
      return ok(r, r.mp4 ? `导出完成：${r.frames} 帧 → ${r.mp4}` : `导出完成：${r.frames} 帧序列 → ${r.framesDir}`);
    }
    default:
      return fail(`未知工具 ${name}`);
  }
}

let chat: ReturnType<typeof mountChat> | null = null;
chat = mountChat({
  callTool, status,
  working: on => { setStatus(true, on); dot.dataset.state = on ? "working" : "offline"; },
  send: (type, payload) => send(type, payload),
  project: () => ({ dir, title: project.title || "未命名", shots: shotIds, assets, fps }),
  save: () => save(),
  showView: v => showView(v as View),
  models: async () => (api ? api.readModels() : {}),
  snapshot: async () => (api && dir ? api.snapshot(dir) : ""),
  restore: async snap => {
    if (!api || !dir || !snap) return;
    await api.restore(dir, snap);
    await load(dir);
  },
});

/* ───────── 交互 ───────── */
function setChat(on: boolean): void {
  chatOpen = on;
  $("bf-editor-row").dataset.chat = on ? "on" : "off";
}
const KEYMAP: Record<string, string> = {
  " ": "play", j: "reverse", k: "stop", l: "forward", i: "in", o: "out",
  s: "split", Delete: "delete", "1": "select", "2": "crop", "3": "text", "4": "audio",
};
function command(action: string): void {
  const shot = project.shots[selected];
  if (action === "play") playing = !playing;
  if (action === "stop") { playing = false; seek(0); }
  if (action === "forward") seek(frame + 1);
  if (action === "reverse") seek(frame - 1);
  if (action === "in" && shot) { shot.in = seconds(frame); void save(); renderTimeline(); }
  if (action === "out" && shot) { shot.out = seconds(frame); void save(); renderTimeline(); }
  if (action === "split" && shot && seconds(frame) > shot.in && seconds(frame) < shot.out) {
    const at = seconds(frame);
    project.shots.splice(selected + 1, 0, { ...shot, id: `${shot.id}-b`, in: at });
    shot.out = at;
    void save(); renderTimeline(); renderInspector();
  }
  if (action === "delete" && shot) {
    project.shots.splice(selected, 1);
    selected = Math.min(selected, project.shots.length - 1);
    void save(); renderTimeline(); renderInspector();
  }
  send("editor.command", { action, frame });
}
window.addEventListener("keydown", e => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  if (e.ctrlKey || e.metaKey) {
    const action = ({ z: "undo", y: "redo", d: "duplicate", e: "export", o: "open" } as Record<string, string>)[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    if (action === "export") void doExport();
    else if (action === "open") void doOpen();
    else send("editor.command", { action });
    return;
  }
  const action = KEYMAP[e.key] ?? KEYMAP[e.key.toLowerCase()];
  if (!action) return;
  e.preventDefault();
  command(action);
});
$("bf-tracks").addEventListener("wheel", e => {
  e.preventDefault();
  zoom = Math.min(400, Math.max(25, zoom + (e.deltaY > 0 ? -25 : 25)));
  renderTimeline();
}, { passive: false });
$("bf-tracks").addEventListener("click", e =>
  seek(((e as MouseEvent).clientX - $("bf-tracks").getBoundingClientRect().left) / zoom * fps));

for (const b of $("bf-nav-items").querySelectorAll<HTMLElement>(".bf-nav-row"))
  b.addEventListener("click", () => showView((b.dataset.view ?? "editor") as View));
$("bf-chat-toggle").addEventListener("click", () => setChat(!chatOpen));
$("bf-import").addEventListener("click", () => void importAssets());
$("bf-play").addEventListener("click", () => command("play"));
$("bf-prev").addEventListener("click", () => command("reverse"));
$("bf-next").addEventListener("click", () => command("forward"));
$("bf-open").addEventListener("click", () => void doOpen());
$("bf-settings").addEventListener("click", () => { inspectorTab = "settings"; renderInspector(); });
$("bf-export").addEventListener("click", () => void doExport());

const tools = [
  ["分割", () => command("split")], ["删除", () => command("delete")],
  ["设入点", () => command("in")], ["设出点", () => command("out")],
] as const;
for (const [label, fn] of tools) {
  const b = el("button", "bf-btn", label);
  b.style.padding = "3px 8px"; b.style.fontSize = "11px";
  b.addEventListener("click", fn);
  $("bf-timeline-tools").append(b);
}

async function doOpen(): Promise<void> {
  if (!api) return;
  const picked = await api.openProject();
  if (picked) { await load(picked); showView("editor"); }
}
async function doExport(): Promise<ExportResult | null> {
  send("render.request", { resolution: project.resolution, fps,
    workers: Math.min(navigator.hardwareConcurrency || 4, 8) });
  status("渲染中 0%");
  setStatus(true, true);
  if (!api || !dir) return null;
  const result = await api.exportFrames(dir, project);
  status(result.mp4 ? `导出完成：${result.frames} 帧 → ${result.mp4}` : `导出完成：${result.frames} 帧序列 → ${result.framesDir}`);
  ($("bf-agent-bar-fill") as HTMLElement).style.width = "100%";
  setStatus(true);
  return result;
}
if (api) api.onExportProgress(p => {
  status(`渲染中 ${p.percent}%（${p.frame}/${p.total} 帧）`);
  ($("bf-agent-bar-fill") as HTMLElement).style.width = `${p.percent}%`;
});

setChat(true);
showView("editor");
void load();
