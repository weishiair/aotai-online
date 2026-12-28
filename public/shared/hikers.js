// 房间时钟驱动，主路里程 s 和支路实际距离分开。只发送 hikerView，不广播私人记忆。
import {
  branches,
  branchPaceFactor,
  branchDistanceAt,
  routePointByDist,
  ROUTE_LENGTH,
  WAYPOINTS,
  byId,
  ALT_SCALE,
} from './mountain.js';
import { heightAt, lakeShoreDistance } from './height.js';
import { camps, distance } from './progress.js';
import { hash, WATER_SOURCES, waterIsDry, withinReach } from './sites.js';
import { AI_RANGE, concealed, walkingPoint } from './encounters.js';
import { MODES } from './catalog.js';

const profiles = [
  // 姓名、外套、负重、步速、谨慎、健谈
  ['老杜', '#367db1', 'heavy', 0.81, 0.86, 0.82],
  ['老马', '#b5573d', 'balanced', 1.02, 0.74, 0.92],
  ['小周', '#59a492', 'heavy', 0.83, 0.67, 0.46],
  ['小林', '#e2b341', 'balanced', 0.93, 0.57, 0.63],
  ['阿岚', '#796794', 'light', 1.08, 0.48, 0.27],
  ['阿哲', '#dc9233', 'light', 1.13, 0.37, 0.77],
  ['南星', '#4b9380', 'balanced', 0.92, 0.62, 0.72],
  ['小齐', '#b45771', 'light', 0.98, 0.53, 0.58],
];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const angle = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const bearing = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
const round = (x) => Math.round(x * 1000) / 1000;
const aheadCamp = (s) => camps.find((c) => c.s > s + 1) || byId.exit;
const along = (h, s) => routePointByDist(s, branches.find((b) => b.id === h.branch)?.line);
const trailYaw = (h) => bearing(along(h, h.s - 0.65), along(h, h.s + 0.65));
const moving = (h) => h.action === 'walk' || h.action === 'approach';
const people = (room) =>
  [...room.players.values()].filter((p) => p.connected && !p.outcome && p.stage === 'active' && !p.tentId);

function makeHiker(seed, id, index, s, start) {
  const [name, color, loadout, pace, caution, social] = profiles[index];
  const random = hash(seed, id);
  const pos = routePointByDist(s);
  const h = {
    ...pos,
    id,
    name,
    color,
    loadout,
    pace,
    caution,
    social,
    index,
    random,
    y: heightAt(pos.x, pos.z),
    speed: 0,
    side: 0,
    slope: 0,
    branch: null,
    action: 'pack',
    since: start,
    until: start + 3 + (random % 9),
    nextChoice: start,
    fatigue: random % 26,
    thirst: random % 34,
    hunger: random % 27,
    water: 3,
    food: loadout === 'heavy' ? 7 : 4,
    memory: [],
    nextPause: s + 48 + (random % 94),
    nextSpeech: 0,
    nextOffer: 0,
    previous: '',
    note: '',
    lastCamp: '',
    goal: aheadCamp(s).name,
  };
  h.ry = trailYaw(h);
  return h;
}

export function createParty(seed, start = 0) {
  const offset = hash(seed, 'pair') % 240;
  const at = [
    10.35 + (hash(seed, 'du') % 4) * 0.15,
    470 + offset,
    465 + offset,
    2140 + (hash(seed, 'lin') % 380),
    4660 + (hash(seed, 'lan') % 570),
  ];
  const group = at.map((s, i) => makeHiker(seed, 'bot-' + i, i, s, start));
  const veteran = group[0];
  veteran.side = 0.24;
  veteran.until = start + 13 + (veteran.random % 6);
  Object.assign(veteran, foothold(veteran, veteran.side));
  group[1].partner = group[2].id;
  group[2].partner = group[1].id;
  group[2].food = 1;
  group[2].hunger = 53;
  group[3].action = 'look';
  group[4].action = 'map';
  return group;
}

function begin(h, action, now, duration = 0) {
  h.action = action;
  h.since = now;
  h.until = now + duration;
  if (!moving(h)) h.speed = 0;
}
function speak(h, now, text, wave = false) {
  h.speech = { text, at: now, wave };
  h.nextSpeech = now + 9;
}
function meet(h, p, now) {
  let entry = h.memory.find((m) => m.run === p.runId);
  if (!entry) {
    entry = { run: p.runId, visits: 0, last: now - 60, given: false, helped: false };
    if (h.memory.length >= 32) h.memory.shift();
    h.memory.push(entry);
  }
  if (now - entry.last > 22) entry.visits++;
  entry.last = now;
  return entry;
}
function clearView(a, b) {
  const y = heightAt(b.x, b.z);
  for (const t of [0.25, 0.5, 0.75]) {
    if (heightAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) > a.y + (y - a.y) * t + 0.41) return false;
  }
  return true;
}
function lookAt(h, target, now, duration) {
  h.look = bearing(h, target);
  h.lookUntil = now + duration;
}
function offer(h, p, memory, now) {
  if (
    h.finished ||
    h.food <= 1 ||
    memory.given ||
    h.nextOffer > now ||
    h.offer ||
    !['walk', 'wait', 'rest', 'pack', 'look'].includes(h.action)
  )
    return false;
  if (p.mode === 'extreme') return false;
  h.offer = { run: p.runId, player: p.id, until: now + 12 };
  h.nextOffer = now + 45;
  begin(h, 'offer', now, 12);
  lookAt(h, p, now, 12);
  speak(h, now, '我还富余一块饼干，过来拿吧。');
  return true;
}
export function offeredHiker(room, p, id, since) {
  return room.hikers.find(
    (h) =>
      h.id === id &&
      h.action === 'offer' &&
      h.since === since &&
      h.offer?.run === p.runId &&
      h.offer.player === p.id &&
      h.offer.until > room.simSec &&
      h.food > 1 &&
      withinReach(p, h),
  );
}
export function takeOffer(h, p, now) {
  h.food--;
  h.offer = null;
  meet(h, p, now).given = true;
  begin(h, 'gift', now, 2);
  speak(h, now, '拿好，路上慢点。');
}
function report(h, now) {
  if (h.sighting && now - h.sighting.at < 110) return h.sighting.where + '见过' + h.sighting.name + '。';
  if (h.note) return h.note;
  return '我去' + h.goal + '，前面还没走。';
}
export function hailHiker(room, p, kind) {
  const now = room.simSec;
  const weather = room.weatherAt(p);
  const range = clamp(9 - (weather.wind?.gust || 0) * 0.28, 3, 9);
  const h = room.hikers
    .filter((h) => !['sleep', 'pitch'].includes(h.action) && distance(h, p) < range && clearView(h, p))
    .sort((a, b) => distance(a, p) - distance(b, p))[0];
  if (!h || p.tentId) return '附近没有听见你问路的行者';
  if (h.replyAfter > now) return h.name + '还在说话，稍等一下';
  const memory = meet(h, p, now);
  h.replyAfter = now + 3;
  lookAt(h, p, now, 3);
  if (kind === 'needFood' && offer(h, p, memory, now)) return;
  let text;
  if (['ask', 'approach', 'hungry'].includes(h.action)) text = '我也断粮了，还有吃的吗？';
  else if (h.finished) text = memory.helped ? '你也到了！还记得那块饼干，多谢啦。' : '到啦，进去报个平安吧！';
  else if (kind === 'route') {
    text = report(h, now);
    if (h.action === 'walk') begin(h, 'wait', now, 4);
  } else if (kind === 'danger') {
    text = '谢谢提醒，我再看看轨迹。';
    if (h.action === 'walk') begin(h, 'map', now, 4);
  } else if (kind === 'needFood') text = '手上也不宽裕，抱歉啊。';
  else if (kind === 'follow') text = '我还得去' + h.goal + '，你先走吧。';
  else if (h.fatigue > 74) text = '我得缓口气……';
  else if (memory.helped) text = '又见面啦，多谢那块饼干！';
  else if (memory.visits > 1) text = '又碰上了，走得挺快啊！';
  else text = h.partner ? '我在等队友，你先过。' : '哎，听到了！我叫' + h.name + '。';
  if (h.action === 'walk' && kind === 'wait') begin(h, 'wait', now, 3.5);
  speak(h, now + 0.35, text, h.fatigue < 70 && h.social > 0.4);
}
function notice(h, p, now) {
  const d = distance(h, p);
  if (d > Math.min(6, h.visibility / ALT_SCALE) || !clearView(h, p)) return;
  const memory = meet(h, p, now);
  if (h.finished) {
    if (d < 4 && memory.visits > 1 && !memory.welcomed && h.nextSpeech <= now) {
      memory.welcomed = true;
      lookAt(h, p, now, 3);
      speak(h, now, memory.helped ? '总算等到你了！多谢路上那块饼干。' : '又见面啦！快去报个平安吧。', true);
    }
    return;
  }
  if (h.action === 'hungry') {
    lookAt(h, p, now, 1.5);
    return;
  }
  if (h.action === 'ask') {
    lookAt(h, p, now, 1.5);
    if (h.nextSpeech <= now && !memory.asked) {
      h.spottedAt ??= now;
      memory.asked = true;
      speak(
        h,
        now,
        ['干粮吃完了，能分我一点吗？', '饿得慌，还有吃的吗？', '还有饼干吗？我有点走不动了。'][h.random % 3],
      );
    }
    return;
  }
  if (h.gust > 19 && d > 2.4) return;
  if (h.action === 'pack' && h.index === 0 && !memory.greeted && !h.replyAfter && now - h.since > 1.2 && d < 3) {
    lookAt(h, p, now, 2.4);
    memory.greeted = memory.visits;
    if (now >= h.nextSpeech) speak(h, now, '早啊，我叫老杜。你也刚到？', true);
  }
  if (h.action !== 'walk') return;
  if (
    !h.food &&
    h.hunger > 70 &&
    !memory.helped &&
    !memory.asked &&
    !h.returnTo &&
    now >= h.nextSpeech &&
    !h.partner &&
    p.needs.satiety >= 16 &&
    d < 4
  ) {
    memory.asked = true;
    begin(h, 'hungry', now, 16);
    lookAt(h, p, now, 3);
    speak(h, now, memory.visits > 1 ? '又碰上啦，有多的干粮吗？' : '我的干粮吃完了，能匀点吗？');
    return;
  }
  if (p.needs.satiety < 16 && h.social > 0.55 && offer(h, p, memory, now)) return;
  if (memory.greeted === memory.visits || Math.abs(angle(bearing(h, p) - h.ry)) > 1.75) return;
  memory.greeted = memory.visits;
  lookAt(h, p, now, 1.4);
  if (now < h.nextSpeech || h.fatigue > 78) return;
  if (memory.helped) speak(h, now, '嘿！上次的干粮，多谢啦。', true);
  else if (memory.visits > 1) speak(h, now, '又见面啦！', true);
  else if (h.social > 0.65 && !h.partner)
    speak(h, now, h.gust > 12 ? '风大，慢着点！' : '加油啊，我叫' + h.name + '。', true);
  else if (h.social > 0.4) h.nodAt = now;
}
function observeWeather(room, h, now) {
  const w = room.weatherAt(h);
  h.gust = w.wind?.gust || 0;
  h.visibility = w.visibility ?? 23000;
  h.cold = clamp((3 - (w.temperature ?? 10)) / 22, 0, 1);
  h.storm = w.phase === 'storm';
  h.wet = h.storm && ['rain', 'sleet', 'hail'].includes(w.precip?.kind);
  h.risk = Math.max(w.intensity || 0, h.gust / 24, 1 - h.visibility / 200, w.thunder || 0);
  h.sky =
    h.visibility < 200
      ? '雾很浓'
      : h.storm
        ? '有' + (w.precip?.label || '降水')
        : h.gust > 12
          ? '风挺大'
          : '视野挺好';
}
function choose(h, mate, room, now) {
  const day = room.lastDay;
  const camp = camps.find((c) => Math.abs(h.s - c.s) < 3 && c.id !== h.lastCamp);
  const source = WATER_SOURCES.find(
    (w) => !w.snow && Math.abs(w.s - h.s) < 2 && distance(h, w) < 3 && !waterIsDry(w, room.seed),
  );
  const fork = branches.find((b) => b.start >= h.s && b.start - h.s < 5 && h.chose !== b.id);
  const options = [{ score: 1, action: 'walk' }];
  function option(score, action, seconds) {
    if (score > 1) options.push({ score, action, seconds });
  }
  const settle =
    day.isNight ||
    day.timeOfDay > 0.74 ||
    h.risk > 0.92 ||
    (mate?.lastCamp === camp?.id && ['pitch', 'sleep'].includes(mate?.action));
  if (camp) option(settle ? 9 : 2, 'camp', 8);
  const previousCamp = byId[h.lastCamp];
  // 回撤只沿刚走过的主路，支路途中继续走到汇合口。
  if (
    previousCamp &&
    h.caution > 0.78 &&
    h.risk > 0.95 &&
    !h.branch &&
    !mate &&
    h.s - previousCamp.s > 6 &&
    h.s - previousCamp.s < 90 &&
    now >= (h.nextShelter || 0)
  )
    option(7, 'retreat', 0);
  if (h.wet && !h.cover) option(4, 'cover', 3.6);
  if (fork) option(8, 'fork', 3.5);
  if (mate && h.s - mate.s > (h.visibility < 200 ? 4 : 8) && !mate.finished) option(7, 'wait', 2.5);
  if (
    mate &&
    distance(h, mate) < 2.8 &&
    h.food > 1 &&
    mate.food === 0 &&
    mate.hunger > 45 &&
    mate.action === 'walk'
  )
    option(8, 'share', 2);
  if (source && h.water < 2) option(6, 'fillWater', 2.5);
  if (h.water) option(h.thirst / 57, 'drink', 2.5);
  if (h.food) option(h.hunger / 58, 'eat', 2.5);
  if (now >= (h.nextShelter || 0)) option(h.risk * (0.83 + h.caution * 0.54), 'shelter', 8 + h.caution * 16);
  option(h.fatigue / 69, 'rest', 9 + h.caution * 8);
  if (h.nextPause <= h.s)
    option(1.01, h.visibility < 220 ? 'map' : h.index === 3 ? 'look' : 'pack', 3 + (h.random % 4));
  const best = options.reduce((a, b) => (b.score > a.score ? b : a));
  if (best.action === 'walk') return;
  let { action, seconds } = best;
  if (action === 'camp') {
    h.lastCamp = camp.id;
    h.goal = aheadCamp(camp.s).name;
    action = settle ? 'pitch' : 'rest';
    if (mate && h.nextSpeech <= now) speak(h, now, action === 'pitch' ? '就在这儿扎吧。' : '到了，坐会儿。');
  } else if (action === 'retreat') {
    h.returnTo = previousCamp.s;
    h.goal = previousCamp.name;
    h.note = '前面' + h.sky + '，我回' + h.goal + '了。';
    h.nextShelter = now + 180;
    action = 'map';
    seconds = 3;
  } else if (action === 'fork') {
    h.chose = fork.id;
    h.alternate = mate?.chose === fork.id ? mate.alternate : h.risk + h.caution > 1.04 || h.fatigue > 60;
    action = 'map';
    if (mate && h.nextSpeech <= now) speak(h, now, h.alternate ? '咱们走蓝旗那边。' : '咱们走红旗这边。');
  } else if (action === 'share') {
    h.food--;
    mate.food++;
    speak(h, now, mate.name + '，接着，我这儿还有。');
    speak(mate, now + 1.8, '好嘞，歇会儿再走。');
    lookAt(h, mate, now, seconds);
    lookAt(mate, h, now, seconds);
    begin(mate, 'eat', now, 3);
    action = 'gift';
  } else if (action === 'wait') {
    lookAt(h, mate, now, seconds);
    if (h.nextSpeech <= now && !h.waited) speak(h, now, '我在这儿等你。');
    h.waited = true;
  } else if (action === 'shelter') h.nextShelter = now + seconds + 38;
  h.nextPause = Math.max(h.nextPause, h.s + 65 + (hash(h.random, String(Math.floor(h.s))) % 170));
  begin(h, action, now, seconds);
}
function resume(h, room, now) {
  if (h.action === 'pitch') {
    const day = room.lastDay;
    const duration = day.timeOfDay > 0.74 || day.isNight ? ((1.245 - day.timeOfDay) % 1) * day.dayLenSec : 25;
    begin(h, 'sleep', now, Math.max(10, duration));
    return;
  }
  if (h.action === 'sleep') {
    begin(h, 'pack', now, 4);
    return;
  }
  if (h.action === 'drink' && h.water) {
    h.water--;
    h.thirst = 0;
  }
  if (h.action === 'eat' && h.food) {
    h.food--;
    h.hunger = 0;
  }
  if (h.action === 'fillWater') h.water = 4;
  if (h.action === 'cover') h.cover = true;
  if (h.action === 'pack' && !h.wet) h.cover = false;
  if (h.action === 'offer') h.offer = null;
  if (h.action === 'hungry') h.nextSpeech = now + 60;
  begin(h, 'walk', now);
  h.nextChoice = Math.max(h.nextChoice, now);
}
function advanceAlong(h, step) {
  const fork = branches.find((b) => b.id === h.chose);
  if (fork && h.alternate && h.s < fork.end && h.s + step >= fork.start) {
    h.branch = fork.id;
    const target = branchDistanceAt(fork, h.s) + step - Math.max(0, fork.start - h.s);
    if (target >= fork.length) {
      h.branch = null;
      return fork.end + target - fork.length;
    }
    let low = h.s,
      high = fork.end;
    for (let i = 0; i < 17; i++) {
      const mid = (low + high) / 2;
      if (branchDistanceAt(fork, mid) < target) low = mid;
      else high = mid;
    }
    return high;
  }
  return Math.min(ROUTE_LENGTH, h.s + step);
}
function foothold(h, offset) {
  const center = along(h, h.s);
  const y = heightAt(center.x, center.z);
  const yaw = trailYaw(h);
  for (const scale of [1, 0.5]) {
    const x = center.x + Math.cos(yaw) * offset * scale;
    const z = center.z - Math.sin(yaw) * offset * scale;
    const ground = heightAt(x, z);
    if (Math.abs(ground - y) < 0.29 && lakeShoreDistance(x, z) >= 0) return { x, y: ground, z };
  }
  return { ...center, y };
}
function walk(h, near, mate, room, dt) {
  const before = along(h, h.s),
    after = along(h, h.s + (h.returnTo ? -1 : 1));
  h.slope = clamp(
    (heightAt(after.x, after.z) - heightAt(before.x, before.z)) / Math.max(0.2, distance(before, after)),
    -1,
    1,
  );
  const rough = h.s > byId.west.s && h.s < byId.east.s;
  h.steady = rough || Math.abs(h.slope) > 0.32 || h.risk > 0.65;
  let pace = Math.min(5.1, MODES[room.mode].pace * 0.91) * h.pace;
  if (h.hunger > 75) pace *= 0.85;
  pace *=
    branchPaceFactor(h.branch, room.mode) * (1 - 0.37 * Math.abs(h.slope)) * (1 - 0.27 * Math.min(1, h.risk));
  pace *= (1 - 0.003 * h.fatigue) * (rough ? 0.68 : 1) * (h.water === 0 && h.thirst > 75 ? 0.75 : 1);
  if (mate && mate.s > h.s + 3) pace *= 1.12;
  if (mate && h.s > mate.s + 4) pace *= 0.78;
  let side = 0.13 * Math.sin(h.s * 0.23 + (h.random % 17)) + (h.random % 2 ? 0.105 : -0.105);
  if (near && distance(h, near) < 7) {
    const yaw = trailYaw(h);
    const cross = (near.x - before.x) * Math.cos(yaw) - (near.z - before.z) * Math.sin(yaw);
    if (Math.abs(cross) < 0.76) {
      if (!h.passing) h.passing = cross > 0 ? -1 : 1;
      side = h.passing * 0.53;
      pace *= 0.65;
    }
  } else h.passing = 0;
  if (mate && Math.abs(h.s - mate.s) < 1) side = h.index === 1 ? -0.32 : 0.32;
  if (h.returnTo) pace = Math.min(pace, Math.max(0.45, h.s - h.returnTo));
  else {
    const stop = camps.find((c) => c.s > h.s && c.s - h.s < 7 && c.id !== h.lastCamp);
    if (stop) pace = Math.min(pace, 0.5 + (stop.s - h.s) * 0.39);
  }
  const speed = pace * (1 + 0.045 * Math.sin(h.s * 0.29 + h.index));
  h.speed += clamp(speed - h.speed, -dt * 3, dt * 1.9);
  h.side += clamp(side - h.side, -dt * 0.65, dt * 0.65);
  if (h.returnTo) {
    h.s = Math.max(h.returnTo, h.s - h.speed * dt);
    if (h.s === h.returnTo) {
      h.returnTo = null;
      h.goal = aheadCamp(h.s).name;
      begin(h, 'pitch', room.simSec, 6);
    }
  } else h.s = advanceAlong(h, h.speed * dt);
  Object.assign(h, foothold(h, h.side));
  if (h.s >= ROUTE_LENGTH - 0.8 * h.index) {
    h.finished = room.simSec;
    begin(h, 'home', room.simSec);
  }
}
function advanceHiker(room, h, players, dt) {
  const now = room.simSec;
  if (h.finished) {
    for (const p of players) notice(h, p, now);
    return;
  }
  const mate = h.partner && room.hikers.find((other) => other.id === h.partner);
  const nearest = players.reduce((a, p) => (!a || distance(h, p) < distance(h, a) ? p : a), null);
  const close = nearest && distance(nearest, h) < AI_RANGE + 15;
  if (h.sampleAt == null || now >= h.sampleAt) {
    observeWeather(room, h, now);
    h.sampleAt = now + (close ? 1 : 5);
  }
  if (h.action === 'approach') return;
  if (h.action === 'walk') {
    h.fatigue = Math.min(100, h.fatigue + dt * (0.34 + Math.max(0, h.slope) * 0.75 + h.risk * 0.17));
    h.thirst = Math.min(100, h.thirst + dt * 0.39);
    h.hunger = Math.min(100, h.hunger + dt * 0.23);
  } else if (h.action !== 'ask') h.fatigue = Math.max(0, h.fatigue - dt * (h.action === 'rest' ? 3.4 : 0.9));
  if (!moving(h) && h.action !== 'ask' && now >= h.until) resume(h, room, now);
  if (close && h.action !== 'sleep') for (const p of players) notice(h, p, now);
  if (h.action === 'walk' && !h.returnTo && now >= h.nextChoice) {
    choose(h, mate, room, now);
    h.nextChoice = now + 0.75;
  }
  if (h.action === 'walk') {
    const obstacle = room.hikers.reduce((best, other) => {
      if (h === other || other === mate || distance(h, other) > 7) return best;
      return !best || distance(h, other) < distance(h, best) ? other : best;
    }, nearest);
    walk(h, obstacle, mate, room, dt);
    const mark = WAYPOINTS.find((w) => Math.abs(w.s - h.s) < 2 && w.id !== h.previous);
    if (mark) {
      h.previous = mark.id;
      h.note = mark.name + '那会儿' + h.sky + '。';
    }
  }
  if (['rest', 'pitch', 'shelter', 'map', 'pack', 'look', 'wait'].includes(h.action)) {
    const offset =
      h.index === 0 && h.s < 13 ? 0.24 : h.partner ? (h.index === 1 ? -0.64 : 0.64) : h.side < 0 ? -0.5 : 0.5;
    h.side += clamp(offset - h.side, -dt * 0.48, dt * 0.48);
    Object.assign(h, foothold(h, h.side));
  }
  const target = h.lookUntil > now && !moving(h) ? h.look : trailYaw(h) + (h.returnTo ? Math.PI : 0);
  h.ry = angle(h.ry + clamp(angle(target - h.ry), -dt * 2.4, dt * 2.4));
}
export function hikerView(h, now) {
  const speech = h.speech && now >= h.speech.at && now < h.speech.at + 4 ? h.speech : null;
  return {
    bot: true,
    id: h.id,
    name: h.name,
    loadout: h.loadout,
    color: h.color,
    x: round(h.x),
    y: round(h.y),
    z: round(h.z),
    ry: round(h.ry),
    mv: moving(h) ? 1 : 0,
    motionSpeed: round(h.speed),
    sampleMs: Math.round(now * 1000),
    slope: round(h.slope),
    fatigue: Math.round(h.fatigue),
    shiver: h.cold || 0,
    cover: !!h.cover,
    steady: !!h.steady,
    activity: h.action,
    since: h.since,
    look: h.lookUntil > now ? h.look : null,
    nodAt: h.nodAt ?? null,
    offerTo: h.offer?.player ?? null,
    speech,
    storyId: h.storyId || null,
    helped: !!h.helped,
  };
}
export function stepHikers(room, dt) {
  const players = people(room);
  // 扎营或倒地的玩家仍能看见附近的行者。
  const observers = [...room.players.values()].filter((p) => p.connected && !p.outcome && p.stage !== 'shopping');
  if (
    room.backgroundHikers &&
    !room.offline &&
    !room.hikers.some((h) => !h.storyId) &&
    room.simSec >= room.nextParty
  ) {
    const next = createParty(room.seed + Math.floor(room.simSec), room.simSec);
    if (next.every((h) => observers.every((p) => concealed(p, h, room.wallNow())))) {
      room.hikers.push(...next);
    }
    room.nextParty = room.simSec + 30;
  }
  const remaining = [];
  for (const h of room.hikers) {
    advanceHiker(room, h, players, dt);
    if (h.action === 'walk') {
      const met = room.hikers.find(
        (other) => other !== h && other.id !== h.partner && distance(other, h) < 3 && other.action !== 'sleep',
      );
      if (met && h.previous) h.sighting = { name: met.name, where: byId[h.previous].name, at: room.simSec };
    }
    if (h.finished && room.simSec - h.finished > 45 && !observers.some((p) => distance(p, h) < AI_RANGE)) {
      room.broadcast({ t: 'hikerLeft', id: h.id });
      continue;
    }
    remaining.push(h);
    const view = hikerView(h, room.simSec);
    view.lampOn = room.lastDay.isNight && h.action !== 'sleep';
    for (const p of room.players.values()) {
      if (!p.connected || p.stage === 'expired') continue;
      if (distance(p, h) < AI_RANGE + 24 || p.outcome || room.simSec % 3 === 0 || h.since === room.simSec)
        room._emit(p.id, { t: 'hiker', ...view });
    }
  }
  room.hikers = remaining;
}
function nextGuestProfile(room, e) {
  const start = hash(room.seed, e.id) % 3;
  for (let i = 0; i < 3; i++) {
    const index = 5 + ((start + i) % 3);
    if (!room.hikers.some((h) => h.index === index)) return index;
  }
  return 5 + start;
}
export function encounterHiker(room, e) {
  let h = room.hikers.find((person) => person.storyId === e.id);
  if (!h) {
    h = makeHiker(room.seed, 'bot-' + e.id, nextGuestProfile(room, e), e.s, room.simSec);
    h.storyId = e.id;
    h.food = 0;
    h.fatigue = 74;
    h.hunger = 97;
    h.ry = angle(trailYaw(h) + Math.PI);
    if (e.aside) Object.assign(h, { x: e.x, y: e.y, z: e.z });
    begin(h, e.walking ? 'approach' : 'ask', room.simSec);
    room.hikers.push(h);
  }
  if (h.spottedAt && room.simSec - h.spottedAt >= 18 && !e.extended)
    e.untilSim = Math.min(e.untilSim, room.simSec);
  if (e.walking) {
    const pos = walkingPoint({ ...e, start: e.startSim * 1000 }, room.simSec * 1000);
    Object.assign(h, pos);
    h.speed = Math.abs(e.velocity);
    h.ry = angle(trailYaw(h) + Math.PI);
    const close = people(room).find((p) => distance(p, h) < 5.25 && clearView(h, p));
    if (!close && room.simSec < e.startSim + (e.walkSec ?? 12)) return false;
    Object.assign(e, pos);
    e.walking = false;
    begin(h, 'ask', room.simSec);
    return true;
  }
  if (h.action === 'ask' && h.spottedAt && room.simSec - h.spottedAt > 0.25 && !e.aside) {
    const side = h.random % 2 ? 0.36 : -0.36;
    const step = foothold(h, side);
    if (people(room).some((p) => withinReach(p, h) && !withinReach(p, step))) return false;
    h.side = side;
    Object.assign(h, step);
    Object.assign(e, step, { aside: true });
    return true;
  }
  return false;
}
export function departEncounter(room, h, p) {
  h.helped = !!p;
  if (p) {
    const memory = meet(h, p, room.simSec);
    memory.helped = true;
    h.food++;
    h.nextChoice = room.simSec + 10;
    speak(h, room.simSec, '谢谢！我叫' + h.name + '，回头见。');
    lookAt(h, p, room.simSec, 2.3);
  }
  begin(h, p ? 'eat' : 'pack', room.simSec, p ? 3 : 2.5);
  room.broadcast({ t: 'hiker', ...hikerView(h, room.simSec), lampOn: room.lastDay.isNight });
}
