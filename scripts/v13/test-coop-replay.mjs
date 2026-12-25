// 双人/三人合作回放：招呼回应与会合 → 陌生人/队友协助搭帐(含1s/4s/中断/并发) → 同帐与炉具明账 → 物资转交 → 近身施救 → 团队结局
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { initHeightField, heightAt } from '../../public/shared/height.js';
const bin = fs.readFileSync(new URL('../../public/shared/pass-v14.bin', import.meta.url));
await initHeightField(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

import { Room, brief, snapshot } from '../../public/shared/room.js';
import { PRESET_BY_ID } from '../../public/shared/catalog.js';
import { camps, GATES, visit } from '../../public/shared/progress.js';
import { byId } from '../../public/shared/mountain.js';

const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const room = new Room('trek', () => {}, 0, 263, { offline: false });
room.hazardPlan = [];
const a = room.join({ id: 'a', name: '甲' }, 0);
const b = room.join({ id: 'b', name: '乙' }, 0);
const c = room.join({ id: 'c', name: '丙' }, 0);
let ra = 1, rb = 1, rc = 1;
const actA = (action, extra = {}) => room.action(a, { action, runId: a.runId, requestId: ra++, ...extra }, 0);
const actB = (action, extra = {}) => room.action(b, { action, runId: b.runId, requestId: rb++, ...extra }, 0);
const actC = (action, extra = {}) => room.action(c, { action, runId: c.runId, requestId: rc++, ...extra }, 0);

assert.ok(actA('submitPurchase', { cart: PRESET_BY_ID.teamA.cart, presetId: 'teamA' }).ok);
assert.ok(actB('submitPurchase', { cart: PRESET_BY_ID.teamB.cart, presetId: 'teamB' }).ok);
assert.ok(actC('submitPurchase', { cart: PRESET_BY_ID.teamB.cart, presetId: 'teamB' }).ok);

// 0) 陌生人招呼、改口覆盖回应与实际会合结算
const c0 = camps[0];
a.x = c0.x; a.z = c0.z; a.y = heightAt(c0.x, c0.z);
c.x = c0.x + 30; c.z = c0.z; c.y = heightAt(c.x, c.z);
b.x = c0.x + 32; b.z = c0.z; b.y = heightAt(b.x, b.z);
room.simSec = 20; a.lastMoveSim = -10; b.lastMoveSim = -10; c.lastMoveSim = -10;

const helpRes = actA('help', { kind: 'wait' });
assert.ok(helpRes.ok && helpRes.callId);
assert.equal(actA('help', { kind: 'danger' }).ok, false, '12s 冷却内重复呼喊被拒');
assert.equal(actA('replyHelp', { callId: helpRes.callId, replyKind: 'coming' }).ok, false, '不能回应自己的招呼');

const r1 = actC('replyHelp', { callId: helpRes.callId, replyKind: 'coming' });
assert.ok(r1.ok && r1.reply.replyKind === 'coming');
const r2 = actC('replyHelp', { callId: helpRes.callId, replyKind: 'camp', campIndex: 0 });
assert.ok(r2.ok && r2.reply.replyKind === 'camp' && r2.reply.campIndex === 0);
assert.equal(a.meeting, null, '非队友选营地不覆写队伍集合点');
assert.equal(a.tempBeacon?.campIndex, 0, '非队友选营地写入临时路标');
assert.equal(a.stats.rendezvous, 0, '仅回应尚未会合时不记入经历');

// 丙靠近甲并停留 1 秒 -> 记入一次接应会合，且不重复记入
c.x = c0.x + 2; c.z = c0.z; c.y = heightAt(c.x, c.z);
for (let i = 0; i < 6; i++) room.advanceSim(0.25);
assert.equal(a.stats.rendezvous, 1, '甲记入接应会合 1 次');
assert.equal(c.stats.rendezvous, 1, '丙记入接应会合 1 次');
assert.equal(a.tempBeacon, null, '会合后临时路标清除');
for (let i = 0; i < 6; i++) room.advanceSim(0.25);
assert.equal(a.stats.rendezvous, 1, '同一次回应不重复结算会合');
log(`0) 陌生人招呼回应与会合: callId=${helpRes.callId}, 改口 coming->camp, 靠近停留后双方 rendezvous=1`);

// 0.5) 陌生人第 1 秒协助搭帐（约第 4 秒完成）+ 多人并发只认首位 + 中途走开按单速继续 + 第 4 秒加入仍在第 6 秒完成
b.x = c0.x + 2; b.z = c0.z + 1; b.y = heightAt(b.x, b.z);
assert.ok(actA('buildTent', { confirm: true }).ok);
assert.equal(a.task.durationSec, 6);
for (let i = 0; i < 4; i++) room.advanceSim(0.25); // 走过 1s，剩余 5s
assert.ok(actC('assistBuild', { targetId: a.id, targetRun: a.runId }).ok, '未组队陌生人可近身协助搭帐');
assert.equal(c.activity, 'assisting');
assert.equal(c.assistingId, a.id);
assert.equal(a.task.remainingSec, 3, '第 1 秒加入将剩余压至 3 秒（总计第 4 秒完成）');
assert.equal(brief(a, b).buildTask?.assistBy, c.id, 'brief 公开同步 buildTask 与帮手');
assert.equal(actB('assistBuild', { targetId: a.id, targetRun: a.runId }).ok, false, '多人并发协助只结算首位');
for (let i = 0; i < 12; i++) room.advanceSim(0.25); // 再走 3s 完成
assert.ok(a.tentId && room.inTent(a), '第 1 秒加入后总计第 4 秒完成搭帐');
assert.equal(c.assistingId, null, '搭帐完成后帮手自动退出协助态');
assert.equal(c.activity, 'idle');
assert.ok(actA('packTent').ok);

// 帮手中途走开：保留已推进进度，未完成部分恢复单速（第 0 秒加入，帮 1s 完成 2s 等效进度，离开后单速剩 4s）
assert.ok(actA('buildTent', { confirm: true }).ok);
assert.ok(actC('assistBuild', { targetId: a.id, targetRun: a.runId }).ok);
for (let i = 0; i < 4; i++) room.advanceSim(0.25); // 协助 1s -> soloRemaining 应为 4s
assert.ok(actC('cancelAction').ok, '帮手主动中止协助');
assert.equal(c.assistingId, null);
assert.equal(a.task.params.assistBy, null);
assert.ok(Math.abs(a.task.remainingSec - 4) < 0.05, `中途停止协助后剩余应恢复约 4s，实得 ${a.task.remainingSec}`);
for (let i = 0; i < 16; i++) room.advanceSim(0.25); // 再走 4s 单速完成
assert.ok(a.tentId && room.inTent(a));
assert.ok(actA('packTent').ok);

// 第 4 秒加入仍在第 6 秒完成
assert.ok(actA('buildTent', { confirm: true }).ok);
for (let i = 0; i < 16; i++) room.advanceSim(0.25); // 走 4s，剩 2s
assert.ok(actC('assistBuild', { targetId: a.id, targetRun: a.runId }).ok);
assert.ok(Math.abs(a.task.remainingSec - 2) < 0.05, '第 4 秒加入剩余仍为 2 秒');
for (let i = 0; i < 8; i++) room.advanceSim(0.25);
assert.ok(a.tentId && room.inTent(a));
assert.ok(actA('packTent').ok);
log('0.5) 陌生人协助搭帐校验通过: 1s加入->4s完 / 并发防重 / 帮手离场按单速续完 / 4s加入->6s完');

// 1) 组队 + 队友回应营地同步集合点
assert.ok(actA('team', { targetId: b.id, targetRun: b.runId }).ok);
assert.ok(actB('accept', { inviteId: b.invite.id }).ok);
assert.equal(a.team, b.team);
room.simSec += 15;
const teamHelp = actA('help', { kind: 'needFood' });
assert.ok(teamHelp.ok);
assert.ok(actB('replyHelp', { callId: teamHelp.callId, replyKind: 'camp', campIndex: 1 }).ok);
assert.equal(a.meeting, 1, '同队回应营地同步更新队伍集合点');
assert.equal(b.meeting, 1);
log(`1) 组队完成: team=${a.team}, 甲=${a.massG}g(高山帐+绳索), 乙=${b.massG}g(炉具+气罐+卫星通信器)`);

a.x = c0.x; a.z = c0.z; a.y = heightAt(c0.x, c0.z);
b.x = c0.x + 2; b.z = c0.z; b.y = heightAt(c0.x + 2, c0.z);
room.simSec += 20; a.lastMoveSim = -10; b.lastMoveSim = -10;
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
const fuelBeforeRevoke = b.derived.fuelUnits;
assert.ok(actB('grantStove', { targetId: a.id, targetRun: a.runId }).ok);
a.needs.satiety = 40; a.warmUntilSim = 0;
assert.ok(actA('cook', { stoveOwnerId: b.id, targetId: a.id }).ok);
const snapB = snapshot(b, room);
assert.equal(snapB.stoves[0]?.busyById, a.id, 'stoves 显式展示当前占用者');
assert.equal(snapB.tent?.occupantDetails?.length, 2, 'tentView 展示帐内成员与分工明细');
assert.ok(actB('revokeStove', { targetId: a.id, targetRun: a.runId }).ok, '炉主收回授权安全中断对方煮食');
assert.equal(a.task, null);
assert.equal(b.derived.fuelUnits, fuelBeforeRevoke, '中断煮食不扣炉主燃气');

assert.ok(actB('grantStove', { targetId: a.id, targetRun: a.runId }).ok);
assert.ok(actA('cook', { stoveOwnerId: b.id, targetId: a.id }).ok);
for (let i = 0; i < 124; i++) room.advanceSim(0.25);
assert.ok(a.needs.satiety > 75 && a.warmUntilSim > room.simSec);
log(`3) 同帐共炊: 乙授权甲用炉具（含收回中断不扣料校验），甲煮食后饱腹=${a.needs.satiety.toFixed(1)}, 乙余气=${b.derived.fuelUnits}`);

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
