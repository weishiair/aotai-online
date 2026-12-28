// Matched full journeys. Change only the fork under study to keep travel before it comparable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runEpisode} from '../v13/replay-v13.mjs';
import {ALT_SCALE, branches, branchPaceFactor} from '../../public/shared/mountain.js';
import {project} from '../../public/shared/progress.js';
import {RULES_VERSION} from '../../public/shared/catalog.js';

const out = process.argv[2];
if (!out) throw Error('Usage: node scripts/v14/resupply-branches.mjs OUTPUT_DIRECTORY');
const round = n => +n.toFixed(3);
function status(p) {
  return {
    massG:p.massG, energy:round(p.needs.energy), stamina:round(p.needs.stamina),
    hydration:round(p.needs.hydration), satiety:round(p.needs.satiety),
    drinks:p.derived.waterServings, food:p.derived.food, gas:p.derived.fuelUnits,
  };
}

const journeys = [];
for (const seed of (process.env.SEEDS || '263,811').split(',').map(Number)) for (const [mode,pack] of [['trek','balanced'], ['extreme','extreme']]) {
  for (const path of ['main', ...branches.map(b => b.id)]) {
    const rows = [];
    let fork = 0, row, lastDistance = 0;
    function sample(p, room, dt) {
      const branch = branches[fork];
      if (!branch) return;
      const {s, branchId, dist} = project(p);
      const distance = p.stats.distanceUnits - lastDistance;
      lastDistance = p.stats.distanceUnits;
      if (!row) {
        if (s < branch.start) return;
        row = {
          id:branch.id, route:path === branch.id ? path : 'main',
          splitKm:round(branch.start * ALT_SCALE / 1000), mergeKm:round(branch.end * ALT_SCALE / 1000),
          paceFactor:branchPaceFactor(path === branch.id ? path : null, mode),
          entry:status(p), exit:null, walkSec:0, stopSec:0, walkedKm:0,
          hydrationSpent:0, satietySpent:0, minEnergy:p.needs.energy, minG:p.massG, maxG:p.massG,
        };
        rows.push(row);
        return;
      }
      row[distance > .001 ? 'walkSec' : 'stopSec'] += dt;
      row.walkedKm += distance * ALT_SCALE / 1000;
      // stepNeeds deltas exclude drinking, meals and other discrete gains.
      row.hydrationSpent -= p.needs.trends.hydration;
      row.satietySpent -= p.needs.trends.satiety;
      row.minEnergy = Math.min(row.minEnergy, p.needs.energy);
      row.minG = Math.min(row.minG,p.massG);
      row.maxG = Math.max(row.maxG,p.massG);
      // Old progress stamps could count a nearby main-trail walker at the merge.
      // Check the actual track halfway between the fork and the merge instead.
      if (!row.midpoint && s >= (branch.start + branch.end) / 2) {
        row.midpoint = {km:round(s * ALT_SCALE / 1000), trail:branchId || 'main', offsetUnits:round(dist)};
        assert.equal(row.midpoint.trail, row.route);
        assert.ok(dist < 5);
      }
      if (s >= branch.end) {
        row.exit = status(p);
        for (const key of ['walkedKm','hydrationSpent','satietySpent','minEnergy']) row[key] = round(row[key]);
        fork++;
        row = null;
      }
    }
    const result = runEpisode({mode, pack, alternate:path === 'main' ? false : path,
      startHour:6+1/3, seed, strategy:'managed', sample});
    if (seed === 811) assert.equal(result.result, 'home', mode + '/' + path);
    assert.equal(fork, branches.length, 'crossed both merge points');
    if (path !== 'main') assert.ok(result.alternatives[path]);
    delete result.computeMs;
    journeys.push({path, result, rows});
  }
}
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(out + '/branches.json', JSON.stringify({rules:RULES_VERSION, journeys},null,2) + '\n');
