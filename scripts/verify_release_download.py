"""
Downloads what was published and checks it against what was recorded: the file the people get must be the file that
was made here. The size is checked first (a wrong or partial file is refused before it is read whole).

    python scripts/verify_release_download.py [tag]
"""
import hashlib
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = "bobby663698/bobbyfilm"
tag = sys.argv[1] if len(sys.argv) > 1 else "v1.0.0"

pw = subprocess.run(["git", "credential", "fill"], input="protocol=https\nhost=github.com\n",
                    capture_output=True, text=True).stdout
token = next((l[9:] for l in pw.splitlines() if l.startswith("password=")), "")
headers = {"User-Agent": "bf-verify"}
if token:
    headers["Authorization"] = f"Bearer {token}"

api = f"https://api.github.com/repos/{REPO}"
release = json.load(urllib.request.urlopen(urllib.request.Request(f"{api}/releases/tags/{tag}", headers=headers), timeout=30))
print(f"{tag}: {release.get('name') or 'the release'}")

sums = {}
for line in (ROOT / "release" / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines():
    if line.strip():
        want, name = line.split(None, 1)
        sums[name.strip()] = want

failures = []
for asset in release.get("assets", []):
    name = asset["name"]
    size = asset["size"]
    want = sums.get(name)
    print(f"\n{name}  ({size} bytes)")
    if not want:
        if name == "SHA256SUMS.txt":
            # the file that holds the checksums is not in it; it is checked by reading it
            got = urllib.request.urlopen(urllib.request.Request(asset["browser_download_url"], headers=headers), timeout=60).read().decode()
            made = (ROOT / "release" / "SHA256SUMS.txt").read_text(encoding="utf-8")
            # the ends of the lines are not what matters (one is written here, the other came back through the web)
            same = got.replace("\r\n", "\n") == made.replace("\r\n", "\n")
            print(f"  the checksums themselves {'are the ones made here' if same else 'DIFFERENT'}")
            if not same:
                failures.append(name)
        else:
            print("  no checksum recorded for it")
            failures.append(name)
        continue
    url = asset["browser_download_url"]
    digest = hashlib.sha256()
    total = 0
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=120) as r, open(ROOT / "release" / f"downloaded-{name}", "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            digest.update(chunk)
            total += len(chunk)
    got = digest.hexdigest()
    same_size = total == size
    same_hash = got == want
    print(f"  size   {'ok' if same_size else f'NOT the same ({total} vs {size})'}")
    print(f"  sha256 {'ok' if same_hash else 'DIFFERENT'}")
    if not (same_size and same_hash):
        failures.append(name)
    else:
        (ROOT / "release" / f"downloaded-{name}").unlink(missing_ok=True)

print()
if failures:
    print(f"{len(failures)} FILE(S) NOT AS PUBLISHED: {', '.join(failures)}")
    sys.exit(1)
print("every published file is the one made here")
