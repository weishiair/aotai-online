// 鳌太线 v1.3 · 主入口：采购 → 出发 → 行走预测 → 房间权威裁定 → 营地/救援/叙事 → 终局与纪念卡。
import * as THREE from 'three';
import {
  WAYPOINTS, ROUTE_LENGTH, ROUTE_KM, routePointByDist, worldYToAlt, MAP_VERSION, WORLD_W, WORLD_D, ALT_SCALE, RIDGE_START,
} from '/shared/mountain.js';
import { initHeightField, heightAt, surfaceHeightAt } from '/shared/height.js';
import { groundY } from './relief.js';
import { loadAlpine, bindQuality } from './alpine.js';
import { initWorld } from './world.js';
import { bindRenderBudget } from './render-budget.js';
import * as playerApi from './player.js';
import { initFitting } from './fitting.js';
import { MotionBuffer } from './motion-buffer.js';
import { Net } from './net.js';
import * as ui from './hud-v13.js';
import { travellers } from './travellers.js';
import { titles } from '/shared/stories.js';
import { field, equip } from './field.js';
import { Room, brief, snapshot } from '/shared/room.js';
import { MODES, ITEMS, derive, PRESET_BY_ID, ROAM_PRESET, validateCart } from '/shared/catalog.js';
import { nearestWaypoint, distance, goal, mileage, canFinish, camps } from '/shared/progress.js';
import { move, footing } from '/shared/movement.js';
import { tempStageOf, restrictions, effectiveCap } from '/shared/needs.js';
import { sampleV13, v13Day, v13Front, manualV13 } from '/shared/weather.js';
import { evaluateCamp, taskDuration, sleepSimSeconds } from '/shared/camp.js';
import { STORIES, STORY_NODE_BY_ID, ENV_TRACES, STORY_NODES, narrativeNodes, nearNarrativeNode } from '/shared/sites.js';
import { SaveStore } from '/shared/saves.js';
import { initShop } from './shop.js';
import { createMapView } from './map-view.js';

const { createHiker, animateHiker, showBubble, setDowned, disposeSprite } = playerApi;
const setTent = playerApi.setTent || playerApi.setCamping;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerpAngle = (a, b, t) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const fmtTime = ui.fmtTime;

await Promise.all([initHeightField(), loadAlpine()]);

const world = initWorld($('app'));
const { scene, camera, renderer } = world;
const scenery = field(scene, camera);
const recovered = travellers(scene, disposeHiker, world.collision.surface);
bindQuality(world);
bindRenderBudget(world);

const headlamp = new THREE.SpotLight(0xfff4d6, 0, 58, Math.PI / 5.2, 0.55, 1.3);
headlamp.castShadow = false; headlamp.visible = false;
scene.add(headlamp, headlamp.target);

// 场景帐篷容器（不挂在角色节点下，玩家离线/倒下/观战也不影响他人帐篷与遮蔽）。
const tentLayer = new THREE.Group();
tentLayer.name = 'v13-tents';
scene.add(tentLayer);
const tentModels = new Map();
const dropLayer = new THREE.Group();
dropLayer.name = 'v13-drops';
scene.add(dropLayer);
const dropModels = new Map();
const memorialLayer = new THREE.Group();
memorialLayer.name = 'v13-memorials';
scene.add(memorialLayer);
let memorialKey = '';
const dangerLayer = new THREE.Group();
dangerLayer.name = 'v13-hazards';
scene.add(dangerLayer);

let narrative = null, audioSys = null;
try { const m = await import('/js/narrative-view.js'); narrative = m.initNarrative?.(scene, world.collision.surface) || null; } catch (e) { console.warn('narrative-view 尚未就绪', e); }
let NarrativeAudioClass = null;
try { const m = await import('/js/audio-v13.js'); NarrativeAudioClass = m.NarrativeAudio || null; } catch (e) { console.warn('audio-v13 尚未就绪', e); }
let cardApi = null;
try { cardApi = await import('/js/card.js'); } catch {}

const net = new Net();
const remotes = new Map();
let self = null, run = null, solo = null, soloPlayer = null;
let lastSaveAt = 0, lastSimForSave = 0, saveDirty = false, lastSavedSimText = '';
let savingDisabledReason = '';
let resumeInfo = { token: null, playerId: null, mode: null };
let spectatingId = null;
let legacyStory = null;
let simplifyVictims = false;
let climate = null;
let markers = [];
let guideOpenOnce = false;

const state = {
  joined: false, offline: false, id: null, name: '', color: '#7fdcff', mode: 'trek', nav: true,
  pos: new THREE.Vector3(), ry: 1.24, yaw: 1.24, pitch: 0.15, dist: 6.8,
  stamina: 100, temp: 37, tempStage: 0, fatigue: 0, wet: 0, injury: 0, injuries: [],
  camping: false, insideTent: false, inTent: false, tentId: null, building: 0,
  downed: false, downCause: null, finished: false, finishSec: null, outcome: null,
  joy: { x: 0, y: 0 }, touchJump: false, touchSprint: false, steady: false, sprinting: false,
  muted: false, headlampOn: false, weatherPhase: 'sunny', weatherRemainSec: 0, weatherRecvAt: 0, wind: 1,
  lastWp: WAYPOINTS[0], visited: new Set(), localCairns: [], disconnected: false,
  hazardEffects: null, restrictions: restrictions({ needs: { stamina: 100, energy: 100 }, injuries: [] }),
  nearbyNode: null, nearbyDowned: null, nearbyWater: null, spectating: false,
};
const localActor = { pos: state.pos, mode: 'trek', loadout: { speedMul: 1, coldMul: 1 }, tool: 'poles', ...footing() };
const keys = new Set();
const clock = new THREE.Clock();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const BOUND_X = WORLD_W / 2 - 20, BOUND_Z = WORLD_D / 2 - 20;

function storage() { try { return window.localStorage; } catch { return null; } }
const saves = new SaveStore(storage());

// ---------------- 采购视图 ----------------
const shop = initShop({ clickPreviewOnTry: false });
shop.applyDefaultPreset?.();
const outfitIds = { light: 'light', balanced: 'balanced', heavy: 'heavy' };
let outfitChoice = 'balanced';
function applyOutfitChoice(id) {
  outfitChoice = outfitIds[id] || 'balanced';
  document.querySelectorAll('#loadoutCards .loadout-card').forEach((b) => {
    const on = b.dataset.loadout === outfitChoice;
    b.classList.toggle('selected', on); b.setAttribute('aria-checked', String(on));
  });
  if ($('packInfo')) $('packInfo').textContent = document.querySelector(`#loadoutCards [data-loadout="${outfitChoice}"]`)?.dataset.detail || '';
}
document.querySelectorAll('#loadoutCards .loadout-card').forEach((b) => b.addEventListener('click', () => applyOutfitChoice(b.dataset.loadout)));

function syncSimplifyDefaultForMode(mode) {
  const el = $('simplifyVictims');
  if (el && !el.dataset.userTouched) el.checked = mode === 'roam';
  simplifyVictims = el ? el.checked : mode === 'roam';
}
$('simplifyVictims')?.addEventListener('change', () => {
  $('simplifyVictims').dataset.userTouched = '1';
  simplifyVictims = $('simplifyVictims').checked;
});
syncSimplifyDefaultForMode($('mode')?.value || 'trek');

function refreshContinueButton() {
  const mode = $('mode').value;
  syncSimplifyDefaultForMode(mode);
  const res = saves.load(mode);
  const btn = $('continueBtn');
  if (res.ok && res.payload?.player && !res.payload.player.outcome) {
    btn.hidden = false;
    btn.textContent = `离线继续 · ${MODES[mode].name}`;
    const secs = Math.round(res.payload.player.activitySec || 0);
    $('resumeNote').querySelector('span').textContent = `发现本机离线存档：已活动 ${fmtTime(secs)}${res.recoveredFromBackup ? '（由有效备份恢复）' : ''}，关闭期间未消耗资源。`;
  } else {
    btn.hidden = true;
    $('resumeNote').querySelector('span').textContent = res.error
      ? `存档提示：${res.error}。你可以开始新局覆盖（需确认），或继续离线独行。`
      : '离线独行会按模式保存 1 个继续槽与 1 份有效备份，关闭期间不消耗资源。';
  }
  $('resumeNote').dataset.mode = mode;
}
$('mode').addEventListener('change', () => { refreshContinueButton(); });

// ---------------- 传输层：离线本地 Room 与联机共用 ----------------
let reqSeq = 1;
const pending = new Map();

function localTransmit(packet) {
  if (!solo || !soloPlayer) return;
  const now = Date.now();
  if (packet.t === 'pos') solo.pos(soloPlayer, packet, now);
  else if (packet.t === 'action') solo.action(soloPlayer, packet, now);
}
function transmit(packet) { if (state.offline || !net.ws) localTransmit(packet); else net.send(packet); }

function action(kind, extra = {}, { silent = false, force = false } = {}) {
  if (!run && kind !== 'submitPurchase') return null;
  if (!force && (state.disconnected || state.resetting)) return null;
  const reqId = Math.max(++reqSeq, (run?.maxRequest || 0) + 1);
  reqSeq = reqId;
  const packet = { t: 'action', action: kind, requestId: reqId, runId: run?.runId ?? null, ...extra };
  pending.set(reqId, { packet, at: performance.now(), retries: 0 });
  transmit(packet);
  return packet;
}

function syncDerivedToLocal() {
  if (!run) return;
  const n = run.needs || {};
  localActor.mode = state.mode;
  localActor.v13 = true;
  localActor.derived = run.derived || derive(run.inventory || [], state.mode);
  localActor.loadout = { speedMul: 1, coldMul: 1, label: run.derived?.tier?.label || '标准' };
  localActor.tool = localActor.derived.poles ? 'poles' : 'none';
  localActor.stamina = n.stamina ?? 100;
  localActor.fatigue = 100 - (n.energy ?? 100);
  localActor.temp = n.temp ?? 37;
  localActor.tempStage = n.tempStage || 0;
  localActor.wet = n.wet || 0;
  localActor.needs = n;
  localActor.injury = (run.injuries || []).some((i) => (i.type === 'sprain' || i.type === 'fracture') && !i.treated) ? 1 : 0;
  localActor.lock = !!run.lock || n.stamina <= 0;
  localActor.carryingId = run.carryingId || null;
  localActor.restrictions = restrictions({ needs: n, injuries: run.injuries || [], altitude: run.altitude, assisted: !!run.assisted, carryingId: run.carryingId, shoeDurability: run.shoeDurability ?? 100 });
  localActor.shoeGripMul = localActor.restrictions.shoeGrip || 1;
  localActor.hazardEffects = run.hazardEffects || null;
  localActor.ropePartnerStable = !!run.ropePartner && isRopeMateStable(run.ropePartner);
  state.stamina = n.stamina ?? 100; state.temp = n.temp ?? 37; state.tempStage = n.tempStage || 0;
  state.fatigue = localActor.fatigue; state.wet = n.wet || 0; state.injury = localActor.injury;
  state.injuries = run.injuries || []; state.restrictions = localActor.restrictions;
}

function isRopeMateStable(otherId) {
  const r = remotes.get(otherId);
  if (!r) return false;
  return !r.t.down && r.t.connected !== false && distance(r.t, state.pos) < 18 && !r.t.fallLeft;
}

// 离线权威事件与回执桥接到同一 net.emit 分发器（与联机完全同一处理函数）。
function deliverLocal(_playerId, msg) { net.emit(msg.t, typeof structuredClone === 'function' ? structuredClone(msg) : JSON.parse(JSON.stringify(msg))); }

// ---------------- 状态接收（fresh / accept / updateLocal 统一） ----------------
function resetMotionLocal() {
  keys.clear(); state.joy.x = state.joy.y = 0; state.touchJump = state.touchSprint = false;
  Object.assign(localActor, footing(), { danger: 0, sliding: false, fallLeft: 0, recover: 2, sprinting: false });
  touchJoyReset();
}
function touchJoyReset() { const knob = $('joyKnob'); if (knob) knob.style.translate = '0px 0px'; }

function freshStateFromSnapshot(s) {
  if (!s) return;
  pending.clear();
  run = null;
  resetMotionLocal();
  state.visited = new Set();
  state.lastWp = WAYPOINTS[0];
  state.downed = false; state.finished = false; state.outcome = null; state.finishSec = null;
  spectatingId = null; state.spectating = false;
  $('finishOverlay').hidden = true; $('collapseOverlay').hidden = true;
  ui.closeModals();
  for (const p of remotes.values()) { p.t.down = null; }
  scenery.reset();
  markers = []; world.syncPlayerCairns([]); scenery.signs([]);
  if (s && s.runId) state.runId = s.runId;
  accept(s, { initial: true });
}

let lastAcceptedVersion = -1;
function accept(s, { initial = false } = {}) {
  if (!s) return;
  if (run && s.stage === 'shopping' && run.stage !== 'shopping' && s.runId == null) {
    handleResetToShop(s);
    return;
  }
  if (run && s.runId !== run.runId) {
    // 换局：清空上一局客户端残留轨迹/标点/选中目标/帐篷内状态
    if (s.runId || initial) { run = null; return freshStateFromSnapshot(s); }
    if (run.stage !== 'shopping') return;
  }
  if (run && typeof s.version === 'number' && s.version < run.version && !initial) return;
  if (run && typeof s.maxRequest === 'number' && s.maxRequest > reqSeq) reqSeq = s.maxRequest;
  const prevVisited = state.visited.size;
  const prevOutcome = run?.outcome;
  run = s;
  syncDerivedToLocal();
  if (s.progress?.visited) {
    for (const i of s.progress.visited) {
      const w = WAYPOINTS[i]; if (!w) continue;
      if (!state.visited.has(w.name)) {
        state.visited.add(w.name);
        state.lastWp = w;
        if (!initial && state.joined) {
          ui.toast(`到达 ${w.name} · ${w.alt} m`);
          moment(`到达 ${w.name}`);
        }
      }
    }
  }
  if (run.team && tracking && !tracking.team && run.teammate?.id === tracking.id) tracking.team = run.team;
  const pos = s.x !== undefined && s.x !== null ? s.x : state.pos.x;
  const z = s.z !== undefined ? s.z : state.pos.z;
  const y = s.y !== undefined && s.y !== null ? s.y : surfaceHeightAt(pos, z);
  const drift = Math.hypot(pos - state.pos.x, z - state.pos.z);
  const enteringTent = s.tentId && s.tentId !== state.tentId;
  if (enteringTent) {
    resetMotionLocal();
    $('tentTarget').value = 'self';
    $('tentStove').replaceChildren();
  }
  if (state.tentId && !s.tentId && $('campDialog').open) $('campDialog').close();
  if (initial || enteringTent || drift > 6 || s.stage !== 'active' || s.down) {
    state.pos.set(pos, y, z);
    localActor.vy = 0; localActor.grounded = true;
  }
  const isSelfSnapshot = s.derived !== undefined || s.needs !== undefined || s.receipt !== undefined;
  const inTentByState = !!(s.tentId && (s.activity === 'inside' || s.activity === 'sleeping' || s.activity === 'busy' || s.mv === 3));
  state.insideTent = inTentByState;
  state.camping = inTentByState;
  state.tentId = s.tentId || null;
  ui.setCamp(inTentByState);
  if (self) self.body.visible = !inTentByState && !state.downed;

  if (isSelfSnapshot) {
    const isDown = s.stage === 'down' || !!s.down;
    if (isDown && !state.downed) enterDownVisual(s);
    else if (!isDown && state.downed) leaveDownVisual();

    state.outcome = s.outcome || null;
    state.finished = s.stage === 'ended' || !!s.outcome;
    if (state.finished) {
      state.finishSec = s.activitySec ?? s.result?.seconds ?? 0;
      showFinishOnce();
    } else $('finishOverlay').hidden = true;

    state.headlampOn = !!s.lampOn;
    ui.setLamp(state.headlampOn);
  }

  if (s.front) climate = s.front;
  if (s.weather) applyWeatherState(s.weather);
  if (s.day) {
    world.syncDayTime(s.day.timeOfDay, s.day.dayLenSec);
    // 个人模拟时钟是权威，直接对齐 world.dayInfo 避免漂移
    world.dayInfo.timeOfDay = s.day.timeOfDay;
    world.dayInfo.dayLenSec = s.day.dayLenSec || MODES[state.mode].dayLen;
  }
  saveDirty = true;
  if (run && isSelfSnapshot) run._syncAt = performance.now();
}

function setCampingVisual(hiker, _hidePersonalTent, inside) {
  if (!hiker) return;
  // 帐篷统一由 tentLayer 绘制在地面锚点；人物在帐内隐藏（睡眠/帐内动作）或站在门口可见。
  if (hiker.tent) hiker.tent.visible = false;
}

function enterDownVisual(s) {
  state.downed = true; state.downCause = s.down?.cause || 'hypothermia';
  state.building = 0; resetMotionLocal();
  if (state.tentId) { /* 房间会保留帐篷归属 */ }
  ui.closeModals(); $('campDialog')?.close?.(); $('journal')?.close?.();
  setDowned(self, true, state.downCause === 'fall' ? 'fall' : 'cold');
  moment(`倒地：${state.downCause}`);
  maybeSaveNow('倒地');
}
function leaveDownVisual() {
  state.downed = false; state.downCause = null;
  $('collapseOverlay').hidden = true;
  setDowned(self, false);
  clearMotionOnly();
  ui.toast('你已恢复行动能力（伤势与剩余限制保留）');
}
function clearMotionOnly() { resetMotionLocal(); localActor.danger = 0; }

function applyWeatherState(w) {
  if (!w) return;
  const phase = w.phase || 'sunny';
  const target = phase === 'storm' ? 1 : phase === 'warning' ? 0.35 : 0;
  world.weather.target = target;
  state.weatherPhase = phase; state.weatherRemainSec = w.remainSec ?? 0; state.weatherRecvAt = performance.now();
  $('stormBadge')?.toggleAttribute('hidden', phase !== 'storm');
  $('weatherBtn')?.setAttribute('aria-pressed', String(phase === 'storm'));
  $('weatherBtn') && ($('weatherBtn').hidden = !(state.offline || allowManualWeather));
}
let allowManualWeather = false;

// ---------------- 网络与离线事件处理 ----------------
net.on('init', (msg) => {
  if (!msg.state || msg.map !== MAP_VERSION || msg.protocol !== 2) {
    ui.setNetStatus('版本不兼容', 'bad');
    $('joinStatus').textContent = '服务器版本/协议过旧，请启动 v1.3 服务端并刷新（已停止自动重连）';
    net.close();
    return;
  }
  $('onlineText').hidden = false;
  $('saveExitBtn').textContent = '离开房间并放弃恢复';
  $('resumeOnlineBtn')?.remove();
  state.offline = false; state.mode = msg.mode; state.nav = MODES[state.mode].navDefault;
  state.id = msg.id; state.name = msg.name; state.color = msg.color;
  allowManualWeather = !!msg.allowManualWeather;
  reqSeq = Math.max(reqSeq, msg.state.maxRequest || 0, msg.state.nextRequestId ? msg.state.nextRequestId - 1 : 0) + 1;
  resumeInfo = { token: msg.resumeToken, playerId: msg.id, mode: msg.mode };
  try { sessionStorage.setItem('aotai-v13-resume', JSON.stringify(resumeInfo)); } catch {}
  climate = msg.weather?.front || msg.state.front;
  $('nav') && ($('nav').checked = state.nav);
  $('mapCard').hidden = !state.nav;
  if (world.labelGroup) world.labelGroup.visible = state.nav;

  for (const id of [...remotes.keys()]) removeRemote(id);
  if (self && (self.name !== msg.name || self.color !== msg.color)) { disposeHiker(self); self = null; }
  if (!self) {
    self = createHiker(msg.color, msg.name, 'balanced');
    self.surface = world.collision.surface;
    const jacket = self.upper.children[0]; self.shell = jacket.material = jacket.material.clone();
    scene.add(self.root);
  }
  ensureTentSprites();

  freshStateFromSnapshot(msg.state);
  for (const p of msg.players || []) if (p.id !== msg.id) addRemote(p);
  legacyStory = msg.story || null;
  recovered.clear();
  for (const plan of msg.travellers || []) recovered.add(plan);
  if (legacyStory?.recovery) recovered.add(legacyStory.recovery);
  if (msg.cairns) { markers = msg.cairns; world.syncPlayerCairns(msg.cairns); scenery.signs(msg.cairns); }
  if (msg.memorials) renderMemorials(msg.memorials);
  if (Array.isArray(msg.leaderboard)) ui.setLeaderboard(msg.leaderboard);
  if (msg.weather) applyWeatherState(msg.weather);

  $('joinOverlay').hidden = true; $('hud').hidden = false;
  state.joined = true; state.disconnected = false;
  ui.setNetStatus('已连接 · 局域网'); ui.setOnline(remotes.size + 1);
  // 音频在首次用户手势时创建（autoplay 策略）
  if (msg.resumed) ui.toast('已从服务器恢复原局：位置、背包、队友与进度已同步');
  else ui.toast(`已进入${MODES[state.mode].name} · 出发前先清点采购`);
  sendPosNow();
});

net.on('state', (m) => {
  if (!m?.state) return;
  const prevRun = run?.runId;
  const previousTask = run?.task?.kind;
  if (prevRun && m.state.runId !== prevRun) {
    if (m.state.stage === 'shopping' && m.state.runId == null) { handleResetToShop(m.state); return; }
    return; // 非本局状态（如其他实例广播/过期回执），忽略
  }
  accept(m.state);
  if (state.offline && saveDirty && run === m.state && run.stage === 'active') {
    if (previousTask && !run.task) maybeSaveNow('任务结束');
    else if (run.activitySec - lastSimForSave >= 30) maybeSaveNow('自动检查点');
  }
});

net.on('result', (m) => {
  if (!m) return;
  const p = pending.get(m.requestId);
  if (p) pending.delete(m.requestId);
  if (m.state?.maxRequest && m.state.maxRequest > reqSeq) reqSeq = m.state.maxRequest;
  if (!m.ok) {
    if (m.state && (m.state.runId === (run?.runId ?? null))) accept(m.state);
    if (p) ui.toast(m.reason || '操作未完成');
    else if (m.reason) ui.toast(m.reason);
    if (m.conflict && m.maxRequest != null) { reqSeq = m.maxRequest + 1; }
    return;
  }
  const pAction = p?.packet?.action;
  const st = m.state;
  if (!st) return;
  const enteredNewRun = !!st.runId && st.runId !== run?.runId && st.stage === 'active';
  if (enteredNewRun) {
    state.visited = new Set(); state.outcome = null; state.finished = false; state.downed = false;
    state.ry = m.state.ry || 1.24; state.yaw = state.ry; state.lastWp = WAYPOINTS[0];
    accept(m.state, { initial: true });
    state.pos.set(m.state.x, m.state.y, m.state.z);
    $('offlineDepartBar')?.remove();
    $('joinOverlay').hidden = true; $('hud').hidden = false; state.joined = true;
    $('mapCard').hidden = !state.nav;
    if (world.labelGroup) world.labelGroup.visible = state.nav;
    ui.toast(`已出发 · 花费 ¥${m.receipt?.totalYuan ?? m.state.receipt?.totalYuan ?? 0}，余 ¥${m.state.receipt?.balanceYuan ?? 0} · 携行 ${(m.state.massG / 1000).toFixed(2)} kg`);
    moment('完成行前采购，自塘口启程');
    if (state.offline) maybeSaveNow('采购成功');
    sendPosNow();
    return;
  }
  if (st.stage === 'shopping' && (pAction === 'resetRun' || st.runId == null && run?.stage !== 'shopping')) {
    handleResetToShop(m.state);
    return;
  }
  // 非本人回执（例如重放或房间广播）只在本局匹配时更新状态
  if (st.runId === (run?.runId ?? null)) accept(st);
  handleActionSuccess(pAction, m);
});

function handleActionSuccess(k, m) {
  if (k === 'enterTent' && run?.tentId) ui.toast('已进帐 · 按 C 管理帐篷');
  if (k === 'eat') ui.toast('干吃压缩食品：饱腹 +35');
  if (k === 'drink') ui.toast('饮用半份水：水分 +30，负重 −500g');
  if (k === 'submitPurchase' && m.state) { /* handled above */ }
  if (m.water) {
    if (m.water.addedHalf) ui.toast(`补水 ${m.water.addedHalf / 2} 单位（${m.water.addedHalf} 次饮用）`);
  }
  if (m.got) ui.toast('领取到 1 份应急干粮');
  if (m.supply) ui.toast(`${m.supply.camp} 应急干粮：已领取，剩余 ${m.supply.remaining}`);
  if (m.preview && (k === 'previewCamp' || k === 'buildTent') && !$('campDialog').open && k === 'previewCamp') openCampWithPreview(m.preview);
  if (m.preview && k === 'previewCamp' && $('campDialog').open) renderCampPreview(m.preview);
  if (m.node && k === 'investigate') {
    ui.toast(`已记入线索手记：${m.node.title}`, 4800);
    ui.chat({ system: true, text: `【线索 · ${STORIES[m.node.story]?.title || '环境痕迹'}】${m.node.text || m.node.label}` });
    moment(`调查发现「${m.node.title}」`);
    audioSys?.playCue?.('clue');
  }
  if (state.offline && run?.stage === 'active' && [
    'drink', 'eat', 'fillWater', 'claimSupply', 'drop', 'pickup', 'investigate', 'reportClue',
    'leaveMemorial', 'story', 'legacyInteract', 'enterTent', 'leaveTent', 'packTent', 'buildTent',
    'cook', 'melt', 'dry', 'repair', 'treat', 'sleep', 'toggleLamp', 'slipFall', 'struggle',
  ].includes(k)) {
    maybeSaveNow('操作完成');
  }
  if (k === 'finish' || m.state?.outcome) showFinishOnce();
}

function handleResetToShop(snapState) {
  run = snapState || null;
  diary = { events: [], sky: new Set(), trail: [], end: null };
  state.joined = false;
  freshResetUi();
}

function freshResetUi() {
  tracking = null;
  legacyStory = null;
  recovered.clear();
  pending.clear(); resetMotionLocal();
  state.finished = false; state.outcome = null; state.downed = false; state.camping = false; state.insideTent = false; state.tentId = null;
  state.visited = new Set(); state.lastWp = WAYPOINTS[0]; spectatingId = null;
  $('finishOverlay').hidden = true; $('collapseOverlay').hidden = true;
  $('campDialog').open && $('campDialog').close();
  $('journal').open && $('journal').close();
  mapView?.close?.();
  $('hud').hidden = true; $('joinOverlay').hidden = false;
  refreshContinueButton();
}

net.on('presence', (m) => {
  if (!m?.players) return;
  const ids = new Set();
  for (const p of m.players) {
    if (p.id === state.id) continue;
    ids.add(p.id);
    if (!remotes.has(p.id)) addRemote(p);
    else updateRemoteBrief(p);
  }
  for (const id of [...remotes.keys()]) if (!ids.has(id) && !remotes.get(id)?.isBot) removeRemote(id);
  ui.setOnline(remotes.size + 1);
  if (spectatingId && !ids.has(spectatingId)) {
    spectatingId = null; state.spectating = false;
    ui.toast('观战目标已离开，已退出观战');
  }
});

net.on('pos', (m) => {
  if (m.id === state.id) return;
  let r = remotes.get(m.id);
  if (!r) { addRemote(m); r = remotes.get(m.id); if (!r) return; }
  r.isBot = !!m.bot || String(m.id).startsWith('bot');
  updateRemoteBrief(m);
  const snap = m.tp || (m.runId && r.t.prevRunId && m.runId !== r.t.prevRunId) || m.mv === 4 || m.mv === 3 || Math.hypot(m.x - (r.lastSentX ?? m.x), m.z - (r.lastSentZ ?? m.z)) > 12;
  r.motion.push({ ...m, sampleMs: m.sampleMs || performance.now() }, performance.now(), snap);
  r.lastSentX = m.x; r.lastSentZ = m.z;
});
function updateRemoteBrief(m) {
  const r = remotes.get(m.id); if (!r) return;
  r.t = { ...r.t, ...m };
}

net.on('join', (m) => { if (m.player && m.player.id !== state.id) { addRemote(m.player); ui.toast(`${m.player.name} 进入了同房`); } });
net.on('leave', (m) => { removeRemote(m.id); ui.toast(`${m.name || '同行者'} 离开了`); });
net.on('chat', (m) => { if (m.id === state.id) return; ui.chat({ name: m.name, color: m.color, text: m.text }); const h = remotes.get(m.id)?.hiker; if (h) showBubble(h, m.text); });
net.on('leaderboard', (m) => ui.setLeaderboard(m.list));
net.on('cairn_sync', (m) => { markers = m.cairns || []; world.syncPlayerCairns(markers); scenery.signs(markers); });
net.on('weather', (m) => {
  if (m.front) climate = m.front;
  applyWeatherState(m);
});
net.on('legacyStory', (m) => {
  legacyStory = m.story;
  if (legacyStory?.recovery) recovered.add(legacyStory.recovery);
});
net.on('memorials', (m) => renderMemorials(m.list || []));
net.on('toast', (m) => ui.toast(m.msg));
net.on('notice', (m) => {
  if (!m.text) return;
  ui.toast(m.text, m.kind === 'tent' || m.kind === 'snowpit' ? 6000 : 3800);
  moment(m.text);
  if (m.kind === 'hazard' || m.hit || m.warning) audioSys?.playCue?.('hazard');
});
net.on('downed', (m) => { if (run) accept(m.state || { ...run, down: m.down, stage: 'down' }); });
net.on('rescued', (m) => {
  if (m.state) accept(m.state);
  leaveDownVisual();
  ui.toast(`${m.byName || '队友'} 用急救包救起了你！伤势保留，有短暂保护。`);
  moment(`被 ${m.byName || '队友'} 救起`);
});
net.on('return', (m) => {
  leaveDownVisual();
  if (m.wp) ui.toast(`漫游救援将你送回 ${m.wp}`);
});
net.on('rescuedOther', () => {});
net.on('finish_ok', (m) => { if (m.state) accept(m.state); else if (run) { run.outcome = m.outcome; showFinishOnce(); } });
net.on('err', (m) => {
  if (m.code === 'superseded') { net.manualClose = true; return; }
  const msg = m.msg || '服务器拒绝连接';
  $('joinStatus').textContent = msg;
  ui.toast(msg, 6000);
  if (m.code === 'resume_expired' || m.code === 'upgrade_required' || m.code === 'map_mismatch') {
    try { sessionStorage.removeItem('aotai-v13-resume'); } catch {}
    resumeInfo.token = null;
    net.close();
    net.manualClose = true;
    net.fatal = m;
    if (state.joined && m.code !== 'superseded') {
      // 服务重启或过期：回到准备页
      net.close();
      state.joined = false; state.offline = false; state.disconnected = false;
      handleResetToShop();
      $('joinStatus').textContent = msg + '。离线存档不能导入联机，请重新选择联机或离线独行。';
    }
  }
});
net.on('fatal', (m) => {
  try { sessionStorage.removeItem('aotai-v13-resume'); } catch {}
  resumeInfo.token = null;
  exitToHome(m.msg || '连接已终止，请重新选择房间。');
});
net.on('down', (d) => {
  if (state.offline || net.manualClose) return;
  state.disconnected = true; resetMotionLocal();
  ui.setPing(null);
  ui.setNetStatus('连接断开 · 正在重连…', 'warn');
  if (!state.joined) $('joinStatus').textContent = '无法连接房间，请检查网络，或选择「离线独行」。';
});
// 断线自动重连已由 Net 触发 resume token；成功后 net.on('init') 恢复 state.disconnected=false。

net.on('event', (m) => {
  if (m.kind === 'down') {
    if (m.id !== state.id) {
      const r = remotes.get(m.id); if (r) { r.t.down = m.down; r.t.stage = 'down'; r.t.mv = 4; }
      ui.toast(`🆘 ${m.name} 倒地求救！位置已在地图与罗盘标出（剩 ${Math.ceil(m.down?.remainingSec || 0)} 秒）`, 7000);
      ui.chat({ system: true, text: `🆘 ${m.name} 在 ${m.down?.wp || '附近'} 倒地求救` });
      audioSys?.playCue?.('hazard');
    }
  } else if (m.kind === 'rescued') {
    const r = remotes.get(m.targetId); if (r) { r.t.down = null; r.t.stage = 'active'; r.t.mv = 0; }
    ui.toast(`${m.byName} 救起了 ${m.targetName}`);
    if (m.byId === state.id || m.targetId === state.id) moment(m.byId === state.id ? `救起 ${m.targetName}` : `被 ${m.byName} 救起`);
  } else if (m.kind === 'finish') {
    ui.toast(`${m.name} 平安抵达大爷海`);
  } else if (m.kind === 'outcome') {
    if (m.id !== state.id) ui.toast(`${m.name}：${m.reason || m.outcome}`, 5000);
  } else if (m.kind === 'help') {
    if (m.id !== state.id) { ui.toast(`${m.name}：${m.text || '等我一下'}`, 5000); audioSys?.playCue?.('hazard'); }
  } else if (m.kind === 'evacStart') {
    ui.toast(`${m.name} 为 ${m.targetName} 请求卫星撤离（30 秒）`);
  } else if (m.kind === 'gift') {
    if (m.targetId === state.id || m.id === state.id) ui.toast(`${m.name} → ${m.targetName}：${m.item}${m.qty ? ' ×' + m.qty : ''}`);
  } else if (m.kind === 'offline' && m.id !== state.id) {
    ui.toast(`${m.name} 暂时断线，保留席位 ${m.remainSec || 180} 秒`, 5000);
  } else if (m.kind === 'online' && m.id !== state.id) {
    ui.toast(`${m.name} 已重新连接`);
  } else if (m.kind === 'camp' && m.id !== state.id) {
    // 帐篷模型由快照 allTents 同步绘制
  }
});

// ---------------- 远端人物 ----------------
function addRemote(p) {
  if (!p || remotes.has(p.id)) return;
  const hiker = createHiker(p.color || '#7fdcff', p.name || '驴友', p.loadout || 'balanced');
  hiker.surface = world.collision.surface;
  equip(hiker, p.tool || 'poles');
  hiker.root.position.set(p.x || 0, p.y || 0, p.z || 0);
  scene.add(hiker.root);
  remotes.set(p.id, { hiker, t: { ...p }, lastX: p.x, lastZ: p.z, downed: false, motion: new MotionBuffer(p, performance.now()), isBot: !!p.bot || String(p.id).startsWith('bot') });
}
function removeRemote(id) {
  const r = remotes.get(id); if (!r) return;
  disposeHiker(r.hiker); remotes.delete(id);
}
function disposeHiker(h) {
  if (!h) return;
  if (h.bubble) { disposeSprite(h.bubble.sprite); h.bubble = null; }
  if (h.tag) disposeSprite(h.tag);
  if (h.downedMarker) { const mk = h.downedMarker.sprite || h.downedMarker; h.root.remove(mk); disposeSprite(mk); h.downedMarker = null; }
  if (h.tent) { h.root.remove(h.tent); h.tent.userData?.domeMat?.dispose?.(); }
  h.shell?.dispose?.();
  scene.remove(h.root);
}

// 场景帐篷与放置物渲染（只重建变化部分，复用 mesh，避免内存增长）
function ensureTentSprites() {}
function buildTentMesh(t) {
  const g = new THREE.Group();
  const col = t.tentId === 'alpineTent' ? 0xd96b2b : 0x3e7f8f;
  const geo = new THREE.SphereGeometry(1.55, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.52);
  geo.scale(1.05, 0.88, 1.3);
  const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85, side: THREE.DoubleSide });
  const dome = new THREE.Mesh(geo, mat); dome.position.y = 0.04; dome.castShadow = true; g.add(dome);
  const archMat = new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: 0.5, metalness: 0.3 });
  const archGeo = new THREE.TorusGeometry(1.58, 0.038, 6, 18, Math.PI);
  archGeo.scale(1.06, 0.9, 1);
  for (const ry of [0.62, -0.62]) { const a = new THREE.Mesh(archGeo, archMat); a.position.y = 0.06; a.rotation.y = ry; g.add(a); }
  if (t.durability < 30) {
    const warn = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.35, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
    warn.position.y = 0.12; g.add(warn); g.userData.tearRing = warn;
  }
  g.position.set(t.x, t.y ?? surfaceHeightAt(t.x, t.z), t.z);
  g.rotation.y = t.ry || 0;
  g.userData.tentId = t.id;
  return g;
}
function syncTentLayer(allTents = []) {
  const seen = new Set();
  for (const t of allTents) {
    seen.add(t.id);
    let g = tentModels.get(t.id);
    const brokenKey = t.durability < 30 ? 'low' : 'ok';
    if (g && g.userData.brokenKey !== brokenKey) {
      sceneRemoveDisposeGroup(g); tentModels.delete(t.id); g = null;
    }
    if (!g) { g = buildTentMesh(t); g.userData.brokenKey = brokenKey; tentLayer.add(g); tentModels.set(t.id, g); }
    g.visible = true;
  }
  for (const [id, g] of [...tentModels]) if (!seen.has(id)) { sceneRemoveDisposeGroup(g); tentModels.delete(id); }
}
function sceneRemoveDisposeGroup(g) {
  g.traverse((o) => { if (o.geometry) o.geometry.dispose?.(); if (o.material && o.material !== undefined && !o.material.vertexColors) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.()); else o.material.dispose?.(); } });
  g.parent?.remove(g);
}
const dropGeo = new THREE.BoxGeometry(0.55, 0.38, 0.42);
const dropMat = new THREE.MeshStandardMaterial({ color: 0xb8844a, roughness: 0.85 });
function syncDropLayer(allDrops = []) {
  const seen = new Set();
  for (const d of allDrops) {
    seen.add(d.id);
    if (!dropModels.has(d.id)) {
      const m = new THREE.Mesh(dropGeo, dropMat); m.position.set(d.x, surfaceHeightAt(d.x, d.z) + 0.2, d.z);
      m.userData.dropId = d.id; dropLayer.add(m); dropModels.set(d.id, m);
    }
  }
  for (const [id, m] of [...dropModels]) if (!seen.has(id)) { dropLayer.remove(m); dropModels.delete(id); }
}
const memMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ae, roughness: 0.92 });
const memPackMat = new THREE.MeshStandardMaterial({ color: 0x6b5942, roughness: 0.9 });
function renderMemorials(list) {
  const key = (list || []).map((m) => m.id).join('|');
  if (key === memorialKey) return;
  memorialKey = key;
  while (memorialLayer.children.length) memorialLayer.remove(memorialLayer.children[0]);
  for (const m of list || []) {
    const g = new THREE.Group();
    const baseY = surfaceHeightAt(m.x, m.z);
    if (m.visible === 'tent') {
      const dome = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.05, 8), new THREE.MeshStandardMaterial({ color: 0x7b776e, roughness: 0.95 }));
      dome.position.y = 0.5; dome.scale.set(1.2, 0.85, 1); g.add(dome);
    } else {
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.52, 0.42), memPackMat); pack.position.set(0, 0.24, 0); pack.rotation.z = 0.28; g.add(pack);
    }
    for (let i = 0; i < 5; i++) {
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.14 + (i % 2) * 0.06), memMat);
      const a = i * 1.256; st.position.set(Math.cos(a) * 1.5, 0.1, Math.sin(a) * 1.5); g.add(st);
    }
    g.position.set(m.x, baseY, m.z);
    g.userData.memorialId = m.id;
    memorialLayer.add(g);
  }
}

// 危险视觉提示（半透明圆柱/地面圈/方向线，与规则区域一致，不受画质影响判定）
const hazardMeshes = new Map();
function syncHazardVisuals(hazards = [], simSec = 0) {
  const seen = new Set();
  for (const h of hazards) {
    seen.add(h.id);
    let g = hazardMeshes.get(h.id);
    if (!g) {
      g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(h.radius * 0.96, h.radius, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: h.kind === 'rockfall' ? 0xe05a3a : h.kind === 'ice' ? 0x6bd7ff : 0xffc45c, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
      ring.position.y = 0.25; g.add(ring);
      if (h.kind === 'snowpit') {
        const hole = new THREE.Mesh(new THREE.CircleGeometry(h.radius * 0.6, 28).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2c4158, roughness: 0.5, transparent: true, opacity: 0.75 }));
        hole.position.y = 0.12; g.add(hole);
      }
      if (h.kind === 'rockfall') {
        for (let i = 0; i < 10; i++) {
          const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45), new THREE.MeshStandardMaterial({ color: 0x777570 }));
          rock.userData.phase = i / 10; g.add(rock);
        }
      }
      g.position.set(h.x, surfaceHeightAt(h.x, h.z), h.z);
      g.userData.kind = h.kind; dangerLayer.add(g); hazardMeshes.set(h.id, g);
    }
    const active = h.phase === 'active';
    g.visible = distance(h, state.pos) < h.radius * 3 + 120 || active;
    g.children[0].material.opacity = active ? 0.42 : 0.18;
    if (h.kind === 'rockfall') {
      g.children.forEach((c) => {
        if (c.userData.phase == null) return;
        const u = (simSec * 0.45 + c.userData.phase) % 1;
        const a = h.seed ? (h.seed % 6) : 1.2;
        c.visible = active;
        c.position.set(Math.cos(a) * (h.radius * (0.15 + u * 0.75)), 10 * (1 - u) + 0.3, Math.sin(a) * (h.radius * (0.15 + u * 0.75)) + u * 25);
      });
    }
  }
  for (const [id, g] of [...hazardMeshes]) if (!seen.has(id)) {
    g.traverse((o) => { o.geometry?.dispose?.(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose?.()); });
    dangerLayer.remove(g); hazardMeshes.delete(id);
  }
}

// ---------------- 日记与纪念卡 ----------------
let diary = { events: [], sky: new Set(), trail: [], end: null };
function moment(text) {
  if (!text) return;
  diary.events.push(`${fmtTime(run?.activitySec || 0)}  ${text}`);
  if (diary.events.length > 60) diary.events.shift();
}
function recordResult() {
  const s = run || {};
  const r = s.result || {};
  cardApi?.keep?.({
    name: state.name, mode: state.mode, weather: [...diary.sky].join(' / ') || '晴',
    companions: [...remotes.values()].filter((x) => !x.isBot).map((x) => x.t.name).slice(0, 6),
    events: diary.events.slice(-8), trail: diary.trail.length ? diary.trail : [[s.x, s.z]],
    title: ({ lake: '平安抵达大爷海', withdraw: '主动下撤 · 平安下山', evacuated: '救援撤离', lost: '风雪失联', died: '永远的秦岭' })[s.outcome] || '山行记录',
    time: fmtTime(s.activitySec || r.seconds || 0),
    summary: `${s.progress?.visited?.length || 0}/14 地标 · 携行 ${(s.massG / 1000).toFixed(2)} kg`,
    outcome: s.outcome, reason: r.reason || s.outcome, decisions: (r.decisions || s.decisions || []).slice(-5).map((d) => typeof d === 'string' ? d : d.text),
    needs: r.needs || s.needs, balance: s.receipt?.balanceYuan, partnerOutcome: r.partnerOutcome,
    rescueLog: (s.rescueLog || []).slice(-4).map((x) => x.byName ? `${x.byName} 救起` : x.targetName ? `救起 ${x.targetName}` : x.kind),
    companionsDetail: [],
  });
}
function showFinishOnce() {
  if (!run?.outcome) return;
  ui.showFinish(run, { hasMate: [...remotes.values()].some((r) => !r.isBot && r.t.stage !== 'ended') });
  if (diary.end) return;
  diary.end = [state.pos.x, state.pos.z];
  moment('结算：' + (run.result?.reason || run.outcome));
  if (state.offline) maybeSaveNow('结局落盘');
  recordResult();
}

// ---------------- 离线存档 ----------------
function maybeSaveNow(reason = '手动保存') {
  if (!state.offline || !solo || !soloPlayer || !run) return { ok: false };
  // 保存完整已提交状态（含未结束动作剩余秒数）
  const payload = solo.exportSave(soloPlayer);
  const res = saves.save(state.mode, payload);
  if (res.ok) {
    lastSaveAt = performance.now(); lastSimForSave = soloPlayer.activitySec;
    lastSavedSimText = `已保存（${reason} · ${fmtTime(run.activitySec || 0)}）`;
    saveDirty = false;
    savingDisabledReason = '';
  } else {
    savingDisabledReason = res.error;
    ui.toast(res.error, 6000);
    $('resumeNote').querySelector('span').textContent = res.error;
  }
  return res;
}

function startOffline(mode, cart = null) {
  const resume = !cart;
  net.close();
  closeAllSessions();
  state.offline = true; state.mode = MODES[mode] ? mode : 'trek';
  state.id = 1; state.name = $('joinName').value.trim() || '独行客'; state.color = '#ef542d';
  simplifyVictims = $('simplifyVictims').checked || state.mode === 'roam';

  if (resume) {
    const r = saves.load(state.mode);
    if (!r.ok) { $('joinStatus').textContent = r.error || '没有可用存档'; return; }
    if (r.payload.player.outcome) { $('joinStatus').textContent = '该存档已结算，无法通过继续回滚结局，请开始新局。'; return; }
    const { room, player } = Room.restore(r.payload, deliverLocal, Date.now(), { offline: true });
    solo = room; soloPlayer = player;
    state.id = player.id; state.name = player.name; state.color = player.color || '#ef542d';
    ui.toast(`已恢复离线存档（${r.recoveredFromBackup ? '来自备份' : '主档'}）· 关闭期间未消耗时间`, 5200);
  } else {
    solo = new Room(state.mode, deliverLocal, Date.now(), Math.floor(Math.random() * 1e8), { offline: true });
    soloPlayer = solo.join({ id: 1, name: state.name, color: state.color }, Date.now());
  }
  reqSeq = Math.max(1, (soloPlayer.maxRequest || 0) + 1);
  state.joined = false; state.disconnected = false;
  allowManualWeather = true;
  if (resume) {
    lastSimForSave = soloPlayer.activitySec;
    lastSaveAt = performance.now();
  }
  const snap = snapshot(soloPlayer, solo);
  state.mode = solo.mode; state.nav = MODES[state.mode].navDefault;
  if (world.labelGroup) world.labelGroup.visible = state.nav;
  $('mapCard').hidden = !state.nav;
  // 构造离线 init 消息，复用联机初始流程但避免 net 重连
  state.joined = true; state.id = soloPlayer.id;
  for (const id of [...remotes.keys()]) removeRemote(id);
  if (self) { disposeHiker(self); self = null; }
  self = createHiker(state.color, state.name, 'balanced'); self.surface = world.collision.surface;
  const jacket = self.upper.children[0]; self.shell = jacket.material = jacket.material.clone();
  scene.add(self.root);
  diary = { events: [], sky: new Set(), trail: [[soloPlayer.x, soloPlayer.z]], end: null };
  freshStateFromSnapshot(snap);
  legacyStory = solo.legacy.story;
  recovered.clear();
  for (const plan of solo.legacy.travellers) recovered.add(plan);
  climate = solo.front;
  applyWeatherState(solo.weatherAt(soloPlayer));
  if (world.labelGroup) world.labelGroup.visible = state.nav;
  $('mapCard').hidden = !state.nav;
  $('joinOverlay').hidden = true; $('hud').hidden = false;
  $('saveExitBtn').textContent = '保存并退出';
  $('onlineText').hidden = true;
  ui.setNetStatus('离线独行 · ' + MODES[state.mode].name);
  ui.setOnline(1);
  initAudioOnce();
  if (cart) action('submitPurchase', { cart, presetId: shop.getSelectedPreset?.()?.id || null }, { force: true });
}

function submitDeparture(offlineOverride = false) {
  const cart = shop.getCart();
  const mode = $('mode').value || state.mode || 'trek';
  const v = validateCart(cart, mode);
  if (!v.ok) { $('joinStatus').textContent = v.reason; ui.toast(v.reason); return; }
  if (!shop.canSubmit?.()) { ui.toast('采购单未通过校验'); return; }
  if (shop.needsRiskConfirm?.() && !shop.isAdventureConfirmed?.()) {
    shop.confirmAdventure?.();
    ui.toast('已确认冒险出发（存在装备缺口风险提示）');
  }
  if (offlineOverride) return startOffline(mode, cart);
  // 联机重开后仍在原房间的采购阶段，同模式直接重新采购。
  if (net.joined && run?.stage === 'shopping' && state.mode === mode) {
    action('submitPurchase', { cart }, { force: true });
    return;
  }
  net.close();
  closeAllSessions();
  ui.setNetStatus('连接中…', 'warn');
  // 联机：连接入房后处于 shopping 阶段，收到 init 后提交清单
  pendingOnlineCart = cart;
  initWindAudio();
  net.connect({ name: $('joinName').value.trim() || '无名驴友', mode });
  ui.setJoinStatus('连接服务器…');
  $('joinStatus').textContent = '连接服务器并提交采购…';
}
let pendingOnlineCart = null;
net.on('init', (msg) => {
  if (pendingOnlineCart && !msg.resumed && run?.stage === 'shopping') {
    const cart = pendingOnlineCart; pendingOnlineCart = null;
    action('submitPurchase', { cart }, { force: true });
  }
});

// Classic is an offline-only, frozen ruleset.
$('offlineBtn').addEventListener('click', () => {
  // 离线独行直接按当前模式开始：若已有未完成离线档则先确认覆盖
  const mode = $('mode').value;
  const existing = saves.load(mode);
  if (existing.ok && !existing.payload?.player?.outcome && !confirm('该模式已有未完成的离线存档。开始新局会覆盖它，确定继续？')) return;
  submitDeparture(true);
});
$('continueBtn').addEventListener('click', () => startOffline($('mode').value));

// ---------------- 救援与倒地按钮 ----------------
function bindClick(id, fn) { const el = $(id); if (el) el.addEventListener('click', () => { try { fn(); } finally { el.blur?.(); } }); }
bindClick('sendBack', () => {
  if (state.mode === 'roam') action('return', { downId: run?.down?.id }, { force: true });
  else action('callEvac', { confirm: true, targetId: state.id, targetRun: run?.runId }, { force: true });
});
bindClick('evacSelfBtn', () => action('callEvac', { confirm: true, targetId: state.id, targetRun: run?.runId }, { force: true }));
bindClick('waitDownBtn', () => ui.toast('继续等待队友救援。若持有通信器可随时请求撤离。'));
bindClick('giveUpBtn', () => { if (confirm('确认放弃等待救援并结束本局？此操作会按死因判定失联或遇难。')) action('giveUp', { confirm: true }, { force: true }); });

// 桌面顶部快捷按钮
bindClick('mapBtn', () => toggleMap());
bindClick('btnMapMobile', () => toggleMap());
bindClick('mapQuickBtn', () => toggleMap());
bindClick('btnChatToggle', () => { const c = $('chat'); if (c.classList.contains('mobile-open') || c.classList.contains('chat-active')) ui.closeChat(); else ui.openChat(); });
function closeChatUi() { $('chat')?.classList.remove('mobile-open', 'chat-active'); $('chatInput')?.blur(); }
$('chatInput')?.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = $('chatInput').value.trim();
    if (text) { ui.chat({ name: state.name, color: state.color, text }); if (self) showBubble(self, text); if (!state.offline) net.send({ t: 'chat', text }); }
    $('chatInput').value = ''; ui.closeChat();
  } else if (e.key === 'Escape') closeChatUi();
});

// ---------------- 地图 ----------------
let tracking = null;
const mapView = createMapView({
  autoAnimate: true,
  onSelectPlayer: (id, player, meta) => {
    if (meta?.source === 'close') return;
    tracking = player && player.runId ? { id: player.id, runId: player.runId, team: run?.team } : null;
  },
  onMark: (kind, pos) => {
    if (!run?.team) { ui.toast('请先组队再标出队伍共享点（个人可在地图名单跟踪队友）'); return false; }
    action('setMark', { kind, x: pos.x, z: pos.z });
    return true;
  },
  onCancelMark: (markId) => action('cancelMark', { markId }),
  onClose: () => { resetMotionLocal(); },
});
function mapContext() {
  const meId = state.id;
  const players = [];
  for (const [id, r] of remotes) {
    if (r.isBot || String(id).startsWith('bot')) continue;
    const b = { ...r.t, id };
    // 近实时最新有效坐标（不外推越悬崖）
    players.push(b);
  }
  // 服务器 presence 的 down 信息同步到 remotes 供地图使用
  return {
    self: { id: meId, name: state.name, x: state.pos.x, z: state.pos.z, ry: state.ry, team: run?.team },
    players,
    teammates: run?.team ? [...remotes.entries()].filter(([id, r]) => !r.isBot && r.t.team === run.team).map(([id]) => id) : [],
    marks: run?.marks || [],
    memorials: run?.memorials || [],
    waterSources: (run?.waterSources || []).map((w) => ({ ...w, remaining: w.remainingHalf, discovered: true })),
    hazards: run?.hazards?.length ? run.hazards : (simplifiedHazardRegions(run)),
    journal: run?.journal || { clues: [], reported: [], memorialized: [] },
    track: run?.track || [], simSec: run?.simSec ?? 0, reducedMotion: reduceMotion.matches,
  };
}
function simplifiedHazardRegions(s) {
  return (s?.hazards || []);
}
function toggleMap(force) {
  if (!run) return;
  resetMotionLocal(); // 打开地图清除摇杆与按键残留
  if (mapView.isOpen() || force === false) mapView.close();
  else {
    mapView.open(mapContext());
    if (tracking) mapView.selectPlayer(tracking.id);
  }
  $('btnMapMobile')?.setAttribute('aria-pressed', String(mapView.isOpen()));
}

// ---------------- 营地预览与帐内 ----------------
let lastCampPreview = null;
let campPreviewConfirmed = false;
let pendingRiskConfirm = false;

function openCampDialog() {
  if (!run) return;
  resetMotionLocal();
  if (!run.tentId) {
    const tent = (run.inventory || []).find(i => ITEMS[i.id]?.kind === 'tent');
    if (!tent) { ui.toast('未携带帐篷，可以靠近队友的帐篷进入'); return; }
    if (tent.deployed) { ui.toast('帐篷已搭好，请返回原处进帐并收帐'); return; }
    if (tent.durability <= 0) { ui.toast('帐篷已损坏，请先维修'); return; }
    campPreviewConfirmed = false;
    const currentRun = run.runId;
    // 请求权威预览
    action('previewCamp', {}, { force: true });
    setTimeout(() => {
      if (run?.runId === currentRun && !run.tentId && !run.task && !$('campDialog').open) {
        // 本地同函数预览（权威函数，无画质依赖）供即时响应
        const p = { ...run, id: state.id, mode: state.mode, x: state.pos.x, z: state.pos.z, needs: run.needs, derived: run.derived };
        renderCampPreview(evaluateCamp(p, solo || localPreviewRoom(), { x: state.pos.x, z: state.pos.z }));
        if (!$('campDialog').open) $('campDialog').showModal();
      }
    }, 120);
  } else {
    if (!$('campDialog').open) $('campDialog').showModal();
    renderTentPanel();
  }
}
function localPreviewRoom() {
  return {
    weatherIntensity: () => (state.weatherPhase === 'storm' ? 1 : state.weatherPhase === 'warning' ? 0.28 : 0),
    weatherAt: () => ({ phase: state.weatherPhase, intensity: state.weatherPhase === 'storm' ? 1 : 0 }),
    occupancy: () => (run?.allTents || []).map((t) => ({ ...t, ownerId: t.ownerId })),
  };
}
function openCampWithPreview(preview) {
  lastCampPreview = preview;
  renderCampPreview(preview);
  if (!$('campDialog').open) $('campDialog').showModal();
}
function renderCampPreview(p) {
  if (!p) return;
  lastCampPreview = p;
  const stMap = { ok: ['可搭', 'good'], risk: ['有风险（需二次确认）', 'warn'], blocked: ['不可搭', 'bad'] };
  const [txt, cls] = stMap[p.status] || [p.status, ''];
  $('campPreviewStatus').textContent = `${txt} · ${p.label}`;
  $('campPreviewStatus').className = 'camp-status ' + cls;
  $('campPreviewReasons').innerHTML = (p.reasons || []).map((r) => `<p>· ${uiEscape(r)}</p>`).join('') || '<p>地面平整、可落脚。</p>';
  $('campTempTrend').textContent = `${p.tempTrend || ''}（预计帐内净趋势以进入后为准）`;
  $('campWear').textContent = `约 ${p.wearPer30} 耐久 / 30 秒（当前天气与地形）`;
  $('campCandidates').innerHTML = (p.candidates || []).map((c, i) => `<div class="camp-candidate ${i === 0 ? 'is-best' : ''}" data-camp-name="${uiEscape(c.name)}"><span class="camp-candidate-name">${uiEscape(c.name)}</span><span class="camp-candidate-meta">${(c.distanceM / 1000).toFixed(2)} km · 约 ${Math.ceil(c.seconds / 60)} 分钟</span></div>`).join('');
  $('campPreview').hidden = !!(run?.tentId);
  $('tentPanel').hidden = !run?.tentId;
  if (run?.tentId) renderTentPanel();
}
function uiEscape(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderTentPanel() {
  const s = run;
  if (!s || !s.tentId) { if ($('tentPanel')) $('tentPanel').hidden = true; if ($('campPreview')) $('campPreview').hidden = false; return; }
  $('campPreview').hidden = true; $('tentPanel').hidden = false;
  const t = s.tent || {};
  const w = s.weather || {};
  const trend = s.needs?.change ?? 0;
  $('tentWeather').textContent = `帐外：${w.phase === 'storm' ? '白毛风' : w.phase === 'warning' ? '变天预警' : '晴/阴'} · 第 ${s.day?.dayNumber ?? 1} 天`;
  $('tentInsideTemp').textContent = trend > 0 ? '↑ 回暖' : trend < 0 ? '↓ 降温' : '→ 平稳';
  $('tentDurability').textContent = `${Math.round(t.durability ?? 100)} / 100${(t.durability ?? 100) < 30 ? '（撕裂风险！）' : ''}`;
  const occNames = (t.occupants || []).map((id) => {
    if (id === state.id || String(id) === String(state.id)) return state.name + '(你)';
    return remotes.get(id)?.t?.name || remotes.get(Number(id))?.t?.name || `同伴 #${id}`;
  });
  $('tentOccupants').textContent = occNames.join('、') || '仅你一人';
  const sel = $('tentTarget');
  const choices = [['self', `自己（${state.name}）`]];
  for (const id of t.occupants || []) {
    if (id !== state.id) choices.push([String(id), remotes.get(id)?.t?.name || `同伴 #${id}`]);
  }
  if (t.isOwner) choices.push(['tent', '本帐篷（维修）']);
  choices.push(['shoes', '基础鞋（维修）']);
  for (const item of s.inventory || []) {
    if (item.durability != null && item.durability < 100 && !item.deployed) {
      choices.push([item.uid, ITEMS[item.id].name + '（维修）']);
    }
  }
  const key = JSON.stringify(choices);
  if (sel.dataset.key !== key) {
    const previous = sel.value;
    sel.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
    sel.dataset.key = key;
    if (choices.some(([v]) => v === previous)) sel.value = previous;
    else {
      sel.add(new Option('原对象已失效，请重新选择', ''), 0);
      sel.value = '';
    }
  }
  const stoves = s.stoves || [];
  const picker = $('tentStove');
  const selected = pickStove(stoves, picker.value);
  $('tentStoveRow').hidden = !stoves.some(stove => stove.id !== state.id);
  const options = stoves.map(stove => [String(stove.id),
    `${stove.id === state.id ? '自己' : stove.name} · ${stove.fuel} 格${stove.busy ? '（占用中）' : ''}`]);
  if (picker.dataset.key !== JSON.stringify(options) || picker.options.length !== options.length) {
    picker.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
    picker.dataset.key = JSON.stringify(options);
    if (selected) picker.value = String(selected.id);
  }
  $('tentFuel').textContent = selected ? selected.fuel + ' 格' : '无可用炉具';
  if ($('tentTaskStatus')) $('tentTaskStatus').textContent = s.task
    ? `进行中：${taskLabel(s.task.kind)} · 剩余 ${Math.ceil(s.task.remainingSec)} 秒${s.task.kind === 'sleep' ? '（离线可快进，联机实时等待可自由活动）' : ''}`
    : '当前没有进行中的帐内任务。';

  // 离线睡眠提供快进按钮（仍按固定步模拟天气/损耗/危险）
  let ff = $('offlineSleepFFBtn');
  if (state.offline && s.task?.kind === 'sleep') {
    if (!ff) {
      ff = document.createElement('button'); ff.type = 'button'; ff.id = 'offlineSleepFFBtn'; ff.className = 'btn-primary btn-small';
      ff.textContent = '离线快进本段睡眠'; $('tentTaskStatus').after(ff);
      ff.onclick = () => {
        if (!solo || !soloPlayer) return;
        // 房间在快进结束时已经同步，任务结束由 state 处理器落盘。
        const result = solo.fastForwardSleep(soloPlayer, 3600);
        if (!result.ok) ui.toast(result.reason);
        else if (saveDirty && run?.stage === 'active') maybeSaveNow('睡眠结束');
        renderTentPanel();
      };
    }
    ff.hidden = false;
  } else if (ff) ff.hidden = true;
}
function pickStove(stoves, selectedId) {
  return stoves.find(s => String(s.id) === selectedId)
    || stoves.find(s => s.id === state.id && s.fuel && !s.busy)
    || stoves.find(s => s.fuel && !s.busy) || stoves[0];
}
$('tentStove').addEventListener('change', renderTentPanel);
function taskLabel(k) { return { sleep: '睡眠', cook: '煮食', melt: '融雪', dry: '烘干', treat: '治疗', repair: '维修', build: '搭建' }[k] || k; }

function tentAction(kind, btnEl = null) {
  if (!run) return;
  if (kind === 'leave') { action('leaveTent', {}, { force: true }); return; }
  if (kind === 'pack') {
    const others = (run.tent?.occupants || []).filter((id) => String(id) !== String(state.id));
    if (!run.tent?.isOwner) { ui.toast('只有帐篷主人可以收帐'); return; }
    const names = others.map(id => remotes.get(id)?.t?.name || `同伴 #${id}`).join('、');
    if (others.length && !confirm(`${names} 仍在帐内。收帐会中断同伴的睡眠或其他任务并让所有人离帐。确认已与同伴商量好，仍要收帐？`)) return;
    action('packTent', { confirmOthers: others.length > 0 }, { force: true });
    return;
  }
  let a = kind;
  const extra = {};
  const inPanel = $('campDialog').open;
  const selected = inPanel ? $('tentTarget').value : 'self';
  if (kind.startsWith('sleep')) { a = 'sleep'; extra.hours = Number(kind.slice(5)); }
  if (['cook', 'treat'].includes(a)) {
    if (selected !== 'self' && !(run.tent?.occupants || []).some(id => String(id) === selected)) {
      ui.toast('请先选择自己或同帐成员'); return;
    }
    extra.targetId = selected === 'self' ? state.id : Number(selected);
  }
  if (['cook', 'melt', 'dry'].includes(a)) {
    const stove = pickStove(run.stoves || [], inPanel ? $('tentStove').value : '');
    if (!stove) { ui.toast('需要自带炉具，或请同帐队友在合作页授权'); return; }
    extra.stoveOwnerId = stove.id;
  } else if (a === 'treat') {
    const injuries = extra.targetId === state.id ? run.injuries : run.teammate?.injuries;
    const unt = injuries?.find(i => !i.treated);
    if (!unt) { ui.toast('没有未处理的伤势'); return; }
    extra.injuryId = unt.id;
  } else if (a === 'repair') {
    if (selected === 'shoes') extra.targetType = 'shoes';
    else {
      const item = run.inventory.find(i => selected === 'tent' ? i.deployed : i.uid === selected);
      if (!item) {
        if (!inPanel && run.tentId) { $('journal').close(); openCampDialog(); }
        ui.toast('请在帐内的操作对象栏选择待维修装备'); return;
      }
      extra.uid = item.uid;
    }
  }
  action(a, extra, { force: true });
}

document.querySelectorAll('[data-tent-action]').forEach((btn) => {
  btn.addEventListener('click', () => tentAction(btn.dataset.tentAction, btn));
  btn.addEventListener('mouseenter', () => {
    const k = btn.dataset.tentAction;
    const map = { sleep1: ['sleep', { hours: 1 }], sleep2: ['sleep', { hours: 2 }], sleep4: ['sleep', { hours: 4 }], cook: ['cook', {}], melt: ['melt', {}], dry: ['dry', {}], treat: ['treat', {}], repair: ['repair', {}] };
    if (map[k] && $('campTaskPreview')) {
      const [a, p] = map[k];
      const dur = taskDuration(a, state.mode, p);
      $('campTaskPreview').textContent = `${btn.textContent.replace(/\s+/g, ' ')}：预计耗时 ${dur} 模拟秒（${(dur / (run?.room?.dayLenSec || 1080) * 24).toFixed(2)} 游戏小时）。完成时才扣除材料，失败/中断不扣未执行部分。`;
    }
  });
});

bindClick('campDialogClose', () => $('campDialog').close());
bindClick('campCancelPreviewBtn', () => {
  if (run?.task?.kind === 'build') action('cancelAction', {}, { force: true });
  else $('campDialog').close();
});
bindClick('campConfirmBtn', () => { campPreviewConfirmed = true; ui.toast('已确认当前选址'); });
bindClick('campBuildBtn', () => {
  if (!lastCampPreview) return;
  const needConfirm = lastCampPreview.status === 'risk' || lastCampPreview.weather?.intensity > 0.5;
  if (lastCampPreview.status === 'blocked') { ui.toast('此处不可搭建：' + (lastCampPreview.reasons[0] || '')); return; }
  if (needConfirm && !campPreviewConfirmed && !pendingRiskConfirm) {
    pendingRiskConfirm = true;
    if (confirm(`当前选址为「${lastCampPreview.label}」（${lastCampPreview.reasons.join('；')}），强风损耗约 ${lastCampPreview.wearPer30}/30秒。确认在此搭建？`)) {
      campPreviewConfirmed = true; pendingRiskConfirm = false;
    } else { pendingRiskConfirm = false; return; }
  }
  action('buildTent', { x: state.pos.x, z: state.pos.z, confirm: true }, { force: true });
  $('campDialog').close();
});
bindClick('tentTaskCancel', () => action('cancelAction', {}, { force: true }));

// 在帐外但附近有队友帐篷时按 C 也可进入
function toggleCampAction() {
  if (!run || state.downed || state.finished) return;
  if (run.tentId) { openCampDialog(); return; }
  if (run.task?.kind === 'build') { action('cancelAction', {}, { force: true }); return; }
  const canEnter = (run.allTents || []).some(t =>
    (t.ownerId === state.id || (run.team && t.ownerId === run.teammate?.id))
    && Math.hypot(t.x - state.pos.x, t.z - state.pos.z) < 12);
  if (canEnter) action('enterTent', {}, { force: true });
  else openCampDialog();
}

// ---------------- 手记 tabs 与内容操作 ----------------
document.querySelectorAll('#journalTabBtns [data-journal-tab]').forEach((btn) => {
  btn.addEventListener('click', () => selectJournalTab(btn.dataset.journalTab));
});
function selectJournalTab(tab) {
  document.querySelectorAll('#journalTabBtns [data-journal-tab]').forEach((b) => {
    const on = b.dataset.journalTab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('#journal [data-journal-panel]').forEach((p) => { p.hidden = p.dataset.journalPanel !== tab; p.classList.toggle('active', p.dataset.journalPanel === tab); });
  $('journal').dataset.journalTab = tab;
}
selectJournalTab('summary');

function openJournal(tab = 'summary') {
  if (!run) return;
  resetMotionLocal();
  selectJournalTab(tab);
  refreshJournalNow();
  if (!$('journal').open) $('journal').showModal();
}
function refreshJournalNow() { if (run) ui.renderJournal({ ...run, selfId: state.id, x: state.pos.x, z: state.pos.z, navOn: state.nav }, { remotes, mode: state.mode, simSec: run.simSec, offline: state.offline }); }

$('journalClose')?.addEventListener('click', () => $('journal').close());
bindClick('journalBtn', () => openJournal('summary'));
bindClick('bagBtn', () => openJournal('items'));
bindClick('needsExpandBtn', () => {});
bindClick('supplyBtn', () => action('drink', {}, { force: true }));
bindClick('eatBtn', () => action('eat', {}, { force: true }));
bindClick('campBtn', () => toggleCampAction());
bindClick('steadyBtn', () => toggleSteady());
bindClick('helpBtn', () => action('help', {}, { force: true }));
bindClick('lampBtn', () => {
  if (!run?.derived?.lamp) { ui.toast('你没有头灯！夜间也不会自动点亮（出发前请采购头灯）'); return; }
  action('toggleLamp', {}, { force: true });
});
bindClick('muteBtn', () => {
  state.muted = !state.muted; ui.setMute(state.muted); audioSys?.setMuted?.(state.muted);
  if (audio) audio.master.gain.value = state.muted ? 0 : 1;
});
bindClick('restartBtn', () => confirmRestart());
bindClick('weatherBtn', () => {
  if (state.offline && solo) {
    const wantStorm = state.weatherPhase !== 'storm';
    solo.front = manualV13(solo.front, solo.simSec, wantStorm, { x: soloPlayer.x });
    climate = solo.front; applyWeatherState(solo.weatherAt(soloPlayer));
    ui.toast(wantStorm ? '离线演示：切换为白毛风' : '离线演示：切换为晴天');
    maybeSaveNow('天气切换');
  } else if (allowManualWeather) net.send({ t: 'weather', on: state.weatherPhase !== 'storm' });
});
$('labelBtn')?.addEventListener('click', () => {
  if (!world.labelGroup) return;
  world.labelGroup.visible = !world.labelGroup.visible;
  $('labelBtn').setAttribute('aria-pressed', String(world.labelGroup.visible));
});
$('nav')?.addEventListener('change', () => {
  state.nav = $('nav').checked;
  $('mapCard').hidden = !state.nav;
  if (world.labelGroup) world.labelGroup.visible = state.nav;
});
bindClick('nav', () => {});

function confirmRestart() {
  if (!run) return;
  if (!confirm('重开将放弃当前进度并返回行前采购页（可套用上次清单重新报价）。确定重开？')) return;
  if (state.offline) {
    if (!saves.discard(state.mode)) { ui.toast('无法清除旧档，已取消重开'); return; }
    exitToHome('已放弃本局，请重新采购。');
  } else {
    action('resetRun', { confirm: true }, { force: true });
  }
}

// 结算页按钮
bindClick('finishAgain', () => confirmRestart());
bindClick('finishRestartBtn', () => confirmRestart());
bindClick('finishClose', () => { $('finishOverlay').hidden = true; });
bindClick('cardBtn', () => { recordResult(); cardApi?.preview?.(); });
bindClick('spectateBtn', () => {
  const target = [...remotes.entries()].find(([id, r]) => !r.isBot && r.t.stage === 'active' && r.t.connected !== false);
  if (!target) { ui.toast('当前没有可跟随的存活好友'); return; }
  spectatingId = target[0]; state.spectating = true;
  $('finishOverlay').hidden = true;
  ui.toast('已进入只读观战：跟随队友视角，不能移动、拾取或交易。按 Esc 或点结算退出。');
  state.dist = 8;
});

// 手记内合作按钮
function selectedTarget() {
  const id = Number($('person')?.value);
  if (!id) { ui.toast('请先选择一名同房真人'); return null; }
  const r = remotes.get(id);
  return r ? { id, runId: r.t.runId, r } : null;
}
function coopInvite(kind) {
  const t = selectedTarget(); if (!t) return;
  action(kind, { targetId: t.id, targetRun: t.runId }, { force: true });
}
bindClick('team', () => coopInvite('team'));
bindClick('link', () => coopInvite('link'));
bindClick('unlink', () => action('unlink', {}, { force: true }));
bindClick('leaveTeam', () => { if (confirm('离队将解散当前队伍且未完成的全员记录取消，确定？')) action('leaveTeam', {}, { force: true }); });
bindClick('inviteTentBtn', () => coopInvite('tent'));
bindClick('inviteRopeBtn', () => coopInvite('rope'));
bindClick('ropeReleaseBtn', () => action('ropeRelease', {}, { force: true }));
bindClick('carryBtn', () => {
  const down = [...remotes.entries()].find(([id, r]) => !r.isBot && r.t.down && distance(r.t, state.pos) < 14);
  const t = selectedTarget() || (down ? { id: down[0], runId: down[1].t.runId } : null);
  if (!t) { ui.toast('附近 14 以内没有倒地队友可背负'); return; }
  action('carryStart', { targetId: t.id, targetRun: t.runId }, { force: true });
});
bindClick('carryDropBtn', () => action('carryDrop', {}, { force: true }));
bindClick('grantStoveBtn', () => { const t = selectedTarget(); if (t) action('grantStove', { targetId: t.id, targetRun: t.runId }, { force: true }); });
bindClick('gift', () => {
  const t = selectedTarget(); if (!t) return;
  const food = run?.inventory?.find((i) => i.id === 'food' && i.qty > 0);
  if (!food) { ui.toast('没有干粮可赠'); return; }
  action('transfer', { targetId: t.id, targetRun: t.runId, uid: food.uid, qty: 1 }, { force: true });
});
bindClick('accept', () => { if (run?.invite) action('accept', { inviteId: run.invite.id }, { force: true }); });
bindClick('reject', () => { if (run?.invite) action('reject', { inviteId: run.invite.id }, { force: true }); });
bindClick('place', () => {});
$('place') && $('place').replaceChildren(...camps.map((c, i) => new Option(c.name, i)));
bindClick('meet', () => action('meet', { index: Number($('place').value) }, { force: true }));
bindClick('mapSetMeetBtn', () => {
  $('meeting').hidden = false;
  $('journal').close(); toggleMap(true);
  ui.toast('已打开地图：可在地图上点击「集合」标记集合位置（需先组队）');
});

// 手记动态按钮委托
$('journal')?.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.invTransfer) {
    const t = selectedTarget(); if (!t) return;
    const item = run?.inventory?.find((i) => i.uid === b.dataset.invTransfer);
    action('transfer', { targetId: t.id, targetRun: t.runId, uid: b.dataset.invTransfer, qty: 1 }, { force: true });
  } else if (b.dataset.invDrop) {
    const item = run?.inventory?.find((i) => i.uid === b.dataset.invDrop);
    if (!item) return;
    if (!confirm(`确定放下 ${ITEMS[item.id]?.name || '该物品'}？放置后会留在原地，只能由你本人拾回。`)) return;
    action('drop', { uid: b.dataset.invDrop, qty: 1 }, { force: true });
  } else if (b.dataset.pickup) {
    action('pickup', { dropId: b.dataset.pickup }, { force: true });
  } else if (b.dataset.revokeStove) {
    const id = Number(b.dataset.revokeStove); const r = remotes.get(id);
    action('revokeStove', { targetId: id, targetRun: r?.t.runId }, { force: true });
  } else if (b.dataset.jact === 'claim') {
    // 找最近营地领取
    let best = -1, bd = 42;
    camps.forEach((c, i) => { const d = Math.hypot(c.x - state.pos.x, c.z - state.pos.z); if (d < bd) { bd = d; best = i; } });
    if (best < 0) { ui.toast('请靠近正规营地（40 米场景单位内）再领取应急干粮'); return; }
    action('claimSupply', { campIndex: camps.indexOf(camps[best]) >= 0 ? camps[best] && WAYPOINTS.indexOf(camps[best]) : best }, { force: true });
  } else if (b.dataset.jact === 'water') {
    const ws = (run?.waterSources || []).map((w) => ({ ...w, d: Math.hypot(w.x - state.pos.x, w.z - state.pos.z) })).sort((a, b) => a.d - b.d)[0];
    if (!ws) { ui.toast('未找到水源信息'); return; }
    ui.toast(`最近水源：${ws.name}（${Math.round(ws.d * ALT_SCALE)} 游戏米）· ${ws.condition} · 本局剩余 ${ws.remainingHalf} 次饮水 · 下一个机会：${ws.next}`, 7000);
    if (ws.d < 38) {
      if (confirm(`已在「${ws.name}」（${ws.condition}），是否取水补充水瓶？`)) action('fillWater', { sourceId: ws.id }, { force: true });
    } else ui.toast('走近水源 38 场景单位内后可补水');
  } else if (b.dataset.jact === 'forecast') {
    const points = WAYPOINTS.filter(w => ['camp', 'peak', 'lake'].includes(w.kind));
    const nowSim = run?.simSec || 0;
    const txt = points.map((w) => {
      const s = sampleV13(climate || v13Front(1, state.mode), nowSim + 120, w);
      return `${w.name}：${s.phase === 'storm' ? '白毛风' : s.phase === 'warning' ? '预警' : '晴'}（约剩 ${s.remainSec} 秒）`;
    }).join('\n');
    $('outlook').hidden = false; $('outlook').textContent = '120 秒后各地天气（按当前锋面推算，剩余时间从预报时刻起算）\n' + txt;
  } else if (b.dataset.jact === 'wait') {
    action('help', { text: '在营地等队友' }, { force: true });
  }
});

bindClick('cook', () => tentAction('cook'));
bindClick('forecast', () => {
  const nowSim = run?.simSec || 0;
  $('outlook').hidden = !$('outlook').hidden;
  $('outlook').textContent = WAYPOINTS.filter((w) => w.kind === 'camp').map((w) => { const s = sampleV13(climate || v13Front(1, state.mode), nowSim, w); return `${w.name}：${s.phase === 'storm' ? '白毛风' : s.phase === 'warning' ? '起风' : '晴'}，剩 ${s.remainSec}s`; }).join(' · ');
});
bindClick('wait', () => action('help', { text: '营地休整，等我一下' }, { force: true }));
bindClick('interact', () => doInteractF());

// 撤离与脱困
bindClick('escapeBtn', () => { action('recoverPosition', {}, { force: true }); });
bindClick('withdraw', () => { $('confirmBox').hidden = false; });
bindClick('cancelExit', () => { $('confirmBox').hidden = true; });
bindClick('exitNow', () => { action('withdraw', { confirm: true }, { force: true }); $('journal').close(); });
bindClick('taskCancelBtn', () => { action('cancelAction', {}, { force: true }); });
bindClick('saveExitBtn', () => {
  if (state.offline) {
    const r = maybeSaveNow('手动保存退出');
    if (!r.ok) { ui.toast('保存失败，未退出：' + (r.error || '')); return; }
    exitToHome();
  } else {
    if (!confirm('离开后将清除本机恢复凭据，无法再恢复本局。确定离开房间？')) return;
    try { sessionStorage.removeItem('aotai-v13-resume'); } catch {}
    resumeInfo.token = null;
    exitToHome('已主动离开联机房间，本机恢复凭据已清除。');
  }
});

function exitToHome(note = '') {
  net.close();
  closeAllSessions();
  freshResetUi();
  $('joinStatus').textContent = note || '已保存并返回准备页。';
}
function closeAllSessions() {
  tracking = null;
  $('buddyBadge').hidden = true;
  state.joined = state.offline = state.disconnected = state.spectating = false;
  state.steady = false;
  $('steadyBtn')?.setAttribute('aria-pressed', 'false');
  run = soloPlayer = solo = climate = pendingOnlineCart = null;
  pending.clear();
  reqSeq = 1;
  saveDirty = false;
  savingDisabledReason = '';
  lastSaveAt = lastSimForSave = 0;
  pingMs = null;
  ui.setPing(null);
  diary = { events: [], sky: new Set(), trail: [], end: null };
  if (self) { disposeHiker(self); self = null; }
  for (const id of [...remotes.keys()]) removeRemote(id);
  for (const g of tentModels.values()) tentLayer.remove(g);
  tentModels.clear();
  for (const m of dropModels.values()) dropLayer.remove(m);
  dropModels.clear();
  mapView?.close?.();
  $('offlineDepartBar')?.remove();
  $('collapseOverlay').hidden = true;
  $('finishOverlay').hidden = true;
}
function placeCairn() {
  if (!run || state.downed || state.finished || run.tentId) { if (run?.tentId) ui.toast('请先离开帐篷再堆玛尼堆'); return; }
  const note = $('note')?.selectedIndex || 0;
  if (state.offline) {
    state.localCairns.push({ id: Date.now(), ownerName: state.name, x: +(state.pos.x + Math.sin(state.ry) * 1.8).toFixed(2), z: +(state.pos.z + Math.cos(state.ry) * 1.8).toFixed(2), ry: state.ry, note });
    if (state.localCairns.length > 3) state.localCairns.shift();
    world.syncPlayerCairns(state.localCairns); scenery.signs(state.localCairns);
    ui.toast('已堆放路标玛尼堆');
    maybeSaveNow('玛尼堆');
  } else net.send({ t: 'cairn', note, x: +(state.pos.x + Math.sin(state.ry) * 1.8).toFixed(2), z: +(state.pos.z + Math.cos(state.ry) * 1.8).toFixed(2) });
}
bindClick('cairnBtn', placeCairn);

// ---------------- 键盘与交互 F ----------------
function isTypingTarget(e) {
  const tag = e.target?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
}
function anyOverlayBlocking() {
  return $('mapOverlay') && !$('mapOverlay').hidden ||
    $('journal')?.open || $('campDialog')?.open || $('fitting')?.open || $('keepsake')?.open ||
    !$('registryModal')?.hidden || !$('guideModal')?.hidden || !$('finishOverlay')?.hidden ||
    document.activeElement === $('chatInput');
}

function doInteractF() {
  if (!run || state.downed || state.finished) return;
  // 求救优先：附近真人倒地 > 雪坑救助 > 普通叙事/遗物调查（真人不因遗物被抢）
  const dn = findNearbyDowned();
  if (dn) {
    action('rescue', { targetId: dn.id, targetRun: dn.runId || remotes.get(dn.id)?.t.runId, downId: dn.downId }, { force: true });
    return;
  }
  if (run.pit && run.ropePartner) { action('ropePull', { targetId: run.ropePartner, targetRun: remotes.get(run.ropePartner)?.t.runId }, { force: true }); return; }
  // 就近队友雪坑绳子拉出：若有 ropePartner 且其 pit
  for (const [id, r] of remotes) {
    if (r.t.pit && run.ropePartner === id && distance(r.t, state.pos) < 18) {
      action('ropePull', { targetId: id, targetRun: r.t.runId }, { force: true }); return;
    }
  }
  const nodeInfo = findNearbyNarrative();
  if (nodeInfo && !nodeInfo.investigated) {
    action('investigate', { nodeId: nodeInfo.id }, { force: true }); return;
  }
  if (nodeInfo && nodeInfo.investigated && confirm('该线索已记录。要安静留下纪念吗？（取消则不上报；仅影响手记）')) {
    action('leaveMemorial', { nodeId: nodeInfo.id }, { force: true }); return;
  }
  // 水源补水
  const ws = (run.waterSources || []).find((w) => Math.hypot(w.x - state.pos.x, w.z - state.pos.z) < 38);
  if (ws) { action('fillWater', { sourceId: ws.id }, { force: true }); return; }
  // 旧 NPC 互动
  if (legacyStory && !legacyStory.done && !legacyStory.walking && legacyStory.kind !== 'sun' && distance(legacyStory, state.pos) < 14) {
    action('legacyInteract', { storyId: legacyStory.id }, { force: true }); return;
  }
  // 地面本人放下物
  const drop = (run.allDrops || []).find((d) => d.ownerId === state.id && d.runId === run.runId && Math.hypot(d.x - state.pos.x, d.z - state.pos.z) < 8);
  if (drop) { action('pickup', { dropId: drop.id }, { force: true }); return; }
  ui.toast('附近没有可互动的目标（施救需急救包且距离 <14，调查需靠近线索 <14）', 2600);
}

function findNearbyDowned() {
  let best = null, bd = 14;
  for (const [id, r] of remotes) {
    if (r.isBot || !r.t.down || r.t.connected === false) continue;
    const d = Math.hypot(r.t.x - state.pos.x, r.t.z - state.pos.z);
    if (d < bd) { bd = d; best = { id, name: r.t.name, downId: r.t.down.id, runId: r.t.runId, distance: d }; }
  }
  return best;
}
function findNearbyNarrative() {
  let best = null, bd = 14;
  for (const n of [...STORY_NODES, ...ENV_TRACES]) {
    const d = Math.hypot(n.x - state.pos.x, n.z - state.pos.z);
    if (d < bd) { bd = d; best = n; }
  }
  if (!best) return null;
  return { id: best.id, title: best.title || best.label, investigated: (run?.journal?.clues || []).includes(best.id), distance: bd };
}

function toggleSteady() {
  if (state.downed) return;
  state.steady = !state.steady;
  if (state.steady) { keys.delete('shift'); state.touchSprint = false; }
  $('steadyBtn')?.setAttribute('aria-pressed', String(state.steady));
  ui.toast(state.steady ? '稳步模式：抓地与抗风增强' : '恢复正常步速', 1500);
}

addEventListener('keydown', (e) => {
  if (isTypingTarget(e)) return;
  const k = e.key.toLowerCase();
  if (!$('joinOverlay').hidden) {
    if (e.key === 'Escape') ui.closeModals();
    return;
  }
  if (mapView?.isOpen()) {
    if (e.key === 'Escape' || k === 'm') { e.preventDefault(); mapView.close(); }
    else if (e.key === '+' || e.key === '=') mapView.zoomBy(1.2);
    else if (e.key === '-') mapView.zoomBy(1 / 1.2);
    return;
  }
  if (e.key === 'Escape') {
    if ($('journal')?.open) $('journal').close();
    if ($('campDialog')?.open) $('campDialog').close();
    ui.closeModals();
    if (state.spectating) { spectatingId = null; state.spectating = false; $('finishOverlay').hidden = false; ui.toast('已退出观战'); }
    return;
  }
  if (state.spectating) return;
  if (state.downed) {
    if (k === ' ' && state.mode === 'roam') { e.preventDefault(); action('return', { downId: run?.down?.id }, { force: true }); }
    return;
  }
  if (e.repeat) return;
  if (e.key === 'Tab') { e.preventDefault(); ui.setRegistryOpen($('registryModal')?.hidden); return; }
  if (k === '?') { ui.setGuideOpen($('guideModal')?.hidden); return; }
  if (k === 'j') { openJournal('summary'); return; }
  if (k === 'm') { e.preventDefault(); toggleMap(); return; }
  if (k === 'q') { action('help', {}, { force: true }); return; }
  if (k === 'v') { toggleSteady(); return; }
  if (k === 'c') { toggleCampAction(); return; }
  if (k === 'g') { action('drink', {}, { force: true }); return; }
  if (k === 'h') { if (run?.derived?.lamp) action('toggleLamp', {}, { force: true }); else ui.toast('未购买头灯'); return; }
  if (k === 'b') { placeCairn(); return; }
  if (k === 'l') { $('labelBtn')?.click(); return; }
  if (k === 'f') { doInteractF(); return; }
  if (k === 'r') { action('recoverPosition', {}, { force: true }); return; }
  if (k === 'k') { confirmRestart(); return; }
  if (k === 'p') { setPanorama(!document.body.classList.contains('panorama')); return; }
  if (e.key === 'Enter') { e.preventDefault(); ui.openChat(); return; }
  if (anyOverlayBlocking()) return;
  if (['w', 'a', 's', 'd', 'shift', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    keys.add(k); e.preventDefault();
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { resetMotionLocal(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) resetMotionLocal(); });

// ---------------- 触屏 ----------------
function detectTouchMode() {
  const coarse = matchMedia('(pointer: coarse)'), fine = matchMedia('(any-pointer: fine)');
  const switchMode = (touch) => document.body.classList.toggle('touch-mode', touch);
  const detect = () => switchMode(coarse.matches && !fine.matches);
  detect();
  coarse.addEventListener('change', detect); fine.addEventListener('change', detect);
  addEventListener('pointerdown', (e) => {
    const onToolbar = e.target.closest('#ctrls button, #quick button, #mobileToggles button');
    if (!onToolbar) switchMode(e.pointerType === 'touch');
  }, true);
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) switchMode(false); }, true);
  addEventListener('wheel', () => switchMode(false), { capture: true, passive: true });
  addEventListener('keydown', (e) => { if (!e.isComposing && !e.target?.matches?.('input,textarea,select,[contenteditable]')) switchMode(false); }, true);
}
function initTouchControls() {
  const base = $('joyBase'), knob = $('joyKnob');
  let joyId = null;
  const setKnob = (x, y) => { if (knob) knob.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`; };
  const clearJoy = () => { state.joy.x = 0; state.joy.y = 0; setKnob(0, 0); };
  const updateJoy = (e) => {
    const r = base.getBoundingClientRect();
    const radius = Math.max(1, r.width / 2);
    const nx = (e.clientX - (r.left + r.width / 2)) / radius, ny = (e.clientY - (r.top + r.height / 2)) / radius;
    const len = Math.hypot(nx, ny), dead = 0.15;
    if (len < dead) { clearJoy(); return; }
    const mag = Math.min(1, (Math.min(1, len) - dead) / (1 - dead));
    state.joy.x = nx / len * mag; state.joy.y = -ny / len * mag;
    setKnob(nx / len * mag * radius * 0.6, ny / len * mag * radius * 0.6);
  };
  base?.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' || joyId !== null) return; joyId = e.pointerId; try { base.setPointerCapture(e.pointerId); } catch {} updateJoy(e); e.preventDefault(); });
  base?.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) updateJoy(e); });
  const endJoy = (e) => { if (e.pointerId !== joyId) return; joyId = null; clearJoy(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) { base?.addEventListener(ev, endJoy); addEventListener(ev, endJoy); }

  const jumpBtn = $('btnJump');
  jumpBtn?.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; state.touchJump = true; e.preventDefault(); });
  const sprintBtn = $('btnSprint');
  let sprintId = null;
  sprintBtn?.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' || sprintId !== null) return; sprintId = e.pointerId; state.touchSprint = true; e.preventDefault(); });
  const endSprint = (e) => { if (e.pointerId !== sprintId) return; sprintId = null; state.touchSprint = false; };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) { sprintBtn?.addEventListener(ev, endSprint); addEventListener(ev, endSprint); }
}
detectTouchMode(); initTouchControls();

const cv = renderer.domElement;
let dragId = null, px = 0, py = 0;
cv.addEventListener('pointerdown', (e) => { if (!state.joined || dragId !== null) return; dragId = e.pointerId; px = e.clientX; py = e.clientY; try { cv.setPointerCapture(e.pointerId); } catch {} });
cv.addEventListener('pointermove', (e) => {
  if (e.pointerId !== dragId || state.spectating) return;
  const dx = e.clientX - px, dy = e.clientY - py; px = e.clientX; py = e.clientY;
  state.yaw -= dx * 0.0045; state.pitch = clamp(state.pitch + dy * 0.0035, -0.25, 1.15);
});
const endDrag = (e) => { if (e.pointerId === dragId) dragId = null; };
for (const ev of ['pointerup', 'pointercancel']) { cv.addEventListener(ev, endDrag); addEventListener(ev, endDrag); }
cv.addEventListener('wheel', (e) => { if (!state.joined) return; e.preventDefault(); state.dist = clamp(state.dist * (e.deltaY > 0 ? 1.1 : 0.9), 3.25, 42); }, { passive: false });
cv.addEventListener('contextmenu', (e) => e.preventDefault());
function setPanorama(hidden) { document.body.classList.toggle('panorama', hidden); world.setPanorama(hidden); }

// ---------------- 试穿与画质兼容 ----------------
initFitting(world, { light: { label: '轻装徒步' }, balanced: { label: '均衡常规' }, heavy: { label: '重装领队' } }, () => outfitChoice, applyOutfitChoice);

// ---------------- 音频 ----------------
let audio = null;
function initWindAudio() { initAudioOnce(); }
function initAudioOnce() {
  if (!audioSys && NarrativeAudioClass) {
    try { audioSys = new NarrativeAudioClass({ muted: state.muted }); } catch {}
  }
  audioSys?.resume?.();
  if (audio) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const master = ctx.createGain(); master.gain.value = state.muted ? 0 : 1; master.connect(ctx.destination);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 380;
    const gain = ctx.createGain(); gain.gain.value = 0.05;
    src.connect(filter).connect(gain).connect(master); src.start();
    const footBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.16), ctx.sampleRate);
    const fd = footBuf.getChannelData(0); for (let i = 0; i < fd.length; i++) fd[i] = (Math.random() * 2 - 1) * Math.exp((-i / fd.length) * 6);
    audio = { ctx, master, filter, gain, footBuf, lastStep: 0, lastHeart: 0 };
  } catch { audio = null; }
}
function playFoot() {
  if (!audio || state.muted) return;
  const ctx = audio.ctx, t = ctx.currentTime;
  const src = ctx.createBufferSource(); src.buffer = audio.footBuf;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
  bp.frequency.value = state.hazardEffects?.kind === 'ice' || (run?.hazards || []).some((h) => h.kind === 'ice' && h.phase === 'active' && h.inside) ? 1900 : 850;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.04, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  src.connect(bp).connect(g).connect(audio.master); src.start(t); src.stop(t + 0.14);
}
function updateAudioLocal(dt) {
  if (audio) {
    const mix = world.weather.mix;
    audio.gain.gain.setTargetAtTime(state.muted ? 0 : (0.04 + mix * 0.3) * (state.insideTent ? 0.3 : 1), audio.ctx.currentTime, 0.4);
    audio.filter.frequency.setTargetAtTime(360 + mix * 520, audio.ctx.currentTime, 0.4);
    const moving = state.joined && !state.downed && !state.insideTent && localActor.speed > 0.2 && localActor.grounded;
    if (moving) { const idx = Math.floor((self?.phase || 0) / Math.PI); if (idx !== audio.lastStep) { audio.lastStep = idx; playFoot(); } }
    if (state.temp < 33.5 && !state.downed && !state.muted) {
      const rate = Math.min(1.6, 1.1 + (33.5 - state.temp) * 0.25), now = performance.now();
      if (now - audio.lastHeart > 1000 / rate) { audio.lastHeart = now; playFoot(); }
    }
  }
  if (audioSys && state.joined) {
    const nNear = findNearestNarrativeAudio();
    audioSys.update({
      pos: { x: state.pos.x, y: state.pos.y, z: state.pos.z }, yaw: state.yaw, camYaw: state.yaw,
      weatherPhase: state.weatherPhase, weatherMix: world.weather.mix, nightMix: world.dayInfo.nightMix || 0,
      camping: state.camping, inTent: state.insideTent, camp: state.insideTent, wet: state.wet, temp: state.temp, speed: localActor.speed,
      phase: run?.activitySec || 0, grounded: localActor.grounded, downed: state.downed, joined: state.joined,
      headlampOn: state.headlampOn, needs: run?.needs, muted: state.muted,
      nearestNarrative: nNear, nearestRelic: nNear, relicDistance: nNear?.distance ?? 999, simSec: run?.simSec || 0,
    }, dt);
  }
}
function findNearestNarrativeAudio() {
  let best = null, bd = 45;
  for (const n of STORY_NODES) {
    const d = Math.hypot(n.x - state.pos.x, n.z - state.pos.z);
    if (d < bd) { bd = d; best = { id: n.id, kind: n.kind, story: n.story, distance: d }; }
  }
  return best;
}

// ---------------- 相机与更新 ----------------
let gradeAngle = 0, campView = 0;
const _camTarget = new THREE.Vector3(), shoulder = new THREE.Vector3();
function updateCamera(dt) {
  let targetPos = state.pos;
  if (state.spectating && spectatingId != null) {
    const r = remotes.get(spectatingId);
    if (r) targetPos = r.hiker.root.position;
  }
  const [fx, fz] = [Math.sin(state.yaw), Math.cos(state.yaw)];
  const ahead = groundY(targetPos.x + fx * 13, targetPos.z + fz * 13), behind = groundY(targetPos.x - fx * 6, targetPos.z - fz * 6);
  const slope = Math.atan2(ahead - behind, 19);
  const snap = camera.position.distanceTo(targetPos) > state.dist + 25;
  gradeAngle += (slope - gradeAngle) * (snap ? 1 : 1 - Math.exp(-dt * 4));
  campView = THREE.MathUtils.damp(campView, state.insideTent ? 1 : 0, 5, dt);
  const radius = state.dist + campView * 2.8;
  const pitch = clamp(state.pitch + campView * 0.27 - gradeAngle * 0.68, -0.56, 1.23);
  const sx = targetPos.x, sy = targetPos.y + 1.28, sz = targetPos.z;
  const idealX = sx - fx * radius * Math.cos(pitch), idealY = sy + radius * Math.sin(pitch), idealZ = sz - fz * radius * Math.cos(pitch);
  let cx = idealX, cy = idealY, cz = idealZ;
  const steps = [0.2, 0.36, 0.52, 0.68, 0.84, 1.0];
  for (let iter = 0; iter < 3; iter++) {
    let lift = 0;
    for (const t of steps) {
      const dx = sx + (idealX - sx) * t, dz = sz + (idealZ - sz) * t;
      const deficit = groundY(dx, dz) + 1.1 - (sy + (cy - sy) * t);
      if (deficit > 0) lift = Math.max(lift, deficit / Math.max(t, 0.18));
    }
    if (lift <= 0.02) break; cy += Math.min(lift, 28);
  }
  cy = Math.max(cy, groundY(cx, cz) + 1.15);
  _camTarget.set(cx, cy, cz);
  camera.position.lerp(_camTarget, snap ? 1 : 1 - Math.exp(-dt * 14));
  camera.position.y = Math.max(camera.position.y, groundY(camera.position.x, camera.position.z) + 0.85);
  shoulder.set(sx, sy, sz);
  world.collision.clipCamera(shoulder, camera.position);
  const viewDist = Math.min(state.dist, camera.position.distanceTo(shoulder));
  self.root.visible = !state.spectating && !state.insideTent && viewDist > (self.root.visible ? 0.78 : 1.02);
  if (state.spectating) {
    const r = remotes.get(spectatingId);
    if (r) { camera.lookAt(r.hiker.root.position.x, r.hiker.root.position.y + 1.3, r.hiker.root.position.z); return; }
  }
  const walking = !reduceMotion.matches && !localActor.fallLeft && !state.downed && !state.insideTent && localActor.grounded && localActor.speed > 0.04;
  const bob = walking && self.phase !== undefined ? Math.sin(self.phase * 2) * 0.05 : 0;
  const cold = !reduceMotion.matches && state.tempStage >= 2 ? Math.sin(performance.now() * 0.021) * 0.025 : 0;
  const side = Math.min(camera.aspect, 1) * viewDist * 0.11, portrait = camera.aspect < 0.9;
  const close = THREE.MathUtils.smoothstep(viewDist, 3.25, 7.6);
  const rise = THREE.MathUtils.lerp(-0.26, viewDist * (portrait ? -0.01 : 0.095), close) - campView * (portrait ? 0.64 : 0.38);
  const f = Math.min(1, viewDist / 2);
  camera.lookAt(targetPos.x - fz * side + cold * 0.5, sy + (rise + bob + cold) * f, targetPos.z + fx * side);
  if (self.tag) self.tag.visible = camera.position.distanceTo(self.root.position) > 26;
}

function updateHeadlamp(dt) {
  const on = state.headlampOn && !state.downed;
  ui.setLamp(state.headlampOn);
  if (self?.headlamp) { self.headlamp.visible = on; self.headlamp.material.emissiveIntensity = on ? 2.8 : 0; }
  const target = on ? 42 : 0;
  headlamp.intensity += (target - headlamp.intensity) * Math.min(1, dt * 6);
  headlamp.visible = headlamp.intensity > 0.25;
  if (!headlamp.visible) return;
  const headYaw = state.ry, fx = Math.sin(headYaw), fz = Math.cos(headYaw);
  headlamp.position.set(state.pos.x + fx * 0.4, state.pos.y + 1.75, state.pos.z + fz * 0.4);
  const tx = headlamp.position.x + fx * 16, tz = headlamp.position.z + fz * 16;
  headlamp.target.position.set(tx, clamp(groundY(tx, tz) + 0.35, state.pos.y - 6, state.pos.y + 9), tz);
  headlamp.target.updateMatrixWorld();
}

function updateRemotes(dt, now) {
  for (const r of remotes.values()) {
    const h = r.hiker, tp = r.t;
    // 远端显示缓冲只影响画面位置；施救/地图使用最新有效 tp.x/z
    if (!r.isBot || tp.mv || !r.isBot) {
      const posObj = { x: h.root.position.x, y: h.root.position.y, z: h.root.position.z };
      h.root.rotation.y = r.motion.sample(now, posObj);
      h.root.position.x = posObj.x; h.root.position.z = posObj.z;
    }
    if (tp.mv !== 2) h.root.position.y = surfaceHeightAt(h.root.position.x, h.root.position.z);
    const d2 = (h.root.position.x - state.pos.x) ** 2 + (h.root.position.z - state.pos.z) ** 2;
    const isDown = !!tp.down || tp.stage === 'down' || tp.mv === 4;
    h.root.visible = isDown || d2 < (h.root.visible ? 230 * 230 : 205 * 205);
    const tentOwnerNear = (run?.allTents || []).find((t) => t.occupants?.some((oid) => String(oid) === String(tp.id)) && (tp.activity === 'inside' || tp.activity === 'sleeping' || tp.mv === 3));
    if (h.body) h.body.visible = !tentOwnerNear;
    if (h.tent) h.tent.visible = false;
    if (!h.root.visible) { r.lastX = h.root.position.x; r.lastZ = h.root.position.z; continue; }
    if (h.headlamp) { const lit = !!(tp.lampOn && !tentOwnerNear); h.headlamp.visible = lit; h.headlamp.material.emissiveIntensity = lit ? 2.6 : 0; }
    if (isDown !== r.downed) { r.downed = isDown; setDowned(h, isDown, tp.down?.cause === 'fall' ? 'fall' : 'cold'); }
    if (isDown) { animateHiker(h, dt, 0); continue; }
    if (tentOwnerNear) continue;
    const speed = Math.hypot(h.root.position.x - r.lastX, h.root.position.z - r.lastZ) / Math.max(dt, 1e-4);
    r.lastX = h.root.position.x; r.lastZ = h.root.position.z;
    h.fallLeft = tp.fallLeft || 0; h.sliding = !!tp.sliding; h.injured = !!tp.injured;
    h.fatigue = tp.fatigue || 0; h.reducedMotion = reduceMotion.matches;
    animateHiker(h, dt, Math.min(speed, 20), 0, world.weather.mix);
  }
}

let lastNet = 0, lastHud = 0, lastDownUi = 0, lastInteractHint = '';
function sendPosNow() {
  if (!run || !run.runId || state.offline || state.disconnected || state.finished || state.downed || state.spectating) return;
  net.send({ t: 'pos', runId: run.runId, x: +state.pos.x.toFixed(2), y: +state.pos.y.toFixed(2), z: +state.pos.z.toFixed(2), ry: +state.ry.toFixed(3), mv: state.insideTent ? 3 : localActor.sprinting ? 2 : 1, sprint: localActor.sprinting, steady: state.steady, slope: localActor.lastSlope || 0, sampleMs: Math.round(performance.now()) });
}

let lastSoloPosMs = 0;
function updateLocal(dt) {
  if (!run) { if (self) self.root.visible = false; return; }
  if (state.disconnected || state.spectating || run.stage === 'shopping') {
    if (self) { self.root.visible = false; animateHiker(self, dt, 0); }
    return;
  }
  if (self && self.root.visible === false && !state.insideTent) self.root.visible = true;
  // 离线权威时钟推进（关闭期间不推进，挂起标签页由 tick 上限保护；睡眠/离线用暂停说明）
  if (state.offline && solo) {
    const nowWall = Date.now();
    // 节流至 ~45ms 同步本地玩家最新坐标与权威位置（对齐服务端 28ms 限频，避免 60fps 每帧无效调用）
    if (soloPlayer.stage === 'active' && !soloPlayer.down && nowWall - lastSoloPosMs >= 45) {
      lastSoloPosMs = nowWall;
      solo.pos(soloPlayer, { runId: soloPlayer.runId, x: state.pos.x, z: state.pos.z, y: state.pos.y, ry: state.ry, mv: state.insideTent ? 3 : 1, sprint: localActor.sprinting, steady: state.steady, slope: localActor.lastSlope || 0 }, nowWall);
    }
  }

  // 背包在身、移动由本地预测；权威状态在身体/背包/位置上校验并回执同步
  if (run.stage !== 'active' || state.downed || run.task && run.task.kind !== 'build' || run.down || run.evac || run.pit) {
    localActor.speed = 0;
    if (self) { self.root.position.copy(state.pos); animateHiker(self, dt, 0); }
    if (run.task?.kind === 'build') {
      localActor.building = run.task.remainingSec;
      if (Math.hypot(state.pos.x - (run.task.params?.x || state.pos.x), state.pos.z - (run.task.params?.z || state.pos.z)) > 0.7) action('cancelAction', {}, { force: true });
    }
    return;
  }

  let ix = state.joy.x, iz = state.joy.y;
  if (!anyOverlayBlocking() && !document.querySelector('input:focus,textarea:focus,select:focus')) {
    if (keys.has('w') || keys.has('arrowup')) iz++;
    if (keys.has('s') || keys.has('arrowdown')) iz--;
    if (keys.has('d') || keys.has('arrowright')) ix++;
    if (keys.has('a') || keys.has('arrowleft')) ix--;
  } else { resetMotionLocal(); }
  const jump = (keys.has(' ') && !anyOverlayBlocking()) || state.touchJump; state.touchJump = false;
  const [fx, fz] = [Math.sin(state.yaw), Math.cos(state.yaw)];
  const x = fx * iz - fz * ix, z = fz * iz + fx * ix;
  if (state.insideTent && (Math.abs(ix) > 0.05 || Math.abs(iz) > 0.05)
      && ![...pending.values()].some(request => request.packet.action === 'leaveTent')) {
    // 移动即离帐：本地预测同步交给权威房间裁定离帐
    action('leaveTent', {}, { force: true });
  }

  const storm = state.weatherPhase === 'storm' ? 1 : state.weatherPhase === 'warning' ? 0.35 : 0;
  const wasFall = localActor.fallLeft, wasSlide = localActor.sliding;
  localActor.pos = state.pos;
  localActor.steady = state.steady;
  if (!state.insideTent) {
    localActor.trail = move(localActor, { x, z, jump, sprint: keys.has('shift') || state.touchSprint }, dt, heightAt, surfaceHeightAt, storm, world.collision);
    state.x = state.pos.x; state.z = state.pos.z;
    clampBounds();
    if (localActor.fallLeft) {
      state.ry = lerpAngle(state.ry, localActor.fallYaw, Math.min(1, dt * 12));
      if (!wasFall) { resetMotionLocal(); moment(localActor.critical ? '滑坠重伤' : '摔倒'); action('slipFall', { severity: localActor.impact || 1.6, critical: !!localActor.critical }, { force: true }); }
    } else if ((Math.abs(ix) > 0.05 || Math.abs(iz) > 0.05)) state.ry = lerpAngle(state.ry, Math.atan2(x, z), Math.min(1, dt * 10));
  } else localActor.speed = 0;

  state.x = state.pos.x; state.z = state.pos.z;
  self.root.position.copy(state.pos);
  self.root.rotation.y = state.ry;
  self.shell?.color?.setScalar(1 - state.wet * 0.34);
  self.fatigue = state.fatigue; self.wet = reduceMotion.matches ? 0 : state.wet;
  self.imbalance = reduceMotion.matches ? 0 : localActor.danger;
  self.injured = state.injuries.some((i) => (i.type === 'sprain' || i.type === 'fracture') && !i.treated);
  self.reducedMotion = reduceMotion.matches; self.fallLeft = localActor.fallLeft; self.sliding = localActor.sliding;
  if (!state.insideTent) animateHiker(self, dt, localActor.speed, localActor.lastSlope, storm, !localActor.grounded);
  else animateHiker(self, dt, 0);

  if (!state.offline && (performance.now() - lastNet > 115 || wasFall !== localActor.fallLeft)) { lastNet = performance.now(); sendPosNow(); }
  if (!state.offline && run.progress) visitClientEstimate();
}
function visitClientEstimate() { /* 航点 visit 由房间收到 pos 后裁定并通过 state 快照返回 */ }
function clampBounds() { state.pos.x = clamp(state.pos.x, -BOUND_X, BOUND_X); state.pos.z = clamp(state.pos.z, -BOUND_Z, BOUND_Z); }

function updateHUDFrame(dt, now) {
  const s = run;
  if (!s) return;
  s.x = state.pos.x; s.z = state.pos.z; s.y = state.pos.y;
  s._alt = worldYToAlt(state.pos.y);
  s._mileage = mileage(s.progress || { stage: 'ridge' }, state.pos, s.outcome === 'lake') / ROUTE_LENGTH;
  ui.updateNeedsHUD(s, { mode: state.mode, offline: state.offline, simSec: s.simSec });
  // 直接使用本帧的天气采样，避免重复扣时或改写房间快照。
  ui.updateProgressHUD(s, state.pos, s.simSec || 0, {
    phase: state.weatherPhase, remainSec: state.weatherRemainSec,
  });
  ui.setOnline(remotes.size + 1);

  // 罗盘
  const nextWp = state.nav && !state.finished ? goal(s.progress || { stage: 'ridge' }, state.pos) : null;
  const downed = [];
  for (const [id, r] of remotes) if (!r.isBot && (r.t.down || r.t.stage === 'down')) downed.push({ x: r.t.x, z: r.t.z, name: r.t.name });
  let nearestCamp = null, cd = Infinity;
  for (const c of camps) { const d = distance(c, state.pos); if (d < cd) { cd = d; nearestCamp = c; } }
  const target = tracking && remotes.get(tracking.id)?.t;
  if (!target || target.runId !== tracking.runId || target.outcome || (tracking.team && tracking.team !== s.team)) tracking = null;
  const tracked = tracking && (state.nav || (s.team && target.team === s.team)) && !state.finished ? target : null;
  $('buddyBadge').hidden = !tracked;
  const meters = tracked ? Math.round(distance(state.pos, tracked) * ALT_SCALE) : 0;
  if (tracked) {
    const name = [...tracked.name].slice(0, 6).join('');
    $('buddyBadge').textContent = `${name} · ${tracked.connected === false ? '离线，上次位置 ' : ''}${meters ? meters + 'm' : '就在身边'}`;
  }
  ui.drawCompass({ yaw: state.yaw, pos: state.pos, nextWp, tracked: meters && !tracked.down ? tracked : null, nearestCamp: (state.weatherPhase !== 'sunny' || (s.needs?.temp ?? 37) < 35.5) ? nearestCamp : null, downed });

  // 建议与优先提示：求救 > 平衡风险 > 身体异常 > 环境氛围
  const dn = findNearbyDowned();
  if (dn) { if ($('rescueBar')) { $('rescueBar').hidden = false; $('rescueBar').textContent = `F · 救援 ${dn.name}（需急救包 1 个）`; } }
  else if ($('rescueBar')) {
    const node = findNearbyNarrative();
    if (node) { $('rescueBar').hidden = false; $('rescueBar').textContent = `F · ${node.investigated ? '回看/纪念' : '调查'}：${node.title}`; }
    else if ((s.allDrops || []).some((d) => d.ownerId === state.id && Math.hypot(d.x - state.pos.x, d.z - state.pos.z) < 8)) { $('rescueBar').hidden = false; $('rescueBar').textContent = 'F · 拾回你放下的物品'; }
    else $('rescueBar').hidden = true;
  }

  if (dn) ui.showAdvice(`🆘 ${dn.name} 倒地求救！距离 ${Math.round(dn.distance * ALT_SCALE)} 游戏米 · 靠近按 F 施救`, 'high');
  else if (localActor.sliding || localActor.fallLeft || localActor.danger > 0.25) ui.showAdvice(localActor.fallLeft ? '摔倒中 · 保持稳步后起身' : localActor.sliding ? '正在滑坠！松开方向或按 V 稳步制动' : '脚下失衡风险升高 · 松开疾跑按 V 切稳步', localActor.danger > 0.6 || localActor.fallLeft ? 'high' : 'warn');
  else if (s.pit) ui.showAdvice(`陷入雪坑！按 F 请绳索同伴拉出，或在背包/地图旁点自救（剩 ${Math.ceil(s.pit.remainingSec)} 秒）`, 'high');
  else {
    const adv = [];
    if (s.tentId) adv.push(`帐内 · 帐篷耐久 ${Math.round(s.tent?.durability || 100)} · 打开背包/扎营面板管理`);
    else if (s.task?.kind === 'build') adv.push(`正在搭建帐篷 · 站稳不动（剩 ${Math.ceil(s.task.remainingSec)} 秒），移动将取消`);
    if (s.needs?.warnings?.length) adv.unshift(s.needs.warnings.slice(0, 3).map((w) => w.label).join(' / '));
    if (s.altitude?.level) adv.push(`高反 ${s.altitude.level} 级：减缓攀升或回撤`);
    if (legacyStory && !legacyStory.done && !legacyStory.walking && distance(legacyStory, state.pos) < 25) adv.push(`${titles[legacyStory.kind] || '同行信号'} · 靠近按 F`);
    if (state.offline) adv.push(savingDisabledReason ? '存储不可用！' : (lastSaveAt ? `上次存档 ${Math.round((now - lastSaveAt) / 1000)} 秒前` : '行走每 30 秒自动存档'));
    ui.showAdvice(adv.join('　'));
  }

  if (mapView.isOpen()) mapView.update(mapContext());
  else if (state.nav) ui.drawMinimap({ self: { x: state.pos.x, z: state.pos.z, ry: state.ry, id: state.id, team: s.team }, players: [...remotes.values()].filter((r) => !r.isBot).map((r) => r.t), visible: state.nav });
  if ($('journal')?.open && now - lastInteractHint > 1000) { lastInteractHint = now; refreshJournalNow(); }
  if ($('campDialog')?.open && s.tentId && now - lastDownUi > 600) { lastDownUi = now; renderTentPanel(); }

  ui.showDownOverlay(s, state.mode, s.simSec);
  if (s.evac) ui.toastOnceEvac = true;
  if (s.evac && $('collapseCount')) $('collapseCount').textContent = `🚁 卫星救援已受理 · 撤离倒计时 ${Math.ceil(s.evac.remainingSec)} 秒`;

  // 自动撤退：原主线顺序由房间校验；抵达湖岸且满足条件时自动发 finish（也可不主动，Room.pos 自动判 lake）
  if (state.canAutoFinish !== false && canFinish(s.progress || {}, state.pos) && !s.outcome && !state.downed) {
    if (now - (state.lastFinishTry || 0) > 3000) { state.lastFinishTry = now; action('finish', {}, { force: true }); }
  }

  // 环境暗角与雾
  const frost = Math.max(world.weather.mix, Math.max(0, (36 - state.temp) / 6) * 0.85, (s.hazardEffects?.visibilityMul ?? 1) < 1 ? 0.4 : 0);
  $('stormFx').style.opacity = Math.min(0.92, frost).toFixed(3);
}

$('rescueBar')?.addEventListener('click', () => doInteractF());

// 雪坑自救按钮（非调试，普通游戏 HUD）
function ensureStruggleBtn() {
  let b = $('struggleBtn');
  if (run?.pit) {
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.id = 'struggleBtn'; b.className = 'pill-btn struggle-btn'; b.textContent = '奋力挣脱雪坑（耗体力）'; $('hudAlerts')?.appendChild(b); b.onclick = () => action('struggle', {}, { force: true }); }
    b.hidden = false;
  } else if (b) b.hidden = true;
}

let framePrev = 0, frames = 0, frameStart = 0, longest = 0, slowFrames = 0;
function measureFrames(now) {
  if (!framePrev || now - framePrev > 1500) { framePrev = frameStart = now; frames = longest = slowFrames = 0; return; }
  if (now - framePrev > 19) slowFrames++;
  longest = Math.max(longest, now - framePrev); framePrev = now; frames++;
  if (now - frameStart < 1000) return;
  const fps = Math.round(1000 * frames / (now - frameStart));
  if (world.budget.sample(fps, slowFrames, document.hidden || anyOverlayBlocking())) world.resize();
  const canvas = renderer.domElement;
  $('performanceNote').textContent = `${fps} FPS · 最慢帧 ${Math.round(longest)} ms · ${canvas.width}×${canvas.height} · ${state.offline ? '离线' : pingMs == null ? '联机' : '往返 ' + pingMs + ' ms'}`;
  frameStart = now; frames = longest = slowFrames = 0;
}
let pingMs = null;
net.on('pong', (m) => { pingMs = Math.round(performance.now() - m.ts); ui.setPing(pingMs); });
setInterval(() => { if (!state.offline && net.joined) net.send({ t: 'ping', ts: performance.now() }); }, 2500);
addEventListener('resize', () => { if (!$('fitting').open) world.resize(); mapView?.resize?.(); });

// 离线试玩前：即使尚未点离线独行，也把 #continueBtn 状态准备好
$('joinStatus').textContent = '经典高山段 · 请选择旧档对应的模式';
refreshContinueButton();
const oldMode = new URLSearchParams(location.search).get('mode');
if (Object.hasOwn(MODES, oldMode)) {
  $('mode').value = oldMode;
  $('mode').dispatchEvent(new Event('change'));
}
refreshContinueButton();

// 首次用户交互恢复声音
addEventListener('pointerdown', () => { initAudioOnce(); }, { once: true });

// Prepare the terrain and programs behind the opaque shop. No player or room is advanced.
async function warmSpawn() {
  const inShop = () => !state.joined && !$('fitting').open && !document.hidden;
  if (!inShop()) return;
  const p = routePointByDist(8);
  const feet = new THREE.Vector3(p.x, surfaceHeightAt(p.x, p.z), p.z);
  const preview = camera.clone();
  preview.position.copy(feet).add(new THREE.Vector3(-6, 2.5, -2));
  preview.lookAt(feet.x, feet.y + 1.5, feet.z);
  world.update(0, preview.position, feet);
  await renderer.compileAsync(scene, preview);
  if (inShop()) renderer.render(scene, preview);
}
const idle = window.requestIdleCallback?.bind(window) ?? ((fn) => setTimeout(fn, 50));
idle(() => warmSpawn().catch(error => console.warn('场景预热跳过', error)));
idle(() => { if (!state.joined) ui.reliefCanvas(); });

function tick(frameTime) {
  requestAnimationFrame(tick);
  const rawDt = clock.getDelta();
  const dt = Math.max(0.0001, Math.min(rawDt, 0.05));
  if (!state.joined || !self || run?.stage === 'shopping') return;

  measureFrames(frameTime);
  // 离线模拟时间只在游戏活动且页面可见时推进；地图打开时照常推进，弹窗中除地图外也照常推进（联机同理）
  if (state.offline && solo && !document.hidden) solo.tick(Date.now());
  updateLocal(dt);
  if (!run) {
    if (self) { self.root.visible = false; }
    world.update(dt, camera.position, state.pos);
    renderer.render(scene, camera);
    return;
  }
  updateRemotes(dt, frameTime);
  // 轨迹与天气日记
  if (run && !state.finished) {
    const lastPt = diary.trail.at(-1);
    if (!lastPt || Math.hypot(lastPt[0] - state.pos.x, lastPt[1] - state.pos.z) > 4) {
      diary.trail.push([+state.pos.x.toFixed(1), +state.pos.z.toFixed(1)]);
      if (diary.trail.length > 1800) diary.trail.splice(0, 300);
    }
    const ph = state.weatherPhase; diary.sky.add(ph === 'storm' ? '风雪' : ph === 'warning' ? '起雾' : '晴');
    if (climate) applyWeatherState(sampleV13(climate, solo && state.offline ? solo.simSec : (run.simSec || 0) + (performance.now() - (run._syncAt || 0)) / 1000, state.pos));
    if (state.offline && saveDirty && performance.now() - lastSaveAt > 30000) maybeSaveNow('30 秒自动检查点');
  }
  if (state.offline && solo && run) run.simSec = solo.simSec;

  const roomNow = state.offline && solo ? solo.wallNow() : Date.now();
  recovered.update(state, roomNow, dt, camera);
  const storySec = solo && state.offline ? solo.simSec :
    (run.simSec ?? 0) + (performance.now() - (run._syncAt ?? performance.now())) / 1000;
  scenery.update(state, legacyStory, remotes, frameTime / 1000, dt, storySec);
  updateCamera(dt); updateHeadlamp(dt);
  if (run?.simSec !== undefined) world.syncDayTime(world.dayInfo.timeOfDay, world.dayInfo.dayLenSec);
  if (narrative) {
    try { narrative.update({ pos: state.pos, journal: run?.journal || { clues: [], reported: [], memorialized: [] }, headlampOn: state.headlampOn, weatherPhase: state.weatherPhase, simSec: run?.simSec || 0, simplifyVictims: state.mode === 'roam' ? ($('simplifyVictims').checked ?? true) : $('simplifyVictims').checked, reducedMotion: reduceMotion.matches, mode: state.mode }, camera, dt); } catch (e) { if (!narrative._err) { narrative._err = true; console.warn(e); } }
  }
  syncTentLayer(run?.allTents || (solo ? [...solo.tents.values()].map((t) => ({ ...t, occupants: [...t.occupants] })) : []));
  syncDropLayer(run?.allDrops || solo?.drops || []);
  if (solo && state.offline && !run?.memorials) renderMemorials(solo.memorials);
  else if (run?.memorials) renderMemorials(run.memorials);
  syncHazardVisuals(run?.hazards || (solo ? sampleHazardsForClient(solo) : []), run?.simSec || 0);
  ensureStruggleBtn();
  if (nowMs() - lastHud > 150) { lastHud = nowMs(); updateHUDFrame(dt, nowMs()); }
  updateAudioLocal(dt);
  // 近景气泡尺寸限制
  for (const h of [self, ...[...remotes.values()].map((r) => r.hiker)]) {
    if (!h) continue;
    if (h.bubble) { h.bubble.age += dt; h.bubble.sprite.material.opacity = Math.max(0, 1 - Math.max(0, h.bubble.age - 3.6) / 0.9); if (h.bubble.age > 4.5) { h.root.remove(h.bubble.sprite); disposeSprite(h.bubble.sprite); h.bubble = null; } }
  }
  world.update(dt, camera.position, self.root.position);
  // Under the map, maintain input, simulation, and network updates at the normal rate.
  if (!mapView.isOpen() || frameTime - lastMapBackground >= 100) {
    renderer.render(scene, camera);
    lastMapBackground = frameTime;
  }
}
let lastMapBackground = 0;
function nowMs() { return performance.now(); }
function sampleHazardsForClient(r) {
  return (r.hazardPlan || []).filter((ev) => r.simSec >= ev.start - 20 && r.simSec < ev.end).map((ev) => {
    const phase = r.simSec < ev.start ? 'upcoming' : r.simSec < ev.start + ev.warningSec ? 'warning' : 'active';
    return { id: ev.id, kind: ev.kind, name: ev.name, x: ev.x, z: ev.z, radius: ev.radius, phase, remainSec: Math.ceil(phase === 'upcoming' ? ev.start - r.simSec : phase === 'warning' ? ev.start + ev.warningSec - r.simSec : ev.end - r.simSec), guide: ev.guide };
  }).filter((h) => h.phase !== 'upcoming');
}
tick();
