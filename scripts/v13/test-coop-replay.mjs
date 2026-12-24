// 双人甲乙合作回放：分离 → 会合 → 协助搭帐(3s) → 同帐 → 共用炉具 → 物资转交 → 并发救援 → 团队结局
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { initHeightField, heightAt } from '../../public/shared/height.js';
const bin = fs.readFileSync(new URL('../../public/shared/pass-v14.bin', import.meta.url));
await initHeightField(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

import { Room } from '../../public/shared/room.js';
import { PRESET_BY_ID } from '../../public/shared/catalog.js';
import { camps, GATES, visit } from '../../public/shared/progress.js';
import { byId } from '../../public/shared/mountain.js';

const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const room = new Room('trek', () => {}, 0, 263, { offline: false });
room.hazardPlan = [];
const a = room.join({ id: 'a', name: '甲' }, 0);
const b = room.join({ id: 'b', name: '乙' }, 0);
let ra = 1, rb = 1;
const actA = (action, extra = {}) => room.action(a, { action, runId: a.runId, requestId: ra++, ...extra }, 0);
const actB = (action, extra = {}) => room.action(b, { action, runId: b.runId, requestId: rb++, ...extra }, 0);

assert.ok(actA('submitPurchase', { cart: PRESET_BY_ID.teamA.cart, presetId: 'teamA' }).ok);
assert.ok(actB('submitPurchase', { cart: PRESET_BY_ID.teamB.cart, presetId: 'teamB' }).ok);
assert.ok(actA('team', { targetId: b.id, targetRun: b.runId }).ok);
assert.ok(actB('accept', { inviteId: b.invite.id }).ok);
assert.equal(a.team, b.team);
log(`1) 组队完成: team=${a.team}, 甲=${a.massG}g(高山帐+绳索), 乙=${b.massG}g(炉具+气罐+卫星通信器)`);

const c0 = camps[0];
a.x = c0.x; a.z = c0.z; a.y = heightAt(c0.x, c0.z);
b.x = c0.x + 2; b.z = c0.z; b.y = heightAt(c0.x + 2, c0.z);
room.simSec = 20; a.lastMoveSim = -10; b.lastMoveSim = -10;
assert.ok(actA('buildTent', { confirm: true }).ok);
assert.equal(a.task.durationSec, 6);
assert.ok(actB('assistBuild', { targetId: a.id, targetRun: a.runId }).ok);
assert.equal(a.task.durationSec, 3);
for (let i = 0; i < 14; i++) room.advanceSim(0.25);
assert.ok(a.tentId && room.inTent(a));
log(`2) 协助搭帐: 独行 6s -> 乙协助缩短为 3s，成功进入高山帐 ${a.tentId}`);

assert.ok(actA('tent', { targetId: b.id, targetRun: b.runId }).ok);
assert.ok(actB('accept', { inviteId: b.invite.id }).ok);
assert.equal(a.tentId, b.tentId);
assert.ok(actB('grantStove', { targetId: a.id, targetRun: a.runId }).ok);
a.needs.satiety = 40; a.warmUntilSim = 0;
assert.ok(actA('cook', { stoveOwnerId: b.id, targetId: a.id }).ok);
for (let i = 0; i < 124; i++) room.advanceSim(0.25);
assert.ok(a.needs.satiety > 75 && a.warmUntilSim > room.simSec);
log(`3) 同帐共炊: 乙授权甲用炉具，甲煮食后饱腹=${a.needs.satiety.toFixed(1)}, 乙余气=${b.derived.fuelUnits}`);

assert.ok(actA('leaveTent').ok && actB('leaveTent').ok);
room.simSec += 10; a.lastMoveSim = -10; b.lastMoveSim = -10;
a.x = c0.x; a.z = c0.z; b.x = c0.x + 2; b.z = c0.z;
const foodUid = b.inventory.find((i) => i.id === 'food').uid;
const beforeA = a.massG, beforeB = b.massG;
assert.ok(actB('transfer', { targetId: a.id, targetRun: a.runId, uid: foodUid, qty: 2 }).ok);
log(`4) 物资转交: 乙转交 2 份食品，甲 ${beforeA}g->${a.massG}g, 乙 ${beforeB}g->${b.massG}g`);

room.knockDown(b, 'hypothermia');
assert.ok(actA('rescue', { targetId: b.id, targetRun: b.runId, downId: b.down.id }).ok);
assert.equal(b.stage, 'active');
log(`5) 近身施救: 甲消耗 1 急救包救起乙，乙健康=${b.needs.health.toFixed(1)}, 甲剩余急救包=${a.derived.kits}`);

// 到达 + 撤离 -> 全员平安
for (const id of GATES) {
  const w = byId[id];
  a.x = w.x; a.z = w.z; a.y = heightAt(a.x, a.z);
  visit(a.progress, a, room.dayAt());
  if (id === 'lake' || id === 'summit') assert.equal(actA('finish').ok, false);
}
assert.equal(a.progress.stage, 'station');
assert.ok(actA('finish').ok);
assert.ok(actB('withdraw', { confirm: true }).ok);
assert.equal(a.result.teamStatus, '全员平安');
assert.equal(b.result.teamStatus, '全员平安');
log(`6) 团队结局: 甲 home + 乙 withdraw -> teamStatus=${a.result.teamStatus}, safe=${a.stats.safe}`);

fs.mkdirSync(new URL('../../docs/tests/v14/regression/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../../docs/tests/v14/regression/coop-replay.txt', import.meta.url), lines.join('\n') + '\n');
log('PASS coop replay');
