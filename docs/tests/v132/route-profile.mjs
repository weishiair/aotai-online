// Run from any directory with Node. Distances here follow the game's HUD.
import {readFile} from 'node:fs/promises';
import {ALT_SCALE, ROUTE_LENGTH, WAYPOINTS, routePointByDist, worldYToAlt} from '../../../public/shared/mountain.js';
import {initHeightField, heightAt} from '../../../public/shared/height.js';
import {marks} from '../../../public/shared/progress.js';
const field = await readFile(new URL('../../../public/shared/qinling-v11.bin', import.meta.url));
await initHeightField(field.buffer.slice(field.byteOffset, field.byteOffset + field.byteLength));
const km = s => +(s * ALT_SCALE / 1000).toFixed(2);
const route = WAYPOINTS.map((w,i) => [w.name, km(marks[i]), w.alt]);
const points = [];
for (let n = 0; n * 10 < ROUTE_LENGTH * ALT_SCALE; n++) {
  const {x,z} = routePointByDist(n * 10 / ALT_SCALE);
  points.push([n / 100, worldYToAlt(heightAt(x,z))]);
}
const mid = points.filter(([x]) => x >= marks[4]*ALT_SCALE/1000 && x <= marks[9]*ALT_SCALE/1000);
const min = mid.reduce((a,b) => a[1]<b[1]?a:b);
const stats = {samples:mid.length, below3000:mid.filter(p=>p[1]<3000).length, min};
if (process.argv.includes('--chart')) {
  const profile = points.filter((p,i) => i%10===0 || p===min);
  console.log(JSON.stringify(profile));
} else {
  console.table(route);
  console.log(stats);
}
