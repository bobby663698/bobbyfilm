/**
 * 给人用的功能面板。左边是中文功能名（不是函数名），选中后显示"这是做什么的"，
 * 点"试一下"直接填入一段可运行的示例输入，点"开始"看结果的人话解读。
 * 不懂的人不用碰 JSON；懂的人可以展开"高级"直接改参数。
 * 这些能力都是本地判定，不写工程、不联网、不调模型。
 */
import React from 'react';
import { useT } from 'bobbyfilm/editor/react';
import { capabilityApi, type CapabilityResult } from '../lib/capability-api';
import { CAPABILITY_CATALOG, groupCatalog, sampleText, type CapabilityMeta } from '../lib/capability-catalog';

export interface CapabilityToolboxProps {
  projectId: string;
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

export function CapabilityToolbox({ projectId, onResult }: CapabilityToolboxProps) {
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
  const sectionRef = React.useRef<HTMLElement | null>(null);
  const [narrow, setNarrow] = React.useState(false);

  React.useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setNarrow(el.clientWidth < 360);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    let alive = true;
    api.list().then((list) => { if (alive) setAvailable(new Set(list)); }).catch(() => { if (alive) setAvailable(new Set()); });
    return () => { alive = false; };
  }, [api]);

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
    setResult(r.value);
    onResult?.(chosen.name, r.value);
  };

  return (
    <section ref={sectionRef} data-capability-toolbox="" className="flex h-full min-h-0 flex-col gap-2 text-sm">
      <header className="flex items-center justify-between">
        <strong className="font-medium">{x('title')}</strong>
        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-xs text-[var(--text-faint)]">{CAPABILITY_CATALOG.length}</span>
      </header>
      <p className="text-xs text-[var(--text-faint)]">{x('intro')}</p>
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
                <div className="px-1 py-0.5 text-xs text-[var(--text-faint)]">{word(`group.${g.groupKey}`, g.group)}</div>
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
              {humanizeResult(result)}
            </div> : null}
          </> : <p className="text-xs text-[var(--text-faint)]">{x('pick')}</p>}
        </div>
      </div>
    </section>
  );
}
