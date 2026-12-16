// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldRestartOnGpuCrash, softwareGpuEnv } from './gpu-fallback.mjs';

test('a crashed GPU restarts into software rendering exactly once', () => {
  assert.equal(shouldRestartOnGpuCrash({ softwareGpu: false, restarted: false, reason: 'crashed' }), true);
  assert.equal(shouldRestartOnGpuCrash({ softwareGpu: false, restarted: true, reason: 'crashed' }), false, 'one restart only');
  assert.equal(shouldRestartOnGpuCrash({ softwareGpu: true, restarted: false, reason: 'crashed' }), false, 'no loop in software mode');
});

test('a clean GPU exit is not a reason to restart', () => {
  assert.equal(shouldRestartOnGpuCrash({ softwareGpu: false, restarted: false, reason: 'clean-exit' }), false);
});

test('the restarted process keeps the caller environment and carries the software switch', () => {
  const env = softwareGpuEnv({ PATH: '/usr/bin', BOBBYFILM_HOME: '/tmp/home' });
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.BOBBYFILM_HOME, '/tmp/home');
  assert.equal(env.BOBBYFILM_SOFTWARE_GPU, '1');
});
