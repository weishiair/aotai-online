// 角色手持程序化道具与动作姿态混合（低耦合挂接于 player.js）。
import * as THREE from 'three';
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
  const foodGeo = new THREE.BoxGeometry(0.11, 0.048, 0.15);
  const foodMat = new THREE.MeshStandardMaterial({ color: 0xc98a47, roughness: 0.88 });
  const wrapGeo = new THREE.BoxGeometry(0.116, 0.052, 0.065);
  const wrapMat = new THREE.MeshStandardMaterial({ color: 0xd94b2b, roughness: 0.72 });

  const bottleGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.22, 8);
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0x62b4d8, roughness: 0.32, metalness: 0.18 });
  const capGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.038, 8);
  const capMat = new THREE.MeshStandardMaterial({ color: 0x26323d, roughness: 0.65 });

  const stoneGeo = new THREE.DodecahedronGeometry(0.085, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 0.95, flatShading: true });

  const pouchGeo = new THREE.BoxGeometry(0.14, 0.11, 0.09);
  const pouchMat = new THREE.MeshStandardMaterial({ color: 0xd2974e, roughness: 0.85 });

  const medGeo = new THREE.BoxGeometry(0.14, 0.11, 0.065);
  const medMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.65 });
  const crossHGeo = new THREE.BoxGeometry(0.072, 0.022, 0.07);
  const crossVGeo = new THREE.BoxGeometry(0.022, 0.072, 0.07);
  const crossMat = new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: 0.55 });

  const toolGeo = new THREE.BoxGeometry(0.042, 0.18, 0.032);
  const toolMat = new THREE.MeshStandardMaterial({ color: 0x7e8a94, roughness: 0.45, metalness: 0.55 });
  const toolHeadGeo = new THREE.BoxGeometry(0.09, 0.042, 0.036);

  const satGeo = new THREE.BoxGeometry(0.078, 0.135, 0.036);
  const satMat = new THREE.MeshStandardMaterial({ color: 0xeb6528, roughness: 0.55 });
  const antGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.11, 6);
  const antMat = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.6 });

  sharedAssets = {
    foodGeo, foodMat, wrapGeo, wrapMat,
    bottleGeo, bottleMat, capGeo, capMat,
    stoneGeo, stoneMat,
    pouchGeo, pouchMat,
    medGeo, medMat, crossHGeo, crossVGeo, crossMat,
    toolGeo, toolMat, toolHeadGeo,
    satGeo, satMat, antGeo, antMat,
  };
  return sharedAssets;
}

function buildPropRig() {
  const a = getSharedAssets();
  const root = new THREE.Group();
  root.name = 'item-prop-rig';
  root.position.set(0, -0.355, 0.06);

  const food = new THREE.Group();
  food.add(new THREE.Mesh(a.foodGeo, a.foodMat));
  const wrap = new THREE.Mesh(a.wrapGeo, a.wrapMat);
  wrap.position.z = -0.02;
  food.add(wrap);

  const water = new THREE.Group();
  const body = new THREE.Mesh(a.bottleGeo, a.bottleMat);
  const cap = new THREE.Mesh(a.capGeo, a.capMat);
  cap.position.y = 0.125;
  water.add(body, cap);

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
  const ant = new THREE.Mesh(a.antGeo, a.antMat);
  ant.position.set(0.02, 0.115, 0);
  sat.add(ant);

  const props = { food, water, stone, pouch, medkit, tool, sat };
  for (const mesh of Object.values(props)) {
    mesh.visible = false;
    root.add(mesh);
  }
  root.visible = false;
  return { root, props };
}

function ensurePropRig(hiker) {
  if (hiker.itemPropRig) return hiker.itemPropRig;
  const rightArm = hiker.arms?.find((arm) => arm.side < 0) || hiker.arms?.[1] || hiker.arms?.[0];
  if (!rightArm?.elbow) return null;
  const rig = buildPropRig();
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
      rig.root.visible = true;
      rig.root.rotation.set(pose.propRotX || 0, 0, pose.propRotZ || 0);
      for (const [k, mesh] of Object.entries(rig.props)) mesh.visible = k === pose.prop;
    }
  } else {
    hideProps(hiker);
  }
  return pose;
}
