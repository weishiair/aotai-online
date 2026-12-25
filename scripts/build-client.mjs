#!/usr/bin/env node
// Build a distributable client-only folder. It contains no room state or
// server code. The local client server only serves these files and forwards
// gameplay WebSocket traffic to the URL supplied at launch.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, 'dist', 'aotai-client'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'public'), { recursive: true });
fs.cpSync(path.join(root, 'public'), path.join(out, 'public'), { recursive: true });
fs.mkdirSync(path.join(out, 'scripts'), { recursive: true });
fs.copyFileSync(path.join(root, 'scripts', 'local-client.mjs'), path.join(out, 'scripts', 'local-client.mjs'));
fs.writeFileSync(path.join(out, 'Start-Client.bat'), `@echo off\r\nchcp 65001 >nul\r\nsetlocal\r\ncd /d "%~dp0"\r\nset "SERVER=%~1"\r\nif not defined SERVER set "SERVER=ws://139.155.98.188:8787"\r\nwhere node >nul 2>&1\r\nif errorlevel 1 (\r\n  echo 找不到 Node.js 24，请先安装 Node.js 24。\r\n  pause\r\n  exit /b 1\r\n)\r\nnode "%~dp0scripts\\local-client.mjs" --server "%SERVER%" --open\r\n`);
fs.writeFileSync(path.join(out, 'start-client.command'), `#!/bin/sh\nset -eu\nSERVER="\${1:-ws://139.155.98.188:8787}"\nexec node "$(dirname "$0")/scripts/local-client.mjs" --server "$SERVER" --open\n`);
fs.chmodSync(path.join(out, 'start-client.command'), 0o755);
fs.writeFileSync(path.join(out, 'README.txt'), [
  '鳌太线 · 本地客户端',
  '',
  '需要 Node.js 24。直接双击 Start-Client.bat / start-client.command，或在目录中执行：',
  '  node scripts/local-client.mjs --server ws://服务器地址:8787 --open',
  '',
  '自动增量更新：',
  '- 每次启动都会自动向服务端校验文件清单，只增量下载发生变动的文件（SHA-256 校验通过后原子替换）。',
  '- 如果服务端暂时不可达，会自动跳过更新并用本地现有版本启动，不影响离线独行。',
  '- 游戏过程中若服务端发布新版，准备页会出现「立即更新并刷新」按钮。',
  '- 如需临时跳过更新检查，可加 --no-update 参数或设置环境变量 AOTAI_NO_UPDATE=1。',
  '',
].join('\n'));
console.log('客户端已生成：' + out);
