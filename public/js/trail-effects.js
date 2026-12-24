import * as THREE from 'three';
import {rollingGranite} from './terrain.js';
import {heightAt} from '../shared/height.js';
import {rockLane, lanePoint, pitRadius, inHazard, nearHazard} from '../shared/hazard-shape.js';
import {hazardPhaseAt} from '../shared/sites.js';

// Drape hazard warnings over the terrain instead of floating a flat ring at
// the center altitude. Only build geometry when a warning is close enough.
function skin(rows,columns,locate,color,opacity,lift=.07) {
  const xyz=[],indexes=[];
  for(let i=0;i<=rows;i++) for(let j=0;j<=columns;j++){
    const p=locate(i/rows,j/columns);
    xyz.push(p.x,heightAt(p.x,p.z)+lift,p.z);
    if(i<rows && j<columns) {
      const a=i*(columns+1)+j,b=a+columns+1;
      indexes.push(a,a+1,b,a+1,b+1,b);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  geo.setIndex(indexes);
  const mat=new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide,
    depthWrite:false,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-1});
  mat.forceSinglePass=true;
  const mesh=new THREE.Mesh(geo,mat);
  mesh.userData.opacity=opacity;
  return mesh;
}

function patch(h) {
  const group=new THREE.Group();
  const circle=(u,v,r)=>({x:h.x+r*Math.sin(2*Math.PI*u),z:h.z+r*Math.cos(2*Math.PI*u)});
  if (h.kind==='rockfall') {
    const lane=rockLane(h),w=lane.width;
    const line=(u,v)=>lanePoint(lane,(2*u-1)*lane.reach,v);
    const count=Math.ceil(lane.reach*1.5);
    group.add(skin(count,12,(u,v)=>line(u,(2*v-1)*w),0xe34927,.25));
    for (const edge of [-w,w]) {
      group.add(skin(count,1,(u,v)=>line(u,edge+(v-.5)*.34),0xff7842,.9,.14));
    }
    const stones=rollingGranite();
    stones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stones.frustumCulled=false;
    stones.visible=false;
    group.add(stones); group.userData={lane,stones};
  } else if (h.kind==='snowpit') {
    const r=pitRadius(h);
    group.add(skin(84,10,(u,v)=>circle(u,v,r*v),0x48596c,.4));
    group.add(skin(84,2,(u,v)=>circle(u,v,r*(1+.09*v*(.7+.3*Math.sin(u*157)))),0xe0f4ff,.76));
    for(let i=0;i<3;i++) {
      group.add(skin(32,1,(u,v)=>circle(.43*u+i/3,v,r*(.35+.08*i+.12*u+.04*v+.03*Math.sin(79*u))),0x223449,.78,.09));
    }
  } else if (h.kind==='ice') {
    // Translucent irregular ice along the path. Visibility is independent
    // from the grip reduction, which is evaluated in the room.
    const r=h.radius;
    group.add(skin(148,26,(u,v)=>circle(u,v,r*v*(.9+.06*Math.cos(u*51)+.03*Math.sin(u*119))),0x93d9ff,.33));
    for(let i=0;i<2;i++)group.add(skin(105,1,(u,v)=>
      circle(u,v,r*(.42+.18*i+.055*Math.sin(29*u)+.035*Math.cos(57*u))+.33*v),0xdcf5ff,.43,.09));
    group.add(skin(180,1,(u,v)=>circle(u,v,r-.52*v),0xabe9ff,.57));
  } else {
    const color=h.kind==='thunder'?0xd1b3ff:h.kind==='whiteout'?0xcadeee:0xfcc57c;
    group.add(skin(220,1,(u,v)=>circle(u,v,h.radius-v*.5),color,.4));
  }
  return group;
}
const stone=new THREE.Object3D();
function falling(group,h,t,reduce) {
  const {stones,lane}=group.userData;
  if(!stones) return;
  stones.visible=t>=0;
  if(!stones.visible)return;
  for (let i=0;i<stones.count;i++) {
    const sign=i%2?1:-1;
    const speed=1.6+(i%5)*.18;
    const f=reduce ? i/stones.count : ((t/speed+i*.381966)%1);
    const u=sign*(.17*f+.83*f*f)*lane.reach;
    const v=(Math.sin(i*7.27)*.82+.12*Math.cos(f*5+i))*lane.width;
    const p=lanePoint(lane,u,v);
    const size=.24+(i%8)*.063;
    // Damped parabolic bounces rather than hovering above the ridge.
    const phase=(f*5)%1;
    const hop=reduce?0:4*phase*(1-phase)*(1-f)*(1.2+.1*(i%6));
    stone.position.set(p.x,heightAt(p.x,p.z)+size*.74+hop,p.z);
    stone.scale.set(size,size*.72,size*.9);
    stone.rotation.set(i+u*.71,u*.37,i-u*1.1);
    stone.updateMatrix();
    stones.setMatrixAt(i,stone.matrix);
  }
  stones.instanceMatrix.needsUpdate=true;
}

function waterBadge() {
  const c=document.createElement('canvas'); c.width=128;c.height=144;
  const g=c.getContext('2d');
  g.beginPath();g.arc(64,60,50,0,2*Math.PI);g.fillStyle='#0b2535ed';g.fill();
  g.strokeStyle='#c8f2ff';g.lineWidth=4;g.stroke();
  g.fillStyle='#d9f7ff';
  g.beginPath();g.moveTo(64,23);g.bezierCurveTo(54,40,39,56,39,68);
  g.bezierCurveTo(39,101,89,101,89,68);g.bezierCurveTo(89,56,74,40,64,23);g.fill();
  g.beginPath();g.moveTo(52,118);g.lineTo(76,118);g.lineTo(64,136);g.fill();
  const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
  const badge=new THREE.Sprite(new THREE.SpriteMaterial({map,transparent:true,depthWrite:false,fog:true}));
  badge.visible=false;
  return badge;
}
export function trailEffects(scene) {
  const live=new Map(),badge=waterBadge();
  const air={whiteout:0,thunder:0,crosswind:0,ice:false};
  function resetAir(){air.whiteout=air.thunder=air.crosswind=0;air.ice=false}
  scene.add(badge);
  function remove(id,group){
    group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();if(o.isInstancedMesh)o.dispose()});
    scene.remove(group);live.delete(id);
  }
  function clear(){
    resetAir();
    for(const [id,group] of live)remove(id,group);
    badge.visible=false;
  }
  function update(hazards,waters,center,now,reduce,showWater){
    resetAir();
    for(const group of live.values()) group.visible=false;
    for(const h of hazards){
      const phase=hazardPhaseAt(h,now);
      if((phase!=='active' && phase!=='warning') ||
        (center.x-h.x)**2+(center.z-h.z)**2>(h.radius+190)**2) continue;
      const inside=inHazard(h,center);
      if(h.kind==='whiteout' && inside && phase==='active')air.whiteout=1;
      if(h.kind==='ice' && inside && phase==='active')air.ice=true;
      if((h.kind==='thunder'||h.kind==='crosswind') && nearHazard(h,center)){
        const intensity=inside && phase==='active'?1:inside?.55:.3;
        air[h.kind]=Math.max(air[h.kind],intensity);
      }
      let g=live.get(h.id);
      if(!g){g=patch(h);live.set(h.id,g);scene.add(g)}
      g.visible=true;
      const alpha=phase==='warning'?(reduce ? .75 : .73+.20*Math.sin(now*5)):1;
      for(const child of g.children) if(child.userData.opacity) child.material.opacity=alpha*child.userData.opacity;
      falling(g,h,now-h.start-h.warningSec,reduce);
    }
    for(const [id,g] of live)if(!g.visible)remove(id,g);
    badge.visible=false;
    if(!showWater)return;
    for(const w of waters){
      const d=(w.x-center.x)**2+(w.z-center.z)**2;
      if(d>90*90)continue;
      const s=Math.min(4,Math.max(1.1,Math.sqrt(d)*.042));
      badge.position.set(w.x,heightAt(w.x,w.z)+1.8+s*.58,w.z);
      badge.material.color.set(w.dry||!w.remainingHalf?0x82919b:w.kind==='snow'?0xedfbff:0x75daff);
      badge.scale.set(s,s*1.125,1);badge.visible=true;
      break;
    }
  }
  return {clear,update,air};
}
