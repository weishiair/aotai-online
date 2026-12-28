// 虚构水源、营地应急物资和场景锚点。只读路线投影，不依赖渲染画质。
import { byId as L, byScenicId, WAYPOINTS, headingAt, routePointByDist, RIDGE_START, RIDGE_END, ROUTE_LENGTH, ALT_SCALE, worldYToAlt } from './mountain.js';
import { camps, distance, project, fork, marks } from './progress.js';
import { heightAt } from './height.js';
import { MODES, LIMIT_G } from './catalog.js';

function near(s, dx = 0, dz = 0) {
  const p = routePointByDist(s);
  return { x: +(p.x + dx).toFixed(2), z: +(p.z + dz).toFixed(2), s: +s.toFixed(1) };
}
export function hash(seed, str) {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13;
  return h >>> 0;
}

// Use the accepted foothold as well as the local ground on both sides.
export const SUPPLY_REACH = 1.25;
export function withinReach(player, point) {
  const range=point && distance(player,point);
  if (!Number.isFinite(range) || range>SUPPLY_REACH) return false;
  const floor = heightAt(player.x, player.z), target = heightAt(point.x, point.z);
  return Math.abs(floor-target) <= .65 && Math.abs((player.y ?? floor)-target) <= .65;
}

function besideTrail(s, side) {
  const yaw = headingAt(s);
  return near(s, side*Math.cos(yaw), -side*Math.sin(yaw));
}

// 每处水源：半单位容量、枯竭概率、雪源条件与替代点说明。
export const WATER_SOURCES = [
  { id: 'w-2900', name: '2900营地泉眼', kind: 'spring', form: 'pool', ...besideTrail(L.camp2900.s + 16, -1.6), capacityHalf: 4, dryChance: 0.16, snow: false, next: '梁下背风泉' },
  { id: 'w-liang', name: '梁下背风泉', kind: 'spring', form: 'pool', ...besideTrail(L.ao.s - 48, -1.6), capacityHalf: 4, dryChance: 0.22, snow: true, next: '药王庙旧水痕' },
  { id: 'w-yao', name: '药王庙旧水痕', kind: 'spring', form: 'pool', ...besideTrail(L.shrine.s + 30, -1.6), capacityHalf: 2, dryChance: 0.48, snow: false, next: '水窝子浅泉' },
  { id: 'w-hollow', name: '水窝子浅泉', kind: 'spring', form: 'pool', ...besideTrail(L.hollow.s + 6, 1.6), capacityHalf: 4, dryChance: 0.12, snow: false, next: '2800营地溪水' },
  { id: 'w-xiao', name: '2800营地溪水', kind: 'spring', form: 'stream', ...besideTrail(L.saddle.s + 14, -1.6), capacityHalf: 6, dryChance: 0.08, snow: false, next: '塔三石泉' },
  { id: 'w-tower', name: '塔三石泉', kind: 'spring', form: 'pool', ...besideTrail(byScenicId.spring3.s, 1.6), capacityHalf: 2, dryChance: 0, snow: false, next: '西塬古井' },
  { id: 'w-xi', name: '西塬古井', kind: 'spring', form: 'well', ...besideTrail(L.west.s + 17, 1.6), capacityHalf: 4, dryChance: 0.12, snow: false, next: '石海背阴雪窝' },
  { id: 'w-snow', name: '石海背阴雪窝', kind: 'snow', form: 'snow', ...besideTrail(L.scree.s - 50, 1.6), capacityHalf: 6, dryChance: 0, snow: true, next: '东塬蓄水桶' },
  { id: 'w-dong', name: '东塬蓄水桶', kind: 'spring', form: 'barrel', ...besideTrail(L.east.s + 4, -1.6), capacityHalf: 4, dryChance: 0.10, snow: false, next: '大爷海雪窝' },
  { id: 'w-lake', name: '大爷海雪窝', kind: 'snow', form: 'snow', ...besideTrail(L.lake.s - 2, -1.6), capacityHalf: 4, dryChance: 0, snow: true, next: '放羊寺水槽' },
  { id: 'w-house', name: '放羊寺水槽', kind: 'spring', form: 'trough', ...besideTrail(L.shelter.s, -1.6), capacityHalf: 4, dryChance: .18, snow: false, next: '林间山泉' },
  { id: 'w-spring', name: '林间山泉', kind: 'spring', form: 'pool', ...besideTrail(L.rest.s - 9, 1.6), capacityHalf: 4, dryChance: 0, snow: false, next: '溪谷木桥' },
  { id: 'w-brook', name: '溪谷木桥', kind: 'spring', form: 'stream', ...besideTrail(L.brook.s - 12, -1.6), capacityHalf: 4, dryChance: 0, snow: false, next: '山脚值守站' },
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
    condition: dry ? '枯竭' : !remaining ? '已取尽' : source.kind === 'snow' ? '雪源 · 每 1 格燃气换 2 次饮水' : '可取水',
  };
}

// Snapshot and Room use the same offer. One snow operation always fills two servings.
export function waterOffer(view, gear) {
  const snow = view.kind === 'snow';
  const amount = snow ? 2 : 1;
  let reason;
  if (view.dry) reason = '水源已枯竭';
  else if (view.remainingHalf < amount) reason = '本局已取尽';
  else if (snow && !gear.stove) reason = '融雪需要炉具';
  else if (snow && !gear.fuelUnits) reason = '融雪需要 1 格燃气';
  else if (!gear.bottles) reason = '需要自带水瓶';
  const free = gear.bottles * 2 - gear.waterServings;
  const lift = Math.floor((LIMIT_G - gear.massG) / 500);
  if (!reason && free < amount) reason = snow ? '融雪需要两次饮水的空瓶容量' : '水瓶已满';
  if (!reason && lift < amount) reason = '背包负重空间不足';
  return { servings: reason ? 0 : snow ? 2 : Math.min(free,lift,view.remainingHalf), reason };
}

export function nearestWaterSources(p, seed, used = {}, max = 4) {
  return WATER_SOURCES.map((w) => ({ ...waterView(w, seed, used[w.id] || 0), distanceM: Math.round(distance(w, p) * ALT_SCALE) }))
    .sort((a, b) => distance(a, p) - distance(b, p)).slice(0, max);
}

export function campSupplyCapacity(modeId, campIndex) {
  return (MODES[modeId]?.campSupplies || {})[WAYPOINTS[campIndex]?.id] || 0;
}
const SUPPLY_KEEPERS = new Set(['camp2900','shelter']);
export function campSupplyList(modeId) {
  const mode = MODES[modeId] || MODES.trek;
  return Object.entries(mode.campSupplies || {}).map(([id, qty]) => ({ ...besideTrail(L[id].s, .75), campIndex: L[id].index, campId: id, campName: L[id].name, keeper: SUPPLY_KEEPERS.has(id), qty, item: 'food' }));
}

// 场景叙事锚点：固定 s 与侧向偏移；避开营地中心，便于落脚与绕行。
export const STORY_NODES = [
  { id: 'companion-tent', story: 'companion', order: 0, title: '岔口外的裂帐', s: RIDGE_START - 26, dx: -8, dz: 8, kind: 'tornTent', text: '一顶撕裂的旧帐篷压在雪里。日记从晴天写到同伴离开，最后一行是：我去背风石边找他。' },
  { id: 'companion-glove', story: 'companion', order: 1, title: '背风石边的旧手套', s: RIDGE_START + 110, dx: 0, dz: 0, kind: 'figure', branch: true, text: '白石支路的背风石边，一只旧手套和覆雪的身影与日记描述一致。没有身份，只有一段没走完的路。' },
  { id: 'lamp-shell', story: 'lamp', order: 0, title: '林带的备用灯壳', s: L.shed.s + 104, dx: 9, dz: -6, kind: 'lampShell', text: '林带里有一只备用灯壳和残缺的合照。灯壳内侧刻着：下一段夜路，替我把灯留着。' },
  { id: 'lamp-gap', story: 'lamp', order: 1, title: '石海岩缝后的反光', s: L.scree.s + 20, dx: 10, dz: -6, kind: 'figureLamp', text: '九重石海岩缝后，头灯照出一小片反光带。相片的另一半就在旁边，故事在这里补完整。' },
  { id: 'promise-cloth', story: 'promise', order: 0, title: '挂在树上的旧布条', s: L.saddle.s + 70, dx: 9, dz: 7, kind: 'cloth', text: '营地留言板上夹着褪色纸片，树梢挂着旧布条：约好在下一站见，谁先到就留一块石头。' },
  { id: 'promise-backpack', story: 'promise', order: 1, title: '高处旧背包旁', s: L.west.s + 55, dx: -11, dz: 8, kind: 'figureSit', text: '高处的旧背包旁，一位坐姿遇难者面向来路。背包侧袋里有一张写着“下一站”的车票。' },
  { id: 'promise-stone', story: 'promise', order: 2, title: '更远的纪念石', s: L.plateau.s - 72, dx: 8, dz: -8, kind: 'memorialStone', text: '更远的避风处垒着一小堆纪念石，上面压着同伴留下的布条：我先下山报信了。' },
  { id: 'home-lamp', story: 'home', order: 0, title: '熄灭的旧头灯', s: L.forest.s + 33, dx: 4, dz: -3, kind: 'lampShell', text: '林子里风小了。头灯的松紧带缠在树根上，电池仓里卷着一行小字。“看见灯了。走了半个钟头，灯还在原处。”' },
  { id: 'home-stone', story: 'home', order: 1, title: '木桥边的纪念石', s: L.brook.s - 40, dx: -3, dz: 4, kind: 'memorialStone', text: '桥头的石片上画着一扇亮着灯的窗。背面写着“后来每年落雪，我们都来桥头点灯等你”。' },
];
// 纪事只用纪念石承载。点位为游戏编排，不标示事故坐标，也不与虚构人物绑定。
export const INCIDENTS = [
  {
    id: 'record-bonsai', s: L.bonsai.s + 15, dx: 2, dz: -1,
    area: '盆景园', title: '盆景园的帐篷',
    text: '2022 年 2 月 20 日，一名女性进山。第二天，她被发现在盆景园的一顶帐篷里，已经遇难。报道刊发时，警方仍在调查，遇难原因尚未公布。',
    source: '都市快报 · 澎湃新闻转载 · 2022-02-24',
    url: 'https://www.thepaper.cn/newsDetail_forward_16832689',
  },
  {
    id: 'record-pack', s: L.ao.s - 58, dx: 4, dz: 2,
    area: '鳌山大梁', title: '大梁上的灰色背包',
    text: '2025 年 10 月，一名少年独自进山后失联。搜救队在大梁附近找到一只灰色背包。里面有一件速干衣、一个充电器、一个眼镜盒，还有叠得整整齐齐的零钱。第二轮搜救结束时，仍未找到他。',
    source: '极目新闻 · 2025-10-27',
    url: 'https://news.ifeng.com/c/8nnpTggasYV',
  },
  {
    id: 'record-ao', s: L.ao.s - 19, dx: -2, dz: 1,
    area: '新导航架西侧', title: '鳌山的五名徒步者',
    text: '2026 年 1 月 2 日，五人绕开管护站违规进入鳌山。一人自行下山，一人获救，三人遇难。7 日，搜救人员找到最后一名坠崖失联者时，已无生命体征。',
    source: '央视新闻 · 2026-01-08',
    url: 'https://news.cctv.cn/2026/01/08/ARTIX17ZhEuIaPKe8NqgkVxq260107.shtml',
  },
  {
    id: 'record-dayang', s: L.ao.s + 14, dx: 3, dz: -2,
    area: '新导航架东侧', title: '导航架旁的脚印',
    text: '2010 年 1 月 2 日，一名 48 岁的西安女驴友在穿越鳌山时脱离队伍，在导航架附近失联。搜救没有找到她。此后，太白县发布了登山管理公告。',
    source: '华商网 · 2016-05-11',
    url: 'https://news.hsw.cn/system/2016/0511/379533_2.shtml',
  },
  {
    id: 'record-2012', s: L.meadow.s - 18, dx: -2, dz: 1,
    area: '西跑马梁', title: '跑马梁南坡的风雪',
    text: '2012 年 11 月 24 日，十名驴友从鳌山南坡进山。夜里突降暴风雪，气温降到零下二十多度。回撤途中一人腿伤，队伍被困。领队下山求救，三人不幸遇难，多人冻伤。',
    source: '华商网 · 西安晚报 · 2012-11-28',
    url: 'https://news.hsw.cn/system/2012/11/28/051545957.shtml',
  },
  {
    id: 'record-muye', s: L.shrine.s + 12, dx: -3, dz: 2,
    area: '药王庙', title: '药王庙低处的营地',
    text: '2011 年 4 月，一名领队带队走到麦秸岭时病情加重。队伍下撤到药王庙附近，在一处低洼地扎营。当晚下起暴雪，他因肺水肿在营地去世。',
    source: '10100 · 2017-05-05',
    url: 'https://10100.com/article/65551100',
  },
  {
    id: 'record-shi', s: byScenicId.wheat.s + 22, dx: 2, dz: -1,
    area: '麦秸岭', title: '麦秸岭的折返',
    text: '2013 年 6 月，一名女教师与网友结伴进山。她体力不支，听从队友劝告下撤，途中遇到另一支队伍，又折返回山上。最后有人见到她的地方，在麦秸岭与水窝子之间。搜救持续了多日，未能找到她。',
    source: '华商报 · 2013-06-20',
    url: 'http://sports.sina.com.cn/outdoor/2013-06-20/10336275.shtml',
  },
  {
    id: 'record-yellow', s: L.saddle.s - 55, dx: -5, dz: 3,
    area: '2800 营地西侧', title: '黄色帐篷',
    text: '2024 年 7 月，一名青年独自进山后失联。一个多月后，一名骑行者在从 2800 营地往核桃坪的路上，看见一顶黄色帐篷，随后报警。此前也有人从帐篷旁经过。警方后来确认了遇难青年的身份。',
    source: '新京报 · 2024-09-04',
    url: 'https://news.qq.com/rain/a/20240904A04JYG00',
  },
  {
    id: 'record-zhizu', s: L.saddle.s - 22, dx: 2, dz: 1,
    area: '2800 营地', title: '2800 营地的夜',
    text: '2015 年 9 月 26 日，一名从湖北来的徒步者在穿越途中抵达 2800 营地。这里地势平坦，附近有水，许多人会在这里歇脚。那一晚，他在营地猝然离世。',
    source: '10100 · 2017-05-05',
    url: 'https://10100.com/article/65551100',
  },
  {
    id: 'record-south', s: byScenicId.south.s - 12, dx: 2, dz: 1,
    area: '南天门垭口', title: '南天门下的搜寻',
    text: '2021 年 9 月 27 日，一名徒步者腿部不适，在 2800 营地与两名同伴分开。同伴下山求援，折返时已找不到他。风雪一度中断搜救。10 月 10 日，他被发现遇难于南天门下。救援人员怀疑是失温。',
    source: '西部网 · 2021-10-13',
    url: 'http://m.cnwest.com/bwyc/a/2021/10/13/20018180.html',
  },
  {
    id: 'record-tower', s: L.notch.s + 30, dx: 2, dz: -1,
    area: '金字塔垭口', title: '六天五夜',
    text: '2025 年 9 月初，两名徒步者在山中被困。男子出现严重高原反应。同行女子守在帐篷里，陪了他一天一夜。救援队抵达时，男子已经遇难，女子获救。整场救援历时六天五夜。',
    source: '光明网 · 2025-09-10',
    url: 'https://m.gmw.cn/2025-09/10/content_1304142319.htm',
  },
  {
    id: 'record-laozhang', s: L.scree.s - 14, dx: 3, dz: 2,
    area: '九重石海', title: '九重石海的第八天',
    text: '2013 年 6 月 9 日，一名 56 岁的西安徒步者与同伴进山。途中他与队伍走散，独自前行。第八天，搜救人员在九重石海附近找到了他。他已经遇难。',
    source: '华商报 · 2017-05-07',
    url: 'https://news.qingdaonews.com/zonghe/2017-05/07/content_12030718.htm',
  },
  {
    id: 'record-laobian', s: L.east.s + 10, dx: -2, dz: 1,
    area: '东塬', title: '东塬的衣冠冢',
    text: '2008 年 6 月，一名徒步者在东塬附近决定提前下撤。临走前，他把共用的帐篷留给了队友。此后他与大家失去了联系。亲友后来在东塬山顶为他立了一座衣冠冢。',
    source: '中国青年报 · 2025-07-16',
    url: 'https://zqb.cyol.com/pc/content/202507/16/content_413710.html',
  },
  {
    id: 'record-array', s: L.array.s + 19, dx: -2, dz: -1,
    area: '万仙阵', title: '没能撑起的帐篷',
    text: '2017 年 5 月 2 日至 3 日，暴雪中一支八人队伍有三人失联。搜救人员先后在九重石海、雷公庙和跑马梁一带找到三人，其中最后一人的帐篷已展开，却没撑起来。三人均遇难，搜救人员推测与失温有关。',
    source: '新京报 · 2017-05-17',
    url: 'https://www.chinanews.com/sh/2017/05-17/8225844.shtml',
  },
  {
    id: 'record-zhangxiaoxin', s: L.lake.s + 18, dx: 4, dz: -2,
    area: '大爷海', prehistory: true, title: '南坡的探路者',
    text: '2001 年 7 月，一名 20 岁的南开大学学生在太白山南坡探路时坠崖。七名大学生的暑期旅行，最后只回去了六个人。',
    source: '人民日报 · 华商报 · 2001-08-02',
    url: 'http://edu.sina.com.cn/l/2001-08-02/13139.html',
  },
  {
    id: 'record-huazhengrong', s: L.summit.s - 12, dx: -3, dz: 2,
    area: '拔仙台前', prehistory: true, title: '石海北梁顶的日志',
    text: '2002 年 5 月，一名徒步者独自从铁甲树进山。暴风雪中，他放下背包探路，在一本黄色的小本子上写下了给父母的留言。搜救队找了五天五夜，在海拔 3600 多米的石海找到了他。他已经遇难。',
    source: '华商报 · 2002（豆瓣转帖）',
    url: 'https://m.douban.com/group/topic/76523680',
  },
  {
    id: 'record-1992', s: L.summit.s + 12, dx: 3, dz: -2,
    area: '拔仙台后', prehistory: true, title: '拔仙台南侧的两串脚印',
    text: '1992 年 5 月，八名年轻人在太白山迷路。队伍中一人坠崖遇难，另有两人决定沿原路返回。两人此后失联，搜救人员未能找到他们。',
    source: '维基百科《鳌太线》· 引《陕西日报》',
    url: 'https://zh.wikipedia.org/zh-cn/%E9%B3%8C%E5%A4%AA%E7%BA%BF',
  },
].map(record => ({
  ...record, story: null, kind: 'memorialStone',
  section: record.prehistory ? '太白山前史' : '山难纪事',
}));

export const CLUE_NODES = [...STORY_NODES, ...INCIDENTS];
for (const n of CLUE_NODES) {
  if (n.branch) {
    const i = Math.max(0, Math.min(fork.length - 1, Math.round(((n.s - RIDGE_START) / (RIDGE_END - RIDGE_START)) * (fork.length - 1))));
    n.x = fork[i][0]; n.z = fork[i][2];
  } else {
    const p = near(n.s, n.dx, n.dz); n.x = p.x; n.z = p.z;
  }
  n.y = null;
  n.groundOffset = 0;
}
export const STORY_NODE_BY_ID = Object.fromEntries(CLUE_NODES.map((n) => [n.id, n]));
export const STORIES = {
  home: { id: 'home', title: '桥头的灯', nodes: ['home-lamp', 'home-stone'], summary: '一只熄灭的头灯，一扇亮着灯的窗。还有人在等。' },
  companion: { id: 'companion', title: '没有回来的同伴', nodes: ['companion-tent', 'companion-glove'], summary: '岔口外的裂帐与背风石边的旧手套，指向同一段没有回来的路。' },
  lamp: { id: 'lamp', title: '还亮着的灯', nodes: ['lamp-shell', 'lamp-gap'], summary: '灯壳与残缺合照，在石海岩缝后补成完整的一页。' },
  promise: { id: 'promise', title: '约好在下一站见', nodes: ['promise-cloth', 'promise-backpack', 'promise-stone'], summary: '布条、旧背包与纪念石，顺序颠倒也能读懂同一个约定。' },
};

// 6 处以上环境痕迹，不产生奖励，不随天气清除。
export const ENV_TRACES = [
  { id: 'trace-footprints', kind: 'brokenFootprints', s: L.shed.s - 150, dx: 3, dz: 3, label: '中断的旧脚印' },
  { id: 'trace-glove', kind: 'droppedGlove', s: L.camp2900.s - 130, dx: -5, dz: 4, label: '遗落的旧手套' },
  { id: 'trace-ribbon', kind: 'markerRibbon', s: L.plane.s + 40, dx: 4, dz: 3, label: '褪色路标布条' },
  { id: 'trace-canister', kind: 'droppedCanister', s: L.hollow.s + 28, dx: -4, dz: 5, label: '空燃气罐' },
  { id: 'trace-stone', kind: 'smallCairn', s: L.saddle.s - 160, dx: 6, dz: -4, label: '无字纪念石' },
  { id: 'trace-pack', kind: 'buriedPack', s: L.pyramid.s + 12, dx: -5, dz: 4, label: '半埋背包' },
  { id: 'trace-ribbon2', kind: 'markerRibbon', s: L.scree.s + 52, dx: 4, dz: 3, label: '石海旧布条' },
  { id: 'trace-boot', kind: 'droppedBoot', s: L.upper.s + 30, dx: 5, dz: -4, label: '雪里的旧鞋印' },
].map((t) => ({ ...t, ...near(t.s, t.dx, t.dz), title: t.label, text: t.label, story: null, groundOffset: 0 }));

export function narrativeNodes() {
  return [...CLUE_NODES, ...ENV_TRACES.map(t => ({ ...t }))];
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
  { id: 'r-whiteout', kind: 'whiteout', name: '白毛风与迷路', s: L.baiqi.s + 67, dx: 0, dz: 0, radius: 190, warningSec: 10, activeSec: 55, cooldownSec: 260, guide: '能见度下降时停步、看地图，或跟随队友与旧足迹。' },
  { id: 'r-crosswind', kind: 'crosswind', name: '山脊横风', s: L.plane.s + 290, dx: 0, dz: 0, radius: 150, warningSec: 8, activeSec: 50, cooldownSec: 210, guide: '暴露山脊横风渐强：切稳步、停步或绕走背风支路。' },
  { id: 'r-rockfall', kind: 'rockfall', name: '九重石海落石', s: L.scree.s, dx: 0, dz: 0, radius: 82, warningSec: 9, activeSec: 7, cooldownSec: 190, guide: '避开红色落石带，在带外等石块滚过。' },
  { id: 'r-ice', kind: 'ice', name: '背阴暗冰', s: L.hollow.s + 86, dx: 0, dz: 0, radius: 70, warningSec: 7, activeSec: 60, cooldownSec: 230, guide: '低温湿地反光：穿防滑套、切稳步或绕行。' },
  { id: 'r-thunder', kind: 'thunder', name: '高脊雷暴', s: L.taibai.s, dx: 0, dz: 0, radius: 125, warningSec: 12, activeSec: 24, cooldownSec: 270, guide: '云层变暗、远雷出现：在警示区外等待，或暂避到背风低处。' },
  { id: 'r-snowpit', kind: 'snowpit', name: '深雪雪坑', s: L.notch.s + 20, dx: 0, dz: 0, radius: 44, warningSec: 6, activeSec: 80, cooldownSec: 200, guide: '按 V 稳步通过或绕开深雪，受困时连续按 F 自救。' },
  { id: 'r-down', kind: 'rockfall', name: '归途碎石坡', s: L.divide.s + 147, dx: 0, dz: 0, radius: 34, warningSec: 12, activeSec: 8, cooldownSec: 182, guide: '避开红色落石带，或沿蓝旗走林侧绕道。' },
  { id: 'r-gully', kind: 'ice', name: '林下冰沟', s: L.forest.s + 165, dx: 0, dz: 0, radius: 61, warningSec: 9, activeSec: 45, cooldownSec: 227, guide: '林下结冰，切稳步下行，避开沟底反光处。' },
].map((h) => ({ ...h, ...near(h.s, h.dx, h.dz) }));
export const HAZARD_BY_KIND = Object.fromEntries([...HAZARD_REGIONS].reverse().map((h) => [h.kind, h]));

export function hazardPlan(seed, modeId, front) {
  const mode = MODES[modeId] || MODES.trek;
  const day = mode.dayLen;
  const plan = [];
  // 确定性时间窗：种子只改变偏移与相位，不改变可见预警时长。
  for (const h of HAZARD_REGIONS) {
    const hseed = hash(seed, h.id);
    const firstBase = h.id === 'r-down' || h.id === 'r-gully' ? (h.s / mode.pace) * (modeId === 'roam' ? 1 : 1.15) : h.kind === 'rockfall' ? day * 0.88 : h.kind === 'ice' ? day * 0.42 : h.kind === 'whiteout' ? day * 0.28 : h.kind === 'crosswind' ? day * 0.54 : h.kind === 'thunder' ? day * 0.96 : day * 0.68;
    const first = Math.max(120, firstBase + (hseed % Math.max(1, Math.floor(day * 0.12))) - Math.floor(day * 0.05));
    // Keep one geographic anchor for each atmospheric risk. The room
    // resolves its warning and active intervals against the passing front.
    const weatherDriven = Number.isFinite(front?.startDay) && ['whiteout','thunder','crosswind'].includes(h.kind);
    const groundDriven = Number.isFinite(front?.startDay) && (h.kind === 'ice' || h.kind === 'snowpit');
    const repeats = weatherDriven ? 1 : modeId === 'roam' ? 3 : 10;
    for (let k = 0; k < repeats; k++) {
      const start = first + k * (h.activeSec + h.cooldownSec + h.warningSec + Math.floor(day * 0.34));
      plan.push({
        id: `${h.id}-${k + 1}`, kind: h.kind, regionId: h.id, name: h.name, x: h.x, z: h.z, radius: h.radius,
        start, warningSec: h.warningSec, activeSec: h.activeSec, end: start + h.warningSec + h.activeSec,
        phase: 'upcoming', guide: h.guide, seed: hseed, ...(weatherDriven ? {weatherDriven:true} : {}),
        ...(groundDriven ? {groundDriven:true} : {}),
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
