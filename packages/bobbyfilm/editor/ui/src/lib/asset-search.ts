/**
 * The library's unified search (batch 1 · 02 Assets): one query over every category the assets drawer can list,
 * narrowed by class (the seven kinds of the assets panel), by where a thing comes from (bobbyfilm's own, the
 * the upstream Community, or this computer) and by the person's favorites. What it returns is only what is listed; a
 * search writes nothing, so trying or cancelling a thing never touches a project.
 *
 * The seven classes the panel names: files, characters (voices now, the avatar selector comes with batch 2), brand
 * (the built-in brand kits: colour grades and palettes that can be tried, applied, dragged onto clips and undone),
 * music, stickers, effects and templates.
 * The voices and the person's own files are listed by their own panes (VoicesPane, the media pane), so a class with
 * nothing in the index shows no chip.
 */
import { TEXT_COMPONENT, bybobbyfilm, inLibrary, isClipMotion, type LibraryItem } from './library.ts';

/** A pack's key in the side bar's order and hidden list (lib/library-places `packKey`). */
const packKey = (group: string) => `pack:${group}`;

export type AssetClass = 'files' | 'characters' | 'brand' | 'music' | 'stickers' | 'effects' | 'templates';
/** In the order the panel shows them. */
export const ASSET_CLASSES: readonly AssetClass[] = ['files', 'characters', 'brand', 'music', 'stickers', 'effects', 'templates'];

/** Which of the library's categories each class holds. */
const CLASS_CATS: Readonly<Record<AssetClass, readonly string[]>> = {
  files: ['media'],
  characters: ['voice'],
  brand: ['brand'],
  music: ['music', 'sound'],
  stickers: ['sticker'],
  effects: ['filter', 'effect', 'transition'],
  templates: ['template', 'text'],
};

/** The class a category belongs to (none for the film's own panes: captions, covers). */
export function assetClassOf(cat: string): AssetClass | null {
  return ASSET_CLASSES.find((name) => CLASS_CATS[name].includes(cat)) ?? null;
}

/** Where a thing of the library comes from: bobbyfilm's own, or the the upstream Community's (`mine`: files of this computer). */
export type AssetSource = 'official' | 'community' | 'mine';
const SOURCE_ORDER: readonly AssetSource[] = ['official', 'community', 'mine'];
export const ASSET_SOURCES = SOURCE_ORDER;

/** A thing of the library: bobbyfilm's own unless someone else sent it (`by`). */
export const assetSourceOf = (item: Pick<LibraryItem, 'by'>): AssetSource =>
  (item.by && !bybobbyfilm(item.by) ? 'community' : 'official');

/** Whether a thing is found by a word: its name in any language, or its tags. */
export function matchesAsset(item: Pick<LibraryItem, 'name' | 'tags'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return Object.values(item.name).some((name) => name?.toLowerCase().includes(q))
    || (item.tags ?? []).some((tag) => tag.toLowerCase().includes(q));
}

/** A file of this computer (the person's own shelf), searched beside the library's things. */
export interface MineAsset { id: string; name: string; path: string }

export interface AssetSearch {
  query: string;
  /** files of this computer, listed under the `files` class and the `mine` source */
  mine?: readonly MineAsset[];
  /** one of the seven classes, or '' for all of them */
  category?: AssetClass | '';
  /** where a thing comes from, or '' for every source */
  source?: AssetSource | '';
  /** only the person's favorites */
  favorites?: boolean;
  /** the person's starred ids */
  favoriteIds?: readonly string[];
  /** the Community's packs and things added to the library */
  added?: readonly string[];
  /** packs taken out of the side bar */
  hidden?: readonly string[];
  /** things taken out of a pack (their right-click › delete) */
  removed?: readonly string[];
}

export interface AssetHits {
  /** the things found, narrowed by the class, source and favorites filters */
  items: LibraryItem[];
  /** how many of the found things are in each class, under the other filters on */
  classes: Partial<Record<AssetClass, number>>;
  /** how many of the found things are of each source, under the other filters on */
  sources: Partial<Record<AssetSource, number>>;
  /** how many of the found things are starred, under the class and source filters */
  favorites: number;
  /** the person's own files that match, under the class, source and favorites filters */
  mineItems: MineAsset[];
}

/** Whether the drawer's list would hold a thing at all: in the library, not a clip motion, not the "new line" action. */
function listed(item: LibraryItem, added: readonly string[], hidden: readonly string[], removed: readonly string[]): boolean {
  if (!assetClassOf(item.cat)) return false;
  if (isClipMotion(item)) return false;
  /* text motions go on a line of words from the Text inspector, and the new line is an action, not a thing to find */
  if (item.kind === 'textmotion' || item.id === TEXT_COMPONENT) return false;
  if (hidden.includes(packKey(item.group))) return false;
  if (!inLibrary(item, added)) return false;
  if (removed.includes(item.id)) return false;
  return true;
}

/**
 * Searches the library as one list. The counts beside each filter are worked out with the other filters on, so a
 * chip says how many things picking it would show.
 */
export function searchAssets(items: readonly LibraryItem[], search: AssetSearch): AssetHits {
  const added = search.added ?? [];
  const hidden = search.hidden ?? [];
  const removed = search.removed ?? [];
  const favoriteIds = new Set(search.favoriteIds ?? []);
  const category = search.category ?? '';
  const source = search.source ?? '';
  const onlyFavorites = Boolean(search.favorites);

  const found = items.filter((item) => listed(item, added, hidden, removed) && matchesAsset(item, search.query));
  const mine = (search.mine ?? []).filter((file) => matchesAsset({ name: { en: file.name }, tags: [] }, search.query));
  const classOk = (item: LibraryItem) => !category || assetClassOf(item.cat) === category;
  const sourceOk = (item: LibraryItem) => !source || assetSourceOf(item) === source;
  const favOk = (item: LibraryItem) => !onlyFavorites || favoriteIds.has(item.id);
  const mineClassOk = !category || category === 'files';
  const mineSourceOk = !source || source === 'mine';
  const mineFavOk = (file: MineAsset) => !onlyFavorites || favoriteIds.has(file.id);

  const classes: Partial<Record<AssetClass, number>> = {};
  const sources: Partial<Record<AssetSource, number>> = {};
  let favorites = 0;
  for (const item of found) {
    const name = assetClassOf(item.cat)!;
    if (sourceOk(item) && favOk(item)) classes[name] = (classes[name] ?? 0) + 1;
    if (classOk(item) && favOk(item)) sources[assetSourceOf(item)] = (sources[assetSourceOf(item)] ?? 0) + 1;
    if (classOk(item) && sourceOk(item) && favoriteIds.has(item.id)) favorites += 1;
  }
  for (const file of mine) {
    if (mineSourceOk && mineFavOk(file)) classes.files = (classes.files ?? 0) + 1;
    if (mineClassOk && mineFavOk(file)) sources.mine = (sources.mine ?? 0) + 1;
    if (mineClassOk && mineSourceOk && favoriteIds.has(file.id)) favorites += 1;
  }
  return {
    items: found.filter((item) => classOk(item) && sourceOk(item) && favOk(item)),
    classes,
    sources,
    favorites,
    mineItems: mine.filter((file) => mineClassOk && mineSourceOk && mineFavOk(file)),
  };
}

/** The sources there are things of, in the chips' order. */
export const assetSourcesIn = (sources: Partial<Record<AssetSource, number>>): AssetSource[] =>
  SOURCE_ORDER.filter((source) => (sources[source] ?? 0) > 0);

/** Runs `work` once for a key while a run of it is still going: two callers asking for the same search at the same
 *  moment share one request (F17), and once it has settled the next ask runs again. */
export function onceShared<T>(running: Map<string, Promise<T>>, key: string, work: () => Promise<T>): Promise<T> {
  const had = running.get(key);
  if (had) return had;
  let made: Promise<T>;
  try { made = Promise.resolve(work()); } catch (error) { made = Promise.reject(error); }
  let tracked: Promise<T>;
  tracked = made.finally(() => { if (running.get(key) === tracked) running.delete(key); });
  running.set(key, tracked);
  return tracked;
}
