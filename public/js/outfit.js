// 高山硬壳服：优先热升级为 Blender 高写实 PBR 角色 GLB（/art/hiker-character.glb），
// 首帧同步返回兼容关节层级并保留轻量几何兜底，零阻塞无缝复用全部骨骼动画。
import * as THREE from 'three';
import { GLTFLoader } from '/vendor/GLTFLoader.js';

const HIKER_GLB_URL = '/art/hiker-character.glb';
const charcoal = 0x1c2430, webbing = 0x101823, graphite = 0x384453;
const bronze = 0xd08a41, reflector = 0xffe7b8, steel = 0xb4c4cb;
const fabric = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: .83, metalness: .025
});
fabric.onBeforeCompile = shader => {
  // 轮廓处衣料反射天光，光照强度仍随昼夜变化。
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float edge = pow(1.0 - saturate(dot(normal,normalize(vViewPosition))), 3.);
    outgoingLight += diffuseColor.rgb * .063
      + (outgoingLight + diffuseColor.rgb*.07) * edge * .85;
    #include <opaque_fragment>
  `);
};

// Blender PBR 模型单例缓存与热升级队列
let hikerParts = null;
let hikerShellTemplateMat = null;
let hikerLoadPromise = null;
let hikerLoadTimer = null;
let hikerAbort = null;
let hikerUnloading = false;
const tintedShellCache = new Map();
const pendingOutfits = new Set();
const readyCallbacks = new Set();

if (typeof window !== 'undefined') {
  const abortLoad = () => {
    hikerUnloading = true;
    if (hikerLoadTimer) { clearTimeout(hikerLoadTimer); hikerLoadTimer = null; }
    if (hikerAbort) { try { hikerAbort.abort(); } catch {} hikerAbort = null; }
  };
  window.addEventListener('beforeunload', abortLoad);
  window.addEventListener('pagehide', abortLoad);
}

function getTintedShellMaterial(color) {
  const hex = new THREE.Color(color).getHexString();
  if (tintedShellCache.has(hex)) return tintedShellCache.get(hex);
  const mat = hikerShellTemplateMat.clone();
  mat.color.set('#' + hex);
  mat.roughness = 0.78;
  mat.metalness = 0.03;
  // 柔和边缘天光反射，与高山户外光照融合且暗光不发黑
  mat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float edge = pow(1.0 - saturate(dot(normal,normalize(vViewPosition))), 3.2);
      outgoingLight += diffuseColor.rgb * .045 + (outgoingLight + diffuseColor.rgb * .06) * edge * .48;
      #include <opaque_fragment>
    `);
  };
  mat.needsUpdate = true;
  tintedShellCache.set(hex, mat);
  return mat;
}

function cloneBlenderPart(partName, color, overrideShellMat = null) {
  const src = hikerParts?.get(partName);
  if (!src) return null;
  const clone = src.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  clone.visible = true;
  const shellMat = overrideShellMat || (hikerShellTemplateMat ? getTintedShellMaterial(color) : null);
  clone.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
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

function applyBlenderUpgrade(outfit) {
  if (!hikerParts || outfit._upgraded) return;
  const { color, loadout, _slots } = outfit;
  if (!_slots) return;

  // 若该角色需要独立湿冷着色（如主角），使用独立冲锋衣材质副本
  let ownShell = null;
  if (outfit._needsOwnShell && hikerShellTemplateMat) {
    ownShell = getTintedShellMaterial(color).clone();
    ownShell.needsUpdate = true;
    outfit._ownShellMat = ownShell;
  }

  const swapSlot = (slot, names, useShell = null) => {
    const built = names.map((n) => cloneBlenderPart(n, color, useShell)).filter(Boolean);
    if (!built.length) return;
    for (const old of slot.fallback) {
      if (old.parent) old.parent.remove(old);
    }
    slot.fallback.length = 0;
    for (const node of built) slot.parent.add(node);
  };

  swapSlot(_slots.jacket, ['Mesh_Jacket'], ownShell);
  swapSlot(_slots.head, ['Mesh_Head'], ownShell);
  const mask = cloneBlenderPart('Mesh_Mask',color);
  if (mask) outfit.maskPivot.add(mask);
  // 保持 outfit.headlamp 为真实 THREE.Mesh（兼容全仓 headlamp.material.emissiveIntensity / opacity / dispose）
  const hlSrc = hikerParts.get('Mesh_HeadlampLens');
  if (hlSrc && outfit.headlamp) {
    let hlMesh = hlSrc.isMesh ? hlSrc : null;
    if (!hlMesh) hlSrc.traverse((n) => { if (!hlMesh && n.isMesh) hlMesh = n; });
    if (hlMesh?.geometry) {
      outfit.headlamp.geometry = hlMesh.geometry;
      outfit.headlamp.position.copy(hlSrc.position);
      outfit.headlamp.rotation.set(0, 0, 0);
      outfit.headlamp.scale.set(1, 1, 1);
    }
  }
  const packName = loadout === 'light' ? 'Pack_Light' : loadout === 'heavy' ? 'Pack_Heavy' : 'Pack_Balanced';
  swapSlot(_slots.bag, [packName, 'Pack_Harness']);
  // Blender 三档背包已在建模中自带真实尺寸，取消旧代码包体缩放
  if (loadout === 'light') outfit.bag.scale.set(1, 1, 1);
  if (loadout === 'heavy') {
    outfit.bag.position.set(0, 0.373, -0.316);
    outfit.bag.scale.set(1, 1, 1);
  }
  swapSlot(_slots.armLUpper, ['Mesh_UpperArm_L'], ownShell);
  swapSlot(_slots.armLFore,  ['Mesh_Forearm_L'], ownShell);
  swapSlot(_slots.armLPole,  ['Mesh_Pole_L']);
  swapSlot(_slots.armRUpper, ['Mesh_UpperArm_R'], ownShell);
  swapSlot(_slots.armRFore,  ['Mesh_Forearm_R'], ownShell);
  swapSlot(_slots.armRPole,  ['Mesh_Pole_R']);
  swapSlot(_slots.legLThigh, ['Mesh_Thigh_L']);
  swapSlot(_slots.legLShin,  ['Mesh_Shin_L']);
  swapSlot(_slots.legLBoot,  ['Mesh_Boot_L']);
  swapSlot(_slots.legRThigh, ['Mesh_Thigh_R']);
  swapSlot(_slots.legRShin,  ['Mesh_Shin_R']);
  swapSlot(_slots.legRBoot,  ['Mesh_Boot_R']);

  for (const arm of outfit.arms) {
    const glove = cloneBlenderPart(arm.side > 0 ? 'Mesh_Glove_L' : 'Mesh_Glove_R', color);
    if (glove) arm.wrist.add(glove);
  }
  outfit._upgraded = true;
  if (outfit._lastWet > 0) outfit.setWetness(outfit._lastWet);
  if (outfit._onUpgrades) {
    for (const fn of outfit._onUpgrades) { try { fn(outfit); } catch {} }
    outfit._onUpgrades.length = 0;
  }
}

export function isHikerModelReady() {
  return !!hikerParts;
}

export function getHikerModelPart(partName, color = '#e54f29') {
  return cloneBlenderPart(partName, color);
}

export function onHikerModelReady(cb) {
  if (hikerParts) { cb(); return; }
  readyCallbacks.add(cb);
}

export function preloadHikerModel(delayMs = 0) {
  if (typeof window === 'undefined' || hikerUnloading) return Promise.resolve(false);
  if (hikerParts) return Promise.resolve(true);
  if (hikerLoadPromise) return hikerLoadPromise;

  const startFetch = () => {
    if (hikerUnloading) return Promise.resolve(false);
    const ac = new AbortController();
    hikerAbort = ac;
    return fetch(HIKER_GLB_URL, { signal: ac.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (hikerUnloading || ac.signal.aborted) return false;
        return new Promise((resolve) => {
          const loader = new GLTFLoader();
          loader.parse(
            buf,
            '',
            (gltf) => {
              if (hikerUnloading || ac.signal.aborted) { resolve(false); return; }
              const map = new Map();
              const wanted = [
                'Mesh_Mask', 'Mesh_Glove_L', 'Mesh_Glove_R',
                'Mesh_Jacket', 'Mesh_Head', 'Mesh_HeadlampLens',
                'Pack_Light', 'Pack_Balanced', 'Pack_Heavy', 'Pack_Harness',
                'Mesh_UpperArm_L', 'Mesh_Forearm_L', 'Mesh_Pole_L',
                'Mesh_UpperArm_R', 'Mesh_Forearm_R', 'Mesh_Pole_R',
                'Mesh_Thigh_L', 'Mesh_Shin_L', 'Mesh_Boot_L',
                'Mesh_Thigh_R', 'Mesh_Shin_R', 'Mesh_Boot_R',
              ];
              gltf.scene.traverse((o) => {
                if (o.isMesh) {
                  const mats = Array.isArray(o.material) ? o.material : [o.material];
                  for (const m of mats) {
                    if (m && m.name === 'Mat_Shell_Tint' && !hikerShellTemplateMat) {
                      hikerShellTemplateMat = m;
                    }
                  }
                }
              });
              for (const n of wanted) {
                const obj = gltf.scene.getObjectByName(n);
                if (obj) map.set(n, obj);
              }
              hikerParts = map;
              hikerAbort = null;
              for (const o of pendingOutfits) applyBlenderUpgrade(o);
              pendingOutfits.clear();
              for (const cb of readyCallbacks) { try { cb(); } catch {} }
              readyCallbacks.clear();
              resolve(true);
            },
            () => { hikerLoadPromise = null; resolve(false); },
          );
        });
      })
      .catch(() => {
        hikerLoadPromise = null;
        return false;
      });
  };

  if (delayMs > 0) {
    hikerLoadPromise = new Promise((resolve) => {
      hikerLoadTimer = setTimeout(() => {
        hikerLoadTimer = null;
        startFetch().then(resolve);
      }, delayMs);
    });
  } else {
    hikerLoadPromise = startFetch();
  }
  return hikerLoadPromise;
}

const pieces = new Map();
const signedPower = (n, p) => Math.sign(n) * Math.pow(Math.abs(n), p);

// 从下往上给出 [高度, 半宽, 半深, 前后偏移, 左右偏移]，逐圈放样。
// 稍扁的超椭圆用于缝合包体，圆截面用于衣袖和裤腿。
function loft(rows, exponent = .8, count = 14) {
  const vertices = [], indices = [];
  rows.forEach(([y, w, d, z = 0, x = 0], j) => {
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count;
      vertices.push(x + w * signedPower(Math.sin(a), exponent), y, z + d * signedPower(Math.cos(a), exponent));
      const k = j*count + i, next = j*count + (i+1)%count;
      if (j) indices.push(k-count, next-count, k, next-count, next, k);
    }
  });
  const end = (rows.length-1)*count;
  for (let i = 1; i < count-1; i++) indices.push(0,i+1,i, end,end+i,end+i+1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function assemble(key, draw) {
  if (!pieces.has(key)) {
    const pos = [], normal = [], tint = [], index = [];
    const color = new THREE.Color();
    function add(g, paint, x=0, y=0, z=0) {
      g.translate(x,y,z);
      const p = g.attributes.position, n = g.attributes.normal;
      const offset = pos.length / 3;
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i),p.getY(i),p.getZ(i));
        normal.push(n.getX(i),n.getY(i),n.getZ(i));
        color.set(typeof paint === 'function' ? paint(p.getY(i)) : paint);
        tint.push(color.r,color.g,color.b);
      }
      if (g.index) for (const i of g.index.array) index.push(offset+i);
      else for (let i=0; i<p.count; i++) index.push(offset+i);
    }
    function patch(paint, x,y,z, w,h,d, angle=0) {
      add(new THREE.BoxGeometry(w,h,d).rotateZ(angle),paint,x,y,z);
    }
    function round(paint, x,y,z, w,h,d) {
      add(new THREE.SphereGeometry(1,12,8).scale(w,h,d),paint,x,y,z);
    }
    function seam(paint, r, ...points) {
      const line = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
      add(new THREE.TubeGeometry(line, points.length*2, r, 5, false), paint);
    }
    draw({ add, patch, round, seam });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal,3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint,3));
    geometry.setIndex(index);
    pieces.set(key, geometry);
  }
  const mesh = new THREE.Mesh(pieces.get(key), fabric);
  mesh.castShadow = true;
  return mesh;
}

function joint(parent, x,y,z, mesh) {
  const pivot = new THREE.Group();
  pivot.position.set(x,y,z);
  parent.add(pivot);
  if (mesh) pivot.add(mesh);
  return pivot;
}

function jacket(shell) {
  return assemble('jacket'+shell, ({add,patch,round,seam}) => {
    add(loft([
      [-.115,.318,.218,-.004],[-.075,.319,.225,-.008],[.025,.307,.21],
      [.07,.275,.18],[.16,.274,.171],[.24,.291,.202],[.29,.279,.184],
      [.5,.314,.202],[.615,.332,.176],[.686,.273,.144],[.75,.156,.128]
    ]), shell);
    add(loft([[-.134,.318,.219,-.005],[-.098,.322,.225,-.005]]), charcoal);
    add(loft([[.06,.293,.194],[.157,.283,.184]]), webbing);
    patch(graphite,0,.11,.201,.108,.078,.03);
    patch(steel,0,.11,.22,.052,.03,.014);
    seam(charcoal,.011,[0,.16,.184],[0,.24,.207],[0,.29,.19],[0,.5,.207],[0,.68,.152]);
    for (const s of [-1,1]) {
      // 肩带越过肩头，沿胸口收至腰封。
      seam(charcoal,.041,[s*.23,.56,-.21],[s*.23,.685,-.09],[s*.22,.69,.111],[s*.18,.54,.184],[s*.18,.34,.178],[s*.265,.135,.096]);
      patch(graphite,s*.18,.495,.216,.078,.08,.032);
      patch(reflector,s*.18,.502,.234,.057,.016,.008);
      seam(webbing,.008,[s*.1,.29,.187],[s*.24,.38,.151]);
      round(graphite,s*.257,.108,.033,.075,.079,.145);
    }
    patch(webbing,0,.419,.22,.38,.031,.019);
    patch(steel,-.033,.419,.239,.054,.042,.022);
    add(loft([[.598,.21,.188],[.68,.239,.224],[.815,.211,.213,.008]]),shell);
    add(loft([[.785,.217,.221,.008],[.828,.209,.209,.008]]),charcoal);
  });
}

function hood(shell) {
  return assemble('hood'+shell, ({add,patch,round,seam}) => {
    // 带后脑余量的防风帽，前侧护脸巾与弧面雪镜。
    add(loft([
      [-.08,.19,.156,-.03],[-.025,.207,.195,-.035],[.05,.195,.21,-.026],
      [.15,.209,.222,-.021],[.249,.215,.23,-.007],[.31,.19,.205,-.003],
      [.36,.127,.133,-.011],[.383,.051,.054,-.018],[.386,.008,.01,-.018]
    ],.92,20),shell);
    round(webbing,0,.116,.123,.188,.205,.127);
    for (const s of [-1,1]) {
      seam(charcoal,.015,[s*.15,.032,.166],[s*.186,.134,.12],[s*.166,.246,.155]);
    }
    add(loft([[-.046,.153,.10,.139],[.027,.182,.105,.143],[.079,.17,.091,.165],[.105,.137,.08,.159]]), graphite);
    seam(charcoal,.012,[-.14,.074,.215],[0,.103,.26],[.14,.074,.215]);
    round(charcoal,0,.169,.186,.214,.092,.093);
    add(loft([[.112,.152,.066,.192],[.13,.192,.084,.192],[.186,.204,.089,.194],[.218,.189,.082,.194],[.225,.155,.078,.19]],.76,24),
      y => y < .15 ? 0xf19939 : y < .2 ? 0xffcc77 : 0x844032);
    seam(0xffefd1,.006,[-.154,.193,.254],[-.092,.2,.278],[.024,.203,.284]);
    add(loft([[.23,.222,.24,-.004],[.285,.216,.235,-.003]],.94,20),charcoal);
    for (const s of [-1,1]) {
      seam(charcoal,.007,[s*.081,.024,-.25],[s*.093,.237,-.214],[s*.076,.354,-.086],[s*.078,.352,.1],[s*.098,.273,.19]);
      patch(steel,s*.144,.257,-.194,.042,.016,.025);
    }
    patch(webbing,0,.257,.24,.137,.086,.068);
    patch(steel,0,.257,.276,.099,.052,.017);
    patch(charcoal,0,.257,.286,.065,.033,.009);
  });
}

function pack(type) {
  return assemble('pack'+type, ({add,patch,round,seam}) => {
    const light = type === 'light', heavy = type === 'heavy';
    const canvas = heavy ? 0x5c6748 : light ? 0x315364 : 0x3d5364;
    const height = heavy ? .365 : light ? .26 : .35;
    add(loft([
      [-.35,.18,.113],[-.31,.236,.144],[-.25,.242,.166],[-.13,.226,.151],
      [.045,.246,.172],[.112,.23,.151],[height-.048,.245,.166],[height,.199,.141]
    ],.56), canvas);
    add(loft([[height-.098,.24,.163],[height-.045,.256,.187],[height+.045,.237,.16],[height+.08,.171,.118]],.58),graphite);
    // 外袋、拉链、织带、织唛。
    add(loft([[-.252,.136,.029,-.15],[-.226,.168,.052,-.153],[.048,.159,.06,-.149],[.129,.15,.031,-.151]],.52),0x24303b);
    seam(webbing,.01,[-.15,.046,-.192],[0,.063,-.214],[.152,.05,-.195]);
    patch(bronze,.113,.03,-.218,.017,.058,.014,-.28);
    patch(bronze,0,height-.005,-.192,.091,.056,.009);
    seam(webbing,.006,[-.032,height-.019,-.199],[-.008,height+.01,-.199],[.009,height-.008,-.199],[.018,height,-.199],[.032,height-.019,-.199]);
    for (const s of [-1,1]) {
      seam(webbing,.015,[s*.137,height+.049,-.16],[s*.137,height-.062,-.19],[s*.13,.121,-.188],[s*.129,.08,-.203]);
      patch(charcoal,s*.132,.14,-.193,.055,.064,.032);
      patch(steel,s*.132,.152,-.211,.042,.011,.012);
      patch(reflector,s*.195,.023,-.147,.022,.088,.018);
      seam(graphite,.012,[s*.112,-.021,-.206],[-s*.109,-.112,-.213],[s*.102,-.198,-.202]);
      round(canvas,s*.244,-.166,0,.07,.127,.111);
      if (!light) {
        add(new THREE.CylinderGeometry(.056,.061,.21,10),s<0 ? 0xb95828 : 0x6c94a1,s*.265,-.045,-.019);
        add(new THREE.CylinderGeometry(.044,.044,.044,10),webbing,s*.265,.079,-.019);
      }
    }
    if (!light) {
      const y = heavy ? height-.018 : -.314;
      const r = heavy ? .096 : .085;
      const roll = (radius,length,x,paint) => add(new THREE.CylinderGeometry(radius,radius,length,16).rotateZ(Math.PI/2),paint,x,y,heavy ? -.25 : -.132);
      roll(r,.71,0,heavy ? 0x71858a : 0x99633c);
      for (const s of [-1,1]) {
        roll(r+.006,.036,s*.21,webbing);
        roll(r*.84,.009,s*.356,0x463528);
        roll(r*.52,.012,s*.359,0xb48752);
      }
    }
    if (heavy) {
      patch(0xcb4c37,0,-.284,-.196,.29,.16,.09);
      patch(reflector,0,-.284,-.247,.086,.024,.012);
      patch(reflector,0,-.284,-.247,.024,.086,.012);
    }
    // 侧挂冰镐，镐头和手柄略微伸出包体轮廓。
    if (!light) {
      seam(steel,.015,[.171,-.284,-.235],[.251,.288,-.201]);
      seam(webbing,.021,[.17,-.29,-.238],[.185,-.183,-.229]);
      seam(steel,.026,[.144,.312,-.20],[.249,.296,-.2],[.364,.215,-.19]);
      patch(bronze,.219,.039,-.227,.052,.052,.023);
    }
  });
}

function leg(body, side) {
  const hip = joint(body,side*.132,1.035,0,assemble('thigh'+side, ({add,patch,round}) => {
    add(loft([
      [-.506,.084,.085,.008],[-.437,.09,.103,.018],[-.356,.116,.116],
      [-.31,.11,.123],[-.19,.128,.134],[-.1,.135,.135],[.05,.139,.132]
    ]),0x293442);
    round(0x1c2532,0,-.429,.058,.099,.118,.082);
    patch(graphite,side*.114,-.205,.006,.05,.156,.158);
    patch(webbing,side*.134,-.169,.006,.029,.021,.169);
  }));
  const knee = joint(hip,0,-.47,0,assemble('shin',({add,patch}) => {
    add(loft([
      [-.443,.083,.088],[-.286,.099,.115,-.015],[-.193,.108,.125,-.019],
      [-.128,.095,.11],[-.103,.103,.107],[-.051,.091,.094],[.032,.095,.099]
    ]),0x303e4c);
    add(loft([[-.403,.093,.101],[-.31,.102,.11,-.007],[-.224,.111,.123,-.015],[-.2,.11,.126,-.015]]),0x151e29);
    patch(0x56606a,0,-.289,-.129,.02,.124,.032);
    patch(bronze,0,-.237,-.144,.037,.021,.012);
  }));
  const ankle = joint(knee,0,-.445,0,assemble('boots',({add,patch}) => {
    add(loft([[-.105,.104,.188,.063],[-.055,.11,.188,.064],[-.015,.104,.166,.051],[.028,.092,.122,.007],[.112,.094,.104,-.015]],.58),0x77472d);
    add(loft([[-.129,.11,.191,.064],[-.097,.116,.199,.065],[-.072,.112,.19,.064]],.5),0x11151b);
    add(loft([[.053,.099,.112,-.012],[.108,.102,.113,-.012]],.6),charcoal);
    for (let i=0; i<3; i++) patch(bronze,0,.012+i*.021,.148-i*.014,.125,.011,.019);
    patch(0x171d23,0,-.048,-.114,.143,.056,.025);
  }));
  return {hip,knee,ankle,side};
}

function arm(upper, side, shell) {
  const shoulder = joint(upper, .322*side,.58,0,assemble('sleeve'+shell, ({add,round}) => {

    add(loft([[-.398,.086,.087],[-.323,.107,.12,-.017],[-.297,.098,.104],
      [-.255,.112,.12],[-.203,.11,.121],[-.128,.124,.124],[0,.119,.146],[.06,.11,.125],[.102,.081,.091],[.12,.03,.038]]),shell);
    add(loft([[-.175,.124,.13],[-.151,.127,.13]]),reflector);
    add(loft([[-.149,.127,.13],[-.119,.128,.13]]),charcoal);
  }));
  const elbow = joint(shoulder,0,-.347,0,assemble('forearm'+shell, ({add,round}) => {
    add(loft([[-.29,.082,.08],[-.236,.102,.095],[-.21,.093,.09],
      [-.128,.107,.1],[-.044,.102,.114],[.034,.1,.103]]),shell);
    add(loft([[-.316,.079,.079],[-.269,.095,.09]]),graphite);
    round(webbing,0,-.364,0,.077,.106,.088);
    round(graphite,0,-.35,.063,.06,.061,.047);
  }));
  const stick = joint(elbow,0,-.36,.033,assemble('pole', ({add}) => {
    const tube = (r,y,h,c) => add(new THREE.CylinderGeometry(r,r,h,8),c,0,y,0);
    tube(.014,-.57,1.14,steel);
    tube(.019,-.352,.53,charcoal);
    tube(.022,-.43,.114,0xeb6528);
    tube(.034,.01,.256,webbing);
    tube(.038,.14,.036,bronze);
    tube(.026,-.63,.048,webbing);
    tube(.062,-1.064,.018,graphite);
    tube(.019,-1.136,.06,webbing);
  }));
  const wrist = new THREE.Group();
  wrist.position.copy(stick.position);
  elbow.add(wrist);
  return {shoulder,elbow,stick,wrist,side};
}

const lens = new THREE.BoxGeometry(.077,.041,.018);
const tail = new THREE.BoxGeometry(.038,.096,.007).translate(0,-.047,0);
const tape = new THREE.MeshStandardMaterial({ color: 0xef4520, roughness: .9 });
export function makeOutfit(color, loadout) {
  const body = new THREE.Group();
  const jacketMesh = jacket(color);
  const upper = joint(body,0,1.035,0,jacketMesh);
  const hoodMesh = hood(color);
  const headGroup = joint(upper,0,.838,0,hoodMesh);
  const maskPivot = new THREE.Group();
  headGroup.add(maskPivot);
  const headlamp = new THREE.Mesh(
    lens,
    new THREE.MeshStandardMaterial({ color: 0xfff3d4, emissive: 0xffe4a6, emissiveIntensity: 2.2, roughness: 0.15 }),
  );
  headlamp.position.set(0,.257,.295);
  headlamp.visible = false;
  headGroup.add(headlamp);

  const packMesh = pack(loadout);
  const bag = joint(upper,0,.373,-.316,packMesh);
  if (loadout === 'light') bag.scale.set(.86,.91,.83);
  if (loadout === 'heavy') {
    bag.position.y -= .04;
    bag.scale.set(1.065,1.02,1.12);
  }
  const ribbon = [];
  let anchor = bag;
  for (let i=0; i<3; i++) {
    anchor = i ? joint(anchor,0,-.092,0) : joint(anchor,-.134,.118,-.224);
    anchor.add(new THREE.Mesh(tail,tape));
    ribbon.push(anchor);
  }
  const legL = leg(body, 1);
  const legR = leg(body, -1);
  const armL = arm(upper, 1, color);
  const armR = arm(upper, -1, color);

  const baseColor = new THREE.Color(color);
  const findMeshes = (grp) => grp.children.filter((c) => c.isMesh);
  const outfit = {
    body, upper, headGroup, headlamp, maskPivot, bag, ribbon,
    legs: [legL, legR],
    arms: [armL, armR],
    color,
    loadout,
    _upgraded: false,
    _needsOwnShell: false,
    _ownShellMat: null,
    _fallbackShellMat: null,
    _lastWet: 0,
    _onUpgrades: [],
    onUpgrade(fn) {
      if (this._upgraded) { fn(this); return; }
      this._onUpgrades.push(fn);
    },
    enableOwnShell() {
      this._needsOwnShell = true;
      if (!this._upgraded && !this._fallbackShellMat && jacketMesh?.material) {
        this._fallbackShellMat = jacketMesh.material.clone();
        jacketMesh.material = this._fallbackShellMat;
      } else if (this._upgraded && !this._ownShellMat && hikerShellTemplateMat) {
        const own = getTintedShellMaterial(this.color).clone();
        own.needsUpdate = true;
        this._ownShellMat = own;
        const swapToOwn = (rootNode) => {
          rootNode?.traverse?.((n) => {
            if (!n.isMesh) return;
            const fn = (m) => (m?.name === 'Mat_Shell_Tint' ? own : m);
            if (Array.isArray(n.material)) n.material = n.material.map(fn);
            else n.material = fn(n.material);
          });
        };
        swapToOwn(upper);
      }
      return this._ownShellMat || this._fallbackShellMat;
    },
    setWetness(wet) {
      const w = Math.max(0, Math.min(1, Number(wet) || 0));
      this._lastWet = w;
      if (this._ownShellMat) {
        this._ownShellMat.color.copy(baseColor).multiplyScalar(1 - w * 0.34);
        this._ownShellMat.roughness = Math.max(0.24, 0.78 - w * 0.41);
      } else if (this._fallbackShellMat) {
        this._fallbackShellMat.color.setScalar(1 - w * 0.34);
      }
    },
    disposeOwnShell() {
      this._ownShellMat?.dispose?.();
      this._fallbackShellMat?.dispose?.();
      this._ownShellMat = null;
      this._fallbackShellMat = null;
    },
    _slots: {
      jacket:    { parent: upper,          fallback: [jacketMesh] },
      head:      { parent: headGroup,      fallback: [hoodMesh] },
      bag:       { parent: bag,            fallback: [packMesh] },
      armLUpper: { parent: armL.shoulder,  fallback: findMeshes(armL.shoulder) },
      armLFore:  { parent: armL.elbow,     fallback: findMeshes(armL.elbow) },
      armLPole:  { parent: armL.stick,     fallback: findMeshes(armL.stick) },
      armRUpper: { parent: armR.shoulder,  fallback: findMeshes(armR.shoulder) },
      armRFore:  { parent: armR.elbow,     fallback: findMeshes(armR.elbow) },
      armRPole:  { parent: armR.stick,     fallback: findMeshes(armR.stick) },
      legLThigh: { parent: legL.hip,       fallback: findMeshes(legL.hip) },
      legLShin:  { parent: legL.knee,      fallback: findMeshes(legL.knee) },
      legLBoot:  { parent: legL.ankle,     fallback: findMeshes(legL.ankle) },
      legRThigh: { parent: legR.hip,       fallback: findMeshes(legR.hip) },
      legRShin:  { parent: legR.knee,      fallback: findMeshes(legR.knee) },
      legRBoot:  { parent: legR.ankle,     fallback: findMeshes(legR.ankle) },
    },
  };
  if (hikerParts) applyBlenderUpgrade(outfit);
  else pendingOutfits.add(outfit);
  return outfit;
}
