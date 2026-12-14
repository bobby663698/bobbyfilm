// Copy the shipped templates into the local project library (works offline).
// Usage: node seed-projects.mjs [install dir]  (default: ../.. from this file)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ? resolve(process.argv[2]) : resolve(here, '..', '..');
const templates = join(root, 'resources', 'templates');
const dest = join(homedir(), 'Videos', 'BobbyFilm', 'Projects');
const force = process.argv.includes('--force');

if (!existsSync(templates)) {
  console.error(`No templates at: ${templates}`);
  process.exit(1);
}
mkdirSync(dest, { recursive: true });

let made = 0;
let kept = 0;
for (const entry of readdirSync(templates, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const src = join(templates, entry.name);
  const metaFile = join(src, 'meta.json');
  if (!existsSync(metaFile)) continue;
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  const target = join(dest, meta.name ?? entry.name);
  if (existsSync(target)) {
    if (!force) { kept += 1; continue; }
    rmSync(target, { recursive: true, force: true });
  }
  cpSync(src, target, { recursive: true });
  mkdirSync(join(target, '.bobbyfilm'), { recursive: true });
  made += 1;
}
console.log(`Library: ${dest}`);
console.log(`Added ${made}, kept ${kept}`);
