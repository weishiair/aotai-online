import * as THREE from 'three';
import { weatherUniforms, weatherGLSL } from './weather-field.js';
import { WORLD_W, WORLD_D } from '/shared/mountain.js';

// Nine-arcsecond Copernicus grid outside the playable area, in decimetres.
// The playable region spans 280 × 96 intervals centred on the middle post.
export const foothillsGrid = { w: 481, h: 289, across: 280, along: 96 };

export const alpineTables = [
  { name: 'ridgelight', label: '山脊光照', w: 1025, h: 513, repeat: false },
  { name: 'strata', label: '岩层纹理', w: 512, h: 512, repeat: true },
  { name: 'surface-cover', label: '卫星地表', w: 1025, h: 513, repeat: false },
];

function table({ w, h, repeat }, buffer) {
  const data = new Uint8Array(buffer);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export const presets = [
  {
    label: '流畅',
    ratio: 1,
    range: 0.52,
    density: 0.48,
    shadow: 0,
    steps: 0,
    mirror: 0,
    desc: '简化云雾和草木，关闭实时阴影',
  },
  {
    label: '标准',
    ratio: 1.25,
    range: 0.76,
    density: 0.74,
    shadow: 1024,
    steps: 3,
    mirror: 0,
    desc: '山体遮光、动态云影和近景阴影',
  },
  {
    label: '高画质',
    ratio: 1.65,
    range: 1,
    density: 1,
    shadow: 2048,
    steps: 6,
    mirror: 384,
    desc: '完整植被、山间流雾和湖面倒影',
  },
  {
    label: '极致',
    ratio: 2,
    range: 1.42,
    density: 1,
    shadow: 3072,
    steps: 12,
    mirror: 768,
    desc: '延长植被视距，精细光束、阴影和倒影',
  },
];
export function savedQuality() {
  try {
    const s = localStorage.getItem('aotai.scenery');
    if (s !== null && /^[0-3]$/.test(s)) return Number(s);
  } catch {}
  return matchMedia('(pointer:coarse)').matches ? 1 : 2;
}
export function bindQuality(world) {
  const menu = document.querySelector('#quality'),
    options = document.querySelector('#qualityOptions');
  for (const [i, p] of presets.entries()) {
    menu.add(new Option(p.label, String(i)));
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.label;
    b.addEventListener('click', () => select(i));
    options.appendChild(b);
  }
  function select(i, persist = true) {
    menu.value = String(i);
    world.setQuality(i);
    Array.from(options.children).forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
    document.querySelector('#qualityNote').textContent = presets[i].desc;
    if (persist)
      try {
        localStorage.setItem('aotai.scenery', String(i));
      } catch {}
  }
  menu.addEventListener('change', () => select(Number(menu.value)));
  select(savedQuality(), false);
}

const env = {
  ...weatherUniforms,
  uHorizon: { value: null },
  uField: { value: null },
  uCover: { value: null },
  uSunPath: { value: new THREE.Vector3() },
  uVapor: { value: new THREE.Color() },
  uTint: { value: new THREE.Color() },
  uSkyLight: { value: 1 },
  uTempest: { value: 0 },
  uCloudTime: { value: 0 },
  uRain: { value: 0 },
  uSnowCover: { value: 0 },
  uRoam: { value: 0 },
  uOvercast: { value: 0 },
  uLayer: { value: 100 },
  uMoisture: { value: 0 },
  uSteps: { value: 6 },
  uDetail: { value: 2 },
};
export function loadAlpine(resources) {
  [env.uHorizon.value, env.uField.value, env.uCover.value] = alpineTables.map(spec => table(spec, resources[spec.name]));
}
export function lightAlpine(quality, time, sun, day, storm, colors, roaming, air, rain = 0, snowCover = 0) {
  env.uSunPath.value.copy(sun);
  env.uVapor.value.copy(colors.cloud);
  env.uTint.value.copy(colors.sun);
  env.uSkyLight.value = day;
  env.uTempest.value = storm;
  env.uCloudTime.value = time;
  env.uRain.value = rain;
  env.uSnowCover.value = snowCover;
  env.uRoam.value = roaming ? 1 : 0;
  env.uOvercast.value = air.overcast;
  env.uLayer.value = air.layer;
  env.uMoisture.value = air.moisture;
  env.uSteps.value = presets[quality].steps;
  env.uDetail.value = quality;
}

// The same world-space cloud field shades the surface and modulates the
// scattered light along the eye ray. The player and path stay clear nearby.
const air = `
 ${weatherGLSL}
 uniform sampler2D uHorizon, uField, uCover;
 uniform vec3 uSunPath, uVapor, uTint;
 uniform float uSkyLight, uCloudTime, uTempest, uRain, uSnowCover, uDetail, uRoam, uOvercast, uLayer, uMoisture;
 uniform int uSteps;
 varying vec3 vAlpine;
 float cloudCover(vec3 p){
   vec2 uv=(p.xz+uSunPath.xz*(260.-p.y)*.63-uAirDrift)*.00054;
   vec2 n=texture2D(uField,uv).rg;
   return smoothstep(.39,.65,n.r*.82+n.g*.18);
 }
 vec4 reliefAt(vec3 p){
   vec2 uv=p.xz/vec2(${WORLD_W.toFixed(4)},${WORLD_D.toFixed(4)})+.5;
   return texture2D(uHorizon,(uv*vec2(1024.,512.)+.5)/vec2(1025.,513.));
 }
 vec4 coverAt(vec3 p){
   vec2 uv=p.xz/vec2(${WORLD_W.toFixed(4)},${WORLD_D.toFixed(4)})+.5;
   return texture2D(uCover,(uv*vec2(1024.,512.)+.5)/vec2(1025.,513.));
 }
 float horizonLight(vec4 ridge){
   float horizon=mix(ridge.g,ridge.r,smoothstep(-.12,.12,uSunPath.x));
   return smoothstep(horizon-.063,horizon+.074,uSunPath.y);
 }
 vec3 airLight(vec3 color,vec3 p){
   vec3 d=p-cameraPosition;
   float dist=length(d);
   if(dist<18. || uTempest>.92)return color;
   vec3 ray=d/max(dist,.1);
   float forwardSun=max(0.,dot(ray,uSunPath));
   float gold=(1.-smoothstep(.035,.52,uSunPath.y))*smoothstep(-.09,.08,uSunPath.y);
   float low=1.-smoothstep(34.,170.,(cameraPosition.y+p.y)*.5);
   float depth=1.-exp(-max(0.,dist-24.)*(.00073+.00028*low));
   vec3 scatter=mix(vec3(.106,.157,.26),vec3(.398,.582,.754),uSkyLight);
   // Successive valleys scatter more light behind the ridge. Tie the
   // distant GLO-30 strips into the horizon without washing out the crest.
   float valley=(1.-smoothstep(34.,149.,p.y))*smoothstep(120.,540.,dist);
   scatter+=vec3(.11,.085,.052)*valley*uSkyLight;
   scatter+=vec3(.42,.156,.045)*gold*pow(forwardSun,3.);
   color=mix(color,scatter,min(.97,depth*.86+.21*valley)*(1.-uTempest));
   // Fast quality still samples the cloud top. Only occlude terrain
   // below the bank, so ridges beyond the valley can break through it.
   if(dist>30. && cameraPosition.y>57.){
     float along=clamp((cameraPosition.y-uLayer)/max(.04,-ray.y),26.,dist);
     vec3 q=cameraPosition+ray*along;
     vec2 uv=(q.xz-uAirDrift)*.00162;
     vec2 broad=texture2D(uField,uv).rg;
     float detail=texture2D(uField,uv*3.37+broad*.18).g;
     float shape=.56*broad.x+.24*broad.y+.2*detail;
     float top=uLayer+98.*(shape-.5);
     float depthInCloud=1.-smoothstep(top-29.,top+15.,p.y);
     float bank=smoothstep(.36,.61,shape+.13*uMoisture+.06*clamp(q.z*.002,-1.,1.))
         *depthInCloud*smoothstep(36.,148.,dist)*smoothstep(57.,137.,cameraPosition.y)
         *smoothstep(-22.,8.,cameraPosition.y-uLayer)*(.12+.88*uMoisture)*smoothstep(.08,.48,uOvercast+uMoisture*.6);
     vec3 vapor=mix(scatter*.76,uVapor,.31+.67*smoothstep(.29,.68,shape));
     vapor+=gold*vec3(.32,.117,.038)*forwardSun*detail;
     color=mix(color,vapor,bank*.95*(1.-uTempest)*(.26+.74*uSkyLight));
     float blue=smoothstep(48.,620.,dist)*(.07+.19*uOvercast);
     color=mix(color,scatter,blue*(1.-uTempest)*uSkyLight);
   }
   if (uWeatherEnabled>.5 && dist>64.) {
     // Sample the far wall and the intervening valley separately. Vertically
     // streak the rain under a ragged edge; keep nearby rock detail intact.
     vec4 distant=weatherAtPoint(p.xz);
     vec4 middle=weatherAtPoint(cameraPosition.xz+d.xz*.56);
     float rain=max(distant.r,middle.r*.93);
     float bankDepth=max(distant.g,middle.g);
     vec2 column=(p.xz-uAirDrift*.75)*.009;
     vec2 noiseColumn=texture2D(uField,column).rg;
     float stripe=texture2D(uField,column*vec2(2.8,3.4)+p.y*.00086).g;
     float fall=rain*(.36+.44*stripe+.23*noiseColumn.r);
     float wall=smoothstep(64.,510.,dist)*smoothstep(.52,.94,bankDepth);
     color=mix(color,mix(scatter*.54,uVapor*.74,noiseColumn.g),wall*fall);
   }
   if(uSteps==0 || dist<46.)return color;
   float fogSum=0.,shaft=0.;
   float endD=min(dist,1720.);
   float seg=(endD-38.)/float(uSteps);
   float beam=pow(forwardSun,5.)*(.26+.74*gold)*smoothstep(-.02,.15,uSunPath.y);
   for(int i=0;i<12;i++){
     if(i>=uSteps)break;
     vec3 q=cameraPosition+ray*(38.+(float(i)+.5)*seg);
     vec2 drift=uAirDrift;
     vec2 uv=(q.xz-drift)*.00136;
     vec2 vap=texture2D(uField,uv,-1.).rg;
     float fine=texture2D(uField,uv*2.64+q.y*.0022+drift*.00073).g;
     float billow=vap.r*.68+vap.g*.14+fine*.18;
     float top=uLayer-32.+144.*(billow-.45)+10.*gold;
     float veil=1.-smoothstep(top-45.,top+29.,q.y);
     float ribbon=(1.-smoothstep(2.,18.,abs(q.y-uLayer+(vap.g-.5)*63.)))*smoothstep(.44,.65,billow);
     float moisture=veil*smoothstep(.355,.685,billow)+ribbon*.37;
     fogSum+=moisture;
     if(beam>.018)shaft+=(1.-cloudCover(q))*(.42+moisture);
   }
   float fog=(1.-exp(-fogSum*seg*.0032))*smoothstep(46.,171.,dist)*smoothstep(.08,.55,uOvercast+uMoisture*.7);
   vec3 mist=mix(scatter,uVapor,.61)+gold*vec3(.21,.055,.014)*forwardSun;
   color=mix(color,mist,fog*(1.-uTempest)*.86);
   color+=uTint*beam*(1.-exp(-shaft*seg*.0029))*.32*(1.-uTempest);
   return color;
 }
`;
export function weatherSurface(shader, terrain = false, wettable = terrain) {
  Object.assign(shader.uniforms, env);
  shader.vertexShader =
    'varying vec3 vAlpine;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      `
   #include <project_vertex>
   vec4 alpineWorld=vec4(transformed,1.);
   #ifdef USE_INSTANCING
   alpineWorld=instanceMatrix*alpineWorld;
   #endif
   vAlpine=(modelMatrix*alpineWorld).xyz;
 `,
    );
  shader.fragmentShader =
    air +
    shader.fragmentShader
      .replace(
        '#include <lights_fragment_end>',
        `
   #include <lights_fragment_end>
   vec4 ridgeLight=reliefAt(vAlpine);
   float cover=cloudCover(vAlpine);
   float sunlight=horizonLight(ridgeLight);
   float fadeSky=uSkyLight*(1.-uTempest);
   float sunlightMask=(1.-.43*cover)*mix(.43,1.,sunlight);
   {
     float passing=smoothstep(.15,.91,cover+.6*uOvercast);
     sunlightMask*=1.-.48*passing;
     reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.79,.87,1.),passing*fadeSky);
   }
   reflectedLight.directDiffuse*=mix(vec3(1.),mix(vec3(.68,.8,1.),vec3(1.),sunlight)*sunlightMask,fadeSky);
   reflectedLight.indirectDiffuse*=1.-ridgeLight.b*(.35+.18*step(1.5,uDetail));
   float alpineGlow=(1.-smoothstep(.04,.4,uSunPath.y))*smoothstep(-.08,.1,uSunPath.y);
   reflectedLight.directDiffuse*=mix(vec3(1.),vec3(1.69,1.12,.83),alpineGlow*sunlight*(1.-uTempest));
 `,
      )
      .replace(
        '#include <fog_fragment>',
        `
   gl_FragColor.rgb=airLight(gl_FragColor.rgb,vAlpine);
   #include <fog_fragment>
 `,
      );
  if (!wettable) return;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <roughnessmap_fragment>', `
      vec4 regional = weatherAtPoint(vAlpine.xz);
      float regionalBlend=uWeatherEnabled*smoothstep(18.,160.,length(vAlpine.xz-cameraPosition.xz));
      float moisture=mix(uRain,regional.a,regionalBlend);
      float groundRain=moisture*(.72+.28*sin(vAlpine.x*.043+vAlpine.z*.031));
      float wetPattern=sin(vAlpine.x*.47+sin(vAlpine.z*.29))*sin(vAlpine.z*.36);
      float puddle=smoothstep(.3,.76,wetPattern)*smoothstep(.24,.86,moisture);
      diffuseColor.rgb*=1.-groundRain*(.16+puddle*.28);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.22,.24),puddle*groundRain*.32);
      #include <roughnessmap_fragment>
      float glaze=uIce*smoothstep(-.28,.56,wetPattern)*(1.-regionalBlend);
      roughnessFactor=mix(roughnessFactor,.18,max(glaze,groundRain*(.48+puddle*.52)));
    `);
  if (!terrain) return;
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    `
   #include <normal_fragment_maps>
   vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
   vec3 a=cross(dy,normal), b=cross(normal,dx);
   float det=dot(dx,a);
   vec3 perturb=sign(det)*(dFdx(rockBump)*a+dFdy(rockBump)*b)/max(.0000001,abs(det));
   normal=normalize(normal-perturb/max(1.,length(perturb)*4.));
 `,
  );
}
