import { cpSync, readdirSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';

// A local Chromium cache may already contain diagnostics naming projects on the build machine.
const isLog = file => /\.log(?:\.\d+)?$/i.test(basename(file));

export function copyRuntime(from, to) {
  cpSync(from, to, { recursive: true, filter: file => !isLog(file) });
}

export function checkRuntime(root) {
  if (!existsSync(root)) return;
  const log = readdirSync(root, {recursive: true}).find(isLog);
  if (log) throw new Error('Runtime contains a diagnostic log: ' + join(root, log));
}
