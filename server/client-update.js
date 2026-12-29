// Incremental client update manifest and allowlisted file delivery.
// Zero external dependencies; tracks public/** and scripts/local-client.mjs (when present).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CACHE_TTL_MS = 5000;
const SKIP_NAMES = new Set(['node_modules', '__pycache__']);
const NO_GZIP_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.zip', '.gz', '.br', '.woff2', '.mp3']);

function sha256File(filePath) {
  const data = fs.readFileSync(filePath);
  return {
    size: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
  };
}

function walkPublic(publicDir, rootDir, out) {
  const entries = fs.readdirSync(publicDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_NAMES.has(entry.name)) continue;
    const full = path.join(publicDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      walkPublic(full, rootDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      out.push({ rel, full });
    }
  }
}

export function createClientUpdater({ rootDir, publicDir, version, protocol, map, rulesVersion }) {
  const fileCache = new Map(); // rel -> { size, mtimeMs, sha256 }
  let cachedManifest = null;
  let cachedAt = 0;

  function buildManifest(force = false) {
    const now = Date.now();
    if (!force && cachedManifest && now - cachedAt < CACHE_TTL_MS) {
      return cachedManifest;
    }

    const found = [];
    if (fs.existsSync(publicDir)) walkPublic(publicDir, rootDir, found);

    const localClientScript = path.join(rootDir, 'scripts', 'local-client.mjs');
    try {
      const st = fs.lstatSync(localClientScript);
      if (st.isFile() && !st.isSymbolicLink()) {
        found.push({ rel: 'scripts/local-client.mjs', full: localClientScript });
      }
    } catch {
      // Minimal server-only deployments without scripts/ remain supported.
    }

    found.sort((a, b) => a.rel.localeCompare(b.rel));
    const seen = new Set();
    const files = [];
    const byPath = new Map();
    const hashLines = [];
    let totalBytes = 0;

    for (const { rel, full } of found) {
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      seen.add(rel);

      let meta = fileCache.get(rel);
      if (!meta || meta.size !== st.size || meta.mtimeMs !== st.mtimeMs) {
        const hashed = sha256File(full);
        meta = { size: hashed.size, mtimeMs: st.mtimeMs, sha256: hashed.sha256 };
        fileCache.set(rel, meta);
      }

      const item = { path: rel, size: meta.size, sha256: meta.sha256 };
      files.push(item);
      byPath.set(rel, { ...item, full });
      totalBytes += meta.size;
      hashLines.push(`${rel}:${meta.size}:${meta.sha256}`);
    }

    for (const key of fileCache.keys()) {
      if (!seen.has(key)) fileCache.delete(key);
    }

    const manifestHash = crypto
      .createHash('sha256')
      .update(hashLines.join('\n'))
      .digest('hex');

    const payloadObj = {
      ok: true,
      format: 1,
      version,
      protocol,
      map,
      rulesVersion,
      manifestHash,
      fileCount: files.length,
      totalBytes,
      files,
    };
    const jsonBuffer = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const gzipBuffer = zlib.gzipSync(jsonBuffer, { level: 6 });

    cachedManifest = {
      ...payloadObj,
      byPath,
      jsonBuffer,
      gzipBuffer,
    };
    cachedAt = now;
    return cachedManifest;
  }

  function corsHeaders() {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': 'no-store',
    };
  }

  function acceptsGzip(req) {
    return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  }

  function handleRequest(req, res, parsedUrl) {
    const pathname = parsedUrl.pathname;
    if (pathname !== '/api/client-manifest' && pathname !== '/api/client-file') {
      return false;
    }
    const cors = corsHeaders();
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, cors);
      res.end('Method Not Allowed');
      return true;
    }

    if (pathname === '/api/client-manifest') {
      const manifest = buildManifest();
      const etag = `"${manifest.manifestHash}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ...cors, ETag: etag });
        res.end();
        return true;
      }
      const useGzip = acceptsGzip(req);
      const body = useGzip ? manifest.gzipBuffer : manifest.jsonBuffer;
      const headers = {
        ...cors,
        'Content-Type': 'application/json; charset=utf-8',
        ETag: etag,
        Vary: 'Accept-Encoding',
        'Content-Length': String(body.length),
      };
      if (useGzip) headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    }

    // /api/client-file?path=...
    const requestedPath = String(parsedUrl.searchParams.get('path') || '');
    const manifest = buildManifest();
    const entry = manifest.byPath.get(requestedPath);
    if (!entry) {
      res.writeHead(404, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'not_found' }));
      return true;
    }

    fs.readFile(entry.full, (err, raw) => {
      if (err) {
        res.writeHead(404, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'read_failed' }));
        return true;
      }
      const actualSha = crypto.createHash('sha256').update(raw).digest('hex');
      if (actualSha !== entry.sha256 || raw.length !== entry.size) {
        // File changed on disk mid-window: invalidate cache so next manifest reflects it.
        cachedAt = 0;
      }
      const ext = path.extname(entry.path).toLowerCase();
      const shouldGzip = acceptsGzip(req) && raw.length >= 512 && !NO_GZIP_EXT.has(ext);
      const sendBody = (body, gzipped) => {
        const headers = {
          ...cors,
          'Content-Type': 'application/octet-stream',
          'X-File-Sha256': actualSha,
          'X-File-Size': String(raw.length),
          Vary: 'Accept-Encoding',
          'Content-Length': String(body.length),
        };
        if (gzipped) headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        res.end(req.method === 'HEAD' ? undefined : body);
      };
      if (!shouldGzip) {
        sendBody(raw, false);
        return;
      }
      zlib.gzip(raw, { level: 6 }, (zErr, gz) => {
        if (zErr || gz.length >= raw.length) sendBody(raw, false);
        else sendBody(gz, true);
      });
    });
    return true;
  }

  return {
    getManifest: buildManifest,
    handleRequest,
  };
}
