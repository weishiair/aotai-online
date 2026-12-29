import { smooth01 } from './util.js';
import { sampleClimate, travelTime } from './climate.js';
import { SX, worldYToAlt } from './mountain.js';
// A front takes at most 68 s to cross the western ridge and the river camp.
export function front(seed, epoch, mode) {
  return {
    seed,
    epoch,
    direction: seed % 2 ? 1 : -1,
    range: [-630 * SX, -140 * SX],
    delay: mode === 'roam' ? 0 : 68,
    clear: (mode === 'trek' ? 175 : 90) + (seed % 41),
    storm: (mode === 'trek' ? 35 : 45) + (Math.floor(seed / 41) % 21),
  };
}
export function sample(f, now, p) {
  const [west, east] = f.range;
  const u = Math.min(1, Math.max(0, (p.x - west) / (east - west)));
  const lag = f.delay * (f.direction === 1 ? u : 1 - u);
  const elapsed = (now - f.epoch) / 1000;
  const period = f.clear + 25 + f.storm;
  const local = elapsed - lag;
  const t = local < 0 ? local : local % period;
  const phase = t < f.clear ? 'sunny' : t < f.clear + 25 ? 'warning' : 'storm';
  const remainSec = Math.ceil(
    (phase === 'sunny' ? f.clear : phase === 'warning' ? f.clear + 25 : period) - t,
  );
  return { phase, on: phase === 'storm', remainSec, cycle: Math.max(0, Math.floor(local / period)) };
}
export function manual(f, now, on) {
  return { ...f, epoch: now - (on ? f.clear + 25 : 0) * 1000, delay: 0 };
}

// ---------------- v1.3 模式统一时钟 ----------------
// 天气、昼夜、需求、预报和手记都读取同一模拟秒 simSec；不用系统时间推进个人局。
import { MODES, START_TOD, elapsedDays } from './catalog.js';

export function v13Front(seed, modeId) {
  const mode = MODES[modeId] || MODES.trek;
  const clearSec = Math.round(mode.dayLen * mode.weather.clear);
  const warningSec = mode.weather.warning;
  const stormSec = Math.round(mode.dayLen * mode.weather.storm);
  return {
    v13: true, seed, mode: modeId, dayLen: mode.dayLen,
    startDay: (seed * 17 + 36) % 365,
    direction: seed % 2 ? 1 : -1,
    range: [-2400, 2400],
    clearSec, warningSec, stormSec,
    period: clearSec + warningSec + stormSec,
    delaySec: Math.round(clearSec * 0.24),
    phaseOffset: (seed % 23) * 1.5,
  };
}

// The same band falls as rain in the valley and snow on the ridge. Its
// freezing level shifts with the time of day, air mass and intensity.
function precipitation(f, cycle, time, p, strength) {
  const daylight = Math.cos(2 * Math.PI * (START_TOD + elapsedDays(f, time) - 0.58));
  const snowLine = 3070 + 215 * daylight + 180 * Math.sin(f.seed + cycle * 2.3) - 155 * strength;
  const altitude = Number.isFinite(p.y) ? worldYToAlt(p.y) : p.alt ?? 2000;
  const liquid = 1 - smooth01((altitude - snowLine + 150) / 300);
  if (liquid > 0.95) return { kind: 'rain', label: strength >= 0.76 ? '大雨' : '冷雨', liquid: 1 };
  if (liquid < 0.05) return { kind: 'snow', label: strength >= 0.76 ? '暴风雪' : '风雪', liquid: 0 };
  return { kind: 'sleet', label: '雨夹雪', liquid };
}

export function sampleV13(f, simSec, p = { x: 0, z: 0 }) {
  // Saves predating seasonal weather retain their original clock and snow line.
  if (Number.isFinite(f.startDay)) return sampleClimate(f, simSec ?? 0, p);
  const [west, east] = f.range || [-2400, 2400];
  const u = Math.min(1, Math.max(0, ((p.x ?? 0) - west) / (east - west)));
  const lag = (f.delaySec || 0) * (f.direction === 1 ? u : 1 - u);
  const local = (simSec ?? 0) - lag + (f.phaseOffset || 0);
  const period = f.period || f.clearSec + f.warningSec + f.stormSec;
  // A front that has yet to reach this valley has no previous storm.
  const t = local < 0 && f.manualAtSim == null ? local : ((local % period) + period) % period;
  const cycle = Math.max(0, Math.floor(local / period));
  const pattern = (f.seed + 37 * cycle) >>> 0;
  // Fit a passing shower into long fair periods. Derive it from the clock
  // so forecasts and resumed games can jump to any point in a cycle.
  const showerStart = 125 + (Math.imul(pattern, 71) >>> 0) % 195;
  const showerEnd = showerStart + f.warningSec + 60 + (Math.imul(pattern, 43) >>> 0) % 65;
  const shower = f.clearSec > showerEnd + 75 && t < showerEnd;
  const start = shower ? showerStart : f.clearSec;
  const end = shower ? showerEnd : period;
  const onset = start + f.warningSec;
  const warning = smooth01((t - start) / f.warningSec);
  const elapsed = t - onset;
  const surge = Math.sin(elapsed / (9 + pattern % 11) + pattern % 17);
  const peak = shower ? 0.68 + 0.26 * surge : 0.88 + 0.12 * surge;
  const intensity = (0.45 * warning + (peak - 0.45) * smooth01(elapsed / 12))
    * smooth01((end - t) / 20);
  const phase = t < start ? 'sunny' : t < onset ? 'warning' : 'storm';
  const remainSec = (phase === 'sunny' ? start : phase === 'warning' ? onset : end) - t;
  // At warning time show predicted precipitation at onset, before it falls.
  const precip = phase === 'sunny' ? null : phase === 'warning'
    ? precipitation(f, cycle, simSec + remainSec, p, 0.45)
    : precipitation(f, cycle, simSec, p, intensity);
  return {
    precip,
    phase, on: phase === 'storm', intensity: +intensity.toFixed(3),
    cloudBank: +((warning * (1 - smooth01((t - onset) / 9)))).toFixed(3),
    remainSec: Math.max(0, Math.ceil(remainSec)), cycle: Math.max(0, Math.floor(local / period)),
    localSec: +local.toFixed(2), periodSec: period,
  };
}

export function v13Day(frontOrMode, simSec, startTod = START_TOD) {
  const clock = frontOrMode.dayLen ? frontOrMode : MODES[frontOrMode] || MODES.trek;
  const totalDays = startTod + elapsedDays(clock, simSec);
  const tod = totalDays - Math.floor(totalDays);
  return {
    timeOfDay: tod, dayNumber: Math.floor(totalDays) + 1, dayLenSec: clock.dayLen, simSec,
    isNight: tod < 0.23 || tod >= 0.81,
    nightMix: tod < 0.229 || tod >= 0.8125 ? 1 : tod < 0.333 ? (0.333 - tod) / 0.104 : tod >= 0.6875 ? (tod - 0.6875) / 0.125 : 0,
  };
}

export function v13Forecast(f, simSec, points = []) {
  return points.map((p) => ({ name: p.name, ...sampleV13(f, simSec, p) }));
}

export function manualV13(f, simSec, on, at = { x: 0 }) {
  const [west, east] = f.range;
  const u = Math.min(1, Math.max(0, ((at.x ?? 0) - west) / (east - west)));
  const lag = (f.delaySec || 0) * (f.direction === 1 ? u : 1 - u);
  const travel = Number.isFinite(f.startDay) ? travelTime(f, at.x, at.z) : lag;
  const want = on ? f.clearSec + f.warningSec + 1 : 1;
  return { ...f, phaseOffset: want - (simSec - travel), manualAtSim: simSec };
}

// 表现层只读锋面。按山谷尺度平移水汽带，云顶以场景高度表示，与地表共用坐标。
// 同一地点与模拟时刻复用相同结果，手记预报也不额外抽取随机数。
export function mountainSky(seed, time, {x, y, z}, approach = 0) {
  const ramp = (a,b,v) => {
    const t = Math.max(0, Math.min(1, (v-a)/(b-a)));
    return t*t*(3-2*t);
  };
  const phase = time + (seed % 997) * .37;
  const drift = phase*.079 - x*.0021 - z*.0016;
  const flow = .69*Math.sin(drift) + .39*Math.sin(phase*.047 - z*.0037 + .9);
  const overcast = Math.max(approach, ramp(-.82,.92,flow));
  const swell = Math.sin(drift*.68 + z*.004);
  const layer = 102 + 17*swell + 87*overcast;
  const moisture = ramp(-.85,.44,flow+.38*swell);
  const fog = ramp(65,132,y) * ramp(.44,.95,overcast) *
    (1-ramp(12,47,Math.abs(y-layer))) * (.73+.27*Math.sin(phase*.21-x*.01+z*.015));
  const label = fog>.32 ? '山雾' : overcast>.72 ? '阴' : overcast>.34 ? '多云' : '晴';
  return {overcast,layer,moisture,fog,label};
}

export function frontCover(phase, remainSec) {
  return phase === 'sunny' ? Math.max(0, 1 - (remainSec ?? 24) / 24) : 1;
}
