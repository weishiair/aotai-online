import {
  WAYPOINTS as W, byId, branches, trails, MAP_VERSION, ROUTE_LENGTH, routePointByDist,
} from './mountain.js';

export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const nearestWaypoint = (p) => W.reduce((a, b) => (distance(p, a) <= distance(p, b) ? a : b));
export const camps = W.filter((w) => w.kind === 'camp');
export const marks = W.map(w => w.s);
export const fork = branches.find(b => b.id === 'wind').line;
export const descentFork = branches.find(b => b.id === 'slope').line;
// Both alternates rejoin before the next core milestone, so either path counts.
// Camps are optional rest/supply stops; only core milestones are mandatory in order.
export const LEGACY_GATES_14 = [
  'camp2900', 'ao', 'shrine', 'plane', 'saddle', 'west', 'scree', 'array',
  'plateau', 'lake', 'summit', 'divide', 'shelter', 'forest', 'brook', 'exit',
];
export const GATES = [
  'ao', 'plane', 'scree', 'lake', 'summit', 'forest', 'exit',
];
const required = new Set(GATES);
const STATION_RADIUS = 12;
export const STAGES = {
  ascent: '入山', ridge: '越脊', lake: '趋大爷海', summit: '冲顶拔仙台',
  descent: '高山下撤', forest: '下穿林带', exit: '出山', station: '值守站', home: '平安出山',
};
export function stageOf(passed) {
  if (passed.includes('exit')) return 'station';
  if (passed.includes('forest')) return 'exit';
  if (passed.includes('summit')) return 'descent';
  if (passed.includes('lake')) return 'summit';
  if (passed.includes('scree')) return 'lake';
  if (passed.includes('ao')) return 'ridge';
  return 'ascent';
}
export function legacyStageOf14(passed) {
  if (passed.includes('exit')) return 'station';
  if (passed.includes('forest')) return 'exit';
  if (passed.includes('shelter')) return 'forest';
  if (passed.includes('summit')) return 'descent';
  if (passed.includes('lake')) return 'summit';
  if (passed.includes('plateau')) return 'lake';
  if (passed.includes('ao')) return 'ridge';
  return 'ascent';
}
export const freshProgress = () => ({
  route: MAP_VERSION, seen: [], visited: [], passed: [], stage: 'ascent',
  milestones: {}, alternatives: {},
});
export const stamp = (day) => ({
  day: day?.dayNumber ?? 1, minute: Math.min(1439, Math.floor((day?.timeOfDay ?? 0) * 1440 + 1e-8)),
  simSec: +(day?.simSec ?? 0).toFixed(3),
});
export function formatStamp(t) {
  if (!t) return '—';
  return '第' + t.day + '天 ' + String(Math.floor(t.minute / 60)).padStart(2, '0') + ':' + String(t.minute % 60).padStart(2, '0');
}
export function goal(g) {
  return byId[GATES[g?.passed?.length ?? 0] ?? 'exit'];
}
export function visit(g, p, day) {
  if (g.stage === 'home') return false;
  let changed = false;
  const target = goal(g);
  for (const w of W) {
    const radius = w.id === 'exit' ? STATION_RADIUS : w.id === 'summit' || w.id === 'lake' ? 16 : required.has(w.id) ? 36 : 24;
    if (Math.abs(p.x - w.x) >= radius || distance(w, p) >= radius) continue;
    if (!g.seen.includes(w.index)) { g.seen.push(w.index); changed = true; }
    if (g.visited.includes(w.index) || w.s > target.s || (required.has(w.id) && target !== w)) continue;
    g.visited.push(w.index);
    if (w === target) {
      g.passed.push(w.id);
      g.stage = stageOf(g.passed);
      if (w.id === 'summit' || w.id === 'lake') g.milestones[w.id] = stamp(day);
    }
    changed = true;
  }
  const prevS = g.passed.length ? byId[g.passed.at(-1)].s : 0;
  const nextTarget = goal(g);
  if (branches.some(b => !g.alternatives[b.id] && prevS <= b.start && nextTarget.s >= b.end)) {
    const here = project(p, g.stage, true);
    if (here.branchId && here.dist < 5 && !g.alternatives[here.branchId]) {
      const b = branches.find(b => b.id === here.branchId);
      // Near the merge, parallel main-trail footsteps also project onto the branch.
      if (b && distance(routePointByDist(here.s),p) > 8 && here.s > b.start + 25 && here.s < b.end - 25 && prevS <= b.start && nextTarget.s >= b.end) {
        g.alternatives[b.id] = true;
        changed = true;
      }
    }
  }
  return changed;
}
export function stationOutcome(g, p) {
  if (!g?.passed || g.stage === 'home' || !(distance(p, byId.exit) < STATION_RADIUS)) return null;
  // A pending station stamp alone can be a position update still in transit.
  if (g.passed.length < GATES.length - 1) return 'offRoute';
  if (g.stage === 'station' && g.passed.length === GATES.length &&
      GATES.every((id, i) => id === g.passed[i]) && g.milestones.summit && g.milestones.lake) return 'home';
  return null;
}
export const canFinish = (g, p) => stationOutcome(g, p) === 'home';

// The fine grid covers every segment within 12 units. Only far off-trail
// queries need the full scan. Trail distance is measured in the x/z plane.
const cells = new Map(), segments = [];
for (const [index, line] of trails.entries()) {
  for (let i = 1; i < line.length; i++) {
    const [x, , z, s] = line[i - 1], [bx, , bz, end] = line[i];
    const dx = bx - x, dz = bz - z;
    const seg = { x, z, s, dx, dz, end, len: dx*dx + dz*dz, branchId: branches[index-1]?.id ?? null };
    segments.push(seg);
    for (let u = Math.floor((Math.min(x,bx)-12)/16); u <= Math.floor((Math.max(x,bx)+12)/16); u++)
      for (let v = Math.floor((Math.min(z,bz)-12)/16); v <= Math.floor((Math.max(z,bz)+12)/16); v++) {
        const key = u * 1000 + v;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(seg);
      }
  }
}
export function project({ x, z }, stage, nearOnly = false) {
  const nearby = cells.get(Math.floor(x/16)*1000 + Math.floor(z/16));
  let best = Infinity, s = 0, branchId = null, px, pz;
  const min = stage === 'summit' ? byId.lake.s : ['descent','forest','exit','station','home'].includes(stage) ? byId.summit.s : 0;
  const max = stage === 'summit' ? byId.summit.s : ['ascent','ridge','lake'].includes(stage) ? byId.lake.s : ROUTE_LENGTH;
  function scan(list) {
    for (const a of list) {
      if (a.s < min || a.end > max) continue;
      const u = x-a.x, v = z-a.z, t = Math.max(0, Math.min(1, (u*a.dx+v*a.dz)/(a.len || 1)));
      const d = (u-a.dx*t)**2 + (v-a.dz*t)**2;
      if (d < best) {
        best = d; s = a.s + (a.end-a.s)*t;
        branchId = a.branchId; px = a.x + a.dx*t; pz = a.z + a.dz*t;
      }
    }
  }
  if (nearby) scan(nearby);
  if (best > 144 && !nearOnly) scan(segments);
  return { s, x: px, z: pz, dist: Math.sqrt(best), branch: !!branchId, branchId };
}
export function mileage(g, p, complete) {
  if (complete || g.stage === 'home') return ROUTE_LENGTH;
  return Math.min(ROUTE_LENGTH * .999, goal(g).s, project(p, g.stage).s);
}
// Point along the next bend, not straight across a valley to the next stamp.
// When a player overshoots a gate, lead them back along the same trail.
export function bearingTarget(g, p) {
  const w = goal(g), t = project(p);
  if (distance(w,p) < 40) return { ...w };
  const step = Math.min(24, Math.abs(w.s - t.s)) * Math.sign(w.s - t.s);
  const next = t.s + (t.dist > 24 ? 0 : step);
  // Cutting the approach bend can put the nearest point just inside the
  // forest fork. Follow blue flags once the hiker has entered that trail.
  const b = branches.find(b => b.id === t.branchId && t.s > b.start + 3 && next >= b.start && next <= b.end);
  return { ...w, ...routePointByDist(next, b?.line) };
}
