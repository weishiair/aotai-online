import assert from 'node:assert/strict';
import {frameGate} from '../../public/js/frame-limit.js';
import {frameHistory} from '../../public/js/frame-history.js';
for (const rate of [30,50,59.94,60,75,90,120,144,165,240]) {
  for(const target of [0,30,60,90]) {
    const gate=frameGate(target);
    let count=0;
    const total=Math.round(rate*60);
    for(let i=0;i<total;i++) if(gate.take(Math.round(i*10000/rate)/10))count++;
    const expected=target?Math.min(total,target*60):total;
    assert.ok(Math.abs(count-expected)<=1,JSON.stringify({target,rate,count,expected}));
  }
}
const g=frameGate(30);
assert.ok(g.take(0) && !g.take(12) && g.take(1001) && !g.take(1010));
g.reset(90);
assert.ok(g.take(1010) && !g.take(1016));
g.reset(45);
assert.equal(g.limit,60);
assert.equal(frameGate().limit,60);
for (const value of [null, '', ' ', 'bad']) assert.equal(frameGate(value).limit,60);
for (const value of ['0','30','60','90']) assert.equal(frameGate(value).limit,Number(value));
const h=frameHistory();
for(let i=0;i<180;i++) h.record(1000/30,2,{calls:1,triangles:1},{width:10,height:10},2,30);
assert.equal(h.read().last30s.fps,30);
assert.equal(h.read().spikes.length,0);
console.log('PASS 40 cadence cases, suspend gap, invalid setting, report at 30 FPS');
