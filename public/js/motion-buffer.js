// Render a little behind the latest packet. Gameplay reads the most recent
// state directly, including aid range, falls, and camp interactions.
const DELAY = 150;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
function point(p, time) {
  return {
    x: p.x, y: p.y, z: p.z, ry: p.ry || 0,
    motionSpeed: Number.isFinite(p.motionSpeed) ? Math.max(0, p.motionSpeed) : null,
    time, sent: p.sampleMs,
  };
}

export class MotionBuffer {
  constructor(p, now) {
    this.samples = [point(p, now)];
  }

  push(p, now, snap) {
    const samples = this.samples;
    const prev = samples.at(-1);
    if (snap || now - prev.time > 500) {
      samples.length = 0;
      samples.push(point(p, now));
      return;
    }
    // Use only intervals from the sender, never its absolute clock. Old
    // servers without sampleMs still work using the local receive times.
    const elapsed = p.sampleMs - prev.sent;
    let time = now;
    if (elapsed > 0 && elapsed < 450) {
      const expected = prev.time + elapsed;
      const error = now - expected;
      time = Math.abs(error) < 85 ? expected + error * 0.06 : now;
    }
    if (time <= prev.time) time = prev.time + 1;
    samples.push(point(p, Math.min(time, now + 85)));
    if (samples.length > 10) samples.shift();
  }

  sample(now, out, delay = DELAY) {
    const t = now - delay;
    const q = this.samples;
    while (q.length > 2 && t >= q[1].time) q.shift();
    const a = q[0],
      b = q[1] || a;
    const k = clamp((t - a.time) / Math.max(1, b.time - a.time), 0, 1);
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.z = a.z + (b.z - a.z) * k;
    if (a.motionSpeed != null && b.motionSpeed != null) out.motionSpeed = a.motionSpeed + (b.motionSpeed - a.motionSpeed) * k;
    else out.motionSpeed = b.motionSpeed ?? a.motionSpeed ?? undefined;
    const delta = b.ry - a.ry;
    return a.ry + k * Math.atan2(Math.sin(delta), Math.cos(delta));
  }
}
