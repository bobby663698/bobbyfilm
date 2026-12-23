// @ts-check
/**
 * Project-wide P05 search. No cache key is asked of the user: each completed analysis is registered in a catalog
 * owned by the project, and a query merges corrected words with picture evidence across the whole project. A small
 * local alias table lets a Chinese query find English words and labels without a model or a network; an unknown
 * term still searches as itself. Item bindings and human labels are kept apart from machine caches so a corrected
 * judgement can never be overwritten by a late result, and the source of a boundary (cut vs. sampled still) is
 * never changed by adding a content label.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from 'bobbyfilm/plugin-server';
import { speechHits } from './speech-index.mjs';
import { pictureHits } from './shot-index.mjs';

export const CATALOG = '.bobbyfilm/analysis-catalog.json';
export const ITEMS = '.bobbyfilm/analysis-items.json';
export const LABELS = '.bobbyfilm/shot-labels.json';
export const CATALOG_VERSION = 1;

/* One meaning per group. Matching is bidirectional: a Chinese query finds an English word and the reverse. */
const ALIAS_GROUPS = [
  ['包扣', 'clasp', 'buckle', '扣子', '扣'],
  ['拉链', 'zipper', 'zip', '拉锁'],
  ['展示', 'show', 'display', 'demonstrate', 'showcase', 'present'],
  ['内部结构', 'inside', 'interior', 'inner', '内部'],
  ['打开', 'open', 'unclasp', 'unzip', 'opening'],
  ['翻开', 'flip', 'turn', 'unfold'],
  ['特写', 'close-up', 'closeup', 'close up', '清晰'],
  ['包', 'bag', 'handbag', 'purse', '手袋'],
  ['台词', 'line', 'speech', 'dialogue'],
];

/** @param {string} query @returns {string[]} the query plus local aliases actually used, de-duplicated */
export function expandQuery(query) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const lower = q.toLowerCase();
  const out = new Set([q]);
  for (const group of ALIAS_GROUPS) {
    const hit = group.some((t) => { const l = t.toLowerCase(); return l === lower || l.includes(lower) || lower.includes(l); });
    if (hit) for (const t of group) out.add(t);
  }
  return [...out];
}

/** @param {string} root @param {string} file */
export async function readJson(root, file) {
  try { return JSON.parse(await readFile(join(root, file), 'utf8')); } catch { return null; }
}

/** @param {string} root @returns {Promise<{ version: number, entries: any[] }>} */
export async function catalogOf(root) {
  const cat = await readJson(root, CATALOG);
  const entries = cat && Array.isArray(cat.entries) ? cat.entries : [];
  return { version: CATALOG_VERSION, entries };
}

/* Two analyses of one asset finish independently. Read-modify-write on the catalog must be serialised or the
   second writer overwrites the first with a stale snapshot; one chain per process keeps both entries. */
/** @type {Promise<unknown>} */
let catalogChain = Promise.resolve();

/**
 * Register a finished index for project-wide search. One entry per (rel, kind): replacing a file under the same
 * name drops the old entry, so no evidence is inherited from the previous bytes.
 * @param {string} root @param {{ rel: string, kind: 'speech'|'shots', assetId: string, cacheKey: string }} entry
 */
export async function registerIndex(root, entry) {
  const run = catalogChain.then(async () => {
    const cat = await catalogOf(root);
    const entries = cat.entries.filter((e) => !(e.rel === entry.rel && e.kind === entry.kind));
    entries.push({ ...entry, at: Date.now() });
    await writeAtomic(join(root, CATALOG), `${JSON.stringify({ version: CATALOG_VERSION, entries }, null, 2)}\n`);
    return entries;
  });
  catalogChain = run.catch(() => {});
  return run;
}

/**
 * Keep an item binding outside the machine index. `sourceMs` is left-closed, right-open; a missing binding is
 * 'unknown', never 'same item'. @param {string} root
 * @param {{ assetId: string, sourceMs: number[], itemId: string, relation?: string, proof?: string }} binding
 */
export async function bindItem(root, binding) {
  const all = (await readJson(root, ITEMS)) ?? {};
  const key = binding.sourceMs.join(':');
  const byAsset = all[binding.assetId] ?? {};
  byAsset[key] = {
    itemId: binding.itemId,
    relation: binding.relation ?? 'same-item',
    proof: binding.proof ?? 'user-confirmed',
  };
  all[binding.assetId] = byAsset;
  await writeAtomic(join(root, ITEMS), `${JSON.stringify(all, null, 2)}\n`);
  return byAsset[key];
}

/** @param {string} root */
export async function itemsOf(root) {
  return (await readJson(root, ITEMS)) ?? {};
}

/**
 * A03: whether a whole used stretch [fromMs, toMs) is confirmed as the same physical item.
 * A mark on 5–6 s cannot prove 5–7 s. Only bindings for the same itemId whose union covers the entire stretch
 * count; an overlapping stretch bound to a different item conflicts, and an uncovered or unknown stretch is not
 * 'same item'. Intervals are left-closed, right-open; a binding [a,b) covers [x,y) when a <= x and b >= y.
 * @param {Record<string, unknown>} byAsset all bindings for one asset, keyed by "start:end" (ms)
 * @param {number} fromMs @param {number} toMs
 * @returns {{ verdict: 'confirmed' | 'conflict' | 'unknown', itemId?: string, coveredMs?: number }}
 */
export function confirmInterval(byAsset, fromMs, toMs) {
  const a = Number(fromMs), b = Number(toMs);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return { verdict: 'unknown' };
  /** @type {Record<string, Array<[number, number]>>} */
  const grouped = {};
  /** @type {Set<string>} */
  const overlappingItems = new Set();
  for (const [key, raw] of Object.entries(byAsset ?? {})) {
    const p = key.split(':').map(Number);
    if (p.length !== 2 || p.some((n) => !Number.isFinite(n))) continue;
    const itemId = (/** @type {any} */ (raw))?.itemId;
    if (typeof itemId !== 'string' || !itemId) continue;
    (grouped[itemId] ??= []).push([p[0], p[1]]);
    /* left-closed right-open overlap with the stretch being asked about */
    if (p[0] < b && p[1] > a) overlappingItems.add(itemId);
  }
  /* two different items claiming the same stretch is a conflict, never a confirmation */
  if (overlappingItems.size > 1) return { verdict: 'conflict' };

  /* the only item touching the stretch must cover it wholly by the union of its bindings */
  for (const itemId of overlappingItems) {
    const sorted = grouped[itemId].slice().sort((x, y) => x[0] - y[0]);
    let reach = -Infinity;
    for (const [s, e] of sorted) {
      if (s > reach) reach = e;
      else reach = Math.max(reach, e);
      if (reach >= b && sorted[0][0] <= a) return { verdict: 'confirmed', itemId, coveredMs: b - a };
      if (reach >= b) break;
    }
  }
  return { verdict: 'unknown' };
}

/**
 * Apply human labels and item bindings to a machine index without changing where a boundary came from.
 * A sampled still with a content label stays `sampled`; it is searchable because a person confirmed it, not
 * because a cut was detected. @param {string} root @param {any} index @param {Record<string, any>} labels @param {any} items
 */
export function decorateShots(root, index, labels, items) {
  const bindings = items?.[index.assetId] ?? {};
  return (index.shots ?? []).map((/** @type {any} */ s) => {
    const raw = labels[s.id];
    const label = raw && typeof raw === 'object' ? raw.manual : raw;
    const binding = bindings[s.sourceMs?.join(':')] ?? bindings[''];
    /* cut/detected/sampled is the detector's fact and is never rewritten by a label */
    const decorated = {
      ...s,
      ...(label ? { manual: label, proof: 'human-verified' } : {}),
      ...(binding && !s.itemId ? { itemId: binding.itemId, itemRelation: binding.relation, itemProof: binding.proof } : {}),
    };
    /* an explicit item binding wins over a stale machine itemId only when the person confirmed it */
    if (binding && binding.proof === 'user-confirmed' && s.itemId && s.itemId !== binding.itemId) {
      decorated.itemId = binding.itemId;
      decorated.itemRelation = binding.relation;
      decorated.itemProof = binding.proof;
    }
    return decorated;
  });
}

/** @param {any[]} hits */
const dedupe = (hits) => {
  const seen = new Set();
  return hits.filter((h) => {
    const key = `${h.kind}:${h.assetId ?? ''}:${(h.sourceMs ?? []).join(':')}:${h.text ?? h.id ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * Search every registered index in a project. Words and pictures are collected independently, so a query can
 * return only spoken lines when no picture index exists, and vice versa. `cacheKey`/`wordsKey` are optional
 * compatibility filters: when both are given the old single-index behaviour is preserved.
 * @param {string} root
 * @param {{ query: string, itemId?: string, scope?: string, offset?: number, limit?: number,
 *          includeSampled?: boolean, cacheKey?: string, wordsKey?: string, detect?: (root: string, body: any) => Promise<any> }} ask
 */
export async function projectSearch(root, ask) {
  const query = String(ask.query ?? '').trim();
  const terms = expandQuery(query);
  const offset = Math.max(0, Math.floor(Number(ask.offset) || 0));
  const limit = Math.min(200, Math.max(1, Math.floor(Number(ask.limit) || 50)));
  const cat = await catalogOf(root);
  const labels = (await readJson(root, LABELS)) ?? {};
  const items = await itemsOf(root);
  const readCache = async (/** @type {string} */ key) => {
    if (!key) return null;
    const safe = key.replace(/[^a-f0-9]/gi, '').slice(0, 64);
    if (!safe) return null;
    try { return JSON.parse(await readFile(join(root, '.bobbyfilm', 'analysis-cache', `${safe}.json`), 'utf8')); }
    catch { return null; }
  };

  /* Two independent read paths. In compatibility mode an explicit wordsKey selects speech and an explicit
     cacheKey selects pictures, exactly as the first batch did; otherwise both come from the project catalog. */
  let speechEntries = cat.entries.filter((/** @type {any} */ e) => e.kind === 'speech');
  let pictureEntries = cat.entries.filter((/** @type {any} */ e) => e.kind === 'shots');
  if (ask.wordsKey) speechEntries = [{ rel: '', cacheKey: ask.wordsKey, kind: 'speech' }];
  if (ask.cacheKey) pictureEntries = [{ rel: '', cacheKey: ask.cacheKey, kind: 'shots' }];
  if (ask.scope) {
    const inScope = (/** @type {any} */ e) => e.rel === ask.scope || e.rel.startsWith(`${ask.scope}/`);
    if (!ask.wordsKey) speechEntries = speechEntries.filter(inScope);
    if (!ask.cacheKey) pictureEntries = pictureEntries.filter(inScope);
  }

  const speech = [];
  const picture = [];
  for (const entry of speechEntries) {
    const index = await readCache(entry.cacheKey);
    if (!index) continue;
    for (const term of terms) for (const hit of speechHits(index, term)) speech.push({ ...hit, rel: entry.rel });
  }
  for (const entry of pictureEntries) {
    const index = await readCache(entry.cacheKey);
    if (!index) continue;
    const shots = decorateShots(root, index, labels, items);
    for (const term of terms) {
      for (const hit of pictureHits({ shots }, {
        query: term,
        ...(ask.itemId ? { itemId: ask.itemId } : {}),
        includeSampled: ask.includeSampled === true,
      })) picture.push({ ...hit, rel: entry.rel });
    }
  }
  const allSpeech = dedupe(speech);
  const allPicture = dedupe(picture);
  return {
    query,
    appliedTerms: terms,
    speech: allSpeech.slice(offset, offset + limit),
    picture: allPicture.slice(offset, offset + limit),
    total: { speech: allSpeech.length, picture: allPicture.length },
    offset,
    limit,
    indexed: speechEntries.length + pictureEntries.length,
  };
}
