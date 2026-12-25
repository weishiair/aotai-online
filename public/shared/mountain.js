// Fictional game coordinates. One scene unit equals eight game metres.
// The baked terrain follows the elevation grid around fitted trails.
import { LANDMARKS, SCENIC, LINE, BRANCHES } from './traverse.js';
export const MAP_VERSION = 'qinling-1.4.7';
export const ALT_BASE = 2000, ALT_SCALE = 8;
export const WORLD_W = (0.7 * 111320 * Math.cos((34 * Math.PI) / 180)) / ALT_SCALE;
export const WORLD_D = (0.24 * 110540) / ALT_SCALE;
export const GRID_COLS = 2049, GRID_ROWS = 1025;
export const SX = WORLD_W / 2400, SZ = WORLD_D / 1200;
export const LIMIT_X = WORLD_W / 2 - 25, LIMIT_Z = WORLD_D / 2 - 25;
export const worldYToAlt = (y) => Math.round(y * ALT_SCALE + ALT_BASE);

let length = 0;
export const ROUTE_SAMPLES = LINE.map(([x,z], i) => {
  if (i) length += Math.hypot(x - LINE[i-1][0], z - LINE[i-1][1]);
  return [x, 0, z, length];
});
export const ROUTE_LENGTH = length, ROUTE_KM = (length * ALT_SCALE) / 1000;
export const WAYPOINTS = LANDMARKS.map(({ sample, ...w }, index) => {
  const [x, , z, s] = ROUTE_SAMPLES[sample];
  return { ...w, index, x, z, s, alt: 0 };
});
export const SCENIC_LANDMARKS = (SCENIC || []).map(({ sample, ...w }, index) => {
  const [x, , z, s] = ROUTE_SAMPLES[sample];
  return { ...w, scenicIndex: index, x, z, s, alt: 0 };
});
export const byId = Object.fromEntries(WAYPOINTS.map(w => [w.id, w]));
export const byScenicId = Object.fromEntries(SCENIC_LANDMARKS.map(w => [w.id, w]));
export const ALL_LANDMARKS = [...WAYPOINTS, ...SCENIC_LANDMARKS];
export const RIDGE_START = byId.plane.s, RIDGE_END = byId.saddle.s;
export const DESCENT_START = byId.divide.s, DESCENT_END = byId.shelter.s;
export const branches = BRANCHES.map(({ id, start, end, points }) => {
  const a = byId[start].s, b = byId[end].s;
  // The fourth coordinate tracks main-route progress, the fifth actual branch distance.
  let length = 0;
  const line = points.map(([x,z,u], i) => {
    if (i) length += Math.hypot(x - points[i-1][0], z - points[i-1][1]);
    return [x, 0, z, a + (b-a)*u, length];
  });
  return { id, start: a, end: b, line, length };
});
export const trails = [ROUTE_SAMPLES, ...branches.map(b => b.line)];
// 白石支路碎石密集，晴天绕行用时略长，风雪中可避开暴露山脊。
export function branchPaceFactor(branchId, mode) {
  return branchId === 'wind' && (mode === 'trek' || mode === 'extreme') ? 0.75 : 1;
}
function segmentAt(samples, s) {
  let lo = 0, hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (samples[mid][3] < s) lo = mid;
    else hi = mid;
  }
  return lo;
}
export function branchDistanceAt(branch, s) {
  const { line, start, end, length } = branch;
  if (s <= start) return 0;
  if (s >= end) return length;
  const i = segmentAt(line, s);
  const a = line[i], b = line[i+1];
  return a[4] + (b[4] - a[4]) * (s - a[3]) / (b[3] - a[3]);
}
export function routePointByDist(s, samples = ROUTE_SAMPLES) {
  s = Math.min(samples[samples.length-1][3], Math.max(samples[0][3], s));
  const lo = segmentAt(samples, s);
  const a = samples[lo], b = samples[lo+1], t = (s - a[3]) / (b[3] - a[3] || 1);
  return { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), z: a[2] + t * (b[2] - a[2]), s };
}
export function headingAt(s) {
  const a = routePointByDist(s - 2), b = routePointByDist(s + 7);
  return Math.atan2(b.x-a.x, b.z-a.z);
}
export const START_YAW = headingAt(8);
