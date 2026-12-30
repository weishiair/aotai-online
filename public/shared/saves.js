// 离线存档：格式/规则/地图版本校验、校验和、主档 + 上一份有效备份。无 DOM，可注入 localStorage。
import { SAVE_VERSION, RULES_VERSION, PROTOCOL, ITEMS, MODES } from './catalog.js';
import { MAP_VERSION, WAYPOINTS, LIMIT_X, LIMIT_Z, branches, ROUTE_LENGTH } from './mountain.js';
import { v13Day } from './weather.js';
import { GATES, LEGACY_GATES_14, stageOf, legacyStageOf14, stamp } from './progress.js';

export const SAVE_FORMAT = 'aotai-offline-save';
export class SaveError extends Error {
  constructor(message, code = 'invalid') { super(message); this.code = code; }
}
export function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
function assertTree(value, path = 'payload', seen = new Set()) {
  if (value === null) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new SaveError(`存档含非有限数：${path}`);
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value !== 'object') throw new SaveError(`存档含非法值：${path}`);
  if (seen.has(value)) throw new SaveError(`存档含循环引用：${path}`);
  seen.add(value);
  if (Array.isArray(value)) value.forEach((v, i) => assertTree(v, `${path}[${i}]`, seen));
  else for (const [k, v] of Object.entries(value)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw new SaveError(`存档含危险键：${path}.${k}`);
    assertTree(v, `${path}.${k}`, seen);
  }
  seen.delete(value);
}
export function wrapSave(payload) {
  assertTree(payload);
  const body = { format: SAVE_FORMAT, saveVersion: SAVE_VERSION, rulesVersion: RULES_VERSION, protocol: PROTOCOL, mapVersion: MAP_VERSION, payload };
  body.checksum = fnv1a(canonical(body));
  return body;
}
// 1.4.2 将必经门控精简为核心里程碑，旧 1.4.0/1.4.1 同地图离线档先按旧门控防篡改校验，再平滑迁移；协议 4 兼容协议 3 离线存档。
const LEGACY_RULES_14 = new Set(['1.4.0', '1.4.1']);
const compatibleRules = version => version === RULES_VERSION || ['1.4.2', '1.4.3', '1.4.4', '1.4.5', '1.4.6', '1.4.7', '1.4.8', '1.4.9', '1.4.10', '1.4.11', '5.0.0', '5.0.1'].includes(version) || LEGACY_RULES_14.has(version);
// 曾经从 18 分钟转到 24 分钟的旧局，仍要按当时各段时钟核对里程碑。
const DAY_LENGTHS = { roam: [600, MODES.roam.dayLen], trek: [1080, 1440, MODES.trek.dayLen], extreme: [MODES.extreme.dayLen] };
function validClock(clock, lengths, until) {
  const i = lengths.indexOf(clock.dayLen);
  if (i < 0) return false;
  const prev = clock.previousClock;
  return prev == null || (Number.isFinite(prev.until) && prev.until >= 0 && prev.until <= until &&
    validClock(prev, lengths.slice(0, i), prev.until));
}
const compatibleProtocol = protocol => protocol === PROTOCOL || (PROTOCOL === 4 && protocol === 3);
export function parseSave(input, { mode = null } = {}) {
  let obj;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); } catch { throw new SaveError('存档不是有效 JSON', 'corrupt'); }
  } else obj = input;
  if (!obj || typeof obj !== 'object') throw new SaveError('存档为空', 'corrupt');
  if (obj.format !== SAVE_FORMAT) throw new SaveError('存档格式不匹配', 'format');
  if (obj.saveVersion !== SAVE_VERSION) throw new SaveError(`不支持的存档版本 ${obj.saveVersion}`, 'version');
  if (!compatibleRules(obj.rulesVersion)) throw new SaveError(`规则版本不匹配（${obj.rulesVersion}）`, 'rules');
  if (obj.mapVersion !== MAP_VERSION) throw new SaveError(`地图版本不匹配（${obj.mapVersion}）`, 'map');
  if (!compatibleProtocol(obj.protocol)) throw new SaveError('存档协议版本不匹配', 'protocol');
  const { checksum, ...rest } = obj;
  if (!checksum || checksum !== fnv1a(canonical(rest))) throw new SaveError('存档校验和不一致', 'checksum');
  const p = obj.payload;
  assertTree(p);
  if (!p || !p.player || !p.room) throw new SaveError('存档缺少玩家或房间状态', 'shape');
  if (mode && p.room.mode !== mode) throw new SaveError(`存档模式为 ${p.room.mode}，不是 ${mode}`, 'mode');
  const pl = p.player;
  if (!pl.runId || !Array.isArray(pl.inventory) || !pl.needs || !pl.progress || !pl.body) throw new SaveError('存档玩家字段不完整', 'shape');
  if (!Number.isFinite(p.room.simSec) || p.room.simSec < 0) throw new SaveError('存档时钟无效', 'shape');
  const bounded=(o,margin=0)=>o && Number.isFinite(o.x) && Number.isFinite(o.z) &&
    Math.abs(o.x)<=LIMIT_X+margin && Math.abs(o.z)<=LIMIT_Z+margin;
  const rs=p.room;
  if (!Object.hasOwn(MODES,rs.mode) || rs.mode!==pl.mode || !rs.front ||
      ![rs.tents,rs.marks,rs.drops,rs.hazardPlan,pl.injuries].every(Array.isArray))
    throw new SaveError('房间信息不完整', 'shape');
  const dayLen = MODES[rs.mode].dayLen;
  const oldDayLen = rs.front.dayLen;
  const migrateClock = oldDayLen !== dayLen;
  if ((migrateClock && obj.rulesVersion === RULES_VERSION) ||
      !validClock(rs.front, DAY_LENGTHS[rs.mode], rs.simSec))
    throw new SaveError('存档昼夜长度无效', 'shape');
  if (rs.hikers != null) {
    const seen = new Set();
    if (!Array.isArray(rs.hikers) || rs.hikers.length>8) throw new SaveError('行者名册无效','shape');
    for (const h of rs.hikers) {
      if (!bounded(h) || typeof h.id!=='string' || !h.id.startsWith('bot-') || seen.has(h.id) ||
          !Array.isArray(h.memory) || h.memory.length>32 || h.memory.some(m=>typeof m?.run!=='string') ||
          !Number.isInteger(h.index) || h.index<0 || h.index>7 || h.s<0 || h.s>ROUTE_LENGTH ||
          ![h.s,h.y,h.ry,h.speed,h.since,h.until,h.side,h.nextChoice,h.pace,h.fatigue,h.food,h.water].every(Number.isFinite) ||
          (h.branch && !branches.some(b=>b.id===h.branch && h.s>=b.start && h.s<=b.end)))
        throw new SaveError('行者行程无效','shape');
      seen.add(h.id);
    }
  }
  const ids=new Set();
  for(const mk of rs.marks) {
    if (!mk || typeof mk.id!=='string' || ids.has(mk.id) || !bounded(mk,.05) ||
        !['meet','water','danger'].includes(mk.kind) || !Number.isFinite(mk.createdAtSim) ||
        !Number.isFinite(mk.expiresSim) || mk.expiresSim<=mk.createdAtSim ||
        mk.expiresSim-mk.createdAtSim>120.001 || mk.createdAtSim>rs.simSec+.001)
      throw new SaveError('地图标记无效','shape');
    ids.add(mk.id);
  }
  for (const field of ['health', 'stamina', 'satiety', 'hydration', 'energy', 'temp']) {
    if (!Number.isFinite(pl.needs[field])) throw new SaveError('需求数值无效：' + field, 'shape');
  }
  for (const ledger of [pl.waterUsed,pl.claims]) {
    if (ledger != null && (typeof ledger !== 'object' || Array.isArray(ledger) ||
        Object.values(ledger).some(v => !Number.isSafeInteger(v) || v < 0)))
      throw new SaveError('个人补给账本无效', 'shape');
  }
  const g = pl.progress;
  const fail = () => { throw new SaveError('路线记录缺失或顺序错误', 'route'); };
  const isLegacyGates = LEGACY_RULES_14.has(obj.rulesVersion);
  const expectedGates = isLegacyGates ? LEGACY_GATES_14 : GATES;
  const expectedStageOf = isLegacyGates ? legacyStageOf14 : stageOf;
  if (g.route !== MAP_VERSION || !Array.isArray(g.passed) || g.passed.length > expectedGates.length ||
      !g.passed.every((id,i) => id === expectedGates[i]) || !g.milestones || !g.alternatives ||
      !bounded(pl) || !Number.isFinite(pl.y) || Array.isArray(g.milestones) || typeof g.milestones!=='object' ||
      Object.keys(g.milestones).some(key=>!['summit','lake','home'].includes(key)) ||
      Array.isArray(g.alternatives) || typeof g.alternatives!=='object' ||
      Object.entries(g.alternatives).some(([key,val])=>val!==true || !branches.some(b=>b.id===key))) fail();
  for (const ary of [g.seen, g.visited]) {
    if (!Array.isArray(ary) || new Set(ary).size !== ary.length ||
        !ary.every(i => Number.isInteger(i) && !!WAYPOINTS[i])) fail();
  }
  const required = g.visited.map(i => WAYPOINTS[i].id).filter(id => expectedGates.includes(id));
  if (!g.visited.every(i => g.seen.includes(i)) || required.join(',') !== g.passed.join(',')) fail();
  const home = pl.outcome === 'home';
  if (g.stage !== (home ? 'home' : expectedStageOf(g.passed)) || (home && g.passed.length !== expectedGates.length)) fail();
  let last = 0;
  for (const key of ['lake', 'summit', 'home']) {
    const t = g.milestones[key];
    if (!!t !== (key === 'home' ? home : g.passed.includes(key))) fail();
    if (!t) continue;
    if (!Number.isInteger(t.day) || t.day < 1 || !Number.isInteger(t.minute) || t.minute < 0 || t.minute >= 1440 ||
        !Number.isFinite(t.simSec) || t.simSec < last || t.simSec > p.room.simSec + .001) fail();
    // Stored stamps round seconds to 1 ms. Accept either side of a minute
    // boundary when an imported sample was rounded onto that boundary.
    const sameClock=sec=>{
      const expected=stamp(v13Day(rs.front,Math.max(0,sec)));
      return t.minute===expected.minute && t.day===expected.day;
    };
    if(!sameClock(t.simSec) && !sameClock(t.simSec-.0005) && !sameClock(t.simSec+.0005))fail();
    last = t.simSec;
  }
  const uids = new Set();
  function register(it) {
    if (!it || !Object.hasOwn(ITEMS,it.id) || typeof it.uid!=='string' || !it.uid || uids.has(it.uid) ||
        !Number.isInteger(it.qty) || it.qty<1 ||
        (it.id==='water' && (!Number.isInteger(it.servings)||it.servings<0||it.servings>2)) ||
        (it.id==='fuel' && (!Number.isInteger(it.fuel)||it.fuel<0||it.fuel>ITEMS.fuel.unitFuel)))
      throw new SaveError('物品实例重复、缺失或数量无效','shape');
    uids.add(it.uid);
  }
  for (const it of pl.inventory) register(it);
  if (pl.tentUid && !uids.has(pl.tentUid)) throw new SaveError('帐篷引用不存在', 'shape');
  const roomTents = Array.isArray(p.room.tents) ? p.room.tents : [];
  const tentIds = new Set();
  for (const t of roomTents) {
    if (!bounded(t) || !Array.isArray(t.occupants) || !Number.isFinite(t.durability) ||
        typeof t.id !== 'string' || tentIds.has(t.id) || ITEMS[t.tentId]?.kind!=='tent') throw new SaveError('房间帐篷记录无效', 'shape');
    tentIds.add(t.id);
    if (t.ownerId === pl.id && (!t.uid || !uids.has(t.uid))) throw new SaveError('房间帐篷物资引用不存在', 'shape');
  }
  if (pl.tentId && !tentIds.has(pl.tentId)) throw new SaveError('悬空帐篷引用', 'shape');
  if (pl.task?.kind === 'build' && pl.task.params?.tentUid && !uids.has(pl.task.params.tentUid)) {
    throw new SaveError('搭建任务引用的帐篷不存在', 'shape');
  }
  for(const d of rs.drops){
    if (!bounded(d,.01) || typeof d.id!=='string' || ids.has(d.id) || d.uid!==d.item?.uid)
      throw new SaveError('放置物无效','shape');
    register(d.item);
    ids.add(d.id);
  }
  if (!isLegacyGates && !migrateClock) return p;
  const player = { ...pl };
  const room = { ...rs };
  if (isLegacyGates) {
    const currentGates = new Set(GATES);
    const passed = g.passed.filter((id) => currentGates.has(id));
    player.progress = { ...g, passed, stage: home ? 'home' : stageOf(passed) };
  }
  if (migrateClock) {
    room.front = { ...rs.front, dayLen, previousClock: { dayLen: oldDayLen, until: rs.simSec, previousClock: rs.front.previousClock ?? null } };
    // 睡眠按山中小时结算。保留已睡时间，只换算剩余小时，其他动作按秒继续。
    if (pl.task?.kind === 'sleep') {
      const remainingSec = pl.task.remainingSec * dayLen / oldDayLen;
      const durationSec = pl.task.durationSec - pl.task.remainingSec + remainingSec;
      player.task = { ...pl.task, durationSec, remainingSec };
    }
  }
  return { ...p, room, player };
}
// Keep a well-formed save from another version intact. If only the
// version field is corrupt its checksum fails and backup recovery still works.
function differentVersion(raw) {
  if (!raw) return false;
  try {
    const { checksum, ...rest } = JSON.parse(raw);
    return rest.format === SAVE_FORMAT &&
      (rest.saveVersion !== SAVE_VERSION || !compatibleRules(rest.rulesVersion) ||
       !compatibleProtocol(rest.protocol) || rest.mapVersion !== MAP_VERSION) &&
      checksum === fnv1a(canonical(rest));
  } catch { return false; }
}
export function saveKey(mode) { return `aotai-v14-save:${mode}`; }
export function backupKey(mode) { return `aotai-v14-backup:${mode}`; }

export class SaveStore {
  constructor(storage, { now = () => Date.now() } = {}) {
    this.storage = storage;
    this.now = now;
    this.unavailable = false;
    this.lastMessage = '';
  }
  _set(k, v) { this.storage.setItem(k, v); }
  _get(k) { return this.storage.getItem(k); }
  save(mode, payload) {
    try {
      if (!this.storage) throw new Error('storage missing');
      const old = this._get(saveKey(mode));
      if (differentVersion(old) || differentVersion(this._get(backupKey(mode))))
        return { ok:false, incompatible:true, error:'本模式有其他版本的存档，原件已保留' };
      const wrapped = wrapSave({ ...payload, savedAtReal: this.now() });
      parseSave(wrapped, { mode });
      const raw = JSON.stringify(wrapped);
      // Do not overwrite a known-good backup with invalid input. A new
      // journey also receives an initial recovery slot on its first save.
      let sameRun=false;
      if (old) {
        try { sameRun=parseSave(old,{mode}).player.runId===payload.player.runId; } catch {}
      }
      if (sameRun && !payload.player.outcome) {
        try { this._set(backupKey(mode), old); } catch {}
      }
      this._set(saveKey(mode), raw);
      // A terminal save closes the run in both slots. A later corrupt primary
      // must never restore an earlier active snapshot of this finished run.
      if (payload.player.outcome || !sameRun) {
        try { this._set(backupKey(mode), raw); }
        catch { this.storage.removeItem(backupKey(mode)); }
      }
      this.unavailable = false;
      this.lastMessage = '已保存';
      return { ok: true, at: wrapped.payload.savedAtReal };
    } catch (e) {
      this.unavailable = true;
      this.lastMessage = '存储不可用，当前可继续游玩，但无法保存：' + (e?.message || e);
      return { ok: false, error: this.lastMessage };
    }
  }
  load(mode) {
    if (!this.storage) {
      this.unavailable = true;
      return { ok: false, error: '浏览器存储不可用', empty: true };
    }
    let primaryError = null;
    for (const [key, source] of [[saveKey(mode), 'primary'], [backupKey(mode), 'backup']]) {
      try {
        const raw = this._get(key);
        if (!raw) continue;
        if (differentVersion(raw))
          return { ok:false, incompatible:true, error:'本模式的存档属于其他版本，原件已保留' };
        const payload = parseSave(raw, { mode });
        if (source === 'backup') {
          // 备份有效而主档损坏：恢复主档，不静默丢弃备份。
          try { this._set(saveKey(mode), raw); } catch {}
        }
        return { ok: true, payload, source, recoveredFromBackup: source === 'backup', primaryError };
      } catch (e) {
        if (source === 'primary') primaryError = e.message;
        else return { ok: false, error: `主档损坏：${primaryError || '无主档'}；备份也无效：${e.message}`, empty: !primaryError };
      }
    }
    return { ok: false, empty: true, error: primaryError ? `主档损坏：${primaryError}` : '' };
  }
  // 只在明确放弃本局时使用，避免继续按钮从备份复活旧局。
  discard(mode) {
    try {
      this.storage?.removeItem(backupKey(mode));
      this.storage?.removeItem(saveKey(mode));
      return true;
    } catch { this.unavailable = true; return false; }
  }
  remove(mode) {
    try { this.storage?.removeItem(saveKey(mode)); } catch { this.unavailable = true; }
  }
  status() { return { unavailable: this.unavailable, message: this.lastMessage }; }
}
