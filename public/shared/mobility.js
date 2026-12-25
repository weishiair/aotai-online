import { byId, byScenicId, DESCENT_START, DESCENT_END } from './mountain.js';

// 生存模式的短时加速与跨越。速度为场景单位/秒，时间为模拟秒。
export const MOBILITY = {
  roam: { boost: 1.45, drain: 3.2, stop: 20, resume: 20 },
  trek: { boost: 1.25, drain: 6.4, stop: 24, resume: 40, jumpCost: 12, jumpSpeed: 3.05, cooldown: 1.25 },
  extreme: { boost: 1.17, drain: 8.6, stop: 30, resume: 48, jumpCost: 16, jumpSpeed: 2.76, cooldown: 1.75 },
};

export function roughFooting(trail) {
  if (trail.branch) return trail.branchId === 'wind';
  const s = trail.s;
  return (s >= byScenicId.rib2.s - 25 && s <= byScenicId.rib3.s + 65) ||
    Math.abs(s - byId.scree.s) <= 102 || Math.abs(s - byId.summit.s) <= 65 ||
    (s > DESCENT_START + 18 && s < DESCENT_END - 35);
}

export function canRush(mode, grade, trail) {
  return mode === 'roam' || (grade < (mode === 'extreme' ? .32 : .42) && !roughFooting(trail));
}

// 只使用房间的装备、天气和脚下坡度。跳跃请求不携带速度、消耗或时间。
export function crossingStep(p, grade, storm) {
  const rule = MOBILITY[p.mode];
  const effort = p.derived.tier.moveCostMul;
  const high = p.altitude?.level || 0;
  const cost = Math.ceil(rule.jumpCost * effort * (1 + grade*.6 + storm*.25 + high*.08));
  const speed = rule.jumpSpeed / Math.sqrt(effort) * (1 - .17*grade - .035*high);
  return { cost, speed, cooldown: rule.cooldown + (effort > 1 ? .25 : 0) };
}
