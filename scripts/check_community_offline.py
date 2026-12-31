"""Checks that the community works when the upstream does not: the proxy answers from what it kept, and the editor
shows the community rather than an empty panel."""
import json
import os
import socket
import tempfile
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

# Isolated on every run, including concurrent release checks.
ROOT = Path(__file__).resolve().parent.parent
scratch = tempfile.TemporaryDirectory(prefix='bf-offline-')
DATA = Path(scratch.name)
with socket.socket() as probe:
    probe.bind(('127.0.0.1', 0))
    PORT = probe.getsockname()[1]
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def wait_for(url, seconds=30):
    for _ in range(seconds * 10):
        try:
            with opener.open(url, timeout=2) as r:
                return r.status, r.read()
        except Exception:
            time.sleep(0.1)
    return None, None


def get(url):
    try:
        with opener.open(url, timeout=8) as r:
            return r.status, r.read()
    except Exception as e:
        return None, str(e).encode()


failures = []


def check(name, passed, detail=''):
    print(f'{"PASS" if passed else "FAIL"}  {name}{" — " + detail if detail else ""}')
    if not passed:
        failures.append(name)



# Bind but never listen, so the offline check cannot reach a real upstream.
unavailable = socket.socket()
unavailable.bind(('127.0.0.1', 0))
DEAD = f'http://127.0.0.1:{unavailable.getsockname()[1]}'
proxy = subprocess.Popen(
    ['node', str(ROOT / 'apps/desktop/scripts/community-service/community-proxy.mjs'),
     '--port', str(PORT), '--upstream', DEAD, '--data', str(DATA)],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=ROOT)
try:
    status, _ = wait_for(f'http://127.0.0.1:{PORT}/health')
    check('the proxy starts', status == 200, str(status))

    # A cold offline fallback must never report a successful sync.
    status, body = get(f'http://127.0.0.1:{PORT}/v1/community/index')
    check('the index answers even without the upstream', status == 200, str(status))
    first = json.loads(body)
    check('the answer has the shape the editor reads', first.get('version') == 1 and isinstance(first.get('skills'), list),
          f"skills={len(first.get('skills', []))}")

    # something of the editor's own is kept: put a body in place as the upstream would have
    kept = DATA / 'responses'
    with opener.open(f'http://127.0.0.1:{PORT}/v1/community/index', timeout=8) as r:
        check('cold offline index is explicitly stale', r.headers.get('x-bobbyfilm-edge') == 'stale')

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
        proxy.wait(5)
    unavailable.close()
    scratch.cleanup()

print()
if failures:
    print(f'{len(failures)} FAILED: ' + ', '.join(failures))
    sys.exit(1)
print('the community answers without the upstream')
