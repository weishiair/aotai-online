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
// Approximate waterline from the blue pixels in oblique photo 47. Project
// onto a level plane using an estimated camera tilt, then rescale the 64
// radii to the enlarged playable area. Periodic interpolation keeps both
// sides of the shore, the shallows and the water mesh on the same curve.
const outline = [
  27.22, 27.21, 26.93, 26.19, 25.52, 24.61, 23.31, 22.12,
  20.93, 19.99, 19.17, 18.60, 18.23, 18.02, 17.98, 17.90,
  18.36, 18.77, 19.23, 19.81, 20.52, 21.60, 22.38, 23.00,
  24.16, 25.06, 26.84, 27.94, 28.71, 28.81, 28.61, 28.16,
  28.03, 27.86, 27.01, 25.60, 24.30, 23.52, 22.59, 21.84,
  20.88, 20.27, 19.64, 19.00, 18.43, 18.39, 18.41, 18.42,
  18.55, 18.78, 19.26, 19.81, 20.54, 21.70, 22.43, 23.30,
  24.53, 25.61, 26.94, 27.87, 28.15, 28.45, 28.18, 27.68,
];
export function shoreRadius(angle) {
  const phase = angle * (32 / Math.PI);
  const i = Math.floor(phase), t = phase - i;
  const a = outline[(i - 1) & 63], b = outline[i & 63];
  const c = outline[(i + 1) & 63], d = outline[(i + 2) & 63];
  return b + .5 * t * (c - a + t * (2*a - 5*b + 4*c - d + t * (3*(b - c) + d - a)));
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
  lakeSite(.43, 4.86, 8.75, 2.5, .91),
  lakeSite(.753, 4.62, 4.25, 2.32, .97),
  lakeSite(-2.64, 3.9, 3.65, 2.0, .76),
];
export const DIV = 4,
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
export const SUMMIT_Y = (3767-ALT_BASE)/ALT_SCALE;
// The snout falls away more sharply on the exposed side of the flag.
export function summitLip(u) {
  return -15.62+.52*(u+2.21);
}
export function summitNose(u, v) {
  return Math.max(summitLip(u)-v, (-1.84*(u+2.21) - 15.62-v)*.49);
}
export function summitRim(v) {
  return 3.52 - .19*smooth((v+9.2)/3) + .28*smooth((v-1.5)/3);
}
const peakCos=Math.cos(SUMMIT_FRAME.yaw), peakSin=Math.sin(SUMMIT_FRAME.yaw);
export function summitLocal(x,z) {
  const dx=x-SUMMIT_FRAME.x,dz=z-SUMMIT_FRAME.z;
  return {u:dx*peakCos-dz*peakSin,v:dx*peakSin+dz*peakCos};
}
// Sloping aprons below the old temple sites. Local +v points out of the door.
export const TEMPLE_COURTS = {
  mingxing: { x: 1519.35, z: 36.65, y: 110.42, rot: -.83, half: 2.58, front: 1.59 },
  forest: { x: 1367.3, z: -219.3, y: 95.99, rot: .29, half: 3.45, front: 2.23 },
};
function templeApron(site, x, z, y) {
  const dx = x - site.x, dz = z - site.z;
  if (Math.abs(dx) > 9 || Math.abs(dz) > 9) return y;
  const c = Math.cos(site.rot), s = Math.sin(site.rot);
  const u = dx*c - dz*s, v = dx*s + dz*c;
  const bank = Math.max(-1.62 - v, v - site.front, Math.abs(u) - site.half);
  const surface = site.y - .055 * Math.max(0, v - .88) + .48 * Math.max(0, -1.61 - v);
  return y + (surface - y) * (1 - smooth(bank / 2.8));
}

// Fangyang sits in a narrow clearing. Keep the hut on the uphill edge and
// the tents on separate patches of level grass (photo 43, historical 57).
export const SHELTER = {
  x: byId.shelter.x - 1.4, z: byId.shelter.z - 4.9, y: (3075 - ALT_BASE) / ALT_SCALE,
  hut: -4.4, fire: .24, tents: [[-1.17, 1.8], [2.46, -1.48], [4.03, 1.75]],
};

const fieldAngle = headingAt(byId.fields.s);
export const FIELD = {
  c: Math.cos(fieldAngle), s: Math.sin(fieldAngle), width: 4.4, count: 6, rise: 1.56,
  base: side => side > 0 ? -55.7 : -57.85,
  edge(side, v) {
    return 7.6 + side * (.082*v + 1.26*Math.sin(.163*v - .83)) + .004*v*v;
  },
};
function terraceY(x, z, y) {
  const dx = x - byId.fields.x, dz = z - byId.fields.z;
  const u = dx*FIELD.c - dz*FIELD.s, v = dx*FIELD.s + dz*FIELD.c;
  const side = Math.sign(u), t = (Math.abs(u) - FIELD.edge(side, v)) / FIELD.width;
  const end = smooth((v + 25 + side*3)/8) * smooth((36 - v + side*3)/9);
  const weight = end * smooth((t + .54)/.54) * smooth((FIELD.count + 1.5 - t)/1.55);
  if (!weight) return y;
  const step = Math.floor(t);
  const row = clamp(step + smooth((t - step - .74) / .26), FIELD.count - 1);
  return y + (FIELD.base(side) + FIELD.rise * row - y) * weight;
}

export const PYRAMID_SPUR = { x: -28, z: 1099.7 };
function graniteTeeth(x, z, y) {
  // The principal nose has a distinct break of dip below its cap. Opposing
  // bedding cuts leave a slot between it and the lower column on the left.
  const u = .796*(x + 41) - .605*(z - 1110);
  const v = .605*(x + 41) + .796*(z - 1110);
  const edge = Math.max(1.34*u, -.98*u + .21*v, 1.18*v - .24*u, -1.32*v + .31*u);
  const head = 189.83 - 1.32*edge - .27*Math.abs(v + .74*u);
  const jaw = 187.85 - .83*Math.abs(u + 1.46) - 1.04*Math.abs(v - .12);
  const joint = .27*Math.abs(Math.sin(3.24*u - .63*v)) + .17*Math.cos(2.75*v);
  const cap = Math.max(head, jaw) - joint;
  y += Math.max(0, cap - y) * (1 - smooth((Math.hypot(u, v) - 4.4)/3.1));
  const dx = x - PYRAMID_SPUR.x, dz = z - PYRAMID_SPUR.z;
  const across = .44*dx - .9*dz, down = .9*dx + .44*dz;
  const tooth = 180.45 - .51*Math.abs(across) - .32*Math.abs(down);
  const sides = 183.5 - Math.max(2.78*Math.abs(across - .17*down), 2.51*Math.abs(down));
  const root = 178.91 - 1.56*Math.abs(down + .23*across) - .91*Math.abs(across - 1.5);
  const spur = Math.max(root, Math.min(tooth, sides)) - .83*joint;
  return y + Math.max(0, spur - y) * smooth((across + 2.7) / 1.27);
}

// Local crest of 拔仙台. The last bend of the surveyed trail runs across
// the saddle, behind the stair. Keep its footing independent of the courts.
function summitApproach(u, v, y, fracture) {
  const level = SUMMIT_Y - 2.32;
  const cliff = Math.max(0, -5.4-u, u-5.1);
  const joints = Math.abs(Math.sin(u*3.13+v*.76)+.21*Math.cos(v*4.21));
  const lip = level + .10*fracture - cliff*(2.29-.51*smooth((u-4)/4))
    + smooth(cliff/1.36)*(.57*joints+1.43*fracture-.39);
  const weight = smooth((10-v)/5)*(1-smooth((cliff-.5)/2.7));
  const apron = smooth((16.3-v)/4.1)*smooth((v-4.63)/1.84)
    * (1-smooth((Math.abs(u)-5.3)/2.1));
  const shoulder = .125*(v-5.37);
  const stairs = smooth((v-5.95)/3.63)*(1-smooth((Math.abs(u-.26)-1.46)/3.91));
  const ramp = level + shoulder - (1.38+shoulder)*stairs + .16*fracture;
  const floor = y + (lip-y)*weight;
  const saddle = floor + apron*Math.min(0,ramp-floor);
  const open = smooth((u+4.11)/.66)*smooth((12.59-v)/1.21)*smooth((v-7.6)/1.5)
    * (1-smooth((u-2.31)/2.43));
  const sill = level-1.29-.076*(v-9)+.12*Math.abs(u-.19)+.16*fracture;
  return saddle + open*Math.min(0,sill-saddle);
}

function upperCourts(x, z, y, fracture) {
  const { u, v } = summitLocal(x,z);
  if (v > 4.63) y = summitApproach(u,v,y,fracture);
  if (v >= 12.24 || v < -29 || Math.abs(u)>18) return y;
  // 17, 22–25. Two flights, separated by a shallow stone sill and the
  // hut. A broken granite ramp leads up to a second, narrower terrace.
  const base = SUMMIT_Y - 2.20*smooth((v+7.86)/7.26) - .18*smooth((v-3.21)/.86);
  const entry = smooth((v-5.66)/3.44);
  const head = base - 1.32*entry;
  const nose = summitNose(u,v);
  const west = -u-summitRim(v), east = u-3.44;
  const edge = Math.max(nose,west,east);
  const along = Math.abs(u+2.36+.034*v);
  const rise = smooth((-v-.34)/1.37)*smooth((v+8.5)/1.61);
  const loose = rise*smooth((along-.33)/.57);
  const rubble = Math.sin(2.16*u+1.34*v) + .69*Math.cos(3.51*v-.22*u);
  const paving = head + .043*fracture + loose*(.22*fracture+.107*rubble);

  // The lookout is the intersection of two steep joint faces. Broad slabs
  // dip down towards the lake, short inclined ribs break the opposite face.
  const reach = Math.max(0,edge);
  const rib = Math.abs(Math.sin(1.54*v-.91*u+.32*fracture)) + .23*Math.cos(2.83*v+.91*u);
  const drop = Math.max(0, nose*1.92, west*(1.87+.29*rib), east*(.51+.072*rubble));
  const shelf = Math.max(0, drop-1.45)*.81;
  const fault = .55*(rib-.65)+.24*rubble+.92*fracture;
  const slope = drop + smooth(reach/1.42)*(fault-.84*(shelf-Math.floor(shelf)-.5));
  const depth = Math.max(0, Math.min(slope, 8.1+.43*reach+fault));
  const blend = (1-smooth((reach-4.83)/8.15))*(1-smooth((v-4.42)/4.08));
  let floor = y + (paving-depth-y)*blend;
  // In the oblique view the eastern wing merges into a broad talus fan.
  const fan = smooth((u-3.23)/1.17)*(1-smooth((u-8.62)/7.5))
    *smooth((v+13.97)/3.86)*(1-smooth((v-6.23)/4.77));
  const shoulder = base-(u-3.21)*(.354+.034*rubble)+.28*fracture-.69*Math.max(0,nose);
  floor += fan*Math.max(0,shoulder-floor);
  // Remove the false ridge in front of the retaining wall. The entrance
  // climbs through its gap. The outer courses are built down to the scree.
  const apron = smooth((v-3.88)/1.28)*(1-smooth((v-8.77)/3.47))
    *(1-smooth((Math.abs(u-.37)-2.24)/1.56));
  const bank = smooth((Math.abs(u-.4)-.326)/.58)*smooth((v-5.77)/.92);
  const step = Math.max(entry,bank*.68);
  const path = base - 1.32*step + (.048+.18*bank)*fracture;
  floor += (path-floor)*apron;
  return floor;
}

function shoreHeight(x, z, y, fracture) {
  const bank = lakeShoreDistance(x, z);
  if (bank < 0) return LAKE_WATER_Y + Math.max(-2.5, bank * .39);
  const dx = x - LAKE_CENTER.x, dz = z - LAKE_CENTER.z;
  // Sub-grid fluting along the headwall and its triangular shadowed face.
  const headwall = smooth((bank-7.5)/4.2) * smooth((dx-27)/7) * (1-smooth((dx-39)/8))
    * (1-smooth((Math.abs(dz+.19*dx)-11)/20));
  if (headwall) {
    const joints = Math.abs(Math.sin(1.17*dz+.64*dx+.2*fracture)+.48*Math.cos(1.83*dz-.38*dx));
    const front = .16*dz+.69*dx+.13*fracture;
    const bed = front-Math.floor(front);
    y += (1.04*(joints-.71)+.95*(bed-smooth((bed-.68)/.32))+.76*fracture)*headwall;
  }
  if (bank >= 19) return y;
  const spill = smooth((-dz - 9)/10) * (1 - smooth((Math.abs(dx + .11*dz) - 6)/17));
  const talus = smooth((-dx - 6)/15) * smooth((dz + 20)/15);
  const moor = .49 + .061*bank + .31*fracture;
  // Broken moraine on the valley side. A dip separates the two lowest
  // knobs and fans out downhill into the gullies of the coarser grid.
  let shelf = moor + .49*talus*bank;
  if (spill > 0) {
    const edge = dx + .15*dz + fracture;
    const left = (edge-10.9)/3.42, right = (edge+9.4)/4.16;
    const crest = .38 + 1.84*Math.exp(-left*left) + 1.11*Math.exp(-right*right)
      + .34*Math.cos(.75*edge) + .41*fracture;
    const ridge = 3.49 + .84*Math.sin(.31*dx) + .47*fracture;
    const sill = crest*Math.max(0,1-Math.abs(bank-ridge)/4.1) - .52*Math.max(0,bank-5.83);
    shelf += spill*sill;
  }
  const beach = LAKE_WATER_Y + Math.min((.39+.51*spill)*bank, shelf);
  const exposed = Math.max(y, LAKE_WATER_Y + .52 + fracture*.34);
  const rock = exposed + (y - exposed)*Math.max(spill, smooth((bank - 10)/9));
  y = beach + (rock - beach)*smooth((bank - 1.5 - 2.2*spill)/(10 - talus*7));
  for (const site of LAKE_SITES) {
    const a = x - site.x, b = z - site.z;
    const u = Math.abs(a*site.cos - b*site.sin) - site.w*.5;
    const v = Math.abs(a*site.sin + b*site.cos) - site.d*.5;
    const edge = Math.max(0, u, v);
    if (edge < 3.45) {
      const pad = (1 - smooth((edge - .55)/2.90)) * smooth(bank/1.54);
      y += (LAKE_WATER_Y + site.rise - y)*pad;
    }
  }
  return y;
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
  const stratum = noise(.16*x + .05*y, .093*z - .07*x);
  const vein = noise(.56*x + .32*z, .32*z - .13*x + .15*y);
  const seam = smooth((.082 - Math.abs(stratum - .15*vein)) / .082);
  const grit = noise(1.51*x, 1.44*z);
  y += (.11 + .27*high + .83*face)*(stratum + .48*vein - .35*seam)
    + (.042 + .055*high + .13*face)*grit;
  if (Math.abs(x + 35) < 19 && Math.abs(z - 1106) < 16) y = graniteTeeth(x, z, y);
  if (Math.abs(x - SUMMIT_FRAME.x) < 32 && Math.abs(z - SUMMIT_FRAME.z) < 32)
    y = upperCourts(x, z, y, grit);
  if (Math.abs(x - LAKE_CENTER.x) < 48 && Math.abs(z - LAKE_CENTER.z) < 48)
    y = shoreHeight(x, z, y, vein);
  if (Math.abs(z - TEMPLE_COURTS.mingxing.z) < 9) y = templeApron(TEMPLE_COURTS.mingxing, x, z, y);
  if (Math.abs(z - TEMPLE_COURTS.forest.z) < 9) y = templeApron(TEMPLE_COURTS.forest, x, z, y);
  if (Math.abs(x - SHELTER.x) < 20 && Math.abs(z - SHELTER.z) < 15) {
    const u = x - SHELTER.x, v = z - SHELTER.z;
    const bank = Math.max(Math.abs(u) - 6.35, Math.abs(v) - 3.15, Math.abs(u) + Math.abs(v) - 9);
    y += (SHELTER.y - y) * (1 - smooth(bank/8));
  }
  if (Math.abs(x - byId.fields.x) < 52 && Math.abs(z - byId.fields.z) < 49) y = terraceY(x, z, y);
  if (Math.abs(x-BRIDGE.x)<23 && Math.abs(z-BRIDGE.z)<23) y = riverbed(x,z,y,grit);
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
// The bridge and the tributary beside the intake share cross sections with
// the rendered water. Along is local u in the main channel and local v in
// the smaller one. The pools are separated by short shallow rapids.
export function streamSection(along, feeder = false) {
  if (feeder) {
    const t = smooth((along+10.8)/9.7);
    const center = -3.21-.47*Math.sin((along+11.11)*.61)-1.06*t;
    const width = .25 + .069*Math.sin(1.65*along);
    const level = .36-.36*(along+11.11)+.27*Math.max(0,along+8.41)-.355*t;
    return {center,width,y:BRIDGE.y+level};
  }
  const u = along;
  const center = .053*u+.78*Math.sin(.276*u)+.21*Math.sin(.63*u+.14);
  const width = 1.04+.24*Math.sin(.89*u)+.27*Math.cos(.52*u+.21)+.11*Math.sin(1.61*u);
  const rapids = smooth((u+10.3)/1.73) + smooth((u-3.18)/1.34) + smooth((u-9.87)/2.12);
  return {center,width,y:BRIDGE.y-1.71-.059*u-.19*rapids};
}
function riverbed(x,z,y,grit) {
  const {u,v} = bridgeUV(x,z);
  if (Math.abs(u)<18 && Math.abs(v)<7.5) {
    const section = streamSection(u);
    const bank = Math.abs(v-section.center)-section.width + .16*grit;
    const toe = section.y-.29+.63*smooth((bank+.71)/1.51)+.081*grit;
    // Close the head and tail under the bordering talus, so no water mesh
    // can present a square end even when viewed from above the valley.
    const end = smooth((Math.abs(u)-13.6)/2.27);
    const bed = toe+.57*end + .24*Math.max(0,bank-.56);
    const blend = (1-smooth((bank-.94)/2.45))*(1-smooth((Math.abs(u)-16)/2));
    y += (bed-y)*blend;
  }
  if (v>=-14.7 && v<-.5 && u<-2.4 && u>-6.7) {
    const feeder = streamSection(v,true);
    const bank = Math.abs(u-feeder.center)-feeder.width;
    const bed = feeder.y-.143+.33*smooth((bank+.34)/.69)+.046*grit+.31*smooth((-v-12.4)/.74);
    const edge = smooth((-v-.5)/1.65)*smooth((v+14.7)/1.51)*smooth((-u-2.4)/.45);
    y += (bed-y)*(1-smooth((bank-.11)/.74))*edge;
  }
  return y;
}
export function surfaceHeightAt(x,z) {
  const y=terrainHeightAt(x,z);
  if (Math.abs(x-BRIDGE.x)>13 || Math.abs(z-BRIDGE.z)>13) return y;
  const {u,v}=bridgeUV(x,z);
  if (Math.abs(u) < BRIDGE.width*.5 && Math.abs(v)<BRIDGE.length*.5) return Math.max(y,BRIDGE.y);
  return y;
}
export const heightAt = surfaceHeightAt;
// Build a 2049x1025 RGBA world-space normal + ridge/gully curvature map directly
// from the 4097x2049 DEM in RAM so distant quadtree tiles retain razor-sharp
// native 30m Copernicus ridge & ravine lighting at 60 FPS with zero extra downloads.
export function buildWorldNormalMap() {
  if (!grid) return null;
  const w = ((C - 1) >> 1) + 1, h = ((R - 1) >> 1) + 1;
  const data = new Uint8Array(w * h * 4);
  const cellX = WORLD_W / (C - 1), cellZ = WORLD_D / (R - 1);
  const inv2X = 1 / (2 * cellX), inv2Z = 1 / (2 * cellZ);
  const sat = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : v | 0);
  for (let oz = 0, p = 0; oz < h; oz++) {
    const z = oz << 1;
    const z0 = z > 0 ? z - 1 : 0, z1 = z < R - 1 ? z + 1 : R - 1;
    const zA = z >= 2 ? z - 2 : 0, zB = z <= R - 3 ? z + 2 : R - 1;
    const zC = z >= 6 ? z - 6 : 0, zD = z <= R - 7 ? z + 6 : R - 1;
    for (let ox = 0; ox < w; ox++, p += 4) {
      const x = ox << 1;
      const x0 = x > 0 ? x - 1 : 0, x1 = x < C - 1 ? x + 1 : C - 1;
      const xA = x >= 2 ? x - 2 : 0, xB = x <= C - 3 ? x + 2 : C - 1;
      const xC = x >= 6 ? x - 6 : 0, xD = x <= C - 7 ? x + 6 : C - 1;
      const y = grid[z * C + x];
      const sx = (grid[z * C + x0] - grid[z * C + x1]) * inv2X * 1.26;
      const sz = (grid[z0 * C + x] - grid[z1 * C + x]) * inv2Z * 1.26;
      const f = 1 / Math.sqrt(1 + sx * sx + sz * sz);
      const avg1 = 0.25 * (grid[z * C + xA] + grid[z * C + xB] + grid[zA * C + x] + grid[zB * C + x]);
      const avg3 = 0.25 * (grid[z * C + xC] + grid[z * C + xD] + grid[zC * C + x] + grid[zD * C + x]);
      const curv = (y - avg1) * 0.65 + (y - avg3) * 0.35;
      data[p] = sat((sx * f * 0.5 + 0.5) * 255 + 0.5);
      data[p + 1] = sat((sz * f * 0.5 + 0.5) * 255 + 0.5);
      data[p + 2] = sat(f * 255 + 0.5);
      data[p + 3] = sat((0.5 + Math.max(-0.5, Math.min(0.5, curv * 0.42))) * 255 + 0.5);
    }
  }
  return { width: w, height: h, data };
}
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
