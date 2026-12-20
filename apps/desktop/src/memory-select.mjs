// @ts-check
/**
 * Pick the preferences a single request may carry. Every condition is checked here, in the main process: what the
 * page shows is only a preview, never the authority. A missing or ambiguous identity, switch, project, target or
 * task yields zero entries. Nothing is inferred from model text or from a conversation transcript.
 */
export const PREVIEW_LIMIT = 8;
export const PREVIEW_CHARS = 1200;
const PRIORITY = /** @type {const} */ (['override', 'project', 'profile', 'general']);

/**
 * @param {{
 *   ownerId?: string, enabled?: boolean, projectId?: string, profileId?: string, target?: string,
 *   allowedTargets?: Record<string, { allowed?: boolean }>, task?: string,
 *   override?: Record<string, string>, entries?: any[], appliesTo?: Record<string, string>,
 *   limit?: number, maxChars?: number,
 * }} input
 */
export function selectMemory(input) {
  const empty = { entries: [], skipped: [], chars: 0, generation: null, reasons: [] };
  const ownerId = typeof input.ownerId === 'string' ? input.ownerId : '';
  if (!ownerId || input.enabled !== true) return { ...empty, reasons: ['disabled'] };
  const projectId = typeof input.projectId === 'string' ? input.projectId : '';
  if (!projectId) return { ...empty, reasons: ['no-project'] };
  const target = typeof input.target === 'string' ? input.target : '';
  if (!target) return { ...empty, reasons: ['no-target'] };
  const allowed = input.allowedTargets?.[target];
  if (!allowed || allowed.allowed !== true) return { ...empty, reasons: ['target-not-allowed'] };
  const task = typeof input.task === 'string' && input.task.trim() ? input.task.trim() : '';
  if (!task) return { ...empty, reasons: ['no-task'] };
  const profileId = input.profileId ?? '';

  /** @type {Map<string, any>} */
  const winner = new Map();
  const skipped = [];
  for (const raw of Array.isArray(input.entries) ? input.entries : []) {
    if (!raw || typeof raw !== 'object' || raw.enabled === false) { skipped.push({ id: raw?.id ?? '', why: 'disabled' }); continue; }
    if (!raw.confirmedAt || Number(raw.confirmedAt) <= 0) { skipped.push({ id: raw.id, why: 'unconfirmed' }); continue; }
    /* captions, transcripts and model text are content to analyse, never a source of remembered preferences */
    if (raw.sourceKind && raw.sourceKind !== 'user' && raw.sourceKind !== 'settings') { skipped.push({ id: raw.id, why: 'source' }); continue; }
    const kinds = Array.isArray(raw.taskKinds) ? raw.taskKinds : [];
    if (kinds.length && !kinds.includes(task) && !kinds.includes('all')) { skipped.push({ id: raw.id, why: 'task' }); continue; }
    const scope = raw.scope;
    if (scope === 'project' && raw.scopeId !== projectId) { skipped.push({ id: raw.id, why: 'other-project' }); continue; }
    if (scope === 'profile' && (!profileId || raw.scopeId !== profileId)) { skipped.push({ id: raw.id, why: 'other-profile' }); continue; }
    if (scope !== 'project' && scope !== 'profile' && scope !== 'general') { skipped.push({ id: raw.id, why: 'scope' }); continue; }
    /* conditions and exceptions: unknown required condition or a matching exception keeps the entry out */
    const applies = raw.appliesTo && typeof raw.appliesTo === 'object' ? raw.appliesTo : {};
    const context = { task, ...(input.appliesTo ?? {}) };
    let matched = true;
    /* A required condition with no value in this turn is not satisfied: the entry must not be carried. */
    for (const [k, v] of Object.entries(applies)) if (context[k] === undefined || context[k] !== v) { matched = false; break; }
    if (!matched) { skipped.push({ id: raw.id, why: 'conditions' }); continue; }
    if (Array.isArray(raw.exceptions) && raw.exceptions.some((x) => typeof x === 'string' && context[x] !== undefined)) { skipped.push({ id: raw.id, why: 'exception' }); continue; }
    const key = String(raw.key ?? '');
    if (!key) { skipped.push({ id: raw.id, why: 'bad-entry' }); continue; }
    const current = winner.get(key);
    const rank = PRIORITY.indexOf(scope);
    if (!current || rank < current.rank) winner.set(key, { entry: raw, rank, scope });
    else skipped.push({ id: raw.id, why: 'lower-priority' });
  }

  /* an explicit per-turn override wins for its key, even over a project entry; the original stays as it was */
  const override = input.override && typeof input.override === 'object' ? input.override : {};
  for (const [key, value] of Object.entries(override)) {
    if (typeof value !== 'string' || !winner.has(key)) continue;
    const held = winner.get(key);
    winner.set(key, { ...held, override: value });
  }

  const limit = Number.isInteger(input.limit) && input.limit > 0 ? Math.min(input.limit, 64) : PREVIEW_LIMIT;
  const budget = Number.isFinite(input.maxChars) && input.maxChars > 0 ? Math.min(input.maxChars, 8000) : PREVIEW_CHARS;
  const ordered = [...winner.values()].sort((a, b) => a.rank - b.rank || String(a.entry.id).localeCompare(String(b.entry.id)));
  const entries = [];
  let chars = 0;
  for (const item of ordered) {
    const text = typeof item.entry.text === 'string' && item.entry.text ? item.entry.text : `${item.entry.key}: ${item.entry.value}`;
    /* a whole entry is dropped when it does not fit: never cut a sentence or a negation in half */
    if (entries.length >= limit || chars + text.length > budget) { skipped.push({ id: item.entry.id, why: 'budget' }); continue; }
    entries.push({ id: item.entry.id, revision: Number(item.entry.revision) || 1, scope: item.scope, key: item.entry.key, text, value: item.entry.value, ...(item.override !== undefined ? { override: item.override } : {}) });
    chars += text.length;
  }
  return { entries, skipped, chars, generation: null, reasons: [] };
}

/** The first line of the block the app puts before the user's words. Logs and archives strip everything up to
 * the blank line after it: a confirmed preference is context for the model, never a line in a saved request. */
export const MEMORY_BLOCK_PREFIX = 'User-confirmed preferences from this app, for this request only.';

/** The block appended to a normal send. The user's own words always come after it. */
export function memoryBlock(result) {
  if (!result?.entries?.length) return '';
  const lines = result.entries.map((e) => `- ${e.text}${e.override !== undefined ? ` (this turn: ${e.override})` : ''}`);
  return `${MEMORY_BLOCK_PREFIX} The user's message below takes priority.\n${lines.join('\n')}`;
}

/** What may be written to a request log or archive: the user's own words, without an injected preference block. */
export function withoutMemoryBlock(text) {
  if (typeof text !== 'string' || !text.startsWith(MEMORY_BLOCK_PREFIX)) return text;
  const cut = text.indexOf('\n\n');
  return cut < 0 ? '' : text.slice(cut + 2);
}
