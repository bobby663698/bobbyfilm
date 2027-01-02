/** Check public metadata only, through the editor's own sync and feed parsers. */
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkCommunityRefresh } from '../packages/bobbyfilm/editor/server/community-refresh.mjs';
import { communityService } from '../packages/bobbyfilm/editor/server/community-index.mjs';
import { readFeed } from '../packages/bobbyfilm/editor/server/community-feed.mjs';

const origin = 'https://openfilm.dev';
if (communityService() !== origin) throw Error('Run in a clean shell without service overrides');
const count = Number(process.argv[2] ?? 1), interval = Number(process.argv[3] ?? 300);
if (!Number.isSafeInteger(count) || count < 1 || count > 1440 || !Number.isSafeInteger(interval) || interval < 60 || interval > 86400)
  throw Error('Usage: node scripts/creator-monitor.mjs [rounds 1–1440] [seconds 60–86400]');
const home = await mkdtemp(join(tmpdir(), 'bf-public-sync-'));
let retryMs = 0, previous;
try {
  for (let i = 1; i <= count; i++) {
    if (i > 1) await sleep(Math.max(interval * 1000, retryMs));
    const row = { round: i, at: new Date().toISOString(), responses: [] };
    const get = async (url, {signal, headers}) => {
      const u = new URL(url);
      if (u.origin !== origin || !['/v1/community/feed', '/v1/community/index'].includes(u.pathname)) throw Error('Unexpected endpoint');
      const res = await fetch(url, {signal, headers, redirect:'error'});
      row.responses.push(res.status);
      return res;
    };
    const sync = await checkCommunityRefresh({ source: 'bobbyfilm', home, fetchImpl: get });
    retryMs = sync.retryAfterMs || 0;
    row.valid = !!sync.revision;
    if (row.valid) {
      row.first = sync.films.length;
      row.changed = previous == null ? null : sync.revision !== previous;
      row.revision = previous = sync.revision;
      if (i === 1 || i === count || row.changed) {
        const ids = new Set(), cursors = new Set();
        const params = new URLSearchParams({ kind: 'films', sort: 'new', limit: '50' });
        try {
          for (let p = 0; p < 50; p++) {
            const page = await readFeed(params, {fetch: get, requireFresh: true});
            row.total ??= page.total;
            if (row.total !== page.total || cursors.has(page.next)) throw Error();
            for (const item of page.items) ids.add(item.id);
            if (!page.next) break;
            cursors.add(page.next);
            params.set('cursor', page.next);
          }
          row.unique = ids.size;
          row.missing = sync.films.filter(id => !ids.has(id)).length;
          row.valid = row.missing === 0 && ids.size === row.total;
        } catch { row.valid = false; }
      }
    }
    if (!row.valid) process.exitCode = 1;
    console.log(JSON.stringify(row));
  }
} finally { await rm(home, { recursive: true, force: true }); }
