// 鳌太线 v1.4 权威规则核心。浏览器离线与服务器联机共用同一 Room。
import { START_YAW, headingAt, byId, WAYPOINTS as W, routePointByDist, LIMIT_X, LIMIT_Z, ALT_SCALE, worldYToAlt, RIDGE_START, RIDGE_END } from './mountain.js';
import { heightAt, BRIDGE, LAKE_WATER_Y, lakeShoreDistance } from './height.js';
import { freshProgress, stamp, goal, canFinish, stationOutcome, visit, distance, nearestWaypoint, camps, project } from './progress.js';
import {
  MODES, ITEMS, PROTOCOL, RULES_VERSION, validateCart, matchPresetId, derive, recompute, massTier, hasWorking, itemMass,
} from './catalog.js';
import {
  createInventory, totalMass, findItem, consume, addStack, consumeFuel, fuelOf, addWaterServings,
  damageItem, repairItem, transferItem, dropItem, qtyOf, countKind,
} from './inventory.js';
import {
  freshBody, stepNeeds, eatDry, drinkWater, applyCooked, tempStageOf, treatInjury, addInjury,
  downCause, reviveNeeds, restrictions, clamp, injuryLabel, STAGE_LABEL,
} from './needs.js';
import { MOBILITY, canRush, crossingStep } from './mobility.js';
import { fallThresholds, gradient } from './movement.js';
import { v13Front, sampleV13, v13Day } from './weather.js';
import { hazardPlan, currentHazards, applyHazards, freshHazardFlags } from './hazards.js';
import {
  WATER_SOURCES, WATER_BY_ID, withinReach, waterOffer, waterView, waterIsDry, nearestWaterSources,
  STORY_NODE_BY_ID, STORY_NODES, STORIES, ENV_TRACES, narrativeNodes, nearNarrativeNode,
  HAZARD_BY_KIND,
} from './sites.js';
import {
  evaluateCamp, terrainLabel, wearPerSecond, buildDuration, BUILD_SECONDS, taskDuration, taskPreview, sleepSimSeconds,
  STOVE_TASKS, WARM_GAIN,
} from './camp.js';
import { recoveryPlan } from './stories.js';
import { encounterSite, encounterYaw, readView } from './encounters.js';
import { createParty, stepHikers, hikerView, encounterHiker, departEncounter, hailHiker, offeredHiker, takeOffer } from './hikers.js';
import { plain, clone } from './util.js';

export const SIM_STEP = 0.25;
export const OFFLINE_GRACE_SEC = 180;
export const EVAC_SECONDS = 30;
export const HELP_COOLDOWN_SEC = 12;
export const HELP_EXPIRE_SEC = 20;
export const RENDEZVOUS_WINDOW_SEC = 300;
export const RENDEZVOUS_DIST = 14;
export const HELP_PHRASES = {
  wait: '等我一下',
  follow: '跟我来',
  needFood: '缺食物',
  danger: '这里危险',
};
const SAVE_FIELDS = [
  'id', 'name', 'color', 'connected', 'stage', 'mode', 'runId', 'version', 'receipt', 'cart', 'inventory', 'massG',
  'weightTier', 'needs', 'injuries', 'warmUntilSim', 'protectionUntilSim', 'altitude', 'warningHold', 'trends',
  'activity', 'activitySince', 'lastCause', 'activitySec', 'startedSim', 'x', 'y', 'z', 'ry', 'mv', 'progress',
  'stats', 'tentId', 'team', 'invite', 'meeting', 'down', 'outcome', 'result', 'evac', 'task', 'linked',
  'ropePartner', 'carryingId', 'carriedBy', 'assisted', 'helpUntilSim', 'helpText', 'journal', 'waterUsed',
  'decisions', 'rescueLog', 'hazardFlags', 'altitudeEvents', 'lastMoveSim', 'lastSlope', 'stoveAccess', 'track',
  'sprintRest', 'nextJumpSim', 'noRecoveryUntil', 'lock',
  'lampOn', 'shoeDurability', 'lastFallSim', 'inStorm', 'lastSafe', 'lastSafeSim', 'routeTrace', 'maxRequest', 'offlineRemainSec', 'offlineSinceWall', 'warnedTent',
];

function freshStats() {
  return {
    falls: 0, downs: 0, lifted: 0, rescuedByTeam: 0, rescueOthers: 0, npc: 0, watch: 0, together: 0, gifts: 0,
    builds: 0, assistedBuilds: 0, rendezvous: 0, cook: 0, melt: 0, dry: 0, treat: 0, repair: 0, clues: 0, safe: false,
    distanceUnits: 0, storms: 0,
  };
}

export function freshPlayerState(p, room) {
  const spawn = routePointByDist(8);
  const body = freshBody();
  Object.assign(p, {
    stage: 'shopping', runId: null, version: p.version || 0, receipt: null, cart: {}, inventory: [], massG: 1800,
    weightTier: 'ultralight', derived: derive([], room.mode), needs: body.needs, injuries: body.injuries,
    body, warmUntilSim: 0, protectionUntilSim: 0, altitude: body.altitude, warningHold: {}, trends: body.trends,
    activity: 'shopping', activitySince: room.simSec, activitySec: 0, startedSim: room.simSec,
    x: spawn.x, y: heightAt(spawn.x, spawn.z), z: spawn.z, ry: START_YAW, mv: 0,
    progress: freshProgress(), stats: freshStats(), tentId: null, team: null, invite: null, meeting: null,
    down: null, outcome: null, result: null, evac: null, task: null, linked: null, ropePartner: null,
    carryingId: null, carriedBy: null, assistingId: null, assistingRun: null, assisted: false,
    helpUntilSim: 0, helpText: '', helpCallId: null, helpKind: 'wait', tempBeacon: null,
    journal: { clues: [], reported: [], memorialized: [] }, waterUsed: {}, decisions: [], rescueLog: [],
    sprintRest: false, nextJumpSim: 0, noRecoveryUntil: 0, lock: false,
    hazardFlags: freshHazardFlags(), altitudeEvents: [], lastMoveSim: -1e9, lastSlope: 0,
    stoveAccess: [], track: [], warnedTent: false, receipts: new Map(), maxRequest: 0, connected: true,
    offlineRemainSec: null, offlineSinceWall: null, lastPosWall: -1e9, lastStateSyncSim: room.simSec,
    pendingNotices: [], lastRescueAtSim: -1e9, lastHelpAtSim: -1e9, pendingDown: null,
  });
  return p;
}

export function brief(p, viewer = null, includeTrack = true) {
  const sameTeam = !!(viewer && p.team && p.team === viewer.team && viewer.id !== p.id);
  const b = {
    id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, z: p.z, ry: p.ry, mv: p.mv,
    runId: p.runId, stage: p.stage, team: p.team, outcome: p.outcome, connected: p.connected,
    offlineRemainSec: p.offlineRemainSec, lastSyncSim: p.lastMoveSim, activity: p.hazardFlags?.pit && !p.down ? 'trapped' : p.activity,
    down: p.down ? { id: p.down.id, cause: p.down.cause, remainingSec: Math.max(0, Math.ceil(p.down.remainingSec)), wp: p.down.wp } : null,
    tentId: p.tentId, carriedBy: p.carriedBy, tool: p.derived?.poles ? 'poles' : 'none',
    airborne: !!p.motion?.airborne, steady: !!p.motion?.steady, slope: p.lastSlope || 0,
    sliding: !!p.motion?.sliding,
    fallLeft: clamp(Number.isFinite(p.motion?.fallLeft) ? p.motion.fallLeft : 0, 0, 8),
    fallYaw: clamp(Number.isFinite(p.motion?.fallYaw) ? p.motion.fallYaw : 0, -Math.PI * 2, Math.PI * 2),
    tumbling: !!p.motion?.tumbling,
    exhausted: !!p.motion?.exhausted || !!p.lock,
    loadout: p.massG < 10000 ? 'light' : p.massG <= 20000 ? 'balanced' : 'heavy',
    injured: (p.injuries || []).some((i) => (i.type === 'sprain' || i.type === 'fracture') && !i.treated),
    // Send a smooth intensity so nearby players start to show chills before
    // the mild hypothermia threshold, then shake more visibly as temp drops.
    shiver: clamp((36.1 - (p.needs?.temp ?? 37)) / 1.5, 0, 1), fatigue: Math.round(100 - (p.needs?.energy ?? 100)),
    lampOn: !!(p.lampOn && p.derived?.lamp),
  };
  if (p.task?.kind === 'build') {
    b.buildTask = {
      x: p.task.params.x, z: p.task.params.z, tentId: p.task.params.tentId,
      remainingSec: +Math.max(0, p.task.remainingSec).toFixed(1),
      durationSec: p.task.durationSec,
      assistBy: p.task.params.assistBy || null,
      assistName: p.task.params.assistName || null,
    };
  }
  if (p.assistingId) b.assistingId = p.assistingId;
  if (sameTeam) {
    if (p.tentId && p.tentId === viewer.tentId) {
      b.injuries = (p.injuries || []).map(({id, type, treated}) => ({id, type, treated}));
    }
    b.teamInfo = {
      temp: +p.needs.temp.toFixed(1), health: Math.round(p.needs.health), stamina: Math.round(p.needs.stamina),
      risk: p.needs.warnings.map((w) => w.label), help: p.helpUntilSim > (p._roomSim || 0) ? { callId: p.helpCallId, kind: p.helpKind || 'wait', text: p.helpText, untilSim: p.helpUntilSim } : null,
      routeStage: p.progress.stage, nextLandmark: goal(p.progress).name,
      intent: p.activity, expiresSim: p.helpUntilSim, ropePartner: p.ropePartner, linked: p.linked,
      ...(includeTrack ? { track: p.track.slice(-90) } : {}),
    };
  }
  return b;
}

export function snapshot(p, room) {
  const tent = room.tents.get(p.tentId);
  const stoves = tent ? [...tent.occupants].map(id => room.players.get(id))
    .filter(owner => room.canUseStove(p, owner))
    .map(owner => {
      const user = room.stoveUser(owner.id);
      return {
        id: owner.id, name: owner.name, fuel: fuelOf(owner.inventory), busy: !!user,
        busyById: user?.id || null, busyByName: user?.name || null,
        busyTask: user?.task?.kind || null, busyRemainSec: user?.task ? Math.ceil(user.task.remainingSec) : 0,
      };
    }) : [];
  const sameTeam = p.team ? [...room.players.values()].find((q) => q !== p && q.team === p.team) : null;
  return {
    protocol: PROTOCOL, rulesVersion: RULES_VERSION, version: p.version, runId: p.runId, mode: p.mode,
    maxRequest: p.maxRequest || 0, nextRequestId: (p.maxRequest || 0) + 1,
    stage: p.stage, outcome: p.outcome, result: p.result, simSec: +room.simSec.toFixed(3), activitySec: +p.activitySec.toFixed(2),
    startedSim: p.startedSim, receipt: p.receipt, cart: p.cart, inventory: plain(p.inventory), massG: p.massG,
    weightTier: p.weightTier, derived: plain(p.derived), needs: plain(p.needs), injuries: plain(p.injuries),
    altitude: plain(p.altitude), warmUntilSim: p.warmUntilSim, protectionUntilSim: p.protectionUntilSim,
    activity: p.activity, task: p.task ? { ...p.task, params: plain(p.task.params) } : null,
    x: p.x, y: p.y, z: p.z, ry: p.ry, mv: p.mv, progress: plain(p.progress), stats: plain(p.stats),
    tentId: p.tentId, tent: p.tentId ? room.tentView(p.tentId, p.id) : null,
    team: p.team, invite: p.invite && p.invite.untilSim > room.simSec ? plain(p.invite) : null,
    meeting: p.meeting, down: plain(p.down), evac: plain(p.evac),
    linked: p.linked, ropePartner: p.ropePartner, carryingId: p.carryingId, carriedBy: p.carriedBy,
    assistingId: p.assistingId || null,
    assisted: p.assisted, helpUntilSim: p.helpUntilSim, helpText: p.helpText,
    helpCallId: p.helpCallId || null, helpKind: p.helpKind || 'wait',
    tempBeacon: p.tempBeacon && p.tempBeacon.untilSim > room.simSec ? plain(p.tempBeacon) : null,
    activeHelpCalls: room.activeHelpCallsFor(p),
    helpReplies: room.activeRepliesFor(p),
    journal: plain(p.journal), waterUsed: plain(p.waterUsed), decisions: plain(p.decisions),
    rescueLog: plain(p.rescueLog), altitudeEvents: plain(p.altitudeEvents), stoveAccess: plain(p.stoveAccess),
    stoves, hazardEffects: plain(p.hazardEffects ?? null),
    pit: p.hazardFlags?.pit ? plain(p.hazardFlags.pit) : null, hazards: plain(currentHazards(room, p)),
    weather: room.weatherAt(p), day: room.dayAt(), front: plain(room.front),
    waterSources: WATER_SOURCES.map((w) => waterView(w, room.seed, p.waterUsed[w.id] || 0)),
    journalClues: plain(p.journal), cluesKnown: room.narrativeKnown(p), teammate: sameTeam ? brief(sameTeam, p, false) : null,
    ...(p.outcome ? { routeTrace: [...(p.routeTrace || []),[+p.x.toFixed(1),+p.z.toFixed(1)]] } : {}),
    offlineRemainSec: p.offlineRemainSec, connected: p.connected,
    marks: [...room.marks.values()].filter(mk => mk.expiresSim > room.simSec &&
      (mk.teamId ? mk.teamId === p.team : mk.ownerId === p.id)).map(plain),
    memorials: room.publicMemorials(),
    drops: room.drops.filter((d) => d.ownerId === p.id && d.runId === p.runId).map(plain),
    lock: !!p.lock, sprintRest: !!p.sprintRest, nextJumpSim: p.nextJumpSim || 0,
    warnings: plain(p.needs.warnings), restrictions: restrictions(p), lastSlope: p.lastSlope,
    room: { simSec: +room.simSec.toFixed(3), seed: room.seed, dayLenSec: MODES[room.mode].dayLen },
    allTents: [...room.tents.values()].map((t) => ({
      id: t.id, uid: t.uid, ownerId: t.ownerId, tentId: t.tentId, x: t.x, y: t.y, z: t.z, ry: t.ry,
      durability: +t.durability.toFixed(1), occupants: [...t.occupants], capacity: ITEMS[t.tentId].capacity,
    })),
    allDrops: room.drops.map((d) => ({ id: d.id, uid: d.uid, itemId: d.item.id, ownerId: d.ownerId, runId: d.runId, x: d.x, y: d.y, z: d.z })),
    shoeDurability: p.shoeDurability ?? 100, lampOn: !!p.lampOn,
  };
}

export class Room {
  constructor(mode, send, now = Date.now(), seed = 1, opts = {}) {
    this.mode = Object.hasOwn(MODES, mode) ? mode : 'roam';
    this.send = typeof send === 'function' ? send : () => {};
    this.players = new Map();
    this.entries = [];
    this.seed = Number.isFinite(seed) ? seed : 1;
    this.startWall = now;
    this.epochWall = now;
    this.lastWall = now;
    this.simSec = 0;
    this._accum = 0;
    this.serial = 0;
    this.uidSeq = 0;
    this.offline = !!opts.offline;
    this.front = v13Front(this.seed, this.mode);
    this.hazardPlan = hazardPlan(this.seed, this.mode, this.front);
    this.tents = new Map();
    this.drops = [];
    this.marks = new Map();
    this.memorials = [];
    this.onMemorial = opts.onMemorial;
    this.helpCalls = new Map();
    this.pendingRendezvous = [];
    this.trackStamp = -1;
    this.stateStamp = -1;
    this.presenceStamp = -1;
    this.lastDay = v13Day(this.front, 0, MODES[this.mode].startTod);
    this.backgroundHikers = opts.bots !== false;
    this.nextParty = 0;
    this.hikers = this.backgroundHikers ? createParty(this.seed) : [];
    this.legacy = { story: null, storyIndex: 0, nextStorySim: 45, travellers: [], npcDoneRuns: new Set() };
    this.version = 1;
    this._save = null;
  }
  nextUid(prefix = 'it') { return `${prefix}-${this.seed}-${++this.uidSeq}`; }
  _roomSim() { return this.simSec; }
  broadcast(msg, except) { for (const p of this.players.values()) if (p.id !== except && p.stage !== 'expired') this.send(p.id, msg); }
  _emit(id, msg) { this.send(id, msg); }
  sync(p, extra = {}) {
    if (!p || p.stage === 'expired') return;
    p.version++;
    this._emit(p.id, { t: 'state', state: snapshot(p, this), ...extra });
  }
  syncBoth(...ps) { for (const p of ps) if (p) this.sync(p); this.syncPresence(); }
  syncPresence(force = false) {
    if (!force && this.presenceStamp === Math.floor(this.simSec * 2)) return;
    this.presenceStamp = Math.floor(this.simSec * 2);
    for (const p of this.players.values()) {
      if (p.stage === 'expired') continue;
      const players = [...this.players.values()].filter((q) => q.stage !== 'expired').map((q) => brief(q, p));
      this._emit(p.id, { t: 'presence', players, simSec: +this.simSec.toFixed(3) });
    }
  }
  weatherAt(p) { return sampleV13(this.front, this.simSec, p); }
  wallNow() { return this.epochWall ?? (this.startWall + this.simSec * 1000); }
  weatherIntensity(p) { return this.weatherAt(p).intensity; }
  dayAt() { return v13Day(this.front, this.simSec, MODES[this.mode].startTod); }
  addDecision(p, kind, text, data = null) {
    p.decisions.push({ atSim: +this.simSec.toFixed(2), kind, text, data });
    if (p.decisions.length > 120) p.decisions.shift();
  }
  occupancy() {
    const out = [];
    for (const t of this.tents.values()) out.push({ id: t.id, ownerId: t.ownerId, x: t.x, z: t.z, tent: true });
    for (const p of this.players.values()) if (p.task?.kind === 'build') out.push({ id: 'build-' + p.id, ownerId: p.id, x: p.task.params.x, z: p.task.params.z, reservation: true });
    return out;
  }
  tentView(id, viewerId) {
    const t = this.tents.get(id);
    if (!t) return null;
    const owner = this.players.get(t.ownerId);
    const viewer = this.players.get(viewerId);
    const view = {
      id: t.id, uid: t.uid, ownerId: t.ownerId, ownerName: owner?.name || '离开的行者', tentId: t.tentId, x: t.x, y: t.y, z: t.z,
      ry: t.ry, durability: +t.durability.toFixed(1), maxDurability: 100, occupants: [...t.occupants],
      capacity: ITEMS[t.tentId].capacity, memorialPending: !!t.memorialPending, createdAtSim: t.createdAtSim,
      isOwner: t.ownerId === viewerId, myTent: viewer?.tentId === id,
    };
    if (viewer && t.occupants.has(viewerId)) {
      view.occupantDetails = [...t.occupants].map((oid) => {
        const o = this.players.get(oid);
        if (!o) return null;
        const hasStove = !!o.derived?.stove;
        const user = hasStove ? this.stoveUser(o.id) : null;
        return {
          id: o.id, name: o.name, isOwner: o.id === t.ownerId,
          busy: !!o.task, taskKind: o.task?.kind || null,
          remainSec: o.task ? Math.ceil(o.task.remainingSec) : 0,
          hasStove, fuel: hasStove ? fuelOf(o.inventory) : 0,
          stoveAuthorized: !!(hasStove && this.canUseStove(viewer, o)),
          stoveBusyBy: user?.name || null,
        };
      }).filter(Boolean);
    }
    return view;
  }
  activeHelpCallsFor(p) {
    if (!p || p.stage !== 'active') return [];
    const out = [];
    for (const call of this.helpCalls.values()) {
      if (call.untilSim <= this.simSec || call.fromId === p.id) continue;
      const caller = this.players.get(call.fromId);
      if (!caller || caller.runId !== call.fromRun || caller.stage !== 'active' || caller.outcome) continue;
      const myReply = call.replies.get(p.id);
      out.push({
        callId: call.id, fromId: call.fromId, fromRun: call.fromRun, fromName: call.fromName,
        kind: call.kind, text: call.text, x: call.x, z: call.z, untilSim: call.untilSim,
        sameTeam: !!(p.team && p.team === caller.team),
        myReply: myReply ? { replyKind: myReply.replyKind, campIndex: myReply.campIndex, campName: myReply.campName } : null,
      });
    }
    return out;
  }
  activeRepliesFor(p) {
    if (!p || p.stage !== 'active' || !p.helpCallId) return [];
    const call = this.helpCalls.get(p.helpCallId);
    if (!call) return [];
    const out = [];
    for (const r of call.replies.values()) {
      if (r.untilSim <= this.simSec || r.settled) continue;
      out.push({
        callId: r.callId, fromId: r.fromId, fromName: r.fromName, replyKind: r.replyKind,
        campIndex: r.campIndex, campName: r.campName, x: r.x, z: r.z, untilSim: r.untilSim,
      });
    }
    return out;
  }
  narrativeKnown(p) {
    return { clues: p.journal.clues.slice(), reported: p.journal.reported.slice(), memorialized: p.journal.memorialized.slice() };
  }
  join(info, now = Date.now()) {
    const p = {
      ...info,
      id: info.id,
      name: String(info.name || '驴友').slice(0, 12),
      color: info.color || '#7fdcff',
      mode: this.mode,
    };
    freshPlayerState(p, this);
    this.players.set(p.id, p);
    return p;
  }
  disconnect(p, now = Date.now()) {
    if (!p || p.stage === 'expired') return;
    p.view = null;
    p.connected = false;
    p.offlineSinceWall = now;
    p.offlineRemainSec = OFFLINE_GRACE_SEC;
    this.unlink(p);
    this.releaseRope(p);
    this.dropCarry(p);
    this.stopAssisting(p, 'offline');
    this.broadcast({ t: 'event', kind: 'offline', id: p.id, name: p.name, remainSec: OFFLINE_GRACE_SEC });
    this.syncPresence(true);
  }
  reconnect(p, now = Date.now()) {
    if (!p || p.stage === 'expired') return false;
    p.connected = true;
    p.offlineSinceWall = null;
    p.offlineRemainSec = null;
    this.sync(p);
    this.broadcast({ t: 'event', kind: 'online', id: p.id, name: p.name });
    this.syncPresence(true);
    return true;
  }
  leave(p) {
    if (!p) return;
    this.separate(p);
    this.detachFromTent(p, { packIfEmpty: true, leaving: true });
    this.releaseRope(p); this.dropCarry(p); this.unlink(p); this.stopAssisting(p, 'left');
    if (p.task?.kind === 'build') this.cancelTask(p, 'left', true);
    this.removeOwnMarks(p);
    this.players.delete(p.id);
    this.broadcast({ t: 'leave', id: p.id, name: p.name });
    this.syncPresence(true);
    if (!this.publicPlayers().length) {
      this.marks.clear();
      if (!this.onMemorial) this.memorials.length = 0;
      this.drops.length = 0;
    }
  }
  publicPlayers() { return [...this.players.values()].filter((p) => p.stage !== 'expired'); }
  separate(p) {
    if (!p) return;
    const team = p.team;
    if (!team) return;
    for (const q of this.players.values()) {
      if (q === p || q.team !== team) continue;
      q.team = null; q.meeting = null; q.stoveAccess = [];
      if (q.invite?.type === 'tent' || q.invite?.type === 'team') q.invite = null;
      this.sync(q);
      this._emit(q.id, { t: 'toast', msg: q.result?.teamStatus ? '队伍已解散，团队成绩已保存' : '队员离开或重跑，队伍已解散，未结算的全员记录取消' });
    }
    for (const [id, mk] of [...this.marks]) if (mk.teamId === team) this.marks.delete(id);
    p.team = null; p.meeting = null; p.stoveAccess = [];
    if (p.invite?.type === 'team' || p.invite?.type === 'tent') p.invite = null;
  }
  expireOffline(p) {
    if (p.stage === 'expired') return;
    if (p.runId && !p.outcome) this.resolveOutcome(p, 'lost', { reason: '断线保留期结束，失联' });
    // Keep a pending pair linked to its run until both results exist.
    if (!p.outcome || p.result?.teamStatus) this.separate(p);
    this.detachFromTent(p, { packIfEmpty: true, leaving: true });
    this.cancelTask(p, 'offline_expired', true);
    this.releaseRope(p); this.dropCarry(p); this.unlink(p); this.stopAssisting(p, 'offline_expired');
    this.removeOwnMarks(p);
    p.stage = 'expired'; p.connected = false;
    this.broadcast({ t: 'event', kind: 'expired', id: p.id, name: p.name });
    this.syncPresence(true);
  }
  // ---------------- 时间与模拟 ----------------
  tick(now = Date.now()) {
    const realDt = Math.max(0, Math.min(2, (now - this.lastWall) / 1000));
    this.lastWall = now;
    if (!(realDt > 0)) return;
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.stage !== 'expired' && p.offlineRemainSec != null) {
        p.offlineRemainSec = Math.max(0, p.offlineRemainSec - realDt);
        if (p.offlineRemainSec <= 0) this.expireOffline(p);
      }
    }
    const active = [...this.players.values()].some((p) => p.stage === 'active' || p.stage === 'down');
    if (active) this.advance(realDt);
    this.syncPresence();
  }
  advance(dt) {
    this._accum += dt;
    let guard = 0;
    while (this._accum >= SIM_STEP - 1e-9 && guard++ < 200) {
      this.advanceSim(SIM_STEP);
      this._accum -= SIM_STEP;
    }
  }
  advanceSim(dt) {
    const any = [...this.players.values()].some((p) => p.stage === 'active' || p.stage === 'down');
    if (!any) return;
    this.simSec += dt;
    this.epochWall = (this.epochWall ?? this.startWall) + dt * 1000;
    this.lastDay = this.dayAt();
    for (const p of [...this.players.values()]) {
      if (p.stage === 'active' || p.stage === 'down') this.advancePlayer(p, dt);
    }
    this.advanceTents(dt);
    this.advanceRendezvous(dt);
    this.updateTracks();
    this.updateLegacy(dt);
    stepHikers(this, dt);
    const stamp = Math.floor(this.simSec);
    if (stamp !== this.stateStamp) {
      this.stateStamp = stamp;
      for (const [id,mk] of this.marks) if (mk.expiresSim <= this.simSec) this.marks.delete(id);
      for (const p of this.players.values()) {
        if (p.invite && p.invite.untilSim <= this.simSec) {
          const inv = p.invite;
          p.invite = null;
          p.lastStateSyncSim = this.simSec;
          this.sync(p);
          const from = this.players.get(inv.from);
          if (from && from.stage !== 'expired') this._emit(from.id, { t: 'toast', msg: `发给 ${p.name} 的邀请已超时` });
        }
      }
      for (const p of this.players.values()) {
        if ((p.stage === 'active' || p.stage === 'down') && Math.floor(p.lastStateSyncSim) < stamp) {
          p.lastStateSyncSim = this.simSec;
          this.sync(p);
        }
      }
      this.syncPresence();
    }
  }
  envContext(p, dt) {
    const weather = this.weatherAt(p);
    const day = this.dayAt();
    const label = terrainLabel(p, weather).label;
    const tent = p.tentId ? this.tents.get(p.tentId) : null;
    const inTent = !!(tent && tent.occupants.has(p.id));
    const camp = camps.find((c) => distance(c, p) < 40);
    let shelter = 'exposed';
    if (inTent) shelter = 'tent';
    else if (camp) shelter = 'camp';
    else if (label === '背风山坳' || label === '林间空地') shelter = 'lee';
    const alt = worldYToAlt(heightAt(p.x, p.z));
    const moving = p.stage === 'active' && this.simSec - p.lastMoveSim < 0.55 &&
      p.motion?.moving !== false && !inTent && !p.task && !p.down && !p.carriedBy &&
      p.activity !== 'trapped' && p.activity !== 'evacuating';
    const airborne = !!p.motion?.airborne && this.simSec - (p.motion.at ?? -1) < .55;
    const sprinting = moving && !!p.motion?.sprinting && restrictions(p).canSprint;
    return {
      mode: MODES[this.mode], dayLen: MODES[this.mode].dayLen, simSec: this.simSec,
      storm: weather.intensity, weather, night: day.isNight, alt, moving, sprinting, airborne,
      steady: !!p.motion?.steady, sheltered: shelter !== 'exposed',
      sleeping: p.task?.kind === 'sleep', inTent, shelter, exposed: !inTent && !(camp || label === '背风山坳' || label === '林间空地'),
      tentType: tent?.tentId || null, slope: p.lastSlope || 0, carrying: !!p.carryingId,
      groundSlope: moving ? p.motion?.groundSlope || 0 : 0,
      assisted: !!p.linked, hazards: currentHazards(this, p), label,
      derived: p.derived, nearTeammate: [...this.players.values()].some((q) => q !== p && !q.down && q.connected && q.stage === 'active' && distance(q, p) < 22),
      waterExposure: (distance(p,BRIDGE)<16 && p.y < BRIDGE.y-1.1) ||
        (p.y < LAKE_WATER_Y && lakeShoreDistance(p.x, p.z) < .3),
      followingTracks: false, stoveHeat: false,
    };
  }
  advancePlayer(p, dt) {
    p._roomSim = this.simSec;
    // 离线宽限期、倒地、撤离、雪坑先处理。
    if (p.down) {
      if (!p.evac) {
        p.down.remainingSec -= dt;
        if (p.down.remainingSec <= 0) {
          if (this.mode === 'roam') { this.roamRescue(p); return; }
          const fatal = ['hypothermia', 'health', 'fall'].includes(p.down.cause);
          this.resolveOutcome(p, fatal ? 'died' : 'lost', { reason: fatal ? { hypothermia: '失温遇难', health: '健康耗尽', fall: '重摔遇难' }[p.down.cause] : '倒地失联' });
          return;
        }
      }
    }
    if (p.evac) {
      p.evac.remainingSec -= dt;
      if (p.evac.remainingSec <= 0) {
        this.resolveOutcome(p, 'evacuated', { reason: '卫星救援撤离' });
        return;
      }
    }
    if (p.hazardFlags?.pit) {
      const pit = p.hazardFlags.pit;
      // 雪坑不会永久困死：体力耗尽后仍可缓慢蠕动；主动自救更快。
      pit.remainingSec = Math.max(0, pit.remainingSec - dt * 0.25);
      if (pit.remainingSec <= 0) this.clearPit(p, 'self');
    }
    if (p.task) {
      if (p.task.kind === 'sleep' && (p.needs.hydration <= 0.01 || p.needs.satiety <= 0.01 || p.needs.temp < 31 || p.hazardFlags?.pit)) {
        this.cancelTask(p, 'wake_danger');
      } else {
        if (p.task.kind === 'build' && p.task.params.assistBy) {
          const helper = this.players.get(p.task.params.assistBy);
          if (!helper || helper.stage !== 'active' || !helper.connected || helper.down || helper.hazardFlags?.pit ||
              helper.assistingId !== p.id || distance(helper, p) > 12) {
            if (helper && helper.assistingId === p.id) this.stopAssisting(helper, 'interrupted');
            else this.releaseBuildAssist(p, 'interrupted');
          }
        }
        if (p.task.kind === 'build') {
          const scale = p.task.params.assistBy ? (p.task.params.assistScale || 1) : 1;
          p.task.params.soloRemaining = Math.max(0, (p.task.params.soloRemaining ?? p.task.remainingSec) - dt * scale);
        }
        p.task.remainingSec = Math.max(0, p.task.remainingSec - dt);
        if (p.task.remainingSec <= 0) this.completeTask(p);
      }
    }
    if (p.stage !== 'active' && p.stage !== 'down') return;
    const ctx = this.envContext(p, dt);
    if (ctx.weather.on && !p.inStorm) p.stats.storms++;
    p.inStorm = ctx.weather.on;
    if (p.lampOn && p.derived.lamp) {
      const lampItem = p.inventory.find((i) => i.id === 'lamp');
      if (lampItem && (lampItem.durability ?? 0) > 0) {
        // Clear-weather battery life is in game hours. A storm costs 50% more.
        const before = lampItem.durability ?? 100;
        damageItem(lampItem, dt * (100 * 24 / ((ctx.mode.lampHours ?? 14) * ctx.dayLen)) * (ctx.storm > 0.5 ? 1.5 : 1));
        if (before > 20 && lampItem.durability <= 20)
          this._emit(p.id, { t: 'notice', kind: 'gear', text: '头灯耐久仅剩 20%，请节省照明或进帐维修。' });
        if (lampItem.durability <= 0) { p.lampOn = false; this._emit(p.id, { t: 'notice', kind: 'gear', text: '头灯彻底损坏，无法点亮！' }); recompute(p); }
      } else { p.lampOn = false; }
    }
    if (ctx.moving) {
      const wear = (ctx.sprinting ? 0.0026 : 0.0007) * (ctx.slope > 0.35 ? 1.5 : 1);
      p.shoeDurability = Math.max(10, (p.shoeDurability ?? 100) - wear * dt * 10 * (ctx.mode.shoeWear ?? 1));
    }
    const hz = applyHazards(this, p, dt, ctx);
    if (hz.notices.length) this.pushNotices(p, hz.notices);
    if (ctx.moving) {
      p.x = clamp(p.x + hz.effects.driftX * dt, -LIMIT_X, LIMIT_X);
      p.z = clamp(p.z + hz.effects.driftZ * dt, -LIMIT_Z, LIMIT_Z);
    }
    // 横风/暗冰效果接入原失衡与制动：由客户端预测层按同一乘数表现；这里确保代价可复现。
    p.hazardEffects = hz.effects;
    stepNeeds(p, dt, { ...ctx, moving: ctx.moving && !p.down, sleeping: p.task?.kind === 'sleep', inTent: ctx.inTent });
    if (hz.effects.energyDrainMul > 1) p.needs.energy = clamp(p.needs.energy - (80 / ctx.dayLen) * (hz.effects.energyDrainMul - 1) * dt, 0, 100);
    if (hz.effects.staminaDrainMul > 1) p.needs.stamina = clamp(p.needs.stamina - 0.5 * (hz.effects.staminaDrainMul - 1) * dt, 0, 100);
    if (p.team) {
      if (ctx.night && ctx.inTent) p.stats.watch += dt;
      if (ctx.night && ctx.inTent && [...this.players.values()].some((q) => q !== p && q.team === p.team && q.tentId && q.tentId === p.tentId && !q.down)) p.stats.together += dt;
    }
    p.activitySec += dt;
    if (hz.notices.some(n => n.hit)) {
      p.lastStateSyncSim = this.simSec;
      this.sync(p);
    }
    if (!p.down && p.stage === 'active') {
      if (p.needs.temp <= 30 || p.needs.health <= 0.01) {
        this.knockDown(p, downCause(p));
        return;
      }
      if (p.linked) {
        const q = this.players.get(p.linked);
        if (!q || q.stage !== 'active' || q.down || !q.connected || distance(p, q) > 14) this.unlink(p);
      }
      if (p.ropePartner) {
        const q = this.players.get(p.ropePartner);
        if (!q || q.stage !== 'active' || q.down || !q.connected || distance(p, q) > 18) this.releaseRope(p);
      }
    }
  }
  pushNotices(p, notices) {
    for (const n of notices) {
      this._emit(p.id, { t: 'notice', ...n });
      this.broadcast({ t: 'event', kind: 'hazardNotice', id: p.id, name: p.name, hazard: n.kind, text: n.text, hit: !!n.hit, warning: !!n.warning }, p.id);
      if (n.kind === 'rockfall' || n.kind === 'thunder' || n.kind === 'snowpit') this.addDecision(p, 'hazard', n.text);
    }
  }
  updateTracks() {
    const stamp = Math.floor(this.simSec / 2);
    if (stamp === this.trackStamp) return;
    this.trackStamp = stamp;
    for (const p of this.players.values()) {
      if (p.stage !== 'active' && p.stage !== 'down') continue;
      p.track.push([+p.x.toFixed(2), +p.z.toFixed(2)]);
      if (p.track.length > 90) p.track.shift();
    }
  }
  advanceTents(dt) {
    for (const t of [...this.tents.values()]) {
      const w = this.weatherAt(t);
      const label = terrainLabel(t, w).label;
      const wear = wearPerSecond(t.tentId, w.intensity, label, w, this.mode) * dt;
      if (wear > 0) {
        t.durability = Math.max(0, t.durability - wear);
        const item = this.players.get(t.ownerId)?.inventory.find((i) => i.uid === t.uid);
        if (item) item.durability = t.durability;
        if (t.durability < 30 && !t.warned) {
          t.warned = true;
          for (const oid of t.occupants) {
            const o = this.players.get(oid);
            if (o) this._emit(o.id, { t: 'notice', kind: 'tent', text: `帐篷出现裂口，耐久仅剩 ${Math.ceil(t.durability)}。请维修或转移。` });
          }
        }
        if (t.durability <= 0) this.destroyTent(t);
      }
    }
  }
  destroyTent(t) {
    if (!this.tents.has(t.id)) return;
    const owner = this.players.get(t.ownerId);
    const item = owner?.inventory.find((i) => i.uid === t.uid);
    if (item) { item.deployed = false; item.durability = 0; }
    this.tents.delete(t.id);
    if (owner) recompute(owner);
    for (const oid of [...t.occupants]) {
      const o = this.players.get(oid);
      if (!o) continue;
      if (o.task?.kind === 'sleep' || o.tentId === t.id) this.cancelTask(o, 'tent_broken', true);
      if (o.tentId === t.id) o.tentId = null;
      o.activity = o.down ? 'down' : 'idle';
      o.warnedTent = true;
      this._emit(o.id, { t: 'notice', kind: 'tent', text: '帐篷被强风撕裂，遮蔽已失去！已唤醒，请维修或转移。' });
      this.addDecision(o, 'tent_broken', '帐篷耐久归零，失去遮蔽');
      this.sync(o);
    }
    this.broadcast({ t: 'event', kind: 'tentBroken', id: t.id, x: t.x, z: t.z });
    if (t.memorialPending) this.createMemorialForTent(t);
  }
  // ---------------- 离线交易与物品 ----------------
  give(p, id, qty, nextUid = null) {
    const uidFactory = nextUid || (() => this.nextUid(id));
    if (totalMass(p.inventory) + ITEMS[id].massG * qty > 25000) return false;
    return addStack(p.inventory, id, qty, p.id, uidFactory);
  }
  // ---------------- 玩家动作 ----------------
  action(p, m, now = Date.now()) {
    const requestId = m.requestId;
    const reply = (reason, extra = {}) => {
      const packet = {
        t: 'result', runId: p.runId, requestId, ok: !reason, reason: reason || null, ...extra,
        state: snapshot(p, this),
      };
      // A rejected collision must never replace the original successful receipt.
      this._emit(p.id, packet);
      return packet;
    };
    if (!Number.isSafeInteger(requestId) || requestId < 1) return reply('需要有效请求编号');
    if (p.receipts.has(requestId)) {
      const entry = p.receipts.get(requestId);
      const cached = entry?.packet || entry;
      const meta = entry?._meta;
      // 幂等：同一 runId+action（重试/重发，无论负载是否被篡改）返回首次只读回执；
      // submitPurchase 重发允许携带 null 或首次返回的 resultRunId；
      // 若请求来自当前 runId 而缓存属于另一操作（如页面刷新 seq 归零），拒绝并给出续接序号。
      const sameRun = meta && (meta.runId === (m.runId ?? null) || (meta.action === 'submitPurchase' && meta.resultRunId === m.runId));
      const isNewRequestCollision = meta && m.runId && m.runId === p.runId && (!sameRun || meta.action !== m.action);
      if (isNewRequestCollision) {
        return reply('请求编号已用于其他操作，请按 maxRequest 续接序号', { conflict: true, maxRequest: p.maxRequest, nextRequestId: p.maxRequest + 1 });
      }
      const copy = clone(cached);
      this._emit(p.id, copy);
      return copy;
    }
    if (requestId <= p.maxRequest) return reply('请求已过期', { maxRequest: p.maxRequest, nextRequestId: p.maxRequest + 1 });
    if (m.runId !== (p.runId || null)) return reply('已换局，请刷新状态');
    p.maxRequest = requestId;
    const extra = {};
    let reason;
    try { reason = this.perform(p, m, now, extra); }
    catch (e) { console.error(e); reason = '规则处理异常，操作未生效'; }
    if (!reason) p.version++;
    const packet = {
      t: 'result', runId: p.runId, requestId, ok: !reason, reason: reason || null, ...extra,
      state: snapshot(p, this),
    };
    p.receipts.set(requestId, { _meta: { runId: m.runId ?? null, resultRunId: p.runId ?? null, action: m.action }, packet: clone(packet) });
    if (p.receipts.size > 96) p.receipts.delete(p.receipts.keys().next().value);
    this._emit(p.id, packet);
    this.syncPresence(true);
    return packet;
  }
  perform(p, m, now, out) {
    const k = m.action;
    if (k === 'submitPurchase') return this.submitPurchase(p, m, out);
    if (p.stage === 'shopping') return '请先提交采购清单';
    if (p.stage === 'expired') return '离线保留已过期，请返回准备页开始新局';
    if (k === 'resetRun') {
      if (!m.confirm) return '重开需要确认放弃当前行程';
      this.resetRun(p, now);
      out.reset = true;
      return;
    }
    if (k === 'finish' && (p.outcome === 'home' || p.outcome === 'offRoute')) { out.alreadyFinished = true; return; }
    if (p.stage === 'ended') return '本局已结算，可重开或观战';
    if (p.evac) return '正在等待救援撤离';
    if (p.down) {
      if (k === 'return' && this.mode === 'roam') {
        if (m.downId !== p.down.id) return '本次送回请求已过期';
        this.roamRescue(p);
        return;
      }
      if (k === 'giveUp') {
        if (this.mode === 'roam') return '漫游将由救援送回安全点';
        if (!m.confirm) return '结束等待需要再次确认';
        const fatal = ['hypothermia', 'health', 'fall'].includes(p.down.cause);
        this.resolveOutcome(p, fatal ? 'died' : 'lost', { reason: '放弃等待救援' });
        return;
      }
      if (k === 'callEvac') return this.callEvac(p, m, out);
      if (k === 'wake') return '请等待救援或使用可用撤离';
      return '倒地中，请等待救援或选择撤离';
    }
    if (k === 'fall') {
      this.knockDown(p, 'fall');
      return;
    }
    if (k === 'collect' || k === 'claimSupply') return '营地没有食物补给';
    if (k === 'return') {
      if (this.mode === 'roam') {
        if (m.downId) return '本次送回请求已过期';
        this.roamRescue(p); return;
      }
      return '沉浸与极境不提供救援队免费送回；请等待队友、使用通信器撤离，或主动结束';
    }
    if (k === 'jump') {
      if (this.mode === 'roam') return '漫游可自由跳跃';
      if (p.stage !== 'active' || p.tentId || p.task || p.carriedBy || p.hazardFlags?.pit ||
          p.motion?.sliding || p.motion?.airborne || p.motion?.steady || p.activity === 'trapped')
        return '先站稳并退出稳步模式';
      if (this.simSec < p.nextJumpSim) return '落地后稍等再跨越';
      if (!restrictions(p).canJump) return '体力、负重或身体状态不允许跨越';
      const grade = gradient(heightAt, p.x, p.z).grade;
      if (grade > (this.mode === 'extreme' ? .46 : .58)) return '坡度过陡，请绕行或稳步通过';
      const step = crossingStep(p, grade, this.weatherAt(p).intensity);
      if (p.needs.stamina < step.cost + 8) return '体力不足，先停步休息';
      p.needs.stamina -= step.cost;
      if (p.needs.stamina < MOBILITY[this.mode].stop) p.sprintRest = true;
      p.nextJumpSim = this.simSec + step.cooldown;
      p.noRecoveryUntil = this.simSec + .75;
      out.jumpSpeed = step.speed;
      return;
    }
    if (k === 'slipFall') {
      if (p.down || p.outcome) return;
      if (m.settle) {
        const last = p.lastFall;
        if (!last || this.simSec - last.atSim > 12) return;
        const severe = Number(m.severity);
        if (!Number.isFinite(severe) || severe <= last.severity + 1e-6) {
          if (Number.isFinite(severe)) last.severity = Math.max(last.severity, severe);
          return;
        }
        this.applyFallPenalty(p, severe, { settle: true });
        return;
      }
      if (this.simSec - (p.lastFallSim ?? -99) < 2.2) return;
      const severe = m.severity ?? 1.3;
      if (!Number.isFinite(severe) || severe <= 0) return '滑坠强度无效';
      p.lastFallSim = this.simSec;
      p.stats.falls++;
      this.applyFallPenalty(p, severe, { initial: true });
      return;
    }
    if (k === 'enterTent') {
      if (p.task || p.down || p.evac) return '当前无法进入帐篷';
      if (p.assistingId) this.stopAssisting(p, 'moved');
      const nearby = [...this.tents.values()].filter(t => distance(t, p) < 12);
      const tent = this.inTent(p) ? this.tents.get(p.tentId)
        : nearby.find(t => t.ownerId === p.id)
          || nearby.find(t => p.team && this.players.get(t.ownerId)?.team === p.team);
      if (!tent) return '附近没有可进入的队友或自己的帐篷';
      if (!tent.occupants.has(p.id)) {
        if (tent.occupants.size >= ITEMS[tent.tentId].capacity) return '帐篷已满（最多两人）';
        tent.occupants.add(p.id);
        this.addDecision(p, 'tent', `进入${this.players.get(tent.ownerId)?.name || ''}的帐篷`);
      }
      p.tentId = tent.id; p.activity = 'inside';
      p.x = tent.x + 0.6; p.z = tent.z + 0.6; p.y = tent.y; p.mv = 3;
      this.sync(p); this.syncPresence(true);
      return;
    }
    if (k === 'recoverPosition') {
      if (p.down || p.task || p.tentId || p.carryingId || p.activity === 'trapped') return '请先结束动作、离帐或安置同伴，再局部脱困';
      const safe = p.lastSafe || { ...routePointByDist(8), y: heightAt(routePointByDist(8).x, routePointByDist(8).z) };
      if (distance(safe, p) > 32) return '不在最近有效落脚点附近，请沿原路撤回';
      p.x = safe.x; p.z = safe.z; p.y = heightAt(safe.x, safe.z); p.mv = 0;
      this.unlink(p); this.releaseRope(p); this.dropCarry(p);
      this.addDecision(p, 'recover', '局部脱困回到最近有效落脚点');
      this.sync(p); this.syncPresence(true);
      return;
    }
    if (k === 'toggleLamp') {
      if (!p.derived.lamp) return '没有头灯，无法照明（可在出发页购买）';
      p.lampOn = m.on != null ? !!m.on : !p.lampOn;
      this.broadcast({ t: 'event', kind: 'useItem', id: p.id, name: p.name, action: 'lamp' });
      this.sync(p); return;
    }
    if (k === 'pos') return '位置通过 pos 通道同步';
    if (k === 'help') return this.callHelp(p, m, out);
    if (k === 'askTrail') return hailHiker(this, p, 'route');
    if (k === 'shareFood') {
      const h = this.hikers.find(h => h.id === m.hikerId && h.action === 'hungry' && h.since === m.since);
      if (!h || h.until <= this.simSec || !withinReach(p,h)) return '行者已经离开或不再需要干粮';
      return this.shareFood(p, h);
    }
    if (k === 'acceptFood') {
      const h = offeredHiker(this, p, m.hikerId, m.since);
      if (!h || p.task || p.tentId) return '请走近愿意分享干粮的行者';
      if (!this.give(p, 'food', 1)) return '背包已达负重上限';
      takeOffer(h, p, this.simSec);
      recompute(p);
      this.addDecision(p, 'npc', h.name + '分给我一份压缩食品');
      this.sync(p);
      return;
    }
    if (k === 'replyHelp') return this.replyHelp(p, m, out);
    if (k === 'eat') { const r = eatDry(p); if (!r.ok) return r.reason; recompute(p); this.addDecision(p, 'eat', '干吃压缩食品'); this.broadcast({ t: 'event', kind: 'useItem', id: p.id, name: p.name, action: 'eat' }); this.sync(p); return; }
    if (k === 'drink') { const r = drinkWater(p); if (!r.ok) return r.reason; recompute(p); this.addDecision(p, 'drink', '饮用半份水'); this.broadcast({ t: 'event', kind: 'useItem', id: p.id, name: p.name, action: 'drink' }); this.sync(p); return; }
    if (k === 'inspectWater') {
      if (!Object.hasOwn(WATER_BY_ID, m.id)) return '未知水源';
      const src = WATER_BY_ID[m.id];
      if (!withinReach(p, src)) return '请靠近水源调查';
      out.water = { ...waterView(src, this.seed, p.waterUsed[src.id] || 0), distanceM: Math.round(distance(src, p) * ALT_SCALE) };
      return;
    }
    if (k === 'fillWater') return this.fillWater(p, m, out);
    if (k === 'drop') {
      if (this.isItemLockedByTask(p, m.uid)) return '该物品正在搭建或维修中，暂不能丢弃';
      const r = dropItem(p.inventory, m.uid, m.qty ?? 1, pre=>this.nextUid(pre));
      if (!r.ok) return r.reason;
      r.item.ownerId = p.id;
      this.drops.push({ id: `drop-${++this.serial}`, uid: r.item.uid, item: r.item, ownerId: p.id, runId: p.runId, x: +p.x.toFixed(2), y: heightAt(p.x, p.z), z: +p.z.toFixed(2), createdAtSim: this.simSec });
      recompute(p); this.addDecision(p, 'drop', '放下 ' + ITEMS[r.item.id].name); this.sync(p); return;
    }
    if (k === 'pickup') {
      const idx = this.drops.findIndex((d) => d.id === m.dropId && d.ownerId === p.id && d.runId === p.runId && distance(d, p) < 8);
      if (idx < 0) return '附近没有你放下的物品';
      const d = this.drops[idx];
      if (totalMass(p.inventory) + itemMass(d.item) > 25000) return '背包超重，无法拾回';
      const isPlainStack = ITEMS[d.item.id].stackable && d.item.id !== 'fuel';
      const existing = isPlainStack ? p.inventory.find((i) => i.id === d.item.id && i.qty > 0) : null;
      if (existing) existing.qty += d.item.qty;
      else p.inventory.push(d.item);
      d.item.ownerId = p.id;
      this.drops.splice(idx, 1);
      recompute(p); this.addDecision(p, 'pickup', '拾回 ' + ITEMS[d.item.id].name); this.sync(p); return;
    }
    if (k === 'transfer') return this.transfer(p, m, out);
    if (k === 'previewCamp') { out.preview = evaluateCamp(p, this, { x: Number.isFinite(m.x) ? m.x : p.x, z: Number.isFinite(m.z) ? m.z : p.z }); return; }
    if (k === 'buildTent') return this.buildTent(p, m, out);
    if (k === 'assistBuild') return this.assistBuild(p, m);
    if (k === 'packTent') return this.packTent(p, m);
    if (k === 'leaveTent') return this.leaveTent(p);
    if (k === 'cancelAction') {
      if (p.assistingId && !p.task) { this.stopAssisting(p, 'manual'); return; }
      if (!p.task) return '没有进行中的动作';
      this.cancelTask(p, 'manual');
      return;
    }
    if (k === 'wake') { if (p.task?.kind !== 'sleep') return '当前不在睡眠'; this.cancelTask(p, 'manual'); return; }
    if (STOVE_TASKS.includes(k) || ['treat', 'repair', 'sleep'].includes(k)) return this.startTask(p, k, m, out);
    if (k === 'grantStove') return this.grantStove(p, m);
    if (k === 'revokeStove') return this.grantStove(p, m, false);
    if (k === 'struggle') return this.struggle(p);
    if (k === 'ropePull') return this.ropePull(p, m);
    if (k === 'rescue') return this.rescue(p, m);
    if (k === 'callEvac') return this.callEvac(p, m, out);
    if (k === 'withdraw') {
      if (!m.confirm) return '主动下撤需要二次确认';
      this.resolveOutcome(p, 'withdraw', { reason: '主动下撤' });
      return;
    }
    if (k === 'finish') {
      const outcome = stationOutcome(p.progress, p);
      if (!outcome || (outcome === 'offRoute' && m.confirmOffRoute !== true)) {
        out.target = goal(p.progress).name;
        out.retryMs = 1000;
        if (!outcome) return '请走到山脚值守站再报平安';
        return '主线里程碑未集齐，请确认是否结束个人行程';
      }
      if (p.stage !== 'active' || p.task || p.tentId || p.carryingId || p.carriedBy ||
          p.hazardFlags?.pit || p.activity === 'trapped' || p.motion?.sliding || p.needs.health <= 0)
        return '请先结束当前动作、离开帐篷或安置同伴，再进站报平安';
      if (outcome === 'home') {
        p.progress.stage = 'home';
        p.progress.milestones.home = stamp(this.dayAt());
      }
      this.resolveOutcome(p, outcome, { reason: outcome === 'home' ? '已在山脚值守站报平安' : '另辟蹊径 · 在山脚值守站报平安' });
      return;
    }
    if (k === 'investigate' || k === 'reportClue' || k === 'leaveMemorial') return this.narrativeAction(p, k, m, out);
    if (k === 'story') return this.legacyInteract(p, m, out);
    if (k === 'setMark') return this.setMark(p, m, out);
    if (k === 'cancelMark') {
      const mk = this.marks.get(m.markId);
      if (!mk || mk.ownerId !== p.id) return '只能取消自己的标点';
      this.marks.delete(m.markId); this.syncMarkPeers(p, mk.teamId); return;
    }
    if (k === 'legacyInteract') return this.legacyInteract(p, m, out);
    if (['team', 'link', 'tent', 'rope', 'accept', 'reject', 'unlink', 'leaveTeam', 'meet', 'ropeRelease', 'carryStart', 'carryDrop'].includes(k))
      return this.cooperation(p, m, out);
    return '未知操作';
  }
  submitPurchase(p, m, out) {
    if (p.stage !== 'shopping') return '已经出发，不能重复采购或途中购买';
    const v = validateCart(m.cart, this.mode);
    if (!v.ok) return v.reason;
    const runId = `${this.seed}-${++this.serial}`;
    Object.assign(p, {
      runId, stage: 'active', cart: v.cart, receipt: {
        id: runId + '-receipt', cart: v.cart, totalYuan: v.totalYuan, balanceYuan: v.balanceYuan,
        massG: v.massG, budgetYuan: MODES[this.mode].budgetYuan, limitG: 25000, presetId: matchPresetId(this.mode, v.cart),
        purchasedAtSim: this.simSec,
      }, inventory: createInventory(v.cart, p.id, (pre) => this.nextUid(pre)),
      maxRequest: p.maxRequest, receipts: p.receipts,
    });
    const body = freshBody();
    p.needs = body.needs; p.injuries = body.injuries; p.body = body; p.altitude = body.altitude;
    p.warningHold = {}; p.trends = body.trends;
    p.lock = p.sprintRest = false; p.nextJumpSim = p.noRecoveryUntil = 0;
    p.inStorm = false;
    p.routeTrace = [];
    p.lastSafe = null; p.lastSafeSim = null; p.motion = null; p.view = null;
    p.stats = freshStats(); p.progress = freshProgress(); p.startedSim = this.simSec; p.activitySec = 0;
    p.activity = 'idle'; p.task = null; p.down = null; p.outcome = null; p.result = null; p.evac = null;
    p.tentId = null; p.team = null; p.invite = null; p.meeting = null; p.linked = null; p.ropePartner = null;
    p.carryingId = null; p.carriedBy = null; p.assistingId = null; p.assistingRun = null; p.assisted = false;
    p.helpUntilSim = 0; p.helpText = ''; p.helpCallId = null; p.helpKind = 'wait'; p.tempBeacon = null;
    p.journal = { clues: [], reported: [], memorialized: [] };
    p.waterUsed = {}; p.decisions = []; p.rescueLog = []; p.hazardFlags = freshHazardFlags();
    p.altitudeEvents = []; p.track = []; p.connected = true; p.offlineRemainSec = null;
    p.shoeDurability = 100; p.lampOn = false; p.lastFallSim = -Infinity;
    p.motion = null; p.hazardEffects = null; p.stoveAccess = [];
    const spawn = routePointByDist(8);
    p.x = spawn.x; p.y = heightAt(spawn.x, spawn.z); p.z = spawn.z; p.ry = START_YAW; p.mv = 0;
    p.lastMoveSim = -Infinity; p.lastStateSyncSim = this.simSec;
    recompute(p);
    visit(p.progress, p, this.dayAt());
    this.addDecision(p, 'purchase', `采购 ${Object.keys(v.cart).length} 类装备，花费 ${v.totalYuan} 元，携行 ${v.massG} g`);
    out.receipt = plain(p.receipt);
    out.runId = runId;
    this.broadcast({ t: 'event', kind: 'depart', id: p.id, name: p.name, runId });
    return;
  }
  resetRun(p, now) {
    this.removeOwnMarks(p);
    this.separate(p); this.detachFromTent(p, { packIfEmpty: true, leaving: true });
    this.releaseRope(p); this.dropCarry(p); this.unlink(p); this.stopAssisting(p, 'left');
    if (p.task?.kind === 'build') this.cancelTask(p, 'left', true);
    p.stage = 'shopping'; p.runId = null; p.receipt = null; p.inventory = []; p.cart = {}; p.outcome = null; p.result = null;
    p.down = null; p.evac = null; p.task = null; p.tentId = null; p.linked = null; p.ropePartner = null;
    p.carryingId = null; p.carriedBy = null; p.assistingId = null; p.assistingRun = null; p.assisted = false;
    p.helpUntilSim = 0; p.helpText = ''; p.helpCallId = null; p.helpKind = 'wait'; p.tempBeacon = null;
    p.team = null; p.invite = null; p.meeting = null;
    p.activity = 'shopping'; p.mv = 0; p.needs = freshBody().needs; p.injuries = []; p.warmUntilSim = 0; p.protectionUntilSim = 0;
    p.progress = freshProgress(); p.stats = freshStats(); p.journal = { clues: [], reported: [], memorialized: [] };
    p.waterUsed = {}; p.decisions = []; p.rescueLog = []; p.hazardFlags = freshHazardFlags(); p.track = [];
    p.altitudeEvents = []; p.altitude = freshBody().altitude; p.warnedTent = false;
    const spawn = routePointByDist(8); p.x = spawn.x; p.y = heightAt(spawn.x, spawn.z); p.z = spawn.z; p.ry = START_YAW;
    recompute(p);
    this.broadcast({ t: 'event', kind: 'reset', id: p.id, name: p.name });
    this.sync(p);
    this.syncPresence(true);
  }
  fillWater(p, m, out) {
    if (!Object.hasOwn(WATER_BY_ID, m.sourceId)) return '未知水源';
    const src = WATER_BY_ID[m.sourceId];
    if (!withinReach(p, src)) return '请靠近水源';
    if (p.task || p.tentId) return '请先结束动作并走到水源';
    const view = waterView(src, this.seed, p.waterUsed[src.id] || 0);
    const gear = derive(p.inventory,p.mode);
    const before = gear.massG;
    const offer = waterOffer(view,gear);
    if (offer.reason) return offer.reason;
    const {added} = addWaterServings(p.inventory, offer.servings, p.id, pre => this.nextUid(pre));
    if (src.kind === 'snow') consumeFuel(p.inventory, 1);
    p.waterUsed[src.id] = (p.waterUsed[src.id] || 0) + added;
    recompute(p);
    out.water = { source: src.id, addedHalf: added, massBefore: before, massAfter: totalMass(p.inventory) };
    this.addDecision(p, 'water', `在${src.name}补足 ${added} 次饮水`);
    this.broadcast({ t: 'event', kind: 'useItem', id: p.id, name: p.name, action: 'fillWater' });
    this.sync(p);
    return;
  }
  isItemLockedByTask(p, uid) {
    if (!p?.task || !uid) return false;
    if (p.task.kind === 'build' && p.task.params?.tentUid === uid) return true;
    if (p.task.kind === 'repair' && p.task.params?.uid === uid) return true;
    return false;
  }
  transfer(p, m, out) {
    const q = this.players.get(m.targetId);
    if (!q || q.runId !== m.targetRun || q.stage !== 'active') return '对方已经离开或重跑';
    if (q === p || q.down || !q.connected) return '对方当前无法接收';
    if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
    if (this.simSec - p.lastMoveSim < 0.7 || this.simSec - q.lastMoveSim < 0.7) return '双方需站稳后再转交';
    const item = findItem(p.inventory, m.uid);
    if (!item) return '物品不存在或已转移';
    if (item.deployed) return '已部署的帐篷不能转交';
    if (this.isItemLockedByTask(p, item.uid)) return '该物品正在搭建或维修中，暂不能转交';
    const def = ITEMS[item.id];
    const isPlainStack = def.stackable && def.id !== 'fuel';
    const qty = isPlainStack ? (m.qty ?? 1) : 1;
    if (!Number.isInteger(qty) || qty < 1 || qty > (item.qty ?? 1)) return '转移数量非法';
    if (!def.stackable || def.id === 'fuel') {
      if (q.invite && q.invite.untilSim > this.simSec) return '对方正忙，请稍后再转交';
      q.invite = { id: ++this.serial, type: 'transfer', from: p.id, fromName: p.name, runId: p.runId, uid: item.uid, itemId: item.id, itemName: def.name, untilSim: this.simSec + 20 };
      this.sync(q);
      this._emit(q.id, { t: 'toast', msg: `${p.name} 想转交 ${def.name} · 打开行程回应` });
      this.syncPresence(true);
      return;
    }
    const beforeP = totalMass(p.inventory), beforeQ = totalMass(q.inventory);
    const r = transferItem(p.inventory, q.inventory, item.uid, qty, {nextUid:pre=>this.nextUid(pre)});
    if (!r.ok) return r.reason;
    if (r.moved) r.moved.ownerId = q.id;
    recompute(p); recompute(q); p.stats.gifts++;
    out.delta = { fromMassBefore: beforeP, fromMassAfter: totalMass(p.inventory), toMassBefore: beforeQ, toMassAfter: totalMass(q.inventory), qty, item: def.name };
    this.addDecision(p, 'transfer', `转交给${q.name}：${def.name} ×${qty}`);
    this.broadcast({ t: 'event', kind: 'gift', id: p.id, name: p.name, targetId: q.id, targetName: q.name, item: def.name, qty });
    this.syncBoth(p, q);
    return;
  }
  // ---------------- 帐篷 ----------------
  buildTent(p, m, out) {
    if (p.task) return '已有动作进行中';
    if (p.down || p.evac || p.activity === 'trapped') return '当前无法搭帐';
    const item = p.inventory.find((i) => ITEMS[i.id].kind === 'tent' && !i.deployed && (i.durability ?? 0) > 0);
    if (!item) return p.inventory.some((i) => ITEMS[i.id].kind === 'tent') ? '帐篷已部署或已损坏，请先维修/收回' : '没有帐篷，无法搭建';
    const x = Number.isFinite(m.x) ? m.x : p.x, z = Number.isFinite(m.z) ? m.z : p.z;
    if (distance({ x, z }, p) > 6) return '只能在自己附近搭帐';
    const preview = evaluateCamp(p, this, { x, z });
    out.preview = preview;
    if (preview.status === 'blocked') return preview.reasons[0] || '此处不可搭帐';
    if (preview.status === 'risk' && !m.confirm) return '暴露山脊有风险，需要二次确认';
    if (preview.weather?.intensity > 0.5 && item.id === 'tent' && !m.confirm && preview.status !== 'ok') return '风雪中需确认';
    p.x = x; p.z = z; p.y = heightAt(x, z);
    const duration = buildDuration(0);
    p.task = { kind: 'build', durationSec: duration, remainingSec: duration, startedSim: this.simSec, params: { x, z, tentUid: item.uid, tentId: item.id, label: preview.label, assistBy: null, assistName: null, soloRemaining: duration, assistScale: 1, countedAssist: false } };
    p.activity = 'building'; p.activitySince = this.simSec;
    this.addDecision(p, 'camp', `开始搭建${ITEMS[item.id].name}（${preview.label}）`);
    this.broadcast({ t: 'event', kind: 'buildStart', id: p.id, name: p.name, x, z, durationSec: duration });
    this.sync(p);
    return;
  }
  assistBuild(p, m) {
    const q = this.players.get(m.targetId);
    if (!q || q.task?.kind !== 'build' || q.runId !== m.targetRun) return '对方当前没有在搭建';
    if (q === p || distance(p, q) > 12) return '需要靠近搭建中的同伴';
    if (q.task.params.assistBy) return '已经有人在协助搭建';
    if (p.task || p.assistingId || p.down || p.evac || p.tentId || p.carryingId || p.carriedBy || p.activity === 'trapped') return '当前无法协助';
    const currentRem = Math.max(0.05, q.task.remainingSec);
    const targetRem = Math.min(currentRem, buildDuration(1));
    q.task.params.soloRemaining = q.task.params.soloRemaining ?? currentRem;
    q.task.params.assistScale = q.task.params.soloRemaining / Math.max(0.05, targetRem);
    q.task.params.assistBy = p.id;
    q.task.params.assistName = p.name;
    q.task.durationSec = Math.min(q.task.durationSec, buildDuration(1));
    q.task.remainingSec = targetRem;
    if (!q.task.params.countedAssist) {
      q.task.params.countedAssist = true;
      q.stats.assistedBuilds++;
    }
    p.assistingId = q.id;
    p.assistingRun = q.runId;
    p.activity = 'assisting';
    p.activitySince = this.simSec;
    p.ry = Math.atan2(q.task.params.x - p.x, q.task.params.z - p.z);
    this.addDecision(q, 'camp', `${p.name} 协助搭建，剩余约 ${Math.ceil(targetRem)} 秒`);
    this.broadcast({ t: 'event', kind: 'assistBuild', id: p.id, name: p.name, targetId: q.id, targetName: q.name, remainingSec: +targetRem.toFixed(1) });
    this.syncBoth(q, p);
    return;
  }
  releaseBuildAssist(builder, reason = 'interrupted') {
    if (!builder?.task || builder.task.kind !== 'build' || !builder.task.params.assistBy) return;
    const prevId = builder.task.params.assistBy;
    const prevName = builder.task.params.assistName;
    builder.task.params.assistBy = null;
    builder.task.params.assistName = null;
    builder.task.params.assistScale = 1;
    const rem = Math.max(0.1, builder.task.params.soloRemaining ?? builder.task.remainingSec);
    builder.task.remainingSec = rem;
    builder.task.durationSec = Math.max(rem, BUILD_SECONDS);
    this.broadcast({ t: 'event', kind: 'assistEnd', id: prevId, name: prevName, targetId: builder.id, targetName: builder.name, reason, remainingSec: +rem.toFixed(1) });
    this.sync(builder);
  }
  stopAssisting(helper, reason = 'moved') {
    if (!helper?.assistingId) return;
    const targetId = helper.assistingId;
    helper.assistingId = null;
    helper.assistingRun = null;
    if (helper.activity === 'assisting') helper.activity = helper.down ? 'down' : this.inTent(helper) ? 'inside' : 'idle';
    const q = this.players.get(targetId);
    if (q && q.task?.kind === 'build' && q.task.params.assistBy === helper.id) {
      this.releaseBuildAssist(q, reason);
    }
    this.sync(helper);
  }
  clearHelperOfBuilder(builder) {
    const helperId = builder?.task?.kind === 'build' ? builder.task.params?.assistBy : null;
    if (!helperId) return;
    const helper = this.players.get(helperId);
    if (helper && helper.assistingId === builder.id) {
      helper.assistingId = null;
      helper.assistingRun = null;
      if (helper.activity === 'assisting') helper.activity = helper.down ? 'down' : this.inTent(helper) ? 'inside' : 'idle';
      this.sync(helper);
    }
  }
  callHelp(p, m, out) {
    if (this.simSec - p.lastHelpAtSim < HELP_COOLDOWN_SEC) return '等候请求冷却中';
    const kind = Object.hasOwn(HELP_PHRASES, m.kind) ? m.kind : 'wait';
    const raw = m.text ? String(m.text).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 30) : '';
    const text = raw || HELP_PHRASES[kind];
    const callId = `help-${this.seed}-${++this.serial}`;
    p.lastHelpAtSim = this.simSec;
    p.helpUntilSim = this.simSec + HELP_EXPIRE_SEC;
    p.helpText = text;
    p.helpCallId = callId;
    p.helpKind = kind;
    this.helpCalls.set(callId, {
      id: callId, fromId: p.id, fromRun: p.runId, fromName: p.name, kind, text,
      x: +p.x.toFixed(2), z: +p.z.toFixed(2), atSim: this.simSec, untilSim: p.helpUntilSim,
      replies: new Map(),
    });
    for (const [id, c] of this.helpCalls) if (c.untilSim + RENDEZVOUS_WINDOW_SEC < this.simSec) this.helpCalls.delete(id);
    out.callId = callId; out.helpKind = kind; out.text = text;
    hailHiker(this, p, kind);
    this.broadcast({ t: 'event', kind: 'help', callId, helpKind: kind, id: p.id, name: p.name, runId: p.runId, x: +p.x.toFixed(2), z: +p.z.toFixed(2), untilSim: p.helpUntilSim, text });
    this.sync(p);
    return;
  }
  replyHelp(p, m, out) {
    if (p.stage !== 'active' || p.down || p.evac) return '当前无法回应招呼';
    const call = this.helpCalls.get(m.callId);
    if (!call || call.untilSim <= this.simSec) return '该招呼已过期';
    const caller = this.players.get(call.fromId);
    if (!caller || caller.runId !== call.fromRun || caller.stage !== 'active' || caller.outcome) return '对方已经离开或重跑';
    if (caller === p) return '不能回应自己的招呼';
    const replyKind = m.replyKind === 'camp' ? 'camp' : m.replyKind === 'coming' ? 'coming' : null;
    if (!replyKind) return '未知回应方式';
    let campIndex = null;
    let camp = null;
    if (replyKind === 'camp') {
      if (m.campIndex != null) {
        if (!Number.isInteger(m.campIndex) || !camps[m.campIndex]) return '未知营地';
        campIndex = m.campIndex;
      } else {
        let best = 0, bestD = Infinity;
        camps.forEach((c, idx) => { const d = distance(c, p); if (d < bestD) { bestD = d; best = idx; } });
        campIndex = best;
      }
      camp = camps[campIndex];
    }
    const untilSim = this.simSec + RENDEZVOUS_WINDOW_SEC;
    const reply = {
      callId: call.id, fromId: p.id, fromRun: p.runId, fromName: p.name,
      targetId: caller.id, targetRun: caller.runId, targetName: caller.name,
      replyKind, campIndex, campName: camp ? camp.name : null,
      x: camp ? camp.x : +p.x.toFixed(2), z: camp ? camp.z : +p.z.toFixed(2),
      atSim: this.simSec, untilSim,
    };
    call.replies.set(p.id, reply);
    if (replyKind === 'camp') {
      if (p.team && p.team === caller.team) {
        for (const member of this.players.values()) if (member.team === p.team) {
          member.meeting = campIndex;
          this.sync(member);
        }
      } else {
        caller.tempBeacon = {
          callId: call.id, fromId: p.id, fromName: p.name, campIndex, campName: camp.name,
          x: camp.x, z: camp.z, untilSim,
        };
      }
    } else if (caller.tempBeacon?.callId === call.id && caller.tempBeacon?.fromId === p.id) {
      caller.tempBeacon = null;
    }
    const existing = this.pendingRendezvous.find((r) => !r.settled && r.callId === call.id && r.replierId === p.id);
    if (existing) {
      Object.assign(existing, { replyKind, campIndex, campName: reply.campName, atSim: this.simSec, untilSim });
    } else {
      this.pendingRendezvous.push({
        id: `rdv-${this.seed}-${++this.serial}`, callId: call.id,
        callerId: caller.id, callerRun: caller.runId, callerName: caller.name,
        replierId: p.id, replierRun: p.runId, replierName: p.name,
        replyKind, campIndex, campName: reply.campName,
        atSim: this.simSec, untilSim, dwellSec: 0, settled: false,
      });
    }
    const text = replyKind === 'coming' ? '我回来接你' : `我在${camp.name}等你`;
    out.reply = plain(reply);
    this.broadcast({
      t: 'event', kind: 'helpReply', callId: call.id, id: p.id, name: p.name,
      targetId: caller.id, targetName: caller.name, replyKind,
      campIndex, campName: reply.campName, x: reply.x, z: reply.z, text, untilSim,
    });
    this.syncBoth(caller, p);
    return;
  }
  advanceRendezvous(dt) {
    if (!this.pendingRendezvous.length) return;
    const keep = [];
    for (const r of this.pendingRendezvous) {
      if (r.settled || r.untilSim <= this.simSec) continue;
      const caller = this.players.get(r.callerId);
      const replier = this.players.get(r.replierId);
      if (!caller || !replier || caller.runId !== r.callerRun || replier.runId !== r.replierRun ||
          caller.stage !== 'active' || replier.stage !== 'active' || caller.outcome || replier.outcome) {
        continue;
      }
      if (!caller.connected || !replier.connected) { keep.push(r); continue; }
      const sameTent = !!(caller.tentId && caller.tentId === replier.tentId);
      const close = distance(caller, replier) <= RENDEZVOUS_DIST;
      if (close) r.dwellSec += dt;
      else r.dwellSec = 0;
      if (sameTent || r.dwellSec >= 1.0) {
        r.settled = true;
        caller.stats.rendezvous = (caller.stats.rendezvous || 0) + 1;
        replier.stats.rendezvous = (replier.stats.rendezvous || 0) + 1;
        const place = r.campName && distance(caller, camps[r.campIndex]) < 50 ? `在${r.campName}` : '';
        this.addDecision(caller, 'rendezvous', `${place}与${replier.name}完成接应会合`);
        this.addDecision(replier, 'rendezvous', `${place}接应到${caller.name}并会合`);
        if (caller.tempBeacon?.callId === r.callId && caller.tempBeacon?.fromId === replier.id) caller.tempBeacon = null;
        const callRec = this.helpCalls.get(r.callId);
        const repRec = callRec?.replies.get(replier.id);
        if (repRec) repRec.settled = true;
        this._emit(caller.id, { t: 'toast', msg: `已与 ${replier.name} 会合，记入同行经历` });
        this._emit(replier.id, { t: 'toast', msg: `已接应到 ${caller.name}，记入同行经历` });
        this.broadcast({
          t: 'event', kind: 'rendezvous', callId: r.callId,
          callerId: caller.id, callerName: caller.name,
          replierId: replier.id, replierName: replier.name,
          campName: r.campName || null,
        });
        this.syncBoth(caller, replier);
        continue;
      }
      keep.push(r);
    }
    this.pendingRendezvous = keep;
  }
  packTent(p, m) {
    const tent = p.tentId ? this.tents.get(p.tentId) : null;
    if (!tent) return '当前不在帐篷内';
    if (!tent.occupants.has(p.id)) return '请先进入帐篷';
    if (p.task) return '请先结束当前帐内动作';
    const others = [...tent.occupants].filter((id) => id !== p.id);
    if (others.length && !m.confirmOthers) return '帐内还有其他成员，拔营需要再次确认';
    const owner = this.players.get(tent.ownerId);
    if (owner !== p) return '只有帐篷主人可以收起帐篷';
    for (const oid of [...tent.occupants]) {
      const o = this.players.get(oid);
      if (!o) continue;
      if (o.task) this.cancelTask(o, 'packed', true);
      o.tentId = null; o.activity = o.down ? 'down' : 'idle';
      if (o !== p) this.sync(o);
    }
    const item = owner.inventory.find((i) => i.uid === tent.uid);
    if (item) { item.deployed = false; item.durability = tent.durability; }
    this.tents.delete(tent.id);
    recompute(owner);
    this.addDecision(p, 'pack', `收起${ITEMS[tent.tentId].name}，耐久保留 ${Math.round(tent.durability)}`);
    this.broadcast({ t: 'event', kind: 'packTent', id: p.id, name: p.name, x: tent.x, z: tent.z });
    this.sync(p);
    this.syncPresence(true);
    return;
  }
  leaveTent(p) {
    const tent = p.tentId ? this.tents.get(p.tentId) : null;
    if (!tent || !tent.occupants.has(p.id)) return '当前不在帐篷内';
    if (p.task) this.cancelTask(p, 'left', true);
    tent.occupants.delete(p.id); p.tentId = null; p.activity = p.down ? 'down' : 'idle';
    if (tent.ownerId == null && !tent.occupants.size) {
      this.tents.delete(tent.id);
      if (tent.memorialPending) this.createMemorialForTent(tent);
    }
    this.sync(p); this.syncPresence(true);
    return;
  }
  detachFromTent(p, { packIfEmpty = false, leaving = false } = {}) {
    const tent = p.tentId ? this.tents.get(p.tentId) : null;
    if (!tent) { p.tentId = null; return; }
    tent.occupants.delete(p.id); p.tentId = null;
    if (packIfEmpty && tent.occupants.size === 0) {
      const owner = this.players.get(tent.ownerId);
      const item = owner?.inventory.find((i) => i.uid === tent.uid);
      if (item && !tent.memorialPending) { item.deployed = false; item.durability = tent.durability; }
      this.tents.delete(tent.id);
      if (tent.memorialPending) this.createMemorialForTent(tent);
    }
  }
  // ---------------- 帐内动作 ----------------
  canUseStove(p, owner) {
    if (!owner || owner.stage !== 'active' || !owner.derived.stove || !owner.connected) return false;
    if (!this.inTent(p) || owner.tentId !== p.tentId || !this.inTent(owner)) return false;
    return owner === p || !!(p.team && p.team === owner.team && owner.stoveAccess.includes(p.id));
  }
  stoveOwnerFor(p, m) {
    const owner = this.players.get(m.stoveOwnerId ?? p.id);
    return this.canUseStove(p, owner) && !this.stoveBusy(owner.id) ? owner : null;
  }
  stoveUser(ownerId) {
    return [...this.players.values()].find((q) => q.task && q.task.params?.stoveOwnerId === ownerId && STOVE_TASKS.includes(q.task.kind)) || null;
  }
  stoveBusy(ownerId) {
    return !!this.stoveUser(ownerId);
  }
  inTent(p) {
    const tent = p.tentId ? this.tents.get(p.tentId) : null;
    return !!(tent && tent.occupants.has(p.id));
  }
  snowSource(p) {
    const site = this.inTent(p) ? this.tents.get(p.tentId) : p;
    const ground = { x: site.x, z: site.z, y: heightAt(site.x, site.z) };
    const alt = worldYToAlt(ground.y);
    const patch = WATER_SOURCES.find(w => w.kind === 'snow' && withinReach(ground, w));
    if (patch) return waterView(patch, this.seed, p.waterUsed[patch.id]).remainingHalf >= 2 ? patch.id : null;
    const weather = this.weatherAt(ground);
    if (weather.ground) {
      const snowing = weather.on && weather.precip.kind === 'snow';
      return weather.ground.snow >= .12 || snowing ? 'ambient' : null;
    }
    return alt >= 3200 || (weather.on && weather.precip.kind === 'snow') ? 'ambient' : null;
  }
  hasSnow(p) {
    return !!this.snowSource(p);
  }
  startTask(p, kind, m, out) {
    if (p.task) return '已有动作进行中';
    if (!this.inTent(p)) {
      // 唯一允许在帐外执行的操作：野外抢修未部署或已破损收起的装备/帐篷（露宿修补，耗时更长）。
      if (kind !== 'repair') return '需要在帐篷内进行';
      const item = findItem(p.inventory, m.uid);
      if (!item || item.durability == null || item.durability >= 100) return '没有找到需要抢修的装备';
      if (qtyOf(p.inventory, 'repair') < 1) return '需要 1 个维修包';
      if (item.deployed) {
        const liveTent = [...this.tents.values()].find((t) => t.uid === item.uid);
        if (liveTent && liveTent.occupants.size > 0 && !liveTent.occupants.has(p.id)) return '帐篷正由他人使用，请先沟通收帐';
        item.deployed = false;
        if (liveTent) this.tents.delete(liveTent.id);
        if (p.tentId) p.tentId = null;
      }
      const params = { uid: item.uid, targetType: 'item', fieldRepair: true };
      const duration = Math.round(taskDuration(kind, this.mode, m) * 1.4);
      p.task = { kind, durationSec: duration, remainingSec: duration, startedSim: this.simSec, params };
      p.activity = 'busy'; p.activitySince = this.simSec;
      out.preview = taskPreview(kind, p, params); this.sync(p); return;
    }
    const tent = this.tents.get(p.tentId);
    const params = {};
    let duration = taskDuration(kind, this.mode, m);
    if (kind === 'sleep') {
      const hours = [1, 2, 4].includes(m.hours) ? m.hours : 1;
      params.hours = hours; duration = sleepSimSeconds(hours, this.mode);
    } else if (kind === 'cook') {
      const stoveOwner = this.stoveOwnerFor(p, m);
      if (!stoveOwner) return '需要可用的炉具与授权（同帐且未被占用）';
      const targetId = m.targetId ?? p.id;
      const target = this.players.get(targetId);
      if (!target || target.stage !== 'active' || !tent.occupants.has(targetId)) return '受益人必须是同帐成员';
      if (target.warmUntilSim > this.simSec) return '对方热食还在回温，不能叠加';
      if (fuelOf(stoveOwner.inventory) < 1) return '燃气不足（需要 1 格）';
      const foodFrom = target.inventory.find((i) => i.id === 'food' && i.qty > 0) || p.inventory.find((i) => i.id === 'food' && i.qty > 0);
      if (!foodFrom) return '没有压缩食品';
      params.stoveOwnerId = stoveOwner.id; params.beneficiaryId = targetId; params.foodFromId = foodFrom.ownerId || (target.inventory.includes(foodFrom) ? target.id : p.id);
    } else if (kind === 'melt') {
      const stoveOwner = this.stoveOwnerFor(p, m);
      if (!stoveOwner) return '需要可用的炉具与授权（同帐且未被占用）';
      params.snowSource = this.snowSource(p);
      if (!params.snowSource) return '附近没有雪源，当前天气也无法取雪';
      if (fuelOf(stoveOwner.inventory) < 1) return '燃气不足（需要 1 格）';
      const capacity = p.inventory.filter((i) => i.id === 'water').reduce((s, b) => s + Math.max(0, 2 - (b.servings ?? 0)), 0);
      if (!p.derived.bottles || capacity < 2) return '需要至少 1 整单位（2 个半份）的水瓶空余容量';
      if (totalMass(p.inventory) + 1000 > 25000) return '已达负重上限，无法再装水';
      params.stoveOwnerId = stoveOwner.id;
    } else if (kind === 'dry' || kind === 'warm') {
      const stoveOwner = this.stoveOwnerFor(p, m);
      if (!stoveOwner) return '需要可用的炉具与授权（同帐且未被占用）';
      if (fuelOf(stoveOwner.inventory) < 1) return '燃气不足（需要 1 格）';
      if (kind === 'warm' && p.needs.temp >= 37) return '体温已恢复，无需取暖';
      params.stoveOwnerId = stoveOwner.id;
    } else if (kind === 'treat') {
      const target = m.targetId && m.targetId !== p.id ? this.players.get(m.targetId) : p;
      if (!target || !tent.occupants.has(target.id)) return '患者必须是同帐成员';
      const inj = (target.injuries || []).find((i) => i.id === m.injuryId);
      if (!inj) return '没有找到该伤势';
      if (inj.treated) return '该伤势已经处理';
      if (qtyOf(p.inventory, 'kit') < 1) return '需要 1 个急救包';
      params.targetId = target.id; params.injuryId = inj.id;
    } else if (kind === 'repair') {
      if (m.targetType === 'shoes' || m.uid === 'shoes') {
        if ((p.shoeDurability ?? 100) >= 100) return '基础鞋完好，无需维修';
        if (qtyOf(p.inventory, 'repair') < 1) return '需要 1 个维修包';
        params.uid = 'shoes'; params.targetType = 'shoes';
        p.task = { kind, durationSec: duration, remainingSec: duration, startedSim: this.simSec, params };
        p.activity = 'busy'; p.activitySince = this.simSec;
        out.preview = taskPreview(kind, p, params); this.sync(p); return;
      }
      const item = findItem(p.inventory, m.uid);
      if (!item || item.durability == null) return '没有找到可维修的装备';
      if (item.durability >= 100) return '该装备耐久已满，无需维修';
      if (qtyOf(p.inventory, 'repair') < 1) return '需要 1 个维修包';
      params.uid = item.uid; params.targetType = 'item';
    }
    p.task = { kind, durationSec: duration, remainingSec: duration, startedSim: this.simSec, params };
    p.activity = kind === 'sleep' ? 'sleeping' : 'busy';
    p.activitySince = this.simSec;
    this.addDecision(p, 'task', `开始${({ cook: '煮食', warm: '取暖', melt: '融雪', dry: '烘干', treat: '治疗', repair: '维修', sleep: '睡眠' })[kind]}（${duration} 模拟秒）`);
    out.preview = taskPreview(kind, p, params);
    this.broadcast({ t: 'event', kind: 'taskStart', id: p.id, name: p.name, task: kind, targetId: params.beneficiaryId || params.targetId || null });
    this.sync(p);
    return;
  }
  cancelTask(p, reason = 'manual', silent = false) {
    if (!p.task) return;
    const task = p.task;
    this.clearHelperOfBuilder(p);
    p.task = null;
    p.activity = p.down ? 'down' : p.activity === 'sleeping' || p.activity === 'busy' || p.activity === 'building' ? (this.inTent(p) ? 'inside' : 'idle') : p.activity;
    this.addDecision(p, 'interrupt', `中断${task.kind}：${reason}`);
    if (!silent) {
      this._emit(p.id, { t: 'notice', kind: 'task', text: `已中断：${({ moved: '移动', wake_danger: '身体发出危险信号', tent_broken: '帐篷破损', packed: '拔营', left: '离开帐篷', manual: '主动取消', offline_expired: '离线过期' })[reason] || reason}` });
      this.sync(p);
    }
  }
  completeTask(p) {
    const task = p.task;
    if (!task) return;
    this.clearHelperOfBuilder(p);
    p.task = null;
    const sim = this.simSec;
    try {
      if (STOVE_TASKS.includes(task.kind) &&
          !this.canUseStove(p, this.players.get(task.params.stoveOwnerId))) {
        throw new Error('炉主已离开或授权已失效');
      }
      if (task.kind === 'build') {
        const item = findItem(p.inventory, task.params.tentUid);
        if (!item || item.deployed || (item.durability ?? 0) <= 0) { p.activity = 'idle'; this.sync(p); return; }
        const preview = evaluateCamp(p, this, { x: task.params.x, z: task.params.z });
        if (preview.status === 'blocked') { p.activity = 'idle'; this._emit(p.id, { t: 'notice', kind: 'camp', text: '条件改变，搭建取消：' + (preview.reasons[0] || '不可搭') }); this.sync(p); return; }
        item.deployed = true;
        const tent = {
          id: `tent-${this.seed}-${++this.serial}`, uid: item.uid, ownerId: p.id, tentId: item.id,
          x: task.params.x, z: task.params.z, y: heightAt(task.params.x, task.params.z), ry: p.ry,
          durability: item.durability ?? 100, occupants: new Set([p.id]), createdAtSim: sim,
          memorialPending: false, warned: false, label: preview.label,
        };
        this.tents.set(tent.id, tent);
        p.tentId = tent.id; p.activity = 'inside'; p.stats.builds++;
        p.x = tent.x; p.z = tent.z; p.y = tent.y; p.mv = 3;
        this.addDecision(p, 'camp', `搭好${ITEMS[item.id].name}（${preview.label}），进入帐内`);
        this.broadcast({ t: 'event', kind: 'camp', id: p.id, name: p.name, tent: this.tentView(tent.id, p.id) });
      } else if (task.kind === 'cook') {
        const owner = this.players.get(task.params.stoveOwnerId);
        const target = this.players.get(task.params.beneficiaryId);
        const from = this.players.get(task.params.foodFromId);
        if (!owner || !target || !from || !this.inTent(p) || owner.tentId !== p.tentId || !this.inTent(owner) || target.tentId !== p.tentId || !this.inTent(target) || target.warmUntilSim > sim) throw new Error('目标已失效');
        if (fuelOf(owner.inventory) < 1) throw new Error('燃气不足');
        if (qtyOf(from.inventory, 'food') < 1) throw new Error('食品不足');
        consumeFuel(owner.inventory, 1);
        consume(from.inventory, 'food', 1);
        applyCooked(target, sim);
        recompute(owner); recompute(from); recompute(target);
        p.stats.cook++; p.activity = this.inTent(p) ? 'inside' : 'idle';
        this.addDecision(p, 'cook', `为${target.name}煮食，耗 1 份食品与 1 格气`);
        this._emit(target.id, { t: 'notice', kind: 'meal', text: `吃下热食：饱腹 +45，5 分钟游戏时间回温。` });
        this.broadcast({ t: 'event', kind: 'cook', id: p.id, name: p.name, targetId: target.id, targetName: target.name, stoveOwnerId: owner.id });
        this.sync(target); if (owner !== p && owner !== target) this.sync(owner);
      } else if (task.kind === 'melt') {
        const owner = this.players.get(task.params.stoveOwnerId);
        if (!owner || !this.inTent(p) || owner.tentId !== p.tentId || !this.inTent(owner)) throw new Error('炉具或帐篷已失效');
        const capacity = p.inventory.filter((i) => i.id === 'water').reduce((s, b) => s + Math.max(0, 2 - (b.servings ?? 0)), 0);
        if (capacity < 2) throw new Error('水瓶空余容量不足 1 单位');
        if (totalMass(p.inventory) + 1000 > 25000) throw new Error('已达负重上限，无法融雪');
        if (fuelOf(owner.inventory) < 1) throw new Error('燃气不足');
        const source = this.snowSource(p);
        if (!source || (task.params.snowSource && source !== task.params.snowSource)) throw new Error('雪源已不可用');
        const beforeServings = p.inventory.filter((i) => i.id === 'water').map((b) => ({ b, s: b.servings ?? 0 }));
        const r = addWaterServings(p.inventory, 2, p.id, (pre) => this.nextUid(pre), { allowNewBottle: false });
        if (r.added < 2) {
          for (const snap of beforeServings) snap.b.servings = snap.s;
          throw new Error('水瓶已无足够容量');
        }
        if (!consumeFuel(owner.inventory, 1)) {
          for (const snap of beforeServings) snap.b.servings = snap.s;
          throw new Error('燃气不足');
        }
        if (source !== 'ambient') p.waterUsed[source] = (p.waterUsed[source] || 0) + 2;
        recompute(owner); recompute(p); p.stats.melt++; p.activity = this.inTent(p) ? 'inside' : 'idle';
        this.addDecision(p, 'melt', '融雪得到 1 单位水（2 个半份），耗 1 格气');
        this.broadcast({ t: 'event', kind: 'melt', id: p.id, name: p.name });
        if (owner !== p) this.sync(owner);
      } else if (task.kind === 'dry' || task.kind === 'warm') {
        const owner = this.players.get(task.params.stoveOwnerId);
        const warming = task.kind === 'warm';
        if (warming && p.needs.temp >= 37) throw new Error('体温已恢复，无需取暖');
        if (!consumeFuel(owner.inventory, 1)) throw new Error('燃气不足');
        if (warming) {
          p.needs.temp = Math.min(37, p.needs.temp + WARM_GAIN);
          p.needs.tempStage = tempStageOf(p.needs.temp);
          const text = `取暖完成，体温 ${p.needs.temp.toFixed(1)}°C，耗 1 格气`;
          this.addDecision(p, 'warm', text);
          this._emit(p.id, { t: 'notice', kind: 'task', text });
        } else {
          p.needs.wet = Math.max(0, p.needs.wet - 0.45);
          p.stats.dry++;
          this.addDecision(p, 'dry', '炉火烘干，湿冷下降');
        }
        p.activity = 'inside';
        this.broadcast({ t: 'event', kind: task.kind, id: p.id, name: p.name });
        recompute(owner); if (owner !== p) this.sync(owner);
      } else if (task.kind === 'treat') {
        const target = this.players.get(task.params.targetId);
        if (!target || !this.inTent(p) || target.tentId !== p.tentId || !this.inTent(target)) throw new Error('患者已离开');
        if (qtyOf(p.inventory, 'kit') < 1) throw new Error('急救包不足');
        const r = treatInjury(target, task.params.injuryId, p);
        if (!r.ok) throw new Error(r.reason);
        recompute(p); p.stats.treat++; p.activity = this.inTent(p) ? 'inside' : 'idle';
        this.addDecision(p, 'treat', `为${target.name}处理${injuryLabel(r.injury)}，仍需持续休养`);
        this.broadcast({ t: 'event', kind: 'treat', id: p.id, name: p.name, targetId: target.id, targetName: target.name });
        this.sync(target);
      } else if (task.kind === 'repair') {
        if (task.params.targetType === 'shoes') {
          if ((p.shoeDurability ?? 100) >= 100) throw new Error('基础鞋完好');
          if (!consume(p.inventory, 'repair', 1)) throw new Error('维修包不足');
          const before = p.shoeDurability ?? 100;
          p.shoeDurability = Math.min(100, before + 40);
          p.stats.repair++; p.activity = this.inTent(p) ? 'inside' : 'idle';
          this.addDecision(p, 'repair', `修整基础鞋 +${Math.round(p.shoeDurability - before)} 耐久`);
          this.sync(p); return;
        }
        const item = findItem(p.inventory, task.params.uid);
        if (!item || item.durability == null || item.durability >= 100) throw new Error('装备已无法维修');
        if (qtyOf(p.inventory, 'repair') < 1) throw new Error('维修包不足');
        consume(p.inventory, 'repair', 1);
        const gained = repairItem(item, task.params.fieldRepair ? 48 : 40);
        const tent = item.deployed ? [...this.tents.values()].find((t) => t.uid === item.uid) : null;
        if (tent) tent.durability = item.durability;
        recompute(p); p.stats.repair++; p.activity = task.params.fieldRepair ? 'idle' : (this.inTent(p) ? 'inside' : 'idle');
        this.addDecision(p, 'repair', `维修${ITEMS[item.id].name} +${Math.round(gained)} 耐久`);
        this.broadcast({ t: 'event', kind: 'repair', id: p.id, name: p.name });
      } else if (task.kind === 'sleep') {
        p.activity = this.inTent(p) ? 'inside' : 'idle';
        this.addDecision(p, 'sleep', `睡眠 ${task.params.hours} 游戏小时结束`);
        this._emit(p.id, { t: 'notice', kind: 'sleep', text: `睡醒：完成 ${task.params.hours} 游戏小时睡眠。` });
      }
    } catch (e) {
      p.activity = p.down ? 'down' : this.inTent(p) ? 'inside' : 'idle';
      this._emit(p.id, { t: 'notice', kind: 'task', text: '动作中断，未扣除材料：' + (e?.message || e) });
      this.addDecision(p, 'interrupt', '动作完成复核失败，未扣材料');
    }
    this.sync(p);
    this.syncPresence(true);
  }
  grantStove(p, m, grant = true) {
    if (!p.derived.stove) return '你没有炉具';
    const q = this.players.get(m.targetId);
    if (!q || q.runId !== m.targetRun || q.stage !== 'active') return '对方已经离开';
    if (q === p || !p.team || q.team !== p.team) return '只能授权给同队队友';
    if (grant && distance(p, q) > 20) return '需要靠近队友';
    p.stoveAccess = p.stoveAccess.filter((id) => id !== q.id);
    if (grant) p.stoveAccess.push(q.id);
    else if (q.task?.params?.stoveOwnerId === p.id) this.cancelTask(q, '炉主已收回授权');
    this.addDecision(p, grant ? 'stove' : 'stove', `${grant ? '授权' : '收回'}${q.name}使用炉具`);
    this.syncBoth(p, q);
    return;
  }
  struggle(p) {
    const pit = p.hazardFlags?.pit;
    if (!pit) return '当前没有陷入雪坑';
    p.needs.stamina = Math.max(0, p.needs.stamina - 14);
    pit.remainingSec = Math.max(0, pit.remainingSec - 4);
    if (pit.remainingSec <= 0) this.clearPit(p, 'self');
    else this._emit(p.id, { t: 'notice', kind: 'snowpit', text: `仍在雪坑中，已耗体力；自行脱困还需约 ${Math.ceil(pit.remainingSec*4)} 秒` });
    this.sync(p);
    return;
  }
  clearPit(p, by) {
    const pit = p.hazardFlags?.pit;
    if (!pit) return;
    p.hazardFlags.pit = null;
    if (p.activity === 'trapped') p.activity = 'idle';
    if (by === 'rope') p.stats.ropeRescues = (p.stats.ropeRescues || 0) + 1;
    this._emit(p.id, { t: 'notice', kind: 'snowpit', text: by === 'rope' ? '同伴用协作绳把你拉出雪坑。' : '你挣脱了雪坑。' });
    this.addDecision(p, 'snowpit', by === 'rope' ? '被协作绳拉出雪坑' : '耗体力自行脱困');
    this.sync(p);
  }
  ropePull(p, m) {
    const q = this.players.get(m.targetId);
    if (!q || !q.hazardFlags?.pit || q.runId !== m.targetRun) return '对方没有陷入雪坑';
    if (p.ropePartner !== q.id || q.ropePartner !== p.id) return '需要先与对方确认协作绳';
    if (distance(p, q) > 18) return '距离超出协作绳范围';
    if (p.down || p.task || p.tentId || p.hazardFlags?.pit || p.activity === 'trapped') return '你当前无法稳定施力';
    p.needs.stamina = Math.max(0, p.needs.stamina - 10);
    this.clearPit(q, 'rope');
    p.stats.rescueOthers++;
    p.rescueLog.push({ kind:'ropeOut', targetId:q.id, targetName:q.name, atSim:this.simSec });
    q.rescueLog.push({ kind:'ropeIn', byId:p.id, byName:p.name, atSim:this.simSec });
    this.addDecision(p, 'rescue', `用协作绳拉出${q.name}`);
    this.syncBoth(p, q);
    return;
  }
  // ---------------- 倒地、救援、撤离、终局 ----------------
  knockDown(p, cause = 'hypothermia', source = 'sim') {
    if (p.down || p.outcome || p.stage !== 'active') return;
    this.unlink(p); this.releaseRope(p); this.stopAssisting(p, 'downed');
    if (p.carryingId) this.dropCarry(p);
    if (p.carriedBy) this.dropCarry(this.players.get(p.carriedBy));
    if (p.task) this.cancelTask(p, 'downed', true);
    const mode = MODES[this.mode];
    p.stats.downs++;
    p.down = { id: `${p.runId}/down/${p.stats.downs}`, cause, remainingSec: mode.downSec, durationSec: mode.downSec, atSim: this.simSec, x: p.x, z: p.z, wp: nearestWaypoint(p).name };
    p.activity = 'down'; p.mv = 4; p.stage = 'down';
    p.needs.lastCause = cause;
    this.addDecision(p, 'down', `倒地：${({ hypothermia: '严重失温', health: '健康耗尽', fall: '重摔', lost: '迷路失能' })[cause] || cause}`);
    this.broadcast({ t: 'event', kind: 'down', id: p.id, name: p.name, ...brief(p), down: plain(p.down) });
    this._emit(p.id, { t: 'downed', runId: p.runId, down: plain(p.down) });
    this.sync(p);
    this.syncPresence(true);
  }
  rise(p, helper) {
    if (!p.down) return;
    const id = p.down.id;
    p.down = null; p.stage = 'active'; p.activity = this.inTent(p) ? 'inside' : 'idle'; p.mv = 0;
    if (helper) {
      consume(helper.inventory, 'kit', 1);
      recompute(helper);
      helper.stats.rescueOthers++;
      p.stats.lifted++;
      p.rescueLog.push({ kind: 'teammate', byId: helper.id, byName: helper.name, atSim: this.simSec, downId: id });
      helper.rescueLog.push({ kind: 'rescuedOther', targetId: p.id, targetName: p.name, atSim: this.simSec, downId: id });
      reviveNeeds(p, this.simSec, { rescue: true });
      this.addDecision(p, 'rescued', `被${helper.name}用急救包救起；伤势保留`);
      this.addDecision(helper, 'rescue', `用急救包救起${p.name}`);
      this._emit(p.id, { t: 'rescued', byId: helper.id, byName: helper.name, runId: p.runId, downId: id, state: snapshot(p, this) });
      this.broadcast({ t: 'event', kind: 'rescued', byId: helper.id, byName: helper.name, targetId: p.id, targetName: p.name, downId: id });
    }
    this.sync(p);
    this.syncPresence(true);
  }
  rescue(p, m) {
    if (p.hazardFlags?.pit || p.activity === 'trapped') return '请先脱离雪坑';
    const q = this.players.get(m.targetId);
    if (!q || q === p || q.runId !== m.targetRun || !q.down || q.down.id !== m.downId) return '本次救援已结束或目标不符';
    if (q.down.remainingSec <= 0) return '救援窗口已结束';
    if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
    if (Math.abs(heightAt(p.x, p.z) - heightAt(q.x, q.z)) > 6) return '高差过大，无法近身施救';
    if (q.evac) return '目标已被撤离锁定';
    if (q.carriedBy && q.carriedBy !== p.id) return '对方正由其他人背负';
    if (qtyOf(p.inventory, 'kit') < 1) return '施救需要 1 个急救包';
    if (p.carryingId) this.dropCarry(p);
    this.rise(q, p);
    this.syncBoth(p, q);
    return;
  }
  roamRescue(p) {
    const id = p.down?.id;
    if (p.carriedBy) this.dropCarry(this.players.get(p.carriedBy));
    if (p.carryingId) this.dropCarry(p);
    if (p.task) this.cancelTask(p,'return',true);
    if (p.tentId) this.leaveTent(p);
    const w = W[p.progress.visited.at(-1) ?? 0] || W[0];
    p.down = null; p.stage = 'active'; p.activity = 'idle'; p.mv = 0;
    p.hazardFlags.pit = null;
    p.x = w.x; p.z = w.z; p.y = heightAt(w.x, w.z); p.ry = headingAt(w.s);
    p.needs.temp = Math.max(p.needs.temp, 35); p.needs.health = Math.max(p.needs.health, 70);
    p.needs.stamina = Math.max(p.needs.stamina, 60); p.stats.rescuedByTeam++;
    p.rescueLog.push({ kind: 'roamRescue', atSim: this.simSec, downId: id, wp: w.name });
    this._emit(p.id, { t: 'return', runId: p.runId, downId: id, wp: w.name });
    this.addDecision(p, 'rescued', `漫游救援送回 ${w.name}`);
    this.sync(p); this.syncPresence(true);
  }
  callEvac(p, m, out) {
    if (!m.confirm) return '救援撤离需要二次确认';
    const sat = p.inventory.find((i) => i.id === 'sat' && !i.used);
    if (!sat) return '没有可用的卫星通信器（仅能使用一次）';
    const targetId = m.targetId ?? p.id;
    const target = this.players.get(targetId);
    if (!target || target.runId !== (m.targetRun || target.runId) || !['active','down'].includes(target.stage)) return '目标已结束或离开';
    if (targetId !== p.id) {
      if (!target.down || (m.downId && m.downId !== target.down.id)) return '目标当前不需要救援撤离（可能已被救起）';
      if (target.down.remainingSec <= 0) return '目标救援窗口已结束';
      if (distance(p, target) >= 20) return '请靠近倒地队友至 160 游戏米内';
      if (target.evac) return '目标已被其他救援锁定';
    } else if (p.down) {
      // 自己倒地时允许用通信器自救。
    }
    if (target.evac) return '目标已被救援锁定';
    if (p.down && targetId !== p.id) return '倒地时无法为他人请求撤离';
    sat.used = true;
    recompute(p);
    target.evac = { id: `evac-${this.seed}-${++this.serial}`, byId: p.id, byName: p.name, remainingSec: EVAC_SECONDS, durationSec: EVAC_SECONDS, startedSim: this.simSec };
    if (target.task) this.cancelTask(target, 'evacuating', true);
    this.stopAssisting(target, 'evacuating');
    if (target.carryingId) this.dropCarry(target);
    if (target.carriedBy) this.dropCarry(this.players.get(target.carriedBy));
    target.activity = 'evacuating'; target.mv = 0;
    this.addDecision(p, 'evac', `使用卫星通信器为${targetId === p.id ? '自己' : target.name}请求撤离`);
    if (target !== p) this.addDecision(target, 'evac', `${p.name}为你请求卫星救援撤离`);
    out.evac = plain(target.evac);
    this.broadcast({ t: 'event', kind: 'evacStart', id: p.id, name: p.name, targetId: target.id, targetName: target.name, evac: plain(target.evac) });
    this.sync(target); if (target !== p) this.sync(p);
    this.syncPresence(true);
    return;
  }
  teamResult(p) {
    if (!p.team) return;
    const mate = [...this.players.values()].find((q) => q !== p && q.team === p.team);
    if (!mate?.outcome || p.result?.teamStatus) return;
    const safeSet = new Set(['home', 'offRoute', 'withdraw', 'evacuated']);
    const bothSafe = safeSet.has(p.outcome) && safeSet.has(mate.outcome);
    let status = '未全员平安';
    if (p.outcome === 'home' && mate.outcome === 'home') status = '全员穿越';
    else if (bothSafe) status = '全员平安';
    else if ([p.outcome, mate.outcome].some(o => o === 'home' || o === 'offRoute')) status = '独自抵达';
    for (const m of [p, mate]) {
      const other = m === p ? mate : p;
      m.result = m.result || {};
      m.result.partnerOutcome = other.outcome;
      m.result.teamStatus = status;
      m.stats.safe = bothSafe;
      if (m.result.stats) m.result.stats.safe = bothSafe;
      const entry = this.entries.find((e) => e.runId === m.runId);
      if (entry) entry.safe = bothSafe;
      this.sync(m);
      this._emit(m.id, { t: 'toast', msg: `${status} · 同伴结局：${outcomeLabel(other.outcome)}` });
    }
    this.broadcast({ t: 'leaderboard', list: this.entries });
  }
  resolveOutcome(p, outcome, meta = {}) {
    if (p.outcome || p.stage === 'ended') return false;
    const nowSim = this.simSec;
    this.unlink(p); this.releaseRope(p); this.dropCarry(p); this.stopAssisting(p, 'ended');
    if (p.task) this.cancelTask(p, 'ended', true);
    p.down = null; p.evac = null;
    this.detachFromTent(p, { packIfEmpty: true, leaving: true });
    p.outcome = outcome; p.stage = 'ended'; p.activity = 'ended'; p.mv = 0;
    const seconds = Math.max(0, Math.round(p.activitySec));
    p.result = {
      outcome, reason: meta.reason || outcomeLabel(outcome), seconds, simSec: +nowSim.toFixed(2),
      milestones: plain(p.progress.milestones),
      ...(outcome === 'offRoute' ? { reportedAt: stamp(this.dayAt()) } : {}),
      cause: p.needs.lastCause || '', visited: outcome === 'offRoute' ? p.progress.seen.length : p.progress.visited.length,
      decisions: plain(p.decisions.slice(-12)), stats: plain(p.stats), rescueLog: plain(p.rescueLog),
      needs: plain(p.needs), partnerOutcome: null, teamStatus: null,
      massG: p.massG, receipt: plain(p.receipt), place: { x: +p.x.toFixed(1), z: +p.z.toFixed(1), name: nearestWaypoint(p).name },
    };
    this.addDecision(p, 'outcome', `${outcomeLabel(outcome)}（${seconds} 秒）`);
    const entry = {
      name: p.name, seconds, visited: p.result.visited, loadout: p.receipt?.presetId || '自选', mode: this.mode,
      ...plain(p.stats), outcome, runId: p.runId,
    };
    if (outcome === 'home') {
      this.entries.push(entry);
      this.entries.sort((a, b) => a.downs - b.downs || b.rescueOthers - a.rescueOthers || a.seconds - b.seconds);
      this.entries.length = Math.min(8, this.entries.length);
      this.broadcast({ t: 'leaderboard', list: this.entries });
    }
    if (outcome === 'died') this.createMemorial(p);
    this.broadcast({ t: 'event', kind: outcome === 'home' ? 'finish' : 'outcome', ...entry, id: p.id, outcome, reason: p.result.reason });
    this._emit(p.id, { t: 'finish_ok', ...entry, outcome, reason: p.result.reason, state: snapshot(p, this) });
    this.teamResult(p);
    this.syncPresence(true);
    return true;
  }
  createMemorial(p) {
    if (this.memorials.some((m) => m.runId === p.runId)) return;
    const tent = [...this.tents.values()].find(t => t.ownerId === p.id);
    if (tent) {
      if (tent.occupants.size) {
        // 同帐者仍可留在帐内，纪念点始终记录本人的实际位置。
        tent.ownerId = null;
        tent.ownerName = p.name;
      } else this.tents.delete(tent.id);
    }
    const weather = this.weatherAt(p);
    this.addMemorial({
      id: 'mem-' + p.runId, runId: p.runId, x: p.x, z: p.z, y: heightAt(p.x, p.z),
      ry: p.ry, color: p.color, loadout: brief(p, null, false).loadout,
      anonymous: true, visible: 'backpack', weather: weather.phase,
      weatherLabel: weather.on ? weather.precip?.label : weather.sky?.label,
      place: nearestWaypoint(p).name, createdAt: Date.now(), createdAtSim: this.simSec,
      cause: p.needs.lastCause || '失温',
    });
  }
  addMemorial(record) {
    this.memorials.push(record);
    if (this.memorials.length > 24) this.memorials.shift();
    this.onMemorial?.(record);
    this.broadcast({ t: 'memorials', list: this.publicMemorials() });
  }
  createMemorialForTent(tent) {
    if (this.memorials.some((m) => m.id === 'mem-' + (tent.uid || tent.id))) return;
    this.addMemorial({
      id: 'mem-' + (tent.uid || tent.id), runId: tent.uid, x: +tent.x.toFixed(2), z: +tent.z.toFixed(2), y: tent.y,
      anonymous: true, visible: 'tent', weather: this.weatherAt(tent).phase, lastHelp: '请替我看看下一站的天气',
      createdAt: Date.now(), createdAtSim: this.simSec, cause: '失温',
    });
  }
  publicMemorials() { return plain(this.memorials); }
  // ---------------- 协作 ----------------
  cooperation(p, m, out) {
    const k = m.action;
    if (k === 'unlink') { this.unlink(p); this.sync(p); return; }
    if (k === 'leaveTeam') { this.separate(p); this.sync(p); this.syncPresence(true); return; }
    if (k === 'ropeRelease') { this.releaseRope(p); this.sync(p); return; }
    if (k === 'carryDrop') {
      if (!p.carryingId) return '当前没有背负任何人';
      this.dropCarry(p); this.sync(p); return;
    }
    if (k === 'meet') {
      if (!p.team || !Number.isInteger(m.index) || !camps[m.index]) return '请先组队并选择营地';
      for (const member of this.players.values()) if (member.team === p.team) {
        member.meeting = m.index; this.sync(member);
        this._emit(member.id, { t: 'toast', msg: '集合地点 · ' + camps[m.index].name });
      }
      this.syncPresence(true); return;
    }
    if (k === 'carryStart') {
      const q = this.players.get(m.targetId);
      if (!q || q === p || q.runId !== m.targetRun || !q.down) return '目标不是倒地队友';
      if (q.evac) return '伤员已在等待撤离';
      if (p.down || p.carryingId || p.carriedBy) return '当前无法背负';
      if (q.carriedBy && q.carriedBy !== p.id) return '对方已由他人背负';
      if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
      if (Math.abs(heightAt(p.x, p.z) - heightAt(q.x, q.z)) > 6) return '高差过大，无法背负';
      this.unlink(p); this.releaseRope(p);
      if (q.carriedBy) this.dropCarry(this.players.get(q.carriedBy));
      p.carryingId = q.id; q.carriedBy = p.id; p.activity = 'carrying';
      this.addDecision(p, 'carry', `背起${q.name}转移；不会清伤或重置倒计时`);
      this.addDecision(q, 'carry', `由${p.name}背负转移`);
      this.broadcast({ t: 'event', kind: 'carry', id: p.id, name: p.name, targetId: q.id, targetName: q.name });
      this.syncBoth(p, q); return;
    }
    if (k === 'accept' || k === 'reject') {
      const invite = p.invite;
      if (!invite || invite.id !== m.inviteId || invite.untilSim <= this.simSec) return '邀请已过期';
      const q = this.players.get(invite.from);
      if (!q || q.runId !== invite.runId || q.stage === 'ended' || q.stage === 'expired') return '对方已经离开';
      if (k === 'reject') {
        p.invite = null; this.sync(p);
        this._emit(q.id, { t: 'toast', msg: p.name + ' 婉拒了邀请' });
        this.syncPresence(true); return;
      }
      if (invite.type === 'team') {
        if (p.team || q.team) return '已有队伍，请先离队';
        p.invite = null; const team = 'team-' + ++this.serial; p.team = q.team = team;
        this.addDecision(p, 'team', `与${q.name}组队`); this.addDecision(q, 'team', `与${p.name}组队`);
      } else if (invite.type === 'link') {
        if (p.linked || q.linked || p.carryingId || q.carryingId) return '已有搀扶或背负对象';
        if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
        p.invite = null; p.linked = q.id; q.linked = p.id; p.assisted = q.assisted = true;
        this.addDecision(p, 'link', `与${q.name}搀扶同行`); this.addDecision(q, 'link', `与${p.name}搀扶同行`);
      } else if (invite.type === 'rope') {
        if (p.ropePartner || q.ropePartner) return '已有协作绳对象';
        if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
        p.invite = null; p.ropePartner = q.id; q.ropePartner = p.id;
        this.addDecision(p, 'rope', `与${q.name}确认协作绳保护`); this.addDecision(q, 'rope', `与${p.name}确认协作绳保护`);
      } else if (invite.type === 'tent') {
        const tent = q.tentId ? this.tents.get(q.tentId) : null;
        if (!tent || tent.occupants.size >= ITEMS[tent.tentId].capacity) return '帐篷已满或已收起';
        if (!p.team || p.team !== q.team) return '同帐邀请仅限队友';
        if (p.tentId && p.tentId !== tent.id) return '你已在另一顶帐篷中';
        if (distance(p, q) > 18) return '需要靠近帐篷';
        p.invite = null; tent.occupants.add(p.id); p.tentId = tent.id; p.activity = 'inside';
        p.x = tent.x + 0.6; p.z = tent.z + 0.6; p.y = tent.y; p.mv = 3;
        this.addDecision(p, 'tent', `进入${q.name}的帐篷`); this.addDecision(q, 'tent', `${p.name}进入帐篷同帐`);
      } else if (invite.type === 'transfer') {
        const item = findItem(q.inventory, invite.uid);
        if (!item) { p.invite = null; return '物品已不存在'; }
        if (item.deployed || this.isItemLockedByTask(q, item.uid)) { p.invite = null; return '对方物品正在使用或搭建中，转交已取消'; }
        if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
        if (this.simSec - p.lastMoveSim < 0.7 || this.simSec - q.lastMoveSim < 0.7) return '双方需站稳';
        const beforeP = totalMass(p.inventory), beforeQ = totalMass(q.inventory);
        const r = transferItem(q.inventory, p.inventory, invite.uid, invite.qty ?? 1, {nextUid:pre=>this.nextUid(pre)});
        if (!r.ok) return r.reason;
        if (r.moved) r.moved.ownerId = p.id;
        p.invite = null; recompute(p); recompute(q); q.stats.gifts++;
        out.delta = { fromMassBefore: beforeQ, fromMassAfter: totalMass(q.inventory), toMassBefore: beforeP, toMassAfter: totalMass(p.inventory), item: invite.itemName };
        this.addDecision(q, 'transfer', `转交给${p.name}：${invite.itemName}`);
        this.addDecision(p, 'transfer', `接收${q.name}的${invite.itemName}`);
        this.broadcast({ t: 'event', kind: 'gift', id: q.id, name: q.name, targetId: p.id, targetName: p.name, item: invite.itemName });
        this.syncBoth(p, q); return;
      }
      this.syncBoth(p, q);
      this.broadcast({ t: 'event', kind: invite.type, id: q.id, name: q.name, targetId: p.id, targetName: p.name });
      return;
    }
    // 发起邀请
    const q = this.players.get(m.targetId);
    if (!q || q === p || q.runId !== m.targetRun || q.stage !== 'active') return '对方已经离开或重跑';
    if (q.down || q.outcome || q.activity === 'trapped') return '对方当前无法互动';
    if (q.invite?.untilSim > this.simSec) return '对方已有待处理邀请';
    const type = k;
    if (type === 'team') {
      if (p.team || q.team) return '已有队伍，请先离队';
    } else if (distance(p, q) >= 14) return '请靠近到 112 游戏米内';
    if (type === 'link' && (p.linked || q.linked || p.carryingId || q.carryingId)) return '已有搀扶或背负对象';
    if (type === 'rope' && (!p.derived.rope || p.ropePartner || q.ropePartner)) return '需要可用协作绳且双方未绑定其他人';
    if (type === 'tent') {
      if (!p.tentId || !this.inTent(p)) return '请先在自己的帐篷内';
      if (!p.team || p.team !== q.team) return '只能邀请同队队友同帐';
      const tent = this.tents.get(p.tentId);
      if (!tent || tent.occupants.size >= ITEMS[tent.tentId].capacity) return '帐篷已满';
      if (q.tentId) return '对方已在帐篷中';
    }
    q.invite = { id: ++this.serial, type, from: p.id, fromName: p.name, runId: p.runId, untilSim: this.simSec + 20, qty: 1 };
    this.addDecision(p, 'invite', `向${q.name}发出${({ team: '组队', link: '搀扶', rope: '协作绳', tent: '同帐' })[type]}邀请`);
    this.sync(q);
    this._emit(q.id, { t: 'toast', msg: `${p.name} 邀你${{ team: '组队', link: '搀扶', rope: '协作绳', tent: '同帐' }[type]} · 打开行程回应` });
    this.syncPresence(true);
    return;
  }
  unlink(p) {
    const q = this.players.get(p.linked);
    p.linked = null; p.assisted = false;
    if (q?.linked === p.id) { q.linked = null; q.assisted = false; this.sync(q); }
  }
  releaseRope(p) {
    const q = this.players.get(p.ropePartner);
    p.ropePartner = null;
    if (q?.ropePartner === p.id) { q.ropePartner = null; this.sync(q); }
  }
  dropCarry(p) {
    if (!p?.carryingId) return;
    const q = this.players.get(p.carryingId);
    p.carryingId = null; if (p.activity === 'carrying') p.activity = 'idle';
    if (q?.carriedBy === p.id) {
      q.carriedBy = null;
      q.x = p.x; q.z = p.z; q.y = heightAt(p.x, p.z);
      if (q.down) q.down.x = q.x; q.down.z = q.z;
      this.addDecision(q, 'carry', '在最近有效落点被放下');
      this.sync(q);
    }
  }
  // ---------------- 地图标点、叙事 ----------------
  removeOwnMarks(p) {
    for (const [id,mk] of this.marks) if (mk.ownerId === p.id) this.marks.delete(id);
  }
  syncMarkPeers(p, teamId) {
    // The author receives the updated snapshot in the action reply.
    if (teamId) for (const q of this.players.values()) if (q !== p && q.team === teamId) this.sync(q);
  }
  setMark(p, m, out) {
    if (!['meet', 'water', 'danger'].includes(m.kind)) return '未知标点类型';
    if (!Number.isFinite(m.x) || !Number.isFinite(m.z) || Math.abs(m.x) > LIMIT_X || Math.abs(m.z) > LIMIT_Z) return '标点超出地图';
    // Moving a marker replaces its previous position only within the same audience.
    for (const [id,mk] of this.marks) {
      if (mk.ownerId === p.id && mk.teamId === p.team && mk.kind === m.kind) this.marks.delete(id);
    }
    const id = `mark-${++this.serial}`;
    this.marks.set(id, {
      id, kind: m.kind, x: +m.x.toFixed(1), z: +m.z.toFixed(1), teamId: p.team, ownerId: p.id, ownerName: p.name,
      createdAtSim: this.simSec, expiresSim: this.simSec + 120, label: m.label ? String(m.label).slice(0, 16) : null,
    });
    out.mark = plain(this.marks.get(id));
    this.syncMarkPeers(p, p.team);
    return;
  }
  narrativeAction(p, k, m, out) {
    const node = STORY_NODE_BY_ID[m.nodeId] || ENV_TRACES.find((t) => t.id === m.nodeId);
    if (!node) return '未知线索点';
    if (k !== 'reportClue' && distance(node, p) >= 14) return '请走近后再调查';
    if (p.task || p.down) return '当前无法调查';
    if (k === 'investigate') {
      if (p.journal.clues.includes(node.id)) { out.node = plain(node); return; }
      p.journal.clues.push(node.id); p.stats.clues++;
      this.addDecision(p, 'narrative', `调查：${node.title}`);
      out.node = plain(node); out.storyComplete = node.story ? STORIES[node.story].nodes.every((id) => p.journal.clues.includes(id)) : false;
      this.broadcast({ t: 'event', kind: 'clue', id: p.id, name: p.name, nodeId: node.id, title: node.title }, p.id);
      this.sync(p); return;
    }
    if (k === 'reportClue') {
      if (!p.journal.clues.includes(node.id)) return '请先调查该线索';
      if (!p.journal.reported.includes(node.id)) { p.journal.reported.push(node.id); this.addDecision(p, 'narrative', `记录并上报：${node.title}`); }
      out.node = plain(node); this.sync(p); return;
    }
    if (k === 'leaveMemorial') {
      if (!p.journal.clues.includes(node.id)) return '请先调查该线索';
      if (!p.journal.memorialized.includes(node.id)) { p.journal.memorialized.push(node.id); this.addDecision(p, 'narrative', `安静纪念：${node.title}`); }
      out.node = plain(node); this.sync(p); return;
    }
    return '未知调查操作';
  }
  hikerViews() {
    return this.hikers.map(h => ({ ...hikerView(h, this.simSec), lampOn: this.dayAt().isNight && h.action !== 'sleep' }));
  }
  // 旧档与现场交互共用 storyId。提示结束后，人物继续执行自己的行程。
  updateLegacy() {
    const L = this.legacy;
    if (L.travellers.length) L.travellers = L.travellers.filter(p => p.expiresSim > this.simSec);
    const e = L.story;
    const seeking = e && !e.done && (e.kind === 'npc' || e.kind === 'light');
    if (seeking && encounterHiker(this, e)) {
      this.broadcast({ t: 'legacyStory', story: plain(e) });
    }
    if (e && this.simSec >= e.untilSim) {
      if (seeking && !e.extended && [...this.players.values()].some(p => p.connected && !p.outcome && distance(p,e)<6)) {
        e.extended = true;
        e.untilSim = this.simSec + 8;
        return;
      }
      if (seeking) {
        const h = this.hikers.find(h => h.storyId === e.id);
        if (h) departEncounter(this, h);
      }
      L.story = null;
      this.broadcast({ t: 'legacyStory', story: null });
    }
    if (!L.story && this.simSec >= L.nextStorySim) {
      const observers = [...this.players.values()].filter(p => p.connected && !p.outcome && p.stage !== 'shopping');
      const active = observers.filter(p => p.stage === 'active' && !p.down);
      if (active.length) {
        const first = active.find(p => !L.npcDoneRuns.has(p.runId));
        const lead = first || active[L.storyIndex % active.length];
        const s = project(lead, lead.progress.stage).s;
        const day = this.dayAt();
        const kind = first ? 'npc' : day.isNight ? 'light' : 'sun';
        if (kind !== 'sun' && this.hikers.filter(h => h.storyId).length >= 3) {
          L.nextStorySim = this.simSec + 45;
          return;
        }
        const night = day.dayNumber - (day.timeOfDay < 0.5 ? 1 : 0);
        if (kind === 'light' && L.lastLightNight === night) {
          L.nextStorySim = this.simSec + 55;
          return;
        }
        const pace = MODES[this.mode].pace;
        // A bend can bring a distant stretch back within sight of another player.
        const at = kind === 'sun' ? routePointByDist(s) : encounterSite(observers, s, pace, this.wallNow(),
          point => point.s > s && (kind !== 'npc' || observers.every(p => distance(p, point) > 40)) &&
            this.weatherAt(point).phase !== 'storm');
        if (!at) {
          L.nextStorySim = this.simSec + 5;
          return;
        }
        if (this.weatherAt(at).phase !== 'storm') {
          if (first) for (const p of active) L.npcDoneRuns.add(p.runId);
          if (kind === 'light') L.lastLightNight = night;
          L.storyIndex++;
          const lifetime = kind === 'sun' ? 35 : Math.max(75, (at.s - s) / pace * 1.5 + 18);
          L.story = {
            id: this.seed + ':legacy:' + L.storyIndex, kind, ...at, origin: at.s,
            walking: kind === 'npc', velocity: kind === 'npc' ? -Math.min(2, pace * 0.32) : 0,
            walkSec: (at.s - s) / pace,
            startSim: this.simSec, sentSim: this.simSec, untilSim: this.simSec + lifetime, done: false,
          };
          if (kind !== 'sun') encounterHiker(this, L.story);
          this.broadcast({ t: 'legacyStory', story: plain(L.story) });
        }
      }
      L.nextStorySim = this.simSec + 55 + ((this.seed * L.storyIndex) % 15);
    }
  }
  shareFood(p, h) {
    if (p.tentId || p.task) return '请先结束动作并走近行者';
    if (qtyOf(p.inventory, 'food') < 1) return '需要 1 份压缩食品';
    consume(p.inventory, 'food', 1);
    recompute(p);
    p.stats.npc++;
    departEncounter(this, h, p);
    this.addDecision(p, 'npc', '分给' + h.name + ' 1 份压缩食品');
    this.sync(p);
  }
  legacyInteract(p, m, out) {
    const e = this.legacy.story;
    if (!e || m.storyId !== e.id || e.done || e.untilSim <= this.simSec || e.walking || e.kind === 'sun') return '事件已结束或尚未求助';
    if (!withinReach(p, e)) return '请走近事件地点';
    if (e.kind === 'tent') return '空帐篷只留下痕迹，不再发放物资';
    const h = this.hikers.find(person => person.storyId === e.id);
    if (!h || h.action !== 'ask') return '行者已经离开';
    const error = this.shareFood(p, h);
    if (error) return error;
    const nowWall = this.epochWall;
    const plan = recoveryPlan(e, this.mode, nowWall);
    plan.yaw = encounterYaw(e, e.velocity);
    plan.face = Math.atan2(p.x - e.x, p.z - e.z); plan.startSim = this.simSec;
    plan.expiresSim = this.simSec + (plan.expires - nowWall) / 1000;
    plan.hikerId = h.id;
    e.recovery = plan;
    this.legacy.travellers.push(plan);
    e.done = true; e.by = p.name; e.untilSim = this.simSec + 12;
    this.broadcast({ t: 'legacyStory', story: plain(e) });
    return;
  }
  // ---------------- 摔伤分级与滚落结算 ----------------
  applyFallPenalty(p, severe, { settle = false } = {}) {
    const roam = this.mode === 'roam';
    const bands = fallThresholds(this.mode);
    const critical = !roam && severe >= bands.critical;
    const grade = roam ? 'gentle'
      : critical ? 'critical'
      : severe < bands.moderate ? 'light'
      : severe < bands.severe ? 'moderate'
      : 'severe';
    let target;
    if (roam) {
      target = { stamina: 8, health: 0, wet: 0.03, shoe: 1.5, pole: 2, injury: null, injurySeverity: 0, knock: false };
    } else if (critical) {
      target = { stamina: 32, health: 0, wet: 0.12, shoe: 0, pole: 0, injury: null, injurySeverity: 0, knock: true };
    } else if (grade === 'light') {
      target = {
        stamina: clamp(15 + (severe - 0.8) * 7, 15, 20), health: 0,
        wet: clamp(0.06 + severe * 0.025, 0.06, 0.10),
        shoe: 2, pole: 2, injury: null, injurySeverity: 0, knock: false,
      };
    } else if (grade === 'moderate') {
      const modSpan = Math.max(0.05, bands.severe - bands.moderate);
      const t = clamp((severe - bands.moderate) / modSpan, 0, 1);
      target = {
        stamina: 25, health: clamp(6 + t * 8, 6, 14),
        wet: 0.12, shoe: 5, pole: clamp(6 + t * 6, 6, 12),
        injury: 'sprain', injurySeverity: 1, knock: false,
      };
    } else {
      const span = Math.max(0.05, bands.critical - bands.severe);
      const seed = (((p.stats?.falls || 1) * 2654435761) ^ (Number(p.seed) || 0)) >>> 0;
      target = {
        stamina: 32, health: clamp(18 + (severe - bands.severe) / span * 12, 18, 30),
        wet: 0.16, shoe: 8, pole: (seed % 100) < 60 ? 100 : 55,
        injury: 'fracture', injurySeverity: 2, knock: false,
      };
    }
    const last = settle && p.lastFall ? p.lastFall : {
      atSim: this.simSec, severity: severe, applied: { stamina: 0, health: 0, wet: 0, shoe: 0, pole: 0 }, injury: null, injuryId: null,
    };
    last.atSim = settle ? last.atSim : this.simSec;
    last.severity = severe;
    const prev = last.applied;
    const dStamina = Math.max(0, target.stamina - prev.stamina);
    const dHealth = Math.max(0, target.health - prev.health);
    const dWet = Math.max(0, target.wet - prev.wet);
    const dShoe = Math.max(0, target.shoe - prev.shoe);
    const dPole = Math.max(0, target.pole - prev.pole);
    if (dStamina) p.needs.stamina = Math.max(0, p.needs.stamina - dStamina);
    if (dHealth) p.needs.health = clamp(p.needs.health - dHealth, 0, 100);
    if (dWet) p.needs.wet = clamp((p.needs.wet || 0) + dWet, 0, 1);
    if (dShoe) p.shoeDurability = Math.max(10, (p.shoeDurability ?? 100) - dShoe);
    if (dPole) {
      const poles = p.inventory.find((i) => i.id === 'poles' && (i.durability ?? 0) > 0);
      if (poles) {
        damageItem(poles, dPole);
        if (poles.durability <= 0) this._emit(p.id, { t: 'notice', kind: 'gear', text: '登山杖在滑坠中折断！已失效。' });
      }
    }
    // Upgrade or add the fall injury without duplicating it across settlement.
    if (target.injury && target.injury !== last.injury) {
      if (last.injury && last.injuryId) p.injuries = (p.injuries || []).filter((i) => i.id !== last.injuryId);
      const inj = addInjury(p, target.injury, { severity: target.injurySeverity, cause: '陡坡滑坠' });
      last.injury = target.injury;
      last.injuryId = inj.id;
    }
    last.applied = { stamina: target.stamina, health: target.health, wet: target.wet, shoe: target.shoe, pole: target.pole };
    p.lastFall = last;
    recompute(p);
    if (target.knock) { this.knockDown(p, 'fall'); return; }
    if (p.needs.health <= 0.01) { this.knockDown(p, downCause(p)); return; }
    const label = settle ? '滑坠滚落加重' : '滑坠摔倒';
    this.addDecision(p, 'fall', `${label}（强度 ${severe.toFixed(1)}）`);
    this.sync(p);
  }
  // ---------------- 位置同步与反作弊 ----------------
  pos(p, m, now = Date.now()) {
    // Entering and leaving are explicit, acknowledged actions. An ordinary
    // position frame sent before the enterTent reply can arrive after it.
    if (!p || p.stage !== 'active' || p.down || p.evac || p.tentId || p.hazardFlags?.pit || p.activity === 'trapped') return false;
    if (m.runId !== p.runId) return false;
    if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) return false;
    if (Math.abs(m.x) > LIMIT_X + 0.01 || Math.abs(m.z) > LIMIT_Z + 0.01) return false;
    // 令牌桶限速：按墙钟时间补充步速额度，拒绝任何持续高频小步洪泛；包本身也限频 >=30ms。
    const dist = Math.hypot(m.x - p.x, m.z - p.z);
    const clientSliding = !!m.sliding;
    const fallLeft = clamp(Number.isFinite(m.fallLeft) ? m.fallLeft : 0, 0, 8);
    const tumbling = !!m.tumbling;
    const fallYaw = clamp(Number.isFinite(m.fallYaw) ? m.fallYaw : 0, -Math.PI * 2, Math.PI * 2);
    const exhausted = !!m.exhausted;
    const rolling = clientSliding || fallLeft > 0 || tumbling;
    let downhill = false;
    if (rolling && dist > 0.001) {
      const g = gradient(heightAt, p.x, p.z);
      if (g.grade > 0.03) downhill = (-g.gx * (m.x - p.x) - g.gz * (m.z - p.z)) > 0;
      else downhill = heightAt(m.x, m.z) < heightAt(p.x, p.z) - 0.001;
    }
    const rush = !!m.sprint && !m.steady && !clientSliding && restrictions(p).canSprint &&
      (this.mode === 'roam' || (!m.airborne && canRush(this.mode, gradient(heightAt,p.x,p.z).grade, project(p,null,true))));
    const baseMaxSpeed = MODES[this.mode].pace * MOBILITY[this.mode].boost * 1.08 * 1.15;
    const maxSpeed = baseMaxSpeed * (rolling && downhill ? 3.2 : 1);
    const burstCap = Math.max(1.6, maxSpeed * 0.5);
    if (p.moveBudget == null) { p.moveBudget = burstCap; p.lastMoveRefillWall = now - 100; }
    if (now - (p.lastPosProcessedWall || 0) < 28) {
      if (dist > Math.max(3, p.moveBudget + 1)) {
        p.lastPosProcessedWall = now;
        this._emit(p.id, { t: 'notice', kind: 'reject', text: '位置变化异常，已拒绝本次位移' });
      }
      return false;
    }
    const refillDt = Math.max(0, Math.min(0.5, (now - p.lastMoveRefillWall) / 1000));
    p.moveBudget = Math.min(burstCap, p.moveBudget + maxSpeed * refillDt);
    p.lastMoveRefillWall = now;
    p.lastPosProcessedWall = now;
    if (dist > p.moveBudget + 0.12) {
      this._emit(p.id, { t: 'notice', kind: 'reject', text: '位置变化异常，已拒绝本次位移' });
      return false;
    }
    p.moveBudget = Math.max(0, p.moveBudget - dist);
    const ground = heightAt(m.x, m.z);
    const y = Number.isFinite(m.y) ? m.y : ground;
    if (Math.abs(y - ground) > 6.5) return false;
    // 搭建中或协助搭建中移动：取消并清理占位/协助状态，无免费遮蔽。
    if (p.task?.kind === 'build' && Math.hypot(m.x - p.task.params.x, m.z - p.task.params.z) > 0.65) {
      this.cancelTask(p, 'moved');
    }
    if (p.assistingId && dist > 0.35) {
      this.stopAssisting(p, 'moved');
    }
    if (p.task && p.task.kind !== 'build') return false;
    const moved = dist > 0.005;
    const groundSlope = moved ? clamp((ground - heightAt(p.x, p.z)) / dist, -2, 2) : 0;
    p.x = m.x; p.z = m.z; p.y = y; p.ry = Number.isFinite(m.ry) ? m.ry : p.ry;
    // Private, short-lived camera sample. Use the encounter clock, which
    // pauses with the offline simulation and while a room is empty.
    p.view = readView(p, m.view);
    p.lastPos = this.wallNow();
    p.lastSlope = Number.isFinite(m.slope) ? clamp(m.slope, -2, 2) : 0;
    const reportedSpeed = Number.isFinite(m.motionSpeed) ? clamp(m.motionSpeed, 0, maxSpeed) : 0;
    p.motion = {
      moving: moved, groundSlope, sprinting: rush, steady: !!m.steady, sliding: clientSliding, airborne: !!m.airborne,
      fallLeft, fallYaw, tumbling, exhausted, speed: reportedSpeed, at: this.simSec,
    };
    if (moved) {
      p.lastMoveSim = this.simSec; p.activity = p.task ? p.activity : this.inTent(p) ? 'inside' : 'walking';
      p.stats.distanceUnits += dist;
      // A compact private trace for the card. Never broadcast in presence/pos.
      const trace = p.routeTrace ??= [];
      const last = trace.at(-1);
      if (!last || Math.hypot(p.x-last[0],p.z-last[1])>10) {
        if (trace.length >= 1600) p.routeTrace = trace.filter((_,i) => i%2 === 0);
        p.routeTrace.push([+p.x.toFixed(1),+p.z.toFixed(1)]);
      }
    } else if (!p.task && !p.down) p.activity = this.inTent(p) ? 'inside' : 'idle';
    if (!this.inTent(p) && !p.down && !m.sliding && this.simSec - (p.lastSafeSim ?? -1e9) > 2 &&
        project(p, null, true).dist < 5 && Math.abs(y - heightAt(p.x, p.z)) < .65) {
      p.lastSafe = { x: p.x, z: p.z, y: p.y }; p.lastSafeSim = this.simSec;
    }
    // mv 由房间裁定，不接受客户端伪造 mv=3 帐篷遮蔽或 mv=4 倒地。
    p.mv = this.inTent(p) ? 3 : p.activity === 'walking' ? (rush ? 2 : 1) : 0;
    if (p.carryingId) {
      const q = this.players.get(p.carryingId);
      if (q?.down) {
        q.x = p.x + Math.sin(p.ry + Math.PI) * 0.45; q.z = p.z + Math.cos(p.ry + Math.PI) * 0.45;
        q.y = heightAt(q.x, q.z); q.down.x = q.x; q.down.z = q.z;
      }
    }
    const before = p.progress.visited.length;
    const changed = visit(p.progress, p, this.dayAt());
    if (changed) {
      if (p.progress.visited.length > before) this.addDecision(p, 'waypoint', '抵达 ' + W[p.progress.visited.at(-1)].name);
      else if (stationOutcome(p.progress, p) === 'offRoute')
        this._emit(p.id, {t:'notice', kind:'route', text:'值守站到了。可以折返补齐里程碑，也可以在这里报平安。'});
      else if (!p.progress.visited.includes(nearestWaypoint(p).index) && distance(nearestWaypoint(p), p) < 36)
        this._emit(p.id, {t:'notice', kind:'route', text:'尚未按顺序通过，请先到 ' + goal(p.progress).name});
      this.sync(p);
    }
    // 仅向其他玩家发送定位与表现字段；队友额外收到摘要。
    for (const q of this.players.values()) {
      if (q === p || q.stage === 'expired') continue;
      this._emit(q.id, { t: 'pos', ...brief(p, q, false), motionSpeed: p.motion?.speed || 0, sampleMs: Math.round(performanceSafeNow()) });
    }
    if (p.carryingId) {
      const c = this.players.get(p.carryingId);
      if (c) for (const q of this.players.values()) if (q !== p && q !== c && q.stage !== 'expired') this._emit(q.id, { t: 'pos', ...brief(c, q, false), motionSpeed: c.motion?.speed || 0 });
    }
    return true;
  }
  // ---------------- 存档导出/恢复 ----------------
  exportSave(p) {
    const roomState = {
      mode: this.mode, seed: this.seed, simSec: this.simSec, front: plain(this.front), hazardPlan: plain(this.hazardPlan),
      serial: this.serial, uidSeq: this.uidSeq, tents: [...this.tents.values()].map((t) => ({ ...t, occupants: [...t.occupants] })),
      drops: plain(this.drops), marks: [...this.marks.values()].map(plain), memorials: plain(this.memorials),
      hikers: plain(this.hikers),
      entries: plain(this.entries), legacy: { ...plain({ ...this.legacy, npcDoneRuns: [...this.legacy.npcDoneRuns] }) },
    };
    const player = {};
    for (const k of SAVE_FIELDS) if (p[k] !== undefined) player[k] = plain(p[k]);
    player.derived = plain(p.derived);
    player.body = { needs: plain(p.needs), injuries: plain(p.injuries), altitude: plain(p.altitude) };
    player.receipts = [];
    player.maxRequest = p.maxRequest;
    return { room: roomState, player };
  }
  static restore(payload, send, now = Date.now(), opts = {}) {
    const rs = payload.room, ps = payload.player;
    const room = new Room(rs.mode, send, now, rs.seed, opts);
    room.simSec = rs.simSec; room.front = rs.front; room.hazardPlan = rs.hazardPlan; room.serial = rs.serial; room.uidSeq = rs.uidSeq;
    room.epochWall = now;
    room.lastDay = room.dayAt();
    if (Array.isArray(rs.hikers)) room.hikers = plain(rs.hikers);
    else if (room.hikers.length) room.hikers = createParty(rs.seed, rs.simSec);
    room.legacy = { ...room.legacy, ...(rs.legacy || {}), npcDoneRuns: new Set(rs.legacy?.npcDoneRuns || []) };
    const event = room.legacy.story;
    if (event && !event.done && ['npc', 'light'].includes(event.kind)) encounterHiker(room, event);
    for (const plan of room.legacy.travellers || []) {
      if (plan.startSim != null) {
        plan.start = now + (plan.startSim - rs.simSec) * 1000;
        plan.expires = now + ((plan.expiresSim ?? (plan.startSim + 120)) - rs.simSec) * 1000;
      }
    }
    room.tents = new Map(rs.tents.map((t) => [t.id, { ...t, occupants: new Set(t.occupants) }]));
    room.drops = rs.drops; room.marks = new Map(rs.marks.map((m) => [m.id, m])); room.memorials = rs.memorials || [];
    room.entries = rs.entries || [];
    room.lastWall = now;
    const p = { shoeDurability: 100, lampOn: false, nextJumpSim: 0, noRecoveryUntil: 0, sprintRest: false, lock: false, ...ps, mode: rs.mode };
    p.waterUsed ??= {};
    delete p.claims; // 旧档已领的干粮在背包里，废弃的领取记录不再参与结算。
    p.lastFallSim ??= -Infinity;
    p.lastMoveSim ??= -Infinity;
    p.body = { needs: p.needs, injuries: p.injuries, altitude: p.altitude };
    p.receipts = new Map(); p.maxRequest = ps.maxRequest || 0; p.connected = true; p.offlineRemainSec = null;
    p.lastPosWall = now; p.lastStateSyncSim = room.simSec; p._roomSim = room.simSec;
    if (p.hazardFlags?.pit) p.hazardFlags = { ...freshHazardFlags(), ...p.hazardFlags };
    p.injuries = p.injuries || []; p.stats = { ...freshStats(), ...(p.stats || {}) };
    p.stoveAccess = p.stoveAccess || []; p.track = p.track || []; p.decisions = p.decisions || [];
    p.assistingId = null; p.assistingRun = null; p.helpCallId = null; p.helpKind = p.helpKind || 'wait'; p.tempBeacon = null;
    p.rescueLog = p.rescueLog || []; p.journal = p.journal || { clues: [], reported: [], memorialized: [] };
    recompute(p);
    room.players.set(p.id, p);
    room.version++;
    return { room, player: p };
  }
  /** 仅离线单人睡眠使用：按固定步推进，不跳过天气、损耗、需求与危险。 */
  fastForwardSleep(p, maxSeconds = 3600) {
    if (!this.offline) return { ok: false, reason: '联机房间不允许单人快进' };
    if (p.task?.kind !== 'sleep') return { ok: false, reason: '当前未在睡眠' };
    let elapsed = 0;
    while (p.task?.kind === 'sleep' && elapsed < maxSeconds && p.stage === 'active') {
      this.advanceSim(SIM_STEP); elapsed += SIM_STEP;
    }
    this.sync(p);
    return { ok: true, elapsed, remainingSec: p.task?.remainingSec ?? 0, interrupted: p.task?.kind !== 'sleep' };
  }
}

function performanceSafeNow() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}
function signatureOf(m) {
  const { t, requestId, runId, ...rest } = m || {};
  try { return JSON.stringify(rest, Object.keys(rest).sort()); } catch { return String(requestId); }
}
export function outcomeLabel(o) {
  return { home: '平安出山', offRoute: '另辟蹊径', withdraw: '主动下撤', evacuated: '救援撤离', lost: '失联', died: '遇难', abandoned: '放弃' }[o] || String(o || '未结束');
}
export { goal, canFinish, camps, project };
