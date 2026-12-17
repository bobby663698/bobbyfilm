"""
Puts the code that was changed in the source into the copy that is installed, so the app on this computer runs
what was just written: the files beside the asar (resources/app.asar.unpacked) and the command line the installer
leaves behind (resources/cli).

    python scripts/sync-installed.py [install-folder]

What is copied is only what the source says; the files the installer put there (the ones a person has of their own)
are left alone. What was copied is said, so it is known what the running app has.
"""
import hashlib
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
install = Path(sys.argv[1] if len(sys.argv) > 1 else r'F:/新建文件夹/bobbyfilm')
source = ROOT / 'packages' / 'bobbyfilm'

# the places the installed copy keeps the package's own files
TARGETS = [
    install / 'resources' / 'app.asar.unpacked' / 'node_modules' / 'bobbyfilm',
    install / 'resources' / 'cli' / 'node_modules' / 'bobbyfilm',
]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def files_of(base):
    out = []
    for root, dirs, names in os.walk(base):
        dirs[:] = [d for d in dirs if d != 'node_modules']
        for name in names:
            if name.endswith(('.mjs', '.json', '.md', '.js', '.ts')):
                out.append(Path(root) / name)
    return out


if not install.is_dir():
    print(f'no app at {install}')
    sys.exit(1)

copied = []
for target in TARGETS:
    if not target.is_dir():
        continue
    for src in files_of(source):
        rel = src.relative_to(source)
        dst = target / rel
        if not dst.is_file():
            continue
        if digest(src) == digest(dst):
            continue
        shutil.copy2(src, dst)
        copied.append(f'{target.parent.parent.name}/{rel.as_posix()}')

if copied:
    print(f'{len(copied)} file(s) put into the installed copy:')
    for name in copied[:20]:
        print(f'  {name}')
    if len(copied) > 20:
        print(f'  ... and {len(copied) - 20} more')
else:
    print('the installed copy already has what the source says')

# and the check that it is all there now
left = []
for target in TARGETS:
    if not target.is_dir():
        continue
    for src in files_of(source):
        rel = src.relative_to(source)
        dst = target / rel
        if dst.is_file() and digest(src) != digest(dst):
            left.append(f'{target.parent.parent.name}/{rel.as_posix()}')
if left:
    print(f'{len(left)} file(s) still differ: {", ".join(left[:5])}')
    sys.exit(1)
print('the installed copy and the source say the same')
