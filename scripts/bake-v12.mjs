// Reproducible GPU lookup tables. Use only the shipped DEM. No network, no dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import { WORLD_W, WORLD_D, ALT_SCALE, GRID_COLS as C, GRID_ROWS as R } from '../public/shared/mountain.js';
const v14 = process.argv.includes('--v14');
const cols = v14 ? C : 2049,
  rows = v14 ? R : 1025;
const raw = readFileSync(v14 ? 'public/shared/pass-v14.bin' : 'public/shared/qinling-v11.bin');
if (raw.length !== cols * rows * 2) throw Error('Invalid DEM');
const grid = new Float32Array(cols * rows);
for (let i = 0; i < grid.length; i++) grid[i] = raw.readInt16LE(i * 2) / (10 * ALT_SCALE);
const dx = WORLD_W / (cols - 1),
  dz = WORLD_D / (rows - 1);
const sat = (v) => Math.round(255 * Math.min(1, Math.max(0, v)));
const step = (cols - 1) / 1024;
const nx = 1025,
  nz = 513;
const data = new Uint8Array(nx * nz * 4);
const directions = [
  [1, 0.28],
  [-1, 0.28],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const rays = directions.map(([x, z]) => {
  const scale = Math.hypot(x, z);
  const samples = [];
  for (let d = 6; d < 1370; d *= 1.39) {
    const i = Math.round((d * x) / (dx * scale)),
      j = Math.round((d * z) / (dz * scale));
    samples.push([i, j, 1 / Math.hypot(dx * i, dz * j)]);
  }
  return samples;
});
for (let z = 0, index = 0; z < rows; z += step)
  for (let x = 0; x < cols; x += step, index += 4) {
    const y = grid[z * cols + x];
    let occlusion = 0,
      basin = 0;
    for (let k = 0; k < 8; k++) {
      let slope = 0;
      const ray = rays[k];
      for (let n = 0; n < ray.length; n++) {
        const [u, v, inv] = ray[n],
          i = u + x,
          j = v + z;
        if (i < 0 || i >= cols || j < 0 || j >= rows) break;
        const rise = (grid[j * cols + i] - y) * inv;
        if (n === 4 || n === 7) basin += rise / 16;
        slope = Math.max(slope, rise);
      }
      // Store sine of the visible horizon elevation east/west, hemispheric
      // occlusion over eight directions, and signed curvature at two scales.
      const sine = slope / Math.sqrt(1 + slope * slope);
      if (k < 2) data[index + k] = sat(sine);
      occlusion += sine / 8;
    }
    data[index + 2] = sat(occlusion * 1.65);
    data[index + 3] = sat(0.5 + basin * 1.3);
  }
writeFileSync(v14 ? 'public/art/ridgelight.bin' : 'public/art/horizon.bin', data);
if (v14) process.exit(0);
function hash(x, y, k) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 1597334677);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
function noise(x, y, period, k) {
  const i = Math.floor(x),
    j = Math.floor(y),
    s = smooth(x - i),
    t = smooth(y - j);
  const h = (a, b) => hash(a & (period - 1), b & (period - 1), k);
  return lerp(lerp(h(i, j), h(i + 1, j), s), lerp(h(i, j + 1), h(i + 1, j + 1), s), t);
}
function fractal(x, y, k) {
  let v = 0;
  for (let p = 4, a = 0.495; p <= 512; p *= 2, a *= 0.51) v += a * noise(x * p, y * p, p, k + p);
  return v;
}
const size = 512,
  field = new Uint8Array(size * size * 4);
for (let i = 0; i < size * size; i++) {
  const x = (i % size) / size,
    z = Math.floor(i / size) / size;
  const a = fractal(x, z, 89),
    b = fractal(x, z, 13);
  // Distorted Voronoi distance field for granite joints.
  const u = x * 16 + a * 1.36,
    v = z * 16 + b * 1.36;
  let one = 8,
    two = 8,
    id;
  for (let m = -1; m <= 1; m++)
    for (let n = -1; n <= 1; n++) {
      const ix = Math.floor(u) + m,
        iz = Math.floor(v) + n,
        j = ix & 15,
        k = iz & 15;
      const dist = Math.hypot(u - ix - 0.13 - hash(j, k, 7) * 0.74, v - iz - 0.13 - hash(j, k, 11) * 0.74);
      if (dist < one) {
        two = one;
        one = dist;
        id = hash(j, k, 17);
      } else two = Math.min(two, dist);
    }
  field.set([sat(a), sat(b), sat((two - one) * 1.9), sat(id * 0.72 + b * 0.28)], 4 * i);
}
writeFileSync('public/art/strata.bin', field);
console.log('Horizon', nx, nz, data.length, 'strata', size, size, field.length);
