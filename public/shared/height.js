import {
  GRID_COLS as C,
  GRID_ROWS as R,
  WORLD_W,
  WORLD_D,
  byId, headingAt, WAYPOINTS, SCENIC_LANDMARKS, routePointByDist,
  trails,
  worldYToAlt,
  ALT_BASE,
  ALT_SCALE,
} from './mountain.js';
// This cirque sits beside the trail. The game ends in the valley.
export const LAKE_WATER_Y = (3590 - ALT_BASE) / ALT_SCALE;
export const LAKE_CENTER = { x: 1847, z: 559 };
// Match the published ~6,818 m² at the hiker scale (2 visual metres/unit).
// The route's separate 8 m/unit mileage and its dry checkpoint stay fixed.
export function shoreRadius(angle) {
  return 23.2 + 3.1 * Math.cos(2 * angle - .32)
    + .64 * Math.sin(3 * angle + .8) + .31 * Math.cos(5 * angle - .6)
    + .16 * Math.sin(9 * angle);
}
// Signed radial offset. Skip trig far away in placement and survival loops.
export function lakeShoreDistance(x, z) {
  const dx = x - LAKE_CENTER.x, dz = z - LAKE_CENTER.z;
  if (Math.abs(dx) > 60 || Math.abs(dz) > 60) return Infinity;
  return Math.hypot(dx, dz) - shoreRadius(Math.atan2(dz, dx));
}
export function lakePoint(angle, offset) {
  const radius = shoreRadius(angle) + offset;
  return { x: LAKE_CENTER.x + radius * Math.cos(angle), z: LAKE_CENTER.z + radius * Math.sin(angle) };
}
// Photo 47: long blue roof, smaller annex and a stone hut on the opposite bank.
// Each foundation and its level patch use the same footprint and orientation.
function lakeSite(angle, offset, w, d, rise) {
  const a = lakePoint(angle - .01, offset), b = lakePoint(angle + .01, offset);
  const yaw = Math.atan2(a.z - b.z, b.x - a.x);
  return { ...lakePoint(angle, offset), yaw, w, d, rise, cos: Math.cos(yaw), sin: Math.sin(yaw) };
}
export const LAKE_SITES = [
  lakeSite(.54, 4.5, 8.6, 2.8, .83),
  lakeSite(.835, 4.1, 4.6, 2.45, .83),
  lakeSite(-2.08, 3.5, 3.3, 2.15, .68),
];
export const DIV = 8,
  DX = WORLD_W / (C - 1) / DIV,
  DZ = WORLD_D / (R - 1) / DIV;
export const NX = (C - 1) * DIV,
  NZ = (R - 1) * DIV;
let grid, steepness;
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp = (n, end) => (n < 0 ? 0 : n > end ? end : n);
export async function initHeightField(data) {
  if (grid) return;
  const buf = data ?? (await (await fetch('/shared/pass-v14.bin')).arrayBuffer());
  if (buf.byteLength !== C * R * 2) throw Error('秦岭地形包长度错误，请刷新页面');
  const raw = new DataView(buf);
  grid = new Float32Array(C * R);
  for (let i = 0; i < grid.length; i++) grid[i] = raw.getInt16(i * 2, true) / (ALT_SCALE * 10);
  steepness = new Uint8Array(grid.length);
  for (let z = 1; z < R - 1; z++)
    for (let x = 1; x < C - 1; x++) {
      const k = z * C + x;
      const gx = (grid[k + 1] - grid[k - 1]) / (2 * DX * DIV),
        gz = (grid[k + C] - grid[k - C]) / (2 * DZ * DIV);
      steepness[k] = Math.round(255 * smooth((Math.sqrt(gx * gx + gz * gz) - 0.28) / 0.58));
    }
  for (const line of trails) for (const p of line) p[1] = heightAt(p[0], p[2]);
  for (const wp of WAYPOINTS) wp.alt = worldYToAlt(heightAt(wp.x, wp.z));
  for (const sc of SCENIC_LANDMARKS) sc.alt = worldYToAlt(heightAt(sc.x, sc.z));
}
function hash(x, z) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801);
  n = Math.imul(n ^ (n >>> 16), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296 - 0.5;
}
function noise(x, z) {
  const i = Math.floor(x),
    j = Math.floor(z),
    s = smooth(x - i),
    t = smooth(z - j);
  return (
    (hash(i, j) * (1 - s) + hash(i + 1, j) * s) * (1 - t) +
    (hash(i, j + 1) * (1 - s) + hash(i + 1, j + 1) * s) * t
  );
}
// Local frame shared by the stone courts, the sub-grid crest and scene tests.
// +z faces the approach. The baked DEM carries the broad cliff below it.
export const SUMMIT_FRAME = Object.freeze({x:byId.summit.x, z:byId.summit.z+10.8, yaw:-2.65});
const peakCos=Math.cos(SUMMIT_FRAME.yaw), peakSin=Math.sin(SUMMIT_FRAME.yaw);
export function summitLocal(x,z) {
  const dx=x-SUMMIT_FRAME.x,dz=z-SUMMIT_FRAME.z;
  return {u:dx*peakCos-dz*peakSin,v:dx*peakSin+dz*peakCos};
}
// Smooth the DEM between survey samples. Add narrow cuts and granite ribs on
// steep faces, decimetre rubble below. All clients sample identical vertices.
function vertex(i, j) {
  const u = i / DIV,
    v = j / DIV;
  const a = Math.min(C - 2, u | 0),
    b = Math.min(R - 2, v | 0),
    k = b * C + a;
  const tx = u - a,
    tz = v - b;
  const h0 = grid[k],
    h1 = grid[k + 1],
    h2 = grid[k + C],
    h3 = grid[k + C + 1];
  let y = (h0 + (h1 - h0) * tx) * (1 - tz) + (h2 + (h3 - h2) * tx) * tz;
  const x = (i - NX / 2) * DX,
    z = (j - NZ / 2) * DZ;
  // A continuous roughness field avoids steps between survey cells.
  const high = smooth((y - 76) / 88);
  const face =
    ((steepness[k] * (1 - tx) + steepness[k + 1] * tx) * (1 - tz) +
      (steepness[k + C] * (1 - tx) + steepness[k + C + 1] * tx) * tz) /
    255;
  const n = noise(x * 0.082 + z * 0.042, z * 0.095 - x * 0.023);
  const vein = noise(x * 0.28 + y * 0.12, z * 0.22);
  const cut = smooth((0.13 - Math.abs(n + vein * 0.12)) / 0.13);
  y +=
    (0.12 + high * 0.5 + face * 0.85) * (vein * 0.72 + n * 0.86 - cut * 0.45) +
    noise(x * 1.16, z * 1.16) * (0.05 + high * 0.055 + face * 0.11);
  // Interpolation across the steep edge used to sink the last few metres
  // of the lookout. Resolve its walkable footprint on the finer vertex grid.
  if (Math.abs(x-SUMMIT_FRAME.x)<24 && Math.abs(z-SUMMIT_FRAME.z)<24) {
    const {u,v}=summitLocal(x,z);
    const outside=Math.max(-5-u,u-4.2,-v-18.9+Math.abs(u+2.6)*.72);
    const weight=smooth((-v-5)/4)*(1-smooth(outside/2.5));
    const floor=(3785-ALT_BASE)/ALT_SCALE+.14*vein+.08*noise(x*1.9,z*1.6);
    y+=(floor-y)*weight;
  }
  const lx = x - LAKE_CENTER.x,
    lz = z - LAKE_CENTER.z;
  if (lx * lx + lz * lz < 51 * 51) {
    const bank = lakeShoreDistance(x, z);
    if (bank < 0) {
      y = LAKE_WATER_Y + Math.max(-1.6, bank * .42);
    } else if (bank < 22) {
      // Scree runs directly into the western shore. The opposite side has
      // a gravel shelf below the cliff. Let the low saddle fall away gradually.
      const west = smooth((-lx - 9) / 13) * smooth((lz + 13) / 16);
      const east = smooth((lx - 4) / 13) * smooth((13 - lz) / 11);
      const rubble = Math.max(west, east);
      const mix = smooth((bank - 1.5) / 20.5);
      const apron = .68 + .49 * vein + .43 * n;
      // A broken shoulder of moraine, open towards the lower northern lip.
      const spur = east * Math.min(bank * .72, 7.6 + n * 4 + vein * 1.5);
      const floor = LAKE_WATER_Y + apron * smooth(bank / 2.5) + spur;
      const land = y + Math.max(0, floor - y) * (1 - mix);
      const beach = LAKE_WATER_Y + Math.min(bank * .42, .52 + bank * .048)
        + smooth(bank / 2) * (.14 * vein + .09 * n);
      y = beach + (land - beach) * smooth((bank - 1.7 + 2 * rubble) / (6 - 1.5 * rubble));
      for (const site of LAKE_SITES) {
        const dx = x - site.x, dz = z - site.z;
        const across = Math.abs(dx * site.cos - dz * site.sin) - site.w / 2;
        const depth = Math.abs(dx * site.sin + dz * site.cos) - site.d / 2;
        const edge = Math.hypot(Math.max(0, across), Math.max(0, depth));
        y += (LAKE_WATER_Y + site.rise - y) * (1 - smooth((edge - .64) / (3.3 + n * 2.4 + vein * 1.4))) * smooth(bank / 1.7);
      }
    }
  }
  return Math.fround(y);
}
// Small direct-mapped cache avoids rebuilding the same triangle for feet,
// collision, camera, foliage and multiplayer. No full-resolution mesh in RAM.
const keys = new Int32Array(131072).fill(-1),
  values = new Float32Array(keys.length);
export function groundVertex(i, j) {
  const key = j * (NX + 1) + i,
    index = (i + j * 373) & 131071;
  if (keys[index] !== key) {
    values[index] = vertex(i, j);
    keys[index] = key;
  }
  return values[index];
}
export function terrainHeightAt(x, z) {
  if (!grid) return 0;
  const u = clamp(x / DX + NX / 2, NX),
    v = clamp(z / DZ + NZ / 2, NZ);
  const i = Math.min(NX - 1, u | 0),
    j = Math.min(NZ - 1, v | 0),
    s = u - i,
    t = v - j;
  const b = groundVertex(i, j + 1),
    c = groundVertex(i + 1, j);
  if (s + t <= 1) {
    const a = groundVertex(i, j);
    return a + (b - a) * t + (c - a) * s;
  }
  const d = groundVertex(i + 1, j + 1);
  return d + (b - d) * (1 - s) + (c - d) * (1 - t);
}
// The playable deck and the visible planks share a frame. The river bed
// underneath remains in the terrain mesh, so there is no soil inside the span.
export const BRIDGE = { x:byId.brook.x, z:byId.brook.z, y:(1954-ALT_BASE)/ALT_SCALE,
  angle:headingAt(byId.brook.s), length:19.2, width:4.8 };
const sin = Math.sin(BRIDGE.angle), cos = Math.cos(BRIDGE.angle);
export function bridgeUV(x,z) {
  const dx=x-BRIDGE.x,dz=z-BRIDGE.z;
  return {u:dx*cos-dz*sin,v:dx*sin+dz*cos};
}
export function surfaceHeightAt(x,z) {
  const y=terrainHeightAt(x,z);
  if (Math.abs(x-BRIDGE.x)>13 || Math.abs(z-BRIDGE.z)>13) return y;
  const {u,v}=bridgeUV(x,z);
  if (Math.abs(u) < BRIDGE.width*.5 && Math.abs(v)<BRIDGE.length*.5) return Math.max(y,BRIDGE.y);
  return y;
}
export const heightAt = surfaceHeightAt;
// Read-only sampling helpers for level checks, cross sections and cliff
// measurements. They never mutate the height field or the route mileage.
export function sampleRouteProfile(from, to, step = 1, samples = trails[0]) {
  const start = samples[0][3], end = samples[samples.length - 1][3];
  const lo = Math.max(start, Math.min(end, from));
  const hi = Math.max(start, Math.min(end, to));
  const out = [];
  if (!(step > 0) || hi < lo) return out;
  for (let s = lo; s <= hi + 1e-9; s += step) {
    const p = routePointByDist(Math.min(hi, s), samples);
    const y = heightAt(p.x, p.z);
    out.push({ s: p.s, x: p.x, z: p.z, y, alt: worldYToAlt(y) });
  }
  if (!out.length || out[out.length - 1].s < hi - 1e-9) {
    const p = routePointByDist(hi, samples);
    const y = heightAt(p.x, p.z);
    out.push({ s: p.s, x: p.x, z: p.z, y, alt: worldYToAlt(y) });
  }
  return out;
}
export function sampleRouteCrossSection(s, offsets, samples = trails[0]) {
  const start = samples[0][3], end = samples[samples.length - 1][3];
  const q = Math.max(start, Math.min(end, s));
  const a = routePointByDist(q, samples);
  const back = q + 1 > end ? -1 : 1;
  const b = routePointByDist(Math.max(start, Math.min(end, q + back)), samples);
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const dx = (b.x - a.x) * back / len, dz = (b.z - a.z) * back / len;
  const center = heightAt(a.x, a.z);
  return offsets.map((offset) => {
    const x = a.x - dz * offset, z = a.z + dx * offset;
    const y = heightAt(x, z);
    return { offset, x, z, y, drop: (center - y) * ALT_SCALE };
  });
}
export function measureCliffHeight(from, to, steps = 32) {
  const n = Math.max(1, Math.floor(steps));
  let high = -Infinity, low = Infinity;
  const samples = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = from.x + (to.x - from.x) * t;
    const z = from.z + (to.z - from.z) * t;
    const y = heightAt(x, z);
    high = Math.max(high, y);
    low = Math.min(low, y);
    samples.push({ t, x, z, y });
  }
  return {
    high, low, rise: (high - low) * ALT_SCALE,
    span: Math.hypot(to.x - from.x, to.z - from.z), samples,
  };
}
