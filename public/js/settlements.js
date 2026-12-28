// Village, return valley and shelters. The base of each wall follows actual
// terrain vertices. Door thresholds, porches and roof lines stay level.
import * as THREE from 'three';
import { headingAt } from '/shared/mountain.js';
import { BRIDGE, FIELD, LAKE_CENTER, lakePoint, LAKE_SITES, LAKE_WATER_Y, SHELTER, TEMPLE_COURTS, terrainHeightAt, streamSection } from '/shared/height.js';
import { Site, Batches, facingPath, ashlar, bed, ledge, joint, gravel, groundLight, pebble, pole, cube, timber, rockColor, solarPanel, wall, strip, lettering } from './landform.js';
import { tuft } from './woodland.js';
import { routeDistance } from './habitat.js';

const cedar = 0x76543a, bark = 0x403028, tile = 0x444547, lime = 0xddd6bd;
const litWindows = new THREE.MeshStandardMaterial({ color: 0x485755, emissive: 0xffb464, emissiveIntensity: 0 });
const lanterns = new THREE.MeshStandardMaterial({ color: 0xae2817, emissive: 0xff4912, emissiveIntensity: 0 });
const lanternShape = new THREE.SphereGeometry(.5, 14, 9);
// The thin outer coat shows through the whitewash around the eaves. The
// timber and limestone use their own material, even on the same building.
const plaster = new THREE.MeshStandardMaterial({roughness:.97});
plaster.onBeforeCompile = shader => {
  groundLight(shader);
  shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    vec2 uv = vec2(vAlpine.x+.42*vAlpine.z,vAlpine.y);
    vec4 dust = texture2D(uField,uv*vec2(1.33,.47));
    float pores = texture2D(uField,uv*vec2(7.4,6.2)).g;
    float wash = smoothstep(.43,.73,.74*dust.g+.34*pores+.13*dust.b);
    diffuseColor.rgb *= (.79+.33*pores+.12*wash)*mix(vec3(.81,.78,.69),vec3(1.),wash);
  `);
};
const triangle = new THREE.Shape();
triangle.moveTo(-.5,0);
triangle.lineTo(.5,0);
triangle.lineTo(0,1);
triangle.closePath();
const gable = new THREE.ExtrudeGeometry(triangle,{depth:1,bevelEnabled:false});
gable.translate(0,0,-.5).rotateY(Math.PI/2);

export function lightSettlements(night, time) {
  litWindows.emissiveIntensity = night * (1.27 + .043*Math.sin(time*2.9));
  lanterns.emissiveIntensity = .09 + night * (1.68 + .083*Math.sin(time*3.7));
}

function lantern(site, x, y, z) {
  site.batch.place(lanternShape, lanterns, 0xffffff, x, y, z, .19, .18, .19);
  for (const side of [-1, 1]) site.box(0xd89930, x, y + side*.088, z, .09, .021, .09);
  site.beam(0xba3127, [x, y-.09, z], [x+.013, y-.169, z], .033);
}

function footings(site, w, d, floor) {
  const { rand } = site;
  const columns = Math.ceil(w / .41), rows = Math.ceil(d / .44);
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      if (i && j && i < columns - 1 && j < rows - 1) continue;
      const x = ((i + .5)/columns - .5)*w, z = ((j + .5)/rows - .5)*d;
      const height = Math.max(.13, floor - site.floor(x, z) + .43);
      const count = Math.ceil(height / .26);
      for (let k = 0; k < count; k++) {
        site.rock(ashlar, rockColor(rand), x, floor - (k+.51)*height/count, z,
          w/columns + .076, height/count + .02, d/rows + .058, (rand()-.5)*.15);
      }
    }
  }
  site.box(0x696258,0,floor-.08,0,w,.17,d);
  for (let i=0;i<=columns;i++) site.shadow((i/columns-.5)*w,0,d*.83,.89);
}

// Split the two planes into overlapping runs, with a raised seam on sheet
// metal and round battens under the clay tiles. Purlins protrude at the ends.
function roof(site, width, depth, wallY, rise, color, metal, front, paint) {
  const half = depth/2, slope = rise/half, angle = Math.atan(slope);
  const { rand } = site;
  const sections = Math.ceil(width / (metal ? .33 : .17));
  const spacing = (width + .38) / sections;
  for (const side of [-1, 1]) {
    const run = half + (side === 1 ? front : .19);
    const mid = wallY + rise - slope*run*.5;
    const length = run / Math.cos(angle);
    site.box(bark, 0, mid-.041, side*run/2, width+.30, .073, length+.023, 0, side*angle);
    for (let i = 0; i < sections; i++) {
      const x = (i + .5 - sections/2)*spacing;
      const tint = new THREE.Color(color).multiplyScalar(.84 + .31*rand());
      site.box(tint, x, mid, side*run/2, spacing+.006, .032, length+.03, 0, side*angle);
      site.box(tint.multiplyScalar(1.12), x + spacing*.48, mid+.023, side*run/2,
        metal ? .014 : .035, metal ? .023 : .038, length+.049, 0, side*angle);
      if (i%3 === 0) site.box(cedar, x, mid-.095, side*run/2, .041, .057, length, 0, side*angle);
    }
    const eaveY = wallY + rise - slope*run;
    site.box(bark, 0, eaveY-.067, side*(run-.027), width+.43, .09, .04);
    for (const end of [-1,1]) {
      site.box(cedar,end*(width/2+.014),wallY+rise*.5-.085,side*half/2,.051,.072,half/Math.cos(angle),0,side*angle);
    }
    for (let i = 0; i < 3; i++) {
      const z = i*half*.46;
      site.beam(cedar, [-width/2-.19, wallY+rise-z*slope-.09, side*z],
        [width/2+.19, wallY+rise-z*slope-.09, side*z], .073);
    }
  }
  site.solids.place(gable,plaster,paint,0,wallY-.007,0,width-.012,rise+.031,depth);
  site.box(metal ? color : 0x5c514a, 0, wallY+rise+.026, 0, width+.49, .063, .12);
}

function windowBay(site, x, floor, z, w, h, lit) {
  const center = floor + h*.6, height = h*.44;
  site.box(bark, x, center, z, w+.05, height+.04, .052);
  site.box(cedar,x,center-height*.5,z+.035,w+.09,.034,.086);
  site.box(bark,x,center+height*.5,z+.032,w+.075,.048,.075);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
    site.batch.place(cube, lit ? litWindows : timber, lit ? 0xffffff : 0x3a4549,
      x + (i - 1)*w/3, center + (j-.5)*height/2, z+.028, w/3-.021, height/2-.023, .015);
  }
}
function doorway(site, x, y, z, h, w, doorColor, open) {
  site.box(0x25211f, x, y+h*.5, z, w, h, .04);
  for (const side of [-1, 1]) site.box(bark, x+side*w*.5, y+h*.5, z+.028, .045, h+.02, .09);
  site.box(cedar, x, y+h, z+.03, w+.16, .048, .122);
  const boards = open ? 3 : 6;
  for (let i = 0; i < boards; i++) {
    const tint = new THREE.Color(doorColor).multiplyScalar(.76 + site.rand()*.33);
    site.box(tint, x + (i-2.5)*w/6, y+h*.49, z+.025, w/6-.005, h*.97, .024);
  }
  site.box(0xbfaa76, x-w*.083, y+.245, z+.052, .028, .027, .023);
  site.rock(ashlar, 0x928b7f, x, y-.025, z+.116, w+.11, .094, .28);
}

// Top faces remain level across the entrance. Each tread extends down to
// the lower of the two front corners, even on the sloping village street.
function entrance(site,x,z,w,floor) {
  const rise = floor - site.floor(x,z+.26);
  const steps = THREE.MathUtils.clamp(Math.ceil(rise/.105),1,6);
  for (let i=0; i<steps; i++) {
    const at = z+.081+i*.163;
    const ground = Math.min(site.floor(x-w/2,at+.113),site.floor(x+w/2,at+.113),site.floor(x,at));
    const top = floor-.026-i*Math.max(.037,rise/steps);
    const h = Math.max(.108,top-ground+.095);
    site.rock(ashlar,i%2 ? 0x908476 : 0x9c9281,x,top-.5*h,at,w,h,.221);
  }
}

function house(site, { w, d, eaves, rise, paint, tiles, floor = .12, door = 0, bays = 3,
    porch = .18, metal = false, masonry = false, lit = false, open = false, doorColor = cedar }) {
  footings(site, w+.14, d+.09, floor);
  const top = floor + eaves, face = d/2;
  site.solids.place(cube,plaster,paint,0,floor+eaves/2,0,w,eaves,d);
  if (masonry) {
    wall(site,0,face,w,eaves,.09,0,floor);
    for (const side of [-1,1]) wall(site,side*w/2,0,d,eaves,.088,Math.PI/2,floor);
  }
  for (let k=0; k<bays; k++) {
    const x = (k+.5-bays/2)*w/bays;
    if (Math.abs(x-door)<w/bays*.53) continue;
    windowBay(site,x,floor,face+.051,Math.min(.69,w/bays*.69),eaves,lit);
  }
  doorway(site,door,floor,face+.058,Math.min(eaves*.82,.67),.382,doorColor,open);
  if (porch>.3) {
    const z = face+porch-.11, beamY = top-porch*rise/face-.102;
    site.box(cedar,0,beamY,z,w+.163,.077,.083);
    for (let i=0;i<=bays;i++) {
      const x = (i/bays-.5)*(w-.11);
      const toe = Math.min(floor-.14,site.floor(x,z)-.12);
      site.rock(ashlar,0x747168,x,(floor+toe)*.5,z,.167,floor-toe,.181);
      site.beam(bark,[x,floor-.044,z],[x,beamY+.033,z],.066,.068);
      const side = i===bays ? -1 : 1;
      site.beam(cedar,[x,beamY-.167,z],[x+side*.201,beamY,z],.037,.046);
      site.shadow(x,z,.47,.81);
    }
    for (let k=0;k<4;k++) {
      const span = (porch+.068)/4;
      site.box(k%2 ? cedar : 0x866445,0,floor-.046,face+(k+.5)*span-.034,w,.101,span-.006);
    }
  }
  entrance(site,door,face+(porch>.3 ? porch : .167),.724,floor);
  roof(site,w,d,top,rise,tiles,metal,porch,paint);
  if (lit) lantern(site,door-.32,top-.277-porch*rise/face,face+porch-.045);
}

function wires(site, poles) {
  let last;
  for (const [x, z] of poles) {
    const y = site.floor(x, z), head = y + 2.45;
    site.beam(0x9c978b, [x, y-.24, z], [x, head+.12, z], .089);
    site.box(0x4e4d4a, x, head, z, .72, .036, .04);
    for (const offset of [-.27, 0, .27]) {
      site.box(0xb7bcb1, x+offset, head+.05, z, .04, .085, .04);
      if (!last) continue;
      const point = t => [last.x + offset + (x-last.x)*t,
        last.head+.083 + (head-last.head)*t - .85*t*(1-t), last.z + (z-last.z)*t];
      for (let i = 0; i < 8; i++) site.beam(0x38352c, point(i/8), point((i+1)/8), .009);
    }
    last = { x, z, head };
  }
}

// Weathered vents in the two gable ends and a patch of exposed plinth.
function endWalls(site,w,d,floor,eaves,rise,paint) {
  const lintel = floor+eaves;
  for (const side of [-1,1]) {
    const x = side*(w*.5+.018);
    site.box(bark,x,lintel+rise*.29,0,.083,.16,.29);
    for (let i=-1;i<=1;i++) site.box(0x726657,x+side*.05,lintel+rise*.29,i*.071,.027,.149,.022);
    site.box(0x817765,x,floor+.093,0,.055,.185,d+.033);
    site.box(paint,x+.005*side,floor+.219,0,.068,.028,d+.024);
    const y = floor+.58*eaves;
    site.box(0x584c38,x,y,-.24,.09,.38,.55);
    for (let i=-1; i<=1; i++) for (const row of [-1,1]) {
      site.box(0x506363,x+side*.055,y+row*.084,-.24+i*.167,.016,.137,.148);
    }
    site.box(0x78654f,x+side*.052,y-.18,-.24,.131,.044,.61);
  }
}

function tractor(site,x,z) {
  // 27. The smaller wheel belongs to the front axle. The trailer leans
  // with the lane and the visible hubs and rails face the approach.
  const y = site.floor(x,z);
  const pitch = -Math.atan((site.floor(x,z+.73)-site.floor(x,z-.73))/1.46);
  for (const side of [-1,1]) for (const v of [-.49,.41]) {
    const r = v>0 ? .231 : .156, b = site.floor(x+side*.28,z+v)+r;
    const u = x+side*.289;
    site.batch.place(pole,timber,0x282518,u,b,z+v,2*r,.132,2*r,0,0,Math.PI/2);
    site.batch.place(pole,timber,0xb89651,u+side*.072,b,z+v,r,.024,r,0,0,Math.PI/2);
    site.batch.place(pole,timber,0x493e28,u+side*.09,b,z+v,r*.33,.029,r*.33,0,0,Math.PI/2);
    for (let i=0; i<16; i++) {
      const a = i*Math.PI/8;
      site.box(0x2e2922,u,b+r*.91*Math.cos(a),z+v+r*.91*Math.sin(a),.131,.047,r*.29,side*.26,a);
    }
    site.shadow(u,z+v,.36,.89);
  }
  site.barrier(x,y+.256,z,.634,.516,1.57,0,pitch);
  site.box(0x9d382c,x,y+.312,z-.46,.44,.29,.63,0,pitch);
  site.box(0xa74937,x,y+.462,z-.467,.415,.037,.627,0,pitch);
  site.box(0x28261f,x,y+.493,z-.377,.09,.026,.089);
  for (const side of [-1,1]) {
    for (let k=0;k<7;k++) site.box(0x572821,x+side*.223,y+.32,z-.706+.038*k,.017,.093,.02,0,pitch);
    site.box(0x9c3528,x+side*.28,y+.498,z+.409,.157,.036,.37,0,pitch);
  }
  site.box(0x413f32,x,y+.205,z+.087,.46,.11,1.51,0,pitch);
  site.box(0x332f26,x,y+.309,z-.781,.362,.2,.036,0,pitch);
  for (let k=-3;k<=3;k++) site.box(0x9a8a72,x+k*.044,y+.31,z-.806,.017,.18,.019,0,pitch);
  for (const side of [-1,1]) {
    site.box(0xe5c98d,x+side*.172,y+.435,z-.79,.071,.048,.041);
    for (let i=0;i<4;i++) site.box(i%2 ? 0x577160 : 0x647568,x+side*.281,y+.43+.091*i,z+.57,.043,.061,.699,0,pitch);
    for (const v of [.243,.829]) site.box(0x4f6254,x+side*.293,y+.516,z+v,.053,.45,.059,0,pitch);
  }
  site.box(0x7c6352,x,y+.377,z+.57,.56,.086,.69,0,pitch);
  site.box(0x665343,x,y+.476,z+.034,.28,.082,.241,0,pitch);
  site.box(0x4b382b,x,y+.558,z+.13,.297,.178,.049,0,-.14);
  site.batch.place(new THREE.TorusGeometry(.104,.011,5,14),timber,0x2f2b25,x,y+.548,z-.119,1,1,1,0,.89);
  site.beam(bark,[x-.13,y+.39,z-.527],[x-.13,y+.83,z-.527],.037);
  site.beam(bark,[x-.13,y+.83,z-.527],[x-.13,y+.881,z-.587],.037);
  site.beam(bark,[x,y+.31,z-.214],[x,y+.537,z-.126],.027);
}

function village(group, wp) {
  // 27, 83, 00:37. Low houses staggered along a sloping concrete lane.
  // Each doorway and roofline has its own span, setback and level.
  for (const [side,along,w,d,eaves,rise,porch,paint,tiles,metal,doorColor] of [
    [3.61,1.2,4.24,2.04,1.03,.36,.43,0xdacfb8,tile,false,0x764832],
    [-3.91,4.31,4.86,2.18,1.13,.35,.52,lime,tile,false,0x744236],
    [3.48,8.16,4.72,2.06,.96,.29,.19,0xe0d4c4,0x814840,true,0x285162],
    [-3.45,13.12,3.46,2.16,1.07,.34,.32,0xceb693,tile,false,0x673623],
    [4.22,17.83,5.12,2.34,1.17,.29,.43,0xdbd6c8,0x566673,true,0x496675],
    [-3.66,23.17,4.2,2.03,1.06,.31,.22,lime,0x824638,true,0x894736],
    [-3.83,30.7,3.12,2.14,.94,.43,.56,0xcdb397,tile,false,0x423f28],
  ]) {
    const site = facingPath(group,wp,side,along,.054*Math.sin(along));
    const floor = .06+.067*w;
    const door = metal ? w*.235 : 0;
    house(site,{ w,d,eaves,rise,paint,tiles,metal,floor,porch,door,bays:metal ? 4 : 3,
      lit:!metal,open:along===8.16 || along===4.31,doorColor });
    endWalls(site,w,d,floor,eaves,rise,paint);
    site.box(0x746e63,0,floor+.097,d*.5+.014,w,.19,.037);
    if (!metal) {
      const y = floor+eaves+rise;
      site.box(0x8a7f71,w*.29,y+.037,-.22,.22,.52,.235);
      site.box(0x4d4b49,w*.29,y+.32,-.22,.27,.056,.29);
    }
    if (along===13.12) lettering(site,'塘口村',-.04,floor+.835,d*.5+.147,.61,.159,'#f3df9b','#73352b');
    if (along===4.31) {
      // A tiled porch, the pair of square posts and green transom in 27.
      for (const u of [-.89,.89]) {
        for (let i=0;i<8;i++) site.batch.place(cube,plaster,0xddd9cf,u,floor+.057+.108*i,d*.5+.4,.158,.106,.158);
      }
      site.box(0x517765,0,floor+.912,d*.5+.079,1.31,.20,.036);
      for (let i=-4;i<=4;i++) site.box(lime,i*.162,floor+.916,d*.5+.107,.016,.214,.018);
    }
    site.finish();
  }
  const site = new Site(group,wp);
  wires(site,[[1.68,-2],[1.71,10.22],[1.79,22.8],[1.93,36.8]]);
  // Face down the lane towards the drop-off, just inside the low wall.
  const notice = new Site(group, site.point(-1.39, 10.48), headingAt(wp.s) + Math.PI - .48);
  for (const x of [-.38, .38]) {
    notice.beam(0x636666, [x, notice.floor(x, 0) - .06, 0], [x, .84, 0], .039);
  }
  notice.box(0x625c51, 0, .63, .015, 1.05, .55, .034);
  notice.box(0xebe6cd, 0, .63, .036, 1.03, .53, .012);
  lettering(notice, '秦岭自然保护区', 0, .801, .044, 1.01, .154, '#fff6dc', '#a32418');
  lettering(notice, '严禁穿越鳌太线', 0, .552, .044, .99, .21, '#971f16');
  for (const x of [-.49, .49]) notice.box(0x58574f, x, .401, .045, .018, .018, .01);
  notice.finish();
  for (const [side,from,length] of [[-1.94,6.97,3.77],[2.01,10.8,3.89],[-2,15.6,5.1],[2.37,21.5,11.69]]) {
    for (let i=0;i<length;i+=.48) {
      const v = from+i, y = site.floor(side,v);
      site.batch.place(cube,plaster,0x91826c,side,y+.04,v,.18,.45,.495);
      site.box(0x64635d,side,y+.287,v,.235,.053,.51);
      for (let j=0; j<7; j++) {
        const u = side + Math.sign(side)*(.36+.37*j);
        tuft(site,u,v,.41+site.rand()*.32,j%2 ? 0x65973f : 0x8ca348);
        if (j%3) continue;
        site.beam(0x947858,[u,site.floor(u,v),v],[u-.13,site.floor(u,v)+.83,v+.06],.029);
      }
    }
  }
  tractor(site,1.99,4.26);
  for (const sign of [-1,1]) for (let i=0;i<306;i++) {
    const u = sign*(1.21+site.rand()**2*.94), v=site.rand()*34-1.8;
    if (i%4) tuft(site,u,v,.065+site.rand()**2*.28,i%2 ? 0x89943e : 0x619342);
    else site.rock(bed,rockColor(site.rand),u,site.floor(u,v),v,.09+site.rand()*.19,.099,.146,site.rand());
  }
  site.finish();
}

function station(group,wp) {
  const site = new Site(group,wp,headingAt(wp.s)+Math.PI);
  const office = new Site(group,site.point(0,-4.1),site.group.rotation.y);
  house(office,{ w:5.8,d:2.47,eaves:1.27,rise:.43,paint:0xd7ccb0,tiles:tile,
    bays:5,porch:.7,lit:true,open:true,doorColor:0x305049 });
  endWalls(office,5.8,2.47,.12,1.27,.43,0xd7ccb0);
  office.box(0x5e412b,0,1.021,1.954,1.71,.326,.055);
  lettering(office,'山脚值守站',0,1.021,1.984,1.61,.263,'#f4e4bd','#25473c');
  for (const side of [-1,1]) {
    lantern(office,side*2.49,.845,1.82);
    office.box(0xa22918,side*.267,.514,1.348,.091,.674,.018);
    const x = side*1.94;
    office.box(0x735036,x,.372,1.608,1.09,.056,.232);
    for (const end of [-1,1]) office.box(0x513d2c,x+end*.376,.246,1.608,.075,.258,.193);
  }
  office.finish();
  const annex = facingPath(group,wp,4.26,-1.54);
  house(annex,{ w:3.74,d:1.97,eaves:.95,rise:.28,paint:0xc0b093,tiles:0x696159,doorColor:0x4f6254 });
  annex.finish();
  wires(site,[[3.55,-1.24],[2.68,7.5],[2.12,17.8]]);
  // 46. A worn mill wheel, axle and wooden sweep on a broad stone bed.
  const x=2.21, z=.632, y=site.floor(x,z);
  const base = new THREE.CylinderGeometry(.586,.541,.139,29);
  site.batch.place(base,plaster,0x989083,x,y+.276,z,1,1,1);
  for (let i=0;i<8;i++) {
    const a = i*Math.PI/4;
    site.rock(ashlar,rockColor(site.rand),x+.236*Math.cos(a),y+.04,z+.236*Math.sin(a),.28,.44,.24,a);
  }
  site.batch.place(new THREE.CylinderGeometry(.178,.184,.327,17),plaster,0xb2aa97,x+.253,y+.521,z,.99,1,1,0,0,Math.PI/2);
  site.beam(0x4d3829,[x,y+.318,z],[x,y+.637,z],.043);
  site.beam(0x664b2e,[x-.049,y+.519,z],[x+.873,y+.519,z],.039);
  site.barrier(x,y+.239,z,.924,.534,.914);
  site.shadow(x,z,.98,.84);
  for (let i=0;i<24;i++) {
    const z = i*.268-2.07, x=3.21+.21*Math.sin(z*1.49);
    for (let j=0; j<3; j++) site.rock(bed,rockColor(site.rand),x,site.floor(x,z)-.037+j*.139,z,
      .41,.224,.38,.19*site.rand());
    for (let j=0;j<4;j++) {
      const u=x+.24+.71*site.rand();
      tuft(site,u,z,.67+.62*site.rand(),j%2 ? 0x79964a : 0x9b9843);
    }
    tuft(site,x-.29,z,.47,i%2 ? 0xfbe9c6 : 0xc94a39,true);
  }
  const a = [3.38,1.574,-1.87], b = [3.31,1.49,3.33];
  for (const p of [a,b]) site.beam(0x543b2a,[p[0],site.floor(p[0],p[2])-.21,p[2]],p,.077);
  let prev = a;
  for (let i=1;i<=8;i++) {
    const t=i/8, next=[3.38-.07*t,1.574-.084*t-.69*t*(1-t),-1.87+t*5.2];
    site.beam(bark,prev,next,.016);
    if (i<8) {
      const [u,h,v] = next;
      site.beam(0x9a6721,next,[u,h-.16,v],.012);
      lantern(site,u,h-.181,v);
    }
    prev = next;
  }
  site.box(cedar,-1.87,.29,-.48,.12,1.46,.12);
  site.box(0x62452c,-1.87,.81,-.411,.71,.28,.039);
  lettering(site,'报平安',-1.87,.81,-.387,.63,.22,'#ffefbb','#51402b');
  site.finish();
}

// 09a and 47. Single low course along the waterside path, with a higher
// stone breast wall on the shore where the apron meets the col.
function lakeBanks(group) {
  const shore = new Site(group, { ...LAKE_CENTER, y: LAKE_WATER_Y }, 0);
  const { rand } = shore;
  function course(from, to, setback, size, depth, layers) {
    let a = lakePoint(from, setback);
    for (let angle = from; angle < to; angle += .0032) {
      const b = lakePoint(angle, setback);
      const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz);
      if (length < size) continue;
      const u = (a.x+b.x)*.5 - LAKE_CENTER.x, v = (a.z+b.z)*.5 - LAKE_CENTER.z;
      const y = shore.floor(u,v), tangent = Math.atan2(-dz,dx);
      for (let i = 0; i < layers; i++) {
        const color = layers > 1 ? 0x837c72 : rockColor(rand);
        shore.rock(i ? ashlar : ledge, color, u, y + i*.17, v, length*1.09,
          .24 + rand()*.08, depth*(.81+.42*rand()), tangent, rand()*.13, (rand()-.5)*.17);
      }
      a = b;
    }
  }
  course(-.27, .87, .19, .29, .31, 1);
  course(.91, 1.17, .24, .26, .28, 1);
  course(-.54, -.17, 3.54, .63, .51, 5);
  course(-.46, -.19, 5.41, .76, .46, 3);
  shore.finish();
}

function lakeBuildings(group) {
  lakeBanks(group);
  for (const [i, p] of LAKE_SITES.entries()) {
    const site = new Site(group, { ...p, y: LAKE_WATER_Y + p.rise }, p.yaw);
    const blue = i < 2;
    house(site, { w: p.w-.63, d: p.d-.43, floor: .087, eaves: blue ? .83 : .71,
      rise: blue ? .229 : .34, paint: blue ? 0xe4e3da : 0x88847b,
      tiles: blue ? 0x479acd : tile, metal: blue, bays: i === 0 ? 9 : 3,
      doorColor: 0x314a52, masonry: !blue });
    if (i === 0) {
      for (let k = -3; k <= 3; k++) site.box(0x5780a0, k*1.06, .89, .991, .045, .74, .1);
      for (let k = -1; k <= 1; k++) site.rock(ashlar, 0xb4ada0, 0, -.07*k, p.d*.5+.31+.21*k, 1.12, .082, .31);
    }
    wall(site, 0, -p.d*.5, p.w+.58, .51, .27, 0, -.21, .7);
    site.finish();
  }
}

function highGate(group, wp) {
  // The original rubble gable faces the track, across from two separate
  // blue-roofed wings. The red inscription is on a stone in a low bank.
  const old = facingPath(group, wp, 3.67, 1.36, -.28);
  wall(old, 0, -.81, 2.86, 1.32, .46, 0, -.34, 2.9);
  old.barrier(0,.241,-.81,2.86,1.16,.412);
  for (const side of [-1, 1]) {
    wall(old,side*1.22,.01,1.73,1.33,.42,Math.PI/2,-.32,2.3);
    wall(old,side*.868,.79,1.08,1.36,.44,0,-.29,.68);
    old.barrier(side*1.22,.271,.01,.42,1.17,1.73);
    old.barrier(side*.868,.55,.79,1.08,1.46,.408);
    const yaw = side * -.46;
    old.beam(bark, [side*1.45,.92,.86],[0,1.58,.88],.089);
    for (let row=0; row<5; row++) {
      const x = side*(1.28-.25*row);
      old.rock(ledge,rockColor(old.rand),x,1.093+.114*row,.76,.42,.17,.53,0,.04,yaw);
      if (row < 4) tuft(old,x,.63,.153+old.rand()*.18,0x80734b,false,1.11+row*.115);
    }
  }
  old.rock(ledge,0xb7ae9b,0,1.068,.78,1.06,.178,.51);
  for (let i=0;i<3;i++) wall(old,0,.786,1.77-.51*i,.216,.39,0,1.08+i*.135);
  const plate = -1.27, front = 1.743;
  for (let i=0; i<64; i++) {
    const u = 3.22*(old.rand()-.5);
    const v = front + .21*Math.sin(2*u) + .41*(old.rand()-.5);
    const size = .173+old.rand()*.249;
    old.rock(bed,rockColor(old.rand),u,old.floor(u,v)+.14*old.rand(),v,
      size,size*.81,size*.78,old.rand()*2.4,.32,.08);
  }
  const base = old.floor(plate,front);
  old.rock(joint,0xbcb5aa,plate,base+.413,front,.493,1.146,.339,-.07,.008,.062,true);
  const name = lettering(old,'文公庙',plate-.012,base+.563,front+.178,.294,.759,'#af241c','',true);
  name.rotation.set(.008,-.07,.062);
  old.finish();
  for (const [along, width] of [[-1.95, 3.61], [2.03, 2.84]]) {
    const annex = facingPath(group, wp, -6.61, along);
    house(annex, { w: width, d: 1.87, eaves: .82, rise: .21, paint: 0xe6e8dc, tiles: 0x5182a2,
      metal: true, bays: 3, doorColor: 0x765340 });
    for (const side of [-1,1]) {
      annex.box(0x9b4034,side*width*.5,.532,.935,.052,.851,.052);
      annex.box(0x8c3028,side*width*.5,.527,-.93,.052,.843,.052);
    }
    // A skirt of spilled stones below the lower end of the foundations.
    for (let i = 0; i < 46; i++) {
      const x = -width*.5-.11-annex.rand()**2*.57, z = (annex.rand()-.5)*2.52;
      const scale = .09 + .22*annex.rand();
      const ground = annex.floor(x,z);
      annex.rock(bed,rockColor(annex.rand),x,ground,z,scale,.78*scale,scale,annex.rand(),.19,.13);
    }
    annex.finish();
  }

  // 12:37. The two banks of solar panels follow the slope in front of
  // the first building. Each rail rests on four separately fitted legs.
  const rack = facingPath(group, wp, -3.92, -2.01);
  const pitch = -.54;
  for (const [row, count] of [[-.67, 5], [.62, 4]]) {
    const width = count*.483;
    const level = Math.max(rack.floor(-width/2,row),rack.floor(width/2,row))+.441;
    for (let k = 0; k < count; k++) {
      solarPanel(rack,(k+.5-count/2)*.483,level,row,.47,.593,pitch);
    }
    for (const edge of [-1,1]) {
      const z = row+.143*edge, y = level-.04+.143*edge/Math.tan(pitch);
      rack.beam(0x838687,[-width/2,y,z],[width/2,y,z],.032,.032);
      for (const x of [-.4*width,.4*width]) {
        rack.beam(0x76787a,[x,rack.floor(x,z)-.084,z],[x,y,z],.034,.034);
      }
    }
    rack.barrier(0,level,row,width,.593,.038,0,pitch);
  }
  // The stone revetment in the camera pan divides the panel field from
  // the grassy hollow. Break up the coping over the change in grade.
  for (let i = 0; i < 17; i++) {
    const x = 1.83 + .084*Math.sin(i*.41), z = 1.43-i*.358;
    const y = rack.floor(x,z);
    for (let j = 0; j < 3; j++) {
      const width = .85-j*.18 + .095*rack.rand();
      rack.rock(bed,rockColor(rack.rand),x,y+.139*j,z,width,.263,.463,.32*rack.rand(),.13,rack.rand()*.39);
    }
    rack.barrier(x,y+.074,z,.47,.43,.37);
  }
  for (let i = 0; i < 418; i++) {
    const x = 1.95 + 3.9*rack.rand(), z = 1.43 - 7.83*rack.rand();
    const w = .094 + rack.rand()**2*.297;
    if (i%4 && x > 2.2) {
      tuft(rack,x,z,w,i%3 ? 0x727c35 : 0x626c2b);
    } else {
      rack.rock(bed,rockColor(rack.rand),x,rack.floor(x,z),z,w,.76*w,.91*w,rack.rand()*2,.31,.16);
    }
  }
  rack.finish();

  // The small wind generator stands below the revetment, off the path.
  const mast = facingPath(group, wp, -6.74, -6.18, .18);
  mast.beam(0x716c60,[0,-.16,0],[0,1.42,0],.045,0,true);
  mast.beam(0xa09789,[0,1.42,-.24],[0,1.42,.137],.094);
  for (let i = 0; i < 3; i++) {
    const angle = .096+i*2*Math.PI/3;
    mast.box(0xe7e6db, .237*Math.cos(angle),1.42+.237*Math.sin(angle),.13,.46,.059,.024,0,.26,angle);
  }
  mast.finish();

  // 12:40. A small detached masonry room with a single dark opening and
  // a shallow roof, downhill of the old stone enclosure.
  const shed = facingPath(group, wp, -5.86, -10.43, -.32);
  footings(shed,.98,1.26,.083);
  shed.solids.place(cube,plaster,0xa49e8c,0,.523,0,.891,.932,1.19);
  shed.box(0x5b5449,0,.779,.6,.32,.319,.056);
  shed.box(0x25251f,0,.786,.637,.268,.276,.024);
  shed.box(0xb2a999,0,.607,.646,.391,.043,.129);
  shed.box(0xb1afa7,0,1.003,0,1.06,.081,1.42,0,.086);
  shed.box(0x6a6861,0,1.026,0,1.11,.039,1.47,0,.086);
  shed.finish();
}

// Small stone landings and the uneven descent to the trail. The paths
// break away from the front door before the slope becomes steep.
function courtPath(site,door,start,end) {
  const { rand } = site;
  for (let i=0; i<18; i++) {
    const v = start+(end-start)*i/17, u = door+.31*Math.sin(i*.334);
    for (const side of [-1,1]) {
      const x = u+.176*side+(rand()-.5)*.126, z=v+.055*rand();
      const y = site.floor(x,z);
      site.rock(ledge,rand()<.47 ? 0x8b857b : 0x7e786f,x,y-.102,z,.28+.16*rand(),.247,.34,rand()*.51);
    }
  }
  for (let i=0; i<230; i++) {
    const x = (rand()-.5)*7.61, z = rand()*4.17+.53;
    if (Math.abs(x-door)<.72 || (Math.abs(x)<1.91 && z<1.52)) continue;
    const w = .11+rand()**2*.49;
    if (i%4===0) site.rock(bed,rockColor(rand),x,site.floor(x,z),z,w,.63*w,w*.8,rand());
    else tuft(site,x,z,w*.91,i%5 ? 0x7c923e : 0xb3933e);
  }
}

function mingxing(site) {
  const {rand} = site;
  // 44 and 58. The gable meets a deep break in a slab. The rock above
  // projects out over the wall, while the foot is recessed and in shadow.
  for (let i=-4; i<=5; i++) {
    const x=i*1.31, z=-3.11+.38*Math.sin(i*.83);
    const floor=site.floor(x,z), h=3.57+1.56*Math.cos(i*.68)+rand();
    site.rock(joint,0x918675,x,floor+h*.31,z,2.25,h+1.04,2.42,.16,.035,-.12,true);
    const cap = Math.max(2.11,floor+h*.53);
    site.rock(bed,0xb3a489,x+.317,cap,z+.716,2.71,2.31+rand(),1.97,-.39,.29,.18,true);
    for (let k=0;k<4;k++) {
      const edge = x+rand()-.5;
      site.rock(joint, k%2 ? 0x988970 : 0xb5a793,edge,cap+.23*rand(),z+1.03,
        .33+rand()*.53,1.43+rand()*2.67,1.16+rand()*.41,-.28,.21,-.292,true);
    }
  }
  site.rock(bed,0x7e6d5d,3.13,1.51,-.61,2.39,2.52,2.67,.07,.381,-.11,true);
  site.rock(joint,0x908374,3.21,2.76,-.25,2.33,2.97,2.18,.36,.16,-.17,true);
  for (let i=0;i<26;i++) {
    const x=2.59+1.79*rand(), z=rand()*1.37-.91;
    site.rock(bed,0x918372,x,site.floor(x,z),z,.37+rand()*.671,.49+rand(),.71,rand());
  }
  wall(site,2.86,.56,1.85,.81,.43,.53,-.33,1.67);
  // Rammed-earth lifts and the pairs of small shuttering holes. The door
  // returns into the wall. A tiny, deep opening sits just below the eaves.
  house(site,{w:3.52,d:1.56,eaves:1.02,rise:.46,paint:0xcab193,tiles:tile,
    door:.79,bays:1,open:true,porch:.167});
  const tones=[0xc3a98a,0xceb392,0xc4ad93,0xcab397];
  for (let i=0; i<7; i++) {
    const y = .19+i*.145;
    const colour = tones[i%4];
    for (const [a,b] of [[-1.76,.56],[1.02,1.76]]) {
      site.batch.place(cube,plaster,colour,(a+b)*.5,y,.789,b-a,.146,.084+rand()*.019);
    }
    for (const side of [-1,1]) {
      site.batch.place(cube,plaster,colour,side*1.753,y,0,.081+rand()*.021,.146,1.629);
      for (const z of [-.52,.09,.59]) {
        if (rand()<.68) site.box(0x554036,side*1.806,y+.021,z,.009,.024,.037);
      }
    }
    if (i%2) for (const x of [-1.52,-.831,.22,1.45]) site.box(0x594331,x,y-.037,.844,.031,.026,.016);
  }
  for (const x of [-1.33,-.92,-.03,.41,1.3]) {
    site.beam(0x4f4033,[x,1.036,.72],[x,1.007,1.039+rand()*.11],.043,.057);
  }
  site.box(0x423125,-.352,.68,.856,.231,.213,.051);
  site.box(0xb99e79,-.352,.586,.894,.276,.042,.121);
  site.box(cedar,-.352,.799,.876,.312,.049,.132);
  site.box(bark,.79,.902,.88,.578,.079,.107);
  lettering(site,'明星寺',.79,.915,.94,.382,.108,'#f6f1d2','#304e78');
  courtPath(site,.79,1.014,4.71);
}

function pingan(site) {
  // 45 and 59. Blue sheet roof over a deep porch, old sod on the ridge
  // and side seams, a bundled reed screen against the windward wall.
  house(site,{w:3.77,d:1.9,eaves:1.02,rise:.32,paint:0xab9270,tiles:0x5197af,
    metal:true,porch:.58,masonry:true,open:true});
  for (let i=0;i<149;i++) {
    const x=(site.rand()-.5)*4.02, z=(site.rand()-.5)*.34;
    const y=1.482-Math.abs(z)*.35;
    site.rock(bed,0x767541,x,y,z,.194,.083,.137,site.rand());
    tuft(site,x,z,.09+site.rand()*.179,0xb38e42,false,y);
  }
  // Four runs of blue sheet are held down by narrow strips of sod.
  // Follow the actual pitch and keep the pressed edges below the grass.
  for (const x of [-1.924,-.963,0,.963,1.924]) {
    for(let k=0; k<18; k++) {
      const z = .076+k*.079, y = 1.49-z*.32/.95;
      const u = x+(site.rand()-.5)*.039;
      site.rock(bed,k%3 ? 0x67573b : 0x736137,u,y,z,.086+site.rand()*.073,.071,.126,.16,.303);
      if (site.rand()<.69) tuft(site,u,z,.077+site.rand()*.093,0x9f923e,false,y+.015);
    }
  }
  for (const side of [-1,1]) {
    const x = side*1.69, z = 1.83;
    const foot = [x,site.floor(x,z)-.09,z];
    const fork = [x-.062,.41,z+.026];
    site.beam(bark,foot,fork,.063);
    for (let i=0; i<6; i++) {
      const elbow = [x+(site.rand()-.5)*.37,.71+site.rand()*.28,z+.16*(site.rand()-.5)];
      site.beam(cedar,fork,elbow,.026);
      for (let j=0;j<4;j++) {
        const end = [elbow[0]+(site.rand()-.5)*.36,elbow[1]+.06+site.rand()*.29,elbow[2]+.36*(site.rand()-.5)];
        site.beam(bark,elbow,end,.008+.006*site.rand());
        for (let k=0;k<3;k++) {
          const tip = [end[0]+(site.rand()-.5)*.165,end[1]+site.rand()*.146,end[2]+(site.rand()-.5)*.191];
          site.beam(cedar,end,tip,.006);
          if (j%2) site.batch.place(pebble,timber,k ? 0x877238 : 0x6a5225,...tip,.043,.022,.041,i);
        }
      }
    }
  }
  // Short lengths of coloured cloth hang from a sagging line across the
  // eastern half of the porch, with the other end on the higher bank.
  const line = t => [.41+3.14*t,.867+.64*t-.231*Math.sin(Math.PI*t),1.427+.32*t];
  const anchor = line(1);
  site.beam(cedar,[3.47,site.floor(3.47,1.75)-.07,1.75],anchor,.079);
  for (let i=0;i<7;i++) {
    const tip = [anchor[0]+(site.rand()-.5)*.66,anchor[1]+.19+site.rand()*.68,anchor[2]+(site.rand()-.5)*.51];
    site.beam(bark,anchor,tip,.022);
  }
  for (let k=0;k<15;k++) {
    const p = line(k/15);
    site.beam(0xb19870,p,line((k+1)/15),.013);
    if ([2,4,8,9,11].includes(k)) {
      const colors = [0xbe2920,0xe6721d,0xb9321d,0xd7a337];
      strip(site,p,.093+.138*site.rand(),.267+.31*site.rand(),colors[k%4],.17+site.rand()*.51);
    }
  }
  for (let i=0;i<56;i++) {
    const z=i*.017-.16, x=2.19+.023*site.rand();
    site.beam(i%3 ? 0xb39560 : 0xa78c5a,[x+.119,site.floor(x,z)-.036,z],[x-.21,.92+.06*site.rand(),z],.026);
  }
  for (const y of [.2,.64]) site.beam(0x49321d,[2.357-.34*y,y,-.21],[2.357-.34*y,y,.84],.021);
  site.rock(ashlar,0x918e85,-2.46,.359,1.77,.56,1.12,.189);
  lettering(site,'平安寺',-2.46,.479,1.889,.219,.608,'#8d231b','',true);
  for (const side of [-1,1]) wall(site,side*1.74,2.52,2.38,.487,.309,0,-.355,1.64);
  courtPath(site,0,1.71,5.13);
  for (let i=0;i<209;i++) {
    const x = (i%2 ? 1 : -1)*(.56+site.rand()*2.94), z = 1.83+site.rand()*1.69;
    if (Math.abs(x+2.46)<.44 && z<2.16) continue;
    tuft(site,x,z,.107+site.rand()**2*.29,i%3 ? 0x89923b : 0xad974e);
  }
}

function northernCourts(group,wp) {
  const court = TEMPLE_COURTS[wp.id];
  const site = new Site(group,court,court.rot);
  if (wp.id==='mingxing') mingxing(site);
  else pingan(site);
  site.finish();
}

function grassHut(group) {
  const {x,y,z,hut}=SHELTER;
  const site = new Site(group,{x:x+hut,y,z},2.19);
  const {rand} = site;
  footings(site,2.88,1.67,.07);
  site.barrier(0,.391,-.035,2.72,1.057,1.577,0,.07);
  site.box(0x312619,0,.396,-.035,2.62,.73,1.39);
  // The doorway in the 2012 close view is just right of centre. The
  // untreated poles lean into a beam held between two rubble cheeks.
  const door = .211;
  for (const side of [-1,1]) {
    wall(site,side*1.29,0,1.52,.97,.34,Math.PI/2,-.11,1.1);
    wall(site,side*1.269,.767,.344,.92,.269,0,-.067,.36);
    const count = side<0 ? 23 : 14;
    for (let i=0;i<count;i++) {
      const x = door+side*(.233+.051*i), face = .774+.052*rand();
      const tint = new THREE.Color(i%3 ? 0x897051 : 0x655038).multiplyScalar(.58+.64*rand());
      site.beam(tint,[x,.036,face],[x+(rand()-.28)*.046,.806,face-.037*rand()],.046+.023*rand());
    }
    site.beam(bark,[side*1.127,.022,.83],[side*1.107,.795,.88],.079);
    site.beam(0x61513d,[door+side*.203,.038,.813],[door+side*.219,.824,.787],.061);
    site.shadow(side*.961,.85,.65,.91);
  }
  site.box(0x211d16,door,.382,.689,.44,.702,.086);
  site.beam(bark,[-1.478,.744,.86],[1.46,.771,.88],.087);
  site.beam(0x967552,[door-.22,.075,.804],[door+.22,.075,.804],.069,.113);
  for (let i=0; i<18; i++) {
    const u = door+(rand()-.5)*1.41, v = .994+rand()**2*.57;
    site.rock(ledge,rockColor(rand),u,site.floor(u,v)+.017,v,.15+.37*rand(),.064+.048*rand(),.24,rand());
  }
  site.box(0x544031,0,.829,0,3.08,.169,1.99,0,.07);
  for (let i=0; i<42; i++) {
    const u=(i/41-.5)*3.04;
    site.beam(i%3 ? cedar : bark,[u,.893,-.947],[u-.032,.726,1.01+rand()*.17],.081);
  }
  for (let i=0; i<467; i++) {
    const u=(rand()-.5)*3.15, v=(rand()-.5)*2.13;
    const height = .936-.086*v+.031*Math.sin(4*u+v)+.054*Math.cos(u*1.7-v*1.63);
    const tint = [0xac954c,0xbfa157,0xdfbb6b,0x8b7941][i%4];
    site.rock(bed,i%2 ? 0x645333 : 0x584533,u,height-.057,v,.224,.146,.181,rand());
    const stalks = .122+.221*rand()+.066*Math.sin(u*2.65-v);
    tuft(site,u,v,stalks,tint,false,height);
    if (v>.61) site.beam(tint,[u,height,v],[u+.04,.718+rand()*.13,1.149],.014);
  }
  for (let i=0;i<413;i++) {
    const u=(rand()-.57)*8.1, v=(rand()-.68)*7;
    const ground = site.point(u,v);
    if ((Math.abs(u)<1.47 && v>-.92) || routeDistance(ground.x,ground.z)<.98) continue;
    if (SHELTER.tents.some(([a,b])=>Math.hypot(ground.x-x-a,ground.z-z-b)<1.36)) continue;
    const color = i%4 ? 0x979242 : 0xcfab5e;
    tuft(site,u,v,.14+rand()**1.4*.489,color);
    if (i%5===0) site.rock(bed,rockColor(rand),u,site.floor(u,v),v,.31,.22,.36,rand());
  }
  site.finish();
}

// In the shaded valley the bottom is visible in the shallows. Rapids use
// the local drop and a pair of downstream ripples; the banks stay fixed.
const runningWater = new THREE.MeshStandardMaterial({roughness:.23, side:THREE.DoubleSide});
runningWater.onBeforeCompile = shader => {
  groundLight(shader);
  shader.vertexShader = 'attribute vec3 current; varying vec3 vFlow;\n' + shader.vertexShader
    .replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vFlow = current;
    `);
  shader.fragmentShader = 'varying vec3 vFlow;\n' + shader.fragmentShader
    .replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 q = vFlow.xy;
      float time = uCloudTime*(.72+.64*uRain);
      vec4 bed = texture2D(uField,vAlpine.xz*.59);
      vec4 ripple = texture2D(uField,vec2(q.x-.83*time,q.y)*vec2(.51,1.28));
      vec4 eddy = texture2D(uField,vec2(q.x-1.19*time,q.y)*vec2(1.53,.94)+.26*ripple.rg);
      float shoal = smoothstep(.39,1.,abs(q.y)+.45*(bed.r-.49));
      float surge = .44*ripple.r+.56*eddy.g;
      float froth = smoothstep(.54,.81,surge+.18*vFlow.z+.06*shoal);
      vec3 bottom = mix(vec3(.038,.096,.106),vec3(.186,.24,.176),shoal);
      vec3 flow = bottom*(.33+bed.g*1.08+surge*.29);
      flow += vec3(.089,.132,.164)*smoothstep(.39,.72,ripple.g+.24*eddy.g-.12);
      diffuseColor.rgb = mix(flow,vec3(.91,.94,.93),froth*(.37+.63*vFlow.z));
    `).replace('#include <normal_fragment_begin>',`
      #include <normal_fragment_begin>
      normal = normalize(normal+mat3(viewMatrix)*vec3(.44*(eddy.g-.52),0.,.62*(ripple.r-.5)));
    `);
};

function channel(site, feeder) {
  const {rand} = site;
  const pos = [], current = [], indices = [];
  const steps = feeder ? 112 : 194, columns = 12;
  const start = feeder ? -13.32 : -16, end = feeder ? -1.16 : 16;
  for (let i=0; i<=steps; i++) {
    const along = start+(end-start)*i/steps;
    const {width,center,y} = streamSection(along,feeder);
    const slope = (streamSection(along-.16,feeder).y - streamSection(along+.16,feeder).y)/.32;
    const rapids = THREE.MathUtils.smoothstep(slope,.041,.24);
    for (let j=0; j<=columns; j++) {
      const t = j/columns*2-1;
      const shift = t*(width+(feeder ? .19 : .72));
      const x = feeder ? center+shift : along, z = feeder ? along : center+shift;
      const submerge = Math.max(0,Math.abs(shift)-width)*.28;
      const foam = .021*Math.sin(12*along + 8*shift) + .017*Math.sin(21*shift-17*along);
      const level = y-BRIDGE.y + foam*rapids - submerge;
      pos.push(x,level,z);
      current.push(along,shift/width,rapids);
      const k = i*(columns+1)+j;
      if (!i || !j) continue;
      const a = k-columns-2, b = a+1, c = k-1;
      if (feeder) indices.push(a,c,b, b,c,k);
      else indices.push(a,b,c, b,k,c);
    }
    // A mixed bank of worn boulders, rounded cobbles and flat grus. At
    // the bends a submerged tongue of smaller pebbles crosses the current.
    for (const side of [-1,1]) for (let j=0; j<(feeder ? 2 : 5); j++) {
      const t = along + (rand()-.5)*.31;
      const bar = Math.cos(.89*t+side)>.44;
      const reach = feeder ? .59 : 1.83;
      const slip = side*(width + reach*(rand()**1.44 - (bar ? .43 : .12)));
      const u = feeder ? center+slip : t, v = feeder ? t : center+slip;
      const p = site.point(u,v), ground = terrainHeightAt(p.x,p.z)-BRIDGE.y;
      const size = feeder ? .053+rand()**2*.22 : .081+rand()**2.4*(j ? .64 : 1.39);
      const exposed = Math.abs(slip)>width;
      const color = new THREE.Color(rockColor(rand)).multiplyScalar(exposed ? .55+rand()*.53 : .24+rand()*.29);
      if (exposed && rand()<.25) color.multiply(new THREE.Color(0xaeb96a));
      const shape = j%3 ? pebble : bed[Math.floor(rand()*bed.length)];
      site.batch.place(shape,gravel,color,u,ground+size*.137,v,size,size*(.34+.51*rand()),size*.84,
        rand()*6.28,rand()*.44-.22,rand()*.38-.19);
      site.shadow(u,v,size*.69,.89);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('current',new THREE.Float32BufferAttribute(current,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo,runningWater);
  mesh.receiveShadow = true;
  site.group.add(mesh);
}

function bridge(group) {
  const { angle, length, width } = BRIDGE;
  const site = new Site(group, BRIDGE, angle);
  const { rand } = site;
  // Continuous stringers carry the deck at both abutments and two bents.
  for (const side of [-1, 1]) {
    const u = (width/2-.14)*side;
    site.barrier(u,.167,0,.099,.692,length-.11);
    for (const v of [-8.65, -3.72, 3.72, 8.65]) {
      const foot = site.point(u, v);
      const depth = Math.max(.6, BRIDGE.y - terrainHeightAt(foot.x, foot.z) + .33);
      site.box(0x514238, u, -depth*.5, v, .26, depth, .26);
      for (const end of [-1, 1]) site.beam(bark, [u, -depth*.75, v], [u, -.18, v+end*1.2], .113, .12);
    }
    for (const r of [.85, .28]) site.box(cedar, u*r, -.181, 0, .29, .27, length);
    for (let i = 0; i <= 16; i++) {
      const z = (i/16-.5)*(length-.28);
      site.box(0x62402b, u, .142, z, .106, .77, .106);
      site.box(0x85807a, u, .539, z, .127, .034, .127);
    }
    for (const y of [.22,.465]) site.box(cedar, u, y, 0, .073, .074, length-.11);
  }
  const deck = new THREE.MeshStandardMaterial({roughness:.87});
  deck.onBeforeCompile = shader => {
    groundLight(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 p = vAlpine.xz-vec2(${BRIDGE.x},${BRIDGE.z});
      vec2 board = mat2(${Math.cos(angle)},${Math.sin(angle)},${-Math.sin(angle)},${Math.cos(angle)})*p;
      vec4 fibres = texture2D(uField,board*vec2(.74,7.95));
      float grain = texture2D(uField,board*vec2(1.19,13.4)+.32*fibres.rg).g;
      float wear = smoothstep(.23,.65,fibres.r-.21*fibres.b)*(1.-smoothstep(.65,2.1,abs(board.x)));
      diffuseColor.rgb *= (.59+.69*grain+.23*fibres.r)*(1.+wear*.19);
    `);
  };
  for (let i = 0; i < 124; i++) {
    const z = ((i+.5)/124-.5)*length;
    const tint = new THREE.Color(0x8d7052).multiplyScalar(.59+rand()*.61);
    site.batch.place(cube,deck,tint,0,-.046,z,width-.042*rand(),.092,length/124-.007);
    for (const side of [-1,1]) {
      site.batch.place(pole,timber,0x443b30,side*1.94,.001,z,.033,.007,.033);
    }
  }
  channel(site,false);
  channel(site,true);
  // Sparse, broken upper banks. Keep plants off the bridge deck and leave
  // room for the joining tributary on the left side of the approach.
  for (let i=0; i<1250; i++) {
    const u = (rand()<.5 ? 1 : -1)*(2.64+rand()*13.83);
    const {center,width} = streamSection(u);
    const v = center + (i%2 ? 1 : -1)*(width+.91+rand()**1.71*6.62);
    if (v<-.76 && Math.abs(u-streamSection(v,true).center)<.46) continue;
    const size = .137+rand()**2*.51;
    tuft(site,u,v,size,[0xb19c46,0x809738,0x67873a,0x92a768][i%4]);
    if (i%4) continue;
    const w = rand()**2*1.28+.14;
    site.rock(ledge,i%3 ? 0x625f53 : 0x787a4d,u,site.floor(u,v),v,w,w*.63,w*.92,
      .34+rand()*.85,.21,-.16);
  }
  for (let i=0; i<63; i++) {
    const u = (i%2 ? -1 : 1)*(6.8+rand()*11), v = 2.86+rand()*4.2;
    const w = .59+rand()*1.97;
    site.rock(bed,i%3 ? 0x77766c : 0x69694c,u,site.floor(u,v),v,w,w*(.4+rand()*.67),w*.73,
      .44+rand()*.36,.19,-.23);
  }
  site.finish();
}

// The stair profile and its retaining lips are taken from the shared
// terrain. A short tuft of arching leaves reads both from above and below.
function cropLeaves() {
  const pos = [], colors = [];
  for (let i=0; i<6; i++) {
    const a = i*2.49, c = Math.cos(a), s = Math.sin(a);
    const reach = .38+.077*i;
    const left = [.38*reach*c-.101*s,.671,.38*reach*s+.101*c];
    const right = [.38*reach*c+.101*s,.727,.38*reach*s-.101*c];
    pos.push(0,0,0,...left,...right,...right,...left,reach*c,1.11-.097*i,reach*s);
    colors.push(.14,.16,.1,.79,.83,.46,.86,.84,.43,.86,.84,.43,.79,.83,.46,1,1,.84);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  return geo;
}

function terraces(group,wp) {
  const site = new Site(group,wp);
  const { rand } = site;
  const { count,width,edge } = FIELD;
  const leaves = cropLeaves(), crops = new Batches();
  const plant = new THREE.MeshStandardMaterial({vertexColors:true,roughness:.961,side:THREE.DoubleSide});
  plant.onBeforeCompile = groundLight;
  const palette = [0x7c9b32,0xbe902b,0x689039,0x97a443,0xc0a740,0x6a8e35];
  for (const side of [-1,1]) for (let row=0;row<count;row++) {
    const from = -14+rand()*2.9, end = 20.7-rand()*3.84;
    const split = 2.7+6.31*Math.sin(row*1.74+side);
    const tread = v => edge(side,v) + row*width;
    for (let v=from;v<end;v+=.34) {
      const u = side*tread(v);
      const apron = u-side*.42;
      const top = site.floor(u,v), y = site.floor(apron,v);
      if (Math.sin(v*.58+row*1.62)+.47*rand()>.12 && y<top) {
        const height = Math.min(.51,top-y+.112);
        site.rock(ledge,rand()<.52 ? 0x746c52 : 0x6c694f,apron,Math.min(top,y+.24)-height*.47,v,
          .46,height,.47,rand()*.28,0,-side*.12);
      }
      if (rand()<.67) tuft(site,apron-side*.167,v,.19+rand()*.34,0x87994e);
      if (Math.abs(v-split)<.52) continue;
      const index = (row+(v>split ? 2 : 0)+(side>0 ? 1 : 0))%palette.length;
      for (let j=0;j<7;j++) {
        const x = u + side*(.37+.445*j) + .09*(rand()-.5);
        if (rand()<.062) continue;
        const a = v+.064*rand();
        const color = new THREE.Color(palette[index]).multiplyScalar(.76+rand()*.47);
        const h = (.21+.27*rand())*(index%3===1 ? 1.18 : .81);
        crops.place(leaves,plant,color,x,site.floor(x,a)-.031,a,.31,h,.31,rand()*6.28);
      }
    }
    for (const v of [from-.32,split,end+.18]) {
      for (let i=0;i<15;i++) {
        const u = side*(tread(v)+.23*i), height = site.floor(u,v);
        site.rock(ledge,0x86694f,u,height-.035,v,.295,.154,.38,.062*rand());
      }
    }
  }
  crops.finish(site.group,{shadows:false});
  // Gravel margins and fence posts bordering the old farm track.
  for (const side of [-1,1]) {
    let last;
    for (let i=0;i<=23;i++) {
      const v = i*1.44-13.6, u = side*(edge(side,v)-2.057);
      const y = site.floor(u,v);
      const point = [u+rand()*.12,y+.51,v];
      site.beam(0x80613e,[u,y-.12,v],point,.065);
      if (last && i%9!==0) site.beam(0x685033,last,point,.048);
      last = point;
    }
    for (let i=0;i<630;i++) {
      const v = (rand()-.5)*46, u = side*(1.64+rand()*5.08);
      const p = site.point(u,v);
      if (routeDistance(p.x,p.z)<.88) continue;
      const size = .11+rand()**2*.47;
      tuft(site,u,v,size,rand()<.76 ? 0x749037 : 0xb59042);
      if (i%5===0) site.rock(bed,rockColor(rand),u,site.floor(u,v),v,size,.15,size*.81,rand()*6.28);
    }
  }
  site.finish();
}

export const settlements = {
  village, highGate, mingxing: northernCourts, forest: northernCourts,
  shelter: grassHut, lake: lakeBuildings, brook: bridge, fields: terraces, exit: station,
};
