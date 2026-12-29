// v1.4 HUD、名册、指南、弹窗辅助：无内部房间状态，只按传入快照渲染。
import {ACTIVITY_LABEL,describeRescue} from './labels.js';
import {v13Day} from '/shared/weather.js';
import { STAGES, formatStamp, stamp, goal } from '/shared/progress.js';
import { WAYPOINTS, ALL_LANDMARKS, ROUTE_SAMPLES, ROUTE_KM, ALT_SCALE, byId, branches, WORLD_W, WORLD_D } from '/shared/mountain.js';
import { nearHazard, inHazard } from '/shared/hazard-shape.js';
import { hazardPhaseAt } from '/shared/sites.js';
import { reliefTile } from './atlas.js';
import { MODES, ITEMS, presetName } from '/shared/catalog.js';
import { injuryLabel, restrictions, effectiveCap, STAGE_LABEL } from '/shared/needs.js';
import { STORIES, STORY_NODE_BY_ID, ENV_TRACES, INCIDENTS } from '/shared/sites.js';
import { outcomeLabel } from '/shared/room.js';
import { BALANCE_WARNING, SLIP_WINDOW_SECONDS } from '/shared/movement.js';

const $ = (id) => document.getElementById(id);
// Snapshot fields often stay unchanged across many updates.
function setText(el, value) {
  if (el && el.textContent !== value) el.textContent = value;
}
function setAttr(el, name, value) {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
}
// Only used for the three read-only displays owned by updateNeedsHUD.
const lastMarkup = new WeakMap();
function setMarkup(el, html) {
  if (lastMarkup.get(el) === html) return;
  el.innerHTML = html;
  lastMarkup.set(el, html);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function fmtTime(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
export function toast(text, ms = 3600) {
  if (!text) return;
  const dialog = document.querySelector('dialog[open]:is(#journal,#campDialog)');
  if (!dialog && $('hud')?.hidden && !$('joinOverlay')?.hidden) {
    setJoinStatus(text);
    return;
  }
  let box = $('toasts');
  if (dialog) {
    box = dialog.querySelector('.dialog-feedback');
    if (!box) {
      box = document.createElement('div');
      box.className = 'dialog-feedback';
      box.setAttribute('role','status');
      dialog.appendChild(box);
      dialog.addEventListener('close', () => box.remove(), {once:true});
    }
  }
  if (!box || box.lastElementChild?.textContent === String(text)) return;
  const div = document.createElement('div');
  div.className = 'toast'; div.textContent = String(text);
  box.appendChild(div);
  setTimeout(() => div.remove(), ms);
  while (box.children.length > (dialog ? 1 : 2)) box.firstChild.remove();
}
export function setJoinStatus(text) { if ($('joinStatus')) $('joinStatus').textContent = text ?? ''; }
export function chat({ name = '', color = '#fff', text = '', system = false }) {
  const log = $('chatLog');
  if (!log) return;
  const div = document.createElement('div');
  if (system) { div.className = 'sys'; div.textContent = text; }
  else {
    div.className = 'msg';
    const n = document.createElement('span'); n.className = 'name'; n.style.color = color; n.textContent = name + '：';
    div.append(n, document.createTextNode(text));
  }
  log.appendChild(div);
  while (log.children.length > 60) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}
export function setNetStatus(text, cls = '') {
  setText($('netText'), text);
  if ($('dot')) $('dot').className = cls;
}
const SESSION_LABELS = {
  online: '联机',
  offline: '单人离线',
  connecting: '连接中',
  reconnecting: '重连中',
  disconnected: '已断线',
  idle: '准备',
};
export function setSessionMode(kind = 'idle') {
  const mode = Object.hasOwn(SESSION_LABELS, kind) ? kind : 'idle';
  setAttr($('hud'), 'data-session', mode);
  setAttr($('brand'), 'data-session', mode);
  setAttr($('sessionPill'), 'data-session', mode);
  setText($('sessionModeTag'), SESSION_LABELS[mode]);
  const showRoster = mode === 'online' || mode === 'reconnecting';
  $('roomRosterBtn')?.toggleAttribute('hidden', !showRoster);
  if (!showRoster) setRosterOpen(false);
  $('chat')?.classList.toggle('is-offline', mode === 'offline');
}
export function setOnline(n) {
  const count = Math.max(1, Number(n) || 1);
  setText($('onlineText'), `同行 ${count}`);
  const others = Math.max(0, count - 1);
  setText($('roomPresenceTag'), others > 0 ? `另有 ${others} 人` : '仅你一人');
  setAttr($('roomRosterBtn'), 'data-has-others', others > 0 ? 'true' : 'false');
}
export function setPing(ms) { setText($('pingText'), ms == null ? '' : `${Math.round(ms)}ms`); }

export function setRosterOpen(open) {
  const pop = $('roomRosterPopover');
  const btn = $('roomRosterBtn');
  if (!pop || !btn) return;
  const next = !!open && !btn.hidden;
  pop.hidden = !next;
  setAttr(btn, 'aria-expanded', String(next));
}

let rosterHandlers = { onLocate: null, onCoop: null };
export function bindRosterActions({ onLocate = null, onCoop = null } = {}) {
  rosterHandlers = { onLocate, onCoop };
}

$('roomRosterBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('roomRosterPopover');
  if (pop) setRosterOpen(pop.hidden);
});
$('roomRosterPopover')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-roster-act]');
  if (!btn) return;
  const id = Number(btn.dataset.playerId);
  const act = btn.dataset.rosterAct;
  setRosterOpen(false);
  if (act === 'locate') rosterHandlers.onLocate?.(id);
  else if (act === 'coop') rosterHandlers.onCoop?.(id);
});
document.addEventListener('click', (e) => {
  const pop = $('roomRosterPopover');
  if (!pop || pop.hidden) return;
  if (!e.target.closest('#roomRosterPopover') && !e.target.closest('#roomRosterBtn')) setRosterOpen(false);
});

let lastRosterSig = '';
export function updateRoomRoster({ self, mode, remotes = new Map(), offline = false } = {}) {
  const pop = $('roomRosterPopover');
  if (!pop || offline) return;
  const modeName = MODES[mode]?.name || mode || '';
  setText($('rosterModeBadge'), modeName);

  const others = [];
  for (const r of remotes.values()) {
    const t = r?.t;
    if (!t || r.isBot || t.bot || t.npc || t.stage === 'expired') continue;
    const isMate = !!(self?.team && t.team && t.team === self.team);
    const connected = t.connected !== false;
    // 掉线保留的非队友不计入房间名单，避免“在线 N 人”却列出更多陌生行。
    if (!connected && !isMate) continue;
    const active = t.stage !== 'shopping' && !t.outcome;
    const distM = (self && Number.isFinite(t.x) && Number.isFinite(t.z) && active)
      ? Math.round(Math.hypot(t.x - self.x, t.z - self.z) * ALT_SCALE)
      : null;
    let status = '行进中';
    let statusKind = 'active';
    if (!connected) { status = '掉线保留'; statusKind = 'offline'; }
    else if (t.down || t.stage === 'down') { status = '倒地求救'; statusKind = 'down'; }
    else if (t.outcome) { status = outcomeLabel(t.outcome); statusKind = 'ended'; }
    else if (t.stage === 'shopping') { status = '采购准备'; statusKind = 'shopping'; }
    else if (t.tentId) { status = '扎营中'; statusKind = 'camp'; }
    others.push({
      id: t.id,
      name: t.name || `#${t.id}`,
      color: t.color || '#7fdcff',
      isMate,
      connected,
      active,
      distM,
      status,
      statusKind,
    });
  }
  others.sort((a, b) => (b.isMate - a.isMate) || (b.connected - a.connected) || ((a.distM ?? 1e9) - (b.distM ?? 1e9)));

  const onlineOthers = others.filter((o) => o.connected).length;
  const totalOnline = 1 + onlineOthers;
  setText($('rosterHeading'), `同房行者（${totalOnline} 人在线）`);

  const sig = `${modeName}|${self?.name || ''}|${self?.color || ''}|${self?.team || ''}|`
    + others.map((o) => `${o.id}:${o.name}:${o.isMate}:${o.statusKind}:${o.distM != null ? Math.round(o.distM / 10) : '-'}`).join(';');
  if (sig === lastRosterSig) return;
  lastRosterSig = sig;

  const rows = [];
  if (self) {
    rows.push(
      `<div class="roster-row is-self">`
      + `<i class="roster-dot" style="background:${esc(self.color || '#ffc98f')}"></i>`
      + `<div class="roster-info"><div class="roster-name-line"><b>${esc(self.name || '我')}</b><span class="roster-role self">本人</span>${self.team ? '<span class="roster-role mate">已组队</span>' : ''}</div>`
      + `<div class="roster-sub">当前在「${esc(modeName)}」公开房间</div></div></div>`,
    );
  }
  for (const o of others) {
    const distText = o.distM == null ? '' : (o.distM < 10 ? '就在身边' : o.distM >= 1000 ? `${(o.distM / 1000).toFixed(1)} km` : `${o.distM} m`);
    const actions = (o.active && o.connected)
      ? `<div class="roster-acts"><button type="button" data-roster-act="locate" data-player-id="${o.id}">定位</button><button type="button" data-roster-act="coop" data-player-id="${o.id}">合作</button></div>`
      : '';
    rows.push(
      `<div class="roster-row${o.isMate ? ' is-mate' : ''}${o.statusKind === 'down' ? ' is-down' : ''}">`
      + `<i class="roster-dot" style="background:${esc(o.color)}"></i>`
      + `<div class="roster-info"><div class="roster-name-line"><b>${esc(o.name)}</b>`
      + `<span class="roster-role ${o.isMate ? 'mate' : 'room'}">${o.isMate ? '队友' : '同房'}</span>`
      + `<span class="roster-state" data-state="${esc(o.statusKind)}">${esc(o.status)}</span></div>`
      + (distText ? `<div class="roster-sub">直线距离 ${esc(distText)}</div>` : '')
      + `</div>${actions}</div>`,
    );
  }
  if (!others.length) {
    rows.push('<div class="roster-empty">房间里目前只有你一位真人。同服务器选择相同模式的玩家加入后会立刻显示在这里。</div>');
  }
  const listEl = $('rosterList');
  if (listEl) listEl.innerHTML = rows.join('');
  setText(
    $('rosterFoot'),
    others.length
      ? '按 M 打开大地图可看全部方位 · 组队后共享标点与轨迹'
      : '提示：背景徒步者不是真人玩家，不计入房内人数',
  );
}

let lastLobbySig = '';
export function renderLobbyRooms(data, currentMode, { onSelectMode = null } = {}) {
  const bar = $('roomLobbyBar');
  const titleEl = $('roomLobbyTitle');
  const metaEl = $('roomLobbyMeta');
  const badgeEl = $('joinBtnBadge');
  if (!bar || !titleEl || !metaEl) return;

  const modeName = MODES[currentMode]?.name || currentMode;
  if (!data) {
    setAttr(bar, 'data-state', 'checking');
    setText(titleEl, '正在查询联机房间人数…');
    metaEl.replaceChildren();
    if (badgeEl) badgeEl.hidden = true;
    lastLobbySig = 'checking';
    return;
  }
  if (data.offline || !data.ok) {
    setAttr(bar, 'data-state', 'offline');
    setText(titleEl, '未连上联机服务 · 可直接离线独行');
    setMarkup(metaEl, '<span class="lobby-note">联机需连接服务端；单人游玩不受影响</span>');
    if (badgeEl) badgeEl.hidden = true;
    lastLobbySig = 'offline';
    return;
  }

  const rooms = data.rooms || {};
  const cur = rooms[currentMode] || { count: 0, players: [] };
  const others = Object.entries(rooms)
    .filter(([m, info]) => m !== currentMode && (info?.count || 0) > 0)
    .map(([m, info]) => ({ mode: m, name: MODES[m]?.name || m, count: info.count }));

  const sig = `${currentMode}|${cur.count}|${(cur.players || []).map((p) => p.name).join(',')}|${others.map((o) => `${o.mode}:${o.count}`).join(',')}`;
  if (sig === lastLobbySig) return;
  lastLobbySig = sig;

  if (cur.count > 0) {
    setAttr(bar, 'data-state', 'occupied');
    setText(titleEl, `「${modeName}」房内当前 ${cur.count} 人在线`);
    const chips = (cur.players || []).slice(0, 4).map((p) =>
      `<span class="lobby-player-chip"><i style="background:${esc(p.color || '#7fdcff')}"></i>${esc(p.name)}</span>`,
    );
    if ((cur.players || []).length > 4) chips.push(`<span class="lobby-more">+${cur.players.length - 4}</span>`);
    for (const o of others) {
      chips.push(`<button type="button" class="lobby-switch-btn" data-switch-mode="${esc(o.mode)}">另：${esc(o.name)} ${o.count}人</button>`);
    }
    metaEl.innerHTML = chips.join('');
    if (badgeEl) {
      badgeEl.hidden = false;
      badgeEl.dataset.occupied = 'true';
      setText(badgeEl, `${cur.count}人在线`);
    }
  } else if (others.length > 0) {
    setAttr(bar, 'data-state', 'elsewhere');
    setText(titleEl, `「${modeName}」当前空房 · 其他模式有人`);
    metaEl.innerHTML = others.map((o) =>
      `<button type="button" class="lobby-switch-btn is-highlight" data-switch-mode="${esc(o.mode)}">切到 ${esc(o.name)}（${o.count}人在线）</button>`,
    ).join('');
    if (badgeEl) {
      badgeEl.hidden = false;
      badgeEl.dataset.occupied = 'false';
      setText(badgeEl, '当前空房');
    }
  } else {
    setAttr(bar, 'data-state', 'empty');
    setText(titleEl, `联机在线 · 「${modeName}」当前无人`);
    metaEl.innerHTML = '<span class="lobby-note">出发将进入公开房，同服同模式好友会自动汇合</span>';
    if (badgeEl) {
      badgeEl.hidden = false;
      badgeEl.dataset.occupied = 'false';
      setText(badgeEl, '当前空房');
    }
  }
  if (onSelectMode) {
    for (const btn of metaEl.querySelectorAll('[data-switch-mode]')) {
      btn.addEventListener('click', () => onSelectMode(btn.dataset.switchMode));
    }
  }
}
export function setLamp(on) { setAttr($('lampBtn'), 'aria-pressed', String(!!on)); }
export function setMute(m) { setAttr($('muteBtn'), 'aria-pressed', String(!!m)); }
export function setCamp(on) { $('campBadge')?.toggleAttribute('hidden', !on); setAttr($('campBtn'), 'aria-pressed', String(!!on)); }

export function setRegistryOpen(open) {
  const el = $('registryModal'); if (!el) return;
  el.hidden = !open; if (open) setGuideOpen(false);
  $('btnLbToggle')?.setAttribute('aria-pressed', String(!!open));
}
export function setGuideOpen(open) {
  const el = $('guideModal'); if (!el) return;
  el.hidden = !open; if (open) setRegistryOpen(false);
}
export function closeModals() {
  setRegistryOpen(false); setGuideOpen(false);
  setRosterOpen(false);
  closeChat();
}
export function openChat() {
  const c = $('chat'); if (!c) return;
  c.classList.add('chat-active', 'mobile-open');
  $('chatInput')?.focus();
}
export function closeChat() {
  const c = $('chat'); if (!c) return;
  c.classList.remove('chat-active', 'mobile-open');
  if (document.activeElement === $('chatInput')) $('chatInput').blur();
}
export const chatInput = $('chatInput');
$('registryClose')?.addEventListener('click', () => setRegistryOpen(false));
$('guideClose')?.addEventListener('click', () => setGuideOpen(false));
$('fieldGuide')?.addEventListener('click', () => setGuideOpen(true));
$('guideBtn')?.addEventListener('click', () => setGuideOpen($('guideModal')?.hidden));
$('registryBtn')?.addEventListener('click', () => setRegistryOpen($('registryModal')?.hidden));
$('btnGuideMobile')?.addEventListener('click', () => setGuideOpen($('guideModal')?.hidden));
$('btnLbToggle')?.addEventListener('click', () => setRegistryOpen($('registryModal')?.hidden));

export function setLeaderboard(list) {
  const box = $('lbList'); if (!box) return;
  box.replaceChildren();
  if (!Array.isArray(list) || !list.length) {
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = '虚位以待 —— 平安出山';
    box.appendChild(li); return;
  }
  list.forEach((e, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="lb-left"><b>${i + 1}</b>${esc(e.name)}${e.safe ? '<span class="lb-tag">全员平安</span>' : ''}${e.rescueOthers ? `<span class="lb-tag rescue">施救×${e.rescueOthers}</span>` : ''}${!e.downs && !e.falls ? '<span class="lb-tag">无伤</span>' : ''}</span><span class="lb-meta">${e.visited || 0}/${WAYPOINTS.length} · ${fmtTime(e.seconds)}</span>`;
    box.appendChild(li);
  });
}

// 小地图与全屏地图共用地形底图（只构建一次）。
let reliefCache = null;
export function reliefCanvas() {
  const tile = reliefTile(window);
  const ready = !!(tile?.complete && tile.naturalWidth);
  if (reliefCache && reliefCache.ready === ready) return reliefCache;
  const c = document.createElement('canvas'); c.width = 416; c.height = 200;
  const ctx = c.getContext('2d');

  // 直接用路线包围盒缩放，保证支路与湖岸完整可见。
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, , z] of ROUTE_SAMPLES) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const scale = Math.min(360 / (maxX - minX + 160), 160 / (maxZ - minZ + 180));
  const ox = 208 - (minX + maxX) * .5 * scale, oy = 100 - (minZ + maxZ) * .5 * scale;
  const wx = (x) => ox + x * scale, wz = (z) => oy + z * scale;
  ctx.fillStyle='#14181c'; ctx.fillRect(0,0,c.width,c.height);
  if (ready) {
    ctx.save();
    ctx.globalAlpha = .58;
    ctx.filter = 'grayscale(100%) contrast(125%)';
    ctx.drawImage(tile,wx(-WORLD_W / 2),wz(-WORLD_D / 2),WORLD_W*scale,WORLD_D*scale);
    ctx.restore();
  }
  ctx.strokeStyle = '#f2f5f7'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (const [x, , z, s] of ROUTE_SAMPLES) {
    ctx.lineTo(wx(x), wz(z));
    if (s === byId.summit.s) {
      ctx.stroke();ctx.beginPath();ctx.moveTo(wx(x),wz(z));ctx.strokeStyle='#7ac7e8';
    }
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(242,245,247,0.52)'; ctx.setLineDash([3,2]);
  for (const b of branches) {
    ctx.beginPath(); for (const [x,,z] of b.line) ctx.lineTo(wx(x),wz(z)); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.font = '600 13px "PingFang SC", sans-serif'; ctx.textAlign = 'center'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
  ctx.fillStyle = '#f2f5f7';
  for (const id of ['village', 'ao', 'plane', 'scree', 'summit', 'forest', 'exit']) {
    const w = byId[id];
    const x = wx(w.x), y = wz(w.z);
    ctx.fillStyle = id === 'summit' ? '#d43b3b' : '#f2f5f7';
    ctx.beginPath(); ctx.arc(x,y,2.5,0,Math.PI*2); ctx.fill();
    ctx.fillStyle = '#f2f5f7';
    ctx.fillText(w.name, x, y - 7);
  }
  reliefCache = { canvas: c, wx, wz, ready };
  return reliefCache;
}

export function drawMinimap({ self, players = [], journal, visible = true }) {
  const cv = $('minimap'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const base = reliefCanvas();
  ctx.clearRect(0, 0, 416, 200);
  ctx.drawImage(base.canvas, 0, 0);
  for (const p of players) {
    if (!p || p.id === self?.id || p.bot || p.npc) continue;
    ctx.fillStyle = p.down ? '#ff4f4f' : p.team && p.team === self?.team ? '#ffb85c' : p.color || '#7fdcff';
    ctx.beginPath(); ctx.arc(base.wx(p.x), base.wz(p.z), p.down ? 6 : 4.5, 0, Math.PI * 2); ctx.fill();
    if (p.down) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  if (self?.nextId && byId[self.nextId]) {
    const {x,z} = byId[self.nextId];
    ctx.strokeStyle='#ffcc78'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.arc(base.wx(x),base.wz(z),7,0,Math.PI*2); ctx.stroke();
  }
  if (self) {
    ctx.save(); ctx.translate(base.wx(self.x), base.wz(self.z)); ctx.rotate(Math.PI / 2 - self.ry);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#111';
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-7, 6); ctx.lineTo(-4, 0); ctx.lineTo(-7, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  $('mapCard')?.classList.toggle('nav-hidden', !visible);
}

// 罗盘：世界 +Z 为南(方位 0)，+X 为东(π/2)，-Z 为北(π)。
const COMPASS_W = 320, COMPASS_H = 34, CX = 160, SPAN = 75 * Math.PI / 180, PX = (CX - 12) / SPAN;
const compassCtx = $('compass')?.getContext('2d');
function normDelta(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }
export function drawCompass({ yaw = 0, pos = { x: 0, z: 0 }, nextWp = null, nearestCamp = null, downed = [], tracked = null } = {}) {
  const ctx = compassCtx; if (!ctx) return;
  ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, COMPASS_W, COMPASS_H);
  ctx.strokeStyle = 'rgba(242,245,247,.22)'; ctx.beginPath(); ctx.moveTo(8, 31); ctx.lineTo(312, 31); ctx.stroke();
  ctx.font = '700 11px "PingFang SC", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const c of [{ t: '北', b: Math.PI, col: '#d43b3b' }, { t: '东', b: Math.PI / 2, col: '#f2f5f7' }, { t: '南', b: 0, col: '#f2f5f7' }, { t: '西', b: -Math.PI / 2, col: '#f2f5f7' }]) {
    const d = normDelta(c.b - yaw); if (Math.abs(d) > SPAN) continue;
    ctx.fillStyle = c.col; ctx.fillText(c.t, CX - d * PX, 22);
  }
  const marker = (target, label, color, icon) => {
    if (!target || !Number.isFinite(target.x)) return;
    const d = normDelta(Math.atan2(target.x - pos.x, target.z - pos.z) - yaw);
    const off = Math.abs(d) > SPAN;
    const x = off ? (d > 0 ? 10 : 310) : CX - d * PX;
    ctx.fillStyle = color; ctx.font = 'bold 12px sans-serif';
    ctx.fillText(icon || label, x, 10);
    if (target.labelText) { ctx.font = '10px sans-serif'; ctx.fillText(target.labelText, Math.max(24, Math.min(296, x)), 29); }
  };
  marker(nearestCamp, '△', '#dce3e8', '△');
  marker(nextWp, '◆', '#f2f5f7', '◆');
  if (nextWp && Number.isFinite(nextWp.x)) {
    const meters = nextWp.routeMeters ?? Math.round(Math.hypot(nextWp.x - pos.x, nextWp.z - pos.z) * ALT_SCALE);
    ctx.font = '600 10px "PingFang SC", sans-serif';
    const line = nextWp.name + '  ' + (meters >= 1000 ? (meters / 1000).toFixed(1) + ' km' : meters + ' m');
    const tw = ctx.measureText(line).width;
    ctx.fillStyle = 'rgba(10,13,16,.72)'; ctx.fillRect(CX - tw * .5 - 6, 20, tw + 12, 14);
    ctx.fillStyle = '#f2f5f7'; ctx.fillText(line, CX, 27);
  }
  for (const t of downed) marker(t, '!', '#d43b3b', '!');
  if (tracked) marker(tracked, '追', '#7ac7e8', '◎');
}

const NEED_DEFS = [
  ['health', 0, 100, '健康'], ['stamina', 0, 100, '体力'], ['satiety', 0, 100, '饱腹'],
  ['hydration', 0, 100, '水分'], ['energy', 0, 100, '精力'], ['temp', 29.5, 37.5, '体温'],
];
let expandedNeeds = false;
function setNeedsExpanded(next) {
  expandedNeeds = !!next;
  const p = $('needsPanel'); p?.classList.toggle('expanded', expandedNeeds);
  $('needsExpandBtn')?.setAttribute('aria-expanded', String(expandedNeeds));
  if ($('needsExpandBtn')) $('needsExpandBtn').textContent = expandedNeeds ? '收起' : '展开';
}
$('needsExpandBtn')?.addEventListener('click', () => setNeedsExpanded(!expandedNeeds));
$('needsMinimalBar')?.addEventListener('click', () => setNeedsExpanded(!expandedNeeds));

export function updateNeedsHUD(s, { mode, offline, simSec }) {
  if (!s) return;
  const n = s.needs || {};
  for (const [key, min, max, label] of NEED_DEFS) {
    const row = $('need-' + key); if (!row) continue;
    const v = Number(n[key] ?? (key === 'temp' ? 37 : 100));
    const pct = Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
    const fill = row.querySelector('.need-fill');
    const val = row.querySelector('.need-value');
    const trend = n.trends?.perSec?.[key];
    let arrow = '';
    if (key === 'temp' && n.change < -0.0002) arrow = ' ↓';
    else if (key === 'temp' && n.change > 0.0002) arrow = ' ↑';
    else if (trend && Math.abs(trend) > 0.015) arrow = trend > 0 ? ' ↑' : ' ↓';
    if (fill) { fill.style.width = pct.toFixed(1) + '%'; }
    if (val) setText(val, key === 'temp' ? `${v.toFixed(1)}°` : `${Math.round(v)}${arrow}`);
    const danger = (key === 'temp' ? v < 33.5 : v < 22) || (key === 'temp' && v < 35);
    const warn = !danger && (key === 'temp' ? v < 35.5 : v < 40);
    row.classList.toggle('danger', danger); row.classList.toggle('critical', danger);
    row.classList.toggle('warn', warn); row.classList.toggle('low', warn);
    setAttr(row, 'aria-valuenow', String(Math.round(v)));
  }
  setText($('wetText'), (n.wet || 0) > 0.15 ? `湿冷 ${Math.round(n.wet * 100)}%` : '干燥');
  if ($('weightText')) {
    const kg = (s.massG / 1000).toFixed(2);
    const t = s.derived?.tier || { label: '标准' };
    setText($('weightText'), `${kg} kg · ${t.label}${s.task ? ' · 行动中' : ''}`);
  }
  if ($('injuryList')) {
    const inj = s.injuries || [];
    setMarkup($('injuryList'), inj.length
      ? inj.map((i) => `<span class="tag ${i.treated ? 'ok' : 'bad'}" title="${esc(i.cause)}">${i.treated ? '已稳定' : '未处理'} · ${esc(injuryLabel(i.type))}</span>`).join(' ')
      : '<span class="empty-inline">无伤势</span>');
  }
  if ($('warnList')) {
    const w = s.warnings || [];
    setMarkup($('warnList'), w.length ? w.map((x) => `<span class="tag warn">! ${esc(x.label)}</span>`).join(' ') : '<span class="empty-inline">状态平稳</span>');
  }
  if ($('needsAlertInline')) {
    const inj = s.injuries || [];
    const w = s.warnings || [];
    const parts = [];
    if (inj.length) parts.push(`伤 ${inj.length}`);
    if (w.length) parts.push(w[0].label);
    const hasAlert = parts.length > 0;
    $('needsPanel')?.classList.toggle('alert', hasAlert);
    $('needsAlertInline').hidden = !hasAlert;
    if (hasAlert) setText($('needsAlertInline'), parts.join(' · '));
  }
  if ($('equipmentMini')) {
    const d = s.derived || {};
    setMarkup($('equipmentMini'), `<span>帐 ${d.tentId ? esc(ITEMS[d.tentId].name) : '无'}</span> <span>食 ${d.food ?? 0}</span> <span>饮 ${d.waterServings ?? 0}</span> <span>气 ${d.fuelUnits ?? 0}</span> <span>急 ${d.kits ?? 0}</span>`);
  }
  setText($('tempText'), `体温 ${(n.temp ?? 37).toFixed(1)}°C · ${STAGE_LABEL[n.tempStage || 0]}`);
  setText($('resText'), `食 ${s.derived?.food ?? 0} · 水 ${s.derived?.waterServings ?? 0} · 重 ${(s.massG / 1000).toFixed(2)}kg`);
  if ($('stamFill')) $('stamFill').style.width = `${n.stamina ?? 100}%`;
  if ($('tempFill')) $('tempFill').style.width = `${Math.max(0, Math.min(100, ((n.temp ?? 37) - 29.5) / 8 * 100))}%`;
  if ($('minStamFill')) {
    const stam = Number(n.stamina ?? 100);
    $('minStamFill').style.width = `${Math.max(0, Math.min(100, stam)).toFixed(1)}%`;
    const stamActive = stam < 98.5 || !!s.lock || !!s.sprintRest;
    $('minStamWrap')?.classList.toggle('is-active', stamActive);
    $('minStamWrap')?.classList.toggle('is-low', stam < 28 || !!s.lock);
  }
  if ($('minWeightText')) {
    const kg = (s.massG / 1000).toFixed(1);
    setText($('minWeightText'), `${kg} kg`);
  }
  // 极寒失温边缘冻霜
  const curTemp = Number(n.temp ?? 37);
  document.body.classList.toggle('is-freezing', curTemp < 35.3);
  if ($('tldVitalOrbs')) {
    const tempPct = Math.max(0, Math.min(100, ((curTemp - 29.5) / 8) * 100));
    const orbs = [
      { id: 'temp', name: '体温', pct: tempPct, text: `${curTemp.toFixed(1)}°`, drop: (n.change || 0) < -0.0002, cold: curTemp < 35.5, danger: curTemp < 33.8, path: 'M14 5a2 2 0 114 0v12.2a5.5 5.5 0 11-4 0V5z' },
      { id: 'hydration', name: '水分', pct: Number(n.hydration ?? 100), text: `${Math.round(n.hydration ?? 100)}%`, drop: (n.trends?.perSec?.hydration || 0) < -0.02, warn: (n.hydration ?? 100) < 35, danger: (n.hydration ?? 100) < 20, path: 'M16 4S7 14 7 20a9 9 0 0018 0C25 14 16 4 16 4z' },
      { id: 'satiety', name: '饱腹', pct: Number(n.satiety ?? 100), text: `${Math.round(n.satiety ?? 100)}%`, drop: (n.trends?.perSec?.satiety || 0) < -0.02, warn: (n.satiety ?? 100) < 35, danger: (n.satiety ?? 100) < 20, path: 'M8 9h16c1.5 0 2 2 2 4 0 7-4 13-10 13S6 20 6 13c0-2 .5-4 2-4z' },
      { id: 'energy', name: '精力', pct: Number(n.energy ?? 100), text: `${Math.round(n.energy ?? 100)}%`, drop: (n.trends?.perSec?.energy || 0) < -0.02, warn: (n.energy ?? 100) < 30, danger: (n.energy ?? 100) < 18, path: 'M22 18.5A9.5 9.5 0 0111.5 6a9.5 9.5 0 1010.5 12.5z' },
      { id: 'health', name: '健康', pct: Number(n.health ?? 100), text: `${Math.round(n.health ?? 100)}`, drop: (n.trends?.perSec?.health || 0) < -0.015, warn: (n.health ?? 100) < 55, danger: (n.health ?? 100) < 32, path: 'M16 27S5 20.5 5 12.5A6 6 0 0116 9a6 6 0 0111 3.5C27 20.5 16 27 16 27z' },
    ];
    const html = orbs.map((o) => {
      const pct = Math.max(0, Math.min(100, o.pct));
      const yClip = (29 - (pct / 100) * 24).toFixed(1);
      const fill = o.danger ? '#d43b3b' : o.cold ? '#7ac7e8' : o.warn ? '#e2a93b' : '#f2f5f7';
      const cls = `tld-orb${o.cold ? ' is-cold' : ''}${o.warn ? ' is-warn' : ''}${o.danger ? ' is-danger' : ''}${o.drop ? ' is-drop' : ''}`;
      return `<span class="${cls}" title="${o.name} ${o.text}">`
        + `<i class="orb-drop">⌄</i>`
        + `<svg viewBox="0 0 32 32"><defs><clipPath id="orb-cp-${o.id}"><rect x="0" y="${yClip}" width="32" height="32"/></clipPath></defs>`
        + `<path d="${o.path}" fill="rgba(242,245,247,0.18)"/><path d="${o.path}" fill="${fill}" clip-path="url(#orb-cp-${o.id})"/></svg>`
        + `<em class="orb-val">${o.text}</em></span>`;
    }).join('');
    setMarkup($('tldVitalOrbs'), html);
  }
  if ($('minAlertPills')) {
    const pills = [];
    const temp = Number(n.temp ?? 37);
    if (temp < 33.5) pills.push(['danger', '失温']);
    else if (temp < 35.5) pills.push(['cold', '偏冷']);
    if ((n.wet ?? 0) > 0.30) pills.push(['cold', '湿冷']);
    if ((s.altitude?.level || 0) > 0) pills.push(['warn', `高反 ${s.altitude.level}`]);
    const untreated = (s.injuries || []).filter((i) => !i.treated);
    if (untreated.length) pills.push(['danger', injuryLabel(untreated[0].type)]);
    if (s.lock) pills.unshift(['danger', '力竭']);
    setMarkup($('minAlertPills'), pills.slice(0, 4).map(([cls, txt]) => `<span class="min-pill ${cls}">${esc(txt)}</span>`).join(''));
    $('needsPanel')?.setAttribute('data-min-alerts', String(pills.length));
  }
}

let lastLandmarkKey = '';
let landmarkShowUntil = 0;
export function resetLandmarkBanner() {
  lastLandmarkKey = '';
  landmarkShowUntil = 0;
  $('centerHud')?.classList.remove('landmark-show');
}

function countdownSeconds(value) {
  return Number.isFinite(value) ? Math.max(0, Math.ceil(value)) : '—';
}

export function updateProgressHUD(s, pos, simSec, weather = s?.weather) {
  if (!s) return;
  let best = null, bd = 90;
  for (const w of ALL_LANDMARKS) {
    const d = Math.hypot(w.x - pos.x, w.z - pos.z);
    if (d < bd) { bd = d; best = w; }
  }
  const wpLabel = best ? (best.alias ? `${best.name}（${best.alias}）` : best.name) : '山野中';
  setText($('wpName'), wpLabel);
  const nowWall = performance.now();
  const lmKey = best ? best.id : '';
  if (lmKey && lmKey !== lastLandmarkKey) {
    lastLandmarkKey = lmKey;
    landmarkShowUntil = nowWall + 4600;
  }
  $('centerHud')?.classList.toggle('landmark-show', nowWall < landmarkShowUntil);
  setText($('stageName'), STAGES[s.progress?.stage] ?? '入山');
  for (const seal of $('stageStrip').querySelectorAll('[data-seal]')) {
    const done = s.progress?.milestones?.[seal.dataset.seal];
    seal.classList.toggle('done', !!done);
    setAttr(seal, 'title', done ? formatStamp(done) : '尚未抵达');
  }
  setText($('progText'), `${((s._mileage || 0) * ROUTE_KM).toFixed(1)} / ${ROUTE_KM.toFixed(1)} km`);
  if ($('progFill')) $('progFill').style.width = `${Math.min(100, (s._mileage || 0) * 100).toFixed(1)}%`;
  if ($('mountainTime')) {
    const tod = s.day?.timeOfDay ?? 0.26;
    const mins = Math.min(1439, Math.floor(tod * 1440 + 1e-8));
    const hh = String(Math.floor(mins / 60)).padStart(2, '0'), mm = String(mins % 60).padStart(2, '0');
    const dayNum = s.day?.dayNumber ?? (Math.floor((simSec ?? 0) / (s.room?.dayLenSec || 1080)) + 1);
    setText($('mountainTime'), `第${dayNum}天 ${hh}:${mm}`);
  }
  $('campBadge')?.toggleAttribute('hidden', !(s.tent && s.tent.occupants?.length && s.tentId && (s.tent.myTent || s.activity === 'inside' || s.activity === 'sleeping')));
  setAttr($('campBtn'), 'aria-pressed', String(!!s.tentId));
  if ($('campBtn')) {
    const span = $('campBtn').querySelector('.ctrl-label') || $('campBtn').querySelector('span');
    if (span) setText(span, s.tentId ? '帐内' : s.task?.kind === 'build' ? '搭建中' : '扎营');
  }
  const wPhase = weather?.phase || 'sunny';
  let reading = Math.round(s._alt || 2500) + ' m';
  if (weather?.wind) {
    reading += ' · ' + Math.round(weather.temperature) + '℃';
    if (innerWidth >= 980) reading += ' · ' + Math.round(weather.wind.speed) + ' m/s';
  }
  setText($('wpAlt'), reading);
  $('stormBadge')?.toggleAttribute('hidden', wPhase !== 'storm');
  if ($('weatherBanner')) {
    const b = $('weatherBanner');
    if (wPhase === 'sunny' && weather?.visibility < 200) {
      b.toggleAttribute('hidden', false);
      setAttr(b, 'class', 'warning');
      const cause = weather.blowing > .35 ? '地吹雪' : '山雾';
      setText(b, cause + ' · 能见度 ' + weather.visibility + ' m · 留意路标');
    } else if (wPhase === 'sunny') b.toggleAttribute('hidden', true);
    else {
      b.toggleAttribute('hidden', false); setAttr(b, 'class', wPhase);
      const seconds = countdownSeconds(weather?.remainSec);
      const advice = s.tentId ? '留意帐篷耐久' : '找背风处扎营';
      const kind = weather?.precip?.label || '风雪';
      const duration = weather?.wind ? '降水约剩' : '强风持续';
      const text = wPhase === 'storm'
        ? `${kind} · ${duration} ${seconds} 秒 · ${advice}`
        : `⚠ ${kind}预警 · 约 ${seconds} 秒后到达`;
      if (b.textContent !== text) b.textContent = text;
    }
  }
  if ($('hazardBanner')) {
    const hazards = [];
    for (const h of s.hazards || []) {
      if (!nearHazard(h,pos)) continue;
      if (!Number.isFinite(h.end)) { hazards.push(h); continue; }
      const phase = hazardPhaseAt(h,simSec);
      if (!['active','warning'].includes(phase)) continue;
      const inside = inHazard(h,pos);
      if (!inside && phase==='active' && !['rockfall','snowpit'].includes(h.kind)) continue;
      const until = phase==='warning' ? h.start+h.warningSec : h.end;
      hazards.push({...h,phase,inside,remainSec:until-simSec});
    }
    const hz = hazards.find(h => h.phase==='active' && h.inside)
      || hazards.find(h => h.phase==='warning' && h.inside) || hazards[0];
    const b = $('hazardBanner');
    if (!hz) b.toggleAttribute('hidden', true);
    else {
      const hitZone=hz.phase==='active' && hz.inside;
      b.toggleAttribute('hidden', false); setAttr(b, 'class', hitZone?'danger':'warning');
      const prefix=hz.phase==='warning'?'⚠ 前兆预警':hitZone?'‼ 危险生效':'⚠ 附近危险';
      const touch=document.body.classList.contains('touch-mode') || matchMedia('(pointer:coarse)').matches;
      const hint=hz.kind==='snowpit' && touch ? '开启稳步绕行，受困后连续点按挣脱。' : hz.guide;
      const text=prefix+' · '+hz.name+'（'+countdownSeconds(hz.remainSec)+' 秒） · '+(hint || '');
      if(b.textContent!==text)b.textContent=text;
    }
  }
}

export function showSelfTalk(text) {
  setText($('selfTalk'), text ? '“' + text + '”' : '');
}

export function showAdvice(text, risk = null) {
  const el = $('advice'); if (!el) return;
  setText(el, text || '');
  if (risk) setAttr(el, 'data-risk', risk); else el.removeAttribute('data-risk');
}

export function updateBalancePrompt(actor) {
  const el = $('balancePrompt');
  const visible = actor && actor.mode !== 'roam' && !actor.fallLeft &&
    (actor.sliding || actor.danger > BALANCE_WARNING);
  if (!visible) {
    if (!el.hidden) el.hidden = true;
    return;
  }
  const touch = document.body.classList.contains('touch-mode') || matchMedia('(pointer: coarse)').matches;
  const release = touch ? '松开摇杆' : '松开方向键';
  const steady = touch ? '点这里稳住' : '按 V 稳住';
  const braking = actor.sliding && actor.brace > 0;
  const warning = actor.sliding ? '要摔了' : '脚下不稳';
  let action = actor.steady ? release : steady + '或' + release;
  if (braking) action = '正在稳住…';
  else action = warning + ' · ' + action;
  if (el.hidden) el.hidden = false;
  el.toggleAttribute('data-slip', actor.sliding);
  setText($('balanceAction'), action);
  setText($('balanceTime'), actor.sliding && !braking ? (Math.ceil(actor.slideLeft * 10) / 10).toFixed(1) + ' 秒' : '');
  if (actor.sliding) el.style.setProperty('--remaining', Math.round(100 * actor.slideLeft / SLIP_WINDOW_SECONDS) + '%');
}

export function showDownOverlay(s,mode,simNow,offline=false) {
  const overlay=$('collapseOverlay'), down=s.down;
  if (!overlay) return;
  if (!down && !s.evac) {overlay.hidden=true;return;}
  const roam=mode==='roam', evacuating=!!s.evac;
  const label = {hypothermia:'严重失温',cold:'严重失温',health:'健康耗尽',fall:'重摔重伤',lost:'迷失失能'}[down?.cause]||'濒危倒地';
  const ref=evacuating?s.evac:down;
  const elapsed=Math.max(0, simNow - (s.day?.simSec ?? s.simSec));
  const seconds=Math.max(0, Math.ceil((ref.remainingSec || 0)-elapsed));
  if (overlay.hidden || overlay.dataset.id!==String(ref.id)) {
    overlay.dataset.id=ref.id;
    $('sendBack').hidden = !roam || evacuating;
    $('evacSelfBtn').hidden = roam || evacuating || !s.derived?.sat;
    $('giveUpBtn').hidden = roam || evacuating;
    $('waitDownBtn').hidden = roam || evacuating || offline;
    $('collapseNote').textContent=evacuating ? '救援已锁定。等待期间无法移动，撤离将结束本次行程。' :
      roam ? '可点立即送回，或按空格返回最近到达的安全航点。' :
      offline ? (s.derived?.sat ? '离线独行可使用卫星通信器撤离。' : '离线独行没有队友可施救，当前也没有可用通信器。') :
      '同伴可携急救包靠近后按 F 施救，或在手记中为你呼叫卫星救援。';
  }
  overlay.hidden=false;
  $('collapseTitle').textContent=evacuating?'卫星救援已受理':'求救 · '+label;
  $('collapseWp').textContent=evacuating ? (s.evac.byName||'同行者')+' 已呼叫救援' :
    '你在「'+(down.wp||'山野')+'」附近倒地，暂时无法行动';
  $('collapseCount').textContent=(evacuating?'撤离倒计时 ':roam?'自动送回倒计时 ':'救援窗口剩余 ')+seconds+' 秒';
}

export function showFinish(s, meta = {}) {
  const ov = $('finishOverlay'); if (!ov) return;
  const r = s.result || {}, outcome = s.outcome || r.outcome || 'withdraw';
  ov.hidden = false;
  const titles = { home: '平安出山', withdraw: '主动下撤 · 平安出山', evacuated: '救援撤离', lost: '失联于风雪', died: '遇难 · 永远留在山中' };
  $('finishTitle').textContent = titles[outcome] || outcomeLabel(outcome);
  $('finishMemorial').hidden = outcome !== 'died';
  const ratings = { home: '秦岭行者 · 敬畏群山', offRoute: '隐藏结局 · 平安归来', withdraw: '知返 · 平安', evacuated: '知返 · 平安' };
  $('finishRating').textContent = ({ home: '🏔️', offRoute: '🧭', withdraw: '🌲', evacuated: '🌲' })[outcome] || '🕯️';
  $('finishRatingLabel').textContent = r.teamStatus || ratings[outcome] || outcomeLabel(outcome);
  $('finishRatingLabel').className = outcome === 'home' ? 'rating-s' : outcome === 'died' || outcome === 'lost' ? 'rating-d' : 'rating-b';
  const atStation = outcome === 'home' || outcome === 'offRoute';
  setText($('finishOutcomeReason'), atStation
    ? '值守员：“确认你已安全下山。这次违规穿越已登记，请遵守封闭管理规定。”'
    : r.reason || outcomeLabel(outcome));
  const fine = $('stationFine');
  fine.hidden = !atStation;
  if (!fine.hidden && meta.firstReport && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    fine.animate([
      { opacity: 0, transform: 'translateY(-10px) rotate(-2deg)' },
      { opacity: 1, transform: 'none' },
    ], { delay: 1200, duration: 300, easing: 'ease-out', fill: 'backwards' });
  }
  $('finishTeamStatus').textContent = r.teamStatus ? `同行判定：${r.teamStatus}${r.partnerOutcome ? `（同伴：${outcomeLabel(r.partnerOutcome)}）` : ''}` : s.team ? '同行判定：同伴尚未结束（待定）' : '独行结算';
  $('finishTime').textContent = fmtTime(s.activitySec ?? r.seconds);
  $('walkedDistance').textContent = ((s.stats?.distanceUnits || 0)*ALT_SCALE / 1000).toFixed(2)+' km';
  $('tripSeals').replaceChildren(...[['lake','大爷海'],['summit','拔仙台'],['home','报平安']].map(([key,label])=>{
    const item=document.createElement('div'),b=document.createElement('b');
    const seal = key === 'home' && r.reportedAt ? r.reportedAt : s.progress?.milestones?.[key];
    b.textContent = label;
    item.append(b, formatStamp(seal));
    item.classList.toggle('done', !!seal);
    return item;
  }));
  $('finishLoadout').textContent = `${(s.massG / 1000).toFixed(2)} kg · ${presetName(s.receipt?.presetId)}`;
  $('finishVisited').textContent = `${r.visited ?? s.progress?.visited?.length ?? 0} / ${WAYPOINTS.length}`;
  $('finishRescuedBy').textContent = `${(s.stats?.lifted || 0) + (s.stats?.rescuedByTeam || 0) + (s.stats?.ropeRescues || 0)} 次`;
  $('finishRescueOthers').textContent = `${s.stats?.rescueOthers || 0} 次`;
  $('finishDecisions').innerHTML = (r.decisions || s.decisions || []).slice(-6).map((d) => `<p>· ${esc(typeof d === 'string' ? d : d.text)}</p>`).join('') || '<p>无</p>';
  const n = r.needs || s.needs || {};
  $('finishReserves').innerHTML = `<p>食 ${s.derived?.food ?? 0} 份 · 水 ${s.derived?.waterServings ?? 0} 次 · 气 ${s.derived?.fuelUnits ?? 0} 格 · 急救 ${s.derived?.kits ?? 0} · 余款 ¥${s.receipt?.balanceYuan ?? 0}</p><p>健康 ${Math.round(n.health ?? 0)} · 体温 ${(n.temp ?? 37).toFixed(1)}° · 饱腹 ${Math.round(n.satiety ?? 0)} · 水分 ${Math.round(n.hydration ?? 0)}</p>`;
  $('finishRescueLog').innerHTML = (s.rescueLog || []).slice(-5).map(x => {
    return `<p>· ${esc(describeRescue(x))}</p>`;
  }).join('') || '<p>无救援记录</p>';
  if ($('records')) {
    const rdv = s.stats?.rendezvous ? ` · 接应会合 ${s.stats.rendezvous} 次` : '';
    const ab = s.stats?.assistedBuilds ? ` · 协作搭帐 ${s.stats.assistedBuilds} 次` : '';
    $('records').textContent = `负重 ${(s.massG / 1000).toFixed(2)} kg · 摔倒 ${s.stats?.falls || 0} · 倒地 ${s.stats?.downs || 0} · 调查线索 ${s.stats?.clues || 0}${rdv}${ab}`;
  }
  $('finishAgain').textContent = outcome === 'offRoute' ? '退出本局，返回首页' : s.team && !r.teamStatus ? '离队重开' : '再次启程';
  const hasMate = !!meta.hasMate;
  if ($('spectateBtn')) $('spectateBtn').hidden = !hasMate;
}

function renderArchive(archive, memorialized) {
  const list = $('incidentArchive');
  if (!list) return;
  const entries = INCIDENTS.filter(node => archive.has(node.id));
  const key = entries.map(node => node.id + (memorialized.includes(node.id) ? '+' : '')).join(',');
  // 手记每秒刷新，保留读者展开的篇目与键盘焦点。
  if (list.dataset.entries === key) return;
  list.dataset.entries = key;
  setText($('archiveCount'), '已收录 ' + entries.length + ' / ' + INCIDENTS.length);
  list.innerHTML = entries.map(node => {
    const area = node.prehistory ? '太白山前史 · ' + node.area : node.area;
    const status = memorialized.includes(node.id) ? ' · 本次已纪念' : '';
    return `<details id="entry-${node.id}">
      <summary><strong>${esc(node.title)}</strong><small>${esc(area)}${status}</small></summary>
      <p>${esc(node.text)}</p>
      <a href="${esc(node.url)}" target="_blank" rel="noopener noreferrer">${esc(node.source)} ↗</a>
    </details>`;
  }).join('');
}

export function renderJournal(s, { remotes = [], mode, simSec = 0, offline = false, climate = null } = {}) {
  if (!s) return;
  const n = s.needs || {};
  const clock = climate || s.front || mode;
  const day = formatStamp(stamp(v13Day(clock,simSec)));
  const activity = ACTIVITY_LABEL[s.pit ? 'trapped' : s.task?.kind || s.activity] || '停留';
  const inj = (s.injuries || []).map((i) => `${injuryLabel(i.type)}${i.treated ? '(已稳定)' : '(未处理)'}`).join('、') || '无伤势';
  const lines = [
    `${MODES[mode]?.name || mode} · ${offline ? '离线独行' : '局域网同行'} · 活动用时 ${fmtTime(s.activitySec)}`,
    `${day} · ${STAGES[s.progress?.stage]||'入山'} · ${s.progress?.milestones?.home?'已报平安':s.progress?.stage==='station'?'到值守站报平安':'下一站 '+goal(s.progress).name}`,
    `${activity} · 携行 ${(s.massG / 1000).toFixed(2)} kg（${s.derived?.tier?.label || ''}，步速×${(s.derived?.tier?.speedMul || 1).toFixed(2)}）`,
    `体力上限 ${Math.round(effectiveCap(s))} · 精力 ${Math.round(n.energy ?? 100)} · 湿冷 ${Math.round((n.wet ?? 0) * 100)}% · 鞋耐久 ${Math.round(s.shoeDurability ?? 100)}%`,
    `伤势：${inj}${s.altitude?.level ? ` · 高原反应 ${s.altitude.level} 级（累计攀升 ${Math.round(s.altitude.cumAscent || 0)}m）` : ''}`,
    `水瓶 ${s.derived?.bottles ?? 0}（余 ${s.derived?.waterServings ?? 0} 次饮水）· 干粮 ${s.derived?.food ?? 0} · 燃气 ${s.derived?.fuelUnits ?? 0} 格 · 急救 ${s.derived?.kits ?? 0} · 维修 ${s.derived?.repairs ?? 0}`,
    s.tent ? `当前帐篷：${ITEMS[s.tent.tentId]?.name} · 耐久 ${Math.round(s.tent.durability)} · 成员 ${s.tent.occupants.length}/${s.tent.capacity}` : (s.task ? `正在执行 · ${activity}（剩 ${Math.ceil(s.task.remainingSec)} 秒）` : '未在帐篷内'),
  ];
  if ($('detail')) $('detail').textContent = lines.join('\n');
  if ($('campNote')) {
    $('campNote').textContent = s.tent ? '帐内仍消耗食水。烤火提高体温，烘干降低湿冷。帐篷破损或缺水会使你醒来。' :
      '扎营前可查看地形、帐温和帐篷损耗。记得为下山留足口粮。';
  }
  const wave=$('campActions')?.querySelector('[data-jact="wait"]');
  if (wave) wave.hidden = offline;
  if ($('tentActionsInJournal')) $('tentActionsInJournal').hidden = !s.tentId;
  $('nav') && ($('nav').checked = !!s.navOn);

  if ($('inventoryList')) {
    const items = s.inventory || [];
    $('inventoryList').innerHTML = items.length ? items.map((it) => {
      const def = ITEMS[it.id]; if (!def) return '';
      const extra = it.id === 'water' ? ` · 余 ${it.servings} 次饮水` : it.id === 'fuel' ? ` · 余气 ${it.fuel}/4` : it.durability != null ? ` · 耐久 ${Math.round(it.durability)}` : ` ×${it.qty || 1}`;
      return `<div class="inv-row"><span>${esc(def.name)}${extra}${it.deployed ? '（已部署）' : ''}</span><span class="inv-btns"><button type="button" data-inv-transfer="${esc(it.uid)}" data-inv-id="${esc(it.id)}">转交</button><button type="button" data-inv-drop="${esc(it.uid)}" ${it.deployed ? 'disabled' : ''}>放下</button></span></div>`;
    }).join('') : '<p class="journal-empty">背包为空</p>';
  }
  if ($('equipmentList')) {
    const d = s.derived || {};
    const mine = (s.allDrops||[]).filter(x=>x.ownerId===s.selfId && x.runId===s.runId)
      .map(x=>({...x,dist:Math.hypot(x.x-s.x,x.z-s.z)})).sort((a,b)=>a.dist-b.dist);
    $('equipmentList').innerHTML = `<p>帐篷：${d.tentId ? ITEMS[d.tentId].name : '无'} · 睡袋：${d.bagId ? ITEMS[d.bagId].name : '无'} · 炉具：${d.stove ? '有' : '无'}（余气 ${d.fuelUnits}）</p><p>头灯：${d.lamp ? '有' : '无'} · 登山杖：${d.poles ? '有' : '无'} · 防滑套：${d.grip ? '有' : '无'} · 协作绳：${d.rope ? '有' : '无'} · 通信器：${d.sat ? '可用' : '无/已用'}</p>` +
      (mine.length ? '<p>本人放下的物品 · 64 游戏米内可拾回</p>'+mine.slice(0,6).map(x =>
        `<button type="button" data-pickup="${esc(x.id)}" ${x.dist>=8?'disabled':''}>拾回${esc(ITEMS[x.itemId]?.name)} · ${Math.round(x.dist*ALT_SCALE)} m</button>`).join(' ') : '');
  }
  if ($('narrativeList')) {
    const clues = s.journal?.clues || [];
    renderArchive(s.archive || new Set(clues), s.journal?.memorialized || []);
    const byStory = {};
    for (const id of clues) {
      const node = STORY_NODE_BY_ID[id] || ENV_TRACES.find((t) => t.id === id);
      if (!node || node.source) continue;
      const key = node.story || 'traces';
      (byStory[key] ||= []).push({ node, id });
    }
    const parts = [];
    for (const [storyId, list] of Object.entries(byStory)) {
      const st = STORIES[storyId];
      const title = st ? '虚构故事 · ' + st.title : '山中环境痕迹';
      const complete = st && st.nodes.every(id => clues.includes(id));
      const entries = list.sort((a,b) => (a.node.order || 0) - (b.node.order || 0))
        .map(({node}) => `<p>${esc(node.title || node.label)}</p><p class="clue-text">${esc(node.text || '')}</p>`);
      parts.push(`<div class="clue-card"><strong>${esc(title)}${complete ? ' ✓ 已串起' : ''}</strong>${entries.join('')}</div>`);
    }
    const html = parts.join('') || '<p class="journal-empty">沿途有四条虚构故事和八处环境痕迹。留意路边的旧帐篷、灯壳与布条。</p>';
    const list = $('narrativeList');
    if (list.innerHTML !== html) list.innerHTML = html;
  }
  if ($('rescueLog')) {
    $('rescueLog').innerHTML = (s.rescueLog || []).length ? s.rescueLog.map((x) => `<p>· ${formatStamp(stamp(v13Day(clock,x.atSim || 0)))} · ${esc(describeRescue(x))}</p>`).join('') : '<p class="journal-empty">尚无救援记录</p>';
  }
  if ($('invite')) {
    const inv = s.invite && Number.isFinite(s.invite.untilSim) && s.invite.untilSim > simSec ? s.invite : null;
    $('invite').hidden = !inv;
    if (inv) $('invitation').textContent = `${inv.fromName || '同伴'} 邀你${({ team: '组队', link: '搀扶同行', rope: '系协作绳', tent: '进入同帐', transfer: `接收 ${inv.itemName}` })[inv.type] || inv.type}（约剩 ${Math.max(0, Math.ceil((inv.untilSim || 0) - simSec))} 秒）`;
  }
  // 真人名单（排除 bot/NPC/已结算）
  const real = [...remotes.values()].map((r) => r.t).filter((t) => t && !t.bot && !t.npc && typeof t.id === 'number' && !String(t.id).startsWith('bot') && t.stage !== 'shopping' && !t.outcome);
  const sel = $('person');
  if (sel) {
    const key = real.map((p) => [p.id, p.runId, p.team, p.connected].join(':')).join(',');
    if (sel.dataset.ids !== key) {
      sel.dataset.ids = key;
      const previous = sel.value;
      sel.replaceChildren(...(real.length ? real.map((p) => new Option(`${p.name} #${p.id}（${p.team ? '已组队' : '未组队'}）`, p.id)) : [new Option('附近暂无同房真人', '')]));
      if (real.some(p => String(p.id) === previous)) sel.value = previous;
    }
  }
  $('satelliteBtn').hidden = offline || !s.derived?.sat;
  if ($('teamNote')) {
    const target = remotes.get(Number(sel?.value));
    const t = target?.t;
    $('teamNote').textContent = `${s.team ? '已组队，标点与轨迹对本队可见。' : '尚未组队。可邀请同房真人组队。'} ${t ? `所选：${t.name} · 距离 ${Math.round(Math.hypot(t.x - s.x, t.z - s.z) * ALT_SCALE)} 游戏米` : '可在上方选择同房真人'}${s.linked ? ' · 搀扶中（减速保温）' : ''}${s.ropePartner ? ' · 协作绳已连接' : ''}${s.carryingId ? ' · 正在背负伤员' : ''}`;
  }
  if ($('stoveAccessList')) {
    $('stoveAccessList').innerHTML = (s.stoveAccess || []).length
      ? s.stoveAccess.map((id) => `<div>已授权 #${id} <button type="button" data-revoke-stove="${id}">收回授权</button></div>`).join('')
      : '<p class="journal-empty">尚未授权共用炉具。</p>';
  }
}

export function storyTitle(id) { return STORIES[id]?.title || id; }
