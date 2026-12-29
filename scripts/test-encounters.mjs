import assert from 'node:assert/strict';
import './check-route.mjs';
import { heightAt } from '../public/shared/height.js';
import { routePointByDist as point, ROUTE_LENGTH, byId } from '../public/shared/mountain.js';
import { concealed, readView, AI_RANGE, encounterSite, walkingPoint } from '../public/shared/encounters.js';
import { Room, brief } from '../public/shared/room.js';
import { distance } from '../public/shared/progress.js';
import { parseSave, wrapSave } from '../public/shared/saves.js';
import { stepHiker } from '../server/hikers.js';
import { MODES, PRESET_BY_ID } from '../public/shared/catalog.js';

function depart(room, id) {
  const p = room.join({ id }, 0);
  const result = room.action(p, {
    action: 'submitPurchase', runId: null, requestId: 1,
    cart: room.mode === 'extreme' ? PRESET_BY_ID.extreme.cart : PRESET_BY_ID.balanced.cart,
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
const first = point(8 + Math.max(26, MODES.trek.pace * 7));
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
// Room.advance 每次最多处理 50 秒，慢速行者可能需要跨过多个窗口。
for (let i = 0; i < Math.ceil(story.walkSec); i++) r.advance(1);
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
night.simSec = night.front.dayLen * 14 / 24;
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

// Exercise the shared live simulation through the same actions as the client.
function act(room, p, action, args = {}, requestId = p.maxRequest + 1) {
  return room.action(p, { action, requestId, runId: p.runId, ...args }, room.wallNow());
}
function standBy(p, h) {
  Object.assign(p, { x: h.x, y: h.y, z: h.z });
}
{
  const packets = [];
  const room = new Room(
    'trek',
    (id, m) => {
      if (m.t === 'hiker') packets.push([id, m]);
    },
    0,
    263,
  );
  const guest = depart(room, 1),
    other = depart(room, 2);
  const du = room.hikers[0];
  assert.ok(distance(du, guest) > 1.5);
  assert.ok(act(room, guest, 'help', { kind: 'needFood' }).ok);
  room.advance(0.5);
  assert.equal(du.action, 'offer');
  assert.deepEqual(packets.find(([id]) => id === 1)[1], packets.find(([id]) => id === 2)[1]);
  assert.ok(!('memory' in packets[0][1]) && !('food' in packets[0][1]));
  const args = { hikerId: du.id, since: du.since };
  assert.equal(act(room, guest, 'acceptFood', args).ok, false);
  standBy(guest, du);
  standBy(other, du);
  assert.equal(act(room, guest, 'acceptFood', { ...args, since: du.since - 1 }).ok, false);
  assert.equal(act(room, other, 'acceptFood', args).ok, false);
  const before = guest.derived.food,
    stock = du.food,
    request = guest.maxRequest + 1;
  assert.ok(act(room, guest, 'acceptFood', args, request).ok);
  assert.ok(act(room, guest, 'acceptFood', args, request).ok);
  assert.equal(act(room, guest, 'acceptFood', args).ok, false);
  assert.equal(guest.derived.food, before + 1);
  assert.equal(du.food, stock - 1);
  console.log('PASS shared offers, distance, recipient, retry and private memories');
}
{
  const room = new Room('trek', null, 0, 263, { offline: true });
  const p = depart(room, 1);
  room.advance(45);
  const event = room.legacy.story;
  standBy(p, event);
  room.advance(0.25);
  const h = room.hikers.find((h) => h.storyId === event.id);
  standBy(p, h);
  assert.ok(act(room, p, 'legacyInteract', { storyId: event.id }).ok);
  assert.equal(h.action, 'eat');
  Object.assign(p, view(8));
  room.advance(32);
  const save = parseSave(JSON.stringify(wrapSave(room.exportSave(p))));
  const restored = Room.restore(save, null, 60000, { offline: true });
  const same = restored.room.hikers.find((n) => n.id === h.id);
  assert.deepEqual(restored.room.hikers, room.hikers);
  assert.ok(same.s > event.s && same.fatigue > 25);
  standBy(restored.player, same);
  assert.ok(act(restored.room, restored.player, 'help', { kind: 'wait' }).ok);
  assert.match(same.speech.text, /饼干/);
  assert.equal(same.memory[0].visits, 2);
  room.advance(1);
  const old = room.exportSave(p);
  delete old.room.hikers;
  assert.ok(Room.restore(old, null, 90000, { offline: true }).room.hikers.length);
  console.log('PASS offline reunion after a donation, memory and old-save fallback');
}
{
  const room = new Room('trek', null, 0, 263);
  const p = depart(room, 1);
  const [du, lead, tail, photographer] = room.hikers;
  const walkAt = (h, s) =>
    Object.assign(h, view(s), { action: 'walk', speed: 1, nextChoice: 0, nextPause: s + 50 });
  walkAt(lead, 600);
  walkAt(tail, 586);
  walkAt(photographer, byId.plane.s - 2);
  walkAt(du, byId.camp2900.s + 15);
  du.lastCamp = 'camp2900';
  room.weatherAt = () => ({
    phase: 'storm',
    intensity: 1,
    wind: { gust: 19 },
    visibility: 85,
    precip: { kind: 'snow', label: '雪' },
  });
  room.advance(0.25);
  assert.equal(lead.action, 'wait');
  assert.equal(photographer.action, 'map');
  assert.equal(photographer.alternate, true);
  assert.equal(du.returnTo, byId.camp2900.s);
  walkAt(lead, 600);
  walkAt(tail, 599);
  tail.food = 0;
  tail.hunger = 80;
  const stock = lead.food;
  room.advance(0.25);
  assert.equal(lead.food, stock - 1);
  assert.equal(tail.action, 'eat');
  room.advance(19);
  assert.ok(['pitch', 'sleep'].includes(du.action));
  assert.equal(photographer.action, 'shelter');
  room.advance(21);
  assert.equal(photographer.branch, 'wind');
  assert.ok(distance(p, photographer) > AI_RANGE);
  console.log('PASS distant party waiting, sharing, storm retreat and branch choice');
}
{
  const room = new Room('trek', null, 0, 263);
  const first = depart(room, 1),
    second = depart(room, 2);
  const alone = room.hikers[4];
  Object.assign(alone, { action: 'walk', food: 0, hunger: 89, nextChoice: 10 });
  standBy(first, alone);
  standBy(second, alone);
  room.advance(0.25);
  assert.equal(alone.action, 'hungry');
  const args = { hikerId: alone.id, since: alone.since };
  const stock = first.derived.food;
  assert.equal(act(room, first, 'shareFood', { ...args, since: alone.since - 1 }).ok, false);
  const request = first.maxRequest + 1;
  assert.ok(act(room, first, 'shareFood', args, request).ok);
  assert.ok(act(room, first, 'shareFood', args, request).ok);
  assert.equal(act(room, second, 'shareFood', args).ok, false);
  assert.equal(first.derived.food, stock - 1);
  assert.equal(first.stats.npc, 1);
  assert.equal(second.stats.npc, 0);
  assert.equal(alone.action, 'eat');
  room.advance(3);
  assert.ok(alone.hunger < 1 && alone.food === 0);
  Object.assign(alone, view(ROUTE_LENGTH), { action: 'home', finished: room.simSec });
  room.advance(25);
  standBy(first, alone);
  room.advance(0.25);
  assert.match(alone.speech.text, /等到你/);
  console.log('PASS hungry solo hiker, concurrent helpers, single ration and reunion at the station');
}
{
  for (const options of [{}, { offline: true }, { bots: false }]) {
    const room = new Room('roam', null, 0, 263, options);
    const p = depart(room, 1);
    room.hikers = [];
    room.advance(0.25);
    assert.equal(room.hikers.length, 0);
    Object.assign(p, view(3500));
    room.advance(31);
    assert.equal(room.hikers.length, options.offline || options.bots === false ? 0 : 5);
  }
  console.log('PASS new departures only outside view in active public rooms with hikers enabled');
}
{
  const room = new Room('extreme', null, 0, 263);
  const p = depart(room, 1);
  assert.ok(act(room, p, 'help', { kind: 'needFood' }).ok);
  assert.equal(room.hikers[0].offer, undefined);
  room.advance(4);
  assert.ok(act(room, p, 'askTrail').ok);
  assert.match(room.hikers[0].speech.text, /前面/);
  console.log('PASS extreme mode keeps directions and excludes free food');
}
