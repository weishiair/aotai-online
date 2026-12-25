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
fs.writeFileSync(path.join(out, 'Start-Client.bat'), `@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\nset "SERVER=%~1"\r\nif not defined SERVER set "SERVER=ws://139.155.98.188:8787"\r\nwhere node >nul 2>&1\r\nif errorlevel 1 (\r\n  echo 找不到 Node.js 24，请先安装 Node.js 24。\r\n  pause\r\n  exit /b 1\r\n)\r\nnode "%~dp0scripts\\local-client.mjs" --server "%SERVER%"\r\n`);
fs.writeFileSync(path.join(out, 'start-client.command'), `#!/bin/sh\nset -eu\nSERVER="\${1:-ws://139.155.98.188:8787}"\nexec node "$(dirname "$0")/scripts/local-client.mjs" --server "$SERVER"\n`);
fs.chmodSync(path.join(out, 'start-client.command'), 0o755);
fs.writeFileSync(path.join(out, 'README.txt'), [
  '鳌太线 · 本地客户端',
  '',
  '需要 Node.js 24。先在此目录执行：',
  '  node scripts/local-client.mjs --server ws://服务器地址:8787',
  '',
  '再打开终端打印的本地网址。地形、美术和脚本从本机加载，房间状态通过 WebSocket 连接公网服务端。',
  '',
].join('\n'));
console.log('客户端已生成：' + out);
