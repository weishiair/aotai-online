import assert from 'node:assert/strict';
import { baseline } from './check-route.mjs';
const data = baseline();
assert.deepEqual(data, baseline());
assert.ok(!data.visited.includes('拔仙台'));
assert.ok(data.serverKeys.length >= 3);
console.log('新底图保留旧规则提前结算的回归场景');
import {
  WAYPOINTS as W,
  anchor,
  ROUTE_LENGTH,
  routePointByDist as point,
} from '../public/shared/mountain.js';
import { freshProgress, visit, canFinish, marks, project } from '../public/shared/progress.js';
import { walk, packs, actor } from './replay.mjs';
import { move } from '../public/shared/movement.js';
import { heightAt as h, surfaceHeightAt as surface } from '../public/shared/height.js';
const g = freshProgress();
for (let i = 0; i <= ROUTE_LENGTH * 10; i++) visit(g, point(i / 10));
assert.deepEqual(
  g.visited,
  W.map((_, i) => i),
);
for (const seq of [
  [3, 4, 8, 13],
  [3, 4, 13, 12],
  [3, 12, 13],
  [13],
  [3, 8, 11, 13, 11, 13],
  [3, 12, 4, 13],
]) {
  const g = freshProgress();
  for (const i of seq) visit(g, W[i]);
  assert.ok(!canFinish(g, W[seq.at(-1)]));
}
assert.ok(project(W[13], 'summit').s < marks[12]);
for (const mode of ['roam', 'trek', 'extreme'])
  for (const pack of packs) {
    const runs = [30, 60].map((fps) =>
      walk({ mode, pack, fps, sunny: true, limit: { roam: 650, trek: 1800, extreme: 3600 }[mode] }),
    );
    for (const r of runs) {
      assert.equal(r.result, 'lake');
      assert.equal(r.visited, 14);
      assert.equal(r.stalls.length, 0);
    }
    assert.ok(Math.abs(runs[0].time / runs[1].time - 1) < 0.05);
    console.log(
      mode,
      pack,
      runs.map((r) => [r.time, r.slips, r.maxOffset]),
    );
  }
function slope(steady) {
  const a = actor('balanced', 'roam');
  a.steady = steady;
  a.pos = point(anchor(829));
  a.pos.z += 18;
  const start = a.pos.x,
    z = a.pos.z;
  let slips = 0,
    max = 0,
    warning = false;
  for (let i = 0; i < 1800 && a.pos.x < start + 32; i++) {
    const before = a.sliding;
    move(a, { x: 1, z: 0, sprint: true }, 1 / 60, h, surface, 1);
    if (!before && a.sliding) {
      assert.ok(warning);
      slips++;
    }
    if (a.danger > 0.3) warning = true;
    max = Math.max(max, Math.abs(a.pos.z - z));
  }
  assert.ok(a.pos.x >= start + 32);
  return { slips, max };
}
const rush = slope(false),
  steady = slope(true);
console.log({ rush, steady });
assert.ok(rush.slips > steady.slips && rush.max > steady.max);
import { front, sample } from '../public/shared/weather.js';
import { Room } from '../public/shared/room.js';
import { survive, site, pitch, tempStageOf } from '../public/shared/survival.js';
import { fork, distance } from '../public/shared/progress.js';
import { inventory, collect, transfer } from '../public/shared/supplies.js';
import { cycle } from './replay.mjs';
const sky = front(263, 0, 'trek');
for (const t of [0, 110, 135, 190, 450, 1800]) {
  assert.deepEqual(sample(sky, t * 1000, W[3]), sample(structuredClone(sky), t * 1000, W[3]));
}
assert.notEqual(sample(sky, 225000, W[3]).phase, sample(sky, 225000, W[5]).phase);
assert.deepEqual(
  [89, 90, 114, 115, 180].map((t) => cycle(t, [90, 65]).phase),
  ['sunny', 'warning', 'warning', 'storm', 'sunny'],
);
assert.deepEqual([37, 35.5, 35.49, 33.5, 33.49, 31, 30.99].map(tempStageOf), [0, 0, 1, 1, 2, 2, 3]);
const warm = actor('balanced', 'roam');
warm.temp = 32;
warm.heat = 8;
for (let i = 0; i < 480; i++) survive(warm, 1 / 60, 0, false);
assert.ok(Math.abs(warm.temp - 33.44) < 1e-6);
warm.building = 2;
pitch(warm, true, 0.1);
assert.equal(warm.building, 0);
warm.building = 2;
pitch(warm, false, 1.99);
assert.ok(!warm.camping);
pitch(warm, false, 0.02);
assert.ok(warm.camping);
const bag = inventory('light', 'roam'),
  other = inventory('heavy', 'roam');
assert.equal(collect(bag, W[1]), 2);
assert.equal(collect(bag, W[5]), 0);
for (let i = 0; i < 2; i++) {
  transfer(bag, other);
  assert.equal(collect(bag, W[5]), 1);
}
assert.equal(collect(bag, W[5]), 0);
const messages = [];
const room = new Room('trek', (_, msg) => messages.push(structuredClone(msg)), 0, 263);
const add = (id) => room.join({ id, name: '玩家' + id, loadout: 'light', modern: true }, 0);
const a = add(1),
  b = add(2);
let n = 0;
function act(p, action, t, ok, extra = {}) {
  const req = { action, runId: p.runId, requestId: ++n, ...extra };
  room.action(p, req, t);
  assert.equal(messages.at(-1).ok, ok, action);
  return req;
}
act(a, 'eat', 1, true);
act(b, 'down', 2, true);
const rescue = { targetId: 2, downId: b.down.id };
act(a, 'eat', 8002, true);
act(a, 'rescue', 8003, false, rescue);
assert.equal(a.bag.food, 0);
act(a, 'down', 8004, true);
act(a, 'rescue', 8005, false, rescue);
room.tick(25000, true, () => false);
assert.equal(a.stats.rescuedByTeam, 1);
assert.equal(b.stats.rescuedByTeam, 1);
room.reset(a, 26000);
room.reset(b, 26000);
act(a, 'team', 26010, true, { targetId: 2, targetRun: b.runId });
act(b, 'accept', 26020, true, { inviteId: b.invite.id });
for (const q of [a, b]) room.pos(q, { ...W[1], mv: 3 }, 26100);
for (let t = 27000; t <= 38000; t += 250) room.tick(t, true, () => false);
assert.ok(a.stats.together > 10 && b.stats.together > 10);
room.leave(b);
assert.equal(a.team, null);
const found = new Set();
for (let t = 39000; t < 810000; t += 250) {
  room.tick(t, false, () => sample(room.front, t, a).on);
  const e = room.story;
  if (!e || e.walking || found.has(e.kind)) continue;
  found.add(e.kind);
  if (e.kind === 'sun') continue;
  room.pos(a, { x: e.x, z: e.z }, t);
  act(a, 'story', t, true, { storyId: e.id });
  act(a, 'story', t + 1, false, { storyId: e.id });
}
assert.equal(found.size, 4);
assert.equal(a.stats.npc, 2);
for (const storm of [0, 1])
  for (const branch of [false, true]) {
    const a = actor('balanced', 'trek');
    a.pos = point(anchor(505));
    a.steady = !!storm; // Normal pace in clear weather, deliberate footing under full storm.
    let idx = 0,
      max = 0;
    const path = branch ? fork.map(([x, , z]) => ({ x, z })) : fork.map((p) => point(p[3]));
    path.push(point(anchor(630)));
    for (let i = 0; i < 20000 && idx < path.length; i++) {
      const d = distance(a.pos, path[idx]);
      if (d < 1) {
        idx++;
        continue;
      }
      const q = path[idx];
      const r = move(a, { x: (q.x - a.pos.x) / d, z: (q.z - a.pos.z) / d }, 1 / 60, h, surface, storm);
      if (idx === 30) {
        site(a, h, 1, r);
        assert.equal(r.branch, branch);
        assert.equal(a.exposure, branch ? 0.55 : 1.23);
      }
      max = Math.max(max, r.dist);
    }
    assert.equal(idx, path.length);
    assert.ok(max < 1.1);
  }
console.log('PASS 局部相位、体温、搭建、库存争用、守夜、离队、四类事件、双路汇合');
