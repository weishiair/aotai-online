import * as THREE from 'three';

// One worn sole, mirrored for the other foot. A shallow impression connects
// the lugs so they still read as a boot when mipmapped into the distance.
export function bootPrints(capacity) {
  const c=document.createElement('canvas');
  c.width=96; c.height=192;
  const ctx=c.getContext('2d');
  const sole=new Path2D('M42 7 C71 5 91 39 85 72 C83 96 69 107 73 130 Q81 182 49 185 Q16 189 17 151 C22 113 10 90 9 62 Q8 12 42 7Z');
  ctx.fillStyle='rgba(33,36,41,.32)';
  ctx.shadowBlur=6; ctx.shadowColor='#292625';
  ctx.fill(sole);ctx.clip(sole);ctx.shadowBlur=0;
  ctx.strokeStyle='rgba(42,39,37,.67)';ctx.lineWidth=7;ctx.stroke(sole);
  ctx.fillStyle='#222327';
  for(const y of [15,35,55,75,94,133,154,174]){
    for(const side of [-1,1]){
      ctx.save();ctx.translate(47+side*16,y);ctx.rotate(-side*.36);
      ctx.fillRect(-12,-5,24,10);
      ctx.fillRect(side*16-4,-8,9,15);ctx.restore();
    }
  }
  ctx.clearRect(25,113,39,14);
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
  const material=new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.DoubleSide});
  material.forceSinglePass=true;
  // Each sole fades separately without shrinking or lifting off the snow.
  const geo=new THREE.PlaneGeometry(.19,.37).rotateX(Math.PI/2);
  geo.setAttribute('strength',new THREE.InstancedBufferAttribute(new Float32Array(capacity),1));
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float strength; varying float ink;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n ink=strength;');
    shader.fragmentShader='varying float ink;\n'+shader.fragmentShader
      .replace('#include <map_fragment>','#include <map_fragment>\n diffuseColor.a*=ink;');
  };
  const mesh=new THREE.InstancedMesh(geo,material,capacity);
  mesh.name='boot-prints';
  mesh.count=0;
  return mesh;
}

// Fit both along and across the slope in world coordinates. Transform back
// only once when the prints are children of a rotated story anchor.
const foot=new THREE.Object3D();
export function footprintMatrix(surface,x,z,yaw,side,scale=1) {
  const s=Math.sin(yaw), c=Math.cos(yaw), d=.14;
  const slope=(u,v)=>(surface(x+d*u,z+d*v)-surface(x-d*u,z-d*v))/(2*d);
  foot.position.set(x,surface(x,z)+.012,z);
  foot.rotation.set(-Math.atan(slope(s,c)),yaw,Math.atan(slope(c,-s)),'YXZ');
  if(side<0)foot.rotateZ(Math.PI);
  foot.scale.setScalar(scale);
  foot.updateMatrix();
  return foot.matrix.clone();
}
