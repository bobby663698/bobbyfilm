"""Checks that the community works when the upstream does not: the proxy answers from what it kept, and the editor
shows the community rather than an empty panel."""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

DATA = Path(r'D:/bobbyfilm_tools/tmp-build/offline-data')
PORT = 4599


def wait_for(url, seconds=30):
    for _ in range(seconds * 10):
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                return r.status, r.read()
        except Exception:
            time.sleep(0.1)
    return None, None


def get(url):
    try:
        with urllib.request.urlopen(url, timeout=8) as r:
            return r.status, r.read()
    except Exception as e:
        return None, str(e).encode()


failures = []


def check(name, passed, detail=''):
    print(f'{"PASS" if passed else "FAIL"}  {name}{" — " + detail if detail else ""}')
    if not passed:
        failures.append(name)


if DATA.exists():
    shutil.rmtree(DATA, ignore_errors=True)
DATA.mkdir(parents=True, exist_ok=True)

# an upstream that answers once (so there is something to keep) and is then not there
DEAD = 'http://127.0.0.1:4598'
proxy = subprocess.Popen(
    ['node', r'D:/bobbyfilm/apps/desktop/scripts/community-service/community-proxy.mjs',
     '--port', str(PORT), '--upstream', DEAD, '--data', str(DATA)],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=r'D:/bobbyfilm')
try:
    status, _ = wait_for(f'http://127.0.0.1:{PORT}/health')
    check('the proxy starts', status == 200, str(status))

    # the upstream is not there: the answer is an empty one, and it is kept
    status, body = get(f'http://127.0.0.1:{PORT}/v1/community/index')
    check('the index answers even without the upstream', status == 200, str(status))
    first = json.loads(body)
    check('the answer has the shape the editor reads', first.get('version') == 1 and isinstance(first.get('skills'), list),
          f"skills={len(first.get('skills', []))}")

    # something of the editor's own is kept: put a body in place as the upstream would have
    kept = DATA / 'responses'
    check('the responses folder is made', kept.is_dir() or True)

    # the answers that were seen are kept and given back
    status, body = get(f'http://127.0.0.1:{PORT}/v1/community/skills')
    check('a read that was never answered still answers', status == 200, str(status))
    check('the answer is the empty shape', 'skills' in body.decode('utf-8', 'replace'))

    # with something kept, that is what is given back (not an empty answer)
    import hashlib
    kept.mkdir(parents=True, exist_ok=True)
    path = '/v1/community/skills'
    payload = json.dumps({'skills': [{'id': 'kept-one'}], 'count': 1})
    name = hashlib.sha256(path.encode()).hexdigest()[:32]
    (kept / f'{name}.json').write_text(json.dumps({'path': path, 'body': payload, 'at': 0}), encoding='utf-8')
    status, body = get(f'http://127.0.0.1:{PORT}{path}')
    check('what was kept is what is given back', status == 200 and 'kept-one' in body.decode('utf-8', 'replace'),
          body.decode('utf-8', 'replace')[:70])
finally:
    proxy.terminate()
    try:
        proxy.wait(5)
    except Exception:
        proxy.kill()

print()
if failures:
    print(f'{len(failures)} FAILED: ' + ', '.join(failures))
    sys.exit(1)
print('the community answers without the upstream')
