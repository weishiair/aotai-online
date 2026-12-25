import { MOBILITY, canRush, roughFooting } from './mobility.js';
import { DESCENT_START, DESCENT_END, RIDGE_START, RIDGE_END, LIMIT_X, LIMIT_Z, branchPaceFactor } from './mountain.js';
import { project } from './progress.js';
import { modes } from './supplies.js';

export function gradient(h, x, z) {
  const gx = (h(x + 1.5, z) - h(x - 1.5, z)) / 3,
    gz = (h(x, z + 1.5) - h(x, z - 1.5)) / 3;
  return { gx, gz, grade: Math.hypot(gx, gz) };
}
export const footing = () => ({
  danger: 0,
  sliding: false,
  slideLeft: 0,
  brace: 0,
  impact: 0,
  fallLeft: 0,
  fallYaw: 0,
  critical: false,
  riskCause: '',
  takeoff: 0,
  crossing: false,
  recover: 0,
  grounded: true,
  vy: 0,
  sprinting: false,
  lastSlope: 0,
  speed: 0,
});
export function slopeFactor(slope, mode = 'roam') {
  if (slope < 0)
    return mode === 'roam'
      ? 1.05
      : Math.max(0.64, 1 + Math.min(0.06, -slope * 0.3) + Math.min(0, slope + 0.35) * 0.48);
  return Math.max(mode === 'roam' ? 0.65 : 0.48, 1 - Math.max(0, slope - 0.08) * 0.65);
}
export function pace(a, storm) {
  if (a.v13 && a.derived) {
    const d = a.derived;
    const conditions =
      (1 - storm * 0.16) *
      [1, 0.88, 0.73, 0.55][a.tempStage || 0] *
      (a.stamina < 20 ? 0.85 + a.stamina * 0.0075 : 1) *
      (a.needs?.hydration < 25 ? 0.9 : 1);
    const mobility = (a.restrictions?.paceMul ?? 1) * (a.assisted && !a.restrictions ? 0.82 : 1);
    const floor = a.mode === 'extreme' ? 0.45 : 0.58;
    return (
      d.pace * d.tier.speedMul *
      (a.steady ? 0.68 : a.sprinting ? MOBILITY[a.mode].boost : 1) *
      Math.max(floor, conditions * mobility)
    );
  }
  const conditions =
    (1 - storm * 0.16) *
    [1, 0.88, 0.73, 0.55][a.tempStage] *
    (1 - a.fatigue * 0.0028) *
    (a.mode !== 'roam' && a.stamina < 20 ? 0.76 + a.stamina * 0.012 : 1);
  // Keep the cost of deliberate footing separate from stacked weather effects.
  const mobility = a.assisted ? 0.8 : a.injury ? 0.62 : 1;
  const floor = a.mode === 'extreme' ? 0.36 : 0.52;
  return (
    modes[a.mode].pace *
    a.loadout.speedMul *
    (a.steady ? 0.68 : a.sprinting ? 1.45 : 1) *
    Math.max(floor, conditions * mobility)
  );
}
// A slip allows one last brace. A fall locks steering until the hiker stands up.
export const FALL_SECONDS = 2.5;
export const criticalThreshold = (mode) => (mode === 'extreme' ? 1.94 : 2.32);
function fall(a, severity, gx, gz) {
  const extreme = a.mode === 'extreme';
  a.impact = severity;
  a.critical = severity >= criticalThreshold(a.mode);
  a.fallYaw = Math.atan2(-gx, -gz);
  a.fallLeft = FALL_SECONDS;
  a.sprinting = false;
  a.sliding = false;
  a.danger = 0;
  a.slideLeft = 0;
  a.stamina = Math.max(0, a.stamina - (extreme ? 36 : 24));
  if (severity >= (extreme ? 1.32 : 1.55)) a.injury = extreme ? 20 : 12;
}

function crossingRisk(a, grade, cross, slope, grip, storm, ridge, sheltered) {
  // Normalise risk to a steep hillside (rise/run .42, about 23 degrees).
  grade *= 2.4;
  cross *= 2.4;
  slope *= 2.4;
  const downhill = Math.max(0, -slope);
  const terrain = Math.min(3, grade + cross * 0.16 + downhill * 0.25);
  const wind = storm * (ridge ? 1.06 : sheltered ? 0.21 : 0.61);
  const strain =
    Math.max(0, 1 - a.stamina / 30) * 0.31 +
    Math.max(0, a.fatigue - 55) * 0.004 +
    a.wet * 0.13 +
    a.tempStage * 0.11;
  const hazard =
    terrain * (0.26 + grip * 0.53) +
    Math.min(0.18, downhill * 0.075) +
    Math.min(1, grade) * (wind + strain + (a.sprinting ? 0.62 : 0) + (a.injury ? 0.18 : 0));
  if (!a.sliding && !a.fallLeft && !a.danger) {
    a.riskCause =
      grip > 0.4
        ? '离路陡坡'
        : wind > 0.8
          ? '山脊强风'
          : a.stamina < 20
            ? '体力不支'
            : downhill > 1
              ? '陡坡下行'
              : cross > 1
                ? '横切陡坡'
                : '坡面不稳';
  }
  // On a dry trail, ordinary steps can use the beaten path. Sprinting,
  // leaving the trail or entering a full storm removes this advantage.
  const foothold = a.sprinting ? 1 : 1 - 0.2 * (1 - grip) * (1 - storm);
  const v13Gear = a.v13 && a.derived
    ? (a.derived.imbalanceMul || 1) * (a.derived.gripMul || 1) * (a.hazardEffects?.imbalanceMul || 1) * (a.hazardEffects?.gripMul || 1) * (a.shoeGripMul ? 2 - a.shoeGripMul : 1)
    : 1;
  return (
    hazard *
    foothold *
    (a.tool === 'poles' ? 0.86 : 1) *
    (a.assisted ? 0.66 : 1) *
    (a.loadout.speedMul < 1 ? 1.09 : 1) *
    (a.steady ? 0.33 : 1) *
    v13Gear
  );
}

function ropeCanSave(a) {
  if (!a.v13 || !a.ropePartnerStable || (a.ropeSaveCooldown || 0) > 0) return false;
  a.ropeSaveCooldown = 10;
  a.ropePartnerStable = false;
  a.ropeSavedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  a.ropeSavedCount = (a.ropeSavedCount || 0) + 1;
  return true;
}

// Both height queries use the same triangles as the terrain underfoot.
export function move(a, input, dt, h, surface, storm, collision) {
  const p = a.pos,
    { x, z } = p,
    len = Math.hypot(input.x, input.z);
  const challenging = a.mode !== 'roam' && !a.finished;
  const u = input.x / (len || 1),
    v = input.z / (len || 1);
  const trail = project(p, null, true),
    { gx, gz, grade } = gradient(h, x, z);
  const slope = len ? (h(x + u * 3, z + v * 3) - h(x, z)) / 3 : 0;
  a.lastSlope = slope;
  a.sprinting = !!(
    !a.fallLeft &&
    !a.injury &&
    len &&
    input.sprint &&
    !a.steady &&
    !a.lock &&
    !a.assisted &&
    (a.restrictions?.canSprint !== false) &&
    !a.carryingId &&
    (!a.v13 || !challenging || (a.grounded && !a.crossing && !a.sliding &&
      a.stamina >= MOBILITY[a.mode].stop && canRush(a.mode,grade,trail))) &&
    a.stamina > 0
  );
  const edge = Math.max(0, Math.min(1, (trail.dist - 0.55) / 3.65));
  const grip = edge * edge * (3 - 2 * edge);
  const cross = Math.abs(gx * v - gz * u);
  const ridge = !trail.branch && trail.s > RIDGE_START && trail.s < RIDGE_END;
  const loose = !trail.branch && trail.s > DESCENT_START + 12 && trail.s < DESCENT_END - 25 && trail.dist < 24;
  const downhillRisk = loose && challenging && slope < -.07 && !a.steady ?
    .28 + Math.max(0, a.fatigue - 55) * .009 + (a.sprinting ? .62 : 0) +
    (a.derived?.massG > 16000 ? .21 : 0) + (a.injury ? .18 : 0) : 0;
  const stress = challenging
    ? downhillRisk + crossingRisk(
        a,
        grade,
        cross,
        slope,
        grip,
        storm,
        ridge && trail.dist < 3,
        trail.branch && trail.dist < 3,
      )
    : (Math.min(4, grade * 0.72 + cross * 0.48) + storm * (ridge ? 1.05 : 0.52)) *
      (0.18 + grip * 0.82) *
      (a.sprinting ? 1.75 : a.steady ? 0.37 : 1) *
      (a.tool === 'poles' ? 0.78 : 1) *
      (a.assisted ? 0.6 : 1) *
      (a.loadout.speedMul < 1 ? 1.1 : 1);
  if (downhillRisk > .3) a.riskCause = '碎石短坡 · 稳步或停下';
  a.recover = Math.max(0, a.recover - dt);
  if (a.grounded && !a.sliding && !a.fallLeft) {
    const threshold = !challenging ? 1.32 : a.mode === 'extreme' ? 1.02 : 1.2;
    const risk = len && !a.recover ? stress - threshold : -1;
    a.danger = Math.max(
      0,
      a.danger +
        dt *
          (risk > 0
            ? Math.min(0.92, challenging ? 0.25 + risk : risk) * Math.min(1, len)
            : -(a.steady ? 2.6 : 1.2)),
    );
    if (a.danger >= 1) {
      if (ropeCanSave(a)) {
        a.danger = 0;
      } else {
        a.sliding = true;
        a.slideLeft = challenging ? 0.85 : 0.58;
        a.impact = stress;
        a.brace = 0;
        a.danger = 1;
      }
    }
  }
  const locked = a.fallLeft > 0 || (challenging && a.sliding);
  const rough = challenging && a.v13 && !trail.branch && roughFooting(trail);
  const terrainPace = slopeFactor(slope, a.mode) * branchPaceFactor(trail.branchId, a.mode) *
    (rough ? (a.mode === 'extreme' ? .82 : .89) : 1);
  const speed = locked
    ? 0
    : pace(a, storm) * (a.steady ? 1 : a.hazardEffects?.paceMul ?? 1) * terrainPace * Math.min(1, len) * (a.grounded ? 1 : 0.75);
  p.x += u * speed * dt;
  p.z += v * speed * dt;
  // Predict the same crosswind response between room snapshots. Bracing
  // or stopping suppresses drift immediately, including the previous sample.
  if (speed > 0 && !a.steady && a.hazardEffects) {
    p.x += (a.hazardEffects.driftX || 0) * dt;
    p.z += (a.hazardEffects.driftZ || 0) * dt;
  }
  if (a.fallLeft > 0) {
    const roll = Math.max(0, 1 - (FALL_SECONDS - a.fallLeft) / 0.85);
    const travel = roll * Math.min(6, grade * 2.5) * dt;
    p.x -= (gx / (grade || 1)) * travel;
    p.z -= (gz / (grade || 1)) * travel;
    a.fallLeft = Math.max(0, a.fallLeft - dt);
    if (a.critical && a.fallLeft < FALL_SECONDS - 0.85) a.fallLeft = 0;
    if (!a.fallLeft) a.recover = 3;
  } else if (a.sliding && challenging) {
    const braking = a.steady || len < 0.15;
    a.brace = braking ? a.brace + dt : 0;
    const travel = Math.min(4.2, grade * 1.65) * (braking ? 0.16 : 1) * dt;
    p.x -= (gx / (grade || 1)) * travel;
    p.z -= (gz / (grade || 1)) * travel;
    a.slideLeft -= dt;
    if (a.brace >= 0.2) {
      a.sliding = false;
      a.slideLeft = a.danger = 0;
      a.recover = 1.7;
    } else if (a.slideLeft <= 0) {
      if (!ropeCanSave(a)) fall(a, a.impact, gx, gz);
      else { a.sliding = false; a.slideLeft = a.danger = 0; a.recover = 1.7; }
    }
  } else if (a.sliding) {
    const slide = (Math.min(5.6, grade * 2.2) * (a.steady ? 0.3 : 1) * a.slideLeft) / 0.58;
    p.x -= (gx / (grade || 1)) * slide * dt;
    p.z -= (gz / (grade || 1)) * slide * dt;
    if ((a.slideLeft -= dt) <= 0) {
      a.sliding = false;
      a.recover = 1.7;
      a.danger = 0;
    }
  }
  p.x = Math.max(-LIMIT_X, Math.min(LIMIT_X, p.x));
  p.z = Math.max(-LIMIT_Z, Math.min(LIMIT_Z, p.z));
  const y = collision ? collision.resolve(a, x, z) : surface(p.x, p.z);
  if (collision && a.grounded && p.y - y > .45 && p.y > surface(x, z) + .04) {
    a.takeoff = p.y;
    a.grounded = false;
    a.vy = 0;
  }
  a.speed = Math.hypot(p.x - x, p.z - z) / dt;
  if (a.v13) {
    // v1.3 体力由 needs.js 按 simSec 固定步积分（含负重 tier.moveCostMul 与坡度/疾跑），此处不重复扣减或恢复。
    if (!a.grounded) {
      // 跨越使用短弧线。按解析位移积分，30/60/90 帧拥有相同的起落高度。
      if (a.crossing) {
        p.y += (a.vy - 8 * dt) * dt;
        a.vy -= 16 * dt;
      } else {
        a.vy -= 32 * dt;
        p.y += a.vy * dt;
      }
      if (p.y <= y) {
        p.y = y; a.grounded = true; a.crossing = false;
        if (challenging) {
          const drop = a.takeoff - y;
          if (drop > 2.2) { if (!ropeCanSave(a)) fall(a, 1.1 + (drop - 2.2) * 0.32, gx, gz); }
          else a.danger = Math.min(0.9, a.danger + Math.max(0, stress - 0.8) * 0.45);
        }
        a.vy = 0;
      }
    } else {
      p.y = y;
      if (a.mode === 'roam' && input.jump && a.restrictions?.canJump !== false && !locked && !a.injury && !a.lock && a.stamina >= 8 && !a.danger && !a.sliding && !a.recover) {
        a.takeoff = y; a.grounded = false; a.vy = 9.5;
      }
    }
    return trail;
  }
  const cap = 100 - a.fatigue * 0.46;
  const rate = a.fallLeft
    ? 0
    : a.sliding
      ? -10
      : a.sprinting
        ? -13 * (1 + storm * 1.1)
        : len && slope > 0.35
          ? -(challenging ? (a.steady ? 0.65 : 1.45) : 2.5) * slope
          : (len ? 9 * (1 - storm * 0.4) : 16) *
            [1, 0.6, 0.35, 0.2][a.tempStage] *
            (a.buddyName ? 1.2 : 1) *
            (a.camp ? 2 : 1);
  a.stamina = Math.max(0, Math.min(cap, a.stamina + rate * dt));
  if (a.stamina <= 0) a.lock = true;
  if (a.stamina > 15) a.lock = false;
  if (!a.grounded) {
    a.vy -= 32 * dt;
    p.y += a.vy * dt;
    if (p.y <= y) {
      p.y = y;
      a.grounded = true;
      if (challenging) {
        const drop = a.takeoff - y;
        if (drop > 2.2) { if (!ropeCanSave(a)) fall(a, 1.1 + (drop - 2.2) * 0.32, gx, gz); }
        else a.danger = Math.min(0.9, a.danger + Math.max(0, stress - 0.8) * 0.45);
      }
      a.vy = 0;
    }
  } else {
    p.y = y;
    if (
      input.jump &&
      (a.restrictions?.canJump !== false) &&
      !locked &&
      !a.injury &&
      !a.lock &&
      a.stamina >= 8 &&
      !a.danger &&
      !a.sliding &&
      !a.recover
    ) {
      a.takeoff = y;
      a.grounded = false;
      a.vy = 9.5;
      a.stamina -= 8;
    }
  }
  return trail;
}
