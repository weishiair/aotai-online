import * as THREE from 'three';
import { groundVertex, DX, DZ, NX, NZ } from '/shared/height.js';

// A balanced quadtree. All leaf grids have the same topology. The 16 index
// buffers collapse odd vertices on edges facing a coarser neighbour.
const SIZE = 32,
  N = SIZE + 1,
  ROOT = 2048;
function indices(mask) {
  const index = [];
  function vertex(x, z) {
    if ((x === 0 && mask & 1) || (x === SIZE && mask & 2)) z -= z % 2;
    if ((z === 0 && mask & 4) || (z === SIZE && mask & 8)) x -= x % 2;
    return x + z * N;
  }
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const a = vertex(x, z),
        b = vertex(x, z + 1),
        c = vertex(x + 1, z),
        d = vertex(x + 1, z + 1);
      index.push(a, b, c, c, b, d);
    }
  return new THREE.Uint16BufferAttribute(index, 1);
}
const edges = Array.from({ length: 16 }, (_, i) => indices(i));
function tile(material) {
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'])
    geo.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(N * N * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
  const m = new THREE.Mesh(geo, material);
  m.receiveShadow = true;
  return m;
}
function fill(mesh, x, z, size) {
  const g = mesh.geometry,
    step = size / SIZE;
  const { position, normal } = g.attributes;
  for (let v = 0, k = 0; v < N; v++)
    for (let u = 0; u < N; u++, k++) {
      const i = x + u * step,
        j = z + v * step;
      position.setXYZ(k, (i - NX / 2) * DX, groundVertex(i, j), (j - NZ / 2) * DZ);
    }
  for (let v = 0, k = 0; v < N; v++)
    for (let u = 0; u < N; u++, k++) {
      const i = x + u * step,
        j = z + v * step;
      let sx, sz;
      if (u && v && u < SIZE && v < SIZE) {
        sx = (position.getY(k - 1) - position.getY(k + 1)) / (2 * step * DX);
        sz = (position.getY(k - N) - position.getY(k + N)) / (2 * step * DZ);
      } else {
        const d = Math.min(step, 4);
        sx = (groundVertex(Math.max(i - d, 0), j) - groundVertex(Math.min(i + d, NX), j)) / (2 * d * DX);
        sz = (groundVertex(i, Math.max(0, j - d)) - groundVertex(i, Math.min(j + d, NZ))) / (2 * d * DZ);
      }
      const f = 1 / Math.sqrt(1 + sx * sx + sz * sz);
      normal.setXYZ(k, sx * f, f, sz * f);
    }
  position.needsUpdate = normal.needsUpdate = true;
  g.computeBoundingSphere();
}
export function landscape(material) {
  const group = new THREE.Group(),
    pool = [],
    live = new Map();
  group.name = 'Qinling';
  let lastX = Infinity,
    lastZ = Infinity;
  const key = (x, z, size) => size * 1e9 + z * (NX + 1) + x;
  group.userData.focus = (feet) => {
    material.userData.feet.copy(feet);
    const x = feet.x / DX + NX / 2,
      z = feet.z / DZ + NZ / 2;
    if (Math.abs(x - lastX) < 5 && Math.abs(z - lastZ) < 5) return;
    lastX = x;
    lastZ = z;
    const leaves = new Map();
    function split(i, j, s) {
      const half = s / 2;
      const distance = Math.max(Math.abs(x - i - half), Math.abs(z - j - half)) - half;
      if (s > SIZE && distance < s * 1.15) {
        split(i, j, half);
        split(i + half, j, half);
        split(i, j + half, half);
        split(i + half, j + half, half);
      } else leaves.set(key(i, j, s), [i, j, s]);
    }
    for (let j = 0; j < NZ; j += ROOT) for (let i = 0; i < NX; i += ROOT) split(i, j, ROOT);
    for (const [id, m] of live)
      if (!leaves.has(id)) {
        live.delete(id);
        m.visible = false;
        pool.push(m);
      }
    for (const [id, [i, j, s]] of leaves) {
      let mesh = live.get(id);
      if (!mesh) {
        mesh = pool.pop() || tile(material);
        if (!mesh.parent) group.add(mesh);
        mesh.visible = true;
        fill(mesh, i, j, s);
        live.set(id, mesh);
      }
      const coarse = (a, b) =>
        leaves.has(key(Math.floor(a / (2 * s)) * 2 * s, Math.floor(b / (2 * s)) * 2 * s, 2 * s));
      const mask =
        Number(coarse(i - 1, j)) + 2 * coarse(i + s, j) + 4 * coarse(i, j - 1) + 8 * coarse(i, j + s);
      mesh.geometry.setIndex(edges[mask]);
    }
  };
  return group;
}
