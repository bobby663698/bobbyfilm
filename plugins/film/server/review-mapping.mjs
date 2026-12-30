// @ts-check
/**
 * P06 回到时间线（任务书 4.1）：把成片上的问题时间映射回工程时间。只在本报告仍描述当前工程版本、
 * 且导出方式可映射时允许跳转；版本不符或多段拼接时只播放成片，标明"当前工程已变化"，绝不把旧报告的
 * 秒数直接套到新工程上。纯函数，无副作用。
 */
/**
 * @param {{ reportRev?: string | null, projectRev?: string | null,
 *          range?: [number, number] | null, ranges?: unknown[] | null }} input
 */
export function timeMapping({ reportRev = null, projectRev = null, range = null, ranges = null } = {}) {
  const versionMatches = Boolean(reportRev) && reportRev === projectRev;
  const multi = Array.isArray(ranges) && ranges.length > 0;
  const single = Array.isArray(range) && range.length === 2 && Number.isFinite(Number(range[0])) && Number(range[0]) >= 0;
  if (!versionMatches) {
    return { canJump: false, reason: 'version-changed', exportType: multi ? 'joined' : single ? 'range' : 'full', offsetMs: null };
  }
  if (multi) {
    return { canJump: false, reason: 'joined-no-map', exportType: 'joined', offsetMs: null };
  }
  const offsetMs = single ? Math.round(Number(range[0]) * 1000) : 0;
  return { canJump: true, reason: 'ok', exportType: single ? 'range' : 'full', offsetMs };
}

/** 成片毫秒 → 工程毫秒；不可映射时返回 null。 */
export function toProjectMs(/** @type {any} */ map, /** @type {number} */ filmMs) {
  if (!map || !map.canJump || map.offsetMs == null) return null;
  return Math.max(0, Math.round(Number(filmMs) || 0) + map.offsetMs);
}
