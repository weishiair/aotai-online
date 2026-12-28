import { heightAt, LAKE_CENTER, SUMMIT_FRAME, TEMPLE_COURTS, SHELTER } from '/shared/height.js';
import { offset } from './landform.js';

// Each view has a station and a subject. Along the trail, positions are
// cross-track and along-track distances followed by height above the subject's
// ground. This lets nearby details and long sections of ridge share a lens.
const views = {
  village:    [0.59, 0.47, 1.3, 0.91, 5.83, 0.34],
  shed:       [.87, -3.74, 1.79, -2.47, -.55, .52],
  fire:       [12, -31, 7.4, -4, 4, 1.6],
  camp2900:   [1.65, -4.25, 1.51, -2.39, -.41, .41],
  bonsai:     [-0.41, -0.59, 1.07, 2.42, 0, 0.86],
  baiqi:      [-0.74, -0.61, 0.84, 2.79, 0.21, 0.34],
  beacon:     [-1.46, -.96, 1.18, 2.92, .43, 1.16],
  ao:         [1.49, 3.3, 1.19, -3.16, 0.23, 1.53],
  meadow:     [-10, -15, 5.24, 0, 13, 1.87],
  shrine:     [0.81, -2.46, 1.24, -4.25, 0.08, 0.89],
  wheat:      [2.65, -31, 3.36, -0.71, -5.8, 1.29],
  buckwheat:  [2, -38, 5.7, 0, 0, 1.52],
  hollow:     [-3, -9.75, 2.11, 0.83, 2.86, 1.23],
  plane:      [0.18, -2.09, 1.23, -2.77, -1.59, 0.73],
  rib1:       [-29, -48, 12, -4, 17, 1.18],
  rib2:       [9, -39, 11, -1.2, 7, 1.45],
  rib3:       [24, -52, 14, 2.81, 9, 2.98],
  saddle:     [-0.64, -13.8, 4.23, 0.56, 3.6, 0.69],
  south:      [3.41, -29, 7.18, 2.7, 7, 3.19],
  notch:      [-28, -44, 17.1, 1.56, 2, 2.56],
  tower2:     [6, -45, 9, -1.1, 4, 1.7],
  spring3:    [-0.48, -0.97, 1.43, 2.22, 0.31, 0.19],
  west:       [1, 17, 1.92, -0.42, -5, 2],
  scree:      [-17, -52, -8.6, -8.4, -3, -3.16],
  east:       [1.06, -8.61, 2.1, 0.7, 0.06, 0.53],
  array:      [0.17, -1.53, 1.12, -2.87, 1.51, 0.97],
  thunder:    [-1.39, -.8, 1.9, 3.78, 1.49, .69],
  taibai:     [1.18, -3.89, 1.56, -2.73, -.23, .65],
  plateau:    [0.96, -17, 3.41, -0.9, 9, 1.13],
  upper:      [-0.13, -1.91, 1.21, -1.76, 0.42, 0.19],
  highGate:   [4.31, -4.2, 3.86, -5.12, -3.87, .69],
  divide:     [-0.39, -3.47, 1.71, 3.16, -0.97, 0.53],
  rest:       [0.18, -5.73, 2.51, 0.56, -0.73, 0.33],
  brook:      [9, -7.3, 2.6, 0.21, 0.17, -0.87],
  fields:     [-4.47, -18, 11.4, 2.08, 6.57, 2.55],
  exit:       [-1.61, -3.6, 1.73, -0.28, 3.3, 0.78],

  pyramid:    [-19, -27, -8.35, 1.3, -0.73, -4.65],
  lake:       [-57, -47, 47, 4, 17, 11],
  summit:     [10.055, 23.609, 8.67, 3.7, 6.254, 2.02],
  shelter:    [0.28, -3.43, 0.91, -3.74, 0.22, 0.43],
  mingxing:   [-0.97, 5.77, 1.17, 0.32, 0.81, 1],
  forest:     [4.23, 4.12, 1.24, 0.33, 0.68, 0.77],
};

// These features have a fixed world orientation independent of the trail.
const origins = {
  pyramid: { x: -41, z: 1110 }, lake: LAKE_CENTER, summit: SUMMIT_FRAME,
  shelter: SHELTER, mingxing: TEMPLE_COURTS.mingxing, forest: TEMPLE_COURTS.forest,
};

// In forest and at passes, a straight retreat can put the lens behind a
// branch or a nearby shoulder. Pick a clear sightline for portrait screens.
const portrait = {
  shed:     [.51, -6.35, 3.12, -2.9, -.47, .37],
  camp2900: [.92, -6.25, 2.1, -2.91, -.29, .56],
  shrine:   [3.23, 0, 1.32, -3.69, 1.18, 1.07],
  saddle:   [-.41, -11.81, 3.76, -2.68, 1.32, .81],
  pyramid:  [-32, -46, -8.47, 4.94, -3.52, -4.89],
  scree:    [-9, -48, -6, 2, 5, .82],
  west:     [1, 17, 1.92, -.42, -5, 2],
  east:     [1.58, -11.33, 2.74, 2.81, -.24, .71],
  highGate: [-4.96, .04, 1.43, 2.84, .61, .59],
  divide:   [-.26, -3.07, 1.6, 3.12, -1.19, .28],
  rest:     [-.37, -5.46, 1.63, 3.13, -1.23, .43],
  fields:   [-9, -21, 12.5, 12.1, 5.6, 2.23],
  exit:     [.7, -10, 3.2, -.23, 3.17, .73],
};

// Horizontal span at the subject, relative to camera distance.
const span = {
  village: 1.05, bonsai: .81, baiqi: 1.12, beacon: .72, ao: .88, shrine: 1.17,
  hollow: 1.03, plane: .69, spring3: .74, east: .92, array: .81, thunder: 1.04,
  taibai: .71, upper: .67, lake: .86, summit: .567, shelter: .9, mingxing: .97,
  forest: 1.24, brook: 1.15,
};

export function landmarkView(wp, aspect = 16/9) {
  const narrow = aspect < .86 && portrait[wp.id];
  const [u, v, rise, a, b, lift] = narrow || views[wp.id] || [0, -34, 26, 0, 0, 0];
  const origin = origins[wp.id];
  const eye = origin ? { x: origin.x+u, z: origin.z+v } : offset(wp, u, v);
  const target = origin ? { x: origin.x+a, z: origin.z+b } : offset(wp, a, b);
  const ground = heightAt(target.x, target.z);
  const dx = target.x-eye.x, dz = target.z-eye.z;
  const distance = Math.hypot(dx, dz);
  const back = narrow ? 0 : Math.min(1.7, Math.max(0, (span[wp.id] ?? .58)/aspect - 1));
  const x = eye.x - back*dx, z = eye.z - back*dz;
  const y = Math.max(heightAt(x,z)+.96, ground+rise+back*Math.max(distance*.19,rise-lift));
  const pitch = Math.atan2(y-ground-lift, distance*(1+back));
  return { x, y, z, yaw: Math.atan2(dx,dz), pitch };
}
