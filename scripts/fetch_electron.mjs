// 下载 Electron Windows 运行时到 pnpm 的 electron 包内
// 用法: node scripts/fetch_electron.mjs
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PNPM = resolve(ROOT, 'node_modules/.pnpm');
const dir = readdirSync(PNPM).find(d => d.startsWith('electron@'));
if (!dir) throw new Error('先执行 corepack pnpm install');

const pkg = resolve(PNPM, dir, 'node_modules/electron');
const r = spawnSync(process.execPath, ['install.js'], {
  cwd: pkg,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/' },
});
process.exit(r.status ?? 1);
