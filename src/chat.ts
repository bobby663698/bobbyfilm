import { $, el } from "./api.ts";

/* ───────── 类型 ───────── */
export type Change = { path: string; added: number; removed: number; kind: "added" | "modified" | "deleted" };
export type ToolResult = { ok: boolean; data: unknown; summary: string; changes?: Change[] };
export type ChatContext = {
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
  snapshot: () => Promise<string>;
  restore: (snap: string) => Promise<void>;
  status: (text: string) => void;
  working: (on: boolean) => void;
  send: (type: string, payload: Record<string, unknown>) => void;
  project: () => { dir: string; title: string; shots: string[]; assets: string[]; fps: number };
  save: () => Promise<void>;
  showView: (v: string) => void;
  models: () => Promise<Record<string, unknown>>;
};
type Plan = { name: string; args: Record<string, unknown>; note: string; confirm?: boolean };
type ToolRun = {
  name: string; args: Record<string, unknown>; note: string;
  state: "run" | "done" | "fail" | "skip"; input: string; output: string; ms: number;
  result?: ToolResult; card: HTMLElement | null;
};
type Turn = {
  id: string; at: number; ask: string; refs: string[];
  reply: string; acts: string[]; tools: ToolRun[]; changes: Change[];
  state: "running" | "done" | "fail" | "stopped"; error?: string; snapshot?: string;
};
type Session = { id: string; title: string; at: number; turns: Turn[] };

const TOOL_LABEL: Record<string, string> = {
  "bobbyfilm.open": "打开影片", list_shots: "列出镜头", read_shot: "读取镜头",
  write_shot: "写入镜头", set_caption: "设置字幕", set_timing: "调整时间",
  get_selection: "读取选区", preview_frame: "预览帧", render: "渲染导出",
};
const SKILLS = [
  { id: "title", name: "改标题", note: "换掉当前镜头的主标题", text: "把标题改成 " },
  { id: "caption", name: "加字幕", note: "在 captions 轨加一条", text: "加一条字幕：" },
  { id: "cut", name: "卡点剪辑", note: "按节拍切片段", text: "从 2 秒到 8 秒" },
  { id: "export", name: "导出成片", note: "逐帧渲染并合成 mp4", text: "导出成 mp4" },
];
const BLANK_TITLE = "新对话";
const ASK_OPTIONS = ["这个项目有哪些镜头", "跳到第 60 帧看看", "把标题改成 bobbyfilm", "导出成 mp4"];

const now = () => Date.now();
const uid = () => Math.random().toString(36).slice(2, 10);
const brief = (v: unknown, cap = 400): string => {
  let s = "";
  try { s = typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? ""; } catch { s = String(v); }
  return s.length > cap ? s.slice(0, cap) + " …" : s;
};
const when = (t: number): string => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* 无存储 */ } },
};

/* ───────── 意图解析 ───────── */
function plan(text: string, refs: string[]): { plans: Plan[]; ask: boolean } {
  const plans: Plan[] = [];
  const firstRef = refs[0];

  if (/导出|渲染|出片|生成视频|合成|mp4/i.test(text)) {
    plans.push({ name: "render", args: {}, note: "逐帧渲染后合成", confirm: true });
  }
  if (/模板|新建|做一个|开个|生成.*(片|视频)/.test(text)) {
    const known = ["product", "mosaic-reveal", "2d-scene", "vertical-ads", "lesson", "slides", "charts", "beat-cut"];
    const hit = known.find(k => text.toLowerCase().includes(k));
    plans.push({ name: "bobbyfilm.open", args: hit ? { template: hit } : { list: true },
                 note: hit ? `按 ${hit} 新建` : "列出模板", confirm: !!hit });
  }
  if (/列出.*镜头|有哪些镜头|镜头列表|镜头都有|几个镜头/.test(text)) {
    plans.push({ name: "list_shots", args: {}, note: "读项目镜头表" });
  }
  const at = /@([a-z0-9_-]+)/i.exec(text);
  if (at || /读(取)?镜头|查看镜头|镜头内容|打开镜头/.test(text)) {
    plans.push({ name: "read_shot", args: { id: at?.[1] ?? firstRef }, note: "读镜头网页源码" });
  }
  const cap = /加(一条)?字幕[:：]?\s*(.+)$/.exec(text) || /字幕[:：]\s*(.+)$/.exec(text);
  if (cap) plans.push({ name: "set_caption", args: { text: (cap[2] || cap[1] || "").trim() }, note: "写 captions 轨" });
  const words = /(?:文字|标题|文案|改成|改为|设为|换成)\s*[「"']?([^」"'，。]{1,40})/.exec(text);
  if (words && !cap) plans.push({ name: "write_shot", args: { text: words[1].trim(), id: firstRef }, note: "改镜头文本" });
  const secs = [...text.matchAll(/(\d+(?:\.\d+)?)\s*秒/g)].map(m => Number(m[1]));
  if (secs.length && /时长|入点|出点|从|到|剪|设(定|置)/.test(text)) {
    plans.push({ name: "set_timing", args: { in: secs[0] ?? 0, out: secs[1] ?? null }, note: "改片段时间" });
  }
  if (/选中|当前(选|片段)|焦点|选区/.test(text)) {
    plans.push({ name: "get_selection", args: {}, note: "读当前选区" });
  }
  const frame = /第\s*(\d+)\s*帧/.exec(text);
  const sec = /第\s*(\d+(?:\.\d+)?)\s*秒/.exec(text);
  if (/预览|跳到|定位|看.*帧/.test(text) || frame || sec) {
    plans.push({ name: "preview_frame",
                 args: frame ? { frame: Number(frame[1]) } : sec ? { seconds: Number(sec[1]) } : {},
                 note: "移动播放头" });
  }
  const seen = new Set<string>();
  const unique = plans.filter(p => {
    const k = p.name + JSON.stringify(p.args);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { plans: unique.slice(0, 6), ask: unique.length === 0 };
}

/* ───────── 面板 ───────── */
export function mountChat(ctx: ChatContext) {
  const thread = $("bf-chat-thread");
  const turnsBox = $("bf-chat-turns");
  const blank = $("bf-chat-blank");
  const input = $("bf-chat-input") as HTMLTextAreaElement;
  const cards = $("bf-composer-cards");
  const jump = $("bf-jump-latest");
  const sendBtn = $("bf-chat-send");
  const hint = $("bf-chat-hint");
  const titleBtn = $("bf-chat-project");
  const chatBox = $("bf-chat");

  let sessions: Session[] = [];
  let current: Session = { id: uid(), title: BLANK_TITLE, at: now(), turns: [] };
  let busy = false;
  let stopFlag = false;
  let currentTurn: Turn | null = null;
  let pops: HTMLElement[] = [];
  let draftRefs: string[] = [];
  let allowAlways = new Set<string>();
  try { allowAlways = new Set(JSON.parse(ls.get("bobbyfilm.agent.allow") ?? "[]") as string[]); }
  catch { allowAlways = new Set(); }

  const storeKey = () => `bobbyfilm.chat.${ctx.project().dir || "demo"}`;
  function loadStore(): void {
    try {
      const raw = JSON.parse(ls.get(storeKey()) ?? "null") as { sessions: Session[]; current: string } | null;
      if (!raw?.sessions?.length) return;
      sessions = raw.sessions.map(s => ({
        ...s,
        turns: (s.turns || []).map(t => ({ ...t, tools: (t.tools || []).map(x => ({ ...x, card: null })) })),
      })) as Session[];
      current = sessions.find(s => s.id === raw.current) ?? sessions[0];
    } catch { /* 首次运行 */ }
  }
  function saveStore(): void {
    if (!sessions.find(s => s.id === current.id) && current.turns.length) sessions.unshift(current);
    current.at = now();
    sessions = sessions.filter(s => s.turns.length).slice(0, 24);
    /* 卡片的 DOM 节点与工具结果不能进 JSON：只留可序列化的字段 */
    const plain = (s: Session) => ({
      ...s,
      turns: s.turns.map(t => ({
        ...t,
        tools: t.tools.map(r => ({ name: r.name, args: r.args, note: r.note, state: r.state,
                                   input: r.input, output: r.output, ms: r.ms })),
      })),
    });
    ls.set(storeKey(), JSON.stringify({ sessions: sessions.map(plain), current: current.id }));
  }

  let pinned = true;
  thread.addEventListener("scroll", () => {
    pinned = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    jump.hidden = pinned;
  });
  const toBottom = (): void => { thread.scrollTop = thread.scrollHeight; jump.hidden = true; pinned = true; };
  const keepBottom = (): void => { if (pinned) toBottom(); };
  jump.addEventListener("click", toBottom);

  /* ── 一轮的 DOM ── */
  function renderTurn(turn: Turn): HTMLElement {
    const t = el("div", "bf-turn");
    t.dataset.id = turn.id;

    if (turn.ask) {
      const ask = el("div", "bf-ask");
      const bubble = el("div", "bf-ask-bubble",
        turn.refs.length ? `${turn.ask}  ${turn.refs.map(r => "@" + r).join(" ")}` : turn.ask);
      ask.append(bubble);
      t.append(ask);
    }

    if (turn.acts.length) {
      const acts = el("div", "bf-acts");
      for (const a of turn.acts) acts.append(el("div", "bf-act", `· ${a}`));
      t.append(acts);
    }

    const tools = el("div", "bf-tools");
    for (const run of turn.tools) tools.append(toolCard(run));
    t.append(tools);

    const reply = el("div", "bf-reply", turn.reply);
    t.append(reply);

    if (turn.changes.length) t.append(changesCard(turn));

    const meta = el("div", "bf-turn-meta");
    meta.dataset.keep = String(turn.id === current.turns[current.turns.length - 1]?.id);
    meta.append(el("span", "", when(turn.at)));
    if (turn.state === "running") meta.append(el("span", "", "进行中"));
    if (turn.state === "stopped") meta.append(el("span", "", "已停止"));
    if (turn.state === "fail") meta.append(el("span", "", turn.error ?? "失败"));
    const copy = el("button", "bf-link-btn", "复制");
    copy.addEventListener("click", () => {
      const nav = navigator as unknown as { clipboard?: { writeText?: (s: string) => Promise<void> } };
      void nav.clipboard?.writeText?.(turn.reply || turn.ask);
    });
    meta.append(copy);
    if (turn.snapshot && turn.state !== "running") {
      const undo = el("button", "bf-link-btn", "撤销这一轮");
      undo.addEventListener("click", () => void undoTurn(turn));
      meta.append(undo);
    }
    t.append(meta);
    return t;
  }

  function toolCard(run: ToolRun): HTMLElement {
    const card = el("div", "bf-tool-step");
    card.dataset.state = run.state === "skip" ? "fail" : run.state;
    card.dataset.open = "false";
    const head = el("button", "bf-tool-step-head");
    head.append(el("span", "bf-tool-step-icon", run.state === "run" ? "" : run.state === "fail" ? "!" : "◇"),
                el("span", "bf-tool-step-title", TOOL_LABEL[run.name] ?? run.name),
                el("span", "bf-tool-step-spacer"),
                el("span", "bf-tool-step-hint", hintOf(run)),
                el("span", "bf-tool-step-chevron", "›"));
    const body = el("div", "bf-tool-step-body");
    body.hidden = true;
    const inBlock = el("div", "bf-tool-io-block");
    inBlock.append(el("div", "bf-tool-io-label", "INPUT"), el("pre", "bf-tool-io-pre", run.input));
    const outBlock = el("div", "bf-tool-io-block");
    outBlock.append(el("div", "bf-tool-io-label", "OUTPUT"), el("pre", "bf-tool-io-pre", run.output || "—"));
    body.append(inBlock, outBlock);
    head.addEventListener("click", () => {
      const open = card.dataset.open === "true";
      card.dataset.open = String(!open);
      body.hidden = open;
    });
    card.append(head, body);
    run.card = card;
    return card;
  }
  const hintOf = (run: ToolRun): string =>
    run.state === "run" ? "运行中"
      : run.state === "fail" ? "失败"
      : run.state === "skip" ? "未允许"
      : `${run.ms} ms`;

  function updateTool(run: ToolRun): void {
    const card = run.card;
    if (!card) return;
    card.dataset.state = run.state === "skip" ? "fail" : run.state;
    const icon = card.querySelector(".bf-tool-step-icon") as HTMLElement | null;
    const h = card.querySelector(".bf-tool-step-hint") as HTMLElement | null;
    const pres = card.querySelectorAll(".bf-tool-io-pre");
    if (icon) icon.textContent = run.state === "run" ? "" : run.state === "fail" ? "!" : "◇";
    if (h) h.textContent = hintOf(run);
    if (pres[0]) pres[0].textContent = run.input;
    if (pres[1]) pres[1].textContent = run.output || "—";
  }

  function changesCard(turn: Turn): HTMLElement {
    const box = el("div", "bf-changes");
    for (const c of turn.changes.slice(0, 6)) {
      const row = el("button", "bf-change-row");
      row.append(el("span", "", c.kind === "added" ? "＋" : c.kind === "deleted" ? "－" : "◆"),
                 el("span", "bf-change-name", c.path),
                 el("span", "bf-change-stat",
                   [c.added ? `+${c.added}` : "", c.removed ? `−${c.removed}` : ""].filter(Boolean).join(" ") || "已修改"));
      row.addEventListener("click", () => {
        const nav = navigator as unknown as { clipboard?: { writeText?: (s: string) => Promise<void> } };
        void nav.clipboard?.writeText?.(c.path);
      });
      box.append(row);
    }
    if (turn.changes.length > 6) box.append(el("div", "bf-change-foot", `还有 ${turn.changes.length - 6} 个文件`));
    return box;
  }

  /* ── 执行 ── */
  async function runTurn(ask: string, refs: string[] = []): Promise<void> {
    if (busy) return;
    busy = true; stopFlag = false;
    blank.hidden = true;
    const turn: Turn = { id: uid(), at: now(), ask, refs, reply: "", acts: [], tools: [],
                         changes: [], state: "running" };
    current.turns.push(turn);
    currentTurn = turn;
    if (current.title === BLANK_TITLE) current.title = ask.slice(0, 18);
    renderTitle();
    turnsBox.append(renderTurn(turn));
    toBottom();
    ctx.working(true);
    sendBtn.dataset.mode = "stop";
    sendBtn.textContent = "■";
    hint.textContent = "执行中 · Esc 停止";
    ctx.send("chat.turn", { text: ask, refs });

    try { turn.snapshot = await ctx.snapshot(); } catch { turn.snapshot = undefined; }

    const { plans, ask: needAsk } = plan(ask, refs);
    if (needAsk) {
      turn.reply = "要我做哪一件？";
      turn.state = "done";
      askQuestion(ASK_OPTIONS, answer => {
        turn.reply = `好，按「${answer}」来。`;
        finishTurn(turn);
        void runTurn(answer, refs);
      });
      return;
    }

    const replies: string[] = [];
    let failed = false;
    const turnNode = (): HTMLElement | null =>
      turnsBox.querySelector(`.bf-turn[data-id="${turn.id}"]`) as HTMLElement | null;

    for (const p of plans) {
      if (stopFlag) { turn.state = "stopped"; break; }
      const run: ToolRun = { name: p.name, args: p.args, note: p.note, state: "run",
                             input: brief(p.args), output: "", ms: 0, card: null };
      turn.tools.push(run);
      turn.acts.push(actLine(p.name, p.args));
      const node = turnNode();
      const actsBox = node?.querySelector(".bf-acts") as HTMLElement | null;
      if (actsBox) actsBox.append(el("div", "bf-act", `· ${actLine(p.name, p.args)}`));
      else if (node) {
        const acts = el("div", "bf-acts");
        for (const a of turn.acts) acts.append(el("div", "bf-act", `· ${a}`));
        node.insertBefore(acts, node.querySelector(".bf-tools"));
      }
      const toolsBox = node?.querySelector(".bf-tools") as HTMLElement | null;
      if (toolsBox) toolsBox.append(toolCard(run));
      keepBottom();

      if (p.confirm && !allowAlways.has(p.name)) {
        const allowed = await confirmTool(p.name, p.args);
        if (!allowed) { run.state = "skip"; updateTool(run); continue; }
      }

      const at = performance.now();
      try {
        const r = await ctx.callTool(p.name, p.args);
        run.ms = Math.round(performance.now() - at);
        run.result = r;
        run.state = r.ok ? "done" : "fail";
        run.output = brief(r.data ?? r.summary);
        if (r.changes?.length) mergeChanges(turn, r.changes);
        replies.push(r.summary);
        if (!r.ok) failed = true;
      } catch (e) {
        run.ms = Math.round(performance.now() - at);
        run.state = "fail";
        run.output = String(e);
        failed = true;
        replies.push(`${TOOL_LABEL[p.name] ?? p.name} 失败`);
      }
      updateTool(run);
      keepBottom();
    }

    if (turn.state !== "stopped") turn.state = failed ? "fail" : "done";
    turn.reply = replies.join("\n") || (turn.state === "stopped" ? "已停止。" : "完成。");
    finishTurn(turn);
  }

  function actLine(name: string, args: Record<string, unknown>): string {
    const id = String(args.id ?? "");
    switch (name) {
      case "list_shots": return "看项目里的镜头表";
      case "read_shot": return `读镜头 ${id || "当前选中"}`;
      case "write_shot": return "改写镜头网页里的文字";
      case "set_caption": return "在字幕轨加一条";
      case "set_timing": return "调整片段的入出点";
      case "preview_frame": return "移动播放头并刷新舞台";
      case "render": return "逐帧渲染并合成";
      case "bobbyfilm.open": return "打开或新建影片";
      default: return "读取当前选区";
    }
  }
  function mergeChanges(turn: Turn, changes: Change[]): void {
    for (const c of changes) {
      const hit = turn.changes.find(x => x.path === c.path);
      if (hit) { hit.added += c.added; hit.removed += c.removed; hit.kind = "modified"; }
      else turn.changes.push({ ...c });
    }
  }
  function finishTurn(turn: Turn): void {
    if (turn.state === "running") turn.state = "done";
    const node = turnsBox.querySelector(`.bf-turn[data-id="${turn.id}"]`) as HTMLElement | null;
    if (node) node.replaceWith(renderTurn(turn));
    busy = false; currentTurn = null;
    sendBtn.dataset.mode = "send";
    sendBtn.textContent = "↑";
    hint.textContent = "Enter 发送 · Shift+Enter 换行 · Esc 停止";
    ctx.working(false);
    ctx.status(turn.state === "fail" ? "智能体 · 有工具失败" : "智能体 · 就绪");
    saveStore();
    void ctx.save();
    toBottom();
  }

  async function undoTurn(turn: Turn): Promise<void> {
    if (!turn.snapshot) return;
    await ctx.restore(turn.snapshot);
    current.turns = current.turns.filter(t => t.id !== turn.id);
    const node = turnsBox.querySelector(`.bf-turn[data-id="${turn.id}"]`);
    node?.remove();
    ctx.status("已撤销这一轮，项目文件回到之前");
    saveStore();
    void ctx.save();
    blank.hidden = current.turns.length > 0;
  }

  /* ── 权限 / 问题卡（composer 上方） ── */
  function clearCards(): void { cards.replaceChildren(); }

  function confirmTool(name: string, args: Record<string, unknown>): Promise<boolean> {
    return new Promise(resolve => {
      const card = el("div", "bf-card-ask");
      card.setAttribute("role", "alertdialog");
      const head = el("div", "bf-card-ask-head");
      head.append(el("span", "", "⛨"), el("span", "", `智能体想要${TOOL_LABEL[name] ?? name}`));
      const body = el("div", "bf-card-ask-body", brief(args, 240) || "（无参数）");
      const actions = el("div", "bf-card-ask-actions");
      const done = (v: boolean) => { card.remove(); resolve(v); };
      const deny = el("button", "bf-choice", "不允许");
      deny.addEventListener("click", () => done(false));
      const once = el("button", "bf-choice", "允许");
      once.dataset.weight = "primary";
      once.addEventListener("click", () => done(true));
      const always = el("button", "bf-choice", "总是允许");
      always.addEventListener("click", () => {
        allowAlways.add(name);
        ls.set("bobbyfilm.agent.allow", JSON.stringify([...allowAlways]));
        done(true);
      });
      actions.append(deny, once, always);
      card.append(head, body, actions);
      clearCards();
      cards.append(card);
      keepBottom();
    });
  }

  function askQuestion(options: string[], onAnswer: (text: string) => void): void {
    const card = el("div", "bf-card-ask");
    const head = el("div", "bf-card-ask-head");
    head.append(el("span", "", "?"), el("span", "", "要我做哪一件？"));
    const actions = el("div", "bf-card-ask-actions");
    actions.style.flexDirection = "column";
    for (const [i, opt] of options.entries()) {
      const row = el("button", "bf-choice");
      row.style.width = "100%";
      row.append(el("span", "bf-choice-key", String(i + 1)), el("span", "", opt));
      row.addEventListener("click", () => { clearCards(); onAnswer(opt); });
      actions.append(row);
    }
    const otherRow = el("div", "bf-choice");
    otherRow.style.width = "100%";
    const field = el("input", "bf-field") as HTMLInputElement;
    field.placeholder = "其他…";
    field.style.flex = "1";
    const go = el("button", "bf-choice", "发送");
    const sendOther = () => {
      const v = field.value.trim();
      if (!v) return;
      clearCards();
      onAnswer(v);
    };
    go.addEventListener("click", sendOther);
    field.addEventListener("keydown", e => { if ((e as KeyboardEvent).key === "Enter") sendOther(); });
    otherRow.append(field, go);
    actions.append(otherRow);
    card.append(head, actions);
    clearCards();
    cards.append(card);
    keepBottom();
  }

  /* ── 会话 ── */
  function renderTitle(): void {
    const name = ctx.project().title || "未命名";
    titleBtn.textContent = current.title === BLANK_TITLE ? name : current.title;
    titleBtn.title = `${name} · ${current.turns.length} 轮`;
  }
  function renderAll(): void {
    turnsBox.replaceChildren();
    for (const t of current.turns) turnsBox.append(renderTurn(t));
    blank.hidden = current.turns.length > 0;
    renderTitle();
    toBottom();
  }
  function newSession(): void {
    if (current.turns.length) sessions.unshift(current);
    current = { id: uid(), title: BLANK_TITLE, at: now(), turns: [] };
    renderAll();
    saveStore();
    input.focus();
  }

  function popover(anchor: HTMLElement, build: (pop: HTMLElement) => void): void {
    closePops();
    const pop = el("div", "bf-pop");
    const rect = anchor.getBoundingClientRect();
    const host = chatBox.getBoundingClientRect();
    pop.style.left = `${Math.max(8, rect.left - host.left)}px`;
    pop.style.bottom = `${Math.max(8, host.bottom - rect.top + 6)}px`;
    build(pop);
    chatBox.append(pop);
    pops.push(pop);
    setTimeout(() => {
      const off = (e: MouseEvent) => {
        if (!pop.contains(e.target as Node) && e.target !== anchor) {
          closePops();
          document.removeEventListener("mousedown", off);
        }
      };
      document.addEventListener("mousedown", off);
    }, 0);
  }
  function closePops(): void { for (const p of pops) p.remove(); pops = []; }

  $("bf-chat-history").addEventListener("click", () => {
    popover($("bf-chat-history"), pop => {
      pop.append(el("div", "bf-pop-title", "会话历史"));
      const list = el("div", "bf-sess");
      const all = [current, ...sessions.filter(s => s.id !== current.id)];
      for (const s of all) {
        const row = el("button", "bf-sess-row");
        row.dataset.active = String(s.id === current.id);
        row.append(el("span", "bf-sess-title", s.title || BLANK_TITLE),
                   el("span", "bf-sess-when", `${s.turns.length} 轮 · ${when(s.at)}`));
        row.addEventListener("click", () => { current = s; renderAll(); closePops(); });
        list.append(row);
      }
      if (!all.length) list.append(el("div", "bf-empty", "暂无对话"));
      pop.append(list, el("div", "bf-pop-sep"));
      const del = el("button", "bf-pop-row", "删除这个对话");
      del.addEventListener("click", () => {
        sessions = sessions.filter(s => s.id !== current.id);
        current = sessions[0] ?? { id: uid(), title: BLANK_TITLE, at: now(), turns: [] };
        renderAll(); saveStore(); closePops();
      });
      pop.append(del);
    });
  });

  $("bf-chat-new").addEventListener("click", () => { closePops(); newSession(); });

  $("bf-chat-more").addEventListener("click", () => {
    popover($("bf-chat-more"), pop => {
      const rename = el("button", "bf-pop-row", "重命名这个对话");
      rename.addEventListener("click", () => {
        pop.replaceChildren();
        pop.append(el("div", "bf-pop-title", "对话名称"));
        const field = el("input", "bf-field") as HTMLInputElement;
        field.value = current.title === BLANK_TITLE ? "" : current.title;
        field.style.margin = "0 6px 6px";
        const ok = el("button", "bf-pop-row", "保存");
        const commit = () => {
          const v = field.value.trim();
          if (v) current.title = v.slice(0, 40);
          renderTitle(); saveStore(); closePops();
        };
        ok.addEventListener("click", commit);
        field.addEventListener("keydown", e => { if ((e as KeyboardEvent).key === "Enter") commit(); });
        pop.append(field, ok);
        field.focus();
      });
      const clear = el("button", "bf-pop-row", "清空这个对话");
      clear.addEventListener("click", () => { current.turns = []; renderAll(); saveStore(); closePops(); });
      const reveal = el("button", "bf-pop-row", "在文件管理器中显示项目");
      reveal.addEventListener("click", () => {
        const w = window as unknown as { bobbyfilm?: { reveal?: (p: string) => void } };
        w.bobbyfilm?.reveal?.(ctx.project().dir);
        closePops();
      });
      pop.append(rename, clear, reveal, el("div", "bf-pop-sep"));
      pop.append(el("div", "bf-pop-title", "本地执行 · MCP 9 工具 · 无账号"));
    });
  });

  $("bf-add").addEventListener("click", () => {
    popover($("bf-add"), pop => {
      pop.append(el("div", "bf-pop-title", "添加"));
      const rows: [string, string, () => void][] = [
        ["▣", "添加素材（图片 / 视频 / 音频）", () => ctx.showView("assets")],
        ["▦", "从模板新建影片", () => ctx.showView("templates")],
        ["◈", "打开社区", () => ctx.showView("community")],
        ["▤", "在检查器里改项目参数", () => $("bf-settings").click()],
      ];
      for (const [icon, label, fn] of rows) {
        const b = el("button", "bf-pop-row");
        b.append(el("span", "", icon), el("span", "", label));
        b.addEventListener("click", () => { closePops(); fn(); });
        pop.append(b);
      }
    });
  });

  $("bf-skill").addEventListener("click", () => {
    popover($("bf-skill"), pop => {
      pop.append(el("div", "bf-pop-title", "技能"));
      for (const s of SKILLS) {
        const b = el("button", "bf-pop-row");
        b.append(el("span", "", s.name), el("span", "bf-pop-hint", s.note));
        b.addEventListener("click", () => { closePops(); input.value = s.text; input.focus(); });
        pop.append(b);
      }
    });
  });

  $("bf-mention").addEventListener("click", () => {
    const { shots, assets } = ctx.project();
    popover($("bf-mention"), pop => {
      pop.append(el("div", "bf-pop-title", "引用镜头或素材"));
      for (const id of shots) {
        const b = el("button", "bf-pop-row");
        b.append(el("span", "", "◇"), el("span", "", id), el("span", "bf-pop-hint", "镜头"));
        b.addEventListener("click", () => { addRef(id); closePops(); });
        pop.append(b);
      }
      for (const a of assets.slice(0, 8)) {
        const b = el("button", "bf-pop-row");
        b.append(el("span", "", "▣"), el("span", "", a), el("span", "bf-pop-hint", "素材"));
        b.addEventListener("click", () => { addRef(a); closePops(); });
        pop.append(b);
      }
      if (!shots.length && !assets.length) pop.append(el("div", "bf-empty", "项目里还没有镜头或素材"));
    });
  });

  function addRef(name: string): void {
    if (!draftRefs.includes(name)) draftRefs.push(name);
    const token = `@${name} `;
    const at = input.selectionStart ?? input.value.length;
    input.value = input.value.slice(0, at) + token + input.value.slice(at);
    input.focus();
    input.selectionStart = input.selectionEnd = at + token.length;
    hint.textContent = `已引用 ${draftRefs.map(r => "@" + r).join(" ")} · Enter 发送`;
  }

  $("bf-model").addEventListener("click", () => {
    void ctx.models().then(models => {
      popover($("bf-model"), pop => {
        pop.append(el("div", "bf-pop-title", "智能体"));
        const rows: [string, string, boolean][] = [
          ["bobbyfilm 本地智能体", "项目内 9 个工具", true],
          ["桥接智能体", "ws://127.0.0.1:4510/bridge", false],
        ];
        for (const [name, note, active] of rows) {
          const b = el("button", "bf-pop-row");
          b.dataset.active = String(active);
          b.append(el("span", "", active ? "●" : "○"), el("span", "", name), el("span", "bf-pop-hint", note));
          b.addEventListener("click", () => { $("bf-model-name").textContent = name; closePops(); });
          pop.append(b);
        }
        pop.append(el("div", "bf-pop-sep"), el("div", "bf-pop-title", "模型密钥"));
        for (const [k, label] of [["openai_key", "OpenAI"], ["elevenlabs_key", "ElevenLabs"], ["google_key", "Google"]]) {
          const b = el("button", "bf-pop-row");
          b.append(el("span", "", "◇"), el("span", "", label),
                   el("span", "bf-pop-hint", models[k] ? "已配置" : "未配置"));
          b.addEventListener("click", () => { closePops(); $("bf-settings").click(); });
          pop.append(b);
        }
        pop.append(el("div", "bf-pop-sep"),
                   el("div", "bf-pop-title", `渲染线程 ${models.render_workers ?? 8} · 本地执行`));
      });
    });
  });

  /* ── 输入 ── */
  function autosize(): void {
    input.style.height = "auto";
    input.style.height = `${Math.min(180, Math.max(40, input.scrollHeight))}px`;
  }
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); }
    if (e.key === "Escape" && busy) stop();
  });
  for (const ev of ["dragover", "drop"] as const) {
    $("bf-composer").addEventListener(ev, e => {
      e.preventDefault();
      if (ev === "drop") { ($("bf-composer") as HTMLElement).dataset.drag = "false"; ctx.showView("assets"); }
      else ($("bf-composer") as HTMLElement).dataset.drag = "true";
    });
  }
  $("bf-composer").addEventListener("dragleave", () => { ($("bf-composer") as HTMLElement).dataset.drag = "false"; });

  async function submit(): Promise<void> {
    const text = input.value.trim();
    if (!text || busy) return;
    const refs = [...draftRefs];
    draftRefs = [];
    input.value = "";
    autosize();
    hint.textContent = "Enter 发送 · Shift+Enter 换行 · Esc 停止";
    await runTurn(text, refs);
  }
  function stop(): void {
    if (!busy) return;
    stopFlag = true;
    if (currentTurn) currentTurn.state = "stopped";
    hint.textContent = "正在停止…";
  }
  sendBtn.addEventListener("click", () => { if (busy) stop(); else void submit(); });

  for (const b of blank.querySelectorAll<HTMLElement>("[data-blank]")) {
    b.addEventListener("click", () => ctx.showView(b.dataset.blank === "assets" ? "assets" : "community"));
  }
  titleBtn.addEventListener("click", () => $("bf-chat-history").click());

  loadStore();
  renderAll();
  input.focus();

  return {
    submit,
    refresh: renderAll,
    external(text: string): void {
      current.turns.push({ id: uid(), at: now(), ask: "", refs: [], reply: text, acts: [],
                           tools: [], changes: [], state: "done" });
      renderAll();
      saveStore();
    },
  };
}
