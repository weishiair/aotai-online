// 室外第一人称高精度前景双臂、登山杖与随身道具（挂在主 camera 下）。
// 优先热升级为 /art/fp-viewmodel.glb 的 Blender PBR 高精度模型（褶皱冲锋衣、魔术贴袖口、
// 左腕海拔表、三节分指防风手套、软木三节登山杖、保温壶、铝箔干粮袋），首帧保留轻量几何兜底。
import * as THREE from 'three';
import { gaitRate } from '/shared/gait.js';
import { preloadFpViewmodel, isFpViewmodelReady, onFpViewmodelReady, cloneFpPart, createGrip, createSupplyHand } from './fp-assets.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function makeFallbackArm(side, jacketMat, cuffMat, gloveMat) {
  const grp = new THREE.Group();
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.24, 12), jacketMat);
  sleeve.rotation.x = Math.PI / 2;
  sleeve.position.set(0, 0, 0.11);
  grp.add(sleeve);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.036, 0.038, 12), cuffMat);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.set(0, 0, -0.015);
  grp.add(cuff);

  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.044, 0.078), gloveMat);
  palm.position.set(0, -0.002, -0.062);
  grp.add(palm);

  const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.036, 0.044), gloveMat);
  fingers.position.set(0, -0.012, -0.104);
  fingers.rotation.x = 0.28;
  grp.add(fingers);

  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.046), gloveMat);
  thumb.position.set(-side * 0.032, 0.012, -0.072);
  thumb.rotation.set(0.18, side * 0.35, 0);
  grp.add(thumb);
  return grp;
}

function makeFallbackPole(side, cuffMat, strapMat) {
  const grp = new THREE.Group();
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.012, 0.11, 10), cuffMat);
  grip.position.set(0, 0.01, 0);
  grp.add(grip);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), strapMat);
  cap.position.set(0, 0.066, 0);
  grp.add(cap);

  const shaftMat = new THREE.MeshStandardMaterial({ color: 0xbac6ce, roughness: 0.38, metalness: 0.65 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0055, 0.48, 10), shaftMat);
  shaft.position.set(0, -0.28, 0);
  grp.add(shaft);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.003, 6, 12), strapMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, -0.048, 0);
  grp.add(ring);

  grp.position.set(0, -0.012, -0.088);
  grp.rotation.set(0.32, 0, side * 0.08);
  return grp;
}

function clearGroup(grp) {
  for (const ch of [...grp.children]) grp.remove(ch);
}

function makeRopeTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#cf4b24';
  g.fillRect(0, 0, 64, 128);
  g.strokeStyle = '#f2dec2';
  g.lineWidth = 6;
  for (let y = -64; y < 192; y += 20) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(64, y + 32);
    g.stroke();
  }
  g.strokeStyle = '#8b2611';
  g.lineWidth = 3;
  for (let y = -64; y < 192; y += 20) {
    g.beginPath();
    g.moveTo(0, y + 10);
    g.lineTo(64, y + 42);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  return tex;
}

function makeOutdoorProps() {
  const root = new THREE.Group();
  root.name = 'fpOutdoorPropsR';

  // 1) 递送干粮（优先热升级为 FP_Prop_Food）
  const giftFood = new THREE.Group();
  giftFood.name = 'fpPropGiftFood';
  const gfWrap = new THREE.Mesh(
    new THREE.BoxGeometry(0.054, 0.088, 0.022),
    new THREE.MeshStandardMaterial({ color: 0xb83c24, roughness: 0.48, metalness: 0.2 }),
  );
  const gfBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.042, 0.018),
    new THREE.MeshStandardMaterial({ color: 0xd2974c, roughness: 0.82 }),
  );
  gfBar.position.y = 0.032;
  giftFood.add(gfWrap, gfBar);
  giftFood.rotation.set(-0.38, -0.22, 0.14);
  root.add(giftFood);

  // 2) 转交补给/装备包
  const giftPouch = new THREE.Group();
  giftPouch.name = 'fpPropGiftPouch';
  const pBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.052, 0.046),
    new THREE.MeshStandardMaterial({ color: 0xc98f4a, roughness: 0.80 }),
  );
  const pStrap = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.014, 0.050),
    new THREE.MeshStandardMaterial({ color: 0x262e36, roughness: 0.72 }),
  );
  pStrap.position.y = 0.008;
  const pBuckle = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.018, 0.054),
    new THREE.MeshStandardMaterial({ color: 0xc2cbd2, roughness: 0.35, metalness: 0.7 }),
  );
  pBuckle.position.y = 0.008;
  giftPouch.add(pBody, pStrap, pBuckle);
  giftPouch.rotation.set(-0.22, -0.18, 0.10);
  root.add(giftPouch);

  // 3) 急救绷带卷（优先热升级为 FP_Prop_Bandage）
  const bandage = new THREE.Group();
  bandage.name = 'fpPropBandage';
  const bRoll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.048, 14),
    new THREE.MeshStandardMaterial({ color: 0xf0ece2, roughness: 0.88 }),
  );
  const bCross = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.008, 0.052),
    new THREE.MeshStandardMaterial({ color: 0xd03428, roughness: 0.56 }),
  );
  bandage.add(bRoll, bCross);
  root.add(bandage);

  // 4) 卫星通信器（优先热升级为 FP_Prop_SatPhone）
  const sat = new THREE.Group();
  sat.name = 'fpPropSatPhone';
  const satBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.088, 0.022),
    new THREE.MeshStandardMaterial({ color: 0xe85f24, roughness: 0.48 }),
  );
  const satScr = new THREE.Mesh(
    new THREE.BoxGeometry(0.034, 0.036, 0.006),
    new THREE.MeshStandardMaterial({ color: 0x0f2a20, emissive: 0x26b874, emissiveIntensity: 1.25 }),
  );
  satScr.position.set(0, 0.014, 0.010);
  const satAnt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0045, 0.0065, 0.078, 8),
    new THREE.MeshStandardMaterial({ color: 0x1d252d, roughness: 0.65 }),
  );
  satAnt.position.set(0.015, 0.078, 0);
  sat.add(satBody, satScr, satAnt);
  root.add(sat);

  // 5) 维修胶带卷（优先热升级为 FP_Prop_Tape）
  const tape = new THREE.Group();
  tape.name = 'fpPropTape';
  const tRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.028, 0.011, 10, 18),
    new THREE.MeshStandardMaterial({ color: 0x8e98a2, roughness: 0.40, metalness: 0.48 }),
  );
  tape.add(tRing);
  root.add(tape);

  const slots = { giftFood, giftPouch, bandage, sat, tape };
  for (const obj of Object.values(slots)) obj.visible = false;
  return { root, slots };
}

function makeClimbingRope() {
  const group = new THREE.Group();
  group.name = 'fpClimbingRope';
  group.visible = false;
  const ropeTex = makeRopeTexture();
  const ropeMat = new THREE.MeshStandardMaterial({
    color: ropeTex ? 0xffffff : 0xd8552a,
    map: ropeTex,
    roughness: 0.78,
    metalness: 0.04,
  });
  const span = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 1, 10), ropeMat);
  const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0068, 1, 10), ropeMat);
  const knot = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0072, 8, 14), ropeMat);
  const carabiner = new THREE.Mesh(
    new THREE.TorusGeometry(0.014, 0.0032, 6, 14),
    new THREE.MeshStandardMaterial({ color: 0xc8d2da, roughness: 0.30, metalness: 0.82 }),
  );
  carabiner.position.set(0, -0.012, 0.006);
  knot.add(carabiner);
  group.add(span, lead, knot);
  return { group, span, lead, knot };
}

// 只在读数变化时重绘。左手用右手网格镜像，文字也要反向绘制。
function makeAltimeter() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  const face = new THREE.MeshBasicMaterial({map, toneMapped:false});
  let previous;
  return {
    attach(grip) {
      grip.getObjectByName('FP_Watch')?.traverse(node => {
        if (node.material?.name === 'Mat_Watch_Face') node.material = face;
      });
    },
    update(altitude) {
      if (!Number.isFinite(altitude) || previous === altitude) return;
      previous = altitude;
      ctx.setTransform(-1,0,0,1,96,96);
      ctx.fillStyle = '#101e21';
      ctx.fillRect(-96,-96,192,192);
      for (let i=0;i<48;i++) {
        ctx.fillStyle = i === 0 ? '#ff7b38' : i%4 ? '#526867' : '#cee6db';
        ctx.fillRect(-2,-88,4,i%4 ? 5 : 11);
        ctx.rotate(Math.PI/24);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#86cca9';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText('ALT',0,-32);
      ctx.fillText('m',0,49);
      ctx.fillStyle = '#ecfff6';
      ctx.font = 'bold 53px monospace';
      ctx.fillText(String(altitude),0,20,142);
      map.needsUpdate = true;
    },
  };
}

export function createOutdoorFpRig(camera) {
  const root = new THREE.Group();
  root.name = 'outdoorFpRig';
  // 以镜头为原点同步缩短手臂和杖柄的距离与尺寸，保持屏幕占比，低头时避开地面。
  root.scale.setScalar(.5);
  root.visible = false;
  camera.add(root);

  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xc84b31, roughness: 0.68, metalness: 0.05 });
  const cuffMat = new THREE.MeshStandardMaterial({ color: 0x202830, roughness: 0.78, metalness: 0.08 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x1b2228, roughness: 0.72, metalness: 0.08 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0xd99b4e, roughness: 0.52, metalness: 0.18 });

  function makeArmRig(side) {
    const armRoot = new THREE.Group();
    armRoot.name = side < 0 ? 'fpOutdoorArmL' : 'fpOutdoorArmR';
    const meshSlot = new THREE.Group();
    meshSlot.add(makeFallbackArm(side, jacketMat, cuffMat, gloveMat));
    const poleSlot = new THREE.Group();
    poleSlot.name = side < 0 ? 'fpPoleL' : 'fpPoleR';
    poleSlot.add(makeFallbackPole(side, cuffMat, strapMat));
    armRoot.add(meshSlot, poleSlot);
    return { root: armRoot, meshSlot, poleSlot, pole: poleSlot };
  }

  const left = makeArmRig(-1);
  const right = makeArmRig(1);
  root.add(left.root, right.root);

  // 右手随身道具挂点（水壶、干粮袋）
  const bottleSlot = new THREE.Group();
  bottleSlot.visible = false;
  const fallbackBottle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.028, 0.13, 12),
    new THREE.MeshStandardMaterial({ color: 0x5da9cc, roughness: 0.34, metalness: 0.45 }),
  );
  fallbackBottle.position.set(0, 0.01, -0.088);
  fallbackBottle.rotation.set(0.25, 0, 0.15);
  bottleSlot.add(fallbackBottle);
  right.root.add(bottleSlot);

  const foodSlot = new THREE.Group();
  foodSlot.visible = false;
  const fallbackFood = new THREE.Mesh(
    new THREE.BoxGeometry(0.064, 0.022, 0.082),
    new THREE.MeshStandardMaterial({ color: 0xc99652, roughness: 0.72, metalness: 0.05 }),
  );
  fallbackFood.position.set(-0.01, 0.012, -0.09);
  foodSlot.add(fallbackFood);
  right.root.add(foodSlot);

  const outdoorProps = makeOutdoorProps();
  outdoorProps.root.position.set(0, 0.012, -0.084);
  right.root.add(outdoorProps.root);

  const climbingRope = makeClimbingRope();
  root.add(climbingRope.group);

  const altimeter = makeAltimeter();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const palmL = new THREE.Vector3();
  const palmR = new THREE.Vector3();
  const ropeMid = new THREE.Vector3();
  const ropeDir = new THREE.Vector3();
  const ropeTarget = new THREE.Vector3();
  let supplyHand;
  let phase = 0;
  let walkMix = 0;
  let gpsMix = 0;
  let buildMix = 0;
  let linkMix = 0;
  let swayYaw = 0;
  let swayPitch = 0;
  let workTime = 0;
  let action = null; // { kind, elapsed, duration, prop }
  let lastColor = '#e54f29';
  let upgradedColor = '';
  let highDetailReady = false;
  let propsUpgraded = false;

  function applyHighDetailModels(color) {
    if (!isFpViewmodelReady()) return;
    const c = color || lastColor || '#e54f29';
    if (highDetailReady && upgradedColor === c) return;

    const armL = cloneFpPart('FP_Forearm_L', c);
    const armR = cloneFpPart('FP_Forearm_R', c);
    if (armL && armR) {
      clearGroup(left.meshSlot);
      clearGroup(right.meshSlot);
      // Rx(+90°) + Ry(180°): 肘->手沿 -Z 前伸，掌心与弯曲指尖向屏幕中心内收，微旋腕部让左腕海拔表清晰可见
      armL.scale.setScalar(0.56);
      armL.rotation.set(Math.PI * 0.50, Math.PI, -0.18);
      armL.position.set(0.0, -0.014, 0.132);
      left.meshSlot.add(armL);

      armR.scale.setScalar(0.56);
      armR.rotation.set(Math.PI * 0.50, Math.PI, 0.18);
      armR.position.set(0.0, -0.014, 0.132);
      right.meshSlot.add(armR);
      outdoorProps.root.position.set(-0.034, 0.014, -0.082);
    }

    if (!propsUpgraded) {
      const upgradeProp = (slotKey, glbName, scale) => {
        const slot = outdoorProps.slots[slotKey];
        const mesh = cloneFpPart(glbName);
        if (!slot || !mesh) return;
        clearGroup(slot);
        mesh.scale.setScalar(scale);
        slot.add(mesh);
      };
      upgradeProp('giftFood', 'FP_Prop_Food', 0.60);
      upgradeProp('bandage', 'FP_Prop_Bandage', 0.56);
      upgradeProp('sat', 'FP_Prop_SatPhone', 0.62);
      upgradeProp('tape', 'FP_Prop_Tape', 0.64);
      propsUpgraded = true;
    }

    for (const [arm, side] of [[left,-1],[right,1]]) {
      const grip = createGrip(side, c);
      if (!grip) continue;
      clearGroup(arm.poleSlot);
      arm.poleSlot.add(grip);
      arm.grip = grip;
      if (side < 0) altimeter.attach(grip);
    }

    if (supplyHand) root.remove(supplyHand.root);
    supplyHand = createSupplyHand(c);
    if (supplyHand) root.add(supplyHand.root);

    highDetailReady = true;
    upgradedColor = c;
  }

  preloadFpViewmodel(150);
  onFpViewmodelReady(() => applyHighDetailModels(lastColor));

  const ACTION_DURATIONS = {
    drink: 1.95,
    eat: 1.85,
    lamp: 0.65,
    cairn: 1.0,
    fillWater: 1.3,
    wave: 1.15,
    gift: 1.25,
    receive: 0.95,
    treat: 1.65,
    repair: 1.55,
    evac: 1.85,
    ropeTie: 1.15,
    ropePull: 1.50,
  };

  function triggerAction(kind, opts = null) {
    const duration = ACTION_DURATIONS[kind];
    if (!duration) return false;
    action = { kind, elapsed: 0, duration, prop: opts?.prop || null };
    return true;
  }

  function hideOutdoorProps() {
    for (const obj of Object.values(outdoorProps.slots)) obj.visible = false;
    climbingRope.group.visible = false;
  }

  function alignCylinder(mesh, a, b, extraLen = 0) {
    ropeDir.subVectors(b, a);
    const len = ropeDir.length();
    if (len < 1e-4) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    ropeMid.addVectors(a, b).multiplyScalar(0.5);
    mesh.position.copy(ropeMid);
    ropeDir.divideScalar(len);
    mesh.quaternion.setFromUnitVectors(upAxis, ropeDir);
    mesh.scale.set(1, len + extraLen, 1);
  }

  function update(dt, ctx = {}) {
    const active = !!ctx.active;
    root.visible = active;
    if (!active) {
      action = null;
      buildMix = 0;
      linkMix = 0;
      hideOutdoorProps();
      return;
    }

    const colorStr = String(ctx.jacketColor || '');
    if (colorStr && colorStr !== lastColor) {
      lastColor = colorStr;
      try { jacketMat.color.set(colorStr).multiplyScalar(0.78); } catch {}
      if (isFpViewmodelReady()) applyHighDetailModels(colorStr);
    } else if (isFpViewmodelReady() && !highDetailReady) {
      applyHighDetailModels(lastColor);
    }

    const reduced = !!ctx.reducedMotion;
    const speed = Math.max(0, Number(ctx.speed) || 0);
    const moving = speed > 0.08;
    const targetWalk = moving ? clamp(speed / 5.2, 0.25, ctx.sprinting ? 1.1 : 0.78) : 0;
    walkMix = THREE.MathUtils.damp(walkMix, targetWalk, 8, dt);
    if (Number.isFinite(ctx.gaitPhase)) {
      phase = ctx.gaitPhase - Math.PI/2;
    } else if (moving) {
      phase += dt * gaitRate(speed, ctx.sprinting ? 1 : 0);
    }
    workTime += Math.max(0, Math.min(0.1, Number(dt) || 0));

    gpsMix = THREE.MathUtils.damp(gpsMix, ctx.handheldOpen ? 1 : 0, 10, dt);
    swayYaw = THREE.MathUtils.damp(swayYaw, clamp(ctx.yawDelta || 0, -0.06, 0.06), 12, dt);
    swayPitch = THREE.MathUtils.damp(swayPitch, clamp(ctx.pitchDelta || 0, -0.05, 0.05), 12, dt);

    const amp = reduced ? 0.25 : 1;
    const breath = Math.sin(performance.now() * 0.0022) * 0.003 * amp;
    const shiverAmt = reduced ? 0 : clamp(ctx.shiver || 0, 0, 1);
    const shiver = shiverAmt > 0.05 ? Math.sin(performance.now() * 0.036) * 0.0045 * shiverAmt : 0;

    const swing = Math.sin(phase) * walkMix * amp;
    const bobL = Math.abs(Math.cos(phase)) * 0.012 * walkMix * amp;
    const bobR = Math.abs(Math.sin(phase)) * 0.012 * walkMix * amp;
    const steadyLift = ctx.steady ? 0.020 : 0;

    const hasPoles = !!ctx.hasPoles;
    if (hasPoles && highDetailReady) altimeter.update(ctx.altitude);
    // 适配 52° FOV：高精度软木杖柄、三节手套与左腕海拔表清晰落在画面左下/右下角，不挡中心山景
    const idleDrop = hasPoles ? 0 : -0.052;

    const L = {
      x: -0.215 - swayYaw * 0.22 + shiver,
      y: -0.142 + idleDrop + steadyLift + breath + bobL - swayPitch * 0.16,
      z: -0.33 - swing * 0.034,
      rx: 0.14 - swing * 0.14,
      ry: 0.16 - swayYaw * 0.35,
      rz: -0.05,
    };
    const R = {
      x: 0.215 - swayYaw * 0.22 - shiver,
      y: -0.142 + idleDrop + steadyLift - breath + bobR - swayPitch * 0.16,
      z: -0.33 + swing * 0.034,
      rx: 0.14 + swing * 0.14,
      ry: -0.16 - swayYaw * 0.35,
      rz: 0.05,
    };

    bottleSlot.visible = false;
    foodSlot.visible = false;
    hideOutdoorProps();
    let hideRightPole = false;
    let hideLeftPole = false;
    let ropeMode = null;
    right.root.visible = true;
    if (supplyHand) supplyHand.root.visible = false;

    if (ctx.sprinting && (action?.kind === 'drink' || action?.kind === 'eat')) action = null;

    // 持续协作姿态：搭帐/帮队友搭帐、与队友搀扶同行（左手招呼时仍可保持右手搀扶）
    buildMix = THREE.MathUtils.damp(buildMix, !action && ctx.building ? 1 : 0, 9, dt);
    linkMix = THREE.MathUtils.damp(linkMix, (!action || action.kind === 'wave') && !ctx.building && ctx.linked ? 1 : 0, 8, dt);

    if (buildMix > 0.01) {
      hideLeftPole = buildMix > 0.15;
      hideRightPole = buildMix > 0.15;
      const wL = Math.sin(workTime * 4.2) * 0.020 * amp;
      const wR = Math.sin(workTime * 4.2 + Math.PI * 0.85) * 0.020 * amp;
      L.x = THREE.MathUtils.lerp(L.x, -0.132 + wL * 0.45, buildMix);
      L.y = THREE.MathUtils.lerp(L.y, -0.124 + wL * 0.75, buildMix);
      L.z = THREE.MathUtils.lerp(L.z, -0.268 - Math.abs(wL) * 0.8, buildMix);
      L.rx = THREE.MathUtils.lerp(L.rx, 0.34 + wL * 4.2, buildMix);
      L.ry = THREE.MathUtils.lerp(L.ry, -0.26, buildMix);
      L.rz = THREE.MathUtils.lerp(L.rz, -0.16, buildMix);

      R.x = THREE.MathUtils.lerp(R.x, 0.132 - wR * 0.45, buildMix);
      R.y = THREE.MathUtils.lerp(R.y, -0.124 + wR * 0.75, buildMix);
      R.z = THREE.MathUtils.lerp(R.z, -0.268 - Math.abs(wR) * 0.8, buildMix);
      R.rx = THREE.MathUtils.lerp(R.rx, 0.34 + wR * 4.2, buildMix);
      R.ry = THREE.MathUtils.lerp(R.ry, 0.26, buildMix);
      R.rz = THREE.MathUtils.lerp(R.rz, 0.16, buildMix);
    } else if (linkMix > 0.01) {
      hideRightPole = linkMix > 0.15;
      const braceBob = Math.sin(phase) * 0.008 * walkMix * amp;
      R.x = THREE.MathUtils.lerp(R.x, 0.168, linkMix);
      R.y = THREE.MathUtils.lerp(R.y, -0.108 + braceBob + breath, linkMix);
      R.z = THREE.MathUtils.lerp(R.z, -0.255, linkMix);
      R.rx = THREE.MathUtils.lerp(R.rx, 0.36 + braceBob * 3.0, linkMix);
      R.ry = THREE.MathUtils.lerp(R.ry, -0.28 - swayYaw * 0.25, linkMix);
      R.rz = THREE.MathUtils.lerp(R.rz, -0.14, linkMix);
    }

    // 打开右侧手持轨迹仪时，若当前无右手交互动作，右手自然下收腾出视野
    const rightBusy = !!(action && action.kind !== 'wave') || buildMix > 0.2;
    if (gpsMix > 0.01 && !rightBusy) {
      R.y = THREE.MathUtils.lerp(R.y, R.y - 0.17, gpsMix);
      R.x = THREE.MathUtils.lerp(R.x, R.x + 0.05, gpsMix);
    }

    if (action) {
      action.elapsed += dt;
      if (action.elapsed >= action.duration) {
        action = null;
      } else {
        const u = clamp(action.elapsed / action.duration, 0, 1);
        const env = smoothstep(0, 0.2, u) * (1 - smoothstep(0.76, 1, u));
        if (supplyHand && (action.kind === 'drink' || action.kind === 'eat')) {
          R.y -= .20 * smoothstep(0,.10,Math.min(u,1-u));
          if (u >= .09 && u < .91) {
            right.root.visible = false;
            supplyHand.pose(action.kind, u, camera, reduced);
          }
        } else if (action.kind === 'drink') {
          hideRightPole = env > 0.1;
          bottleSlot.visible = env > 0.12;
          const pour = smoothstep(0.24, 0.42, u) * (1 - smoothstep(0.68, 0.86, u));
          R.x = THREE.MathUtils.lerp(R.x, 0.085, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.095 + 0.03 * pour, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.185, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.85 + 0.35 * pour, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.42, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.38 * pour, env);
        } else if (action.kind === 'eat') {
          hideRightPole = env > 0.1;
          foodSlot.visible = env > 0.12;
          const bite = Math.max(0, Math.sin(u * Math.PI * 4)) * env;
          R.x = THREE.MathUtils.lerp(R.x, 0.08, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.105 + 0.028 * bite, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.18, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.78 + 0.14 * bite, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.36, env);
        } else if (action.kind === 'lamp') {
          hideRightPole = env > 0.1;
          R.x = THREE.MathUtils.lerp(R.x, 0.14, env);
          R.y = THREE.MathUtils.lerp(R.y, 0.055, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.17, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 1.05, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.35, env);
        } else if (action.kind === 'cairn' || action.kind === 'fillWater') {
          hideLeftPole = true;
          hideRightPole = true;
          L.y = THREE.MathUtils.lerp(L.y, -0.24, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.24, env);
          L.z = THREE.MathUtils.lerp(L.z, -0.27, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.27, env);
        } else if (action.kind === 'wave') {
          // 左手高举向队友摆手招呼，与第三人称左臂挥手一致
          hideLeftPole = env > 0.08;
          const wag = Math.sin(u * Math.PI * 5.0) * env * amp;
          L.x = THREE.MathUtils.lerp(L.x, -0.158 + wag * 0.034, env);
          L.y = THREE.MathUtils.lerp(L.y, -0.030 + Math.abs(wag) * 0.012, env);
          L.z = THREE.MathUtils.lerp(L.z, -0.288, env);
          L.rx = THREE.MathUtils.lerp(L.rx, 0.90, env);
          L.ry = THREE.MathUtils.lerp(L.ry, -0.26 + wag * 0.32, env);
          L.rz = THREE.MathUtils.lerp(L.rz, -0.14 - wag * 0.36, env);
        } else if (action.kind === 'gift') {
          // 右手持干粮袋或补给包向前递出并停顿递交
          hideRightPole = env > 0.08;
          const extend = smoothstep(0.14, 0.42, u) * (1 - smoothstep(0.68, 0.94, u));
          const propObj = action.prop === 'food' ? outdoorProps.slots.giftFood : outdoorProps.slots.giftPouch;
          propObj.visible = env > 0.12;
          R.x = THREE.MathUtils.lerp(R.x, 0.105 - extend * 0.022, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.105 + extend * 0.028, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.265 - extend * 0.060, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.24 + extend * 0.14, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.26, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.12, env);
        } else if (action.kind === 'receive') {
          // 伸右手接过队友递来的物资并收回胸前
          hideRightPole = env > 0.08;
          const reach = smoothstep(0.08, 0.38, u) * (1 - smoothstep(0.45, 0.85, u));
          const pullIn = smoothstep(0.42, 0.74, u) * (1 - smoothstep(0.78, 1.0, u));
          R.x = THREE.MathUtils.lerp(R.x, 0.10 + pullIn * 0.03, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.095 - pullIn * 0.055, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.255 - reach * 0.055 + pullIn * 0.055, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.32 + reach * 0.10 - pullIn * 0.12, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.30, env);
          R.rz = THREE.MathUtils.lerp(R.rz, -0.14 + pullIn * 0.22, env);
        } else if (action.kind === 'treat' || action.kind === 'repair') {
          // 双手前伸急救包扎 / 维修缠绕
          hideLeftPole = env > 0.08;
          hideRightPole = env > 0.08;
          const isTreat = action.kind === 'treat';
          const propObj = isTreat ? outdoorProps.slots.bandage : outdoorProps.slots.tape;
          propObj.visible = env > 0.12;
          const cyc = u * Math.PI * 5.0;
          const wx = Math.sin(cyc) * 0.032 * env * amp;
          const wy = Math.cos(cyc) * 0.016 * env * amp;
          if (isTreat) propObj.rotation.set(0.15, cyc * 0.55, Math.PI * 0.42);
          else propObj.rotation.set(0.45, cyc * 0.55, 0.24);
          L.x = THREE.MathUtils.lerp(L.x, -0.115 - wx * 0.25, env);
          L.y = THREE.MathUtils.lerp(L.y, -0.095 - wy * 0.25, env);
          L.z = THREE.MathUtils.lerp(L.z, -0.280, env);
          L.rx = THREE.MathUtils.lerp(L.rx, 0.38, env);
          L.ry = THREE.MathUtils.lerp(L.ry, -0.34, env);
          L.rz = THREE.MathUtils.lerp(L.rz, -0.22, env);

          R.x = THREE.MathUtils.lerp(R.x, 0.105 + wx, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.088 + wy, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.272 - Math.max(0, wy) * 0.55, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.42 + wy * 3.2, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.36, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.24 + wx * 3.4, env);
        } else if (action.kind === 'evac') {
          // 高举卫星通信器搜星 -> 略收回低看亮屏确认发信
          hideRightPole = env > 0.08;
          outdoorProps.slots.sat.visible = env > 0.12;
          const sky = smoothstep(0.08, 0.34, u) * (1 - smoothstep(0.54, 0.72, u));
          const check = smoothstep(0.56, 0.74, u) * (1 - smoothstep(0.84, 0.98, u));
          const pulse = Math.sin(u * Math.PI * 6.0) * 0.005 * env * amp;
          outdoorProps.slots.sat.position.set(0, 0.018, 0);
          outdoorProps.slots.sat.rotation.set(-0.18 * sky + 0.14 * check, -0.18, 0.06);
          R.x = THREE.MathUtils.lerp(R.x, 0.132 - 0.030 * check, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.115 + 0.068 * sky - 0.006 * check + pulse, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.278 + 0.032 * check, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.26 + 0.32 * sky - 0.04 * check, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.22 + 0.16 * check, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.08, env);
        } else if (action.kind === 'ropeTie') {
          // 双手系上协作绳：胸前合拢打结再向外拉紧试力
          hideLeftPole = env > 0.08;
          hideRightPole = env > 0.08;
          ropeMode = env > 0.12 ? 'ropeTie' : null;
          const cinch = smoothstep(0.36, 0.62, u) * (1 - smoothstep(0.76, 0.96, u));
          const tug = Math.sin(clamp((u - 0.45) / 0.40, 0, 1) * Math.PI * 2.0) * cinch * amp;
          const spread = 0.092 + 0.068 * cinch + 0.016 * tug;
          L.x = THREE.MathUtils.lerp(L.x, -spread, env);
          L.y = THREE.MathUtils.lerp(L.y, -0.088 + 0.012 * tug, env);
          L.z = THREE.MathUtils.lerp(L.z, -0.268 + 0.022 * cinch, env);
          L.rx = THREE.MathUtils.lerp(L.rx, 0.40, env);
          L.ry = THREE.MathUtils.lerp(L.ry, -0.32 + 0.12 * cinch, env);
          L.rz = THREE.MathUtils.lerp(L.rz, -0.18, env);

          R.x = THREE.MathUtils.lerp(R.x, spread, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.088 - 0.012 * tug, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.268 + 0.022 * cinch, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.40, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.32 - 0.12 * cinch, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.18, env);
        } else if (action.kind === 'ropePull') {
          // 双手前后交替发力拉拽协作绳，将雪坑中的队友沿斜前方向拉回
          hideLeftPole = env > 0.08;
          hideRightPole = env > 0.08;
          ropeMode = env > 0.10 ? 'ropePull' : null;
          const haul = Math.sin(u * Math.PI * 3.0) * env * amp;
          const pullBack = smoothstep(0.16, 0.80, u) * (1 - smoothstep(0.84, 1.0, u));
          L.x = THREE.MathUtils.lerp(L.x, -0.062 - haul * 0.014, env);
          L.y = THREE.MathUtils.lerp(L.y, -0.082 + haul * 0.026, env);
          L.z = THREE.MathUtils.lerp(L.z, -0.315 + pullBack * 0.045 - haul * 0.065, env);
          L.rx = THREE.MathUtils.lerp(L.rx, 0.30 + haul * 0.18, env);
          L.ry = THREE.MathUtils.lerp(L.ry, -0.22, env);
          L.rz = THREE.MathUtils.lerp(L.rz, -0.26, env);

          R.x = THREE.MathUtils.lerp(R.x, 0.062 - haul * 0.014, env);
          R.y = THREE.MathUtils.lerp(R.y, -0.088 - haul * 0.026, env);
          R.z = THREE.MathUtils.lerp(R.z, -0.265 + pullBack * 0.045 + haul * 0.065, env);
          R.rx = THREE.MathUtils.lerp(R.rx, 0.32 - haul * 0.18, env);
          R.ry = THREE.MathUtils.lerp(R.ry, 0.22, env);
          R.rz = THREE.MathUtils.lerp(R.rz, 0.26, env);
        }
      }
    }

    left.pole.visible = hasPoles && !hideLeftPole;
    right.pole.visible = hasPoles && !hideRightPole;

    // 以垂直视场角定位，窄屏时向内收并缩小，保留画面中央的路面。
    const width = Math.min(1, camera.aspect / 1.35);
    const size = Math.min(1, .36 + width * .76);
    function poseArm(arm, pose, side) {
      const gripping = arm.grip && arm.pole.visible;
      arm.meshSlot.visible = !gripping;
      if (!gripping) {
        arm.root.position.set(pose.x * width, pose.y, pose.z);
        arm.root.rotation.set(pose.rx, pose.ry, pose.rz);
        arm.root.scale.setScalar(size);
        return;
      }
      const drive = -side * swing;
      arm.root.scale.setScalar(.73 * size);
      arm.root.position.set(pose.x * width * (.82 + .18*width), pose.y + .019 + drive * .013 + .058 * (1-width),
                            pose.z - .075 - drive * .017);
      arm.root.rotation.set(.10 + drive * .18, -side * .09 - swayYaw * .35, side * .045);
    }
    poseArm(left, L, -1);
    poseArm(right, R, 1);

    if (ropeMode) {
      left.root.updateMatrix();
      right.root.updateMatrix();
      if (highDetailReady) {
        palmL.set(0.034, 0.012, -0.082).applyMatrix4(left.root.matrix);
        palmR.set(-0.034, 0.012, -0.082).applyMatrix4(right.root.matrix);
      } else {
        palmL.set(0, 0.004, -0.084).applyMatrix4(left.root.matrix);
        palmR.set(0, 0.004, -0.084).applyMatrix4(right.root.matrix);
      }
      climbingRope.group.visible = true;
      alignCylinder(climbingRope.span, palmL, palmR, 0.085);
      if (ropeMode === 'ropePull') {
        climbingRope.knot.visible = false;
        const frontHand = palmL.z < palmR.z ? palmL : palmR;
        const backHand = palmL.z < palmR.z ? palmR : palmL;
        alignCylinder(climbingRope.span, backHand, frontHand, 0.06);
        ropeTarget.set(0, -0.24, -0.96);
        alignCylinder(climbingRope.lead, frontHand, ropeTarget, 0);
      } else {
        climbingRope.lead.visible = false;
        climbingRope.knot.visible = true;
        climbingRope.knot.position.addVectors(palmL, palmR).multiplyScalar(0.5);
        climbingRope.knot.rotation.set(0.35, 0.25, 0.15);
      }
    }
  }

  return {
    root,
    update,
    triggerAction,
    get activeAction() { return action?.kind || null; },
    get highDetailReady() { return highDetailReady; },
  };
}
