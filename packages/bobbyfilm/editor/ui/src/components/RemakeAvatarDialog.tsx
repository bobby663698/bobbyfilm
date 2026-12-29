/**
 * Remake (04) and Avatar (05) selectors, wired to the project's own /api/remake and /api/avatar routes.
 *
 * Nothing here pretends a service call succeeded: a reference link that was not downloaded, a missing authorization
 * scope or an unavailable generator comes back with the real reason, and the draft stays saved so work is not lost.
 * Remake only reads reference information; its timeline uses this project's assets and no reference picture, sound
 * or caption.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Clapperboard, Loader2, Sparkles, X } from 'lucide-react';

import { api, call, type Listing, type Project } from '@/api';
import { pluginApi } from '@/lib/plugin-api';
import { useT } from '@/i18n';
import { LARGE_DIALOG, LARGE_DIALOG_SURFACE } from './dialog-chrome';

type Shot = {
  start: number; end: number; shotType: string; motion: string; pace: number; palette: string[];
  composition?: { centroid: [number, number]; dominant: string };
  subtitleLayout?: { bottomLuma: number; bottomContrast: number; safe: boolean; textColor: string };
  grade?: { eq: string };
};
type RemakeDoc = {
  ok: boolean; reason?: string; shots: Shot[]; sampled?: number; assets?: string[];
  cuts?: number[]; autoDetected?: boolean; stats?: Record<string, number>;
  grade?: { css: Record<string, string>; eq: string };
};
type RemakePlan = {
  ok: boolean; reason?: string;
  clips: Array<{ src: string; at: number; time: [number, number]; shotType?: string; style?: string }>;
  duration?: number; note?: string; excludedAssets?: string[]; referenceExcluded?: boolean;
  canvas?: { w: number; h: number; fps?: number } | null;
};

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '7px 9px', borderRadius: 7, border: '1px solid var(--border)',
  background: 'var(--bg-field)', color: 'var(--text)', fontSize: 13,
};
const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-muted)' };
const buttonStyle: React.CSSProperties = {
  padding: '7px 12px', borderRadius: 7, border: '1px solid var(--border)', background: 'var(--primary)',
  color: 'var(--on-primary)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer',
};
const secondaryStyle: React.CSSProperties = { ...buttonStyle, background: 'var(--bg-field)', color: 'var(--text)' };

export function RemakeAvatarDialog({ open, projectId, onClose, onDone }: {
  open: boolean;
  projectId?: string | null;
  onClose: () => void;
  onDone?: (projectId: string) => void;
}) {
  const t = useT();
  const x = (key: string) => t(`remakeAvatar.${key}`);
  const [tab, setTab] = React.useState<'remake' | 'avatar'>('remake');
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [selected, setSelected] = React.useState<string>(projectId ?? '');
  const [listing, setListing] = React.useState<Listing | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [result, setResult] = React.useState('');

  /* Remake fields */
  const [refPath, setRefPath] = React.useState('');
  const [assets, setAssets] = React.useState<string[]>([]);
  const [doc, setDoc] = React.useState<RemakeDoc | null>(null);

  /* Avatar fields */
  const [identity, setIdentity] = React.useState('');
  const [picture, setPicture] = React.useState('');
  const [voice, setVoice] = React.useState('');
  const [scope, setScope] = React.useState('');
  const [languages, setLanguages] = React.useState('zh-CN');
  const [language, setLanguage] = React.useState('zh-CN');
  const [script, setScript] = React.useState('');
  const [audioSeconds, setAudioSeconds] = React.useState('');
  const [wordsJson, setWordsJson] = React.useState('');
  const [cutPath, setCutPath] = React.useState('');
  const [audioSource, setAudioSource] = React.useState('');
  const [duration, setDuration] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setError('');
    setResult('');
    void api.projects().then((list) => {
      setProjects(list);
      setSelected(projectId && list.some((p) => p.id === projectId) ? projectId : list[0]?.id ?? '');
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [open, projectId]);

  React.useEffect(() => {
    if (!open || !selected) { setListing(null); return; }
    let live = true;
    void api.files(selected).then((data) => {
      if (!live) return;
      setListing(data);
      const videos = data.files.filter((f) => f.kind === 'video').map((f) => f.path);
      setAssets(videos);
      const pictures = data.files.filter((f) => f.kind === 'image').map((f) => f.path);
      setPicture((was) => was && pictures.includes(was) ? was : pictures[0] ?? '');
    }).catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [open, selected]);

  if (!open || typeof document === 'undefined') return null;
  const base = `projects/${encodeURIComponent(selected)}`;
  const videos = (listing?.files ?? []).filter((f) => f.kind === 'video').map((f) => f.path);
  const pictures = (listing?.files ?? []).filter((f) => f.kind === 'image').map((f) => f.path);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const analyze = async () => {
    if (!selected || !refPath.trim() || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const ref = refPath.trim();
      /* Only the project's other assets are candidates: the reference itself is never a source for the new timeline. */
      const candidates = assets.filter((a) => a !== ref);
      const out = await call<RemakeDoc>(`${base}/remake/analyze`, { method: 'POST', json: { path: ref, assets: candidates, fps: 30 } });
      setDoc(out);
      if (!out.ok) setError(out.reason ?? x('failed'));
      else setResult(`${x('shots')}: ${out.shots.length} · ${x('cuts')}: ${out.cuts?.length ?? 0} · ${x('excluded')}: ${ref}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const makeTimeline = async () => {
    if (!selected || !assets.length || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const ref = refPath.trim();
      const plan = await call<RemakePlan>(`${base}/remake/timeline`, {
        method: 'POST', json: { assets, exclude: ref ? [ref] : [], fps: 30 },
      });
      if (!plan.ok) { setError(plan.reason ?? x('failed')); return; }
      /* No `stage` op: the project's current canvas, frame rate and existing edits stay untouched. */
      const ops = plan.clips.map((c) => ({
        op: 'insert',
        clip: { src: c.src, at: c.at, time: c.time, ...(c.style ? { style: c.style } : {}) },
        at: c.at,
      }));
      if (ops.length) await pluginApi('film').request(`${base}/edit`, { method: 'POST', json: { base: null, ops } });
      setResult(`${x('timelineDone')} · ${plan.clips.length} · ${plan.duration ?? 0}s · ${x('excluded')}: ${(plan.excludedAssets ?? []).length}`);
      onDone?.(selected);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const saveDraft = async () => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const langs = languages.split(',').map((s) => s.trim()).filter(Boolean);
      const out = await call<{ ok: boolean; reason?: string; idempotencyKey?: string }>(`${base}/avatar`, {
        method: 'POST', json: { identity, picture, voice, license: { scope, languages: langs }, language, script },
      });
      if (!out.ok) setError(out.reason ?? x('failed'));
      else setResult(`${x('draftSaved')} · ${out.idempotencyKey ?? ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const align = async () => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const words = JSON.parse(wordsJson) as unknown;
      const out = await call<{ ok: boolean; reason?: string; vtt?: string; cues?: unknown[] }>(`${base}/avatar/align`, {
        method: 'POST', json: { audioDuration: Number(audioSeconds), words, language },
      });
      if (!out.ok) setError(out.reason ?? x('failed'));
      else setResult(`WEBVTT · ${out.cues?.length ?? 0}\n${out.vtt ?? ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const toCut = async () => {
    if (!selected || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const out = await call<{ ok: boolean; reason?: string; clip?: { src: string; at: number; time?: [number, number] }; provenance?: unknown }>(`${base}/avatar/to-cut`, {
        method: 'POST', json: { path: cutPath, audioSource, duration: duration ? Number(duration) : undefined },
      });
      if (!out.ok || !out.clip) { setError(out.reason ?? x('failed')); return; }
      const clip = { src: out.clip.src, at: out.clip.at, ...(out.clip.time ? { time: out.clip.time } : {}) };
      /* Keep the existing canvas and edits: no `stage` op is written. */
      await pluginApi('film').request(`${base}/edit`, { method: 'POST', json: { base: null, ops: [{ op: 'insert', clip, at: clip.at }] } });
      setResult(`${x('cutDone')} · ${JSON.stringify(out.provenance)}`);
      onDone?.(selected);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const toggleAsset = (path: string) => setAssets((list) => list.includes(path) ? list.filter((a) => a !== path) : [...list, path]);

  return createPortal(
    <div className={LARGE_DIALOG} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div
        role="dialog" aria-modal="true" aria-label={x('title')} tabIndex={-1} autoFocus
        className={LARGE_DIALOG_SURFACE}
        style={{ width: 'min(680px, calc(100vw - 32px))', maxHeight: 'min(820px, calc(100vh - 48px))', overflow: 'hidden', display: 'flex', flexDirection: 'column', outline: 'none' }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !busy) { e.preventDefault(); onClose(); } }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ ...secondaryStyle, display: 'flex', alignItems: 'center', gap: 6, background: tab === 'remake' ? 'var(--primary)' : 'var(--bg-field)', color: tab === 'remake' ? 'var(--on-primary)' : 'var(--text)' }} onClick={() => { setTab('remake'); setError(''); setResult(''); }}>
              <Clapperboard size={14} />{x('remake')}
            </button>
            <button type="button" style={{ ...secondaryStyle, display: 'flex', alignItems: 'center', gap: 6, background: tab === 'avatar' ? 'var(--primary)' : 'var(--bg-field)', color: tab === 'avatar' ? 'var(--on-primary)' : 'var(--text)' }} onClick={() => { setTab('avatar'); setError(''); setResult(''); }}>
              <Sparkles size={14} />{x('avatar')}
            </button>
          </div>
          <button type="button" aria-label={x('close')} style={{ ...secondaryStyle, padding: '4px 8px' }} onClick={onClose}><X size={15} /></button>
        </div>

        <div style={{ padding: '14px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={labelStyle}>{x('project')}
            <select value={selected} onChange={(e) => { setSelected(e.target.value); setDoc(null); setResult(''); setError(''); }} style={inputStyle}>
              {projects.length ? projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>) : <option value="">{x('noProject')}</option>}
            </select>
          </label>
          {!selected ? <p style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{x('noProject')}</p> : null}

          {tab === 'remake' && selected ? <>
            <label style={labelStyle}>{x('refPath')}
              <input value={refPath} onChange={(e) => setRefPath(e.target.value)} placeholder="assets/reference.mp4" style={inputStyle} />
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{x('assets')} ({assets.length})</span>
              <div style={{ maxHeight: 116, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 7, padding: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
                {videos.length ? videos.map((path) => (
                  <label key={path} style={{ display: 'flex', gap: 7, alignItems: 'center', fontSize: 12, color: 'var(--text)' }}>
                    <input type="checkbox" checked={assets.includes(path)} onChange={() => toggleAsset(path)} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path}</span>
                  </label>
                )) : <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>{x('noAssets')}</span>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" disabled={busy || !refPath.trim()} style={secondaryStyle} onClick={() => void analyze()}>{busy ? <Loader2 size={13} /> : null}{x('analyze')}</button>
              <button type="button" disabled={busy || !assets.length || !doc?.ok} style={buttonStyle} onClick={() => void makeTimeline()}>{x('timeline')}</button>
            </div>
            <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-muted)', margin: 0 }}>{x('noteRemake')}</p>
            {doc?.shots?.length ? <div style={{ maxHeight: 140, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 7, padding: 6, fontSize: 12 }}>
              {doc.shots.map((s, i) => <div key={i} style={{ padding: '3px 2px', color: 'var(--text-muted)' }}>
                {x('shotLine').replace('{n}', String(i + 1)).replace('{start}', String(s.start)).replace('{end}', String(s.end)).replace('{type}', s.shotType).replace('{motion}', s.motion).replace('{pace}', String(s.pace))}
                {s.palette?.length ? <span style={{ marginLeft: 6 }}>{s.palette.join(' ')}</span> : null}
                {s.composition ? <span style={{ marginLeft: 6 }}>{s.composition.dominant}</span> : null}
                {s.subtitleLayout ? <span style={{ marginLeft: 6 }}>{x(s.subtitleLayout.safe ? 'subtitleSafe' : 'subtitleAvoid')}</span> : null}
                {s.grade ? <span style={{ marginLeft: 6, fontFamily: 'monospace' }}>{s.grade.eq}</span> : null}
              </div>)}
            </div> : null}
          </> : null}

          {tab === 'avatar' && selected ? <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={labelStyle}>{x('identity')}<input value={identity} onChange={(e) => setIdentity(e.target.value)} style={inputStyle} /></label>
              <label style={labelStyle}>{x('picture')}
                <select value={picture} onChange={(e) => setPicture(e.target.value)} style={inputStyle}>
                  {pictures.length ? pictures.map((p) => <option key={p} value={p}>{p}</option>) : <option value="">{x('noAssets')}</option>}
                </select>
              </label>
              <label style={labelStyle}>{x('voice')}<input value={voice} onChange={(e) => setVoice(e.target.value)} placeholder="lily:… / presenter:…" style={inputStyle} /></label>
              <label style={labelStyle}>{x('language')}<input value={language} onChange={(e) => setLanguage(e.target.value)} style={inputStyle} /></label>
              <label style={labelStyle}>{x('scope')}<input value={scope} onChange={(e) => setScope(e.target.value)} style={inputStyle} /></label>
              <label style={labelStyle}>{x('languages')}<input value={languages} onChange={(e) => setLanguages(e.target.value)} placeholder="zh-CN,en-US" style={inputStyle} /></label>
            </div>
            <label style={labelStyle}>{x('script')}<textarea value={script} onChange={(e) => setScript(e.target.value)} rows={3} style={{ ...inputStyle, resize: 'vertical' }} /></label>
            <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-muted)', margin: 0 }}>{x('licenseNote')}</p>
            <button type="button" disabled={busy || !identity.trim() || !picture || !voice.trim()} style={buttonStyle} onClick={() => void saveDraft()}>{busy ? <Loader2 size={13} /> : null}{x('saveDraft')}</button>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 8 }}>
                <label style={labelStyle}>{x('audioSeconds')}<input value={audioSeconds} onChange={(e) => setAudioSeconds(e.target.value)} style={inputStyle} /></label>
                <label style={labelStyle}>{x('wordsJson')}<input value={wordsJson} onChange={(e) => setWordsJson(e.target.value)} placeholder='[{"text":"你好","start":0,"end":0.4}]' style={inputStyle} /></label>
              </div>
              <button type="button" disabled={busy || !audioSeconds || !wordsJson.trim()} style={secondaryStyle} onClick={() => void align()}>{x('align')}</button>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 90px', gap: 8 }}>
                <label style={labelStyle}>{x('cutPath')}<input value={cutPath} onChange={(e) => setCutPath(e.target.value)} placeholder="assets/avatar.mp4" style={inputStyle} /></label>
                <label style={labelStyle}>{x('audioSource')}<input value={audioSource} onChange={(e) => setAudioSource(e.target.value)} style={inputStyle} /></label>
                <label style={labelStyle}>{x('duration') || 's'}<input value={duration} onChange={(e) => setDuration(e.target.value)} style={inputStyle} /></label>
              </div>
              <button type="button" disabled={busy || !cutPath.trim() || !audioSource.trim()} style={secondaryStyle} onClick={() => void toCut()}>{x('toCut')}</button>
            </div>
          </> : null}

          {error ? <div role="alert" style={{ padding: 9, borderRadius: 7, border: '1px solid var(--err, #e5484d)', color: 'var(--err, #e5484d)', fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{error}</div> : null}
          {result ? <pre style={{ margin: 0, padding: 9, borderRadius: 7, background: 'var(--bg-field)', color: 'var(--text)', fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>{result}</pre> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
