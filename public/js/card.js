// 山行纪念卡 v5.0：保留 keep(data) / preview() 接口与既有 DOM 结构。
// 卡片只展示白名单摘要字段：绝不写入恢复凭据、runId/单据编号、私人聊天或逐件库存序列。
import { formatStamp } from '../shared/progress.js';
import { ROUTE_SAMPLES, WAYPOINTS, byId, branches } from '../shared/mountain.js';
import { MODES } from '../shared/catalog.js';
import { modes as legacyModes } from '../shared/supplies.js';

const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const W = 960, H = 1220;
const FONT = '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif';
const SERIF = FONT;

const OUTCOME_LABEL = {
  home: '平安出山',
  offRoute: '另辟蹊径 · 隐藏结局',
  finish: '平安出山',
  withdraw: '主动下撤 · 平安下山',
  evacuated: '救援撤离 · 平安下山',
  evac: '救援撤离',
  died: '长眠山野 · 未能归来',
  lost: '失联 · 未能完成行程',
  rescued: '获救下山',
};

const WEATHER_LABEL = {
  sunny: '晴', clear: '晴', fine: '晴', warning: '风雪预警', storm: '暴风雪', whiteout: '白毛风',
};

let saved = null;
let backdrop = null;
if (typeof Image !== 'undefined') {
  backdrop = new Image();
  backdrop.onload = () => {
    const dialog = $('keepsake');
    if (dialog?.open) draw();
  };
  backdrop.src = '/art/dawn.jpg';
}

export function keep(data) {
  saved = safeClone(data);
  const review = $('review');
  if (review) review.hidden = false;
}

export function preview() {
  if (!saved) return;
  draw();
  const dialog = $('keepsake');
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) {
      try { dialog.showModal(); } catch { /* 已打开或非模态环境 */ }
    }
  } else {
    dialog.open = true;
    dialog.hidden = false;
  }
}

function safeClone(data) {
  if (!data || typeof data !== 'object') return {};
  if (typeof structuredClone === 'function') {
    try { return structuredClone(data); } catch { /* fallback */ }
  }
  try { return JSON.parse(JSON.stringify(data)); } catch { return { ...data }; }
}

const num = (v) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : null);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const arr = (v) => (Array.isArray(v) ? v : []);

function formatDuration(seconds, fallback = '') {
  const s = num(seconds);
  if (s != null) {
    const total = Math.max(0, Math.round(s));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  }
  return str(fallback) || '--:--';
}

function sanitizeText(text, max = 42) {
  return String(text ?? '')
    // 防止误入 token / 凭据样式字符串（长 hex/base64 串）
    .replace(/[A-Za-z0-9_\-]{28,}/g, '[已隐藏]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);
}

function outcomeLabel(o, fallback = '') {
  const k = str(o);
  return OUTCOME_LABEL[k] || sanitizeText(k, 18) || fallback;
}

function weatherTextOf(data, result) {
  const w = data.weather ?? result.weather ?? data.weatherLabel;
  if (Array.isArray(w)) return w.length ? w.slice(-3).map(String).join(' / ') : '山间多变';
  if (str(w)) return w;
  const phase = data.weatherPhase || result.weatherPhase || data.weatherKind;
  if (WEATHER_LABEL[phase]) return WEATHER_LABEL[phase];
  if (str(data.weatherKind)) return data.weatherKind;
  return '山间天气';
}

// 纯函数：把任意来源（旧版 keep 参数、finish_ok state、room snapshot）归一为纪念卡视图。
// 字段缺失时返回带兜底的完整对象；hideNames 为 true 时隐藏所有同行者姓名。
export function formatPostcardData(raw = {}, hideNames = true) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const stateObj = data.state && typeof data.state === 'object' ? data.state : {};
  const result = (data.result && typeof data.result === 'object' ? data.result : null)
    || (stateObj.result && typeof stateObj.result === 'object' ? stateObj.result : null)
    || {};

  const modeRaw = str(data.mode) || str(stateObj.mode) || str(result.mode) || 'trek';
  const modeInfo = MODES[modeRaw] || legacyModes[modeRaw] || null;
  const modeName = modeInfo?.name || (typeof data.modeName === 'string' ? data.modeName : '山行');

  const outcome = str(result.outcome) || str(data.outcome) || '';
  const legacyTitle = str(data.title);
  let title = str(result.reason) || str(data.reason) || legacyTitle;
  if (!title) title = outcomeLabel(outcome, '山行纪念');
  const reason = str(result.reason) || str(data.reason) || (outcome ? outcomeLabel(outcome) : legacyTitle || '山行结束');

  // 死因 / 撤离原因补充：优先显式 deathCause/cause/lastCause，不把无意义的 code 直接当中文
  const causeRaw = str(data.deathCause) || str(result.deathCause) || str(data.cause)
    || str(result.cause) || str(result.needs?.lastCause) || str(data.needs?.lastCause);
  const CAUSE_LABEL = {
    hypothermia: '严重失温', cold: '严重失温', health: '健康耗尽', fall: '高处滑坠重伤', lost: '迷路失能',
  };
  const causeLabel = CAUSE_LABEL[causeRaw] || (causeRaw && !OUTCOME_LABEL[causeRaw] && causeRaw.length <= 14 ? causeRaw : '');
  let causeOrExit = '';
  if (outcome === 'died' || outcome === 'lost') {
    causeOrExit = `原因：${reason}${causeLabel && causeLabel !== reason ? ' · ' + causeLabel : ''}`;
  } else if (outcome === 'withdraw' || outcome === 'evacuated' || outcome === 'evac') {
    causeOrExit = `撤离原因：${reason}`;
  } else if (causeLabel && causeLabel !== '无') {
    causeOrExit = `行程备注：${reason}`;
  } else {
    causeOrExit = outcomeLabel(outcome, reason);
  }

  // 关键决定（最多 4 条）：v1.4 结构为 {kind, text}；兼容旧版字符串 events
  const decSource = arr(result.decisions).length ? result.decisions
    : arr(data.decisions).length ? data.decisions : arr(data.events);
  const decisions = decSource
    .map((d) => sanitizeText(typeof d === 'string' ? d : (d?.text || d?.label || ''), 40))
    .filter(Boolean)
    .slice(-4);
  if (!decisions.length && legacyTitle) decisions.push(sanitizeText(legacyTitle, 40));

  // 余量：身体需求 / 装备（件数与总重，不逐件列出） / 余款（只取数字）
  const needs = (result.needs && typeof result.needs === 'object' ? result.needs : null)
    || (data.needs && typeof data.needs === 'object' ? data.needs : null)
    || (stateObj.needs && typeof stateObj.needs === 'object' ? stateObj.needs : null);
  const needsText = needs
    ? [
      num(needs.temp) != null ? `体温 ${Number(needs.temp).toFixed(1)}°` : '',
      num(needs.health) != null ? `健康 ${Math.round(needs.health)}` : '',
      num(needs.stamina) != null ? `体力 ${Math.round(needs.stamina)}` : '',
      num(needs.satiety) != null ? `饱食 ${Math.round(needs.satiety)}` : '',
      num(needs.hydration) != null ? `饮水 ${Math.round(needs.hydration)}` : '',
      num(needs.energy) != null ? `精力 ${Math.round(needs.energy)}` : '',
    ].filter(Boolean).join('  ')
    : (str(data.needsSummary) || '未记录详细数值');

  const receipt = (result.receipt && typeof result.receipt === 'object' ? result.receipt : null)
    || (data.receipt && typeof data.receipt === 'object' ? data.receipt : null)
    || (stateObj.receipt && typeof stateObj.receipt === 'object' ? stateObj.receipt : null);
  const budgetTotal = num(data.budgetYuan) ?? num(data.budget?.total) ?? num(result.budgetYuan) ?? num(modeInfo?.budgetYuan);
  const spentYuan = num(data.spentYuan) ?? num(data.budget?.spent) ?? num(result.totalYuan) ?? num(receipt?.totalYuan);
  const balanceYuan = num(data.balanceYuan) ?? num(data.balance) ?? num(data.budget?.left) ?? num(result.balanceYuan)
    ?? num(receipt?.balanceYuan) ?? (budgetTotal != null && spentYuan != null ? budgetTotal - spentYuan : null);
  const moneyText = balanceYuan != null
    ? `余款 ¥${Math.round(balanceYuan)}${budgetTotal != null ? ` / 预算 ¥${Math.round(budgetTotal)}` : ''}`
    : spentYuan != null ? `采购花费 ¥${Math.round(spentYuan)}` : (str(data.moneySummary) || '预算记录未提供');

  const massG = num(data.massG) ?? num(result.massG) ?? num(stateObj.massG);
  const inv = arr(data.inventory).length ? data.inventory : arr(stateObj.inventory);
  const equipText = massG != null
    ? `携行 ${(massG / 1000).toFixed(1)} kg${inv.length ? ` · 物资 ${inv.length} 类` : ''}`
    : inv.length ? `携带 ${inv.length} 类物资（明细从略）` : (str(data.equipmentSummary) || '装备明细从略');

  // 用时
  const seconds = num(result.seconds) ?? num(data.durationSec) ?? num(data.seconds) ?? num(data.simSec);
  const timeText = formatDuration(seconds, str(data.time));

  // 伙伴结局 / 救援摘要（姓名默认隐藏）
  const partners = [];
  const pushPartner = (p, fallbackOutcome) => {
    if (!p) return;
    if (typeof p === 'string') { partners.push({ name: sanitizeText(p, 14) || '同行者', outcome: fallbackOutcome || '' }); return; }
    if (typeof p === 'object') {
      partners.push({
        name: sanitizeText(p.name || p.displayName || '同行者', 14) || '同行者',
        outcome: str(p.outcome || fallbackOutcome),
      });
    }
  };
  arr(data.companions).forEach((c) => pushPartner(c));
  arr(data.companionsDetail).forEach((c) => pushPartner(c));
  arr(result.companions).forEach((c) => pushPartner(c));
  arr(stateObj.companions).forEach((c) => pushPartner(c));
  // 去重（同名只保留一条展示）
  const uniqPartners = [];
  const seenP = new Set();
  for (const p of partners) {
    const key = p.name + '|' + p.outcome;
    if (seenP.has(key)) continue;
    seenP.add(key);
    uniqPartners.push(p);
  }

  const partnerOutcome = str(result.partnerOutcome) || str(data.partnerOutcome) || str(result.teamStatus) || str(data.teamStatus);
  const rescueLog = arr(result.rescueLog).length ? result.rescueLog : arr(data.rescueLog);
  const stats = result.stats && typeof result.stats === 'object' ? result.stats : (data.stats || {});
  // rescueLog 元素可能是字符串摘要或对象；统一转为安全摘要，默认隐去其中的伙伴姓名
  const rescueTexts = [];
  for (const r of rescueLog.slice(-3)) {
    if (typeof r === 'string' && r.trim()) rescueTexts.push(sanitizeText(r, 18));
    else if (r && typeof r === 'object' && r.kind) rescueTexts.push(String(r.kind));
  }
  const helped = num(stats.lifted) != null
    ? num(stats.lifted) + (num(stats.ropeRescues) || 0)
    : rescueLog.filter(r => r?.kind === 'teammate' || r?.kind === 'ropeIn' || (typeof r === 'string' && r.includes('救起'))).length;
  const helpedOthers = num(stats.rescueOthers) ?? rescueLog.filter(r => r?.kind === 'rescuedOther' || r?.kind === 'ropeOut').length;
  const roamCount = rescueLog.filter((r) => r && r.kind === 'roamRescue').length;
  const rescueParts = [];
  if (helped > 0) rescueParts.push(`同伴救助 ${helped} 次`);
  if (roamCount > 0) rescueParts.push(`救援队送回 ${roamCount} 次`);
  if (helpedOthers > 0) rescueParts.push(`施救伙伴 ${helpedOthers} 次`);
  if (num(stats.npc) > 0) rescueParts.push(`旅人援助 ${Math.round(stats.npc)} 次`);
  const rescueSummary = str(data.rescueSummary) || (rescueParts.length ? rescueParts.join(' · ')
    : rescueTexts.length ? (hideNames ? `救援记录 ${rescueLog.length} 条（已隐名）` : rescueTexts.join(' · '))
      : '全程未触发救援记录');

  const hide = !!hideNames;
  let companionsLine;
  if (uniqPartners.length) {
    companionsLine = hide
      ? `${uniqPartners.length} 位同行者（姓名已隐藏）`
      : uniqPartners.map((p) => p.name).join('、');
  } else {
    companionsLine = hide ? '姓名已隐藏 / 独行' : str(data.name) ? `${sanitizeText(data.name, 16)} · 独行` : '独行';
  }

  let partnerEndText = '';
  if (partnerOutcome) {
    const pLabel = outcomeLabel(partnerOutcome, '');
    partnerEndText = `伙伴结局：${pLabel}${str(result.teamStatus) && result.teamStatus !== pLabel ? ' · ' + sanitizeText(result.teamStatus, 18) : ''}`;
  } else if (uniqPartners.length) {
    const known = uniqPartners.map((p) => p.outcome).filter(Boolean);
    partnerEndText = known.length
      ? (hide ? '伙伴结局：' : '') + (hide ? known.map((o) => outcomeLabel(o, '')).filter(Boolean).slice(0, 2).join(' / ') : uniqPartners.slice(0, 3).map((p) => `${p.name}：${outcomeLabel(p.outcome, '同行')}`).join(' · '))
      : `同行伙伴 ${uniqPartners.length} 位（结局未单列）`;
  } else {
    partnerEndText = '伙伴结局：' + (uniqPartners.length ? '' : '无组队同行或单人行程');
  }
  if (partnerEndText.endsWith('：')) partnerEndText = '伙伴结局：单人或未记录伙伴结局';

  // 轨迹点（仅用于画布，不外写）
  const trailRaw = arr(data.trail).length ? data.trail : arr(data.track);
  const trail = [];
  for (const p of trailRaw) {
    const x = Array.isArray(p) ? num(p[0]) : num(p?.x);
    const z = Array.isArray(p) ? num(p[2] ?? p[1]) : num(p?.z);
    if (x != null && z != null) trail.push([x, z]);
  }

  const visitedCount = num(result.visited) ?? (Array.isArray(data.visited) ? data.visited.length : null);
  const visitedLine = str(data.summary) || (visitedCount != null ? `经过地标 ${visitedCount}/${WAYPOINTS.length}` : '');

  return {
    modeName,
    version: 'v5.0',
    seals: [['lake','到湖'],['summit','登顶'],['home','出山']].map(([id,name])=>name+' '+formatStamp((data.milestones||result.milestones)?.[id])),
    walkedKm: num(data.walkedKm),
    teamStatus: sanitizeText(str(data.teamStatus)||'',16),
    title: sanitizeText(title, 22),
    outcome,
    reason: sanitizeText(reason, 38),
    causeOrExit: sanitizeText(causeOrExit, 46),
    weather: sanitizeText(weatherTextOf(data, result), 28),
    timeText,
    decisions,
    needsText: needsText || '未记录',
    moneyText,
    equipText,
    visitedLine: sanitizeText(visitedLine, 48),
    companionsLine: sanitizeText(companionsLine, 42),
    partnerEndText: sanitizeText(partnerEndText, 48),
    rescueSummary: sanitizeText(rescueSummary, 48),
    trail,
  };
}

function draw() {
  const canvas = $('postcard');
  if (!canvas || !saved) return;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;

  const hideNames = $('privateNames') ? $('privateNames').checked !== false : true;
  const vm = formatPostcardData(saved, hideNames);

  try {
    ctx.fillStyle = '#0d1014';
    ctx.fillRect(0, 0, W, H);

    if (backdrop && backdrop.naturalWidth) {
      ctx.save();
      ctx.filter = 'grayscale(82%) contrast(114%) brightness(74%)';
      ctx.drawImage(backdrop, 0, 0, W, 560);
      ctx.restore();
    } else {
      const bg = ctx.createLinearGradient(0, 0, W, 560);
      bg.addColorStop(0, '#161c22');
      bg.addColorStop(0.55, '#252e36');
      bg.addColorStop(1, '#0d1014');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, 560);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, 560);
    shade.addColorStop(0, '#090c0faa');
    shade.addColorStop(0.5, '#090c0f44');
    shade.addColorStop(1, '#0d1014');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, 560);

    const gold = '#f2f5f7';
    const soft = '#99a5af';
    const white = '#f2f5f7';

    function text(content, x, y, size, color = white, weight = 500, font = FONT, maxWidth = 836) {
      ctx.font = `${weight} ${size}px ${font}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(content ?? ''), x, y, maxWidth);
    }

    // 标题区
    text(`秦岭主脊 · ${vm.modeName}`, 60, 70, 22, soft, 700);
    ctx.font = `700 22px ${FONT}`;
    ctx.fillStyle = soft;
    ctx.textAlign = 'right';
    ctx.fillText(vm.version, W - 60, 70);
    ctx.textAlign = 'left';
    text('鳌太线 · 归途', 60, 162, 68, white, 900, FONT);
    text(vm.title, 60, 238, 36, white, 700, FONT);
    text(`${vm.weather}   ·   用时 ${vm.timeText}${vm.walkedKm!=null ? "   ·   实走 "+vm.walkedKm.toFixed(2)+" km":""}`, 60, 296, 25, soft, 500);

    // 结局 / 死因或撤离原因条
    ctx.fillStyle = 'rgba(242, 245, 247, 0.06)';
    roundRectPath(ctx, 56, 322, W - 112, 92, 2);
    ctx.fill();
    ctx.fillStyle = '#f2f5f7';
    ctx.fillRect(56, 322, 4, 92);
    text(vm.causeOrExit, 80, 363, 27, white, 600);
    text(vm.seals.join('    ·    '), 80, 398, 20, soft, 500);

    // 虚拟轨迹区（等比例投影路线与行走轨迹）
    const mapTop = 438, mapH = 250;
    const coords=[...ROUTE_SAMPLES.map(([x,,z])=>[x,z]),...vm.trail];
    const xs=coords.map(p=>p[0]),zs=coords.map(p=>p[1]);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
    const padX = 66, padY = 26;
    const scale = Math.min((W - padX * 2) / (maxX - minX), (mapH - padY * 2) / (maxZ - minZ));
    const offX = (W - (maxX - minX) * scale) / 2;
    const offY = mapTop + (mapH - (maxZ - minZ) * scale) / 2;
    const X = (x) => offX + (x - minX) * scale;
    const Z = (z) => offY + (z - minZ) * scale;

    ctx.strokeStyle = 'rgba(165, 190, 210, 0.22)';
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, 56, mapTop - 8, W - 112, mapH + 16, 16);
    ctx.stroke();

    const drawPath = (pts, color, width) => {
      if (!pts || pts.length < 2) return;
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      pts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z))));
      ctx.stroke();
    };
    ctx.setLineDash([6, 7]);
    drawPath(ROUTE_SAMPLES.map(([x, , z]) => [x, z]), '#849bac', 3);
    for (const b of branches) drawPath(b.line.map(([x,,z])=>[x,z]),'#679ec1',2);
    ctx.setLineDash([]);
    drawPath(vm.trail, gold, 5.5);

    const markStart = vm.trail[0] || [ROUTE_SAMPLES[0][0], ROUTE_SAMPLES[0][2]];
    const markEnd = vm.trail.at(-1) || [ROUTE_SAMPLES.at(-1)[0], ROUTE_SAMPLES.at(-1)[2]];
    for (const [x, z] of [markStart, markEnd]) {
      ctx.beginPath();
      ctx.arc(X(x), Z(z), 7.5, 0, Math.PI * 2);
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#102435';
      ctx.stroke();
    }
    for (const [id,offset] of [['village',-77],['ao',-59],['summit',15],['exit',15]]) {
      const w=byId[id];
      text(w.name, X(w.x)+offset,Z(w.z)+5,18,soft,500);
    }
    text('虚拟轨迹',78,mapTop+30,19,gold,600);
    text('主线与支路',78,mapTop+62,17,soft,400);
    text('实走',78,mapTop+89,17,gold,400);
    if (vm.teamStatus) text(vm.teamStatus, W-184,mapTop+mapH-26,20,gold,600);

    // 余量（需求 / 装备 / 余款）
    text('余量与携行', 60, 742, 24, gold, 600);
    text(vm.needsText, 60, 780, 22, white, 500);
    text(`${vm.equipText}   ·   ${vm.moneyText}`, 60, 816, 22, soft, 400);

    // 关键决定（最多 4 条）
    text('关键决定', 60, 868, 24, gold, 600);
    const decisions = vm.decisions.slice(0, 4);
    if (decisions.length) {
      decisions.forEach((d, i) => text(`· ${d}`, 60, 906 + i * 36, 23, white, 400));
    } else {
      text('· 未记录关键决策', 60, 906, 23, soft, 400);
    }

    // 伙伴结局与救援摘要（默认隐名）
    text('同行与救援', 60, 1066, 24, gold, 600);
    text(`${vm.companionsLine}   |   ${vm.partnerEndText.replace(/^伙伴结局：/, '')}`, 60, 1102, 21, white, 400);
    text(vm.rescueSummary + (vm.visitedLine ? `   ·   ${vm.visitedLine}` : ''), 60, 1134, 20, soft, 400);

    // 底部 v5.0 标识与声明
    ctx.strokeStyle = 'rgba(242, 245, 247, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(60, 1154);
    ctx.lineTo(W - 60, 1154);
    ctx.stroke();
    text('游戏内虚拟轨迹 · 仅作纪念 · 严禁非法穿越真实鳌太线', 60, 1188, 19, soft, 400);
    text(vm.version, W - 140, 1188, 21, white, 700);

    const link = $('download');
    if (link) {
      try {
        link.href = canvas.toDataURL('image/png');
        link.download = `鳌太线-v5.0-山行纪念.png`;
      } catch { /* 画布被污染等极端情况下保留旧链接 */ }
    }
  } catch {
    // 任何异常字段绘制失败时给出基础兜底卡，不影响调用方流程
    try {
      ctx.fillStyle = '#102435';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ffcf8e';
      ctx.font = `600 42px ${FONT}`;
      ctx.fillText('鳌太线 v5.0 山行纪念', 64, 120);
      ctx.fillStyle = '#f9f6ef';
      ctx.font = `500 30px ${FONT}`;
      ctx.fillText('v5.0 · 平安走出山，比走得快更重要', 64, 210, 830);
      const link = $('download');
      if (link) link.href = canvas.toDataURL('image/png');
    } catch { /* ignore */ }
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

// 绑定现有 DOM 控件；若元素不存在则安全跳过（纯 Node 测试可导入模块）。
if (typeof document !== 'undefined') {
  const privateNames = $('privateNames');
  if (privateNames) privateNames.addEventListener('change', () => draw());
  const review = $('review');
  if (review) review.onclick = preview;
}
