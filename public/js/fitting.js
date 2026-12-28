import {equip} from './field.js';
// 复用游戏的渲染器和角色。只有打开试装时才绘制，关掉后把画布归还游戏。
import * as THREE from 'three';
import { createHiker, animateHiker } from './player.js';
import { preloadHikerModel } from './outfit.js';

export function initFitting(world, loadouts, getChoice, select) {
  const dialog = document.querySelector('#fitting');
  const stage = dialog.querySelector('.turntable');
  const { renderer } = world;
  const canvas = renderer.domElement;
  const home = canvas.parentElement;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a2d3f);
  scene.add(new THREE.HemisphereLight(0xfff8eb,0x8ea3c0,1.75));
  const key = new THREE.DirectionalLight(0xffe7c7,2.15);
  key.position.set(4,5,3);
  const rim = new THREE.DirectionalLight(0x92ccff,3.65);
  rim.position.set(-3,3,-4);
  scene.add(key,rim);
  const camera = new THREE.PerspectiveCamera(28,1,.1,20);
  const variants = new Map();
  let current, angle, frame, last, drag, exposure;

  function show(id) {
    if (current) current.root.visible = false;
    if (!variants.has(id)) {
      const hiker = createHiker('#e54f29','',id);
      hiker.tag.visible = false;
      hiker.flatGround = true;
      variants.set(id,hiker);
      hiker.body.scale.setScalar(1);
      scene.add(hiker.root);
    }
    current = variants.get(id);
    current.root.visible = true;
    equip(current,document.getElementById('tool').value);
    dialog.querySelector('h2').textContent = loadouts[id].label;
    dialog.querySelector('.specs').textContent = document.querySelector('[data-loadout="'+id+'"]').dataset.detail;
  }
  function resize() {
    if (!dialog.open) return;
    camera.aspect = stage.clientWidth/stage.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(stage.clientWidth,stage.clientHeight);
  }
  function draw(now) {
    if (!dialog.open) return;
    frame = requestAnimationFrame(draw);
    if (!world.frameGate.take(now)) return;
    const dt = Math.min(.05, (now-last)/1000);
    last = now;
    animateHiker(current,dt,0);
    const y = current.root.position.y+1.13;
    const distance = Math.max(5.5,3.7/camera.aspect);
    camera.position.set(Math.sin(angle)*distance,y+.42,Math.cos(angle)*distance);
    camera.lookAt(0,y,0);
    renderer.render(scene,camera);
  }
  const observer = new ResizeObserver(resize);
  document.querySelector('#previewBtn').onclick = () => {
    preloadHikerModel(0);
    exposure = renderer.toneMappingExposure;
    renderer.toneMappingExposure = 1.04;
    stage.appendChild(canvas);
    dialog.showModal();
    show(getChoice());
    angle = Math.PI+.68;
    observer.observe(stage);
    resize();
    last = performance.now();
    world.frameGate.reset();
    draw(last);
  };
  function change(by) {
    const ids = Object.keys(loadouts);
    show(ids[(ids.indexOf(current.loadout)+by+ids.length)%ids.length]);
  }
  dialog.querySelector('.previous').onclick = () => change(-1);
  dialog.querySelector('.next').onclick = () => change(1);
  dialog.querySelector('.modal-close').onclick = () => dialog.close();
  dialog.querySelector('.choose').onclick = () => {
    select(current.loadout);
    dialog.close();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    cancelAnimationFrame(frame);
    observer.disconnect();
    home.appendChild(canvas);
    renderer.toneMappingExposure = exposure;
    world.resize();
    drag = null;
  };
  dialog.onkeydown = event => {
    if (event.key === 'ArrowLeft') angle -= Math.PI/8;
    if (event.key === 'ArrowRight') angle += Math.PI/8;
  };
  stage.onpointerdown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    drag = e.clientX;
  };
  stage.oncontextmenu = e => e.preventDefault();
  stage.onpointermove = e => {
    if (drag == null || !stage.hasPointerCapture(e.pointerId)) return;
    angle += (e.clientX-drag)*.016;
    drag = e.clientX;
  };
  stage.onlostpointercapture = () => { drag = null; };
}
