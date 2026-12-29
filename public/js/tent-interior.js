// 帐内 1:1 Blender PBR 3D 交互空间：
// 支持《森林》式第一人称坐姿视角（低头可见双腿/靴子、常驻第一人称双臂与五指防风手套、
// 进帐/拉链/点火煮食/喝水/吃粮/看图/治疗/入睡手部动作演出）、同帐队友 3D 坐姿与直接点选操作。
import * as THREE from 'three';
import { GLTFLoader } from '/vendor/GLTFLoader.js';
import { makeOutfit, getHikerModelPart, onHikerModelReady, isHikerModelReady } from './outfit.js';
import { preloadFpViewmodel, isFpViewmodelReady, onFpViewmodelReady, cloneFpPart, createSupplyHand } from './fp-assets.js';
import { makeTextSprite } from './sprites.js';
import { STOVE_TASKS } from '/shared/camp.js';

const GLB_URL = '/art/tent-interior.glb';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 节点前缀到交互 ID 的映射（按 Blender 导出命名契约）
const HIT_TARGETS = [
  { key: 'stove',   prefixes: ['Interact_Stove', 'Prop_Fuel_'] },
  { key: 'sleep',   prefixes: ['Interact_Bag_Self_Down', 'Interact_Bag_Self_Normal', 'Self_SleepingPad'] },
  { key: 'mate',    prefixes: ['Interact_Mate_Slot'] },
  { key: 'lamp',    prefixes: ['Interact_Lamp_Hook'] },
  { key: 'wet',     prefixes: ['Interact_WetClothes'] },
  { key: 'medkit',  prefixes: ['Interact_Medkit'] },
  { key: 'repair',  prefixes: ['Interact_RepairKit'] },
  { key: 'tear',    prefixes: ['Tent_Tear'] },
  { key: 'map',     prefixes: ['Interact_MapJournal'] },
  { key: 'food',    prefixes: ['Prop_Food_'] },
  { key: 'water',   prefixes: ['Prop_WaterBottle_'] },
  { key: 'sat',     prefixes: ['Interact_SatPhone'] },
  { key: 'zipper',  prefixes: ['Interact_Zipper'] },
  { key: 'exit',    prefixes: ['Interact_DoorExit'] },
  { key: 'pack',    prefixes: ['Interact_PackPeg'] },
];

function targetKeyForObject(obj) {
  let cur = obj;
  while (cur) {
    const name = cur.name || '';
    for (const def of HIT_TARGETS) {
      for (const pre of def.prefixes) {
        if (name === pre || name.startsWith(pre)) return def.key;
      }
    }
    cur = cur.parent;
  }
  return null;
}

function makeSoftDotTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(16, 16, 1, 16, 16, 15);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.5, 'rgba(235,245,255,0.55)');
  gr.addColorStop(1, 'rgba(220,235,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTentInterior(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1628);
  const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.03, 30);
  scene.add(camera); // 必须将 camera 加入 scene，挂在相机上的第一人称双臂(fpRig)才会渲染！

  // 《森林》式坐姿第一人称眼点（Three.js Y-up，门洞朝向 -Z）
  // 相比旧俯拍视角略降眼高、略前移并放宽视野，低头能看到自己的软壳裤与双靴，平视兼顾炉具/雪山与身旁队友
  const baseEye = new THREE.Vector3(-0.28, 0.63, 0.64);
  const sleepEye = new THREE.Vector3(-0.34, 0.31, 0.66);
  const curEye = baseEye.clone();
  // 坐姿视线落在炉具和地图之间，给下方操作栏留出空间。
  const restYaw = -.17, restPitch = -.275;
  let targetYaw = restYaw;
  let targetPitch = restPitch;
  let yaw = targetYaw;
  let pitch = targetPitch;
  let swayYaw = 0;         // 视角拖动时第一人称双臂的惯性滞后
  let swayPitch = 0;
  let fov = 66;
  let targetFov = 66;
  let sleepMix = 0;
  let enterTimer = 0;      // 进帐钻入坐定过渡（0.88s）
  let doorOpen = 0.85;     // 门帘开合程度 0.16(遮风) .. 0.96(敞开看雪山)
  let doorTarget = 0.85;

  // 灯光（复刻 Blender 暖冷对比布光）
  const hemi = new THREE.HemisphereLight(0x88a8d8, 0x3b2416, 0.72);
  scene.add(hemi);

  const lampLight = new THREE.PointLight(0xffb566, 2.2, 4.6, 1.45);
  lampLight.position.set(0.0, 1.00, -0.16);
  scene.add(lampLight);

  const bounceLight = new THREE.PointLight(0xffa458, 0.95, 3.8, 1.6);
  bounceLight.position.set(-0.10, 0.82, 0.25);
  scene.add(bounceLight);

  // 门口的漫反射补光，避免手中的食物和壶嘴在顶灯下完全背光。
  const handLight = new THREE.DirectionalLight(0xffedcf, .65);
  handLight.position.set(.4,.7,2);
  scene.add(handLight);

  const flameLight = new THREE.PointLight(0x4eb8ff, 0.0, 2.2, 1.8);
  scene.add(flameLight);

  const skyLight = new THREE.DirectionalLight(0x7aa8e8, 1.05);
  skyLight.position.set(0.3, 1.8, -3.5);
  scene.add(skyLight);

  // 门外雪山夜空与远峰剪影（仅在帐门外 z < -1.85）
  const extGroup = new THREE.Group();
  scene.add(extGroup);
  const ridgeGeo = new THREE.PlaneGeometry(14, 5.2, 144, 1);
  const rPos = ridgeGeo.attributes.position;
  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i), y = rPos.getY(i);
    if (y > 0) {
      const peak = Math.sin(x * 0.52) * 0.65 + Math.cos(x * 1.15 + 0.8) * 0.35 + Math.abs(Math.sin(x * 0.25)) * 0.5;
      rPos.setY(i, .09 + peak*.55 + .22*Math.sin(5*x) + .08*Math.sin(17*x));
    }
  }
  ridgeGeo.computeVertexNormals();
  const ridgeMat = new THREE.MeshBasicMaterial({ color: 0x1a2c44, fog: false });
  const ridgeMesh = new THREE.Mesh(ridgeGeo, ridgeMat);
  ridgeMesh.position.set(0, 0.6, -7.5);
  extGroup.add(ridgeMesh);

  // 门外雪坡地面
  const slopeGeo = new THREE.PlaneGeometry(9, 6, 12, 8);
  slopeGeo.rotateX(-Math.PI / 2);
  const slopeMat = new THREE.MeshStandardMaterial({ color: 0x8ea8c4, roughness: 0.9 });
  const slopeMesh = new THREE.Mesh(slopeGeo, slopeMat);
  slopeMesh.position.set(0, -0.02, -4.6);
  extGroup.add(slopeMesh);

  // 门外实时飘雪粒子
  const dotTex = makeSoftDotTexture();
  const snowCount = 140;
  const snowPos = new Float32Array(snowCount * 3);
  const snowVel = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (Math.random() - 0.5) * 4.2;
    snowPos[i * 3 + 1] = Math.random() * 1.9;
    snowPos[i * 3 + 2] = -1.95 - Math.random() * 3.8;
    snowVel[i * 3] = 0.25 + Math.random() * 0.55;
    snowVel[i * 3 + 1] = -0.35 - Math.random() * 0.45;
    snowVel[i * 3 + 2] = (Math.random() - 0.5) * 0.25;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    map: dotTex, color: 0xe6f2ff, size: 0.048, transparent: true, opacity: 0.0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  extGroup.add(snowPoints);

  // 钛锅蒸汽粒子（煮食/融雪/烘干时袅袅升起）
  const steamCount = 26;
  const steamPos = new Float32Array(steamCount * 3);
  const steamAge = new Float32Array(steamCount);
  for (let i = 0; i < steamCount; i++) {
    steamAge[i] = Math.random();
  }
  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute('position', new THREE.BufferAttribute(steamPos, 3));
  const steamMat = new THREE.PointsMaterial({
    map: dotTex, color: 0xf4f7fb, size: 0.095, transparent: true, opacity: 0.0, depthWrite: false,
  });
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.name = 'Pot_Steam';
  steamPoints.frustumCulled = false;
  scene.add(steamPoints);

  // GLB 加载与节点索引
  let status = 'idle'; // idle | loading | ready | failed
  let loadPromise = null;
  let preloadTimer = null;
  let unloading = false;
  let abortCtrl = null;
  if (typeof window !== 'undefined') {
    const onUnload = () => {
      unloading = true;
      if (preloadTimer) { clearTimeout(preloadTimer); preloadTimer = null; }
      abortCtrl?.abort?.();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
  }
  let root = null;
  const nodes = new Map();
  const hitMeshes = [];
  const meshKeyMap = new WeakMap();
  const baseEmissive = new WeakMap();
  let hoveredKey = null;
  let alpineMat = null;
  let normalMat = null;
  let time = 0;

  // 同帐队友 3D 坐姿/入睡模型（1:1 真实人体比例，挂接至右侧睡袋位）
  const mateGroup = new THREE.Group();
  mateGroup.name = 'Interact_Mate_Avatar';
  mateGroup.visible = false;
  scene.add(mateGroup);
  let mateAvatar = null;   // { key, outfit, tag, tagText }
  let mateState = { present: false, sleeping: false, cooking: false, shiver: false, injured: false, lampOn: false, name: '', color: '#7fdcff', loadout: 'balanced', taskLabel: '' };
  let mateSleepMix = 0;
  const mateHitMeshes = [];

  // =========================================================================
  // 《森林》式第一人称自身身体（低头可见盘坐双腿与登山靴）+ 相机绑定第一人称双臂/五指手套
  // =========================================================================
  const selfBodyGroup = new THREE.Group();
  selfBodyGroup.name = 'Tent_Self_Body_FP';
  scene.add(selfBodyGroup);
  let selfBody = null;
  let selfColorKey = '';
  let hasSelfBag = false;

  const fpRig = new THREE.Group();
  fpRig.name = 'Tent_FP_Viewmodel';
  camera.add(fpRig);

  const fpArmL = new THREE.Group();
  const fpArmR = new THREE.Group();
  const fpMeshL = new THREE.Group();
  const fpMeshR = new THREE.Group();
  fpArmL.add(fpMeshL);
  fpArmR.add(fpMeshR);
  fpRig.add(fpArmL, fpArmR);

  // 第一人称手持 3D 道具挂点（挂在右手/双手掌心，配合五指防风手套演出动作）
  const fpPropsR = new THREE.Group();
  fpPropsR.position.set(0.015, -0.37, 0.055);
  fpMeshR.add(fpPropsR);

  // 纸张、两只手和袖子共用一套变换，举图过程中不再分别插值双腕。
  const mapPose = new THREE.Group();
  mapPose.name = 'FP_MapPose';
  mapPose.visible = false;
  fpRig.add(mapPose);

  function attachMapHands(source) {
    for (const hand of [...mapPose.children]) {
      if (hand.name.startsWith('MapHand_')) hand.removeFromParent();
    }
    for (const side of [-1,1]) {
      const hand = source.clone();
      hand.name = side < 0 ? 'MapHand_L' : 'MapHand_R';
      hand.scale.x = side;
      hand.position.set(.15*side,-.038,0);
      mapPose.add(hand);
    }
  }

  function buildFpProps() {
    const out = {};
    // 1) 保温水壶（喝水）
    const bottle = new THREE.Group();
    const bMat = new THREE.MeshStandardMaterial({ color: 0x3b86ab, roughness: 0.28, metalness: 0.45 });
    const gMat = new THREE.MeshStandardMaterial({ color: 0x1b232c, roughness: 0.82 });
    const sMat = new THREE.MeshStandardMaterial({ color: 0xc8d2da, roughness: 0.25, metalness: 0.86 });
    bottle.add(new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.21, 16), bMat));
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.051, 0.052, 0.06, 16), gMat);
    grip.position.y = -0.015;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.046, 0.03, 14), sMat);
    neck.position.y = 0.115;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.034, 0.034, 14), gMat);
    cap.position.y = 0.138;
    bottle.add(grip, neck, cap);
    fpPropsR.add(bottle);
    out.bottle = bottle;

    // 2) 高能压缩干粮铝箔袋（吃东西）
    const food = new THREE.Group();
    const fWrap = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.036, 0.135), new THREE.MeshStandardMaterial({ color: 0xb83c24, roughness: 0.50, metalness: 0.2 }));
    const fBar = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.030, 0.075), new THREE.MeshStandardMaterial({ color: 0xd2974c, roughness: 0.88 }));
    fBar.position.z = 0.055;
    food.add(fWrap, fBar);
    fpPropsR.add(food);
    out.food = food;

    // 3) 热腾腾的拉丝钛杯（煮食/融雪/喝热饮）
    const mug = new THREE.Group();
    const mugMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.34, metalness: 0.78 });
    const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.046, 0.105, 18), mugMat);
    const tea = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), new THREE.MeshStandardMaterial({ color: 0x8b4c24, roughness: 0.18, metalness: 0.1 }));
    tea.rotation.x = -Math.PI / 2;
    tea.position.y = 0.046;
    mug.add(mugBody, tea);
    fpPropsR.add(mug);
    out.mug = mug;

    // 4) 高山打火机（炉头点火起蓝焰）
    const lighter = new THREE.Group();
    const lBody = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.072, 0.016), new THREE.MeshStandardMaterial({ color: 0xe04a26, roughness: 0.42 }));
    const lCap = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.016), sMat);
    lCap.position.y = 0.042;
    const lFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.012, 0.042, 8),
      new THREE.MeshBasicMaterial({ color: 0xffb84d }),
    );
    lFlame.position.y = 0.072;
    lighter.add(lBody, lCap, lFlame);
    fpPropsR.add(lighter);
    out.lighter = lighter;
    out.lighterFlame = lFlame;

    // 5) 秦岭等高线折叠图与左右夹图手套
    const mapGroup = new THREE.Group();
    const mc = document.createElement('canvas');
    mc.width = 256; mc.height = 192;
    const mg = mc.getContext('2d');
    mg.fillStyle = '#e7ddc2';
    mg.fillRect(0, 0, 256, 192);
    mg.strokeStyle = 'rgba(130, 92, 52, 0.45)';
    mg.lineWidth = 1.5;
    for (let r = 18; r < 170; r += 16) {
      mg.beginPath();
      mg.ellipse(126, 98, r * 1.15, r * 0.62, 0.18, 0, Math.PI * 2);
      mg.stroke();
    }
    mg.strokeStyle = '#c83d2b';
    mg.lineWidth = 3;
    mg.beginPath();
    mg.moveTo(22, 148);
    mg.bezierCurveTo(75, 110, 145, 76, 232, 46);
    mg.stroke();
    mg.fillStyle = '#2d4a5e';
    mg.font = 'bold 14px sans-serif';
    mg.fillText('鳌太主脊 · 3476m', 18, 24);
    const mapTex = new THREE.CanvasTexture(mc);
    mapTex.colorSpace = THREE.SRGBColorSpace;
    const mapMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.30, 0.21, 0.006),
      new THREE.MeshStandardMaterial({ map: mapTex, roughness: 0.85 }),
    );

    mapGroup.add(mapMesh);
    mapPose.add(mapGroup);
    const glove = new THREE.MeshStandardMaterial({ color: 0x232e3c, roughness: .8 });
    const fallback = new THREE.Group();
    for (const [x,y,z,w,h,d] of [[.027,-.015,0,.066,.098,.06],
      [-.012,.005,.014,.048,.031,.024],[-.01,.004,-.014,.048,.075,.024]]) {
      const piece = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), glove);
      piece.position.set(x,y,z);
      fallback.add(piece);
    }
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(.043,.065,.3,16),glove);
    cuff.position.set(.098,-.13,.07);
    cuff.rotation.set(-.52,0,.53);
    fallback.add(cuff);
    attachMapHands(fallback);
    out.map = mapGroup;

    // 6) 急救绷带卷（治疗包扎）
    const bandage = new THREE.Group();
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.072, 16), new THREE.MeshStandardMaterial({ color: 0xf0ece2, roughness: 0.9 }));
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.012, 0.076), new THREE.MeshStandardMaterial({ color: 0xd03428, roughness: 0.6 }));
    bandage.add(roll, cross);
    fpPropsR.add(bandage);
    out.bandage = bandage;

    // 7) 银灰大力修补胶带卷（修补装备/帐篷）
    const tape = new THREE.Group();
    const tRing = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.018, 10, 20), new THREE.MeshStandardMaterial({ color: 0x8e98a2, roughness: 0.42, metalness: 0.45 }));
    tape.add(tRing);
    fpPropsR.add(tape);
    out.tape = tape;

    // 8) 卫星通信器（求救/发信号）
    const sat = new THREE.Group();
    const satBody = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.132, 0.034), new THREE.MeshStandardMaterial({ color: 0xe85f24, roughness: 0.48 }));
    const satScr = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.054, 0.008), new THREE.MeshStandardMaterial({ color: 0x0f2a20, emissive: 0x26b874, emissiveIntensity: 1.2 }));
    satScr.position.set(0, 0.02, 0.015);
    const satAnt = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.010, 0.12, 8), gMat);
    satAnt.position.set(0.022, 0.115, 0);
    sat.add(satBody, satScr, satAnt);
    fpPropsR.add(sat);
    out.sat = sat;

    for (const [k, obj] of Object.entries(out)) {
      if (k !== 'lighterFlame') obj.visible = false;
    }
    return out;
  }
  const fpProps = buildFpProps();

  let fpPropsHighDetail = false;
  function upgradeFpPropsToHighDetail() {
    if (fpPropsHighDetail || !isFpViewmodelReady()) return;
    const swapProp = (slotKey, glbName) => {
      const slot = fpProps[slotKey];
      const mesh = cloneFpPart(glbName);
      if (!slot || !mesh) return null;
      for (const ch of [...slot.children]) slot.remove(ch);
      slot.add(mesh);
      return mesh;
    };
    swapProp('mug', 'FP_Prop_Mug');
    const lighterMesh = swapProp('lighter', 'FP_Prop_Lighter');
    if (lighterMesh) {
      const fl = lighterMesh.getObjectByName('FP_Prop_LighterFlame');
      if (fl) fpProps.lighterFlame = fl;
    }
    swapProp('map', 'FP_Prop_Map');
    syncMapTexture();
    swapProp('bandage', 'FP_Prop_Bandage');
    swapProp('tape', 'FP_Prop_Tape');
    swapProp('sat', 'FP_Prop_SatPhone');
    fpPropsHighDetail = true;
  }

  // 两份模型可能以任意顺序加载。摊平和折起的纸张共用同一张路线贴图。
  function syncMapTexture() {
    const flat = nodes.get('Topo_Map');
    if (!flat) return;
    fpProps.map.traverse(part => {
      if (part.material?.name === 'Mat_Map_Paper') {
        flat.material.map = part.material.map;
        flat.material.needsUpdate = true;
      }
    });
  }

  function hideAllFpProps() {
    for (const [k, obj] of Object.entries(fpProps)) {
      if (k !== 'lighterFlame') obj.visible = false;
    }
  }

  // 第一人称动作状态机（一次性演出 + 任务持续态）
  const FP_DURATIONS = {
    enter:  0.88,
    zipper: 0.92,
    ignite: 1.35,
    drink:  1.75,
    eat:    1.65,
    lamp:   0.72,
    map:    1.85,
    treat:  1.55,
    repair: 1.55,
    sat:    1.65,
    sleep:  1.15,
    wave:   1.10,
  };
  let fpAction = null;       // { kind, elapsed, duration }
  let warmReach = 0;
  let fpTaskMode = null;     // 'cook' | 'warm' | 'treat' | 'repair' | 'sleep' | null

  function playAction(kind) {
    if (!kind || !FP_DURATIONS[kind]) return false;
    if (kind === 'enter') enterTimer = FP_DURATIONS.enter;
    fpAction = { kind, elapsed: 0, duration: FP_DURATIONS[kind] };
    return true;
  }

  function buildFallbackForearm(color, side) {
    const grp = new THREE.Group();
    const sleeveMat = new THREE.MeshStandardMaterial({ color, roughness: 0.93 });
    const cuffMat = new THREE.MeshStandardMaterial({ color: 0x1c2430, roughness: 0.78 });
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.049, 0.28, 14), sleeveMat);
    sleeve.position.y = -0.14;
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.046, 0.06, 14), cuffMat);
    cuff.position.y = -0.29;
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.11, 0.095), cuffMat);
    glove.position.set(0, -0.37, 0.01);
    grp.add(sleeve, cuff, glove);
    grp.name = side > 0 ? 'FP_Fallback_L' : 'FP_Fallback_R';
    return grp;
  }

  // 只加工帐内副本，室外仍共用 GLB 的原始几何和材质。
  const tentArmGeometry = new WeakMap();
  const tentSleeves = new WeakMap();
  const openGloves = [];
  function fitTentArm(source, side) {
    const geometry = source.clone();
    const pos = geometry.attributes.position;
    const open = pos.clone();
    let hasFingers = false;
    for (let i = 0; i < pos.count; i++) {
      // 前臂沿 -Y 延伸，袖口和表带随袖管一起收窄，到掌根恢复原宽。
      const length = -pos.getY(i);
      const x = pos.getX(i), z = pos.getZ(i);
      const taper = 0.72 + 0.28 * THREE.MathUtils.smoothstep(length, 0.326, 0.355);
      pos.setXYZ(i, x * taper, -length, z * taper);
      open.copyAt(i, pos, i);
      if (length <= 0.41) continue;
      // 以指根为轴松开握持，沿掌宽微微分指。
      const bend = THREE.MathUtils.smoothstep(length, 0.41, 0.455);
      const angle = 0.57 * bend;
      const along = length - 0.41;
      const back = side * x;
      open.setXYZ(i, side * (back * Math.cos(angle) + along * Math.sin(angle)),
        -0.41 - along * Math.cos(angle) + back * Math.sin(angle), z + (z - 0.007) * bend * 0.36);
      hasFingers = true;
    }
    if (hasFingers) {
      geometry.setAttribute('position', open);
      geometry.computeVertexNormals();
      geometry.morphAttributes.normal = [geometry.attributes.normal.clone()];
      geometry.morphAttributes.position = [open];
      geometry.setAttribute('position', pos);
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }

  function prepareTentArm(arm, side) {
    arm.rotation.y = Math.PI;
    arm.traverse(mesh => {
      if (!mesh.isMesh) return;
      const source = mesh.geometry;
      if (!tentArmGeometry.has(source)) tentArmGeometry.set(source, fitTentArm(source, side));
      mesh.geometry = tentArmGeometry.get(source);
      if (mesh.geometry.morphAttributes.position) {
        mesh.updateMorphTargets();
        openGloves.push(mesh);
      }
      const material = mesh.material;
      if (material.name !== 'Mat_Shell_Tint') return;
      if (!tentSleeves.has(material)) {
        const fabric = material.clone();
        fabric.roughness = 0.93;
        fabric.metalness = 0;
        tentSleeves.set(material, fabric);
      }
      mesh.material = tentSleeves.get(material);
    });
  }

  let supplyHand;
  let fpBuiltBlender = false;
  let fpBuiltHighDetail = false;
  function rebuildFpArms(color) {
    const clearMeshes = (parent, keep) => {
      for (const ch of [...parent.children]) {
        if (ch !== keep) parent.remove(ch);
      }
    };
    if (supplyHand) fpRig.remove(supplyHand.root);
    supplyHand = createSupplyHand(color);
    if (supplyHand) fpRig.add(supplyHand.root);
    const mapHand = cloneFpPart('FP_MapHand', color);
    if (mapHand) attachMapHands(mapHand);
    fpMeshL.clear();
    clearMeshes(fpMeshR, fpPropsR);
    openGloves.length = 0;

    // 优先使用专供近景的 /art/fp-viewmodel.glb（带袖口褶皱、左腕海拔表、三节分指防风手套）
    const hiL = cloneFpPart('FP_Forearm_L', color);
    const hiR = cloneFpPart('FP_Forearm_R', color);
    if (hiL && hiR) {
      prepareTentArm(hiL, 1);
      prepareTentArm(hiR, -1);
      fpMeshL.add(hiL);
      fpMeshR.add(hiR);
      fpBuiltBlender = true;
      fpBuiltHighDetail = true;
      upgradeFpPropsToHighDetail();
      return;
    }

    const partL = getHikerModelPart('Mesh_Forearm_L', color);
    const partR = getHikerModelPart('Mesh_Forearm_R', color);
    if (partL && partR) {
      for (const [part,side] of [[partL,'L'],[partR,'R']]) {
        const glove = getHikerModelPart('Mesh_Glove_' + side, color);
        if (glove) {
          glove.position.set(0,-.36,.033);
          glove.rotation.x = .85;
          part.add(glove);
        }
      }
      const prep = (p) => {
        p.rotation.y = Math.PI;
        p.traverse((n) => { if (n.isMesh) { n.castShadow = false; n.receiveShadow = true; n.frustumCulled = false; } });
        return p;
      };
      fpMeshL.add(prep(partL));
      fpMeshR.add(prep(partR));
      fpBuiltBlender = true;
      fpBuiltHighDetail = false;
    } else {
      fpMeshL.add(buildFallbackForearm(color, 1));
      fpMeshR.add(buildFallbackForearm(color, -1));
      fpBuiltBlender = false;
      fpBuiltHighDetail = false;
    }
  }

  function ensureSelfRig(color, loadout) {
    const c = color || '#e54f29';
    const key = `${c}|${loadout || 'balanced'}`;
    const needsArmUpgrade = (isFpViewmodelReady() && !fpBuiltHighDetail) || (isHikerModelReady() && !fpBuiltBlender);
    if (selfColorKey !== key || needsArmUpgrade) {
      selfColorKey = key;
      rebuildFpArms(c);
      if (selfBody?.outfit?.body) selfBodyGroup.remove(selfBody.outfit.body);
      const outfit = makeOutfit(c, loadout || 'balanced');
      outfit.body.scale.setScalar(1.32 / 2.268);
      // 仅保留腰部以下双腿与高帮登山靴（低头清晰可见软壳裤、护膝与靴子，避免胸领穿入相机近裁面）
      if (outfit.upper) outfit.upper.visible = false;
      if (outfit.headGroup) outfit.headGroup.visible = false;
      if (outfit.bag) outfit.bag.visible = false;
      for (const arm of outfit.arms || []) {
        if (arm.shoulder) arm.shoulder.visible = false;
      }
      outfit.body.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
      selfBodyGroup.add(outfit.body);
      selfBody = { outfit };
    }
  }

  preloadFpViewmodel(120);
  onFpViewmodelReady(() => {
    upgradeFpPropsToHighDetail();
    if (selfColorKey) {
      const [c] = selfColorKey.split('|');
      rebuildFpArms(c);
    }
  });
  onHikerModelReady(() => {
    if (selfColorKey && !fpBuiltHighDetail) {
      const [c] = selfColorKey.split('|');
      rebuildFpArms(c);
    }
  });

  function poseSelfBody(dt, reduced) {
    if (!selfBody?.outfit) return;
    const { body, legs } = selfBody.outfit;
    const sm = sleepMix;
    // 有睡袋且已钻入深睡时，双腿完全收进睡袋内部，避免裤腿穿模红/绿睡袋表面；
    // 坐姿或无睡袋仰卧时可见双腿：Rx(+π/2)*Ry(π) 使脚尖朝上、双靴朝向 -Z 帐门方向延伸。
    body.visible = !(hasSelfBag && sm > 0.52);
    if (!body.visible) return;
    body.position.set(
      THREE.MathUtils.lerp(-0.29, -0.33, sm),
      THREE.MathUtils.lerp(-0.40, 0.14, sm),
      THREE.MathUtils.lerp(0.74, -0.32, sm),
    );
    body.rotation.set(
      THREE.MathUtils.lerp(0.0, Math.PI * 0.48, sm),
      Math.PI + 0.04,
      0,
    );
    for (const leg of legs || []) {
      const s = leg.side || 1;
      leg.hip.rotation.set(
        THREE.MathUtils.lerp(-1.42, -0.05, sm),
        THREE.MathUtils.lerp(s * 0.24, 0, sm),
        THREE.MathUtils.lerp(s * 0.14, s * 0.05, sm),
      );
      leg.knee.rotation.set(THREE.MathUtils.lerp(1.26, 0.08, sm), 0, 0);
      leg.ankle.rotation.set(THREE.MathUtils.lerp(-0.18, 0.12, sm), 0, 0);
    }
  }

  function updateFpViewmodel(dt, reduced, effPitch = -0.15) {
    const smoothstep = (e0, e1, x) => {
      const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const breath = reduced ? 0 : Math.sin(time * 2.05);
    const breath2 = reduced ? 0 : Math.cos(time * 2.05);
    const sm = sleepMix;
    const hideWhileDeepSleep = smoothstep(0.65, 0.98, sm);
    const downLook = smoothstep(0.32, 0.98, -effPitch);

    swayYaw = THREE.MathUtils.damp(swayYaw, 0, 8.5, dt);
    swayPitch = THREE.MathUtils.damp(swayPitch, 0, 8.5, dt);

    // 基础左右臂位姿（《森林》经典坐姿第一人称：左右防风手套与袖口在视野下沿左右两侧自然入镜，不挡中央装备）
    // 低头看双腿/靴子时，静息双臂略向两侧收开，避免袖口挡住膝部视线
    const idleSpread = (!fpAction && !fpTaskMode) ? downLook : 0;
    const L = {
      x: -0.24 - idleSpread * 0.045,
      y: -0.205 + breath * 0.004 - hideWhileDeepSleep * 0.18 - idleSpread * 0.025,
      z: -0.11 + idleSpread * 0.02,
      rx: 1.42,
      ry: -0.16,
      rz: -0.18,
    };
    const R = {
      x:  0.24 + idleSpread * 0.045,
      y: -0.205 + breath2 * 0.004 - hideWhileDeepSleep * 0.18 - idleSpread * 0.025,
      z: -0.11 + idleSpread * 0.02,
      rx: 1.42,
      ry:  0.16,
      rz:  0.18,
    };

    fpArmL.visible = fpArmR.visible = true;
    mapPose.visible = false;
    if (supplyHand) supplyHand.root.visible = false;
    hideAllFpProps();

    if (!fpAction && fpTaskMode && sm < 0.5) {
      if (fpTaskMode === 'cook') {
        const warm = reduced ? 0 : Math.sin(time * 2.8);
        const spread = Math.min(0.21, 0.11 + camera.aspect * 0.09);
        L.x = -spread; L.y = -0.19 + warm * 0.005; L.z = -0.20; L.rx = 1.88; L.ry = -0.17; L.rz = 0.26;
        R.x = spread; R.y = -0.18 - warm * 0.004; R.z = -0.21; R.rx = 1.99; R.ry = 0.10; R.rz = -0.30;
        fpProps.mug.visible = true;
        fpProps.mug.position.set(-0.14, -0.06, -0.074);
        fpProps.mug.rotation.set(-1.98, 0, 0);
      } else if (fpTaskMode === 'treat') {
        const w = reduced ? 0 : Math.sin(time * 5.2);
        L.x = -0.14; L.y = -0.165; L.z = -0.19; L.rx = 1.50; L.ry = -0.34; L.rz = -0.30;
        R.x =  0.13 + w * 0.024; R.y = -0.155 + Math.cos(time * 5.2) * 0.015; R.z = -0.20; R.rx = 1.54; R.ry = 0.34; R.rz = 0.30 + w * 0.16;
        fpProps.bandage.visible = true;
        fpProps.bandage.position.set(-0.02, -0.04, 0.04);
        fpProps.bandage.rotation.set(-0.8, time * 2.2, 0.3);
      } else if (fpTaskMode === 'repair') {
        const w = reduced ? 0 : Math.sin(time * 5.8);
        L.x = -0.15; L.y = -0.170; L.z = -0.18; L.rx = 1.48; L.ry = -0.30; L.rz = -0.28;
        R.x =  0.14 + w * 0.028; R.y = -0.160; R.z = -0.19; R.rx = 1.52; R.ry = 0.32; R.rz = 0.28 + w * 0.20;
        fpProps.tape.visible = true;
        fpProps.tape.position.set(-0.02, -0.04, 0.04);
        fpProps.tape.rotation.set(-1.1, 0.3, w * 0.4);
      }
    }

    if (fpAction) {
      fpAction.elapsed += dt;
      if (fpAction.elapsed >= fpAction.duration) {
        fpAction = null;
      } else {
        const u = clamp(fpAction.elapsed / fpAction.duration, 0, 1);
        const envInOut = smoothstep(0.0, 0.20, u) * (1 - smoothstep(0.76, 1.0, u));
        const kind = fpAction.kind;

        if (kind === 'enter') {
          const p = smoothstep(0.0, 0.22, u) * (1 - smoothstep(0.55, 1.0, u));
          L.y += 0.035 * p; L.z -= 0.07 * p; L.rx += 0.15 * p;
          R.y += 0.035 * p; R.z -= 0.07 * p; R.rx += 0.15 * p;
        } else if (kind === 'zipper') {
          const reach = smoothstep(0.0, 0.25, u) * (1 - smoothstep(0.75, 1.0, u));
          const sweep = smoothstep(0.22, 0.78, u);
          const dir = doorTarget > 0.5 ? 1 : -1;
          R.x = THREE.MathUtils.lerp(R.x, 0.06 + dir * (sweep - 0.5) * 0.24, reach);
          R.y = THREE.MathUtils.lerp(R.y, -0.09 + Math.sin(sweep * Math.PI) * 0.10, reach);
          R.z = THREE.MathUtils.lerp(R.z, -0.24, reach);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.62, reach);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.14 - dir * (sweep - 0.5) * 0.36, reach);
        } else if (kind === 'ignite') {
          // 右手举高山打火机伸向门厅炉头，明黄火苗清晰跃动在掌前上方
          const reach = smoothstep(0.0, 0.24, u) * (1 - smoothstep(0.76, 1.0, u));
          const spark = smoothstep(0.24, 0.74, u);
          R.x = THREE.MathUtils.lerp(R.x, Math.min(0.205, 0.117 + camera.aspect * 0.075), reach);
          R.y = THREE.MathUtils.lerp(R.y, -0.164, reach);
          R.z = THREE.MathUtils.lerp(R.z, -0.22, reach);
          R.rx = THREE.MathUtils.lerp(R.rx, 2.10, reach);
          R.rz = THREE.MathUtils.lerp(R.rz, -0.42, reach);
          fpProps.lighter.visible = reach > 0.18;
          fpProps.lighter.position.set(-0.065, -0.065, -0.077);
          fpProps.lighter.scale.setScalar(1.35);
          fpProps.lighter.rotation.set(-2.10, 0.1, -0.08);
          if (fpProps.lighterFlame) {
            fpProps.lighterFlame.visible = spark > 0.1;
            const flicker = reduced ? 0 : 0.14 * Math.sin(time * 32);
            fpProps.lighterFlame.scale.y = 1 + flicker;
            // GLB 火苗原点在机身中心，缩放时让焰根紧贴喷口。
            if (fpPropsHighDetail) fpProps.lighterFlame.position.y = -0.05 * flicker;
          }
        } else if (supplyHand && (kind === 'drink' || kind === 'eat')) {
          R.y -= .18 * smoothstep(0,.10,Math.min(u,1-u));
          if (u >= .09 && u < .91) {
            fpArmR.visible = false;
            supplyHand.pose(kind,u,camera,reduced);
          }
        } else if (kind === 'drink') {
          // 《森林》式第一人称喝水：右手五指手套稳握冰蓝金属保温水壶倾斜饮水
          const lift = envInOut;
          const pour = smoothstep(0.24, 0.42, u) * (1 - smoothstep(0.70, 0.86, u));
          const gulp = Math.sin(u * Math.PI * 5.0) * pour;
          R.x = THREE.MathUtils.lerp(R.x, 0.17, lift);
          R.y = THREE.MathUtils.lerp(R.y, -0.13 + 0.045 * pour + 0.008 * gulp, lift);
          R.z = THREE.MathUtils.lerp(R.z, -0.20, lift);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.54 + 0.16 * pour, lift);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.32, lift);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.24 + 0.26 * pour, lift);
          fpProps.bottle.visible = lift > 0.15;
          fpProps.bottle.position.set(-0.06, -0.06, 0.08);
          fpProps.bottle.scale.setScalar(1.15);
          fpProps.bottle.rotation.set(-1.48 + 0.56 * pour, 0.12, 0.44 * pour);
        } else if (kind === 'eat') {
          const lift = envInOut;
          const bite = Math.max(0, Math.sin(u * Math.PI * 4.0)) * smoothstep(0.22, 0.35, u) * (1 - smoothstep(0.74, 0.88, u));
          R.x = THREE.MathUtils.lerp(R.x, 0.15, lift);
          R.y = THREE.MathUtils.lerp(R.y, -0.14 + 0.04 * bite, lift);
          R.z = THREE.MathUtils.lerp(R.z, -0.19 + 0.03 * bite, lift);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.58 + 0.14 * bite, lift);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.34, lift);
          L.x = THREE.MathUtils.lerp(L.x, -0.19, lift * 0.7);
          L.y = THREE.MathUtils.lerp(L.y, -0.18, lift * 0.7);
          L.z = THREE.MathUtils.lerp(L.z, -0.16, lift * 0.7);
          fpProps.food.visible = lift > 0.15;
          fpProps.food.position.set(-0.04, -0.06, 0.06);
          fpProps.food.scale.setScalar(1.15);
          fpProps.food.rotation.set(-1.38 + 0.22 * bite, 0.18, 0.24);
        } else if (kind === 'lamp') {
          const tap = Math.sin(u * Math.PI);
          R.x = THREE.MathUtils.lerp(R.x, 0.16, tap);
          R.y = THREE.MathUtils.lerp(R.y, -0.02, tap);
          R.z = THREE.MathUtils.lerp(R.z, -0.14, tap);
          R.rx = THREE.MathUtils.lerp(R.rx, 2.02, tap);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.34, tap);
        } else if (kind === 'map') {
          const reach = smoothstep(0,.095,u) * (1-smoothstep(.905,1,u));
          L.y -= .30 * reach;
          R.y -= .30 * reach;
          if (reach > .98) {
            const hold = smoothstep(.08,.29,u) * (1-smoothstep(.71,.92,u));
            const halfHeight = .39 * Math.tan(camera.fov * Math.PI / 360);
            fpArmL.visible = fpArmR.visible = false;
            mapPose.visible = fpProps.map.visible = true;
            mapPose.scale.setScalar(halfHeight * Math.min(4.3, camera.aspect * 4.15));
            mapPose.position.set(swayYaw*.01, halfHeight * (-1.59 + 1.49*hold + breath*.012), -.39);
            mapPose.rotation.set(-.63 + .39*hold + swayPitch*.045, -.025 + swayYaw*.05, -.018 + breath*.01);
          }
        } else if (kind === 'sat') {
          const hold = envInOut;
          R.x = THREE.MathUtils.lerp(R.x, 0.15, hold);
          R.y = THREE.MathUtils.lerp(R.y, -0.13, hold);
          R.z = THREE.MathUtils.lerp(R.z, -0.20, hold);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.56, hold);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.28, hold);
          fpProps.sat.visible = hold > 0.15;
          fpProps.sat.position.set(-0.04, -0.06, 0.06);
          fpProps.sat.scale.setScalar(1.18);
          fpProps.sat.rotation.set(-1.48, -0.22, 0.12);
        } else if (kind === 'treat' || kind === 'repair') {
          const hold = envInOut;
          const w = Math.sin(u * Math.PI * 5.0) * hold;
          L.x = THREE.MathUtils.lerp(L.x, -0.15, hold);
          L.y = THREE.MathUtils.lerp(L.y, -0.16, hold);
          L.z = THREE.MathUtils.lerp(L.z, -0.19, hold);
          L.rx = THREE.MathUtils.lerp(L.rx, 1.48, hold);
          L.ry = THREE.MathUtils.lerp(L.ry, -0.34, hold);
          R.x = THREE.MathUtils.lerp(R.x, 0.14 + w * 0.026, hold);
          R.y = THREE.MathUtils.lerp(R.y, -0.15, hold);
          R.z = THREE.MathUtils.lerp(R.z, -0.20, hold);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.50, hold);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.34, hold);
          const prop = kind === 'treat' ? fpProps.bandage : fpProps.tape;
          prop.visible = hold > 0.15;
          prop.position.set(-0.03, -0.04, 0.05);
          prop.scale.setScalar(1.15);
          prop.rotation.set(-1.1, u * 4.0, 0.25);
        } else if (kind === 'sleep') {
          const pull = smoothstep(0.0, 0.45, u) * (1 - smoothstep(0.75, 1.0, u));
          L.x = THREE.MathUtils.lerp(L.x, -0.16, pull);
          L.y = THREE.MathUtils.lerp(L.y, -0.14, pull);
          L.z = THREE.MathUtils.lerp(L.z, -0.17, pull);
          L.rx = THREE.MathUtils.lerp(L.rx, 1.54, pull);
          R.x = THREE.MathUtils.lerp(R.x, 0.16, pull);
          R.y = THREE.MathUtils.lerp(R.y, -0.14, pull);
          R.z = THREE.MathUtils.lerp(R.z, -0.17, pull);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.54, pull);
        } else if (kind === 'wave') {
          const reach = envInOut;
          const wag = Math.sin(u * Math.PI * 4.5) * reach;
          R.x = THREE.MathUtils.lerp(R.x, 0.20 + wag * 0.04, reach);
          R.y = THREE.MathUtils.lerp(R.y, -0.10, reach);
          R.z = THREE.MathUtils.lerp(R.z, -0.20, reach);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.70, reach);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.16 + wag * 0.22, reach);
        }
      }
    }

    // 打火机放下后再伸手，结束时沿原路径收回。持物动作优先使用原握姿。
    const warming = fpTaskMode === 'warm' && !fpAction && sm < 0.5;
    warmReach = clamp(warmReach + dt * (warming ? 1.7 : -2.4), 0, 1);
    const reach = smoothstep(0, 1, warmReach);
    const turn = reduced ? 0 : Math.sin(time * 1.55);
    const roll = reduced ? 0 : Math.sin(time * 1.55 - 0.9);
    const width = Math.min(1, camera.aspect / 0.84);
    const zoom = Math.tan(camera.fov * Math.PI / 360) / 0.65;
    const size = (0.35 + 0.65 * width) * Math.min(1, zoom);
    if (reach > 0) {
      const spread = (0.188 + 0.022 * smoothstep(0.85, 1.5, camera.aspect)) * size;
      const pose = (arm, side) => {
        const lift = side * (0.005 + 0.011 * turn);
        arm.x = THREE.MathUtils.lerp(arm.x, side * spread, reach);
        arm.y = THREE.MathUtils.lerp(arm.y, (-0.169 + lift) * size, reach);
        arm.z = THREE.MathUtils.lerp(arm.z, -0.35 + (0.14 + lift) * size, reach);
        arm.rx = THREE.MathUtils.lerp(arm.rx, 2.31 + 0.025 * breath, reach);
        arm.ry *= 1 - reach;
        arm.rz = THREE.MathUtils.lerp(arm.rz, -side * 0.5 + 0.035 * roll, reach);
      };
      pose(L, -1);
      pose(R, 1);
    }
    for (const mesh of openGloves) mesh.morphTargetInfluences[0] = reach * (0.9 + 0.08 * turn);
    const holdingProp = !!(fpAction || fpTaskMode);
    fpRig.position.set(0, holdingProp ? downLook * 0.024 : 0, holdingProp ? downLook * 0.022 : 0);
    const s = 0.48 * THREE.MathUtils.lerp(1, size, reach);
    setVisible('Topo_Map', !mapPose.visible);
    fpArmL.scale.setScalar(s);
    fpArmR.scale.setScalar(s);
    fpArmL.position.set(L.x + swayYaw * 0.036, L.y + swayPitch * 0.028, L.z);
    fpArmL.rotation.set(L.rx + swayPitch * 0.14, L.ry + swayYaw * 0.20, L.rz);
    fpArmR.position.set(R.x + swayYaw * 0.036, R.y + swayPitch * 0.028, R.z);
    fpArmR.rotation.set(R.rx + swayPitch * 0.14, R.ry + swayYaw * 0.20, R.rz);
    if (reach > 0) {
      fpArmL.rotateY((-1.73 + 0.23 * roll) * reach);
      fpArmR.rotateY((1.53 + 0.27 * roll) * reach);
    }
  }

  function disposeMateTag() {
    if (!mateAvatar?.tag) return;
    mateAvatar.tag.material?.map?.dispose?.();
    mateAvatar.tag.material?.dispose?.();
    mateGroup.remove(mateAvatar.tag);
    mateAvatar.tag = null;
  }

  function ensureMateAvatar(color, loadout, labelText) {
    const key = `${color}|${loadout}`;
    if (!mateAvatar || mateAvatar.key !== key) {
      disposeMateTag();
      if (mateAvatar?.outfit?.body) mateGroup.remove(mateAvatar.outfit.body);
      mateHitMeshes.length = 0;
      const outfit = makeOutfit(color || '#7fdcff', loadout || 'balanced');
      // 贴合双人高山帐坐高的自然比例，帐内卸下大背包与登山杖
      outfit.body.scale.setScalar(1.34 / 2.268);
      if (outfit.bag) outfit.bag.visible = false;
      for (const arm of outfit.arms || []) {
        if (arm.stick) arm.stick.visible = false;
      }
      const registerMateHits = () => {
        mateHitMeshes.length = 0;
        outfit.body.traverse((o) => {
          if (o.isMesh) {
            meshKeyMap.set(o, 'mate');
            mateHitMeshes.push(o);
          }
        });
      };
      registerMateHits();
      outfit.onUpgrade?.(registerMateHits);
      mateGroup.add(outfit.body);
      mateAvatar = { key, outfit, tag: null, tagText: '' };
    }
    if (mateAvatar.tagText !== labelText) {
      disposeMateTag();
      const tag = makeTextSprite({
        text: labelText,
        color: '#f7f1e3',
        bg: 'rgba(10,22,30,0.78)',
        border: color || '#7fdcff',
        width: 384,
        height: 84,
        font: '600 34px "PingFang SC", "Hiragino Sans GB", sans-serif',
        worldScale: 0.34,
      });
      tag.position.set(0.46, 0.96, 0.22);
      mateGroup.add(tag);
      mateAvatar.tag = tag;
      mateAvatar.tagText = labelText;
    }
  }

  function poseMateAvatar(dt, reduced) {
    if (!mateGroup.visible || !mateAvatar?.outfit) return;
    const { body, upper, headGroup, arms, legs, headlamp } = mateAvatar.outfit;
    mateSleepMix = THREE.MathUtils.damp(mateSleepMix, mateState.sleeping ? 1 : 0, 3.6, dt);
    const sm = mateSleepMix;
    const breath = reduced ? 0 : Math.sin(time * (sm > 0.5 ? 1.35 : 2.1));
    const shiverAmt = !reduced && mateState.shiver && sm < 0.5 ? 1 : 0;
    const shivX = shiverAmt * Math.sin(time * 28.0) * 0.014;
    const shivZ = shiverAmt * Math.cos(time * 33.0) * 0.018;

    // 坐姿位于右侧睡袋中段，自然斜朝玩家与中央地图；入睡后平滑卧倒进右侧睡袋
    body.position.set(
      0.47 + sm * 0.01,
      THREE.MathUtils.lerp(-0.34, 0.20, sm),
      THREE.MathUtils.lerp(-0.14, 0.36, sm),
    );
    body.rotation.set(
      THREE.MathUtils.lerp(0.0, -Math.PI * 0.48, sm),
      THREE.MathUtils.lerp(-0.78, Math.PI + 0.06, sm),
      0,
    );

    const cookLean = mateState.cooking && sm < 0.5 ? 0.26 : 0;
    const injHunch = mateState.injured && sm < 0.5 ? 0.16 : 0;
    upper.position.y = 1.035;
    upper.rotation.set(
      THREE.MathUtils.lerp(0.14 + cookLean + injHunch + breath * 0.018, 0.04 + breath * 0.012, sm) + shivX,
      THREE.MathUtils.lerp(mateState.cooking ? -0.32 : 0.18 * Math.sin(time * 0.45) * (reduced ? 0 : 1), 0, sm),
      shivZ,
    );

    if (headGroup) {
      const lookYaw = reduced ? 0 : Math.sin(time * 0.65) * 0.22;
      headGroup.rotation.set(
        THREE.MathUtils.lerp(mateState.cooking ? 0.22 : -0.04, 0.12, sm),
        THREE.MathUtils.lerp(mateState.cooking ? -0.25 : lookYaw, -0.28, sm),
        THREE.MathUtils.lerp(0, 0.18, sm),
      );
    }

    // 双腿：坐姿屈膝盘腿在防潮垫上；入睡后伸直藏入睡袋中
    for (const leg of legs || []) {
      const s = leg.side || 1;
      leg.hip.rotation.set(
        THREE.MathUtils.lerp(-1.42, -0.08, sm),
        THREE.MathUtils.lerp(s * 0.36, 0, sm),
        THREE.MathUtils.lerp(s * 0.28, s * 0.04, sm),
      );
      leg.knee.rotation.x = THREE.MathUtils.lerp(1.52, 0.16, sm);
      leg.ankle.rotation.x = THREE.MathUtils.lerp(-0.18, 0.1, sm);
    }

    // 双臂：坐姿轻放膝上；照看炉具时右手前伸微动；发抖/受伤时双臂环抱胸前
    for (const arm of arms || []) {
      const s = arm.side || 1;
      const isRight = s < 0;
      const cookReach = mateState.cooking && isRight && sm < 0.5 ? 1 : 0;
      const hug = (mateState.shiver || mateState.injured) && !cookReach && sm < 0.5 ? 1 : 0;
      arm.shoulder.rotation.set(
        THREE.MathUtils.lerp(-0.52 - cookReach * 0.68 - hug * 0.36, -0.18, sm),
        THREE.MathUtils.lerp(hug * s * 0.45, 0, sm),
        THREE.MathUtils.lerp(s * (0.22 - hug * 0.14), s * 0.12, sm),
      );
      arm.wrist.rotation.x = .85;
      arm.elbow.rotation.x = THREE.MathUtils.lerp(
        -0.88 - hug * 0.72 + (cookReach && !reduced ? Math.sin(time * 2.8) * 0.12 : 0),
        -0.42,
        sm,
      );
    }

    if (headlamp) {
      headlamp.visible = !!mateState.lampOn && sm < 0.6;
      if (headlamp.material) headlamp.material.emissiveIntensity = mateState.lampOn ? 2.4 : 0;
    }
    if (mateAvatar.tag) {
      mateAvatar.tag.position.set(0.47, THREE.MathUtils.lerp(0.92, 0.44, sm), THREE.MathUtils.lerp(-0.14, 0.32, sm));
    }
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function indexScene(gltfRoot) {
    root = gltfRoot;
    nodes.clear();
    hitMeshes.length = 0;
    root.traverse((o) => {
      if (o.name) nodes.set(o.name, o);
      if (o.isMesh) {
        // 克隆材质确保每个交互组独立高亮不互相串色
        if (o.material) {
          o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
          const m = Array.isArray(o.material) ? o.material[0] : o.material;
          if (m?.emissive) baseEmissive.set(m, { col: m.emissive.clone(), inten: m.emissiveIntensity ?? 0 });
        }
        if (o.name === 'Tent_Shell_Alpine_Canopy') alpineMat = o.material;
        if (o.name === 'Tent_Shell_Normal_Canopy') normalMat = o.material;
        const key = targetKeyForObject(o);
        if (key) {
          meshKeyMap.set(o, key);
          hitMeshes.push(o);
        }
      }
    });
    // 门外点击面默认透明不可见（但可射线命中）
    const exitMesh = nodes.get('Interact_DoorExit');
    if (exitMesh?.material) {
      exitMesh.material.transparent = true;
      exitMesh.material.opacity = 0;
      exitMesh.material.depthWrite = false;
    }
    scene.add(root);
    syncMapTexture();
    nodes.get('Interact_Stove')?.getWorldPosition(flameLight.position);
    flameLight.position.y += .20;
    nodes.get('Prop_Pot')?.getWorldPosition(steamPoints.position);
    steamPoints.position.y += .12;
  }

  function startLoadNow() {
    if (loadPromise) return loadPromise;
    if (unloading) return Promise.resolve(false);
    status = 'loading';
    abortCtrl = new AbortController();
    loadPromise = fetch(GLB_URL, { signal: abortCtrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (unloading) return false;
        return new Promise((resolve) => {
          const loader = new GLTFLoader();
          loader.parse(
            buf,
            '',
            (gltf) => {
              if (unloading) { resolve(false); return; }
              indexScene(gltf.scene);
              status = 'ready';
              resolve(true);
            },
            (err) => {
              if (!unloading) console.warn('帐内 3D 模型解析失败，回退至列表面板', err);
              status = 'failed';
              resolve(false);
            },
          );
        });
      })
      .catch((err) => {
        if (!unloading && err?.name !== 'AbortError') {
          console.warn('帐内 3D 模型加载失败，回退至列表面板', err);
          status = 'failed';
        } else {
          status = 'idle';
          loadPromise = null;
        }
        return false;
      });
    return loadPromise;
  }

  function preload(delayMs = 0) {
    if (loadPromise || unloading) return loadPromise || Promise.resolve(false);
    if (delayMs > 0) {
      if (!preloadTimer) {
        preloadTimer = setTimeout(() => {
          preloadTimer = null;
          if (!unloading) startLoadNow();
        }, delayMs);
      }
      return Promise.resolve(false);
    }
    if (preloadTimer) { clearTimeout(preloadTimer); preloadTimer = null; }
    return startLoadNow();
  }

  function setVisible(name, vis) {
    const o = nodes.get(name);
    if (o) o.visible = !!vis;
  }

  function setHoverHighlight(nextKey) {
    if (nextKey === hoveredKey) return;
    hoveredKey = nextKey;
    for (const mesh of hitMeshes) {
      const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!m || !m.emissive || mesh.name === 'Interact_DoorExit') continue;
      const base = baseEmissive.get(m);
      if (!base) continue;
      if (meshKeyMap.get(mesh) === hoveredKey && mesh.visible) {
        m.emissive.setHex(0xffb86b);
        m.emissiveIntensity = Math.max(base.inten, 0.34);
      } else {
        m.emissive.copy(base.col);
        m.emissiveIntensity = base.inten;
      }
    }
  }

  function isObjectChainVisible(o) {
    let cur = o;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  function pick(clientX, clientY) {
    if (status !== 'ready') return null;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const visibleHits = [...hitMeshes, ...mateHitMeshes].filter(isObjectChainVisible);
    const hits = raycaster.intersectObjects(visibleHits, false);
    if (!hits.length) return null;
    for (const h of hits) {
      const key = meshKeyMap.get(h.object);
      if (key) return { key, point: h.point, distance: h.distance };
    }
    return null;
  }

  function syncState(run, env = {}) {
    if (status !== 'ready' || !run) return;
    const t = run.tent || {};
    const d = run.derived || {};
    const isAlpine = t.tentId === 'alpineTent';
    setVisible('Tent_Shell_Alpine', isAlpine);
    setVisible('Tent_Shell_Normal', !isAlpine);

    // 同步门帘材质匹配当前帐篷款式
    const curtainMat = isAlpine ? alpineMat : normalMat;
    if (curtainMat) {
      for (const cname of ['DoorCurtain_Left', 'DoorCurtain_Right']) {
        const cm = nodes.get(cname);
        if (cm && cm.material && cm.material.map !== curtainMat.map) {
          cm.material.map = curtainMat.map;
          cm.material.color.copy(curtainMat.color);
          cm.material.needsUpdate = true;
        }
      }
    }

    // 睡袋按实际装备切换（没带睡袋则只露蛋巢防潮垫）
    hasSelfBag = d.bagId === 'downBag' || d.bagId === 'bag';
    setVisible('Interact_Bag_Self_Down', d.bagId === 'downBag');
    setVisible('Interact_Bag_Self_Normal', d.bagId === 'bag');
    // 受潮变暗反馈
    const wet = clamp(run.needs?.wet || 0, 0, 1);
    for (const bname of ['Interact_Bag_Self_Down_Body', 'Interact_Bag_Self_Normal_Body']) {
      const bm = nodes.get(bname);
      if (bm?.material) bm.material.roughness = clamp(0.62 - wet * 0.28, 0.25, 0.85);
    }

    // 轻装 / 标准 / 重装三档背包切换（随旅途消耗动态变轻！）
    const massG = run.massG ?? d.massG ?? 12000;
    const tier = massG < 10000 ? 'light' : massG <= 15500 ? 'normal' : 'heavy';
    setVisible('Prop_Backpack_Light', tier === 'light');
    setVisible('Prop_Backpack_Normal', tier === 'normal');
    setVisible('Prop_Backpack_Heavy', tier === 'heavy');

    // 同帐队友位与 3D 坐姿/入睡人物
    const mateInfo = env.mate || null;
    const hasMate = !!mateInfo || (t.occupants?.length || 0) > 1;
    setVisible('Interact_Mate_Slot', hasMate);
    if (hasMate && mateInfo) {
      const taskTextMap = { sleep: '休眠中', cook: '煮食中', warm: '取暖中', melt: '融雪中', dry: '烘干中', treat: '包扎中', repair: '维修中' };
      const statusTag = mateInfo.taskKind ? taskTextMap[mateInfo.taskKind] || '' : mateInfo.injured ? '受伤' : mateInfo.shiver ? '发抖' : '同帐';
      const label = statusTag ? `${mateInfo.name} · ${statusTag}` : mateInfo.name;
      mateState = {
        present: true,
        sleeping: mateInfo.taskKind === 'sleep',
        cooking: STOVE_TASKS.includes(mateInfo.taskKind),
        shiver: !!mateInfo.shiver,
        injured: !!mateInfo.injured,
        lampOn: !!mateInfo.lampOn,
        name: mateInfo.name || '同伴',
        color: mateInfo.color || '#7fdcff',
        loadout: mateInfo.loadout || 'balanced',
        taskLabel: statusTag,
      };
      ensureMateAvatar(mateState.color, mateState.loadout, label);
      mateGroup.visible = true;
    } else {
      mateState.present = false;
      mateGroup.visible = false;
    }

    // 同步自身第一人称身体/手臂配色与当前持续任务演出模式
    ensureSelfRig(env.selfColor || '#e54f29', env.selfLoadout || 'balanced');
    const tk = run.task?.kind || null;
    fpTaskMode = (tk === 'cook' || tk === 'melt' || tk === 'dry')
      ? 'cook'
      : (tk === 'warm' || tk === 'treat' || tk === 'repair' || tk === 'sleep')
        ? tk
        : null;

    // 门厅炉具、火焰与气罐数量
    const stoves = run.stoves || [];
    const hasStove = d.stove || stoves.length > 0;
    setVisible('Interact_Stove', hasStove);
    const totalFuel = Math.max(d.fuelUnits || 0, stoves.reduce((s, x) => s + (x.fuel || 0), 0));
    const canCount = hasStove || totalFuel > 0 ? Math.min(4, Math.ceil(totalFuel / 4)) : 0;
    for (let i = 1; i <= 4; i++) setVisible(`Prop_Fuel_${i}`, i <= canCount);

    const activeTask = (...kinds) => kinds.includes(tk) ||
      (t.occupantDetails || []).some(o => kinds.includes(o.taskKind));
    const anyCooking = activeTask(...STOVE_TASKS);
    setVisible('Prop_Flame', hasStove && anyCooking);

    // 压缩食品袋堆（1~3 袋随余粮变化）
    const foodQty = d.food || 0;
    setVisible('Prop_Food_1', foodQty >= 1);
    setVisible('Prop_Food_2', foodQty >= 3);
    setVisible('Prop_Food_3', foodQty >= 6);

    // 水壶数量
    const bottles = d.bottles || 0;
    setVisible('Prop_WaterBottle_1', bottles >= 1);
    setVisible('Prop_WaterBottle_2', bottles >= 3);

    // 头灯、晾衣、急救包、维修包、登山杖、卫星通信器、防滑套、协作绳、收帐地钉、破损裂口
    setVisible('Interact_Lamp_Hook', !!d.lamp);
    setVisible('Interact_WetClothes', wet > 0.12 || run.task?.kind === 'dry');
    setVisible('Interact_Medkit', (d.kits || 0) > 0);
    const showRepair = (d.repairs || 0) > 0 || !!d.poles;
    setVisible('Interact_RepairKit', showRepair);
    setVisible('Repair_TrekPole', !!d.poles);
    setVisible('Repair_Roll', (d.repairs || 0) > 0);
    setVisible('Repair_DuctTape', (d.repairs || 0) > 0);
    setVisible('Interact_SatPhone', !!d.sat);
    setVisible('Prop_Grip', !!d.grip);
    setVisible('Prop_ClimbRope', !!d.rope);
    setVisible('Interact_PackPeg', !!t.isOwner);
    setVisible('Tent_Tear', (t.durability ?? 100) < 48);

    // 同步帐内布光与门外天色
    const storm = clamp(env.storm ?? run.weather?.intensity ?? 0, 0, 1);
    const night = clamp(env.nightMix ?? run.day?.nightMix ?? 0.5, 0, 1);
    const tod = env.timeOfDay ?? run.day?.timeOfDay ?? 0.5;
    const lampOn = !!(run.lampOn && d.lamp);

    // 门外天空色（拂晓/正午/黄昏/深夜/白毛风平滑插值）
    const dawnDusk = Math.max(
      Math.exp(-(((tod - 0.27) / 0.055) ** 2)),
      Math.exp(-(((tod - 0.74) / 0.06) ** 2)),
    );
    const bgCol = new THREE.Color(0x5d90c4);
    bgCol.lerp(new THREE.Color(0xd17e52), dawnDusk * 0.65);
    bgCol.lerp(new THREE.Color(0x0b1629), night * 0.92);
    bgCol.lerp(new THREE.Color(0x9fb0c2), storm * (1 - night * 0.65) * 0.75);
    scene.background.copy(bgCol);
    ridgeMat.color.copy(bgCol).multiplyScalar(0.55);
    slopeMat.color.copy(bgCol).lerp(new THREE.Color(0xdce8f4), 0.45);

    // 顶灯亮度（开灯暖黄充盈；关灯靠门外自然光+微弱护眼底光，确保始终能看清并点选）
    handLight.intensity = lampOn ? .92 : .26 + (1-night)*.42;
    lampLight.intensity = lampOn ? 2.55 : (0.55 + (1 - night) * 0.55);
    lampLight.color.setHex(lampOn ? 0xffb668 : (night > 0.5 ? 0x8bb4e8 : 0xfff0dc));
    const bulb = nodes.get('Lamp_Bulb');
    if (bulb?.material) {
      bulb.material.emissiveIntensity = lampOn ? 3.2 : 0.08;
    }
    bounceLight.color.setHex(isAlpine ? 0xff9b4c : 0x7cb5d2);
    bounceLight.intensity = (lampOn ? 1.05 : 0.42) + (1 - night) * 0.35;
    skyLight.color.copy(bgCol).lerp(new THREE.Color(0xffffff), 0.35);
    skyLight.intensity = (0.55 + (1 - night) * 1.15) * (0.45 + 0.55 * doorOpen);
    hemi.intensity = 0.45 + (1 - night) * 0.55 + (lampOn ? 0.25 : 0);

    // 炉火蓝光与蒸汽
    const flicker = 0.85 + 0.15 * Math.sin(time * 24.0) * Math.cos(time * 13.0);
    flameLight.intensity = hasStove && anyCooking ? 1.55 * flicker : 0;
    steamMat.opacity = hasStove && activeTask('cook', 'melt') ? .45 : 0;

    // 门外飘雪
    snowMat.opacity = storm > 0.06 ? clamp(storm * 0.95, 0.18, 0.95) : (night > 0.5 ? 0.28 : 0.0);
  }

  function stepAnimation(dt, run, env = {}) {
    time += dt;
    const reduced = !!env.reducedMotion;
    const storm = clamp(env.storm ?? run?.weather?.intensity ?? 0, 0, 1);
    const sleeping = run?.task?.kind === 'sleep';

    if (enterTimer > 0) enterTimer = Math.max(0, enterTimer - dt);
    const enterMix = enterTimer > 0 ? Math.sin((enterTimer / FP_DURATIONS.enter) * Math.PI) : 0;

    sleepMix = THREE.MathUtils.damp(sleepMix, sleeping ? 1 : 0, 3.2, dt);
    curEye.lerpVectors(baseEye, sleepEye, sleepMix);
    const breathY = reduced ? 0 : Math.sin(time * 1.95) * 0.0055 * (1 - sleepMix * 0.6);
    const enterDipY = reduced ? 0 : -0.10 * enterMix;
    const enterFwdZ = reduced ? 0 : -0.12 * enterMix;

    yaw = THREE.MathUtils.damp(yaw, targetYaw, 14, dt);
    pitch = THREE.MathUtils.damp(pitch, targetPitch, 14, dt);
    const drinkHeadTilt = (!reduced && fpAction?.kind === 'drink')
      ? 0.14 * Math.sin(clamp((fpAction.elapsed / fpAction.duration - 0.18) / 0.68, 0, 1) * Math.PI)
      : 0;

    fov = THREE.MathUtils.damp(fov, targetFov, 7, dt);
    camera.fov = fov;
    camera.position.set(curEye.x, curEye.y + breathY + enterDipY, curEye.z + enterFwdZ);

    const effPitch = clamp(pitch + sleepMix * 0.22 + drinkHeadTilt - enterMix * 0.14, -1.08, 0.68);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(effPitch, yaw, 0);
    camera.updateMatrixWorld();

    poseSelfBody(dt, reduced);
    updateFpViewmodel(dt, reduced, effPitch);

    // 门帘平滑开合
    doorOpen = THREE.MathUtils.damp(doorOpen, doorTarget, 5.5, dt);
    poseMateAvatar(dt, reduced);
    const leftC = nodes.get('DoorCurtain_Left');
    const rightC = nodes.get('DoorCurtain_Right');
    if (leftC && rightC) {
      const closed = 1 - THREE.MathUtils.smoothstep(doorOpen,.16,.92);
      for (const curtain of [leftC,rightC]) {
        if (curtain.morphTargetInfluences) curtain.morphTargetInfluences[0] = closed;
      }
      for (const name of ['Zipper_Pull','Zipper_Cord']) {
        const pull = nodes.get(name);
        if (pull) pull.position.x = -.354*closed;
      }
    }

    if (!reduced) {
      // 暴风雪时顶灯微摆、晾衣轻晃、帐顶轻呼吸
      const lampHook = nodes.get('Interact_Lamp_Hook');
      if (lampHook) {
        const amp = 0.015 + storm * 0.065;
        lampHook.rotation.z = Math.sin(time * (1.8 + storm * 2.6)) * amp;
        lampHook.rotation.x = Math.cos(time * (1.4 + storm * 2.1)) * amp * 0.6;
      }
      const wetObj = nodes.get('Interact_WetClothes');
      if (wetObj && wetObj.visible) {
        wetObj.rotation.x = Math.sin(time * (1.6 + storm * 2.2)) * (0.02 + storm * 0.05);
      }
      const satLed = nodes.get('SatPhone_LED');
      if (satLed?.material && satLed.visible) {
        satLed.material.emissiveIntensity = 2.0 + 4.5 * Math.pow(0.5 + 0.5 * Math.sin(time * 3.0), 3);
      }
      // 门外飘雪推进
      if (snowMat.opacity > 0.01) {
        const windX = 0.45 + storm * 2.2;
        const arr = snowGeo.attributes.position.array;
        for (let i = 0; i < snowCount; i++) {
          arr[i * 3] += snowVel[i * 3] * windX * dt;
          arr[i * 3 + 1] += snowVel[i * 3 + 1] * (0.7 + storm * 1.1) * dt;
          if (arr[i * 3] > 2.2) arr[i * 3] = -2.2;
          if (arr[i * 3 + 1] < -0.05) arr[i * 3 + 1] = 1.85;
        }
        snowGeo.attributes.position.needsUpdate = true;
      }
      // 钛锅蒸汽推进
      if (steamMat.opacity > 0.01) {
        const arr = steamGeo.attributes.position.array;
        for (let i = 0; i < steamCount; i++) {
          steamAge[i] += dt * (0.55 + (i % 5) * 0.08);
          if (steamAge[i] > 1) steamAge[i] -= 1;
          const a = steamAge[i];
          arr[i * 3] = Math.sin(time * 2.2 + i * 1.7) * (0.025 + a * 0.055);
          arr[i * 3 + 1] = a * 0.32;
          arr[i * 3 + 2] = Math.cos(time * 1.9 + i * 1.3) * (0.02 + a * 0.04);
        }
        steamGeo.attributes.position.needsUpdate = true;
      }
    }
  }

  function resize(w, h) {
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function render(dt, run, env = {}) {
    if (status !== 'ready') return false;
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x > 0 && size.y > 0) resize(size.x, size.y);
    syncState(run, env);
    stepAnimation(dt, run, env);

    // 双通道渲染：先渲染帐内空间、装备与坐姿双腿，再清深度缓冲叠加渲染第一人称双臂与手持物，
    // 彻底杜绝低头或贴近帐壁时手持地图/水壶/双臂与大腿或帐壁发生穿模。
    fpRig.visible = false;
    renderer.render(scene, camera);

    const prevAutoClear = renderer.autoClear;
    const prevBg = scene.background;
    const prevRootVis = root ? root.visible : false;
    const prevExtVis = extGroup.visible;
    const prevSnowVis = snowPoints.visible;
    const prevSteamVis = steamPoints.visible;
    const prevMateVis = mateGroup.visible;
    const prevSelfVis = selfBodyGroup.visible;

    if (root) root.visible = false;
    extGroup.visible = false;
    snowPoints.visible = false;
    steamPoints.visible = false;
    mateGroup.visible = false;
    selfBodyGroup.visible = false;
    scene.background = null;
    fpRig.visible = true;

    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);

    renderer.autoClear = prevAutoClear;
    scene.background = prevBg;
    if (root) root.visible = prevRootVis;
    extGroup.visible = prevExtVis;
    snowPoints.visible = prevSnowVis;
    steamPoints.visible = prevSteamVis;
    mateGroup.visible = prevMateVis;
    selfBodyGroup.visible = prevSelfVis;
    return true;
  }

  return {
    preload,
    render,
    pick,
    setHoverHighlight,
    resize,
    playAction,
    get status() { return status; },
    get ready() { return status === 'ready'; },
    get hoveredKey() { return hoveredKey; },
    get doorOpen() { return doorTarget > 0.5; },
    toggleDoor() {
      doorTarget = doorTarget > 0.5 ? 0.16 : 0.92;
      playAction('zipper');
      return doorTarget > 0.5;
    },
    rotate(dx, dy) {
      targetYaw = clamp(targetYaw - dx * 0.0048, -2.35, 2.35);
      targetPitch = clamp(targetPitch - dy * 0.0040, -1.08, 0.62);
      swayYaw = clamp(swayYaw + dx * 0.0042, -0.35, 0.35);
      swayPitch = clamp(swayPitch - dy * 0.0036, -0.28, 0.28);
    },
    zoom(deltaY) {
      targetFov = clamp(targetFov + (deltaY > 0 ? 3.5 : -3.5), 42, 76);
    },
    resetView(withEnter = false) {
      warmReach = 0;
      targetYaw = restYaw;
      targetPitch = restPitch;
      yaw = targetYaw;
      pitch = targetPitch;
      targetFov = 66;
      doorTarget = 0.85;
      setHoverHighlight(null);
      if (withEnter) playAction('enter');
    },
    debugInfo() {
      return {
        status,
        ready: status === 'ready',
        yaw: +yaw.toFixed(3),
        pitch: +pitch.toFixed(3),
        fov: +fov.toFixed(1),
        doorOpen: doorTarget > 0.5,
        hoveredKey,
        nodeCount: nodes.size,
        hitMeshCount: hitMeshes.length + mateHitMeshes.length,
        mateVisible: mateGroup.visible,
        mateState: mateGroup.visible ? { ...mateState } : null,
        fpAction: fpAction?.kind || null,
        fpTaskMode,
        fpBlenderArms: fpBuiltBlender,
        fpHighDetail: fpBuiltHighDetail,
        fpPropsHighDetail,
        selfBodyVisible: !!selfBody?.outfit?.body?.visible,
        visibleProps: [...nodes.entries()].filter(([n, o]) => (n.startsWith('Interact_') || n.startsWith('Prop_') || n.startsWith('Tent_Shell_') || n === 'Tent_Tear') && o.visible).map(([n]) => n),
      };
    },
  };
}
