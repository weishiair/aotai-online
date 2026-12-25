// 路途危险：由房间种子、地形区域、模拟时间与事件 ID 驱动；客户端只做表现。
import { inHazard, nearHazard, windStrength } from './hazard-shape.js';
import { project } from './progress.js';
import { addInjury } from './needs.js';
import { HAZARD_REGIONS, HAZARD_BY_KIND, hazardPlan, hazardPhaseAt } from './sites.js';
export { hazardPlan, hazardPhaseAt } from './sites.js';

export const HAZARD_INFO = [
  ...HAZARD_REGIONS.map((h) => ({ kind: h.kind, name: h.name, warningSec: h.warningSec, activeSec: h.activeSec, radius: h.radius, guide: h.guide })),
  { kind: 'altitude', name: '高原反应', warningSec: 0, activeSec: 0, radius: 0, guide: '减缓攀升、休整、降低能耗或回撤；只降低操作反馈，不锁死。' },
  { kind: 'waterDry', name: '水源枯竭', warningSec: 0, activeSec: 0, radius: 0, guide: '提前调查旧水痕与地图预报，备水、替代点或融雪。' },
  { kind: 'equipment', name: '装备损坏', warningSec: 0, activeSec: 0, radius: 0, guide: '留意裂口与耐久预警，维修、分担负重或改变路线。' },
];

export function freshHazardFlags() {
  return { hits: {}, exposures: {}, flags: {}, notices: {}, pit: null, lastActive: [], altitudeWarned: 0 };
}

export function hazardStateAt(plan, simSec, p, lookahead = 35) {
  const near = [];
  for (const ev of plan) {
    if (simSec > ev.end) continue;
    const phase = hazardPhaseAt(ev, simSec);
    if (phase === 'ended') continue;
    const inside = inHazard(ev,p);
    const soon = ev.start - simSec <= lookahead;
    if (phase === 'active' || (phase === 'warning' && (inside || soon)) || (phase === 'upcoming' && soon && inside)) {
      near.push({
        id: ev.id, kind: ev.kind, name: ev.name, x: ev.x, z: ev.z, radius: ev.radius,
        regionId: ev.regionId, phase, start: ev.start, end: ev.end, warningSec: ev.warningSec, activeSec: ev.activeSec,
        remainSec: Math.max(0, Math.ceil(phase === 'upcoming' ? ev.start - simSec : phase === 'warning' ? ev.start + ev.warningSec - simSec : ev.end - simSec)),
        inside, guide: ev.guide, seed: ev.seed,
      });
    }
  }
  return near;
}

export function currentHazards(room, p) {
  const sim = room.simSec;
  return hazardStateAt(room.hazardPlan, sim, p);
}

// 只返回效果，不重复走需求积分；同时将明确命中（落石、雷暴累计、雪坑）记入个人事件集合。
export function applyHazards(room, p, dt, ctx) {
  const flags = p.hazardFlags || (p.hazardFlags = freshHazardFlags());
  const effects = {
    paceMul: 1, imbalanceMul: 1, staminaDrainMul: 1, energyDrainMul: 1, gripMul: 1,
    driftX: 0, driftZ: 0, visibilityMul: 1, hit: false,
  };
  const notices = [];
  const active = ctx.hazards.filter((e) => e.phase === 'active');
  const inTent = !!ctx.inTent;
  const mode = ctx.mode;
  const roam = mode.id === 'roam';
  for (const ev of active) {
    const inside = inHazard(ev,p);
    if (!inside) continue;
    const once = (key, text) => {
      if (flags.notices[key]) return;
      flags.notices[key] = true;
      notices.push({ eventId: ev.id, kind: ev.kind, text });
    };
    const wind = ev.kind === 'whiteout' || ev.kind === 'crosswind'
      ? windStrength(ev, p, room.simSec) : 0;
    if (ev.kind === 'whiteout') {
      effects.visibilityMul = Math.min(effects.visibilityMul, 0.34 + .66 * (1 - wind));
      const safe = inTent || !ctx.moving || ctx.steady || ctx.nearTeammate || ctx.followingTracks;
      if (!safe) {
        const tr = project(p);
        const dx = (tr.branch ? -1 : 1) * 0.36 * (ev.seed % 2 ? 1 : -1);
        effects.driftX += dx * 0.45 * wind;
        effects.driftZ += dx * 0.32 * wind;
        effects.paceMul *= 1 - .26 * wind;
        effects.energyDrainMul *= 1 + .16 * wind;
        once('whiteout:' + ev.id, '白毛风遮蔽路标：停步、查图，或跟随队友与足迹。');
      }
    } else if (ev.kind === 'crosswind') {
      const safe = inTent || ctx.sheltered || ctx.steady || !ctx.moving;
      if (!safe) {
        effects.driftZ += (ev.seed % 2 ? 1 : -1) * 0.34 * wind;
        effects.imbalanceMul *= 1 + .42 * wind;
        effects.staminaDrainMul *= 1 + .12 * wind;
        once('cross:' + ev.id, '山脊横风推偏脚步：切稳步、停步或绕走背风支路。');
      } else if (ctx.steady) effects.imbalanceMul *= 1 - .2 * wind;
    } else if (ev.kind === 'rockfall') {
      if (!inTent && !flags.hits[ev.id]) {
        flags.hits[ev.id] = 'hit';
        const dmg = roam ? 2 : 15;
        p.needs.health = Math.max(roam ? 20 : 0.5, p.needs.health - dmg);
        if (!roam) addInjury(p, ev.seed % 3 === 0 ? 'fracture' : 'sprain', { severity: ev.seed % 3 === 0 ? 2 : 1, cause: '落石' });
        p.needs.wet = Math.min(1, p.needs.wet + 0.04);
        effects.hit = true;
        notices.push({ eventId: ev.id, kind: ev.kind, text: '落石擦过，已受伤。离开红色落石带，查看手记里的伤势。', hit: true });
        flags.notices['rock:' + ev.id] = true;
      }
    } else if (ev.kind === 'ice') {
      if (!inTent) {
        const grip = ctx.derived?.grip;
        effects.gripMul *= (grip ? 0.62 : 1) * (ctx.steady ? 0.6 : 1);
        effects.imbalanceMul *= grip ? 1.08 : 1.45;
        once('ice:' + ev.id, '暗冰反光、脚步发滑：穿防滑套或切稳步绕行。');
      }
    } else if (ev.kind === 'thunder') {
      const safe = inTent || ctx.sheltered;
      if (!safe) {
        const key = ev.id;
        flags.exposures[key] = (flags.exposures[key] || 0) + dt;
        const chunks = Math.floor(flags.exposures[key] / 4);
        const dealt = flags.hits[key] || 0;
        if (chunks > dealt) {
          flags.hits[key] = chunks;
          const dmg = Math.min(2, (chunks - dealt) * 2);
          p.needs.health = Math.max(roam ? 20 : 0.5, p.needs.health - dmg);
          effects.hit = true;
          notices.push({ eventId: ev.id, kind: ev.kind, text: '雷暴暴露累计：已受伤。请离开警示区或在帐内/背风低处等待。', hit: true });
        } else once('thunder:' + ev.id, '雷暴云墙逼近：高脊暴露会累计伤害，离开警示区或暂避。');
      }
    } else if (ev.kind === 'snowpit') {
      if (!inTent && ctx.moving && !ctx.steady && !flags.pit && !flags.hits[ev.id]) {
        flags.hits[ev.id] = 'trapped';
        flags.pit = { eventId: ev.id, kind: ev.kind, remainingSec: 12, by: null, sinceSim: ctx.simSec };
        p.activity = 'trapped';
        p.needs.wet = Math.min(1, p.needs.wet + 0.25);
        notices.push({ eventId: ev.id, kind: ev.kind, text: '雪坑塌陷：你被困在深雪中。耗体力自救，或让同伴用协作绳拉出。', hit: true });
        flags.notices['pit:' + ev.id] = true;
      }
    }
  }
  // 预警期可读，但不产生伤害；同时写入提醒冷却，避免每帧刷屏。
  for (const ev of ctx.hazards) {
    if (ev.phase !== 'warning') continue;
    if (!nearHazard(ev,p)) continue;
    const key = 'warn:' + ev.id;
    if (!flags.notices[key]) {
      flags.notices[key] = true;
      notices.push({ eventId: ev.id, kind: ev.kind, text: `预警 · ${ev.name}：${ev.guide}`, warning: true });
    }
  }
  flags.lastActive = active.map((e) => e.id);
  return { effects, notices };
}

export function planSummary(seed, modeId) {
  return hazardPlan(seed, modeId).map((e) => ({ id: e.id, kind: e.kind, name: e.name, x: Math.round(e.x), z: Math.round(e.z), radius: e.radius, start: Math.round(e.start), end: Math.round(e.end) }));
}
