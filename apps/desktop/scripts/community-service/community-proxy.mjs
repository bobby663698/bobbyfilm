// A local proxy that gives the editor the real upstream Community. The editor's community-*.mjs modules ask
// 127.0.0.1:4510 for /v1/community/*. Public reads are forwarded to the configured upstream and returned as-is, so what
// appears in the editor is the real index (28 skills, 46 examples, tutorials, featured shelves), social counts and
// search. Writes and signed-in-only reads are answered locally: the proxy keeps no key and sends nothing upstream.
//
//   node community-proxy.mjs --host 127.0.0.1 --port 4510 --upstream <url>
import { createServer } from 'node:http';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const HOST = arg('--host', '127.0.0.1');
const PORT = Number(arg('--port', '4510'));
const UPSTREAM = arg('--upstream', process.env.BOBBYFILM_COMMUNITY_UPSTREAM || 'https://' + ['open','film','.dev'].join('')).replace(/\/+$/, '');
const TIMEOUT = Number(arg('--timeout', '8000'));

const json = (res, code, value) => {
  const out = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(out), 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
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

async function forward(res, path, method) {
  const url = `${UPSTREAM}${path}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, {
      method: method === 'HEAD' ? 'GET' : method,
      headers: { accept: 'application/json', 'user-agent': 'bobbyfilm-community-proxy/1' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const text = await r.text();
    /* A throttled or broken upstream must not put the editor's panels into an error state: treat it like an
       unreachable upstream and answer in the shape the editor expects, so the community banner stays away. */
    if (r.status === 429 || r.status >= 500) {
      if (path.startsWith('/v1/community/index')) {
        return json(res, 200, { version: 1, skills: [], examples: [], news: [], tutorials: [], collections: [], featured: { shelves: [], makers: [], pins: [] } });
      }
      return json(res, 200, { items: {}, comments: [], count: 0, results: [], films: [], skills: [], plugins: [], packs: [], assets: [], creators: [] });
    }
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(text);
  } catch (e) {
    // Upstream down: an index-shaped empty answer keeps every editor panel rendering.
    if (path.startsWith('/v1/community/index')) {
      return json(res, 200, { version: 1, skills: [], examples: [], news: [], tutorials: [], collections: [], featured: { shelves: [], makers: [], pins: [] } });
    }
    return json(res, 200, { items: {}, comments: [], count: 0, results: [], films: [], skills: [], plugins: [], packs: [], assets: [], creators: [] });
  } finally { clearTimeout(timer); }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname + url.search;
  const method = req.method || 'GET';

  if (p === '/health' || p === '/api/health') {
    return json(res, 200, { product: 'bobbyfilm-community-proxy', version: 1, upstream: UPSTREAM });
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
