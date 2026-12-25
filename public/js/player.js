// 行者、行走动画和扎营、失温状态。
import * as THREE from 'three';
import { tentFabric } from './fabric.js';
import { makeOutfit } from './outfit.js';
import { FALL_SECONDS } from '/shared/movement.js';
import { groundY } from './relief.js';
import { makeTextSprite } from './sprites.js';

// Terrain is compressed for traversal. Use the same human scale for
// every in-world hiker, walking equipment, footprints and tent.
export const HUMAN_SCALE = .5;
export const HIKER_HEIGHT = 1.78 * HUMAN_SCALE;

const archMaterial = new THREE.MeshStandardMaterial({color:0x22272e,roughness:.55,metalness:.3});

// 从场景移除文字精灵后必须调用：释放 canvas 贴图与精灵材质，避免显存泄漏
export function disposeSprite(sprite) {
  if (!sprite) return;
  sprite.material?.map?.dispose();
  sprite.material?.dispose();
}

// 玩家扎营穹顶抗风帐篷（带交叉碳纤弧杆与门厅）
const PLAYER_DOME_GEO = new THREE.SphereGeometry(1.55, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
PLAYER_DOME_GEO.scale(1.04, 0.88, 1.28);
const PLAYER_ARCH_GEO = new THREE.TorusGeometry(1.58, 0.038, 5, 16, Math.PI);
PLAYER_ARCH_GEO.scale(1.06, 0.90, 1.0);


const BUBBLE_Y = 1.62;
const BUBBLE_Y_DOWNED = 1.98;

export function setTent(hiker, on) {
  if (on && !hiker.tent) {
    const g = new THREE.Group();
    const domeMat = tentFabric(hiker.color, 0.14);
    const dome = new THREE.Mesh(PLAYER_DOME_GEO, domeMat);
    dome.position.y = 0.04;
    dome.castShadow = true;
    g.add(dome);
    for (const ry of [0.62, -0.62]) {
      const arch = new THREE.Mesh(PLAYER_ARCH_GEO, archMaterial);
      arch.position.y = 0.06;
      arch.rotation.y = ry;
      arch.castShadow = true;
      g.add(arch);
    }
    g.scale.setScalar(HUMAN_SCALE);
    g.userData.domeMat = domeMat;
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
    hiker.downPhase = 0;
    if (hiker.tent) hiker.tent.visible = false;
    hiker.body.visible = true;
    for (const arm of hiker.arms) arm.stick.visible = false;
    fallPose(hiker, 1.15);
    if (hiker.bubble) hiker.bubble.sprite.position.y = BUBBLE_Y_DOWNED;
    if (!hiker.downedMarker) {
      const marker = makeTextSprite({
        text: cause === 'fall' ? '🆘 滑坠求救' : '🆘 失温求救', color: '#fff2f2', bg: 'rgba(176, 20, 20, 0.90)', border: '#ff4a4a',
        width: 420, height: 88, font: '700 46px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.56,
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
    width: 384, height: 84, font: '600 40px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.58,
  });
  tag.position.y = HIKER_HEIGHT + .24;
  root.add(tag);
  return {
    ...outfit, root, tag, name, color, loadout, phase: 0, stride: 0,
    windPhase: Math.random()*Math.PI*2, breathPhase: Math.random()*Math.PI*2,
    bubble: null, flight: 0, landing: 0, drive: 0
  };
}

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const hand = new THREE.Vector3();

// 给定踝关节的相对目标，解同一矢状面内的髋、膝夹角。
function stepLeg(leg, reach, height, tilt) {
  const a = .47, b = .445;
  const d = clamp(Math.hypot(height,reach), .23, a+b-.001);
  const offset = Math.acos(clamp((a*a+d*d-b*b)/(2*a*d),-1,1));
  leg.hip.rotation.x = -Math.atan2(reach,height) - offset;
  leg.knee.rotation.x = Math.PI - Math.acos(clamp((a*a+b*b-d*d)/(2*a*b),-1,1));
  leg.ankle.rotation.x = tilt - leg.hip.rotation.x - leg.knee.rotation.x;
}

// 杖柄与手套同一骨骼。根据手腕高度和坡面估算支撑点，前摆时略抬离地面。
function plantPole(arm, hiker, swing, lift) {
  const { stick, shoulder, elbow, side } = arm;
  const { root, upper } = hiker;
  stick.getWorldPosition(hand);
  const angle = .21 + .29*swing;
  stick.rotation.x = angle - upper.rotation.x - shoulder.rotation.x - elbow.rotation.x;
  stick.rotation.z = side * .07 - shoulder.rotation.z;
  const unit=hiker.body.scale.y;
  const x = hand.x - Math.sin(root.rotation.y)*Math.sin(angle)*unit;
  const z = hand.z - Math.cos(root.rotation.y)*Math.sin(angle)*unit;
  const length = (hand.y - (hiker.flatGround ? 0 : (hiker.surface || groundY)(x,z)) - lift*unit) / Math.cos(angle);
  stick.scale.y = clamp(length / (1.166*unit), .81, 1.21);
}

// Rotate around the hips and align the resting pose to the rendered slope.
function fallPose(hiker, elapsed) {
  const { root, body, legs, arms, upper } = hiker;
  const smooth = THREE.MathUtils.smoothstep;
  const down = smooth(elapsed, 0, .42) * (1 - smooth(elapsed, 1.5, FALL_SECONDS));
  const tuck = hiker.reducedMotion ? 0 : smooth(elapsed, .1, .34) * (1 - smooth(elapsed, .68, .9));
  const roll = hiker.reducedMotion ? 0 : 2 * Math.PI * smooth(elapsed, .18, .86);
  const dx = Math.sin(root.rotation.y) * .65, dz = Math.cos(root.rotation.y) * .65;
  const { x, z } = root.position;
  const pitch = Math.atan(((hiker.surface || groundY)(x-dx,z-dz)-(hiker.surface || groundY)(x+dx,z+dz))/1.3);
  const angle = down * (Math.PI/2 + pitch) + roll;
  const hip = 1.035*body.scale.y;
  body.rotation.x = angle;
  body.position.set(0, hip * (1-down) + down*HUMAN_SCALE*(.43 + Math.abs(pitch)*.24 + tuck*.28) - hip*Math.cos(angle), -hip*Math.sin(angle));
  upper.rotation.set(.09 + tuck*.88, 0, 0);
  upper.position.y = 1.035;
  for (const leg of legs) {
    leg.hip.rotation.set(-.21 - tuck*1.7 - down*(.08 + leg.side*.12),0,leg.side*.2*down);
    leg.knee.rotation.x = .38 + tuck*1.58 + down*.32;
    leg.ankle.rotation.x = -.22;
  }
  for (const arm of arms) {
    arm.stick.visible = false;
    arm.shoulder.rotation.set(-.13 - down*1.14 - tuck*.4,0,arm.side*(.24 + down*.49));
    arm.elbow.rotation.x = -.85 - tuck*.6;
  }
  hiker.landing = hiker.flight = hiker.drive = 0;
  hiker.wasAirborne = false;
  hiker.prone = true;
}
function resetPose(hiker) {
  hiker.body.rotation.x = 0;
  hiker.body.position.set(0,0,0);
  for (const arm of hiker.arms) arm.stick.visible = true;
  hiker.prone = false;
}

export function animateHiker(hiker, dt, speed, slope = 0, windMix = 0.15, airborne = false) {
  if (hiker.downed) {
    hiker.downPhase += dt;
    if (hiker.downedMarker) hiker.downedMarker.material.opacity = .72 + .28*Math.sin(hiker.downPhase*5.5);
    return;
  }
  if (hiker.fallLeft > 0) {
    fallPose(hiker, FALL_SECONDS - hiker.fallLeft);
    return;
  }
  if (hiker.prone) resetPose(hiker);
  const {body, upper, root, bag, arms, legs, ribbon} = hiker;
  const moving = speed > .04 && !hiker.sliding;
  hiker.stride = damp(hiker.stride, moving ? 1 : 0, 12, dt);
  const load = clamp(((hiker.massKg ?? (hiker.loadout==='heavy' ? 22 : 12)) - 9)/15,0,1);
  const cautious = hiker.steady || hiker.assisted;
  const tired = clamp((hiker.fatigue || 0)/100,0,1);
  const reduced = hiker.reducedMotion ? .3 : 1;
  // 飞行阶段收腿，落地先屈膝再回弹，身体偏移不传到相机或物理根节点。
  if (hiker.wasAirborne && !airborne) hiker.landing = 1;
  hiker.wasAirborne = airborne;
  hiker.flight = damp(hiker.flight, airborne ? 1 : 0, airborne ? 22 : 24, dt);
  hiker.landing = Math.max(0, hiker.landing - dt/(.28 + load*.09));
  const air = hiker.flight;
  const absorb = Math.sin(Math.PI*(1-hiker.landing)) * hiker.landing * (1-air);
  const stride = hiker.stride * (1-air);
  hiker.breathPhase = (hiker.breathPhase || 0) + dt * (1.35 + stride * .35);
  const breath = Math.sin(hiker.breathPhase);
  const idle = (1 - hiker.stride) * (1 - air) * reduced;
  const running = hiker.sprinting ?? (speed>7);
  hiker.drive = damp(hiker.drive, moving && running && !cautious && !airborne ? 1 : 0, 12, dt);
  const run = hiker.drive;
  const cadence = (cautious ? 5.25 : 6.45) + 2.35*run + .15*Math.min(speed,12) - .48*load;
  if (!airborne) hiker.phase += dt*cadence*clamp(speed/2,0,1);
  const phase = hiker.phase;
  const swing = Math.cos(phase)*stride;
  const limp = hiker.injured ? Math.max(0, swing) : 0;
  const descent = clamp(-slope, 0, 1.5);
  const gust = .28 + windMix*1.15 + stride*.5;
  hiker.windPhase += dt*(3 + gust*3);
  const wind = hiker.windPhase;
  const lean = .042 + .104*load + .088*tired;
  const climb = clamp(slope,0,.85);
  const dip = absorb * (.17 + .06*load) * reduced;
  const crouch = hiker.crouching && !moving && !airborne ? 1 : 0;
  hiker.crouchMix = damp(hiker.crouchMix || 0, crouch, 10, dt);
  const cm = hiker.crouchMix;
  const shiverAmt = hiker.shiver && !hiker.reducedMotion ? 1 : 0;
  const shiverWave = shiverAmt ? Math.sin(wind * 11.5) : 0;
  if ((hiker.waveLeft || 0) > 0) hiker.waveLeft = Math.max(0, hiker.waveLeft - dt);
  const waveMix = Math.min(1, (hiker.waveLeft || 0) * 3.2) * (1 - cm);
  upper.rotation.x = damp(upper.rotation.x, lean + stride*(.06 + climb*.32 + run*.11 - descent*.14)
    + windMix*.068 + dip + air*.09 + cm*.46, 12, dt);
  upper.rotation.y = (.10 + .032*run) * swing * reduced + idle * .012 * Math.sin(hiker.breathPhase * .5) + shiverWave * .026;
  upper.rotation.z = (hiker.imbalance||0)*.28 + limp*.15 + .038*Math.sin(phase)*stride*reduced
    + idle * .009 * Math.sin(hiker.breathPhase * .5 + .8) + shiverWave * .022;
  upper.position.y = 1.035 + ((.008+tired*.015)*Math.sin(wind*.64)+((hiker.wet||0)*.009 + shiverAmt*.008)*Math.sin(wind*5))*reduced
    + idle * .012 * breath;
  body.position.x = -.038*Math.sin(phase)*stride*body.scale.y*reduced;
  const hipOffset = -.018 - limp*.08 - (hiker.sliding ? .22 : 0) - dip - cm*.24
    - (cautious ? .052 : 0)*stride - (.059+run*.025)*swing*swing + idle * .004 * breath;
  body.position.y = hipOffset * body.scale.y;
  // 背包滞后于躯干转动，重装摆幅更小。
  bag.rotation.z = damp(bag.rotation.z, -(.064-.033*load)*swing*reduced, 9, dt);
  bag.rotation.x = damp(bag.rotation.x, -.044 + .046*Math.sin(2*phase)*stride*reduced - dip*.7, 11, dt);
  ribbon.forEach((seg,i) => {
    seg.rotation.z = (i ? -.06 : -.38 - gust*.23) + Math.cos(wind*.79-i*.65)*.145;
    seg.rotation.x = (i ? .065 : .58 + gust*.29) + Math.sin(wind-i*.91)*.19;
  });

  const yaw = root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
  for (const leg of legs) {
    const s = leg.side;
    const span = (.34+.074*run-.062*load-.06*descent-.14*limp) * (cautious ? .69 : 1);
    const reach = s * (.09*(1-hiker.stride)*(1-air) + span*swing + .245*air);
    const step = Math.max(0,-s*Math.sin(phase)) * stride;
    const lateral = s*.168 + body.position.x/body.scale.y;
    const x = root.position.x + (sin*reach + cos*lateral)*body.scale.y;
    const z = root.position.z + (cos*reach - sin*lateral)*body.scale.y;
    const terrain = hiker.flatGround ? 0 : clamp(((hiker.surface || groundY)(x,z) - root.position.y)/body.scale.y,-.19,.25);
    const lift = step*(.16 + .17*climb + .096*run);
    const height = (.906 + hipOffset - terrain - lift)*(1-air) + (.65 - s*.067)*air;
    const pitch = hiker.flatGround ? 0 : ((hiker.surface || groundY)(x+sin*.16,z+cos*.16) - (hiker.surface || groundY)(x-sin*.16,z-cos*.16))/.32;
    leg.hip.rotation.z = s*.044;
    stepLeg(leg, reach, height, (clamp(-pitch,-.49,.49) + step*.32)*(1-air) + air*(.25-.18*s));
  }
  for (const arm of arms) {
    const s = arm.side;
    const drive = s*(.18*(1-stride) + swing);
    const pole = hiker.hasPoles !== false && cm < 0.35 && !(s > 0 && waveMix > 0.25);
    arm.stick.visible = pole;
    if (s > 0 && waveMix > 0.02) {
      const wag = Math.sin((hiker.waveLeft || 0) * 14) * .28 * waveMix;
      arm.shoulder.rotation.z = (.15 + .75 * waveMix + wag) * s;
      arm.shoulder.rotation.x = -2.35 * waveMix - upper.rotation.x * (1 - waveMix);
      arm.elbow.rotation.x = -.35 * waveMix;
    } else if (cm > 0.05) {
      const work = Math.sin(wind * 2.4 + s) * .09 * cm;
      arm.shoulder.rotation.z = (.12 - .08 * cm) * s;
      arm.shoulder.rotation.x = -.78 * cm + work - upper.rotation.x * .35;
      arm.elbow.rotation.x = -.62 * cm - work * .6;
    } else {
      arm.shoulder.rotation.z = (.15 + (hiker.imbalance||0)*.86 + air*.46 + dip + shiverWave*.04)*s;
      arm.shoulder.rotation.x = (pole ? .22 : .08) + drive*(cautious ? .26 : .41) - upper.rotation.x - air*.26;
      arm.elbow.rotation.x = (pole ? -.91 : -.24) + drive*.15 - stride*(.07 + run*.37) - air*.2;
      if (pole) plantPole(arm,hiker,drive,Math.max(0,s*Math.sin(phase))*stride*.14 + air*.65);
    }
  }
}

export function showBubble(hiker, text) {
  if (hiker.bubble) {
    hiker.root.remove(hiker.bubble.sprite);
    disposeSprite(hiker.bubble.sprite);
  }
  const sprite = makeTextSprite({
    text, color: '#ffffff', bg: 'rgba(20,30,44,0.85)', border: hiker.color,
    width: 640, height: 88, font: '500 40px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.56,
  });
  sprite.position.y = hiker.downed ? BUBBLE_Y_DOWNED : BUBBLE_Y;
  hiker.root.add(sprite);
  hiker.bubble = { sprite, age: 0 };
}
