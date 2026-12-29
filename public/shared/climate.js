// Qinling weather. Time is the Room clock, distances are scene units (8 m).
// Weather can be sampled out of order by a forecast, sleep or a remote viewer.
import { START_TOD, elapsedDays } from './catalog.js';
import { heightAt } from './height.js';
import { ALT_SCALE, ALT_BASE, byId, worldYToAlt } from './mountain.js';
import { smooth01 } from './util.js';

const TAU = Math.PI * 2;
const unit = (n) => Math.max(0, Math.min(1, n));
const ramp = (a, b, x) => smooth01((x - a) / (b - a));
const mix = (a, b, u) => a + (b - a) * u;
const round = (n) => Math.round(n * 100) / 100;
const mod = (n, d) => ((n % d) + d) % d;
const monthEnds = [31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
// Zhai et al., Acta Geographica Sinica 71(9), table 3. °C / 100 m,
// three-year seasonal means starting in winter. Interpolate at mid-season.
const north = [0.39, 0.572, 0.619, 0.476];
const south = [0.449, 0.546, 0.527, 0.474];

function noise(seed, index) {
  let h = Math.imul(index, 0x9e3779b1) ^ seed;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Follow the broad divide, not the aspect of a single boulder. +Z is south.
const divide = ['ao', 'plane', 'pyramid', 'array', 'taibai', 'plateau', 'summit'].map((id) => byId[id]);
function northWeight(x, z) {
  let i = 1;
  while (i < divide.length - 1 && x > divide[i].x) i++;
  const a = divide[i - 1],
    b = divide[i];
  const crest = mix(a.z, b.z, unit((x - a.x) / (b.x - a.x)));
  return 1 - ramp(-115, 115, z - crest);
}

// Keep the manual switch and the leading edge's east/west reference points.
// Bending the rain band across valleys allows a dry foreground and wet ridge.
export function travelTime(f, x = 0, z = 0) {
  const [west, east] = f.range;
  const bend = 0.054 * Math.sin(z * 0.0025) * Math.cos(x * 0.003 + f.seed);
  const u = unit((x - west) / (east - west) + bend);
  return f.delaySec * (f.direction === 1 ? u : 1 - u);
}

// The opening front gives players time to prepare. Later systems have variable
// duration, breaks, dry spells and clusters of rain in the autumn wet season.
function windows(f, cycle) {
  const start = cycle * f.period;
  const day = mod(f.startDay + elapsedDays(f, start), 365);
  const pattern = (f.seed + 37 * cycle) >>> 0;
  const wet = day >= 91 && day < 305;
  const autumn = day >= 244 && day < 305 && noise(f.seed, Math.floor(cycle / 3) + 61) < 0.65;
  const opening = cycle === 0 || (f.dayLen > 2 * f.period && cycle === 1);
  const result = [];
  const chance = noise(pattern, 11);
  if (!opening && !autumn && chance < (wet ? 0.17 : 0.38)) return result;
  const early = 125 + ((Math.imul(pattern, 71) >>> 0) % 195);
  const length = 60 + ((Math.imul(pattern, 43) >>> 0) % 65);
  if (f.clearSec > early + length + f.warningSec + 75 && (opening || autumn || noise(pattern, 17) < 0.51)) {
    result.push({ start: start + early, duration: length, shower: true, pattern, autumn });
  }
  const minStart = result.length ? early + length + f.warningSec + 45 : 20;
  const main = opening ? f.clearSec : Math.max(minStart, f.clearSec * (0.35 + 0.65 * noise(pattern, 23)));
  const factor = autumn ? 1.7 : 0.39 + 0.87 * noise(pattern, 31);
  const duration =
    opening && f.mode === 'roam' ? f.stormSec : Math.min(f.period - main - f.warningSec, f.stormSec * factor);
  result.push({ start: start + main, duration, shower: false, pattern, autumn });
  return result;
}

function periodAt(f, local) {
  const cycle = Math.max(0, Math.floor(local / f.period));
  // Two earlier periods include the snow left by a previous front. Only
  // regenerate on crossing a period boundary, never per particle or vertex.
  const key = [
    f.seed,
    f.mode,
    f.startDay,
    f.period,
    f.clearSec,
    f.stormSec,
    f.warningSec,
    f.dayLen,
    f.previousClock?.dayLen,
    f.previousClock?.until,
    f.previousClock?.previousClock?.until,
    cycle,
  ].join('/');
  if (periods.has(key)) return periods.get(key);
  const list = [];
  for (let i = cycle - 2; i <= cycle + 4; i++) list.push(...windows(f, i));
  if (periods.size >= 64) periods.clear();
  const period = { cycle, list };
  periods.set(key, period);
  return period;
}
const periods = new Map();

function conditions(f, days, x, z, alt) {
  const date = mod(f.startDay + days, 365);
  const season = (mod(date - 15, 365) * 4) / 365;
  const i = Math.floor(season),
    j = (i + 1) % 4;
  const slope = mix(
    mix(south[i], south[j], season - i),
    mix(north[i], north[j], season - i),
    northWeight(x, z),
  );
  // Seasonal lapse rates are observed. The reference temperature at 1400 m,
  // daily oscillation and synoptic anomalies are gameplay estimates.
  const summer = Math.cos((TAU * (date - 201)) / 365);
  const warmth = noise(f.seed, 3) * 4 - 2 + 2.2 * Math.sin(days * 1.73 + f.seed);
  const normal = 9.2 + 12.6 * summer - (slope * (alt - 1400)) / 100;
  const mean = normal + warmth;
  const diurnal = Math.cos(TAU * (days - 0.565));
  return { date, summer, normal, mean, diurnal, days };
}

// Event temperature anomaly and liquid fraction are game calibrations. A
// continuous wet-bulb approximation avoids a permanent snow-only altitude.
function airMass(event, summer) {
  if (event.autumn) return -1.8;
  // Broad spring fronts carry colder air than brief daytime showers.
  if (!event.shower && summer > -0.35 && summer < 0.55) return -5.1;
  const cold = noise(event.pattern, 41) < 0.4 || summer < -0.35;
  return cold ? -7.2 : event.shower ? -2.7 : -1.6;
}
function waterFraction(temp, rh) {
  const wetBulb = temp - (100 - rh) * 0.064;
  return ramp(-0.95, 2.25, wetBulb);
}

export function terrainWind(x, z, dx, dz) {
  const y = heightAt(x, z);
  const up = heightAt(x - dx * 9, z - dz * 9);
  const far = heightAt(x - dx * 48, z - dz * 48);
  const down = heightAt(x + dx * 36, z + dz * 36);
  const shelter = ramp(0.055, 0.44, Math.max((up - y) / 9, (far - y) / 48));
  const lift = ramp(-0.22, 0.38, (y - far) / 48);
  const crest = ramp(-0.06, 0.43, (y - far) / 48 + (y - down) / 36);
  const walls = (heightAt(x + dz * 24, z - dx * 24) + heightAt(x - dz * 24, z + dx * 24) - 2 * y) / 48;
  const channel = ramp(0.035, 0.37, walls);
  const shade = ramp(-0.36, 0.32, (heightAt(x, z + 9) - heightAt(x, z - 9)) / 18);
  return { shelter, lift, crest, channel, shade };
}

// Reconstruct water and snow from elapsed precipitation at this location.
// Exponential retention is bounded; no mutable per-player or per-frame cache.
function surface(f, list, local, time, x, z, alt, climate, temperature, shade, rate, liquid) {
  const sun = Math.max(0, climate.diurnal) * (1 - shade * 0.75);
  // Seasonal pack persists in shaded hollows. Reconstruct the last two fronts
  // in fixed time slices so a cold night cannot turn yesterday's rain to snow.
  const pack = unit((1 + shade * 5 - climate.normal) / 11) * 0.76;
  let snow = pack,
    loose = 0,
    wet = 0;
  // 积雪和融化按山中日数累计，跨旧档续玩时也按降水发生时的时钟换算。
  const interval = 1 / 8;
  const solarPhase = TAU * (climate.days - 0.565);
  for (const event of list) {
    const elapsedSec = local - event.start - f.warningSec;
    if (elapsedSec <= 0) break;
    const onset = time - elapsedSec;
    const startDay = elapsedDays(f, onset);
    const elapsed = elapsedDays(f, time) - startDay;
    const duration = elapsedDays(f, onset + Math.min(event.duration, elapsedSec)) - startDay;
    for (let start = 0; start < duration; start += interval) {
      const span = Math.min(interval, duration - start);
      const age = elapsed - start - span / 2;
      const past = conditions(f, climate.days - age, x, z, alt);
      const pastTemp = past.mean + 2 * past.diurnal - shade * 0.75 + airMass(event, past.summer);
      const rain = waterFraction(pastTemp, 95);
      const amount = span * (event.shower ? 3.1 : 4.6);
      // Accumulated daylight since the fall is monotone, even across sunset.
      const insolation = age + (Math.sin(solarPhase) - Math.sin(solarPhase - TAU * age)) / TAU;
      const melt = Math.max(0, past.mean + 1.5) * (age + insolation * (1 - shade * 0.75));
      const fallen = amount * (1 - rain) * Math.exp(-age * 2 - melt);
      snow += fallen;
      loose += fallen * Math.exp(-age * 5);
      wet += amount * rain * Math.exp(-age * (5 + Math.max(0, pastTemp) * 0.35));
    }
  }
  const thaw = unit((temperature + sun * 4) / 5);
  const ice = ramp(1, -2, temperature + sun * 2) * unit(wet * 2 + snow * 0.36);
  const water = unit(wet * 1.8 + thaw * snow + rate * liquid);
  return {
    snow: round(unit(snow)),
    loose: round(unit(loose) * (1 - thaw)),
    wet: round(water),
    ice: round(ice),
  };
}

// Horizontal displacement of the cloud deck. Its derivative has the same
// bearing as the local wind. Only its translation is accelerated for play.
export function cloudDrift(front, time) {
  const days = START_TOD + elapsedDays(front, time);
  const lateral = (-0.88 * Math.cos(days * 1.12 + front.seed)) / 1.12 + (0.43 * Math.sin(days * 3.7)) / 3.7;
  return { x: front.direction * time * 2.1, z: front.dayLen * 2.1 * lateral };
}

export function sampleClimate(f, time, p, forecast = true) {
  const { x = 0, z = 0 } = p;
  const alt = Number.isFinite(p.y) ? worldYToAlt(p.y) : (p.alt ?? worldYToAlt(heightAt(x, z)));
  const local = time + f.phaseOffset - travelTime(f, x, z);
  const { cycle, list } = periodAt(f, local);
  const event = list.find((e) => e.start >= 0 && e.start + f.warningSec + e.duration > local);
  const until = event ? event.start - local : f.period * (cycle + 5) - local;
  const elapsed = -until - f.warningSec;
  const on = elapsed >= 0;
  const phase = on ? 'storm' : until <= 0 ? 'warning' : 'sunny';
  const left = on ? event.duration - elapsed : until > 0 ? until : -elapsed;
  const approach = ramp(48, 0, until) * (on ? ramp(0, 18, left) : 1);
  const climate = conditions(f, START_TOD + elapsedDays(f, time), x, z, alt);
  const { days, summer, mean, diurnal, date } = climate;
  const lateral = 0.88 * Math.sin(days * 1.12 + f.seed) + 0.43 * Math.cos(days * 3.7);
  const magnitude = Math.sqrt(1 + lateral * lateral);
  const dx = f.direction / magnitude,
    dz = lateral / magnitude;
  const terrain = terrainWind(x, z, dx, dz);
  const { shelter, crest, channel, shade, lift } = terrain;
  const wave = Math.sin(time * 0.035 - f.direction * x * 0.004 - z * 0.002 + f.seed);
  const vapor = 0.48 + 0.31 * wave + 0.23 * Math.sin(time * 0.018 - z * 0.006 + days + f.seed * 0.37);
  const band = event ? ramp(0, 1, -until / f.warningSec) : 0;
  const edge = on ? ramp(0, Math.min(20, event.duration * 0.28), left) : 1;
  const forcing = band * edge;
  const convection =
    event &&
    !event.autumn &&
    summer > 0.23 &&
    airMass(event, summer) > -5 &&
    (event.shower || noise(event.pattern, 52) < 0.42);
  const pulse = 0.5 + 0.5 * Math.sin(time * 0.083 + x * 0.0017 + z * 0.002 + f.seed);
  const peak = event?.shower ? 0.48 + 0.42 * pulse : 0.78 + 0.21 * pulse;
  const intensity = unit(mix(0.42 * band, peak, ramp(0, 12, elapsed)) * edge * (0.81 + 0.28 * lift));
  const rate = on ? intensity : 0;
  const cloud = unit(0.03 + 0.86 * vapor + 0.16 * lift + approach * 0.46);
  const overcast = Math.max(cloud, forcing * 0.98);
  const cloudBase = 3450 - 760 * vapor + 350 * wave - 660 * forcing - 180 * lift;
  const humidity = unit(
    0.47 + 0.37 * vapor + 0.09 * lift + 0.23 * forcing + 0.1 * ramp(-300, 160, alt - cloudBase),
  );
  const fog = ramp(0.68, 0.98, humidity) * ramp(-135, 90, alt - cloudBase) * ramp(680, 235, alt - cloudBase);
  const wind =
    (2.9 + 2.2 * wave + 3.2 * ramp(2100, 3450, alt) + 12 * intensity) *
    (0.66 + 0.34 * ramp(2120, 3100, alt)) *
    (1 + 0.33 * crest + 0.25 * channel) *
    (1 - 0.68 * shelter);
  const gust = wind * (1.08 + 0.29 * pulse + 0.1 * channel);
  const rh = Math.round(100 * Math.max(humidity, 0.94 * forcing));
  const temp =
    mean + diurnal * (4.3 - 2.3 * overcast) - shade * 0.75 + (event ? airMass(event, summer) * forcing : 0);
  const liquid = waterFraction(temp, rh);
  // A warning describes the predicted phase at onset. Do not advance local
  // temperature, daylight or ground accumulation to the forecast time.
  const predicted =
    forecast && phase === 'warning' ? sampleClimate(f, time + left + 0.01, p, false).precip : null;
  const thunder = convection ? forcing * (0.64 + 0.36 * pulse) : 0;
  // Only a small subset of cells sustain an updraft strong enough for hail.
  // Below the crest a warm layer can melt the stones before they reach ground.
  const hail =
    on && thunder > 0.84 && liquid > 0.6 && temp < 12 && rate > 0.72 && noise(event.pattern, 91) < 0.16;
  let precip = null;
  if (phase !== 'sunny') {
    if (hail) precip = { kind: 'hail', label: '冰雹', liquid: 0.65 };
    else if (liquid > 0.95)
      precip = { kind: 'rain', label: thunder > 0.4 ? '雷雨' : rate > 0.74 ? '大雨' : '冷雨', liquid: 1 };
    else if (liquid < 0.05)
      precip = { kind: 'snow', label: rate > 0.72 && gust > 12 ? '暴风雪' : '风雪', liquid: 0 };
    else precip = { kind: 'sleet', label: '雨夹雪', liquid: round(liquid) };
  }
  const ground = surface(f, list, local, time, x, z, alt, climate, temp, shade, rate, liquid);
  const blowing = ramp(8, 19, gust) * unit(ground.loose * 2 + rate * (1 - liquid) * 1.5);
  const visibility = Math.round(
    1 / (1 / 23500 + fog ** 4 / 18 + blowing ** 3 / 32 + (rate ** 2 * (1.1 - liquid)) / 290),
  );
  const lakeIce = ramp(0.5, -2.5, temp) * (1 - unit(gust / 22) * 0.6);
  const pressure = (1015 - 13 * forcing + 4 * wave) * Math.pow(1 - alt / 44330, 5.255);
  const sky = {
    overcast,
    moisture: humidity,
    fog,
    layer: (cloudBase + 220 - ALT_BASE) / ALT_SCALE,
    label:
      fog > 0.35 || (!on && visibility < 1000 && blowing < 0.35)
        ? '山雾'
        : overcast > 0.72
          ? '阴'
          : overcast > 0.36
            ? '多云'
            : '晴',
  };
  return {
    phase,
    on,
    precip: predicted ?? precip,
    cycle,
    remainSec: Math.max(0, Math.ceil(left)),
    localSec: round(local),
    periodSec: f.period,
    onset: time - elapsed,
    duration: event?.duration ?? 0,
    intensity: round(intensity),
    cloudBank: approach,
    sky,
    month: monthEnds.findIndex((end) => date < end) + 1,
    temperature: round(temp),
    humidity: rh,
    pressure: Math.round(pressure),
    cloudBase: Math.round(cloudBase),
    visibility,
    wind: { x: dx, z: dz, speed: round(wind), gust: round(gust), shelter: round(shelter) },
    ground,
    thunder: round(thunder),
    blowing: round(blowing),
    crosswind: round(ramp(10, 21, gust) * Math.max(channel, crest)),
    lakeIce: round(lakeIce),
    rainRate: round(rate * (convection ? 25 : 9)),
  };
}
