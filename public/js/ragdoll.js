// Lightweight procedural ragdoll for falls and gravity rolls. It is driven by
// second-order spring-damper joints on the existing outfit bones, with no
// external physics dependency. All state lives on the hiker object.
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const TAU = Math.PI * 2;
const tmp = new THREE.Vector3();

function jointState(initial) {
  return { value: initial, velocity: 0 };
}
function springStep(j, target, dt, stiffness, damping, min, max) {
  const accel = (target - j.value) * stiffness - j.velocity * damping;
  j.velocity += accel * dt;
  j.value = clamp(j.value + j.velocity * dt, min, max);
  if (j.value === min || j.value === max) j.velocity *= 0.4;
  return j.value;
}
function freshState(hiker) {
  return {
    active: false,
    rolling: false,
    spin: 0,
    seed: (hiker.phase || 0) * 1.37 + 1.9,
    bounce: 0,
    bounceVel: 0,
    recover: 0,
    lastBounce: 0,
    prevX: hiker.root.position.x,
    prevY: hiker.root.position.y,
    prevZ: hiker.root.position.z,
    prevSpeed: 0,
    head: { x: jointState(0), z: jointState(0) },
    legs: hiker.legs.map((leg) => ({
      hipX: jointState(-0.2), hipZ: jointState(leg.side * 0.12),
      knee: jointState(0.4), ankle: jointState(-0.15),
    })),
    arms: hiker.arms.map((arm) => ({
      shoulderX: jointState(-0.2), shoulderZ: jointState(arm.side * 0.25),
      elbow: jointState(-0.8),
    })),
  };
}

export function resetRagdoll(hiker) {
  const st = hiker.ragdoll;
  if (!st) return;
  const { body, upper, headGroup } = hiker;
  body.rotation.set(0, 0, 0);
  body.position.set(0, 0, 0);
  if (headGroup) headGroup.rotation.set(0, 0, 0);
  if (upper) { upper.rotation.x = 0; upper.rotation.y = 0; upper.rotation.z = 0; }
  for (const arm of hiker.arms) {
    arm.stick.visible = true;
    arm.shoulder.rotation.set(0, 0, arm.side * 0.15);
    arm.elbow.rotation.x = -0.9;
  }
  for (const leg of hiker.legs) {
    leg.hip.rotation.set(0, 0, leg.side * 0.04);
    leg.knee.rotation.x = 0.1;
    leg.ankle.rotation.x = 0;
  }
  st.active = false;
  st.rolling = false;
  st.recover = 0;
  st.spin = 0;
  st.bounce = 0;
  st.bounceVel = 0;
  hiker.prone = false;
}

export function updateRagdoll(hiker, dt, { speed = 0, slope = 0, reducedMotion = false } = {}) {
  const st = hiker.ragdoll || (hiker.ragdoll = freshState(hiker));
  const { body, upper, headGroup, root } = hiker;
  const tumbling = hiker.tumbling !== false && hiker.tumbling !== undefined
    ? !!hiker.tumbling
    : (hiker.fallLeft || 0) > 0;
  const rm = reducedMotion ? 0.28 : 1;
  if (!st.active) {
    st.active = true;
    st.rolling = tumbling;
    st.recover = 0;
    st.prevX = root.position.x;
    st.prevY = root.position.y;
    st.prevZ = root.position.z;
    st.prevSpeed = speed;
  }
  for (const arm of hiker.arms) arm.stick.visible = false;
  const hip = 1.035 * body.scale.y;

  if (tumbling) {
    st.rolling = true;
    st.recover = 0;
    const sp = Math.max(0, speed, hiker.tumbleSpeed || 0);
    const velX = Number.isFinite(hiker.tumbleVx) ? hiker.tumbleVx : (root.position.x - st.prevX) / Math.max(dt, 1e-4);
    const velZ = Number.isFinite(hiker.tumbleVz) ? hiker.tumbleVz : (root.position.z - st.prevZ) / Math.max(dt, 1e-4);
    const tangential = Math.hypot(velX, velZ) || sp;
    const angSpeed = clamp((2.0 + tangential * 1.8) * rm, 0, 10);
    st.spin += angSpeed * dt;
    // Terrain/rock bounce impulse: surface height changes and collision flags
    // feed a vertical spring so the body lifts and settles naturally.
    const dy = root.position.y - st.prevY;
    if (dy > 0.015) st.bounceVel += Math.min(2.2, dy * 34) * rm;
    if ((hiker.tumbleBounce || 0) > st.lastBounce + 0.05) st.bounceVel += 1.6 * rm;
    st.lastBounce = hiker.tumbleBounce || 0;
    st.bounceVel += (-st.bounce * 42 - st.bounceVel * 11) * dt;
    st.bounce = clamp(st.bounce + st.bounceVel * dt, 0, 0.34);

    const pitch = st.spin * 0.92 + slope * 0.22;
    const roll = Math.sin(st.spin * 0.57 + st.seed) * (0.42 + Math.min(0.55, sp * 0.11)) * rm;
    const twist = Math.sin(st.spin * 0.37 + st.seed * 0.7) * 0.38 * rm;
    body.rotation.set(pitch, twist, roll);
    tmp.set(0, hip, 0).applyEuler(body.rotation);
    const targetHipY = body.scale.y * (0.46 + 0.05 * Math.abs(Math.sin(st.spin * 0.5))) + st.bounce;
    body.position.set(-tmp.x, targetHipY - tmp.y, -tmp.z);

    // Limbs and head flail from centrifugal force and impacts.
    const drive = clamp(sp / 4, 0.35, 1);
    for (let i = 0; i < hiker.legs.length; i++) {
      const leg = hiker.legs[i], js = st.legs[i], side = leg.side;
      const wave = Math.sin(st.spin * 1.15 + side * 1.35 + st.seed);
      const wave2 = Math.sin(st.spin * 1.55 + i * 2.1 + st.seed * 0.5);
      springStep(js.hipX, -0.55 + wave * 0.85 * drive, dt, 95, 9.5, -1.75, 0.65);
      springStep(js.hipZ, side * (0.18 + 0.32 * Math.abs(wave2)) * drive, dt, 80, 10, -0.5, 0.5);
      springStep(js.knee, 0.75 + (0.5 + 0.5 * wave2) * 1.25 * drive, dt, 110, 10.5, 0.05, 2.35);
      springStep(js.ankle, -0.1 + wave * 0.35, dt, 70, 11, -0.7, 0.65);
      leg.hip.rotation.set(js.hipX.value, 0, js.hipZ.value);
      leg.knee.rotation.x = js.knee.value;
      leg.ankle.rotation.x = js.ankle.value;
    }
    for (let i = 0; i < hiker.arms.length; i++) {
      const arm = hiker.arms[i], js = st.arms[i], side = arm.side;
      const wave = Math.sin(st.spin * 1.28 + side * 1.1 + st.seed * 1.3);
      const wave2 = Math.sin(st.spin * 1.7 + i * 1.9 + st.seed);
      springStep(js.shoulderX, -0.95 + wave * 1.0 * drive, dt, 85, 8.5, -2.5, 0.55);
      springStep(js.shoulderZ, side * (0.55 + 0.5 * wave2 * drive), dt, 75, 9, -1.45, 1.45);
      springStep(js.elbow, -0.85 + wave2 * 0.75 * drive, dt, 90, 10, -2.3, 0.05);
      arm.shoulder.rotation.set(js.shoulderX.value, 0, js.shoulderZ.value);
      arm.elbow.rotation.x = js.elbow.value;
    }
    springStep(st.head.x, 0.22 + Math.sin(st.spin * 1.45 + st.seed) * 0.32 * drive, dt, 80, 10, -0.55, 0.75);
    springStep(st.head.z, Math.sin(st.spin * 0.95 + st.seed * 0.4) * 0.28 * drive, dt, 75, 10, -0.5, 0.5);
    if (headGroup) headGroup.rotation.set(st.head.x.value, 0, st.head.z.value);
    if (upper) {
      upper.rotation.x = 0.08 + Math.sin(st.spin * 0.9) * 0.12 * rm;
      upper.rotation.y = 0;
      upper.rotation.z = Math.sin(st.spin * 0.7 + 1) * 0.1 * rm;
    }
    st.prevSpeed = sp;
  } else {
    // Push-up / stand-up blend: wrap accumulated roll turns first so the body
    // does not unwind multiple backwards flips, then rise smoothly all the way
    // to upright before animateHiker() takes over again.
    if (st.rolling) {
      const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
      body.rotation.set(wrap(body.rotation.x), wrap(body.rotation.y), wrap(body.rotation.z));
      st.rolling = false;
      st.recover = 0;
    }
    st.recover = Math.min(1, st.recover + dt / 0.95);
    const blend = st.recover;
    const stand = THREE.MathUtils.smoothstep(blend, 0.35, 1);
    const pushPitch = 0.95 * (1 - stand);
    const pushRoll = 0.08 * Math.sin(st.spin * 0.4) * (1 - stand);
    body.rotation.x = damp(body.rotation.x, pushPitch, 10, dt);
    body.rotation.y = damp(body.rotation.y, 0, 10, dt);
    body.rotation.z = damp(body.rotation.z, pushRoll, 10, dt);
    tmp.set(0, hip, 0).applyEuler(body.rotation);
    const targetHipY = hip * (0.48 + 0.52 * THREE.MathUtils.smoothstep(blend, 0, 1));
    body.position.x = damp(body.position.x, -tmp.x, 11, dt);
    body.position.y = damp(body.position.y, targetHipY - tmp.y, 11, dt);
    body.position.z = damp(body.position.z, -tmp.z, 11, dt);
    for (let i = 0; i < hiker.legs.length; i++) {
      const leg = hiker.legs[i], side = leg.side;
      leg.hip.rotation.x = damp(leg.hip.rotation.x, -0.55 * (1 - stand), 10, dt);
      leg.hip.rotation.z = damp(leg.hip.rotation.z, side * (0.2 - 0.156 * stand), 10, dt);
      leg.knee.rotation.x = damp(leg.knee.rotation.x, 1.35 - 1.25 * stand, 10, dt);
      leg.ankle.rotation.x = damp(leg.ankle.rotation.x, -0.2 * (1 - stand), 10, dt);
    }
    for (let i = 0; i < hiker.arms.length; i++) {
      const arm = hiker.arms[i], side = arm.side;
      arm.shoulder.rotation.x = damp(arm.shoulder.rotation.x, -0.95 * (1 - stand) + 0.15 * stand, 10, dt);
      arm.shoulder.rotation.z = damp(arm.shoulder.rotation.z, side * (0.34 - 0.19 * stand), 10, dt);
      arm.elbow.rotation.x = damp(arm.elbow.rotation.x, -1.25 + 0.35 * stand, 10, dt);
    }
    if (headGroup) {
      headGroup.rotation.x = damp(headGroup.rotation.x, -0.2 * (1 - stand), 10, dt);
      headGroup.rotation.z = damp(headGroup.rotation.z, 0, 10, dt);
    }
    if (upper) {
      upper.rotation.x = damp(upper.rotation.x, 0.18 * (1 - stand) + 0.06 * stand, 10, dt);
      upper.rotation.y = damp(upper.rotation.y, 0, 10, dt);
      upper.rotation.z = damp(upper.rotation.z, 0, 10, dt);
    }
  }
  st.prevX = root.position.x;
  st.prevY = root.position.y;
  st.prevZ = root.position.z;
  hiker.prone = true;
  return st;
}
