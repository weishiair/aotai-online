import assert from 'node:assert/strict';
import {
  GAIT_STRIDE, trekStance, gaitRate, gaitSpan, stanceFraction, gaitLegProfile,
  gaitStrideLength, gaitGroundLimit, gaitPhaseRate, STANCE_WALK, STANCE_RUN, NATURAL_CADENCE_CAP,
} from '../../public/shared/gait.js';

assert.equal(GAIT_STRIDE, 4.08);
for (const speed of [.5, 1.1, 1.8, 2.76]) {
  const span = .495, scale = 1.78 * .25 / 2.268, cap = gaitRate(speed, 1);
  const stance = trekStance(speed, 1, span, scale, cap);
  assert.ok(stance >= .09 && stance <= .296);
  assert.ok(gaitGroundLimit(span, stance, scale, cap) + 1e-6 >= speed);
  for (let k=0; k<100; k++) {
    const leg = gaitLegProfile(2*Math.PI*k/100, 1, span, stance);
    assert.ok(Math.abs(leg.reach) < .68);
  }
}
assert.equal(gaitRate(0), 0);
assert.equal(gaitRate(0.04), 0);
assert.ok(gaitRate(2) > gaitRate(1.5));
const stepsPerMinute = (speed, run = 0) => gaitRate(speed, run) * 60 / Math.PI;
assert.ok(stepsPerMinute(3.975) > 110 && stepsPerMinute(3.975) <= 115);
assert.ok(stepsPerMinute(3.975 * .68) < 105);
assert.equal(Math.round(stepsPerMinute(9)), 114, 'fast scenery travel still uses walking cadence');
assert.equal(Math.round(stepsPerMinute(5, 1)), 164);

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
const limit = gaitGroundLimit(0.4, st, scale, gaitRate(0.2));
assert.ok(limit > 0.2 && limit < 0.4);
assert.ok(Math.abs(gaitPhaseRate(0.2, 0.4, st, scale) - (0.2 / stride) * Math.PI * 2) < 1e-9,
  'below the limit phase advances 1:1 with ground distance');
assert.ok(gaitPhaseRate(10, 0.4, st, scale) <= NATURAL_CADENCE_CAP + 1e-9, 'above the limit cadence converges to natural cap');

// Slow travel locks the support foot. Accelerated travel keeps the full stance
// instead of squeezing the entire ground contact into a frame or less.
for (const rootScale of [1, 1.48]) {
  const bodyScale = 1.78 * .25 / 2.268 * rootScale;
  for (const speed of [.1, .32, 2.703, 3.95, 3.975, 5.3, 9, 19]) {
    const runMix = speed === 5.3 || speed === 19 ? 1 : 0;
    const stance = stanceFraction(runMix);
    const arc = gaitSpan(speed, { runMix, cautious: speed === 2.703 });
    const cap = gaitRate(speed, runMix);
    const rate = gaitPhaseRate(speed, arc, stance, bodyScale, cap);
    const groundSpeed = Math.min(speed, gaitGroundLimit(arc, stance, bodyScale, cap));
    const end = stance * 2 * Math.PI;
    assert.ok(rate <= NATURAL_CADENCE_CAP);
    if (speed === .1) assert.equal(groundSpeed, speed);
    for (const fraction of [.1, .5, .99]) {
      const phase = end * fraction;
      const boot = gaitLegProfile(phase, 1, arc, stance);
      const travel = groundSpeed * phase / rate;
      assert.ok(boot.stance && !boot.lift && Math.abs(travel + (boot.reach - arc) * bodyScale) < 1e-8);
    }
    for (const boundary of [end, 2 * Math.PI]) {
      const delta = 1e-5;
      const before = gaitLegProfile(boundary - delta, 1, arc, stance);
      const after = gaitLegProfile(boundary + delta, 1, arc, stance);
      assert.ok(Math.abs((after.reach - before.reach) / (2 * delta) + 2 * arc / end) < 1e-4,
        'the boot retracts smoothly through touchdown and push-off');
      assert.ok(before.lift + after.lift < 1e-8);
    }
    for (const fps of [30, 60, 90]) {
      let doubleSupport = 0, flight = 0;
      for (let phase = .01; phase < 2 * Math.PI; phase += rate / fps) {
        const left = gaitLegProfile(phase, 1, arc, stance);
        const right = gaitLegProfile(phase, -1, arc, stance);
        if (left.stance && right.stance) doubleSupport++;
        if (!left.stance && !right.stance) flight++;
        assert.ok(Math.abs(left.reach) < .55 && Math.abs(right.reach) < .55);
      }
      if (runMix) assert.ok(flight > 0 && !doubleSupport, 'running has a flight phase');
      else assert.ok(!flight && doubleSupport > 0, 'walk transfers weight before lifting the rear foot');
    }
  }
}
console.log('PASS gait phase follows distance with a readable frequency cap');
