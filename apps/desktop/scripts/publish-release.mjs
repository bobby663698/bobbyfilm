#!/usr/bin/env node
/**
 * Offer a release that is whole in the downloads bucket to the apps that look for updates:
 *
 *   node apps/desktop/scripts/publish-release.mjs <version> --channel beta|stable [--targets win-x64,mac-arm64] [--dry-run]
 *
 * The app was built with its feed at <download-domain>/desktop/<win|mac>/<arch> (release.mjs FEED: product.official.json
 * `desktop.updates`, or BOBBYFILM_UPDATES_URL). electron-updater asks that address for latest.yml on the stable channel
 * and beta.yml on beta (latest-mac.yml / beta-mac.yml on a Mac, latest-linux.yml / beta-linux.yml on Linux), and the
 * files it names sit beside it. This puts them there from desktop/<version>/ (upload-release.mjs), by copies inside the
 * bucket: the files a feed lists (and their .blockmap) first, the channel's feed last, so a channel never names a file
 * that is not there yet. A channel is moved by publishing another version to it; the releases themselves are never
 * changed.
 *
 * R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and BOBBYFILM_DOWNLOADS_BUCKET, as upload-release.mjs.
 */
import { readFeed } from './upload-release.mjs';
import { bucketOf, TARGETS } from './upload-release.mjs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export const CHANNELS = ['stable', 'beta'];

/** Where a target's channel feed lives in the bucket and what it is called there. */
export function channelPlace(target) {
  const [platform, ...rest] = target.split('-');
  const arch = rest.join('-');
  const suffix = platform === 'mac' ? '-mac' : platform === 'linux' ? '-linux' : '';
  return { prefix: `desktop/${platform}/${arch}`, feed: (channel) => (channel === 'beta' ? `beta${suffix}.yml` : `latest${suffix}.yml`) };
}

/**
 * @param {string} version
 * @param {{ channel: string, targets?: string[], bucket: { name: string, head: Function, text: Function, copy: Function },
 *           dryRun?: boolean, log?: (line: string) => void }} options
 */
export async function publishRelease(version, { channel, targets = TARGETS, bucket, dryRun = false, log = console.log }) {
  if (!CHANNELS.includes(channel)) throw new Error(`no update channel ${channel}`);
  for (const target of targets) if (!TARGETS.includes(target)) throw new Error(`no target ${target}`);
  const manifestText = bucket.text(`desktop/${version}/release.json`);
  if (manifestText === null) throw new Error(`desktop/${version}/release.json is not in ${bucket.name}: upload the release first (upload-release.mjs)`);
  const manifest = JSON.parse(manifestText);
  if (manifest.version !== version) throw new Error(`desktop/${version}/release.json is for ${manifest.version ?? 'no version'}`);
  const known = new Map((manifest.files ?? []).map((f) => [f.name, f]));
  const placed = [];
  for (const target of targets) {
    const place = channelPlace(target);
    const feedName = `latest-${target}.yml`;
    const feedText = bucket.text(`desktop/${version}/${feedName}`);
    if (feedText === null) throw new Error(`desktop/${version}/${feedName} is not in ${bucket.name}: the release is not whole`);
    const feed = readFeed(feedText);
    if (feed.version !== version) throw new Error(`${feedName} is for ${feed.version ?? 'no version'}, not ${version}`);
    if (!feed.files.length) throw new Error(`${feedName} lists no files`);
    /* what the feed names, and the block map the updater downloads beside it (named by the file, not the feed) */
    const wanted = feed.files.map((f) => f.name);
    for (const name of feed.files.map((f) => `${f.name}.blockmap`)) if (known.has(name)) wanted.push(name);
    const copied = [];
    for (const name of [...wanted, feedName]) {
      const source = known.get(name);
      if (!source) throw new Error(`${name} is needed for ${target} and not in desktop/${version}/release.json`);
      const from = `desktop/${version}/${name}`;
      const to = `${place.prefix}/${name === feedName ? place.feed(channel) : name}`;
      const there = bucket.head(to);
      if (there && there.size === source.size && there.sha512 === source.sha512) {
        log(`  kept      ${to}`);
      } else {
        log(`  ${dryRun ? 'would put' : 'put'}       ${to}`);
        if (!dryRun) {
          bucket.copy(from, to);
          const seen = bucket.head(to);
          if (!seen || seen.size !== source.size || seen.sha512 !== source.sha512) throw new Error(`${to} is not what was copied from ${from}`);
        }
      }
      copied.push(to);
    }
    placed.push({ target, channel, feed: `${place.prefix}/${place.feed(channel)}`, files: copied });
  }
  log(`${dryRun ? 'would offer' : 'offers'} ${version} on ${channel}: ${placed.map((p) => p.feed).join(', ')}`);
  return { version, channel, targets: placed };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { channel: { type: 'string' }, targets: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const [version] = positionals;
  if (!version || !values.channel) {
    console.error('usage: node apps/desktop/scripts/publish-release.mjs <version> --channel beta|stable [--targets win-x64,...] [--dry-run]');
    process.exit(2);
  }
  const targets = values.targets ? values.targets.split(',').map((s) => s.trim()).filter(Boolean) : TARGETS;
  await publishRelease(version, { channel: values.channel, targets, bucket: bucketOf(), dryRun: values['dry-run'] });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
}
