import assert from 'node:assert/strict';
import {
  ITEM_ACTIONS,
  isItemAction,
  createItemPoseState,
  triggerItemAction,
  clearItemAction,
  stepItemAction,
  computeItemPose,
} from '../../public/shared/item-pose-state.js';
import { Room } from '../../public/shared/room.js';
import { PRESET_BY_ID } from '../../public/shared/catalog.js';

// 1. 动作表与基础触发
for (const k of ['eat', 'drink', 'fillWater', 'lamp', 'cairn', 'gift', 'treat', 'repair', 'evac']) {
  assert.ok(isItemAction(k) && ITEM_ACTIONS[k].duration > 0, `action ${k} registered`);
}
assert.equal(isItemAction('unknown_action'), false);

// 2. 吃东西（eat）与喝水（drink）姿态曲线 & 允许慢走
const st = createItemPoseState();
assert.equal(triggerItemAction(st, 'eat'), true);
for (let i = 0; i < 3; i++) assert.ok(stepItemAction(st, 0.2, { moving: true }), 'eat continues while walking');
const eatPose = computeItemPose(st);
assert.ok(eatPose && eatPose.prop === 'food' && eatPose.hideRightPole && !eatPose.hideLeftPole);
assert.ok(eatPose.right.shoulderX < -1.0 && eatPose.right.elbowX < -1.2, 'right hand lifts food toward mouth');

// 疾跑立刻打断吃东西
assert.equal(stepItemAction(st, 0.1, { moving: true, sprinting: true }), null, 'sprinting interrupts eat');
assert.equal(st.action, null);

// 喝水动作微仰头且举瓶
assert.equal(triggerItemAction(st, 'drink'), true);
for (let i = 0; i < 4; i++) assert.ok(stepItemAction(st, 0.2, { moving: false }));
const drinkPose = computeItemPose(st);
assert.ok(drinkPose && drinkPose.prop === 'water' && drinkPose.headX < -0.05, 'drink tilts head slightly back');
const drinkReduced = computeItemPose(st, { reducedMotion: true });
assert.ok(Math.abs(drinkReduced.headX) < Math.abs(drinkPose.headX), 'reducedMotion softens head tilt');

// 3. 泉眼补水（fillWater）与玛尼堆（cairn）在移动时中断，且优先级高于 eat
assert.equal(triggerItemAction(st, 'fillWater'), true);
assert.equal(triggerItemAction(st, 'eat'), false, 'lower priority eat does not override fillWater');
for (let i = 0; i < 3; i++) assert.ok(stepItemAction(st, 0.18, { moving: false }));
const waterPose = computeItemPose(st);
assert.ok(waterPose.crouchAdd > 0.4 && waterPose.hideLeftPole && waterPose.hideRightPole, 'fillWater crouches with both hands');
assert.equal(stepItemAction(st, 0.1, { moving: true }), null, 'moving interrupts fillWater');

// 4. 摔倒 / 倒地 / 进帐均强制打断
for (const ctx of [{ downed: true }, { fallLeft: 0.5 }, { tumbling: true }, { sliding: true }, { insideTent: true }, { crouching: true }]) {
  triggerItemAction(st, 'lamp');
  assert.equal(stepItemAction(st, 0.05, ctx), null, `interrupts on ${Object.keys(ctx)[0]}`);
  assert.equal(st.action, null);
}

// 5. 正常播放完自动清空
triggerItemAction(st, 'lamp');
for (let i = 0; i < 12; i++) stepItemAction(st, 0.1, {});
assert.equal(st.action, null, 'clears cleanly after duration');
clearItemAction(st);

// 6. 房间层联机事件广播（eat / drink / lamp 广播 useItem，且无私有库存字段）
const sent = [];
const room = new Room('trek', (to, msg) => sent.push({ to, msg }), 1000, 263, { offline: false });
const p1 = room.join({ id: 1, name: '甲', color: '#ff8844' }, 1000);
room.join({ id: 2, name: '乙', color: '#44bbff' }, 1000);
room.action(p1, { action: 'submitPurchase', requestId: 1, runId: null, cart: PRESET_BY_ID.balanced.cart }, 1100);
assert.equal(p1.stage, 'active', 'player departed cleanly');
sent.length = 0;

room.action(p1, { action: 'eat', requestId: 2, runId: p1.runId }, 1200);
room.action(p1, { action: 'drink', requestId: 3, runId: p1.runId }, 1300);
room.action(p1, { action: 'toggleLamp', requestId: 4, runId: p1.runId }, 1400);

const useEvents = sent.filter((s) => s.to === 2 && s.msg?.t === 'event' && s.msg.kind === 'useItem').map((s) => s.msg);
assert.deepEqual(useEvents.map((e) => e.action), ['eat', 'drink', 'lamp'], 'broadcasts useItem for eat, drink, and lamp to peer');
assert.equal(sent.filter((s) => s.to === 2 && (s.msg?.t === 'state' || s.msg?.t === 'result')).length, 0, 'peer receives no private state/result');
for (const e of useEvents) {
  assert.equal(e.inventory, undefined);
  assert.equal(e.cart, undefined);
  assert.equal(e.receipt, undefined);
}

console.log('PASS item-poses covers eat/drink/item pose curves, interrupts, reducedMotion, and room useItem broadcast');
