import React from 'react';
import { ChevronDown, ChevronRight, Film, Undo2 } from 'lucide-react';
import { commandWords, type RefineScope } from './refine-command-words';
import { useLanguage, useT } from '@/i18n';
import { pluginApi } from '@/lib/plugin-api';
import type { BatchTarget } from './BatchExportDialog';

const film = pluginApi('film');
const zero = { brightness: 0, contrast: 0, saturate: 0 };
const keys = ['brightness', 'contrast', 'saturate'] as const;
const button = 'rounded-md border border-[var(--border)] px-2 py-1 text-[12px] hover:bg-[var(--bg-hover)] disabled:opacity-50';
// Remember unresolved choices when the dialog is closed and reopened in this window.
const outstanding = new Set<string>();
type Retry = { batch: string; scope: RefineScope; atMs: number | null; values: typeof zero; started: number };
type Row = { locked?: number; id: string; status: string; count: number; receipt?: string | null; retry?: Retry };
interface Preview {
  values: typeof zero;
  scope: RefineScope;
  token: string | null;
  ready: string[];
  items: Row[];
  first: string | null;
  pair: { before: string; after: string } | null;
}

/** Export membership stays frozen. This subset controls only the optional color operation. */
export function BatchRefinePanel({ targets, onBusy, onPending, initialAtMs, initialCommand }: {
  targets: readonly BatchTarget[];
  initialAtMs?: number;
  initialCommand?: string;
  onBusy: (busy: boolean) => void;
  onPending: (pending: boolean) => void;
}) {
  const t = useT();
  const words = commandWords[useLanguage()];
  const x = (key: string) => key === 'ambiguous' ? words.ambiguous : t('batchRefine.' + key);
  const handoff = targets.length === 1 && typeof initialAtMs === 'number' && typeof initialCommand === 'string';
  const [command,setCommand] = React.useState(handoff ? initialCommand : '');
  const [scope,setScope] = React.useState<RefineScope>(handoff ? 'current-clip' : 'selected');
  const [seconds,setSeconds] = React.useState(handoff ? String(initialAtMs/1000) : '0');
  const spoken = command.trim().length > 0;
  const [expanded, setExpanded] = React.useState(false);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [values, setValues] = React.useState(zero);
  const [rows, setRows] = React.useState<Record<string, Row>>({});
  const [pending, setPending] = React.useState<Preview | null>(null);
  const [attempted, setAttempted] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState('');
  const [stopping, setStopping] = React.useState(false);
  const [unresolved, setUnresolved] = React.useState<string[]>([]);
  React.useLayoutEffect(()=>{
    setUnresolved(targets.map(t=>t.id).filter(id=>outstanding.has(id)));
  },[targets]);
  React.useLayoutEffect(()=>{
    onPending(!!busy || !!pending?.token || unresolved.length>0);
  },[busy,pending,unresolved,onPending]);
  const [count, setCount] = React.useState('');
  const [error, setError] = React.useState('');
  const toggler = React.useRef<HTMLButtonElement>(null);
  const confirmation = React.useRef<HTMLInputElement>(null);
  const gate = React.useRef(false);
  const life = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => life.current?.abort(), []);
  const ids = targets.map(r=>r.id);
  const failed = targets.filter(({id}) => attempted.includes(id) && ['failed','conflict','review'].includes(rows[id]?.status) && !rows[id]?.receipt).map(r=>r.id);
  const invalidate = () => { setPending(null); setCount(''); setError(''); };
  const merge = (items: Row[]) => {
    for (const row of items) {
      if(row.status==='applied') outstanding.delete(row.id);
      else if(row.receipt || row.status==='cancelled') outstanding.delete(row.id);
    }
    setUnresolved(ids.filter(id=>outstanding.has(id)));
    setRows(old=>({...old,...Object.fromEntries(items.map(row=>[row.id,row]))}));
  };
  const run = async (name: string, action: (signal: AbortSignal)=>Promise<void>) => {
    if (gate.current) return;
    gate.current = true;
    const control = new AbortController();
    life.current = control;
    setBusy(name);
    onBusy(name === 'applying' || name === 'undo');
    setError('');
    try { await action(control.signal); }
    catch (cause) {
      if (!control.signal.aborted) {
        invalidate();
        if (name === 'applying' && pending) {
          merge(pending.ready.map(id=>({id,status:'conflict',count:0})));
        }
        const invalid = name === 'generating' && (cause as {status?:number})?.status === 400;
        setError(invalid ? words.invalid : x(name === 'undo' ? 'undoConflict' : 'requestError'));
      }
    } finally {
      gate.current = false;
      if (!control.signal.aborted) {
        setBusy(''); setStopping(false); onBusy(false);
        requestAnimationFrame(() => {
          // The button that launched the action may have been removed or disabled.
          if (confirmation.current) {
            confirmation.current.focus({ preventScroll: true });
            confirmation.current.parentElement?.scrollIntoView({ block: 'nearest' });
          } else if (document.activeElement === document.body) {
            toggler.current?.focus({ preventScroll: true });
          }
        });
      }
    }
  };
  const toggle = () => {
    invalidate();
    setExpanded(!expanded);
    if (!expanded) void run('loading', async signal=>{
      const {items} = await film.request<{items:Row[]}>('batch-refine/state', {method:'POST',json:{ids},signal});
      merge(items);
      setSelected(handoff && !items[0]?.receipt ? ids : []);
    });
  };
  // A screening note is only a draft. Mounting may read receipts but never renders or writes a change.
  React.useEffect(()=>{
    if(!handoff)return;
    const timer=window.setTimeout(()=>toggle(),0);
    return ()=>window.clearTimeout(timer);
  },[handoff]);
  const explicit = () => {invalidate();setAttempted([]);};
  const preview = (subset: string[], retry=false, recovered?: Retry) => void run('generating', async signal=>{
    invalidate();
    const targetScope=recovered ? (recovered.scope==='batch'?'selected':recovered.scope) : scope;
    const time=recovered ? String((recovered.atMs??0)/1000) : seconds;
    const atMs = targetScope==='current-clip' ? Math.round(Number(time)*1000) : 0;
    if((targetScope==='single'||targetScope==='current-clip') && subset.length!==1 ||
      targetScope==='current-clip' && (!/^\d+(?:\.\d{1,3})?$/.test(time)||!Number.isSafeInteger(atMs))){
      setError(words.timing);return;
    }
    if(recovered) {
      setValues(recovered.values);
      setScope(targetScope);
      setSeconds(time);
      setCommand('');
    }
    // A full-batch request includes prior successes for validation, never as pending changes.
    for (const id of subset) {
      if (rows[id]?.receipt) outstanding.delete(id);
      else outstanding.add(id);
    }
    setUnresolved(ids.filter(id=>outstanding.has(id)));
    setAttempted(subset);
    setSelected(subset.filter(id=>!rows[id]?.receipt));
    const payload = {ids:subset, batchIds:retry ? subset : ids, scope:targetScope, atMs,
      ...(recovered ? {values:recovered.values} : spoken ? {command} : {values})};
    const plan = await film.request<Preview>('batch-refine/preview', {method:'POST',json:payload,signal});
    if (signal.aborted) return;
    // A receipt may have gone stale since the panel opened.
    const pendingIds = plan.items.filter(row=>!row.receipt && row.status!=='applied').map(row=>row.id);
    pendingIds.forEach(id=>outstanding.add(id));
    setSelected(pendingIds);
    merge(plan.items);
    setPending(plan);
  });
  const stop = async () => {
    if(!pending?.token || stopping)return;
    setStopping(true);
    try {
      await film.post('batch-refine/cancel',{token:pending.token});
    } catch {
      if(gate.current) { setError(x('requestError')); setStopping(false); }
    }
  };
  const confirm = () => {
    if (!pending?.token || count !== String(pending.ready.length)) return;
    void run('applying', async () => {
      const result = await film.post<{items:Row[]}>('batch-refine/confirm', {
        token:pending.token, ids:pending.ready, count:Number(count),
      });
      merge(result.items);
      setSelected([]);
      invalidate();
    });
  };
  const undo = (r:Row) => void run('undo', async()=>{
    invalidate();
    const item = await film.post<Row>('batch-refine/undo', {id:r.id,receipt:r.receipt});
    merge([item]);
  });
  const team = pending?.ready.length ?? 0;
  const dirty = spoken || keys.some(k=>values[k]!==0);
  // Reopening only offers a fresh comparison. A retry never inherits unrelated batches or cancelled rows.
  const recovered = !handoff && !dirty && !selected.length && !attempted.length
    ? Object.values(rows).flatMap(r=>r.retry ? [r.retry] : []).sort((a,b)=>b.started-a.started)[0]
    : undefined;
  const previous = recovered ? ids.filter(id=>rows[id]?.retry?.batch===recovered.batch) : [];
  const chosen = scope==='batch' ? ids : selected;
  const adjustments = pending?.values ?? (spoken ? zero : values);
  const first = targets.find(target=>target.id===pending?.first)?.name;
  return <div className="mb-3 text-[12px]" data-batch-refine="">
    <button ref={toggler} type="button" aria-expanded={expanded} disabled={!!busy} onClick={toggle}
      className="mb-2 flex items-center gap-1 font-medium text-[var(--text)]">
      {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>} {handoff?words.reviewTitle:x('title')}
    </button>
    <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
      {targets.map(target=>{
        const row=rows[target.id];
        const checked=chosen.includes(target.id);
        return <div key={target.id} className="flex items-center gap-2 rounded-md bg-[var(--bg-field)] px-2 py-1.5">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            {expanded ? <input type="checkbox" checked={checked} disabled={!!busy||!!row?.receipt||!row||scope==='batch'}
              onChange={()=>{
                explicit();
                setSelected(scope==='single'||scope==='current-clip' ? (checked?[]:[target.id]) :
                  ids.filter(id=>id===target.id?!checked:selected.includes(id)));
              }}/> : <Film size={14} className="shrink-0 text-[var(--text-faint)]"/>}
            <span className="truncate" title={target.name}>{target.name}</span>
          </label>
          {expanded && row && row.status!=='idle' && (row.status!=='ready'||pending) &&
            <span className="max-w-[48%] text-right text-[11px] text-[var(--text-muted)]">
              {x(row.status).replace('{n}',String(row.count))}
              {!!row.locked && <> · {x('lockedCount').replace('{n}',String(row.locked))}</>}
            </span>}
          {expanded && row?.receipt && <button type="button" className={button} disabled={!!busy} onClick={()=>undo(row)}
            title={x('undo')} aria-label={x('undo')+' '+target.name}><Undo2 size={14}/></button>}
        </div>;
      })}
    </div>
    {!busy && !pending?.token && unresolved.length>0 && <div className="mt-2 flex flex-wrap items-center gap-2" role="status">
      <span>{x('resolve').replace('{n}',String(unresolved.length))}</span>
      <button type="button" className={button} onClick={()=>{
        unresolved.forEach(id=>outstanding.delete(id));
        setUnresolved([]); invalidate(); setSelected([]); setAttempted([]);
      }}>{x('discard')}</button>
    </div>}
    {expanded && <div className="mt-3 space-y-2 border-b border-[var(--border)] pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={words.scope} className={button+' max-w-full bg-[var(--bg-field)]'} value={scope} disabled={!!busy}
          onChange={e=>{
            explicit(); const next=e.target.value as RefineScope; setScope(next);
            if(next==='single'||next==='current-clip'){
              if(targets.length===1 && !rows[targets[0].id]?.receipt)setSelected(ids);
              else if(selected.length!==1)setSelected([]);
            }
          }}>
          {(['current-clip','single','selected','batch'] as const).map(k=><option key={k} value={k}>{words[k]}</option>)}
        </select>
        {scope==='current-clip' && <label className="flex items-center gap-2">
          {words.seconds}
          <input className={button+' w-20 bg-[var(--bg-field)]'} type="text" inputMode="decimal" disabled={!!busy}
            value={seconds} onChange={e=>{explicit();setSeconds(e.target.value);}}/>
        </label>}
      </div>
      <input aria-label={words.label} title={words.invalid} data-refine-command="" type="text" autoComplete="off"
        value={command} maxLength={240} disabled={!!busy} placeholder={words.example}
        className={button+' w-full bg-[var(--bg-field)]'}
        onChange={e=>{explicit();setCommand(e.target.value);}}
        onKeyDown={e=>{
          if(e.key==='Enter' && !e.nativeEvent.isComposing){
            e.preventDefault();
            if(spoken && chosen.length && !busy)preview(chosen);
          }
        }}/>
      {keys.map(key=><label key={key} className="flex items-center gap-2">
        <span className="w-24">{x(key)}</span>
        <input type="range" aria-label={x(key)} min={-50} max={50} step={1} value={adjustments[key]} disabled={!!busy||spoken}
          className="min-w-0 flex-1 accent-[var(--accent)]"
          onChange={e=>{explicit();setValues({...values,[key]:Number(e.target.value)});}}/>
        <output className="w-12 text-right tabular-nums">{spoken&&!pending?'—':String(adjustments[key])+'%'}</output>
      </label>)}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={!!busy||!chosen.length||!dirty}
          onClick={()=>preview(chosen)}>{x('preview').replace('{n}',String(chosen.length))}</button>
        <button type="button" className={button} disabled={!!busy||!dirty} onClick={()=>{explicit();setValues(zero);setCommand('');}}>{x('reset')}</button>
        {!!failed.length && <button type="button" className={button} disabled={!!busy||!dirty}
          onClick={()=>preview(failed,true)}>{x('retry').replace('{n}', String(failed.length))}</button>}
        {recovered && previous.length>0 && <button type="button" className={button} disabled={!!busy}
          onClick={()=>preview(previous,true,recovered)}>{x('retry').replace('{n}',String(previous.length))}</button>}
        {busy==='applying' && <button type="button" className={button} disabled={stopping}
          onClick={()=>void stop()}>{x(stopping?'stopping':'stop')}</button>}
      </div>
      {pending?.pair && <div>
        <div className="mb-1 break-words font-medium">{first} · {words[pending.scope]} · {words.summary}</div>
        <div className="grid grid-cols-2 gap-2">
          {(['before','after'] as const).map(side=><figure key={side} className="text-center">
            <img alt={x(side)} src={'data:image/jpeg;base64,'+pending.pair![side]}
              className="h-44 w-full rounded-md bg-black object-contain"/>
            <figcaption className="mt-1">{x(side)}</figcaption>
          </figure>)}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2">
          {(handoff ? words.count : x('count')).replace('{n}',String(team)).replace('{all}',String(targets.length))}
          <input ref={confirmation} type="number" min={1} max={team} step={1} inputMode="numeric" value={count} disabled={!!busy}
            className="w-16 rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1"
            onChange={e=>setCount(e.target.value)}/>
          </label>
          <button type="button" className={button} disabled={!!busy||!team||count!==String(team)} onClick={confirm}>
            {x('apply').replace('{n}',String(team))}
          </button>
        </div>
      </div>}
      {(busy||error) && <div role="status" className="text-[var(--text-muted)]">{busy?x(busy):error}</div>}
    </div>}
  </div>;
}
