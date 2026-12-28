import { MathUtils, Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { showBubble, triggerHikerItemAction } from './player.js';

const gestures = {
  eat: 'eat',
  drink: 'drink',
  fillWater: 'fillWater',
  gift: 'gift',
  map: 'trailMap',
  look: 'photo',
  offer: 'gift',
};
const { damp, clamp, lerp } = MathUtils;
const coverShape = new SphereGeometry(1, 14, 10);
const coverFabric = new MeshStandardMaterial({ color: 0xe99924, roughness: 0.72 });

// 消息按房间时间去重。迟到的快照不重播已经结束的动作。
export function hikerCues(h, t, now, range) {
  if (t.cover && !h.rainCover) {
    h.rainCover = new Mesh(coverShape, coverFabric);
    h.rainCover.scale.set(0.35, 0.52, 0.22);
    h.rainCover.position.set(0, 0.04, -0.11);
    h.bag.add(h.rainCover);
  }
  if (h.rainCover) h.rainCover.visible = !!t.cover;
  const speech = t.speech;
  if (speech && speech.at !== h.lastSpeech && range < 10 && now - speech.at < 4) {
    h.lastSpeech = speech.at;
    if (speech.wave) h.waveLeft = 1.1;
    showBubble(h, speech.text);
    h.bubble.age = Math.max(0, now - speech.at);
  }
  if (h.bubble) h.bubble.sprite.visible = range < 10 && t.activity !== 'sleep';
  if (h.lastActivity !== t.since || h.lastGesture !== t.activity) {
    if (t.mv === 0 && h.stride > 0.35 && t.activity === 'fillWater') return;
    h.lastActivity = t.since;
    h.lastGesture = t.activity;
    if (gestures[t.activity] && now - t.since < 1.1) triggerHikerItemAction(h, gestures[t.activity]);
  }
  h.crouching = t.activity === 'pitch' || t.activity === 'shelter';
  h.exhausted = t.fatigue > 70;
}

// 叠加在现有脚底贴地和登山杖动画上，动作进入和退出都留出过渡时间。
export function hikerPose(h, t, dt, now) {
  const elapsed = now - t.since;
  const resting = t.activity === 'rest' || t.activity === 'home';
  const packing =
    ['pack', 'shelter', 'cover'].includes(t.activity) ||
    (t.activity === 'ask' && !t.look && Math.sin(elapsed * 1.2) > 0.5);
  h.sitting = damp(h.sitting || 0, resting ? 1 : 0, 4.3, dt);
  h.adjusting = damp(h.adjusting || 0, packing ? 1 : 0, 6, dt);
  h.reading = damp(h.reading || 0, t.activity === 'map' ? 1 : 0, 6, dt);
  let gaze = 0;
  if (Number.isFinite(t.look)) {
    const delta = t.look - h.root.rotation.y;
    gaze = clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), -0.85, 0.85);
  } else if (t.activity === 'look') gaze = 0.85 * Math.sin(elapsed * 1.3);
  else if (t.activity === 'map') gaze = 0.45 * Math.sin(elapsed * 2);
  const nod = t.nodAt == null ? 0 : Math.sin(Math.PI * clamp((now - t.nodAt) / 0.68, 0, 1));
  const pitch = t.steady && t.mv ? 0.19 : t.activity === 'look' ? -0.14 : 0;
  h.headGroup.rotation.y = damp(h.headGroup.rotation.y, gaze, 14, dt);
  h.headGroup.rotation.x = damp(
    h.headGroup.rotation.x,
    pitch + 0.36 * h.reading + 0.28 * nod + 0.21 * h.adjusting + 0.18 * h.sitting,
    14,
    dt,
  );
  const sit = h.sitting,
    adjust = h.adjusting;
  if (sit + adjust < 0.005) return;
  h.body.position.y -= 0.72 * h.body.scale.y * sit;
  h.upper.rotation.x = lerp(h.upper.rotation.x, 0.29, Math.max(sit, adjust));
  for (const leg of h.legs) {
    leg.hip.rotation.x = lerp(leg.hip.rotation.x, -1.39, sit);
    leg.knee.rotation.x = lerp(leg.knee.rotation.x, 1.13, sit);
    leg.ankle.rotation.x = lerp(leg.ankle.rotation.x, 0.26, sit);
  }
  for (const arm of h.arms) {
    if (sit + adjust > 0.25) arm.stick.visible = false;
    if (arm.side > 0 && h.waveLeft > 0) continue;
    const lift = 0.09 * Math.sin(elapsed * 4 + arm.side);
    arm.shoulder.rotation.x = lerp(arm.shoulder.rotation.x, -0.75, sit);
    arm.elbow.rotation.x = lerp(arm.elbow.rotation.x, -0.45, sit);
    arm.shoulder.rotation.x = lerp(arm.shoulder.rotation.x, -0.32 + lift, adjust);
    arm.elbow.rotation.x = lerp(arm.elbow.rotation.x, -2.28 + lift, adjust);
  }
}
