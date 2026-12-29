// v1.3 行前采购视图（纯浏览器 DOM 模块，不依赖 main.js 内部变量）。
// 规则唯一来源：shared/catalog.js。本模块只负责展示、交互、撤销栈与把结果写回调用方。
// 导出：initShop(options) / ShopView / cartTotals(cart, mode) / cartRisks(cart, mode) 等纯函数。
import {
  ITEMS, ITEM_ORDER, PRESETS, PRESET_BY_ID, ROAM_PRESET, MODES,
  BASE_MASS_G, LIMIT_G, validateCart, derive, massTier,
} from '../shared/catalog.js';
import { GEAR_ICONS } from './pack-physics.js';

// ───────────────────────────── 常量与纯函数 ─────────────────────────────

export const SHOP_CATEGORIES = [
  { id: 'all', name: '全部' },
  { id: 'shelter', name: '遮蔽' },
  { id: 'wear', name: '衣鞋' },
  { id: 'cook', name: '炊事' },
  { id: 'food', name: '食水' },
  { id: 'tools', name: '工具' },
  { id: 'medical', name: '医疗' },
  { id: 'light', name: '照明通信' },
];

// 商品 → 分类。遮蔽含帐篷与睡袋（庇护/睡眠），衣鞋为可叠穿的冲锋衣与羽绒服。
export const ITEM_CATEGORY = {
  tent: 'shelter', alpineTent: 'shelter', bag: 'shelter', downBag: 'shelter',
  shell: 'wear', down: 'wear',
  stove: 'cook', fuel: 'cook',
  food: 'food', water: 'food',
  poles: 'tools', repair: 'tools', grip: 'tools', rope: 'tools',
  kit: 'medical',
  lamp: 'light', sat: 'light',
};

// 各模式默认预设：roam 一键配装 / trek 均衡自给 / extreme 极境入门。
export const DEFAULT_PRESET_BY_MODE = { roam: 'roamStarter', trek: 'balanced', extreme: 'extreme' };

// 同槽装备的相对效果说明（价格、克重差值由 catalog 实时计算，不写死）。
const SLOT_EFFECT = {
  tent: '暴露时保温较弱、强风下损耗更快',
  alpineTent: '暴露时保温更强、同风力损耗约减半',
  bag: '更轻，但低温睡眠恢复与抗湿不如羽绒款',
  downBag: '低温睡眠恢复更优，受潮后保暖衰减',
};

// 失效条件：与 catalog 的 desc/warn 及 PLAN_V13 规则一致，只用于采购前提示。
export const ITEM_FAIL_CONDITIONS = {
  tent: '失效条件：耐久归零后失去遮蔽；暴露强风约每 30 秒损耗 15 点耐久。',
  alpineTent: '失效条件：耐久归零后失去遮蔽；同风力损耗约为普通帐篷的一半。',
  bag: '失效条件：湿冷时睡眠保暖效果下降；没有遮蔽时更难睡暖。',
  downBag: '失效条件：受潮后保暖衰减；仍需帐篷或背风处配合。',
  shell: '失效条件：只能减缓风雪浸湿，不能替代睡袋或帐篷的睡眠保暖。',
  down: '失效条件：潮湿时保暖效果下降。',
  poles: '失效条件：耐久归零后失效，不再降低失衡积累。',
  stove: '失效条件：没有燃气（每罐 4 格）时无法取暖、煮食、融雪或烘干。',
  fuel: '失效条件：燃气耗尽后空罐仍计 300 g，可丢弃；没有炉具时无法点火。',
  food: '失效条件：没有炉具只能干吃（+35 饱腹）；饱腹已满时进食会浪费。',
  water: '失效条件：每次饮用消耗半份；喝完后空瓶仍计重，可在水源再次接水。',
  kit: '失效条件：消耗品，单次处理伤势或施救消耗一份，用完即无。',
  lamp: '晴天满耐久可照明约 14 个游戏小时，风雪中损耗加快一半。按 H 开关，进帐可维修。',
  sat: '失效条件：仅能发起一次远程救援撤离，受理后消耗。',
  repair: '失效条件：装备耐久已满时不可使用；恢复 40 点、封顶 100。',
  grip: '失效条件：耐久归零后失效，不再减轻暗冰风险。',
  rope: '失效条件：需双方确认；仅短距离保护与脱困，双方同时失稳时保护失效。',
};

const DAY_SATIETY_DRAIN = 65; // 常规行走每游戏日约减 65 饱腹（needs.js）
const DAY_HYDRATION_DRAIN = 90; // 常规行走每游戏日约减 90 水分
const FOOD_DRY_SATIETY = 35; // 干吃 +35
const FOOD_COOKED_SATIETY = 45; // 煮食 +45（需炉具 + 1 格气）
const DRINK_HYDRATION = 30; // 每次饮水 +30
const COOK_FUEL_UNITS = 1; // 每餐煮食耗 1 格气
const MAX_UNDO = 80;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtInt = (n) => String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmtKg = (g) => (Math.round(g / 10) / 100).toFixed(2).replace(/\.?0+$/, '') + ' kg';
const signed = (n, unit) => `${n > 0 ? '+' : n < 0 ? '-' : '±'}${Math.abs(n)} ${unit}`;

/** 复制一份采购清单（保留未知/非法字段，交由 validateCart 裁定）。 */
export function normalizeCart(cart) {
  const out = {};
  if (!isObj(cart)) return out;
  for (const id of ITEM_ORDER) if (Object.hasOwn(cart, id)) out[id] = cart[id];
  for (const [id, qty] of Object.entries(cart)) if (!Object.hasOwn(out, id)) out[id] = qty;
  return out;
}

export function presetById(id) {
  if (id === ROAM_PRESET.id) return ROAM_PRESET;
  return PRESET_BY_ID[id] || null;
}

/** 某模式可选的预设：roam 仅一键配装；trek 为全部 trek 预设；extreme 仅极境入门。 */
export function presetsForMode(modeId) {
  if (modeId === 'roam') return [ROAM_PRESET];
  return PRESETS.filter((p) => p.mode === modeId);
}

export function defaultPresetFor(modeId) {
  const id = DEFAULT_PRESET_BY_MODE[modeId] || DEFAULT_PRESET_BY_MODE.trek;
  return presetById(id);
}

/** 预设报价（仅展示用，最终以 validateCart 为准）。 */
export function presetQuote(preset) {
  const cart = preset && isObj(preset.cart) ? preset.cart : {};
  let totalYuan = 0;
  let massG = BASE_MASS_G;
  for (const [id, qty] of Object.entries(cart)) {
    const item = ITEMS[id];
    if (!item || !(num(qty) > 0)) continue;
    totalYuan += item.priceYuan * qty;
    massG += item.massG * qty;
  }
  return { totalYuan, massG, balanceYuan: null };
}

function itemUnitText(item) {
  if (item.id === 'fuel') return `每罐 ${item.unitFuel} 格气 · 限购 ${item.maxQty} 罐`;
  if (item.id === 'water') return `每单位 ${item.servings} 次饮用 · 限购 ${item.maxQty} 件`;
  if (item.stackable) return `可叠加 · 单品上限 ${item.maxQty} 件`;
  if (item.slot === 'tent' || item.slot === 'bag') return '同槽择一 · 限购 1 件';
  if (item.durable) return '耐久装备 · 限购 1 件';
  return '限购 1 件';
}

/** 同槽对比文案：同类差值（价格/克重）+ 相对效果 + 失效条件。 */
export function itemCompareText(id, mode = 'trek') {
  const item = ITEMS[id];
  if (!item) return '';
  const altId = ITEM_ORDER.find((o) => o !== id && ITEMS[o].slot === item.slot && !ITEMS[o].stackable);
  let text = '';
  if (altId) {
    const alt = ITEMS[altId];
    text += `同类差值：对比${alt.name} ${signed(alt.priceYuan - item.priceYuan, '元')} / ${signed(alt.massG - item.massG, 'g')}`;
    if (SLOT_EFFECT[id]) text += `，${SLOT_EFFECT[id]}`;
    text += '。';
  } else {
    text += '同槽唯一：没有可替换的同槽装备。';
  }
  const rules = MODES[mode];
  if (id === 'lamp' && rules?.lampHours) text += `晴天满电约可用 ${rules.lampHours} 个游戏小时，风雪中损耗加快一半。按 H 开关，进帐可维修。`;
  else if (id === 'tent' && rules?.tentWear) text += `暴露强风下每 30 秒约损耗 ${(15 * rules.tentWear).toFixed(1)} 点耐久，耐久归零后失去遮蔽。`;
  else if (ITEM_FAIL_CONDITIONS[id]) text += ITEM_FAIL_CONDITIONS[id];
  return text;
}

// ───────────────────────────── 纯计算：cartTotals ─────────────────────────────

/**
 * 由采购清单与模式推导全部展示/校验数据（不读写 DOM，不修改入参）。
 * 返回：预算/花费/余额/总重/档位倍率/保暖抗风照明/食水续航/风险/校验结果。
 * @param {object} cart 形如 { tent: 1, food: 8 }
 * @param {string} modeId 'roam' | 'trek' | 'extreme'
 */
export function cartTotals(cart, modeId = 'trek') {
  const knownMode = typeof modeId === 'string' && Object.hasOwn(MODES, modeId);
  const mode = knownMode ? modeId : 'trek';
  const modeDef = MODES[mode];
  const raw = isObj(cart) ? cart : {};
  const validation = knownMode ? validateCart(cart, mode) : { ok: false, reason: '未知模式' };
  const ok = validation.ok === true;

  // 展示口径：只统计目录中存在且数量为正的条目；非法条目仍由 validateCart 拒绝。
  const qtyById = {};
  let itemsYuan = 0;
  let itemsMass = 0;
  const lines = [];
  for (const [id, qty] of Object.entries(raw)) {
    const item = ITEMS[id] || null;
    const q = num(qty);
    if (item) qtyById[id] = q;
    if (item && q > 0) {
      const subtotalYuan = item.priceYuan * q;
      const subtotalMass = item.massG * q;
      itemsYuan += subtotalYuan;
      itemsMass += subtotalMass;
      lines.push({ id, name: item.name, qty: q, priceYuan: item.priceYuan, massG: item.massG, subtotalYuan, subtotalMass });
    }
  }
  const totalYuan = itemsYuan;
  const spentYuan = totalYuan;
  const budgetYuan = modeDef.budgetYuan;
  const balanceYuan = budgetYuan - totalYuan;
  const massG = BASE_MASS_G + itemsMass;
  const tier = massTier(massG);
  const limitG = LIMIT_G;
  const baseMassG = BASE_MASS_G;

  // 把采购清单折算成一份"刚买好、满耐久、满燃气、满水"的装备列表交给 derive。
  const inv = [];
  for (const [id, q] of Object.entries(qtyById)) {
    if (!(q > 0)) continue;
    const def = ITEMS[id];
    if (id === 'water') inv.push({ id, qty: q, servings: q * (def.servings ?? 2), durability: null });
    else if (id === 'fuel') inv.push({ id, qty: q, fuel: q * (def.unitFuel ?? 4), durability: null });
    else if (def.stackable) inv.push({ id, qty: q, durability: null });
    else inv.push({ id, qty: 1, durability: 100 });
  }
  const derived = derive(inv, mode);
  const has = (id) => (qtyById[id] || 0) > 0;
  // 同槽替代品都算"有遮蔽/有睡眠装备"：高山帐篷可替代普通帐篷，羽绒睡袋可替代普通睡袋。
  const hasTent = has('tent') || has('alpineTent');
  const hasBag = has('bag') || has('downBag');

  const foodMeals = Math.max(0, qtyById.food || 0);
  const waterBottles = Math.max(0, qtyById.water || 0);
  const waterServings = waterBottles * (ITEMS.water.servings ?? 2);
  const fuelCans = Math.max(0, qtyById.fuel || 0);
  const fuelUnits = fuelCans * (ITEMS.fuel.unitFuel ?? 4);
  const stove = !!derived.stove;
  const cookCapacity = stove ? Math.min(foodMeals, Math.floor(fuelUnits / COOK_FUEL_UNITS)) : 0;

  // 预计续航：初始 100 饱腹/水分 + 自带食水，按各模式平路日耗估算，上坡、负重和停留会改变实际消耗。
  const foodDrain = modeDef.walkingFood ?? DAY_SATIETY_DRAIN;
  const waterDrain = modeDef.walkingWater ?? DAY_HYDRATION_DRAIN;
  // 煮食每份 +45 饱腹（比干吃多 10），受炉具与燃气格数限制。
  const foodDaysDry = (100 + foodMeals * FOOD_DRY_SATIETY) / foodDrain;
  const foodDaysCooked = (100 + (foodMeals - cookCapacity) * FOOD_DRY_SATIETY + cookCapacity * FOOD_COOKED_SATIETY) / foodDrain;
  const foodDays = round1(cookCapacity > 0 ? foodDaysCooked : foodDaysDry);
  const waterDays = round1((100 + waterServings * DRINK_HYDRATION) / waterDrain);
  const days = Math.min(foodDays, waterDays);
  const bottleneck = foodDays < waterDays ? 'food' : waterDays < foodDays ? 'water' : 'even';

  const insulation = round2(derived.insulation);
  const coldMul = round2(derived.coldMul);
  const windproof = round2(derived.windproof);
  const wetResistance = round2(derived.wetResistance);
  const lamp = !!derived.lamp;
  const lighting = lamp ? '头灯可用' : '无头灯';

  const risks = buildRisks({ mode, has, hasTent, hasBag, foodDays, waterDays, tier, massG, totalYuan, balanceYuan });
  const needsRiskConfirm = risks.some((r) => r.level === 'danger');
  const errors = ok ? [] : [String(validation.reason || '采购清单无法结算')];

  const totals = {
    mode, modeName: modeDef.name, modeId: mode,
    budgetYuan, spentYuan, totalYuan, balanceYuan,
    massG, baseMassG, limitG, itemMassG: itemsMass,
    tier: { id: tier.id, label: tier.label, speedMul: tier.speedMul, moveCostMul: tier.moveCostMul, imbalanceMul: tier.imbalanceMul, max: tier.max, blocked: !!tier.blocked },
    // 生存相关派生值
    insulation, warmth: insulation, coldMul, windproof, wetResistance,
    lamp, lighting, sat: !!derived.sat, stove, fuelCans, fuelUnits, fuelPerCan: ITEMS.fuel.unitFuel ?? 4,
    tentId: derived.tentId, tent: derived.tentId, bagId: derived.bagId, bag: derived.bagId,
    shell: !!derived.shell, down: !!derived.down, poles: !!derived.poles, grip: !!derived.grip, rope: !!derived.rope,
    kits: derived.kits || 0, repairs: derived.repairs || 0,
    foodMeals, waterBottles, waterServings, cookCapacity,
    // 预计食水续航（单位：游戏日）
    foodDays, foodDaysDry: round1(foodDaysDry), foodDaysCooked: round1(foodDaysCooked), waterDays,
    endurance: { foodDays, foodDaysDry: round1(foodDaysDry), foodDaysCooked: round1(foodDaysCooked), waterDays, days, bottleneck, cookCapacity },
    days, bottleneck,
    // 校验与风险
    ok, valid: ok, canSubmit: ok, reason: ok ? '' : errors[0], errors,
    needsRiskConfirm, risks,
    cleanCart: ok ? { ...validation.cart } : null,
    receipt: ok ? validation : null,
    lines, selectedCount: lines.reduce((n, l) => n + l.qty, 0), distinctCount: lines.length,
  };
  return totals;
}

function buildRisks({ mode, has, hasTent, hasBag, foodDays, waterDays, tier, massG, totalYuan, balanceYuan }) {
  const risks = [];
  const lethal = mode !== 'roam';
  const add = (id, level, title, text) => risks.push({ id, level, title, text });
  const missingLevel = lethal ? 'danger' : 'warn';

  if (!hasTent) add('missing-tent', missingLevel, '缺帐篷', '未选帐篷：风雪中没有遮蔽，睡眠与保暖都会大打折扣。');
  if (!hasBag) add('missing-bag', missingLevel, '缺睡袋', '未选睡袋：夜间睡眠恢复明显下降，低温时更危险。');
  if (!has('water')) add('missing-water', missingLevel, '缺饮用水', '未选饮用水：初始水分耗尽后会持续损血，请规划沿途水源。');
  else if (waterDays < 2.5) add('low-water', 'warn', '饮用水偏少', `饮用水约可支撑 ${waterDays} 游戏日（含初始水分），沿途需补水、融雪或依赖营地水源。`);
  if (!has('food')) add('missing-food', missingLevel, '缺食物', '未选压缩食品。途中无法补购，长时间饥饿会损失健康。');
  else if (foodDays < 2.5) add('low-food', 'warn', '食物偏少', `食物约可支撑 ${foodDays} 游戏日（含初始饱腹），请为下山留足口粮。`);
  if (!has('lamp')) add('missing-lamp', missingLevel, '缺头灯', '未选头灯：夜间无法照明，夜行、找路与调查都更危险。');
  if (!has('kit')) add('missing-kit', lethal ? 'warn' : 'info', '缺急救包', '未选急救包：受伤或施救队友时没有可用的处理手段。');

  // 炉具与配件：炉具缺燃气 / 有气无炉 / 未选炉具。
  if (has('stove') && !has('fuel')) add('stove-no-fuel', 'warn', '炉具缺燃气', '选了炉具但没有燃气罐：无法取暖、煮食、融雪或烘干。');
  if (has('fuel') && !has('stove')) add('fuel-no-stove', 'warn', '燃气罐无炉具', '带了燃气罐但没有炉具：无法点火，不能取暖、煮食、融雪或烘干。');
  if (!has('stove')) add('missing-stove', 'info', '未选炉具', '未选炉具：只能干吃压缩食品（+35 饱腹），无法取暖、煮食、融雪或烘干。');
  if (!has('sat') && mode === 'extreme') add('missing-sat', 'info', '未选卫星通信器', '极境没有卫星通信器：无法发起远程救援撤离，只能靠队友施救或自行下撤。');
  if (!has('poles') && !has('grip') && lethal) add('no-traction', 'info', '缺防滑与支撑', '未选登山杖与防滑套：失衡积累更高，暗冰路段更易滑倒。');

  if (tier.id === 'heavy' || tier.id === 'overload' || tier.id === 'blocked') {
    add('heavy-load', tier.id === 'blocked' ? 'warn' : 'info', '负重偏重', `总重 ${massG} g，处于「${tier.label}」档：步速 ×${tier.speedMul.toFixed(2)}、移动消耗 ×${tier.moveCostMul.toFixed(2)}、失衡 ×${tier.imbalanceMul.toFixed(2)}。`);
  }
  if (balanceYuan < 0) {
    // 预算错误由 validateCart 输出，这里不重复列为风险项。
  } else if (totalYuan > 0 && balanceYuan <= 50) {
    add('tight-budget', 'info', '预算紧张', `仅余 ${balanceYuan} 元；出发后余款封存，不可途中补购。`);
  }
  return risks;
}

/** 只返回风险提示数组（含等级/标题/文案）。 */
export function cartRisks(cart, modeId = 'trek') {
  return cartTotals(cart, modeId).risks;
}

// ───────────────────────────── 视图类 ─────────────────────────────

const TABS = ['shop', 'bag', 'fitting'];
function normalizeTab(tab) {
  const t = String(tab == null ? '' : tab).trim().toLowerCase();
  if (t === 'try' || t === 'fitting') return 'fitting';
  if (t === 'bag') return 'bag';
  return 'shop';
}

export class ShopView {
  /**
   * @param {object} [options]
   * @param {(state:object)=>void} [options.onChange] 每次采购清单变化后回调（在 setCart 与刷新之后）。
   * @param {(preset:object, cart:object, totals:object)=>void} [options.onApplyPreset]
   * @param {(previousCart:object, cart:object, totals:object)=>void} [options.onClear]
   * @param {(cart:object, previousCart:object, totals:object)=>void} [options.onUndo]
   * @param {()=>string} [options.getMode] 返回当前模式；缺省读 #mode，再缺省用内部模式（trek）。
   * @param {()=>object} [options.getCart] 返回当前采购清单；缺省用内部状态。
   * @param {(cart:object, meta:object)=>any} [options.setCart] 写入采购清单；返回 false 表示拒绝。
   * @param {(totals:object)=>void} [options.onConfirmAdventure] 点击"确认冒险出发"时回调。
   * @param {(tab:string)=>void} [options.onTabChange]
   * @param {boolean} [options.clickPreviewOnTry=true] 切到试穿页时是否点击 #previewBtn。
   * @param {Document} [options.document] 可注入文档对象（测试用）。
   */
  constructor(options = {}) {
    this.options = isObj(options) ? options : {};
    this._doc = this.options.document || (typeof document !== 'undefined' ? document : null);
    this._cart = {};
    this._mode = 'trek';
    this._category = 'all';
    this._tab = 'shop';
    this._inspectedId = 'alpineTent';
    this._selectedPreset = null;
    this._undoStack = [];
    this._adventureConfirmed = false;
    this._totals = null;
    this._lastError = null;
    this._handlers = null;
    this._mounted = false;
    this._focusKey = null;
    this._mode = this._readMode();
    this._tab = normalizeTab(this._doc && this._el('shopPanels')?.dataset?.activeTab);
  }

  // ── 基础读取 ──
  _el(id) {
    const d = this._doc;
    if (!d || typeof d.getElementById !== 'function') return null;
    try { return d.getElementById(id); } catch { return null; }
  }

  _readMode() {
    let m = null;
    if (typeof this.options.getMode === 'function') {
      try { m = this.options.getMode(); } catch { m = null; }
    }
    if (m == null) {
      const sel = this._el('mode');
      if (sel && typeof sel.value === 'string' && sel.value) m = sel.value;
    }
    if (m == null) m = this._mode;
    if (!m || !Object.hasOwn(MODES, m)) m = 'trek';
    return m;
  }

  _readCart() {
    let c;
    if (typeof this.options.getCart === 'function') {
      try { c = this.options.getCart(); } catch { c = this._cart; }
    } else {
      c = this._cart;
    }
    const norm = normalizeCart(c);
    if (typeof this.options.getCart !== 'function') this._cart = norm;
    return norm;
  }

  _writeCart(next, meta) {
    const cleanNext = normalizeCart(next);
    if (typeof this.options.setCart === 'function') {
      let res;
      try {
        res = this.options.setCart(normalizeCart(cleanNext), meta);
      } catch (err) {
        this._lastError = err && err.message ? err.message : String(err);
        return false;
      }
      if (res === false) {
        this._lastError = (res && res.reason) || '采购清单写入被拒绝';
        return false;
      }
      if (typeof this.options.getCart !== 'function') {
        this._cart = isObj(res) ? normalizeCart(res) : cleanNext;
      }
    } else {
      this._cart = cleanNext;
    }
    this._lastError = null;
    return true;
  }

  _matchPreset(cart, mode) {
    const target = positiveEntries(cart);
    for (const p of presetsForMode(mode)) {
      if (sameEntries(target, positiveEntries(p.cart))) return p.id;
    }
    return null;
  }

  _notify(name, ...args) {
    const fn = this.options[name];
    if (typeof fn !== 'function') return;
    try { fn(...args); } catch (err) { this._lastError = err && err.message ? err.message : String(err); }
  }

  // ── 生命周期 ──
  /** 绑定事件、在空清单时套用默认预设并完成首次渲染。initShop 会自动调用。 */
  mount() {
    if (this._mounted) return this;
    this._mounted = true;
    this._mode = this._readMode();
    this._bind();
    const cart = this._readCart();
    const hasAny = Object.values(cart).some((q) => num(q) > 0);
    if (!hasAny) {
      // 空清单：按模式套用默认预设（roamStarter / balanced / extreme），并写入调用方。
      this._applyDefaultPreset('default');
    } else {
      this.refresh();
    }
    this._applyTab(this._tab, { silent: true });
    return this;
  }

  destroy() {
    const d = this._doc;
    if (d && this._handlers) {
      if (typeof d.removeEventListener === 'function') {
        try { d.removeEventListener('click', this._handlers.click); } catch { /* noop */ }
        try { d.removeEventListener('change', this._handlers.change); } catch { /* noop */ }
      }
    }
    this._handlers = null;
    this._mounted = false;
    return this;
  }

  _bind() {
    const d = this._doc;
    if (!d || typeof d.addEventListener !== 'function' || this._handlers) return;
    this._handlers = {
      click: (e) => this._onClick(e),
      change: (e) => this._onChange(e),
    };
    d.addEventListener('click', this._handlers.click);
    d.addEventListener('change', this._handlers.change);
  }

  _closest(node, test) {
    let n = node;
    let guard = 0;
    while (n && guard++ < 60) {
      if (n.nodeType === 1 || n.nodeType === 9 || typeof n.getAttribute === 'function') {
        try { if (test(n)) return n; } catch { /* noop */ }
      }
      n = n.parentNode || n.parentElement || null;
    }
    return null;
  }

  _onClick(e) {
    const target = e && e.target;
    if (!target) return;
    const el = this._closest(target, (n) => {
      if (typeof n.getAttribute !== 'function') return false;
      return !!(n.getAttribute('data-shop-action') || n.getAttribute('data-shop-category') || n.getAttribute('data-shop-tab') || n.getAttribute('data-shop-preset') || n.id === 'cartUndo' || n.id === 'cartClear' || n.id === 'applyPresetBtn' || (n.classList && n.classList.contains('shop-item')));
    });
    if (!el) return;
    if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') return;
    const action = el.getAttribute('data-shop-action');
    const category = el.getAttribute('data-shop-category');
    const tab = el.getAttribute('data-shop-tab');
    const presetChip = el.getAttribute('data-shop-preset');
    const itemId = el.getAttribute('data-item-id');
    if (presetChip != null && action == null) {
      this.setPreset(presetChip);
      return;
    }
    if (tab != null && action == null && category == null) { this.setTab(tab); return; }
    if (category != null) {
      this._focusKey = { kind: 'category', value: category };
      this.setCategory(category);
      this._restoreFocus();
      return;
    }
    if (el.id === 'cartUndo' || action === 'undo') {
      this.undo();
      this._restoreFocus();
      return;
    }
    if (el.id === 'cartClear' || action === 'clear') {
      this.clearCart();
      this._restoreFocus();
      return;
    }
    if (el.id === 'applyPresetBtn' || action === 'apply-preset') {
      this.applySelectedPreset();
      this._restoreFocus();
      return;
    }
    if (action === 'confirm-adventure') {
      this.confirmAdventure();
      this._restoreFocus();
      return;
    }
    if (action === 'inc' || action === 'dec' || action === 'remove') {
      if (!itemId) return;
      this._inspectedId = itemId;
      this._focusKey = { kind: 'item', action, itemId };
      if (action === 'inc') this.inc(itemId);
      else if (action === 'dec') this.dec(itemId);
      else this.remove(itemId);
      this._restoreFocus();
      return;
    }
    if (el.classList && el.classList.contains('shop-item') && itemId && ITEMS[itemId]) {
      this._inspectedId = itemId;
      this.refresh();
    }
  }

  _onChange(e) {
    const t = e && e.target;
    if (!t || !t.id) return;
    if (t.id === 'mode') {
      this._focusKey = null;
      this.setMode(t.value, { applyDefault: true });
      return;
    }
    if (t.id === 'presetSelect') {
      this._focusKey = null;
      this.applySelectedPreset();
    }
  }

  _restoreFocus() {
    const key = this._focusKey;
    this._focusKey = null;
    const d = this._doc;
    if (!key || !d || typeof d.querySelector !== 'function') return;
    let sels = [];
    if (key.kind === 'category') sels = [`[data-shop-category="${cssEsc(key.value)}"]`];
    else if (key.kind === 'item') {
      const id = cssEsc(key.itemId);
      if (key.action === 'inc' || key.action === 'dec') sels = [`[data-shop-action="${key.action}"][data-item-id="${id}"]`, `[data-shop-action="${key.action === 'inc' ? 'dec' : 'inc'}"][data-item-id="${id}"]`];
      else sels = [`[data-shop-action="inc"][data-item-id="${id}"]`, `[data-shop-action="dec"][data-item-id="${id}"]`, '[data-shop-category="all"]'];
    }
    for (const sel of sels) {
      let el = null;
      try { el = d.querySelector(sel); } catch { el = null; }
      if (el && el.disabled !== true && typeof el.focus === 'function') {
        try { el.focus({ preventScroll: true }); } catch { try { el.focus(); } catch { /* noop */ } }
        return;
      }
    }
  }

  // ── 对外 API ──

  /** 当前采购清单（副本）。 */
  getCart() {
    return normalizeCart(this._readCart());
  }

  /** 当前模式。 */
  getMode() {
    return this._readMode();
  }

  /** 当前分类。 */
  getCategory() {
    return this._category;
  }

  /** 当前选中的预设 id（清单与预设完全一致时）或 null。 */
  getSelectedPreset() {
    return this._matchPreset(this._readCart(), this._readMode());
  }

  /** 最近一次刷新得到的完整汇总（含校验/风险/续航）。 */
  getTotals() {
    return this._totals || this.refresh();
  }

  getRisks() {
    return this.getTotals().risks || [];
  }

  needsRiskConfirm() {
    return !!this.getTotals().needsRiskConfirm;
  }

  isAdventureConfirmed() {
    return !!this._adventureConfirmed;
  }

  /** 是否已满足出发条件：通过校验，且（无高风险缺口或已确认冒险出发）。 */
  canDepart() {
    const t = this.getTotals();
    return t.ok === true && (!t.needsRiskConfirm || this._adventureConfirmed);
  }

  getDepartureState() {
    const t = this.getTotals();
    return {
      canSubmit: t.ok === true,
      canDepart: t.ok === true && (!t.needsRiskConfirm || this._adventureConfirmed),
      needsRiskConfirm: !!t.needsRiskConfirm,
      confirmed: !!this._adventureConfirmed,
      reason: t.ok ? '' : t.reason,
      totals: t,
    };
  }

  /**
   * 是否允许提交：完全由 catalog.validateCart 决定。
   * 超预算 / 超出携行上限 / 数量非法 / 超单品上限 / 同槽冲突 / 未知商品 都会返回 false。
   * 缺帐篷、缺食水等风险不阻止提交（可确认冒险出发）。
   */
  canSubmit() {
    const totals = cartTotals(this._readCart(), this._readMode());
    this._totals = totals;
    return totals.ok === true;
  }

  /** 重新读取模式/清单并刷新所有面板；返回最新汇总。 */
  refresh() {
    const d = this._doc;
    const mode = this._readMode();
    if (mode !== this._mode) {
      this._mode = mode;
      this._undoStack = [];
      this._adventureConfirmed = false;
    }
    const cart = this._readCart();
    const totals = cartTotals(cart, mode);
    this._totals = totals;
    this._selectedPreset = this._matchPreset(cart, mode);
    if (d) {
      this._renderPresets(d, mode);
      this._renderCategories(d);
      this._renderList(d, cart);
      this._renderInspect(d, cart);
      this._renderCart(d, cart);
      this._renderSummary(d, totals);
      this._renderRisks(d, totals);
      this._renderActions(d, cart);
    }
    return totals;
  }

  /** 增加一件。同槽已有其他耐用品时自动替换（可撤销）；达到单品上限则不再增加。 */
  inc(id) {
    const item = ITEMS[id];
    if (!item) return false;
    const cart = this._readCart();
    const cur = num(cart[id]);
    if (cur >= item.maxQty) return false;
    const next = normalizeCart(cart);
    let replaced = null;
    if (item.slot && !item.stackable) {
      for (const otherId of ITEM_ORDER) {
        if (otherId === id) continue;
        const other = ITEMS[otherId];
        if (other.slot === item.slot && !other.stackable && num(next[otherId]) > 0) {
          delete next[otherId];
          replaced = otherId;
        }
      }
    }
    next[id] = (cur > 0 ? Math.floor(cur) : 0) + 1;
    return this._commit(next, { source: replaced ? 'replace' : 'inc', itemId: id, replaced });
  }

  /** 减少一件；数量归零时从清单移除。 */
  dec(id) {
    if (!ITEMS[id]) return false;
    const cart = this._readCart();
    if (!Object.hasOwn(cart, id)) return false;
    const cur = num(cart[id]);
    const next = normalizeCart(cart);
    const nextQty = (cur > 0 ? Math.ceil(cur) : 0) - 1;
    if (nextQty <= 0) delete next[id];
    else next[id] = nextQty;
    return this._commit(next, { source: 'dec', itemId: id });
  }

  /** 从清单移除该商品（不论数量）。 */
  remove(id) {
    const cart = this._readCart();
    if (!Object.hasOwn(cart, id)) return false;
    const next = normalizeCart(cart);
    delete next[id];
    return this._commit(next, { source: 'remove', itemId: id });
  }

  /** 直接设定某商品数量（0 表示移除）；非法数量会被拒绝，不写入。 */
  setQty(id, qty) {
    const item = ITEMS[id];
    if (!item) return false;
    if (!Number.isInteger(qty) || qty < 0 || qty > item.maxQty) return false;
    const next = normalizeCart(this._readCart());
    if (qty === 0) delete next[id];
    else {
      if (item.slot && !item.stackable) {
        for (const otherId of ITEM_ORDER) if (otherId !== id && ITEMS[otherId].slot === item.slot && !ITEMS[otherId].stackable) delete next[otherId];
      }
      next[id] = qty;
    }
    return this._commit(next, { source: 'set', itemId: id });
  }

  /** 整体替换清单（可撤销）。 */
  replaceCart(cart, { pushUndo = true, source = 'replace-cart' } = {}) {
    return this._commit(normalizeCart(cart), { source, pushUndo });
  }

  /** 套用预设。预设必须属于当前模式，否则拒绝并返回 false。 */
  setPreset(id) {
    const mode = this._readMode();
    const preset = presetById(id);
    if (!preset || preset.mode !== mode) return false;
    if (mode !== this._mode) { this._mode = mode; this._undoStack = []; }
    const current = this._readCart();
    if (this._matchPreset(current, mode) === preset.id && sameEntries(positiveEntries(current), positiveEntries(preset.cart))) {
      this.refresh();
      return true;
    }
    return this._applyPreset(preset, { source: 'preset', pushUndo: true });
  }

  /** 套用当前模式的默认预设（roamStarter / balanced / extreme）。 */
  applyDefaultPreset() {
    return this._applyDefaultPreset('preset');
  }

  _applyDefaultPreset(source) {
    const mode = this._readMode();
    const preset = defaultPresetFor(mode);
    if (!preset) return false;
    return this._applyPreset(preset, { source, pushUndo: false });
  }

  _applyPreset(preset, { source = 'preset', pushUndo = true } = {}) {
    const mode = this._readMode();
    if (!preset || preset.mode !== mode) return false;
    if (mode !== this._mode) { this._mode = mode; this._undoStack = []; }
    return this._commit(normalizeCart(preset.cart), { source, pushUndo, preset });
  }

  /** 套用 #presetSelect 当前选中的预设（未选时回退到当前模式默认预设）。 */
  applySelectedPreset() {
    const sel = this._el('presetSelect');
    const mode = this._readMode();
    let id = sel && typeof sel.value === 'string' ? sel.value : '';
    let preset = id ? presetById(id) : null;
    if (!preset || preset.mode !== mode) preset = defaultPresetFor(mode);
    if (!preset) return false;
    return this.setPreset(preset.id);
  }

  /** 清空清单（可撤销）。空清单时返回 false。 */
  clearCart() {
    const cart = this._readCart();
    if (!Object.keys(cart).some((id) => cart[id] !== 0 && cart[id] != null)) {
      this.refresh();
      return false;
    }
    return this._commit({}, { source: 'clear' });
  }

  /** 撤销上一步（增减、替换、移除、套用预设、清空）。 */
  undo() {
    if (!this._undoStack.length) return false;
    const target = this._undoStack.pop();
    return this._commit(target, { source: 'undo', pushUndo: false });
  }

  /** 是否有可撤销的操作。 */
  canUndo() {
    return this._undoStack.length > 0;
  }

  /** 确认带着风险缺口出发（不改变清单；由调用方在 onConfirmAdventure 里真正提交）。 */
  confirmAdventure() {
    const totals = this.refresh();
    if (!totals.ok) return false;
    this._adventureConfirmed = true;
    this.refresh();
    this._notify('onConfirmAdventure', totals);
    return true;
  }

  /** 切换模式；默认套用该模式默认预设并清空撤销栈（重复调用同一模式也会重新套用默认预设）。 */
  setMode(mode, { applyDefault = true } = {}) {
    if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) return false;
    const sel = this._el('mode');
    if (sel && sel.value !== mode) { try { sel.value = mode; } catch { /* noop */ } }
    const changed = mode !== this._mode;
    this._mode = mode;
    if (changed) {
      this._undoStack = [];
      this._adventureConfirmed = false;
      this._selectedPreset = null;
    }
    if (applyDefault) {
      const preset = defaultPresetFor(mode);
      if (preset && this._matchPreset(this._readCart(), mode) === preset.id) { this.refresh(); return true; }
      return this._applyDefaultPreset('mode');
    }
    this.refresh();
    return true;
  }

  /** 切换商品分类（all/shelter/wear/cook/food/tools/medical/light）。 */
  setCategory(category) {
    this._category = SHOP_CATEGORIES.some((c) => c.id === category) ? category : 'all';
    this.refresh();
    return this._category;
  }

  /** 切换手机分页（shop/bag/try|fitting）。只改 #shopPanels.dataset.activeTab 与按钮状态，不隐藏面板。 */
  setTab(tab) {
    return this._applyTab(normalizeTab(tab), { silent: false });
  }

  _applyTab(tab, { silent = false } = {}) {
    const t = normalizeTab(tab);
    this._tab = t;
    const d = this._doc;
    if (d) {
      const panels = this._el('shopPanels');
      if (panels && panels.dataset) {
        panels.dataset.activeTab = t;
        // 同时写一份 data-shop-panel，兼容按面板名读取的样式/测试；CSS 以 data-active-tab 为准。
        panels.dataset.shopPanel = t;
      }
      const btns = typeof d.querySelectorAll === 'function' ? d.querySelectorAll('[data-shop-tab]') : [];
      for (const btn of Array.from(btns || [])) {
        const on = normalizeTab(btn.getAttribute('data-shop-tab')) === t;
        if (btn.classList) btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      }
      const panelEls = typeof d.querySelectorAll === 'function' ? d.querySelectorAll('#shopPanels [data-shop-panel]') : [];
      for (const p of Array.from(panelEls || [])) {
        if (p === panels) continue;
        const on = p.getAttribute('data-shop-panel') === t || (t === 'shop' && p.getAttribute('data-shop-panel') === 'shop');
        if (p.classList) p.classList.toggle('active', on);
      }
      if (t === 'fitting' && !silent && this.options.clickPreviewOnTry !== false) {
        const preview = this._el('previewBtn');
        if (preview && typeof preview.click === 'function') { try { preview.click(); } catch { /* noop */ } }
      }
    }
    if (!silent) this._notify('onTabChange', t);
    return t;
  }

  getTab() {
    return this._tab;
  }

  // ── 写入与通知 ──
  _commit(next, { source = 'edit', pushUndo = true, preset = null, ...extra } = {}) {
    const prev = normalizeCart(this._readCart());
    const target = normalizeCart(next);
    if (pushUndo) {
      this._undoStack.push(prev);
      if (this._undoStack.length > MAX_UNDO) this._undoStack.shift();
    }
    const ok = this._writeCart(target, { mode: this._mode, source, ...extra });
    if (!ok) {
      if (pushUndo) this._undoStack.pop();
      this.refresh();
      return false;
    }
    const cart = this._readCart();
    this._adventureConfirmed = false;
    const totals = this.refresh();
    this._notify('onChange', { cart: normalizeCart(cart), previous: prev, mode: this._mode, totals, source });
    if (preset) this._notify('onApplyPreset', preset, normalizeCart(cart), totals);
    if (source === 'clear') this._notify('onClear', prev, normalizeCart(cart), totals);
    if (source === 'undo') this._notify('onUndo', normalizeCart(cart), prev, totals);
    return true;
  }

  // ── 渲染 ──
  _renderPresets(d, mode) {
    const sel = this._el('presetSelect');
    if (!sel) return;
    const presets = presetsForMode(mode);
    const opts = ['<option value="">选择预设…</option>'];
    for (const p of presets) {
      const q = presetQuote(p);
      const note = p.id === (DEFAULT_PRESET_BY_MODE[mode] || '') ? '默认' : '';
      opts.push(`<option value="${esc(p.id)}">${esc(p.name)} · ¥${fmtInt(q.totalYuan)} · ${fmtKg(q.massG)}${note ? ' · ' + note : ''}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.setAttribute('data-mode', mode);
    const want = this._selectedPreset && presets.some((p) => p.id === this._selectedPreset) ? this._selectedPreset : '';
    try { sel.value = want; } catch { /* noop */ }
    if (sel.value !== want) { try { sel.value = ''; } catch { /* noop */ } }
    const btn = this._el('applyPresetBtn');
    if (btn) { btn.disabled = presets.length === 0; btn.setAttribute('aria-disabled', presets.length === 0 ? 'true' : 'false'); }
    const chips = this._el('gearPresetChips');
    if (chips) {
      chips.innerHTML = presets.map((p) => {
        const on = p.id === this._selectedPreset;
        return `<button type="button" class="gear-preset-chip${on ? ' active' : ''}" data-shop-preset="${esc(p.id)}" aria-pressed="${on ? 'true' : 'false'}">${esc(p.name)}</button>`;
      }).join('');
    }
  }

  _renderCategories(d) {
    const box = this._el('shopCategories');
    if (!box) return;
    if (!SHOP_CATEGORIES.some((c) => c.id === this._category)) this._category = 'all';
    box.innerHTML = SHOP_CATEGORIES.map((c) => {
      const on = c.id === this._category;
      return `<button type="button" class="shop-cat${on ? ' active' : ''}" role="tab" data-shop-category="${c.id}" data-category="${c.id}" aria-selected="${on ? 'true' : 'false'}" aria-pressed="${on ? 'true' : 'false'}">${esc(c.name)}</button>`;
    }).join('');
  }

  _renderList(d, cart) {
    const box = this._el('shopList');
    if (!box) return;
    const ids = this._category === 'all' ? ITEM_ORDER.slice() : ITEM_ORDER.filter((id) => ITEM_CATEGORY[id] === this._category);
    if (!ids.length) {
      box.innerHTML = '<div class="empty-state shop-empty"><b>此分类暂无商品</b><span>切换到“全部”查看完整货架。</span></div>';
      return;
    }
    box.innerHTML = ids.map((id) => this._itemCard(id, cart)).join('');
  }

  _itemCard(id, cart) {
    const item = ITEMS[id];
    const raw = cart[id];
    const qty = num(raw);
    const present = Object.hasOwn(cart, id) && raw !== 0 && raw != null;
    const cat = SHOP_CATEGORIES.find((c) => c.id === ITEM_CATEGORY[id]);
    const altId = ITEM_ORDER.find((o) => o !== id && ITEMS[o].slot === item.slot && !ITEMS[o].stackable);
    const replace = !!(altId && num(cart[altId]) > 0 && item.slot && !item.stackable && qty <= 0);
    const atMax = qty >= item.maxQty;
    const decDisabled = !present;
    const incDisabled = atMax;
    const incLabel = replace ? `用${item.name}替换${ITEMS[altId].name}` : `增加${item.name}`;
    const state = qty > 0 ? 'in-cart' : replace ? 'replace' : 'none';
    const warn = item.warn ? `<p class="shop-item-warn">${esc(item.warn)}</p>` : '';
    const inspected = this._inspectedId === id;
    const icon = GEAR_ICONS[id] || '';
    const massLabel = item.massG >= 1000 ? `${(item.massG / 1000).toFixed(1)}kg` : `${item.massG}g`;
    return `<article class="shop-item${qty > 0 ? ' in-cart' : ''}${atMax ? ' at-max' : ''}${inspected ? ' inspected' : ''}" role="listitem" data-item-id="${esc(id)}" data-category="${esc(ITEM_CATEGORY[id] || '')}" data-slot="${esc(item.slot || '')}" data-qty="${esc(String(qty))}" data-max="${item.maxQty}" data-in-cart="${qty > 0 ? 'true' : 'false'}" data-state="${state}">`
      + `<span class="shop-item-icon">${icon}</span>`
      + `<div class="shop-item-main">`
      + `<div class="shop-item-head"><h3 class="shop-item-name">${esc(item.name)}</h3><span class="shop-item-tag">${esc(cat ? cat.name : '')}</span><span class="shop-item-price-inline"><span class="price">¥${item.priceYuan}</span><span class="shop-item-mass">${massLabel}</span></span></div>`
      + `<p class="shop-item-desc">${esc(item.desc)}</p>${warn}`
      + `<details class="shop-item-more"><summary>细节与对比 · ${esc(itemUnitText(item))}</summary><p class="shop-item-diff">${esc(itemCompareText(id, this._mode))}</p></details>`
      + `</div>`
      + `<div class="shop-item-qty" role="group" aria-label="${esc(item.name)}数量">`
      + `<button type="button" class="qty-btn qty-minus" data-shop-action="dec" data-item-id="${esc(id)}" aria-label="减少${esc(item.name)}"${decDisabled ? ' disabled aria-disabled="true"' : ''}>−</button>`
      + `<span class="qty-value" data-qty="${esc(String(qty))}" aria-live="polite">${esc(String(qty))}</span>`
      + `<button type="button" class="qty-btn qty-plus${replace ? ' qty-replace' : ''}" data-shop-action="inc" data-item-id="${esc(id)}" aria-label="${esc(incLabel)}" title="${esc(incLabel)}"${incDisabled ? ' disabled aria-disabled="true"' : ''}>＋</button>`
      + `</div></article>`;
  }

  _renderInspect(d, cart) {
    const box = this._el('shopInspectBar');
    if (!box) return;
    const id = ITEMS[this._inspectedId] ? this._inspectedId : ITEM_ORDER[0];
    const item = ITEMS[id];
    if (!item) return;
    const qty = num(cart[id]);
    const atMax = qty >= item.maxQty;
    const altId = ITEM_ORDER.find((o) => o !== id && ITEMS[o].slot === item.slot && !ITEMS[o].stackable);
    const replace = !!(altId && num(cart[altId]) > 0 && item.slot && !item.stackable && qty <= 0);
    const icon = GEAR_ICONS[id] || '';
    const warn = item.warn ? ` · ${item.warn}` : '';
    box.innerHTML = `<span class="inspect-icon">${icon}</span>`
      + `<div class="inspect-info">`
      + `<div class="inspect-head"><strong>${esc(item.name)}</strong><span>¥${item.priceYuan} · ${item.massG} g · ${esc(itemUnitText(item))}</span></div>`
      + `<p>${esc(item.desc)}${esc(warn)}</p>`
      + `</div>`
      + `<div class="inspect-ctrl">`
      + `<button type="button" class="qty-btn" data-shop-action="dec" data-item-id="${esc(id)}" aria-label="减少${esc(item.name)}"${qty <= 0 ? ' disabled aria-disabled="true"' : ''}>−</button>`
      + `<span class="inspect-qty">${esc(String(qty))}</span>`
      + `<button type="button" class="qty-btn qty-plus${replace ? ' qty-replace' : ''}" data-shop-action="inc" data-item-id="${esc(id)}" aria-label="增加${esc(item.name)}"${atMax ? ' disabled aria-disabled="true"' : ''}>＋</button>`
      + `</div>`;
  }

  _renderCart(d, cart) {
    const box = this._el('cartList');
    if (!box) return;
    const rows = [];
    for (const id of ITEM_ORDER) {
      if (!Object.hasOwn(cart, id)) continue;
      const raw = cart[id];
      if (raw === 0 || raw == null) continue;
      const item = ITEMS[id];
      const q = num(raw);
      const cat = SHOP_CATEGORIES.find((c) => c.id === ITEM_CATEGORY[id]);
      const badQty = !(Number.isInteger(raw) && raw > 0 && raw <= item.maxQty);
      const atMax = q >= item.maxQty;
      const subtotal = item.priceYuan * q;
      const mass = item.massG * q;
      const flag = badQty ? '<span class="cart-flag">数量非法</span>' : '';
      rows.push(`<div class="cart-row${badQty ? ' invalid' : ''}" data-item-id="${esc(id)}" data-qty="${esc(String(raw))}" data-category="${esc(ITEM_CATEGORY[id] || '')}" data-invalid="${badQty ? 'true' : 'false'}">`
        + `<div class="cart-main"><div class="cart-title"><b class="cart-name">${esc(item.name)}</b><span class="cart-tag">${esc(cat ? cat.name : '')}</span>${flag}</div>`
        + `<div class="cart-meta"><span class="price">¥${item.priceYuan}</span><span class="cart-times">×${esc(String(raw))}</span><span class="cart-mass">${fmtInt(mass)} g</span><span class="cart-subtotal">小计 ¥${fmtInt(subtotal)}</span></div></div>`
        + `<div class="cart-actions"><button type="button" class="qty-btn qty-minus" data-shop-action="dec" data-item-id="${esc(id)}" aria-label="减少${esc(item.name)}">−</button>`
        + `<button type="button" class="qty-btn qty-plus" data-shop-action="inc" data-item-id="${esc(id)}" aria-label="增加${esc(item.name)}"${atMax ? ' disabled aria-disabled="true"' : ''}>＋</button>`
        + `<button type="button" class="cart-remove" data-shop-action="remove" data-item-id="${esc(id)}" aria-label="移除${esc(item.name)}">移除</button></div></div>`);
    }
    for (const [id, raw] of Object.entries(cart)) {
      if (Object.hasOwn(ITEMS, id)) continue;
      if (raw === 0 || raw == null) continue;
      rows.push(`<div class="cart-row cart-row-invalid" data-item-id="${esc(id)}" data-qty="${esc(String(raw))}" data-invalid="true">`
        + `<div class="cart-main"><div class="cart-title"><b class="cart-name">未知商品：${esc(id)}</b><span class="cart-flag">目录中不存在</span></div><div class="cart-meta">无法计价，无法结算</div></div>`
        + `<div class="cart-actions"><button type="button" class="cart-remove" data-shop-action="remove" data-item-id="${esc(id)}" aria-label="移除${esc(id)}">移除</button></div></div>`);
    }
    if (!rows.length) {
      box.innerHTML = '<p class="empty-state bag-empty"><b>背包还是空的</b><span>从货架挑选装备，或先套用一份预设清单。</span></p>';
      return;
    }
    box.innerHTML = rows.join('');
  }

  _renderSummary(d, t) {
    const box = this._el('shopSummary');
    if (!box) return;
    const neg = t.balanceYuan < 0;
    const verdict = !t.ok ? 'blocked' : t.needsRiskConfirm ? 'warn' : 'ok';
    const dangerCount = t.risks.filter((r) => r.level === 'danger').length;
    const warnCount = t.risks.filter((r) => r.level === 'warn').length;
    let verdictText;
    if (verdict === 'blocked') verdictText = `无法出发：${t.errors[0] || '采购清单未通过校验'}`;
    else if (verdict === 'warn') verdictText = this._adventureConfirmed ? `已确认冒险出发 · 仍有 ${dangerCount} 项高风险缺口` : `有 ${dangerCount} 项高风险缺口 · 可点背包核对或直接出发`;
    else if (t.mode === 'trek') {
      const reminder = warnCount ? `有 ${warnCount} 项行前提醒` : '强风雪消耗更快';
      verdictText = `口粮 ${t.foodMeals} 份 · 按晴天平路估算 · ${reminder}`;
    } else if (warnCount > 0) verdictText = `配置可用 · 有 ${warnCount} 项行前提醒`;
    else verdictText = '配置完整，随时可出发';
    const bagBadge = this._el('bagCountBadge');
    const totalQty = (t.lines || []).reduce((acc, l) => acc + (num(l.qty) || 0), 0);
    if (bagBadge) {
      bagBadge.textContent = totalQty > 0 ? String(totalQty) : '';
    }
    const label = this._el('titlePackLabel');
    if (label) {
      label.textContent = t.mode === 'trek' ? `口粮 ${t.foodMeals} 份 · 风雪天多留余量` : '当前行囊';
    }
    const titlePack = this._el('titlePackSummary');
    if (titlePack) {
      const presetObj = this._selectedPreset ? presetById(this._selectedPreset) : null;
      const packLabel = presetObj ? presetObj.name : `自配 ${totalQty} 件`;
      const warnTag = verdict === 'blocked' ? ' · 需调整' : verdict === 'warn' ? ` · ${dangerCount} 项缺口` : '';
      titlePack.textContent = `${packLabel} · ${fmtKg(t.massG)} · 余 ¥${fmtInt(t.balanceYuan)}${warnTag}`;
      titlePack.dataset.verdict = verdict;
    }
    const tentPart = t.tentId === 'alpineTent' ? '高山帐篷 0.22' : t.tentId === 'tent' ? '普通帐篷 0.12' : '无帐篷 0';
    const shellPart = t.shell ? '冲锋衣 0.16' : '无冲锋衣 0';
    const foodMode = t.cookCapacity > 0 ? `可煮 ${t.cookCapacity} 餐 · 全干吃约 ${t.endurance.foodDaysDry} 天` : '无炉具/燃气，只能干吃';
    const foodText = `约 ${t.foodDays} 游戏日（${t.cookCapacity > 0 ? '含煮食' : '干吃'}）`;
    const waterText = `约 ${t.waterDays} 游戏日`;
    const tight = t.bottleneck === 'food' ? '食粮先见底' : t.bottleneck === 'water' ? '饮水先见底' : '食水同步';
    const satPart = t.sat ? '已带卫星通信器（可撤离一次）' : '未带卫星通信器';
    const satShort = t.sat ? ' · 卫星' : '';
    box.innerHTML = ''
      + `<div class="summary-cell summary-key${neg ? ' is-negative' : ''}" data-sum="balance" data-value="${t.balanceYuan}" data-negative="${neg ? 'true' : 'false'}" title="预算 ¥${fmtInt(t.budgetYuan)} · 已花 ¥${fmtInt(t.totalYuan)}"><span>余额</span><b>¥${fmtInt(t.balanceYuan)}</b><small class="summary-sub">花 ¥${fmtInt(t.totalYuan)} / ¥${fmtInt(t.budgetYuan)}</small></div>`
      + `<div class="summary-cell summary-key${t.tier.blocked ? ' is-negative' : ''}" data-sum="mass" data-value="${t.massG}" data-base-mass="${t.baseMassG}" title="含基础装备 ${t.baseMassG} g · 移动消耗 ×${t.tier.moveCostMul.toFixed(2)} · 失衡 ×${t.tier.imbalanceMul.toFixed(2)}"><span>总重</span><b>${fmtKg(t.massG)}</b><small class="summary-sub" data-sum="tier" data-value="${esc(t.tier.id)}">${esc(t.tier.label)} · 步速 ×${t.tier.speedMul.toFixed(2)}</small></div>`
      + `<div class="summary-strip" aria-label="装备能力与续航">`
      + `<span data-sum="insulation" data-value="${t.insulation}" title="体温消耗 ×${t.coldMul.toFixed(2)}">保暖 <b>${t.insulation.toFixed(2)}</b></span>`
      + `<span data-sum="windproof" data-value="${t.windproof}" title="${esc(tentPart)} + ${esc(shellPart)}">抗风 <b>${t.windproof.toFixed(2)}</b></span>`
      + `<span data-sum="light" data-value="${t.lamp ? 'true' : 'false'}" title="${esc(satPart)}"><b>${esc(t.lighting)}${satShort}</b></span>`
      + `<span data-sum="food" data-value="${t.foodDays}" title="${t.foodMeals} 份 · ${esc(foodMode)}">食 <b>约${t.foodDays}天</b></span>`
      + `<span data-sum="water" data-value="${t.waterDays}" title="${t.waterBottles} 瓶可喝 ${t.waterServings} 次 · ${esc(tight)}">水 <b>约${t.waterDays}天</b></span>`
      + `</div>`
      + `<div class="summary-verdict" data-sum="verdict" data-verdict="${verdict}" data-confirmed="${this._adventureConfirmed ? 'true' : 'false'}">${esc(verdictText)}</div>`;
  }

  _renderRisks(d, t) {
    const box = this._el('shopRisks');
    if (!box) return;
    const parts = [];
    for (const err of t.errors) parts.push(`<div class="risk-item danger error" data-risk-id="validation" data-level="error"><b>无法出发</b> ${esc(err)}</div>`);
    for (const r of t.risks) {
      parts.push(`<div class="risk-item ${esc(r.level)}" data-risk-id="${esc(r.id)}" data-level="${esc(r.level)}"><b>${esc(r.title)}</b> ${esc(r.text)}</div>`);
    }
    if (t.needsRiskConfirm) {
      if (this._adventureConfirmed) {
        parts.push('<div class="risk-item ok" data-risk-id="adventure-confirmed"><b>已确认冒险出发</b> 你选择带着缺口进入山里，请自行承担风险；仍可继续调整清单。</div>');
      } else {
        parts.push('<button type="button" class="btn-ghost btn-small risk-confirm" data-shop-action="confirm-adventure">确认冒险出发</button>');
      }
    }
    if (!t.errors.length && !t.risks.length) {
      parts.push('<div class="risk-item ok" data-risk-id="all-clear"><b>配置完整</b> 未发现装备缺口或超限风险，可安心出发。</div>');
    } else if (!t.errors.length && !t.needsRiskConfirm && !this._adventureConfirmed) {
      parts.push('<div class="risk-item ok" data-risk-id="soft-clear"><b>校验通过</b> 仅有提醒项，不阻止出发。</div>');
    }
    if (this._lastError) parts.push(`<div class="risk-item danger error" data-risk-id="runtime" data-level="error"><b>写入失败</b> ${esc(this._lastError)}</div>`);
    box.innerHTML = parts.join('');
  }

  _renderActions(d, cart) {
    const undoBtn = this._el('cartUndo') || this._q('[data-shop-action="undo"]');
    if (undoBtn) {
      const off = this._undoStack.length === 0;
      undoBtn.disabled = off;
      undoBtn.setAttribute('aria-disabled', off ? 'true' : 'false');
    }
    const clearBtn = this._el('cartClear') || this._q('[data-shop-action="clear"]');
    if (clearBtn) {
      const off = !Object.keys(cart).some((id) => cart[id] !== 0 && cart[id] != null);
      clearBtn.disabled = off;
      clearBtn.setAttribute('aria-disabled', off ? 'true' : 'false');
    }
  }

  _q(sel) {
    const d = this._doc;
    if (!d || typeof d.querySelector !== 'function') return null;
    try { return d.querySelector(sel); } catch { return null; }
  }
}

// ───────────────────────────── 小工具 ─────────────────────────────
function positiveEntries(cart) {
  const out = [];
  if (!isObj(cart)) return out;
  for (const id of ITEM_ORDER) {
    if (!Object.hasOwn(cart, id)) continue;
    const q = cart[id];
    if (Number.isInteger(q) && q > 0) out.push([id, q]);
  }
  return out;
}
function sameEntries(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  return true;
}
function cssEsc(v) {
  return String(v == null ? '' : v).replace(/["\\]/g, '\\$&');
}

/** 创建并挂载采购视图；DOM 缺失时仍可当作无头控制器使用。 */
export function initShop(options = {}) {
  const view = new ShopView(options);
  view.mount();
  return view;
}

export default initShop;
