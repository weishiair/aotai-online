// HUD：极简沉浸式状态 / 罗盘 / 纪实字幕 / 浮字聊天 / 小地图 / 平安登顶名录 / 指南
import { WAYPOINTS, ROUTE_SAMPLES, ROUTE_KM, ALT_SCALE, SX, SZ } from '/shared/mountain.js';
import { heightAt } from '/shared/height.js';

const $ = id => document.getElementById(id);
const els = {};
['joinOverlay', 'joinName', 'joinBtn', 'offlineBtn', 'joinStatus', 'hud', 'dot', 'netText',
  'onlineText', 'envBadge', 'pingText', 'wpName', 'wpAlt', 'progFill', 'progText', 'stamFill',
  'minimap', 'toasts', 'chatLog', 'chatInput', 'chatHint', 'weatherBtn', 'labelBtn', 'errBanner',
  'stormFx', 'warmFx', 'stormBadge', 'weatherBanner', 'tempFill', 'tempText', 'campBadge',
  'collapseOverlay', 'collapseWp', 'collapseCount', 'campBtn', 'resText', 'lbList', 'runTime',
  'supplyBtn', 'muteBtn', 'lampBtn', 'cairnBtn', 'restartBtn', 'mountainTime', 'vitals',
  'compass', 'loadoutCards', 'buddyBadge', 'rescueBar', 'storyCaption',
  'chat', 'btnChatToggle', 'btnLbToggle', 'btnGuideMobile',
  'registryBtn', 'guideBtn', 'registryModal', 'registryClose', 'guideModal', 'guideClose',
  'finishOverlay', 'finishRating', 'finishRatingLabel', 'finishTime', 'finishLoadout',
  'finishVisited', 'finishRescuedBy', 'finishRescueOthers', 'finishQuote', 'finishAgain', 'finishClose']
  .forEach(id => els[id] = $(id));

export const chatInput = els.chatInput;

// ---------------- 出征负重流派 ----------------
const LOADOUT_IDS = ['light', 'balanced', 'heavy'];
let selectedLoadoutId = 'balanced';
let loadoutCards = [];

export function getSelectedLoadoutId() { return selectedLoadoutId; }

function applyLoadoutSelection() {
  for (const card of loadoutCards) {
    const on = card.dataset.loadout === selectedLoadoutId;
    card.classList.toggle('selected', on);
    card.setAttribute('aria-checked', on ? 'true' : 'false');
    if (on) $('packInfo').textContent = card.dataset.detail;
    card.tabIndex = on ? 0 : -1;
  }
}
export function selectLoadout(id) {
  if (!LOADOUT_IDS.includes(id)) return;
  selectedLoadoutId = id;
  applyLoadoutSelection();
}

// ---------------- 弹窗：平安登顶名录 & 穿越指南 ----------------
export function setRegistryOpen(open) {
  if (!els.registryModal) return;
  const on = !!open;
  if (on && els.guideModal) els.guideModal.hidden = true;
  els.registryModal.hidden = !on;
  if (els.btnLbToggle) {
    els.btnLbToggle.classList.toggle('active', on);
    els.btnLbToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
export function toggleRegistryModal() {
  setRegistryOpen(els.registryModal ? els.registryModal.hidden : false);
}
export function setGuideOpen(open) {
  if (!els.guideModal) return;
  const on = !!open;
  if (on && els.registryModal) setRegistryOpen(false);
  els.guideModal.hidden = !on;
}
export function toggleGuideModal() {
  setGuideOpen(els.guideModal ? els.guideModal.hidden : false);
}
export function closeModals() {
  setRegistryOpen(false);
  setGuideOpen(false);
  closeChatInput();
}

// ---------------- 极简聊天折叠/展开 ----------------
export function openChatInput() {
  if (!els.chat || !els.chatInput) return;
  els.chat.classList.add('chat-active');
  els.chatInput.focus();
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}
export function closeChatInput() {
  if (!els.chat) return;
  els.chat.classList.remove('chat-active');
  if (document.activeElement === els.chatInput) els.chatInput.blur();
}

// ---------------- 初始化回调 ----------------
export function initUI({ onJoin, onOffline, onChat, onWeather, onLabels, onCamp, onSupply, onRestart, onMute, onLamp, onCairn }) {
  els.joinName.value = '驴友' + Math.floor(1000 + Math.random() * 9000);
  if (els.loadoutCards) {
    loadoutCards = [...els.loadoutCards.querySelectorAll('.loadout-card')];
    loadoutCards.forEach(card => {
      if (card.dataset.loadout) card.addEventListener('click', () => selectLoadout(card.dataset.loadout));
    });
    els.loadoutCards.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = LOADOUT_IDS.indexOf(selectedLoadoutId);
      const step = e.key === 'ArrowRight' ? 1 : -1;
      selectLoadout(LOADOUT_IDS[(i + step + LOADOUT_IDS.length) % LOADOUT_IDS.length]);
      const card = loadoutCards.find(c => c.dataset.loadout === selectedLoadoutId);
      if (card) card.focus();
    });
    applyLoadoutSelection();
  }

  const bindClick = (el, fn) => {
    if (!el || typeof fn !== 'function') return;
    el.onclick = () => { try { fn(); } finally { el.blur(); } };
  };
  els.joinBtn.disabled = false;
  setJoinStatus('');
  bindClick($('fieldGuide'), () => setGuideOpen(true));
  bindClick(els.joinBtn, () => onJoin(els.joinName.value.trim() || '无名驴友', getSelectedLoadoutId()));
  els.joinName.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') onJoin(els.joinName.value.trim() || '无名驴友', getSelectedLoadoutId());
  });
  bindClick(els.offlineBtn, () => onOffline(getSelectedLoadoutId()));

  if (els.chatHint) els.chatHint.onclick = () => openChatInput();
  els.chatInput.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      const text = els.chatInput.value.trim();
      if (text) onChat(text);
      els.chatInput.value = '';
      closeChatInput();
    } else if (e.key === 'Escape') {
      closeChatInput();
    }
    e.stopPropagation();
  });
  els.chatInput.addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement !== els.chatInput && !els.chat.classList.contains('mobile-open')) {
        els.chat.classList.remove('chat-active');
      }
    }, 120);
  });

  bindClick(els.weatherBtn, onWeather);
  bindClick(els.lampBtn, onLamp);
  bindClick(els.cairnBtn, onCairn);
  bindClick(els.labelBtn, onLabels);
  bindClick(els.campBtn, onCamp);
  bindClick(els.supplyBtn, onSupply);
  bindClick(els.restartBtn, onRestart);
  bindClick(els.muteBtn, onMute);

  // 名录与指南弹窗
  bindClick(els.registryBtn, () => toggleRegistryModal());
  bindClick(els.registryClose, () => setRegistryOpen(false));
  bindClick(els.guideBtn, () => toggleGuideModal());
  bindClick(els.guideClose, () => setGuideOpen(false));
  bindClick(els.btnGuideMobile, () => toggleGuideModal());
  if (els.registryModal) {
    els.registryModal.addEventListener('click', e => { if (e.target === els.registryModal) setRegistryOpen(false); });
  }
  if (els.guideModal) {
    els.guideModal.addEventListener('click', e => { if (e.target === els.guideModal) setGuideOpen(false); });
  }
}

export function hideJoin() {
  closeModals();
  els.joinOverlay.hidden = true;
  els.hud.hidden = false;
}
export function showJoinError(msg, { allowOffline = true } = {}) {
  els.joinStatus.textContent = msg;
  if (allowOffline) els.offlineBtn.hidden = false;
}
export function setJoinStatus(text) { els.joinStatus.textContent = text; }
export function setWeatherBtn(on) {
  if (!els.weatherBtn) return;
  els.weatherBtn.setAttribute('aria-pressed', String(on));
  els.weatherBtn.title = on ? '切换晴天' : '切换暴风雪';
}
export function setWeatherVisible(show) { if (els.weatherBtn) els.weatherBtn.hidden = !show; }
export function setStorm(on) { if (els.stormBadge) els.stormBadge.hidden = !on; }

// ---------------- 三段式天气预警横幅 ----------------
export function setWeatherBanner({ phase, remainSec } = {}) {
  const el = els.weatherBanner;
  if (!el) return;
  if (phase !== 'warning' && phase !== 'storm') {
    el.hidden = true;
    if (el.className) el.className = '';
    if (el.textContent) el.textContent = '';
    return;
  }
  const sec = Math.max(0, Math.ceil(Number(remainSec) || 0));
  const text = phase === 'warning'
    ? `⚠️ 当地约 ${sec} 秒后起风雪 · 已开始降温`
    : `❄️ 白毛风肆虐中 · 预计还剩 ${sec} 秒`;
  if (el.textContent !== text) el.textContent = text;
  if (el.className !== phase) el.className = phase;
  el.hidden = false;
}

// ---------------- 环境分区徽标 ----------------
const ENV_ZONE_LABEL = {
  camp: { cls: 'pill-badge env-camp', text: '营地庇护' },
  ridge: { cls: 'pill-badge env-ridge', text: '高寒风口' },
  normal: { cls: 'pill-badge env-normal', text: '山谷林带' },
};
export function setEnvZone(zone) {
  const el = els.envBadge;
  if (!el) return;
  if (!zone) { el.hidden = true; return; }
  const info = ENV_ZONE_LABEL[zone] || ENV_ZONE_LABEL.normal;
  if (el.textContent !== info.text) el.textContent = info.text;
  if (el.className !== info.cls) el.className = info.cls;
  el.hidden = false;
}

export function setFrost(x) { if (els.stormFx) els.stormFx.style.opacity = Math.min(0.92, Math.max(0, x)).toFixed(3); }
export function setWarmth(x) { if (els.warmFx) els.warmFx.style.opacity = Math.min(0.95, Math.max(0, x)).toFixed(3); }
export function setCamp(on) {
  if (els.campBadge) els.campBadge.hidden = !on;
  els.campBtn.querySelector('span').textContent = on ? '拔营' : '扎营';
  els.campBtn.setAttribute('aria-pressed', String(on));
}
export function collapse(on, wp = '') {
  if (!els.collapseOverlay) return;
  els.collapseOverlay.hidden = !on;
  if (on && els.collapseWp) els.collapseWp.textContent = `你在「${wp}」附近失去意识……`;
}

// ---------------- 电影感秦岭纪实字幕（Phase 4） ----------------
let storyTimer = null;
export function showStoryCaption(text, ms = 6000) {
  const el = els.storyCaption;
  if (!el || !text) return;
  clearTimeout(storyTimer);
  const [where, story] = String(text).split(' — ');
  const heading = document.createElement('strong');
  heading.textContent = where;
  el.replaceChildren(heading, story || '');
  el.classList.add('visible');
  storyTimer = setTimeout(() => el.classList.remove('visible'), ms);
}

// ---------------- 结伴同行 / 失温濒危 / 队友救援 ----------------
export function setBuddy(name) {
  const el = els.buddyBadge;
  if (!el) return;
  const n = name == null ? '' : String(name).trim();
  if (!n) { el.hidden = true; if (el.textContent) el.textContent = ''; return; }
  const text = `与 ${n} 同行`;
  if (el.textContent !== text) el.textContent = text;
  el.hidden = false;
}

export function showDownedOverlay({ cause = 'cold', wp = '', remainSec = 15, note = '' } = {}) {
  const el = els.collapseOverlay;
  if (!el) return;
  const reason = cause === 'fall' ? '滑坠重伤' : '失温濒危';
  el.querySelector('.big').textContent = '🆘 ' + reason;
  const sec = Math.max(0, Math.ceil(Number(remainSec) || 0));
  const wpName = wp == null ? '' : String(wp).trim();
  if (els.collapseWp) {
    const wpText = wpName ? `你在「${wpName}」附近${reason}，无法起身` : `你${reason}，无法起身`;
    if (els.collapseWp.textContent !== wpText) els.collapseWp.textContent = wpText;
  }
  if (els.collapseCount) {
    const text = `⏳ ${sec} 秒后由救援队送回 · 队友靠近按 F 可施救${note ? ` · ${note}` : ''}`;
    if (els.collapseCount.textContent !== text) els.collapseCount.textContent = text;
  }
  el.hidden = false;
}
export function hideDownedOverlay() {
  if (els.collapseOverlay) els.collapseOverlay.hidden = true;
  if (els.collapseWp) els.collapseWp.textContent = '';
  if (els.collapseCount) els.collapseCount.textContent = '';
}
export function showRescuePrompt(name) {
  const el = els.rescueBar;
  if (!el) return;
  const n = name == null ? '' : String(name).trim();
  const text = `F · 救援 ${n || '倒地队友'} · 热食 ×1`;
  if (el.textContent !== text) el.textContent = text;
  el.hidden = false;
}
export function hideRescuePrompt() {
  if (!els.rescueBar) return;
  els.rescueBar.hidden = true;
  if (els.rescueBar.textContent) els.rescueBar.textContent = '';
}
export function setRescueHandler(fn) {
  const el = els.rescueBar;
  if (!el) return;
  el.onclick = typeof fn === 'function' ? () => { try { fn(); } finally { el.blur?.(); } } : null;
}

// ---------------- 完赛结算报告（敬畏称号版） ----------------
const finishHandlers = { onAgain: null, onClose: null };
function bindFinishButton(btn, key) {
  if (!btn) return;
  btn.onclick = () => {
    const fn = finishHandlers[key];
    try { if (typeof fn === 'function') fn(); } finally { btn.blur(); }
  };
}
export function setFinishHandlers({ onAgain, onClose } = {}) {
  finishHandlers.onAgain = typeof onAgain === 'function' ? onAgain : null;
  finishHandlers.onClose = typeof onClose === 'function' ? onClose : null;
  bindFinishButton(els.finishAgain, 'onAgain');
  bindFinishButton(els.finishClose, 'onClose');
}
export function showFinishReport({ badge = '🏔️', title = '平安归来', cls = 'rating-b', secondsText, loadoutLabel, visited, totalWp, rescuedByTeam, rescueOthers, quote } = {}) {
  const overlay = els.finishOverlay;
  if (!overlay) return;
  if (els.finishRating) els.finishRating.textContent = String(badge);
  if (els.finishRatingLabel) {
    els.finishRatingLabel.textContent = String(title);
    els.finishRatingLabel.className = cls || 'rating-b';
  }
  if (els.finishTime) els.finishTime.textContent = secondsText || '--:--';
  if (els.finishLoadout) els.finishLoadout.textContent = loadoutLabel || '—';
  if (els.finishVisited) {
    const done = Math.max(0, Math.trunc(Number(visited) || 0));
    const all = Math.max(1, Math.trunc(Number(totalWp) || WAYPOINTS.length));
    els.finishVisited.textContent = `${done} / ${all}`;
  }
  if (els.finishRescuedBy) els.finishRescuedBy.textContent = `${Math.max(0, Math.trunc(Number(rescuedByTeam) || 0))} 次`;
  if (els.finishRescueOthers) els.finishRescueOthers.textContent = `${Math.max(0, Math.trunc(Number(rescueOthers) || 0))} 次`;
  if (els.finishQuote && quote) els.finishQuote.textContent = String(quote);
  overlay.hidden = false;
}
export function hideFinishReport() {
  if (els.finishOverlay) els.finishOverlay.hidden = true;
}

// ---------------- 移动端聊天 / 名录折叠 ----------------
export function setMobilePanel(panel, open) {
  const on = !!open;
  if (panel === 'chat') {
    if (els.chat) {
      els.chat.classList.toggle('mobile-open', on);
      if (on && els.chatLog) els.chatLog.scrollTop = els.chatLog.scrollHeight;
    }
    if (els.btnChatToggle) {
      els.btnChatToggle.classList.toggle('active', on);
      els.btnChatToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  } else if (panel === 'lb') {
    setRegistryOpen(on);
  }
}
export function initMobileHandlers({ onToggleChat, onToggleLb } = {}) {
  if (els.btnChatToggle) {
    els.btnChatToggle.onclick = () => {
      const next = !(els.chat && els.chat.classList.contains('mobile-open'));
      try { if (typeof onToggleChat === 'function') onToggleChat(next); else setMobilePanel('chat', next); }
      finally { els.btnChatToggle.blur(); }
    };
  }
  if (els.btnLbToggle) {
    els.btnLbToggle.onclick = () => {
      const next = !!(els.registryModal && els.registryModal.hidden);
      try { if (typeof onToggleLb === 'function') onToggleLb(next); else setRegistryOpen(next); }
      finally { els.btnLbToggle.blur(); }
    };
  }
}

export function setMuteBtn(muted) {
  if (!els.muteBtn) return;
  els.muteBtn.setAttribute('aria-pressed', String(muted));
  els.muteBtn.title = muted ? '取消静音' : '静音';
}
export function setLamp(on) {
  if (!els.lampBtn) return;
  els.lampBtn.setAttribute('aria-pressed', String(!!on));
  els.lampBtn.title = on ? '关闭头灯 (H)' : '打开头灯 (H)';
}

function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// ---------------- 平安登顶名录（纯 textContent，零 XSS） ----------------
export function setLeaderboard(list) {
  if (!els.lbList) return;
  els.lbList.textContent = '';
  if (!list || !list.length) {
    const li = document.createElement('li');
    li.textContent = '虚位以待 —— 平安抵达大爷海';
    li.className = 'empty';
    els.lbList.appendChild(li);
    return;
  }
  list.forEach((e, i) => {
    const li = document.createElement('li');
    const left = document.createElement('span');
    left.className = 'lb-left';
    const rank = document.createElement('b');
    rank.textContent = String(i + 1);
    left.appendChild(rank);
    left.appendChild(document.createTextNode(`${e.bot ? '🤖 ' : ''}${e.name}`));
    if ((e.rescueOthers || 0) > 0) {
      const tag = document.createElement('span');
      tag.className = 'lb-tag rescue';
      tag.textContent = `施救×${e.rescueOthers}`;
      left.appendChild(tag);
    }
    if(e.watch>=10){
      const tag=document.createElement('span');tag.className='lb-tag';tag.textContent='守营';left.appendChild(tag);
    }
    for(const text of [e.safe?'全员平安':'',e.together>=5?'共同守夜':'',e.npc?'旅人救助×'+e.npc:'']){
      if(!text)continue;
      const tag=document.createElement('span');tag.className='lb-tag';tag.textContent=text;left.appendChild(tag);
    }
    if(e.downs===0 && !e.falls){
      const tag = document.createElement('span');
      tag.className = 'lb-tag';
      tag.textContent = '无伤';
      left.appendChild(tag);
    }
    const meta = document.createElement('span');
    meta.className = 'lb-meta';
    const vis = Number.isFinite(e.visited) ? `${e.visited}/${WAYPOINTS.length} · ` : '';
    meta.textContent = `${vis}${fmtTime(e.seconds)}`;
    li.appendChild(left);
    li.appendChild(meta);
    els.lbList.appendChild(li);
  });
}

// ---------------- 状态与提示 ----------------
export function setNetStatus(text, cls) {
  if (els.netText) els.netText.textContent = text;
  if (els.dot) els.dot.className = cls || '';
}
export function setOnline(n) { if (els.onlineText) els.onlineText.textContent = `同行 ${n}`; }
export function setPing(ms) { if (els.pingText) els.pingText.textContent = ms == null ? '' : `${ms}ms`; }

export function toast(text, ms = 3400) {
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = text;
  els.toasts.appendChild(div);
  setTimeout(() => div.remove(), ms);
  while (els.toasts.children.length > 3) els.toasts.firstChild.remove();
}

export function chat({ name, color, text, system = false }) {
  const div = document.createElement('div');
  if (system) {
    div.className = 'sys';
    div.textContent = text;
  } else {
    const n = document.createElement('span');
    n.className = 'name';
    n.style.color = color;
    n.textContent = name + '：';
    div.appendChild(n);
    div.appendChild(document.createTextNode(text));
  }
  els.chatLog.appendChild(div);
  while (els.chatLog.children.length > 60) els.chatLog.firstChild.remove();
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

// ---------------- HUD 刷新 ----------------
const STAGE_LABEL = ['正常', '轻度失温', '中度失温 · 快扎营', '重度失温 · 危险'];
const STAGE_COLOR = ['#83d3c2', '#f1c40f', '#e67e22', '#e74c3c'];

export function hud({ wp, alt, km, pct, stamina, temp, stage, supplies, maxSupplies, feel, timeStr, tempTrend, mountainTime }) {
  if (els.wpName) els.wpName.textContent = wp;
  if (els.wpAlt) els.wpAlt.textContent = alt + ' m';
  if (els.progFill) els.progFill.style.width = (pct<100?Math.min(pct,99.9):100).toFixed(1) + '%';
  if (els.progText) els.progText.textContent = `${km.toFixed(1)} / ${ROUTE_KM.toFixed(1)} km`;
  if (els.stamFill) {
    els.stamFill.style.width = Math.max(0, stamina) + '%';
    els.stamFill.style.background = stamina < 25 ? '#e74c3c' : stamina < 55 ? '#f39c12' : '#f7c481';
  }
  if (els.tempFill) {
    els.tempFill.style.width = Math.max(0, Math.min(100, (temp - 29.5) / 8 * 100)) + '%';
    els.tempFill.style.background = STAGE_COLOR[stage];
  }
  if (els.tempText) {
    els.tempText.textContent = tempTrend
      ? `体温 ${temp.toFixed(1)}°C (${tempTrend}) · ${STAGE_LABEL[stage]}`
      : `体温 ${temp.toFixed(1)}°C · ${STAGE_LABEL[stage]}`;
    els.tempText.style.color = stage === 0 ? 'rgba(210, 224, 236, 0.86)' : STAGE_COLOR[stage];
  }
  if (els.resText) {
    const sup = maxSupplies != null ? `${supplies}/${maxSupplies}` : `x${supplies}`;
    els.resText.textContent = `补给 ${sup} · 体感 ${feel}°C · 用时 ${timeStr}`;
  }
  if (els.vitals) {
    els.vitals.classList.toggle('alert', stamina < 25 || temp < 35.5);
  }
  if (els.runTime) els.runTime.textContent = `本次行程 ${timeStr}`;
  if (els.mountainTime && mountainTime) els.mountainTime.textContent = mountainTime.replace(/^🕒\s*/, '');
}

// 沿线阴影地形图。底图只生成一次，位置和打卡状态单独重绘。
const mmCtx = els.minimap.getContext('2d');
const MMW = 208, MMH = 100;
const scale = (MMW - 36) / (1370*SX);
const mapX = x => (x + 800*SX) * scale + 18;
const mapY = z => (z - 150*SZ) * scale + 48;
let topo;

function reliefMap() {
  const canvas = document.createElement('canvas');
  canvas.width = MMW * 2;
  canvas.height = MMH * 2;
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(canvas.width, canvas.height);
  for (let row = 0; row < canvas.height; row++) {
    for (let col = 0; col < canvas.width; col++) {
      const x = (col / 2 - 18) / scale - 800*SX, z = (row / 2 - 48) / scale + 150*SZ;
      const h = heightAt(x,z);
      const slope = h - heightAt(x-5,z-4);
      const shade = Math.max(0,Math.min(60, 4 + h * .17 + slope * 2)) + (Math.abs(h % 20) < 1.6 ? 10 : 0);
      const i = 4*(row*canvas.width+col);
      data.data.set([10+shade*.73,24+shade,34+shade*1.08,255], i);
    }
  }
  ctx.putImageData(data,0,0);
  ctx.scale(2,2);
  ctx.strokeStyle = '#fff0cdcf';
  ctx.setLineDash([2,1.5]);
  ctx.beginPath();
  for (const [x,,z] of ROUTE_SAMPLES) ctx.lineTo(mapX(x),mapY(z));
  ctx.stroke();
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center';
  ctx.shadowColor = '#07131b'; ctx.shadowBlur = 4;
  ctx.fillStyle = '#ffefd8';
  const labels = { '塘口': -10, '鳌山': 15, '大爷海': -12 };
  for (const w of WAYPOINTS) {
    if (labels[w.name]) ctx.fillText(w.name,mapX(w.x),mapY(w.z)+labels[w.name]);
  }
  ctx.fillStyle = '#bed0db'; ctx.font = '9px Georgia';
  ctx.fillText('N',MMW-11,13);
  ctx.beginPath(); ctx.moveTo(MMW-11,16); ctx.lineTo(MMW-14,24); ctx.lineTo(MMW-11,22); ctx.lineTo(MMW-8,24); ctx.fill();
  return canvas;
}

export function drawMinimap({ self, others, visited }) {
  if (matchMedia('(max-width: 768px)').matches) return;
  const ctx = mmCtx;
  topo ??= reliefMap();
  ctx.setTransform(2,0,0,2,0,0);
  ctx.drawImage(topo,0,0,MMW,MMH);
  function dot(p, color, r) {
    ctx.beginPath();
    ctx.arc(mapX(p.x),mapY(p.z),r,0,Math.PI*2);
    ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle = '#102433'; ctx.lineWidth = .7; ctx.stroke();
  }
  for (const w of WAYPOINTS) {
    const camp = w.kind === 'camp';
    dot(w,visited.has(w.name) ? '#8ee3c6' : camp ? '#ffb05e' : '#d2e1e7',camp ? 2.8 : 2);
  }
  for (const mate of others) dot(mate,mate.color,3);
  ctx.save();
  ctx.translate(mapX(self.x),mapY(self.z));
  ctx.rotate(Math.PI / 2 - self.ry);
  ctx.fillStyle = '#ffba6370'; ctx.beginPath(); ctx.arc(0,0,8,0,Math.PI*2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#24160a';
  ctx.beginPath(); ctx.moveTo(7,0); ctx.lineTo(-4,4); ctx.lineTo(-2,0); ctx.lineTo(-4,-4);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

// ---------------- 顶部方向罗盘（320×24，无厚重外框） ----------------
const COMPASS_W = 320, COMPASS_H = 34;
const COMPASS_CX = COMPASS_W / 2;
const COMPASS_EDGE = 12;
const COMPASS_MARK_Y = 7.5;
const COMPASS_CARD_BASELINE = 29;
const COMPASS_TICK_BOTTOM = COMPASS_H - 0.8;
const COMPASS_SPAN = 75 * Math.PI / 180;
const COMPASS_PX_PER_RAD = (COMPASS_CX - COMPASS_EDGE) / COMPASS_SPAN;

const COMPASS_FONT = '11px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
const COMPASS_FONT_MARK = '11px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
const COMPASS_FONT_ICON = '10.5px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
const COMPASS_TICK_MAJOR = 'rgba(215, 232, 246, 0.56)';
const COMPASS_TICK_MINOR = 'rgba(180, 205, 224, 0.28)';
const COMPASS_NEXT = '#ffc278';
const COMPASS_NEXT_TEXT = '#fff5dc';
const COMPASS_CAMP = '#ffa952';
const COMPASS_DOWNED = '#ff5a5a';
const COMPASS_CARDINALS = [
  { label: '北', bearing: Math.PI, color: '#ffa69e' },
  { label: '东', bearing: Math.PI / 2, color: '#d5e4f0' },
  { label: '南', bearing: 0, color: '#d5e4f0' },
  { label: '西', bearing: -Math.PI / 2, color: '#d5e4f0' },
];
const COMPASS_TICKS = [-75, -60, -45, -30, -15, 15, 30, 45, 60, 75];
const compassCtx = els.compass ? els.compass.getContext('2d') : null;

function normDelta(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}
const compassX = delta => COMPASS_CX - delta * COMPASS_PX_PER_RAD;

function compassEdgeArrow(ctx, side, color) {
  const y = COMPASS_MARK_Y;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (side < 0) {
    ctx.moveTo(2.5, y); ctx.lineTo(8, y - 3); ctx.lineTo(8, y + 3);
  } else {
    ctx.moveTo(COMPASS_W - 2.5, y); ctx.lineTo(COMPASS_W - 8, y - 3); ctx.lineTo(COMPASS_W - 8, y + 3);
  }
  ctx.closePath();
  ctx.fill();
}
function compassSolve(target, yaw, px, pz) {
  const dx = target.x - px, dz = target.z - pz;
  const delta = normDelta(Math.atan2(dx, dz) - yaw);
  const off = Math.abs(delta) > COMPASS_SPAN;
  return {
    off,
    side: delta > 0 ? -1 : 1,
    dist: Math.hypot(dx, dz),
    x: off ? (delta > 0 ? COMPASS_EDGE : COMPASS_W - COMPASS_EDGE) : compassX(delta),
  };
}

export function drawCompass({ yaw, pos, nextWp = null, nearestCamp = null, downedTeammates = [] } = {}) {
  const ctx = compassCtx;
  if (!ctx) return;
  const yawNow = Number.isFinite(yaw) ? yaw : 0;
  const px = pos && Number.isFinite(pos.x) ? pos.x : 0;
  const pz = pos && Number.isFinite(pos.z) ? pos.z : 0;

  ctx.setTransform(2,0,0,2,0,0);
  ctx.clearRect(0, 0, COMPASS_W, COMPASS_H);

  // 底部极细基准线（通透无黑框）
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(8, COMPASS_TICK_BOTTOM);
  ctx.lineTo(COMPASS_W - 8, COMPASS_TICK_BOTTOM);
  ctx.stroke();

  for (const deg of COMPASS_TICKS) {
    const x = COMPASS_CX - (deg * Math.PI / 180) * COMPASS_PX_PER_RAD;
    const major = Math.abs(deg) % 45 === 0;
    ctx.strokeStyle = major ? COMPASS_TICK_MAJOR : COMPASS_TICK_MINOR;
    ctx.beginPath();
    ctx.moveTo(x, major ? COMPASS_TICK_BOTTOM - 3.0 : COMPASS_TICK_BOTTOM - 1.6);
    ctx.lineTo(x, COMPASS_TICK_BOTTOM);
    ctx.stroke();
  }

  ctx.fillStyle = COMPASS_NEXT;
  ctx.beginPath();
  ctx.moveTo(COMPASS_CX, 0.5);
  ctx.lineTo(COMPASS_CX - 3.2, 4.2);
  ctx.lineTo(COMPASS_CX + 3.2, 4.2);
  ctx.closePath();
  ctx.fill();

  ctx.font = COMPASS_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const c of COMPASS_CARDINALS) {
    const delta = normDelta(c.bearing - yawNow);
    if (Math.abs(delta) > COMPASS_SPAN) continue;
    ctx.fillStyle = c.color;
    ctx.fillText(c.label, compassX(delta), COMPASS_CARD_BASELINE);
  }

  if (nearestCamp && Number.isFinite(nearestCamp.x) && Number.isFinite(nearestCamp.z)) {
    const t = compassSolve(nearestCamp, yawNow, px, pz);
    ctx.fillStyle = 'rgba(255, 169, 82, 0.24)';
    ctx.beginPath();
    ctx.arc(t.x, COMPASS_MARK_Y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = COMPASS_FONT_ICON;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COMPASS_CAMP;
    ctx.fillText('⛺', t.x, COMPASS_MARK_Y + 0.5);
    if (t.off) compassEdgeArrow(ctx, t.side, COMPASS_CAMP);
  }

  if (nextWp && Number.isFinite(nextWp.x) && Number.isFinite(nextWp.z)) {
    const t = compassSolve(nextWp, yawNow, px, pz);
    ctx.fillStyle = COMPASS_NEXT;
    ctx.beginPath();
    ctx.moveTo(t.x, COMPASS_MARK_Y - 3.4);
    ctx.lineTo(t.x + 3.4, COMPASS_MARK_Y);
    ctx.lineTo(t.x, COMPASS_MARK_Y + 3.4);
    ctx.lineTo(t.x - 3.4, COMPASS_MARK_Y);
    ctx.closePath();
    ctx.fill();
    if (t.off) compassEdgeArrow(ctx, t.side, COMPASS_NEXT);
    const meters = Math.round(t.dist * ALT_SCALE);
    const label = `${nextWp.name || '下一航点'} ${meters >= 1000 ? (meters / 1000).toFixed(1) + 'km' : meters + 'm'}`;
    ctx.font = COMPASS_FONT_MARK;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COMPASS_NEXT_TEXT;
    const textW = ctx.measureText(label).width;
    if (t.x + 7 + textW <= COMPASS_W - 3) {
      ctx.textAlign = 'left';
      ctx.fillText(label, t.x + 7, COMPASS_MARK_Y);
    } else {
      ctx.textAlign = 'right';
      ctx.fillText(label, Math.max(3, t.x - 7), COMPASS_MARK_Y);
    }
  }

  const downed = Array.isArray(downedTeammates) ? downedTeammates : [];
  for (const mate of downed) {
    if (!mate || !Number.isFinite(mate.x) || !Number.isFinite(mate.z)) continue;
    const t = compassSolve(mate, yawNow, px, pz);
    ctx.globalAlpha = 0.62 + 0.38 * Math.sin(performance.now() / 220);
    ctx.fillStyle = 'rgba(255, 90, 90, 0.24)';
    ctx.beginPath();
    ctx.arc(t.x, COMPASS_MARK_Y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = COMPASS_FONT_ICON;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COMPASS_DOWNED;
    ctx.fillText('🆘', t.x, COMPASS_MARK_Y + 0.5);
    if (t.off) compassEdgeArrow(ctx, t.side, COMPASS_DOWNED);
    ctx.globalAlpha = 1;
  }
}
