// v1.4 全屏同行地图视图（纯 canvas + 轻量 DOM，不依赖 main.js 内部变量）。
// 数据：shared/mountain.js（路线/航点/缩尺）、shared/progress.js（白石支路 fork / 航点里程 marks）、
//       shared/sites.js（水源、叙事节点、环境痕迹、危险区）。
// 约定：所有距离统一为 Math.round(hypot(dx,dz) * ALT_SCALE) 游戏米；地图不反写物理坐标。
// 导出：createMapView(options) -> MapView；mapDistance / worldToMap / mapToWorld / fitView /
//       edgePoint / spreadLabels / spreadMarkers / compassLabel / bearingDeg 等纯函数。
import {
  ROUTE_SAMPLES, WAYPOINTS, SCENIC_LANDMARKS, ROUTE_LENGTH, ALT_SCALE, RIDGE_START, RIDGE_END, WORLD_W, WORLD_D, byId,
} from '../shared/mountain.js';
import { laneCorners, rockLane, pitRadius } from '../shared/hazard-shape.js';
import { reliefTile } from './atlas.js';
import { fork, descentFork, marks } from '../shared/progress.js';
import { WATER_SOURCES, CLUE_NODES, ENV_TRACES, HAZARD_REGIONS } from '../shared/sites.js';

// ───────────────────────────── 常量 ─────────────────────────────

export const MAP_FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';
export const MARK_KINDS = {
  meet: { kind: 'meet', name: '集合点', short: '集合', color: '#ffe0b8', icon: 'flag' },
  water: { kind: 'water', name: '水源点', short: '水源', color: '#8fdcff', icon: 'drop' },
  danger: { kind: 'danger', name: '危险点', short: '危险', color: '#ff9f8a', icon: 'warn' },
};
export const HAZARD_PHASE_LABEL = { active: '生效中', warning: '预警', upcoming: '即将到来', region: '危险区域' };
const HAZARD_COLOR = {
  whiteout: '#a9dcff', crosswind: '#ffc98f', rockfall: '#ff9f8a', ice: '#9ee7ff', thunder: '#d9bfff', snowpit: '#d9ecff',
};
import {ACTIVITY_LABEL} from './labels.js';
const CAMP_ACTIVITIES = new Set(['camping', 'camp', 'inside', 'sleeping', 'sleep', 'building', 'build', 'cooking', 'cook', 'melting', 'melt', 'drying', 'dry', 'resting', 'sitting', 'rest', 'treating', 'treat', 'repairing', 'repair', 'trapped']);
const MAX_TRACK_POINTS = 90;
const DEFAULT_WIDTH = 1200;
const DEFAULT_HEIGHT = 800;

// 航点 + 里程（marks 来自 progress.js，与 WAYPOINTS 一一对应）。
export const WAYPOINT_INFO = WAYPOINTS.map((w, i) => ({
  ...w, index: i, s: marks[i] ?? 0, km: ((marks[i] ?? 0) * ALT_SCALE) / 1000,
}));

// 地图范围：主线 + 白石支路 + 水源/叙事/危险区外扩，再留边。
function computeMapBounds() {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (x, z) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  };
  for (const p of ROUTE_SAMPLES) add(p[0], p[2]);
  for (const line of [fork,descentFork]) for (const p of line) add(p[0], p[2]);
  for (const w of WAYPOINTS) add(w.x, w.z);
  for (const w of WATER_SOURCES) add(w.x, w.z);
  for (const n of CLUE_NODES) add(n.x, n.z);
  for (const t of ENV_TRACES) add(t.x, t.z);
  for (const h of HAZARD_REGIONS) { add(h.x - h.radius, h.z - h.radius); add(h.x + h.radius, h.z + h.radius); }
  if (!Number.isFinite(minX)) { minX = -2700; maxX = 2000; minZ = 0; maxZ = 900; }
  const pad = 110;
  return {
    minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad,
    cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
    width: maxX - minX + pad * 2, height: maxZ - minZ + pad * 2,
  };
}
export const MAP_BOUNDS = computeMapBounds();

// ───────────────────────────── 纯函数 ─────────────────────────────

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const numOr = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (n) => Math.round(n * 10) / 10;

/** 场景单位 → 游戏米（1 场景单位 = ALT_SCALE = 8 游戏米）。 */
export function sceneToGameMeters(units) {
  return numOr(units) * ALT_SCALE;
}

/** 两名行者（或任意 {x,z}）之间的水平直线距离，四舍五入到整游戏米。 */
export function mapDistance(a, b) {
  if (!a || !b) return NaN;
  const ax = Number(a.x), az = Number(a.z), bx = Number(b.x), bz = Number(b.z);
  if (![ax, az, bx, bz].every(Number.isFinite)) return NaN;
  return Math.round(Math.hypot(ax - bx, az - bz) * ALT_SCALE);
}

/** 归一化视图：{cx,cz,scale}（cx/cz 为世界坐标中心，scale 为像素/场景单位）。 */
export function normalizeView(view) {
  const v = view && typeof view === 'object' ? view : {};
  return {
    cx: Number.isFinite(Number(v.cx)) ? Number(v.cx) : MAP_BOUNDS.cx,
    cz: Number.isFinite(Number(v.cz)) ? Number(v.cz) : MAP_BOUNDS.cz,
    scale: Number.isFinite(Number(v.scale)) && Number(v.scale) > 0 ? Number(v.scale) : 1,
  };
}

/** 世界坐标 (x,z) → 画布像素（CSS 像素，原点左上）。支持 worldToMap({x,z}, view, w, h) 重载。 */
export function worldToMap(x, z, view, width, height) {
  if (x && typeof x === 'object') { const p = x; const v = z; const w = view; const h = width; x = p.x; z = p.z; view = v; width = w; height = h; }
  const v = normalizeView(view);
  const w = Number.isFinite(Number(width)) ? Number(width) : 0;
  const h = Number.isFinite(Number(height)) ? Number(height) : 0;
  return { x: (Number(x) - v.cx) * v.scale + w / 2, y: (Number(z) - v.cz) * v.scale + h / 2 };
}

/** 画布像素 → 世界坐标 (x,z)。支持 mapToWorld({x,y}, view, w, h) 重载。 */
export function mapToWorld(mx, my, view, width, height) {
  if (mx && typeof mx === 'object') { const p = mx; const v = my; const w = view; const h = width; mx = p.x; my = p.y; view = v; width = w; height = h; }
  const v = normalizeView(view);
  const w = Number.isFinite(Number(width)) ? Number(width) : 0;
  const h = Number.isFinite(Number(height)) ? Number(height) : 0;
  return { x: (Number(mx) - w / 2) / v.scale + v.cx, z: (Number(my) - h / 2) / v.scale + v.cz };
}

/** 让整条路线（MAP_BOUNDS）完整落在画布内的视图。 */
export function fitView(width, height, bounds = MAP_BOUNDS, padding = 26) {
  const w = Number.isFinite(Number(width)) && Number(width) > 0 ? Number(width) : DEFAULT_WIDTH;
  const h = Number.isFinite(Number(height)) && Number(height) > 0 ? Number(height) : DEFAULT_HEIGHT;
  const b = bounds || MAP_BOUNDS;
  const bw = Math.max(1e-6, b.maxX - b.minX);
  const bh = Math.max(1e-6, b.maxZ - b.minZ);
  const pad = Math.max(0, Math.min(Number(padding) || 0, Math.min(w, h) / 3));
  const scale = Math.max(1e-5, Math.min((w - pad * 2) / bw, (h - pad * 2) / bh));
  return { cx: (b.minX + b.maxX) / 2, cz: (b.minZ + b.maxZ) / 2, scale };
}

/** 当前视口的缩放范围：min = 全图×0.62，max = max(2.6, 全图×16)。 */
export function zoomLimits(width, height) {
  const fit = fitView(width, height);
  return { fit: fit.scale, min: fit.scale * 0.62, max: Math.max(2.6, fit.scale * 16) };
}

/** 把视图夹在合理范围：缩放不越界，中心不离开路线区域太远。 */
export function clampView(view, width, height, bounds = MAP_BOUNDS) {
  const v = normalizeView(view);
  const lim = zoomLimits(width, height);
  const b = bounds || MAP_BOUNDS;
  const slack = 140;
  return {
    cx: clamp(v.cx, b.minX - slack, b.maxX + slack),
    cz: clamp(v.cz, b.minZ - slack, b.maxZ + slack),
    scale: clamp(v.scale, lim.min, lim.max),
  };
}

/** 方向角（度）：0=北（-z），90=东（+x），180=南，270=西。 */
export function bearingDeg(from, to) {
  if (!from || !to) return NaN;
  const dx = Number(to.x) - Number(from.x);
  const dz = Number(to.z) - Number(from.z);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return NaN;
  const deg = (Math.atan2(dx, -dz) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** 八向中文方位（北/东北/东/…），与 bearingDeg 一致。 */
export function compassLabel(from, to) {
  const deg = bearingDeg(from, to);
  if (!Number.isFinite(deg)) return '—';
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return names[Math.round(deg / 45) % 8];
}

/**
 * 离屏边缘指示：从 from（视口内）朝 to 的射线与内缩矩形求交。
 * @returns {{x:number,y:number,angle:number,offscreen:boolean}} angle 为屏幕弧度（指向 to）。
 */
export function edgePoint(from, to, width, height, margin = 28) {
  const w = Math.max(1, numOr(width, DEFAULT_WIDTH));
  const h = Math.max(1, numOr(height, DEFAULT_HEIGHT));
  const m = Math.max(0, Math.min(numOr(margin, 28), w / 2 - 1, h / 2 - 1));
  const L = m, R = w - m, T = m, B = h - m;
  const fx = numOr(from && from.x, w / 2), fy = numOr(from && from.y, h / 2);
  const tx = numOr(to && to.x, w / 2), ty = numOr(to && to.y, h / 2);
  const dx = tx - fx, dy = ty - fy;
  const angle = Math.atan2(dy, dx);
  if (tx >= L && tx <= R && ty >= T && ty <= B) return { x: tx, y: ty, angle, offscreen: false };
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (R - fx) / dx); else if (dx < -1e-9) t = Math.min(t, (L - fx) / dx);
  if (dy > 1e-9) t = Math.min(t, (B - fy) / dy); else if (dy < -1e-9) t = Math.min(t, (T - fy) / dy);
  if (!Number.isFinite(t) || t < 0) t = 0;
  return { x: fx + dx * t, y: fy + dy * t, angle, offscreen: true };
}

function defaultTextMeasure(text, item = {}) {
  const fs = item.fontSize || 12;
  let units = 0;
  for (const ch of String(text == null ? '' : text)) {
    const cp = ch.codePointAt(0);
    units += cp > 0x2e7f ? 1 : cp === 32 ? 0.34 : 0.58;
  }
  return units * fs;
}

/**
 * 标签防重叠布局：按 id 选择（不依赖姓名/颜色），同名条目也会被错位到不同位置。
 * items: [{ id, text, x, y, align:'left'|'right'|'center', priority, width?, height?, candidates? }]
 * 返回 Map<id, {id,text,left,top,right,bottom,cx,cy,width,height,dx,dy,overflow,data}>。
 */
export function spreadLabels(items, { width = 0, height = 0, measure = defaultTextMeasure, gap = 2, reserved = [] } = {}) {
  const out = new Map();
  const placed = reserved.slice();
  const hasBounds = width > 0 && height > 0;
  const list = (Array.isArray(items) ? items : []).filter(Boolean).map((it, i) => ({
    ...it, id: it.id != null ? String(it.id) : 'label-' + i,
  }));
  list.sort((a, b) => (numOr(b.priority) - numOr(a.priority)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const it of list) {
    const text = String(it.text == null ? '' : it.text);
    let tw = Number(it.width);
    if (!Number.isFinite(tw) || tw <= 0) tw = Math.max(1, measure(text, it));
    const th = Number.isFinite(Number(it.height)) && Number(it.height) > 0 ? Number(it.height) : (it.fontSize || 12) + 2;
    const align = it.align === 'right' || it.align === 'center' ? it.align : 'left';
    const bx = numOr(it.x), by = numOr(it.y);
    const prefLeft = align === 'right' ? bx - tw : align === 'center' ? bx - tw / 2 : bx;
    const prefTop = by - th / 2;
    const stepY = th + gap;
    const stepX = tw * 0.55 + gap + 4;
    let cands = [
      [0, 0], [0, -stepY], [0, stepY], [0, -2 * stepY], [0, 2 * stepY], [0, -3 * stepY], [0, 3 * stepY],
      [stepX, 0], [-stepX, 0], [stepX, -stepY], [-stepX, -stepY], [stepX, stepY], [-stepX, stepY],
      [0, -4 * stepY], [0, 4 * stepY], [stepX, -2 * stepY], [-stepX, -2 * stepY], [stepX, 2 * stepY], [-stepX, 2 * stepY],
      [0, -5 * stepY], [0, 5 * stepY],
    ];
    if (Array.isArray(it.candidates) && it.candidates.length) cands = it.candidates.concat(cands);
    let chosen = null;
    for (const c of cands) {
      const dx = numOr(c[0]), dy = numOr(c[1]);
      const left = prefLeft + dx, top = prefTop + dy;
      const rect = { left, top, right: left + tw, bottom: top + th };
      if (hasBounds && (rect.left < 2 || rect.right > width - 2 || rect.top < 2 || rect.bottom > height - 2)) continue;
      let hit = false;
      for (const r of placed) {
        if (rect.left < r.right + gap && rect.right > r.left - gap && rect.top < r.bottom + gap && rect.bottom > r.top - gap) { hit = true; break; }
      }
      if (!hit) { chosen = { ...rect, dx, dy, overflow: false }; break; }
    }
    if (!chosen) chosen = { left: prefLeft, top: prefTop, right: prefLeft + tw, bottom: prefTop + th, dx: 0, dy: 0, overflow: true };
    placed.push({ left: chosen.left, top: chosen.top, right: chosen.right, bottom: chosen.bottom });
    out.set(it.id, {
      id: it.id, text, left: chosen.left, top: chosen.top, right: chosen.right, bottom: chosen.bottom,
      cx: chosen.left + tw / 2, cy: chosen.top + th / 2, width: tw, height: th,
      dx: chosen.dx, dy: chosen.dy, overflow: chosen.overflow, data: it,
    });
  }
  return out;
}

/**
 * 近重合标记错位：第一个点保持原位，后续与已放置点距离 < minDist 时按固定环形偏移展开。
 * points: [{id,x,y}]（按 id 稳定排序后再调用更佳）；返回 Map<String(id), {id,x,y,dx,dy}>。
 */
export function spreadMarkers(points, { minDist = 17, ring = 16 } = {}) {
  const out = new Map();
  const placed = [];
  const offsets = [
    [0, 0], [ring, 0], [-ring, 0], [0, ring], [0, -ring],
    [ring, ring], [-ring, ring], [ring, -ring], [-ring, -ring],
    [ring * 1.7, 0], [-ring * 1.7, 0], [0, ring * 1.7], [0, -ring * 1.7],
    [ring * 1.7, ring * 1.7], [-ring * 1.7, ring * 1.7], [ring * 1.7, -ring * 1.7], [-ring * 1.7, -ring * 1.7],
    [ring * 2.4, 0], [-ring * 2.4, 0], [0, ring * 2.4], [0, -ring * 2.4],
  ];
  for (const p of Array.isArray(points) ? points : []) {
    if (!p) continue;
    const key = String(p.id);
    const px = numOr(p.x), py = numOr(p.y);
    let bx = px, by = py;
    for (const [dx, dy] of offsets) {
      const x = px + dx, y = py + dy;
      if (placed.every((q) => Math.hypot(q.x - x, q.y - y) >= minDist)) { bx = x; by = y; break; }
    }
    placed.push({ x: bx, y: by });
    out.set(key, { id: p.id, x: bx, y: by, dx: bx - px, dy: by - py });
  }
  return out;
}

// ───────────────────────────── 绘图小工具 ─────────────────────────────

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = esc;
const fontStr = (size, weight = 500) => `${weight} ${size}px ${MAP_FONT}`;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,%\s]+\)|hsla?\(\s*[\d.,%\s]+\))$/;

function safeColor(c, fallback = '#ffd08c') {
  return typeof c === 'string' && SAFE_COLOR_RE.test(c.trim()) ? c.trim() : fallback;
}
function hexToRgb(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}/.test(h)) return [255, 208, 140];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function withAlpha(color, a) {
  if (typeof color === 'string' && color.startsWith('rgba')) return color;
  const [r, g, b] = hexToRgb(color);
  return `rgba(${r},${g},${b},${clamp(a, 0, 1)})`;
}
function roundRectPath(g, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y); g.quadraticCurveTo(x + w, y, x + w, y + rr);
  g.lineTo(x + w, y + h - rr); g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  g.lineTo(x + rr, y + h); g.quadraticCurveTo(x, y + h, x, y + h - rr);
  g.lineTo(x, y + rr); g.quadraticCurveTo(x, y, x + rr, y);
  g.closePath();
}
function diamondPath(g, x, y, r) {
  g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
}
function trianglePath(g, x, y, r) {
  g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r * 0.92, y + r * 0.78); g.lineTo(x - r * 0.92, y + r * 0.78); g.closePath();
}
function starPath(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 4) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.42;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}
function textOnPill(g, text, x, y, { bg = 'rgba(14,18,22,0.86)', border = 'rgba(242,245,247,0.22)', color = '#f2f5f7', size = 11, weight = 600, padX = 6, padY = 3 } = {}) {
  g.save();
  g.font = fontStr(size, weight);
  const tw = g.measureText(text).width;
  const w = tw + padX * 2, h = size + padY * 2 + 1;
  roundRectPath(g, x, y, w, h, 5);
  g.fillStyle = bg; g.fill();
  if (border) { g.lineWidth = 1; g.strokeStyle = border; g.stroke(); }
  g.fillStyle = color; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText(text, x + padX, y + h / 2 + 0.5);
  g.restore();
  return { w, h };
}

// ───────────────────────────── MapView ─────────────────────────────

export class MapView {
  /**
   * @param {object} [options]
   * @param {HTMLCanvasElement|string} [options.canvas] 默认 #fullMap
   * @param {HTMLElement|string} [options.overlay] 默认 #mapOverlay（用 hidden 属性开关）
   * @param {HTMLElement|string} [options.teamList] 默认 #mapTeamList
   * @param {HTMLElement|string} [options.markList] 默认 #mapMarkList
   * @param {HTMLElement|string} [options.status] 默认 #mapStatus
   * @param {HTMLElement|string} [options.legend] 默认 #mapLegend（非空则保留静态图例）
   * @param {(id:any, player:object|null, meta:object)=>void} [options.onSelectPlayer] 选中/取消跟踪回调
   * @param {(kind:'meet'|'water'|'danger', pos:{x:number,z:number})=>any} [options.onMark] 放置标点；返回 false 表示拒绝
   * @param {(markId:string)=>any} [options.onCancelMark] 取消自己的标点
   * @param {()=>void} [options.onOpen] / [options.onClose]
   * @param {boolean} [options.autoAnimate=true] 是否在打开时用 rAF 驱动脉冲动画
   * @param {boolean} [options.reducedMotion] 强制静态（否则读 ctx.reducedMotion / matchMedia）
   * @param {Document} [options.document] / {Window} [options.window] 可注入（测试用）
   */
  constructor(options = {}) {
    this.options = options && typeof options === 'object' ? options : {};
    this._doc = this.options.document || (typeof document !== 'undefined' ? document : null);
    this._win = this.options.window || (typeof window !== 'undefined' ? window : null);
    this._els = {};
    this._relief = reliefTile(this._win);
    this._open = false;
    this._ctx = null;
    this._view = { cx: MAP_BOUNDS.cx, cz: MAP_BOUNDS.cz, scale: 0 };
    this._viewReady = false;
    this._follow = null; // null | 'self' | playerId
    this._selectedId = null;
    this._pendingMark = null;
    this._localMarks = [];
    this._incidentHits = [];
    this._memorialHits = [];
    this._localSeq = 0;
    this._pointers = new Map();
    this._drag = null;
    this._pinch = null;
    this._raf = null;
    this._recvAt = 0;
    this._lastSim = null;
    this._simAdvancing = false;
    this._downDeadlines = new Map();
    this._teamSig = null;
    this._teamTextSig = null;
    this._teamRows = null;
    this._markSig = null;
    this._legendReady = false;
    this._statusCache = '';
    this._listeners = [];
    this._observer = null;
    this._destroyed = false;
    this._bound = false;
    this._bind();
  }

  // ── 元素解析 ──
  _lookup(v, fallbackId) {
    if (v === false) return null;
    if (v && typeof v === 'object') return v;
    const d = this._doc;
    if (!d) return null;
    const id = typeof v === 'string' ? v.replace(/^#/, '') : fallbackId;
    try { return typeof d.getElementById === 'function' ? d.getElementById(id) : null; } catch { return null; }
  }

  _el(key) {
    if (this._els[key]) return this._els[key];
    const defaults = { canvas: 'fullMap', overlay: 'mapOverlay', teamList: 'mapTeamList', markList: 'mapMarkList', status: 'mapStatus', legend: 'mapLegend', markButtons: 'mapMarkButtons', hint: 'mapHint' };
    const provided = this.options[key];
    const el = this._lookup(provided, defaults[key]);
    if (el) this._els[key] = el;
    return el || null;
  }

  _now() {
    if (this._win && typeof this._win.performance?.now === 'function') return this._win.performance.now();
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
    return Date.now();
  }

  _notify(name, ...args) {
    const fn = this.options[name];
    if (typeof fn !== 'function') return;
    try { fn(...args); } catch (err) { this._lastNotifyError = err; }
  }

  _prefersReducedMotion(ctx = this._ctx) {
    if (typeof this.options.reducedMotion === 'boolean') return this.options.reducedMotion;
    if (ctx && typeof ctx.reducedMotion === 'boolean') return ctx.reducedMotion;
    try {
      const mm = this._win && typeof this._win.matchMedia === 'function' ? this._win.matchMedia('(prefers-reduced-motion: reduce)') : null;
      return !!(mm && mm.matches);
    } catch { return false; }
  }

  _measure() {
    const c = this._el('canvas');
    if (!c) return { w: 0, h: 0, dpr: 1 };
    let w = 0, h = 0;
    try {
      if (typeof c.getBoundingClientRect === 'function') {
        const r = c.getBoundingClientRect();
        w = Number(r.width) || 0; h = Number(r.height) || 0;
      }
    } catch { /* noop */ }
    if (!(w > 0)) w = Number(c.clientWidth) || Number(c.width) || 0;
    if (!(h > 0)) h = Number(c.clientHeight) || Number(c.height) || 0;
    if (!(w > 0) || !(h > 0)) return { w: 0, h: 0, dpr: 1 };
    const dpr = clamp(Number(this._win && this._win.devicePixelRatio) || 1, 1, 2.5);
    return { w, h, dpr };
  }

  // ── 事件绑定 ──
  _listen(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    this._listeners.push({ target, type, fn, opts });
  }

  _bind() {
    if (this._bound) return;
    this._bound = true;
    const canvas = this._el('canvas');
    if (canvas) {
      try { if (canvas.style) { canvas.style.touchAction = 'none'; canvas.style.cursor = 'grab'; } } catch { /* noop */ }
      this._h = {
        down: (e) => this.handlePointerDown(e),
        move: (e) => this.handlePointerMove(e),
        up: (e) => this.handlePointerUp(e),
        cancel: (e) => this.handlePointerCancel(e),
        wheel: (e) => this.handleWheel(e),
        contextmenu: (e) => this._prevent(e),
      };
      this._listen(canvas, 'pointerdown', this._h.down);
      this._listen(canvas, 'pointermove', this._h.move);
      this._listen(canvas, 'pointerup', this._h.up);
      this._listen(canvas, 'pointercancel', this._h.cancel);
      this._listen(canvas, 'lostpointercapture', this._h.cancel);
      this._listen(canvas, 'wheel', this._h.wheel, { passive: false });
      this._listen(canvas, 'contextmenu', this._h.contextmenu);
    }
    // 点击委托：优先 overlay（含名单、标点、按钮），否则分别绑定。
    const clickTargets = [];
    const overlay = this._el('overlay');
    if (overlay) {
      clickTargets.push(overlay);
      for (const key of ['teamList', 'markList', 'markButtons']) {
        const el = this._el(key);
        if (el && el !== overlay && !this._contains(overlay, el)) clickTargets.push(el);
      }
    } else {
      for (const key of ['teamList', 'markList', 'markButtons']) { const el = this._el(key); if (el) clickTargets.push(el); }
    }
    this._clickFn = (e) => this._onOverlayClick(e);
    for (const t of clickTargets) this._listen(t, 'click', this._clickFn);
    this._keyFn = (e) => { this.handleKey(e); };
    this._listen(this._doc, 'keydown', this._keyFn);
    this._resizeFn = () => this.resize();
    this._listen(this._win, 'resize', this._resizeFn);
    try {
      if (canvas && typeof ResizeObserver === 'function') {
        this._observer = new ResizeObserver(() => this.resize());
        this._observer.observe(canvas);
      }
    } catch { this._observer = null; }
  }

  _contains(ancestor, node) {
    let n = node;
    let guard = 0;
    while (n && guard++ < 80) { if (n === ancestor) return true; n = n.parentNode || null; }
    return false;
  }

  _closest(node, test) {
    let n = node;
    let guard = 0;
    while (n && guard++ < 80) {
      try { if (test(n)) return n; } catch { /* noop */ }
      n = n.parentNode || null;
    }
    return null;
  }

  // ── ctx 读取工具 ──
  _selfInfo(ctx = this._ctx || {}) {
    const s = ctx && ctx.self && typeof ctx.self === 'object' ? ctx.self : null;
    if (!s) return null;
    const x = Number(s.x), z = Number(s.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    let name = typeof s.name === 'string' && s.name ? s.name : '';
    if (!name && Array.isArray(ctx.players)) {
      const hit = ctx.players.find((p) => p && s.id != null && String(p.id) === String(s.id));
      if (hit && hit.name) name = String(hit.name);
    }
    return { id: s.id != null ? s.id : null, x, z, ry: Number.isFinite(Number(s.ry)) ? Number(s.ry) : 0, name: name || '我', team: s.team || null };
  }

  _isRealPlayer(p) {
    if (!p || typeof p !== 'object') return false;
    if (p.bot === true || p.isBot === true || p.npc === true || p.isNPC === true || p.isNpc === true || p.isReal === false) return false;
    if (p.kind === 'bot' || p.kind === 'npc' || p.kind === 'NPC') return false;
    if (p.stage === 'shopping' || p.stage === 'expired') return false;
    if (p.id == null) return false;
    return true;
  }

  _others(ctx = this._ctx || {}) {
    const arr = ctx && Array.isArray(ctx.players) ? ctx.players : [];
    const selfId = ctx && ctx.self && ctx.self.id != null ? String(ctx.self.id) : null;
    return arr.filter((p) => this._isRealPlayer(p) && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z)) && !p.isSelf && (selfId == null || String(p.id) !== selfId));
  }

  _teammateSet(ctx = this._ctx || {}, others = this._others(ctx)) {
    const set = new Set();
    const tm = ctx && ctx.teammates;
    const add = (v) => { if (v == null) return; set.add(String(v && typeof v === 'object' ? v.id : v)); };
    if (Array.isArray(tm) || (typeof Set !== 'undefined' && tm instanceof Set)) { for (const v of tm) add(v); }
    else if (tm && typeof tm === 'object') { for (const [k, v] of Object.entries(tm)) if (v) add(k); }
    for (const p of others) if (p.teamInfo) add(p.id);
    const selfTeam = ctx && ctx.self && ctx.self.team;
    if (selfTeam) for (const p of others) if (p.team && p.team === selfTeam) add(p.id);
    return set;
  }

  _simBase(ctx = this._ctx || {}) {
    const s = ctx && ctx.simSec;
    return Number.isFinite(Number(s)) ? Number(s) : null;
  }

  /** 动画用模拟时钟：仅在观察到模拟时间前进时按墙钟外推（最多 2.5 秒）；静态模式不外推。 */
  _simNow(ctx = this._ctx || {}, reduced = this._prefersReducedMotion(ctx)) {
    const base = this._simBase(ctx);
    if (base == null) return null;
    if (reduced || !this._simAdvancing) return base;
    const elapsed = Math.max(0, Math.min(2.5, (this._now() - this._recvAt) / 1000));
    return base + elapsed;
  }

  _downRemaining(p, ctx, simNow) {
    const raw = Number(p && p.down && p.down.remainingSec);
    if (!Number.isFinite(raw)) return null;
    const d = this._downDeadlines && this._downDeadlines.get(String(p.id));
    if (d && simNow != null && Number.isFinite(d.deadline)) return Math.max(0, d.deadline - simNow);
    return Math.max(0, raw);
  }

  _helpRemaining(help, simNow) {
    if (!help) return null;
    if (Number.isFinite(Number(help.untilSim)) && simNow != null) return Math.max(0, Number(help.untilSim) - simNow);
    if (Number.isFinite(Number(help.remainingSec))) return Math.max(0, Number(help.remainingSec));
    return null;
  }

  _playerState(p, ctx, simNow) {
    const info = p.teamInfo || {};
    const down = p.down || null;
    const help = info.help || p.help || null;
    const offline = p.connected === false;
    if (down) return { state: 'down', label: '倒地求救', sos: true, remaining: this._downRemaining(p, ctx, simNow), offline, down, help: null };
    if (offline) return { state: 'offline', label: '暂时离线', sos: false, remaining: null, offline, down: null, help: null };
    if (p.activity === 'trapped') return { state:'sos', label:ACTIVITY_LABEL.trapped, sos:true, remaining:null, offline, down:null, help:null };
    if (help) return { state: 'sos', label: '求助中', sos: true, remaining: this._helpRemaining(help, simNow), offline, down: null, help };
    let act = typeof p.activity === 'string' ? p.activity : (info.intent || '');
    if (act === 'idle' && Number(p.mv) > 0.05) act = 'moving';
    const mapped = ACTIVITY_LABEL[act];
    if (mapped) return { state: CAMP_ACTIVITIES.has(act) ? 'camp' : 'active', label: mapped, sos: false, remaining: null, offline, down: null, help: null };
    if (p.tentId) return { state: 'camp', label: '扎营', sos: false, remaining: null, offline, down: null, help: null };
    if (Number(p.mv) > 0.05) return { state: 'active', label: '行进中', sos: false, remaining: null, offline, down: null, help: null };
    return { state: 'active', label: '停留', sos: false, remaining: null, offline, down: null, help: null };
  }

  _syncAgeSec(p, simBase) {
    if (Number.isFinite(Number(p.lastSyncAgeSec))) return Math.max(0, Number(p.lastSyncAgeSec));
    const raw = p.lastSyncSim != null ? p.lastSyncSim : p.lastSync;
    if (raw != null && Number.isFinite(Number(raw)) && simBase != null) return Math.max(0, simBase - Number(raw));
    return null;
  }

  _waterList(ctx = this._ctx || {}) {
    let raw = ctx && ctx.waterSources;
    if (raw === undefined && ctx && ctx.state) raw = ctx.state.waterSources;
    if (raw === undefined) {
      return WATER_SOURCES.map((def) => ({ ...def, capacity: def.capacityHalf, remaining: def.capacityHalf, dry: false, known: true }));
    }
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const def = WATER_SOURCES.find((w) => w.id === entry.id) || null;
      if (!def && !Number.isFinite(Number(entry.x))) continue;
      const base = def || { id: entry.id, name: entry.name || '水源', kind: entry.kind || 'spring', x: entry.x, z: entry.z, capacityHalf: entry.capacityHalf };
      if (entry.known === false || entry.discovered === false || entry.hidden === true) continue;
      const capacity = numOr(entry.capacityHalf, numOr(entry.capacity, numOr(base.capacityHalf, 0)));
      const remaining = numOr(entry.remaining, numOr(entry.remainingHalf, numOr(entry.capacityHalf, capacity)));
      const dry = entry.dry === true;
      out.push({
        ...base, ...entry,
        x: Number.isFinite(Number(entry.x)) ? Number(entry.x) : base.x,
        z: Number.isFinite(Number(entry.z)) ? Number(entry.z) : base.z,
        name: entry.name || base.name,
        kind: entry.kind || base.kind,
        capacity, remaining, dry,
      });
    }
    return out;
  }

  _activeMarks(ctx = this._ctx || {}, simNow = null) {
    const raw = ctx && ctx.marks;
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (typeof Map !== 'undefined' && raw instanceof Map) arr = [...raw.values()];
    else if (raw && typeof raw === 'object') arr = Object.values(raw);
    const selfTeam = ctx && ctx.self && ctx.self.team;
    const out = [];
    for (const m of arr) {
      if (!m || typeof m !== 'object') continue;
      if (!Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.z))) continue;
      if (m.teamId && m.teamId !== selfTeam) continue;
      if (m.teamId === null && m.ownerId !== ctx.self?.id) continue;
      if (Number.isFinite(Number(m.expiresSim)) && simNow != null && Number(m.expiresSim) <= simNow) continue;
      out.push(m);
    }
    for (const m of this._localMarks) {
      if (simNow != null && Number(m.expiresSim) <= simNow) continue;
      out.push(m);
    }
    return out;
  }

  _hazardList(ctx = this._ctx || {}, simNow = null) {
    let raw = ctx && ctx.hazards;
    if (raw === undefined && ctx && ctx.state) raw = ctx.state.hazards;
    const out = [];
    if (raw === undefined || raw === null) {
      for (const h of HAZARD_REGIONS) out.push({ ...h, phase: 'region', remainSec: null });
      return out;
    }
    if (!Array.isArray(raw)) return out;
    for (const ev of raw) {
      if (!ev || typeof ev !== 'object' || !Number.isFinite(Number(ev.x)) || !Number.isFinite(Number(ev.z))) continue;
      let phase = ev.phase || 'upcoming';
      let remain = Number.isFinite(Number(ev.remainSec)) ? Math.max(0, Number(ev.remainSec)) : null;
      const start = Number(ev.start), warningSec = numOr(ev.warningSec, 0), end = Number(ev.end);
      if (simNow != null && Number.isFinite(start) && Number.isFinite(end)) {
        if (simNow < start) { phase = 'upcoming'; remain = start - simNow; }
        else if (simNow < start + warningSec) { phase = 'warning'; remain = start + warningSec - simNow; }
        else if (simNow < end) { phase = 'active'; remain = end - simNow; }
        else continue;
      } else if (phase === 'ended') continue;
      out.push({ ...ev, phase, remainSec: remain });
    }
    return out;
  }

  _tracks(ctx = this._ctx || {}, others = this._others(ctx), teammates = this._teammateSet(ctx, others)) {
    const out = [];
    if (!teammates.size) return out;
    const norm = (arr) => {
      if (!Array.isArray(arr)) return [];
      const pts = [];
      for (const p of arr) {
        let x, z;
        if (Array.isArray(p)) { x = Number(p[0]); z = Number(p[1]); }
        else if (p && typeof p === 'object') { x = Number(p.x); z = Number(p.z); }
        if (Number.isFinite(x) && Number.isFinite(z)) pts.push({ x, z });
      }
      return pts.slice(-MAX_TRACK_POINTS);
    };
    const seen = new Set();
    const add = (id, arr) => {
      const pts = norm(arr);
      if (pts.length < 2) return;
      const key = String(id);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ id: key, points: pts });
    };
    const mates = others.filter((p) => teammates.has(String(p.id)));
    if (Array.isArray(ctx.track)) {
      const sel = this._selectedId != null ? mates.find((p) => String(p.id) === String(this._selectedId)) : null;
      const owner = sel || mates[0];
      if (owner) add(owner.id, ctx.track);
    } else if (ctx.track && typeof ctx.track === 'object') {
      for (const [id, arr] of Object.entries(ctx.track)) if (teammates.has(String(id))) add(id, arr);
    }
    for (const p of mates) {
      const arr = (p.teamInfo && p.teamInfo.track) || p.track;
      if (Array.isArray(arr)) add(p.id, arr);
    }
    return out;
  }

  // ── 生命周期与对外 API ──

  isOpen() { return this._open; }

  /** 打开地图：重置为全图总览，清空本次待放置标点与临时标点。可同时传入 ctx。 */
  open(ctx) {
    if (this._destroyed) return false;
    const overlay = this._el('overlay');
    this._open = true;
    if (overlay) {
      overlay.hidden = false;
      try { overlay.setAttribute('aria-hidden', 'false'); if (overlay.classList) overlay.classList.add('open'); } catch { /* noop */ }
    }
    this._selectedId = null;
    this._follow = null;
    this._pendingMark = null;
    this._localMarks = [];
    this._pointers.clear();
    this._drag = null;
    this._pinch = null;
    if (ctx) this._ingest(ctx);
    this._viewReady = false;
    this.resetView();
    this._syncAll(true);
    this._draw();
    this._startLoop();
    this._notify('onOpen');
    return true;
  }

  /** 关闭地图：停止动画、清空指针/跟踪/临时标点。 */
  close() {
    if (!this._open) return false;
    this._open = false;
    this._stopLoop();
    const overlay = this._el('overlay');
    if (overlay) {
      overlay.hidden = true;
      try { overlay.setAttribute('aria-hidden', 'true'); if (overlay.classList) overlay.classList.remove('open'); } catch { /* noop */ }
    }
    const hadSelection = this._selectedId != null;
    this._selectedId = null;
    this._follow = null;
    this._pendingMark = null;
    this._localMarks = [];
    this._pointers.clear();
    this._drag = null;
    this._pinch = null;
    try { const c = this._el('canvas'); if (c && c.style) c.style.cursor = 'grab'; if (this._doc && this._doc.activeElement === c && typeof c.blur === 'function') c.blur(); } catch { /* noop */ }
    this._syncMarkButtons();
    this._renderHint();
    if (hadSelection) this._notify('onSelectPlayer', null, null, { source: 'close' });
    this._notify('onClose');
    return true;
  }

  toggle(ctx) { return this._open ? this.close() : this.open(ctx); }

  /** 每帧/每秒由 main 调用：更新位置、跟踪、名单、状态与绘制。 */
  update(ctx) {
    if (this._destroyed) return;
    if (!ctx || typeof ctx !== 'object') return;
    this._ingest(ctx);
    if (!this._open) return;
    this._followCtx();
    this._syncAll(false);
    if (!this._raf) this._draw();
  }

  _ingest(ctx) {
    this._ctx = ctx;
    const now = this._now();
    const sim = this._simBase(ctx);
    if (sim != null) {
      if (this._lastSim != null) this._simAdvancing = sim > this._lastSim + 1e-9;
      else this._simAdvancing = false;
      this._lastSim = sim;
    } else {
      this._simAdvancing = false;
    }
    this._recvAt = now;
    // 倒地求助截止：同一倒事件沿用首次截止；暂停/回退时以最新 remainingSec 为准。
    const deadlines = new Map();
    for (const p of this._others(ctx)) {
      if (!p.down) continue;
      const raw = Number(p.down.remainingSec);
      if (!Number.isFinite(raw)) continue;
      const key = String(p.id);
      const id = p.down.id != null ? String(p.down.id) : 'down';
      const prev = this._downDeadlines && this._downDeadlines.get(key);
      const base = sim != null ? sim : 0;
      if (prev && prev.id === id && this._simAdvancing) deadlines.set(key, prev);
      else deadlines.set(key, { id, deadline: base + Math.max(0, raw) });
    }
    this._downDeadlines = deadlines;
  }

  _followCtx() {
    const ctx = this._ctx || {};
    const self = this._selfInfo(ctx);
    if (this._follow === 'self') {
      if (self) { this._view.cx = self.x; this._view.cz = self.z; this._clampCurrent(); }
      return;
    }
    if (this._follow != null) {
      const p = this._others(ctx).find((q) => String(q.id) === String(this._follow));
      if (p) {
        this._view.cx = Number(p.x); this._view.cz = Number(p.z); this._clampCurrent();
      } else {
        // 选中对象已离开/断线/不再可见：回到本人并通知调用方。
        const old = this._selectedId;
        this._selectedId = null;
        this._follow = self ? 'self' : null;
        if (self) { this._view.cx = self.x; this._view.cz = self.z; this._clampCurrent(); }
        if (old != null) this._notify('onSelectPlayer', null, null, { source: 'gone' });
      }
    }
  }

  _clampCurrent() {
    const { w, h } = this._measure();
    if (!(w > 0) || !(h > 0)) return;
    const v = clampView(this._view, w, h);
    this._view.cx = v.cx; this._view.cz = v.cz; this._view.scale = v.scale;
  }

  /** 设置视图（{cx,cz,scale} 或 (current)=>next）；默认停止跟踪。 */
  setView(next, { follow } = {}) {
    const cur = { ...this._view };
    let v = typeof next === 'function' ? next({ ...cur }) : next;
    if (!v || typeof v !== 'object') return this.getView();
    const merged = {
      cx: Number.isFinite(Number(v.cx)) ? Number(v.cx) : (Number.isFinite(Number(v.x)) ? Number(v.x) : cur.cx),
      cz: Number.isFinite(Number(v.cz)) ? Number(v.cz) : (Number.isFinite(Number(v.z)) ? Number(v.z) : cur.cz),
      scale: Number.isFinite(Number(v.scale)) && Number(v.scale) > 0 ? Number(v.scale) : cur.scale,
    };
    this._view = merged;
    this._follow = follow !== undefined ? follow : null;
    if (follow !== undefined) this._selectedId = follow === 'self' || follow == null ? null : follow;
    this._viewReady = true;
    this._clampCurrent();
    this._afterViewChange();
    return this.getView();
  }

  getView() {
    const { w, h } = this._measure();
    const fit = fitView(w, h);
    return { cx: this._view.cx, cz: this._view.cz, scale: this._view.scale, zoom: this._view.scale / fit.scale, follow: this._follow, selectedId: this._selectedId };
  }

  /** 全图总览：清空跟踪（保留选中高亮），不改变选择回调。 */
  resetView() {
    const { w, h } = this._measure();
    const f = fitView(w, h);
    this._view = { cx: f.cx, cz: f.cz, scale: f.scale };
    this._viewReady = true;
    this._follow = null;
    this._afterViewChange();
    return this.getView();
  }

  /** 回到本人：选中本人并跟踪，必要时放大到全图约 2.2 倍。 */
  locateSelf() {
    const ctx = this._ctx || {};
    const self = this._selfInfo(ctx);
    const had = this._selectedId != null;
    this._selectedId = null;
    this._follow = 'self';
    if (self) {
      const { w, h } = this._measure();
      const fit = fitView(w, h);
      const lim = zoomLimits(w, h);
      const target = clamp(Math.max(this._view.scale, fit.scale * 2.2), lim.min, lim.max);
      this._view.scale = target;
      this._view.cx = self.x; this._view.cz = self.z;
      this._viewReady = true;
      this._clampCurrent();
    } else {
      const { w, h } = this._measure();
      const f = fitView(w, h);
      this._view = { cx: f.cx, cz: f.cz, scale: f.scale };
      this._viewReady = true;
    }
    if (had) this._notify('onSelectPlayer', null, null, { source: 'locate' });
    if (this._open) { this._syncAll(false); this._afterViewChange(); }
    return true;
  }

  /** 选中并跟踪某位真人（id 来自 ctx.players）；传 null 等价于回到本人。 */
  selectPlayer(id, { source = 'api' } = {}) {
    if (id == null || id === '') { this.locateSelf(); return true; }
    const ctx = this._ctx || {};
    const self = this._selfInfo(ctx);
    if (self && self.id != null && String(self.id) === String(id)) { this.locateSelf(); return true; }
    const p = this._others(ctx).find((q) => String(q.id) === String(id)) || null;
    this._selectedId = p ? p.id : id;
    this._follow = this._selectedId;
    if (p) {
      const { w, h } = this._measure();
      const fit = fitView(w, h);
      const lim = zoomLimits(w, h);
      this._view.scale = clamp(Math.max(this._view.scale, fit.scale * 2.2), lim.min, lim.max);
      this._view.cx = Number(p.x); this._view.cz = Number(p.z);
      this._viewReady = true;
      this._clampCurrent();
    }
    this._notify('onSelectPlayer', this._selectedId, p, { source });
    if (this._open) { this._syncAll(false); this._afterViewChange(); }
    return true;
  }

  /** 当前选中的真人 id，或 null。 */
  getSelected() { return this._selectedId; }

  /** 当前跟踪模式：null（自由查看）| 'self' | 玩家 id。 */
  getFollow() { return this._follow; }

  _afterViewChange() {
    if (!this._open) return;
    this._renderStatus();
    this._notify('onViewChange', this.getView());
    if (!this._raf) this._draw();
  }

  resize() {
    if (this._destroyed) return;
    const { w, h } = this._measure();
    if (!(w > 0) || !(h > 0)) return;
    if (!this._viewReady) { this.resetView(); return; }
    this._clampCurrent();
    if (this._follow === 'self' || this._follow != null) this._followCtx();
    this._renderStatus();
    if (!this._raf) this._draw();
  }

  // ── 缩放/平移 ──
  zoomBy(factor, { silent = false } = {}) {
    const f = Number(factor);
    if (!Number.isFinite(f) || f <= 0) return this._view.scale;
    const { w, h } = this._measure();
    const lim = zoomLimits(w, h);
    this._view.scale = clamp(this._view.scale * f, lim.min, lim.max);
    if (this._follow === 'self') { const s = this._selfInfo(); if (s) { this._view.cx = s.x; this._view.cz = s.z; } }
    else if (this._follow != null) { const p = this._others().find((q) => String(q.id) === String(this._follow)); if (p) { this._view.cx = Number(p.x); this._view.cz = Number(p.z); } }
    this._clampCurrent();
    if (!silent) this._afterViewChange();
    return this._view.scale;
  }

  /** 以画布像素 (sx,sy) 为锚点缩放（保持光标下世界点不动）。 */
  zoomAt(sx, sy, factor, { silent = false } = {}) {
    const f = Number(factor);
    if (!Number.isFinite(f) || f <= 0) return this._view.scale;
    const { w, h } = this._measure();
    if (!(w > 0) || !(h > 0)) return this._view.scale;
    const lim = zoomLimits(w, h);
    const before = mapToWorld(sx, sy, this._view, w, h);
    const nextScale = clamp(this._view.scale * f, lim.min, lim.max);
    this._view.scale = nextScale;
    this._view.cx = before.x - (sx - w / 2) / nextScale;
    this._view.cz = before.z - (sy - h / 2) / nextScale;
    this._viewReady = true;
    this._clampCurrent();
    if (!silent) this._afterViewChange();
    return nextScale;
  }

  _panBy(dx, dy) {
    const { w, h } = this._measure();
    if (!(w > 0) || !(h > 0)) return;
    this._view.cx += dx / this._view.scale;
    this._view.cz += dy / this._view.scale;
    this._follow = null;
    this._clampCurrent();
    this._afterViewChange();
  }

  // ── 指针/滚轮/键盘 ──
  _eventPos(e) {
    const c = this._el('canvas');
    let left = 0, top = 0;
    try { if (c && typeof c.getBoundingClientRect === 'function') { const r = c.getBoundingClientRect(); left = Number(r.left) || 0; top = Number(r.top) || 0; } } catch { /* noop */ }
    return { x: (Number(e && e.clientX) || 0) - left, y: (Number(e && e.clientY) || 0) - top };
  }

  _prevent(e) { try { if (e && e.cancelable !== false && typeof e.preventDefault === 'function') e.preventDefault(); } catch { /* noop */ } }

  handlePointerDown(e) {
    if (!this._open || !e) return;
    if (e.pointerType === 'mouse' && e.button != null && e.button !== 0) {
      this._prevent(e);
      return;
    }
    const canvas = this._el('canvas');
    if (!canvas) return;
    const id = e.pointerId != null ? e.pointerId : 0;
    const pos = this._eventPos(e);
    this._pointers.set(id, pos);
    try { if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(id); } catch { /* noop */ }
    if (this._pointers.size === 1) {
      this._drag = { id, startX: pos.x, startY: pos.y, lastX: pos.x, lastY: pos.y, moved: false };
      this._pinch = null;
    } else if (this._pointers.size >= 2) {
      this._drag = null;
      this._beginPinch();
    }
    this._prevent(e);
  }

  _beginPinch() {
    const pts = [...this._pointers.values()].slice(0, 2);
    if (pts.length < 2) { this._pinch = null; return; }
    this._pinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
      midX: (pts[0].x + pts[1].x) / 2, midY: (pts[0].y + pts[1].y) / 2,
    };
  }

  handlePointerMove(e) {
    if (!this._open || !e) return;
    const id = e.pointerId != null ? e.pointerId : 0;
    if (!this._pointers.has(id)) return;
    const pos = this._eventPos(e);
    this._pointers.set(id, pos);
    if (this._pointers.size >= 2) {
      const pts = [...this._pointers.values()].slice(0, 2);
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2, midY = (pts[0].y + pts[1].y) / 2;
      if (!this._pinch) this._beginPinch();
      const prev = this._pinch || { dist, midX, midY };
      const factor = dist / (prev.dist || 1);
      if (this._follow) {
        this.zoomBy(factor, { silent: true });
      } else {
        const { w, h } = this._measure();
        if (w > 0 && h > 0) {
          this._view.cx -= (midX - prev.midX) / this._view.scale;
          this._view.cz -= (midY - prev.midY) / this._view.scale;
          const lim = zoomLimits(w, h);
          const before = mapToWorld(midX, midY, this._view, w, h);
          this._view.scale = clamp(this._view.scale * factor, lim.min, lim.max);
          this._view.cx = before.x - (midX - w / 2) / this._view.scale;
          this._view.cz = before.z - (midY - h / 2) / this._view.scale;
          this._viewReady = true;
          this._clampCurrent();
        }
      }
      this._pinch = { dist, midX, midY };
      this._afterViewChange();
      this._prevent(e);
      return;
    }
    const drag = this._drag;
    if (!drag || drag.id !== id) return;
    const dx = pos.x - drag.lastX, dy = pos.y - drag.lastY;
    drag.lastX = pos.x; drag.lastY = pos.y;
    if (!drag.moved && Math.hypot(pos.x - drag.startX, pos.y - drag.startY) > 5) drag.moved = true;
    if (drag.moved) {
      this._view.cx -= dx / this._view.scale;
      this._view.cz -= dy / this._view.scale;
      this._follow = null;
      this._viewReady = true;
      this._clampCurrent();
      this._afterViewChange();
      this._prevent(e);
    }
  }

  handlePointerUp(e) {
    if (!e) return;
    const id = e.pointerId != null ? e.pointerId : 0;
    if (!this._pointers.has(id)) return;
    const pos = this._eventPos(e);
    this._pointers.delete(id);
    try { const c = this._el('canvas'); if (c && typeof c.releasePointerCapture === 'function') c.releasePointerCapture(id); } catch { /* noop */ }
    const drag = this._drag;
    if (drag && drag.id === id) {
      this._drag = null;
      if (!drag.moved && this._open) this._handleTap(pos.x, pos.y);
    }
    if (this._pointers.size === 1) {
      const [pid, p] = [...this._pointers.entries()][0];
      this._drag = { id: pid, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, moved: true };
      this._pinch = null;
    } else if (this._pointers.size === 0) {
      this._pinch = null; this._drag = null;
    }
  }

  handlePointerCancel(e) {
    const id = e && e.pointerId != null ? e.pointerId : 0;
    if (!this._pointers.has(id)) return;
    this._pointers.delete(id);
    if (this._pointers.size === 0) { this._pinch = null; this._drag = null; }
    else if (this._pointers.size === 1) {
      const [pid, p] = [...this._pointers.entries()][0];
      this._drag = { id: pid, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, moved: true };
      this._pinch = null;
    }
  }

  handleWheel(e) {
    if (!this._open || !e) return;
    this._prevent(e);
    let dy = Number(e.deltaY) || 0;
    if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= 400;
    const factor = clamp(Math.exp(-dy * 0.0014), 0.5, 2);
    if (Math.abs(factor - 1) < 1e-4) return;
    if (this._follow) { this.zoomBy(factor); return; }
    const pos = this._eventPos(e);
    this.zoomAt(pos.x, pos.y, factor);
  }

  handleKey(e) {
    if (!this._open || !e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
    const t = e.target;
    const tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return false;
    const key = e.key;
    let handled = true;
    if (key === 'Escape') { if (this._pendingMark) this.clearPendingMark(); else this.close(); }
    else if (key === '+' || key === '=') this.zoomBy(1.25);
    else if (key === '-' || key === '_') this.zoomBy(0.8);
    else if (key === '0') this.resetView();
    else if (key === 'Home') this.locateSelf();
    else if (key === 'ArrowLeft') this._panBy(-70, 0);
    else if (key === 'ArrowRight') this._panBy(70, 0);
    else if (key === 'ArrowUp') this._panBy(0, -70);
    else if (key === 'ArrowDown') this._panBy(0, 70);
    else handled = false;
    if (handled && typeof e.preventDefault === 'function') e.preventDefault();
    return handled;
  }

  /** 通用动作分发（按钮/测试）：zoom-in|zoom-out|locate|reset|close|open|toggle|cancel-mark|mark-*|… */
  handleAction(action, payload) {
    switch (action) {
      case 'zoom-in': this.zoomBy(1.25); return true;
      case 'zoom-out': this.zoomBy(0.8); return true;
      case 'locate': case 'recenter': case 'self': this.locateSelf(); return true;
      case 'reset': case 'fit': case 'overview': this.resetView(); return true;
      case 'close': return this.close();
      case 'open': return this.open(payload && payload.ctx ? payload.ctx : undefined);
      case 'toggle': return this.toggle(payload && payload.ctx ? payload.ctx : undefined);
      case 'cancel-mark': return this.cancelMark(payload && typeof payload === 'object' ? (payload.markId ?? payload.id) : payload);
      case 'cancel-pending': this.clearPendingMark(); return true;
      case 'mark': return this.beginMark(payload && typeof payload === 'object' ? payload.kind : payload);
      case 'mark-meet': return this.beginMark('meet');
      case 'mark-water': return this.beginMark('water');
      case 'mark-danger': return this.beginMark('danger');
      case 'select': this.selectPlayer(payload && typeof payload === 'object' ? payload.id : payload); return true;
      case 'zoom': this.zoomBy(Number(payload && typeof payload === 'object' ? payload.factor : payload) || 1); return true;
      case 'resize': this.resize(); return true;
      default: return false;
    }
  }

  handleMark(kind) { return this.beginMark(kind); }
  handleClick(e) { this._onOverlayClick(e); }

  // ── 标点 ──
  beginMark(kind) {
    if (!MARK_KINDS[kind]) return false;
    this._pendingMark = this._pendingMark === kind ? null : kind;
    this._syncMarkButtons();
    this._renderStatus();
    this._renderHint();
    this._setCursor(this._pendingMark ? 'crosshair' : 'grab');
    if (!this._raf) this._draw();
    return this._pendingMark || true;
  }

  clearPendingMark() {
    if (!this._pendingMark) return false;
    this._pendingMark = null;
    this._syncMarkButtons();
    this._renderStatus();
    this._renderHint();
    this._setCursor('grab');
    if (!this._raf) this._draw();
    return true;
  }

  cancelMark(markId) {
    if (markId == null) return false;
    const key = String(markId);
    const localIdx = this._localMarks.findIndex((m) => String(m.id) === key);
    if (localIdx >= 0) {
      this._localMarks.splice(localIdx, 1);
      this._renderMarkList(true);
      if (!this._raf) this._draw();
      return true;
    }
    if (typeof this.options.onCancelMark === 'function') {
      try { this.options.onCancelMark(markId); } catch (err) { this._lastNotifyError = err; return false; }
      return true;
    }
    return false;
  }

  _placeMark(kind, x, z) {
    if (!MARK_KINDS[kind]) return;
    const ctx = this._ctx || {};
    let accepted = true;
    if (typeof this.options.onMark === 'function') {
      try { accepted = this.options.onMark(kind, { x, z }) !== false; } catch (err) { this._lastNotifyError = err; accepted = false; }
    } else {
      const self = this._selfInfo(ctx);
      this._localMarks.push({
        id: 'local-' + (++this._localSeq), kind, x: +Number(x).toFixed(1), z: +Number(z).toFixed(1),
        ownerId: self && self.id != null ? self.id : 'me', ownerName: (self && self.name) || '我',
        createdAtSim: this._simBase(ctx) || 0, expiresSim: (this._simBase(ctx) || 0) + 120, label: null, local: true,
      });
    }
    if (accepted) this._pendingMark = null;
    this._syncMarkButtons();
    this._renderHint();
    this._renderStatus();
    this._renderMarkList(true);
    this._setCursor(this._pendingMark ? 'crosshair' : 'grab');
    if (!this._raf) this._draw();
  }

  _setCursor(cursor) {
    try { const c = this._el('canvas'); if (c && c.style) c.style.cursor = cursor; } catch { /* noop */ }
  }

  _handleTap(x, y) {
    const { w, h } = this._measure();
    if (!(w > 0) || !(h > 0)) return;
    if (this._pendingMark) {
      const world = mapToWorld(x, y, this._view, w, h);
      this._placeMark(this._pendingMark, world.x, world.z);
      return;
    }
    const hit = this._hitTestPlayer(x, y, w, h);
    if (hit === '__self__') { this.locateSelf(); return; }
    if (hit != null) { this.selectPlayer(hit, { source: 'map' }); return; }
    // 使用本帧避让后的标题范围。全图上相邻纪念石会靠得很近，选最近的菱形。
    let nearest = null, distance = 15;
    for (const marker of this._incidentHits) {
      const box = marker.label;
      if (box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        this.options.onReadIncident?.(marker.id);
        return;
      }
      const d = Math.hypot(marker.x - x, marker.y - y);
      if (d < distance) { nearest = marker; distance = d; }
    }
    if (nearest) { this.options.onReadIncident?.(nearest.id); return; }
    const memorial = this._memorialHits.find(p => Math.hypot(p.x-x, p.y-y) < 13);
    if (memorial) this.options.onMemorial?.(memorial.record);
  }

  _markerLayout(ctx, w, h) {
    const self = this._selfInfo(ctx);
    const others = this._others(ctx);
    const teammates = this._teammateSet(ctx, others);
    const sorted = [...others].sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    const pts = [];
    let selfScreen = null;
    if (self) { selfScreen = worldToMap(self.x, self.z, this._view, w, h); pts.push({ id: '__self__', x: selfScreen.x, y: selfScreen.y }); }
    const truePos = new Map();
    for (const p of sorted) {
      const s = worldToMap(Number(p.x), Number(p.z), this._view, w, h);
      truePos.set(String(p.id), s);
      pts.push({ id: String(p.id), x: s.x, y: s.y });
    }
    const spread = spreadMarkers(pts, { minDist: 17, ring: 16 });
    const selfLayout = self ? { p: self, ...(spread.get('__self__') || { x: selfScreen.x, y: selfScreen.y, dx: 0, dy: 0 }), trueX: selfScreen.x, trueY: selfScreen.y } : null;
    const list = sorted.map((p) => {
      const key = String(p.id);
      const t = truePos.get(key);
      const mk = spread.get(key) || { x: t.x, y: t.y, dx: 0, dy: 0 };
      return { p, key, mk, trueX: t.x, trueY: t.y, teammate: teammates.has(key) };
    });
    return { self: selfLayout, others: list, teammates, sorted };
  }

  _hitTestPlayer(x, y, w, h) {
    const ctx = this._ctx || {};
    const layout = this._markerLayout(ctx, w, h);
    let best = null, bestD = 20;
    if (layout.self) {
      const d = Math.hypot(layout.self.x - x, layout.self.y - y);
      if (d <= 16) { best = '__self__'; bestD = d; }
    }
    for (const it of layout.others) {
      const d = Math.hypot(it.mk.x - x, it.mk.y - y);
      if (d < bestD - 1e-9 || (Math.abs(d - bestD) < 1e-9 && best != null && it.key < String(best))) { best = it.p.id; bestD = d; }
    }
    return best;
  }

  // ── DOM：点击、名单、标点列表、状态、图例 ──
  _onOverlayClick(e) {
    const target = e && e.target;
    if (!target) return;
    const attr = (n, k) => { try { return typeof n.getAttribute === 'function' ? n.getAttribute(k) : null; } catch { return null; } };
    const actionEl = this._closest(target, (n) => attr(n, 'data-map-action') != null || ['mapClose', 'mapZoomIn', 'mapZoomOut', 'mapRecenter', 'mapReset', 'mapFit', 'mapLocate'].includes(n && n.id));
    if (actionEl) {
      let action = attr(actionEl, 'data-map-action');
      if (!action) action = { mapClose: 'close', mapZoomIn: 'zoom-in', mapZoomOut: 'zoom-out', mapRecenter: 'locate', mapReset: 'reset', mapFit: 'reset', mapLocate: 'locate' }[actionEl.id];
      if (action === 'cancel-mark') { this.cancelMark(attr(actionEl, 'data-mark-id')); return; }
      if (action === 'select') { this.selectPlayer(attr(actionEl, 'data-player-id')); return; }
      if (action === 'zoom-in' || action === 'zoom-out' || action === 'locate' || action === 'recenter' || action === 'self' || action === 'reset' || action === 'fit' || action === 'close' || action === 'cancel-pending') {
        this.handleAction(action);
        return;
      }
    }
    const markEl = this._closest(target, (n) => attr(n, 'data-mark') != null);
    if (markEl) { this.beginMark(attr(markEl, 'data-mark')); return; }
    const teamList = this._el('teamList');
    const playerEl = this._closest(target, (n) => attr(n, 'data-player-id') != null && (!teamList || this._contains(teamList, n)));
    if (playerEl) { this.selectPlayer(attr(playerEl, 'data-player-id'), { source: 'list' }); return; }
    // 名单被替换或未包裹时，允许 overlay 内任意 data-player-id。
    const anyPlayer = this._closest(target, (n) => attr(n, 'data-player-id') != null && attr(n, 'data-mark') == null && attr(n, 'data-map-action') == null);
    if (anyPlayer) this.selectPlayer(attr(anyPlayer, 'data-player-id'), { source: 'list' });
  }

  _teamRowModel(p, ctx, self, teammates, simBase) {
    const key = String(p.id);
    const teammate = teammates.has(key);
    const info = p.teamInfo || {};
    const selected = this._selectedId != null && String(this._selectedId) === key;
    const state = this._playerState(p, ctx, simBase);
    const name = p.name != null && String(p.name) !== '' ? String(p.name) : '无名行者';
    const distText = self ? `${mapDistance(self, p)} 游戏米` : '距离 —';
    const dirText = self ? (mapDistance(self, p) === 0 ? '就在身边' : compassLabel(self, p)) : '方向 —';
    let tempText;
    if (Number.isFinite(Number(info.temp))) tempText = `体温 ${Number(info.temp).toFixed(1)}°`;
    else if (teammate) tempText = '体温 —';
    else tempText = '体温未共享';
    const age = this._syncAgeSec(p, simBase);
    let syncText = age == null ? '最后同步：未知' : `最后同步：${age < 1 ? '刚刚' : Math.round(age) + ' 秒前'}`;
    if (state.offline) syncText += ' · 最后已知位置';
    let stateLabel = state.label;
    if (state.sos && state.remaining != null) stateLabel += state.state === 'down' ? ` · SOS ${Math.max(0, Math.ceil(state.remaining))} 秒` : ` · 剩 ${Math.max(0, Math.ceil(state.remaining))} 秒`;
    if (teammate) stateLabel = '队友 · ' + stateLabel;
    return {
      key, name, teammate, selected, state: state.state, sos: state.sos, offline: state.offline,
      stateLabel, distText, dirText, tempText, syncText,
    };
  }

  _teamRowHtml(r) {
    const cls = `map-player${r.teammate ? ' is-teammate' : ''}${r.selected ? ' active selected' : ''}`;
    return `<button type="button" class="${cls}" data-player-id="${escAttr(r.key)}" data-teammate="${r.teammate ? 'true' : 'false'}" data-selected="${r.selected ? 'true' : 'false'}" data-state="${escAttr(r.state)}" data-sos="${r.sos ? 'true' : 'false'}" aria-pressed="${r.selected ? 'true' : 'false'}" title="点击定位并跟踪：${escAttr(r.name)}">`
      + `<span class="mp-dot" data-role="${r.teammate ? 'mate' : 'stranger'}" aria-hidden="true"></span>`
      + `<span class="mp-main"><span class="mp-line"><b class="mp-name">${esc(r.name)}</b><span class="mp-state" data-state="${escAttr(r.state)}">${esc(r.stateLabel)}</span></span>`
      + `<span class="mp-meta"><span class="mp-dist">${esc(r.distText)}</span> · <span class="mp-dir">${esc(r.dirText)}</span> · <span class="mp-temp">${esc(r.tempText)}</span></span>`
      + `<span class="mp-sync">${esc(r.syncText)}</span></span></button>`;
  }

  _cacheTeamRows(box) {
    try {
      if (!box || typeof box.querySelectorAll !== 'function') return null;
      const map = new Map();
      for (const row of Array.from(box.querySelectorAll('[data-player-id]') || [])) {
        const key = row.getAttribute && row.getAttribute('data-player-id');
        if (key == null || typeof row.querySelector !== 'function') return null;
        const ref = { row, name: row.querySelector('.mp-name'), state: row.querySelector('.mp-state'), dist: row.querySelector('.mp-dist'), dir: row.querySelector('.mp-dir'), temp: row.querySelector('.mp-temp'), sync: row.querySelector('.mp-sync') };
        if (!ref.name || !ref.state || !ref.dist || !ref.dir || !ref.temp || !ref.sync) return null;
        map.set(String(key), ref);
      }
      return map.size ? map : null;
    } catch { return null; }
  }

  _setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }

  _renderTeamDom(force = false) {
    const box = this._el('teamList');
    if (!box) return;
    const ctx = this._ctx || {};
    const self = this._selfInfo(ctx);
    const others = this._others(ctx);
    const teammates = this._teammateSet(ctx, others);
    const simBase = this._simBase(ctx);
    const sorted = [...others].sort((a, b) => {
      const at = teammates.has(String(a.id)) ? 0 : 1, bt = teammates.has(String(b.id)) ? 0 : 1;
      if (at !== bt) return at - bt;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    });
    if (!sorted.length) {
      if (force || this._teamSig !== 'empty' || !box.innerHTML) {
        box.innerHTML = '<p class="map-empty">暂未发现其他行者。组队或同房真人会显示在这里；NPC 与背景行者不会列入。</p>';
        this._teamSig = 'empty'; this._teamTextSig = ''; this._teamRows = null;
      }
      return;
    }
    const rows = sorted.map((p) => this._teamRowModel(p, ctx, self, teammates, simBase));
    const structSig = 'v1|' + rows.map((r) => [r.key, r.teammate ? 1 : 0, r.selected ? 1 : 0, r.state, r.sos ? 1 : 0].join(',')).join(';');
    const textSig = rows.map((r) => [r.key, r.name, r.stateLabel, r.distText, r.dirText, r.tempText, r.syncText].join(',')).join(';');
    const rebuild = () => {
      box.innerHTML = rows.map((r) => this._teamRowHtml(r)).join('');
      this._teamSig = structSig; this._teamTextSig = textSig;
      this._teamRows = this._cacheTeamRows(box);
    };
    if (force || structSig !== this._teamSig || !this._teamRows) { rebuild(); return; }
    if (textSig === this._teamTextSig) return;
    let ok = true;
    for (const r of rows) {
      const ref = this._teamRows.get(r.key);
      if (!ref) { ok = false; break; }
      this._setText(ref.name, r.name);
      this._setText(ref.state, r.stateLabel);
      this._setText(ref.dist, r.distText);
      this._setText(ref.dir, r.dirText);
      this._setText(ref.temp, r.tempText);
      this._setText(ref.sync, r.syncText);
      try { if (ref.row.setAttribute) ref.row.setAttribute('title', `点击定位并跟踪：${r.name}`); } catch { /* noop */ }
    }
    if (!ok) rebuild(); else this._teamTextSig = textSig;
  }

  _renderMarkList(force = false) {
    const box = this._el('markList');
    if (!box) return;
    const ctx = this._ctx || {};
    const simBase = this._simBase(ctx);
    const marks = this._activeMarks(ctx, simBase);
    if (!marks.length) {
      const empty = '<p class="map-empty">还没有标记。集合点、水源与危险处会带发起人与时效。</p>';
      if (force || this._markSig !== 'empty') { box.innerHTML = empty; this._markSig = 'empty'; }
      return;
    }
    const selfId = ctx.self && ctx.self.id != null ? String(ctx.self.id) : null;
    const rows = marks.map((m) => {
      const kind = MARK_KINDS[m.kind] || MARK_KINDS.meet;
      const id = String(m.id != null ? m.id : `${kind.kind}-${m.x}-${m.z}`);
      const isMine = selfId != null && m.ownerId != null && String(m.ownerId) === selfId;
      // 自己的标点始终显示"取消"（未提供 onCancelMark 时点击不产生副作用；本地临时标点可直接取消）。
      const canCancel = isMine;
      const rem = Number.isFinite(Number(m.expiresSim)) && simBase != null ? Math.max(0, Math.ceil(Number(m.expiresSim) - simBase)) : null;
      const owner = m.ownerName != null && String(m.ownerName) !== '' ? String(m.ownerName) : '队友';
      const html = `<div class="map-mark-row" data-mark-id="${escAttr(id)}" data-kind="${escAttr(kind.kind)}">`
        + `<span class="mm-kind" data-kind="${escAttr(kind.kind)}">${esc(kind.short)}</span>`
        + `<b class="mm-owner">${m.teamId === null && isMine ? '仅自己' : esc(owner)}</b>`
        + (m.label ? `<span class="mm-label">${esc(m.label)}</span>` : '')
        + `<span class="mm-remain">${rem != null ? `剩余 ${rem} 秒` : '时效未知'}</span>`
        + (canCancel ? `<button type="button" class="map-mark-cancel" data-map-action="cancel-mark" data-mark-id="${escAttr(id)}" aria-label="取消${esc(kind.short)}标记">取消</button>` : '')
        + '</div>';
      return { id, html };
    });
    const sig = rows.map((r) => r.html).join('\n');
    if (!force && sig === this._markSig) return;
    box.innerHTML = rows.map((r) => r.html).join('');
    this._markSig = sig;
  }

  _syncMarkButtons() {
    const box = this._el('markButtons');
    let btns = [];
    try {
      if (box && typeof box.querySelectorAll === 'function') btns = Array.from(box.querySelectorAll('[data-mark]') || []);
      else if (this._doc && typeof this._doc.querySelectorAll === 'function') btns = Array.from(this._doc.querySelectorAll('#mapMarkButtons [data-mark]') || []);
    } catch { btns = []; }
    for (const b of btns) {
      let kind = null;
      try { kind = b.getAttribute('data-mark'); } catch { kind = null; }
      const on = !!kind && this._pendingMark === kind;
      try { if (b.classList) b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } catch { /* noop */ }
    }
  }

  _renderHint() {
    const hint = this._el('hint');
    if (!hint || typeof hint.querySelector !== 'function' || !this._doc) return;
    try {
      let span = hint.querySelector('.map-pending-hint');
      if (this._pendingMark) {
        if (!span && typeof this._doc.createElement === 'function') {
          span = this._doc.createElement('span');
          span.className = 'map-pending-hint';
          hint.appendChild(span);
        }
        if (span) {
          const text = `正在放置「${MARK_KINDS[this._pendingMark].name}」：点击地图落点 · Esc 取消`;
          if (span.textContent !== text) span.textContent = text;
          span.hidden = false;
          if (span.style) span.style.color = '#ffe0b8';
        }
      } else if (span) {
        span.hidden = true;
        span.textContent = '';
      }
    } catch { /* noop */ }
  }

  _renderStatus() {
    const el = this._el('status');
    if (!el) return;
    const ctx = this._ctx || {};
    const { w, h } = this._measure();
    const fit = fitView(w, h);
    const zoom = this._view.scale / fit.scale;
    const self = this._selfInfo(ctx);
    const altitude = Number.isFinite(ctx.altitude) ? '海拔 ' + Math.round(ctx.altitude) + ' m' : '';
    const next = ctx.nextId ? byId[ctx.nextId] : null;
    const badge = this._doc?.getElementById?.('markScope');
    const scope = self?.team ? '新标记本队可见' : '仅自己可见';
    if (badge && badge.textContent !== scope) badge.textContent = scope;
    const others = this._others(ctx);
    let followText = '自由查看';
    if (this._follow === 'self') followText = '跟踪：本人';
    else if (this._follow != null) {
      const p = others.find((q) => String(q.id) === String(this._follow));
      followText = `跟踪：${p ? p.name : this._follow}`;
    }
    const parts = [altitude];
    if (next) parts.push('下一站 ' + next.name);
    if (w > 560) {
      const drinkable = this._waterList(ctx).filter(s => !s.dry && s.remaining > 0);
      if (drinkable.length && self) {
        const near = Math.min(...drinkable.map(s => mapDistance(self,s)));
        if (near < 2000) parts.push('最近水源 ' + near + ' m');
      }
      parts.push('×' + zoom.toFixed(1));
    }
    if (this._follow != null || w > 560) parts.push(followText);
    let text = parts.filter(Boolean).join(' · ');
    const simBase = this._simBase(ctx);
    const sos = [];
    for (const p of others) {
      const st = this._playerState(p, ctx, simBase);
      if (!st.sos) continue;
      const nm = p.name || '队友';
      if (st.state === 'down') sos.push(`SOS ${nm}${st.remaining != null ? ' 剩 ' + Math.max(0, Math.ceil(st.remaining)) + ' 秒' : ''}`);
      else sos.push(`求助 ${nm}${st.remaining != null ? ' 剩 ' + Math.max(0, Math.ceil(st.remaining)) + ' 秒' : ''}`);
    }
    if (sos.length) text += ' · ' + sos.join(' / ');
    if (this._pendingMark) text += ` · 正在放置：${MARK_KINDS[this._pendingMark].name}（点击地图落点，Esc 取消）`;
    if (this._statusCache !== text) { this._statusCache = text; el.textContent = text; }
    try {
      if (el.dataset) {
        el.dataset.zoom = zoom.toFixed(2);
        el.dataset.scale = String(round1(this._view.scale));
        el.dataset.cx = String(Math.round(this._view.cx));
        el.dataset.cz = String(Math.round(this._view.cz));
        el.dataset.follow = this._follow == null ? 'free' : String(this._follow);
        el.dataset.selected = this._selectedId == null ? '' : String(this._selectedId);
        el.dataset.sos = String(sos.length);
      }
    } catch { /* noop */ }
  }

  _ensureLegend() {
    if (this._legendReady) return;
    const legend = this._el('legend');
    if (!legend) return;
    this._legendReady = true;
    try {
      if (legend.innerHTML != null && String(legend.innerHTML).trim() !== '') return; // 保留静态图例
      legend.innerHTML = [
        '<span class="legend-item"><i class="lg lg-me" aria-hidden="true">▲</i>本人 · 白色箭头</span>',
        '<span class="legend-item"><i class="lg lg-mate" aria-hidden="true">◉</i>队友 · 琥珀圈</span>',
        '<span class="legend-item"><i class="lg lg-real" aria-hidden="true">●</i>同房真人 · 冰蓝点</span>',
        '<span class="legend-item"><i class="lg lg-sos" aria-hidden="true">!</i>求救 · SOS</span>',
        '<span class="legend-item"><i class="lg lg-meet" aria-hidden="true">⚑</i>集合点</span>',
        '<span class="legend-item"><i class="lg lg-water" aria-hidden="true">◆</i>水源 · 灰色已空</span>',
        '<span class="legend-item"><i class="lg lg-danger" aria-hidden="true">▲</i>危险区 · 预警/生效</span>',
        '<span class="legend-item"><i class="lg lg-camp" aria-hidden="true">⌂</i>营地 / 峰 / 湖</span>',
        '<span class="legend-item"><i class="lg lg-route" aria-hidden="true">━</i>上山与越脊</span>',
        '<span class="legend-item"><i class="lg lg-down" aria-hidden="true">━</i>湖后下山</span>',
        '<span class="legend-item"><i class="lg lg-branch" aria-hidden="true">┄</i>背风支路与林侧绕道</span>',
      ].join('');
    } catch { /* noop */ }
  }

  _syncAll(force) {
    this._renderTeamDom(force);
    this._renderMarkList(force);
    this._syncMarkButtons();
    this._renderStatus();
    this._renderHint();
    this._ensureLegend();
  }

  // ── 动画循环 ──
  _startLoop() {
    if (this._raf || this._destroyed) return;
    if (this.options.autoAnimate === false) return;
    if (this._prefersReducedMotion(this._ctx)) return; // 静态模式：由 update() 驱动重绘
    const raf = this._win && typeof this._win.requestAnimationFrame === 'function' ? this._win.requestAnimationFrame.bind(this._win) : (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    if (!raf) return;
    let lastPaint = -Infinity;
    const tick = (now) => {
      this._raf = null;
      if (!this._open || this._destroyed) return;
      if (now - lastPaint >= 32) {
        lastPaint = now;
        this._draw();
      }
      if (!this._open || this._destroyed) return;
      this._raf = raf(tick);
    };
    this._raf = raf(tick);
  }

  _stopLoop() {
    const caf = this._win && typeof this._win.cancelAnimationFrame === 'function' ? this._win.cancelAnimationFrame.bind(this._win) : (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
    if (this._raf != null && caf) { try { caf(this._raf); } catch { /* noop */ } }
    this._raf = null;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._open = false;
    this._stopLoop();
    for (const l of this._listeners) { try { l.target.removeEventListener(l.type, l.fn, l.opts); } catch { /* noop */ } }
    this._listeners = [];
    try { if (this._observer) this._observer.disconnect(); } catch { /* noop */ }
    this._observer = null;
    this._pointers.clear();
    this._bound = false;
  }

  // ═══════════════════════════ 绘制 ═══════════════════════════

  _draw() {
    const canvas = this._el('canvas');
    if (!canvas || !this._open) return;
    let g = null;
    try { g = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null; } catch { g = null; }
    if (!g || typeof g.beginPath !== 'function') return;
    const { w, h, dpr } = this._measure();
    if (!(w > 0) || !(h > 0)) return;
    const ctx = this._ctx || {};
    const now = this._now();
    const reduced = this._prefersReducedMotion(ctx);
    const simNow = this._simNow(ctx, reduced);
    try {
      const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      if (typeof g.setTransform === 'function') g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.save();
      g.lineJoin = 'round'; g.lineCap = 'round'; g.textBaseline = 'middle';
      const view = this._view;
      const toMap = (x,z) => ({x:(x-view.cx)*view.scale+w/2, y:(z-view.cz)*view.scale+h/2});
      // Cache the expensive static layer while team positions and forecasts update.
      const base = g.canvas && this._win?.Image
        ? (this._base ??= this._doc.createElement('canvas')) : null;
      const key = [bw,bh,dpr,view.scale,view.cx,view.cz,this._relief?.naturalWidth].join(':');
      if (!base || key !== this._baseKey) {
        if (base) { base.width = bw; base.height = bh; }
        const ctx2d = base?.getContext('2d') || g;
        if (base) ctx2d.setTransform(dpr,0,0,dpr,0,0);
        ctx2d.lineJoin='round';ctx2d.lineCap='round';
        this._paintBackground(ctx2d,w,h);
        this._paintGrid(ctx2d,view,w,h);
        this._paintRoute(ctx2d,toMap,view);
        this._paintFork(ctx2d,toMap);
        this._baseKey = key;
      }
      if (base) g.drawImage(base,0,0,w,h);
      const labelItems = [];
      const edgeDraws = [];
      this._paintHazards(g, ctx, simNow, toMap, w, h, labelItems);
      this._paintWaters(g, ctx, toMap, w, h, labelItems);
      this._paintNarrative(g, ctx, toMap, w, h, labelItems);
      this._paintMemorials(g, ctx, toMap, w, h, labelItems);
      this._paintMarks(g, ctx, simNow, toMap, w, h, labelItems);
      this._paintWaypoints(g, toMap, w, h, labelItems, ctx);
      this._paintTracks(g, ctx, toMap, w, h);
      this._paintPlayers(g, ctx, toMap, w, h, simNow, now, reduced, labelItems, edgeDraws);
      this._paintEdgeArrows(g, edgeDraws, w, h);
      this._paintLabels(g, labelItems, w, h);
      this._paintScaleBar(g, view, w, h);
      g.restore();
    } catch (err) {
      this._drawError = err;
      if (typeof console !== 'undefined' && !this._warnedDraw) { this._warnedDraw = true; try { console.warn('[map-view] draw failed:', err); } catch { /* noop */ } }
    }
  }

  _paintBackground(g, w, h) {
    // 漫漫长夜风格：冷雪炭灰手绘勘测底图（去深蓝渐变）
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#cfd6db');
    bg.addColorStop(0.5, '#c6ced4');
    bg.addColorStop(1, '#bcc5cc');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const tile = this._relief, view = this._view;
    if (tile?.complete && tile.naturalWidth) {
      g.save();
      g.globalAlpha = 0.34;
      g.filter = 'grayscale(100%) contrast(134%)';
      const p = worldToMap(-WORLD_W / 2, -WORLD_D / 2, view, w, h);
      g.drawImage(tile, p.x, p.y, WORLD_W * view.scale, WORLD_D * view.scale);
      g.restore();
    }
  }

  _paintGrid(g, view, w, h) {
    const scale = view.scale;
    if (!(scale > 0)) return;
    let step = 50;
    for (const s of [25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]) { step = s; if (s * scale >= 54) break; }
    const left = view.cx - w / 2 / scale, right = view.cx + w / 2 / scale;
    const top = view.cz - h / 2 / scale, bottom = view.cz + h / 2 / scale;
    g.save();
    g.lineWidth = 1;
    const x0 = Math.floor(left / step) * step;
    for (let x = x0; x <= right; x += step) {
      const sx = Math.round(worldToMap(x, view.cz, view, w, h).x) + 0.5;
      const major = Math.round(x / step) % 5 === 0;
      g.strokeStyle = major ? 'rgba(18,24,28,0.12)' : 'rgba(18,24,28,0.05)';
      g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, h); g.stroke();
    }
    const z0 = Math.floor(top / step) * step;
    for (let z = z0; z <= bottom; z += step) {
      const sy = Math.round(worldToMap(view.cx, z, view, w, h).y) + 0.5;
      const major = Math.round(z / step) % 5 === 0;
      g.strokeStyle = major ? 'rgba(18,24,28,0.12)' : 'rgba(18,24,28,0.05)';
      g.beginPath(); g.moveTo(0, sy); g.lineTo(w, sy); g.stroke();
    }
    g.restore();
  }

  _routePath(g, toMap, samples) {
    g.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const s = toMap(p[0], p[2]);
      if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y);
    }
  }

  _paintRoute(g, toMap, view) {
    g.save();
    this._routePath(g, toMap, ROUTE_SAMPLES);
    g.strokeStyle = 'rgba(242,245,247,0.48)'; g.lineWidth = 6.2; g.stroke();
    this._routePath(g, toMap, ROUTE_SAMPLES);
    g.strokeStyle = '#14191e'; g.lineWidth = 3.0; g.stroke();
    // 拔仙台后下撤段以深青灰实线区分
    this._routePath(g, toMap, ROUTE_SAMPLES.slice(ROUTE_SAMPLES.findIndex(p => p[3] >= byId.summit.s)));
    g.strokeStyle = '#255c73'; g.lineWidth = 3.2; g.stroke();
    // 起点 / 终点与拔仙台主峰刻度
    const a = toMap(ROUTE_SAMPLES[0][0], ROUTE_SAMPLES[0][2]);
    const b = toMap(ROUTE_SAMPLES[ROUTE_SAMPLES.length - 1][0], ROUTE_SAMPLES[ROUTE_SAMPLES.length - 1][2]);
    g.fillStyle = '#14191e'; g.strokeStyle = '#f2f5f7'; g.lineWidth = 1.6;
    for (const p of [a, b]) { g.beginPath(); g.arc(p.x, p.y, 4.4, 0, Math.PI * 2); g.fill(); g.stroke(); }
    const sum = toMap(byId.summit.x, byId.summit.z);
    g.fillStyle = '#d43b3b'; g.beginPath(); g.arc(sum.x, sum.y, 5, 0, Math.PI * 2); g.fill(); g.stroke();
    g.restore();
  }

  _paintFork(g, toMap) {
    g.save();
    for (const line of [fork, descentFork]) {
      this._routePath(g, toMap, line);
      g.strokeStyle = 'rgba(242,245,247,0.52)'; g.lineWidth = 4.4; g.stroke();
      g.strokeStyle = '#3a4c59'; g.lineWidth = 2.0; g.setLineDash([7, 5]); g.stroke();
      g.setLineDash([]);
    }
    g.restore();
  }

  _paintHazards(g, ctx, simNow, toMap, w, h, labelItems) {
    const list = this._hazardList(ctx, simNow);
    for (const ev of list) {
      const p = toMap(Number(ev.x), Number(ev.z));
      const r = Math.max(5, numOr(ev.radius, 60) * this._view.scale);
      if (p.x + r < -30 || p.x - r > w + 30 || p.y + r < -30 || p.y - r > h + 30) continue;
      const color = HAZARD_COLOR[ev.kind] || '#ff9f8a';
      const phase = ev.phase;
      const fillA = phase === 'active' ? 0.22 : phase === 'warning' ? 0.13 : phase === 'upcoming' ? 0.06 : 0.035;
      const lineA = phase === 'active' ? 0.95 : phase === 'warning' ? 0.85 : phase === 'upcoming' ? 0.55 : 0.32;
      g.save();
      g.beginPath();
      if (ev.kind==='rockfall') {
        for(const corner of laneCorners(rockLane(ev))) {
          const q=toMap(corner.x,corner.z);g.lineTo(q.x,q.y);
        }
        g.closePath();
      } else {
        const radius=ev.kind==='snowpit'?Math.max(4,pitRadius(ev)*this._view.scale):r;
        g.arc(p.x, p.y, radius, 0, Math.PI * 2);
      }
      g.fillStyle = withAlpha(color, fillA); g.fill();
      g.lineWidth = phase === 'active' ? 2.2 : phase === 'warning' ? 1.9 : 1.2;
      g.strokeStyle = withAlpha(color, lineA);
      if (phase === 'warning') g.setLineDash([7, 5]);
      else if (phase === 'upcoming') g.setLineDash([3, 5]);
      else if (phase === 'region') g.setLineDash([2, 7]);
      g.stroke();
      g.setLineDash([]);
      if (phase === 'active' || phase === 'warning') {
        g.beginPath(); g.arc(p.x, p.y, Math.max(2, r * 0.16), 0, Math.PI * 2);
        g.fillStyle = withAlpha(color, phase === 'active' ? 0.75 : 0.5); g.fill();
      }
      g.restore();
      if (phase === 'region') {
        // 总览时不显示静态区域名称，放大后才标注，避免与航点/水源标签拥挤。
        const { w: cw, h: ch } = this._measure();
        const fit = fitView(cw, ch);
        if (this._view.scale / fit.scale < 1.3) continue;
      }
      const phaseText = HAZARD_PHASE_LABEL[phase] || phase;
      const remain = Number.isFinite(Number(ev.remainSec)) ? Math.max(0, Math.ceil(Number(ev.remainSec))) : null;
      const text = `${ev.name || '危险区'} · ${phaseText}${remain != null && phase !== 'region' ? ' ' + remain + ' 秒' : ''}`;
      const lx = clamp(p.x, 70, w - 70);
      const ly = clamp(p.y - r - 11, 16, h - 16);
      labelItems.push({
        id: `hazard:${ev.id || ev.kind}:${ev.phase || ''}`, text, x: lx, y: ly, align: 'center',
        priority: phase === 'active' ? 80 : phase === 'warning' ? 76 : phase === 'upcoming' ? 54 : 18,
        fontSize: 11, fontWeight: 650, color: phase === 'region' ? withAlpha(color, 0.8) : color, kind: 'hazard', pill: true,
        fill: phase === 'active' ? 'rgba(72,16,12,0.88)' : phase === 'warning' ? 'rgba(62,32,10,0.86)' : 'rgba(8,22,36,0.84)',
        border: withAlpha(color, phase === 'active' || phase === 'warning' ? 0.75 : 0.4), padX: 6, anchor: { x: p.x, y: p.y - r }, leader: phase !== 'region',
        data: { phase, kind: ev.kind },
      });
    }
  }

  _paintWaters(g, ctx, toMap, w, h, labelItems) {
    const list = this._waterList(ctx);
    for (const s of list) {
      const p = toMap(s.x, s.z);
      if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) continue;
      const scale = this._view.scale;
      // At overview scale, a water diamond otherwise covers the camp directly.
      if (scale < .38) {
        const nearby = WAYPOINTS.find(q => Math.hypot(s.x-q.x,s.z-q.z)<20);
        if (nearby) {
          const q=toMap(nearby.x,nearby.z);
          const k = 11/Math.max(.001,Math.hypot(p.x-q.x,p.y-q.y));
          p.x=q.x+(p.x-q.x)*k;p.y=q.y+(p.y-q.y)*k;
        }
        diamondPath(g,p.x,p.y,3.5); g.fillStyle=!s.remaining?'#758691':'#79d6ff';
        g.fill(); g.strokeStyle='#092133';g.lineWidth=1.2;g.stroke();
        continue;
      }
      const color = !s.remaining ? '#8fa2b3' : (s.kind === 'snow' ? '#c8ecff' : '#6fd0ff');
      g.save();
      if (!s.remaining) {
        diamondPath(g, p.x, p.y, 5.6);
        g.fillStyle = 'rgba(8,20,32,0.85)'; g.fill();
        g.lineWidth = 1.6; g.strokeStyle = color; g.stroke();
        g.beginPath(); g.moveTo(p.x - 4.2, p.y + 4.2); g.lineTo(p.x + 4.2, p.y - 4.2); g.strokeStyle = '#ff9f8a'; g.lineWidth = 1.5; g.stroke();
      } else {
        g.shadowColor = withAlpha(color, 0.8); g.shadowBlur = 8;
        diamondPath(g, p.x, p.y, 5.4);
        g.fillStyle = color; g.fill();
        g.shadowBlur = 0;
        g.lineWidth = 1.2; g.strokeStyle = 'rgba(3,12,22,0.9)'; g.stroke();
        g.beginPath(); g.arc(p.x, p.y, 1.5, 0, Math.PI * 2); g.fillStyle = 'rgba(6,28,44,0.9)'; g.fill();
      }
      g.restore();
      const status = s.dry ? '枯竭' : !s.remaining ? '个人已取尽' : `${Math.max(0, Math.round(s.remaining))}/${Math.round(s.capacity)} 次`;
      const snow = s.kind === 'snow' ? '（雪源）' : '';
      labelItems.push({
        id: `water:${s.id}`, text: `${s.name}${snow} · ${status}`, x: p.x + 10, y: p.y + 11, align: 'left',
        priority: s.dry ? 33 : 31, fontSize: 10.5, fontWeight: 500, color: s.dry ? '#a9b8c6' : '#a9e2ff', kind: 'water', pill: false,
        anchor: { x: p.x, y: p.y }, leader: true, data: { id: s.id, dry: s.dry },
      });
    }
  }

  _paintNarrative(g, ctx, toMap, w, h, labelItems) {
    let journal = ctx && ctx.journal;
    if (!journal && ctx && ctx.state) journal = ctx.state.journal;
    const j = journal && typeof journal === 'object' ? journal : {};
    const known = new Set();
    for (const key of ['clues', 'reported', 'memorialized']) if (Array.isArray(j[key])) for (const id of j[key]) known.add(String(id));
    this._incidentHits.length = 0;
    const overview = this._view.scale < .22;
    // 只有调查过的纪事和线索才显示。
    for (const n of CLUE_NODES) {
      if (!known.has(n.id) && !ctx?.archive?.has(n.id)) continue;
      const p = toMap(n.x, n.z);
      if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) continue;
      g.save();
      g.shadowColor = 'rgba(255,214,120,0.85)'; g.shadowBlur = 10;
      const incident = n.source ? { id: n.id, x: p.x, y: p.y } : null;
      if (incident) {
        // 总览时把纪念石提到路线旁，给营地与山峰图标留出位置。
        if (overview) {
          incident.y -= 16;
          g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x, incident.y);
          g.strokeStyle = 'rgba(255,224,138,.65)'; g.lineWidth = 1; g.stroke();
          p.y = incident.y;
        }
        this._incidentHits.push(incident);
        g.beginPath();
        g.moveTo(p.x, p.y - 7); g.lineTo(p.x + 5, p.y);
        g.lineTo(p.x, p.y + 7); g.lineTo(p.x - 5, p.y); g.closePath();
      } else {
        starPath(g, p.x, p.y, 6.4);
      }
      g.fillStyle = '#ffe08a'; g.fill();
      g.shadowBlur = 0; g.lineWidth = 1.2; g.strokeStyle = 'rgba(54,36,6,0.9)'; g.stroke();
      g.restore();
      if (incident && overview && ctx.archive?.size > 3) continue;
      labelItems.push({
        id: `story:${n.id}`, text: n.title, x: p.x + 10, y: p.y - 11, align: 'left', priority: 60,
        fontSize: 11, fontWeight: 600, color: '#ffe6a8', kind: 'story', pill: true, fill: 'rgba(48,36,10,0.82)', border: 'rgba(255,224,138,0.45)', padX: 6,
        anchor: { x: p.x, y: p.y }, leader: true, data: { nodeId: n.id }, incident,
      });
    }
    // 环境痕迹：始终是小点；若已调查则加亮环。
    for (const t of ENV_TRACES) {
      const p = toMap(t.x, t.z);
      if (p.x < -12 || p.x > w + 12 || p.y < -12 || p.y > h + 12) continue;
      const found = known.has(String(t.id));
      g.save();
      g.beginPath(); g.arc(p.x, p.y, found ? 2.6 : 2, 0, Math.PI * 2);
      g.fillStyle = found ? '#ffe08a' : 'rgba(190,214,230,0.5)'; g.fill();
      if (found) { g.beginPath(); g.arc(p.x, p.y, 5.2, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,224,138,0.6)'; g.lineWidth = 1; g.stroke(); }
      g.restore();
    }
  }

  _paintMemorials(g, ctx, toMap, w, h, labelItems) {
    this._memorialHits.length = 0;
    const list = Array.isArray(ctx && ctx.memorials) ? ctx.memorials : [];
    const self = this._selfInfo(ctx);
    const here = self && toMap(self.x, self.z);
    for (const m of list) {
      if (!m || !Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.z))) continue;
      const p = toMap(Number(m.x), Number(m.z));
      if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) continue;
      g.save();
      const selected = m.id === ctx.selectedMemorial;
      const color = m.mine ? '#99e8d2' : '#d9c7ff';
      if (here && Math.hypot(p.x-here.x, p.y-here.y) < 20) {
        g.beginPath(); g.moveTo(p.x, p.y); p.y -= 30; g.lineTo(p.x, p.y);
        g.strokeStyle = color; g.stroke();
      }
      if (!selected && this._memorialHits.some(hit => Math.hypot(hit.x-p.x, hit.y-p.y) < 12)) {
        g.restore(); continue;
      }
      this._memorialHits.push({ x:p.x, y:p.y, record:m });
      if (selected) {
        g.beginPath(); g.arc(p.x,p.y,12,0,Math.PI*2);
        g.strokeStyle = color; g.lineWidth = 2; g.stroke();
      }
      trianglePath(g, p.x, p.y, selected ? 7 : 5.4);
      g.fillStyle = color; g.fill();
      g.lineWidth = 1.3; g.strokeStyle = 'rgba(18,12,34,0.9)'; g.stroke();
      g.beginPath(); g.moveTo(p.x - 2.2, p.y + 2.2); g.lineTo(p.x + 2.2, p.y + 2.2); g.strokeStyle = 'rgba(40,26,66,0.8)'; g.lineWidth = 1; g.stroke();
      g.restore();
      labelItems.push({
        id: 'memorial:' + m.id, text: m.mine ? '我的纪念点' : '纪念点 · 匿名', x: p.x + 14, y: p.y, align: 'left', priority: selected ? 101 : 44,
        fontSize: selected ? 12 : 10.5, fontWeight: 500, color, kind: 'memorial', pill: selected, anchor: { x: p.x, y: p.y }, leader: false,
      });
    }
  }

  _paintMarks(g, ctx, simNow, toMap, w, h, labelItems) {
    const list = this._activeMarks(ctx, simNow);
    for (const m of list) {
      const kind = MARK_KINDS[m.kind] || MARK_KINDS.meet;
      const p = toMap(Number(m.x), Number(m.z));
      if (p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 6; g.shadowOffsetY = 1.5;
      if (kind.icon === 'flag') {
        g.beginPath(); g.moveTo(p.x - 4.5, p.y + 8); g.lineTo(p.x - 4.5, p.y - 9); g.strokeStyle = '#fff2dc'; g.lineWidth = 2.2; g.stroke();
        g.beginPath(); g.moveTo(p.x - 4.5, p.y - 9); g.lineTo(p.x + 7.5, p.y - 5.2); g.lineTo(p.x - 4.5, p.y - 1.4); g.closePath();
        g.fillStyle = kind.color; g.fill(); g.lineWidth = 1.2; g.strokeStyle = 'rgba(6,18,30,0.9)'; g.stroke();
        g.beginPath(); g.arc(p.x - 4.5, p.y + 8, 2.2, 0, Math.PI * 2); g.fillStyle = kind.color; g.fill();
      } else if (kind.icon === 'drop') {
        g.beginPath(); g.moveTo(p.x, p.y - 8.5); g.bezierCurveTo(p.x + 7.5, p.y - 1, p.x + 7, p.y + 7.5, p.x, p.y + 8.5); g.bezierCurveTo(p.x - 7, p.y + 7.5, p.x - 7.5, p.y - 1, p.x, p.y - 8.5); g.closePath();
        g.fillStyle = kind.color; g.fill(); g.lineWidth = 1.3; g.strokeStyle = 'rgba(6,18,30,0.9)'; g.stroke();
        g.beginPath(); g.arc(p.x - 1.8, p.y + 1.5, 1.7, 0, Math.PI * 2); g.fillStyle = 'rgba(8,36,54,0.7)'; g.fill();
      } else {
        g.beginPath(); g.moveTo(p.x, p.y - 9); g.lineTo(p.x + 9, p.y + 7.5); g.lineTo(p.x - 9, p.y + 7.5); g.closePath();
        g.fillStyle = 'rgba(84,20,14,0.92)'; g.fill(); g.lineWidth = 2; g.strokeStyle = kind.color; g.stroke();
        g.fillStyle = kind.color; g.font = fontStr(11, 800); g.textAlign = 'center'; g.fillText('!', p.x, p.y + 1.6);
      }
      g.restore();
      const remain = Number.isFinite(Number(m.expiresSim)) && simNow != null ? Math.max(0, Math.ceil(Number(m.expiresSim) - simNow)) : null;
      const owner = m.ownerName != null && String(m.ownerName) !== '' ? String(m.ownerName) : '队友';
      const label = m.label ? `「${m.label}」` : '';
      const text = `${kind.name}${label} · ${owner}${remain != null ? ' · 剩 ' + remain + ' 秒' : ''}`;
      labelItems.push({
        id: `mark:${m.id != null ? m.id : p.x + ':' + p.y}`, text, x: p.x, y: p.y - 18, align: 'center', priority: m.kind === 'danger' ? 70 : 68,
        fontSize: 11, fontWeight: 600, color: kind.color, kind: 'mark', pill: true, fill: 'rgba(5,17,29,0.88)', border: withAlpha(kind.color, 0.55), padX: 6,
        anchor: { x: p.x, y: p.y - 8 }, leader: true, data: { kind: m.kind },
      });
    }
  }

  _paintWaypoints(g, toMap, w, h, labelItems, ctx) {
    const NORTH_TEMPLES = new Set(['highGate', 'shelter', 'mingxing', 'forest']);
    const paintTempleGlyph = (px, py, isCamp) => {
      // Distinct upturned-eave temple silhouette so all 4 north-slope temples read clearly on map
      g.beginPath();
      g.moveTo(px - 7.2, py - 1.2);
      g.quadraticCurveTo(px, py - 6.8, px + 7.2, py - 1.2);
      g.lineTo(px + 4.8, py - 1.2);
      g.lineTo(px + 4.8, py + 4.8);
      g.lineTo(px - 4.8, py + 4.8);
      g.lineTo(px - 4.8, py - 1.2);
      g.closePath();
      g.fillStyle = isCamp ? '#ffd59a' : '#bfe8d8'; g.fill();
      g.lineWidth = 1.3; g.strokeStyle = '#06131f'; g.stroke();
    };
    for (const wp of WAYPOINT_INFO) {
      const scale=this._view.scale;
      const key=['village','ao','scree','lake','summit','exit'].includes(wp.id);
      const mid=key || ['camp','peak'].includes(wp.kind) || ['highGate','divide','mingxing','brook','forest'].includes(wp.id);
      const p = toMap(wp.x, wp.z);
      if (ctx.nextId!==wp.id && ((scale<.095&&!key)||(scale<.22&&!mid))) continue;
      if (p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 5; g.shadowOffsetY = 1;
      const target = ctx?.nextId === wp.id;
      if (target || ctx?.visited?.includes(wp.index)) {
        g.beginPath(); g.arc(p.x,p.y,target ? 11 : 8,0,Math.PI*2);
        g.strokeStyle=target ? '#ffcf7b' : 'rgba(114,219,188,.78)'; g.lineWidth=target ? 2.5 : 1.3; g.stroke();
      }
      if (wp.kind === 'exit') {
        g.beginPath(); g.moveTo(p.x-7,p.y); g.lineTo(p.x,p.y-7); g.lineTo(p.x+7,p.y); g.lineTo(p.x+5,p.y+6); g.lineTo(p.x-5,p.y+6); g.closePath();
        g.fillStyle='#ffda8d'; g.fill();g.strokeStyle='#241d13';g.lineWidth=1.2;g.stroke();
      } else if (NORTH_TEMPLES.has(wp.id)) {
        paintTempleGlyph(p.x, p.y, wp.kind === 'camp');
      } else if (wp.kind === 'camp') {
        g.beginPath(); g.moveTo(p.x - 6, p.y + 5); g.lineTo(p.x, p.y - 6); g.lineTo(p.x + 6, p.y + 5); g.closePath();
        g.fillStyle = 'rgba(255,212,157,0.22)'; g.fill(); g.lineWidth = 1.8; g.strokeStyle = '#ffd49d'; g.stroke();
        g.beginPath(); g.moveTo(p.x, p.y - 6); g.lineTo(p.x, p.y + 5); g.strokeStyle = 'rgba(255,212,157,0.8)'; g.lineWidth = 1.2; g.stroke();
      } else if (wp.kind === 'peak') {
        trianglePath(g, p.x, p.y, 7);
        g.fillStyle = '#f4f8ff'; g.fill(); g.lineWidth = 1.3; g.strokeStyle = '#06131f'; g.stroke();
        g.beginPath(); g.moveTo(p.x - 2.6, p.y - 1); g.lineTo(p.x, p.y - 4.4); g.lineTo(p.x + 2.6, p.y - 1); g.closePath(); g.fillStyle = '#06131f'; g.fill();
      } else if (wp.kind === 'lake') {
        g.beginPath(); g.ellipse(p.x, p.y, 7, 4.4, 0, 0, Math.PI * 2);
        g.fillStyle = '#7fd3f7'; g.fill(); g.lineWidth = 1.4; g.strokeStyle = '#06131f'; g.stroke();
        g.beginPath(); g.moveTo(p.x - 3.5, p.y); g.quadraticCurveTo(p.x - 1.5, p.y - 2, p.x, p.y); g.quadraticCurveTo(p.x + 1.5, p.y + 2, p.x + 3.5, p.y); g.strokeStyle = 'rgba(6,31,48,0.8)'; g.lineWidth = 1; g.stroke();
      } else if (wp.kind === 'start') {
        g.beginPath(); g.arc(p.x, p.y, 4.4, 0, Math.PI * 2); g.fillStyle = '#ffc98f'; g.fill(); g.lineWidth = 1.6; g.strokeStyle = '#06131f'; g.stroke();
      } else {
        g.beginPath(); g.arc(p.x, p.y, 3, 0, Math.PI * 2); g.fillStyle = '#e3edf5'; g.fill(); g.lineWidth = 1.2; g.strokeStyle = '#06131f'; g.stroke();
      }
      g.restore();
      const major = mid || target;
      const baseName = wp.alias && scale > .46 ? `${wp.name}（${wp.alias}）` : wp.name;
      const caption = baseName + (scale>.46 && major ? '  '+WAYPOINTS[wp.index].alt+' m' : '');
      const side = ['lake','highGate','divide','shelter','mingxing','forest','brook','summit','camp2900'].includes(wp.id) && scale<.44;
      const rightSide = ['camp2900','highGate','shelter','mingxing'].includes(wp.id);
      const sign = rightSide ? 1 : -1;
      labelItems.push({
        id: `wp:${wp.index}`, text: target ? '下一站 · ' + caption : caption,
        x: p.x+(side?16*sign:0), y:p.y-(side?1:18), align:side?(rightSide?'left':'right'):'center',
        priority: target ? 78 : wp.kind === 'exit' ? 57 : wp.kind === 'peak' || wp.kind === 'lake' ? 40 : wp.kind === 'camp' ? 38 : NORTH_TEMPLES.has(wp.id) ? 37 : wp.kind === 'start' ? 36 : 27,
        fontSize: major ? 12 : 11, fontWeight: major ? 650 : 500,
        color: wp.kind === 'lake' ? '#bfeaff' : wp.kind === 'peak' ? '#ffffff' : wp.kind === 'camp' ? '#ffe2b8' : NORTH_TEMPLES.has(wp.id) ? '#d9f5ea' : '#c9d9e6',
        kind: 'waypoint', pill: target || wp.id==='exit', anchor: { x: p.x, y: p.y }, leader: true,
        border: target?'#ffcf7b':'#79c2ac', data: { kind: wp.kind },
      });
    }
    // 辅助地形点在放大后显示，不参与通关顺序。
    for (const sc of SCENIC_LANDMARKS) {
      const scale = this._view.scale;
      if (scale < .22) continue;
      const p = toMap(sc.x, sc.z);
      if (p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 5; g.shadowOffsetY = 1;
      g.fillStyle = '#a6d8cc';
      g.beginPath();
      g.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      g.fill();
      g.restore();
      const caption = (sc.alias && scale > .46 ? `${sc.name}（${sc.alias}）` : sc.name) + (scale > .46 ? '  ' + sc.alt + ' m' : '');
      const side = scale < .44;
      labelItems.push({
        id: `scenic:${sc.id}`, text: caption,
        x: p.x + (side ? 16 : 0), y: p.y - (side ? 1 : 18), align: side ? 'left' : 'center',
        priority: 37, fontSize: 12, fontWeight: 650, color: '#d9f5ea',
        kind: 'waypoint', pill: false, anchor: { x: p.x, y: p.y }, leader: true,
        border: '#79c2ac', data: { kind: sc.kind },
      });
    }
    if (this._view.scale < .14) return;
    // 白石支路标注
    for (const line of [fork,descentFork]) {
      const mid = line[Math.floor(line.length / 2)];
      const p = toMap(mid[0], mid[2]);
      if (p.x > 20 && p.x < w - 20 && p.y > 20 && p.y < h - 20) {
        labelItems.push({
          id: line === fork ? 'fork:label' : 'fork:descent', text: line === fork ? '白石支路 · 背风' : '林侧绕道 · 缓坡', x: p.x-(line===fork?0:16), y: p.y+(line===fork?-19:0), align: line===fork?'center':'right', priority: 23,
          fontSize: 10.5, fontWeight: 600, color: '#9bd7f5', kind: 'fork', pill: false,
        });
      }
    }
  }

  _paintTracks(g, ctx, toMap, w, h) {
    const others = this._others(ctx);
    const teammates = this._teammateSet(ctx, others);
    const trails = this._tracks(ctx, others, teammates);
    if (!trails.length) return;
    const byId = new Map(others.map((p) => [String(p.id), p]));
    for (const trail of trails) {
      const owner = byId.get(trail.id);
      if (!owner || !teammates.has(trail.id)) continue; // 只画队友轨迹
      const pts = trail.points.slice(-MAX_TRACK_POINTS).map((p) => toMap(p.x, p.z)).filter((p) => p.x > -4000 && p.y > -4000 && p.x < w + 4000 && p.y < h + 4000);
      if (pts.length < 2) continue;
      const selected = this._selectedId != null && String(this._selectedId) === trail.id;
      const color = safeColor(owner.color, '#ffd08c');
      g.save();
      // 暗色描边
      g.beginPath(); g.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
      g.strokeStyle = 'rgba(3,12,22,0.55)'; g.lineWidth = selected ? 5 : 4; g.stroke();
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const t = i / (pts.length - 1);
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
        g.strokeStyle = withAlpha(color, 0.18 + 0.62 * t);
        g.lineWidth = selected ? 2.8 : 2;
        g.stroke();
      }
      g.beginPath(); g.arc(pts[pts.length - 1].x, pts[pts.length - 1].y, 2.2, 0, Math.PI * 2); g.fillStyle = color; g.fill();
      g.restore();
    }
  }

  _paintSosRings(g, x, y, now, reduced, color) {
    g.save();
    if (reduced) {
      g.strokeStyle = withAlpha(color, 0.85); g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = withAlpha(color, 0.4); g.lineWidth = 1.4;
      g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.stroke();
    } else {
      const period = 1400;
      for (const off of [0, 0.5]) {
        const phase = (((now / period) + off) % 1 + 1) % 1;
        const r = 13 + phase * 18;
        g.strokeStyle = withAlpha(color, (1 - phase) * 0.8);
        g.lineWidth = 2.4 - phase * 1.2;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      }
    }
    g.restore();
  }

  _paintPlayers(g, ctx, toMap, w, h, simNow, now, reduced, labelItems, edgeDraws) {
    const layout = this._markerLayout(ctx, w, h);
    const selfLayout = layout.self;
    const margin = 30;
    const origin = selfLayout && selfLayout.trueX >= margin && selfLayout.trueX <= w - margin && selfLayout.trueY >= margin && selfLayout.trueY <= h - margin
      ? { x: selfLayout.trueX, y: selfLayout.trueY } : { x: w / 2, y: h / 2 };
    const self = selfLayout ? selfLayout.p : null;

    // 1) 轨迹连接线（近重合错位时从真实位置指向错位标记）
    for (const it of layout.others) {
      if (Math.abs(it.mk.dx) + Math.abs(it.mk.dy) > 0.5) {
        g.save(); g.beginPath(); g.moveTo(it.trueX, it.trueY); g.lineTo(it.mk.x, it.mk.y);
        g.strokeStyle = it.teammate ? 'rgba(255,208,140,0.55)' : 'rgba(169,226,255,0.5)'; g.lineWidth = 1.2; g.setLineDash([2, 2]); g.stroke(); g.restore();
      }
    }

    // 2) SOS 脉冲环（先画，位于标记下方）
    for (const it of layout.others) {
      const p = it.p;
      const st = this._playerState(p, ctx, simNow);
      if (!st.sos) continue;
      this._paintSosRings(g, it.mk.x, it.mk.y, now, reduced, st.state === 'down' ? '#ff6b5a' : '#ffb36b');
    }

    // 3) 其他真人标记：同房真人 → 队友 → 选中者置顶
    const ordered = [...layout.others].sort((a, b) => {
      const rank = (it) => (this._selectedId != null && String(this._selectedId) === it.key ? 3 : 0) + (it.teammate ? 2 : 1);
      return rank(a) - rank(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });
    for (const it of ordered) {
      const p = it.p;
      const st = this._playerState(p, ctx, simNow);
      const mx = it.mk.x, my = it.mk.y;
      const selected = this._selectedId != null && String(this._selectedId) === it.key;
      const color = it.teammate ? safeColor(p.color, '#ffd08c') : '#a9e2ff';
      const ry = Number.isFinite(Number(p.ry)) ? Number(p.ry) : 0;
      g.save();
      if (st.offline) g.globalAlpha = 0.55;
      // 朝向小三角
      g.save(); g.translate(mx, my); g.rotate(Math.PI - ry);
      g.beginPath(); g.moveTo(0, -(it.teammate ? 13 : 11.5)); g.lineTo(4, -7); g.lineTo(-4, -7); g.closePath();
      g.fillStyle = it.teammate ? '#ffd08c' : '#a9e2ff'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(3,12,22,0.85)'; g.stroke();
      g.restore();
      // 外圈光环 / 选中环
      if (it.teammate) {
        g.beginPath(); g.arc(mx, my, 10.5, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,208,140,0.42)'; g.lineWidth = 1.4; g.stroke();
      }
      if (selected) {
        g.beginPath(); g.arc(mx, my, 14.5, 0, Math.PI * 2); g.strokeStyle = '#ffe0b8'; g.lineWidth = 1.8; g.setLineDash([3.5, 3.5]); g.stroke(); g.setLineDash([]);
      }
      if (st.state === 'down') {
        g.beginPath(); g.arc(mx, my, 11.8, 0, Math.PI * 2); g.strokeStyle = '#ff6b5a'; g.lineWidth = 2.2; g.stroke();
      }
      // 本体
      g.beginPath(); g.arc(mx, my, it.teammate ? 6.4 : 5.4, 0, Math.PI * 2);
      if (st.offline) { g.fillStyle = 'rgba(10,24,38,0.9)'; g.fill(); g.setLineDash([2.5, 2.5]); g.lineWidth = 1.8; g.strokeStyle = color; g.stroke(); g.setLineDash([]); }
      else { g.fillStyle = color; g.fill(); g.lineWidth = it.teammate ? 2.2 : 1.6; g.strokeStyle = it.teammate ? '#ffd08c' : '#04121f'; g.stroke(); }
      g.restore();

      // 离屏：边缘箭头 + 边缘标签；在屏：普通标签。
      const inside = it.mk.x >= margin && it.mk.x <= w - margin && it.mk.y >= margin && it.mk.y <= h - margin;
      const name = p.name != null && String(p.name) !== '' ? String(p.name) : '无名行者';
      const dist = self ? mapDistance(self, p) : null;
      const sosText = st.sos ? (st.remaining != null ? `SOS ${Math.max(0, Math.ceil(st.remaining))} 秒` : 'SOS') : '';
      if (!inside) {
        const edge = edgePoint(origin, { x: it.mk.x, y: it.mk.y }, w, h, margin);
        edgeDraws.push({ x: edge.x, y: edge.y, angle: edge.angle, color: st.sos ? '#ff6b5a' : it.teammate ? '#ffd08c' : '#a9e2ff', id: it.key });
        const text = `${sosText ? sosText + ' · ' : ''}${name} · ${dist != null ? dist + ' 游戏米' : '距离 —'}${st.offline ? ' · 离线' : ''}`;
        const rightSide = edge.x > w * 0.6;
        const bottomSide = edge.y > h * 0.55;
        labelItems.push({
          id: `edge:${it.key}`, text, x: rightSide ? edge.x - 15 : edge.x + 15, y: edge.y + (bottomSide ? -14 : 14), align: rightSide ? 'right' : 'left',
          priority: 58, fontSize: 11, fontWeight: 600, color: st.sos ? '#ffd2c7' : it.teammate ? '#ffe4c0' : '#d6efff', kind: 'edge', pill: true,
          fill: 'rgba(5,17,29,0.88)', border: withAlpha(st.sos ? '#ff6b5a' : it.teammate ? '#ffd08c' : '#a9e2ff', 0.55), padX: 6, data: { playerId: it.key },
        });
        continue;
      }
      let text = name;
      if (st.sos) text = `${sosText} · ${name}`;
      else if (selected) text = `${name} · 跟踪中`;
      else if (st.offline) text = `${name}（离线）`;
      labelItems.push({
        id: `player:${it.key}`, text, x: mx + 13, y: my - 12, align: 'left', priority: st.sos ? 94 : selected ? 92 : it.teammate ? 84 : 66,
        fontSize: 11.5, fontWeight: it.teammate || selected ? 650 : 500,
        color: st.sos ? '#ffd2c7' : it.teammate ? '#ffe4c0' : '#d6efff', kind: 'player', pill: true,
        fill: selected ? 'rgba(52,36,16,0.9)' : 'rgba(5,17,29,0.82)', border: withAlpha(st.sos ? '#ff6b5a' : selected ? '#ffe0b8' : it.teammate ? '#ffd08c' : '#a9e2ff', selected || st.sos ? 0.85 : 0.4),
        padX: 6, anchor: { x: mx, y: my }, leader: true, data: { playerId: it.key },
      });
    }

    // 4) 自己：白色箭头（最后画，避免被队友覆盖；同位置时队友已错位展开）
    if (selfLayout) {
      const mx = selfLayout.x, my = selfLayout.y;
      const ry = selfLayout.p.ry;
      g.save();
      g.beginPath(); g.arc(mx, my, 14.5, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 1.2; g.stroke();
      g.translate(mx, my); g.rotate(Math.PI - ry);
      g.shadowColor = 'rgba(255,255,255,0.9)'; g.shadowBlur = 12;
      g.beginPath(); g.moveTo(0, -12); g.lineTo(8, 8.5); g.lineTo(0, 4.2); g.lineTo(-8, 8.5); g.closePath();
      g.lineWidth = 3.2; g.strokeStyle = 'rgba(3,12,22,0.92)'; g.stroke();
      g.fillStyle = '#ffffff'; g.fill();
      g.shadowBlur = 0;
      g.restore();
      const selfName = selfLayout.p.name && selfLayout.p.name !== '我' ? `我 · ${selfLayout.p.name}` : '我';
      const insideSelf = mx >= margin && mx <= w - margin && my >= margin && my <= h - margin;
      if (insideSelf) {
        labelItems.push({
          id: 'player:__self__', text: selfName, x: mx + 14, y: my - 12, align: 'left', priority: 98,
          fontSize: 12, fontWeight: 700, color: '#ffffff', kind: 'player', pill: true, fill: 'rgba(8,24,40,0.86)', border: 'rgba(255,255,255,0.65)', padX: 6,
          anchor: { x: mx, y: my }, leader: true, data: { playerId: '__self__' },
        });
      } else {
        const edge = edgePoint({ x: w / 2, y: h / 2 }, { x: mx, y: my }, w, h, margin);
        edgeDraws.push({ x: edge.x, y: edge.y, angle: edge.angle, color: '#ffffff', id: '__self__' });
        const rightSide = edge.x > w * 0.6;
        const bottomSide = edge.y > h * 0.55;
        labelItems.push({
          id: 'edge:__self__', text: '我 · 返回本人', x: rightSide ? edge.x - 15 : edge.x + 15, y: edge.y + (bottomSide ? -14 : 14), align: rightSide ? 'right' : 'left',
          priority: 60, fontSize: 11, fontWeight: 650, color: '#ffffff', kind: 'edge', pill: true, fill: 'rgba(8,24,40,0.88)', border: 'rgba(255,255,255,0.55)', padX: 6,
        });
      }
    }
  }

  _paintEdgeArrows(g, edgeDraws, w, h) {
    for (const e of edgeDraws) {
      const cos = Math.cos(e.angle), sin = Math.sin(e.angle);
      const tx = e.x + cos * 9, ty = e.y + sin * 9;
      const bx = e.x - cos * 4, by = e.y - sin * 4;
      const px = -sin, py = cos;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 5;
      g.beginPath(); g.moveTo(tx, ty); g.lineTo(bx + px * 6, by + py * 6); g.lineTo(bx - px * 6, by - py * 6); g.closePath();
      g.fillStyle = e.color; g.fill();
      g.shadowBlur = 0; g.lineWidth = 1.4; g.strokeStyle = 'rgba(3,12,22,0.9)'; g.stroke();
      g.restore();
    }
  }

  _paintLabels(g, items, w, h) {
    if (!items.length) return;
    const measure = (text, it) => {
      g.font = fontStr(it.fontSize || 12, it.fontWeight || 500);
      try { return g.measureText(text).width; } catch { return defaultTextMeasure(text, it); }
    };
    for (const it of items) {
      const fs = it.fontSize || 12;
      if (it.width == null) {
        const tw = measure(it.text, it);
        it.width = tw + (it.pill ? (it.padX != null ? it.padX : 6) * 2 : 0);
      }
      if (it.height == null) it.height = it.pill ? fs + 8 : fs + 2;
    }
    const reserved = w < 200 ? [] : [{ left:w-Math.min(150,w*.3)-48, top:0, right:w, bottom:30 }];
    const placed = spreadLabels(items, { width:w, height:h, measure, gap:2, reserved });
    for (const L of placed.values()) {
      const it = L.data;
      if (L.overflow && it.priority<80) continue;
      if (it.incident) it.incident.label = { left: L.left, right: L.right, top: L.top, bottom: L.bottom };
      // 引线：标签被错位时从锚点连到标签框最近处
      if (it.leader && it.anchor && (it.kind==='player' || L.dx || L.dy || it.pill)) {
        const nx = clamp(it.anchor.x, L.left, L.right), ny = clamp(it.anchor.y, L.top, L.bottom);
        const dist = Math.hypot(nx - it.anchor.x, ny - it.anchor.y);
        if (dist > 5) {
          g.save();
          g.beginPath(); g.moveTo(it.anchor.x, it.anchor.y); g.lineTo(nx, ny);
          g.strokeStyle = withAlpha(it.color || '#ffffff', 0.42); g.lineWidth = 1; g.stroke();
          g.restore();
        }
      }
      if (it.pill) {
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 6; g.shadowOffsetY = 1.5;
        roundRectPath(g, L.left, L.top, L.width, L.height, 5);
        g.fillStyle = it.fill || 'rgba(5,17,29,0.84)'; g.fill();
        g.shadowBlur = 0; g.shadowOffsetY = 0;
        g.lineWidth = 1; g.strokeStyle = it.border || 'rgba(225,236,246,0.25)'; g.stroke();
        g.font = fontStr(it.fontSize || 11, it.fontWeight || 500);
        g.fillStyle = it.color || '#eef5fa'; g.textAlign = 'left'; g.textBaseline = 'middle';
        g.fillText(it.text, L.left + (it.padX != null ? it.padX : 6), L.cy + 0.5);
        g.restore();
      } else {
        g.save();
        g.font = fontStr(it.fontSize || 11, it.fontWeight || 500);
        g.fillStyle = it.color || '#eef5fa'; g.textAlign = 'left'; g.textBaseline = 'middle';
        g.lineWidth=3; g.strokeStyle='rgba(3,14,22,.76)';g.strokeText?.(it.text, L.left, L.cy + .5);
        g.fillText(it.text, L.left, L.cy + 0.5);
        g.restore();
      }
    }
  }

  _paintScaleBar(g, view, w, h) {
    if (!(view.scale > 0) || w < 200) return;
    g.save();
    // 指北
    const nx = w - 17, ny = 16;
    g.fillStyle = 'rgba(230,242,252,0.85)'; g.font = fontStr(10.5, 650); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('北', nx, ny - 6);
    g.beginPath(); g.moveTo(nx, ny + 3); g.lineTo(nx - 4, ny + 10); g.lineTo(nx + 4, ny + 10); g.closePath(); g.fillStyle = 'rgba(230,242,252,0.85)'; g.fill();
    // 比例尺（游戏米）
    const pxPerMeter = view.scale / ALT_SCALE;
    const maxPx = Math.min(150, w * 0.3);
    let meters = 100;
    for (const m of [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000]) { if (m * pxPerMeter <= maxPx) meters = m; else break; }
    const len = Math.max(24, meters * pxPerMeter);
    const x1 = w - 37, x0 = x1 - len, y = 26;
    g.strokeStyle = 'rgba(230,242,252,0.85)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, y - 4); g.lineTo(x0, y); g.lineTo(x1, y); g.lineTo(x1, y - 4); g.stroke();
    g.fillStyle = 'rgba(230,242,252,0.88)'; g.font = fontStr(10, 600); g.textAlign = 'center';
    g.shadowColor = 'rgba(2,8,15,0.9)'; g.shadowBlur = 4;
    g.fillText(meters >= 1000 ? `${meters / 1000} 公里` : `${meters} 米`, (x0 + x1) / 2, y - 11);
    g.restore();
  }
}

/** 工厂函数：创建地图视图（自动绑定 canvas/overlay/DOM 事件）。 */
export function createMapView(options = {}) {
  return new MapView(options);
}

export default createMapView;
