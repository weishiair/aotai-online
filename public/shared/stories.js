import { project, distance, marks } from './progress.js';
import { routePointByDist, ROUTE_LENGTH, WAYPOINTS } from './mountain.js';
import { sample } from './weather.js';
import { encounterSite, walkingPoint } from './encounters.js';
import { heightAt } from './height.js';
import { withinReach } from './sites.js';
import { modes } from './supplies.js';

export const titles = { tent: '风雪后的空帐篷', light: '分给夜行的徒步者 1 份压缩食品', sun: '云开日照', npc: '分给徒步者 1 份压缩食品' };
// One deterministic itinerary for both rescued travellers. They step off
// the centre of the path just before the next camp (or the final shore).
export function recoveryPlan(e, mode, start) {
  const s = e.s;
  const camp = marks.find((mark, i) => WAYPOINTS[i].kind === 'camp' && mark > s + 8);
  const end = Math.max(s, (camp ?? ROUTE_LENGTH) - 5);
  const speed = Math.min(3.4, modes[mode].pace * 0.62);
  const arrives = start + 4600 + (1000 * (end - s)) / speed;
  return { id: e.id, kind: e.kind, start, s, end, speed, expires: arrives + 90000 };
}
export function travellerPosition(plan, now) {
  const t = Math.max(0, (now - plan.start) / 1000 - 4);
  const progress = t < 1.2 ? (t * t) / 2.4 : t - 0.6;
  const s = Math.min(plan.end, plan.s + progress * plan.speed);
  const p = routePointByDist(s);
  const beside = Math.min(1, (s - plan.s) / 4, Math.max(0, 1 - (plan.end - s) / 6));
  if (beside > 0) {
    const q = routePointByDist(s + 1);
    const dx = q.x - p.x;
    p.x += (q.z - p.z) * beside * 1.45;
    p.z -= dx * beside * 1.45;
  }
  p.y = heightAt(p.x, p.z);
  p.speed = s === plan.end ? 0 : plan.speed * Math.min(1, t / 1.2);
  return p;
}
export function stories(r, now) {
  if (r.travellers.length) r.travellers = r.travellers.filter((p) => p.expires > now);
  const active = [...r.players.values()].filter((p) => !p.outcome);
  const busy = active.some((p) => p.down || now - p.lastHelp < 12000);
  const clear = (p) => sample(r.front, now, p).phase === 'sunny';
  const e = r.story;
  if (e) {
    if (now >= e.until || !active.length || !clear(e) || !active.every(clear) || (busy && !e.done)) {
      r.story = null;
      r.nextStory = now + 24000 + ((r.seed * r.storyIndex) % 15) * 1000;
      r.broadcast({ t: 'story', story: null });
      return;
    }
    if (e.kind === 'npc' && !e.done && e.walking) {
      const time = (now - e.start) / 1000;
      Object.assign(e, walkingPoint(e, now));
      e.walking = time < 12;
      if (!e.walking || now - e.sent >= 600) {
        e.sent = now;
        r.broadcast({ t: 'story', story: e });
      }
    }
    return;
  }
  if (!active.length || busy || now < r.nextStory || !active.every(clear)) return;
  // A hiker drops behind once per departure. Rotate the remaining encounters among the group.
  const first = active.find((p) => p.npcRun !== p.runId);
  const lead = first || active[r.storyIndex % active.length];
  const s = project(lead, lead.progress.stage).s;
  const kind = first ? 'npc' : ['light', 'tent', 'sun'][(r.storyIndex + 2) % 3];
  const after = sample(r.front, now, lead).cycle > 0 || r.cleared;
  if ((kind === 'tent' || kind === 'sun') && !after) return;
  const pace = modes[r.mode].pace;
  const at = kind === 'sun' ? routePointByDist(s) : encounterSite(active, s, pace, now, clear);
  if (!at) {
    r.nextStory = now + 1000;
    return;
  }
  const origin = at.s;
  // A walker on a long exposed stretch approaches the party. Keep the
  // rescue window reachable at a walking pace even on the hardest route.
  const velocity = pace * .32 * (origin - s > pace * 14 ? -1 : 1);
  const lifetime = Math.max(54, Math.abs(origin - s) / pace * 1.35 + 18);
  if (first) for (const p of active) p.npcRun = p.runId;
  r.storyIndex++;
  r.story = {
    id: r.seed + ':' + r.storyIndex,
    kind,
    ...at,
    origin,
    walking: kind === 'npc',
    velocity: kind === 'npc' ? velocity : 0,
    start: now,
    sent: now,
    until: now + (kind === 'sun' ? 22000 : Math.ceil(lifetime * 1000)),
    done: false,
  };
  r.broadcast({ t: 'story', story: r.story });
}
export function interact(r, p, m, now) {
  const e = r.story;
  if (!e || m.storyId !== e.id || e.done || e.until <= now || e.walking || e.kind === 'sun')
    return '事件已结束或尚未求助';
  if (!withinReach(p, e)) return '请走近事件地点';
  if (e.kind === 'tent') {
    if (p.bag.food >= p.bag.cap) return '背包已满，留给后来的人吧';
    p.bag.food++;
  } else {
    if (!p.bag.food) return '需要一份热食';
    p.bag.food--;
    p.stats.npc++;
    e.recovery = recoveryPlan(e, r.mode, now);
    e.recovery.face = Math.atan2(p.x - e.x, p.z - e.z);
    r.travellers.push(e.recovery);
  }
  e.done = true;
  e.by = p.name;
  e.until = now + 8000;
  r.broadcast({ t: 'story', story: e });
}
