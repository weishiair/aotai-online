// Scene pace is intentionally faster than a literal human-scale walk. Keep
// the visible cycle readable in every mode while still responding to speed.
export const GAIT_STRIDE = 4.08;
export function gaitRate(speed) {
  const n = Math.max(0, Number(speed) || 0);
  return n > .04 ? Math.min(12.2, Math.max(1.9, n * 1.22 + 1.7)) : 0;
}

// Natural support times before accounting for accelerated scene travel.
export const STANCE_WALK = 0.58;
export const STANCE_RUN = 0.42;
export const NATURAL_CADENCE_CAP = 12.5; // rad/s ≈ 239 steps/min
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const smooth = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

export function stanceFraction(runMix = 0) {
  return STANCE_WALK + (STANCE_RUN - STANCE_WALK) * clamp(Number(runMix) || 0, 0, 1);
}

// Comfortable skeletal reach span (local body units). Walking 0.36→0.44,
// running/roam 0.46→0.50; exhausted steps stay short and heavy.
export function gaitSpan(speed, { runMix = 0, exhausted = false, cautious = false } = {}) {
  const n = Math.max(0, Number(speed) || 0);
  const walk = 0.36 + 0.08 * smooth(Math.min(1, n / 3.6));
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

export function gaitPhaseRate(speed, span, stance, scale = 0.3924, cap = NATURAL_CADENCE_CAP) {
  const n = Math.max(0, Number(speed) || 0);
  if (n <= 0.04) return 0;
  const exact = (n / gaitStrideLength(span, stance, scale)) * Math.PI * 2;
  return Math.min(cap, exact);
}

// At accelerated scene speeds, start retracting the leg before touchdown
// and finish extending it after push-off. Only the planted arc is locked.
export function gaitContact(speed, span, stance, scale) {
  const plantSpan = span * (1 - .7 * smooth((speed - 1) / 10));
  const limit = gaitGroundLimit(plantSpan, stance, scale);
  return { plantSpan, stance: speed > limit ? stance * limit / speed : stance };
}

// Profile for one leg at a given phase. side > 0 is the near leg (u = phase),
// side < 0 is offset by half a cycle. `lift` is 0..1 in swing, `reach` is the
// sagittal ankle target in local units (+ forward).
export function gaitLegProfile(phase, side, span, stance, plantSpan = span, phaseStep = 0) {
  const tau = Math.PI * 2;
  let u = (phase / tau + (side > 0 ? 0 : 0.5)) % 1;
  if (u < 0) u += 1;
  const st = clamp(stance, 1e-6, 0.75);
  // A whole contact may fall between frames in roam mode. Sample it once
  // beneath the hip without advancing the step clock or extending the lock.
  if (u < st || u < phaseStep / tau) {
    const t = u < st ? u / st : .5;
    return { u, stance: true, contact: t < 0.12, reach: plantSpan * (1 - 2 * t), lift: 0, swing: 0, phaseT: t };
  }
  const t = (u - st) / (1 - st);
  // Keep the legs in opposition through a short contact. The trailing
  // boot rolls off low, clears the ground, then comes down heel first.
  const edge = Math.max(0, (.5 - st) / 2);
  const s = smooth((u - st - edge) / (1 - st - 2 * edge));
  const extension = edge ? smooth(Math.min(u - st, 1 - u) / edge) : 1;
  const reach = plantSpan + (span - plantSpan) * extension;
  return {
    u, stance: false, contact: false,
    reach: (2 * s - 1) * reach,
    lift: .42 * Math.sin(Math.PI * t) + .58 * Math.sin(Math.PI * s),
    swing: s, phaseT: t,
  };
}
