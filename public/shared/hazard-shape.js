// The shaded band on the map, the stones and the server use identical
// coordinates. A larger radius is only used for advance warning.
import { smooth01 } from './util.js';
import { headingAt, byId } from './mountain.js';

export function rockLane(event) {
  const lower = event.regionId === 'r-down' || event.id === 'r-down' || event.id?.startsWith?.('r-down-');
  const angle = lower ? headingAt(byId.divide.s + 147) + Math.PI/3 : headingAt(byId.scree.s) + Math.PI/2;
  return {
    x:event.x, z:event.z, dx:Math.sin(angle), dz:Math.cos(angle),
    width:Math.min(10, event.radius*.2), reach:event.radius*.94,
  };
}
export function lanePoint(lane,u,v) {
  return {
    x:lane.x + u*lane.dx - v*lane.dz,
    z:lane.z + u*lane.dz + v*lane.dx,
  };
}
export function laneCorners(lane) {
  const {reach:r,width:w}=lane;
  return [[-r,-w],[r,-w],[r,w],[-r,w]].map(([u,v])=>lanePoint(lane,u,v));
}
export const pitRadius = h => h.radius*.27;
export function inHazard(event,p) {
  const x=p.x-event.x,z=p.z-event.z;
  if (event.kind==='rockfall') {
    const {dx,dz,width,reach}=rockLane(event);
    return Math.abs(x*dx+z*dz)<=reach && Math.abs(z*dx-x*dz)<=width;
  }
  const r=event.kind==='snowpit'?pitRadius(event):event.radius;
  return x*x+z*z<=r*r;
}
export function nearHazard(event,p) {
  return (event.x-p.x)**2+(event.z-p.z)**2 <= (event.radius*1.25)**2;
}

// The outer fringe is perceptible before the hazard starts pushing the
// player. Physical effects stay within the marked radius and active time.
export function windStrength(event, p, now, preview = false) {
  const r = Math.hypot(p.x - event.x, p.z - event.z) / event.radius;
  const edge = preview ? 1.25 : 1;
  const distanceMix = smooth01((edge - r) / (edge - .57));
  const age = now - event.start - event.warningSec;
  const rise = preview
    ? .42 * smooth01((now - event.start) / event.warningSec) + .58 * smooth01(age / 3)
    : smooth01(age / 1.4);
  return distanceMix * rise * smooth01((event.end - now) / 5);
}
