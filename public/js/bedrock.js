import * as THREE from 'three';
import { byId, byScenicId, trails, headingAt, routePointByDist } from '/shared/mountain.js';
import { heightAt, lakePoint, lakeShoreDistance, LAKE_CENTER, LAKE_SITES, SUMMIT_FRAME, summitLocal, summitLip, summitRim } from '/shared/height.js';
import { Batches, offset, bed, fin, joint, ledge, gravel, mineral, rockColor, seededRand } from './landform.js';
import { coverAt, reserved, routeDistance, footprint } from './habitat.js';

const ridge = { ...byId, ...byScenicId };
const { x:LAKE_X, z:LAKE_Z } = LAKE_CENTER;
function lakeFootprint(x, z) {
  return LAKE_SITES.some(p => Math.abs((x-p.x)*p.cos-(z-p.z)*p.sin) < p.w/2+.67
    && Math.abs((x-p.x)*p.sin+(z-p.z)*p.cos) < p.d/2+.71);
}
const tau = 2*Math.PI;

// Deposits, gendarmes, bedrock and the much smaller loose stones have
// separate ranges. Only embedded outcrops affect climbing and camera rays.
export function buildRocks() {
  const rand = seededRand(61083);
  const solid = new Batches(103), chips = new Batches(74);
  const tint = new THREE.Color();
  function add(shape, x, z, w, h, d, azimuth, dip, lean, exposure = .42, scale = 1) {
    const contact = h*exposure > .19;
    const radius = .5*Math.hypot(w,d) + .58*h*(Math.abs(Math.sin(lean)) + Math.abs(Math.sin(dip)));
    if (routeDistance(x,z) < radius + (contact ? .83 : .37)) return;
    let y = heightAt(x,z);
    // Sink the lower edge into the slope even where erosion has removed
    // the downhill half. The top and the collision mesh use this same bed.
    if (h>.42) {
      const dx = Math.cos(azimuth)*w*.32, dz = -Math.sin(azimuth)*w*.32;
      const low = Math.min(y,heightAt(x+dx,z+dz),heightAt(x-dx,z-dz));
      y -= Math.min(h*.14,(y-low)*.32);
    }
    const bank = lakeShoreDistance(x,z);
    if (bank<51 && bank>8 && w<1.83 && Math.abs(heightAt(x+.62,z)-heightAt(x-.62,z))>.94) {
      if (x<LAKE_X || w<.44 || w>1.08) return;
      y -= h*.085;
    }
    if (bank < -.25 || (bank<11 && lakeFootprint(x,z))) return;
    if (Math.abs(x-SUMMIT_FRAME.x)<33 && Math.abs(z-SUMMIT_FRAME.z)<37) {
      const { u, v } = summitLocal(x,z);
      const nose = -19.4+.44*Math.abs(u+2.7);
      if (u > -5.57-radius && u < 5.4+radius && v < 9+radius && v > nose-radius) return;
    }
    const batch = contact ? solid : chips;
    const geo = shape[Math.floor(shape.length*rand())];
    const color = tint.set(rockColor(rand)).multiplyScalar(scale*(.84+rand()*.34));
    // A loose, horizontal plate cannot sit on the near-vertical scar of a
    // pinnacle. Deep fractures there are built from standing joints below.
    const tooth = Math.hypot(x+35,z-1106) < 19;
    const nearCourt = Math.hypot(x-SUMMIT_FRAME.x,z-SUMMIT_FRAME.z) < 32;
    if (tooth || nearCourt || (bank>6 && bank<55)) {
      const span = Math.max(w,d)*.39;
      const rise = Math.hypot(heightAt(x+span,z)-heightAt(x-span,z), heightAt(x,z+span)-heightAt(x,z-span));
      if (rise > span*2.91) return;
      if (rise > span*1.63) {
        color.multiplyScalar(.73);
        y -= .17*h;
      }
    }
    footprint(x,z,.76*Math.hypot(w,d),.84);
    batch.place(geo, contact ? mineral : gravel, color, x, y + (exposure-.5)*h, z, w, h, d, azimuth, dip, lean);
  }

  // Follow the measured dip between the rim and the foot of a steep wall.
  // The same rock continues below grade at both ends. Break the long face
  // at cross joints instead of balancing a line of boulders on the slope.
  const fracture = seededRand(3120);
  function buttress(x, z, toeX, toeZ, width, thickness, tint) {
    const run = Math.hypot(toeX-x, toeZ-z);
    const base = heightAt(toeX,toeZ) - .37*thickness;
    const cap = heightAt(x,z) + .057*thickness;
    if (cap-base < Math.max(1,run*.66)) return;
    const yaw = Math.atan2(toeX-x,toeZ-z), dip = -Math.atan2(run,cap-base);
    const length = Math.hypot(run,cap-base);
    const stride = 1.16 + 4.26*fracture()**1.82;
    const count = Math.max(1,Math.round(length/stride));
    for (let i=0; i<count; i++) {
      const fraction = (i+.5)/count;
      const px = x + (toeX-x)*fraction, pz = z + (toeZ-z)*fraction;
      const radius = .59*Math.hypot(width,thickness)+.66*run/count;
      if (routeDistance(px,pz)<radius+.88 || lakeFootprint(px,pz)) continue;
      // A ravine can cut across the chord joining the two ends. Embed each
      // broken section in the actual face, even at the deepest cross-joint.
      const chord = cap + (base-cap)*fraction;
      const py = Math.min(chord, heightAt(px,pz) + .19*Math.min(width,thickness,length/count));
      const color = new THREE.Color(tint).multiplyScalar(.71+.38*fracture());
      const size = .94 + fracture()*.27;
      const shapes = fracture()<.38 ? bed : joint;
      const geo = shapes[Math.floor(fracture()*shapes.length)];
      solid.place(geo,mineral,color,px,py,pz,width*size,length/count*1.22,thickness*size,
        yaw+.49*(fracture()-.5),dip+.23*(fracture()-.5),.21*(fracture()-.5));
      footprint(px,pz,width*.94,.73);
    }
  }

  // Along each fracture several partly overlapping plates share a strike
  // and dip. Secondary scree tongues begin at the toe, leaving grass between.
  function seam(cx, cz, angle, breadth, height, count, lean, bright = 1) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const course = breadth/count;
    const dip = .22 + .35*rand();
    for (let i=0; i<count; i++) {
      const k = (i+.25+.5*rand())/count - .5;
      const along = breadth*k, across = height*(.12*Math.sin(k*5.4+cx*.4)+.25*(rand()-.5));
      const x = cx + along*c + across*s, z = cz - along*s + across*c;
      const exposed = height*(1.04-1.31*Math.abs(k))*(.72+.52*rand());
      const w = Math.max(course*(1.8+rand()), exposed*(.48+.48*rand()));
      const h = Math.min(exposed, w*1.46);
      const d = w*(.76+.51*rand());
      const strike = angle + .34*(rand()-.5);
      const rake = lean + .31*(rand()-.5);
      add(rand()<.36 ? fin : bed, x,z,w,h,d,strike,dip,rake,.49,bright);
      // Narrow bevels break off along the same fractures. Loose plates at
      // the toe are thinner and no longer share the exact strike of the bed.
      for (let j=0; j<4; j++) {
        const e = (rand()-.5)*w, f = d*(rand()-.5)*1.63;
        const size = w*(.28+.53*rand());
        add(bed,x+c*e+s*f,z-s*e+c*f,size,h*(.27+rand()*.54),size*.69,
          strike-.14+rand()*.31,dip*rand(),rake+.21*rand(),.45,bright);
      }
    }
  }

  // The section at each blade depends on the observed high side. Looking
  // along the trail, broken fins alternate with grassy notches (06a / 09:16).
  // id, exposed flank, span, first outcrop setback, height, spacing
  for (const [id,side,span,gap,h,step] of [
    ['bonsai',1,49,16,1.32,12],['beacon',-1,80,19,2.83,13],['ao',-1,63,17,1.95,11],
    ['meadow',-1,120,5.3,3.19,9],['shrine',1,69,10,2.25,8],['wheat',-1,102,3.3,5.33,4.2],
    ['buckwheat',-1,86,7.46,3.84,6],['hollow',-1,79,16,2.71,8],['plane',1,96,6.24,4.14,6.7],
    ['rib1',-1,123,4.76,4.53,5.53],['rib2',1,128,4.39,3.82,4.65],['rib3',1,115,6.94,3.17,7.65],
    ['saddle',-1,61,26,1.97,11],['south',1,98,15,2.44,8.8],['notch',1,83,4.65,4.56,6.2],
    ['tower2',-1,111,5.04,4.19,5.11],['spring3',-1,91,6.55,3.69,6.3],['west',-1,107,9.5,2.38,9.7],
    ['scree',1,97,13,3.64,11],['east',-1,83,24,1.62,14],['array',-1,62,23,2.34,9],
    ['thunder',-1,93,11,1.97,13],['taibai',1,119,12,1.87,14],['plateau',1,134,21,4.81,9.9],
    ['upper',1,81,5.39,5.03,6.43],['highGate',1,103,12,4.64,9],['divide',-1,107,9.25,5.26,7],
    ['shelter',1,79,20,2.14,13],['mingxing',-1,67,18,4.41,9.5],['forest',1,64,19,3.78,12],
  ]) {
    const wp = ridge[id];
    for (let s=wp.s-span; s<wp.s+span; s+=step*(.68+.67*rand())) {
      const p = routePointByDist(s), a = headingAt(s);
      const b = side*(gap + 1.5*Math.sin(.11*s)+rand()**2*11);
      const x = p.x+Math.cos(a)*b, z = p.z-Math.sin(a)*b;
      if (reserved(x,z,1.8) || Math.hypot(x-LAKE_X,z-LAKE_Z)<53) continue;
      const tall = h*(.32+.68*Math.sin(.079*s)**2)*(.63+.72*rand());
      seam(x,z,a + side*1.11 + rand()*.59,tall*(1.43+rand()),tall,3+Math.floor(rand()*3),-.24*side);
      const len = 14 + rand()*30;
      for (let j=0; j<len; j++) {
        const k = j/len, r = b + side*(2 + k*43), v = 1.7*Math.sin(k*4.3)+rand()*3.6;
        const width = (.39+rand()**2*1.61)*(1-.58*k);
        add(bed,p.x+r*Math.cos(a)+v*Math.sin(a),p.z-r*Math.sin(a)+v*Math.cos(a),width,
          width*(.31+.62*rand()),width*.855,a+.67*rand(),.17,-.39*side,.44);
      }
    }
  }

  // Oblique sheets exposed below the sod. At 梁一 and 塔二 the fracture
  // follows the west flank, then crosses over to the far side at 梁二/三.
  for (const [id,side,reach,run,interval] of [
    ['wheat',-1,58,11,.89],['buckwheat',-1,54,9,1.49],['rib1',-1,77,14,.88],
    ['rib2',1,63,15,.81],['rib3',1,43,11,1.36],['tower2',-1,64,17,.73],
    ['notch',1,48,12,1.18],['plane',1,39,13,1.41],
  ]) {
    const wp = ridge[id];
    for (let d=-reach; d<reach; d+=interval*(.64+.76*fracture())) {
      const p = routePointByDist(wp.s+d), a = headingAt(wp.s+d);
      const c = Math.cos(a), s = Math.sin(a);
      const across = side*(3.19 + 1.82*fracture() + 2.25*Math.abs(Math.sin(.15*d)));
      const fan = .32+.69*Math.sin(.12*d+.6)**2;
      const length = side*run*fan*(.69+.62*fracture());
      const slant = length*(.36+.21*Math.cos(.28*d));
      const x = p.x+c*across, z = p.z-s*across;
      const tx = x+c*length+s*slant, tz = z-s*length+c*slant;
      buttress(x,z,tx,tz,.53+.91*fracture(),.61+fan*1.36,0x928e85);
      if (fan>.54) buttress(x+c*side*2,z-s*side*2,tx+.51*s,tz+.51*c,.51+.71*fracture(),1.63,0x858579);
    }
  }

  // 37. Nearly vertical joints on the left; the right dips in long ledges.
  // Keep the apex on the shared heightfield rather than capping it with a mesh.
  for (const [u, v, a, w, h, tilt] of [
    [3.18,.2,.81,7.5,4.5,-.39],[5.13,-.2,.54,6.88,3.9,-.22],
    [3.54,-4.13,1.08,6.15,3.36,-.21],[1.38,-5.06,-.52,4.19,3.21,.21],
    [-2.01,-4.74,.83,4.41,2.74,.17],[-4.65,-2.13,.38,5.77,2.67,.36],
    [-6.38,.49,.08,6.31,2.76,.38],[-8.32,1.97,.37,4.71,2.19,.16],
    [-2.61,3.1,.61,4.43,2.1,.33],[.18,4.55,-.51,4.8,2.87,.32],
  ]) seam(-41+.796*u+.605*v,1110-.605*u+.796*v,a,w*.84,h*.58,8,tilt,.81);
  for (let i=0; i<158; i++) {
    const u = fracture()*8-3.51, v = -.55-fracture()*5.89;
    const shift = .69+.26*u+fracture()*1.26, descent = .86+fracture()*3.18;
    const x = -41+.796*u+.605*v, z = 1110-.605*u+.796*v;
    if (Math.hypot(u,v)<1.33 || (u<0 && Math.sin(2.6*u+v*.73)<.31)) continue;
    buttress(x,z,x+.796*shift-.605*descent,z-.605*shift-.796*descent,
      .26+fracture()*.51,.47+fracture()*.59,0x8b877c);
  }
  seam(-27.3,1099.35,-.84,2.61,2.12,5,-.19,.99);
  for (let i=0;i<3200;i++) {
    const u = (rand()-.4)*21, v = (rand()-.62)*20;
    const dist = Math.hypot(u,v);
    if (dist<.82 || (u<-2 && Math.sin(u*1.79+v*.43)<.29)) continue;
    const x = -41+.796*u+.605*v, z = 1110-.605*u+.796*v;
    const size = .105+.72*rand()**2;
    add(i%5 ? bed : fin,x,z,size,size*(.42+rand()*.97),size*.81,.52+rand()*.39,-.28,.21,.42,.92);
  }

  // 47. Fluted, triangular headwall, interrupted above the blue roofs by
  // two narrow cones of pale rockfall. The outlet side is a flat moraine.
  for (let dz=-21; dz<20; dz+=.32+fracture()*.54) {
    const crest = 41.5 - .12*dz + 1.15*Math.cos(.51*dz);
    const toe = 33.2 - .12*dz + .82*Math.sin(.69*dz);
    const lean = -1.43 - 1.27*Math.sin(.42*dz);
    const cut = Math.abs(Math.sin(.452*dz+1.72));
    const flute = Math.abs(Math.sin(.53*dz-.44));
    const bottom = dz>2 && dz<14 ? Math.max(toe,33.1) : toe;
    const scar = THREE.MathUtils.smoothstep(dz,-8,3)*(1-THREE.MathUtils.smoothstep(dz,9,17));
    const count = cut>.57 ? 3 : 1;
    for (let j=0; j<count; j++) {
      const start = crest - fracture()*4.1 - j*.29;
      const stop = bottom + fracture()*2.1;
      const x = LAKE_X + start, z = LAKE_Z + dz + j*.27;
      const tone = scar>.68 ? 0x747370 : 0xaba89f;
      buttress(x,z,LAKE_X+stop,z+lean,.42+fracture()*.87,.61+scar*.46+flute*.71,tone);
    }
  }
  for (let i=0;i<1950;i++) {
    const dz = -22+fracture()*42;
    const x = LAKE_X+35+fracture()**1.32*8.2-.14*dz, z = LAKE_Z+dz;
    if (dz>-.67 && dz<11 && fracture()<.83) continue;
    const w = .19+fracture()**2*1.07;
    add(bed,x,z,w,w*(.52+fracture()*.88),w*.69,-.79+fracture()*.42,-.12,.24,.39,.8);
  }
  // Talus banks at the mouth of the two lateral ravines.
  for (const [x,z,angle,width,h,lean] of [
    [1881,537,.06,14,8,-.21],[1888,522,-.73,22,9,.24],[1811,552,-1.36,17,8,-.25],
    [1805,540,-1.16,31,9,-.16],[1809,569,-.82,24,7.8,-.18],[1801,528,.2,14,11,.21],
  ]) {
    seam(x,z,angle,width,h*.116,14,lean,.92);
    seam(x+Math.sin(angle)*h*.26,z+Math.cos(angle)*h*.26,angle-.16,width*1.1,h*.126,16,lean,.96);
    for (let j=0; j<220; j++) {
      const u=width*(rand()-.5), v=h*(rand()-.5)*1.52;
      const px=x+u*Math.cos(angle)+v*Math.sin(angle), pz=z-u*Math.sin(angle)+v*Math.cos(angle);
      if (lakeFootprint(px,pz) || lakeShoreDistance(px,pz)<6.7) continue;
      const size=.16+rand()**2*1.28;
      add(bed,px,pz,size,size*(.51+rand()),size*.78,angle+rand()*.61,.21,lean,.47,.97);
    }
  }
  for (let i=0;i<7100;i++) {
    const a = rand()*tau, side = Math.cos(a);
    const fan = Math.abs(Math.sin(6*a+.38))**3;
    const length = 3 + 32*fan + 11*Math.max(0,-side);
    const t = rand()**1.57, bank = t*length;
    if (Math.sin(a)<-.6 && bank>1.25 && rand()<.94) continue;
    const {x,z} = lakePoint(a,bank-.13);
    if (lakeFootprint(x,z)) continue;
    const w = .071 + rand()**2*(.48+1.21*t);
    add(bed,x,z,w,w*(.39+.41*rand()),w*.69,rand()*2+a,rand()*.48,.29*rand(),.46,1.29);
  }

  // 22–25 and 11:34–11:46. The long front joints break at different
  // heights, while the western side dips diagonally across the cliff.
  const { x:cx, z:cz, yaw } = SUMMIT_FRAME;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const crag = seededRand(2361);
  function onCliff(u,v) {
    const x = cx+c*u+s*v, z = cz-s*u+c*v;
    return {x, y:heightAt(x,z), z};
  }
  function summitFace(from, to, edge, reach, front=false) {
    for (let at=from; at<to;) {
      const width = .34 + (front ? 1.09 : .72)*crag()**1.42;
      const along = at + .5*width;
      at += width*(.74 + .37*crag());
      const jointLine = .12 + .31*crag() + .19*Math.sin(2.13*along);
      const foot = reach*(.72+.34*crag());
      function sample(r) {
        const [u,v] = edge(along,r);
        return onCliff(u,v);
      }
      let r = Math.max(.028,jointLine*.49);
      while (r < foot-.08) {
        const start = r;
        const length = front && r>.97 ? .53+1.78*crag()**1.56 : .21+.83*crag()**1.53;
        r = Math.min(foot,r+length);
        const high = sample(start), low = sample(r), p = sample((start+r)/2);
        const height = high.y-low.y, run = Math.hypot(low.x-high.x,low.z-high.z);
        if (height < .19 || routeDistance(p.x,p.z)<1.86+Math.hypot(width,run)*.66) continue;
        const size = Math.hypot(run,height);
        const strike = Math.atan2(low.x-high.x,low.z-high.z);
        const dip = -Math.atan2(run,height);
        const thickness = (.22+.59*width+.27*crag())*(start<.49 ? .61 : .91);
        const y = Math.min((high.y+low.y)*.5,p.y+.07)-thickness*.08;
        const shape = crag()<.18 ? bed : joint;
        const color = tint.set(rockColor(crag)).multiplyScalar(.58+.33*crag());
        solid.place(shape[Math.floor(crag()*shape.length)],mineral,color,p.x,y,p.z,
          width*1.17,size*1.15,thickness,strike+.46*(crag()-.5),dip+.18*(crag()-.5),.51*(crag()-.5));
        footprint(p.x,p.z,width*.91,.67);
      }
    }
  }
  summitFace(-2.43,6.1,(u,r)=>[u+.11*r, summitLip(u)-r],8.93,true);
  summitFace(-15.85,-13.37,(v,r)=>[-2.21-(v+15.62)/1.84-.78*r,v-.62*r],5.4,true);
  summitFace(-13.8,4.19,(v,r)=>[-summitRim(v)-r,v+1.19*r],5.7);
  // Broken caps beside the ruins and between the blocks on the landing
  // slope. These settle against the sampled surface rather than a flat rim.
  for (let i=0; i<2350; i++) {
    const flank = i%3, t = crag()**1.8;
    let v = -13.79+19.5*crag();
    let u = flank ? 3.31+5.1*t : -summitRim(v)-2.09*t;
    if (flank===2) {
      u=-2.48+7.92*crag();
      v=summitLip(u)+.27-2.94*t;
    }
    const p = onCliff(u,v);
    if (routeDistance(p.x,p.z)<1.51) continue;
    const w = .107+(.281+.295*t)*crag()**1.39;
    const color = tint.set(rockColor(crag)).multiplyScalar(.59+.49*crag());
    const shape = i%4 ? bed : ledge;
    const tilt = flank===1 ? .22-.73*crag() : .24;
    chips.place(shape[i%shape.length],gravel,color,p.x,p.y-.082*w,p.z,
      w,w*(.48+crag()*.49),w*.82,yaw+crag()*3.14,tilt,.51*(crag()-.5));
    footprint(p.x,p.z,.71*w,.55);
  }
  for (let i=0; i<1980; i++) {
    const side = rand()<.51 ? -1 : 1, v = -23+32*rand();
    const u = side*(7.24+13.1*rand()**1.59);
    const x = cx+c*u+s*v,z = cz-s*u+c*v;
    const w = .16 + 1.08*rand()**1.86;
    const h = side<0 ? w*(.58+rand()*.85) : w*(.47+.81*rand());
    add(i%6===0 ? fin : bed,x,z,w,h,w*.85,yaw+.27*rand(),.22,.13,.38,.79);
  }

  function scatter(x, z, size, angle, slick = false) {
    const w = size*(.46+.69*rand());
    add(bed,x,z,w,w*(.35+rand()*.52),w*(.49+.6*rand()),angle,.39*rand()-.13,rand()*.51-.31,
      slick ? .31 : .44,1.07);
  }
  // 06b/c and 04:15. Interlocking debris in lobes, changing particle size
  // from the upper talus to the flatter lower steps. Avoid a repeated grid.
  const summitOfSea = byId.scree.s;
  for (let i=0;i<16400;i++) {
    const d = (rand()-.5)*219, s = summitOfSea+d, p = routePointByDist(s);
    const a = headingAt(s), lateral = (rand()-.5)*(.77+103*rand()**1.91);
    const x = p.x + lateral*Math.cos(a), z = p.z-lateral*Math.sin(a);
    const drift = Math.cos(.37*d+.073*lateral) + Math.sin(.17*d-.056*lateral);
    if (Math.abs(lateral)>13 && drift<-.68) continue;
    const size = (.36+1.35*rand()**1.7)*(.89+.51*Math.abs(lateral)/60);
    scatter(x,z,size,a+rand()*1.71);
  }
  // Gravel-filled breaks in the grass running up the broad eastern crest.
  // Angle the lines of exposed granite across the path towards the drop.
  const crestYaw = headingAt(byId.plateau.s), right = Math.cos(crestYaw), forward = Math.sin(crestYaw);
  for (let i=0;i<25;i++) {
    const along = rand()*101-47, incline = .24 + rand()*.46;
    const stretch = 7.5+rand()*22;
    for (let j=0; j<81;j++) {
      const dx = (rand()-.5)*stretch, dz = along + incline*dx + 2.29*(rand()-.5);
      const w = .08+rand()**2*.64;
      add(ledge,byId.plateau.x+right*dx+forward*dz,byId.plateau.z-forward*dx+right*dz,w,w*.49,w*.81,
        crestYaw+rand()*.91,.38,-.27,.39,1.03);
    }
  }
  // Plates mark the *edges* of otherwise open ground. Each footslope has
  // its own number of fans, length, width and size distribution. The gaps
  // between them carry the grass ribbons visible in the ridge pictures.
  for (const [id, side, reach, width, fans, size] of [
    ['baiqi',1,43,18,23,.76], ['beacon',-1,52,24,36,1.06], ['ao',1,63,21,44,.83],
    ['meadow',-1,84,34,56,1.44], ['shrine',1,47,22,56,1.32], ['wheat',-1,91,38,99,1.64],
    ['buckwheat',1,84,31,83,1.25], ['hollow',-1,39,19,101,1.31], ['plane',1,39,18,52,.97],
    ['rib1',-1,93,26,73,1.48], ['rib2',1,96,24,68,1.55], ['rib3',1,69,42,38,1.1],
    ['south',1,38,14,32,.63], ['pyramid',-1,45,17,74,.91], ['notch',1,51,26,69,1.34],
    ['tower2',-1,87,27,109,1.54], ['spring3',-1,56,23,19,.77], ['west',-1,37,18,8,.61],
    ['array',1,42,19,98,.96], ['thunder',-1,53,20,87,1.01], ['taibai',1,64,32,81,1.35],
    ['plateau',1,95,54,121,1.48], ['upper',-1,72,24,119,1.33], ['lake',1,31,24,79,1.22],
    ['summit',1,58,29,147,1.43], ['highGate',1,62,29,103,1.23], ['divide',-1,43,29,44,1.12],
  ]) {
    const wp = ridge[id];
    const strike = headingAt(wp.s), across = Math.cos(strike), alongAxis = Math.sin(strike);
    for (let i=0; i<fans; i++) {
      const along = (rand()*2-1)*reach, d = (rand()<.68 ? side : -side)*(1+width*rand()**2);
      const drift = rand()*1.23-.61;
      const count = 9+Math.floor(rand()*31);
      const scale = size*(.42+rand()*.85);
      for (let j=0; j<count; j++) {
        const t = j/count, u = t*6.56-1.41;
        const v = along+u*drift+2.18*(rand()-.5);
        const distance = d+u*side+.79*rand();
        const x = wp.x + distance*across + v*alongAxis, z = wp.z - distance*alongAxis + v*across;
        if (lakeShoreDistance(x,z)<6.35 || reserved(x,z,0,true) || (reserved(x,z) && id!=='array')) continue;
        const w = scale*(.23+rand()**1.45)*(1-t*.35);
        add(ledge,x,z,w,w*(.42+rand()*.45),w*(.55+.45*rand()),
          strike+drift+.81*rand(),.095+rand()*.51,rand()*.43-.18,.41,.98);
      }
    }
  }
  // Detailed trail-edge deposits and hollows on all three trails.
  for (const line of trails) {
    for (let i=1; i<line.length; i++) {
      const [x,,z] = line[i];
      const zone = coverAt(x,z);
      const n = 11+Math.floor(zone.rock*55);
      for (let j=0; j<n; j++) {
        const r = (.49+rand()**2*24)*(rand()<.5?-1:1);
        const yaw = Math.atan2(x-line[i-1][0], z-line[i-1][2]);
        const along = -rand()*3.3;
        const px = x + Math.cos(yaw)*r + Math.sin(yaw)*along;
        const pz = z - Math.sin(yaw)*r + Math.cos(yaw)*along;
        if (reserved(px,pz) || lakeShoreDistance(px,pz)<11) continue;
        const size = .061 + rand()**2*Math.min(Math.abs(r)*.37,1.21)*(.25+zone.rock);
        scatter(px,pz,size,yaw+rand()*2.9,true);
      }
    }
  }
  // The crest in 04 and 04:48 is a short, jagged arête. A row of
  // inclined ribs rises above the turf on the approach then drops into
  // three broken scree fans. Keep the brow on the high side of the trail.
  const wheat = ridge.wheat, strike = headingAt(wheat.s);
  for (let v=-23; v<23; v+=.24+.44*fracture()) {
    const crest = Math.min(4.3, 4.1+.26*(v+7)) + .91*Math.sin(v*.43) + .8*(fracture()-.5);
    const nose = Math.max(0, 1-Math.abs(v+5)/17);
    const crack = Math.abs(Math.cos(v*.82)+.34*Math.cos(v*1.74));
    const lift = (.31+2.16*nose)*(.48+.42*crack);
    const lean = 1.01 + .71*fracture();
    const p = offset(wheat,crest,v), q = offset(wheat,crest+lean*2.91,v+.92*lean);
    if (crack>.43) buttress(p.x,p.z,q.x,q.z,.37+.79*fracture(),.71+fracture(),0x969587);
    // A continuous jointed edge with a few sharp splinters above it.
    const h = 1.73*lift + .18*fracture(), w = .91+.94*fracture();
    const block = crack>.94 ? joint : bed;
    add(block,p.x,p.z,w,h,1.19+.68*fracture(),strike-.54,.29,-.28,.42,.79);
    for (let j=0; j<6; j++) {
      const u = crest + fracture()*2.12-.64;
      const a = offset(wheat,u,v+fracture()-.58);
      const width = .19+.95*fracture();
      add(j===0 ? fin : bed,a.x,a.z,width,width*(.83+lift*.42),width*.73,strike-.37,.24,-.36,.44,.79);
    }
  }

  // Broken windows in the broad distal shoulder. Their finer debris runs
  // down the shale chutes, while the pass itself carries a ribbon of sod.
  for (let v=28; v<117; v+=1.15*fracture()+.69) {
    const axis = 12-v*.27;
    const rim = offset(wheat,axis+2.76*Math.sin(.23*v)+.73*fracture(),v);
    const wing = .31+.69*Math.abs(Math.sin(v*.19)+.21*Math.cos(v*.56));
    const toe = offset(wheat,axis+7+6*wing,v);
    const size = .62+1.74*wing;
    buttress(rim.x,rim.z,toe.x,toe.z,.8+1.12*wing,1.97*wing+.39,0x847c73);
    seam(rim.x,rim.z,strike+1.15,size*1.89,size,4,-.31,.86);
  }

  // Thinner plates run down the isolated tooth below the main pyramid.
  for (let i=0; i<49; i++) {
    const t = fracture()*Math.PI*2;
    const x = -28 + .94*Math.cos(t), z = 1099.7 + .84*Math.sin(t);
    buttress(x,z,x+1.43*Math.cos(t)-.46,z+1.18*Math.sin(t)-.64,
      .29+.39*fracture(),.52+.35*fracture(),0x8c857c);
  }
  // The two sides of the cirque carry different debris. On the left a
  // pale fan runs down to the retaining courses. Streaks of granite on
  // the opposite wall leave narrow triangles of brown alpine grass.
  for (let i=0; i<1760; i++) {
    const a = -.39-fracture()*.86;
    const lead = (1+Math.cos(13*a))*.67;
    const bank = 5.91 + 3*lead + fracture()**.89*19.7;
    const {x,z} = lakePoint(a,bank);
    const w = (.19+1.17*fracture()**1.64) * (.53+bank/39);
    add(ledge,x,z,w,w*(.39+.57*fracture()),w*.89,-a+fracture()*.36,
      .29*fracture(),-.17,.48,1.41);
  }
  for (let i=0; i<1120; i++) {
    const run = fracture()*20.31, fan = i%5;
    const x = LAKE_X-17 + 9.42*fan + (fan*.061-.46)*run + (fracture()-.5)*(1.25+.23*run);
    const z = LAKE_Z+44-run + 1.94*fracture();
    const w = .15+.94*fracture()**1.8;
    add(bed,x,z,w,w*.69,w*.85,fracture()*.51,.41,.17,.4,1.28);
  }
  // Staggered joint faces under the moraine. The slabs stand in short
  // runs, with a narrow scooped-out hollow between successive runs.
  for (let u=-23; u<19; u+=.21+.48*fracture()) {
    const slope = Math.sin(.43*u)+.47*Math.sin(.94*u);
    const x = LAKE_X + u + 3.6, z = LAKE_Z-23.1+.012*u*u + .4*slope - 8.48*fracture()**2;
    const toe = z - 1.31 - 6.4*fracture();
    const tilt = 1.76*Math.cos(.21*u-.81)+1.28*fracture()-.43;
    if (slope>-.54) buttress(x,z,x+tilt,toe,.56+.59*fracture(),.79+.68*fracture(),0xa4a096);
    for (let k=0; k<16; k++) {
      const d = .57*fracture()+fracture()**2;
      const w = (.18+fracture()**2*.91)*(1.14-.56*d);
      const dx = d*(2.71*fracture()-1.81) + tilt;
      add(bed,x+dx,z+.34+d*(toe-z),w,w*.87,w*.8,fracture(),.48,-.23,.42,1.11);
    }
  }
  // 34 and 06:36. On the uphill side of 水窝子, the rock field splits into
  // two tongues around an island of scrub. Fine fragments reach the tents.
  const hollow = ridge.hollow;
  const fall = headingAt(hollow.s);
  for (let i=0; i<2480; i++) {
    const lobe = i%3 ? -1 : 1;
    const t = rand();
    const v = 39 - t*28 + (rand()-.5)*4.1;
    const width = (1.27-.91*t)*(lobe<0 ? 17 : 12);
    const u = lobe*(6.2+.12*v) + (rand()-.5)*width + 1.59*Math.sin(v*.31);
    const {x,z} = offset(hollow,u,v);
    if (reserved(x,z)) continue;
    const size = (.39+.83*rand()**1.42)*(1.03-.47*t);
    add(i%4 ? ledge : bed,x,z,size,size*(.45+.49*rand()),size*.81,
      fall+.17*u+rand()*.96,.25+.29*rand(),.39*rand()-.19,.45,1.03);
  }
  // At the lookout the broken grey cap spills over the large ribs. Size
  // decreases down the apron along two diagonal joints (photos 22 and 25).
  for (let i=0; i<2600; i++) {
    const t = fracture()**1.74, front = i%3 !== 0;
    const u = front ? -7.1+14*fracture()+1.16*t : 5.4+t*10;
    const v = front ? -19.7+.44*Math.abs(u+2.7)-8.63*t : -15.6+20.1*fracture();
    const fissure = Math.abs(Math.sin(1.36*u+.47*v)+.35*Math.sin(2.87*v));
    if (fissure<.22 && t>.29) continue;
    const width = (.11+.46*fracture()**1.68)*(1.33-.61*t);
    const x = cx+c*u+s*v, z = cz-s*u+c*v;
    add(i%3 ? bed : ledge,x,z,width,width*(.41+.77*fracture()),width*.87,
      yaw+.24+fracture()*.77,front ? -.66 : -.07,.15-.41*fracture(),.41,.57+.33*fissure);
  }
  const group = new THREE.Group();
  const cliffs = solid.finish(undefined,{range:337});
  const detail = chips.finish(undefined,{range:97, shadows:false});
  group.add(cliffs,detail);
  return { group, cliffs, detail };
}
