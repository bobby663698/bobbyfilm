/**
 * Generate the app, Windows setup/taskbar, macOS and tray images from docs/brand-mark.svg.
 * Uses the desktop's existing playwright-core and a local Chromium, without downloads.
 * Set PLAYWRIGHT_BROWSERS_PATH, or pass a local Chromium executable as the first argument.
 * For smaller, undithered PNGs use --sharp with an already installed sharp on NODE_PATH.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../../',import.meta.url));
const desktop = 'apps/desktop/';
const output = (file, data) => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
const mark = readFileSync(join(root, 'docs/brand-mark.svg'), 'utf8').replaceAll('\r\n', '\n');
const paths = [...mark.matchAll(/<path fill="[^"]+" d="([^"]+)"/g)].map(m=>m[1]);
if (paths.length !== 2) throw Error('The BobbyFilm mark must have two ribbons.');

// Optically open the cut at small sizes. Tray ink follows the OS theme, even if the editor has another theme.
function small(ink) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="${ink?'14 14 100 100':'0 0 128 128'}">
    ${ink ? '' : '<rect x="1" y="1" width="126" height="126" rx="28" fill="#09171b" stroke="#47696a" stroke-width="2"/>'}
    <path fill="${ink || '#56f1c5'}" d="M26 95V29Q26 19 36 19H69C88 19 99 29 99 44Q99 56 86 62L81 65L53 48Q48 45 48 51V81Z"/>
    <path fill="${ink || '#52dfff'}" d="M31 104L94 65Q106 71 106 84C106 99 93 109 74 109H40Q34 109 31 104Z"/>
  </svg>`;
}

function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  for (const [i, [size, png]] of frames.entries()) {
    const at = 6 + 16*i;
    header[at] = header[at+1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, at+4);
    header.writeUInt16LE(32, at+6);
    header.writeUInt32LE(png.length, at+8);
    header.writeUInt32LE(offset, at+12);
    offset += png.length;
  }
  return Buffer.concat([header, ...frames.map(([,png])=>png)]);
}

function icns(images) {
  const chunk = (type, data) => {
    const header = Buffer.alloc(8);
    header.write(type);
    header.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([header, data]);
  };
  const map = {icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512};
  return chunk('icns', Buffer.concat(Object.entries(map).map(([type, size]) => chunk(type, images.get(size)))));
}

const sharp = process.argv[2] === '--sharp' ? createRequire(import.meta.url)('sharp') : null;
const browser = sharp ? null : await chromium.launch({headless:true, executablePath:process.argv[2] || undefined, args:['--disable-background-networking']});
try {
  const page = await browser?.newPage();
  await page?.route('**/*', route => route.abort());
  const raster = async (source, size) => {
    if (sharp) return sharp(Buffer.from(source),{density:576}).resize(size).ensureAlpha().png({compressionLevel:9}).toBuffer();
    const png = await page.evaluate(async ([source, size]) => {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img,0,0,size,size);
      return canvas.toDataURL('image/png').split(',')[1];
    }, [source,size]);
    return Buffer.from(png,'base64');
  };
  const sizes = [16,20,24,28,32,40,48,64,96,128,256,512,1024];
  const images = new Map();
  for (const size of sizes) images.set(size, await raster(size<=24 ? small() : mark, size));
  const win = ico([...images].filter(([size])=>size<=256));
  const mac = icns(images);
  const dev = new Map();
  for (const size of [16,32,64,128,256,512,1024]) {
    const withBadge = mark.replace('</svg>','<circle cx="103" cy="103" r="20" fill="#ffab44" stroke="#09171b" stroke-width="6"/></svg>');
    dev.set(size, await raster(withBadge, size));
  }
  output(desktop+'build/icon.icns', mac);
  output(desktop+'build/icon-dev.icns', icns(dev));
  output(desktop+'build/icon-dev.png', dev.get(256));
  output(desktop+'build/logo-1024.png',images.get(1024));
  for (const base of ['icons/',desktop+'build/']) {
    output(base+'icon.ico', win);
    output(base+'icon.png', images.get(512));
  }
  for (const size of [32,128]) output(`icons/${size}x${size}.png`, images.get(size));
  output('.claude-plugin/icon.png',images.get(256));
  for (const [name,ink] of [['black','#081619'],['white','#ffffff']]) {
    output(desktop+'src/tray-'+name+'.png',await raster(small(ink),32));
  }
  for (const base of ['packages/bobbyfilm/editor/ui/',desktop+'shell/']) output(base+'brand.svg',mark);
  console.log('BobbyFilm: generated 11 Windows sizes, macOS and development ICNS, PNGs, tray themes and shell/editor SVGs.');
} finally {
  await browser?.close();
}
