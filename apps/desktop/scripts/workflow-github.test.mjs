/** The CI workflow publishes the Windows app to the same GitHub Releases feed the app checks. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const workflow = readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'desktop.yml'), 'utf8');

test('desktop.yml builds and publishes Windows binaries to GitHub Releases, not R2', () => {
  assert.match(workflow, /permissions:\s*\n\s*contents:\s*write/);
  assert.match(workflow, /runs-on:\s*windows-latest/);
  assert.match(workflow, /--official --platform=win --arch=x64/);
  assert.match(workflow, /node apps\/desktop\/scripts\/publish-github\.mjs/);
  assert.match(workflow, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(workflow, /releases\/latest\/download/);
  assert.doesNotMatch(workflow, /upload-release\.mjs|R2_ACCOUNT_ID|BOBBYFILM_SIGN_IDENTITY|macos-\d+/);
});
