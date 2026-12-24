import { camps, distance, marks, project } from './progress.js';
import { WAYPOINTS, RIDGE_START, RIDGE_END, worldYToAlt, routePointByDist } from './mountain.js';
import { modes } from './supplies.js';
import { pace, slopeFactor } from './movement.js';
export const tempStageOf = (t) => (t >= 35.5 ? 0 : t >= 33.5 ? 1 : t >= 31 ? 2 : 3);
export const vitals = () => ({
  stamina: 100,
  lock: false,
  temp: 37,
  tempStage: 0,
  fatigue: 0,
  wet: 0,
  injury: 0,
  heat: 0,
  building: 0,
  camping: false,
  steady: false,
  shelter: '暴露',
  change: 0,
});
export function site(a, h, wind = 1, trail = project(a.pos)) {
  const { x, z } = a.pos;
  a.exposure =
    trail.dist <= 3 && trail.s >= RIDGE_START && trail.s <= RIDGE_END ? (trail.branch ? 0.55 : 1.23) : 1;
  a.camp = camps.find((c) => distance(a.pos, c) < 40);
  const shield = h(x - wind * 7, z - 3) - h(x, z);
  a.shelter = a.camp
    ? '营地'
    : (trail.branch && trail.dist < 3) || a.buddyShelter || shield > (a.shelter === '受庇护' ? 1 : 2.5)
      ? '受庇护'
      : '暴露';
}
export function pitch(a, moving, dt) {
  if (!a.building) return false;
  if (moving || !a.grounded || a.sliding || a.fallLeft || a.downed) {
    a.building = 0;
    return false;
  }
  a.building = Math.max(0, a.building - dt);
  if (a.building < 1e-8) {
    a.building = 0;
    a.camping = true;
    return true;
  }
  return false;
}
export function survive(a, dt, storm, night, sun = false) {
  const mode = modes[a.mode],
    high = worldYToAlt(a.pos.y) >= 3300;
  const env = a.camp ? 0.45 : high ? 1.45 : 1;
  const moving = a.speed > 0.01 && !a.camping;
  const exert = a.sprinting ? 2 : moving ? 1 + Math.min(1, Math.max(0, a.lastSlope) * 0.5) : 0;
  a.fatigue = Math.max(
    0,
    Math.min(
      100,
      a.fatigue +
        dt *
          (a.camping
            ? a.camp
              ? -3
              : -1.25
            : exert
              ? exert * 0.22 * mode.fatigue * (night ? 1.3 : 1)
              : -0.25),
    ),
  );
  a.wet = Math.max(0, Math.min(1, a.wet + dt * (a.camping ? -0.03 : storm > 0.5 ? 0.014 : -0.006)));
  let rate;
  if (a.camping) {
    a.injury = Math.max(0, a.injury - dt * (a.camp ? 3 : 1));
    a.stamina = Math.min(100 - a.fatigue * 0.46, a.stamina + (a.camp ? 28 : 12) * dt);
    rate = a.camp ? 0.38 : storm > 0.5 ? (a.shelter === '暴露' ? -0.008 : 0.018) : 0.15;
  } else if (storm > 0.01 || night) {
    const activity = moving ? (a.sprinting ? 0.6 : 0.85) : 1.25;
    rate = -Math.min(
      0.12,
      (storm ? 0.042 * storm * activity : 0.012) *
        env *
        (a.exposure || 1) *
        mode.cold *
        a.loadout.coldMul *
        (a.buddyName ? 0.75 : 1) *
        (a.buddyShelter ? 0.5 : 1) *
        (a.assisted ? 0.72 : 1),
    );
  } else rate = 0.03;
  if (sun) rate += 0.05;
  if (rate > 0) rate *= 1 - 0.45 * a.wet;
  const heat = Math.min(dt, a.heat);
  a.heat -= heat;
  a.change = rate + (0.15 * heat) / dt;
  a.temp = Math.max(30, Math.min(37, a.temp + a.change * dt));
}
export function campTimes(a, h, storm) {
  const { s, dist, branch } = project(a.pos);
  if (dist > 15 || branch) return [];
  const values = camps.map((w) => ({ w, s: marks[WAYPOINTS.indexOf(w)] }));
  return [values.filter((c) => c.s < s).at(-1), values.find((c) => c.s >= s)]
    .map((c, i) => {
      if (!c) return null;
      const dir = i ? 1 : -1;
      let cost = dist;
      for (let r = s; (c.s - r) * dir > 35; r += dir * 5) {
        const p = routePointByDist(r),
          q = routePointByDist(r + dir * 5);
        cost += 5 / slopeFactor((h(q.x, q.z) - h(p.x, p.z)) / 5, a.mode);
      }
      const seconds = cost / pace(a, storm);
      return {
        ...c,
        dir,
        seconds,
        label:
          (i ? '前' : '后') +
          c.w.name +
          ' ' +
          Math.floor(seconds * 0.88) +
          '–' +
          Math.ceil(seconds * 1.16) +
          '秒',
      };
    })
    .filter(Boolean);
}

export function applyMeal(a, cooked = false) {
  if (cooked) {
    a.fatigue = Math.max(0, a.fatigue - (a.tool === 'stove' ? 60 : 30));
    a.wet = 0;
  }
  a.stamina = Math.min(100 - a.fatigue * 0.46, a.stamina + 40);
  a.heat = 8;
}
