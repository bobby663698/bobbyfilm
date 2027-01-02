/**
 * BobbyFilm creator directory. The public catalog and its upstream credentials
 * never participate. One private shelf by default, or an explicitly configured
 * invitation-only server. Attachments use a separate, restricted media route.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { isWorkflowKind, isTerminal } from '../../src/workflow-protocol.mjs';
import { sharedHome } from '../../src/locations.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { attachment, discardAttachment, remoteAttachment, sendAttachment, storeAttachment } from './creator-media.mjs';

const requireThat = (condition, status = 400) => {
  if (!condition) throw new HttpError(status, 'Invalid creator directory request');
};
const words = (s, max, optional = false) => {
  if (optional && s == null) return '';
  requireThat(typeof s === 'string' && s.length <= max && (optional || s.trim()));
  return s.trim();
};
const link = (value) => {
  if (!value) return '';
  let url;
  try {
    url = new URL(words(value, 1600));
  } catch {
    throw new HttpError(400, 'Invalid link');
  }
  requireThat(url.protocol === 'https:' && !url.username && !url.password);
  return url.href;
};

// Only data the canvas can turn into inert placeholders. Never persist file
// paths, previews or tool arguments from the rest of a board's node object.
export function shareableWorkflow(value) {
  requireThat(value?.version === 1 && Array.isArray(value.nodes) && value.nodes.length > 0 && value.nodes.length <= 100);
  requireThat(Array.isArray(value.edges) && value.edges.length <= 400);
  const ids = new Map();
  let size = 0;
  const nodes = value.nodes.map((n) => {
    requireThat(n && typeof n.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(n.id) && !ids.has(n.id));
    requireThat(isWorkflowKind(n.kind));
    requireThat([n.x, n.y].every((a) => Number.isFinite(a) && Math.abs(a) <= 1e6));
    const node = { id: n.id, kind: n.kind, x: n.x, y: n.y };
    ids.set(n.id, []);
    if (n.text != null) {
      requireThat(typeof n.text === 'string' && n.text.length <= 4000);
      size += n.text.length;
      requireThat(size <= 32000);
      node.text = n.text;
    }
    if (n.model != null) node.model = words(n.model, 120);
    if (n.ratio != null) {
      requireThat(typeof n.ratio === 'string' && /^\d{1,4}:\d{1,4}$/.test(n.ratio));
      const [w, h] = n.ratio.split(':').map(Number);
      requireThat(w / h >= 0.1 && w / h <= 10);
      node.ratio = n.ratio;
    }
    if (n.seconds != null) {
      requireThat(Number.isFinite(n.seconds) && n.seconds >= 0.5 && n.seconds <= 300);
      node.seconds = n.seconds;
    }
    return node;
  });
  const terminals = new Set(nodes.filter((n) => isTerminal(n.kind)).map((n) => n.id));
  const edges = value.edges.map((e) => {
    requireThat(e && !terminals.has(e.from) && e.order < 4000);
    requireThat(
      e && ids.has(e.from) && ids.has(e.to) && Number.isSafeInteger(e.order) && e.order >= 0 && !ids.get(e.from).includes(e.to)
    );
    ids.get(e.from).push(e.to);
    return { from: e.from, to: e.to, order: e.order };
  });
  const visited = new Set(),
    visiting = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    requireThat(!visiting.has(id));
    visiting.add(id);
    ids.get(id).forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  ids.forEach((_, id) => visit(id));
  return { version: 1, name: words(value.name, 80), nodes, edges };
}

const empty = () => ({ version: 1, people: [], posts: [] });
const now = () => new Date().toISOString();

// Enforce the same boundary before transmission and before storage.
function cleanRequest(raw, hasAttachment = false) {
  requireThat(raw && typeof raw === 'object' && !Array.isArray(raw));
  const op = raw.op;
  if (!op) return {};
  if (op === 'read') return { op };
  if (op === 'profile') return { op, name: words(raw.name, 40) };
  if (op === 'submit') {
    const kind = raw.kind;
    requireThat(['film', 'workflow', 'template', 'skill', 'plugin', 'asset'].includes(kind));
    const url = link(raw.url);
    const workflow =
      raw.reuse === true && raw.workflow && ['film', 'workflow', 'template'].includes(kind)
        ? shareableWorkflow(raw.workflow)
        : null;
    requireThat(kind === 'workflow' ? workflow : !!(url || hasAttachment || (kind === 'template' && workflow)));
    return {
      op,
      title: words(raw.title, 100),
      description: words(raw.description, 2000, true),
      kind,
      url,
      reuse: Boolean(workflow),
      ...(workflow ? { workflow } : {}),
    };
  }
  const id = words(raw.id, 64);
  if (['approve', 'reject', 'remove'].includes(op)) return { op, id };
  if (op === 'comment') return { op, id, text: words(raw.text, 500) };
  if (op === 'remove-comment') return { op, id, comment: words(raw.comment, 64) };
  requireThat((op === 'follow' || op === 'like' || op === 'feature') && typeof raw.on === 'boolean');
  return { op, id, on: raw.on };
}

/** Saved categories are private to this computer, even with a remote directory. */
export function bookmarks(request, home = sharedHome()) {
  const dir = join(home, 'creator-library');
  const file = join(dir, 'bookmarks-v1.json');
  const items = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  if (request) {
    const key = words(request.key, 320);
    requireThat(/^(openfilm|bobbyfilm|local):(film|post):.+/.test(key));
    if (request.folder === null) delete items[key];
    else items[key] = words(request.folder, 40);
    mkdirSync(dir, { recursive: true });
    const part = file + '.' + randomUUID() + '.tmp';
    writeFileSync(part, JSON.stringify(items), { mode: 0o600 });
    renameSync(part, file);
  }
  return items;
}

export function creatorStore(dir, local = false) {
  const file = join(dir, 'creators-v1.json');
  return (person, request = {}, moderator = false, media = null) => {
    request = cleanRequest(request, !!media);
    const write = !!request?.op;
    const lock = file + '.lock';
    if (write) {
      mkdirSync(dir, { recursive: true });
      try {
        writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      } catch {
        throw new HttpError(409, 'Creator store is busy');
      }
    }
    try {
      const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : empty();
      requireThat(db.version === 1, 409);
      const who = (id) => db.people.find((p) => p.id === id);
      let me = who(person);
      const notify = (id, type, subject) => {
        const p = who(id);
        if (!p || id === person) return;
        p.notifications.unshift({ id: randomUUID(), type, actor: me?.name ?? '', subject, at: now(), read: false });
        p.notifications.length = Math.min(p.notifications.length, 100);
      };
      const { op, id, on } = request;
      const post = db.posts.find((p) => p.id === id);
      if (op === 'profile') {
        const name = words(request.name, 40);
        requireThat(!db.people.some((p) => p.id !== person && p.name.toLowerCase() === name.toLowerCase()), 409);
        if (me) me.name = name;
        else db.people.push((me = { id: person, name, following: [], notifications: [] }));
      } else if (op === 'approve' || op === 'reject') {
        requireThat(moderator && post && post.state === 'pending' && person !== post.author, 403);
        post.state = op === 'approve' ? 'published' : 'rejected';
        if (op === 'approve') post.at = now();
        notify(post.author, op, post.title);
        if (op === 'approve')
          for (const p of db.people) {
            if (p.following.includes(post.author) && p.id !== person) {
              p.notifications.unshift({
                id: randomUUID(),
                type: 'new',
                actor: who(post.author).name,
                subject: post.title,
                at: now(),
                read: false,
              });
              p.notifications = p.notifications.slice(0, 100);
            }
          }
      } else if (op === 'feature') {
        requireThat(moderator && post?.state === 'published' && post.author !== person, 403);
        post.featured = on;
      } else if (op === 'remove') {
        requireThat(post && (moderator || post.author === person), 403);
        db.posts.splice(db.posts.indexOf(post), 1);
      } else if (write) {
        requireThat(me, 403);
        if (op === 'submit') {
          const { kind, url, workflow = null, description, title, reuse } = request;
          const submitted = now();
          db.posts.unshift({
            id: randomUUID(),
            author: person,
            title,
            kind,
            description,
            url,
            workflow,
            reuse,
            ...(media ? { media } : {}),
            submitted,
            at: local ? submitted : null,
            state: local ? 'published' : 'pending',
            liked: [],
            comments: [],
          });
          if (local) for (const p of db.people) if (p.following.includes(person)) notify(p.id, 'new', request.title);
        } else if (op === 'read') {
          me.notifications.forEach((n) => {
            n.read = true;
          });
        } else if (op === 'follow') {
          requireThat(who(id) && id !== person && typeof on === 'boolean');
          if (on && !me.following.includes(id)) {
            me.following.push(id);
            notify(id, op, '');
          }
          if (!on) me.following = me.following.filter((x) => x !== id);
        } else if (op === 'like' || op === 'comment') {
          requireThat(post?.state === 'published', 404);
          if (op === 'comment') {
            const text = words(request.text, 500);
            post.comments.push({ id: randomUUID(), author: person, text, at: now() });
            notify(post.author, op, post.title);
          } else {
            requireThat(typeof on === 'boolean');
            if (on && !post.liked.includes(person)) {
              post.liked.push(person);
              notify(post.author, op, post.title);
            }
            if (!on) post.liked = post.liked.filter((x) => x !== person);
          }
        } else if (op === 'remove-comment') {
          const comment = post?.comments.find((c) => c.id === request.comment);
          requireThat(comment && (moderator || person === post.author || person === comment.author), 403);
          post.comments.splice(post.comments.indexOf(comment), 1);
        } else requireThat(false);
      }
      if (write) {
        const data = JSON.stringify(db);
        requireThat(Buffer.byteLength(data) < 10 * 1024 * 1024, 413);
        const part = file + '.' + randomUUID() + '.tmp';
        writeFileSync(part, data, { mode: 0o600 });
        renameSync(part, file);
        if (op === 'remove' && post.media) void discardAttachment(dir, post.media.id);
      }
      return {
        local,
        moderator,
        me: me ? { id: me.id, name: me.name } : null,
        following: me?.following ?? [],
        notifications: me?.notifications ?? [],
        posts: db.posts
          .filter((p) => p.state === 'published' || p.author === person || (moderator && p.state === 'pending'))
          .map(({ liked, comments, ...p }) => ({
            ...p,
            name: who(p.author).name,
            likes: liked.length,
            liked: liked.includes(person),
            comments: comments.map((c) => ({ ...c, name: who(c.author).name })),
          })),
      };
    } finally {
      if (write) unlinkSync(lock);
    }
  };
}

// Explicit enrollment. Only this separate service sees the invitation keys.
// The editor never sends its own API key, project details or cookies here.
export function validateMembers(members) {
  requireThat(
    Array.isArray(members) &&
      members.length &&
      members.every(
        (m) =>
          m && (m.disabled === undefined || typeof m.disabled === 'boolean') && (m.moderator === undefined || typeof m.moderator === 'boolean') &&
          typeof m.key === 'string' &&
          /^[A-Za-z0-9_-]{32,128}$/.test(m.key) &&
          typeof m.id === 'string' &&
          /^[a-zA-Z0-9_-]{1,64}$/.test(m.id)
      )
  );
  for (const field of ['key', 'id']) requireThat(new Set(members.map((m) => m[field])).size === members.length);
  return members;
}

export function serveCreators(dir, members) {
  const act = creatorStore(dir);
  const load = typeof members === 'function' ? members : () => members;
  validateMembers(load());
  return createServer(async (req, res) => {
    try {
      const member = validateMembers(load()).find((m) => !m.disabled && 'Bearer ' + m.key === req.headers.authorization);
      requireThat(member, 401);
      const media = /^\/v1\/creators\/media(?:\/([a-f0-9-]{36}))?$/.exec(req.url);
      if (media)
        return await handleAttachment(
          dir,
          (body, file) => act(member.id, body, member.moderator === true, file),
          media[1],
          req,
          res
        );
      requireThat(req.url === '/v1/creators' && ['GET', 'POST'].includes(req.method), 404);
      const body = req.method === 'GET' ? {} : await readJson(req, 256 * 1024);
      requireThat(body && typeof body === 'object' && !Array.isArray(body));
      json(res, 200, act(member.id, body, member.moderator === true));
    } catch (err) {
      json(res, err instanceof HttpError ? err.status : 500, { error: 'Creator request failed' });
    }
  });
}

async function handleAttachment(dir, act, id, req, res) {
  const view = act({});
  if (req.method === 'GET' && id) return sendAttachment(dir, view.posts, id, req, res);
  requireThat(!id && req.method === 'POST' && view.me, 403);
  const result = await storeAttachment(dir, await attachment(req, cleanRequest), act);
  return json(res, 200, { id: result.posts[0].id });
}

function endpoint(env) {
  const base = env.BOBBYFILM_CREATORS_URL?.trim();
  if (!base) return null;
  const url = new URL(base);
  requireThat(
    url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  );
  requireThat(!url.username && !url.password && !url.search && !url.hash);
  const key = env.BOBBYFILM_CREATOR_KEY;
  requireThat(typeof key === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(key), 401);
  return { url: base.replace(/\/+$/, '') + '/v1/creators', key };
}

export async function creatorMedia(id, req, res, env = process.env, home = sharedHome()) {
  const remote = endpoint(env);
  if (remote) return remoteAttachment(remote, id, req, res, cleanRequest);
  const dir = join(home, 'creator-library');
  const act = creatorStore(dir, true);
  return handleAttachment(dir, (body, file) => act('local', body, false, file), id, req, res);
}

export async function editorRequest(request, env = process.env, home = sharedHome()) {
  const remote = endpoint(env);
  if (!remote) return creatorStore(join(home, 'creator-library'), true)('local', request);
  request = cleanRequest(request);
  const { url, key } = remote;
  let response;
  try {
    response = await fetch(url, {
      method: request.op ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      ...(request.op ? { body: JSON.stringify(request) } : {}),
    });
  } catch {
    throw new HttpError(503, 'Creator service unavailable');
  }
  if (!response.ok) throw new HttpError(response.status, 'Creator service declined request');
  const data = await response.json();
  requireThat(data && Array.isArray(data.posts) && Array.isArray(data.notifications) && Array.isArray(data.following), 502);
  for (const post of data.posts) {
    post.url = link(post.url);
    post.workflow = post.reuse === true && post.workflow ? shareableWorkflow(post.workflow) : null;
  }
  return { ...data, local: false };
}
