import assert from 'node:assert/strict';
import './check-route.mjs';
import { heightAt } from '../public/shared/height.js';
import { routePointByDist as point, ROUTE_LENGTH } from '../public/shared/mountain.js';
import { concealed, readView, AI_RANGE, encounterSite, walkingPoint } from '../public/shared/encounters.js';
import { Room, brief } from '../public/shared/room.js';
import { distance } from '../public/shared/progress.js';
import { stepHiker } from '../server/hikers.js';
const now = 16000;
function view(s, sign = 1) {
  const p = point(s),
    q = point(s + 4 * sign);
  const yaw = Math.atan2(q.x - p.x, q.z - p.z);
  const dx = Math.sin(yaw),
    dz = Math.cos(yaw);
  return {
    ...p,
    y: heightAt(p.x, p.z),
    view: [p.x - dx * 6, heightAt(p.x, p.z) + 3, p.z - dz * 6, dx, 0, dz, 0.8],
  };
}
const r = new Room('trek', () => {}, 0, 123);
const a = r.join({ id: 1 }, 0);
const b = r.join({ id: 2 }, 0);
r.pos(a, view(8, -1), now);
r.pos(b, view(8), now);
const first = point(8 + 6.65 * 7);
assert.ok(concealed(a, first, now));
assert.ok(!concealed(b, first, now));
assert.ok(!concealed(a, point(10), now));
assert.ok(!concealed(a, first, now + 851));
assert.equal(readView(a, [...view(8).view.slice(0, 6), NaN]), null);
assert.equal(readView(a, [0, 0, 0, 0, 0, 1, 0.9]), null);
assert.equal(brief(a).view, undefined);
r.tick(now, false, () => false);
assert.ok(r.story?.kind === 'npc' && r.story.origin > first.s);
for (const p of [a, b]) assert.ok(concealed(p, r.story, now));
const next = walkingPoint(r.story, now + 12000);
r.tick(now + 12000, false, () => false);
assert.ok(distance(r.story, next) < 0.001 && !r.story.walking);
console.log(
  'PASS both views, close exclusion, stale and invalid views, shared motion',
  r.story.origin,
  r.story.s,
);
const blocked = new Room('trek', () => {}, 0, 343);
for (const [i, s] of [8, 130, 235].entries()) {
  const p = blocked.join({ id: i + 1 }, 0);
  blocked.pos(p, point(s), now);
}
blocked.tick(now, false, () => false);
assert.equal(blocked.story, null);
assert.equal(blocked.storyIndex, 0);
for (const p of [...blocked.players.values()].slice(1)) blocked.leave(p);
blocked.tick(now + 1010, false, () => false);
assert.ok(blocked.story && blocked.story.origin >= AI_RANGE);
console.log('PASS no safe site, defer without consuming the event, retry');
let near = 0,
  far = 0,
  deferrals = 0;
for (const pace of [3.65, 6.65, 14])
  for (let s = 8; s < ROUTE_LENGTH; s += 25) {
    const p = view(s);
    p.view = readView(p, p.view);
    p.lastPos = now;
    const site = encounterSite([p], s, pace, now, () => true);
    if (!site) {
      deferrals++;
      continue;
    }
    assert.ok(concealed(p, site, now));
    if (distance(p, site) > AI_RANGE) far++;
    else near++;
  }
console.log('full trail sample', { near, far, deferrals });
assert.ok(near && far);
for (const mode of ['roam', 'trek', 'extreme']) {
  const b = { s: ROUTE_LENGTH - 0.3, loadout: 'balanced' };
  let last = point(b.s);
  for (let i = 0; i < 80; i++) {
    stepHiker(b, mode, 'sunny', 0.1);
    assert.ok(distance(b, last) < 1.7);
    last = { ...b };
  }
  assert.ok(b.s < ROUTE_LENGTH - 3 && b.direction === -1);
  b.s = 0;
  b.walker.pos = point(0);
  stepHiker(b, mode, 'sunny', 0.1);
  assert.ok(b.s > 0 && b.direction === 1 && distance(b, point(0)) < 1.7);
}
console.log('PASS continuous turn at both endpoints across three modes');
