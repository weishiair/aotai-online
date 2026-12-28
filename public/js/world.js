import { updateWeatherField, weatherUniforms, weatherGLSL } from './weather-field.js';
import { mountainSky } from '/shared/weather.js';
import { HIKER_HEIGHT } from './player.js';
import { rockCollision } from './rock-collision.js';
import {lakeReflection} from './reflection.js';
// 场景搭建：渲染器 / 天空 / 光照阴影 / 云 / 风雪 / 天气过渡
// v0.2 视觉细化：真实阴影、太阳光晕、双层风雪、山谷流雾、白茫茫暴风雪
import * as THREE from 'three';
import {lightSettlements} from './settlements.js';
import {lightAlpine,presets,savedQuality,weatherSurface} from './alpine.js';
import {renderBudget,savedRenderMode} from './render-budget.js';
import { groundY } from './relief.js';
import { groundCover,buildTerrain, buildTrailMarkers, buildWaypoints, buildRocks, buildTrees, buildCairns, buildGrass, createPlayerCairnObject } from './terrain.js';

const SUNNY = { fog: 0xd8e6f2, fogDen: 0.00085, sunI: 2.6, sunC: 0xffe9c4, hemiI: 1.25, exp: 1.18 };
const STORM = { fog: 0xd2dce4, fogDen: 0.072, sunI: 0.18, sunC: 0xd6dee6, hemiI: 0.46, exp: 0.92 };
const SUN_DIR = new THREE.Vector3(0.45, 0.55, 0.3).normalize();
const lerp = (a, b, t) => a + (b - a) * t;
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------- v0.7 电影感冷暖调色板（阴面清透天光蓝、阳面暖金白，远山层峦叠嶂） ----------------
// 时间轴：0=00:00，0.25=06:00，0.5=12:00，0.75=18:00
const DAY_KEYS = [
  { t: 0.000, sun: 0x86b0e4, sunI: 0.36, hSky: 0x2b4269, hGround: 0x0e141f, hemiI: 0.24, fog: 0x0c1526, fogDen: 0.0014, exp: 0.74, zen: 0x020612, mid: 0x091830, hor: 0x162740, cloud: 0x1e3046, water: 0x0e1b2e },
  { t: 0.229, sun: 0x90b6e8, sunI: 0.42, hSky: 0x355078, hGround: 0x161b24, hemiI: 0.32, fog: 0x182336, fogDen: 0.0013, exp: 0.80, zen: 0x061024, mid: 0x15294a, hor: 0x3d4158, cloud: 0x3a4658, water: 0x1a2738 },
  { t: 0.285, sun: 0xffc47d, sunI: 2.05, hSky: 0x8fb8e8, hGround: 0x5c4a3c, hemiI: 1.05, fog: 0xcfd9e4, fogDen: 0.00095, exp: 1.12, zen: 0x1f4382, mid: 0x6f99c8, hor: 0xf4b67c, cloud: 0xffe0b8, water: 0xd0b49c },
  { t: 0.333, sun: 0xfff5e4, sunI: 2.95, hSky: 0x92c2ff, hGround: 0x3b4454, hemiI: 0.94, fog: 0xcbe0f2, fogDen: 0.00072, exp: 1.18, zen: 0x1e4ea8, mid: 0x6ea9e2, hor: 0xe2eef8, cloud: 0xf4f7fa, water: 0xb8d8f0 },
  { t: 0.666, sun: 0xfff5e4, sunI: 2.95, hSky: 0x92c2ff, hGround: 0x3b4454, hemiI: 0.94, fog: 0xcbe0f2, fogDen: 0.00072, exp: 1.18, zen: 0x1e4ea8, mid: 0x6ea9e2, hor: 0xe2eef8, cloud: 0xf4f7fa, water: 0xb8d8f0 },
  { t: 0.6875, sun: 0xffd79b, sunI: 2.30, hSky: 0xaabbe0, hGround: 0x5c4a3e, hemiI: 1.18, fog: 0xd9d4cf, fogDen: 0.00088, exp: 1.15, zen: 0x26488a, mid: 0x8ca2c8, hor: 0xf4c295, cloud: 0xfae1c2, water: 0xd6c2ad },
  { t: 0.750, sun: 0xff8b4d, sunI: 1.75, hSky: 0x8c82b0, hGround: 0x4a332d, hemiI: 0.92, fog: 0xd6b09c, fogDen: 0.0011, exp: 1.08, zen: 0x242856, mid: 0x96677c, hor: 0xff9d64, cloud: 0xffc098, water: 0xdca88a },
  { t: 0.790, sun: 0xff9a62, sunI: 0.85, hSky: 0x5d577c, hGround: 0x2a2024, hemiI: 0.48, fog: 0x7b636b, fogDen: 0.0013, exp: 0.88, zen: 0x161738, mid: 0x4b3b5c, hor: 0xd67456, cloud: 0x8e6468, water: 0x5c4246 },
  { t: 0.8125, sun: 0x86b0e4, sunI: 0.36, hSky: 0x2b4269, hGround: 0x0e141f, hemiI: 0.24, fog: 0x0c1526, fogDen: 0.0014, exp: 0.74, zen: 0x020612, mid: 0x091830, hor: 0x162740, cloud: 0x1e3046, water: 0x0e1b2e },
  { t: 1.000, sun: 0x86b0e4, sunI: 0.36, hSky: 0x2b4269, hGround: 0x0e141f, hemiI: 0.24, fog: 0x0c1526, fogDen: 0.0014, exp: 0.74, zen: 0x020612, mid: 0x091830, hor: 0x162740, cloud: 0x1e3046, water: 0x0e1b2e },
].map(k => ({
  ...k,
  sun: new THREE.Color(k.sun), hSky: new THREE.Color(k.hSky), hGround: new THREE.Color(k.hGround),
  fog: new THREE.Color(k.fog), zen: new THREE.Color(k.zen), mid: new THREE.Color(k.mid),
  hor: new THREE.Color(k.hor), cloud: new THREE.Color(k.cloud), water: new THREE.Color(k.water),
}));
const STORM_ZEN = new THREE.Color(0x8b98a5), STORM_MID = new THREE.Color(0xb4bfc9), STORM_HOR = new THREE.Color(0xd2dce4);
const NIGHT_STORM_ZEN = new THREE.Color(0x060a12), NIGHT_STORM_MID = new THREE.Color(0x0b1522);
const NIGHT_STORM_HOR = new THREE.Color(0x121c2a), NIGHT_STORM_FOG = new THREE.Color(0x0c121b);
const NIGHT_STORM_SUN = new THREE.Color(0x8ea4bd), NIGHT_STORM_HEMI = new THREE.Color(0x1a2230);
const STORM_HEMI = new THREE.Color(0xb2bcc6);


export function initWorld(container, foothills) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const budget = renderBudget(savedRenderMode());
  let quality=savedQuality();
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = SUNNY.exp;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(SUNNY.fog, SUNNY.fogDen);
  const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.1, 9000);
  camera.layers.enable(1); // 标牌只对主镜头可见
  camera.position.set(-950, 120, 380);

  // 城镇与天空和 HUD 采用同一插值后的房间时刻。
  const dayInfo = { timeOfDay: 380 / 1440, dayLenSec: 480, nightMix: 0 };
  const dayColors = {
    sun: new THREE.Color(), hSky: new THREE.Color(), hGround: new THREE.Color(), fog: new THREE.Color(),
    zen: new THREE.Color(), mid: new THREE.Color(), hor: new THREE.Color(), cloud: new THREE.Color(), water: new THREE.Color(),
  };
  const dayNums = { sunI: 0, hemiI: 0, fogDen: 0, exp: 0 };
  function syncDayTime(dayTime, dayLenSec) {
    const t = Number(dayTime);
    if (!Number.isFinite(t)) return;
    const len = Number(dayLenSec);
    if (Number.isFinite(len) && len >= 20) dayInfo.dayLenSec = len;
    dayInfo.timeOfDay = ((t % 1) + 1) % 1;
  }
  function sampleDay(t, out, nums) {
    let i = 0;
    while (i < DAY_KEYS.length - 1 && t > DAY_KEYS[i + 1].t) i++;
    const a = DAY_KEYS[i], b = DAY_KEYS[Math.min(i + 1, DAY_KEYS.length - 1)];
    const k = a === b ? 0 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    out.sun.copy(a.sun).lerp(b.sun, k); out.hSky.copy(a.hSky).lerp(b.hSky, k);
    out.hGround.copy(a.hGround).lerp(b.hGround, k); out.fog.copy(a.fog).lerp(b.fog, k);
    out.zen.copy(a.zen).lerp(b.zen, k); out.mid.copy(a.mid).lerp(b.mid, k);
    out.hor.copy(a.hor).lerp(b.hor, k); out.cloud.copy(a.cloud).lerp(b.cloud, k);
    out.water.copy(a.water).lerp(b.water, k);
    nums.sunI = lerp(a.sunI, b.sunI, k); nums.hemiI = lerp(a.hemiI, b.hemiI, k);
    nums.fogDen = lerp(a.fogDen, b.fogDen, k); nums.exp = lerp(a.exp, b.exp, k);
  }
  const sunDir = new THREE.Vector3();
  const lightDir = new THREE.Vector3();
  const nightStormFog = new THREE.Color();
  const stormSun = new THREE.Color();
  const stormHemi = new THREE.Color(), twilight = new THREE.Color(0x92b9dc);


  // ---------------- 天空穹顶（三段渐变 + 油画高空流云卷云 + 太阳散射霞光） ----------------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      ...weatherUniforms,
      uLightning: { value: 0 },
      cZen: { value: new THREE.Color(0x1e4ea8) }, cMid: { value: new THREE.Color(0x6ea9e2) }, cHor: { value: new THREE.Color(0xe2eef8) },
      sZen: { value: new THREE.Color(0x4c5661) }, sMid: { value: new THREE.Color(0x77828d) }, sHor: { value: new THREE.Color(0xb6c0c9) },
      uSunColor: { value: new THREE.Color(0xffd9a0) },
      uCloudColor: { value: new THREE.Color(0xf4f7fa) },
      uHaze: { value: new THREE.Color() },
      uMist: { value: 0 }, uOvercast: { value: 0 },
      sunDir: { value: SUN_DIR }, uStorm: { value: 0 }, uDaylight: { value: 1 },
    },
    // The distant GLO-30 mesh can extend beyond the sky sphere's radius.
    // Both the main lens and the reflected view need the sky at far depth.
    vertexShader: `varying vec3 vP;
      void main(){
        vP = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww;
      }`,
    fragmentShader: `
      ${weatherGLSL}
      uniform float uLightning;
      uniform vec3 uHaze, cZen, cMid, cHor, sZen, sMid, sHor, uSunColor, uCloudColor, sunDir;
      uniform float uStorm, uDaylight, uMist, uOvercast;
      varying vec3 vP;
      float shash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float snoise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(shash(i), shash(i + vec2(1.0, 0.0)), f.x),
          mix(shash(i + vec2(0.0, 1.0)), shash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float sfbm(vec2 p) {
        float s = 0.0, a = 0.52;
        for (int i = 0; i < 4; i++) { s += a * snoise(p); p = p * 2.06 + vec2(7.3, 13.1); a *= 0.5; }
        return s;
      }
      void main(){
        vec3 dir = normalize(vP);
        float h = max(dir.y, 0.0);
        vec3 zen = mix(cZen, sZen, uStorm), mid = mix(cMid, sMid, uStorm), hor = mix(cHor, sHor, uStorm);
        vec3 col = h > 0.24 ? mix(mid, zen, smoothstep(0.24, 0.86, h)) : mix(hor, mid, smoothstep(0.0, 0.24, h));
        col=mix(col,mix(hor*.72,mid*.64,h),uOvercast*.76);
        // 地平线以下柔和过渡
        col = mix(col, hor * 0.94, smoothstep(0.0, 0.06, -dir.y));

        float sd = max(dot(dir, sunDir), 0.0);
        float dayGlow = smoothstep(-0.08, 0.16, sunDir.y);
        // 太阳方向地平线暖金霞光散射
        float horizonHaze = pow(sd, 4.5) * (1.0 - smoothstep(-0.02, 0.42, dir.y)) * smoothstep(-0.10, 0.05, dir.y);
        col += uSunColor * horizonHaze * 0.42 * (1.0 - uStorm * 0.85) * dayGlow;

        float amber = pow(sd,2.5) * (1.-smoothstep(.08,.55,sunDir.y)) * dayGlow * (1.-uStorm);
        col += vec3(.85,.31,.12)*amber*.36;

        // 高空油画流云与卷云（零额外 DrawCall，云边随太阳方向泛起金/银边）
        if (dir.y > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.22);
          vec2 drift = -uAirDrift*.0058;
          vec4 bank = weatherAtPoint(cameraPosition.xz + dir.xz*min(1900.,260./(h+.07)));
          float localCover = mix(uOvercast,bank.g,uWeatherEnabled*.85);
          float cum = sfbm(cuv * vec2(3.2,1.8) + drift);
          float cir = sfbm(vec2(cuv.x * 6.1, cuv.y * 1.58) - drift * 1.3 + vec2(3.7, 9.2));
          float wisps = sfbm(cuv * vec2(27.,12.) + drift*2.);
          cum += (wisps-.5)*.23;
          float cloudMask = smoothstep(0.46, 0.72, cum) * 0.94 + smoothstep(0.54, 0.82, cir) * 0.36;
          {
            float cloudBase=.49-.225*localCover;
            cloudMask=smoothstep(cloudBase,cloudBase+.17,cum+.12*(cir-.48))+.25*cloudMask;
          }
          cloudMask = clamp(cloudMask, 0.0, 1.0);
          float skyFade = smoothstep(0.02, 0.22, dir.y) * (1.0 - smoothstep(0.84, 0.99, dir.y));
          // 云顶受光暖色 + 云底冷蓝阴影 + 向阳金边
          vec3 cloudShade = mix(mid * 0.75, uCloudColor, 0.55);
          vec3 cloudRim = mix(uCloudColor, uSunColor * 1.15, pow(sd, 3.5) * 0.75 * dayGlow);
          vec3 cCol = vec3(.95,.43,.16)*amber + mix(cloudShade, cloudRim, smoothstep(0.35, 0.80, cum * 0.7 + pow(sd, 2.0) * 0.35));
          {
            float depth=smoothstep(.36,.69,cum+.15*localCover);
            vec3 underside=mix(mid*.66,uCloudColor*.54,.58);
            cCol=mix(cCol,underside,depth*(.21+.72*localCover));
            cCol*=1.-.51*bank.r*uWeatherEnabled;
            cCol+=vec3(.26,.38,.55)*uLightning*depth;
          }
          float vis = (0.18 + 0.82 * dayGlow) * (1.0 - uStorm * 0.65);
          col = mix(col, cCol, cloudMask * skyFade * 0.91 * vis);
        }

        // 太阳光盘与柔和逆光光晕
        col += uSunColor * (pow(sd, 650.0) * 1.9 + pow(sd, 28.0) * 0.34 + pow(sd, 6.0) * 0.12) * (1.0 - uStorm * 0.92) * dayGlow;
        // 视野尽头由外围高程瓦片给出。把天光渐变到山谷的雾色，在朝阳
        // 的方向留出透光带，避免飞高后见到一条平直的地平线。
        if (dir.y<.115) {
          float drift = .022*(snoise(dir.xz*7.3)-.5);
          float haze = 1.-smoothstep(-.048,.117,dir.y + drift);
          col = mix(col,uHaze,haze*(1.-.36*amber));
        }
        // 日轮、夜间月轮与沿银河倾角分布的弥散星云。
        col += vec3(1.,.91,.7) * smoothstep(.99968,.99979,sd) * dayGlow * (1.-uStorm)*(1.-uOvercast);
        float moon = max(0., dot(dir, -sunDir));
        float band = dot(dir, normalize(vec3(.26,.8,.54)));
        float dust = 0.;
        if (sunDir.y < 0. && abs(band)<.42) {
          vec2 galactic=vec2(dot(dir,normalize(vec3(.9,-.3,.01))),band);
          vec2 dustUV=galactic*vec2(6.,16.)+dir.z*3.;
          float gas=sfbm(dustUV), lanes=sfbm(dustUV*4.);
          band+=.087*(gas-.5);
          dust=(.3+gas)*(1.-.68*smoothstep(.37,.59,lanes)*exp(-band*band*480.));
        }
        col += (vec3(.48,.67,1.) * (smoothstep(.99945,.99962,moon) + .16*pow(moon,150.))
             + mix(vec3(.053,.074,.155),vec3(.12,.086,.12),dust*.65) * dust*dust * exp(-band*band*52.) * smoothstep(.015,.23,dir.y))
             * (1.-smoothstep(-.20,.0,sunDir.y)) * (1.-uStorm) * (1.-uOvercast);
        // Shafts hanging below approaching cloud bases. The same texture
        // darkens the mountains under the rain, including off-axis views.
        if (uWeatherEnabled>.5 && dir.y<.42) {
          vec2 bearing=dir.xz/max(.01,length(dir.xz));
          vec2 remote=cameraPosition.xz+bearing*1160.;
          vec4 bandWx=weatherAtPoint(remote);
          vec2 bankUV=(remote-uAirDrift)*.003+vec2(1.6,-2.9)*h;
          float ragged=sfbm(bankUV);
          float shaft=snoise(bankUV*6.+ragged+vec2(h,3.*h));
          float ceiling=.09+.25*ragged;
          float curtain=bandWx.r*(1.-smoothstep(ceiling-.09,ceiling+.09,h));
          float wisps=smoothstep(.21,.81,ragged+.12*shaft);
          vec3 falling=mix(uHaze,mid*.73, .12+wisps*.57);
          col=mix(col,falling,curtain*(.26+.49*wisps));
        }
        col+=vec3(.25,.34,.5)*uLightning*(1.-h);
        col=mix(col,uHaze,uMist*(1.-.12*h));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4200, 32, 16), skyMat);
  sky.renderOrder = 2; // 地表先写入深度，只计算可见天空片元
  scene.add(sky);

  // ---------------- 2350 颗高海拔星空（银河斜带加密） ----------------
  const starCount = 2350;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const galaxyAxis = new THREE.Vector3(0.26, 0.80, 0.54).normalize();
  const galaxyU = new THREE.Vector3(0, 1, 0).cross(galaxyAxis).normalize();
  const galaxyV = new THREE.Vector3().crossVectors(galaxyAxis, galaxyU).normalize();
  const sv = new THREE.Vector3(), starColor = new THREE.Color();
  for (let i = 0; i < starCount; i++) {
    if (i < 1320) {
      // 银河斜带：绕大圆分布 + 少量法向厚度
      const a = Math.random() * Math.PI * 2;
      const band = (Math.random() - 0.5) * 0.34;
      sv.copy(galaxyU).multiplyScalar(Math.cos(a)).addScaledVector(galaxyV, Math.sin(a)).addScaledVector(galaxyAxis, band);
    } else {
      const y = Math.random() * 0.96 + 0.04;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      sv.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    }
    if (sv.y < 0) sv.multiplyScalar(-1);
    sv.normalize().multiplyScalar(3800);
    starPos[i * 3] = sv.x; starPos[i * 3 + 1] = sv.y; starPos[i * 3 + 2] = sv.z;
    const warm = Math.random();
    starColor.setHSL(warm < 0.72 ? 0.58 : warm < 0.9 ? 0.55 : 0.09, warm < 0.72 ? 0.16 + Math.random() * 0.16 : 0.05, 0.72 + Math.random() * 0.25);
    starCol[i * 3] = starColor.r; starCol[i * 3 + 1] = starColor.g; starCol[i * 3 + 2] = starColor.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: 1.45, sizeAttenuation: false, vertexColors: true, transparent: true,
    opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
  });
  // The moon is in the sky shader. Suppress foreground star points on its disc.
  starMat.onBeforeCompile = shader => {
    shader.uniforms.solarAxis = skyMat.uniforms.sunDir;
    shader.vertexShader = 'uniform vec3 solarAxis;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `
        #include <project_vertex>
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww;
        if (dot(normalize(position),-solarAxis)>.99936) gl_Position=vec4(2.,2.,2.,1.);
      `);
  };
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.visible = false;
  scene.add(stars);


  // ---------------- 光照（方向光带大范围山体阴影，跟随焦点） ----------------
  const sun = new THREE.DirectionalLight(SUNNY.sunC, SUNNY.sunI);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -57; sc.right = 57; sc.top = 57; sc.bottom = -57; sc.near = 50; sc.far = 1500;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.000009;
  sun.shadow.normalBias = 0.022;
  scene.add(sun); scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xa8c8ff, 0x59493a, SUNNY.hemiI);
  scene.add(hemi);
  // 峡谷里的间接光，以及来自相机后方的天空反射，使背光的行者仍有轮廓。
  const bounce = new THREE.DirectionalLight(0xffedd8);
  scene.add(bounce, bounce.target);

  // ---------------- 世界物件 ----------------
  const terrain = buildTerrain(foothills);
  // 地形接收树/石/帐篷/人物/地标投影，关闭自投影避免粗 DEM 在日出低角斜射时产生斑驳阴影伪影
  terrain.castShadow = false;
  terrain.receiveShadow = true;
  scene.add(terrain);
  const markers = buildTrailMarkers();
  scene.add(markers.group);
  const { propGroup, districts, labelGroup, fireLights, fireFlames, emberSystems, lakeWater, tentGlowMats = [] } = buildWaypoints();
  scene.add(propGroup);
  scene.add(labelGroup);
  const rocks = buildRocks();
  scene.add(rocks.group);
  const collision = rockCollision(rocks.cliffs, propGroup);
  const stoneMaterials = new Set(rocks.cliffs.children.map(cell => cell.material));
  propGroup.traverse(obj => { if (obj.userData.solidRock) stoneMaterials.add(obj.material); });
  const trees = buildTrees(), cairns = buildCairns();
  const cover=groundCover();
  scene.add(trees,cairns,cover);

  // 只切开位于行者与镜头之间的近景遮挡物，镜头外的树和路标照常投影。
  const blockerMaterials = new Set();
  for (const objects of [propGroup, trees,cover,cairns, markers.group, rocks.group]) {
    objects.traverse(obj => {
      if (obj.material?.isMeshStandardMaterial) blockerMaterials.add(obj.material);
    });
  }
  const sight = { value: new THREE.Vector3() };
  for (const material of blockerMaterials) {
    const compile = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    const solid = stoneMaterials.has(material);
    material.customProgramCacheKey = () => (solid ? 'solid-' : 'cutaway-') + key;
    material.onBeforeCompile = shader => {
      compile(shader);
      weatherSurface(shader,false,solid);
      if (solid) return;
      shader.uniforms.uSight = sight;
      shader.fragmentShader = 'uniform vec3 uSight;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
        #include <clipping_planes_fragment>
        vec3 line = -(mat3(viewMatrix) * uSight);
        float t = dot(line,vViewPosition)/max(.001,dot(line,line));
        if (t > 0. && t < .94 && (length(vViewPosition) < .72 ||
            length(vViewPosition - t*line) < mix(.89,.44,t))) discard;
      `);
    };
  }
  const grass = buildGrass();
  scene.add(grass.mesh,grass.near);
  const detail = [...cover.children,...trees.children, ...grass.mesh.children, ...rocks.detail.children, ...rocks.cliffs.children];

  for(const cell of detail)cell.userData.total=cell.count;
  for(const cell of [...cover.children,...trees.children,...grass.mesh.children,...rocks.detail.children])cell.userData.thin=true;
  function setQuality(i){
    if(!presets[i])return;
    quality=i;
    const p=presets[i];
    budget.reset();
    const size=Math.min(renderer.capabilities.maxTextureSize,p.shadow);
    renderer.shadowMap.enabled=!!size;
    if(size!==sun.shadow.mapSize.x){
      sun.shadow.map?.dispose();
      sun.shadow.map=null;
      sun.shadow.mapSize.set(size,size);
    }
    for(const cell of detail)if(cell.userData.thin)cell.count=Math.ceil(cell.userData.total*p.density);
    resize();
  }
  // v0.6 Phase 4：玩家互助自建路标玛尼堆容器（几何与材质共享，全房同步）
  const playerCairnGroup = new THREE.Group();
  scene.add(playerCairnGroup);
  function syncPlayerCairns(list) {
    while (playerCairnGroup.children.length) playerCairnGroup.remove(playerCairnGroup.children[0]);
    if (!Array.isArray(list)) return;
    for (const c of list) {
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      playerCairnGroup.add(createPlayerCairnObject(c.x, c.z, c.id || 1));
    }
  }

  // Mist is integrated along the view ray in alpine.js. Flat cloud planes
  // intersected the hills at a fixed altitude, creating false shorelines.
  const reflect = lakeReflection(renderer,scene,camera,lakeWater,labelGroup);

  // ---------------- 双层风雪（远处细雪 + 近处大絮） ----------------
  function makeDotTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const dotTex = makeDotTexture();
  const fireGlow = new THREE.SpriteMaterial({
    map: dotTex, color: 0xff7724, blending: THREE.AdditiveBlending,
    depthWrite: false, transparent: true, opacity: 0.4
  });
  for (const light of fireLights) {
    const halo = new THREE.Sprite(fireGlow);
    halo.position.copy(light.position).y -= .45;
    halo.scale.set(6, 5, 1);
    scene.add(halo);
  }
  function makeSnow(count, size, opacity, box) {
    const geo = new THREE.BufferGeometry();
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = (Math.random() - 0.5) * box;
      arr[i * 3 + 1] = (Math.random() - 0.5) * box * 0.7;
      arr[i * 3 + 2] = (Math.random() - 0.5) * box;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      map: dotTex, size, transparent: true, opacity, depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    scene.add(pts);
    return { geo, count, box, pts, mat, baseOpacity: opacity, baseSize: size };
  }
  const snowFar = makeSnow(3000, 0.48, 0.86, 135);
  const snowNear = makeSnow(1150, 0.30, 0.82, 54);
  const hail = makeSnow(1150, .085, .95, 26);

  // Rain shares the same seeded front as the server-side weather sample.
  const rainCount = 4900;
  const rainGeometry = new THREE.BufferGeometry();
  // Each streak follows its velocity in world space, including when the camera turns.
  const rainPositions = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    const j = i * 6;
    rainPositions[j] = (Math.random() - .5) * 64;
    rainPositions[j + 1] = Math.random() * 36 - 6;
    rainPositions[j + 2] = (Math.random() - .5) * 64;
  }
  rainGeometry.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeometry.setDrawRange(0, 0);
  const rainMaterial = new THREE.LineBasicMaterial({
    color: 0xb9d5e8, transparent: true, opacity: .28, depthWrite: false,
  });
  const rain = new THREE.LineSegments(rainGeometry, rainMaterial);
  rain.frustumCulled = false;
  scene.add(rain);

  // ---------------- 高海拔山脊地吹雪烟（Spindrift：>3120m 自动掠过山脊，极强寒风氛围） ----------------
  const spinCount = 560;
  const spinBox = 140;
  const spinGeo = new THREE.BufferGeometry();
  const spinArr = new Float32Array(spinCount * 3);
  for (let i = 0; i < spinCount; i++) {
    spinArr[i * 3] = (Math.random() - 0.5) * spinBox;
    spinArr[i * 3 + 1] = (Math.random() - 0.5) * 26;
    spinArr[i * 3 + 2] = (Math.random() - 0.5) * spinBox;
  }
  spinGeo.setAttribute('position', new THREE.BufferAttribute(spinArr, 3));
  spinGeo.setDrawRange(0, 0);
  const spinMat = new THREE.PointsMaterial({
    map: dotTex, size: 3.4, color: 0xf0f6fc, transparent: true, opacity: 0.26, depthWrite: false, sizeAttenuation: true,
  });
  const spinPts = new THREE.Points(spinGeo, spinMat);
  spinPts.frustumCulled = false;
  scene.add(spinPts);

  function updateSpindrift(dt, m, fx, fy, fz, tintColor) {
    // A dry, wind-scoured ridge has nothing to blow into the air.
    const altFactor = weather.clearAir || weather.sample ? 0 : smooth01(135, 168.75, fy);
    const strength = Math.min(1.15, Math.max(altFactor * 0.72, m * 1.05));
    const active = Math.floor(spinCount * Math.min(1, strength));
    spinGeo.setDrawRange(0, active);
    if (active <= 0) return;
    spinMat.color.copy(tintColor);
    spinMat.opacity = 0.14 + strength * 0.22;
    spinMat.size = 3.4 + Math.min(1.2, Math.max(0, m - 0.55) * 3.2);
    const half = spinBox / 2;
    const wind = weather.sample?.wind;
    const vx = (wind?.x ?? 1) * (16 + strength * 28);
    const vz = (wind?.z ?? .34) * (16 + strength * 28);
    for (let i = 0; i < active; i++) {
      const j = i * 3;
      spinArr[j] += vx * dt;
      spinArr[j + 1] += Math.sin(fxTime * 2.2 + i * 0.7) * 2.8 * dt - 1.2 * dt;
      spinArr[j + 2] += vz * dt;
      if (spinArr[j] < fx - half || spinArr[j] > fx + half) spinArr[j] = fx - half + Math.random() * spinBox;
      if (spinArr[j + 2] < fz - half || spinArr[j + 2] > fz + half) spinArr[j + 2] = fz - half + Math.random() * spinBox;
      if (spinArr[j + 1] < fy - 14 || spinArr[j + 1] > fy + 22) spinArr[j + 1] = fy - 10 + Math.random() * 28;
    }
    spinGeo.attributes.position.needsUpdate = true;
  }

  function updateSnow(sys, dt, m, fx, fy, fz, mul, boost = 0) {
    const { geo, count, box, mat } = sys;
    // 只遍历/绘制当前可见的活跃粒子，晴天与薄雪时大幅减少 CPU 开销
    const activeCount = Math.floor(count * Math.min(1, m + boost * 0.35));
    geo.setDrawRange(0, activeCount);
    mat.opacity = Math.min(1, sys.baseOpacity * (0.55 + 0.55 * Math.min(1, m)));
    mat.size = sys.baseSize * (1 + Math.min(0.4, Math.max(0, m - 0.55) * 0.9));
    if (activeCount <= 0) return;
    const arr = geo.attributes.position.array;
    const wind = weather.sample?.wind;
    const speed = sys === hail ? 23 : (3 + 6 * m + 2.5 * m * m) * mul;
    const drift = wind ? wind.speed * mul : (6 + 14 * m + Math.max(0, m - .6) * 16) * mul * .7;
    const half = box / 2;
    for (let i = 0; i < activeCount; i++) {
      const j = i * 3;
      arr[j + 1] -= speed * dt;
      arr[j] += ((wind?.x ?? 1) + Math.sin(arr[j + 1] * .11 + i) * .27) * drift * dt;
      arr[j+2] += (wind?.z ?? 0) * drift * dt;
      // 每层独立环绕视点，避免小范围的近雪全部沉到镜头以下。
      const range = box * 0.7;
      if (Math.abs(arr[j + 1] - fy) > range / 2) {
        arr[j + 1] -= range * Math.round((arr[j + 1] - fy) / range);
      }
      // x/z 轴：相对焦点重映射（而非整格平移 ±box），玩家传送/瞬移后雪花在同一帧内立刻跟随
      if (arr[j] < fx - half || arr[j] > fx + half) arr[j] = fx - half + Math.random() * box;
      if (arr[j + 2] < fz - half || arr[j + 2] > fz + half) arr[j + 2] = fz - half + Math.random() * box;
    }
    geo.attributes.position.needsUpdate = true;
  }

  // ---------------- 天气状态 ----------------
  // target 跟随房间连续采样值。手动切换或观战跳转时也避免画面闪变。
  // 下方 update() 中的 mix 以 dt/3 的速率线性逼近 target，对 [0, 1] 内任意目标值都适用，无需新增机制。
  const weather = { mode:'trek', simSec:0, seed:0, label:'晴', frontCloud:0, mix:0, target:0, wetness:0, whiteout:0, thunder:0, crosswind:0 };
  const cStormFog = new THREE.Color(STORM.fog);
  const cStormSun = new THREE.Color(STORM.sunC);
  let fxTime = 0; // 篝火/火星/湖面/云海共享的动画时间（秒）

  let panorama = false;
  const projected = new THREE.Vector3();
  const orderedLabels = labelGroup.children.slice();
  const occupied = [];
  function setPanorama(hidden) {
    panorama = hidden;
    if (hidden) camera.layers.disable(1);
    else camera.layers.enable(1);
  }

  function update(dt, focus, feet, localAir) {
    terrain.userData.focus(feet);
    grass.update(feet,focus,presets[quality].density);
    for (const site of districts)
      site.visible = site.userData.center.distanceToSquared(focus) < (site.userData.drawRadius * presets[quality].range) ** 2;
    sight.value.copy(feet).sub(focus);
    sight.value.y += HIKER_HEIGHT * .65;
    const roaming=weather.mode==='roam';
    markers.setMode(weather.mode);
    cairns.userData.setMode(weather.mode);
    for (const cell of detail) {
      if(cell.userData.roamOnly && !roaming) { cell.visible=false; continue; }
      const bounds = cell.boundingSphere;
      cell.visible = bounds.center.distanceToSquared(focus) < (bounds.radius + (cell.userData.range || 160)*presets[quality].range) ** 2;
    }
    updateWeatherField(weather);
    const wx = weather.sample;
    const wind = wx?.wind;
    const windMix = Math.min(1, (wind?.gust || 0)/22);
    const dir = Math.sign(weather.target - weather.mix);
    weather.mix += dir * Math.min(Math.abs(weather.target - weather.mix), dt / 3);
    // Local warnings may start ahead of the wider weather event.
    const ambient = {whiteout:wx?.blowing, thunder:wx?.thunder, crosswind:wx?.crosswind};
    for (const key of ['whiteout','thunder','crosswind']) {
      const target=Math.max(localAir?.[key]||0, ambient[key]||0);
      weather[key]=THREE.MathUtils.damp(weather[key],target,target>weather[key]?2.6:1.74,dt);
      if (Math.abs(target-weather[key])<.001)weather[key]=target;
    }
    const {whiteout,thunder,crosswind}=weather;
    const front = weather.mix * weather.mix * (3 - 2 * weather.mix);
    const falling = wx ? (wx.on ? front : 0) : front;
    const rainTarget = wx?.ground.wet ?? (front * (weather.liquid ?? 0));
    weather.wetness = THREE.MathUtils.damp(weather.wetness, rainTarget, rainTarget > weather.wetness ? 1.4 : .06, dt);
    const m = Math.max(front,whiteout*.79,thunder*.57);
    const snowMix = weather.precipKind === 'hail' ? 0 : falling * (1 - weather.liquid);
    const snowCover = wx?.ground.snow ?? Math.max(snowMix,whiteout);
    const squall = Math.max(snowMix,whiteout*.55);
    const flashAge = (weather.simSec + 1.93) % 7.6;
    const flash = weather.reducedMotion ? 0 : thunder * Math.exp(-flashAge*9);

    const tod = dayInfo.timeOfDay;
    sampleDay(tod, dayColors, dayNums);
    // 太阳轨迹：06:00 正东地平线，12:00 高悬，18:00 正西落下；夜间改由相反方向的月光照明
    const theta = (tod - 0.25) * Math.PI * 2;
    sunDir.set(Math.cos(theta), Math.sin(theta), 0.28).normalize();
    // 时间轴日照曲线：05:30→08:00 渐亮，16:30→19:30 渐暗（夜晚从 19:30 开始）
    const dayUp = smooth01(0.229, 0.333, tod);
    const dayDown = 1 - smooth01(0.6875, 0.8125, tod);
    const daylight = Math.min(dayUp, dayDown);
    dayInfo.nightMix = 1 - daylight;
    lightSettlements(dayInfo.nightMix,fxTime);
    // Use the shared simulation clock so sleeping, rejoining and spectating
    // keep the same cloud phase. These passing clouds carry no hazard.
    const skyTime=weather.simSec;
    const rawAir = wx?.sky ?? mountainSky(weather.seed,skyTime,feet,Math.max(weather.frontCloud,front));
    const air = weather.clearAir ? { ...rawAir, overcast: 0.04, moisture: 0.04, fog: 0, layer: 40, label: '晴' } : rawAir;
    const {overcast,fog} = air;
    weather.label = air.label;
    lightAlpine(quality,skyTime,sunDir,daylight,m,dayColors,roaming,air,weather.wetness,snowCover);
    lightDir.copy(sunDir);
    if (sunDir.y < 0.10 && daylight > 0.15) {
      lightDir.y = 0.12; // 黄昏：仍用西边低角度暖光，保留长山脊投影
    } else if (sunDir.y < 0) {
      lightDir.multiplyScalar(-1); // 入夜：改由相反方向的月光照明
    }
    if (lightDir.y < 0.08) lightDir.y = 0.08;
    lightDir.normalize();

    // 底层昼夜色 → 与暴风雪灰蓝/深夜色按日照程度混合
    nightStormFog.copy(NIGHT_STORM_FOG).lerp(cStormFog, daylight);
    scene.fog.density = Math.max(lerp(dayNums.fogDen * .34, STORM.fogDen, front),
      whiteout*.12, thunder*.0087);
    scene.fog.color.copy(dayColors.fog).lerp(nightStormFog, m);
    stormSun.copy(NIGHT_STORM_SUN).lerp(cStormSun, daylight);
    sun.color.copy(dayColors.sun).lerp(stormSun, m);
    sun.intensity = lerp(dayNums.sunI, STORM.sunI * (0.25 + 0.75 * daylight), m);
    stormHemi.copy(NIGHT_STORM_HEMI).lerp(STORM_HEMI, daylight);
    hemi.color.copy(dayColors.hSky).lerp(stormHemi, m);
    hemi.groundColor.copy(dayColors.hGround);
    hemi.intensity = lerp(dayNums.hemiI, STORM.hemiI * (0.25 + 0.75 * daylight), m);
    renderer.toneMappingExposure = lerp(dayNums.exp, STORM.exp * (0.5 + 0.5 * daylight), m);

    const openness = smooth01(-0.13, 0.25, sunDir.y);
    hemi.color.lerp(twilight, (1 - openness) * 0.65);
    hemi.intensity += .71 - .50 * daylight;
    bounce.intensity = (0.29 + 0.46 * openness) * (1 - m * 0.32);
    bounce.color.set(0x9ac5f8).lerp(dayColors.cloud, openness * 0.68);
    camera.getWorldDirection(bounce.position).multiplyScalar(-18).add(focus);
    bounce.position.y = focus.y + 12;
    bounce.position.z -= 8;
    bounce.target.position.copy(focus);
    const night = 1 - daylight;
    renderer.toneMappingExposure += .15 * night;
    const bank = overcast * (1-m);
    sun.intensity *= (1-.64*bank)*(1-.88*fog);
    hemi.intensity *= 1 + (.12*daylight-.18*night)*bank;
    // 夜间主要压低中远景对比，头灯和近处交互不变。局地白化仍可覆盖普通山雾。
    scene.fog.density *= 1-.31*(1-m)*daylight;
    scene.fog.density += (.00031*bank + .00054*night + .014*fog*fog)*(1-m);
    scene.fog.color.lerp(nightStormFog,Math.min(1,bank*.42+fog*.5));
    if (wx) {
      // Exp2 reaches about 5% contrast at the simulated sight distance.
      const obscured = Math.min(.59, 13.85/wx.visibility);
      scene.fog.density = Math.max(obscured,whiteout*.12,thunder*.004,
        dayNums.fogDen*.29 + .00033*bank + .00056*night);
    }
    hemi.intensity += flash*1.6;
    scene.fog.color.lerp(dayColors.cloud,flash*.46);
    skyMat.uniforms.uLightning.value = flash;
    // 天空穹顶颜色/太阳位置——昼夜与暴风雪全联动
    skyMat.uniforms.cZen.value.copy(dayColors.zen);
    skyMat.uniforms.cMid.value.copy(dayColors.mid);
    skyMat.uniforms.cHor.value.copy(dayColors.hor);
    skyMat.uniforms.sZen.value.copy(NIGHT_STORM_ZEN).lerp(STORM_ZEN, daylight);
    skyMat.uniforms.sMid.value.copy(NIGHT_STORM_MID).lerp(STORM_MID, daylight);
    skyMat.uniforms.sHor.value.copy(NIGHT_STORM_HOR).lerp(STORM_HOR, daylight);
    skyMat.uniforms.uStorm.value = m;
    skyMat.uniforms.sunDir.value.copy(sunDir);
    skyMat.uniforms.uSunColor.value.copy(dayColors.sun);
    skyMat.uniforms.uCloudColor.value.copy(dayColors.cloud);
    skyMat.uniforms.uMist.value = Math.max(fog, whiteout, smooth01(.015,.13,scene.fog.density));
    skyMat.uniforms.uOvercast.value = overcast;
    skyMat.uniforms.uHaze.value.copy(scene.fog.color);
    skyMat.uniforms.uSunColor.value.multiplyScalar(1-.84*overcast);
    skyMat.uniforms.uDaylight.value = daylight;

    // 同步风吹高山草浪的光照、风力、挂雪与雾效
    if (grass && grass.uniforms) {
      grass.uniforms.uTime.value = fxTime;
      grass.uniforms.uWind.value = Math.max(windMix, m, crosswind);
      grass.uniforms.uWindDir.value.set(wind?.x ?? 1,wind?.z ?? 0);
      if (grass.uniforms.uSnow) grass.uniforms.uSnow.value = snowCover;
      grass.uniforms.uSunDir.value.copy(lightDir);
      grass.uniforms.uSunColor.value.copy(sun.color);
      grass.uniforms.uSunIntensity.value = sun.intensity;
      grass.uniforms.uHemiSky.value.copy(hemi.color);
      grass.uniforms.uHemiGround.value.copy(hemi.groundColor);
      grass.uniforms.uHemiIntensity.value = hemi.intensity;
      grass.uniforms.uFogColor.value.copy(scene.fog.color);
      grass.uniforms.uFogDensity.value = scene.fog.density;
    }

    // 阴影灯 + 天空跟随焦点
    // 阴影灯 x/z 按 4 世界单位取整吸附（y 仍跟随焦点），避免阴影相机逐帧抖动造成边缘闪烁
    const sx = Math.round(focus.x / 4) * 4, sz = Math.round(focus.z / 4) * 4;
    sun.target.position.set(sx, focus.y, sz);
    sun.position.set(sx + lightDir.x * 520, focus.y + lightDir.y * 520, sz + lightDir.z * 520);
    sky.position.copy(focus);
    stars.position.copy(focus);
    const starOpacity = smooth01(0.74, 0.99, dayInfo.nightMix) * (1 - m * 0.94) * (1 - .98*overcast);
    starMat.opacity = starOpacity;
    stars.visible = starOpacity > 0.02;

    // ---------------- v0.6 动态自然效果：篝火摇曳 / 火星上升 / 湖面微澜 / 云海漂移 ----------------
    fxTime += dt;
    // 所有路桩共享同一面分段布条，只需更新一次顶点。
    const cloth = markers.ribbonGeo.attributes.position;
    const flutter = Math.max(windMix, m);
    for (let i = 0; i < cloth.count; i++) {
      const x = cloth.getX(i);
      cloth.setZ(i,x*(.13+.13*flutter)*Math.sin(11*x - fxTime*(5+6*flutter)));
    }
    cloth.needsUpdate = true;

    // 篝火点光自然闪烁（24 ± 5，各营地相位错开）；火舌轻微跳动；夜间营地帐篷透出温暖内光
    // Camp light radii do not overlap. Keep a constant shader light count
    // and retain the flame, emissive tents and glow sprites for distant camps.
    let nearest = 0;
    for (let i = 1; i < fireLights.length; i++) {
      if (fireLights[i].position.distanceToSquared(focus) < fireLights[nearest].position.distanceToSquared(focus)) nearest = i;
    }
    for (let i = 0; i < fireLights.length; i++) {
      fireLights[i].visible = i === nearest;
      fireLights[i].intensity = (24 + Math.sin(fxTime * 9 + i * 1.7) * 5) * (1 + dayInfo.nightMix * 0.65);
    }
    fireGlow.opacity = (0.19 + dayInfo.nightMix * .42) * (1 + .08*Math.sin(fxTime * 7));
    const tentGlow = smooth01(0.35, 0.85, dayInfo.nightMix) * 0.55;
    for (const tm of tentGlowMats) {
      tm.emissiveIntensity = tentGlow * (0.92 + 0.08 * Math.sin(fxTime * 3.2));
    }
    for (const f of fireFlames) {
      const p = Math.sin(fxTime * 10 + f.phase);
      f.mesh.scale.set(1 + p * 0.05, 1 + p * 0.12, 1 + p * 0.05).multiplyScalar(.46);
      f.mesh.rotation.z = (f.baseRz != null ? f.baseRz : 0.06) + Math.sin(fxTime * 7 + f.phase) * 0.06;
      f.mesh.position.y = f.baseY + p * 0.045;
    }

    // 火星缓缓上升循环（18 颗/营地，逐点相位不同）
    for (const sys of emberSystems) {
      const attr = sys.points.geometry.attributes.position;
      const arr = attr.array;
      for (let i = 0; i < sys.phase.length; i++) {
        const cycle = 1.0;
        const prog = ((sys.phase[i] / (Math.PI * 2) + fxTime * sys.speed[i]) % cycle);
        const j = i * 3;
        arr[j] = sys.base[j] + Math.sin(fxTime * 1.5 + sys.phase[i]) * 0.18 * prog;
        arr[j + 1] = sys.fireY + 0.35 + prog * 2.2;
        arr[j + 2] = sys.base[j + 2] + Math.cos(fxTime * 1.2 + sys.phase[i]) * 0.16 * prog;
      }
      attr.needsUpdate = true;
    }

    // 大爷海湖面：时间推进 + 风雪影响
    if (lakeWater && lakeWater.material && lakeWater.material.uniforms) {
      lakeWater.material.uniforms.uTime.value = fxTime;
      lakeWater.material.uniforms.uStorm.value = Math.max(m, windMix*.78);
      lakeWater.material.uniforms.uLakeIce.value = wx?.lakeIce ?? 0;
      lakeWater.material.uniforms.uLakeWind.value.set(wind?.x ?? 1,wind?.z ?? 0);
      lakeWater.material.uniforms.uSunDir.value.copy(sunDir);
      lakeWater.material.uniforms.uSkyColor.value.copy(dayColors.water);
    }


    // 航点文字牌：按与相机距离柔和淡入淡出（近处不贴脸，远处不糊成团，暴风雪缩短可见距离）
    if (labelGroup) {
      camera.updateMatrixWorld();
      orderedLabels.sort((a,b) => a.position.distanceToSquared(focus) - b.position.distanceToSquared(focus));
      occupied.length = 0;
      for (const sprite of orderedLabels) {
        const wp = sprite.userData && sprite.userData.worldPos;
        if (!wp) continue;
        const d = wp.distanceTo(focus);
        // 避免航点文字被前方山体裁成半截。
        projected.copy(wp).project(camera);
        const top = innerWidth < 769 ? 145 : 92;
        let blocked = projected.y > 1 - 2 * (top + 38) / innerHeight || projected.z > 1;
        if (!blocked && d < 340) {
          for (let step = 1; step < 24; step++) {
            const f = step / 24;
            if (groundY(lerp(focus.x,wp.x,f),lerp(focus.z,wp.z,f)) > lerp(focus.y,wp.y,f)) {
              blocked = true; break;
            }
          }
        }
        // 近处 16~30 淡出；锋面白毛风缩至 22~36，局地 whiteout 缩至 8~16。
        const farClear = lerp(lerp(220, 22, front), 8, whiteout);
        const farEnd = lerp(lerp(340, 36, front), 16, whiteout);
        const opacity = Math.min(smooth01(16, 30, d), 1 - smooth01(farClear, farEnd, d));
        // 保持远处文字的最小阅读尺寸，近距离不糊满屏。
        const height = Math.max(1.4, d * 0.048);
        sprite.scale.set(height * sprite.userData.aspect, height, 1);
        sprite.material.opacity = opacity;
        sprite.visible = !panorama && !blocked && opacity > 0.02 && (!wx || d*8 < wx.visibility);
        if (sprite.visible) {
          // 相邻航点投影重叠时保留更近的一个。
          const size = height * camera.projectionMatrix.elements[5] * innerHeight /
            (2 * Math.max(.1, camera.position.distanceTo(wp)));
          const x = projected.x * innerWidth / 2;
          const y = projected.y * innerHeight / 2 + size / 2;
          sprite.visible = !occupied.some(p =>
            Math.abs(p.x-x) < (size+p.size)*1.48 && Math.abs(p.y-y) < (size+p.size)*.6);
          if (sprite.visible) occupied.push({ x, y, size });
        }
      }
    }

    // 风雪与高海拔山脊地吹雪烟
    updateSnow(snowFar, dt, squall, focus.x, focus.y, focus.z, 1, whiteout * 0.5);
    updateSnow(snowNear, dt, squall, focus.x, focus.y, focus.z, 2.0, whiteout * 0.8);
    updateSpindrift(dt, wx?.blowing ?? Math.max(squall,crosswind,whiteout), focus.x, focus.y, focus.z, dayColors.cloud);
    updateSnow(hail, dt, weather.precipKind === 'hail' ? falling : 0, focus.x, focus.y, focus.z, .45);
    const rainMix = falling * (weather.liquid || 0);
    rain.position.set(focus.x, focus.y, focus.z);
    const rainActive = Math.floor(rainCount * rainMix * (1 - whiteout * .65));
    rainGeometry.setDrawRange(0, rainActive * 2);
    rainMaterial.opacity = .15 + rainMix * .27;
    const driftX = wind ? wind.x*wind.speed : (weather.windDirection || 1)*10;
    const driftZ = wind ? wind.z*wind.speed : 3;
    for (let i = 0; i < rainActive; i++) {
      const j = i * 6;
      rainPositions[j + 1] -= dt * 27;
      rainPositions[j] += dt * driftX;
      rainPositions[j + 2] += dt * driftZ;
      if (Math.abs(rainPositions[j])>32) rainPositions[j]-=64*Math.sign(rainPositions[j]);
      if (Math.abs(rainPositions[j+2])>32) rainPositions[j+2]-=64*Math.sign(rainPositions[j+2]);
      if (rainPositions[j + 1] < -5) {
        rainPositions[j + 1] = 26 + Math.random() * 5;
        rainPositions[j] = (Math.random() - .5) * 64;
        rainPositions[j + 2] = (Math.random() - .5) * 64;
      }
      const trace = .009 + (i % 13) * .0009;
      rainPositions[j + 3] = rainPositions[j] - driftX * trace;
      rainPositions[j + 4] = rainPositions[j + 1] + 27 * trace;
      rainPositions[j + 5] = rainPositions[j + 2] - driftZ * trace;
    }
    rainGeometry.attributes.position.needsUpdate = rainActive > 0;
    reflect(presets[quality].mirror);
  }

  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    const ratio = budget.ratio(innerWidth, innerHeight, devicePixelRatio, presets[quality].ratio);
    renderer.setDrawingBufferSize(innerWidth, innerHeight, ratio);
    renderer.domElement.style.width = innerWidth + 'px';
    renderer.domElement.style.height = innerHeight + 'px';
  }

  return { collision, budget, setQuality, get quality(){return quality},renderer, scene, camera, propGroup, labelGroup, waypointGroup: propGroup, weather, dayInfo, syncDayTime, syncPlayerCairns, setPanorama, update, resize };
}
