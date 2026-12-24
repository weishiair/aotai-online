import './check-route.mjs';
import { heightAt as h, surfaceHeightAt as surface } from '../public/shared/height.js';
import { routePointByDist as point, ROUTE_LENGTH, WAYPOINTS as W } from '../public/shared/mountain.js';
import { project, visit, freshProgress, canFinish, distance, camps } from '../public/shared/progress.js';
import { move, footing } from '../public/shared/movement.js';
import {
  applyMeal,
  vitals,
  site,
  survive,
  pitch,
  tempStageOf,
  campTimes,
} from '../public/shared/survival.js';
import { LOADOUTS, inventory, collect, meal } from '../public/shared/supplies.js';
export const packs = Object.keys(LOADOUTS);
export function actor(pack, mode) {
  return { ...footing(), ...vitals(), pos: point(8), mode, loadout: LOADOUTS[pack], tool: 'stove' };
}
export function cycle(t, [clear, storm]) {
  const u = t % (clear + 25 + storm);
  if (u < clear) return { phase: 'sunny', remainSec: clear - u };
  if (u < clear + 25) return { phase: 'warning', remainSec: clear + 25 - u };
  return { phase: 'storm', remainSec: clear + 25 + storm - u };
}
export function walk({
  pack = 'balanced',
  mode = 'roam',
  fps = 60,
  offset = 0,
  weather = [90, 65],
  strategy = 'A',
  sunny = false,
  local = null,
  limit = 6000,
} = {}) {
  const a = actor(pack, mode),
    g = freshProgress(),
    bag = inventory(pack, mode);
  const dt = 1 / fps,
    out = {
      mode,
      pack,
      fps,
      offset,
      weather,
      strategy,
      result: 'timeout',
      time: 0,
      min: 37,
      stages: [0, 0, 0, 0],
      eaten: 0,
      camp: 0,
      slips: 0,
      falls: 0,
      braces: 0,
      maxOffset: 0,
      stalls: [],
      rescues: 0,
      storms: 0,
    };
  let target = 10,
    checkpoint = 0,
    stuck = 0,
    plan = null,
    prev = '',
    cool = 0;
  for (let i = 0; i < limit * fps; i++) {
    const t = i * dt,
      now = t + offset,
      pos = a.pos;
    const day = (6.33 / 24 + now / 480) % 1,
      night = !sunny && (day < 0.23 || day > 0.81);
    const wx = sunny ? { phase: 'sunny' } : local ? local(now, pos) : cycle(now, weather);
    const storm = wx.phase === 'storm' ? 1 : wx.phase === 'warning' ? 0.35 : 0;
    site(a, h);
    collect(bag, pos);
    if (storm === 1 && prev !== 'storm') out.storms++;
    if (strategy !== 'A' && a.temp < 35.6 && !meal(bag, t * 1000)) {
      out.eaten++;
      applyMeal(a);
    }
    if (strategy === 'C') {
      if (wx.phase === 'warning' && prev !== 'warning') {
        const c = campTimes(a, h, storm).sort((a, b) => a.seconds - b.seconds)[0];
        plan = c && c.seconds < wx.remainSec ? c.w : 'tent';
      }
      if (wx.phase === 'sunny') {
        if (a.camping) cool = t + 6;
        plan = null;
        a.camping = false;
        a.building = 0;
      }
      if (plan && (plan === 'tent' || a.camp || storm === 1) && !a.camping && !a.building && t >= cool)
        a.building = 2;
    }
    prev = wx.phase;
    if (strategy === 'C' && mode !== 'roam' && !a.steady && a.danger >= 0.3) {
      a.steady = true;
      a.cautiousUntil = t + 4;
      out.braces++;
    }
    if (t >= a.cautiousUntil) a.steady = false;
    if ((!a.camping && !a.building) || a.sliding || a.fallLeft) {
      while (target < ROUTE_LENGTH && distance(pos, point(target)) < 1.7)
        target = Math.min(target + 0.65, ROUTE_LENGTH);
      const back = plan && plan !== 'tent' && plan.x < pos.x;
      if (back) target = project(pos).s;
      const to = point(back ? target - 2 : target);
      const x = to.x - pos.x,
        z = to.z - pos.z,
        len = Math.hypot(x, z) || 1;
      const sliding = a.sliding,
        falling = a.fallLeft;
      const tr = move(a, { x: x / len, z: z / len }, dt, h, surface, storm);
      if (!sliding && a.sliding) out.slips++;
      if (!falling && a.fallLeft) out.falls++;
      if (a.critical && !a.fallLeft) {
        out.result = 'fall';
        out.time = t + dt;
        break;
      }
      out.maxOffset = Math.max(out.maxOffset, tr.dist);
      if (Math.abs(target - checkpoint) > 1) {
        checkpoint = target;
        stuck = 0;
      } else if ((stuck += dt) > 5) {
        out.stalls.push({ s: tr.s, speed: a.speed, aim: [x, z] });
        stuck = 0;
      }
    } else {
      a.speed = 0;
      pitch(a, false, dt);
      out.camp += dt;
    }
    survive(a, dt, storm, night);
    a.tempStage = tempStageOf(a.temp);
    out.min = Math.min(out.min, a.temp);
    out.stages[a.tempStage] += dt;
    visit(g, pos);
    out.time = t + dt;
    if (canFinish(g, pos)) {
      out.result = 'lake';
      break;
    }
    if (a.temp <= 30) {
      out.result = 'down';
      break;
    }
  }
  return JSON.parse(
    JSON.stringify({ ...out, left: bag.food, visited: g.visited.length }, (_, v) =>
      typeof v === 'number' ? +v.toFixed(3) : v,
    ),
  );
}
