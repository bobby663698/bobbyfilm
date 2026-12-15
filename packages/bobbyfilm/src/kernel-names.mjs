// @ts-check
/**
 * BobbyFilm's public names for the code of a plugin someone made, as its own plugins have them: imported first by the
 * plugin host (bobbyfilm/server/plugin-host-main.mjs), by an action run apart (action-run.mjs) and by every Node a plugin
 * starts (bobbyfilm/server/plugin-host.mjs programBin: its `node` imports this), so `bobbyfilm`, `bobbyfilm/…` and
 * `@bobbyfilm/<library>[/…]` there are the BobbyFilm running it, never a copy the plugin brings and never nothing
 * (internal/plugin-spec.md §17.3; VS Code gives its extensions `vscode` so). Names only: what such code does with them
 * it could do anyway, once the person let it run.
 *
 *   bobbyfilm, bobbyfilm/…        the kernel's package by its own exports (package.json), as a file of it resolves them
 *   @bobbyfilm/<name>[/…]        the library or plugin that comes with BobbyFilm (plugins-dir.mjs) whose package.json is
 *                               named so (`@bobbyfilm/film`), by its exports; any other such name as the code's own
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginsDir } from './plugins-dir.mjs';

/** A file of the kernel's package: a package's own name resolves inside it, by its exports. */
const KERNEL = new URL('../package.json', import.meta.url).href;

/** @type {Map<string, string | null>} a library's package.json by its name, once looked for */
const libraries = new Map();

/** The package.json of what comes with BobbyFilm by that name (`@bobbyfilm/film`), or null. @param {string} name */
function libraryOf(name) {
  if (libraries.has(name)) return libraries.get(name) ?? null;
  const file = join(pluginsDir(), name.slice('@bobbyfilm/'.length), 'package.json');
  let found = null;
  try { if (JSON.parse(readFileSync(file, 'utf8')).name === name) found = pathToFileURL(file).href; } catch { /* none so named */ }
  libraries.set(name, found);
  return found;
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'bobbyfilm' || specifier.startsWith('bobbyfilm/')) return next(specifier, { ...context, parentURL: KERNEL });
    const library = /^@bobbyfilm\/[^/]+/.exec(specifier)?.[0];
    const parentURL = library ? libraryOf(library) : null;
    return parentURL ? next(specifier, { ...context, parentURL }) : next(specifier, context);
  },
});
