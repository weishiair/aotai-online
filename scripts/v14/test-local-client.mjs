import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createClientUpdater } from '../../server/client-update.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = fs.readFileSync(path.join(root, 'scripts/local-client.mjs'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build-client.mjs'), 'utf8');
const net = fs.readFileSync(path.join(root, 'public/js/net.js'), 'utf8');
assert.match(source, /--server/);
assert.match(source, /public/);
assert.match(source, /\/api\/client-manifest/);
assert.match(source, /\/__client\/update/);
assert.match(build, /copyFileSync/);
assert.match(build, /%~dp0/);
assert.match(build, /139\.155\.98\.188:8787/);
assert.match(net, /AOTAI_SERVER/);
assert.match(net, /URLSearchParams\(location\.search\)/);
assert.match(net, /wss:/);

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'aotai-client-update-test-'));

function writeFiles(baseDir, map) {
  for (const [rel, content] of Object.entries(map)) {
    const full = path.join(baseDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

async function startMockUpdateServer(serverDir, { tamperPath = () => false, onFileRequest = () => {} } = {}) {
  const updater = createClientUpdater({
    rootDir: serverDir,
    publicDir: path.join(serverDir, 'public'),
    version: '1.4.2-test',
    protocol: 4,
    map: 'v14-test',
    rulesVersion: '1.4.2',
  });
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/api/client-file') {
      const p = u.searchParams.get('path') || '';
      onFileRequest(p);
      if (tamperPath(p)) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end('CORRUPTED_BYTES');
        return;
      }
    }
    if (updater.handleRequest(req, res, u)) return;
    res.writeHead(404).end('not found');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
    updater,
    close: () => new Promise((resolve) => srv.close(resolve)),
  };
}

function startLocalClient(clientDir, extraArgs = [], envExtra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(clientDir, 'scripts/local-client.mjs'), '--port', '0', ...extraArgs],
      {
        cwd: clientDir,
        env: { ...process.env, AOTAI_UPDATE_TIMEOUT_MS: '3000', ...envExtra },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`local-client startup timeout\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 10000);
    child.once('message', (msg) => {
      if (msg && msg.type === 'listening') {
        clearTimeout(timer);
        resolve({
          child,
          port: msg.port,
          update: msg.update,
          url: `http://127.0.0.1:${msg.port}`,
          getOutput: () => ({ stdout, stderr }),
          stop: () => new Promise((done) => {
            if (child.exitCode !== null) return done();
            child.once('exit', () => done());
            child.kill('SIGTERM');
          }),
        });
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`local-client exited early (${code})\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

try {
  // 1. Setup mock server with public/ + scripts/local-client.mjs
  const serverDir = path.join(tmpBase, 'server');
  const compressibleText = 'console.log("aotai update payload");\n'.repeat(80);
  writeFiles(serverDir, {
    'public/index.html': '<!doctype html><html><body>v2-new</body></html>',
    'public/js/new.js': compressibleText,
    'public/same.txt': 'unchanged-content-12345',
    'server/secret.txt': 'do-not-expose',
    'scripts/local-client.mjs': source,
  });

  const requestedFiles = [];
  let shouldTamper = false;
  const mock = await startMockUpdateServer(serverDir, {
    tamperPath: (p) => shouldTamper && p === 'public/index.html',
    onFileRequest: (p) => requestedFiles.push(p),
  });

  try {
    // 1a. Manifest endpoint, ETag 304, gzip, and traversal rejection
    const mRes = await fetch(`${mock.baseUrl}/api/client-manifest`);
    assert.equal(mRes.status, 200);
    const etag = mRes.headers.get('etag');
    assert.ok(etag && etag.startsWith('"'));
    const manifest = await mRes.json();
    assert.equal(manifest.ok, true);
    assert.equal(manifest.version, '1.4.2-test');
    assert.ok(manifest.files.some((f) => f.path === 'public/index.html'));
    assert.ok(!manifest.files.some((f) => f.path.includes('secret')));

    const m304 = await fetch(`${mock.baseUrl}/api/client-manifest`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(m304.status, 304);

    // Raw HTTP check for gzip compression on compressible file
    const gzCheck = await new Promise((resolve, reject) => {
      const req = http.get(
        `${mock.baseUrl}/api/client-file?path=${encodeURIComponent('public/js/new.js')}`,
        { headers: { 'Accept-Encoding': 'gzip' } },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
        },
      );
      req.on('error', reject);
    });
    assert.equal(gzCheck.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gzCheck.body).toString('utf8'), compressibleText);

    // Path traversal / non-allowlisted paths must be 404
    for (const bad of ['../server/secret.txt', 'server/secret.txt', 'public/../server/secret.txt', 'public/missing.js']) {
      const badRes = await fetch(`${mock.baseUrl}/api/client-file?path=${encodeURIComponent(bad)}`);
      assert.equal(badRes.status, 404, `Expected 404 for ${bad}`);
    }

    // 2. End-to-end startup incremental sync + delete obsolete + skip unchanged
    requestedFiles.length = 0;
    const clientDir = path.join(tmpBase, 'client-pkg');
    writeFiles(clientDir, {
      'scripts/local-client.mjs': source,
      'public/index.html': '<!doctype html><html><body>v1-old</body></html>',
      'public/same.txt': 'unchanged-content-12345',
      'public/obsolete.txt': 'delete-me',
      'public/nested/old.txt': 'delete-me-too',
    });

    const client = await startLocalClient(clientDir, ['--server', mock.wsUrl]);
    try {
      assert.equal(client.update.status, 'updated');
      assert.equal(client.update.updatedFiles, 2);
      assert.equal(client.update.deletedFiles, 2);
      assert.equal(fs.readFileSync(path.join(clientDir, 'public/index.html'), 'utf8'), '<!doctype html><html><body>v2-new</body></html>');
      assert.equal(fs.readFileSync(path.join(clientDir, 'public/js/new.js'), 'utf8'), compressibleText);
      assert.equal(fs.existsSync(path.join(clientDir, 'public/obsolete.txt')), false);
      assert.equal(fs.existsSync(path.join(clientDir, 'public/nested')), false);
      assert.equal(requestedFiles.includes('public/same.txt'), false, 'unchanged file must not be downloaded');

      const statusRes = await fetch(`${client.url}/__client/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = await statusRes.json();
      assert.equal(statusJson.localClient, true);
      assert.equal(statusJson.canUpdate, true);
      assert.equal(statusJson.manifestHash, manifest.manifestHash);

      // CSRF protection on POST /__client/update
      const unauth = await fetch(`${client.url}/__client/update`, { method: 'POST' });
      assert.equal(unauth.status, 403);

      // 3. Mid-session update via POST /__client/update
      fs.writeFileSync(path.join(serverDir, 'public/index.html'), '<!doctype html><html><body>v3-live</body></html>');
      mock.updater.getManifest(true);
      const liveUpd = await fetch(`${client.url}/__client/update`, {
        method: 'POST',
        headers: { 'X-Aotai-Client': '1' },
      });
      assert.equal(liveUpd.status, 200);
      const liveJson = await liveUpd.json();
      assert.equal(liveJson.ok, true);
      assert.equal(liveJson.updatedFiles, 1);

      const servedHtml = await fetch(`${client.url}/`);
      assert.equal(servedHtml.headers.get('cache-control'), 'no-store');
      assert.equal(await servedHtml.text(), '<!doctype html><html><body>v3-live</body></html>');

      // 4. Hash mismatch aborts safely without modifying live files
      fs.writeFileSync(path.join(serverDir, 'public/index.html'), '<!doctype html><html><body>v4-tampered</body></html>');
      mock.updater.getManifest(true);
      shouldTamper = true;
      const failUpd = await fetch(`${client.url}/__client/update`, {
        method: 'POST',
        headers: { 'X-Aotai-Client': '1' },
      });
      shouldTamper = false;
      assert.equal(failUpd.status, 502);
      const failJson = await failUpd.json();
      assert.equal(failJson.ok, false);
      assert.equal(fs.readFileSync(path.join(clientDir, 'public/index.html'), 'utf8'), '<!doctype html><html><body>v3-live</body></html>');
      assert.equal(fs.existsSync(path.join(clientDir, '.update-staging')), false);
    } finally {
      await client.stop();
    }

    // 5. Self-update of scripts/local-client.mjs + clean relaunch
    const selfDir = path.join(tmpBase, 'client-self-update');
    writeFiles(selfDir, {
      'scripts/local-client.mjs': source + '\n// older-client-marker\n',
      'public/index.html': '<!doctype html><html><body>v4-tampered</body></html>',
      'public/js/new.js': compressibleText,
      'public/same.txt': 'unchanged-content-12345',
    });
    const selfClient = await startLocalClient(selfDir, ['--server', mock.wsUrl]);
    try {
      assert.equal(fs.readFileSync(path.join(selfDir, 'scripts/local-client.mjs'), 'utf8'), source);
      assert.equal(selfClient.update.status, 'up-to-date');
    } finally {
      await selfClient.stop();
    }

    // 6. Git checkout safety guard & --no-update
    const gitDir = path.join(tmpBase, 'client-git');
    writeFiles(gitDir, {
      '.git/HEAD': 'ref: refs/heads/dev\n',
      'scripts/local-client.mjs': source,
      'public/index.html': 'local-dev-html',
    });
    const gitClient = await startLocalClient(gitDir, ['--server', mock.wsUrl]);
    try {
      assert.equal(gitClient.update.status, 'git-skipped');
      assert.equal(fs.readFileSync(path.join(gitDir, 'public/index.html'), 'utf8'), 'local-dev-html');
    } finally {
      await gitClient.stop();
    }

    const noUpdDir = path.join(tmpBase, 'client-no-update');
    writeFiles(noUpdDir, {
      'scripts/local-client.mjs': source,
      'public/index.html': 'keep-me',
    });
    const noUpdClient = await startLocalClient(noUpdDir, ['--server', mock.wsUrl, '--no-update']);
    try {
      assert.equal(noUpdClient.update.status, 'disabled');
      assert.equal(fs.readFileSync(path.join(noUpdDir, 'public/index.html'), 'utf8'), 'keep-me');
    } finally {
      await noUpdClient.stop();
    }

    // 7. Offline server fallback still launches cleanly
    const offlineDir = path.join(tmpBase, 'client-offline');
    writeFiles(offlineDir, {
      'scripts/local-client.mjs': source,
      'public/index.html': 'offline-ok',
    });
    const closedPort = 10000 + crypto.randomInt(40000);
    const offlineClient = await startLocalClient(offlineDir, ['--server', `ws://127.0.0.1:${closedPort}`]);
    try {
      assert.equal(offlineClient.update.status, 'error');
      const res = await fetch(`${offlineClient.url}/`);
      assert.equal(await res.text(), 'offline-ok');
    } finally {
      await offlineClient.stop();
    }
  } finally {
    await mock.close();
  }
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}

console.log('PASS local client incremental auto-update, security, self-update, and offline fallback');
