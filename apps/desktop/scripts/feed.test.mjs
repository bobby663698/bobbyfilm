import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedOf, updatesUrl } from './feed.mjs';

const empty = { desktop: { updates: '' } };
const placeholder = { desktop: { updates: 'https://<download-domain>/desktop' } };
const real = { desktop: { updates: 'https://dl.example.com/desktop/' } };

test('an official build takes the download domain from the product file or the environment, and never goes without', () => {
  assert.equal(updatesUrl({ product: real, env: {}, file: 'product.official.json', official: true }), 'https://dl.example.com/desktop');
  assert.equal(updatesUrl({ product: placeholder, env: { BOBBYFILM_UPDATES_URL: 'https://dl.example.com/desktop/' }, file: 'product.official.json', official: true }), 'https://dl.example.com/desktop');
  assert.equal(updatesUrl({ product: real, env: { BOBBYFILM_UPDATES_URL: 'http://127.0.0.1:8123/desktop' }, file: 'product.official.json', official: true }), 'http://127.0.0.1:8123/desktop');
  assert.throws(() => updatesUrl({ product: empty, env: {}, file: 'product.official.json', official: true }), /an official build needs an update feed/);
  assert.throws(() => updatesUrl({ product: placeholder, env: {}, file: 'product.official.json', official: true }), /is not an http\(s\) address/);
});

test('a build of this source may have no feed: it never looks for updates', () => {
  assert.equal(updatesUrl({ product: empty, env: {}, file: 'product.json', official: false }), '');
  assert.equal(feedOf('', { win: true, arch: 'x64' }), null);
  assert.equal(feedOf('https://dl.example.com/desktop', { win: true, arch: 'x64' }), 'https://dl.example.com/desktop/win/x64');
  assert.equal(feedOf('https://dl.example.com/desktop', { win: false, arch: 'arm64' }), 'https://dl.example.com/desktop/mac/arm64');
  /* the placeholder the repository ships is refused wherever it is used */
  assert.throws(() => updatesUrl({ product: placeholder, env: {}, file: 'product.json', official: false }), /is not an http\(s\) address/);
});
