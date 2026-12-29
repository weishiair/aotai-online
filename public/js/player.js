// 行者、行走动画和扎营、失温状态。
import * as THREE from 'three';
import { buildTrailTent } from './fabric.js';
import { isHikerModelReady, makeOutfit } from './outfit.js';
import { BALANCE_WARNING } from '/shared/movement.js';
import { gaitSpan, stanceFraction, trekStance, gaitRate, gaitPhaseRate, gaitLegProfile, gaitGroundLimit } from '/shared/gait.js';
import { updateRagdoll, resetRagdoll } from './ragdoll.js';
import { groundY } from './relief.js';
import { makeTextSprite } from './sprites.js';
import { triggerHikerItemAction, clearHikerItemAction, updateHikerItemPose } from './item-poses.js';

export { triggerHikerItemAction, clearHikerItemAction };

// Terrain is 1:1 (1 unit = 8 terrain m). Use HUMAN_SCALE = 0.25 so hikers
// stand at 2x relative to the mountain (0.445u = 3.56 terrain m) for true alpine grandeur.
export const HUMAN_SCALE = .25;
export const HIKER_HEIGHT = 1.78 * HUMAN_SCALE;

// 从场景移除文字精灵后必须调用：释放 canvas 贴图与精灵材质，避免显存泄漏
export function disposeSprite(sprite) {
  if (!sprite) return;
  sprite.material?.map?.dispose();
  sprite.material?.dispose();
}

const BUBBLE_Y = HIKER_HEIGHT + .26;
const BUBBLE_Y_DOWNED = HIKER_HEIGHT + .48;
const BUBBLE_FONT = '500 40px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const BUBBLE_HEIGHT = 88;
const BUBBLE_MIN_WIDTH = 160;
const BUBBLE_MAX_WIDTH = 680;
const BUBBLE_PAD_X = 64;
let bubbleMeasureCtx = null;

function fitBubbleText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { label: '', width: BUBBLE_MIN_WIDTH };
  if (!bubbleMeasureCtx && typeof document !== 'undefined') {
    bubbleMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  if (!bubbleMeasureCtx) {
    return { label: raw, width: clamp(raw.length * 40 + BUBBLE_PAD_X, BUBBLE_MIN_WIDTH, BUBBLE_MAX_WIDTH) };
  }
  bubbleMeasureCtx.font = BUBBLE_FONT;
  const maxTextWidth = BUBBLE_MAX_WIDTH - BUBBLE_PAD_X;
  let label = raw;
  let textWidth = bubbleMeasureCtx.measureText(label).width;
  if (textWidth > maxTextWidth) {
    const chars = Array.from(raw);
    let lo = 1, hi = chars.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bubbleMeasureCtx.measureText(chars.slice(0, mid).join('') + '…').width <= maxTextWidth) lo = mid;
      else hi = mid - 1;
    }
    label = chars.slice(0, lo).join('') + '…';
    textWidth = bubbleMeasureCtx.measureText(label).width;
  }
  const width = Math.ceil(clamp(textWidth + BUBBLE_PAD_X, BUBBLE_MIN_WIDTH, BUBBLE_MAX_WIDTH));
  return { label, width };
}

export function setTent(hiker, on) {
  if (on && !hiker.tent) {
    const g = buildTrailTent(hiker.color,.14,hiker.loadout === 'heavy');
    g.scale.setScalar(HUMAN_SCALE);
    hiker.tent = g;
    hiker.root.add(g);
  }
  if (hiker.tent) hiker.tent.visible = !!on;
}

export function setCamping(hiker, on) {
  setTent(hiker, on);
  if (hiker.downed) {
    if (hiker.tent) hiker.tent.visible = false;
    hiker.body.visible = true;
    return;
  }
  hiker.body.visible = !on;
}

export function setDowned(hiker, on, cause = 'cold') {
  if (!hiker) return;
  if (on) {
    if (hiker.downed) return;
    hiker.downed = true;
    hiker.footAnchors.fill(null);
    hiker.downPhase = 0;
    if (hiker.tent) hiker.tent.visible = false;
    hiker.body.visible = true;
    clearHikerItemAction(hiker);
    if (hiker.ragdoll?.active) resetRagdoll(hiker);
    restOnSlope(hiker);
    if (hiker.bubble) hiker.bubble.sprite.position.y = BUBBLE_Y_DOWNED;
    if (!hiker.downedMarker) {
      const marker = makeTextSprite({
        text: cause === 'fall' ? '🆘 滑坠求救' : '🆘 失温求救', color: '#fff2f2', bg: 'rgba(176, 20, 20, 0.90)', border: '#ff4a4a',
        width: 420, height: 88, font: '700 46px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.34,
      });
      marker.position.y = BUBBLE_Y;
      hiker.root.add(marker);
      hiker.downedMarker = marker;
    }
  } else {
    const wasDowned = !!hiker.downed;
    hiker.downed = false;
    hiker.downPhase = 0;
    if (hiker.downedMarker) {
      hiker.root.remove(hiker.downedMarker);
      disposeSprite(hiker.downedMarker);
      hiker.downedMarker = null;
    }
    if (wasDowned) {
      for (const arm of hiker.arms) arm.stick.visible = true;
      resetPose(hiker);
      hiker.body.visible = true;
      if (hiker.bubble) hiker.bubble.sprite.position.y = BUBBLE_Y;
    }
  }
}

// 朝向 +Z。根节点只承担世界位置和水平朝向，身体倾角独立于双腿。
export function createHiker(color, name, loadout = 'balanced') {
  const root = new THREE.Group();
  const outfit = makeOutfit(color, loadout);
  root.add(outfit.body);
  outfit.body.scale.setScalar(HIKER_HEIGHT / 2.268);
  const tag = makeTextSprite({
    text: name, color: '#ffffff', bg: 'rgba(12,18,26,0.68)', border: color,
    width: 384, height: 84, font: '600 40px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.34,
  });
  tag.position.y = HIKER_HEIGHT + .16;
  root.add(tag);
  return {
    ...outfit, root, tag, name, color, loadout, phase: 0, stride: 0,
    windPhase: Math.random()*Math.PI*2, breathPhase: Math.random()*Math.PI*2,
    bubble: null, flight: 0, landing: 0, drive: 0, balancePhase: 0, balanceSway: 0,
    runMix: 0, stance: stanceFraction(), span: .36, exhaustMix: 0,
    footAnchors: [null, null],
    gaitPrevYaw: null, gaitPrevSlope: 0, gaitPrevX: 0, gaitPrevZ: 0,
    snap: false,
    ragdoll: null, prone: false, turnBank: 0, turnLook: 0,
  };
}

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const hand = new THREE.Vector3();
const poleDirection = new THREE.Vector3();
const poleParent = new THREE.Quaternion();

const hipOrigin = new THREE.Vector3();
const legAngles = new THREE.Euler();
const legRotation = new THREE.Quaternion();

// 在角色根节点坐标系里求解。先侧倾对准脚，再弯膝，抵消骨盆转动对鞋底的牵引。
function stepLeg(body, target, hipDrop) {
  const { leg, lateral, reach, baseHeight, tilt, twist } = target;
  const height = baseHeight - hipDrop;
  const a = .47, b = .445;
  const vertical = Math.hypot(height, lateral);
  const d = clamp(Math.hypot(vertical, reach), .23, a+b-.001);
  const offset = Math.acos(clamp((a*a+d*d-b*b)/(2*a*d),-1,1));
  const pitch = -Math.atan2(reach, vertical) - offset;
  legRotation.setFromEuler(legAngles.set(pitch, 0, Math.atan2(lateral, height), 'ZXY'));
  leg.hip.quaternion.copy(body.quaternion).invert().multiply(legRotation);
  leg.knee.rotation.x = Math.PI - Math.acos(clamp((a*a+b*b-d*d)/(2*a*b),-1,1));
  leg.ankle.quaternion.setFromEuler(legAngles.set(tilt, twist, 0, 'YXZ'));
  leg.ankle.quaternion.premultiply(legRotation.multiply(leg.knee.quaternion).invert());
}

// 杖柄与手套同一骨骼。根据手腕高度和坡面估算支撑点，前摆时自然抬尖、撑地时顺势后推。
function plantPole(arm, hiker, swing, lift, climb = 0, descent = 0) {
  const { stick, side } = arm;
  const { root, body } = hiker;
  stick.getWorldPosition(hand);
  const angle = .22 + .23 * swing + climb * .12 - descent * .16;
  stick.rotation.set(angle, root.rotation.y, side * (.09 + .04 * descent), 'YXZ');
  poleDirection.set(0, -1, 0).applyQuaternion(stick.quaternion);
  stick.quaternion.premultiply(stick.parent.getWorldQuaternion(poleParent).invert());
  const unit = body.scale.y * root.scale.y;
  const x = hand.x + poleDirection.x * 1.166 * unit;
  const z = hand.z + poleDirection.z * 1.166 * unit;
  const ground = hiker.flatGround ? 0 : (hiker.surface || groundY)(x,z);
  const length = (hand.y - ground - lift * unit) / -poleDirection.y;
  stick.scale.y = clamp(length / (1.166 * unit), .80, 1.24);
}

// 在胸腔局部空间解两段手臂，嘴部随头颈动作移动。腕关节只转动手套和道具。
function reachMouth(hiker, arm, pose) {
  const {shoulder, elbow, stick} = arm;
  const {headGroup, itemPropRig} = hiker;
  const drink = pose.action === 'drink';
  const contact = THREE.MathUtils.smoothstep(pose.u, .20, .39) *
    (1 - THREE.MathUtils.smoothstep(pose.u, .71, .83));
  const bite = drink ? 0 : .5 + .5 * Math.cos((pose.u - .39) * Math.PI * 10);
  const tipLength = drink ? .165 : .144;
  const axis = new THREE.Vector3(.43, drink ? .75 - contact * (.84 - pose.headX * .36) : .46,
    -.86).normalize();
  const goal = new THREE.Vector3(0,.038,.185).applyQuaternion(headGroup.quaternion)
    .add(headGroup.position).sub(shoulder.position)
    .addScaledVector(axis, -tipLength - .095 * (1-contact) - .036 * bite);
  const a = -elbow.position.y, b = stick.position.length();
  const d = clamp(goal.length(), Math.abs(a-b)+.001, a+b-.001);
  const along = (d*d+a*a-b*b)/(2*d);
  const line = goal.normalize();
  const hint = new THREE.Vector3(-.7,-1,.38);
  hint.addScaledVector(line,-line.dot(hint)).normalize();
  const upperDir = hint.multiplyScalar(Math.sqrt(Math.max(0,a*a-along*along)))
    .addScaledVector(line,along).normalize();
  const x = new THREE.Vector3().crossVectors(line,upperDir).normalize();
  const y = upperDir.negate();
  const basis = new THREE.Matrix4().makeBasis(x,y,new THREE.Vector3().crossVectors(x,y));
  const weight = THREE.MathUtils.smoothstep(pose.u,.05,.28) * (1-THREE.MathUtils.smoothstep(pose.u,.76,.97));
  shoulder.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(basis),weight);
  const flex = Math.acos(clamp((d*d-a*a-b*b)/(2*a*b),-1,1));
  elbow.rotation.x = THREE.MathUtils.lerp(elbow.rotation.x, Math.atan2(stick.position.z,-stick.position.y)-flex, weight);
  if (itemPropRig?.root.visible) {
    const wrist = itemPropRig.root;
    const target = shoulder.quaternion.clone().multiply(elbow.quaternion).invert()
      .multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),axis));
    wrist.quaternion.slerp(target,weight);
  }
}

// 求救与遇难共用同一侧卧姿势，髋部落在记录的位置。
function restOnSlope(hiker) {
  const { body, upper, arms, legs, headGroup, bag } = hiker;
  body.rotation.set(.03, 0, 1.49);
  body.position.set(0, -1.035 * body.scale.y, 0).applyQuaternion(body.quaternion);
  upper.rotation.set(.26, -.08, .08);
  upper.position.y = 1.035;
  headGroup.rotation.set(.28, -.24, .44);
  bag.rotation.set(0,0,0);
  for (const { hip, knee, ankle, side } of legs) {
    hip.rotation.set(side > 0 ? -1.05 : -.48, 0, side > 0 ? .06 : -.018);
    knee.rotation.set(side > 0 ? 1.42 : .84, 0, 0);
    ankle.rotation.set(-.12, side*.1, 0);
  }
  for (const { shoulder, elbow, stick, side } of arms) {
    stick.visible = false;
    shoulder.rotation.set(side > 0 ? -.78 : -1.47, -side*.19, side > 0 ? -.43 : .34);
    elbow.rotation.set(side > 0 ? -1.14 : -.87, 0, -side*.2);
  }
  hiker.landing = hiker.flight = hiker.drive = 0;
  hiker.wasAirborne = false;
  hiker.prone = true;
  return alignToGround(hiker);
}

function alignToGround({root, body, surface = groundY}) {
  const { x, y, z } = root.position;
  const sin = Math.sin(root.rotation.y), cos = Math.cos(root.rotation.y);
  function grade(dx, dz) {
    return clamp((surface(x+dx, z+dz) - surface(x-dx, z-dz)) / (2*Math.hypot(dx,dz)), -2, 2);
  }
  const normal = new THREE.Vector3(-grade(cos*.18, -sin*.18), 1, -grade(sin*.09, cos*.09)).normalize();
  const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), normal);
  body.position.applyQuaternion(tilt);
  body.quaternion.premultiply(tilt);

  // 每件可见网格只在最靠近坡面的顶点查一次岩面，忽略收起的登山杖。
  root.updateWorldMatrix(true, true);
  const worldNormal = normal.applyQuaternion(root.quaternion);
  const vertex = new THREE.Vector3(), contact = new THREE.Vector3();
  let lift = -Infinity;
  body.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.attributes.position;
    let lowest = Infinity;
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      const height = vertex.dot(worldNormal);
      if (height < lowest) { lowest = height; contact.copy(vertex); }
    }
    if (Number.isFinite(lowest)) {
      const ground = Math.min(surface(contact.x, contact.z), y + .24);
      lift = Math.max(lift, ground - contact.y);
    }
  });
  if (Number.isFinite(lift)) body.position.y += lift - .009;
  return tilt;
}

// 低画质没有方向光阴影。用共用的径向渐变在接触面补一层柔和的遮蔽。
const shadeDisc = new THREE.CircleGeometry(1, 32);
const shadeColors = new Float32Array(shadeDisc.attributes.position.count * 4);
shadeColors[3] = .36;
shadeDisc.setAttribute('color', new THREE.BufferAttribute(shadeColors, 4));
const shadeMaterial = new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
});

export function memorialModel(record, surface, simplified) {
  const outfit = makeOutfit(record.color || '#765448', record.loadout || 'balanced');
  const root = new THREE.Group();
  root.position.set(record.x, surface(record.x, record.z), record.z);
  root.rotation.y = record.ry || 0;
  root.userData.memorialId = record.id;
  const { body, bag, headlamp } = outfit;
  if (simplified) {
    body.clear();
    body.add(bag);
  }
  body.scale.setScalar(HIKER_HEIGHT / 2.268);
  root.add(body);
  headlamp.removeFromParent();
  headlamp.material.dispose();
  const shade = new THREE.Mesh(shadeDisc, shadeMaterial);
  shade.scale.set(simplified ? .13 : .28, simplified ? .12 : .16, 1);
  shade.position.y = .004;
  root.add(shade);
  const settle = () => {
    if (simplified) {
      bag.position.set(0,0,0);
      body.rotation.set(Math.PI/2, 0, -.2);
      body.position.set(0,0,0);
    }
    const tilt = simplified ? alignToGround({root, body, surface}) : restOnSlope({ ...outfit, root, surface });
    shade.quaternion.copy(tilt);
    shade.rotateX(-Math.PI/2);
  };
  settle();
  if (!outfit._upgraded) outfit.onUpgrade(settle);
  return root;
}

function resetPose(hiker) {
  hiker.body.rotation.set(0, 0, 0);
  hiker.body.position.set(0,0,0);
  hiker.turnBank = 0;
  hiker.turnLook = 0;
  if (hiker.headGroup) hiker.headGroup.rotation.set(0, 0, 0);
  for (const arm of hiker.arms) arm.stick.visible = true;
  hiker.prone = false;
}

export function animateHiker(hiker, dt, speed, slope = 0, windMix = 0.15, airborne = false) {
  // Weight shifts also time the gravel sound when visual motion is reduced.
  const resetBalance = hiker.downed || hiker.fallLeft || hiker.tumbling;
  const risk = hiker.imbalance ?? (hiker.sliding ? 1 : 0);
  const unsteady = !resetBalance && !airborne && risk > BALANCE_WARNING;
  hiker.balancePhase = unsteady ? hiker.balancePhase + dt * (5 + risk * 2) : 0;
  const sway = unsteady ? Math.sin(hiker.balancePhase) * risk : 0;
  hiker.balanceSway = resetBalance || hiker.reducedMotion ? 0 : damp(hiker.balanceSway, sway, 16, dt);
  if (hiker.downed) {
    hiker.downPhase += dt;
    if (hiker.downedMarker) hiker.downedMarker.material.opacity = .72 + .28*Math.sin(hiker.downPhase*5.5);
    return;
  }
  if (hiker.fallLeft > 0 || hiker.tumbling) {
    hiker.footAnchors.fill(null);
    if (!hiker.ragdoll?.active) {
      for (const leg of hiker.legs) leg.ankle.rotation.set(0, 0, 0);
    }
    clearHikerItemAction(hiker);
    hiker.maskPivot.position.y = 0;
    hiker.maskPivot.scale.y = 1;
    updateRagdoll(hiker, dt, {
      speed: hiker.tumbleSpeed ?? speed,
      slope,
      reducedMotion: !!hiker.reducedMotion,
    });
    return;
  }
  if (hiker.ragdoll?.active) resetRagdoll(hiker);
  else if (hiker.prone) resetPose(hiker);
  const {body, upper, headGroup, root, bag, arms, legs, ribbon} = hiker;
  const moving = speed > .04 && !hiker.sliding;
  // 起步和收步时平滑加减速，避免松键首帧双腿突然并拢。
  hiker.stride = clamp(hiker.stride + dt * (moving ? 4 : -3.5), 0, 1);
  const walkMix = THREE.MathUtils.smoothstep(hiker.stride, 0, 1);
  const load = clamp(((hiker.massKg ?? (hiker.loadout==='heavy' ? 22 : 12)) - 9)/15,0,1);
  const exhausted = !!hiker.exhausted || !!hiker.lock;
  hiker.exhaustMix = damp(hiker.exhaustMix || 0, exhausted ? 1 : 0, 6, dt);
  const ex = hiker.exhaustMix;
  const cautious = hiker.steady || hiker.assisted || exhausted;
  const tired = clamp((hiker.fatigue || 0)/100,0,1);
  const reduced = hiker.reducedMotion ? .3 : 1;
  // 飞行阶段收腿，落地先屈膝再回弹，身体偏移不传到相机或物理根节点。
  if (hiker.wasAirborne && !airborne) hiker.landing = 1;
  hiker.wasAirborne = airborne;
  hiker.flight = damp(hiker.flight, airborne ? 1 : 0, airborne ? 22 : 24, dt);
  hiker.landing = Math.max(0, hiker.landing - dt/(.28 + load*.09));
  const air = hiker.flight;
  const absorb = Math.sin(Math.PI*(1-hiker.landing)) * hiker.landing * (1-air);

  // 沉浸自动变步只影响姿态，不能触发主动冲刺的体力消耗。
  const jog = hiker.trek ? THREE.MathUtils.smoothstep(speed, .35, .9) : 0;
  const runTarget = cautious ? 0 : hiker.sprinting ? 1 : jog;
  hiker.runMix = damp(hiker.runMix || 0, runTarget, 5.5, dt);
  const run = hiker.runMix;
  // 落脚距离用世界比例，骨盆偏移用父节点比例。
  const scale = body.scale.y * root.scale.y;
  const grade = clamp(slope, -.5, .5);
  let lockFeet = false;
  if (moving && !airborne) {
    const span = gaitSpan(speed, { runMix: run, exhausted, cautious });
    hiker.span = (hiker.trek ? THREE.MathUtils.lerp(span, .495, run) : span) * (1 - .6 * Math.abs(grade));
    const cap = gaitRate(speed, run);
    hiker.stance = hiker.trek ? trekStance(speed, run, hiker.span, scale, cap) : stanceFraction(run);
    const rate = gaitPhaseRate(speed, hiker.span, hiker.stance, scale, cap);
    // 只有腿长能覆盖这段路程时才锁定世界坐标。加速的场景按步相回摆，
    // 保留完整的承重期，避免起步或变速时积累超出腿长的位移。
    lockFeet = walkMix === 1 && speed <= gaitGroundLimit(hiker.span, hiker.stance, scale, rate) + 1e-6;
    hiker.phase += dt * rate;
  }
  const { phase, span, stance } = hiker;
  const stride = walkMix * (1 - air);
  hiker.breathPhase = (hiker.breathPhase || 0) + dt * (1.35 + stride * .35 - ex * .45);
  const breath = Math.sin(hiker.breathPhase);
  const idle = (1 - walkMix) * (1 - air) * reduced;
  hiker.drive = damp(hiker.drive, moving && !airborne ? runTarget : 0, 12, dt);

  const profiles = legs.map(leg => gaitLegProfile(phase, leg.side, span, stance));
  // 支撑中点重心移向承重脚，交接时屈膝下沉。
  const beat = phase - Math.PI * stance;
  const weightShift = Math.cos(beat) * stride * reduced;
  const swing = -Math.sin(beat);
  const compression = swing ** 2 * stride;
  const limp = hiker.injured ? Math.max(0, swing) * stride : 0;
  const descent = clamp(-slope, 0, 1.5);
  const climb = clamp(slope, 0, .85);
  const gust = .28 + windMix * 1.15 + stride * .5;
  hiker.windPhase += dt * (3 + gust * 3);
  const wind = hiker.windPhase;
  const lean = .042 + .104 * load + .088 * tired + ex * .22;
  const dip = absorb * (.17 + .06 * load) * reduced;
  const crouch = hiker.crouching && !moving && !airborne ? 1 : 0;
  hiker.crouchMix = damp(hiker.crouchMix || 0, crouch, 10, dt);
  const cm = hiker.crouchMix;
  const itemPose = updateHikerItemPose(hiker, dt, {
    downed: !!hiker.downed,
    fallLeft: hiker.fallLeft || 0,
    tumbling: !!hiker.tumbling,
    sliding: !!hiker.sliding,
    airborne: !!airborne,
    insideTent: !hiker.body.visible,
    crouching: !!hiker.crouching,
    sprinting: !!hiker.sprinting,
    moving,
  });
  const eating = itemPose?.action === 'drink' || itemPose?.action === 'eat';
  const uncover = eating ? itemPose.mix : 0;
  hiker.maskPivot.position.y = -.087 * uncover;
  hiker.maskPivot.scale.y = 1 - .55 * uncover;
  const itemCrouch = itemPose?.crouchAdd || 0;
  const shiverLevel = Number.isFinite(hiker.shiver) ? hiker.shiver : hiker.shiver ? 1 : 0;
  const shiverAmt = hiker.reducedMotion ? 0 : clamp(shiverLevel, 0, 1);
  const shiverWave = Math.sin(wind * 11.5) * shiverAmt;
  if ((hiker.waveLeft || 0) > 0) hiker.waveLeft = Math.max(0, hiker.waveLeft - dt);
  const waveMix = Math.min(1, (hiker.waveLeft || 0) * 3.2) * (1 - cm);
  const yaw = root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
  const prevYaw = hiker.gaitPrevYaw ?? yaw;
  const signedYawDelta = Math.atan2(Math.sin(yaw - prevYaw), Math.cos(yaw - prevYaw));
  const yawDelta = Math.abs(signedYawDelta);
  const yawRate = dt > 1e-4 ? clamp(signedYawDelta / dt, -4.5, 4.5) : 0;
  hiker.turnBank = damp(hiker.turnBank || 0, moving && !airborne ? clamp(yawRate * (0.032 + 0.025 * run), -0.14, 0.14) * reduced : 0, 7, dt);
  hiker.turnLook = damp(hiker.turnLook || 0, moving && !airborne ? clamp(yawRate * 0.085, -0.24, 0.24) * reduced : 0, 8, dt);

  // 真实骨盆运动链：双峰步态起伏 + 骨盆水平微转 + 承重侧微倾 + 转弯向心侧倾
  const pelvicYaw = -swing * (.095 + .035 * run) * stride * reduced;
  const pelvicRoll = weightShift * (.038 + .012 * run);
  body.rotation.set(0, pelvicYaw, -hiker.turnBank * 0.55 + pelvicRoll);

  // 胸腔与骨盆反相扭转（Counter-Rotation），肩线在单脚承重时自动找平
  const coldHunch = shiverAmt * (.075 + .03 * (1 - stride));
  const upperPitchTarget = lean + stride * (.065 + climb * .34 + run * .13 - descent * .15)
    + windMix * .068 + dip + air * .09 + cm * .46 + coldHunch + (itemPose?.upperX || 0) + ex * .035 * breath
    + (.035 + .025 * load) * compression * reduced + idle * .012 * breath;
  upper.rotation.x = damp(upper.rotation.x, upperPitchTarget, 12, dt);
  const upperYawTarget = (.20 + .065 * run - .035 * load) * Math.cos(phase + .13) * stride * reduced + hiker.turnLook * .45
    + idle * 0.024 * Math.sin(hiker.breathPhase * 0.42) + shiverWave * 0.06 + (itemPose?.upperY || 0);
  upper.rotation.y = damp(upper.rotation.y, upperYawTarget, 12, dt);
  const upperRollTarget = hiker.balanceSway * .34 + limp * .15 - pelvicRoll * 1.55
    - hiker.turnBank * 0.45 + idle * .012 * Math.sin(hiker.breathPhase * .5 + .8) + shiverWave * .05;
  upper.rotation.z = damp(upper.rotation.z, upperRollTarget, 12, dt);
  upper.position.y = 1.035 + ((.008 + tired * .015) * Math.sin(wind * .64) + ((hiker.wet || 0) * .009 + shiverAmt * .008) * Math.sin(wind * 5)) * reduced
    + idle * .014 * breath + ex * (.016 * breath + .007 * Math.sin(wind * 3.1)) + shiverWave * .012;
  body.position.x = (.085 * weightShift + idle * .022 * Math.sin(hiker.breathPhase * .5)) * body.scale.y;
  let hipOffset = -.016 - .023 * stride - limp * .08 - (hiker.sliding ? .22 : 0) - dip - Math.max(cm, itemCrouch) * .24
    - (cautious ? .052 : 0) * stride - (.066 + run * .04) * compression - Math.abs(grade) * .13 * stride + idle * .005 * breath
    - ex * (.055 + .008 * (0.5 - 0.5 * breath));

  // 背包滞后于躯干转动与上下步态起伏，重装惯性沉稳。
  bag.rotation.z = damp(bag.rotation.z, -(.044 - .020 * load) * swing * stride * reduced + hiker.turnBank * 0.3, 8, dt);
  bag.rotation.x = damp(bag.rotation.x, -.040 + (0.044 + 0.024 * run) * Math.sin(2 * phase) * stride * reduced - dip * .7, 10, dt);
  ribbon.forEach((seg, i) => {
    seg.rotation.z = (i ? -.06 : -.18 - gust * .14) + Math.cos(wind * .79 - i * .65) * .145;
    seg.rotation.x = (i ? .065 : .29 + gust * .20) + Math.sin(wind - i * .91) * .19;
  });

  const slopeJump = Math.abs(slope - (hiker.gaitPrevSlope ?? slope));
  const moveX = root.position.x - hiker.gaitPrevX, moveZ = root.position.z - hiker.gaitPrevZ;
  const rootJump = Math.hypot(moveX, moveZ);
  const snap = !!hiker.snap;
  hiker.snap = false;
  const releaseAnchors = !lockFeet || airborne || air >= .05 || yawDelta > .12 || slopeJump > .28 || rootJump > 2.5 || snap;
  hiker.gaitPrevYaw = yaw; hiker.gaitPrevSlope = slope; hiker.gaitPrevX = root.position.x; hiker.gaitPrevZ = root.position.z;
  const surface = hiker.surface || groundY;
  // Blender 靴底的齿块和轻量模型鞋底相对踝关节的高度略有差别。
  const detailedBoot = isHikerModelReady();
  const soleDepth = detailedBoot ? .126 : .129;
  const toe = detailedBoot ? .215 : .255;
  const heel = detailedBoot ? -.09 : -.127;
  const liftHeight = (.115 + .15 * climb + .165 * run + .025 * load) * (1 - ex * .50) * stride;
  const legData = [];
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i], s = leg.side, pr = profiles[i];
    // 坡上缩步，落点向高处偏移，避免后脚够不到坡面时把骨盆猛地拽低。
    let reach = (pr.reach + grade * .24) * stride;
    let lateral = s * (.15 + .097 * (1 - walkMix) * (1 - air) + .025 * pr.lift * stride);
    let fx = root.position.x + (sin * reach + cos * lateral) * scale;
    let fz = root.position.z + (cos * reach - sin * lateral) * scale;
    const planted = pr.stance && !releaseAnchors;
    const anchor = hiker.footAnchors[i];
    if (!planted) {
      hiker.footAnchors[i] = null;
    } else if (!anchor) {
      hiker.footAnchors[i] = { x: fx, z: fz, yaw };
    } else {
      const dx = anchor.x - root.position.x, dz = anchor.z - root.position.z;
      const forward = (dx * sin + dz * cos) / scale;
      const across = (dx * cos - dz * sin) / scale;
      // 变向或联机纠偏超出腿长时释放旧落点，避免跨腿或拉伸。
      if (Math.abs(forward) <= .56 && Math.abs(across - lateral) <= .16) {
        reach = forward; lateral = across;
        fx = anchor.x; fz = anchor.z;
      } else hiker.footAnchors[i] = null;
    }
    const footYaw = hiker.footAnchors[i]?.yaw ?? yaw;
    const dx = Math.sin(footYaw) * .16, dz = Math.cos(footYaw) * .16;
    const terrain = hiker.flatGround ? 0 : clamp((surface(fx, fz) - root.position.y) / scale, -.19, .25);
    const pitch = hiker.flatGround ? 0 : (surface(fx + dx, fz + dz) - surface(fx - dx, fz - dz)) / .32;
    const footTilt = clamp(-Math.atan(pitch), -.49, .49);
    // 脚跟先落，承重时踩平，后脚从鞋尖蹬离地面。
    const t = pr.phaseT;
    const roll = stride * reduced * (pr.stance
      ? .30 * THREE.MathUtils.smoothstep(t, .72, 1) - .12 * (1 - THREE.MathUtils.smoothstep(t, 0, .18))
      : .30 - .42 * pr.swing + .18 * Math.sin(2 * Math.PI * t));
    const tilt = (footTilt + roll) * (1 - air) + air * (.25 - .18 * s);
    const pivot = roll > 0 ? toe : heel;
    // 以坡面切线为基准绕触地点转动，鞋尖在上坡蹬地时也贴住地面。
    const rise = pivot * Math.sin(roll) + soleDepth * (Math.cos(roll) - 1);
    const advance = pivot * (1 - Math.cos(roll)) + soleDepth * Math.sin(roll);
    const lift = pr.lift * liftHeight + rise * Math.cos(footTilt) - advance * Math.sin(footTilt);
    reach += advance * Math.cos(footTilt) + rise * Math.sin(footTilt);
    hipOrigin.copy(leg.hip.position).applyQuaternion(body.quaternion);
    reach -= hipOrigin.z;
    lateral -= hipOrigin.x + body.position.x / body.scale.y;
    const ankleY = terrain + soleDepth / Math.cos(footTilt) + lift;
    const baseHeight = (hipOrigin.y + hipOffset - ankleY) * (1 - air) + (.65 - s * .067) * air;
    const maxHeight = Math.sqrt(Math.max(.01, .9 ** 2 - reach ** 2 - lateral ** 2));
    const requiredDrop = Math.max(0, baseHeight - maxHeight);
    legData.push({ leg, reach, lateral, tilt, twist: footYaw - yaw, baseHeight, requiredDrop });
  }
  const hipDrop = Math.min(.24, Math.max(...legData.map(d => d.requiredDrop)));
  hipOffset -= hipDrop;
  body.position.y = hipOffset * body.scale.y;
  if (headGroup) {
    // 头部视线稳定补偿：反向抵消大部分躯干扭转，加上转弯提前张望与待机柔和扫视
    const idleScan = idle * 0.11 * Math.sin(hiker.breathPhase * 0.28 + 0.6) * Math.cos(hiker.breathPhase * 0.13);
    const headYawTarget = -(pelvicYaw + upper.rotation.y) * 0.72 + hiker.turnLook + idleScan + (itemPose?.headY || 0);
    headGroup.rotation.x = damp(headGroup.rotation.x, ex * .22 + descent * .07 - climb * .06 - upper.rotation.x * 0.22 + idle * .018 * breath + (itemPose?.headX || 0), 9, dt);
    headGroup.rotation.y = damp(headGroup.rotation.y, headYawTarget, 9, dt);
    headGroup.rotation.z = damp(headGroup.rotation.z, hiker.balanceSway * -.12 - upper.rotation.z * 0.55 + ex * .04 * Math.sin(phase) + shiverWave * .045 + (itemPose?.headZ || 0), 9, dt);
  }
  for (const target of legData) stepLeg(body, target, hipDrop);
  const armBalance = hiker.reducedMotion ? 0 : (hiker.imbalance || 0);
  for (let i = 0; i < arms.length; i++) {
    const arm = arms[i], s = arm.side;
    // 肩先带动上臂，肘和杖略滞后。对侧脚落地时手在前方，随后向后推杖。
    const drive = damp(arm.drive ?? 0, s * Math.cos(phase + .18) * stride, 18, dt);
    arm.drive = drive;
    arm.follow = damp(arm.follow ?? 0, drive, 15, dt);
    const itemArm = itemPose ? (s < 0 ? itemPose.right : itemPose.left) : null;
    const itemHidePole = itemPose ? (s < 0 ? itemPose.hideRightPole : itemPose.hideLeftPole) : false;
    const pole = hiker.hasPoles !== false && cm < 0.35 && !(s > 0 && waveMix > 0.25) && !itemHidePole;
    arm.stick.visible = pole;
    arm.shoulder.rotation.y = 0;
    if (s > 0 && waveMix > 0.02) {
      const wag = Math.sin((hiker.waveLeft || 0) * 14) * .28 * waveMix;
      arm.shoulder.rotation.z = (.15 + .75 * waveMix + wag) * s;
      arm.shoulder.rotation.x = -2.35 * waveMix - upper.rotation.x * (1 - waveMix);
      arm.elbow.rotation.x = -.35 * waveMix;
    } else if (cm > 0.05) {
      const work = Math.sin(wind * 2.4 + s) * .09 * cm;
      arm.shoulder.rotation.z = (.14 - .08 * cm) * s;
      arm.shoulder.rotation.x = -.78 * cm + work - upper.rotation.x * .35;
      arm.elbow.rotation.x = -.62 * cm - work * .6;
    } else {
      const forwardSwing = Math.max(0, -arm.follow);
      const backSwing = Math.max(0, arm.follow);
      const idleSway = idle * 0.026 * Math.sin(hiker.breathPhase + s * 0.9);
      const baseSz = (0.145 + (pole ? 0.04 : 0) + descent * 0.08 - forwardSwing * 0.045 + armBalance * .86 + air * .46 + dip + shiverWave * .14 + ex * .05) * s;
      const swingAmp = pole ? (cautious ? .28 : .39 + .10 * climb + .10 * run) : (cautious ? .27 : .38 + .36 * run);
      const baseSx = (pole ? (0.04 - 0.10 * climb - 0.08 * descent) : 0.03)
        + drive * swingAmp - upper.rotation.x * (pole ? 0.72 : 0.65) - air * .28 + ex * .06 + idleSway - shiverWave * .035;
      const baseEx = pole
        ? (-.87 + .22 * backSwing - .08 * forwardSwing - .18 * climb - .14 * run - air * .18)
        : (-0.22 - 0.34 * forwardSwing + 0.12 * backSwing - run * (0.48 + 0.32 * forwardSwing) - air * 0.22 - ex * 0.08 + shiverWave * .14);
      if (itemArm && itemPose.mix > 0.01) {
        const w = itemPose.mix;
        arm.shoulder.rotation.z = baseSz * (1 - w) + itemArm.shoulderZ * w;
        arm.shoulder.rotation.y = (itemArm.shoulderY || 0) * w;
        arm.shoulder.rotation.x = baseSx * (1 - w) + (itemArm.shoulderX - upper.rotation.x * 0.45) * w;
        arm.elbow.rotation.x = baseEx * (1 - w) + itemArm.elbowX * w;
      } else {
        arm.shoulder.rotation.z = baseSz;
        arm.shoulder.rotation.y = 0;
        arm.shoulder.rotation.x = baseSx;
        arm.elbow.rotation.x = baseEx;
      }
    }
    if (pole) {
      const recovery = Math.max(0, s * Math.sin(phase));
      plantPole(arm, hiker, arm.follow, recovery ** 2 * stride * .16 + air * .65, climb, descent);
      arm.wrist.quaternion.copy(arm.stick.quaternion);
    } else if (s < 0 && itemPose && (itemPose.action === 'drink' || itemPose.action === 'eat')) {
      reachMouth(hiker, arm, itemPose);
      if (hiker.itemPropRig?.root.visible) arm.wrist.quaternion.copy(hiker.itemPropRig.root.quaternion);
    } else {
      arm.wrist.rotation.set(.86 + .16 * (drive - arm.follow), 0, 0);
    }
  }
}

export function showBubble(hiker, text) {
  if (hiker.bubble) {
    hiker.root.remove(hiker.bubble.sprite);
    disposeSprite(hiker.bubble.sprite);
  }
  const { label, width } = fitBubbleText(text);
  const sprite = makeTextSprite({
    text: label, color: '#ffffff', bg: 'rgba(20,30,44,0.85)', border: hiker.color,
    width, height: BUBBLE_HEIGHT, font: BUBBLE_FONT, worldScale: 0.085,
  });
  sprite.position.y = hiker.downed ? BUBBLE_Y_DOWNED : HIKER_HEIGHT + .18;
  hiker.root.add(sprite);
  hiker.bubble = { sprite, age: 0, width, height: BUBBLE_HEIGHT };
}
