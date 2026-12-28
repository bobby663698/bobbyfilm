/**
 * The chat where no project is open (the window's home, the Library shown over it): the big composer first, then the
 * projects worked in lately as cover cards (when, how many clips, how long, how many passed). A conversation is begun
 * here as anywhere and needs no project first: its first message makes one (a folder in the projects library, named
 * from what was said: projectNameFrom), which Editor has as a project from then on; the project opens in its tab with
 * a new conversation, whose chat sends the message (App.tsx `firstMessage`), and the agent works in that folder as in
 * any. Files dropped here start a project of their own, named from the first file, with the files imported into its
 * assets, and open it — new vs continue: the button starts something new, a card continues that project.
 */
import React from 'react';
import { ArrowRight, Clapperboard, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { HOME_CHAT } from 'bobbyfilm/editor-ui/lib/host.ts';
import { app } from '../app-bridge';
import { projectNameFrom } from '../lib/home-chat';
import { approvedOf, formatDuration, homeSummary, posterFor, projectNameFromFile, type HomeProject } from '../lib/home-projects';
import { PromptEditor, type PromptEditorHandle } from './prompt-editor';

/** A project made in the projects library for a conversation (Editor's createProject: a taken name gets a number). */
async function newProjectFor(name: string): Promise<{ id: string }> {
  const res = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const body = await res.json().catch(() => ({})) as { project?: { id: string }; error?: string };
  if (!res.ok || !body.project) throw new Error(body.error ?? `Editor answered ${res.status}`);
  return body.project;
}

function gradientFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 58% 34%), hsl(${(hue + 48 + (hash % 42)) % 360} 62% 20%))`;
}

export function HomeChat({ banners }: { banners: React.ReactNode }) {
  const t = useT();
  const editor = React.useRef<PromptEditorHandle>(null);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [projects, setProjects] = React.useState<HomeProject[] | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    void fetch('/api/projects')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { projects?: HomeProject[] }) => { if (live) setProjects((body.projects ?? []).filter((p) => !p.missing)); })
      .catch(() => { if (live) setProjects([]); });
    return () => { live = false; };
  }, []);

  const start = async () => {
    const said = text.trim();
    if (!said || busy || !app.openConversation) return;
    setBusy(true);
    setError(null);
    try {
      const project = await newProjectFor(projectNameFrom(said, t('home.untitled')));
      await app.openConversation(project.id, null, said);
      editor.current?.clear();
      setText('');
    } catch (e) {
      setError(t('home.failed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  /** A recent project's card: open that project (no new one is made; the tab shows its chat). */
  const resume = async (project: HomeProject) => {
    if (busy || importing || !app.openConversation) return;
    setError(null);
    try {
      await app.openConversation(project.id, null);
    } catch (e) {
      setError(t('home.resumeFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    }
  };

  /** Files dropped on the home: a project of its own, named from the first file, the files imported into its assets. */
  const dropFiles = async (files: File[]) => {
    if (!files.length || busy || importing) return;
    setImporting(true);
    setError(null);
    try {
      const project = await newProjectFor(projectNameFromFile(files[0]!.name, t('home.untitled')));
      for (const file of files) {
        const safe = file.name.replace(/[\\/]/g, '_');
        const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/files?path=${encodeURIComponent(`assets/${safe}`)}`, { method: 'PUT', body: file });
        if (!res.ok) throw new Error(`${file.name}: ${res.status}`);
      }
      await app.openConversation?.(project.id, null);
    } catch (e) {
      setError(t('home.dropFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    } finally {
      setImporting(false);
    }
  };

  /* a new chat asked for where no project is open (the sidebar's, the search's): the words go here */
  React.useEffect(() => {
    const take = () => requestAnimationFrame(() => editor.current?.focus());
    window.addEventListener(HOME_CHAT, take);
    return () => window.removeEventListener(HOME_CHAT, take);
  }, []);

  const canStart = Boolean(text.trim()) && !busy && !importing && Boolean(app.openConversation);
  const summary = projects ? homeSummary(projects) : null;
  const dateOf = (project: HomeProject) => new Date(project.openedAt).toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return (
    <aside data-home-chat="" data-dragging={dragging || undefined}
      onDragOver={(event) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(event) => { if (!event.dataTransfer.files?.length) return; event.preventDefault(); setDragging(false); void dropFiles([...event.dataTransfer.files]); }}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-panel)]">
      <div className="mx-auto flex w-full shrink-0 flex-col gap-3 px-6 pt-10 text-center" style={{ maxWidth: 860 }}>
        <h2 className="text-[22px] font-semibold text-[var(--text)]">{t('home.title')}</h2>
        <p className="mx-auto max-w-[520px] text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('home.note')}</p>
      </div>
      <div className="mx-auto flex w-full shrink-0 flex-col gap-2 px-6 pb-6 pt-3" style={{ maxWidth: 860 }}>
        {banners}
        {error ? <p role="alert" className="px-1 text-[12px] leading-snug text-[var(--danger,#e5484d)]">{error}</p> : null}
        <div data-prompt-shell="" className={`rounded-[16px] border bg-[var(--chat-composer-bg)] transition-colors duration-150 ${dragging ? 'border-[var(--accent)]' : 'border-[var(--border)] focus-within:border-[var(--border-strong)]'}`}>
          <div className="flex items-end gap-2 px-3.5 pb-3 pt-3">
            <div className="min-w-0 flex-1">
              <PromptEditor
                ref={editor}
                defaultValue=""
                references={[]}
                onChange={(state) => setText(state.text)}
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
            <span className="pl-1 text-[11.5px] text-[var(--text-faint)]">{importing ? t('home.importing') : t('home.dropHint')}</span>
            <button type="button" data-home-send="" onClick={() => void start()} disabled={!canStart} aria-label={t('home.newProject')}
              className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-[9px] bg-[var(--accent)] px-3 text-[12.5px] font-medium text-[var(--accent-text,var(--bg-panel))] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
              {busy || importing ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={14} aria-hidden />}
              {t('home.newProject')}
              <span className="sr-only">{t('home.send')}</span>
            </button>
          </div>
        </div>
      </div>

      <section data-home-recent="" className="mx-auto w-full shrink-0 px-6 pb-10" style={{ maxWidth: 860 }}>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h3 className="text-[13px] font-medium text-[var(--text)]">{t('home.recent')}</h3>
          {summary ? <span className="text-[11.5px] text-[var(--text-faint)]">{t('home.recentCount').replace('{n}', String(summary.count)).replace('{m}', String(summary.clips))}</span> : null}
        </div>
        {projects === null ? (
          <div className="flex h-[120px] items-center justify-center text-[var(--text-faint)]"><Loader2 size={16} className="animate-spin" /></div>
        ) : !projects.length ? (
          <p className="rounded-[12px] border border-dashed border-[var(--border)] px-4 py-6 text-center text-[12px] text-[var(--text-muted)]">{t('home.noProjects')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {projects.slice(0, 8).map((project) => {
              const poster = posterFor(project);
              const total = typeof project.clips === 'number' && project.clips > 0 ? project.clips : 0;
              const passed = approvedOf(project);
              return (
                <button key={project.id} type="button" data-home-project={project.id} onClick={() => void resume(project)}
                  aria-label={`${t('home.resume')} ${project.name}`}
                  className="group flex min-w-0 flex-col gap-1.5 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                  <div className="relative aspect-video overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-field)]">
                    {poster ? <img src={poster} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]" />
                      : <span aria-hidden className="absolute inset-0 opacity-80" style={{ background: gradientFor(project.id) }} />}
                    {total > 0 ? (
                      <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white">
                        <Clapperboard size={11} aria-hidden />{t('home.clips').replace('{n}', String(total))}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-[13px] font-medium text-[var(--text)]">{project.name}</span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                    <span>{dateOf(project)}</span>
                    {project.duration ? <><span aria-hidden>·</span><span>{formatDuration(project.duration)}</span></> : null}
                  </span>
                  {total > 0 ? (
                    <span className="flex flex-col gap-1">
                      <span className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-field)]">
                        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${(passed / total) * 100}%` }} />
                      </span>
                      <span className="text-[11px] text-[var(--text-faint)]">{t('home.passed').replace('{n}', String(passed)).replace('{total}', String(total))}</span>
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
