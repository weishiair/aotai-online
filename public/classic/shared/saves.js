// 离线存档：格式/规则/地图版本校验、校验和、主档 + 上一份有效备份。无 DOM，可注入 localStorage。
import { SAVE_VERSION, RULES_VERSION, PROTOCOL } from './catalog.js';
import { MAP_VERSION } from './mountain.js';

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
export function parseSave(input, { mode = null } = {}) {
  let obj;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); } catch { throw new SaveError('存档不是有效 JSON', 'corrupt'); }
  } else obj = input;
  if (!obj || typeof obj !== 'object') throw new SaveError('存档为空', 'corrupt');
  if (obj.format !== SAVE_FORMAT) throw new SaveError('存档格式不匹配', 'format');
  if (obj.saveVersion !== SAVE_VERSION) throw new SaveError(`不支持的存档版本 ${obj.saveVersion}`, 'version');
  if (obj.rulesVersion !== RULES_VERSION) throw new SaveError(`规则版本不匹配（${obj.rulesVersion}）`, 'rules');
  if (obj.mapVersion !== MAP_VERSION) throw new SaveError(`地图版本不匹配（${obj.mapVersion}）`, 'map');
  if (obj.protocol !== PROTOCOL) throw new SaveError('存档协议版本不匹配', 'protocol');
  const { checksum, ...rest } = obj;
  if (!checksum || checksum !== fnv1a(canonical(rest))) throw new SaveError('存档校验和不一致', 'checksum');
  const p = obj.payload;
  assertTree(p);
  if (!p || !p.player || !p.room) throw new SaveError('存档缺少玩家或房间状态', 'shape');
  if (mode && p.room.mode !== mode) throw new SaveError(`存档模式为 ${p.room.mode}，不是 ${mode}`, 'mode');
  const pl = p.player;
  if (!pl.runId || !Array.isArray(pl.inventory) || !pl.needs || !pl.progress || !pl.body) throw new SaveError('存档玩家字段不完整', 'shape');
  if (!Number.isFinite(p.room.simSec) || p.room.simSec < 0) throw new SaveError('存档时钟无效', 'shape');
  for (const field of ['health', 'stamina', 'satiety', 'hydration', 'energy', 'temp']) {
    if (!Number.isFinite(pl.needs[field])) throw new SaveError('需求数值无效：' + field, 'shape');
  }
  const uids = new Set();
  for (const it of pl.inventory) {
    if (!it || typeof it.uid !== 'string' || uids.has(it.uid)) throw new SaveError('物品实例引用重复或缺失', 'shape');
    uids.add(it.uid);
  }
  if (pl.tentUid && !uids.has(pl.tentUid)) throw new SaveError('帐篷引用不存在', 'shape');
  const roomTents = Array.isArray(p.room.tents) ? p.room.tents : [];
  const tentIds = new Set();
  for (const t of roomTents) {
    if (!t || typeof t.id !== 'string') throw new SaveError('房间帐篷记录无效', 'shape');
    tentIds.add(t.id);
    if (t.ownerId === pl.id && (!t.uid || !uids.has(t.uid))) throw new SaveError('房间帐篷物资引用不存在', 'shape');
  }
  if (pl.tentId && !tentIds.has(pl.tentId)) throw new SaveError('悬空帐篷引用', 'shape');
  if (pl.task?.kind === 'build' && pl.task.params?.tentUid && !uids.has(pl.task.params.tentUid)) {
    throw new SaveError('搭建任务引用的帐篷不存在', 'shape');
  }
  return obj.payload;
}
export function saveKey(mode) { return `aotai-classic-save:${mode}`; }
export function backupKey(mode) { return `aotai-classic-backup:${mode}`; }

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
      if (old) {
        try { parseSave(old, { mode }); this._set(backupKey(mode), old); } catch { /* 不把坏档覆盖到有效备份 */ }
      }
      const wrapped = wrapSave({ ...payload, savedAtReal: this.now() });
      this._set(saveKey(mode), JSON.stringify(wrapped));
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
    // Copy the original slots once. Never restore a discarded classic slot from a legacy original.
    try {
      const marker = 'aotai-classic-copied:' + mode;
      if (!this._get(marker)) {
        for (const [from, to] of [['aotai-v13-backup:' + mode, backupKey(mode)], ['aotai-v13-save:' + mode, saveKey(mode)]]) {
          const raw = this._get(from);
          if (raw && !this._get(to)) this._set(to, raw);
        }
        this._set(marker, '1');
      }
    } catch { return { ok:false, error: '存储空间不足或不可用，旧档原件已保留。', empty: true }; }
    let primaryError = null;
    for (const [key, source] of [[saveKey(mode), 'primary'], [backupKey(mode), 'backup']]) {
      try {
        const raw = this._get(key);
        if (!raw) continue;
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
