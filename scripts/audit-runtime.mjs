import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Audits what the app leaves behind: the timers it starts, the temporary folders it makes, and the files it reads
 * whole. A leak in any of them shows up here before it shows up as a machine that fills up over weeks.
 *
 *   node scripts/audit-runtime.mjs [root]
 */
const root = process.argv[2] ?? 'D:/bobbyfilm';
const dirs = ['apps/desktop/src', 'packages/bobbyfilm/src', 'packages/bobbyfilm/editor/server'];

const files = [];
for (const d of dirs) {
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.mjs') && !name.includes('.test.')) files.push(p);
    }
  };
  walk(join(root, d));
}

const problems = [];
const counts = { timers: 0, temporaries: 0, wholeReads: 0 };

/* The plugin host's watchdog runs in a process of its own (plugin-host-main.mjs starts it): a timer there ends with
   the process, so it is not something to stop. */
const exempt = /plugin-host-watchdog\.mjs$/;

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const rel = relative(root, file).replace(/\\/g, '/');

  lines.forEach((line, i) => {
    /* a timer that is not unref'd and has no way to be stopped keeps the app alive and runs on */
    if (/setInterval\(/.test(line) && !/import/.test(line)) {
      /* unref'd is said within the next few lines (the timer is often kept in a variable first) */
      const around = lines.slice(i, i + 8).join('\n');
      const unref = /unref/.test(around);
      const clear = /clearInterval/.test(text);
      if (!unref && !clear && !exempt.test(file)) problems.push(`${rel}:${i + 1} a timer that is never stopped`);
      counts.timers += 1;
    }
    /* a temporary folder that is made and never removed fills the disk over time */
    if (/mkdtemp/.test(line) && !/import/.test(line)) {
      const m = /(?:const|let|var)\s+(\w+)\s*=.*mkdtemp/.exec(line);
      const name = m?.[1];
      const removed = name
        ? new RegExp(`\\b${name}\\b[^\\n]*\\brm\\w*\\(|\\brm\\w*\\([^)]*\\b${name}\\b`).test(text)
        : /rmSync|rm\(/.test(text);
      if (!removed) problems.push(`${rel}:${i + 1} a temporary folder that is never removed`);
      counts.temporaries += 1;
    }
    /* a file read whole when it is big enough to matter: the read holds it in memory all at once */
    if (/readFileSync\(/.test(line) && !/size:/.test(line) && !/import/.test(line)) {
      const big = /\.(mp4|mov|mkv|webm|wav|mp3|png|jpe?g|zip|asar)\b/i.test(line);
      if (big) problems.push(`${rel}:${i + 1} a media file is read whole into memory`);
      counts.wholeReads += 1;
    }
  });
}

console.log(`audited ${files.length} files`);
console.log(`  timers started:        ${counts.timers}`);
console.log(`  temporary folders:     ${counts.temporaries}`);
console.log(`  whole file reads:      ${counts.wholeReads}`);
console.log();
if (!problems.length) {
  console.log('nothing left behind: every timer can be stopped, every temporary folder is removed, no media file is read whole');
} else {
  console.log(`${problems.length} to look at:`);
  for (const p of problems) console.log('  ', p);
  process.exitCode = 1;
}
