"""Build the portable Windows release from this working tree and a known local Node runtime."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
import argparse
import json
import struct

root = Path(__file__).resolve().parents[2]
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
prefix = 'Aotai-v' + version + '/'
parser = argparse.ArgumentParser()
parser.add_argument('--runtime-zip', type=Path, default=root / 'aotai-online-v1.3.2-windows-x64.zip')
parser.add_argument('--output', type=Path, default=root / ('aotai-online-v' + version + '-windows-x64.zip'))
args = parser.parse_args()
if args.output.resolve() == args.runtime_zip.resolve():
    raise ValueError('Choose a different output path from the runtime archive')

files = {name: (root / name).read_bytes() for name in (
    'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'package.json', 'Start-Windows.bat',
)}
for folder in ('public', 'server'):
    for path in sorted((root / folder).rglob('*')):
        rel = path.relative_to(root)
        if any(p.startswith('.') or p in ('node_modules', '__pycache__') for p in rel.parts):
            continue
        if path.is_symlink():
            raise ValueError(f'Unexpected link: {rel}')
        if path.is_file():
            files[rel.as_posix()] = path.read_bytes()

with ZipFile(args.runtime_zip) as source:
    for name in ('runtime/node.exe', 'runtime/LICENSE.txt'):
        entry, = [p for p in source.namelist() if p.endswith('/' + name)]
        files[name] = source.read(entry)
exe = files['runtime/node.exe']
offset, = struct.unpack_from('<I', exe, 60)
signature, machine = struct.unpack_from('<4sH', exe, offset)
if exe[:2] != b'MZ' or signature != b'PE\0\0' or machine != 0x8664:
    raise ValueError('Expected a Windows x64 runtime')
if not files['runtime/LICENSE.txt'] or b'\r\n' not in files['Start-Windows.bat']:
    raise ValueError('Missing license or invalid launcher')
for required in ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'public/vendor/three.LICENSE.txt',
                 'server/server.js','public/index.html','public/js/frame-limit.js','public/shared/pass-v14.bin',
                 'public/art/ridgelight.bin','public/art/surface-cover.bin','public/art/traverse-relief.png','public/classic/index.html']:
    if not files.get(required):
        raise ValueError('Missing ' + required)
with TemporaryDirectory(dir=args.output.parent) as tmp:
    archive = Path(tmp) / 'portable.zip'
    with ZipFile(archive,'w',compression=ZIP_DEFLATED,compresslevel=6) as out:
        for name,data in sorted(files.items()):
            out.writestr(prefix + name, data)
    with ZipFile(archive) as out:
        if out.testzip() or sorted(out.namelist()) != sorted(prefix + p for p in files):
            raise ValueError('ZIP directory or CRC mismatch')
        for name,data in files.items():
            if out.read(prefix + name) != data:
                raise ValueError('Archive mismatch in ' + name)
    archive.replace(args.output)
print('Verified Windows x64, CRC and bytes of',len(files),'files')
print(sha256(args.output.read_bytes()).hexdigest(), args.output.name)
