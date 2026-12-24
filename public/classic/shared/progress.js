import {
  WAYPOINTS as W,
  RIDGE_START,
  RIDGE_END,
  ROUTE_SAMPLES as path,
  ROUTE_LENGTH,
  routePointByDist,
} from './mountain.js';
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const nearestWaypoint = (p) => W.reduce((a, b) => (distance(p, a) <= distance(p, b) ? a : b));
export const camps = W.filter((w) => w.kind === 'camp');
export const marks = W.map(
  (w) =>
    path.reduce((best, p) =>
      Math.hypot(p[0] - w.x, p[2] - w.z) < Math.hypot(best[0] - w.x, best[2] - w.z) ? p : best,
    )[3],
);
const keys = [3, 4, 8];
export const freshProgress = () => ({ seen: [], visited: [], stage: 'ridge' });
export function visit(g, p) {
  let changed = false;
  W.forEach((w, i) => {
    if (distance(w, p) >= (i === 13 ? 12 : i === 12 ? 14 : 28)) return;
    if (!g.seen.includes(i)) {
      g.seen.push(i);
      changed = true;
    }
    if (g.visited.includes(i) || (i === 12 && g.stage === 'ridge') || (i === 13 && g.stage !== 'return'))
      return;
    g.visited.push(i);
    changed = true;
    if (i === 13) g.stage = 'lake';
    else if (i === 12) g.stage = 'return';
    else if (g.stage === 'ridge' && keys.filter((j) => g.visited.includes(j)).length >= 2) g.stage = 'summit';
  });
  return changed;
}
export function goal(g, p) {
  if (g.stage !== 'ridge') return W[g.stage === 'summit' ? 12 : 13];
  const missing = keys.filter((i) => !g.visited.includes(i));
  return W[missing.find((i) => W[i].x >= p.x - 25) ?? missing.at(-1)];
}
export const canFinish = (g, p) => g.stage === 'lake' && distance(p, W[13]) < 12;

// A second, sheltered contour around the exposed ridge. Both ends coincide with the trail.
export const fork = Array.from({ length: 61 }, (_, i) => {
  const p = routePointByDist(RIDGE_START + ((RIDGE_END - RIDGE_START) * i) / 60);
  return [p.x, p.y, p.z - 125 * Math.sin((Math.PI * i) / 60), p.s];
});
const cells = new Map(),
  segments = [];
for (const line of [path, fork])
  for (let i = 1; i < line.length; i++) {
    const [x, , z, s] = line[i - 1],
      [bx, , bz, end] = line[i],
      dx = bx - x,
      dz = bz - z;
    const seg = { x, z, s, dx, dz, end, len: dx * dx + dz * dz, branch: line === fork };
    segments.push(seg);
    for (let u = Math.floor((Math.min(x, bx) - 12) / 16); u <= Math.floor((Math.max(x, bx) + 12) / 16); u++)
      for (
        let v = Math.floor((Math.min(z, bz) - 12) / 16);
        v <= Math.floor((Math.max(z, bz) + 12) / 16);
        v++
      ) {
        const key = u * 1000 + v;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(seg);
      }
  }
export function project({ x, z }, stage, nearOnly = false) {
  const nearby = cells.get(Math.floor(x / 16) * 1000 + Math.floor(z / 16));
  let best = Infinity,
    s = 0,
    branch = false;
  function scan(list) {
    for (const a of list) {
      if (stage && (stage === 'return' || stage === 'lake' ? a.s < marks[12] : a.end > marks[12])) continue;
      const u = x - a.x,
        v = z - a.z,
        t = Math.max(0, Math.min(1, (u * a.dx + v * a.dz) / (a.len || 1)));
      const d = (u - a.dx * t) ** 2 + (v - a.dz * t) ** 2;
      if (d < best) {
        best = d;
        s = a.s + (a.end - a.s) * t;
        branch = a.branch;
      }
    }
  }
  if (nearby) scan(nearby);
  if (best > 144 && !nearOnly) scan(segments);
  return { s, dist: Math.sqrt(best), branch };
}
export function mileage(g, p, complete) {
  if (complete) return ROUTE_LENGTH;
  let s = project(p, g.stage).s;
  if (g.stage === 'ridge') s = Math.min(s, marks[8]);
  return Math.min(ROUTE_LENGTH - 2, s);
}
