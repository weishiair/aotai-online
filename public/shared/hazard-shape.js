// The shaded band on the map, the stones and the server use identical
// coordinates. A larger radius is only used for advance warning.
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
