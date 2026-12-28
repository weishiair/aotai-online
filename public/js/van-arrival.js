import * as THREE from 'three';
import { heightAt } from '/shared/height.js';
import { Batches, cube, pole } from './landform.js';
import { HUMAN_SCALE as SCALE } from './player.js';

// Cabin dimensions are in metres. The sliding door faces -Z.
const { smoothstep, lerp } = THREE.MathUtils;

function windowGlass() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  const haze = ctx.createRadialGradient(520, 320, 125, 520, 320, 570);
  haze.addColorStop(0, 'rgba(54,92,99,.19)');
  haze.addColorStop(.72, 'rgba(164,189,186,.36)');
  haze.addColorStop(1, 'rgba(202,214,205,.72)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, 1024, 640);
  for (let i = 0; i < 2700; i++) {
    const x = Math.random() * 1024, y = Math.random() * 640;
    const r = .4 + Math.random() ** 5 * 2.8;
    ctx.fillStyle = 'rgba(26,46,53,.26)';
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 1.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(247,251,235,.49)';
    ctx.fillRect(x - r * .5, y + r * .3, r, r * .55);
  }
  ctx.fillStyle = '#d3a347';
  ctx.fillRect(45, 539, 229, 57);
  ctx.fillStyle = '#302d25';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText('停车后请下车', 63, 579);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false });
}

function makeCabin() {
  const cabin = new THREE.Group(), door = new THREE.Group();
  cabin.name = '塘口村面包车';
  cabin.add(door);
  const frame = new Batches(), panel = new Batches();
  const interior = new THREE.MeshStandardMaterial({ roughness: .74, emissive: 0x111518 });
  const trim = 0x343d40, seal = 0x161d20, vinyl = 0x657176, paint = 0xd2cfc0;
  const box = (batch, color, ...args) => batch.place(cube, interior, color, ...args);
  const cushion = new THREE.SphereGeometry(.5, 24, 16);
  // Headlining, sliding track, pillars and ribbed step.
  box(frame, 0x85847b, 0, 1.92, .93, 4.12, .14, 1.91);
  box(frame, trim, 0, 1.81, .07, 4, .085, .16);
  box(frame, seal, 0, 1.77, .04, 4, .025, .15);
  box(frame, trim, 0, .345, .91, 4, .095, 1.73);
  box(frame, paint, 0, .28, -.046, 1.32, .09, .21);
  for (let i = 0; i < 8; i++) box(frame, seal, 0, .33, -.135 + i * .022, 1.17, .014, .014);
  for (const side of [-1, 1]) {
    box(frame, vinyl, side * 1.333, .72, 0, 1.42, .76, .13);
    box(frame, paint, side * .658, 1.1, .04, .12, 1.39, .17);
    box(frame, seal, side * .594, 1.07, .044, .025, 1.4, .149);
    box(frame, trim, side * 1.5, 1.11, .033, 1.72, .048, .145);
    box(frame, seal, side * 1.5, 1.74, .033, 1.72, .06, .12);
    // Seat belt, upper anchor and grab handle.
    box(frame, seal, side * .667, 1.16, .154, .047, 1.03, .012, 0, 0, side * .046);
    box(frame, trim, side * .645, 1.65, .157, .078, .1, .037);
    box(frame, 0x909698, side * .645, 1.625, .179, .065, .018, .012);
    box(frame, paint, side * .16, 1.797, .154, .042, .062, .13, 0, .41);
  }
  frame.place(pole, interior, paint, 0, 1.772, .213, .038, .35, .038, 0, 0, Math.PI / 2);
  // Front passenger seat, headrest on chrome rods and rear pocket.
  const seat = 0x394649;
  frame.place(cushion, interior, seat, .79, .78, .45, .73, .22, .61);
  frame.place(cushion, interior, seat, .608, 1.077, .466, .24, .81, .635, 0, 0, .13);
  for (const z of [.38, .55]) frame.place(pole, interior, 0xa4a9a5, .56, 1.448, z, .02, .22, .02);
  frame.place(cushion, interior, seat, .552, 1.577, .466, .22, .301, .415);
  frame.place(cushion, interior, 0x263338, .521, 1.01, .46, .133, .427, .497);
  box(frame, 0x566063, .462, 1.125, .466, .02, .022, .39);
  frame.place(cushion, interior, seat, -.72, .736, .81, .78, .275, 1.47);
  frame.place(cushion, interior, seat, -1.016, 1.109, .81, .252, .902, 1.45, 0, 0, .15);

  // Pressed inner door card, two panes, latch recess, pull and storage bin.
  box(panel, vinyl, 0, .706, 0, 1.216, .694, .064);
  box(panel, trim, 0, .754, .035, 1.126, .45, .04);
  box(panel, 0x515e62, 0, .755, .06, 1.096, .414, .014);
  for (const x of [-.555, .555]) box(panel, seal, x, 1.391, 0, .094, .756, .046);
  for (const y of [1.065, 1.726]) box(panel, seal, 0, y, 0, 1.1, .071, .05);
  box(panel, trim, 0, 1.037, .039, 1.2, .052, .112);
  box(panel, seal, .284, 1.391, .009, .029, .641, .036);
  box(panel, vinyl, .283, 1.391, .03, .006, .63, .006);
  box(panel, trim, .301, 1.159, .039, .069, .061, .035);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.048, .62), windowGlass());
  glass.position.set(0, 1.392, -.006);
  door.add(glass);
  box(panel, seal, -.382, .909, .074, .217, .085, .029);
  box(panel, 0xbc4433, -.456, .918, .09, .026, .034, .008);
  box(panel, 0xb3b3a7, -.361, .912, .104, .122, .026, .028, -.14);
  box(panel, trim, .045, .79, .112, .432, .07, .12);
  box(panel, seal, .043, .829, .113, .225, .01, .066);
  box(panel, seal, .086, .541, .081, .799, .132, .12);
  box(panel, vinyl, .086, .545, .142, .837, .162, .035);
  for (let i = 0; i < 13; i++) box(panel, trim, -.47 + i * .009, .6, .074, .004, .125, .009);
  frame.finish(cabin, { shadows: false });
  panel.finish(door, { shadows: false });
  const wheels = buildExterior(cabin, door);
  cabin.scale.setScalar(SCALE);
  return { cabin, door, wheels };
}

// +X points downhill, +Z runs from the sliding door to the driver's side.
function buildExterior(cabin, door) {
  const body = new Batches(), slider = new Batches();
  const shell = new THREE.MeshStandardMaterial({ roughness: .48, metalness: .16 });
  const lamps = new THREE.MeshBasicMaterial({ toneMapped: false });
  const paint = 0xd4d5cd, bumper = 0x313737, glass = 0x21313b, rubber = 0x15191b;
  const box = (color, ...args) => body.place(cube, shell, color, ...args);
  const light = (color, ...args) => body.place(cube, lamps, color, ...args);
  const mid = .92;
  box(paint, .02, 1.952, mid, 4.14, .09, 1.92);
  box(bumper, .14, .277, mid, 4.52, .117, 1.74);
  box(paint, 2.24, .705, mid, .48, .65, 1.81);
  // Leave a real opening in the near side until the passenger has stepped out.
  for (const [x, width] of [[-1.36, 1.48], [1.55, 1.86]]) {
    box(paint, x, .726, -.06, width, .725, .061);
    box(bumper, x, .509, -.094, width, .054, .02);
  }
  box(paint, .18, .726, 1.853, 4.56, .725, .093);
  box(bumper, .18, .509, 1.91, 4.56, .054, .021);
  for (const z of [-.055, 1.85]) {
    for (const x of [-2.017, -.7, .705, 1.96]) box(paint, x, 1.475, z, .133, .889, .08);
    for (const x of [-1.35, 1.331]) box(glass, x, 1.428, z, 1.202, .702, .054);
    box(paint, 0, 1.827, z, 4.15, .156, .083);
    box(rubber, .945, .99, z, .25, .05, .128);
    box(bumper, 1.806, 1.175, z + Math.sign(z) * .108, .123, .184, .265);
  }
  box(glass, 0, 1.43, 1.849, 1.34, .699, .052);
  slider.place(cube, shell, paint, 0, .72, -.061, 1.232, .735, .057);
  slider.place(cube, shell, bumper, 0, .509, -.095, 1.232, .054, .02);
  slider.place(cube, shell, rubber, .406, .968, -.103, .204, .056, .037);
  // A dark backing, visible only from outside the window.
  const tint = new THREE.Mesh(new THREE.PlaneGeometry(1.12, .68), new THREE.MeshBasicMaterial({ color: glass, side: THREE.BackSide }));
  tint.position.set(0, 1.408, -.052);
  door.add(tint);
  box(glass, 2.207, 1.469, mid, .074, .959, 1.829, 0, 0, .39);
  box(paint, 2.379, 1.061, mid, .297, .133, 1.91);
  box(bumper, 2.5, .638, mid, .12, .311, 1.4);
  // Tailgate, gasket, rear wiper, blue plate and vertical lamp clusters.
  box(paint, -2.097, 1.094, mid, .134, 1.671, 1.982);
  box(bumper, -2.17, .372, mid, .155, .206, 2.013);
  box(rubber, -2.17, 1.433, mid, .026, .774, 1.664);
  box(glass, -2.187, 1.433, mid, .02, .695, 1.582);
  for (let i = 0; i < 6; i++) box(0x465151, -2.201, 1.18 + i * .098, mid, .01, .008, 1.514);
  box(rubber, -2.215, 1.188, .66, .025, .027, .728, 0, .155);
  box(bumper, -2.18, .927, mid, .048, .073, .63);
  box(0x194186, -2.181, .716, mid, .036, .152, .5);
  for (let i = 0; i < 7; i++) box(0xdddac9, -2.202, .716, .729 + .064 * i, .011, .072, .032);
  light(0xff4123, -2.179, 1.862, mid, .018, .044, .36);
  for (const z of [.041, 1.799]) {
    box(rubber, -2.167, .938, z, .068, .596, .154);
    light(0xf52f18, -2.207, 1.031, z, .026, .316, .125);
    light(0xf49832, -2.207, .817, z, .026, .089, .125);
    box(0xe2dbc9, -2.207, .719, z, .03, .08, .125);
  }
  const tyre = new THREE.CylinderGeometry(.5, .5, 1, 24);
  const wheels = [];
  for (const x of [-1.38, 1.38]) {
    const axle = new THREE.Group(), pair = new Batches();
    axle.position.set(x, .332, mid);
    for (const side of [-1, 1]) {
      pair.place(tyre, shell, rubber, 0, 0, side * .938, .68, .241, .68, 0, Math.PI / 2);
      pair.place(tyre, shell, 0xa2a49b, 0, 0, side * 1.061, .425, .026, .425, 0, Math.PI / 2);
      for (let i = 0; i < 6; i++) {
        const angle = i * Math.PI / 3;
        pair.place(tyre, shell, bumper, .138 * Math.cos(angle), .138 * Math.sin(angle), side * 1.08, .071, .014, .071, 0, Math.PI / 2);
      }
    }
    pair.finish(axle, { shadows: false });
    wheels.push(axle);
    cabin.add(axle);
  }
  body.finish(cabin);
  slider.finish(door);
  return wheels;
}

export function createVanArrival(scene, camera) {
  const { cabin, door, wheels } = makeCabin();
  const eye = new THREE.Vector3(), rotation = new THREE.Quaternion(), angles = new THREE.Euler();
  const fov = camera.fov;
  const overlay = document.getElementById('vanArrival');
  const caption = document.getElementById('vanCaption');
  const origin = new THREE.Vector3();
  const surfaces = new Map();
  cabin.traverse(mesh => {
    if (mesh.material) surfaces.set(mesh.material, mesh.material.transparent);
  });
  let time = 0, line = '', audio;
  const ease = (a, b) => smoothstep(time, a, b);

  // The village lane is aligned to the world Z axis. Sample under both axles
  // so the nose follows the downhill grade without changing the player's pose.
  function place(distance) {
    const halfBase = 1.38 * SCALE;
    const x = origin.x + SCALE * (1.3 - 1.12 * smoothstep(distance, 0, 5));
    const z = origin.z - distance;
    const track = x + .92 * SCALE;
    const front = heightAt(track, z - halfBase), rear = heightAt(track, z + halfBase);
    cabin.position.set(x, (front + rear) / 2, z);
    cabin.rotation.set(0, Math.PI / 2, Math.atan2(front - rear, 2 * halfBase), 'YXZ');
    for (const axle of wheels) axle.rotation.z = -distance / (.34 * SCALE);
  }

  function start(pos, sound) {
    time = 0;
    for (const [surface, transparent] of surfaces) {
      surface.transparent = transparent;
      surface.opacity = 1;
    }
    audio = sound;
    origin.copy(pos);
    place(0);
    scene.add(cabin);
    overlay.hidden = false;
    audio?.playCue('vanStop');
  }

  function advance(dt) {
    if (!cabin.parent) return;
    const previous = time;
    time += dt;
    if (previous < 1.7 && time >= 1.7) audio?.playCue('vanDoor');
    if (previous < 4.1 && time >= 4.1) audio?.playCue('vanStep');
    if (previous < 6.32 && time >= 6.32) audio?.playCue('vanClose');
    if (previous < 7.65 && time >= 7.65) audio?.playCue('vanLeave');
    door.position.z = -.172 * (ease(1.7, 2.03) - ease(7.31, 7.61));
    door.position.x = -1.23 * (ease(1.91, 3.03) - ease(6.32, 7.42));
    const driving = time - 7.65;
    if (driving <= 0) return;
    // Ease up to cruising speed, then recede into the trees below the village.
    const distance = driving < 3 ? .35 * driving ** 2 : 2.1 * (driving - 1.5);
    place(distance);
    if (distance > 29) {
      for (const surface of surfaces.keys()) {
        surface.transparent = true;
        surface.opacity = 1 - smoothstep(distance, 29, 36);
      }
    }
    if (distance >= 36) cabin.removeFromParent();
  }

  // Blend back to the outdoor camera after it solves its normal terrain clearance.
  function updateCamera() {
    const next = time < .48 ? '' : time < 2.6 ? '塘口到了。' : time < 6.32 ? '你真要走鳌太？早就禁穿了。' : '';
    if (next !== line) {
      line = next;
      caption.textContent = line;
      caption.hidden = !line;
    }
    const turn = ease(.48, 1.94), out = ease(2.86, 5.05), handoff = ease(6.05, 7.55);
    const duck = ease(2.85, 3.75) - ease(3.85, 4.94);
    const brake = ease(0, .34) - ease(.34, .87);
    const glance = ease(3.93, 5.5);
    const narrow = 1 - smoothstep(camera.aspect, .55, 1.32);
    eye.set(-.105 * (1 - turn) + .054 * brake - .045 * duck,
      1.446 - .172 * duck + .356 * ease(4.11, 5.06) - .058 * (ease(3.8, 4.12) - ease(4.12, 4.46)),
      lerp(1.12 + .38 * narrow, -1.3, out));
    // Keep the horizon level as the van sits on the slope.
    eye.multiplyScalar(SCALE).applyAxisAngle(THREE.Object3D.DEFAULT_UP, cabin.rotation.y).add(cabin.position);
    angles.set(-.112 - .032 * brake - .44 * duck + .26 * glance,
      cabin.rotation.y - (.45 - .17 * narrow) * (1 - turn) + 1.066 * glance, 0, 'YXZ');
    rotation.setFromEuler(angles);
    camera.position.lerp(eye, 1 - handoff);
    camera.quaternion.slerp(rotation, 1 - handoff);
    camera.fov = lerp(65 + 14 * narrow - 12 * glance, fov, handoff);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return handoff;
  }

  function releaseCamera() {
    overlay.hidden = true;
    caption.hidden = true;
    line = '';
    camera.fov = fov;
    camera.updateProjectionMatrix();
    if (time < 6.3) {
      audio?.stopVanCues();
      time = 6.3;
    }
  }
  function reset() {
    cabin.removeFromParent();
    audio?.stopVanCues();
    audio = null;
  }
  return { start, advance, updateCamera, releaseCamera, reset };
}
