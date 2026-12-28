import { routePointByDist, ROUTE_LENGTH } from './mountain.js';
import { heightAt } from './height.js';
import { distance } from './progress.js';

// Use the same horizontal distance for placement and the renderer. Leave room
// for movement between the last position report and delivery of the event.
export const AI_RANGE = 155;
const margin = 10;
export function readView(p, view) {
  if (!Array.isArray(view) || view.length !== 7 || !view.every(Number.isFinite)) return null;
  const [x, y, z, dx, dy, dz, half] = view;
  const length = Math.hypot(dx, dy, dz);
  if (
    Math.hypot(x - p.x, z - p.z) > 49 ||
    Math.abs(y - p.y) > 90 ||
    length < 0.98 ||
    length > 1.02 ||
    half < 0.35 ||
    half > 1.56
  )
    return null;
  return { x, y, z, dx: dx / length, dy: dy / length, dz: dz / length, half };
}

export function concealed(p, at, now) {
  const range = distance(p, at);
  if (range < 24) return false;
  if (range >= AI_RANGE + margin) return true;
  // A missing or stale report is never permission to spawn close by.
  const v = p.view;
  if (!v || !Number.isFinite(p.lastPos) || now < p.lastPos || now - p.lastPos > 650) return false;
  const dx = at.x - v.x,
    dz = at.z - v.z,
    horizontal = Math.hypot(dx, dz);
  if (horizontal < 12) return false;
  const dy = heightAt(at.x, at.z) + 2 - v.y;
  const d = Math.hypot(dx, dy, dz);
  // Include head, equipment and projected label plus a camera rotation margin.
  if ((dx * v.dx + dy * v.dy + dz * v.dz) / d < Math.cos(v.half + 0.18 + Math.asin(5 / d))) return true;
  // Require the crest to cover even the top of the marker, across the trail.
  for (let i = 4; i < horizontal - 3; i += 2) {
    const t = i / horizontal,
      x = v.x + dx * t,
      z = v.z + dz * t;
    const y = v.y + (dy + 4.5) * t + 0.8;
    if (heightAt(x, z) <= y) continue;
    const u = (dz * 3.5 * t) / horizontal,
      w = (dx * 3.5 * t) / horizontal;
    if (heightAt(x - u, z + w) > y && heightAt(x + u, z - w) > y) return true;
  }
  return false;
}

export function encounterSite(players, s, pace, now, clear) {
  // Prefer the next blind bend. On an exposed stretch start past the
  // rendering limit, or use the trail behind near the lake.
  const start = Math.max(26, pace * 7);
  const end = Math.max(220, pace * 23);
  for (const sign of [1, -1]) {
    for (let offset = start; offset <= end; offset += 5) {
      const origin = s + sign * offset;
      if (origin < 0 || origin > ROUTE_LENGTH - 14) break;
      const at = routePointByDist(origin);
      if (clear(at) && players.every((p) => concealed(p, at, now))) return { ...at, y: heightAt(at.x, at.z) };
    }
  }
  return null;
}

export function walkingPoint(e, now) {
  const elapsed = Math.max(0, Math.min(e.walkSec ?? 12, (now - e.start) / 1000));
  const at = routePointByDist(e.origin + elapsed * e.velocity);
  return { ...at, y: heightAt(at.x, at.z) };
}

export function encounterYaw(pos, velocity) {
  const next = routePointByDist(pos.s + (Math.sign(velocity) || -1));
  return Math.atan2(next.x - pos.x, next.z - pos.z);
}
