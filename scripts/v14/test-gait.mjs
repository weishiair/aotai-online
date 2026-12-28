import assert from 'node:assert/strict';
import {
  GAIT_STRIDE, gaitRate, gaitSpan, stanceFraction, gaitLegProfile, gaitContact,
  gaitStrideLength, gaitGroundLimit, gaitPhaseRate, STANCE_WALK, STANCE_RUN, NATURAL_CADENCE_CAP,
} from '../../public/shared/gait.js';

assert.equal(GAIT_STRIDE, 4.08);
assert.equal(gaitRate(0), 0);
assert.equal(gaitRate(0.04), 0);
assert.ok(gaitRate(2) > gaitRate(1.5));
assert.ok(Math.abs(gaitRate(5.3) - (5.3 * 1.22 + 1.7)) < .001);
assert.equal(gaitRate(19), 12.2);
assert.equal(gaitRate(100), 12.2);

// Asymmetric stance/swing profile: linear planted sweep, lifted forward swing.
const scale = 0.3924;
const span = gaitSpan(1.2, { exhausted: true });
assert.ok(span >= 0.34 && span <= 0.44, 'exhausted span stays short and skeletal-safe');
assert.ok(gaitSpan(19, { runMix: 1 }) <= 0.50, 'run span respects leg reach cap');
assert.ok(stanceFraction(0) === STANCE_WALK && stanceFraction(1) === STANCE_RUN, 'stance shortens from walk to run');
const st = stanceFraction(0);
const p0 = gaitLegProfile(0, 1, 0.4, st);
const pMid = gaitLegProfile(Math.PI * 2 * st * 0.999999, 1, 0.4, st);
assert.ok(p0.stance && p0.lift === 0 && Math.abs(p0.reach - 0.4) < 1e-9, 'contact starts at +span with zero lift');
assert.ok(pMid.stance && pMid.lift === 0 && Math.abs(pMid.reach + 0.4) < 1e-4, 'stance sweeps linearly to -span');
const pSwing = gaitLegProfile(Math.PI * 2 * (st + (1 - st) / 2), 1, 0.4, st);
assert.ok(!pSwing.stance && pSwing.lift > 0.9 && Math.abs(pSwing.reach) < 1e-9, 'swing lifts and moves forward');
const stride = gaitStrideLength(0.4, st, scale);
const limit = gaitGroundLimit(0.4, st, scale);
assert.ok(limit > 1.0 && limit < 1.5, `ground-matching limit ${limit.toFixed(2)} stays natural`);
assert.ok(Math.abs(gaitPhaseRate(limit * 0.8, 0.4, st, scale) - (limit * 0.8 / stride) * Math.PI * 2) < 1e-9,
  'below the limit phase advances 1:1 with ground distance');
assert.ok(gaitPhaseRate(10, 0.4, st, scale) <= NATURAL_CADENCE_CAP + 1e-9, 'above the limit cadence converges to natural cap');

// Check the position of the planted boot in world space at both camera scales.
for (const rootScale of [1, 1.48]) {
  const bodyScale = 1.78 * .25 / 2.268 * rootScale;
  for (const speed of [.32, 3.604, 3.95, 5.3, 19]) {
    const runMix = speed === 19 ? 1 : 0;
    const natural = stanceFraction(runMix);
    const arc = gaitSpan(speed, { runMix, cautious: speed === 3.604 });
    const rate = gaitPhaseRate(speed, arc, natural, bodyScale);
    const { stance, plantSpan } = gaitContact(speed, arc, natural, bodyScale);
    const end = stance * 2 * Math.PI;
    assert.ok(rate <= NATURAL_CADENCE_CAP && stance > 0 && stance <= natural);
    for (const fraction of [.1, .5, .99]) {
      const phase = end * fraction;
      const boot = gaitLegProfile(phase, 1, arc, stance, plantSpan);
      const worldZ = speed * phase / rate + boot.reach * bodyScale;
      assert.ok(boot.stance && !boot.lift && Math.abs(worldZ - plantSpan * bodyScale) < 1e-8,
        'planted boot stays fixed at speed ' + speed);
    }
    const step = rate / 30;
    if (step > end) {
      const crossing = gaitLegProfile((step + end) / 2, 1, arc, stance, plantSpan, step);
      const next = gaitLegProfile((step + end) / 2 + step, 1, arc, stance, plantSpan, step);
      assert.ok(crossing.stance && !next.stance && next.lift > 0, 'a sub-frame contact is shown once');
    }
  }
}
console.log('PASS gait phase follows distance with a readable frequency cap');
