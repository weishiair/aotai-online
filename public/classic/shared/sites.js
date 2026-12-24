// 虚构水源、营地应急物资和场景锚点。只读路线投影，不依赖渲染画质。
import { WAYPOINTS, routePointByDist, RIDGE_START, RIDGE_END, ROUTE_LENGTH, ALT_SCALE, worldYToAlt } from './mountain.js';
import { camps, distance, project, fork, marks } from './progress.js';
import { MODES } from './catalog.js';

function near(s, dx = 0, dz = 0) {
  const p = routePointByDist(s);
  return { x: +(p.x + dx).toFixed(2), z: +(p.z + dz).toFixed(2), s: +s.toFixed(1) };
}
function hash(seed, str) {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13;
  return h >>> 0;
}

// 每处水源：半单位容量、枯竭概率、雪源条件与替代点说明。
export const WATER_SOURCES = [
  { id: 'w-2900', name: '2900营地泉眼', kind: 'spring', ...near(marks[1], 9, 7), capacityHalf: 6, dryChance: 0.16, snow: false, next: '梁下背风泉' },
  { id: 'w-liang', name: '梁下背风泉', kind: 'spring', ...near(1500, -10, 9), capacityHalf: 4, dryChance: 0.22, snow: true, next: '小石河' },
  { id: 'w-xiao', name: '小石河溪水', kind: 'spring', ...near(marks[5], 7, 8), capacityHalf: 8, dryChance: 0.08, snow: false, next: '西塬古井' },
  { id: 'w-yao', name: '药王庙旧水痕', kind: 'spring', ...near(marks[6] + 36, -8, 8), capacityHalf: 2, dryChance: 0.48, snow: false, next: '西塬古井' },
  { id: 'w-xi', name: '西塬古井', kind: 'spring', ...near(marks[7], -9, 8), capacityHalf: 6, dryChance: 0.12, snow: false, next: '东塬蓄水桶' },
  { id: 'w-dong', name: '东塬蓄水桶', kind: 'spring', ...near(marks[8], 8, -7), capacityHalf: 6, dryChance: 0.10, snow: false, next: '石海雪窝' },
  { id: 'w-snow', name: '石海背阴雪窝', kind: 'snow', ...near(4520, -11, 9), capacityHalf: 8, dryChance: 0, snow: true, next: '大爷海（终点）' },
];
export const WATER_BY_ID = Object.fromEntries(WATER_SOURCES.map((w) => [w.id, w]));

export function waterIsDry(source, seed) {
  if (!source || source.kind === 'snow' || !source.dryChance) return false;
  // 保护重点段：同一段两处泉眼不会同时枯竭（至少保留一个替代机会）。
  if (source.id === 'w-2900' && (hash(seed, 'pair-west') % 2) === 0) return false;
  if (source.id === 'w-liang' && (hash(seed, 'pair-west') % 2) === 1) return false;
  return hash(seed, source.id) % 100 < source.dryChance * 100;
}

export function waterView(source, seed, usedHalf = 0) {
  const dry = waterIsDry(source, seed);
  const remaining = dry ? 0 : Math.max(0, source.capacityHalf - usedHalf);
  return {
    ...source, dry, remainingHalf: remaining, capacityHalf: source.capacityHalf,
    condition: dry ? '枯竭' : source.kind === 'snow' ? '雪源 · 需炉具融雪' : '可取水',
  };
}

export function nearestWaterSources(p, seed, used = {}, max = 4) {
  return WATER_SOURCES.map((w) => ({ ...waterView(w, seed, used[w.id] || 0), distanceM: Math.round(distance(w, p) * ALT_SCALE) }))
    .sort((a, b) => distance(a, p) - distance(b, p)).slice(0, max);
}

export function campSupplyCapacity(modeId, campIndex) {
  return (MODES[modeId]?.campSupplies || {})[campIndex] || 0;
}
export function campSupplyList(modeId) {
  const mode = MODES[modeId] || MODES.trek;
  return Object.entries(mode.campSupplies || {}).map(([i, qty]) => ({ campIndex: Number(i), campName: WAYPOINTS[i].name, qty, item: 'food' }));
}

// 场景叙事锚点：固定 s 与侧向偏移；避开营地中心，便于落脚与绕行。
export const STORY_NODES = [
  { id: 'companion-tent', story: 'companion', order: 0, title: '岔口外的裂帐', s: RIDGE_START - 26, dx: -8, dz: 8, kind: 'tornTent', text: '一顶撕裂的旧帐篷压在雪里。日记从晴天写到同伴离开，最后一行是：我去背风石边找他。' },
  { id: 'companion-glove', story: 'companion', order: 1, title: '背风石边的旧手套', s: RIDGE_START + 110, dx: 0, dz: 0, kind: 'figure', branch: true, text: '白石支路的背风石边，一只旧手套和覆雪的身影与日记描述一致。没有身份，只有一段没走完的路。' },
  { id: 'lamp-shell', story: 'lamp', order: 0, title: '林带的备用灯壳', s: 1480, dx: 9, dz: -6, kind: 'lampShell', text: '林带里有一只备用灯壳和残缺的合照。灯壳内侧刻着：下一段夜路，替我把灯留着。' },
  { id: 'lamp-gap', story: 'lamp', order: 1, title: '石海岩缝后的反光', s: 4720, dx: 10, dz: -6, kind: 'figureLamp', text: '九重石海岩缝后，头灯照出一小片反光带。相片的另一半就在旁边，故事在这里补完整。' },
  { id: 'promise-cloth', story: 'promise', order: 0, title: '挂在树上的旧布条', s: marks[5] + 70, dx: 9, dz: 7, kind: 'cloth', text: '营地留言板上夹着褪色纸片，树梢挂着旧布条：约好在下一站见，谁先到就留一块石头。' },
  { id: 'promise-backpack', story: 'promise', order: 1, title: '高处旧背包旁', s: 4560, dx: -11, dz: 8, kind: 'figureSit', text: '高处的旧背包旁，一位坐姿遇难者面向来路。背包侧袋里有一张写着“下一站”的车票。' },
  { id: 'promise-stone', story: 'promise', order: 2, title: '更远的纪念石', s: 4780, dx: 8, dz: -8, kind: 'memorialStone', text: '更远的避风处垒着一小堆纪念石，上面压着同伴留下的布条：我先下山报信了。' },
];
for (const n of STORY_NODES) {
  if (n.branch) {
    const i = Math.max(0, Math.min(fork.length - 1, Math.round(((n.s - RIDGE_START) / (RIDGE_END - RIDGE_START)) * (fork.length - 1))));
    n.x = fork[i][0]; n.z = fork[i][2];
  } else {
    const p = near(n.s, n.dx, n.dz); n.x = p.x; n.z = p.z;
  }
  n.y = null;
  n.groundOffset = 0;
}
export const STORY_NODE_BY_ID = Object.fromEntries(STORY_NODES.map((n) => [n.id, n]));
export const STORIES = {
  companion: { id: 'companion', title: '没有回来的同伴', nodes: ['companion-tent', 'companion-glove'], summary: '岔口外的裂帐与背风石边的旧手套，指向同一段没有回来的路。' },
  lamp: { id: 'lamp', title: '还亮着的灯', nodes: ['lamp-shell', 'lamp-gap'], summary: '灯壳与残缺合照，在石海岩缝后补成完整的一页。' },
  promise: { id: 'promise', title: '约好在下一站见', nodes: ['promise-cloth', 'promise-backpack', 'promise-stone'], summary: '布条、旧背包与纪念石，顺序颠倒也能读懂同一个约定。' },
};

// 6 处以上环境痕迹，不产生奖励，不随天气清除。
export const ENV_TRACES = [
  { id: 'trace-footprints', kind: 'brokenFootprints', s: 350, dx: 3, dz: 3, label: '中断的旧脚印' },
  { id: 'trace-glove', kind: 'droppedGlove', s: 1030, dx: -5, dz: 4, label: '遗落的旧手套' },
  { id: 'trace-ribbon', kind: 'markerRibbon', s: marks[4] + 40, dx: 4, dz: 3, label: '褪色路标布条' },
  { id: 'trace-canister', kind: 'droppedCanister', s: 2680, dx: -4, dz: 5, label: '空燃气罐' },
  { id: 'trace-stone', kind: 'smallCairn', s: 3370, dx: 6, dz: -4, label: '无字纪念石' },
  { id: 'trace-pack', kind: 'buriedPack', s: 3980, dx: -5, dz: 4, label: '半埋背包' },
  { id: 'trace-ribbon2', kind: 'markerRibbon', s: 4950, dx: 4, dz: 3, label: '石海旧布条' },
  { id: 'trace-boot', kind: 'droppedBoot', s: marks[11] + 30, dx: 5, dz: -4, label: '雪里的旧鞋印' },
].map((t) => ({ ...t, ...near(t.s, t.dx, t.dz), groundOffset: 0 }));

export function narrativeNodes() {
  return [...STORY_NODES, ...ENV_TRACES.map((t) => ({ ...t, story: null, kind: t.kind, title: t.label, text: t.label }))];
}
export function nearNarrativeNode(p, range = 14) {
  let best = null, bd = range;
  for (const n of narrativeNodes()) {
    const d = distance(n, p);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

export const HAZARD_REGIONS = [
  { id: 'r-whiteout', kind: 'whiteout', name: '白毛风与迷路', s: 1320, dx: 0, dz: 0, radius: 190, warningSec: 10, activeSec: 55, cooldownSec: 260, guide: '能见度下降时停步、看地图，或跟随队友与旧足迹。' },
  { id: 'r-crosswind', kind: 'crosswind', name: '山脊横风', s: marks[4] + 65, dx: 0, dz: 0, radius: 150, warningSec: 8, activeSec: 50, cooldownSec: 210, guide: '暴露山脊横风渐强：切稳步、停步或绕走背风支路。' },
  { id: 'r-rockfall', kind: 'rockfall', name: '九重石海落石', s: 4730, dx: 0, dz: 0, radius: 82, warningSec: 9, activeSec: 7, cooldownSec: 190, guide: '石屑声与方向提示先出现：离开扫过区，或等落石通过。' },
  { id: 'r-ice', kind: 'ice', name: '背阴暗冰', s: 2260, dx: 0, dz: 0, radius: 70, warningSec: 7, activeSec: 60, cooldownSec: 230, guide: '低温湿地反光：穿防滑套、切稳步或绕行。' },
  { id: 'r-thunder', kind: 'thunder', name: '高脊雷暴', s: 5140, dx: 0, dz: 0, radius: 125, warningSec: 12, activeSec: 24, cooldownSec: 270, guide: '云层变暗、远雷出现：在警示区外等待，或暂避到背风低处。' },
  { id: 'r-snowpit', kind: 'snowpit', name: '深雪雪坑', s: 3620, dx: 0, dz: 0, radius: 44, warningSec: 6, activeSec: 80, cooldownSec: 200, guide: '深雪轮廓与塌雪声：绕开；若陷入可耗体力自救或让同伴用绳拉出。' },
].map((h) => ({ ...h, ...near(h.s, h.dx, h.dz) }));
export const HAZARD_BY_KIND = Object.fromEntries(HAZARD_REGIONS.map((h) => [h.kind, h]));

export function hazardPlan(seed, modeId) {
  const mode = MODES[modeId] || MODES.trek;
  const day = mode.dayLen;
  const plan = [];
  // 确定性时间窗：种子只改变偏移与相位，不改变可见预警时长。
  for (const h of HAZARD_REGIONS) {
    const hseed = hash(seed, h.id);
    const firstBase = h.kind === 'rockfall' ? day * 0.88 : h.kind === 'ice' ? day * 0.42 : h.kind === 'whiteout' ? day * 0.28 : h.kind === 'crosswind' ? day * 0.54 : h.kind === 'thunder' ? day * 0.96 : day * 0.68;
    const first = Math.max(120, firstBase + (hseed % Math.max(1, Math.floor(day * 0.12))) - Math.floor(day * 0.05));
    const repeats = modeId === 'roam' ? 2 : 4;
    for (let k = 0; k < repeats; k++) {
      const start = first + k * (h.activeSec + h.cooldownSec + h.warningSec + Math.floor(day * 0.34));
      plan.push({
        id: `${h.id}-${k + 1}`, kind: h.kind, regionId: h.id, name: h.name, x: h.x, z: h.z, radius: h.radius,
        start, warningSec: h.warningSec, activeSec: h.activeSec, end: start + h.warningSec + h.activeSec,
        phase: 'upcoming', guide: h.guide, seed: hseed,
      });
    }
  }
  plan.sort((a, b) => a.start - b.start);
  return plan;
}

export function hazardPhaseAt(ev, simSec) {
  if (simSec < ev.start) return 'upcoming';
  if (simSec < ev.start + ev.warningSec) return 'warning';
  if (simSec < ev.end) return 'active';
  return 'ended';
}
