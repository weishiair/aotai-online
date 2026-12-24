// Fictional game coordinates. One scene unit equals eight game metres.
// Only the distant backdrop comes from the old elevation grid.
import { LANDMARKS, LINE, BRANCHES } from './traverse.js';
export const MAP_VERSION = 'qinling-1.4';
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
export const byId = Object.fromEntries(WAYPOINTS.map(w => [w.id, w]));
export const RIDGE_START = byId.plane.s, RIDGE_END = byId.saddle.s;
export const DESCENT_START = byId.divide.s, DESCENT_END = byId.shelter.s;
export const branches = BRANCHES.map(({ id, start, end, points }) => {
  const a = byId[start].s, b = byId[end].s;
  return { id, start: a, end: b, line: points.map(([x,z,u]) => [x, 0, z, a + (b-a)*u]) };
});
export const trails = [ROUTE_SAMPLES, ...branches.map(b => b.line)];
export function routePointByDist(s, samples = ROUTE_SAMPLES) {
  let lo = 0, hi = samples.length - 1;
  s = Math.min(samples[hi][3], Math.max(samples[0][3], s));
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (samples[mid][3] < s) lo = mid;
    else hi = mid;
  }
  const a = samples[lo], b = samples[hi], t = (s - a[3]) / (b[3] - a[3] || 1);
  return { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), z: a[2] + t * (b[2] - a[2]), s };
}
export function headingAt(s) {
  const a = routePointByDist(s - 2), b = routePointByDist(s + 7);
  return Math.atan2(b.x-a.x, b.z-a.z);
}
export const START_YAW = headingAt(8);
