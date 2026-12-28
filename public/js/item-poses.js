// 角色手持程序化道具与动作姿态混合（低耦合挂接于 player.js）。
import * as THREE from 'three';
import { cloneFpPart, isFpViewmodelReady } from './fp-assets.js';
import {
  createItemPoseState,
  triggerItemAction,
  clearItemAction,
  stepItemAction,
  computeItemPose,
} from '/shared/item-pose-state.js';

let sharedAssets = null;
function getSharedAssets() {
  if (sharedAssets) return sharedAssets;
  const foodGeo = new THREE.BoxGeometry(0.098, 0.040, 0.145);
  const foodMat = new THREE.MeshStandardMaterial({ color: 0xc98d46, roughness: 0.86 });
  const wrapGeo = new THREE.BoxGeometry(0.108, 0.046, 0.082);
  const wrapMat = new THREE.MeshStandardMaterial({ color: 0xb83c24, roughness: 0.52, metalness: 0.18 });

  const bottleGeo = new THREE.CylinderGeometry(0.050, 0.053, 0.215, 16);
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0x3b86ab, roughness: 0.30, metalness: 0.42 });
  const gripGeo = new THREE.CylinderGeometry(0.053, 0.054, 0.062, 16);
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x1c252f, roughness: 0.82 });
  const neckGeo = new THREE.CylinderGeometry(0.036, 0.048, 0.032, 14);
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xc6cfd6, roughness: 0.26, metalness: 0.85 });
  const capGeo = new THREE.CylinderGeometry(0.034, 0.036, 0.036, 14);
  const capMat = new THREE.MeshStandardMaterial({ color: 0x202932, roughness: 0.62 });
  const dropGeo = new THREE.SphereGeometry(0.015, 8, 6);
  const dropMat = new THREE.MeshStandardMaterial({ color: 0x9ce3ff, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 });

  const stoneGeo = new THREE.DodecahedronGeometry(0.088, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 0.95, flatShading: true });

  const pouchGeo = new THREE.BoxGeometry(0.138, 0.105, 0.085);
  const pouchMat = new THREE.MeshStandardMaterial({ color: 0xd2974e, roughness: 0.82 });

  const medGeo = new THREE.BoxGeometry(0.145, 0.112, 0.068);
  const medMat = new THREE.MeshStandardMaterial({ color: 0xc92c22, roughness: 0.56 });
  const crossHGeo = new THREE.BoxGeometry(0.072, 0.022, 0.072);
  const crossVGeo = new THREE.BoxGeometry(0.022, 0.072, 0.072);
  const crossMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.52 });

  const toolGeo = new THREE.BoxGeometry(0.040, 0.175, 0.030);
  const toolMat = new THREE.MeshStandardMaterial({ color: 0x8a96a0, roughness: 0.36, metalness: 0.72 });
  const toolHeadGeo = new THREE.BoxGeometry(0.088, 0.040, 0.034);

  const satGeo = new THREE.BoxGeometry(0.078, 0.138, 0.036);
  const satMat = new THREE.MeshStandardMaterial({ color: 0xeb6528, roughness: 0.50 });
  const satScreenGeo = new THREE.BoxGeometry(0.056, 0.056, 0.008);
  const satScreenMat = new THREE.MeshStandardMaterial({ color: 0x102820, emissive: 0x1e7d52, emissiveIntensity: 0.9, roughness: 0.25 });
  const antGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.12, 8);
  const antMat = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.6 });

  sharedAssets = {
    foodGeo, foodMat, wrapGeo, wrapMat,
    bottleGeo, bottleMat, gripGeo, gripMat, neckGeo, steelMat, capGeo, capMat, dropGeo, dropMat,
    stoneGeo, stoneMat,
    pouchGeo, pouchMat,
    medGeo, medMat, crossHGeo, crossVGeo, crossMat,
    toolGeo, toolMat, toolHeadGeo,
    satGeo, satMat, satScreenGeo, satScreenMat, antGeo, antMat,
  };
  return sharedAssets;
}

function buildPropRig() {
  const a = getSharedAssets();
  const root = new THREE.Group();
  root.name = 'item-prop-rig';


  const food = new THREE.Group();
  food.add(new THREE.Mesh(a.foodGeo, a.foodMat));
  const wrap = new THREE.Mesh(a.wrapGeo, a.wrapMat);
  wrap.position.z = -0.025;
  food.add(wrap);

  const water = new THREE.Group();
  const body = new THREE.Mesh(a.bottleGeo, a.bottleMat);
  const grip = new THREE.Mesh(a.gripGeo, a.gripMat);
  grip.position.y = -0.015;
  const neck = new THREE.Mesh(a.neckGeo, a.steelMat);
  neck.position.y = 0.118;
  const cap = new THREE.Mesh(a.capGeo, a.capMat);
  cap.position.y = 0.142;
  water.add(body, grip, neck, cap);

  // 取水时的灵动水花微粒（仅 fillWater 舀水阶段显现）
  const splashes = [];
  const splashGroup = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(a.dropGeo, a.dropMat);
    splashGroup.add(m);
    splashes.push(m);
  }
  splashGroup.visible = false;
  water.add(splashGroup);

  const stone = new THREE.Mesh(a.stoneGeo, a.stoneMat);
  const pouch = new THREE.Mesh(a.pouchGeo, a.pouchMat);

  const medkit = new THREE.Group();
  medkit.add(
    new THREE.Mesh(a.medGeo, a.medMat),
    new THREE.Mesh(a.crossHGeo, a.crossMat),
    new THREE.Mesh(a.crossVGeo, a.crossMat),
  );

  const tool = new THREE.Group();
  tool.add(new THREE.Mesh(a.toolGeo, a.toolMat));
  const head = new THREE.Mesh(a.toolHeadGeo, a.toolMat);
  head.position.y = 0.08;
  tool.add(head);

  const sat = new THREE.Group();
  sat.add(new THREE.Mesh(a.satGeo, a.satMat));
  const scr = new THREE.Mesh(a.satScreenGeo, a.satScreenMat);
  scr.position.set(0, 0.022, 0.016);
  const ant = new THREE.Mesh(a.antGeo, a.antMat);
  ant.position.set(0.022, 0.122, 0);
  sat.add(scr, ant);

  const props = { food, water, stone, pouch, medkit, tool, sat };
  for (const mesh of Object.values(props)) {
    mesh.visible = false;
    root.add(mesh);
  }
  root.visible = false;
  return { root, props, splashGroup, splashes };
}

function ensurePropRig(hiker) {
  if (hiker.itemPropRig) return hiker.itemPropRig;
  const rightArm = hiker.arms?.find((arm) => arm.side < 0) || hiker.arms?.[1] || hiker.arms?.[0];
  if (!rightArm?.elbow) return null;
  const rig = buildPropRig();
  rig.root.position.copy(rightArm.stick.position);
  rightArm.elbow.add(rig.root);
  hiker.itemPropRig = rig;
  return rig;
}

function hideProps(hiker) {
  const rig = hiker?.itemPropRig;
  if (!rig) return;
  rig.root.visible = false;
  for (const mesh of Object.values(rig.props)) mesh.visible = false;
}

export function triggerHikerItemAction(hiker, actionId) {
  if (!hiker) return false;
  if (!hiker.itemPoseState) hiker.itemPoseState = createItemPoseState();
  return triggerItemAction(hiker.itemPoseState, actionId);
}

export function clearHikerItemAction(hiker) {
  if (!hiker) return;
  clearItemAction(hiker.itemPoseState);
  hideProps(hiker);
}

export function updateHikerItemPose(hiker, dt, ctx = {}) {
  if (!hiker?.itemPoseState?.action) {
    hideProps(hiker);
    return null;
  }
  const def = stepItemAction(hiker.itemPoseState, dt, ctx);
  if (!def) {
    hideProps(hiker);
    return null;
  }
  const pose = computeItemPose(hiker.itemPoseState, { reducedMotion: !!hiker.reducedMotion });
  if (!pose) {
    hideProps(hiker);
    return null;
  }
  if (pose.prop && pose.mix > 0.12) {
    const rig = ensurePropRig(hiker);
    if (rig) {
      if (!rig.upgraded && isFpViewmodelReady()) {
        // 与第一人称共用几何，按角色骨架比例放大。壶嘴和食物末端供手臂求解使用。
        for (const [key, name] of [['water','FP_Prop_Bottle'], ['food','FP_Prop_Food']]) {
          const part = cloneFpPart(name);
          if (!part) continue;
          part.scale.setScalar(1.23);
          part.traverse(node => { if (node.isMesh) node.frustumCulled = true; });
          const slot = rig.props[key];
          slot.clear();
          slot.add(part);
          if (key === 'water') slot.add(rig.splashGroup);
        }
        rig.upgraded = true;
      }
      rig.root.visible = true;
      rig.root.rotation.set(pose.propRotX || 0, pose.propRotY || 0, pose.propRotZ || 0);
      for (const [k, mesh] of Object.entries(rig.props)) mesh.visible = k === pose.prop;
      if (rig.splashGroup) {
        const showSplash = pose.prop === 'water' && (pose.splash || 0) > 0.18 && !hiker.reducedMotion;
        rig.splashGroup.visible = showSplash;
        if (showSplash) {
          const t = (pose.u || 0) * 14.0;
          rig.splashes.forEach((m, idx) => {
            const ph = (t + idx * 0.62) % 1.0;
            const ang = idx * 1.26 + t * 0.4;
            const r = 0.04 + ph * 0.09;
            m.position.set(Math.cos(ang) * r, 0.12 + Math.sin(ph * Math.PI) * 0.09, Math.sin(ang) * r);
            const s = (1 - ph) * 1.15 * pose.splash;
            m.scale.setScalar(Math.max(0.01, s));
          });
        }
      }
    }
  } else {
    hideProps(hiker);
  }
  return pose;
}
