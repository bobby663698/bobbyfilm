"""
Puts new files into an installed app's asar, keeping everything else exactly where it was.

The asar is a header (a JSON tree of the files: where each one is, how big it is, and its own hash) followed by
the bytes of the files that are in it. The files that are unpacked (kept beside the asar) are only marked in the
header, so they are not touched here.

Every file's hash is in the header, and the program checks them when it starts (Electron's asar integrity): the
files that changed get their new hash, and the ones that were unpacked and changed get theirs too.

    python patch-asar.py <asar> <file-in-asar=new-file> [...]
"""
import hashlib
import json
import struct
import sys
from pathlib import Path


def read_header(path):
    with open(path, 'rb') as f:
        head = f.read(16)
        size = struct.unpack('<I', head[12:16])[0]
        f.seek(16)
        header = json.loads(f.read(size).decode('utf-8'))
    return header


def walk(node, path=''):
    for k, v in node.get('files', {}).items():
        p = f'{path}/{k}' if path else k
        if 'files' in v:
            yield from walk(v, p)
        else:
            yield p, v


def main():
    asar = Path(sys.argv[1])
    changes = {}
    for arg in sys.argv[2:]:
        inside, _, outside = arg.partition('=')
        changes[inside] = Path(outside)

    header = read_header(asar)
    index = dict(walk(header))
    # a name that is not in the asar yet is added to the header tree (its folder exists: src/ and the like)
    BLOCK = 4194304
    new_names = set()
    for name in changes:
        if name in index:
            continue
        parts = name.split('/')
        node = header
        for part in parts[:-1]:
            node = node.setdefault('files', {}).setdefault(part, {'files': {}})
            if 'files' not in node:
                raise SystemExit(f'{"/".join(parts[:-1])} is a file in the asar, not a folder')
        data = changes[name].read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        entry = {
            'size': len(data),
            'offset': '0',
            'integrity': {
                'algorithm': 'SHA256',
                'hash': digest,
                'blockSize': BLOCK,
                'blocks': [hashlib.sha256(data[i:i + BLOCK]).hexdigest() for i in range(0, max(len(data), 1), BLOCK)],
            },
        }
        node.setdefault('files', {})[parts[-1]] = entry
        index[name] = entry
        new_names.add(name)
        print(f'new in the asar: {name}')

    unpacked_dir = asar.with_name(asar.name + '.unpacked')

    with open(asar, 'rb') as f:
        raw = f.read()
    json_length = struct.unpack('<I', raw[12:16])[0]
    data_start = 16 + json_length + ((4 - json_length % 4) % 4)

    # the files that are in the asar, in the order they sit in it (new ones are added after them)
    inside = []
    for p, v in index.items():
        if 'offset' in v and v.get('unpacked') is not True and p not in new_names:
            inside.append((int(v['offset']), p))
    inside.sort()

    contents = {}
    for offset, p in inside:
        contents[p] = raw[data_start + offset:data_start + offset + index[p]['size']]

    # the files that changed
    for name, outside in changes.items():
        info = index[name]
        if info.get('unpacked'):
            # unpacked: the file lives beside the asar; the header keeps its mark, with the new hash
            target = unpacked_dir / name
            target.parent.mkdir(parents=True, exist_ok=True)
            data = outside.read_bytes()
            target.write_bytes(data)
            print(f'unpacked, copied: {name}')
        else:
            contents[name] = outside.read_bytes()
            print(f'in the asar, staged: {name}')

    # the hash of every file, the way the header keeps it
    def set_hash(name, data):
        info = index[name]
        digest = hashlib.sha256(data).hexdigest()
        if not info.get('integrity'):
            return
        info['integrity']['hash'] = digest
        blocks = info['integrity'].get('blocks')
        if isinstance(blocks, list) and blocks:
            # one hash per block of the file; a file smaller than a block has one
            size = info['integrity'].get('blockSize') or 0
            count = max(1, (info['size'] + size - 1) // size) if size else len(blocks)
            info['integrity']['blocks'] = [digest] * count

    for name, data in contents.items():
        if name in changes and name not in new_names:
            set_hash(name, data)
    # the unpacked files whose content on the disk is not what the header says
    for name, info in index.items():
        if not info.get('unpacked') or not info.get('integrity'):
            continue
        file = unpacked_dir / name
        if not file.is_file():
            continue
        data = file.read_bytes()
        if hashlib.sha256(data).hexdigest() != info['integrity']['hash']:
            set_hash(name, data)
            print(f'  the hash of an unpacked file is now right: {name}')

    # the bytes again, in one order: the files that were there, then the new ones
    out = bytearray()
    offsets = {}
    at = 0
    for offset, p in inside:
        offsets[p] = at
        out += contents[p]
        at += len(contents[p])
    for p in sorted(new_names):
        offsets[p] = at
        out += contents[p]
        at += len(contents[p])
    for p, v in index.items():
        if 'offset' in v and p in offsets:
            v['offset'] = str(offsets[p])
        if p in contents:
            v['size'] = len(contents[p])

    header_json = json.dumps(header, separators=(',', ':')).encode('utf-8')
    length = len(header_json)
    pad = (4 - length % 4) % 4
    padded = header_json + b'\0' * pad
    size = struct.pack('<I', 4) + struct.pack('<I', length + 8 + pad) + struct.pack('<I', length + 4 + pad) + struct.pack('<I', length)
    out_path = asar.with_suffix('.patched.asar')
    with open(out_path, 'wb') as f:
        f.write(size)
        f.write(padded)
        f.write(bytes(out))
    print(f'wrote {out_path} ({out_path.stat().st_size} bytes)')


if __name__ == '__main__':
    main()
