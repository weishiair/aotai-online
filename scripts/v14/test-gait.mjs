import assert from 'node:assert/strict';
import { GAIT_STRIDE, gaitRate } from '../../public/shared/gait.js';

assert.equal(GAIT_STRIDE, 4.08);
assert.equal(gaitRate(0), 0);
assert.equal(gaitRate(0.04), 0);
assert.ok(gaitRate(2) > gaitRate(1.5));
assert.ok(Math.abs(gaitRate(5.3) - (5.3 * 1.22 + 1.7)) < .001);
assert.equal(gaitRate(19), 12.2);
assert.equal(gaitRate(100), 12.2);
console.log('PASS gait phase follows distance with a readable frequency cap');
