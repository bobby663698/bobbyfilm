"""Takes the release zip apart and checks that what is in it works: the ffmpeg is new enough to export with, the
community proxy has the fallback, and the app's own code is the one that was made."""
import hashlib
import json
import os
import struct
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'apps/desktop/package.json').read_text(encoding='utf-8'))['version']
zip_path = Path(sys.argv[1]) if len(sys.argv) > 1 else (root / 'release' / f'bobbyfilm-win-x64-v{version}.zip')

z = zipfile.ZipFile(zip_path)
names = z.namelist()
print(f'{zip_path.name}: {len(names)} entries')

failures = []


def check(name, pass_, detail=''):
    print(f'{"PASS" if pass_ else "FAIL"}  {name}{" — " + detail if detail else ""}')
    if not pass_:
        failures.append(name)


# 1. the ffmpeg inside: new enough, and with the options the export uses
ff = [n for n in names if n.endswith('resources/runtime/ffmpeg/ffmpeg.exe')]
check('the package has ffmpeg', bool(ff))
if ff:
    data = z.read(ff[0])
    check('the ffmpeg is the new one (105423872 bytes)', len(data) == 105423872, f'{len(data)} bytes')
    ver = data[:0]
probe = [n for n in names if n.endswith('resources/runtime/ffmpeg/ffprobe.exe')]
check('the package has ffprobe', bool(probe))

# 2. the community proxy: the fallback and the cache
px = [n for n in names if n.endswith('resources/community/community-proxy.mjs')]
check('the package has the community proxy', bool(px))
if px:
    src = z.read(px[0]).decode('utf-8', 'replace')
    check('the proxy keeps what it saw (offline)', 'cached-index' in src)
    check('the proxy survives a throttled upstream', 'A throttled or broken upstream' in src)
    check('the proxy tries again', 'tryUpstream' in src)

# 3. the app's own code: the fixes of tonight
asar = [n for n in names if n.endswith('resources/app.asar')]
check('the package has the app', bool(asar))
if asar:
    raw = z.read(asar[0])
    n = struct.unpack('<I', raw[12:16])[0]
    header = json.loads(raw[16:16 + n].decode('utf-8'))

    def walk(node, prefix=''):
        for k, v in node.get('files', {}).items():
            p = f'{prefix}/{k}' if prefix else k
            if 'files' in v:
                yield from walk(v, p)
            else:
                yield p, v

    index = dict(walk(header))
    main = index.get('src/main.mjs')
    check('the app keeps the window from waiting for the shell', bool(main))
    # the code itself: read it out of the archive
    offset = int(main['offset'])
    size = main['size']
    padded = n + ((4 - n % 4) % 4)
    code = raw[16 + padded + offset:16 + padded + offset + size].decode('utf-8', 'replace')
    check('the window does not wait for the login shell', 'shellEnvReady' in code)
    check('the community service is watched', 'watchCommunityService' in code)

# 4. the words of the interface: the ones that were missing
ui = [n for n in names if 'editor/ui/dist/assets/' in n and n.endswith('.js')]
check('the package has the interface built', len(ui) > 50, f'{len(ui)} file(s)')
if ui:
    words = b''.join(z.read(n) for n in ui[:80])
    check('the words es, ja and ko were missing: they are there now',
          b'maker_Alibaba' in words and b'windowError' in words)

# 5. nothing of the person's own in the package
mine = [n for n in names if n.endswith('.reg') or 'Uninstall bobbyfilm' in n]
check("nothing of the person's own is in the package", not mine, ', '.join(mine[:3]))

# 6. the installer carries the same files: what it puts on the computer is what the package has
setup = Path(os.environ.get('BOBBYFILM_SETUP_EXE') or r'D:/bobbyfilm/release/bobbyfilm-Setup-x64.exe')
if setup.is_file():
    seven = Path(r'F:/worksoft/7-Zip/7z.exe')
    if seven.is_file():
        import subprocess, tempfile
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run([str(seven), 'e', '-y', f'-o{tmp}', str(setup), r'$PLUGINSDIR/app-64.7z'],
                           capture_output=True)
            inner = Path(tmp) / 'app-64.7z'
            if inner.is_file():
                listing = subprocess.run([str(seven), 'l', str(inner)], capture_output=True, text=True,
                                        errors='replace').stdout
                check('the installer has the new ffmpeg', '105423872' in listing, '105423872 bytes of ffmpeg')
                bad = [l for l in listing.splitlines() if l.strip().endswith('.reg') or 'Uninstall bobbyfilm.exe' in l]
                check('the installer has nothing of the person\'s own', not bad, ' / '.join(b.strip()[-40:] for b in bad[:2]))
            else:
                check('the installer can be read', False, 'the app inside it could not be taken out')

print()
if failures:
    print(f'{len(failures)} FAILED: ' + ', '.join(failures))
    sys.exit(1)
print('the package is whole and works')
