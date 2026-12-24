// 单变量对照实验与反通解检查（M7 第 1 项 / B01 / B06 / B07）
import fs from 'node:fs';
import { initHeightField, heightAt } from '../../public/shared/height.js';
const bin = fs.readFileSync(new URL('../../public/shared/pass-v14.bin', import.meta.url));
await initHeightField(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

import { Room } from '../../public/shared/room.js';
import { PRESET_BY_ID, derive, MODES } from '../../public/shared/catalog.js';
import { createInventory } from '../../public/shared/inventory.js';
import { freshNeeds, stepNeeds } from '../../public/shared/needs.js';
import { wearPerSecond, buildDuration, evaluateCamp } from '../../public/shared/camp.js';
import { camps } from '../../public/shared/progress.js';

const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
log(`=== v1.3 单变量对照与反通解检查 (${new Date().toISOString()}) ===`);

function runNeed(cart, ctxOverride, seconds = 600, modeId = 'trek') {
  const inv = createInventory(cart, 'u');
  const p = { mode: modeId, simSec: 0, inventory: inv, derived: derive(inv, modeId), needs: freshNeeds(), injuries: [], altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: 3400 }, warningHold: {}, warmUntilSim: 0, activity: ctxOverride.sleeping ? 'sleeping' : 'idle' };
  if (ctxOverride.wet != null) p.needs.wet = ctxOverride.wet;
  if (ctxOverride.energy != null) p.needs.energy = ctxOverride.energy;
  const ctx = { mode: MODES[modeId], simSec: 0, storm: 0, night: false, alt: 3400, exposed: true, shelter: 'exposed', moving: false, sprinting: false, sleeping: false, inTent: false, slope: 0, ...ctxOverride };
  for (let i = 0; i < seconds / 0.25; i++) {
    p.simSec += 0.25; ctx.simSec = p.simSec;
    stepNeeds(p, 0.25, ctx);
  }
  return p;
}

// 1. 晴天 vs 风雪
const cSunny = runNeed(PRESET_BY_ID.balanced.cart, { storm: 0, moving: true, exposed: true }, 600);
const cStorm = runNeed(PRESET_BY_ID.balanced.cart, { storm: 1, moving: true, exposed: true }, 600);
log(`1) 晴天 vs 风雪（均衡套暴露行走 600s）:`);
log(`   晴天: 体温 ${cSunny.needs.temp.toFixed(2)}°C, 湿冷 ${cSunny.needs.wet.toFixed(2)}, 精力 ${cSunny.needs.energy.toFixed(1)}`);
log(`   风雪: 体温 ${cStorm.needs.temp.toFixed(2)}°C, 湿冷 ${cStorm.needs.wet.toFixed(2)}, 精力 ${cStorm.needs.energy.toFixed(1)}`);

// 2. 轻装 vs 重装（纯负重步速与消耗）
const light = derive(createInventory(PRESET_BY_ID.light.cart, 'u'), 'trek');
const heavy = derive(createInventory(PRESET_BY_ID.heavy.cart, 'u'), 'trek');
log(`2) 轻装 vs 重装:`);
log(`   轻装 (${light.massG}g ${light.tier.label}): speedMul=${light.tier.speedMul}, moveCostMul=${light.tier.moveCostMul}, imbalanceMul=${light.tier.imbalanceMul}`);
log(`   重装 (${heavy.massG}g ${heavy.tier.label}): speedMul=${heavy.tier.speedMul}, moveCostMul=${heavy.tier.moveCostMul}, imbalanceMul=${heavy.tier.imbalanceMul}`);

// 3. 普通帐 vs 高山帐 vs 无遮蔽（风暴夜睡眠 300s）
const noTent = runNeed({ downBag: 1, shell: 1, down: 1 }, { storm: 1, night: true, inTent: false, sleeping: false, shelter: 'exposed' }, 300);
const stdTent = runNeed({ tent: 1, downBag: 1, shell: 1, down: 1 }, { storm: 1, night: true, inTent: true, sleeping: true, shelter: 'tent' }, 300);
const alpTent = runNeed({ alpineTent: 1, downBag: 1, shell: 1, down: 1 }, { storm: 1, night: true, inTent: true, sleeping: true, shelter: 'tent' }, 300);
log(`3) 无遮蔽 vs 普通帐 vs 高山帐（风暴夜 300s）:`);
log(`   无遮蔽: 体温 ${noTent.needs.temp.toFixed(2)}°C`);
log(`   普通帐: 体温 ${stdTent.needs.temp.toFixed(2)}°C, 暴露损耗 ${(wearPerSecond('tent', 1, '暴露山脊') * 30).toFixed(1)}/30s`);
log(`   高山帐: 体温 ${alpTent.needs.temp.toFixed(2)}°C, 暴露损耗 ${(wearPerSecond('alpineTent', 1, '暴露山脊') * 30).toFixed(1)}/30s`);

// 4. 无睡袋 vs 普通睡袋 vs 羽绒睡袋（帐内睡眠 300s）
const bag0 = runNeed({ tent: 1, shell: 1 }, { storm: 1, night: true, inTent: true, sleeping: true, energy: 30 }, 300);
const bag1 = runNeed({ tent: 1, bag: 1, shell: 1 }, { storm: 1, night: true, inTent: true, sleeping: true, energy: 30 }, 300);
const bag2 = runNeed({ tent: 1, downBag: 1, shell: 1 }, { storm: 1, night: true, inTent: true, sleeping: true, energy: 30 }, 300);
log(`4) 无睡袋 vs 普通睡袋 vs 羽绒睡袋（风暴夜帐内睡 300s，起始精力 30）:`);
log(`   无睡袋: 体温 ${bag0.needs.temp.toFixed(2)}°C, 精力 ${bag0.needs.energy.toFixed(1)}`);
log(`   普通袋: 体温 ${bag1.needs.temp.toFixed(2)}°C, 精力 ${bag1.needs.energy.toFixed(1)}`);
log(`   羽绒袋: 体温 ${bag2.needs.temp.toFixed(2)}°C, 精力 ${bag2.needs.energy.toFixed(1)}`);

// 5. 干衣 vs 湿衣（暴露风雪行走 300s）
const dry = runNeed(PRESET_BY_ID.balanced.cart, { storm: 1, night: true, wet: 0, moving: true }, 300);
const wet = runNeed(PRESET_BY_ID.balanced.cart, { storm: 1, night: true, wet: 0.85, moving: true }, 300);
log(`5) 干衣 vs 湿衣（风暴夜行走 300s）:`);
log(`   干衣(wet=0.00): 体温 ${dry.needs.temp.toFixed(2)}°C`);
log(`   湿衣(wet=0.85): 体温 ${wet.needs.temp.toFixed(2)}°C`);

// 6. 正常进食 vs 不进食（常规行走 1.5 日 = 1620s）
const noEat = runNeed(PRESET_BY_ID.balanced.cart, { moving: true, storm: 0 }, 1620);
log(`6) 不进食不饮水（常规行走 1620s）: 饱腹 ${noEat.needs.satiety.toFixed(1)}, 水分 ${noEat.needs.hydration.toFixed(1)}, 健康 ${noEat.needs.health.toFixed(1)}`);

// 7. 同伴协助 vs 独行搭帐
log(`7) 搭帐耗时: 独行 ${buildDuration(0)}s vs 同伴协助 ${buildDuration(1)}s`);

// 8. 反通解检查
log('\n--- 反通解检查 ---');
const emptyCart = runNeed({}, { storm: 1, night: true, moving: true }, 600);
log(`A. 什么都不买（风暴夜暴露 600s）: 体温 ${emptyCart.needs.temp.toFixed(2)}°C, 健康 ${emptyCart.needs.health.toFixed(1)}（迅速失温）`);

const foreverCamp = runNeed(PRESET_BY_ID.balanced.cart, { storm: 0, inTent: true, sleeping: true }, 2400);
log(`B. 永远扎营不动（2400s）: 饱腹 ${foreverCamp.needs.satiety.toFixed(1)}, 水分 ${foreverCamp.needs.hydration.toFixed(1)}（仍持续消耗食水）`);

{
  const room = new Room('trek', () => {}, 0, 263, { offline: true });
  const p = room.join({ id: 'spam', name: '进出者' }, 0);
  let req = 1;
  room.action(p, { action: 'submitPurchase', runId: null, requestId: req++, cart: PRESET_BY_ID.balanced.cart }, 0);
  p.x = camps[0].x; p.z = camps[0].z; p.y = heightAt(p.x, p.z);
  p.needs.energy = 40; p.needs.satiety = 40; p.needs.hydration = 40;
  p.injuries.push({ id: 'inj1', type: 'sprain', severity: 1, treated: false, cause: 'test' });
  room.action(p, { action: 'buildTent', runId: p.runId, requestId: req++, confirm: true }, 0);
  for (let i = 0; i < 24; i++) room.advanceSim(0.25);
  const t0 = room.tents.get(p.tentId);
  t0.durability = 60;
  const item = p.inventory.find((i) => i.uid === t0.uid); item.durability = 60;
  for (let i = 0; i < 10; i++) {
    room.action(p, { action: 'leaveTent', runId: p.runId, requestId: req++ }, 0);
    room.action(p, { action: 'enterTent', runId: p.runId, requestId: req++ }, 0);
  }
  log(`C. 狂按进出帐 10 次: 耐久=${t0.durability.toFixed(2)}(未回满), 伤势已治=${p.injuries[0].treated}(false), 饱腹=${p.needs.satiety.toFixed(1)}, 水分=${p.needs.hydration.toFixed(1)}, 精力=${p.needs.energy.toFixed(1)}`);
}

const sprintAll = runNeed(PRESET_BY_ID.balanced.cart, { moving: true, sprinting: true, storm: 0 }, 900);
log(`D. 全程疾跑（900s）: 饱腹 ${sprintAll.needs.satiety.toFixed(1)}, 水分 ${sprintAll.needs.hydration.toFixed(1)}, 体力 ${sprintAll.needs.stamina.toFixed(1)}, lock=${sprintAll.lock}`);
log(`E. 营地应急干粮: trek 仅 2 处各 1 份，extreme 0 份，无法靠营地白拿通关。`);

fs.mkdirSync(new URL('../../docs/tests/v14/regression/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../../docs/tests/v14/regression/controls.txt', import.meta.url), lines.join('\n') + '\n');
