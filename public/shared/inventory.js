// 实例库存：每个物件拥有唯一 uid；数量、半份水、燃气与耐久独立记账。
import { ITEMS, BASE_MASS_G, LIMIT_G, itemMass, derive, massTier } from './catalog.js';

export function makeUidFactory(start = 0) {
  let n = start;
  return (prefix = 'it') => `${prefix}-${++n}`;
}

export function createInventory(cart, ownerId, nextUid = makeUidFactory()) {
  const inv = [];
  for (const [id, qty] of Object.entries(cart || {})) {
    const def = ITEMS[id];
    if (!def || !Number.isInteger(qty) || qty <= 0) continue;
    if (id === 'fuel') {
      for (let i = 0; i < qty; i++)
        inv.push({ uid: nextUid('fuel'), id, ownerId, qty: 1, fuel: def.unitFuel, durability: null, deployed: false });
    } else if (id === 'water') {
      for (let i = 0; i < qty; i++)
        inv.push({ uid: nextUid('water'), id, ownerId, qty: 1, servings: def.servings, durability: null, deployed: false });
    } else if (def.stackable) {
      inv.push({ uid: nextUid(id), id, ownerId, qty, durability: null, deployed: false });
    } else {
      inv.push({
        uid: nextUid(id), id, ownerId, qty: 1, durability: def.durable ? 100 : null,
        deployed: false, fuel: null, servings: null,
      });
    }
  }
  return inv;
}

export function totalMass(inv) {
  return BASE_MASS_G + (inv || []).reduce((n, i) => n + itemMass(i), 0);
}

export function addableByMass(inv, addG) {
  return totalMass(inv) + addG <= LIMIT_G;
}

export function findItem(inv, uid) {
  return inv.find((i) => i.uid === uid);
}

export function qtyOf(inv, id) {
  return inv.filter((i) => i.id === id).reduce((n, i) => n + (i.qty ?? 1), 0);
}

export function countKind(inv, kind) {
  return inv.filter((i) => ITEMS[i.id]?.kind === kind && (i.qty ?? 1) > 0).length;
}

// 消耗可堆叠物：跨同类堆叠扣减，返回是否成功（失败不改动）。
export function consume(inv, id, n = 1) {
  if (!Number.isInteger(n) || n < 1) return false;
  const stacks = inv.filter((i) => i.id === id && (i.qty ?? 0) >= 1);
  if (stacks.reduce((s, i) => s + i.qty, 0) < n) return false;
  let left = n;
  for (const s of stacks) {
    const take = Math.min(left, s.qty);
    s.qty -= take;
    left -= take;
    if (s.qty <= 0) inv.splice(inv.indexOf(s), 1);
    if (!left) break;
  }
  return true;
}

export function addStack(inv, id, qty, ownerId, nextUid) {
  const def = ITEMS[id];
  if (!def || !Number.isInteger(qty) || qty <= 0) return false;
  const isPlainStack = def.stackable && def.id !== 'fuel';
  if (isPlainStack) {
    const existing = inv.find((i) => i.id === id && i.qty > 0);
    if (existing) existing.qty += qty;
    else inv.push({ uid: nextUid(id), id, ownerId, qty, durability: null, deployed: false });
    return true;
  }
  for (let i = 0; i < qty; i++) {
    if (id === 'fuel') inv.push({ uid: nextUid('fuel'), id, ownerId, qty: 1, fuel: def.unitFuel, durability: null, deployed: false });
    else if (id === 'water') inv.push({ uid: nextUid('water'), id, ownerId, qty: 1, servings: def.servings, durability: null, deployed: false });
    else inv.push({ uid: nextUid(id), id, ownerId, qty: 1, durability: def.durable ? 100 : null, deployed: false });
  }
  return true;
}

export function consumeFuel(inv, units = 1) {
  if (!Number.isInteger(units) || units < 1) return false;
  const cans = inv.filter((i) => i.id === 'fuel' && (i.fuel ?? 0) > 0);
  if (cans.reduce((s, i) => s + i.fuel, 0) < units) return false;
  let left = units;
  for (const c of cans) {
    const take = Math.min(left, c.fuel);
    c.fuel -= take;
    left -= take;
    if (!left) break;
  }
  return true;
}

export function fuelOf(inv) {
  return inv.filter((i) => i.id === 'fuel').reduce((s, i) => s + (i.fuel ?? 0), 0);
}

export function drinkHalf(inv) {
  const bottle = inv.find((i) => i.id === 'water' && (i.servings ?? 0) > 0);
  if (!bottle) return false;
  bottle.servings -= 1;
  return true;
}

export function addWaterServings(inv, servings, ownerId, nextUid, { allowNewBottle = false } = {}) {
  let left = servings;
  if (!Number.isInteger(left) || left <= 0) return { added: 0, reason: '无效水量' };
  // 只用现有瓶子的空位；融雪可在有炉具时生成新瓶。
  for (const b of inv.filter((i) => i.id === 'water')) {
    const room = 2 - (b.servings ?? 0);
    if (room <= 0) continue;
    const take = Math.min(left, room, Math.max(0, Math.floor((LIMIT_G - totalMass(inv)) / 500)));
    if (take > 0) {
      b.servings += take;
      left -= take;
    }
    if (!left) break;
  }
  if (left > 0 && allowNewBottle) {
    while (left > 0 && totalMass(inv) + Math.min(2, left) * 500 <= LIMIT_G) {
      const take = Math.min(2, left);
      const bottle = { uid: nextUid('water'), id: 'water', ownerId, qty: 1, servings: take, durability: null, deployed: false };
      inv.push(bottle);
      left -= take;
    }
  }
  return { added: servings - left, remaining: left };
}

export function damageItem(inst, amount) {
  if (!inst || inst.durability == null || !(amount > 0)) return 0;
  const before = inst.durability;
  inst.durability = Math.max(0, Math.min(100, inst.durability - amount));
  return before - inst.durability;
}

export function repairItem(inst, amount = 40) {
  if (!inst || inst.durability == null || inst.durability >= 100) return 0;
  const before = inst.durability;
  inst.durability = Math.min(100, inst.durability + amount);
  return inst.durability - before;
}

// 转移整件或部分堆叠；任何失败返回原因且双方不变。
export function transferItem(fromInv, toInv, uid, qty = 1, { allowDeployed = false, nextUid } = {}) {
  const item = findItem(fromInv, uid);
  if (!item) return { ok: false, reason: '物品不存在或已转移' };
  const def = ITEMS[item.id];
  const isPlainStack = def.stackable && def.id !== 'fuel';
  if (!allowDeployed && item.deployed) return { ok: false, reason: '已部署的帐篷不能转交' };
  if (!isPlainStack) qty = 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > (item.qty ?? 1)) return { ok: false, reason: '转移数量非法' };
  const moveMass = def.id === 'water' ? 500 * (item.servings ?? 0) * qty : def.massG * qty;
  if (totalMass(toInv) + moveMass > LIMIT_G) return { ok: false, reason: `对方负重超限（需 ${moveMass} g）` };
  let moved;
  if (isPlainStack && qty < item.qty) {
    item.qty -= qty;
    const existing = toInv.find((i) => i.id === item.id && i.qty > 0);
    if (existing) {
      existing.qty += qty;
      moved = existing;
    } else {
      moved = { uid: nextUid?.(item.id) ?? 'transferred-' + item.uid + '-' + item.qty, id: item.id, ownerId: item.ownerId, qty, durability: null, deployed: false };
      toInv.push(moved);
    }
  } else {
    fromInv.splice(fromInv.indexOf(item), 1);
    moved = item;
    // 整件转移：水、燃气等唯一实例原样移动，不合并、不复制。
    const existing = isPlainStack ? toInv.find((i) => i.id === item.id && i.qty > 0) : null;
    if (existing) {
      existing.qty += item.qty;
      moved = existing;
    } else toInv.push(item);
  }
  return { ok: true, moved, qty, massG: moveMass };
}

export function dropItem(inv, uid, qty = 1, nextUid) {
  const item = findItem(inv, uid);
  if (!item) return { ok: false, reason: '物品不存在' };
  if (item.deployed) return { ok: false, reason: '已部署的帐篷不能丢弃' };
  const def = ITEMS[item.id];
  const isPlainStack = def.stackable && def.id !== 'fuel';
  if (!isPlainStack) qty = 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > (item.qty ?? 1)) return { ok: false, reason: '丢弃数量非法' };
  if (isPlainStack && qty < item.qty) {
    item.qty -= qty;
    return { ok: true, item: { ...item, uid: nextUid?.(item.id) ?? 'drop-' + item.uid + '-' + item.qty, qty, ownerId: item.ownerId } };
  }
  inv.splice(inv.indexOf(item), 1);
  return { ok: true, item };
}

export function equipmentSummary(inv, mode = 'trek') {
  return derive(inv, mode);
}
