import { walk, actor, packs } from './replay.mjs';
import { front, sample } from '../public/shared/weather.js';
import { applyMeal, site, pitch, survive, tempStageOf } from '../public/shared/survival.js';
import { inventory, collect, meal } from '../public/shared/supplies.js';
import { move } from '../public/shared/movement.js';
import { heightAt as h, surfaceHeightAt as surface } from '../public/shared/height.js';
import { anchor, routePointByDist as point } from '../public/shared/mountain.js';
import { distance } from '../public/shared/progress.js';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const runs = [];
for (const mode of ['roam', 'trek', 'extreme'])
  for (const pack of packs) {
    const f = front(263, 0, mode);
    const r = walk({
      mode,
      pack,
      strategy: mode === 'roam' ? 'B' : 'C',
      local: (t, p) => sample(f, t * 1000, p),
    });
    r.weather = f;
    assert.equal(r.result, 'lake');
    assert.equal(r.visited, 14);
    assert.equal(r.stalls.length, 0);
    const [min, max] = { roam: [5, 10], trek: [15, 25], extreme: [40, 60] }[mode];
    assert.ok(r.time >= min * 60 && r.time <= max * 60);
    runs.push(r);
  }
console.table(
  runs.map(({ mode, pack, time, camp, min, storms, slips, rescues, eaten, left }) => ({
    mode,
    pack,
    time,
    camp,
    min,
    storms,
    slips,
    rescues,
    eaten,
    left,
  })),
);
const rows = [];
for (const [scene, oldStart, temp] of [
  ['营地近', 206, 36],
  ['营地远', 453, 36],
  ['重度低温', 584, 30.85],
  ['队友落后', 245, 35.5],
]) {
  const start = anchor(oldStart);
  for (const choice of ['继续', '搭帐', '折返']) {
    const a = actor('balanced', 'trek'),
      bag = inventory('balanced', 'trek');
    a.pos = point(start);
    a.temp = temp;
    a.tempStage = tempStageOf(temp);
    const dt = 1 / 60,
      dir = choice === '折返' ? -1 : 1;
    let aim = start + 2 * dir,
      min = temp,
      elapsed = 0,
      met = false,
      eaten = 0;
    for (let i = 0; i < 80 * 60; i++) {
      elapsed = i * dt;
      site(a, h);
      collect(bag, a.pos);
      if (a.temp < 35.6 && !meal(bag, i * 1000 * dt)) {
        applyMeal(a);
        eaten++;
      }
      if (scene === '队友落后' && distance(point(start - 46 + Math.min(46, elapsed * 1.4)), a.pos) < 25) {
        a.buddyName = '同行者';
        met = true;
      } else a.buddyName = '';
      const storm = elapsed < 25 ? 0.35 : 1;
      if (choice === '搭帐' || (choice === '折返' && a.camp)) {
        if (!a.camping && !a.building) a.building = 2;
        pitch(a, false, dt);
        a.speed = 0;
      } else {
        while (distance(point(aim), a.pos) < 1.6) aim += 0.6 * dir;
        const q = point(aim),
          d = distance(a.pos, q);
        move(a, { x: (q.x - a.pos.x) / d, z: (q.z - a.pos.z) / d }, dt, h, surface, storm);
      }
      survive(a, dt, storm, true);
      a.tempStage = tempStageOf(a.temp);
      min = Math.min(min, a.temp);
      if (a.temp <= 30) break;
    }
    rows.push({
      scene,
      choice,
      elapsed: Math.round(elapsed),
      min: +min.toFixed(2),
      end: +a.temp.toFixed(2),
      eaten,
      left: bag.food,
      met,
      advance: Math.round(aim - start - 2 * dir),
    });
  }
}
console.table(rows);
writeFileSync('docs/scenarios.json', JSON.stringify({ runs, rows }, null, 2) + '\n');
