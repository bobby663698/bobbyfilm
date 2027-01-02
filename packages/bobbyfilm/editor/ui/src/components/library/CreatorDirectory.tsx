import * as React from 'react';
import { Bell, Bookmark, Check, ChevronDown, Clapperboard, Heart, Layers, Plus, Search, Workflow as Flow, X } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { commandTo } from '@/editor/hub';
import { readPlugins, usePlugins } from '@/lib/plugins';
import { targetFor } from '@/lib/workbench-target';
import { closePlugins, openExample, showPluginsLine } from '@/lib/plugins-window';
import { useFilms } from '@/lib/film-pages';
import { byIds, filmsLeft, moreFilms } from '@/lib/community-feed';
import {
  attachmentUrl,
  catalog,
  creatorRequest,
  currentDraft,
  prepareDraft,
  selectEntries,
  sendMedia,
  updatedPosts,
  type UpdateOffer,
  readSeenUpdates,
  seeUpdates,
  offerId,
  confirmedWorkflow,
  type Directory,
  type View,
  type Entry,
  type Kind,
  type Filter,
  type Workflow,
  type Bookmarks,
} from '@/lib/creator-directory';
import { CardPicture } from './CardPicture';
import styles from './CreatorDirectory.module.css';

type Panel = 'compose' | 'inbox' | 'profile' | 'updates' | 'detail' | 'save' | null;
export interface DirectoryProps {
  projectId: string | null;
  featured: ReadonlySet<string>;
  likes: Record<string, number>;
  updates: UpdateOffer[];
}
function Dialog({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-modal="true"
      aria-label={title}
      data-creator-dialog=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
function Graph({ flow }: { flow: Workflow }) {
  return (
    <ol className={styles.steps}>
      {flow.nodes.map((n) => {
        const from = flow.edges
          .filter((e) => e.to === n.id)
          .sort((a, b) => a.order - b.order)
          .map((e) => e.from);
        return (
          <li key={n.id}>
            <strong>
              {n.id} · {n.kind}
            </strong>{' '}
            {from.length ? '← ' + from.join(', ') : ''}
            <small>{[n.model, n.ratio, n.seconds != null ? n.seconds + 's' : ''].filter(Boolean).join(' · ')}</small>
            {n.text && <p>{n.text}</p>}
          </li>
        );
      })}
    </ol>
  );
}

const initial: Filter = { view: 'discover', source: 'all', kind: 'all', query: '', folder: '' };
type Props = DirectoryProps & { children: React.ReactNode };
export function CreatorDirectory(props: Props) {
  const [privateShelf, switchShelf] = React.useState(false);
  // Remount on an explicit change. Profiles, in-flight results and selected
  // attachments from one directory must never cross over into the other.
  return (
    <DirectoryView
      key={String(privateShelf)}
      {...props}
      privateShelf={privateShelf}
      switchShelf={() => switchShelf(!privateShelf)}
    />
  );
}
function DirectoryView({
  projectId,
  featured,
  likes,
  updates,
  children,
  privateShelf,
  switchShelf,
}: Props & { privateShelf: boolean; switchShelf: () => void }) {
  const lang = useLanguage();
  const l = (zh: string, en: string) => (lang.startsWith('zh') ? zh : en);
  const films = useFilms();
  const target = targetFor(usePlugins(), 'take-workflow');
  const [data, setData] = React.useState<Directory | null>(null);
  const [seen, setSeen] = React.useState(() => readSeenUpdates());
  const unseen = updates.filter(offer => !seen.has(offerId(offer)));
  const newPlugins = unseen.filter(offer => offer.plugin).length;
  const inspectUpdates = () => {
    setSeen(seeUpdates(updates));
    show('updates');
  };
  const [fresh, setFresh] = React.useState<string[]>([]);
  const [syncedAt, setSyncedAt] = React.useState<Date | null>(null);
  const previous = React.useRef<Directory | null>(null);
  const hub = privateShelf ? 'creator-hub?local=1' : 'creator-hub';
  const receiveDirectory = React.useCallback((next: Directory) => {
    const before = previous.current;
    previous.current = next;
    setFresh((unread) => updatedPosts(before, next, unread));
    setSyncedAt(new Date());
    setData(next);
    setOffline(false);
  }, []);
  const [saved, setSaved] = React.useState<Bookmarks>({});
  const [filter, setFilter] = React.useState(initial);
  const [limit, setLimit] = React.useState(12);
  const [draft, setDraft] = React.useState(currentDraft);
  const [panel, show] = React.useState<Panel>(() => (currentDraft() ? 'compose' : null));
  const [selected, select] = React.useState('');
  const [kind, setKind] = React.useState<Kind>(() => (currentDraft() ? 'workflow' : 'film'));
  const [error, fail] = React.useState('');
  const [offline, setOffline] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [attachment, setAttachment] = React.useState<File | null>(null);
  const [submitted, setSubmitted] = React.useState('');
  const receipt = data?.posts.find((post) => post.id === submitted && post.author === data.me?.id);
  const [startPending, setStartPending] = React.useState(0);
  const epoch = React.useRef(0);
  const activeProject = React.useRef(projectId);
  activeProject.current = projectId;
  const writing = React.useRef(false);
  const close = () => {
    if (writing.current) return;
    if (panel === 'compose') {
      prepareDraft(null);
      setAttachment(null);
    }
    show(null);
    fail('');
  };
  const change = (part: Partial<Filter>) => {
    if (part.view && part.view !== 'mine') setSubmitted('');
    setFilter((old) => ({ ...old, ...part }));
    setLimit(12);
  };
  const reload = React.useCallback(async () => {
    if (writing.current) return;
    const version = ++epoch.current;
    try {
      const d = await creatorRequest<Directory>(hub);
      if (version === epoch.current) receiveDirectory(d);
    } catch {
      if (version === epoch.current) setOffline(true);
    }
  }, [hub, receiveDirectory]);
  React.useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const receive = () => {
      const next = currentDraft();
      setDraft(next);
      if (next) {
        setKind('workflow');
        show('compose');
      }
    };
    void reload();
    let live = true;
    let changed = false;
    const bookmarksChanged = (event: Event) => {
      changed = true;
      setSaved((event as CustomEvent<Bookmarks>).detail);
    };
    window.addEventListener('bobbyfilm:local-bookmarks', bookmarksChanged);
    void creatorRequest<Bookmarks>('creator-bookmarks').then(
      (items) => {
        if (live && !changed) setSaved(items);
      },
      () => {
        if (live) fail('Could not read local bookmarks');
      }
    );
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('bobbyfilm:creator-draft', receive);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      ++epoch.current;
      window.clearInterval(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('bobbyfilm:creator-draft', receive);
      window.removeEventListener('bobbyfilm:local-bookmarks', bookmarksChanged);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload]);

  React.useEffect(() => {
    if (filter.view !== 'saved' || !films) return;
    const visible = new Set(films.map((film) => film.id));
    const missing = Object.keys(saved).flatMap((key) => {
      const match = /^(?:openfilm|bobbyfilm):film:([^.]+)\.(.+)$/.exec(key);
      return !match || visible.has(match[1] + '.' + match[2]) ? [] : ['example:' + match[1] + '/' + match[2]];
    });
    if (missing.length) void byIds('films', missing);
  }, [saved, filter.view, films]);

  const message = (err: unknown) => {
    const code = err instanceof Error ? err.message : '';
    if (code === '413')
      return l('文件上限为 100 MiB，或目录空间已满。', 'Maximum file size is 100 MiB, or the directory is full.');
    if (code === '415') return l('附件格式不支持，影片请选择 MP4 或 WebM。', 'Unsupported file type. Use MP4 or WebM for films.');
    return code === '409'
      ? l('名称已占用或仍在保存，请重试。', 'Name taken or store busy. Try again.')
      : ['401', '403'].includes(code)
      ? l('请检查创作者身份与权限。', 'Check your creator account and permissions.')
      : code === '400'
      ? l('检查链接、文字长度和节点连接后重试。', 'Check links, text length and workflow connections.')
      : l('请求未确认。请刷新检查后再试。', 'Request not confirmed. Refresh before trying again.');
  };
  const act = async (body: Record<string, unknown>, done?: (created?: string) => void, file?: File | null) => {
    if (writing.current) return;
    writing.current = true;
    ++epoch.current;
    setBusy(true);
    fail('');
    let created: string | undefined;
    try {
      if (body.op === 'bookmark') {
        const detail = await creatorRequest<Bookmarks>('creator-bookmarks', { key: body.key, folder: body.folder });
        window.dispatchEvent(new CustomEvent('bobbyfilm:local-bookmarks', { detail }));
      } else if (file) {
        created = (await sendMedia(body, file, !!data?.local)).id;
        try {
          receiveDirectory(await creatorRequest<Directory>(hub));
        } catch {
          setOffline(true);
        }
      } else {
        const next = await creatorRequest<Directory>(data?.local ? 'creator-hub?local=1' : hub, body);
        if (body.op === 'submit') created = next.posts[0]?.id;
        receiveDirectory(next);
      }
      done?.(created);
    } catch (e) {
      fail(message(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const kinds = {
    film: l('影视作品', 'Films'),
    workflow: l('工作流', 'Workflows'),
    template: l('模板', 'Templates'),
    skill: l('技能', 'Skills'),
    plugin: l('插件', 'Plugins'),
    asset: l('素材', 'Assets'),
  };
  const sources = {
    all: l('全部来源', 'All sources'),
    bobbyfilm: 'BobbyFilm',
    openfilm: 'OpenFilm',
    local: l('本地资源库', 'Local library'),
  };
  const views = {
    discover: l('推荐', 'Discover'),
    latest: l('最新', 'Latest'),
    daily: l('每日精选', 'Daily picks'),
    popular: l('热门', 'Popular'),
    following: l('关注', 'Following'),
    saved: l('本机收藏', 'Saved here'),
    mine: l('我的作品', 'My work'),
    review: l('审核', 'Review'),
  };
  const panels = {
    profile: l('创作者资料', 'Creator profile'),
    compose: data?.local ? l('保存到本地资源库', 'Save to local library') : l('投稿至 BobbyFilm', 'Submit to BobbyFilm'),
    updates: l('可用更新', 'Available updates'),
    inbox: l('通知', 'Notifications'),
    detail: l('作品详情', 'Details'),
    save: l('收藏分类', 'Save to folder'),
  };
  const notices: Record<string, string> = {
    new: l('发布了作品', 'Published'),
    follow: l('关注了你', 'Followed you'),
    comment: l('评论了', 'Commented on'),
    like: l('喜欢', 'Liked'),
    approve: l('审核通过', 'Approved'),
    reject: l('未通过审核', 'Declined'),
  };
  const state = { published: '', pending: l('待审核', 'Pending'), rejected: l('未通过', 'Declined') };
  const entries = catalog(films ?? [], data, featured, likes);
  const list = selectEntries(entries, data, saved, filter);
  const item = entries.find((e) => e.key === selected);
  const post = item?.post;
  const importNow = async () => {
    if (!projectId || !post || writing.current) return;
    writing.current = true;
    const request = ++epoch.current;
    setBusy(true);
    fail('');
    try {
      const latest = await creatorRequest<Directory>(data?.local ? 'creator-hub?local=1' : hub);
      if (epoch.current !== request) return;
      const workflow = confirmedWorkflow(post, latest);
      if (!target || targetFor(readPlugins(), 'take-workflow') !== target || !workflow || latest.local !== data?.local || activeProject.current !== projectId) {
        show(null);
        fail(l('作品或目标项目已变化，请重新确认后再导入。', 'The work or target project changed. Review it before importing.'));
        receiveDirectory(latest);
        return;
      }
      closePlugins();
      commandTo(target, { type: 'take-workflow', projectId, workflow });
    } catch {
      fail(l('无法确认当前复用权限，请重新连接后再试。', 'Could not confirm reuse. Reconnect and try again.'));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const me = data?.me;
  const unread = data?.notifications.filter((n) => !n.read).length ?? 0;
  const folders = [...new Set(Object.values(saved))];
  const date = (v?: string | null) => (v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleDateString(lang) : '');
  const open = (entry: Entry, next: Panel) => {
    select(entry.key);
    show(next);
    fail('');
  };
  const form = (submit: (values: FormData) => void) => (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit(new FormData(event.currentTarget));
  };
  const makeProfile = panel === 'profile' || (panel === 'compose' && !me);
  const details = item && post && (
    <>
      <p className={styles.muted}>
        {sources[item.source]} · {kinds[item.kind]} · {post.name} · {date(post.at || post.submitted)} {state[post.state]}
      </p>
      <h3>{post.title}</h3>
      {post.media &&
        (post.media.type.startsWith('video/') ? (
          <video
            className={styles.attachment}
            src={attachmentUrl(post.id, !!data?.local)}
            controls
            playsInline
            preload="metadata"
          />
        ) : (
          <img className={styles.attachment} src={attachmentUrl(post.id, !!data?.local)} alt={post.title} />
        ))}
      <p>{post.description}</p>
      {post.url && (
        <a href={post.url} target="_blank" rel="noreferrer noopener">
          {l('打开作者链接', 'Open author link')} ↗ {new URL(post.url).hostname}
        </a>
      )}
      {post.workflow && post.reuse && (
        <>
          <Graph flow={post.workflow} />
          {(post.state === 'published' || me?.id === post.author) &&
            (projectId && target ? (
              <button className={styles.primary} type="button" onClick={() => void importNow()}>
                {l('导入画布并复用', 'Use on canvas')}
              </button>
            ) : (
              <p className={styles.muted}>{l('打开项目并启用画布后可复用。', 'Open a project with Canvas enabled to reuse.')}</p>
            ))}
        </>
      )}
      <div className={styles.row}>
        {data?.moderator && post.state === 'pending' && post.author !== me?.id && (
          <>
            <button onClick={() => void act({ op: 'approve', id: post.id }, () => show(null))}>{l('通过审核', 'Approve')}</button>
            <button onClick={() => void act({ op: 'reject', id: post.id }, () => show(null))}>{l('退回', 'Decline')}</button>
          </>
        )}
        {post.state === 'published' && (
          <>
            <button onClick={() => show('save')}>
              <Bookmark size={14} />
              {panels.save}
            </button>
            {data?.moderator && me?.id !== post.author && (
              <button aria-pressed={!!post.featured} onClick={() => void act({ op: 'feature', id: post.id, on: !post.featured })}>
                {post.featured ? l('移出精选', 'Remove from picks') : l('加入每日精选', 'Add to daily picks')}
              </button>
            )}
            {me && !data?.local && (
              <>
                <button aria-pressed={post.liked} onClick={() => void act({ op: 'like', id: post.id, on: !post.liked })}>
                  <Heart size={14} />
                  {post.likes}
                </button>
                {me.id !== post.author && (
                  <button onClick={() => void act({ op: 'follow', id: post.author, on: !data?.following.includes(post.author) })}>
                    {data?.following.includes(post.author) ? l('取消关注', 'Unfollow') : l('关注作者', 'Follow')}
                  </button>
                )}
              </>
            )}
          </>
        )}
        {(me?.id === post.author || data?.moderator) && (
          <button
            onClick={() => {
              if (window.confirm(l('确认从目录移除这条作品和评论？', 'Remove this entry and comments?')))
                void act({ op: 'remove', id: post.id }, () => show(null));
            }}
          >
            {l('移除', 'Remove')}
          </button>
        )}
      </div>
      {post.comments.map((c) => (
        <p key={c.id}>
          <b>{c.name}</b>　{c.text}　<small>{date(c.at)}</small>
          {me && (me.id === c.author || me.id === post.author || data?.moderator) && (
            <button onClick={() => void act({ op: 'remove-comment', id: post.id, comment: c.id })}>
              {l('移除评论', 'Remove comment')}
            </button>
          )}
        </p>
      ))}
      {!data?.local &&
        post.state === 'published' &&
        (me ? (
          <form
            className={styles.row}
            key={startPending}
            onSubmit={form(
              (v) => void act({ op: 'comment', id: post.id, text: v.get('text') }, () => setStartPending((n) => n + 1))
            )}
          >
            <input name="text" required maxLength={500} placeholder={l('写下评论', 'Write a comment')} />
            <button>{l('评论', 'Comment')}</button>
          </form>
        ) : (
          <button onClick={() => show('profile')}>{l('创建资料后参与互动', 'Create profile to interact')}</button>
        ))}
    </>
  );

  const chooseShelf = (privateShelf || (data && !data.local) || offline) && (
    <button type="button" disabled={busy} data-creator-switch={privateShelf ? 'remote' : 'local'} onClick={switchShelf}>
      {privateShelf ? l('返回共享社区', 'Back to shared directory') : l('打开本地资源库', 'Open local library')}
    </button>
  );

  return (
    <>
      <div className={styles.directory} data-creator-directory="">
        <nav className={styles.row} aria-label={l('浏览作品', 'Browse works')}>
          {(Object.keys(views) as View[])
            .filter((view) => (view !== 'review' || data?.moderator) && (view !== 'following' || !data?.local))
            .map((view) => (
              <button key={view} type="button" aria-pressed={view === filter.view} onClick={() => change({ ...initial, view })}>
                {views[view]}
              </button>
            ))}
          <div className={styles.spacer} />
          {chooseShelf}
          {updates.length > 0 && (
            <button type="button" onClick={inspectUpdates}>
              {panels.updates} · {updates.length}
            </button>
          )}
          {data && !data.local && (
            <button type="button" aria-label={panels.inbox} onClick={() => show('inbox')}>
              <Bell size={16} />
              {unread || null}
            </button>
          )}
          {data && (
            <button type="button" onClick={() => show('profile')}>
              {me?.name ?? panels.profile}
            </button>
          )}
          <button
            type="button"
            className={styles.primary}
            disabled={!data || offline}
            onClick={() => {
              setKind(draft ? 'workflow' : 'film');
              setSubmitted('');
              show('compose');
            }}
          >
            <Plus size={15} />
            {data?.local ? l('本地收录', 'Add locally') : l('投稿', 'Submit')}
          </button>
        </nav>
        {unseen.length > 0 && (
          <div role="status" data-creator-updates="">
            <button type="button" className={styles.notice} onClick={inspectUpdates}>
              <Bell size={14} />
              {l('发现新版本', 'New versions')} · {[
                newPlugins ? kinds.plugin + ' × ' + newPlugins : '',
                unseen.length > newPlugins ? kinds.skill + ' × ' + (unseen.length - newPlugins) : '',
              ].filter(Boolean).join(' · ')}
            </button>
          </div>
        )}
        {data && !data.local && syncedAt && (
          <button
            type="button"
            className={styles.muted}
            disabled={busy}
            onClick={() => void reload()}
            title={l('刷新 BobbyFilm 共享目录', 'Refresh the shared BobbyFilm directory')}
          >
            {l('共享目录上次同步', 'Shared directory last synced')}
            <time dateTime={syncedAt.toISOString()} data-creator-synced="">
              {syncedAt.toLocaleString(lang)}
            </time>
          </button>
        )}
        {offline && (
          <p role="status">
            {privateShelf
              ? l('读取本地资源库失败。', 'Could not read local library.')
              : l('BobbyFilm 创作者服务未连接。', 'Creator service disconnected.')}{' '}
            <button onClick={() => void reload()}>{l('重试', 'Retry')}</button>
          </p>
        )}
        {fresh.length > 0 && (
          <button
            type="button"
            className={styles.notice}
            data-creator-new={fresh.length}
            onClick={() => {
              setFresh([]);
              change({ ...initial, view: 'latest', source: 'bobbyfilm' });
            }}
          >
            BobbyFilm · {l('发现 ' + fresh.length + ' 个新作品', fresh.length + ' new works')} →
          </button>
        )}
        {error && !panel && <p role="alert">{error}</p>}
        {receipt && filter.view === 'mine' && (
          <p role="status" data-creator-status={receipt.state}>
            {data?.local
              ? l('已保存到本机。', 'Saved locally.')
              : receipt.state === 'pending'
              ? l('已提交，等待审核。', 'Submitted for review.')
              : receipt.state === 'published'
              ? l('审核通过，已发布。', 'Approved and published.')
              : l('本次投稿未通过审核。', 'Submission declined.')}
          </p>
        )}
        {filter.view === 'discover' ? (
          data?.posts.some((p) => p.state === 'published') && (
            <button
              type="button"
              className={styles.notice}
              onClick={() => change({ ...initial, view: 'latest', source: data.local ? 'local' : 'bobbyfilm' })}
            >
              {data.local ? sources.local : sources.bobbyfilm} · {data.posts.filter((p) => p.state === 'published').length}{' '}
              {l('条作品', 'works')} →
            </button>
          )
        ) : (
          <>
            <div className={styles.row}>
              <select
                aria-label={sources.all}
                value={filter.source}
                onChange={(e) => change({ source: e.target.value as Filter['source'] })}
              >
                {Object.entries(sources).map(([id, title]) => (
                  <option value={id} key={id}>
                    {title}
                  </option>
                ))}
              </select>
              <select
                aria-label={l('作品类型', 'Type')}
                value={filter.kind}
                onChange={(e) => change({ kind: e.target.value as Filter['kind'] })}
              >
                <option value="all">{l('全部类型', 'All types')}</option>
                {Object.entries(kinds).map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
              {filter.view === 'saved' && (
                <select value={filter.folder} onChange={(e) => change({ folder: e.target.value })} aria-label={panels.save}>
                  <option value="">{l('全部分类', 'All folders')}</option>
                  {folders.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              )}
              <label className={styles.search}>
                <Search size={15} />
                <input
                  value={filter.query}
                  type="search"
                  placeholder={l('搜索标题、作者和说明', 'Search works or creators')}
                  onChange={(e) => change({ query: e.target.value })}
                />
              </label>
            </div>
            <div className={styles.grid}>
              {list.slice(0, limit).map((entry) => (
                <article key={entry.key}>
                  <button
                    type="button"
                    className={styles.card}
                    onClick={() => (entry.film ? openExample(entry.film.id) : open(entry, 'detail'))}
                  >
                    <span className={styles.cover}>
                      {entry.poster ? (
                        <CardPicture src={entry.poster} direct={entry.film?.pictureAt} look={entry.film?.look} lazy />
                      ) : entry.post?.workflow ? (
                        <>
                          <Flow size={30} />
                          <span>
                            {entry.post.workflow.nodes.length} {l('个节点', 'nodes')}
                          </span>
                        </>
                      ) : entry.kind === 'film' ? (
                        <Clapperboard size={32} />
                      ) : (
                        <Layers size={32} />
                      )}
                      <small>
                        {sources[entry.source]} · {kinds[entry.kind]}
                      </small>
                    </span>
                    <strong>{entry.title}</strong>
                    <span className={styles.meta}>
                      {entry.name}　{date(entry.at)} {entry.post ? state[entry.post.state] : ''}{' '}
                      {entry.likes ? '♡ ' + entry.likes : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.save}
                    aria-label={panels.save}
                    aria-pressed={!!saved[entry.key]}
                    onClick={() => open(entry, 'save')}
                  >
                    <Bookmark size={16} fill={saved[entry.key] ? 'currentColor' : 'none'} />
                  </button>
                </article>
              ))}
            </div>
            {!list.length && <p className={styles.muted}>{l('当前筛选下还没有作品', 'No works match these filters')}</p>}
            {(limit < list.length ||
              (filmsLeft() &&
                ['latest', 'popular'].includes(filter.view) &&
                ['film', 'all'].includes(filter.kind) &&
                filter.source !== 'local')) && (
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  if (limit >= list.length) {
                    setLoading(true);
                    try {
                      await moreFilms();
                    } finally {
                      setLoading(false);
                    }
                  }
                  setLimit((n) => n + 12);
                }}
              >
                {l('显示更多', 'More')} <ChevronDown size={14} />
              </button>
            )}
          </>
        )}
      </div>
      {filter.view === 'discover' && children}
      {panel && (
        <Dialog title={makeProfile ? panels.profile : panels[panel]} close={close}>
          <fieldset disabled={busy}>
            {makeProfile ? (
              !data ? (
                <>
                  <button type="button" onClick={() => void reload()}>
                    {l('重试连接', 'Reconnect')}
                  </button>
                  {chooseShelf}
                </>
              ) : (
                <form
                  onSubmit={form(
                    (v) => void act({ op: 'profile', name: v.get('name') }, () => show(panel === 'compose' ? 'compose' : null))
                  )}
                >
                  <p>
                    {data.local
                      ? l('仅保存在这台电脑上。', 'Private to this computer.')
                      : l('在 BobbyFilm 共享目录中使用此名称。', 'Display name in the shared directory.')}
                  </p>
                  <input
                    required
                    maxLength={40}
                    name="name"
                    defaultValue={me?.name}
                    placeholder={l('作者名称', 'Creator name')}
                  />
                  <button className={styles.primary}>
                    <Check size={15} />
                    {l('保存', 'Save')}
                  </button>
                </form>
              )
            ) : panel === 'compose' ? (
              <form
                onSubmit={form(
                  (v) =>
                    void act(
                      {
                        op: 'submit',
                        kind,
                        title: v.get('title'),
                        description: v.get('description'),
                        url: v.get('url'),
                        reuse: v.has('reuse'),
                        ...(draft && ['workflow', 'template', 'film'].includes(kind) && v.has('reuse')
                          ? { workflow: draft }
                          : {}),
                      },
                      (id) => {
                        prepareDraft(null);
                        setAttachment(null);
                        setSubmitted(id ?? '');
                        show(null);
                        change({ ...initial, view: 'mine' });
                      },
                      attachment
                    )
                )}
              >
                <p className={styles.muted}>
                  {data?.local
                    ? l('仅本机可见，未向网络发布。', 'This computer only. No upload.')
                    : l(
                        '提交至共享目录，审核通过后可见。请只填写有权分享的公开链接。',
                        'Visible after review. Only share public links you have permission to share.'
                      )}
                </p>
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as Kind);
                    setAttachment(null);
                  }}
                  aria-label={l('作品类型', 'Type')}
                >
                  {Object.entries(kinds).map(([id, title]) => (
                    <option value={id} key={id} disabled={id === 'workflow' && !draft}>
                      {title}
                    </option>
                  ))}
                </select>
                <input name="title" required maxLength={100} defaultValue={draft?.name} placeholder={l('标题', 'Title')} />
                {['film', 'template', 'asset'].includes(kind) && (
                  <label key={kind} className={styles.file}>
                    {kind === 'film' ? 'MP4 / WebM' : 'PNG / JPEG / WebP / MP4 / WebM'} · ≤ 100 MiB
                    <input
                      type="file"
                      accept={kind === 'film' ? 'video/mp4,video/webm' : 'image/png,image/jpeg,image/webp,video/mp4,video/webm'}
                      onChange={(e) => setAttachment(e.target.files?.[0] ?? null)}
                    />
                    {attachment && !data?.local && (
                      <span>
                        {l(
                          '提交后会上传原文件，包含文件内的元数据。',
                          'Submission uploads the original file, including embedded metadata.'
                        )}
                      </span>
                    )}
                  </label>
                )}
                <input
                  name="url"
                  type="url"
                  pattern="https://.+"
                  maxLength={1600}
                  required={!attachment && !(draft && ['workflow', 'template'].includes(kind))}
                  placeholder={l('作品或仓库的 HTTPS 链接', 'HTTPS link to work or repository')}
                />
                <textarea
                  name="description"
                  rows={4}
                  maxLength={2000}
                  placeholder={l('制作说明、模型、预计费用和使用条件', 'Notes, models, estimated cost and terms')}
                />
                {draft && ['workflow', 'template', 'film'].includes(kind) ? (
                  <>
                    <Graph flow={draft} />
                    <label>
                      <input type="checkbox" name="reuse" required />{' '}
                      {l(
                        '我已检查文字、提示词和参数，同意分享以上工作流并允许复用。',
                        'I reviewed the prompts and parameters and allow sharing and reuse.'
                      )}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        prepareDraft(null);
                        if (kind === 'workflow') setKind('film');
                      }}
                    >
                      {l('移除工作流附件', 'Detach workflow')}
                    </button>
                  </>
                ) : (
                  <p className={styles.muted}>
                    {l(
                      '在画布的 AI 工作流面板中分享，可附带可复用节点。',
                      'Share from the canvas workflow panel to include reusable nodes.'
                    )}
                  </p>
                )}
                <button className={styles.primary} disabled={offline}>
                  {busy ? l('正在保存…', 'Saving…') : panels.compose}
                </button>
              </form>
            ) : panel === 'updates' ? (
              !updates.length ? <p>{l('暂无可用更新', 'No updates available')}</p> : updates.map((u) => (
                <button
                  key={u.uid}
                  onClick={() => {
                    close();
                    showPluginsLine('tools', u.plugin ? 'editors' : 'skills');
                  }}
                >
                  {u.plugin ? kinds.plugin : kinds.skill} · {u.title} {u.installed} → {u.version}
                  {u.review && <small>{l('请检查权限或兼容性', 'Check permissions or compatibility')}</small>}
                </button>
              ))
            ) : panel === 'inbox' ? (
              <>
                {data?.notifications.map((n) => (
                  <p key={n.id}>
                    {!n.read && '● '} {n.actor} {notices[n.type]} {n.subject}　<small>{date(n.at)}</small>
                  </p>
                ))}
                {!data?.notifications.length && <p>{l('暂无通知', 'No notifications')}</p>}
                {unread > 0 && <button onClick={() => void act({ op: 'read' })}>{l('全部已读', 'Mark all read')}</button>}
              </>
            ) : panel === 'save' && item ? (
              <form
                onSubmit={form((v) => void act({ op: 'bookmark', key: item.key, folder: v.get('folder') }, () => show(null)))}
              >
                <p>{item.title}</p>
                <input
                  required
                  name="folder"
                  maxLength={40}
                  list="creator-folders"
                  defaultValue={saved[item.key] ?? l('我的收藏', 'Saved')}
                />
                <datalist id="creator-folders">
                  {folders.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <div className={styles.row}>
                  <button className={styles.primary}>{l('保存到本机', 'Save here')}</button>
                  {saved[item.key] && (
                    <button
                      type="button"
                      onClick={() => void act({ op: 'bookmark', key: item.key, folder: null }, () => show(null))}
                    >
                      {l('取消收藏', 'Unsave')}
                    </button>
                  )}
                </div>
              </form>
            ) : (
              details ?? <p role="status">{l('此作品已移除或当前不可见。', 'This work was removed or is no longer visible.')}</p>
            )}
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </Dialog>
      )}
    </>
  );
}
