// @ts-check
/**
 * Share one finished export with a phone on the same Wi-Fi (the export tray's "View on phone").
 *
 * A short-lived HTTP server binds every interface on an ephemeral port and serves exactly one file at a random token
 * path. It supports Range so a phone can seek a video. It is opened only while the share dialog is up and closed when
 * that dialog goes away; a token is unguessable and changes each time. No other file on disk is reachable through it.
 */
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';

/** The LAN addresses a phone could reach (IPv4, not loopback). */
export function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal && ni.address) out.push(ni.address);
    }
  }
  return out;
}

/** A fresh, unguessable token for a one-file share. */
export function newToken() {
  return randomBytes(16).toString('hex');
}

/** Content type from the file name, enough for a browser to play it inline. */
export function contentType(/** @type {any} */ name) {
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'm4a') return 'audio/mp4';
  if (ext === 'srt' || ext === 'vtt') return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

/**
 * Parse a `Range: bytes=a-b` header for a file of `size`.
 * @returns {{start: number, end: number} | null} null: no range or not satisfiable
 */
export function parseRange(/** @type {any} */ header, /** @type {any} */ size) {
  if (!header || typeof header !== 'string' || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  let start, end;
  if (m[1] === '' && m[2] === '') return null;
  if (m[1] === '') {
    // suffix: the last N bytes
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n <= 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Number(m[2]);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

/**
 * Open a one-file share on all interfaces. Resolves to `{ url, addresses, port, close }`.
 * `url` uses the first LAN address; `addresses` lists the others so the UI can offer a choice.
 * @param {{ file: string, name?: string, port?: number }} opts
 */
export async function openShare({ file, name, port: wanted = 0 }) {
  const size = statSync(file).size;
  const token = newToken();
  const type = contentType(name ?? file);
  const path = `/f/${token}`;
  /** @type {import('node:http').Server} */
  const server = createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    if (url !== path) { res.writeHead(404); res.end(); return; }
    const range = parseRange(req.headers.range, size);
    if (req.headers.range && !range) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    /** @type {Record<string, string>} */
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `inline; filename="${encodeURIComponent(name ?? 'export')}"`,
      'Cache-Control': 'no-store',
      'Content-Length': String(end - start + 1),
    };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file, { start, end }).pipe(res);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(wanted, '0.0.0.0', () => resolve(undefined));
  });
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : wanted;
  const addresses = lanAddresses();
  const host = addresses[0] ?? '127.0.0.1';
  let closed = false;
  return {
    token, port, addresses,
    url: `http://${host}:${port}${path}`,
    close: () => {
      if (closed) return;
      closed = true;
      server.close();
      server.closeAllConnections?.();
    },
  };
}
