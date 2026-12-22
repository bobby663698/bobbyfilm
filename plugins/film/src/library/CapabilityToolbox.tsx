/**
 * A small workbench for the 78 pure capabilities (batches 2-6). It lists what the film plugin actually exposes,
 * groups it by namespace, and lets a person call a capability with a JSON input and see the result. These decisions
 * never write a film: the result (often an ops list) is shown so it can be reviewed or handed to the ordinary edit
 * route. No model, no network beyond the local plugin API, no ACP.
 */
import React from 'react';
import { useT } from 'bobbyfilm/editor/react';
import { capabilityApi, groupNames, type CapabilityInfo } from '../lib/capability-api';

export interface CapabilityToolboxProps {
  projectId: string;
  /** Optional: called with the returned value when a capability succeeds and the caller wants to use it. */
  onResult?: (name: string, value: unknown) => void;
}

export function CapabilityToolbox({ projectId, onResult }: CapabilityToolboxProps) {
  const t = useT();
  const api = React.useMemo(() => capabilityApi(projectId), [projectId]);
  const [names, setNames] = React.useState<string[]>([]);
  const [chosen, setChosen] = React.useState<CapabilityInfo | null>(null);
  const [input, setInput] = React.useState('{}');
  const [result, setResult] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    let alive = true;
    api.list().then((list) => { if (alive) setNames(list); }).catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [api]);

  const groups = React.useMemo(() => groupNames(names), [names]);

  const call = async () => {
    if (!chosen) return;
    setBusy(true); setError(''); setResult('');
    let parsed: unknown;
    try { parsed = JSON.parse(input); }
    catch { setBusy(false); setError(t('capability.badJson') ?? 'Invalid JSON'); return; }
    const r = await api.invoke(chosen.name, parsed);
    setBusy(false);
    if (!r.ok) { setError(`${r.reason ?? 'CALL_FAILED'}: ${r.message ?? ''}`); return; }
    setResult(JSON.stringify(r.value, null, 2));
    onResult?.(chosen.name, r.value);
  };

  return (
    <section data-capability-toolbox="" className="flex h-full min-h-0 flex-col gap-2 text-sm">
      <header className="flex items-center justify-between">
        <strong className="font-medium">{t('capability.title') ?? '工具箱'}</strong>
        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-xs text-[var(--text-faint)]">{names.length}</span>
      </header>
      {error ? <p role="alert" className="rounded bg-[var(--bg-danger)] px-2 py-1 text-xs">{error}</p> : null}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(120px,40%)_1fr] gap-2">
        <nav aria-label={t('capability.list') ?? 'Capabilities'} className="min-h-0 overflow-auto rounded border border-[var(--border)] p-1">
          {groups.map((g) => (
            <div key={g.group} className="mb-1">
              <div className="px-1 py-0.5 text-xs text-[var(--text-faint)]">{g.group}</div>
              {g.items.map((c) => (
                <button type="button" key={c.name} title={c.name} aria-pressed={chosen?.name === c.name}
                  onClick={() => { setChosen(c); setResult(''); setError(''); }}
                  className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-xs ${
                    chosen?.name === c.name ? 'bg-[var(--bg-accent)] text-[var(--text-on-accent)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                  {c.method}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="flex min-h-0 flex-col gap-1">
          {chosen ? <>
            <div className="truncate font-mono text-xs text-[var(--text-faint)]">{chosen.name}</div>
            <label htmlFor="capability-input" className="text-xs text-[var(--text-faint)]">{t('capability.input') ?? '输入 (JSON)'}</label>
            <textarea id="capability-input" spellCheck={false} rows={10} value={input}
              onChange={(e) => setInput(e.target.value)}
              className="min-h-0 flex-1 rounded border border-[var(--border)] bg-[var(--bg-input)] p-1.5 font-mono text-xs" />
            <button type="button" disabled={busy} onClick={() => void call()}
              className="rounded bg-[var(--bg-accent)] px-2 py-1 text-xs text-[var(--text-on-accent)] disabled:opacity-50">
              {busy ? (t('capability.running') ?? '运行中…') : (t('capability.call') ?? '调用')}
            </button>
            {result ? <>
              <div className="text-xs text-[var(--text-faint)]">{t('capability.result') ?? '结果'}</div>
              <pre className="max-h-40 overflow-auto rounded border border-[var(--border)] bg-[var(--bg-subtle)] p-1.5 font-mono text-xs">{result}</pre>
            </> : null}
          </> : <p className="text-xs text-[var(--text-faint)]">{t('capability.pick') ?? '从左侧选一个能力，填入参数后调用。'}</p>}
        </div>
      </div>
    </section>
  );
}
