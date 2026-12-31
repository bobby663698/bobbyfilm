import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FLAVORS, flavorName } from './flavor.mjs';

test('which app this is: packaged, the release unless built as the preview; from source, dev when asked', () => {
  assert.equal(flavorName({}, true, null), 'release');
  assert.equal(flavorName({}, true, 'preview'), 'preview');
  assert.equal(flavorName({ BOBBYFILM_DESKTOP_FLAVOR: 'dev' }, true, null), 'release', 'a packaged app is never dev');
  assert.equal(flavorName({ BOBBYFILM_DESKTOP_FLAVOR: 'dev' }, false), 'dev');
  assert.equal(flavorName({}, false), 'release');
});

test('the preview shares nothing with an installed BobbyFilm or the dev app', () => {
  const { release, preview, dev } = FLAVORS;
  for (const other of [release, dev]) {
    assert.notEqual(preview.productName, other.productName);
    assert.notEqual(preview.bundleId, other.bundleId);
    assert.notEqual(preview.editorPort, other.editorPort);
    assert.notEqual(preview.editorHome, other.editorHome);
  }
  assert.ok(preview.editorHome, 'its own Editor home, not the machine\'s ~/.bobbyfilm');
});

test('every app makes its projects in the person\'s one library', () => {
  for (const flavor of Object.values(FLAVORS)) {
    assert.equal(flavor.library, null);
    /* the folder the person chose for it is kept in the machine's Editor home */
    assert.equal(flavor.sharedHome ?? join(homedir(), '.bobbyfilm'), join(homedir(), '.bobbyfilm'));
  }
});

test('a lane of the dev app shares nothing but the library with the dev app or another lane', async () => {
  const { devIdentity } = await import('./flavor.mjs');
  assert.equal(devIdentity(undefined), FLAVORS.dev);
  assert.equal(devIdentity('Not A Name'), FLAVORS.dev);
  const sound = devIdentity('sound');
  const color = devIdentity('color');
  assert.deepEqual(devIdentity('sound'), sound, 'the same lane comes back the same');
  for (const other of [FLAVORS.release, FLAVORS.preview, FLAVORS.dev, color]) {
    assert.notEqual(sound.productName, other.productName);
    assert.notEqual(sound.bundleId, other.bundleId);
    assert.notEqual(sound.editorHome, other.editorHome);
    assert.ok(Math.abs(sound.editorPort - other.editorPort) >= 3, 'a Editor uses its port and the two after it');
  }
  assert.equal(sound.productName, 'BobbyFilm Dev sound');
  assert.equal(sound.library, null);
  assert.equal(sound.sharedHome, join(homedir(), '.bobbyfilm'));
});

test('a separate verification run cannot share the release profile or its ports', async () => {
  const { verificationProfile } = await import('./flavor.mjs');
  assert.equal(verificationProfile({}), null);
  const root = join(homedir(), 'bf-qa-local');
  const profile = verificationProfile({ BOBBYFILM_QA_ROOT: root, BOBBYFILM_QA_PORT: '20560' });
  assert.equal(profile.editorPort, 20560);
  assert.equal(profile.communityPort, 20563);
  for (const dir of ['userData', 'editorHome', 'library', 'sharedHome', 'exports', 'communityData']) {
    assert.ok(profile[dir].startsWith(join(root, '/')));
  }
  for (const bad of ['', '4747', '4510', '9222', 'NaN', '65533']) {
    assert.throws(() => verificationProfile({ BOBBYFILM_QA_ROOT: root, BOBBYFILM_QA_PORT: bad }));
  }
  for (const path of ['relative', homedir(), join(root, '..', 'home')]) {
    assert.throws(() => verificationProfile({ BOBBYFILM_QA_ROOT: path, BOBBYFILM_QA_PORT: '20560' }));
  }
});
