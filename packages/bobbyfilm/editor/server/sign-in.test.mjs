import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { cancelSignIn, deviceName, signInState, signOut, startSignIn } from './sign-in.mjs';

/* BobbyFilm runs local-direct: keys come from models.json, so there is no browser sign-in and no service to call. */
test('local-direct mode offers no browser sign-in and makes no service calls', async () => {
  const local = { provider: null, adding: false, error: '本地直连模式：请在 models.json 里填自己的服务商密钥', errorFor: null };
  assert.deepEqual(signInState(), local);
  const opened = [];
  assert.deepEqual(await startSignIn({ id: 'bobbyfilm', name: 'BobbyFilm' }, {
    openBrowser: (url) => opened.push(url),
    done: async () => { throw new Error('no key can arrive in local-direct mode'); },
  }), { ok: false, reason: 'local-only', key: null });
  assert.deepEqual(opened, [], 'no connect page is opened');
  assert.equal(cancelSignIn(), false);
  assert.deepEqual(await signOut(), { ok: true, reason: 'local-only' });
  assert.deepEqual(signInState(), local);
});

test("local-direct mode needs only this computer's name", () => {
  assert.equal(deviceName(), hostname());
  assert.equal(deviceName({ BOBBYFILM_ACCOUNT_DEVICE: 'BobbyFilm Dev' }), hostname(), 'no development or preview accounts');
});
