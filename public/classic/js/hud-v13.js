// v1.3 HUD、名册、指南、弹窗辅助：无内部房间状态，只按传入快照渲染。
import { WAYPOINTS, ROUTE_SAMPLES, ROUTE_KM, ALT_SCALE, SX } from '/shared/mountain.js';
import { heightAt } from '/shared/height.js';
import { MODES, ITEMS } from '/shared/catalog.js';
import { injuryLabel, restrictions, effectiveCap, STAGE_LABEL } from '/shared/needs.js';
import { STORIES, STORY_NODE_BY_ID, ENV_TRACES } from '/shared/sites.js';
import { outcomeLabel } from '/shared/room.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function fmtTime(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
export function toast(text, ms = 3600) {
  const box = $('toasts');
  if (!box || !text) return;
  const div = document.createElement('div');
  div.className = 'toast'; div.textContent = String(text);
  box.appendChild(div);
  setTimeout(() => div.remove(), ms);
  while (box.children.length > 4) box.firstChild.remove();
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
  if ($('netText')) $('netText').textContent = text;
  if ($('dot')) $('dot').className = cls;
}
export function setOnline(n) { if ($('onlineText')) $('onlineText').textContent = `同行 ${n}`; }
export function setPing(ms) { if ($('pingText')) $('pingText').textContent = ms == null ? '' : `${Math.round(ms)}ms`; }
export function setLamp(on) { if ($('lampBtn')) $('lampBtn').setAttribute('aria-pressed', String(!!on)); }
export function setMute(m) { if ($('muteBtn')) $('muteBtn').setAttribute('aria-pressed', String(!!m)); }
export function setCamp(on) { $('campBadge')?.toggleAttribute('hidden', !on); $('campBtn')?.setAttribute('aria-pressed', String(!!on)); }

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
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = '虚位以待 —— 平安抵达大爷海';
    box.appendChild(li); return;
  }
  list.forEach((e, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="lb-left"><b>${i + 1}</b>${esc(e.name)}${e.safe ? '<span class="lb-tag">全员平安</span>' : ''}${e.rescueOthers ? `<span class="lb-tag rescue">施救×${e.rescueOthers}</span>` : ''}${!e.downs && !e.falls ? '<span class="lb-tag">无伤</span>' : ''}</span><span class="lb-meta">${e.visited || 0}/14 · ${fmtTime(e.seconds)}</span>`;
    box.appendChild(li);
  });
}

// 小地图与全屏地图共用地形底图（只构建一次）。
let reliefCache = null;
export function reliefCanvas() {
  if (reliefCache) return reliefCache;
  const c = document.createElement('canvas'); c.width = 416; c.height = 200;
  const ctx = c.getContext('2d');
  const data = ctx.createImageData(416, 200);
  const mapX = (x) => (x / SX + 800) * (208 - 36) / 1370 + 18;
  const mapY = (z) => (z / (SX / (3.3646835314468264 / 2.7635)) - 150) * 0.16 + 48;
  // 直接用路线包围盒缩放，保证支路与湖岸完整可见。
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, , z] of ROUTE_SAMPLES) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const scale = Math.min(360 / (maxX - minX + 160), 160 / (maxZ - minZ + 180));
  const ox = 28 - (minX - 80) * scale, oy = 20 - (minZ - 80) * scale;
  const wx = (x) => ox + x * scale, wz = (z) => oy + z * scale;
  for (let y = 0; y < 200; y++) for (let x = 0; x < 416; x++) {
    const wx0 = (x - ox) / scale, wz0 = (y - oy) / scale;
    const h = heightAt(wx0, wz0), slope = h - heightAt(wx0 - 4, wz0 - 3);
    const shade = Math.max(0, Math.min(64, 6 + h * 0.15 + slope * 1.8));
    const i = (y * 416 + x) * 4;
    data.data[i] = 10 + shade * 0.72; data.data[i + 1] = 24 + shade; data.data[i + 2] = 36 + shade * 1.06; data.data[i + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  ctx.strokeStyle = '#f4d4a8bb'; ctx.lineWidth = 1.4; ctx.beginPath();
  for (const [x, , z] of ROUTE_SAMPLES) ctx.lineTo(wx(x), wz(z));
  ctx.stroke();
  ctx.font = '11px "PingFang SC", sans-serif'; ctx.textAlign = 'center'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
  ctx.fillStyle = '#ffefd8';
  for (const i of [0, 1, 3, 4, 5, 7, 8, 12, 13]) {
    const w = WAYPOINTS[i]; ctx.fillText(w.name, wx(w.x), wz(w.z) - 6);
  }
  reliefCache = { canvas: c, wx, wz };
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
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.moveTo(8, 31); ctx.lineTo(312, 31); ctx.stroke();
  ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const c of [{ t: '北', b: Math.PI, col: '#ffada0' }, { t: '东', b: Math.PI / 2, col: '#d5e4f0' }, { t: '南', b: 0, col: '#d5e4f0' }, { t: '西', b: -Math.PI / 2, col: '#d5e4f0' }]) {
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
  marker(nearestCamp, '⛺', '#ffb56b', '⛺');
  marker(nextWp, '◆', '#ffd07a', '◆');
  if (nextWp && Number.isFinite(nextWp.x)) {
    const meters = Math.round(Math.hypot(nextWp.x - pos.x, nextWp.z - pos.z) * ALT_SCALE);
    ctx.fillStyle = '#fff4dd'; ctx.font = '10px sans-serif';
    ctx.fillText(`${nextWp.name} ${meters}m`, CX, 29);
  }
  for (const t of downed) marker(t, '🆘', '#ff5a5a', '🆘');
  if (tracked) marker(tracked, '追', '#7fdcff', '◎');
}

const NEED_DEFS = [
  ['health', 0, 100, '健康'], ['stamina', 0, 100, '体力'], ['satiety', 0, 100, '饱腹'],
  ['hydration', 0, 100, '水分'], ['energy', 0, 100, '精力'], ['temp', 29.5, 37.5, '体温'],
];
let expandedNeeds = false;
$('needsExpandBtn')?.addEventListener('click', () => {
  expandedNeeds = !expandedNeeds;
  const p = $('needsPanel'); p?.classList.toggle('expanded', expandedNeeds);
  $('needsExpandBtn')?.setAttribute('aria-expanded', String(expandedNeeds));
  if ($('needsExpandBtn')) $('needsExpandBtn').textContent = expandedNeeds ? '收起' : '展开';
});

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
    if (val) val.textContent = key === 'temp' ? `${v.toFixed(1)}°` : `${Math.round(v)}${arrow}`;
    const danger = (key === 'temp' ? v < 33.5 : v < 22) || (key === 'temp' && v < 35);
    const warn = !danger && (key === 'temp' ? v < 35.5 : v < 40);
    row.classList.toggle('danger', danger); row.classList.toggle('critical', danger);
    row.classList.toggle('warn', warn); row.classList.toggle('low', warn);
    row.setAttribute('aria-valuenow', String(Math.round(v)));
  }
  if ($('wetText')) $('wetText').textContent = (n.wet || 0) > 0.15 ? `湿冷 ${Math.round(n.wet * 100)}%` : '干燥';
  if ($('weightText')) {
    const kg = (s.massG / 1000).toFixed(2);
    const t = s.derived?.tier || { label: '标准' };
    $('weightText').textContent = `${kg} kg · ${t.label}${s.task ? ' · 行动中' : ''}`;
  }
  if ($('injuryList')) {
    const inj = s.injuries || [];
    $('injuryList').innerHTML = inj.length
      ? inj.map((i) => `<span class="tag ${i.treated ? 'ok' : 'bad'}" title="${esc(i.cause)}">${i.treated ? '已稳定' : '未处理'} · ${esc(injuryLabel(i.type))}</span>`).join(' ')
      : '<span class="empty-inline">无伤势</span>';
  }
  if ($('warnList')) {
    const w = s.warnings || [];
    $('warnList').innerHTML = w.length ? w.map((x) => `<span class="tag warn">! ${esc(x.label)}</span>`).join(' ') : '<span class="empty-inline">状态平稳</span>';
  }
  if ($('equipmentMini')) {
    const d = s.derived || {};
    $('equipmentMini').innerHTML = `<span>帐 ${d.tentId ? esc(ITEMS[d.tentId].name) : '无'}</span> <span>食 ${d.food ?? 0}</span> <span>饮 ${d.waterServings ?? 0}</span> <span>气 ${d.fuelUnits ?? 0}</span> <span>急 ${d.kits ?? 0}</span>`;
  }
  if ($('tempText')) $('tempText').textContent = `体温 ${(n.temp ?? 37).toFixed(1)}°C · ${STAGE_LABEL[n.tempStage || 0]}`;
  if ($('resText')) $('resText').textContent = `食 ${s.derived?.food ?? 0} · 水 ${s.derived?.waterServings ?? 0} · 重 ${(s.massG / 1000).toFixed(2)}kg`;
  if ($('stamFill')) $('stamFill').style.width = `${n.stamina ?? 100}%`;
  if ($('tempFill')) $('tempFill').style.width = `${Math.max(0, Math.min(100, ((n.temp ?? 37) - 29.5) / 8 * 100))}%`;
}

function countdownSeconds(value) {
  return Number.isFinite(value) ? Math.max(0, Math.ceil(value)) : '—';
}

export function updateProgressHUD(s, pos, simSec, weather = s?.weather) {
  if (!s) return;
  let best = null, bd = 90;
  for (const w of WAYPOINTS) {
    if (w.kind === 'lake' && s.progress?.stage !== 'lake') continue;
    const d = Math.hypot(w.x - pos.x, w.z - pos.z);
    if (d < bd) { bd = d; best = w; }
  }
  if ($('wpName')) $('wpName').textContent = best ? best.name : '山野中';
  if ($('wpAlt')) $('wpAlt').textContent = `${Math.round(s._alt || 2500)} m`;
  if ($('progText')) $('progText').textContent = `${((s._mileage || 0) * ROUTE_KM).toFixed(1)} / ${ROUTE_KM.toFixed(1)} km`;
  if ($('progFill')) $('progFill').style.width = `${Math.min(100, (s._mileage || 0) * 100).toFixed(1)}%`;
  if ($('mountainTime')) {
    const tod = s.day?.timeOfDay ?? 0.26;
    const mins = Math.floor(tod * 1440) % 1440;
    const hh = String(Math.floor(mins / 60)).padStart(2, '0'), mm = String(mins % 60).padStart(2, '0');
    const dayNum = s.day?.dayNumber ?? (Math.floor((simSec ?? 0) / (s.room?.dayLenSec || 1080)) + 1);
    $('mountainTime').textContent = `第${dayNum}天 ${hh}:${mm}`;
  }
  if ($('campBadge')) $('campBadge').hidden = !(s.tent && s.tent.occupants?.length && s.tentId && (s.tent.myTent || s.activity === 'inside' || s.activity === 'sleeping'));
  $('campBtn')?.setAttribute('aria-pressed', String(!!s.tentId));
  if ($('campBtn')) {
    const span = $('campBtn').querySelector('.ctrl-label') || $('campBtn').querySelector('span');
    if (span) span.textContent = s.tentId ? '帐内' : s.task?.kind === 'build' ? '搭建中' : '扎营';
  }
  const wPhase = weather?.phase || 'sunny';
  $('stormBadge')?.toggleAttribute('hidden', wPhase !== 'storm');
  if ($('weatherBanner')) {
    const b = $('weatherBanner');
    if (wPhase === 'sunny') b.hidden = true;
    else {
      b.hidden = false; b.className = wPhase;
      const seconds = countdownSeconds(weather?.remainSec);
      const advice = s.tentId ? '留意帐篷耐久' : '找背风处扎营';
      const text = wPhase === 'storm'
        ? `❄ 白毛风肆虐 · 预计剩 ${seconds} 秒 · ${advice}`
        : `⚠ 变天预警 · 约 ${seconds} 秒后进风雪`;
      if (b.textContent !== text) b.textContent = text;
    }
  }
  if ($('hazardBanner')) {
    const hazards = s.hazards || [];
    const hz = hazards.find(h => h.phase === 'active' && h.inside)
      || hazards.find(h => h.phase === 'warning' && h.inside)
      || hazards.find(h => h.phase === 'warning' && Math.hypot(h.x - pos.x, h.z - pos.z) <= h.radius * 1.25);
    const b = $('hazardBanner');
    if (!hz) b.hidden = true;
    else {
      b.hidden = false; b.className = hz.phase === 'active' ? 'danger' : 'warning';
      b.textContent = `${hz.phase === 'active' ? '‼ 危险生效' : '⚠ 前兆预警'} · ${hz.name}（${countdownSeconds(hz.remainSec)} 秒）：${hz.guide || ''}`;
    }
  }
}

export function showAdvice(text, risk = null) {
  const el = $('advice'); if (!el) return;
  el.textContent = text || '';
  if (risk) el.dataset.risk = risk; else delete el.dataset.risk;
}

export function showDownOverlay(s, mode, roomSimSec) {
  const el = $('collapseOverlay'); if (!el) return;
  const down = s.down || (s.stage === 'down' ? { cause: 'cold', remainingSec: 0, durationSec: mode === 'roam' ? 8 : 90, id: 'x', wp: '' } : null);
  if (!down) { el.hidden = true; return; }
  el.hidden = false;
  const label = { hypothermia: '严重失温', cold: '严重失温', health: '健康耗尽', fall: '重摔重伤', lost: '迷失失能' }[down.cause] || '濒危倒地';
  $('collapseTitle').textContent = `🆘 ${label}`;
  $('collapseWp').textContent = `你在「${down.wp || '山野'}」附近${label}，无法行动`;
  $('collapseCount').textContent = `⏳ 救援窗口剩余 ${Math.ceil(down.remainingSec ?? 0)} 秒 · ${mode === 'roam' ? '倒计时结束救援队送回' : '等待队友携急救包靠近按 F，或使用通信器撤离'}`;
  const roam = mode === 'roam';
  if ($('sendBack')) { $('sendBack').textContent = roam ? '立即呼叫救援队送回' : '使用通信器撤离'; $('sendBack').hidden = !roam; }
  if ($('evacSelfBtn')) $('evacSelfBtn').hidden = roam;
  if ($('giveUpBtn')) $('giveUpBtn').hidden = roam;
}

export function showFinish(s, meta = {}) {
  const ov = $('finishOverlay'); if (!ov) return;
  const r = s.result || {}, outcome = s.outcome || r.outcome || 'withdraw';
  ov.hidden = false;
  const titles = { lake: '平安抵达大爷海', withdraw: '主动下撤 · 平安出山', evacuated: '救援撤离', lost: '失联于风雪', died: '遇难 · 永远留在山中' };
  $('finishTitle').textContent = titles[outcome] || outcomeLabel(outcome);
  $('finishRating').textContent = outcome === 'lake' ? '🏔️' : outcome === 'withdraw' || outcome === 'evacuated' ? '🌲' : '🕯️';
  $('finishRatingLabel').textContent = r.teamStatus || (outcome === 'lake' ? '秦岭行者 · 敬畏群山' : outcome === 'withdraw' || outcome === 'evacuated' ? '知返 · 平安' : outcomeLabel(outcome));
  $('finishRatingLabel').className = outcome === 'lake' ? 'rating-s' : outcome === 'died' || outcome === 'lost' ? 'rating-d' : 'rating-b';
  $('finishOutcomeReason').textContent = r.reason || outcomeLabel(outcome);
  $('finishTeamStatus').textContent = r.teamStatus ? `同行判定：${r.teamStatus}${r.partnerOutcome ? `（同伴：${outcomeLabel(r.partnerOutcome)}）` : ''}` : s.team ? '同行判定：同伴尚未结束（待定）' : '独行结算';
  $('finishTime').textContent = fmtTime(s.activitySec ?? r.seconds);
  $('finishLoadout').textContent = `${(s.massG / 1000).toFixed(2)} kg · ${s.receipt?.presetId || '自选'}`;
  $('finishVisited').textContent = `${s.progress?.visited?.length || 0} / 14`;
  $('finishRescuedBy').textContent = `${s.stats?.lifted || 0} 次`;
  $('finishRescueOthers').textContent = `${s.stats?.rescueOthers || 0} 次`;
  $('finishDecisions').innerHTML = (r.decisions || s.decisions || []).slice(-6).map((d) => `<p>· ${esc(typeof d === 'string' ? d : d.text)}</p>`).join('') || '<p>无</p>';
  const n = r.needs || s.needs || {};
  $('finishReserves').innerHTML = `<p>食 ${s.derived?.food ?? 0} 份 · 水 ${s.derived?.waterServings ?? 0} 次 · 气 ${s.derived?.fuelUnits ?? 0} 格 · 急救 ${s.derived?.kits ?? 0} · 余款 ¥${s.receipt?.balanceYuan ?? 0}</p><p>健康 ${Math.round(n.health ?? 0)} · 体温 ${(n.temp ?? 37).toFixed(1)}° · 饱腹 ${Math.round(n.satiety ?? 0)} · 水分 ${Math.round(n.hydration ?? 0)}</p>`;
  $('finishRescueLog').innerHTML = (s.rescueLog || []).slice(-5).map((x) => `<p>· ${esc(x.byName ? `${x.byName} 救起` : x.targetName ? `救起 ${x.targetName}` : x.kind)}</p>`).join('') || '<p>无救援记录</p>';
  if ($('records')) $('records').textContent = `负重 ${(s.massG / 1000).toFixed(2)} kg · 摔倒 ${s.stats?.falls || 0} · 倒地 ${s.stats?.downs || 0} · 调查线索 ${s.stats?.clues || 0}`;
  const hasMate = !!meta.hasMate;
  if ($('spectateBtn')) $('spectateBtn').hidden = !hasMate;
}

export function renderJournal(s, { remotes = [], mode, simSec = 0, offline = false, climate = null } = {}) {
  if (!s) return;
  const n = s.needs || {}, r = s.restrictions || {};
  const inj = (s.injuries || []).map((i) => `${injuryLabel(i.type)}${i.treated ? '(已稳定)' : '(未处理)'}`).join('、') || '无伤势';
  const lines = [
    `${MODES[mode]?.name || mode} · ${offline ? '离线独行' : '局域网同行'} · 活动用时 ${fmtTime(s.activitySec)}`,
    `阶段 ${s.stage} · ${s.activity || ''} · 携行 ${(s.massG / 1000).toFixed(2)} kg（${s.derived?.tier?.label || ''}，步速×${(s.derived?.tier?.speedMul || 1).toFixed(2)}）`,
    `体力上限 ${Math.round(effectiveCap(s))} · 精力 ${Math.round(n.energy ?? 100)} · 湿冷 ${Math.round((n.wet ?? 0) * 100)}% · 鞋耐久 ${Math.round(s.shoeDurability ?? 100)}%`,
    `伤势：${inj}${s.altitude?.level ? ` · 高原反应 ${s.altitude.level} 级（累计攀升 ${Math.round(s.altitude.cumAscent || 0)}m）` : ''}`,
    `水瓶 ${s.derived?.bottles ?? 0}（余 ${s.derived?.waterServings ?? 0} 次饮水）· 干粮 ${s.derived?.food ?? 0} · 燃气 ${s.derived?.fuelUnits ?? 0} 格 · 急救 ${s.derived?.kits ?? 0} · 维修 ${s.derived?.repairs ?? 0}`,
    s.tent ? `当前帐篷：${ITEMS[s.tent.tentId]?.name} · 耐久 ${Math.round(s.tent.durability)} · 成员 ${s.tent.occupants.length}/${s.tent.capacity}` : (s.task ? `正在执行：${s.task.kind}（剩 ${Math.ceil(s.task.remainingSec)} 秒）` : '未在帐篷内'),
  ];
  if ($('detail')) $('detail').textContent = lines.join('\n');
  if ($('campNote')) {
    const nearCamp = s.campSupplies?.find((c) => c.remaining > 0 && c._near);
    $('campNote').textContent = s.tent ? '帐内可睡眠、煮食、融雪、烘干、治疗与维修。睡眠按模拟时间推进，遭遇强风破坏或缺水会主动唤醒。' : '靠近正规营地可打开「补给」查看并领取应急干粮；按 C 预览搭帐选址。';
  }
  if ($('campActions')) {
    const hasWaterNear = (s.waterSources || []).some((w) => Math.hypot(w.x - s.x, w.z - s.z) < 38);
    $('campActions').innerHTML = `
      <button type="button" data-jact="claim">查看/领取营地应急干粮</button>
      <button type="button" data-jact="water" ${hasWaterNear ? '' : ''}>附近水源与补水</button>
      <button type="button" data-jact="forecast">天气预报</button>
      <button type="button" data-jact="wait">招呼等我</button>`;
  }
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
    $('equipmentList').innerHTML = `<p>帐篷：${d.tentId ? ITEMS[d.tentId].name : '无'} · 睡袋：${d.bagId ? ITEMS[d.bagId].name : '无'} · 炉具：${d.stove ? '有' : '无'}（余气 ${d.fuelUnits}）</p><p>头灯：${d.lamp ? '有' : '无'} · 登山杖：${d.poles ? '有' : '无'} · 防滑套：${d.grip ? '有' : '无'} · 协作绳：${d.rope ? '有' : '无'} · 通信器：${d.sat ? '可用' : '无/已用'}</p>` +
      (s.allDrops?.filter((x) => x.ownerId === (s.selfId ?? x.ownerId)).length ? `<p>附近本人遗留物可在 8 米内拾回：${s.allDrops.slice(0, 6).map((x) => `<button type="button" data-pickup="${esc(x.id)}">拾回${esc(ITEMS[x.itemId]?.name || '')}</button>`).join(' ')}</p>` : '');
  }
  if ($('narrativeList')) {
    const clues = s.journal?.clues || [];
    const byStory = {};
    for (const id of clues) {
      const node = STORY_NODE_BY_ID[id] || ENV_TRACES.find((t) => t.id === id);
      if (!node) continue;
      const key = node.story || 'traces';
      (byStory[key] ||= []).push({ node, id });
    }
    const parts = [];
    for (const [storyId, list] of Object.entries(byStory)) {
      const st = STORIES[storyId];
      const title = st ? st.title : '山中环境痕迹';
      const names = list.map((x) => x.node.title || x.node.label).join(' → ');
      const sample = list[list.length - 1].node.text || '';
      const complete = st ? st.nodes.every((id) => clues.includes(id)) : true;
      parts.push(`<div class="clue-card"><strong>${esc(title)}${complete && st ? ' ✓ 已串起' : ''}</strong><p>${esc(names)}</p><p class="clue-text">${esc(sample)}</p><div>${st ? `<button type="button" data-clue-story="${esc(storyId)}">回看这整个故事</button>` : ''}</div></div>`);
    }
    $('narrativeList').innerHTML = parts.join('') || '<p class="journal-empty">还没有发现故事或环境痕迹。三条虚构故事共 7 个节点、8 处环境痕迹散落在沿线。</p>';
  }
  if ($('rescueLog')) {
    $('rescueLog').innerHTML = (s.rescueLog || []).length ? s.rescueLog.map((x) => `<p>· ${esc(x.kind)} ${x.byName || x.targetName || ''}（第 ${Math.floor((x.atSim || 0) / 60)} 分钟）</p>`).join('') : '<p class="journal-empty">尚无救援记录</p>';
  }
  if ($('invite')) {
    const inv = s.invite;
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
