#!/usr/bin/env node
// @ts-check
/** Read one file out of an Electron .asar archive and print occurrences of a marker, for built-package provenance. */
import { openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const [asarPath, member, marker] = process.argv.slice(2);
const fd = openSync(asarPath, 'r');
const head = Buffer.alloc(16);
readSync(fd, head, 0, 16, 0);
const jsonSize = head.readUInt32LE(8);
const raw = Buffer.alloc(jsonSize);
readSync(fd, raw, 0, jsonSize, 16);
const text = raw.toString('utf8').replace(/\0+$/, '');
const header = JSON.parse(text.slice(0, text.lastIndexOf('}') + 1));
const base = 16 + head.readUInt32LE(4);
let node = header;
for (const part of member.split('/')) node = node?.files?.[part];
if (!node) { console.log('MISSING', member); process.exit(2); }
if (node.unpacked) {
  const content = readFileSync(join(dirname(asarPath), `${basename(asarPath)}.unpacked`, member), 'utf8');
  console.log(JSON.stringify({ member, size: content.length, unpacked: true, marker,
    occurrences: marker ? (content.match(new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length : null }));
  process.exit(0);
}
if (typeof node.offset !== 'string') { console.log('MISSING', member); process.exit(2); }
const body = Buffer.alloc(Number(node.size));
readSync(fd, body, 0, Number(node.size), base + Number(node.offset));
closeSync(fd);
const content = body.toString('utf8');
console.log(JSON.stringify({ member, size: node.size, marker, occurrences: marker ? (content.match(new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length : null }));
