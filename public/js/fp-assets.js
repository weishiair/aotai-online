// 第一人称高精度近景 Viewmodel GLB 共享加载器（供室外 fp-rig.js 与帐内 tent-interior.js 复用）。
// 仅加载一份 /art/fp-viewmodel.glb，按需克隆节点并动态着色 Mat_Shell_Tint，零阻塞回退兜底。
import * as THREE from 'three';
import { GLTFLoader } from '/vendor/GLTFLoader.js';

const FP_GLB_URL = '/art/fp-viewmodel.glb';

let fpParts = null;
let fpShellTemplateMat = null;
let fpLoadPromise = null;
let fpLoadTimer = null;
let fpAbort = null;
let fpUnloading = false;
const tintedShellCache = new Map();
const readyCallbacks = new Set();

if (typeof window !== 'undefined') {
  const abortLoad = () => {
    fpUnloading = true;
    if (fpLoadTimer) { clearTimeout(fpLoadTimer); fpLoadTimer = null; }
    if (fpAbort) { try { fpAbort.abort(); } catch {} fpAbort = null; }
  };
  window.addEventListener('beforeunload', abortLoad);
  window.addEventListener('pagehide', abortLoad);
}

function getTintedShellMaterial(color) {
  const hex = new THREE.Color(color || '#e54f29').getHexString();
  if (tintedShellCache.has(hex)) return tintedShellCache.get(hex);
  const mat = fpShellTemplateMat.clone();
  mat.color.set('#' + hex);
  mat.roughness = 0.54;
  mat.metalness = 0.025;
  // 柔和边缘天光，保证高山雪地强光与帐内暖灯下均具真实织物层次
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float edge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.1);
      outgoingLight += diffuseColor.rgb * .045 + (outgoingLight + diffuseColor.rgb * .06) * edge * .46;
      #include <opaque_fragment>
    `);
  };
  mat.needsUpdate = true;
  tintedShellCache.set(hex, mat);
  return mat;
}

function startLoadNow() {
  if (fpParts) return Promise.resolve(true);
  if (fpLoadPromise) return fpLoadPromise;
  if (fpUnloading || typeof fetch === 'undefined') return Promise.resolve(false);

  fpAbort = new AbortController();
  fpLoadPromise = fetch(FP_GLB_URL, { signal: fpAbort.signal })
    .then((res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.arrayBuffer();
    })
    .then((buf) => {
      if (fpUnloading) return false;
      return new Promise((resolve) => {
        const loader = new GLTFLoader();
        loader.parse(
          buf,
          '',
          (gltf) => {
            if (fpUnloading) { resolve(false); return; }
            const map = new Map();
            let shellMat = null;
            gltf.scene.traverse((obj) => {
              if (obj.name) map.set(obj.name, obj);
              if (obj.isMesh && obj.material) {
                const list = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (const m of list) {
                  if (m && m.name === 'Mat_Shell_Tint' && !shellMat) shellMat = m;
                }
              }
            });
            fpParts = map;
            fpShellTemplateMat = shellMat;
            for (const cb of [...readyCallbacks]) {
              try { cb(); } catch {}
            }
            resolve(true);
          },
          (err) => {
            if (!fpUnloading) console.warn('第一人称高精度 GLB 解析失败，保留兜底几何', err);
            resolve(false);
          },
        );
      });
    })
    .catch((err) => {
      if (!fpUnloading && err?.name !== 'AbortError') {
        console.warn('第一人称高精度 GLB 加载失败，保留兜底几何', err);
      } else {
        fpLoadPromise = null;
      }
      return false;
    });

  return fpLoadPromise;
}

export function preloadFpViewmodel(delayMs = 0) {
  if (fpParts || fpLoadPromise || fpUnloading) return fpLoadPromise || Promise.resolve(!!fpParts);
  if (delayMs > 0) {
    if (!fpLoadTimer) {
      fpLoadTimer = setTimeout(() => {
        fpLoadTimer = null;
        if (!fpUnloading) startLoadNow();
      }, delayMs);
    }
    return Promise.resolve(false);
  }
  if (fpLoadTimer) { clearTimeout(fpLoadTimer); fpLoadTimer = null; }
  return startLoadNow();
}

export function isFpViewmodelReady() {
  return !!fpParts;
}

export function onFpViewmodelReady(cb) {
  if (typeof cb !== 'function') return () => {};
  if (fpParts) {
    try { cb(); } catch {}
    return () => {};
  }
  readyCallbacks.add(cb);
  return () => readyCallbacks.delete(cb);
}

export function cloneFpPart(partName, color = '#e54f29') {
  const src = fpParts?.get(partName);
  if (!src) return null;
  const clone = src.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  clone.visible = true;
  const shellMat = fpShellTemplateMat ? getTintedShellMaterial(color) : null;
  clone.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = false;
    node.receiveShadow = true;
    node.frustumCulled = false;
    const swap = (m) => {
      if (!m) return m;
      if (m.name === 'Mat_Shell_Tint' && shellMat) return shellMat;
      return m;
    };
    if (Array.isArray(node.material)) node.material = node.material.map(swap);
    else node.material = swap(node.material);
  });
  return clone;
}

// 手套、杖与补给品都以握把中心为原点。装配后只允许整组随腕运动。
export function createGrip(side, color) {
  const hand = cloneFpPart('FP_Grip', color);
  const pole = cloneFpPart('FP_Pole');
  if (!hand || !pole) return null;
  const group = new THREE.Group();
  group.name = side < 0 ? 'Grip_L' : 'Grip_R';
  group.scale.x = side;
  group.add(hand, pole);
  if (side < 0) {
    const watch = cloneFpPart('FP_Watch');
    if (watch) group.add(watch);
  }
  return group;
}

// 帐内外共用同一只持物右手。换物在画面下方完成，举起后才倾斜。
export function createSupplyHand(color) {
  const hand = cloneFpPart('FP_Grip', color);
  const drink = cloneFpPart('FP_Prop_Bottle');
  const eat = cloneFpPart('FP_Prop_Food');
  if (!hand || !drink || !eat) return null;
  const root = new THREE.Group();
  root.name = 'FP_SupplyHand';
  root.visible = false;
  root.add(hand, drink, eat);
  return {
    root,
    pose(kind, u, camera, reduced) {
      const water = kind === 'drink';
      drink.visible = water;
      eat.visible = !water;
      const step = THREE.MathUtils.smoothstep;
      const lift = step(u,.09,.32) * (1-step(u,.72,.91));
      const tip = step(u,.30,.46) * (1-step(u,.65,.76));
      const pulse = Math.sin((u-.35)*Math.PI*10) * tip * (reduced ? 0 : 1);
      const size = Math.min(1, .36 + camera.aspect*.56);
      const fov = Math.tan(camera.fov*Math.PI/360) / .488;
      root.visible = true;
      root.scale.setScalar(.70 * size);
      root.position.set((.15 - .05*lift - .041*tip)*size,
        (-.35 + .249*lift + (water ? .054 : .028)*tip + .004*pulse)*fov,
        -.35 + .094*lift + .097*tip + (water ? 0 : .016*pulse));
      root.rotation.set(.13 + (water ? 1.54 : .94)*tip + .035*pulse, -.09, .18+.34*tip);
    },
  };
}
