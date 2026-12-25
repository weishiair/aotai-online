// Scene pace is intentionally faster than a literal human-scale walk. Keep
// the visible cycle readable in every mode while still responding to speed.
export const GAIT_STRIDE = 4.08;
export function gaitRate(speed) {
  const n = Math.max(0, Number(speed) || 0);
  return n > .04 ? Math.min(12.2, Math.max(1.9, n * 1.22 + 1.7)) : 0;
}
