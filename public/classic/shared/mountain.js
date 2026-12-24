// Local tangent plane at 34°N. One scene unit is a metre for props and hikers.
// Geographic distances and elevation differences share the same compression.
import * as base from './route-data.js';
export const MAP_VERSION = 'qinling-1.1';
export const ALT_BASE = 2000,
  ALT_SCALE = 8;
export const WORLD_W = (0.7 * 111320 * Math.cos((34 * Math.PI) / 180)) / ALT_SCALE;
export const WORLD_D = (0.24 * 110540) / ALT_SCALE;
export const GRID_COLS = 2049,
  GRID_ROWS = 1025;
export const SX = WORLD_W / base.WORLD_W,
  SZ = WORLD_D / base.WORLD_D;
export const WAYPOINTS = base.WAYPOINTS.map((w) => ({ ...w, x: w.x * SX, z: w.z * SZ }));
let length = 0;
export const ROUTE_SAMPLES = base.ROUTE_SAMPLES.map(([x, y, z], i) => {
  if (i) {
    const p = base.ROUTE_SAMPLES[i - 1];
    length += Math.hypot((x - p[0]) * SX, (z - p[2]) * SZ);
  }
  return [x * SX, (y * base.ALT_SCALE) / ALT_SCALE, z * SZ, length];
});
export const ROUTE_LENGTH = length,
  ROUTE_KM = (length * ALT_SCALE) / 1000;
export const worldYToAlt = (y) => Math.round(y * ALT_SCALE + ALT_BASE);
export function routePointByDist(s) {
  const samples = ROUTE_SAMPLES;
  s = Math.min(ROUTE_LENGTH, Math.max(0, s));
  let lo = 0,
    hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (samples[mid][3] < s) lo = mid;
    else hi = mid;
  }
  const a = samples[lo],
    b = samples[hi],
    t = (s - a[3]) / (b[3] - a[3]);
  return { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), z: a[2] + t * (b[2] - a[2]), s };
}
// Map v1.0 story anchors onto the same polyline after projection.
export function anchor(s) {
  const pts = base.ROUTE_SAMPLES;
  const i = pts.findIndex((p) => p[3] >= s);
  if (i < 0) return length;
  if (!i) return 0;
  const a = ROUTE_SAMPLES[i - 1][3];
  return a + ((ROUTE_SAMPLES[i][3] - a) * (s - pts[i - 1][3])) / (pts[i][3] - pts[i - 1][3]);
}
export const RIDGE_START = anchor(507),
  RIDGE_END = anchor(627);
export const LIMIT_X = WORLD_W / 2 - 25,
  LIMIT_Z = WORLD_D / 2 - 25;
