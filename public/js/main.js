// 鳌太线 v1.4 · 主入口：采购 → 出发 → 行走预测 → 房间权威裁定 → 营地/救援/叙事 → 终局与纪念卡。
import * as THREE from 'three';
import {
  MAP_VERSION, WAYPOINTS, ALL_LANDMARKS, ROUTE_LENGTH, ROUTE_KM, routePointByDist, worldYToAlt, WORLD_W, WORLD_D, LIMIT_X, LIMIT_Z, ALT_SCALE, RIDGE_START, START_YAW, byId,
  branches, branchPaceFactor,
} from '/shared/mountain.js';
import { initHeightField, heightAt, surfaceHeightAt } from '/shared/height.js';
import { buildTrailTent } from './fabric.js';
import { groundY } from './relief.js';
import { loadAlpine, bindQuality } from './alpine.js';
import { prepareResources } from './preload.js';
import { setStoneImage, slipSurfaceAt } from './terrain.js';
import { initWorld } from './world.js';
import { createVanArrival } from './van-arrival.js';
import { landmarkView } from './viewpoints.js';
import { ACTIVITY_LABEL } from './labels.js';
import { bindFrameLimit } from './frame-limit.js';
import { bindHistory } from './frame-history.js';
import { bindRenderBudget } from './render-budget.js';
import * as playerApi from './player.js';
import { initFitting } from './fitting.js';
import { MotionBuffer } from './motion-buffer.js';
import { Net } from './net.js';
import * as ui from './hud-v13.js';
import { SelfTalk, localMandarinVoice, speakSelfTalk, stopSelfTalkVoice } from './self-talk.js';
import { hikerCues, hikerPose } from './hiker-behavior.js';
import { travellers } from './travellers.js';
import { aiVisibility, disposeAI, placeHikerBubble } from './ai-visibility.js';
import { titles } from '/shared/stories.js';
import { field, equip } from './field.js';
import { Room, brief, snapshot } from '/shared/room.js';
import { PROTOCOL, RULES_VERSION, MODES, ITEMS, derive, PRESET_BY_ID, ROAM_PRESET, matchPresetId, validateCart } from '/shared/catalog.js';
import { distance, goal, bearingTarget, mileage, stationOutcome, camps, project, STAGES, formatStamp, nearestWaypoint } from '/shared/progress.js';
import { MOBILITY } from '/shared/mobility.js';
import { move, footing } from '/shared/movement.js';
import { tempStageOf, restrictions, effectiveCap, SOAKED_WETNESS } from '/shared/needs.js';
import { sampleV13, mountainSky, frontCover, v13Day, v13Front, manualV13 } from '/shared/weather.js';
import { evaluateCamp, taskDuration, sleepSimSeconds, tentForecast, terrainLabel, STOVE_TASKS, WARM_GAIN } from '/shared/camp.js';
import { waterOffer, withinReach, STORIES, STORY_NODE_BY_ID, INCIDENTS, nearNarrativeNode } from '/shared/sites.js';
import { SaveStore } from '/shared/saves.js';
import { initShop } from './shop.js';
import { createPackPhysics } from './pack-physics.js';
import { resupplyView } from './resupply-view.js';
import { trailEffects } from './trail-effects.js';
import { renderItinerary } from './atlas.js';
import { createMapView } from './map-view.js';
import { createTentInterior } from './tent-interior.js';
import { createOutdoorFpRig } from './fp-rig.js';
import { createHandheldGps } from './handheld.js';
import { preloadHikerModel } from './outfit.js';
import { onFpViewmodelReady, preloadFpViewmodel } from './fp-assets.js';
import { prepModeGuide, formatActionableWarnings, TrekGuide } from '/shared/trek-guide.js';

const {
  HIKER_HEIGHT, createHiker, animateHiker, showBubble, setDowned, disposeSprite,
  triggerHikerItemAction, clearHikerItemAction,
} = playerApi;
const setTent = playerApi.setTent || playerApi.setCamping;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerpAngle = (a, b, t) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const fmtTime = ui.fmtTime;

async function prepareWorld() {
  const resources = await prepareResources();
  await initHeightField(resources.height);
  loadAlpine(resources);
  setStoneImage(resources.stone);
  return initWorld($('app'), resources.foothills);
}
const world = await prepareWorld();
const { scene, camera, renderer } = world;
scene.add(camera); // 挂在主相机上的室外第一人称双臂/登山杖/手持机骨架依赖 camera 位于 scene 中
const fpRig = createOutdoorFpRig(camera);
const tentInterior = createTentInterior(renderer);
if (typeof window !== 'undefined') window.__tentInterior = tentInterior;
const scenery = field(scene, world.collision.surface);
const recovered = travellers(scene, disposeHiker, world.collision.surface);
bindQuality(world);
const diagnostics = bindHistory(world, RULES_VERSION, bindRenderBudget(world));
const frameGate = world.frameGate = bindFrameLimit(() => {
  framePrev = 0;
  diagnostics.pause();
  $('performanceNote').textContent = '';
});

// A soft, wide beam with slow falloff keeps the trail visible beyond the first few steps.
const headlamp = new THREE.SpotLight(0xfff4d6, 0, 32, 1.02, .95, .55);
// Keep the spotlight in the compiled light set even while it is switched off.
// Changing the number of lights forces a new shader for every lit material.
headlamp.castShadow = false;
headlamp.position.set(0,1,0);
scene.add(headlamp, headlamp.target);
// The detailed hands can arrive after warmSpawn. Prepare their materials
// with the landscape lights before the first reach for the headlamp.
onFpViewmodelReady(() => renderer.compile(fpRig.root, camera, scene));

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
let memorials = [];
let personalMemorials = [];
let memorialStorageKey = '';
let memorialSignature = '';
let selectedMemorial = null;
const memorialModels = new Map();
const supplyModels = resupplyView(scene);
const trailSigns = trailEffects(scene);

let narrative = null, audioSys = null;
try { const m = await import('/js/narrative-view.js'); narrative = m.initNarrative?.(scene, world.collision.surface) || null; } catch (e) { console.warn('narrative-view 尚未就绪', e); }
let NarrativeAudioClass = null;
try { const m = await import('/js/audio-v13.js'); NarrativeAudioClass = m.NarrativeAudio || null; } catch (e) { console.warn('audio-v13 尚未就绪', e); }
let MusicDirectorClass = null;
try {
  const m = await import('/js/music-v14.js');
  MusicDirectorClass = m.MusicDirector || null;
} catch (e) { console.warn('music-v14 尚未就绪', e); }
let cardApi = null;
try { cardApi = await import('/js/card.js'); } catch {}

const net = new Net();
const remotes = new Map();
let self = null, run = null, solo = null, soloPlayer = null;
let lastSaveAt = 0, lastSimForSave = 0, saveDirty = false, lastSavedSimText = '';
let savingDisabledReason = '';
let resumeInfo = { token: null, playerId: null, mode: null };
let spectatingId = null, spectatorTime = null, previousView = null;
let legacyStory = null;
let climate = null;
let markers = [];
let guideOpenOnce = false;

const state = {
  joined: false, offline: false, id: null, name: '', color: '#7fdcff', mode: 'trek', nav: true,
  firstPerson: false, minimalHud: false,
  pos: new THREE.Vector3(), ry: START_YAW, yaw: START_YAW, pitch: 0.21, dist: 3.4,
  stamina: 100, temp: 37, tempStage: 0, fatigue: 0, wet: 0, injury: 0, injuries: [],
  camping: false, insideTent: false, inTent: false, tentId: null, building: 0,
  downed: false, downCause: null, finished: false, finishSec: null, outcome: null,
  joy: { x: 0, y: 0 }, jumpPressed: false, touchSprint: false, steady: false, sprinting: false,
  muted: false, headlampOn: false, pointerLocked: false, weatherPhase: 'sunny', weatherRemainSec: 0, weatherRecvAt: 0, weatherKind: null, weatherLiquid: 0, weatherLabel: '', wind: 1,
  lastWp: WAYPOINTS[0], visited: new Set(), localCairns: [], disconnected: false,
  hazardEffects: null, restrictions: restrictions({ needs: { stamina: 100, energy: 100 }, injuries: [] }),
  nearbyNode: null, nearbyDowned: null, nearbyWater: null, spectating: false,
};
const MUSIC_PREF_KEY = 'aotai-v14-music-enabled';
function readMusicEnabled() {
  try { return localStorage.getItem(MUSIC_PREF_KEY) !== '0'; } catch { return true; }
}
function writeMusicEnabled(on) {
  try { localStorage.setItem(MUSIC_PREF_KEY, on ? '1' : '0'); } catch { /* 隐私模式忽略 */ }
}
let music = null;
if (MusicDirectorClass) {
  try {
    music = new MusicDirectorClass({
      enabled: readMusicEnabled(),
      muted: state.muted,
      mode: 'menu',
      volume: 0.72,
    });
  } catch { music = null; }
}
if (typeof window !== 'undefined') {
  window.__aotaiMusic = music;
}
function syncMusicUi() {
  const on = music ? music.enabled : readMusicEnabled();
  const trackLabel = '原创进行曲《铁脊》';
  const btn = $('musicBtn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? `关闭配乐（${trackLabel}）` : `开启配乐（${trackLabel}）`;
  }
  const pauseBtn = $('pauseMusicBtn');
  if (pauseBtn) pauseBtn.textContent = on ? '开启' : '关闭';
}
function initMusic() {
  if (!music || !music.enabled || state.muted) return;
  music.resume();
}
function enterFieldMusic() {
  if (!music) return;
  music.setMode('field');
  if (music.enabled && !state.muted) music.resume();
}
const localActor = { pos: state.pos, mode: 'trek', loadout: { speedMul: 1, coldMul: 1 }, tool: 'poles', ...footing() };
const keys = new Set();
const clock = new THREE.Clock();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let arrival = null, arriving = false;
const BOUND_X = WORLD_W / 2 - 20, BOUND_Z = WORLD_D / 2 - 20;

function storage() { try { return window.localStorage; } catch { return null; } }
const saves = new SaveStore(storage());
// 每篇单独保存，多标签页同时发现不同纪事时也能保留。调查和纪念仍由本局 Room 判定。
const incidentKey = id => 'aotai-v14-incident-' + id;
const archive = new Set();
try {
  for (const { id } of INCIDENTS) {
    if (storage()?.getItem(incidentKey(id)) === '1') archive.add(id);
  }
} catch { /* 浏览器禁用存储时仍可在本页回看。 */ }

function collectIncidents(clues) {
  for (const id of clues) {
    if (archive.has(id) || !STORY_NODE_BY_ID[id]?.source) continue;
    archive.add(id);
    try { storage()?.setItem(incidentKey(id), '1'); } catch { /* 本页保留 */ }
  }
}
const trekGuide = new TrekGuide({ storage: storage() });
let lastGuideNow = 0;
const selfTalk = new SelfTalk();
let spokenLine = '';
function updateSelfTalk(s, now) {
  const line = selfTalk.update(s, now);
  if (line === spokenLine) return;
  spokenLine = line;
  ui.showSelfTalk(line);
  stopSelfTalkVoice();
  if (line && !state.muted) speakSelfTalk(line);
}

function renderModeGuideCard(mode) {
  const box = $('modeGuideCard');
  if (!box) return;
  const g = prepModeGuide(mode);
  const head = document.createElement('div');
  head.className = 'mode-guide-head';
  const title = document.createElement('b');
  title.textContent = g.title;
  const badge = document.createElement('span');
  badge.className = 'mode-guide-badge';
  badge.textContent = g.badge;
  head.append(title, badge);
  const list = document.createElement('ul');
  list.className = 'mode-guide-list';
  for (const line of g.bullets) {
    const li = document.createElement('li');
    li.textContent = line;
    list.appendChild(li);
  }
  box.replaceChildren(head, list);
}

const VIEW_PREF_KEY = 'aotai-v14-view-pref:';
const HUD_PREF_KEY = 'aotai-v14-hud-pref:';

function defaultFirstPersonFor(mode) { return mode !== 'roam'; }
function defaultMinimalHudFor(mode) { return mode !== 'roam'; }

function isOutdoorFirstPerson() {
  return !!(
    state.firstPerson && state.joined && !state.insideTent && !state.spectating && !fly.active &&
    state.outcome !== 'died' && !state.downed && !run?.down && !run?.evac && !run?.carryingId &&
    !localActor.tumbling && !(localActor.fallLeft > 0)
  );
}

function setFirstPerson(on, { persist = true, silent = false } = {}) {
  const next = !!on;
  const changed = state.firstPerson !== next;
  state.firstPerson = next;
  document.body.classList.toggle('first-person', next);
  $('viewModeBtn')?.setAttribute('aria-pressed', String(next));
  if ($('viewModeLabel')) $('viewModeLabel').textContent = next ? '1P' : '3P';
  if ($('firstPersonToggle')) $('firstPersonToggle').checked = next;
  if (changed && next) state.pitch = -0.05;
  if (changed && !next) { state.pitch = clamp(state.pitch, 0.12, 0.42); if (state.dist < 1.5) state.dist = 2.6; }
  if (persist) {
    try { storage()?.setItem(VIEW_PREF_KEY + state.mode, next ? '1p' : '3p'); } catch {}
  }
  if (changed && !silent && state.joined) {
    ui.toast(next ? '已切至第一人称（按 T 或滚轮拉远可切回第三人称）' : '已切至第三人称（按 T 或滚轮拉近可切第一人称）', 2200);
  }
}

function setMinimalHud(on, { persist = true } = {}) {
  state.minimalHud = !!on;
  const hud = $('hud');
  if (hud) hud.dataset.hud = state.minimalHud ? 'minimal' : 'full';
  if ($('minimalHudToggle')) $('minimalHudToggle').checked = state.minimalHud;
  if (persist) {
    try { storage()?.setItem(HUD_PREF_KEY + state.mode, state.minimalHud ? 'minimal' : 'full'); } catch {}
  }
}

function applyModeViewAndHud(mode) {
  let fp = defaultFirstPersonFor(mode);
  let minHud = defaultMinimalHudFor(mode);
  try {
    const savedView = storage()?.getItem(VIEW_PREF_KEY + mode);
    if (savedView === '1p') fp = true;
    else if (savedView === '3p') fp = false;
    const savedHud = storage()?.getItem(HUD_PREF_KEY + mode);
    if (savedHud === 'minimal') minHud = true;
    else if (savedHud === 'full') minHud = false;
  } catch {}
  setFirstPerson(fp, { persist: false, silent: true });
  setMinimalHud(minHud, { persist: false });
  handheld.reset();
  ui.resetLandmarkBanner?.();
}

function syncNavUi(on) {
  state.nav = !!on;
  if ($('nav')) $('nav').checked = state.nav;
  if ($('mapNavToggle')) $('mapNavToggle').checked = state.nav;
  if ($('mapCard')) $('mapCard').hidden = !state.nav;
  if (world.labelGroup) world.labelGroup.visible = state.nav;
  $('labelBtn')?.setAttribute('aria-pressed', String(!!world.labelGroup?.visible));
}

// ---------------- 采购视图 ----------------
const packPhysics = createPackPhysics($('bagPhysicsCanvas'));
$('shakeBagBtn')?.addEventListener('click', () => packPhysics.shake());
function syncGearModeButtons(mode) {
  document.querySelectorAll('.gear-mode-btn[data-gear-mode]').forEach((b) => {
    const on = b.dataset.gearMode === mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
const shop = initShop({
  clickPreviewOnTry: false,
  onChange: ({ cart }) => packPhysics.syncCart(cart),
  onTabChange: (tab) => {
    const ov = $('joinOverlay');
    const visible = !!(ov && !ov.hidden);
    const active = visible && (ov.dataset.prepStage === 'gear' || tab === 'bag');
    packPhysics.setActive(active);
    if (active) packPhysics.syncCart(shop.getCart());
  },
});
shop.applyDefaultPreset?.();
packPhysics.syncCart(shop.getCart());
document.querySelectorAll('.gear-mode-btn[data-gear-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const m = btn.dataset.gearMode;
    if (!m || !MODES[m]) return;
    shop.setMode(m, { applyDefault: true });
    syncGearModeButtons(m);
    refreshContinueButton();
    renderLobbyNow();
  });
});
syncGearModeButtons($('mode')?.value || 'trek');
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
}
$('simplifyVictims')?.addEventListener('change', () => {
  $('simplifyVictims').dataset.userTouched = '1';
});
syncSimplifyDefaultForMode($('mode')?.value || 'trek');

function refreshContinueButton() {
  const mode = $('mode').value;
  syncSimplifyDefaultForMode(mode);
  $('classicLink').href = '/classic/index.html?mode=' + encodeURIComponent(mode);
  renderItinerary($('tripProfile'), MODES[mode]);
  renderModeGuideCard(mode);
  $('tripLength').textContent = ROUTE_KM.toFixed(1) + ' KM';
  const res = saves.load(mode);
  const btn = $('continueBtn');
  $('reviewSave').hidden = !res.ok || !res.payload?.player?.outcome;
  if (res.ok && res.payload?.player && !res.payload.player.outcome) {
    btn.hidden = false;
    btn.textContent = `离线继续 · ${MODES[mode].name}`;
    const secs = Math.round(res.payload.player.activitySec || 0);
    $('resumeNote').querySelector('span').textContent = `离线存档 · ${STAGES[res.payload.player.progress.stage]} · 已活动 ${fmtTime(secs)}${res.recoveredFromBackup ? '（由有效备份恢复）' : ''}，关闭期间未消耗资源。`;
  } else {
    btn.hidden = true;
    $('resumeNote').querySelector('span').textContent = res.ok
      ? '上次离线行程已结束，新局将替换本模式的记录。'
      : res.incompatible ? '此版本无法读取该离线进度，原档已保留。'
      : res.error
      ? `存档提示：${res.error}。你可以开始新局覆盖（需确认），或继续离线独行。`
      : '离线独行会按模式保存 1 个继续槽与 1 份有效备份，关闭期间不消耗资源。';
  }
  $('resumeNote').dataset.mode = mode;
}
$('mode').addEventListener('change', () => { syncGearModeButtons($('mode').value); refreshContinueButton(); renderLobbyNow(); });

// ---------------- 准备页：实时查询联机房间人数与本地客户端更新 ----------------
let lobbySnapshot = null;
let lobbyFetching = false;
let localClientInfo = null;
let localClientUpdating = false;
let forcedUpdateReason = null;
let intentionalUnload = false;
let dragId = null, px = 0, py = 0, altSolo = false;

async function probeLocalClient() {
  const configured = window.AOTAI_SERVER || new URLSearchParams(location.search).get('server') || '';
  if (!configured) return;
  try {
    const res = await fetch('/__client/status', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.ok && data.localClient) {
      localClientInfo = data;
      refreshClientUpdateBar();
    }
  } catch {
    // 非本地客户端或状态接口不可用，保持静默。
  }
}

function refreshClientUpdateBar(reason = null) {
  if (reason) forcedUpdateReason = reason;
  const bar = $('clientUpdateBar');
  const textEl = $('clientUpdateText');
  const btn = $('clientUpdateBtn');
  if (!bar || !textEl || !btn) return;
  if (!localClientInfo?.localClient || !localClientInfo.canUpdate) {
    bar.hidden = true;
    return;
  }
  const serverHash = lobbySnapshot?.ok ? lobbySnapshot.clientHash : null;
  const knownHashes = new Set([localClientInfo.manifestHash, ...(localClientInfo.localHashes || [])].filter(Boolean));
  const hashChanged = !!serverHash && knownHashes.size > 0 && !knownHashes.has(serverHash);
  const compatMismatch = !!lobbySnapshot?.ok && (
    (lobbySnapshot.protocol != null && lobbySnapshot.protocol !== PROTOCOL)
    || (lobbySnapshot.map && lobbySnapshot.map !== MAP_VERSION)
    || (lobbySnapshot.rulesVersion && lobbySnapshot.rulesVersion !== RULES_VERSION)
  );
  if (!hashChanged && !compatMismatch && !forcedUpdateReason && !localClientUpdating) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  if (!localClientUpdating) {
    const verText = lobbySnapshot?.version ? ` v${lobbySnapshot.version}` : '';
    textEl.textContent = (compatMismatch || forcedUpdateReason)
      ? `服务端已升级${verText}，请先更新本地客户端再联机`
      : `服务端已有更新${verText}，点击增量同步最新文件`;
    btn.disabled = false;
    btn.textContent = '立即更新并刷新';
  }
}

$('clientUpdateBtn')?.addEventListener('click', async () => {
  if (localClientUpdating || !localClientInfo?.canUpdate) return;
  const textEl = $('clientUpdateText');
  const btn = $('clientUpdateBtn');
  localClientUpdating = true;
  if (btn) { btn.disabled = true; btn.textContent = '正在同步…'; }
  if (textEl) textEl.textContent = '正在从服务端增量同步客户端文件…';
  try {
    const res = await fetch('/__client/update', {
      method: 'POST',
      headers: { 'X-Aotai-Client': '1' },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const count = data.updatedFiles ?? 0;
    if (textEl) {
      textEl.textContent = count > 0
        ? `已增量同步 ${count} 个文件，正在刷新页面…`
        : '本地文件已是最新，正在刷新页面…';
    }
    intentionalUnload = true;
    setTimeout(() => location.reload(), 350);
  } catch (err) {
    localClientUpdating = false;
    if (textEl) textEl.textContent = `更新失败：${err?.message || '请稍后重试或重启客户端'}`;
    if (btn) { btn.disabled = false; btn.textContent = '重试更新'; }
  }
});
function lobbyEndpoint() {
  try {
    const configured = window.AOTAI_SERVER || new URLSearchParams(location.search).get('server') || '';
    const u = new URL(configured || location.href, location.href);
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    u.pathname = '/api/rooms';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}
function switchLobbyMode(mode) {
  if (!MODES[mode] || $('mode').value === mode) return;
  $('mode').value = mode;
  shop.setMode(mode, { applyDefault: true });
  refreshContinueButton();
  renderLobbyNow();
}
function renderLobbyNow() {
  ui.renderLobbyRooms(lobbySnapshot, $('mode')?.value || state.mode || 'trek', { onSelectMode: switchLobbyMode });
  refreshClientUpdateBar();
}
async function pollLobbyRooms() {
  if (lobbyFetching || document.hidden || !$('joinOverlay') || $('joinOverlay').hidden) return;
  const url = lobbyEndpoint();
  if (!url) {
    lobbySnapshot = { ok: false, offline: true };
    renderLobbyNow();
    return;
  }
  lobbyFetching = true;
  try {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
    const res = await fetch(url, { cache: 'no-store', signal: ctrl?.signal });
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error('status ' + res.status);
    const data = await res.json();
    lobbySnapshot = data && data.ok ? data : { ok: false, offline: true };
  } catch {
    lobbySnapshot = { ok: false, offline: true };
  } finally {
    lobbyFetching = false;
    renderLobbyNow();
  }
}
function refreshRoomRoster() {
  if (state.offline) return;
  ui.updateRoomRoster({
    self: run ? { id: state.id, name: state.name, color: state.color, team: run.team, x: state.pos.x, z: state.pos.z } : null,
    mode: state.mode,
    remotes,
    offline: state.offline,
  });
}
ui.bindRosterActions({
  onLocate: (id) => {
    const t = remotes.get(id)?.t;
    if (!t || !t.runId) return;
    tracking = { id: t.id, runId: t.runId, team: run?.team };
    toggleMap(true);
    mapView.selectPlayer(t.id);
  },
  onCoop: (id) => {
    openJournal('coop');
    const sel = $('person');
    if (sel && [...sel.options].some((o) => o.value === String(id))) {
      sel.value = String(id);
      refreshJournalNow();
    }
  },
});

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
  if (state.spectating || (!run && kind !== 'submitPurchase')) return null;
  if (!force && (state.disconnected || state.resetting)) return null;
  const reqId = Math.max(++reqSeq, (run?.maxRequest || 0) + 1);
  reqSeq = reqId;
  const packet = { t: 'action', action: kind, requestId: reqId, runId: run?.runId ?? null, ...extra };
  pending.set(reqId, { packet, at: performance.now(), retries: 0 });
  if (['fillWater','legacyInteract','shareFood','acceptFood','askTrail','help','finish','previewCamp','buildTent','enterTent'].includes(kind)) sendPosNow();
  transmit(packet);
  return packet;
}

function syncDerivedToLocal() {
  if (!run) return;
  const n = run.needs || {};
  if (localActor.mode !== state.mode || !$('btnJump').dataset.mode) {
    const roam = state.mode === 'roam';
    $('btnJump').dataset.mode = state.mode;
    for (const [id, text] of [['btnJump',roam ? '跳' : '跨越'],['btnSprint',roam ? '疾跑' : '加速']]) {
      $(id).textContent = text;
      $(id).setAttribute('aria-label', text);
    }
  }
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
  localActor.injuries = run.injuries || [];
  localActor.injury = (run.injuries || []).some((i) => (i.type === 'sprain' || i.type === 'fracture') && !i.treated) ? 1 : 0;
  localActor.lock = !!run.lock || n.stamina <= 0;
  localActor.exhausted = !!localActor.lock || (n.stamina ?? 100) <= 0.01 || (n.energy ?? 100) <= 0.01;
  localActor.assisted = !!run.assisted;
  localActor.carryingId = run.carryingId || null;
  localActor.restrictions = run.restrictions || restrictions(run);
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
// Menu and focus changes release inputs. Only entering a new physical state
// (spawn, tent, rescue or reposition) should reset a slide, fall or jump.
function releaseInputs() {
  keys.clear();
  state.joy.x = state.joy.y = 0;
  state.jumpPressed = state.touchSprint = false;
  dragId = null;
  altSolo = false;
  exitPointerLock();
  touchJoyReset();
}
function resetMotionLocal() {
  releaseInputs();
  Object.assign(localActor, footing(), { recover:2, sprinting:false, speed:0, vy:0, grounded:true });
}
function touchJoyReset() { const knob = $('joyKnob'); if (knob) knob.style.translate = '0px 0px'; }

function freshStateFromSnapshot(s) {
  if (!s) return;
  pending.clear();
  run = null;
  resetMotionLocal();
  setPanorama(false);
  state.visited = new Set();
  state.lastWp = WAYPOINTS[0];
  state.downed = false; state.finished = false; state.outcome = null; state.finishSec = null;
  leaveWatch();
  $('finishOverlay').hidden = true; $('collapseOverlay').hidden = true;
  ui.closeModals();
  for (const p of remotes.values()) { p.t.down = null; }
  scenery.reset();
  markers = []; world.syncPlayerCairns([]); scenery.signs([]);
  if (s && s.runId) state.runId = s.runId;
  loadPersonalMemorials();
  state.yaw = state.ry = s.ry ?? START_YAW;
  $('stationPrompt').hidden = true;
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
  const previousGates = run?.progress?.passed?.length ?? 0;
  const previousVisited = run?.progress?.visited?.length ?? 0;
  run = s;
  if (s.stage !== 'active') updateSelfTalk(null);
  if (s.stage === 'active' && (!music || music.mode !== 'field')) enterFieldMusic();
  if (s.journal?.clues?.length) collectIncidents(s.journal.clues);
  // Drops, tents and memorials change on authoritative packets only.
  if (s.allTents) syncTentLayer(s.allTents);
  if (s.allDrops) syncDropLayer(s.allDrops);
  if (s.memorials) renderMemorials(s.memorials, s);
  syncDerivedToLocal();
  updateCoopQuickBar(s);
  if (s.progress?.visited) {
    for (const i of s.progress.visited) {
      const w = WAYPOINTS[i]; if (!w) continue;
      if (!state.visited.has(w.name)) {
        state.visited.add(w.name);
        state.lastWp = w;
        if (!initial && state.joined) {
          const tip = routeNotice(w, s);
          ui.toast(tip || ('到达 ' + w.name + ' · ' + w.alt + ' m'), tip ? 7200 : 3200);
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
    exitPointerLock();
    $('tentTarget').value = 'self';
    $('tentStove').replaceChildren();
    tentInterior.preload(initial ? 450 : 0);
    preloadHikerModel(initial ? 500 : 0);
    preloadFpViewmodel(initial ? 350 : 0);
    tentInterior.resetView(!initial);
    closeTentPropMenu();
  }
  if (state.tentId && !s.tentId) {
    if ($('campDialog').open) $('campDialog').close();
    closeTentPropMenu();
  }
  if (initial || enteringTent || drift > 6 || s.stage !== 'active' || s.down) {
    state.pos.set(pos, y, z);
    localActor.vy = 0; localActor.grounded = true; localActor.crossing = false;
    // Refresh location-dependent alerts before drawing the new surroundings.
    if (initial || drift > 6) lastHud = 0;
  }
  const isSelfSnapshot = s.derived !== undefined || s.needs !== undefined || s.receipt !== undefined;
  const inTentByState = !!(s.tentId && (s.activity === 'inside' || s.activity === 'sleeping' || s.activity === 'busy' || s.mv === 3));
  state.insideTent = inTentByState;
  state.camping = inTentByState;
  state.tentId = s.tentId || null;
  ui.setCamp(inTentByState);
  if (self) self.body.visible = !inTentByState;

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
  }
  saveDirty = true;
  if (run && isSelfSnapshot) run._syncAt = performance.now();
  if (!initial && state.offline && run.stage === 'active' &&
      ((s.progress?.passed?.length ?? 0) > previousGates || (s.progress?.visited?.length ?? 0) > previousVisited))
    maybeSaveNow('路线检查点');
}
function routeNotice(w, s) {
  if (w.id === 'lake') {
    const climb = ((byId.summit.s - w.s) * ALT_SCALE / 1000).toFixed(1);
    return `大爷海已盖章 · ${formatStamp(s.progress.milestones.lake)}。可休整补水，前方约 ${climb} 公里冲顶拔仙台。`;
  }
  if (w.id === 'summit') {
    const remaining = ((ROUTE_LENGTH - w.s) * ALT_SCALE / 1000).toFixed(1);
    return '登顶拔仙台已盖章 · ' + formatStamp(s.progress.milestones.summit) + '。高山段完成，还需沿北坡下山 ' + remaining + ' 公里。干粮 ' + s.derived.food +
      ' 份，水 ' + (s.derived.waterServings / 2) + ' L，气 ' + s.derived.fuelUnits + ' 格。';
  }
  if (w.id === 'plane') {
    const pace = branchPaceFactor('wind', state.mode);
    const penalty = pace < 1 ? `，碎石上步速降至 ${Math.round(pace * 100)}%` : '';
    return `飞机梁 · 红旗上脊，蓝旗走白石支路避风${penalty}。两路都通向 2800 营地。`;
  }
  if (w.id === 'highGate') return '大文公庙 · 离开拔仙台沿文公庙梁北下，前方即归途垭口。';
  if (w.id === 'divide') {
    const fork = branches.find(b => b.id === 'slope');
    const extra = ((fork.length - (fork.end - fork.start)) * ALT_SCALE / 1000).toFixed(1);
    return `归途垭口 · 红旗短坡有落石，切稳步防滑。蓝旗缓坡多走约 ${extra} 公里，均汇至放羊寺。`;
  }
  if (w.id === 'shelter') return '放羊寺 · 缓台可扎营休整。下行经明星寺（明心寺）与平安寺。';
  if (w.id === 'mingxing') return '明星寺（明心寺） · 依崖石窟小庙，继续下行至平安寺观云山梁。';
  if (w.id === 'forest') return '平安寺 · 过观云山梁即入林谷，风小了。经林间驿地与木桥去值守站报平安。';
  if (w.id === 'exit') return '值守站到了。可先接应同伴，报平安后个人行程结束。';
}

function setCampingVisual(hiker, _hidePersonalTent, inside) {
  if (!hiker) return;
  // 帐篷统一由 tentLayer 绘制在地面锚点；人物在帐内隐藏（睡眠/帐内动作）或站在门口可见。
  if (hiker.tent) hiker.tent.visible = false;
}

function enterDownVisual(s) {
  state.downed = true; state.downCause = s.down?.cause || 'hypothermia';
  state.building = 0; setPanorama(false); resetMotionLocal();
  mapView?.close();
  ui.closeModals(); $('campDialog')?.close?.(); $('journal')?.close?.();
  setSelfFirstPersonBody(false);
  self.root.position.copy(state.pos);
  self.root.rotation.y = s.ry ?? state.ry;
  setDowned(self, true, state.downCause === 'fall' ? 'fall' : 'cold');
  moment(`倒地：${state.downCause}`);
  maybeSaveNow('倒地');
}
function leaveDownVisual() {
  state.downed = false; state.downCause = null;
  $('collapseOverlay').hidden = true;
  setDowned(self, false);
  clearMotionOnly();
  if (!run?.outcome) ui.toast('你已恢复行动能力，伤势和剩余限制仍然保留');
}
function clearMotionOnly() { resetMotionLocal(); localActor.danger = 0; }

function weatherReading(w) {
  const from = Math.atan2(-w.wind.x, w.wind.z);
  const direction = ['北','东北','东','东南','南','西南','西','西北'][(Math.round(from*4/Math.PI)+8)%8];
  const sight = w.visibility >= 1000 ? (w.visibility/1000).toFixed(1)+' km' : w.visibility+' m';
  return w.temperature.toFixed(1)+'℃ · '+direction+'风 '+w.wind.speed.toFixed(1)+' m/s · 能见度 '+sight;
}
function applyWeatherState(w) {
  if (!w) return;
  const phase = w.phase || 'sunny';
  const intensity = Number.isFinite(w.intensity)
    ? Math.max(0, Math.min(1, w.intensity))
    : phase === 'storm' ? 1 : phase === 'warning' ? 0.35 : 0;
  world.weather.target = intensity;
  world.weather.sample = w.wind ? w : null;
  world.weather.front = w.wind ? climate : null;
  world.weather.reducedMotion = reduceMotion.matches;
  // Thicken the cloud layer before the warning. Keep the simulation's
  // warning and whiteout timers authoritative for both offline and online.
  world.weather.frontCloud = frontCover(phase, w.remainSec);
  state.weatherKind = w.precip?.kind || null;
  state.weatherLiquid = w.precip?.liquid || 0;
  state.weatherLabel = w.precip?.label || '';
  world.weather.precipKind = state.weatherKind;
  world.weather.liquid = state.weatherLiquid;
  state.cloudBank = Number.isFinite(w.cloudBank) ? w.cloudBank : phase === 'warning' ? .45 : 0;
  state.wind = climate?.direction ?? 1;
  world.weather.windDirection = state.wind;
  state.weatherPhase = phase; state.weatherRemainSec = w.remainSec ?? 0; state.weatherRecvAt = performance.now();
  const manual = $('weatherBtn'), show = state.offline || allowManualWeather;
  const storm = phase === 'storm';
  const badge = $('stormBadge');
  if (badge && storm) badge.textContent = (w.precip?.kind === 'hail' ? '' : w.precip?.kind === 'rain' ? '🌧 ' : w.precip?.kind === 'sleet' ? '🌨 ' : '❄ ') + (w.precip?.label || '白毛风');
  if ($('stormBadge')?.hidden === storm) $('stormBadge').hidden = !storm;
  if (manual && manual.getAttribute('aria-pressed') !== String(storm)) manual.setAttribute('aria-pressed', String(storm));
  if (manual && manual.hidden === !!show) manual.hidden = !show;
}
// Compatibility alias used by the browser harness and older local Windows helpers.
function applyWeatherMsg(w) { applyWeatherState(w); }
let allowManualWeather = false;

// ---------------- 网络与离线事件处理 ----------------
net.on('init', (msg) => {
  finishArrival();
  arrival?.reset();
  $('onlineText').hidden = false;
  $('saveExitBtn').textContent = '离开房间并放弃恢复';
  $('resumeOnlineBtn')?.remove();
  state.offline = false; state.mode = msg.mode; state.nav = MODES[state.mode].navDefault;
  state.id = msg.id; state.name = msg.name; state.color = msg.color;
  allowManualWeather = !!msg.allowManualWeather;
  reqSeq = Math.max(reqSeq, msg.state.maxRequest || 0, msg.state.nextRequestId ? msg.state.nextRequestId - 1 : 0) + 1;
  resumeInfo = { token: msg.resumeToken, playerId: msg.id, mode: msg.mode };
  try { sessionStorage.setItem('aotai-v14-resume', JSON.stringify(resumeInfo)); } catch {}
  climate = msg.weather?.front || msg.state.front;
  syncNavUi(state.nav);
  applyModeViewAndHud(state.mode);
  trekGuide.resetRun(state.mode, { resumed: !!msg.resumed });
  if ($('trekGuideToggle')) $('trekGuideToggle').checked = !trekGuide.dismissed;
  if ($('trekGuideBar')) $('trekGuideBar').hidden = true;

  for (const id of [...remotes.keys()]) removeRemote(id);
  if (self && (self.name !== msg.name || self.color !== msg.color)) { disposeHiker(self); self = null; }
  if (!self) {
    self = createHiker(msg.color, msg.name, 'balanced');
    self.surface = world.collision.surface;
    self.shell = self.enableOwnShell?.();
    scene.add(self.root);
  }
  ensureTentSprites();

  freshStateFromSnapshot(msg.state);
  for (const p of msg.players || []) if (p.id !== msg.id) addRemote(p);
  for (const h of msg.hikers || []) addRemote(h);
  legacyStory = msg.story || null;
  recovered.clear();
  for (const plan of msg.travellers || []) recovered.add(plan);
  if (legacyStory?.recovery) recovered.add(legacyStory.recovery);
  if (msg.cairns) { markers = msg.cairns; world.syncPlayerCairns(msg.cairns); scenery.signs(msg.cairns); }
  if (msg.memorials) renderMemorials(msg.memorials);
  if (Array.isArray(msg.leaderboard)) ui.setLeaderboard(msg.leaderboard);
  if (msg.weather) applyWeatherState(msg.state.weather || msg.weather);

  $('joinOverlay').hidden = true; $('hud').hidden = !!pendingOnlineCart && !msg.resumed;
  state.joined = true; state.disconnected = false;
  ui.setSessionMode('online');
  ui.setNetStatus('已连接 · 局域网'); ui.setOnline(onlineCount());
  refreshRoomRoster();
  // 音频在首次用户手势时创建（autoplay 策略）
  if (msg.resumed && msg.state.stage === 'shopping') {
    state.joined = false;
    $('joinOverlay').hidden = false;
    $('hud').hidden = true;
    ui.setJoinStatus('已恢复联机席位，请确认清单并联机出发。');
  } else if (msg.resumed) {
    ui.toast('已恢复联机原局，位置、背包、队友与进度已同步');
    if (run?.outcome) showFinishOnce();
  }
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

function showDepartureReceipt() {
  ui.toast(`已出发 · 花费 ¥${run.receipt?.totalYuan ?? 0}，余 ¥${run.receipt?.balanceYuan ?? 0} · 携行 ${(run.massG / 1000).toFixed(2)} kg`);
}

function finishArrival() {
  if (!arriving) return;
  arriving = false;
  arrival.releaseCamera();
  world.setPanorama(false);
  releaseInputs();
  $('hud').hidden = false;
  lastHud = 0;
  if (run?.stage === 'active' && !state.disconnected) showDepartureReceipt();
}
$('skipArrival').addEventListener('click', finishArrival);
reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) finishArrival(); });

net.on('result', (m) => {
  if (!m) return;
  const p = pending.get(m.requestId);
  if (p) pending.delete(m.requestId);
  if (m.state?.maxRequest && m.state.maxRequest > reqSeq) reqSeq = m.state.maxRequest;
  if (!m.ok) {
    if (p?.packet.action === 'submitPurchase') $('hud').hidden = false;
    if (m.state && (m.state.runId === (run?.runId ?? null))) accept(m.state);
    if (p) ui.toast(m.reason || '操作未完成');
    else if (m.reason) ui.toast(m.reason);
    if (m.conflict && m.maxRequest != null) { reqSeq = m.maxRequest + 1; }
    return;
  }
  const pAction = p?.packet?.action;
  const st = m.state;
  if (!st) return;
  // A replayed receipt from a previous run cannot replace the current run.
  const enteredNewRun = pAction === 'submitPurchase' && !!st.runId && !run?.runId && st.stage === 'active';
  if (!enteredNewRun && st.runId !== (run?.runId ?? null) && pAction !== 'resetRun') return;
  if (enteredNewRun) {
    state.visited = new Set(); state.outcome = null; state.finished = false; state.downed = false;
    state.ry = m.state.ry ?? START_YAW; state.yaw = state.ry; state.lastWp = WAYPOINTS[0];
    accept(m.state, { initial: true });
    state.pos.set(m.state.x, m.state.y, m.state.z);
    $('offlineDepartBar')?.remove();
    $('joinOverlay').hidden = true; $('hud').hidden = false;
  packPhysics.setActive(false); state.joined = true;
    syncNavUi(state.nav);
    trekGuide.resetRun(state.mode, { resumed: false });
    if ($('trekGuideToggle')) $('trekGuideToggle').checked = !trekGuide.dismissed;
    if ($('trekGuideBar')) $('trekGuideBar').hidden = true;
    if (reduceMotion.matches) showDepartureReceipt();
    else {
      releaseInputs();
      arrival ??= createVanArrival(scene, camera);
      audioSys?.setMuted(state.muted || document.hidden);
      arrival.start(state.pos, audioSys);
      arriving = true;
      world.setPanorama(true);
      $('hud').hidden = true;
      $('skipArrival').focus({ preventScroll: true });
    }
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

let incidentTimer;
function handleActionSuccess(k, m) {
  // 只消费当前局仍在等待的那一次回执。重发回执不重复起跳。
  if (k === 'jump' && run === m.state && m.jumpSpeed > 0 && localActor.grounded &&
      !localActor.sliding && !localActor.fallLeft && !state.insideTent && !state.downed) {
    localActor.takeoff = state.pos.y;
    localActor.grounded = false;
    localActor.crossing = true;
    localActor.vy = m.jumpSpeed;
    localActor.sprinting = false;
  }
  if (k === 'recoverPosition' && run === m.state) {
    resetMotionLocal();
    state.pos.set(run.x,run.y,run.z);
    ui.toast('已回到最近一次站稳的路面');
  }
  if (k === 'enterTent' && run?.tentId) {
    clearHikerItemAction(self);
    audioSys?.playCue?.('zipper');
    tentInterior.playAction('enter');
    ui.toast(tentInterior.ready ? '已进帐 · 拖动环视，低头见自身装备，点击物品直接操作（按 C 打开列表）' : '已进帐 · 按 C 管理帐篷');
  }
  if (k === 'leaveTent' || k === 'packTent') audioSys?.playCue?.('zipper');
  if (k === 'sleep') { audioSys?.playCue?.('sleep'); if (state.insideTent) tentInterior.playAction('sleep'); }
  if (state.insideTent && STOVE_TASKS.includes(k)) tentInterior.playAction('ignite');
  if (k === 'eat') { triggerHikerItemAction(self, 'eat'); fpRig.triggerAction('eat'); if (state.insideTent) tentInterior.playAction('eat'); trekGuide.markSurvivalAction(); ui.toast('干吃压缩食品：饱腹 +35'); }
  if (k === 'drink') { triggerHikerItemAction(self, 'drink'); fpRig.triggerAction('drink'); if (state.insideTent) tentInterior.playAction('drink'); trekGuide.markSurvivalAction(); ui.toast('饮用半份水：水分 +30，负重 −500g'); }
  if (k === 'toggleLamp') { triggerHikerItemAction(self, 'lamp'); fpRig.triggerAction('lamp'); if (state.insideTent) tentInterior.playAction('lamp'); }
  if (k === 'fillWater') { triggerHikerItemAction(self, 'fillWater'); fpRig.triggerAction('fillWater'); }
  if (k === 'acceptFood') { fpRig.triggerAction('receive'); ui.toast('收下了 1 份压缩食品'); }
  if (k === 'help' || k === 'askTrail' || k === 'replyHelp') {
    if (self) self.waveLeft = Math.max(self.waveLeft || 0, k === 'replyHelp' ? 1.0 : 1.1);
    fpRig.triggerAction('wave');
  }
  if (k === 'legacyInteract' || k === 'shareFood') { triggerHikerItemAction(self, 'gift'); fpRig.triggerAction('gift', { prop: 'food' }); }
  if (k === 'transfer') {
    const isFoodGift = /食品|干粮/.test(String(m.delta?.item || ''));
    triggerHikerItemAction(self, 'gift');
    fpRig.triggerAction('gift', { prop: isFoodGift ? 'food' : 'pouch' });
    if (state.insideTent) tentInterior.playAction('wave');
  }
  if (k === 'rescue' || k === 'treat') { triggerHikerItemAction(self, 'treat'); fpRig.triggerAction('treat'); if (state.insideTent) tentInterior.playAction('treat'); }
  if (k === 'repair') { triggerHikerItemAction(self, 'repair'); fpRig.triggerAction('repair'); if (state.insideTent) tentInterior.playAction('repair'); }
  if (k === 'callEvac') { triggerHikerItemAction(self, 'evac'); fpRig.triggerAction('evac'); if (state.insideTent) tentInterior.playAction('sat'); }
  if (k === 'ropePull') { fpRig.triggerAction('ropePull'); }
  if (k === 'submitPurchase' && m.state) { /* handled above */ }
  if (m.water) {
    if (m.water.addedHalf) ui.toast(`已补足 ${m.water.addedHalf} 次饮水`);
  }
  if (k === 'previewCamp' && m.preview && $('campDialog').open && !run.tentId &&
      m.requestId === previewRequest) renderCampPreview(m.preview);
  if (m.node && k === 'investigate') {
    const record = STORY_NODE_BY_ID[m.node.id];
    if (record?.source) {
      const panel = $('incidentNote');
      panel.querySelector('strong').textContent = record.section + ' · ' + record.title;
      panel.querySelector('p').textContent = record.text;
      panel.querySelector('small').textContent = record.source + ' · 手记已收录 ' + archive.size + '/' + INCIDENTS.length;
      panel.hidden = false;
      clearTimeout(incidentTimer);
      incidentTimer = setTimeout(() => { panel.hidden = true; }, 16000);
    } else {
      ui.toast(`已记入线索手记：${m.node.title || m.node.label || "环境痕迹"}`, 4800);
      ui.chat({ system: true, text: `【线索 · ${STORIES[m.node.story]?.title || '环境痕迹'}】${m.node.text || m.node.label}` });
    }
    moment(`调查发现「${m.node.title || m.node.label || "环境痕迹"}」`);
    audioSys?.playCue?.('clue');
  }
  if (state.offline && run?.stage === 'active' && [
    'drink', 'eat', 'fillWater', 'drop', 'pickup', 'investigate', 'reportClue',
    'leaveMemorial', 'story', 'legacyInteract', 'shareFood', 'acceptFood', 'askTrail', 'help', 'enterTent', 'leaveTent', 'packTent', 'buildTent',
    ...STOVE_TASKS, 'repair', 'treat', 'sleep', 'toggleLamp', 'slipFall', 'struggle', 'recoverPosition', 'setMark', 'cancelMark', 'callEvac', 'return',
  ].includes(k)) {
    maybeSaveNow('操作完成');
  }
  if ($('journal').open) refreshJournalNow();
  if (k === 'finish' || m.state?.outcome) showFinishOnce();
}

function handleResetToShop(snapState) {
  $('incidentNote').hidden = true;
  run = snapState || null;
  diary = { events: [], sky: new Set(), trail: [], end: null };
  state.joined = false;
  freshResetUi();
}

function freshResetUi() {
  if (state.outcome === 'died') { state.dist = 3.4; state.pitch = .21; }
  finishArrival();
  arrival?.reset();
  updateSelfTalk(null);
  audioSys?.setMuted(true);
  music?.setMode('menu');
  setFlyMode(false);
  clearHikerItemAction(self);
  if ($('trekGuideBar')) $('trekGuideBar').hidden = true;
  setPanorama(false);
  setMoreTools(false);
  tracking = null;
  legacyStory = null;
  recovered.clear();
  pending.clear(); resetMotionLocal();
  state.finished = false; state.outcome = null; state.downed = false; state.camping = false; state.insideTent = false; state.tentId = null;
  state.visited = new Set(); state.lastWp = WAYPOINTS[0];
  leaveWatch();
  $('returnToReport').hidden = $('stationPrompt').hidden = true;
  $('finishOverlay').hidden = true; $('collapseOverlay').hidden = true;
  $('campDialog').open && $('campDialog').close();
  $('journal').open && $('journal').close();
  mapView?.close?.();
  $('hud').hidden = true; $('joinOverlay').hidden = false;
  if ($('joinOverlay')) $('joinOverlay').dataset.prepStage = 'title';
  ui.setSessionMode('idle');
  refreshContinueButton();
  probeLocalClient();
pollLobbyRooms();
  if (music?.enabled && !state.muted) music.resume();
}

net.on('presence', (m) => {
  if (!m?.players) return;
  if (Number.isFinite(m.simSec)) spectatorTime = {simSec:m.simSec, at:performance.now()};
  const ids = new Set();
  for (const p of m.players) {
    if (p.id === state.id) continue;
    ids.add(p.id);
    if (!remotes.has(p.id)) addRemote(p);
    else {
      const r=remotes.get(p.id);
      if (r.t.runId!==p.runId || (r.t.tentId!==p.tentId) || Math.hypot(p.x-r.t.x,p.z-r.t.z)>12) {
        r.motion.push(p,performance.now(),true);
        r.motionSnap = true;
      }
      updateRemoteBrief(p);
    }
  }
  for (const id of [...remotes.keys()]) if (!ids.has(id) && !remotes.get(id)?.isBot) removeRemote(id);
  ui.setOnline(onlineCount());
  refreshRoomRoster();
  if (spectatingId && (!ids.has(spectatingId) || ['ended','shopping'].includes(remotes.get(spectatingId)?.t.stage))) {
    returnToReport();
    ui.toast('观战已结束，已返回结算');
  } else if (state.finished && !$('finishOverlay').hidden) {
    $('spectateBtn').hidden = !spectateTarget();
  }
});

net.on('pos', receiveMovement);
net.on('hiker', receiveMovement);
net.on('hikerLeft', m => { if (remotes.get(m.id)?.isBot) removeRemote(m.id); });
function receiveMovement(m) {
  if (m.id === state.id) return;
  let r = remotes.get(m.id);
  if (!r) { addRemote(m); r = remotes.get(m.id); if (!r) return; }
  r.isBot = !!m.bot || String(m.id).startsWith('bot');
  const previousRun=r.t.runId;
  updateRemoteBrief(m);
  const snap = m.tp || (m.runId && m.runId !== previousRun) || m.mv === 4 || m.mv === 3 || Math.hypot(m.x - (r.lastSentX ?? m.x), m.z - (r.lastSentZ ?? m.z)) > 12;
  r.motion.push({ ...m, sampleMs: m.sampleMs || performance.now() }, performance.now(), snap);
  if (snap) r.motionSnap = true;
  r.lastSentX = m.x; r.lastSentZ = m.z;
}
function onlineCount() {
  let count = 1;
  for (const r of remotes.values()) {
    if (!r.isBot && r.t.connected !== false && r.t.stage !== 'expired') count++;
  }
  return count;
}
function updateRemoteBrief(m) {
  const r = remotes.get(m.id); if (!r) return;
  const prev = r.t;
  r.t = { ...prev, ...m };
  // Presence includes a short team trail. Fast position messages omit it.
  if (m.teamInfo && !m.teamInfo.track && prev.team === m.team && prev.runId === m.runId) {
    r.t.teamInfo = { ...m.teamInfo, track: prev.teamInfo?.track };
  }
  if (!m.teamInfo && !r.isBot) delete r.t.teamInfo;
  if (!m.injuries) delete r.t.injuries;
  if (!m.buildTask) delete r.t.buildTask;
  if (!m.assistingId) delete r.t.assistingId;
}

net.on('join', (m) => { if (m.player && m.player.id !== state.id) { addRemote(m.player); ui.setOnline(onlineCount()); refreshRoomRoster(); ui.toast(`${m.player.name} 进入了同房`); } });
net.on('leave', (m) => { removeRemote(m.id); ui.setOnline(onlineCount()); refreshRoomRoster(); ui.toast(`${m.name || '同行者'} 离开了`); });
net.on('chat', (m) => { if (m.id === state.id) return; ui.chat({ name: m.name, color: m.color, text: m.text }); const h = remotes.get(m.id)?.hiker; if (h) showBubble(h, m.text); });
net.on('leaderboard', (m) => ui.setLeaderboard(m.list));
net.on('cairn_sync', (m) => { markers = m.cairns || []; world.syncPlayerCairns(markers); scenery.signs(markers); });
net.on('weather', (m) => {
  if (m.front) climate = m.front;
  applyWeatherState(climate && run ? sampleV13(climate, m.simSec ?? run.simSec, state.pos) : m);
});
net.on('legacyStory', (m) => {
  legacyStory = m.story;
  if (legacyStory?.recovery) recovered.add(legacyStory.recovery);
});
net.on('memorials', (m) => renderMemorials(m.list || []));
net.on('toast', (m) => ui.toast(m.msg));
net.on('notice', (m) => {
  if (!m.text) return;
  if (!m.warning && !(m.kind === 'snowpit' && m.hit)) ui.toast(m.text, m.kind === 'tent' ? 6000 : 3800);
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
  const msg = m.msg || '服务器拒绝了请求';
  ui.setJoinStatus(msg);
  ui.toast(msg, 6000);
});
net.on('fatal', (m) => {
  if (m.code === 'resume_expired' || m.code === 'superseded') {
    try { sessionStorage.removeItem('aotai-v14-resume'); } catch {}
    resumeInfo.token = null;
    $('resumeOnlineBtn')?.remove();
  }
  if (m.code === 'upgrade_required' || m.code === 'map_mismatch') {
    refreshClientUpdateBar(m.code);
  }
  exitToHome(m.msg || '连接已终止，请重新选择房间。');
});
net.on('down', ({reason,retry,attempt}) => {
  if (state.offline || net.manualClose) return;
  state.disconnected = true; resetMotionLocal();
  updateSelfTalk(null);
  finishArrival();
  ui.setPing(null); pingMs=null;
  const message = reason==='handshake' ? '未收到房间响应，连接超时' :
    reason==='idle' ? '房间响应超时' : '连接已断开';
  if (retry) {
    const text = message + ' · 正在重连原局（第 ' + attempt + ' 次）';
    ui.setSessionMode('reconnecting');
    ui.setNetStatus(text,'warn');
    if (!state.joined) ui.setJoinStatus(text);
  } else {
    pendingOnlineCart=null;
    ui.setSessionMode('disconnected');
    ui.setNetStatus(message,'bad');
    ui.setJoinStatus(message+'。请检查服务端和网址，重试联机或选择「离线独行」。');
  }
});
// 断线自动重连已由 Net 触发 resume token；成功后 net.on('init') 恢复 state.disconnected=false。

function playRemoteItemAction(playerId, actionId) {
  if (!actionId) return;
  if (playerId === state.id) { triggerHikerItemAction(self, actionId); return; }
  const r = remotes.get(playerId);
  if (!r?.hiker) return;
  const pos = r.hiker.root?.position;
  if (pos && Math.hypot(pos.x - state.pos.x, pos.z - state.pos.z) > 60) return;
  triggerHikerItemAction(r.hiker, actionId);
}

net.on('event', (m) => {
  if (m.kind === 'down') {
    if (m.id !== state.id) {
      const r = remotes.get(m.id); if (r) { r.t.down = m.down; r.t.stage = 'down'; r.t.mv = 4; clearHikerItemAction(r.hiker); }
      ui.toast(`🆘 ${m.name} 倒地求救！位置已在地图与罗盘标出（剩 ${Math.ceil(m.down?.remainingSec || 0)} 秒）`, 7000);
      ui.chat({ system: true, text: `🆘 ${m.name} 在 ${m.down?.wp || '附近'} 倒地求救` });
      audioSys?.playCue?.('hazard');
    }
  } else if (m.kind === 'rescued') {
    const r = remotes.get(m.targetId); if (r) { r.t.down = null; r.t.stage = 'active'; r.t.mv = 0; }
    if (m.byId != null && m.byId !== state.id) playRemoteItemAction(m.byId, 'treat');
    ui.toast(`${m.byName} 救起了 ${m.targetName}`);
    if (m.byId === state.id || m.targetId === state.id) moment(m.byId === state.id ? `救起 ${m.targetName}` : `被 ${m.byName} 救起`);
  } else if (m.kind === 'useItem') {
    if (m.id !== state.id) playRemoteItemAction(m.id, m.action);
  } else if (m.kind === 'cairn') {
    playRemoteItemAction(m.id, 'cairn');
  } else if (m.kind === 'treat') {
    if (m.id !== state.id) playRemoteItemAction(m.id, 'treat');
  } else if (m.kind === 'repair') {
    if (m.id !== state.id) playRemoteItemAction(m.id, 'repair');
  } else if (m.kind === 'finish') {
    ui.toast(`${m.name} 平安出山`);
  } else if (m.kind === 'outcome') {
    if (m.id !== state.id) ui.toast(`${m.name}：${m.reason || m.outcome}`, 5000);
  } else if (m.kind === 'help') {
    const r = remotes.get(m.id);
    if (r?.hiker) { r.hiker.waveLeft = 1.2; showBubble(r.hiker, m.text || '等我一下'); }
    if (m.id !== state.id) { ui.toast(`${m.name}：「${m.text || '等我一下'}」`, 5000); audioSys?.playCue?.('hazard'); }
  } else if (m.kind === 'helpReply') {
    const r = remotes.get(m.id);
    if (r?.hiker) { r.hiker.waveLeft = 1.0; showBubble(r.hiker, m.text || '收到'); }
    if (m.targetId === state.id || m.id === state.id) ui.toast(`${m.name}：${m.text}`, 5000);
  } else if (m.kind === 'assistBuild') {
    if (m.targetId === state.id || m.id === state.id) ui.toast(`${m.name} 正在帮 ${m.targetName} 搭帐（剩约 ${Math.ceil(m.remainingSec || 3)} 秒）`, 3600);
  } else if (m.kind === 'assistEnd') {
    if (m.targetId === state.id) ui.toast(`${m.name || '同伴'} 中断协助，按单人速率继续搭帐（剩约 ${Math.ceil(m.remainingSec || 0)} 秒）`, 3600);
  } else if (m.kind === 'rendezvous') {
    if (m.callerId === state.id || m.replierId === state.id) {
      const other = m.callerId === state.id ? m.replierName : m.callerName;
      moment(`与 ${other} 完成接应会合`);
    }
  } else if (m.kind === 'evacStart') {
    if (m.id !== state.id) playRemoteItemAction(m.id, 'evac');
    ui.toast(`${m.name} 为 ${m.targetName} 请求卫星撤离（30 秒）`);
  } else if (m.kind === 'gift') {
    if (m.id !== state.id) playRemoteItemAction(m.id, 'gift');
    if (m.targetId === state.id) fpRig.triggerAction('receive');
    else if (m.id === state.id && !fpRig.activeAction) {
      const isFoodGift = /食品|干粮/.test(String(m.item || ''));
      fpRig.triggerAction('gift', { prop: isFoodGift ? 'food' : 'pouch' });
    }
    if (m.targetId === state.id || m.id === state.id) ui.toast(`${m.name} → ${m.targetName}：${m.item}${m.qty ? ' ×' + m.qty : ''}`);
  } else if (m.kind === 'rope') {
    if (m.id === state.id || m.targetId === state.id) fpRig.triggerAction('ropeTie');
  } else if (m.kind === 'team') {
    if (m.id === state.id || m.targetId === state.id) {
      if (self) self.waveLeft = Math.max(self.waveLeft || 0, 1.0);
      fpRig.triggerAction('wave');
      const otherId = m.id === state.id ? m.targetId : m.id;
      const other = remotes.get(otherId);
      if (other?.hiker) other.hiker.waveLeft = Math.max(other.hiker.waveLeft || 0, 1.0);
    }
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
  remotes.set(p.id, { hiker, t: { ...p }, lastX: p.x, lastZ: p.z, speed: 0, motionSnap: false, downed: false, motion: new MotionBuffer(p, performance.now()), isBot: !!p.bot || String(p.id).startsWith('bot') });
}
function removeRemote(id) {
  const r = remotes.get(id); if (!r) return;
  disposeHiker(r.hiker); remotes.delete(id);
}
function disposeHiker(h) {
  if (!h) return;
  disposeAI(h);
  h.headlamp?.material.dispose();
  if (h.bubble) { disposeSprite(h.bubble.sprite); h.bubble = null; }
  if (h.tag) disposeSprite(h.tag);
  if (h.downedMarker) { const mk = h.downedMarker.sprite || h.downedMarker; h.root.remove(mk); disposeSprite(mk); h.downedMarker = null; }
  if (h.tent) { h.root.remove(h.tent); h.tent.userData?.domeMat?.dispose?.(); }
  h.disposeOwnShell?.();
  scene.remove(h.root);
}

// 场景帐篷与放置物渲染（只重建变化部分，复用 mesh，避免内存增长）
function ensureTentSprites() {}
function buildTentMesh(t) {
  const alpine = t.tentId === 'alpineTent';
  const g = buildTrailTent(alpine ? 0xe67027 : 0x358293, t.occupants?.length ? .28 : 0, alpine);
  g.scale.setScalar(playerApi.HUMAN_SCALE);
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
  if (!allTents.length && !tentModels.size) return;
  const seen = new Set();
  for (const t of allTents) {
    seen.add(t.id);
    let g = tentModels.get(t.id);
    const brokenKey = t.durability < 30 ? 'low' : 'ok';
    if (g && g.userData.brokenKey !== brokenKey) {
      sceneRemoveDisposeGroup(g); tentModels.delete(t.id); g = null;
    }
    if (!g) { g = buildTentMesh(t); g.userData.brokenKey = brokenKey; tentLayer.add(g); tentModels.set(t.id, g); }
    if (g.userData.domeMat) g.userData.domeMat.emissiveIntensity = (t.occupants?.length || 0) > 0 ? 0.28 : 0;
    g.visible = true;
  }
  for (const [id, g] of [...tentModels]) if (!seen.has(id)) { sceneRemoveDisposeGroup(g); tentModels.delete(id); }
}
function sceneRemoveDisposeGroup(g) {
  g.userData.domeMat?.dispose();
  g.traverse(o => {
    if (o.userData.sharedTentGeometry) return;
    o.geometry?.dispose();
    if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
    else if (o.material && !o.material.vertexColors) o.material.dispose();
  });
  g.parent?.remove(g);
}
const dropGeo = new THREE.BoxGeometry(0.55, 0.38, 0.42);
const dropMat = new THREE.MeshStandardMaterial({ color: 0xb8844a, roughness: 0.85 });
function syncDropLayer(allDrops = []) {
  if (!allDrops.length && !dropModels.size) return;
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
function loadPersonalMemorials() {
  const server = state.offline ? 'offline' : net.ws?.url || location.host;
  memorialStorageKey = ['aotai-memorials', MAP_VERSION, server, state.mode].join(':');
  memorialSignature = '';
  personalMemorials = [];
  try {
    const saved = JSON.parse(storage()?.getItem(memorialStorageKey) || '[]');
    personalMemorials = saved.filter(m => m?.id && Number.isFinite(m.x) && Number.isFinite(m.z)).slice(0, 24);
  } catch { /* 浏览器禁用存储时仍可查看本局和房间纪念点。 */ }
}

function renderMemorials(list, snapshot = run) {
  const current = snapshot?.outcome === 'died' && list.find(m => m.runId === snapshot.runId);
  if (current && !personalMemorials.some(m => m.id === current.id)) {
    // 同一浏览器的其他标签页可能在本局期间结束了另一段行程。
    loadPersonalMemorials();
    personalMemorials = [current, ...personalMemorials.filter(m => m.id !== current.id)].slice(0, 24);
    try { localStorage.setItem(memorialStorageKey, JSON.stringify(personalMemorials)); }
    catch { ui.toast('本机无法保存纪念点，本局仍可查看'); }
  }
  const signature = list.map(m => m.id).join('|') + '/' + personalMemorials.map(m => m.id).join('|');
  if (signature === memorialSignature) return;
  memorialSignature = signature;
  const mine = new Set(personalMemorials.map(m => m.id));
  memorials = [
    ...personalMemorials.map(m => ({...m, mine:true})),
    ...list.filter(m => !mine.has(m.id)).reverse(),
  ];
  renderMemorialList();
  for (const [id, model] of memorialModels) {
    if (memorials.some(m => m.id === id)) continue;
    memorialLayer.remove(model);
    memorialModels.delete(id);
  }
}

// 只实例化近处的行者。重叠时优先展示本机最近一次遇难。
function updateMemorialModels(focus) {
  if (!memorials.length && !memorialModels.size) return;
  const nearby = [];
  for (const m of memorials) {
    if (distance(m, focus) > 45 || nearby.some(other => distance(m, other) < .45)) continue;
    nearby.push(m);
  }
  nearby.sort((a,b) => distance(a, focus) - distance(b, focus));
  nearby.length = Math.min(nearby.length, 6);
  const simplified = $('simplifyVictims').checked;
  for (const [id, model] of memorialModels) {
    if (model.userData.simplified === simplified && nearby.some(m => m.id === id)) continue;
    memorialLayer.remove(model);
    memorialModels.delete(id);
  }
  for (const m of nearby) {
    if (memorialModels.has(m.id)) continue;
    const model = playerApi.memorialModel(m, world.collision.surface, simplified);
    model.userData.simplified = simplified;
    memorialLayer.add(model);
    memorialModels.set(m.id, model);
  }
}

// 危险视觉提示（半透明圆柱/地面圈/方向线，与规则区域一致，不受画质影响判定）
// ---------------- 日记与纪念卡 ----------------
let diary = { events: [], sky: new Set(), trail: [], end: null };
function moment(text) {
  if (!text) return;
  diary.events.push(`${fmtTime(run?.activitySec || 0)}  ${text}`);
  if (diary.events.length > 60) diary.events.shift();
}
function recordResult(savedPlayer = null) {
  const s = savedPlayer || run || {};
  const r = s.result || {};
  cardApi?.keep?.({
    name: s.name || state.name, mode: s.mode || state.mode,
    weather: savedPlayer ? (s.stats?.storms ? '经历风雪' : '山中行程') : [...diary.sky].join(' / ') || '晴',
    companions: savedPlayer ? [] : [...remotes.values()].filter((x) => !x.isBot).map((x) => x.t.name).slice(0, 6),
    events: savedPlayer ? [] : diary.events.slice(-8), trail: s.routeTrace?.length > 1 ? s.routeTrace : diary.trail.length ? diary.trail : [[s.x, s.z]],
    title: ({ home: '平安出山', offRoute: '另辟蹊径', withdraw: '主动下撤 · 平安下山', evacuated: '救援撤离', lost: '风雪失联', died: '永远的秦岭' })[s.outcome] || '山行记录',
    time: fmtTime(s.activitySec || r.seconds || 0),
    summary: `${r.visited ?? s.progress?.visited?.length ?? 0}/${WAYPOINTS.length} 地标 · 携行 ${(s.massG / 1000).toFixed(2)} kg`,
    outcome: s.outcome, reason: r.reason || s.outcome, decisions: (r.decisions || s.decisions || []).slice(-5).map((d) => typeof d === 'string' ? d : d.text),
    milestones: r.reportedAt ? { ...s.progress.milestones, home: r.reportedAt } : s.progress?.milestones,
    walkedKm: (s.stats?.distanceUnits || 0) * ALT_SCALE / 1000,
    teamStatus: r.teamStatus,
    needs: r.needs || s.needs, balance: s.receipt?.balanceYuan, partnerOutcome: r.partnerOutcome,
    rescueLog:s.rescueLog || [], stats:s.stats, massG:s.massG, seconds:s.activitySec ?? r.seconds,
    companionsDetail: [],
  });
}
function showFinishOnce() {
  if (!run?.outcome) return;
  if (!diary.end) {
    if (run.outcome === 'died') {
      state.dist = 1.05;
      state.pitch = .62;
      state.yaw = (run.ry ?? state.ry) + Math.PI;
      boomLength = 0;
    }
    releaseInputs();
    setPanorama(false);
    mapView.close();
    $('journal').close();
    $('campDialog').close();
    ui.closeModals();
  }
  $('stationPrompt').hidden = true;
  if (diary.end && run.result?.teamStatus && !diary.teamStatus) {
    diary.teamStatus = run.result.teamStatus;
    recordResult();
    if (state.spectating) returnToReport();
  }
  if (diary.end && (state.spectating || $('finishOverlay').hidden)) return;
  ui.showFinish(run, { hasMate: !!spectateTarget(), firstReport: !diary.end });
  $('returnToReport').hidden = true;
  if (diary.end) return;
  diary.teamStatus = run.result?.teamStatus;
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
  payload.surfaceY = world.collision.surface(soloPlayer.x, soloPlayer.z);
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

  if (resume) {
    const r = saves.load(state.mode);
    if (!r.ok) { $('joinStatus').textContent = r.error || '没有可用存档'; return; }
    if (r.payload.player.outcome) { $('joinStatus').textContent = '该存档已结算，无法通过继续回滚结局，请开始新局。'; return; }
    const { room, player } = Room.restore(r.payload, deliverLocal, Date.now(), { offline: true });
    // The trail coordinates survive a terrain rebuild, but the height under
    // a hiker or tent can change. Anchor old saves before the first physics
    // step so the difference cannot trigger a fall. Preserve mid-air saves
    // when the supporting surface matches.
    for (const tent of room.tents.values()) tent.y = heightAt(tent.x, tent.z);
    const floor = world.collision.surface(player.x, player.z);
    if (player.tentId) player.y = room.tents.get(player.tentId).y;
    else if (r.payload.surfaceY !== floor) player.y = floor;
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
  state.mode = solo.mode;
  syncNavUi(MODES[state.mode].navDefault);
  applyModeViewAndHud(state.mode);
  trekGuide.resetRun(state.mode, { resumed: resume });
  if ($('trekGuideToggle')) $('trekGuideToggle').checked = !trekGuide.dismissed;
  if ($('trekGuideBar')) $('trekGuideBar').hidden = true;
  // 构造离线 init 消息，复用联机初始流程但避免 net 重连
  state.joined = true; state.id = soloPlayer.id;
  for (const id of [...remotes.keys()]) removeRemote(id);
  if (self) { disposeHiker(self); self = null; }
  self = createHiker(state.color, state.name, 'balanced'); self.surface = world.collision.surface;
  self.shell = self.enableOwnShell?.();
  scene.add(self.root);
  diary = { events: [], sky: new Set(), trail: [[soloPlayer.x, soloPlayer.z]], end: null };
  freshStateFromSnapshot(snap);
  for (const h of solo.hikerViews()) addRemote(h);
  legacyStory = solo.legacy.story;
  recovered.clear();
  for (const plan of solo.legacy.travellers) recovered.add(plan);
  climate = solo.front;
  applyWeatherState(solo.weatherAt(soloPlayer));
  syncNavUi(state.nav);
  $('joinOverlay').hidden = true; $('hud').hidden = false;
  packPhysics.setActive(false);
  $('saveExitBtn').textContent = '保存并退出';
  $('onlineText').hidden = true;
  ui.setSessionMode('offline');
  ui.setNetStatus('离线独行 · ' + MODES[state.mode].name);
  ui.setOnline(1);
  initAudioOnce();
  preloadHikerModel(550);
  tentInterior.preload(850);
  if (cart) action('submitPurchase', { cart }, { force: true });
}

async function submitDeparture(offlineOverride = false) {
  if ($('joinOverlay').inert) return;
  const cart = shop.getCart();
  const mode = $('mode').value || state.mode || 'trek';
  const v = validateCart(cart, mode);
  if (!v.ok) { $('joinStatus').textContent = v.reason; ui.toast(v.reason); return; }
  if (!shop.canSubmit?.()) { ui.toast('采购单未通过校验'); return; }
  if (shop.needsRiskConfirm?.() && !shop.isAdventureConfirmed?.()) {
    const dangerRisks = (shop.getTotals?.().risks || []).filter((r) => r.level === 'danger');
    const onlineTeamPartner = !offlineOverride && matchPresetId(mode, cart) === 'teamB'
      && dangerRisks.length === 1 && dangerRisks[0].id === 'missing-tent';
    if (onlineTeamPartner) {
      shop.confirmAdventure?.();
      ui.toast('已按双人分工预设出发（请与持帐同伴结伴避风）');
    } else {
      const dangers = dangerRisks.map((r) => r.title);
      const tip = dangers.length
        ? `当前行囊存在高危缺口：${dangers.join('、')}。\n确认带着缺口冒险出发吗？（点「取消」可打开整备行囊补齐）`
        : '当前行囊存在高危缺口，确认仍要冒险出发吗？';
      if (!confirm(tip)) {
        setPrepStage('gear');
        shop.setTab?.('bag');
        $('joinStatus').textContent = '已打开背包，请先核对高危装备缺口。';
        return;
      }
      shop.confirmAdventure?.();
      ui.toast('已确认冒险出发（存在装备缺口风险提示）');
    }
  }
  diagnostics.begin();
  if (!prepared && !state.joined) await prepareDeparture();
  if (offlineOverride) return startOffline(mode, cart);
  // 联机重开后仍在原房间的采购阶段，同模式直接重新采购。
  if (net.joined && run?.stage === 'shopping' && state.mode === mode) {
    initAudioOnce();
    action('submitPurchase', { cart }, { force: true });
    return;
  }
  net.close();
  closeAllSessions();
  ui.setSessionMode('connecting');
  ui.setNetStatus('连接中…', 'warn');
  // 联机：连接入房后处于 shopping 阶段，收到 init 后提交清单
  pendingOnlineCart = cart;
  initAudioOnce();
  preloadHikerModel(550);
  tentInterior.preload(850);
  ui.setJoinStatus('正在连接房间并提交采购…');
  net.connect({ name: $('joinName').value.trim() || '无名驴友', mode });
}
let pendingOnlineCart = null;
net.on('init', (msg) => {
  if (pendingOnlineCart && !msg.resumed && run?.stage === 'shopping') {
    const cart = pendingOnlineCart; pendingOnlineCart = null;
    action('submitPurchase', { cart }, { force: true });
  }
});

$('joinBtn').addEventListener('click', () => submitDeparture(false));
$('offlineBtn').addEventListener('click', () => {
  // 离线独行直接按当前模式开始：若已有未完成离线档则先确认覆盖
  const mode = $('mode').value;
  const existing = saves.load(mode);
  if (existing.incompatible) { ui.toast('此模式的进度属于其他版本，无法安全覆盖。原档已保留。'); return; }
  if (!existing.ok && existing.error && !confirm('无法读取该模式的存档。开始新局将替换无法读取的进度，确认继续？')) return;
  if (existing.ok && !existing.payload?.player?.outcome && !confirm('该模式已有未完成的离线存档。开始新局会覆盖它，确定继续？')) return;
  submitDeparture(true);
});
$('continueBtn').addEventListener('click', async () => {
  if ($('joinOverlay').inert) return;
  diagnostics.begin();
  if (!prepared && !state.joined) await prepareDeparture();
  startOffline($('mode').value);
});
$('reviewSave').addEventListener('click', () => {
  const res = saves.load($('mode').value);
  if (!res.ok || !res.payload.player.outcome) { refreshContinueButton(); return; }
  recordResult(res.payload.player);
  cardApi?.preview?.();
});

// ---------------- 救援与倒地按钮 ----------------
function bindClick(id, fn) { const el = $(id); if (el) el.addEventListener('click', () => { try { fn(); } finally { el.blur?.(); } }); }
bindClick('sendBack', () => {
  if (state.mode === 'roam' && run?.down && !run.evac)
    action('return', { downId:run.down.id });
});
function useRadio(other=null) {
  const person=other?.r.t;
  if (!run?.derived?.sat) { ui.toast('没有可用的卫星通信器'); return; }
  if (person && (!person.down || person.activity==='evacuating' || person.connected===false)) {
    ui.toast('请先选择需要撤离的倒地同伴');return;
  }
  if (person && distance(person,state.pos)>=20) {
    ui.toast('请靠近倒地同伴至 160 游戏米内');return;
  }
  const name=person?.name||'自己';
  if (!confirm(`确定为${name}呼叫卫星救援？将消耗一次通信器。受理后 30 秒撤离，行程结束。`)) return;
  action('callEvac',{confirm:true,targetId:person?.id??state.id,targetRun:person?.runId??run.runId,downId:person?.down?.id??run.down?.id});
}
bindClick('evacSelfBtn', () => { if(run?.down && !run.evac)useRadio(); });
bindClick('satelliteBtn', () => { const t=selectedTarget();if(t)useRadio(t); });
bindClick('waitDownBtn', () => {
  $('collapseNote').textContent='救援信号已在同行地图标注。队友可用急救包救起你，或用通信器申请撤离。';
  $('waitDownBtn').hidden=true;
});
bindClick('giveUpBtn', () => { if (confirm('确认放弃等待救援并结束本局？此操作会按死因判定失联或遇难。')) action('giveUp', { confirm: true }, { force: true }); });

// 桌面顶部快捷按钮
const handheld = createHandheldGps({
  onOpenFullMap: () => toggleMap(true),
  onOffRouteAlert: ({ distM, turnText }) => {
    audioSys?.playCue('gps');
    ui.toast(`轨迹偏航 ${distM}m · 按 M 核对离线轨迹（${turnText}）`, 4200);
  },
  onToggle: (opened) => {
    if (opened) {
      trekGuide.markMapOpened();
      if (mapView.isOpen()) mapView.close();
    }
    $('btnGpsMobile')?.setAttribute('aria-pressed', String(opened));
  },
});
bindClick('gpsBtn', () => { if (run && !state.insideTent) handheld.toggle(); });
bindClick('btnGpsMobile', () => { if (run && !state.insideTent) handheld.toggle(); });
bindClick('viewModeBtn', () => setFirstPerson(!state.firstPerson));
bindClick('mapBtn', () => { handheld.setOpen(false); toggleMap(); });
bindClick('btnMapMobile', () => { handheld.setOpen(false); toggleMap(); });
bindClick('mapQuickBtn', () => { handheld.setOpen(false); toggleMap(); });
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
function openArchive(id) {
  mapView.close();
  openJournal('narrative');
  const entry = id && $('entry-' + id);
  if (entry) {
    entry.open = true;
    entry.querySelector('summary').focus({ preventScroll: true });
    entry.scrollIntoView({ block: 'center' });
  } else {
    $('journalTabs').scrollTop = 0;
  }
}
$('mapArchive').addEventListener('click', () => openArchive());
function renderMemorialList() {
  const causes = { fall: '重摔', hypothermia: '失温', health: '健康耗尽', lost: '迷路失能' };
  const weather = { storm: '风雪', warning: '变天预警', sunny: '晴' };
  $('mapMemorials').hidden = !memorials.length;
  $('memorialCount').textContent = '我的 ' + personalMemorials.length + ' · 全部 ' + memorials.length;
  $('memorialList').replaceChildren(...memorials.map(m => {
    const row = document.createElement('button');
    row.type = 'button';
    row.dataset.mine = String(!!m.mine);
    row.dataset.memorial = m.id;
    row.setAttribute('aria-pressed', String(selectedMemorial === m.id));
    const place = m.place || nearestWaypoint(m).name;
    row.textContent = (m.mine ? '我的' : '匿名') + ' · ' + place + '附近 · ' + worldYToAlt(heightAt(m.x, m.z)) + ' m';
    const note = document.createElement('small');
    const date = m.createdAt && new Date(m.createdAt).toLocaleString('zh-CN', {dateStyle:'short', timeStyle:'short'});
    note.textContent = [date, causes[m.cause] || m.cause, m.weatherLabel || weather[m.weather], '定位 ↗'].filter(Boolean).join(' · ');
    row.append(note);
    row.addEventListener('click', () => locateMemorial(m));
    return row;
  }));
}

function locateMemorial(m) {
  selectedMemorial = m.id;
  tracking = null;
  $('mapMemorials').open = true;
  for (const row of $('memorialList').children) {
    const selected = row.dataset.memorial === m.id;
    row.setAttribute('aria-pressed', String(selected));
    if (selected) row.scrollIntoView({block:'nearest'});
  }
  mapView.setView({ x:m.x, z:m.z, scale:Math.max(1.35, mapView.getView().scale) }, { follow:null });
  mapView.update(mapContext());
}

const mapView = createMapView({
  autoAnimate: true,
  onReadIncident: openArchive,
  onMemorial: locateMemorial,
  onSelectPlayer: (id, player, meta) => {
    if (meta?.source === 'close') return;
    tracking = player && player.runId ? { id: player.id, runId: player.runId, team: run?.team } : null;
  },
  onMark: (kind, pos) => {
    if (run?.stage !== 'active' || state.disconnected) { ui.toast('需要在行进中设置标记'); return false; }
    action('setMark', { kind, x: pos.x, z: pos.z });
    return true;
  },
  onCancelMark: (markId) => action('cancelMark', { markId }),
  onClose: () => {
    releaseInputs();
    $('btnMapMobile').setAttribute('aria-pressed','false');
    selectedMemorial = null;
    $('mapMemorials').open = false;
    $('memorialList').querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
    if (state.outcome === 'died' && !state.spectating && $('finishOverlay').hidden) returnToReport();
  },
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
    nextId: run?.progress && !state.finished && state.nav ? goal(run.progress).id : null,
    visited: run?.progress?.visited || [],
    altitude: worldYToAlt(state.pos.y),
    self: { id: meId, name: state.name, x: state.pos.x, z: state.pos.z, ry: state.ry, team: run?.team },
    players,
    teammates: run?.team ? [...remotes.entries()].filter(([id, r]) => !r.isBot && r.t.team === run.team).map(([id]) => id) : [],
    marks: run?.marks || [],
    memorials, selectedMemorial,
    waterSources: (run?.waterSources || []).map((w) => ({ ...w, remaining: w.remainingHalf, discovered: true })),
    hazards: run?.hazards || [],
    journal: run?.journal || { clues: [], reported: [], memorialized: [] },
    archive,
    simSec: visualTime(), reducedMotion: reduceMotion.matches,
  };
}
function toggleMap(force) {
  if (!run) return;
  releaseInputs();
  if (mapView.isOpen() || force === false) mapView.close();
  else {
    trekGuide.markMapOpened();
    if ($('mapNavToggle')) $('mapNavToggle').checked = state.nav;
    $('mapArchiveCount').textContent = archive.size + ' / ' + INCIDENTS.length;
    mapView.open(mapContext());
    if (tracking) mapView.selectPlayer(tracking.id);
  }
  $('btnMapMobile')?.setAttribute('aria-pressed', String(mapView.isOpen()));
}

// ---------------- 营地预览与帐内 ----------------
let lastCampPreview = null;
let campPreviewConfirmed = false;
let previewRequest = null;

function openCampDialog() {
  if (!run || state.disconnected) return;
  trekGuide.markCampOpened();
  releaseInputs();
  if (!run.tentId) {
    const tent = (run.inventory || []).find(i => ITEMS[i.id]?.kind === 'tent');
    const nearby = (run.allTents || []).filter(t => distance(t, state.pos) < 12);
    const own = nearby.some(t => t.ownerId === state.id);
    const teamTent = run.team && nearby.find(t => t.ownerId === run.teammate?.id);
    if (own || (teamTent && (!tent || tent.deployed || tent.durability <= 0))) {
      action('enterTent', {}, { force: true });
      return;
    }
    if (!tent) { ui.toast('未携带帐篷，可以靠近队友的帐篷进入'); return; }
    if (tent.deployed) { ui.toast('帐篷已搭好，请返回原处进帐并收帐'); return; }
    if (tent.durability <= 0) { ui.toast('帐篷已损坏，请先维修'); return; }
    $('campEnterBtn').hidden = !teamTent || teamTent.occupants.length >= teamTent.capacity;
    campPreviewConfirmed = false;
    // Open immediately. A slow preview packet must never reopen a cancelled
    // dialog or replace a newer site. Final placement is checked in Room.
    const here = { x:state.pos.x, z:state.pos.z };
    const p = { ...run, ...here, id:state.id, mode:state.mode };
    openCampWithPreview(evaluateCamp(p, solo || localPreviewRoom(), here));
    if (!state.offline) previewRequest = action('previewCamp', here)?.requestId;
  } else {
    if (!$('campDialog').open) $('campDialog').showModal();
    renderTentPanel();
  }
}
function localPreviewRoom() {
  return {
    simSec:run?.simSec, dayAt:()=>run?.day,
    weatherIntensity: () => world.weather.target,
    weatherAt: pos => climate ? sampleV13(climate, run.simSec, pos) : run.weather,
    occupancy: () => {
      const sites = [...(run?.allTents || [])];
      for (const { t } of remotes.values()) {
        if (t.buildTask) sites.push({ ...t.buildTask, ownerId: t.id, reservation: true });
      }
      return sites;
    },
  };
}
function openCampWithPreview(preview) {
  renderCampPreview(preview);
  if (!$('campDialog').open) $('campDialog').showModal();
}
function renderCampPreview(p) {
  if (!p) return;
  lastCampPreview = p;
  setCampTitle(p, '选址');
  const stMap = { ok: ['可搭', 'good'], risk: ['有风险（需二次确认）', 'warn'], blocked: ['不可搭', 'bad'] };
  const [txt, cls] = stMap[p.status] || [p.status, ''];
  $('campPreviewStatus').textContent = `${txt} · ${p.label}`;
  $('campPreviewStatus').className = 'camp-status ' + cls;
  $('campPreviewReasons').innerHTML = (p.reasons || []).map((r) => `<p>· ${uiEscape(r)}</p>`).join('') || '<p>地面平整、可落脚。</p>';
  const blocked = p.status === 'blocked';
  const risk = !blocked && (p.status === 'risk' || p.weather?.intensity > .5);
  $('campConfirmBtn').hidden = !risk;
  $('campConfirmBtn').textContent = campPreviewConfirmed ? '已确认风险' : '确认选址';
  $('campBuildBtn').disabled = blocked;
  $('campBuildBtn').textContent = blocked ? '此处不可搭帐' : $('campEnterBtn').hidden ? '开始搭建' : '搭自己的帐篷';
  $('campTempTrend').textContent = p.tempTrend + (blocked || !p.heatPerMinute ? '' :
    ` · 当前约 ${p.heatPerMinute > 0 ? '+' : ''}${p.heatPerMinute}°C / 分钟`);
  $('campWear').textContent = blocked ? '—' :
    `每 30 秒 · 当前 ${p.wearPer30}，强风 ${p.stormWearPer30}`;
  $('campCandidates').innerHTML = (p.candidates || []).map((c, i) => `<div class="camp-candidate ${i === 0 ? 'is-best' : ''}" data-camp-name="${uiEscape(c.name)}"><span class="camp-candidate-name">${uiEscape(c.name)}</span><span class="camp-candidate-meta">${(c.distanceM / 1000).toFixed(2)} km · 约 ${fmtTime(c.seconds)}</span></div>`).join('');
  $('campPreview').hidden = !!(run?.tentId);
  $('tentPanel').hidden = !run?.tentId;
  if (run?.tentId) renderTentPanel();
}
function uiEscape(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function setCampTitle(pos, purpose) {
  const landmark = WAYPOINTS.find(w => distance(w,pos)<45);
  const area = landmark?.name || terrainLabel(pos, run?.weather).label;
  $('campTitle').textContent = purpose + ' · ' + area + ' · ' +
    Math.round(worldYToAlt(heightAt(pos.x,pos.z))) + ' m';
}
function renderTentPanel() {
  const s = run;
  if (!s || !s.tentId) { if ($('tentPanel')) $('tentPanel').hidden = true; if ($('campPreview')) $('campPreview').hidden = false; return; }
  $('campPreview').hidden = true; $('tentPanel').hidden = false;
  const t = s.tent || {};
  setCampTitle(t, '帐内');
  const w = s.weather || {};
  const trend = s.needs?.change ?? 0;
  $('tentWeather').textContent = `帐外：${w.phase === 'storm' ? (w.precip?.label || '风雪') : w.phase === 'warning' ? '变天预警' : world.weather.label} · 第 ${s.day?.dayNumber ?? 1} 天`;
  $('tentInsideTemp').textContent = `${s.needs.temp.toFixed(1)}°C ${trend > 0 ? '↑ 回暖' : trend < 0 ? '↓ 降温' : '→ 平稳'}`;
  $('tentDurability').textContent = `${Math.round(t.durability ?? 100)} / 100${(t.durability ?? 100) < 30 ? '（撕裂风险！）' : ''}`;
  if (s.front) {
    const site=terrainLabel(t,w).label;
    const outlook=$('tentOutlook');
    const duration = Math.min(180, w.phase==='storm' ? Math.max(1,Math.ceil(w.remainSec)) : 120);
    const forecast=tentForecast(t,s.front,s.simSec,duration,site);
    outlook.classList.toggle('break-warning',!!forecast.breakSec);
    const canHeat = s.stoves?.some(stove => stove.fuel && !stove.busy);
    const soaked = s.mode === 'trek' && s.needs.wet >= SOAKED_WETNESS;
    let advice = '';
    if (soaked) advice = canHeat ? '衣物湿透，烘干后更容易回温' : '衣物湿透，睡袋也只能减缓降温';
    else if (s.needs.temp < 35.5 && canHeat && !s.task) advice = '体温偏低，可用炉具取暖';
    outlook.textContent = site + ' · ' + (forecast.breakSec ?
      `预计约 ${forecast.breakSec} 秒后破损，尽快维修或收帐转移` :
      `照当前预报，${duration} 秒后耐久约 ${forecast.left}`) +
      ` · 湿冷 ${Math.round(s.needs.wet * 100)}%` + (advice ? ' · ' + advice : '');
    for(const h of [1,2,4]) {
      const btn = document.querySelector('[data-tent-action="sleep'+h+'"]');
      const sec = sleepSimSeconds(h, s.mode);
      const f = tentForecast(t,s.front,s.simSec,sec,site);
      btn.classList.toggle('break-warning', !!f.breakSec);
      btn.querySelector('small').textContent = sec+' 秒 · '+(f.breakSec ? '可能破损' : '余耐久约 '+f.left);
    }
  }
  const occNames = (t.occupantDetails?.length ? t.occupantDetails : (t.occupants || []).map((id) => ({ id }))).map((item) => {
    const id = item.id;
    const isSelf = id === state.id || String(id) === String(state.id);
    const name = isSelf ? state.name + '(你)' : (item.name || remotes.get(id)?.t?.name || remotes.get(Number(id))?.t?.name || `同伴 #${id}`);
    const tags = [];
    if (item.isOwner) tags.push('帐主');
    if (item.busy && item.taskKind) tags.push(`${taskLabel(item.taskKind)}中·${item.remainSec}s`);
    if (item.hasStove) tags.push(`炉${item.fuel}格${item.stoveBusyBy ? '·占用' : (!isSelf && item.stoveAuthorized ? '·已授权' : '')}`);
    return tags.length ? `${name}（${tags.join('，')}）` : name;
  });
  $('tentOccupants').textContent = occNames.join(' · ') || '仅你一人';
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
    `${stove.id === state.id ? '自己' : stove.name} · ${stove.fuel} 格${stove.busy ? `（${stove.busyByName || '他人'}使用中）` : ''}`]);
  if (picker.dataset.key !== JSON.stringify(options) || picker.options.length !== options.length) {
    picker.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
    picker.dataset.key = JSON.stringify(options);
    if (selected) picker.value = String(selected.id);
  }
  $('tentFuel').textContent = selected ? selected.fuel + ' 格' : '无可用炉具';
  const ledger = $('tentStoveLedger');
  if (ledger) {
    const mateId = (t.occupants || []).find((id) => String(id) !== String(state.id));
    const mate = mateId != null ? (remotes.get(mateId)?.t || remotes.get(Number(mateId))?.t) : null;
    const canShare = !!(s.derived?.stove && mate && s.team && mate.team === s.team);
    const shared = canShare && (s.stoveAccess || []).some((id) => String(id) === String(mate.id));
    const benName = sel.value === 'self' || !sel.value ? '自己' : (remotes.get(Number(sel.value))?.t?.name || '同伴');
    const ledgerParts = [];
    if (selected) {
      const ownerLabel = selected.id === state.id ? '自己' : selected.name;
      ledgerParts.push(`用 ${ownerLabel} 的炉与气（余 ${selected.fuel} 格${selected.busyByName ? ` · ${selected.busyByName} 使用中` : ''}）· 煮食优先耗 ${benName} 压缩食品`);
    } else if (mate) {
      ledgerParts.push('当前没有可用炉具（若同帐队友带了炉具，可请对方授权共用）');
    }
    ledger.hidden = !ledgerParts.length && !canShare;
    if (!ledger.hidden) {
      const keyLedger = `${ledgerParts.join('|')}|${canShare}|${shared}|${mate?.id || ''}`;
      if (ledger.dataset.key !== keyLedger) {
        ledger.dataset.key = keyLedger;
        ledger.replaceChildren();
        const span = document.createElement('span');
        span.textContent = ledgerParts.join(' · ') || '可授权同帐队友共用你的炉具与燃气';
        ledger.appendChild(span);
        if (canShare) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = shared ? `收回 ${mate.name} 用炉授权` : `授权 ${mate.name} 用炉`;
          btn.onclick = () => action(shared ? 'revokeStove' : 'grantStove', { targetId: mate.id, targetRun: mate.runId }, { force: true });
          ledger.appendChild(btn);
        }
      }
    }
  }
  if ($('tentTaskStatus')) $('tentTaskStatus').textContent = s.task
    ? `进行中：${taskLabel(s.task.kind)} · 剩余 ${Math.ceil(s.task.remainingSec)} 秒${s.task.kind === 'sleep' ? '（离线可快进，联机按实时时长等待）' : ''}`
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
function taskLabel(k) { return { sleep: '睡眠', cook: '煮食', warm: '取暖', melt: '融雪', dry: '烘干', treat: '治疗', repair: '维修', build: '搭建' }[k] || k; }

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
  if (kind.startsWith('sleep')) {
    a = 'sleep'; extra.hours = Number(kind.slice(5));
    if (run.tent && run.front && !run.task) {
      const f=tentForecast(run.tent, run.front, run.simSec, sleepSimSeconds(extra.hours,run.mode));
      if (f.breakSec && !confirm(`按当前预报，帐篷可能在 ${f.breakSec} 秒后破损，睡眠会被中断。仍要入睡吗？`)) return;
    }
  }
  if (['cook', 'treat'].includes(a)) {
    if (selected !== 'self' && !(run.tent?.occupants || []).some(id => String(id) === selected)) {
      ui.toast('请先选择自己或同帐成员'); return;
    }
    extra.targetId = selected === 'self' ? state.id : Number(selected);
  }
  if (STOVE_TASKS.includes(a)) {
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
    const map = { sleep1: ['sleep', { hours: 1 }], sleep2: ['sleep', { hours: 2 }], sleep4: ['sleep', { hours: 4 }], cook: ['cook', {}], warm: ['warm', {}], melt: ['melt', {}], dry: ['dry', {}], treat: ['treat', {}], repair: ['repair', {}] };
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
bindClick('campEnterBtn', () => {
  $('campDialog').close();
  action('enterTent', {}, { force: true });
});
bindClick('campConfirmBtn', () => {
  campPreviewConfirmed = true;
  $('campConfirmBtn').textContent = '已确认风险';
});
bindClick('campBuildBtn', () => {
  if (!lastCampPreview) return;
  const needConfirm = lastCampPreview.status === 'risk' || lastCampPreview.weather?.intensity > 0.5;
  if (lastCampPreview.status === 'blocked') { ui.toast('此处不可搭建：' + (lastCampPreview.reasons[0] || '')); return; }
  if (distance(lastCampPreview, state.pos) > 0.5) {
    openCampDialog();
    $('campPreviewReasons').insertAdjacentHTML('afterbegin', '<p>位置已改变，请重新确认选址。</p>');
    return;
  }
  if (needConfirm && !campPreviewConfirmed) {
    campPreviewConfirmed = confirm(`当前选址为「${lastCampPreview.label}」（${lastCampPreview.reasons.join('，')}），强风每 30 秒约损耗 ${lastCampPreview.stormWearPer30} 点耐久。确认在此搭建？`);
    if (!campPreviewConfirmed) return;
  }
  tentInterior.preload(0);
  action('buildTent', { x: lastCampPreview.x, z: lastCampPreview.z, confirm: campPreviewConfirmed }, { force: true });
  $('campDialog').close();
});
bindClick('tentTaskCancel', () => action('cancelAction', {}, { force: true }));

function toggleCampAction() {
  if (!run || state.downed || state.finished) return;
  if (run.task?.kind === 'build') { action('cancelAction', {}, { force: true }); return; }
  if (run.tentId) closeTentPropMenu();
  openCampDialog();
}

// ---------------- 帐内 3D 交互：悬停提示、浮层点选与底部状态栏 ----------------
function isTentInteriorActive() {
  return !!(
    state.joined && state.insideTent && run?.tentId && tentInterior.ready &&
    !state.spectating && !state.downed && !state.finished && !fly.active &&
    !mapView.isOpen() && !$('campDialog')?.open && !$('journal')?.open &&
    !$('fitting')?.open && !$('keepsake')?.open &&
    $('guideModal')?.hidden && $('registryModal')?.hidden &&
    !document.body.classList.contains('panorama')
  );
}

function closeTentPropMenu() {
  if ($('tentPropMenu')) $('tentPropMenu').hidden = true;
}

function hideTentInteriorTip() {
  if ($('tentInteriorTip')) $('tentInteriorTip').hidden = true;
  tentInterior.setHoverHighlight(null);
}

function tentPropHoverText(key) {
  if (!run) return null;
  const d = run.derived || {};
  const t = run.tent || {};
  const stoves = run.stoves || [];
  const activeStove = pickStove(stoves, '');
  const mateId = (t.occupants || []).find((id) => String(id) !== String(state.id));
  const mateName = mateId != null ? (remotes.get(mateId)?.t?.name || remotes.get(Number(mateId))?.t?.name || '同伴') : '同伴';
  switch (key) {
    case 'sleep':
      return { title: d.bagId === 'downBag' ? '羽绒睡袋 · 休息入睡' : d.bagId === 'bag' ? '普通睡袋 · 休息入睡' : '防潮垫 · 休息入睡', sub: '点击选 1 / 2 / 4 小时' };
    case 'stove':
      return { title: '钛锅与炉具', sub: activeStove ? `余气 ${activeStove.fuel} 格 · 取暖 / 煮食 / 融雪 / 烘干` : '无可用燃气 · 点击查看炉具' };
    case 'food':
      return { title: `压缩食品（余 ${d.food || 0} 份）`, sub: '点击干吃或用炉具煮热食' };
    case 'water':
      return { title: `饮用水（可饮 ${d.waterServings || 0} 次）`, sub: '点击喝水补水' };
    case 'medkit':
      return { title: `急救包（余 ${d.kits || 0} 份）`, sub: '点击处理伤势' };
    case 'repair':
      return { title: `维修包（余 ${d.repairs || 0} 份）`, sub: '点击维修受损装备或帐篷' };
    case 'tear':
      return { title: `帐壁裂口（耐久 ${Math.round(t.durability ?? 100)}）`, sub: '点击用维修包修补本帐篷' };
    case 'wet':
      return { title: '晾晒的潮湿衣物', sub: '点击用炉具烘干（耗 1 格气）' };
    case 'lamp':
      return { title: '帐顶头灯', sub: run.lampOn ? '点击关灯省耐久' : '点击点亮帐内暖光' };
    case 'map':
      return { title: '等高线折图与山行手记', sub: '点击打开大地图或手记' };
    case 'sat':
      return { title: '卫星通信器', sub: '点击发起紧急救援撤离' };
    case 'mate':
      return { title: `同帐同伴 · ${mateName}`, sub: '点击煮热食、包扎或授权炉具' };
    case 'zipper':
      return { title: '拉链帐门', sub: tentInterior.doorOpen ? '点击拉拢挡风' : '点击拉开查看帐外天气' };
    case 'exit':
      return { title: '帐门之外', sub: '点击走出帐篷继续行程' };
    case 'pack':
      return { title: '地钉袋与风绳', sub: '点击拔钉收帐打包' };
    default:
      return null;
  }
}

function showTentPropMenu(title, items, clientX, clientY, readingMap = false) {
  const menu = $('tentPropMenu'), body = $('tentPropMenuBody');
  if (!menu || !body) return;
  hideTentInteriorTip();
  $('tentPropMenuTitle').textContent = title;
  body.replaceChildren();
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tent-3d-menu-btn' + (item.primary ? ' is-primary' : '') + (item.warn ? ' is-warn' : '');
    const sp = document.createElement('span');
    sp.textContent = item.label;
    btn.appendChild(sp);
    if (item.sub) {
      const sm = document.createElement('small');
      sm.textContent = item.sub;
      btn.appendChild(sm);
    }
    btn.onclick = () => { closeTentPropMenu(); item.run(); };
    body.appendChild(btn);
  }
  menu.hidden = false;
  const mw = menu.offsetWidth || 230, mh = menu.offsetHeight || 180;
  const barTop = $('tentInteriorBar').getBoundingClientRect().top || window.innerHeight;
  const maxTop = Math.max(12, barTop - mh - 8);
  const besideMap = readingMap && (window.innerWidth - window.innerHeight * .72) / 2 >= mw + 20;
  const left = besideMap ? window.innerWidth - mw - 14 :
    clamp(clientX + 12, 12, window.innerWidth - mw - 12);
  const top = besideMap ? clamp(window.innerHeight * .34, 12, maxTop) :
    readingMap ? maxTop : clamp(clientY - 24, 12, maxTop);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

function runTentRepairItem(uid, targetType) {
  const extra = {};
  if (targetType === 'shoes') extra.targetType = 'shoes';
  else extra.uid = uid;
  action('repair', extra, { force: true });
}

function handleTentPropClick(key, clientX, clientY) {
  if (!run || !run.tentId) return;
  const d = run.derived || {};
  const t = run.tent || {};
  const stoves = run.stoves || [];
  const activeStove = pickStove(stoves, '');
  const mateId = (t.occupants || []).find((id) => String(id) !== String(state.id));
  const mate = mateId != null ? (remotes.get(mateId)?.t || remotes.get(Number(mateId))?.t) : null;

  if (key === 'zipper') {
    const opened = tentInterior.toggleDoor();
    audioSys?.playCue?.('zipper', { pan: 0.12 });
    ui.toast(opened ? '已拉开帐门查看帐外天气' : '已拉拢帐门挡风', 1800);
    return;
  }
  if (key === 'exit') { tentAction('leave'); return; }
  if (key === 'pack') { tentAction('pack'); return; }
  if (key === 'lamp') { audioSys?.playCue?.('lamp'); action('toggleLamp', {}, { force: true }); return; }
  if (key === 'water') { action('drink', {}, { force: true }); return; }
  if (key === 'wet') { tentAction('dry'); return; }
  if (key === 'sat') { useRadio(); return; }
  if (key === 'tear') {
    const deployed = (run.inventory || []).find((i) => i.deployed);
    if (!deployed) { ui.toast('只有帐篷主人可修补本帐篷'); return; }
    runTentRepairItem(deployed.uid, null);
    return;
  }
  if (key === 'sleep') {
    const items = [1, 2, 4].map((h) => {
      const sec = sleepSimSeconds(h, run.mode);
      const fc = run.front ? tentForecast(t, run.front, run.simSec, sec) : null;
      return {
        label: `睡 ${h} 游戏小时`,
        sub: `${sec} 秒 · ${fc?.breakSec ? '⚠ 可能破损' : fc ? `预计余耐久 ${fc.left}` : '恢复精力与体温'}`,
        primary: h === 2,
        warn: !!fc?.breakSec,
        run: () => tentAction('sleep' + h),
      };
    });
    if (state.offline && run.task?.kind === 'sleep') {
      items.unshift({
        label: '离线快进本段睡眠',
        sub: '立即结算剩余睡眠时间与天气消耗',
        primary: true,
        run: () => {
          if (!solo || !soloPlayer) return;
          const res = solo.fastForwardSleep(soloPlayer, 3600);
          if (!res.ok) ui.toast(res.reason);
          else if (saveDirty && run?.stage === 'active') maybeSaveNow('睡眠结束');
        },
      });
    }
    showTentPropMenu('休息入睡', items, clientX, clientY);
    return;
  }
  if (key === 'stove') {
    const ownerTag = activeStove ? (activeStove.id === state.id ? '自己炉具' : `${activeStove.name} 的炉具`) + ` · 余 ${activeStove.fuel} 格` : '当前无可用燃气';
    const soaked = run.mode === 'trek' && run.needs.wet >= SOAKED_WETNESS;
    const items = [
      { label: '煮热食（给自己）', sub: `${ownerTag} · 耗 1 气 1 食品，+45 饱腹并回温`, primary: !soaked, run: () => tentAction('cook') },
      { label: '烤火取暖', sub: `${taskDuration('warm', run.mode)} 秒 · 耗 1 格气 · 体温最多 +${WARM_GAIN}°C`, run: () => tentAction('warm') },
      { label: '烘干潮湿衣物', sub: `湿冷 ${Math.round(run.needs.wet * 100)}% · 耗 1 格气 · 降低 45 个百分点`, primary: soaked, run: () => tentAction('dry') },
      { label: '融雪补水', sub: `${ownerTag} · 耗 1 气换 2 次饮水`, run: () => tentAction('melt') },
    ];
    if (mate && run.team && mate.team === run.team && d.stove) {
      const shared = (run.stoveAccess || []).some((id) => String(id) === String(mate.id));
      items.push({
        label: shared ? `收回 ${mate.name} 用炉授权` : `授权 ${mate.name} 共用炉具`,
        sub: '同帐队友可直接使用你的炉具与燃气',
        run: () => action(shared ? 'revokeStove' : 'grantStove', { targetId: mate.id, targetRun: mate.runId }, { force: true }),
      });
    }
    showTentPropMenu('钛锅与炉具', items, clientX, clientY);
    return;
  }
  if (key === 'food') {
    const items = [
      { label: '直接干吃压缩食品', sub: '立即 +35 饱腹，无需燃气', primary: !activeStove, run: () => action('eat', {}, { force: true }) },
    ];
    if (activeStove) {
      items.unshift({ label: '用炉具煮热食', sub: '+45 饱腹并持续回温，耗 1 格气', primary: true, run: () => tentAction('cook') });
    }
    showTentPropMenu(`压缩食品（余 ${d.food || 0} 份）`, items, clientX, clientY);
    return;
  }
  if (key === 'medkit') {
    const myUnt = (run.injuries || []).find((i) => !i.treated);
    const mateUnt = (run.teammate?.injuries || []).find((i) => !i.treated);
    if (!myUnt && !mateUnt) { ui.toast('当前没有未处理的伤势'); return; }
    if (myUnt && !mateUnt) { action('treat', { targetId: state.id, injuryId: myUnt.id }, { force: true }); return; }
    const items = [];
    if (myUnt) items.push({ label: '包扎自己伤势', sub: '耗 1 急救包', primary: true, run: () => action('treat', { targetId: state.id, injuryId: myUnt.id }, { force: true }) });
    if (mate && mateUnt) items.push({ label: `为 ${mate.name} 包扎伤势`, sub: '耗 1 急救包', primary: !myUnt, run: () => action('treat', { targetId: mate.id, injuryId: mateUnt.id }, { force: true }) });
    showTentPropMenu('急救处理', items, clientX, clientY);
    return;
  }
  if (key === 'repair') {
    const items = [];
    const deployed = (run.inventory || []).find((i) => i.deployed);
    if (t.isOwner && deployed && (t.durability ?? 100) < 100) {
      items.push({ label: `修补本帐篷（当前 ${Math.round(t.durability)}%）`, sub: '耗 1 维修包，+40 耐久', primary: (t.durability ?? 100) < 55, run: () => runTentRepairItem(deployed.uid, null) });
    }
    if ((run.shoeDurability ?? 100) < 100) {
      items.push({ label: `修补登山鞋（当前 ${Math.round(run.shoeDurability)}%）`, sub: '耗 1 维修包，+40 耐久', run: () => runTentRepairItem(null, 'shoes') });
    }
    for (const it of run.inventory || []) {
      if (it.durability != null && it.durability < 100 && !it.deployed) {
        items.push({ label: `维修 ${ITEMS[it.id]?.name || it.id}（${Math.round(it.durability)}%）`, sub: '耗 1 维修包，+40 耐久', run: () => runTentRepairItem(it.uid, null) });
      }
    }
    if (!items.length) { ui.toast('所有装备耐久完好，暂无需维修'); return; }
    showTentPropMenu(`维修装备（余 ${d.repairs || 0} 包）`, items, clientX, clientY);
    return;
  }
  if (key === 'map') {
    tentInterior.playAction('map');
    showTentPropMenu('地图与手记', [
      { label: '展开全屏大地图 (Shift+M)', sub: '查看路线、队友位置与地形标点', primary: true, run: () => toggleMap(true) },
      { label: '翻开山行手记 (J)', sub: '查看状态、背包、线索与合作', run: () => openJournal('summary') },
    ], clientX, clientY, true);
    return;
  }
  if (key === 'mate' && mate) {
    const items = [];
    if (activeStove) {
      items.push({
        label: `给 ${mate.name} 煮热食`,
        sub: '耗 1 格气与压缩食品，助同伴回温',
        primary: true,
        run: () => action('cook', { targetId: mate.id, stoveOwnerId: activeStove.id }, { force: true }),
      });
    }
    const mateUnt = (run.teammate?.injuries || []).find((i) => !i.treated);
    if (mateUnt) {
      items.push({
        label: `为 ${mate.name} 包扎伤势`,
        sub: '耗 1 份急救包',
        primary: true,
        run: () => action('treat', { targetId: mate.id, injuryId: mateUnt.id }, { force: true }),
      });
    }
    items.push({ label: '打开团队合作页', sub: '转交物资、授权炉具或查看状态', run: () => openJournal('coop') });
    showTentPropMenu(`同伴 · ${mate.name}`, items, clientX, clientY);
  }
}

bindClick('tentPropMenuClose', closeTentPropMenu);
bindClick('tentInteriorPanelBtn', () => { closeTentPropMenu(); openCampDialog(); });
bindClick('tentInteriorLeaveBtn', () => { closeTentPropMenu(); tentAction('leave'); });
bindClick('tentInteriorPackBtn', () => { closeTentPropMenu(); tentAction('pack'); });
bindClick('tentInteriorCancelBtn', () => action('cancelAction', {}, { force: true }));
bindClick('tentInteriorFFBtn', () => {
  if (!solo || !soloPlayer) return;
  const res = solo.fastForwardSleep(soloPlayer, 3600);
  if (!res.ok) ui.toast(res.reason);
  else if (saveDirty && run?.stage === 'active') maybeSaveNow('睡眠结束');
});

let lastTentBarKey = '';
function updateTentInteriorHud() {
  const active = isTentInteriorActive();
  document.body.classList.toggle('tent-interior-active', active);
  const bar = $('tentInteriorBar');
  if (!bar) return;
  bar.hidden = !active;
  if (!active) {
    hideTentInteriorTip();
    closeTentPropMenu();
    if (cv.style.cursor === 'pointer' || cv.style.cursor === 'grab') cv.style.cursor = '';
    return;
  }
  const t = run.tent || {};
  const trend = run.needs?.change ?? 0;
  const tentName = t.tentId === 'alpineTent' ? '高山帐篷' : '普通帐篷';
  const dur = Math.round(t.durability ?? 100);
  const wetText = run.needs.wet > 0.15 ? ` · 湿冷 ${Math.round(run.needs.wet * 100)}%` : '';
  const statusText = `${tentName} · 耐久 ${dur}% · ${run.needs.temp.toFixed(1)}°C ${trend > 0 ? '↑回暖' : trend < 0 ? '↓降温' : '→平稳'}${wetText}`;
  const taskText = run.task ? `${taskLabel(run.task.kind)}中 · 剩 ${Math.ceil(run.task.remainingSec)} 秒` : '';
  const showFF = !!(state.offline && run.task?.kind === 'sleep');
  const showCancel = !!run.task;
  const showPack = !!t.isOwner;
  const key = `${statusText}|${taskText}|${showFF}|${showCancel}|${showPack}`;
  if (key !== lastTentBarKey) {
    lastTentBarKey = key;
    $('tentInteriorStatus').textContent = statusText;
    const taskEl = $('tentInteriorTask');
    taskEl.hidden = !taskText;
    taskEl.textContent = taskText;
    $('tentInteriorFFBtn').hidden = !showFF;
    $('tentInteriorCancelBtn').hidden = !showCancel;
    $('tentInteriorPackBtn').hidden = !showPack;
  }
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
  trekGuide.markJournalOpened();
  releaseInputs();
  selectJournalTab(tab);
  $('outlook').hidden=true;
  if ($('trekGuideToggle')) $('trekGuideToggle').checked = !trekGuide.dismissed;
  refreshJournalNow();
  if (!$('journal').open) $('journal').showModal();
}
function refreshJournalNow() {
  if (run) ui.renderJournal({ ...run, archive, selfId: state.id, x: state.pos.x, z: state.pos.z, navOn: state.nav },
    { remotes, mode: state.mode, simSec: visualTime(), offline: state.offline });
}

$('journalClose')?.addEventListener('click', () => $('journal').close());
bindClick('journalBtn', () => openJournal('summary'));
bindClick('bagBtn', () => openJournal('items'));
function setMoreTools(on) {
  $('ctrls').classList.toggle('expanded',on);
  $('moreBtn').setAttribute('aria-expanded',String(on));
  $('moreBtn').querySelector('span').textContent=on?'收起':'更多';
}
bindClick('moreBtn',()=>setMoreTools(!$('ctrls').classList.contains('expanded')));
$('ctrls').addEventListener('click',e=>{
  if(!e.target.closest('#moreBtn') && $('ctrls').classList.contains('expanded'))setMoreTools(false);
});
$('needsExpandBtn').addEventListener('click',()=>setMoreTools(false));
bindClick('supplyBtn', () => action('drink', {}, { force: true }));
bindClick('eatBtn', () => action('eat', {}, { force: true }));
bindClick('campBtn', () => toggleCampAction());
bindClick('steadyBtn', () => toggleSteady());
bindClick('balancePrompt', () => {
  if (!state.steady && !$('balancePrompt').hidden) toggleSteady();
});
let helpHoldTimer = null, helpHoldOpened = false, qPressed = false;
function closeHelpPhraseMenu() {
  if ($('helpPhraseMenu')) $('helpPhraseMenu').hidden = true;
}
function openHelpPhraseMenu() {
  if (!run || run.stage !== 'active') return;
  if ($('helpPhraseMenu')) $('helpPhraseMenu').hidden = false;
}
function sendHelpPhrase(kind = 'wait') {
  closeHelpPhraseMenu();
  if (self) self.waveLeft = 1.1;
  if (kind === 'route') action('askTrail');
  else action('help', { kind }, { force: true });
}
const helpBtnEl = $('helpBtn');
helpBtnEl?.addEventListener('pointerdown', () => {
  helpHoldOpened = false;
  clearTimeout(helpHoldTimer);
  helpHoldTimer = setTimeout(() => { helpHoldOpened = true; openHelpPhraseMenu(); }, 280);
});
helpBtnEl?.addEventListener('pointerup', () => clearTimeout(helpHoldTimer));
helpBtnEl?.addEventListener('pointercancel', () => clearTimeout(helpHoldTimer));
bindClick('helpBtn', () => {
  if (helpHoldOpened) { helpHoldOpened = false; return; }
  sendHelpPhrase('wait');
});
$('helpPhraseMenu')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-help-kind]');
  if (btn) sendHelpPhrase(btn.dataset.helpKind);
});
bindClick('lampBtn', () => {
  if (!run?.derived?.lamp) { ui.toast('你没有头灯！夜间也不会自动点亮（出发前请采购头灯）'); return; }
  action('toggleLamp', {}, { force: true });
});
bindClick('muteBtn', () => {
  state.muted = !state.muted; ui.setMute(state.muted); audioSys?.setMuted?.(state.muted);
  if (state.muted) stopSelfTalkVoice();
  music?.setMuted(state.muted);
  if (!state.muted) initMusic();
});
bindClick('musicBtn', () => {
  const next = !(music ? music.enabled : readMusicEnabled());
  writeMusicEnabled(next);
  if (music) {
    music.setEnabled(next);
    if (next) music.setMuted(state.muted);
  }
  if (next) initMusic();
  syncMusicUi();
});
bindClick('restartBtn', () => confirmRestart());
bindClick('weatherBtn', () => {
  if (state.offline && solo) {
    const wantStorm = state.weatherPhase !== 'storm';
    solo.front = manualV13(solo.front, solo.simSec, wantStorm, soloPlayer);
    climate = solo.front; applyWeatherState(solo.weatherAt(soloPlayer));
    ui.toast(wantStorm ? '离线演示 · ' + state.weatherLabel : '离线演示 · 降水结束');
    maybeSaveNow('天气切换');
  } else if (allowManualWeather) net.send({ t: 'weather', on: state.weatherPhase !== 'storm' });
});
$('labelBtn')?.addEventListener('click', () => {
  if (!world.labelGroup) return;
  world.labelGroup.visible = !world.labelGroup.visible;
  $('labelBtn').setAttribute('aria-pressed', String(world.labelGroup.visible));
});
$('nav')?.addEventListener('change', () => {
  syncNavUi($('nav').checked);
  trekGuide.markNavToggled();
});
$('mapNavToggle')?.addEventListener('change', () => {
  syncNavUi($('mapNavToggle').checked);
  trekGuide.markNavToggled();
  if (mapView.isOpen()) mapView.update(mapContext());
  ui.toast(state.nav ? '已开启导航辅助（小地图、罗盘与地标名）' : '已关闭导航辅助');
});
$('firstPersonToggle')?.addEventListener('change', () => {
  setFirstPerson($('firstPersonToggle').checked);
});
$('minimalHudToggle')?.addEventListener('change', () => {
  setMinimalHud($('minimalHudToggle').checked);
  ui.toast(state.minimalHud ? '已切至极简驴友界面（详细信息按 M 看轨迹仪或 J 开手记）' : '已切至完整仪表盘');
});
bindClick('trekGuideDismiss', () => {
  trekGuide.dismiss();
  if ($('trekGuideBar')) $('trekGuideBar').hidden = true;
  if ($('trekGuideToggle')) $('trekGuideToggle').checked = false;
  ui.toast('已关闭沉浸引导（可在 J 手记 → 设置重新开启）');
});
$('trekGuideToggle')?.addEventListener('change', () => {
  if ($('trekGuideToggle').checked) {
    trekGuide.restore();
    ui.toast('已重新开启沉浸情境引导');
  } else {
    trekGuide.dismiss();
    if ($('trekGuideBar')) $('trekGuideBar').hidden = true;
  }
});
bindClick('nav', () => {});

function confirmRestart() {
  if (!run) return;
  const resetTip = run.team && !run.result?.teamStatus
    ? '同伴还在山中。现在重开将离队并取消待结算的团队记录，确定继续？'
    : run.outcome ? '返回行前采购页开始新局？本次纪念卡可先保存为图片。' : '将放弃当前进度并返回行前采购页。确定重开？';
  if (!confirm(resetTip)) return;
  if (state.offline) {
    if (!run.outcome && !saves.discard(state.mode)) { ui.toast('无法清除旧档，已取消重开'); return; }
    exitToHome(run.outcome ? '上次行程已结束，纪念卡可在下方回看。' : '已放弃本局，请重新采购。');
  } else {
    action('resetRun', { confirm: true }, { force: true });
  }
}

// 结算页按钮
bindClick('finishAgain', () => {
  if (run?.outcome !== 'offRoute') return confirmRestart();
  if (run.team && !run.result?.teamStatus && !confirm('同伴还在山中。退出将取消待结算的团队记录，确定返回首页？')) return;
  if (!state.offline) return leaveRoom();
  if (savingDisabledReason && !maybeSaveNow('结局落盘').ok) {
    if (confirm('结局保存失败，可先取消并下载纪念卡。仍要退出本局吗？')) exitToHome('已退出本局，结局保存失败。');
    return;
  }
  exitToHome('已平安出山，可回看本次纪念卡。');
});
function spectateTarget() {
  const active = [...remotes.entries()].filter(([, r]) => !r.isBot && r.t.stage === 'active' && r.t.connected !== false);
  return active.find(([id]) => id === run?.teammate?.id) || active[0];
}
function leaveWatch() {
  if (previousView) Object.assign(state,previousView);
  previousView=null;
  spectatingId=null;state.spectating=false;
  $('watching').hidden=true;
}
function returnToReport() {
  if (!state.finished || !run?.outcome) return;
  leaveWatch();
  $('returnToReport').hidden = true;
  ui.showFinish(run,{ hasMate: !!spectateTarget() });
}
bindClick('returnToReport', returnToReport);
bindClick('finishMemorial', () => {
  const point = memorials.find(m => m.runId === run?.runId);
  if (!point) return ui.toast('本局纪念点尚未同步');
  $('finishOverlay').hidden = true;
  toggleMap(true);
  locateMemorial(point);
});
bindClick('finishClose', () => { $('finishOverlay').hidden = true; $('returnToReport').hidden = false; });
bindClick('cardBtn', () => { recordResult(); cardApi?.preview?.(); });
bindClick('spectateBtn', () => {
  const target = spectateTarget();
  if (!target) { ui.toast('当前没有可跟随的存活好友'); return; }
  previousView={dist:state.dist,yaw:state.yaw,pitch:state.pitch};
  spectatingId = target[0]; state.spectating = true;
  state.yaw=target[1].t.ry||0;state.pitch=.15;
  $('watching').hidden=false;
  $('watchName').textContent='观战 · '+target[1].t.name;
  $('watchStatus').textContent='';
  $('returnToReport').hidden = false;
  $('finishOverlay').hidden = true;
  state.dist = 4.2;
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
  if (!t) { ui.toast('112 游戏米内没有可背负的伤员'); return; }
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
  ui.toast('点击「集合」后点地图放置标记，组队后可标给队友看');
});

// 手记动态按钮委托
$('journal')?.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.invTransfer) {
    const t = selectedTarget(); if (!t) return;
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
  } else if (b.dataset.jact === 'water') {
    const points = [...(run?.waterSources || [])].sort((a,b) => distance(a,state.pos)-distance(b,state.pos));
    const ws = points[0];
    if (!ws) { ui.toast('未找到水源信息'); return; }
    const next = points.filter(w => w.s > ws.s && !w.dry && w.remainingHalf > 0 &&
      (w.kind !== 'snow' || run.derived.stove && run.derived.fuelUnits > 0)).sort((a,b) => a.s-b.s)[0];
    const offer=waterOffer(ws,run.derived);
    ui.toast(`最近水源：${ws.name}（${Math.round(distance(ws,state.pos)*ALT_SCALE)} 游戏米）· ${offer.reason || ws.condition} · 余 ${ws.remainingHalf} 次 · 前方：${next?.name || '山脚值守站'}`, 7000);
    if (withinReach(state.pos, ws) && offer.servings && confirm(`在「${ws.name}」补充水瓶？`))
      action('fillWater', { sourceId: ws.id }, { force: true });
  } else if (b.dataset.jact === 'forecast') {
    if (!$('outlook').hidden) { $('outlook').hidden=true; return; }
    const points = WAYPOINTS.filter(w => ['camp', 'peak', 'lake', 'exit'].includes(w.kind));
    const nowSim = run?.simSec || 0;
    const txt = points.map((w) => {
      const front = climate || v13Front(1, state.mode);
      const s = sampleV13(front, nowSim + 120, w);
      const sky = s.sky || mountainSky(front.seed, nowSim + 120, {...w, y:heightAt(w.x,w.z)}, frontCover(s.phase,s.remainSec));
      const wx = s.phase === 'sunny' ? sky.label : s.phase === 'warning' ? (s.precip?.label || '天气') + '预警' : (s.precip?.label || '风雪') + ' · 风力增强';
      const detail = s.wind ? ' · ' + weatherReading(s) : '';
      return `${w.name}：${wx}${detail}（天气阶段约剩 ${s.remainSec} 秒）`;
    }).join('\n');
    const here = world.weather.sample;
    const current = here ? here.month + ' 月 · ' + (here.on ? here.precip.label : here.sky.label) + ' · ' + weatherReading(here) +
      '\n相对湿度 ' + here.humidity + '% · 气压 ' + here.pressure + ' hPa · 云底 ' + here.cloudBase + ' m\n' +
      '阵风 ' + here.wind.gust.toFixed(1) + ' m/s' + (here.on ? ' · 降水强度 ' + here.rainRate.toFixed(1) + ' mm/h' : '') +
      ' · 地表' + (here.ground.ice > .15 ? '结冰' : here.ground.snow >= .12 ? '积雪' : here.ground.wet > .12 ? '潮湿' : '干燥') + '\n\n' : '';
    $('outlook').hidden = false;
    $('outlook').textContent = current + '120 秒后各地天气（剩余时间从预报时刻起算）\n' + txt;
  } else if (b.dataset.jact === 'wait') {
    action('help', { text: '在营地等队友' }, { force: true });
  }
});

bindClick('interact', () => doInteractF());
bindClick('reportHome', reportHome);
function reportHome() {
  if (!run || state.finished || state.downed || state.disconnected) return;
  const outcome = stationOutcome(run.progress, state.pos);
  if (!outcome) return;
  if (run.carryingId || run.tentId || run.task || run.evac || run.pit || localActor.sliding || localActor.fallLeft > 0) {
    ui.toast('请先放下同伴、离开帐篷或结束当前动作');
    return;
  }
  if (outcome === 'offRoute') {
    releaseInputs();
    if (!confirm('主线里程碑还没集齐。现在报平安会结束本局，解锁隐藏结局，成绩不计入穿越名录。确定报平安吗？取消可折返补点。')) return;
    action('finish', { confirmOffRoute: true });
    return;
  }
  action('finish', {}, { force: true });
}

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
    leaveRoom();
  }
});

function leaveRoom() {
  try { sessionStorage.removeItem('aotai-v14-resume'); } catch {}
  resumeInfo.token = null;
  net.send({ t: 'leave', runId: run?.runId ?? null });
  exitToHome('已主动离开联机房间，本机恢复凭据已清除。');
}

function exitToHome(note = '') {
  net.close();
  closeAllSessions();
  freshResetUi();
  $('joinStatus').textContent = note || '已保存并返回准备页。';
}
function closeAllSessions() {
  finishArrival();
  arrival?.reset();
  setPanorama(false);
  setMoreTools(false);
  audioSys?.setMuted(true);
  releaseInputs();
  mapView.close();
  ui.closeModals();
  tracking = null;
  $('buddyBadge').hidden = true;
  leaveWatch();
  state.joined = state.offline = state.disconnected = false;
  state.steady = false;
  $('steadyBtn')?.setAttribute('aria-pressed', 'false');
  $('incidentNote').hidden = true;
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
  for (const g of tentModels.values()) sceneRemoveDisposeGroup(g);
  tentModels.clear();
  for (const m of dropModels.values()) dropLayer.remove(m);
  dropModels.clear();
  trailSigns.clear();
  personalMemorials = [];
  renderMemorials([]);
  spectatorTime = null;
  framePrev = 0;
  diagnostics.pause();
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
    triggerHikerItemAction(self, 'cairn');
    fpRig.triggerAction('cairn');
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
    !$('radialOverlay')?.hidden || !$('pauseOverlay')?.hidden ||
    document.activeElement === $('chatInput');
}

function setRadialOpen(open) {
  const el = $('radialOverlay');
  if (!el) return;
  const next = !!open && state.joined && !state.finished && !state.spectating;
  el.hidden = !next;
  if (next) {
    exitPointerLock();
    keys.clear();
    if ($('radialTitle')) $('radialTitle').textContent = '生存行动';
    if ($('radialSub')) $('radialSub').textContent = '点选或按 Tab 关闭';
  }
}

function syncPauseToggles() {
  if ($('pauseViewBtn')) $('pauseViewBtn').textContent = state.firstPerson ? '第一人称' : '第三人称';
  if ($('pauseHudBtn')) $('pauseHudBtn').textContent = state.minimalHud ? '开启' : '详细';
  if ($('pauseLabelBtn')) $('pauseLabelBtn').textContent = world.labelGroup?.visible ? '开启' : '关闭';
  if ($('pauseMuteBtn')) $('pauseMuteBtn').textContent = $('muteBtn')?.getAttribute('aria-pressed') === 'true' ? '静音' : '开启';
  if ($('pauseMusicBtn')) $('pauseMusicBtn').textContent = (music ? music.enabled : readMusicEnabled()) ? '开启' : '关闭';
  if ($('pauseFlyRow')) $('pauseFlyRow').hidden = !flyTestEnabled || !state.offline;
}

function setPauseOpen(open) {
  const el = $('pauseOverlay');
  if (!el) return;
  const next = !!open && state.joined;
  el.hidden = !next;
  if (next) {
    exitPointerLock();
    keys.clear();
    syncPauseToggles();
  }
}

// 绑定 Tab 辐射生存轮盘（6 节点环排）与 Esc 暂停菜单
{
  const wheelNodes = document.querySelectorAll('#radialWheel .radial-node');
  const radius = 144;
  wheelNodes.forEach((btn, idx) => {
    const ang = (idx / wheelNodes.length) * Math.PI * 2 - Math.PI / 2;
    const tx = Math.cos(ang) * radius;
    const ty = Math.sin(ang) * radius;
    btn.style.setProperty('--tx', tx.toFixed(1) + 'px');
    btn.style.setProperty('--ty', ty.toFixed(1) + 'px');
    btn.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
    btn.addEventListener('mouseenter', () => {
      if ($('radialTitle')) $('radialTitle').textContent = btn.dataset.title || '生存行动';
      if ($('radialSub')) $('radialSub').textContent = btn.dataset.sub || '';
    });
  });
  $('radialOverlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'radialOverlay') { setRadialOpen(false); return; }
    const btn = e.target.closest('[data-radial]');
    if (!btn) return;
    const act = btn.dataset.radial;
    setRadialOpen(false);
    if (act === 'camp') $('campBtn')?.click();
    else if (act === 'water') $('supplyBtn')?.click();
    else if (act === 'eat') $('eatBtn')?.click();
    else if (act === 'lamp') $('lampBtn')?.click();
    else if (act === 'cairn') $('cairnBtn')?.click();
    else if (act === 'map') { handheld.setOpen(false); toggleMap(); }
    else if (act === 'steady') $('steadyBtn')?.click();
    else if (act === 'help') $('helpBtn')?.click();
    else if (act === 'journal') openJournal('summary');
    else if (act === 'gps') handheld.toggle();
  });
  $('wheelTopBtn')?.addEventListener('click', () => setRadialOpen($('radialOverlay')?.hidden));
  $('pauseTopBtn')?.addEventListener('click', () => setPauseOpen($('pauseOverlay')?.hidden));
  $('pauseOverlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'pauseOverlay') { setPauseOpen(false); return; }
    const btn = e.target.closest('[data-pause]');
    if (!btn) return;
    const act = btn.dataset.pause;
    if (act === 'resume') setPauseOpen(false);
    else if (act === 'journal') { setPauseOpen(false); openJournal('summary'); }
    else if (act === 'map') { setPauseOpen(false); handheld.setOpen(false); toggleMap(); }
    else if (act === 'registry') { setPauseOpen(false); ui.setRegistryOpen(true); }
    else if (act === 'guide') { setPauseOpen(false); ui.setGuideOpen(true); }
    else if (act === 'view') { setFirstPerson(!state.firstPerson); syncPauseToggles(); }
    else if (act === 'hud') { setMinimalHud(!state.minimalHud); syncPauseToggles(); }
    else if (act === 'label') { $('labelBtn')?.click(); syncPauseToggles(); }
    else if (act === 'mute') { $('muteBtn')?.click(); syncPauseToggles(); }
    else if (act === 'music') { $('musicBtn')?.click(); syncPauseToggles(); }
    else if (act === 'fly') { if (!flyTestEnabled) return; setPauseOpen(false); setFlyMode(!fly.active); }
    else if (act === 'restart') { setPauseOpen(false); $('restartBtn')?.click(); }
    else if (act === 'saveExit') { setPauseOpen(false); $('saveExitBtn')?.click(); }
  });
}

function canShareFood(node) {
  if (!legacyStory || legacyStory.done || legacyStory.walking || !run?.derived?.food ||
      !['npc', 'light'].includes(legacyStory.kind)) return false;
  const range = distance(legacyStory, state.pos);
  return withinReach(state.pos, legacyStory) && (!node || node.investigated || range <= node.distance);
}

let lockedCoopId = null;
let dismissedInviteId = null;
let lastCoopQuickKey = '';
let coopQuickHandlers = { primary: null, secondary: null };

function nearestCampIndexFor(pos) {
  let best = 0, bestD = Infinity;
  camps.forEach((c, i) => { const d = distance(c, pos); if (d < bestD) { bestD = d; best = i; } });
  return best;
}

function nearbyCoopCandidates(predicate, maxDist = 12) {
  const list = [];
  const fx = Math.sin(state.yaw), fz = Math.cos(state.yaw);
  for (const [id, r] of remotes) {
    if (r.isBot || !r.t || r.t.connected === false || r.t.stage !== 'active' || r.t.outcome || r.t.down) continue;
    const dx = r.t.x - state.pos.x, dz = r.t.z - state.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > maxDist) continue;
    if (predicate && !predicate(r.t, d)) continue;
    const dot = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
    list.push({ id, r, d, score: d - dot * 3.5 });
  }
  list.sort((a, b) => a.score - b.score || a.id - b.id);
  return list;
}

function pickLockedCandidate(list) {
  if (!list.length) return null;
  if (lockedCoopId != null) {
    const found = list.find((c) => c.id === lockedCoopId);
    if (found) return found;
  }
  lockedCoopId = list[0].id;
  return list[0];
}

function cycleCoopTarget() {
  const builds = nearbyCoopCandidates((t) => t.buildTask && !t.buildTask.assistBy, 12);
  const pool = builds.length > 1 ? builds : nearbyCoopCandidates((t) => !t.tentId, 12);
  if (pool.length < 2) return;
  const idx = pool.findIndex((c) => c.id === lockedCoopId);
  lockedCoopId = pool[(idx + 1) % pool.length].id;
  const picked = pool[(idx + 1) % pool.length];
  ui.toast(`已锁定同行者：${picked.r.t.name}`, 1400);
}
bindClick('targetSwitchBtn', cycleCoopTarget);

// Use the same priority order for the prompt, F and the touch button.
function interactionTarget() {
  if (!run || state.downed || state.finished || state.disconnected || run.evac) return null;
  if (run.pit) return { k:'struggle', label:'挣脱雪坑 · 体力 −14 · 约剩 ' + Math.ceil(run.pit.remainingSec*4) + ' 秒', urgent:true };
  const dn = findNearbyDowned();
  if (dn) return { k:'rescue', label:`救援 ${dn.name} · 急救包 ×1`, urgent:true, dn,
    args:{ targetId:dn.id, targetRun:dn.runId, downId:dn.downId } };
  const partner = run.ropePartner && remotes.get(run.ropePartner)?.t;
  if (partner?.activity === 'trapped' && partner.connected !== false && distance(partner, state.pos) <= 18) {
    return { k:'ropePull', label:`用协作绳拉出 ${partner.name}`, urgent:true,
      args:{ targetId:run.ropePartner, targetRun:partner.runId } };
  }
  if (run.assistingId) {
    const host = remotes.get(run.assistingId)?.t;
    const rem = host?.buildTask ? ` · 剩 ${Math.ceil(host.buildTask.remainingSec)} 秒` : '';
    return { k:'cancelAction', label:`正在帮 ${host?.name || '同伴'} 搭帐${rem}（按 F 取消）` };
  }
  if (run.task || run.tentId) return null;
  const outcome = stationOutcome(run.progress, state.pos);
  if (outcome) return { k: 'finish', outcome };
  if (!state.offline) {
    // Injured or exhausted teammates get the quickest help path first.
    const needy = nearbyCoopCandidates((t) => !t.tentId && !t.down && (t.injured || t.exhausted) &&
      !run.linked && !run.carryingId && !t.linked && !t.carryingId, 12);
    const needyPick = pickLockedCandidate(needy);
    if (needyPick) {
      const t = needyPick.r.t;
      return { k:'link', label:`邀 ${t.name} 搀扶同行`, coopCount: needy.length,
        args:{ targetId:needyPick.id, targetRun:t.runId } };
    }
    const builders = nearbyCoopCandidates((t) => t.buildTask && !t.buildTask.assistBy, 12);
    const chosen = pickLockedCandidate(builders);
    if (chosen) {
      const rem = Math.ceil(chosen.r.t.buildTask.remainingSec || 3);
      return { k:'assistBuild', label:`帮 ${chosen.r.t.name} 搭帐 · 剩 ${rem} 秒`, coopCount: builders.length,
        args:{ targetId:chosen.id, targetRun:chosen.r.t.runId } };
    }
  }
  const drop = (run.allDrops || []).find(d => d.ownerId === state.id && d.runId === run.runId && distance(d,state.pos) < 8);
  if (drop) return { k:'pickup', label:'拾回 ' + (ITEMS[drop.itemId]?.name || '放下的物品'), args:{ dropId:drop.id } };
  const node = findNearbyNarrative();
  const hungry = [...remotes.values()].find(r => r.isBot && r.t.activity === 'hungry' && withinReach(state.pos,r.t));
  if (hungry && run.derived.food && (!node || node.investigated || distance(state.pos,hungry.t) <= node.distance))
    return { k:'shareFood', label:'分给' + hungry.t.name + ' 1 份压缩食品', args:{ hikerId:hungry.t.id, since:hungry.t.since } };
  if (canShareFood(node))
    return { k:'legacyInteract', label:titles[legacyStory.kind], args:{ storyId:legacyStory.id } };
  if (node && !node.investigated) return { k:'investigate', label:'调查 · ' + node.title, args:{ nodeId:node.id } };
  for (const r of remotes.values()) {
    if (r.isBot && r.t.offerTo === state.id && withinReach(state.pos, r.t))
      return { k:'acceptFood', label:'收下' + r.t.name + '的干粮', args:{ hikerId:r.t.id, since:r.t.since } };
  }
  const ws = run.waterSources?.find(w => withinReach(state.pos,w) && !w.dry && w.remainingHalf > 0);
  const offer = ws && waterOffer(ws,run.derived);
  if (offer?.servings) {
    const label = ws.kind === 'snow' ? '融雪 · 1 格气换 2 次饮水' : '补水 · 可装 ' + offer.servings + ' 次';
    return { k:'fillWater', label:ws.name + ' · ' + label, args:{ sourceId:ws.id } };
  }
  if (node && !run.journal?.memorialized?.includes(node.id))
    return { k:'leaveMemorial', label:'留下纪念 · ' + node.title, args:{ nodeId:node.id } };
  if (!state.offline) {
    const peers = nearbyCoopCandidates((t) => !t.tentId, 12);
    const chosen = pickLockedCandidate(peers);
    if (chosen) {
      const t = chosen.r.t;
      const call = (run.activeHelpCalls || []).find((c) => c.fromId === chosen.id);
      if (call && !call.myReply) {
        return { k:'replyHelp', label:`回应 ${t.name}：「我回来接你」`, coopCount: peers.length,
          args:{ callId:call.callId, replyKind:'coming' } };
      }
      if (!run.team && !t.team) {
        return { k:'team', label:`邀 ${t.name} 组队同行`, coopCount: peers.length,
          args:{ targetId:chosen.id, targetRun:t.runId } };
      }
      const food = (run.inventory || []).find((i) => i.id === 'food' && i.qty > 0);
      if (food) {
        return { k:'transfer', label:`递 1 份干粮给 ${t.name}`, coopCount: peers.length,
          args:{ targetId:chosen.id, targetRun:t.runId, uid:food.uid, qty:1 } };
      }
    }
  }
  return null;
}

function updateCoopQuickBar(s) {
  const bar = $('coopQuickBar'), textEl = $('coopQuickText'), actEl = $('coopQuickActions');
  if (!bar || !textEl || !actEl) return;
  if (!s || state.offline || state.finished || state.downed || state.disconnected || mapView.isOpen() || document.body.classList.contains('panorama')) {
    bar.hidden = true; coopQuickHandlers = { primary: null, secondary: null }; lastCoopQuickKey = '';
    return;
  }
  const simNow = visualTime();
  const rawInv = s.invite;
  const inv = rawInv && Number.isFinite(rawInv.untilSim) && rawInv.untilSim > simNow ? rawInv : null;
  if (!inv) dismissedInviteId = null;
  const showInv = inv && inv.id !== dismissedInviteId;
  const calls = (s.activeHelpCalls || []).filter((c) => c.untilSim > simNow);
  const activeCall = calls.find((c) => !c.myReply) || calls[0] || null;
  const reply = (s.helpReplies || []).find((r) => r.untilSim > simNow) || null;
  const isTouch = document.body.classList.contains('touch-mode') || matchMedia('(pointer: coarse)').matches;

  if (showInv) {
    const labelMap = { team: '组队同行', link: '搀扶同行', rope: '系协作绳', tent: '进入同帐', transfer: `接收 ${inv.itemName}` };
    const sec = Math.max(0, Math.ceil((inv.untilSim || 0) - simNow));
    const msg = `${inv.fromName || '同伴'} 邀你${labelMap[inv.type] || inv.type}（${sec}s）`;
    const key = `inv:${inv.id}:${inv.type}:${isTouch}`;
    textEl.textContent = msg;
    bar.hidden = false;
    if (lastCoopQuickKey !== key) {
      lastCoopQuickKey = key;
      actEl.replaceChildren();
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button'; acceptBtn.className = 'primary';
      acceptBtn.textContent = (inv.type === 'tent' ? '进帐' : '接受') + (isTouch ? '' : ' (Y)');
      const doAccept = () => action('accept', { inviteId: inv.id }, { force: true });
      acceptBtn.onclick = doAccept;
      actEl.appendChild(acceptBtn);
      const laterBtn = document.createElement('button');
      laterBtn.type = 'button'; laterBtn.className = 'dismiss'; laterBtn.textContent = '稍后';
      laterBtn.title = '先收起，20 秒内仍可在手记回应';
      laterBtn.setAttribute('aria-label', '稍后处理邀请');
      laterBtn.onclick = () => { dismissedInviteId = inv.id; updateCoopQuickBar(run); ui.toast('已收起邀请，20 秒内仍可在手记回应', 2200); };
      actEl.appendChild(laterBtn);
      const rejBtn = document.createElement('button');
      rejBtn.type = 'button'; rejBtn.textContent = '婉拒' + (isTouch ? '' : ' (N)');
      const doReject = () => action('reject', { inviteId: inv.id }, { force: true });
      rejBtn.onclick = doReject;
      actEl.appendChild(rejBtn);
      coopQuickHandlers = { primary: doAccept, secondary: doReject };
    }
    return;
  }

  if (activeCall) {
    const campIdx = nearestCampIndexFor(state.pos);
    const campName = camps[campIdx]?.name || '营地';
    const doneTag = activeCall.myReply ? ` · 已回：${activeCall.myReply.replyKind === 'coming' ? '回来接你' : activeCall.myReply.campName + '等'}` : '';
    const msg = `${activeCall.fromName}：「${activeCall.text}」${doneTag}`;
    const key = `call:${activeCall.callId}:${campIdx}:${activeCall.myReply?.replyKind || ''}:${isTouch}`;
    textEl.textContent = msg;
    bar.hidden = false;
    if (lastCoopQuickKey !== key) {
      lastCoopQuickKey = key;
      actEl.replaceChildren();
      const comeBtn = document.createElement('button');
      comeBtn.type = 'button'; comeBtn.className = 'primary';
      comeBtn.textContent = '我回来接你' + (isTouch ? '' : ' (Y)');
      const doCome = () => { if (self) self.waveLeft = 1.0; action('replyHelp', { callId: activeCall.callId, replyKind: 'coming' }, { force: true }); };
      comeBtn.onclick = doCome;
      const campBtn = document.createElement('button');
      campBtn.type = 'button';
      campBtn.textContent = `在${campName}等` + (isTouch ? '' : ' (N)');
      const doCamp = () => { if (self) self.waveLeft = 1.0; action('replyHelp', { callId: activeCall.callId, replyKind: 'camp', campIndex: campIdx }, { force: true }); };
      campBtn.onclick = doCamp;
      actEl.append(comeBtn, campBtn);
      coopQuickHandlers = { primary: doCome, secondary: doCamp };
    }
    return;
  }

  if (reply) {
    const msg = reply.replyKind === 'coming'
      ? `${reply.fromName}：正在回来接你`
      : `${reply.fromName}：在 ${reply.campName || '营地'} 等你`;
    const key = `reply:${reply.callId}:${reply.fromId}:${reply.replyKind}:${reply.campName || ''}`;
    textEl.textContent = msg;
    bar.hidden = false;
    if (lastCoopQuickKey !== key) {
      lastCoopQuickKey = key;
      actEl.replaceChildren();
      coopQuickHandlers = { primary: null, secondary: null };
    }
    return;
  }

  bar.hidden = true;
  coopQuickHandlers = { primary: null, secondary: null };
  lastCoopQuickKey = '';
}

function doInteractF() {
  const target = interactionTarget();
  if (!target) {
    if (run?.stage === 'active') ui.toast(run.tentId ? '打开营地面板管理帐篷' : '靠近水源、遗物、落下的物品或求救的同伴再试', 2400);
    return;
  }
  if (target.k === 'finish') { reportHome(); return; }
  if (target.k === 'leaveMemorial' && !confirm('该线索已记入手记。要安静地留下纪念吗？')) return;
  action(target.k, target.args);
}

function findNearbyDowned() {
  let best = null, bd = 14;
  for (const [id, r] of remotes) {
    if (r.isBot || !r.t.down || r.t.connected === false || r.t.activity==='evacuating') continue;
    const d = Math.hypot(r.t.x - state.pos.x, r.t.z - state.pos.z);
    if (d < bd) { bd = d; best = { id, name: r.t.name, downId: r.t.down.id, runId: r.t.runId, distance: d }; }
  }
  return best;
}
function findNearbyNarrative() {
  const best = nearNarrativeNode(state.pos);
  if (!best) return null;
  return { id: best.id, title: best.title || best.label, investigated: (run?.journal?.clues || []).includes(best.id), distance: distance(best, state.pos) };
}

function toggleSteady() {
  if (state.downed) return;
  state.steady = !state.steady;
  trekGuide.markSurvivalAction();
  if (state.steady) { keys.delete('shift'); state.touchSprint = false; }
  $('steadyBtn')?.setAttribute('aria-pressed', String(state.steady));
  ui.toast(state.steady ? '稳步模式：抓地与抗风增强' : '恢复正常步速', 1500);
}

addEventListener('keydown', (e) => {
  if (arriving) {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (!e.repeat && ['Escape', ' ', 'Enter'].includes(e.key)) finishArrival();
    return;
  }
  // The map's document-level handler consumes Escape, arrows, Home, 0 and zoom
  // before they reach this window listener. Respect native browser shortcuts.
  if (e.key === 'Alt') {
    if (state.joined && !isTypingTarget(e)) {
      e.preventDefault();
      if (!e.repeat) {
        if (isPointerLocked()) {
          altSolo = false;
          exitPointerLock();
        } else if (canLockPointer()) {
          altSolo = true;
        }
      }
    }
    return;
  }
  if (e.altKey) altSolo = false;
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e)) return;
  if (e.code === 'Backquote' && !e.repeat && state.joined) {
    if (isPointerLocked()) { e.preventDefault(); exitPointerLock(); return; }
    if (canLockPointer()) { e.preventDefault(); requestPointerLock(false); return; }
  }
  const k = e.key.toLowerCase();
  if (!$('joinOverlay').hidden) {
    if (e.key === 'Escape') {
      if ($('joinOverlay').dataset.prepStage === 'gear') {
        setPrepStage('title');
        return;
      }
      ui.closeModals();
    }
    return;
  }
  if (mapView?.isOpen()) {
    if (k === 'm' && !e.repeat) { e.preventDefault(); mapView.close(); }
    return;
  }
  if ($('fitting').open || $('keepsake').open) return;
  if (e.key === 'Escape') {
    if ($('journal').open || $('campDialog').open) return; // Native dialog cancel.
    if (!$('radialOverlay')?.hidden) { setRadialOpen(false); return; }
    if (!$('pauseOverlay')?.hidden) { setPauseOpen(false); return; }
    if (handheld.isOpen()) { handheld.setOpen(false); return; }
    if (!$('tentPropMenu')?.hidden) { closeTentPropMenu(); return; }
    if (!$('helpPhraseMenu')?.hidden) { closeHelpPhraseMenu(); return; }
    if (!$('roomRosterPopover')?.hidden) { ui.setRosterOpen(false); return; }
    if (!$('registryModal').hidden || !$('guideModal').hidden) { ui.closeModals(); return; }
    if (fly.active) { setFlyMode(false); return; }
    if (document.body.classList.contains('panorama')) { setPanorama(false); return; }
    if (state.finished && $('finishOverlay').hidden) { returnToReport(); return; }
    if (state.joined && !state.finished && !state.downed) { setPauseOpen(true); return; }
    return;
  }
  if (anyOverlayBlocking()) {
    if (!e.repeat && k === '?' && !$('guideModal').hidden) ui.setGuideOpen(false);
    if (!e.repeat && e.key === 'Tab') {
      if (!$('radialOverlay')?.hidden) { e.preventDefault(); setRadialOpen(false); }
      else if (!$('registryModal').hidden) { e.preventDefault(); ui.setRegistryOpen(false); }
    }
    return;
  }
  if (state.spectating) return;
  if (state.downed || run?.evac) {
    if (!e.repeat && !run?.evac && k === ' ' && state.mode === 'roam') { e.preventDefault(); action('return', { downId: run?.down?.id }, { force: true }); }
    return;
  }
  if (e.repeat) return;
  if (state.finished && k !== 'p') return;
  if (e.key === 'Tab') { e.preventDefault(); setRadialOpen($('radialOverlay')?.hidden); return; }
  if (k === '?') { if ($('guideModal')?.hidden) exitPointerLock(); ui.setGuideOpen($('guideModal')?.hidden); return; }
  if (k === 'j') { openJournal('summary'); return; }
  if (k === 't') { e.preventDefault(); setFirstPerson(!state.firstPerson); return; }
  if (k === 'm') {
    e.preventDefault();
    if (e.shiftKey) { handheld.setOpen(false); toggleMap(); }
    else if (state.insideTent) toggleMap();
    else handheld.toggle();
    return;
  }
  if (k === 'o') {
    if (!flyTestEnabled) return;
    e.preventDefault();
    if (!state.offline) { ui.toast('飞天巡览仅限离线模式使用'); return; }
    setFlyMode(!fly.active);
    return;
  }
  if (fly.active) {
    if (k === 'p') { setPanorama(!document.body.classList.contains('panorama')); return; }
    if (k === '[') { fly.speed = clamp(fly.speed * 0.72, 10, 420); return; }
    if (k === ']') { fly.speed = clamp(fly.speed * 1.38, 10, 420); return; }
    if (['w', 'a', 's', 'd', 'e', 'c', 'x', 'shift', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      keys.add(k);
      e.preventDefault();
    }
    return;
  }
  if (k === 'q') {
    qPressed = true;
    helpHoldOpened = false;
    clearTimeout(helpHoldTimer);
    helpHoldTimer = setTimeout(() => { helpHoldOpened = true; exitPointerLock(); openHelpPhraseMenu(); }, 260);
    return;
  }
  if (!$('helpPhraseMenu')?.hidden && ['1', '2', '3', '4', '5'].includes(k)) {
    const kinds = ['wait', 'follow', 'needFood', 'danger', 'route'];
    sendHelpPhrase(kinds[Number(k) - 1]);
    return;
  }
  if (k === 'y' && coopQuickHandlers.primary) { coopQuickHandlers.primary(); return; }
  if (k === 'n' && coopQuickHandlers.secondary) { coopQuickHandlers.secondary(); return; }
  if (k === ']') { cycleCoopTarget(); return; }
  if (k === 'v') { toggleSteady(); return; }
  if (k === 'c') { if (!e.repeat) toggleCampAction(); return; }
  if (k === 'g') { action('drink', {}, { force: true }); return; }
  if (k === 'h') { if (run?.derived?.lamp) action('toggleLamp', {}, { force: true }); else ui.toast('未购买头灯'); return; }
  if (k === 'b') { placeCairn(); return; }
  if (k === 'l') { $('labelBtn')?.click(); return; }
  if (k === 'f') { if (!e.repeat) doInteractF(); return; }
  if (k === 'r') { action('recoverPosition', {}, { force: true }); return; }
  if (k === 'k') { confirmRestart(); return; }
  if (k === 'p') { setPanorama(!document.body.classList.contains('panorama')); return; }
  if (e.key === 'Enter') { e.preventDefault(); exitPointerLock(); ui.openChat(); return; }
  if (['w', 'a', 's', 'd', 'shift', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    if (k === ' ' && state.mode !== 'roam') state.jumpPressed = true;
    else keys.add(k);
    e.preventDefault();
  }
});
addEventListener('keyup', (e) => {
  if (e.key === 'Alt') {
    const shouldLock = altSolo;
    altSolo = false;
    if (state.joined && !isTypingTarget(e)) e.preventDefault();
    if (shouldLock && !document.hidden && document.hasFocus() && canLockPointer()) {
      requestPointerLock(true);
    }
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'q' && qPressed) {
    qPressed = false;
    clearTimeout(helpHoldTimer);
    if (!helpHoldOpened && !anyOverlayBlocking() && !isTypingTarget(e) && !state.downed && !state.finished && run?.stage === 'active') {
      sendHelpPhrase('wait');
    }
    helpHoldOpened = false;
  }
  keys.delete(k);
});
addEventListener('blur',releaseInputs);
function pauseOffline() {
  if (state.offline && solo && run && saveDirty && !run.outcome) maybeSaveNow('离开页面');
}
function shouldGuardUnload() {
  return !intentionalUnload && state.joined && !state.finished && !run?.outcome;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseInputs(); pauseOffline(); audioSys?.setMuted(true);
    updateSelfTalk(null);
    music?.setPaused(true);
  }
  else {
    if (state.offline && solo) solo.lastWall = Date.now();
    music?.setPaused(false);
    if (!state.joined) initMusic();
  }
});
addEventListener('pagehide', pauseOffline);
addEventListener('beforeunload', (e) => {
  pauseOffline();
  if (!shouldGuardUnload()) return;
  e.preventDefault();
  e.returnValue = '';
});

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
  jumpBtn?.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; state.jumpPressed = true; e.preventDefault(); });
  const sprintBtn = $('btnSprint');
  let sprintId = null;
  sprintBtn?.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' || sprintId !== null) return; sprintId = e.pointerId; state.touchSprint = true; e.preventDefault(); });
  const endSprint = (e) => { if (e.pointerId !== sprintId) return; sprintId = null; state.touchSprint = false; };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) { sprintBtn?.addEventListener(ev, endSprint); addEventListener(ev, endSprint); }
}
detectTouchMode(); initTouchControls();

const cv = renderer.domElement;
let pointerLockLastExit = 0, pointerLockErrorAt = 0, pointerLockFromAlt = false;
let rightClickTipAt = 0;

function isPointerLocked() { return document.pointerLockElement === cv; }
function canLockPointer() {
  return state.joined && !state.spectating && !anyOverlayBlocking()
    && !document.body.classList.contains('touch-mode')
    && !!$('joinOverlay')?.hidden && !!$('collapseOverlay')?.hidden;
}
function syncPointerLockUi() {
  const locked = isPointerLocked();
  const prev = state.pointerLocked;
  state.pointerLocked = locked;
  document.body.classList.toggle('pointer-locked', locked);
  if ($('lookLockBadge')) $('lookLockBadge').hidden = !locked;
  if (locked && !prev) {
    dragId = null;
    ui.toast('已锁定视角：直接移动鼠标转向，按 Alt / ` / Esc 释放光标', 2800);
  } else if (!locked && prev) {
    pointerLockLastExit = Date.now();
  }
}
function exitPointerLock() {
  if (document.pointerLockElement) {
    try { document.exitPointerLock?.(); } catch {}
  }
}
function notifyPointerLockError(fromAlt) {
  const now = Date.now();
  if (isPointerLocked() || now - pointerLockErrorAt < 800) return;
  pointerLockErrorAt = now;
  const cooling = now - pointerLockLastExit < 1400;
  ui.toast(
    cooling ? '刚释放光标，请稍候 1 秒再按 Alt 或 ` 重新锁定'
      : fromAlt ? '浏览器拦截了 Alt 锁定，请按 `（Tab 上方）锁定或左键拖动转向'
      : '无法锁定鼠标视角，请按住鼠标左键拖动转向',
    3800,
  );
}
function requestPointerLock(fromAlt = false) {
  if (!canLockPointer()) return false;
  if (isPointerLocked()) return true;
  if (typeof cv.requestPointerLock !== 'function') {
    ui.toast('当前浏览器不支持锁定视角，请按住鼠标左键拖动转向');
    return false;
  }
  dragId = null;
  pointerLockFromAlt = fromAlt;
  try {
    const res = cv.requestPointerLock();
    if (res && typeof res.catch === 'function') {
      res.catch(() => notifyPointerLockError(fromAlt));
    }
    return true;
  } catch {
    notifyPointerLockError(fromAlt);
    return false;
  }
}
function allowNativeContextMenu(target) {
  return !!target?.closest?.('input, textarea, select, [contenteditable="true"], a[href]');
}
function tipRightClick() {
  const now = Date.now();
  if (now - rightClickTipAt < 45000) return;
  rightClickTipAt = now;
  ui.toast('请按住鼠标左键拖动，或按 Alt / ` 锁定视角自由转向（避免右键触发浏览器手势误退）', 4600);
}

document.addEventListener('pointerlockchange', syncPointerLockUi);
document.addEventListener('pointerlockerror', () => notifyPointerLockError(pointerLockFromAlt));
document.addEventListener('mousemove', (e) => {
  if (!isPointerLocked() || !state.joined || state.spectating || anyOverlayBlocking()) return;
  const dx = clamp(Number(e.movementX) || 0, -240, 240);
  const dy = clamp(Number(e.movementY) || 0, -240, 240);
  if (!dx && !dy) return;
  if (fly.active) {
    fly.yaw -= dx * 0.0032;
    fly.pitch = clamp(fly.pitch + dy * 0.0026, -1.42, 1.42);
    return;
  }
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) trekGuide.markCameraTurned();
  state.yaw -= dx * 0.0032;
  const minP = isOutdoorFirstPerson() ? -0.92 : -0.25;
  const maxP = isOutdoorFirstPerson() ? 1.40 : 1.15;
  state.pitch = clamp(state.pitch + dy * 0.0026, minP, maxP);
});
let downX = 0, downY = 0, dragMoved = 0;
cv.addEventListener('pointerdown', (e) => {
  if (!state.joined) return;
  if (e.pointerType === 'mouse' && e.button !== 0) {
    e.preventDefault();
    if (e.button === 2 && !isPointerLocked()) tipRightClick();
    return;
  }
  if (isPointerLocked() || dragId !== null) return;
  dragId = e.pointerId; px = downX = e.clientX; py = downY = e.clientY; dragMoved = 0;
  try { cv.setPointerCapture(e.pointerId); } catch {}
});
cv.addEventListener('pointermove', (e) => {
  const tentMode = isTentInteriorActive();
  if (tentMode && dragId === null && e.pointerType === 'mouse') {
    const hit = tentInterior.pick(e.clientX, e.clientY);
    const info = hit ? tentPropHoverText(hit.key) : null;
    tentInterior.setHoverHighlight(info && $('tentPropMenu')?.hidden ? hit.key : null);
    const tip = $('tentInteriorTip');
    if (tip) {
      if (info && $('tentPropMenu')?.hidden) {
        tip.innerHTML = `<strong>${uiEscape(info.title)}</strong>${info.sub ? `<small>${uiEscape(info.sub)}</small>` : ''}`;
        tip.hidden = false;
        tip.style.left = clamp(e.clientX, 12, window.innerWidth - 270) + 'px';
        tip.style.top = clamp(e.clientY, 24, window.innerHeight - 80) + 'px';
      } else {
        tip.hidden = true;
      }
    }
    cv.style.cursor = info ? 'pointer' : 'grab';
    return;
  }
  if (e.pointerId !== dragId || state.spectating || isPointerLocked()) return;
  if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) { dragId = null; return; }
  const dx = e.clientX - px, dy = e.clientY - py; px = e.clientX; py = e.clientY;
  dragMoved += Math.hypot(dx, dy);
  if (tentMode) {
    if (dragMoved > 7) closeTentPropMenu();
    tentInterior.rotate(dx, dy);
    return;
  }
  if (fly.active) {
    fly.yaw -= dx * 0.0045;
    fly.pitch = clamp(fly.pitch + dy * 0.0035, -1.42, 1.42);
    return;
  }
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) trekGuide.markCameraTurned();
  state.yaw -= dx * 0.0045;
  const minP = isOutdoorFirstPerson() ? -0.92 : -0.25;
  const maxP = isOutdoorFirstPerson() ? 1.40 : 1.15;
  state.pitch = clamp(state.pitch + dy * 0.0035, minP, maxP);
});
const endDrag = (e) => {
  if (e.pointerId !== dragId) return;
  const wasTap = e.type === 'pointerup' && dragMoved < 8;
  dragId = null;
  if (wasTap && fly.active && e.pointerType === 'touch') {
    setPanorama(!document.body.classList.contains('panorama'));
    return;
  }
  if (wasTap && isTentInteriorActive()) {
    const hit = tentInterior.pick(e.clientX, e.clientY);
    if (hit && tentPropHoverText(hit.key)) handleTentPropClick(hit.key, e.clientX, e.clientY);
    else closeTentPropMenu();
  }
};
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) { cv.addEventListener(ev, endDrag); addEventListener(ev, endDrag); }
// 帐内点选在 pointerup 已完成，阻止触控再向新弹出的按钮派发一次点击。
cv.addEventListener('touchend', (e) => {
  if (e.cancelable && isTentInteriorActive()) e.preventDefault();
}, { passive: false });
cv.addEventListener('wheel', (e) => {
  if (!state.joined) return;
  e.preventDefault();
  if (isTentInteriorActive()) { tentInterior.zoom(e.deltaY); return; }
  if (fly.active) {
    fly.speed = clamp(fly.speed * (e.deltaY > 0 ? 0.85 : 1.18), 10, 420);
    return;
  }
  if (isOutdoorFirstPerson()) {
    if (e.deltaY > 0) {
      state.dist = 1.75;
      setFirstPerson(false, { silent: true });
    }
    return;
  }
  if (e.deltaY < 0 && state.dist <= 1.08 && state.outcome !== 'died' && !state.spectating && !state.downed && !state.insideTent) {
    setFirstPerson(true, { silent: true });
    return;
  }
  state.dist = clamp(state.dist * (e.deltaY > 0 ? 1.1 : 0.9), 1.0, 36);
}, { passive: false });
cv.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => {
  if (e.target === cv || e.target?.closest?.('#fullMap, #fitting .turntable')) { e.preventDefault(); return; }
  if (state.joined && !allowNativeContextMenu(e.target)) e.preventDefault();
});
document.addEventListener('mousedown', (e) => {
  if (!state.joined || allowNativeContextMenu(e.target)) return;
  if (e.button === 2 || e.button === 3 || e.button === 4) {
    e.preventDefault();
    if (e.button === 2 && !isPointerLocked() && !anyOverlayBlocking()) tipRightClick();
  }
}, { capture: true });
document.addEventListener('auxclick', (e) => {
  if (!state.joined || allowNativeContextMenu(e.target)) return;
  if (e.button === 2 || e.button === 3 || e.button === 4) e.preventDefault();
}, { capture: true });
function setPanorama(hidden) { document.body.classList.toggle('panorama', hidden); world.setPanorama(hidden); }

// ---------------- 离线飞天地形巡览模式（仅测试模式开放） ----------------
// 正常游玩隐藏全部入口与快捷键；测试时用 ?test=1 或预置 window.AOTAI_TEST = true 开启。
const flyTestEnabled = (() => {
  try {
    if (window.AOTAI_TEST === true) return true;
    const params = new URLSearchParams(location.search);
    const flag = params.get('test');
    return flag === '1' || flag === 'true' || params.get('fly') === '1';
  } catch { return false; }
})();
// The mini-map and its buttons disappear on narrow and landscape phone layouts.
const compactHud = matchMedia('(max-width: 900px), (max-height: 500px) and (orientation: landscape)');
function placeFlyButton() {
  const toolbar = compactHud.matches ? $('ctrls') : $('topRightBtns');
  toolbar.append($('flyBtn'));
}
placeFlyButton();
compactHud.addEventListener('change', placeFlyButton);

const fly = {
  active: false,
  pos: new THREE.Vector3(),
  ground: new THREE.Vector3(),
  yaw: 0,
  pitch: 0.28,
  speed: 60,
  light: 'sunny',
  jumpsReady: false,
  hudAt: 0,
};
const FLY_MARKS = [...ALL_LANDMARKS].sort((a, b) => a.s - b.s);
function initFlySelect() {
  if (fly.jumpsReady) return;
  const sel = $('flyJump');
  if (!sel) return;
  sel.innerHTML = '<option value="">直飞地标…</option>';
  for (const w of FLY_MARKS) {
    const opt = document.createElement('option');
    opt.value = w.id;
    opt.textContent = `${(w.s * ALT_SCALE / 1000).toFixed(1)} km · ${w.name}`;
    sel.appendChild(opt);
  }
  fly.jumpsReady = true;
}
function flyToLandmark(id) {
  const w = FLY_MARKS.find((m) => m.id === id);
  if (!w) return;
  const view = landmarkView(w, camera.aspect);
  fly.pos.set(view.x, view.y, view.z);
  fly.yaw = view.yaw;
  fly.pitch = view.pitch;
  fly.hudAt = 0;
}
function setFlyMode(on, { landHere = false } = {}) {
  const want = !!on && flyTestEnabled && state.joined && state.offline && !state.finished && !state.spectating;
  if (want === fly.active) return;
  fly.active = want;
  document.body.classList.toggle('fly-mode', want);
  if ($('flyBar')) $('flyBar').hidden = !want;
  releaseInputs();
  setPanorama(false);
  if (want) {
    initFlySelect();
    $('flyJump').value = '';
    fpRig.update(0, { active: false });
    const gx = state.pos.x, gz = state.pos.z;
    const gy = groundY(gx, gz);
    fly.pos.set(gx, Math.max(state.pos.y + 18, gy + 18), gz);
    fly.yaw = state.yaw;
    fly.pitch = clamp(state.pitch, -1.2, 1.2);
    if (self?.root) self.root.visible = false;
    ui.toast('已进入飞天巡览 · WASD 飞行 · 空格/E 上升 · C/X 下降 · Shift 加速 · 滚轮调速 · O 退出', 5200);
  } else {
    if (landHere && state.offline && solo && run) {
      const lx = clamp(fly.pos.x, -LIMIT_X, LIMIT_X);
      const lz = clamp(fly.pos.z, -LIMIT_Z, LIMIT_Z);
      const ly = world.collision.surface(lx, lz);
      state.pos.set(lx, ly, lz);
      lastHud = 0;
      state.yaw = state.ry = fly.yaw;
      state.pitch = clamp(fly.pitch, -0.25, 1.1);
      resetMotionLocal();
      const sp = solo.players.get(state.id);
      if (sp) { sp.x = lx; sp.y = ly; sp.z = lz; sp.ry = state.ry; }
      ui.toast('已降落至当前山体位置', 2400);
    }
    if (solo) solo.lastWall = Date.now();
    if (climate && run) applyWeatherState(sampleV13(climate, visualTime(), state.pos));
  }
}
function updateFly(dt) {
  const fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  const strafe = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  const rise = (keys.has(' ') || keys.has('e') ? 1 : 0) - (keys.has('c') || keys.has('x') ? 1 : 0);
  const mult = keys.has('shift') ? 3.5 : 1;
  const v = fly.speed * mult * dt;
  const cp = Math.cos(fly.pitch), sp = Math.sin(fly.pitch);
  const sy = Math.sin(fly.yaw), cy = Math.cos(fly.yaw);
  if (fwd || strafe || rise) {
    if ($('flyJump').value) $('flyJump').value = '';
    fly.pos.x += (sy * cp * fwd - cy * strafe) * v;
    fly.pos.y += (-sp * fwd + rise * 0.85) * v;
    fly.pos.z += (cy * cp * fwd + sy * strafe) * v;
  }
  fly.pos.x = clamp(fly.pos.x, -WORLD_W / 2 + 15, WORLD_W / 2 - 15);
  fly.pos.z = clamp(fly.pos.z, -WORLD_D / 2 + 15, WORLD_D / 2 - 15);
  const gy = groundY(fly.pos.x, fly.pos.z);
  fly.pos.y = clamp(fly.pos.y, gy + 0.9, 680);
  fly.ground.set(fly.pos.x, gy, fly.pos.z);
  camera.position.copy(fly.pos);
  camera.rotation.set(-fly.pitch, fly.yaw + Math.PI, 0, 'YXZ');
  camera.updateMatrixWorld();
  if (self?.root) self.root.visible = false;
  const now = performance.now();
  if (now - fly.hudAt > 120) {
    fly.hudAt = now;
    const el = $('flyTelemetry');
    if (el) {
      const alt = worldYToAlt(fly.pos.y);
      const agl = Math.max(0, Math.round((fly.pos.y - gy) * ALT_SCALE));
      // A lookout can sit above another bend. The menu gives the subject's
      // mileage. Only show the camera's nearest landmark during free flight.
      const parts = [`镜头海拔 ${alt} m`, `离地 ${agl} m`];
      if (!$('flyJump').value) {
        const near = FLY_MARKS.reduce((a, b) => distance(fly.pos, a) <= distance(fly.pos, b) ? a : b);
        const km = (project(fly.pos).s * ALT_SCALE / 1000).toFixed(1);
        parts.push(`${km} km 近${near.name}`);
      }
      if (!document.body.classList.contains('touch-mode')) parts.push(`速度 ${Math.round(fly.speed * mult)}u/s`);
      el.textContent = parts.join(' · ');
    }
  }
}
bindClick('flyBtn', () => {
  if (!flyTestEnabled) return;
  if (!state.offline) { ui.toast('飞天巡览仅限离线模式使用'); return; }
  setFlyMode(!fly.active);
});
bindClick('flyExitBtn', () => setFlyMode(false));
bindClick('flyLandBtn', () => setFlyMode(false, { landHere: true }));
$('flyJump')?.addEventListener('change', (e) => {
  if (e.target.value) { flyToLandmark(e.target.value); e.target.blur(); }
});
$('flyLight')?.addEventListener('change', (e) => {
  fly.light = e.target.value || 'sunny';
  e.target.blur();
});

// ---------------- 试穿与画质兼容 ----------------
initFitting(world, { light: { label: '轻装徒步' }, balanced: { label: '均衡常规' }, heavy: { label: '重装领队' } }, () => outfitChoice, applyOutfitChoice);

// ---------------- 音频 ----------------
let audioElapsed=0;
function initAudioOnce() {
  // Chromium 首次查询时才会异步加载设备上的音色。
  localMandarinVoice();
  if (!audioSys && NarrativeAudioClass) {
    try { audioSys = new NarrativeAudioClass({ muted: state.muted }); } catch {}
  }
  audioSys?.resume();
  initMusic();
}
let musicElapsed = 0;
function updateMusicLocal(dt) {
  if (!music || !state.joined || document.hidden) return;
  musicElapsed += dt;
  if (musicElapsed < 0.35) return;
  musicElapsed = 0;
  const sky = world.weather;
  const weatherMix = Math.max(
    sky.mix || 0,
    sky.whiteout || 0,
    0.72 * (sky.crosswind || 0),
    Math.min(1, (sky.sample?.wind?.speed || 0) / 23),
  );
  const cold = state.tempStage ? Math.min(1, state.tempStage / 3) : 0;
  const high = clamp((worldYToAlt(state.pos.y) - 2600) / 1200, 0, 1) * 0.35;
  music.update({
    tension: clamp(weatherMix * 0.8 + cold * 0.25 + high + (state.downed ? 0.5 : 0), 0, 1),
    night: world.dayInfo?.nightMix || 0,
    inTent: !!state.insideTent || !!run?.tentId,
    finished: !!state.finished,
  });
}
// One persistent audio graph for wind, weather, footsteps and narrative cues.
// WebAudio interpolates parameters. The positional mix only needs 25 Hz.
function updateAudioLocal(dt,focus,watched,walking) {
  if (!audioSys || !state.joined || document.hidden) return;
  audioElapsed+=dt;
  if (audioElapsed < .039) return;
  const pose=watched?.hiker || self, remote=watched?.t;
  const sky=world.weather;
  const slipSurface = walking && !run.task && pose.balancePhase > 0
    ? slipSurfaceAt(focus, localActor.trail, sky.sample?.ground ?? { snow: sky.snowCover }, trailSigns.air.ice)
    : null;
  const stoveActive = !!(state.insideTent && run?.tentId && (
    STOVE_TASKS.includes(run.task?.kind) ||
    (run.tent?.occupantDetails || []).some((o) => STOVE_TASKS.includes(o.taskKind))
  ));
  audioSys.update({
    pos:focus, yaw:state.yaw, camYaw:state.yaw,
    weatherPhase:state.weatherPhase, weatherMix:Math.max(sky.mix,sky.whiteout,.72*sky.crosswind,Math.min(1,(sky.sample?.wind.speed || 0)/23)),
    rain:sky.sample?.on ? sky.sample.intensity * sky.liquid : 0,
    hail:sky.sample?.on && sky.precipKind === 'hail',
    nightMix:world.dayInfo.nightMix, thunder:sky.thunder, ice:trailSigns.air.ice,
    inTent:remote?!!remote.tentId:state.insideTent, wet:pose.wet,
    stoveActive, tentDoorOpen: tentInterior.doorOpen ? 1 : 0,
    temp:remote?(remote.shiver?33:37):state.temp, speed:remote?(watched.speed??0):localActor.speed,
    phase:pose.phase, grounded:remote?true:localActor.grounded, downed:!!pose.downed,
    slipSurface, balancePhase: pose.balancePhase, imbalance: pose.imbalance,
    sliding:pose.sliding,fallLeft:pose.fallLeft,joined:state.joined,
    headlampOn:remote?remote.lampOn:state.headlampOn, needs:remote?undefined:run?.needs,
    muted:state.muted,simSec:visualTime(),
  },audioElapsed);
  audioElapsed=0;
}

// ---------------- 相机与更新 ----------------
let campView = 0;
const shoulder = new THREE.Vector3();
const boomEnd = new THREE.Vector3();
let boomLength = 0, cameraLift = 0;

// 站姿雪镜中心约在身高的 87% 处。用固定眼高，避免把呼吸和步态传给镜头。
const FP_EYE_HEIGHT = HIKER_HEIGHT * .87;
const FP_EYE_FORWARD = HIKER_HEIGHT * .15;

let fpPrevYaw = START_YAW, fpPrevPitch = 0.08, camNearNow = 0.1, selfFpBodyOn = false, selfFpBodyTarget = null;
function setCameraNear(near) {
  if (Math.abs(camNearNow - near) < 0.002) return;
  camNearNow = near;
  camera.near = near;
  camera.updateProjectionMatrix();
}

// 室外 1P 保留自身躯干与双腿（低头可见冲锋衣前襟、护膝与高帮登山靴），仅隐藏头部/背包/3P 双臂防穿模
function setSelfFirstPersonBody(on) {
  if (!self) return;
  const next = !!on;
  if (selfFpBodyOn === next && selfFpBodyTarget === self) return;
  selfFpBodyOn = next;
  selfFpBodyTarget = self;
  if (self.headGroup) self.headGroup.visible = !next;
  if (self.bag) self.bag.visible = !next;
  for (const arm of self.arms || []) {
    if (arm.shoulder) arm.shoulder.visible = !next;
  }
}

function updateCamera(dt) {
  const watched = state.spectating && remotes.get(spectatingId);
  const target = watched ? watched.hiker.root.position : state.pos;
  const snap = shoulder.distanceTo(target) > 24 || !boomLength;
  if (watched) {
    state.yaw = lerpAngle(state.yaw, watched.hiker.root.rotation.y, 1 - Math.exp(-dt * 3));
  }
  const fx = Math.sin(state.yaw), fz = Math.cos(state.yaw);
  const fpActive = isOutdoorFirstPerson();
  setCameraNear(arriving ? .015 : fpActive ? .04 : .1);
  setSelfFirstPersonBody(fpActive);

  if (fpActive) {
    const baseEye = target.y + FP_EYE_HEIGHT;
    const x = target.x + fx * FP_EYE_FORWARD, z = target.z + fz * FP_EYE_FORWARD;
    // 只在镜头近裁面附近避让地形，避免上坡时被前方路面提前抬高。
    const floor = groundY(x + fx * camera.near, z + fz * camera.near);
    const wantY = Math.max(baseEye, floor + .1);
    const eyeY = snap ? wantY : THREE.MathUtils.damp(shoulder.y, wantY, 14, dt);
    shoulder.set(target.x, clamp(eyeY, baseEye - .04, baseEye + .08), target.z);
    boomLength = 0.01;
    camera.position.set(x, shoulder.y, z);
    const pitch1P = clamp(state.pitch, -0.92, 1.40);
    const roll = reduceMotion.matches || state.mode === 'roam' ? 0 : self.balanceSway * .04;
    camera.rotation.set(-pitch1P, state.yaw + Math.PI, roll, 'YXZ');
    camera.updateMatrixWorld();
    self.root.visible = !watched && !state.spectating && !state.insideTent;
    if (self.root.visible && (localActor.speed || 0) < 0.05) {
      state.ry = lerpAngle(state.ry, state.yaw, Math.min(1, dt * 10));
      self.root.rotation.y = state.ry;
    }
    if (self.tag) self.tag.visible = false;
    let dYaw = (state.yaw - fpPrevYaw) % (Math.PI * 2);
    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
    if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const dPitch = pitch1P - fpPrevPitch;
    fpPrevYaw = state.yaw; fpPrevPitch = pitch1P;
    fpRig.update(dt, {
      active: !document.body.classList.contains('panorama') && !mapView.isOpen(),
      speed: localActor.speed || 0,
      slope: localActor.lastSlope || 0,
      sprinting: !!localActor.sprinting,
      steady: !!state.steady,
      hasPoles: !!run?.derived?.poles,
      building: run?.task?.kind === 'build' || !!run?.assistingId,
      linked: !!run?.linked,
      altitude: worldYToAlt(state.pos.y),
      gaitPhase: self.phase,
      handheldOpen: handheld.isOpen(),
      shiver: Math.max(0, Math.min(1, (36.1 - state.temp) / 1.5)),
      yawDelta: dYaw,
      pitchDelta: dPitch,
      jacketColor: self?.color || state.color,
      reducedMotion: reduceMotion.matches,
    });
    return;
  }

  fpRig.update(dt, { active: false });
  fpPrevYaw = state.yaw; fpPrevPitch = state.pitch;
  // Follow translation directly. Filtering the camera's world position while
  // aiming at the unfiltered actor used to swing the horizon on every turn.
  campView = THREE.MathUtils.damp(campView, state.insideTent ? 1 : 0, 4, dt);
  const viewingDeath = !watched && state.outcome === 'died';
  const radius = state.dist + campView * 1.45;
  const pitch = clamp(state.pitch + campView * .27, -.25, 1.23);
  const horizontal = radius * Math.cos(pitch);
  const vertical = radius * Math.sin(pitch);
  const eye = viewingDeath ? world.collision.surface(target.x, target.z) + .07
    : target.y + HIKER_HEIGHT * .85 + campView * .34;
  const y = snap ? eye : THREE.MathUtils.damp(shoulder.y, eye, 9, dt);
  shoulder.set(target.x, clamp(y, eye - .22, eye + .28), target.z);

  // Hold the requested pitch over small bumps. Lift only for clearance,
  // then ease back down without following individual footfalls.
  let lift = 0;
  for (let step = 1; step <= 8; step++) {
    const t = step / 8;
    const x = target.x - fx * horizontal * t, z = target.z - fz * horizontal * t;
    const floor = groundY(x, z) + .12 + .20 * t;
    lift = Math.max(lift, (floor - shoulder.y) / t - vertical);
  }
  cameraLift = snap ? lift : Math.max(lift, THREE.MathUtils.damp(cameraLift, lift, 2.6, dt));
  boomEnd.set(target.x - fx * horizontal, shoulder.y + vertical + cameraLift, target.z - fz * horizontal);
  world.collision.clipCamera(shoulder, boomEnd);
  const clear = shoulder.distanceTo(boomEnd);
  boomLength = snap ? clear : Math.min(clear, THREE.MathUtils.damp(boomLength, clear, 4, dt));
  camera.position.lerpVectors(shoulder, boomEnd, boomLength / Math.max(.001, clear));
  self.root.visible = !watched && !state.spectating && !state.insideTent && !viewingDeath && boomLength > .35;
  // A fixed optical offset keeps the player low in the frame. No lateral
  // shoulder swing, gait bob, cold shake or slope-driven automatic tilting.
  const framing = camera.aspect < .9 ? .095 : .145;
  const rise = viewingDeath ? 0 : framing * THREE.MathUtils.smoothstep(boomLength, .9, 2.8) * (1 - campView);
  camera.rotation.set(-Math.atan2(vertical + cameraLift, horizontal) + rise, state.yaw + Math.PI, 0, 'YXZ');
  camera.updateMatrixWorld();
  if (self.tag) self.tag.visible = boomLength > 14;
}

const fpLampDir = new THREE.Vector3();
function updateHeadlamp(dt) {
  const watched = state.spectating && remotes.get(spectatingId);
  const on = watched ? watched.t.lampOn && !watched.t.down && !watched.t.tentId
    : state.headlampOn && !state.downed && state.outcome !== 'died';
  if (self?.headlamp) { self.headlamp.visible = on; self.headlamp.material.emissiveIntensity = on ? 2.8 : 0; }
  const target = on ? 4 + 18 * world.dayInfo.nightMix : 0;
  headlamp.intensity += (target - headlamp.intensity) * Math.min(1, dt * 6);
  if (!on && headlamp.intensity < .25) { headlamp.intensity=0; return; }
  if (!watched && isOutdoorFirstPerson()) {
    camera.getWorldDirection(fpLampDir);
    headlamp.position.set(camera.position.x, camera.position.y + 0.08, camera.position.z);
    headlamp.target.position.set(
      camera.position.x + fpLampDir.x * 8.5,
      camera.position.y + fpLampDir.y * 8.5 - 0.25,
      camera.position.z + fpLampDir.z * 8.5,
    );
    headlamp.target.updateMatrixWorld();
    return;
  }
  const pos = watched ? watched.hiker.root.position : state.pos;
  // Aim with the view even while standing still. Offset the virtual light
  // above and behind the hiker so the soft edge reaches the ground at their feet.
  const fx = Math.sin(state.yaw), fz = Math.cos(state.yaw);
  headlamp.position.set(pos.x - fx * .65, pos.y + HIKER_HEIGHT * 2.1, pos.z - fz * .65);
  const tx = pos.x + fx * 7, tz = pos.z + fz * 7;
  // Limit uphill tilt to keep the first steps lit, even at a steep break in slope.
  headlamp.target.position.set(tx, clamp(groundY(tx, tz), pos.y - 2, pos.y + .45), tz);
  headlamp.target.updateMatrixWorld();
}

function updateRemotes(dt, now) {
  const simNow = visualTime();
  const lookAt=state.spectating && remotes.get(spectatingId);
  const center=lookAt ? lookAt.t : state.pos;
  const stormMix = clamp(Math.max(world.weather.mix || 0, world.weather.whiteout || 0), 0, 1);
  const tagRange = 100 * (1 - 0.86 * stormMix);
  const tagOpacity = clamp(1 - 0.68 * stormMix, 0.22, 1);
  for (const r of remotes.values()) {
    const h = r.hiker, tp = r.t;
    let snapped = r.motionSnap;
    r.motionSnap = false;
    // 远端显示缓冲只影响画面位置；施救/地图使用最新有效 tp.x/z
    const posObj = { x: h.root.position.x, y: h.root.position.y, z: h.root.position.z };
    h.root.rotation.y = r.motion.sample(now, posObj, r.isBot ? 290 : undefined);
    const floor = r.isBot ? world.collision.surface(posObj.x,posObj.z) : surfaceHeightAt(posObj.x,posObj.z);
    const y = r.isBot || !Number.isFinite(posObj.y) ? floor : clamp(posObj.y,floor,floor+6.5);
    h.root.position.set(posObj.x, y, posObj.z);
    const d2 = (h.root.position.x-center.x)**2 + (h.root.position.z-center.z)**2;
    const isDown = !!tp.down || tp.stage === 'down' || tp.mv === 4;
    if (r.isBot) {
      const range = Math.sqrt(d2);
      if (tp.storyId) {
        const seeking = tp.activity === 'approach' || tp.activity === 'ask';
        h.root.name = tp.helped ? 'rescued-' + tp.storyId : seeking ? 'story-guest' : tp.id;
      }
      if (aiVisibility(h, range)) playerApi.setCamping(h, tp.activity === 'sleep');
    }
    else h.root.visible = (lookAt===r || d2 < (h.root.visible ? 230*230 : 205*205)) &&
      !['shopping','expired','ended'].includes(tp.stage);
    if (arriving && d2 < 1.5) h.root.visible = false;
    if (h.tag && h.root.visible) {
      const range=camera.position.distanceTo(h.root.position);
      const pixel=2*range/(innerHeight*camera.projectionMatrix.elements[5]);
      const w=Math.min(6.2,pixel*(innerWidth<640?82:112));
      const inTagRange = range>1 && d2 < tagRange*tagRange;
      h.tag.visible=!r.isBot && r!==lookAt && !isDown && inTagRange;
      const edgeFade = clamp((tagRange - range) / Math.max(4, tagRange * 0.3), 0, 1);
      h.tag.material.opacity = tagOpacity * edgeFade;
      h.tag.scale.set(w,w*84/384,1); h.tag.position.y=HIKER_HEIGHT+.24;
    }
    const tentOwnerNear = (run?.allTents || []).find((t) => t.occupants?.some((oid) => String(oid) === String(tp.id)) && (tp.activity === 'inside' || tp.activity === 'sleeping' || tp.mv === 3));
    if (!r.isBot) {
      if (h.body) h.body.visible = !tentOwnerNear;
      if (h.tent) h.tent.visible = false;
    }
    if (!h.root.visible) { r.lastX = h.root.position.x; r.lastZ = h.root.position.z; r.speed = 0; continue; }
    if (h.headlamp) { const lit = !!(tp.lampOn && !tentOwnerNear); h.headlamp.visible = lit; h.headlamp.material.emissiveIntensity = lit ? 2.6 : 0; }
    if (isDown !== r.downed) { r.downed = isDown; setDowned(h, isDown, tp.down?.cause === 'fall' ? 'fall' : 'cold'); }
    if (isDown) { r.speed = 0; animateHiker(h, dt, 0); continue; }
    if (tentOwnerNear) { r.speed = 0; r.lastX = h.root.position.x; r.lastZ = h.root.position.z; continue; }
    const rawSpeed = Math.hypot(h.root.position.x - r.lastX, h.root.position.z - r.lastZ) / Math.max(dt, 1e-4);
    if (snapped || rawSpeed > 80) { snapped = true; r.speed = 0; }
    const measuredSpeed = snapped ? 0 : rawSpeed;
    r.lastX = h.root.position.x; r.lastZ = h.root.position.z;
    h.fallLeft = tp.fallLeft || 0; h.fallYaw = tp.fallYaw || 0; h.tumbling = !!tp.tumbling; h.sliding = !!tp.sliding; h.injured = !!tp.injured;
    h.shiver = Number.isFinite(tp.shiver) ? Math.max(0, Math.min(1, tp.shiver)) : tp.shiver ? 1 : 0;
    h.crouching = tp.activity === 'building' || tp.activity === 'assisting';
    h.steady = !!tp.steady;
    h.trek = state.mode === 'trek' && !r.isBot;
    h.sprinting = tp.mv === 2;
    h.exhausted = !!tp.exhausted || !!tp.lock;
    h.hasPoles = tp.tool !== 'none';
    h.fatigue = tp.fatigue || 0; h.reducedMotion = reduceMotion.matches;
    if (r.isBot) {
      hikerCues(h, tp, simNow, Math.sqrt(d2));
      if (tp.activity === 'sleep') { r.speed = 0; continue; }
    }
    h.snap = snapped;
    const bufferedSpeed = Number.isFinite(posObj.motionSpeed) ? posObj.motionSpeed : measuredSpeed;
    const targetSpeed = snapped ? 0 : clamp(measuredSpeed * 0.55 + bufferedSpeed * 0.45, 0, 80);
    r.speed = THREE.MathUtils.damp(r.speed, targetSpeed, targetSpeed < r.speed ? 20 : 14, dt);
    if (targetSpeed < 0.02 && r.speed < 0.02) r.speed = 0;
    h.tumbleSpeed = r.speed;
    animateHiker(h, dt, r.speed, tp.slope || 0, Math.max(world.weather.mix,world.weather.crosswind), !!tp.airborne);
    if (r.isBot) hikerPose(h, tp, dt, simNow);
  }
}

let lastNet = 0, lastHud = 0, lastDownUi = 0, lastInteractHint = '';
const viewDirection = new THREE.Vector3();
function encounterView() {
  const { x, y, z } = camera.position;
  const dir = camera.getWorldDirection(viewDirection);
  // Enclose the viewport corners, including on a portrait display.
  const projection = camera.projectionMatrix.elements;
  const half = Math.atan(Math.hypot(1 / projection[0], 1 / projection[5]));
  return [x, y, z, dir.x, dir.y, dir.z, half];
}
function posFields() {
  return {
    sliding: !!localActor.sliding,
    fallLeft: +Math.max(0, localActor.fallLeft || 0).toFixed(2),
    fallYaw: +(localActor.fallYaw || 0).toFixed(3),
    tumbling: !!localActor.tumbling,
    exhausted: !!localActor.exhausted || !!localActor.lock,
  };
}
function sendPosNow() {
  if (!run?.runId || run.tentId || state.offline || state.disconnected || state.finished || state.downed || state.spectating) return;
  net.send({ t: 'pos', runId: run.runId, view: encounterView(), x: +state.pos.x.toFixed(2), y: +state.pos.y.toFixed(2), z: +state.pos.z.toFixed(2), ry: +state.ry.toFixed(3), mv: state.insideTent ? 3 : localActor.sprinting ? 2 : 1, sprint: localActor.sprinting, steady: state.steady, ...posFields(), airborne: !localActor.grounded, slope: localActor.lastSlope || 0, motionSpeed: +Math.max(0, localActor.speed || 0).toFixed(3), sampleMs: Math.round(performance.now()) });
}

let lastSoloPosMs = 0;
function updateLocal(dt) {
  if (!run) { if (self) self.root.visible = false; return; }
  if (state.disconnected || state.spectating || run.stage === 'shopping') {
    if (self) { self.root.visible = false; animateHiker(self, dt, 0); }
    return;
  }
  if (state.outcome === 'died') { self.root.visible = false; return; }
  if (self && self.root.visible === false && !state.insideTent && !isOutdoorFirstPerson()) self.root.visible = true;
  // 离线权威时钟推进（关闭期间不推进，挂起标签页由 tick 上限保护；睡眠/离线用暂停说明）
  if (state.offline && solo) {
    const nowWall = Date.now();
    // 节流至 ~45ms 同步本地玩家最新坐标与权威位置（对齐服务端 28ms 限频，避免 60fps 每帧无效调用）
    if (soloPlayer.stage === 'active' && !soloPlayer.down && !soloPlayer.tentId && nowWall - lastSoloPosMs >= 45) {
      lastSoloPosMs = nowWall;
      solo.pos(soloPlayer, { runId: soloPlayer.runId, view: encounterView(), x: state.pos.x, z: state.pos.z, y: state.pos.y, ry: state.ry, mv: state.insideTent ? 3 : 1, sprint: localActor.sprinting, steady: state.steady, ...posFields(), airborne: !localActor.grounded, slope: localActor.lastSlope || 0 }, nowWall);
    }
  }

  // 背包在身、移动由本地预测；权威状态在身体/背包/位置上校验并回执同步
  if (run.stage !== 'active' || state.downed || run.task && run.task.kind !== 'build' || run.down || run.evac || run.pit) {
    localActor.speed = 0;
    state.jumpPressed = false;
    if (self) { self.root.position.copy(state.pos); animateHiker(self, dt, 0); }
    if (run.task?.kind === 'build') {
      localActor.building = run.task.remainingSec;
      if (Math.hypot(state.pos.x - (run.task.params?.x || state.pos.x), state.pos.z - (run.task.params?.z || state.pos.z)) > 0.7) action('cancelAction', {}, { force: true });
    }
    return;
  }

  const blocked = anyOverlayBlocking() || isTypingTarget({target:document.activeElement});
  if (blocked) releaseInputs();
  let ix = state.joy.x, iz = state.joy.y;
  if (!blocked) {
    if (keys.has('w') || keys.has('arrowup')) iz++;
    if (keys.has('s') || keys.has('arrowdown')) iz--;
    if (keys.has('d') || keys.has('arrowright')) ix++;
    if (keys.has('a') || keys.has('arrowleft')) ix--;
  }
  const jump = keys.has(' ') || state.jumpPressed;
  state.jumpPressed = false;
  if (jump && state.mode !== 'roam' && !state.insideTent && !run.task && localActor.grounded &&
      !localActor.sliding && !localActor.fallLeft && !localActor.danger && !localActor.recover &&
      ![...pending.values()].some(r => r.packet.action === 'jump')) {
    if (state.steady) ui.toast('稳步时不能跨越，先退出稳步模式', 1400);
    else action('jump');
  }
  const [fx, fz] = [Math.sin(state.yaw), Math.cos(state.yaw)];
  const x = fx * iz - fz * ix, z = fz * iz + fx * ix;
  if (state.insideTent && (Math.abs(ix) > 0.05 || Math.abs(iz) > 0.05)
      && ![...pending.values()].some(request => request.packet.action === 'leaveTent')) {
    // 移动即离帐：本地预测同步交给权威房间裁定离帐
    action('leaveTent', {}, { force: true });
  }

  const storm = world.weather.target;
  const wasFall = localActor.fallLeft, wasSlide = localActor.sliding;
  localActor.pos = state.pos;
  localActor.steady = state.steady;
  if (!state.insideTent) {
    // 举着手持离线轨迹仪时模拟低头看手机步速：允许慢走但禁止疾跑
    localActor.trail = move(localActor, { x, z, jump, sprint: !handheld.isOpen() && (keys.has('shift') || state.touchSprint) }, dt, heightAt, surfaceHeightAt, storm, world.collision);
    state.x = state.pos.x; state.z = state.pos.z;
    clampBounds();
    if (localActor.fallLeft) {
      state.ry = lerpAngle(state.ry, localActor.fallYaw, Math.min(1, dt * 12));
      if (!wasFall) {
        releaseInputs();
        moment(localActor.critical ? '滑坠重伤' : '摔倒');
        localActor.fallSettleReported = 0;
        action('slipFall', { severity: localActor.impact }, { force:true });
      }
      if (localActor.fallSettled && localActor.fallSettleReported !== localActor.fallId) {
        localActor.fallSettleReported = localActor.fallId;
        action('slipFall', { severity: localActor.impact, settle: true }, { force:true });
      }
    } else if ((Math.abs(ix) > 0.05 || Math.abs(iz) > 0.05)) state.ry = lerpAngle(state.ry, Math.atan2(x, z), Math.min(1, dt * 10));
  } else localActor.speed = 0;

  state.x = state.pos.x; state.z = state.pos.z;
  self.root.position.copy(state.pos);
  self.root.rotation.y = state.ry;
  self.setWetness?.(state.wet);
  self.steady = state.steady;
  self.assisted = localActor.assisted;
  self.trek = state.mode === 'trek';
  self.sprinting = localActor.sprinting;
  self.hasPoles = !!localActor.derived?.poles;
  self.massKg = (run.massG || 0)/1000;
  self.fatigue = state.fatigue; self.wet = reduceMotion.matches ? 0 : state.wet;
  self.imbalance = localActor.sliding && localActor.brace > 0 ? 0 : localActor.danger;
  self.injured = state.injuries.some((i) => (i.type === 'sprain' || i.type === 'fracture') && !i.treated);
  self.shiver = Math.max(0, Math.min(1, (36.1 - state.temp) / 1.5));
  self.crouching = run.task?.kind === 'build' || !!run.assistingId;
  self.reducedMotion = reduceMotion.matches; self.fallLeft = localActor.fallLeft; self.sliding = localActor.sliding;
  self.fallYaw = localActor.fallYaw || 0;
  self.tumbling = !!localActor.tumbling;
  self.exhausted = !!localActor.exhausted || !!localActor.lock;
  self.tumbleVx = localActor.tumbleVx || 0; self.tumbleVz = localActor.tumbleVz || 0;
  self.tumbleTime = localActor.tumbleTime || 0; self.tumblePeakSpeed = localActor.tumblePeakSpeed || 0;
  self.tumbleSpeed = localActor.speed || 0; self.tumbleBounce = localActor.tumbleBounce || 0;
  if (!state.insideTent) animateHiker(self, dt, localActor.speed, localActor.lastSlope, Math.max(storm,world.weather.crosswind), !localActor.grounded);
  else animateHiker(self, dt, 0);
  localActor.phase = self.phase; localActor.stance = self.stance;

  if (!state.offline && (performance.now() - lastNet > 115 || !!wasFall !== !!localActor.fallLeft || wasSlide !== localActor.sliding)) { lastNet = performance.now(); sendPosNow(); }
  if (!state.offline && run.progress) visitClientEstimate();
}
function visitClientEstimate() { /* 航点 visit 由房间收到 pos 后裁定并通过 state 快照返回 */ }
function clampBounds() { state.pos.x = clamp(state.pos.x, -BOUND_X, BOUND_X); state.pos.z = clamp(state.pos.z, -BOUND_Z, BOUND_Z); }

function updateStormFx() {
  const el = $('stormFx'); if (!el) return;
  const frost = Math.max(world.weather.mix * (1 - world.weather.liquid), Math.max(0, (36 - state.temp) / 6) * 0.85, world.weather.whiteout * .4);
  el.style.opacity = Math.min(0.92, frost).toFixed(3);
  const squall = clamp(Math.max(world.weather.mix || 0, world.weather.whiteout || 0, (world.weather.crosswind || 0) * 0.6), 0, 1);
  const veil = squall > 0.45 ? Math.min(0.20, 0.12 + ((squall - 0.45) / 0.55) * 0.08) : 0;
  el.style.setProperty('--storm-veil', veil.toFixed(3));
}
function updateHUDFrame(dt, now) {
  if (state.spectating) {
    const r=remotes.get(spectatingId);
    if (!r) {returnToReport();return;}
    const p=r.t;
    const status=[p.connected===false?'暂时离线':ACTIVITY_LABEL[p.activity]||'同行中',
      Math.round(worldYToAlt(r.hiker.root.position.y))+' m'];
    if (p.teamInfo) status.push('健康 '+p.teamInfo.health,'体温 '+p.teamInfo.temp+'°C');
    $('watchStatus').textContent=status.join(' · ');
    updateStormFx();
    return;
  }
  const s = run;
  if (!s) return;
  s.x = state.pos.x; s.z = state.pos.z; s.y = state.pos.y;
  s._alt = worldYToAlt(state.pos.y);
  s._mileage = mileage(s.progress || { stage: 'ridge' }, state.pos, s.outcome === 'home') / ROUTE_LENGTH;
  // 直接使用本帧的天气采样，避免重复扣时或改写房间快照。
  const simNow = visualTime(now);
  ui.updateNeedsHUD(s, { mode: state.mode, offline: state.offline, simSec: simNow });
  const day = v13Day(climate || MODES[state.mode], simNow, MODES[state.mode].startTod);
  ui.updateProgressHUD({...s, day}, state.pos, simNow, world.weather.sample || {
    phase: state.weatherPhase, remainSec: state.weatherRemainSec,
    precip: state.weatherKind ? { kind: state.weatherKind, liquid: state.weatherLiquid, label: state.weatherLabel } : null,
  });
  if (state.insideTent && handheld.isOpen()) handheld.setOpen(false);
  handheld.update({
    run: s, pos: state.pos, yaw: state.yaw, simSec: simNow, dt: 0.15, day,
    weather: world.weather.sample || { phase: state.weatherPhase, remainSec: state.weatherRemainSec, precip: state.weatherKind ? { kind: state.weatherKind, label: state.weatherLabel } : null },
    trail: diary.trail, remotes, mode: state.mode, nowMs: now,
    canAlert: !state.insideTent && !state.finished && !state.downed && !fly.active && !state.spectating && s.stage === 'active',
  });
  ui.setOnline(onlineCount());
  if (!state.offline && !$('roomRosterPopover')?.hidden) refreshRoomRoster();

  // 罗盘
  const nextWp = state.nav && !state.finished && s.progress ? bearingTarget(s.progress, state.pos) : null;
  if (nextWp) nextWp.routeMeters = Math.round(Math.abs(goal(s.progress).s - project(state.pos).s) * ALT_SCALE);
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
  const beaconCamp = s.tempBeacon ? { x: s.tempBeacon.x, z: s.tempBeacon.z, name: s.tempBeacon.campName }
    : (s.meeting != null && camps[s.meeting] ? camps[s.meeting] : null);
  ui.drawCompass({ yaw: state.yaw, pos: state.pos, nextWp, tracked: meters && !tracked.down ? tracked : null, nearestCamp: beaconCamp || ((state.weatherPhase !== 'sunny' || (s.needs?.temp ?? 37) < 35.5) ? nearestCamp : null), downed });

  updateCoopQuickBar(s);

  // 建议与优先提示：求救 > 平衡风险 > 身体异常 > 环境氛围
  const targetAction = interactionTarget(), dn = targetAction?.dn;
  const bar = $('rescueBar');
  bar.toggleAttribute('hidden', !targetAction?.label || mapView.isOpen() ||
    (!targetAction.urgent && document.body.classList.contains('panorama')));
  if (!bar.hidden) {
    const prompt = (document.body.classList.contains('touch-mode') || matchMedia('(pointer: coarse)').matches ? '' : 'F · ') + targetAction.label;
    if (bar.textContent !== prompt) bar.textContent = prompt;
    if (bar.dataset.kind !== targetAction.k) bar.dataset.kind = targetAction.k;
    bar.classList.toggle('urgent', !!targetAction.urgent);
  }
  const swBtn = $('targetSwitchBtn');
  if (swBtn) {
    const showSw = !bar.hidden && (targetAction?.coopCount || 0) > 1;
    swBtn.hidden = !showSw;
    if (showSw) {
      const swText = `切换目标 (${targetAction.coopCount} 人) ]`;
      if (swBtn.textContent !== swText) swBtn.textContent = swText;
    }
  }

  const touchUi = document.body.classList.contains('touch-mode') || matchMedia('(pointer: coarse)').matches;
  let highPriorityAlert = false;
  if (dn) { highPriorityAlert = true; ui.showAdvice(`🆘 ${dn.name} 倒地求救！距离 ${Math.round(dn.distance * ALT_SCALE)} 游戏米 · 靠近按 F 施救`, 'high'); }
  else if (!$('balancePrompt').hidden) {
    highPriorityAlert = true;
    ui.showAdvice('');
  } else if (localActor.fallLeft) {
    highPriorityAlert = true;
    ui.showAdvice('摔倒了 · 停下后自动起身', 'high');
  } else if (state.mode === 'roam' && (localActor.sliding || localActor.danger > 0.25)) {
    highPriorityAlert = true;
    ui.showAdvice(touchUi ? '脚下打滑 · 点「稳步」减速' : '脚下打滑 · 按 V 稳步减速', 'warn');
  } else if (s.pit) {
    highPriorityAlert = true;
    ui.showAdvice(`陷入雪坑 · ${s.ropePartner ? '可请绳伴拉出，或' : ''}反复挣脱加快自救 · 自行脱困约 ${Math.ceil(s.pit.remainingSec * 4)} 秒`, 'high');
  } else {
    const adv = [];
    const waterSite=s.waterSources?.find(w=>withinReach(state.pos,w));
    if(waterSite && !s.tentId)
      adv.push(waterSite.name+' · '+(waterOffer(waterSite,s.derived).reason || waterSite.condition)+' · 余 '+waterSite.remainingHalf+' 次饮水');
    if (s.tentId && !isTentInteriorActive()) adv.push(`帐内 · 帐篷耐久 ${Math.round(s.tent?.durability ?? 100)} · 打开背包/扎营面板管理`);
    else if (s.task?.kind === 'build') adv.push(s.task.params?.assistName
      ? `${s.task.params.assistName} 正在帮你搭帐 · 站稳不动（剩 ${Math.ceil(s.task.remainingSec)} 秒）`
      : `正在搭建帐篷 · 站稳不动（剩 ${Math.ceil(s.task.remainingSec)} 秒），移动将取消`);
    else if (s.assistingId) {
      const host = remotes.get(s.assistingId)?.t;
      const rem = host?.buildTask ? `（剩 ${Math.ceil(host.buildTask.remainingSec)} 秒）` : '';
      adv.push(`正在帮 ${host?.name || '同伴'} 搭帐${rem} · 移动或按 F 取消`);
    }
    if (s.needs?.warnings?.length) adv.unshift(formatActionableWarnings(s.needs.warnings, { touch: touchUi, inTent: !!s.tentId }));
    if (s.sprintRest && state.mode !== 'roam' && (keys.has('shift') || state.touchSprint))
      adv.push(`体力恢复到 ${MOBILITY[state.mode].resume} 后可加速`);
    if (s.altitude?.level && !(s.needs?.warnings || []).some((w) => w.key === 'altitude'))
      adv.push(`高反 ${s.altitude.level} 级：减缓攀升或回撤`);
    if (!targetAction && legacyStory && !legacyStory.done && !legacyStory.walking &&
        ['npc', 'light'].includes(legacyStory.kind) && distance(legacyStory, state.pos) < 5.25)
      adv.push(s.derived?.food ? '附近有徒步者在求助' : '没有可分给徒步者的压缩食品');
    if (state.offline && savingDisabledReason) adv.unshift('存储不可用，关闭后进度会丢失');
    else if (!s.tentId && !adv.length && (state.mode !== 'trek' || trekGuide.dismissed) && !state.finished && s.activitySec < 23 && s.stats?.distanceUnits < 30)
      adv.push(touchUi
        ? '左手摇杆前进，右手滑动转向 · 沿红旗出村'
        : 'W 前进 · 按住鼠标拖动转向 · M 看图 · 沿红旗出村');
    else if (!adv.length && state.offline && lastSaveAt && now-lastSaveAt < 2000 && s.activitySec > 24 && !state.finished)
      adv.push('进度已保存');
    ui.showAdvice(adv.join('　'));
  }

  const canSpeak = !highPriorityAlert && !targetAction?.urgent && targetAction?.k !== 'finish' && $('hazardBanner').hidden &&
    !state.disconnected && !state.finished && !state.downed && !fly.active && !document.hidden &&
    !anyOverlayBlocking() && !document.body.classList.contains('panorama') && !handheld.isOpen() &&
    $('incidentNote').hidden && $('tentPropMenu').hidden && $('helpPhraseMenu').hidden &&
    !$('needsPanel').classList.contains('expanded') && !self?.bubble;
  updateSelfTalk(canSpeak ? s : null, now);

  const guideBar = $('trekGuideBar');
  if (guideBar) {
    const guideDt = lastGuideNow ? Math.min(0.5, Math.max(0, (now - lastGuideNow) / 1000)) : 0.15;
    lastGuideNow = now;
    if (state.mode === 'trek' && !s.tentId && !trekGuide.dismissed && !state.finished && !state.downed) {
      const nearFullWater = s.derived?.bottles > 0 && (s.waterSources || []).find(w =>
        withinReach(state.pos, w) && waterOffer(w, s.derived).reason === '水瓶已满');
      const offRouteUnits = !state.nav && !s.tentId ? project(state.pos).dist : 0;
      const tip = trekGuide.update(guideDt, {
        touch: touchUi,
        finished: state.finished,
        downed: state.downed,
        inTent: !!s.tentId,
        building: s.task?.kind === 'build' || !!s.assistingId,
        distanceUnits: s.stats?.distanceUnits || 0,
        activitySec: s.activitySec || 0,
        weatherPhase: state.weatherPhase,
        isNight: !!day.isNight,
        headlampOn: !!state.headlampOn,
        hasLamp: !!s.derived?.lamp,
        nearFullWater,
        steady: !!state.steady,
        slope: localActor.lastSlope || 0,
        danger: localActor.danger || 0,
        navOn: !!state.nav,
        offRouteUnits,
        altScale: ALT_SCALE,
      });
      const showGuide = !!tip && !highPriorityAlert && !mapView.isOpen() && !document.body.classList.contains('panorama');
      guideBar.hidden = !showGuide;
      if (showGuide && $('trekGuideText') && $('trekGuideText').textContent !== tip.text) {
        $('trekGuideText').textContent = tip.text;
      }
    } else {
      guideBar.hidden = true;
    }
  }

  if (mapView.isOpen()) mapView.update(mapContext());
  else if (state.nav) ui.drawMinimap({ self: { x: state.pos.x, z: state.pos.z, ry: state.ry, id: state.id, team: s.team, nextId: nextWp?.id }, players: [...remotes.values()].filter((r) => !r.isBot).map((r) => r.t), visible: state.nav });
  if ($('journal')?.open && now - lastInteractHint > 1000) { lastInteractHint = now; refreshJournalNow(); }
  if ($('campDialog')?.open && s.tentId && now - lastDownUi > 600) { lastDownUi = now; renderTentPanel(); }

  ui.showDownOverlay(s, state.mode, simNow, state.offline);

  // Arrival is reversible until the player explicitly reports home.
  if (targetAction?.k === 'finish' && $('stationPrompt').dataset.outcome !== targetAction.outcome) {
    $('stationPrompt').dataset.outcome = targetAction.outcome;
    const detour = targetAction.outcome === 'offRoute';
    $('stationHint').textContent = detour ? '山脚值守站 · 里程碑未集齐，可折返' : '山脚值守站 · 仍可折返接应同伴';
    $('reportLabel').textContent = detour ? '报平安，解锁隐藏结局' : '报平安，结束个人行程';
  }
  $('stationPrompt').toggleAttribute('hidden',mapView.isOpen() || targetAction?.k !== 'finish');

  // 飞天巡览入口只在测试模式的离线未结算局显示
  if ($('flyBtn')) $('flyBtn').hidden = !flyTestEnabled || !state.offline || state.finished || state.spectating;

  // 环境暗角与雾
  updateStormFx();
}

bindClick('rescueBar', doInteractF);

let framePrev = 0, frames = 0, frameStart = 0, longest = 0, slowFrames = 0;
function measureFrames(now) {
  if (!framePrev || now - framePrev > 1500) { framePrev = frameStart = now; frames = longest = slowFrames = 0; return; }
  if (now - framePrev > (frameGate.limit === 30 ? 40 : 19)) slowFrames++;
  longest = Math.max(longest, now - framePrev); framePrev = now; frames++;
  if (now - frameStart < 1000) return;
  const fps = Math.round(1000 * frames / (now - frameStart));
  // Use the same quality thresholds relative to a deliberate 30 FPS cap.
  const budgetFps = frameGate.limit === 30 ? fps * 2 : fps;
  if (world.budget.sample(budgetFps, slowFrames, document.hidden || anyOverlayBlocking())) world.resize();
  const canvas = renderer.domElement;
  $('performanceNote').textContent = `${fps} FPS · 最慢帧 ${Math.round(longest)} ms · ${canvas.width}×${canvas.height} · ${state.offline ? '离线' : pingMs == null ? '联机' : '往返 ' + pingMs + ' ms'}`;
  frameStart = now; frames = longest = slowFrames = 0;
}
let pingMs = null;
net.on('pong', (m) => { pingMs = Math.round(performance.now() - m.ts); ui.setPing(pingMs); });
setInterval(() => { if (!state.offline && net.joined) net.send({ t: 'ping', ts: performance.now() }); }, 2500);
addEventListener('resize', () => { if (!$('fitting').open) world.resize(); mapView?.resize?.(); packPhysics.resize(); });

// 离线试玩前：即使尚未点离线独行，也把 #continueBtn 状态准备好
$('joinStatus').textContent = '山脉已就绪 · 请选择模式与采购清单';
refreshContinueButton();
renderLobbyNow();
probeLocalClient();
pollLobbyRooms();
setInterval(pollLobbyRooms, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) probeLocalClient();
pollLobbyRooms(); });
function setPrepStage(stage) {
  const ov = $('joinOverlay');
  if (!ov) return;
  ov.dataset.prepStage = stage;
  packPhysics.setActive(stage === 'gear' && !ov.hidden);
  if (stage === 'gear') packPhysics.syncCart(shop.getCart());
}
$('openGearBtn')?.addEventListener('click', () => setPrepStage('gear'));
$('closeGearBtn')?.addEventListener('click', () => setPrepStage('title'));
$('joinOverlay')?.addEventListener('click', (e) => {
  if ($('joinOverlay').dataset.prepStage === 'gear' && e.target === $('joinOverlay')) {
    setPrepStage('title');
  }
});
// 若本页 sessionStorage 有联机恢复 token 且 URL 带 resume 参数则自动恢复（正常刷新不会自动跳走，留给用户选）
try {
  const params = new URLSearchParams(location.search);
  const saved = JSON.parse(sessionStorage.getItem('aotai-v14-resume') || 'null');
  if (saved?.token && params.get('resume') === '1') {
    $('mode').value = saved.mode;
    diagnostics.begin();
    net.resume({ mode: saved.mode, token: saved.token });
    ui.setJoinStatus('正在凭本机凭据恢复联机原局…');
  } else if (saved?.token) {
    // 刷新页面时提供一键恢复提示，不强行跳过采购页；也可直接凭本机 token 点击恢复
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'resumeOnlineBtn'; btn.className = 'pill-btn';
    btn.textContent = `恢复联机原局（${MODES[saved.mode]?.name || saved.mode}）`;
    btn.onclick = () => {
      $('mode').value = saved.mode;
      diagnostics.begin();
      initAudioOnce();
      net.resume({ mode: saved.mode, token: saved.token });
      ui.setJoinStatus('正在凭本机凭据恢复联机原局…');
      btn.remove();
    };
    $('resumeNote')?.appendChild(btn);
  }
} catch {}

// A suspended audio device can require another real gesture after a tab switch.
addEventListener('pointerdown', () => {
  if (state.joined && (!audioSys || audioSys.ctx?.state === 'suspended')) initAudioOnce();
});
// Browsers unlock WebAudio after the first gesture; start the title march then.
addEventListener('pointerdown', () => { if (!state.joined) initMusic(); }, { passive: true });
addEventListener('keydown', () => { if (!state.joined) initMusic(); });
syncMusicUi();

let titlePreviewCam = null;
let titlePreviewFeet = null;
let titlePreviewPhase = 0;

function updateTitlePreview(dt) {
  if (!titlePreviewCam || !titlePreviewFeet) return;
  if (!reduceMotion.matches) titlePreviewPhase += dt * 0.16;
  const yaw = START_YAW + Math.sin(titlePreviewPhase) * 0.16;
  titlePreviewCam.position.set(
    titlePreviewFeet.x - 10.5 * Math.sin(yaw),
    titlePreviewFeet.y + 4.4 + Math.sin(titlePreviewPhase * 0.7) * 0.35,
    titlePreviewFeet.z - 10.5 * Math.cos(yaw),
  );
  titlePreviewCam.lookAt(
    titlePreviewFeet.x + 26 * Math.sin(START_YAW + 0.12),
    titlePreviewFeet.y + 6.2,
    titlePreviewFeet.z + 26 * Math.cos(START_YAW + 0.12),
  );
  world.syncDayTime(0.275, 1080);
  world.update(dt, titlePreviewCam.position, titlePreviewFeet);
  renderer.render(scene, titlePreviewCam);
}

// Prepare the terrain and programs behind the live title screen. No player or room is advanced.
async function warmSpawn() {
  const inShop = () => !state.joined && !$('fitting').open && !document.hidden;
  if (!inShop()) return;
  const p = routePointByDist(8);
  const feet = new THREE.Vector3(p.x, surfaceHeightAt(p.x, p.z), p.z);
  const preview = camera.clone();
  titlePreviewCam = preview;
  titlePreviewFeet = feet;
  preview.position.set(feet.x - 10.5 * Math.sin(START_YAW), feet.y + 4.4, feet.z - 10.5 * Math.cos(START_YAW));
  preview.lookAt(feet.x + 26 * Math.sin(START_YAW + 0.12), feet.y + 6.2, feet.z + 26 * Math.cos(START_YAW + 0.12));
  world.syncDayTime(0.275, 1080);
  world.update(0, preview.position, feet);
  await renderer.compileAsync(scene, preview);
  if (inShop()) { renderer.render(scene, preview); diagnostics.prewarmed(); }
}
const idle = window.requestIdleCallback?.bind(window) ?? ((fn) => setTimeout(fn, 50));
let preparing = null, prepared = false;
function prepareScene() {
  if (prepared || state.joined || $('fitting').open || document.hidden) return;
  return preparing ??= warmSpawn()
    .catch(error => console.warn('场景预热跳过', error))
    .finally(() => { prepared = true; });
}
// A fast click can otherwise make the first gameplay frame synchronously
// wait for pending shaders. Keep the shop visible and the simulation stopped.
async function prepareDeparture() {
  const overlay = $('joinOverlay');
  overlay.inert = true;
  ui.setJoinStatus('正在准备山景…');
  initAudioOnce();
  let timeout;
  try {
    await Promise.race([prepareScene(), new Promise(resolve => { timeout = setTimeout(resolve, 4000); })]);
  } finally {
    clearTimeout(timeout);
    overlay.inert = false;
  }
}
idle(prepareScene, { timeout: 250 });
idle(() => { if (!state.joined) ui.reliefCanvas(); });

// Interpolate presentation only. Saves and the room's needs / hazards keep
// their fixed time step. Limit extrapolation during network stalls.
function visualTime(now = performance.now()) {
  if (!run) return 0;
  const elapsed = run.simSec || 0;
  if (state.disconnected || (state.finished && !state.spectating)) return elapsed;
  if (state.offline && solo)
    return solo.simSec + Math.max(0, Math.min(.25, solo._accum || 0));
  if (state.spectating && spectatorTime)
    return spectatorTime.simSec + Math.min(.6, Math.max(0, now - spectatorTime.at) / 1000);
  return elapsed + Math.min(1, Math.max(0, now - (run._syncAt ?? now)) / 1000);
}
let sceneTime = 0;
function tick(frameTime) {
  requestAnimationFrame(tick);
  const rawDt = clock.getDelta();
  const dt = Math.max(0.0001, Math.min(rawDt, 0.05));
  if (!state.joined || !self || run?.stage === 'shopping') {
    if (prepared && !$('joinOverlay')?.hidden && !$('fitting')?.open && !document.hidden) {
      if (frameGate.take(frameTime)) updateTitlePreview(dt);
    }
    return;
  }

  const workStart = performance.now();
  const draw = frameGate.take(frameTime);
  // 离线模拟时间只在游戏活动且页面可见时推进；飞天巡览期间暂停体能/时间消耗
  if (state.offline && solo && !document.hidden) {
    if (fly.active || arriving) solo.lastWall = Date.now();
    else solo.tick(Date.now());
  }
  if (arriving && (state.downed || state.finished || run?.stage !== 'active')) finishArrival();
  if (arriving) {
    self.root.position.copy(state.pos);
    self.root.rotation.y = state.ry;
    if (!state.offline && frameTime - lastNet > 115) {
      lastNet = frameTime;
      sendPosNow();
    }
  } else if (!fly.active) updateLocal(dt);
  if (!run) {
    if (self) { self.root.visible = false; }
    if (draw) {
      world.update(dt, camera.position, state.pos);
      renderer.render(scene, camera);
    }
    return;
  }
  updateRemotes(dt, frameTime);
  const storySec = visualTime();
  // 轨迹与天气日记
  if (run && !state.finished && !state.disconnected && !fly.active) {
    const lastPt = diary.trail.at(-1);
    if (!lastPt || Math.hypot(lastPt[0] - state.pos.x, lastPt[1] - state.pos.z) > 4) {
      diary.trail.push([+state.pos.x.toFixed(1), +state.pos.z.toFixed(1)]);
      if (diary.trail.length > 1800) diary.trail.splice(0, 300);
    }
    const ph = state.weatherPhase; diary.sky.add(ph === 'storm' ? state.weatherLabel || '风雪' : ph === 'warning' ? `${state.weatherLabel || '天气'}预警` : world.weather.label);
    if (climate) {
      applyWeatherState(sampleV13(climate,storySec,state.pos));
    }
    if (state.offline && saveDirty && performance.now() - lastSaveAt > 30000) maybeSaveNow('30 秒自动检查点');
  }
  if (state.offline && solo && run) run.simSec = solo.simSec;

  const modeTime = MODES[state.mode];
  const dayRes = v13Day(climate || modeTime, storySec, modeTime.startTod);
  const flyTod = fly.active && fly.light !== 'room'
    ? (fly.light === 'dawn' ? 0.285 : fly.light === 'dusk' ? 0.742 : 0.42)
    : dayRes.timeOfDay;
  const isNight = fly.active && fly.light !== 'room' ? false : dayRes.isNight;
  if (fly.active && fly.light !== 'room') {
    applyWeatherMsg({ phase: 'sunny', remainSec: 999 });
  } else if (fly.active && climate) {
    applyWeatherState(sampleV13(climate, storySec, fly.ground));
  }
  let light = recovered.update(state, storySec, dt, camera, isNight);
  let nearest = light ? distance(light.root.position, state.pos) : 45;
  for (const {isBot,hiker} of remotes.values()) {
    if (!isBot || !hiker.root.visible || !hiker.headlamp.visible) continue;
    const range = distance(hiker.root.position, state.pos);
    if (range < nearest) { light = hiker; nearest = range; }
  }
  scenery.update(state, legacyStory, remotes, frameTime / 1000, dt, isNight ? light : null, localActor);
  if (fly.active) updateFly(dt);
  else { updateCamera(dt); updateHeadlamp(dt); }
  if (!document.hidden) arrival?.advance(Math.min(rawDt, .3));
  if (arriving) {
    const blend = arrival.updateCamera();
    if (blend === 1) finishArrival();
    else {
      if (state.firstPerson || camera.position.distanceTo(state.pos) < .85) self.root.visible = false;
      fpRig.root.visible = false;
    }
  }
  world.syncDayTime(flyTod, modeTime.dayLen);
  world.weather.mode = state.mode;
  world.weather.simSec = storySec;
  world.weather.seed = climate?.seed ?? 0;
  world.weather.clearAir = fly.active && fly.light !== 'room';
  const watched = state.spectating && remotes.get(spectatingId);
  const focus = fly.active ? fly.ground : (watched ? watched.hiker.root.position : state.pos);
  if (watched && climate) applyWeatherState(sampleV13(climate,storySec,focus));
  updateMemorialModels(focus);
  if (narrative) {
    try {
      const sharing = !state.spectating && legacyStory && withinReach(state.pos, legacyStory) &&
        (legacyStory.done ? storySec - legacyStory.recovery?.startSim < 5 : canShareFood(findNearbyNarrative()));
      narrative.update({
        pos:focus, journal:run.journal, headlampOn:watched?watched.t.lampOn:state.headlampOn,
        weatherPhase:state.weatherPhase, simSec:storySec, simplifyVictims:$('simplifyVictims').checked,
        reducedMotion:reduceMotion.matches, mode:state.mode, hidePrompt:sharing || !$('incidentNote').hidden
      },camera,dt);
    } catch (e) { if (!narrative._err) { narrative._err=true; console.warn(e); } }
  }
  supplyModels.update(run?.waterSources || [], focus);
  trailSigns.update(run?.hazards||[],run?.waterSources||[],focus,storySec,reduceMotion.matches,
    state.nav && !state.finished && !document.body.classList.contains('panorama'));

  // Show the brace window on the same frame as the slip, even between HUD refreshes.
  const walking = run.stage === 'active' && !arriving && !fly.active && !state.spectating &&
    !state.disconnected && !state.insideTent && !state.downed && !run.pit && !run.evac;
  ui.updateBalancePrompt(walking ? localActor : null);
  if (!arriving && nowMs() - lastHud > 150) { lastHud = nowMs(); updateHUDFrame(dt, nowMs()); }
  updateTentInteriorHud();
  updateAudioLocal(dt,focus,watched,walking);
  updateMusicLocal(dt);
  // 近景气泡尺寸限制
  for (const h of [self, ...[...remotes.values()].map((r) => r.hiker)]) {
    if (!h) continue;
    if (h.bubble) {
      h.bubble.age += dt;
      h.bubble.sprite.material.opacity = Math.max(0, 1 - Math.max(0, h.bubble.age - 3.6) / 0.9);
      if (h.bubble.age > 4.5) {
        h.root.remove(h.bubble.sprite);
        disposeSprite(h.bubble.sprite);
        h.bubble = null;
      } else if (h.root.visible) {
        placeHikerBubble(h, camera, null, { noFlip: h === self, baseY: h.aiMaterials ? HIKER_HEIGHT + .10 : undefined });
      }
    }
  }
  // Only skip expensive 3D work. Movement, room ticks, audio and input
  // above continue on every browser callback, including while reading the map.
  sceneTime += dt;
  const paused = state.finished || state.disconnected || document.hidden || anyOverlayBlocking();
  if (paused) diagnostics.pause();
  if (!draw) return;
  measureFrames(frameTime);
  const stepScene = Math.min(sceneTime, .1);
  sceneTime = 0;
  if (isTentInteriorActive()) {
    const tOcc = run.tent?.occupants || [];
    const mateId = tOcc.find((id) => String(id) !== String(state.id));
    let mateEnv = null;
    if (mateId != null) {
      const rem = remotes.get(mateId)?.t || remotes.get(Number(mateId))?.t || null;
      const det = (run.tent?.occupantDetails || []).find((o) => String(o.id) === String(mateId));
      mateEnv = {
        id: mateId,
        name: det?.name || rem?.name || '同伴',
        color: rem?.color || '#7fdcff',
        loadout: rem?.loadout || 'balanced',
        taskKind: det?.taskKind || null,
        injured: !!rem?.injured,
        shiver: !!rem?.shiver,
        lampOn: !!rem?.lampOn,
      };
    }
    tentInterior.render(stepScene, run, {
      storm: state.weatherIntensity,
      nightMix: world.dayInfo.nightMix,
      timeOfDay: flyTod,
      reducedMotion: reduceMotion.matches,
      mate: mateEnv,
      selfColor: self?.color || state.color || '#e54f29',
      selfLoadout: self?.loadout || run?.loadout || 'balanced',
    });
  } else {
    const focusHiker = fly.active ? null : watched?.hiker ?? self;
    world.update(stepScene, camera.position, focus, trailSigns.air, focusHiker);
    // Under the map, maintain input, simulation, and network updates at the normal rate.
    if (!mapView.isOpen() || frameTime - lastMapBackground >= 100) {
      renderer.render(scene, camera);
      lastMapBackground = frameTime;
    }
  }
  if (!paused) diagnostics.sample(frameTime,performance.now()-workStart,state.offline,pingMs);
}
let lastMapBackground = 0;
function nowMs() { return performance.now(); }
tick();
