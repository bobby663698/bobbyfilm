// @ts-check
import { after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Composition learns browser-specific LUTs. Do not rely on, or write to, the user's cache. */
export function isolateColorCache() {
  const previous = process.env.BOBBYFILM_SHARED_HOME;
  const root = mkdtempSync(join(tmpdir(), 'bf-color-cache-'));
  process.env.BOBBYFILM_SHARED_HOME = root;
  after(() => {
    if (previous === undefined) delete process.env.BOBBYFILM_SHARED_HOME;
    else process.env.BOBBYFILM_SHARED_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
}
