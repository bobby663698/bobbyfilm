import React from 'react';
import { ArrowDown, ArrowRight, ArrowUp, AudioLines, Clapperboard, Focus, Image, Plus, Replace, Sparkles, X } from 'lucide-react';
import { addTo, agentWriteStream, openCutTool, WRITING_ATTACHMENT_LIMIT, writingAttachmentKind, writingModel } from 'bobbyfilm/editor';
import { useLanguage, usePluginsOn } from 'bobbyfilm/editor/react';
import { arrangeShots, localSequence, orderForCut, proposeOrder, replaceShotFile, resolveCut, spanLabel, type Suggestion } from '../lib/storyboard';
import { applyShotChange, type ShotKind } from '../lib/shot-change';
import { ShotInstruction } from './ShotInstruction';
import { ClipPreview, LocalShots } from './LocalShots';
import type { Studio } from './StoryPanel';
import s from './StoryPanel.module.css';

export function ShotList({ doc, selected, board, say, commit, clearSpot, onError, projectId, setMode }: Studio) {
  const [current, setCurrent] = React.useState<string | null>(null);
  const [drag, setDrag] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  const [replace, setReplace] = React.useState<string | null>(null);
  const [watch, setWatch] = React.useState<string | null>(null);
  const [brief, setBrief] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [proposal, setProposal] = React.useState<{ base: string; list: Suggestion[] } | null>(null);
  const controller = React.useRef<AbortController | null>(null);
  const language = useLanguage();
  const hasCut = usePluginsOn(projectId).includes('cut');

  const cuts = doc.nodes.filter(n => n.cut);
  const cut = cuts.find(n => n.id === current) ?? cuts.find(n => selected.has(n.id)) ?? cuts.at(-1);
  const inputs = resolveCut(doc, cut?.id, board.files);
  const { media, ready } = inputs;
  const allReady = inputs.sequence !== null;
  const sequence = inputs.rows.map(r => r.id);
  const rows = inputs.rows.map(({ id, node, file }) => {
    const poster = file && (board.sources.poster?.(file) ?? (file.kind === 'image' ? board.sources.still?.(file) ?? board.sources.file(file) : undefined));
    return { id, node, file, poster };
  });
  const imagePaths = ready.filter(f => f.kind === 'video' || f.kind === 'image').map(f => f.path);
  const analyzable = allReady && !inputs.ranges && imagePaths.length > 0 && imagePaths.length <= 100 && imagePaths.every(path => writingAttachmentKind(path));
  const stateKey = JSON.stringify([cut?.id, rows.map(r => [r.id, r.file?.path, r.file?.mtimeMs, r.node?.range])]);
  const kinds: ShotKind[] = rows.map(row => {
    const kind = row.node?.make ?? row.file?.kind;
    return kind === 'video' || kind === 'image' || kind === 'audio' ? kind : 'other';
  });
  React.useEffect(() => {
    setProposal(null);
    setReplace(null);
    setWatch(null);
    setBusy(false);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [stateKey]);
  const candidates = arrangeShots(doc, new Set()).filter(n => media.has(n.path!));
  const picked = candidates.filter(n => selected.has(n.id) || (n.parent && selected.has(n.parent)));
  const source = picked.length ? picked : candidates;
  const localFiles = [...new Set(source.map(n => n.path!))].map(path => media.get(path)!)
    .filter(file => file.kind === 'image' || file.kind === 'video');
  const unused = source.filter(n => !sequence.includes(n.id));
  const change = (order: string[], create = false) => {
    const target = create ? null : cut?.id ?? null;
    const next = orderForCut(doc, target, order, target ? { x: 0, y: 0 } : clearSpot(350, 350));
    if (commit(next.doc, target ? selected : new Set([next.id]))) setCurrent(next.id);
  };
  const move = (from: number, to: number) => {
    if (to === from || to < 0 || to >= sequence.length) return;
    const order = sequence.slice();
    order.splice(to, 0, ...order.splice(from, 1));
    change(order);
  };
  const direct = async () => {
    if (!analyzable || controller.current) return;
    const model = writingModel.selection();
    if (model === null) { onError(say('请先在桌面端连接写作模型。', 'Connect a writing model in the desktop app first.')); return; }
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    setProposal(null);
    try {
      const list = await proposeOrder(imagePaths, brief, language, WRITING_ATTACHMENT_LIMIT, async (prompt, paths) =>
        (await agentWriteStream(projectId, prompt, [], model, paths, () => {}, stop.signal)).text, stop.signal);
      if (stop.signal.aborted) return;
      if (!list) { onError(say('模型未返回完整镜头清单，保留原顺序。', 'The model returned an incomplete shot list. Order unchanged.')); return; }
      setProposal({ base: stateKey, list });
    } catch (e) { if (!stop.signal.aborted) onError(e instanceof Error ? e.message : String(e)); }
    finally { if (controller.current === stop) { controller.current = null; setBusy(false); } }
  };
  const visuals = rows.filter(r => r.file?.kind === 'image' || r.file?.kind === 'video');
  const labels = {
    person: say('人物', 'Person'), detail: say('细节', 'Detail'), context: say('环境', 'Context'), other: say('其他', 'Other'),
  };
  const accept = (list: Suggestion[]) => {
    let index = 0;
    change(rows.map(r => r.file?.kind === 'video' || r.file?.kind === 'image' ? visuals[list[index++]!.index]!.id : r.id));
    setProposal(null);
  };

  return <>
    <div className={s.scroll + ' ' + s.stack}>
      {cut && <div className={s.row}>
        <select aria-label={say('当前分镜', 'Current sequence')} value={cut.id} onChange={event => setCurrent(event.target.value)}>
          {cuts.map(n => <option key={n.id} value={n.id}>{board.nameOf(n.id)} · {doc.edges.filter(e => e.to === n.id).length}</option>)}
        </select>
        <button aria-label={say('定位剪辑节点', 'Locate cut')} onClick={() => board.locate?.(cut.id)}><Focus size={15} /></button>
      </div>}
      {!cut && <p>{say('选择图片、视频或音频，按照画布从左到右、从上到下的顺序创建分镜。未选择素材时使用全部可用素材。', 'Select images, clips or audio to sequence left to right, row by row. Without a media selection, all available media are used.')}</p>}
      {candidates.length > 0 ? <div className={s.row}>
        <button className={cut ? s.secondary : s.primary} data-story-create onClick={() => change(source.map(n => n.id), true)}>
          <Clapperboard size={14} />{picked.length ? say('从选中项新建', 'New from selection') : cut ? say('从全部新建', 'New from all') : say('全部自动排镜', 'Sequence all')} · {source.length}
        </button>
        {cut && unused.length > 0 && <button className={s.secondary} onClick={() => change([...sequence, ...unused.map(n => n.id)])}>
          <Plus size={14} />{picked.length ? say('追加选中', 'Add picked') : say('追加其余', 'Add rest')} · {unused.length}
        </button>}
      </div> : <p>{say('从底部工具栏导入素材，或用工作流生成镜头。', 'Import files from the bottom toolbar or generate shots with a workflow.')}</p>}
      {localFiles.length > 0 && <LocalShots key={JSON.stringify([projectId, localFiles.map(f => [f.path, f.mtimeMs, f.size])])}
        {...{ board, say, labels, projectId, onError }} files={localFiles} picked={!!picked.length} canSend={hasCut} apply={(shots,draft) => {
          const next = localSequence(doc, shots, labels, say('本机分镜', 'Local shots'), clearSpot);
          if (!commit(next.doc, new Set([next.id]))) return false;
          setCurrent(next.id);
          if (draft) addTo('cut',shots.map(s=>s.path),{
            show:true, ranges:shots.map(({start,end})=>({start,end})),
            english:shots.map(s=>({path:s.path,start:s.start,end:s.end,mtimeMs:localFiles[s.index]!.mtimeMs,words:s.words!})),
          });
          return true;
        }} />}
      {!rows.length && <button className={s.secondary} onClick={() => setMode('workflow')}><Sparkles size={14} />{say('使用 AI 工作流', 'Use AI workflow')}</button>}
      {rows.length > 0 && <>
        {cut && kinds.some(k => k === 'image' || k === 'video') && <ShotInstruction
          key={stateKey} kinds={kinds} names={rows.map(r => r.node?.title || r.file?.name || board.nameOf(r.id))}
          {...{ projectId, say, onError }}
          apply={edit => {
            const title = edit.op === 'replace' ? say('重做镜头', 'Revised shot') + ' ' + edit.shot : '';
            const next = applyShotChange(doc, cut.id, sequence, kinds, edit, clearSpot(720, 440), title);
            if (next.doc !== doc && commit(next.doc, next.group ? new Set([next.group]) : selected) && next.group) setMode('workflow');
          }} />}
        <p>{say('拖动镜头或用箭头排序。移出分镜会保留原素材。', 'Drag or use arrows to reorder. Removing a shot keeps the original.')}</p>
        {rows.map(({ id, node, file, poster }, i) => {
          const name = node?.title?.replace(/^◇ Input /, say('素材 ', '◇ Input ')) || file?.name || board.nameOf(id);
          const kind = file && ({ image: say('图片', 'Image'), video: say('视频', 'Video'), audio: say('音频', 'Audio'), mg: say('页面', 'Page'), other: say('其他', 'Other') })[file.kind];
          return <React.Fragment key={id}><div className={s.shot} data-shot-id={id} draggable data-drop={hover === i}
            onDragStart={event => { event.dataTransfer.setData('application/x-bobby-story', id); setDrag(i); }}
            onDragOver={event => { if (drag !== null) { event.preventDefault(); setHover(i); } }}
            onDrop={event => {
              event.preventDefault(); event.stopPropagation();
              if (drag !== null && sequence[drag] === event.dataTransfer.getData('application/x-bobby-story')) move(drag, i);
              setHover(null); setDrag(null);
            }} onDragEnd={() => { setHover(null); setDrag(null); }}>
            <span className={s.badge}>{String(i + 1).padStart(2, '0')}</span>
            <button className={s.thumb} disabled={!file || file.kind === 'mg'} title={say('预览', 'Preview') + ' ' + name}
              onClick={() => node?.range ? setWatch(id === watch ? null : id) : file && board.view(file.path)}>
              {poster ? <img draggable={false} loading="lazy" src={poster} alt={name} /> : file?.kind === 'audio' ? <AudioLines size={16} /> : <Image size={16} />}
            </button>
            <button className={[s.shotText, s.expand].join(' ')} title={name} onClick={() => { board.select(id, false); board.locate?.(id); }}>
              <span className={s.ellipsis}>{name}</span>
              <small className={s.ellipsis}>{file ? node?.range ? spanLabel(node.range) : file.durationMs ? (file.durationMs / 1000).toFixed(1) + ' s' : kind : say('待绑定或生成', 'Missing media')}</small>
            </button>
            <button title={say('仅替换这一个镜头', 'Replace only this shot')} data-story-replace aria-pressed={replace === id} disabled={!!board.run(id)} onClick={() => setReplace(replace === id ? null : id)}><Replace size={13} /></button>
            <button disabled={i === 0} title={say('前移', 'Move earlier')} onClick={() => move(i, i - 1)}><ArrowUp size={13} /></button>
            <button disabled={i + 1 === rows.length} title={say('后移', 'Move later')} onClick={() => move(i, i + 1)}><ArrowDown size={13} /></button>
            <button title={say('移出分镜', 'Remove from sequence')} onClick={() => change(sequence.filter(n => n !== id))}><X size={13} /></button>
          </div>
          {watch === id && node?.range && file && <ClipPreview url={board.sources.file(file)} {...node.range}/>}
          {replace === id && cut && <div className={s.stack}>
            <p>{say('只修改当前分镜。原节点及其他分镜保持不变。新文件可先从底部工具栏导入。', 'Changes only this sequence. Other cuts and the original node are kept. Import new files from the bottom toolbar first.')}</p>
            <select data-story-file aria-label={say('选择替换素材', 'Choose replacement')} value="" onChange={event => {
              const path = event.target.value;
              if (!media.has(path)) return;
              const next = replaceShotFile(doc, cut.id, id, path, clearSpot(640, 360));
              if (next.doc !== doc) commit(next.doc, new Set([next.id]));
            }}>
              <option value="">{say('从项目中选择', 'Choose from this project')}</option>
              {[...media.values()].filter(f => f.path !== file?.path).map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
            </select>
          </div>}
          </React.Fragment>;
        })}
        {!allReady && <p className={s.warning}>{say('有镜头未就绪。请在工作流中绑定素材、完成生成或移出分镜。', 'Bind inputs, finish generation or remove unavailable shots first.')}</p>}
        {inputs.ranges && <p>{say('片段分镜可在本机预览和重排。整片 AI 编排仅用于未裁剪的素材。', 'Review and reorder trimmed shots locally. AI ordering takes full files only.')}</p>}
        {imagePaths.length > 0 && !inputs.ranges && <details>
          <summary>{say('AI 分类与编排', 'AI classification and direction')}</summary>
          <div className={s.stack}>
            <textarea rows={2} maxLength={800} aria-label={say('编排要求', 'Brief')} value={brief} disabled={busy} onChange={e => {
              setBrief(e.target.value);
              setProposal(null);
            }}
              placeholder={say('例如，先展示细节，再切到人物讲解', 'Open on a detail, then show the presenter')} />
            <p>{say('分析会将图片与视频抽帧发送给当前写作模型，可能产生费用。仅调整画面顺序，音频位置保留。', 'Sends images and sampled frames to your writing model. Charges may apply. Audio slots stay fixed.')}</p>
            {busy ? <button className={s.secondary} onClick={() => controller.current?.abort()}>{say('取消分析', 'Cancel analysis')}</button> :
              <button className={s.secondary} disabled={!analyzable} onClick={() => void direct()}><Sparkles size={14} />{say('分析并预览建议', 'Analyze and preview')} · {imagePaths.length}</button>}
            {!analyzable && <p>{say('请确保所有镜头已就绪，且包含不超过 100 条可识别的画面。', 'Resolve missing files and use up to 100 supported visuals.')}</p>}
            {proposal?.base === stateKey && <>
              {proposal.list.map(item => <div key={item.index}>
                <span>{labels[item.role]} · {visuals[item.index]?.file?.name}</span>
                <p>{item.description}</p>
              </div>)}
              <button className={s.secondary} onClick={() => accept(proposal.list)}>{say('采用建议顺序', 'Apply proposed order')}</button>
            </>}
          </div>
        </details>}
        <p>{say('按顺序追加到剪辑末尾，音频单独排轨。', 'Append to the timeline in order. Audio uses its own track.')}</p>
        <button data-story-send-captions className={s.secondary} disabled={!hasCut || !allReady || busy}
          onClick={() => cut && board.sendToFilm(cut.id, 'captions')}>
          {say('发送分镜并打开字幕', 'Send shots and open captions')} <ArrowRight size={14}/>
        </button>
      </>}
      {hasCut ? <>
        <hr />
        <p>{say('打开现有时间线工具，不会追加画布镜头。', 'Open the existing timeline without adding these shots.')}</p>
        <div className={s.row}>
          {(['captions', 'review', 'export'] as const).map(tool => (
            <button key={tool} className={s.secondary} data-cut-tool={tool} onClick={() => openCutTool(projectId, tool)}>
              {{ captions: say('字幕', 'Captions'), review: say('审片', 'Review'), export: say('导出设置', 'Export') }[tool]}
            </button>
          ))}
        </div>
      </> : <p>{say('启用剪辑插件后可发送分镜。', 'Enable Cut to send a sequence.')}</p>}
    </div>
    {rows.length > 0 && <footer>
      <button className={s.primary} data-story-send disabled={!hasCut || !allReady || busy} onClick={() => cut && board.sendToFilm(cut.id)}>
        {say('发送至剪辑', 'Send to timeline')} · {ready.length}/{rows.length} <ArrowRight size={14} />
      </button>
    </footer>}
  </>;
}
