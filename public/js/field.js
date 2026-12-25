import * as THREE from 'three';
import { MODES } from '/shared/catalog.js';
import { encounterYaw, walkingPoint } from '/shared/encounters.js';
import { aiVisibility, placeHikerBubble } from './ai-visibility.js';
import { groundY } from './relief.js';
import { HUMAN_SCALE, createHiker, animateHiker, showBubble, setCamping } from './player.js';
import { makeTextSprite } from './sprites.js';
import { distance, fork } from '/shared/progress.js';
import { routePointByDist, RIDGE_START, DESCENT_START } from '/shared/mountain.js';

const markerGeo = new THREE.CylinderGeometry(0.054, 0.065, 0.39, 10);
const stoveMat = new THREE.MeshStandardMaterial({ color: 0xf15a2c, metalness: 0.35 });
export function equip(h, tool) {
  if (!h.cartridge) {
    h.cartridge = new THREE.Mesh(markerGeo, stoveMat);
    h.cartridge.position.set(0.31, 0, -0.12);
    h.bag.add(h.cartridge);
  }
  h.cartridge.visible = tool === 'stove';
  for (const arm of h.arms) arm.stick.scale.x = arm.stick.scale.z = tool === 'poles' ? 1.75 : 1;
}
export function field(scene, camera, surface = groundY) {
  let currentEvent, firstFrame;
  // One reusable model for the four story states.
  const guest = createHiker('#dc9233', '徒步者', 'light');
  guest.surface = surface;
  guest.tag.visible = false;
  showBubble(guest, '干粮吃完了，能分我一点吗？');
  guest.root.name = 'story-guest';
  const lamp = new THREE.PointLight(0xffcc72, 0, 18);
  // One beam shared by the waiting and departing night hiker. Its only
  // visible emitter is the small lens attached to the animated hood.
  const beam = new THREE.SpotLight(0xffebbf, 0, 7, .41, .78, 1.5);
  beam.name = 'hiker-headlamp';
  scene.add(guest.root, lamp, beam, beam.target);
  function aimBeam(h) {
    if (!h) { beam.intensity = 0; return; }
    h.headlamp.getWorldPosition(beam.position);
    const yaw = h.root.rotation.y;
    const x = beam.position.x + Math.sin(yaw) * 2.3;
    const z = beam.position.z + Math.cos(yaw) * 2.3;
    beam.target.position.set(x, Math.min(surface(x,z), beam.position.y - .28), z);
    beam.intensity = 4.2 * h.headlamp.material.opacity;
  }
  const forkSign = makeTextSprite({
    text: '飞机梁 · 岔口',
    sub: '蓝旗背风  /  红旗上脊',
    worldScale: 0.83,
  });
  const p = routePointByDist(RIDGE_START - 2);
  forkSign.position.set(p.x, groundY(p.x, p.z) + 2, p.z);
  const descentSign = makeTextSprite({ text:'归途垭口', sub:'蓝旗缓坡  /  红旗落石坡', worldScale: .83 });
  const q = routePointByDist(DESCENT_START - 4);
  descentSign.position.set(q.x, groundY(q.x,q.z) + 2.7, q.z);
  scene.add(forkSign, descentSign);
  const stones = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(0.26),
    new THREE.MeshStandardMaterial({ color: 0xffeed6 }),
    30,
  );
  const transform = new THREE.Matrix4();
  for (let i = 0; i < 30; i++) {
    const [x, , z] = fork[Math.floor((i+1)*(fork.length-1)/31)];
    stones.setMatrixAt(i, transform.makeTranslation(x, groundY(x, z) + 0.12, z));
  }
  scene.add(stones);
  const tracks = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.145, 0.026, 0.34),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, color: 0x4c3c31 }),
    84,
  );
  tracks.frustumCulled = false;
  tracks.count = 0;
  scene.add(tracks);
  const prints = [],
    last = new Map(),
    foot = new THREE.Object3D();
  let step = 0,
    stamp = -1;
  const arrows = new THREE.Group();
  scene.add(arrows);
  const tip = new THREE.ConeGeometry(0.18, 0.65, 5).rotateX(Math.PI / 2);
  const amber = new THREE.MeshBasicMaterial({ color: 0xffb64a });
  function signs(list) {
    arrows.clear();
    for (const m of list) {
      const arrow = new THREE.Mesh(tip, amber);
      arrow.position.set(m.x, groundY(m.x, m.z) + 2.25, m.z);
      arrow.rotation.y = m.ry || 0;
      arrows.add(arrow);
    }
  }
  // A single wind-facing bank moves across the valley during the warning.
  // Sparse tendrils reach below the main shelf, leaving the immediate path clear.
  const bank = new THREE.Mesh(new THREE.PlaneGeometry(450,154),new THREE.ShaderMaterial({
    uniforms:{uPhase:{value:0},uRoll:{value:0},uDay:{value:1}},
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`varying vec2 vUv;
      void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      uniform float uPhase,uRoll,uDay;
      varying vec2 vUv;
      float hash(vec2 p){return fract(sin(dot(p,vec2(12.91,71.51)))*42123.34);}
      float noise(vec2 p){
        vec2 q=floor(p),s=fract(p);s=s*s*(3.-2.*s);
        return mix(mix(hash(q),hash(q+vec2(1.,0.)),s.x),
          mix(hash(q+vec2(0.,1.)),hash(q+1.),s.x),s.y);
      }
      void main(){
        vec2 q=vUv*vec2(8.,3.)+vec2(.09,-.06)*uRoll;
        float swirl=noise(q)*.5+noise(q*2.4+uRoll*.1)*.28+noise(q*5.9)*.15+noise(q*14.4)*.07;
        float h=vUv.y+swirl*.31-.15;
        float mask=smoothstep(.14,.5,h)*(1.-smoothstep(.58,.79,h));
        mask*=smoothstep(0.,.23,min(vUv.x,1.-vUv.x));
        vec3 col=mix(vec3(.081,.119,.169),vec3(.62,.73,.84),smoothstep(.39,.69,h+swirl*.11));
        gl_FragColor=vec4(col*uDay,mask*mix(.45,.94,uPhase));
        #include <colorspace_fragment>
      }`
  }));
  bank.rotation.y=Math.PI/2;
  bank.visible=false;
  scene.add(bank);
  function trace(id, p, yaw, t) {
    const prev = last.get(id);
    if (prev && distance(p, prev) < 0.8) return;
    last.set(id, { x: p.x, z: p.z });
    const side = step++ % 2 ? 0.16 : -0.16;
    prints.push({ x: p.x + side * Math.cos(yaw), z: p.z - side * Math.sin(yaw), yaw, t });
    if (prints.length > 84) prints.shift();
  }
  function update(a, e, remotes, t, dt, simSec, departingLight, isNight) {
    stones.visible = a.mode === 'roam';
    forkSign.visible = a.nav && distance(a.pos, p) < 42;
    descentSign.visible = a.nav && distance(a.pos, q) < 52;
    const warning = a.weatherPhase === 'warning';
    bank.visible=warning;
    if(warning){
      const left=Math.max(0,a.weatherRemainSec-(t-a.weatherRecvAt/1000));
      const u=bank.material.uniforms;
      u.uPhase.value=1-Math.min(1,left/25);
      u.uRoll.value=t;
      u.uDay.value=.15+.85*scene.fog.color.g;
      bank.position.set(a.pos.x-(a.wind||1)*(22+left*3.8),a.pos.y+17,a.pos.z);
    }
    if (t - stamp > 0.075) {
      stamp = t;
      if (a.grounded && !a.sliding && !a.fallLeft && !a.downed) trace(0, a.pos, a.ry, t);
      for (const [id, r] of remotes) if (r.t.mv === 1 && distance(a.pos, r.t) < 42) trace(id, r.t, r.t.ry, t);
      for (const id of last.keys()) if (id && !remotes.has(id)) last.delete(id);
      while (prints.length && t - prints[0].t > 22) prints.shift();
      tracks.count = prints.length;
      prints.forEach(({ x, z, yaw, t: born }, i) => {
        const fade = Math.min(1, (22 - t + born) / 7);
        foot.position.set(x, groundY(x, z) + 0.032, z);
        foot.rotation.set(0, yaw, 0);
        foot.rotateX(
          -Math.atan((groundY(x + 0.2 * Math.sin(yaw), z + 0.2 * Math.cos(yaw)) - groundY(x, z)) * 5),
        );
        foot.scale.setScalar(fade * HUMAN_SCALE);
        foot.updateMatrix();
        tracks.setMatrixAt(i, foot.matrix);
      });
      tracks.instanceMatrix.needsUpdate = true;
    }
    guest.root.visible = !!e && !e.done && e.kind !== 'sun';
    aimBeam(departingLight);
    lamp.intensity = e?.kind === 'sun' ? 90 : 0;
    if (e?.kind === 'sun') lamp.position.set(a.pos.x, groundY(a.pos.x, a.pos.z) + 5, a.pos.z);
    if (!guest.root.visible) return;
    const velocity = e.velocity ?? MODES[a.mode].pace * .32;
    const loc = e.walking ? walkingPoint({ ...e, velocity, start: e.startSim * 1000 }, simSec * 1000) : e;
    guest.root.position.set(loc.x, surface(loc.x, loc.z), loc.z);
    guest.root.rotation.y = encounterYaw(loc, velocity);
    setCamping(guest, e.kind === 'tent');
    if (currentEvent !== e.id) {
      currentEvent = e.id;
      firstFrame = t;
    }
    const arrival = THREE.MathUtils.smoothstep(t - firstFrame, 0, .85);
    const range = distance(a.pos, loc);
    const alpha = aiVisibility(guest, range, arrival);
    if (!alpha) return;
    const bubble = guest.bubble.sprite;
    bubble.visible = !e.walking && e.kind !== 'tent' && range < 36;
    if (bubble.visible) {
      placeHikerBubble(guest, camera, 208);
      bubble.material.opacity *= 1 - THREE.MathUtils.smoothstep(range, 24, 36);
    }
    guest.headlamp.visible = isNight && e.kind === 'light';
    guest.headlamp.material.emissiveIntensity = 2.4;
    guest.fatigue = e.walking ? 35 : 100;
    animateHiker(guest, dt, e.walking ? Math.abs(velocity) : 0);
    if (guest.headlamp.visible) aimBeam(guest);
  }
  return {
    update,
    signs,
    reset() {
      currentEvent = null;
      prints.length = 0;
      last.clear();
    },
  };
}
