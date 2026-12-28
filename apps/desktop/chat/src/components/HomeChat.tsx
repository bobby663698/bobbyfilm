/**
 * The chat where no project is open (the window's home, the Library shown over it): the big composer first, then the
 * projects worked in lately as cover cards (when, how many films, how long, and how many passed when review data is
 * kept). A conversation is begun here as anywhere and needs no project first: its first message makes one (a folder in
 * the projects library, named from what was said: projectNameFrom), which Editor has as a project from then on; the
 * project opens in its tab with a new conversation, whose chat sends the message (App.tsx `firstMessage`), and the
 * agent works in that folder as in any.
 *
 * Where a line goes is decided before it is sent (home-target.ts): a project whose name the line holds is its target
 * (film and moment shown; no new project is made), two projects of that name are offered as candidates, anything else
 * starts a new project. Words written before picking a project card or dropping files are kept as that project's
 * draft (App.tsx `pendingDraft`), editable and sent only when the person sends them. Files dropped start a project of
 * their own, named from the first file, imported into its assets in order; what failed or cannot be read is kept on
 * screen with its reason, the project and the files already imported stay, and dropping the same files again only
 * retries what is not there yet.
 */
import React from 'react';
import { ArrowRight, Check, CircleAlert, Clapperboard, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { HOME_CHAT } from 'bobbyfilm/editor-ui/lib/host.ts';
import { app } from '../app-bridge';
import { projectNameFrom } from '../lib/home-chat';
import { filmCountOf, formatDuration, homeSummary, posterFor, projectNameFromFile, reviewOf, type HomeProject } from '../lib/home-projects';
import { requestRefs, resolveTarget } from '../lib/home-target';
import { PromptEditor, type PromptEditorHandle } from './prompt-editor';

/** A project made in the projects library for a conversation (Editor's createProject: a taken name gets a number). */
async function newProjectFor(name: string): Promise<{ id: string; name?: string }> {
  const res = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const body = await res.json().catch(() => ({})) as { project?: { id: string; name?: string }; error?: string };
  if (!res.ok || !body.project) throw new Error(body.error ?? `Editor answered ${res.status}`);
  return body.project;
}

function gradientFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 58% 34%), hsl(${(hue + 48 + (hash % 42)) % 360} 62% 20%))`;
}

type DropStatus = 'waiting' | 'uploading' | 'done' | 'failed' | 'unreadable';

interface DropItem {
  key: string;
  file: File;
  name: string;
  path: string;
  status: DropStatus;
  error?: string;
}

interface DropSession {
  projectId: string;
  projectName: string;
  items: DropItem[];
}

export function HomeChat({ banners }: { banners: React.ReactNode }) {
  const t = useT();
  const editor = React.useRef<PromptEditorHandle>(null);
  const replaceInput = React.useRef<HTMLInputElement>(null);
  const inFlight = React.useRef(false);
  const sessionRef = React.useRef<DropSession | null>(null);
  const itemKeys = React.useRef(0);
  const [homeLinks, setHomeLinks] = React.useState<Array<{ id: string; title: Record<string, string>; home: { label?: Record<string, string>; url?: string; plugin?: string } }>>([]);
  React.useEffect(() => { void app.pluginsHome?.().then((list) => setHomeLinks(list ?? [])).catch(() => {}); }, []);
  const [text, setText] = React.useState('');
  const textRef = React.useRef(text);
  textRef.current = text;
  const [override, setOverride] = React.useState<'new' | string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [projects, setProjects] = React.useState<HomeProject[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reload, setReload] = React.useState(0);
  const [importing, setImporting] = React.useState(false);
  const [session, setSession] = React.useState<DropSession | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [replaceKey, setReplaceKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    setLoadError(null);
    setProjects(null);
    void fetch('/api/projects')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body: { projects?: HomeProject[] }) => { if (live) setProjects((body.projects ?? []).filter((p) => !p.missing)); })
      .catch((e) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [reload]);

  const syncSession = (next: DropSession | null) => {
    sessionRef.current = next;
    setSession(next ? { ...next, items: next.items.map((item) => ({ ...item })) } : null);
  };

  const uploadItems = async (run: DropSession, items: DropItem[]) => {
    for (const item of items) {
      item.status = 'uploading';
      item.error = undefined;
      syncSession(run);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(run.projectId)}/files?path=${encodeURIComponent(item.path)}`, { method: 'PUT', body: item.file });
        if (!res.ok) { item.status = 'failed'; item.error = `HTTP ${res.status}`; continue; }
        const body = await res.json().catch(() => ({})) as { path?: string; unreadable?: string };
        if (body.unreadable) { item.status = 'unreadable'; item.error = body.unreadable; if (body.path) item.path = body.path; }
        else item.status = 'done';
      } catch (e) {
        item.status = 'failed';
        item.error = e instanceof Error ? e.message : String(e);
      }
    }
    syncSession(run);
  };

  /** Open the project with what was imported: the words written here as its editable draft (sent only when the person
      sends them), bound to the files that actually landed; nothing written, no draft is made up. */
  const openSession = async (run: DropSession): Promise<boolean> => {
    const names = run.items.filter((item) => item.status === 'done').map((item) => item.name);
    if (!names.length) { syncSession(run); return false; }
    const said = textRef.current.trim();
    const draft = said ? `${said}\n\n${t('home.materials').replace('{names}', names.join(t('home.listSep')))}` : undefined;
    await app.openConversation?.(run.projectId, null, undefined, draft);
    sessionRef.current = null;
    setSession(null);
    editor.current?.clear();
    setText('');
    setOverride(null);
    return true;
  };

  const start = async () => {
    const said = text.trim();
    if (!said || inFlight.current || sessionRef.current || !app.openConversation) return;
    const target = resolveTarget(said, projects ?? [], override);
    if (target.kind === 'ambiguous') return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (target.kind === 'project') {
        /* the line names a project already in the library: it goes there, no new project is made */
        await app.openConversation(target.project.id, null, said);
      } else {
        const project = await newProjectFor(projectNameFrom(said, t('home.untitled')));
        await app.openConversation(project.id, null, said);
      }
      editor.current?.clear();
      setText('');
      setOverride(null);
    } catch (e) {
      setError(t('home.failed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  /** A recent project's card: open that project (no new one is made; the tab shows its chat). Words written here are
      kept as its editable draft, not sent. */
  const resume = async (project: HomeProject) => {
    if (inFlight.current || sessionRef.current || !app.openConversation) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const said = text.trim();
      await app.openConversation(project.id, null, undefined, said || undefined);
      editor.current?.clear();
      setText('');
      setOverride(null);
    } catch (e) {
      setError(t('home.resumeFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  /** Files dropped on the home: a project of its own, named from the first file, the files imported into its assets
      in order. A project already started for files waiting here is kept, files already imported are not uploaded
      again, only what failed is retried; a file the server read but found unreadable is shown with its reason. */
  const dropFiles = async (files: File[]) => {
    if (!files.length || inFlight.current) return;
    if (sessionRef.current?.items.some((item) => item.status === 'uploading' || item.status === 'waiting')) return;
    inFlight.current = true;
    setImporting(true);
    setError(null);
    try {
      let run = sessionRef.current;
      if (!run) {
        const project = await newProjectFor(projectNameFromFile(files[0]!.name, t('home.untitled')));
        run = { projectId: project.id, projectName: project.name ?? projectNameFromFile(files[0]!.name, t('home.untitled')), items: [] };
      }
      const toUpload: DropItem[] = [];
      for (const file of files) {
        const safe = file.name.replace(/[\\/]/g, '_');
        let item = run.items.find((one) => one.name === file.name);
        if (item) {
          if (item.status === 'done') continue;
          item.file = file;
          item.path = `assets/${safe}`;
          item.status = 'waiting';
          item.error = undefined;
        } else {
          itemKeys.current += 1;
          item = { key: `f${itemKeys.current}`, file, name: file.name, path: `assets/${safe}`, status: 'waiting' };
          run.items.push(item);
        }
        toUpload.push(item);
      }
      syncSession(run);
      if (toUpload.length) await uploadItems(run, toUpload);
      if (run.items.some((item) => item.status === 'failed' || item.status === 'unreadable')) { syncSession(run); return; }
      await openSession(run);
    } catch (e) {
      setError(t('home.dropFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setImporting(false);
    }
  };

  /** Retry the files that failed (the project and the files already imported stay). */
  const retryFailed = async () => {
    const run = sessionRef.current;
    if (!run || inFlight.current) return;
    const failed = run.items.filter((item) => item.status === 'failed');
    if (!failed.length) return;
    inFlight.current = true;
    setImporting(true);
    setError(null);
    try {
      for (const item of failed) { item.status = 'waiting'; item.error = undefined; }
      syncSession(run);
      await uploadItems(run, failed);
      if (!run.items.some((item) => item.status === 'failed' || item.status === 'unreadable')) await openSession(run);
      else syncSession(run);
    } catch (e) {
      setError(t('home.dropFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setImporting(false);
    }
  };

  /** Replace a file the server could not read with another one, imported in its place. */
  const replaceItem = async (key: string, file: File) => {
    const run = sessionRef.current;
    const item = run?.items.find((one) => one.key === key);
    if (!run || !item || inFlight.current) return;
    inFlight.current = true;
    setImporting(true);
    setError(null);
    try {
      const safe = file.name.replace(/[\\/]/g, '_');
      item.file = file;
      item.name = file.name;
      item.path = `assets/${safe}`;
      item.status = 'waiting';
      item.error = undefined;
      syncSession(run);
      await uploadItems(run, [item]);
      if (!run.items.some((one) => one.status === 'failed' || one.status === 'unreadable')) await openSession(run);
      else syncSession(run);
    } catch (e) {
      setError(t('home.dropFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setImporting(false);
    }
  };

  /** Leave what failed behind and open the project with the files that did land. */
  const skipAndOpen = async () => {
    const run = sessionRef.current;
    if (!run || inFlight.current) return;
    if (!run.items.some((item) => item.status === 'done')) return;
    inFlight.current = true;
    setImporting(true);
    setError(null);
    try {
      await openSession(run);
    } catch (e) {
      setError(t('home.dropFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      inFlight.current = false;
      setImporting(false);
    }
  };

  const cancelImport = () => {
    if (inFlight.current) return;
    sessionRef.current = null;
    setSession(null);
    setError(null);
  };

  /* a new chat asked for where no project is open (the sidebar's, the search's): the words go here */
  React.useEffect(() => {
    const take = () => requestAnimationFrame(() => editor.current?.focus());
    window.addEventListener(HOME_CHAT, take);
    return () => window.removeEventListener(HOME_CHAT, take);
  }, []);

  const target = React.useMemo(() => resolveTarget(text, projects ?? [], override), [text, projects, override]);
  const refs = requestRefs(text);
  const canStart = Boolean(text.trim()) && !busy && !importing && !session && Boolean(app.openConversation) && target.kind !== 'ambiguous';
  const canResume = !busy && !importing && !session;
  const summary = projects ? homeSummary(projects) : null;
  const dateOf = (project: HomeProject) => new Date(project.openedAt).toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
  const failedCount = session ? session.items.filter((item) => item.status === 'failed').length : 0;
  const doneCount = session ? session.items.filter((item) => item.status === 'done').length : 0;
  const sendLabel = target.kind === 'project' ? t('home.sendToProject') : t('home.newProject');
  const hint = importing ? t('home.importing') : dragging ? t('home.dropHint') : '';

  return (
    <aside data-home-chat="" data-dragging={dragging || undefined}
      onDragOver={(event) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(event) => { if (!event.dataTransfer.files?.length) return; event.preventDefault(); setDragging(false); void dropFiles([...event.dataTransfer.files]); }}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-panel)]">
      <div className="mx-auto flex w-full shrink-0 flex-col gap-3 px-6 pt-10 text-center" style={{ maxWidth: 860 }}>
        <h2 className="text-[22px] font-semibold text-[var(--text)]">{t('home.title')}</h2>
        {homeLinks.length ? (
          <div data-home-plugin-entries="" className="flex flex-wrap justify-center gap-2">
            {homeLinks.map((entry) => (
              <button key={entry.id} type="button" onClick={() => { if (entry.home.url) window.open(entry.home.url, '_blank', 'noopener,noreferrer'); }}
                className="rounded-full border border-[var(--border)] px-3 py-1 text-[11.5px] text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text)]">
                {entry.home.label?.[document.documentElement.lang] ?? Object.values(entry.home.label ?? {})[0] ?? entry.title.en ?? entry.id}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mx-auto flex w-full shrink-0 flex-col gap-2 px-6 pb-6 pt-3" style={{ maxWidth: 860 }}>
        {banners}
        {error ? <p role="alert" className="px-1 text-[12px] leading-snug text-[var(--danger,#e5484d)]">{error}</p> : null}
        {text.trim() && target.kind === 'project' ? (
          <div data-home-target="project" className="flex flex-wrap items-center gap-1.5 px-1 text-[11.5px] text-[var(--text-muted)]">
            <span>{t('home.targetProject').replace('{project}', target.project.name)}</span>
            {refs.film ? <><span aria-hidden>·</span><span>{t('home.filmLabel').replace('{n}', refs.film)}</span></> : null}
            {refs.time ? <><span aria-hidden>·</span><span className="tabular-nums">{refs.time}</span></> : null}
            <button type="button" onClick={() => setOverride('new')} className="ml-1 underline decoration-dotted underline-offset-2 transition hover:text-[var(--text)]">{t('home.asNew')}</button>
          </div>
        ) : text.trim() && target.kind === 'ambiguous' ? (
          <div data-home-ambiguous="" role="group" aria-label={t('home.ambiguous')} className="rounded-[10px] border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
            <p>{t('home.ambiguous')}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {target.candidates.map((project) => (
                <button key={project.id} type="button" data-home-candidate={project.id} onClick={() => setOverride(project.id)}
                  className="rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[12px] text-[var(--text)] transition hover:border-[var(--border-strong)]">{project.name}</button>
              ))}
            </div>
          </div>
        ) : text.trim() ? (
          <div data-home-target="new" className="px-1 text-[11.5px] text-[var(--text-faint)]">{t('home.targetNew')}</div>
        ) : null}
        <div data-prompt-shell="" className={`rounded-[16px] border bg-[var(--chat-composer-bg)] transition-colors duration-150 ${dragging ? 'border-[var(--accent)]' : 'border-[var(--border)] focus-within:border-[var(--border-strong)]'}`}>
          <div className="flex items-end gap-2 px-3.5 pb-3 pt-3">
            <div className="min-w-0 flex-1">
              <PromptEditor
                ref={editor}
                defaultValue=""
                references={[]}
                onChange={(state) => { setText(state.text); setOverride(null); }}
                onSubmit={() => void start()}
                removeLabel={t('library.removeReference')}
                placeholder={t('home.placeholder')}
                minHeight={52}
                maxHeight={158}
                contentClassName="text-[14px] leading-[22px] text-[var(--text)]"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 pb-3">
            <span className="pl-1 text-[11.5px] text-[var(--text-faint)]">{hint}</span>
            <button type="button" data-home-send="" onClick={() => void start()} disabled={!canStart} aria-label={sendLabel}
              className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-[9px] bg-[var(--accent)] px-3 text-[12.5px] font-medium text-[var(--accent-text,var(--bg-panel))] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
              {busy || importing ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={14} aria-hidden />}
              {sendLabel}
              <span className="sr-only">{t('home.send')}</span>
            </button>
          </div>
        </div>
        {session ? (
          <div data-home-import="" className="rounded-[12px] border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2.5">
            <p className="text-[12.5px] font-medium text-[var(--text)]">{t('home.importTitle').replace('{project}', session.projectName)}</p>
            <ul className="mt-2 flex flex-col gap-1.5">
              {session.items.map((item) => (
                <li key={item.key} className="flex items-center gap-2 text-[12px] text-[var(--text)]">
                  {item.status === 'done' ? <Check size={13} className="shrink-0 text-[var(--ok,#30a46c)]" aria-hidden />
                    : item.status === 'uploading' || item.status === 'waiting' ? <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden />
                      : <CircleAlert size={13} className="shrink-0 text-[var(--danger,#e5484d)]" aria-hidden />}
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <span className="shrink-0 text-[11.5px] text-[var(--text-muted)]">
                    {item.status === 'done' ? t('home.importDone')
                      : item.status === 'failed' ? t('home.importFailed').replace('{error}', item.error ?? '')
                        : item.status === 'unreadable' ? t('home.importUnreadable').replace('{error}', item.error ?? '') : null}
                  </span>
                  {item.status === 'unreadable' ? (
                    <button type="button" onClick={() => { setReplaceKey(item.key); replaceInput.current?.click(); }}
                      className="shrink-0 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11.5px] transition hover:border-[var(--border-strong)]">{t('home.importReplace')}</button>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
              {failedCount ? (
                <button type="button" onClick={() => void retryFailed()}
                  className="rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] transition hover:border-[var(--border-strong)]">{t('home.importRetry')}</button>
              ) : null}
              {doneCount ? (
                <button type="button" onClick={() => void skipAndOpen()}
                  className="rounded-md bg-[var(--accent)] px-2 py-1 text-[11.5px] font-medium text-[var(--accent-text,var(--bg-panel))] transition hover:opacity-90">{t('home.importSkip')}</button>
              ) : null}
              <button type="button" onClick={cancelImport}
                className="rounded-md px-2 py-1 text-[11.5px] text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('home.importCancel')}</button>
            </div>
            <input ref={replaceInput} type="file" className="hidden" onChange={(event) => {
              const picked = event.target.files?.[0];
              const key = replaceKey;
              event.target.value = '';
              setReplaceKey(null);
              if (picked && key) void replaceItem(key, picked);
            }} />
          </div>
        ) : null}
      </div>

      <section data-home-recent="" className="mx-auto w-full shrink-0 px-6 pb-10" style={{ maxWidth: 860 }}>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h3 className="text-[13px] font-medium text-[var(--text)]">{t('home.recent')}</h3>
          {summary ? <span className="text-[11.5px] text-[var(--text-faint)]">{t('home.recentCount').replace('{n}', String(summary.count)).replace('{m}', String(summary.films))}</span> : null}
        </div>
        {loadError ? (
          <div data-home-load-error="" className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] px-4 py-4 text-[12px] text-[var(--text-muted)]">
            <span>{t('home.loadFailed').replace('{error}', loadError)}</span>
            <button type="button" onClick={() => setReload((n) => n + 1)}
              className="shrink-0 rounded-md border border-[var(--border)] px-2 py-1 text-[11.5px] text-[var(--text)] transition hover:border-[var(--border-strong)]">{t('home.retry')}</button>
          </div>
        ) : projects === null ? (
          <div className="flex h-[120px] items-center justify-center text-[var(--text-faint)]"><Loader2 size={16} className="animate-spin" /></div>
        ) : !projects.length ? (
          <p className="rounded-[12px] border border-dashed border-[var(--border)] px-4 py-6 text-center text-[12px] text-[var(--text-muted)]">{t('home.noProjects')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {projects.slice(0, 8).map((project) => {
              const poster = posterFor(project);
              const films = filmCountOf(project);
              const review = reviewOf(project);
              return (
                <button key={project.id} type="button" data-home-project={project.id} onClick={() => void resume(project)} disabled={!canResume}
                  aria-label={`${t('home.resume')} ${project.name}`}
                  className="group flex min-w-0 flex-col gap-1.5 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50">
                  <div className="relative aspect-video overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-field)]">
                    {poster ? <img src={poster} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]" />
                      : <span aria-hidden className="absolute inset-0 opacity-80" style={{ background: gradientFor(project.id) }} />}
                    {films > 0 ? (
                      <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white">
                        <Clapperboard size={11} aria-hidden />{t('home.films').replace('{n}', String(films))}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-[13px] font-medium text-[var(--text)]">{project.name}</span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                    <span>{dateOf(project)}</span>
                    {project.duration ? <><span aria-hidden>·</span><span>{formatDuration(project.duration)}</span></> : null}
                  </span>
                  {review ? (
                    <span className="flex flex-col gap-1">
                      <span className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-field)]">
                        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${(review.passed / review.total) * 100}%` }} />
                      </span>
                      <span className="text-[11px] text-[var(--text-faint)]">{t('home.passed').replace('{n}', String(review.passed)).replace('{total}', String(review.total))}</span>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
}
