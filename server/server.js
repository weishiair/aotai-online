// =====================================================================
// 鳌太线 · 联机穿越 —— 零依赖服务器
//   · 静态文件服务（public/）
//   · 手写 WebSocket（无 npm 依赖）：同一局域网内多端实时同步
//   · 内置 3 名机器人驴友（沿路线行走 + 偶尔聊天），便于单人体验联机效果
// 运行：node server/server.js   （BOTS=0 可关闭机器人，PORT 可改端口）
//       默认禁止客户端手动开关暴风雪；演示/联调可 WEATHER_CTRL=1 node server/server.js
// =====================================================================
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  MAP_VERSION,
  LIMIT_X,
  LIMIT_Z,
  ROUTE_KM,
  WAYPOINTS,
} from '../public/shared/mountain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT0 = Number(process.env.PORT || 8787);
const MAX_CLIENTS = 24;
const BOTS_ENABLED = process.env.BOTS !== '0';
// 默认 false：联机模式天气完全由服务端自然周期控制，保证竞速公平；
// 需要演示手动切换暴风雪时用 WEATHER_CTRL=1 启动。
const ALLOW_MANUAL_WEATHER = process.env.WEATHER_CTRL === '1';

// ---------------- v0.6 Phase 3：服务端权威昼夜时钟 ----------------
// 默认 8 分钟一昼夜；开局 06:20 清晨，玩家进入即可看到秦岭日出金顶。
// 用启动时刻 + 已流逝时间推导全局 dayTime ∈ [0,1)：0=00:00，0.25=06:00，0.5=12:00，0.75=18:00。
const DAY_LEN_SEC = Math.max(20, Number(process.env.DAY_LEN || 480) || 480);
const DAY_START_DAY_TIME = 6.33 / 24;
const DAY_CLOCK_START = Date.now();
function dayState() {
  const elapsed = (Date.now() - DAY_CLOCK_START) / 1000;
  const dayTime = (((DAY_START_DAY_TIME + elapsed / DAY_LEN_SEC) % 1) + 1) % 1;
  return {
    dayTime: Number(dayTime.toFixed(5)),
    dayLenSec: DAY_LEN_SEC,
    isNight: dayTime < 0.23 || dayTime >= 0.81,
  };
}

import { v13Front, manualV13, v13Day } from '../public/shared/weather.js';
import { Room, brief, snapshot } from '../public/shared/room.js';
import { createClientUpdater } from './client-update.js';
import { initHeightField } from '../public/shared/height.js';
import { MODES, PROTOCOL, RULES_VERSION } from '../public/shared/catalog.js';

const ROOT_DIR = path.join(__dirname, '..');
let APP_VERSION = RULES_VERSION;
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  if (pkg?.version) APP_VERSION = String(pkg.version);
} catch {
  // Fallback to RULES_VERSION when package.json is absent.
}
const clientUpdater = createClientUpdater({
  rootDir: ROOT_DIR,
  publicDir: PUBLIC_DIR,
  version: APP_VERSION,
  protocol: PROTOCOL,
  map: MAP_VERSION,
  rulesVersion: RULES_VERSION,
});
// Warm manifest cache at startup so first update check responds immediately.
clientUpdater.getManifest(true);

{
  const bytes = fs.readFileSync(path.join(PUBLIC_DIR, 'shared/pass-v14.bin'));
  await initHeightField(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}
// ---------------- 静态文件 ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};
const server = http.createServer((req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (clientUpdater.handleRequest(req, res, parsedUrl)) return;
    let urlPath = decodeURIComponent(parsedUrl.pathname);
    if (urlPath === '/api/rooms') {
      const cors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Cache-Control': 'no-store',
      };
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        res.end();
        return;
      }
      res.writeHead(200, { ...cors, 'Content-Type': MIME['.json'] });
      res.end(JSON.stringify(lobbySummary()));
      return;
    }
    if (urlPath === '/') urlPath = '/index.html';
    const file = path.resolve(PUBLIC_DIR, '.' + urlPath);
    if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end('403');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('404 Not Found');
        return;
      }
      // Revalidate the browser's copy on every visit, including after a release.
      const etag = '"' + crypto.createHash('sha256').update(data).digest('hex') + '"';
      const headers = {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'ETag': etag,
        'Accept-Ranges': 'bytes',
      };
      if ((req.method === 'GET' || req.method === 'HEAD') && req.headers['if-none-match'] === etag) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      // 支持 Range 分片请求以兼容音频跳转与断点续传。
      const range = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match && (match[1] !== '' || match[2] !== '')) {
          const size = data.length;
          let start;
          let end;
          if (match[1] === '') {
            start = Math.max(0, size - Number(match[2]));
            end = size - 1;
          } else {
            start = Number(match[1]);
            end = match[2] === '' ? size - 1 : Number(match[2]);
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
            res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
            res.end();
            return;
          }
          end = Math.min(end, size - 1);
          const chunk = data.subarray(start, end + 1);
          res.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': chunk.length,
          });
          res.end(req.method === 'HEAD' ? undefined : chunk);
          return;
        }
      }
      res.writeHead(200, { ...headers, 'Content-Length': data.length });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  } catch {
    res.writeHead(400);
    res.end('400');
  }
});

// ---------------- WebSocket 帧编解码 ----------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function makeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}
function sendRaw(conn, opcode, payload) {
  try {
    if (!conn.socket.destroyed) conn.socket.write(makeFrame(opcode, payload));
  } catch {
    /* 忽略 */
  }
}
function sendJSON(conn, obj) {
  sendRaw(conn, 0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
}

function feed(conn, chunk) {
  conn.buf = conn.buf.length ? Buffer.concat([conn.buf, chunk]) : chunk;
  while (true) {
    const b = conn.buf;
    if (b.length < 2) return;
    const fin = (b[0] & 0x80) !== 0;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f,
      off = 2;
    if (len === 126) {
      if (b.length < 4) return;
      len = b.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (b.length < 10) return;
      len = Number(b.readBigUInt64BE(2));
      off = 10;
    }
    if (len > 1 << 20) {
      drop(conn, 'frame too large');
      return;
    }
    let mask = null;
    if (masked) {
      if (b.length < off + 4) return;
      mask = b.subarray(off, off + 4);
      off += 4;
    }
    if (b.length < off + len) return;
    const payload = Buffer.from(b.subarray(off, off + len));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    conn.buf = b.subarray(off + len);
    conn.seenAlive = true;

    if (opcode === 0x8) {
      try {
        conn.socket.write(makeFrame(0x8, Buffer.alloc(0)));
      } catch {}
      drop(conn, 'close');
      return;
    }
    if (opcode === 0x9) {
      sendRaw(conn, 0xa, payload);
      continue;
    } // ping → pong
    if (opcode === 0xa) continue; // pong
    if (opcode === 0x1 || opcode === 0x0) {
      conn.frag = opcode === 0x1 ? payload : Buffer.concat([conn.frag || Buffer.alloc(0), payload]);
      if (conn.frag.length > 1 << 20) {
        drop(conn, 'frag too large');
        return;
      }
      if (!fin) continue;
      const text = conn.frag.toString('utf8');
      conn.frag = null;
      try {
        handleMsg(conn, JSON.parse(text));
      } catch {
        /* 坏消息忽略 */
      }
      continue;
    }
    // 其它 opcode（二进制等）忽略
  }
}

// ---------------- 房间状态 ----------------
const clients = new Set();
let nextId = 1;
const COLORS = [
  '#ff6b6b',
  '#4ecdc4',
  '#ffd93d',
  '#6c5ce7',
  '#00b894',
  '#e17055',
  '#0984e3',
  '#e84393',
  '#2d98da',
  '#f7b731',
];
let colorCursor = 0;
const rooms = new Map();
// 按地图版本、模式读取，避免把旧坐标画在新地形上。
const memorialFile = process.env.MEMORIAL_DB || path.join(ROOT_DIR, 'runtime', 'memorials.sqlite');
let memorialDb;
function openMemorials() {
  if (memorialDb) return memorialDb;
  if (memorialFile !== ':memory:') fs.mkdirSync(path.dirname(memorialFile), { recursive: true });
  const db = new DatabaseSync(memorialFile, { timeout: 1000 });
  db.exec(`CREATE TABLE IF NOT EXISTS memorials (
    map TEXT NOT NULL, mode TEXT NOT NULL, run TEXT NOT NULL, created INTEGER NOT NULL, record TEXT NOT NULL,
    UNIQUE(map, mode, run, created)
  );
  CREATE INDEX IF NOT EXISTS recent_memorials ON memorials(map, mode, created DESC)`);
  memorialDb = db;
  return db;
}
function saveMemorial(mode, record) {
  try {
    openMemorials().prepare('INSERT OR IGNORE INTO memorials (map, mode, run, created, record) VALUES (?, ?, ?, ?, ?)')
      .run(MAP_VERSION, mode, record.runId, record.createdAt, JSON.stringify(record));
  } catch (error) {
    console.error('纪念点写入失败，本次记录仅保留在房间内', error.message);
  }
}
function recentMemorials(mode) {
  try {
    return openMemorials().prepare(`SELECT record FROM memorials WHERE map = ? AND mode = ?
      ORDER BY created DESC, rowid DESC LIMIT 24`).all(MAP_VERSION, mode).reverse().map(row => JSON.parse(row.record));
  } catch (error) {
    console.error('无法读取历史纪念点', error.message);
    return [];
  }
}

function getRoom(mode) {
  if (!Object.hasOwn(MODES, mode)) mode = 'roam';
  if (!rooms.has(mode)) rooms.set(mode, createRoomV13(mode));
  return rooms.get(mode);
}
// ---------------- v1.4 协议 3 房间：令牌恢复、单活连接、隔离旧协议 ----------------
const resumeTokens = new Map();
function createRoomV13(mode) {
  const members = new Map();
  const room = new Room(
    mode,
    (id, m) => {
      const c = members.get(id);
      if (c && !c.superseded) sendJSON(c, m);
    },
    Date.now(),
    crypto.randomInt(100000000),
    { bots: BOTS_ENABLED, onMemorial: record => saveMemorial(mode, record) },
  );
  room.memorials = recentMemorials(mode);
  const playerCairns = [];
  let nextCairnId = 1;
  const weather = { lastManual: -Infinity, phase: '' };
  function cleanText(s, max) {
    return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
  }
  function cleanName(s) { return cleanText(s, 12) || '驴友' + Math.floor(1000 + Math.random() * 9000); }
  function publicCairns() {
    return playerCairns.map((c) => ({ id: c.id, ownerName: c.ownerName, ry: c.ry, note: c.note, x: c.x, z: c.z }));
  }
  function weatherState() {
    const now = Date.now();
    const wx = room.weatherAt({ x: 0, z: 0 });
    return { ...wx, ...room.dayAt(), front: room.front, now };
  }
  function initMessage(conn, p, resumed = false) {
    return {
      t: 'init', resumed, map: MAP_VERSION, protocol: PROTOCOL, mode, rulesVersion: RULES_VERSION,
      story: room.legacy.story, travellers: room.legacy.travellers,
      id: p.id, name: p.name, color: p.color, state: snapshot(p, room), resumeToken: conn.resumeToken,
      players: room.publicPlayers().map((q) => brief(q, p)), hikers: room.hikerViews(),
      routeKm: ROUTE_KM, weather: weatherState(), ...room.dayAt(),
      allowManualWeather: ALLOW_MANUAL_WEATHER, leaderboard: room.entries, cairns: publicCairns(),
      memorials: room.publicMemorials(), hazardPlan: room.hazardPlan, serverTime: Date.now(),
    };
  }
  function sendInit(conn, p, resumed = false) {
    sendJSON(conn, initMessage(conn, p, resumed));
    if (!resumed) room.broadcast({ t: 'join', player: brief(p, p) }, p.id);
  }
  function bindConnection(conn, p, resumed) {
    const old = members.get(p.id);
    if (old && old !== conn) {
      old.superseded = true;
      old.player = null;
      sendJSON(old, { t: 'err', code: 'superseded', msg: '同一身份已在新的连接恢复' });
      try { old.socket.end(); } catch {}
    }
    conn.player = p;
    conn.room = api;
    conn.superseded = false;
    if (resumed) {
      p.connected = true;
      p.offlineRemainSec = null;
      sendInit(conn, p, true);
      members.set(p.id, conn);
      room.reconnect(p, Date.now());
      console.log('[~] resume', mode, '#' + p.id);
    } else {
      members.set(p.id, conn);
      sendInit(conn, p, false);
    }
  }
  function attachResume(conn, playerId) {
    const p = room.players.get(playerId);
    if (!p || p.stage === 'expired') {
      sendJSON(conn, { t: 'err', code: 'resume_expired', msg: '离线保留已过期或服务已重启，请返回准备页开始新局' });
      return false;
    }
    bindConnection(conn, p, true);
    return true;
  }
  function syncWeather(force = false) {
    const data = weatherState();
    if (force || weather.phase !== data.phase) room.broadcast({ t: 'weather', ...data });
    weather.phase = data.phase;
    if (ALLOW_MANUAL_WEATHER && !room.front.manualAtSim && Date.now() - weather.lastManual > 90000)
      room.front = v13Front(room.seed, mode);
  }
  function handleMsg(conn, msg) {
    const t = msg.t, now = Date.now();
    if (t === 'join') {
      if (conn.player || conn.superseded) return;
      if (msg.protocol !== PROTOCOL || msg.rulesVersion !== RULES_VERSION) {
        sendJSON(conn, { t: 'err', code: 'upgrade_required', msg: `服务器需要规则 ${RULES_VERSION} 和协议 ${PROTOCOL}，请升级客户端并刷新；已停止自动重连` });
        try { conn.socket.end(); } catch {}
        return;
      }
      if (!Object.hasOwn(MODES, msg.mode)) {
        sendJSON(conn, { t: 'err', code: 'invalid_mode', msg: '未知游戏模式' });
        return;
      }
      if (msg.map !== MAP_VERSION) {
        sendJSON(conn, { t: 'err', code: 'map_mismatch', msg: '地图版本不匹配，请用 v5.0 启动或离线独行' });
        return;
      }
      const name = cleanName(msg.name), color = COLORS[colorCursor++ % COLORS.length];
      const p = room.join({ id: conn.id, name, color }, now);
      const token = crypto.randomBytes(24).toString('base64url');
      conn.resumeToken = token;
      resumeTokens.set(token, { room: api, roomMode: mode, playerId: p.id });
      bindConnection(conn, p, false);
      console.log('[+] ' + mode + ' ' + name + ' #' + p.id);
      return;
    }
    if (t === 'resume') {
      if (conn.superseded) return;
      if (msg.protocol !== PROTOCOL || msg.rulesVersion !== RULES_VERSION) {
        sendJSON(conn, { t: 'err', code: 'upgrade_required', msg: '恢复请求协议版本不符，请升级客户端' });
        try { conn.socket.end(); } catch {}
        return;
      }
      if (conn.player) return;
      if (msg.map !== MAP_VERSION) {
        sendJSON(conn, { t: 'err', code: 'map_mismatch', msg: '恢复凭据属于不同地图，请用相同版本继续' });
        return;
      }
      if (typeof msg.token !== 'string' || msg.token.length < 20) {
        sendJSON(conn, { t: 'err', code: 'resume_expired', msg: '恢复凭据无效或已过期，请返回准备页开始新局' });
        return;
      }
      const rec = resumeTokens.get(msg.token);
      if (!rec || (msg.mode && rec.roomMode !== msg.mode)) {
        sendJSON(conn, { t: 'err', code: 'resume_expired', msg: '恢复凭据无效、已过期或服务已重启，请返回准备页开始新局' });
        return;
      }
      conn.resumeToken = msg.token;
      rec.room.attachResume(conn, rec.playerId);
      return;
    }
    const p = conn.player;
    if (!p || conn.superseded) return;
    // Only the active connection may deliberately give up this exact run.
    // A dropped socket or a reload still gets the normal recovery window.
    if (t === 'leave' && p.runId === msg.runId && members.get(p.id) === conn) {
      members.delete(p.id);
      resumeTokens.delete(conn.resumeToken);
      conn.player = null;
      conn.room = null;
      room.leave(p);
      sendJSON(conn, { t: 'left' });
      return;
    }
    if (t === 'action') { room.action(p, msg, now); return; }
    if (t === 'pos') { room.pos(p, msg, now); return; }
    if (t === 'chat') {
      if (now - conn.lastChat < 1200) return;
      conn.lastChat = now;
      const text = cleanText(msg.text, 120);
      if (!text) return;
      room.broadcast({ t: 'chat', id: conn.id, name: p.name, color: p.color, text }, conn.id);
      return;
    }
    if (t === 'weather') {
      if (!ALLOW_MANUAL_WEATHER || now - weather.lastManual < 8000) return;
      weather.lastManual = now;
      room.front = manualV13(room.front, room.simSec, !!msg.on, { x: 0 });
      syncWeather(true);
      return;
    }
    if (t === 'cairn') {
      if (now - (conn.lastCairn || 0) < 5000 || p.stage !== 'active') return;
      conn.lastCairn = now;
      const cx = Number.isFinite(+msg.x) ? Math.max(-LIMIT_X, Math.min(LIMIT_X, +msg.x)) : p.x;
      const cz = Number.isFinite(+msg.z) ? Math.max(-LIMIT_Z, Math.min(LIMIT_Z, +msg.z)) : p.z;
      if (Math.hypot(cx - p.x, cz - p.z) > 18) return;
      const owned = playerCairns.filter((c) => c.ownerId === conn.id);
      if (owned.length >= 3) playerCairns.splice(playerCairns.indexOf(owned[0]), 1);
      if (playerCairns.length >= 36) playerCairns.shift();
      playerCairns.push({ id: nextCairnId++, ownerId: conn.id, ry: p.ry, note: [0, 1, 2].includes(msg.note) ? msg.note : 0, ownerName: p.name, x: +cx.toFixed(2), z: +cz.toFixed(2), createdAt: now });
      room.broadcast({ t: 'cairn_sync', cairns: publicCairns() });
      room.broadcast({ t: 'event', kind: 'cairn', id: conn.id, name: p.name });
      return;
    }
    if (t === 'ping') sendJSON(conn, { t: 'pong', ts: msg.ts });
  }
  setInterval(() => {
    syncWeather();
    // A disconnected partner can still be due a team result. Keep its small
    // run record until then, but release stale tokens and receipt snapshots.
    for (const [token, r] of resumeTokens) {
      if (r.room !== api) continue;
      const p = room.players.get(r.playerId);
      if (!p || p.stage === 'expired') resumeTokens.delete(token);
    }
    for (const p of room.players.values()) {
      if (p.stage !== 'expired') continue;
      p.receipts.clear();
      if (!p.team || p.result?.teamStatus) room.players.delete(p.id);
    }
  }, 5000);
  setInterval(() => room.tick(Date.now()), 250);
  function disconnect(conn) {
    if (!conn || conn.superseded || !conn.player) return;
    const p = conn.player;
    if (members.get(p.id) === conn) members.delete(p.id);
    conn.player = null;
    room.disconnect(p, Date.now());
  }
  function summary() {
    const list = room.publicPlayers()
      .filter((p) => p.stage !== 'expired')
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        stage: p.stage,
        connected: p.connected !== false,
        teamed: !!p.team,
        down: !!p.down,
        outcome: p.outcome || null,
      }));
    const online = list.filter((p) => p.connected);
    const active = online.filter((p) => p.stage === 'active' || p.stage === 'down');
    const shopping = online.filter((p) => p.stage === 'shopping');
    return {
      mode,
      count: online.length,
      total: list.length,
      active: active.length,
      shopping: shopping.length,
      players: online.slice(0, 12),
    };
  }
  const api = { handleMsg, attachResume, disconnect, summary };
  return api;
}
function lobbySummary() {
  const byMode = {};
  let totalPlayers = 0;
  for (const mode of Object.keys(MODES)) {
    const r = rooms.get(mode);
    const info = r ? r.summary() : { mode, count: 0, total: 0, active: 0, shopping: 0, players: [] };
    byMode[mode] = info;
    totalPlayers += info.count;
  }
  const manifest = clientUpdater.getManifest();
  return {
    ok: true,
    version: manifest.version,
    protocol: PROTOCOL,
    map: MAP_VERSION,
    rulesVersion: RULES_VERSION,
    clientHash: manifest.manifestHash,
    totalPlayers,
    rooms: byMode,
    serverTime: Date.now(),
  };
}
function handleMsg(conn, msg) {
  if (!clients.has(conn) || !msg || conn.superseded) return;
  if (conn.room) { conn.room.handleMsg(conn, msg); return; }
  if (msg.t !== 'join' && msg.t !== 'resume') return;
  const target = getRoom(Object.hasOwn(MODES, msg.mode) ? msg.mode : 'roam');
  conn.room = target;
  target.handleMsg(conn, msg);
  if (!conn.player) conn.room = null; // 校验失败不绑定房间，允许同连接改正模式重试
}
function drop(conn) {
  if (clients.delete(conn) && conn.player) conn.room?.disconnect(conn);
  conn.socket.destroy();
}

// ---------------- WebSocket 升级 ----------------
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers['upgrade'] || '').toLowerCase() !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + WS_GUID)
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      accept +
      '\r\n\r\n',
  );
  socket.setNoDelay(true);
  const conn = {
    id: nextId++,
    socket,
    buf: Buffer.alloc(0),
    frag: null,
    player: null,
    seenAlive: true,
    lastPos: 0,
    lastChat: 0,
    lastEvent: 0,
    lastRescue: 0,
    lastCairn: 0,
  };
  if (clients.size >= MAX_CLIENTS) {
    sendJSON(conn, { t: 'err', msg: '服务器已满' });
    conn.socket.on('error', () => {}); // 等待 FIN 期间忽略对端 RST，避免未捕获异常
    conn.socket.end(); // 先发错误帧再优雅关闭，不立刻 destroy
    return;
  }
  clients.add(conn);
  socket.on('data', (c) => {
    try {
      feed(conn, c);
    } catch {
      drop(conn, 'parse error');
    }
  });
  socket.on('close', () => drop(conn, 'close'));
  socket.on('end', () => drop(conn, 'end')); // 客户端半关闭（FIN）也视为断线
  socket.on('error', () => drop(conn, 'error'));
  console.log(`[..] 连接已建立 (#${conn.id})`);
});

// 保活：25s 无任何帧则踢下线
setInterval(() => {
  for (const c of [...clients]) {
    if (!c.seenAlive) {
      drop(c, 'timeout');
      continue;
    }
    c.seenAlive = false;
    sendRaw(c, 0x9, Buffer.from('hb'));
  }
}, 25000);

// ---------------- 启动（绑定 0.0.0.0，局域网可访问） ----------------
function lanIPs() {
  const out = [];
  for (const ns of Object.values(os.networkInterfaces())) {
    for (const n of ns || []) if (n.family === 'IPv4' && !n.internal) out.push(n.address);
  }
  return out;
}
function listen(port, attempt) {
  server.once('error', function onErr(e) {
    server.removeListener('error', onErr);
    if (e.code === 'EADDRINUSE' && attempt < 5) {
      console.log(`端口 ${port} 被占用，尝试 ${port + 1} ...`);
      listen(port + 1, attempt + 1);
    } else {
      console.error('启动失败：', e.message);
      process.exit(1);
    }
  });
  server.listen(port, '0.0.0.0');
}
// Attach once across retries. Node retains listen callbacks after EADDRINUSE.
server.once('listening', () => {
  const { port } = server.address();
  process.send?.({ type: 'listening', port });
  console.log('======================================================');
  console.log('  鳌太线 · 秦岭高海拔联机穿越  v5.0');
  console.log('  虚构山行 · 昼夜星河 · 白毛风预警 · 敬畏自然');
  console.log('======================================================');
  console.log(`  本机访问   http://localhost:${port}`);
  for (const ip of lanIPs()) console.log(`  局域网访问 http://${ip}:${port}   ← 同一 Wi-Fi 设备可直接打开`);
  console.log('  退出：Ctrl+C');
  console.log('======================================================');
  // The Windows launcher requests one browser tab after any port retries.
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    const url = `http://127.0.0.1:${port}/`;
    const opener = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
    execFile(opener, ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (err) => {
      if (err) console.warn('请在浏览器中手动打开', url);
    });
  }
});
listen(PORT0, 0);
