import { walk, packs } from './replay.mjs';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const rows = [];
for (const strategy of ['A', 'B', 'C']) {
  for (const weather of [
    [90, 65],
    [110, 55],
    [130, 45],
  ])
    for (const pack of packs)
      for (let offset = 0; offset <= 450; offset += 30)
        rows.push(walk({ strategy, weather, pack, offset, limit: 1200 }));
  const r = rows.filter((x) => x.strategy === strategy);
  assert.equal(r.length, 144);
  assert.ok(
    r.every((x) => !x.stalls.length),
    '连续 5 秒未取得有效进展',
  );
  if (strategy !== 'A')
    assert.ok(
      r.every((x) => x.result === 'lake'),
      '补给策略未抵达',
    );
  const mean = (k) => +(r.reduce((a, x) => a + x[k], 0) / r.length).toFixed(2);
  console.log(
    strategy,
    r.filter((x) => x.result === 'lake').length,
    r.filter((x) => x.result === 'timeout').length,
    ['time', 'min', 'eaten', 'left', 'camp', 'slips'].map(mean),
  );
}
writeFileSync('docs/matrix.json', JSON.stringify(rows, null, 0).replaceAll('},{', '},\n{') + '\n');
