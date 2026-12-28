"""Build a portable Windows x64 local-client ZIP with bundled Node.js runtime."""
from datetime import date
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
import argparse
import json
import struct

root = Path(__file__).resolve().parents[2]
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
default_server = 'ws://139.155.98.188:8787'
today = date.today().strftime('%Y%m%d')

parser = argparse.ArgumentParser()
parser.add_argument('--runtime-zip', type=Path, default=root / 'aotai-online-v1.4.0-windows-x64.zip')
parser.add_argument('--server', default=default_server)
parser.add_argument(
    '--output',
    type=Path,
    default=root / f'aotai-client-v{version}-dev-windows-x64-{today}.zip',
)
args = parser.parse_args()
if args.output.resolve() == args.runtime_zip.resolve():
    raise ValueError('Choose a different output path from the runtime archive')

prefix = f'Aotai-Client-v{version}/'

start_bat = (
    '@echo off\r\n'
    'chcp 65001 >nul\r\n'
    'setlocal EnableExtensions DisableDelayedExpansion\r\n'
    f'title Aotai Online Client v{version}\r\n'
    'pushd "%~dp0" || exit /b 1\r\n'
    'set "SERVER=%~1"\r\n'
    f'if not defined SERVER set "SERVER={args.server}"\r\n'
    'if not exist "scripts\\local-client.mjs" goto incomplete\r\n'
    'if not exist "public\\index.html" goto incomplete\r\n'
    'if exist "runtime\\node.exe" goto portable\r\n'
    'where node.exe >nul 2>&1 || goto missing\r\n'
    'node.exe "scripts\\local-client.mjs" --server "%SERVER%" --open\r\n'
    'goto stopped\r\n'
    '\r\n'
    ':portable\r\n'
    '".\\runtime\\node.exe" "scripts\\local-client.mjs" --server "%SERVER%" --open\r\n'
    ':stopped\r\n'
    'if not errorlevel 1 goto done\r\n'
    'echo 本地客户端启动失败，请查看上方提示。\r\n'
    'goto failed\r\n'
    '\r\n'
    ':incomplete\r\n'
    'echo 请先完整解压整个 ZIP 压缩包，再双击 Start-Client.bat 启动。\r\n'
    'goto failed\r\n'
    '\r\n'
    ':missing\r\n'
    'echo 找不到内置 runtime\\node.exe，且系统未安装 Node.js 24。\r\n'
    ':failed\r\n'
    'pause\r\n'
    'popd\r\n'
    'exit /b 1\r\n'
    '\r\n'
    ':done\r\n'
    'popd\r\n'
    'exit /b 0\r\n'
).encode('utf-8')

readme_txt = '\r\n'.join([
    f'鳌太线 · 本地运行端（Windows x64 免安装版 v{version}）',
    '',
    '内置 Node.js 运行环境，无需额外安装 Node.js 或任何依赖：',
    '1. 先将整个 ZIP 压缩包完整解压到一个普通文件夹（不要在压缩包预览里直接双击）。',
    '2. 双击 Start-Client.bat 启动，程序会自动检查服务端增量更新并打开浏览器连接联机服。',
    '3. 后续服务端更新内容时无需重新下载整包：只增量同步变动文件（SHA-256 校验）；服务端离线时自动用本地版本启动。',
    '4. 若浏览器未自动弹出，手动打开黑框中显示的 http://127.0.0.1:8788/... 地址。',
    '5. 游玩期间请保持命令行窗口开启，结束后关闭窗口或按 Ctrl+C 退出。',
    '',
    f'默认连接服务端：{args.server}',
    '如需连接其他服务器，可在命令行运行：',
    '  Start-Client.bat ws://服务器地址:8787',
    '如需临时跳过自动更新，可在命令行先执行 set AOTAI_NO_UPDATE=1 再运行 Start-Client.bat。',
    '',
    '许可与第三方声明见同目录 LICENSE、THIRD_PARTY_NOTICES.md 与 runtime\\LICENSE.txt。',
    '',
]).encode('utf-8')

files = {
    'Start-Client.bat': start_bat,
    'README.txt': readme_txt,
    'LICENSE': (root / 'LICENSE').read_bytes(),
    'THIRD_PARTY_NOTICES.md': (root / 'THIRD_PARTY_NOTICES.md').read_bytes(),
    'scripts/local-client.mjs': (root / 'scripts' / 'local-client.mjs').read_bytes(),
}

for path in sorted((root / 'public').rglob('*')):
    rel = path.relative_to(root)
    if any(p.startswith('.') or p in ('node_modules', '__pycache__') for p in rel.parts):
        continue
    if path.is_symlink():
        raise ValueError(f'Unexpected symlink: {rel}')
    if path.is_file():
        files[rel.as_posix()] = path.read_bytes()

with ZipFile(args.runtime_zip) as source:
    for name in ('runtime/node.exe', 'runtime/LICENSE.txt'):
        matches = [p for p in source.namelist() if p.endswith('/' + name)]
        if len(matches) != 1:
            raise ValueError(f'Expected 1 entry for {name}, found {len(matches)}')
        files[name] = source.read(matches[0])

exe = files['runtime/node.exe']
offset, = struct.unpack_from('<I', exe, 60)
signature, machine = struct.unpack_from('<4sH', exe, offset)
if exe[:2] != b'MZ' or signature != b'PE\0\0' or machine != 0x8664:
    raise ValueError('Expected a Windows x64 PE executable in runtime/node.exe')
if not files['runtime/LICENSE.txt'] or b'\r\n' not in files['Start-Client.bat']:
    raise ValueError('Missing runtime license or invalid CRLF launcher')

for required in (
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'runtime/node.exe',
    'runtime/LICENSE.txt',
    'scripts/local-client.mjs',
    'public/vendor/three.LICENSE.txt',
    'public/index.html',
    'public/alpine-ui.css',
    'public/shared/needs.js',
    'public/shared/pass-v14.bin',
    'public/art/ridgelight.bin',
    'public/art/surface-cover.bin',
    'public/art/traverse-relief.png',
):
    if not files.get(required):
        raise ValueError('Missing required file: ' + required)

with TemporaryDirectory(dir=args.output.parent) as tmp:
    archive = Path(tmp) / 'portable-client.zip'
    with ZipFile(archive, 'w', compression=ZIP_DEFLATED, compresslevel=6) as out:
        for name, data in sorted(files.items()):
            out.writestr(prefix + name, data)
    with ZipFile(archive) as out:
        if out.testzip() or sorted(out.namelist()) != sorted(prefix + p for p in files):
            raise ValueError('ZIP directory or CRC mismatch')
        for name, data in files.items():
            if out.read(prefix + name) != data:
                raise ValueError('Archive byte mismatch in ' + name)
    archive.replace(args.output)

size_mb = args.output.stat().st_size / (1024 * 1024)
print(f'Verified Windows x64 portable client ({len(files)} files, {size_mb:.1f} MB)')
print(sha256(args.output.read_bytes()).hexdigest(), args.output.name)
