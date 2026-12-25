import { Box3, Matrix4, Ray, Vector3 } from 'three';
import { groundY } from './relief.js';

const cell = (v) => Math.floor(v / 8);
const key = (i, j) => i * 65536 + j;
const radius = 0.14,
  step = 0.15;
const rim = Array.from({ length: 8 }, (_, i) => [
  Math.cos((i * Math.PI) / 4) * radius,
  Math.sin((i * Math.PI) / 4) * radius,
]);

// Share triangle data across all instances of each granite shape. Test rays
// in local coordinates so the visual mesh and contact surface stay identical.
export function rockCollision(cliffs, props) {
  const grid = new Map(),
    shapes = new Map();
  const matrix = new Matrix4();
  function add(geo, world) {
    if (!shapes.has(geo)) {
      geo.computeBoundingBox();
      const attr = geo.attributes.position;
      shapes.set(
        geo,
        Array.from({ length: geo.index?.count ?? attr.count }, (_, i) =>
          new Vector3().fromBufferAttribute(attr, geo.index ? geo.index.getX(i) : i),
        ),
      );
    }
    const box = new Box3().copy(geo.boundingBox).applyMatrix4(world);
    const rock = { box, vertices: shapes.get(geo), inverse: world.clone().invert(), stamp: 0 };
    for (let i = cell(box.min.x); i <= cell(box.max.x); i++)
      for (let j = cell(box.min.z); j <= cell(box.max.z); j++) {
        const k = key(i, j);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(rock);
      }
  }
  function addMesh(mesh) {
    if (!mesh.isInstancedMesh) return add(mesh.geometry, mesh.matrixWorld);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      add(mesh.geometry, matrix.premultiply(mesh.matrixWorld));
    }
  }
  cliffs.updateWorldMatrix(true, true);
  for (const mesh of cliffs.children) addMesh(mesh);
  props.updateWorldMatrix(true, true);
  props.traverse((mesh) => {
    if (mesh.userData.solidRock) addMesh(mesh);
  });
  const ray = new Ray(),
    local = new Ray(),
    hit = new Vector3();
  function intersect(rock, limit) {
    // Keep direction unnormalised after scaling. The ray parameter is then
    // still a world distance even on strongly nonuniform slabs.
    local.origin.copy(ray.origin).applyMatrix4(rock.inverse);
    const d = ray.direction,
      e = rock.inverse.elements;
    local.direction.set(
      e[0] * d.x + e[4] * d.y + e[8] * d.z,
      e[1] * d.x + e[5] * d.y + e[9] * d.z,
      e[2] * d.x + e[6] * d.y + e[10] * d.z,
    );
    const v = rock.vertices;
    let best = limit * limit * local.direction.lengthSq(),
      found = false;
    for (let i = 0; i < v.length; i += 3) {
      if (!local.intersectTriangle(v[i], v[i + 1], v[i + 2], false, hit)) continue;
      const dist = hit.distanceToSquared(local.origin);
      if (dist < best) {
        best = dist;
        found = true;
      }
    }
    return found ? Math.sqrt(best / local.direction.lengthSq()) : limit;
  }
  function top(x, z) {
    const list = grid.get(key(cell(x), cell(z)));
    let y = -Infinity;
    if (!list) return y;
    ray.direction.set(0, -1, 0);
    for (const rock of list) {
      const { min, max } = rock.box;
      if (max.y <= y || x < min.x || x > max.x || z < min.z || z > max.z) continue;
      const length = max.y - min.y + 2;
      ray.origin.set(x, max.y + 1, z);
      const t = intersect(rock, length);
      if (t < length) y = Math.max(y, ray.origin.y - t);
    }
    return y;
  }
  function surface(x, z) {
    return Math.max(groundY(x, z), top(x, z));
  }
  let stamp = 0;
  function clipCamera(origin, end) {
    ray.origin.copy(origin);
    ray.direction.subVectors(end, origin);
    const length = ray.direction.length();
    if (length < 0.001) return;
    ray.direction.divideScalar(length);
    let nearest = length + 0.24;
    stamp++;
    for (let i = cell(Math.min(origin.x, end.x) - 0.24); i <= cell(Math.max(origin.x, end.x) + 0.24); i++)
      for (let j = cell(Math.min(origin.z, end.z) - 0.24); j <= cell(Math.max(origin.z, end.z) + 0.24); j++) {
        const list = grid.get(key(i, j));
        if (!list) continue;
        for (const rock of list) {
          if (rock.stamp === stamp) continue;
          rock.stamp = stamp;
          if (ray.intersectsBox(rock.box)) nearest = intersect(rock, nearest);
        }
      }
    if (nearest < length + 0.24) ray.at(Math.max(0.04, nearest - 0.24), end);
  }

  // Test the centre and the hiker's footprint. A short step is allowed
  // from dirt. On rock, cap the grade per distance, independent of frame rate.
  function allowed(x, z, feet, u, v, grounded) {
    const travel = Math.hypot(u, v);
    const dirt = groundY(x, z);
    const limit = grounded ? Math.max(dirt + step, feet + travel * 0.95) : feet + 0.005;
    const y = top(x, z);
    if (y > limit && y > dirt) return null;
    const floor = Math.max(dirt, y);
    const clearance = grounded ? Math.max(limit, floor + step) : Math.max(limit, dirt);
    for (const [dx, dz] of rim) {
      // The trailing side may still overlap the ledge we just left.
      if (dx * u + dz * v < -1e-9) continue;
      const lip = top(x + dx, z + dz);
      if (lip > clearance && lip > groundY(x + dx, z + dz)) return null;
    }
    return floor;
  }
  function resolve(a, x, z) {
    const p = a.pos;
    if (p.x === x && p.z === z) return surface(x, z);
    const n = Math.ceil(Math.hypot(p.x - x, p.z - z) / 0.12);
    const dx = (p.x - x) / n,
      dz = (p.z - z) / n;
    let floor = surface(x, z);
    for (let i = 0; i < n; i++) {
      const feet = a.grounded ? floor : p.y;
      const y = allowed(x + dx, z + dz, feet, dx, dz, a.grounded);
      if (y !== null) {
        x += dx;
        z += dz;
        floor = y;
        continue;
      }
      // Slide along an oblique face. Try the closest deflection first,
      // retaining only the component of the intended step on that tangent.
      for (const angle of [0.39, -0.39, 0.78, -0.78, 1.17, -1.17]) {
        const c = Math.cos(angle),
          s = Math.sin(angle);
        const u = c * (dx * c - dz * s),
          v = c * (dz * c + dx * s);
        const alt = allowed(x + u, z + v, feet, u, v, a.grounded);
        if (alt === null) continue;
        x += u;
        z += v;
        floor = alt;
        break;
      }
    }
    p.x = x;
    p.z = z;
    return floor;
  }
  return { surface, resolve, clipCamera };
}
