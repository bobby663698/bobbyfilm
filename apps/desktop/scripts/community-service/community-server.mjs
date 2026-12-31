// A Community service that runs on one machine so a folder of copies of the app all see the same posts, likes and
// comments. The editor's community-*.mjs modules are fetch callers: they ask this address for /v1/community/*.
//
//   node community-server.mjs --host 0.0.0.0 --port 4510 --data <folder>
//
// Defaults: host 127.0.0.1, port 4510, data beside this file in ./community-data. All state is one JSON file,
// written atomically, so a copy of the folder to another machine carries the whole community with it.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const HOST = arg('--host', '127.0.0.1');
const PORT = Number(arg('--port', '4510'));
const DATA = resolve(arg('--data', join(dirname(new URL(import.meta.url).pathname), 'community-data')));
mkdirSync(DATA, { recursive: true });
const FILE = join(DATA, 'community.json');

const empty = () => ({
  version: 1,
  skills: [], examples: [], tutorials: [], news: [], makers: [],
  profiles: { bobbyfilm: { name: 'bobbyfilm', displayName: 'bobbyfilm' } },
  social: [], comments: {}, likes: {}, saves: {}, notifications: {}, submissions: [], follows: {}, reports: [],
});
let db = existsSync(FILE) ? { ...empty(), ...JSON.parse(readFileSync(FILE, 'utf8')) } : empty();
const save = () => {
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, FILE);
};
save();

const body = (req) => new Promise((done) => {
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 8e6) req.destroy(); });
  req.on('end', () => { try { done(raw ? JSON.parse(raw) : {}); } catch { done({}); } });
});
const json = (res, code, value, headers = {}) => {
  const out = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(out), 'cache-control': 'no-store', ...headers });
  res.end(out);
};
const who = (req, q) => {
  const fromKey = String(req.headers['x-bobbyfilm-key'] || q.get('key') || 'local');
  return fromKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'local';
};

// Local mode can only show records that the local catalog actually contains.
function feed(q, kind) {
  const films = kind === 'films';
  const entries = films ? db.examples : db.tutorials;
  const ids = q.has('ids') ? new Set(q.get('ids').split(',')) : null;
  const since = { week: 7, month: 30, year: 365 }[q.get('within')];
  const time = item => Date.parse(item.at) || 0;
  const items = (Array.isArray(entries) ? entries : []).filter(item => {
    if (!item || typeof item !== 'object') return false;
    if (ids && !ids.has((films ? 'example:' : 'tutorial:') + item.owner + '/' + item.name)) return false;
    if (since && time(item) < Date.now() - since * 86400000) return false;
    for (const field of ['board', 'owner', 'category', 'spoken', 'model']) {
      if (!q.has(field)) continue;
      const value = item[field] ?? (field === 'model' ? item.models : null);
      if (Array.isArray(value) ? !value.includes(q.get(field)) : value !== q.get(field)) return false;
    }
    return true;
  });
  const rank = q.get('sort');
  const score = item => rank === 'hot' ? Number(item.hot) || 0 : rank === 'top' ? Number(item.likes) || 0 : 0;
  items.sort((a, b) => score(b) - score(a) || time(b) - time(a));
  const offset = Math.max(0, parseInt(q.get('cursor'), 10) || 0);
  const end = offset + Math.min(50, Math.max(1, parseInt(q.get('limit'), 10) || (ids ? 50 : 30)));
  return { items: items.slice(offset, end), next: end < items.length ? String(end) : null, total: items.length };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname;
  const q = url.searchParams;
  const method = req.method || 'GET';
  const post = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await body(req) : {};
  const person = who(req, q);

  // index: the first request every editor makes. Must be version 1 with a skills array.
  if (p === '/v1/community/index' && method === 'GET') {
    const index = {
      version: 1,
      skills: db.skills, examples: db.examples, tutorials: db.tutorials, news: db.news, makers: db.makers,
      ...(db.updated ? { updated: db.updated } : {}),
    };
    const etag = '"' + createHash('sha256').update(JSON.stringify(index)).digest('hex') + '"';
    return json(res, 200, index, { etag });
  }
  if (p === '/v1/community/feed' && method === 'GET') {
    const kind = q.get('kind');
    if (kind !== 'films' && kind !== 'posts') return json(res, 400, { error: 'kind: films or posts' });
    return json(res, 200, feed(q, kind));
  }
  // profiles
  if (p === '/v1/community/profile' && method === 'GET') {
    return json(res, 200, { profile: db.profiles[person] ?? { name: person, displayName: person }, suggested: [] });
  }
  if (p === '/v1/community/profile' && method === 'PUT') {
    const name = String(post.name || person);
    db.profiles[name] = { ...db.profiles[name], ...post, name };
    save();
    return json(res, 200, { profile: db.profiles[name] });
  }
  if (p.startsWith('/v1/community/profiles/') && method === 'GET') {
    const name = decodeURIComponent(p.slice('/v1/community/profiles/'.length));
    const profile = db.profiles[name] ?? { name, displayName: name };
    return json(res, 200, { profile, people: [], next: null, unnamed: 0 });
  }
  // social feed + this person's likes/saves
  if (p === '/v1/community/social' && method === 'GET') {
    return json(res, 200, { items: db.social, next: null });
  }
  if (p === '/v1/community/social' && method === 'POST') {
    const entry = { id: randomUUID(), by: person, at: new Date().toISOString(), ...post };
    db.social.unshift(entry);
    save();
    return json(res, 200, { entry, item: entry });
  }
  if (p === '/v1/community/social/mine' && method === 'GET') {
    return json(res, 200, { signedIn: true, liked: db.likes[person] ?? [], saved: db.saves[person] ?? [] });
  }
  // likes and saves: any /v1/community/<kind>/<id>/like|save
  let m = /^\/v1\/community\/(social|submissions|examples|skills|works)\/([^/]+)\/(like|save)$/.exec(p);
  if (m) {
    const [, kind, id, act] = m;
    const store = act === 'like' ? db.likes : db.saves;
    const list = new Set(store[person] ?? []);
    if (method === 'POST' || method === 'PUT') list.add(id);
    if (method === 'DELETE') list.delete(id);
    store[person] = [...list];
    save();
    return json(res, 200, { liked: act === 'like' ? [...list] : undefined, saved: act === 'save' ? [...list] : undefined });
  }
  // comments
  if (p === '/v1/community/comments' && method === 'GET') {
    const id = q.get('id') || '';
    const list = db.comments[id] ?? [];
    return json(res, 200, { comments: list, count: list.length });
  }
  if (p === '/v1/community/comments' && method === 'POST') {
    const id = String(post.id || '');
    const entry = { id: randomUUID(), by: person, at: new Date().toISOString(), body: String(post.body || ''), parent: post.parent ?? null };
    (db.comments[id] ??= []).push(entry);
    save();
    return json(res, 200, { comment: entry });
  }
  m = /^\/v1\/community\/comments\/([^/]+)$/.exec(p);
  if (m && method === 'DELETE') {
    const id = m[1];
    for (const key of Object.keys(db.comments)) db.comments[key] = db.comments[key].filter((c) => c.id !== id);
    save();
    return json(res, 200, { ok: true });
  }
  if (p === '/v1/community/comments/liked' && method === 'GET') {
    return json(res, 200, { liked: db.likes[person] ?? [] });
  }
  // notifications
  if (p === '/v1/community/notifications/unread' && method === 'GET') {
    return json(res, 200, { unread: 0 });
  }
  if (p === '/v1/community/notifications' && method === 'GET') {
    return json(res, 200, { notifications: db.notifications[person] ?? [], unread: 0 });
  }
  if (p === '/v1/community/notifications/read' && method === 'POST') {
    db.notifications[person] = [];
    save();
    return json(res, 200, { unread: 0 });
  }
  // follows, search, tutorials, words, codes, reports: stable empty answers
  if (p === '/v1/community/follows') return json(res, 200, { following: [] });
  if (p === '/v1/community/search') return json(res, 200, { items: [], people: [], skills: [], works: [], next: null });
  if (p === '/v1/community/tutorials') return json(res, 200, { items: [], next: null });
  if (p === '/v1/community/works/words') return json(res, 200, { words: [] });
  if (p === '/v1/community/code') return json(res, 200, { code: null });
  if (p === '/v1/community/comment-pictures') return json(res, 200, { pictures: [] });
  if (p === '/v1/community/comment-pictures/commit') return json(res, 200, { ok: true });
  if (p === '/v1/community/profile/avatar/commit') return json(res, 200, { ok: true });
  if (p === '/v1/community/reports' && method === 'POST') return json(res, 200, { ok: true });
  // submissions: record what was sent, so an upload never disappears
  if (p === '/v1/community/submissions' && method === 'GET') {
    return json(res, 200, { items: db.submissions.filter((s) => s.by === person), next: null });
  }
  if (p === '/v1/community/submissions' && method === 'POST') {
    const entry = { id: randomUUID(), by: person, at: new Date().toISOString(), ...post, state: 'done' };
    db.submissions.push(entry);
    save();
    return json(res, 200, { submission: entry });
  }
  m = /^\/v1\/community\/submissions\/([^/]+)\/commit$/.exec(p);
  if (m && method === 'POST') {
    const entry = db.submissions.find((s) => s.id === m[1]) ?? { id: m[1] };
    return json(res, 200, { submission: entry });
  }
  if (p === '/health' || p === '/api/health') return json(res, 200, { product: 'bobbyfilm-community', version: 1, data: FILE });

  return json(res, 404, { error: 'not found', path: p });
});

server.listen(PORT, HOST, () => {
  console.log(`Community listening on http://${HOST}:${PORT}`);
  console.log(`Data: ${FILE}`);
});
