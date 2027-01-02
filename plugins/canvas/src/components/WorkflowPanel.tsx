import React from 'react';
import { ArrowRight, Clapperboard, Focus, Play, Plus, Save, Share2, Sparkles } from 'lucide-react';
import { agentWriteStream, writingModel } from 'bobbyfilm/editor';
import { useLanguage } from 'bobbyfilm/editor/react';
import { canvasApi } from '../lib/canvas-api';
import { choiceOf } from './board';
import { asWorkflow, bindInput, inputSlot, shotWorkflow, workflowDoc } from '../lib/workflow';
import { studioStarters } from '../lib/workflow-starters';
import type { Studio } from './StoryPanel';
import s from './StoryPanel.module.css';

function ShotBuilder({ say, commit, projectId, doc, clearSpot, onError }: Studio) {
  const [idea, setIdea] = React.useState('');
  const [ratio, setRatio] = React.useState('16:9');
  const [source, setSource] = React.useState(false);
  const [voice, setVoice] = React.useState(false);
  const [script, setScript] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [draft, setDraft] = React.useState<string | null>(null);
  const stop = React.useRef<AbortController | null>(null);
  const language = useLanguage();
  React.useEffect(() => () => stop.current?.abort(), []);
  const write = async () => {
    if (!idea.trim() || stop.current) return;
    const model = writingModel.selection();
    if (model === null) { onError(say('请先在桌面端连接写作模型。', 'Connect a writing model in the desktop app first.')); return; }
    const ctrl = new AbortController();
    stop.current = ctrl;
    setBusy(true);
    try {
      const { text } = await agentWriteStream(projectId,
        'Develop this brief into 3 to 6 coherent shots in ' + language + '. Write only one plain line per shot. Include framing, subject and movement, no numbering, title or extra lines. Brief: ' + idea,
        [], model, [], () => {}, ctrl.signal);
      if (!ctrl.signal.aborted) {
        if (text.trim()) setDraft(text.trim());
        else onError(say('模型没有返回镜头，原稿已保留。', 'No shots returned. Your previous text is unchanged.'));
      }
    } catch (error) { if (!ctrl.signal.aborted) onError(error instanceof Error ? error.message : String(error)); }
    finally { stop.current = null; setBusy(false); }
  };
  const lines = (draft ?? idea).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const name = say('分镜工作流', 'Shot workflow');
  const build = () => {
    const data = workflowDoc(shotWorkflow(name, lines, ratio, source, voice, script.trim()));
    if (!data) { onError(say('分镜内容超出限制，请缩短后再试。', 'Shorten the shot descriptions and try again.')); return; }
    const frame = data.nodes[0]!;
    Object.assign(frame, clearSpot(frame.w!, frame.h!));
    if (commit({ nodes: [...doc.nodes, ...data.nodes], edges: [...doc.edges, ...data.edges] }, new Set([frame.id]))) {
      setDraft(null); setIdea(''); setScript('');
    }
  };
  return <details open={!doc.nodes.length}>
    <summary>{say('从创意生成分镜', 'Start from a brief')}</summary>
    <div className={s.stack}>
      <textarea value={idea} maxLength={4000} rows={3} disabled={busy} data-workflow-idea
        placeholder={say('每行描述一个镜头，或写下创意请 AI 拆镜。', 'One shot per line, or describe your idea and ask AI for a draft.')}
        onChange={e => { setIdea(e.target.value); setDraft(null); }} />
      <p>{say('AI 拆镜只发送上述文字给写作模型，可能产生费用。也可直接手动创建。', 'AI drafting sends the brief to your writing model and may incur charges. You can also build manually.')}</p>
      {busy ? <button className={s.secondary} onClick={() => stop.current?.abort()}>{say('取消拆镜', 'Cancel draft')}</button> :
        <button className={s.secondary} disabled={!idea.trim()} onClick={() => void write()}><Sparkles size={14} />{say('AI 拆镜', 'Draft shots with AI')}</button>}
      {draft !== null && <textarea value={draft} rows={5} disabled={busy} aria-label={say('分镜草稿', 'Shot draft')} onChange={e => setDraft(e.target.value)} />}
      <div className={s.row}>
        <select aria-label={say('画面比例', 'Shot ratio')} value={ratio} onChange={e => setRatio(e.target.value)}>
          {['16:9', '9:16', '1:1', '4:3', '3:4'].map(r => <option key={r}>{r}</option>)}
        </select>
        <button className={s.secondary} aria-pressed={source} onClick={() => setSource(!source)}>{say('参考图', 'Reference')}</button>
        <button className={s.secondary} aria-pressed={voice} onClick={() => setVoice(!voice)}>{say('配音', 'Voice')}</button>
      </div>
      {voice && <textarea aria-label={say('独立配音稿', 'Narration script')} value={script} maxLength={4000} rows={3}
        placeholder={say('填写配音稿，或创建后在配音节点前补写。', 'Enter narration now or complete the script on the board.')}
        onChange={e => setScript(e.target.value)} />}
      <p>{say('每行建立文字 → 图片 → 视频。配音另接音轨。创建后按连线运行本组，核对分镜后选「发送分镜并打开字幕」。', 'Each line links text → image → video. Narration feeds a separate track. Run the group, review, then choose Send shots and open captions.')}</p>
      <button className={s.primary} data-workflow-create disabled={busy || !lines.length || lines.length > 16} onClick={build}>
        <Plus size={14} />{say('创建工作流', 'Build workflow')} · {lines.length}/16
      </button>
    </div>
  </details>;
}

export function WorkflowPanel(props: Studio) {
  const { selected, doc, say, board, projectId, commit, setMode, onError, onNotice, templates, loadTemplates, clearSpot, layTemplate } = props;
  const [name, setName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [choice, setChoice] = React.useState('');
  const [range, setRange] = React.useState<'selection' | 'group' | 'all' | null>(null);
  const owned = templates.filter(t => !t.builtIn);
  const builtIn = templates.filter(t => t.builtIn);
  const starters = studioStarters(say);
  const frames = doc.nodes.filter(n => n.group != null);
  const within = doc.nodes.find(n => selected.has(n.id) && n.parent)?.parent;
  const group = frames.find(n => selected.has(n.id)) ?? frames.find(n => n.id === within) ?? frames.at(-1);
  const scope = group ? doc.nodes.filter(n => n.parent === group.id) : doc.nodes;
  const slots = scope.filter(inputSlot);
  const media = board.files.filter(f => ['video', 'image', 'audio'].includes(f.kind) && !f.link?.missing);
  const slotLabel = (name?: string) => name?.replace(/^◇ Input /, say('素材 ', '◇ Input '));
  const makers = scope.filter(n => n.make);
  const needsWords = scope.some(n => n.text != null && !n.text.trim() && doc.edges.some(e => e.from === n.id));
  const busy = group ? board.busyIn(group.id) : false;
  const active = frames.length > 0 && group && !within && !selected.has(group.id);
  const chosen = range ?? (group && (within || selected.has(group.id)) ? 'group' : selected.size ? 'selection' : group ? 'group' : 'all');
  const scopeIds = chosen === 'selection' ? selected : chosen === 'group' && group ? new Set([group.id]) : new Set<string>();
  const invalid = (chosen === 'selection' && !selected.size) || (chosen === 'group' && !group);
  const count = doc.nodes.filter(n => n.group == null && (!scopeIds.size || scopeIds.has(n.id) || (!!n.parent && scopeIds.has(n.parent)))).length;
  const prepare = async (publish: boolean) => {
    if (invalid) return;
    const data = asWorkflow(doc, name, scopeIds);
    const portable = workflowDoc(data);
    if (!portable || !data) {
      onError(say('请选择 1 至 100 个有效节点，检查是否有循环连线或过长的提示词。', 'Select 1–100 valid nodes, check for circular connections or long prompts.'));
      return;
    }
    if (publish) {
      window.dispatchEvent(new CustomEvent('bobbyfilm:share-workflow', { detail: data }));
      return;
    }
    setSaving(true);
    try {
      await canvasApi.saveCanvasTemplate(projectId, data.name, portable);
      loadTemplates();
      onNotice(say('工作流已保存到本机模板。', 'Workflow saved to local templates.'));
      setName('');
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };

  return <>
    <div data-workflow-scroll="" className={s.scroll + ' ' + s.stack}>
      <ShotBuilder {...props} />
      {group && <>
        <hr />
        <div className={s.row}>
          <select aria-label={say('工作流分组', 'Workflow group')} value={group.id} onChange={e => board.select(e.target.value, false)}>
            {frames.map(n => <option value={n.id} key={n.id}>{n.group || board.nameOf(n.id)}</option>)}
          </select>
          <button title={say('选中并定位', 'Select and locate')} onClick={() => { board.select(group.id, false); board.locate?.(group.id); }}><Focus size={15} /></button>
        </div>
        {active && <p>{say('当前展示最后一个分组，点定位图标选中。', 'Showing the last group. Use Locate to select it.')}</p>}
      </>}
      {slots.length > 0 && <>
        <p>{say('绑定项目素材后即可运行。原始素材不会随工作流导入。', 'Bind your project media to these slots. Source files are not included.')}</p>
        {!media.length && <p>{say('请先从底部工具栏导入文件。', 'Import files with the bottom toolbar first.')}</p>}
        {slots.map(n => {
          const picture = doc.edges.some(e => e.from === n.id && doc.nodes.some(m => m.id === e.to && m.make === 'image'));
          const options = picture ? media.filter(f => f.kind === 'image') : media;
          return <div key={n.id} className={s.row}>
            <button className={s.slot} onClick={() => board.locate?.(n.id)}>{slotLabel(n.title)}</button>
            <select aria-label={slotLabel(n.title)} value="" onChange={event => {
              const path = event.target.value;
              if (options.some(f => f.path === path)) commit(bindInput(doc, n.id, path));
            }}>
              <option value="">{picture ? say('选择参考图', 'Choose reference image') : say('选择素材', 'Choose file')}</option>
              {options.map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
            </select>
          </div>;
        })}
      </>}
      {makers.length === 0 && scope.some(n => n.path) && <div className={s.stack}>
        {scope.filter(n => n.path).map(n => <div className={s.row} key={n.id}>
          <button className={s.expand} title={n.path} onClick={() => { board.select(n.id, false); board.locate?.(n.id); }}>
            <span className={s.ellipsis}>{slotLabel(n.title) || board.nameOf(n.id)}</span>
          </button>
          <button onClick={() => board.upload(n.id, 'replace')}>{say('替换', 'Replace')}</button>
        </div>)}
      </div>}
      {makers.length > 0 && <>
        <p>{say('先核对提示词和本机模型。点击节点名可修改参数，运行会调用配置的服务，可能产生费用。', 'Check prompts and local models first. Click a step to edit it. Running uses your configured services and may incur charges.')}</p>
        {scope.filter(n => n.make || n.path || n.text != null && !n.text.trim() && !inputSlot(n)).map(n => {
          const error = board.error(n.id);
          const model = n.make ? choiceOf(board.providers ?? null, n.make, n.via, n.model) : null;
          const state = board.run(n.id) ? say('生成中', 'Running') : n.make ? (board.stale.has(n.id) ? say('有更改', 'Changed') : n.path ? say('就绪', 'Ready') : say('待生成', 'Pending')) : n.path ? say('素材', 'File') : say('待填写', 'Write');
          return <div key={n.id}>
            <div className={s.row}>
              <button className={s.expand} title={n.prompt || n.path || board.nameOf(n.id)} onClick={() => { board.select(n.id, false); board.locate?.(n.id); }}>
                <span className={s.ellipsis}>{board.nameOf(n.id)}</span>
              </button>
              <small>{state}</small>
              {n.make && <button title={say('运行此节点', 'Run this step')} disabled={!!board.run(n.id) || slots.length > 0} onClick={() => board.make(n.id)}><Play size={13} /></button>}
              {!n.make && n.path && <button onClick={() => board.upload(n.id, 'replace')}>{say('替换', 'Replace')}</button>}
            </div>
            {n.make && <small className={s.model}>{model?.name ?? say('需要连接模型', 'Connect a model')}{n.opts?.ratio ? ' · ' + n.opts.ratio : ''}{n.opts?.sec ? ' · ' + n.opts.sec + ' s' : ''}</small>}
            {n.make && n.model && !n.via && <small>{say('原模型', 'Original model')} · {n.model} · {say('按本机选择运行', 'Uses local selection')}</small>}
            {error && <p className={s.warning}>{error}</p>}
          </div>;
        })}
        {needsWords && <p>{say('请先填好空白的文字或素材节点。', 'Complete empty text or input slots first.')}</p>}
        <button className={s.secondary} onClick={board.openSettings}>{say('模型设置', 'Model settings')}</button>
        {group && <button className={s.primary} disabled={!!slots.length || busy || needsWords} onClick={() => board.makeAll(group.id)}>
          <Play size={14} />{busy ? say('生成中', 'Running') : say('按连线运行本组', 'Run group in order')} · {makers.length}
        </button>}
      </>}
      <hr />
      <details open={!makers.length}>
        <summary>{say('复用模板', 'Reuse a template')} · {templates.length + starters.length}</summary>
        <div className={s.stack}>
          {owned.length > 0 && <div className={s.row}>
            <select aria-label={say('本机工作流', 'Local templates')} value={choice} onChange={e => setChoice(e.target.value)}>
              <option value="">{say('本机模板', 'Local templates')}</option>
              {owned.map(t => <option value={t.id} key={t.id}>{t.name} · {t.nodes}</option>)}
            </select>
            <button disabled={!choice} onClick={() => {
              const template = owned.find(t => t.id === choice);
              if (template) void layTemplate(template, clearSpot(1000, 500));
            }}><Plus size={15} />{say('添加', 'Add')}</button>
          </div>}
          {starters.map(({ id, workflow, about }) => <details key={id} className={s.starter} data-workflow-starter={id}>
            <summary>{workflow.name}</summary>
            <div className={s.stack}>
              <p>{about}</p>
              {workflow.nodes.filter(n => n.kind === 'input' || n.kind === 'note').map(n =>
                <div key={n.id} className={s.row}>
                  <span className={s.badge}>{n.kind === 'input' ? say('素材', 'File') : n.id === 'script' ? say('配音', 'Voice') : say('分镜', 'Shot')}</span>
                  <span>{n.text || (n.kind === 'input' ? say('待绑定参考图', 'Choose a reference image') : say('待填写配音稿', 'Write narration'))}</span>
                </div>)}
              <p>{workflow.nodes.some(n => n.kind === 'video')
                ? say('分镜 → 图片 → 视频 → 剪辑。生成需手动运行。', 'Shot → image → video → cut. Run generation manually.')
                : say('绑定素材 → 调整分镜 → 剪辑。全程使用本地素材。', 'Bind media → reorder → cut. Uses local files only.')}</p>
              <button className={s.secondary} onClick={() => {
                const starter = workflowDoc(workflow);
                if (!starter) return;
                const frame = starter.nodes[0]!;
                Object.assign(frame, clearSpot(frame.w!, frame.h!));
                commit({ nodes: [...doc.nodes, ...starter.nodes], edges: [...doc.edges, ...starter.edges] }, new Set([frame.id]));
              }}><Plus size={14} />{say('加入画布', 'Add to board')}</button>
            </div>
          </details>)}
          {builtIn.map(t => <button key={t.id} className={s.choice} onClick={() => void layTemplate(t, clearSpot(1000, 500))}>
            <span>{t.name}</span>
            <small>{t.about}</small>
          </button>)}
        </div>
      </details>
      {doc.nodes.length > 0 && <>
        <hr />
        <details>
          <summary>{say('保存和分享', 'Save and share')} · {invalid ? 0 : count}</summary>
          <div className={s.stack}>
            <select aria-label={say('保存范围', 'Scope')} value={chosen} onChange={e => setRange(e.target.value as typeof chosen)}>
              <option value="group" disabled={!group}>{say('当前分组', 'Current group')}{group ? ' · ' + group.group : ''}</option>
              <option value="selection" disabled={!selected.size}>{say('仅选中的节点', 'Selected nodes only')}</option>
              <option value="all">{say('整张画布', 'Entire board')}</option>
            </select>
            {invalid && <p>{say('此范围暂无节点，请重新选择。', 'Nothing in this scope. Choose another.')}</p>}
            {chosen !== 'all' && <p>{say('从范围外接入的素材与文字会替换成空输入。', 'Inputs from outside this scope become empty slots.')}</p>}
            <p>{say('包含文字、提示词、模型名称、比例、时长与连线。素材会转为占位，不包含生成历史、服务配置和其他参数。请检查文字中的隐私信息。', 'Includes text, prompts, model names, ratio, duration and wires. Media become slots. History, service settings and other parameters stay private. Review all text before sharing.')}</p>
            <input placeholder={say('工作流名称', 'Workflow name')} value={name} maxLength={80} onChange={e => setName(e.target.value)} />
            <div className={s.row}>
              <button className={s.secondary} disabled={invalid || !name.trim() || saving || !count} onClick={() => void prepare(false)}><Save size={14} />{say('保存模板', 'Save locally')}</button>
              <button className={s.secondary} disabled={invalid || !name.trim() || saving || !count} onClick={() => void prepare(true)}><Share2 size={14} />{say('社区草稿', 'Share draft')}</button>
            </div>
          </div>
        </details>
      </>}
    </div>
    <footer>
      <button className={s.secondary} onClick={() => {
        const cut = scope.find(n => n.cut);
        if (cut) board.select(cut.id, false);
        setMode('story');
      }}><Clapperboard size={14} />{say('查看分镜与剪辑顺序', 'Review shots and cut order')} <ArrowRight size={14} /></button>
    </footer>
  </>;
}
