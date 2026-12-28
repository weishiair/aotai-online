// Geometry shared by the outcrops, loose deposits and dry masonry. Width,
// height and depth are full dimensions in world units, including the footing.
import * as THREE from 'three';
import { heightAt, SUMMIT_FRAME, SUMMIT_Y } from '/shared/height.js';
import { headingAt } from '/shared/mountain.js';
import { footprint } from './habitat.js';

export function seededRand(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const up = new THREE.Vector3(0, 1, 0);
const east = new THREE.Vector3(1, 0, 0);

// Intersect the bed and side joints as half-spaces. Keep the cut faces
// planar, including at the top and bottom, so stones can be laid in courses.
function splitBlock(seed, shape) {
  const rand = seededRand(seed);
  const vertices = [];
  const planes = [];
  function cut(x, y, z, distance) {
    planes.push(new THREE.Plane(new THREE.Vector3(x, y, z), -distance).normalize());
  }
  if (shape === 'masonry') {
    for (const side of [-1, 1]) {
      cut(side, (rand()-.25)*.05, rand()*.12-.06, .5);
      cut(rand()*.12-.06, (rand()-.25)*.05, side, .5);
      cut((rand()-.5)*.054, side, (rand()-.5)*.054, .5);
      for (const end of [-1, 1]) cut(side, (rand()-.32)*.05, end, .835+rand()*.15);
    }
  } else if (shape === 'joint') {
    // Oblique fractures cut across the otherwise nearly parallel faces of
    // the standing rock. Preserve a broad base even on narrow vertical piers.
    const tilt = .29*rand()-.18, rake = .26*rand()-.21;
    for (const side of [-1,1]) {
      cut(side, .12*rand()-.05, (rand()-.5)*.37, .47);
      cut(.22*rand()-.13, .09*rand()-.03, side, .49);
      cut(side*tilt, side, side*rake, .49);
      for (const end of [-1,1]) {
        cut(side,.13*rand()-.06,end,.61+.23*rand());
        cut(end,side,.41*rand()-.25,.72+.17*rand());
        cut(.54*rand()-.3,side,end,.72+.23*rand());
      }
    }
  } else if (shape === 'ledge') {
    // Paired bedding surfaces with battered ends. The central bearing area
    // remains flat, even on a very thin flake at the top of a stack.
    const slope = .13*rand()-.065, strike = .22*rand()-.11;
    for (const side of [-1,1]) {
      cut(side*slope,side,side*strike,.49);
      cut(side,rand()*.2-.1,rand()*.21-.1,.5);
      cut(rand()*.24-.12,rand()*.17-.09,side,.5);
      for (const end of [-1,1]) {
        cut(side,rand()*.14-.07,end,.586+.253*rand());
        cut(side,end,rand()*.37-.21,.679+.235*rand());
        cut(rand()*.35-.19,end,side,.659+.235*rand());
      }
    }
  } else {
    // Broken slabs retain a longer bedding plane. Fins are cut from both
    // sides towards a crest displaced from the centre of the buried foot.
    const fin = shape === 'fin';
    const n = 5 + Math.floor(rand()*3);
    const lean = rand()*.8-.4, dip = rand()*.42-.21;
    const angle = rand()*Math.PI;
    for (let i=0; i<n; i++) {
      const a = angle + (i+rand()*.59)*2*Math.PI/n;
      const x = Math.cos(a), z = Math.sin(a);
      cut(x, lean*x + dip*z + rand()*.55 + (fin ? .16 : -.2), z, .32 + .26*rand());
    }
    cut(rand()*.55-.27,-1,rand()*.49-.25,.44);
    cut(rand()*.63-.24,1,rand()*.67-.25,fin ? .69 : .39);
    for (let i=0; i<4; i++) {
      const a = angle + (i+rand()*.49)*Math.PI/2;
      const x = Math.cos(a), z = Math.sin(a);
      cut(x, .64 + .45*rand() + .39*lean*x, z, (fin ? .31 : .365) + .25*rand());
      if (i%2) cut(x, -.88, z, .48+.17*rand());
    }
  }
  const cross = new THREE.Vector3();
  for (const [i, a] of planes.entries()) {
    for (let j = i + 1; j < planes.length; j++) {
      const b = planes[j];
      for (let k = j + 1; k < planes.length; k++) {
        const c = planes[k];
        cross.crossVectors(b.normal, c.normal);
        const det = a.normal.dot(cross);
        if (Math.abs(det) < 1e-6) continue;
        const v = cross.clone().multiplyScalar(-a.constant);
        v.addScaledVector(cross.crossVectors(c.normal, a.normal), -b.constant);
        v.addScaledVector(cross.crossVectors(a.normal, b.normal), -c.constant);
        v.divideScalar(det);
        if (planes.every(p => p.distanceToPoint(v) < 1e-5)) vertices.push(v);
      }
    }
  }
  const pos = [], colors = [], uv = [];
  for (const p of planes) {
    const face = vertices.filter(v => Math.abs(p.distanceToPoint(v)) < 1e-5);
    if (face.length < 3) continue;
    const n = p.normal;
    const e = new THREE.Vector3().crossVectors(n, Math.abs(n.y) > .88 ? east : up).normalize();
    const f = new THREE.Vector3().crossVectors(n, e);
    const center = face.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(face.length);
    function angle(v) {
      return Math.atan2(v.dot(f) - center.dot(f), v.dot(e) - center.dot(e));
    }
    face.sort((a, b) => angle(a) - angle(b));
    const brightness = (.86 + .29*rand()) * (n.y < -.12 ? .79 : 1);
    for (let i = 2; i < face.length; i++) {
      for (const v of [face[0], face[i - 1], face[i]]) {
        pos.push(v.x, v.y, v.z);
        const value = brightness * (.64 + .36*THREE.MathUtils.smoothstep(v.y, -.45, .29));
        colors.push(value, value, value);
        uv.push(v.dot(e), v.dot(f));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  geo.center();
  const size = geo.boundingBox.getSize(new THREE.Vector3());
  return geo.scale(1/size.x, 1/size.y, 1/size.z);
}

export const bed = [splitBlock(201, 'slab'), splitBlock(65, 'slab'), splitBlock(39, 'slab'), splitBlock(673, 'slab')];
export const fin = [splitBlock(29, 'fin'), splitBlock(93, 'fin'), splitBlock(154, 'fin')];
export const ledge = [splitBlock(16,'ledge'), splitBlock(37,'ledge'), splitBlock(179,'ledge')];
export const joint = [splitBlock(157, 'joint'), splitBlock(379, 'joint'), splitBlock(954, 'joint')];
export const ashlar = [splitBlock(20, 'masonry'), splitBlock(49, 'masonry')];
export const pebble = new THREE.IcosahedronGeometry(.52, 1);
const vertex = pebble.attributes.position;
const pebbleTint = [];
for (let i = 0; i < vertex.count; i++) {
  const x = vertex.getX(i), y = vertex.getY(i), z = vertex.getZ(i);
  const tone = .64 + .36*THREE.MathUtils.smoothstep(y,-.39,.3);
  pebbleTint.push(tone,tone,tone);
  vertex.setXYZ(i, x + .063*Math.sin(5*z + 3*y), y + .042*Math.cos(6*x), z + .05*Math.sin(6*y + x));
}
pebble.setAttribute('color',new THREE.Float32BufferAttribute(pebbleTint,3));
pebble.computeVertexNormals();
export const cube = new THREE.BoxGeometry();
const collisionOnly = new THREE.MeshBasicMaterial({ visible: false });
export const pole = new THREE.CylinderGeometry(.42, .5, 1, 7);
export const timber = new THREE.MeshStandardMaterial({ roughness: .91 });
export const mineral = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96 });
export const gravel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .97 });
export const stone = new THREE.Texture();
stone.colorSpace = THREE.SRGBColorSpace;
stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
stone.anisotropy = 4;

// Diffuse skylight reflected from the adjacent slope. Only the exposed
// mountains and their structures receive the extra bounce on clear days.
export function groundLight(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', `
    #include <lights_fragment_maps>
    float daylight = uSkyLight*(1.-uTempest*.72);
    irradiance += vec3(.52,.425,.317)*daylight;
  `);
}

// Under the lookout, green pockets follow the oblique cross-fractures in
// 11:34. Use one projection on the bare terrain and on the exposed slabs.
export const summitFissures = `
  vec2 summitLocal(vec3 p) {
    vec2 d = p.xz - vec2(${SUMMIT_FRAME.x.toFixed(3)}, ${SUMMIT_FRAME.z.toFixed(3)});
    vec2 forward = vec2(${Math.sin(SUMMIT_FRAME.yaw).toFixed(5)}, ${Math.cos(SUMMIT_FRAME.yaw).toFixed(5)});
    return vec2(dot(d,vec2(forward.y,-forward.x)),dot(d,forward));
  }
  vec3 weatheredFace(vec3 stone, vec3 p, float incline) {
    vec2 uv = summitLocal(p);
    float wall = (1.-smoothstep(18.,33.,length(uv))) * smoothstep(.21,.64,incline);
    float dy = p.y-${SUMMIT_Y.toFixed(3)};
    float parapet = -2.2*smoothstep(-7.86,-.6,uv.y);
    wall *= 1.-smoothstep(parapet-1.14,parapet-.06,dy);
    if (wall <= 0.) return stone;
    // Two crossing sets of joints. Use separate projections so neither
    // one streaks horizontally on the convex shoulder under the approach.
    vec2 along = vec2(.67*uv.x-.82*uv.y-.37*dy,dy-.21*uv.x+.19*uv.y);
    vec2 across = vec2(uv.x+.27*uv.y+.14*dy,dy+.24*uv.x-.37*uv.y);
    vec4 scale = texture2D(uField,(along+.31*across)*.53);
    vec4 cut = texture2D(uField,across*vec2(.047,.053)+.016*scale.gr);
    vec4 run = texture2D(uField,along*vec2(.072,.024)+.031*cut.gr);
    float fissure = min(cut.b+.34*(scale.g-.53),run.b+.19*(scale.r-.56));
    float shade = 1.-smoothstep(.012,.161,fissure);
    float turf = smoothstep(.574,.744,.44*run.r+.35*scale.r+.33*cut.g+.14*shade-.13*run.b);
    vec3 tint = stone * vec3(1.08,1.02,.92)*(.48+.69*scale.g+.18*cut.a) * (1.-.61*shade);
    vec3 moss = tint*vec3(.29,.392,.078) + vec3(.016,.022,.002)*cut.g;
    return mix(stone,mix(tint,moss,turf),wall);
  }
`;

// world.js adds the common weather pass after material-specific shading.
// Project the same granite grain through every fragment of a joint family.
function granite(shader) {
  groundLight(shader);
  shader.uniforms.uRock = { value: stone };
  shader.fragmentShader = summitFissures + 'uniform sampler2D uRock;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
    #include <color_fragment>
    vec3 p = vAlpine;
    vec3 face = normalize(cross(dFdx(p), dFdy(p)));
    vec3 side = abs(face);
    vec2 uv = side.y > max(side.x, side.z) ? p.xz : (side.x > side.z ? p.zy : p.xy);
    uv = mat2(.88,-.475,.475,.88)*uv;
    vec4 weathering = texture2D(uField,uv*vec2(.083,.216));
    vec4 scales = texture2D(uField, uv*.58 + weathering.rg*.054);
    float mica = texture2D(uRock, uv*.22 + .017*weathering.rg).g;
    float quartz = texture2D(uRock, uv*1.26).g;
    float joint = 1. - smoothstep(.009, .091, weathering.b + .124*(scales.g-.5));
    float patina = smoothstep(.51,.71,.55*scales.r + .31*weathering.g + .14*scales.g);
    vec3 colour = diffuseColor.rgb;
    colour *= clamp(.33 + mica*1.09 + quartz*.81 + .87*(scales.g-.5),.27,1.82);
    colour *= 1. - .33*joint - .12*(1.-smoothstep(.03,.18,scales.b));
    colour = mix(colour,colour*vec3(1.06,1.1,.77),patina);
    // On a steep cliff damp seams follow the downhill diagonal. Moss
    // clings in discontinuous pockets beside them, leaving the faces dry.
    if (face.y<.87 && p.y>133.) {
      vec2 scar = vec2(p.x-.56*p.z,p.y-.31*p.z+.17*p.x);
      vec4 seam = texture2D(uField,scar*vec2(.076,.16)+.17*weathering.gr);
      vec4 patches = texture2D(uField,scar*vec2(.33,.53)+seam.rg*.26);
      float split = 1.-smoothstep(.012,.11,seam.b+.29*(scales.g-.48));
      float moss = smoothstep(.49,.69,.66*seam.g+.48*patches.r-.17*weathering.r - .38*seam.b);
      float steep = 1.-smoothstep(.47,.87,face.y);
      colour *= (1.-.49*split*steep)*(.76+.51*patches.g);
      colour = mix(colour,colour*vec3(.29,.44,.099),moss*steep*.93);
    }
    colour = weatheredFace(colour, p, 1.-side.y);
    float frost = uSnowCover * smoothstep(95.,171.,p.y) * smoothstep(.42,.83,face.y+.42*(scales.r-.5));
    diffuseColor.rgb = mix(colour,vec3(.81,.86,.91)*(.72+.36*scales.r),frost);
  `);
}
mineral.onBeforeCompile = gravel.onBeforeCompile = granite;
timber.onBeforeCompile = shader => {
  groundLight(shader);
  shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
    #include <color_fragment>
    vec2 grain = vec2(vAlpine.x + .71*vAlpine.z, vAlpine.y);
    vec4 wood = texture2D(uField, grain*vec2(.48,2.1));
    float wear = texture2D(uField,grain*.28).g;
    diffuseColor.rgb *= .72 + .39*wood.g + .25*wear;
    vec3 face = normalize(cross(dFdx(vAlpine),dFdy(vAlpine)));
    float frost = uSnowCover * smoothstep(99.,165.,vAlpine.y) * smoothstep(.64,.95,face.y);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.73,.79,.86),frost*(.4+.41*wear));
  `);
};

// Batch by geometry, material and cell. Camera range and thinning operate on
// a cell at a time. Collision batches use the very same instance transforms.
export class Batches {
  constructor(cellSize = 0) {
    this.cellSize = cellSize;
    this.items = new Map();
    this.matrix = new THREE.Matrix4();
    this.tint = new THREE.Color();
    this.position = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.rotation = new THREE.Euler(0, 0, 0, 'YXZ');
    this.quaternion = new THREE.Quaternion();
  }
  place(geo, mat, color, x, y, z, w, h, d, yaw = 0, pitch = 0, roll = 0) {
    this.quaternion.setFromEuler(this.rotation.set(pitch, yaw, roll));
    this.add(geo, mat, color, x, y, z, w, h, d, this.quaternion);
  }
  add(geo, mat, color, x, y, z, w, h, d, q) {
    const cell = this.cellSize ? Math.floor(x/this.cellSize)*65536 + Math.floor(z/this.cellSize) : 0;
    const key = cell + ':' + geo.id + ':' + mat.id;
    let batch = this.items.get(key);
    if (!batch) {
      batch = { geo, mat, matrices: [], colors: [] };
      this.items.set(key, batch);
    }
    this.matrix.compose(this.position.set(x, y, z), q, this.scale.set(w, h, d));
    this.matrix.toArray(batch.matrices, batch.matrices.length);
    this.tint.set(color).toArray(batch.colors, batch.colors.length);
  }
  finish(group = new THREE.Group(), { range, solid = false, shadows = true } = {}) {
    for (const { geo, mat, matrices, colors } of this.items.values()) {
      const mesh = new THREE.InstancedMesh(geo, mat, colors.length/3);
      mesh.instanceMatrix.array.set(matrices);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(colors), 3);
      mesh.userData.solidRock = solid;
      mesh.userData.range = range;
      mesh.receiveShadow = true;
      mesh.castShadow = shadows;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    this.items.clear();
    return group;
  }
}

// Place a structure in a local metric frame. Its local +Z faces the observer.
export class Site {
  constructor(parent, center, yaw = headingAt(center.s)) {
    const { x, z, y = heightAt(x, z) } = center;
    this.group = new THREE.Group();
    this.group.position.set(x, y, z);
    this.group.rotation.y = yaw;
    parent.add(this.group);
    this.batch = new Batches();
    this.solids = new Batches();
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
    this.rand = seededRand(Math.round(x*1061 + z*1987));
  }
  point(u, v) {
    const { x, z } = this.group.position;
    return { x: x + this.c*u + this.s*v, z: z - this.s*u + this.c*v };
  }
  floor(u, v) {
    const p = this.point(u, v);
    return heightAt(p.x, p.z) - this.group.position.y;
  }
  shadow(x,z,radius,weight) {
    const p = this.point(x,z);
    footprint(p.x,p.z,radius,weight);
  }
  box(color, x, y, z, w, h, d, yaw, pitch, roll) {
    this.batch.place(cube, timber, color, x, y, z, w, h, d, yaw, pitch, roll);
  }
  // The load-bearing core of compound objects (plank walls, bridge rails,
  // dry stone walls). Keep the passage at doors and the gaps in ruins open.
  barrier(x, y, z, w, h, d, yaw = 0, pitch = 0) {
    this.solids.place(cube, collisionOnly, 0xffffff, x, y, z, w, h, d, yaw, pitch);
  }
  beam(color, a, b, width, depth = 0, solid = false) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const mid = from.clone().lerp(to, .5);
    const length = from.distanceTo(to);
    const q = new THREE.Quaternion().setFromUnitVectors(up, to.sub(from).normalize());
    const shape = depth ? cube : pole;
    this.batch.add(shape, timber, color, mid.x, mid.y, mid.z, width, length + width*.18, depth || width, q);
    if (solid) this.solids.add(shape, collisionOnly, 0xffffff, mid.x, mid.y, mid.z, width, length, depth || width, q);
  }
  rock(shape, color, x, y, z, w, h, d, yaw = 0, pitch = 0, roll = 0, solid = false) {
    const batch = solid ? this.solids : this.batch;
    const geo = shape[Math.floor(this.rand()*shape.length)];
    if (w>.14 && y<=this.floor(x,z)+.61*h) this.shadow(x,z,.72*Math.hypot(w,d));
    batch.place(geo, solid ? mineral : gravel, color, x, y, z, w, h, d, yaw, pitch, roll);
  }
  finish() {
    this.batch.finish(this.group);
    this.solids.finish(this.group, { solid: true });
  }
}

export function offset(wp, side, ahead = 0) {
  const a = headingAt(wp.s), c = Math.cos(a), s = Math.sin(a);
  return { x: wp.x + side*c + ahead*s, z: wp.z - side*s + ahead*c };
}

export function facingPath(group, wp, side, ahead = 0, angle = 0) {
  const center = offset(wp, side, ahead);
  return new Site(group, center, headingAt(wp.s) - Math.sign(side)*Math.PI/2 + angle);
}

export const graniteColors = [0xb9b3a8, 0xafa99e, 0x978d80, 0xc3bbac, 0x9f9c94, 0x8a8277];
export function rockColor(rand) {
  return graniteColors[Math.floor(rand()*graniteColors.length)];
}

// Dry wall with an irregular but level joint between successive courses.
export function wall(site, x, z, length, height, depth, yaw = 0, bottom = 0, broken = 0) {
  const { rand } = site;
  const count = Math.max(2, Math.round(height/.105));
  const lift = height/count;
  for (let row = 0; row < count; row++) {
    const y = bottom + (row + .5)*lift;
    for (let at = 0; at < length - .015;) {
      let width = Math.min(length - at, lift*(1.45 + rand()*2.8));
      if (length - at - width < .08) width = length - at;
      const center = at + .5*width - length/2;
      at += width;
      if (broken && row >= count - broken*(.45 + .34*Math.sin(5*center + x + z) + .4*rand())) continue;
      const u = x + Math.cos(yaw)*center, v = z - Math.sin(yaw)*center;
      const stone = broken && rand()<.6 ? ledge : ashlar;
      site.rock(stone, rockColor(rand), u, y, v, width*1.06, lift*1.17, depth*(.91 + .21*rand()),
        yaw + (rand()-.5)*.17, .064*rand(), .086*(rand()-.5));
    }
  }
}

export function solarPanel(site, x, y, z, w, h, pitch) {
  site.box(0xbabfc1, x, y, z, w, h, .035, 0, pitch);
  const c = Math.cos(pitch), s = Math.sin(pitch);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 8; j++) {
    const v = (j-3.5)*h*.116;
    site.box((i+j)%4 ? 0x273745 : 0x314257, x + (i-2)*w*.188, y + v*c - .022*s,
      z + v*s + .022*c, w*.178, h*.108, .009, 0, pitch);
  }
}

export function strip(site, [x, y, z], width, length, color, wind = .5) {
  // Tie the strip at the narrow end, then bend and fray the free corners.
  const geo = new THREE.PlaneGeometry(1, 1, 2, 7);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = Math.floor(i/3)/7, across = (i%3-1)*.5;
    const q = t*length;
    pos.setXYZ(i, width*across*(.39 + .61*t) + wind*q,
      -q*(1 - .7*Math.abs(wind)) + .018*Math.sin(6*t + across),
      q*(.14*Math.sin(8*t) + .27) + .01*across);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: .92 }));
  mesh.position.set(x, y, z);
  site.group.add(mesh);
}

export function lettering(site, text, x, y, z, w, h, ink, background = '', vertical = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(1024, Math.round(512*w/Math.max(w,h)) * 2);
  canvas.height = Math.min(1024, Math.round(512*h/Math.max(w,h)) * 2);
  const ctx = canvas.getContext('2d');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const chars = [...text], rows = vertical ? chars : [text];
  const cell = canvas.height / rows.length;
  const size = .88 * Math.min(cell, canvas.width/(vertical ? 1 : chars.length));
  ctx.font = 'bold ' + size + 'px "STKaiti", "Kaiti SC", "KaiTi", serif';
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  rows.forEach((row, i) => ctx.fillText(row, canvas.width/2, (i + .52)*cell));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, alphaTest: .32 }));
  mesh.position.set(x, y, z);
  site.group.add(mesh);
  return mesh;
}
