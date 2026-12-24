import {
  GRID_COLS as C,
  GRID_ROWS as R,
  WORLD_W,
  WORLD_D,
  byId, headingAt, WAYPOINTS,
  trails,
  worldYToAlt,
  ALT_BASE,
  ALT_SCALE,
} from './mountain.js';
// This cirque sits beside the trail. The game ends in the valley.
export const LAKE_WATER_Y = (3590 - ALT_BASE) / ALT_SCALE;
export const LAKE_CENTER = { x: 1772, z: 509 };
// The water plane is clipped by the same uneven bank the character walks on.
export function shoreRadius(angle) {
  return (
    10.3 +
    1.23 * Math.sin(2 * angle - 0.9) +
    0.73 * Math.cos(3 * angle + 0.3) +
    0.49 * Math.sin(5 * angle) +
    0.28 * Math.cos(9 * angle - 0.4)
  );
}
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
  const lx = x - LAKE_CENTER.x,
    lz = z - LAKE_CENTER.z;
  if (lx * lx + lz * lz < 34 * 34) {
    const r = Math.sqrt(lx * lx + lz * lz);
    const shore = shoreRadius(Math.atan2(lz, lx));
    const gravel = 0.63 + vein * 0.6 + n * 0.44;
    const rim = y + Math.max(0, LAKE_WATER_Y + gravel - y) * (1 - smooth((r - 15) / 19));
    const inset = r - shore;
    const shallow = LAKE_WATER_Y - 0.55 + (0.55 + gravel) * smooth((inset + 1.3) / 2.6);
    y = shallow + (rim - shallow) * smooth((inset - 0.4) / 4.2);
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
