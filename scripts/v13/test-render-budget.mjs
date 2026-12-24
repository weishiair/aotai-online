import assert from 'node:assert/strict';
import {renderBudget} from '../../public/js/render-budget.js';
const budget = renderBudget();
const ratio = () => budget.ratio(2560,1440,1,1.65);
assert.equal(ratio(),1);
assert.equal(budget.ratio(3840,2160,1,1.65),2/3);
assert.equal(budget.ratio(1440,900,2,1.25),1.25);
for (let i = 0; i < 5; i++) assert.equal(budget.sample(32,1,false),false);
for (let i = 0; i < 5; i++) assert.equal(budget.sample(30,30,true),false);
assert.equal(budget.sample(40,17,false),false);
assert.equal(budget.sample(40,17,false),true);
assert.equal(ratio(),0.9);
for (let i = 0; i < 20; i++) budget.sample(26,26,false);
assert.equal(ratio(),0.6);
for (let i = 0; i < 80; i++) budget.sample(60,0,false);
assert.equal(ratio(),1);
for(const mode of ['75','full']){
  budget.reset(mode);
  for(let i=0;i<10;i++) assert.equal(budget.sample(15,15,false),false);
  assert.equal(ratio(),mode==='75'?.75:1);
}
console.log('PASS adaptive resolution, bounds, recovery, pause and manual overrides');
