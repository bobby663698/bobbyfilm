/**
 * Where a build looks for updates (release.mjs): the download domain's address plus the platform and chip, the folder
 * that holds latest.yml (stable) / beta.yml (beta) and the files those name. No Electron or build step here, so a test
 * can read it.
 */

/** An address like https://dl.example.com/desktop (a placeholder such as https://<download-domain>/desktop is not one). */
export function isFeedUrl(url) {
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?(\/[^<>\s]*)?$/i.test(url);
}

/**
 * @param {{ product: { desktop?: { updates?: unknown } }, env?: Record<string, string | undefined>, file: string, official: boolean }} options
 * `file`: the product file's name, for the message. A build of this source (not official) may have no feed: it never
 * looks for updates. An official build never goes without one.
 */
export function updatesUrl({ product, env = process.env, file, official }) {
  const asked = (env.BOBBYFILM_UPDATES_URL ?? '').trim().replace(/\/+$/, '');
  const updates = asked || (typeof product.desktop?.updates === 'string' ? product.desktop.updates.trim().replace(/\/+$/, '') : '');
  if (updates && !isFeedUrl(updates)) {
    throw new Error(`the update feed "${updates}" is not an http(s) address: set desktop.updates in ${file} or BOBBYFILM_UPDATES_URL`);
  }
  if (official && !updates) {
    throw new Error(`an official build needs an update feed: set desktop.updates in ${file} or BOBBYFILM_UPDATES_URL`);
  }
  return updates;
}

/** The feed folder for this platform and chip, or null: the app never looks for updates. */
export function feedOf(updates, { win, arch }) {
  return updates ? `${updates}/${win ? 'win' : 'mac'}/${arch}` : null;
}
