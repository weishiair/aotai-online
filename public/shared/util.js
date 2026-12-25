// 纯数据克隆：去除 Map/Set 与函数，保留 JSON 可序列化字段。
export function plain(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) return Object.fromEntries([...value.entries()].map(([k, v]) => [k, plain(v)]));
  if (value instanceof Set) return [...value].map(plain);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'function' || v === undefined) continue;
    out[k] = plain(v);
  }
  return out;
}
export function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(plain(value)));
}

export function smooth01(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}
