// Repeatable additional seeds and time-of-day offsets on the main/alternate traverses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runEpisode} from '../v13/replay-v13.mjs';
import {GATES} from '../../public/shared/progress.js';
const dir=process.env.OUT||'docs/tests/v14';
fs.mkdirSync(dir,{recursive:true});
const rows=[],summary=[];
for (const [mode,pack,count] of [['extreme','extreme',36],['trek','balanced',20],['trek','light',16]]) {
  const group=[];
  for(let i=0;i<count;i++) {
    const alternate=i%2===1;
    const r=runEpisode({id:rows.length+1,mode,pack,seed:(218183+6067*i)%791139,
      startHour:i%4===0?6+1/3:i*7%24,alternate});
    r.alternateRequested=alternate;
    if(r.result!=='home'||r.failCounts||r.posFail)console.log(mode,pack,i,r.seed,r.startHour,r.result,r.reason,r.km,r.failCounts,r.posFail);
    group.push(r); rows.push(r);
  }
  const tally={mode,pack,count,byOutcome:{},alternate:group.filter(r=>r.alternateRequested).length};
  for(const r of group)tally.byOutcome[r.result]=(tally.byOutcome[r.result]||0)+1;
  summary.push(tally);console.log(tally);
}
fs.writeFileSync(dir+'/wide-72.json',JSON.stringify({summary,rows},null,2)+'\n');
assert.equal(rows.length,72);
// 同一套均衡装，天气较缓时能带少量余粮到站，连续遭遇强风雪时会在途中挨饿。
const balanced = rows.filter(r => r.pack === 'balanced');
const mild = balanced.find(r => r.seed === 303121);
assert.ok(mild.result === 'home' && mild.foodLeft > 0 && mild.foodLeft <= 2, JSON.stringify(mild));
for (const seed of [278853, 321322]) {
  const storm = balanced.find(r => r.seed === seed);
  assert.equal(storm.foodLeft, 0, JSON.stringify(storm));
  assert.equal(storm.satiety, 0, JSON.stringify(storm));
}
for(const r of rows){
  assert.ok(!r.posFail&&!r.failCounts,JSON.stringify(r));
  assert.ok(['home','evacuated','lost','died'].includes(r.result),JSON.stringify(r));
  if (r.result==='home') {
    assert.deepEqual(r.passed,GATES);
    assert.deepEqual(r.alternatives, r.alternateRequested ? {wind:true, slope:true} : {},
      `seed ${r.seed} ${r.pack} 未按指定路线通过岔口`);
  }
}
console.log('PASS 72 extended runs, no timeouts, stalls or rejected actions');
