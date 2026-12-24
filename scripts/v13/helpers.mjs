// v1.3 纯规则测试公共辅助：仅测试代码使用，不修改生产模块，不依赖浏览器或第三方包。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SHARED_DIR = path.join(ROOT, 'public/shared');

export function loc(relPath, needle, fromLine = 1) {
  try {
    const abs = relPath.startsWith('/') ? relPath : path.join(ROOT, relPath);
    const lines = fs.readFileSync(abs, 'utf8').split('\n');
    for (let i = Math.max(0, fromLine - 1); i < lines.length; i++) {
      if (lines[i].includes(needle)) return `${path.relative(ROOT, abs)}:${i + 1}`;
    }
    return `${path.relative(ROOT, abs)}(未找到片段:${needle})`;
  } catch (e) {
    return `${relPath}(读取失败:${e.message})`;
  }
}

export function fmt(v, max = 420) {
  let s;
  try { s = JSON.stringify(v, (k, val) => (typeof val === 'number' && !Number.isFinite(val) ? String(val) : val)); }
  catch { s = String(v); }
  if (s === undefined) s = String(v);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export function assert(cond, message) {
  if (!cond) throw new Error(message || '断言不成立');
}

export function eq(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message || '数值不相等'}（期望 ${fmt(expected)}，实得 ${fmt(actual)}）`);
}

export function near(actual, expected, tol, message) {
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new Error(`${message || '数值超出容差'}（期望 ${expected}±${tol}，实得 ${actual}，差 ${actual - expected}）`);
  }
}

export function deepEq(a, b, message) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${message || '对象不相等'}\n    期望: ${fmt(b, 600)}\n    实得: ${fmt(a, 600)}`);
}

export class Harness {
  constructor(meta = {}) {
    this.meta = meta;
    this.pass = 0;
    this.fail = 0;
    this.failures = [];
    this.groups = [];
    this.lines = [];
    this.currentGroup = null;
    this.started = Date.now();
  }
  log(line = '') {
    this.lines.push(line);
    process.stdout.write(line + '\n');
  }
  group(id, title) {
    this.currentGroup = { id, title, pass: 0, fail: 0 };
    this.groups.push(this.currentGroup);
    this.log('');
    this.log(`━━ ${id} ${title} ━━`);
  }
  check(id, title, fn) {
    try {
      const note = fn();
      this.pass++;
      if (this.currentGroup) this.currentGroup.pass++;
      this.log(`  ✓ [${id}] ${title}${note ? ' — ' + note : ''}`);
    } catch (e) {
      this.fail++;
      if (this.currentGroup) this.currentGroup.fail++;
      const reason = (e && e.message) ? e.message : String(e);
      const item = { id, group: this.currentGroup?.id || '', title, reason };
      this.failures.push(item);
      this.log(`  ✗ [${id}] ${title}\n      失败原因: ${reason}`);
      if (e && e.stack && !String(e.message).startsWith('存档')) {
        const frame = String(e.stack).split('\n').find((l) => l.includes('test-rules.mjs'));
        if (frame) this.log(`      测试位置: ${frame.trim()}`);
      }
    }
  }
  summary() {
    this.log('');
    this.log('════════════════════════════════════════════════════════════');
    this.log('各分组结果：');
    for (const g of this.groups) {
      this.log(`  ${g.id.padEnd(6)} 通过 ${String(g.pass).padStart(3)}  失败 ${String(g.fail).padStart(3)}  ${g.title}`);
    }
    this.log(`总计：通过 ${this.pass}，失败 ${this.fail}，断言合计 ${this.pass + this.fail}（用时 ${((Date.now() - this.started) / 1000).toFixed(2)}s）`);
    if (this.failures.length) {
      this.log('');
      this.log('失败项汇总（编号 | 标题 | 原因）：');
      for (const f of this.failures) this.log(`  [${f.id}] ${f.title}\n    -> ${f.reason}`);
    }
    this.log(this.fail ? 'RESULT: FAIL（存在未通过规则断言）' : 'RESULT: PASS（全部通过）');
    return this.fail;
  }
}

export function memoryStorage({ throwOnSet = false, throwOnGet = false } = {}) {
  const map = new Map();
  return {
    _map: map,
    getItem(k) { if (throwOnGet) throw new Error('storage get denied'); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { if (throwOnSet) throw new Error('storage quota/denied'); map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

export function makeRoom(RoomCtor, mode = 'trek', { seed = 263, offline = true, now = 0, clearHazards = true } = {}) {
  const out = [];
  const room = new RoomCtor(mode, (id, m) => { out.push({ id, m }); return m; }, now, seed, { offline });
  if (clearHazards) room.hazardPlan = [];
  return { room, out };
}

export function lastResult(out, requestId) {
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i].m;
    if (m.t === 'result' && (requestId === undefined || m.requestId === requestId)) return m;
  }
  return null;
}

export function nextReq(p) {
  if (!Number.isInteger(p._nextReq)) p._nextReq = (p.maxRequest || 0) + 1;
  const id = Math.max(p._nextReq, (p.maxRequest || 0) + 1);
  p._nextReq = id + 1;
  return id;
}

export function act(room, p, msg = {}, now = 0) {
  const requestId = msg.requestId ?? nextReq(p);
  if (requestId >= p._nextReq) p._nextReq = requestId + 1;
  return room.action(p, { runId: p.runId ?? null, ...msg, requestId }, now);
}

export function buyPreset(room, p, presetOrCart, extra = {}) {
  const cart = typeof presetOrCart === 'string' ? presetOrCart : presetOrCart;
  let payload;
  if (typeof presetOrCart === 'string') {
    // 允许传预设 id 或 cart 对象；调用方也可直接传对象
    payload = { cart: presetOrCart };
  }
  return act(room, p, { action: 'submitPurchase', ...extra, ...(typeof presetOrCart === 'string' ? { cart: presetOrCart, presetId: extra.presetId || presetOrCart } : { cart: presetOrCart }) });
}

export function place(p, x, z, heightAtFn) {
  p.x = x; p.z = z;
  p.y = heightAtFn ? heightAtFn(x, z) : p.y;
  p.lastMoveSim = -1000;
  p.moveBudget = undefined;
  p.lastPosProcessedWall = undefined;
  return p;
}

export function advance(room, seconds, step = 0.25) {
  const n = Math.max(0, Math.round(seconds / step));
  for (let i = 0; i < n; i++) room.advanceSim(step);
}

export function setWeatherPhase(room, phase, at = { x: 0, z: 0 }) {
  const f = room.front;
  const [west, east] = f.range || [-2400, 2400];
  const u = Math.min(1, Math.max(0, ((at.x ?? 0) - west) / (east - west)));
  const lag = (f.delaySec || 0) * (f.direction === 1 ? u : 1 - u);
  const wantLocal = phase === 'sunny' ? 1 : phase === 'warning' ? f.clearSec + Math.min(5, f.warningSec - 1) : f.clearSec + f.warningSec + Math.min(30, Math.floor(f.stormSec / 2));
  room.front = { ...f, phaseOffset: wantLocal - (room.simSec - lag) };
  const got = room.weatherAt(at).phase;
  if (got !== phase) throw new Error(`天气相位注入失败：期望 ${phase}，实得 ${got}`);
  return room.front;
}

export function invFood(inv) { return inv.filter((i) => i.id === 'food').reduce((s, i) => s + (i.qty || 0), 0); }
export function invKits(inv) { return inv.filter((i) => i.id === 'kit').reduce((s, i) => s + (i.qty || 0), 0); }
export function invFuel(inv) { return inv.filter((i) => i.id === 'fuel').reduce((s, i) => s + (i.fuel || 0), 0); }
export function invWaterServings(inv) { return inv.filter((i) => i.id === 'water').reduce((s, i) => s + (i.servings || 0), 0); }
export function uidsOf(inv) { return inv.map((i) => i.uid).sort(); }

export function assertUniqueUids(lists) {
  const seen = new Set();
  for (const list of lists) {
    for (const it of list) {
      if (seen.has(it.uid)) throw new Error(`发现重复物品实例 uid：${it.uid}`);
      seen.add(it.uid);
    }
  }
}

// 将背包总质量精确调整到 targetG（50g 粒度，用 food 200g 与 repair 250g 调配），用于负重边界测试。
export function setInventoryMass(inventoryMod, inv, targetG, ownerId, nextUidFn) {
  if (targetG % 50 !== 0) throw new Error('targetG 需为 50 的倍数');
  const others = inv.filter((i) => i.id !== 'food' && i.id !== 'repair');
  inv.length = 0;
  inv.push(...others);
  let rem = targetG - inventoryMod.totalMass(inv);
  if (rem < 0) throw new Error(`剩余装备已重 ${targetG - rem - (targetG - rem)}，目标 ${targetG} 太小`);
  let n200 = 0, n250 = 0;
  // rem = 200*a + 250*b
  for (let b = 0; b * 250 <= rem; b++) {
    if ((rem - b * 250) % 200 === 0) { n250 = b; n200 = (rem - b * 250) / 200; break; }
  }
  if (200 * n200 + 250 * n250 !== rem) throw new Error(`无法凑出 ${targetG}g（余 ${rem}g）`);
  if (n200 > 0) inv.push({ uid: nextUidFn('food'), id: 'food', ownerId, qty: n200, durability: null, deployed: false });
  if (n250 > 0) inv.push({ uid: nextUidFn('repair'), id: 'repair', ownerId, qty: n250, durability: null, deployed: false });
  const got = inventoryMod.totalMass(inv);
  if (got !== targetG) throw new Error(`质量构造失败：期望 ${targetG}，实得 ${got}`);
}
