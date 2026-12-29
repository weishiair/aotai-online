#!/usr/bin/env node
// Serve the packaged public/ files locally while connecting gameplay to a
// separate authoritative server. Automatically syncs incremental file updates
// from the server manifest before launching (skipped inside git checkouts
// unless --update is explicitly passed).
import crypto from 'node:crypto';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptFile = fileURLToPath(import.meta.url);
const clientRoot = path.resolve(path.dirname(scriptFile), '..');
const publicRoot = path.join(clientRoot, 'public');
const stagingRoot = path.join(clientRoot, '.update-staging');

const args = process.argv.slice(2);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const port0 = Math.max(1, Number(value('--port', process.env.CLIENT_PORT || 8788)) || 8788);
const serverUrl = value('--server', process.env.AOTAI_SERVER || '');
const autoOpen = args.includes('--open');
const forceUpdate = args.includes('--update');
const disableUpdate = args.includes('--no-update') || process.env.AOTAI_NO_UPDATE === '1';
const alreadyUpdated = args.includes('--updated');
const isGitCheckout = fs.existsSync(path.join(clientRoot, '.git'));
const manifestTimeoutMs = Math.max(1000, Number(process.env.AOTAI_UPDATE_TIMEOUT_MS || 8000) || 8000);
const fileTimeoutMs = Math.max(5000, Number(process.env.AOTAI_FILE_TIMEOUT_MS || 30000) || 30000);

const SHA256_RE = /^[0-9a-f]{64}$/;
const SKIP_NAMES = new Set(['node_modules', '__pycache__']);
const CONCURRENCY = 4;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.bin': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};

function httpBaseFromServer(raw) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.pathname = '/';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

const httpBase = httpBaseFromServer(serverUrl);
const canUpdate = !!httpBase && !disableUpdate && (!isGitCheckout || forceUpdate);

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isSafeManifestPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 240) return false;
  if (rel === 'scripts/local-client.mjs') return true;
  if (!rel.startsWith('public/')) return false;
  if (rel.includes('\\') || rel.includes('\0') || rel.includes('..')) return false;
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) return false;
  const resolved = path.resolve(clientRoot, rel);
  return resolved.startsWith(publicRoot + path.sep);
}

function walkLocalPublic(dir, out) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_NAMES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      walkLocalPublic(full, out);
    } else if (entry.isFile()) {
      const rel = path.relative(clientRoot, full).split(path.sep).join('/');
      const buf = fs.readFileSync(full);
      out.set(rel, { size: buf.length, sha256: sha256Buffer(buf), full });
    }
  }
}

function scanLocalState() {
  const files = new Map();
  walkLocalPublic(publicRoot, files);
  const publicOnlyLines = [...files.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rel, info]) => `${rel}:${info.size}:${info.sha256}`);
  const publicOnlyHash = crypto.createHash('sha256').update(publicOnlyLines.join('\n')).digest('hex');

  if (fs.existsSync(scriptFile)) {
    const buf = fs.readFileSync(scriptFile);
    files.set('scripts/local-client.mjs', { size: buf.length, sha256: sha256Buffer(buf), full: scriptFile });
  }
  const withScriptLines = [...files.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rel, info]) => `${rel}:${info.size}:${info.sha256}`);
  const withScriptHash = crypto.createHash('sha256').update(withScriptLines.join('\n')).digest('hex');

  return {
    files,
    localHashes: [withScriptHash, publicOnlyHash],
  };
}

function replaceFileSafe(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.renameSync(src, dst);
    return;
  } catch (err) {
    if (!['EXDEV', 'EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) throw err;
  }
  fs.copyFileSync(src, dst);
  fs.rmSync(src, { force: true });
}

function pruneEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const sub = path.join(dir, entry.name);
    pruneEmptyDirs(sub);
    try {
      if (fs.readdirSync(sub).length === 0) fs.rmdirSync(sub);
    } catch {
      // Ignore busy/non-empty dirs.
    }
  }
}

function validateManifest(data) {
  if (!data || data.ok !== true || !Array.isArray(data.files) || data.files.length === 0) {
    throw new Error('服务端更新清单格式无效');
  }
  const seen = new Set();
  let hasIndex = false;
  for (const item of data.files) {
    if (!item || !isSafeManifestPath(item.path)) {
      throw new Error(`更新清单包含非法路径：${item?.path}`);
    }
    if (seen.has(item.path)) throw new Error(`更新清单存在重复路径：${item.path}`);
    seen.add(item.path);
    if (!SHA256_RE.test(String(item.sha256 || ''))) {
      throw new Error(`更新清单校验和无效：${item.path}`);
    }
    if (!Number.isInteger(item.size) || item.size < 0) {
      throw new Error(`更新清单文件大小无效：${item.path}`);
    }
    if (item.path === 'public/index.html') hasIndex = true;
  }
  if (!hasIndex) throw new Error('更新清单缺少 public/index.html，已中止更新');
  return data;
}

async function fetchManifest() {
  const url = `${httpBase}/api/client-manifest`;
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(manifestTimeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return validateManifest(data);
}

async function downloadFileVerified(entry) {
  const url = `${httpBase}/api/client-file?path=${encodeURIComponent(entry.path)}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(fileTimeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== entry.size) {
        throw new Error(`大小不符（期望 ${entry.size}，实得 ${buf.length}）`);
      }
      const actualSha = sha256Buffer(buf);
      if (actualSha !== entry.sha256) {
        throw new Error('SHA-256 校验不匹配');
      }
      const stagedPath = path.resolve(stagingRoot, entry.path);
      if (!stagedPath.startsWith(stagingRoot + path.sep)) {
        throw new Error(`非法暂存路径：${entry.path}`);
      }
      fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
      fs.writeFileSync(stagedPath, buf);
      return stagedPath;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`下载 ${entry.path} 失败：${lastErr?.message || lastErr}`);
}

const initialScan = scanLocalState();
const updateState = {
  canUpdate,
  updating: false,
  version: null,
  manifestHash: null,
  localHashes: initialScan.localHashes,
  lastUpdate: {
    status: disableUpdate ? 'disabled' : isGitCheckout && !forceUpdate ? 'git-skipped' : !httpBase ? 'no-server' : 'pending',
    updatedFiles: 0,
    deletedFiles: 0,
    selfUpdated: false,
    error: null,
    checkedAt: null,
  },
};

let activeUpdatePromise = null;

async function syncClientUpdate({ quiet = false } = {}) {
  if (!canUpdate) {
    return {
      ok: false,
      status: updateState.lastUpdate.status,
      error: disableUpdate
        ? '已通过 --no-update 关闭自动更新'
        : isGitCheckout && !forceUpdate
          ? '源码仓库默认跳过自动更新（如需同步请加 --update）'
          : '未配置有效的服务端地址',
    };
  }
  if (activeUpdatePromise) return activeUpdatePromise;

  activeUpdatePromise = (async () => {
    updateState.updating = true;
    try {
      const manifest = await fetchManifest();
      const local = scanLocalState();
      updateState.localHashes = local.localHashes;

      const manifestPaths = new Set();
      const toDownload = [];
      for (const entry of manifest.files) {
        manifestPaths.add(entry.path);
        const cur = local.files.get(entry.path);
        if (!cur || cur.size !== entry.size || cur.sha256 !== entry.sha256) {
          toDownload.push(entry);
        }
      }

      const toDelete = [];
      for (const rel of local.files.keys()) {
        if (rel.startsWith('public/') && !manifestPaths.has(rel)) {
          toDelete.push(rel);
        }
      }

      updateState.version = manifest.version || null;
      if (toDownload.length === 0 && toDelete.length === 0) {
        updateState.manifestHash = manifest.manifestHash || null;
        updateState.lastUpdate = {
          status: 'up-to-date',
          updatedFiles: 0,
          deletedFiles: 0,
          selfUpdated: false,
          error: null,
          checkedAt: Date.now(),
        };
        if (!quiet) {
          const shortHash = manifest.manifestHash ? ` · ${manifest.manifestHash.slice(0, 8)}` : '';
          console.log(`客户端已是最新 (v${manifest.version || '?'}${shortHash})`);
        }
        return {
          ok: true,
          status: 'up-to-date',
          version: manifest.version || null,
          manifestHash: manifest.manifestHash || null,
          updatedFiles: 0,
          deletedFiles: 0,
          selfUpdated: false,
        };
      }

      const totalBytes = toDownload.reduce((n, f) => n + f.size, 0);
      if (!quiet) {
        const delHint = toDelete.length ? `，清理 ${toDelete.length} 个旧文件` : '';
        console.log(
          `发现客户端更新 v${manifest.version || '?'}：需同步 ${toDownload.length} 个文件（${formatBytes(totalBytes)}）${delHint}...`,
        );
      }

      fs.rmSync(stagingRoot, { recursive: true, force: true });
      fs.mkdirSync(stagingRoot, { recursive: true });

      const staged = [];
      let nextIdx = 0;
      let doneCount = 0;
      const worker = async () => {
        while (true) {
          const i = nextIdx++;
          if (i >= toDownload.length) return;
          const entry = toDownload[i];
          const stagedPath = await downloadFileVerified(entry);
          staged.push({ entry, stagedPath });
          doneCount++;
          if (!quiet) {
            console.log(`  [${doneCount}/${toDownload.length}] ${entry.path} (${formatBytes(entry.size)})`);
          }
        }
      };

      const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, toDownload.length)) }, () => worker());
      await Promise.all(workers);

      let selfUpdateItem = null;
      for (const item of staged) {
        if (item.entry.path === 'scripts/local-client.mjs') {
          selfUpdateItem = item;
          continue;
        }
        const targetPath = path.resolve(clientRoot, item.entry.path);
        if (!targetPath.startsWith(publicRoot + path.sep)) {
          throw new Error(`拒绝写入 public 外部路径：${item.entry.path}`);
        }
        replaceFileSafe(item.stagedPath, targetPath);
      }

      for (const rel of toDelete) {
        const targetPath = path.resolve(clientRoot, rel);
        if (targetPath.startsWith(publicRoot + path.sep)) {
          fs.rmSync(targetPath, { force: true });
        }
      }
      if (toDelete.length > 0) pruneEmptyDirs(publicRoot);

      let selfUpdated = false;
      if (selfUpdateItem) {
        replaceFileSafe(selfUpdateItem.stagedPath, scriptFile);
        selfUpdated = true;
      }

      const afterScan = scanLocalState();
      updateState.localHashes = afterScan.localHashes;
      updateState.manifestHash = manifest.manifestHash || null;
      updateState.lastUpdate = {
        status: 'updated',
        updatedFiles: toDownload.length,
        deletedFiles: toDelete.length,
        selfUpdated,
        error: null,
        checkedAt: Date.now(),
      };

      if (!quiet) {
        const shortHash = manifest.manifestHash ? ` · ${manifest.manifestHash.slice(0, 8)}` : '';
        console.log(`客户端更新完成 (v${manifest.version || '?'}${shortHash})`);
      }

      return {
        ok: true,
        status: 'updated',
        version: manifest.version || null,
        manifestHash: manifest.manifestHash || null,
        updatedFiles: toDownload.length,
        deletedFiles: toDelete.length,
        selfUpdated,
      };
    } catch (err) {
      const msg = err?.message || String(err);
      updateState.lastUpdate = {
        status: 'error',
        updatedFiles: 0,
        deletedFiles: 0,
        selfUpdated: false,
        error: msg,
        checkedAt: Date.now(),
      };
      if (!quiet) {
        console.warn(`检查更新未完成（${msg}），继续使用本地现有版本。`);
      }
      return { ok: false, status: 'error', error: msg };
    } finally {
      fs.rmSync(stagingRoot, { recursive: true, force: true });
      updateState.updating = false;
      activeUpdatePromise = null;
    }
  })();

  return activeUpdatePromise;
}

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(body.length),
  });
  res.end(body);
}

let actualPort = port0;

function isAllowedLocalOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://127.0.0.1:${actualPort}` || origin === `http://localhost:${actualPort}`;
}

const httpServer = http.createServer((req, res) => {
  try {
    let pathname = decodeURIComponent((req.url || '/').split('?')[0]);

    if (pathname === '/__client/status') {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
      return sendJson(res, 200, {
        ok: true,
        localClient: true,
        canUpdate: updateState.canUpdate,
        updating: updateState.updating,
        serverUrl,
        version: updateState.version,
        manifestHash: updateState.manifestHash,
        localHashes: updateState.localHashes,
        lastUpdate: updateState.lastUpdate,
      });
    }

    if (pathname === '/__client/update') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
      if (req.headers['x-aotai-client'] !== '1' || !isAllowedLocalOrigin(req)) {
        return sendJson(res, 403, { ok: false, error: 'forbidden' });
      }
      if (!updateState.canUpdate) {
        return sendJson(res, 400, {
          ok: false,
          status: updateState.lastUpdate.status,
          error: disableUpdate
            ? '已通过 --no-update 关闭自动更新'
            : isGitCheckout && !forceUpdate
              ? '源码仓库默认跳过自动更新（如需同步请加 --update）'
              : '未配置有效的服务端地址',
        });
      }
      syncClientUpdate({ quiet: false }).then((result) => {
        sendJson(res, result.ok ? 200 : 502, {
          ...result,
          needsRestart: !!result.selfUpdated,
        });
      });
      return;
    }

    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(publicRoot, '.' + pathname);
    if (file !== publicRoot && !file.startsWith(publicRoot + path.sep)) return res.writeHead(403).end('403');
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return res.writeHead(404).end('404');
      const headers = {
        'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'bytes',
      };
      const range = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
      if (match && (match[1] !== '' || match[2] !== '')) {
        let start;
        let end;
        if (match[1] === '') {
          start = Math.max(0, stat.size - Number(match[2]));
          end = stat.size - 1;
        } else {
          start = Number(match[1]);
          end = match[2] === '' ? stat.size - 1 : Number(match[2]);
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= stat.size) {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        end = Math.min(end, stat.size - 1);
        res.writeHead(206, {
          ...headers,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  } catch {
    res.writeHead(400).end('400');
  }
});

function openBrowser(url) {
  if (process.platform === 'win32') {
    const opener = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
    execFile(opener, ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (err) => {
      if (err) console.warn('请在浏览器中手动打开', url);
    });
  } else if (process.platform === 'darwin') {
    execFile('open', [url], (err) => {
      if (err) console.warn('请在浏览器中手动打开', url);
    });
  }
}

function listen(port, attempt) {
  const onError = (err) => {
    if (err && err.code === 'EADDRINUSE' && attempt < 10) {
      listen(port + 1, attempt + 1);
      return;
    }
    console.error('本地客户端监听失败：', err?.message || err);
    process.exit(1);
  };
  httpServer.once('error', onError);
  httpServer.listen(port, '127.0.0.1', () => {
    httpServer.off('error', onError);
    actualPort = httpServer.address().port;
    const query = serverUrl ? '?server=' + encodeURIComponent(serverUrl) : '';
    const url = `http://127.0.0.1:${actualPort}/${query}`;
    process.send?.({ type: 'listening', port: actualPort, update: updateState.lastUpdate });
    console.log('本地客户端 ' + url);
    console.log(serverUrl ? '联机服务 ' + serverUrl : '未指定服务端，将使用当前页面地址');
    console.log('退出：Ctrl+C');
    if (autoOpen) openBrowser(url);
  });
}

async function main() {
  if (canUpdate) {
    const result = await syncClientUpdate({ quiet: false });
    if (result.ok && result.selfUpdated && !alreadyUpdated) {
      console.log('客户端启动脚本已更新，正在重新启动...');
      const childArgs = [scriptFile, ...args, '--updated'];
      const hasIpc = typeof process.send === 'function';
      const child = spawn(process.execPath, childArgs, {
        stdio: hasIpc ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit',
        env: process.env,
      });
      if (hasIpc) child.on('message', (msg) => process.send?.(msg));
      const forwardSignal = (sig) => {
        try { child.kill(sig); } catch {}
      };
      process.on('SIGINT', () => forwardSignal('SIGINT'));
      process.on('SIGTERM', () => forwardSignal('SIGTERM'));
      child.on('exit', (code, signal) => {
        process.exit(code ?? (signal ? 1 : 0));
      });
      child.on('error', (err) => {
        console.warn('重启新版启动脚本失败，继续运行当前进程：', err?.message || err);
        listen(port0, 0);
      });
      return;
    }
  } else if (isGitCheckout && !forceUpdate && !disableUpdate && httpBase) {
    console.log('检测到源码仓库，已跳过自动更新（如需强制同步请加 --update）');
  }
  listen(port0, 0);
}

main();
