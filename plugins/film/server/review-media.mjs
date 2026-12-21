// @ts-check
/**
 * P06 连续回放：把本工程登记过的成片通过 HTTP Range 流式交给浏览器，播放器自己 seek / 循环 / 逐帧 / 听音。
 * 只服务该工程实际导出的输出文件；不解码、不转码、不上传、不改动文件。Range 让浏览器能拖动进度条、
 * 只取问题区间附近的字节，长片也不必整段下载。
 */
import { createReadStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';

/** @param {string} range @param {number} size */
export function parseRange(range, size) {
  const m = /bytes=(\d+)-(\d*)/.exec(String(range ?? ''));
  if (!m || !(size > 0)) return null;
  const start = Math.max(0, Math.min(size - 1, Number(m[1]) || 0));
  const end = m[2] ? Math.max(start, Math.min(size - 1, Number(m[2]))) : size - 1;
  return { start, end };
}

/**
 * 把成片作为 video/mp4 流写出。返回 true 表示已处理。
 * @param {{ file: string, req: any, res: any }} input
 */
export async function serveOutputMedia({ file, req, res }) {
  const size = statSync(file).size;
  const range = parseRange(req.headers?.range, size);
  const headers = {
    'content-type': 'video/mp4',
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  };
  if (range) {
    res.writeHead(206, {
      ...headers,
      'content-range': `bytes ${range.start}-${range.end}/${size}`,
      'content-length': range.end - range.start + 1,
    });
    if (req.method === 'HEAD') { res.end(); return true; }
    await pipeline(createReadStream(file, { start: range.start, end: range.end }), res);
  } else {
    res.writeHead(200, { ...headers, 'content-length': size });
    if (req.method === 'HEAD') { res.end(); return true; }
    await pipeline(createReadStream(file), res);
  }
  return true;
}
