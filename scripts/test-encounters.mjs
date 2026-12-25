import assert from 'node:assert/strict';
import './check-route.mjs';
import { heightAt } from '../public/shared/height.js';
import { routePointByDist as point, ROUTE_LENGTH } from '../public/shared/mountain.js';
import { concealed, readView, AI_RANGE, encounterSite, walkingPoint } from '../public/shared/encounters.js';
import { Room, brief } from '../public/shared/room.js';
import { distance } from '../public/shared/progress.js';
import { stepHiker } from '../server/hikers.js';
import { MODES, PRESET_BY_ID } from '../public/shared/catalog.js';

function depart(room, id) {
  const p = room.join({ id }, 0);
  const result = room.action(p, {
    action: 'submitPurchase', runId: null, requestId: 1, cart: PRESET_BY_ID.balanced.cart,
  }, 0);
  assert.equal(result.ok, true, result.reason);
  return p;
}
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
const a = depart(r, 1), b = depart(r, 2);
r.advance(r.legacy.nextStorySim - 0.25);
const now = r.wallNow();
for (const [p, sign] of [[a, -1], [b, 1]]) {
  assert.ok(r.pos(p, { ...view(8, sign), runId: p.runId }, now));
}
const first = point(8 + MODES.trek.pace * 7);
assert.ok(concealed(a, first, now));
assert.ok(!concealed(b, first, now));
assert.ok(!concealed(a, point(10), now));
assert.ok(!concealed(a, first, now + 851));
assert.equal(readView(a, [...view(8).view.slice(0, 6), NaN]), null);
assert.equal(readView(a, [0, 0, 0, 0, 0, 1, 0.9]), null);
assert.equal(brief(a).view, undefined);
assert.equal(r.exportSave(a).player.view, undefined);
assert.equal(r.legacy.story, null);
r.advance(0.25);
const story = r.legacy.story;
assert.ok(story?.kind === 'npc' && story.walking && story.origin > first.s);
for (const p of [a, b]) assert.ok(concealed(p, story, r.wallNow()));
const next = walkingPoint({ ...story, start: 0 }, story.walkSec * 1000);
r.advance(Math.ceil(story.walkSec));
assert.equal(r.legacy.story, story);
assert.ok(distance(story, next) < 0.001 && !story.walking && story.s < story.origin);
console.log('PASS both views, close exclusion, stale and invalid views, shared motion', story.origin, story.s);

const blocked = new Room('trek', () => {}, 0, 343);
for (const [i, s] of [8, 130, 235].entries()) {
  const p = depart(blocked, i + 1);
  // Place observers along the trail with no camera reports.
  const { x, z } = point(s);
  Object.assign(p, { x, z, y: heightAt(x, z) });
}
blocked.advance(blocked.legacy.nextStorySim);
assert.equal(blocked.legacy.story, null);
assert.equal(blocked.legacy.storyIndex, 0);
assert.equal(blocked.legacy.npcDoneRuns.size, 0);
for (const p of [...blocked.players.values()].slice(1)) blocked.leave(p);
blocked.advance(5);
assert.ok(blocked.legacy.story?.origin >= AI_RANGE);
console.log('PASS no safe site, defer without consuming the event, retry');

// A valid view facing back should allow an earlier approach. Even with an
// unseen spawn, leave enough space for the walker to take several steps.
const behind = new Room('trek', () => {}, 0, 123);
const observer = depart(behind, 1);
behind.advance(44.75);
assert.ok(behind.pos(observer, { ...view(8, -1), runId: observer.runId }, behind.wallNow()));
behind.advance(.25);
const approaching = behind.legacy.story;
assert.ok(approaching.walking && distance(observer, approaching) < AI_RANGE);
behind.advance(1);
assert.ok(approaching.walking);
behind.disconnect(observer);
assert.equal(observer.view, null);
console.log('PASS unseen approach and camera reset on disconnect');

const night = new Room('trek', () => {}, 0, 124);
const hiker = depart(night, 1);
night.legacy.npcDoneRuns.add(hiker.runId);
night.simSec = 630;
night.advance(.25);
const lamp = night.legacy.story;
assert.ok(lamp.kind === 'light' && !lamp.walking && distance(hiker, lamp) > AI_RANGE);
night.simSec = lamp.untilSim;
night.advance(.25);
assert.equal(night.legacy.story, null);
assert.equal(night.legacy.storyIndex, 1);
console.log('PASS night light starts beyond sight and does not repeat that night');

let near = 0,
  far = 0,
  deferrals = 0;
for (const { pace } of Object.values(MODES))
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
