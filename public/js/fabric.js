import { mergeGeometries } from '/vendor/BufferGeometryUtils.js';
// 帐篷共用的拼色外帐。用经纬 UV 沿着穹顶铺设门帘、缝线和反光带。
import * as THREE from 'three';

function rainfly() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const shade = ctx.createLinearGradient(0,0,0,256);
  shade.addColorStop(0, '#ffffff');
  shade.addColorStop(.8, '#d2d2d2');
  shade.addColorStop(1, '#676767');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,512,256);
  for (const x of [128,384]) {
    ctx.strokeStyle = '#2c2c2c'; ctx.lineWidth = 4;
    ctx.fillStyle = '#595959';
    ctx.beginPath();
    ctx.moveTo(x-46,256);
    ctx.bezierCurveTo(x-56,52,x+56,52,x+46,256);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#303030'; ctx.fillRect(x-1,93,2,163);
    for (const s of [-1,1]) {
      ctx.fillStyle = '#585858'; ctx.fillRect(x+s*64-2,0,4,256);
      ctx.fillStyle = '#fff'; ctx.fillRect(x+s*64-4,180,8,16);
    }
  }
  ctx.fillStyle = '#353535'; ctx.fillRect(0,223,512,33);
  ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0,220,512,3);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

const fly = rainfly();
export function tentFabric(color, glow = 0) {
  return new THREE.MeshStandardMaterial({
    color, map: fly, roughness: .91, side: THREE.DoubleSide,
    emissive: 0xff8223, emissiveMap: fly, emissiveIntensity: glow
  });
}

// 四片裁片从矩形帐底收向交叉杆顶。沿对角线绷紧，在相邻杆之间留出布面垂度。
// 帐体与附件分别合成一份网格，场景营地和玩家扎营共享模板。
const tentShapes = new Map();
const trimMat = new THREE.MeshStandardMaterial({
  vertexColors: true, side: THREE.DoubleSide, roughness: .68, metalness: .12,
});

function makeTentShape(alpine) {
  const panels = [], trim = [];
  const height = alpine ? 1.52 : 1.38;
  const width = alpine ? 1.25 : 1.16;
  const depth = alpine ? 1.54 : 1.49;
  const graphite = 0x222a32, alloy = 0xb5bdbd, amber = 0xffac42;
  const V = (x,y,z) => new THREE.Vector3(x,y,z);
  function add(batch, geometry, paint) {
    const pos = geometry.attributes.position;
    const colors = new Float32Array(pos.count*3);
    for (let i=0; i<pos.count; ++i) {
      const color = typeof paint === 'function' ? paint(i) : paint;
      new THREE.Color(color).toArray(colors, i*3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors,3));
    batch.push(geometry);
  }
  function patch(batch, cols, rows, point, color) {
    const geo = new THREE.PlaneGeometry(1,1,cols,rows);
    const pos = geo.attributes.position;
    const uv = i => [(i%(cols+1))/cols*2-1, Math.floor(i/(cols+1))/rows];
    for (let i=0; i<pos.count; i++) {
      const p = point(...uv(i));
      pos.setXYZ(i,p.x,p.y,p.z);
    }
    geo.computeVertexNormals();
    add(batch, geo, i => color(...uv(i)));
  }
  function cord(points,radius,paint) {
    const curve = new THREE.CatmullRomCurve3(points);
    add(trim, new THREE.TubeGeometry(curve, points.length-1, radius, 6, false), paint);
  }
  const path = (n, fn) => Array.from({length:n+1}, (_,i)=>fn(i/n));
  function shell(face,u,v) {
    const a = v*Math.PI/2;
    const edge = Math.cos(a);
    const tension = (1-u*u)*edge;
    const fold = .016*Math.sin(14*u+9*v)*Math.exp(-5*v)*(1-u*u);
    const radius = edge - tension*(.055 + .074*Math.sin(2*a)) + fold;
    const x = face%2 ? radius : edge*u;
    const z = face%2 ? edge*u : radius;
    const side = face < 2 ? 1 : -1;
    return V(side*width*x, .012+height*Math.sin(a)-.105*tension*Math.sin(2*a), side*depth*z);
  }
  for (let f=0; f<4; f++) {
    const shade = (u,v) => new THREE.Color(0xffffff).multiplyScalar(
      (.74+.21*v+.06*Math.cos(6*u+v*3))*(Math.abs(u)>.88?.6:1));
    patch(panels,18,15,(u,v)=>shell(f,u,.08+.92*v),shade);
    patch(trim,18,2,(u,v)=>shell(f,u,.08*v),()=>graphite);
    cord(path(18,t=>shell(f,t*2-1,.08)),.012,graphite);
  }
  for (const side of [-1,1]) {
    const arc = t => {
      const a = t*Math.PI;
      return V((width+.012)*Math.cos(a),.01+(height+.036)*Math.sin(a),side*(depth+.012)*Math.cos(a));
    };
    cord(path(32,arc),.023,graphite);
    for (const t of [.12,.29,.71,.88]) {
      cord(path(3,u=>arc(t+.016*u)),.029,alloy);
    }
    for (const t of [.22,.78]) {
      const p = arc(t), stake = V(p.x*1.72,.018,p.z*1.62);
      cord([p,p.clone().lerp(stake,.5).add(V(0,-.032,0)),stake],.007,amber);
      cord([stake,stake.clone().add(V(-.026,.104,.025))],.018,alloy);
    }
  }
  // 门厅向外拉至单独的地钉，门帘与两侧翼片都由同一条拱形边线裁出。
  function door(u,v) {
    const a = v*Math.PI/2;
    return V(u*.69*Math.cos(a),.045+height*.75*Math.sin(a),
      depth*(.69 + .60*(1-v)**1.22 - .24*Math.abs(u)*Math.cos(a)));
  }
  patch(panels,20,16,door,(u,v)=>Math.abs(u)<.8 ? 0xc4c6bf : 0x898d91);
  for (const side of [-1,1]) {
    patch(panels,6,16,(u,v)=>door(side,v).lerp(shell(0,side,.54*v),(u+1)/2),()=>0xabaead);
    cord(path(16,t=>door(side,t)),.019,graphite);
    cord(path(12,t=>door(side*t,0)),.027,graphite);
    cord(path(3,t=>door(side,.12+t*.047)),.024,alloy);
  }
  cord(path(16,v=>door(0,v)),.014,graphite);
  const pull = door(0,.29);
  cord([pull,pull.clone().add(V(.02,-.059,.054)),pull.clone().add(V(.046,-.013,.028))],.012,amber);
  // 两侧挑起的小通风帽。
  for (const f of [1,3]) {
    const vent = (u,v) => {
      const p = shell(f,u*.52,.49+.23*v);
      p.x += (f===1?1:-1)*.19*(1-u*u)*(1-v);
      return p;
    };
    patch(panels,10,5,vent,()=>0xeeeeee);
    patch(trim,10,1,(u,v)=>vent(u,0).lerp(shell(f,u*.52,.49),v),()=>graphite);
    cord(path(12,t=>vent(2*t-1,0)),.014,graphite);
  }
  return [mergeGeometries(panels),mergeGeometries(trim)];
}

export function buildTrailTent(color, glow=0, alpine=false) {
  if (!tentShapes.has(alpine)) tentShapes.set(alpine,makeTentShape(alpine));
  const [cloth, trim] = tentShapes.get(alpine);
  const group = new THREE.Group();
  const domeMat = new THREE.MeshStandardMaterial({
    color, vertexColors:true, side:THREE.DoubleSide, roughness:.86,
    emissive:0xff8223, emissiveIntensity:glow,
  });
  const fly = new THREE.Mesh(cloth,domeMat);
  const frame = new THREE.Mesh(trim,trimMat);
  fly.castShadow = frame.castShadow = true;
  fly.receiveShadow = frame.receiveShadow = true;
  fly.userData.sharedTentGeometry = frame.userData.sharedTentGeometry = true;
  group.add(fly,frame);
  group.userData.domeMat = domeMat;
  return group;
}
