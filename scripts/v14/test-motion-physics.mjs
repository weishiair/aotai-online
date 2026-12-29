// Regression for motion sync, invite expiry, gait/exhaustion, fall physics,
// assistance lifting, downhill roll and whiteout visibility parameters.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initHeightField, heightAt } from '../../public/shared/height.js';
import { routePointByDist as point, DESCENT_START, DESCENT_END } from '../../public/shared/mountain.js';
import { Room, brief, snapshot } from '../../public/shared/room.js';
import { PRESET_BY_ID, ROAM_PRESET, derive, MODES } from '../../public/shared/catalog.js';
import { footing, move, pace, criticalThreshold, fallThresholds, gradient } from '../../public/shared/movement.js';
import { restrictions, stepNeeds, addInjury } from '../../public/shared/needs.js';
import { applyHazards } from '../../public/shared/hazards.js';
import { MotionBuffer } from '../../public/js/motion-buffer.js';

const heightData = fs.readFileSync('public/shared/pass-v14.bin');
await initHeightField(heightData.buffer.slice(heightData.byteOffset, heightData.byteOffset + heightData.byteLength));

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

function actorFor(p, assisted = false) {
  const prev = p.assisted;
  p.assisted = assisted;
  const limits = restrictions(p);
  p.assisted = prev;
  return {
    v13: true, derived: derive(p.inventory, p.mode), mode: p.mode, loadout: { speedMul: 1 },
    tool: p.derived.poles ? 'poles' : 'none', stamina: p.needs.stamina, fatigue: 100 - p.needs.energy,
    tempStage: p.needs.tempStage, wet: p.needs.wet, needs: p.needs, injuries: p.injuries,
    steady: false, sprinting: false, lock: p.lock, restrictions: limits, assisted,
    shoeGripMul: limits.shoeGrip, hazardEffects: p.hazardEffects, carryingId: p.carryingId,
  };
}
let req = 1;
function act(room, p, action, extra = {}) {
  return room.action(p, { action, runId: p.runId, requestId: req++, ...extra }, room.lastWall);
}
function makeRoom(mode, send = () => {}, offline = true) {
  const room = new Room(mode, send, 10000, 263, { offline });
  room.hazardPlan = [];
  return room;
}
function cartFor(room, preset) {
  if (preset && typeof preset === 'object') return preset;
  if (room.mode === 'roam') return ROAM_PRESET.cart;
  if (room.mode === 'extreme') return PRESET_BY_ID.extreme.cart;
  return (PRESET_BY_ID[preset || 'balanced'] || PRESET_BY_ID.balanced).cart;
}
function addPlayer(room, id, preset = 'balanced') {
  const p = room.join({ id, name: '行者' + id, color: '#ffaa11' }, room.lastWall);
  const r = act(room, p, 'submitPurchase', { cart: cartFor(room, preset) });
  assert.ok(r.ok, r.reason);
  return p;
}

// ---------- 1) Exhaustion lock pace & recovery ----------
for (const [mode, lo, hi] of [['trek', 0.20, 0.28], ['extreme', 0.20, 0.26], ['roam', 0.40, 0.50]]) {
  const room = makeRoom(mode);
  const p = addPlayer(room, 1, 'balanced');
  p.needs.temp = 37; p.needs.hydration = 100; p.needs.satiety = 100;
  p.needs.stamina = 100; p.needs.energy = 100; p.lock = false;
  const normal = pace(actorFor(p), 0);
  p.needs.stamina = 0; p.needs.energy = 0;
  stepNeeds(p, 0.25, { mode: MODES[mode], dayLen: MODES[mode].dayLen, simSec: 1, alt: 2400, storm: 0, moving: true, slope: 0, night: false });
  ok(p.lock === true, `${mode} stamina=0/energy=0 triggers lock`);
  const locked = pace(actorFor(p), 0);
  const ratio = locked / normal;
  ok(ratio >= lo && ratio <= hi, `${mode} lock pace ratio ${ratio.toFixed(3)} in ${lo}..${hi}`);
  // Rest until lock clears and stamina/energy recover.
  for (let i = 0; i < MODES[mode].dayLen / 3 && (p.lock || p.needs.energy < 45); i++) {
    stepNeeds(p, 0.25, { mode: MODES[mode], dayLen: MODES[mode].dayLen, simSec: 2 + i * 0.25, alt: 2400, storm: 0, moving: false, slope: 0, night: false });
  }
  ok(p.lock === false, `${mode} rest clears lock`);
  const recovered = pace(actorFor(p), 0) / normal;
  ok(recovered > 0.9, `${mode} recovered pace ratio ${recovered.toFixed(3)} > 0.9`);
}

// ---------- 2) Assisted lifting vs healthy co-walking slowdown ----------
{
  const room = makeRoom('trek');
  const mk = () => {
    const p = addPlayer(room, 100 + Math.floor(Math.random() * 1000), 'balanced');
    p.needs.temp = 37; p.needs.hydration = 100; p.needs.satiety = 100;
    p.needs.stamina = 100; p.needs.energy = 100; p.lock = false;
    return p;
  };
  const pFrac = mk(); addInjury(pFrac, 'fracture', { cause: 'test' });
  const fracSlow = pace(actorFor(pFrac, false), 0), fracAssist = pace(actorFor(pFrac, true), 0);
  ok(fracAssist > fracSlow, `fracture assisted ${fracAssist.toFixed(3)} > unassisted ${fracSlow.toFixed(3)}`);
  ok(fracAssist / fracSlow > 1.5, 'fracture lift raises pace to ~0.58');

  const pSprain = mk(); addInjury(pSprain, 'sprain', { cause: 'test' });
  const sprainSlow = pace(actorFor(pSprain, false), 0), sprainAssist = pace(actorFor(pSprain, true), 0);
  ok(sprainAssist > sprainSlow, `sprain assisted ${sprainAssist.toFixed(3)} > unassisted ${sprainSlow.toFixed(3)}`);

  const pLock = mk(); pLock.needs.stamina = 0; pLock.needs.energy = 0; pLock.lock = true;
  const lockSlow = pace(actorFor(pLock, false), 0), lockAssist = pace(actorFor(pLock, true), 0);
  ok(lockAssist > lockSlow, `exhausted assisted ${lockAssist.toFixed(3)} > unassisted ${lockSlow.toFixed(3)}`);
  ok(lockAssist / lockSlow > 1.5, 'exhaustion lift raises pace to ~0.50');

  const pHealthy = mk();
  const healthySlow = pace(actorFor(pHealthy, false), 0), healthyAssist = pace(actorFor(pHealthy, true), 0);
  ok(healthyAssist < healthySlow, `healthy assisted ${healthyAssist.toFixed(3)} < unassisted ${healthySlow.toFixed(3)}`);
  ok(Math.abs(healthyAssist / healthySlow - 0.82) < 0.01, 'healthy assisted co-walk slows by 0.82');
}

// ---------- 3) Any steep downhill can slip and roll; brace/release stays safe ----------
function ridgeRun(s, mode, response, seconds = 10) {
  const a = { ...footing(), mode, loadout: { speedMul: 1 }, tool: 'poles', stamina: 100, fatigue: 0, tempStage: 0, wet: 0,
    injury: 0, pos: point(s), pos0: point(s) };
  const p = a.pos, q = point(s + 3);
  const len = Math.hypot(q.x - p.x, q.z - p.z);
  const input = { x: (q.x - p.x) / len, z: (q.z - p.z) / len, sprint: response !== 'steady' };
  a.steady = response === 'steady';
  let slip, fall, settle, recover, initialImpact;
  for (let i = 0; i < Math.round(60 * seconds); i++) {
    const t = i / 60;
    const brake = slip != null && t - slip > 0.3;
    const inp = brake && response === 'release' ? { x: 0, z: 0 } : input;
    move(a, inp, 1 / 60, heightAt, heightAt, 1);
    if (a.sliding && slip == null) slip = t;
    if (a.fallLeft && fall == null) { fall = t; initialImpact = a.impact; }
    if (a.fallSettled && settle == null) settle = t;
    if (a.recover) { recover = t; break; }
  }
  return { a, slip, fall, settle, recover, initialImpact };
}
{
  ok(2008 < DESCENT_START || 2008 > DESCENT_END, 'test slope lies outside the legacy descent-only zone');
  const rush = ridgeRun(2008, 'trek', 'rush');
  ok(rush.slip != null && rush.fall != null, 'trek steep downhill sprint slips and falls');
  ok(rush.a.tumbleDist > 0 && rush.a.tumbleDrop > 0, 'gravity roll accumulates distance and drop');
  ok(rush.settle != null && rush.a.fallSettled, 'roll settles on gentler ground');
  ok(rush.recover != null, 'stand-up recovery finishes and control returns');
  ok(rush.a.impact >= rush.initialImpact, 'final impact includes roll result');
  ok(!rush.a.critical, 'moderate roll stays below critical for trek');

  for (const response of ['steady', 'release']) {
    const safe = ridgeRun(2008, 'trek', response, 5);
    ok(safe.fall == null && safe.a.fallLeft === 0 && !safe.a.tumbling, `${response} prevents falling on steep downhill`);
  }

  // Synthetic slope comparison: steeper + longer roll yields higher severity.
  const synthetic = (grade) => {
    const h = (x) => -grade * x;
    const a = { ...footing(), mode: 'trek', loadout: { speedMul: 1 }, tool: 'poles', stamina: 100, fatigue: 0, tempStage: 0,
      wet: 0, injury: 0, pos: { x: 0, y: 0, z: 0 } };
    let initialImpact, finalImpact;
    for (let i = 0; i < 60 * 9; i++) {
      move(a, { x: -1, z: 0, sprint: true }, 1 / 60, h, h, 1);
      if (a.fallLeft && initialImpact == null) initialImpact = a.impact;
      if (a.fallSettled && finalImpact == null) { finalImpact = a.impact; break; }
      if (a.recover) break;
    }
    return { a, initialImpact, finalImpact };
  };
  const gentle = synthetic(0.35), steep = synthetic(0.8);
  ok(steep.a.tumbleDist > gentle.a.tumbleDist && steep.a.tumbleDrop > gentle.a.tumbleDrop, 'steeper slope rolls farther and drops more');
  ok(steep.a.impact > gentle.a.impact, 'larger roll distance/drop raises final severity');
  ok(steep.a.critical && !gentle.a.critical, 'steep long roll crosses critical while gentle roll stays light');
}

// ---------- 4) Room graded fall penalties + settlement upgrade (no double count) ----------
{
  const room = makeRoom('trek');
  const p = addPlayer(room, 7, 'balanced');
  p.needs.health = 100; p.needs.stamina = 100; p.needs.wet = 0; p.injuries = []; p.stats.falls = 0; p.lastFallSim = -99;
  // Moderate initial hit -> sprain, then roll settlement upgrades to fracture.
  let r = act(room, p, 'slipFall', { severity: 1.7 });
  ok(r.ok, 'moderate slipFall accepted');
  ok(p.stats.falls === 1, 'initial fall counts once');
  ok(p.injuries.some((i) => i.type === 'sprain'), 'moderate fall causes sprain');
  const healthAfterModerate = p.needs.health, wetAfterModerate = p.needs.wet, staminaAfterModerate = p.needs.stamina;
  ok(healthAfterModerate >= 86 && healthAfterModerate <= 94, `moderate health loss 6..14 (health=${healthAfterModerate.toFixed(1)})`);
  ok(Math.abs(staminaAfterModerate - 75) < 0.01, 'moderate stamina -25');
  ok(Math.abs(wetAfterModerate - 0.12) < 1e-6, 'moderate wet +0.12');
  // Force settlement inside the allowed window.
  room.simSec += 1;
  r = act(room, p, 'slipFall', { severity: 2.2, settle: true });
  ok(r.ok, 'fall settlement accepted');
  ok(p.stats.falls === 1, 'settlement does not double count falls');
  ok(p.injuries.some((i) => i.type === 'fracture') && !p.injuries.some((i) => i.type === 'sprain'), 'severe upgrade replaces sprain with fracture');
  ok(p.needs.health <= 82 && p.needs.health >= 70, `severe health loss 18..30 (health=${p.needs.health.toFixed(1)})`);
  ok(Math.abs(p.needs.stamina - 68) < 0.01, 'severe stamina total -32');
  ok(Math.abs(p.needs.wet - 0.16) < 1e-6, 'severe wet total +0.16');

  // Light fall stays light and gentle in roam.
  const room2 = makeRoom('trek');
  const light = addPlayer(room2, 8, 'balanced');
  light.needs.health = 100; light.needs.stamina = 100; light.needs.wet = 0; light.injuries = []; light.stats.falls = 0; light.lastFallSim = -99;
  act(room2, light, 'slipFall', { severity: 1.2 });
  ok(light.needs.health === 100 && light.injuries.length === 0, 'light fall does not hurt health or injure');
  ok(light.needs.stamina <= 85 && light.needs.stamina >= 80, `light stamina loss 15..20 (${light.needs.stamina.toFixed(1)})`);
  ok(light.needs.wet >= 0.06 && light.needs.wet <= 0.10, `light wet +0.06..0.10 (${light.needs.wet.toFixed(3)})`);

  const roomRoam = makeRoom('roam');
  const roamP = addPlayer(roomRoam, 9, 'balanced');
  roamP.needs.health = 100; roamP.needs.stamina = 100; roamP.needs.wet = 0; roamP.injuries = []; roamP.stats.falls = 0; roamP.lastFallSim = -99;
  act(roomRoam, roamP, 'slipFall', { severity: 2.6 });
  ok(roamP.needs.health === 100 && roamP.injuries.length === 0 && !roamP.down, 'roam fall remains gentle and non-lethal');
  ok(roamP.needs.stamina < 100 && roamP.needs.wet > 0, 'roam fall still costs a little stamina and wetness');

  // Critical hit knocks down immediately.
  const room3 = makeRoom('trek');
  const crit = addPlayer(room3, 10, 'balanced');
  crit.needs.health = 100; crit.stats.falls = 0; crit.lastFallSim = -99;
  act(room3, crit, 'slipFall', { severity: criticalThreshold('trek') + 0.05 });
  ok(crit.down?.cause === 'fall', 'critical fall triggers fall knockdown');

  // Real rolled fall from steep downhill applies graded penalties through the room.
  const rushData = ridgeRun(2660, 'trek', 'rush');
  const room4 = makeRoom('trek');
  const rolled = addPlayer(room4, 11, 'balanced');
  rolled.needs.health = 100; rolled.needs.stamina = 100; rolled.needs.wet = 0; rolled.injuries = []; rolled.stats.falls = 0; rolled.lastFallSim = -99;
  act(room4, rolled, 'slipFall', { severity: rushData.initialImpact });
  room4.simSec += 1;
  act(room4, rolled, 'slipFall', { severity: rushData.a.impact, settle: true });
  ok(rolled.stats.falls === 1, 'rolled fall counted once');
  ok(rolled.needs.health < 100 && rolled.needs.wet >= 0.15, 'rolled fall applies health and snow wetness penalties');
  ok(rolled.injuries.some((i) => i.type === 'fracture'), 'rolled severe fall causes fracture');

  // Extreme mode keeps critical=1.94 while spacing moderate/severe bands so fracture is reachable.
  const extBands = fallThresholds('extreme');
  ok(extBands.moderate === 1.35 && extBands.severe === 1.7 && extBands.critical === 1.94,
    'extreme fallThresholds keep critical=1.94 with reachable fracture band');
  const roomExt = makeRoom('extreme');
  const extLight = addPlayer(roomExt, 12, 'extreme');
  extLight.needs.health = 100; extLight.needs.stamina = 100; extLight.needs.wet = 0; extLight.injuries = []; extLight.lastFallSim = -99;
  act(roomExt, extLight, 'slipFall', { severity: 1.25 });
  ok(extLight.needs.health === 100 && extLight.injuries.length === 0 && !extLight.down, 'extreme <1.35 stays light');

  const extMod = addPlayer(roomExt, 13, 'extreme');
  extMod.needs.health = 100; extMod.needs.stamina = 100; extMod.needs.wet = 0; extMod.injuries = []; extMod.stats.falls = 0; extMod.lastFallSim = -99;
  act(roomExt, extMod, 'slipFall', { severity: 1.5 });
  ok(extMod.injuries.some((i) => i.type === 'sprain') && !extMod.down, 'extreme 1.35..1.7 causes sprain');
  ok(extMod.needs.health >= 86 && extMod.needs.health <= 94, `extreme moderate health 6..14 (health=${extMod.needs.health.toFixed(1)})`);
  roomExt.simSec += 1;
  act(roomExt, extMod, 'slipFall', { severity: 1.82, settle: true });
  ok(extMod.stats.falls === 1, 'extreme settlement does not double count falls');
  ok(extMod.injuries.some((i) => i.type === 'fracture') && !extMod.injuries.some((i) => i.type === 'sprain') && !extMod.down,
    'extreme 1.7..1.94 upgrades sprain to fracture without knockdown');
  ok(extMod.needs.health >= 70 && extMod.needs.health <= 82, `extreme severe health 18..30 (health=${extMod.needs.health.toFixed(1)})`);

  const extCrit = addPlayer(roomExt, 14, 'extreme');
  extCrit.needs.health = 100; extCrit.injuries = []; extCrit.lastFallSim = -99;
  act(roomExt, extCrit, 'slipFall', { severity: 1.94 });
  ok(extCrit.down?.cause === 'fall', 'extreme >=1.94 triggers fall knockdown');

  // v13 actors must not double-count poles (derived.imbalanceMul already applies 0.82).
  const roomPoles = makeRoom('extreme');
  const withPoles = addPlayer(roomPoles, 15, 'extreme');
  const noPolesCart = { ...PRESET_BY_ID.extreme.cart, poles: 0 };
  const noPoles = addPlayer(roomPoles, 16, noPolesCart);
  const runSlopeDanger = (p, toolOverride) => {
    const h = (x) => -0.45 * x;
    const a = {
      ...footing(), ...actorFor(p), tool: toolOverride,
      pos: { x: 1000, y: 0, z: 1000 },
    };
    for (let i = 0; i < 30; i++) move(a, { x: 1, z: 0, sprint: false }, 1 / 60, h, h, 0.4);
    return a.danger;
  };
  const dPolesTool = runSlopeDanger(withPoles, 'poles');
  const dPolesNone = runSlopeDanger(withPoles, 'none');
  const dNoPoles = runSlopeDanger(noPoles, 'none');
  ok(dPolesTool > 0 && Math.abs(dPolesTool - dPolesNone) < 1e-9,
    `v13 crossingRisk does not double-count tool=poles (${dPolesTool.toFixed(4)} vs ${dPolesNone.toFixed(4)})`);
  ok(dPolesTool < dNoPoles, `v13 poles still reduce slope danger via derived.imbalanceMul (${dPolesTool.toFixed(4)} < ${dNoPoles.toFixed(4)})`);

  // Grip cleats give modest dry-slope benefit (< poles) and specifically mitigate black ice without making ice safer than dry ground.
  const gripOnlyCart = { ...noPolesCart, grip: 1 };
  const withGrip = addPlayer(roomPoles, 17, gripOnlyCart);
  ok(Math.abs(withGrip.derived.imbalanceMul - withGrip.derived.tier.imbalanceMul * 0.92) < 1e-9,
    `grip sets dry imbalanceMul to 0.92 (${withGrip.derived.imbalanceMul})`);
  const dGripDry = runSlopeDanger(withGrip, 'none');
  ok(dPolesTool < dGripDry && dGripDry < dNoPoles,
    `dry slope danger: poles (${dPolesTool.toFixed(4)}) < grip (${dGripDry.toFixed(4)}) < bare (${dNoPoles.toFixed(4)})`);

  const iceEv = { id: 'ice-test', kind: 'ice', phase: 'active', x: 1000, z: 1000, radius: 70, seed: 1 };
  const iceFx = (p, steady) => {
    p.x = 1000; p.z = 1000;
    return applyHazards(roomPoles, p, 0.25, {
      mode: MODES.extreme, simSec: 10, inTent: false, moving: true, steady, sheltered: false,
      hazards: [iceEv], derived: p.derived,
    }).effects;
  };
  const fxBareNorm = iceFx(noPoles, false);
  const fxBareSteady = iceFx(noPoles, true);
  const fxGripNorm = iceFx(withGrip, false);
  const fxGripSteady = iceFx(withGrip, true);
  for (const [label, fx] of [['bare', fxBareNorm], ['bare+steady', fxBareSteady], ['grip', fxGripNorm], ['grip+steady', fxGripSteady]]) {
    ok(fx.imbalanceMul >= 1 && fx.gripMul === 1, `ice ${label} keeps imbalanceMul>=1 (${fx.imbalanceMul}) and gripMul===1 (${fx.gripMul})`);
  }
  ok(fxBareNorm.imbalanceMul > fxBareSteady.imbalanceMul && fxBareSteady.imbalanceMul > fxGripNorm.imbalanceMul && fxGripNorm.imbalanceMul > fxGripSteady.imbalanceMul,
    `ice imbalanceMul monotonic: ${fxBareNorm.imbalanceMul} > ${fxBareSteady.imbalanceMul} > ${fxGripNorm.imbalanceMul} > ${fxGripSteady.imbalanceMul}`);

  const runIceDanger = (p, hazardEffects, steady = false, grade = 0.45, storm = 0.4) => {
    const h = (x) => -grade * x;
    const a = { ...footing(), ...actorFor(p), steady, hazardEffects, pos: { x: 1000, y: 0, z: 1000 } };
    for (let i = 0; i < 30; i++) move(a, { x: 1, z: 0, sprint: false }, 1 / 60, h, h, storm);
    return a.danger;
  };
  const dGripIce = runIceDanger(withGrip, fxGripNorm, false);
  const dBareIce = runIceDanger(noPoles, fxBareNorm, false);
  ok(dGripDry < dGripIce && dGripIce < dBareIce,
    `ice never safer than dry with grip, and grip mitigates ice (${dGripDry.toFixed(4)} < ${dGripIce.toFixed(4)} < ${dBareIce.toFixed(4)})`);
  // On a steep steady descent, ice + steady must remain at least as risky as dry + steady.
  const dBareDrySteady = runIceDanger(noPoles, null, true, 1.05, 1);
  const dBareIceSteady = runIceDanger(noPoles, fxBareSteady, true, 1.05, 1);
  ok(dBareIceSteady > dBareDrySteady && dBareDrySteady > 0,
    `steady on ice (${dBareIceSteady.toFixed(4)}) stays riskier than steady on dry (${dBareDrySteady.toFixed(4)})`);
}

// ---------- 5) Invite expiry after 20s + snapshot fallback ----------
{
  const msgs = [];
  const room = makeRoom('trek', (id, msg) => msgs.push({ id, msg }), false);
  const a = addPlayer(room, 21, 'balanced');
  const b = addPlayer(room, 22, 'balanced');
  ok(act(room, a, 'team', { targetId: b.id, targetRun: b.runId }).ok, 'team invite sent');
  ok(b.invite && b.invite.untilSim === room.simSec + 20, 'invite carries 20s deadline');
  for (let i = 0; i < 84; i++) room.advanceSim(0.25);
  ok(b.invite === null, 'invite expires on server after 20s');
  ok(snapshot(b, room).invite === null, 'snapshot().invite is null after expiry');
  ok(msgs.some((m) => m.id === a.id && m.msg.t === 'toast' && /邀请已超时/.test(m.msg.msg || '')), 'initiator receives expiry toast');
}

// ---------- 6) Room.pos relays motion fields and tolerates downhill rolling ----------
{
  const room = makeRoom('trek', () => {}, false);
  const p = addPlayer(room, 31, 'balanced');
  const q = addPlayer(room, 32, 'balanced');
  const pt = point(2660);
  Object.assign(p, { x: pt.x, y: heightAt(pt.x, pt.z), z: pt.z });
  p.moveBudget = undefined; p.lastPosProcessedWall = undefined;
  const g = gradient(heightAt, p.x, p.z);
  const dx = -g.gx / g.grade, dz = -g.gz / g.grade;
  const step = 6;
  const tx = p.x + dx * step, tz = p.z + dz * step;
  let now = 300000;
  const accepted = room.pos(p, {
    runId: p.runId, x: tx, y: heightAt(tx, tz), z: tz, ry: 0,
    sliding: true, fallLeft: 2.5, fallYaw: 0.4, tumbling: true, exhausted: true, motionSpeed: 5, sampleMs: 1,
  }, now);
  ok(accepted, 'downhill rolling displacement accepted');
  const b = brief(p, q);
  ok(b.sliding === true && b.fallLeft === 2.5 && Math.abs(b.fallYaw - 0.4) < 1e-9 && b.tumbling === true && b.exhausted === true,
    'Room.pos stores and brief relays sliding/fallLeft/fallYaw/tumbling/exhausted');
  // Field range validation.
  const small = room.pos(p, { runId: p.runId, x: p.x + dx * 0.1, y: heightAt(p.x + dx * 0.1, p.z + dz * 0.1), z: p.z + dz * 0.1,
    sliding: true, fallLeft: 999, fallYaw: 99, tumbling: true, exhausted: true }, now + 200);
  ok(small, 'small rolling step accepted');
  const clamped = brief(p, q);
  ok(clamped.fallLeft <= 8 && Math.abs(clamped.fallYaw) <= Math.PI * 2 + 1e-9, 'fallLeft/fallYaw clamped to sane ranges');

  // Same large jump without rolling flags is still rejected (anti-cheat intact).
  const roomN = makeRoom('trek', () => {}, false);
  const pn = addPlayer(roomN, 33, 'balanced');
  Object.assign(pn, { x: pt.x, y: heightAt(pt.x, pt.z), z: pt.z });
  pn.moveBudget = undefined; pn.lastPosProcessedWall = undefined;
  ok(!roomN.pos(pn, { runId: pn.runId, x: tx, y: heightAt(tx, tz), z: tz, ry: 0 }, now + 1000), 'non-rolling teleport still rejected');
  // Rolling uphill does not get the downhill tolerance.
  const roomU = makeRoom('trek', () => {}, false);
  const pu = addPlayer(roomU, 34, 'balanced');
  Object.assign(pu, { x: pt.x, y: heightAt(pt.x, pt.z), z: pt.z });
  pu.moveBudget = undefined; pu.lastPosProcessedWall = undefined;
  ok(!roomU.pos(pu, { runId: pu.runId, x: pt.x - dx * step, y: heightAt(pt.x - dx * step, pt.z - dz * step), z: pt.z - dz * step,
    ry: 0, sliding: true, fallLeft: 2.5, tumbling: true }, now + 2000), 'rolling uphill large jump remains rejected');
}

// ---------- 7) MotionBuffer motionSpeed sampling + whiteout parameters ----------
{
  const mb = new MotionBuffer({ x: 0, y: 0, z: 0, ry: 0, motionSpeed: 0, sampleMs: 0 }, 0);
  mb.push({ x: 1, y: 0, z: 0, ry: 0, motionSpeed: 2, sampleMs: 100 }, 100, false);
  const out = {};
  mb.sample(200, out);
  ok(Math.abs(out.x - 0.5) < 1e-6 && Math.abs(out.motionSpeed - 1) < 1e-6, 'MotionBuffer interpolates motionSpeed at same delay');
  mb.sample(250, out);
  ok(Math.abs(out.x - 1) < 1e-6 && Math.abs(out.motionSpeed - 2) < 1e-6, 'MotionBuffer returns latest delayed motionSpeed');
  const legacy = new MotionBuffer({ x: 0, y: 0, z: 0, ry: 0, sampleMs: 0 }, 0);
  legacy.push({ x: 2, y: 0, z: 0, ry: 0, sampleMs: 100 }, 100, false);
  legacy.sample(250, out);
  ok(out.motionSpeed === undefined && out.x === 2, 'MotionBuffer tolerates samples without motionSpeed');

  const worldSrc = fs.readFileSync('public/js/world.js', 'utf8');
  ok(/STORM\s*=\s*\{[^}]*fogDen:\s*0\.072/.test(worldSrc), 'front whiteout fogDen tightened to 0.072');
  ok(/fog:\s*0xd2dce4/.test(worldSrc), 'day whiteout fog color is bright snow gray');
  ok(/whiteout\s*\*\s*\.12/.test(worldSrc), 'local whiteout density coefficient is 0.12');
  ok(/farClear\s*=\s*lerp\(lerp\(220,\s*22,\s*front\),\s*8,\s*whiteout\)/.test(worldSrc), 'waypoint farClear tightened for front/whiteout');
  ok(/farEnd\s*=\s*lerp\(lerp\(340,\s*36,\s*front\),\s*16,\s*whiteout\)/.test(worldSrc), 'waypoint farEnd tightened for front/whiteout');
  const nearCount = Number((worldSrc.match(/snowNear\s*=\s*makeSnow\((\d+)/) || [])[1]);
  const spinCount = Number((worldSrc.match(/const spinCount\s*=\s*(\d+)/) || [])[1]);
  ok(nearCount > 680 && spinCount > 380, `near snow (${nearCount}) and spindrift (${spinCount}) increased`);
  const css = fs.readFileSync('public/v13.css', 'utf8');
  ok(css.includes('--storm-veil') && css.includes('#stormFx::after'), 'CSS adds central milky storm veil');
  const mainSrc = fs.readFileSync('public/js/main.js', 'utf8');
  ok(mainSrc.includes('updateStormFx') && mainSrc.includes('--storm-veil'), 'main updates storm veil variable');
}

console.log(`PASS motion/physics: ${checks} assertions`);
