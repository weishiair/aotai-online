// 营地选址、帐篷损耗与帐内动作参数。预览与提交复核共用 evaluateCamp()。
import { BRIDGE, bridgeUV, heightAt, lakeShoreDistance } from './height.js';
import { camps, distance, project } from './progress.js';
import {
  byId, branches, ROUTE_SAMPLES, branchDistanceAt, branchPaceFactor, ALT_SCALE, worldYToAlt,
  DESCENT_START, DESCENT_END, RIDGE_START, RIDGE_END,
} from './mountain.js';
import { MODES } from './catalog.js';
import { heatRate } from './needs.js';
import { gradient, slopeFactor, trekTerrainFactor } from './movement.js';
import { roughFooting } from './mobility.js';
import { sampleV13 } from './weather.js';

// 高山帐最远的风绳地钉距中心约 5.2 游戏米，按两顶帐篷任意朝向留出间距。
export const TENT_RADIUS = 5.5 / ALT_SCALE;
export const BUILD_SECONDS = 6;
export const ASSIST_BUILD_SECONDS = 3;
export const STOVE_TASKS = ['cook', 'warm', 'melt', 'dry'];
export const WARM_GAIN = 1.5;

export function slopeAt(x, z) {
  const gx = (heightAt(x + 1.2, z) - heightAt(x - 1.2, z)) / 2.4;
  const gz = (heightAt(x, z + 1.2) - heightAt(x, z - 1.2)) / 2.4;
  return { gx, gz, grade: Math.hypot(gx, gz) };
}

export function isLakeWater(x, z) {
  return lakeShoreDistance(x, z) < .3;
}

const CAMP_LABEL = '旧营地';
const SHELTER_THRESHOLD = .68;
export function terrainLabel(p, weather) {
  const { x, z } = p;
  const alt = worldYToAlt(heightAt(x, z));
  const sl = slopeAt(x, z);
  const camp = camps.find((c) => distance(c, p) < 40);
  const trail = project(p);
  if (isLakeWater(x, z)) return { label: '水面', status: 'blocked', reason: '湖面与近岸浅水不能搭帐', slope: sl, alt, camp };
  if (distance(p,BRIDGE)<17) {
    const {v}=bridgeUV(p.x,p.z);
    if (Math.abs(v)<11.5)
      return { label: '溪谷木桥', status:'blocked', reason:'桥面与溪床不能搭帐，请到岸上空地', slope:sl, alt, camp };
  }
  if (distance(p,byId.exit)<14)
    return { label: '值守站', status:'blocked', reason:'站内请留出通道，可在站外扎营', slope:sl, alt, camp };
  if (camp) return { label: CAMP_LABEL, status: 'ok', reason: '地面平整，有遮蔽', slope: sl, alt, camp };
  if (trail.s > DESCENT_START + 18 && trail.s < DESCENT_END - 35 && trail.dist < 70 && !trail.branch)
    return { label: '松散碎石', status: 'blocked', reason: '归途短坡有落石，去林侧绕道或放羊寺休整', slope: sl, alt, camp };
  if (Math.abs(trail.s - byId.scree.s) <= 102 && trail.dist < 135)
    return { label: '松散碎石', status: 'blocked', reason: '九重石海碎石带禁止搭帐', slope: sl, alt, camp };
  if (trail.s > RIDGE_START && trail.s < RIDGE_END && trail.branch && trail.dist < 16 && sl.grade < 1.05)
    return { label: '背风山坳', status: 'ok', reason: '白石支路背风石坳', slope: sl, alt, camp };
  if (trail.branchId === 'slope' && trail.dist < 12 && sl.grade < 0.78)
    return { label: '背风山坳', status: 'ok', reason: '林侧绕道挡风', slope: sl, alt, camp };
  if (sl.grade > 0.62) return { label: '陡坡', status: 'blocked', reason: `坡度过陡（${(sl.grade * 100).toFixed(0)}%）`, slope: sl, alt, camp };
  if (trail.dist < 5 && sl.grade < 0.60 && alt < 2930)
    return { label: '林间空地', status: 'ok', reason: '林间缓坡空地', slope: sl, alt, camp };
  const sheltered = weather?.wind ? weather.wind.shelter > SHELTER_THRESHOLD : heightAt(x - 7, z - 3) - heightAt(x, z) > 1.8;
  if (sheltered && sl.grade < 0.48) return { label: '背风山坳', status: 'ok', reason: '地形挡风', slope: sl, alt, camp };
  if (alt < 2930 && sl.grade < 0.42) return { label: '林间空地', status: 'ok', reason: '林带内相对平整', slope: sl, alt, camp };
  if (alt >= 2930 || trail.dist < 55)
    return { label: '暴露山脊', status: 'risk', reason: '暴露山脊风雪强，需二次确认', slope: sl, alt, camp };
  if (sl.grade < 0.45) return { label: '林间空地', status: 'ok', reason: '背风缓地', slope: sl, alt, camp };
  return { label: '陡坡', status: 'blocked', reason: '坡面不稳且缺少遮蔽', slope: sl, alt, camp };
}

export function wearPerSecond(tentId, stormIntensity, label, weather, mode) {
  if (weather?.wind) stormIntensity = Math.min(1, Math.max(stormIntensity*.78, (weather.wind.gust-6)/15));
  // 晴天/静风几乎无损耗；强风暴露下普通帐每 30 秒约 15、高山帐约 7.5，受庇护显著减损。
  const intensity = stormIntensity <= 0.08 ? 0.02 : stormIntensity <= 0.35 ? 0.28 : stormIntensity;
  const base = (tentId === 'alpineTent' ? 7.5 : 15) / 30;
  const shelterMul = label === CAMP_LABEL ? 0.06 : label === '背风山坳' ? 0.14 : label === '林间空地' ? 0.22 : 1;
  return base * intensity * shelterMul * (MODES[mode]?.tentWear ?? 1);
}

// Project stationary wear in the same 250 ms intervals as Room.advanceTents.
// A later change of weather or tent repair can change this forecast.
export function tentForecast(tent, front, simSec, duration, site = terrainLabel(tent, sampleV13(front, simSec, tent)).label) {
  // Only the wind-dependent shelter test can change for a stationary tent.
  const open = terrainLabel(tent, {wind:{shelter:0}}).label;
  const lee = terrainLabel(tent, {wind:{shelter:1}}).label;
  let wear = 0;
  for (let step = 1; step <= Math.ceil(duration * 4); step++) {
    const seconds = Math.min(step / 4, duration);
    const wx = sampleV13(front, simSec + seconds, tent);
    const exposure = wx.wind ? (wx.wind.shelter > SHELTER_THRESHOLD ? lee : open) : site;
    wear += wearPerSecond(tent.tentId, wx.intensity, exposure, wx, front.mode) * (seconds - (step-1)/4);
    if (wear >= tent.durability - 1e-8) return { left:0, breakSec:Math.ceil(seconds), site };
  }
  return { left:Math.ceil(tent.durability-wear-1e-8), breakSec:null, site };
}

// 每条路只在首次使用时采样。累计常速下的等效路程，分别计算正走和折返。
const trekCosts = new Map();
export function trekTravelCost(from, to, branch = null) {
  if (from === to) return 0;
  const line = branch?.line ?? ROUTE_SAMPLES;
  let costs = trekCosts.get(line);
  if (!costs) {
    costs = [new Float64Array(line.length), new Float64Array(line.length)];
    const branchFactor = branchPaceFactor(branch?.id, 'trek');
    for (let i = 1; i < line.length; i++) {
      const [x,,z,s] = line[i-1], [endX,,endZ,endS] = line[i];
      const length = Math.hypot(endX-x, endZ-z);
      const trail = { s: (s+endS)/2 };
      const rough = !branch && roughFooting(trail);
      const {grade} = gradient(heightAt, (x+endX)/2, (z+endZ)/2);
      const rise = heightAt(endX,endZ) - heightAt(x,z);
      for (const direction of [0,1]) {
        const slope = (direction ? -rise : rise) / (length || 1);
        const speed = slopeFactor(slope, 'trek') * trekTerrainFactor(trail, grade, slope, rough)
          * branchFactor * (rough ? .89 : 1);
        costs[direction][i] = costs[direction][i-1] + length/speed;
      }
    }
    trekCosts.set(line, costs);
  }
  const cost = costs[from > to ? 1 : 0];
  function at(s) {
    let lo = 0, hi = line.length - 1;
    while (hi-lo > 1) {
      const mid = (lo+hi) >> 1;
      if (line[mid][3] < s) lo = mid;
      else hi = mid;
    }
    const fraction = (s-line[lo][3]) / (line[hi][3]-line[lo][3] || 1);
    return cost[lo] + (cost[hi]-cost[lo]) * Math.max(0, Math.min(1, fraction));
  }
  return Math.abs(at(to) - at(from));
}

export function nearestCampCandidates(p, pace, mode = p.mode) {
  const trail = project(p);
  const branch = branches.find(b => b.id === trail.branchId);
  const walked = branch ? branchDistanceAt(branch, trail.s) : 0;
  const factor = branch ? branchPaceFactor(branch.id, mode) : 1;
  return camps.map(c => {
    // 沿线营地都在岔路区间外。先回到脚下的路，经对应端点接回主线。
    let junction = trail.s, branchUnits = 0;
    if (branch) {
      const back = c.s <= branch.start;
      junction = back ? branch.start : branch.end;
      branchUnits = back ? walked : branch.length - walked;
    }
    const regularUnits = trail.dist + Math.abs(c.s - junction);
    const cost = mode === 'trek'
      ? trail.dist + trekTravelCost(trail.s, junction, branch) + trekTravelCost(junction, c.s)
      : regularUnits + branchUnits / factor;
    return {
      name: c.name, x: c.x, z: c.z,
      distanceM: Math.round((regularUnits + branchUnits) * ALT_SCALE),
      seconds: Math.ceil(cost / Math.max(0.4, pace)),
    };
  }).sort((a, b) => mode === 'trek'
    ? a.distanceM - b.distanceM
    : a.seconds - b.seconds || a.distanceM - b.distanceM).slice(0, 3);
}

// 正式预览与提交都用这个函数。occupancy 包含现有帐篷与正在搭建的占位。
export function evaluateCamp(p, room, { x = p.x, z = p.z } = {}) {
  const pos = { x, z };
  const weather = room?.weatherAt?.(pos);
  const label = terrainLabel(pos, weather);
  const corners = [[-TENT_RADIUS, -TENT_RADIUS], [TENT_RADIUS, -TENT_RADIUS], [-TENT_RADIUS, TENT_RADIUS], [TENT_RADIUS, TENT_RADIUS]];
  let minY = Infinity, maxY = -Infinity, sumY = 0, cornerBlocked = '';
  for (const [dx, dz] of corners) {
    const cx = x + dx, cz = z + dz;
    const y = heightAt(cx, cz);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y); sumY += y;
    if (isLakeWater(cx, cz)) cornerBlocked = '帐篷四角触及水面';
  }
  const centerY = heightAt(x, z);
  const baseY = (sumY / 4 + centerY * 2) / 6;
  // 帐篷有效坡度：四角高差相对于帐篷跨度的比值，与局部坡度取较缓的帐篷面斜率
  const spreadGrade = (maxY - minY) / (TENT_RADIUS * 2);
  const effGrade = Math.min(label.slope.grade, Math.max(spreadGrade * 1.2, (Math.abs(heightAt(x + TENT_RADIUS, z) - heightAt(x - TENT_RADIUS, z)) + Math.abs(heightAt(x, z + TENT_RADIUS) - heightAt(x, z - TENT_RADIUS))) / (4 * TENT_RADIUS)));

  let blockReason = '';
  if (label.status === 'blocked') blockReason = label.reason;
  else if (cornerBlocked) blockReason = cornerBlocked;
  else if (spreadGrade > (label.label === CAMP_LABEL || label.label === '背风山坳' ? 1.58 : 0.97)) blockReason = `四角高差 ${((maxY - minY) * ALT_SCALE).toFixed(0)} 游戏米过大`;
  else if (effGrade > (label.label === CAMP_LABEL ? 0.75 : 0.62) && label.status !== 'ok') blockReason = `地面坡度过陡（坡度 ${(effGrade * 100).toFixed(0)}%）`;

  for (const occ of room?.occupancy?.() || []) {
    if (occ.ownerId === p.id && occ.reservation) continue;
    const gap = TENT_RADIUS * 2 - distance(occ, pos);
    if (gap > 0) {
      const obstacle = occ.reservation ? '搭建中的帐篷' : '已有帐篷';
      blockReason ||= `与${obstacle}重叠，请向远离它的方向再走 ${Math.ceil(gap * ALT_SCALE)} 游戏米`;
      break;
    }
  }

  const storm = weather?.intensity ?? room?.weatherIntensity?.(pos) ?? 0;
  const tentId = p.derived?.tentId || 'tent';
  const wear30 = +(wearPerSecond(tentId, storm, label.label, weather, p.mode) * 30).toFixed(1);
  const alt = worldYToAlt(centerY);
  const heat = p.needs && !blockReason ? heatRate(p, {
    storm, alt, weather, night:room?.dayAt?.().isNight, simSec:room?.simSec, inTent:true, tentType:tentId,
  }) : 0;
  const tempTrend = blockReason ? '无法在此搭帐' : heat > .0004 ? '回暖' : heat < -.0004 ? '降温' : '平稳';
  const pace = (p.derived?.pace || MODES[p.mode]?.pace || 2.7) * (p.derived?.tier?.speedMul ?? 1);
  return {
    status: blockReason ? 'blocked' : label.status,
    label: label.label,
    reasons: blockReason ? [blockReason] : [label.reason, ...(label.status === 'risk' ? ['暴露处风雪损耗更快，低温时需警惕'] : [])],
    x, z, slopePct: Math.round(effGrade * 100),
    alt, tempTrend, heatPerMinute: +(heat*60).toFixed(2),
    wearPer30: wear30, stormWearPer30:+(wearPerSecond(tentId, 1, label.label, null, p.mode)*30).toFixed(1),
    candidates: nearestCampCandidates(pos, pace, p.mode),
    weather: room ? { phase: weather?.phase, intensity: storm } : null,
  };
}

export function buildDuration(assistCount = 0) {
  return assistCount > 0 ? ASSIST_BUILD_SECONDS : BUILD_SECONDS;
}

// 帐内动作耗时按模拟秒；1 游戏小时 = dayLen / 24 模拟秒。
export function sleepSimSeconds(hours, modeId) {
  const dayLen = MODES[modeId]?.dayLen || 1080;
  return Math.round(hours * dayLen / 24);
}

export function taskDuration(kind, modeId, params = {}) {
  if (kind === 'sleep') return sleepSimSeconds(params.hours, modeId);
  return { cook: 30, warm: 30, melt: 45, dry: 60, treat: 25, repair: 35, build: BUILD_SECONDS, rescuePull: 3 }[kind] || 0;
}

export function taskPreview(kind, p, params = {}) {
  const mode = MODES[p.mode];
  const common = { kind, durationSec: taskDuration(kind, p.mode, params), costs: [], requires: [] };
  if (kind === 'cook') {
    common.costs = ['压缩食品 ×1', '燃气 ×1'];
    common.requires = ['炉具', '在帐篷内', '受益者未处于热食回温'];
  } else if (kind === 'melt') {
    common.costs = ['燃气 ×1'];
    common.requires = ['炉具', '雪源或雪天', '可容纳的水瓶'];
  } else if (kind === 'dry' || kind === 'warm') {
    common.costs = ['燃气 ×1']; common.requires = ['炉具', '在帐篷内'];
    if (kind === 'warm') common.requires.push('体温低于 37°C');
  } else if (kind === 'treat') {
    common.costs = ['急救包 ×1']; common.requires = ['存在未处理伤势'];
  } else if (kind === 'repair') {
    common.costs = ['维修包 ×1']; common.requires = ['耐久低于 100 的可修装备'];
  } else if (kind === 'sleep') {
    common.costs = ['持续消耗食水'];
    common.requires = [`睡眠 ${params.hours || 1} 游戏小时`, '睡袋按实际装备生效'];
    common.durationSec = sleepSimSeconds(params.hours || 1, p.mode);
  }
  return common;
}
