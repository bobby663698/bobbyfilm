import React from 'react';
import { ArrowDown, ArrowUp, ScanLine, X } from 'lucide-react';
import type { ProjectFile } from 'bobbyfilm/editor';
import { canvasApi } from '../lib/canvas-api';
import { spanLabel, validAnalysis, type LocalShot } from '../lib/storyboard';
import type { Studio } from './StoryPanel';
import s from './StoryPanel.module.css';

type Props = Pick<Studio, 'projectId' | 'say' | 'board' | 'onError'> & {
  files: ProjectFile[];
  picked: boolean;
  labels: Record<LocalShot['role'], string>;
  canSend: boolean;
  apply: (shots: LocalShot[], draft?: boolean) => boolean;
};

export function ClipPreview({ url, start, end }: { url: string; start: number; end: number }) {
  return <video className={s.preview} controls preload="metadata" src={url + '#t=' + start + ',' + end}
    onPlay={event => {
      const v = event.currentTarget;
      if (v.currentTime < start || v.currentTime >= end - 0.01) v.currentTime = start;
    }} onTimeUpdate={event => { if (event.currentTarget.currentTime >= end) event.currentTarget.pause(); }} />;
}

/** The parent keys this preview by project and source revisions. Never apply a result on arrival. */
export function LocalShots({ projectId, say, board, onError, files, picked, labels, canSend, apply }: Props) {
  const [english, setEnglish] = React.useState(false);
  const [limit, setLimit] = React.useState(16);
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState<{ shots: LocalShot[]; warnings: string[] } | null>(null);
  const [view, setView] = React.useState<LocalShot | null>(null);
  const pending = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => pending.current?.abort(), []);
  const analyze = async () => {
    if (pending.current) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setBusy(true);
    setPreview(null);
    setView(null);
    try {
      const result = await canvasApi.autoShots(projectId, files.map(f => f.path), Math.max(limit, files.length), ctrl.signal, english);
      if (ctrl.signal.aborted) return;
      if (!validAnalysis(result, files)) throw new Error(say('分析结果与素材不匹配，请重新分析。', 'Analysis did not match the media. Try again.'));
      setPreview(result);
    } catch (e) { if (!ctrl.signal.aborted) onError(e instanceof Error ? e.message : String(e)); }
    finally { if (pending.current === ctrl) { pending.current = null; setBusy(false); } }
  };
  const edit = (from: number, to?: number) => {
    if (!preview) return;
    const shots = preview.shots.slice();
    const removed = shots.splice(from, 1)[0]!;
    if (to != null) shots.splice(to, 0, removed);
    else if (view === removed) setView(null);
    setPreview({ ...preview, shots });
  };
  return <section className={s.stack}>
    <p>{say('在本机分析原片并分类。先预览片段，再新建分镜，最后发送至剪辑。', 'Analyze full sources locally. Preview clips, create a sequence, then send it to Cut.')}</p>
    {files.some(f => f.kind === 'video') && <label className={s.row}>
      <input type="checkbox" data-story-speech checked={english} disabled={busy}
        onChange={e => { setEnglish(e.target.checked); setPreview(null); }} />
      {say('英文口播 · 本机识别词间停顿（每条最多 15 分钟）', 'English speech · offline word boundaries (up to 15 min per file)')}
    </label>}
    {files.length > 32 ? <p className={s.warning}>{say('每次最多分析 32 个文件，请在画布上选择一部分。', 'Select up to 32 source files on the canvas.')}</p> :
      busy ? <button className={s.secondary} onClick={() => pending.current?.abort()}>{say('分析中 · 取消', 'Analyzing · Cancel')}</button> :
      <div className={s.row}>
        <button className={s.secondary} data-story-analyze onClick={() => void analyze()}>
          <ScanLine size={14} />{picked ? say('分析选中', 'Scan selection') : say('本机自动拆镜', 'Local scan')} · {files.length}
        </button>
        <select aria-label={say('镜头上限', 'Shot limit')} value={Math.max(limit, files.length)} onChange={e => { setLimit(Number(e.target.value)); setPreview(null); }}>
          {[...new Set([6, 16, 32, 64].map(n => Math.max(n, files.length)))].map(n =>
            <option key={n} value={n}>{say('最多 ' + n + ' 镜', 'Up to ' + n + ' shots')}</option>)}
        </select>
      </div>}
    {preview && <>
      {preview.warnings.map((w, i) => <p className={s.warning} key={i}>{w}</p>)}
      <div className={s.row}>
        <strong aria-live="polite">{say('待确认分镜', 'Proposed shots')} · {preview.shots.length}</strong>
        <button onClick={() => { setPreview(null); setView(null); }}>{say('收起并放弃', 'Discard')}</button>
      </div>
      {preview.shots.map((shot, i) => {
        const file = files[shot.index]!;
        return <div key={shot.path + ':' + shot.start + ':' + i}>
          <div className={s.shot}>
            <span className={s.badge}>{i + 1}</span>
            <button className={s.expand + ' ' + s.shotText} aria-pressed={shot === view} title={file.path}
              onClick={() => setView(view === shot ? null : shot)}>
              <span className={s.ellipsis}>{labels[shot.role]} · {file.name}</span>
              <small>{say('预览', 'Preview')} {shot.end > 0 && spanLabel(shot)}</small>
            </button>
            <button title={say('前移', 'Move earlier')} disabled={!i} onClick={() => edit(i, i - 1)}><ArrowUp size={13}/></button>
            <button title={say('后移', 'Move later')} disabled={i + 1 === preview.shots.length} onClick={() => edit(i, i + 1)}><ArrowDown size={13}/></button>
            <button title={say('跳过片段', 'Skip clip')} onClick={() => edit(i)}><X size={13}/></button>
          </div>
          {shot === view && <div className={s.stack}>
            {shot.end > 0 ? <ClipPreview url={board.sources.file(file)} start={shot.start} end={shot.end}/>
              : <img className={s.preview} src={board.sources.file(file)} alt={file.name} />}
            <p>{shot.description}</p>
          </div>}
        </div>;
      })}
      {canSend && preview.shots.some(s=>s.words?.length) && preview.shots.every(s=>s.words && s.end>0) &&
        <button data-story-draft className={s.secondary} onClick={() => {
          if (apply(preview.shots,true)) { setPreview(null); setView(null); }
        }}>{say('新建分镜并发送至剪辑，附英文字幕草稿', 'Create shots and send to Cut with draft English captions')}</button>}
      <button data-story-apply disabled={!preview.shots.length} className={s.primary}
        onClick={() => { if (apply(preview.shots)) { setPreview(null); setView(null); } }}>
        {say('新建分镜并保留原片', 'Create sequence and keep sources')} · {preview.shots.length}
      </button>
    </>}
  </section>;
}
