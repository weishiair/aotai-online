import * as THREE from 'three';
import { ALL_LANDMARKS, routePointByDist } from '/shared/mountain.js';
import { heightAt } from '/shared/height.js';
import { WATER_SOURCES, campSupplyList, STORY_NODES } from '/shared/sites.js';
import { project } from '/shared/progress.js';

// Interpolate between observations along the local divide. The last three
// columns are relative abundance of exposed bedrock, woody plants and dry
// sedge. Cover on steep ground is resolved separately from the DEM normals.
// Opposite slopes can have very different widths of exposed grass.
//                        length, left, right, rock, trees, dry grass
const habitat = {
  village:   [ 85,  65,  67, .04, .39, .19],
  shed:      [ 78,  66,  49, .07, .89, .28],
  fire:      [ 61,  49,  43, .05, .06, .405],
  camp2900:  [ 74,  87,  69, .08, .97, .41],
  bonsai:    [103,  76,  67, .09, .38, .23],
  baiqi:     [ 71,  61,  94, .21, .23, .49],
  beacon:    [130,  72, 143, .21, .05, .36],
  ao:        [133,  59, 121, .27, .02, .26],
  meadow:    [169,  86, 151, .16, .07, .27],
  shrine:    [117, 105,  67, .28, .06, .18],
  wheat:     [120,  74, 122, .43, .02, .17],
  buckwheat: [100, 112, 108, .29, .05, .13],
  hollow:    [ 82,  82,  67, .21, .15, .23],
  plane:     [140, 123,  76, .21, .02, .11],
  rib1:      [134,  67, 112, .21, .08, .09],
  rib2:      [156, 107,  68, .27, .04, .14],
  rib3:      [151,  91, 104, .24, .19, .21],
  saddle:    [108, 115,  81, .06, .38, .18],
  south:     [101,  58,  81, .13, .49, .29],
  pyramid:   [104,  92,  89, .42, .04, .22],
  notch:     [105, 100,  69, .51, .05, .21],
  tower2:    [115,  86, 121, .54, .07, .31],
  spring3:   [104,  79,  63, .32, .09, .25],
  west:      [136,  94,  58, .09, .24, .05],
  scree:     [123, 121, 158, .96, .02, .29],
  east:      [128,  86, 112, .06, .63, .14],
  array:     [ 97,  63, 121, .52, .02, .74],
  thunder:   [129, 116, 124, .61, .03, .63],
  taibai:    [157, 124, 139, .43, .01, .79],
  plateau:   [150, 130,  81, .31, .01, .97],
  upper:     [114,  76,  99, .62, .01, .78],
  lake:      [ 91,  94,  88, .89, .00, .99],
  summit:    [135, 112,  97, .86, .00, .79],
  highGate:  [147, 142, 115, .54, .10, .42],
  divide:    [113, 139,  88, .32, .46, .35],
  shelter:   [ 92,  81, 116, .07, .75, .39],
  mingxing:  [ 87, 110,  68, .19, .84, .22],
  forest:    [ 89,  69,  86, .06, .81, .26],
  rest:      [ 97, 107, 121, .07, .91, .25],
  brook:     [101,  91, 134, .12, .92, .12],
  fields:    [101,  94,  87, .03, .32, .58],
  exit:      [ 98, 122, 122, .05, .61, .19],
};

const w = 2048, h = 1024, spacing = 2.5, left = -2780, top = -1010;
const cover = new Uint8Array(w*h*4);
const ease = THREE.MathUtils.smoothstep;
for (const p of ALL_LANDMARKS) {
  const [length, l, r, rock, trees, dry] = habitat[p.id];
  const back = routePointByDist(p.s-length*.36), ahead = routePointByDist(p.s+length*.36);
  const yaw = Math.atan2(ahead.x-back.x,ahead.z-back.z), c = Math.cos(yaw), s = Math.sin(yaw);
  const span = Math.ceil(Math.hypot(length, Math.max(l, r)) / spacing);
  const col = Math.floor((p.x-left)/spacing), row = Math.floor((p.z-top)/spacing);
  for (let j = Math.max(0,row-span); j <= Math.min(h-1,row+span); j++) for (let i = Math.max(0,col-span); i <= Math.min(w-1,col+span); i++) {
    const dx = (i+.5)*spacing + left-p.x, dz = (j+.5)*spacing + top-p.z;
    const along = dx*s + dz*c, across = dx*c - dz*s;
    const d = Math.hypot(along / length, across/(across > 0 ? r : l));
    if (d >= 1) continue;
    const k = (j*w+i)*4;
    const weight = (1-ease(d, .19, 1))*255;
    const blend = weight / (weight+cover[k+3]);
    cover[k] += (rock*255 - cover[k])*blend;
    cover[k+1] += (trees*255 - cover[k+1])*blend;
    cover[k+2] += (dry*255 - cover[k+2])*blend;
    cover[k+3] = Math.max(cover[k+3], weight);
  }
}

export const coverUV = new THREE.Vector4(left, top, w*spacing, h*spacing);
export const biomes = new THREE.DataTexture(cover, w, h, THREE.RGBAFormat);
biomes.minFilter = biomes.magFilter = THREE.LinearFilter;
biomes.needsUpdate = true;
export function coverAt(x, z, y = heightAt(x,z)) {
  const i = Math.floor((x-left)/spacing), j = Math.floor((z-top)/spacing);
  const alpine = ease(y,127,192);
  if (i<0 || j<0 || i>=w || j>=h) return {rock:.06+.31*alpine, trees:.91-.91*alpine, dry:.31};
  const k = (j*w+i)*4, weight = cover[k+3]/255;
  const mix = (a,b) => a*(1-weight) + b/255*weight;
  return { rock:mix(.06+.31*alpine,cover[k]), trees:mix(.91-.91*alpine,cover[k+1]), dry:mix(.31,cover[k+2]) };
}

export function routeDistance(x,z) { return project({x,z}, null, true).dist; }

// Main and alternate routes share clearance. Include the short walks to
// springs, caches and story encounters when reserving room around boulders.
const clearings = new Map();
function reserve(p, radius, bare = 0) {
  const margin = radius+11;
  for (let i = Math.floor((p.x-margin)/32); i <= Math.floor((p.x+margin)/32); i++) {
    for (let j = Math.floor((p.z-margin)/32); j <= Math.floor((p.z+margin)/32); j++) {
      const key = i*4096+j;
      if (!clearings.has(key)) clearings.set(key, []);
      clearings.get(key).push({ x:p.x, z:p.z, radius, bare });
    }
  }
}
const space = {
  village: 15, shed: 5, fire: 22, camp2900: 5.5, bonsai: 4, baiqi: 4.2, beacon: 5.2,
  ao: 5.68, shrine: 7, hollow: 11, plane: 4.1, saddle: 14, spring3: 3.3, west: 9, east: 7.6,
  thunder: 6, array: 3.7, highGate: 6, lake: 3, summit: 12, shelter: 11, mingxing: 7.8,
  forest: 9, rest: 6.1, brook: 13, fields: 42, exit: 10,
};
const bareGround = { village: 9, summit: 12, brook: 11, fields: 38, exit: 6, lake: 4 };
for (const wp of ALL_LANDMARKS) {
  if (space[wp.id]) reserve(wp,space[wp.id],bareGround[wp.id]);
  if (wp.id === 'village') for (let s=12; s<=35; s+=10) reserve(routePointByDist(s),10,6.5);
}
const utilities = [...WATER_SOURCES,...campSupplyList('roam'),...campSupplyList('trek'),
  ...STORY_NODES.filter(n => n.kind.startsWith('figure'))];
for (const point of utilities) reserve(point, 1.07,.77);
export function reserved(x, z, width = 0, ground = false) {
  const list = clearings.get(Math.floor(x/32)*4096+Math.floor(z/32));
  if (!list) return false;
  for (const c of list) {
    const radius = ground ? c.bare : c.radius;
    if (radius && (x-c.x)**2+(z-c.z)**2 < (width+radius)**2) return true;
  }
  return false;
}

// Short-range ambient shadow from the footprint of rocks, trees and roofs.
// Retain stamps in world cells. A single local atlas also grounds objects
// in the low preset, where the directional shadow map is disabled.
const stamps = new Map();
const atlasSize = 512, span = 80, cellSize = 16;
const shade = new Uint8Array(atlasSize*atlasSize);
export const shadeOrigin = new THREE.Vector3(Infinity, Infinity, span);
export const contactMap = new THREE.DataTexture(shade,atlasSize,atlasSize,THREE.RedFormat);
contactMap.minFilter = contactMap.magFilter = THREE.LinearFilter;

export function footprint(x, z, radius, weight = .75) {
  if (radius < .13) return;
  const key = Math.floor(x/cellSize)*4096 + Math.floor(z/cellSize);
  let list = stamps.get(key);
  if (!list) stamps.set(key,list=[]);
  list.push(x,z,Math.min(radius,7),weight*255);
}

export function focusShadows(center) {
  const col = Math.floor(center.x/cellSize), row = Math.floor(center.z/cellSize);
  const x0 = (col-2)*cellSize, z0 = (row-2)*cellSize;
  if (shadeOrigin.x === x0 && shadeOrigin.y === z0) return;
  shadeOrigin.set(x0,z0,span);
  shade.fill(0);
  const scale = atlasSize/span;
  for (let i=col-2; i<=col+2; i++) for (let j=row-2; j<=row+2; j++) {
    const cell = stamps.get(i*4096+j);
    if (!cell) continue;
    for (let p=0; p<cell.length; p+=4) {
      const a = (cell[p]-x0)*scale-.5, b = (cell[p+1]-z0)*scale-.5;
      const r = cell[p+2]*scale, opacity = cell[p+3];
      const first = Math.max(0,Math.ceil(a-r)), end = Math.min(atlasSize-1,Math.floor(a+r));
      for (let v=Math.max(0,Math.ceil(b-r)); v<=Math.min(atlasSize-1,b+r); v++) {
        const rowWeight = 1-(v-b)**2/(r*r);
        for (let u=first; u<=end; u++) {
          const q = rowWeight-(u-a)**2/(r*r);
          if (q<=0) continue;
          const k = v*atlasSize+u;
          shade[k] = Math.max(shade[k],opacity*q*q);
        }
      }
    }
  }
  contactMap.needsUpdate = true;
}
