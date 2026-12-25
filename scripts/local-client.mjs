#!/usr/bin/env node
// Serve the packaged public/ files locally while connecting gameplay to a
// separate authoritative server. No game or room state is kept in this process.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const args = process.argv.slice(2);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const port = Math.max(1, Number(value('--port', process.env.CLIENT_PORT || 8788)) || 8788);
const serverUrl = value('--server', process.env.AOTAI_SERVER || '');
const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8',
  '.jpg':'image/jpeg', '.png':'image/png', '.svg':'image/svg+xml',
  '.bin':'application/octet-stream', '.txt':'text/plain; charset=utf-8',
};
const httpServer = http.createServer((req, res) => {
  try {
    let pathname = decodeURIComponent((req.url || '/').split('?')[0]);
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(root, '.' + pathname);
    if (file !== root && !file.startsWith(root + path.sep)) return res.writeHead(403).end('403');
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return res.writeHead(404).end('404');
      res.writeHead(200, {
        'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(file).pipe(res);
    });
  } catch { res.writeHead(400).end('400'); }
});
httpServer.listen(port, '127.0.0.1', () => {
  const query = serverUrl ? '?server=' + encodeURIComponent(serverUrl) : '';
  console.log('本地客户端 http://127.0.0.1:' + port + '/' + query);
  console.log(serverUrl ? '联机服务 ' + serverUrl : '未指定服务端，将使用当前页面地址');
  console.log('退出：Ctrl+C');
});
