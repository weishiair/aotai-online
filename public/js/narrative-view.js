// v1.3 静态叙事与环境痕迹渲染。
// 只由固定锚点（sites.js CLUE_NODES / ENV_TRACES）和稳定 ID 驱动；贴地按 surface(x,z) 计算，
// 不随风雪、队友求救、他人调查或读档清除。纯模块：不访问 window，不加载外部模型或贴图。
import * as THREE from 'three';
import { makeOutfit } from './outfit.js';
import { HUMAN_SCALE, HIKER_HEIGHT } from './player.js';
import { groundY } from './relief.js';
import { CLUE_NODES, ENV_TRACES, STORIES } from '../shared/sites.js';
import { ALT_SCALE, routePointByDist } from '../shared/mountain.js';

export const INTERACT_RANGE = 14; // 与 room.js narrativeAction 一致（场景单位）
export const PROMPT_RANGE = 12; // 提示 sprite 出现距离，留出服务端判定余量
export const NEAR_DETAIL_RANGE = 85; // 近处细节 / 远处轮廓分界
export const FAR_SILHOUETTE_RANGE = 235; // 超出后整体隐藏，控制 draw calls

const FIGURE_KINDS = new Set(['figure', 'figureLamp', 'figureSit']);
const HUMAN_SITE_KINDS = new Set(['tornTent', 'figure', 'figureLamp', 'cloth', 'figureSit', 'memorialStone']);
const PROMPT_MAT_UNLIT = { fog: true };

// 纯函数：简化模式下各节点实际呈现的外观类别（供 main 与规则测试直接验证）。
// 文本、ID、位置与故事归属完全不变，也不产生任何奖励或消耗。
export function narrativeAppearance(kind, simplifyVictims = false) {
  const baseKind = String(kind || '');
  const hasFigure = FIGURE_KINDS.has(baseKind);
  if (simplifyVictims && hasFigure) {
    const replacement = baseKind === 'figureLamp' ? 'cairn+pack' : baseKind === 'figureSit' ? 'cairn+pack' : 'snowCover';
    return { baseKind, kind: replacement, humanFigure: false, simplified: true, preservesText: true };
  }
  return { baseKind, kind: baseKind, humanFigure: hasFigure, simplified: false, preservesText: true };
}

export function isFigureNodeKind(kind) {
  return FIGURE_KINDS.has(kind);
}

// 纯数据函数：给定 CLUE_NODES / ENV_TRACES 中的一项与 simplifyVictims 开关，返回展示视图。
// 保证 text/title/id/x/z/story 不变，简化只替换外观标记（humanFigure=false），不产生奖励或清除线索。
export function describeNarrativeNode(node, simplifyVictims = false) {
  if (!node || typeof node !== 'object') return null;
  const app = narrativeAppearance(node.kind, simplifyVictims);
  return {
    id: node.id,
    title: node.title ?? node.label ?? '',
    text: node.text ?? node.label ?? '',
    story: node.story ?? null,
    kind: node.kind,
    appearance: app.kind,
    humanFigure: app.humanFigure,
    simplified: app.simplified,
    preservesText: true,
    x: node.x,
    z: node.z,
  };
}

// 完整锚点列表（每次调用返回浅拷贝元数据，避免外部修改 sites.js 固定锚点）。
export function narrativeAnchors() {
  return allAnchorDefs().map((n) => ({
    id: n.id, story: n.story || null, kind: n.kind, title: n.title, text: n.text, x: n.x, z: n.z,
    isTrace: !!n.isTrace,
  }));
}

let cachedDefs = null;
function allAnchorDefs() {
  if (cachedDefs) return cachedDefs;
  cachedDefs = [
    ...CLUE_NODES.map((n) => ({ ...n, isTrace: false, label: n.title })),
    ...ENV_TRACES.map((t) => ({
      ...t, order: 0, isTrace: true,
    })),
  ];
  return cachedDefs;
}

// ---------------- 共享低模几何与材质（整个实例只创建一次） ----------------
function createSharedAssets() {
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0.04, flatShading: true, ...extra });
  const M = {
    canvasOld: std(0x5d6650, { side: THREE.DoubleSide }),
    canvasTear: std(0x4c5442, { side: THREE.DoubleSide }),
    canvasTrim: std(0x7b5c3c, { side: THREE.DoubleSide }),
    snow: std(0xe8eef4, { roughness: 0.95 }),
    snowShade: std(0xcfdbe6, { roughness: 0.96 }),
    pole: std(0x3c4248, { metalness: 0.35, roughness: 0.55 }),
    rock: std(0x666b72),
    rockDark: std(0x4c525b),
    stoneLight: std(0x7d838b),
    stoneWarm: std(0x726b63),
    print: std(0x362d26, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    boot: std(0x2b2724),
    glove: std(0x8a4f38),
    gloveCuff: std(0x4e3a30),
    pack: std(0x5b5a3f),
    packStrap: std(0x36362b),
    packAccent: std(0x7c5936),
    metal: std(0x767e85, { metalness: 0.55, roughness: 0.42 }),
    metalDark: std(0x454c52, { metalness: 0.5, roughness: 0.5 }),
    canister: std(0x4f7f84, { metalness: 0.3, roughness: 0.55 }),
    labelCream: std(0xd8d2be, { roughness: 0.9 }),
    paper: std(0xe6dec8, { roughness: 0.92, side: THREE.DoubleSide }),
    ink: std(0x3a3d42, { roughness: 0.95 }),
    photoFrame: std(0x4a3b2f, { roughness: 0.9 }),
    wood: std(0x5e4b3a),
    bark: std(0x4b3d32),
    pine: std(0x33493d, { side: THREE.DoubleSide }),
    clothFaded: std(0xa65a44, { side: THREE.DoubleSide, roughness: 0.96 }),
    reflective: new THREE.MeshStandardMaterial({
      color: 0xbfe9ff, emissive: 0x8fd8ff, emissiveIntensity: 0.35, metalness: 0.7, roughness: 0.25,
    }),
    glint: new THREE.MeshBasicMaterial({ color: 0xc9f0ff, transparent: true, opacity: 0.55, ...PROMPT_MAT_UNLIT }),
  };

  const G = {};
  G.box = new THREE.BoxGeometry(1, 1, 1);
  G.cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 7);
  G.cyl6 = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
  G.cone = new THREE.ConeGeometry(0.5, 1, 6);
  G.rock = new THREE.DodecahedronGeometry(1, 1);
  const pos = G.rock.attributes.position;
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const rough = 1 + .09*Math.sin(12*x+7*y-5*z) + .05*Math.sin(12*z+7*y);
    pos.setXYZ(i, x*rough, Math.min(.79,y*rough+x*.16), z*rough);
  }
  G.rock.computeVertexNormals();
  G.stone = new THREE.DodecahedronGeometry(1, 0).scale(1, 0.52, 0.82);
  G.head = new THREE.IcosahedronGeometry(0.5, 1);
  G.mound = new THREE.SphereGeometry(1, 9, 5, 0, Math.PI * 2, 0, Math.PI * 0.5);

  // 撕裂帐篷前片：带锯齿破口，一半坍塌
  G.tentPanelTorn = makeTornPanelGeo(2.7, 1.55);
  // 倒伏半坡帐面
  G.tentPanelSlump = makeQuadGeo([
    [-1.45, 0, -1.55], [1.45, 0, -1.55], [1.35, 0.95, -1.25], [-1.35, 1.12, -1.2],
  ]);
  // Separate tread and heel. Each step is aligned to its own patch of ground.
  G.footprint = mergeBufferGeos([
    new THREE.CylinderGeometry(.5,.5,1,10).scale(.093,.006,.12).translate(0,0,-.04),
    new THREE.CylinderGeometry(.5,.5,1,8).scale(.078,.006,.061).translate(0,0,.067),
  ]);

  return { M, G };
}

function makeQuadGeo(pts) {
  const pos = new Float32Array([
    ...pts[0], ...pts[1], ...pts[2],
    ...pts[0], ...pts[2], ...pts[3],
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeTornPanelGeo(width, height) {
  // 左半完整、右下撕裂成参差缺口的两片布面，张口露出内部黑暗，但无血腥元素
  const hw = width / 2;
  const main = makeQuadGeo([
    [-hw, 0, 0], [0.18, 0, 0], [0.1, height * 0.62, 0.02], [-hw * 0.86, height, 0],
  ]);
  const strip = makeQuadGeo([
    [0.18, 0, 0], [hw * 0.52, 0.08, 0.03], [hw * 0.36, height * 0.32, 0.03], [0.1, height * 0.62, 0.02],
  ]);
  const ridgeFlap = makeQuadGeo([
    [-hw * 0.86, height, 0], [0.1, height * 0.62, 0.02], [0.24, height * 0.95, -0.04], [-hw * 0.7, height * 1.04, -0.02],
  ]);
  return mergeBufferGeos([main, strip, ridgeFlap]);
}

// 将多个 BufferGeometry（position/normal，可选 index）合并为单个非索引 BufferGeometry
function mergeBufferGeos(list) {
  const chunks = [];
  let count = 0;
  for (const g of list) {
    const ng = g.index ? g.toNonIndexed() : g;
    chunks.push(ng);
    count += ng.attributes.position.count;
  }
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  let offset = 0;
  for (const c of chunks) {
    pos.set(c.attributes.position.array, offset * 3);
    if (c.attributes.normal) norm.set(c.attributes.normal.array, offset * 3);
    offset += c.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.computeBoundingSphere();
  return geo;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

// 同材质多零件合并为单个几何（供 far 轮廓与合并细节使用）
function mergeBoxesParts(parts) {
  const geos = [];
  for (const p of parts) {
    const g = (p.geo || pGeometryBox()).clone();
    _e.set(p.rx || 0, p.ry || 0, p.rz || 0);
    _q.setFromEuler(_e);
    _v.set(p.x || 0, p.y || 0, p.z || 0);
    _s.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
    _m4.compose(_v, _q, _s);
    g.applyMatrix4(_m4);
    geos.push(g);
  }
  const merged = mergeBufferGeos(geos);
  geos.forEach((g) => g.dispose());
  return merged;
}
function pGeometryBox() {
  return mergeBoxesParts.box || (mergeBoxesParts.box = new THREE.BoxGeometry(1, 1, 1));
}

// 小工具：在指定父节点放置一个共享几何 + 共享材质的 Mesh，位置均为相对局部坐标
function addMesh(parent, geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  m.castShadow = false;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function addBox(parent, mat, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  return addMesh(parent, BOX(), mat, x, y, z, sx, sy, sz, rx, ry, rz);
}
let UNIT_BOX = null;
function BOX() {
  if (!UNIT_BOX) UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
  return UNIT_BOX;
}

// 石堆（共享 stones 几何与材质，1 组 5~8 块扁石）
function buildCairnGroup(G, M, scale = 1, stoneCount = 6, seedOffset = 0) {
  const g = new THREE.Group();
  let y = 0;
  for (let i = 0; i < stoneCount; i++) {
    const t = i / stoneCount;
    const w = scale * (0.78 - t * 0.42) * (0.92 + 0.14 * Math.sin(i * 2.3 + seedOffset));
    const h = scale * (0.24 - t * 0.08);
    addMesh(g, G.stone, i % 3 === 0 ? M.stoneWarm : i % 2 ? M.rock : M.stoneLight,
      Math.sin(i * 1.9 + seedOffset) * 0.035 * scale, y + h * 0.42, Math.cos(i * 1.7 + seedOffset) * 0.03 * scale,
      w, h, w * 0.88, 0.03 * Math.sin(i + seedOffset), i * 0.85 + seedOffset, 0.02 * Math.cos(i));
    y += h * 0.72;
  }
  return g;
}

// 贴地姿态：按锚点中心地形高度落脚，并根据前后左右坡向轻微对齐俯仰/横滚，避免斜坡穿插或悬空
function placeGroupOnSlope(group, surface, x, z, yaw = 0, halfLen = 0.8, maxTilt = 0.42) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const y = surface(x, z);
  const hx1 = x + sin * halfLen, hz1 = z + cos * halfLen;
  const hx0 = x - sin * halfLen, hz0 = z - cos * halfLen;
  const wx1 = x + cos * halfLen, wz1 = z - sin * halfLen;
  const wx0 = x - cos * halfLen, wz0 = z + sin * halfLen;
  const pitch = Math.atan2(surface(hx0, hz0) - surface(hx1, hz1), halfLen * 2);
  const roll = Math.atan2(surface(wx1, wz1) - surface(wx0, wz0), halfLen * 2);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  group.position.set(x, y, z);
  group.rotation.order = 'YXZ';
  group.rotation.set(clamp(pitch, -maxTilt, maxTilt), yaw, clamp(roll, -maxTilt, maxTilt));
  return y;
}

// 与行者共用关节、服装与身高。以髋部为支点摆姿，再按最低接触点落地。
function buildRestingFigure(G, M, pose) {
  const group = new THREE.Group(), pivot = new THREE.Group();
  group.add(pivot);
  const curl = pose === 'curl', sit = pose === 'sit';
  const {body, upper, headGroup, headlamp, bag, arms, legs} =
    makeOutfit(curl ? 0x425465 : sit ? 0x5d6453 : 0x785144, 'light');
  group.name = 'resting-' + pose;
  pivot.add(body);
  const scale = HIKER_HEIGHT / HUMAN_SCALE / 2.268;
  body.scale.setScalar(scale);
  body.position.y = -1.035 * scale;
  headlamp.removeFromParent();
  headlamp.material.dispose();
  if (!curl) bag.removeFromParent();
  if (curl) pivot.rotation.z = Math.PI / 2;
  upper.rotation.set(curl ? .28 : sit ? .41 : -1.32, sit ? -.13 : .06, sit ? -.16 : 0);
  headGroup.rotation.set(sit ? .58 : .36, curl ? .22 : -.32, curl ? -.22 : .18);
  for (const {hip,knee,ankle,side} of legs) {
    const bent = side > 0;
    hip.rotation.set(curl ? (bent ? -1.14 : -.73) : bent ? -2.12 : -1.71,
      curl ? 0 : side * .17, curl ? -.11 : side * .07);
    knee.rotation.x = curl ? (bent ? 1.48 : 1.17) : bent ? 1.03 : .29;
    ankle.rotation.set(.14, side * .13, side * .11);
  }
  for (const {shoulder,elbow,stick,side} of arms) {
    stick.removeFromParent();
    shoulder.rotation.set(curl ? -1.27 : sit ? -.85 : -.2, -side * .22,
      curl ? (side > 0 ? -.58 : .06) : side * (sit ? .06 : .34));
    elbow.rotation.set(curl ? -1.29 : sit ? -.68 : side > 0 ? -.97 : -.21, 0, -side*.26);
  }
  if (!curl && !sit) {
    // 缝在袖口的反光条随前臂转动。
    for (const {elbow} of arms) addMesh(elbow,G.cyl,M.reflective,0,-.21,0,.214,.052,.222);
  }
  pivot.position.y = -new THREE.Box3().setFromObject(pivot, true).min.y - .018;
  pivot.updateMatrixWorld(true);
  const snowCaps = [];
  // 从朝上的衣料表面取落雪点，避免雪片随肢体翻转或悬空。
  for (const joint of [headGroup, arms[0].shoulder, legs[0].hip, legs[1].hip]) {
    const mesh = joint.children.find(child => child.isMesh);
    if (!mesh) continue;
    const box = new THREE.Box3().setFromObject(mesh, true);
    const pt = box.getCenter(new THREE.Vector3());
    const cap = addMesh(group, G.mound, M.snow, pt.x, box.max.y-.048, pt.z,
      (box.max.x-box.min.x)*.41,.065,(box.max.z-box.min.z)*.4);
    snowCaps.push({mesh:cap, baseY:cap.scale.y, baseYPos:cap.position.y});
  }
  return {group, snowCaps};
}

// 旧背包（可独立放在 simplify 或坐姿节点旁）
function buildBackpack(G, M) {
  const g = new THREE.Group();
  addBox(g, M.pack, 0, 0.28, 0, 0.42, 0.52, 0.28, -0.12, 0, 0);
  addBox(g, M.packAccent, 0, 0.5, -0.01, 0.4, 0.11, 0.29, -0.12, 0, 0);
  addBox(g, M.packStrap, -0.12, 0.28, -0.15, 0.05, 0.48, 0.03, -0.12, 0, 0);
  addBox(g, M.packStrap, 0.12, 0.28, -0.15, 0.05, 0.48, 0.03, -0.12, 0, 0);
  addBox(g, M.pack, 0.23, 0.2, 0.02, 0.12, 0.24, 0.2); // 侧袋
  return g;
}

function addMound(parent, G, M, x, z, sx, sy, sz, mat = M.snow) {
  return addMesh(parent, G.mound, mat, x, sy * 0.12 - 0.03, z, sx, sy, sz);
}

export function initNarrative(scene, surface = groundY) {
  const surfaceFn = typeof surface === 'function' ? surface : groundY;
  const { G, M } = createSharedAssets();
  // 自有局部单位盒几何（dispose 时与模块级共享分开管理）
  const localBox = new THREE.BoxGeometry(1, 1, 1);
  const root = new THREE.Group();
  root.name = 'narrative-static';
  scene?.add?.(root);

  let simplifyDefault = false;
  let disposed = false;
  const disposables = new Set([localBox]);
  Object.values(G).forEach((g) => disposables.add(g));
  Object.values(M).forEach((m) => disposables.add(m));

  // 在局部坐标里替换 UNIT_BOX 引用为 localBox，确保 dispose 不释放模块外共享资源
  function meshIn(parent, geo, mat, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    return addMesh(parent, geo === UNIT_BOX ? localBox : geo, mat, x, y, z, sx, sy, sz, rx, ry, rz);
  }
  function box(parent, mat, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    return meshIn(parent, localBox, mat, x, y, z, sx, sy, sz, rx, ry, rz);
  }

  const defs = allAnchorDefs();
  const entries = defs.map((def, idx) => buildEntry(def, idx));
  let totalMeshes = 0;
  root.traverse((o) => { if (o.isMesh || o.isInstancedMesh) totalMeshes++; });

  // ---------------- 各类型低模构造 ----------------
  function buildEntry(def, idx) {
    const anchor = new THREE.Group();
    anchor.name = 'narrative-' + def.id;
    anchor.userData.storyNodeId = def.id;
    root.add(anchor);

    let yaw = (idx * 1.37) % (Math.PI * 2);
    if (def.s != null) {
      const p0 = routePointByDist(Math.max(0, def.s - 8));
      const p1 = routePointByDist(def.s + 8);
      // 面向来路方向（沿路线切线指向 s 减小一侧）
      yaw = Math.atan2(p0.x - p1.x, p0.z - p1.z) + (def.dx >= 0 ? -0.55 : 0.55);
    }

    // 近景细节层 / 远景轮廓层 / 人物层 / 简化覆盖层（全部在 anchor 局部原点，由 anchor 承担平移与旋转）
    const near = new THREE.Group();
    const far = new THREE.Group();
    const detailClose = new THREE.Group(); // 仅 < 24 单位显示的小细节
    const figures = new THREE.Group(); // 简化模式下整体隐藏的人物轮廓
    const simplified = new THREE.Group(); // 简化模式替代物（覆盖物 / 纪念石 / 背包）
    near.add(detailClose, figures, simplified);
    anchor.add(near, far);

    const y0 = surfaceFn(def.x, def.z);
    const snowCaps = [];
    const flutter = [];
    let lampGlint = null;

    switch (def.kind) {
      case 'tornTent': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 1.5);
        box(near, M.canvasOld, -0.72, 0.56, 0, 0.04, 1.58, 3.1, 0, 0, 0.79); // 左坡帐布
        box(near, M.canvasTear, 0.76, 0.38, 0.18, 0.04, 1.52, 2.8, 0.05, 0.08, 1.18); // 坍塌右坡贴雪
        meshIn(near, G.tentPanelTorn, M.canvasOld, 0, 0.02, 1.52, 1, 1, 1, 0, 0, -0.05); // 撕裂门片
        meshIn(near, G.tentPanelTorn, M.canvasTear, 0.06, 0.01, -1.48, 0.95, 0.86, 1, 0, Math.PI, 0.07);
        // 弯折帐杆（一立一倒）
        meshIn(near, G.cyl6, M.pole, -0.04, 0.62, 1.5, 0.055, 1.32, 0.055, 0.05, 0, -0.18);
        meshIn(near, G.cyl6, M.pole, 0.42, 0.12, -1.25, 0.05, 1.4, 0.05, Math.PI * 0.46, 0.3, 0);
        // 风绳与雪堆压住裙边（贴地）
        box(near, M.canvasTrim, -1.48, 0.05, 1.45, 0.04, 0.04, 1.1, 0, -0.45, 0);
        addMound(near, G, M, -1.05, 0.2, 0.85, 0.34, 1.65);
        addMound(near, G, M, 0.95, -0.5, 1.05, 0.4, 1.35);
        addMound(near, G, M, 0.15, 1.7, 0.8, 0.24, 0.5, M.snowShade);
        // 帐口半埋的日记本（细节层）
        box(detailClose, M.photoFrame, -0.35, 0.06, 2.05, 0.26, 0.045, 0.34, 0, 0.38, 0);
        box(detailClose, M.paper, -0.35, 0.087, 2.05, 0.22, 0.012, 0.29, 0, 0.38, 0);
        buildFarTent(far);
      }
        break;

      case 'figure': {
        // 人物侧卧蜷伏在背风石前侧（石头退到侧后方，不遮挡人物正面与手套）
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 1.0);
        meshIn(near, G.rock, M.rockDark, -1.7, 0.32, -1.15, 0.95, 0.72, 0.85, 0.12, 0.6, 0.08);
        meshIn(near, G.rock, M.rock, -2.45, 0.2, -0.85, 0.55, 0.42, 0.5, 0.1, 1.3, 0);
        const fig = buildRestingFigure(G, M, 'curl');
        figures.add(fig.group);
        fig.group.position.set(0.15, 0.01, 0.1);
        snowCaps.push(...fig.snowCaps);
        // 旧手套：拳套 + 拇指 + 袖口（放在人物前侧雪地，清晰可见）
        const glove = new THREE.Group();
        meshIn(glove, G.head, M.glove, 0, .046, 0, .15, .082, .205);
        for (let i=0;i<4;i++)
          meshIn(glove, G.head, M.glove, (i-1.5)*.032, .043, .093, .041, .052, .13-.013*Math.abs(i-1));
        meshIn(glove, G.head, M.glove, -.075, .042, .038, .056, .056, .11, 0, -.55);
        meshIn(glove, G.cyl, M.gloveCuff, 0, .046, -.087, .132, .078, .086, Math.PI/2);
        glove.position.set(-0.55, 0, 0.85);
        glove.rotation.y = 0.6;
        near.add(glove);
        addMound(near, G, M, -1.1, -0.35, 0.6, 0.14, 0.45);
        // 简化替代：覆雪帆布卷 + 无字小纪念石
        box(simplified, M.canvasOld, 0.12, 0.16, 0.12, 1.05, 0.28, 0.56, 0, 0.15, 0);
        addMound(simplified, G, M, 0.12, 0.12, 0.56, 0.24, 0.34);
        simplified.add(buildCairnGroup(G, M, 0.66, 5, 1));
        simplified.children.at(-1).position.set(-0.85, 0, 0.25);
        buildFarLump(far, 0.95, 0.36, 1.35);
      }
        break;

      case 'lampShell': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.6);
        // 垫脚平石，保证灯壳与照片在陡坡上不悬空也不埋进土里
        meshIn(near, G.stone, M.stoneLight, 0, 0.04, 0, 0.78, 0.2, 0.68, 0.04, 0.3, 0);
        const lamp = new THREE.Group();
        lamp.position.set(-0.1, 0.16, 0.02);
        lamp.rotation.set(0.18, 0.4, -0.24); // 歪倒灯壳
        near.add(lamp);
        meshIn(lamp, G.cyl, M.metalDark, 0, 0.04, 0, 0.24, 0.08, 0.24); // 底座
        meshIn(lamp, G.cyl, M.metal, 0, 0.34, 0, 0.2, 0.05, 0.2); // 顶盖
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.4;
          meshIn(lamp, G.cyl6, M.metal, Math.cos(a) * 0.095, 0.19, Math.sin(a) * 0.095, 0.022, 0.27, 0.022);
        }
        meshIn(lamp, G.cyl, M.glint, 0, 0.18, 0, 0.13, 0.18, 0.13); // 微弱残光玻璃芯
        lampGlint = lamp.children.at(-1);
        box(detailClose, M.packStrap, -0.02, 0.14, 0.26, 0.03, 0.03, 0.36, 0.15, 0.4, 0);
        // 残缺合照：相框 + 斜倚白纸片 + 撕去一角
        box(detailClose, M.photoFrame, 0.32, 0.22, -0.12, 0.34, 0.26, 0.025, -0.28, -0.3, 0.06);
        box(detailClose, M.paper, 0.32, 0.225, -0.105, 0.28, 0.2, 0.012, -0.28, -0.3, 0.06);
        meshIn(near, G.rock, M.rockDark, 1.1, 0.2, -0.8, 0.85, 0.6, 0.7, 0.1, 0.7, 0.2);
        addMound(near, G, M, -0.55, 0.45, 0.55, 0.2, 0.45);
        buildFarLump(far, 0.4, 0.3, 0.4);
      }
        break;

      case 'figureLamp': {
        // 面向路线来路：人物与反光带面向路线切线方向，岩石退到背路一侧（石缝朝向来路）
        const openYaw = def.s != null
          ? Math.atan2(
            routePointByDist(Math.max(0, def.s - 12)).x - routePointByDist(def.s + 12).x,
            routePointByDist(Math.max(0, def.s - 12)).z - routePointByDist(def.s + 12).z,
          ) + (def.dx >= 0 ? -1.1 : 1.1)
          : yaw;
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, openYaw, 1.4);
        // 岩缝两侧护石分列左右（退到 ±3m 外，绝不遮挡正面视线），后石仅作低矮背景
        meshIn(near, G.rock, M.rockDark, -3.2, 0.35, -0.4, 0.8, 0.85, 0.85, 0.08, 0.4, -0.06);
        meshIn(near, G.rock, M.rock, 3.2, 0.35, -0.4, 0.8, 0.85, 0.85, -0.06, -0.5, 0.08);
        meshIn(near, G.rock, M.rockDark, 0, -0.05, -3.6, 1.6, 0.36, 0.55, 0.05, 0.05, 0);
        // 人物半躺蜷在岩缝前缘，面向来路 +Z
        const fig = buildRestingFigure(G, M, 'recline');
        figures.add(fig.group);
        fig.group.position.set(0, 0, 0.2);
        snowCaps.push(...fig.snowCaps);
        // 相片另一半（岩缝前雪地）
        box(near, M.photoFrame, 0.95, 0.04, 1.45, 0.28, 0.025, 0.22, 0, -0.45, 0);
        box(detailClose, M.paper, 0.95, 0.06, 1.45, 0.22, 0.01, 0.16, 0, -0.45, 0);
        // 简化替代：纪念石堆与背包
        simplified.add(buildCairnGroup(G, M, 0.9, 6, 2));
        simplified.children.at(-1).position.set(0, 0, 0.55);
        const p = buildBackpack(G, M);
        p.position.set(0.82, 0, 0.95);
        p.rotation.y = -0.35;
        simplified.add(p);
        buildFarLump(far, 2.8, 1.25, 1.4);
      }
        break;

      case 'cloth': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 1.0);
        // 自带一株原创低模枯枝松/杉小树（保证布条总挂在树上，不依赖随机树林位置）
        meshIn(near, G.cyl6, M.bark, 0, 1.65, 0, 0.28, 3.4, 0.24, 0.03, 0, -0.03);
        // 树枝（布条挂在向路一侧横枝）
        meshIn(near, G.cyl6, M.bark, 0.42, 2.55, 0.1, 0.075, 1.05, 0.075, 0, 0.25, -1.18);
        meshIn(near, G.cyl6, M.bark, -0.4, 2.15, -0.15, 0.07, 0.95, 0.07, -0.2, -0.4, 1.15);
        meshIn(near, G.cyl6, M.bark, 0.15, 3.05, -0.32, 0.06, 0.85, 0.06, 0.7, 0, -0.2);
        // 稀疏低模针叶簇（保留冬季萧瑟感，不抢布条主体）
        meshIn(near, G.cone, M.pine, -0.55, 2.45, -0.2, 0.85, 0.7, 0.85);
        meshIn(near, G.cone, M.pine, 0.2, 3.4, -0.1, 0.95, 0.9, 0.95);
        meshIn(near, G.cone, M.pine, -0.1, 1.95, 0.42, 0.8, 0.65, 0.8);
        // 挂在枝头的旧布条（分两段以便微摆）
        const stripPivot = new THREE.Group();
        stripPivot.position.set(0.76, 2.42, 0.2);
        box(stripPivot, M.clothFaded, 0, -0.33, 0, 0.13, 0.66, 0.018);
        box(stripPivot, M.clothFaded, 0.02, -0.74, 0.01, 0.11, 0.22, 0.016, 0, 0, -0.1);
        near.add(stripPivot);
        flutter.push({ obj: stripPivot, baseZ: 0, amp: 0.11, speed: 3.1, phase: idx });
        // 树下矮留言桩与褪色纸片
        meshIn(near, G.cyl6, M.wood, -0.75, 0.48, 0.62, 0.11, 1.05, 0.11, 0.04, 0, 0.03);
        box(near, M.wood, -0.75, 0.92, 0.62, 0.72, 0.48, 0.05, -0.05, 0.2, 0);
        box(detailClose, M.paper, -0.82, 0.93, 0.66, 0.2, 0.26, 0.01, -0.05, 0.2, 0.08);
        box(detailClose, M.paper, -0.57, 0.9, 0.66, 0.18, 0.22, 0.01, -0.05, 0.2, -0.05);
        addMound(near, G, M, -0.2, 0.15, 0.85, 0.22, 0.7);
        buildFarTree(far);
      }
        break;

      case 'figureSit': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.9);
        const fig = buildRestingFigure(G, M, 'sit');
        figures.add(fig.group);
        fig.group.position.set(0, 0.01, 0);
        snowCaps.push(...fig.snowCaps);
        // 旧背包放在坐姿人物侧后方，不挡住身体与伸出的双腿；侧袋插着车票
        const pack = buildBackpack(G, M);
        pack.position.set(-0.62, 0, -0.28);
        pack.rotation.y = 0.45;
        near.add(pack);
        box(detailClose, M.paper, -0.82, 0.32, -0.24, 0.015, 0.15, 0.1, 0, 0.45, -0.12); // 写着下一站的车票
        meshIn(near, G.stone, M.stoneLight, 0.78, 0.1, 0.62, 0.36, 0.28, 0.32, 0, 0.8, 0); // “先到留一块石头”的石块
        // 简化替代：同位置放覆雪矮覆盖物 + 纪念石，保留背包与车票
        box(simplified, M.canvasOld, -0.02, 0.16, 0.22, 0.82, 0.3, 1.08, -0.06, 0.04, 0);
        addMound(simplified, G, M, -0.02, 0.2, 0.44, 0.22, 0.52);
        simplified.add(buildCairnGroup(G, M, 0.5, 4, 4));
        simplified.children.at(-1).position.set(0.65, 0, -0.2);
        buildFarLump(far, 1.05, 0.85, 1.0);
      }
        break;

      case 'memorialStone': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.8);
        const cairn = buildCairnGroup(G, M, 1.35, 8, 5);
        near.add(cairn);
        // 顶石下压着的布条
        const ribbon = new THREE.Group();
        ribbon.position.set(.1, 1.38, .35);
        box(ribbon, M.clothFaded, 0, 0, 0, .16, .026, .39);
        box(ribbon, M.clothFaded, .04, -.22, .245, .16, .48, .026, -.26, 0, .19);
        box(ribbon, M.clothFaded, .055, -.57, .357, .14, .29, .023, -.44, 0, -.19);
        near.add(ribbon);
        flutter.push({ obj: ribbon, baseZ: 0, amp: 0.06, speed: 2.4, phase: idx + 1 });
        meshIn(near, G.rock, M.rockDark, -1.3, 0.5, -0.85, 1.15, 1.0, 1.1, 0.1, 0.4, 0);
        meshIn(near, G.stone, M.stoneWarm, 0.9, 0.1, 0.4, 0.38, 0.32, 0.34, 0, 1.1, 0);
        addMound(near, G, M, -0.2, 0.2, 0.9, 0.18, 0.85);
        if (def.source && typeof document !== 'undefined') {
          // 纪事年份写在独立铭牌上，避免使用姓名或把场景标成实际事故点。
          const plaque = document.createElement('canvas');
          plaque.width = 384; plaque.height = 192;
          const ctx = plaque.getContext('2d');
          ctx.fillStyle = '#323b3f';
          ctx.fillRect(0,0,384,192);
          ctx.strokeStyle = ctx.fillStyle = '#e2d1aa';
          ctx.lineWidth = 4;
          ctx.strokeRect(9,9,366,174);
          ctx.textAlign = 'center';
          ctx.font = def.prehistory ? 'bold 49px serif' : 'bold 58px serif';
          ctx.fillText([...def.section].join(' '),192,84);
          ctx.font = '54px serif';
          ctx.fillText(def.text.slice(0,4),192,153);
          const texture = new THREE.CanvasTexture(plaque);
          texture.colorSpace = THREE.SRGBColorSpace;
          const metal = new THREE.MeshStandardMaterial({map:texture,roughness:.72});
          disposables.add(texture);
          disposables.add(metal);
          box(near, metal, -.1,.42,.74,.81,.41,.05,-.29);
        } else {
          box(detailClose, M.paper, 0.02, 1.47, 0.19, 0.22, 0.02, 0.14, 0, 0.2, 0);
        }
        buildFarLump(far, 1.2, 1.55, 1.1);
      }
        break;

      case 'brokenFootprints':
      case 'droppedBoot': {
        const boot = def.kind === 'droppedBoot';
        const count = boot ? 10 : 18;
        const inst = new THREE.InstancedMesh(G.footprint, M.print, count);
        const step = new THREE.Object3D();
        // Matrices carry the whole slope rotation. The parent translates only.
        anchor.position.set(def.x, y0, def.z);
        for (let i=0; i<count; i++) {
          const side = i%2 ? 1 : -1;
          const across = side*.085 + Math.sin(i*.36)*.21;
          const along = ((count-1)*.5-i)*.34;
          const x = def.x + across*Math.cos(yaw) + along*Math.sin(yaw);
          const z = def.z - across*Math.sin(yaw) + along*Math.cos(yaw);
          placeGroupOnSlope(step, surfaceFn, x, z, yaw-side*.11, .074, 1.15);
          step.position.sub(anchor.position);
          step.position.y += .009;
          const wear = boot ? 1 : 1-.55*THREE.MathUtils.smoothstep(i,10,17);
          step.scale.set(wear,1,wear);
          step.updateMatrix();
          inst.setMatrixAt(i,step.matrix);
        }
        near.add(inst);
        if (boot) {
          step.position.y += .035;
          step.scale.setScalar(HUMAN_SCALE);
          box(step,M.boot,0,.04,0,.2,.16,.36,-.28,.4,.08);
          box(step,M.boot,0,.15,.085,.18,.19,.18);
          addMound(step,G,M,.09,.15,.24,.11,.22);
          near.add(step);
        }
        break;
      }

      case 'droppedGlove': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.5);
        box(near, M.glove, 0, 0.04, 0, 0.18, 0.08, 0.26, 0, 0.5, 0);
        box(near, M.glove, -0.1, 0.04, 0.04, 0.06, 0.07, 0.11, 0, 0.12, 0);
        box(near, M.gloveCuff, -0.04, 0.05, -0.16, 0.2, 0.09, 0.08, 0, 0.5, 0);
        addMound(near, G, M, 0.08, 0.05, 0.26, 0.09, 0.3);
        meshIn(near, G.rock, M.stoneWarm, 0.55, 0.1, -0.4, 0.28, 0.22, 0.26);
        buildFarLump(far, 0.25, 0.1, 0.32);
      }
        break;

      case 'markerRibbon': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.5);
        meshIn(near, G.cyl6, M.wood, 0, 0.68, 0, 0.09, 1.45, 0.09, 0.03, 0, 0.06);
        const ribbon = new THREE.Group();
        ribbon.position.set(0.02, 1.24, 0.02);
        box(ribbon, M.clothFaded, 0.28, -0.03, 0, 0.56, 0.1, 0.016, 0, 0.12, -0.08);
        box(ribbon, M.clothFaded, -0.18, -0.11, 0.01, 0.36, 0.085, 0.016, 0, -0.1, -0.4);
        near.add(ribbon);
        flutter.push({ obj: ribbon, baseZ: 0, amp: 0.13, speed: 3.6, phase: idx * 1.3 });
        addMound(near, G, M, 0, 0, 0.42, 0.16, 0.38);
        buildFarLump(far, 0.15, 1.35, 0.15);
      }
        break;

      case 'droppedCanister': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.4);
        const can = new THREE.Group();
        can.position.set(0, 0.13, 0);
        can.rotation.set(Math.PI * 0.44, 0.4, 0.22); // 倒放空罐贴地
        near.add(can);
        meshIn(can, G.cyl, M.canister, 0, 0, 0, 0.25, 0.34, 0.25);
        meshIn(can, G.cyl, M.labelCream, 0, -0.01, 0, 0.253, 0.11, 0.253);
        meshIn(can, G.cyl, M.metalDark, 0, 0.19, 0, 0.11, 0.06, 0.11);
        meshIn(can, G.cyl6, M.metal, 0.08, -0.2, 0.12, 0.04, 0.12, 0.04, 0.6, 0, 0);
        addMound(near, G, M, 0.06, 0.08, 0.3, 0.1, 0.26);
        buildFarLump(far, 0.25, 0.2, 0.35);
      }
        break;

      case 'smallCairn': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.5);
        near.add(buildCairnGroup(G, M, 0.86, 6, 9));
        addMound(near, G, M, 0.05, -0.05, 0.55, 0.12, 0.52);
        buildFarLump(far, 0.72, 0.85, 0.7);
      }
        break;

      case 'buriedPack': {
        placeGroupOnSlope(anchor, surfaceFn, def.x, def.z, yaw, 0.6);
        const pack = buildBackpack(G, M);
        pack.position.set(0, -0.06, 0);
        pack.rotation.set(-0.92, 0.35, 0.18); // 大半埋入雪中、只露包顶与背带
        near.add(pack);
        addMound(near, G, M, 0, 0.15, 0.75, 0.34, 0.8);
        addMound(near, G, M, -0.25, -0.25, 0.5, 0.22, 0.5, M.snowShade);
        buildFarLump(far, 0.85, 0.42, 0.8);
      }
        break;

      default:
        buildFarLump(far, 0.6, 0.5, 0.6);
    }

    // 确保 near/simplified/figures 内的 UNIT_BOX 引用安全（共享单位盒不在 dispose 列表即可；
    // 背包使用的单位盒在这里重绑定到 localBox）
    for (const grp of [near]) {
      grp.traverse((o) => { if (o.isMesh && o.geometry === UNIT_BOX) o.geometry = localBox; });
    }

    // simplified 只在 simplifyVictims 开启且有人物时替换；非人物节点 simplified 留空。
    const hasFigure = isFigureNodeKind(def.kind);
    if (def.kind !== 'brokenFootprints' && def.kind !== 'droppedBoot') {
      anchor.scale.setScalar(HUMAN_SCALE);
    }
    near.visible = false;
    far.visible = false;
    figures.visible = true;
    simplified.visible = false;

    return {
      def, anchor, near, far, detailClose, figures, simplified, hasFigure,
      snowCaps, flutter, lampGlint, y0, yaw,
      appliedSimplify: null, visibleLevel: 0, dist: Infinity,
    };
  }

  // ---------------- 远景轮廓合并几何（1 draw call，超出距离整组隐藏） ----------------
  function buildFarTent(parent) {
    const g1 = mergeBoxesParts([
      { x: -0.72, y: 0.56, z: 0, sx: 0.06, sy: 1.58, sz: 3.1, rz: 0.79 },
      { x: 0.76, y: 0.38, z: 0.18, sx: 0.06, sy: 1.52, sz: 2.8, rz: 1.18 },
      { x: 0, y: 0.5, z: 1.52, sx: 2.5, sy: 1.0, sz: 0.06 },
    ]);
    disposables.add(g1);
    const m = new THREE.Mesh(g1, M.canvasOld);
    m.position.y = -0.08;
    parent.add(m);
  }
  function buildFarLump(parent, sx, sy, sz) {
    const m = new THREE.Mesh(G.rock, M.rockDark);
    m.scale.set(sx, sy, sz);
    m.position.y = Math.max(0.04, sy * 0.32 - 0.06);
    m.castShadow = false;
    parent.add(m);
  }
  function buildFarTree(parent) {
    const g = mergeBoxesParts([
      { x: 0, y: 1.65, z: 0, sx: 0.26, sy: 3.3, sz: 0.26 },
      { x: 0.42, y: 2.55, z: 0.1, sx: 0.85, sy: 0.07, sz: 0.07, rz: 0.3 },
    ]);
    disposables.add(g);
    parent.add(new THREE.Mesh(g, M.bark));
    const c = new THREE.Mesh(G.cone, M.pine);
    c.position.set(0, 2.9, 0);
    c.scale.set(1.7, 2.1, 1.7);
    parent.add(c);
  }
  // ---------------- 近距离调查提示 sprite（全场景复用 1 个） ----------------
  let promptSprite = null;
  let promptKey = '';
  function ensurePromptSprite() {
    if (promptSprite || typeof document === 'undefined' || !document.createElement) return promptSprite;
    promptSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      transparent: true, depthWrite: false, depthTest: true, fog: true,
    }));
    promptSprite.visible = false;
    promptSprite.renderOrder = 5;
    promptSprite.center.set(0.5, 0);
    root.add(promptSprite);
    return promptSprite;
  }
  function drawPromptTexture(title, statusLine) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 148;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = 'rgba(14, 22, 32, 0.84)';
    roundRect(ctx, 8, 8, 624, 132, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(205, 224, 238, 0.65)';
    ctx.lineWidth = 3;
    roundRect(ctx, 8, 8, 624, 132, 22);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f1f5f8';
    ctx.font = '600 34px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.fillText(title.slice(0, 20), 320, 56, 580);
    ctx.fillStyle = '#ffd79a';
    ctx.font = '500 27px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.fillText(statusLine.slice(0, 28), 320, 105, 580);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // 缓存 Set 转换（避免每帧为 3 个数组建 3 个 Set，仅在引用变化时重建）
  const listCache = new WeakMap();
  function asList(value) {
    if (!value) return new Set();
    if (value instanceof Set) return value;
    if (typeof value !== 'object') return new Set();
    const hit = listCache.get(value);
    if (hit) return hit;
    const s = new Set(value);
    listCache.set(value, s);
    return s;
  }

  // ---------------- 查询接口 ----------------
  function infoFor(entry, journal, simplifyFlag, camDist = null) {
    const clues = asList(journal?.clues);
    const reported = asList(journal?.reported);
    const memorialized = asList(journal?.memorialized);
    const id = entry.def.id;
    const investigated = clues.has(id);
    const distance = entry.dist;
    const within14 = distance < INTERACT_RANGE;
    const storyDef = entry.def.story ? STORIES[entry.def.story] : null;
    const storyDone = storyDef ? storyDef.nodes.filter((nid) => clues.has(nid)).length : 0;
    const tags = [];
    if (investigated) tags.push('已记录线索');
    if (reported.has(id)) tags.push('已上报');
    if (memorialized.has(id)) tags.push('已纪念');
    return {
      id,
      nodeId: id,
      title: entry.def.title,
      label: entry.def.label || entry.def.title,
      text: entry.def.text,
      kind: entry.def.kind,
      baseKind: entry.def.kind,
      appearance: narrativeAppearance(entry.def.kind, simplifyFlag).kind,
      story: entry.def.story || null,
      storyTitle: storyDef ? storyDef.title : null,
      storyProgress: storyDef ? { done: storyDone, total: storyDef.nodes.length, complete: storyDone === storyDef.nodes.length } : null,
      isTrace: entry.def.isTrace,
      x: entry.def.x,
      z: entry.def.z,
      y: entry.y0,
      dist: distance,
      distance,
      distanceM: Math.round(distance * ALT_SCALE),
      gameMeters: Math.round(distance * ALT_SCALE),
      camDist,
      within14,
      inRange: within14,
      canInvestigate: within14 && !investigated,
      promptVisible: within14 && distance < PROMPT_RANGE,
      investigated,
      reported: reported.has(id),
      memorialized: memorialized.has(id),
      simplified: hasFigureFor(entry) && simplifyFlag,
      statusText: tags.length ? tags.join(' · ') : entry.def.isTrace ? '沿途环境痕迹 · 不产生奖励' : '靠近后可调查 · 记录进手记',
    };
  }
  function hasFigureFor(e) { return e.hasFigure; }

  function findNearest(pos, maxRange = Infinity) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return null;
    let best = null, bd = maxRange;
    for (const e of entries) {
      const d = Math.hypot(e.def.x - pos.x, e.def.z - pos.z);
      if (d <= bd) { bd = d; best = e; }
    }
    return best ? { entry: best, distance: bd } : null;
  }

  let lastState = {};
  let lastCamera = null;

  function nearestTo(pos, maxRange = INTERACT_RANGE) {
    const found = findNearest(pos, maxRange);
    if (!found) return null;
    const journal = lastState?.journal || lastState?.journalClues || null;
    const info = infoFor(found.entry, journal, currentSimplify(lastState));
    info.distance = found.distance;
    info.dist = found.distance;
    info.within14 = found.distance < INTERACT_RANGE;
    info.node = lastState && found.entry.def ? publicNode(found.entry.def) : found.entry.def;
    return info;
  }

  function nodeScreenInfo() {
    const pos = lastState?.pos;
    const found = pos ? findNearest(pos, Infinity) : null;
    if (!found) return null;
    const camDist = lastCamera ? Math.hypot(
      lastCamera.position.x - found.entry.def.x,
      lastCamera.position.y - found.entry.y0,
      lastCamera.position.z - found.entry.def.z,
    ) : null;
    const info = infoFor(found.entry, lastState?.journal || lastState?.journalClues, currentSimplify(lastState), camDist);
    info.node = publicNode(found.entry.def);
    return info;
  }

  function publicNode(def) {
    return {
      id: def.id, kind: def.kind, title: def.title, label: def.label, text: def.text,
      story: def.story || null, x: def.x, z: def.z,
    };
  }

  function currentSimplify(state) {
    if (typeof state?.simplifyVictims === 'boolean') return state.simplifyVictims;
    if (typeof state?.simplify === 'boolean') return state.simplify;
    // 漫游默认简化（除非 main 显式传 simplifyVictims=false）
    if (state?.mode === 'roam') return true;
    return simplifyDefault;
  }

  // ---------------- 每帧更新 ----------------
  const _camPos = new THREE.Vector3();
  const _camDir = new THREE.Vector3();
  let snowSmooth = 0;

  function update(state = {}, camera = null, dt = 0.016) {
    if (disposed) return;
    lastState = state || {};
    lastCamera = camera || null;
    const pos = state.pos || (camera ? camera.position : null);
    if (!pos) return;
    const journal = state.journal || state.journalClues || {};
    const clues = asList(journal.clues);
    const simplifyFlag = currentSimplify(state);
    const stepDt = Math.max(0.0001, Math.min(0.25, Number(dt) || 0.016));

    // 风雪积雪覆盖程度（平滑增减；人物在暴风雪中会被积雪更多覆盖）
    const stormTarget = state.weatherPhase === 'storm' ? 1
      : state.weatherPhase === 'warning' ? 0.45
        : typeof state.weatherMix === 'number' ? Math.max(0, Math.min(1, state.weatherMix)) : 0;
    snowSmooth += (stormTarget - snowSmooth) * Math.min(1, stepDt * 0.35);

    const headlampOn = !!state.headlampOn;
    const simSec = Number.isFinite(state.simSec) ? state.simSec : stepDt;
    const reducedMotion = !!state.reducedMotion;

    let nearestPrompt = null;
    let nearestPromptD = PROMPT_RANGE;
    const playerY = Number.isFinite(pos.y) ? pos.y : surfaceFn(pos.x, pos.z);

    for (const e of entries) {
      const dx = e.def.x - pos.x, dz = e.def.z - pos.z;
      const hd = Math.hypot(dx, dz);
      const vd = Math.abs(e.y0 - playerY);
      e.dist = hd;
      // 超出远轮廓距离：整组隐藏，0 draw calls
      if (hd > FAR_SILHOUETTE_RANGE) {
        if (e.anchor.visible) e.anchor.visible = false;
        continue;
      }
      e.anchor.visible = true;

      // 远观轮廓 / 近处细节切换
      const useNear = hd < NEAR_DETAIL_RANGE;
      e.near.visible = useNear;
      e.far.visible = !useNear;

      if (useNear) {
        const close = hd < 24;
        e.detailClose.visible = close;
        const simp = simplifyFlag && e.hasFigure;
        if (e.appliedSimplify !== simp) {
          e.appliedSimplify = simp;
          e.figures.visible = !simp;
          e.simplified.visible = simp && e.simplified.children.length > 0;
        }
        // 积雪覆盖：snowCaps 随雪势轻微增厚，覆盖人物/帐篷局部而不淹没轮廓
        for (const sc of e.snowCaps) {
          sc.mesh.visible = snowSmooth > .05;
          sc.mesh.scale.y = sc.baseY * (.24 + snowSmooth * 1.35);
          sc.mesh.position.y = sc.baseYPos + snowSmooth * 0.03;
        }
        // 微风拂动旧布条（reducedMotion 时保持静止；静态几何不受风清除）
        for (const f of e.flutter) {
          f.obj.rotation.z = reducedMotion ? f.baseZ : f.baseZ + Math.sin(simSec * f.speed + f.phase) * f.amp * (0.5 + stormTarget * 0.8);
        }
        if (e.lampGlint) e.lampGlint.visible = close && ((Math.floor(simSec * 1.7) % 7) < 2);
        // 反光带在头灯开启且近距离时增强（共享材质，全场景只有这一条反光带材质）
        if (e.def.kind === 'figureLamp') {
          M.reflective.emissiveIntensity = headlampOn ? 1.35 : 0.28 + 0.2 * (1 - Math.min(1, hd / 80));
        }

      }

      // 近距离可调查提示（优先最近且已面对或极近；不做全图高亮）
      if (hd < nearestPromptD && vd < 9) {
        nearestPromptD = hd;
        nearestPrompt = e;
      }
    }

    updatePrompt(state.hidePrompt ? null : nearestPrompt, nearestPromptD, camera, journal, clues, simplifyFlag);
  }

  function updatePrompt(e, nearestPromptD, camera, journal, clues, simplifyFlag) {
    if (!e) {
      if (promptSprite) promptSprite.visible = false;
      return;
    }
    // 相机方向粗过滤：背对较远物体时不弹提示；没有相机时默认显示
    if (camera && nearestPromptD > 5) {
      camera.getWorldDirection?.(_camDir);
      if (_camDir.lengthSq() > 0.1) {
        const dx = e.def.x - camera.position.x, dz = e.def.z - camera.position.z;
        const len = Math.hypot(dx, dz) || 1;
        const dot = (_camDir.x * dx + _camDir.z * dz) / len;
        if (dot < 0.15) {
          promptSprite && (promptSprite.visible = false);
          return;
        }
      }
    }
    const sp = ensurePromptSprite();
    if (!sp) return;
    const investigated = clues.has(e.def.id);
    const tags = [];
    if (investigated) tags.push('已记录 · 手记回看');
    const rList = asList(journal.reported), mList = asList(journal.memorialized);
    if (rList.has(e.def.id)) tags.push('已上报');
    if (mList.has(e.def.id)) tags.push('已纪念');
    const sub = tags.length ? tags.join(' · ') : `F 调查 · ${nearestPromptD < 3 ? "身旁" : "附近"}`;
    const key = e.def.id + '|' + sub;
    if (key !== promptKey) {
      promptKey = key;
      const tex = drawPromptTexture((e.def.section ? e.def.section + ' · ' : '') + e.def.title, sub);
      if (tex) {
        sp.material.map?.dispose();
        sp.material.map = tex;
        sp.material.needsUpdate = true;
      }
    }
    sp.position.set(e.def.x, Math.max(e.y0, surfaceFn(e.def.x, e.def.z)) + 1.12, e.def.z);
    const camD = camera ? camera.position.distanceTo(sp.position) : 10;
    const h = Math.min(1.4, camD * .064);
    sp.scale.set(h * (640 / 148), h, 1);
    sp.visible = true;
  }

  function setSimplify(bool) {
    simplifyDefault = !!bool;
    for (const e of entries) e.appliedSimplify = null;
    // 若下一帧尚未调用，立即按当前默认更新人物/替代物开关
    const simp = currentSimplify(lastState);
    for (const e of entries) {
      if (!e.hasFigure) continue;
      e.appliedSimplify = simp;
      e.figures.visible = !simp;
      e.simplified.visible = simp && e.simplified.children.length > 0;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (promptSprite) {
      root.remove(promptSprite);
      promptSprite.material.map?.dispose();
      promptSprite.material.dispose();
      promptSprite = null;
    }
    scene?.remove?.(root);
    for (const g of disposables) g.dispose?.();
    disposables.clear();
    // BOX() 为模块内专用单位几何，释放后下次 initNarrative 会重建
    UNIT_BOX?.dispose();
    UNIT_BOX = null;
  }

  // 初始化首帧默认状态
  setSimplify(false);

  return {
    update,
    setSimplify,
    nearestTo,
    nodeScreenInfo,
    dispose,
    group: root,
    // 便于调试/测试读取，不参与玩法逻辑
    get stats() {
      return { nodes: entries.length, meshes: totalMeshes, simplify: currentSimplify(lastState) };
    },
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
