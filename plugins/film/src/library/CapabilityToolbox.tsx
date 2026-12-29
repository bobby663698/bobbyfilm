/**
 * 给人用的功能面板。左边是中文功能名（不是函数名），选中后显示"这是做什么的"，
 * 自动填入示例输入，点"开始"看结果的人话解读；其中 6 项还能真正应用到当前工程并一键退回。
 * 不懂的人不用碰 JSON；懂的人可以展开"高级"直接改参数。
 */
import React from 'react';
import { useT } from 'bobbyfilm/editor/react';
import { capabilityApi, type CapabilityClip, type CapabilityResult, type CapabilityUndo } from '../lib/capability-api';
import { CAPABILITY_CATALOG, groupCatalog, sampleText, type CapabilityMeta } from '../lib/capability-catalog';

export interface CapabilityToolboxProps {
  projectId: string;
  /** The clip instance currently selected on the editor's timeline (stable clip.id, not the source file). */
  selectedClipId?: string | null;
  /** Changes whenever the project, film revision or timeline selection changes: stale previews cannot be applied. */
  selectionToken?: string;
  /** Optional: called with the returned value when a capability succeeds and the caller wants to use it. */
  onResult?: (name: string, value: unknown) => void;
}

/** 把结果里的常见字段名翻成人话，剩下原样显示。 */
const RESULT_LABELS: Record<string, string> = {
  ok: '成功', reason: '原因', note: '说明', path: '路径', verifiedHardware: '硬件已验证',
  decode: '解码', compose: '合成', encode: '编码', healthy: '健康', leaks: '泄漏项',
  overBudget: '超预算', reusable: '可复用', mismatches: '不一致项', resumeFrom: '从断点续跑',
  ducked: '已压低音乐', level: '音量', envelope: '音量包络', spans: '说话区间',
  consistent: '一致', documented: '有说明', exception: '例外', acceptable: '可接受',
  locked: '被锁住', local: '只改局部', refresh: '需刷新', ops: '操作列表',
  healthy_: '健康', missing: '缺失', warnings: '提醒', suggestion: '建议',
  mode: '方式', kind: '类型', clips: '片段', clip: '片段', id: '编号', at: '位置',
  srcIn: '素材入点', srcOut: '素材出点', mediaIn: '媒体入点', mediaOut: '媒体出点',
  totalDrift: '总偏移', index: '序号', delta: '移动量', align: '对齐', requested: '申请时长',
  leftRoom: '左侧余量', rightRoom: '右侧余量', points: '关键点', t: '时间', speed: '速度',
  op: '操作', preset: '预设', value: '数值', frame: '帧', adjust: '调整', samples: '采样',
  kept: '保留', removed: '移除', changed: '改动', count: '数量', size: '大小',
  from: '起点', to: '终点', before: '改前', after: '改后', text: '文字', time: '时间',
  fps: '帧率', duration: '时长', width: '宽', height: '高', used: '实际使用',
  fallback: '回退原因', status: '状态', code: '代码', message: '消息',
};

/** 常见英文枚举值翻成中文，其余原样显示。 */
const RESULT_VALUES: Record<string, string> = {
  roll: '卷动修剪', slide: '滑动修剪', insert: '插入', overwrite: '覆盖', ripple: '波纹',
  none: '无', preview: '预览', export: '导出', bypass: '跳过效果', line: '直线', curve: '曲线',
  center: '居中', left: '靠左', right: '靠右', in: '淡入', out: '淡出', loop: '循环',
  copy: '复制', move: '移动', scale: '缩放', snap: '吸附', J: 'J 切', L: 'L 切',
  sha: 'SHA 摘要', crc32: 'CRC32 摘要',
};

function humanizeResult(value: unknown, depth = 0): React.ReactNode {
  if (value === null || value === undefined) return <span className="text-[var(--text-faint)]">（无返回值）</span>;
  if (typeof value === 'boolean') return <span className={value ? 'text-[var(--text-ok, #4ade80)]' : 'text-[var(--text-danger)]'}>{value ? '是' : '否'}</span>;
  if (typeof value === 'number' || typeof value === 'string') {
    const raw = String(value);
    return <span className="break-all">{RESULT_VALUES[raw] ?? raw}</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-[var(--text-faint)]">（空）</span>;
    return <ul className="ml-3 list-disc">
      {value.slice(0, 12).map((item, i) => <li key={i}>{humanizeResult(item, depth + 1)}</li>)}
      {value.length > 12 ? <li className="text-[var(--text-faint)]">…还有 {value.length - 12} 项</li> : null}
    </ul>;
  }
  if (typeof value === 'object' && depth < 3) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="text-[var(--text-faint)]">（空）</span>;
    return <ul className="space-y-0.5">
      {entries.slice(0, 14).map(([key, val]) => (
        <li key={key}><span className="text-[var(--text-faint)]">{RESULT_LABELS[key] ?? key}：</span>{humanizeResult(val, depth + 1)}</li>
      ))}
      {entries.length > 14 ? <li className="text-[var(--text-faint)]">…还有 {entries.length - 14} 项</li> : null}
    </ul>;
  }
  return <pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</pre>;
}

export function CapabilityToolbox({ projectId, selectedClipId = null, selectionToken = '', onResult }: CapabilityToolboxProps) {
  const t = useT();
  const x = (key: string) => t(`plugin.cut.capability.${key}`);
  const word = (key: string, fallback: string) => {
    const got = x(key);
    return got === `plugin.cut.capability.${key}` ? fallback : got;
  };
  const api = React.useMemo(() => capabilityApi(projectId), [projectId]);
  const [chosen, setChosen] = React.useState<CapabilityMeta | null>(null);
  const [input, setInput] = React.useState('{}');
  const [result, setResult] = React.useState<unknown>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [advanced, setAdvanced] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [available, setAvailable] = React.useState<Set<string> | null>(null);
  const [clips, setClips] = React.useState<CapabilityClip[]>([]);
  const [rev, setRev] = React.useState('');
  const [applyable, setApplyable] = React.useState<Set<string>>(new Set());
  const [applying, setApplying] = React.useState(false);
  const [undoSnapshot, setUndoSnapshot] = React.useState<CapabilityUndo | null>(null);
  const [clipEffectOn, setClipEffectOn] = React.useState(false);
  const previewOf = React.useRef<{ rev: string; targetId: string } | null>(null);
  /* the rev our own apply just produced: loading the clips changes rev and must not wipe its own undo snapshot */
  const ownApplyRev = React.useRef<string | null>(null);
  const sectionRef = React.useRef<HTMLElement | null>(null);
  const [narrow, setNarrow] = React.useState(false);

  React.useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setNarrow(el.clientWidth < 520);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loadClips = React.useCallback(() => {
    let alive = true;
    api.clips().then((r) => {
      if (!alive) return;
      setRev(r.rev);
      setClips(r.clips);
      setApplyable(new Set(r.applyable));
    }).catch(() => { if (alive) setClips([]); });
    return () => { alive = false; };
  }, [api]);

  React.useEffect(() => {
    let alive = true;
    api.list().then((list) => { if (alive) setAvailable(new Set(list)); }).catch(() => { if (alive) setAvailable(new Set()); });
    const stop = loadClips();
    return () => { alive = false; stop(); };
  }, [api, loadClips]);

  /* The target is the editor's selected clip instance, never a guesses-at-first-clip fallback. */
  const target = clips.find((c) => c.id === selectedClipId) ?? null;
  const targetId = target && !target.locked ? target.id : '';

  /* A change of selection, project or film version invalidates any preview and undo snapshot still on screen. */
  React.useEffect(() => {
    if (ownApplyRev.current && ownApplyRev.current === rev) {
      ownApplyRev.current = null;
      return;
    }
    setResult(undefined);
    setUndoSnapshot(null);
    previewOf.current = null;
    setError('');
  }, [projectId, selectedClipId, selectionToken, rev, targetId]);

  const groups = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return groupCatalog().map((g) => ({
      ...g,
      items: g.items.filter((m) => {
        if (available && !available.has(m.name)) return false;
        if (!q) return true;
        return [word(`item.${m.key}.title`, m.title), word(`item.${m.key}.desc`, m.desc), word(`group.${m.groupKey}`, m.group), m.name, m.title, m.desc].some((v) => v.toLowerCase().includes(q));
      }),
    })).filter((g) => g.items.length > 0);
  }, [available, query]);

  const pick = (m: CapabilityMeta) => {
    setChosen(m);
    setInput(sampleText(m));
    setResult(undefined);
    setError('');
  };

  const call = async () => {
    if (!chosen) return;
    setBusy(true); setError(''); setResult(undefined);
    let parsed: unknown;
    try { parsed = JSON.parse(input); }
    catch { setBusy(false); setError(x('badJson')); return; }
    const r: CapabilityResult = await api.invoke(chosen.name, parsed);
    setBusy(false);
    if (!r.ok) { setError(`${RESULT_LABELS[r.reason ?? ''] ?? r.reason ?? '调用失败'}${r.message ? `：${r.message}` : ''}`); return; }
    previewOf.current = { rev, targetId };
    setResult(r.value);
    onResult?.(chosen.name, r.value);
  };

  const applyToFilm = async () => {
    if (!chosen || !target || !targetId || result === undefined) return;
    if (!previewOf.current || previewOf.current.rev !== rev || previewOf.current.targetId !== targetId) {
      setResult(undefined);
      setError(word('conflict', '工程已变，请重新点一次应用。'));
      return;
    }
    if (!window.confirm(word('confirmApply', `把这次改动应用到当前工程（${target.name} · 第 ${target.usage} 次使用）？应用后可以点「撤销这次应用」退回。`))) return;
    let parsed: unknown;
    try { parsed = JSON.parse(input); }
    catch { setBusy(false); setError(x('badJson')); return; }
    setApplying(true); setError('');
    const r = await api.apply(chosen.name, { ...(typeof parsed === 'object' && parsed ? parsed : {}), clipId: targetId }, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('applyFailed', '应用失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    const snapshot = r.value && typeof r.value === 'object' && 'undo' in r.value
      ? (r.value as { undo?: CapabilityUndo }).undo : undefined;
    setUndoSnapshot(snapshot && typeof snapshot.text === 'string' && typeof snapshot.rev === 'string' ? snapshot : null);
    ownApplyRev.current = typeof (r.value as { rev?: unknown })?.rev === 'string' ? (r.value as { rev: string }).rev : null;
    loadClips();
    onResult?.(chosen.name, r.value);
  };

  const undoApply = async () => {
    if (!undoSnapshot) return;
    setApplying(true); setError('');
    const r = await api.undo(undoSnapshot, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('undoFailed', '撤销失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    setUndoSnapshot(null);
    setClipEffectOn(false);
    loadClips();
    onResult?.('undo', r.value);
  };

  /* One real step: FFmpeg detects speech on the voice clip, then only the music clip gets editable volume keys. */
  const autoDuck = async () => {
    setApplying(true); setError(''); setResult(undefined);
    const r = await api.autoDucking({ voiceClipId: selectedClipId || undefined, musicLevel: -12 }, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('applyFailed', '应用失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    const snapshot = r.value && typeof r.value === 'object' && 'undo' in r.value
      ? (r.value as { undo?: CapabilityUndo }).undo : undefined;
    setUndoSnapshot(snapshot && typeof snapshot.text === 'string' && typeof snapshot.rev === 'string' ? snapshot : null);
    ownApplyRev.current = typeof (r.value as { rev?: unknown })?.rev === 'string' ? (r.value as { rev: string }).rev : null;
    setResult(r.value);
    loadClips();
    onResult?.('audio.ducking', r.value);
  };

  /* One real step: sample actual video/reference frames and write the measured --fx-* grade to selected clips. */
  const autoColor = async () => {
    setApplying(true); setError(''); setResult(undefined);
    const r = await api.autoColor({ clipIds: selectedClipId ? [selectedClipId] : [] }, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('applyFailed', '应用失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    const snapshot = r.value && typeof r.value === 'object' && 'undo' in r.value
      ? (r.value as { undo?: CapabilityUndo }).undo : undefined;
    setUndoSnapshot(snapshot && typeof snapshot.text === 'string' && typeof snapshot.rev === 'string' ? snapshot : null);
    ownApplyRev.current = typeof (r.value as { rev?: unknown })?.rev === 'string' ? (r.value as { rev: string }).rev : null;
    setResult(r.value);
    loadClips();
    onResult?.('color.adjust', r.value);
  };

  /* One real step: bake the FFmpeg effect chain for ONE selected clip, keep its film span, and allow turning it off. */
  const applyClipEffects = async (effects: Record<string, unknown>) => {
    if (!selectedClipId) { setError(word('noClipSelected', '请先在时间线上选中一个片段。')); return; }
    setApplying(true); setError(''); setResult(undefined);
    const r = await api.clipEffects({ clipId: selectedClipId, effects }, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('applyFailed', '应用失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    const snapshot = r.value && typeof r.value === 'object' && 'undo' in r.value
      ? (r.value as { undo?: CapabilityUndo }).undo : undefined;
    setUndoSnapshot(snapshot && typeof snapshot.text === 'string' && typeof snapshot.rev === 'string' ? snapshot : null);
    ownApplyRev.current = typeof (r.value as { rev?: unknown })?.rev === 'string' ? (r.value as { rev: string }).rev : null;
    setResult(r.value);
    setClipEffectOn(true);
    loadClips();
    onResult?.('clip-effects', r.value);
  };

  const disableClipEffects = async () => {
    if (!selectedClipId) return;
    setApplying(true); setError(''); setResult(undefined);
    const r = await api.clipEffects({ clipId: selectedClipId, enabled: false }, rev);
    setApplying(false);
    if (!r.ok) {
      setError(r.reason === 'CONFLICT' ? word('conflict', '工程已变，请重新点一次应用。') : `${word('applyFailed', '应用失败')}${r.message ? `：${r.message}` : ''}`);
      loadClips();
      return;
    }
    const snapshot = r.value && typeof r.value === 'object' && 'undo' in r.value
      ? (r.value as { undo?: CapabilityUndo }).undo : undefined;
    setUndoSnapshot(snapshot && typeof snapshot.text === 'string' && typeof snapshot.rev === 'string' ? snapshot : null);
    ownApplyRev.current = typeof (r.value as { rev?: unknown })?.rev === 'string' ? (r.value as { rev: string }).rev : null;
    setResult(r.value);
    setClipEffectOn(false);
    loadClips();
    onResult?.('clip-effects', r.value);
  };

  return (
    <section ref={sectionRef} data-capability-toolbox="" className="flex h-full min-h-0 flex-col gap-2 px-1 text-sm">
      <header className="flex items-center justify-between">
        <strong className="font-medium">{x('title')}</strong>
        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-xs text-[var(--text-faint)]">{CAPABILITY_CATALOG.length}</span>
      </header>
      <p className="text-xs text-[var(--text-faint)]">{x('intro')}</p>
      {undoSnapshot ? <div className="flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-1 text-xs">
        <span className="text-[var(--text-ok, #4ade80)]">{x('applied')}</span>
        <button type="button" disabled={applying} onClick={() => void undoApply()}
          className="ml-auto rounded border border-[var(--border)] px-1.5 py-0.5">{x('undoApply')}</button>
      </div> : null}
      {error ? <p role="alert" className="rounded bg-[var(--bg-danger)] px-2 py-1 text-xs">{error}</p> : null}
      <div className={`grid min-h-0 flex-1 gap-2 ${narrow ? 'grid-rows-[minmax(90px,42%)_1fr]' : 'grid-cols-[minmax(130px,42%)_1fr]'}`}>
        <div className="flex min-h-0 flex-col gap-1">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            aria-label={x('search')}
            placeholder={x('searchHint')}
            className="w-full rounded border border-[var(--border)] bg-[var(--bg-input)] px-1.5 py-1 text-xs" />
          <nav aria-label={x('list')} className="min-h-0 flex-1 overflow-auto rounded border border-[var(--border)] p-1">
            {groups.length === 0 ? <p className="p-1 text-xs text-[var(--text-faint)]">{x('noMatch')}</p> : null}
            {groups.map((g) => (
              <div key={g.groupKey} className="mb-1">
                <div className="mt-1 border-b border-[var(--border)] px-1 py-0.5 text-xs font-medium text-[var(--text-muted)]">{word(`group.${g.groupKey}`, g.group)}</div>
                {g.items.map((m) => (
                  <button type="button" key={m.name} title={m.name} aria-pressed={chosen?.name === m.name}
                    onClick={() => pick(m)}
                    className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-xs ${
                      chosen?.name === m.name ? 'bg-[var(--bg-accent)] text-[var(--text-on-accent)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                    {word(`item.${m.key}.title`, m.title)}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </div>
        <div className="flex min-h-0 flex-col gap-2 overflow-auto">
          {chosen ? <>
            <div>
              <div className="font-medium">{word(`item.${chosen.key}.title`, chosen.title)}</div>
              <p className="mt-0.5 text-xs text-[var(--text-faint)]">{word(`item.${chosen.key}.desc`, chosen.desc)}</p>
            </div>
            <div className="flex gap-1.5">
              <button type="button" disabled={busy} onClick={() => void call()}
                className="rounded bg-[var(--bg-accent)] px-2 py-1 text-xs text-[var(--text-on-accent)] disabled:opacity-50">
                {busy ? x('running') : x('run')}
              </button>
              <button type="button" onClick={() => { setInput(sampleText(chosen)); setResult(undefined); setError(''); }}
                className="rounded border border-[var(--border)] px-2 py-1 text-xs">{x('reset')}</button>
              {chosen.name === 'audio.ducking' ? <button type="button" disabled={applying} onClick={() => void autoDuck()}
                className="rounded border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50"
                title={word('autoDuckHint', '从真实人声检测说话区间，只压低配乐，保护人工音量线与独立音轨')}>
                {applying ? x('running') : word('autoDuck', '自动音乐避让（真实人声）')}
              </button> : null}
              {chosen.name === 'color.adjust' ? <button type="button" disabled={applying} onClick={() => void autoColor()}
                className="rounded border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50"
                title={word('autoColorHint', '从真实画面取样计算亮度、对比与饱和度，写入选中片段')}>
                {applying ? x('running') : word('autoColor', '自动取样调色')}
              </button> : null}
              {chosen.name === 'anim.motionBlur' ? <button type="button" disabled={applying} onClick={() => void applyClipEffects({ denoise: 3, deflicker: 5, motionBlur: true, shutter: 0.5, samples: 4 })}
                className="rounded border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50"
                title={word('clipEffectsHint', '只对选中片段真实烘焙降噪、去闪烁、运动模糊与快门角，时间线位置不变，可关闭与撤销')}>
                {applying ? x('running') : word('clipEffects', '片段级特效烘焙')}
              </button> : null}
              {chosen.name === 'effect.frameInterp' ? <button type="button" disabled={applying} onClick={() => void applyClipEffects({ opticalFlow: true, slowFactor: 0.5, fps: 30 })}
                className="rounded border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50"
                title={word('opticalFlowHint', '本机有 minterpolate 时用真实光流插值做单片段慢动作，并保持片段在片长中的位置不变')}>
                {applying ? x('running') : word('opticalFlow', '光流慢动作（单片段）')}
              </button> : null}
              {clipEffectOn && selectedClipId && (chosen.name === 'anim.motionBlur' || chosen.name === 'effect.frameInterp')
                ? <button type="button" disabled={applying} onClick={() => void disableClipEffects()}
                  className="rounded border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50">
                  {word('disableClipEffects', '关闭该片段特效')}
                </button> : null}
            </div>
            <button type="button" onClick={() => setAdvanced((v) => !v)}
              className="self-start text-xs text-[var(--text-faint)] underline">
              {advanced ? x('hideAdvanced') : x('showAdvanced')}
            </button>
            {advanced ? <textarea id="capability-input" spellCheck={false} rows={8} value={input}
              onChange={(e) => setInput(e.target.value)}
              className="w-full rounded border border-[var(--border)] bg-[var(--bg-input)] p-1.5 font-mono text-xs" /> : null}
            {result !== undefined ? <div className="rounded border border-[var(--border)] bg-[var(--bg-subtle)] p-2">
              <div className="mb-1 text-xs text-[var(--text-faint)]">{x('result')}</div>
              {applyable.has(chosen.name) ? <>
                <div className="mb-1 text-xs text-[var(--text-faint)]">{word('applyHint', '这项可直接改当前工程；先选片段再点应用。')}</div>
                <div data-capability-target="" className="mb-1 rounded border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1 text-[11px] leading-4 text-[var(--text-muted)]">
                  {target ? <>
                    <div>{word('targetTrack', '轨道')} {target.track + 1} · <b className="text-[var(--text)]">{target.name}</b> · {word('targetUsage', '第 {n} 次使用').replace('{n}', String(target.usage))}</div>
                    <div>{word('targetRange', '原片区间')} {target.time[0] ?? 0}s–{target.time[1] ?? '?'}s · {word('targetAt', '时间线位置')} {target.at}s · #{target.id}</div>
                  </> : <div>{selectedClipId ? word('targetLocked', '这条轨道已锁定，先解锁再改。') : word('noSelection', '还没在时间线上选片段，选好后才能应用。')}</div>}
                </div>
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <button type="button" disabled={applying || !targetId} onClick={() => void applyToFilm()}
                    className="rounded bg-[var(--bg-accent)] px-2 py-1 text-xs text-[var(--text-on-accent)] disabled:opacity-50">
                    {applying ? x('running') : x('apply')}
                  </button>
                </div>
              </> : <div className="mb-1 text-xs text-[var(--text-faint)]">{word('previewOnly', '仅判定演示，不会改动工程。')}</div>}
              {humanizeResult(result)}
            </div> : null}
          </> : <p className="flex h-full items-center justify-center text-center text-xs text-[var(--text-faint)]">{x('pick')}</p>}
        </div>
      </div>
    </section>
  );
}
