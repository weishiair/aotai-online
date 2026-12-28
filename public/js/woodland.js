import * as THREE from 'three';
import { ALL_LANDMARKS, trails, byId, byScenicId } from '/shared/mountain.js';
import { heightAt, lakeShoreDistance, streamSection, SHELTER, TEMPLE_COURTS } from '/shared/height.js';
import { Batches, seededRand, pole, timber, offset, groundLight } from './landform.js';
import { reserved, coverAt, routeDistance, footprint } from './habitat.js';

const fullCircle = Math.PI*2;
const ease = THREE.MathUtils.smoothstep;

// A deciduous crown has many small, rounded clusters of twigs. Leave
// gaps between the groups of leaves, especially around the silhouette.
function broadSpray(ctx, rand, stem) {
  for (let i=0; i<53; i++) {
    const turn = i*2.4;
    const range = Math.sqrt(i/53)*(144+rand()*62);
    const x = 256+Math.cos(turn)*range, y = 256+Math.sin(turn)*range;
    const radius = 19+rand()*41;
    stem((x+256)/2,(y+305)/2,x,y,2,'#75694f');
    const shade = 117+rand()*47;
    for (let j=0; j<59; j++) {
      const angle = j*2.4+rand()*.41;
      const d = radius*Math.sqrt(rand());
      const u = x+d*Math.sin(angle), v = y+d*Math.cos(angle);
      const light = Math.floor(shade+rand()*60+33*(1-v/512));
      ctx.fillStyle = 'rgb('+light+','+light+','+(light-15)+')';
      ctx.beginPath();
      ctx.ellipse(u,v,5+rand()*8,3+rand()*5,angle,0,fullCircle);
      ctx.fill();
    }
  }
}

// A single lateral spray, grown from a branch at the trunk towards its tip.
// Each whorl fans out in 3D. A folded pair of faces per bough retains the
// silhouette both from a footpath and looking straight down on a tree.
function sprayTexture(needles) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const rand = seededRand(needles ? 144 : 647);
  function stem(x,z,a,b,w,color) {
    ctx.beginPath();ctx.moveTo(x,z);ctx.lineTo(a,b);
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  function side(x, y, angle, length, order) {
    const dx = Math.sin(angle)*length, dy = Math.cos(angle)*length;
    stem(x,y,x+dx,y+dy,order ? 5 : 1.63,'#858077');
    const n = order ? 7 : 12;
    for (let j=0; j<n; j++) {
      const t = j/n, u = x+dx*t, v = y+dy*t;
      const turn = angle + (j%2 ? 1 : -1)*(.44+rand()*.52);
      const lit = Math.round((.64+.36*rand())*255);
      const tone = 'rgb('+lit+','+lit+','+lit+')';
      if (order) {
        side(u,v,turn,(.18+rand()*.35)*length,order-1);
      } else {
        const l = 9+rand()*19;
        stem(u,v,u+Math.sin(turn)*l,v+Math.cos(turn)*l,1.7+rand()*2.61,tone);
      }
    }
  }
  if (needles) {
    for (let i=0; i<21; i++) {
      const t = (i+1)/22;
      const dir = (i%2 ? 1 : -1)*(.71+rand()*.72);
      const length = (80+rand()*113)*(1-.76*t*t);
      side(256+Math.sin(t*6.28)*9,485-440*t,Math.PI+dir*.92,length,1);
    }
    stem(256,511,256,52,7,'#9e997f');
  } else {
    broadSpray(ctx, rand, stem);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function foliage(needles) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors:true, side:THREE.DoubleSide, map:sprayTexture(needles), alphaTest:.298,
    alphaToCoverage:true, roughness:.96,
  });
  mat.onBeforeCompile = shader => {
    groundLight(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',`
      #include <normal_fragment_begin>
      normal=normalize(mix(normal*faceDirection,mat3(viewMatrix)*vec3(0.,1.,0.),.68));
    `).replace('#include <color_fragment>',`
      #include <color_fragment>
      float snow = smoothstep(83.,170.,vAlpine.y)*uSnowCover;
      float mote = texture2D(uField,vAlpine.xz*.056+vAlpine.y*.093).r;
      diffuseColor.rgb = mix(diffuseColor.rgb*(.75+.84*mote),vec3(.57,.66,.71),snow*.72*mote);
    `);
  };
  return mat;
}

function crown(species) {
  const rand = seededRand(92321+species*91);
  const broad = species === 2, dwarf = species === 3, larch = species === 1;
  const pos = [], normal = [], uv = [], color = [];
  const n = dwarf ? 63 : broad ? 88 : larch ? 39 : 36;
  function branch(p, u, v, direction, brightness) {
    pos.push(...p);
    uv.push(u,v);
    normal.push(.76*Math.cos(direction),.65,.76*Math.sin(direction));
    color.push(brightness,brightness,brightness);
  }
  for (let j=0; j<n; j++) {
    const a = j*2.4+rand()*.43, t = j/n;
    const c = Math.cos(a), s = Math.sin(a);
    if (broad || dwarf) {
      // Each clump faces away from the centre with a different tilt.
      // Offset the ends in depth to break the edge-on silhouette.
      const angle = -.67+1.98*t+rand()*.39;
      const width = dwarf ? .67 : .351;
      const height = dwarf ? .483 : .348;
      const scale = .61+.54*rand();
      const reach = width*Math.cos(angle)*scale;
      const top = (dwarf ? .423 : .63)+height*Math.sin(angle)*scale;
      const x = c*reach, z = s*reach;
      const w = width*(.27+rand()*.26), h = height*(.32+rand()*.24);
      const light = (.72+.43*t)*(.83+rand()*.39);
      const pitch = (rand()-.45)*2.52;
      const roll = (rand()-.5)*1.7;
      const yaw = a+(rand()-.5)*2;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      for (const i of [0,1,2,2,1,3]) {
        const u = i&1, v = i>>1;
        const across = (2*u-1)*w;
        const rise = (2*v-1)*h;
        const tilt = rise*Math.cos(pitch)+across*roll;
        const d = rise*Math.sin(pitch)+across*(v-.5)*.71;
        const p = [x+cos*d-sin*across,top+tilt,z+sin*d+cos*across];
        branch(p,u,v,a+(u-.5)*1.6,light*(.82+.36*v+.29*d));
      }
      continue;
    }
    const base = larch ? .28 : .15;
    const y = base + (.989-base)*t;
    const taper = .32+.68*Math.sin(.31+2.59*t);
    const radius = larch ? .29*taper*(1-.54*t) : .297*(1-.82*t**1.42);
    const r = radius*(.63+rand()*.76);
    const droop = r*(larch ? .39*rand()-.18+.24*t : -.16-.33*rand()+.44*t);
    const tilt = (rand()-.5)*r*.47;
    const a0 = [0,y,0], a1 = [c*r*.97,y+droop,s*r*.97];
    const width = (.79+rand()*.48)*r;
    const tip = (sign, at) => [c*r*at-sign*s*width*.51,
      y+droop*at-.23*r+sign*tilt, s*r*at+sign*c*width*.51];
    const lit = (.55+.62*t)*(.74+rand()*.48);
    for (const side of [-1,1]) {
      const u = side>0 ? 1 : 0;
      const front = tip(side,1), back = tip(side,.04);
      if (side>0) {
        branch(a0,.5,0,a,lit);branch(front,u,1,a,lit*1.18);branch(back,u,0,a,lit*.77);
        branch(a0,.5,0,a,lit);branch(a1,.5,1,a,lit*1.31);branch(front,u,1,a,lit*1.18);
      } else {
        branch(a0,.5,0,a,lit);branch(back,u,0,a,lit*.77);branch(front,u,1,a,lit*1.18);
        branch(a0,.5,0,a,lit);branch(front,u,1,a,lit*1.18);branch(a1,.5,1,a,lit*1.31);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  for (const [key,data,stride] of [['position',pos,3],['normal',normal,3],['uv',uv,2],['color',color,3]])
    geo.setAttribute(key,new THREE.Float32BufferAttribute(data,stride));
  return geo;
}

// Project flakes along the grain to keep bark continuous around a bend.
export const barkSkin = new THREE.MeshStandardMaterial({ roughness: .96 });
barkSkin.onBeforeCompile = shader => {
  groundLight(shader);
  shader.vertexShader = 'varying vec2 vBark;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\n vBark = uv;');
  shader.fragmentShader = 'varying vec2 vBark;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
    #include <color_fragment>
    vec4 fissures = texture2D(uField,vec2(vBark.x*.21,vBark.y));
    vec4 flakes = texture2D(uField,vec2(vBark.x*1.48,vBark.y*3.) + .064*fissures.rg);
    float split = smoothstep(.013,.17,fissures.b+.14*(flakes.r-.47));
    float grain = smoothstep(.19,.78,.59*flakes.r+.49*fissures.g-.21*flakes.b);
    diffuseColor.rgb *= (.26+grain*1.98)*(.39+split*.61)*(.61+.93*flakes.g);
    float lichen = smoothstep(.49,.66,.41*flakes.g+.63*fissures.g-.14*fissures.b);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.39,.37,.29)*flakes.r,lichen);
  `);
};

// Along the trunk, rotate cylinder UVs to follow the longitudinal cracks.
// Keep the root flare narrow where the soil extends above the lower ring.
function trunkShape(species) {
  const dwarf = species === 3;
  const geometry = new THREE.CylinderGeometry(.003,dwarf ? .036 : .017,1.062,7,3,true);
  const {position,uv} = geometry.attributes;
  for (let i=0;i<position.count;i++) {
    const u=uv.getX(i), v=uv.getY(i);
    const flare = 1+.4*(1-v)**6+.07*Math.sin(19*u+13*v);
    position.setX(i,position.getX(i)*flare+.008*Math.sin(v*8));
    position.setZ(i,position.getZ(i)*flare);
    uv.setXY(i,v*(dwarf ? 1.6 : 4),u);
  }
  geometry.computeVertexNormals();
  return geometry.translate(0,.439,0);
}

const larch = crown(1);
const needles = foliage(true);

export function larchBoughs(site, x, y, z, height, color) {
  site.batch.place(larch,needles,color,x,y,z,1.31*height,height,height,site.rand()*fullCircle);
}

// Trunk and crown are one instance each. Keep insertion order and cell size
// identical when reducing density so the corresponding prefixes stay paired.
export function buildTrees() {
  const rand = seededRand(7619);
  const canopy = [crown(0),larch,crown(2),crown(3)];
  const leaves = foliage(false);
  const trunks = canopy.map((_,i)=>trunkShape(i));
  const batch = new Batches(91);
  const colors = [[0x3c5948,0x435835,0x526536,0x334e38],[0x7b8f45,0x576d39,0x8b9449,0x647c45],
    [0x526a31,0x728740,0x486329,0x879448],[0x596d37,0x506135,0x364c2b,0x5d783a]];
  function tree(x, z, y, height, species, paint) {
    // Keep trunks out of the cliff temple and its projecting roof even
    // when the trail runs on the lower bench, away from the actual court.
    const court = TEMPLE_COURTS.mingxing;
    if (Math.abs(x-court.x)<6 && Math.abs(z-court.z)<6) {
      const dx=x-court.x, dz=z-court.z, c=Math.cos(court.rot), s=Math.sin(court.rot);
      if (Math.abs(dx*c-dz*s)<3.04 && Math.abs(dx*s+dz*c)<2.58) return;
    }
    const angle = rand()*fullCircle, tilt = (rand()-.5)*.19;
    const w = height*(.77+.51*rand());
    footprint(x,z,species===3 ? .81*w : .44*w,.72);
    const material = species >= 2 ? leaves : needles;
    const color = paint ?? colors[species][Math.floor(rand()*4)];
    const bark = species === 1 ? 0x695441 : 0x4c4234;
    batch.place(trunks[species],barkSkin,bark,x,y,z,w,height,w,angle,tilt);
    batch.place(canopy[species],material,color,x,y,z,w,height,w*(.87+.27*rand()),angle,tilt);
  }
  // Irregular gaps between the forest and alpine scrub. At the treeline the
  // shaded side is densely wooded while the scoured grass ridge stays open.
  function plant(x,z,offset,full = false) {
    if (routeDistance(x,z)<1.12 || reserved(x,z) || lakeShoreDistance(x,z)<120) return;
    const y = heightAt(x,z);
    if (y > 173) return;
    const habitat = coverAt(x,z,y);
    const flank = .43*Math.sin(.085*x + .047*z) + .27*Math.cos(.051*x - .11*z);
    const wind = .12*Math.sin(.031*x - .052*z) + .04*Math.sin(z*.77);
    const density = habitat.trees + wind + Math.max(0,flank)*ease(offset,9,56)*.92;
    if (rand() > density || (y > 119 && density < .41 && !full)) return;
    const slope = Math.hypot(heightAt(x+1,z)-heightAt(x-1,z),heightAt(x,z+1)-heightAt(x,z-1))*.5;
    if (slope>.91 || (slope>.65 && rand()<.76)) return;
    const alpine = ease(y+flank*7,123,169);
    const low = 1 - ease(y,48,107);
    const dwarf = y>121 && (rand() < alpine*(full ? .73 : 1) || density<.31);
    const species = dwarf ? 3 : rand() < low*.94 ? 2 : rand()<.36+alpine*.5 ? 1 : 0;
    const scale = 1-.55*alpine;
    const h = dwarf ? .434+rand()*.91 : scale*(2.56+rand()*3.61)*(1+.14*flank);
    tree(x,z,y,h,species);
  }
  for (const line of trails) {
    for (let i=0; i<line.length; i+=2) {
      const [x,y,z] = line[i];
      if (y>191) continue;
      const n = y<114 ? 84 : 53;
      for (let j=0; j<n; j++) {
        const a = rand()*fullCircle, r = 1 + 189*rand()**1.73;
        plant(x+r*Math.sin(a),z+r*Math.cos(a),r);
      }
    }
  }
  for (const [id,n,brush,reach] of [
    ['village',303,10,49],['shed',395,5,24],['fire',206,13,42],['camp2900',439,4,28],
    ['bonsai',201,3,44],['saddle',420,11,56],['south',263,5,47],['west',451,11,71],
    ['east',345,7,32],['shelter',548,9,53],['mingxing',206,6,41],['forest',317,8,36],
    ['rest',431,5,38],['brook',301,13,42],['exit',214,9,34],
  ]) {
    const wp = byId[id] || byScenicId[id];
    for (let i=0; i<n; i++) {
      const a = rand()*fullCircle, r = brush + rand()*reach;
      const p = offset(wp,Math.cos(a)*r+Math.sin(.27*r)*1.48,Math.sin(a)*r*1.42);
      plant(p.x,p.z,r,true);
    }
  }
  // These small groves abut open clearings. Keep the bare strip along the
  // track, and the mature, spaced trunks at 2900 and Dongyuan, even when
  // scrub dominates the surrounding slope.
  for (const [id,side,along,length,depth,n,h,species] of [
    ['village',-9,14,53,8,81,4.7,2], ['village',10,18,51,8,62,4.34,2],
    ['village',-5,39,14,7,16,3.7,2], ['shed',-6.8,.1,15,4,28,1.23,3],
    ['fire',-24,1,78,12,81,3.88,1], ['fire',21,11,58,9,42,3.9,1],
    ['camp2900',-5,1,13,1.82,12,4.46,1], ['camp2900',5.5,-.8,14,3.2,9,4.8,1],
    ['bonsai',4.45,-.43,16,1.47,25,.86,3], ['bonsai',-3.2,-1.85,14,1.93,22,.79,3],
    ['saddle',-13,4,41,6,31,2.71,1], ['saddle',12,-3,38,4.6,43,2.23,0],
    ['south',-6.4,-2,28,5.3,46,1.62,3], ['south',7,6,36,4,32,2.91,1],
    ['west',10,4,61,8,93,1.26,3], ['west',-12,14,62,9,75,1.58,3],
    ['east',-5.76,.2,16,1.7,14,3.71,1], ['east',6.76,-.8,17,2.32,12,4.12,1],
    ['east',3.82,5.58,4.28,5.7,10,3.98,1], ['east',-3.76,6.74,4.75,4.9,8,4.26,1],
    ['shelter',-10.8,5.6,33,5,38,3.36,1], ['shelter',-16,5,34,6,81,4.32,0],
    ['mingxing',-7.8,4.62,21,4.57,58,3.72,2], ['forest',-10.85,2.66,24,4.45,52,4.76,0],
    ['rest',-6.38,.1,12,2.4,14,5.23,0], ['rest',5.74,.3,10,1.95,18,5.6,1],
    ['brook',-9,0,28,8,39,4.1,2], ['fields',-41,1,59,7,51,3.54,2],
    ['fields',38,1,55,7,43,3.18,2], ['exit',-6.9,2,23,4.33,42,3.51,2],
    ['exit',8.2,-.8,18,4.15,36,2.95,2], ['exit',-2.74,8.72,4.25,6,22,3.04,2],
  ]) {
    const wp = byId[id] || byScenicId[id];
    for (let j=0; j<n; j++) {
      const u = side+(rand()-.5)*depth, v = along+(rand()-.5)*length;
      const {x,z} = offset(wp,u,v);
      if (routeDistance(x,z)<1.29) continue;
      const tint = id==='fire' && j%3 ? [0xaa782c,0x977333,0xb18f43][j%3] : undefined;
      tree(x,z,heightAt(x,z),h*(.67+rand()*.68),species,tint);
    }
  }
  // The break in the timberline spans the herder's hut and the tents.
  for (let i=0; i<179; i++) {
    const x = SHELTER.x + (rand()-.51)*26;
    const z = SHELTER.z - 4.7 - rand()**1.37*12 + Math.sin(.58*x)*.71;
    const brush = SHELTER.z-z<8.5 || rand()<.47;
    tree(x,z,heightAt(x,z),brush ? .63+rand()*1.32 : 1.93+rand()*2.76,brush ? 3 : 1);
  }
  // Small groves at either end of the cultivable treads. Two fruit trees
  // and a ragged hedge frame the old farm track on the approach to the station.
  for (let i=0;i<193;i++) {
    const side = rand()<.5 ? 1 : -1;
    const along = (rand()<.5 ? -18.83 : 24.76)+rand()*6-3;
    const {x,z} = offset(byId.fields,side*(4.5+rand()*28),along);
    if (routeDistance(x,z)<1.38) continue;
    const shrub = rand()<.7;
    tree(x,z,heightAt(x,z),shrub ? .64+rand()*1.89 : 1.91+rand()*2.31,shrub ? 3 : 2);
  }
  for (const [side,along,h] of [[-3.98,3.3,3.19],[-4.36,-.47,2.54]]) {
    const {x,z} = offset(byId.exit,side,along);
    tree(x,z,heightAt(x,z),h,2);
  }
  // Overhanging willow scrub obscures the edges of the stony channel.
  // Taller stems sit beyond the outer bends of the natural banks.
  for (let i=0; i<284; i++) {
    const side = i%2 ? 1 : -1, u = rand()*33-16.5;
    if (Math.abs(u)<3.28 || (u<0 && u>-6.4 && side<0)) continue;
    const {center,width} = streamSection(u);
    const v = center + side*(width+1.16+rand()**1.34*6.19);
    const {x,z} = offset(byId.brook,u,v);
    if (Math.abs(u)>8.4 && Math.abs(u)<14 && v<-.93 && v>-7.86) continue;
    const small = rand()<.92 || Math.abs(u)<6 || Math.abs(v-center)<width+2.4;
    tree(x,z,heightAt(x,z),small ? .44+rand()*.96 : 2.18+rand()*1.38,small ? 3 : 2);
  }
  // Wind-pruned scrub follows the inner edge of the stone tongues.
  for (let i=0; i<169; i++) {
    const v = 8+rand()**1.38*21;
    const u = (i%3 ? -1 : 1)*(3.82+2.76*rand())+.96*Math.sin(.33*v);
    const {x,z} = offset(byId.hollow,u,v);
    if (routeDistance(x,z)<1.59 || reserved(x,z)) continue;
    tree(x,z,heightAt(x,z),.48+.76*rand(),3,i%5 ? 0x566a2d : 0x787134);
  }
  // 00:07–00:17 and 00:21–00:31. Small conifers colonise the long
  // opening at 火烧坡. Higher up, wind shears the scrub into broad mats
  // separated by narrow strips of grass below the twisted larches.
  const mats = new Batches(45);
  for (const [wp, count, spread] of [[byScenicId.fire,116,2.45], [byId.bonsai,221,1.86]]) {
    const meadow = wp.id==='fire';
    for (let i=0; i<count; i++) {
      const v = (rand()-.5)*54;
      const u = (rand()-.5)*39 + 2.1*Math.sin(.31*v);
      if (Math.abs(u)<1.22 || (!meadow && Math.hypot(u,v)<3.07)) continue;
      if (meadow && Math.abs(u)<5 && rand()<.81) continue;
      const scale = .39+.51*rand();
      const color = meadow ? (i%5 ? 0x6e8035 : 0x927339) : (i%4 ? 0x536927 : 0x6c812e);
      for (let j=0; j<9; j++) {
        const t = rand()*fullCircle, r=spread*Math.sqrt(rand());
        const {x,z} = offset(wp,u+Math.cos(t)*r,v+Math.sin(t)*r*.64);
        if (routeDistance(x,z)<.91 || reserved(x,z,0,true)) continue;
        const y=heightAt(x,z), w = scale*(.69+.64*rand());
        mats.place(canopy[3],leaves,color,x,y-.09,z,w,w*(.37+.26*rand()),w*.78,t);
        footprint(x,z,.68*w,.5);
        if (meadow && j===0 && i%4===0) tree(x,z,y,1.47+rand()*1.74,i%3 ? 1 : 0);
      }
    }
  }
  // The Fangyang hut stands in front of low, interlocking brush in the
  // historical views. Keep the footpath through the back of the clearing.
  for (let i=0; i<112; i++) {
    const x = SHELTER.x+SHELTER.hut-2.2-7*rand();
    const z = SHELTER.z+2+(rand()-.5)*10;
    if (routeDistance(x,z)<1.23 || reserved(x,z,.6,true)) continue;
    const height = .81+rand()*1.68;
    tree(x,z,heightAt(x,z),height,3,i%5 ? 0x4b5b2c : 0x534530);
  }
  // Low scrub covers the bank behind the blue metal roof at Pingan.
  const court = TEMPLE_COURTS.forest;
  for (let i=0;i<109;i++) {
    const u = 1.6+4.6*rand(), v = -2.18-3.72*rand();
    const x = court.x+Math.cos(court.rot)*u+Math.sin(court.rot)*v;
    const z = court.z-Math.sin(court.rot)*u+Math.cos(court.rot)*v;
    tree(x,z,heightAt(x,z),.43+rand()*.85,3,i%3 ? 0x5b622b : 0x624c2c);
  }
  const trees = batch.finish(undefined,{range:268});
  return mats.finish(trees,{range:121,shadows:false});
}

function herbShape(random, flowers) {
  const positions = [], colors = [];
  for (let i=0; i<(flowers ? 9 : 18); i++) {
    const yaw = random()*fullCircle, height = .52+random()*.57;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const reach = .23+random()*.55;
    const end = [c*reach,height,s*reach];
    const width = flowers ? .014 : .013+random()*.031;
    const bend = flowers ? .64 : .58+.34*random();
    const left = [c*.37*reach+s*width,height*bend,s*.37*reach-c*width];
    const right = [c*.37*reach-s*width,height*bend,s*.37*reach+c*width];
    positions.push(0,0,0,...left,...right,...left,...end,...right);
    colors.push(.18,.21,.11,.46,.54,.25,.42,.56,.23,.46,.54,.25,.84,.92,.55,.42,.56,.23);
    if (flowers) {
      for (let k = 0; k < 4; k++) {
        const theta = k*Math.PI/2, a = Math.cos(theta), b = Math.sin(theta);
        positions.push(...end, end[0]+a*.13,end[1]+.09,end[2]+b*.13,
          end[0]-b*.11,end[1]+.06,end[2]+a*.11);
        colors.push(.91,.84,.42,1,1,.98,.81,.85,1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  return geo;
}

const seed = seededRand(34571);
const thorn = herbShape(seed,false), blooms = herbShape(seed,true);
const herbs = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.91, side:THREE.DoubleSide});
herbs.onBeforeCompile = shader => {
  groundLight(shader);
  shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    float frost = smoothstep(84.,171.,vAlpine.y)*uSnowCover;
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.61,.69,.75),frost*(.19+.76*vColor.g));
  `).replace('#include <normal_fragment_begin>',`
    #include <normal_fragment_begin>
    normal = normalize(mix(normal,mat3(viewMatrix)*vec3(0.,1.,0.),.61));
  `);
};

export function tuft(site,x,z,size,color,flowers=false,y=site.floor(x,z)) {
  site.batch.place(flowers ? blooms : thorn,herbs,color,x,y-.041,z,
    size,size*(.54+.47*site.rand()),size,site.rand()*fullCircle);
}

export function groundCover() {
  const rand = seededRand(51213), batch = new Batches(78);
  for (const line of trails) for (const [x,y,z] of line) {
    if (y>190 || rand()>.52) continue;
    const angle = rand()*fullCircle, d = 1.2+rand()**2*27;
    const cx = x + d*Math.cos(angle), cz = z + d*Math.sin(angle);
    const zone = coverAt(cx,cz,y);
    if (zone.rock > .43 || reserved(cx,cz)) continue;
    const dry = zone.dry>.47;
    for (let i=0; i<12; i++) {
      const u=cx+(rand()-.5)*3.5, v=cz+(rand()-.5)*3.5;
      if (routeDistance(u,v) < .57) continue;
      const size = .111+rand()*.304;
      batch.place(thorn,herbs,dry ? 0xcbad78 : 0x849461, u,heightAt(u,v)-.053,v, size,size*.72,size,rand()*fullCircle);
    }
    if (zone.trees>.74 && rand()<.23) {
      const dx = .7*Math.sin(angle), dz = .7*Math.cos(angle);
      const a = heightAt(cx+dx,cz+dz), b = heightAt(cx-dx,cz-dz);
      batch.place(pole,timber,0x674735,cx,(a+b)/2+.023,cz,.096,Math.hypot(a-b,1.4),.11,
        angle,Math.atan2(1.4,a-b));
    }
  }
  for (const wp of ALL_LANDMARKS) {
    if (!['fire','bonsai','east','forest','saddle','west','shed','rest','hollow','shelter'].includes(wp.id)) continue;
    const flowers = wp.id === 'east' || wp.id === 'fire';
    for (let i=0;i<682;i++) {
      const ahead = (rand()-.5)*24;
      const distance = (.68+rand()**2*11) * (rand()<.5 ? 1 : -1);
      const {x,z} = offset(wp,distance,ahead);
      if (routeDistance(x,z)<.59) continue;
      if (wp.kind==='camp' && Math.abs(distance)<5.36 && Math.abs(ahead)<4.76) continue;
      const size=.123+rand()**2*.269;
      const y=heightAt(x,z);
      batch.place(thorn,herbs,0x9ba559,x,y-.041,z,size,size*.72,size,rand()*fullCircle);
      if (flowers && rand()<.56) batch.place(blooms,herbs,rand()<.15 ? 0xd395f3 : 0xfff4ce,
        x,y-.035,z,size*.72,size*.77,size*.72,rand()*fullCircle);
    }
  }
  return batch.finish(undefined,{range:73,shadows:false});
}
