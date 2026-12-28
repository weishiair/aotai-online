import assert from 'node:assert/strict';
import { actor } from './replay.mjs';
import { move, pace, slopeFactor, SLIP_WINDOW_SECONDS } from '../public/shared/movement.js';
import { heightAt as h, surfaceHeightAt as surface } from '../public/shared/height.js';
import { routePointByDist as point } from '../public/shared/mountain.js';
import { survive } from '../public/shared/survival.js';
import { stepHiker } from '../server/hikers.js';

// Steep ridge approach off 飞机梁 on the v1.5 pure-real Copernicus terrain.
function ridge(mode, fps, response, start = 2700, reaction = 0.3) {
  const a = actor('balanced', mode);
  a.tool = 'poles';
  a.pos = point(start);
  const q = point(start + 3);
  const input = { x: q.x - a.pos.x, z: q.z - a.pos.z, sprint: response !== 'walk' };
  a.steady = response === 'steady';
  let warning, slip, fall;
  for (let i = 0; i < fps * 8; i++) {
    const brake = slip != null && i / fps - slip >= reaction;
    if (brake && response === 'brace') a.steady = true;
    move(a, brake && response === 'release' ? { x: 0, z: 0 } : input, 1 / fps, h, surface, 1);
    if (a.danger > 0.12) warning ??= i / fps;
    if (a.sliding) slip ??= i / fps;
    if (a.fallLeft) fall ??= i / fps;
    if (a.recover) break;
  }
  return { a, warning, slip, fall };
}
for (const fps of [20, 30, 60, 120]) {
  assert.equal(ridge('roam', fps, 'rush').fall, undefined);
  for (const mode of ['trek', 'extreme']) {
    const { a, warning, slip, fall } = ridge(mode, fps, 'rush');
    assert.ok(slip - warning > 0.8);
    assert.ok(fall - slip >= 2 - 1e-6 && fall - slip <= SLIP_WINDOW_SECONDS + 1 / fps + 1e-6);
    assert.equal(a.critical, mode === 'extreme');
    assert.equal(a.injury, mode === 'extreme' ? 20 : 12);
    assert.ok(a.recover && !a.sliding && !a.fallLeft);
    for (const response of ['brace', 'release', 'steady']) {
      const safe = ridge(mode, fps, response);
      assert.equal(safe.fall, undefined);
      assert.equal(safe.a.injury, 0);
      assert.equal(!!safe.slip, response !== 'steady');
    }
    const walk = ridge(mode, fps, 'walk');
    assert.ok(walk.fall && !walk.a.critical);
    for (const response of ['brace', 'release']) {
      const late = ridge(mode, fps, response, 2700, 1.9);
      assert.ok(late.slip != null && late.a.recover && late.fall == null, 'a late continuous brace still works');
    }
    console.log(
      mode,
      fps,
      'FPS',
      'warn',
      warning.toFixed(2),
      'slip',
      slip.toFixed(2),
      'fall',
      fall.toFixed(2),
      a.critical ? 'SOS' : 'sprain',
    );
  }
}
const hurt = ridge('trek', 60, 'rush').a;
hurt.recover = 0;
move(hurt, { x: 1, z: 0, jump: true, sprint: true }, 0.05, h, surface, 0);
assert.ok(hurt.grounded && !hurt.sprinting);
const slow = pace(hurt, 0);
hurt.assisted = true;
assert.ok(pace(hurt, 0) > slow);
hurt.camping = true;
hurt.camp = true;
for (let i = 0; i < 241; i++) survive(hurt, 1 / 60, 0, false);
assert.equal(hurt.injury, 0);
assert.ok(slopeFactor(-2, 'trek') < slopeFactor(0, 'trek'));
for (const mode of ['roam', 'trek', 'extreme']) {
  const a = actor('balanced', mode);
  a.pos = { x: 0, y: 10, z: 0 };
  a.grounded = false;
  a.takeoff = 10;
  for (let i = 0; i < 120 && !a.grounded; i++)
    move(
      a,
      { x: 0, z: 0 },
      1 / 60,
      () => 0,
      () => 0,
      0,
    );
  assert.equal(a.critical, mode !== 'roam');
}
for (const mode of ['trek', 'extreme']) {
  const bot = { s: 2650, loadout: 'balanced' };
  let braced = false;
  for (let i = 0; i < 360; i++) {
    stepHiker(bot, mode, i < 80 ? 'storm' : 'sunny', 0.1);
    braced ||= bot.walker.steady;
    assert.equal(bot.mv, 1);
    assert.equal(bot.injured, false);
  }
  assert.ok(braced && !bot.walker.steady && bot.s > 2650);
}
console.log('PASS 制动、稳步、跳落、扭伤限制、搀扶、休养、背景行者遇险稳步并恢复行走');
