import { MOBILITY, canRush, roughFooting } from './mobility.js';
import { WAYPOINTS, ALT_SCALE, DESCENT_START, DESCENT_END, RIDGE_START, RIDGE_END, LIMIT_X, LIMIT_Z, branchPaceFactor } from './mountain.js';
import { project } from './progress.js';
import { modes } from './supplies.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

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
  trailFactor: null,
  tumbling: false,
  tumbleVx: 0,
  tumbleVz: 0,
  tumbleDist: 0,
  tumbleDrop: 0,
  tumblePeakSpeed: 0,
  tumbleTime: 0,
  tumbleBounce: 0,
  fallSettled: false,
  fallSettleSeverity: 0,
  fallId: 0,
  exhausted: false,
});
export function slopeFactor(slope, mode = 'roam') {
  if (slope < 0)
    return mode === 'roam'
      ? 1.05
      : Math.max(0.64, 1 + Math.min(0.06, -slope * 0.3) + Math.min(0, slope + 0.35) * 0.48);
  return Math.max(mode === 'roam' ? 0.65 : 0.48, 1 - Math.max(0, slope - 0.08) * 0.65);
}
// 只平滑地形倍率，松键、稳步、受伤和跌倒仍立即生效。
export function trekTerrainFactor(trail, grade, slope, rough) {
  let near = Infinity;
  for (const w of WAYPOINTS) near = Math.min(near, Math.abs(w.s - trail.s));
  const open = rough ? 0 : clamp((near * ALT_SCALE - 40) / 40, 0, 1);
  const steep = clamp(Math.max((grade - .28) / .14, (Math.abs(slope) - .21) / .14), 0, 1);
  const stride = 1 - .6 * Math.min(.5, Math.abs(slope));
  return (.4 + open * (.6 - .4 * steep)) * stride;
}

const lowSmooth = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
// Split the low stamina/energy slowdown across restrictions() and pace() so
// their product smoothly reaches ~0.55 at zero instead of stacking to 0.30.
const lowPenalty = (v) => {
  const root = Math.sqrt(0.55);
  return root + (1 - root) * lowSmooth(clamp((Number(v) || 0) / 20, 0, 1));
};
export const LOCK_PACE = { roam: 0.45, trek: 0.26, extreme: 0.22 };
export function pace(a, storm) {
  if (a.v13 && a.derived) {
    const d = a.derived;
    const locked = !!a.lock;
    const stamina = a.stamina ?? a.needs?.stamina ?? 100;
    const energy = a.needs?.energy ?? 100;
    const low = locked ? 1 : lowPenalty(Math.min(stamina, energy));
    const conditions =
      (1 - storm * 0.16) *
      [1, 0.88, 0.73, 0.55][a.tempStage || 0] *
      low *
      (a.needs?.hydration < 25 ? 0.9 : 1);
    const mobility = (a.restrictions?.paceMul ?? 1) * (a.assisted && !a.restrictions ? 0.82 : 1);
    const untreatedFracture = (a.injuries || []).some((i) => i.type === 'fracture' && !i.treated) ||
      (!a.injuries && a.injury === 1 && a.fracture);
    const floor = locked || untreatedFracture ? 0.18 : a.mode === 'extreme' ? 0.45 : 0.58;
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
    (a.mode !== 'roam' && a.stamina < 20 ? 0.76 + a.stamina * 0.012 : 1) *
    (a.lock ? 0.55 : 1);
  // Keep the cost of deliberate footing separate from stacked weather effects.
  const mobility = a.assisted ? 0.8 : a.injury ? 0.62 : 1;
  const floor = a.lock ? 0.18 : a.mode === 'extreme' ? 0.36 : 0.52;
  return (
    modes[a.mode].pace *
    a.loadout.speedMul *
    (a.steady ? 0.68 : a.sprinting ? 1.45 : 1) *
    Math.max(floor, conditions * mobility)
  );
}
// A slip allows one last brace. A fall locks steering until the hiker stands up.
export const BALANCE_WARNING = 0.12;
export const SLIP_WINDOW_SECONDS = 2;
export const BRACE_SECONDS = 0.2;
const DOWNHILL_SLIDE_SECONDS = 0.85;
export const FALL_SECONDS = 2.5;
export const STANDUP_SECONDS = 1.0;
export const ROLL_MAX_SECONDS = 6.5;
export const criticalThreshold = (mode) => (mode === 'extreme' ? 1.94 : 2.32);
export const fallThresholds = (mode) => (
  mode === 'extreme'
    ? { moderate: 1.35, severe: 1.7, critical: criticalThreshold(mode) }
    : { moderate: 1.5, severe: 2.1, critical: criticalThreshold(mode) }
);
const ROLL_GRAVITY = 10;
const ROLL_FRICTION = 4.4;
const ROLL_DRAG = 0.6;
const ROLL_STOP_SPEED = 0.26;
const ROLL_MIN_TIME = 0.35;

function fall(a, severity, gx, gz, vx = 0, vz = 0) {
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
  a.tumbling = true;
  a.tumbleVx = Number.isFinite(vx) ? vx : 0;
  a.tumbleVz = Number.isFinite(vz) ? vz : 0;
  a.tumbleDist = 0;
  a.tumbleDrop = 0;
  a.tumblePeakSpeed = Math.hypot(a.tumbleVx, a.tumbleVz);
  a.tumbleTime = 0;
  a.tumbleBounce = 0;
  a.tumbleStartY = a.pos?.y ?? 0;
  a.fallSettled = false;
  a.fallSettleSeverity = 0;
  a.fallId = (a.fallId || 0) + 1;
}

function settleFall(a) {
  const initial = Number.isFinite(a.impact) ? a.impact : 1.2;
  const dist = a.tumbleDist || 0;
  const drop = a.tumbleDrop || 0;
  const peak = a.tumblePeakSpeed || 0;
  // Distance, vertical drop and peak speed all add to the initial hit, while
  // short low-speed falls stay close to their initial severity.
  const extra = 0.015 * dist + 0.045 * drop + 0.035 * Math.max(0, peak - 1.2);
  const final = Math.max(initial, initial + extra);
  a.impact = final;
  a.critical = final >= criticalThreshold(a.mode);
  a.fallSettleSeverity = final;
  a.fallSettled = true;
  a.tumbling = false;
  a.tumbleVx = 0;
  a.tumbleVz = 0;
  const extreme = a.mode === 'extreme';
  if (final >= (extreme ? 1.32 : 1.55)) a.injury = Math.max(a.injury || 0, extreme ? 20 : 12);
  a.fallLeft = STANDUP_SECONDS;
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
  const hasDerived = !!(a.v13 && a.derived);
  const v13Gear = hasDerived
    ? (a.derived.imbalanceMul || 1) * (a.hazardEffects?.imbalanceMul || 1) * (a.shoeGripMul ? 2 - a.shoeGripMul : 1)
    : 1;
  return (
    hazard *
    foothold *
    (hasDerived ? 1 : a.tool === 'poles' ? 0.86 : 1) *
    (a.assisted ? 0.66 : 1) *
    (hasDerived ? 1 : a.loadout.speedMul < 1 ? 1.09 : 1) *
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
    !a.tumbling &&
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
  const steepDown = Math.max(0, -slope - 0.18);
  const fastDown = a.sprinting || a.fatigue > 55 || (a.wet || 0) > 0.25 || (a.derived?.massG ?? 0) > 16000 ||
    a.injury || (a.loadout?.speedMul ?? 1) < 1 || a.stamina < 30;
  const downhillRisk = challenging && !a.steady && slope < -.07 ? (
    (loose ? .28 + Math.max(0, a.fatigue - 55) * .009 + (a.sprinting ? .62 : 0) +
      (a.derived?.massG > 16000 ? .21 : 0) + (a.injury ? .18 : 0) : 0) +
    (steepDown > 0 && fastDown ? steepDown * (a.sprinting ? 2.6 : 1.8) *
      (1 + Math.max(0, a.fatigue - 55) * .008 + (a.wet || 0) * .5 +
        ((a.derived?.massG ?? 0) > 16000 ? .22 : 0) + (a.injury ? .15 : 0)) : 0)
  ) : 0;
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
  if (downhillRisk > .3) a.riskCause = steepDown > 0 ? '陡坡下行 · 稳步或停下' : '碎石短坡 · 稳步或停下';
  a.recover = Math.max(0, a.recover - dt);
  const wasSliding = a.sliding;
  if (a.grounded && !a.sliding && !a.fallLeft && !a.tumbling) {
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
        a.slideLeft = challenging ? SLIP_WINDOW_SECONDS : 0.58;
        a.impact = stress;
        a.brace = 0;
        a.danger = 1;
      }
    }
  }
  const locked = a.fallLeft > 0 || a.tumbling || (challenging && a.sliding);
  const rough = challenging && a.v13 && !trail.branch && roughFooting(trail);
  const terrainPace = slopeFactor(slope, a.mode) * branchPaceFactor(trail.branchId, a.mode) *
    (rough ? (a.mode === 'extreme' ? .82 : .89) : 1);
  let factor = 1;
  if (a.mode === 'trek' && a.v13) {
    const target = trekTerrainFactor(trail, grade, slope, rough);
    const last = a.trailFactor ?? target;
    factor = last + (target - last) * (1 - Math.exp(-dt * (target > last ? 2.5 : 6)));
    a.trailFactor = len && !locked ? factor : null;
  }
  const speed = locked
    ? 0
    : pace(a, storm) * (a.steady ? 1 : a.hazardEffects?.paceMul ?? 1) * terrainPace * factor * Math.min(1, len) * (a.grounded ? 1 : 0.75);
  p.x += u * speed * dt;
  p.z += v * speed * dt;
  // Predict the same crosswind response between room snapshots. Bracing
  // or stopping suppresses drift immediately, including the previous sample.
  if (speed > 0 && !a.steady && a.hazardEffects) {
    p.x += (a.hazardEffects.driftX || 0) * dt;
    p.z += (a.hazardEffects.driftZ || 0) * dt;
  }
  let fallActive = false;
  if (a.fallLeft > 0) {
    fallActive = true;
    if (a.tumbling) {
      const oldX = p.x, oldZ = p.z;
      const g = gradient(h, p.x, p.z);
      const gradeNow = g.grade;
      let vx = a.tumbleVx || 0, vz = a.tumbleVz || 0;
      const sp0 = Math.hypot(vx, vz);
      if (gradeNow > 0.015) {
        const sinA = gradeNow / Math.sqrt(1 + gradeNow * gradeNow);
        const downX = -g.gx / gradeNow, downZ = -g.gz / gradeNow;
        const gAcc = ROLL_GRAVITY * sinA;
        if (sp0 > 1e-4) {
          const fr = ROLL_FRICTION + ROLL_DRAG * sp0;
          vx += (downX * gAcc - (vx / sp0) * fr) * dt;
          vz += (downZ * gAcc - (vz / sp0) * fr) * dt;
        } else if (gAcc > ROLL_FRICTION) {
          vx += downX * (gAcc - ROLL_FRICTION) * dt;
          vz += downZ * (gAcc - ROLL_FRICTION) * dt;
        }
      } else if (sp0 > 1e-4) {
        const fr = ROLL_FRICTION + ROLL_DRAG * sp0;
        const ns = Math.max(0, sp0 - fr * dt);
        vx *= ns / sp0;
        vz *= ns / sp0;
      }
      p.x = Math.max(-LIMIT_X, Math.min(LIMIT_X, p.x + vx * dt));
      p.z = Math.max(-LIMIT_Z, Math.min(LIMIT_Z, p.z + vz * dt));
      let y = surface(p.x, p.z);
      let blocked = false;
      if (collision) {
        const intended = Math.hypot(vx, vz) * dt;
        y = collision.resolve(a, oldX, oldZ);
        const movedX = p.x - oldX, movedZ = p.z - oldZ;
        const moved = Math.hypot(movedX, movedZ);
        if (intended > 1e-4 && moved < intended * 0.45) {
          blocked = true;
          const nx = moved > 1e-4 ? movedX / moved : 0, nz = moved > 1e-4 ? movedZ / moved : 0;
          const vn = vx * nx + vz * nz;
          vx = (vx - 2 * vn * nx) * 0.28;
          vz = (vz - 2 * vn * nz) * 0.28;
          a.tumbleBounce = Math.min(1, (a.tumbleBounce || 0) + Math.min(1, sp0 * 0.35));
        }
      }
      const moved = Math.hypot(p.x - oldX, p.z - oldZ);
      const newSpeed = Math.hypot(vx, vz);
      a.tumbleVx = vx;
      a.tumbleVz = vz;
      a.tumbleTime = (a.tumbleTime || 0) + dt;
      a.tumbleDist = (a.tumbleDist || 0) + moved;
      a.tumbleDrop = Math.max(a.tumbleDrop || 0, (a.tumbleStartY ?? y) - y);
      a.tumblePeakSpeed = Math.max(a.tumblePeakSpeed || 0, newSpeed, sp0);
      p.y = y;
      a.grounded = true;
      a.vy = 0;
      a.crossing = false;
      a.fallLeft = Math.max(STANDUP_SECONDS, a.fallLeft - dt);
      const stopBySpeed = newSpeed < ROLL_STOP_SPEED && (a.tumbleTime || 0) >= ROLL_MIN_TIME;
      const stopByTime = (a.tumbleTime || 0) >= ROLL_MAX_SECONDS;
      const stopByRope = a.v13 && a.ropePartnerStable && (a.ropeSaveCooldown || 0) <= 0 && ropeCanSave(a);
      const stopByRock = blocked && newSpeed < 1.2;
      if (stopBySpeed || stopByTime || stopByRope || stopByRock) settleFall(a);
    } else {
      const y = collision ? collision.resolve(a, x, z) : surface(p.x, p.z);
      p.y = y;
      a.grounded = true;
      a.vy = 0;
      a.fallLeft = Math.max(0, a.fallLeft - dt);
      if (!a.fallLeft) { a.recover = 3; a.fallSettled = true; }
    }
  } else if (a.sliding && challenging) {
    const braking = a.steady || len < 0.15;
    a.brace = braking ? a.brace + dt : 0;
    // Plant the feet first. Only the last part of the warning moves downhill,
    // so the extra reaction time doesn't carry the player farther down the slope.
    if (wasSliding) a.slideLeft = Math.max(0, a.slideLeft - dt);
    if (a.slideLeft < DOWNHILL_SLIDE_SECONDS) {
      const travel = Math.min(4.2, grade * 1.65) * (braking ? 0.16 : 1) * dt;
      p.x -= (gx / (grade || 1)) * travel;
      p.z -= (gz / (grade || 1)) * travel;
    }
    // Accept braking through the last frame and let a continuous brace finish.
    if (a.brace >= BRACE_SECONDS) {
      a.sliding = false;
      a.slideLeft = a.danger = 0;
      a.recover = 1.7;
    } else if (a.slideLeft <= 0 && !braking) {
      const fvx = (p.x - x) / dt, fvz = (p.z - z) / dt;
      if (!ropeCanSave(a)) fall(a, a.impact, gx, gz, fvx, fvz);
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
  if (fallActive) {
    p.x = Math.max(-LIMIT_X, Math.min(LIMIT_X, p.x));
    p.z = Math.max(-LIMIT_Z, Math.min(LIMIT_Z, p.z));
    a.speed = Math.hypot(p.x - x, p.z - z) / dt;
    a.vx = (p.x - x) / dt;
    a.vz = (p.z - z) / dt;
    if (a.v13) return trail;
    const cap = 100 - a.fatigue * 0.46;
    const rate = a.fallLeft ? 0 : 16 * [1, 0.6, 0.35, 0.2][a.tempStage] * (a.buddyName ? 1.2 : 1) * (a.camp ? 2 : 1);
    a.stamina = Math.max(0, Math.min(cap, a.stamina + rate * dt));
    if (a.stamina <= 0) a.lock = true;
    if (a.stamina > 15) a.lock = false;
    return trail;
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
  a.vx = (p.x - x) / dt;
  a.vz = (p.z - z) / dt;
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
          if (drop > 2.2) { if (!ropeCanSave(a)) fall(a, 1.1 + (drop - 2.2) * 0.32, gx, gz, a.vx || 0, a.vz || 0); }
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
        if (drop > 2.2) { if (!ropeCanSave(a)) fall(a, 1.1 + (drop - 2.2) * 0.32, gx, gz, a.vx || 0, a.vz || 0); }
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
