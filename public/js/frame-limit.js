const key = 'aotai.frameLimit';
const options = [30, 60, 90, 0]; // zero follows the browser
const valid = value => options.find(fps => fps === value || String(fps) === value) ?? 60;

// Anchor deadlines to the requested cadence, not to the last vsync.
// Otherwise 60 on a 144 Hz panel falls to 48. Never replay missed frames.
export function frameGate(initial = 60) {
  let limit = valid(initial), due = null;
  return {
    get limit() { return limit; },
    reset(value = limit) { limit = valid(value); due = null; },
    take(now) {
      if (!limit) return true;
      const step = 1000 / limit;
      if (due !== null && now + 0.5 < due) return false;
      due = (due === null || now - due >= step ? now : due) + step;
      return true;
    },
  };
}

export function bindFrameLimit(onChange) {
  let initial;
  try { initial = localStorage.getItem(key); } catch {}
  const gate = frameGate(initial);
  const selects = ['frameLimit', 'shopFrameLimit'].map(id => document.getElementById(id));
  for (const select of selects) {
    for (const fps of options) select.add(new Option(fps ? fps + ' FPS' : '不限', String(fps)));
    select.value = String(gate.limit);
    select.addEventListener('change', () => {
      gate.reset(select.value);
      for (const other of selects) other.value = String(gate.limit);
      try { localStorage.setItem(key, String(gate.limit)); } catch {}
      onChange();
    });
  }
  document.addEventListener('visibilitychange', () => gate.reset());
  return gate;
}
