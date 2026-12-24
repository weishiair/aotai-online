import { buildSettlements } from './settlements.js';
import {weatherSurface} from './alpine.js';
import {project} from '/shared/progress.js';
// 地形与地貌建模（v0.6 精修版）：真实 DEM 高度场 + 多尺度花岗岩纹理
// 地标专属建模（白起庙石台 / 鳌山导航架 / 药王庙巨石龛 / 雷公庙遗址 / 万仙阵尼玛堆 /
// 拔仙台石碑经幡 / 大爷海冰斗湖与栈台）
// 穹顶抗风帐篷 / 4层冷杉与太白红杉林 / 削切棱角花岗岩石海 / 红布条玛尼堆
import * as THREE from 'three';
import { landscape } from './tiles.js';
import { groundY, waterY } from './relief.js';
import { heightAt, shoreRadius, LAKE_CENTER } from '/shared/height.js';
import { WAYPOINTS, ROUTE_SAMPLES, WORLD_W, WORLD_D, ALT_SCALE, byId, branches, trails, ROUTE_LENGTH, routePointByDist } from '/shared/mountain.js';
import { tentFabric } from './fabric.js';
import { makeTextSprite } from './sprites.js';

const LAKE_WP = WAYPOINTS.find(w => w.kind === 'lake');
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------------- 确定性伪随机（固定种子，多人看到的植被/碎石分布一致） ----------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seededRand(seed) { return mulberry32(seed); }

// ---------------- 噪声 ----------------
function hash2(i, j) {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct = 4) {
  let s = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(x * freq, y * freq); norm += amp; amp *= 0.5; freq *= 2.03; }
  return (s / norm) * 2 - 1;
}
// One texel spans the same distance in both axes. Include both variants
// and allow a clear rim so ClampToEdge cannot paint the whole mountainside.
const maskW = 4096, maskH = 2048;
const bounds = trails.flat().reduce((a,[x,,z]) =>
  [Math.min(a[0],x),Math.min(a[1],z),Math.max(a[2],x),Math.max(a[3],z)],
  [Infinity,Infinity,-Infinity,-Infinity]);
const xOrigin = Math.floor(bounds[0]-20), zOrigin = Math.floor(bounds[1]-20);
const px = Math.max((bounds[2]+20-xOrigin)/maskW,(bounds[3]+20-zOrigin)/maskH);
function trailMask() {
  const width=maskW, height=maskH;
  const data = new Uint8Array(width * height);
  for(const line of trails)for(let i=1;i<line.length;i++){
    const [x,,z]=line[i-1],[bx,,bz]=line[i];
    const dx = bx - x, dz = bz - z;
    const r = 2.1 + 0.3 * Math.sin(i * 0.86);
    const left = Math.floor((Math.min(x, bx) - xOrigin - r) / px);
    const top = Math.floor((Math.min(z, bz) - zOrigin - r) / px);
    for (let row = top; row * px < Math.max(z, bz) - zOrigin + r; row++) {
      for (let col = left; col * px < Math.max(x, bx) - xOrigin + r; col++) {
        const u = (col + 0.5) * px + xOrigin - x, v = (row + 0.5) * px + zOrigin - z;
        const t = THREE.MathUtils.clamp((u * dx + v * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(u - dx * t, v - dz * t);
        const j = row * width + col;
        data[j] = Math.max(data[j], 255 * (1 - smoothstep(0.42, r, d)));
      }
    }
  }
  const mask = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  mask.magFilter = THREE.LinearFilter;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.generateMipmaps = true;
  mask.needsUpdate = true;
  return mask;
}

const stone = new THREE.TextureLoader().load('/art/granite.jpg');
stone.colorSpace = THREE.SRGBColorSpace;
stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
stone.anisotropy = 4;

function mountainMaterial() {
  const mask = trailMask();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.94 });
  mat.userData.feet = new THREE.Vector3();
  mat.onBeforeCompile = shader => {
    shader.uniforms.uStone = { value: stone };
    shader.uniforms.uPath = { value: mask };
    shader.uniforms.uFeet = { value: mat.userData.feet };
    shader.vertexShader = 'varying vec3 terrainPos, faceNorm; varying float cliff;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n terrainPos = position; faceNorm=normal; cliff=1.-normal.y;'
    );
    shader.fragmentShader = `
      varying vec3 terrainPos, faceNorm; varying float cliff;
      uniform sampler2D uStone, uPath;
      uniform vec3 uFeet;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 ground = terrainPos.xz;
      vec2 mapUV = (ground-vec2(${xOrigin}.0,${zOrigin}.0))/vec2(${maskW*px},${maskH*px});
      float path = texture2D(uPath,mapUV).r;
      float altitude=terrainPos.y*8.+2000.;
      float range=length(terrainPos-cameraPosition);
      float nearDetail=1.-smoothstep(12.,72.,range);
      vec3 face=normalize(faceNorm);
      vec3 weight=face*face; weight*=weight; weight/=max(.0001,weight.x+weight.y+weight.z);
      vec4 valley=reliefAt(terrainPos);
      vec2 drift=texture2D(uField,ground*.00087).rg-.5;
      vec4 region=texture2D(uField,ground*.0043+drift*.19);
      vec3 uv=terrainPos*.059+vec3(region.r,region.g,region.r)*.068;
      vec3 rockUVW=vec3(uv.x+.19*uv.z,uv.y+.21*uv.x-.085*uv.z,uv.z-.28*uv.x);
      vec4 strata=texture2D(uField,rockUVW.xz);
      vec4 seams=strata;
      float mineral=texture2D(uStone,uv.xz).g;
      if(uDetail>.5){
        seams=weight.x*texture2D(uField,rockUVW.zy)+weight.z*texture2D(uField,rockUVW.xy)+weight.y*strata;
        mineral=weight.x*texture2D(uStone,uv.zy).g+weight.z*texture2D(uStone,uv.xy).g+weight.y*mineral;
      }
      vec4 gravel=texture2D(uField,mat2(.84,.54,-.54,.84)*ground*.41);
      float grain=texture2D(uStone,ground*.35).g;
      float spots=region.r*.51+seams.g*.29+strata.r*.2;
      float localAlt=altitude+(region.g-.5)*260.+(spots-.5)*200.+70.*face.z;
      float exposure=smoothstep(.047,.233,cliff+(seams.r-.5)*.13);
      float cliffMix=max(exposure,smoothstep(3170.,3400.,localAlt));
      float crack=1.-smoothstep(.017,.13,seams.b);
      float line=1.-smoothstep(.05,.25,gravel.b);
      float moss=smoothstep(.43,.61,spots+.12*(valley.a-.5))*(1.-smoothstep(3070.,3520.,localAlt));
      float trail=smoothstep(.12,.79,path+(gravel.g-.5)*.30+(strata.g-.5)*.22);
      vec3 woods=mix(vec3(.017,.045,.032),vec3(.12,.177,.064),smoothstep(.29,.72,spots));
      vec3 meadow=mix(vec3(.115,.123,.038),vec3(.45,.244,.052),smoothstep(.23,.68,region.g*.57+strata.r*.43));
      vec3 soil=mix(woods,meadow,smoothstep(2390.,3110.,localAlt));
      vec3 granite=mix(vec3(.084,.101,.123),vec3(.44,.391,.316),smoothstep(.17,.78,region.r*.43+seams.g*.32+seams.a*.25));
      granite=mix(granite,vec3(.122,.141,.061),moss*.55);
      granite*=mix(1.,.67+.56*seams.a,nearDetail);
      granite*=1.-crack*(.17+.26*nearDetail);
      soil=mix(soil,granite,cliffMix);
      float driftSnow=(region.g-.5)*115.+(seams.r-.5)*230.+(gravel.r-.5)*46.;
      float scree=1.-smoothstep(92.,275.,length((ground-vec2(547.,1031.))*vec2(.79,1.)));
      float meadowShelf=1.-smoothstep(89.,251.,length(ground-vec2(1350.,870.)));
      float snow=smoothstep(3330.,3560.,altitude-156.*scree-136.*meadowShelf-146.*face.z+driftSnow+90.*(valley.a-.5))
           *(1.-smoothstep(.115,.33,cliff+(seams.g-.5)*.2));
      vec3 ice=mix(vec3(.55,.67,.812),vec3(.93,.937,.927),smoothstep(.2,.68,seams.g*.4+region.g*.6));
      soil=mix(soil,meadow,meadowShelf*.59*(1.-cliff));
      soil=mix(soil,ice,snow);
      vec3 ochre=mix(vec3(.41,.235,.094),vec3(.285,.23,.17),smoothstep(2510.,3340.,altitude));
      ochre=mix(ochre,vec3(.42,.425,.425),snow*.74);
      float rubble=mix(.6*grain+.4*gravel.a,mineral,cliffMix*(1.-trail));
      vec3 base=mix(soil,ochre,trail);
      float occlusion=clamp(1.14-(valley.a-.44)*.64-valley.b*.28,.63,1.25);
      float fadeRock=1.-snow*(1.-trail)*.69;
      float contrast=(mineral-.39)*1.17+(rubble-.43)*.96*nearDetail+(region.g-.5)*.58;
      float pebbles=(.19-line)*.225*nearDetail*(1.-exposure);
      base*=occlusion*clamp(1.+fadeRock*(contrast+pebbles),.42,1.65);
      float rockBump=(mineral*.014+grain*.001+(seams.a*.009-crack*.014)*cliffMix
            +(gravel.a*.0013-line*.001)*(1.-cliffMix*.78))*nearDetail*fadeRock*step(.5,uDetail);
      vec3 delta=terrainPos-uFeet;
      diffuseColor.rgb=base*(1.-.72*exp(-dot(delta,delta)*3.85));
    `);
    weatherSurface(shader,true);
  };
  return mat;
}

// ---------------- 削切棱角花岗岩几何体（告别规整十二面体） ----------------
export function rollingGranite() {
  return new THREE.InstancedMesh(makeSculptedRockGeo(786,.88,1),
    new THREE.MeshStandardMaterial({map:stone, color:0xe2d5cc,roughness:.96,flatShading:true}),32);
}
function makeSculptedRockGeo(seed, squashY = 0.85, detail = 1) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  const rand = seededRand(seed);
  // 生成 6 组随机削切平面方向，模拟真实花岗岩冰川节理裂面
  const planes = [];
  for (let i = 0; i < 6; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    planes.push([
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
      0.58 + rand() * 0.36,
    ]);
  }
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // 沿随机节理面削平，产生自然硬朗岩面
    for (const pl of planes) {
      const d = v.x * pl[0] + v.y * pl[1] + v.z * pl[2];
      if (d > pl[3]) {
        const push = (d - pl[3]) * 0.72;
        v.x -= pl[0] * push; v.y -= pl[1] * push; v.z -= pl[2] * push;
      }
    }
    const n = fbm(v.x * 2.1 + seed * 0.1, v.z * 2.1 + v.y * 1.7, 2);
    v.multiplyScalar(0.92 + n * 0.16);
    v.y *= squashY;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildTerrain() {
  return landscape(mountainMaterial());
}

export function buildTrailMarkers() {
  const group = new THREE.Group();
  const HALF_W = 1.65;
  // 沿路边每 34 单位立一根秦岭户外路标木桩 + 醒目橙红丝带（雾天/夜行/雪坡绝不丢路，仅 2 DrawCall）
  const markerDists = [];
  for (let s = 20; s < ROUTE_LENGTH - 12; s += 28) markerDists.push({s,line:ROUTE_SAMPLES});
  for (const {start,end,line} of branches) for(let s=start+12;s<end-10;s+=22) markerDists.push({s,line});
  const stakeGeo = new THREE.CylinderGeometry(0.055, 0.075, 1.55, 6);
  const stakeMat = new THREE.MeshStandardMaterial({ color: 0x5c4734, roughness: 0.94 });
  const ribbonGeo = new THREE.PlaneGeometry(.78,.155,10,1);
  ribbonGeo.translate(.39,0,0);
  const ribbonMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0x221b13, emissiveIntensity: 0.26, roughness: 0.72, side: THREE.DoubleSide,
  });
  const stakes = new THREE.InstancedMesh(stakeGeo, stakeMat, markerDists.length);
  const flags = new THREE.InstancedMesh(ribbonGeo, ribbonMat, markerDists.length);
  const m = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1);
  const eul = new THREE.Euler();
  for (let i = 0; i < markerDists.length; i++) {
    const { s, line } = markerDists[i];
    const p = routePointByDist(s,line);
    const pNext = routePointByDist(s+2,line);
    flags.setColorAt(i, new THREE.Color(line===ROUTE_SAMPLES ? 0xff4828 : 0x3ac9ff));
    let tx = pNext.x - p.x, tz = pNext.z - p.z;
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const side = (i % 2 === 0 ? 1 : -1);
    const mx = p.x + (-tz) * side * (HALF_W + 0.65);
    const mz = p.z + tx * side * (HALF_W + 0.65);
    const my = groundY(mx, mz);
    pos.set(mx, my + 0.68, mz);
    eul.set(0.04 * side, Math.atan2(tx, tz), -0.05 * side);
    q.setFromEuler(eul);
    m.compose(pos, q, sc);
    stakes.setMatrixAt(i, m);

    pos.set(mx, my + 1.28, mz);
    eul.set(0.18, Math.atan2(tx, tz) + 0.45 * side, -0.22);
    q.setFromEuler(eul);
    m.compose(pos, q, sc);
    flags.setMatrixAt(i, m);
  }
  stakes.instanceMatrix.needsUpdate = true;
  flags.instanceMatrix.needsUpdate = true;
  stakes.castShadow = true;
  stakes.frustumCulled = false;
  flags.frustumCulled = false;
  group.add(stakes, flags);
  return { group, ribbonGeo };
}

// ---------------- 地标专属建筑模型 ----------------
// 造型参考公开游记照片，仅作比例与材质对照；游戏内全部由程序化几何与 CanvasTexture 重建。
const PRAYER_COLORS = [0x2f73ad, 0xe4e0d4, 0xbd3729, 0x3f8450, 0xd6b13f]; // 蓝白红绿黄（略褪色）
const EARTH_CLOTH = [0xb23e2b, 0xc9a947, 0x3f6f9c, 0x4a7d4b, 0xd2cbb8];

// 地标局部坐标系：+z 朝向步道。每件物体按实际世界地形取样，坡地上不悬空；
// 靠近步道的散石由调用方按 routeDist 剔除，保证主路畅通。
function siteFrame(ox, oz, rot) {
  const baseY = groundY(ox, oz), c = Math.cos(rot), s = Math.sin(rot);
  return {
    ox, oz, rot, baseY,
    groundAt: (lx, lz) => groundY(ox + lx * c + lz * s, oz - lx * s + lz * c) - baseY,
    routeDist: (lx, lz) => routeDistance(ox + lx * c + lz * s, oz - lx * s + lz * c),
  };
}
function placeSite(wp, offset, ahead = 6, lookBack = 0) {
  const along = routePointByDist(Math.min(ROUTE_LENGTH, wp.s + ahead));
  let tx = along.x - wp.x, tz = along.z - wp.z;
  const len = Math.hypot(tx, tz) || 1;
  tx /= len; tz /= len;
  const ox = wp.x - tz * offset, oz = wp.z + tx * offset;
  // lookBack > 0 时正面偏向来路，行进中即可看清龛口、石门与碑文。
  const look = lookBack ? routePointByDist(Math.max(0, wp.s - lookBack)) : wp;
  return siteFrame(ox, oz, Math.atan2(look.x - ox, look.z - oz));
}

let _landmarkKit = null;
function landmarkKit() {
  if (_landmarkKit) return _landmarkKit;
  const unitRock = (seed, squash, detail) => {
    const geo = makeSculptedRockGeo(seed, squash, detail);
    geo.computeBoundingBox();
    const b = geo.boundingBox, size = b.getSize(new THREE.Vector3()), mid = b.getCenter(new THREE.Vector3());
    geo.translate(-mid.x, -mid.y, -mid.z);
    geo.scale(1 / (size.x || 1), 1 / (size.y || 1), 1 / (size.z || 1));
    geo.computeVertexNormals();
    return geo;
  };
  _landmarkKit = {
    boulder: unitRock(1101, 0.86, 1),
    slab: unitRock(1102, 0.36, 1),
    pebble: unitRock(1103, 0.62, 0),
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
    band: new THREE.CylinderGeometry(0.5, 0.53, 1, 10, 1, true),
    plane: new THREE.PlaneGeometry(1, 1),
    rockMat: new THREE.MeshStandardMaterial({ map: stone, roughness: 0.95, flatShading: true }),
    clothMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, side: THREE.DoubleSide }),
    woodMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
    steelMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.52, metalness: 0.5 }),
    slateMat: new THREE.MeshStandardMaterial({ map: stone, roughness: 0.93, flatShading: true }),
    darkMat: new THREE.MeshStandardMaterial({ color: 0x14171b, roughness: 1 }),
    solarMat: new THREE.MeshStandardMaterial({ color: 0x22384b, roughness: 0.32, metalness: 0.35 }),
    steleMat: new THREE.MeshStandardMaterial({ map: stone, color: 0xd2d0ca, roughness: 0.96, flatShading: true }),
  };
  return _landmarkKit;
}

function instancedFromItems(geo, mat, items, castShadow = true) {
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const e = new THREE.Euler(), c = new THREE.Color();
  items.forEach((it, i) => {
    p.set(it.x, it.y, it.z);
    s.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
    if (it.q) q.copy(it.q);
    else { e.set(it.rx || 0, it.ry || 0, it.rz || 0, 'YXZ'); q.setFromEuler(e); }
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
    if (it.color !== undefined) inst.setColorAt(i, c.set(it.color));
    else inst.setColorAt(i, c.setHSL(...(it.hsl || [0.09, 0.03, 0.62])));
  });
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = castShadow;
  inst.userData.noShadow = !castShadow;
  return inst;
}

const _beamUp = new THREE.Vector3(0, 1, 0), _beamDir = new THREE.Vector3();
function beamItem(a, b, thick, color) {
  _beamDir.subVectors(b, a);
  const len = _beamDir.length() || 0.001;
  return {
    x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2,
    sx: thick, sy: len, sz: thick, color,
    q: new THREE.Quaternion().setFromUnitVectors(_beamUp, _beamDir.normalize()),
  };
}

// 粗粝不规则花岗岩石碑：顶部两肩残损，正面保持平整以贴合红漆字。
function makeRoughSteleGeo(seed, w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d, 3, 6, 2);
  const pos = geo.attributes.position, rand = seededRand(seed);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const up = (y + h / 2) / h;
    const front = z > d * 0.2;
    const side = Math.abs(x) > w * 0.42;
    x *= 1 - 0.1 * up;
    if (up > 0.9) {
      const shoulder = Math.max(0, Math.abs(x) / (w * 0.5) - 0.25);
      y -= shoulder * h * (0.08 + rand() * 0.1) + rand() * h * 0.02;
    }
    if (front) {
      z += (rand() - 0.5) * d * 0.06;
      if (side) x += (rand() - 0.5) * w * 0.08;
    } else {
      x += (rand() - 0.5) * w * 0.1;
      z += (rand() - 0.5) * d * 0.3;
    }
    if (side) z += (rand() - 0.5) * d * 0.2;
    if (up < 0.15) { x *= 1.05; z *= 1.04; }
    pos.setXYZ(i, x, y + h / 2, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// 竖排红漆碑文（透明底，alphaTest 裁切；磨损处透出石面）。
function makeRedInscriptionMaterial(text, planeHeight, { color = '#a8291b', cell = 232 } = {}) {
  const chars = [...text], pad = 26;
  const canvas = document.createElement('canvas');
  canvas.width = cell;
  canvas.height = cell * chars.length + pad * 2;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(cell * 0.78)}px "Songti SC", "STSong", "SimSun", serif`;
  const rand = seededRand(20261200 + chars.length * 31 + cell);
  chars.forEach((ch, i) => {
    const cy = pad + cell * (i + 0.5);
    ctx.fillStyle = color;
    ctx.fillText(ch, cell * 0.5, cy);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (let j = 0; j < 18; j++) {
      const x = cell * (0.2 + rand() * 0.6), y = cy + (rand() - 0.5) * cell * 0.6;
      const r = 2 + rand() * 7;
      ctx.fillStyle = `rgba(0,0,0,${0.35 + rand() * 0.45})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r * (0.5 + rand()), r * (0.35 + rand() * 0.6), rand() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({
    map, transparent: true, alphaTest: 0.18, roughness: 0.92,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  return { material, width: planeHeight * canvas.width / canvas.height, height: planeHeight };
}

function addSmallStele(g, frame, k, lx, lz, text, w, h, d, yaw, planeH) {
  const mesh = new THREE.Mesh(makeRoughSteleGeo(20261215 + Math.round(lx * 17 + lz * 13), w, h, d), k.steleMat);
  mesh.position.set(lx, frame.groundAt(lx, lz) - 0.04, lz);
  mesh.rotation.set(0.04, yaw, -0.03);
  const ink = makeRedInscriptionMaterial(text, planeH, { cell: 196 });
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(ink.width, ink.height), ink.material);
  letters.position.set(0, h * 0.55, d * 0.5 + 0.022);
  mesh.add(letters);
  g.add(mesh);
}

// 1) 高山穹顶抗风帐篷（带外撑交叉弧杆、门厅拉链门、地垫、夜间暖内光）
const DOME_GEO = new THREE.SphereGeometry(1.72, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
DOME_GEO.scale(1.04, 0.88, 1.32);
const POLE_ARCH_GEO = new THREE.TorusGeometry(1.75, 0.042, 5, 18, Math.PI);
POLE_ARCH_GEO.scale(1.06, 0.90, 1.0);
const TENT_PAD_GEO = new THREE.CylinderGeometry(1.8, 2.02, 1.3, 14).scale(1,1,1.24);
const POLE_DARK_MAT = new THREE.MeshStandardMaterial({ color: 0x22272e, roughness: 0.55, metalness: 0.35 });
const TENT_PAD_MAT = new THREE.MeshStandardMaterial({ map: stone, color: 0x807660, roughness: 0.98 });

function makeAlpineDomeTent(colorHex, glowMatsOut) {
  const g = new THREE.Group();
  const pad = new THREE.Mesh(TENT_PAD_GEO, TENT_PAD_MAT);
  pad.position.y = -0.63;
  g.add(pad);
  const bodyMat = tentFabric(colorHex);
  if (glowMatsOut) glowMatsOut.push(bodyMat);
  const dome = new THREE.Mesh(DOME_GEO, bodyMat);
  dome.position.y = 0.06;
  g.add(dome);
  // 两根交叉碳纤外帐弧杆
  for (const ry of [0.62, -0.62]) {
    const arch = new THREE.Mesh(POLE_ARCH_GEO, POLE_DARK_MAT);
    arch.position.y = 0.08;
    arch.rotation.y = ry;
    g.add(arch);
  }
  return g;
}

// 2) 鳌山导航站（3328m）：细长银灰四脚钢桁架塔 + 顶部小平台与细桅杆
function makeNavTower(frame) {
  const k = landmarkKit(), g = new THREE.Group();
  const beams = [], concrete = [];
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  const levels = [0, 2.5, 5, 7.5, 10];
  const halfAt = y => 1.5 + (0.62 - 1.5) * (y / 10);
  // 地标本体在局部原点，直接使用局部坐标生成实例矩阵。
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  for (const [sx, sz] of corners) {
    const x0 = sx * 1.5, z0 = sz * 1.5, x1 = sx * 0.62, z1 = sz * 0.62;
    beams.push(beamItem(P(x0, 0, z0), P(x1, 10, z1), 0.1, 0xaab2b8));
    concrete.push({ x: x0, y: frame.groundAt(x0, z0) + 0.14, z: z0, sx: 0.52, sy: 0.36, sz: 0.52, color: 0x909390 });
  }
  for (let l = 0; l < levels.length - 1; l++) {
    const y0 = levels[l], y1 = levels[l + 1], w0 = halfAt(y0), w1 = halfAt(y1);
    for (let c = 0; c < 4; c++) {
      const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
      beams.push(beamItem(P(ax * w0, y0, az * w0), P(bx * w0, y0, bz * w0), 0.05, 0x9ea7ae));
      beams.push(beamItem(P(ax * w0, y0, az * w0), P(bx * w1, y1, bz * w1), 0.042, 0x98a1a8));
      beams.push(beamItem(P(bx * w0, y0, bz * w0), P(ax * w1, y1, az * w1), 0.042, 0x98a1a8));
    }
  }
  // 顶部观测小平台与护栏
  const deckY = 10.0, deckHalf = 0.86;
  const deckItems = [{ x: 0, y: deckY, z: 0, sx: 1.8, sy: 0.12, sz: 1.8, color: 0x88929a }];
  for (let c = 0; c < 4; c++) {
    const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
    beams.push(beamItem(P(ax * deckHalf, deckY + 0.06, az * deckHalf), P(ax * deckHalf, deckY + 0.86, az * deckHalf), 0.04, 0x9ea7ae));
    beams.push(beamItem(P(ax * deckHalf, deckY + 0.86, az * deckHalf), P(bx * deckHalf, deckY + 0.86, bz * deckHalf), 0.038, 0xa6aeb5));
    beams.push(beamItem(P(ax * deckHalf, deckY + 0.46, az * deckHalf), P(bx * deckHalf, deckY + 0.46, bz * deckHalf), 0.03, 0x98a1a8));
  }
  // 细桅杆与小型测风横臂
  beams.push(beamItem(P(0, deckY + 0.12, 0), P(0, deckY + 3.4, 0), 0.055, 0xb9c0c6));
  beams.push(beamItem(P(-0.3, deckY + 3.14, 0), P(0.34, deckY + 3.14, 0), 0.022, 0xb9c0c6));
  beams.push(beamItem(P(0, deckY + 3.36, 0), P(0.42, deckY + 3.58, 0.2), 0.02, 0xb9c0c6));
  // 塔基一侧的小型太阳能板（照片中塔脚可见，低对比度点缀）
  if (frame.routeDist(-2.4, 0.9) > 2.8) {
    const sy = frame.groundAt(-2.4, 0.9);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.055, 0.85), k.solarMat);
    panel.position.set(-2.4, sy + 0.68, 0.9);
    panel.rotation.set(-0.62, 0.42, 0);
    g.add(panel);
    const r1 = [-2.4 - 0.42, -2.4 + 0.42], rz = 0.9;
    for (const px of r1) beams.push(beamItem(P(px, sy + 0.04, rz - 0.25), P(px, sy + 0.58, rz + 0.1), 0.035, 0x8e979e));
  }
  g.add(instancedFromItems(k.box, k.steelMat, beams));
  g.add(instancedFromItems(k.box, k.steelMat, deckItems));
  g.add(instancedFromItems(k.box, k.rockMat, concrete));
  return g;
}

// 3) 白起庙：平整花岗岩石板台 + 中央低矮叠石小石堆 + 周围散石与布条
function makeBaiqiShrine(frame) {
  const k = landmarkKit(), rand = seededRand(20261201), g = new THREE.Group();
  const slabs = [], rocks = [], cloths = [], posts = [];
  const deckY = frame.groundAt(0, 0);
  // 错缝铺开的平整大石板台面
  const deck = [
    [0.0, 0.1, 2.5, 0.3, 2.0, 0.3], [-1.8, -0.8, 2.0, 0.26, 1.5, 0.7],
    [1.7, -0.9, 2.1, 0.28, 1.6, -0.5], [-1.7, 0.9, 1.9, 0.24, 1.5, -0.6],
    [1.8, 0.9, 2.0, 0.26, 1.5, 0.8], [0.1, -1.9, 2.2, 0.24, 1.4, 0.15],
    [0.0, 1.9, 2.1, 0.25, 1.4, -0.1],
  ];
  for (const [lx, lz, w, h, d, ry] of deck) {
    const base = Math.max(deckY, frame.groundAt(lx, lz)) - 0.06;
    slabs.push({
      x: lx, y: base + h * 0.5, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.04, ry, rz: (rand() - 0.5) * 0.035,
      hsl: [0.1, 0.02 + rand() * 0.03, 0.8 + (rand() - 0.5) * 0.1],
    });
  }
  // 中央约 0.9m 高的叠石小石堆
  const deckTop = deckY + 0.25;
  const layers = [
    [1.00, 0.2, 0.85], [0.86, 0.18, 0.72], [0.74, 0.16, 0.62],
    [0.62, 0.14, 0.52], [0.50, 0.13, 0.42], [0.38, 0.12, 0.33], [0.24, 0.16, 0.22],
  ];
  let cy = deckTop;
  layers.forEach(([w, h, d], i) => {
    slabs.push({
      x: (rand() - 0.5) * 0.08, y: cy + h * 0.5, z: 0.05 + (rand() - 0.5) * 0.07,
      sx: w, sy: h, sz: d, rx: (rand() - 0.5) * 0.09, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.09,
      hsl: [0.09, 0.025 + rand() * 0.03, 0.58 + (i % 2) * 0.08 + (rand() - 0.5) * 0.08],
    });
    cy += h * 0.93;
  });
  cloths.push(
    { x: 0.02, y: deckTop + 0.6, z: 0.09, sx: 0.74, sy: 0.14, sz: 1, ry: 0.2, rz: 0.08, color: EARTH_CLOTH[0] },
    { x: -0.04, y: deckTop + 0.36, z: 0.06, sx: 0.9, sy: 0.12, sz: 1, ry: -0.35, rz: -0.06, color: EARTH_CLOTH[1] },
    { x: 0.55, y: deckTop + 0.6, z: 0.28, sx: 0.16, sy: 0.5, sz: 1, ry: -0.45, rz: 0.32, color: EARTH_CLOTH[0] },
    { x: -0.6, y: deckTop + 0.46, z: 0.25, sx: 0.13, sy: 0.42, sz: 1, ry: 0.6, rz: -0.28, color: EARTH_CLOTH[1] },
  );
  // 周围散落的花岗岩块，避开步道
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2, r = 2.7 + Math.sqrt(rand()) * 3.2;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    const w = 0.35 + rand() ** 1.6 * 0.95, h = w * (0.42 + rand() * 0.35), d = w * (0.65 + rand() * 0.5);
    if (frame.routeDist(lx, lz) < 2.2 + Math.max(w, d) * 0.5) continue;
    rocks.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.34, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.5, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.5,
      hsl: [0.1, 0.02 + rand() * 0.03, 0.72 + (rand() - 0.5) * 0.14],
    });
  }
  for (const [px, pz] of [[1.6, -1.6], [-1.9, 1.3]]) {
    if (frame.routeDist(px, pz) < 2.4) continue;
    const gy = frame.groundAt(px, pz), h = 0.95 + rand() * 0.35;
    posts.push({ x: px, y: gy + h / 2, z: pz, sx: 0.065, sy: h, sz: 0.065, color: 0x6f5a44 });
    cloths.push({ x: px + 0.16, y: gy + h - 0.2, z: pz + 0.02, sx: 0.34, sy: 0.24, sz: 1, ry: 0.5, rx: 0.15, rz: 0.18, color: EARTH_CLOTH[0] });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (rocks.length) g.add(instancedFromItems(k.boulder, k.rockMat, rocks));
    g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  if (posts.length) g.add(instancedFromItems(k.box, k.woodMat, posts));
  return g;
}

// 4) 药王庙：巨大的天然叠石堆，底部嵌石砌小龛（石柱+过梁+深色洞口），龛顶褪色布条，
// 一侧矮石砌挡墙与纪念小石牌（仅用泛化单字，不复刻真实姓名）。
function makeYaowangShrine(frame) {
  const k = landmarkKit(), rand = seededRand(20261202), g = new THREE.Group();
  const boulders = [], slabs = [], masonry = [], cloths = [];
  const tint = (lit = 0.74) => [0.09 + (rand() - 0.5) * 0.03, 0.025, lit + (rand() - 0.5) * 0.12];
  const boulder = (lx, lz, yBase, w, h, d, ry = 0, tilt = 0.06, lit = 0.74) => boulders.push({
    x: lx, z: lz, y: yBase + h / 2, sx: w, sy: h, sz: d,
    rx: (rand() - 0.5) * tilt, ry, rz: (rand() - 0.5) * tilt, hsl: tint(lit),
  });
  const slab = (lx, lz, yBase, w, h, d, ry = 0, tilt = 0.06, lit = 0.74) => slabs.push({
    x: lx, z: lz, y: yBase + h / 2, sx: w, sy: h, sz: d,
    rx: (rand() - 0.5) * tilt, ry, rz: (rand() - 0.5) * tilt, hsl: tint(lit),
  });
  // 基部左右巨石留出约 1.4m 龛位，中央后侧垫石封住背景
  boulder(-1.95, -0.35, -0.2, 2.55, 2.0, 2.45, 0.18, 0.06, 0.72);
  boulder(1.95, -0.3, -0.2, 2.6, 2.05, 2.45, -0.22, 0.06, 0.73);
  boulder(0.0, -1.4, -0.2, 3.2, 2.05, 2.2, 0.1, 0.05, 0.7);
  boulder(0.0, -0.85, -0.2, 1.9, 1.85, 1.5, 0.2, 0.04, 0.66);
  // 逐层压叠的巨型扁平石块，互相咬合，总高约 4m
  slab(-1.1, -0.05, 1.48, 2.65, 0.92, 2.05, 0.2, 0.07, 0.72);
  slab(1.15, -0.2, 1.6, 2.45, 0.88, 2.0, -0.26, 0.07, 0.73);
  slab(0.05, -1.0, 1.62, 2.8, 0.95, 1.85, 0.08, 0.06, 0.69);
  slab(-1.75, -0.15, 2.08, 1.45, 0.66, 1.75, 0.35, 0.06, 0.71);
  slab(1.75, -0.25, 2.12, 1.35, 0.62, 1.7, -0.3, 0.06, 0.72);
  slab(-0.55, -0.05, 2.28, 2.25, 0.72, 1.9, 0.28, 0.06, 0.7);
  slab(0.85, -0.25, 2.38, 2.0, 0.68, 1.75, -0.18, 0.06, 0.71);
  slab(0.1, -0.6, 2.86, 1.75, 0.62, 1.5, 0.1, 0.06, 0.72);
  slab(-0.15, -0.35, 3.34, 1.3, 0.46, 1.1, 0.5, 0.07, 0.69);
  slab(0.02, -0.3, 3.68, 0.86, 0.32, 0.78, 0.2, 0.08, 0.72);
  // 底部嵌石小龛：洞口、两侧叠石柱、过梁与压顶石
  const nicheY = frame.groundAt(0, 1.05);
  const opening = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.05, 0.28), k.darkMat);
  opening.position.set(0, nicheY + 0.6, 1.0);
  g.add(opening);
  for (const sideX of [-0.52, 0.52]) {
    for (let c = 0; c < 4; c++) {
      masonry.push({
        x: sideX + (rand() - 0.5) * 0.035, y: nicheY + 0.15 + c * 0.255, z: 1.08 + (rand() - 0.5) * 0.03,
        sx: 0.3 + rand() * 0.03, sy: 0.25 + rand() * 0.025, sz: 0.42 + rand() * 0.04,
        ry: (rand() - 0.5) * 0.08, rx: (rand() - 0.5) * 0.04, rz: (rand() - 0.5) * 0.04,
        hsl: tint(0.7 + rand() * 0.1),
      });
    }
  }
  masonry.push({
    x: 0, y: nicheY + 1.19, z: 1.1, sx: 1.54, sy: 0.24, sz: 0.52, ry: 0.02, rz: 0.015, hsl: tint(0.68),
  });
  masonry.push({
    x: 0.03, y: nicheY + 1.39, z: 1.08, sx: 1.72, sy: 0.16, sz: 0.62, ry: -0.03, rz: -0.02, hsl: tint(0.72),
  });
  // 龛顶搭着的褪色浅绿布条
  cloths.push(
    { x: 0.04, y: nicheY + 1.49, z: 1.1, sx: 1.2, sy: 0.58, sz: 1, rx: -Math.PI / 2 + 0.12, rz: 0.06, color: 0x9cae88 },
    { x: -0.02, y: nicheY + 1.14, z: 1.38, sx: 1.0, sy: 0.48, sz: 1, rx: 0.12, rz: -0.05, color: 0xa6b693 },
    { x: 0.56, y: nicheY + 0.98, z: 1.37, sx: 0.15, sy: 0.42, sz: 1, ry: 0.2, rz: -0.22, color: 0xb8c2a6 },
  );
  // 一侧矮石砌挡墙（干砌薄石板，4 层错缝）
  for (let x = 1.02; x <= 3.25; x += 0.37) {
    const zBase = 1.16 + (x - 1.02) * 0.12;
    const courses = 3 + Math.round(rand() * 1.4);
    for (let c = 0; c < courses; c++) {
      const lx = x + (c % 2 ? 0.14 : -0.08) + (rand() - 0.5) * 0.05;
      const lz = zBase + (rand() - 0.5) * 0.06;
      if (frame.routeDist(lx, lz) < 2.0) continue;
      slabs.push({
        x: lx, y: frame.groundAt(lx, lz) + 0.08 + c * 0.19, z: lz,
        sx: 0.36 + rand() * 0.15, sy: 0.14 + rand() * 0.06, sz: 0.3 + rand() * 0.12,
        rx: (rand() - 0.5) * 0.08, ry: 0.1 + (rand() - 0.5) * 0.25, rz: (rand() - 0.5) * 0.08,
        hsl: tint(0.64 + rand() * 0.14),
      });
    }
  }
  // 前景压脚石与周围散落的大石块
  if (frame.routeDist(-1.85, 2.05) > 2.2) boulder(-1.85, 2.05, frame.groundAt(-1.85, 2.05) - 0.12, 1.75, 1.0, 1.25, 0.35, 0.05, 0.75);
  if (frame.routeDist(1.65, 2.35) > 2.2) boulder(1.65, 2.35, frame.groundAt(1.65, 2.35) - 0.12, 1.35, 0.8, 1.05, -0.3, 0.05, 0.73);
  for (let i = 0; i < 12; i++) {
    const a = rand() * Math.PI * 2, r = 3.6 + Math.sqrt(rand()) * 2.7;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    const w = 0.8 + rand() * 1.1, h = w * (0.48 + rand() * 0.28), d = w * (0.65 + rand() * 0.35);
    if (frame.routeDist(lx, lz) < 2.3 + Math.max(w, d) * 0.5) continue;
    if (Math.abs(lx) < 1.25 && lz > 1.2 && lz < 3.5) continue; // 留出石龛正面视线
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.3, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.35, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.35, hsl: tint(0.68 + rand() * 0.1),
    });
  }
  g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  g.add(instancedFromItems(k.box, k.rockMat, masonry));
  g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  // 低调纪念小石牌：只刻一个泛化的“山”字，不出现真实姓名或事件文字
  if (frame.routeDist(-2.55, 2.15) > 2.2) addSmallStele(g, frame, k, -2.55, 2.15, '山', 0.42, 0.86, 0.13, 0.22, 0.42);
  return g;
}

// 5) 雷公庙遗址：低矮残墙、石基与倒塌石堆，不设屋顶
function makeThunderRuins(frame) {
  const k = landmarkKit(), rand = seededRand(20261203), g = new THREE.Group();
  const slabs = [], boulders = [], pebbles = [], cloths = [];
  const tint = (lit = 0.68) => [0.09 + (rand() - 0.5) * 0.03, 0.03, lit + (rand() - 0.5) * 0.12];
  const dryWall = (x0, z0, x1, z1, maxH, gap = null) => {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len, ry = Math.atan2(-uz, ux);
    const steps = Math.max(2, Math.ceil(len / 0.38));
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      if (gap && f > gap[0] && f < gap[1]) continue;
      const ragged = 0.5 + 0.5 * Math.sin(f * 9.3 + x0 * 1.7) * Math.cos(f * 4.1 + z0);
      const h = maxH * (0.35 + 0.65 * ragged) * (gap ? Math.min(1, Math.abs(f - (gap[0] + gap[1]) / 2) * 2.4 + 0.35) : 1);
      const courses = Math.max(1, Math.round(h / 0.2));
      for (let c = 0; c < courses; c++) {
        const lx = x0 + dx * f + ux * (c % 2 ? 0.13 : -0.1) + (rand() - 0.5) * 0.04;
        const lz = z0 + dz * f + uz * (c % 2 ? 0.13 : -0.1) + (rand() - 0.5) * 0.04;
        if (frame.routeDist(lx, lz) < 2.0) continue;
        slabs.push({
          x: lx, y: frame.groundAt(lx, lz) + 0.06 + c * 0.19, z: lz,
          sx: 0.4 + rand() * 0.14, sy: 0.15 + rand() * 0.07, sz: 0.3 + rand() * 0.1,
          rx: (rand() - 0.5) * 0.08, ry: ry + (rand() - 0.5) * 0.2, rz: (rand() - 0.5) * 0.08,
          hsl: tint(0.58 + rand() * 0.16),
        });
      }
    }
  };
  // 约 3.4m × 2.5m 的残基轮廓：后墙略高，左右与前沿断续塌落，不设屋顶
  dryWall(-1.7, -1.25, 1.7, -1.25, 1.28);
  dryWall(-1.7, -1.25, -1.7, 1.25, 0.95);
  dryWall(1.7, -1.25, 1.7, 1.25, 1.05, [0.4, 0.62]);
  dryWall(-1.7, 1.25, -0.55, 1.25, 0.68);
  dryWall(0.55, 1.25, 1.7, 1.25, 0.56);
  // 室内外倒塌石块与残存铺地石板
  for (let i = 0; i < 13; i++) {
    const lx = (rand() - 0.5) * 3.1, lz = -0.8 + rand() * 2.1;
    const w = 0.35 + rand() * 0.55, h = 0.22 + rand() * 0.3;
    if (frame.routeDist(lx, lz) < 2.0) continue;
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.34, z: lz, sx: w, sy: h, sz: w * (0.65 + rand() * 0.5),
      rx: (rand() - 0.5) * 0.5, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.5, hsl: tint(0.62 + rand() * 0.14),
    });
  }
  for (const [lx, lz, w, d] of [[-0.55, -0.25, 0.95, 0.7], [0.5, -0.55, 0.8, 0.6], [-0.2, 0.55, 0.75, 0.55]]) {
    slabs.push({
      x: lx, y: frame.groundAt(lx, lz) + 0.1, z: lz, sx: w, sy: 0.17, sz: d,
      rx: (rand() - 0.5) * 0.06, ry: rand() * 1.2, rz: (rand() - 0.5) * 0.06, hsl: tint(0.66),
    });
  }
  // 倒塌的过梁石板斜压在碎石上
  slabs.push({
    x: 1.1, y: frame.groundAt(1.1, 0.35) + 0.42, z: 0.35, sx: 1.25, sy: 0.18, sz: 0.35,
    rx: 0.2, ry: 0.5, rz: -0.52, hsl: tint(0.64),
  });
  for (let i = 0; i < 10; i++) {
    const a = rand() * Math.PI * 2, r = 2.3 + rand() * 2.2;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 1.9) continue;
    const w = 0.18 + rand() * 0.32, h = w * 0.55;
    pebbles.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.32, z: lz, sx: w, sy: h, sz: w * 0.8,
      rx: (rand() - 0.5) * 0.4, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.4, hsl: tint(0.62),
    });
  }
  const postGy = frame.groundAt(-1.95, 0.55);
  cloths.push({ x: -1.95, y: postGy + 0.7, z: 0.55, sx: 0.12, sy: 0.34, sz: 1, ry: 0.4, rz: 0.22, color: EARTH_CLOTH[4] });
  const stakes = [{ x: -1.95, y: postGy + 0.56, z: 0.55, sx: 0.06, sy: 1.12, sz: 0.06, color: 0x6f5a44 }];
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (pebbles.length) g.add(instancedFromItems(k.pebble, k.rockMat, pebbles));
  g.add(instancedFromItems(k.box, k.woodMat, stakes));
  g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  return g;
}

// 6) 山腰石屋：可避风的人字顶石砌小屋（营地帐篷与篝火仍由营地逻辑保留）
function makeShelterHut(frame) {
  const k = landmarkKit(), g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xa8a7a1, roughness: 0.96, flatShading: true });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x594633, roughness: 0.92 });
  const W = 3.4, D = 2.8, wallH = 2.0, gableH = 0.95, baseH = 0.35;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.36, 0.62, D + 0.36), wallMat);
  plinth.position.y = 0.02;
  g.add(plinth);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, wallH, D), wallMat);
  walls.position.y = baseH + wallH / 2;
  g.add(walls);
  // 山墙（三角挤出）
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-W / 2, 0); gableShape.lineTo(W / 2, 0); gableShape.lineTo(0, gableH); gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: D, bevelEnabled: false });
  gableGeo.translate(0, 0, -D / 2);
  const gable = new THREE.Mesh(gableGeo, wallMat);
  gable.position.y = baseH + wallH;
  g.add(gable);
  // 人字石板屋顶：两片斜板 + 屋脊压石
  const slope = Math.hypot(W / 2, gableH), pitch = Math.atan2(gableH, W / 2);
  const roofs = [];
  for (const side of [-1, 1]) {
    roofs.push({
      x: side * (W / 4 + 0.04), y: baseH + wallH + gableH / 2 + 0.13, z: 0,
      sx: slope + 0.42, sy: 0.16, sz: D + 0.44,
      rz: side > 0 ? -pitch : pitch, hsl: [0.58, 0.025, 0.42 + (side > 0 ? 0.02 : 0)],
    });
  }
  roofs.push({ x: 0, y: baseH + wallH + gableH + 0.22, z: 0, sx: 0.3, sy: 0.18, sz: D + 0.5, hsl: [0.58, 0.025, 0.36] });
  g.add(instancedFromItems(k.box, k.slateMat, roofs));
  // 墙角与基座压石，弱化盒状轮廓
  const stones = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    for (let c = 0; c < 4; c++) {
      stones.push({
        x: sx * (W / 2 + 0.02) + (c % 2 ? 0.04 : -0.03), y: baseH + 0.25 + c * 0.47, z: sz * (D / 2 + 0.02),
        sx: 0.34, sy: 0.4, sz: 0.32, ry: (c % 2 ? 0.1 : -0.06), hsl: [0.09, 0.03, 0.5 + (c % 2) * 0.09],
      });
    }
  }
  for (let i = 0; i < 7; i++) {
    stones.push({
      x: -W / 2 + 0.3 + i * 0.47, y: baseH + 0.06, z: D / 2 + 0.03,
      sx: 0.42 + (i % 2) * 0.08, sy: 0.2, sz: 0.28, ry: (i % 2 ? 0.05 : -0.04), hsl: [0.09, 0.03, 0.48 + (i % 3) * 0.05],
    });
  }
  g.add(instancedFromItems(k.box, k.rockMat, stones));
  // 门洞、石过梁与半掩木门
  const doorW = 0.82, doorH = 1.55, doorY = baseH + doorH / 2 + 0.02;
  const doorway = new THREE.Mesh(new THREE.BoxGeometry(doorW, doorH, 0.08), k.darkMat);
  doorway.position.set(0.05, doorY, D / 2 + 0.02);
  g.add(doorway);
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.19, 0.3), wallMat);
  lintel.position.set(0.05, baseH + doorH + 0.13, D / 2 + 0.08);
  g.add(lintel);
  const door = new THREE.Mesh(new THREE.BoxGeometry(doorW * 0.78, doorH * 0.95, 0.06), woodMat);
  door.position.set(-0.05, doorY - 0.04, D / 2 + 0.07);
  door.rotation.y = -0.5;
  g.add(door);
  return g;
}

// 7) 万仙阵：草甸山脊上的尼玛堆群（约 1.8m 主堆 + 多座 0.4–1.2m 小堆，部分挂经幡布条）
function makeCairnField(frame) {
  const k = landmarkKit(), rand = seededRand(20261206), g = new THREE.Group();
  const slabs = [], pebbles = [], bands = [], strips = [];
  const tint = (lit = 0.52) => [0.085 + (rand() - 0.5) * 0.03, 0.03 + rand() * 0.04, lit + (rand() - 0.5) * 0.14];
  const clothCols = [0xbd3a2b, 0xd3ac42, 0x356f9c, 0x3f7f4a];
  function clayCairn(lx, lz, height, width, withCloth) {
    const gy = frame.groundAt(lx, lz);
    const layers = Math.max(3, Math.round(height / 0.145));
    let y = gy + 0.02;
    for (let i = 0; i < layers; i++) {
      const t = i / Math.max(1, layers - 1);
      const w = width * (1 - 0.42 * t) * (0.88 + rand() * 0.2);
      const h = height / layers * (0.8 + rand() * 0.35);
      const d = w * (0.72 + rand() * 0.28);
      slabs.push({
        x: lx + (rand() - 0.5) * width * 0.09, y: y + h / 2, z: lz + (rand() - 0.5) * width * 0.09,
        sx: w, sy: h, sz: d, rx: (rand() - 0.5) * 0.08, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.08,
        hsl: tint(0.4 + rand() * 0.16),
      });
      y += h * 0.9;
    }
    if (!withCloth) return;
    const bandsN = 1 + Math.floor(rand() * 2);
    for (let b = 0; b < bandsN; b++) {
      const t = 0.25 + rand() * 0.55;
      const r = width * (1 - 0.42 * t) * 0.58;
      bands.push({
        x: lx, y: gy + height * t, z: lz, sx: r * 2.1, sy: 0.075 + rand() * 0.04, sz: r * 1.98,
        rx: (rand() - 0.5) * 0.12, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.12,
        color: clothCols[Math.floor(rand() * clothCols.length)],
      });
    }
    const stripsN = 2 + Math.floor(rand() * 2);
    for (let s = 0; s < stripsN; s++) {
      const a = rand() * Math.PI * 2, rr = width * (0.3 + rand() * 0.2), sy = 0.26 + rand() * 0.22;
      strips.push({
        x: lx + Math.cos(a) * rr, y: gy + height * (0.45 + rand() * 0.35) - sy * 0.35, z: lz + Math.sin(a) * rr,
        sx: 0.11 + rand() * 0.05, sy, sz: 1,
        rx: (rand() - 0.5) * 0.3, ry: a + Math.PI / 2 + (rand() - 0.5) * 0.5, rz: (rand() - 0.5) * 0.35,
        color: clothCols[Math.floor(rand() * clothCols.length)],
      });
    }
  }
  clayCairn(0, 0, 1.82, 1.12, true);
  const spots = [];
  let guard = 0;
  while (spots.length < 16 && guard++ < 160) {
    const a = rand() * Math.PI * 2, r = 2.4 + Math.sqrt(rand()) * 8.2;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.6) continue;
    if (spots.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 1.7)) continue;
    spots.push([lx, lz]);
  }
  spots.forEach(([lx, lz], i) => {
    const h = 0.42 + rand() * 0.78;
    clayCairn(lx, lz, h, h * (0.5 + rand() * 0.15), i % 2 === 0 || rand() < 0.4);
  });
  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2, r = 2 + Math.sqrt(rand()) * 9;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.0) continue;
    const w = 0.2 + rand() * 0.55, h = w * (0.4 + rand() * 0.35);
    pebbles.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.32, z: lz, sx: w, sy: h, sz: w * (0.7 + rand() * 0.5),
      rx: (rand() - 0.5) * 0.4, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.4, hsl: tint(0.5),
    });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (pebbles.length) g.add(instancedFromItems(k.pebble, k.rockMat, pebbles));
  if (bands.length) g.add(instancedFromItems(k.band, k.clothMat, bands, false));
  if (strips.length) g.add(instancedFromItems(k.plane, k.clothMat, strips, false));
  return g;
}

// 8) 拔仙台：乱石基座 + 约 1.4m 粗粝花岗岩石碑（竖排红漆“拔仙台”）+ 多道密集五色经幡绳
function makeSummitMonument(frame) {
  const k = landmarkKit(), rand = seededRand(20261207), g = new THREE.Group();
  const slabs = [], boulders = [], pebbles = [], posts = [], ropes = [], flags = [];
  const baseY = frame.groundAt(0, 0);
  const tint = (lit = 0.7) => [0.09 + (rand() - 0.5) * 0.03, 0.025, lit + (rand() - 0.5) * 0.12];
  // 乱石基座
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2 + rand() * 0.25, r = 0.35 + rand() * 0.85;
    const w = 0.4 + rand() * 0.5, h = 0.24 + rand() * 0.3, d = 0.35 + rand() * 0.4;
    const item = {
      x: Math.cos(a) * r, y: baseY + 0.12 + h * 0.35 + (r < 0.6 ? 0.1 : 0), z: Math.sin(a) * r,
      sx: w, sy: h, sz: d, rx: (rand() - 0.5) * 0.3, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.3,
      hsl: tint(0.62 + rand() * 0.16),
    };
    (i % 3 === 0 ? boulders : slabs).push(item);
  }
  slabs.push({ x: 0, y: baseY + 0.34, z: 0, sx: 1.55, sy: 0.26, sz: 1.2, ry: 0.1, hsl: tint(0.68) });
  const steleBase = baseY + 0.46;
  const steleW = 0.82, steleH = 1.38, steleD = 0.24;
  const stele = new THREE.Mesh(makeRoughSteleGeo(20261208, steleW, steleH, steleD), k.steleMat);
  stele.position.set(0, steleBase, 0.02);
  stele.rotation.set(-0.03, 0.16, -0.035);
  const ink = makeRedInscriptionMaterial(byId.summit.name, 1.08, { cell: 230 });
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(ink.width, ink.height), ink.material);
  letters.position.set(0, steleH * 0.56, steleD * 0.5 + 0.024);
  stele.add(letters);
  g.add(stele);
  // 木桩与多道经幡绳
  const postSpecs = [
    [2.35, 1.55, 3.45], [-2.35, 1.55, 3.45], [2.05, -1.8, 3.75], [-2.05, -1.8, 3.65], [0.05, -2.45, 4.0],
  ];
  const tops = postSpecs.map(([lx, lz, h]) => {
    const gy = frame.groundAt(lx, lz);
    posts.push({
      x: lx, y: gy + h / 2 - 0.08, z: lz, sx: 0.1, sy: h + 0.16, sz: 0.1,
      rx: (rand() - 0.5) * 0.06, rz: (rand() - 0.5) * 0.06, color: 0x6f5a44,
    });
    return new THREE.Vector3(lx, gy + h - 0.06, lz);
  });
  const ropePairs = [[0, 1, 0.32], [2, 3, 0.36], [0, 2, 0.28], [1, 3, 0.28], [0, 3, 0.42], [1, 2, 0.42], [0, 4, 0.36], [1, 4, 0.36]];
  let flagIdx = 0;
  for (const [ia, ib, sag] of ropePairs) {
    const a = tops[ia], b = tops[ib], segs = 10;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pts.push(new THREE.Vector3(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * sag,
        a.z + (b.z - a.z) * t,
      ));
    }
    for (let i = 0; i < segs; i++) ropes.push(beamItem(pts[i], pts[i + 1], 0.022, 0x6a5a47));
    const count = Math.max(5, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 0.4));
    for (let j = 0; j < count; j++) {
      const t = (j + 0.5) / count;
      const p = new THREE.Vector3(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * sag,
        a.z + (b.z - a.z) * t,
      );
      const tx = b.x - a.x, tz = b.z - a.z;
      const fw = 0.26, fh = 0.34;
      flags.push({
        x: p.x, y: p.y - fh * 0.5 - 0.015, z: p.z, sx: fw, sy: fh, sz: 1,
        rx: (rand() - 0.5) * 0.35, ry: Math.atan2(-tz, tx) + (rand() - 0.5) * 0.35, rz: (rand() - 0.5) * 0.2,
        color: PRAYER_COLORS[(flagIdx++) % PRAYER_COLORS.length],
      });
    }
  }
  // 峰顶碎石地面
  for (let i = 0; i < 22; i++) {
    const a = rand() * Math.PI * 2, r = 1.4 + Math.sqrt(rand()) * 3.4;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 1.9) continue;
    const w = 0.18 + rand() * 0.42, h = w * (0.42 + rand() * 0.3);
    pebbles.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.32, z: lz, sx: w, sy: h, sz: w * (0.7 + rand() * 0.5),
      rx: (rand() - 0.5) * 0.4, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.4, hsl: tint(0.62),
    });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (boulders.length) g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (pebbles.length) g.add(instancedFromItems(k.pebble, k.rockMat, pebbles));
  g.add(instancedFromItems(k.cyl, k.woodMat, posts));
  g.add(instancedFromItems(k.box, k.woodMat, ropes, false));
  g.add(instancedFromItems(k.plane, k.clothMat, flags, false));
  return g;
}

// ---------------- 航点：专属地标 / 穹顶营地 / 大爷海 ----------------
export function buildWaypoints() {
  const allSites = new THREE.Group();
  const districts = [];
  const labelGroup = new THREE.Group();
  const noCastShadow = [];
  const fireLights = [];
  const fireFlames = [];
  const emberSystems = [];
  const tentGlowMats = [];
  let lakeWater = null;

  const poleGeo = new THREE.CylinderGeometry(0.045, 0.06, 6.2, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x695642, roughness: 0.55 });
  const knobGeo = new THREE.SphereGeometry(0.14, 10, 8);
  const knobMat = new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.4, metalness: 0.35 });
  const penGeo = new THREE.BufferGeometry();
  penGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.5, 0.28, 0, 0, 0.58, 0], 3));
  penGeo.computeVertexNormals();

  function makeFlag(color, scale) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.y = 3.1; g.add(pole);
    const knob = new THREE.Mesh(knobGeo, knobMat); knob.position.y = 6.28; g.add(knob);
    const pen = new THREE.Mesh(penGeo, new THREE.MeshStandardMaterial({ color, roughness: 0.65, side: THREE.DoubleSide }));
    pen.position.y = 5.45; pen.scale.setScalar(scale); g.add(pen);
    return g;
  }

  const tentColors = [0xD97236, 0x3E74A6, 0xC44D42, 0x5E8548];
  const boxGeo = new THREE.BoxGeometry(1.15, 0.72, 0.76);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x7e6648, roughness: 0.92 });

  // 营地篝火共用资源
  const stoneGeo = makeSculptedRockGeo(901, 0.72, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6f6e69, roughness: 1, flatShading: true });
  const ringSizes = [0.58, 0.70, 0.50, 0.64, 0.56, 0.68, 0.48, 0.60];
  const RING_R = 2.0, RING_STONES = ringSizes.length;
  const flameSpecs = [
    { radius: 0.68, height: 1.85, color: 0xff4308, dy: 0.92, ox: 0, oz: 0, rz: 0.10 },
    { radius: 0.46, height: 1.38, color: 0xff8c1e, dy: 0.68, ox: 0.36, oz: 0.22, rz: -0.30 },
    { radius: 0.32, height: 0.95, color: 0xffc247, dy: 0.48, ox: -0.30, oz: -0.18, rz: 0.34 },
  ];
  // 用弯折、收腰的剖面替代直线锥体。
  for (const f of flameSpecs) {
    const { radius, height } = f;
    const points = [[.55,0],[.88,.14],[.86,.30],[.48,.55],[.35,.68],[.18,.79],[0,1]];
    f.geo = new THREE.LatheGeometry(points.map(([r,y]) => new THREE.Vector2(r*radius,(y-.5)*height)),9);
    const pos = f.geo.attributes.position;
    for (let i=0; i<pos.count; i++) {
      const t = pos.getY(i)/height+.5;
      pos.setX(i,pos.getX(i) + radius*(.18*Math.sin(9*t)+.5*t*t));
    }
    f.geo.computeVertexNormals();
  }
  const flameMats = flameSpecs.map((f) => new THREE.MeshStandardMaterial({
    color: f.color, emissive: f.color, emissiveIntensity: 1.35, roughness: 0.5, metalness: 0, flatShading: true,
    toneMapped: false,
  }));
  const flagPoleGeo = new THREE.CylinderGeometry(0.045, 0.06, 5.2, 5);
  flagPoleGeo.translate(0, 2.6, 0);
  const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 0.95 });
  const pennantGeo = new THREE.BufferGeometry();
  pennantGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.45, 0.16, 0, 0, 0.45, 0], 3));
  pennantGeo.computeVertexNormals();
  const pennantMat = new THREE.MeshStandardMaterial({ color: 0xb8442c, roughness: 0.9, side: THREE.DoubleSide });
  const EMBER_COUNT = 18;
  const emberCanvas = document.createElement('canvas');
  emberCanvas.width = emberCanvas.height = 32;
  const emberCtx = emberCanvas.getContext('2d');
  const emberGrad = emberCtx.createRadialGradient(16, 16, 0, 16, 16, 16);
  emberGrad.addColorStop(0, 'rgba(255,220,150,0.95)');
  emberGrad.addColorStop(0.45, 'rgba(255,150,60,0.55)');
  emberGrad.addColorStop(1, 'rgba(255,120,40,0)');
  emberCtx.fillStyle = emberGrad; emberCtx.fillRect(0, 0, 32, 32);
  const emberTex = new THREE.CanvasTexture(emberCanvas);
  emberTex.colorSpace = THREE.SRGBColorSpace;
  const emberMat = new THREE.PointsMaterial({
    color: 0xffc070, size: 0.26, map: emberTex, transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  });

  for (const wp of WAYPOINTS) {
    const propGroup = new THREE.Group();
    propGroup.name=wp.name;
    propGroup.userData.center=new THREE.Vector3(wp.x,groundY(wp.x,wp.z),wp.z);
    propGroup.userData.drawRadius=wp.id==='beacon'||wp.id==='summit'?650:wp.kind==='camp'?255:320;
    allSites.add(propGroup);
    districts.push(propGroup);
    const isCamp = wp.kind === 'camp';
    const isLake = wp.kind === 'lake';
    const y = groundY(wp.x, wp.z);

    if (isCamp) {
      const tangent = routePointByDist(wp.s+8);
      const campX=wp.x+(tangent.z-wp.z)*1.24, campZ=wp.z-(tangent.x-wp.x)*1.24;
      // 3 顶高山穹顶抗风帐篷（带夜间暖内光）
      for (let k = 0; k < 3; k++) {
        const tent = makeAlpineDomeTent(tentColors[(k + Math.abs(Math.round(campX))) % tentColors.length], tentGlowMats);
        const ang = k * 2.1 + campX * 0.13;
        const ox = Math.cos(ang) * (5.6 + k * 1.4), oz = Math.sin(ang) * (4.6 + k * 1.4);
        tent.position.set(campX + ox, groundY(campX + ox, campZ + oz) - 0.08, campZ + oz);
        tent.rotation.y = ang + Math.PI;
        propGroup.add(tent);
      }
      const box = new THREE.Mesh(boxGeo, boxMat);
      box.position.set(campX + 6.4, groundY(campX + 6.4, campZ + 1.2) + 0.36, campZ + 1.2);
      box.rotation.y = 0.6;
      propGroup.add(box);

      for (let si = 0; si < RING_STONES; si++) {
        const ang = si * (Math.PI * 2 / RING_STONES) + 0.35;
        const sx = campX + Math.cos(ang) * RING_R;
        const sz = campZ + Math.sin(ang) * RING_R;
        const sc = ringSizes[si];
        const stone = new THREE.Mesh(stoneGeo, stoneMat);
        stone.scale.set(sc, sc * 0.65, sc);
        stone.position.set(sx, groundY(sx, sz) + sc * 0.25, sz);
        stone.rotation.y = ang * 1.7;
        propGroup.add(stone);
      }

      const fireY = groundY(campX,campZ) + 0.06;
      flameSpecs.forEach((f, fi) => {
        const flame = new THREE.Mesh(f.geo, flameMats[fi]);
        flame.position.set(campX + f.ox, fireY + f.dy, campZ + f.oz);
        flame.rotation.z = f.rz;
        propGroup.add(flame);
        noCastShadow.push(flame);
        fireFlames.push({ mesh: flame, baseY: fireY + f.dy, baseRz: f.rz, phase: campX * 0.37 + fi * 2.1 });
      });

      const fireLight = new THREE.PointLight(0xff8a36, 28, 68, 1.6);
      fireLight.position.set(campX, fireY + 1.15, campZ);
      allSites.add(fireLight);
      fireLights.push(fireLight);

      const emberPositions = new Float32Array(EMBER_COUNT * 3);
      const emberBase = new Float32Array(EMBER_COUNT * 3);
      const emberPhase = new Float32Array(EMBER_COUNT);
      const emberSpeed = new Float32Array(EMBER_COUNT);
      const randE = seededRand(20240710 + Math.round(campX));
      for (let i = 0; i < EMBER_COUNT; i++) {
        const bx = campX + (randE() - 0.5) * 0.72;
        const bz = campZ + (randE() - 0.5) * 0.72;
        const by = fireY + 0.35 + randE() * 0.55;
        emberBase[i * 3] = bx; emberBase[i * 3 + 1] = by; emberBase[i * 3 + 2] = bz;
        emberPositions[i * 3] = bx; emberPositions[i * 3 + 1] = by; emberPositions[i * 3 + 2] = bz;
        emberPhase[i] = randE() * Math.PI * 2;
        emberSpeed[i] = 0.16 + randE() * 0.22;
      }
      const emberGeo = new THREE.BufferGeometry();
      emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
      const embers = new THREE.Points(emberGeo, emberMat);
      embers.frustumCulled = false;
      propGroup.add(embers);
      emberSystems.push({ points: embers, base: emberBase, phase: emberPhase, speed: emberSpeed, fireY });

      const fx = campX + Math.cos(2.0) * 4.3, fz = campZ + Math.sin(2.0) * 4.3;
      const flagPole = new THREE.Mesh(flagPoleGeo, flagPoleMat);
      flagPole.position.set(fx, groundY(fx, fz), fz);
      propGroup.add(flagPole);
      const pennant = new THREE.Mesh(pennantGeo, pennantMat);
      pennant.position.set(fx + 0.02, groundY(fx, fz) + 4.8, fz);
      pennant.rotation.y = -0.6;
      propGroup.add(pennant);
      // 山腰石屋：在营地对面加一座可避风的人字顶石屋，帐篷与篝火照旧保留
      if (wp.id === 'shelter') {
        const frame = placeSite(wp, 6.6, 6, 3);
        const hut = makeShelterHut(frame);
        hut.position.set(frame.ox, frame.baseY, frame.oz);
        hut.rotation.y = frame.rot;
        propGroup.add(hut);
      }
    } else if (wp.id === 'beacon') {
      const frame = placeSite(wp, 4.8);
      const tower = makeNavTower(frame);
      tower.position.set(frame.ox, frame.baseY - 0.04, frame.oz);
      tower.rotation.y = frame.rot;
      propGroup.add(tower);
    } else if (wp.id === 'baiqi') {
      const frame = placeSite(wp, 5.8);
      const site = makeBaiqiShrine(frame);
      site.position.set(frame.ox, frame.baseY - 0.03, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'shrine') {
      const frame = placeSite(wp, 6.4, 6, 4);
      const site = makeYaowangShrine(frame);
      site.position.set(frame.ox, frame.baseY - 0.04, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'thunder') {
      const frame = placeSite(wp, 5.3, 6, 4);
      const site = makeThunderRuins(frame);
      site.position.set(frame.ox, frame.baseY - 0.03, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'array') {
      const frame = placeSite(wp, 6.2);
      const field = makeCairnField(frame);
      field.position.set(frame.ox, frame.baseY, frame.oz);
      field.rotation.y = frame.rot;
      propGroup.add(field);
    } else if (wp.id === 'summit') {
      const frame = placeSite(wp, 5.9, 6, 4);
      const mon = makeSummitMonument(frame);
      mon.position.set(frame.ox, frame.baseY, frame.oz);
      mon.rotation.y = frame.rot;
      propGroup.add(mon);
    } else if (!isLake && !['start','exit'].includes(wp.kind) && wp.id!=='brook') {
      const isPeak = wp.kind === 'peak';
      const flag = makeFlag(isPeak ? 0xffd93d : 0xc0392b, isPeak ? 1.45 : 1.05);
      // 把旗杆移到路肩，避免玩家经过航点时被挡住。
      const next = routePointByDist(wp.s < ROUTE_LENGTH ? wp.s + 3 : wp.s - 3);
      const x = wp.x + (next.z - wp.z) * 1.4;
      const z = wp.z - (next.x - wp.x) * 1.4;
      flag.position.set(x, groundY(x, z), z);
      flag.rotation.y = wp.x * 0.7;
      propGroup.add(flag);
      if (isPeak) {
        const f2 = makeFlag(0xc0392b, 0.9);
        f2.position.set(wp.x + 2.2, groundY(wp.x + 2.2, wp.z + 1.4), wp.z + 1.4);
        f2.rotation.y = 1.8;
        propGroup.add(f2);
      }
    }

    // 大爷海高山段里程碑
    if (isLake) {
      const waterGeo = new THREE.PlaneGeometry(28, 28, 1, 1);
      const waterMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uStorm: { value: 0 },
          uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() },
          uSkyColor: { value: new THREE.Color(0xbfd8ea) },
          uMirror:{value:null},uMirrorMatrix:{value:new THREE.Matrix4()},uReflection:{value:0},
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorld;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          uniform float uTime;
          uniform float uStorm;
          uniform vec3 uSunDir;
          uniform vec3 uSkyColor;
          uniform sampler2D uMirror;
          uniform mat4 uMirrorMatrix;
          uniform float uReflection;
          varying vec2 vUv;
          varying vec3 vWorld;
          float wave(vec2 p, float t) {
            return sin(p.x * 1.05 + t * 0.9) * 0.45
                 + sin(p.y * 1.45 - t * 1.15) * 0.35
                 + sin((p.x + p.y) * 0.72 + t * 0.75) * 0.20;
          }
          void main() {
            vec2 p = vUv * 28.0 - 14.;
            float a=atan(-p.y,p.x);
            float shoreR=10.3+1.23*sin(2.*a-.9)+.73*cos(3.*a+.3)+.49*sin(5.*a)+.28*cos(9.*a-.4);
            float ripples = wave(p*vec2(1.7,5.2)+sin(p.yx),uTime*1.7)*.22
                          + wave(p*vec2(4.,10.7),uTime*2.)*.12;
            float r = length(p) + ripples + 10.3 - shoreR;
            float edge = 1.0 - smoothstep(10.6,11.4,r);
            if (edge <= 0.002) discard;
            float h = wave(p, uTime) * 0.5 + wave(p * 2.2 + vec2(3.0, 1.0), uTime * 1.55) * 0.24;
            float dx = cos(p.x * 1.05 + uTime * 0.9) * 0.47 + cos((p.x + p.y) * 0.72 + uTime * 0.75) * 0.14;
            float dz = cos(p.y * 1.45 - uTime * 1.15) * 0.50 + cos((p.x + p.y) * 0.72 + uTime * 0.75) * 0.14;
            vec3 n = normalize(vec3(-dx*.065 + ripples*.12,1.,-dz*.065 + ripples*.16));
            vec3 V = normalize(cameraPosition - vWorld);
            vec3 L = normalize(uSunDir);
            vec3 H = normalize(L + V);
            float fresnel = pow(1.0 - max(dot(V, n), 0.0), 3.2);
            float spec = pow(max(dot(H, n), 0.0), 96.0) * smoothstep(0.0, 0.2, L.y);
            float daylight = .05 + .95 * smoothstep(-.18,.28,L.y);
            vec3 deep = mix(vec3(.003,.025,.081),vec3(.008,.184,.211),smoothstep(4.7,11.,r + h*.6)) * daylight;
            vec3 reflection=uSkyColor*.59;
            if(uReflection>0.){
              vec4 clip=uMirrorMatrix*vec4(vWorld,1.);
              vec2 uv=.5+.5*clip.xy/clip.w;
              vec2 warp=vec2(n.x*.13,(n.z+ripples*.21)*.24);
              float border=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
              vec3 mirrored=texture2D(uMirror,uv+warp*smoothstep(.0,.04,border)).rgb;
              reflection=mix(reflection,mirrored*vec3(.7,.86,1.),uReflection);
            }
            vec3 col = mix(deep * (.94+h*.11), reflection, .046 + fresnel*.76 + uReflection*.104);
            col += vec3(1.0, 0.95, 0.86) * spec * 0.85 * (1.0 - uStorm * 0.85);
            float shore = smoothstep(8.,12.,r+h);
            col += (vec3(.09,.185,.165)*shore + uSkyColor * pow(max(0.,ripples*2.9),5.)*.18)*daylight;
            // Wind leaves fractured plates of pale ice in the sheltered crescent.
            float cell = sin(p.x*1.8+.66*sin(p.y)) + cos(p.y*1.7+.5*p.x) + .51*sin(p.y*3.8-p.x);
            float frost = smoothstep(5.7,7.7, r+cell*.58+uStorm*.38) * smoothstep(-3.,5.,p.x-p.y*.4);
            vec3 shelf = vec3(.31,.47,.55)*daylight*(.98+.08*cell);
            shelf += .32*daylight*(1.-smoothstep(.0,.11,abs(cell)));
            col = mix(col,shelf,frost*.91);
            float alpha = edge * (0.91 + 0.08 * clamp(h * 0.5 + 0.5, 0.0, 1.0));
            gl_FragColor = vec4(col, alpha * (1.0 - uStorm * 0.12));
            #include <colorspace_fragment>
          }`,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.name='Dayehai';
      water.rotation.x = -Math.PI / 2;
      water.position.set(LAKE_CENTER.x, waterY, LAKE_CENTER.z);
      propGroup.add(water);
      noCastShadow.push(water);
      lakeWater = water;

      // 环湖冰碛卵石带
      const shoreRand = seededRand(20260609);
      const shoreRockGeo = makeSculptedRockGeo(902, 0.65, 1);
      const shoreRockMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xb1b5bd, roughness: 0.94, flatShading: true });
      for (let i = 0; i < 32; i++) {
        const ang = (i / 32) * Math.PI * 2 + (shoreRand() - 0.5) * 0.22;
        const rad = shoreRadius(ang) + shoreRand() * 3.1;
        const rx = LAKE_CENTER.x + Math.cos(ang) * rad;
        const rz = LAKE_CENTER.z + Math.sin(ang) * rad;
        const ry = groundY(rx, rz);
        const s = 0.22 + shoreRand() ** 2 * 1.45;
        const rk = new THREE.Mesh(shoreRockGeo, shoreRockMat);
        rk.scale.set(s * 1.15, s * 0.68, s);
        rk.position.set(rx, ry - s * 0.058, rz);
        rk.rotation.set(shoreRand() * 0.5, shoreRand() * Math.PI * 2, shoreRand() * 0.5);
        rk.userData.solidRock = true;
        if (routeDistance(rx, rz) > 1.15 * s + .65) propGroup.add(rk);
      }

      // 大爷海东南来路干岸（wp.x, wp.z）的粗粝石碑（原文无清晰照片，沿用拔仙台红漆刻字风格）
      const steleX = wp.x - 3.6, steleZ = wp.z + 2.3;
      const steleY = groundY(steleX, steleZ);
      const kit = landmarkKit();
      const lakeGroup = new THREE.Group();
      lakeGroup.position.set(steleX, steleY, steleZ);
      lakeGroup.rotation.y = 0.65;
      const lakeW = 0.95, lakeH = 1.62, lakeD = 0.3;
      const lakeStele = new THREE.Mesh(makeRoughSteleGeo(20261209, lakeW, lakeH, lakeD), kit.steleMat);
      lakeStele.position.y = 0.24;
      const lakeInk = makeRedInscriptionMaterial(wp.name, 1.16, { cell: 230 });
      const lakeLetters = new THREE.Mesh(new THREE.PlaneGeometry(lakeInk.width, lakeInk.height), lakeInk.material);
      lakeLetters.position.set(0, lakeH * 0.57, lakeD * 0.5 + 0.024);
      lakeStele.add(lakeLetters);
      lakeGroup.add(lakeStele);
      const lakeRand = seededRand(20261210), lakeBase = [];
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2 + lakeRand() * 0.4, r = 0.35 + lakeRand() * 0.55;
        const w = 0.45 + lakeRand() * 0.45, h = 0.2 + lakeRand() * 0.22, d = 0.4 + lakeRand() * 0.35;
        lakeBase.push({
          x: Math.cos(a) * r, y: 0.1 + h * 0.35, z: Math.sin(a) * r, sx: w, sy: h, sz: d,
          rx: (lakeRand() - 0.5) * 0.3, ry: lakeRand() * 6.28, rz: (lakeRand() - 0.5) * 0.3,
          hsl: [0.09, 0.03, 0.5 + lakeRand() * 0.16],
        });
      }
      lakeGroup.add(instancedFromItems(kit.slab, kit.rockMat, lakeBase));
      propGroup.add(lakeGroup);
    }

    const label = makeTextSprite({
      text: wp.name, sub: `${wp.alt} m`,
      color: wp.kind === 'peak' ? '#ffe08a' : wp.kind === 'camp' ? '#ffc785' : '#e6eef6',
      bg: 'rgba(10,22,31,0.70)', border: null, width: 282, height: 104,
      font: '600 38px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      subFont: '400 28px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      worldScale: 0.55,
    });
    const labelY = (isLake ? waterY + 5.2 : y + (isCamp ? 5.4 : wp.id === 'beacon' ? 11.8 : 7.6));
    const lx = isLake ? LAKE_CENTER.x : wp.x;
    const lz = isLake ? LAKE_CENTER.z : wp.z;
    label.position.set(lx, labelY, lz);
    label.userData.aspect = label.scale.x / label.scale.y;
    label.userData.worldPos = new THREE.Vector3(lx, labelY, lz);
    labelGroup.add(label);
  }
  const propGroup = allSites;
  propGroup.traverse(o => { if (o.isMesh) o.castShadow = !o.userData.noShadow; });
  districts.push(...buildSettlements(propGroup));
  for (const m of noCastShadow) m.castShadow = false;
  return { propGroup, districts, labelGroup, fireLights, fireFlames, emberSystems, lakeWater, tentGlowMats };
}

// 用最近线段而非稀疏采样点控制主路净距。
function clearing(x,z) {
  return Math.hypot(x-byId.village.x,z-byId.village.z)<52 ||
    Math.hypot(x-byId.exit.x,z-byId.exit.z)<48 ||
    Math.hypot(x-byId.brook.x,z-byId.brook.z)<23 ||
    Math.hypot(x-byId.fields.x,z-byId.fields.z)<31;
}
function routeDistance(x,z){return project({x,z},null,true).dist}

// 小物件按地块共享几何体与材质，交给视锥裁剪；远离镜头的地块由 world 隐藏。
function detailCells(source, size=110) {
  const blocks = new Map(), group = new THREE.Group();
  const matrix = new THREE.Matrix4(), tint = new THREE.Color();
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix);
    const key = Math.floor(matrix.elements[12]/size) + ',' + Math.floor(matrix.elements[14]/size);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(i);
  }
  for (const indices of blocks.values()) {
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, indices.length);
    indices.forEach((index, i) => {
      source.getMatrixAt(index, matrix);
      source.getColorAt(index, tint);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint);
    });
    mesh.castShadow=source.castShadow;
    mesh.receiveShadow=source.receiveShadow;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

// ---------------- 九重石海 · 削切花岗岩巨石阵（2 种棱角岩型） ----------------
export function buildRocks() {
  const rand = seededRand(20240601);
  const geoTall = makeSculptedRockGeo(101, 0.92, 1); // 尖棱巨岩
  const geoSlab = makeSculptedRockGeo(202, 0.54, 1); // 扁平冰川石板
  const mat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.96, flatShading: true });
  mat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 plane=normalize(cross(dFdx(vAlpine),dFdy(vAlpine)));
      vec2 strataUV=(vAlpine.xz+vec2(.41,.28)*vAlpine.y)*.19;
      vec4 crust=texture2D(uField,strataUV);
      vec4 grain=texture2D(uField,strataUV*3.13);
      float coverNoise=(crust.g-.5)*.91+(grain.r-.5)*.64+(grain.a-.5)*.24;
      float topIce=smoothstep(.38,1.19,plane.y+coverNoise)
        *smoothstep(155.,215.,vAlpine.y+crust.r*16.);
      vec3 granite=diffuseColor.rgb*mix(.74,1.34,crust.a);
      vec3 dust=vec3(.65,.74,.85)*(.58+.48*grain.a+.19*crust.g);
      diffuseColor.rgb=mix(granite,dust,.78*topIce);
    `);
  };
  const N = 5200, HIGH_N = 2050;
  const keyWps = ['scree','scree','array','pyramid','plane','summit'].map(id=>byId[id]);

  const itemsA = [], itemsB = [];
  let placed = 0, guard = 0, trailGuard = 0;
  while (placed < HIGH_N && guard < 60000) {
    guard++;
    const k = keyWps[Math.floor(rand() * keyWps.length)];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * (placed < 900 ? 85 : 310);
    const x = k.x + Math.cos(ang) * rad, z = k.z + Math.sin(ang) * rad;
    // 避开大爷海湖心
    if (Math.hypot(x - LAKE_CENTER.x, z - LAKE_CENTER.z) < 16) continue;
    const gy = groundY(x, z);
    const alt = gy * ALT_SCALE + 2000;
    if (alt < 3050 || alt > 3680) continue;
    const big = rand() < 0.22;
    const size = big ? 2.4 + rand() * 2.3 : 0.55 + rand() * 1.85;
    const sy = size * (0.55 + rand() * 0.45);
    const sx = size * (0.78 + rand() * 0.52);
    const sz = size * (0.78 + rand() * 0.52);
    if (routeDistance(x, z) < 4.5 + Math.max(sx, sz)) continue;
    const frost = smoothstep(3300, 3680, alt);
    const item = {
      x, y: gy - sy * 0.25, z, sx, sy, sz,
      rx: rand() * Math.PI, ry: rand() * Math.PI * 2, rz: rand() * Math.PI,
      hue: rand() < 0.30 ? 0.60 : 0.09,
      sat: 0.03 + rand() * 0.05,
      lit: 0.28 + rand() * 0.20 + frost * 0.16,
    };
    (rand() < 0.48 ? itemsA : itemsB).push(item);
    placed++;
  }
  while (placed < N && trailGuard < 60000) {
    trailGuard++;
    const p = ROUTE_SAMPLES[Math.floor(rand() * ROUTE_SAMPLES.length)];
    const ang = rand() * Math.PI * 2, rad = 4 + rand() * 31;
    const x = p[0] + Math.cos(ang) * rad, z = p[2] + Math.sin(ang) * rad;
    if (Math.hypot(x - LAKE_CENTER.x, z - LAKE_CENTER.z) < 16) continue;
    const gy = groundY(x, z);
    const alt = gy * ALT_SCALE + 2000;
    if (alt < 2000 || alt > 3800) continue;
    if (clearing(x,z)) continue;
    const size = .36 + rand() ** 2 * (alt > 2950 ? 4.4 : 1.7);
    const sy = size * (0.55 + rand() * 0.45);
    const sx = size * (0.8 + rand() * 0.5);
    const sz = size * (0.8 + rand() * 0.5);
    if (routeDistance(x, z) < 2.0 + Math.max(sx, sz)) continue;
    const item = {
      x, y: gy - sy * 0.25, z, sx, sy, sz,
      rx: rand() * Math.PI, ry: rand() * Math.PI * 2, rz: rand() * Math.PI,
      hue: rand() * 0.1, sat: 0.03 + rand() * 0.05, lit: 0.30 + rand() * 0.20,
    };
    (rand() < 0.5 ? itemsA : itemsB).push(item);
    placed++;
  }

  const fillInst = (geo, items) => {
    const inst = new THREE.InstancedMesh(geo, mat, items.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      e.set(it.rx, it.ry, it.rz,'YXZ'); q.setFromEuler(e);
      v.set(it.x, it.y, it.z); sc.set(it.sx, it.sy, it.sz);
      m.compose(v, q, sc);
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, c.setHSL(it.hue, it.sat, it.lit));
    });
    inst.castShadow = true;
    return inst;
  };
  const group = new THREE.Group();
  const cliffs=new THREE.Group();
  for(const source of [fillInst(geoTall,itemsA),fillInst(geoSlab,itemsB)]){
    const patches=detailCells(source,65);
    for(const cell of patches.children)cell.castShadow=true;
    cliffs.add(...patches.children.slice());
  }
  // Fractured walls follow the contour tangent. Keep the stone runs away
  // from both trails and from the southeast approach to the lake.
  const ribs=[];
  function outcrop(x,z,scale,landmark=false){
    const gx=(groundY(x+3,z)-groundY(x-3,z))/6;
    const gz=(groundY(x,z+3)-groundY(x,z-3))/6;
    const grade=Math.hypot(gx,gz);
    if(!landmark && (grade<.69||groundY(x,z)<64))return;
    const a=Math.atan2(gx,gz),alongX=Math.cos(a),alongZ=-Math.sin(a);
    const n=3+Math.floor(rand()*5);
    for(let j=0;j<n;j++){
      const w=scale*(.4+rand()*.85),h=w*(.8+rand()*1.82);
      const t=(j-n*.5)*scale*.93;
      const px=x+t*alongX+rand()*1.4,pz=z+t*alongZ+rand()*1.4;
      if(routeDistance(px,pz)<w*1.65+4||Math.hypot(px-LAKE_CENTER.x,pz-LAKE_CENTER.z)<15+w*1.25)continue;
      ribs.push({x:px,y:groundY(px,pz)-h*.31,z:pz,sx:w*1.3,sy:h,sz:w*.71,
        rx:-.23+rand()*.65,ry:a+rand()*.58,rz:-.35+rand()*.72,
        hue:.58+rand()*.07,sat:.035+rand()*.075,lit:.32+rand()*.21});
    }
  }
  for(let i=0;i<2700;i++){
   const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
   outcrop(p[0]+(rand()-.5)*550,p[2]+(rand()-.5)*550,1.5+rand()*5.5);
  }
  for(const [anchor,extent,count,scale] of [[byId.scree,68,137,2.6],[byId.array,49,47,3.6],[LAKE_CENTER,85,49,4.5],[byId.pyramid,51,31,3.4]]){
    for(let i=0;i<count;i++){
      const angle=rand()*6.283,dist=16+rand()*extent;
      outcrop(anchor.x+Math.cos(angle)*dist,anchor.z+Math.sin(angle)*dist,scale*(.4+.87*rand()),true);
    }
  }
  // The nine stone fields read as shelves of broken granite, with a thin
  // footpath left open along the spine. They share the existing rock batches.
  for(let i=0;i<1720;i++){
    const s=byId.scree.s-163+rand()*251;
    const a=routePointByDist(s),b=routePointByDist(s+1);
    const gap=(rand()<.5?-1:1)*(2.58+rand()**1.65*23);
    const w=.28+Math.abs(gap)*.052+rand()*.91;
    const x=a.x+(b.z-a.z)*gap,z=a.z-(b.x-a.x)*gap;
    if(routeDistance(x,z)<2+w*1.45)continue;
    ribs.push({x,z,y:groundY(x,z)-w*.16,sx:w*1.28,sy:w*(.4+.52*rand()),sz:w,
      rx:(rand()-.5)*.67,ry:rand()*1.6,rz:rand()*.52-.1,hue:.59,sat:.038,lit:.19+rand()*.30});
  }
  // Break up repeated spires with lower, split slabs, using the same
  // instance batches and texture coordinates as the steep walls.
  const wallShape=makeSculptedRockGeo(187,.97,1);
  const vertices=wallShape.attributes.position;
  for(let i=0;i<vertices.count;i++){
    const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
    vertices.setY(i, Math.min(y,.63+.16*x-.09*z));
    vertices.setX(i, x+.18*y);
  }
  wallShape.computeVertexNormals();
  const walls=detailCells(fillInst(wallShape,ribs),148);
  for(const cell of walls.children)cell.userData.range=475;
  cliffs.add(...walls.children.slice());
  group.add(cliffs);
  // 沿路径两侧分布碎石，近路细小、远路稍大。复用几何和材质。
  const chips = [];
  for (let i = 0; i < 14500; i++) {
    const d = rand() * (ROUTE_LENGTH - 1), p = routePointByDist(d), b = routePointByDist(d+1);
    const off = (rand() < .5 ? -1 : 1) * (.78 + rand() ** 2 * 5);
    const x = p.x - (b.z - p.z) * off, z = p.z + (b.x - p.x) * off;
    if (Math.hypot(x - LAKE_CENTER.x, z - LAKE_CENTER.z) < 11 || Math.abs(d-byId.brook.s)<14 || d<45 || d>ROUTE_LENGTH-20) continue;
    const size = (.04 + rand() ** 2 * .22) * Math.min(Math.abs(off), 3);
    chips.push({x, y: groundY(x,z), z, sx: size*1.4, sy:size*.85, sz:size,
      rx:rand(), ry:rand()*6.28, rz:rand(), hue:.08, sat:.07, lit:.29+rand()*.36 });
  }
  // Keep larger stones visible even on the lowest density preset.
  const chipShape = makeSculptedRockGeo(744, .7, 0);
  const blocks = chips.filter(it => it.sy >= .24 && routeDistance(it.x,it.z) > it.sx + .5);
  const solid = fillInst(chipShape, blocks);
  solid.castShadow = false;
  cliffs.add(...detailCells(solid).children.slice());
  const gravel = fillInst(chipShape, chips.filter(it => it.sy < .24));
  gravel.castShadow = false;
  const detail = detailCells(gravel);
  group.add(detail);
  return { group, detail, cliffs };
}

// ---------------- 玛尼堆路标（28 座 + 削切叠石 + 红布条） ----------------
export function buildCairns() {
  const rand = seededRand(20240602);
  const stoneGeo = makeSculptedRockGeo(303, 0.68, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.95, flatShading: true });
  const stickGeo = new THREE.CylinderGeometry(0.035, 0.05, 1.5, 5);
  stickGeo.translate(0, 0.75, 0);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 1 });
  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.78, 0.12, 0, 0.06, 0.54, 0.08], 3));
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.9, side: THREE.DoubleSide });

  const candidates = [];
  for (let s = 80; s < ROUTE_LENGTH - 40; s += 12) {
    const p = routePointByDist(s);
    if (groundY(p.x, p.z) * ALT_SCALE + 2000 >= 2950) candidates.push(p);
  }
  const total = Math.min(28, candidates.length);
  const spots = [];
  for (let i = 0; i < total; i++) {
    const p = candidates[Math.floor((i + 0.5) / total * candidates.length)];
    const side = i % 2 ? 1 : -1;
    const next = routePointByDist(p.s + 2);
    const offset = side * (1.55 + rand() * 0.7);
    const x = p.x - (next.z-p.z)*offset, z = p.z + (next.x-p.x)*offset;
    const gy = groundY(x, z);
    spots.push({ x, z, gy, ry: rand() * Math.PI * 2 });
  }

  const stones = new THREE.InstancedMesh(stoneGeo, stoneMat, spots.length * 4);
  const sticks = new THREE.InstancedMesh(stickGeo, stickMat, spots.length);
  const cloths = new THREE.InstancedMesh(clothGeo, clothMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const c = new THREE.Color();
  const sizes = [0.95, 0.68, 0.46, 0.30];
  let k = 0;
  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i];
    let stackH = 0;
    for (let j = 0; j < sizes.length; j++) {
      const size = sizes[j];
      e.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      q.setFromEuler(e);
      v.set(sp.x + (rand() - 0.5) * 0.16, sp.gy + stackH + size * 0.32, sp.z + (rand() - 0.5) * 0.16);
      sc.set(size, size * 0.72, size);
      m.compose(v, q, sc);
      stones.setMatrixAt(k, m);
      stones.setColorAt(k, c.setHSL(0.09, 0.05 + rand() * 0.04, 0.52 + rand() * 0.14));
      stackH += size * 0.55;
      k++;
    }
    q.setFromEuler(e.set(0, sp.ry, 0));
    v.set(sp.x, sp.gy + stackH, sp.z);
    sc.setScalar(1);
    m.compose(v, q, sc);
    sticks.setMatrixAt(i, m);
    v.set(sp.x + Math.sin(sp.ry) * 0.05, sp.gy + stackH + 0.95, sp.z + Math.cos(sp.ry) * 0.05);
    q.setFromEuler(e.set(0.2, sp.ry + 0.6, 0.15));
    m.compose(v, q, sc);
    cloths.setMatrixAt(i, m);
  }
  stones.castShadow = sticks.castShadow = true;
  const g = new THREE.Group();
  g.add(stones, sticks, cloths);
  return g;
}

// ---------------- 玩家自建路标玛尼堆（共享几何与材质，带反光红布条 + 夜光珠） ----------------
let playerCairnAssets = null;
function getPlayerCairnAssets() {
  if (playerCairnAssets) return playerCairnAssets;
  const stoneGeo = makeSculptedRockGeo(404, 0.68, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8d8b84, roughness: 0.94, flatShading: true });
  const stickGeo = new THREE.CylinderGeometry(0.032, 0.046, 1.55, 5);
  stickGeo.translate(0, 0.775, 0);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 1 });
  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.85, 0.14, 0, 0.06, 0.56, 0.08], 3));
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xd93829, emissive: 0x5c140d, emissiveIntensity: 0.65, roughness: 0.75, side: THREE.DoubleSide,
  });
  const beaconGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffd29d, emissive: 0xff9f52, emissiveIntensity: 1.5, roughness: 0.3, toneMapped: false,
  });
  playerCairnAssets = { stoneGeo, stoneMat, stickGeo, stickMat, clothGeo, clothMat, beaconGeo, beaconMat };
  return playerCairnAssets;
}

export function createPlayerCairnObject(x, z, seed = 1) {
  const a = getPlayerCairnAssets();
  const rand = seededRand(20260400 + (Math.round(x * 7 + z * 13 + seed * 31) & 0xffff));
  const gy = groundY(x, z);
  const g = new THREE.Group();
  g.position.set(x, gy, z);
  const sizes = [0.78, 0.56, 0.38, 0.24];
  let stackH = 0;
  for (const size of sizes) {
    const st = new THREE.Mesh(a.stoneGeo, a.stoneMat);
    st.scale.set(size, size * 0.7, size);
    st.position.set((rand() - 0.5) * 0.12, stackH + size * 0.32, (rand() - 0.5) * 0.12);
    st.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    st.castShadow = true;
    g.add(st);
    stackH += size * 0.54;
  }
  const ry = rand() * Math.PI * 2;
  const stick = new THREE.Mesh(a.stickGeo, a.stickMat);
  stick.position.y = stackH;
  stick.rotation.y = ry;
  stick.castShadow = true;
  g.add(stick);
  const cloth = new THREE.Mesh(a.clothGeo, a.clothMat);
  cloth.position.set(Math.sin(ry) * 0.04, stackH + 1.0, Math.cos(ry) * 0.04);
  cloth.rotation.set(0.18, ry + 0.5, 0.12);
  g.add(cloth);
  const beacon = new THREE.Mesh(a.beaconGeo, a.beaconMat);
  beacon.position.set(0, stackH + 1.56, 0);
  g.add(beacon);
  return g;
}

// ---------------- 手绘感松针枝簇贴图 + 秦岭冷杉 & 太白红杉林（告别硬圆锥，1800 棵 / 2 DrawCall） ----------------
// Use a rounded crown normal on both sides of each foliage card, and
// transmit a little skylight through the outer, thinner needle clusters.
function canopyLight(shader){
  shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',
    '#include <normal_fragment_begin>\n normal *= faceDirection;')
    .replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      float tip=abs(vMapUv.x-.5)*1.7+vMapUv.y*.71;
      float mottling=texture2D(uField,vAlpine.xy*.091+vAlpine.z*.053).g;
      float needles=texture2D(uField,vAlpine.xz*.11+vAlpine.y*vec2(.04,.23)).g;
      diffuseColor.rgb*=(.29+.61*tip+.72*mottling)*mix(.52,1.27,smoothstep(.28,.65,needles));
      totalEmissiveRadiance+=diffuseColor.rgb*(.016+.132*smoothstep(-.05,.21,uSunPath.y))*(.36+tip);
    `);
}
function makePineFoliageTexture() {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 640;
  const ctx = c.getContext('2d');
  const rand = seededRand(20260701);
  ctx.lineCap = 'round';
  function twig(x, y, dx, dy, width, shade) {
    ctx.strokeStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')';
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x + dx,y + dy); ctx.stroke();
  }
  twig(192, 6, 0, 626, 9, 98);
  for (let i = 34; i >= 0; i--) {
    const y = 8 + i * 15.5;
    for (const side of [-1,1]) {
      const half = (10 + 159 * Math.pow(i / 34, .86)) * (.32 + rand() * .68);
      const drop = half * (.15 + rand() * .46);
      const light = Math.round(134 + rand()*87 - i*.66);
      twig(192, y, side * half, drop, 4, light - 55);
      for (let j = 0; j < half; j += 3.4) {
        const t = j / half;
        const bx = 192 + side * j, by = y + t * drop;
        const h = (5 + rand() * 29) * (1 - .78 * t);
        const dx = side * h * (.16 + rand() * .55);
        twig(bx, by, dx, h, 4.6, light - 30);
        for (let k = 0; k < 7; k++) {
          const f = rand();
          twig(bx+dx*f, by+h*f, side*(rand()-.36)*15, rand()*14, 2, light + Math.floor(30*t+rand()*24));
        }
        twig(bx,by,side*8,-rand()*10,2.8,light+25);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 3 面交叉星形树冠卡（60° 均分，总仅 6 个三角形/棵，剪影丰满自然）
function makeCrossedFoliageGeo(w, h, yOffset) {
  const planes = 3;
  const pos = [], norm = [], uv = [], idx = [];
  for (let p = 0; p < planes; p++) {
    const a = (p / planes) * Math.PI;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const base = p * 4;
    pos.push(-dx, yOffset, -dz, dx, yOffset, dz, -dx, yOffset + h, -dz, dx, yOffset + h, dz);
    // 法线略微朝上，使树冠均匀承接天光与斜阳，不出现黑面硬折线
    for (let k = 0; k < 4; k++) {
      const radius = (k % 2 ? 1 : -1) * .36;
      norm.push(Math.cos(a)*radius, .68, Math.sin(a)*radius);
    }
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

export function buildTrees() {
  const rand = seededRand(20240603);
  const trunkGeo = new THREE.CylinderGeometry(0.085, 0.205, 3.8, 7);
  trunkGeo.translate(0, 1.5, 0);
  const foliageGeo = makeCrossedFoliageGeo(5.4, 8.6, 1.05);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  trunkMat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 radial=vec2(vAlpine.x+.39*vAlpine.z,vAlpine.z-.73*vAlpine.x);
      vec4 bark=texture2D(uField,radial*.49+vec2(.014,.032)*vAlpine.y);
      diffuseColor.rgb*=.59+bark.a*.86+bark.b*.61;
    `);
  };
  const foliageMat = new THREE.MeshStandardMaterial({
    map: makePineFoliageTexture(),
    color: 0xffffff,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.94,
    metalness: 0,
  });

  foliageMat.onBeforeCompile=canopyLight;
  // Sample the whole watershed in groves. Nearby stands get separate trunks,
  // distant stands use the trunk already painted into the crown.
  const spots=[];
  function plant(x,z,scale){
    if(Math.abs(x)>WORLD_W/2-30||Math.abs(z)>WORLD_D/2-30)return;
    const y=groundY(x,z),alt=y*ALT_SCALE+2000;
    const band=fbm(x*.012,z*.012,3);
    if(alt<1240||alt>3140+band*155||routeDistance(x,z)<4.25||clearing(x,z))return;
    const gx=(heightAt(x+2,z)-heightAt(x-2,z))*.25;
    const gz=(heightAt(x,z+2)-heightAt(x,z-2))*.25;
    const grade=Math.hypot(gx,gz);
    if(grade>1.12||grade>.61+rand()*.65||band<-.4)return;
    const high=smoothstep(2770,3200,alt);
    const isLarch=rand()<.05+.61*high+.27*band;
    const size=scale*(1-.54*high)*(.84+rand()*.44);
    spots.push({x,y,z,scale:size,ry:rand()*6.28,leanX:(rand()-.5)*.1,
      leanZ:(rand()-.5)*.11-high*.074,frost:high,tint:rand(),isLarch});
  }
  for(let i=0;i<6700;i++){
    const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
    const nearby=i<2300;
    const cx=nearby?p[0]+(rand()-.5)*92:(rand()-.5)*(WORLD_W-120);
    const cz=nearby?p[2]+(rand()-.5)*92:(rand()-.5)*(WORLD_D-90);
    const area=fbm(cx*.0031+3,cz*.0031,3);
    const radius=nearby?18:31+rand()*46;
    if(area<-.27||groundY(cx,cz)>166)continue;
    const trees=(nearby?10:26)*(1+area);
    for(let k=0;k<trees;k++){
      const a=rand()*Math.PI*2,d=radius*Math.sqrt(rand());
      plant(cx+Math.cos(a)*d,cz+Math.sin(a)*d,.48+rand()*.67);
    }
  }
  // A broad buffer around the path breaks up a straight corridor of trees.
  for(let i=0;i<1000;i++){
    const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
    const cx=p[0]+(rand()-.5)*650,cz=p[2]+(rand()-.5)*650;
    for(let j=0;j<15;j++)plant(cx+rand()*50,cz+rand()*50,.45+rand()*.53);
  }
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const c = new THREE.Color();
  spots.forEach((t, i) => {
    e.set(t.leanX, t.ry, t.leanZ); q.setFromEuler(e);
    v.set(t.x, t.y - 0.55, t.z);
    sc.set(t.scale, t.scale * (0.90 + t.tint * 0.24), t.scale);
    m.compose(v, q, sc);
    trunks.setMatrixAt(i, m);
    trunks.setColorAt(i, c.setHSL(0.07, 0.31, 0.093 + t.tint * 0.053));
    foliage.setMatrixAt(i, m);
    if (t.isLarch) {
      // 金秋太白红杉：苍金橙褐
      foliage.setColorAt(i, c.setHSL(0.072 + t.tint * 0.03, 0.67, 0.255 + t.tint * 0.125));
    } else {
      // 秦岭冷杉：深苍松绿，高海拔林线微带霜白灰绿
      foliage.setColorAt(i, c.setHSL(0.308 + t.tint * 0.071, Math.max(0.10, 0.30 - t.frost * 0.14), 0.087 + t.tint * 0.093 + t.frost * 0.052));
    }
  });
  trunks.receiveShadow = true;
  trunks.castShadow = true;
  foliage.castShadow = true;
  const g = new THREE.Group();
  for(const source of [trunks,foliage]){
    const cells=detailCells(source,320);
    for(const cell of cells.children)cell.userData.range=source===trunks?250:830;
    g.add(...cells.children.slice());
  }
  return g;
}

// ---------------- 风吹高山苔草丛（纤细尖叶草簇 + 顶点随风摇曳 Shader） ----------------
function makeGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const rand = seededRand(20260702);
  // 22 根由宽到尖的纤细高山弯草叶（外张扇形、尖端收锐，告别钝头葱管感）
  for (let i = 0; i < 22; i++) {
    const t = i / 21;
    const bx = 48 + t * 32 + (rand() - 0.5) * 8;
    const h = 18 + Math.sin(t * Math.PI) * 37 + rand() * 60;
    const fan = (t - 0.5) * 87 + (rand() - 0.5) * 20;
    const tipX = bx + fan;
    const tipY = 126 - h;
    const ctrlX = bx + fan * 0.35;
    const ctrlY = 126 - h * 0.62;
    const halfBase = .8 + rand() * 1.1;
    const grad = ctx.createLinearGradient(bx, 126, tipX, tipY);
    grad.addColorStop(0, 'rgba(118, 124, 96, 0.92)');
    grad.addColorStop(0.5, 'rgba(176, 182, 142, 0.95)');
    grad.addColorStop(1, 'rgba(228, 224, 188, 0.90)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - halfBase, 126);
    ctx.quadraticCurveTo(ctrlX - halfBase * 0.45, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + halfBase * 0.45, ctrlY, bx + halfBase, 126);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGrassTuftGeo() {
  // 低矮丰满的高山苔草比例（脚踝~小腿高，自然贴坡，不再像半人高大葱）
  const w = 1.22, h = 0.65;
  const pos = [], uv = [], idx = [];
  for (let p = 0; p < 2; p++) {
    const a = p * (Math.PI / 2) + 0.4;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const b = p * 4;
    pos.push(-dx, 0, -dz, dx, 0, dz, -dx, h, -dz, dx, h, dz);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

export function buildGrass() {
  const rand = seededRand(20240604);
  const geo = makeGrassTuftGeo();
  const grassUniforms = {
    uMap: { value: makeGrassTexture() },
    uTime: { value: 0 },
    uWind: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfff3de) },
    uSunIntensity: { value: 2.4 },
    uHemiSky: { value: new THREE.Color(0x9ac6ff) },
    uHemiGround: { value: new THREE.Color(0x59493a) },
    uHemiIntensity: { value: 1.2 },
    uFogColor: { value: new THREE.Color(0xcbe0f2) },
    uFogDensity: { value: 0.0015 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: grassUniforms,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime;
      uniform float uWind;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vFogDepth;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.55, 0.58, 0.42);
        #endif
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        // 仅叶梢随风摇曳（uv.y² 保证草根牢牢贴地不漂移）
        float tip = uv.y * uv.y;
        float sway = sin(uTime * (2.1 + uWind * 4.2) + worldPos.x * 0.14 + worldPos.z * 0.11);
        float gust = (0.14 + uWind * 0.52) * tip;
        worldPos.x += (sway * 0.65 + 0.35 + uWind * 0.45) * gust;
        worldPos.z += cos(uTime * 1.7 + worldPos.z * 0.13) * 0.35 * gust;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform float uHemiIntensity;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vFogDepth;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.40) discard;
        vec3 base = tex.rgb * vTint;
        // 柔和草叶受光，与草甸地面色调自然衔接（不发黑抢戏）
        float sunLit = max(uSunDir.y, 0.0) * (0.48 + 0.52 * vUv.y);
        vec3 light = uSunColor * (uSunIntensity * 0.38 * sunLit)
                   + mix(uHemiGround, uHemiSky, 0.55 + 0.40 * vUv.y) * (uHemiIntensity * 0.88);
        vec3 col = base * light * mix(.52,.93,smoothstep(.03,.5,uSunDir.y));
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const N = 44000;
  const inst = new THREE.InstancedMesh(geo, mat, N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const c = new THREE.Color();
  let placed = 0;
  for (let tries = 0; tries < 101000 && placed < N; tries++) {
    const p = ROUTE_SAMPLES[Math.floor(rand() * ROUTE_SAMPLES.length)];
    // 紧贴路线两侧与周边草甸成簇分布
    const spread = rand() < 0.82 ? 21 : 150;
    const x = p[0] + (rand() - 0.5) * spread, z = p[2] + (rand() - 0.5) * spread;
    const y = groundY(x, z);
    const alt = y * ALT_SCALE + 2000;
    if (alt < 2080 || alt > 3440) continue;
    // 避开整个土石山路踩踏带（草丛自然簇生于路沿两侧）
    if (routeDistance(x, z) < 1.35) continue;
    const e2 = 5;
    const slope = Math.hypot(heightAt(x + e2, z) - heightAt(x - e2, z), heightAt(x, z + e2) - heightAt(x, z - e2)) / (4 * e2);
    if (slope > 0.58) continue;
    if (fbm(x * 0.015 + 7, z * 0.015 + 2, 2) < -0.22) continue;
    e.set(0, rand() * Math.PI * 2, 0);
    q.setFromEuler(e);
    v.set(x, y - 0.06, z);
    const sc = (.51 + rand() * .93)*(1-.47*smoothstep(3150,3440,alt));
    s.set(sc, sc * (0.75 + rand() * 0.45), sc);
    m.compose(v, q, s);
    // 将草根投到局部切平面，陡坡两侧也能扎进地面。
    const gx = groundY(x+.5,z) - groundY(x-.5,z);
    const gz = groundY(x,z+.5) - groundY(x,z-.5);
    const a = m.elements;
    a[1] = gx*a[0] + gz*a[2];
    a[9] = gx*a[8] + gz*a[10];
    inst.setMatrixAt(placed, m);
    // 海拔越高越偏秋黄枯草，低谷偏柔绿高山草甸，与地形色带融为一体
    const gold = smoothstep(2450, 3080, alt);
    const hue = 0.14 - gold * 0.034 + (rand() - 0.5) * 0.06;
    inst.setColorAt(placed, c.setHSL(hue, 0.42 - gold * 0.08, 0.288 + rand() * 0.196));
    placed++;
  }
  inst.count = placed;
  return { mesh: detailCells(inst), uniforms: grassUniforms };
}
// Low juniper, fallen wood and scattered larch leaves, batched by area.
export function groundCover(){
 const rand=seededRand(46191);
 const group=new THREE.Group();
 const shrub=[],timber=[],litter=[];
 const prop=new THREE.Object3D(),c=new THREE.Color();
 const put=(list,x,y,z,w,h,d,rx,ry,rz,color)=>{
   prop.position.set(x,y,z);prop.rotation.set(rx,ry,rz,'YXZ');prop.scale.set(w,h,d);
   prop.updateMatrix();list.push([prop.matrix.clone(),color.clone()]);
 };
 for(let i=0;i<4900;i++){
   const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
   const x=p[0]+(rand()-.5)*47,z=p[2]+(rand()-.5)*47;
   const y=groundY(x,z),alt=y*ALT_SCALE+2000,r=routeDistance(x,z);
   if(alt>3440||r<2.6||clearing(x,z)||fbm(x*.06,z*.06,2)<-.23)continue;
   if(alt<2920&&r>4&&rand()<.15){
     const a=rand()*Math.PI,l=1.5+rand()*2.3,dx=Math.sin(a)*l*.5,dz=Math.cos(a)*l*.5;
     const h=groundY(x+dx,z+dz),b=groundY(x-dx,z-dz);
     if(Math.abs(h-b)>l*.52 || Math.abs((h+b)/2-y)>.25)continue;
     const w=.105+.106*rand();
     put(timber,x,(h+b)*.5+w*.44,z,w,Math.hypot(l,h-b),w,Math.PI/2-Math.atan2(h-b,l),a,0,c.setHSL(.074,.32,.087+rand()*.038));
   }else{
     const gold=rand()<.13+(alt>2840?.15:0),s=.31+rand()*.64;
     for(let k=0;k<3;k++){
       const xx=x+(rand()-.5)*1.47,zz=z+(rand()-.5)*1.47;
       const h=s*(.46+rand()*.43)*(1-.33*smoothstep(3060,3400,alt));
       put(shrub,xx,groundY(xx,zz)-.11,zz,s*1.24,h,s,0,rand()*6.28,0,c.setHSL(gold?.079+rand()*.03:.218+rand()*.079,gold?.74:.31,(gold?.22:.105)+rand()*.071));
     }
   }
 }
 for(let i=0;i<1750;i++){
   const d=rand()*(ROUTE_LENGTH-2),a=routePointByDist(d),b=routePointByDist(d+1);
   if(a.y>131||Math.abs(d-byId.brook.s)<11)continue;
   const offset=(rand()-.5)*6;
   for(let j=0;j<11;j++){
     const x=a.x+(b.z-a.z)*offset+rand()-.5,z=a.z-(b.x-a.x)*offset+rand()-.5;
     const y=groundY(x,z);
     const gx=(groundY(x+.12,z)-groundY(x-.12,z))/.24;
     const gz=(groundY(x,z+.12)-groundY(x,z-.12))/.24;
     const angle=rand()*6.283;
     const h=.043+rand()*.091;
     put(litter,x,y+.014,z,h*.41,.01,h,-Math.atan(Math.sin(angle)*gx+Math.cos(angle)*gz),angle,Math.atan(Math.cos(angle)*gx-Math.sin(angle)*gz),c.setHSL(.065+.056*rand(),.52,.12+rand()*.27));
   }
 }
 const foliageMat=new THREE.MeshStandardMaterial({map:makePineFoliageTexture(),alphaTest:.33,side:THREE.DoubleSide,roughness:1});
 foliageMat.onBeforeCompile=canopyLight;
 for(const [list,geo,mat,range] of [
   [shrub,makeCrossedFoliageGeo(2,1.75,0),foliageMat,95],
   [timber,new THREE.CylinderGeometry(.78,1,1,7),new THREE.MeshStandardMaterial({roughness:1}),110],
   [litter,new THREE.OctahedronGeometry(1),new THREE.MeshStandardMaterial({roughness:1}),30]]){
   const batch=new THREE.InstancedMesh(geo,mat,list.length);
   list.forEach(([m,t],i)=>{batch.setMatrixAt(i,m);batch.setColorAt(i,t)});
   batch.castShadow=list!==litter;batch.receiveShadow=true;
   const cells=detailCells(batch,75);
   for(const mesh of cells.children)mesh.userData.range=range;
   group.add(...cells.children.slice());
 }
 return group;
}
