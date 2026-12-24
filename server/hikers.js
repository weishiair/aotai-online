// Background hikers follow moving targets on the trail. They never compete for
// supplies or open rescue requests intended for real players.
import { routePointByDist as point, ROUTE_LENGTH } from '../public/shared/mountain.js';
import { distance } from '../public/shared/progress.js';
import { heightAt, surfaceHeightAt } from '../public/shared/height.js';
import { move, footing, criticalThreshold } from '../public/shared/movement.js';
import { vitals, site, survive } from '../public/shared/survival.js';
import { LOADOUTS } from '../public/shared/supplies.js';

export function stepHiker(bot, mode, phase, dt) {
  if (!bot.walker) {
    bot.direction = 1;
    bot.walker = {
      ...footing(),
      ...vitals(),
      mode,
      loadout: LOADOUTS[bot.loadout],
      tool: 'poles',
      pos: point(bot.s),
      careful: 0,
    };
  }
  const a = bot.walker;
  const storm = phase === 'storm' ? 1 : phase === 'warning' ? 0.35 : 0;
  // A cautious walker slows at the first warning. Others may actually fall,
  // but always brace before a critical slide.
  if (a.danger > 0.25 && (bot.loadout !== 'balanced' || (a.sliding && a.impact >= criticalThreshold(mode))))
    a.careful = 5;
  if (a.recover) a.careful = 28;
  a.steady = a.careful > 0;
  a.careful = Math.max(0, a.careful - dt);
  if (!a.fallLeft && !a.sliding && !a.danger && (a.injury || a.fatigue > 75 || a.temp < 34.5))
    a.camping = true;
  if (a.camping && !a.injury && a.fatigue < 45 && a.temp > 35.5) a.camping = false;
  if (a.camping) a.speed = 0;
  else {
    // Turn around on the trail instead of teleporting into the start area.
    if ((bot.s === ROUTE_LENGTH || bot.s === 0) && distance(a.pos, point(bot.s)) < 1.6)
      bot.direction = bot.s === 0 ? 1 : -1;
    while (distance(a.pos, point(bot.s)) < 1.6) {
      const next = Math.max(0, Math.min(ROUTE_LENGTH, bot.s + bot.direction * .65));
      if (next === bot.s) break;
      bot.s = next;
    }
    const q = point(bot.s);
    const dx = q.x - a.pos.x,
      dz = q.z - a.pos.z;
    move(a, { x: dx, z: dz }, dt, heightAt, surfaceHeightAt, storm);
    bot.ry = a.fallLeft ? a.fallYaw : Math.atan2(dx, dz);
  }
  site(a, heightAt);
  survive(a, dt, storm, false);
  const { x, y, z } = a.pos;
  Object.assign(bot, {
    x,
    y,
    z,
    fallLeft: a.fallLeft,
    injured: !!a.injury,
    mv: a.camping ? 3 : a.fallLeft ? 5 : a.sliding ? 6 : 1,
  });
}
