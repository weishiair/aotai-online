// 拔仙台. Local +v faces the approach in 17 / 04:47. Heights below
// are relative to the highest landing, not to the trail at the saddle.
import * as THREE from 'three';
import { SUMMIT_FRAME, SUMMIT_Y, summitNose } from '/shared/height.js';
import { Site, ashlar, bed, joint, ledge, gravel, mineral, rockColor } from './landform.js';
import { tuft } from './woodland.js';

const slate = [0xab9c86, 0x99836a, 0xc5b29a, 0x817465, 0xc1bdb3, 0x9d968c, 0xccc5b8, 0x72675d, 0xb69e80];
const sod = [0x6b5332, 0x8a6941, 0x664d31, 0x83633a, 0x574833];
const choose = (list, rand) => list[Math.floor(rand()*list.length)];

// Each station supplies the surviving height of the wall. Vary stone size
// within a course, use pairs of thin shims and bury the footing on slopes.
function masonry(site, stations, { base, depth=.221, course=.056, foot=.087, broken=.039 } = {}) {
  const { rand } = site;
  for (let i=1; i<stations.length; i++) {
    const [x,z,h] = stations[i-1], [u,v,rise] = stations[i];
    const span = Math.hypot(u-x,v-z), yaw = Math.atan2(z-v,u-x);
    const point = t => {
      const a = x+(u-x)*t, b = z+(v-z)*t;
      return { a, b, floor: base ?? site.floor(a,b), top: h+(rise-h)*t };
    };
    const sections = Math.ceil(span/.35);
    for (let k=0; k<sections; k++) {
      const {a,b,floor,top} = point((k+.5)/sections);
      const height = top+foot-.026;
      const center=floor-foot+height/2;
      site.barrier(a,center,b,span/sections+.007,height,depth*.89,yaw);
      site.box(0x82735f,a,center-.033,b,span/sections+.01,height-.038,depth*.431,yaw);
      site.shadow(a,b,depth*1.86+.19,.917);
    }
    for (let y=-foot; y<Math.max(h,rise);) {
      const lift = course*(.72+.57*rand());
      for (let start=0; start<span;) {
        let w = Math.min(span-start, lift*(1.56+2.59*rand()));
        if (span-start-w < .063) w = span-start;
        const {a,b,floor,top} = point((start+w/2)/span);
        start += w;
        if (y+lift*.45 > top + broken*(rand()-.5)) continue;
        const layers = lift>.053 && rand()<.17 ? 2 : 1;
        for (let k=0; k<layers; k++) {
          const stone = layers===2 || rand()<.64 ? ledge : joint;
          const tone = choose(slate,rand);
          const thickness = depth*(.926+.165*rand());
          const center = floor+y+(k+.45)*lift/layers;
          site.rock(stone,tone,a,center,b,w*(1.17+.11*rand()),lift*1.38/layers,thickness,
            yaw+.184*(rand()-.5),.1*(rand()-.5),.31*(rand()-.5));
        }
      }
      y += lift;
    }
  }
}

// Stair treads share the same contact surface as the boots. Their tops
// stand just clear of the continuous slope between the terrain vertices.
function stair(site, a, b, n, width) {
  const { rand } = site;
  const dx = (b[0]-a[0])/n, dz = (b[1]-a[1])/n;
  const run = Math.hypot(dx,dz), yaw = Math.atan2(dx,dz);
  for (let k=0; k<n; k++) {
    const u = a[0]+(k+.5)*dx, v = a[1]+(k+.5)*dz;
    // Keep the leading edge below the boot clearance on the steep first
    // flight, even when the hiker straddles two adjacent worn treads.
    const top = site.floor(u,v)+(v>5 ? .033 : .043);
    site.rock(rand()<.61 ? ashlar : ledge, rockColor(rand),
      u+.078*(rand()-.5),top-.071,v, width*(.872+.248*rand()),.142,run*1.43,
      yaw+.189*(rand()-.5), .104, .054*(rand()-.5), true);
  }
}

function lowerCourt(site) {
  // 04:47. The jambs descend to the scree on either side of the flight.
  const toe = { base:-2.38, depth:.295, foot:.958, course:.066 };
  masonry(site,[[-3.12,6.17,.34],[-1.21,6.18,.39],[.04,6.23,.42]],toe);
  masonry(site,[[.81,6.23,.30],[1.54,6.21,.206],[3.12,6.15,.26]],toe);
  masonry(site,[[-3.12,6.1,.42],[-3.07,3.52,.49],[-2.94,1.1,.28],[-2.83,.03,.22],[-2.71,-.57,.24]]);
  masonry(site,[[3.1,6.04,.28],[3.07,4.26,.22],[3.12,2.53,.49],[3.02,.01,.33],[2.85,-.55,.45]]);
  masonry(site,[[-1.91,-.6,.31],[-.29,-.55,.28],[2.92,-.55,.39]],{base:-2.2});
  masonry(site,[[-2.94,3.67,.135],[-1.81,3.71,.12],[.14,3.68,.076]],{base:-2.2,foot:.27,course:.065});
  masonry(site,[[.78,3.69,.06],[2.45,3.58,.09],[3.09,3.67,.19]],{base:-2.2,foot:.27,course:.065});
  stair(site,[.42,5.78],[.28,9.02],22,.54);
  stair(site,[.46,3.28],[.46,4.06],5,.48);
  stair(site,[.49,1.17],[.51,1.76],4,.39);
  stair(site,[-2.27,-7.84],[-2.18,-4.8],18,.53);
  stair(site,[-2.18,-4.8],[-2.36,-.43],24,.52);
}

// A single layer of earthen turf over the rafters. Use the same jagged
// edge on all six sides of the mesh so the eave closes against the gable.
function sodRoof(site, height) {
  const {rand}=site;
  const geo=new THREE.BoxGeometry(2.343,.105,1.651,71,2,42);
  const pos=geo.attributes.position, colors=[];
  const tint=new THREE.Color();
  function pitch(u,v) {
    const clods=.013*Math.sin(21*u+17*v)+.008*Math.sin(33*v-24*u)+.011*Math.cos(48*u+14*v);
    return clods-.318*Math.abs(v);
  }
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const u=x+.011*Math.cos(37*x-42*z), v=z+.016*Math.sin(57*x+51*z);
    pos.setXYZ(i,u,y+pitch(u,v),v);
    tint.set(choose(sod,rand)).multiplyScalar(y>0 ? 1.18 : .54);
    colors.push(tint.r,tint.g,tint.b);
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  site.batch.place(geo,gravel,0xffffff,.53,height,.41,1,1,1);
  for (let i=0; i<510; i++) {
    const x=2.29*(rand()-.5), z=1.62*(rand()-.5);
    const y=height+pitch(x,z)+.043;
    tuft(site,.53+x,.41+z,.069+rand()*.061,choose(sod,rand),false,y+.031);
  }
}


function stoneHut(site) {
  const { rand } = site;
  // 17. A dark narrow door under the log lintel, with a broken section
  // on the left. The uneven sod lies on two sloping beds of timbers.
  const y = -2.2, style = {base:y, depth:.146, course:.043, broken:.011};
  masonry(site,[[-.58,1.09,.38],[-.29,1.1,.49],[.31,1.1,.52]],style);
  masonry(site,[[.665,1.1,.52],[1.63,1.09,.53]],style);
  for (const u of [-.55,1.61]) {
    masonry(site,[[u,1.11,.51],[u,.42,.741],[u,-.31,.52]],style);
  }
  masonry(site,[[-.57,-.3,.51],[1.62,-.3,.51]],style);
  site.box(0x30271f,.53,y+.24,.395,2.08,.54,1.34);
  site.barrier(.53,y+.26,.4,2.23,.61,1.52);
  site.box(0x272027,.49,y+.28,1.095,.348,.481,.072);
  for (let i=0; i<6; i++) {
    site.box(i%3 ? 0x423236 : 0x3b2e34,.378+.044*i,y+.262,1.133,.041,.425,.016);
  }
  for (const x of [.34,.637]) site.box(0x503b34,x,y+.256,1.148,.039,.506,.044);
  site.box(0x3e3028,.49,y+.498,1.148,.369,.039,.049);
  site.box(0xac9067,.581,y+.262,1.156,.018,.068,.019);
  site.box(0x433328,.49,y+.053,1.157,.318,.031,.086);
  sodRoof(site,y+.753);
  site.shadow(.54,.41,1.76,.89);
  for (const side of [-1,1]) {
    const z = .41+side*.387, angle = side*.316;
    site.box(0x3c2e21,.53,y+.601,z,2.34,.062,.847,0,angle);
    site.barrier(.53,y+.62,z,2.34,.106,.834,0,angle);
    for (let i=0; i<29; i++) {
      const u = -.62+i*.082;
      site.box(0x463931,u,y+.608,z,.074,.044,.852+.042*rand(),0,angle);
    }
    site.beam(0x392e2b,[-.675,y+.51,.41+side*.796],[1.731,y+.522,.41+side*.796],.048);
  }
}

function upperCourt(site) {
  // A broken gable above the natural rock ramp. Enter by the gap beside
  // the railing, then follow the outside of the small, high-walled room.
  const ruins = { depth:.267, course:.058, broken:.076 };
  masonry(site,[[-3.12,-7.86,.25],[-2.73,-7.81,.44]],ruins);
  masonry(site,[[-1.83,-7.72,.612],[-1.09,-7.63,.811],[-1,-7.62,.322],[-.32,-7.62,.25],
    [.38,-7.58,.39],[.64,-7.57,.42],[.83,-7.56,.873],[1.1,-7.61,.71],[2.93,-7.83,.441]],ruins);
  masonry(site,[[2.91,-7.81,.39],[3.03,-9.43,.46],[3.01,-10.91,.61],[1.08,-10.89,.55],
    [-.29,-10.88,.503],[-1.58,-10.87,.618]],ruins);
  masonry(site,[[-1.58,-10.89,.583],[-1.54,-12.26,.504],[-1.37,-12.97,.34],
    [.64,-13.07,.445],[1.13,-12.84,.555],[1.1,-10.87,.552]],ruins);
  masonry(site,[[-1.03,-7.66,.56],[-.96,-9.08,.33],[-.45,-9.12,.16]],ruins);
  masonry(site,[[.91,-7.73,.57],[.87,-8.66,.27],[1.67,-8.69,.23]],ruins);
  masonry(site,[[-3.12,-7.86,.23],[-3.17,-9.36,.22],[-3.13,-10.86,.26],[-3.1,-12.16,.15],
    [-2.99,-13.47,.059]],{depth:.205,base:0,foot:.54});
  site.beam(0x584845,[-1.49,.22,-8.44],[-1.41,.91,-8.45],.038);
  site.beam(0x514c44,[-1.27,.16,-11.04],[-1.25,.68,-11.04],.032);
}

// 10, 51 and 11:28. The old stone is only a little over half a hiker
// high. Cut the survey slabs and the chipped, leaning face separately.
function plate(site, outline, x, y, z, depth, color, horizontal, paint) {
  const shape = new THREE.Shape(outline.map(([a,b]) => new THREE.Vector2(a,b)));
  const geo = new THREE.ExtrudeGeometry(shape, {depth,bevelThickness:.002,bevelSize:.002,bevelSegments:1});
  const tones = new Float32Array(geo.attributes.position.count*3).fill(1);
  geo.setAttribute('color',new THREE.BufferAttribute(tones,3));
  let material = mineral;
  if (paint) {
    // Apply pigment to the cap itself. A separate plane is clipped when
    // the first-person camera gets close to the stone.
    material = mineral.clone();
    material.onBeforeCompile = mineral.onBeforeCompile;
    material.map = new THREE.CanvasTexture(paint);
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.map.anisotropy = 8;
    const {position, normal, uv} = geo.attributes;
    for (let i=0; i<position.count; i++) {
      if (normal.getZ(i)<.98) uv.setXY(i,0,0);
      else if (horizontal) uv.setXY(i,(position.getX(i)+.42)/.51,(position.getY(i)+.45)/.75);
      else uv.setXY(i,position.getX(i)/.162+.5,position.getY(i)/.28);
    }
  }
  site.solids.place(geo,material,color,x,y,z,1,1,1,0,horizontal ? -Math.PI/2 : 0);
}

// Brush strokes in the proportions of the worn vermilion inscription.
// Bake the paint and the hairline crack into the granite texture so the
// glyphs retain their shape even on devices without a Chinese typeface.
function inscription(site) {
  const canvas = document.createElement('canvas');
  canvas.width=320;
  canvas.height=560;
  const ink = canvas.getContext('2d');
  ink.fillStyle='#fff';
  ink.fillRect(0,0,canvas.width,canvas.height);
  const strokes = [
    'M61 108 Q104 89 139 71 L128 85 L71 122 Z',
    'M95 39 Q118 65 97 169 L79 162 L105 184 Q119 152 112 58 Z',
    'M64 157 L79 163 149 97 Q100 136 64 146 Z',
    'M130 89 Q185 48 240 43 L225 24 169 59 126 76 Z',
    'M189 19 Q181 92 126 170 L137 173 Q183 113 203 32 Z',
    'M161 100 L210 84 221 99 Q207 158 153 170 L141 165 Q184 149 201 102 L164 118 Z',
    'M154 117 Q201 164 255 172 L247 157 160 107 Z',
    'M211 17 Q221 49 242 43 L229 25 Z',
    'M92 237 Q91 266 62 309 L69 324 Q108 266 105 246 Z',
    'M84 285 Q95 304 89 351 L99 359 Q109 341 96 284 Z',
    'M146 206 L166 218 Q164 267 156 302 L145 311 Q152 241 146 206 Z',
    'M115 263 Q115 298 109 313 L121 329 Q144 307 198 309 L205 294 124 306 128 278 Z',
    'M198 258 Q208 294 198 323 L207 333 Q225 309 215 267 Z',
    'M161 350 Q165 361 112 406 L123 418 Q151 404 208 395 L200 380 147 397 Q188 362 161 350 Z',
    'M198 369 Q221 387 218 410 L233 409 229 388 Z',
    'M113 440 L123 457 190 437 Q185 472 172 490 L180 506 Q202 478 209 436 L197 423 Z',
    'M105 424 Q117 502 122 517 L135 510 125 442 Z',
    'M129 483 L180 479 186 492 131 501 Z',
  ];
  ink.fillStyle='#ff291a';
  ink.strokeStyle='#df2318';
  ink.lineWidth=4;
  ink.lineJoin='round';
  for (const stroke of strokes) {
    const path = new Path2D(stroke);
    ink.stroke(path);
    ink.fill(path);
  }
  ink.font='bold 39px serif';
  ink.fillStyle='#c63015';
  [...'3767'].forEach((digit,i)=>ink.fillText(digit,259+i*1.8,284+i*49));
  ink.fillStyle='#49382c';
  ink.fill(new Path2D('M22 378 L63 381 94 385 125 383 172 396 105 387 85 389 25 382 Z'));
  ink.fillStyle='rgba(255,255,255,.45)';
  for (let i=0; i<4700; i++) ink.fillRect(320*site.rand(),560*site.rand(),1.36,1.5);
  return canvas;
}

function surveyMark() {
  const canvas=document.createElement('canvas');
  canvas.width=512;
  canvas.height=752;
  const ink=canvas.getContext('2d');
  ink.fillStyle='#fff';
  ink.fillRect(0,0,512,752);
  ink.translate(225,489);
  ink.rotate(-.117);
  ink.fillStyle='#d5331e';
  ink.textAlign='center';
  ink.font='bold 30px "STKaiti", "KaiTi", serif';
  ink.fillText('海拔3767.2米',0,0,198);
  return canvas;
}

function peakStone(site) {
  const x=-2.08, z=-14.45;
  plate(site,[[-.36,.18],[-.096,.23],[-.035,.02],[.041,-.35],[-.18,-.42],[-.41,-.26]],
    x,-.048,z,.102,0xbeb6a6,true,surveyMark());
  plate(site,[[-.08,.229],[.195,.28],[.38,.07],[.34,-.276],[.094,-.415],[-.026,.012]],
    x,-.066,z,.116,0xa69d8e,true);
  plate(site,[[-.074,-.043],[-.064,.021],[-.071,.092],[-.077,.261],[-.072,.274],
    [.056,.276],[.067,.161],[.074,.052],[.064,-.039]],x,.049,z-.044,.087,0xc8bcac,false,inscription(site));
  site.beam(0x645548,[x-.211,.049,z+.067],[x-.211,.062,z+.067],.012);
  site.beam(0x9d8876,[x-.211,.058,z+.067],[x-.211,.063,z+.067],.022);
  return site.point(x,z);
}

// The double tube rail turns along the slope, then follows the two sides
// of the lookout. All knots and hanging tails share one two-sided mesh.
function railings(site) {
  const { rand } = site;
  const cloth = [0xb22b1c,0x9d291d,0xca4028,0xaa2623,0xaf593b,0xd59421,0xd8c7aa,0x7b695f,0x425c72];
  const vertices=[], colors=[], tint=new THREE.Color();
  function ribbon(x,y,z,width,length,color,wind,heading) {
    const c=Math.cos(heading), s=Math.sin(heading), phase=rand()*6.28;
    const twist=(rand()-.5)*2.13, fray=rand()*.18;
    function point(t,side) {
      const w=side*width*(.137+.361*t);
      const sag=length*t*(1-side*fray*t*t);
      const wave=(.071*length+.095*width)*Math.sin(7*t+phase+.61*side)*t;
      const a=heading+twist*t;
      return [x+wind*sag+w*Math.cos(a)+wave*s,y-sag*(1-.35*Math.abs(wind))+.015*side*sag,
        z-w*Math.sin(a)+wave*c+.082*sag];
    }
    tint.set(color);
    let a=point(0,-1), b=point(0,1);
    for (let j=1; j<=6; j++) {
      const d=point(j/6,-1), e=point(j/6,1);
      for (const p of [a,d,b,b,d,e]) {
        vertices.push(...p);
        colors.push(tint.r,tint.g,tint.b);
      }
      a=d; b=e;
    }
  }
  function rail(line, flags=false) {
    const steel = flags ? 0x856e5e : 0xc2cbd1;
    let prev;
    for (const [x,z] of line) {
      const floor=site.floor(x,z);
      const y=flags ? .326 : floor+(z < -7.52 ? .404 : .278);
      const post=[x,y,z];
      site.beam(steel,[x,floor-.084,z],[x,y+.034,z],flags ? .023 : .02);
      site.beam(0x70665b,[x,y-.018,z],[x,y+.012,z],.026);
      if (prev) {
        const [u,h,v]=prev, span=Math.hypot(x-u,z-v);
        const angle=Math.atan2(v-z,x-u);
        site.beam(steel,prev,post,flags ? .022 : .019);
        site.beam(steel,[u,h-.145,v],[x,y-.145,z],.016);
        // A continuous thin collision strip also catches oblique camera rays.
        const slices=Math.ceil(span/.22);
        for (let k=0; k<slices; k++) {
          const t=(k+.5)/slices;
          site.barrier(u+(x-u)*t,h+(y-h)*t-.154,v+(z-v)*t,span/slices+.008,.319,.038,angle);
        }
        if (flags) for (let j=0; j<span*14; j++) {
          const t=rand(), a=u+(x-u)*t, b=v+(z-v)*t;
          const color=choose(cloth,rand), w=.006+.013*rand();
          const dx=w*Math.cos(angle), dz=-w*Math.sin(angle);
          site.beam(color,[a-dx,y,b-dz],[a+dx,y,b+dz],.024+rand()*.014);
          ribbon(a,y+.011,b,.011+rand()**2*.069,.034+rand()**2*.172,color,-.09-.36*rand(),angle);
        }
      }
      prev=post;
    }
  }
  // The posts change direction twice above the talus in 11:40–11:46.
  rail([[-2.83,-.45],[-2.89,-1.38],[-2.85,-2.21],[-2.81,-3.12],[-2.75,-4.03],
    [-2.77,-4.91],[-2.87,-5.89],[-2.96,-6.88],[-3.08,-7.69],[-3.13,-8.36],
    [-3.16,-9.31],[-3.15,-10.19],[-3.14,-10.93],[-3.1,-11.86],[-3.05,-12.69],[-2.97,-13.39]]);
  rail([[-2.97,-13.39],[-2.64,-14.23],[-2.27,-15.07],[-1.57,-14.73],[-.75,-14.29],
    [.18,-13.83],[.93,-13.43],[1.09,-13.028]],true);
  const flagX=-2.27, flagZ=-15.07;
  site.beam(0x4b4540,[flagX,-.084,flagZ],[flagX,.592,flagZ],.013);
  for (let i=0; i<21; i++) {
    const y=.239+i*.013, color=choose(cloth,rand);
    site.beam(color,[flagX,y-.014,flagZ],[flagX,y+.009,flagZ],.032+.037*rand());
    ribbon(flagX,y,flagZ,.018+rand()*.054,.071+rand()*.181,color,-.49*rand(),6.28*rand());
  }
  // Faded cloth across the low masonry beside the door, visible in 04:47.
  const drape = (t,d) => [-.61+.823*t, -1.815-.18*d-.039*Math.sin(3.14*t),
    1.22+.007*Math.sin(47*t+.85*d)+.015*Math.cos(21*t+1.3*d)];
  for (let j=0; j<28; j++) {
    const t=j/28, u=(j+1)/28;
    const a=drape(t,0), b=drape(u,0), c=drape(t,1), d=drape(u,1);
    tint.set(0xcc5940).multiplyScalar(.8+.31*rand());
    for (const p of [a,c,b,b,c,d]) {
      vertices.push(...p);
      colors.push(tint.r,tint.g,tint.b);
    }
  }
  for (const t of [0,1]) site.beam(0x6f5240,drape(t,0),[-.61+.823*t,-1.721,1.161],.011);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.95});
  const mesh=new THREE.Mesh(geo,material);
  mesh.receiveShadow=true;
  site.group.add(mesh);
}

function scree(site) {
  const { rand } = site;
  // Cleaved slabs overlap down the pitch. Leave a line of worn steps
  // beside the outside railing and the two small landings at the turns.
  for (let i=0; i<969; i++) {
    const x=rand()*7.61-3.28, z=-.76-6.79*rand();
    const w=.109+.446*rand()**1.45;
    if (Math.abs(x+2.24)<.291+w*.446) continue;
    site.rock(rand()<.62 ? ledge : bed,rockColor(rand),x,site.floor(x,z)-.06*w,z,
      w,w*(.39+.52*rand()),w*.82,3.14*rand(),.44*rand(),.56*(rand()-.34));
  }
  // Dry stone fallen from the outer wall, thickest at its foot.
  for (let i=0; i<480; i++) {
    const side=rand()<.58 ? -1 : 1;
    const w=.054+.267*rand()**1.25;
    const x=.396+side*(.352+2.93*rand()), v=6.36+2.89*rand()**2;
    const y=site.floor(x,v);
    site.rock(rand()<.68 ? ledge : bed,choose(slate,rand),x,y-.033*w,v,
      w,w*.641,w*.81,rand()*6.28,.41*rand(),.35*(rand()-.48));
  }
  // A broken bed continues beneath the railing up to the survey slabs.
  for (let i=0; i<247; i++) {
    const x=-2.964+3.86*rand(), z=-13.02-2.21*rand();
    if (summitNose(x,z)>.055 || (x<-1.65 && x>-2.51 && z>-14.767 && z<-14.011)) continue;
    const w=.11+.24*rand(), y=site.floor(x,z);
    site.rock(ledge,rockColor(rand),x,y-.019,z,w,w*.414,w*.87,6.28*rand(),.138,-.095);
  }
  // Paving, small cairns and the low banks of masonry rubble in 17/22.
  for (let i=0; i<2270; i++) {
    const x=-3.29+6.65*rand(), z=-15.18+24.26*rand();
    if (summitNose(x,z)>-.3 || z<-.58 && z>-7.56) continue;
    if (z>3.18 && Math.abs(x-.42)<.33 || z>-.57 && z<1.73 && x>-.72 && x<1.72) continue;
    if (Math.hypot(x+2.08,z+14.45)<.47) continue;
    const outer = Math.abs(x)>2.69 || z>6.31;
    const w = .056+(outer ? .339 : .232)*rand()**1.81;
    const h = w*(outer ? .55 : .25)+.022;
    const y = site.floor(x,z);
    site.rock(ledge,rockColor(rand),x,y-.11*h,z,w,h,w*.73,rand()*6.28,.117,.148);
    if (z>.21 && rand()<.47) tuft(site,x+w*.4,z+w*.39,.091+.057*rand(),choose(sod,rand));
  }
  for (const [x,z,n] of [[.01,3.71,4],[-2.97,-7.82,4],[-1.49,-10.86,4],[1.03,-10.9,4],
    [-.41,-8.97,5],[2.71,-9.86,6],[1.28,-9.84,4],[-.98,-12.11,5],[.52,-11.29,7]]) {
    let y=site.floor(x,z);
    if (z>3) y=-2.125;
    else if (z>-8) y=.374;
    else if (z< -10.8 && z> -10.95) y=x<0 ? .523 : .415;
    for (let k=0; k<n; k++) {
      const w=.143-.014*k;
      site.rock(ledge,choose(slate,rand),x+.012*rand(),y,z,w,.051,w*.86,rand()*3.14);
      y+=.038;
    }
  }
}

export function summit(group) {
  const site = new Site(group,{...SUMMIT_FRAME,y:SUMMIT_Y},SUMMIT_FRAME.yaw);
  lowerCourt(site);
  stoneHut(site);
  upperCourt(site);
  const marker = peakStone(site);
  // The navigation station is at the bend. Anchor the 3D sign at the stone.
  group.userData.center.set(marker.x,SUMMIT_Y,marker.z);
  railings(site);
  scree(site);
  site.finish();
}
