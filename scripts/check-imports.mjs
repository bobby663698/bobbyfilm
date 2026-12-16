#!/usr/bin/env node
/**
 * Every local name a module imports from its own `.mjs` neighbours must actually be exported by that neighbour.
 * The v1.0.0 black-screen bug was main.mjs calling `tabs.offSidebar` while the packaged tabs.mjs had no such
 * method; a renamed/removed export in a neighbour is the same class of bug. This parses every `.mjs` under
 * apps/desktop/src (and any file named on the command line) with the real TypeScript parser and checks each
 * `import { name as alias } from './x.mjs'` against the module's `export` statements, following `export * from`.
 *
 *   node scripts/check-imports.mjs
 *   node scripts/check-imports.mjs apps/desktop/src/main.mjs
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../packages/bobbyfilm/node_modules/typescript/lib/typescript.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIRS = [
  'apps/desktop/src',
  'packages/bobbyfilm/src',
  'packages/bobbyfilm/editor/server',
  'scripts',
];

/** @param {string} dir @param {string[]} out */
function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const full = resolve(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (name.endsWith('.mjs')) out.push(full);
  }
}

/**
 * The names a module exports, following `export * from`.
 * @param {string} file
 * @param {Set<string>} [seen]
 * @returns {Set<string>}
 */
function exportsOf(file, seen = new Set()) {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Set();
  const starTargets = [];
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt)) { names.add('default'); continue; }
    if (ts.isExportDeclaration(stmt)) {
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) names.add(el.name.text);
      } else if (stmt.moduleSpecifier) {
        starTargets.push(stmt.moduleSpecifier.text);
      }
      continue;
    }
    const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const isExport = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!isExport) continue;
    if (mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) { names.add('default'); continue; }
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) if (d.name && ts.isIdentifier(d.name)) names.add(d.name.text);
    } else if (stmt.name && ts.isIdentifier(stmt.name)) {
      names.add(stmt.name.text);
    }
  }
  for (const spec of starTargets) {
    const target = resolve(dirname(file), spec);
    if (!existsSync(target)) continue;
    for (const n of exportsOf(target, seen)) names.add(n);
  }
  return names;
}

/** @param {string} from @param {string} spec */
function moduleFile(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of ['.mjs', '.js', '.ts', '.mts', '.cjs']) if (existsSync(base + ext)) return base + ext;
  return base;
}

const args = process.argv.slice(2).map((p) => resolve(ROOT, p));
const files = args.length ? args : (() => {
  const list = [];
  for (const dir of SRC_DIRS) walk(resolve(ROOT, dir), list);
  return list;
})();
const problems = [];
let checked = 0;

for (const file of files) {
  if (!existsSync(file)) { problems.push(`file not found: ${file}`); continue; }
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    const target = moduleFile(file, spec);
    if (!target || !existsSync(target)) {
      problems.push(`${file.replace(ROOT + '\\', '').replace(ROOT + '/', '')} imports '${spec}' but the file does not exist`);
      continue;
    }
    /* a file outside the repo's own sources (node_modules, a vendored bundle) is not a repo export to check */
    if (/[\\/]node_modules[\\/]/.test(target)) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    const names = [];
    if (clause.name) names.push('default');
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) names.push((el.propertyName ?? el.name).text);
    }
    if (!names.length) continue;
    const exports = exportsOf(target);
    const missing = names.filter((n) => !exports.has(n));
    checked += names.length;
    for (const m of missing) {
      const rel = (p) => p.replace(ROOT + '\\', '').replace(ROOT + '/', '');
      problems.push(`${rel(file)} imports ${m} from '${spec}' but ${rel(target)} does not export it`);
    }
  }
}

if (problems.length) {
  for (const p of problems) console.error(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log(`imports: ${checked} local named imports across ${files.length} files all exported`);
}
