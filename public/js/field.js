import * as THREE from 'three';
import { MODES } from '/shared/catalog.js';
import { walkingPoint } from '/shared/encounters.js';
import { aiVisibility } from './ai-visibility.js';
import { groundY } from './relief.js';
import { createHiker, animateHiker, setDowned, setCamping } from './player.js';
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
export function field(scene, camera) {
  let currentEvent, firstFrame;
  // One reusable model for the four story states.
  const guest = createHiker('#dc9233', '小岚', 'light');
  guest.root.name = 'story-guest';
  const lamp = new THREE.PointLight(0xffcc72, 0, 18);
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 9, 8),
    new THREE.MeshBasicMaterial({ color: 0xffedaa, transparent: true }),
  );
  scene.add(guest.root, lamp, beacon);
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
  function update(a, e, remotes, t, dt, simSec) {
    forkSign.visible = distance(a.pos, p) < 42;
    descentSign.visible = distance(a.pos, q) < 52;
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
        foot.scale.set(fade, fade, fade);
        foot.updateMatrix();
        tracks.setMatrixAt(i, foot.matrix);
      });
      tracks.instanceMatrix.needsUpdate = true;
    }
    guest.root.visible = !!e && !e.done && e.kind !== 'sun';
    beacon.visible = false;
    lamp.intensity = e?.kind === 'sun' ? 90 : 0;
    if (e?.kind === 'sun') lamp.position.set(a.pos.x, groundY(a.pos.x, a.pos.z) + 5, a.pos.z);
    if (!guest.root.visible) return;
    const velocity = e.velocity ?? MODES[a.mode].pace * .32;
    // Protocol 2 uses simulation seconds, including after a save or a late join.
    const loc = e.walking ? walkingPoint({ ...e, velocity, start: e.startSim * 1000 }, simSec * 1000) : e;
    guest.root.position.set(loc.x, groundY(loc.x, loc.z), loc.z);
    const next = routePointByDist(loc.s + Math.sign(velocity));
    guest.root.rotation.y = e.walking ? Math.atan2(next.x - loc.x, next.z - loc.z) : 1.4;
    const down = !e.walking && e.kind !== 'tent';
    if (!!guest.downed !== down) setDowned(guest, down);
    setCamping(guest, e.kind === 'tent');
    guest.tag.visible = e.kind === 'npc' && !down;
    const pixel = 2 * camera.position.distanceTo(guest.root.position) /
      (innerHeight * camera.projectionMatrix.elements[5]);
    const width = Math.min(2.85, pixel * 106);
    guest.tag.scale.set(width, width * 84 / 384, 1);
    guest.tag.position.y = 2.08;
    if (guest.downedMarker) {
      const w = Math.min(4.3, pixel * 146);
      guest.downedMarker.scale.set(w, w * 88 / 420, 1);
      guest.downedMarker.position.y = 1.5;
    }
    // A fast camera turn between the view report and broadcast must not
    // produce a one-frame flash, including the name, SOS sign or light.
    if (currentEvent !== e.id) {
      currentEvent = e.id;
      firstFrame = t;
    }
    const arrival = THREE.MathUtils.smoothstep(t - firstFrame, 0, .85);
    const alpha = aiVisibility(guest, distance(a.pos, loc), arrival);
    if (!alpha) return;
    beacon.visible = e.kind === 'light';
    if (beacon.visible) {
      beacon.material.opacity = alpha;
      lamp.intensity = alpha * (24 + 13 * Math.sin(t * 5));
      beacon.position.copy(guest.root.position);
      beacon.position.y += 2;
      lamp.position.copy(beacon.position);
    }
    animateHiker(guest, dt, e.walking ? Math.abs(velocity) : 0);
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
