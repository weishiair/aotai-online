// 户外手持离线轨迹仪（两步路式局部等高线轨迹屏 + 日落/气压 + 偏航提醒 + 营地/水源决策卡）。
// 纯客户端展现层：只读取房间权威快照与共享纯函数，不修改任何坐标或规则状态。
import {
  ROUTE_SAMPLES, WAYPOINTS, ROUTE_KM, ALT_SCALE, WORLD_W, WORLD_D, branches,
} from '/shared/mountain.js';
import { project, distance, camps, goal, STAGES } from '/shared/progress.js';
import { nearestCampCandidates } from '/shared/camp.js';
import { nearestWaterSources } from '/shared/sites.js';
import { reliefTile } from './atlas.js';
import { MODES } from '/shared/catalog.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const OFF_ROUTE_ENTER_UNITS = 10;   // 80 游戏米触发偏航计数
const OFF_ROUTE_EXIT_UNITS = 6.5;   // 回到 52 游戏米内解除偏航
const OFF_ROUTE_HOLD_SEC = 2.0;     // 持续偏离 2 秒再报警
const OFF_ROUTE_BEEP_COOLDOWN = 45; // 收起状态下两次滴滴提示最小间隔（秒）

function setText(el, val) {
  if (el && el.textContent !== val) el.textContent = val;
}

function formatGameDuration(minutes) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h <= 0) return `${rem}m`;
  return `${h}h${String(rem).padStart(2, '0')}m`;
}

function formatDistMeters(m) {
  if (!Number.isFinite(m)) return '—';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function relativeCutbackText(pos, target, yaw) {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const fwd = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const right = -dx * Math.cos(yaw) + dz * Math.sin(yaw);
  const deg = (Math.atan2(right, fwd) * 180) / Math.PI;
  const abs = Math.abs(deg);
  if (abs < 24) return '正前方切回';
  if (abs < 75) return deg > 0 ? '向右前方切回' : '向左前方切回';
  if (abs < 125) return deg > 0 ? '向右侧切回' : '向左侧切回';
  return '向后方折返';
}

export function createHandheldGps({ onOpenFullMap = null, onOffRouteAlert = null, onToggle = null } = {}) {
  let open = false;
  let headingUp = true;
  let zoomIdx = 0; // 0: 近距 (约 1.1km 宽), 1: 中距 (约 2.2km 宽)
  const SCALES = [1.45, 0.72]; // 像素(CSS) / 场景单位

  let offRouteSec = 0;
  let offRouteActive = false;
  let lastBeepSim = -999;
  let lastDrawAt = 0;
  let reliefImg = null;

  const panel = () => $('handheldGps');
  const canvas = () => $('handheldCanvas');

  function ensureRelief() {
    if (!reliefImg) {
      try { reliefImg = reliefTile(window, false); } catch {}
    }
    return reliefImg;
  }

  function syncUiOpen() {
    const el = panel();
    if (el) el.hidden = !open;
    document.body.classList.toggle('handheld-open', open);
    $('gpsBtn')?.setAttribute('aria-pressed', String(open));
    $('gpsBtn')?.classList.toggle('active', open);
    if (open) $('gpsBtn')?.classList.remove('off-route-pulse');
  }

  function setOpen(next) {
    const val = !!next;
    if (open === val) return open;
    open = val;
    syncUiOpen();
    lastDrawAt = 0;
    onToggle?.(open);
    return open;
  }

  function toggle(force) {
    return setOpen(force === undefined ? !open : !!force);
  }

  function isOpen() {
    return open;
  }

  function reset() {
    offRouteSec = 0;
    offRouteActive = false;
    lastBeepSim = -999;
    $('gpsBtn')?.classList.remove('off-route-pulse');
    setOpen(false);
  }

  // 绑定按钮事件（若 DOM 已就绪）
  $('handheldCloseBtn')?.addEventListener('click', () => setOpen(false));
  $('handheldFullMapBtn')?.addEventListener('click', () => {
    setOpen(false);
    onOpenFullMap?.();
  });
  $('handheldOrientBtn')?.addEventListener('click', () => {
    headingUp = !headingUp;
    const btn = $('handheldOrientBtn');
    if (btn) btn.textContent = headingUp ? '朝向' : '正北';
    lastDrawAt = 0;
  });
  $('handheldZoomBtn')?.addEventListener('click', () => {
    zoomIdx = (zoomIdx + 1) % SCALES.length;
    const btn = $('handheldZoomBtn');
    if (btn) btn.textContent = zoomIdx === 0 ? '近距' : '中距';
    lastDrawAt = 0;
  });

  function update(ctx) {
    const {
      run, pos, yaw = 0, simSec = 0, dt = 0.15, day, weather,
      trail = [], remotes = new Map(), mode = 'trek',
      canAlert = true, nowMs = performance.now(),
    } = ctx || {};
    if (!run || !pos) return { offRoute: false, distM: 0 };

    const stage = run.progress?.stage || 'ascent';
    const proj = project(pos, stage);
    const distUnits = Number.isFinite(proj?.dist) ? proj.dist : 0;
    const distM = Math.round(distUnits * ALT_SCALE);

    // 1. 偏航检测（收起时也后台运行，模拟两步路语音/滴滴偏航提醒）
    if (canAlert && distUnits >= OFF_ROUTE_ENTER_UNITS) {
      offRouteSec += Math.max(0.05, Math.min(1, dt));
      if (offRouteSec >= OFF_ROUTE_HOLD_SEC) {
        offRouteActive = true;
        if (!open && simSec - lastBeepSim >= OFF_ROUTE_BEEP_COOLDOWN) {
          lastBeepSim = simSec;
          $('gpsBtn')?.classList.add('off-route-pulse');
          const turnText = relativeCutbackText(pos, proj, yaw);
          onOffRouteAlert?.({ distM, turnText });
        }
      }
    } else if (distUnits <= OFF_ROUTE_EXIT_UNITS || !canAlert) {
      offRouteSec = 0;
      offRouteActive = false;
      $('gpsBtn')?.classList.remove('off-route-pulse');
    }

    if (!open) return { offRoute: offRouteActive, distM };
    if (nowMs - lastDrawAt < 95) return { offRoute: offRouteActive, distM };
    lastDrawAt = nowMs;

    // 2. 顶栏：山中时间 + 日落/日出倒计时 + 海拔 + 气压趋势
    const tod = day?.timeOfDay ?? 0.26;
    const mins = Math.min(1439, Math.floor(tod * 1440 + 1e-8));
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    let sunText = '';
    let sunUrgent = false;
    if (tod >= 0.23 && tod < 0.81) {
      const remMin = (0.81 - tod) * 1440;
      sunText = `距日落 ${formatGameDuration(remMin)}`;
      sunUrgent = remMin < 65;
    } else {
      const remMin = (tod >= 0.81 ? (1 - tod + 0.23) : (0.23 - tod)) * 1440;
      sunText = `距日出 ${formatGameDuration(remMin)}`;
    }
    const timeEl = $('handheldTime');
    setText(timeEl, `${hh}:${mm} · ${sunText}`);
    timeEl?.classList.toggle('is-urgent', sunUrgent);

    const alt = Math.round(run._alt || 2000);
    const phase = weather?.phase || 'sunny';
    const baroEl = $('handheldBaro');
    const baroText = weather?.pressure ? alt + 'm · ' + weather.pressure + ' hPa' : phase === 'storm'
      ? `${alt}m · 低压${weather?.precip?.label || '风雪'}`
      : phase === 'warning'
        ? `${alt}m · 气压骤降`
        : `${alt}m · 气压平稳`;
    setText(baroEl, baroText);
    if (baroEl) baroEl.dataset.phase = phase;

    // 3. 偏航条
    const warnEl = $('handheldOffRoute');
    if (warnEl) {
      if (offRouteActive) {
        warnEl.hidden = false;
        setText(warnEl, `偏离主轨 ${distM}m · ${relativeCutbackText(pos, proj, yaw)}`);
      } else {
        warnEl.hidden = true;
      }
    }

    // 4. 决策底栏：最近营地、前方水源、总进度
    const pace = (run.derived?.pace || MODES[mode]?.pace || MODES.trek.pace) * (run.derived?.tier?.speedMul ?? 1);
    const campList = nearestCampCandidates({ x: pos.x, z: pos.z, mode }, pace, mode);
    const nextCamp = campList[0];
    if (nextCamp) {
      const minsEst = nextCamp.seconds >= 60
        ? `约 ${Math.max(1, Math.round(nextCamp.seconds / 60))} 分`
        : `约 ${nextCamp.seconds} 秒`;
      setText($('handheldCamp'), `${nextCamp.name} · ${formatDistMeters(nextCamp.distanceM)}`);
      setText($('handheldCampSub'), minsEst);
    } else {
      setText($('handheldCamp'), '—');
      setText($('handheldCampSub'), '');
    }

    const nearWaters = nearestWaterSources(pos, run.room?.seed ?? 1, run.waterUsed || {}, 6);
    const usableWater = nearWaters.find((w) => !w.dry && w.remainingHalf > 0) || nearWaters[0];
    if (usableWater) {
      setText($('handheldWater'), `${usableWater.name} · ${formatDistMeters(usableWater.distanceM)}`);
      const status = usableWater.dry ? '已枯竭' : !usableWater.remainingHalf ? '已取尽' : usableWater.kind === 'snow' ? '雪源(需炉气)' : `余 ${usableWater.remainingHalf} 次`;
      setText($('handheldWaterSub'), status);
    }

    const kmDone = ((run._mileage || 0) * ROUTE_KM).toFixed(1);
    const stageName = STAGES[stage] || '入山';
    const nextGoal = goal(run.progress);
    const goalDist = nextGoal ? formatDistMeters(Math.round(distance(pos, nextGoal) * ALT_SCALE)) : '';
    setText($('handheldProgress'), `${stageName} · ${kmDone} / ${ROUTE_KM.toFixed(1)} km${nextGoal ? ` · 下一里程碑 ${nextGoal.name} (${goalDist})` : ''}`);

    // 5. 绘制局部等高线轨迹屏
    drawMapCanvas({ run, pos, yaw, simSec, trail, remotes, mode, phase });
    return { offRoute: offRouteActive, distM };
  }

  function drawMapCanvas({ run, pos, yaw, simSec, trail, remotes, mode, phase }) {
    const cv = canvas();
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = cv.clientWidth || 228;
    const cssH = cv.clientHeight || 168;
    const W = Math.round(cssW * dpr);
    const H = Math.round(cssH * dpr);
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 实体户外机半反半透冷灰 LCD 底色
    ctx.fillStyle = '#bcc5b8';
    ctx.fillRect(0, 0, cssW, cssH);

    const scale = SCALES[zoomIdx];
    const cx = cssW / 2;
    const cy = cssH * 0.56;
    const rot = headingUp ? (yaw - Math.PI) : 0;

    // 极境暴风雪下模拟真实高寒 GPS 定位飘移（只影响显示光点，不改动实际坐标）
    const driftActive = mode === 'extreme' && phase === 'storm';
    const driftRadiusUnits = driftActive ? 4.2 : 0;
    const driftX = driftActive ? Math.sin(simSec * 0.41) * 2.8 + Math.cos(simSec * 0.19) * 1.4 : 0;
    const driftZ = driftActive ? Math.cos(simSec * 0.37) * 2.8 - Math.sin(simSec * 0.23) * 1.4 : 0;
    const shownX = pos.x + driftX;
    const shownZ = pos.z + driftZ;

    ctx.save();
    ctx.translate(cx, cy);
    if (rot) ctx.rotate(rot);

    // 地形底图（单色高对比炭灰渲染）
    const img = ensureRelief();
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = 0.34;
      ctx.filter = 'grayscale(100%) contrast(135%)';
      const mapLeft = (-WORLD_W / 2 - shownX) * scale;
      const mapTop = (-WORLD_D / 2 - shownZ) * scale;
      ctx.drawImage(img, mapLeft, mapTop, WORLD_W * scale, WORLD_D * scale);
      ctx.restore();
    }

    const toLocal = (wx, wz) => [(wx - shownX) * scale, (wz - shownZ) * scale];
    const maxRange = (Math.hypot(cssW, cssH) / scale) * 0.65 + 40;

    // 支路（深岩灰虚线）
    ctx.save();
    ctx.strokeStyle = '#38505e';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    for (const b of branches) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < b.line.length; i += 2) {
        const pt = b.line[i];
        if (Math.abs(pt[0] - shownX) > maxRange || Math.abs(pt[2] - shownZ) > maxRange) {
          started = false;
          continue;
        }
        const [lx, ly] = toLocal(pt[0], pt[2]);
        if (!started) { ctx.moveTo(lx, ly); started = true; }
        else ctx.lineTo(lx, ly);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 主线预设轨迹（白底红线，清晰耐看）
    const drawRoute = (stroke, width) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < ROUTE_SAMPLES.length; i += 2) {
        const pt = ROUTE_SAMPLES[i];
        if (Math.abs(pt[0] - shownX) > maxRange || Math.abs(pt[2] - shownZ) > maxRange) {
          started = false;
          continue;
        }
        const [lx, ly] = toLocal(pt[0], pt[2]);
        if (!started) { ctx.moveTo(lx, ly); started = true; }
        else ctx.lineTo(lx, ly);
      }
      ctx.stroke();
    };
    drawRoute('rgba(242,245,247,0.5)', 4.2);
    drawRoute('#141a16', 2.4);

    // 个人已走实迹（猩红实迹）
    if (trail.length > 1) {
      ctx.strokeStyle = '#c23428';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      let started = false;
      for (const pt of trail) {
        if (Math.abs(pt[0] - shownX) > maxRange || Math.abs(pt[1] - shownZ) > maxRange) {
          started = false;
          continue;
        }
        const [lx, ly] = toLocal(pt[0], pt[1]);
        if (!started) { ctx.moveTo(lx, ly); started = true; }
        else ctx.lineTo(lx, ly);
      }
      ctx.stroke();
    }

    // 局部营地、水源、标点、队友（标签反旋转保持正向易读）
    const drawPin = (wx, wz, color, label, radius = 3.2) => {
      if (Math.abs(wx - shownX) > maxRange || Math.abs(wz - shownZ) > maxRange) return;
      const [lx, ly] = toLocal(wx, wz);
      ctx.save();
      ctx.translate(lx, ly);
      if (rot) ctx.rotate(-rot);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#091412';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (label) {
        ctx.font = '600 9.5px "PingFang SC", sans-serif';
        ctx.fillStyle = 'rgba(8,18,16,0.78)';
        const tw = ctx.measureText(label).width;
        ctx.fillRect(5, -6, tw + 6, 12);
        ctx.fillStyle = color;
        ctx.fillText(label, 8, 3);
      }
      ctx.restore();
    };

    for (const w of run.waterSources || []) {
      const col = w.dry || !w.remainingHalf ? '#778a88' : '#75d8ff';
      drawPin(w.x, w.z, col, w.name.replace(/营地|浅泉|蓄水桶|水槽/, ''), 2.8);
    }
    for (const c of camps) {
      drawPin(c.x, c.z, '#f7cb6b', c.name, 3.6);
    }
    for (const mk of run.marks || []) {
      const col = mk.kind === 'danger' ? '#ff9480' : mk.kind === 'water' ? '#7fdcff' : '#ffe1a8';
      drawPin(mk.x, mk.z, col, mk.label || (mk.kind === 'danger' ? '危险' : mk.kind === 'water' ? '水源' : '集合'), 3.4);
    }
    for (const [, r] of remotes) {
      if (r.isBot || !r.t || r.t.stage === 'shopping' || r.t.outcome) continue;
      const isMate = !!(run.team && r.t.team === run.team);
      drawPin(r.t.x, r.t.z, r.t.down ? '#ff5f5f' : isMate ? '#ffbe6b' : '#7fdcff', r.t.name, isMate ? 3.8 : 3.0);
    }

    ctx.restore();

    // 本人定位箭头 + 朝向扇形 + 精度圈（固定绘制在屏幕中心 cx, cy）
    ctx.save();
    ctx.translate(cx, cy);
    const arrowRot = headingUp ? 0 : (Math.PI - yaw);
    ctx.rotate(arrowRot);

    // 定位精度光环
    const haloR = driftActive ? clamp(driftRadiusUnits * scale * 2.2, 12, 26) : 11;
    ctx.fillStyle = driftActive ? 'rgba(255, 198, 108, 0.16)' : 'rgba(126, 232, 196, 0.14)';
    ctx.strokeStyle = driftActive ? 'rgba(255, 198, 108, 0.55)' : 'rgba(126, 232, 196, 0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, haloR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 朝向扇形
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 22, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
    ctx.closePath();
    ctx.fill();

    // 白色方向箭头
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0c1715';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -7.5);
    ctx.lineTo(5.5, 5.5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5.5, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 指北针小标（左上）与比例尺（左下）
    ctx.save();
    ctx.translate(18, 18);
    ctx.rotate(rot);
    ctx.fillStyle = '#ff9d8f';
    ctx.font = '700 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, -5);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.lineTo(0, 8);
    ctx.stroke();
    ctx.restore();

    const barMeters = zoomIdx === 0 ? 200 : 400;
    const barPx = (barMeters / ALT_SCALE) * scale;
    ctx.fillStyle = 'rgba(8, 18, 16, 0.72)';
    ctx.fillRect(8, cssH - 22, barPx + 36, 15);
    ctx.strokeStyle = '#cde6dc';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(13, cssH - 12);
    ctx.lineTo(13 + barPx, cssH - 12);
    ctx.stroke();
    ctx.fillStyle = '#d8ece4';
    ctx.font = '10px sans-serif';
    ctx.fillText(`${barMeters}m`, 17 + barPx, cssH - 9);

    if (driftActive) {
      ctx.fillStyle = 'rgba(78, 52, 16, 0.82)';
      ctx.fillRect(cssW - 92, 6, 86, 16);
      ctx.fillStyle = '#ffd996';
      ctx.font = '10px sans-serif';
      ctx.fillText('暴雪漂移 ±35m', cssW - 88, 17);
    }
  }

  return { setOpen, toggle, isOpen, update, reset };
}
