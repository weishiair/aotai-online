// v1.3 生产目录：唯一价格、质量、模式与负重规则来源（纯规则，无 DOM / 存储依赖）。
export const PROTOCOL = 4;
export const RULES_VERSION = '5.0.2';
export const SAVE_VERSION = 2;
export const BASE_MASS_G = 1800;
export const LIMIT_G = 25000;

// pace 为场景单位/秒（1 场景单位 = 8 游戏米）。dayLen 为同一模式所有系统共享的模拟昼夜长度。
export const START_TOD = (6 * 60 + 20) / 1440;
export const MODES = {
  roam: {
    id: 'roam', name: '风景漫游', budgetYuan: 10000, dayLen: 1200, pace: 9,
    cold: 0.72, fatigue: 0.78, downSec: 8, lethal: false,
    weather: { clear: 0.25, warning: 22, storm: 0.06 }, startTod: START_TOD,
    navDefault: true, altitudeRisk: 0.6,
  },
  trek: {
    id: 'trek', name: '沉浸穿越', budgetYuan: 5000, dayLen: 2880, pace: 2.76,
    cold: .85, fatigue: .95,
    // 长行程中按模拟秒累积的负担，与按游戏日结算的食水分开校准。
    tentWear: .32, shoeWear: .65, exposure: .46, slopeEffort: .35, lampHours: 26,
    // 强风雪中全天露天行进的额外饱腹与水分消耗。
    stormFood: 210, stormWater: 75,
    walkingFood: 79.3, walkingWater: 112.5, downSec: 90, lethal: true,
    weather: { clear: 0.66, warning: 35, storm: 0.32 }, startTod: START_TOD,
    navDefault: false, altitudeRisk: .4,
  },
  extreme: {
    id: 'extreme', name: '极境挑战', budgetYuan: 3000, dayLen: 1080, pace: 3.95,
    cold: 1.0, fatigue: 1.12, downSec: 60, lethal: true,
    weather: { clear: 0.60, warning: 34, storm: 0.36 }, startTod: START_TOD,
    navDefault: false, altitudeRisk: 1.25,
  },
};

// 旧档在续玩时切换昼夜长度，既往里程碑和按秒倒计时仍使用原始模拟秒。
export function elapsedDays(clock, simSec) {
  const previous = clock.previousClock;
  if (!previous) return simSec / clock.dayLen;
  const oldSec = Math.min(simSec, previous.until);
  return elapsedDays(previous, oldSec) + (simSec - oldSec) / clock.dayLen;
}

// 商品表（唯一生产副本）。slot 相同的耐用品互斥；layer 可叠穿。
export const ITEMS = {
  tent: {
    id: 'tent', name: '普通帐篷', priceYuan: 399, massG: 2500, kind: 'tent',
    slot: 'tent', durable: true, maxQty: 1, capacity: 2,
    desc: '双人挡风。暴露在强风中耐久损耗加快。', warn: '风雪暴露时损耗较快',
  },
  alpineTent: {
    id: 'alpineTent', name: '高山帐篷', priceYuan: 1299, massG: 2800, kind: 'tent',
    slot: 'tent', durable: true, maxQty: 1, capacity: 2,
    desc: '双人。暴露时保温更强，同风力损耗约减半。', warn: '',
  },
  bag: {
    id: 'bag', name: '普通睡袋', priceYuan: 299, massG: 1500, kind: 'bag',
    slot: 'bag', durable: false, maxQty: 1, desc: '单人睡眠保暖；湿冷时效果下降。', warn: '',
  },
  downBag: {
    id: 'downBag', name: '羽绒睡袋', priceYuan: 899, massG: 1100, kind: 'bag',
    slot: 'bag', durable: false, maxQty: 1, desc: '单人。低温下睡眠恢复优于普通睡袋。', warn: '受潮后保暖衰减',
  },
  shell: {
    id: 'shell', name: '冲锋衣', priceYuan: 699, massG: 600, kind: 'shell',
    slot: 'shell', durable: false, maxQty: 1, desc: '减缓雨雪浸湿，降低湿冷风险。', warn: '',
  },
  down: {
    id: 'down', name: '羽绒服', priceYuan: 599, massG: 500, kind: 'down',
    slot: 'down', durable: false, maxQty: 1, desc: '减缓降温；潮湿会削弱效果。', warn: '潮湿时保暖下降',
  },
  poles: {
    id: 'poles', name: '登山杖', priceYuan: 199, massG: 500, kind: 'poles',
    slot: 'poles', durable: true, maxQty: 1, desc: '降低失衡积累；耐久归零后失效。', warn: '',
  },
  stove: {
    id: 'stove', name: '炉具', priceYuan: 299, massG: 600, kind: 'stove',
    slot: 'stove', durable: false, maxQty: 1, desc: '取暖、煮食、融雪与烘干都需要燃气。', warn: '',
  },
  fuel: {
    id: 'fuel', name: '燃气罐', priceYuan: 59, massG: 300, kind: 'fuel',
    slot: 'fuel', durable: false, maxQty: 30, unitFuel: 4, stackable: true,
    desc: '每罐 4 格气，按格消耗；空罐仍计 300 g，可丢弃。', warn: '',
  },
  food: {
    id: 'food', name: '压缩食品', priceYuan: 39, massG: 200, kind: 'food',
    slot: 'food', durable: false, maxQty: 30, stackable: true,
    desc: '可干吃 +35 饱腹；有炉具时可煮食 +45 并回温。', warn: '',
  },
  water: {
    id: 'water', name: '饮用水', priceYuan: 15, massG: 1000, kind: 'water',
    slot: 'water', durable: false, maxQty: 30, servings: 2,
    desc: '每单位两次饮用，每次 +30 水分并减重 500 g。空瓶可再次接水。', warn: '',
  },
  kit: {
    id: 'kit', name: '急救包', priceYuan: 199, massG: 200, kind: 'kit',
    slot: 'kit', durable: false, maxQty: 30, stackable: true,
    desc: '单次处理伤势或施救；救援队友消耗一份。', warn: '',
  },
  lamp: {
    id: 'lamp', name: '头灯', priceYuan: 159, massG: 200, kind: 'lamp',
    slot: 'lamp', durable: true, maxQty: 1, desc: '夜间照明；未购买不得自动点亮。', warn: '',
  },
  sat: {
    id: 'sat', name: '卫星通信器', priceYuan: 1499, massG: 300, kind: 'sat',
    slot: 'sat', durable: false, maxQty: 1, desc: '发起一次远程救援撤离，可指定附近倒地队友。', warn: '',
  },
  repair: {
    id: 'repair', name: '维修包', priceYuan: 99, massG: 250, kind: 'repair',
    slot: 'repair', durable: false, maxQty: 30, stackable: true,
    desc: '恢复一件可修装备 40 点耐久，封顶 100。', warn: '',
  },
  grip: {
    id: 'grip', name: '防滑套', priceYuan: 159, massG: 400, kind: 'grip',
    slot: 'grip', durable: true, maxQty: 1, desc: '减轻暗冰风险。', warn: '',
  },
  rope: {
    id: 'rope', name: '协作绳', priceYuan: 249, massG: 900, kind: 'rope',
    slot: 'rope', durable: true, maxQty: 1, desc: '双方确认后提供短距离保护与脱困。', warn: '',
  },
};

export const ITEM_ORDER = Object.keys(ITEMS);
export const PRESETS = [
  { id: 'light', name: '轻装通信', mode: 'trek', cart: { tent: 1, downBag: 1, shell: 1, lamp: 1, sat: 1, kit: 1, food: 5, water: 2 } },
  { id: 'balanced', name: '均衡自给', mode: 'trek', cart: { tent: 1, downBag: 1, shell: 1, down: 1, lamp: 1, kit: 1, food: 6, water: 3, poles: 1, stove: 1, fuel: 2, repair: 1, grip: 1 } },
  { id: 'heavy', name: '重装抗风', mode: 'trek', cart: { alpineTent: 1, downBag: 1, shell: 1, down: 1, lamp: 1, kit: 1, food: 7, water: 5, stove: 1, fuel: 2, repair: 1, grip: 1 } },
  { id: 'extreme', name: '极境入门', mode: 'extreme', cart: { tent: 1, bag: 1, shell: 1, lamp: 1, kit: 1, food: 8, water: 3, stove: 1, fuel: 2, repair: 1, poles: 1 } },
  { id: 'teamA', name: '双人甲·搭帐', mode: 'trek', cart: { alpineTent: 1, downBag: 1, shell: 1, down: 1, lamp: 1, kit: 1, food: 7, water: 3, rope: 1, repair: 1, poles: 1 } },
  { id: 'teamB', name: '双人乙·炊事', mode: 'trek', cart: { downBag: 1, shell: 1, down: 1, lamp: 1, kit: 1, food: 8, water: 3, stove: 1, fuel: 3, sat: 1 } },
];
export const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
export const ROAM_PRESET = {
  id: 'roamStarter', name: '漫游一键配装', mode: 'roam',
  cart: { tent: 1, downBag: 1, shell: 1, down: 1, lamp: 1, kit: 1, food: 8, water: 3, poles: 1, stove: 1, fuel: 2, repair: 1, grip: 1 },
};

export const presetName = id => id === ROAM_PRESET.id ? ROAM_PRESET.name : PRESET_BY_ID[id]?.name || '自选';
export function matchPresetId(mode, cart) {
  return (mode === 'roam' ? [ROAM_PRESET] : PRESETS).find(p => p.mode === mode &&
    ITEM_ORDER.every(id => (p.cart[id] ?? 0) === (cart[id] ?? 0)))?.id ?? null;
}

// 采购校验：整单原子校验；任何非法字段都会拒绝且不产生部分回执。
export function validateCart(cart, modeId) {
  const mode = MODES[modeId];
  if (!mode) return { ok: false, reason: '未知模式' };
  if (!cart || typeof cart !== 'object' || Array.isArray(cart)) return { ok: false, reason: '采购清单格式错误' };
  const entries = Object.entries(cart);
  const unknown = entries.find(([id]) => !Object.hasOwn(ITEMS, id));
  if (unknown) return { ok: false, reason: '未知商品：' + unknown[0] };
  const slots = new Map();
  let totalYuan = 0, massG = BASE_MASS_G;
  const clean = {};
  for (const [id, qty] of entries) {
    if (!Number.isInteger(qty) || qty < 0) return { ok: false, reason: '数量必须是非负整数：' + ITEMS[id].name };
    if (qty === 0) continue;
    const item = ITEMS[id];
    if (qty > item.maxQty) return { ok: false, reason: `${item.name}最多购买 ${item.maxQty} 件` };
    if (item.slot && !item.stackable) {
      if (slots.has(item.slot)) return { ok: false, reason: `${ITEMS[slots.get(item.slot)].name} 与 ${item.name} 同槽，只能选一件` };
      slots.set(item.slot, id);
    }
    totalYuan += item.priceYuan * qty;
    massG += item.massG * qty;
    clean[id] = qty;
  }
  if (totalYuan > mode.budgetYuan)
    return { ok: false, reason: `超出预算 ${totalYuan - mode.budgetYuan} 元` };
  if (massG > LIMIT_G) return { ok: false, reason: `超出携行上限 ${massG - LIMIT_G} g` };
  return {
    ok: true, cart: clean, mode: modeId, totalYuan, balanceYuan: mode.budgetYuan - totalYuan, massG,
    limitG: LIMIT_G, receiptId: null,
  };
}

export function massTier(massG) {
  if (massG < 10000) return { id: 'ultralight', label: '轻量', speedMul: 1.08, moveCostMul: 0.92, imbalanceMul: 0.95, max: 9999 };
  if (massG <= 15000) return { id: 'normal', label: '标准', speedMul: 1, moveCostMul: 1, imbalanceMul: 1, max: 15000 };
  if (massG <= 20000) return { id: 'heavy', label: '偏重', speedMul: 0.92, moveCostMul: 1.15, imbalanceMul: 1.1, max: 20000 };
  if (massG <= LIMIT_G) return { id: 'overload', label: '重装', speedMul: 0.82, moveCostMul: 1.35, imbalanceMul: 1.25, max: LIMIT_G };
  return { id: 'blocked', label: '超限', speedMul: 0.82, moveCostMul: 1.35, imbalanceMul: 1.25, max: LIMIT_G, blocked: true };
}

export function itemMass(inst) {
  const def = ITEMS[inst.id];
  if (!def) return 0;
  if (inst.id === 'water') return (inst.servings ?? 0) * 500;
  if (inst.id === 'fuel') return def.massG * (inst.qty ?? 1);
  if (def.stackable) return def.massG * (inst.qty ?? 0);
  return def.massG;
}

export function equipmentList(inv) {
  return Array.isArray(inv) ? inv : [];
}

export function hasWorking(inv, kind, minDurability = 1) {
  return inv.some((i) => ITEMS[i.id]?.kind === kind && (i.durability == null || i.durability >= minDurability) && (i.qty == null || i.qty > 0));
}

export function hasItem(inv, id, min = 1) {
  return inv.some((i) => i.id === id && (i.qty ?? 1) >= min);
}

// 从实际装备、燃料与耐久推导角色参数；不再使用旧 light/balanced/heavy 隐形加成。
export function derive(inv, modeId = 'trek') {
  const mode = MODES[modeId] || MODES.trek;
  const list = equipmentList(inv);
  const massG = BASE_MASS_G + list.reduce((n, i) => n + itemMass(i), 0);
  const tier = massTier(massG);
  const has = (id) => list.some((i) => i.id === id);
  const working = (kind, min = 1) => hasWorking(list, kind, min);
  const tentId = has('alpineTent') && working('tent') ? 'alpineTent' : has('tent') && working('tent') ? 'tent' : null;
  const tent = tentId ? list.find((i) => i.id === tentId && (i.durability == null || i.durability > 0)) : null;
  const bagId = has('downBag') ? 'downBag' : has('bag') ? 'bag' : null;
  const hasStove = working('stove');
  const fuelUnits = list.filter((i) => i.id === 'fuel').reduce((n, i) => n + (i.fuel ?? 0), 0);
  const hasShell = has('shell');
  const hasDown = has('down');
  const poles = working('poles', 1);
  const grip = working('grip', 1);
  const rope = working('rope', 1);
  const lamp = working('lamp', 1);
  const sat = has('sat') && !list.find((i) => i.id === 'sat')?.used;
  const kits = list.filter((i) => i.id === 'kit').reduce((n, i) => n + (i.qty ?? 0), 0);
  const repairs = list.filter((i) => i.id === 'repair').reduce((n, i) => n + (i.qty ?? 0), 0);
  const food = list.filter((i) => i.id === 'food').reduce((n, i) => n + (i.qty ?? 0), 0);
  const waterServings = list.filter((i) => i.id === 'water').reduce((n, i) => n + (i.servings ?? 0), 0);
  const bottles = list.filter((i) => i.id === 'water').reduce((n, i) => n + (i.qty ?? 0), 0);
  const fuelCans = list.filter((i) => i.id === 'fuel').length;
  const insulation = 0.5 + (bagId === 'downBag' ? 0.2 : bagId === 'bag' ? 0.1 : 0) + (hasDown ? 0.15 : 0) + (hasShell ? 0.08 : 0);
  return {
    massG, tier, mode, budgetYuan: mode.budgetYuan, pace: mode.pace,
    tentId, tentDurability: tent?.durability ?? null,
    bagId, stove: hasStove, fuelUnits, fuelCans,
    shell: hasShell, down: hasDown, poles, grip, rope, lamp, sat, kits, repairs, food, waterServings, bottles,
    insulation,
    windproof: (hasShell ? 0.16 : 0),
    wetResistance: (hasShell ? 0.55 : 0) + (tentId ? 0.2 : 0),
    gripMul: grip ? 0.55 : 1,
    imbalanceMul: tier.imbalanceMul * (poles ? 0.82 : 1) * (grip ? 0.92 : 1),
    moveCostMul: tier.moveCostMul,
    coldMul: mode.cold * (bagId === 'downBag' ? 0.88 : bagId === 'bag' ? 0.95 : 1),
  };
}

export function recompute(p) {
  p.derived = derive(p.inventory, p.mode);
  p.massG = p.derived.massG;
  p.weightTier = p.derived.tier.id;
  return p.derived;
}
