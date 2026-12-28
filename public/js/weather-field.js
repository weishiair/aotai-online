import * as THREE from 'three';
import { cloudDrift, sampleClimate } from '/shared/climate.js';

// The sky, terrain and lake sample one world-anchored regional map. Each
// texel holds precipitation, cloud depth, snow cover and surface water.
const width = 49,
  height = 29,
  spacing = 128;
const pixels = new Uint8Array(width * height * 4);
const texture = new THREE.DataTexture(pixels, width, height);
texture.minFilter = texture.magFilter = THREE.LinearFilter;
texture.needsUpdate = true;
export const weatherUniforms = {
  uWeatherMap: { value: texture },
  uWeatherEnabled: { value: 0 },
  uAirDrift: { value: new THREE.Vector2() },
  uIce: { value: 0 },
};

export const weatherGLSL = `
 uniform sampler2D uWeatherMap;
 uniform vec2 uAirDrift;
 uniform float uIce, uWeatherEnabled;
 vec4 weatherAtPoint(vec2 xz) {
   return texture2D(uWeatherMap,.5+xz/vec2(${width * spacing}.,${height * spacing}.));
 }
`;

let lastTime = -Infinity,
  previousFront = '';
let nextRow = height;
const pending = new Uint8Array(pixels.length);
export function updateWeatherField(weather) {
  const { front, sample, simSec } = weather;
  const enabled = !!sample && !!front && !weather.clearAir;
  weatherUniforms.uWeatherEnabled.value = enabled ? 1 : 0;
  weatherUniforms.uIce.value = enabled ? sample.ground.ice : 0;
  const drift = weatherUniforms.uAirDrift.value;
  if (!enabled) {
    drift.set(2.25 * simSec, 0.62 * simSec);
    return;
  }
  const offset = cloudDrift(front, simSec);
  drift.set(offset.x, offset.z);
  // Render a complete field immediately after fast travel or a time jump.
  // Spread routine samples across frames and publish the whole image at once.
  const key = [front.seed, front.startDay, front.mode, front.phaseOffset, front.direction].join('/');
  const reset = previousFront !== key || Math.abs(simSec - lastTime) > 3;
  if (reset || (nextRow === height && Math.abs(simSec - lastTime) >= 1.5)) {
    previousFront = key;
    lastTime = simSec;
    nextRow = 0;
  }
  if (nextRow === height) return;
  const end = reset ? height : Math.min(height, nextRow + 2);
  for (let row = nextRow; row < end; row++) {
    const z = (row - (height - 1) / 2) * spacing;
    for (let col = 0; col < width; col++) {
      const x = (col - (width - 1) / 2) * spacing;
      const w = sampleClimate(front, lastTime, { x, z }, false);
      const index = 4 * (row * width + col);
      pending[index] = w.on ? Math.round(255 * w.intensity) : 0;
      pending[index + 1] = Math.round(255 * w.sky.overcast);
      pending[index + 2] = Math.round(255 * w.ground.snow);
      pending[index + 3] = Math.round(255 * w.ground.wet);
    }
  }
  nextRow = end;
  if (end === height) {
    pixels.set(pending);
    texture.needsUpdate = true;
  }
}
