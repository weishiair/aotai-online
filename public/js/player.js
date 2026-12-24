// 行者、行走动画和扎营、失温状态。
import * as THREE from 'three';
import { tentFabric } from './fabric.js';
import { makeOutfit } from './outfit.js';
import { FALL_SECONDS } from '/shared/movement.js';
import { groundY } from './relief.js';
import { makeTextSprite } from './sprites.js';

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


const BUBBLE_Y = 4.55;
const BUBBLE_Y_DOWNED = 6.05;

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
  outfit.body.scale.setScalar(1.78/2.268);
  const tag = makeTextSprite({
    text: name, color: '#ffffff', bg: 'rgba(12,18,26,0.68)', border: color,
    width: 384, height: 84, font: '600 40px "PingFang SC", "Hiragino Sans GB", sans-serif', worldScale: 0.58,
  });
  tag.position.y = 2.81;
  root.add(tag);
  return {
    ...outfit, root, tag, name, color, loadout, phase: 0, stride: 0,
    windPhase: Math.random()*Math.PI*2, bubble: null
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
  const length = (hand.y - (hiker.flatGround ? 0 : (hiker.surface || groundY)(x,z)) - lift) / Math.cos(angle);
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
  body.position.set(0, hip * (1-down) + down*(.43 + Math.abs(pitch)*.24 + tuck*.28) - hip*Math.cos(angle), -hip*Math.sin(angle));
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
  const stride = hiker.stride;
  const run = clamp((speed-6.8)/2.9,0,1);
  if (moving && !airborne) hiker.phase += dt*clamp(speed*1.22+1.7,1.9,12.2);
  const phase = hiker.phase;
  const swing = Math.cos(phase)*stride;
  const limp = hiker.injured ? Math.max(0, swing) : 0;
  const descent = clamp(-slope, 0, 1.5);
  const gust = .28 + windMix*1.15 + stride*.5;
  hiker.windPhase += dt*(3 + gust*3);
  const wind = hiker.windPhase;
  const lean = hiker.loadout === 'heavy' ? .098 : .054;
  const climb = clamp(slope,0,.85);
  upper.rotation.x = damp(upper.rotation.x, lean + (hiker.fatigue||0)*.001 + stride*(.075 + climb*.24 + run*.075 - descent*.15) + windMix*.068, 9, dt);
  upper.rotation.y = .115 * swing;
  upper.rotation.z = (hiker.imbalance||0)*.28 + limp*.15 + .042 * Math.sin(phase) * stride;
  upper.position.y = 1.035 + (.008+(hiker.fatigue||0)*.00015)*Math.sin(wind*.64)+(hiker.wet||0)*.009*Math.sin(wind*5);
  body.position.x = -.034*Math.sin(phase)*stride;
  body.position.y = -.018 - limp*.08 - (hiker.sliding ? .22 : 0) - (.065+run*.022) * Math.abs(swing);
  bag.rotation.z = -.043*swing;
  bag.rotation.x = -.044+.026*Math.sin(2*phase)*stride;
  ribbon.forEach((seg,i) => {
    seg.rotation.z = (i ? -.06 : -.38 - gust*.23) + Math.cos(wind*.79-i*.65)*.145;
    seg.rotation.x = (i ? .065 : .58 + gust*.29) + Math.sin(wind-i*.91)*.19;
  });

  const yaw = root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
  for (const leg of legs) {
    const s = leg.side;
    const reach = s * ((.09 * (1-stride)) + (.345+.048*run-.06*descent-.14*limp)*swing);
    const step = Math.max(0,-s*Math.sin(phase)) * stride;
    const lateral = s*.168 + body.position.x;
    const x = root.position.x + (sin*reach + cos*lateral)*body.scale.y;
    const z = root.position.z + (cos*reach - sin*lateral)*body.scale.y;
    const terrain = hiker.flatGround ? 0 : clamp(((hiker.surface || groundY)(x,z) - root.position.y)/body.scale.y,-.19,.25);
    const lift = step*(.18 + .12*climb + .11*run);
    const height = airborne ? .69 + s*.085 : .906 + body.position.y - terrain - lift;
    const pitch = hiker.flatGround ? 0 : ((hiker.surface || groundY)(x+sin*.16,z+cos*.16) - (hiker.surface || groundY)(x-sin*.16,z-cos*.16))/.32;
    leg.hip.rotation.z = s*.044;
    stepLeg(leg, reach, height, airborne ? .35 : clamp(-pitch,-.49,.49)+step*.34);
  }
  for (const arm of arms) {
    const s = arm.side;
    const drive = s*(.18*(1-stride) + swing);
    arm.shoulder.rotation.z = (.176 + (hiker.imbalance||0)*.86)*s;
    arm.shoulder.rotation.x = .22 + drive*.42 - upper.rotation.x;
    arm.elbow.rotation.x = -.91 + drive*.17 - stride*(.07 + run*.25);
    plantPole(arm,hiker,drive,Math.max(0,s*Math.sin(phase))*stride*.14);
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
