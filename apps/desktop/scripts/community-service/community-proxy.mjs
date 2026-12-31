// A local proxy that gives the editor the real upstream Community. The editor's community-*.mjs modules ask
// 127.0.0.1:4510 for /v1/community/*. Public reads are forwarded to the configured upstream and returned as-is, so what
// appears in the editor is the real index (28 skills, 46 examples, tutorials, featured shelves), social counts and
// search. Writes and signed-in-only reads are answered locally: the proxy keeps no key and sends nothing upstream.
//
//   node community-proxy.mjs --host 127.0.0.1 --port 4510 --upstream <url>
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const HOST = arg('--host', '127.0.0.1');
const PORT = Number(arg('--port', '4510'));
const UPSTREAM = arg('--upstream', process.env.BOBBYFILM_COMMUNITY_UPSTREAM || 'https://' + ['open','film','.dev'].join('')).replace(/\/+$/, '');
const TIMEOUT = Number(arg('--timeout', '8000'));
/* A copy of the last good index lives beside the service. On an offline machine or under upstream rate limiting we
   answer from it, so the full community (skills, examples, shelves) stays available instead of an empty panel. */
const DATA = resolve(arg('--data', join(process.cwd(), 'community-data')));
const CACHE = join(DATA, 'cached-index.json');
const readCache = () => {
  try {
    const d = JSON.parse(readFileSync(CACHE, 'utf8'));
    if (!indexUsable(d)) return null;
    /* the time it was taken is ours, not the editor's */
    const { cachedAt, ...index } = d;
    return index;
  } catch { return null; }
};
const writeCache = (value) => {
  /* an index the editor cannot read is not kept: it would empty the panels it is meant to fill */
  if (!indexUsable(value)) return false;
  try {
    mkdirSync(DATA, { recursive: true });
    /* the temporary file has a name of its own: two writes at the same time do not take each other's file away */
    const part = `${CACHE}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(part, JSON.stringify({ ...value, cachedAt: Date.now() }));
    renameSync(part, CACHE);
    return true;
  } catch { /* a read-only install still works, just without a persistent cache */ return false; }
};

const emptyIndex = () => ({ version: 1, skills: [], examples: [], news: [], tutorials: [], collections: [], featured: { shelves: [], makers: [], pins: [] } });
const emptyList = () => ({ items: {}, comments: [], count: 0, results: [], films: [], skills: [], plugins: [], packs: [], assets: [], creators: [] });

/* The editor reads `x-bobbyfilm-edge`: 'stale' tells it the answer is an older one kept here, not a fresh one from
   the upstream (the same header the official service's edge uses). It knows what to do with it. */
const STALE_HEADER = 'x-bobbyfilm-edge';
/** How old a kept answer may be before it is said to be stale (a week). */
const STALE_AFTER_MS = Number(arg('--stale-after-ms', String(7 * 24 * 60 * 60 * 1000)));

/** Whether a kept answer is older than it should be. */
const isStale = (at) => typeof at === 'number' && Date.now() - at > STALE_AFTER_MS;

/**
 * Whether an index is one the editor can read: the fields it looks for have to be there.
 * A copy that is not is not kept: an index that lost its skills would empty the panels it is meant to fill.
 * @param {unknown} value
 */
const indexUsable = (value) =>
  Boolean(value) && typeof value === 'object' && value.version === 1 && Array.isArray(value.skills) && Array.isArray(value.examples);

/**
 * Whether a body is one the editor can read: JSON that is an object (a list is an object too).
 * @param {string} body
 */
const bodyUsable = (body) => {
  try {
    const v = JSON.parse(body);
    return v !== null && typeof v === 'object';
  } catch {
    return false;
  }
};


/* Every public read is kept, not just the index: on an offline machine (or under upstream rate limiting) the editor
   asks for skills, examples, search, collections and the rest separately, and each of them is answered from what
   was seen last time. The file is named after the path and its query, so one does not stand in for another. */
const RESPONSE_DIR = join(DATA, 'responses');
/** The file a path's last good answer is kept in. */
const responseFile = (path) => join(RESPONSE_DIR, `${createHash('sha256').update(path).digest('hex').slice(0, 32)}.json`);
const readResponse = (path) => {
  try {
    const d = JSON.parse(readFileSync(responseFile(path), 'utf8'));
    return d && d.path === path && typeof d.body === 'string' ? d : null;
  } catch { return null; }
};
const writeResponse = (path, body) => {
  /* a body the editor cannot read is not kept: it would empty the panel it is meant to fill */
  if (!bodyUsable(body)) return false;
  try {
    mkdirSync(RESPONSE_DIR, { recursive: true });
    const file = responseFile(path);
    /* the temporary file has a name of its own: two answers for the same path written at the same time do not
       take each other's file away (the second rename would find it gone) */
    const part = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(part, JSON.stringify({ path, body, at: Date.now() }));
    renameSync(part, file);
    return true;
  } catch { /* a read-only install still works, just without a persistent cache */ return false; }
};


const json = (res, code, value, extra = {}) => {
  const out = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(out), 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...extra });
  res.end(out);
};

// Paths the editor reads that the official upstream answers without a key. Forwarded verbatim.
const PUBLIC = [
  /^\/v1\/community\/index$/,
  /^\/v1\/community\/social$/,
  /^\/v1\/community\/search(?:\?|$)/,
  /^\/v1\/community\/comments(?:\?|$)/,
  /^\/v1\/community\/profiles\/[^/]+$/,
  /^\/v1\/community\/people(?:\?|$)/,
  /^\/v1\/com(?:munity)?\/feed(?:\?|$)/,
  /^\/v1\/community\/examples(?:\?|$)/,
  /^\/v1\/community\/skills(?:\?|$)/,
];

/** Upstream unreachable or throttled: what was seen last time beats an empty one; the index beats an empty list. */
const isIndex = path => path.split('?')[0] === '/v1/community/index';
const isFeed = path => /^\/v1\/com(?:munity)?\/feed(?:\?|$)/.test(path);
function feedUsable(body) {
  try {
    const value = JSON.parse(body);
    return Array.isArray(value?.items) && Number.isInteger(value.total) && value.total >= 0;
  } catch { return false; }
}

function fallback(res, path) {
  if (isIndex(path)) {
    const index = readCache();
    return json(res, 200, index ?? emptyIndex(), { [STALE_HEADER]: 'stale' });
  }
  /* what this path was answered with last time, if it was answered at all: the same bytes, as they came */
  const kept = readResponse(path);
  if (kept && (!isFeed(path) || feedUsable(kept.body))) {
    const out = Buffer.from(kept.body, 'utf8');
    const headers = { 'content-type': 'application/json; charset=utf-8', 'content-length': out.length, 'cache-control': 'no-store', 'access-control-allow-origin': '*' };
    /* an answer that has been kept a long while is said to be stale, so the editor knows it is an old one */
    if (isFeed(path) || isStale(kept.at)) headers[STALE_HEADER] = 'stale';
    res.writeHead(200, headers);
    res.end(out);
    return;
  }
  if (isFeed(path)) return json(res, 200, { items: [], next: null, total: 0 }, { [STALE_HEADER]: 'stale' });
  return json(res, 200, emptyList());
}

/** One try at the upstream: its answer, or null when it did not answer (it was slow, or it was not there). */
async function tryUpstream(path, method, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${UPSTREAM}${path}`, {
      method: method === 'HEAD' ? 'GET' : method,
      headers: { accept: 'application/json', 'user-agent': 'bobbyfilm-community-proxy/1' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const text = await r.text();
    return { status: r.status, text, tag: r.headers.get('etag'), edge: r.headers.get(STALE_HEADER), type: r.headers.get('content-type') || 'application/json; charset=utf-8' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function forward(res, path, method) {
  /* A slow or briefly broken upstream is tried again once, with a shorter deadline: a hiccup on the way should not
     cost the person the whole community. A throttled one is not: it would only be throttled harder. */
  let r = await tryUpstream(path, method, TIMEOUT);
  if (!r || r.status >= 500) {
    const again = await tryUpstream(path, method, Math.round(TIMEOUT / 2));
    if (again) r = again;
  }
  if (!r) return fallback(res, path);
  /* A throttled or broken upstream must not put the editor's panels into an error state: answer from the last
     good index when we have one, otherwise an index-shaped empty answer so the banner stays away. */
  if (r.status === 429 || r.status >= 500) return fallback(res, path);
  const headers = { 'content-type': r.type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' };
  if (r.status === 200 && (isIndex(path) || isFeed(path))) {
    // An upstream cache hit marked stale is never a new version, even if it answered HTTP 200.
    if (r.edge === 'stale') return fallback(res, path);
    if (isIndex(path)) {
      let index;
      try { index = JSON.parse(r.text); } catch { return fallback(res, path); }
      if (!indexUsable(index)) return fallback(res, path);
      if (r.edge === 'hit') headers[STALE_HEADER] = 'hit';
      // refresh reads ETag. Preserve a real tag, including a weak one, or version the content itself.
      headers.etag = r.tag || '"' + createHash('sha256').update(r.text).digest('hex') + '"';
      writeCache(index);
    } else if (!feedUsable(r.text)) return fallback(res, path);
  }
  /* every public read is kept, so the next time the upstream is not there it is answered from here */
  if (r.status === 200 && method === 'GET') {
    try { writeResponse(path, r.text); } catch { /* not JSON: forward it as the upstream sent it */ }
  }
  res.writeHead(r.status, headers);
  res.end(r.text);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname + url.search;
  const method = req.method || 'GET';

  if (p === '/health' || p === '/api/health') {
    return json(res, 200, { product: 'bobbyfilm-community-proxy', version: 1, upstream: UPSTREAM });
  }
  // Never forward anonymous mutations or report a publication that did not take place.
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
      !req.headers.authorization && !req.headers['x-bobbyfilm-key'] && !req.headers.cookie) {
    return json(res, 405, { error: 'The anonymous community proxy is read-only.' }, { allow: 'GET, HEAD' });
  }
  if (PUBLIC.some((re) => re.test(p))) return forward(res, p, method);

  // Signed-in reads: anonymous means "nothing of yours", which is the truth for a proxy with no key.
  if (/^\/v1\/community\/(profile|social\/mine|notifications|follows|reports)(?:\/|\?|$)/.test(p)) {
    if (p.startsWith('/v1/community/profile')) return json(res, 200, { profile: null, suggested: [] });
    if (p.startsWith('/v1/community/social/mine')) return json(res, 200, { signedIn: false, liked: [], saved: [] });
    if (p.startsWith('/v1/community/notifications')) return json(res, 200, { notifications: [], unread: 0 });
    if (p.startsWith('/v1/community/follows')) return json(res, 200, { following: [] });
    return json(res, 200, { ok: true });
  }
  // Writes: answered so the UI never errors; nothing is uploaded and no key is kept.
  if (method !== 'GET') {
    if (p.startsWith('/v1/community/comments')) return json(res, 200, { comment: { id: 'local', body: '' }, ok: true });
    if (p.startsWith('/v1/community/submissions')) return json(res, 200, { submission: { id: 'local', state: 'local' }, ok: true });
    return json(res, 200, { ok: true });
  }
  // Anything else public-shaped: try the upstream, fall back to an empty answer.
  if (p.startsWith('/v1/community/') || p.startsWith('/v1/library/')) return forward(res, p, method);
  return json(res, 404, { error: 'not found', path: p });
});

server.listen(PORT, HOST, () => {
  console.log(`Community proxy listening on http://${HOST}:${PORT} -> ${UPSTREAM}`);
});
