/**
 * One explicit attachment per submission. The request starts with an 8-byte
 * decimal JSON length and UTF-8 metadata, then the original bytes. A filename,
 * client file path or arbitrary headers never go to another server.
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpError, json } from './http.mjs';

const MAX = 100 * 1024 * 1024;
const META = 256 * 1024;
const headers = {
  'x-content-type-options': 'nosniff',
  'cache-control': 'private, no-store',
  'content-security-policy': "default-src 'none'; sandbox",
};
const fail = (status = 400) => {
  throw new HttpError(status, 'Invalid creator attachment');
};
const supported = ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm'];
const validId = (id) => typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const fileFor = (dir, id) => (validId(id) ? join(dir, 'media', id) : fail(404));
const mediaType = (bytes) => {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.toString('ascii', 4, 8) === 'ftyp' && /^(isom|mp4[12]|iso[2-9]|avc1|M4V |dash)$/.test(bytes.toString('ascii', 8, 12)))
    return 'video/mp4';
  if (bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) && bytes.includes('webm')) return 'video/webm';
  return fail(415);
};

export async function attachment(req, clean) {
  if (Number(req.headers['content-length'] ?? 0) > MAX + META + 8) fail(413);
  const it = req.iterator({ destroyOnReturn: false });
  let head = Buffer.alloc(0);
  const collect = async (n) => {
    while (head.length < n) {
      const chunk = await it.next();
      if (chunk.done) break;
      head = Buffer.concat([head, chunk.value]);
    }
  };
  await collect(8);
  const prefix = head.subarray(0, 8).toString();
  if (!/^[0-9]{8}$/.test(prefix) || Number(prefix) > META) fail();
  const end = Number(prefix) + 8;
  await collect(end + 64);
  if (head.length < end + 12) fail();
  let raw;
  try {
    raw = JSON.parse(head.subarray(8, end).toString('utf8'));
  } catch {
    fail();
  }
  if (raw?.op !== 'submit' || !['film', 'asset', 'template'].includes(raw.kind)) fail();
  const body = clean(raw, true);
  const first = head.subarray(end);
  const type = mediaType(first);
  if (body.kind === 'film' && !type.startsWith('video/')) fail(415);
  let size = first.length;
  async function* content(envelope = false) {
    if (envelope) {
      const meta = Buffer.from(JSON.stringify(body));
      if (meta.length > META) fail(413);
      yield Buffer.from(String(meta.length).padStart(8, '0'));
      yield meta;
    }
    if (size > MAX) fail(413);
    yield first;
    for await (const chunk of it) {
      size += chunk.length;
      if (size > MAX) fail(413);
      yield chunk;
    }
  }
  return { body, type, content, size: () => size };
}

export async function storeAttachment(dir, parsed, commit) {
  await mkdir(join(dir, 'media'), { recursive: true });
  const id = randomUUID(),
    file = fileFor(dir, id);
  try {
    await pipeline(Readable.from(parsed.content()), createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    return commit(parsed.body, { id, type: parsed.type, bytes: parsed.size() });
  } catch (e) {
    if (e.code !== 'EEXIST') await unlink(file).catch(() => {});
    throw e;
  }
}
export const discardAttachment = (dir, id) => unlink(fileFor(dir, id)).catch(() => {});

export async function sendAttachment(dir, posts, id, req, res) {
  const post = posts.find((p) => p.id === id);
  if (!post?.media || !supported.includes(post.media.type)) fail(404);
  const file = fileFor(dir, post.media.id);
  const { size } = await stat(file).catch(() => fail(404));
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  const from = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const to = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (from > to || from >= size) {
    res.writeHead(416, { ...headers, 'content-range': 'bytes */' + size }).end();
    return;
  }
  res.writeHead(range ? 206 : 200, {
    ...headers,
    'accept-ranges': 'bytes',
    'content-type': post.media.type,
    'content-length': to - from + 1,
    ...(range ? { 'content-range': 'bytes ' + from + '-' + to + '/' + size } : {}),
  });
  await pipeline(createReadStream(file, { start: from, end: to }), res).catch(() => {});
}

/** Only a validated media response may be served from the editor origin. */
export async function remoteAttachment({ url, key }, id, req, res, clean) {
  if (id && !validId(id)) fail(404);
  const upload = req.method === 'POST' && !id ? await attachment(req, clean) : null;
  if (!upload && (req.method !== 'GET' || !id)) fail(405);
  const range = /^bytes=\d*-\d*$/.test(req.headers.range ?? '') ? req.headers.range : null;
  const response = await fetch(url + '/media' + (id ? '/' + id : ''), {
    method: req.method,
    redirect: 'error',
    signal: AbortSignal.timeout(180000),
    headers: {
      authorization: 'Bearer ' + key,
      ...(range ? { range } : {}),
      ...(upload ? { 'content-type': 'application/octet-stream' } : {}),
    },
    ...(upload ? { body: upload.content(true), duplex: 'half' } : {}),
  }).catch(() => fail(503));
  if (!response.ok) {
    await response.body?.cancel();
    fail(response.status);
  }
  if (upload) {
    const result = await response.json();
    if (!validId(result?.id)) fail(502);
    json(res, 200, { id: result.id });
    return;
  }
  const type = response.headers.get('content-type'),
    size = Number(response.headers.get('content-length'));
  const span = response.headers.get('content-range');
  if (
    !supported.includes(type) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX ||
    ![200, 206].includes(response.status) ||
    (response.status === 206 && !/^bytes \d+-\d+\/\d+$/.test(span ?? ''))
  ) {
    await response.body?.cancel();
    fail(502);
  }
  res.writeHead(response.status, {
    ...headers,
    'content-type': type,
    'content-length': size,
    'accept-ranges': 'bytes',
    ...(response.status === 206 ? { 'content-range': span } : {}),
  });
  await pipeline(Readable.fromWeb(response.body), res).catch(() => {});
}
