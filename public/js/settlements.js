// Valley architecture. Feature positions use the trail tangent as a local
// frame. Each site shares a small number of instanced draws, including at night.
import * as THREE from 'three';
import { byId, headingAt } from '/shared/mountain.js';
import { BRIDGE, terrainHeightAt, heightAt } from '/shared/height.js';

const plank = 0x815437, beam = 0x4c342a, stone = 0x706863, tile = 0x39454c;
const clay = 0xa84228, brass = 0xdc993c, white = 0xe2d4ba;
const boxGeo=new THREE.BoxGeometry(),roundGeo=new THREE.CylinderGeometry(.5,.5,1,10);
const lanternGeo=new THREE.SphereGeometry(.5,24,12);
const shape=new THREE.Shape();
shape.moveTo(-.5,0);shape.lineTo(.5,0);shape.lineTo(0,1);shape.closePath();
const gableGeo=new THREE.ExtrudeGeometry(shape,{depth:1,bevelEnabled:false});
gableGeo.translate(0,0,-.5);
const walls=new THREE.MeshStandardMaterial({roughness:.92});
walls.onBeforeCompile = shader=>{
  shader.vertexShader='varying vec3 housePos;\n'+shader.vertexShader.replace('#include <project_vertex>',`
    #include <project_vertex>
    housePos=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
  `);
  shader.fragmentShader='varying vec3 housePos;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    vec3 grain=fract(floor(housePos*vec3(14.,76.,14.))*.1031);
    grain+=dot(grain,grain.yzx+33.33);
    diffuseColor.rgb*=.865+.24*fract((grain.x+grain.y)*grain.z);
  `);
};
const glass=new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false});
const hidden = new THREE.MeshBasicMaterial({visible:false});
// The paper and the pools of light have constant cost per visible village.
// No per-lantern point lights or depth texture copies on integrated GPUs.
function lanternPaper() {
  const c=document.createElement('canvas'); c.width=384; c.height=128;
  const ctx=c.getContext('2d'), ink=ctx.createLinearGradient(0,0,0,128);
  for (const [k,hex] of [[0,'#591509'],[.24,'#e93412'],[.53,'#ffac45'],[.76,'#f4410c'],[1,'#650818']])
    ink.addColorStop(k,hex);
  ctx.fillStyle=ink;ctx.fillRect(0,0,384,128);
  for (let i=0;i<24;i++) {
    ctx.fillStyle='#6f110f96';ctx.fillRect(i*16,0,2,128);
    ctx.fillStyle='#ffd06c70';ctx.fillRect(i*16+2,0,1,128);
  }
  for(const y of [21,26,100,105]) {
    ctx.fillStyle='#ffbf53';ctx.fillRect(0,y,384,2);
  }
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({map,toneMapped:false});
}
const paper=lanternPaper();
const glow=new THREE.ShaderMaterial({
  uniforms:{night:{value:0}},
  transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
  vertexShader:`
    attribute float radius;
    varying vec2 v;
    varying float shine;
    void main(){
      vec4 center=modelViewMatrix*vec4(position,1.);
      v=uv;
      shine=(1.-smoothstep(28.,125.,-center.z))*(radius>0.?1.:.52);
      if (radius>0.) center.xy+=radius*v;
      gl_Position=projectionMatrix*center;
    }`,
  fragmentShader:`
    varying vec2 v;
    varying float shine;
    uniform float night;
    void main(){
      float k=max(0.,1.-length(v));
      gl_FragColor=vec4(1.,.51,.18,k*k*shine*night);
    }`
});
glow.forceSinglePass=true;
const waterTime={value:0};
export function lightSettlements(night,time) {
  waterTime.value=time;
  glow.uniforms.night.value=.035+.59*night;
  glass.color.setScalar(.62+.38*night);
  paper.color.setScalar(.73+.27*night);
}
function lanternLight(group,world,ground) {
  const coords=[], uv=[], radii=[], indices=[];
  function disc(u,v,h,r,segments){
    const base=radii.length, n=segments+1;
    for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
      const a=2*i/segments-1,b=2*j/segments-1;
      const x=h==null?u+r*a:u,z=h==null?v+r*b:v;
      const [wx,wz]=world(x,z);
      coords.push(wx,h??(ground(x,z)+.048),wz);
      uv.push(a,b);
      radii.push(h==null?0:r);
      const k=base+j*n+i;
      if(i*j)indices.push(k-n-1,k-n,k,k-n-1,k,k-1);
    }
  }
  function finish(){
    if(!radii.length)return;
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setAttribute('radius',new THREE.Float32BufferAttribute(radii,1));
    geo.setIndex(indices);
    group.add(new THREE.Mesh(geo,glow));
  }
  return {disc,finish};
}

function site(root,wp,angle=headingAt(wp.s)) {
  const {x,z}=wp, s=Math.sin(angle), c=Math.cos(angle);
  const g=new THREE.Group();
  g.name=wp.name;
  g.userData.drawRadius=wp.id==='exit'?720:wp.kind==='start'?450:290;
  g.userData.center=new THREE.Vector3(x,heightAt(x,z),z);
  root.add(g);
  const buckets=new Map();
  const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),scale=new THREE.Vector3(),p=new THREE.Vector3(),e=new THREE.Euler();
  const world=(u,v)=>[x+c*u+s*v,z-s*u+c*v];
  const ground=(u,v)=>terrainHeightAt(...world(u,v));
  const light=lanternLight(g,world,ground);
  function put(geo,mat,u,y,v,w,h,d,color,yaw=0,rx=0,rz=0) {
    let bucket=buckets.get(geo.uuid+mat.uuid);
    if (!bucket) {bucket={geo,mat,items:[]}; buckets.set(geo.uuid+mat.uuid,bucket);}
    p.set(x+c*u+s*v,y,z-s*u+c*v);
    q.setFromEuler(e.set(rx,angle+yaw,rz,'YXZ'));
    matrix.compose(p,q,scale.set(w,h,d));
    bucket.items.push([matrix.clone(), color]);
  }
  function box(u,y,v,w,h,d,color,yaw=0,rx=0,rz=0,lit=false) {
    put(boxGeo,lit?glass:walls,u,y,v,w,h,d,color,yaw,rx,rz);
  }
  function solid(u,y,v,w,h,d,yaw=0) {
    const mesh=new THREE.Mesh(boxGeo,hidden);
    mesh.position.set(x+c*u+s*v,y,z-s*u+c*v);mesh.rotation.y=angle+yaw;
    mesh.scale.set(w,h,d);mesh.userData.solidRock=true;mesh.visible=false;
    g.add(mesh);
  }
  function post(u,base,v,h,r,color=beam) {
    put(roundGeo,walls,u,base+h*.5,v,r,h,r,color);
  }
  function sign(u,y,v,w,h,title,sub='',yaw=Math.PI,bg='#293f40') {
    const canvas=document.createElement('canvas');
    canvas.width=768;canvas.height=Math.round(768*h/w);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=bg;ctx.fillRect(0,0,768,canvas.height);
    ctx.strokeStyle='#ebc586';ctx.lineWidth=4;ctx.strokeRect(11,11,746,canvas.height-22);
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#ffdfa7';
    const size=Math.min(610/title.length,canvas.height*(sub?.39:.62));
    ctx.font='bold '+size+'px "Songti SC", "STSong", "SimSun", serif';
    ctx.fillText(title,384,canvas.height*(sub?.38:.52),695);
    if(sub) {
      ctx.font='500 '+(size*.47)+'px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle='#ffedcd';ctx.fillText(sub,384,canvas.height*.76,692);
    }
    const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;
    const plane=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:tex,toneMapped:false}));
    plane.rotation.y=angle+yaw;plane.position.set(x+c*u+s*v,y,z-s*u+c*v);
    g.add(plane);
  }
  function lantern(u,y,v) {
    post(u,y,v,.53,.027);
    put(lanternGeo,paper,u,y,v,.47,.5,.47,0xffffff);
    for(const k of [-1,1])put(roundGeo,walls,u,y+k*.211,v,.26,.057,.26,brass);
    post(u,y-.34,v,.13,.046,brass);
    for(const i of [-1,0,1])post(u+.028*i,y-.59+.021*i,v,.27,.026,i?0xb82511:brass);
    light.disc(u,v,y,1.14,1);
    light.disc(u,v,null,3.95,8);
  }
  function house(u,v,yaw,w=8,d=5,h=3.3,tint=white,notice='') {
    const base=ground(u,v), cs=Math.cos(yaw),sn=Math.sin(yaw);
    const a=(i,j)=>[u+cs*i+sn*j,v-sn*i+cs*j];
    function block(i,y,j,W,H,D,color,tilt=0,lit=false) {
      const [U,V]=a(i,j);
      box(U,y+base,V,W,H,D,color,yaw,tilt,0,lit);
    }
    const z0=d*.5;
    // Stepped masonry plinth and lime-plastered façade.
    block(0,-.53,0,w+.42,2,d+.42,0x5c5953);
    block(0,h*.5+.27,0,w,h-.4,d,tint);
    block(0,.5,0,w+.13,.17,d+.16,stone);
    for(const i of [-.5,.5]){
      block(i*w,1.75,0,.13,3,d+.06,beam);
      for(const j of [-.5,.5])block(i*w,h/2,j*d,.22,h,.22,beam);
    }
    block(0,h-.11,0,w+.36,.27,d+.34,beam);
    const rise=1.47,run=z0+.84,pitch=Math.atan2(rise,run),len=Math.hypot(rise,run);
    put(gableGeo,walls,u,base+h-.05,v,d,1.24,w,tint,yaw+Math.PI/2);
    // Separate tile runs, ridge caps, eave ends and exposed rafters.
    for(const k of [-1,1]) {
      block(0,h+.62,k*run*.5,w+1.20,.17,len+.06,tile,k*pitch);
      block(0,h-.18,k*run,w+1.27,.17,.15,0x2e3539);
      for(let i=-w*.5-.52;i<w*.5+.61;i+=.27)
        block(i,h+.731,k*run*.5,.054,.068,len+.08,0x596067,k*pitch);
      for(let i=-w*.5-.26;i<=w*.5+.35;i+=.55)
        block(i,h+.42,k*run*.5,.092,.085,len,plank,k*pitch);
    }
    block(0,h+1.43,0,w+1.45,.23,.32,0x303b40);
    for(const k of [-1,1])block(k*(w*.5+.61),h+1.59,0,.22,.2,.36,tile);
    block(-w*.31,h+1.26,-1,.62,1.5,.69,0x86776b);
    block(-w*.31,h+2.06,-1,.78,.19,.81,0x55473d);
    // Door and lintel framed by red festival paper.
    block(0,1.37,z0+.05,1.39,2.19,.13,beam);
    for(let i=-3;i<4;i++)block(i*.181,1.36,z0+.127,.169,2.06,.055,i%2?0x724030:0x663928);
    for(const k of [-1,1]) {
      block(k*.81,1.42,z0+.086,.145,2,.04,clay);
      block(k*.13,1.31,z0+.19,.065,.1,.07,brass);
      const px=k*w*.294;
      block(px,1.69,z0+.072,1.73,1.59,.127,beam);
      block(px,1.69,z0+.142,1.54,1.39,.036,notice?0xffbf58:0xe69343,0,true);
      for(let j=-2;j<=2;j++)block(px+j*.285,1.69,z0+.176,.047,1.4,.056,beam);
      for(const t of [-.36,.16,.39])block(px,1.69+t,z0+.182,1.56,.048,.06,beam);
      block(px,.91,z0+.12,1.95,.115,.38,stone);
      const [A,B]=a(k*1.33,z0+.54); lantern(A,base+h-.75,B);
    }
    block(0,.19,z0+.65,1.92,.24,.84,stone);
    block(0,.08,z0+1.18,2.16,.21,.36,stone);
    if (notice) {
      const [A,B]=a(0,z0+.32);
      sign(A,base+h-.46,B,3.03,.69,notice,'',yaw,'#522e22');
    } else block(0,2.62,z0+.12,1.67,.155,.074,clay);
    solid(u,base+1.5,v,w,3.76,d,yaw);
  }
  function fence(u,v,n,step=2.3) {
    for(let i=0;i<=n;i++) {
      const t=v+i*step,y=ground(u,t);
      box(u,y+.4,t,.16,1.18,.16,plank);
      if(i===n) break;
      const slope=(ground(u,t+step)-y)/step;
      for(const k of [.35,.72])box(u,y+k+step*slope*.5,t+step*.5,.08,.105,step*Math.hypot(slope,1),beam,0,-Math.atan(slope));
    }
  }
  function finish() {
    light.finish();
    const color=new THREE.Color();
    for (const {geo,mat,items} of buckets.values()) {
      const mesh=new THREE.InstancedMesh(geo,mat,items.length);
      items.forEach(([mat4,hex],i)=>{mesh.setMatrixAt(i,mat4);mesh.setColorAt(i,color.set(hex));});
      mesh.castShadow=mat===walls;
      mesh.receiveShadow=mesh.castShadow;
      g.add(mesh);
    }
  }
  return {g,world,put,box,ground,post,sign,house,lantern,fence,solid,finish};
}

function gate(a,v,word) {
  const {box,ground,post,sign,lantern,solid}=a;
  const base=ground(0,v);
  for(const k of [-1,1]) {
    const u=k*3.12;
    post(u,base-.3,v,5.7,.36,0x683d29);
    box(u,base+.23,v,.61,.88,.65,stone);
    box(u,base+4.78,v,.58,.46,.74,beam);
    box(u,base+5.08,v,1.6,.13,1.27,plank);
    box(u,base+4.45,v,.15,1.84,.17,plank,0,0,-k*.76);
    lantern(k*2.42,base+3.75,v-.33);
    solid(u,base+2.1,v,.54,4.8,.54);
    box(0,base+5.28,v+k*.52,8.62,.17,1.24,tile,0,.39*k);
    for(let j=0;j<39;j++)box(-4.18+j*.22,base+5.405,v+k*.52,.08,.096,1.26,0x586269,0,.39*k);
  }
  box(0,base+5.59,v,8.75,.165,.23,beam);
  box(0,base+4.72,v,8.07,.28,.39,beam);
  box(0,base+4.28,v,7.57,.18,.28,plank);
  box(0,base+4.3,v-.18,3.21,1.18,.2,beam);
  sign(0,base+4.3,v-.3,3.05,1.04,word,'',Math.PI,'#49271e');
}
function village(root) {
  const a=site(root,byId.village);
  const {box,house,ground,fence,post,sign}=a;
  for(const [side,dist,yaw,w,d,h,color] of [
    [-10,14,1.76,10,5.7,3.6,0xdbceaf],[11,17,-1.74,8,5.3,3.45,white],
    [-12,28,1.62,9,6,3.37,0xbbab90],[13,31,-1.98,10,5.5,3.3,0xc6b08b],
    [19,4,-1.1,8,5,3.73,white],[-21,6,2.1,8,5,3.2,0xd6c5a9],
    [25,18,-1.76,10,5,4.22,0xc6b08b],[-26,23,2.1,9,5,3.96,white],
  ])house(side,dist,yaw,w,d,h,color);
  gate(a,26,'塘 口 村');
  fence(-5.8,5,3);fence(6,7,3);fence(-4.6,31,7);fence(4.8,30,7);
  // Stone retaining course, bundled timber and a hand-painted trail notice.
  for(const k of [-1,1])for(let i=0;i<22;i++){
    const v=5+i*.85,u=k*6.45;
    if(v>11&&v<19)continue;
    box(u,ground(u,v)+.09,v,.56,.53+.09*Math.sin(i),.84,i%2?stone:0x857f70);
  }
  for(let i=0;i<22;i++){
    const u=5.9+(i%5)*.21,v=21.7;
    box(u,ground(u,v)+.1+.2*Math.floor(i/5),v,.195,.192,1.68+.11*Math.cos(i),i%3?0x774429:plank,0,0,.035*i);
  }
  const y=ground(4.5,14.8);
  post(4.5,y-.23,14.8,2.95,.14);box(4.5,y+1.94,14.8,2.25,1.22,.16,plank,-.16);
  sign(4.48,y+1.94,14.7,2.11,1.1,'上 山 口','沿红旗前行  ·  药棚营地',Math.PI-.16);
  a.finish();
}
function station(root) {
  const a=site(root,byId.exit);
  const {box,post,ground,sign,house,fence,lantern}=a;
  house(.25,9,Math.PI,10.1,5.8,3.55,0xe3d4b0,'山 脚 值 守 站');
  house(14,2,-1.9,8.5,5,3.56,0xc3ab8c);
  house(-12,-5,1.25,8,4.7,3.32,white);
  house(20,14,Math.PI,9,6,3.3,white);
  for(const k of [-1,1]){
    fence(k*5,-28,9);
    for (let n=0;n<4;n++){
      const u=4*k,v=1-n*11.5,y=ground(u,v);
      post(u,y-.2,v,3.9,.15);box(u-k*.42,y+3.4,v,1.1,.104,.13,beam);
      lantern(u-k*.82,y+2.98,v);
    }
  }
  const y=ground(3.7,-2);
  for(const k of [-1,1])post(3.7+k*.91,y-.25,-2,2.43,.13);
  box(3.7,y+1.51,-2,2.45,1.33,.17,beam);
  sign(3.7,y+1.51,-2.1,2.32,1.21,'到 站 登 记','请在站内报平安');
  // Keep the route through the courtyard clear, including for a carried teammate.
  const base=ground(-2.65,2.8), tx=-2.65, tz=2.8;
  for(const i of [-1,1])for(const j of [-1,1])
    box(tx+i,base+.39,tz+.44*j,.105,1.1,.105,beam);
  box(tx,base+.97,tz,2.27,.12,1.1,plank);
  box(tx,base+.67,tz-.41,2.14,.54,.08,beam);
  sign(tx,base+.69,tz-.46,1.36,.41,'下 山 登 记','',Math.PI,'#8d341e');
  a.solid(tx,base+.46,tz,2.27,1.06,1.1);
  // Open register, pencil, enamel mug and a portable base radio.
  for(const k of [-1,1]) {
    box(tx+.26+.16*k,base+1.052,tz,.31,.053,.43,0xeadbb5,0,0,.055*k);
    for(let i=0;i<5;i++)box(tx+.26+.16*k,base+1.085,tz-.12+.06*i,.25,.008,.009,0x736157);
  }
  box(tx+.65,base+1.049,tz,.024,.024,.34,clay,.17);
  post(tx+.89,base+1.04,tz+.19,.17,.142,white);
  post(tx+.89,base+1.2,tz+.19,.027,.15,tile);
  box(tx-.59,base+1.24,tz+.06,.58,.43,.39,0x283335);
  post(tx-.81,base+1.42,tz+.14,1.12,.029,0x18212b);
  box(tx-.45,base+1.31,tz-.144,.19,.075,.02,0x83df9f,0,0,0,true);
  for(let i=0;i<6;i++)box(tx-.72,base+1.12+.045*i,tz-.144,.186,.014,.027,stone);
  // The station can be recognised from the hillside by its mast and beacon.
  const sy=ground(-5.5,8);
  post(-5.5,sy,8,9.5,.11,stone);
  for(let i=0;i<3;i++)box(-5.5,sy+7.95+.53*i,8,2.48-i*.47,.068,.082,stone);
  box(-5.5,sy+9.53,8,.156,.17,.156,0xff563d,0,0,0,true);
  for(let i=0;i<8;i++)box(0,ground(0,.4+i*.51)+.035,.4+i*.51,2.06+.04*Math.cos(i),.115,.5,i%2?0x806e57:0x897f6e);
  a.finish();
}
function bridge(root) {
  const a=site(root,byId.brook,BRIDGE.angle);
  const {box,solid,ground,post,put}=a, {width:w,length:l,y}=BRIDGE;
  const cobble=new THREE.DodecahedronGeometry(.5,0);
  const seed=j=>.5+Math.sin(j*124.8223)*.5;
  const gravel=[0x6c6b64,0x968670,0x999a8c,0x73726b,0x414a46,0x4e5f5f];
  for(let k=0;k<60;k++)box(0,y-.115,(k+.5)*l/60-l/2,w,.23,l/60-.008,
    [0x8c603f,0x966b46,0x735338,0x856047,0x9e7352][k%5]);
  for(const k of [-1,1]) {
    box(k*1.8,y-.31,0,.38,.43,l,beam);
    for(let n=0;n<=8;n++){
      const v=l*(n/8-.5),u=k*(w*.5-.13);
      post(u,y-1.72,v,2.85,.19);
      box(u,y+1.15,v,.22,.09,.22,plank);
      if(n%2===0)box(u,y+.87,v,.212,.12,.215,clay);
    }
    for(const h of [.55,1])box(k*(w*.5-.13),y+h,0,.13,.14,l,plank);
    solid(k*(w*.5-.13),y-.2,0,.16,2.49,l-.2);
    // Mossy cobbles and occasional exposed boulders cover the water line.
    for(let j=0;j<196;j++) {
      const u=22.9*Math.sin(j*5.318+k),v=k*(4.0+1.23*Math.sin(j*.78)+.78*Math.sin(u*.58));
      if(Math.abs(u)<2.8)continue;
      const r=.15+seed(j)*.63+(j%8===1?.61:0);
      put(cobble,walls,u,ground(u,v)+r*.19,v,1.35*r,.93*r,r,gravel[j%6],j*.8,j*.9,j*.17);
    }
    for(let j=0;j<26;j++) {
      const u=k*(4.5+18.3*seed(j*19)),v=1.93*Math.sin(j*4.6);
      const r=.38+seed(j*5)*.9;
      put(cobble,walls,u,ground(u,v)+.27,v,r,r,1.15*r,gravel[j%6],j*.2,j*.9,j*.17);
    }
  }
  // The terrain cuts through the edges. Flow comes from a moving surface
  // pattern on one plane, so the stream does not need a second scene pass.
  const water=new THREE.MeshStandardMaterial({roughness:.38});
  water.onBeforeCompile=shader=>{
    shader.uniforms.uBrookTime=waterTime;
    shader.vertexShader='varying vec2 streamUV;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n streamUV=(uv-.5)*vec2(60.,14.);');
    shader.fragmentShader='uniform float uBrookTime; varying vec2 streamUV;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>', `
        #include <color_fragment>
        vec2 v=streamUV;
        float x=v.x-uBrookTime*.93;
        float z=v.y+.18*sin(v.x*.77)+.09*sin(x*2.1+v.y*1.4);
        float wave=sin(x*2.2+z*9.3)+.52*sin(x*.95+z*15.)+.29*cos(x*4.33-z*18.+uBrookTime*1.7);
        float eddy=.51+.11*wave+.13*sin(z*3.+v.x*.64)+.12*abs(v.y);
        float foam=smoothstep(1.21,1.43,wave)*smoothstep(.54,1.,eddy);
        vec3 bed=mix(vec3(.009,.051,.067),vec3(.091,.318,.314),smoothstep(.28,1.44,eddy));
        diffuseColor.rgb=mix(bed,vec3(.61,.82,.81),foam*.7)*(1.-.52*(1.-smoothstep(1.8,3.,abs(v.x))));
      `);
  };
  const creek=new THREE.Mesh(new THREE.PlaneGeometry(60,14),water);
  creek.rotation.set(-Math.PI/2,BRIDGE.angle,0,'YXZ');
  creek.position.set(BRIDGE.x,y-1.345,BRIDGE.z);
  creek.receiveShadow=true;
  a.g.add(creek);
  a.finish();
}
// Follow the curves of the field margins, blending the ends back into grass.
// One opaque batch includes the earthen banks, uncut grain and bound sheaves.
function terraces(root) {
  const a=site(root,byId.fields);
  const {g,world,ground,house,fence}=a;
  const vertices=[],colors=[],tint=new THREE.Color();
  let seed=492;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296;
  function point(u,v,h=0){
    const [x,z]=world(u,v);
    return [x,terrainHeightAt(x,z)+h,z];
  }
  function tri(p,q,r,hex,light=1) {
    vertices.push(...p,...q,...r);
    tint.setHex(hex).multiplyScalar(light);
    for(let i=0;i<3;i++)colors.push(tint.r,tint.g,tint.b);
  }
  function quad(p,q,r,s,hex,light=1){
    tri(p,q,r,hex,light);tri(p,r,s,hex,light);
  }
  function bundle(u,v,size) {
    const base=ground(u,v);
    const knot=rand()*Math.PI;
    function stem(t,h,r){
      const [x,z]=world(u+size*(Math.cos(t)*r+.086*h),v+Math.sin(t)*r*size);
      return [x,base+size*h,z];
    }
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8+knot,b=a+Math.PI/8;
      const stalk=i%3?0xb78838:0xddb95b;
      const A=stem(a,.63,.14),B=stem(b,.63,.14),C=stem(b,.69,.13),D=stem(a,.69,.13);
      quad(stem(a,-.075,.42),stem(b,-.075,.42),B,A,stalk);
      quad(A,B,C,D,0x6c4a2d);
      tri(D,C,stem((a+b)/2,1.08+.12*rand(),.22+.08*rand()),0xf3cd75);
      tri(D,C,stem(a,1.03,.02),stalk);
    }
  }
  for (const side of [-1,1]) {
    const curve=(row,u)=>-22+row*5.42+1.38*Math.sin(.18*u+.17*row+side)+.006*(u-17)**2;
    for(let row=0;row<8;row++){
      const offset=8.03+rand()*1.03;
      const hue=[0x968041,0x85773b,0xb69345,0xb88c4b,0x957138][(row*3+side+5)%5];
      const short=(row+side+4)%3===0;
      const width=19+rand()*4;
      function edge(i){
        const u=offset+i*width/24,v=curve(row,u);
        const margin=(i===0||i===24)?-.08:.09;
        return [[-.2,-.065],[.11,.156],[.56,.13],[1.98,.08],[3.54,.06],[4.9,-.038],[5.21,-.12]]
          .map(([d,h])=>point(u*side,v+d,margin+h+.014*rand()));
      }
      let start=edge(0);
      for(let i=1;i<=24;i++) {
        const stop=edge(i);
        for(let k=0;k<stop.length-1;k++)quad(start[k],stop[k],stop[k+1],start[k+1],
          k===0?0x725030:k===1?0x888240:hue,.8+rand()*.24);
        start=stop;
      }
      for(let i=0;i<width*20;i++) {
        const u=offset+rand()*width, v=curve(row,u)+.47+rand()*4.64, x=side*u;
        const bottom=point(x,v,.035);
        const h=(short?.19:.38)+rand()*.24;
        const tone=short?0xd9ab58:(rand()>.6?0xffdf75:0xd6a741);
        const w=.08+rand()*.09;
        for (let k=0;k<2;k++) {
          const d=k?.02:w,f=k?w:.02;
          tri([bottom[0]-d,bottom[1],bottom[2]-f],[bottom[0]+d,bottom[1],bottom[2]+f],
            [bottom[0]+.07+(rand()-.5)*.2,bottom[1]+h,bottom[2]+.08],tone,.72+rand()*.3);
        }
      }
      if(short)for(let i=0;i<7;i++) {
        const u=offset+1.04+rand()*(i<4?2.15:13.82);
        bundle(u*side,curve(row,u)+1.13+rand()*3.02,1.02+.55*rand());
      }
    }
    fence(7.3*side,-14,11);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const field=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({roughness:.97,vertexColors:true,side:THREE.DoubleSide}));
  field.receiveShadow=true;
  g.add(field);
  house(14,-30,-1.94,7.4,4.2,3.03,0xd8c7a5);
  a.finish();
}
function mountainShelter(root) {
  const a=site(root,byId.lake),{house}=a;
  house(-14,25,2.81,6.5,4,2.55,0x7d807b);
  a.finish();
}
export function buildSettlements(root) {
  const offset=root.children.length;
  village(root);
  station(root);
  terraces(root);
  bridge(root);
  mountainShelter(root);
  return root.children.slice(offset);
}
