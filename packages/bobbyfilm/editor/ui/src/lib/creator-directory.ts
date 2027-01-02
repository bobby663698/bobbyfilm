import type { FilmExample as Example } from './film-pages';
import type { SkillEntry } from './project-sources';

export type UpdateOffer = {
  uid: string;
  title: string;
  plugin: boolean;
  installed?: string;
  version: string;
  commit: string;
  review: boolean;
};

export function batchUpdateAllowed(item: SkillEntry) {
  const next = item.update;
  return !!(next && !item.revoked && !next.adds && !next.unsigned && !next.needsBobbyFilm);
}

// Only installed, actionable catalog offers. Never derive executable updates from user posts.
export function updateOffers(
  skills: readonly SkillEntry[],
  title: (item: SkillEntry) => string,
  isPlugin: (item: SkillEntry) => boolean
): UpdateOffer[] {
  const offers = new Map<string, UpdateOffer>();
  for (const item of skills) {
    const next = item.update;
    if (!next || item.core || item.revoked || item.installed === false || item.source !== 'official') continue;
    offers.set(item.uid, {
      uid: item.uid, title: title(item), plugin: isPlugin(item), installed: item.version,
      version: next.version, commit: next.commit, review: !!(next.adds || next.needsBobbyFilm || next.unsigned),
    });
  }
  return [...offers.values()];
}

const updateSeenKey = 'bobbyfilm.community.update-seen.v1';
export const offerId = (offer: UpdateOffer) => JSON.stringify([offer.uid, offer.version, offer.commit]);

export function readSeenUpdates(storage?: Pick<Storage, 'getItem'>): Set<string> {
  try {
    const items = JSON.parse((storage ?? globalThis.localStorage).getItem(updateSeenKey) ?? '[]');
    if (Array.isArray(items)) return new Set(items.filter(item => typeof item === 'string').slice(0, 500));
  } catch { /* unavailable or invalid */ }
  return new Set();
}

export function seeUpdates(offers: UpdateOffer[], storage?: Pick<Storage, 'setItem'>) {
  const ids = offers.map(offerId);
  try { (storage ?? globalThis.localStorage).setItem(updateSeenKey, JSON.stringify(ids.slice(0, 500))); }
  catch { /* still mark read in this window */ }
  return new Set(ids);
}

export type Kind = 'film' | 'workflow' | 'template' | 'plugin' | 'skill' | 'asset';
export interface Workflow {
  version: 1;
  name: string;
  nodes: Array<{ id: string; kind: string; model?: string; text?: string; ratio?: string; seconds?: number }>;
  edges: Array<{ from: string; to: string; order: number }>;
}
export interface Contribution {
  id: string;
  author: string;
  name: string;
  kind: Kind;
  title: string;
  description: string;
  state: 'pending' | 'published' | 'rejected';
  at: string | null;
  submitted: string;
  url: string;
  workflow: Workflow | null;
  reuse: boolean;
  likes: number;
  liked: boolean;
  featured?: boolean;
  comments: Array<{ id: string; author: string; name: string; text: string; at: string }>;
  media?: { type: string; bytes: number };
}
export interface Directory {
  local: boolean;
  moderator: boolean;
  me: { id: string; name: string } | null;
  following: string[];
  posts: Contribution[];
  notifications: Array<{ id: string; type: string; actor: string; subject: string; at: string; read: boolean }>;
}
export type Source = 'openfilm' | 'bobbyfilm' | 'local';
export interface Entry {
  key: string;
  source: Source;
  kind: Kind;
  title: string;
  name: string;
  description: string;
  at?: string | null;
  featured?: boolean;
  likes: number;
  poster?: string | null;
  film?: Example;
  post?: Contribution;
}

export const canReuse = (film: Example) => (film.source === 'openfilm' ? film.remixable === true : film.remixable !== false);
export const filmBookmark = (film: Example) => (film.source ?? 'bobbyfilm') + ':film:' + film.id;
export function catalog(
  films: readonly Example[],
  directory: Directory | null,
  featured: ReadonlySet<string>,
  likes: Record<string, number>
): Entry[] {
  const all = new Map<string, Entry>();
  for (const film of films) {
    const source = film.source ?? 'bobbyfilm';
    const key = filmBookmark(film);
    all.set(key, {
      key,
      source,
      kind: 'film',
      title: film.title,
      name: film.owner ?? '',
      description: film.description,
      at: film.at,
      featured: featured.has('example:' + film.id),
      likes: likes[film.id] ?? 0,
      poster: film.picture ?? film.poster,
      film,
    });
  }
  for (const post of directory?.posts ?? []) {
    const source = directory!.local ? 'local' : 'bobbyfilm';
    const key = source + ':post:' + post.id;
    all.set(key, {
      key,
      source,
      kind: post.kind,
      title: post.title,
      name: post.name,
      description: post.description,
      at: post.at,
      likes: post.likes,
      featured: post.featured === true,
      post,
      poster: post.media?.type.startsWith('image/') ? attachmentUrl(post.id, source === 'local') : null,
    });
  }
  return [...all.values()];
}
export type View = 'discover' | 'latest' | 'daily' | 'popular' | 'following' | 'saved' | 'mine' | 'review';
export interface Filter {
  view: View;
  source: Source | 'all';
  kind: Kind | 'all';
  query: string;
  folder: string;
}
export type Bookmarks = Record<string, string>;

/** Only import exactly what the user saw and what is still available now. */
export function confirmedWorkflow(viewed: Contribution, current: Directory): Workflow | null {
  const post = current.posts.find((p) => p.id === viewed.id && p.author === viewed.author);
  if (
    !viewed.reuse ||
    !viewed.workflow ||
    !post?.reuse ||
    !post.workflow ||
    (post.state !== 'published' && post.author !== current.me?.id)
  )
    return null;
  return JSON.stringify(post.workflow) === JSON.stringify(viewed.workflow) ? post.workflow : null;
}

/** Report newly approved works to other members, even when they miss the push. */
export function updatedPosts(previous: Directory | null, next: Directory, unread: string[]) {
  if (next.local || !previous || previous.me?.id !== next.me?.id) return [];
  const before = new Set(previous.posts.filter((p) => p.state === 'published').map((p) => p.id));
  const waiting = new Set(unread);
  return next.posts
    .filter((p) => p.state === 'published' && p.author !== next.me?.id && (!before.has(p.id) || waiting.has(p.id)))
    .map((p) => p.id);
}

export function selectEntries(items: Entry[], dir: Directory | null, saved: Bookmarks, filter: Filter, date = new Date()) {
  const q = filter.query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (filter.source !== 'all' && item.source !== filter.source) return false;
    if (filter.kind !== 'all' && item.kind !== filter.kind) return false;
    if (q && ![item.title, item.name, item.description].some((field) => field?.toLowerCase().includes(q))) return false;
    if (filter.view === 'mine') return !!item.post && item.post.author === dir?.me?.id;
    if (filter.view === 'review') return dir?.moderator && item.post?.state === 'pending';
    if (item.post && item.post.state !== 'published') return false;
    if (filter.view === 'saved') return Object.hasOwn(saved, item.key) && (!filter.folder || saved[item.key] === filter.folder);
    if (filter.view === 'following') return !!item.post && dir?.following.includes(item.post.author);
    return true;
  });
  const time = (item: Entry) =>
    Date.parse(item.at ?? (filter.view === 'mine' || filter.view === 'review' ? item.post?.submitted ?? '' : '')) || 0;
  visible.sort((a, b) => (filter.view === 'popular' ? b.likes - a.likes : 0) || time(b) - time(a) || a.key.localeCompare(b.key));
  if (filter.view !== 'daily') return visible;
  // Rotate only curated or liked entries. Local date, stable for the day.
  const pool = visible.filter((x) => x.featured || x.likes > 0);
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  const start = day % (pool.length || 1);
  return [...pool.slice(start), ...pool.slice(0, start)].slice(0, 8);
}

export async function creatorRequest<T>(path: string, request?: object): Promise<T> {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
    ...(request ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) } : {}),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

let draft: Workflow | null = null;
export const attachmentUrl = (id: string, local: boolean) =>
  '/api/creator-media/' + encodeURIComponent(id) + (local ? '?local=1' : '');
export async function sendMedia(request: object, file: File, local: boolean) {
  if (!file.size || file.size > 100 * 1024 * 1024) throw new Error('413');
  const header = new TextEncoder().encode(JSON.stringify(request));
  const response = await fetch('/api/creator-media' + (local ? '?local=1' : ''), {
    method: 'POST',
    signal: AbortSignal.timeout(190000),
    body: new Blob([String(header.byteLength).padStart(8, '0'), header, file], { type: 'application/octet-stream' }),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<{ id: string }>;
}
export function prepareDraft(flow: Workflow | null) {
  draft = flow;
  window.dispatchEvent(new Event('bobbyfilm:creator-draft'));
}
export const currentDraft = () => draft;
