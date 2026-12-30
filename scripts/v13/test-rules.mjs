#!/usr/bin/env node
// 鳌太线 v1.3 纯规则测试脚本（独立运行，不修改生产文件，失败时非零退出）。
// 运行：/tmp/aotai-v13-node scripts/v13/test-rules.mjs > docs/tests/v14/regression/rules-initial.txt 2>&1
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  ROOT, SHARED_DIR, loc, fmt, assert as okAssert, eq, near, deepEq, Harness,
  memoryStorage, makeRoom, lastResult, nextReq, act, place, advance, setWeatherPhase,
  invFood, invKits, invFuel, invWaterServings, uidsOf, assertUniqueUids, setInventoryMass,
} from './helpers.mjs';

// 必须实际初始化秦岭高度场（/shared/pass-v14.bin 对应真实文件）。
import { initHeightField, heightAt, LAKE_CENTER } from '../../public/shared/height.js';
const heightBinPath = path.join(SHARED_DIR, 'pass-v14.bin');
const heightBuf = fs.readFileSync(heightBinPath);
const heightArrayBuffer = heightBuf.buffer.slice(heightBuf.byteOffset, heightBuf.byteOffset + heightBuf.byteLength);
await initHeightField(heightArrayBuffer);

const M = await import('../../public/shared/mountain.js');
const P = await import('../../public/shared/progress.js');
const C = await import('../../public/shared/catalog.js');
const I = await import('../../public/shared/inventory.js');
const N = await import('../../public/shared/needs.js');
const Camp = await import('../../public/shared/camp.js');
const W = await import('../../public/shared/weather.js');
const H = await import('../../public/shared/hazards.js');
const S = await import('../../public/shared/sites.js');
const Move = await import('../../public/shared/movement.js');
const Saves = await import('../../public/shared/saves.js');
const RoomMod = await import('../../public/shared/room.js');
const { Room, snapshot, brief } = RoomMod;

const LOADOUTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v13-loadouts.json'), 'utf8'));
const PRESET_MAP = Object.fromEntries(C.PRESETS.map((p) => [p.id, p]));

let wallClock = 200000;
function nextWall(dtMs = 50) { wallClock += dtMs; return wallClock; }

function addPlayer(room, id, name = id, presetOrCart = null) {
  const p = room.join({ id, name }, wallClock);
  if (presetOrCart) {
    const isPreset = typeof presetOrCart === 'string';
    const cart = isPreset ? PRESET_MAP[presetOrCart].cart : presetOrCart;
    const r = act(room, p, { action: 'submitPurchase', cart, ...(isPreset ? { presetId: presetOrCart } : {}) });
    if (!r.ok) throw new Error(`预设/清单 ${isPreset ? presetOrCart : JSON.stringify(presetOrCart)} 采购失败：${r.reason}`);
  }
  return p;
}

function buy(room, p, cartOrPreset, extra = {}) {
  const cart = typeof cartOrPreset === 'string' ? (PRESET_MAP[cartOrPreset] || { cart: cartOrPreset }).cart : cartOrPreset;
  const presetId = typeof cartOrPreset === 'string' ? cartOrPreset : undefined;
  return act(room, p, { action: 'submitPurchase', cart, ...(presetId ? { presetId } : {}), ...extra });
}

function posMove(room, p, nx, nz, extra = {}, stepMs = 50) {
  const now = nextWall(stepMs);
  return room.pos(p, { runId: p.runId, x: nx, z: nz, y: heightAt(nx, nz), ry: p.ry || 0, ...extra }, now);
}

function walkRoute(room, p, sFrom, sTo, { perStep = 0.7, stepMs = 100, steady = false, onStep = null } = {}) {
  let s = sFrom;
  let dir = sTo >= sFrom ? 1 : -1;
  let guard = 0;
  while ((dir > 0 ? s < sTo : s > sTo) && guard++ < 60000 && p.stage === 'active' && !p.down) {
    s = dir > 0 ? Math.min(sTo, s + perStep) : Math.max(sTo, s - perStep);
    const q = M.routePointByDist(s);
    const ok = posMove(room, p, q.x, q.z, { steady }, stepMs);
    if (!ok) {
      // 尝试下一帧再推进（令牌桶限速保护）
      s = dir > 0 ? Math.max(s - perStep, s - perStep) : Math.min(s + perStep, s + perStep);
      const q2 = M.routePointByDist(s);
      if (!posMove(room, p, q2.x, q2.z, { steady }, stepMs + 100)) break;
    }
    room.advanceSim(stepMs / 1000);
    if (onStep) onStep(s);
  }
  return s;
}

function teamUp(room, a, b) {
  let r = act(room, a, { action: 'team', targetId: b.id, targetRun: b.runId });
  if (!r.ok) throw new Error('组队邀请失败：' + r.reason);
  const invId = b.invite && b.invite.id;
  r = act(room, b, { action: 'accept', inviteId: invId });
  if (!r.ok) throw new Error('组队接受失败：' + r.reason);
  return r;
}

function buildInside(room, p, at, { confirm = true } = {}) {
  place(p, at.x, at.z, heightAt);
  p.moveBudget = undefined; p.lastPosProcessedWall = undefined;
  let r = act(room, p, { action: 'buildTent', x: at.x, z: at.z, confirm });
  if (!r.ok) throw new Error(`buildTent 失败：${r.reason}（status=${r.preview?.status}）`);
  advance(room, 6);
  if (!p.tentId || !room.inTent(p)) throw new Error('搭建 6 秒后未进入帐篷');
  return room.tents.get(p.tentId);
}

const h = new Harness();
h.log('════════════════════════════════════════════════════════════');
h.log('  鳌太线 v1.3 纯规则独立测试（A01–A06 / B01–B09 / D05–D06 / E01–E02 / M5 / M6 / 地图距离 / 负重 / 存档 / 交易 / 救援结局）');
h.log(`  时间：${new Date().toISOString()}  Node：${process.version}`);
h.log(`  命令：${process.execPath} scripts/v13/test-rules.mjs`);
h.log(`  高度场：已读取 public/shared/pass-v14.bin（${heightBuf.length} bytes）并执行 initHeightField 完成`);
h.log(`  路线长度：${M.ROUTE_KM.toFixed(3)} km（${M.ROUTE_LENGTH.toFixed(2)} 场景单位，ALT_SCALE=${M.ALT_SCALE}）`);
h.log(`  代码摘要 MD5（测试时刻）: ${['room.js', 'catalog.js', 'needs.js', 'inventory.js', 'camp.js', 'sites.js', 'saves.js', 'hazards.js', 'movement.js'].map((f) => {
  const hex = C; // keep imports referenced
  return f;
}).join(', ')}`);
for (const f of ['room.js', 'catalog.js', 'needs.js', 'inventory.js', 'camp.js', 'sites.js', 'saves.js', 'hazards.js', 'movement.js']) {
  const txt = fs.readFileSync(path.join(SHARED_DIR, f), 'utf8');
  let sum = 0; for (let i = 0; i < txt.length; i++) sum = (Math.imul(sum, 31) + txt.charCodeAt(i)) | 0;
  h.log(`    ${f.padEnd(14)} lines=${String(txt.split('\n').length).padStart(4)} hash=${(sum >>> 0).toString(16)}`);
}

// ============================================================================
// A. 采购、物品、负重与原子交易
// ============================================================================
h.group('A', '采购、物品、负重与原子交易（A01–A06）');

h.check('A01-01', '独立按 v13-loadouts.json 价格重算六套样例，与生产目录及期望一致', () => {
  for (const preset of LOADOUTS.presets) {
    let sumYuan = 0, massG = LOADOUTS.baseMassG;
    for (const [id, qty] of Object.entries(preset.cart)) {
      const item = LOADOUTS.items.find((it) => it.id === id);
      okAssert(item, `样例商品 ${id} 应在 v13-loadouts.json 中定义`);
      const prod = C.ITEMS[id];
      okAssert(prod, `生产目录应包含商品 ${id}`);
      eq(prod.priceYuan, item.priceYuan, `${id} 生产单价与样例价格一致`);
      eq(prod.massG, item.massG, `${id} 生产单重与样例质量一致`);
      sumYuan += item.priceYuan * qty;
      massG += item.massG * qty;
    }
    eq(sumYuan, preset.expected.totalYuan, `${preset.id} 独立重算总价`);
    eq(LOADOUTS.budgetYuan[preset.mode] - sumYuan, preset.expected.balanceYuan, `${preset.id} 独立重算余款`);
    eq(massG, preset.expected.massG, `${preset.id} 独立重算总重`);
    const v = C.validateCart(preset.cart, preset.mode);
    okAssert(v.ok, `${preset.id} 生产校验通过：${v.reason || ''}`);
    eq(v.totalYuan, preset.expected.totalYuan, 'validateCart totalYuan');
    eq(v.balanceYuan, preset.expected.balanceYuan, 'validateCart balanceYuan');
    eq(v.massG, preset.expected.massG, 'validateCart massG');
  }
  return '6 套样例价格/余款/质量与独立重算完全一致';
});

h.check('A01-02', '六套采购实际提交房间后回执、快照、余款、物重与界面输入一致；极境入门可购', () => {
  for (const preset of LOADOUTS.presets) {
    const { room } = makeRoom(Room, preset.mode, { seed: 17 });
    const p = room.join({ id: 'buyer-' + preset.id, name: '买家' }, 0);
    const r = buy(room, p, preset.id);
    okAssert(r.ok, `${preset.id} 采购失败：${r.reason}`);
    eq(r.state.receipt.totalYuan, preset.expected.totalYuan, `${preset.id} 回执价格`);
    eq(r.state.receipt.balanceYuan, preset.expected.balanceYuan, `${preset.id} 回执余款`);
    eq(r.state.massG, preset.expected.massG, `${preset.id} 回执物重`);
    eq(r.state.receipt.massG, preset.expected.massG, `${preset.id} receipt 物重`);
    eq(p.massG, preset.expected.massG, `${preset.id} 角色 massG`);
    eq(C.ITEMS[preset.id === 'extreme' ? 'food' : 'food'].priceYuan, 39, '目录 food 单价为唯一来源');
  }
  return '含极境入门（2827 元，余 173）等 6 套全部可购';
});

h.check('A01-03', '沉浸重装加 3 份口粮后余 6 元，再加一单位水（15 元）超额 9 元被拒且物资不变', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'heavy1', name: '重装' }, 0);
  const stocked = { ...PRESET_MAP.heavy.cart, food: PRESET_MAP.heavy.cart.food + 3 };
  const r = buy(room, p, stocked);
  okAssert(r.ok, '重装采购应成功');
  eq(r.receipt.totalYuan, 4994);
  eq(r.receipt.balanceYuan, 6);
  // 另一名玩家在同一清单上加水，验证超额 9 元整单拒绝且库存为空
  const { room: room2 } = makeRoom(Room, 'trek');
  const q = room2.join({ id: 'heavy2', name: '重装2' }, 0);
  const cart = { ...stocked, water: stocked.water + 1 };
  const r2 = buy(room2, q, cart);
  okAssert(!r2.ok, '重装修改加水后超出 9 元必须拒绝');
  okAssert(String(r2.reason).includes('9'), `拒绝原因应指明超额 9 元，实得：${r2.reason}`);
  eq(q.inventory.length, 0, '整单拒绝后库存保持为空');
  eq(q.stage, 'shopping', '整单拒绝后仍处于采购阶段');
  eq(p.receipt.balanceYuan, 6, '原已出发玩家不受影响');
});

h.check('A02-01', '刚好花完预算（5000/3000/10000 元）可购且余款为 0', () => {
  const cases = [
    ['trek', { fuel: 4, food: 15, kit: 21 }, 5000],
    ['extreme', { fuel: 30, food: 30, water: 4 }, 3000],
    ['roam', { fuel: 23, kit: 30, repair: 27 }, 10000],
  ];
  for (const [mode, cart, budget] of cases) {
    const v = C.validateCart(cart, mode);
    okAssert(v.ok, `${mode} 恰好 ${budget} 元应可购：${v.reason || ''}`);
    eq(v.balanceYuan, 0, `${mode} 余款应为 0`);
  }
  return '三模式恰好花完预算均通过';
});

h.check('A02-02', '超预算 1 元整单拒绝（5001 / 3001 / 10001 元）', () => {
  const cases = [
    ['trek', { fuel: 6, food: 12, kit: 21 }],
    ['extreme', { fuel: 29, food: 30, water: 8 }],
    ['roam', { fuel: 15, food: 30, kit: 26, repair: 28 }],
  ];
  for (const [mode, cart] of cases) {
    const v = C.validateCart(cart, mode);
    okAssert(!v.ok && String(v.reason).includes('超出预算 1 元'), `${mode} 超 1 元拒绝原因，实得 ${v.reason}`);
    const { room } = makeRoom(Room, mode);
    const p = room.join({ id: 'p', name: 'P' }, 0);
    const r = buy(room, p, cart);
    okAssert(!r.ok && q0Empty(p), `${mode} 房间超 1 元提交应整单拒绝且库存不变`);
  }
  return '5001 / 3001 / 10001 元全部整单拒绝';
});

function q0Empty(p) { return p.inventory.length === 0 && p.stage === 'shopping' && p.runId === null; }

h.check('A02-03', '负数、0 整数边界、小数、NaN/Infinity 数量整单拒绝', () => {
  for (const bad of [{ food: -1 }, { water: -2 }, { food: 1.5 }, { tent: 0.5 }, { kit: NaN }, { kit: Infinity }, { water: '2' }]) {
    const v = C.validateCart(bad, 'trek');
    okAssert(!v.ok, `非法数量 ${fmt(bad)} 应被拒绝`);
    const { room } = makeRoom(Room, 'trek');
    const p = room.join({ id: 'p' }, 0);
    const r = buy(room, p, bad);
    okAssert(!r.ok && q0Empty(p), `房间应拒绝 ${fmt(bad)}`);
  }
  // 0 本身允许但条目被清除
  const zero = C.validateCart({ food: 0, tent: 1 }, 'trek');
  okAssert(zero.ok && !('food' in zero.cart), '0 数量应被忽略而不写入清单');
});

h.check('A02-04', '超单品上限（food 31、water 31、fuel 31、tent 2）整单拒绝', () => {
  for (const bad of [{ food: 31 }, { water: 31 }, { fuel: 31 }, { kit: 31 }, { tent: 2 }, { downBag: 2 }]) {
    const { room } = makeRoom(Room, 'trek');
    const p = room.join({ id: 'p' }, 0);
    const r = buy(room, p, bad);
    okAssert(!r.ok && q0Empty(p), `超上限 ${fmt(bad)} 应拒绝：${r.reason || '未拒绝'}`);
  }
});

h.check('A02-05', '未知商品 ID、原型污染键、数组/非对象清单整单拒绝且不崩溃', () => {
  for (const bad of [{ mysteryItem: 1 }, JSON.parse('{"__proto__": 1}'), JSON.parse('{"constructor": 1}'), [], 'food:1', null, 42]) {
    const v = C.validateCart(bad, 'trek');
    okAssert(!v.ok, `非法清单 ${fmt(bad)} 应被拒绝`);
    const { room } = makeRoom(Room, 'trek');
    const p = room.join({ id: 'p' }, 0);
    const r = buy(room, p, bad);
    okAssert(!r.ok && q0Empty(p), `房间应安全拒绝 ${fmt(bad)}：${r.reason || ''}`);
  }
});

h.check('A02-06', '双睡袋/双帐篷同槽冲突被拒；冲锋衣+羽绒服可叠穿', () => {
  for (const bad of [{ bag: 1, downBag: 1 }, { tent: 1, alpineTent: 1 }]) {
    const { room } = makeRoom(Room, 'trek');
    const p = room.join({ id: 'p' }, 0);
    const r = buy(room, p, bad);
    okAssert(!r.ok && String(r.reason).includes('同槽') && q0Empty(p), `同槽冲突拒绝：${r.reason}`);
  }
  const ok = C.validateCart({ shell: 1, down: 1 }, 'trek');
  okAssert(ok.ok, `冲锋衣与羽绒服叠穿应合法：${ok.reason || ''}`);
});

h.check('A02-07', '客户端伪造价格/总价字段不被采信，房间始终按目录重算', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'p', name: '伪造者' }, 0);
  const r = act(room, p, {
    action: 'submitPurchase', cart: PRESET_MAP.balanced.cart, presetId: 'balanced',
    totalYuan: 1, balanceYuan: 99999, priceYuan: 0, massG: 1,
  });
  okAssert(r.ok, '合法 cart 提交成功');
  eq(r.receipt.totalYuan, 4107, '回执总价按目录重算');
  eq(r.receipt.balanceYuan, 893, '回执余款按目录重算');
  eq(r.receipt.massG, 13450, '回执物重按目录重算');
});

h.check('A02-08', '重复项/重复 JSON 键不会产生两份互斥装备或超额叠堆', () => {
  // JSON.parse 对重复键只保留最后一个值：必须按合并后数量校验，绝不生成两份帐篷
  const parsed = JSON.parse('{"tent":1,"tent":1,"food":31}');
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'p' }, 0);
  const r = buy(room, p, parsed);
  okAssert(!r.ok, `合并后 food:31 超上限必须整单拒绝：${r.reason}`);
  eq(p.inventory.length, 0, '整单拒绝库存为空');
  const parsed2 = JSON.parse('{"tent":1,"tent":1,"alpineTent":1}');
  const { room: r2 } = makeRoom(Room, 'trek');
  const q = r2.join({ id: 'q' }, 0);
  const rB = buy(r2, q, parsed2);
  okAssert(!rB.ok && q.inventory.length === 0, 'JSON 中 tent 重复再带 alpineTent 应整单拒绝');
});

h.check('A03-01', 'massTier 档位边界：9999/10000/15000/15001/20000/20001/25000/25001 克全部正确', () => {
  const expect = [
    [9999, 'ultralight', 1.08, 0.92, 0.95],
    [10000, 'normal', 1, 1, 1],
    [15000, 'normal', 1, 1, 1],
    [15001, 'heavy', 0.92, 1.15, 1.1],
    [20000, 'heavy', 0.92, 1.15, 1.1],
    [20001, 'overload', 0.82, 1.35, 1.25],
    [25000, 'overload', 0.82, 1.35, 1.25],
    [25001, 'blocked', 0.82, 1.35, 1.25],
  ];
  for (const [g, id, sp, mc, im] of expect) {
    const t = C.massTier(g);
    eq(t.id, id, `${g}g tier.id`);
    near(t.speedMul, sp, 1e-9, `${g}g speedMul`);
    near(t.moveCostMul, mc, 1e-9, `${g}g moveCostMul`);
    near(t.imbalanceMul, im, 1e-9, `${g}g imbalanceMul`);
    if (g > 25000) okAssert(t.blocked === true, '25001g 应标记 blocked');
    else okAssert(!t.blocked, `${g}g 不应标记 blocked`);
  }
});

h.check('A03-02', '超重超过 25000g 不可购买（25050g 清单拒绝，25000g 整清单允许）', () => {
  const okCart = { fuel: 4, water: 22 };
  const vOk = C.validateCart(okCart, 'trek');
  okAssert(vOk.ok && vOk.massG === 25000, `25000g 可购：${vOk.reason || ''}，实得 ${vOk.massG}`);
  const overCart = { water: 16, repair: 29 };
  const vOver = C.validateCart(overCart, 'trek');
  okAssert(!vOver.ok && vOver.reason.includes('超出携行上限'), `25050g 应拒绝，实得 ${vOver.reason}（${fmt(vOver)}）`);
  eq(Object.entries(overCart).reduce((s, [id, q]) => s + C.ITEMS[id].massG * q, C.BASE_MASS_G), 25050);
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'over' }, 0);
  const r = buy(room, p, overCart);
  okAssert(!r.ok && q0Empty(p), '房间拒绝 25050g 清单且库存不变');
});

h.check('A03-03', '实际步速和移动消耗随负重档位变化（轻装 > 标准 > 偏重 > 重装）', () => {
  const mkActor = (massG) => {
    const tier = C.massTier(massG);
    const derived = C.derive([], 'trek');
    derived.tier = tier;
    return { v13: true, derived, mode: 'trek', steady: false, sprinting: false, fatigue: 0, stamina: 100, tempStage: 0, needs: { hydration: 100 }, restrictions: { paceMul: 1 }, assisted: false };
  };
  const speeds = [9999, 10000, 15001, 20001].map((g) => Move.pace(mkActor(g), 0));
  for (let i = 0; i < speeds.length - 1; i++) okAssert(speeds[i] > speeds[i + 1], `步速应随负重递减：${speeds.map((s) => s.toFixed(3)).join(' > ')}`);
  near(speeds[0] / speeds[1], 1.08, 0.001, '轻量步速倍率 1.08');
  near(speeds[2] / speeds[1], 0.92, 0.001, '偏重步速倍率 0.92');
  near(speeds[3] / speeds[1], 0.82, 0.001, '重装步速倍率 0.82');
  // 从半体力起步，避免满体力时测到的只是精力上限下降。
  const staminaChange = (mass, { slope = 0, storm = 0, level = 0, poles = false, sprinting = false } = {}) => {
    const p = mkActor(mass);
    p.needs = N.freshNeeds();
    p.needs.stamina = 50;
    p.derived.poles = poles;
    p.altitude = { cumAscent: 0, level, highSec: 0, lowSec: 0, lastAlt: 2500 };
    p.injuries = [];
    p.warningHold = {};
    N.stepNeeds(p, 0.25, { mode: C.MODES.trek, simSec: 0, storm, alt: 2500, moving: true, sprinting, slope });
    return (p.needs.stamina - 50) / 0.25;
  };
  const flat = staminaChange(10000);
  const uphill = { slope: 0.28 };
  const climb = staminaChange(10000, uphill);
  near(climb, -0.21, 1e-9, '标准负重 28% 坡每秒消耗 0.21 体力');
  near(staminaChange(10000, { sprinting: true }), -6.4, 1e-9, '沉浸加速消耗');
  near(staminaChange(10000, { sprinting: true, slope: .28 }), -8.2, 1e-9, '加速上坡额外消耗');
  near(staminaChange(10000, { poles: true }), flat, 1e-9, '登山杖不妨碍回体');
  near(staminaChange(10000, { ...uphill, poles: true }), climb * 0.92, 1e-9, '登山杖减轻爬坡消耗');
  okAssert(staminaChange(9999) > flat && flat > staminaChange(20001) && staminaChange(20001) > 0, '重装行走回体较慢');
  okAssert(staminaChange(9999, uphill) > climb && climb > staminaChange(20001, uphill), '重装上坡消耗较多');
  okAssert(staminaChange(10000, { storm: 1 }) < flat && staminaChange(10000, { level: 2 }) < flat, '风雪、高反降低回体');
  return `标准负重每秒平路恢复 ${flat.toFixed(2)}，28% 坡消耗 ${(-climb).toFixed(2)}`;
});

h.check('A03-04', '喝水/进食消耗物品后角色 massG 与 weightTier 同步重算', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'm', name: 'M' }, 0);
  buy(room, p, { fuel: 4, water: 5 }); // 1800+1200+5000 = 8000 -> ultralight
  eq(p.massG, 8000);
  const r = act(room, p, { action: 'drink' });
  okAssert(r.ok, '喝水成功');
  const expectedMass = I.totalMass(p.inventory);
  eq(expectedMass, 7500);
  eq(p.derived.massG, expectedMass, 'derived.massG 已更新');
  eq(p.massG, expectedMass, `p.massG 应同步为 ${expectedMass}（${loc('public/shared/needs.js', 'drinkWater(')} / ${loc('public/shared/room.js', "if (k === 'drink')")}）`);
  eq(r.state.massG, expectedMass, '快照 massG 应与剩余物重一致');
  // 跨 10000g 档位：从 10100g 减一份水 -> 9600g 应切回 ultralight
  const { room: r2 } = makeRoom(Room, 'trek');
  const q = r2.join({ id: 'm2' }, 0);
  setInventoryMass(I, q.inventory, 10100, q.id, (pre) => r2.nextUid(pre)); // derived empty
  q.inventory.push(...I.createInventory({ water: 1 }, q.id, () => r2.nextUid('water')).map((w) => ({ ...w, servings: 2 })));
  // 跨 10000g 档位：fuel 4 (1200g) + water 7 (7000g) + base (1800g) = 10000g，再加 1 food = 10200g -> 喝半份水 9700g 切回 ultralight
  const { room: r3 } = makeRoom(Room, 'trek');
  const z = r3.join({ id: 'm3' }, 0);
  buy(r3, z, { fuel: 4, water: 7, food: 1 });
  eq(z.massG, 10200);
  act(r3, z, { action: 'drink' });
  eq(I.totalMass(z.inventory), 9700);
  eq(z.massG, 9700, '跨越 10000g 档位时 p.massG 必须同步更新');
  eq(z.weightTier, 'ultralight', '跨越档位后 weightTier 必须从 normal 切回 ultralight');
});

h.check('A03-05', '补水与拾回不使总重超过 25000g（500g 容量粒度）', () => {
  const { room } = makeRoom(Room, 'trek', { seed: 263 });
  const p = room.join({ id: 'w' }, 0);
  buy(room, p, { fuel: 4, water: 22 }); // 25000g，22 瓶满水
  // 先喝掉一瓶的一格 -> 总重 24500（剩余空间 500g），在 w-2900（seed 263 未干涸）补水
  const src = S.WATER_BY_ID['w-2900'];
  okAssert(!S.waterIsDry(src, room.seed), 'seed 263 下 w-2900 不应干涸');
  place(p, src.x, src.z, heightAt);
  room.simSec = 10;
  let r = act(room, p, { action: 'drink' });
  okAssert(r.ok, '先喝掉半份水成功');
  eq(I.totalMass(p.inventory), 24500);
  r = act(room, p, { action: 'fillWater', sourceId: 'w-2900' });
  okAssert(r.ok, `有 500g 空间应可补 1 个半份：${r.reason || ''}`);
  eq(I.totalMass(p.inventory), 25000, '补水后精确为 25000g');
  // 再腾出一瓶的 2 格（质量降到 24000? 一瓶两格=1000g；只喝一瓶一格 -> 24500）测试 24800g 空间不足 500g
  // 用 inventory 精确构造 24800g 且有空瓶位
  const { room: r2 } = makeRoom(Room, 'trek', { seed: 263 });
  const q = r2.join({ id: 'w2' }, 0);
  buy(r2, q, { fuel: 10, water: 1 }); // 1800+3000+1000 = 5800
  // 用 22 瓶水 + fuel 调质量：直接改一瓶 servings 并补非水物资到 24800
  q.inventory.length = 0;
  q.inventory.push({ uid: 'wbot', id: 'water', ownerId: q.id, qty: 1, servings: 1, durability: null, deployed: false }); // 500g
  setInventoryMass(I, q.inventory, 24800, q.id, (pre) => r2.nextUid(pre)); // setInventoryMass 保留 others（水瓶）再凑 rest
  eq(I.totalMass(q.inventory), 24800);
  place(q, src.x, src.z, heightAt);
  const beforeInv = JSON.stringify(q.inventory);
  const rFill = act(r2, q, { action: 'fillWater', sourceId: 'w-2900' });
  okAssert(I.totalMass(q.inventory) <= 25000, `补水后绝不超重 25000g（实得 ${I.totalMass(q.inventory)}）`);
  if (!rFill.ok) eq(JSON.stringify(q.inventory), beforeInv, '补水失败时库存无部分改动');
});

h.check('A03-06', '空燃气罐仍计 300g，水按半份（500g/份）计重', () => {
  eq(C.itemMass({ id: 'fuel', fuel: 0 }), 300, '空燃气罐仍计 300g');
  eq(C.itemMass({ id: 'fuel', fuel: 4 }), 300, '满罐同样 300g 不按气量浮动');
  eq(C.itemMass({ id: 'water', servings: 2 }), 1000, '满水 1000g');
  eq(C.itemMass({ id: 'water', servings: 1 }), 500, '半水 500g');
  eq(C.itemMass({ id: 'water', servings: 0 }), 0, '空瓶 0g');
});

h.check('A03-07', '上坡/平路/缓下坡/陡下坡 × 加速/不加速体力矩阵（roam/trek/extreme）与 pos 同步', () => {
  const rateFor = (modeId, slope, sprinting, { mass = 10000, poles = false, storm = 0, level = 0 } = {}) => {
    const derived = C.derive([], modeId);
    derived.tier = C.massTier(mass);
    derived.poles = poles;
    const p = {
      v13: true, derived, mode: modeId, steady: false, sprinting: false, fatigue: 0, stamina: 50,
      tempStage: 0, needs: N.freshNeeds(), injuries: [],
      altitude: { cumAscent: 0, level, highSec: 0, lowSec: 0, lastAlt: 2500 },
      warningHold: {}, restrictions: { paceMul: 1 }, assisted: false,
    };
    p.needs.stamina = 50;
    N.stepNeeds(p, 0.25, { mode: C.MODES[modeId], simSec: 0, storm, alt: 2500, moving: true, sprinting, slope });
    return (p.needs.stamina - 50) / 0.25;
  };
  const slopes = { up: 0.28, steepUp: 0.50, flat: 0, gentleDown: -0.10, steepDown: -0.50 };
  for (const modeId of ['roam', 'trek', 'extreme']) {
    const walk = Object.fromEntries(Object.entries(slopes).map(([k, s]) => [k, rateFor(modeId, s, false)]));
    const sprint = Object.fromEntries(Object.entries(slopes).map(([k, s]) => [k, rateFor(modeId, s, true)]));
    for (const k of Object.keys(slopes)) {
      okAssert(sprint[k] < walk[k] - 0.1, `${modeId} ${k} 加速应明显低于不加速：加速 ${sprint[k].toFixed(3)} / 不加速 ${walk[k].toFixed(3)}`);
    }
    near(walk.flat, 0.34, 1e-9, `${modeId} 平路步行回体 0.34`);
    okAssert(walk.gentleDown >= walk.flat, `${modeId} 缓下坡步行应至少不差于平路：${walk.gentleDown.toFixed(3)} vs ${walk.flat.toFixed(3)}`);
    near(walk.up, modeId === 'trek' ? -.21 : -.6, 1e-9, `${modeId} 28% 上坡步行消耗`);
    okAssert(walk.steepDown < 0 && walk.steepDown > walk.steepUp, `${modeId} 陡下坡步行应消耗但轻于同等上坡：${walk.steepDown.toFixed(3)} vs ${walk.steepUp.toFixed(3)}`);
    okAssert(sprint.up < sprint.flat, `${modeId} 加速上坡消耗应大于平路：${sprint.up.toFixed(3)} vs ${sprint.flat.toFixed(3)}`);
    okAssert(sprint.gentleDown > sprint.flat, `${modeId} 加速缓下坡应比平路略省力：${sprint.gentleDown.toFixed(3)} vs ${sprint.flat.toFixed(3)}`);
    okAssert(sprint.steepDown < sprint.flat && sprint.steepDown > sprint.steepUp, `${modeId} 加速陡下坡应重于平路但轻于同等上坡：${sprint.steepDown.toFixed(3)} vs 平路 ${sprint.flat.toFixed(3)} / 上坡 ${sprint.steepUp.toFixed(3)}`);
    if (modeId === 'roam') {
      okAssert(sprint.flat - sprint.up > 0.3 && sprint.gentleDown - sprint.flat > 0.1 && sprint.flat - sprint.steepDown > 0.3,
        `roam 加速应有明确坡度差异：上坡 ${sprint.up.toFixed(2)} 平路 ${sprint.flat.toFixed(2)} 缓下 ${sprint.gentleDown.toFixed(2)} 陡下 ${sprint.steepDown.toFixed(2)}`);
    }
  }
  // 上坡在 8% 附近平滑过渡，不再从 12% 正值突跳到负值。
  const upRates = [0, 0.04, 0.079, 0.081, 0.12, 0.28].map((s) => rateFor('trek', s, false));
  for (let i = 1; i < upRates.length; i++) okAssert(upRates[i] < upRates[i - 1], `上坡体力率应随坡度单调下降：${upRates.map((v) => v.toFixed(3)).join(' > ')}`);
  okAssert(upRates[2] > 0 && upRates[4] < 0 && Math.abs(rateFor('trek', 0.079, false) - rateFor('trek', 0.081, false)) < 0.02, '8% 附近连续过渡且 8% 后转为消耗');
  // 登山杖：不妨碍平路/缓下坡回体，减轻上坡与陡下坡消耗。
  const flat = rateFor('trek', 0, false);
  near(rateFor('trek', 0, false, { poles: true }), flat, 1e-9, '登山杖不妨碍平路回体');
  near(rateFor('trek', -0.10, false, { poles: true }), rateFor('trek', -0.10, false), 1e-9, '登山杖不妨碍缓下坡回体');
  okAssert(rateFor('trek', 0.28, false, { poles: true }) > rateFor('trek', 0.28, false), '登山杖减轻上坡消耗');
  okAssert(rateFor('trek', -0.50, false, { poles: true }) > rateFor('trek', -0.50, false), '登山杖减轻陡下坡消耗');
  // 联机/离线共用的 pos() → envContext 同步链路：slope、sprint、steady 正确进入体力上下文。
  const { room } = makeRoom(Room, 'trek', { clearHazards: true });
  const p = addPlayer(room, 'sync', '同步', 'balanced');
  place(p, -2451, -261, heightAt);
  p.lastMoveSim = room.simSec;
  posMove(room, p, p.x + 0.5, p.z, { sprint: true, steady: false, slope: 0.28 }, 50);
  let ctx = room.envContext(p, 0.1);
  okAssert(ctx.moving && ctx.sprinting === true, `加速同步：moving=${ctx.moving} sprinting=${ctx.sprinting}`);
  near(ctx.slope, 0.28, 1e-9, '上坡坡度同步 0.28');
  p.moveBudget = undefined; p.lastPosProcessedWall = undefined;
  posMove(room, p, p.x + 0.5, p.z, { sprint: true, steady: true, slope: -0.5 }, 120);
  ctx = room.envContext(p, 0.1);
  okAssert(ctx.moving && ctx.sprinting === false && ctx.steady === true, `稳步时服务端拒绝加速：sprinting=${ctx.sprinting} steady=${ctx.steady}`);
  near(ctx.slope, -0.5, 1e-9, '下坡坡度同步 -0.5');
  return '三模式 4 坡度 × 2 状态矩阵与 pos 同步链路通过';
});

h.check('A04-01', '准备期不推进模拟时钟、不耗资源；双击出发只扣一次、只发一套装备', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'dbl', name: '双击者' }, 0);
  const need0 = { ...p.needs };
  advance(room, 600);
  eq(room.simSec, 0, '仅购物玩家时 advanceSim 不推进房间时钟');
  eq(p.needs.satiety, need0.satiety, '准备期饱腹不消耗');
  eq(p.needs.hydration, need0.hydration, '准备期水分不消耗');

  const outCount0 = room.players.size;
  const first = buy(room, p, 'light', { requestId: 1 });
  okAssert(first.ok, '第一次提交出发成功');
  const run1 = p.runId, uids1 = uidsOf(p.inventory), seq1 = room.uidSeq, items1 = JSON.stringify(p.inventory);
  const second = buy(room, p, 'light', { requestId: 2 });
  okAssert(!second.ok, `双击第二次提交必须拒绝：${second.reason}`);
  eq(p.runId, run1, 'runId 不变');
  eq(room.uidSeq, seq1, '不重复生成物品实例 uid');
  eq(JSON.stringify(p.inventory), items1, '库存完全未变');
  okAssert(outCount0 === 1, '人数不变');
});

h.check('A04-02', '重发相同 requestId 回执只读（不重复发物资、不推进版本）；改内容重发被冲突拒绝', () => {
  const { room, out } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'rc', name: '回执' }, 0);
  const r1 = buy(room, p, 'balanced', { requestId: 10 });
  okAssert(r1.ok, '首次请求成功');
  const inv1 = JSON.stringify(p.inventory), ver1 = p.version, seq1 = room.uidSeq;
  out.length = 0;
  // 完全相同的请求重发（包括 runId 未变 / 换局后）
  room.action(p, { action: 'submitPurchase', runId: p.runId, cart: PRESET_MAP.balanced.cart, presetId: 'balanced', requestId: 10 });
  const cached = lastResult(out, 10);
  okAssert(cached && cached.ok === true, '重发应返回缓存的成功回执供客户端确认');
  eq(JSON.stringify(p.inventory), inv1, '库存未重复发放');
  eq(p.version, ver1, '重复回执不重复修改状态版本');
  eq(room.uidSeq, seq1, 'uidSeq 不增加');
  out.length = 0;
  room.action(p, { action: 'eat', runId: p.runId, requestId: 10 }); // 同 requestId 不同动作
  const conflict = lastResult(out, 10);
  okAssert(conflict && !conflict.ok, '同一 requestId 携带不同动作必须返回失败冲突回执');
});

h.check('A04-03', '重开后回到采购、不继承上局剩余资源、可重新报价采购且 runId 更新', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'rs', name: '重开' }, 0);
  buy(room, p, 'light');
  const run1 = p.runId;
  act(room, p, { action: 'drink' });
  act(room, p, { action: 'eat' });
  const foodAfterEat = invFood(p.inventory), waterServAfter = invWaterServings(p.inventory);
  eq(foodAfterEat, PRESET_MAP.light.cart.food - 1, '开局已吃一份口粮');
  eq(waterServAfter, 3, '开局已喝一次水');
  const noConfirm = act(room, p, { action: 'resetRun', confirm: false });
  okAssert(!noConfirm.ok, '未确认重开必须拒绝');
  const rst = act(room, p, { action: 'resetRun', confirm: true });
  okAssert(rst.ok, '确认重开成功');
  eq(p.stage, 'shopping', '重开后回到 shopping');
  eq(p.inventory.length, 0, '重开后清空上局库存');
  eq(p.runId, null, '重开后 runId 清空待下次采购生成');
  advance(room, 120);
  eq(p.needs.satiety, 100, '重开回采购后不消耗食水');
  const rebuy = buy(room, p, 'light');
  okAssert(rebuy.ok, `重开后套用上次清单重新报价成功：${rebuy.reason || ''}`);
  okAssert(p.runId !== run1, '新局 runId 必须更新');
  eq(invFood(p.inventory), PRESET_MAP.light.cart.food, '新局食物恢复为完整新购数量');
  eq(invWaterServings(p.inventory), 4, '新局水恢复为完整 4 个半份');
  eq(rebuy.receipt.balanceYuan, 921, '重新报价余款正确');
});

h.check('A04-04', '换局后发旧 runId 提交或动作、途中尝试再买、序例倒退均被拒绝且状态不变', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'old', name: '旧局' }, 0);
  buy(room, p, 'balanced');
  const run1 = p.runId;
  act(room, p, { action: 'resetRun', confirm: true, requestId: 50 });
  const rOldRun = act(room, p, { action: 'submitPurchase', runId: run1, cart: PRESET_MAP.light.cart, requestId: 51 });
  okAssert(!rOldRun.ok && String(rOldRun.reason).includes('换局'), `旧 runId 提交拒绝：${rOldRun.reason}`);
  const rOldAction = act(room, p, { action: 'eat', runId: run1, requestId: 52 });
  okAssert(!rOldAction.ok, '旧 runId 动作拒绝');
  buy(room, p, { food: 5 }, { requestId: 53 });
  const midBuy = buy(room, p, { water: 1 }, { requestId: 54 });
  okAssert(!midBuy.ok && String(midBuy.reason).includes('不能重复采购'), `途中购买拒绝：${midBuy.reason}`);
  eq(invFood(p.inventory), 5, '途中购买失败后物品不变');
  const invBefore = JSON.stringify(p.inventory);
  const staleId = act(room, p, { action: 'drink', requestId: 2 });
  okAssert(!staleId.ok, '请求序号倒退被拒绝');
  eq(JSON.stringify(p.inventory), invBefore, '拒绝后库存无变化');
});

h.check('A05-01', '喝半份水：每次 -1 份（+30 水分、-500g），一瓶两次，空后拒绝且无损耗', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'dw', name: '喝水' }, 0);
  buy(room, p, { water: 1, food: 2 });
  p.needs.hydration = 40;
  const m0 = I.totalMass(p.inventory);
  let r = act(room, p, { action: 'drink' });
  okAssert(r.ok, '第一次喝水成功');
  near(p.needs.hydration, 70, 1e-6, '喝水 +30 水分');
  eq(I.totalMass(p.inventory), m0 - 500, '第一次喝水减重 500g');
  eq(invWaterServings(p.inventory), 1, '剩余 1 个半份');
  r = act(room, p, { action: 'drink' });
  okAssert(r.ok, '第二次喝水成功');
  eq(invWaterServings(p.inventory), 0, '一瓶喝完');
  eq(I.totalMass(p.inventory), m0 - 1000, '一瓶共减重 1000g');
  const beforeFail = JSON.stringify(p.inventory);
  r = act(room, p, { action: 'drink' });
  okAssert(!r.ok && String(r.reason).includes('没有可饮用水'), '水喝完后再喝被拒');
  eq(JSON.stringify(p.inventory), beforeFail, '失败不改动库存');
});

h.check('A05-02', '干吃与煮食分开：干吃 +35 耗 1 食物；煮食耗炉具+1格气+1食物 +45 且 5 分钟回温不叠加', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = room.join({ id: 'eat', name: '吃' }, 0);
  buy(room, p, 'balanced');
  p.needs.satiety = 20;
  const food0 = invFood(p.inventory);
  let r = act(room, p, { action: 'eat' });
  okAssert(r.ok, '干吃成功');
  near(p.needs.satiety, 55, 1e-6, '干吃 +35');
  eq(invFood(p.inventory), food0 - 1, '干吃扣 1 食物');

  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, p, camp1);
  p.needs.satiety = 20;
  const satBeforeCook = p.needs.satiety;
  const fuel0 = invFuel(p.inventory), food1 = invFood(p.inventory);
  r = act(room, p, { action: 'cook' });
  okAssert(r.ok, `煮食启动成功：${r.reason || ''}`);
  eq(invFuel(p.inventory), fuel0, '煮食完成前不扣燃气');
  eq(invFood(p.inventory), food1, '煮食完成前不扣食物');
  advance(room, 30);
  eq(invFuel(p.inventory), fuel0 - 1, '煮食完成扣 1 格气');
  eq(invFood(p.inventory), food1 - 1, '煮食完成扣 1 食物');
  okAssert(p.needs.satiety >= satBeforeCook + 40, `煮食恢复饱腹约 +45（考虑时间消耗后仍应 >40），实得增量 ${(p.needs.satiety - satBeforeCook).toFixed(2)}`);
  okAssert(p.warmUntilSim >= room.simSec + 290, '煮食产生约 300 模拟秒回温');
  r = act(room, p, { action: 'cook' });
  okAssert(!r.ok && String(r.reason).includes('回温'), `回温未结束时重复煮食被拒：${r.reason}`);
  eq(invFuel(p.inventory), fuel0 - 1, '被拒煮食不额外扣气');
});

h.check('A05-03', '赠送、丢下拾回保持数量与唯一实例守恒，他人不能拾回本人放下的物品', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'ga', '甲', 'balanced');
  const b = addPlayer(room, 'gb', '乙', 'light');
  place(a, 100, 100, heightAt); place(b, 101, 100, heightAt);
  room.simSec = 20; a.lastMoveSim = -10; b.lastMoveSim = -10;
  const foodA0 = invFood(a.inventory), foodB0 = invFood(b.inventory);
  let r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: a.inventory.find((i) => i.id === 'food').uid, qty: 3 });
  okAssert(r.ok, `赠送 3 份食物成功：${r.reason || ''}`);
  eq(invFood(a.inventory), foodA0 - 3, '赠送方减少 3');
  eq(invFood(b.inventory), foodB0 + 3, '接收方增加 3');
  assertUniqueUids([a.inventory, b.inventory]);

  const dropStack = b.inventory.find((i) => i.id === 'food');
  const uidKept = dropStack.uid;
  r = act(room, b, { action: 'drop', uid: uidKept, qty: 4 });
  okAssert(r.ok, '放下 4 份食物成功');
  eq(invFood(b.inventory), foodB0 + 3 - 4, '放下后自己背包扣减');
  eq(room.drops.length, 1, '地面恰好 1 个放置点');
  // 非本人拾回失败
  r = act(room, a, { action: 'pickup', dropId: room.drops[0].id });
  okAssert(!r.ok, '甲不能拾回乙放下的物品（仅本人放下的可拾回）');
  // 远离后拾回失败
  place(b, 200, 200, heightAt);
  r = act(room, b, { action: 'pickup', dropId: room.drops[0].id });
  okAssert(!r.ok, '远离放置点不能隔空拾回');
  place(b, room.drops[0].x, room.drops[0].z, heightAt);
  r = act(room, b, { action: 'pickup', dropId: room.drops[0].id });
  okAssert(r.ok, '回到放置点附近拾回成功');
  eq(invFood(b.inventory), foodB0 + 3, '拾回后食物总量完全恢复');
  eq(room.drops.length, 0, '地面放置点移除');
  r = act(room, b, { action: 'pickup', dropId: 'drop-nonexistent' });
  okAssert(!r.ok, '重复拾回同一 dropId 失败');
  assertUniqueUids([a.inventory, b.inventory]);
});

h.check('A05-04', '非满水瓶丢下再拾回保留半份水量且总重守恒', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'wb', '水瓶', 'balanced');
  act(room, p, { action: 'drink' }); // 一瓶 2->1 半份，共 5 半份
  const bottle = p.inventory.find((i) => i.id === 'water' && i.servings === 1);
  okAssert(bottle, '找到 1 半份的水瓶');
  const expectedMass = I.totalMass(p.inventory), expectedServings = invWaterServings(p.inventory);
  let r = act(room, p, { action: 'drop', uid: bottle.uid });
  okAssert(r.ok, '丢下 1 半份水瓶成功');
  const dropItemObj = room.drops[0].item;
  r = act(room, p, { action: 'pickup', dropId: room.drops[0].id });
  okAssert(r.ok, '拾回水瓶成功');
  eq(invWaterServings(p.inventory), expectedServings, `拾回后水量份数不变（放置物记录质量字段=${dropItemObj.massG}）`);
  eq(I.totalMass(p.inventory), expectedMass, `拾回后实际总重完全恢复（放置物记录质量字段=${dropItemObj.massG}，${loc('public/shared/inventory.js', 'export function dropItem')}）`);
  // 满载时拒绝拾回水瓶
  const { room: r2 } = makeRoom(Room, 'trek');
  const q = addPlayer(r2, 'wb2', '水瓶2', { water: 1 });
  const wUid = q.inventory.find((i) => i.id === 'water').uid;
  okAssert(act(r2, q, { action: 'drop', uid: wUid }).ok, '先放下水瓶');
  setInventoryMass(I, q.inventory, 24500, q.id, (pre) => r2.nextUid(pre));
  const blockedPick = act(r2, q, { action: 'pickup', dropId: r2.drops[0].id });
  okAssert(!blockedPick.ok, `超重时拾回 1000g 水瓶必须拒绝：${blockedPick.reason}`);
  okAssert(I.totalMass(q.inventory) <= 25000, '拒拾后总重仍 <= 25000g');
});

h.check('A05-05', '维修恢复 40 耐久且封顶 100，满耐久拒绝维修且不扣维修包；帐篷部署/收回耐久保留', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'rep', '维修', { ...PRESET_MAP.balanced.cart, repair: 2 });
  const tentItem = p.inventory.find((i) => i.id === 'tent');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, p, camp1);
  const tentObj = room.tents.get(p.tentId);
  tentObj.durability = 50; tentItem.durability = 50;
  let r = act(room, p, { action: 'repair', uid: tentItem.uid });
  okAssert(r.ok, `帐篷维修启动成功：${r.reason || ''}`);
  advance(room, 35);
  near(tentItem.durability, 90, 0.5, `帐篷 +40 维修到约 90（期间环境微损），实得 ${tentItem.durability}`);
  near(tentObj.durability, tentItem.durability, 1e-6, '已部署帐篷耐久与物品实例同步');
  // 满耐久维修拒绝
  tentObj.durability = 100; tentItem.durability = 100;
  const packsOnly0 = I.qtyOf(p.inventory, 'repair');
  eq(packsOnly0, 1, '第一次维修消耗 1 个维修包，剩余 1 个');
  r = act(room, p, { action: 'repair', uid: tentItem.uid });
  okAssert(!r.ok, '满耐久不可启动维修');
  eq(I.qtyOf(p.inventory, 'repair'), packsOnly0, '满耐久拒绝不扣维修包');

  // 75 耐久 -> 100（只加 25，不超上限）
  tentObj.durability = 75; tentItem.durability = 75;
  r = act(room, p, { action: 'repair', uid: tentItem.uid });
  okAssert(r.ok, '75 耐久可维修');
  advance(room, 35);
  near(tentItem.durability, 100, 0.3, `维修封顶 100 不超上限（实得 ${tentItem.durability.toFixed(2)}）`);
  // 收帐耐久保留
  const durBeforePack = room.tents.get(p.tentId).durability;
  r = act(room, p, { action: 'packTent' });
  okAssert(r.ok, `拔营收回成功：${r.reason || ''}`);
  eq(room.tents.size, 0, '场景帐篷实体移除');
  eq(tentItem.deployed, false, '物品 deployed 复位');
  near(tentItem.durability, durBeforePack, 1e-6, '收回后耐久保留');
  assertUniqueUids([p.inventory]);
});

h.check('A06-01', '甲和丙同时抢救同一倒地乙（仅 1 份急救包或各带包）：只裁决一次成功、只扣一份包、其他拒绝原因明确', () => {
  const { room } = makeRoom(Room, 'trek');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  const a = addPlayer(room, 'a', '甲', 'balanced');
  const c = addPlayer(room, 'c', '丙', 'teamB'); // teamB 也有 kit
  // 只给丙 1 个急救包、甲 1 个急救包，验证各自库存独立
  const camp1 = P.camps[0];
  place(b, camp1.x, camp1.z, heightAt); place(a, camp1.x + 2, camp1.z, heightAt); place(c, camp1.x - 2, camp1.z, heightAt);
  room.simSec = 30;
  room.knockDown(b, 'hypothermia');
  okAssert(b.down, '乙已倒地');
  const downId = b.down.id;
  const kitsA0 = invKits(a.inventory), kitsC0 = invKits(c.inventory), bHpBefore = b.needs.health;
  const rA = act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId });
  okAssert(rA.ok, `甲先救援成功：${rA.reason || ''}`);
  eq(b.stage, 'active', '乙恢复 active');
  eq(invKits(a.inventory), kitsA0 - 1, '甲扣 1 个急救包');
  okAssert(b.needs.health >= 38 && b.needs.temp >= 34.5, `救起后健康/体温恢复到可行动底线（hp=${b.needs.health}, temp=${b.needs.temp}）`);
  const invAfter = JSON.stringify(a.inventory) + '|' + JSON.stringify(b.inventory) + '|' + JSON.stringify(c.inventory);
  const rC = act(room, c, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId });
  okAssert(!rC.ok && String(rC.reason).length > 0, `丙随后抢救失败且有原因：${rC.reason}`);
  eq(invKits(c.inventory), kitsC0, '失败方丙不扣急救包');
  eq(JSON.stringify(a.inventory) + '|' + JSON.stringify(b.inventory) + '|' + JSON.stringify(c.inventory), invAfter, '迟到救援后三方库存完全不变');
});

h.check('A06-02', '急救包不足或距离超 14 场景单位施救被拒且无损失', () => {
  const { room } = makeRoom(Room, 'trek');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  const a = addPlayer(room, 'a', '甲', { food: 2 }); // 无 kit
  place(b, 0, 0, heightAt); place(a, 15, 0, heightAt);
  room.simSec = 10;
  room.knockDown(b, 'health');
  let r = act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId: b.down.id });
  okAssert(!r.ok && r.reason.includes('112 游戏米'), '距离 15 场景单位超出 112 游戏米的救援范围');
  // 高差 >6 拒绝（利用真实地形搜索 14 内高差点）
  let steepPair = null;
  for (let i = 0; i <= M.ROUTE_LENGTH && !steepPair; i += 11) {
    const q = M.routePointByDist(i), h1 = heightAt(q.x, q.z);
    for (let dx = -13; dx <= 13; dx += 1) {
      const x = q.x + dx, z = q.z;
      if (Math.hypot(dx, 0) >= 14) continue;
      if (Math.abs(heightAt(x, z) - h1) > 6.5) { steepPair = { ax: q.x, az: q.z, bx: x, bz: z }; break; }
    }
  }
  if (steepPair) {
    place(b, steepPair.ax, steepPair.az, heightAt);
    const { room: r2 } = makeRoom(Room, 'trek');
    const b2 = addPlayer(r2, 'b2', '乙2', 'balanced'), a2 = addPlayer(r2, 'a2', '甲2', 'balanced');
    place(b2, steepPair.ax, steepPair.az, heightAt); place(a2, steepPair.bx, steepPair.bz, heightAt);
    r2.knockDown(b2, 'health');
    r = act(r2, a2, { action: 'rescue', targetId: b2.id, targetRun: b2.runId, downId: b2.down.id });
    okAssert(!r.ok && String(r.reason).includes('高差'), `高差过大拒绝施救：${r.reason || ''}`);
    okAssert(!!b2.down, '高差过大施救失败后目标仍处倒地');
  }
  place(a, b.x + 1, b.z, heightAt);
  const noKitRes = act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId: b.down.id });
  okAssert(!noKitRes.ok && String(noKitRes.reason).includes('急救包'), `无急救包拒绝原因：${noKitRes.reason}`);
  eq(invFood(a.inventory), 2, '无包施救失败不扣任何物资');
  okAssert(!!b.down, '施救失败目标仍处倒地');
});

h.check('A06-03', '正占用/搭建中的物品不能转交；拒绝、超时或取消均无物品与扣费损失', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'a', '甲', 'balanced');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  place(a, camp1.x, camp1.z, heightAt); place(b, camp1.x + 2, camp1.z, heightAt);
  room.simSec = 30;
  let r = act(room, a, { action: 'buildTent', confirm: true });
  okAssert(r.ok, '甲开始搭建帐篷');
  eq(a.task?.kind, 'build', '帐篷正在搭建中（正被动作占用）');
  const tentItem = a.inventory.find((i) => i.id === 'tent');
  r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: tentItem.uid });
  const aInv0 = JSON.stringify(a.inventory), bInv0 = JSON.stringify(b.inventory);
  if (r.ok) {
    // 若房间发出邀请，验证接收方 accept 不得在搭建者不知情下吞走正在搭建的帐篷
    okAssert(!!b.invite && b.invite.type === 'transfer', '应生成转让邀请');
    const ra = act(room, b, { action: 'accept', inviteId: b.invite.id });
    advance(room, 6);
    const aHasTent = a.inventory.some((i) => i.id === 'tent');
    const bHasTent = b.inventory.some((i) => i.id === 'tent');
    okAssert(ra.ok && a.tentId && !bHasTent || (!ra.ok && aHasTent),
      `搭建中的帐篷被转交吞没：甲 accept 后剩余帐篷=${aHasTent}、乙得到帐篷=${bHasTent}、甲最终搭出 tentId=${a.tentId}（${loc('public/shared/room.js', "if (k === 'transfer') return this.transfer")} / transfer ${loc('public/shared/room.js', 'transfer(p, m, out) {')}）`);
  } else {
    eq(JSON.stringify(a.inventory), aInv0, '占用中拒绝转交后甲方库存不变');
    eq(JSON.stringify(b.inventory), bInv0, '占用中拒绝转交后乙方库存不变');
  }

  // 拒绝与超时无损失（先取消搭建，让双方站稳再测试转让拒绝与过期）
  act(room, a, { action: 'cancelAction' });
  room.simSec += 10; a.lastMoveSim = -10; b.lastMoveSim = -10;
  const lamp = a.inventory.find((i) => i.id === 'lamp');
  r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: lamp.uid });
  okAssert(r.ok && b.invite?.type === 'transfer', `发起头灯转让邀请：${r.reason || ''}`);
  {
    const before = JSON.stringify(a.inventory) + JSON.stringify(b.inventory);
    const rej = act(room, b, { action: 'reject', inviteId: b.invite.id });
    okAssert(rej.ok, '拒绝转让成功');
    eq(JSON.stringify(a.inventory) + JSON.stringify(b.inventory), before, '婉拒后双方库存原样');
    // 再发起一次并令其超时
    const r2 = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: lamp.uid });
    okAssert(r2.ok && b.invite?.type === 'transfer', '第二次发起转让邀请');
    const invId = b.invite.id;
    room.simSec += 25;
    const lateAccept = act(room, b, { action: 'accept', inviteId: invId });
    okAssert(!lateAccept.ok, '过期转让邀请不能接受');
    okAssert(a.inventory.some((i) => i.uid === lamp.uid) && !b.inventory.some((i) => i.uid === lamp.uid), '超时后原头灯仍在甲方，未被转走');
  }
});

h.check('A06-04', '部署中的帐篷禁止转交和丢弃', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'a', '甲', 'balanced');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, a, camp1);
  place(b, a.x + 1, a.z, heightAt);
  room.simSec += 10; a.lastMoveSim = -10; b.lastMoveSim = -10;
  const t = a.inventory.find((i) => i.id === 'tent');
  eq(t.deployed, true, '帐篷处于部署状态');
  let r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: t.uid });
  okAssert(!r.ok && r.reason.includes('部署'), `部署中帐篷禁止转交：${r.reason}`);
  r = act(room, a, { action: 'drop', uid: t.uid });
  okAssert(!r.ok, '部署中帐篷禁止丢弃');
  okAssert(a.inventory.some((i) => i.uid === t.uid), '帐篷仍在所有人背包记账中');
});

h.check('A06-05', '满载接收方拒绝物资：叠加与非叠加转移均不超上限、双方库存守恒', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'a', '甲', 'balanced');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  place(a, 0, 0, heightAt); place(b, 1, 0, heightAt);
  room.simSec = 30; a.lastMoveSim = -10; b.lastMoveSim = -10;
  setInventoryMass(I, b.inventory, 24850, b.id, (pre) => room.nextUid(pre));
  eq(I.totalMass(b.inventory), 24850);
  const foodA = a.inventory.find((i) => i.id === 'food');
  const inv0 = JSON.stringify(a.inventory) + JSON.stringify(b.inventory);
  const r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: foodA.uid, qty: 1 }); // +200g -> 25050 超
  okAssert(!r.ok && r.reason.includes('负重超限'), `对方满载拒绝叠加转移：${r.reason}`);
  eq(JSON.stringify(a.inventory) + JSON.stringify(b.inventory), inv0, '拒绝后双方库存完全不变');
  // 非叠加装备转交 -> 邀请 -> 接受时对方仍满载
  const lamp = a.inventory.find((i) => i.id === 'lamp'); // 200g
  setInventoryMass(I, b.inventory, 24900, b.id, (pre) => room.nextUid(pre));
  eq(I.totalMass(b.inventory), 24900);
  const invR = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: lamp.uid });
  if (invR.ok) {
    const beforeAcc = JSON.stringify(a.inventory) + JSON.stringify(b.inventory);
    const acc = act(room, b, { action: 'accept', inviteId: b.invite.id });
    okAssert(!acc.ok, '接收方满载时非叠加装备 accept 应被拒绝');
    eq(JSON.stringify(a.inventory) + JSON.stringify(b.inventory), beforeAcc, '满载拒绝 accept 双方无损失');
  }
});

h.check('A06-06', '最后一个燃气罐在并发炉具操作下最多被一项任务消耗，不超扣、不出现负数', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'a', '甲', 'balanced');
  const b = addPlayer(room, 'b', '乙', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'storm', camp1);
  teamUp(room, a, b);
  const tent = buildInside(room, a, camp1);
  place(b, camp1.x + 2, camp1.z, heightAt);
  // 让乙进帐（通过同帐邀请）
  let r = act(room, a, { action: 'tent', targetId: b.id, targetRun: b.runId });
  okAssert(r.ok, `发出同帐邀请：${r.reason || ''}`);
  r = act(room, b, { action: 'accept', inviteId: b.invite.id });
  okAssert(r.ok, '乙进入甲的帐篷');
  // 甲只留 1 格气：把其它罐 fuel 清零
  let leftFuel = 1;
  for (const f of a.inventory.filter((i) => i.id === 'fuel')) { f.fuel = Math.min(f.fuel, leftFuel); leftFuel -= f.fuel; }
  eq(invFuel(a.inventory), 1, '甲炉具罐只剩 1 格气');
  // 甲授权乙使用炉具
  a.stoveAccess.push(b.id);
  const c0 = act(room, a, { action: 'cook' });
  okAssert(c0.ok, '甲先用最后 1 格气启动煮食');
  const d1 = act(room, b, { action: 'dry', stoveOwnerId: a.id });
  okAssert(!d1.ok, `同一炉具并发操作被锁拒绝（stoveBusy）：${d1.reason}`);
  // 纯函数 consumeFuel 原子性：不足时返回 false 且不部分扣减
  const testInv = [{ uid: 'f1', id: 'fuel', qty: 1, fuel: 1 }];
  const cFail = I.consumeFuel(testInv, 2);
  okAssert(!cFail && testInv[0].fuel === 1, 'consumeFuel 不足时不做部分扣减');
  const cOk1 = I.consumeFuel(testInv, 1), cOk2 = I.consumeFuel(testInv, 1);
  okAssert(cOk1 && !cOk2 && testInv[0].fuel === 0, 'consumeFuel 同一格气最多成功消费一次');
});

// ============================================================================
// B. 六项需求、扎营与帐内动作
// ============================================================================
h.group('B', '六项需求、选址、扎营、帐内动作与伤势（B01–B09）');

h.check('B01-01', '纯规则同输入积分确定：固定步长重复运行六项需求、湿冷完全一致', () => {
  const mkSim = () => {
    const inv = I.createInventory(PRESET_MAP.balanced.cart, 'sim1');
    return { mode: 'trek', simSec: 0, runId: 'r', inventory: inv, derived: C.derive(inv, 'trek'), needs: N.freshNeeds(), injuries: [], altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: null }, warningHold: {}, warmUntilSim: 0, activity: 'idle' };
  };
  const run = () => {
    const p = mkSim();
    for (let i = 0; i < 4000; i++) {
      const sim = i * 0.25;
      const storm = sim > 500 && sim < 900 ? 1 : 0;
      N.stepNeeds(p, 0.25, { mode: C.MODES.trek, simSec: sim, storm, night: sim > 600, alt: 3300, exposed: true, moving: true, sprinting: i % 40 < 20, slope: 0.1, inTent: false });
    }
    return Object.fromEntries(['health', 'stamina', 'satiety', 'hydration', 'energy', 'temp', 'wet'].map((k) => [k, p.needs[k]]));
  };
  deepEq(run(), run(), '两次纯规则积分结果必须 bit 级一致');
});

h.check('B01-02', '房间 tick 在不同绘制帧率（30/60/144 fps）及昼夜、天气切换下结果一致，无重复衰减', () => {
  const run = (fps, seconds) => {
    const { room } = makeRoom(Room, 'trek', { seed: 263, offline: false });
    room.hazardPlan = [];
    const p = addPlayer(room, 'fps' + fps, '帧率', 'balanced');
    const ridge = { x: -2630.5, z: 78.76 };
    place(p, ridge.x, ridge.z, heightAt);
    posMove(room, p, p.x, p.z);
    room.lastWall = 100000;
    let wall = 100000;
    const frameMs = 1000 / fps;
    const phases = new Set(), dayFlags = new Set();
    const targetEnd = wall + seconds * 1000;
    while (wall < targetEnd - 1e-6) {
      wall += frameMs;
      room.tick(wall);
      if (wall % 2000 < frameMs) { phases.add(room.weatherAt(p).phase); dayFlags.add(room.dayAt().isNight ? 'night' : 'day'); }
    }
    return {
      sim: room.simSec,
      needs: Object.fromEntries(['health', 'stamina', 'satiety', 'hydration', 'energy', 'temp', 'wet'].map((k) => [k, p.needs[k]])),
      phases: [...phases].sort(), days: [...dayFlags].sort(), stage: p.stage,
    };
  };
  const base = run(60, 2600);
  okAssert(base.phases.includes('sunny') && base.phases.includes('storm'), `测试区间覆盖晴天和风雪切换（实得 ${base.phases.join(',')}）`);
  okAssert(base.days.includes('day') && base.days.includes('night'), `测试区间跨越昼夜切换（实得 ${base.days.join(',')}）`);
  for (const fps of [30, 144]) {
    const other = run(fps, 2600);
    near(other.sim, base.sim, 0.001, `${fps}fps 模拟时间推进`);
    for (const k of Object.keys(base.needs)) {
      near(other.needs[k], base.needs[k], 0.01, `${fps}fps 与 60fps 在 ${k} 上差异不超过 1 个显示单位（实得差 ${(other.needs[k] - base.needs[k]).toFixed(4)}）`);
    }
  }
  return `昼夜(${base.days.join('/')})与天气(${base.phases.join('/')})切换下 30/60/144fps 一致`;
});

h.check('B01-03', '消耗口径核对：沉浸标准步行日耗，饮水以半日消耗推算以免触底', () => {
  const day = C.MODES.trek.dayLen;
  const runSpan = (moving, sprinting, sec = day) => {
    const inv = I.createInventory({}, 'day');
    const p = { mode: 'trek', simSec: 0, inventory: inv, derived: C.derive(inv, 'trek'), needs: N.freshNeeds(), injuries: [], altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: 2500 }, warningHold: {}, warmUntilSim: 0 };
    p.derived.tier = C.massTier(12000);
    const ctx = { mode: C.MODES.trek, simSec: 0, storm: 0, night: false, alt: 2500, exposed: true, shelter: 'exposed', moving, sprinting, sleeping: false, inTent: false, derived: p.derived };
    for (let i = 0; i < sec / 0.25; i++) { p.simSec += 0.25; ctx.simSec = p.simSec; N.stepNeeds(p, 0.25, ctx); }
    return { satietyLoss: 100 - p.needs.satiety, hydLoss: 100 - p.needs.hydration, energyLoss: 100 - p.needs.energy };
  };
  const walk = runSpan(true, false);
  const walkHalf = runSpan(true, false, day / 2), sprintHalf = runSpan(true, true, day / 2);
  near(walk.satietyLoss, 79.3, .01, '常规行走饱腹日耗');
  near(walkHalf.hydLoss * 2, 112.5, .01, '常规行走水分日耗');
  near(walk.energyLoss, 76, .01, '常规行走精力日耗约 76（白天）');
  near(sprintHalf.satietyLoss / walkHalf.satietyLoss, 1.4, 0.05, '疾行饱腹消耗倍率为 1.4');
  near(sprintHalf.hydLoss / walkHalf.hydLoss, 1.4, 0.05, '疾行水分消耗倍率为 1.4');
  return `步行日耗 饱腹-${walk.satietyLoss.toFixed(1)} 水分-${(walkHalf.hydLoss * 2).toFixed(1)} 精力-${walk.energyLoss.toFixed(1)}；半日疾行/步行=${(sprintHalf.hydLoss / walkHalf.hydLoss).toFixed(2)}x`;
});

h.check('B02-01', '体力耗尽锁定疾行（p.lock 与 canSprint=false），停步休息可恢复且有精力上限约束', () => {
  const { room } = makeRoom(Room, 'trek', { clearHazards: true });
  const p = addPlayer(room, 'sta', '体力', 'balanced');
  place(p, -2214, 236, heightAt);
  p.needs.stamina = 2;
  p.lastMoveSim = room.simSec;
  posMove(room, p, p.x + 0.5, p.z, { sprint: true }, 50);
  advance(room, 3);
  okAssert(p.lock === true || p.needs.stamina < 20, '低体力触发 lock 或低体力状态');
  eq(N.restrictions(p).canSprint, false, '体力 <20 时不能疾行');
  const lowStam = p.needs.stamina;
  p.motion = { sprinting: false, steady: false };
  advance(room, 30);
  okAssert(p.needs.stamina > lowStam, `停步休息体力恢复：${lowStam.toFixed(1)} -> ${p.needs.stamina.toFixed(1)}`);
  // 精力上限：energy 0 时 effectiveCap = 45
  p.needs.energy = 0; p.needs.hydration = 80;
  near(N.effectiveCap(p), 45, 1e-6, '精力为 0 时体力上限为 45');
});

h.check('B02-02', '耗尽饱腹/水分分别触发独立预警与行为后果，进食/饮水恢复，归零后先预警再损血', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'nd', '饥渴', 'balanced');
  place(p, P.camps[0].x, P.camps[0].z, heightAt);
  p.needs.satiety = 15; p.needs.hydration = 15;
  advance(room, 1);
  const keys = p.needs.warnings.map((w) => w.key);
  okAssert(keys.includes('satiety') && keys.includes('hydration'), `饱腹低与缺水预警独立存在：${keys.join(',')}`);
  // 继续耗尽至 0，观察 zeroSec 累积后损血
  p.needs.satiety = 0; p.needs.hydration = 0;
  const hp0 = p.needs.health;
  advance(room, 20);
  okAssert(p.needs.zeroSatietySec >= 19 && p.needs.zeroHydrationSec >= 19, '归零计时累计');
  advance(room, 20); // 超过 30s 缺水延迟，尚未超过 90s 饥饿延迟
  okAssert(p.needs.health < hp0, `持续饥渴归零后损血（${hp0.toFixed(2)} -> ${p.needs.health.toFixed(2)}）`);
  // 恢复方法：吃、喝
  const satBefore = p.needs.satiety, hydBefore = p.needs.hydration;
  okAssert(act(room, p, { action: 'eat' }).ok, '紧急干吃可用');
  okAssert(act(room, p, { action: 'drink' }).ok, '紧急喝水可用');
  okAssert(p.needs.satiety > satBefore + 30 && p.needs.hydration > hydBefore + 25, `进食饮水恢复有效（饱腹 ${satBefore.toFixed(1)}->${p.needs.satiety.toFixed(1)}，水分 ${hydBefore.toFixed(1)}->${p.needs.hydration.toFixed(1)}）`);
  const afterSupplies = p.needs.health;
  advance(room, 1);
  near(p.needs.health, afterSupplies, 1e-6, '喝水后停止扣血，累计时间消退前不回血');
  for (const mode of Object.values(C.MODES)) {
    p.needs.hydration = 0;
    p.needs.zeroHydrationSec = 179.75;
    const context = { mode, simSec: room.simSec, alt: 2500, storm: 0 };
    const health = p.needs.health;
    N.stepNeeds(p, 0.25, context);
    near(health - p.needs.health, 0.105 * 0.25, 1e-6, '180 秒内为常规缺水损耗');
    N.stepNeeds(p, 0.25, context);
    const rate = mode.id === 'roam' ? 0.105 : 0.14;
    near(health - p.needs.health, (0.105 + rate) * 0.25, 1e-6, mode.name + ' 持续缺水损耗');
    okAssert(act(room, p, { action: 'drink' }).ok, '长时间缺水后仍可补水');
    const recovered = p.needs.health;
    N.stepNeeds(p, 0.25, context);
    near(p.needs.health, recovered, 1e-6, '补水立即止损');
  }
});

h.check('B02-03', '精力耗尽锁定体力且预警，低温触发重度失温预警、健康归零与 30 度倒地原因区分，濒危不重复倒地', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'cold', '低温', 'balanced');
  place(p, -2630, 78, heightAt);
  p.needs.energy = 10; p.needs.temp = 32.0; // 中度偏重度
  advance(room, 1);
  const wkeys = p.needs.warnings.map((w) => w.key);
  okAssert(wkeys.includes('energy') && wkeys.includes('temp'), `精力与体温预警独立存在：${wkeys.join(',')}`);
  // 精力耗尽 -> 体力上限大幅收窄并 lock
  p.needs.energy = 0; p.needs.stamina = 1;
  advance(room, 0.5);
  okAssert(p.lock === true || p.needs.stamina <= 45.5, '精力耗尽时体力被上限与 lock 约束');
  // 低温 30 触发倒地，原因为 hypothermia
  const p2 = addPlayer(room, 'cold2', '失温2', 'balanced');
  setWeatherPhase(room, 'storm', p2);
  p2.needs.temp = 29.8;
  advance(room, 0.5);
  okAssert(!!p2.down, '体温降到 30 以下触发倒地');
  eq(p2.down.cause, 'hypothermia', '倒地原因标记为 hypothermia（严重失温）');
  const downsCount = p2.stats.downs, downId = p2.down.id;
  room.knockDown(p2, 'hypothermia');
  room.knockDown(p2, 'fall');
  eq(p2.stats.downs, downsCount, '濒危/倒地期间不会重复倒地计数');
  eq(p2.down.id, downId, '倒地编号保持不变');
  // 健康归零 -> health 原因
  const p3 = addPlayer(room, 'hp0', '健康0', 'balanced');
  p3.needs.health = 0;
  advance(room, 0.5);
  okAssert(!!p3.down && p3.down.cause === 'health', `健康耗尽触发 health 倒地：${p3.down?.cause}`);
});

h.check('B03-01', '补给点布局与可达性：2900 营地至 2800 营地跨度约 23.1km、各水源近路线且带查询信息', () => {
  const spanKm = ((M.byId.saddle.s - M.byId.camp2900.s) * M.ALT_SCALE) / 1000;
  near(spanKm, 23.13, 0.35, '2900 营地到 2800 营地路线跨度约 23.1 游戏公里');
  eq(S.WATER_SOURCES.length, 13, '沿途布置 13 处补水点');
  eq(S.WATER_SOURCES.filter(w=>w.s>M.byId.summit.s+1).length,3,'下山后段有三处补水');
  for (const w of S.WATER_SOURCES) {
    const pr = P.project(w);
    okAssert(pr.dist < 2.1, `水源 ${w.name} 距路线 ${pr.dist.toFixed(1)} <2.1 场景单位`);
    okAssert(w.capacityHalf > 0 && Number.isInteger(w.capacityHalf), `${w.name} 容量以半单位整数记`);
    okAssert(typeof w.next === 'string' && w.next.length > 0, `${w.name} 提供下一个替代点说明`);
  }
  const { room } = makeRoom(Room, 'trek', { seed: 263 });
  const p = addPlayer(room, 'wi', '查水', 'light');
  place(p, S.WATER_SOURCES[0].x, S.WATER_SOURCES[0].z, heightAt);
  const r = act(room, p, { action: 'inspectWater', id: S.WATER_SOURCES[0].id });
  okAssert(r.ok && r.water && Number.isFinite(r.water.remainingHalf), 'inspectWater 可查余量、状态与条件');
  okAssert(Number.isFinite(r.water.distanceM) && r.water.distanceM >= 0, 'inspectWater 返回游戏米距离');
});

h.check('B03-02', '三种模式均需自备口粮，旧领取动作不会增加食物；无炉具也能从泉眼取水', () => {
  for (const mode of Object.keys(C.MODES)) {
    const { room } = makeRoom(Room, mode);
    const p = addPlayer(room, 'cs', '行者', { food: 1 });
    const before = invFood(p.inventory);
    okAssert(!snapshot(p, room).campSupplies?.length, mode + ' 没有固定干粮点');
    for (const camp of M.WAYPOINTS.filter(w => w.kind === 'camp')) {
      place(p, camp.x, camp.z, heightAt);
      for (const action of ['collect', 'claimSupply']) {
        const result = act(room, p, { action, campIndex: camp.index });
        eq(result.ok, false, camp.name + ' 拒绝旧领粮动作 ' + action);
        eq(invFood(p.inventory), before, '背包干粮数量一致');
      }
    }
  }

  const { room } = makeRoom(Room, 'trek', { seed: 263 });
  const p = addPlayer(room, 'cs', '补给', 'light');
  okAssert(!p.derived.stove, '轻装预设不含炉具');
  room.simSec = 20;
  // 无炉具在春季取水可行：喝水腾出空间后从泉眼接水（不需炉具/燃气）
  const src = S.WATER_BY_ID['w-xiao'];
  place(p, src.x, src.z, heightAt);
  okAssert(!S.waterIsDry(src, 263), '低鞍溪水在 seed 263 未干涸');
  const fuelBefore = invFuel(p.inventory);
  const hydBefore = p.needs.hydration = 60;
  okAssert(act(room, p, { action: 'drink' }).ok, '无炉具直接喝水');
  const fBefore = act(room, p, { action: 'fillWater', sourceId: src.id });
  okAssert(fBefore.ok, `无炉具在泉水点直接装水成功：${fBefore.reason || ''}`);
  eq(invFuel(p.inventory), fuelBefore, '泉水补水不消耗燃气');
  okAssert(invWaterServings(p.inventory) > hydBefore * 0 + 3, `补水后水量增加（当前 ${invWaterServings(p.inventory)} 半份）`);
  // 同一水源每人每局上限：反复取水直到本局取尽，取尽后拒绝且不刷新
  for (let i = 0; i < 12; i++) {
    const bs = p.inventory.filter((it) => it.id === 'water');
    if (bs.every((b) => b.servings === 2)) break;
    act(room, p, { action: 'fillWater', sourceId: src.id });
    if (p.derived.waterServings < 6) act(room, p, { action: 'drink' });
  }
  const used = p.waterUsed[src.id] || 0;
  okAssert(used <= src.capacityHalf, `个人取水累计 ${used} 不超过水源容量上限 ${src.capacityHalf}`);
  const snap = snapshot(p, room);
  const view = snap.waterSources.find((w) => w.id === src.id);
  okAssert(view.remainingHalf === src.capacityHalf - used, '快照向玩家公开本水源个人剩余可取量');
});

h.check('B04-01', '主路、两支路与站点 previewCamp 与 buildTent 判定一致；禁搭点有具体且真实的原因', () => {
  const mid = b => M.routePointByDist((b.start+b.end)/2, b.line);
  const points = [
    ['旧营地', M.byId.camp2900, 'ok'],
    ['林间空地', M.byId.forest, 'ok'],
    ...M.branches.map(b => ['背风山坳', mid(b), 'ok']),
    ['暴露山脊', M.byId.ao, 'risk'],
    ['松散碎石', M.byId.scree, 'blocked'],
    ['松散碎石', M.routePointByDist((M.DESCENT_START + M.DESCENT_END)/2), 'blocked'],
    // The fitted west shoulder straddles the 62% campsite slope limit.
    ['暴露山脊', { x: -1760, z: 690 }, 'risk'],
    ['陡坡', { x: -1770, z: 690 }, 'blocked'],
    ['水面', LAKE_CENTER, 'blocked'],
    ['溪谷木桥', M.byId.brook, 'blocked'],
    ['值守站', M.byId.exit, 'blocked'],
  ];
  for (const [name, at, expStatus] of points) {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'b4', '选址', 'balanced');
    place(p, at.x, at.z, heightAt);
    room.simSec = 10;
    setWeatherPhase(room, 'sunny', at);
    const pv = act(room, p, { action: 'previewCamp', x: at.x, z: at.z });
    okAssert(pv.ok && pv.preview, `${name} previewCamp 成功`);
    eq(pv.preview.status, expStatus, `${name} 预览档位`);
    eq(pv.preview.label, name, `${name} 预览标签`);
    let r = act(room, p, { action: 'buildTent', x: at.x, z: at.z, confirm: false });
    if (expStatus === 'blocked') {
      okAssert(!r.ok, `${name} 预览不可搭，提交同样拒绝`);
      okAssert(r.preview?.status === 'blocked', `${name} 提交时返回相同 blocked 预览`);
      okAssert(typeof r.reason === 'string' && r.reason.length >= 4, `${name} 拒绝原因非空：${r.reason}`);
      okAssert(!r.reason.includes('庇护') && !r.reason.includes('平整') && !r.reason.includes('挡风'), `${name} 拒绝原因不应把禁搭说成正面庇护理由（实得：“${r.reason}”，原因数组=${fmt(r.preview?.reasons)}）`);
    } else if (expStatus === 'risk') {
      okAssert(!r.ok, `${name} 有风险档位首次未确认时不能偷搭：${r.reason}`);
      okAssert(String(r.reason).includes('确认'), `${name} 二次确认提示：${r.reason}`);
      r = act(room, p, { action: 'buildTent', x: at.x, z: at.z, confirm: true });
      okAssert(r.ok, `${name} 二次确认后可搭：${r.reason || ''}`);
    } else {
      okAssert(r.ok, `${name} 预览可搭，提交同样成功：${r.reason || ''}`);
      eq(r.preview.status, pv.preview.status, `${name} 预览与提交状态一致`);
    }
  }
});

h.check('B04-02', '预览与提交结果不受画质参数影响；无帐篷者不能搭帐或预览出自搭帐篷；占位重叠有真实原因', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'q1', '甲', 'balanced');
  const b = addPlayer(room, 'q2', '无帐', { food: 3 });
  const c = addPlayer(room, 'q3', '重叠', 'balanced');
  const camp1 = P.camps[0];
  place(a, camp1.x, camp1.z, heightAt);
  place(b, camp1.x + 25, camp1.z, heightAt);
  room.simSec = 15;
  setWeatherPhase(room, 'sunny', a);
  for (const q of [undefined, 'low', 'medium', 'high', 'ultra']) {
    const pv = act(room, a, { action: 'previewCamp', quality: q });
    eq(pv.preview.label, '旧营地');
    eq(pv.preview.status, 'ok');
  }
  // 无帐篷
  place(b, camp1.x + 5, camp1.z, heightAt);
  let r = act(room, b, { action: 'buildTent', confirm: true });
  okAssert(!r.ok && r.reason.includes('没有帐篷'), `无帐篷搭建被拒：${r.reason}`);
  // 两人相距 8 游戏米，仍需再让出 3 米给风绳和地钉。
  r = act(room, a, { action: 'buildTent', confirm: true });
  okAssert(r.ok, '甲开始搭建');
  place(c, a.x + 1, a.z, heightAt);
  const pvB = act(room, c, { action: 'previewCamp' });
  const rB = act(room, c, { action: 'buildTent', confirm: true });
  okAssert(pvB.preview.status === 'blocked' && !rB.ok, '已有搭建占位重叠时预览与提交都 blocked');
  okAssert(String(rB.reason).includes('重叠') || String(rB.reason).includes('占位'), `重叠拒绝原因应说明占位重叠而非“${rB.reason}”（reasons=${fmt(rB.preview?.reasons)}）`);
  okAssert(rB.reason.includes('再走 3 游戏米'), rB.reason);
  place(c, a.x + 11 / M.ALT_SCALE, a.z, heightAt);
  eq(act(room, c, { action: 'previewCamp' }).preview.status, 'ok', '相距 11 游戏米可在旁边搭帐');
  okAssert(act(room, c, { action: 'buildTent', confirm: true }).ok, '相邻两顶帐篷可同时搭建');
  advance(room, 6);
  eq(room.tents.size, 2, '完工复核放行两顶相邻帐篷');
  place(b, a.x, a.z, heightAt);
  const occupied = act(room, b, { action: 'previewCamp' }).preview;
  eq(occupied.status, 'blocked', '已搭好的帐篷继续占位');
  okAssert(occupied.reasons[0].includes('再走 11 游戏米'), occupied.reasons[0]);
});

h.check('B04-03', '伪造 mv=3 或 action=pos 不能获得帐篷效果或绕过位置规则', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'fake', '伪造', 'balanced');
  place(p, -2630, 78, heightAt);
  const okPos = posMove(room, p, p.x + 0.5, p.z, { mv: 3 });
  okAssert(okPos, '正常小步 pos 通过');
  okAssert(!room.inTent(p) && p.tentId === null, 'mv=3 不产生帐内状态');
  okAssert(p.mv !== 3, `房间覆盖伪造的 mv=3（实际 p.mv=${p.mv}）`);
  const r = act(room, p, { action: 'pos', x: 9999, z: 9999, mv: 3 });
  okAssert(!r.ok, 'action 通道伪造 pos 被拒绝');
  eq(p.tentId, null, '仍无帐篷引用');
});

h.check('B05-01', '搭建中移动、主动取消、摔倒或倒地均终止搭建并清理占位、不留免费遮蔽', () => {
  const makeBuilder = () => {
    const { room, out } = makeRoom(Room, 'trek', { offline: false });
    const p = addPlayer(room, 'bld', '搭建', 'balanced');
    const camp1 = P.camps[0];
    place(p, camp1.x, camp1.z, heightAt);
    room.simSec = 10;
    setWeatherPhase(room, 'sunny', camp1);
    return { room, out, p };
  };
  // 1) 移动取消
  {
    const { room, p } = makeBuilder();
    okAssert(act(room, p, { action: 'buildTent', confirm: true }).ok, '开始搭建');
    eq(room.occupancy().filter((o) => o.reservation).length, 1, '搭建占位登记 1 处');
    posMove(room, p, p.x + 2, p.z + 0.5, {}, 50);
    okAssert(p.task === null && p.tentId === null && room.tents.size === 0, '搭建中移动立即取消任务、无帐篷实体');
    eq(room.occupancy().length, 0, '占位已清理');
    // 重搭正常
    advance(room, 2);
    place(p, P.camps[0].x + 6, P.camps[0].z, heightAt);
    okAssert(act(room, p, { action: 'buildTent', confirm: true }).ok, '清理后重新搭建可正常发起');
  }
  // 2) cancelAction 取消
  {
    const { room, p } = makeBuilder();
    act(room, p, { action: 'buildTent', confirm: true });
    const r = act(room, p, { action: 'cancelAction' });
    okAssert(r.ok && !p.task && room.tents.size === 0 && room.occupancy().length === 0, '主动取消搭建不遗留帐篷或占位');
  }
  // 3) 摔倒/倒地（fall 触发 knockDown）清理 task 与占位
  {
    const { room, p } = makeBuilder();
    act(room, p, { action: 'buildTent', confirm: true });
    advance(room, 1.5);
    const r = act(room, p, { action: 'fall' });
    okAssert(r.ok, '模拟摔倒动作受理');
    okAssert(!!p.down && p.stage === 'down', '严重重摔进入倒地');
    okAssert(p.task === null && p.tentId === null && room.tents.size === 0 && room.occupancy().length === 0, '倒地取消搭建并清理占位、不给免费帐篷');
  }
});

h.check('B05-02', '搭建中断线：不永久卡死占位、不产生无实体免费遮蔽；重连或宽限过期后可正常再操作', () => {
  const { room } = makeRoom(Room, 'trek', { offline: false });
  const a = addPlayer(room, 'da', '断线者', 'balanced');
  const b = addPlayer(room, 'db', '旁观者', 'balanced');
  const camp1 = P.camps[0];
  place(a, camp1.x, camp1.z, heightAt);
  room.simSec = 10;
  setWeatherPhase(room, 'sunny', camp1);
  okAssert(act(room, a, { action: 'buildTent', confirm: true }).ok, '断线前开始搭建');
  const resBefore = room.occupancy();
  okAssert(resBefore.some((o) => o.reservation && o.ownerId === a.id), '断线前占位存在');

  room.disconnect(a, wallClock);
  // 联机房间继续推进 7 秒（搭建时长 6 秒）
  for (let i = 1; i <= 70; i++) room.tick(wallClock + i * 100, );
  // 注意 tick 以 lastWall 为准，上面每次只推进了首帧的相对差；改用明确的累进墙钟再推进
  for (let i = 1; i <= 80; i++) { wallClock += 100; room.tick(wallClock); }
  advance(room, 8);

  const phantomRes = room.occupancy().filter((o) => o.reservation);
  // 要么被离线清理（无 task/无占位），要么搭好但必须有真实帐篷实体和物品 deployed=true，不能有无实体占位残留
  okAssert(!(a.task?.kind === 'build' && phantomRes.length === 0) || a.tentId, '不能遗留卡死的 build 任务');
  for (const o of phantomRes) okAssert(room.players.get(o.ownerId)?.task?.kind === 'build', `每个搭建占位必须对应真实 build 任务：${fmt(o)}`);
  if (a.tentId) okAssert(room.tents.has(a.tentId), '若完成搭建则场景帐篷实体存在');
  // 重连后能正常操作（收帐、移动、或过期清理后阶段有效）
  const recOk = room.reconnect(a, wallClock);
  okAssert(recOk === true || a.stage === 'expired', '宽限期内重连应恢复 connected');
  if (a.stage !== 'expired') {
    eq(a.connected, true);
    posMove(room, a, a.x + 0.4, a.z);
    if (a.tentId && a.task?.kind === 'build') advance(room, 7);
    const pk = act(room, a, { action: 'packTent' });
    if (a.tentId) okAssert(pk.ok || pk.reason.includes('请先'), `重连后可收帐或提示明确：${pk.reason || 'ok'}`);
  }
  // 宽限期过期后清理任务与队伍
  const { room: r2 } = makeRoom(Room, 'trek', { offline: false });
  const x = addPlayer(r2, 'x1', '过期者', 'balanced');
  place(x, camp1.x, camp1.z, heightAt); setWeatherPhase(r2, 'sunny', camp1); r2.simSec = 5;
  act(r2, x, { action: 'buildTent', confirm: true });
  r2.disconnect(x, 1000);
  let nowW = 1000;
  while (r2.simSec < 195 && x.stage !== 'expired') { nowW += 1000; r2.tick(nowW); }
  eq(x.stage, 'expired', '离线超过 180s 宽限期后 stage=expired');
  eq(r2.occupancy().filter((o) => o.ownerId === x.id).length, 0, '离线过期清理其搭建占位');
  eq(act(r2, x, { action: 'buildTent', confirm: true }).ok, false, '过期后不可再执行搭建');
});

h.check('B05-03', '不能在远离自身的坐标强行搭建，也不能伪造已有他人帐篷的进入权限', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'far', '远搭', 'balanced');
  place(a, -2665.5, 57.76, heightAt);
  const r = act(room, a, { action: 'buildTent', x: a.x + 60, z: a.z, confirm: true });
  okAssert(!r.ok && String(r.reason).includes('附近'), `超过自身 6 场景单位的搭建坐标被拒：${r.reason}`);
  // 非队友尝试 enterTent 他人帐篷被拒
  const { room: r2 } = makeRoom(Room, 'trek', { offline: false });
  const x = addPlayer(r2, 'x', '帐主', 'balanced'), y = addPlayer(r2, 'y', '路人', 'balanced');
  setWeatherPhase(r2, 'sunny', P.camps[0]);
  const t = buildInside(r2, x, P.camps[0]);
  place(y, t.x + 1, t.z, heightAt);
  const ry = act(r2, y, { action: 'enterTent' });
  okAssert(!ry.ok, `非队友直接 enterTent 被拒：${ry.reason}`);
  eq(r2.inTent(y), false, '非队友未获得遮蔽');
});

h.check('B06-01', '对照两类帐篷：风雪帐内高山帐篷比帐篷更保温、强风耐久损耗更慢', () => {
  const simTent = (tentId, seconds = 60) => {
    const inv = I.createInventory({ [tentId]: 1 }, 't');
    const p = { mode: 'trek', simSec: 0, inventory: inv, derived: C.derive(inv, 'trek'), needs: N.freshNeeds(), injuries: [], altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: null }, warningHold: {}, warmUntilSim: 0 };
    p.needs.temp = 34.2; // 从失温边缘开始回温
    for (let i = 0; i < seconds / 0.25; i++) N.stepNeeds(p, 0.25, { mode: C.MODES.trek, simSec: p.simSec += 0.25, storm: 0.9, night: true, alt: 3300, exposed: false, shelter: 'tent', inTent: true, sleeping: false });
    return p.needs.temp;
  };
  const tNorm = simTent('tent'), tAlp = simTent('alpineTent');
  okAssert(tAlp > tNorm, `高山帐篷帐内回温优于普通帐篷：普通=${tNorm.toFixed(3)}，高山=${tAlp.toFixed(3)}`);
  // 同风力下 wearPerSecond 高山减半
  const wNorm = Camp.wearPerSecond('tent', 1, '暴露山脊');
  const wAlp = Camp.wearPerSecond('alpineTent', 1, '暴露山脊');
  near(wAlp, wNorm * 0.5, 0.05, `高山帐篷强风损耗约为普通帐篷一半（${wNorm.toFixed(3)} vs ${wAlp.toFixed(3)} /s）`);
  // 庇护显著减损
  okAssert(Camp.wearPerSecond('tent', 1, '旧营地') < wNorm * 0.15, '旧营地庇护显著降低损耗');
});

h.check('B06-02', '对照两类睡袋与无睡袋、湿衣与干衣：保暖和睡眠恢复有差异', () => {
  const sleepSim = (bagId, wet) => {
    const inv = I.createInventory(bagId ? { [bagId]: 1 } : {}, 'b');
    const p = { mode: 'trek', simSec: 0, inventory: inv, derived: C.derive(inv, 'trek'), needs: N.freshNeeds(), injuries: [], altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: null }, warningHold: {}, warmUntilSim: 0 };
    p.needs.temp = 34.0; p.needs.energy = 40; p.needs.wet = wet;
    for (let i = 0; i < 180 / 0.25; i++) N.stepNeeds(p, 0.25, { mode: C.MODES.trek, simSec: p.simSec += 0.25, storm: 0.8, night: true, alt: 3300, exposed: false, shelter: 'tent', inTent: true, sleeping: true });
    return { temp: p.needs.temp, energy: p.needs.energy };
  };
  const none = sleepSim(null, 0), bag = sleepSim('bag', 0), downBag = sleepSim('downBag', 0);
  okAssert(downBag.temp > bag.temp && bag.temp > none.temp, `睡眠保暖 羽绒睡袋(${downBag.temp.toFixed(2)}) > 普通睡袋(${bag.temp.toFixed(2)}) > 无睡袋(${none.temp.toFixed(2)})`);
  okAssert(downBag.energy > bag.energy && bag.energy > none.energy, `睡眠精力恢复 羽绒(${downBag.energy.toFixed(1)}) > 普通(${bag.energy.toFixed(1)}) > 无(${none.energy.toFixed(1)})`);
  const dry = sleepSim('downBag', 0), wet = sleepSim('downBag', 0.8);
  okAssert(dry.temp > wet.temp && dry.energy > wet.energy, `湿冷削弱保暖与睡眠恢复：干衣 ${dry.temp.toFixed(2)}/${dry.energy.toFixed(1)} vs 湿衣 ${wet.temp.toFixed(2)}/${wet.energy.toFixed(1)}`);
});

h.check('B06-03', '连续进出帐篷 10 次：不抹掉伤势、不修复耐久、不免费补满需求或清空湿冷', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'cyc', '进出', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  const t = buildInside(room, p, camp1);
  N.addInjury(p, 'sprain', { cause: '测试扭伤' });
  p.needs.health = 70; p.needs.satiety = 50; p.needs.hydration = 50; p.needs.energy = 40;
  t.durability = 75;
  p.inventory.find((i) => i.id === 'tent').durability = 75;
  const food0 = invFood(p.inventory), water0 = invWaterServings(p.inventory), fuel0 = invFuel(p.inventory);
  for (let i = 0; i < 10; i++) {
    // 当前已在帐内，先离开再进
    if (room.inTent(p)) {
      const lr = act(room, p, { action: 'leaveTent' });
      okAssert(lr.ok, `第 ${i + 1} 次离帐成功`);
    }
    eq(room.inTent(p), false, '离帐后不在帐内');
    place(p, t.x + 1, t.z, heightAt);
    const er = act(room, p, { action: 'enterTent' });
    okAssert(er.ok && room.inTent(p), `第 ${i + 1} 次重新进帐成功：${er.reason || ''}`);
    advance(room, 0.5);
  }
  okAssert(p.injuries.some((i) => i.type === 'sprain' && !i.treated), '反复进出帐篷不能抹掉或治愈扭伤');
  okAssert(t.durability <= 75.001 && p.inventory.find((i) => i.id === 'tent').durability <= 75.001, '进出不恢复帐篷耐久');
  okAssert(p.needs.satiety <= 51 && p.needs.hydration <= 51, '进出帐篷不免费补满饱腹与水分');
  okAssert(invFood(p.inventory) === food0 && invWaterServings(p.inventory) === water0 && invFuel(p.inventory) === fuel0, '进出不复制也不偷扣食物水气');
  okAssert(p.needs.health < 71.5, '进出帐篷不会瞬间回满健康');
});

h.check('B07-01', '单人睡眠按实际模拟时间扣费；中途急缺水主动唤醒，未执行部分不扣费', () => {
  const { room } = makeRoom(Room, 'trek', { offline: true });
  const p = addPlayer(room, 'slp', '睡觉', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, p, camp1);
  p.needs.hydration = 1.0; // 很快降到 0 触发缺水唤醒
  p.needs.satiety = 80; p.needs.energy = 30; p.needs.temp = 36;
  let r = act(room, p, { action: 'sleep', hours: 4 });
  okAssert(r.ok, `启动 4 小时睡眠：${r.reason || ''}`);
  const dur = r.state.task.durationSec, sat0 = p.needs.satiety, hyd0 = p.needs.hydration;
  let sleptSec = 0;
  for (let i = 0; i < 400 && p.task; i++) { room.advanceSim(0.25); sleptSec += 0.25; }
  okAssert(p.task === null, '缺水唤醒后睡眠任务已结束（不在睡眠）');
  okAssert(sleptSec < dur - 5, `睡眠未完成全程即被唤醒：计划 ${dur}s，实睡 ${sleptSec}s`);
  okAssert(p.needs.hydration <= 0.05 && p.needs.hydration >= 0, `缺水达到临界即停（hydration=${p.needs.hydration.toFixed(4)}）`);
  // 按模拟时间扣费：只扣了实睡时段对应的食水（加上同一 advancePlayer 里的积分）
  const expectedSatietyLoss = (65 / C.MODES.trek.dayLen) * 0.4 * sleptSec;
  near(sat0 - p.needs.satiety, expectedSatietyLoss, 0.5, `按实际睡眠秒数扣除饱腹（实睡 ${sleptSec}s，理论消耗 ${expectedSatietyLoss.toFixed(2)}）`);
  okAssert(p.activity !== 'sleeping', '醒来后 activity 不再是 sleeping');
});

h.check('B07-02', '睡眠中帐篷耐久归零立即破裂唤醒、失去遮蔽并通知', () => {
  const { room, out } = makeRoom(Room, 'trek', { offline: true });
  const p = addPlayer(room, 'tkb', '破帐', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  const t = buildInside(room, p, camp1);
  const item = p.inventory.find((i) => i.id === 'tent');
  t.durability = 0.08; item.durability = 0.08;
  // 进入强风环境使磨损足以耗尽
  setWeatherPhase(room, 'storm', t);
  place(p, t.x, t.z, heightAt);
  const r = act(room, p, { action: 'sleep', hours: 4 });
  okAssert(r.ok, '在将破的帐篷里开始睡眠');
  advance(room, 25);
  okAssert(!room.tents.has(t.id) && p.tentId === null, '帐篷耐久归零后场景实体销毁、引用清空');
  okAssert(p.task === null && p.activity !== 'sleeping', '帐篷破裂唤醒玩家并终止睡眠');
  okAssert(!room.inTent(p), '破裂后不再享受帐篷遮蔽');
  const notices = out.filter((o) => o.m.t === 'notice' && String(o.m.text).includes('帐篷'));
  okAssert(notices.length >= 1, '玩家收到帐篷磨损/破裂文字通知');
});

h.check('B07-03', '多人房内只有一人睡眠：不允许单人跳过全房时钟，其他玩家时钟与倒地窗口不被跳过', () => {
  const { room } = makeRoom(Room, 'trek', { offline: false });
  const a = addPlayer(room, 'sa', '睡眠甲', 'balanced');
  const b = addPlayer(room, 'sb', '清醒乙', 'balanced');
  const c = addPlayer(room, 'sc', '倒地丙', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  place(b, camp1.x + 40, camp1.z, heightAt);
  place(c, camp1.x + 60, camp1.z, heightAt);
  buildInside(room, a, camp1);
  advance(room, 2);
  room.knockDown(c, 'lost');
  okAssert(!!c.down, '丙倒地（非致命原因 lost）');
  const sim0 = room.simSec, bAct0 = b.activitySec, cRemain0 = c.down.remainingSec;
  let r = act(room, a, { action: 'sleep', hours: 2 });
  okAssert(r.ok, '甲开始睡眠');
  const ff = room.fastForwardSleep(a, 3600);
  okAssert(!ff.ok, `联机房间禁止单人快进（返回 ${fmt(ff)}）`);
  eq(room.simSec, sim0, '拒绝快进后全房模拟时钟未跳变');
  eq(b.activitySec, bAct0, '乙的个人活动时钟未被快进改变');
  eq(c.down.remainingSec, cRemain0, '丙的倒地倒计时未被跳过');
  // 正常推进 5 模拟秒时，所有人一起按实际模拟时间推进，只有甲在睡觉
  advance(room, 5);
  near(room.simSec - sim0, 5, 1e-6, '全房只推进了实际模拟的 5 秒');
  near(b.activitySec - bAct0, 5, 1e-6, '乙正常活动了 5 秒');
  okAssert(c.down.remainingSec <= cRemain0 - 4.99, '丙的倒地倒计时按真实模拟时间流逝');
  okAssert(pTaskActive(a) && !pTaskActive(b), '只有甲处于睡眠任务');
  // 甲可随时主动起身（wake）
  const w = act(room, a, { action: 'wake' });
  okAssert(w.ok && a.task === null && a.activity !== 'sleeping', `多人房内睡眠可随时起身：${w.reason || ''}`);
});

function pTaskActive(p) { return p.task && p.task.kind === 'sleep'; }

h.check('B08-01', '帐内煮食：成功、主动中断、耗材不足、目标失效（离开帐篷）分别验证消耗与受益人一致', () => {
  const setup = () => {
    const { room, out } = makeRoom(Room, 'trek');
    const a = addPlayer(room, 'ca', '厨甲', 'balanced');
    const b = addPlayer(room, 'cb', '食乙', 'balanced');
    const camp1 = P.camps[0];
    setWeatherPhase(room, 'sunny', camp1);
    const t = buildInside(room, a, camp1);
    place(b, camp1.x + 2, camp1.z, heightAt);
    teamUp(room, a, b);
    act(room, a, { action: 'tent', targetId: b.id, targetRun: b.runId });
    act(room, b, { action: 'accept', inviteId: b.invite.id });
    okAssert(room.inTent(b), '乙进入同一顶帐篷');
    return { room, out, a, b, t };
  };
  // 1) 中断不扣材料
  {
    const { room, a, b } = setup();
    b.warmUntilSim = 0; b.needs.satiety = 40;
    const f0 = invFuel(a.inventory), fo0 = invFood(a.inventory), foB0 = invFood(b.inventory);
    const r = act(room, a, { action: 'cook', targetId: b.id });
    okAssert(r.ok, '为同帐乙启动煮食');
    advance(room, 10);
    const cc = act(room, a, { action: 'cancelAction' });
    okAssert(cc.ok, '中途取消煮食');
    eq(invFuel(a.inventory), f0, '中断煮食不扣燃气');
    eq(invFood(a.inventory), fo0, '中断煮食不扣甲的食物');
    eq(invFood(b.inventory), foB0, '中断煮食不扣乙的食物');
  }
  // 2) 耗材不足（燃气耗尽）拒绝且不扣食物
  {
    const { room, a } = setup();
    for (const f of a.inventory.filter((i) => i.id === 'fuel')) f.fuel = 0;
    const fo0 = invFood(a.inventory);
    const r = act(room, a, { action: 'cook' });
    okAssert(!r.ok && r.reason.includes('燃气'), `燃气耗尽拒绝煮食：${r.reason}`);
    eq(invFood(a.inventory), fo0, '燃气不足拒绝后不扣食物');
  }
  // 3) 受益人必须是同帐成员
  {
    const { room, a } = setup();
    const c = addPlayer(room, 'out-c', '帐外人', 'balanced');
    place(c, a.x + 2, a.z, heightAt);
    const r = act(room, a, { action: 'cook', targetId: c.id });
    okAssert(!r.ok, `不在帐内的人不能作为煮食受益人：${r.reason}`);
  }
  // 4) 受益人煮食中途离开帐篷 -> 动作应失效，不给已离帐者补热食、不扣已离帐者材料
  {
    const { room, a, b } = setup();
    b.warmUntilSim = 0; b.needs.satiety = 40;
    const satB0 = b.needs.satiety;
    const r = act(room, a, { action: 'cook', targetId: b.id });
    okAssert(r.ok, '开始为乙煮食');
    // 确认本任务食材来源
    const foodFromId = a.task.params.foodFromId;
    const fromPlayer = room.players.get(foodFromId);
    const foBefore = invFood(fromPlayer.inventory), fuel0 = invFuel(a.inventory);
    act(room, b, { action: 'leaveTent' });
    okAssert(!room.inTent(b), '乙已离开帐篷');
    advance(room, 30);
    const gaveMeal = b.warmUntilSim > room.simSec || b.needs.satiety > satB0 + 30;
    const deducted = invFood(fromPlayer.inventory) < foBefore || invFuel(a.inventory) < fuel0;
    okAssert(!gaveMeal && !deducted, `受益人已离帐仍完成热食结算：gaveMeal=${gaveMeal}（warmUntil=${b.warmUntilSim}, sim=${room.simSec}），deducted=${deducted}（扣自 ${foodFromId}），completeTask cook 仅检查操作者 ${loc('public/shared/room.js', '!this.inTent(p)')}`);
  }
});

h.check('B08-02', '帐内融雪：雪源前置、容量与耗气一致，失败不耗气；半格容量不能白拿水不扣气', () => {
  const setupMelt = () => {
    const { room, out } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'melt', '融雪', 'balanced');
    const camp1 = P.camps[0];
    room.simSec = 1680; // 2900m camp is cold enough for actual snowfall at this time
    setWeatherPhase(room, 'storm', camp1); // 雪天必有雪源
    buildInside(room, p, camp1);
    return { room, out, p };
  };
  // 正常 2 半份容量融雪成功：+2 半份、-1 格气
  {
    const { room, p } = setupMelt();
    act(room, p, { action: 'drink' });
    act(room, p, { action: 'drink' }); // 腾出 2 个半份容量（同一瓶喝完 2 半份？两次 drink 先喝同一瓶，共 -2）
    const cap = p.inventory.filter((i) => i.id === 'water').reduce((s, b) => s + Math.max(0, 2 - b.servings), 0);
    if (cap < 2) { // 保险：构造干净一瓶空 2 份
      for (const b of p.inventory.filter((i) => i.id === 'water')) b.servings = 2;
      p.inventory.filter((i) => i.id === 'water')[0].servings = 0;
    }
    const w0 = invWaterServings(p.inventory), f0 = invFuel(p.inventory), m0 = I.totalMass(p.inventory);
    let r = act(room, p, { action: 'melt' });
    okAssert(r.ok, `容量充足时融雪启动成功：${r.reason || ''}`);
    advance(room, 45);
    eq(invWaterServings(p.inventory) - w0, 2, '融雪产出 2 个半份（1 单位水）');
    eq(f0 - invFuel(p.inventory), 1, '融雪消耗 1 格燃气');
    okAssert(I.totalMass(p.inventory) <= 25000, '融雪后不超重');
  }
  for(const emptyDuringTask of [false,true]) {
    const {room,p}=setupMelt(),snow=S.WATER_BY_ID['w-snow'];
    place(p,snow.x,snow.z,heightAt);
    Object.assign(room.tents.get(p.tentId),{x:p.x,y:p.y,z:p.z});
    act(room,p,{action:'drink'});act(room,p,{action:'drink'});
    const gas=invFuel(p.inventory),water=invWaterServings(p.inventory);
    okAssert(act(room,p,{action:'melt'}).ok,'在具体雪窝开始融雪');
    if(emptyDuringTask)p.waterUsed[snow.id]=snow.capacityHalf;
    advance(room,45);
    eq(invWaterServings(p.inventory)-water,emptyDuringTask?0:2,'结算复核雪窝余量');
    eq(gas-invFuel(p.inventory),emptyDuringTask?0:1,'只在足量时耗气');
    eq(p.waterUsed[snow.id],emptyDuringTask?snow.capacityHalf:2,'与直接取雪共用个人账本');
  }
  {
    const { room } = makeRoom(Room, 'trek');
    const owner = addPlayer(room, 'owner', '帐主', 'balanced');
    const guest = addPlayer(room, 'guest', '队友', 'balanced');
    teamUp(room, owner, guest);
    const lake = S.WATER_BY_ID['w-lake'];
    const site = { x: lake.x - 1, z: lake.z + .6 };
    buildInside(room, owner, site);
    const doAction = (p, action, args = {}) => {
      const result = act(room, p, { action, ...args });
      assert.ok(result.ok, action + ' ' + result.reason);
    };
    const reenter = () => {
      doAction(owner, 'leaveTent');
      doAction(owner, 'enterTent');
      assert.equal(S.withinReach(owner, lake), false, '座位偏移确实超出雪窝操作面');
    };
    const melt = (p) => {
      doAction(p, 'drink');
      doAction(p, 'drink');
      const water = invWaterServings(p.inventory), gas = invFuel(owner.inventory);
      const used = p.waterUsed[lake.id] || 0;
      doAction(p, 'melt', { stoveOwnerId: owner.id });
      assert.equal(p.task.params.snowSource, lake.id);
      advance(room, p.task.remainingSec);
      assert.equal(invWaterServings(p.inventory), water + 2);
      assert.equal(invFuel(owner.inventory), gas - 1);
      assert.equal(p.waterUsed[lake.id], used + 2);
    };
    melt(owner);
    reenter();
    melt(owner);
    reenter();
    doAction(owner, 'drink');
    doAction(owner, 'drink');
    const gas = invFuel(owner.inventory), water = invWaterServings(owner.inventory);
    assert.equal(room.snowSource(owner), null);
    assert.equal(act(room, owner, { action: 'melt' }).ok, false);
    assert.equal(invFuel(owner.inventory), gas);
    assert.equal(invWaterServings(owner.inventory), water);
    place(guest, site.x, site.z, heightAt);
    const target = { targetId: guest.id, targetRun: guest.runId };
    doAction(owner, 'tent', target);
    doAction(guest, 'accept', { inviteId: guest.invite.id });
    doAction(owner, 'grantStove', target);
    const guestGas = invFuel(guest.inventory);
    melt(guest);
    assert.equal(invFuel(guest.inventory), guestGas);
    assert.equal(owner.waterUsed[lake.id], lake.capacityHalf);
    assert.equal(room.snowSource(owner), null);
  }
  // 无雪源拒绝：晴天低海拔非雪源处
  {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'nosnow', '无雪', 'balanced');
    const lowPt = M.WAYPOINTS[0]; // 塘口村，晴天无雪
    setWeatherPhase(room, 'sunny', lowPt);
    buildInside(room, p, lowPt);
    act(room, p, { action: 'drink' });
    const f0 = invFuel(p.inventory);
    const r = act(room, p, { action: 'melt' });
    okAssert(!r.ok || !room.hasSnow(p), `无雪源时拒绝融雪：${r.reason}`);
    eq(invFuel(p.inventory), f0, '无雪源拒绝不耗气');
  }
  // 只剩 1 个半份容量：不得白拿水不扣气
  {
    const { room, out } = setupMelt();
    const bottles = p_bottles(out, room);
    // 手工精确构造：一瓶 servings=1（剩 1 半份容量），其余全部满水，总瓶数>=2
    for (const b of room.players.get('melt').inventory.filter((i) => i.id === 'water')) b.servings = 2;
    room.players.get('melt').inventory.filter((i) => i.id === 'water')[0].servings = 1;
    C.recompute(room.players.get('melt'));
    const cap = room.players.get('melt').inventory.filter((i) => i.id === 'water').reduce((s, b) => s + Math.max(0, 2 - b.servings), 0);
    eq(cap, 1, '构造出仅剩 1 个半份容量');
    const p = room.players.get('melt');
    const w0 = invWaterServings(p.inventory), f0 = invFuel(p.inventory), st0 = p.stats.melt;
    const r = act(room, p, { action: 'melt' });
    const started = r.ok;
    if (started) advance(room, 45);
    const dw = invWaterServings(p.inventory) - w0, df = f0 - invFuel(p.inventory);
    const consistentSuccess = started && dw === 2 && df === 1 && p.stats.melt === st0 + 1;
    const cleanRefusalOrInterrupt = dw === 0 && df === 0 && p.stats.melt === st0 && (!started || !p.task);
    okAssert(consistentSuccess || cleanRefusalOrInterrupt,
      `融雪 1 半份容量结算不一致：started=${started}、水增量=${dw} 半份、气消耗=${df} 格、stats.melt 增量=${p.stats.melt - st0}（白得 ${dw} 半份水却不扣气）`,
    );
  }
});

function p_bottles(out, room) { return room.players.get('melt').inventory.filter((i) => i.id === 'water'); }

h.check('B08-03', '帐内烘干与治疗：耗材、受益人归属一致；急救包由谁发起/谁支付必须一致，失败不扣物资', () => {
  // 烘干成功与中断
  const setup = () => {
    const { room } = makeRoom(Room, 'trek');
    const a = addPlayer(room, 'pa', '操作甲', 'balanced');
    const b = addPlayer(room, 'pb', '患者乙', { food: 2 }); // 乙没有急救包 kit
    const camp1 = P.camps[0];
    setWeatherPhase(room, 'sunny', camp1);
    buildInside(room, a, camp1);
    place(b, camp1.x + 2, camp1.z, heightAt);
    teamUp(room, a, b);
    act(room, a, { action: 'tent', targetId: b.id, targetRun: b.runId });
    act(room, b, { action: 'accept', inviteId: b.invite.id });
    return { room, a, b };
  };
  {
    const { room, a } = setup();
    a.needs.wet = 0.8;
    const f0 = invFuel(a.inventory);
    const r = act(room, a, { action: 'dry' });
    okAssert(r.ok, '有炉具有气烘干启动成功');
    advance(room, 60);
    near(a.needs.wet, 0.35, 0.06, `烘干降低湿冷约 0.45（加上自然蒸发，实得 ${a.needs.wet.toFixed(3)}）`);
    eq(f0 - invFuel(a.inventory), 1, '烘干消耗 1 格气');
  }
  {
    const { room, a } = setup();
    a.needs.wet = 0.8;
    const f0 = invFuel(a.inventory);
    act(room, a, { action: 'dry' });
    advance(room, 15);
    act(room, a, { action: 'cancelAction' });
    eq(invFuel(a.inventory), f0, '烘干中途取消不扣气');
  }
  // 治疗自己：成功、前置拒绝（已治疗/无伤势）、耗材由本人出
  {
    const { room, a } = setup();
    N.addInjury(a, 'sprain', { cause: '测试' });
    const kits0 = invKits(a.inventory), id = a.injuries[0].id;
    let r = act(room, a, { action: 'treat', injuryId: id });
    okAssert(r.ok, `在帐内治疗自己扭伤启动成功：${r.reason || ''}`);
    advance(room, 25);
    okAssert(a.injuries[0].treated === true, '25 秒后扭伤被标记 treated');
    eq(kits0 - invKits(a.inventory), 1, '治疗自己消耗本人 1 个急救包');
    r = act(room, a, { action: 'treat', injuryId: id });
    okAssert(!r.ok && r.reason.includes('已经处理'), '重复治疗同一已处理伤势拒绝且不扣包');
  }
  // 治疗队友：患者乙没有 kit（0 个），施救者甲有 kit（1 个）——前置检查的是谁就必须扣谁的，绝不能检查甲的包去扣乙
  {
    const { room, a, b } = setup();
    eq(invKits(b.inventory), 0, '患者乙没有急救包');
    eq(invKits(a.inventory), 1, '施救者甲有 1 个急救包');
    N.addInjury(b, 'fracture', { cause: '测试骨折' });
    const kitsA0 = invKits(a.inventory), kitsB0 = invKits(b.inventory), kitsTotal0 = kitsA0 + kitsB0;
    const injId = b.injuries[0].id;
    const r = act(room, a, { action: 'treat', targetId: b.id, injuryId: injId });
    okAssert(r.ok, `前置检查通过了治疗启动（乙无包、甲有包，说明前置检查的是甲）：${r.reason || ''}`);
    advance(room, 25);
    const consumedTotal = kitsTotal0 - (invKits(a.inventory) + invKits(b.inventory));
    const consistent = b.injuries[0].treated === true && consumedTotal === 1;
    okAssert(consistent,
      `前置与扣费不一致：前置通过说明按施救者甲校验，但 25s 后 b.injuries.treated=${b.injuries[0].treated}，总消耗包数=${consumedTotal}，甲包变化=${invKits(a.inventory) - kitsA0}，乙包变化=${invKits(b.inventory) - kitsB0}（${loc('public/shared/room.js', "if (qtyOf(p.inventory, 'kit') < 1) return '需要 1 个急救包'")} vs needs.js treatInjury 内 consume(p.inventory,'kit')）`,
    );
  }
});

h.check('B08-取暖', '同帐取暖需要授权，占用炉具，中断不扣气，完成只让使用人回温', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'heater', '炉主', 'balanced');
  const b = addPlayer(room, 'guest', '访客', 'light');
  const camp = P.camps[0];
  setWeatherPhase(room, 'sunny', camp);
  teamUp(room, a, b);
  buildInside(room, a, camp);
  place(b, camp.x + 2, camp.z, heightAt);
  const target = { targetId: b.id, targetRun: b.runId };
  const warm = { action: 'warm', stoveOwnerId: a.id };
  b.needs.temp = 34;
  b.needs.wet = .8;
  okAssert(!act(room, b, warm).ok, '帐外不能取暖');
  okAssert(act(room, a, { action:'tent', ...target }).ok);
  okAssert(act(room, b, { action:'accept', inviteId:b.invite.id }).ok);
  okAssert(!act(room, b, warm).ok, '未授权不能借用');
  const gas = invFuel(a.inventory);
  const food = invFood(b.inventory);
  okAssert(act(room, a, { action:'grantStove', ...target }).ok);
  okAssert(act(room, b, warm).ok);
  okAssert(!act(room, a, { action:'cook' }).ok, '炉具占用期间不能同时煮食');
  advance(room, 15);
  okAssert(act(room, a, { action:'revokeStove', ...target }).ok);
  eq(b.task, null);
  okAssert(b.needs.temp < 34, '中断前湿衣仍散热');
  eq(invFuel(a.inventory), gas);
  okAssert(act(room, a, { action:'grantStove', ...target }).ok);
  const requestId = nextReq(b);
  okAssert(act(room, b, { ...warm, requestId }).ok);
  advance(room, 29.75);
  eq(invFuel(a.inventory), gas);
  const before = b.needs.temp;
  advance(room, .25);
  eq(b.task, null);
  near(b.needs.temp - before, 1.5, .01, '结算回温');
  okAssert(b.needs.wet > .75 && b.needs.satiety < 100 && b.needs.hydration < 100);
  eq(b.warmUntilSim, 0, '取暖独立于热食');
  eq(invFood(b.inventory), food);
  act(room, b, { ...warm, requestId });
  eq(invFuel(a.inventory), gas - 1);
  eq(b.task, null);
  const warmed = b.needs.temp;
  advance(room, 30);
  okAssert(b.needs.temp < warmed, '湿衣未干，炉火结束后继续降温');
});

h.check('B08-04', '无炉具时 cook/warm/melt/dry 均不可用；melt 瓶满拒绝；拔营有他人时需二次确认', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'ls', '无炉', 'light'); // light 无 stove
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, a, camp1);
  for (const k of ['cook', 'warm', 'melt', 'dry']) {
    const r = act(room, a, { action: k });
    okAssert(!r.ok && (r.reason.includes('炉具') || r.reason.includes('燃气')), `无炉具时 ${k} 拒绝：${r.reason}`);
    eq(a.task, null, `拒绝后无残留任务`);
  }
  // 瓶满融雪拒绝
  const f0 = invFuel(a.inventory);
  eq(act(room, a, { action: 'melt' }).ok, false, '水瓶满时融雪拒绝');
  // 帐内拔营无 task 后成功
  const p = act(room, a, { action: 'packTent' });
  okAssert(p.ok, `无其他成员时拔营成功：${p.reason || ''}`);
});

h.check('B09-01', '扭伤、骨折、冻伤：限制、治疗缓解与解除有区别，进入帐篷等待不能代替治疗', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'inj', '伤势', 'balanced');
  const camp1 = P.camps[0];
  setWeatherPhase(room, 'sunny', camp1);
  buildInside(room, p, camp1);
  const baseRestr = N.restrictions(p);

  // 扭伤
  const injS = N.addInjury(p, 'sprain', { cause: '崴脚' });
  const rSprain = N.restrictions(p);
  okAssert(rSprain.paceMul < baseRestr.paceMul * 0.8 && !rSprain.canSprint && !rSprain.canJump, `扭伤限制步速且禁疾行跳跃（paceMul=${rSprain.paceMul.toFixed(2)}）`);
  // 在帐篷里待 120 秒不治疗：不会治愈
  advance(room, 120);
  okAssert(!injS.treated && N.restrictions(p).paceMul < 0.8, '在帐篷里待 120 秒不能自动解除扭伤限制');
  N.treatInjury(p, injS.id);
  const rSprainT = N.restrictions(p);
  okAssert(injS.treated && rSprainT.paceMul > rSprain.paceMul && rSprainT.paceMul < 1, `扭伤急救后缓解但仍留有持续限制（0.72 -> ${rSprainT.paceMul.toFixed(2)}，未直接回 1）`);

  // 骨折
  const p2 = addPlayer(room, 'fx', '骨折', 'balanced');
  const baseFx = N.restrictions(p2).paceMul;
  const injF = N.addInjury(p2, 'fracture', { cause: '跌落骨折' });
  const rFx = N.restrictions(p2);
  okAssert(rFx.paceMul <= 0.31 && rFx.operationPenalty > 0.2 && !rFx.canSprint, `骨折严重限制步速和操作（paceMul=${rFx.paceMul.toFixed(2)}, op=${rFx.operationPenalty}）`);
  N.treatInjury(p2, injF.id);
  const rFxT = N.restrictions(p2);
  okAssert(rFxT.paceMul > rFx.paceMul && rFxT.paceMul < 0.8 && rFxT.operationPenalty > 0, '骨折急救固定后改善但仍明显受限');

  // 冻伤
  const p3 = addPlayer(room, 'fb', '冻伤', 'balanced');
  const injFb = N.addInjury(p3, 'frostbite', { cause: '严重冻伤' });
  const rFb = N.restrictions(p3);
  okAssert(rFb.operationPenalty >= 0.2 && rFb.staminaRecoveryMul < 0.6, '冻伤影响操作与体力恢复');
  N.treatInjury(p3, injFb.id);
  okAssert(N.restrictions(p3).operationPenalty < rFb.operationPenalty && N.restrictions(p3).operationPenalty > 0, '冻伤急救后缓解但不完全清零操作代价');

  // 四类伤势标签与 HUD 快照 restrictions 一致
  for (const type of ['sprain', 'fracture', 'frostbite']) okAssert(typeof N.injuryLabel(type) === 'string' && N.injuryLabel(type).length >= 2, `${type} 有中文标签`);
  const snap = snapshot(p, room);
  deepEq(snap.restrictions, N.restrictions(p), '快照中的 restrictions 与实际规则计算一致');
});

h.check('B09-02', '高反由累计攀升/高海拔/低精力触发分级与预警，降低海拔持续停留后逐级缓解且不锁死移动', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'alt', '高反', 'balanced');
  const high = M.byId.thunder;
  place(p, high.x, high.z, heightAt);
  const realAlt = M.worldYToAlt(heightAt(p.x, p.z));
  okAssert(realAlt >= 3400, '测试点海拔 >=3400m');
  p.altitude.lastAlt = 3100; p.altitude.cumAscent = 100; // 爬升后超过 180 累计阈值
  p.needs.energy = 60;
  const paceStart = N.restrictions(p).paceMul;
  const walkHigh = seconds => {
    for(let i=0; i < seconds * 4; i++){
      p.lastMoveSim = room.simSec;
      room.advanceSim(.25);
    }
  };
  walkHigh(125); // 连续移动，highSec 45 触发 1 级
  okAssert(p.altitude.level >= 1, `累计攀升+高海拔+低精力后触发 1 级高反（level=${p.altitude.level}, cumAscent=${p.altitude.cumAscent.toFixed(0)}）`);
  okAssert(p.needs.warnings.some((w) => w.key === 'altitude'), '高反进入预警列表');
  okAssert(N.restrictions(p).paceMul < paceStart && !p.down, '高反降低步速与操作反馈，但不锁死或立即倒地');
  const beforeRest = p.altitude.highSec;
  advance(room, 5);
  okAssert(p.altitude.highSec < beforeRest, '原地短歇降低高反累计时长');
  walkHigh(950); // 累计超过 420s 触发 3 级
  eq(p.altitude.level, 3, '高反可持续升级到 3 级');
  okAssert(!p.down && N.restrictions(p).canSprint !== undefined, '3 级高反仍不直接锁死或强制倒地');
  // 回撤到低海拔停留 60 秒以上逐级缓解
  const low = M.WAYPOINTS[0];
  place(p, low.x, low.z, heightAt);
  p.altitude.lastAlt = M.worldYToAlt(heightAt(p.x, p.z));
  advance(room, 65);
  okAssert(p.altitude.level <= 2, `回撤低海拔 65 秒后高反降级（当前 level=${p.altitude.level}）`);
  advance(room, 130);
  eq(p.altitude.level, 0, '持续在低海拔休整后高反清零');
});

h.check('A06-07', '转交燃气罐保持格数与罐数守恒（A05/A06 物资守恒补充）', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'fa', '燃气甲', { fuel: 2, food: 1 });
  const b = addPlayer(room, 'fb', '燃气乙', { fuel: 1 });
  place(a, 0, 0, heightAt); place(b, 1, 0, heightAt);
  room.simSec = 10; a.lastMoveSim = -10; b.lastMoveSim = -10;
  const totalFuel0 = invFuel(a.inventory) + invFuel(b.inventory);
  const canUid = a.inventory.find((i) => i.id === 'fuel').uid;
  const r = act(room, a, { action: 'transfer', targetId: b.id, targetRun: b.runId, uid: canUid, qty: 1 });
  okAssert(r.ok, `转交一罐燃气成功：${r.reason || ''}`);
  const totalFuelAfter = invFuel(a.inventory) + invFuel(b.inventory);
  eq(totalFuelAfter, totalFuel0, `转交前后全房燃气格数守恒（转前 ${totalFuel0} 格，转后 ${totalFuelAfter} 格；乙现有 fuel 堆=${fmt(b.inventory.filter((i) => i.id === 'fuel').map((i) => ({ qty: i.qty, fuel: i.fuel })))}）`);
});

// ============================================================================
// 救援竞争、撤离、倒地、主线结局与终局一致性（M3 / D01–D04 纯规则部分 / C07 纯规则部分）
// ============================================================================
h.group('R', '救援竞争、卫星撤离与结局裁决（关联 A06、C07、D01–D03）');

h.check('R-01', '倒地窗口（沉浸 90s / 极境 60s）：期间冻结移动与交易；非致命 lost 超时判失联 lost，明确致命原因判 died', () => {
  eq(C.MODES.trek.downSec, 90, '沉浸倒地窗口 90s');
  eq(C.MODES.extreme.downSec, 60, '极境倒地窗口 60s');
  {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'lost1', '失联者', 'balanced');
    place(p, 0, 0, heightAt);
    room.knockDown(p, 'lost');
    eq(p.stage, 'down', '倒地进入 down 阶段');
    okAssert(!room.pos(p, { runId: p.runId, x: 5, z: 5, y: heightAt(5, 5) }, 9999), '倒地期间 pos 移动被拒');
    okAssert(!act(room, p, { action: 'eat' }).ok, '倒地期间进食交易被拒');
    advance(room, 89.75);
    okAssert(!!p.down && p.outcome === null, '89.75s 时尚未超时结算');
    advance(room, 0.5);
    eq(p.outcome, 'lost', 'lost 原因倒地超时判失联 lost');
    eq(p.stage, 'ended', '失联后进入 ended');
  }
  {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'die1', '失温者', 'balanced');
    room.knockDown(p, 'hypothermia');
    advance(room, 90.25);
    eq(p.outcome, 'died', '严重失温倒地超时判遇难 died');
    okAssert(String(p.result.reason).includes('失温'), `结算原因记录死因：${p.result.reason}`);
    eq(room.memorials.length, 1, '明确遇难生成 1 处纪念点');
    eq(room.entries.length, 0, '遇难不进入穿越名录');
  }
});

h.check('R-02', '漫游倒地超时由救援送回最近营地，不进入 died/lost 终局、不生成纪念点', () => {
  const { room } = makeRoom(Room, 'roam', { offline: false });
  const p = addPlayer(room, 'rm', '漫游', 'balanced');
  const w1 = M.WAYPOINTS[1];
  place(p, w1.x, w1.z, heightAt);
  p.progress.visited = [0, 1]; p.progress.seen = [0, 1];
  room.simSec = 10;
  okAssert(act(room, p, { action: 'fall' }).ok, '漫游模拟重摔');
  okAssert(!!p.down, '漫游也可先倒地');
  eq(p.down.remainingSec, C.MODES.roam.downSec, '漫游倒地窗口为模式设定值');
  advance(room, C.MODES.roam.downSec + 0.5);
  eq(p.stage, 'active', '漫游救援送回后仍为 active');
  eq(p.outcome, null, '漫游救援送回不产生终局');
  okAssert(p.needs.health >= 70, '漫游送回恢复可行动健康');
  near(Math.hypot(p.x - w1.x, p.z - w1.z), 0, 1, '送回到最近已访问航点附近');
  eq(room.memorials.length, 0, '漫游送回不留遇难者纪念点');
  const { room: rTr } = makeRoom(Room, 'trek', { offline: false });
  const q = addPlayer(rTr, 'q', '沉浸', 'balanced');
  okAssert(!act(rTr, q, { action: 'return' }).ok, '沉浸旧 return 入口拒绝免费送回');
  const { room: rRo } = makeRoom(Room, 'roam', { offline: false });
  const z = addPlayer(rRo, 'z', '漫游2', 'balanced');
  okAssert(act(rRo, z, { action: 'return' }).ok, '漫游旧 return 入口保留送回');
});

h.check('R-03', '卫星通信器：二次确认、一次消耗、撤离 30s 后 evacuated；受理前被救起不扣，受理后锁定不可再被抢救', () => {
  {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'ev0', '撤离0', 'light');
    okAssert(!act(room, p, { action: 'callEvac', confirm: false }).ok, '缺少二次确认不能发起撤离');
    okAssert(!p.inventory.find((i) => i.id === 'sat').used, '未确认不消耗通信器');
  }
  {
    const { room } = makeRoom(Room, 'trek');
    const a = addPlayer(room, 'ea', '救者甲', 'balanced');
    const b = addPlayer(room, 'eb', '倒地乙', 'balanced');
    const c = addPlayer(room, 'ec', '通信丙', 'light'); // light 有 sat
    place(b, 0, 0, heightAt); place(a, 1, 0, heightAt); place(c, 2, 0, heightAt);
    room.simSec = 10;
    room.knockDown(b, 'health');
    const downId = b.down.id;
    okAssert(act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId }).ok, '甲先将乙救起');
    okAssert(!act(room, c, { action: 'callEvac', targetId: b.id, targetRun: b.runId, confirm: true }).ok, '目标已非倒地状态，拒绝为其撤离');
    okAssert(!c.inventory.find((i) => i.id === 'sat').used, '受理前目标已被救起则不扣通信器');
  }
  {
    const { room } = makeRoom(Room, 'trek');
    const a = addPlayer(room, 'ea', '救者甲', 'balanced');
    const b = addPlayer(room, 'eb', '倒地乙', 'balanced');
    const c = addPlayer(room, 'ec', '通信丙', 'light');
    place(b, 0, 0, heightAt); place(a, 1, 0, heightAt); place(c, 2, 0, heightAt);
    room.simSec = 10;
    room.knockDown(b, 'health');
    const downId = b.down.id;
    const kitsA0 = invKits(a.inventory);
    let r = act(room, c, { action: 'callEvac', targetId: b.id, targetRun: b.runId, confirm: true });
    okAssert(r.ok, `卫星撤离受理成功：${r.reason || ''}`);
    okAssert(!!b.evac && b.evac.remainingSec === 30, '目标进入 30s 撤离倒计时');
    eq(c.inventory.find((i) => i.id === 'sat').used, true, '通信器受理后立即消耗 1 次');
    const rRes = act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId });
    okAssert(!rRes.ok && rRes.reason.includes('撤离'), `撤离锁定期间近身施救被拒：${rRes.reason}`);
    eq(invKits(a.inventory), kitsA0, '失败施救方不扣急救包');
    okAssert(!act(room, c, { action: 'callEvac', targetId: b.id, targetRun: b.runId, confirm: true }).ok, '已使用的通信器不可再用');
    advance(room, 29.75);
    okAssert(b.outcome === null && b.evac.remainingSec > 0, '撤离完成前仍在途中');
    advance(room, 0.5);
    eq(b.outcome, 'evacuated', '撤离完成进入 evacuated 结局');
    eq(b.stage, 'ended');
    eq(room.entries.length, 0, '撤离不进入平安穿越名录');
    eq(room.memorials.length, 0, '撤离不生成遇难纪念点');
  }
  {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'satOwner', '卫星持有者', 'light');
    const b = addPlayer(room, 'farB', '远方倒地', 'balanced');
    place(p, 0, 0, heightAt); place(b, 30, 0, heightAt);
    room.knockDown(b, 'health');
    okAssert(!act(room, p, { action: 'callEvac', targetId: b.id, targetRun: b.runId, confirm: true }).ok, '超过 20 场景单位不可为远处倒地队友请求撤离');
    okAssert(!p.inventory.find((i) => i.id === 'sat').used, '距离超限拒绝不消耗卫星通信器');
  }
});

h.check('R-04', '救援者需急救包与距离 <14：救回保留伤势并给短暂保护、不刷满健康/体力，双方日志一致', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'rh', '施救人', 'balanced');
  const b = addPlayer(room, 'rt', '获救者', 'balanced');
  // 找一处水平相距 13.9 且高差 <=6 的平缓营地位置
  const c0 = P.camps[0];
  let pair = null;
  for (let ang = 0; ang < 36; ang++) {
    const rad = (ang * Math.PI * 2) / 36;
    const bx = c0.x + Math.cos(rad) * 13.9, bz = c0.z + Math.sin(rad) * 13.9;
    if (Math.abs(heightAt(c0.x, c0.z) - heightAt(bx, bz)) <= 5.5) { pair = { bx, bz }; break; }
  }
  okAssert(!!pair, '营地附近存在 13.9 距离高差 <=5.5m 的测试点');
  place(a, c0.x, c0.z, heightAt); place(b, pair.bx, pair.bz, heightAt);
  N.addInjury(b, 'fracture', { cause: '摔伤' });
  room.knockDown(b, 'hypothermia');
  b.needs.health = 5; b.needs.temp = 29.8;
  const r = act(room, a, { action: 'rescue', targetId: b.id, targetRun: b.runId, downId: b.down.id });
  okAssert(r.ok, `距离 13.9 且高差允许时施救成功：${r.reason || ''}`);
  eq(b.stage, 'active');
  okAssert(b.needs.health >= 38 && b.needs.health < 60, `救回恢复有限健康（实得 ${b.needs.health.toFixed(1)}，未瞬间回满）`);
  okAssert(b.protectionUntilSim > room.simSec, '救回提供短暂保护窗口');
  okAssert(b.injuries.some((i) => i.type === 'fracture' && !i.treated), '骨折伤势保留、未被施救清伤');
  okAssert(a.rescueLog.some((l) => l.kind === 'rescuedOther') && b.rescueLog.some((l) => l.kind === 'teammate'), '双方救援记录分别登记施救与获救');
  okAssert(a.stats.rescueOthers === 1 && b.stats.lifted === 1, '救援统计递增');
});

function passThrough(room, p, last = 'exit') {
  for (const id of P.GATES) {
    const w = M.byId[id];
    place(p, w.x, w.z, heightAt);
    room.simSec += 10; p.activitySec += 10;
    P.visit(p.progress, p, room.dayAt());
    eq(p.progress.passed.at(-1), id, '按顺序登记 ' + w.name);
    if (id === last) return;
  }
  throw Error('unknown stop ' + last);
}
h.check('R-05', '跳站、只登顶、只到湖边均被拒，站内手动报平安且只生成一条成绩', () => {
  for (const id of ['lake', 'exit']) {
    const { room } = makeRoom(Room, 'roam', { offline: true });
    const p = addPlayer(room, 'cheat', '跳关', 'balanced');
    const w = M.byId[id];
    place(p, w.x, w.z, heightAt);
    P.visit(p.progress, p, room.dayAt());
    okAssert(!act(room, p, { action: 'finish' }).ok, '跳前置航点直接抵达被拒');
    eq(p.outcome, null, '非法完赛不写 outcome');
    eq(room.entries.length, 0, '非法完赛不进名录');
  }
  for (const [where, stage] of [['lake','summit'], ['summit','descent'], ['forest','exit']]) {
    const { room } = makeRoom(Room, 'roam', { offline: true });
    const p = addPlayer(room, 'part', '半程', 'balanced');
    passThrough(room, p, where);
    eq(p.progress.stage, stage, where + ' 所在阶段');
    okAssert(!act(room, p, { action: 'finish' }).ok, '未到站不能结算');
    eq(p.outcome, null);
  }
  const { room } = makeRoom(Room, 'roam', { offline: true });
  const p = addPlayer(room, 'legit', '合法', 'balanced');
  passThrough(room, p);
  eq(p.progress.stage,'station');
  okAssert(P.canFinish(p.progress, p) && !p.outcome, '到站必须先手动报平安');
  const r1 = act(room, p, { action: 'finish' });
  okAssert(r1.ok && p.outcome === 'home' && p.stage === 'ended', '合法到达结算 home');
  eq(room.entries.length, 1, '名录恰好 1 条');
  const r2 = act(room, p, { action: 'finish' });
  okAssert(r2.ok && r2.alreadyFinished && room.entries.length === 1, '重试回执幂等且不重复入名录');
  okAssert(!room.pos(p, { runId: p.runId, x: p.x + 5, z: p.z, y: p.y }, nextWall()), '终局后移动实体被拒');
  okAssert(!act(room, p, { action: 'withdraw', confirm: true }).ok, '终局后不能再用主动下撤覆盖结局');
});

function pArrive(room, p) {
  passThrough(room, p);
  const r = act(room, p, { action: 'finish' });
  okAssert(r.ok, '组队后到达结算成功：' + (r.reason || ''));
}

h.check('R-06', '团队结局准确性：并非任何双结局都算平安；全平安=到达/主动下撤/救援撤离，队友中退不误发全员平安', () => {
  function pairOutcome(o1, o2) {
    const { room } = makeRoom(Room, 'trek', { offline: false });
    const a = addPlayer(room, 'ta', '甲', 'balanced'), b = addPlayer(room, 'tb', '乙', 'balanced');
    teamUp(room, a, b);
    const put = (p, o) => {
      if (o === 'died') { room.knockDown(p, 'health'); advance(room, 90.5); return; }
      if (o === 'lost') { room.knockDown(p, 'lost'); advance(room, 90.5); return; }
      if (o === 'evacuated') { p.inventory.push({ uid: 'satx' + p.id, id: 'sat', ownerId: p.id, qty: 1 }); C.recompute(p); act(room, p, { action: 'callEvac', confirm: true }); advance(room, 30.5); return; }
      act(room, p, { action: 'withdraw', confirm: true });
    };
    if (o1 === 'home' && o2 !== 'home') {
      put(b, o2);
      pArrive(room, a);
    } else if (o1 === 'home' && o2 === 'home') {
      pArrive(room, a);
      pArrive(room, b);
    } else {
      put(a, o1);
      put(b, o2);
    }
    return { aStatus: a.result?.teamStatus, bStatus: b.result?.teamStatus, aSafe: a.stats.safe, bSafe: b.stats.safe, aOut: a.outcome, bOut: b.outcome };
  }
  for (const bad of ['died', 'lost']) {
    const r = pairOutcome('home', bad);
    eq(r.aOut, 'home');
    okAssert(r.aStatus === '独自抵达', `home + ${bad} 状态应为“独自抵达”，实得 ${r.aStatus}`);
    eq(r.aSafe, false, '存在未平安队友时 safe=false');
  }
  const bothHome = pairOutcome('home', 'home');
  eq(bothHome.aStatus, '全员穿越', '两人均到达为全员穿越');
  okAssert(bothHome.aSafe && bothHome.bSafe, '全员穿越记 safe=true');
  const homeWithdraw = pairOutcome('home', 'withdraw');
  eq(homeWithdraw.aStatus, '全员平安', '到达 + 主动下撤 为全员平安');
  {
    const { room } = makeRoom(Room, 'trek', { offline: false });
    const a = addPlayer(room, 'la', '离队甲', 'balanced'), b = addPlayer(room, 'lb', '离队乙', 'balanced');
    teamUp(room, a, b);
    act(room, a, { action: 'leaveTeam' });
    eq(a.team, null); eq(b.team, null, '离队解散队伍');
    pArrive(room, b);
    eq(b.result.teamStatus, null, '离队后单人结局不写团队全员状态');
  }
});

h.check('R-07', '死亡纪念点生命周期：每局遇难最多一处、匿名且不含私人库存、失联/主动下撤不留、本人重开不重复生成', () => {
  const { room } = makeRoom(Room, 'trek', { offline: false });
  const p = addPlayer(room, 'm', '遇难者', 'balanced');
  place(p, 100, 100, heightAt);
  room.knockDown(p, 'health');
  advance(room, 90.5);
  eq(p.outcome, 'died');
  eq(room.memorials.length, 1, '遇难生成 1 处纪念点');
  const m0 = room.memorials[0];
  okAssert(m0.anonymous === true && m0.runId === p.runId, '纪念点匿名且绑定 runId');
  const mStr = JSON.stringify(m0);
  okAssert(!mStr.includes('inventory') && !mStr.includes('receipt') && !mStr.includes('token'), '公开纪念点不包含私人库存/凭据字段');
  room.createMemorial(p, {});
  eq(room.memorials.length, 1, '同一 runId 重复触发纪念不重复生成');
  const { room: r2 } = makeRoom(Room, 'trek');
  const q = addPlayer(r2, 'w', '下撤者', 'balanced');
  act(r2, q, { action: 'withdraw', confirm: true });
  eq(q.outcome, 'withdraw');
  eq(r2.memorials.length, 0, '主动下撤不生成遇难纪念点');
  eq(r2.drops.length, 0, '下撤不丢弃可拾取复制库存');
});

// ============================================================================
// D05–D06 存档恢复、损坏备份、存储不可用与旧回执
// ============================================================================
h.group('D', '存档恢复与损坏备份（D05–D06 纯规则层）');

function makeSavesReady(room, p) {
  posMove(room, p, p.x + 0.15, p.z);
}

h.check('D05-01', '新出发未做任何动作的干净状态导出存档可通过 wrapSave/parseSave 校验（不得含非有限数）', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'clean', '干净档', 'balanced');
  const payload = room.exportSave(p);
  const infinPaths = [];
  (function scan(v, kPath) {
    if (typeof v === 'number' && !Number.isFinite(v)) infinPaths.push(`${kPath}=${v}`);
    else if (v && typeof v === 'object') for (const [k, val] of Object.entries(v)) scan(val, `${kPath}.${k}`);
  })(payload, 'payload');
  okAssert(infinPaths.length === 0, `exportSave 含非有限数字：${infinPaths.join(', ')}（${loc('public/shared/room.js', 'for (const k of SAVE_FIELDS)')} / ${loc('public/shared/needs.js', 'lastMealAt')}）`);
  const wrapped = Saves.wrapSave(payload);
  const parsed = Saves.parseSave(wrapped, { mode: 'trek' });
  eq(parsed.player.runId, p.runId);
});

h.check('D05-02', '交易后保存：时间、天气、坐标、朝向、进度、物品余量、伤势、事件/资源点状态恢复一致，连读两次一致', () => {
  const { room } = makeRoom(Room, 'trek', { seed: 263 });
  const p = addPlayer(room, 's1', '存档甲', 'balanced');
  const c1 = M.byId.camp2900;
  place(p, c1.x, c1.z, heightAt);
  room.simSec = 37; p.ry = 1.77;
  makeSavesReady(room, p);
  okAssert(act(room, p, { action: 'drink' }).ok, '存档前喝水');
  okAssert(act(room, p, { action: 'eat' }).ok, '存档前吃饭');
  N.addInjury(p, 'sprain', { cause: '路滑扭伤' });
  const src = S.WATER_SOURCES[0];
  place(p, src.x, src.z, heightAt);
  p.ry = 1.77;
  act(room, p, { action: 'drink' });
  okAssert(act(room, p, { action: 'fillWater', sourceId: src.id }).ok, '在 2900 泉眼补水');
  room.simSec = 42.25;

  const storage = memoryStorage();
  const store = new Saves.SaveStore(storage, { now: () => 1700000000000 });
  const saveRes = store.save('trek', room.exportSave(p));
  okAssert(saveRes.ok, `SaveStore.save 成功：${saveRes.error || ''}`);

  const load1 = store.load('trek'), load2 = store.load('trek');
  okAssert(load1.ok && load2.ok && !load1.recoveredFromBackup, '主档连续读取两次均成功');

  const r1 = Room.restore(load1.payload, () => {}, 1800000000000, { offline: true });
  const r2 = Room.restore(load2.payload, () => {}, 1800000005000, { offline: true });
  const snap = (r, pl) => snapshot(pl, r);
  const s0 = snap(room, p), sA = snap(r1.room, r1.player);
  eq(r1.room.simSec, room.simSec, '恢复房间模拟时钟');
  eq(r2.room.simSec, room.simSec, '第二次恢复模拟时钟不因两次读取间隔漂移');
  eq(r1.player.ry, p.ry, '朝向恢复');
  near(r1.player.x, p.x, 1e-9, 'x 坐标恢复'); near(r1.player.z, p.z, 1e-9, 'z 坐标恢复');
  deepEq(r1.room.front, room.front, '天气 front 状态恢复');
  eq(sA.weather.phase, s0.weather.phase, '天气相位恢复');
  eq(sA.weather.remainSec, s0.weather.remainSec, '天气剩余秒数一致');
  eq(JSON.stringify(sA.inventory), JSON.stringify(s0.inventory), '库存实例、半份水、余气、耐久完全一致');
  eq(invWaterServings(r1.player.inventory), invWaterServings(p.inventory), '半份水余量一致');
  deepEq(sA.waterUsed, s0.waterUsed, '水源个人取水记账恢复');
  eq(invFood(sA.inventory), invFood(s0.inventory), '自备干粮余量恢复');
  deepEq(sA.progress, s0.progress, '主线进度恢复');
  eq(sA.injuries.length, s0.injuries.length, '伤势数量恢复');
  eq(sA.injuries[0].type, 'sprain', '扭伤类型保留');
  for (const k of ['health', 'stamina', 'satiety', 'hydration', 'energy', 'temp', 'wet']) near(sA.needs[k], s0.needs[k], 1e-6, `needs.${k} 恢复一致`);
  eq(sA.decisions.length, s0.decisions.length, '决策事件记录恢复');
});

h.check('D05-03', '搭建中保存再恢复：剩余搭建时间与占位一致，继续推进到完成且不重复扣物/复制帐篷', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'sb', '搭建存档', 'balanced');
  const c1 = P.camps[0];
  place(p, c1.x, c1.z, heightAt);
  setWeatherPhase(room, 'sunny', c1);
  room.simSec = 10;
  okAssert(act(room, p, { action: 'buildTent', confirm: true }).ok, '开始搭建');
  advance(room, 2.5);
  const payload = room.exportSave(p);
  Saves.parseSave(Saves.wrapSave(payload));
  const { room: r2, player: p2 } = Room.restore(payload, () => {}, 999999, { offline: true });
  eq(r2.simSec, 12.5, '恢复模拟时钟精确');
  okAssert(p2.task?.kind === 'build', '恢复时仍处于 build 任务');
  near(p2.task.remainingSec, 3.5, 1e-6, '恢复搭建剩余时间（避免把旧系统时间当截止点）');
  eq(r2.tents.size, 0, '恢复瞬间尚未生成完成帐篷');
  advance(r2, 3.5);
  eq(r2.tents.size, 1, '恢复后继续 3.5s 恰好搭好 1 顶帐篷');
  okAssert(p2.tentId && !room.inTent(p2) && r2.inTent(p2), '恢复玩家进入搭好的帐篷');
  const tentsInInv = p2.inventory.filter((i) => i.id === 'tent');
  eq(tentsInInv.length, 1, '背包里仍只有 1 件帐篷实例');
  eq(tentsInInv[0].deployed, true, '帐篷实例标记 deployed');
  advance(room, 1); advance(r2, 1);
  eq(r2.tents.size, 1, '不会复制出第二顶帐篷');
});

h.check('D05-04', '帐内睡眠中保存再恢复：不跳过睡眠代价，继续睡眠推进天气/需求，剩余秒数正确', () => {
  const { room } = makeRoom(Room, 'trek', { offline: true });
  const p = addPlayer(room, 'sl', '睡档', 'balanced');
  const c1 = P.camps[0];
  setWeatherPhase(room, 'sunny', c1);
  buildInside(room, p, c1);
  p.needs.energy = 40;
  makeSavesReady(room, p);
  okAssert(act(room, p, { action: 'sleep', hours: 2 }).ok, '开始 2 小时睡眠');
  const dur = p.task.durationSec;
  advance(room, 30);
  const payload = room.exportSave(p);
  const { room: r2, player: p2 } = Room.restore(payload, () => {}, 5555555, { offline: true });
  okAssert(p2.task?.kind === 'sleep' && nearVal(p2.task.remainingSec, dur - 30, 1e-5), `恢复剩余睡眠秒数 ${p2.task?.remainingSec}（期望 ${dur - 30}）`);
  okAssert(r2.inTent(p2), '恢复后仍在帐内占用占位');
  const hydBefore = p2.needs.hydration;
  advance(room, dur - 30); advance(r2, dur - 30);
  eq(p2.task, null, '恢复后按剩余时间完成睡眠');
  okAssert(p2.needs.hydration < hydBefore, `恢复后的睡眠仍持续消耗水分（${hydBefore.toFixed(2)} -> ${p2.needs.hydration.toFixed(2)}）`);
  near(p2.needs.energy, p.needs.energy, 1e-4, '恢复后与原房间同步睡眠，精力恢复一致');
  near(p2.needs.temp, p.needs.temp, 1e-4, '恢复后与原房间同步睡眠，体温变化一致');
  near([...r2.tents.values()][0].durability, [...room.tents.values()][0].durability, 1e-4, '恢复后帐篷同步磨损');
});

function nearVal(a, b, tol) { return Math.abs(a - b) <= tol; }

h.check('D05-05', '倒地时保存再恢复：倒地编号、剩余倒计时与原因保持，恢复后继续推进到确定结局；终局不能靠读档回滚', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'd1', '倒地存档', 'balanced');
  place(p, -100, 200, heightAt);
  room.knockDown(p, 'hypothermia');
  advance(room, 20);
  const payload = room.exportSave(p);
  const { room: r2, player: p2 } = Room.restore(payload, () => {}, 777777, { offline: true });
  eq(p2.stage, 'down');
  okAssert(!!p2.down, '恢复后仍为倒地');
  eq(p2.down.id, p.down.id, '倒地编号一致');
  near(p2.down.remainingSec, p.down.remainingSec, 1e-6, `倒地剩余时间一致（${p2.down.remainingSec} vs ${p.down.remainingSec}）`);
  eq(p2.down.cause, 'hypothermia', '倒地原因一致');
  okAssert(!act(r2, p2, { action: 'eat' }).ok, '恢复倒地状态后不能靠吃/喝跳过倒地');
  advance(r2, 70.5);
  eq(p2.outcome, 'died', '倒地无人救援按原原因超时遇难');
  const { room: r3, player: p3 } = Room.restore(r2.exportSave(p2), () => {}, 888888, { offline: true });
  eq(p3.stage, 'ended'); eq(p3.outcome, 'died');
  okAssert(!r3.pos(p3, { runId: p3.runId, x: p3.x + 5, z: p3.z, y: p3.y }, Date.now()), '终局恢复后仍拒绝移动');
});

h.check('D05-06', '关档暂停不耗资源：保存后现实中放置很久再恢复，离线间隔本身不扣食水', () => {
  const { room } = makeRoom(Room, 'trek', { offline: true });
  const p = addPlayer(room, 'pause', '离线暂停', 'balanced');
  place(p, P.camps[0].x, P.camps[0].z, heightAt);
  advance(room, 10);
  const hyd0 = p.needs.hydration, sat0 = p.needs.satiety;
  const payload = room.exportSave(p);
  const { player: p2 } = Room.restore(payload, () => {}, 999999999999, { offline: true });
  eq(p2.needs.hydration, hyd0, '恢复瞬间水分与保存时完全一致');
  eq(p2.needs.satiety, sat0, '恢复瞬间饱腹与保存时完全一致');
});

h.check('D05-07', '恢复后旧回执/过期请求序号不重复生效，新请求序号可续接', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'rq', '回执恢复', 'balanced');
  const reqId = nextReq(p);
  const r1 = act(room, p, { action: 'eat', requestId: reqId });
  okAssert(r1.ok, `保存前请求 ${reqId} 成功：${r1.reason || ''}`);
  const payload = room.exportSave(p);
  const { room: r2, player: p2 } = Room.restore(payload, () => {}, Date.now(), { offline: true });
  const beforeInv = JSON.stringify(p2.inventory);
  const rep1 = act(r2, p2, { action: 'eat', requestId: reqId });
  okAssert(!rep1.ok, `恢复后重发旧 requestId=${reqId} 应被拒（过期）`);
  eq(JSON.stringify(p2.inventory), beforeInv, `恢复后重发旧 requestId=${reqId} 不重复扣物资`);
  const nextId = (p2.maxRequest || 0) + 1;
  const rNext = act(r2, p2, { action: 'drink', requestId: nextId });
  okAssert(rNext.ok, `恢复后使用 maxRequest+1=${nextId} 的新请求正常受理：${rNext.reason || ''}`);
});

h.check('D06-01', 'SaveStore 主档 + 有效备份轮换：第二次保存后第一次有效档成为备份，主档损坏自动回退备份并修复主档', () => {
  const storage = memoryStorage();
  const store = new Saves.SaveStore(storage, { now: () => 1000 });
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'bak', '备份', 'balanced');
  const payload1 = room.exportSave(p);
  payload1.room.simSec = 11; payload1.player.needs = { ...p.needs, satiety: 88 };
  let s1 = store.save('trek', payload1);
  okAssert(s1.ok, '第一次保存成功');
  room.simSec = 25; p.needs.satiety = 77;
  const payload2 = room.exportSave(p);
  payload2.room.simSec = 25;
  okAssert(store.save('trek', payload2).ok, '第二次保存成功');
  const bakRaw = JSON.parse(storage.getItem(Saves.backupKey('trek')));
  eq(bakRaw.payload.room.simSec, 11, '备份是上一份有效档（simSec=11）');
  storage.setItem(Saves.saveKey('trek'), '{不是合法json');
  const load = store.load('trek');
  okAssert(load.ok && load.source === 'backup' && load.recoveredFromBackup === true, '主档损坏时回退备份');
  eq(load.payload.room.simSec, 11, '恢复的是备份有效内容（不凭缺省值重发物资）');
  eq(load.primaryError !== null, true, '向调用方说明主档损坏原因 primaryError');
  const restoredPrimary = Saves.parseSave(storage.getItem(Saves.saveKey('trek')));
  eq(restoredPrimary.room.simSec, 11, '主档已被修复');
  okAssert(!!storage.getItem(Saves.backupKey('trek')), '备份仍然保留未被删除');
});

h.check('D06-02', '错版本（saveVersion/rulesVersion/mapVersion/protocol）与校验和不符存档被拒绝，尝试有效备份且不清空原档', () => {
  const storage = memoryStorage();
  const store = new Saves.SaveStore(storage, { now: () => 2000 });
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'ver', '版本', 'balanced');
  okAssert(store.save('trek', room.exportSave(p)).ok);
  room.simSec = 15;
  okAssert(store.save('trek', room.exportSave(p)).ok);

  for (const field of ['saveVersion', 'rulesVersion', 'mapVersion', 'protocol']) {
    const badVal = field === 'saveVersion' ? 999 : field === 'rulesVersion' ? '0.0.0' : field === 'mapVersion' ? 'old-map' : 1;
    const raw = JSON.parse(storage.getItem(Saves.backupKey('trek')));
    const bad = { ...raw, [field]: badVal };
    storage.setItem(Saves.saveKey('trek'), JSON.stringify(bad));
    const backupRawBefore = storage.getItem(Saves.backupKey('trek'));
    const ld = store.load('trek');
    okAssert(ld.ok && ld.source === 'backup', `${field} 错版本时回退有效备份`);
    const badBoth = JSON.stringify(bad);
    storage.setItem(Saves.saveKey('trek'), badBoth);
    storage.setItem(Saves.backupKey('trek'), badBoth);
    const ldBoth = store.load('trek');
    okAssert(!ldBoth.ok && ldBoth.error && ldBoth.error.length > 0, `${field} 主备均错版本时明确失败提示：${ldBoth.error}`);
    eq(storage.getItem(Saves.saveKey('trek')), badBoth, '失败时未清空原主档字符串');
    storage.setItem(Saves.backupKey('trek'), backupRawBefore);
  }
  const fresh = Saves.wrapSave(room.exportSave(p));
  const obj = JSON.parse(JSON.stringify(fresh));
  obj.payload.player.inventory = [];
  let threwChecksum = false;
  try { Saves.parseSave(obj); } catch (e) { threwChecksum = e instanceof Saves.SaveError && e.code === 'checksum'; }
  okAssert(threwChecksum, '修改库存但 checksum 未更新必须抛 SaveError(checksum)');
});

h.check('D06-03', '校验 assertTree / parseSave：拒绝 NaN/Infinity、循环引用、__proto__ 危险键、重复物品 uid、悬空帐篷引用', () => {
  const basePayload = () => {
    const { room } = makeRoom(Room, 'trek');
    const p = addPlayer(room, 'val', '校验', 'balanced');
    return room.exportSave(p);
  };
  const mustFail = (mut, label) => {
    const pl = basePayload(); mut(pl);
    let failed = false;
    try { const w = Saves.wrapSave(pl); Saves.parseSave(w); }
    catch (e) { failed = e instanceof Saves.SaveError; }
    okAssert(failed, `${label} 必须抛 SaveError`);
  };
  mustFail((pl) => { pl.player.needs.health = NaN; }, 'health=NaN');
  mustFail((pl) => { pl.player.x = Infinity; }, 'x=Infinity');
  mustFail((pl) => { pl.player.needs.temp = null; }, 'temp=null');
  mustFail((pl) => { pl.player.inventory[0].uid = pl.player.inventory[1].uid; }, '重复 uid');
  mustFail((pl) => { pl.player.tentId = 'nonexistent'; }, '悬空帐篷引用');
  mustFail((pl) => { pl.room.simSec = -5; }, '负模拟时钟');
  mustFail((pl) => { const o = {}; Object.defineProperty(o, '__proto__', { value: 1, enumerable: true }); pl.player.extra = o; }, 'enumerable __proto__ 键');
  mustFail((pl) => { pl.player.fn = () => 1; }, '函数字段');
  mustFail((pl) => { pl.selfRef = pl; }, '循环引用');
});

h.check('D06-04', '存储不可用或写入抛错时保存返回 ok:false 与持续提示，不伪造“已保存”、不影响当前状态继续游玩', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'nostore', '无存储', 'balanced');
  const badStore = new Saves.SaveStore(null);
  const r1 = badStore.save('trek', room.exportSave(p));
  okAssert(!r1.ok && r1.error, 'null storage 保存失败并返回错误文案');
  okAssert(badStore.status().unavailable === true, 'status.unavailable 为 true 供界面持续提示');
  const rLoad = badStore.load('trek');
  okAssert(!rLoad.ok && rLoad.error, '无存储读取也明确返回失败');

  const throwStorage = memoryStorage({ throwOnSet: true, throwOnGet: true });
  const st2 = new Saves.SaveStore(throwStorage);
  const r2 = st2.save('trek', room.exportSave(p));
  okAssert(!r2.ok && st2.unavailable && st2.lastMessage.includes('无法保存'), `写入抛错提示无法保存：${st2.lastMessage}`);
  eq(p.stage, 'active', '存储不可用后玩家仍可继续当前行程');
  okAssert(!st2.load('trek').ok, '存储 getItem 抛错时 load 返回 ok:false');
});

h.check('D06-05', '模式不匹配存档被拒绝：不能把 trek 存档当 extreme 载入；恢复模式来自存档记录', () => {
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'modechk', '模式', 'balanced');
  const wrapped = JSON.stringify(Saves.wrapSave(room.exportSave(p)));
  let err = null;
  try { Saves.parseSave(wrapped, { mode: 'extreme' }); } catch (e) { err = e; }
  okAssert(err && err instanceof Saves.SaveError && err.code === 'mode', `跨模式 parseSave 抛 mode 错误：${err?.message || '未抛错'}`);
  const payload = Saves.parseSave(wrapped);
  const { room: r2 } = Room.restore(payload, () => {});
  eq(r2.mode, 'trek', '恢复房间模式来自存档记录');
});

h.check('D06-06', '联机掉线宽限期与恢复：宽限内 reconnect 保留库存与伤势、掉线中房间继续；过期明确说明且拒绝动作', () => {
  const { room } = makeRoom(Room, 'trek', { offline: false });
  const a = addPlayer(room, 'oa', '联机甲', 'balanced');
  const b = addPlayer(room, 'ob', '联机乙', 'balanced');
  place(a, 0, 0, heightAt); place(b, 2, 0, heightAt);
  N.addInjury(a, 'sprain', { cause: '扭伤' });
  room.simSec = 10; a.lastMoveSim = b.lastMoveSim = -10;
  const invA0 = JSON.stringify(a.inventory);
  room.disconnect(a, wallClock);
  eq(a.connected, false); eq(a.offlineRemainSec, 180, '断线进入 180s 保留宽限');
  const giftFail = act(room, b, { action: 'transfer', targetId: a.id, targetRun: a.runId, uid: b.inventory.find((i) => i.id === 'food').uid, qty: 1 });
  okAssert(!giftFail.ok, `掉线队友不作为即时接收方吞物：${giftFail.reason}`);
  for (let i = 0; i < 60; i++) { wallClock += 1000; room.tick(wallClock); }
  okAssert(room.simSec >= 69, '断线期间房间与其他玩家继续推进');
  const okRe = room.reconnect(a, wallClock);
  okAssert(okRe && a.connected === true && a.offlineRemainSec === null, '宽限期内重连恢复原身份');
  eq(JSON.stringify(a.inventory), invA0, '重连后库存未被重发或清空');
  okAssert(a.injuries.some((i) => i.type === 'sprain'), '重连后真实伤势保留');
  room.disconnect(a, wallClock);
  for (let i = 0; i < 200; i++) { wallClock += 1000; room.tick(wallClock); if (a.stage === 'expired') break; }
  eq(a.stage, 'expired', '超过 180s 宽限转为 expired');
  const reLate = act(room, a, { action: 'eat', requestId: 999 });
  okAssert(!reLate.ok && String(reLate.reason).length > 0, `过期后操作被拒并给出明确说明：${reLate.reason}`);
});

// ============================================================================
// E. M5 路途危险、水源枯竭与装备损耗（E01–E02 纯规则）
// ============================================================================
h.group('E', '路途危险、水源枯竭与装备损耗（E01–E02 纯规则）');

h.check('E01-01', 'hazardPlan 确定性生成 6 类区域危险，预警时长均 >=3 秒且同种子完全一致', () => {
  const plan1 = H.hazardPlan(263, 'trek');
  const plan2 = H.hazardPlan(263, 'trek');
  deepEq(plan1, plan2, '同种子同模式生成的危险计划必须完全一致');
  const kinds = new Set(plan1.map((e) => e.kind));
  for (const k of ['whiteout', 'crosswind', 'rockfall', 'ice', 'thunder', 'snowpit']) {
    okAssert(kinds.has(k), `缺少危险类型：${k}`);
  }
  for (const ev of plan1) {
    okAssert(ev.warningSec >= 3, `${ev.id} 预警时长必须 >=3 秒（实得 ${ev.warningSec}）`);
    eq(H.hazardPhaseAt(ev, ev.start - 0.1), 'upcoming');
    eq(H.hazardPhaseAt(ev, ev.start + 0.1), 'warning');
    eq(H.hazardPhaseAt(ev, ev.start + ev.warningSec + 0.1), 'active');
    eq(H.hazardPhaseAt(ev, ev.end + 0.1), 'ended');
  }
  return `共 ${plan1.length} 个危险窗口，覆盖 6 类区域`;
});

h.check('E01-02', '6 类区域危险预警无伤、生效有代价、有效防护可规避或减轻', () => {
  for (const kind of ['whiteout', 'crosswind', 'rockfall', 'ice', 'thunder', 'snowpit']) {
    const { room } = makeRoom(Room, 'trek', { seed: 263, clearHazards: false });
    const ev = room.hazardPlan.find((e) => e.kind === kind);
    okAssert(!!ev, `存在 ${kind} 事件`);
    // 1) 预警期无伤害
    const pWarn = addPlayer(room, 'pw-' + kind, '预警者', 'balanced');
    place(pWarn, ev.x, ev.z, heightAt);
    room.simSec = ev.start + 1;
    const hp0 = pWarn.needs.health;
    const warnRes = H.applyHazards(room, pWarn, 1, { mode: C.MODES.trek, simSec: room.simSec, inTent: false, moving: true, steady: false, hazards: H.hazardStateAt(room.hazardPlan, room.simSec, pWarn), derived: pWarn.derived });
    eq(pWarn.needs.health, hp0, `${kind} 预警期不应扣血`);
    okAssert(!warnRes.effects.hit, `${kind} 预警期不应命中`);

    // 2) 生效期：暴露无防护 vs 帐内/防护
    const { room: rExp } = makeRoom(Room, 'trek', { seed: 263, clearHazards: false });
    const pExp = addPlayer(rExp, 'pe-' + kind, '暴露者', { tent: 1, food: 2 }); // 无防滑套
    place(pExp, ev.x, ev.z, heightAt);
    rExp.simSec = ev.start + ev.warningSec + 1;
    const ctxExp = { mode: C.MODES.trek, simSec: rExp.simSec, inTent: false, moving: true, steady: false, sheltered: false, hazards: H.hazardStateAt(rExp.hazardPlan, rExp.simSec, pExp), derived: pExp.derived };
    const eExp = H.applyHazards(rExp, pExp, 4.5, ctxExp);
    if (kind === 'whiteout') okAssert(eExp.effects.visibilityMul < 0.5 && eExp.effects.paceMul < 1, '白毛风降低能见度与移速');
    if (kind === 'crosswind') okAssert(eExp.effects.imbalanceMul > 1.2 && Math.abs(eExp.effects.driftZ) > 0, '横风增加失衡并侧推');
    if (kind === 'rockfall') {
      okAssert(eExp.effects.hit && pExp.needs.health < 100, '落石暴露命中扣血');
      const hpAfter1 = pExp.needs.health;
      const eExp2 = H.applyHazards(rExp, pExp, 1, ctxExp);
      eq(pExp.needs.health, hpAfter1, '同一落石事件命中保护不重复扣血');
      okAssert(!eExp2.effects.hit, '落石命中保护生效');
    }
    if (kind === 'ice') {
      const pGrip = addPlayer(rExp, 'pg-' + kind, '防滑者', { grip: 1 });
      place(pGrip, ev.x, ev.z, heightAt);
      const eGrip = H.applyHazards(rExp, pGrip, 1, { ...ctxExp, steady: true, derived: pGrip.derived });
      okAssert(eExp.effects.imbalanceMul > eGrip.effects.imbalanceMul, '防滑套+稳步显著降低暗冰失衡');
    }
    if (kind === 'thunder') {
      okAssert(eExp.effects.hit && pExp.needs.health >= 90, `雷暴累计伤害温和且无瞬秒（hp=${pExp.needs.health}）`);
    }
    if (kind === 'snowpit') {
      okAssert(!!pExp.hazardFlags.pit && pExp.activity === 'trapped', '雪坑导致陷入受困');
      const rStr = act(rExp, pExp, { action: 'struggle' });
      okAssert(rStr.ok, '单人可耗体力自救');
    }
    // 帐内避险不触发命中伤害
    const pSafe = addPlayer(rExp, 'ps-' + kind, '避险者', 'balanced');
    place(pSafe, ev.x, ev.z, heightAt);
    const eSafe = H.applyHazards(rExp, pSafe, 4.5, { ...ctxExp, inTent: true, derived: pSafe.derived });
    okAssert(!eSafe.effects.hit && !pSafe.hazardFlags.pit, `${kind} 在帐内避险不应命中或陷入`);
  }
});

h.check('E01-03', '雪坑可由绑绳同伴拉出；读档与后加入不重复首次命中', () => {
  const { room } = makeRoom(Room, 'trek', { seed: 263, clearHazards: false });
  const a = addPlayer(room, 'ra', '拉绳甲', 'teamA');
  const b = addPlayer(room, 'rb', '被困乙', 'teamB');
  const ev = room.hazardPlan.find((e) => e.kind === 'snowpit');
  place(a, ev.x, ev.z, heightAt); place(b, ev.x + 2, ev.z, heightAt);
  room.simSec = ev.start + ev.warningSec + 1;
  act(room, a, { action: 'rope', targetId: b.id, targetRun: b.runId });
  act(room, b, { action: 'accept', inviteId: b.invite.id });
  eq(a.ropePartner, b.id, '协作绳已绑定');
  b.hazardFlags.pit = { eventId: ev.id, kind: 'snowpit', remainingSec: 12, by: null, sinceSim: room.simSec };
  b.activity = 'trapped';
  const rPull = act(room, a, { action: 'ropePull', targetId: b.id, targetRun: b.runId });
  okAssert(rPull.ok && !b.hazardFlags.pit && b.activity !== 'trapped', `同伴拉出雪坑成功：${rPull.reason || ''}`);

  // 落石命中后存档再恢复，不再重复扣血
  const { room: r2 } = makeRoom(Room, 'trek', { seed: 263, clearHazards: false });
  const rock = r2.hazardPlan.find((e) => e.kind === 'rockfall');
  const p = addPlayer(r2, 'rk', '落石测试', 'balanced');
  place(p, rock.x, rock.z, heightAt);
  r2.simSec = rock.start + rock.warningSec + 1;
  H.applyHazards(r2, p, 1, { mode: C.MODES.trek, simSec: r2.simSec, inTent: false, moving: true, steady: false, hazards: H.hazardStateAt(r2.hazardPlan, r2.simSec, p), derived: p.derived });
  const hp1 = p.needs.health;
  const saved = r2.exportSave(p);
  const { room: r3, player: p3 } = Room.restore(saved, () => {}, Date.now(), { offline: true });
  H.applyHazards(r3, p3, 1, { mode: C.MODES.trek, simSec: r3.simSec, inTent: false, moving: true, steady: false, hazards: H.hazardStateAt(r3.hazardPlan, r3.simSec, p3), derived: p3.derived });
  eq(p3.needs.health, hp1, '读档返回同一落石区不会重复命中扣血');
});

h.check('E02-01', '水源枯竭按种子确定且全员一致；重点段两处泉眼不会同时枯竭；装备损耗不锁死移动', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const dry2900 = S.waterIsDry(S.WATER_BY_ID['w-2900'], seed);
    const dryLiang = S.waterIsDry(S.WATER_BY_ID['w-liang'], seed);
    okAssert(dry2900 === S.waterIsDry(S.WATER_BY_ID['w-2900'], seed), '同种子水源结果确定');
    okAssert(!(dry2900 && dryLiang), `seed ${seed}: 首段两处泉眼不应全部枯竭`);
  }
  const { room } = makeRoom(Room, 'trek');
  const p = addPlayer(room, 'gear', '损耗', 'balanced');
  p.shoeDurability = 10;
  p.inventory.find((i) => i.id === 'poles').durability = 0;
  p.inventory.find((i) => i.id === 'lamp').durability = 0;
  C.recompute(p);
  eq(p.derived.poles, false, '登山杖耐久 0 后失效');
  eq(p.derived.lamp, false, '头灯耐久 0 后失效');
  okAssert(!act(room, p, { action: 'toggleLamp', on: true }).ok, '损坏的头灯不可点亮');
  okAssert(N.restrictions(p).paceMul > 0.7, `基础鞋降至最低耐久仍可移动（paceMul=${N.restrictions(p).paceMul.toFixed(2)}）`);
});

// ============================================================================
// M6. 四条虚构故事、8 处环境痕迹与匿名纪念点生命周期
// ============================================================================
h.group('M6', '静态叙事故事、环境痕迹与匿名纪念点');

h.check('M6-01', '四条独立虚构故事（9 节点）+ 8 处环境痕迹，正序/逆序调查均可完成且零物资奖励', () => {
  eq(Object.keys(S.STORIES).length, 4, '包含 4 条独立虚构故事');
  eq(S.STORY_NODES.length, 9, '4 条故事共 9 个节点');
  okAssert(S.ENV_TRACES.length === 8, `环境痕迹 8 处（实得 ${S.ENV_TRACES.length}）`);
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'na', '正序', 'balanced');
  const b = addPlayer(room, 'nb', '逆序', 'balanced');
  const invA0 = JSON.stringify(a.inventory);
  for (const id of S.STORIES.promise.nodes) {
    const n = S.STORY_NODE_BY_ID[id];
    place(a, n.x, n.z, heightAt);
    const r = act(room, a, { action: 'investigate', nodeId: id });
    okAssert(r.ok, `正序调查 ${id} 成功`);
  }
  for (const id of [...S.STORIES.promise.nodes].reverse()) {
    const n = S.STORY_NODE_BY_ID[id];
    place(b, n.x, n.z, heightAt);
    const r = act(room, b, { action: 'investigate', nodeId: id });
    okAssert(r.ok, `逆序调查 ${id} 成功`);
  }
  eq(JSON.stringify(a.inventory), invA0, '调查叙事节点绝不发放任何物品或奖励');
  const firstNode = S.STORY_NODE_BY_ID[S.STORIES.promise.nodes[0]];
  place(a, firstNode.x, firstNode.z, heightAt);
  okAssert(act(room, a, { action: 'leaveMemorial', nodeId: firstNode.id }).ok, '可安静留下纪念');
  okAssert(act(room, a, { action: 'reportClue', nodeId: firstNode.id }).ok, '可记录并上报线索');
  // 切换天气到风暴，节点与已调查手记不被清除
  setWeatherPhase(room, 'storm', a);
  eq(S.STORY_NODES.length, 9, '风暴不清场静态故事');
  okAssert(a.journal.clues.length === 3 && b.journal.clues.length === 3, '双方线索各自保留');
});

h.check('M6-云雾', '同一模拟时刻云雾可复现，高山晴雾交替且有云海窗口', () => {
  const {x,z} = M.byId.plane;
  const ridge = {x,z,y:heightAt(x,z)};
  const skies = Array.from({length:360}, (_,t) => W.mountainSky(1,t,ridge));
  okAssert(skies.some(s => s.label==='山雾' && s.fog>.65), '雾可掠过主脊');
  okAssert(skies.some(s => s.moisture>.6 && s.layer<ridge.y-30), '谷地可以成云');
  okAssert(skies.some(s => s.label==='晴'), '有晴空窗口');
  deepEq(skies[60], W.mountainSky(1,60,ridge));
  eq(W.mountainSky(1,60,{x,z,y:0},1).fog,0);
  eq(W.frontCover('warning',15),1);
  eq(W.frontCover('sunny',12),.5);
  eq(W.frontCover('sunny',55),0);
  deepEq(['roam','trek','extreme'].map(id=>C.MODES[id].navDefault),[true,false,false]);
});

h.check('M6-记录', '山难纪事可独立调查、回看与纪念，重复操作不计数', () => {
  const { room } = makeRoom(Room, 'trek');
  const a = addPlayer(room, 'record', '读者', 'balanced');
  eq(S.INCIDENTS.filter(n => n.section === '山难纪事').length, 14);
  eq(S.INCIDENTS.filter(n => n.section === '太白山前史').length, 3);
  for (const node of S.INCIDENTS) {
    const nodeId = node.id;
    eq(node.kind, 'memorialStone');
    eq(node.story, null);
    eq(S.nearNarrativeNode(M.routePointByDist(node.s))?.id, nodeId, '主路上可发现 ' + nodeId);
    okAssert(!act(room, a, {action:'investigate', nodeId}).ok, '远处不能调查');
    place(a, node.x, node.z, heightAt);
    eq(S.nearNarrativeNode(a).id, nodeId);
    for (let i=0;i<2;i++) {
      const result = act(room, a, {action:'investigate', nodeId});
      okAssert(result.ok && result.node.source && result.node.url.startsWith('http'), '含报道出处');
      okAssert(act(room, a, {action:'leaveMemorial', nodeId}).ok, '可以安静纪念');
    }
  }
  deepEq(a.journal.clues, S.INCIDENTS.map(node => node.id));
  deepEq(a.journal.memorialized, a.journal.clues);
  eq(a.stats.clues, S.INCIDENTS.length);
});

h.check('M6-02', '匿名真人纪念点上限 24、不含私人数据、空房后清理', () => {
  const { room } = makeRoom(Room, 'trek', { offline: false });
  const players = [];
  for (let i = 0; i < 26; i++) {
    const p = addPlayer(room, 'm' + i, '遇难' + i, 'light');
    place(p, 10 + i, 20, heightAt);
    room.knockDown(p, 'hypothermia');
    advance(room, 90.5);
    players.push(p);
  }
  eq(room.memorials.length, 24, '纪念点最多保留 24 处');
  for (const mem of room.memorials) {
    eq(mem.anonymous, true, '纪念点默认匿名');
    const txt = JSON.stringify(mem);
    okAssert(!txt.includes('inventory') && !txt.includes('receipt') && !txt.includes('token'), '纪念点无私人数据');
  }
  for (const p of players) room.leave(p);
  eq(room.memorials.length, 0, '房间清空后清理本轮真人纪念点');
  eq(S.STORY_NODES.length, 9, '静态故事不受空房清理影响');
});

// ============================================================================
// MAP. 地图水平距离投影口径（C02 纯规则）
// ============================================================================
h.group('MAP', '地图距离与路线里程口径');

h.check('MAP-01', '水平直线距离换算 round(hypot(dx,dz) * ALT_SCALE)：100 场景单位 = 800 游戏米', () => {
  eq(M.ALT_SCALE, 8, 'ALT_SCALE 为 8');
  const distM = (a, b) => Math.round(P.distance(a, b) * M.ALT_SCALE);
  eq(distM({ x: 0, z: 0 }, { x: 100, z: 0 }), 800, '水平 100 单位显示 800 游戏米');
  eq(distM({ x: 10, z: 20 }, { x: 70, z: 100 }), 800, '勾股 60/80 = 100 单位显示 800 游戏米');
  near(M.ROUTE_LENGTH * M.ALT_SCALE / 1000, 68.52, 0.15, '主线水平折线约 68.52 游戏公里');
});

const failCount = h.summary();
process.exit(failCount ? 1 : 0);
