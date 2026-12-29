import assert from 'node:assert/strict';
import { SelfTalk } from '../../public/js/self-talk.js';
import { freshBody, updateWarnings, addInjury } from '../../public/shared/needs.js';

const player = { ...freshBody(), stage: 'active', runId: 'a' };
const talk = new SelfTalk();
function sample(ms, changes = {}) {
  Object.assign(player.needs, changes);
  updateWarnings(player);
  return talk.update(player, ms);
}

assert.equal(sample(0), '');
const first = sample(1000, { temp: 36 });
assert.ok(first);
assert.equal(sample(4900), first);
assert.equal(sample(5000), '');
assert.equal(sample(6000, { temp: 35 }), '', 'global cooldown spans symptoms');
assert.ok(sample(36000), 'worsening cold can prompt another line');
assert.ok(sample(72000, { temp: 33, hydration: 10, satiety: 10 }));
assert.equal(talk.current.key, 'freezing');
assert.equal(sample(300000, { temp: 36 }), '', 'no backlog or milder lines on recovery');
assert.equal(sample(310000, { temp: 37, hydration: 90, satiety: 90 }), '');
const second = sample(320000, { temp: 36 });
assert.ok(second && second !== first, 'rotate lines after recovery');
assert.equal(sample(320500, { temp: 37 }), '', 'recovery clears the active line');
assert.equal(sample(360000, { temp: 36 }), '', 'threshold flicker cannot repeat a line');
assert.equal(sample(550000), '', 'a sustained condition is spoken only once');

player.runId = 'b';
player.activity = 'sleeping';
assert.equal(sample(551000), '');
player.activity = 'inside';
assert.ok(sample(552000), 'wake up in a new run with fresh cooldowns');
assert.equal(talk.update(null, 553000), '', 'overlays interrupt a line');
assert.equal(sample(554000), '', 'do not restart an interrupted line');
assert.ok(sample(590000, { temp: 37, hydration: 5 }));
assert.equal(talk.current.key, 'hydration');
player.needs.hydration += 30;
assert.equal(talk.update(player, 590500), '', 'drink takes effect before the next warning tick');

const injury = addInjury(player, 'sprain');
assert.ok(sample(630000));
assert.equal(talk.current.key, 'injury-sprain');
injury.treated = true;
assert.equal(talk.update(player, 630500), '');
player.altitude.level = 1;
assert.ok(sample(680000));
assert.equal(talk.current.key, 'altitude');
player.stage = 'down';
assert.equal(sample(680100), '');
player.stage = 'ended';
assert.equal(sample(740000, { temp: 32 }), '');
console.log('PASS self-talk: priority, cooldowns, recovery, interruption and run boundaries');
