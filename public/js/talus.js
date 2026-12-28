import * as THREE from 'three';
import { seededRand } from './landform.js';

// The loose debris between walkable rocks is below the resolution of the
// ground mesh. Stack oblique, fractured chips in a periodic height tile.
// Record their top surface, cavity shade and mineral tint separately.
export function talusMap() {
  const n = 512, mask = n-1, rand = seededRand(4517);
  const height = new Float32Array(n*n), pixels = new Uint8Array(n*n*4);
  for (let i=0; i<5700; i++) {
    const x = rand()*n, y = rand()*n, a = rand()*Math.PI;
    const c = Math.cos(a), s = Math.sin(a);
    const radius = 2.4+rand()**3*11;
    const thickness = radius*(.19+.62*rand());
    const ratio = 1.1+rand()*1.31;
    const lean = rand()*.88-.44, dip = .48*rand()-.24;
    const hue = 40+rand()*215;
    const edge = .7+rand()*.21;
    const margin = Math.ceil(radius*1.27);
    for (let v=Math.floor(y)-margin; v<=y+margin; v++) {
      const z = (v&mask)*n;
      for (let u=Math.floor(x)-margin; u<=x+margin; u++) {
        const p = ((u-x)*c-(v-y)*s)/radius;
        const q = ((u-x)*s+(v-y)*c)*ratio/radius;
        const bevel = Math.max(Math.abs(p), Math.abs(q+.19*p), Math.abs(p+.83*q)*edge, Math.abs(p-q)*.63);
        if (bevel>=1) continue;
        const index = z+(u&mask);
        const top = thickness*Math.min(1+lean*p+dip*q, (1-bevel)*3.14);
        if (top<=height[index]) continue;
        height[index] = top;
        pixels[index*4+2] = hue;
        pixels[index*4+3] = 255*(1-bevel);
      }
    }
  }
  function elevation(x,y) { return height[(y&mask)*n+(x&mask)]; }
  for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
    const i = y*n+x, h = height[i];
    let occlusion = 0;
    for (const d of [2,5]) {
      occlusion += Math.max(0,elevation(x+d,y)-h)+Math.max(0,elevation(x-d,y)-h)
        +Math.max(0,elevation(x,y+d)-h)+Math.max(0,elevation(x,y-d)-h);
    }
    pixels[4*i] = Math.min(255,h*22);
    pixels[4*i+1] = 255*Math.exp(-occlusion*.053);
  }
  const map = new THREE.DataTexture(pixels,n,n,THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}
