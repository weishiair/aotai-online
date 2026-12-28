// Small-scale reconstructions. The numbers in comments identify the reference
// photographs in the local Qinling collection, not textures supplied to WebGL.
import * as THREE from 'three';
import { WATER_BY_ID } from '/shared/sites.js';
import { ALL_LANDMARKS, worldYToAlt } from '/shared/mountain.js';
import { LAKE_CENTER, LAKE_WATER_Y, SHELTER, heightAt, lakePoint } from '/shared/height.js';
import { weatherSurface } from './alpine.js';
import { tuft, barkSkin, larchBoughs } from './woodland.js';
import { routeDistance } from './habitat.js';
import { settlements } from './settlements.js';
import { summit } from './summit.js';
import { makeTextSprite } from './sprites.js';
import { buildTrailTent, tentFabric } from './fabric.js';
import { Site, facingPath, bed, joint, ledge, ashlar, stone, timber, mineral, solarPanel, wall, strip, lettering, rockColor } from './landform.js';

const bark = 0x544538, wood = 0x85705d, steel = 0x677377, dark = 0x3c3934;

function rubble(site, cx, cz, n, radius, size) {
  const { rand } = site;
  for (let i = 0; i < n; i++) {
    const theta = rand()*6.283, r = radius*Math.sqrt(rand());
    const x = cx + r*Math.cos(theta), z = cz + .78*r*Math.sin(theta);
    const w = size*(.2 + rand()**1.9), h = w*(.22 + .43*rand());
    site.rock(bed, rockColor(rand), x, site.floor(x,z)+h*.15, z, w, h, w*(.49 + rand()*.4),
      6.28*rand(), .49*rand(), .27*rand());
  }
}

// 01a, 31. The stays do not meet in a perfect apex. Two uprights extend
// above the half-deck, the third sticks out independently on the right.
function oldBeacon(group, wp) {
  const site = facingPath(group, wp, 2.95, .45, -.15);
  const feet = [[-.58,.34],[.51,.44],[.66,-.41],[-.45,-.43]];
  const tops = [[-.35,2.46,.08],[-.12,2.52,.07],[.55,1.94,-.23],[-.17,1.83,-.07]];
  for (const [i, [x,z]] of feet.entries()) {
    const a = [x, site.floor(x,z)-.18,z], top = tops[i];
    site.beam(i%2 ? bark : wood, a, top, i === 1 ? .089 : .062, 0, true);
    const mid = top.map((q,j) => .66*q+.34*a[j]);
    const stay = [x*2.26, site.floor(x*2.26,z*1.86)-.09, z*1.86];
    site.beam(i%2 ? wood : dark, stay, mid, .047, 0, true);
    site.beam(bark, [x, a[1]+.27, z], [top[0]-.11,top[1]-.08,top[2]-.03], .027);
    for (let k = 0; k < 4; k++) site.box(0x433d37, mid[0], mid[1]+k*.015, mid[2], .103, .009, .098);
    rubble(site, x, z, 17, .45, .34);
  }
  for (const [a,b] of [
    [[-.94,.12,.59],[.86,.68,.31]], [[.03,.1,.73],[-.42,1.85,.03]],
    [[-.48,1.48,.17],[.46,1.56,.17]], [[-.4,1.52,.21],[.51,1.63,.18]],
    [[.68,.19,-.17],[-.38,1.06,.27]], [[-.44,.73,-.4],[.47,.73,-.37]],
    [[.77,.3,-.36],[-.57,.04,.44]], [[-.37,2.13,0],[.29,1,-.33]],
  ]) site.beam(wood, a, b, .049);
  for (let i=0; i<6; i++) site.box(i%3 ? wood : bark, -.35+i*.112,1.57,.04,.103,.037,.55,.016*i,0,.06);
  site.beam(0x943326,[-.347,2.21,.095],[-.121,2.15,.108],.046,.032);
  strip(site, [-.118,2.18,.13], .216, .432, 0xc53d33, -.83);
  strip(site, [.1,.41,.55], .113, .39, 0xe1b246, -.84);
  strip(site, [-.4,.99,.32], .096, .225, 0xd4b03a, .19);
  // 00:49–00:55. The weather instrument stands on a separate footing to
  // one side of the timber stays. Its small panel faces out over the turf.
  const u = 2.14, v = -.62, y = site.floor(u,v);
  for (const side of [-1,1]) {
    site.rock(ledge,0xa7a196,u+side*.23,y-.029,v,.55,.19,.61,.08,.1,.19);
    site.beam(steel,[u+side*.18,y+.07,v+.18],[u,y+.73,v],.024);
    site.beam(steel,[u+side*.18,y+.07,v-.18],[u,y+.73,v],.024);
    site.beam(steel,[u+side*.13,y+.07,v+.43],[u+side*.13,y+.56,v+.14],.017);
  }
  site.box(0xe3e2d8,u,y+.435,v,.24,.24,.22);
  site.beam(0xd7dad6,[u,y+.036,v],[u,y+1.36,v],.027);
  site.box(0xe7e4db,u,y+1.29,v,.37,.027,.058);
  for (let i=0;i<6;i++) site.box(0xe4dfd7,u-.14,y+.89+i*.034,v,.131,.026,.152);
  site.beam(steel,[u,y+.81,v],[u-.14,y+.89,v],.02);
  solarPanel(site,u,y+.344,v+.28,.36,.53,-.66);
  site.finish();
}

// 01b, 32. Four tapered lattice uprights, riveted cross-ties, a caged
// ladder, a ring balcony, the off-axis solar rack and a small weather mast.
function newBeacon(group, wp) {
  const site = facingPath(group, wp, -3.51, .52, -.56);
  function leg(i, y) {
    const radius = .432 - .095*y;
    return [i === 0 || i === 3 ? -radius : radius, y, i < 2 ? radius : -radius];
  }
  for (let i = 0; i < 4; i++) {
    const [x,,z] = leg(i, 0), next = (i+1)%4;
    const floor = site.floor(x, z);
    site.rock(ashlar, 0xbebbb3, x, floor-.049, z, .29, .32, .27);
    site.beam(steel, [x, floor+.021, z], leg(i, 3.06), .041, .04, true);
    for (let k = 0; k < 6; k++) {
      const a = k*.5, b = a+.5;
      site.beam(steel, leg(i, a), leg(next, a), .022, .018);
      site.beam(steel, leg(i, a), leg(next, b), .017, .014);
      site.beam(steel, leg(i, b), leg(next, a), .014, .011);
      site.box(steel, ...leg(i, a), .079, .089, .071);
      site.box(0x333938, ...leg(i, a), .084, .018, .074);
    }
  }
  function ring(x, y, z, radius, width) {
    const point = i => [x+radius*Math.cos(i*Math.PI/10),y,z+radius*Math.sin(i*Math.PI/10)];
    for (let j = 0; j < 20; j++) site.beam(steel, point(j), point(j+1), width);
  }
  for (const y of [2.67,2.89,3.07]) ring(0,y,0,.445,.016);
  for (let i = 0; i < 12; i++) {
    const x = .445*Math.cos(i*Math.PI/6), z = .445*Math.sin(i*Math.PI/6);
    site.beam(steel, [x,2.66,z], [x,3.079,z], .019);
    site.beam(steel, [0,2.665,0], [x,2.665,z], .025);
    site.beam(steel, [x*.37,2.37,z*.37], [x,2.665,z], .013);
  }
  for (let i = 0; i < 20; i++) site.box(0x67696b,-.354, .22+i*.121, .105, .042, .012, .233);
  for (const z of [-.014,.224]) site.beam(steel, [-.354,.12,z], [-.354,2.635,z], .017);
  for (let i = 0; i <= 5; i++) ring(-.378,.75+i*.347,.1,.158,.009);
  site.box(0x909b9e, 0, 3.127, 0, .135, .13, .142);
  site.box(0xb7b9b4, 0, 3.23, .072, .25, .098, .144, .18, -.26, -.28);
  site.beam(dark, [.136,2.91,.03],[.136,3.373,.03],.011);
  for (const y of [.88,1.6]) {
    site.beam(steel, [0,y-.22,.28], [0,y-.22,.78], .026);
    solarPanel(site, 0, y, .55, .66, .613, -.53);
  }
  for (let i = 0; i < 3; i++) {
    const x = .96 + i*.42, z = .455, y = site.floor(x,z);
    for (const side of [-1,1]) {
      site.beam(steel, [x+side*.174, y-.16, z-.24], [x+side*.174, y+.71, z-.24], .024);
      site.beam(steel, [x+side*.174, y-.11, z+.24], [x+side*.174, y+.17, z+.24], .02);
      site.beam(steel, [x+side*.174, y+.67, z-.24], [x+side*.174, y+.18, z+.24], .021);
    }
    solarPanel(site, x, y+.454, z, .403, .78, -.77);
  }
  const y = site.floor(-1.36, .09);
  site.beam(0xdeddda, [-1.36,y-.19,.09], [-1.36,y+.94,.09], .035);
  site.box(0xe3e6d9, -1.46, y+.36, .09, .145, .217, .132);
  site.box(0x2e3739, -1.36, y+.96, .09, .24, .025, .022);
  for (const x of [-1.48,-1.24]) site.box(dark, x, y+.99, .09, .044, .063, .047);
  solarPanel(site, -1.27, y+.726, .15, .154, .275, -.81);
  rubble(site, 0, 0, 82, 2.05, .44);
  for (const [x,z,w] of [[-.84,1.23,.89],[-.55,1.55,.58],[1.91,1.2,.62],[-1.65,-.71,.73]]) {
    site.rock(ledge,rockColor(site.rand),x,site.floor(x,z),z,w,.43,w*.71,site.rand(),-.19,.11);
  }
  site.finish();
}

// 30 and the earlier autumn view. Low, unmortared courses running across
// the slope, with a second, fallen return wall extending downhill.
function baiqi(group, wp) {
  const site = facingPath(group, wp, 2.73, .22, .3);
  const { rand } = site;
  function fragment(cx, cz, yaw, length, left, hollow, right) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let j=0; j<Math.max(left,right); j++) {
      for (let u=0; u<length-.04;) {
        let width = Math.min(.17+rand()**1.47*.32, length-u);
        if (length-u-width<.09) width=length-u;
        const t = (u+width*.5)/length;
        u += width;
        const end = t<.53 ? left : right;
        const layers = hollow + (end-hollow)*Math.abs(2*t-1)**.79;
        if (j>=layers-.96*rand()) continue;
        const along = (t-.5)*length;
        const across = .048*Math.sin(4*along+.5*j)+rand()*.068-.034;
        const x = cx+along*c+across*s, z = cz-along*s+across*c;
        const y = .021+.099*j+.026*Math.sin(3*along+cx);
        site.rock(rand()<.79 ? ledge : bed, rockColor(rand), x,y,z,
          width+.047,.116+rand()*.041,.287+.11*rand(),yaw+rand()*.384-.191,rand()*.21-.105,.39*rand()-.21);
      }
    }
  }
  fragment(-.08,-.53,-.09,2.58,9,4,7);
  fragment(-1.19,.11,1.51,1.31,4,3,8);
  fragment(.97,.17,1.69,1.39,8,5,7);
  fragment(.63,.84,.09,.91,5,4,7);
  // The snow sequence at 04:37 shows the name board below a small stone
  // lintel. It occupies the broken return, below the two high wall ends.
  for (const side of [-1,1]) {
    for (let i=0; i<5; i++) {
      const x = -.13+side*(.286-.015*i);
      site.rock(ledge,rockColor(rand),x,.034+i*.089,-.12+.018*rand(),
        .215+.085*rand(),.118,.421+rand()*.073,.21*(rand()-.5),.08,.14*side);
    }
    site.beam(bark,[-.1,.657,-.09],[-.12+side*.47,.437,-.044],.063);
    site.beam(wood,[-.13+side*.132,.46,.142],[-.13+side*.157,.327,.16],.012);
  }
  site.box(0x342d28,-.13,.215,-.172,.38,.425,.129);
  site.rock(ledge,0xaca595,-.14,.471,-.094,.87,.132,.582,-.056,.04,-.04);
  site.rock(bed,0x898479,-.07,.548,-.214,.68,.26,.47,-.2,-.19,.166);
  const sign = lettering(site,'白起庙',-.117,.313,.183,.404,.148,'#34241c','#d5bc90');
  sign.rotation.z = -.094;
  site.box(wood,-.117,.313,.164,.434,.167,.034,0,0,-.094);
  site.barrier(-.08,.152,-.53,2.56,.44,.323,-.09);
  site.barrier(-.12,.195,-.108,.735,.516,.386);
  site.barrier(-1.19,.136,.11,1.26,.41,.31,1.51);
  site.barrier(.97,.2,.17,1.34,.59,.32,1.69);
  site.barrier(.63,.174,.84,.9,.5,.31,.09);
  // Loose plates below the break, embedded on one edge with tufts between.
  for (let i=0; i<84; i++) {
    const z = .61+rand()*1.06, x = .83+(rand()-.5)*(2.11-z*.57);
    const w = .164+rand()*.211;
    const y = site.floor(x,z)+.031+.28*Math.max(0,1.6-z)*rand();
    site.rock(ledge,rockColor(rand),x,y,z,w,.081+rand()*.108,.32,rand()*2.7,rand()*.65,rand()*.64);
  }
  site.beam(bark,[.84,.23,.73],[.8,.953,.75],.053);
  site.beam(wood,[.81,.71,.74],[.75,.872,.77],.037);
  rubble(site, -.83, .09, 54, .95, .318);
  for (let i=0; i<128; i++) {
    const x = rand()*3.48-1.91, z = .71+rand()*1.04;
    if (Math.abs(x-.77)<.77) continue;
    tuft(site,x,z,.103+.252*rand(),rand()<.5 ? 0x869155 : 0x9d9459);
  }
  site.finish();
}

// 03 / 04:18. The two large blocks behind the shrine are undercut by
// frost. Sheets split off the top and jut out above the much smaller niche.
function shrine(group, wp) {
  const site = facingPath(group, wp, -3.95, 1.34, .41);
  for (const [x,y,z,w,h,d,yaw,roll] of [
    [-.83,.21,.04,1.59,1.27,1.83,-.21,.11], [.83,.234,.1,1.41,.99,1.84,.18,-.13],
    [-.96,.929,.09,1.45,.762,1.97,-.22,.142], [.878,.947,.091,1.29,.789,1.93,.26,-.086],
    [-.87,1.341,.082,1.57,.224,2.03,.15,.186], [.752,1.324,.194,1.56,.237,2.12,-.12,.103],
    [-.81,1.548,-.19,1.46,.367,1.741,.241,.13], [.54,1.555,.22,1.91,.266,1.98,-.05,.188],
    [.36,1.796,-.043,1.71,.287,1.61,-.202,.067], [-.94,1.762,.044,1.351,.233,1.43,.11,-.096],
    [-.26,1.952,-.19,1.732,.157,1.35,.15,-.124], [-.816,.092,1.117,1.49,1.01,1.141,.14,-.216],
  ]) site.rock(y<1.2 ? joint : ledge,rockColor(site.rand),x,y,z,w,h*1.164,d,yaw,.018,roll,true);
  site.rock(ledge,0x827966,-.17,1.261,-.06,2.12,.326,1.68,.23,.024,-.018,true);
  // Recess the back wall and the sill behind the irregular jambs. The
  // corbelled gable sits under the shadow of the overhanging rock.
  site.box(0x3f3430,0,.86,1.061,.57,.482,.142);
  for (let i=0; i<6; i++) site.box(i%2 ? 0x453c32 : 0x534539,(i-2.5)*.077,.878,1.147,.073,.406,.024);
  wall(site,.255,1.157,.993,.731,.374,-.03,-.13,1.2);
  for (const side of [-1,1]) {
    for (let i=0; i<5; i++) {
      const x = side*(.246+.023*site.rand()-.006*i);
      site.rock(ledge,rockColor(site.rand),x,.697+i*.085,1.235,.152,.102,.381,
        .22*site.rand()-.12,.08,.14*site.rand()-.08);
    }
    site.rock(ledge,0xbdb6a9,side*.148,1.159,1.252,.381,.089,.471,0,.07,-side*.29);
  }
  site.rock(ashlar,0xd0c9bb,-.014,.62,1.237,.744,.102,.46,-.04,0,-.04);
  site.rock(ashlar,0xc4bcad,0,1.086,1.237,.671,.098,.49,.026,.02,.018);
  site.rock(ledge,0x79705b,-.82,1.23,.82,1.19,.134,.96,-.198,-.059,.25);
  site.rock(ledge,0x948e7e,.816,1.259,1.04,1.14,.119,.78,-.046,.038,.231);
  site.rock(ledge,0xb9b09a,.71,1.48,1.017,1.66,.17,.711,.24,-.109,.11);
  const base = site.floor(3.45,-.56);
  for (let k=0; k<9; k++) {
    const r = 1-k/12;
    const x = 3.5-.37*Math.sin(k*.41), z = -.47+.21*Math.sin(k*1.42);
    site.rock(ledge,rockColor(site.rand),x,base+.21*k-.06,z,
      r*2.26,.37+site.rand()*.14,r*2.17,.84*k,-.083,.18);
    if (k<5) site.rock(bed,rockColor(site.rand),x+.89*r,base+.21*k,z+.42,
      r*1.19,.52,r,.31*k,-.213,.44);
  }
  rubble(site,1.272,.46,196,3.14,.493);
  for (const [x,z,w] of [[-1.82,1.17,.95],[-1.21,1.59,1.04],[.88,1.75,.51],[2.6,1.16,1.43],[3.11,1.31,.83]]) {
    site.rock(ledge,rockColor(site.rand),x,site.floor(x,z),z,w,w*.69,w*.73,site.rand(),.17,.04);
  }
  site.finish();
}

function monument(group, wp) {
  const site = facingPath(group, wp, -2.74, -1.46, -.12);
  const { rand } = site;
  for (let row = 0; row <= 5; row++) {
    const n = 17 - row*2, r = .776 - row*.122;
    for (let i = 0; i < n; i++) {
      const a = i*6.283/n + row*.67, d = r + .054*(rand() - .5);
      const x = d*Math.cos(a), z = d*Math.sin(a);
      const y = site.floor(x,z)*(1 - row/5) + row*.117;
      site.rock(bed, rockColor(rand), x, y, z, .28 + rand()*.18, .19 + rand()*.09,
        .34, a + rand()*.85, rand()*.91, rand()*.52 - .26);
    }
  }
  site.box(0xb7b2a2, 0, 1.033, 0, .156, 1.173, .148);
  site.barrier(0,1.033,0,.156,1.173,.148);
  site.barrier(0,.21,0,.83,.58,.83);
  // Photo 35 faces the memorial. The film cuts to the back at 07:58.
  lettering(site, '鳌山·太白遇难山友纪念碑', 0, 1.16, .076, .132, .84, '#302e28', '', true);
  lettering(site, '山无陵与天阙', 0, 1.158, -.076, .131, .762, '#292a25', '', true).rotation.y = Math.PI;
  site.rock(ledge,0x756c59,-.18,.446,.31,.34,.35,.46,.497,-.18,.42);
  strip(site, [-.14,.51,.561], .137, .374, 0xce331e, -.51);
  rubble(site, 0, 0, 48, 1.27, .379);
  site.finish();
}

function stack(site, x, z, height, radius) {
  const { rand } = site;
  const start = site.floor(x,z) - .063;
  let y = start;
  const count = Math.max(4,Math.round(height/(.312*radius)));
  const tilt = rand()*.27 - .135;
  for (let i = 0; i < count; i++) {
    const t = i/count;
    const size = radius*(1.81-t*.96)*(.84+.44*rand());
    const h = height/count*(.67+.73*rand());
    site.rock(ledge, rockColor(rand), x + tilt*t + .033*rand(), y+h*.43, z + .057*rand(),
      size*(.72+.58*rand()), h*1.09, size*(.65+.57*rand()), rand()*6, tilt*.37, tilt*.55);
    y += .875*h;
  }
  site.rock(ledge, 0x9e988b, x+tilt, y+.027,z, radius*.74, radius*.45, radius*.6, rand());
  site.barrier(x+tilt*.5,(start+y)*.5,z,radius,y-start,radius);
}

function array(group, wp) {
  const site = new Site(group, wp);
  const { rand } = site;
  const points = [[-2.54,1.62,1.95,.44],[-3.79,1.1,1.29,.5],[-4.66,3.13,1.08,.36],[3.13,-1.7,1.29,.36]];
  for (let i = 0; i < 175; i++) {
    const side = rand() < .5 ? -1 : 1;
    const x = side*(1.84 + rand()**1.25*32), z = (rand()-.49)*65;
    if (points.some(([u,v]) => (x-u)**2 + (z-v)**2 < 1.16)) continue;
    const p = site.point(x,z);
    if (routeDistance(p.x,p.z)<1.02) continue;
    const h = .27 + 1.34*rand()**2;
    points.push([x,z,h,.181+h*.153]);
  }
  for (const [x,z,h,r] of points) {
    stack(site,x,z,h,r);
    site.rock(ledge,rockColor(rand),x,site.floor(x,z)-.091,z,r*3.13,.36,r*2.7,rand()*6.28,.09,-.11);
  }
  rubble(site,-2.73,1.48,127,2.5,.69);
  site.finish();
}

function thunder(group, wp) {
  const site = facingPath(group, wp, 3.91, 1.4, -.23);
  const { rand } = site;
  // 41 / 10:40. The right bay is down. Two ridge purlins are still propped
  // up by the leaning front posts. Half of the rear wall remains standing.
  wall(site, -.157, -.86, 3.93, .647, .226, -.046, -.319, 2.7);
  wall(site, -1.74, 0, 1.72, .59, .27, 1.56, -.31, 2.38);
  for (const [x,z,h,dx] of [[-1.64,.82,1.12,.09],[-1.72,-.83,.967,.21],[.13,.94,.917,-.074],[.27,-.91,1.11,-.2],[1.64,.79,.486,-.5]]) {
    site.beam(bark, [x,site.floor(x,z)-.12,z], [x+dx,h,z-.051], .122, .114, true);
  }
  for (const z of [-.84,0,.84]) {
    const h = .93 + .35*(1-Math.abs(z));
    site.beam(wood, [-1.99,h+.07,z],[.44,h-.02,z],.092,.11);
    site.beam(bark, [.32,h,z],[2.46,.082,z+.19],.105,.124);
  }
  for (let i = 0; i < 25; i++) {
    const x = -1.81 + i*.16, drop = .54*Math.max(0,x-.21);
    if (i < 9 || rand() < .37) site.beam(i%2 ? 0x6f6559 : 0x898178,
      [x,1.337-drop,0], [x+.093,1.027-drop,.977],.14,.055);
    if (i%4) site.beam(wood, [x,1.26-drop,0], [x+.061,1.04-drop,-.97],.067,.066);
    if (i%2) site.beam(wood, [x,site.floor(x,1.1)+.069,1.1], [x+rand(),.23+rand()*.31,rand()-.3],.058,.124);
  }
  for (const [x,z] of [[-1.65,.95],[-1.76,-.77],[.09,.87]]) {
    const y = site.floor(x,z);
    for (let i=0; i<5; i++) site.rock(ledge,rockColor(rand),x,y+.062*i,z,.49,.098,.54,i*.44);
  }
  for (let i=0; i<11; i++) {
    const x = -1.93+3.93*rand(), z = 1.03+rand()*.92;
    site.beam(i%2 ? 0x756b61 : 0x857b6b,[x,site.floor(x,z)+.069,z],
      [x+.26+rand()*.48,.29+rand()*.53,z-1.1-rand()*.45],.07,.094);
  }
  rubble(site,.1,.21,208,3.17,.65);
  site.finish();
}

// Bend and taper each piece along its own centreline. Ridges run along the
// grain to the end of the wood, including the exposed roots above the soil.
function bole(site, path, radius, tip, colour, solid = false) {
  const curve = new THREE.CatmullRomCurve3(path.map(p=>new THREE.Vector3(...p)));
  const steps = 5*path.length, sides = 16, length = curve.getLength();
  const tube = new THREE.TubeGeometry(curve,steps,1,sides,false);
  const pos = tube.attributes.position;
  const center = new THREE.Vector3(), point = new THREE.Vector3();
  for (let row=0; row<=steps; row++) {
    const t = row/steps, r = tip+(radius-tip)*(1-t)**1.31;
    curve.getPointAt(t,center);
    for (let j=0; j<=sides; j++) {
      const k = row*(sides+1)+j;
      const angle = j*2*Math.PI/sides;
      const knot = .96+.17*Math.sin(angle*5+4*t)+.083*Math.cos(23*t+angle*3);
      tube.attributes.uv.setXY(k,t*length,j/sides+.07*Math.sin(t*6.28));
      point.fromBufferAttribute(pos,k).sub(center).multiplyScalar(r*knot).add(center);
      pos.setXYZ(k,point.x,point.y,point.z);
    }
  }
  tube.computeVertexNormals();
  const batch = solid ? site.solids : site.batch;
  batch.place(tube,barkSkin,colour,0,0,0,1,1,1);
}

function crookedPine(group, wp) {
  // Wind-pruned larch in 02 and 29. The two fans are on separate knees of
  // the same bole. Each branch ends in sprays of tapering needle clusters.
  const site = facingPath(group, wp, 2.72, 0, -.27);
  const { rand } = site;
  const foliage = new THREE.BufferGeometry(), sprays = [];
  for (let j=0; j<13; j++) {
    const angle = j*2.4, c = Math.cos(angle), s = Math.sin(angle);
    const y = rand()*.66;
    const a = [0,y,0], b = [s*.142,y+.052,-c*.142], d = [c*.457,y+.49,s*.457];
    sprays.push(...a,...b,...d,...d,...b,...a);
  }
  foliage.setAttribute('position',new THREE.Float32BufferAttribute(sprays,3));
  foliage.computeVertexNormals();
  const trunk = [[.27,-.13,0],[.094,.312,-.025],[-.12,.49,.01],[-.106,.69,-.03],
    [-.235,.85,.02],[-.089,1.047,.04],[-.162,1.13,.011],[-.27,1.17,.028],[-.165,1.264,-.02],
    [-.311,1.31,.032],[-.243,1.381,.026]];
  bole(site,trunk,.133,.022,0x978e7f,true);
  for (let i=0; i<5; i++) {
    const path = trunk.map(([x,y,z],j) => {
      const a = i*1.257+y*3.7, r = .014+.091*(1-j/trunk.length)**2;
      return [x+r*Math.cos(a),y,z+r*Math.sin(a)];
    });
    bole(site,path,.039,.003,i%2 ? 0x998b78 : bark);
  }
  for (let i=0; i<8; i++) {
    const a = i*2.397, w = .52+rand()*.31;
    const x = .21+w*Math.cos(a), z = .39*Math.sin(a);
    const t = [x,site.floor(x,z)+.023,z];
    const endX = x+.22*Math.cos(a-.51), endZ = z+.19*Math.sin(a-.51);
    const mid = [.17+.4*x,site.floor(.17+.4*x,.38*z)+.156,.38*z+.049];
    bole(site,[trunk[1],mid,t,[endX,site.floor(endX,endZ)-.084,endZ]],.052,.009,0x998b79);
    site.shadow(x,z,.42,.57);
  }
  function fan(origin, scale) {
    for (let i = 0; i < 16; i++) {
      const angle = 2.4*i, t = i/16, radius = scale*(.73-.521*t)*(.57+rand()*.69);
      const point = u => [origin[0]+Math.cos(angle)*radius*u-.106*t,
        origin[1]+scale*(.421*t+.064*u*u), origin[2]+.7*radius*Math.sin(angle)*u];
      site.beam(bark, origin, point(.4), .033*scale);
      site.beam(dark, point(.4), point(1), .018*scale);
      for (let k = 0; k < 8; k++) {
        const a = angle + (k%2 ? .94 : -.94), p = point(.32+.085*k);
        const q = [p[0]+Math.cos(a)*.097*scale,p[1]+.103*scale,p[2]+Math.sin(a)*.096*scale];
        site.beam(dark, p, q, .008*scale);
        for (let j = 0; j < 4; j++) {
          const pos = p.map((v,axis) => v + (q[axis]-v)*.323*j);
          site.batch.place(foliage, timber, j<2 ? 0x435131 : 0x607937, ...pos,
            .078*scale,(.059+rand()*.05)*scale,.068*scale, a+j, .42+rand()*.56);
        }
      }
    }
  }
  fan(trunk.at(-1),1);
  bole(site,[trunk[2],[-.27,.61,.063],[-.537,.564,.139],[-.735,.769,.135]],.082,.019,bark);
  fan([-.735,.769,.135],.714);
  bole(site,[[-.538,.553,.139],[-.707,.42,.16],[-.671,.36,.201],[-.73,.318,.246]],.021,.004,wood);
  bole(site,[trunk[6],[-.04,1.102,.08],[.075,1.086,.072],[.18,1.12,.086]],.027,.006,wood);
  bole(site,[[-.823,.79,.18],[-1.072,1.004,.155],[-1.39,1.086,.25]],.028,.006,bark);
  for (const [x,z,angle] of [[-2.72,-1.33,.8],[3.41,-.88,2.1],[-3.7,1.91,1.4]]) {
    const start = [x,site.floor(x,z)-.09,z];
    const knee = [x+.43*Math.cos(angle),start[1]+.29,z+.45*Math.sin(angle)];
    const tip = [x+.86*Math.cos(angle),start[1]+.64,z+.75*Math.sin(angle)];
    bole(site,[start,knee,[knee[0]+.03,knee[1]+.197,knee[2]+.26],tip],.092,.022,0x998977);
    fan(tip,.53);
  }
  rubble(site, .15, 0, 109, 1.54, .25);
  site.finish();
}

function brokenTimber(group, wp) {
  const site = facingPath(group, wp, wp.id === 'shed' ? -3.4 : 3.4, -.83);
  const log = t=>{
    const x = -1.2+2.5*t, z = .29*t+.064*Math.sin(t*5);
    return [x,site.floor(x,z)+.135+.055*Math.sin(t*4.2),z];
  };
  const woodTone = wp.id === 'shed' ? 0x786149 : 0x897969;
  bole(site,[log(0),log(.31),log(.67),log(1)],.149,.089,woodTone,true);
  site.beam(0xb19265,log(-.006),log(.009),.312);
  for (let j=0; j<9; j++) {
    const a = log(j/9), b = log((j+1)/9);
    site.shadow(a[0],a[2],.36,.75);
    for (let k=0;k<3;k++) {
      const angle = k*2.11+.18*j;
      const r = .149-.0062*j;
      const point = p=>[p[0],p[1]+r*Math.sin(angle),p[2]+r*Math.cos(angle)];
      site.beam(k===0 ? wood : bark,point(a),point(b),.032);
    }
  }
  site.beam(0xc2a477,log(.996),log(1.009),.162);
  for (let i = 0; i < 4; i++) {
    const [x,y,z] = log(.037+.262*i);
    site.beam(bark,[x,y,z],[x-.124,y+.221,z+.121],.052);
  }
  if (wp.id === 'shed') {
    const y0 = site.floor(-1.2,0), y1 = site.floor(1.3,.29);
    site.beam(wood, [.58,y1+.03,.38],[1.75,site.floor(1.75,.04)+.03,.04],.071);
    rubble(site, -.57, -.11, 58, 1.41, .246);
    const branch = [log(.18),[-.93,y0+.24,.31],[-1.19,y0+.34,.45],[-1.28,y0+.32,.74]];
    bole(site,branch,.052,.014,bark);
    bole(site,[branch[2],[-1.43,y0+.36,.51],[-1.72,y0+.29,.42]],.025,.011,wood);
  } else {
    // At the wind gap a low, twisted root plate is exposed uphill. Dry
    // boughs fork down the slope and disappear under the new growth.
    const [x,y,z] = log(.038);
    for (let i=0; i<8; i++) {
      const a = i*.81, h = .33+.46*site.rand();
      const turn = Math.sin(a), out = Math.cos(a);
      const elbow = [x-.25,y+.47*h*turn,z+.51*h*out];
      const tip = [x-.33+.2*site.rand(),y+h*turn,z+h*out];
      site.beam(bark,[x,y,z],elbow,.111);
      site.beam(wood,elbow,tip,.064);
      site.beam(wood,elbow,[tip[0]-.13,tip[1]-.21*out,tip[2]+.21*turn],.031);
    }
    for (const [t,h,d] of [[.27,.59,-.33],[.41,.19,.64],[.56,.37,-.41],[.8,.53,.246]]) {
      const p = log(t);
      const joint = [p[0]+.19,p[1]+.53*h,p[2]+.58*d];
      site.beam(0x8a7e6a,p,joint,.081);
      site.beam(0xa0937d,joint,[p[0]+.47,p[1]+h,p[2]+d],.046);
      site.beam(wood,joint,[p[0]+.21,p[1]+h,p[2]+.71*d],.035);
    }
    rubble(site,.51,.37,42,1.63,.248);
  }
  site.finish();
}

function boulderSpring(group, wp) {
  const site = facingPath(group, wp, 2.79, .19, -.24);
  site.rock(bed, 0x777466, 0, .154, -.07, 1.67, 1.04, 1.21, .03, -.21,.147,true);
  site.rock(bed, 0x817f74, -.83,.038,.33,.821,.585,.707,.47,.23,-.18);
  site.rock(bed, 0x484c3a, .641,.084,.311,.54,.351,.722,-.3,.08,-.32);
  rubble(site, .043, .209, 29, .86, .237);
  for (let j=0; j<204; j++) {
    const a = site.rand()*6.28, r = .73+site.rand()**1.48*2.49;
    const x = r*Math.cos(a), z = r*Math.sin(a)-.22;
    if (z>1.57 || (z>.49 && Math.abs(x+.23)<.69)) continue;
    const colour = j%4 ? 0x9c983e : 0xbf8a3d;
    tuft(site,x,z,.16+.32*site.rand(),colour);
  }
  site.finish();

  // The fixed outcrop and the refillable pool have separate lifetimes.
  // Place the rock lip in the same local frame as the three wet clefts.
  const seep = new Site(group,WATER_BY_ID['w-tower']);
  for (const [x,z,w,h,d,yaw,tilt] of [
    [.50,-.40,.55,.314,.277,-.44,.17], [.54,-.14,.53,.218,.208,.09,-.27],
    [.46,.12,.42,.217,.225,-.11,.07], [.52,.29,.51,.281,.169,.36,-.16],
    [.71,.037,.56,.45,.873,.21,-.12], [-.29,-.26,.24,.127,.391,.6,.21],
    [.047,.46,.42,.159,.27,-.34,.16], [-.19,.35,.21,.102,.276,-.48,-.31],
  ]) {
    seep.rock(ledge,0x726f60,x,seep.floor(x,z)+.12*h,z,w,h,d,yaw,tilt,.11);
  }
  const {rand} = seep;
  for (let i = 0; i < 465; i++) {
    const a = rand()*6.28, r = .38 + rand()**1.46*1.21;
    const x = .046 + .87*r*Math.cos(a), z = 1.24*r*Math.sin(a);
    if (x < -.937 || (x > .37 && Math.abs(z)<.57)) continue;
    if (i%4 && r > .49) {
      const size = .088 + (.04+.132*r)*rand();
      tuft(seep,x,z,size,i%3 ? 0x868142 : 0x6b7239);
    } else {
      const w = .018+.078*rand()**2;
      seep.rock(bed,i%2 ? 0x58523c : 0x878374,x,seep.floor(x,z),z,w,.67*w,.79*w,a,.21,.14);
    }
  }
  seep.shadow(.09,0,1.26,.96);
  seep.finish();
}

function summitMarker(group, wp) {
  const site = facingPath(group, wp, -2.39, -.68);
  stack(site, 0, 0, .65, .409);
  site.beam(bark, [0,.14,0],[-.07,1.412,.05],.052);
  for (let i = 0; i < 5; i++) strip(site, [-.06,1.32-i*.037,.072], .076, .49+site.rand()*.31,
    [0xc7391d,0x9c270a,0xc0a767,0xe04e27,0xd9c1a0][i], -.73+i*.11);
  const y=site.floor(1.35,-.37);
  site.beam(wood,[1.37,y-.28,-.43],[1.49,y+1.33,-.57],.061);
  strip(site,[1.478,y+1.25,-.53],.193,.57,0xba2b19,-.77);
  strip(site,[-.09,1.17,.077],.16,.74,0xe09924,.48);
  rubble(site,.32,.19,216,2.7,.731);
  site.finish();
}

// Photo 44. Project both rows of paint and the two strokes of each arrow
// onto the fractured stone itself. The paint follows the chipped edges.
function paintedStone(group, wp) {
  const site = facingPath(group,wp,-1.96,.497,.32);
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0,0,768,512);
  ctx.fillStyle = ctx.strokeStyle = '#ed3f28';
  ctx.font = 'bold 104px "STKaiti", "Kaiti SC", "KaiTi", serif';
  ctx.textAlign = 'center';
  ctx.fillText('大爷海',397,174);
  ctx.fillText('方 向',402,304);
  ctx.lineWidth = 12;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [x,y,angle] of [[239,226,.76],[587,211,-.09]]) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0,134); ctx.lineTo(0,0);
    ctx.moveTo(-32,49); ctx.lineTo(0,0); ctx.lineTo(31,49);
    ctx.stroke();
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const paint = mineral.clone();
  paint.onBeforeCompile = mineral.onBeforeCompile;
  paint.map = texture;
  const block = ledge[1].clone();
  const {uv,position,normal} = block.attributes;
  for (let i=0; i<position.count; i++) {
    const front = normal.getZ(i)>.25;
    uv.setXY(i,front ? .5+position.getX(i) : 0,front ? .5+position.getY(i) : 0);
  }
  site.solids.place(block,paint,0xc4bdb1,-.03,.17,0,1.47,.975,.859,-.14,-.367,-.044);
  rubble(site,0,.11,48,1.07,.281);
  site.finish();
}

// Each camp has its own footprint from the tent clusters in 07, 28, 34,
// 36, 38–40 and 43. The hiker's stove / resupply objects remain interactive.
const camps = {
  shed: [[2.58,1.71,0xae784d]],
  camp2900: [[-3.02,-1.07,0xdcd4b7],[-3.68,1.21,0x8a6540],[2.47,2.74,0xb64d27]],
  hollow: [[-5.11,-2.4,0xd35336],[-3.12,1.45,0xee8c2b],[4.18,-.48,0xd35b46],[5.78,3.87,0x98ac64],[-3.43,6.44,0xa6c4c5]],
  saddle: [[-4.13,4.28,0xe8763a],[3.96,-2.56,0xd44c29],[5.01,.41,0xceac4f]],
  west: [[-3.7,-3.46,0xb84c2e],[2.85,-2.26,0x536458]],
  east: [[3.37,-2.4,0xbf3d2a],[4.67,-.46,0x909967],[2.76,1.49,0xcb6252],[-3.7,.17,0x884538]],
  rest: [[3.01,-1.93,0x748b77]],
};
// Photo 28. A single-pole shelter has eight guy points, slackening panels
// between the corners and a short, raised vent above the front seam.
function canvasShelter() {
  const group = new THREE.Group();
  const cloth = tentFabric(0xe2deca);
  const geo = new THREE.BufferGeometry(), pos=[], uv=[], indices=[];
  const radial = 40, rows = 10;
  for (let j=0; j<=rows; j++) for (let i=0; i<=radial; i++) {
    const a = i*Math.PI*2/radial, t=j/rows;
    const r = (.053 + 1.82*t)*(.99-.108*Math.sin(Math.PI*t))*(.945+.055*Math.cos(8*a));
    const h = 1.93*(1-t) - .081*Math.sin(a*4)**2*Math.sin(t*Math.PI);
    pos.push(r*Math.sin(a),h,r*Math.cos(a));
    uv.push(8*i/radial,t);
    const k=j*(radial+1)+i;
    if (i<radial && j<rows) indices.push(k,k+radial+1,k+1,k+1,k+radial+1,k+radial+2);
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const fly = new THREE.Mesh(geo,cloth);
  fly.castShadow = fly.receiveShadow = true;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(.48,.47,8),cloth);
  cap.position.y = 1.76;
  const seam = new THREE.Mesh(new THREE.CylinderGeometry(.014,.018,2.64,5),new THREE.MeshStandardMaterial({color:bark}));
  seam.position.set(0,.96,.953);
  seam.rotation.x = -.761;
  group.add(fly,cap,seam);
  group.userData.domeMat = cloth;
  return group;
}

// Photos 28, 18 and 71. The nearest Taibai larches have exposed roots,
// a long clear bole and knuckles where branches have broken off.
function campLarch(site,x,z,height,color) {
  const {rand} = site, y = site.floor(x,z);
  const radius = height*.024;
  const start = [x,y-.14,z], knee = [x-.047,y+.36,z+.023];
  const stem = [x,y+height*.34,z];
  bole(site,[start,knee,stem,[x,y+height*.72,z-.04],[x,y+height*.976,z]],radius,.014,0x594937);
  for (let i=0;i<8;i++) {
    const a = i*2.4, dx = (.31+rand()*.36)*Math.cos(a), dz = (.34+rand()*.34)*Math.sin(a);
    const u = x+dx, v = z+dz;
    const toe = [u,site.floor(u,v)+.018,v];
    const end = [u+dx*.32,site.floor(u+dx*.32,v+dz*.32)-.061,v+dz*.32];
    bole(site,[knee,[x+dx*.41,y+.072,z+dz*.33],toe,end],.053,.009,0x65503d);
  }
  for (let i=0;i<19;i++) {
    const t = .089+.031*i;
    const dir = i*2.4, length = (.12+rand()**2*.53)*(t>.24 ? 1.29 : .45);
    const h = y+t*height;
    const end = [x+length*Math.cos(dir),h+length*(rand()-.62)*.47,z+length*Math.sin(dir)];
    site.beam(bark,[x-.031,h,z],end,.023+.034*rand());
    if (length>.34) site.beam(wood,end,[end[0]+.142*Math.cos(dir),end[1]+.093,end[2]+.13*Math.sin(dir)],.019);
  }
  larchBoughs(site,x,y,z,height,color);
  site.shadow(x,z,1.49,.94);
}

function forestCamp(site, id) {
  if (id==='camp2900') {
    campLarch(site,-3.98,-1.42,5.78,0x526037);
    campLarch(site,-2.47,2.98,5.16,0x82813a);
    campLarch(site,3.13,-.89,5.86,0x9d8635);
    return;
  }
  campLarch(site,4.4,-3.37,4.76,0x5a6337);
  campLarch(site,-3.24,1.67,3.78,0x595a34);
  // Photo 40. Small flower patches are concentrated at the open edge,
  // beyond the tent pegs and on both sides of the trail to the spring.
  const {rand} = site;
  for (let i=0; i<43; i++) {
    const side = i%2 ? 1 : -1;
    const x = side*(1.02+rand()*4.17), z = i%3 ? -4.59-2.28*rand() : 3.2+rand()*2.73;
    const color = i%3 ? 0xfffcf4 : 0xe6b1f7;
    for (let j=0; j<15; j++) {
      const u=x+rand()-.5, v=z+rand()-.5, p=site.point(u,v);
      if (routeDistance(p.x,p.z)<.67) continue;
      const h = .125+rand()*.198;
      tuft(site,u,v,h,i%7 ? 0x9baf54 : 0xb0ae56);
      if (j%2) tuft(site,u+.029,v+.04,h*.83,color,true);
    }
  }
}

function camp(group, wp, fx) {
  const shelter = wp.id === 'shelter';
  const site = shelter ? new Site(group, SHELTER, 0) : new Site(group, wp);
  const tents = shelter ? SHELTER.tents.map((p,i)=>[...p,[0xb93523,0xe2603a,0x3e6597][i]]) : camps[wp.id];
  const { rand } = site;
  for (const [x,z,color] of tents) {
    const conical = wp.id==='camp2900' && color===0xdcd4b7;
    const tent = conical ? canvasShelter() : buildTrailTent(color,0,wp.alt>3030);
    const y = site.floor(x,z);
    const scale = .326 + rand()*.083;
    site.shadow(x,z,scale*(conical ? 3 : 2.71),.98);
    tent.scale.setScalar(scale);
    tent.position.set(x,y-.026,z);
    tent.rotation.order = 'YXZ';
    tent.rotation.y = Math.atan2(-x, -z) + (rand()-.5)*1.21;
    const normal = new THREE.Vector3(site.floor(x-.37,z)-site.floor(x+.37,z), .74,
      site.floor(x,z-.37)-site.floor(x,z+.37)).normalize();
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), normal);
    tent.quaternion.premultiply(tilt);
    fx.tentGlowMats.push(tent.userData.domeMat);
    site.group.add(tent);
    const ties = conical ? 8 : 4;
    for (let j=0; j<ties; j++) {
      const a = j*Math.PI*2/ties + tent.rotation.y;
      const peg = scale*(conical ? 2.47 : 2.12);
      const u = x + Math.sin(a)*peg, v = z + Math.cos(a)*peg;
      const anchor = new THREE.Vector3(.93*Math.sin(a-tent.rotation.y),.84,.93*Math.cos(a-tent.rotation.y));
      anchor.multiplyScalar(scale).applyQuaternion(tent.quaternion).add(tent.position);
      const floor = site.floor(u,v);
      site.beam(0xcdb589,anchor.toArray(),[u,floor+.014,v],.006);
      site.beam(0x706862,[u,floor-.031,v],[u+.018,floor+.039,v],.013);
    }
  }
  const u = shelter ? SHELTER.fire : wp.id === 'shed' ? 2.41 : -2.06, v = shelter ? 0 : .22;
  const center = site.point(u,v), y = heightAt(center.x,center.z);
  for (let i=0; i<12; i++) {
    const a = i*Math.PI/6, x = u+.235*Math.cos(a), z = v+.235*Math.sin(a);
    site.rock(bed, rockColor(rand), x, site.floor(x,z)+.04,z,.145,.133,.161,a);
  }
  for (let i=0; i<5; i++) {
    const a = i*1.257;
    site.beam(dark,[u+.19*Math.cos(a),site.floor(u,v)+.03,v+.19*Math.sin(a)], [u,site.floor(u,v)+.17,v],.066);
  }
  if (wp.id==='camp2900' || wp.id==='east') forestCamp(site,wp.id);
  site.finish();
  const glow = new THREE.PointLight(0xff862c, 17, 7.5, 2);
  glow.position.set(center.x,y+.594,center.z);
  fx.propGroup.add(glow);
  fx.fireLights.push(glow);
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.LatheGeometry([[.043,-.27],[.19,-.16],[.15,-.012],[.075,.181],[.012,.32]]
      .map(([r,h])=>new THREE.Vector2(r,h*(1.15-.16*i))),7);
    const color = [0xf4470b,0xff8c19,0xf7cd66][i];
    const flame = new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color,toneMapped:false}));
    flame.position.set(center.x+(i-1)*.077,y+.179,center.z+.047*(i%2));
    group.add(flame);
    fx.fireFlames.push({mesh:flame,baseY:flame.position.y,baseRz:(i-1)*.36,phase:rand()*6.28});
  }
  const phase = [], speed = [], base = [];
  for (let i = 0; i < 12; i++) {
    base.push(center.x+.12*rand()-.06,y+.21,center.z+.12*rand()-.06);
    phase.push(rand()*6.28);
    speed.push(.31 + rand()*.46);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(base,3));
  const points = new THREE.Points(geo,new THREE.PointsMaterial({color:0xffb745,size:.043,transparent:true,
    opacity:.83,depthWrite:false,blending:THREE.AdditiveBlending}));
  group.add(points);
  fx.emberSystems.push({phase, speed, base, points, fireY:y});
}

function glacialLake(group) {
  const geo = new THREE.BufferGeometry(), positions = [], depth = [], index = [];
  const segments = 224;
  const offsets = [-16,-9,-5,-2.8,-1.34,-.55,-.14,.26];
  positions.push(0,0,0);
  depth.push(1);
  for (const [j,bank] of offsets.entries()) {
    for (let i = 0; i < segments; i++) {
      const angle = i*Math.PI*2/segments;
      const point = lakePoint(angle,bank);
      positions.push(point.x - LAKE_CENTER.x,0,point.z - LAKE_CENTER.z);
      // Shelves of light granite project under the shallow, moraine side.
      const shelf = 2.23-.85*Math.cos(angle)+.64*Math.sin(6*angle)+.32*Math.sin(15*angle-.2);
      depth.push(THREE.MathUtils.smoothstep(-bank,-.27,shelf));
      const a = j*segments+i+1, b = j*segments+1+(i+1)%segments;
      if (j === 0) index.push(0,b,a);
      else index.push(a-segments,b,a,b-segments,b,a-segments);
    }
  }
  geo.setIndex(index);
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('opticalDepth', new THREE.Float32BufferAttribute(depth,1));
  const mat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uLakeIce: { value: 0 }, uLakeWind: { value: new THREE.Vector2(1,0) },
      uTime: { value: 0 }, uStorm: { value: 0 }, uSkyColor: { value: new THREE.Color() },
      uGrain: { value: stone }, uSunDir: { value: new THREE.Vector3() },
      uMirror: { value: null }, uMirrorMatrix: { value: new THREE.Matrix4() }, uReflection: { value: 0 },
    },
    vertexShader:`
      #include <fog_pars_vertex>
      attribute float opticalDepth;
      varying float depth;
      void main(){
        depth = opticalDepth;
        #include <begin_vertex>
        #include <project_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader:`
      #include <fog_pars_fragment>
      varying float depth;
      uniform float uTime, uStorm, uReflection, uLakeIce;
      uniform vec2 uLakeWind;
      uniform mat4 uMirrorMatrix;
      uniform sampler2D uMirror, uGrain;
      uniform vec3 uSunDir, uSkyColor;
      void main(){
        vec3 p = vAlpine;
        vec2 q = p.xz-vec2(${LAKE_CENTER.x}.0,${LAKE_CENTER.z}.0);
        float t = uTime*(.069+.141*uStorm);
        // Interfering patches of cat's paws, driven by the same gust field
        // near the opposite bank. Break up the reflection without a wave grid.
        vec2 uv1 = mat2(.92,.39,-.39,.92)*q*vec2(.022,.086);
        vec2 uv2 = mat2(.74,-.67,.67,.74)*q*vec2(.071,.033);
        float fetch = texture2D(uGrain,q*.008 + t*.073).g;
        vec2 ripple = vec2(texture2D(uGrain,uv1-vec2(t*.07,t*.36)).g,
          texture2D(uGrain,uv2+vec2(.28*t,.16*t)).g) - vec2(.32);
        float iceNoise=texture2D(uGrain,q*.048).g;
        float margin=1.-smoothstep(.07,.85,depth+iceNoise*.27);
        float ice=clamp(uLakeIce*(margin+.48*iceNoise),0.,1.);
        vec2 wave = ripple*(1.36+4.1*fetch)*(.92+.88*uStorm)*(1.-ice*.96);
        wave+=uLakeWind*sin(dot(q,uLakeWind)*5.-t*24.)*uStorm*.75*(1.-ice);
        vec3 n = normalize(vec3(wave.x*.039,1.,wave.y*.053));
        vec3 eye=normalize(cameraPosition-p);
        vec3 reflected=reflect(-eye,n);
        float sunlit=.31+.69*smoothstep(-.14,.42,uSunDir.y);
        vec3 sky=uSkyColor*(.44+.45*reflected.y);
        if(uReflection>.0){
          vec4 clip=uMirrorMatrix*vec4(p,1.);
          vec2 uv=clip.xy/clip.w*.5+.5;
          float margin=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
          vec3 image=texture2D(uMirror,uv+wave*.011*smoothstep(.003,.04,margin)).rgb;
          sky=mix(sky,image,uReflection*smoothstep(.005,.05,margin));
        }
        float fresnel=.023+.74*pow(1.-max(0.,dot(n,eye)),3.9);
        float bottom=texture2D(uGrain,q*.093+wave*.0019).g;
        float ebb=smoothstep(.012,.66,depth+.34*(bottom-.31));
        vec3 shallows=mix(vec3(.22,.209,.162)*(.53+1.34*bottom),vec3(.018,.125,.116),ebb);
        vec3 body=mix(shallows,vec3(.009,.068,.086),depth)*sunlit*(.865+.29*fetch+.073*wave.x);
        float glint=pow(max(0.,dot(reflected,uSunDir)),344.);
        vec3 colour=mix(body,sky,fresnel)+vec3(.97,.87,.62)*glint*.74*(1.-uStorm);
        colour=mix(colour,vec3(.14,.19,.22),uStorm*.78);
        vec3 frozen=mix(vec3(.1,.22,.26),vec3(.59,.76,.8),iceNoise)*sunlit;
        gl_FragColor=vec4(mix(colour,frozen,ice),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  // From the summit, the lake lies behind the same cloud banks as its shores.
  weatherSurface(mat);
  const lake = new THREE.Mesh(geo,mat);
  lake.name = 'Dayehai';
  lake.position.set(LAKE_CENTER.x,LAKE_WATER_Y,LAKE_CENTER.z);
  group.add(lake);
  return lake;
}

const features = { ...settlements, shed: brokenTimber, bonsai: crookedPine, baiqi, beacon: oldBeacon,
  ao: newBeacon, shrine, plane: monument, spring3: boulderSpring, array, thunder, taibai: summitMarker,
  upper: paintedStone, summit, divide: brokenTimber };

export function buildWaypoints() {
  const fx = { propGroup: new THREE.Group(), districts: [], labelGroup: new THREE.Group(),
    fireLights: [], fireFlames: [], emberSystems: [], tentGlowMats: [], lakeWater: null };
  for (const wp of ALL_LANDMARKS) {
    const isLake = wp.id === 'lake';
    const group = new THREE.Group();
    group.name = wp.name;
    group.userData.center = new THREE.Vector3(wp.x,heightAt(wp.x,wp.z),wp.z);
    group.userData.drawRadius = wp.kind === 'peak' || isLake ? 760 : 372;
    if (isLake) fx.lakeWater = glacialLake(group);
    features[wp.id]?.(group, wp);
    if (wp.kind === 'camp') camp(group, wp, fx);
    if (group.children.length) {
      fx.propGroup.add(group);
      fx.districts.push(group);
    }
    const origin = isLake ? LAKE_CENTER : group.userData.center;
    const altitude = wp.id === 'summit' ? worldYToAlt(origin.y) : wp.alt;
    const label = makeTextSprite({
      text: wp.alias ? `${wp.name}（${wp.alias}）` : wp.name, sub: `${altitude} m`,
      color: wp.kind === 'peak' ? '#ffe08a' : wp.kind === 'camp' ? '#ffc785' : '#e6eef6',
      bg: 'rgba(10,22,31,0.70)', border: null, width: wp.alias ? 340 : 282, height: 104,
      font: '600 34px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      subFont: '400 28px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif', worldScale:.42,
    });
    label.position.set(origin.x, isLake ? LAKE_WATER_Y+3.4 : group.userData.center.y+4.8, origin.z);
    label.userData.aspect = label.scale.x/label.scale.y;
    label.userData.worldPos = label.position.clone();
    fx.labelGroup.add(label);
  }
  return fx;
}
