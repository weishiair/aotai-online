import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { WAYPOINTS as W, ROUTE_LENGTH as L, routePointByDist as point } from '../public/shared/mountain.js';
import { heightAt as h, initHeightField } from '../public/shared/height.js';
const original = globalThis.fetch;
try {
  globalThis.fetch = async (url) => new Response(await readFile(new URL('../public' + url, import.meta.url)));
  await initHeightField();
} finally {
  globalThis.fetch = original;
}
export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export function baseline() {
  const samples = Array.from({ length: Math.round(L * 10) + 1 }, (_, i) => point(i / 10));
  const stops = W.map((w) => samples.reduce((a, p) => (dist(w, a) < dist(w, p) ? a : p)).s);
  const danger = samples.map(
    ({ x, z }) => Math.hypot(h(x + 1.5, z) - h(x - 1.5, z), h(x, z + 1.5) - h(x, z - 1.5)) / 3 > 0.58,
  );
  function stats(start, end) {
    let n = 0,
      max = 0,
      count = 0;
    for (let i = Math.round(start * 10); i < Math.round(end * 10); i++) {
      n = danger[i] ? n + 1 : 0;
      if (n) count++;
      max = Math.max(max, n);
    }
    return [+(end - start).toFixed(1), +((count * 10) / (end - start)).toFixed(2), max / 10];
  }
  const intervals = {};
  for (const w of W.slice(-3))
    for (const radius of new Set([28, w === W[13] ? 35 : 28, w === W[13] ? 12 : 14])) {
      const ranges = (intervals[w.name + ' ' + radius] = []);
      let inside = false;
      for (const p of samples) {
        const hit = dist(w, p) < radius;
        if (hit && !inside) ranges.push([p.s, null]);
        if (!hit && inside) ranges.at(-1)[1] = p.s;
        inside = hit;
      }
    }
  const visited = new Set(),
    keys = new Set();
  const finish = samples.find((p) => {
    W.forEach((w, i) => {
      if (dist(p, w) < 28) visited.add(w.name);
      if ([3, 4, 8, 12].includes(i) && dist(p, w) < 60) keys.add(w.name);
    });
    return dist(p, W[13]) < 35 && keys.size >= 3;
  });
  return {
    length: L,
    stops,
    intervals,
    oldFinish: finish.s,
    visited: [...visited],
    serverKeys: [...keys],
    segments: W.slice(1).map((w, i) => [w.name, ...stats(stops[i], stops[i + 1])]),
    total: stats(0, L),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = baseline();
  assert.ok(Math.abs(data.length - 5438.7467) < 0.001);
  assert.equal(data.oldFinish, 5158.1);
  assert.ok(Math.abs(data.stops[12] - 5305) < 0.2);
  assert.ok(Math.abs(data.total[1] - 53.96) < 0.05);
  console.log(JSON.stringify(data, null, 2));
}
