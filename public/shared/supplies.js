import { camps, distance } from './progress.js';
export const LOADOUTS = {
  light: { label: '轻装徒步', speedMul: 1.1, startSupplies: 2, maxSupplies: 4, coldMul: 1.1 },
  balanced: { label: '均衡常规', speedMul: 1, startSupplies: 3, maxSupplies: 6, coldMul: 1 },
  heavy: { label: '重装领队', speedMul: 0.92, startSupplies: 5, maxSupplies: 8, coldMul: 0.85 },
};
export const modes = {
  roam: { name: '风景漫游', pace: 14, cold: 0.8, fatigue: 0.12, stock: 2 },
  trek: { name: '沉浸穿越', pace: 6.65, cold: 1, fatigue: 1, stock: 2 },
  extreme: { name: '极境挑战', pace: 3.65, cold: 1.15, fatigue: 1.25, stock: 1 },
};
export function inventory(pack, mode) {
  return {
    food: LOADOUTS[pack].startSupplies,
    cap: LOADOUTS[pack].maxSupplies,
    boxes: camps.map(() => modes[mode].stock),
    hotUntil: 0,
  };
}
export function collect(bag, p) {
  const i = camps.findIndex((w) => distance(w, p) < 40);
  if (i < 0) return 0;
  const n = Math.min(bag.cap - bag.food, bag.boxes[i]);
  bag.food += n;
  bag.boxes[i] -= n;
  return n;
}
export function meal(bag, now) {
  if (bag.hotUntil > now) return '热食还在回温';
  if (!bag.food) return '没有热食，可在营地补领';
  bag.food--;
  bag.hotUntil = now + 8000;
}
export function transfer(from, to) {
  if (!from.food) return '补给不足';
  if (to.food >= to.cap) return '对方背包已满';
  from.food--;
  to.food++;
}
