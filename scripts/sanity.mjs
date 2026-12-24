// 真实地形数据自检：node scripts/sanity.mjs
// 校验 route-data.js（真实航点/路线）与 terrain.bin（真实 DEM 高度场）
import fs from 'node:fs';
import { WAYPOINTS, ROUTE_SAMPLES, ROUTE_LENGTH, ROUTE_KM, GRID_COLS, GRID_ROWS, WORLD_W, WORLD_D, ALT_BASE, ALT_SCALE, routePointByDist, nearestRoute, worldYToAlt } from '../public/shared/route-data.js';
const binUrl = new URL('../public/shared/terrain.bin', import.meta.url);

let failed = 0;
const assert = (name, cond, detail = '') => {
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (detail && !cond ? ' → ' + detail : ''));
  if (!cond) failed++;
};

// ---- 航点（真实 DEM 吸附后） ----
assert('航点共 14 个', WAYPOINTS.length === 14, String(WAYPOINTS.length));
const xs = WAYPOINTS.map(w => w.x);
assert('山脊段航点 x 递增（终点大爷海在拔仙台西北属正常）',
  xs.slice(0, 13).every((v, i) => i === 0 || v > xs[i - 1]));
const altOf = n => WAYPOINTS.find(w => w.name === n)?.alt;
assert('拔仙台为最高点且接近真实 3767m', altOf('拔仙台') >= 3650 && altOf('拔仙台') <= 3850, String(altOf('拔仙台')));
assert('鳌山接近真实 3475m', Math.abs(altOf('鳌山') - 3475) <= 150, String(altOf('鳌山')));
assert('大爷海在真实湖盆海拔带（3400~3650）', (altOf('大爷海') >= 3400 && altOf('大爷海') <= 3650), String(altOf('大爷海')));
assert('塘口为起点（海拔最低档）', altOf('塘口') < 2700, String(altOf('塘口')));

// ---- 路线 ----
assert('路线采样 ≥ 500 点', ROUTE_SAMPLES.length >= 500, String(ROUTE_SAMPLES.length));
const sx = ROUTE_SAMPLES.map(p => p[0]);
assert('路线 x 范围在世界内', sx.every(v => v >= -WORLD_W / 2 && v <= WORLD_W / 2));
assert('里程累计单调且总长合理', ROUTE_SAMPLES.every((p, i) => i === 0 || p[3] >= ROUTE_SAMPLES[i - 1][3]) && ROUTE_LENGTH > 1000, `L=${ROUTE_LENGTH}`);
assert('估算真实里程 30~70 km', ROUTE_KM > 30 && ROUTE_KM < 70, String(ROUTE_KM));
const p0 = routePointByDist(0), pM = routePointByDist(ROUTE_LENGTH / 2), pL = routePointByDist(ROUTE_LENGTH * 2);
assert('按里程取点（起点/中点/越界）', Number.isFinite(p0.x) && Math.abs(pM.s - ROUTE_LENGTH / 2) < 1 && pL.s >= ROUTE_LENGTH - 1);
const nr = nearestRoute(0, 0);
assert('最近路线点查询', Number.isFinite(nr.dist) && nr.dist < 600, `dist=${nr.dist?.toFixed(0)}`);
assert('海拔换算', worldYToAlt(17.53) === 2175, `17.53 → ${worldYToAlt(17.53)}m`);

// ---- terrain.bin（真实 DEM 高度场） ----
const buf = fs.readFileSync(binUrl);
assert('terrain.bin 尺寸正确', buf.length === GRID_COLS * GRID_ROWS * 4, `${buf.length} vs ${GRID_COLS * GRID_ROWS * 4}`);
const g = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
let mn = Infinity, mx = -Infinity;
for (let i = 0; i < g.length; i += 7) { // 抽样
  if (g[i] < mn) mn = g[i];
  if (g[i] > mx) mx = g[i];
}
const mnAlt = mn * ALT_SCALE + ALT_BASE, mxAlt = mx * ALT_SCALE + ALT_BASE;
assert(`高度场海拔范围合理（谷地<1200m，最高>3700m）`, mnAlt < 1200 && mxAlt > 3700, `${mnAlt.toFixed(0)} ~ ${mxAlt.toFixed(0)} m`);

// 双线性 heightAt 复刻（与客户端一致）+ 路线贴地校验
function heightAt(x, z) {
  const fx = Math.min(GRID_COLS - 1.001, Math.max(0, (x + WORLD_W / 2) / WORLD_W * (GRID_COLS - 1)));
  const fz = Math.min(GRID_ROWS - 1.001, Math.max(0, (z + WORLD_D / 2) / WORLD_D * (GRID_ROWS - 1)));
  const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
  const C = GRID_COLS, r0 = j * C, r1 = r0 + C;
  return g[r0 + i] * (1 - tx) * (1 - tz) + g[r0 + i + 1] * tx * (1 - tz) + g[r1 + i] * (1 - tx) * tz + g[r1 + i + 1] * tx * tz;
}
let maxGap = 0;
for (let i = 0; i < ROUTE_SAMPLES.length; i += 25) {
  const p = ROUTE_SAMPLES[i];
  const gap = Math.abs(p[1] - heightAt(p[0], p[2]));
  if (gap > maxGap) maxGap = gap;
}
assert('路线贴合真实地形（悬空 ≤ 3 单位）', maxGap <= 3, `maxGap=${maxGap.toFixed(2)}`);

console.log(failed === 0 ? '\n真实地形数据自检全部通过 ✅\n' : `\n${failed} 项失败 ❌\n`);
process.exit(failed === 0 ? 0 : 1);
