import * as THREE from 'three';
import { ALT_SCALE, WORLD_W, WORLD_D } from '/shared/mountain.js';
import { foothillsGrid } from './alpine.js';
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
// In the 9-arcsecond grid the playable extent spans columns 100–380 and
// rows 96–192. Stop one cell outside it. The last row of triangles follows
// the current quadtree exactly, including changes in LOD along the border.
function distantRanges(group, material, buffer) {
  const elevations = new DataView(buffer);
  const { w, h, across, along } = foothillsGrid;
  const cx = (w-1)/2, cz = (h-1)/2;
  const left = cx-across/2-1, right = cx+across/2+1;
  const top = cz-along/2-1, bottom = cz+along/2+1;
  function sample(col, row) {
    const y = elevations.getInt16((row * w + col) * 2, true) / (10 * ALT_SCALE);
    return [(col - cx) * WORLD_W / across, y, (row - cz) * WORLD_D / along];
  }
  function build(positions, faces) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return geometry;
  }
  function strip(x0, z0, x1, z1) {
    const positions = [], faces = [], width = x1 - x0 + 1;
    for (let row = z0; row <= z1; row++) {
      for (let col = x0; col <= x1; col++) {
        const i = positions.length / 3;
        positions.push(...sample(col, row));
        if (row < z1 && col < x1) faces.push(i, i+width, i+1, i+1, i+width, i+width+1);
      }
    }
    group.add(new THREE.Mesh(build(positions, faces), material));
  }
  for (let col = 0; col < w-1; col += 100) {
    const end = Math.min(w-1, col + 100);
    strip(col, 0, end, top);
    strip(col, bottom, end, h-1);
  }
  strip(0, top, left, bottom);
  strip(right, top, w-1, bottom);

  const border = new THREE.Mesh(new THREE.BufferGeometry(), material);
  group.add(border);
  let previous = '';
  return (leaves) => {
    // The quadtree visits tiles in increasing x and z on each side.
    const north = [], east = [], south = [], west = [];
    for (const [x, z, size] of leaves.values()) {
      if (z === 0) north.push(size);
      if (x + size === NX) east.push(size);
      if (z + size === NZ) south.push(size);
      if (x === 0) west.push(size);
    }
    const layout = [north, east, south, west].join('|');
    if (layout === previous) return;
    previous = layout;
    const positions = [], faces = [];
    // Walk two clockwise polylines. Advance whichever next vertex comes
    // first along the side, using every vertex once without T-junctions.
    function join(sizes, x, z, col, row, dx, dz) {
      const span = dx ? NX : NZ, count = dx ? right-left : bottom-top;
      const outer = positions.length / 3;
      for (let i = 0; i <= count; i++) positions.push(...sample(col + i*dx, row + i*dz));
      let k = 0, along = 0;
      positions.push((x - NX/2)*DX, groundVertex(x,z), (z - NZ/2)*DZ);
      for (const size of sizes) {
        for (let i = 0; i < SIZE; i++) {
          along += size / SIZE;
          const a = x + dx*along, b = z + dz*along;
          const inner = positions.length / 3 - 1;
          positions.push((a - NX/2)*DX, groundVertex(a,b), (b - NZ/2)*DZ);
          while ((k+1)*span <= along*count) {
            faces.push(outer+k, inner, outer+k+1);
            k++;
          }
          faces.push(outer+k, inner, inner+1);
        }
      }
    }
    join(north, 0, 0, left, top, 1, 0);
    join(east, NX, 0, right, top, 0, 1);
    join(south.reverse(), NX, NZ, right, bottom, -1, 0);
    join(west.reverse(), 0, NZ, left, bottom, 0, -1);
    border.geometry.dispose();
    border.geometry = build(positions, faces);
  };
}

export function landscape(material, foothills) {
  const group = new THREE.Group(),
    pool = [],
    live = new Map();
  group.name = 'Qinling';
  const joinBorder = foothills && distantRanges(group, material, foothills);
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
      if (s > SIZE && distance < s * 1.65) {
        split(i, j, half);
        split(i + half, j, half);
        split(i, j + half, half);
        split(i + half, j + half, half);
      } else leaves.set(key(i, j, s), [i, j, s]);
    }
    for (let j = 0; j < NZ; j += ROOT) for (let i = 0; i < NX; i += ROOT) split(i, j, ROOT);
    joinBorder?.(leaves);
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
