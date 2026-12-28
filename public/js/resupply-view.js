import * as THREE from 'three';
import {BRIDGE,heightAt} from '../shared/height.js';
import {headingAt} from '../shared/mountain.js';
import {createHiker, animateHiker} from './player.js';

import {Batches, groundLight, ledge, pebble, rockColor, seededRand} from './landform.js';
import {weatherSurface} from './alpine.js';

function sourceMaterial(snow,vertexColors) {
  const material = new THREE.MeshStandardMaterial({vertexColors,color:snow ? 0xe2e6df : vertexColors ? 0xffffff : 0x325452,side:THREE.DoubleSide,
    roughness:snow ? .88 : .17,transparent:!snow,opacity:snow ? 1 : .75,depthWrite:snow});
  material.onBeforeCompile = shader => {
    groundLight(shader);
    if (!snow) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 uv = vAlpine.xz;
      vec4 ripple = texture2D(uField,uv*vec2(1.51,3.24)-uCloudTime*vec2(.18,.14));
      float glint = smoothstep(.47,.79,ripple.g+.21*(ripple.r-.5));
      float sky = pow(1.-max(0.,normalize(cameraPosition-vAlpine).y),2.);
      diffuseColor.rgb += vec3(.068,.119,.143)*(.24+1.37*glint+.76*sky);
    `);
    weatherSurface(shader);
  };
  material.customProgramCacheKey = () => snow ? 'firn' : 'spring';
  return material;
}

function gritMaterial(vertexColors) {
  const rock = new THREE.MeshStandardMaterial({vertexColors,roughness:.94});
  rock.onBeforeCompile = shader => {
    groundLight(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec4 grit = texture2D(uField,vAlpine.xz*1.47 + vAlpine.y*.71);
      diffuseColor.rgb *= (.37+grit.r*.83+grit.g*.42);
    `);
    weatherSurface(shader);
  };
  return rock;
}

// The Fangyang intake is a single hollowed block, with a chipped rim. Use
// one level water surface for the whole trough even on the sloping lawn.
function stoneTrough(root,liquid,rim,ground) {
  function outline(x,z,r) {
    const path = new THREE.Shape();
    path.moveTo(x-r,z);
    path.lineTo(-x+r,z);
    path.quadraticCurveTo(-x,z,-x,z-r);
    path.lineTo(-x,-z+r);
    path.quadraticCurveTo(-x,-z,-x+r,-z);
    path.lineTo(x-r,-z);
    path.quadraticCurveTo(x,-z,x,-z+r);
    path.lineTo(x,z-r);
    path.quadraticCurveTo(x,z,x-r,z);
    return path;
  }
  const cavity = outline(.488,.204,.077);
  const frame = outline(.566,.262,.098);
  frame.holes.push(cavity);
  const wall = new THREE.ExtrudeGeometry(frame,{
    depth:.294,curveSegments:5,bevelSegments:2,bevelThickness:.014,bevelSize:.012,
  }).rotateX(-Math.PI/2);
  const points = wall.attributes.position;
  for (let i=0; i<points.count; i++) {
    const x = points.getX(i), z = points.getZ(i);
    const rough = .006*Math.sin(x*29+z*51)+.003*Math.sin(z*37-x*13);
    points.setXYZ(i,x+rough,points.getY(i)+rough-.042,z-rough*.66);
  }
  wall.computeVertexNormals();
  const stone = gritMaterial(false);
  stone.color.set(0x8e887c);
  const block = new THREE.Mesh(wall,stone);
  block.castShadow = block.receiveShadow = true;
  root.add(block);
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.02,.079,.438),new THREE.MeshStandardMaterial({color:0x403e35}));
  base.position.y=.014;
  root.add(base);
  const skin = new THREE.ShapeGeometry(cavity,5).rotateX(-Math.PI/2);
  const pool = new THREE.Mesh(skin,sourceMaterial(false,false));
  pool.position.y = .213;
  pool.receiveShadow = true;
  liquid.add(pool);
  const rand = seededRand(4612), bank = new Batches();
  const pieces = [ledge[0].clone(),pebble.clone()], mineral = gritMaterial(true);
  for (let i=0;i<69;i++) {
    const angle = i*2.4;
    const x = (.53+rand()*.19)*Math.sin(angle), z = (.29+rand()*.147)*Math.cos(angle);
    const size = .044+rand()**2*.145;
    bank.place(pieces[i%2],mineral,rockColor(rand),x,ground(x,z),z,size,size*.72,size*.68,angle,.28*rand());
  }
  bank.finish(rim);
}

// A seep sits in a shallow pocket of wet grit. Its rim stays visible when
// the player's share is exhausted. The tributary at the bridge already has
// a channel, so the small intake there occupies only the last bank stone.
function sourceBed(site, ground, root, rim, liquid) {
  const snow = site.form==='snow', brook = site.id==='w-brook';
  const stream = site.form==='stream' && !brook;
  const tower = site.id === 'w-tower';
  const rand = seededRand(Math.round(site.s*1917));
  const turn = rand()*Math.PI*2;
  const width = brook ? .21 : snow ? .78 : stream ? .18 : .38;
  const span = brook ? .33 : snow ? .88 : stream ? 2.51 : .48;
  function point(t,q) {
    const fullness = Math.sqrt(Math.max(0,1-t*t));
    const edge = .97+.13*Math.sin(7*t+q+turn)+.14*Math.sin(11*t-1.88*q);
    if (tower) {
      // One account describes water under a rock, another several seeps.
      // Let the edge of the pool reach into the gaps between the plates.
      const seam = Math.max(0, Math.cos(10*t+.18))**4;
      const toe = q > 0 ? .23*seam*q*q : 0;
      return [.06+.246*q*edge*fullness+toe+.039*Math.sin(t*5), .407*t];
    }
    const x = width*(q*edge*fullness+.19*Math.sin(t*4.3+turn));
    return [x+(stream ? .16*Math.sin(5.18*t) : 0),t*span+.043*q];
  }
  const n = stream || tower ? 52 : 19, across = 12;
  const geo = new THREE.BufferGeometry(), bed = [], surface = [], indices = [], colours = [];
  for (let i=0; i<=n; i++) for (let j=0; j<=across; j++) {
    const t = i/n*2-1, q = j/across*2-1;
    const [x,z] = point(t,q), y = ground(x,z);
    const wet = Math.max(0,(1-q*q)*(1-t*t));
    bed.push(x,y+(tower ? .006 : .013)+rand()*.012,z);
    if (tower) {
      // Along the downhill lip the film follows the sloping bed and
      // disappears into grit, keeping the centre nearly level.
      const edge = 1-THREE.MathUtils.smoothstep(wet,0,.19);
      surface.push(x,Math.min(.041,y+.047)-.044*edge,z);
    } else {
      const a = THREE.MathUtils.clamp(-y,-.07,.11);
      const h = snow ? .018+wet*.117+.039*rand() : stream ? .029+.016*rand() : .061+a;
      surface.push(x,y+h,z);
    }
    const stain = new THREE.Color(wet>.21 ? 0x354d48 : 0x685f47);
    stain.multiplyScalar(.54+rand()*.63);
    colours.push(stain.r,stain.g,stain.b);
    const k = i*(across+1)+j;
    if (i && j) indices.push(k-across-2,k-1,k,k-across-2,k,k-across-1);
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(bed,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const silt = new THREE.MeshStandardMaterial({vertexColors:true,roughness:.89,side:THREE.DoubleSide});
  const floor = new THREE.Mesh(geo,silt);
  floor.receiveShadow = true;
  root.add(floor);
  const skin = geo.clone();
  skin.setAttribute('position',new THREE.Float32BufferAttribute(surface,3));
  skin.computeVertexNormals();
  if (snow) skin.deleteAttribute('color');
  const material = sourceMaterial(snow,!snow);
  const water = new THREE.Mesh(skin,material);
  water.receiveShadow = true;
  liquid.add(water);

  const rock = gritMaterial(true);
  // These models have a short lifetime. Give the intake its own buffers so
  // walking away cannot evict an instanced rock shared by the whole valley.
  const shapes = [ledge[1].clone(),pebble.clone()];
  const border = new Batches();
  for (let i=0; i<(stream?178:79); i++) {
    const side = rand()<.5 ? -1 : 1;
    const t = rand()*2-1;
    const [x,z] = point(t,side*(.79+.96*rand()**2));
    const size = (tower ? .49 : brook ? .69 : 1)*(.041+.26*rand()**2.51);
    const h = size*(.36+.57*rand());
    const color = new THREE.Color(rockColor(rand)).multiplyScalar(snow ? .85 : .29+.33*rand());
    if (rand()<.18) color.multiply(new THREE.Color(0xb4c383));
    border.place(shapes[i%2],rock,color,x,ground(x,z)+h*.092,z,size,h,size*.74,rand()*6.28,.42*rand(),.31*rand());
  }
  border.finish(rim);
}

const wood = 0x89603d;
function siteModel(site, food) {
  const root = new THREE.Group(), liquid = new THREE.Group(), rim = new THREE.Group();
  root.name = 'resupply-' + (site.id || site.campId);
  root.position.set(site.x,heightAt(site.x,site.z),site.z);
  root.rotation.y = site.id === 'w-brook' ? BRIDGE.angle : headingAt(site.s);
  root.add(liquid,rim);
  const ground = (x,z) => {
    const a=root.rotation.y;
    return heightAt(site.x+x*Math.cos(a)+z*Math.sin(a),site.z-x*Math.sin(a)+z*Math.cos(a))-root.position.y;
  };
  function mesh(parent,geo,color,x,y,z) {
    const material = new THREE.MeshStandardMaterial({color,roughness:.9,side:THREE.DoubleSide});
    const obj = new THREE.Mesh(geo,material);
    obj.receiveShadow = true;
    obj.position.set(x,y,z);
    parent.add(obj);
    return obj;
  }
  function box(parent,color,x,y,z,w,h,d) {
    return mesh(parent,new THREE.BoxGeometry(w,h,d),color,x,y,z);
  }
  // A painted marker at eye level stays visible above the hollow or container.
  const postY=ground(.56,.38);
  box(root,wood,.56,postY+.27,.38,.055,.66,.055);
  const board=box(root,0x674b32,.56,postY+.7,.38,.43,.21,.04);
  board.rotation.y=site.form==='pool' ? .57 : .11;
  board.castShadow = true;
  const canvas=document.createElement('canvas'); canvas.width=256;canvas.height=120;
  const ctx=canvas.getContext('2d');
  function paintSign(text,color) {
    ctx.fillStyle=color;ctx.fillRect(0,0,256,120);
    ctx.strokeStyle='#dac89b';ctx.lineWidth=2;ctx.strokeRect(5,5,246,110);
    ctx.fillStyle='#b2a590';
    for (const x of [17,239]) {
      ctx.beginPath();ctx.arc(x,60,3.5,0,Math.PI*2);ctx.fill();
    }
    ctx.fillStyle='#fff5d9';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='bold 67px sans-serif';ctx.fillText(text,128,63);
    sign.needsUpdate=true;
  }
  const sign=new THREE.CanvasTexture(canvas);sign.colorSpace=THREE.SRGBColorSpace;
  board.material.color.set(0xffffff);board.material.map=sign;
  if(food) {
    box(root,0x493a2d,0,.094,0,.517,.25,.312);
    for (const side of [-1,1]) {
      const post = .254*side;
      for (let i=0;i<3;i++) box(root,i===1 ? wood : 0x735033,0,.034+i*.084,side*.16,.53,.079,.024);
      for (const end of [-1,1]) {
        const height = .292-ground(post,end*.161);
        box(root,0x544733,post,.278-height/2,end*.161,.05,height,.05);
      }
      box(root,wood,post,.138,0,.038,.268,.324);
    }
    box(root,0x53412d,0,.226,0,.48,.023,.29);
    for (let i=0;i<3;i++) {
      const pack=box(liquid,0xc69656,(i-1)*.145,.277,0,.13,.08,.19);
      box(pack,0x826242,0,0,0,.011,.083,.193);
      box(pack,0xeacc9e,0,0,0,.132,.086,.01);
    }
  } else if(site.form==='well' || site.form==='barrel') {
    const well=site.form==='well',r=well ? .42 : .31,h=well ? .36 : .49;
    mesh(root,new THREE.CylinderGeometry(r-.02,r-.02,.06,24),0x3d342a,0,.035,0);
    const rows=well?3:1, count=well?12:16;
    for(let row=0;row<rows;row++)for(let i=0;i<count;i++) {
      const angle=(i+.5*(row%2))*2*Math.PI/count;
      const wall=box(root,well?([0x787666,0x928a76,0x827b6b][(i+row)%3]):(i%2?wood:0x765235),
        r*Math.sin(angle),(row+.5)*(h+.1)/rows-.1,r*Math.cos(angle),
        r*2*Math.tan(Math.PI/count)*.99,(h+.1)/rows-.006,.08);
      wall.rotation.y=angle;
    }
    if(well) {
      for(const x of [-r,r])box(root,wood,x,.48,0,.055,.66,.06);
      box(root,0x684a30,0,.79,0,.95,.06,.06);
      box(root,0x5c5144,.07,.61,0,.012,.33,.012);
      mesh(root,new THREE.CylinderGeometry(.085,.07,.12,12),0x69695c,.07,.41,0);
    } else for(const y of [.09,h-.055]) {
      const ring=mesh(root,new THREE.TorusGeometry(r+.035,.018,6,24),0x494b49,0,y,0);
      ring.rotation.x=Math.PI/2;
    }
    const fill = new THREE.Mesh(new THREE.CircleGeometry(r-.034,28),sourceMaterial(false,false));
    fill.rotation.x = -Math.PI/2;
    fill.position.y = h-.073;
    fill.receiveShadow = true;
    liquid.add(fill);
  } else if(site.form==='trough') {
    stoneTrough(root,liquid,rim,ground);
  } else {
    sourceBed(site,ground,root,rim,liquid);
  }
  return {root,liquid,rim,sign,ground,paintSign};
}

// Load only nearby props. Per-player stock comes from the authoritative snapshot.
export function resupplyView(scene,disposeHiker) {
  const active=new Map();
  function remove(id,model) {
    if(model.hiker)disposeHiker(model.hiker);
    model.sign.dispose();
    model.root.traverse(o=>{
      if(o.isInstancedMesh)o.dispose();
      o.geometry?.dispose();
      o.material?.dispose();
    });
    scene.remove(model.root);active.delete(id);
  }
  function update(waters,camps,focus,dt) {
    for(const model of active.values())model.seen=false;
    function visit(site,food) {
      if(Math.hypot(site.x-focus.x,site.z-focus.z)>65)return;
      const id=site.id || site.campId;
      let model=active.get(id);
      if(!model){
        model=siteModel(site,food);active.set(id,model);scene.add(model.root);
        if(food && site.keeper){
          const h=model.hiker=createHiker('#d58942','值守 · 箱旁领粮','light');
          h.tag.scale.set(.68,.15,1);
          h.root.position.set(-.72,model.ground(-.72,.36),.36);
          model.root.localToWorld(h.root.position);
          h.root.rotation.y=model.root.rotation.y+1.9;scene.add(h.root);
        }
      }
      model.seen=true;
      const remaining=food?site.remaining:site.remainingHalf;
      const label=site.dry?'枯 竭':!remaining?(food?'领 完':'取 尽'):food?'干 粮':site.kind==='snow'?'融 雪':'取 水';
      if(model.label!==label){
        model.label=label;
        model.paintSign(label,remaining?(food?'#824826':'#20555e'):'#514b42');
      }
      model.liquid.visible=remaining>0;
      if(food)for(const [i,parcel] of model.liquid.children.entries())parcel.visible=i<remaining;
      if(['barrel','well','trough'].includes(site.form))model.liquid.position.y=-.12*(1-remaining/site.capacityHalf);
      // A pale mineral edge remains in a naturally dry spring.
      if(model.dry!==!!site.dry){
        model.dry=!!site.dry;
        if(site.form!=='snow')for(const rock of model.rim.children)rock.material.color.set(site.dry?0xffdeb0:0xffffff);
      }
      if(model.hiker)animateHiker(model.hiker,dt,0,0,0);
    }
    for(const w of waters)visit(w,false);
    for(const c of camps)visit(c,true);
    for(const [id,model] of active)if(!model.seen)remove(id,model);
  }
  return {update};
}
