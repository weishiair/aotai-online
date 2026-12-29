export const GAIT_STRIDE = 4.08;
export const STANCE_WALK = 0.58;
export const STANCE_RUN = 0.42;
export const NATURAL_CADENCE_CAP = 164 * Math.PI / 60;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const smooth = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

// 每次落脚推进 π。漫游的场景移速较快，只有主动加速才切到跑步节奏。
export function gaitRate(speed, runMix = 0) {
  if (!(speed > .04)) return 0;
  const walk = (78 + 36 * smooth(speed / 4.2)) * Math.PI / 60;
  return walk + (NATURAL_CADENCE_CAP - walk) * clamp(runMix, 0, 1);
}

export function stanceFraction(runMix = 0) {
  return STANCE_WALK + (STANCE_RUN - STANCE_WALK) * clamp(Number(runMix) || 0, 0, 1);
}

// Comfortable skeletal reach in local body units.
export function gaitSpan(speed, { runMix = 0, exhausted = false, cautious = false } = {}) {
  const n = Math.max(0, Number(speed) || 0);
  const walk = 0.36 + 0.045 * smooth(n / 3.6);
  const run = 0.46 + 0.04 * smooth(Math.min(1, Math.max(0, (n - 4.5) / 6)));
  let span = walk + (run - walk) * clamp(Number(runMix) || 0, 0, 1);
  if (exhausted) span = Math.min(span, 0.34 + 0.04 * smooth(Math.min(1, n / 2)));
  if (cautious) span *= 0.94;
  return clamp(span, 0.24, 0.50);
}

// World distance travelled per full two-step cycle when the planted foot
// sweeps linearly through its stance phase.
export function gaitStrideLength(span, stance, scale = 0.3924) {
  return (2 * span * scale) / Math.max(1e-6, stance);
}

// Largest speed that can be matched 1:1 without exceeding natural cadence.
export function gaitGroundLimit(span, stance, scale = 0.3924, cap = NATURAL_CADENCE_CAP) {
  return (cap / (Math.PI * 2)) * gaitStrideLength(span, stance, scale);
}

export function gaitPhaseRate(speed, span, stance, scale = 0.3924, cap = gaitRate(speed)) {
  const n = Math.max(0, Number(speed) || 0);
  if (n <= 0.04) return 0;
  const exact = (n / gaitStrideLength(span, stance, scale)) * Math.PI * 2;
  return Math.min(cap, exact);
}

// 路段提速时缩短着地时间，让脚在支撑期内能跟上实际位移。
// 极短接触会让落脚看不清，保留最少 9% 的周期。
export function trekStance(speed, run, span, scale, cap) {
  const preferred = STANCE_WALK + (.296 - STANCE_WALK) * run;
  const matched = span * scale * cap / (Math.PI * Math.max(.04, speed));
  return clamp(matched, .09, preferred);
}

// Profile for one leg at a given phase. side > 0 is the near leg (u = phase),
// side < 0 is offset by half a cycle. `lift` is 0..1 in swing, `reach` is the
// sagittal ankle target in local units (+ forward).
export function gaitLegProfile(phase, side, span, stance) {
  const tau = Math.PI * 2;
  let u = (phase / tau + (side > 0 ? 0 : 0.5)) % 1;
  if (u < 0) u += 1;
  const st = clamp(stance, 1e-6, 0.75);
  if (u < st) {
    const t = u / st;
    return { u, stance: true, contact: t < 0.12, reach: span * (1 - 2 * t), lift: 0, swing: 0, phaseT: t };
  }
  const t = (u - st) / (1 - st);
  // 回摆两端延续承重时的速度，蹬地和落脚时鞋子都在向后运动。
  const swing = smooth(t);
  // 短支撑时把蹬地切线限制在离地前后，防止回摆超出腿长。
  const tangent = (1 - st) / st;
  const edge = 2 * t - 1;
  const s = swing + t * (1 - t) * edge ** 3 * tangent /
    (1 + Math.max(0, tangent - 2.4) * 6 * t * (1 - t));
  return {
    u, stance: false, contact: false,
    reach: (2 * s - 1) * span,
    lift: Math.sin(Math.PI * t) ** 2,
    swing, phaseT: t,
  };
}
