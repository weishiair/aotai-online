// 室外第一人称高精度前景双臂、登山杖与随身道具（挂在主 camera 下）。
// 优先热升级为 /art/fp-viewmodel.glb 的 Blender PBR 高精度模型（褶皱冲锋衣、魔术贴袖口、
// 左腕海拔表、三节分指防风手套、软木三节登山杖、保温壶、铝箔干粮袋），首帧保留轻量几何兜底。
import * as THREE from 'three';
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

  const altimeter = makeAltimeter();
  let supplyHand;
  let phase = 0;
  let walkMix = 0;
  let gpsMix = 0;
  let swayYaw = 0;
  let swayPitch = 0;
  let action = null; // { kind, elapsed, duration }
  let lastColor = '#e54f29';
  let upgradedColor = '';
  let highDetailReady = false;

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

  function triggerAction(kind) {
    const durations = { drink: 1.95, eat: 1.85, lamp: 0.65, cairn: 1.0, fillWater: 1.3 };
    const duration = durations[kind];
    if (!duration) return;
    action = { kind, elapsed: 0, duration };
  }

  function update(dt, ctx = {}) {
    const active = !!ctx.active;
    root.visible = active;
    if (!active) {
      action = null;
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
    const targetWalk = moving ? clamp(speed / 4.2, 0.25, 1.35) : 0;
    walkMix = THREE.MathUtils.damp(walkMix, targetWalk, 8, dt);
    if (Number.isFinite(ctx.gaitPhase)) {
      phase = ctx.gaitPhase - Math.PI/2;
    } else if (moving) {
      const rate = clamp(speed * 1.45 + 2.2, 2.5, 11.5);
      phase += dt * rate;
    }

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

    // 打开右侧手持轨迹仪时，右手自然下收腾出视野
    if (gpsMix > 0.01) {
      R.y = THREE.MathUtils.lerp(R.y, R.y - 0.17, gpsMix);
      R.x = THREE.MathUtils.lerp(R.x, R.x + 0.05, gpsMix);
    }

    bottleSlot.visible = false;
    foodSlot.visible = false;
    let hideRightPole = false;
    right.root.visible = true;
    if (supplyHand) supplyHand.root.visible = false;
    let hideLeftPole = false;

    if (ctx.sprinting && (action?.kind === 'drink' || action?.kind === 'eat')) action = null;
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
  }

  return {
    root,
    update,
    triggerAction,
    get highDetailReady() { return highDetailReady; },
  };
}
