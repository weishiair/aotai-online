// 从项目根目录执行。只生成临时策略脚本，每局使用独立进程。
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const src = readFileSync('scripts/v13/replay-v13.mjs', 'utf8');
const noMeals = src.replace('if (n.satiety < 55', 'if (false && n.satiety < 55')
  .replace('if (p.needs.satiety < 70', 'if (false && p.needs.satiety < 70')
  .replace('if ((p.needs.temp < 35.8 ||', 'if (false && (p.needs.temp < 35.8 ||');
const noSteady = src.replace('const wantSteady = mode', 'const wantSteady = false && mode');
assert.equal(noMeals.split('if (false &&').length, 4);
assert.notEqual(noSteady, src);
for (const seed of [431, 1709, 2801, 3347, 4957, 5243, 6163, 7211, 8467, 9181, 10457, 11719]) {
  for (const [variant, code] of Object.entries({ baseline: src, noSteady, noMeals })) {
    const path = 'scripts/v13/audit-variant-' + process.pid + '.mjs';
    writeFileSync(path, code + '\nconsole.log(JSON.stringify(runEpisode({seed:' + seed + '})))', { flag: 'wx' });
    try {
      const child = spawnSync(process.execPath, [path], { encoding: 'utf8' });
      assert.equal(child.status, 0, child.stderr);
      const record = JSON.parse(child.stdout);
      if (variant === 'noMeals') assert.equal(record.meals + record.foodEaten, 0);
      console.log(JSON.stringify({variant, ...record}));
    } finally { unlinkSync(path); }
  }
}
