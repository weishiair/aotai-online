#!/usr/bin/env node
// v1.3 协议 2 联机自测：只连接本脚本在独立端口启动的临时服务器，不接触用户正在玩的房间。
// 运行：/tmp/aotai-v13-node scripts/v13/test-net.mjs > docs/tests/v14/regression/net-initial.txt 2>&1
// 覆盖：旧协议/错图/未知模式拒绝、init 与隐私、模式隔离、聊天、采购幂等与拒绝、
//       pos 反作弊与同步、断线保留/恢复/旧连接延迟关闭、组队与赠礼、并发救援、
//       救援与卫星撤离竞争、倒计时/下撤/放弃、纪念点、重启后凭据失效。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_VERSION, LIMIT_X, LIMIT_Z, routePointByDist, byId } from '../../public/shared/mountain.js';
import { heightAt, initHeightField } from '../../public/shared/height.js';
import {
  MODES, ITEMS, PROTOCOL, RULES_VERSION, BASE_MASS_G, PRESET_BY_ID,
  validateCart, itemMass, massTier,
} from '../../public/shared/catalog.js';
import { EVAC_SECONDS, OFFLINE_GRACE_SEC } from '../../public/shared/room.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const elapsed = () => `${((Date.now() - T0) / 1000).toFixed(2)}s`;
const qtyOf = (inv, id) => (inv || []).filter((i) => i.id === id).reduce((n, i) => n + (i.qty ?? 1), 0);
const idsOf = (inv) => (inv || []).map((i) => i.id).sort();
const totalMassOf = (inv) => BASE_MASS_G + (inv || []).reduce((n, i) => n + itemMass(i), 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const brief = (o) => JSON.stringify(o);

// 读取并初始化与服务端相同的地形场，用于构造合法 y / 验证伪造 y。
{
  const bytes = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'pass-v14.bin'));
  await initHeightField(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

// ---------------- 结果记录 ----------------
const results = [];
const observations = [];
let sectionName = '';
function section(name) {
  sectionName = name;
  console.log(`\n━━━ ${name} ━━━`);
}
function pass(id, desc, detail = '') {
  results.push({ section: sectionName, id, desc, status: 'pass', detail });
  console.log(`  ✓ [${id}] ${desc}${detail ? ` — ${detail}` : ''}`);
}
function fail(id, desc, err, repro = '') {
  const message = String(err?.message || err).split('\n')[0];
  results.push({ section: sectionName, id, desc, status: 'fail', detail: message, repro });
  console.log(`  ✗ [${id}] ${desc}\n      ${String(err?.message || err).split('\n').join('\n      ')}${repro ? `\n      复现: ${repro}` : ''}`);
}
function observe(text) {
  observations.push(text);
  console.log(`  ℹ 观察: ${text}`);
}
function check(id, desc, cond, detail = '', repro = '') {
  if (cond) pass(id, desc, detail);
  else fail(id, desc, new Error(detail || '断言失败'), repro);
  return !!cond;
}
function equal(id, desc, actual, expected, detail = '', repro = '') {
  try {
    assert.deepStrictEqual(actual, expected);
    pass(id, desc, detail);
    return true;
  } catch (e) {
    fail(id, desc, e, repro || `${detail ? detail + '; ' : ''}期望 ${brief(expected)} 实得 ${brief(actual)}`);
    return false;
  }
}
async function step(id, desc, fn, repro = '') {
  try {
    const detail = await fn();
    pass(id, desc, typeof detail === 'string' ? detail : '');
    return { ok: true, value: detail };
  } catch (e) {
    fail(id, desc, e, repro);
    return { ok: false, error: e };
  }
}
const abort = (msg) => Object.assign(new Error(msg), { name: 'AbortError' });
async function runGroup(name, fn) {
  section(name);
  try {
    await fn();
  } catch (e) {
    if (e?.name === 'AbortError') {
      results.push({ section: name, id: '—', desc: '后续依赖步骤未执行', status: 'skip', detail: e.message });
      console.log(`  ⚠ 后续依赖步骤跳过: ${e.message}`);
    } else {
      fail('GROUP', `${name} 场景异常`, e);
    }
  }
}

// 测试用采购：用目录独立复算期望值，再要求服务端回执逐项一致。
async function buyCart(client, cart, mode) {
  const exp = validateCart(cart, mode);
  if (!exp.ok) throw new Error(`${client.label} 的测试采购单非法: ${exp.reason}`);
  const res = await client.action('submitPurchase', { cart });
  if (!res.ok) throw new Error(`${client.label} 采购失败: ${res.reason}`);
  if (res.receipt.totalYuan !== exp.totalYuan || res.receipt.balanceYuan !== exp.balanceYuan || res.receipt.massG !== exp.massG) {
    throw new Error(`${client.label} 回执与目录不符: ${brief(res.receipt)} vs ${brief(exp)}`);
  }
  return { res, exp };
}

// ---------------- 临时服务器（独立端口，BOTS=0，进程随脚本退出） ----------------
const memorialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aotai-net-'));
const requestedPort = Number(process.env.NET_TEST_PORT || 19650 + crypto.randomInt(0, 300));
let serverState = null;
function startServer(port) {
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: ROOT,
    env: { ...process.env, MEMORIAL_DB: path.join(memorialDir, 'test.sqlite'), PORT: String(port), BOTS: '0', WEATHER_CTRL: '0' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const state = { child, port: null, stdout: '', stderr: '', exited: false };
  child.stdout.on('data', (d) => {
    const s = d.toString();
    state.stdout += s;
    for (const line of s.split(/\r?\n/)) if (line.trim()) console.log(`[srv] ${line}`);
  });
  child.stderr.on('data', (d) => {
    const s = d.toString();
    state.stderr += s;
    for (const line of s.split(/\r?\n/)) if (line.trim()) console.log(`[srv:err] ${line}`);
  });
  child.once('exit', () => { state.exited = true; });
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`服务端 ${port} 启动超时 stderr=${state.stderr}`));
    }, 9000);
    child.on('message', (m) => {
      if (settled || m?.type !== 'listening' || !Number.isInteger(m.port)) return;
      settled = true;
      clearTimeout(timer);
      state.port = m.port;
      resolve(state);
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`服务端在监听前退出 code=${code} signal=${signal} stderr=${state.stderr}`));
    });
  });
}
async function stopServer(state) {
  if (!state || !state.child) return;
  const child = state.child;
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  try { child.kill('SIGTERM'); } catch {}
  const timeout = sleep(2500).then(() => { try { child.kill('SIGKILL'); } catch {} });
  await Promise.race([exited, timeout]);
}

// ---------------- 标准 WebSocket 客户端（Node 24 内置 WebSocket） ----------------
const allClients = [];
const allRaw = [];
class Client {
  constructor(label, url) {
    this.label = label;
    this.url = url;
    this.ws = null;
    this.log = [];
    this.waiters = new Set();
    this.closeWaiters = new Set();
    this.closed = false;
    this.closeInfo = null;
    this.state = null;
    this.id = null;
    this.token = null;
    this.seq = 0;
    this.ownRunIds = new Set();
    this.errors = [];
    allClients.push(this);
  }
  async open() {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.addEventListener('message', (ev) => this._onMessage(ev.data));
    ws.addEventListener('close', (ev) => this._onClose(ev));
    ws.addEventListener('error', () => this.errors.push('ws error'));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`[${this.label}] 打开超时`)), 5000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`[${this.label}] 打开失败`)); }, { once: true });
    });
    return this;
  }
  _onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
    } catch (e) {
      this.errors.push(`坏 JSON: ${e.message}`);
      return;
    }
    this.log.push({ at: Date.now(), msg });
    if (msg.t === 'init') {
      this.id = msg.id;
      if (msg.resumeToken) this.token = msg.resumeToken;
      if (msg.state) {
        this.state = msg.state;
        if (msg.state.runId) this.ownRunIds.add(msg.state.runId);
      }
    } else if ((msg.t === 'state' || msg.t === 'result' || msg.t === 'finish_ok') && msg.state) {
      if (!this.state || msg.state.version >= this.state.version) this.state = msg.state;
      if (msg.state.runId) this.ownRunIds.add(msg.state.runId);
    }
    for (const w of [...this.waiters]) w.check();
  }
  _onClose(ev) {
    this.closed = true;
    this.closeInfo = { code: ev.code, reason: ev.reason, wasClean: ev.wasClean, at: Date.now() };
    for (const w of [...this.waiters]) {
      clearTimeout(w.timer);
      this.waiters.delete(w);
      w.reject(new Error(`[${this.label}] 连接已关闭，等待 ${w.label} 中止`));
    }
    for (const r of [...this.closeWaiters]) r(this.closeInfo);
    this.closeWaiters.clear();
  }
  sendRaw(obj) {
    if (!this.ws || this.ws.readyState !== 1) throw new Error(`[${this.label}] socket 未 OPEN`);
    this.ws.send(JSON.stringify(obj));
    return obj;
  }
  mark() { return this.log.length; }
  seen(pred, from = 0) { return this.log.slice(from).filter((e) => pred(e.msg, e)).map((e) => e.msg); }
  waitCount(pred, count = 1, { timeout = 5000, from = 0, label = 'messages' } = {}) {
    const self = this;
    const hits = () => self.log.slice(from).filter((e) => pred(e.msg, e)).map((e) => e.msg);
    const initial = hits();
    if (initial.length >= count) return Promise.resolve(initial.slice(0, count));
    return new Promise((resolve, reject) => {
      const w = {
        label,
        timer: null,
        check() {
          let h;
          try { h = hits(); } catch (e) { cleanup(); reject(e); return; }
          if (h.length >= count) { cleanup(); resolve(h.slice(0, count)); }
        },
      };
      const cleanup = () => { clearTimeout(w.timer); self.waiters.delete(w); };
      w.timer = setTimeout(() => {
        self.waiters.delete(w);
        reject(new Error(`[${self.label}] 等待 ${label} 超时 ${timeout}ms（已有 ${hits().length}/${count}）`));
      }, timeout);
      self.waiters.add(w);
    });
  }
  waitFor(pred, opts = {}) { return this.waitCount(pred, 1, opts).then((a) => a[0]); }
  waitClosed(timeout = 3000) {
    if (this.closed) return Promise.resolve(this.closeInfo);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`[${this.label}] 等待关闭超时`)), timeout);
      this.closeWaiters.add((info) => { clearTimeout(timer); resolve(info); });
    });
  }
  close() { try { this.ws?.close(); } catch {} }
  async closeAndWait(timeout = 3000) {
    if (this.closed) return this.closeInfo;
    this.close();
    try { return await this.waitClosed(timeout); } catch { return null; }
  }
  makeAction(kind, extra = {}, opts = {}) {
    const requestId = opts.requestId ?? ++this.seq;
    if (requestId > this.seq) this.seq = requestId;
    const runId = Object.hasOwn(opts, 'runId') ? opts.runId : (this.state?.runId ?? null);
    return { t: 'action', action: kind, requestId, runId, ...extra };
  }
  async action(kind, extra = {}, opts = {}) {
    const packet = this.makeAction(kind, extra, opts);
    const from = this.mark();
    this.sendRaw(packet);
    const [res] = await this.waitCount(
      (m) => m.t === 'result' && m.requestId === packet.requestId, 1,
      { from, timeout: opts.timeout ?? 5000, label: `result ${kind}#${packet.requestId}（${this.label}）` },
    );
    return res;
  }
  async join(opts) {
    const from = this.mark();
    const msg = { t: 'join', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', name: '测试', ...opts };
    this.sendRaw(msg);
    return this.waitFor((m) => m.t === 'init' || m.t === 'err', { from, timeout: 4000, label: `join 响应（${this.label}）` });
  }
  async ping(ts = Date.now()) {
    const from = this.mark();
    this.sendRaw({ t: 'ping', ts });
    return this.waitFor((m) => m.t === 'pong' && m.ts === ts, { from, timeout: 3000, label: `pong（${this.label}）` });
  }
}

// ---------------- 原始 TCP WebSocket 客户端：可半开、延迟关闭旧连接 ----------------
function wsFrame(opcode, payload) {
  const body = Buffer.from(payload);
  const len = body.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const mask = crypto.randomBytes(4);
  for (let i = 0; i < len; i++) body[i] ^= mask[i & 3];
  return Buffer.concat([header, mask, body]);
}
class RawWS {
  constructor(label, port) {
    this.label = label;
    this.port = port;
    this.sock = null;
    this.log = [];
    this.waiters = new Set();
    this.closeWaiters = new Set();
    this.endWaiters = new Set();
    this.buf = Buffer.alloc(0);
    this.frag = null;
    this.upgraded = false;
    this.ended = false; // 收到服务端 FIN
    this.closed = false;
    this.endAt = null;
    this.closeFrame = null;
    this.errors = [];
    allRaw.push(this);
  }
  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      let headerBuf = Buffer.alloc(0);
      let settled = false;
      const sock = net.connect({ host: '127.0.0.1', port: this.port, allowHalfOpen: true });
      this.sock = sock;
      sock.on('connect', () => {
        sock.write(
          'GET / HTTP/1.1\r\n' +
          `Host: 127.0.0.1:${this.port}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      sock.on('data', (chunk) => {
        if (!this.upgraded) {
          headerBuf = Buffer.concat([headerBuf, chunk]);
          const idx = headerBuf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = headerBuf.subarray(0, idx).toString('latin1');
          if (!/^HTTP\/1\.1 101/.test(head)) {
            if (!settled) { settled = true; reject(new Error(`raw 握手失败: ${head}`)); }
            return;
          }
          this.upgraded = true;
          if (!settled) { settled = true; resolve(this); }
          const rest = headerBuf.subarray(idx + 4);
          if (rest.length) this._onBytes(rest);
          return;
        }
        this._onBytes(chunk);
      });
      sock.on('end', () => {
        this.ended = true;
        this.endAt = Date.now();
        for (const r of [...this.endWaiters]) r();
        this.endWaiters.clear();
      });
      sock.on('close', () => {
        this.closed = true;
        for (const w of [...this.waiters]) {
          clearTimeout(w.timer);
          this.waiters.delete(w);
          w.reject(new Error(`[${this.label}] raw 已关闭，等待 ${w.label} 中止`));
        }
        for (const r of [...this.closeWaiters]) r();
        this.closeWaiters.clear();
      });
      sock.on('error', (e) => { this.errors.push(e.code || e.message); });
      sock.setTimeout(6000, () => {
        if (!settled) { settled = true; reject(new Error(`[${this.label}] raw 连接超时`)); }
      });
    });
  }
  _onBytes(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (true) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (masked) { if (b.length < off + 4) return; off += 4; }
      if (b.length < off + len) return;
      const payload = Buffer.from(b.subarray(off, off + len));
      this.buf = b.subarray(off + len);
      if (opcode === 0x8) { this.closeFrame = payload; continue; }
      if (opcode === 0x9) { this._writeFrame(0xa, payload); continue; }
      if (opcode === 0xa) continue;
      if (opcode === 0x1 || opcode === 0x0) {
        this.frag = opcode === 0x1 ? payload : Buffer.concat([this.frag || Buffer.alloc(0), payload]);
        if (!fin) continue;
        const text = this.frag.toString('utf8');
        this.frag = null;
        let msg;
        try { msg = JSON.parse(text); } catch { continue; }
        this.log.push({ at: Date.now(), msg });
        if (msg.t === 'init') { this.id = msg.id; this.token = msg.resumeToken; }
        for (const w of [...this.waiters]) w.check();
      }
    }
  }
  _writeFrame(opcode, payload) {
    if (!this.sock || this.sock.destroyed) return false;
    try { this.sock.write(wsFrame(opcode, payload)); return true; } catch { return false; }
  }
  sendRaw(obj) { return this._writeFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); }
  mark() { return this.log.length; }
  seen(pred, from = 0) { return this.log.slice(from).filter((e) => pred(e.msg, e)).map((e) => e.msg); }
  waitCount(pred, count = 1, { timeout = 5000, from = 0, label = 'messages' } = {}) {
    const self = this;
    const hits = () => self.log.slice(from).filter((e) => pred(e.msg, e)).map((e) => e.msg);
    const initial = hits();
    if (initial.length >= count) return Promise.resolve(initial.slice(0, count));
    return new Promise((resolve, reject) => {
      const w = {
        label,
        timer: null,
        check() {
          const h = hits();
          if (h.length >= count) { cleanup(); resolve(h.slice(0, count)); }
        },
      };
      const cleanup = () => { clearTimeout(w.timer); self.waiters.delete(w); };
      w.timer = setTimeout(() => {
        self.waiters.delete(w);
        reject(new Error(`[${this.label}] raw 等待 ${label} 超时 ${timeout}ms（已有 ${hits().length}/${count}）`));
      }, timeout);
      self.waiters.add(w);
    });
  }
  waitFor(pred, opts = {}) { return this.waitCount(pred, 1, opts).then((a) => a[0]); }
  waitEnded(timeout = 3000) {
    if (this.ended) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`[${this.label}] raw 等待服务端 FIN 超时`)), timeout);
      this.endWaiters.add(() => { clearTimeout(timer); resolve(); });
    });
  }
  waitClosed(timeout = 3000) {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`[${this.label}] raw 等待关闭超时`)), timeout);
      this.closeWaiters.add(() => { clearTimeout(timer); resolve(); });
    });
  }
  end() { try { this.sock?.end(); } catch {} }
  destroy() { try { this.sock?.destroy(); } catch {} }
}

// ---------------- 隐私/摘要扫描工具 ----------------
const BRIEF_KEYS = new Set([
  'id', 'name', 'color', 'x', 'y', 'z', 'ry', 'mv', 'runId', 'stage', 'team', 'outcome', 'connected',
  'offlineRemainSec', 'lastSyncSim', 'activity', 'down', 'tentId', 'carriedBy', 'tool', 'loadout', 'teamInfo', 'injured', 'shiver', 'fatigue', 'lampOn', 'airborne', 'steady', 'slope', 'motionSpeed',
  'sliding', 'fallLeft', 'fallYaw', 'tumbling', 'exhausted',
  'buildTask', 'assistingId',
]);
const FORBIDDEN_KEYS = new Set([
  'inventory', 'receipt', 'cart', 'derived', 'needs', 'journal', 'decisions', 'rescueLog', 'receipts', 'resumeToken',
]);
function deepFindKeys(obj, forbidden, path = '') {
  const found = [];
  if (!obj || typeof obj !== 'object') return found;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => found.push(...deepFindKeys(v, forbidden, `${path}[${i}]`)));
    return found;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (forbidden.has(k)) found.push(path ? `${path}.${k}` : k);
    if (v && typeof v === 'object') found.push(...deepFindKeys(v, forbidden, path ? `${path}.${k}` : k));
  }
  return found;
}
function briefShapeProblems(client) {
  const bad = [];
  for (const { msg } of client.log) {
    const items = [];
    if (msg.t === 'init') for (const p of msg.players || []) items.push(['init.players', p]);
    if (msg.t === 'presence') for (const p of msg.players || []) items.push(['presence.players', p]);
    if (msg.t === 'join' && msg.player) items.push(['join.player', msg.player]);
    if (msg.t === 'pos') items.push(['pos', Object.fromEntries(Object.entries(msg).filter(([k]) => !['t', 'sampleMs', 'bot', 'tp'].includes(k)))]);
    for (const [where, b] of items) {
      for (const k of Object.keys(b || {})) if (!BRIEF_KEYS.has(k)) bad.push(`${client.label}:${where}.${k}`);
    }
  }
  return bad;
}
function privacyProblems(client) {
  const bad = [];
  for (const { msg } of client.log) {
    if (['state', 'result', 'init', 'rescued', 'finish_ok', 'reset_ok'].includes(msg.t)) continue; // 本人快照；另由 own-scoped 与 token 扫描约束
    const found = deepFindKeys(msg, FORBIDDEN_KEYS);
    if (found.length) bad.push(`${client.label}:${msg.t}${msg.kind ? ':' + msg.kind : ''} → ${[...new Set(found)].join(',')}`);
  }
  return bad;
}
function ownScopedProblems(client) {
  const bad = [];
  for (const { msg } of client.log) {
    if (!['state', 'result', 'init', 'rescued', 'finish_ok', 'reset_ok'].includes(msg.t)) continue;
    const st = msg.state || msg;
    if (!st || !('runId' in st)) continue;
    if (st.runId !== null && !client.ownRunIds.has(st.runId)) bad.push(`${client.label}:${msg.t} 携带他人 runId=${st.runId}`);
  }
  return bad;
}
function referencedIds(msg) {
  const ids = [];
  if (msg.t === 'init' || msg.t === 'presence') for (const p of msg.players || []) ids.push(p.id);
  if (msg.t === 'join' && msg.player) ids.push(msg.player.id);
  if (msg.t === 'pos' && msg.id != null) ids.push(msg.id);
  if (msg.t === 'chat' && msg.id != null) ids.push(msg.id);
  if (msg.t === 'event') for (const k of ['id', 'targetId', 'byId']) if (msg[k] != null) ids.push(msg[k]);
  if (msg.t === 'leave' && msg.id != null) ids.push(msg.id);
  return ids;
}

// ---------------- 启动前记录源码指纹 ----------------
function fileHash(rel) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
}
const HASH_FILES = ['server/server.js', 'public/shared/room.js', 'public/shared/catalog.js', 'public/shared/inventory.js', 'public/shared/needs.js', 'public/shared/progress.js', 'public/js/net.js'];
const hashesBefore = Object.fromEntries(HASH_FILES.map((f) => [f, fileHash(f)]));
console.log('=== 鳌太线 v1.3 协议 2 联机自测（初始基线） ===');
console.log(`开始: ${new Date().toISOString()}  Node ${process.version}  PID ${process.pid}`);
console.log(`工作目录: ${ROOT}`);
console.log(`计划私有端口: ${requestedPort}（由临时服务端在占用时顺延；不连接 8787）`);
for (const f of HASH_FILES) console.log(`  sha256 ${hashesBefore[f].slice(0, 24)}…  ${f}`);

let roamA, roamB, trekA, trekB, trekC, trekD, extE0, extE1, extE2, extE3, extE4;
let badMapRef = null, badModeRef = null;
const roomIds = { roam: [], trek: [], extreme: [] };
const ctx = {};
const initA = {};
const tokens = {}; // playerId -> token（用于泄露扫描）
let actualPort = null;
let url = '';

try {
  serverState = await startServer(requestedPort);
  actualPort = serverState.port;
  url = `ws://127.0.0.1:${actualPort}`;
  console.log(`\n[harness] 临时服务端已监听 127.0.0.1:${actualPort}（请求端口 ${requestedPort}，BOTS=0）`);
  check('ENV-01', '使用独立私有端口启动，不连接 8787', actualPort >= 19650 && actualPort !== 8787 && actualPort !== 8787 + 1, `bound=${actualPort}`);
  check('ENV-02', '服务端进程为本次脚本子进程', serverState.child.pid !== process.pid && !serverState.exited, `pid=${serverState.child.pid}`);

  // ============ 0. 加入各模式真人（全部处于 shopping，先测入房/隐私/隔离） ============
  await runGroup('0. 入房：init 基本字段与多模式真人', async () => {
    roamA = await new Client('漫游甲', url).open();
    initA.a = await roamA.join({ mode: 'roam', name: '漫游甲' });
    check('INIT-01', '漫游甲 join 收到 init（非 err）', initA.a.t === 'init', `t=${initA.a.t}`);
    roamB = await new Client('漫游乙', url).open();
    const initB = await roamB.join({ mode: 'roam', name: '漫游乙' });
    check('INIT-02', '漫游乙 join 收到 init', initB.t === 'init', `t=${initB.t}`);
    // 甲应在 init 之后看到乙的 join 广播
    const joinB = await roamA.waitFor((m) => m.t === 'join' && m.player?.id === roamB.id, { timeout: 3000, label: '甲看到乙 join' });
    check('INIT-03', '甲收到乙的 join 广播', joinB.player.id === roamB.id && joinB.player.name === '漫游乙', `id=${roamB.id}`);
    if (!roamA.id || !roamB.id) throw abort('roam 真人未成功入房');

    trekA = await new Client('穿越甲', url).open();
    const initTA = await trekA.join({ mode: 'trek', name: '穿越甲' });
    check('INIT-04', 'trek 真人入房', initTA.t === 'init' && initTA.mode === 'trek', `id=${trekA.id} mode=${initTA.mode}`);
    trekB = await new Client('穿越乙', url).open();
    await trekB.join({ mode: 'trek', name: '穿越乙' });
    trekC = await new Client('穿越丙', url).open();
    await trekC.join({ mode: 'trek', name: '穿越丙' });
    trekD = await new Client('穿越丁', url).open();
    await trekD.join({ mode: 'trek', name: '穿越丁' });

    extE0 = await new Client('极境目标', url).open();
    const initE0 = await extE0.join({ mode: 'extreme', name: '极境目标' });
    check('INIT-05', 'extreme 真人入房', initE0.t === 'init' && initE0.mode === 'extreme', `id=${extE0.id} mode=${initE0.mode}`);
    for (const [label, name] of [['极境救援', 'E1'], ['极境卫星甲', 'E2'], ['极境卫星乙', 'E3'], ['极境目标二', 'E4']]) {
      const c = await new Client(label, url).open();
      const init = await c.join({ mode: 'extreme', name: label });
      if (init.t !== 'init') throw new Error(`${label} 入房失败: ${brief(init)}`);
      if (name === 'E1') extE1 = c;
      if (name === 'E2') extE2 = c;
      if (name === 'E3') extE3 = c;
      if (name === 'E4') extE4 = c;
    }
    for (const c of [roamA, roamB, trekA, trekB, trekC, trekD, extE0, extE1, extE2, extE3, extE4]) {
      if (!c?.id) throw abort(`真人 ${c?.label} 未获得 id`);
      const mode = c === roamA || c === roamB ? 'roam' : [trekA, trekB, trekC, trekD].includes(c) ? 'trek' : 'extreme';
      roomIds[mode].push(c.id);
      if (c.token) tokens[c.id] = c.token;
    }
    // 等待 tick/presence 稳定
    await sleep(350);

    // init 字段
    const init = initA.a;
    equal('INIT-06', `init.protocol=${PROTOCOL} 且 state.protocol=${PROTOCOL}`, { top: init.protocol, state: init.state?.protocol }, { top: PROTOCOL, state: PROTOCOL }, `PROTOCOL=${PROTOCOL}`);
    check('INIT-07', 'init.rulesVersion 与目录一致', init.rulesVersion === RULES_VERSION, `rulesVersion=${init.rulesVersion}`);
    check('INIT-08', 'init.map 与地形版本一致', init.map === MAP_VERSION, `map=${init.map}`);
    check('INIT-09', 'init.mode 为请求模式，resumed=false', init.mode === 'roam' && init.resumed === false, `mode=${init.mode} resumed=${init.resumed}`);
    check('INIT-10', '初始 state 为 shopping、runId=null、空库存', init.state.stage === 'shopping' && init.state.runId === null && Array.isArray(init.state.inventory) && init.state.inventory.length === 0, `stage=${init.state.stage} runId=${init.state.runId}`);
    check('INIT-11', 'init.resumeToken 为高熵私密凭据', typeof init.resumeToken === 'string' && init.resumeToken.length >= 24 && init.resumeToken !== String(init.id) && !init.resumeToken.includes('漫游甲'), `len=${init.resumeToken?.length}`);
    check('INIT-12', '不同玩家 resumeToken 互不相同', roamA.token && roamB.token && roamA.token !== roamB.token && trekA.token !== roamA.token, `A=${roamA.token?.slice(0, 6)}… B=${roamB.token?.slice(0, 6)}…`);
    check('INIT-13', 'BOTS=0：init.players 无 bot-* 条目', !init.players.some((p) => String(p.id).startsWith('bot-')), `players=${init.players.map((p) => p.id).join(',')}`);
    check('INIT-14', 'init 携带 memorials 数组且初始为空', Array.isArray(init.memorials) && init.memorials.length === 0, `memorials=${init.memorials?.length}`);
  });

  // ============ 1. 入房拒绝：旧协议 / 错图 / 未知模式 ============
  await runGroup('1. 入房拒绝：旧 protocol 1 / 错误地图 / 未知模式', async () => {
    const stale = await new Client('旧补给规则', url).open();
    const mismatch = await stale.join({rulesVersion:'1.4.6'});
    check('JOIN-RULES','旧规则在创建玩家前拒绝',mismatch.code==='upgrade_required');
    // 1.1 旧 protocol 1
    const old1 = await new Client('旧协议1', url).open();
    const m1 = old1.mark();
    old1.sendRaw({ t: 'join', protocol: 1, map: MAP_VERSION, mode: 'roam', name: '旧版来客', loadout: 'balanced', tool: 'poles' });
    const err1 = await old1.waitFor((m) => m.t === 'err' || m.t === 'init', { from: m1, timeout: 2500, label: 'protocol 1 入房响应' });
    check('JOIN-01', 'protocol 1 入房收到 err.code=upgrade_required', err1.t === 'err' && err1.code === 'upgrade_required', `t=${err1.t} code=${err1.code} msg=${err1.msg}`);
    check('JOIN-02', '旧协议未收到 init、未被建房', !old1.log.some((e) => e.msg.t === 'init'), `收到类型=${old1.log.map((e) => e.msg.t).join(',')}`);
    let closed1 = null;
    try { closed1 = await old1.waitClosed(2500); } catch {}
    check('JOIN-03', '服务端随即关闭旧协议连接', !!closed1, closed1 ? `close code=${closed1.code} wasClean=${closed1.wasClean}` : '未关闭');
    await sleep(450);
    check('JOIN-04', '旧协议连接关闭后无任何重试/重连指令或额外帧', old1.log.filter((e) => e.msg.t === 'err').length === 1 && old1.closed === true, `帧数=${old1.log.length}（仅 1 条 err）`);
    check('JOIN-05', '旧协议拒绝不进入任何真人列表', ![roamA, roamB, trekA, extE0].some((c) => c.log.some((e) => e.msg.t === 'join' && e.msg.player?.name === '旧版来客')), '无 join 广播');

    // 缺省/其它 protocol 也应被拒绝
    const old2 = await new Client('缺协议', url).open();
    old2.sendRaw({ t: 'join', map: MAP_VERSION, mode: 'roam', name: '无协议来客' });
    const err2 = await old2.waitFor((m) => m.t === 'err' || m.t === 'init', { timeout: 2500, label: '缺 protocol 入房响应' });
    check('JOIN-06', '缺少 protocol 的入房同样 upgrade_required', err2.t === 'err' && err2.code === 'upgrade_required', `code=${err2.code}`);
    let closed2 = null;
    try { closed2 = await old2.waitClosed(2500); } catch {}
    check('JOIN-07', '缺 protocol 连接也被关闭', !!closed2, closed2 ? `close code=${closed2.code}` : '未关闭');

    // 1.2 错误地图
    const badMap = await new Client('错图连接', url).open();
    badMapRef = badMap;
    const mapName = '错图来客';
    badMap.sendRaw({ t: 'join', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: 'qinling-0.9-wrong', mode: 'roam', name: mapName });
    const errMap = await badMap.waitFor((m) => m.t === 'err' || m.t === 'init', { timeout: 2500, label: '错图入房响应' });
    check('JOIN-08', '错误地图收到 err.code=map_mismatch', errMap.t === 'err' && errMap.code === 'map_mismatch', `code=${errMap.code} msg=${errMap.msg}`);
    check('JOIN-09', '错误地图未收到 init', !badMap.log.some((e) => e.msg.t === 'init'), `收到类型=${badMap.log.map((e) => e.msg.t).join(',')}`);
    await sleep(350);
    check('JOIN-10', '错误地图未产生玩家/未广播 join', !roamA.log.some((e) => e.msg.t === 'join' && e.msg.player?.name === mapName), '甲未看到错图来客');
    check('JOIN-11', '错误地图拒绝后连接保持可重试（未关闭）', badMap.closed === false, `closed=${badMap.closed}`);
    // 同一连接修正地图与昵称后应能正常入房
    const retryMarkA = roamA.mark();
    const retryInit = await badMap.join({ mode: 'roam', name: '错图重试' });
    check('JOIN-12', '错图被拒后同一连接修正 map 可正常入房', retryInit.t === 'init' && retryInit.mode === 'roam' && retryInit.map === MAP_VERSION, `id=${retryInit.id} mode=${retryInit.mode}`);
    if (retryInit.t === 'init') { roomIds.roam.push(retryInit.id); tokens[retryInit.id] = badMap.token; badMap.playerName = '错图重试'; }
    if (retryInit.t === 'init') {
      try { await roamA.waitFor((m) => m.t === 'join' && m.player?.id === retryInit.id, { from: retryMarkA, timeout: 2000, label: '甲看到错图重试 join' }); } catch {}
    }
    await sleep(200);
    const retryJoins = roamA.log.filter((e) => e.msg.t === 'join' && e.msg.player?.name === '错图重试').map((e) => e.msg.player.id);
    const badJoins = roamA.log.filter((e) => e.msg.t === 'join' && e.msg.player?.name === mapName).map((e) => e.msg.player.id);
    check('JOIN-13', '错图拒绝不留下半成品玩家（仅重试后出现 1 个新玩家）', retryJoins.length === 1 && retryJoins[0] === retryInit.id && badJoins.length === 0, `重试成功 join=${brief(retryJoins)}，错图来客 join=${brief(badJoins)}`);

    // 1.3 未知模式
    const badMode = await new Client('未知模式连接', url).open();
    badModeRef = badMode;
    const badModeName = '未知模式来客';
    badMode.sendRaw({ t: 'join', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'sandbox', name: badModeName });
    const errMode = await badMode.waitFor((m) => m.t === 'err' || m.t === 'init', { timeout: 2500, label: '未知模式入房响应' });
    check('JOIN-14', '未知模式收到 err.code=invalid_mode', errMode.t === 'err' && errMode.code === 'invalid_mode', `code=${errMode.code} msg=${errMode.msg}`);
    check('JOIN-15', '未知模式未收到 init、未广播 join', !badMode.log.some((e) => e.msg.t === 'init') && !roamA.log.some((e) => e.msg.t === 'join' && e.msg.player?.name === badModeName), '无 init / 无 join 广播');
    check('JOIN-16', '未知模式拒绝后连接未关闭', badMode.closed === false, `closed=${badMode.closed}`);
    // 附加探针：失败入房后同一 socket 改用合法模式，应进入所请求的模式房间
    const routeInit = await badMode.join({ mode: 'trek', name: '误路由探针' });
    check('JOIN-17', '未知模式被拒后同一 socket 以合法 trek 重试应进入 trek 房间', routeInit.t === 'init' && routeInit.mode === 'trek', `请求 mode=trek，实得 t=${routeInit.t} mode=${routeInit.mode} id=${routeInit.id}`, '同一连接先 join mode=sandbox 收 invalid_mode，再 join mode=trek');
    if (routeInit.t === 'init') {
      const actualMode = routeInit.mode === 'extreme' ? 'extreme' : routeInit.mode === 'trek' ? 'trek' : 'roam';
      badMode._joinedMode = actualMode;
      roomIds[actualMode].push(routeInit.id);
      tokens[routeInit.id] = badMode.token;
      badMode.playerName = '误路由探针';
    }

    // 1.4 附加探针：旧 protocol 1 的 resume 是否也被拒绝
    if (badMap.token) {
      await badMap.closeAndWait(2000);
      const legacyResume = await new Client('旧协议恢复探针', url).open();
      const lrMark = legacyResume.mark();
      legacyResume.sendRaw({ t: 'resume', protocol: 1, mode: 'roam', token: badMap.token });
      let lr = null;
      try { lr = await legacyResume.waitFor((m) => m.t === 'err' || m.t === 'init', { from: lrMark, timeout: 1800, label: 'protocol 1 resume 响应' }); } catch {}
      check('JOIN-18', '旧 protocol 1 的 resume 也须被拒绝（不能凭旧协议恢复协议 2 玩家）', !!lr && lr.t === 'err', lr ? `实得 t=${lr.t} ${lr.code ? 'code=' + lr.code : 'resumed=' + lr.resumed}` : '1.8s 内无 err/init 响应', '新连接发送 {t:"resume",protocol:1,mode:"roam",token:<合法凭据>}');
      if (lr?.t === 'init') {
        roomIds[lr.mode || 'roam'].push(lr.id);
        tokens[lr.id] = legacyResume.token;
      }
      await legacyResume.closeAndWait(1500);
    }
  });

  // ============ 2. 隐私与不同模式隔离 ============
  await runGroup('2. init/摘要隐私、聊天与模式隔离', async () => {
    await sleep(300);
    // 2.1 B 的 init.players 只包含同房摘要，不含敏感字段
    const initB = roamB.log.find((e) => e.msg.t === 'init').msg;
    const aBrief = initB.players.find((p) => p.id === roamA.id);
    if (!aBrief) throw abort('乙的 init.players 未包含甲');
    equal('PRIV-01', '乙看到的甲摘要字段白名单（无 inventory/receipt/resumeToken/cart 等）', Object.keys(aBrief).sort(), Object.keys(aBrief).filter((k) => BRIEF_KEYS.has(k)).sort(), `keys=${Object.keys(aBrief).join(',')}`);
    check('PRIV-02', '乙的 init.players 不含甲的任何私密字段', !deepFindKeys(aBrief, FORBIDDEN_KEYS).length, `forbidden=${deepFindKeys(aBrief, FORBIDDEN_KEYS).join(',') || '无'}`);
    check('PRIV-03', '乙的 init.players 含同房甲、乙且无跨模式玩家', initB.players.some((p) => p.id === roamA.id) && initB.players.some((p) => p.id === roamB.id) && !initB.players.some((p) => [trekA.id, extE0.id].includes(p.id)), `ids=${initB.players.map((p) => p.id).join(',')}`);
    // 2.2 token 仅出现在本人 init
    const tokenA = roamA.token;
    check('PRIV-04', '甲的 resumeToken 不出现在乙收到的任何消息中', !roamB.log.some((e) => JSON.stringify(e.msg).includes(tokenA)), `乙收到 ${roamB.log.length} 条消息`);
    check('PRIV-05', '甲的 resumeToken 在甲收到的消息中仅出现于本人 init', roamA.log.filter((e) => JSON.stringify(e.msg).includes(tokenA)).length === 1 && roamA.log.find((e) => JSON.stringify(e.msg).includes(tokenA)).msg.t === 'init', '仅 init 一条');
    // 2.3 所有收到消息的摘要形状/私密字段扫描
    const shapeBad = [roamA, roamB, trekA, trekB, trekC, trekD, extE0, extE1, extE2, extE3, extE4].flatMap(briefShapeProblems);
    check('PRIV-06', '所有真人收到的 init/presence/join/pos 摘要均无白名单外字段', shapeBad.length === 0, shapeBad.length ? shapeBad.slice(0, 8).join('; ') : '11 名真人 × 当前全部消息');
    const privacyBad = [roamA, roamB, trekA, trekB, trekC, trekD, extE0, extE1, extE2, extE3, extE4].flatMap(privacyProblems);
    check('PRIV-07', '所有非本人快照消息（presence/join/pos/chat/event/weather 等）不含库存/回执/凭据字段', privacyBad.length === 0, privacyBad.length ? privacyBad.slice(0, 8).join('; ') : '扫描通过');
    const ownBad = [roamA, roamB, trekA, trekB, trekC, trekD, extE0, extE1, extE2, extE3, extE4].flatMap(ownScopedProblems);
    check('PRIV-08', '每个连接收到的 state/result/init 快照均只属于本人 runId', ownBad.length === 0, ownBad.length ? ownBad.slice(0, 8).join('; ') : '无他人 runId 快照');

    // 2.4 不同模式玩家集合隔离
    const roomSet = Object.fromEntries(Object.entries(roomIds).map(([k, v]) => [k, new Set(v)]));
    const clientRoom = new Map([
      [roamA, 'roam'], [roamB, 'roam'], [trekA, 'trek'], [trekB, 'trek'], [trekC, 'trek'], [trekD, 'trek'],
      [extE0, 'extreme'], [extE1, 'extreme'], [extE2, 'extreme'], [extE3, 'extreme'], [extE4, 'extreme'],
    ]);
    const crossRefs = [];
    for (const c of allClients) {
      const room = cRoom(c);
      if (!room) continue;
      for (const { msg } of c.log) {
        for (const id of referencedIds(msg)) {
          if (!roomSet[room].has(id)) crossRefs.push(`${c.label}(${room}) 在 ${msg.t}${msg.kind ? ':' + msg.kind : ''} 看到外房 id=${id}`);
        }
      }
    }
    function cRoom(c) {
      if (c === roamA || c === roamB) return 'roam';
      if (c === badMapRef) return 'roam';
      if (c === badModeRef) return badModeRef.state ? (badModeRef._joinedMode || null) : null;
      return clientRoom.get(c) || null;
    }
    check('ISO-01', '各模式玩家的 init/presence/join/pos/chat/event 从不引用其它模式玩家 id', crossRefs.length === 0, crossRefs.length ? crossRefs.slice(0, 6).join('; ') : `roam=${roomIds.roam.length} trek=${roomIds.trek.length} extreme=${roomIds.extreme.length}`);
    // 直接校验各房 init.players
    const trekInit = trekA.log.find((e) => e.msg.t === 'init').msg;
    const extInit = extE0.log.find((e) => e.msg.t === 'init').msg;
    check('ISO-02', 'trek 的 init.players 不含 roam/extreme 玩家', !trekInit.players.some((p) => roomIds.roam.includes(p.id) || roomIds.extreme.includes(p.id)), `trek init ids=${trekInit.players.map((p) => p.id).join(',')}`);
    check('ISO-03', 'extreme 的 init.players 不含 roam/trek 玩家', !extInit.players.some((p) => roomIds.roam.includes(p.id) || roomIds.trek.includes(p.id)), `extreme init ids=${extInit.players.map((p) => p.id).join(',')}`);

    // 2.5 聊天同房中继、跨模式不泄漏
    const chatRoam = `漫游频道-${crypto.randomBytes(3).toString('hex')}`;
    const rMarkA = roamA.mark(); const rMarkB = roamB.mark(); const tMarkA = trekA.mark(); const eMark = extE0.mark();
    roamA.sendRaw({ t: 'chat', text: chatRoam });
    const gotChat = await roamB.waitFor((m) => m.t === 'chat' && m.text === chatRoam, { from: rMarkB, timeout: 2500, label: '乙收到甲聊天' });
    check('CHAT-01', '同房真人收到聊天且带正确发送者', gotChat.id === roamA.id && gotChat.name === '漫游甲' && typeof gotChat.color === 'string', `id=${gotChat.id} name=${gotChat.name}`);
    check('CHAT-02', '发送者不回显自己的聊天', !roamA.seen((m) => m.t === 'chat' && m.text === chatRoam, rMarkA).length, '甲未收到自己的 chat');
    await sleep(350);
    check('CHAT-03', 'roam 聊天不泄漏到 trek/extreme 房间', !trekA.seen((m) => m.t === 'chat' && m.text === chatRoam, tMarkA).length && !extE0.seen((m) => m.t === 'chat' && m.text === chatRoam, eMark).length, 'trek甲/extreme目标均未收到');

    const chatTrek = `穿越频道-${crypto.randomBytes(3).toString('hex')}`;
    const tbMark = trekB.mark(); const raMark = roamA.mark(); const rbMark = roamB.mark(); const eMark2 = extE0.mark();
    trekA.sendRaw({ t: 'chat', text: chatTrek });
    const gotTrek = await trekB.waitFor((m) => m.t === 'chat' && m.text === chatTrek, { from: tbMark, timeout: 2500, label: '穿越乙收到穿越甲聊天' });
    check('CHAT-04', 'trek 同房聊天中继正常', gotTrek.id === trekA.id && gotTrek.text === chatTrek, `id=${gotTrek.id}`);
    await sleep(350);
    check('CHAT-05', 'trek 聊天不泄漏到 roam/extreme 房间', !roamA.seen((m) => m.t === 'chat' && m.text === chatTrek, raMark).length && !roamB.seen((m) => m.t === 'chat' && m.text === chatTrek, rbMark).length && !extE0.seen((m) => m.t === 'chat' && m.text === chatTrek, eMark2).length, 'roam甲/乙、extreme目标均未收到');

    const chatExt = `极境频道-${crypto.randomBytes(3).toString('hex')}`;
    const e1Mark = extE1.mark(); const raMark2 = roamA.mark(); const taMark = trekA.mark();
    extE0.sendRaw({ t: 'chat', text: chatExt });
    const gotExt = await extE1.waitFor((m) => m.t === 'chat' && m.text === chatExt, { from: e1Mark, timeout: 2500, label: '极境救援收到极境目标聊天' });
    check('CHAT-06', 'extreme 同房聊天中继正常', gotExt.id === extE0.id && gotExt.text === chatExt, `id=${gotExt.id}`);
    await sleep(350);
    check('CHAT-07', 'extreme 聊天不泄漏到 roam/trek 房间', !roamA.seen((m) => m.t === 'chat' && m.text === chatExt, raMark2).length && !trekA.seen((m) => m.t === 'chat' && m.text === chatExt, taMark).length, 'roam甲/trek甲均未收到');
  });

  // ============ 3. 采购：双发/重发幂等、目录重算、非法单原子拒绝、重复采购被拒 ============
  await runGroup('3. 采购：双发幂等、目录重算、非法单拒绝、重复采购拒绝', async () => {
    const cartA = { tent: 1, downBag: 1, food: 8, water: 3, kit: 1 };
    const expA = validateCart(cartA, 'roam');
    if (!expA.ok) throw abort('测试用 roam 采购单本身非法');
    // 故意伪造客户端总价/余款/回执，服务端必须按目录重算。
    const pktA = roamA.makeAction('submitPurchase', {
      cart: cartA, totalYuan: 1, priceYuan: 1, balanceYuan: 99999, massG: 1,
      receipt: { id: 'fake-receipt', totalYuan: 0, balanceYuan: 10000 },
    }, { runId: null, requestId: 1 });
    const aMark = roamA.mark();
    const bMark = roamB.mark();
    roamA.sendRaw(pktA);
    roamA.sendRaw(pktA); // 同一 requestId 双发
    const two = await roamA.waitCount((m) => m.t === 'result' && m.requestId === 1, 2, { from: aMark, timeout: 4500, label: '双发采购回执 ×2' });
    const [res1, res2] = two;
    check('BUY-01', '同 requestId 双发均返回 ok=true 的 result', res1.ok === true && res2.ok === true && res1.t === 'result' && res2.t === 'result', `ok=${res1.ok}/${res2.ok}`);
    check('BUY-02', '双发两次回执逐字段一致（第二次只读缓存，不重新执行）', same(res1, res2), `runId=${res1.runId} version=${res1.state.version}`);
    const runA1 = res1.runId;
    ctx.runA1 = runA1;
    ctx.tokenA = roamA.token;
    ctx.firstPurchaseResult = res1;
    ctx.cartA = cartA;
    check('BUY-03', '采购生成唯一 runId 与绑定回执 id', typeof runA1 === 'string' && runA1.length > 0 && res1.state.runId === runA1 && res1.receipt?.id === runA1 + '-receipt', `runId=${runA1} receipt.id=${res1.receipt?.id}`);
    equal('BUY-04', '回执总价/余款/物重/预算按目录重算，忽略伪造的 totalYuan=1 等字段', {
      totalYuan: res1.receipt.totalYuan, balanceYuan: res1.receipt.balanceYuan, massG: res1.receipt.massG,
      budgetYuan: res1.receipt.budgetYuan, limitG: res1.receipt.limitG,
    }, {
      totalYuan: expA.totalYuan, balanceYuan: expA.balanceYuan, massG: expA.massG, budgetYuan: MODES.roam.budgetYuan, limitG: 25000,
    }, `目录重算=${expA.totalYuan} 元，余 ${expA.balanceYuan} 元，${expA.massG} g`);
    equal('BUY-05', '回执 cart 为目录校验后的干净清单', res1.receipt.cart, expA.cart);
    const invA1 = res1.state.inventory;
    equal('BUY-06', '双发后库存只生成一份（逐商品数量）', {
      tent: qtyOf(invA1, 'tent'), downBag: qtyOf(invA1, 'downBag'), food: qtyOf(invA1, 'food'), water: qtyOf(invA1, 'water'), kit: qtyOf(invA1, 'kit'), totalItems: invA1.length,
    }, { tent: 1, downBag: 1, food: 8, water: 3, kit: 1, totalItems: 7 }, `items=${idsOf(invA1).join(',')}`);
    equal('BUY-07', '库存实例总重与 state.massG/weightTier 一致', {
      mass: totalMassOf(invA1), stateMass: res1.state.massG, tier: res1.state.weightTier, derivedTier: res1.state.derived.tier.id,
    }, {
      mass: expA.massG, stateMass: expA.massG, tier: massTier(expA.massG).id, derivedTier: massTier(expA.massG).id,
    }, `mass=${expA.massG}g tier=${massTier(expA.massG).id}`);
    check('BUY-08', '双发只记一次采购决策、只发一次 depart 广播', res1.state.decisions.filter((d) => d.kind === 'purchase').length === 1, `purchase decisions=${res1.state.decisions.filter((d) => d.kind === 'purchase').length}`);
    let departSeen = 0;
    try {
      await roamB.waitFor((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id && m.runId === runA1, { from: bMark, timeout: 2500, label: '乙看到甲出发' });
      await sleep(350);
      departSeen = roamB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id, bMark).length;
    } catch {}
    equal('BUY-09', '同房乙只收到一次甲的 depart 事件', departSeen, 1, `runId=${runA1}`);
    check('BUY-10', '乙收到的 depart 事件不含库存/回执/凭据', !deepFindKeys(roamB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id, bMark), FORBIDDEN_KEYS).length, '仅 id/name/runId/kind');

    // 250ms 后以同 requestId 重发，但故意换一份更便宜的 cart；应返回最初回执，不改状态。
    await sleep(250);
    const replayMark = roamA.mark();
    const replayPkt = { ...pktA, cart: { tent: 1 }, totalYuan: 399 };
    roamA.sendRaw(replayPkt);
    const [resReplay] = await roamA.waitCount((m) => m.t === 'result' && m.requestId === 1, 1, { from: replayMark, timeout: 3000, label: '重发同 requestId 回执' });
    check('BUY-11', '同 requestId 重发（即使负载不同）仍返回首次缓存回执', same(resReplay, res1), `回执 runId=${resReplay.runId}`);
    check('BUY-12', '重发后当前库存/余款仍是一次采购的结果', qtyOf(roamA.state.inventory, 'tent') === 1 && qtyOf(roamA.state.inventory, 'food') === 8 && qtyOf(roamA.state.inventory, 'water') === 3 && roamA.state.runId === runA1, `当前 state runId=${roamA.state.runId} food=${qtyOf(roamA.state.inventory, 'food')}`);
    await sleep(250);
    equal('BUY-13', '重发不产生第二次 depart', roamB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id, bMark).length, 1);

    // 新 requestId 再次 submitPurchase：应被拒，库存/余款不变。
    const dup = await roamA.action('submitPurchase', { cart: cartA });
    check('BUY-14', '新 requestId 重复采购被拒且给出明确原因', dup.ok === false && dup.reason === '已经出发，不能重复采购或途中购买', `ok=${dup.ok} reason=${dup.reason}`);
    equal('BUY-15', '重复采购被拒后库存/回执/runId 均未变化', {
      runId: dup.state.runId, food: qtyOf(dup.state.inventory, 'food'), tent: qtyOf(dup.state.inventory, 'tent'), water: qtyOf(dup.state.inventory, 'water'),
      receiptTotal: dup.state.receipt.totalYuan,
    }, { runId: runA1, food: 8, tent: 1, water: 3, receiptTotal: expA.totalYuan });
    await sleep(250);
    equal('BUY-16', '重复采购被拒不产生额外 depart', roamB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id, bMark).length, 1);

    // trek 丁：非法采购单逐项原子拒绝（当前仍 shopping，库存为空）。
    const dMarkB = trekB.mark();
    const badCarts = [
      ['超预算', { ...PRESET_BY_ID.teamA.cart, sat: 1 }],
      ['超携行上限', { water: 30, tent: 1 }],
      ['双帐篷（同槽互斥）', { tent: 1, alpineTent: 1 }],
      ['同种帐篷超数量', { tent: 2 }],
      ['非法价格字段注入 cart.priceYuan', { tent: 1, priceYuan: 0 }],
      ['负数量', { tent: -1 }],
      ['小数数量', { food: 1.5 }],
      ['未知商品', { magic: 1 }],
    ];
    for (const [label, cart] of badCarts) {
      const exp = validateCart(cart, 'trek');
      const res = await trekD.action('submitPurchase', { cart });
      const clean = res.state.stage === 'shopping' && res.state.runId === null && res.state.inventory.length === 0 && res.state.receipt === null && res.state.massG === BASE_MASS_G;
      check('BUY-17.' + badCarts.findIndex(([l]) => l === label), `trek 拒绝${label}：${exp.reason}`, exp.ok === false && res.ok === false && res.reason === exp.reason && clean, `server="${res.reason}" catalog="${exp.reason}"；状态保持 shopping/空库存`);
    }
    await sleep(300);
    equal('BUY-18', '全部非法采购单均未产生 depart 广播', trekB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === trekD.id, dMarkB).length, 0);
    check('BUY-19', '全部非法单后丁仍为 shopping、空库存、runId=null', trekD.state.stage === 'shopping' && trekD.state.runId === null && trekD.state.inventory.length === 0 && trekD.state.receipt === null, `stage=${trekD.state.stage} inv=${trekD.state.inventory.length}`);
    // 拒绝不锁死：同一连接换合法清单应成功。
    const cartD = { food: 4, water: 1 };
    const expD = validateCart(cartD, 'trek');
    const resD = await trekD.action('submitPurchase', { cart: cartD });
    check('BUY-20', '非法单被拒后同一玩家提交合法单可正常出发', resD.ok === true && resD.state.stage === 'active' && resD.state.runId && resD.receipt.totalYuan === expD.totalYuan && resD.receipt.balanceYuan === expD.balanceYuan, `runId=${resD.runId} 花费=${resD.receipt?.totalYuan} 余=${resD.receipt?.balanceYuan}`);
    ctx.runD = resD.runId;
    await trekB.waitFor((m) => m.t === 'event' && m.kind === 'depart' && m.id === trekD.id && m.runId === resD.runId, { from: dMarkB, timeout: 2500, label: '穿越乙看到丁出发' });
    pass('BUY-21', '合法单出发广播 depart 且只出现一次', `runId=${resD.runId}`);
  });

  // ============ 4. 位置：正常移动同步、超速/越界/伪造高度拒绝、持续超速探针 ============
  await runGroup('4. 位置同步与反作弊（pos）', async () => {
    const runA = ctx.runA1;
    const p0 = { x: roamA.state.x, z: roamA.state.z };
    const bPosMark = roamB.mark();
    const posPkt = (x, z, extra = {}) => ({ t: 'pos', runId: runA, x, z, ry: 1.3, mv: 1, ...extra });
    // 4.1 正常移动
    const p1 = { x: p0.x + 0.9, z: p0.z + 0.3 };
    const y1 = heightAt(p1.x, p1.z);
    roamA.sendRaw(posPkt(p1.x, p1.z, { y: y1 }));
    let gotPos;
    try {
      gotPos = await roamB.waitFor((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - p1.x) < 1e-6 && Math.abs(m.z - p1.z) < 1e-6, { from: bPosMark, timeout: 2500, label: '乙收到甲正常移动 pos' });
    } catch (e) { throw abort('正常移动未同步给乙: ' + e.message); }
    check('POS-01', '正常移动 pos 同步给同房他人（坐标一致）', Math.abs(gotPos.x - p1.x) < 1e-6 && Math.abs(gotPos.z - p1.z) < 1e-6 && Math.abs(gotPos.y - y1) < 0.02, `x=${gotPos.x} y=${gotPos.y} z=${gotPos.z}`);
    check('POS-02', '他人收到的 pos 仅是公开摘要，不含完整库存/回执/凭据', deepFindKeys(gotPos, FORBIDDEN_KEYS).length === 0 && gotPos.runId === runA && !('inventory' in gotPos) && !('teamInfo' in gotPos), `keys=${Object.keys(gotPos).join(',')}`);

    // 4.2 超速瞬移：立即发送 +60/+10 的跳变，应被拒并收到 reject notice
    const jump = { x: p1.x + 60, z: p1.z + 10 };
    const aNoticeMark = roamA.mark();
    roamA.sendRaw(posPkt(jump.x, jump.z, { y: heightAt(jump.x, jump.z) }));
    let rejectNotice = null;
    try { rejectNotice = await roamA.waitFor((m) => m.t === 'notice' && m.kind === 'reject', { from: aNoticeMark, timeout: 2000, label: '超速拒绝 notice' }); } catch {}
    check('POS-03', '超速瞬移被拒并向本人发出 reject 提示', !!rejectNotice && /位置变化异常/.test(rejectNotice.text), rejectNotice ? `text=${rejectNotice.text}` : '未收到 reject notice');
    await sleep(260);
    check('POS-04', '被拒瞬移未广播给他人', !roamB.seen((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - jump.x) < 1, bPosMark).length, `未出现 x≈${jump.x.toFixed(2)}`);
    // 被拒后从 p1 附近继续正常移动，证明服务端位置仍停在 p1（未被跳变污染）
    const p2 = { x: p1.x + 0.35, z: p1.z - 0.2 };
    roamA.sendRaw(posPkt(p2.x, p2.z, { y: heightAt(p2.x, p2.z) }));
    let gotP2 = null;
    try { gotP2 = await roamB.waitFor((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - p2.x) < 1e-6 && Math.abs(m.z - p2.z) < 1e-6, { from: bPosMark, timeout: 2500, label: '乙收到 p2' }); } catch {}
    check('POS-05', '超速被拒后服务端位置未被改写（相邻小步仍被接受）', !!gotP2, gotP2 ? `accepted p2=(${p2.x.toFixed(2)},${p2.z.toFixed(2)})` : 'p2 未被接受');

    // 4.3 越界：x 超 LIMIT_X、z 超 LIMIT_Z、非数值
    const p3 = { x: p2.x + 0.25, z: p2.z + 0.15 };
    roamA.sendRaw(posPkt(LIMIT_X + 1, p2.z));
    await sleep(120);
    roamA.sendRaw(posPkt(p2.x, -LIMIT_Z - 1));
    await sleep(120);
    roamA.sendRaw({ t: 'pos', runId: runA, x: 'not-a-number', z: p2.z });
    await sleep(300);
    check('POS-06', '越界 x>LIMIT_X / z<-LIMIT_Z / 非数值 pos 均被拒且不广播', !roamB.seen((m) => m.t === 'pos' && m.id === roamA.id && (m.x > LIMIT_X + 0.01 || m.z < -LIMIT_Z - 0.01 || typeof m.x !== 'number'), bPosMark).length, `LIMIT_X=${LIMIT_X.toFixed(1)} LIMIT_Z=${LIMIT_Z.toFixed(1)}`);
    roamA.sendRaw(posPkt(p3.x, p3.z, { y: heightAt(p3.x, p3.z) }));
    let gotP3 = null;
    try { gotP3 = await roamB.waitFor((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - p3.x) < 1e-6 && Math.abs(m.z - p3.z) < 1e-6, { from: bPosMark, timeout: 2500, label: '乙收到 p3' }); } catch {}
    check('POS-07', '越界尝试后相邻合法移动仍被接受', !!gotP3, gotP3 ? `accepted p3=(${p3.x.toFixed(2)},${p3.z.toFixed(2)})` : 'p3 未被接受');

    // 4.4 伪造高度：x/z 在允许距离内但 y 偏离地形 > 6.5
    const pForge = { x: p3.x + 0.3, z: p3.z };
    const yForge = heightAt(pForge.x, pForge.z) + 20;
    roamA.sendRaw(posPkt(pForge.x, pForge.z, { y: yForge }));
    await sleep(280);
    check('POS-08', 'y 偏离地形 20 的伪造位置被拒且不广播', !roamB.seen((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - pForge.x) < 1e-6, bPosMark).length, `伪造 y=${yForge.toFixed(2)} 地形 y=${heightAt(pForge.x, pForge.z).toFixed(2)}`);
    roamA.sendRaw(posPkt(pForge.x, pForge.z, { y: heightAt(pForge.x, pForge.z) }));
    let gotP4 = null;
    try { gotP4 = await roamB.waitFor((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - pForge.x) < 1e-6 && Math.abs(m.z - pForge.z) < 1e-6, { from: bPosMark, timeout: 2500, label: '乙收到 p4' }); } catch {}
    check('POS-09', '伪造高度被拒后以正确地形高度重发同一坐标被接受', !!gotP4 && Math.abs(gotP4.y - heightAt(pForge.x, pForge.z)) < 0.02, gotP4 ? `accepted (${pForge.x.toFixed(2)},${pForge.z.toFixed(2)}) y=${gotP4.y}` : '正确 y 未被接受');
    check('POS-10', '正常移动后他人收到的 pos 仍无库存/回执/凭据', !roamB.seen((m) => m.t === 'pos' && m.id === roamA.id, bPosMark).some((m) => deepFindKeys(m, FORBIDDEN_KEYS).length), `乙累计收到甲 pos ${roamB.seen((m) => m.t === 'pos' && m.id === roamA.id, bPosMark).length} 条，均已扫描`);

    // 4.5 附加探针：trek 丁以约 55ms 间隔连续发送 1.3 单位小步（≈23.6 单位/秒，模式步速 2.68）
    const paceTrek = MODES.trek.pace;
    const maxSpeedTrek = paceTrek * 1.45 * 1.08 * 1.2 + 1.2;
    const dStart = { x: trekD.state.x, z: trekD.state.z };
    const bFloodMark = trekB.mark();
    const steps = 10;
    const stepDist = 1.3;
    const floodStart = Date.now();
    for (let i = 1; i <= steps; i++) {
      trekD.sendRaw({ t: 'pos', runId: ctx.runD, x: dStart.x + stepDist * i, z: dStart.z, ry: 1.3, mv: 1 });
      await sleep(55);
    }
    const floodSendSpan = (Date.now() - floodStart) / 1000;
    await sleep(250);
    const accepted = trekB.seen((m) => m.t === 'pos' && m.id === trekD.id, bFloodMark).filter((m) => m.x > dStart.x + 0.5);
    const maxX = accepted.reduce((n, m) => Math.max(n, m.x), dStart.x);
    const moved = maxX - dStart.x;
    const speed = moved / floodSendSpan;
    const floodOk = accepted.length >= steps;
    check('POS-11', `持续超速小步洪泛应被限速/拒绝（trek 步速 ${paceTrek}，单包上限约 ${maxSpeedTrek.toFixed(2)} 单位/秒）`, !floodOk, floodOk
      ? `实际：${steps} 包 × ${stepDist} 单位 / ${floodSendSpan.toFixed(2)}s = ${speed.toFixed(1)} 单位/秒（约 ${(speed / paceTrek).toFixed(1)}× 模式步速），全部被接受并广播，位移 ${moved.toFixed(1)} 单位`
      : `仅 ${accepted.length}/${steps} 包被接受，位移 ${moved.toFixed(1)} 单位`, 'trek 丁每 55ms 发送一次 pos，每次 x+1.3（房间仅在单包内比较 maxSpeed*dt+1，且 dt 下限 0.05、允许距离下限 1.4）');
  });

  // ============ 5. 断线保留、凭据恢复、旧回执重放、重开/旧 runId 拒绝、旧消息通道失效 ============
  await runGroup('5. 断线保留 / resume / 旧回执重放 / 重开与旧 runId', async () => {
    const runA1 = ctx.runA1;
    const tokenA = ctx.tokenA;
    const before = roamA.state;
    const beforeInv = JSON.parse(JSON.stringify(before.inventory));
    const beforeReceipt = JSON.parse(JSON.stringify(before.receipt));
    const beforeMass = before.massG;
    const beforeX = before.x; const beforeZ = before.z;
    if (!tokenA || !runA1) throw abort('缺少 roam 甲的凭据/局号');
    const bOfflineMark = roamB.mark();
    const aClose = await roamA.closeAndWait(3000);
    check('RESUME-01', '甲主动关闭 WebSocket 后连接关闭', roamA.closed === true, aClose ? `code=${aClose.code} wasClean=${aClose.wasClean}` : '未关闭');
    let offEvt = null;
    try { offEvt = await roamB.waitFor((m) => m.t === 'event' && m.kind === 'offline' && m.id === roamA.id, { from: bOfflineMark, timeout: 2500, label: '乙看到甲 offline' }); } catch {}
    check('RESUME-02', '队友看到 offline 事件并带 180s 保留提示', !!offEvt && offEvt.remainSec === 180 && offEvt.name === '漫游甲', offEvt ? `kind=${offEvt.kind} remainSec=${offEvt.remainSec}` : '未收到 offline');
    let offPresence = null;
    try {
      offPresence = await roamB.waitFor((m) => m.t === 'presence' && m.players?.some((p) => p.id === roamA.id && p.connected === false), { from: bOfflineMark, timeout: 2500, label: '乙 presence 显示甲 offline' });
    } catch {}
    const aOffBrief = offPresence?.players.find((p) => p.id === roamA.id);
    check('RESUME-03', 'presence 显示甲 connected=false、保留剩余秒数、runId 仍为原局', !!aOffBrief && aOffBrief.connected === false && aOffBrief.offlineRemainSec > 0 && aOffBrief.offlineRemainSec <= 180 && aOffBrief.runId === runA1, aOffBrief ? `connected=${aOffBrief.connected} remain=${aOffBrief.offlineRemainSec?.toFixed?.(1)} runId=${aOffBrief.runId}` : '未找到甲的摘要');
    check('RESUME-04', 'offline 摘要不含库存/回执/凭据', !deepFindKeys(aOffBrief || {}, FORBIDDEN_KEYS).length, `keys=${Object.keys(aOffBrief || {}).join(',')}`);
    await sleep(550);
    check('RESUME-05', '正常断线不生成遇难者：无 outcome/died、无 memorials、无 outcome 广播', !roamB.seen((m) => m.t === 'memorials', bOfflineMark).length && !roamB.seen((m) => m.t === 'event' && (m.kind === 'outcome' || m.kind === 'expired') && m.id === roamA.id, bOfflineMark).length && !roamB.seen((m) => m.t === 'finish_ok', bOfflineMark).length, '乙未收到任何死亡/纪念/终局事件');
    check('RESUME-06', '正常断线后乙仍看到甲保留在原局（connected=false）', roamB.state?.team === null && !roamB.seen((m) => m.t === 'event' && m.kind === 'offline' && m.id !== roamA.id, bOfflineMark).length, '仅甲离线');

    // 新连接凭据恢复
    const roamA2 = await new Client('漫游甲-恢复', url).open();
    // 模拟同一页面/JS 上下文自动重连：requestId 序号沿用断线前的值（新 socket 不是新客户端状态）。
    roamA2.seq = roamA.seq;
    const a2Mark = roamA2.mark();
    roamA2.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: tokenA });
    const resumeInit = await roamA2.waitFor((m) => m.t === 'init' || m.t === 'err', { from: a2Mark, timeout: 3500, label: 'resume 响应' });
    if (resumeInit.t !== 'init') throw abort(`resume 未返回 init: ${brief(resumeInit)}`);
    const preInitTypes = roamA2.log.slice(a2Mark, roamA2.log.findIndex((e) => e.msg === resumeInit)).map((e) => e.msg.t + (e.msg.kind ? ':' + e.msg.kind : ''));
    ctx.resumePreInitTypes = preInitTypes;
    check('RESUME-07', 'resume 返回 init.resumed=true 且协议/模式正确', resumeInit.resumed === true && resumeInit.protocol === PROTOCOL && resumeInit.mode === 'roam', `resumed=${resumeInit.resumed} mode=${resumeInit.mode}`);
    check('RESUME-08', 'resume 恢复原玩家 id、原 runId、原 resumeToken', resumeInit.id === roamA.id && resumeInit.state.runId === runA1 && resumeInit.resumeToken === tokenA, `id=${resumeInit.id} runId=${resumeInit.state.runId}`);
    equal('RESUME-09', 'resume 恢复原库存/回执/负重（逐字段对照断线前）', {
      inventory: resumeInit.state.inventory, receipt: resumeInit.state.receipt, massG: resumeInit.state.massG, weightTier: resumeInit.state.weightTier,
    }, { inventory: beforeInv, receipt: beforeReceipt, massG: beforeMass, weightTier: before.weightTier }, `库存 ${resumeInit.state.inventory.length} 件，${resumeInit.state.massG}g`);
    check('RESUME-10', 'resume 不重置位置（仍在断线前最后有效位置附近）', Math.abs(resumeInit.state.x - beforeX) < 0.01 && Math.abs(resumeInit.state.z - beforeZ) < 0.01, `x=${resumeInit.state.x.toFixed(2)} z=${resumeInit.state.z.toFixed(2)}`);
    let onlineEvt = null;
    try { onlineEvt = await roamB.waitFor((m) => m.t === 'event' && m.kind === 'online' && m.id === roamA.id, { from: bOfflineMark, timeout: 2500, label: '乙看到甲 online' }); } catch {}
    check('RESUME-11', '队友收到 online 事件且重新看到甲 connected=true、原 runId', !!onlineEvt && roamB.state?.team === null && roamB.log.slice(bOfflineMark).some((e) => e.msg.t === 'presence' && e.msg.players?.some((p) => p.id === roamA.id && p.connected === true && p.runId === runA1)), 'online + presence connected=true');
    // 记录恢复时的实际下发顺序（供协议集成核对）
    observe(`resume 新连接在 init 之前收到的帧顺序: ${preInitTypes.length ? preInitTypes.join(' → ') : '（无，init 最先）'} → init（init 自带完整 state；客户端须容忍 init 之前的 state/online/presence）`);
    const pong = await roamA2.ping();
    check('RESUME-12', '恢复后的连接可正常 ping/pong', pong.t === 'pong', `pong ts=${pong.ts}`);

    // 恢复后重放旧回执（采购 requestId=1）与再次采购
    const replayMark = roamA2.mark();
    const oldPkt = { t: 'action', action: 'submitPurchase', requestId: 1, runId: null, cart: ctx.cartA };
    roamA2.sendRaw(oldPkt);
    const [replayed] = await roamA2.waitCount((m) => m.t === 'result' && m.requestId === 1, 1, { from: replayMark, timeout: 3000, label: '恢复后重放旧采购回执' });
    check('RESUME-13', '恢复后重放旧采购 requestId 返回原缓存回执（只读）', same(replayed, ctx.firstPurchaseResult), `runId=${replayed.runId}`);
    check('RESUME-14', '恢复后重放旧回执未二次扣款/未改库存', roamA2.state.runId === runA1 && qtyOf(roamA2.state.inventory, 'food') === 8 && qtyOf(roamA2.state.inventory, 'tent') === 1 && qtyOf(roamA2.state.inventory, 'water') === 3, `runId=${roamA2.state.runId} food=${qtyOf(roamA2.state.inventory, 'food')}`);
    const again = await roamA2.action('submitPurchase', { cart: ctx.cartA });
    check('RESUME-15', '恢复后新 requestId 再次采购仍被拒', again.ok === false && again.reason === '已经出发，不能重复采购或途中购买' && qtyOf(again.state.inventory, 'food') === 8, `reason=${again.reason}`);

    // 重开：resetRun 需 confirm；返回 shopping 清空；重新采购生成新 runId
    const resetNo = await roamA2.action('resetRun', {});
    check('RESUME-16', 'resetRun 未确认被拒、仍保持原局', resetNo.ok === false && resetNo.reason === '重开需要确认放弃当前行程' && resetNo.state.runId === runA1 && resetNo.state.stage === 'active', `reason=${resetNo.reason}`);
    const bResetMark = roamB.mark();
    const resetOk = await roamA2.action('resetRun', { confirm: true });
    check('RESUME-17', '确认 resetRun 后回到 shopping、清空库存/回执/runId', resetOk.ok === true && resetOk.state.stage === 'shopping' && resetOk.state.runId === null && resetOk.state.inventory.length === 0 && resetOk.state.receipt === null, `stage=${resetOk.state.stage} runId=${resetOk.state.runId}`);
    const cartR = { tent: 1, food: 2 };
    const expR = validateCart(cartR, 'roam');
    const resR = await roamA2.action('submitPurchase', { cart: cartR });
    const runA2 = resR.runId;
    ctx.runA2 = runA2;
    check('RESUME-18', '重开后重新报价并生成不同 runId 与新库存', resR.ok === true && runA2 && runA2 !== runA1 && resR.receipt.totalYuan === expR.totalYuan && qtyOf(resR.state.inventory, 'food') === 2 && qtyOf(resR.state.inventory, 'tent') === 1 && qtyOf(resR.state.inventory, 'water') === 0 && resR.state.massG === expR.massG, `旧 runId=${runA1} 新 runId=${runA2} 新库存 ${resR.state.inventory.length} 件 ${resR.state.massG}g`);
    await sleep(300);
    check('RESUME-19', '重开/重新出发广播 reset 与新的 depart', roamB.seen((m) => m.t === 'event' && m.kind === 'reset' && m.id === roamA.id, bResetMark).length === 1 && roamB.seen((m) => m.t === 'event' && m.kind === 'depart' && m.id === roamA.id && m.runId === runA2, bResetMark).length === 1, '乙收到 1×reset、1×depart(新 runId)');

    // 旧局回执重放（在 run2 已生效后）：应返回 run1 的旧缓存，但不能改变当前 run2 状态
    const staleMark = roamA2.mark();
    roamA2.sendRaw({ t: 'action', action: 'submitPurchase', requestId: 1, runId: null, cart: ctx.cartA });
    const [staleReceipt] = await roamA2.waitCount((m) => m.t === 'result' && m.requestId === 1, 1, { from: staleMark, timeout: 3000, label: '重开后重放 run1 旧回执' });
    check('RESUME-20', '重开后重放旧 requestId 只返回 run1 旧缓存回执（带旧 runId）', staleReceipt.runId === runA1 && staleReceipt.state.runId === runA1 && qtyOf(staleReceipt.state.inventory, 'food') === 8 && qtyOf(staleReceipt.state.inventory, 'water') === 3, `缓存 runId=${staleReceipt.runId}`);
    const currentProbe = await roamA2.action('inspectWater', { id: 'nope' });
    check('RESUME-21', '旧回执重放未改写服务端当前状态：仍是 run2 的新库存', currentProbe.state.runId === runA2 && qtyOf(currentProbe.state.inventory, 'food') === 2 && qtyOf(currentProbe.state.inventory, 'water') === 0 && currentProbe.state.receipt?.totalYuan === expR.totalYuan, `当前 runId=${currentProbe.state.runId} food=${qtyOf(currentProbe.state.inventory, 'food')}`);
    // 旧 runId 的新 action 被拒
    const oldRunAct = await roamA2.action('eat', {}, { runId: runA1 });
    check('RESUME-22', '旧 runId 发新 action 被拒（已换局），不消耗当前库存', oldRunAct.ok === false && oldRunAct.reason === '已换局，请刷新状态' && oldRunAct.state.runId === runA2 && qtyOf(oldRunAct.state.inventory, 'food') === 2, `reason=${oldRunAct.reason}`);
    // 旧 runId 的 pos 被忽略；新 runId pos 正常
    const bOldPosMark = roamB.mark();
    const oldPos = { x: resR.state.x + 0.4, z: resR.state.z + 0.2 };
    roamA2.sendRaw({ t: 'pos', runId: runA1, x: oldPos.x, z: oldPos.z, ry: 1.3, mv: 1 });
    await sleep(300);
    check('RESUME-23', '旧 runId 的 pos 被忽略且不广播', !roamB.seen((m) => m.t === 'pos' && m.id === roamA.id, bOldPosMark).length, '乙未收到任何甲 pos');
    roamA2.sendRaw({ t: 'pos', runId: runA2, x: oldPos.x, z: oldPos.z, ry: 1.3, mv: 1 });
    let newPos = null;
    try { newPos = await roamB.waitFor((m) => m.t === 'pos' && m.id === roamA.id && Math.abs(m.x - oldPos.x) < 1e-6, { from: bOldPosMark, timeout: 2500, label: '乙收到新 runId pos' }); } catch {}
    check('RESUME-24', '新 runId 的同一位置 pos 正常同步', !!newPos && newPos.runId === runA2, newPos ? `runId=${newPos.runId}` : '未收到');

    // 旧消息类型（reset_run/eat/event/collect/return）在协议 2 连接上不得绕过新规则
    const legacyMark = roamA2.mark();
    const beforeLegacy = { runId: roamA2.state.runId, food: qtyOf(roamA2.state.inventory, 'food'), satiety: roamA2.state.needs.satiety };
    roamA2.sendRaw({ t: 'reset_run', runId: runA2 });
    roamA2.sendRaw({ t: 'eat' });
    roamA2.sendRaw({ t: 'event', kind: 'down' });
    roamA2.sendRaw({ t: 'collect', campIndex: 0 });
    roamA2.sendRaw({ t: 'return', runId: runA2 });
    await sleep(450);
    const legacyResult = roamA2.seen((m) => m.t === 'result', legacyMark);
    const afterProbe = await roamA2.action('inspectWater', { id: 'nope' });
    check('RESUME-25', '旧消息 reset_run/eat/event/collect/return 在协议 2 连接上被忽略', legacyResult.length === 0 && afterProbe.state.runId === runA2 && qtyOf(afterProbe.state.inventory, 'food') === beforeLegacy.food && afterProbe.state.needs.satiety <= beforeLegacy.satiety + 0.01 && !afterProbe.state.decisions.some((d) => d.kind === 'eat') && afterProbe.state.stage === 'active' && !afterProbe.state.down, `旧帧无 result；runId=${afterProbe.state.runId} food=${qtyOf(afterProbe.state.inventory, 'food')} stage=${afterProbe.state.stage} satiety ${beforeLegacy.satiety.toFixed(2)}→${afterProbe.state.needs.satiety.toFixed(2)}（自然衰减，无 +35）`);

    // 附加探针：页面刷新后 JS 内 seq 归零，resume/init/state 是否提供序号续接依据？
    const initKeys = Object.keys(resumeInit).sort();
    const stateKeys = Object.keys(resumeInit.state).sort();
    const resyncFields = ['maxRequest', 'nextRequestId', 'lastRequestId', 'requestSeq', 'seq', 'receipts'].filter((k) => initKeys.includes(k) || stateKeys.includes(k));
    check('RESUME-26', 'resume/init/state 提供请求序号续接依据（如 maxRequest/nextRequestId），使刷新后的客户端不会重用旧 requestId', resyncFields.length > 0, `init/state 中可用的续接字段: ${resyncFields.length ? resyncFields.join(',') : '无'}`, '检查 resume 的 init 顶层与 init.state 键；服务端保留 receipts 缓存与 maxRequest，但未下发');
    // 用全新 Client 模拟刷新：seq 从 0 重新开始，第一个新动作 requestId=1（resetRun 确认）。
    const roamA3 = await new Client('漫游甲-刷新', url).open();
    const a3Mark = roamA3.mark();
    roamA3.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: tokenA });
    const initA3 = await roamA3.waitFor((m) => m.t === 'init' || m.t === 'err', { from: a3Mark, timeout: 3500, label: '刷新后 resume 响应' });
    if (initA3.t !== 'init') throw abort(`刷新后 resume 失败: ${brief(initA3)}`);
    roamA3.ownRunIds.add(runA1); // 旧缓存回执属于本人旧局，扫描时视为本人历史
    await sleep(200);
    check('RESUME-27', '新连接 resume 后旧活动连接被 superseded 并关闭', roamA2.closed === true && roamA2.seen((m) => m.t === 'err' && m.code === 'superseded').length === 1, `旧连接 closed=${roamA2.closed}，收到 err.superseded=${roamA2.seen((m) => m.t === 'err' && m.code === 'superseded').length}`);
    const freshReq = { t: 'action', action: 'resetRun', requestId: 1, runId: runA2, confirm: true };
    roamA3.sendRaw(freshReq);
    const [freshRes] = await roamA3.waitCount((m) => m.t === 'result' && m.requestId === 1, 1, { from: roamA3.mark(), timeout: 2500, label: '刷新后首个新动作回执' });
    // 用足够大的新 requestId 查真实服务端状态（不依赖客户端的 seq 续接）
    const actualMark = roamA3.mark();
    roamA3.sendRaw({ t: 'action', action: 'inspectWater', requestId: 100, runId: runA2, id: 'nope' });
    const [actual] = await roamA3.waitCount((m) => m.t === 'result' && m.requestId === 100, 1, { from: actualMark, timeout: 2500, label: '真实状态探测回执' });
    roamA3.seq = 100;
    const staleHit = freshRes.ok === true && freshRes.runId === runA1 && freshRes.state.runId === runA1 && actual.state.runId === runA2 && actual.state.stage === 'active';
    check('RESUME-27B', '刷新后首个新动作（requestId=1 resetRun 确认）应被执行，而非命中旧采购缓存', !staleHit, staleHit
      ? `实际：收到旧采购缓存 ok=true runId=${freshRes.runId}，但真实状态仍为 runId=${actual.state.runId} stage=${actual.state.stage} food=${qtyOf(actual.state.inventory, 'food')}（resetRun 未执行）`
      : `fresh result runId=${freshRes.runId}；真实 runId=${actual.state.runId} stage=${actual.state.stage}`, '同一 token 新连接 resume 后（模拟刷新，seq 归零）发送 {action:"resetRun",requestId:1,runId:<当前>,confirm:true}');
  });

  // ============ 6. 旧连接延迟关闭不踢新连接；旧连接上的帧不再生效；漫游倒地倒计时实际超时 ============
  await runGroup('6. 旧连接延迟关闭 / superseded / 漫游倒地倒计时超时', async () => {
    const raw = new RawWS('漫游旧连(raw)', actualPort);
    await raw.connect();
    const rJoinMark = raw.mark();
    raw.sendRaw({ t: 'join', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', name: '漫游旧连' });
    const rawInit = await raw.waitFor((m) => m.t === 'init' || m.t === 'err', { from: rJoinMark, timeout: 3000, label: 'raw join 响应' });
    if (rawInit.t !== 'init') throw abort(`raw join 失败: ${brief(rawInit)}`);
    const rawId = rawInit.id;
    const rawToken = rawInit.resumeToken;
    raw.id = rawId; raw.token = rawToken;
    roomIds.roam.push(rawId);
    tokens[rawId] = rawToken;
    check('OLD-01', '原始 TCP WebSocket 客户端可正常入房并拿到凭据', typeof rawToken === 'string' && rawToken.length >= 24, `id=${rawId} tokenLen=${rawToken.length}`);
    const rawCart = { tent: 1, food: 2 };
    const rawBuy = { t: 'action', action: 'submitPurchase', requestId: 1, runId: null, cart: rawCart };
    const rawBuyMark = raw.mark();
    raw.sendRaw(rawBuy);
    const [rawRes] = await raw.waitCount((m) => m.t === 'result' && m.requestId === 1, 1, { from: rawBuyMark, timeout: 3000, label: 'raw 采购回执' });
    if (!rawRes.ok) throw abort(`raw 采购失败: ${rawRes.reason}`);
    const rawRunId = rawRes.runId;
    const rawInv = JSON.parse(JSON.stringify(rawRes.state.inventory));
    check('OLD-02', '旧连接先完成一次采购（runId/库存已建立）', rawRes.state.stage === 'active' && rawRunId && rawInv.length === 2, `runId=${rawRunId} 库存=${idsOf(rawInv).join(',')}`);

    // 新连接凭据接管
    const newR = await new Client('漫游旧连-新连接', url).open();
    const newRMark = newR.mark();
    const rawSupMark = raw.mark();
    newR.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: rawToken });
    const rInit = await newR.waitFor((m) => m.t === 'init' || m.t === 'err', { from: newRMark, timeout: 3500, label: 'R 新连接 resume 响应' });
    if (rInit.t !== 'init') throw abort(`R 新连接 resume 失败: ${brief(rInit)}`);
    ctx.roamR = newR;
    check('OLD-03', '新连接 resume 成功：恢复原 id/runId/库存', rInit.resumed === true && rInit.id === rawId && rInit.state.runId === rawRunId && same(rInit.state.inventory, rawInv), `id=${rInit.id} runId=${rInit.state.runId}`);
    let sup = null;
    try { sup = await raw.waitFor((m) => m.t === 'err' && m.code === 'superseded', { from: rawSupMark, timeout: 2500, label: '旧连接收到 superseded' }); } catch {}
    check('OLD-04', '旧连接收到 err.code=superseded 且不再收到业务消息', !!sup && /同一身份/.test(sup.msg || ''), sup ? `msg=${sup.msg}` : '未收到 superseded');
    try { await raw.waitEnded(2500); } catch {}
    check('OLD-05', '旧连接已收到服务端 FIN（半关闭），但客户端保持半开未立即关闭（模拟延迟关闭）', raw.ended === true && raw.closed === false, `ended=${raw.ended} closed=${raw.closed}`);

    // 旧连接仍可写：发送 chat/pos/action 应被忽略，不影响新连接/其他玩家
    const bOldMark = roamB.mark();
    const rawChat = `旧连接不应发言-${crypto.randomBytes(3).toString('hex')}`;
    raw.sendRaw({ t: 'chat', text: rawChat });
    raw.sendRaw({ t: 'pos', runId: rawRunId, x: rawRes.state.x + 0.5, z: rawRes.state.z + 0.3, ry: 1.3, mv: 1 });
    raw.sendRaw({ t: 'action', action: 'eat', requestId: 2, runId: rawRunId });
    await sleep(450);
    check('OLD-06', '旧连接被 superseded 后发送的 chat 不中继给他人', !roamB.seen((m) => m.t === 'chat' && m.text === rawChat, bOldMark).length, '乙未收到旧连接聊天');
    check('OLD-07', '旧连接被 superseded 后发送的 pos 不广播、action 不返回回执', !roamB.seen((m) => m.t === 'pos' && m.id === rawId, bOldMark).length && !raw.seen((m) => m.t === 'result' && m.requestId === 2, rawSupMark).length, '无 pos、无 result#2');
    const pong1 = await newR.ping();
    const probe1 = await newR.action('inspectWater', { id: 'nope' });
    check('OLD-08', '旧连接仍半开时新连接工作正常（ping/action 均成功，库存未变）', pong1.t === 'pong' && probe1.state.runId === rawRunId && same(probe1.state.inventory, rawInv) && newR.closed === false, `runId=${probe1.state.runId} 库存=${probe1.state.inventory.length} 件`);

    // 现在让旧连接真正关闭：其 close 事件迟到，不得踢掉新连接
    raw.end();
    try { await raw.waitClosed(2500); } catch {}
    await sleep(550);
    const offlineForR = roamB.seen((m) => m.t === 'event' && m.kind === 'offline' && m.id === rawId, bOldMark);
    check('OLD-09', '旧连接迟到关闭后，队友未收到 R 的 offline 事件', offlineForR.length === 0, `offline 事件数=${offlineForR.length}`);
    const latestPresence = roamB.seen((m) => m.t === 'presence', bOldMark).at(-1);
    const rBrief = latestPresence?.players.find((p) => p.id === rawId);
    check('OLD-10', '旧连接关闭后 presence 仍显示 R connected=true、原 runId', !!rBrief && rBrief.connected === true && rBrief.runId === rawRunId, rBrief ? `connected=${rBrief.connected} runId=${rBrief.runId}` : '无摘要');
    check('OLD-11', '新连接未被旧连接关闭影响（仍打开、未收到 err/关闭）', newR.closed === false && !newR.seen((m) => m.t === 'err').length, `closed=${newR.closed}`);
    const pong2 = await newR.ping();
    const probe2 = await newR.action('inspectWater', { id: 'nope' });
    check('OLD-12', '旧连接关闭后新连接仍可正常 ping/action，runId/库存不变', pong2.t === 'pong' && probe2.state.runId === rawRunId && same(probe2.state.inventory, rawInv), `runId=${probe2.state.runId} 库存=${probe2.state.inventory.length} 件`);
    // 新连接仍能正常同步位置给乙
    const bAfterMark = roamB.mark();
    const rPos = { x: rawRes.state.x + 0.25, z: rawRes.state.z + 0.15 };
    newR.sendRaw({ t: 'pos', runId: rawRunId, x: rPos.x, z: rPos.z, ry: 1.3, mv: 1 });
    let rGotPos = null;
    try { rGotPos = await roamB.waitFor((m) => m.t === 'pos' && m.id === rawId && Math.abs(m.x - rPos.x) < 1e-6, { from: bAfterMark, timeout: 2500, label: '乙收到新连接 R 的 pos' }); } catch {}
    check('OLD-13', '旧连接关闭后新连接的 pos 仍正常广播给队友', !!rGotPos && rGotPos.runId === rawRunId, rGotPos ? `x=${rGotPos.x.toFixed(2)}` : '未收到');

    // 漫游倒地倒计时实际超时：8 秒后由漫游救援送回，不生成遇难者
    const bDownMark = roamB.mark();
    const rDownMark = newR.mark();
    const fallRes = await newR.action('fall', {});
    if (!fallRes.ok || !fallRes.state.down) throw abort('漫游 R 未能进入倒地状态');
    const downAt = Date.now();
    let downEvt = null;
    try { downEvt = await roamB.waitFor((m) => m.t === 'event' && m.kind === 'down' && m.id === rawId, { from: bDownMark, timeout: 2000, label: '乙看到 R 倒地' }); } catch {}
    check('TIME-01', '漫游倒地广播给队友，含倒地剩余秒数（downSec=8）', !!downEvt && downEvt.down?.remainingSec === MODES.roam.downSec, downEvt ? `down.remainingSec=${downEvt.down?.remainingSec}` : '未收到 down 广播');
    let returned = null;
    try { returned = await newR.waitFor((m) => m.t === 'return' && m.runId === rawRunId, { from: rDownMark, timeout: 12000, label: '漫游倒地超时自动送回' }); } catch {}
    const downElapsed = (Date.now() - downAt) / 1000;
    check('TIME-02', '漫游倒地倒计时真实超时（约 8s）后收到 return 送回事件', !!returned && downElapsed >= MODES.roam.downSec - 0.8 && downElapsed <= MODES.roam.downSec + 3.5, returned ? `实测 ${downElapsed.toFixed(2)}s，送回 ${returned.wp}` : `未收到 return（已等 ${downElapsed.toFixed(2)}s）`);
    await sleep(350);
    const rAfter = newR.state;
    check('TIME-03', '漫游超时后恢复 active、down=null，记录 roamRescue，未进入终局', rAfter.stage === 'active' && rAfter.down === null && rAfter.outcome === null && rAfter.rescueLog.some((l) => l.kind === 'roamRescue'), `stage=${rAfter.stage} down=${rAfter.down} outcome=${rAfter.outcome} log=${rAfter.rescueLog.map((l) => l.kind).join(',')}`);
    check('TIME-04', '漫游倒地超时不生成遇难者/纪念点', !roamB.seen((m) => m.t === 'memorials', bDownMark).length && !roamB.seen((m) => m.t === 'event' && m.kind === 'outcome' && m.id === rawId, bDownMark).length, '乙未收到 memorials/outcome');
  });

  // ============ 7. 同房真人组队、赠食（直接转移）、装备邀请接受、负重/档位变化 ============
  await runGroup('7. 同房真人组队、赠食与装备邀请接受、负重变化', async () => {
    const cartA = PRESET_BY_ID.teamA.cart;
    const cartB = PRESET_BY_ID.teamB.cart;
    const cartC = { kit: 2, food: 6, water: 2, lamp: 1, shell: 1 };
    const buyA = await buyCart(trekA, cartA, 'trek');
    const buyB = await buyCart(trekB, cartB, 'trek');
    const buyC = await buyCart(trekC, cartC, 'trek');
    ctx.trekRunA = buyA.res.runId; ctx.trekRunB = buyB.res.runId; ctx.trekRunC = buyC.res.runId;
    check('TEAM-00', 'trek 甲乙丙均按各自清单出发（背包/余款/档位）', buyA.res.state.massG === 13250 && buyB.res.state.massG === 10800 && buyC.res.state.massG === 6200 && buyA.res.state.weightTier === 'normal' && buyB.res.state.weightTier === 'normal' && buyC.res.state.weightTier === 'ultralight', `甲 ${buyA.res.state.massG}g/${buyA.res.state.weightTier}，乙 ${buyB.res.state.massG}g/${buyB.res.state.weightTier}，丙 ${buyC.res.state.massG}g/${buyC.res.state.weightTier}`);

    // 7.1 甲向乙发起组队邀请，乙接受
    const bTeamMark = trekB.mark();
    const teamReq = await trekA.action('team', { targetId: trekB.id, targetRun: ctx.trekRunB });
    check('TEAM-01', '甲发起组队邀请成功（回执 ok，邀请挂在乙身上）', teamReq.ok === true && teamReq.state.team === null, `ok=${teamReq.ok} team=${teamReq.state.team}`);
    let bInviteMsg = null;
    try { bInviteMsg = await trekB.waitFor((m) => m.t === 'state' && m.state?.invite?.type === 'team' && m.state.invite.from === trekA.id, { from: bTeamMark, timeout: 2500, label: '乙收到组队邀请 state' }); } catch {}
    const teamInvite = bInviteMsg?.state?.invite;
    check('TEAM-02', '乙收到待处理组队邀请（含邀请 id/发起人/局号/有效期）', !!teamInvite && Number.isInteger(teamInvite.id) && teamInvite.from === trekA.id && teamInvite.runId === ctx.trekRunA && teamInvite.untilSim > bInviteMsg.state.simSec, teamInvite ? `invite.id=${teamInvite.id} from=${teamInvite.fromName} until=${teamInvite.untilSim}` : '未收到邀请');
    if (!teamInvite) throw abort('缺少组队邀请，无法继续');
    const aTeamMark = trekA.mark();
    const cTeamMark = trekC.mark();
    const bAccept = await trekB.action('accept', { inviteId: teamInvite.id });
    check('TEAM-03', '乙接受邀请后双方 team 相同、邀请清除', bAccept.ok === true && typeof bAccept.state.team === 'string' && bAccept.state.team.startsWith('team-') && bAccept.state.invite === null, `team=${bAccept.state.team}`);
    let aTeamMsg = null;
    try { aTeamMsg = await trekA.waitFor((m) => m.t === 'state' && m.state?.team === bAccept.state.team, { from: aTeamMark, timeout: 2500, label: '甲收到成队 state' }); } catch {}
    check('TEAM-04', '甲同步收到同一 team id；丙未组队', !!aTeamMsg && aTeamMsg.state.invite === null && trekC.state.team === null, `甲 team=${aTeamMsg?.state?.team} 丙 team=${trekC.state.team}`);
    await sleep(450);
    const bTeamPresence = trekB.seen((m) => m.t === 'presence', bTeamMark).at(-1);
    const aAsTeammate = bTeamPresence?.players.find((p) => p.id === trekA.id);
    check('TEAM-05', '队友乙的 presence 中甲带 teamInfo（体温/健康/风险等），不含库存/回执/凭据', !!aAsTeammate?.teamInfo && !deepFindKeys(aAsTeammate, FORBIDDEN_KEYS).length && ['temp', 'health', 'stamina', 'risk', 'help', 'intent', 'track'].every((k) => k in aAsTeammate.teamInfo), aAsTeammate?.teamInfo ? `teamInfo keys=${Object.keys(aAsTeammate.teamInfo).join(',')}` : '无 teamInfo');
    check('TEAM-06', '非队友丙看不到甲/乙的 teamInfo，也收不到邀请/私密状态', !trekC.seen((m) => (m.t === 'presence' || m.t === 'pos') && (m.players || [m]).some((p) => [trekA.id, trekB.id].includes(p.id) && p.teamInfo), cTeamMark).length && !trekC.seen((m) => m.t === 'state' && m.state?.invite, cTeamMark).length, '丙的 presence/pos 中甲乙无 teamInfo');

    // 7.2 乙赠食 6 份给甲（可堆叠物直接转移）
    const aBeforeFood = trekA.state;
    const bBeforeFood = trekB.state;
    const bFood = bBeforeFood.inventory.find((i) => i.id === 'food');
    if (!bFood) throw abort('乙没有可赠送的食品');
    const aGiftMark = trekA.mark();
    const giftFood = await trekB.action('transfer', { targetId: trekA.id, targetRun: ctx.trekRunA, uid: bFood.uid, qty: 6 });
    check('GIFT-01', '乙赠食 6 份被接受（ok=true，带质量变化 delta）', giftFood.ok === true && !!giftFood.delta, `ok=${giftFood.ok}`);
    equal('GIFT-02', '赠食 delta：乙 10800→9600g，甲 13250→14450g（各 200g/份）', giftFood.delta, {
      fromMassBefore: 10800, fromMassAfter: 9600, toMassBefore: 13250, toMassAfter: 14450, qty: 6, item: '压缩食品',
    }, '质量守恒：双方合计仍为 24050g');
    let aAfterFoodMsg = null;
    try { aAfterFoodMsg = await trekA.waitFor((m) => m.t === 'state' && m.state?.massG === 14450 && qtyOf(m.state.inventory, 'food') === 13, { from: aGiftMark, timeout: 2500, label: '甲收到赠食后 state' }); } catch {}
    check('GIFT-03', '甲收到更新：food 7→13，massG=14450，档位仍 normal', !!aAfterFoodMsg && qtyOf(aAfterFoodMsg.state.inventory, 'food') === 13 && aAfterFoodMsg.state.weightTier === 'normal' && aAfterFoodMsg.state.derived.tier.id === 'normal', aAfterFoodMsg ? `food=${qtyOf(aAfterFoodMsg.state.inventory, 'food')} mass=${aAfterFoodMsg.state.massG} tier=${aAfterFoodMsg.state.weightTier}` : '未收到甲 state');
    check('GIFT-04', '乙赠食后 food 8→2，massG=9600，档位 normal→ultralight，gifts 计数=1', qtyOf(giftFood.state.inventory, 'food') === 2 && giftFood.state.massG === 9600 && giftFood.state.weightTier === 'ultralight' && giftFood.state.derived.tier.id === 'ultralight' && giftFood.state.stats.gifts === 1, `food=${qtyOf(giftFood.state.inventory, 'food')} mass=${giftFood.state.massG} tier=${giftFood.state.weightTier} gifts=${giftFood.state.stats.gifts}`);
    check('GIFT-05', '赠食后双方库存实例总重与 state.massG 一致，食品所有权/堆叠未复制', totalMassOf(trekA.state.inventory) === 14450 && totalMassOf(trekB.state.inventory) === 9600 && qtyOf(trekA.state.inventory, 'food') + qtyOf(trekB.state.inventory, 'food') === 15 && trekA.state.inventory.filter((i) => i.id === 'food').length === 1, `甲实例总重=${totalMassOf(trekA.state.inventory)} 乙=${totalMassOf(trekB.state.inventory)} 双方食品合计=${qtyOf(trekA.state.inventory, 'food') + qtyOf(trekB.state.inventory, 'food')}`);

    // 7.3 乙向甲发起装备（炉具）转交邀请；甲接受前不移动，接受后双方质量/档位变化
    const bStove = trekB.state.inventory.find((i) => i.id === 'stove');
    if (!bStove) throw abort('乙没有可赠送的炉具');
    const aInviteMark = trekA.mark();
    const cGiftMark = trekC.mark();
    const offerStove = await trekB.action('transfer', { targetId: trekA.id, targetRun: ctx.trekRunA, uid: bStove.uid });
    check('GIFT-06', '装备转交先产生邀请：乙回执 ok，炉具尚未扣减', offerStove.ok === true && offerStove.delta === undefined && qtyOf(offerStove.state.inventory, 'stove') === 1 && offerStove.state.massG === 9600, `ok=${offerStove.ok} 乙仍有炉具=${qtyOf(offerStove.state.inventory, 'stove')} mass=${offerStove.state.massG}`);
    let aInviteMsg = null;
    try { aInviteMsg = await trekA.waitFor((m) => m.t === 'state' && m.state?.invite?.type === 'transfer' && m.state.invite.from === trekB.id, { from: aInviteMark, timeout: 2500, label: '甲收到装备转交邀请' }); } catch {}
    const transferInvite = aInviteMsg?.state?.invite;
    check('GIFT-07', '甲收到装备邀请（type=transfer、炉具 uid/名称/有效期）；接受前库存/负重不变', !!transferInvite && transferInvite.itemId === 'stove' && transferInvite.uid === bStove.uid && transferInvite.itemName === '炉具' && transferInvite.untilSim > aInviteMsg.state.simSec && qtyOf(aInviteMsg.state.inventory, 'stove') === 0 && aInviteMsg.state.massG === 14450, transferInvite ? `invite=${transferInvite.id} item=${transferInvite.itemName} until=${transferInvite.untilSim}` : '未收到装备邀请');
    if (!transferInvite) throw abort('缺少装备转交邀请，无法继续');
    check('GIFT-08', '非接收方丙看不到装备邀请内容（无 state/invite 泄漏）', !trekC.seen((m) => m.t === 'state', cGiftMark).length && !trekC.seen((m) => m.t === 'toast' && /炉具|转交/.test(m.msg || ''), cGiftMark).length, '丙未收到甲/乙的私有 state 或转交提示');
    const bAcceptGiftMark = trekB.mark();
    const acceptStove = await trekA.action('accept', { inviteId: transferInvite.id });
    check('GIFT-09', '甲接受装备邀请成功并带质量变化 delta', acceptStove.ok === true && !!acceptStove.delta, `ok=${acceptStove.ok}`);
    equal('GIFT-10', '装备接受 delta：乙 9600→9000g，甲 14450→15050g（炉具 600g）', acceptStove.delta, {
      fromMassBefore: 9600, fromMassAfter: 9000, toMassBefore: 14450, toMassAfter: 15050, item: '炉具',
    }, '质量守恒：合计仍为 24050g');
    check('GIFT-11', '甲接受后：炉具归属甲且唯一，food=13，massG=15050，档位 normal→heavy', qtyOf(acceptStove.state.inventory, 'stove') === 1 && acceptStove.state.inventory.find((i) => i.id === 'stove').ownerId === trekA.id && qtyOf(acceptStove.state.inventory, 'food') === 13 && acceptStove.state.massG === 15050 && acceptStove.state.weightTier === 'heavy' && acceptStove.state.derived.tier.id === 'heavy', `stove.ownerId=${acceptStove.state.inventory.find((i) => i.id === 'stove')?.ownerId} mass=${acceptStove.state.massG} tier=${acceptStove.state.weightTier} speedMul=${acceptStove.state.derived.tier.speedMul}`);
    let bAfterGiftMsg = null;
    try { bAfterGiftMsg = await trekB.waitFor((m) => m.t === 'state' && m.state?.massG === 9000 && qtyOf(m.state.inventory, 'stove') === 0, { from: bAcceptGiftMark, timeout: 2500, label: '乙收到装备转交后 state' }); } catch {}
    check('GIFT-12', '乙同步失去炉具：stove=0，food=2，massG=9000，档位 ultralight，gifts=2', !!bAfterGiftMsg && qtyOf(bAfterGiftMsg.state.inventory, 'stove') === 0 && qtyOf(bAfterGiftMsg.state.inventory, 'food') === 2 && bAfterGiftMsg.state.massG === 9000 && bAfterGiftMsg.state.weightTier === 'ultralight' && bAfterGiftMsg.state.stats.gifts === 2, bAfterGiftMsg ? `mass=${bAfterGiftMsg.state.massG} tier=${bAfterGiftMsg.state.weightTier} gifts=${bAfterGiftMsg.state.stats.gifts}` : '未收到乙 state');
    check('GIFT-13', '赠礼后物品/质量守恒：炉具仅 1 件在甲处，甲+乙实例总重=24050g，丙库存/负重未受影响', qtyOf(trekA.state.inventory, 'stove') === 1 && qtyOf(trekB.state.inventory, 'stove') === 0 && qtyOf(trekC.state.inventory, 'stove') === 0 && totalMassOf(trekA.state.inventory) + totalMassOf(trekB.state.inventory) === 24050 && trekC.state.massG === 6200, `甲=${totalMassOf(trekA.state.inventory)}g 乙=${totalMassOf(trekB.state.inventory)}g 丙=${trekC.state.massG}g`);
    await sleep(300);
    check('GIFT-14', '赠礼后丙仅收到公开 gift 事件，未收到任何 state/result/库存', trekC.seen((m) => m.t === 'state' || m.t === 'result', cGiftMark).length === 0 && trekC.seen((m) => m.t === 'event' && m.kind === 'gift', cGiftMark).length === 1 && !deepFindKeys(trekC.seen((m) => m.t === 'event' && m.kind === 'gift', cGiftMark), FORBIDDEN_KEYS).length, `丙收到装备 gift 事件 ${trekC.seen((m) => m.t === 'event' && m.kind === 'gift', cGiftMark).length} 条，无私有字段`);
  });

  // ============ 8. 同房两名真人（含非队友）并发救援：只成功一次、只扣一份 kit ============
  await runGroup('8. 并发救援：唯一胜者、只扣一份急救包、失败方无损失', async () => {
    const runA = ctx.trekRunA;
    const bDownMark = trekB.mark();
    const cDownMark = trekC.mark();
    const aDownMark = trekA.mark();
    const fall = await trekA.action('fall', {});
    if (!fall.ok || !fall.state.down) throw abort('甲未能倒地');
    const downId = fall.state.down.id;
    ctx.trekDown1 = downId;
    check('RESCUE-01', '甲倒地：stage=down，生成绑定 runId 的 downId 与 downSec=90 倒计时', fall.state.stage === 'down' && fall.state.down.cause === 'fall' && fall.state.down.remainingSec === MODES.trek.downSec && typeof downId === 'string' && downId.startsWith(runA + '/down/'), `downId=${downId} remainingSec=${fall.state.down.remainingSec}`);
    const downedSelf = trekA.seen((m) => m.t === 'downed' && m.down?.id === downId, aDownMark);
    check('RESCUE-02', '倒地者本人收到 downed 求助（含 runId/downId/位置/截止秒数）', downedSelf.length === 1 && downedSelf[0].runId === runA && downedSelf[0].down.remainingSec > 0, `downed 帧=${downedSelf.length}`);
    let bDownEvt = null; let cDownEvt = null;
    try { bDownEvt = await trekB.waitFor((m) => m.t === 'event' && m.kind === 'down' && m.id === trekA.id, { from: bDownMark, timeout: 2500, label: '乙看到甲倒地' }); } catch {}
    try { cDownEvt = await trekC.waitFor((m) => m.t === 'event' && m.kind === 'down' && m.id === trekA.id, { from: cDownMark, timeout: 2500, label: '丙看到甲倒地' }); } catch {}
    check('RESCUE-03', '队友乙与非队友丙都收到甲的倒地求助广播（含坐标/倒计时，无库存）', !!bDownEvt && !!cDownEvt && bDownEvt.down?.id === downId && cDownEvt.down?.id === downId && !deepFindKeys(bDownEvt, FORBIDDEN_KEYS).length && !deepFindKeys(cDownEvt, FORBIDDEN_KEYS).length, `乙/丙均收到 down；down.remainingSec=${bDownEvt?.down?.remainingSec}`);

    const beforeB = trekB.state; const beforeC = trekC.state;
    const kitB0 = qtyOf(beforeB.inventory, 'kit'); const kitC0 = qtyOf(beforeC.inventory, 'kit');
    const bMark = trekB.mark(); const cMark = trekC.mark(); const aRescueMark = trekA.mark();
    const pB = trekB.makeAction('rescue', { targetId: trekA.id, targetRun: runA, downId });
    const pC = trekC.makeAction('rescue', { targetId: trekA.id, targetRun: runA, downId });
    trekB.sendRaw(pB);
    trekC.sendRaw(pC); // 两个真人几乎同时提交救援
    const [resB] = await trekB.waitCount((m) => m.t === 'result' && m.requestId === pB.requestId, 1, { from: bMark, timeout: 4500, label: '乙救援回执' });
    const [resC] = await trekC.waitCount((m) => m.t === 'result' && m.requestId === pC.requestId, 1, { from: cMark, timeout: 4500, label: '丙救援回执' });
    const oks = [resB, resC].filter((r) => r.ok === true);
    const winner = resB.ok ? trekB : resC.ok ? trekC : null;
    const loser = resB.ok ? trekC : resC.ok ? trekB : null;
    const winRes = resB.ok ? resB : resC.ok ? resC : null;
    const loseRes = resB.ok ? resC : resC.ok ? resB : null;
    ctx.trekRescueWinner = winner;
    check('RESCUE-04', '并发救援只有一个成功（另一人 ok=false）', oks.length === 1 && !!winner && !!loser, `乙 ok=${resB.ok}${resB.reason ? '(' + resB.reason + ')' : ''}；丙 ok=${resC.ok}${resC.reason ? '(' + resC.reason + ')' : ''}；胜者=${winner?.label}`);
    check('RESCUE-05', '失败方收到明确原因（本次救援已结束或目标不符）', loseRes.ok === false && loseRes.reason === '本次救援已结束或目标不符', `reason=${loseRes.reason}`);
    const kitB1 = qtyOf(resB.state.inventory, 'kit'); const kitC1 = qtyOf(resC.state.inventory, 'kit');
    const winKit0 = winner === trekB ? kitB0 : kitC0;
    const winKit1 = winner === trekB ? kitB1 : kitC1;
    const loseKit0 = loser === trekB ? kitB0 : kitC0;
    const loseKit1 = loser === trekB ? kitB1 : kitC1;
    check('RESCUE-06', '唯一胜者只扣 1 份急救包；失败方急救包数量不变', winKit1 === winKit0 - 1 && loseKit1 === loseKit0, `胜者 ${winner?.label} kit ${winKit0}→${winKit1}；失败方 ${loser?.label} kit ${loseKit0}→${loseKit1}`);
    check('RESCUE-07', '双方急救包合计只减少 1 份（未重复扣包）', kitB1 + kitC1 === kitB0 + kitC0 - 1, `合计 ${kitB0 + kitC0}→${kitB1 + kitC1}`);
    check('RESCUE-08', '胜者救援统计/救援日志各记一次，失败方统计为 0', winRes.state.stats.rescueOthers === 1 && winRes.state.rescueLog.some((l) => l.kind === 'rescuedOther' && l.targetId === trekA.id && l.downId === downId) && loseRes.state.stats.rescueOthers === 0 && loseRes.state.rescueLog.length === 0, `胜者 rescueOthers=${winRes.state.stats.rescueOthers} log=${winRes.state.rescueLog.map((l) => l.kind).join(',')}；失败方 rescueOthers=${loseRes.state.stats.rescueOthers} log=${loseRes.state.rescueLog.length}`);
    await sleep(350);
    const rescuedPackets = trekA.seen((m) => m.t === 'rescued' && m.downId === downId, aRescueMark);
    check('RESCUE-09', '倒地者甲只收到一次 rescued，且施救者 id 与唯一胜者一致', rescuedPackets.length === 1 && rescuedPackets[0].byId === winner.id && typeof rescuedPackets[0].byName === 'string' && rescuedPackets[0].runId === runA, rescuedPackets.length ? `byId=${rescuedPackets[0].byId} byName=${rescuedPackets[0].byName}（胜者 ${winner.label} id=${winner.id}）` : '未收到 rescued');
    check('RESCUE-10', '甲恢复 active、down=null、stats.lifted=1、rescueLog 仅一条队友施救记录', trekA.state.stage === 'active' && trekA.state.down === null && trekA.state.stats.lifted === 1 && trekA.state.rescueLog.length === 1 && trekA.state.rescueLog[0].kind === 'teammate' && trekA.state.rescueLog[0].byId === winner.id, `stage=${trekA.state.stage} lifted=${trekA.state.stats.lifted} log=${trekA.state.rescueLog.map((l) => l.kind + ':' + l.byId).join(',')}`);
    const rescuedEventsB = trekB.seen((m) => m.t === 'event' && m.kind === 'rescued' && m.targetId === trekA.id, bMark);
    const rescuedEventsC = trekC.seen((m) => m.t === 'event' && m.kind === 'rescued' && m.targetId === trekA.id, cMark);
    check('RESCUE-11', '全房只广播一次 rescued（乙/丙各收到 1 条，byId=胜者，不含私密字段）', rescuedEventsB.length === 1 && rescuedEventsC.length === 1 && rescuedEventsB[0].byId === winner.id && rescuedEventsC[0].byId === winner.id && !deepFindKeys(rescuedEventsB[0], FORBIDDEN_KEYS).length, `乙 ${rescuedEventsB.length} 条、丙 ${rescuedEventsC.length} 条，byId=${rescuedEventsB[0]?.byId}`);

    // 胜者重发同一 requestId：只读缓存，不再扣包
    const winMark = winner.mark();
    const winPkt = winner === trekB ? pB : pC;
    winner.sendRaw(winPkt);
    const [winReplay] = await winner.waitCount((m) => m.t === 'result' && m.requestId === winPkt.requestId, 1, { from: winMark, timeout: 2500, label: '胜者重发救援回执' });
    check('RESCUE-12', '胜者重发同 requestId 返回原缓存回执，不二次扣包/不重复救人', same(winReplay, winRes) && qtyOf(winner.state.inventory, 'kit') === winKit1 && trekA.state.stats.lifted === 1, `缓存一致；胜者当前 kit=${qtyOf(winner.state.inventory, 'kit')}，甲 lifted=${trekA.state.stats.lifted}`);
    // 失败方换新 requestId 再次救援同一倒地编号：仍被拒，不扣包
    const loseRetry = await loser.action('rescue', { targetId: trekA.id, targetRun: runA, downId });
    check('RESCUE-13', '失败方换新 requestId 再次救援已结束的目标仍被拒，急救包不再变化', loseRetry.ok === false && loseRetry.reason === '本次救援已结束或目标不符' && qtyOf(loseRetry.state.inventory, 'kit') === loseKit1, `reason=${loseRetry.reason} kit=${qtyOf(loseRetry.state.inventory, 'kit')}`);
  });

  // ============ 9. 主动下撤二次确认、倒地放弃（遇难）与纪念点、正常断线不生成纪念点 ============
  await runGroup('9. 下撤/放弃终局与纪念点', async () => {
    // 9.1 丙主动下撤：需二次确认，成功后 outcome=withdraw，不生成纪念点
    const bBeforeWithdraw = trekB.mark();
    const wNo = await trekC.action('withdraw', {});
    check('END-01', '主动下撤未确认被拒，丙仍 active、无 outcome', wNo.ok === false && wNo.reason === '主动下撤需要二次确认' && wNo.state.stage === 'active' && wNo.state.outcome === null, `reason=${wNo.reason}`);
    const cWithdrawMark = trekC.mark();
    const wYes = await trekC.action('withdraw', { confirm: true });
    check('END-02', '主动下撤确认后 outcome=withdraw、stage=ended、reason=主动下撤', wYes.ok === true && wYes.state.outcome === 'withdraw' && wYes.state.stage === 'ended' && wYes.state.result?.reason === '主动下撤', `outcome=${wYes.state.outcome} stage=${wYes.state.stage} reason=${wYes.state.result?.reason}`);
    await sleep(300);
    const cFinish = trekC.seen((m) => m.t === 'finish_ok' && m.outcome === 'withdraw', cWithdrawMark);
    const bOutcomeC = trekB.seen((m) => m.t === 'event' && m.kind === 'outcome' && m.id === trekC.id, bBeforeWithdraw);
    check('END-03', '下撤者收到 finish_ok(outcome=withdraw)，同房收到 outcome 广播（无纪念点）', cFinish.length === 1 && bOutcomeC.length === 1 && bOutcomeC[0].outcome === 'withdraw' && !trekB.seen((m) => m.t === 'memorials', bBeforeWithdraw).length, `finish_ok=${cFinish.length}，乙 outcome 广播=${bOutcomeC.length}，memorials 新增=0`);
    check('END-04', '下撤后丙不能继续行动（已结算）', (await trekC.action('eat', {})).ok === false, 'eat 被拒');

    // 9.2 丁倒地后放弃：未确认拒绝；确认后 died；生成 1 个匿名纪念点
    const bBeforeDeath = trekB.mark();
    const fallD = await trekD.action('fall', {});
    if (!fallD.ok || !fallD.state.down) throw abort('丁未能倒地');
    check('END-05', '丁倒地进入 down 状态（remainingSec=90）', fallD.state.stage === 'down' && fallD.state.down.remainingSec === MODES.trek.downSec, `downId=${fallD.state.down.id}`);
    const guNo = await trekD.action('giveUp', {});
    check('END-06', '放弃等待未确认被拒，仍为 down、未生成纪念点', guNo.ok === false && guNo.reason === '结束等待需要再次确认' && guNo.state.stage === 'down' && !trekB.seen((m) => m.t === 'memorials', bBeforeDeath).length, `reason=${guNo.reason}`);
    const dDeathMark = trekD.mark();
    const guYes = await trekD.action('giveUp', { confirm: true });
    check('END-07', '倒地确认放弃后 outcome=died、stage=ended、reason=放弃等待救援', guYes.ok === true && guYes.state.outcome === 'died' && guYes.state.stage === 'ended' && guYes.state.result?.reason === '放弃等待救援', `outcome=${guYes.state.outcome} reason=${guYes.state.result?.reason}`);
    let bMem = null; let bOutcomeD = null;
    try { bMem = await trekB.waitFor((m) => m.t === 'memorials', { from: bBeforeDeath, timeout: 2500, label: '乙收到 memorials 广播' }); } catch {}
    try { bOutcomeD = await trekB.waitFor((m) => m.t === 'event' && m.kind === 'outcome' && m.id === trekD.id, { from: bBeforeDeath, timeout: 2500, label: '乙收到丁 outcome' }); } catch {}
    check('END-08', '遇难者丁收到 finish_ok(died)，同房收到 outcome(died) 广播', trekD.seen((m) => m.t === 'finish_ok' && m.outcome === 'died', dDeathMark).length === 1 && bOutcomeD?.outcome === 'died' && /放弃等待救援/.test(bOutcomeD.reason || ''), `乙 outcome=${bOutcomeD?.outcome} reason=${bOutcomeD?.reason}`);
    const memEntry = bMem?.list?.find((m) => m.runId === ctx.runD);
    ctx.memorial = memEntry;
    check('END-09', '遇难只生成一个绑定局号的纪念点（id=mem-<runId>、匿名、背包可见、原因=重摔）', bMem?.list?.length === 1 && !!memEntry && memEntry.id === 'mem-' + ctx.runD && memEntry.anonymous === true && memEntry.visible === 'backpack' && memEntry.cause === 'fall', memEntry ? `id=${memEntry.id} visible=${memEntry.visible} cause=${memEntry.cause}` : `memorials=${brief(bMem?.list)}`);
    check('END-10', '纪念点广播不含姓名/库存/回执/恢复凭据', !!memEntry && !('name' in memEntry) && !('inventory' in memEntry) && !('resumeToken' in memEntry) && !('receipt' in memEntry) && !deepFindKeys(memEntry, FORBIDDEN_KEYS).length && !JSON.stringify(bMem.list).includes(trekD.token), `keys=${memEntry ? Object.keys(memEntry).join(',') : '无'}`);
    const deadAct = await trekD.action('eat', {});
    check('END-11', '遇难结算后不能继续进食/移动等行动', deadAct.ok === false && deadAct.reason === '本局已结算，可重开或观战' && deadAct.state.stage === 'ended', `reason=${deadAct.reason}`);
    await sleep(300);
    check('END-12', '纪念点广播只出现一次（同一遇难不重复生成）', trekB.seen((m) => m.t === 'memorials', bBeforeDeath).length === 1, `memorials 广播=${trekB.seen((m) => m.t === 'memorials', bBeforeDeath).length}`);
  });

  // ============ 10. 救援与卫星撤离竞争；倒计时超时自动撤离；两条路径都只裁决一次、只扣成功消耗 ============
  await runGroup('10. 救援 vs 卫星撤离竞争、撤离倒计时超时', async () => {
    const targetCart = { food: 4, water: 1, kit: 1 };
    const rescuerCart = { kit: 2, food: 4, water: 1 };
    const satCart = { sat: 1, kit: 1, food: 4, water: 1 };
    const b0 = await buyCart(extE0, targetCart, 'extreme');
    const b1 = await buyCart(extE1, rescuerCart, 'extreme');
    const b2 = await buyCart(extE2, satCart, 'extreme');
    const b3 = await buyCart(extE3, satCart, 'extreme');
    const b4 = await buyCart(extE4, targetCart, 'extreme');
    const runs = { E0: b0.res.runId, E1: b1.res.runId, E2: b2.res.runId, E3: b3.res.runId, E4: b4.res.runId };
    ctx.extRuns = runs;
    check('EVAC-00', '极境 5 名真人全部按 3000 元预算出发（含 sat/kit 实例）', [b0, b1, b2, b3, b4].every((b) => b.res.state.stage === 'active' && b.res.state.massG === b.exp.massG) && b2.res.state.derived.sat === true && b3.res.state.derived.sat === true && qtyOf(b1.res.state.inventory, 'kit') === 2 && qtyOf(b2.res.state.inventory, 'sat') === 1, `E0=${b0.res.state.massG}g E1=${b1.res.state.massG}g E2=${b2.res.state.massG}g(有sat) E3=${b3.res.state.massG}g(有sat) E4=${b4.res.state.massG}g`);

    // 10.1 真正并发：E1 提交救援，同时 E2 提交卫星撤离，目标均为倒地的 E0
    const fall1 = await extE0.action('fall', {});
    if (!fall1.ok || !fall1.state.down) throw abort('E0 未能倒地');
    const down1 = fall1.state.down.id;
    check('RACE-01', '极境目标 E0 倒地（downSec=60）', fall1.state.stage === 'down' && fall1.state.down.remainingSec === MODES.extreme.downSec, `downId=${down1} remaining=${fall1.state.down.remainingSec}`);
    const mE0 = extE0.mark(); const mE1 = extE1.mark(); const mE2 = extE2.mark();
    const mE3 = extE3.mark(); const mE4 = extE4.mark();
    const pRescue = extE1.makeAction('rescue', { targetId: extE0.id, targetRun: runs.E0, downId: down1 });
    const pEvac = extE2.makeAction('callEvac', { targetId: extE0.id, targetRun: runs.E0, confirm: true });
    const raceSentAt = Date.now();
    extE1.sendRaw(pRescue);
    extE2.sendRaw(pEvac); // 不 await，同一轮并发到达
    const [resE1race] = await extE1.waitCount((m) => m.t === 'result' && m.requestId === pRescue.requestId, 1, { from: mE1, timeout: 4500, label: 'E1 并发救援回执' });
    const [resE2race] = await extE2.waitCount((m) => m.t === 'result' && m.requestId === pEvac.requestId, 1, { from: mE2, timeout: 4500, label: 'E2 并发撤离回执' });
    const raceOks = [resE1race, resE2race].filter((r) => r.ok === true).length;
    const raceWinner = resE1race.ok ? 'rescue' : resE2race.ok ? 'evac' : null;
    ctx.raceWinner = raceWinner;
    check('RACE-02', '救援与卫星撤离并发竞争只裁决一条路径（恰好一个 ok=true）', raceOks === 1 && !!raceWinner, `E1 rescue ok=${resE1race.ok}${resE1race.reason ? '(' + resE1race.reason + ')' : ''}；E2 callEvac ok=${resE2race.ok}${resE2race.reason ? '(' + resE2race.reason + ')' : ''}；胜出=${raceWinner}`);
    if (!raceWinner) throw abort('并发竞争双方均失败');
    await sleep(350);
    let evacStartedAt = 0;
    let e0EvacMark = mE0;
    if (raceWinner === 'rescue') {
      check('RACE-03', '救援胜出：E1 只扣 1 份 kit（2→1），E0 恢复 active、lifted=1', qtyOf(resE1race.state.inventory, 'kit') === 1 && resE1race.state.stats.rescueOthers === 1 && extE0.state.stage === 'active' && extE0.state.down === null && extE0.state.stats.lifted === 1, `E1 kit=${qtyOf(resE1race.state.inventory, 'kit')} E0 stage=${extE0.state.stage} lifted=${extE0.state.stats.lifted}`);
      check('RACE-04', '救援胜出：E2 的撤离被拒且卫星通信器未消耗（used 未置位、derived.sat 仍可用、kit 仍 1）', resE2race.ok === false && resE2race.reason === '目标当前不需要救援撤离（可能已被救起）' && extE2.state.derived.sat === true && !extE2.state.inventory.find((i) => i.id === 'sat')?.used && qtyOf(extE2.state.inventory, 'kit') === 1, `E2 reason=${resE2race.reason} derived.sat=${extE2.state.derived.sat} sat.used=${extE2.state.inventory.find((i) => i.id === 'sat')?.used}`);
      check('RACE-05', '救援胜出：未触发 evacStart/撤离状态，E0 无 evac 锁定', !extE0.seen((m) => m.t === 'event' && m.kind === 'evacStart', mE0).length && extE0.state.evac === null, `evacStart 帧=${extE0.seen((m) => m.t === 'event' && m.kind === 'evacStart', mE0).length}`);
      // 再让 E0 倒地一次，改为先受理撤离：验证撤离锁定后救援被拒且不扣包
      const fall2 = await extE0.action('fall', {});
      if (!fall2.ok || !fall2.state.down) throw abort('E0 第二次倒地失败');
      const down2 = fall2.state.down.id;
      const evacNo = await extE2.action('callEvac', { targetId: extE0.id, targetRun: runs.E0 });
      check('RACE-05B', '卫星撤离未二次确认被拒，不消耗通信器、不锁定目标', evacNo.ok === false && evacNo.reason === '救援撤离需要二次确认' && extE2.state.derived.sat === true && extE0.state.evac === null && extE0.state.stage === 'down', `reason=${evacNo.reason} E2 derived.sat=${extE2.state.derived.sat} E0 evac=${extE0.state.evac}`);
      e0EvacMark = extE0.mark();
      const evacFirst = await extE2.action('callEvac', { targetId: extE0.id, targetRun: runs.E0, confirm: true });
      evacStartedAt = Date.now();
      check('RACE-06', '撤离先受理：E2 callEvac ok=true，返回 evac 锁定信息（durationSec=30、byId=E2）', evacFirst.ok === true && evacFirst.evac?.byId === extE2.id && evacFirst.evac?.durationSec === EVAC_SECONDS && evacFirst.evac?.targetId === undefined && evacFirst.evac?.id?.startsWith('evac-'), `evac=${brief(evacFirst.evac)}`);
      await sleep(180);
      const kitE1Before = qtyOf(extE1.state.inventory, 'kit');
      const rescueLate = await extE1.action('rescue', { targetId: extE0.id, targetRun: runs.E0, downId: down2 });
      check('RACE-07', '撤离锁定后 E1 救援被拒（目标已被撤离锁定），不扣急救包、不增加救援统计', rescueLate.ok === false && rescueLate.reason === '目标已被撤离锁定' && qtyOf(rescueLate.state.inventory, 'kit') === kitE1Before && rescueLate.state.stats.rescueOthers === 1, `reason=${rescueLate.reason} kit=${qtyOf(rescueLate.state.inventory, 'kit')}（受理前 ${kitE1Before}） rescueOthers=${rescueLate.state.stats.rescueOthers}`);
      check('RACE-08', '撤离锁定后 E0 仍为 down 且 evac 生效、activity=evacuating；E2 卫星通信器已消耗（used=true, derived.sat=false）', extE0.state.stage === 'down' && extE0.state.down?.id === down2 && extE0.state.evac?.byId === extE2.id && extE0.state.activity === 'evacuating' && extE2.state.inventory.find((i) => i.id === 'sat')?.used === true && extE2.state.derived.sat === false && qtyOf(extE2.state.inventory, 'kit') === 1, `E0 stage=${extE0.state.stage} activity=${extE0.state.activity} evac.byId=${extE0.state.evac?.byId}；E2 sat.used=${extE2.state.inventory.find((i) => i.id === 'sat')?.used} kit=${qtyOf(extE2.state.inventory, 'kit')}`);
    } else {
      check('RACE-03', '撤离胜出：E2 卫星通信器只消耗一次（used=true, derived.sat=false），kit 未扣', resE2race.ok === true && extE2.state.inventory.find((i) => i.id === 'sat')?.used === true && extE2.state.derived.sat === false && qtyOf(extE2.state.inventory, 'kit') === 1, `sat.used=${extE2.state.inventory.find((i) => i.id === 'sat')?.used} kit=${qtyOf(extE2.state.inventory, 'kit')}`);
      check('RACE-04', '撤离胜出：E1 救援被拒（目标已被撤离锁定），急救包仍为 2、rescueOthers=0', resE1race.ok === false && resE1race.reason === '目标已被撤离锁定' && qtyOf(resE1race.state.inventory, 'kit') === 2 && resE1race.state.stats.rescueOthers === 0, `reason=${resE1race.reason} kit=${qtyOf(resE1race.state.inventory, 'kit')}`);
      check('RACE-05', '撤离胜出：E0 仍为 down+evac、activity=evacuating，无 rescued 事件', extE0.state.stage === 'down' && extE0.state.evac?.byId === extE2.id && extE0.state.activity === 'evacuating' && !extE0.seen((m) => m.t === 'rescued' || (m.t === 'event' && m.kind === 'rescued'), mE0).length && extE0.state.stats.lifted === 0, `E0 stage=${extE0.state.stage} evac=${!!extE0.state.evac} lifted=${extE0.state.stats.lifted}`);
      evacStartedAt = raceSentAt;
    }
    // 10.1b 无论并发胜者是谁，都再走一遍“先救援成功、后请求撤离”的确定性顺序（备用目标 E4、备用卫星持有人 E3）
    const fall4 = await extE4.action('fall', {});
    if (!fall4.ok || !fall4.state.down) throw abort('E4 未能倒地');
    const down4 = fall4.state.down.id;
    const e1KitBeforeE4 = qtyOf(extE1.state.inventory, 'kit');
    const e1RescuesBeforeE4 = extE1.state.stats.rescueOthers;
    const rescueFirst = await extE1.action('rescue', { targetId: extE4.id, targetRun: runs.E4, downId: down4 });
    check('RACE-09', '先救援成功：E1 救起 E4，只扣 1 份 kit、救援统计 +1，E4 恢复 active/lifted=1', rescueFirst.ok === true && qtyOf(rescueFirst.state.inventory, 'kit') === e1KitBeforeE4 - 1 && rescueFirst.state.stats.rescueOthers === e1RescuesBeforeE4 + 1 && extE4.state.stage === 'active' && extE4.state.down === null && extE4.state.stats.lifted === 1, `E1 kit ${e1KitBeforeE4}→${qtyOf(rescueFirst.state.inventory, 'kit')} rescueOthers ${e1RescuesBeforeE4}→${rescueFirst.state.stats.rescueOthers}；E4 stage=${extE4.state.stage} lifted=${extE4.state.stats.lifted}`);
    const evacLate = await extE3.action('callEvac', { targetId: extE4.id, targetRun: runs.E4, confirm: true });
    check('RACE-10', '已被救起后请求撤离被拒（目标当前不需要救援撤离），E3 卫星通信器未消耗、kit 未扣', evacLate.ok === false && evacLate.reason === '目标当前不需要救援撤离（可能已被救起）' && extE3.state.derived.sat === true && !extE3.state.inventory.find((i) => i.id === 'sat')?.used && qtyOf(evacLate.state.inventory, 'kit') === 1, `reason=${evacLate.reason} E3 derived.sat=${extE3.state.derived.sat} sat.used=${extE3.state.inventory.find((i) => i.id === 'sat')?.used} kit=${qtyOf(evacLate.state.inventory, 'kit')}`);
    check('RACE-11', 'E4 被救起后未被撤离锁定、保持 active、无针对 E4 的 evacStart', extE4.state.stage === 'active' && extE4.state.evac === null && extE4.state.down === null && extE4.state.activity !== 'evacuating' && !extE4.seen((m) => m.t === 'event' && m.kind === 'evacStart' && m.targetId === extE4.id).length, `stage=${extE4.state.stage} evac=${extE4.state.evac} activity=${extE4.state.activity}`);

    // 10.2 等待卫星撤离倒计时真实超时（EVAC_SECONDS=30s）
    let evacFinish = null;
    try { evacFinish = await extE0.waitFor((m) => m.t === 'finish_ok' && m.outcome === 'evacuated', { from: e0EvacMark, timeout: EVAC_SECONDS * 1000 + 7000, label: 'E0 卫星撤离倒计时完成' }); } catch {}
    const evacElapsed = (Date.now() - evacStartedAt) / 1000;
    check('EVAC-01', `卫星撤离倒计时真实超时（约 ${EVAC_SECONDS}s）后收到 finish_ok(outcome=evacuated)`, !!evacFinish && evacElapsed >= EVAC_SECONDS - 1 && evacElapsed <= EVAC_SECONDS + 6, evacFinish ? `实测 ${evacElapsed.toFixed(2)}s，reason=${evacFinish.reason}` : `未收到 finish_ok（已等 ${evacElapsed.toFixed(2)}s）`);
    await sleep(400);
    check('EVAC-02', '撤离完成后 E0：outcome=evacuated、stage=ended、down/evac 清空、result.reason=卫星救援撤离', extE0.state.outcome === 'evacuated' && extE0.state.stage === 'ended' && extE0.state.down === null && extE0.state.evac === null && extE0.state.result?.reason === '卫星救援撤离', `outcome=${extE0.state.outcome} stage=${extE0.state.stage} reason=${extE0.state.result?.reason}`);
    const e1EvacOutcome = extE1.seen((m) => m.t === 'event' && m.kind === 'outcome' && m.id === extE0.id, mE1);
    check('EVAC-03', '同房收到一次 E0 的 outcome=evacuated 广播；撤离不生成纪念点', e1EvacOutcome.length === 1 && e1EvacOutcome[0].outcome === 'evacuated' && !extE1.seen((m) => m.t === 'memorials', mE1).length, `E1 收到 outcome 广播=${e1EvacOutcome.length}，memorials 新增=0`);
    const endedAct = await extE0.action('drink', {});
    check('EVAC-04', '撤离结算后 E0 不能继续行动', endedAct.ok === false && endedAct.reason === '本局已结算，可重开或观战' && endedAct.state.stage === 'ended', `reason=${endedAct.reason}`);
    // 消耗守恒：E2 的 sat 只用一次且不回滚；E1 每次成功救援各扣一份 kit（并发救援 E0 + 确定性救援 E4）
    const expectE1Kit = raceWinner === 'rescue' ? 0 : 1;
    const expectE1Rescues = raceWinner === 'rescue' ? 2 : 1;
    check('EVAC-05', '终局后消耗守恒：E2 sat 仍为已用、kit 仍 1；E1 每次成功救援各扣 1 份 kit，未多扣', extE2.state.inventory.find((i) => i.id === 'sat')?.used === true && qtyOf(extE2.state.inventory, 'kit') === 1 && qtyOf(extE1.state.inventory, 'kit') === expectE1Kit && extE1.state.stats.rescueOthers === expectE1Rescues, `并发胜者=${raceWinner}；E2 kit=${qtyOf(extE2.state.inventory, 'kit')} sat.used=${extE2.state.inventory.find((i) => i.id === 'sat')?.used}；E1 kit=${qtyOf(extE1.state.inventory, 'kit')}（期望 ${expectE1Kit}） rescueOthers=${extE1.state.stats.rescueOthers}（期望 ${expectE1Rescues}）`);
  });

  // ============ 11. 错误凭据 / 短凭据 / 跨模式凭据的提示与隔离 ============
  await runGroup('11. 错误凭据 / 过短凭据 / 跨模式凭据提示', async () => {
    const shortTok = await new Client('过短错误凭据', url).open();
    const sm = shortTok.mark();
    shortTok.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: 'short-token-123' });
    let sr = null;
    try { sr = await shortTok.waitFor((m) => m.t === 'err' || m.t === 'init', { from: sm, timeout: 1200, label: '过短错误凭据响应' }); } catch {}
    check('ERR-01', '错误（短于 20 字符）token 的 resume 应得到明确错误提示', !!sr && sr.t === 'err' && sr.code === 'resume_expired', sr ? `t=${sr.t} code=${sr.code}` : '1.2s 内无任何 err/init，socket 保持打开且无提示（客户端只能一直等待）', '新连接发送 {t:"resume",protocol:2,mode:"roam",token:"short-token-123"}（15 字符；服务端 room 处理中因 token.length<20 直接 return）');
    await shortTok.closeAndWait(1500);

    const wrongTok = await new Client('不存在凭据', url).open();
    const wm = wrongTok.mark();
    wrongTok.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: 'x'.repeat(32) });
    let wr = null;
    try { wr = await wrongTok.waitFor((m) => m.t === 'err' || m.t === 'init', { from: wm, timeout: 2500, label: '不存在凭据响应' }); } catch {}
    check('ERR-02', '不存在（但长度合法）的 token 收到 err.code=resume_expired 明确提示', !!wr && wr.t === 'err' && wr.code === 'resume_expired' && /恢复凭据无效|过期|重启/.test(wr.msg || ''), wr ? `code=${wr.code} msg=${wr.msg}` : '无响应');
    check('ERR-03', '错误 token 不返回 init、不创建/接管任何玩家，连接保持可重试', !wrongTok.log.some((e) => e.msg.t === 'init') && wrongTok.closed === false, `closed=${wrongTok.closed}`);
    const wrInit = await wrongTok.join({ mode: 'roam', name: '错凭据后入房' });
    check('ERR-04', '错误 token 被拒后同一 socket 可正常新入房（不残留半成品身份）', wrInit.t === 'init' && wrInit.resumed === false && wrInit.mode === 'roam' && wrInit.id !== roamB.id, `新 id=${wrInit.id}`);
    if (wrInit.t === 'init') { roomIds.roam.push(wrInit.id); tokens[wrInit.id] = wrongTok.token; }

    const crossTok = await new Client('跨模式凭据', url).open();
    const cm = crossTok.mark();
    crossTok.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'trek', token: roamB.token });
    let cr = null;
    try { cr = await crossTok.waitFor((m) => m.t === 'err' || m.t === 'init', { from: cm, timeout: 2500, label: '跨模式凭据响应' }); } catch {}
    check('ERR-05', 'roam 的合法凭据用于 trek 恢复被拒（err.code=resume_expired），不返回 init', !!cr && cr.t === 'err' && cr.code === 'resume_expired', cr ? `t=${cr.t} code=${cr.code}` : '无响应');
    const bPong = await roamB.ping();
    check('ERR-06', '跨模式错误恢复不影响凭据原主人：乙仍在线、可 ping/pong、未被 superseded', bPong.t === 'pong' && roamB.closed === false && !roamB.seen((m) => m.t === 'err' && m.code === 'superseded').length, '乙连接正常');
    const crJoin = await crossTok.join({ mode: 'trek', name: '跨模式凭据后入房' });
    check('ERR-07', '跨模式恢复被拒后同一 socket 正常加入所请求的 trek 房间', crJoin.t === 'init' && crJoin.mode === 'trek', `id=${crJoin.id} mode=${crJoin.mode}`);
    if (crJoin.t === 'init') { roomIds.trek.push(crJoin.id); tokens[crJoin.id] = crossTok.token; }
  });

  // ============ 12. 最终全量隐私扫描（摘要白名单、私密字段、本人作用域、凭据泄漏） ============
  await runGroup('12. 全量隐私/凭据扫描（含服务端日志）', async () => {
    const scanned = allClients.filter((c) => c.id && c.log.length);
    const shapeBad = scanned.flatMap(briefShapeProblems);
    check('SCAN-01', '全量连接收到的 init/presence/join/pos 摘要均无白名单外字段', shapeBad.length === 0, shapeBad.length ? shapeBad.slice(0, 8).join('; ') : `${scanned.length} 个客户端 × 累计 ${scanned.reduce((n, c) => n + c.log.length, 0)} 条消息`);
    const privacyBad = scanned.flatMap(privacyProblems);
    check('SCAN-02', '全量非本人快照消息均不含 inventory/receipt/cart/derived/needs/journal/decisions/rescueLog/resumeToken', privacyBad.length === 0, privacyBad.length ? privacyBad.slice(0, 8).join('; ') : '扫描通过');
    const ownBad = scanned.flatMap(ownScopedProblems);
    check('SCAN-03', '全量 state/result/init/rescued/finish_ok 快照只属于本人 runId（含旧局缓存）', ownBad.length === 0, ownBad.length ? ownBad.slice(0, 8).join('; ') : '无他人 runId 快照');
    const tokenLeaks = [];
    for (const c of [...allClients, ...allRaw]) {
      if (!c.log?.length) continue;
      const blob = JSON.stringify(c.log);
      for (const [pid, tok] of Object.entries(tokens)) {
        if (Number(pid) !== c.id && blob.includes(tok)) tokenLeaks.push(`${c.label} 的日志出现玩家#${pid}的 resumeToken`);
      }
    }
    check('SCAN-04', '任何连接（含原始旧连接）的完整收包日志中都不出现他人的 resumeToken', tokenLeaks.length === 0, tokenLeaks.length ? tokenLeaks.slice(0, 6).join('; ') : `扫描 ${scanned.length} 个 WS 客户端 + ${allRaw.length} 个原始客户端，共 ${Object.keys(tokens).length} 个凭据`);
    const srvOut = serverState.stdout;
    const srvLeaks = Object.entries(tokens).filter(([, tok]) => srvOut.includes(tok)).map(([pid]) => '#' + pid);
    check('SCAN-05', '服务端 stdout 日志不包含任何 resumeToken', srvLeaks.length === 0, srvLeaks.length ? `泄漏玩家 ${srvLeaks.join(',')}` : `扫描 ${srvOut.length} 字节 stdout`);
    const errors = scanned.flatMap((c) => c.errors.filter((e) => e.startsWith('坏 JSON')).map((e) => `${c.label}: ${e}`));
    check('SCAN-06', '测试期间客户端未收到坏 JSON/协议解析错误', errors.length === 0, errors.length ? errors.slice(0, 6).join('; ') : '无解析错误（被 superseded 强制关闭的旧连接产生的 ws error 不计）');
  });

  // ============ 13. 服务重启后旧有效凭据应明确提示过期/重启，并允许开新局 ============
  await runGroup('13. 服务重启后旧凭据过期提示', async () => {
    const oldToken = roamB.token;
    const oldId = roamB.id;
    await stopServer(serverState);
    await sleep(350);
    serverState = await startServer(actualPort);
    const newPort = serverState.port;
    const url2 = `ws://127.0.0.1:${newPort}`;
    const re = await new Client('重启后旧凭据', url2).open();
    const rm = re.mark();
    re.sendRaw({ t: 'resume', protocol: PROTOCOL, rulesVersion: RULES_VERSION, map: MAP_VERSION, mode: 'roam', token: oldToken });
    let rr = null;
    try { rr = await re.waitFor((m) => m.t === 'err' || m.t === 'init', { from: rm, timeout: 3000, label: '重启后旧凭据响应' }); } catch {}
    check('RESTART-01', '服务重启后旧有效凭据恢复收到 err.code=resume_expired 明确提示', !!rr && rr.t === 'err' && rr.code === 'resume_expired' && /重启|过期|无效/.test(rr.msg || ''), rr ? `code=${rr.code} msg=${rr.msg}` : '无响应');
    check('RESTART-02', '旧凭据不会恢复出旧玩家/旧局（无 init）', !re.log.some((e) => e.msg.t === 'init'), `收到类型=${re.log.map((e) => e.msg.t).join(',')}`);
    const reJoin = await re.join({ mode: 'roam', name: '重启后新局' });
    check('RESTART-03', '重启后同一 socket 可开始全新局（init.resumed=false、shopping、空库存、新 id）', reJoin.t === 'init' && reJoin.resumed === false && reJoin.state.stage === 'shopping' && reJoin.state.runId === null && reJoin.state.inventory.length === 0 && reJoin.id !== oldId, reJoin.t === 'init' ? `新 id=${reJoin.id}（旧 id=${oldId}）` : `t=${reJoin.t}`);
    if (reJoin.t === 'init') { roomIds.roam.push(reJoin.id); tokens[reJoin.id] = re.token; }
    const observer = await new Client('重启后查看纪念点', url2).open();
    const restored = await observer.join({ mode: 'trek', name: '故地重游' });
    const point = restored.memorials?.find(m => m.runId === ctx.runD);
    check('RESTART-MEM', '重启后新玩家可见原遇难坐标、朝向和时间', !!point && !!ctx.memorial &&
      Number.isFinite(point.createdAt) && point.ry === ctx.memorial.ry && point.x === ctx.memorial.x &&
      point.z === ctx.memorial.z && point.createdAt === ctx.memorial.createdAt && !point.name);
    observer.close();
    const {res:purchase}=await buyCart(re,{water:2},'roam');
    const camp=byId.camp2900;
    const source=purchase.state.waterSources.find(w=>!w.dry && w.kind==='spring');
    const runId=purchase.state.runId;
    let pos=purchase.state;
    async function walkTo(target) {
      const intervalMs=90;
      const step=MODES.roam.pace*intervalMs/1000;
      const count=Math.ceil(Math.hypot(target.x-pos.x,target.z-pos.z)/step);
      for(let i=1;i<=count;i++){
        await sleep(intervalMs);
        const x=pos.x+(target.x-pos.x)*i/count,z=pos.z+(target.z-pos.z)*i/count;
        re.sendRaw({t:'pos',runId,x,z,y:heightAt(x,z),mv:1});
      }
      pos=target;
    }
    await walkTo(camp);
    const claim = await re.action('claimSupply', {campIndex:camp.index});
    check('FOOD-WS','到达 2900 营地后旧领粮请求被拒绝',
      !claim.ok && !claim.state.campSupplies?.length && claim.state.derived.food===0);
    await re.action('drink');
    const args = {sourceId:source.id};
    await walkTo({x:source.x+38,z:source.z});
    const far = await re.action('fillWater',args);
    assert.equal(far.ok,false);
    assert.ok(Math.abs(far.state.x-(source.x+38))<.02);
    await walkTo(source);
    const near = await re.action('fillWater',args);
    assert.equal(near.ok,true,near.reason);
    const retry = await re.action('fillWater',args,{requestId:near.requestId});
    assert.equal(retry.state.massG,near.state.massG);
    const reconnect=await new Client('补给后重连',url2).open();
    reconnect.sendRaw({t:'resume',protocol:PROTOCOL,rulesVersion:RULES_VERSION,map:MAP_VERSION,mode:'roam',token:re.token});
    const resumed=await reconnect.waitFor(m=>m.t==='init');
    check('SUPPLY-WS','真实连接拒绝远取，近身取水后重试及断线续局保留个人余量',
      resumed.resumed && resumed.state.derived.food===0 && resumed.state.waterUsed[source.id]===1);
    const newOut = serverState.stdout;
    const leakNew = Object.entries(tokens).filter(([pid, tok]) => Number(pid) !== reJoin.id && newOut.includes(tok)).map(([pid]) => '#' + pid);
    check('RESTART-04', '重启后的新服务日志同样不含任何旧/新凭据', leakNew.length === 0, leakNew.length ? `泄漏玩家 ${leakNew.join(',')}` : `扫描 ${newOut.length} 字节 stdout`);
  });
} catch (e) {
  fail('FATAL', '测试主流程异常中止', e);
  if (serverState?.stderr) console.log('[srv:stderr]\n' + serverState.stderr);
} finally {
  // 清理：先关闭所有客户端与原始 socket，再终止临时服务器子进程。
  for (const c of allClients) { try { c.close(); } catch {} }
  for (const r of allRaw) { try { r.destroy(); } catch {} }
  await sleep(150);
  try { await stopServer(serverState); } catch {}
  fs.rmSync(memorialDir, { recursive: true, force: true });
  await sleep(150);
}

// ---------------- 汇总 ----------------
const passed = results.filter((r) => r.status === 'pass').length;
const failed = results.filter((r) => r.status === 'fail');
const skipped = results.filter((r) => r.status === 'skip').length;
console.log('\n════════════════ 汇总 ════════════════');
console.log(`结束: ${new Date().toISOString()}  用时 ${elapsed()}`);
console.log(`通过 ${passed}，失败 ${failed.length}，跳过 ${skipped}`);
if (observations.length) {
  console.log('\n协议观察（不单独计为失败，供集成核对）：');
  for (const o of observations) console.log(`  ℹ ${o}`);
}
if (failed.length) {
  console.log('\n失败项（实际缺陷/待复核）：');
  for (const f of failed) console.log(`  ✗ [${f.id}] ${f.desc}\n      ${f.detail}${f.repro ? `\n      复现: ${f.repro}` : ''}`);
}
const hashesAfter = Object.fromEntries(HASH_FILES.map((f) => [f, fileHash(f)]));
const changed = HASH_FILES.filter((f) => hashesAfter[f] !== hashesBefore[f]);
console.log('\n源码指纹（结束时）：');
for (const f of HASH_FILES) console.log(`  sha256 ${hashesAfter[f].slice(0, 24)}…  ${f}${hashesAfter[f] !== hashesBefore[f] ? '  ← 运行期间发生变化' : ''}`);
if (changed.length) console.log(`注意：运行期间以下文件发生变化，结论仅对应本次进程加载的版本：${changed.join(', ')}`);
process.exitCode = failed.length ? 1 : 0;
