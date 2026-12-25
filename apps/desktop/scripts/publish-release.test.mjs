import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { channelPlace, publishRelease } from './publish-release.mjs';

const sha = (text) => createHash('sha512').update(text).digest('base64');
const feed = (version, files) => `version: ${version}\nfiles:\n${files.map(([name, text]) => `  - url: ${name}\n    sha512: ${sha(text)}\n    size: ${Buffer.byteLength(text)}\n`).join('')}path: ${files[0][0]}\nsha512: ${sha(files[0][1])}\nreleaseDate: '2026-11-20T00:42:29.025Z'\n`;

/* a release folder as the workflow gathers it */
function releaseFolder(version, change = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'publish-release-'));
  const files = {
    [`BobbyFilm-${version}-arm64-mac.zip`]: `arm zip ${version}`, 'BobbyFilm-arm64.dmg': `arm dmg ${version}`,
    'bobbyfilm-Setup-x64.exe': `exe ${version}`, 'bobbyfilm-Setup-x64.exe.blockmap': `map ${version}`, 'bobbyfilm.AppImage': `appimage ${version}`,
  };
  const feeds = {
    'latest-mac-arm64.yml': feed(version, [[`BobbyFilm-${version}-arm64-mac.zip`, files[`BobbyFilm-${version}-arm64-mac.zip`]], ['BobbyFilm-arm64.dmg', files['BobbyFilm-arm64.dmg']]]),
    'latest-win-x64.yml': feed(version, [['bobbyfilm-Setup-x64.exe', files['bobbyfilm-Setup-x64.exe']]]),
    'latest-linux-x64.yml': feed(version, [['bobbyfilm.AppImage', files['bobbyfilm.AppImage']]]),
  };
  for (const [name, text] of Object.entries({ ...files, ...feeds, ...change })) if (text !== null) writeFileSync(join(dir, name), text);
  return dir;
}

/* the bucket as the scripts use it, in memory */
function memoryBucket() {
  const objects = new Map();
  const entry = (text) => ({ text, size: Buffer.byteLength(text), sha512: sha(text) });
  return {
    name: 'test-downloads', objects,
    head: (key) => { const o = objects.get(key); return o ? { size: o.size, sha512: o.sha512 } : null; },
    text: (key) => objects.get(key)?.text ?? null,
    copy: (from, to) => {
      const o = objects.get(from);
      if (!o) throw new Error(`no ${from}`);
      objects.set(to, { ...o });
    },
    /* what upload-release.mjs left: every file of the release under desktop/<version>/, release.json last */
    upload(folder, version) {
      const names = readdirSync(folder).filter((n) => /\.(dmg|zip|exe|deb|AppImage|blockmap|yml)$/.test(n)).sort();
      for (const name of names) objects.set(`desktop/${version}/${name}`, entry(readFileSync(join(folder, name), 'utf8')));
      const files = names.map((name) => ({ name, size: objects.get(`desktop/${version}/${name}`).size, sha512: objects.get(`desktop/${version}/${name}`).sha512 }));
      objects.set(`desktop/${version}/release.json`, entry(JSON.stringify({ version, uploadedAt: '2026-11-20T00:42:29.025Z', files })));
    },
  };
}

test('a channel is moved by copies inside the bucket: the feed\'s files first, the channel feed last', async () => {
  const bucket = memoryBucket();
  bucket.upload(releaseFolder('0.4.2'), '0.4.2');
  const order = [];
  const copy = bucket.copy;
  bucket.copy = (from, to) => { order.push([from, to]); return copy(from, to); };
  const quiet = () => {};
  const result = await publishRelease('0.4.2', { channel: 'beta', bucket, log: quiet });
  assert.deepEqual(result.targets.map((t) => t.feed), ['desktop/mac/arm64/beta-mac.yml', 'desktop/win/x64/beta.yml', 'desktop/linux/x64/beta-linux.yml']);
  for (const target of result.targets) {
    const last = order.filter(([, to]) => to.startsWith(target.feed.replace(/\/[^/]+$/, '/'))).at(-1);
    assert.equal(last[1], target.feed, `${target.target}: the feed goes last`);
  }
  /* the feed names the files beside it, and the block map the updater downloads is there too */
  assert.equal(bucket.objects.get('desktop/win/x64/beta.yml').text, bucket.objects.get('desktop/0.4.2/latest-win-x64.yml').text);
  assert.equal(bucket.objects.get('desktop/win/x64/bobbyfilm-Setup-x64.exe').text, 'exe 0.4.2');
  assert.equal(bucket.objects.get('desktop/win/x64/bobbyfilm-Setup-x64.exe.blockmap').text, 'map 0.4.2');
  assert.equal(bucket.objects.get('desktop/mac/arm64/BobbyFilm-0.4.2-arm64-mac.zip').text, 'arm zip 0.4.2');
  assert.equal(bucket.objects.get('desktop/mac/arm64/BobbyFilm-arm64.dmg').text, 'arm dmg 0.4.2');
  /* nothing of the stable channel was touched */
  assert.equal(bucket.head('desktop/win/x64/latest.yml'), null);

  /* the same version again: nothing copied, everything kept */
  const copiesBefore = order.length;
  await publishRelease('0.4.2', { channel: 'beta', bucket, log: quiet });
  assert.equal(order.length, copiesBefore);

  /* stable, and then a higher version over it (the installer keeps its name: the channel's copy is replaced) */
  await publishRelease('0.4.2', { channel: 'stable', bucket, log: quiet });
  assert.equal(bucket.objects.get('desktop/win/x64/latest.yml').text, bucket.objects.get('desktop/0.4.2/latest-win-x64.yml').text);
  bucket.upload(releaseFolder('0.4.3'), '0.4.3');
  await publishRelease('0.4.3', { channel: 'stable', bucket, targets: ['win-x64'], log: quiet });
  assert.equal(bucket.objects.get('desktop/win/x64/bobbyfilm-Setup-x64.exe').text, 'exe 0.4.3');
  assert.equal(bucket.objects.get('desktop/win/x64/latest.yml').text, bucket.objects.get('desktop/0.4.3/latest-win-x64.yml').text);
  assert.equal(bucket.objects.get('desktop/mac/arm64/latest-mac.yml').text, bucket.objects.get('desktop/0.4.2/latest-mac-arm64.yml').text, 'other targets stay where they were');

  /* back to the older version: the channel is moved again, the releases untouched */
  await publishRelease('0.4.2', { channel: 'stable', bucket, targets: ['win-x64'], log: quiet });
  assert.equal(bucket.objects.get('desktop/win/x64/latest.yml').text, bucket.objects.get('desktop/0.4.2/latest-win-x64.yml').text);
  assert.equal(bucket.objects.get('desktop/win/x64/bobbyfilm-Setup-x64.exe').text, 'exe 0.4.2');
  assert.equal(bucket.objects.has('desktop/0.4.3/release.json'), true);
});

test('publishing refuses what is not whole or not there, and a dry run copies nothing', async () => {
  const bucket = memoryBucket();
  const quiet = () => {};
  await assert.rejects(publishRelease('0.4.2', { channel: 'stable', bucket, log: quiet }), /upload the release first/);
  bucket.upload(releaseFolder('0.4.2'), '0.4.2');
  await assert.rejects(publishRelease('0.4.2', { channel: 'nightly', bucket, log: quiet }), /no update channel/);
  await assert.rejects(publishRelease('0.4.2', { channel: 'stable', targets: ['win-arm64'], bucket, log: quiet }), /no target/);
  bucket.objects.delete('desktop/0.4.2/latest-win-x64.yml');
  await assert.rejects(publishRelease('0.4.2', { channel: 'stable', targets: ['win-x64'], bucket, log: quiet }), /latest-win-x64\.yml is not in/);

  const dry = memoryBucket();
  dry.upload(releaseFolder('0.4.2'), '0.4.2');
  const before = dry.objects.size;
  await publishRelease('0.4.2', { channel: 'beta', bucket: dry, dryRun: true, log: quiet });
  assert.equal(dry.objects.size, before);
  assert.equal(channelPlace('win-x64').feed('stable'), 'latest.yml');
  assert.equal(channelPlace('mac-arm64').feed('beta'), 'beta-mac.yml');
  assert.equal(channelPlace('linux-x64').feed('stable'), 'latest-linux.yml');
});
