// 运行固定 60 局矩阵与额外种子抽查（F02），保存原始 JSON 与统计文本。
import fs from 'node:fs';
import { runEpisode } from './replay-v13.mjs';
import { MODES } from '../../public/shared/catalog.js';

const seeds = [263, 811, 1907];
const hours = [MODES.trek.startTod*24, 17.5];
const configs = [
  { mode: 'roam', pack: 'roam' },
  { mode: 'trek', pack: 'light' },
  { mode: 'trek', pack: 'balanced' },
  { mode: 'trek', pack: 'heavy' },
  { mode: 'extreme', pack: 'extreme' },
];
const strategies = ['managed', 'ignore'];

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const rows = [];
let id = 1;
const t0 = Date.now();
for (const cfg of configs) {
  for (const strategy of strategies) {
    for (const seed of seeds) {
      for (const startHour of hours) {
        const r = runEpisode({ id: id++, mode: cfg.mode, pack: cfg.pack, strategy, seed, startHour });
        rows.push(r);
        console.log(
          `[${String(r.id).padStart(2)}/60] ${r.mode.padEnd(7)} ${r.pack.padEnd(8)} ${r.strategy.padEnd(7)} seed=${String(r.seed).padEnd(4)} h=${String(r.startHour).padEnd(5)} -> ${r.result.padEnd(9)} t=${(r.time / 60).toFixed(1).padStart(5)}m cyc=${r.cycles.toFixed(2)} vis=${String(r.visited).padStart(2)} minT=${r.minTemp.toFixed(1)} camps=${r.camps} meals=${r.meals} ref=${r.refills} falls=${r.falls} downs=${r.downs} reason=${r.reason}`,
        );
      }
    }
  }
}

const groups = [];
for (const cfg of configs) {
  for (const strategy of strategies) {
    const sub = rows.filter((r) => r.mode === cfg.mode && r.pack === cfg.pack && r.strategy === strategy);
    const homes = sub.filter((r) => r.result === 'home');
    const fails = sub.filter((r) => r.result !== 'home');
    const medSec = median(homes.map((r) => r.time));
    const medCyc = medSec != null ? +(medSec / MODES[cfg.mode].dayLen).toFixed(2) : null;
    groups.push({
      mode: cfg.mode, pack: cfg.pack, strategy,
      total: sub.length,
      summit: sub.filter(r=>r.milestones?.summit).length, lake: sub.filter(r=>r.milestones?.lake).length,
      home: homes.length,
      evacuated: sub.filter((r) => r.result === 'evacuated').length,
      died: sub.filter((r) => r.result === 'died').length,
      lost: sub.filter((r) => r.result === 'lost').length,
      timeout: sub.filter((r) => r.result === 'timeout').length,
      homeMedianMin: medSec != null ? +(medSec / 60).toFixed(1) : null,
      homeMinMin: homes.length ? +(Math.min(...homes.map((r) => r.time)) / 60).toFixed(1) : null,
      homeMaxMin: homes.length ? +(Math.max(...homes.map((r) => r.time)) / 60).toFixed(1) : null,
      homeMedianCycles: medCyc,
      failTimesMin: fails.map((r) => ({ seed: r.seed, h: r.startHour, res: r.result, min: +(r.time / 60).toFixed(1), reason: r.reason })),
    });
  }
}

console.log('\n=== 60 局矩阵汇总 ===');
for (const g of groups) {
  const dur = g.homeMedianMin != null ? `中位 ${g.homeMedianMin}m (${g.homeMinMin}-${g.homeMaxMin}m, ${g.homeMedianCycles}昼夜)` : '无到达';
  console.log(`${g.mode.padEnd(7)} ${g.pack.padEnd(8)} ${g.strategy.padEnd(7)} | 登顶 ${g.summit} 到湖 ${g.lake} 出山 ${g.home}/${g.total} | 撤离 ${g.evacuated} 遇难 ${g.died} 失联 ${g.lost} 超时 ${g.timeout} | ${dur}`);
  if (g.failTimesMin.length) console.log(`   失败: ${g.failTimesMin.map((f) => `${f.seed}@${f.h}:${f.res}(${f.min}m,${f.reason})`).join(' ; ')}`);
}

const outDir = new URL('../../docs/tests/v14/', import.meta.url);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(new URL('matrix-60.json', outDir), JSON.stringify({
  generatedAt: new Date().toISOString(),
  elapsedSec: +((Date.now() - t0) / 1000).toFixed(2),
  params: {
    roam: { pace: MODES.roam.pace, dayLen: MODES.roam.dayLen, cold: MODES.roam.cold, fatigue: MODES.roam.fatigue },
    trek: { pace: MODES.trek.pace, dayLen: MODES.trek.dayLen, cold: MODES.trek.cold, fatigue: MODES.trek.fatigue },
    extreme: { pace: MODES.extreme.pace, dayLen: MODES.extreme.dayLen, cold: MODES.extreme.cold, fatigue: MODES.extreme.fatigue },
  },
  groups,
  rows,
}, null, 2));
console.log(`\n已写入 docs/tests/v14/matrix-60.json（总用时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);

// 额外种子抽查（F02：矩阵外种子 4099）
{
  const extraRows = [];
  for (const cfg of [{ mode: 'trek', pack: 'balanced' }, { mode: 'extreme', pack: 'extreme' }, { mode: 'roam', pack: 'roam' }]) {
    for (const startHour of hours) {
      extraRows.push(runEpisode({ id: extraRows.length + 1, mode: cfg.mode, pack: cfg.pack, strategy: 'managed', seed: 4099, startHour }));
    }
  }
  fs.writeFileSync(new URL('matrix-extra.json', outDir), JSON.stringify(extraRows,null,2));
  const extraLines = [
    `=== 矩阵外种子抽查（seed=4099，managed，${new Date().toISOString()}） ===`,
    ...extraRows.map((r) => `${r.mode.padEnd(7)} ${r.pack.padEnd(8)} h=${String(r.startHour).padEnd(5)} -> ${r.result.padEnd(9)} t=${(r.time / 60).toFixed(1).padStart(5)}m cyc=${r.cycles.toFixed(2)} vis=${String(r.visited).padStart(2)} minT=${r.minTemp.toFixed(1)} camps=${r.camps} reason=${r.reason}`),
  ];
  fs.writeFileSync(new URL('matrix-extra-seed.txt', outDir), extraLines.join('\n') + '\n');
  console.log('\n' + extraLines.join('\n'));
  for (const r of [...rows,...extraRows]) {
    if (r.result==='timeout' || r.failCounts || (r.result==='home' && !r.milestones.home)) {
      console.error('回放存在异常',r.id,r.seed,r.posFail,r.failCounts);
      process.exitCode=1;
    }
  }
}
