// v1.3 六项需求、湿冷、伤势与高反。所有系统用同一模拟时长积分，不写浏览器存储或 DOM。
import { MODES, derive, recompute, hasWorking } from './catalog.js';
import { MOBILITY } from './mobility.js';
import { consume, drinkHalf } from './inventory.js';

export const tempStageOf = (t) => (t >= 35.5 ? 0 : t >= 33.5 ? 1 : t >= 31 ? 2 : 3);
export const STAGE_LABEL = ['正常', '轻度失温', '中度失温 · 快保暖', '重度失温 · 危险'];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const SOAKED_WETNESS = 0.5;
const smoothstep = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
// Low stamina/energy (<20) eases down toward ~0.55; pace() applies the same
// curve so the combined multiplier reaches ~0.55 at zero instead of 0.30.
const lowPenalty = (v) => {
  const root = Math.sqrt(0.55);
  return root + (1 - root) * smoothstep(clamp((Number(v) || 0) / 20, 0, 1));
};
const LOCK_PACE = { roam: 0.45, trek: 0.26, extreme: 0.22 };

export function freshNeeds() {
  return {
    health: 100, stamina: 100, satiety: 100, hydration: 100, energy: 100, temp: 37,
    tempStage: 0, change: 0, wet: 0,
    zeroSatietySec: 0, zeroHydrationSec: 0, lastMealAt: -1, lastDrinkAt: -1,
    warnings: [],
  };
}

export function freshBody() {
  return {
    needs: freshNeeds(),
    injuries: [],
    warmUntilSim: 0,
    protectionUntilSim: 0,
    altitude: { cumAscent: 0, level: 0, highSec: 0, lowSec: 0, lastAlt: null },
    warningHold: {},
    trends: { temp: 0, satiety: 0, hydration: 0, energy: 0, stamina: 0, health: 0 },
    activity: 'idle', activitySince: 0,
    lastCause: '',
  };
}

export function addInjury(p, type, { severity = 1, cause = '' } = {}) {
  if (!p.injuries) p.injuries = [];
  const existing = p.injuries.find((i) => i.type === type);
  if (existing) {
    existing.severity = Math.max(existing.severity, severity);
    if (severity >= existing.severity) existing.treated = false;
    return existing;
  }
  const injury = {
    id: `${p.runId || 'run'}/injury/${type}/${p.injuries.length + 1}`,
    type, severity, cause, treated: false, sinceSim: p.simSec || 0,
  };
  p.injuries.push(injury);
  p.needs.lastCause = cause || type;
  return injury;
}

export function injuryLabel(type) {
  return { sprain: '扭伤', fracture: '骨折', frostbite: '冻伤', altitude: '高原反应' }[type] || type;
}

export function restrictions(p) {
  let paceMul = 1, staminaRecoveryMul = 1, operationPenalty = 0, canSprint = true, canJump = true;
  const energy = p.needs?.energy ?? 100;
  const stamina = p.needs?.stamina ?? 100;
  if (energy < 45) paceMul *= 0.86 + 0.14 * (energy / 45);
  const low = lowPenalty(Math.min(energy, stamina));
  if (energy < 20 || stamina < 20) paceMul *= low;
  let untreatedSprain = false, untreatedFracture = false;
  for (const i of p.injuries || []) {
    if (i.type === 'sprain') {
      if (!i.treated) untreatedSprain = true;
      paceMul *= i.treated ? 0.88 : 0.72;
      canSprint = false; canJump = false;
    } else if (i.type === 'fracture') {
      if (!i.treated) untreatedFracture = true;
      paceMul *= i.treated ? 0.66 : 0.3;
      staminaRecoveryMul *= i.treated ? 0.8 : 0.55;
      canSprint = false; canJump = false; operationPenalty += i.treated ? 0.1 : 0.25;
    } else if (i.type === 'frostbite') {
      staminaRecoveryMul *= i.treated ? 0.82 : 0.55;
      operationPenalty += i.treated ? 0.1 : 0.22;
    }
  }
  if (p.carryingId) {
    paceMul *= 0.45; staminaRecoveryMul *= 0.5; canSprint = false; canJump = false; operationPenalty += 0.12;
  }
  const alt = p.altitude?.level || 0;
  if (alt) {
    paceMul *= [1, 0.93, 0.85, 0.76][alt];
    operationPenalty += [0, 0.08, 0.17, 0.27][alt];
  }
  const mode = p.mode || p.derived?.mode?.id || 'roam';
  const rules = MOBILITY[mode];
  // 基础鞋磨损只降低抓地与步效，永不锁死移动；最低仍可缓慢行走。
  const shoe = clamp(p.shoeDurability ?? 100, 10, 100) / 100;
  paceMul *= 0.78 + 0.22 * shoe;
  // 力竭锁定：移速倍率降至超缓慢挪步（托底在 pace() 中同步放宽到 0.18）。
  if (p.lock) paceMul = Math.min(paceMul, LOCK_PACE[mode] ?? 0.26);
  if (p.assisted) {
    const lift = [];
    if (untreatedFracture) lift.push(0.58);
    if (untreatedSprain) lift.push(0.82);
    if (p.lock) lift.push(0.50);
    if (lift.length) paceMul = Math.max(paceMul, Math.max(...lift));
    else paceMul *= 0.82;
  }
  if (stamina < rules.stop || p.sprintRest || p.assisted || p.lock) canSprint = false;
  if (mode !== 'roam') {
    if (energy <= 5 || p.needs.tempStage >= 2 || alt >= 3 || p.derived?.massG > 20000) canSprint = false;
    if (p.assisted || p.lock || energy <= 5 || p.needs.tempStage >= 2 || alt >= 3 ||
        stamina < rules.stop || (mode === 'extreme' && p.derived?.massG > 20000)) canJump = false;
  }
  return { paceMul, staminaRecoveryMul, operationPenalty: clamp(operationPenalty, 0, 0.7), canSprint, canJump, shoeGrip: 0.55 + 0.45 * shoe };
}

export function eatDry(p) {
  if (!p.inventory || !consume(p.inventory, 'food', 1)) return { ok: false, reason: '没有压缩食品' };
  p.needs.satiety = clamp(p.needs.satiety + 35, 0, 100);
  p.needs.lastMealAt = p.simSec;
  recompute(p);
  return { ok: true, kind: 'eat', satiety: 35 };
}

export function drinkWater(p) {
  if (!drinkHalf(p.inventory)) return { ok: false, reason: '没有可饮用水' };
  p.needs.hydration = clamp(p.needs.hydration + 30, 0, 100);
  p.needs.lastDrinkAt = p.simSec;
  recompute(p);
  return { ok: true, kind: 'drink', hydration: 30 };
}

export function applyWarm(p, simSec, seconds = 300) {
  p.warmUntilSim = Math.max(p.warmUntilSim || 0, simSec + seconds);
}

export function applyCooked(p, simSec) {
  p.needs.satiety = clamp(p.needs.satiety + 45, 0, 100);
  p.needs.lastMealAt = simSec;
  applyWarm(p, simSec, 300);
  recompute(p);
}

export function treatInjury(p, injuryId, healer = p) {
  const inj = (p.injuries || []).find((i) => i.id === injuryId);
  if (!inj) return { ok: false, reason: '没有找到该伤势' };
  if (inj.treated) return { ok: false, reason: '该伤势已处理，仍需持续休养' };
  const kitOwner = healer || p;
  if (!consume(kitOwner.inventory, 'kit', 1)) return { ok: false, reason: '需要 1 个急救包' };
  inj.treated = true;
  inj.treatedAtSim = kitOwner.simSec ?? p.simSec;
  recompute(kitOwner);
  if (kitOwner !== p) recompute(p);
  return { ok: true, kind: 'treat', injury: inj.type };
}

export function updateAltitude(p, dt, ctx) {
  const alt = p.altitude;
  if (!alt) return;
  const a = ctx.alt ?? 0;
  if (alt.lastAlt != null && a > alt.lastAlt) alt.cumAscent += a - alt.lastAlt;
  alt.lastAlt = a;
  const high = a >= 3400;
  const energyLow = p.needs.energy < 75;
  const primed = high && alt.cumAscent >= 180 && energyLow;
  const risk = ctx.mode?.altitudeRisk ?? 1;
  if (primed && ctx.moving) alt.highSec += dt * risk;
  else if (primed) alt.highSec = Math.max(0, alt.highSec - dt * (ctx.sleeping ? 1.5 : .55));
  else if (alt.highSec > 0) alt.highSec = Math.max(0, alt.highSec - dt * (ctx.moving ? 0.35 : 1.4));
  if (!high && alt.lowSec < 120) alt.lowSec += dt;
  else if (high) alt.lowSec = 0;
  const prev = alt.level;
  let level = alt.highSec >= 420 ? 3 : alt.highSec >= 160 ? 2 : alt.highSec >= 45 ? 1 : 0;
  if (!high && alt.lowSec >= 60) {
    // Below the ridge the previous episode must not return instantly on a small rise.
    alt.highSec = Math.max(0, alt.highSec - dt * 3);
    level = alt.highSec >= 420 ? 3 : alt.highSec >= 160 ? 2 : alt.highSec >= 45 ? 1 : 0;
  }
  alt.level = level;
  if (level > prev) {
    p.altitudeEvents = p.altitudeEvents || [];
    p.altitudeEvents.push({ level, atSim: ctx.simSec, alt: a });
    p.needs.lastCause = '高反';
  }
}

export function updateWarnings(p) {
  const n = p.needs, hold = p.warningHold || (p.warningHold = {});
  const defs = [
    ['health', n.health < 35, n.health > 42, '健康危急'],
    ['temp', n.temp < 35.5, n.temp > 36.1, n.temp < 33.5 ? '重度失温' : '体温下降'],
    ['stamina', n.stamina < 20, n.stamina > 30, '体力不足'],
    ['satiety', n.satiety < 25, n.satiety > 32, '饥饿'],
    ['hydration', n.hydration < 25, n.hydration > 32, '缺水'],
    ['energy', n.energy < 20, n.energy > 28, '精力透支'],
  ];
  const list = [];
  for (const [key, on, off, label] of defs) {
    if (on) hold[key] = true;
    else if (off) hold[key] = false;
    if (hold[key]) list.push({ key, label, value: Math.round(n[key] ?? n.temp) });
  }
  if (p.lock) list.unshift({ key: 'exhausted', label: '力竭 · 步履维艰，停步喘息或扎营补给以恢复', value: 1 });
  if (p.altitude?.level > 0) list.push({ key: 'altitude', label: '高原反应 ' + p.altitude.level + ' 级', value: p.altitude.level });
  for (const inj of p.injuries || []) if (!inj.treated) list.push({ key: 'injury-' + inj.type, label: injuryLabel(inj.type) + '未处理', value: inj.severity });
  n.warnings = list;
  return list;
}

// Instantaneous change (degrees per simulation second). Shared by the game
// and placement preview. Guests receive the shelter of the tent they entered.
export function heatRate(p, ctx) {
  const n = p.needs, d = p.derived || derive(p.inventory,p.mode), mode = ctx.mode || MODES[p.mode] || MODES.trek;
  const sleeping = !!ctx.sleeping || p.activity === 'sleeping';
  const inside = !!ctx.inTent;
  const moving = !!ctx.moving && !inside && !['down','trapped','evacuating'].includes(p.activity);
  const sprinting = moving && !!ctx.sprinting;
  const tentId = ctx.tentType || d.tentId;
  const trekTent = inside && mode.id === 'trek';
  const storm = clamp(ctx.storm || 0, 0, 1);
  const altCold = clamp(((ctx.alt ?? 0) - 3100) / 900, 0, 1);
  const wetPenalty = n.wet * 0.022;
  const warmActive = (p.warmUntilSim || 0) > (ctx.simSec || 0);
  // 外界冷负荷（每分钟 °C 需求）
  let coldLoadPerMin = (storm * 1.55 + (ctx.night ? 0.78 : 0) + altCold * 0.32) * (mode.cold || 1);
  if (ctx.weather?.wind) {
    const {temperature, wind} = ctx.weather;
    const chill = clamp((9-temperature)/24, 0, 1.5);
    const windLoad = clamp((wind.speed-2)/14, 0, 1.35);
    coldLoadPerMin = (chill*.81 + windLoad*(.26+chill*.42) + storm*.89) * (mode.cold || 1);
  }
  // 沉浸模式的帐篷只降低散热，衣物潮湿时仍可能失温。预览和同帐访客都用实际帐型。
  if (trekTent) coldLoadPerMin *= tentId === 'alpineTent' ? 0.55 : 0.7;
  else coldLoadPerMin *= inside ? 0.22 : ctx.shelter === 'lee' ? 0.5 : ctx.shelter === 'camp' ? 0.42 : 1;
  if (ctx.exposed && storm > 0.5) coldLoadPerMin *= 1.12; // 山脊暴露风道
  // 装备保暖（每分钟 °C 抵消）
  let insulPerMin = (d.insulation - 0.5) * 1.15 + (d.windproof || 0) * storm * 0.45;
  // 无外套（仅有免费基础衣）时衣层差：down/shell 分别贡献保暖与防湿
  if (d.down) insulPerMin += 0.42;
  if (d.shell) insulPerMin += 0.12;
  insulPerMin *= (1 - n.wet * 0.55);
  let bagPerMin = sleeping
    ? (d.bagId === 'downBag' ? 1.55 : d.bagId === 'bag' ? 1.0 : 0) * (1 - n.wet * 0.6)
    : (d.bagId === 'downBag' ? 0.14 : d.bagId === 'bag' ? 0.08 : 0) * (1 - n.wet * 0.5);
  if (trekTent && sleeping) bagPerMin *= 0.7;
  let shelterPerMin = 0;
  if (!inside) shelterPerMin = ctx.shelter === 'lee' ? 0.25 : ctx.shelter === 'camp' ? 0.42 : 0;
  else if (!trekTent) shelterPerMin = tentId === 'alpineTent' ? 1.35 : tentId === 'tent' ? 0.85 : 0;
  const activityPerMin = inside ? 0 : (moving ? (sprinting ? 0.55 : 0.34) : -0.08); // 停步不动产热最少
  let balancePerMin = insulPerMin + bagPerMin + shelterPerMin + activityPerMin - coldLoadPerMin - wetPenalty * 60 / 10;
  if (trekTent && balancePerMin > 0) balancePerMin *= 0.35;
  // 湿衣持续带走热量。湿透时睡袋只能减缓散热，热食能缓解寒冷，但不会烘干衣服。
  const soaked = mode.id === 'trek' ? smoothstep((n.wet - 0.25) / (SOAKED_WETNESS - 0.25)) : 0;
  balancePerMin -= soaked * (Math.max(0, balancePerMin) + 0.18);
  const warmPerMin = warmActive ? 1.6 * (1 - 0.75 * soaked) : 0;
  let rate = (balancePerMin + warmPerMin) / 60;
  // 睡眠在低体温下仍缓慢回暖但受低温折半；极端环境强风下保温边际递减
  if (n.temp < 33.5 && rate > 0 && !warmActive) rate *= 0.65;
  if (n.temp >= 37 && rate > 0) rate = 0;
  // 极端低温仍缓慢消耗，不会永远停在 37。
  if (ctx.storm > 0.8 && ctx.exposed && !inside && !warmActive) rate = Math.min(rate, -0.00035);
  return rate < 0 ? rate * (mode.exposure ?? 1) : rate;
}

// 仅在实际降水时增加食水需求。预警里的降水类型是预报。
function stormEffort(p, ctx, inside, sleeping) {
  const wx = ctx.weather;
  if (!wx?.on) return 0;
  // 旧存档的天气只记录降水强度，沿用强度判定。
  const wind = Number.isFinite(wx.wind?.gust) ? smoothstep((wx.wind.gust - 10) / 10) : 1;
  const heavy = smoothstep(((wx.intensity ?? 0) - .55) / .35);
  const severity = Math.max(heavy * Math.max(wind, wx.thunder ?? 0), wx.blowing ?? 0);
  let shelter = ctx.sheltered ? .65 : 1;
  if (inside) shelter = sleeping ? .35 : .55;
  const warm = p.warmUntilSim > ctx.simSec ? .75 : 1;
  return severity * shelter * warm;
}

// 固定步长积分。ctx 由权威房间计算：天气、昼夜、遮蔽、帐篷、移动与海拔。
export function stepNeeds(p, dt, ctx) {
  if (!(dt > 0)) return p.needs;
  const n = p.needs, d = p.derived || derive(p.inventory, p.mode), mode = ctx.mode || MODES[p.mode] || MODES.trek;
  const day = mode.dayLen;
  const sleeping = ctx.sleeping || p.activity === 'sleeping';
  const building = p.activity === 'building';
  const inside = !!ctx.inTent;
  const moving = !!ctx.moving && !inside && p.activity !== 'down' && p.activity !== 'trapped' && p.activity !== 'evacuating';
  const sprinting = moving && !!ctx.sprinting;
  const carrying = !!p.carryingId;
  let actMul = sleeping ? 0.4 : !moving ? (building ? 0.8 : 0.6) : sprinting ? 1.4 : 1;
  const altLevel = p.altitude?.level || 0;
  const fatigueMul = mode.fatigue * (ctx.night ? 1.12 : 1) * d.tier.moveCostMul;
  const prev = { ...n };

  // 食水：按模拟时长积分，休息/睡眠仍消耗。
  const grade = moving ? Math.min(.65, Math.max(0, ctx.groundSlope || 0)) : 0;
  const load = moving ? Math.max(0, ((p.massG ?? d.massG ?? 12000) - 12000) / 13000) : 0;
  const food = p.mode === 'roam' ? 56 : 65;
  const water = p.mode === 'roam' ? 76 : 90;
  let ds = (moving ? mode.walkingFood ?? food : food) / day * actMul * (1 + .16*load + .10*grade);
  let dh = (moving ? mode.walkingWater ?? water : water) / day * actMul * (1 + .20*load + .25*grade);
  if (mode.stormFood) {
    const effort = stormEffort(p, ctx, inside, sleeping);
    ds += mode.stormFood * effort / day;
    dh += mode.stormWater * effort / day;
  }
  if (n.temp < 33.5) { ds *= 0.8; dh *= 0.9; }
  n.satiety = clamp(n.satiety - ds * dt, 0, 100);
  n.hydration = clamp(n.hydration - dh * dt, 0, 100);

  // 精力：常规行走约 80/日；短歇只能回到 45，连续睡眠更高。
  // 常规行走每游戏日约 80（只有纯移动 actMul=1 时满额；室内非睡眠 0.45、睡眠由恢复抵消）
  if (!sleeping && !moving && inside) actMul = 0.42;
  let de = (80 / day) * actMul * fatigueMul * (1 + altLevel * 0.16 * (mode.altitudeRisk || 1));
  if (inside) de *= 0.72;
  const gameHourSim = day / 24;
  if (sleeping) {
    const bag = d.bagId === 'downBag' ? 1.12 : d.bagId === 'bag' ? 0.95 : 0.62;
    const wetMul = 1 - 0.28 * n.wet * (d.bagId === 'downBag' ? 1.2 : 0.8);
    const altRecovery = n.temp < 34.5 ? 0.5 : 1;
    n.energy = clamp(n.energy + (12 / gameHourSim) * dt * bag * wetMul * altRecovery, 0, 100);
    // 约 12 点/游戏小时（2 小时约 +24，乘睡袋与湿冷修正），连续睡眠效率高于站立短歇。
  } else if (!moving && !building && n.energy < 45) {
    // 短歇低于 45 可缓慢恢复到 45（约 1.5 游戏小时回满短歇上限，站立不能刷满全部精力）
    n.energy = clamp(n.energy + (28 / gameHourSim) * dt, 0, 45);
  }
  n.energy = clamp(n.energy - de * dt, 0, 100);

  // 湿冷：冲锋衣减缓雨雪浸湿，帐篷内缓慢干燥，避雨可降低淋湿速度。
  if (inside) {
    const humid = mode.id === 'trek' && (ctx.weather?.on || ctx.weather?.humidity > 90);
    n.wet = Math.max(0, n.wet - dt * (humid ? 0.00005 : 0.00022));
  } else if (ctx.storm > 0.05 && (!ctx.weather || ctx.weather.on)) {
    const liquid = ctx.weather?.precip?.liquid ?? 0;
    const intensity = ctx.weather?.wind ? Math.min(1, ctx.weather.rainRate / 9) : ctx.storm;
    const gain = (0.00155 + 0.0026 * liquid) * intensity * (1 - d.wetResistance * 0.82) * (ctx.shelter === 'lee' ? 0.72 : 1);
    n.wet = clamp(n.wet + gain * dt * (mode.exposure ?? 1), 0, 1);
  } else {
    const drying = ctx.weather?.wind ? clamp((100-ctx.weather.humidity)/42 + ctx.weather.wind.speed*.035, .2, 1.7) : 1;
    n.wet = Math.max(0, n.wet - dt * (ctx.night ? 0.00018 : 0.00042) * drying);
  }
  if (ctx.waterExposure) n.wet = clamp(n.wet + 0.004 * dt, 0, 1);

  const rate = heatRate(p, ctx);
  n.change = rate;
  n.temp = clamp(n.temp + rate * dt, 29.5, 37.5);
  n.tempStage = tempStageOf(n.temp);

  // 持续饥渴归零：先预警，后损血；缺水更快。
  const hungry = n.satiety <= 0.001;
  const thirsty = n.hydration <= 0.001;
  n.zeroSatietySec = hungry ? n.zeroSatietySec + dt : Math.max(0, n.zeroSatietySec - dt * 2);
  n.zeroHydrationSec = thirsty ? n.zeroHydrationSec + dt : Math.max(0, n.zeroHydrationSec - dt * 2);
  let harm = 0;
  // 补给立即止损，累计时间逐步消退后才能自然回血。
  if (hungry && n.zeroSatietySec > 90) harm += 0.035 * dt;
  if (thirsty && n.zeroHydrationSec > 30) {
    const prolonged = mode.lethal && n.zeroHydrationSec > 180;
    harm += (prolonged ? 0.14 : 0.105) * dt;
  }
  if (n.temp < 33.5) harm += (33.5 - n.temp) * 0.075 * dt;
  if (ctx.freezing) harm += 0.008 * dt;
  if (harm > 0) n.health = clamp(n.health - harm, 0, 100);
  else if (n.satiety > 45 && n.hydration > 45 && n.temp > 35.5 && n.zeroSatietySec === 0 && n.zeroHydrationSec === 0) {
    n.health = clamp(n.health + 0.012 * dt, 0, 100);
  }

  // 体力：受精力上限、食水、体温、伤势、负重与高反共同影响；固定步长。
  const rest = restrictions(p);
  const energyCap = 45 + 0.55 * n.energy;
  const waterCap = n.hydration < 25 ? 0.78 : 1;
  const cap = Math.min(100, energyCap * waterCap);
  let staminaRate;
  if (sleeping) staminaRate = 5.5 * rest.staminaRecoveryMul * (n.temp < 33.5 ? 0.5 : 1);
  else if (!moving) staminaRate = 4.2 * rest.staminaRecoveryMul * (n.satiety < 25 ? 0.5 : 1) * (n.hydration < 25 ? 0.55 : 1);
  else {
    const slope = ctx.slope || 0;
    const storm = ctx.storm || 0;
    const effort = d.tier.moveCostMul * (1 + storm * 0.3) * (1 + altLevel * 0.1);
    const polesMul = d.poles ? 0.92 : 1;
    const recover = (0.34 - storm * 0.12) / effort;
    if (sprinting) {
      const rule = MOBILITY[mode.id];
      // 加速上坡：roam 幅度更温和；trek/extreme 在 28% 坡保持既有 +1.8/s 额外消耗。
      const uphillCoef = mode.id === 'roam' ? 2.5 : 45 / 7;
      let drain;
      if (slope > 0) drain = rule.drain + uphillCoef * slope;
      else {
        const down = -slope;
        // 缓下坡略省力；超过 10% 后离心制动增加消耗，但仍轻于同等陡度上坡。
        drain = down <= 0.1
          ? rule.drain * (1 - down)
          : rule.drain * (0.9 + 0.8 * (down - 0.1));
      }
      staminaRate = -drain * effort * polesMul;
    } else if (slope > 0) {
      // 上坡：0~8% 回体平滑降至 0，超过 8% 后按原斜率转为消耗；登山杖只减轻消耗。
      staminaRate = slope <= 0.08
        ? recover * (1 - smoothstep(slope / 0.08))
        : -3 * (slope - 0.08) * effort * polesMul;
    } else {
      // 平路基准回体；15% 以内缓下坡回体略快；15%~19% 离心制动渐增，超过 19% 转为消耗，
      // 且始终轻于同等陡度上坡。登山杖只减轻消耗、不妨碍回体。
      const down = -slope;
      if (down <= 0.15) staminaRate = recover * (1 + 0.06 * smoothstep(down / 0.12));
      else if (down <= 0.19) {
        const t = (down - 0.15) / 0.04;
        staminaRate = recover * 1.06 * (1 - smoothstep(t));
      } else staminaRate = -3 * (down - 0.19) * effort * polesMul;
    }
    if (!sprinting && staminaRate < 0) staminaRate *= mode.slopeEffort ?? 1;
    if (carrying) staminaRate -= 0.9;
  }
  // 跨越、腾空与落地缓冲都不算原地休息。
  if (mode.id !== 'roam' && (ctx.airborne || ctx.simSec <= (p.noRecoveryUntil ?? -1))) {
    staminaRate = Math.min(0, staminaRate);
  }
  n.stamina = clamp(n.stamina + staminaRate * dt, 0, Math.max(1, cap));
  const rules = MOBILITY[mode.id];
  if (mode.id !== 'roam') {
    if (n.stamina < rules.stop) p.sprintRest = true;
    else if (n.stamina >= rules.resume) p.sprintRest = false;
  }
  p.lock = n.stamina <= 0.01 || n.energy <= 0.01;
  if (n.stamina > 15 && n.energy > 5) p.lock = false;
  p.fatigue = 100 - n.energy;
  p.wet = n.wet;
  p.temp = n.temp;
  p.tempStage = n.tempStage;
  p.change = n.change;

  updateAltitude(p, dt, ctx);
  const span = Math.max(dt, 1e-6);
  n.trends = {
    temp: n.temp - prev.temp, satiety: n.satiety - prev.satiety, hydration: n.hydration - prev.hydration,
    energy: n.energy - prev.energy, stamina: n.stamina - prev.stamina, health: n.health - prev.health,
    perSec: {
      temp: (n.temp - prev.temp) / span, satiety: (n.satiety - prev.satiety) / span,
      hydration: (n.hydration - prev.hydration) / span, energy: (n.energy - prev.energy) / span,
      stamina: (n.stamina - prev.stamina) / span, health: (n.health - prev.health) / span,
    },
  };
  updateWarnings(p);
  return n;
}

export function isFatalDown(p) {
  return p.needs.temp <= 30 || p.needs.health <= 0.01;
}

export function downCause(p, fallCritical = false) {
  if (fallCritical) return 'fall';
  if (p.needs.temp <= 30) return 'hypothermia';
  if (p.needs.health <= 0.01) return 'health';
  return 'lost';
}

export function reviveNeeds(p, simSec, { rescue = false } = {}) {
  const n = p.needs;
  if (rescue) {
    n.health = Math.max(n.health, 38);
    n.temp = Math.max(n.temp, 34.5);
    n.stamina = Math.max(n.stamina, 45);
    n.energy = Math.max(n.energy, 30);
    p.protectionUntilSim = simSec + 15;
  }
  p.lock = false;
  updateWarnings(p);
}

export function effectiveCap(p) {
  const n = p.needs;
  return Math.min(100, (45 + 0.55 * n.energy) * (n.hydration < 25 ? 0.78 : 1));
}
