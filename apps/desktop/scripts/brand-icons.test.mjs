import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Data, Resource } from 'resedit';

const file = path => readFileSync(new URL('../' + path, import.meta.url));
function png(data, size) {
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16),size);
  assert.equal(data.readUInt32BE(20),size);
  assert.equal(data[25],6, 'use RGBA, including the transparent corners');
}

test('Windows executable, installer and alternate shell use the same multi-resolution icon', () => {
  const ico = file('build/icon.ico');
  assert.ok(ico.equals(file('../../icons/icon.ico')));
  // Same path through the PE resource writer as release.mjs, entirely in memory.
  const images = Data.IconFile.from(ico).icons.map(item => item.data);
  assert.deepEqual(images.map(i => i.width), [16,20,24,28,32,40,48,64,96,128,256]);
  assert.ok(images.every(i => i.width === i.height && i.bitCount === 32));
  const entries = [];
  Resource.IconGroupEntry.replaceIconsForResource(entries, 1, 1033, images);
  assert.equal(entries.length,images.length+1);
  png(file('build/icon.png'),512);
  assert.ok(file('build/icon.png').equals(file('../../icons/icon.png')));
  png(file('../../icons/32x32.png'),32);
  png(file('../../icons/128x128.png'),128);
  const tray = file('src/tray-black.png');
  png(tray,32);
  png(file('src/tray-white.png'),32);
  assert.ok(!tray.equals(file('src/tray-white.png')));
});

test('ICNS containers include regular and high-density icon families', () => {
  const map = {icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512};
  for (const name of ['icon','icon-dev']) {
    const data = file('build/' + name + '.icns');
    assert.equal(data.toString('ascii',0,4),'icns');
    assert.equal(data.readUInt32BE(4),data.length);
    const seen = new Set();
    for (let offset = 8; offset<data.length;) {
      const type = data.toString('ascii',offset,offset+4);
      const length = data.readUInt32BE(offset+4);
      assert.ok(length>8 && offset+length<=data.length);
      png(data.subarray(offset+8,offset+length),map[type]);
      seen.add(type);
      offset += length;
    }
    assert.deepEqual(seen,new Set(Object.keys(map)));
  }
});

test('desktop and web favicons stay aligned with the repository mark', () => {
  const text = path => file(path).toString().replaceAll('\r\n','\n').trim();
  const mark = text('../../docs/brand-mark.svg');
  for (const base of ['shell/', '../../packages/bobbyfilm/editor/ui/']) {
    assert.equal(text(base+'brand.svg'),mark);
    assert.match(text(base+'index.html'),/rel="icon"[^>]+href="\.\/brand\.svg"/);
  }
  for (const [,shape] of mark.matchAll(/<path fill="[^"]+" d="([^"]+)"/g)) {
    for (const path of ['src/boot.html','../../docs/logo-light.svg','../../docs/logo-dark.svg',
      '../../packages/bobbyfilm/editor/ui/src/lib/provider-marks.ts']) {
      assert.ok(text(path).includes(shape),path);
    }
  }
});
