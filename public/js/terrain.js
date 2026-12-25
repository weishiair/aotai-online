import { buildSettlements } from './settlements.js';
import {weatherSurface} from './alpine.js';
import { STORY_NODES } from '/shared/sites.js';
import {project} from '/shared/progress.js';
// 地形与地貌建模（v0.6 精修版）：真实 DEM 高度场 + 多尺度花岗岩纹理
// 地标专属建模（白起庙石台 / 鳌山导航架 / 药王庙巨石龛 / 雷公庙遗址 / 万仙阵尼玛堆 /
// 拔仙台石碑经幡 / 大爷海冰斗湖与栈台）
// 穹顶抗风帐篷 / 4层冷杉与太白红杉林 / 削切棱角花岗岩石海 / 红布条玛尼堆
import * as THREE from 'three';
import { landscape } from './tiles.js';
import { groundY, waterY } from './relief.js';
import { heightAt, shoreRadius, lakePoint, lakeShoreDistance, LAKE_CENTER, SUMMIT_FRAME, summitLocal } from '/shared/height.js';
import { WAYPOINTS, SCENIC_LANDMARKS, ROUTE_SAMPLES, WORLD_W, WORLD_D, ALT_SCALE, byId, byScenicId, branches, trails, ROUTE_LENGTH, headingAt, routePointByDist } from '/shared/mountain.js';
import { tentFabric } from './fabric.js';
import { makeTextSprite } from './sprites.js';

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------------- 确定性伪随机（固定种子，多人看到的植被/碎石分布一致） ----------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seededRand(seed) { return mulberry32(seed); }

// ---------------- 噪声 ----------------
function hash2(i, j) {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct = 4) {
  let s = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(x * freq, y * freq); norm += amp; amp *= 0.5; freq *= 2.03; }
  return (s / norm) * 2 - 1;
}
// Shared 九重石海 downslope scree-band wave (matches mountainMaterial GLSL orientation & phase exactly)
function screeBandVal(x, z) {
  const u = (0.82 * x + 0.57 * z) * 0.038;
  const v = (-0.57 * x + 0.82 * z) * 0.038;
  const warp = 1.65 * Math.sin(x * 0.0085 + z * 0.0052) + 0.95 * Math.cos(x * 0.0048 - z * 0.011);
  return Math.sin(v * 1.65 + warp) + 0.52 * Math.sin(v * 3.15 - u * 0.72 + warp * 0.65);
}
// One texel spans the same distance in both axes. Include both variants
// and allow a clear rim so ClampToEdge cannot paint the whole mountainside.
const maskW = 8192, maskH = 4096;
const bounds = trails.flat().reduce((a,[x,,z]) =>
  [Math.min(a[0],x),Math.min(a[1],z),Math.max(a[2],x),Math.max(a[3],z)],
  [Infinity,Infinity,-Infinity,-Infinity]);
const xOrigin = Math.floor(bounds[0]-20), zOrigin = Math.floor(bounds[1]-20);
const px = Math.max((bounds[2]+20-xOrigin)/maskW,(bounds[3]+20-zOrigin)/maskH);
function trailMask() {
  const width=maskW, height=maskH;
  const data = new Uint8Array(width * height);
  for(const line of trails)for(let i=1;i<line.length;i++){
    const [x,,z]=line[i-1],[bx,,bz]=line[i];
    const dx = bx - x, dz = bz - z;
    const r = 1.02 + .14 * Math.sin(i * .86);
    const left = Math.floor((Math.min(x, bx) - xOrigin - r) / px);
    const top = Math.floor((Math.min(z, bz) - zOrigin - r) / px);
    for (let row = top; row * px < Math.max(z, bz) - zOrigin + r; row++) {
      for (let col = left; col * px < Math.max(x, bx) - xOrigin + r; col++) {
        const u = (col + 0.5) * px + xOrigin - x, v = (row + 0.5) * px + zOrigin - z;
        const t = THREE.MathUtils.clamp((u * dx + v * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(u - dx * t, v - dz * t);
        const j = row * width + col;
        data[j] = Math.max(data[j], 255 * (1 - smoothstep(.16, r, d)));
      }
    }
  }
  const mask = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  mask.magFilter = THREE.LinearFilter;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.generateMipmaps = true;
  mask.needsUpdate = true;
  return mask;
}

const stone = new THREE.Texture();
export function setStoneImage(image) {
  stone.image = image;
  stone.needsUpdate = true;
}
stone.colorSpace = THREE.SRGBColorSpace;
stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
stone.anisotropy = 4;

function mountainMaterial() {
  const mask = trailMask();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.94 });
  mat.userData.feet = new THREE.Vector3();
  const pPlane = byId.plane, pPyr = byId.pyramid, pScree = byId.scree, pPlat = byId.plateau, pSum = byId.summit;
  const bStart = routePointByDist(pPlane.s + 145), bEnd = routePointByDist(pPlane.s + 515);
  const {rib2, rib3} = byScenicId;
  const pyrBack = routePointByDist(pPyr.s - 40), pyrFwd = routePointByDist(pPyr.s + 40);
  const pFx = pyrFwd.x - pyrBack.x, pFz = pyrFwd.z - pyrBack.z;
  const f1 = (n) => Number(n).toFixed(1);
  mat.onBeforeCompile = shader => {
    shader.uniforms.uStone = { value: stone };
    shader.uniforms.uPath = { value: mask };
    shader.uniforms.uFeet = { value: mat.userData.feet };
    shader.vertexShader = 'varying vec3 terrainPos, faceNorm; varying float cliff;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n terrainPos = position; faceNorm=normal; cliff=1.-normal.y;'
    );
    shader.fragmentShader = `
      varying vec3 terrainPos, faceNorm; varying float cliff;
      uniform sampler2D uStone, uPath;
      uniform vec3 uFeet;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 ground = terrainPos.xz;
      vec2 mapUV = (ground-vec2(${xOrigin}.0,${zOrigin}.0))/vec2(${maskW*px},${maskH*px});
      float path = texture2D(uPath,mapUV).r;
      float altitude=terrainPos.y*8.+2000.;
      float range=length(terrainPos-cameraPosition);
      float nearDetail=1.-smoothstep(12.,72.,range);
      vec3 face=normalize(faceNorm);
      vec3 weight=face*face; weight*=weight; weight/=max(.0001,weight.x+weight.y+weight.z);
      vec4 valley=reliefAt(terrainPos);
      vec2 drift=texture2D(uField,ground*.00087).rg-.5;
      vec4 region=texture2D(uField,ground*.0043+drift*.19);
      vec3 uv=terrainPos*.059+vec3(region.r,region.g,region.r)*.068;
      vec3 rockUVW=vec3(uv.x+.19*uv.z,uv.y+.21*uv.x-.085*uv.z,uv.z-.28*uv.x);
      vec4 strata=texture2D(uField,rockUVW.xz);
      vec4 seams=strata;
      float mineral=texture2D(uStone,uv.xz).g;
      if(uDetail>.5){
        seams=weight.x*texture2D(uField,rockUVW.zy)+weight.z*texture2D(uField,rockUVW.xy)+weight.y*strata;
        mineral=weight.x*texture2D(uStone,uv.zy).g+weight.z*texture2D(uStone,uv.xy).g+weight.y*mineral;
      }
      vec4 gravel=texture2D(uField,mat2(.84,.54,-.54,.84)*ground*.41);
      float grain=texture2D(uStone,ground*.35).g;
      float spots=region.r*.51+seams.g*.29+strata.r*.2;
      float localAlt=altitude+(region.g-.5)*260.+(spots-.5)*200.+70.*face.z;
      float exposure=smoothstep(.047,.233,cliff+(seams.r-.5)*.13);
      float cliffMix=max(exposure,smoothstep(3170.,3400.,localAlt));
      float crack=1.-smoothstep(.017,.13,seams.b);
      float line=1.-smoothstep(.05,.25,gravel.b);
      float moss=smoothstep(.43,.61,spots+.12*(valley.a-.5))*(1.-smoothstep(3070.,3520.,localAlt));
      float trail=uRoam*smoothstep(.12,.79,path+(gravel.g-.5)*.30+(strata.g-.5)*.22);
      vec3 woods=mix(vec3(.017,.045,.032),vec3(.12,.177,.064),smoothstep(.29,.72,spots));
      vec3 meadow=mix(vec3(.115,.123,.038),vec3(.45,.244,.052),smoothstep(.23,.68,region.g*.57+strata.r*.43));
      vec3 soil=mix(woods,meadow,smoothstep(2390.,3110.,localAlt));
      vec3 granite=mix(vec3(.084,.101,.123),vec3(.44,.391,.316),smoothstep(.17,.78,region.r*.43+seams.g*.32+seams.a*.25));
      granite=mix(granite,vec3(.122,.141,.061),moss*.55);
      granite*=mix(1.,.67+.56*seams.a,nearDetail);
      granite*=1.-crack*(.17+.26*nearDetail);
      soil=mix(soil,granite,cliffMix);
      float driftSnow=(region.g-.5)*115.+(seams.r-.5)*230.+(gravel.r-.5)*46.;
      // Preserve original global scree/meadowShelf snowline terms outside the 3 target zones
      float scree=1.-smoothstep(92.,275.,length((ground-vec2(${f1(pScree.x)},${f1(pScree.z)}))*vec2(.79,1.)));
      float meadowShelf=1.-smoothstep(89.,251.,length(ground-vec2(${f1(pPlat.x)},${f1(pPlat.z)})));
      // Localized surface masks for 飞机梁 / 梁一-梁二 / 金字塔 / 九重石海 (strictly 0 everywhere else)
      vec2 planeD=(ground-vec2(${f1(pPlane.x)},${f1(pPlane.z)}))/vec2(175.,140.);
      float planeMask=(1.-smoothstep(.45,1.08,length(planeD)))*smoothstep(3140.,3260.,altitude);
      // Segment from 梁一 to 梁二
      vec2 bA=vec2(${f1(bStart.x)},${f1(bStart.z)}), bB=vec2(${f1(bEnd.x)},${f1(bEnd.z)});
      vec2 bAB=bB-bA; float bLen=length(bAB); vec2 bDir=bAB/bLen;
      vec2 bRel=ground-bA; float bT=clamp(dot(bRel,bDir)/bLen,0.,1.);
      vec2 bPerp=bRel-bDir*(bT*bLen);
      // Right-hand side (+z/south) = dot with (-bDir.y, bDir.x)
      float bSide=dot(bPerp,vec2(-bDir.y,bDir.x));
      float bDist=abs(bSide);
      float bladeMask=smoothstep(0.,.18,bT)*(1.-smoothstep(.82,1.,bT))*(1.-smoothstep(55.,135.,bDist))*(1.-planeMask*.75);
      float bladeCliff=bladeMask*(1.-smoothstep(-8.,4.,bSide));
      float bladeScree=bladeMask*smoothstep(-4.,10.,bSide);
      // 金字塔 cone centered dynamically on byId.pyramid
      vec2 pRel=ground-vec2(${f1(pPyr.x)},${f1(pPyr.z)});
      vec2 pFwd=normalize(vec2(${f1(pFx)},${f1(pFz)})), pRight=vec2(-pFwd.y,pFwd.x);
      float pAlong=dot(pRel,pFwd), pAcross=dot(pRel,pRight);
      float pEll=length(vec2(pAlong/158.,pAcross/(pAcross>0.?205.:112.)));
      float pyrMask=(1.-smoothstep(.48,1.06,pEll))*smoothstep(2935.,3055.,altitude);
      float pyrChute=pyrMask*smoothstep(-6.,14.,pAcross);
      float pyrShoulder=pyrMask*(1.-smoothstep(-14.,8.,pAcross));
      // 九重石海 massif centered dynamically on byId.scree; keep grassy approach saddle warm brown/olive
      vec2 sRel=ground-vec2(${f1(pScree.x + 11)},${f1(pScree.z + 7)});
      float sEll=length(sRel/vec2(172.,150.));
      float sApproach=smoothstep(${f1(pScree.x - 110)},${f1(pScree.x - 68)},ground.x);
      float screeMassMask=(1.-smoothstep(.52,1.05,sEll))*sApproach*smoothstep(3130.,3220.,altitude);
      trail *= 1. - .92*screeMassMask;
      float screeApron=(1.-smoothstep(.65,1.10,sEll))*smoothstep(${f1(pScree.x - 132)},${f1(pScree.x - 86)},ground.x)*(1.-smoothstep(${f1(pScree.x - 68)},${f1(pScree.x - 22)},ground.x))*smoothstep(3105.,3200.,altitude);
      // Discontinuous downslope scree bands interwoven with darker vegetation streaks (exact match with JS screeBandVal)
      float sfU=(.82*ground.x+.57*ground.y)*.038;
      float sfV=(-.57*ground.x+.82*ground.y)*.038;
      float sfWarp=1.65*sin(ground.x*.0085+ground.y*.0052)+.95*cos(ground.x*.0048-ground.y*.011);
      float sWave=sin(sfV*1.65+sfWarp)+.52*sin(sfV*3.15-sfU*.72+sfWarp*.65);
      float sBand=smoothstep(-.05,.38,sWave+(strata.r-.5)*.35);
      float snowSuppress=max(max(planeMask*.92,bladeMask*.85),max(pyrMask*.92,screeMassMask*.94));
      float snow=smoothstep(3330.,3560.,altitude-156.*scree-136.*meadowShelf-146.*face.z+driftSnow+90.*(valley.a-.5))
           *(1.-smoothstep(.115,.33,cliff+(seams.g-.5)*.2))*(1.-snowSuppress);
      vec3 ice=mix(vec3(.55,.67,.812),vec3(.93,.937,.927),smoothstep(.2,.68,seams.g*.4+region.g*.6));
      soil=mix(soil,meadow,meadowShelf*.59*(1.-cliff));
      // 1) 飞机梁主体: broad rounded whaleback dome, weathered light-gray granite scree bands + olive alpine grass patches
      float pDomeBand=smoothstep(.30,.66,region.r*.58+strata.g*.42+.18*sin(ground.x*.045-ground.y*.03));
      vec3 planeGrass=mix(vec3(.115,.15,.055),vec3(.20,.19,.078),region.g);
      vec3 planeScree=mix(vec3(.235,.248,.268),vec3(.385,.395,.412),smoothstep(.22,.80,seams.a*.52+gravel.r*.48));
      planeScree*=mix(1.,.72+.44*gravel.a,nearDetail);
      soil=mix(soil,mix(planeGrass,planeScree,pDomeBand),planeMask*(1.-trail*.65));
      // 1b) 梁一/梁二: dark fractured cliff on left, uniform sweeping gray granite scree slope on right
      vec3 bladeDark=mix(vec3(.085,.098,.115),vec3(.20,.21,.23),smoothstep(.2,.8,seams.a*.6+region.r*.4))*(1.-crack*.40);
      float chuteStreak=sin((ground.x*.09-ground.y*.06)+region.r*2.1)*.045;
      vec3 bladeLight=mix(vec3(.24,.252,.27),vec3(.385,.395,.415),smoothstep(.2,.82,gravel.a*.5+mineral*.5)+chuteStreak);
      bladeLight*=mix(1.,.82+.32*gravel.r,nearDetail);
      soil=mix(soil,bladeDark,bladeCliff*.86*(1.-trail*.75));
      soil=mix(soil,bladeLight,bladeScree*.88*(1.-trail*.75));
      // 2) 金字塔: long straight dark-gray scree chute (+side) & coarse lighter granite shoulder (-side)
      float pChuteLine=sin(pAlong*.14+pAcross*.02+strata.g*1.8)*.055+sin(pAlong*.31-strata.r*2.2)*.025;
      vec3 pyrDarkScree=mix(vec3(.125,.132,.148),vec3(.255,.26,.278),smoothstep(.18,.82,gravel.r*.52+mineral*.48)+pChuteLine);
      pyrDarkScree*=1.-crack*.18*nearDetail;
      vec3 pyrLightRock=mix(vec3(.24,.252,.268),vec3(.42,.418,.41),smoothstep(.2,.8,seams.a*.6+region.r*.4))*(1.-crack*.34);
      pyrLightRock=mix(pyrLightRock,vec3(.14,.15,.065),smoothstep(.64,.84,region.g)*.35);
      soil=mix(soil,pyrDarkScree,pyrChute*.92*(1.-trail*.65));
      soil=mix(soil,pyrLightRock,pyrShoulder*.84*(1.-trail*.7));
      // 3) 九重石海: downslope light-gray granite scree bands sharply interwoven with dark shrub/turf streaks
      vec3 shLightScree=mix(vec3(.30,.31,.325),vec3(.46,.455,.45),smoothstep(.16,.84,seams.a*.45+gravel.a*.35+mineral*.2));
      shLightScree*=mix(1.,.68+.52*gravel.r,nearDetail)*(1.-crack*.26*nearDetail);
      vec3 shDarkVeg=mix(vec3(.075,.072,.038),vec3(.15,.118,.052),smoothstep(.25,.75,region.g*.6+strata.g*.4));
      soil=mix(soil,mix(shDarkVeg,shLightScree,sBand),screeMassMask*.94*(1.-trail*.6));
      // Darker dwarf-shrub belt marking the foot of 九重石海 meeting the grassy saddle
      soil=mix(soil,mix(vec3(.095,.078,.038),vec3(.19,.138,.058),region.g),screeApron*.68*(1.-trail*.8));
      // 4) 北坡西线生态垂直带（严格限定拔仙台/文公庙梁之后北坡，保留原有 snow/天气参数不变以兼容后续季节功能）
      float nsLakeFade=smoothstep(95.,140.,length(ground-vec2(${f1(LAKE_CENTER.x)},${f1(LAKE_CENTER.z)})))
        *smoothstep(75.,120.,length(ground-vec2(${f1(pSum.x)},${f1(pSum.z)})));
      float nsMask=(1.-smoothstep(380.,465.,ground.y))*smoothstep(500.,680.,ground.x)*nsLakeFade;
      if(nsMask>.001){
        float nsAlt=altitude+(region.g-.5)*140.+(strata.r-.5)*95.;
        float nsBare=smoothstep(3220.,3440.,nsAlt);
        float nsLarch=smoothstep(2860.,3020.,nsAlt)*(1.-smoothstep(3220.,3370.,nsAlt));
        float nsMossConifer=smoothstep(2480.,2660.,nsAlt)*(1.-smoothstep(2890.,3030.,nsAlt));
        float nsMixed=1.-smoothstep(2380.,2620.,nsAlt);
        // Bare alpine granite scree + russet alpine heather/turf (大文公庙/归途垭口)
        vec3 nsAlpine=mix(vec3(.165,.118,.062),vec3(.285,.292,.302),smoothstep(.26,.74,seams.a*.5+region.r*.5));
        // Golden-amber Taibai larch & russet shrub belt on opposing valley walls (放羊寺/归途下坡)
        vec3 nsGolden=mix(vec3(.235,.138,.036),vec3(.465,.248,.052),smoothstep(.20,.78,region.g*.55+strata.g*.45));
        // Deep mossy green rock & conifer needle floor (明星寺/平安寺/冷杉林)
        vec3 nsMoss=mix(vec3(.048,.092,.042),vec3(.138,.182,.062),smoothstep(.22,.76,spots));
        // Lush damp mixed broadleaf-conifer valley & verdant mountain-foot slopes (林间驿地/溪谷/值守站)
        vec3 nsValley=mix(vec3(.036,.082,.044),vec3(.168,.196,.068),smoothstep(.20,.78,region.r*.5+strata.r*.5));
        vec3 nsGround=nsValley*nsMixed+nsMoss*nsMossConifer+nsGolden*nsLarch+nsAlpine*nsBare;
        float nsSum=max(.001,nsMixed+nsMossConifer+nsLarch+nsBare);
        nsGround/=nsSum;
        // Blend cliff granite cleanly on steep canyon/grotto faces so rock walls stay crisp
        nsGround=mix(nsGround,granite,cliffMix*.78);
        soil=mix(soil,nsGround,nsMask*.82*(1.-trail*.65));
      }
      // Exposed ridges are broken granite and alpine turf, with isolated
      // snow pockets. Weather still adds fresh snow over this substrate.
      float crown=1.-smoothstep(52.,146.,length(ground-vec2(${f1(pSum.x)},${f1(pSum.z)})));
      float ridge=smoothstep(3030.,3270.,altitude)*(1.-smoothstep(3370.,3520.,altitude));
      float turf=smoothstep(.31,.68,region.r*.45+seams.a*.3+gravel.a*.25);
      vec3 heather=mix(vec3(.078,.11,.032),vec3(.255,.29,.10),spots);
      soil=mix(soil,mix(heather,granite,turf),ridge*.72*(1.-cliffMix));
      soil=mix(soil,mix(heather,granite,smoothstep(.22,.69,turf+cliffMix*.52)),crown*.92);
      // Retain scattered old snow in shaded hollows. Only a storm blankets the ridge.
      // Refs 04 and 06a. Low alpine turf broken by downslope scree chutes.
      // Vary the bands along the ridge, so they continue across LOD boundaries.
      vec2 sector=(ground-vec2(-1070.,842.))/vec2(624.,426.);
      float traverse=(1.-smoothstep(.83,1.11,length(sector)))*smoothstep(2780.,3100.,altitude);
      float run=dot(ground,vec2(.125,.054))+.8*sin(ground.y*.08)+.62*region.g;
      float chute=sin(run)+.41*sin(run*2.72+strata.r*1.86);
      float breakUp=chute*.24+(seams.r-.48)*.68+(gravel.g-.5)*.43;
      float blocks=smoothstep(.09,.31,breakUp+.26*cliff+.075*trail);
      vec3 sod=mix(vec3(.022,.045,.018),vec3(.132,.161,.05),smoothstep(.26,.68,spots));
      vec3 screeTone=mix(vec3(.12,.122,.123),vec3(.36,.346,.30),seams.g);
      vec3 broken=mix(sod,screeTone,blocks)*(.65+.58*gravel.r);
      soil=mix(soil,broken,traverse);
      soil=mix(soil,mix(sod,screeTone,smoothstep(-.09,.29,breakUp+.24*cliff)),crown*.57);
      snow*=mix(.18 + .48*smoothstep(.58,.82,spots),1.,uTempest)*(1.-.87*crown);
      float upland=smoothstep(2610.,2870.,altitude)*(1.-smoothstep(3320.,3610.,altitude));
      // Keep the pale scree runs in 04/06a visible through the meadow layer.
      float meadowCover=upland*.74*(1.-cliffMix*.72)*(1.-.84*traverse);
      soil=mix(soil,mix(heather,granite,smoothstep(.36,.69,turf)),meadowCover);
      if(uRoam<.5) soil=mix(soil,ice,snow);
      if(uRoam>.5) {
        // At distance the geometry thins out. Retain the canopy pattern and
        // dark gullies in world space, fading into scrub and granite higher up.
        float basin=valley.a-.5;
        float shelter=basin*.56+valley.b*.38-.17*face.z;
        float grove=region.r*.62+strata.g*.38+.22*shelter;
        float treeline=3030.+(grove-.5)*620.-face.z*115.;
        float timber=(1.-smoothstep(treeline-220.,treeline+100.,altitude))*(1.-smoothstep(.25,.52,cliff));
        float canopy=smoothstep(.24,.6,grove+.17*(seams.a-.5));
        vec3 fir=mix(vec3(.013,.045,.038),vec3(.09,.158,.061),canopy);
        float larch=smoothstep(2670.,3020.,altitude)*smoothstep(.47,.68,region.g*.65+strata.r*.35);
        fir=mix(fir,vec3(.28,.143,.026),larch*.7);
        fir*=.55+.9*gravel.a+.26*(strata.a-.5);
        soil=mix(soil,fir,timber*mix(.42,.93,smoothstep(10.,100.,range)));
        float heathNoise=region.g*.39+strata.r*.42+seams.a*.19+.17*shelter;
        float heath=smoothstep(.39,.58,heathNoise)*(1.-smoothstep(.1,.41,cliff))
                    *smoothstep(2860.,3210.,altitude)*(1.-smoothstep(3470.,3830.,altitude));
        vec3 tufts=mix(vec3(.034,.071,.026),vec3(.24,.23,.058),smoothstep(.24,.77,gravel.r*.55+region.r*.45));
        soil=mix(soil,tufts,heath*.85);
        // Higher basins collect snow. North-facing slopes have negative Z.
        // Wind-scoured spurs, cliffs and the walking line retain exposed stone.
        float pockets=(region.r-.5)*540.+(strata.g-.5)*410.+(seams.a-.5)*128.+(gravel.r-.5)*84.;
        float level=altitude+225.*shelter-155.*face.z+pockets+260.*uTempest;
        float hold=(1.-smoothstep(.12,.45,cliff+(seams.r-.5)*.12));
        float outcrop=seams.g*.41+gravel.g*.22+region.g*.21+strata.a*.16;
        float scoured=smoothstep(.475,.65,outcrop+.1*exposure-.12*basin);
        snow=smoothstep(3450.,3625.,level)*smoothstep(3080.,3520.,altitude)*hold;
        snow*=1.-scoured*(.94-.76*uTempest);
        snow*=1.-trail*(.83-.36*uTempest)*(1.-screeMassMask);
        snow*=1.-screeMassMask*.73*(1.-uTempest);
        ice=mix(vec3(.50,.64,.80),vec3(.94,.97,.99),smoothstep(.25,.70,.46*seams.g+.54*region.g));
        ice*=.86+.21*gravel.a;
        soil=mix(soil,ice,snow);
      }
      // 06a: follow the channels cut in sculpt_third_ridge across the slope.
      vec2 startRib=vec2(${f1(rib2.x)},${f1(rib2.z)});
      vec2 spine=vec2(${f1(rib3.x)},${f1(rib3.z)})-startRib;
      vec2 axis=normalize(spine);
      float along=dot(ground-startRib,axis);
      float across=dot(ground-startRib,vec2(-axis.y,axis.x));
      float ribs=smoothstep(-42.,0.,along)*(1.-smoothstep(length(spine)+24.,length(spine)+80.,along))
                *(1.-smoothstep(55.,112.,abs(across)));
      if(ribs>0.) {
        float seam=.24*along-.10*across+.8*sin(.076*along+.04*across);
        float channel=cos(seam+.47*(region.r-.5)+.33*(strata.g-.5));
        float split=cos(2.39*seam+.9*region.r+.24*across);
        float debris=smoothstep(.35,.73,channel+.31*split+.64*(gravel.g-.5)+.48*(seams.r-.5));
        float rock=max(debris,smoothstep(.13,.36,cliff+.32*(strata.r-.5)+.13*split));
        vec3 scrub=mix(woods*.39,sod*.76,smoothstep(3050.,3300.,altitude));
        vec3 shards=mix(vec3(.16,.155,.14),vec3(.59,.58,.53),smoothstep(.22,.67,grain));
        soil=mix(soil,mix(scrub,shards,rock)*(.65+.62*gravel.r),ribs*.92*(1.-snow));
      }
      // Gravel and ochre turf around the glacial shelf, retaining storm snow.
      vec2 shorePos=ground-vec2(${f1(LAKE_CENTER.x)},${f1(LAKE_CENTER.z)});
      float shelfMask=1.-smoothstep(32.,46.,length(shorePos));
      if(shelfMask>.0){
        vec3 moraine=mix(vec3(.15,.113,.065),vec3(.32,.213,.122),spots);
        float lowLip=smoothstep(3.,14.,-shorePos.y)*smoothstep(-13.,-5.,-shorePos.x);
        float shingle=1.-smoothstep(3593.,3600.,altitude+3.*(gravel.g-.5)+lowLip*4.);
        vec3 shingleTone=mix(vec3(.29,.256,.206),vec3(.48,.454,.408),gravel.a);
        vec3 shoreRock=mix(moraine,granite,smoothstep(.13,.52,cliff+seams.a*.18));
        soil=mix(soil,mix(shoreRock,shingleTone,shingle),shelfMask*(.87-.78*uTempest));
      }
      vec3 ochre=mix(vec3(.41,.235,.094),vec3(.285,.23,.17),smoothstep(2510.,3340.,altitude));
      ochre=mix(ochre,vec3(.42,.425,.425),snow*.74);
      float rubble=mix(.6*grain+.4*gravel.a,mineral,cliffMix*(1.-trail));
      float rockTrail=smoothstep(2520.,3040.,altitude);
      // 06b/c: the same angular rubble crosses the tread on the stone sea.
      float talus=max(screeMassMask,max(pyrMask*.68,bladeMask*.62));
      vec3 chipsTone=mix(vec3(.086,.082,.076),vec3(.39,.38,.36),smoothstep(.18,.72,grain));
      soil=mix(soil,chipsTone,talus*(.48+.31*nearDetail)*(1.-snow*.83));
      // The grassy saddle in 37 emerges through the rubble on shallow slopes.
      float passGrass=(1.-smoothstep(26.,55.,length(pRel)))*(1.-smoothstep(.11,.35,cliff));
      soil=mix(soil,mix(sod,screeTone,smoothstep(.53,.9,turf)),passGrass*.88*(1.-uTempest)*(1.-snow));
      vec3 base=mix(soil,ochre,trail*(1.-rockTrail*(.34+.38*gravel.r))*(1.-.88*talus));
      float occlusion=clamp(1.14-(valley.a-.44)*.64-valley.b*.28,.63,1.25);
      float fadeRock=1.-snow*(1.-trail)*.69;
      float contrast=(mineral-.39)*1.17+(rubble-.43)*.96*nearDetail+(region.g-.5)*.58;
      float pebbles=(.19-line)*.225*nearDetail*(1.-exposure);
      base*=occlusion*clamp(1.+fadeRock*(contrast+pebbles),.42,1.65);
      float exposed=max(traverse,crown)*(1.-uRoam*snow);
      if (exposed>.0) {
        vec3 p=terrainPos*.73;
        float chips=weight.x*texture2D(uField,p.yz).r+weight.y*texture2D(uField,p.xz).r
          +weight.z*texture2D(uField,p.xy).r;
        float flecks=smoothstep(.4,.65,chips+.26*(mineral-.5));
        base*=mix(1.,.66+.39*flecks+.25*seams.a,exposed);
        base=mix(base,vec3(.038,.057,.021),exposed*(1.-blocks)*.43);
      }
      float rockBump=(mineral*.014+grain*.001+(seams.a*.009-crack*.014)*cliffMix
            +(gravel.a*.0013-line*.001)*(1.-cliffMix*.78))*nearDetail*fadeRock*step(.5,uDetail);
      vec3 delta=terrainPos-uFeet;
      diffuseColor.rgb=base*(1.-.72*exp(-dot(delta,delta)*14.8));
    `);
    weatherSurface(shader,true);
  };
  return mat;
}

// ---------------- 削切棱角花岗岩几何体（告别规整十二面体） ----------------
export function rollingGranite() {
  return new THREE.InstancedMesh(makeSculptedRockGeo(786,.88,1),
    new THREE.MeshStandardMaterial({map:stone, color:0xe2d5cc,roughness:.96,flatShading:true}),32);
}
function makeSculptedRockGeo(seed, squashY = 0.85, detail = 1) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  const rand = seededRand(seed);
  // 生成 6 组随机削切平面方向，模拟真实花岗岩冰川节理裂面
  const planes = [];
  for (let i = 0; i < 6; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    planes.push([
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
      0.58 + rand() * 0.36,
    ]);
  }
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // 沿随机节理面削平，产生自然硬朗岩面
    for (const pl of planes) {
      const d = v.x * pl[0] + v.y * pl[1] + v.z * pl[2];
      if (d > pl[3]) {
        const push = (d - pl[3]) * 0.72;
        v.x -= pl[0] * push; v.y -= pl[1] * push; v.z -= pl[2] * push;
      }
    }
    const n = fbm(v.x * 2.1 + seed * 0.1, v.z * 2.1 + v.y * 1.7, 2);
    v.multiplyScalar(0.92 + n * 0.16);
    v.y *= squashY;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildTerrain() {
  return landscape(mountainMaterial());
}

export function buildTrailMarkers() {
  const group = new THREE.Group();
  const HALF_W = .55;
  // 三档共用两次实例绘制。先放岔口与关键转向，再补入稀疏标志和漫游路标。
  const rand = seededRand(815);
  const markerDists = [];
  function mark(s, line = ROUTE_SAMPLES) {
    if (Math.abs(s-byId.summit.s) < 12) return;
    if (markerDists.some(m => m.line === line && Math.abs(m.s-s) < 15)) return;
    markerDists.push({s,line});
  }
  mark(20);
  for (const {start,end,line} of branches) {
    for (const s of [start+12, end-14]) {
      mark(s);
      mark(s,line);
    }
  }
  for (const key of ['camp2900','ao','west','scree','plateau','lake','forest','brook']) mark(byId[key].s-23);
  for (const line of trails) {
    for (let s=line[0][3]+175; s<line.at(-1)[3]-80; s+=230+rand()*240) mark(s,line);
  }
  const extreme = markerDists.length;
  for (const line of trails) {
    for (let s=line[0][3]+62; s<line.at(-1)[3]-35; s+=90+rand()*115) {
      if (!markerDists.some(m=>m.line===line && Math.abs(m.s-s)<58)) mark(s,line);
    }
  }
  const trek = markerDists.length;
  for (let s=20; s<ROUTE_LENGTH-12; s+=28) mark(s);
  for (const {start,end,line} of branches) for(let s=start+12;s<end-10;s+=22) mark(s,line);
  const counts = { extreme, trek, roam: markerDists.length };
  group.name = 'trail-markers';
  const stakeGeo = new THREE.CylinderGeometry(0.055, 0.075, 1.55, 6);
  const stakeMat = new THREE.MeshStandardMaterial({ color: 0x5c4734, roughness: 0.94 });
  const ribbonGeo = new THREE.PlaneGeometry(.78,.155,10,1);
  ribbonGeo.translate(.39,0,0);
  const ribbonMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0x221b13, emissiveIntensity: 0.26, roughness: 0.72, side: THREE.DoubleSide,
  });
  const stakes = new THREE.InstancedMesh(stakeGeo, stakeMat, markerDists.length);
  const flags = new THREE.InstancedMesh(ribbonGeo, ribbonMat, markerDists.length);
  const m = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1);
  const eul = new THREE.Euler();
  sc.setScalar(.58);
  for (let i = 0; i < markerDists.length; i++) {
    const { s, line } = markerDists[i];
    const p = routePointByDist(s,line);
    const pNext = routePointByDist(s+2,line);
    flags.setColorAt(i, new THREE.Color(line===ROUTE_SAMPLES ? 0xff4828 : 0x3ac9ff));
    let tx = pNext.x - p.x, tz = pNext.z - p.z;
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const side = (i % 2 === 0 ? 1 : -1);
    const mx = p.x + (-tz) * side * (HALF_W + 0.65);
    const mz = p.z + tx * side * (HALF_W + 0.65);
    const my = groundY(mx, mz);
    pos.set(mx, my + 0.39, mz);
    eul.set(0.04 * side, Math.atan2(tx, tz), -0.05 * side);
    q.setFromEuler(eul);
    m.compose(pos, q, sc);
    stakes.setMatrixAt(i, m);

    pos.set(mx, my + 0.74, mz);
    eul.set(0.18, Math.atan2(tx, tz) + 0.45 * side, -0.22);
    q.setFromEuler(eul);
    m.compose(pos, q, sc);
    flags.setMatrixAt(i, m);
  }
  stakes.instanceMatrix.needsUpdate = true;
  flags.instanceMatrix.needsUpdate = true;
  stakes.castShadow = true;
  stakes.frustumCulled = false;
  flags.frustumCulled = false;
  group.add(stakes, flags);
  function setMode(mode) {
    stakes.count = flags.count = counts[mode];
  }
  return { group, ribbonGeo, setMode };
}

// ---------------- 地标专属建筑模型 ----------------
// 造型参考公开游记照片，仅作比例与材质对照；游戏内全部由程序化几何与 CanvasTexture 重建。
const PRAYER_COLORS = [0x2f73ad, 0xe4e0d4, 0xbd3729, 0x3f8450, 0xd6b13f]; // 蓝白红绿黄（略褪色）
const EARTH_CLOTH = [0xb23e2b, 0xc9a947, 0x3f6f9c, 0x4a7d4b, 0xd2cbb8];

// 地标局部坐标系：+z 朝向步道。每件物体按实际世界地形取样，坡地上不悬空；
// 靠近步道的散石由调用方按 routeDist 剔除，保证主路畅通。
function siteFrame(ox, oz, rot, scale = 1) {
  const baseY = groundY(ox, oz), c = Math.cos(rot), s = Math.sin(rot);
  return {
    ox, oz, rot, baseY,
    groundAt: (lx, lz) => (groundY(ox + scale * (lx * c + lz * s), oz + scale * (lz * c - lx * s)) - baseY) / scale,
    routeDist: (lx, lz) => routeDistance(ox + scale * (lx * c + lz * s), oz + scale * (lz * c - lx * s)),
  };
}
function placeSite(wp, offset, ahead = 6, lookBack = 0, scale = 1) {
  const along = routePointByDist(Math.min(ROUTE_LENGTH, wp.s + ahead));
  let tx = along.x - wp.x, tz = along.z - wp.z;
  const len = Math.hypot(tx, tz) || 1;
  tx /= len; tz /= len;
  const ox = wp.x - tz * offset, oz = wp.z + tx * offset;
  // lookBack > 0 时正面偏向来路，行进中即可看清龛口、石门与碑文。
  const look = lookBack ? routePointByDist(Math.max(0, wp.s - lookBack)) : wp;
  return siteFrame(ox, oz, Math.atan2(look.x - ox, look.z - oz), scale);
}

function normalizeUnitGeo(geo) {
  geo.computeBoundingBox();
  const b = geo.boundingBox, size = b.getSize(new THREE.Vector3()), mid = b.getCenter(new THREE.Vector3());
  geo.translate(-mid.x, -mid.y, -mid.z);
  geo.scale(1 / (size.x || 1), 1 / (size.y || 1), 1 / (size.z || 1));
  geo.computeVertexNormals();
  return geo;
}

// 平整顶面厚岩台几何体（用于白起庙花岗岩大石台）：顶面宽平整、四周陡峭节理断面。
function makeFlatTableRockGeo(seed) {
  const geo = new THREE.CylinderGeometry(0.5, 0.54, 1, 14, 4);
  const pos = geo.attributes.position, rand = seededRand(seed);
  const cuts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    cuts.push([Math.cos(a), Math.sin(a), 0.34 + rand() * 0.14]);
  }
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const isTop = y > 0.44;
    if (r > 0.02) {
      const ang = Math.atan2(z, x);
      const rough = 0.88 + 0.14 * Math.sin(ang * 2 + seed) + 0.09 * Math.cos(ang * 3 - seed * 0.7)
        + 0.08 * fbm(x * 3.1 + seed * 0.2, z * 3.1 + y * 1.4, 2);
      x *= rough; z *= rough;
      for (const [cx, cz, lim] of cuts) {
        const d = x * cx + z * cz;
        if (d > lim) {
          const push = (d - lim) * 0.74;
          x -= cx * push; z -= cz * push;
        }
      }
    }
    if (isTop) {
      const edge = Math.max(0, r - 0.34) * 0.24;
      y = 0.5 - edge + fbm(x * 2.4 + seed, z * 2.4, 2) * 0.018;
    } else if (y > -0.45) {
      const n = fbm(x * 3.4 + seed * 0.3, z * 3.4 + y * 2.2, 2);
      x *= 1 + n * 0.08; z *= 1 + n * 0.08;
    }
    pos.setXYZ(i, x, y, z);
  }
  return normalizeUnitGeo(geo);
}

// 秦岭花岗岩天然叠岩块（用于药王庙巨型风化岩体）：圆钝棱角+厚重水平层理节理。
function makeTorBlockGeo(seed) {
  const geo = new THREE.BoxGeometry(1, 1, 1, 5, 4, 5);
  const pos = geo.attributes.position, rand = seededRand(seed);
  const cuts = [];
  for (let i = 0; i < 4; i++) {
    const th = rand() * Math.PI * 2, ph = 0.4 + rand() * 1.3;
    cuts.push([Math.sin(ph) * Math.cos(th), Math.cos(ph) * 0.55, Math.sin(ph) * Math.sin(th), 0.38 + rand() * 0.12]);
  }
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const sx = Math.sign(v.x), sy = Math.sign(v.y), sz = Math.sign(v.z);
    const ax = Math.abs(v.x) * 2, ay = Math.abs(v.y) * 2, az = Math.abs(v.z) * 2;
    const norm = Math.pow(ax ** 3.2 + ay ** 3.6 + az ** 3.2, 1 / 3.4) || 1;
    const pull = norm > 1 ? 1 / Math.pow(norm, 0.58) : 1;
    v.set(sx * ax * 0.5 * pull, sy * ay * 0.5 * pull, sz * az * 0.5 * pull);
    for (const [nx, ny, nz, lim] of cuts) {
      const d = v.x * nx + v.y * ny + v.z * nz;
      if (d > lim) {
        const push = (d - lim) * 0.65;
        v.x -= nx * push; v.y -= ny * push; v.z -= nz * push;
      }
    }
    const n = fbm(v.x * 2.6 + seed * 0.17, v.z * 2.6 + v.y * 2.1, 3);
    v.multiplyScalar(0.95 + n * 0.1);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return normalizeUnitGeo(geo);
}

// 尖棱/楔形直立压顶石（用于白起庙标志性立石及万仙阵石堆顶石）。
function makeWedgeStoneGeo(seed) {
  const geo = new THREE.CylinderGeometry(0.14, 0.48, 1, 7, 3);
  const pos = geo.attributes.position, rand = seededRand(seed);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const up = y + 0.5;
    x *= 1.15 - 0.12 * up;
    z *= 0.68;
    x += up * 0.08 + (rand() - 0.5) * 0.09;
    z += (rand() - 0.5) * 0.07;
    y += (rand() - 0.5) * 0.06;
    pos.setXYZ(i, x, y, z);
  }
  return normalizeUnitGeo(geo);
}

// 太阳能光伏电池板纹理：深蓝灰单晶方格与银细栅线
function makeSolarPanelMaterial() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 192;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1e3347';
  ctx.fillRect(0, 0, c.width, c.height);
  const cols = 6, rows = 4, cw = c.width / cols, ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const shade = ((r * 7 + col * 13) % 5) * 3;
      ctx.fillStyle = `rgb(${28 + shade},${52 + shade},${76 + shade})`;
      ctx.fillRect(col * cw + 2, r * ch + 2, cw - 4, ch - 4);
    }
  }
  ctx.strokeStyle = 'rgba(195,212,226,0.55)';
  ctx.lineWidth = 2;
  for (let col = 1; col < cols; col++) {
    ctx.beginPath(); ctx.moveTo(col * cw, 0); ctx.lineTo(col * cw, c.height); ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    ctx.beginPath(); ctx.moveTo(0, r * ch); ctx.lineTo(c.width, r * ch); ctx.stroke();
  }
  ctx.strokeStyle = '#c4cdd4';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.28, metalness: 0.38 });
}

let _landmarkKit = null;
function landmarkKit() {
  if (_landmarkKit) return _landmarkKit;
  const unitRock = (seed, squash, detail) => normalizeUnitGeo(makeSculptedRockGeo(seed, squash, detail));
  _landmarkKit = {
    boulder: unitRock(1101, 0.86, 1),
    slab: unitRock(1102, 0.36, 1),
    slabWide: unitRock(1108, 0.32, 1),
    slabThick: unitRock(1114, 0.56, 1),
    chunk: unitRock(1119, 0.78, 1),
    domeCap: unitRock(1123, 0.74, 2),
    wedge: makeWedgeStoneGeo(1129),
    tableRock: makeFlatTableRockGeo(1133),
    torBlock: makeTorBlockGeo(1139),
    torBlockAlt: makeTorBlockGeo(1147),
    pebble: unitRock(1103, 0.62, 0),
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
    band: new THREE.CylinderGeometry(0.5, 0.53, 1, 10, 1, true),
    plane: new THREE.PlaneGeometry(1, 1),
    rockMat: new THREE.MeshStandardMaterial({ map: stone, roughness: 0.95, flatShading: true }),
    clothMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, side: THREE.DoubleSide }),
    woodMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
    steelMat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.44, metalness: 0.48 }),
    slateMat: new THREE.MeshStandardMaterial({ map: stone, roughness: 0.93, flatShading: true }),
    darkMat: new THREE.MeshStandardMaterial({ color: 0x101318, roughness: 1 }),
    solarMat: makeSolarPanelMaterial(),
    steleMat: new THREE.MeshStandardMaterial({ map: stone, color: 0xd8d6d0, roughness: 0.95, flatShading: true }),
  };
  return _landmarkKit;
}

function instancedFromItems(geo, mat, items, castShadow = true) {
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const e = new THREE.Euler(), c = new THREE.Color();
  items.forEach((it, i) => {
    p.set(it.x, it.y, it.z);
    s.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
    if (it.q) q.copy(it.q);
    else { e.set(it.rx || 0, it.ry || 0, it.rz || 0, 'YXZ'); q.setFromEuler(e); }
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
    if (it.color !== undefined) inst.setColorAt(i, c.set(it.color));
    else inst.setColorAt(i, c.setHSL(...(it.hsl || [0.09, 0.03, 0.62])));
  });
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = castShadow;
  inst.userData.noShadow = !castShadow;
  return inst;
}

const _beamUp = new THREE.Vector3(0, 1, 0), _beamDir = new THREE.Vector3();
function beamItem(a, b, thick, color) {
  _beamDir.subVectors(b, a);
  const len = _beamDir.length() || 0.001;
  return {
    x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2,
    sx: thick, sy: len, sz: thick, color,
    q: new THREE.Quaternion().setFromUnitVectors(_beamUp, _beamDir.normalize()),
  };
}

// 粗粝不规则花岗岩石碑：顶部两肩残损，正面保持平整以贴合红漆字。
function makeRoughSteleGeo(seed, w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d, 3, 6, 2);
  const pos = geo.attributes.position, rand = seededRand(seed);
  // BoxGeometry duplicates each edge for UVs. Weather matching vertices
  // together so a close look at the stone never reveals the sky through it.
  const corners=new Map();
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key=x+','+y+','+z;
    if(corners.has(key)) {
      pos.setXYZ(i,...corners.get(key));
      continue;
    }
    const up = (y + h / 2) / h;
    const front = z > d * 0.2;
    const side = Math.abs(x) > w * 0.42;
    x *= 1 - 0.1 * up;
    if (up > 0.9) {
      const shoulder = Math.max(0, Math.abs(x) / (w * 0.5) - 0.25);
      y -= shoulder * h * (0.08 + rand() * 0.1) + rand() * h * 0.02;
    }
    if (front) {
      z += (rand() - 0.5) * d * 0.06;
      if (side) x += (rand() - 0.5) * w * 0.08;
    } else {
      x += (rand() - 0.5) * w * 0.1;
      z += (rand() - 0.5) * d * 0.3;
    }
    if (side) z += (rand() - 0.5) * d * 0.2;
    if (up < 0.15) { x *= 1.05; z *= 1.04; }
    corners.set(key,[x,y+h/2,z]);
    pos.setXYZ(i, x, y + h / 2, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// 竖排红漆碑文（透明底，alphaTest 裁切；磨损处透出石面）。
function makeRedInscriptionMaterial(text, planeHeight, { color = '#a8291b', cell = 232 } = {}) {
  const chars = [...text], pad = 26;
  const canvas = document.createElement('canvas');
  canvas.width = cell;
  canvas.height = cell * chars.length + pad * 2;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(cell * 0.78)}px "Songti SC", "STSong", "SimSun", serif`;
  const rand = seededRand(20261200 + chars.length * 31 + cell);
  chars.forEach((ch, i) => {
    const cy = pad + cell * (i + 0.5);
    ctx.fillStyle = color;
    ctx.fillText(ch, cell * 0.5, cy);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (let j = 0; j < 18; j++) {
      const x = cell * (0.2 + rand() * 0.6), y = cy + (rand() - 0.5) * cell * 0.6;
      const r = 2 + rand() * 7;
      ctx.fillStyle = `rgba(0,0,0,${0.35 + rand() * 0.45})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r * (0.5 + rand()), r * (0.35 + rand() * 0.6), rand() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({
    map, transparent: true, alphaTest: 0.18, roughness: 0.92,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  return { material, width: planeHeight * canvas.width / canvas.height, height: planeHeight };
}

function addSmallStele(g, frame, k, lx, lz, text, w, h, d, yaw, planeH) {
  const mesh = new THREE.Mesh(makeRoughSteleGeo(20261215 + Math.round(lx * 17 + lz * 13), w, h, d), k.steleMat);
  mesh.position.set(lx, frame.groundAt(lx, lz) - 0.04, lz);
  mesh.rotation.set(0.04, yaw, -0.03);
  const ink = makeRedInscriptionMaterial(text, planeH, { cell: 196 });
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(ink.width, ink.height), ink.material);
  letters.position.set(0, h * 0.55, d * 0.5 + 0.022);
  mesh.add(letters);
  g.add(mesh);
}

// 寺庙木匾/蓝底门牌/铁碑贴图（程序 CanvasTexture，无外部图片）
function makePlaqueMaterial(title, sub = '', { bg = '#3c2119', border = '#cfa467', fg = '#f6dfb2', subFg = '#e8d7bc', w = 512, h = 220 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 6; ctx.strokeRect(8, 8, w - 16, h - 16); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = fg;
  const fs = Math.min((w - 56) / Math.max(1, title.length), sub ? h * 0.44 : h * 0.58);
  ctx.font = `bold ${Math.round(fs)}px "Songti SC", "STSong", "SimSun", serif`;
  ctx.fillText(title, w / 2, sub ? h * 0.40 : h * 0.52, w - 42);
  if (sub) {
    ctx.fillStyle = subFg;
    ctx.font = `500 ${Math.round(fs * 0.44)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(sub, w / 2, h * 0.77, w - 44);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.86, metalness: 0.06 });
}

// 1) 高山穹顶抗风帐篷（带外撑交叉弧杆、门厅拉链门、地垫、夜间暖内光）
const DOME_GEO = new THREE.SphereGeometry(1.72, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
DOME_GEO.scale(1.04, 0.88, 1.32);
const POLE_ARCH_GEO = new THREE.TorusGeometry(1.75, 0.042, 5, 18, Math.PI);
POLE_ARCH_GEO.scale(1.06, 0.90, 1.0);
const TENT_PAD_GEO = new THREE.CylinderGeometry(1.8, 2.02, 1.3, 14).scale(1,1,1.24);
const POLE_DARK_MAT = new THREE.MeshStandardMaterial({ color: 0x22272e, roughness: 0.55, metalness: 0.35 });
const TENT_PAD_MAT = new THREE.MeshStandardMaterial({ map: stone, color: 0x807660, roughness: 0.98 });

function makeAlpineDomeTent(colorHex, glowMatsOut, pyramid) {
  const g = new THREE.Group();
  const pad = new THREE.Mesh(TENT_PAD_GEO, TENT_PAD_MAT);
  pad.position.y = -0.63;
  g.add(pad);
  const bodyMat = tentFabric(colorHex);
  if (glowMatsOut) glowMatsOut.push(bodyMat);
  if (pyramid) {
    const fly = new THREE.Mesh(new THREE.ConeGeometry(2, 1.97, 6), bodyMat);
    fly.position.y = 1;
    const seam = new THREE.Mesh(new THREE.CylinderGeometry(.024,.024,2.85,5), POLE_DARK_MAT);
    seam.position.set(0,1,1);
    seam.rotation.x = -.79;
    g.add(fly,seam);
    return g;
  }
  const dome = new THREE.Mesh(DOME_GEO, bodyMat);
  dome.position.y = 0.06;
  g.add(dome);
  // 两根交叉碳纤外帐弧杆
  for (const ry of [0.62, -0.62]) {
    const arch = new THREE.Mesh(POLE_ARCH_GEO, POLE_DARK_MAT);
    arch.position.y = 0.08;
    arch.rotation.y = ry;
    g.add(arch);
  }
  return g;
}

// 2) 鳌山导航架（3401m）：新金属格构铁塔（环形顶台、爬梯、多层太阳能板阵与气象立杆，对照 01b/32）
//    + 细密六层桁架、直爬梯安全护笼、圆形通透格栅平台、光伏翼板与气象立杆（二轮精修融合版）
function makeNavTower(frame) {
  const k = landmarkKit(), g = new THREE.Group();
  const beams = [], concrete = [], details = [];
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  const towerH = 10.2;
  const wBase = 1.18, wTop = 0.46;
  const levels = [0.22, 1.9, 3.55, 5.2, 6.85, 8.5, towerH];
  const halfAt = y => wBase + (wTop - wBase) * Math.min(1, Math.max(0, y / towerH));
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const steelBright = 0xc6cfd6, steelMid = 0xb5bfc8, steelBrace = 0xaeb9c2;

  // 四角混凝土基墩与主塔脚（按各地点实际地面高程落脚，斜坡不悬空）
  for (const [sx, sz] of corners) {
    const x0 = sx * wBase, z0 = sz * wBase, x1 = sx * wTop, z1 = sz * wTop;
    const gy = frame.groundAt(x0, z0);
    const tFoot = gy / towerH;
    const fx = x0 + (x1 - x0) * tFoot, fz = z0 + (z1 - z0) * tFoot;
    beams.push(beamItem(P(fx, gy + 0.04, fz), P(x1, towerH, z1), 0.082, steelBright));
    concrete.push({ x: fx, y: gy - 0.14, z: fz, sx: 0.44, sy: 0.62, sz: 0.44, color: 0xb0b3ae });
    beams.push({ x: fx, y: gy + 0.18, z: fz, sx: 0.28, sy: 0.04, sz: 0.28, color: steelMid });
  }

  // 6 层细密交叉格构横撑与斜撑
  for (let l = 0; l < levels.length - 1; l++) {
    const y0 = levels[l], y1 = levels[l + 1], w0 = halfAt(y0), w1 = halfAt(y1);
    for (let c = 0; c < 4; c++) {
      const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
      beams.push(beamItem(P(ax * w0, y0, az * w0), P(bx * w0, y0, bz * w0), 0.044, steelMid));
      beams.push(beamItem(P(ax * w0, y0, az * w0), P(bx * w1, y1, bz * w1), 0.032, steelBrace));
      beams.push(beamItem(P(bx * w0, y0, bz * w0), P(ax * w1, y1, az * w1), 0.032, steelBrace));
    }
    if (l === 1 || l === 3 || l === 5) {
      beams.push(beamItem(P(-w1, y1, -w1), P(w1, y1, w1), 0.026, steelBrace));
      beams.push(beamItem(P(-w1, y1, w1), P(w1, y1, -w1), 0.026, steelBrace));
    }
  }
  for (let c = 0; c < 4; c++) {
    const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
    beams.push(beamItem(P(ax * wTop, towerH, az * wTop), P(bx * wTop, towerH, bz * wTop), 0.052, steelBright));
  }

  // 塔身内侧直爬梯与圆形安全护笼
  const ladX0 = halfAt(0.3) - 0.16, ladX1 = halfAt(towerH) - 0.12;
  for (const lz of [-0.18, 0.18]) {
    beams.push(beamItem(P(ladX0, frame.groundAt(ladX0, lz) + 0.1, lz), P(ladX1, towerH + 0.2, lz), 0.024, steelMid));
  }
  for (let y = 0.65; y < towerH - 0.1; y += 0.42) {
    const lx = halfAt(y) - 0.14;
    beams.push(beamItem(P(lx, y, -0.18), P(lx, y, 0.18), 0.018, steelBright));
  }
  for (let y = 2.4; y < towerH - 0.4; y += 1.35) {
    const cx = halfAt(y) + 0.1, rHoop = 0.28, segs = 8;
    for (let s = 0; s < segs; s++) {
      const a0 = -Math.PI * 0.6 + (s / segs) * Math.PI * 1.2;
      const a1 = -Math.PI * 0.6 + ((s + 1) / segs) * Math.PI * 1.2;
      beams.push(beamItem(
        P(cx + Math.cos(a0) * rHoop, y, Math.sin(a0) * rHoop),
        P(cx + Math.cos(a1) * rHoop, y, Math.sin(a1) * rHoop),
        0.018, steelBrace,
      ));
    }
  }

  // 顶部圆形通透格栅平台与圆柱形护栏篮
  const deckY = towerH, deckR = 1.04, ringSegs = 12;
  const railH = 0.96;
  const ringPts = (y, r) => Array.from({ length: ringSegs }, (_, i) => {
    const a = (i / ringSegs) * Math.PI * 2;
    return P(Math.cos(a) * r, y, Math.sin(a) * r);
  });
  const baseRing = ringPts(deckY, deckR);
  const innerRing = ringPts(deckY, 0.48);
  const midRing = ringPts(deckY + railH * 0.5, deckR);
  const topRing = ringPts(deckY + railH, deckR);
  for (let i = 0; i < ringSegs; i++) {
    const ni = (i + 1) % ringSegs;
    beams.push(beamItem(baseRing[i], baseRing[ni], 0.05, steelBright));
    beams.push(beamItem(innerRing[i], innerRing[ni], 0.036, steelMid));
    beams.push(beamItem(midRing[i], midRing[ni], 0.028, steelBrace));
    beams.push(beamItem(topRing[i], topRing[ni], 0.036, steelBright));
    beams.push(beamItem(baseRing[i], topRing[i], 0.03, steelMid));
    if (i % 2 === 0) {
      beams.push(beamItem(P(0, deckY, 0), baseRing[i], 0.038, steelMid));
      const ang = (i / ringSegs) * Math.PI * 2;
      const innerR = halfAt(deckY - 0.85);
      beams.push(beamItem(
        P(Math.cos(ang) * innerR * 0.95, deckY - 0.85, Math.sin(ang) * innerR * 0.95),
        baseRing[i], 0.032, steelBrace,
      ));
    }
  }

  // 平台顶部紧凑信标/仪罩与细长单杆避雷针
  const capMat = new THREE.MeshStandardMaterial({ color: 0xd9dfe3, roughness: 0.52, metalness: 0.2 });
  const beaconDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.42, 10), capMat);
  beaconDrum.position.set(0, deckY + railH + 0.16, 0);
  g.add(beaconDrum);
  const beaconCap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.25, 0.12, 10), capMat);
  beaconCap.position.set(0, deckY + railH + 0.42, 0);
  g.add(beaconCap);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + 0.4;
    beams.push(beamItem(P(Math.cos(a) * 0.34, deckY + 0.04, Math.sin(a) * 0.34), P(Math.cos(a) * 0.18, deckY + railH + 0.02, Math.sin(a) * 0.18), 0.034, steelMid));
  }
  beams.push(beamItem(P(0, deckY + railH + 0.46, 0), P(0, deckY + railH + 2.35, 0), 0.028, 0xd4dce2));

  // 塔侧两块倾斜太阳能板
  const addSolarWing = (px, py, pz, w, h, pitch, yaw) => {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.055), k.solarMat);
    panel.position.set(px, py, pz);
    panel.rotation.set(pitch, yaw, 0, 'YXZ');
    g.add(panel);
    const tx = -halfAt(py);
    beams.push(beamItem(P(tx, py + 0.22, pz - 0.28), P(px + 0.14, py + 0.16, pz - 0.22), 0.032, steelMid));
    beams.push(beamItem(P(tx, py - 0.22, pz + 0.28), P(px + 0.14, py - 0.16, pz + 0.22), 0.032, steelMid));
  };
  addSolarWing(-1.18, 6.25, 0.26, 1.32, 0.88, -0.58, -0.45);
  addSolarWing(-1.42, 3.05, 0.36, 1.36, 0.92, -0.58, -0.45);

  // 塔基旁地面支架太阳能阵列
  if (frame.routeDist(-2.85, 0.72) > 2.4) {
    const gx = -2.85, gz = 0.72, sy = frame.groundAt(gx, gz);
    const groundArray = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.15, 0.06), k.solarMat);
    groundArray.position.set(gx, sy + 0.88, gz);
    groundArray.rotation.set(-0.66, -0.32, 0, 'YXZ');
    g.add(groundArray);
    for (const ox of [-0.76, 0, 0.76]) {
      const lx = gx + ox * 0.95, lz = gz + ox * 0.31;
      const ly = frame.groundAt(lx, lz);
      beams.push(beamItem(P(lx, ly - 0.08, lz - 0.26), P(lx, sy + 0.98, lz - 0.18), 0.038, steelMid));
      beams.push(beamItem(P(lx, ly - 0.08, lz + 0.34), P(lx, sy + 0.56, lz + 0.26), 0.036, steelMid));
      beams.push(beamItem(P(lx, ly + 0.22, lz - 0.24), P(lx, sy + 0.62, lz + 0.24), 0.026, steelBrace));
    }
    beams.push(beamItem(P(gx - 0.82, sy + 0.78, gz - 0.18), P(gx + 0.82, sy + 0.78, gz + 0.3), 0.036, steelBright));
  }

  // 旁侧白色小型气象观测立杆（保留 v1.4.1 细部，布设在另一侧避开光伏阵列）
  if (frame.routeDist(2.65, 0.75) > 2.6) {
    const wy = frame.groundAt(2.65, 0.75);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 2.35, 6), new THREE.MeshStandardMaterial({ color: 0xdce2e6, roughness: 0.6 }));
    mast.position.set(2.65, wy + 1.15, 0.75);
    g.add(mast);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.18), new THREE.MeshStandardMaterial({ color: 0xe4e8ec, roughness: 0.65 }));
    box.position.set(2.65, wy + 0.82, 0.87);
    g.add(box);
  }

  g.add(instancedFromItems(k.box, k.steelMat, beams));
  g.add(instancedFromItems(k.box, k.rockMat, concrete));
  if (details.length) g.add(instancedFromItems(k.box, k.steelMat, details));
  return g;
}

// 01a / 31 旧木架与新铁塔分别落在资料图的两个山头。
function makeOldTower(frame) {
  const k = landmarkKit(), rand = seededRand(31), g = new THREE.Group();
  const logs = [], cloths = [], cairnSlabs = [];
  const P = (x,y,z) => new THREE.Vector3(x,y,z);
  const ox = 0, oz = 0;
  if (frame.routeDist(ox, oz) > 3.6) {
    const oBase = frame.groundAt(ox, oz);
    const apex = P(ox, oBase + 4.35, oz);
    const legs = [
      [-1.55, 1.15, 0.12, 0.14], [1.48, 1.05, -0.08, 0.10], [0.15, -1.58, 0.05, -0.14],
      [-0.95, -0.85, 0.18, -0.05], [1.15, -0.65, -0.16, -0.08], [-0.25, 1.35, 0.08, 0.12],
    ];
    for (const [dx, dz, ax, az] of legs) {
      const gx = ox + dx, gz = oz + dz, gy = frame.groundAt(gx, gz) - 0.15;
      logs.push(beamItem(P(gx, gy, gz), P(apex.x + ax * 2.2, apex.y + (rand() - 0.4) * 0.8, apex.z + az * 2.2), 0.12, 0x766c62));
    }
    // 旁侧独立风化木桩与水平捆绑横木
    logs.push(beamItem(P(ox + 1.95, frame.groundAt(ox + 1.95, oz + 0.2) - 0.1, oz + 0.2), P(ox + 1.85, oBase + 3.85, oz + 0.15), 0.11, 0x6f655c));
    logs.push(beamItem(P(ox - 0.85, oBase + 2.85, oz + 0.55), P(ox + 0.88, oBase + 2.75, oz + 0.45), 0.095, 0x7c7268));
    logs.push(beamItem(P(ox - 1.12, oBase + 1.25, oz + 0.72), P(ox + 0.96, oBase + 1.52, oz + 0.52), 0.095, 0x756b60));
    cloths.push(
      { x: ox - 0.12, y: oBase + 3.65, z: oz + 0.25, sx: 0.62, sy: 0.24, sz: 1, ry: 0.35, rz: 0.12, color: 0xc23c2c },
      { x: ox - 0.35, y: oBase + 1.65, z: oz + 0.55, sx: 0.56, sy: 0.20, sz: 1, ry: -0.25, rz: -0.18, color: 0xd9b83c },
      { x: ox + 0.42, y: oBase + 2.68, z: oz + 0.48, sx: 0.48, sy: 0.22, sz: 1, ry: 0.15, rz: 0.08, color: 0x2f73ad },
    );
    for (let c = 0; c < 5; c++) {
      const w = 0.72 - c * 0.11;
      cairnSlabs.push({
        x: ox + 2.65, y: frame.groundAt(ox + 2.65, oz + 1.35) + 0.08 + c * 0.15, z: oz + 1.35,
        sx: w, sy: 0.14, sz: w * 0.82, ry: c * 0.7, hsl: [0.09, 0.03, 0.56 + (c % 2) * 0.08],
      });
    }
  }
  if (logs.length) g.add(instancedFromItems(k.cyl, k.woodMat, logs));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  if (cairnSlabs.length) g.add(instancedFromItems(k.slab, k.rockMat, cairnSlabs));
  return g;
}

// 2b) 盆景园（3120m）：高山风雕扭曲太白红杉造型树群 + 抱石盘根（对照 29_盆景园）
function makeBonsaiGrove(frame) {
  const k = landmarkKit(), rand = seededRand(20261229), g = new THREE.Group();
  const trunks = [], foliage = [], boulders = [];
  const barkMat = new THREE.MeshStandardMaterial({ color: 0x52463a, roughness: 0.96, flatShading: true });
  const needleMat = new THREE.MeshStandardMaterial({ color: 0x3f5e34, roughness: 0.92, flatShading: true });
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const specs = [
    [0.0, 0.0, 1.24, 0.25], [-4.2, -1.6, 0.82, 1.85], [3.8, -1.9, 0.76, -1.15], [1.9, 2.2, 0.68, 2.55],
  ];
  for (const [bx, bz, sc, yaw] of specs) {
    if (frame.routeDist(bx, bz) < 3.0) continue;
    const gy = frame.groundAt(bx, bz);
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const pt = (u, y, v) => P(bx + u * cs - v * sn, gy + y * sc * .66, bz + u * sn + v * cs);
    // 抱石根部基岩
    boulders.push({ x: bx, y: gy + 0.12, z: bz, sx: 1.55 * sc, sy: 0.65 * sc, sz: 1.28 * sc, ry: yaw, hsl: [0.1, 0.04, 0.52] });
    // 盘曲 S 形风雕主干与外露抓地老根
    const spine = [pt(-0.45, -0.08, 0), pt(-0.1, 0.55, 0.08), pt(0.32, 1.18, -0.05), pt(0.05, 1.82, 0.1), pt(0.28, 2.38, -0.04), pt(0.12, 2.86, 0.02)];
    for (let i = 0; i < spine.length - 1; i++) {
      trunks.push(beamItem(spine[i], spine[i + 1], (0.36 - i * 0.052) * sc, 0x837466));
    }
    // 抓地老根
    for (const [ru, rv] of [[-0.95, 0.35], [-0.85, -0.42], [0.22, 0.55], [0.18, -0.48]]) {
      trunks.push(beamItem(pt(-0.22, 0.35, 0), pt(ru, -0.12, rv), 0.095 * sc, 0x5e5042));
    }
    // 横探苍劲枝干与扁平风剪针叶云片
    const limbs = [
      [spine[2], pt(1.22, 1.56, 0.18), 0.11],
      [spine[3], pt(-1.05, 1.98, -0.22), 0.095],
      [spine[4], pt(0.88, 2.52, -0.28), 0.08],
      [spine[5], pt(-0.45, 3.02, 0.12), 0.07],
    ];
    for (const [a, b, th] of limbs) {
      trunks.push(beamItem(a, b, th * sc, 0x56483b));
      for (let j = 0; j < 4; j++) {
        foliage.push({
          x: b.x + (rand() - 0.5) * 0.62 * sc, y: b.y + 0.14 * sc + (rand() - 0.4) * 0.18 * sc, z: b.z + (rand() - 0.5) * 0.55 * sc,
          sx: (0.72 + rand() * 0.48) * sc, sy: (0.22 + rand() * 0.16) * sc, sz: (0.64 + rand() * 0.42) * sc,
          ry: rand() * 6.28, hsl: [0.28 + rand() * 0.05, 0.36, 0.17 + rand() * 0.09],
        });
      }
    }
    // 顶冠苍松片
    for (let j = 0; j < 5; j++) {
      foliage.push({
        x: spine[5].x + (rand() - 0.5) * 0.9 * sc, y: spine[5].y + 0.16 * sc + (rand() - 0.3) * 0.2 * sc, z: spine[5].z + (rand() - 0.5) * 0.8 * sc,
        sx: (0.85 + rand() * 0.5) * sc, sy: (0.26 + rand() * 0.18) * sc, sz: (0.75 + rand() * 0.45) * sc,
        ry: rand() * 6.28, hsl: [0.29 + rand() * 0.05, 0.34, 0.19 + rand() * 0.09],
      });
    }
  }
  if (boulders.length) g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (trunks.length) g.add(instancedFromItems(k.cyl, barkMat, trunks));
  if (foliage.length) g.add(instancedFromItems(k.slab, needleMat, foliage));
  return g;
}

// 2c) 西跑马梁（3430m）：山脊边缘悬挑花岗岩石台与叠石（对照 33_西跑马梁）
function makeRidgeOverlookSlab(frame) {
  const k = landmarkKit(), rand = seededRand(20261233), g = new THREE.Group();
  const slabs = [], boulders = [];
  const gy = frame.groundAt(0, 0);
  // 悬挑探出山脊边缘的平整大花岗岩石板
  slabs.push({ x: 0, y: gy + 0.85, z: -0.65, sx: 2.35, sy: 0.42, sz: 3.1, ry: 0.14, hsl: [0.1, 0.025, 0.68] });
  slabs.push({ x: -0.6, y: gy + 1.24, z: 0.15, sx: 1.45, sy: 0.34, sz: 1.35, ry: -0.22, hsl: [0.09, 0.02, 0.72] });
  // 基部相互咬合的大花岗岩块
  for (let i = 0; i < 16; i++) {
    const a = rand() * Math.PI * 2, r = 0.6 + rand() * 2.8;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.4) continue;
    const w = 0.65 + rand() * 1.15, h = w * (0.48 + rand() * 0.35);
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.38, z: lz, sx: w, sy: h, sz: w * (0.7 + rand() * 0.4),
      rx: (rand() - 0.5) * 0.25, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.25, hsl: [0.09, 0.025, 0.62 + rand() * 0.15],
    });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (boulders.length) g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  return g;
}

// 3) 白起庙：巨型平整花岗岩台（厚重岩块+天然裂隙）+ 台上后中低矮叠石（立石压顶）+ 环绕花岗岩块
function makeBaiqiShrine(frame) {
  const k = landmarkKit(), rand = seededRand(20261201), g = new THREE.Group();
  const tables = [], slabs = [], wedges = [], boulders = [], cloths = [];
  const tint = (lit = 0.82) => [0.095 + (rand() - 0.5) * 0.02, 0.018 + rand() * 0.018, lit + (rand() - 0.5) * 0.08];

  const sampleH = Math.max(
    frame.groundAt(0.3, 0.0),
    frame.groundAt(-1.4, 0.2),
    frame.groundAt(1.8, -0.5),
    frame.groundAt(0.2, -1.2),
  );
  const tableTop = sampleH + 0.46;

  const mainH = 1.48;
  tables.push({
    x: 0.45, y: tableTop - mainH * 0.5, z: -0.05,
    sx: 4.35, sy: mainH, sz: 3.45,
    rx: 0.025, ry: 0.22, rz: -0.02,
    hsl: tint(0.84),
  });
  const sideH = 1.4;
  tables.push({
    x: -1.95, y: tableTop - 0.07 - sideH * 0.5, z: 0.22,
    sx: 2.35, sy: sideH, sz: 2.65,
    rx: 0.03, ry: -0.34, rz: 0.035,
    hsl: tint(0.80),
  });
  tables.push({
    x: -0.45, y: tableTop - 0.24 - 1.15 * 0.5, z: -1.85,
    sx: 3.1, sy: 1.15, sz: 1.75,
    rx: -0.04, ry: 0.12, rz: 0.02,
    hsl: tint(0.77),
  });
  if (frame.routeDist(0.5, 2.05) > 2.2) {
    tables.push({
      x: 0.45, y: tableTop - 0.32 - 1.0 * 0.5, z: 1.52,
      sx: 2.35, sy: 1.0, sz: 1.25,
      rx: 0.08, ry: -0.18, rz: -0.03,
      hsl: tint(0.79),
    });
  }

  const cairnX = 0.05, cairnZ = -0.58;
  const baseLayers = [
    [0.78, 0.17, 0.62, 0.0, 0.0, 0.15],
    [0.62, 0.14, 0.48, -0.03, 0.02, 1.1],
    [0.46, 0.12, 0.38, 0.02, -0.02, -0.4],
    [0.34, 0.11, 0.30, -0.02, 0.01, 0.6],
  ];
  let cy = tableTop - 0.02;
  for (const [w, h, d, ox, oz, ry] of baseLayers) {
    slabs.push({
      x: cairnX + ox, y: cy + h * 0.5, z: cairnZ + oz,
      sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.07, ry, rz: (rand() - 0.5) * 0.07,
      hsl: tint(0.70 + (rand() - 0.5) * 0.1),
    });
    cy += h * 0.86;
  }
  wedges.push({
    x: cairnX - 0.02, y: cy + 0.18, z: cairnZ + 0.01,
    sx: 0.24, sy: 0.40, sz: 0.19,
    rx: -0.05, ry: 0.32, rz: 0.11,
    hsl: tint(0.75),
  });
  wedges.push(
    { x: cairnX + 0.58, y: tableTop + 0.15, z: cairnZ - 0.28, sx: 0.38, sy: 0.36, sz: 0.28, rx: 0.08, ry: -0.4, rz: -0.14, hsl: tint(0.76) },
    { x: cairnX - 0.56, y: tableTop + 0.11, z: cairnZ - 0.18, sx: 0.34, sy: 0.26, sz: 0.26, rx: -0.06, ry: 0.7, rz: 0.12, hsl: tint(0.73) },
  );

  const perimeter = [
    [-3.15, 0.95, 1.35, 0.62, 1.05], [-3.4, -0.55, 1.45, 0.72, 1.1],
    [-2.55, 1.85, 1.25, 0.55, 0.95], [-1.35, 2.25, 1.15, 0.48, 0.9],
    [0.55, 1.92, 1.85, 0.56, 1.15],
    [2.65, -0.85, 1.4, 0.68, 1.05], [2.45, -2.05, 1.25, 0.58, 0.95],
    [-2.4, -2.15, 1.3, 0.6, 1.0], [0.95, -2.45, 1.35, 0.56, 0.95],
  ];
  for (const [lx, lz, w, h, d] of perimeter) {
    if (frame.routeDist(lx, lz) < 2.1 + Math.max(w, d) * 0.45) continue;
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.28, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.22, ry: rand() * Math.PI * 2, rz: (rand() - 0.5) * 0.22,
      hsl: tint(0.78),
    });
  }
  for (let i = 0; i < 20; i++) {
    const a = rand() * Math.PI * 2, r = 3.2 + Math.sqrt(rand()) * 2.8;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (Math.hypot(lx - 2.9, lz - 1.4) < 1.05) continue;
    const w = 0.42 + rand() ** 1.4 * 0.92, h = w * (0.42 + rand() * 0.32), d = w * (0.68 + rand() * 0.42);
    if (frame.routeDist(lx, lz) < 2.1 + Math.max(w, d) * 0.45) continue;
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.28, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.4, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.4,
      hsl: tint(0.76),
    });
  }

  g.add(instancedFromItems(k.tableRock, k.rockMat, tables));
  g.add(instancedFromItems(k.slabThick, k.rockMat, slabs));
  g.add(instancedFromItems(k.wedge, k.rockMat, wedges));
  if (boulders.length) g.add(instancedFromItems(k.chunk, k.rockMat, boulders));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  return g;
}

// 4) 药王庙：巨型天然风化花岗岩山体（宽厚不对称风化叠岩约 5.5m 高）+ 底部嵌入岩体的石砌小龛 + 右侧实砌矮挡墙
function makeYaowangShrine(frame) {
  const k = landmarkKit(), rand = seededRand(20261202), g = new THREE.Group();
  const torsA = [], torsB = [], domes = [], chunks = [], masonry = [], cloths = [];
  const tint = (lit = 0.80) => [0.09 + (rand() - 0.5) * 0.02, 0.015, lit + (rand() - 0.5) * 0.08];
  const addRock = (list, lx, lz, yBase, w, h, d, rx, ry, rz, lit = 0.80) => list.push({
    x: lx, y: yBase + h * 0.5, z: lz, sx: w, sy: h, sz: d, rx, ry, rz, hsl: tint(lit),
  });

  // 1. 下层巨型天然花岗岩基岩
  addRock(domes, -3.05, -0.68, -1.2, 4.1, 3.65, 3.25, 0.05, 0.20, 0.14, 0.81);
  addRock(chunks, -4.35, -0.52, -1.25, 2.6, 2.75, 2.65, 0.08, 0.42, 0.22, 0.77);
  addRock(domes, 2.78, -0.36, -1.2, 4.2, 4.15, 3.35, -0.04, -0.20, -0.07, 0.82);
  addRock(chunks, 4.55, -0.62, -1.35, 2.45, 2.85, 2.55, 0.06, -0.38, -0.15, 0.76);
  addRock(domes, -0.1, -1.95, -1.25, 6.8, 5.15, 3.0, -0.04, 0.06, 0.02, 0.76);
  addRock(chunks, -0.15, -1.05, -0.95, 2.65, 3.15, 1.75, 0.0, 0.12, 0.0, 0.71);

  // 2. 前景左下圆浑卧石
  const nicheX = -0.12, nicheZ = 0.96;
  const frontY = frame.groundAt(-1.55, 1.75);
  const nicheGroundMax = Math.max(
    frame.groundAt(nicheX - 0.55, nicheZ - 0.4),
    frame.groundAt(nicheX + 0.55, nicheZ - 0.4),
    frame.groundAt(nicheX, nicheZ + 0.35),
    frontY,
  );
  const nicheY = nicheGroundMax + 0.42;
  addRock(domes, -1.78, 1.78, nicheY - 1.60, 3.85, 1.50, 2.35, 0.16, 0.22, -0.10, 0.84);

  // 3. 上层不对称风化花岗岩叠岩
  addRock(torsA, -1.55, -0.05, 2.15, 2.65, 0.86, 2.25, 0.08, 0.18, 0.19, 0.80);
  addRock(torsB, -2.55, -0.22, 2.62, 2.45, 0.82, 2.15, 0.06, 0.32, 0.22, 0.78);
  addRock(chunks, -0.85, -0.08, 2.48, 1.85, 0.74, 1.85, 0.04, 0.26, 0.15, 0.77);
  addRock(torsB, 1.52, -0.10, 2.52, 4.35, 1.15, 2.95, -0.05, -0.16, -0.09, 0.82);
  addRock(domes, 0.05, -0.72, 2.78, 2.95, 1.25, 2.45, 0.04, 0.12, 0.04, 0.75);
  addRock(domes, -1.85, -0.52, 3.25, 3.95, 1.55, 3.05, -0.04, 0.14, 0.08, 0.82);
  addRock(torsA, -2.25, -0.72, 4.38, 2.75, 0.78, 2.25, 0.03, -0.12, 0.06, 0.81);
  addRock(domes, 1.65, -0.45, 3.45, 4.45, 1.48, 3.10, 0.03, -0.14, -0.05, 0.83);
  addRock(torsB, 1.22, -0.68, 4.58, 3.55, 0.84, 2.45, -0.03, 0.08, -0.04, 0.82);
  addRock(torsA, -3.95, -0.22, 1.38, 2.15, 0.68, 1.95, 0.08, 0.34, 0.20, 0.78);
  addRock(torsB, -3.52, -0.42, 1.96, 1.95, 0.64, 1.85, 0.05, 0.22, 0.14, 0.79);

  // 4. 底部嵌入岩体的石砌小龛（真实 3D 暗腔 + 7 层干砌石墩 + 过梁与褪色布条）
  const innerW = 0.86, innerH = 0.94, innerD = 0.68;
  const cavityBack = new THREE.Mesh(new THREE.BoxGeometry(innerW + 0.04, innerH + 0.04, 0.14), k.darkMat);
  cavityBack.position.set(nicheX, nicheY + innerH * 0.5, nicheZ - innerD * 0.5 + 0.06);
  g.add(cavityBack);
  const cavityFloor = new THREE.Mesh(new THREE.BoxGeometry(innerW + 0.06, 0.08, innerD), k.darkMat);
  cavityFloor.position.set(nicheX, nicheY + 0.02, nicheZ);
  g.add(cavityFloor);
  const cavityTop = new THREE.Mesh(new THREE.BoxGeometry(innerW + 0.06, 0.08, innerD), k.darkMat);
  cavityTop.position.set(nicheX, nicheY + innerH - 0.01, nicheZ);
  g.add(cavityTop);
  for (const s of [-1, 1]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.06, innerH, innerD), k.darkMat);
    sideWall.position.set(nicheX + s * (innerW * 0.5 - 0.01), nicheY + innerH * 0.5, nicheZ);
    g.add(sideWall);
  }
  const accent = new THREE.Mesh(new THREE.SphereGeometry(0.085, 7, 6), new THREE.MeshStandardMaterial({ color: 0x9b2a1e, roughness: 0.9 }));
  accent.scale.set(1.1, 0.85, 0.9);
  accent.position.set(nicheX - 0.05, nicheY + 0.12, nicheZ - 0.10);
  g.add(accent);

  masonry.push({
    x: nicheX, y: nicheY - 0.05, z: nicheZ + 0.04,
    sx: 1.52, sy: 0.14, sz: 0.78, ry: 0.01, hsl: tint(0.77),
  });
  masonry.push({
    x: nicheX, y: nicheY - 0.36, z: nicheZ - 0.02,
    sx: 1.48, sy: 0.52, sz: 0.72, ry: 0.0, hsl: tint(0.72),
  });
  for (const s of [-1, 1]) {
    const px = nicheX + s * 0.57;
    for (let c = 0; c < 7; c++) {
      const ch = 0.128 + (c % 2) * 0.015;
      masonry.push({
        x: px + (rand() - 0.5) * 0.025, y: nicheY + 0.07 + c * 0.134, z: nicheZ + 0.02 + (rand() - 0.5) * 0.03,
        sx: 0.28 + rand() * 0.04, sy: ch, sz: 0.70 + rand() * 0.05,
        rx: (rand() - 0.5) * 0.03, ry: (rand() - 0.5) * 0.06, rz: (rand() - 0.5) * 0.03,
        hsl: tint(0.75 + (c % 2 ? 0.05 : -0.04)),
      });
    }
  }
  const lintelY = nicheY + innerH + 0.08;
  masonry.push({
    x: nicheX, y: lintelY, z: nicheZ + 0.04,
    sx: 1.56, sy: 0.15, sz: 0.80, ry: 0.015, rz: -0.01, hsl: tint(0.77),
  });
  masonry.push({
    x: nicheX + 0.02, y: lintelY + 0.12, z: nicheZ + 0.02,
    sx: 1.64, sy: 0.11, sz: 0.84, ry: -0.02, rz: 0.012, hsl: tint(0.80),
  });
  const clothTopY = lintelY + 0.19;
  cloths.push(
    { x: nicheX, y: clothTopY, z: nicheZ + 0.06, sx: 1.46, sy: 0.78, sz: 1, rx: -Math.PI / 2 + 0.06, rz: 0.03, color: 0xb7cc8f },
    { x: nicheX - 0.34, y: lintelY + 0.08, z: nicheZ + 0.44, sx: 0.54, sy: 0.18, sz: 1, rx: 0.14, ry: -0.04, rz: 0.08, color: 0xc2d59c },
    { x: nicheX + 0.05, y: lintelY + 0.03, z: nicheZ + 0.45, sx: 0.46, sy: 0.24, sz: 1, rx: 0.18, ry: 0.06, rz: -0.12, color: 0xb3c788 },
    { x: nicheX + 0.42, y: lintelY + 0.09, z: nicheZ + 0.44, sx: 0.44, sy: 0.16, sz: 1, rx: 0.12, ry: -0.05, rz: 0.06, color: 0xc8d8a5 },
    { x: nicheX - 0.69, y: lintelY + 0.02, z: nicheZ + 0.37, sx: 0.16, sy: 0.28, sz: 1, rx: 0.12, ry: -0.45, rz: 0.16, color: 0xb0c486 },
  );

  // 5. 右侧干砌矮石挡墙
  const wallX0 = nicheX + 0.70, wallX1 = nicheX + 2.38, wallZ = nicheZ + 0.34;
  const wallBase = Math.min(frame.groundAt(wallX0, wallZ), frame.groundAt(wallX1, wallZ)) - 0.22;
  const wallTop = nicheY - 0.02;
  const wallH = Math.max(0.88, wallTop - wallBase);
  const wallCore = new THREE.Mesh(
    new THREE.BoxGeometry(wallX1 - wallX0 - 0.04, wallH, 0.56),
    new THREE.MeshStandardMaterial({ map: stone, color: 0x767874, roughness: 0.98 }),
  );
  wallCore.position.set((wallX0 + wallX1) * 0.5, wallTop - wallH * 0.5, wallZ - 0.14);
  wallCore.rotation.y = 0.08;
  g.add(wallCore);
  const courses = Math.max(5, Math.round(wallH / 0.145));
  for (let c = 0; c < courses; c++) {
    const cy = wallTop - 0.09 - c * (wallH / courses);
    const cols = 6 + (c % 2);
    for (let i = 0; i < cols; i++) {
      const f = (i + 0.5) / cols;
      const lx = wallX0 + (wallX1 - wallX0) * f + (rand() - 0.5) * 0.035;
      const lz = wallZ + 0.16 - (lx - (wallX0 + wallX1) * 0.5) * 0.08 + (rand() - 0.5) * 0.03;
      chunks.push({
        x: lx, y: cy, z: lz,
        sx: (wallX1 - wallX0) / cols * (1.12 + rand() * 0.2),
        sy: (wallH / courses) * (1.0 + rand() * 0.22),
        sz: 0.26 + rand() * 0.1,
        rx: (rand() - 0.5) * 0.08, ry: 0.08 + (rand() - 0.5) * 0.16, rz: (rand() - 0.5) * 0.08,
        hsl: tint(0.71 + rand() * 0.15),
      });
    }
  }
  for (let i = 0; i < 4; i++) {
    const f = (i + 0.5) / 4;
    const lx = wallX0 + (wallX1 - wallX0) * f;
    const lz = wallZ - 0.02 - (lx - (wallX0 + wallX1) * 0.5) * 0.08;
    masonry.push({
      x: lx, y: wallTop + 0.04, z: lz,
      sx: (wallX1 - wallX0) / 4 + 0.06, sy: 0.12, sz: 0.58,
      ry: 0.08 + (rand() - 0.5) * 0.05, hsl: tint(0.77),
    });
  }
  cloths.push({ x: wallX0 + 0.42, y: wallTop - wallH * 0.52, z: wallZ + 0.30, sx: 0.13, sy: 0.36, sz: 1, rx: 0.08, ry: 0.2, rz: -0.14, color: 0xe8e6e0 });

  // 6. 前景与四周低矮天然散落岩块
  const scatter = [
    [-3.65, 2.35, 1.85, 0.88, 1.35], [-0.45, 3.15, 1.48, 0.58, 1.12],
    [4.25, 1.85, 1.75, 0.85, 1.3], [-4.85, 0.85, 1.65, 0.88, 1.25],
    [4.95, 0.35, 1.6, 0.95, 1.35],
  ];
  for (const [lx, lz, w, h, d] of scatter) {
    if (frame.routeDist(lx, lz) < 2.2 + Math.max(w, d) * 0.45) continue;
    if (Math.hypot(lx - 2.6, lz - 2.6) < 1.35) continue;
    chunks.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.26, z: lz, sx: w, sy: h, sz: d,
      rx: (rand() - 0.5) * 0.25, ry: rand() * Math.PI * 2, rz: (rand() - 0.5) * 0.25, hsl: tint(0.79),
    });
  }

  g.add(instancedFromItems(k.torBlock, k.rockMat, torsA));
  g.add(instancedFromItems(k.torBlockAlt, k.rockMat, torsB));
  g.add(instancedFromItems(k.domeCap, k.rockMat, domes));
  if (chunks.length) g.add(instancedFromItems(k.chunk, k.rockMat, chunks));
  g.add(instancedFromItems(k.box, k.rockMat, masonry));
  g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  if (frame.routeDist(-3.45, 2.72) > 2.2) addSmallStele(g, frame, k, -3.45, 2.72, '山', 0.36, 0.74, 0.12, 0.24, 0.36);
  return g;
}

// 5) 雷公庙遗址：干砌石基残墙 + 风化银灰坍塌木屋架与歪斜屋顶木板（对照 41_雷公庙_坍塌木屋遗址）
function makeThunderRuins(frame) {
  const k = landmarkKit(), rand = seededRand(20261203), g = new THREE.Group();
  const slabs = [], boulders = [], pebbles = [], logs = [], planks = [];
  const tint = (lit = 0.66) => [0.09 + (rand() - 0.5) * 0.03, 0.025, lit + (rand() - 0.5) * 0.12];
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const dryWall = (x0, z0, x1, z1, maxH, gap = null) => {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len, ry = Math.atan2(-uz, ux);
    const steps = Math.max(2, Math.ceil(len / 0.42));
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      if (gap && f > gap[0] && f < gap[1]) continue;
      const ragged = 0.5 + 0.5 * Math.sin(f * 8.1 + x0 * 1.7);
      const h = maxH * (0.4 + 0.6 * ragged);
      const courses = Math.max(1, Math.round(h / 0.21));
      for (let c = 0; c < courses; c++) {
        const lx = x0 + dx * f + ux * (c % 2 ? 0.12 : -0.1) + (rand() - 0.5) * 0.04;
        const lz = z0 + dz * f + uz * (c % 2 ? 0.12 : -0.1) + (rand() - 0.5) * 0.04;
        if (frame.routeDist(lx, lz) < 2.2) continue;
        slabs.push({
          x: lx, y: frame.groundAt(lx, lz) + 0.06 + c * 0.19, z: lz,
          sx: 0.44 + rand() * 0.16, sy: 0.16 + rand() * 0.07, sz: 0.34 + rand() * 0.12,
          rx: (rand() - 0.5) * 0.08, ry: ry + (rand() - 0.5) * 0.22, rz: (rand() - 0.5) * 0.08,
          hsl: tint(0.56 + rand() * 0.16),
        });
      }
    }
  };
  // 干砌低石墙基址
  dryWall(-2.8, -1.5, 2.4, -1.5, 1.05);
  dryWall(-2.8, -1.5, -2.8, 1.2, 0.92);
  dryWall(-2.8, 1.2, -1.1, 1.2, 0.62);
  // 坍塌银灰风化圆木骨架（左高右倾倒塌，对照 41_*）
  const silverWood = 0x8b867e, darkWood = 0x6c6760;
  const colPts = [
    [-2.1, -1.15, 2.35, 0.08], [-0.45, -1.15, 2.45, 0.14], [1.15, -1.15, 1.75, 0.38],
    [-2.1, 0.95, 1.85, 0.10], [-0.35, 0.95, 1.98, 0.22], [1.35, 0.85, 1.05, 0.55],
  ];
  const tops = colPts.map(([lx, lz, h, tilt]) => {
    const gy = frame.groundAt(lx, lz) - 0.08;
    const top = P(lx + tilt * 1.15, gy + h, lz + tilt * 0.22);
    logs.push(beamItem(P(lx, gy, lz), top, 0.16, silverWood));
    return top;
  });
  // 横梁、纵檩与向右倒塌的斜撑圆木
  for (const [ia, ib] of [[0, 1], [1, 2], [3, 4], [4, 5], [0, 3], [1, 4], [2, 5]]) {
    logs.push(beamItem(tops[ia], tops[ib], 0.135, darkWood));
  }
  logs.push(beamItem(P(1.3, frame.groundAt(1.3, -0.4) + 1.45, -0.4), P(3.35, frame.groundAt(3.35, 0.4) + 0.12, 0.4), 0.14, silverWood));
  logs.push(beamItem(P(0.95, frame.groundAt(0.95, 0.5) + 1.38, 0.5), P(2.95, frame.groundAt(2.95, 1.05) + 0.1, 1.05), 0.13, darkWood));
  // 歪斜塌落的银灰木屋顶板（对照 41_* 左半悬搭、中段滑落斜搭的屋面板）
  for (let i = 0; i < 8; i++) {
    const x = -1.9 + i * 0.22;
    planks.push({
      x, y: frame.groundAt(x, 0.45) + 1.42 + (i % 2) * 0.05, z: 0.45,
      sx: 0.19, sy: 0.055, sz: 1.65, rx: 0.34, ry: (rand() - 0.5) * 0.08, rz: 0.06, color: i % 2 ? 0x918b82 : 0x7d7870,
    });
  }
  for (let i = 0; i < 6; i++) {
    const x = -0.35 + i * 0.24;
    planks.push({
      x, y: frame.groundAt(x, -0.1) + 1.85 - i * 0.08, z: -0.1,
      sx: 0.21, sy: 0.055, sz: 2.25, rx: 0.52 + i * 0.04, ry: 0.12, rz: -0.22, color: i % 2 ? 0x87827a : 0x76716a,
    });
  }
  // 周围散落石块
  for (let i = 0; i < 18; i++) {
    const a = rand() * Math.PI * 2, r = 1.4 + rand() * 2.8;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.1) continue;
    const w = 0.32 + rand() * 0.58, h = w * (0.45 + rand() * 0.3);
    boulders.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.34, z: lz, sx: w, sy: h, sz: w * (0.7 + rand() * 0.4),
      rx: (rand() - 0.5) * 0.5, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.5, hsl: tint(0.62),
    });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (pebbles.length) g.add(instancedFromItems(k.pebble, k.rockMat, pebbles));
  g.add(instancedFromItems(k.cyl, k.woodMat, logs));
  g.add(instancedFromItems(k.box, k.woodMat, planks));
  return g;
}

// 6a) 大文公庙（highGate，约 3538m）：高山厚石砌殿宇 + 深灰铁瓦硬山顶 + 挡风石墙 + 香炉与石碑
function makeDawengongTemple(frame) {
  const k = landmarkKit(), rand = seededRand(20261251), g = new THREE.Group();
  const slabs = [], boulders = [], roofs = [], posts = [], cloths = [];
  const wallMat = new THREE.MeshStandardMaterial({ map: stone, color: 0x99958d, roughness: 0.96, flatShading: true });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.64, metalness: 0.45, flatShading: true });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x4d2a1e, roughness: 0.90 });
  const baseY = frame.groundAt(0, 0);
  // 贴坡厚重台阶石基（向下埋深避免高坡悬空）
  const W = 4.4, D = 3.4, wallH = 2.25, gableH = 1.08, plinthTop = 0.48;
  const minG = Math.min(frame.groundAt(-2.5, -2.0), frame.groundAt(2.5, -2.0), frame.groundAt(-2.5, 2.2), frame.groundAt(2.5, 2.2));
  const plinthH = Math.max(1.2, baseY + plinthTop - (minG - 0.85));
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.9, plinthH, D + 1.2), wallMat);
  plinth.position.set(0, baseY + plinthTop - plinthH / 2, 0.15);
  g.add(plinth);
  // 石砌殿墙与山墙
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, wallH, D), wallMat);
  walls.position.y = baseY + plinthTop + wallH / 2;
  g.add(walls);
  const gShape = new THREE.Shape();
  gShape.moveTo(-W / 2, 0); gShape.lineTo(W / 2, 0); gShape.lineTo(0, gableH); gShape.closePath();
  const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: D, bevelEnabled: false });
  gGeo.translate(0, 0, -D / 2);
  const gable = new THREE.Mesh(gGeo, wallMat);
  gable.position.y = baseY + plinthTop + wallH;
  g.add(gable);
  // 铁瓦硬山双坡顶（太白山高山古庙抗风铁瓦特色 + 屋脊压石）
  const slope = Math.hypot(W / 2 + 0.35, gableH), pitch = Math.atan2(gableH, W / 2 + 0.35);
  for (const side of [-1, 1]) {
    roofs.push({
      x: side * (W / 4 + 0.1), y: baseY + plinthTop + wallH + gableH / 2 + 0.08, z: 0,
      sx: slope + 0.32, sy: 0.14, sz: D + 0.72, rz: side > 0 ? -pitch : pitch, color: 0x3b4249,
    });
    // 铁瓦垄筋
    for (let r = -D / 2 - 0.25; r <= D / 2 + 0.26; r += 0.38) {
      roofs.push({
        x: side * (W / 4 + 0.12), y: baseY + plinthTop + wallH + gableH / 2 + 0.17, z: r,
        sx: slope + 0.3, sy: 0.06, sz: 0.09, rz: side > 0 ? -pitch : pitch, color: 0x4b535b,
      });
    }
  }
  roofs.push({ x: 0, y: baseY + plinthTop + wallH + gableH + 0.18, z: 0, sx: 0.34, sy: 0.22, sz: D + 0.84, color: 0x2f353b });
  g.add(instancedFromItems(k.box, ironMat, roofs));
  // 殿门、朱漆门框与“大文公庙”匾额
  const doorH = 1.66, doorY = baseY + plinthTop + doorH / 2 + 0.02;
  const doorway = new THREE.Mesh(new THREE.BoxGeometry(1.06, doorH, 0.12), k.darkMat);
  doorway.position.set(0, doorY, D / 2 + 0.02);
  g.add(doorway);
  for (const sx of [-0.62, 0.62]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, doorH + 0.16, 0.22), woodMat);
    post.position.set(sx, doorY + 0.04, D / 2 + 0.06);
    g.add(post);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.22, 0.28), woodMat);
  lintel.position.set(0, baseY + plinthTop + doorH + 0.14, D / 2 + 0.08);
  g.add(lintel);
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.44, 0.08), makePlaqueMaterial('大 文 公 庙', '', { bg: '#4e2017', border: '#d9b16e', fg: '#f8e0ad' }));
  plaque.position.set(0, baseY + plinthTop + doorH + 0.42, D / 2 + 0.10);
  g.add(plaque);
  // 殿前石香炉与三步石阶
  const censerY = frame.groundAt(0, D / 2 + 1.55);
  const censerBase = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.56, 8), wallMat);
  censerBase.position.set(0, censerY + 0.26, D / 2 + 1.55);
  const censerBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.34, 0.36, 8), ironMat);
  censerBowl.position.set(0, censerY + 0.68, D / 2 + 1.55);
  g.add(censerBase, censerBowl);
  for (let s = 0; s < 3; s++) {
    slabs.push({ x: 0, y: baseY + plinthTop - 0.14 * s - 0.06, z: D / 2 + 0.45 + s * 0.38, sx: 1.72, sy: 0.16, sz: 0.42, hsl: [0.09, 0.025, 0.64] });
  }
  // 两侧低矮高山挡风干砌石墙
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const lx = side * (W / 2 + 0.85 + i * 0.28), lz = 1.65 - i * 0.42;
      if (frame.routeDist(lx, lz) < 2.2) continue;
      for (let c = 0; c < 4; c++) {
        slabs.push({
          x: lx + (c % 2 ? 0.08 : -0.08), y: frame.groundAt(lx, lz) + 0.08 + c * 0.21, z: lz,
          sx: 0.46, sy: 0.19, sz: 0.38, ry: side * 0.6 + (rand() - 0.5) * 0.15, hsl: [0.09, 0.025, 0.56 + (c % 2) * 0.08],
        });
      }
    }
  }
  // 庙前石碑与高风经幡桩
  if (frame.routeDist(-2.85, 2.35) > 2.4) addSmallStele(g, frame, k, -2.85, 2.35, '大文公庙', 0.66, 1.32, 0.20, 0.25, 0.96);
  for (const [px, pz, col] of [[2.85, 2.05, PRAYER_COLORS[2]], [3.25, 0.55, PRAYER_COLORS[0]], [-3.15, -0.45, PRAYER_COLORS[4]]]) {
    if (frame.routeDist(px, pz) < 2.3) continue;
    const gy = frame.groundAt(px, pz);
    posts.push({ x: px, y: gy + 1.25, z: pz, sx: 0.085, sy: 2.5, sz: 0.085, color: 0x6b5642 });
    cloths.push({ x: px + 0.34, y: gy + 2.15, z: pz, sx: 0.62, sy: 0.28, sz: 1, ry: 0.35, rz: 0.14, color: col });
  }
  for (let i = 0; i < 12; i++) {
    const a = rand() * Math.PI * 2, r = 3.5 + rand() * 3.0, lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.4) continue;
    const w = 0.5 + rand() * 0.75, h = w * 0.55;
    boulders.push({ x: lx, y: frame.groundAt(lx, lz) + h * 0.32, z: lz, sx: w, sy: h, sz: w * 0.8, ry: rand() * 6.28, hsl: [0.09, 0.025, 0.62] });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (boulders.length) g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (posts.length) g.add(instancedFromItems(k.box, k.woodMat, posts));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  return g;
}

// 6b) 放羊寺（shelter，约 3100m 缓台营地）：
//     草甸原木石基草皮顶避风木屋（对照 43_放羊寺营地）+ 古寺残垣与三尊明代花岗岩石羊（对照北坡西线调查 640.html）
function makeFangyangTemple(frame) {
  const k = landmarkKit(), rand = seededRand(20261252), g = new THREE.Group();
  const logs = [], slabs = [], boulders = [], sheepParts = [], cloths = [];
  const logMat = new THREE.MeshStandardMaterial({ color: 0x7a654f, roughness: 0.96, flatShading: true });
  const turfMat = new THREE.MeshStandardMaterial({ color: 0x5c6838, roughness: 0.98, flatShading: true });
  const sheepMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xc2beb4, roughness: 0.92, flatShading: true });
  const baseY = frame.groundAt(0, 0);

  // 1) 低矮原木立柱 + 石基 + 草皮覆顶高山木屋（对照 43_放羊寺营地_草甸帐篷与木屋）
  const W = 5.35, D = 3.0, H = 1.76;
  const minG = Math.min(frame.groundAt(-2.3, -1.7), frame.groundAt(2.3, -1.7), frame.groundAt(-2.3, 1.7), frame.groundAt(2.3, 1.7));
  const plinthH = Math.max(0.95, baseY + 0.16 - (minG - 0.65));
  const baseBox = new THREE.Mesh(new THREE.BoxGeometry(W + 0.55, plinthH, D + 0.55), k.rockMat);
  baseBox.position.set(0, baseY + 0.16 - plinthH / 2, 0);
  g.add(baseBox);
  const innerDark = new THREE.Mesh(new THREE.BoxGeometry(W - 0.36, H - 0.12, D - 0.36), k.darkMat);
  innerDark.position.set(0, baseY + 0.16 + H / 2, 0);
  innerDark.userData.solidRock = true;
  g.add(innerDark);
  // 密排竖立原木前壁与侧壁（留出中央深色门洞）
  for (let x = -W / 2 + 0.14; x <= W / 2 - 0.14; x += 0.22) {
    const inDoor = Math.abs(x - 0.18) < 0.46;
    if (!inDoor) logs.push({ x, y: baseY + 0.16 + H / 2, z: D / 2 - 0.08, sx: 0.17, sy: H + 0.08, sz: 0.17, rz: (rand() - 0.5) * 0.05, color: rand() < 0.5 ? 0x7e6852 : 0x6c5743 });
    logs.push({ x, y: baseY + 0.16 + H / 2, z: -D / 2 + 0.08, sx: 0.17, sy: H + 0.08, sz: 0.17, rz: (rand() - 0.5) * 0.05, color: 0x6b5642 });
  }
  for (let z = -D / 2 + 0.24; z <= D / 2 - 0.24; z += 0.24) {
    for (const sx of [-W / 2 + 0.1, W / 2 - 0.1]) {
      logs.push({ x: sx, y: baseY + 0.16 + H / 2, z, sx: 0.17, sy: H + 0.08, sz: 0.17, color: 0x735e48 });
    }
  }
  // 两侧护脚干砌石堆（对照 43_* 木屋左右压脚块石）
  for (const sx of [-W / 2 - 0.38, W / 2 + 0.38]) {
    for (let i = 0; i < 6; i++) {
      const lz = -1.1 + i * 0.44, gy = frame.groundAt(sx, lz);
      slabs.push({ x: sx + (rand() - 0.5) * 0.25, y: gy + 0.32 + (i % 2) * 0.24, z: lz, sx: 0.62, sy: 0.34, sz: 0.52, ry: rand() * 3, hsl: [0.09, 0.03, 0.58 + rand() * 0.1] });
    }
  }
  // 原木檩条与厚实草皮覆顶（对照 43_* 标志性草皮厚屋顶）
  const beamBar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, W + 0.7, 7), logMat);
  beamBar.rotation.z = Math.PI / 2;
  beamBar.position.set(0, baseY + 0.16 + H + 0.06, D / 2 + 0.06);
  g.add(beamBar);
  const turfRoof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.68, 0.42, D + 0.72), turfMat);
  turfRoof.position.set(0, baseY + 0.16 + H + 0.30, 0);
  turfRoof.rotation.x = 0.08;
  g.add(turfRoof);
  // 屋顶起伏草皮垛
  const turfCap = new THREE.Mesh(makeSculptedRockGeo(20261253, 0.24, 1), turfMat);
  turfCap.scale.set(2.35, 0.95, 1.85);
  turfCap.position.set(0, baseY + 0.16 + H + 0.48, -0.05);
  g.add(turfCap);
  // 门楣蓝色小木牌“放羊寺”（对照 43_* 门上方小蓝牌）
  const signMesh = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.30, 0.05), makePlaqueMaterial('放羊寺', '', { bg: '#214d80', border: '#c9d9eb', fg: '#ffffff', w: 320, h: 120 }));
  signMesh.position.set(0.18, baseY + 0.16 + H - 0.12, D / 2 + 0.05);
  g.add(signMesh);

  // 2) 木屋旁侧玛尼石堆与斜插红经幡杆（对照 43_* 右侧石堆与红条杆）
  const cx = 3.15, cz = 0.95, cy = frame.groundAt(cx, cz);
  for (let i = 0; i < 6; i++) {
    const w = 0.92 - i * 0.11;
    slabs.push({ x: cx + (rand() - 0.5) * 0.12, y: cy + 0.12 + i * 0.17, z: cz + (rand() - 0.5) * 0.12, sx: w, sy: 0.17, sz: w * 0.85, ry: i * 0.8, hsl: [0.09, 0.025, 0.62 + (i % 2) * 0.08] });
  }
  logs.push({ x: cx - 0.15, y: cy + 1.55, z: cz - 0.1, sx: 0.07, sy: 3.1, sz: 0.07, rz: 0.22, color: 0x6f5a46 });
  cloths.push({ x: cx - 0.52, y: cy + 2.72, z: cz - 0.1, sx: 0.62, sy: 0.18, sz: 1, ry: 0.2, rz: 0.18, color: 0xc23c2c });

  // 3) 缓台古寺残垣与三尊明代花岗岩石羊雕塑（对照 tbpark.com 640.html 约3100m缓台遗址与明代石羊）
  for (let i = 0; i < 9; i++) {
    const lx = -5.6 + i * 0.42, lz = -1.6 + Math.sin(i * 0.5) * 0.2;
    if (frame.routeDist(lx, lz) < 2.2) continue;
    for (let c = 0; c < 3 + (i % 2); c++) {
      slabs.push({ x: lx, y: frame.groundAt(lx, lz) + 0.08 + c * 0.21, z: lz, sx: 0.44, sy: 0.19, sz: 0.36, ry: 0.15, hsl: [0.09, 0.03, 0.54 + rand() * 0.12] });
    }
  }
  function addStoneSheep(sx, sz, yaw, scale = 1.0, buried = false) {
    if (frame.routeDist(sx, sz) < 2.5) return;
    const sg = new THREE.Group();
    const gy = frame.groundAt(sx, sz) - (buried ? 0.18 : 0.04);
    sg.position.set(sx, gy, sz);
    sg.rotation.y = yaw;
    sg.scale.setScalar(scale);
    // 雕凿石座
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.36, 0.68), k.rockMat);
    ped.position.y = 0.12;
    sg.add(ped);
    // 伏卧/伫立石羊躯干（圆润雕刻花岗岩）
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.62, 5, 8), sheepMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.58, 0);
    sg.add(body);
    // 昂起的脖颈与羊首
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.20, 0.44, 7), sheepMat);
    neck.position.set(0.42, 0.80, 0);
    neck.rotation.z = -0.35;
    sg.add(neck);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.20), sheepMat);
    head.position.set(0.58, 0.98, 0);
    head.rotation.z = -0.18;
    sg.add(head);
    // 标志性弯曲盘羊石角（双侧 C 形角）
    const hornGeo = new THREE.TorusGeometry(0.14, 0.042, 6, 10, Math.PI * 1.35);
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(hornGeo, sheepMat);
      horn.position.set(0.46, 1.04, side * 0.13);
      horn.rotation.set(side * 0.42, side * 0.35, 1.65);
      sg.add(horn);
    }
    // 曲跪前腿与后腿石雕
    for (const [lx, lz] of [[-0.28, 0.18], [-0.28, -0.18], [0.28, 0.18], [0.28, -0.18]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.14), sheepMat);
      leg.position.set(lx, 0.38, lz);
      sg.add(leg);
    }
    g.add(sg);
  }
  addStoneSheep(-3.2, 1.65, 0.55, 1.08, false);
  addStoneSheep(-4.6, 0.65, 0.92, 0.98, false);
  addStoneSheep(-2.1, -2.15, -0.45, 0.92, true);
  if (frame.routeDist(-4.2, 2.25) > 2.3) addSmallStele(g, frame, k, -4.2, 2.25, '放羊寺', 0.58, 1.18, 0.18, 0.32, 0.82);

  g.add(instancedFromItems(k.cyl, logMat, logs));
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (boulders.length) g.add(instancedFromItems(k.boulder, k.rockMat, boulders));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  return g;
}

// 6c) 明星寺（明心寺，mingxing，约 2880m）：
//     依崖夯土土坯房 + 贴崖原木斜坡雨棚（对照 44_明星寺_土坯房）+ 旁侧依崖石窟拱龛与暖光香案（对照历史记录 5033）
function makeMingxingGrotto(frame) {
  const k = landmarkKit(), rand = seededRand(20261254), g = new THREE.Group();
  const cliffBlocks = [], logs = [], slabs = [], cloths = [];
  // 夯土土坯墙材质（带水平夯层肌理）
  const adobeCanvas = document.createElement('canvas');
  adobeCanvas.width = 256; adobeCanvas.height = 256;
  const actx = adobeCanvas.getContext('2d');
  actx.fillStyle = '#b9a68a'; actx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) {
    actx.fillStyle = y % 64 === 0 ? 'rgba(90,74,54,0.18)' : 'rgba(225,212,188,0.14)';
    actx.fillRect(0, y, 256, 4);
    for (let x = 0; x < 256; x += 6) {
      actx.fillStyle = `rgba(110,92,68,${0.04 + rand() * 0.12})`;
      actx.fillRect(x, y + rand() * 28, 5, 5);
    }
  }
  const adobeTex = new THREE.CanvasTexture(adobeCanvas);
  adobeTex.colorSpace = THREE.SRGBColorSpace; adobeTex.wrapS = adobeTex.wrapT = THREE.RepeatWrapping;
  const adobeMat = new THREE.MeshStandardMaterial({ map: adobeTex, roughness: 0.97 });
  const roofSheetMat = new THREE.MeshStandardMaterial({ color: 0x3b4448, roughness: 0.88, side: THREE.DoubleSide });
  const logMat = new THREE.MeshStandardMaterial({ color: 0x766e64, roughness: 0.95 });
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const baseY = frame.groundAt(0, 0);

  // 1) 背后拔地而起的陡峭花岗岩崖壁与悬挑岩檐（完全嵌入上坡地形）
  const cliffSpecs = [
    [-3.2, -2.5, 4.4, 6.8, 3.6, 0.12], [0.2, -2.8, 5.2, 7.6, 3.9, -0.08], [3.6, -2.4, 4.6, 6.4, 3.6, 0.18],
    [-1.4, -2.2, 4.8, 3.4, 3.4, 0.05], [2.4, -2.0, 4.2, 3.6, 3.2, -0.14],
    [0.0, -1.6, 6.6, 2.2, 3.0, 0.02], // 悬挑岩眉
  ];
  for (const [cx, cz, sx, sy, sz, ry] of cliffSpecs) {
    const gy = frame.groundAt(cx, cz);
    cliffBlocks.push({
      x: cx, y: gy + sy * 0.36 + (cz > -2.0 ? 2.6 : 0), z: cz, sx, sy, sz,
      rx: (rand() - 0.5) * 0.12, ry, rz: (rand() - 0.5) * 0.1, hsl: [0.10, 0.03, 0.44 + rand() * 0.14],
    });
  }

  // 2) 依崖夯土土坯房主体（对照 44_明星寺_土坯房：厚实夯土墙、小方窗、红字木牌、小蓝牌门洞）
  const W = 7.15, D = 2.9, H = 2.55;
  const minG = Math.min(frame.groundAt(-2.8, 0.8), frame.groundAt(2.8, 0.8), frame.groundAt(-2.8, -1.2), frame.groundAt(2.8, -1.2));
  const plinthH = Math.max(0.9, baseY - (minG - 0.75));
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, plinthH, D + 0.3), k.rockMat);
  plinth.position.set(-0.6, baseY - plinthH / 2, 0.0);
  g.add(plinth);
  const adobeWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), adobeMat);
  adobeWall.position.set(-0.6, baseY + H / 2, 0.0);
  adobeWall.userData.solidRock = true;
  g.add(adobeWall);
  // Thin horizontal rammed-earth lifts and irregular formwork holes, ref 44.
  const courses = [];
  for (let i=1;i<12;i++) {
    courses.push({x:-.6,y:baseY+i*.205,z:D/2+.005,sx:W,sy:.016,sz:.012,color:0x886d50});
    if (i%3) continue;
    for (let j=0;j<6;j++) {
      courses.push({x:-3.6+j*1.08,y:baseY+i*.205+.055,z:D/2+.02,sx:.072,sy:.056,sz:.052,color:0x403229});
    }
  }
  g.add(instancedFromItems(k.box,k.woodMat,courses,false));
  // 深色木框门洞（右侧）+ 门上小蓝牌“明星寺”
  const doorX = 1.15, doorH = 1.88;
  const doorway = new THREE.Mesh(new THREE.BoxGeometry(0.96, doorH, 0.16), k.darkMat);
  doorway.position.set(doorX, baseY + doorH / 2, D / 2 + 0.02);
  const doorLintel = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.18, 0.24), logMat);
  doorLintel.position.set(doorX, baseY + doorH + 0.08, D / 2 + 0.05);
  const blueTag = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.05), makePlaqueMaterial('明星寺', '', { bg: '#214c7e', border: '#c5d7ea', fg: '#ffffff', w: 256, h: 108 }));
  blueTag.position.set(doorX, baseY + doorH + 0.28, D / 2 + 0.06);
  g.add(doorway, doorLintel, blueTag);
  // 夯土墙中部小方窗与上方红字指示木牌“平安寺 ← 明星寺”（对照 44_*）
  const winHole = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.56, 0.14), k.darkMat);
  winHole.position.set(-0.65, baseY + 1.38, D / 2 + 0.02);
  const trailSign = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.34, 0.05), makePlaqueMaterial('明星寺 · 明心寺', '平安寺方向', { bg: '#c8b89a', border: '#7b6346', fg: '#a52a1e', subFg: '#4c3a28', w: 420, h: 150 }));
  trailSign.position.set(-0.65, baseY + 1.76, D / 2 + 0.06);
  g.add(winHole, trailSign);

  // 3) 依崖单坡原木雨棚（紧扣岩壁向外斜搭，原木挑梁+长圆木椽条+深灰压棚板，对照 44_*）
  const roofSheet = new THREE.Mesh(new THREE.BoxGeometry(W + 1.15, 0.09, D + 1.25), roofSheetMat);
  roofSheet.position.set(-0.55, baseY + H + 0.22, 0.15);
  roofSheet.rotation.x = 0.34;
  g.add(roofSheet);
  for (let x = -3.45; x <= 2.35; x += 0.42) {
    logs.push(beamItem(P(x, baseY + H + 0.72, -1.35), P(x, baseY + H - 0.12, D / 2 + 0.78), 0.105, 0x7a7268));
  }
  logs.push(beamItem(P(-3.65, baseY + H - 0.16, D / 2 + 0.62), P(2.55, baseY + H - 0.16, D / 2 + 0.62), 0.14, 0x6f685e));
  for (const bx of [-2.8, -0.9, 1.0, 2.2]) {
    logs.push(beamItem(P(bx, baseY + H - 0.32, D / 2 - 0.1), P(bx, baseY + H - 0.20, D / 2 + 0.72), 0.13, 0x675e53));
  }

  // 4) 旁侧依崖石窟拱龛（衔接历史“石窟依崖明星寺”记载）：深凹崖洞、石拱券、小香案与微弱暖油灯光
  const gx = 3.55, gz = -0.35, ggy = frame.groundAt(gx, gz);
  const caveHole = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.94, 0.72, 10, 1, false, 0, Math.PI), k.darkMat);
  caveHole.rotation.z = Math.PI / 2; caveHole.rotation.y = Math.PI / 2;
  caveHole.position.set(gx, ggy + 1.05, gz + 0.05);
  const caveBack = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.85, 0.55), k.darkMat);
  caveBack.position.set(gx, ggy + 0.95, gz - 0.15);
  g.add(caveHole, caveBack);
  // 拱券叠石门框
  for (let i = 0; i < 7; i++) {
    const a = (i / 6) * Math.PI;
    slabs.push({ x: gx + Math.cos(a) * 0.96, y: ggy + 1.12 + Math.sin(a) * 0.88, z: gz + 0.25, sx: 0.42, sy: 0.24, sz: 0.42, rz: a - Math.PI / 2, hsl: [0.09, 0.03, 0.54] });
  }
  // 石窟前矮香案与微光长明灯
  const altar = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.68, 0.52), k.rockMat);
  altar.position.set(gx, ggy + 0.34, gz + 0.36);
  const lampOrb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshStandardMaterial({ color: 0xffc66e, emissive: 0xff8c28, emissiveIntensity: 1.8, toneMapped: false }));
  lampOrb.position.set(gx, ggy + 0.82, gz + 0.34);
  g.add(altar, lampOrb);
  // 石阶与树挂祈福布条（对照 bykeer 图 13 松林布条）
  for (let s = 0; s < 3; s++) {
    slabs.push({ x: doorX, y: baseY - 0.12 - s * 0.12, z: D / 2 + 0.48 + s * 0.42, sx: 1.4, sy: 0.16, sz: 0.44, hsl: [0.09, 0.03, 0.58] });
  }
  const rx = -3.85, rz = 1.65;
  if (frame.routeDist(rx, rz) > 2.4) {
    const rgy = frame.groundAt(rx, rz);
    logs.push(beamItem(P(rx, rgy - 0.1, rz), P(rx + 0.1, rgy + 3.2, rz - 0.08), 0.18, 0x4f4338));
    cloths.push(
      { x: rx + 0.22, y: rgy + 1.85, z: rz + 0.12, sx: 0.26, sy: 0.68, sz: 1, ry: 0.35, rz: 0.08, color: 0xc23c2c },
      { x: rx - 0.18, y: rgy + 1.62, z: rz + 0.16, sx: 0.24, sy: 0.58, sz: 1, ry: -0.45, rz: -0.1, color: 0xe2dcd0 },
      { x: rx + 0.08, y: rgy + 2.25, z: rz - 0.12, sx: 0.22, sy: 0.54, sz: 1, ry: 1.1, rz: 0.12, color: 0xd9b33e },
    );
  }
  g.add(instancedFromItems(k.boulder, k.rockMat, cliffBlocks));
  g.add(instancedFromItems(k.cyl, logMat, logs));
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  return g;
}

// 6d) 平安寺（forest，约 2790m 观云山梁）：
//     低矮蓝色铁皮顶石屋与开阔草地院落（对照 45_平安寺_蓝色铁皮顶石屋）+ 历史铸铁古碑（对照 5033）+ 观云石栏
//     注：不设高耸金属导航塔，避免与鳌山导航架混淆
function makePinganCourtyard(frame) {
  const k = landmarkKit(), rand = seededRand(20261255), g = new THREE.Group();
  const slabs = [], roofs = [], posts = [], cloths = [], shrubs = [];
  const wallMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xafa184, roughness: 0.96, flatShading: true });
  const blueRoofMat = new THREE.MeshStandardMaterial({ color: 0x57a4d4, roughness: 0.58, metalness: 0.32, flatShading: true });
  const ironSteleMat = new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.54, metalness: 0.68, flatShading: true });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x543c2b, roughness: 0.93 });
  const turfMat = new THREE.MeshStandardMaterial({ color: 0x5f7236, roughness: 0.97, flatShading: true });
  const baseY = frame.groundAt(0, 0);

  // 1) 低矮蓝色铁皮人字顶石屋主殿（对照 45_平安寺_蓝色铁皮顶石屋）
  const W = 7.7, D = 4.5, wallH = 2.2, gableH = 1.28;
  const minG = Math.min(frame.groundAt(-3.2, -2.0), frame.groundAt(3.2, -2.0), frame.groundAt(-3.2, 2.2), frame.groundAt(3.2, 2.2));
  const plinthH = Math.max(1.0, baseY + 0.24 - (minG - 0.8));
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, plinthH, D + 1.4), k.rockMat);
  plinth.position.set(0, baseY + 0.24 - plinthH / 2, 0.2);
  g.add(plinth);
  // 石土混合殿身（前缩留出深阴影檐廊）
  const hall = new THREE.Mesh(new THREE.BoxGeometry(W, wallH, D - 0.72), wallMat);
  hall.position.set(0, baseY + 0.24 + wallH / 2, -0.36);
  hall.userData.solidRock = true;
  g.add(hall);
  // 左右延伸侧山墙与三角山尖
  for (const sx of [-W / 2 + 0.16, W / 2 - 0.16]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.32, wallH, D), wallMat);
    sideWall.position.set(sx, baseY + 0.24 + wallH / 2, 0);
    g.add(sideWall);
  }
  const gShape = new THREE.Shape();
  gShape.moveTo(-D / 2, 0); gShape.lineTo(D / 2, 0); gShape.lineTo(0, gableH); gShape.closePath();
  const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: W, bevelEnabled: false });
  gGeo.translate(0, 0, -W / 2);
  const gable = new THREE.Mesh(gGeo, wallMat);
  gable.rotation.y = Math.PI / 2;
  gable.position.set(0, baseY + 0.24 + wallH, 0);
  g.add(gable);
  // 标志性风化天蓝色波纹铁皮双坡屋顶 + 屋脊野生草簇（对照 45_*）
  const slope = Math.hypot(D / 2 + 0.55, gableH), pitch = Math.atan2(gableH, D / 2 + 0.55);
  for (const side of [-1, 1]) {
    roofs.push({
      x: 0, y: baseY + 0.24 + wallH + gableH / 2 + 0.06, z: side * (D / 4 + 0.16),
      sx: W + 0.92, sy: 0.10, sz: slope + 0.26, rx: side > 0 ? pitch : -pitch, color: side > 0 ? 0x5caad9 : 0x4b93c2,
    });
    for (let x = -W / 2 - 0.3; x <= W / 2 + 0.31; x += 0.58) {
      roofs.push({
        x, y: baseY + 0.24 + wallH + gableH / 2 + 0.12, z: side * (D / 4 + 0.16),
        sx: 0.08, sy: 0.05, sz: slope + 0.22, rx: side > 0 ? pitch : -pitch, color: 0x3b7aa3,
      });
    }
  }
  g.add(instancedFromItems(k.box, blueRoofMat, roofs));
  // 屋脊风吹草皮簇（对照 45_* 屋顶边缘与屋脊生长的草丛）
  for (let i = 0; i < 6; i++) {
    const tuft = new THREE.Mesh(makeSculptedRockGeo(20261256 + i, 0.42, 0), turfMat);
    tuft.scale.set(0.55 + rand() * 0.35, 0.28 + rand() * 0.16, 0.36);
    tuft.position.set(-2.3 + i * 0.92, baseY + 0.24 + wallH + gableH + 0.14, (rand() - 0.5) * 0.25);
    g.add(tuft);
  }
  // 前廊木柱、阴影门洞与“平安寺”木匾
  for (const px of [-3.45, -1.05, 1.05, 3.45]) {
    posts.push({ x: px, y: baseY + 0.24 + wallH / 2, z: D / 2 - 0.12, sx: 0.15, sy: wallH, sz: 0.15, color: 0x5a402d });
  }
  const doorway = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.72, 0.12), k.darkMat);
  doorway.position.set(0, baseY + 0.24 + 0.86, D / 2 - .70);
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.46, 0.07), makePlaqueMaterial('平 安 寺', '', { bg: '#2c3d46', border: '#d8b778', fg: '#f8e4b6' }));
  plaque.position.set(0, baseY + 0.24 + wallH - 0.22, D / 2 + 0.02);
  g.add(doorway, plaque);

  // 2) 院落前庭标志性古铸铁碑（对照历史记录 5033：平安寺院落铁碑）
  const ix = -2.45, iz = 3.25;
  if (frame.routeDist(ix, iz) > 2.4) {
    const igy = frame.groundAt(ix, iz);
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.46, 0.64), k.rockMat);
    ped.position.set(ix, igy + 0.18, iz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.62, 0.16), ironSteleMat);
    body.position.set(ix, igy + 1.18, iz);
    // 铁碑圆首浮雕帽
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.18, 12, 1, false, 0, Math.PI), ironSteleMat);
    cap.rotation.x = Math.PI / 2; cap.rotation.z = Math.PI / 2;
    cap.position.set(ix, igy + 1.98, iz);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 1.24), makePlaqueMaterial('平', '安 寺 铁 碑', { bg: '#292d32', border: '#6c685e', fg: '#d6ccb6', subFg: '#b8af9a', w: 220, h: 480 }));
    face.position.set(ix, igy + 1.20, iz + 0.092);
    g.add(ped, body, cap, face);
  }

  // 3) 院前挂红布条的矮小灌木/枯树与开阔草地石砌院缘 + 临深谷观云低石栏（对照 45_* 与 bykeer 15/16）
  for (const [tx, tz] of [[1.15, 2.55], [2.45, 2.35]]) {
    if (frame.routeDist(tx, tz) < 2.2) continue;
    const tgy = frame.groundAt(tx, tz);
    posts.push({ x: tx, y: tgy + 1.12, z: tz, sx: 0.08, sy: 2.24, sz: 0.08, rz: 0.12, color: 0x594a3c });
    posts.push({ x: tx + 0.25, y: tgy + 1.48, z: tz - 0.12, sx: 0.05, sy: 1.18, sz: 0.05, rz: -0.58, color: 0x594a3c });
    cloths.push(
      { x: tx + 0.34, y: tgy + 1.72, z: tz - 0.08, sx: 0.12, sy: 0.44, sz: 1, ry: 0.4, rz: 0.12, color: 0xc2382b },
      { x: tx - 0.08, y: tgy + 1.46, z: tz + 0.08, sx: 0.11, sy: 0.38, sz: 1, ry: -0.5, rz: -0.1, color: 0xc2382b },
    );
  }
  // 院落铺石与观云台边缘矮石砌挡墙（东/北侧望深谷云海）
  for (let i = 0; i < 14; i++) {
    const lx = -3.8 + i * 0.62, lz = -2.45;
    if (frame.routeDist(lx, lz) < 2.1) continue;
    for (let c = 0; c < 3; c++) {
      slabs.push({ x: lx, y: frame.groundAt(lx, lz) + 0.08 + c * 0.21, z: lz, sx: 0.56, sy: 0.20, sz: 0.38, hsl: [0.09, 0.03, 0.56 + (c % 2) * 0.08] });
    }
  }
  for (let i = 0; i < 8; i++) {
    const lx = -1.6 + (i % 4) * 1.1, lz = 2.4 + Math.floor(i / 4) * 1.05;
    if (frame.routeDist(lx, lz) < 2.0) continue;
    slabs.push({ x: lx, y: frame.groundAt(lx, lz) + 0.05, z: lz, sx: 0.88, sy: 0.12, sz: 0.72, ry: (rand() - 0.5) * 0.3, hsl: [0.1, 0.03, 0.62] });
  }
  g.add(instancedFromItems(k.slab, k.rockMat, slabs));
  g.add(instancedFromItems(k.box, woodMat, posts));
  if (cloths.length) g.add(instancedFromItems(k.plane, k.clothMat, cloths, false));
  if (shrubs.length) g.add(instancedFromItems(k.boulder, turfMat, shrubs));
  return g;
}

// 7) 万仙阵：草甸山脊上的尼玛堆群（14 层手工主堆 + 5 种差异化形态配堆 + 石缝系布）
function makeCairnField(frame) {
  const k = landmarkKit(), rand = seededRand(20261206), g = new THREE.Group();
  const slabsA = [], slabsB = [], chunks = [], domes = [], wedges = [], strips = [];
  const tint = (lit = 0.62) => [0.088 + (rand() - 0.5) * 0.025, 0.024 + rand() * 0.03, lit + (rand() - 0.5) * 0.13];
  const clothCols = [0xaa3428, 0xc09a3c, 0x3a648a, 0x3d7548];

  function tieClothAt(cx, cy, cz, radX, radZ, col, hanging = false) {
    for (let s = 0; s < 6; s++) {
      const a = (s / 6) * Math.PI * 2 + rand() * 0.3;
      const rx = radX * 0.88, rz = radZ * 0.88;
      strips.push({
        x: cx + Math.sin(a) * rx, y: cy + (rand() - 0.5) * 0.025, z: cz + Math.cos(a) * rz,
        sx: Math.max(0.16, (rx + rz) * 0.48), sy: 0.055 + rand() * 0.025, sz: 1,
        rx: (rand() - 0.5) * 0.16, ry: a + (rand() - 0.5) * 0.12, rz: (rand() - 0.5) * 0.14,
        color: col,
      });
    }
    if (hanging) {
      const a = -0.85 + (rand() - 0.5) * 1.1;
      const tailLen = 0.20 + rand() * 0.16;
      strips.push({
        x: cx + Math.sin(a) * (radX * 0.92), y: cy - tailLen * 0.42, z: cz + Math.cos(a) * (radZ * 0.92),
        sx: 0.095 + rand() * 0.04, sy: tailLen, sz: 1,
        rx: 0.14 + rand() * 0.12, ry: a + 0.35, rz: (rand() - 0.5) * 0.26,
        color: col,
      });
    }
  }

  // 主尼玛堆
  {
    const gy = frame.groundAt(0, 0);
    const heroLayers = [
      [1.14, 0.22, 0.96, 0.00, 0.00, 2],
      [1.06, 0.18, 0.88, -0.04, 0.02, 0],
      [1.10, 0.15, 0.86, 0.05, -0.02, 1],
      [0.92, 0.18, 0.78, -0.03, 0.03, 2],
      [0.98, 0.13, 0.76, 0.06, 0.01, 0],
      [0.84, 0.16, 0.72, -0.05, -0.02, 1],
      [0.74, 0.12, 0.64, 0.04, 0.03, 0],
      [0.82, 0.15, 0.66, -0.02, -0.01, 1],
      [0.68, 0.14, 0.58, 0.05, 0.02, 2],
      [0.62, 0.11, 0.54, -0.04, -0.02, 0],
      [0.58, 0.13, 0.50, 0.02, 0.01, 1],
      [0.48, 0.12, 0.42, -0.02, 0.02, 0],
      [0.54, 0.09, 0.44, 0.03, -0.01, 1],
      [0.26, 0.14, 0.22, 0.00, 0.00, 3],
    ];
    let y = gy - 0.04;
    heroLayers.forEach(([w, h, d, ox, oz, kind], idx) => {
      const target = kind === 0 ? slabsA : kind === 1 ? slabsB : kind === 2 ? chunks : wedges;
      target.push({
        x: ox, y: y + h * 0.5, z: oz, sx: w, sy: h, sz: d,
        rx: (rand() - 0.5) * 0.08, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.08,
        hsl: tint(0.54 + (idx % 3 === 0 ? 0.07 : 0)),
      });
      if (idx === 3) tieClothAt(ox, y + h * 0.7, oz, w * 0.48, d * 0.48, clothCols[0], true);
      if (idx === 7) tieClothAt(ox, y + h * 0.6, oz, w * 0.48, d * 0.48, clothCols[2], false);
      if (idx === 10) tieClothAt(ox, y + h * 0.5, oz, w * 0.48, d * 0.48, clothCols[0], true);
      y += h * 0.87;
    });
    strips.push(
      { x: -0.49, y: gy + 0.24, z: 0.24, sx: 0.11, sy: 0.30, sz: 1, rx: 0.18, ry: -0.55, rz: 0.22, color: clothCols[0] },
      { x: -0.44, y: gy + 0.20, z: 0.29, sx: 0.085, sy: 0.24, sz: 1, rx: 0.14, ry: -0.35, rz: 0.16, color: clothCols[1] },
    );
  }

  // 5 种形态迥异的周边尼玛堆生成器
  function buildVariedCairn(lx, lz, style, withCloth) {
    const gy = frame.groundAt(lx, lz);
    if (style === 'mound') {
      const baseR = 0.42 + rand() * 0.18;
      const baseN = 4 + Math.floor(rand() * 3);
      for (let i = 0; i < baseN; i++) {
        const a = (i / baseN) * Math.PI * 2 + rand() * 0.5;
        const w = 0.42 + rand() * 0.24, h = 0.24 + rand() * 0.16;
        chunks.push({
          x: lx + Math.cos(a) * baseR * 0.65, y: gy + h * 0.38, z: lz + Math.sin(a) * baseR * 0.65,
          sx: w, sy: h, sz: w * (0.75 + rand() * 0.35),
          rx: (rand() - 0.5) * 0.35, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.35, hsl: tint(0.60),
        });
      }
      let y = gy + 0.22;
      const upper = 3 + Math.floor(rand() * 3);
      for (let i = 0; i < upper; i++) {
        const t = i / upper;
        const w = (0.72 - t * 0.36) * (0.85 + rand() * 0.3);
        const h = 0.14 + rand() * 0.11;
        (i % 2 === 0 ? chunks : slabsB).push({
          x: lx + (rand() - 0.5) * 0.12, y: y + h * 0.45, z: lz + (rand() - 0.5) * 0.12,
          sx: w, sy: h, sz: w * (0.72 + rand() * 0.35),
          rx: (rand() - 0.5) * 0.22, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.22, hsl: tint(0.62),
        });
        y += h * 0.78;
      }
    } else if (style === 'domeTop') {
      let y = gy - 0.02;
      const baseW = 0.85 + rand() * 0.28;
      const layers = 3 + Math.floor(rand() * 2);
      for (let i = 0; i < layers; i++) {
        const w = baseW * (1 - i * 0.14) * (0.88 + rand() * 0.24);
        const h = 0.12 + rand() * 0.08;
        (i % 2 === 0 ? slabsA : slabsB).push({
          x: lx + (rand() - 0.5) * 0.09, y: y + h * 0.5, z: lz + (rand() - 0.5) * 0.09,
          sx: w, sy: h, sz: w * (0.72 + rand() * 0.28),
          rx: (rand() - 0.5) * 0.12, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.12, hsl: tint(0.60),
        });
        y += h * 0.86;
      }
      const capW = baseW * (0.58 + rand() * 0.16), capH = 0.28 + rand() * 0.14;
      domes.push({
        x: lx + (rand() - 0.5) * 0.05, y: y + capH * 0.42, z: lz + (rand() - 0.5) * 0.05,
        sx: capW, sy: capH, sz: capW * 0.82,
        rx: (rand() - 0.5) * 0.15, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.15, hsl: tint(0.66),
      });
      if (withCloth) tieClothAt(lx, y - 0.04, lz, capW * 0.46, capW * 0.4, clothCols[Math.floor(rand() * clothCols.length)], true);
    } else if (style === 'slender') {
      let y = gy - 0.02;
      const layers = 6 + Math.floor(rand() * 3);
      const baseW = 0.58 + rand() * 0.18;
      const leanX = (rand() - 0.5) * 0.035, leanZ = (rand() - 0.5) * 0.035;
      for (let i = 0; i < layers; i++) {
        const t = i / layers;
        const w = baseW * (1 - 0.58 * t) * (0.85 + rand() * 0.26);
        const h = 0.11 + rand() * 0.06;
        (i % 2 === 0 ? slabsA : slabsB).push({
          x: lx + leanX * i + (rand() - 0.5) * 0.04, y: y + h * 0.5, z: lz + leanZ * i + (rand() - 0.5) * 0.04,
          sx: w, sy: h, sz: w * (0.76 + rand() * 0.25),
          rx: (rand() - 0.5) * 0.1, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.1, hsl: tint(0.58),
        });
        if (withCloth && i === Math.floor(layers * 0.55)) {
          tieClothAt(lx + leanX * i, y + h * 0.6, lz + leanZ * i, w * 0.48, w * 0.44, clothCols[Math.floor(rand() * 2)], false);
        }
        y += h * 0.85;
      }
      wedges.push({
        x: lx + leanX * layers, y: y + 0.1, z: lz + leanZ * layers,
        sx: 0.18, sy: 0.24, sz: 0.16, rx: 0.06, ry: rand() * 6.28, rz: -0.08, hsl: tint(0.64),
      });
    } else if (style === 'perched') {
      const rockW = 1.2 + rand() * 0.55, rockH = 0.42 + rand() * 0.2, rockD = rockW * (0.72 + rand() * 0.28);
      chunks.push({
        x: lx, y: gy + rockH * 0.34, z: lz, sx: rockW, sy: rockH, sz: rockD,
        rx: (rand() - 0.5) * 0.12, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.12, hsl: tint(0.68),
      });
      const px = lx + (rand() - 0.5) * rockW * 0.24, pz = lz + (rand() - 0.5) * rockD * 0.24;
      let y = gy + rockH * 0.72;
      const n = 3 + Math.floor(rand() * 2);
      for (let i = 0; i < n; i++) {
        const w = (0.48 - i * 0.08) * (0.85 + rand() * 0.25), h = 0.12 + rand() * 0.06;
        (i === n - 1 ? domes : slabsB).push({
          x: px + (rand() - 0.5) * 0.05, y: y + h * 0.5, z: pz + (rand() - 0.5) * 0.05,
          sx: w, sy: h, sz: w * 0.82, rx: (rand() - 0.5) * 0.12, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.12, hsl: tint(0.60),
        });
        y += h * 0.84;
      }
    } else {
      let y = gy - 0.02;
      const n = 3 + Math.floor(rand() * 2);
      const baseW = 0.54 + rand() * 0.24;
      for (let i = 0; i < n; i++) {
        const w = baseW * (1 - i * 0.2) * (0.85 + rand() * 0.25);
        const h = 0.13 + rand() * 0.08;
        (i === 0 ? chunks : slabsA).push({
          x: lx + (rand() - 0.5) * 0.07, y: y + h * 0.5, z: lz + (rand() - 0.5) * 0.07,
          sx: w, sy: h, sz: w * (0.74 + rand() * 0.3),
          rx: (rand() - 0.5) * 0.14, ry: rand() * Math.PI, rz: (rand() - 0.5) * 0.14, hsl: tint(0.58),
        });
        y += h * 0.82;
      }
    }
  }

  const spots = [];
  const tryAddSpot = (lx, lz) => {
    if (frame.routeDist(lx, lz) < 2.5) return false;
    if (Math.hypot(lx - 2.4, lz - 1.0) < 1.15) return false;
    if (spots.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 1.65)) return false;
    spots.push([lx, lz]);
    return true;
  };
  for (const [lx, lz] of [[3.5, -1.6], [4.9, -2.5], [-2.9, -2.1], [-4.2, -0.6], [1.6, -4.4], [-1.5, -5.2], [5.8, 0.8]]) {
    tryAddSpot(lx, lz);
  }
  let guard = 0;
  while (spots.length < 22 && guard++ < 220) {
    const a = rand() * Math.PI * 2, r = 2.7 + Math.sqrt(rand()) * 9.5;
    tryAddSpot(Math.cos(a) * r, Math.sin(a) * r);
  }
  const styles = ['domeTop', 'slender', 'mound', 'perched', 'squat'];
  spots.forEach(([lx, lz], i) => {
    const style = styles[(i + Math.floor(rand() * 2)) % styles.length];
    buildVariedCairn(lx, lz, style, i < 6 && i % 2 === 0);
  });

  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2, r = 2.2 + Math.sqrt(rand()) * 9.6;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    if (frame.routeDist(lx, lz) < 2.1 || Math.hypot(lx - 2.4, lz - 1.0) < 1.0) continue;
    const w = 0.35 + rand() ** 1.5 * 1.15, h = w * (0.34 + rand() * 0.28);
    chunks.push({
      x: lx, y: frame.groundAt(lx, lz) + h * 0.24, z: lz, sx: w, sy: h, sz: w * (0.72 + rand() * 0.4),
      rx: (rand() - 0.5) * 0.3, ry: rand() * 6.28, rz: (rand() - 0.5) * 0.3, hsl: tint(0.68),
    });
  }

  g.add(instancedFromItems(k.slabWide, k.rockMat, slabsA));
  if (slabsB.length) g.add(instancedFromItems(k.slabThick, k.rockMat, slabsB));
  if (chunks.length) g.add(instancedFromItems(k.chunk, k.rockMat, chunks));
  if (domes.length) g.add(instancedFromItems(k.domeCap, k.rockMat, domes));
  if (wedges.length) g.add(instancedFromItems(k.wedge, k.rockMat, wedges));
  if (strips.length) g.add(instancedFromItems(k.plane, k.clothMat, strips, false));
  return g;
}

// 资料 17 / 22 / 24：低院石屋、上院残墙与临崖收尖的观景台。
// 局部 +Z 指向来路，-X 侧留出登顶和转向北坡的通道。
function makeSummitMonument(frame) {
  const k = landmarkKit(), rand = seededRand(3767), g = new THREE.Group();
  const stones = [], caps = [], timbers = [], ties = [], sod = [];
  const colors = [0xe1d8ca, 0xd1cbc1, 0xe6ded2, 0xbcb3a7, 0xaaa8a1, 0xc6bdb2];
  const stonework = new THREE.MeshStandardMaterial({
    map: stone, color: 0xffffff, roughness: 1, flatShading: true,
    emissive: 0x33291e, emissiveIntensity: .44,
  });
  const ashlar = new THREE.BoxGeometry(1, 1, 1, 2, 1, 2);
  const pos = ashlar.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // Shared corners get the same weathering on adjoining faces.
    pos.setXYZ(i, x * (.92 + .14 * z) + y * .14, y + .15 * x - .08 * z, z * (.94 + x * .18));
  }
  ashlar.computeVertexNormals();

  function solid(x, y, z, w, h, d, yaw = 0) {
    const mesh = new THREE.Mesh(k.box, k.darkMat);
    mesh.visible = false;
    mesh.userData.solidRock = true;
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.rotation.y = yaw;
    g.add(mesh);
  }

  // Staggered courses with a deep core, weathered capstones and broken ends.
  function wall(x0, z0, x1, z1, top, broken = false) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx), thick = broken ? .53 : .36;
    const bottom = Math.min(frame.groundAt(x0,z0), frame.groundAt(x1,z1), frame.groundAt((x0+x1)/2,(z0+z1)/2))-.24;
    const rows = Math.ceil((top-bottom)/.134);
    for (let row = 0; row < rows; row++) {
      const sy = (top-bottom)/rows;
      for (let a = 0; a < len;) {
        const w = Math.min(len-a, .12 + rand()*.32);
        const t = (a+w/2)/len;
        a += w;
        const x = x0+dx*t, z = z0+dz*t, y = bottom+sy*(row+.5);
        const notch = broken ? .35 + .28*Math.sin(x*1.9+z) + .19*Math.sin(z*4-x*3) + rand()*.18 : 0;
        if (y > top-notch) continue;
        const item = {x, y, z, sx:w+.045, sy:sy*1.18, sz:thick+rand()*.125,
          ry:ry+(rand()-.5)*.14, rz:(rand()-.5)*.09, color:colors[Math.floor(rand()*colors.length)]};
        if ((broken && y+sy > top-notch) || rand()<.22) caps.push({...item, sy:sy*1.65, sx:w*1.24});
        else stones.push(item);
      }
    }
    const height = top-bottom-(broken ? .64 : 0);
    solid((x0+x1)/2, bottom+height/2, (z0+z1)/2, len, height, thick, ry);
  }

  // Lower enclosure. The sightline through the gate ends at the hut.
  // Leave the right-hand aisle open to the climbing path behind it.
  wall(-4.45,8.9,-1.0,8.9,.74,true);
  wall(.8,8.9,4.88,8.9,.87,true);
  wall(4.88,8.9,4.88,.2,1.07,true);
  wall(-4.45,8.9,-4.45,.2,1.24,true);
  wall(-4.45,.2,2.28,.2,.95,true);
  wall(-4.45,4.48,-3,4.48,.68,true);
  wall(4.88,.2,4,.2,.92,true);
  wall(-3,4.68,-.55,4.68,1.44);
  wall(.28,4.68,2.7,4.68,1.44);
  for (const x of [-3,2.7]) wall(x,4.68,x,1.62,1.44);
  wall(-3,1.62,2.7,1.62,1.44);
  solid(-.15,.63,3.15,5.67,1.6,3.06);
  for (let i=0;i<8;i++) {
    timbers.push({x:-.505+i*.105,y:.68,z:4.57,sx:.104,sy:1.48,sz:.10,color:i%2?0x342823:0x282122});
  }
  for (const y of [.2,1.12]) timbers.push({x:-.14,y,z:4.65,sx:.83,sy:.07,sz:.06,color:0x241d1c});
  for (const side of [-1,1]) {
    timbers.push({x:-.15,y:1.45,z:3.15+side*1.84,sx:6.1,sy:.14,sz:.19,color:0x40362b});
    timbers.push({x:-.15,y:1.56,z:3.15+side*.93,sx:6.1,sy:.16,sz:1.94,rx:side*.115,color:0x50432e});
    for (let i=0;i<410;i++) {
      const depth=rand()*1.9;
      sod.push({x:-3.04+rand()*5.8,y:1.81-depth*.116+rand()*.06,z:3.15+side*depth,
        sx:.32+rand()*.39,sy:.16+rand()*.17,sz:.45,rx:side*.12,ry:rand()*.5,
        color:[0x565c2a,0x656733,0x4b572d,0x535b2b][i%4]});
    }
  }

  // Unroofed upper rooms straddle a transverse passage. The last turn
  // opens onto a narrow apron on the left, outside the ruined rooms.
  const deck=frame.groundAt(-2.6,-16);
  const ruin=(a,b,c,d,h)=>wall(a,b,c,d,deck+h,true);
  ruin(-4.58,-9.38,.82,-9.38,1.67);
  ruin(2.34,-9.38,3.72,-9.38,1.55);
  ruin(3.72,-9.38,3.72,-14.58,1.65);
  ruin(3.72,-14.58,.22,-15.44,1.26);
  ruin(.22,-15.44,.22,-12.05,1.6);
  ruin(.22,-12.05,1.6,-12.05,1.35);
  ruin(-4.58,-9.38,-4.58,-12.3,1.44);
  ruin(-2.67,-9.38,-2.67,-10.6,1.35);
  ruin(-2.67,-12.05,-2.67,-15.44,1.38);
  ruin(-2.67,-12.05,-1.35,-12.05,1.36);
  ruin(-2.67,-15.44,.22,-15.44,.98);

  // Broken slab paving follows the walkable ground rather than bridging the saddle.
  const pathX=z=>3.48-1.94*smoothstep(.3,9,-z);
  function paving(x,z,w,d) {
    const pitch=Math.atan2(frame.groundAt(x,z-d/2)-frame.groundAt(x,z+d/2),d);
    const split=.28+rand()*.4;
    for (const [offset,width] of [[(split-1)/2,split],[split/2,1-split]]) {
      const px=x+w*offset;
      stones.push({x:px,y:frame.groundAt(px,z)-.061+rand()*.027,z,sx:w*width,sy:.158,
        sz:d*(.82+rand()*.24),rx:pitch,ry:(rand()-.5)*.32,rz:(rand()-.5)*.15,color:colors[Math.floor(rand()*6)]});
    }
  }
  for (let i=0;i<8;i++) paving(-.13,9.65-i*.55,1.24+rand()*.21,.54);
  for (let i=0;i<39;i++) {
    const z=5.65-i*.43;
    paving(pathX(z)+(rand()-.5)*.13,z,.75+rand()*.42,.43);
  }
  for (let i=0;i<11;i++) paving(1.55-i*.51,-11.32,.51,.98);
  for (let i=0;i<13;i++) paving(-3.63,-11.8-i*.44,1.12,.44);

  // Two rails meet at the cloth-wrapped pole just behind the red-letter marker.
  const anchors=[[-4.63,-12.25],[-4.63,-14.55],[-4.54,-16.82],[-3.39,-18.07],[-1.5,-17.72],[.28,-16.45],[1.75,-15.1]];
  const pole=new THREE.Vector3(-3.39,deck+1.31,-18.07);
  const rails=[];
  const cloth=[0xb82319,0xeb4131,0xc5291c,0x8e1315,0xf5cd64,0x207a99,0x77ab55];
  let last;
  for (const [x,z] of anchors) {
    const p=new THREE.Vector3(x,deck+.62,z);
    rails.push(beamItem(new THREE.Vector3(x,frame.groundAt(x,z)-.16,z),p,.075,0x776559));
    if (last) {
      const low=new THREE.Vector3(0,.4,0);
      rails.push(beamItem(last,p,.056,0x998975),beamItem(last.clone().sub(low),p.clone().sub(low),.042,0x796456));
      const dx=p.x-last.x,dz=p.z-last.z;
      solid((p.x+last.x)/2,deck+.23,(p.z+last.z)/2,Math.hypot(dx,dz),.78,.06,Math.atan2(-dz,dx));
      for (let i=0;i<14;i++) {
        const at=last.clone().lerp(p,rand());
        ties.push({x:at.x,y:at.y-.068,z:at.z,sx:.028+rand()*.052,sy:.15+rand()*.21,
          ry:rand()*Math.PI,rz:rand()-.5,color:cloth[i%5?i%4:4+i%3]});
      }
    }
    last=p;
  }
  rails.push(beamItem(pole.clone().setY(deck-.08),pole.clone().setY(deck+1.86),.049,0x584537));
  for (let i=0;i<26;i++) {
    rails.push({x:pole.x,y:deck+.22+i*.047,z:pole.z,sx:.094+rand()*.086,sy:.067,sz:.13,
      rz:rand()-.5,color:cloth[i%4?i%4:4+i%3]});
  }
  const cordEnd=new THREE.Vector3(.28,deck+.62,-16.45);
  rails.push(beamItem(pole,cordEnd,.012,0xbda785));
  for (let i=0;i<23;i++) {
    const at=pole.clone().lerp(cordEnd,i/23);
    ties.push({x:at.x,y:at.y-.062,z:at.z,sx:.14,sy:.125,ry:-.41,rz:-.18,color:cloth[i%7]});
  }
  const flagGeo=new THREE.PlaneGeometry(.62,.414,12,4);
  const flagPos=flagGeo.attributes.position;
  for (let i=0;i<flagPos.count;i++) {
    const t=flagPos.getX(i)+.31;
    flagPos.setXYZ(i,t,flagPos.getY(i)-t*t*.56,.067*Math.sin(t*14));
  }
  flagGeo.computeVertexNormals();
  const flag=new THREE.Mesh(flagGeo,new THREE.MeshStandardMaterial({color:0xd21b16,side:THREE.DoubleSide}));
  flag.position.set(pole.x,deck+1.6,pole.z);
  const star=new THREE.Shape();
  for(let i=0;i<10;i++) {
    const angle=Math.PI/2+i*Math.PI/5, r=i%2 ? .38 : 1;
    const x=r*Math.cos(angle),y=r*Math.sin(angle);
    if(i===0)star.moveTo(x,y);
    else star.lineTo(x,y);
  }
  const gold=new THREE.MeshBasicMaterial({color:0xffdf4a,side:THREE.DoubleSide});
  const starGeo=new THREE.ShapeGeometry(star);
  for (const [x,y,r] of [[.1,.1,.06],[.20,.16,.02],[.24,.12,.02],[.24,.06,.02],[.20,.02,.02]]) {
    const emblem=new THREE.Mesh(starGeo,gold);
    emblem.scale.setScalar(r);
    emblem.position.set(x,y-x*x*.56,.067*Math.sin(x*14)+.009);
    emblem.rotation.y=-Math.atan(.938*Math.cos(x*14));
    flag.add(emblem);
  }
  g.add(flag,instancedFromItems(k.cyl,k.woodMat,rails));

  // The tall information board is a separate object, to the right of the path.
  const bx=-2.72,bz=-15.92;
  stones.push({x:bx,y:deck+.16,z:bz,sx:.58,sy:.38,sz:.29,color:0xb7b3a9});
  solid(bx,deck+.64,bz,.54,1.37,.21);
  for(let i=0;i<7;i++) timbers.push({x:bx-.222+i*.074,y:deck+.88,z:bz,sx:.071,sy:1.12,sz:.114,color:i%2?0x684d39:0x755a43});
  for(const y of [.34,1.43]) timbers.push({x:bx,y:deck+y,z:bz,sx:.55,sy:.048,sz:.14,color:0x413832});
  const title=makeRedInscriptionMaterial('秦岭',.33,{color:'#d5bb88'});
  const label=new THREE.Mesh(new THREE.PlaneGeometry(title.width,title.height),title.material);
  label.position.set(bx,deck+1.08,bz+.061);
  g.add(label);
  timbers.push({x:bx,y:deck+.49,z:bz+.064,sx:.49,sy:.105,sz:.012,color:0xc1b399});
  const mx=-2.58,mz=-17.32;
  const marker=new THREE.Mesh(makeRoughSteleGeo(3767,.43,.84,.22),k.steleMat);
  marker.position.set(mx,frame.groundAt(mx,mz),mz);
  marker.rotation.y=-.26;
  marker.userData.solidRock=true;
  const ink=makeRedInscriptionMaterial('拔仙台',.69,{color:'#ba2013'});
  const letters=new THREE.Mesh(new THREE.PlaneGeometry(ink.width,ink.height),ink.material);
  letters.position.set(0,.42,.124);
  marker.add(letters);
  g.add(marker);
  for(let i=0;i<5;i++) {
    const w=.18-i*.024;
    caps.push({x:-2.98,y:deck+.033+i*.06,z:-17.42,sx:w,sy:.084,sz:w,ry:i,color:colors[i]});
  }

  // Angular, overlapping blocks cover the steep ramp and the rock just
  // below the rails. Keep the central line of the stairs free of rubble.
  for(let i=0;i<1760;i++) {
    const ramp=i<1250;
    const z=ramp ? -.35-rand()*8.65 : -15.85-rand()*5.3;
    const x=ramp ? rand()*12-6.2 : rand()*8.8-5.6;
    if (ramp && Math.abs(x-pathX(z))<.77) continue;
    if (!ramp && (Math.hypot(x-mx,z-mz)<.48 || (x<-3 && x>-4.5 && z>-17.8))) continue;
    const w=.12+rand()**2*(ramp ? .51 : .31);
    caps.push({x,y:frame.groundAt(x,z)-.02,z,sx:w*1.18,sy:w*(.51+rand()*.42),sz:w*.97,
      rx:rand()*.75,ry:rand()*6.28,rz:(rand()-.5)*1.2,color:colors[Math.floor(rand()*6)]});
  }
  for (let i=0;i<1200;i++) {
    const x=rand()*13-6.5,z=rand()*30-19;
    if (frame.routeDist(x,z)<1.05 || (Math.abs(x+.13)<.84 && z>4) ||
      (z>=-11 && Math.abs(x-pathX(z))<.59) || (z<-10.7 && (z>-12 || x<-2.05))) continue;
    const w=.08+rand()**2*(z<0 && z>-9 ? .52 : .29);
    caps.push({x,y:frame.groundAt(x,z)+w*.06,z,sx:w,sy:w*.51,sz:w*.75,ry:rand()*6.28,color:colors[i%6]});
  }
  // Granite blades protrude through the outside face, below the left rim.
  for(let i=0;i<620;i++) {
    const z=7-rand()*26,x=-5.65-rand()*4.3;
    const y=frame.groundAt(x,z),w=.28+rand()**2*.98;
    if(y>deck-.82 || frame.routeDist(x,z)<2.5) continue;
    caps.push({x,y:y-.25*w,z,sx:w*.81,sy:w*2.17,sz:w,rx:rand()*.36,ry:rand()*.9,
      rz:-.12-rand()*.39,color:colors[Math.floor(rand()*6)]});
  }
  g.add(instancedFromItems(ashlar,stonework,stones), instancedFromItems(k.slab,k.rockMat,caps),
    instancedFromItems(k.box,k.woodMat,timbers), instancedFromItems(k.pebble,k.woodMat,sod),
    instancedFromItems(k.plane,k.clothMat,ties,false));
  return g;
}

// ---------------- 航点：专属地标 / 穹顶营地 / 大爷海 ----------------
export function buildWaypoints() {
  const allSites = new THREE.Group();
  const districts = [];
  const labelGroup = new THREE.Group();
  const noCastShadow = [];
  const fireLights = [];
  const fireFlames = [];
  const emberSystems = [];
  const tentGlowMats = [];
  let lakeWater = null;

  const poleGeo = new THREE.CylinderGeometry(0.045, 0.06, 6.2, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x695642, roughness: 0.55 });
  const knobGeo = new THREE.SphereGeometry(0.14, 10, 8);
  const knobMat = new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.4, metalness: 0.35 });
  const penGeo = new THREE.BufferGeometry();
  penGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.5, 0.28, 0, 0, 0.58, 0], 3));
  penGeo.computeVertexNormals();

  function makeFlag(color, scale) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.y = 3.1; g.add(pole);
    const knob = new THREE.Mesh(knobGeo, knobMat); knob.position.y = 6.28; g.add(knob);
    const pen = new THREE.Mesh(penGeo, new THREE.MeshStandardMaterial({ color, roughness: 0.65, side: THREE.DoubleSide }));
    pen.position.y = 5.45; pen.scale.setScalar(scale); g.add(pen);
    g.scale.setScalar(.35);
    return g;
  }

  const tentColors = [0xD97236, 0x3E74A6, 0xC44D42, 0x5E8548];
  const boxGeo = new THREE.BoxGeometry(1.15, 0.72, 0.76);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x7e6648, roughness: 0.92 });

  // 营地篝火共用资源
  const stoneGeo = makeSculptedRockGeo(901, 0.72, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6f6e69, roughness: 1, flatShading: true });
  const ringSizes = [0.58, 0.70, 0.50, 0.64, 0.56, 0.68, 0.48, 0.60];
  const RING_R = .94, RING_STONES = ringSizes.length;
  const flameSpecs = [
    { radius: 0.68, height: 1.85, color: 0xff4308, dy: 0.92, ox: 0, oz: 0, rz: 0.10 },
    { radius: 0.46, height: 1.38, color: 0xff8c1e, dy: 0.68, ox: 0.36, oz: 0.22, rz: -0.30 },
    { radius: 0.32, height: 0.95, color: 0xffc247, dy: 0.48, ox: -0.30, oz: -0.18, rz: 0.34 },
  ];
  // 用弯折、收腰的剖面替代直线锥体。
  for (const f of flameSpecs) {
    const { radius, height } = f;
    const points = [[.55,0],[.88,.14],[.86,.30],[.48,.55],[.35,.68],[.18,.79],[0,1]];
    f.geo = new THREE.LatheGeometry(points.map(([r,y]) => new THREE.Vector2(r*radius,(y-.5)*height)),9);
    const pos = f.geo.attributes.position;
    for (let i=0; i<pos.count; i++) {
      const t = pos.getY(i)/height+.5;
      pos.setX(i,pos.getX(i) + radius*(.18*Math.sin(9*t)+.5*t*t));
    }
    f.geo.computeVertexNormals();
  }
  const flameMats = flameSpecs.map((f) => new THREE.MeshStandardMaterial({
    color: f.color, emissive: f.color, emissiveIntensity: 1.35, roughness: 0.5, metalness: 0, flatShading: true,
    toneMapped: false,
  }));
  const flagPoleGeo = new THREE.CylinderGeometry(0.045, 0.06, 5.2, 5);
  flagPoleGeo.translate(0, 2.6, 0);
  const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 0.95 });
  const pennantGeo = new THREE.BufferGeometry();
  pennantGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.45, 0.16, 0, 0, 0.45, 0], 3));
  pennantGeo.computeVertexNormals();
  const pennantMat = new THREE.MeshStandardMaterial({ color: 0xb8442c, roughness: 0.9, side: THREE.DoubleSide });
  const EMBER_COUNT = 18;
  const emberCanvas = document.createElement('canvas');
  emberCanvas.width = emberCanvas.height = 32;
  const emberCtx = emberCanvas.getContext('2d');
  const emberGrad = emberCtx.createRadialGradient(16, 16, 0, 16, 16, 16);
  emberGrad.addColorStop(0, 'rgba(255,220,150,0.95)');
  emberGrad.addColorStop(0.45, 'rgba(255,150,60,0.55)');
  emberGrad.addColorStop(1, 'rgba(255,120,40,0)');
  emberCtx.fillStyle = emberGrad; emberCtx.fillRect(0, 0, 32, 32);
  const emberTex = new THREE.CanvasTexture(emberCanvas);
  emberTex.colorSpace = THREE.SRGBColorSpace;
  const emberMat = new THREE.PointsMaterial({
    color: 0xffc070, size: 0.26, map: emberTex, transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  });

  for (const wp of WAYPOINTS) {
    const propGroup = new THREE.Group();
    propGroup.name=wp.name;
    propGroup.userData.center=new THREE.Vector3(wp.x,groundY(wp.x,wp.z),wp.z);
    propGroup.userData.drawRadius=wp.id==='ao'||wp.id==='beacon'||wp.id==='summit'?650:wp.kind==='camp'?255:320;
    allSites.add(propGroup);
    districts.push(propGroup);
    const isCamp = wp.kind === 'camp';
    const isLake = wp.kind === 'lake';
    const y = groundY(wp.x, wp.z);

    if (isCamp) {
      const tangent = routePointByDist(wp.s+8);
      const campX=wp.x+(tangent.z-wp.z)*1.24, campZ=wp.z-(tangent.x-wp.x)*1.24;
      // 28 林下单峰帐、34 开阔草甸、39 林缘和 43 木屋外分散营地。
      const campColors = {
        camp2900:[0xddd9c2,0x8f9c81], hollow:[0xcf442c,0xdb8325,0x928e55,0x992e36,0xb7404c],
        saddle:[0x748754,0xab774b], east:[0xcd4730,0x879f55,0xcd4561],
        shelter:[0xdb354a,0xd14b31,0xb2ab8b],
      };
      const palette = campColors[wp.id] || tentColors;
      for (let k = 0; k < palette.length; k++) {
        const pyramid = wp.id==='camp2900' && k===0;
        const tent = makeAlpineDomeTent(palette[k], tentGlowMats, pyramid);
        tent.scale.setScalar(.56);
        const ang = k * Math.PI * 2 / palette.length + campX * .13;
        const ox = Math.cos(ang) * (4 + k * .7), oz = Math.sin(ang) * (3.4 + k * .62);
        const x=campX+ox, z=campZ+oz;
        const normal=new THREE.Vector3(groundY(x-1,z)-groundY(x+1,z),2,groundY(x,z-1)-groundY(x,z+1)).normalize();
        tent.position.set(x,groundY(x,z)-.05,z);
        tent.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
        tent.rotateY(ang+Math.PI);
        propGroup.add(tent);
      }
      const box = new THREE.Mesh(boxGeo, boxMat);
      box.position.set(campX + 6.4, groundY(campX + 6.4, campZ + 1.2) + 0.36, campZ + 1.2);
      box.rotation.y = 0.6;
      propGroup.add(box);

      for (let si = 0; si < RING_STONES; si++) {
        const ang = si * (Math.PI * 2 / RING_STONES) + 0.35;
        const sx = campX + Math.cos(ang) * RING_R;
        const sz = campZ + Math.sin(ang) * RING_R;
        const sc = ringSizes[si]*.46;
        const stone = new THREE.Mesh(stoneGeo, stoneMat);
        stone.scale.set(sc, sc * 0.65, sc);
        stone.position.set(sx, groundY(sx, sz) + sc * 0.25, sz);
        stone.rotation.y = ang * 1.7;
        propGroup.add(stone);
      }

      const fireY = groundY(campX,campZ) + 0.06;
      flameSpecs.forEach((f, fi) => {
        const flame = new THREE.Mesh(f.geo, flameMats[fi]);
        flame.position.set(campX + f.ox*.46, fireY + f.dy*.46, campZ + f.oz*.46);
        flame.rotation.z = f.rz;
        propGroup.add(flame);
        noCastShadow.push(flame);
        fireFlames.push({ mesh: flame, baseY: fireY + f.dy*.46, baseRz: f.rz, phase: campX * 0.37 + fi * 2.1 });
      });

      const fireLight = new THREE.PointLight(0xff8a36, 28, 68, 1.6);
      fireLight.position.set(campX, fireY + 1.15, campZ);
      allSites.add(fireLight);
      fireLights.push(fireLight);

      const emberPositions = new Float32Array(EMBER_COUNT * 3);
      const emberBase = new Float32Array(EMBER_COUNT * 3);
      const emberPhase = new Float32Array(EMBER_COUNT);
      const emberSpeed = new Float32Array(EMBER_COUNT);
      const randE = seededRand(20240710 + Math.round(campX));
      for (let i = 0; i < EMBER_COUNT; i++) {
        const bx = campX + (randE() - 0.5) * 0.72;
        const bz = campZ + (randE() - 0.5) * 0.72;
        const by = fireY + 0.35 + randE() * 0.55;
        emberBase[i * 3] = bx; emberBase[i * 3 + 1] = by; emberBase[i * 3 + 2] = bz;
        emberPositions[i * 3] = bx; emberPositions[i * 3 + 1] = by; emberPositions[i * 3 + 2] = bz;
        emberPhase[i] = randE() * Math.PI * 2;
        emberSpeed[i] = 0.16 + randE() * 0.22;
      }
      const emberGeo = new THREE.BufferGeometry();
      emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
      const embers = new THREE.Points(emberGeo, emberMat);
      embers.frustumCulled = false;
      propGroup.add(embers);
      emberSystems.push({ points: embers, base: emberBase, phase: emberPhase, speed: emberSpeed, fireY });

      const fx = campX + Math.cos(2.0) * 4.3, fz = campZ + Math.sin(2.0) * 4.3;
      const flagPole = new THREE.Mesh(flagPoleGeo, flagPoleMat);
      flagPole.scale.setScalar(.42);
      flagPole.position.set(fx, groundY(fx, fz), fz);
      propGroup.add(flagPole);
      const pennant = new THREE.Mesh(pennantGeo, pennantMat);
      pennant.scale.setScalar(.42);
      pennant.position.set(fx + 0.02, groundY(fx, fz) + 4.8*.42, fz);
      pennant.rotation.y = -0.6;
      propGroup.add(pennant);
      // 放羊寺（原山腰石屋营地）：在草甸缓台对侧布置原木草皮顶木屋、古寺残垣与明代石羊，帐篷与篝火照旧保留
      if (wp.id === 'shelter') {
        const scale = .69;
        const frame = placeSite(wp, 7.4, 6, 5, scale);
        const site = makeFangyangTemple(frame);
        site.scale.setScalar(scale);
        site.position.set(frame.ox, frame.baseY, frame.oz);
        site.rotation.y = frame.rot;
        propGroup.add(site);
      }
    } else if (wp.id === 'plane') {
      const frame = placeSite(wp, 3.6, 6, 6);
      const memorial = new THREE.Group();
      const rand = seededRand(35), blocks = [], k = landmarkKit();
      for (let i=0; i<115; i++) {
        const angle=rand()*Math.PI*2, r=Math.sqrt(rand())*1.46;
        const x=Math.cos(angle)*r, z=Math.sin(angle)*r;
        const w=.22+rand()*.42;
        blocks.push({x,z,y:frame.groundAt(x,z)+.84*(1-r/1.46),
          sx:w,sy:w*.77,sz:w*.96,ry:angle,rz:rand()-.5,hsl:[.095,.11,.48+rand()*.27]});
      }
      memorial.add(instancedFromItems(k.boulder,k.rockMat,blocks));
      addSmallStele(memorial,frame,k,0,0,'山友纪念',.27,1.18,.17,0,.84);
      memorial.position.set(frame.ox,frame.baseY,frame.oz);
      memorial.rotation.y=frame.rot;
      propGroup.add(memorial);
    } else if (wp.id === 'bonsai') {
      const frame = placeSite(wp, 5.8, 6, 4);
      const grove = makeBonsaiGrove(frame);
      grove.position.set(frame.ox, frame.baseY, frame.oz);
      grove.rotation.y = frame.rot;
      propGroup.add(grove);
    } else if (wp.id === 'meadow') {
      const frame = placeSite(wp, 6.2, 6, 4);
      const ledge = makeRidgeOverlookSlab(frame);
      ledge.position.set(frame.ox, frame.baseY, frame.oz);
      ledge.rotation.y = frame.rot;
      propGroup.add(ledge);
    } else if (wp.id === 'beacon' || wp.id === 'ao') {
      const frame = placeSite(wp, 5.2, 6, 4);
      const tower = wp.id === 'beacon' ? makeOldTower(frame) : makeNavTower(frame);
      tower.position.set(frame.ox, frame.baseY - 0.04, frame.oz);
      tower.rotation.y = frame.rot;
      propGroup.add(tower);
    } else if (wp.id === 'baiqi') {
      const frame = placeSite(wp, 5.8);
      const site = makeBaiqiShrine(frame);
      site.position.set(frame.ox, frame.baseY - 0.03, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'shrine') {
      const frame = placeSite(wp, 6.4, 6, 4);
      const site = makeYaowangShrine(frame);
      site.position.set(frame.ox, frame.baseY - 0.04, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'thunder') {
      const frame = placeSite(wp, 5.8, 6, 4);
      const site = makeThunderRuins(frame);
      site.position.set(frame.ox, frame.baseY - 0.03, frame.oz);
      site.rotation.y = frame.rot;
      propGroup.add(site);
    } else if (wp.id === 'array') {
      const frame = placeSite(wp, 6.2);
      const field = makeCairnField(frame);
      field.position.set(frame.ox, frame.baseY, frame.oz);
      field.rotation.y = frame.rot;
      propGroup.add(field);
    } else if (wp.id === 'summit') {
      const frame = siteFrame(SUMMIT_FRAME.x, SUMMIT_FRAME.z, SUMMIT_FRAME.yaw);
      const mon = makeSummitMonument(frame);
      mon.position.set(frame.ox, frame.baseY, frame.oz);
      mon.rotation.y = frame.rot;
      propGroup.add(mon);
    } else if (wp.id === 'highGate') {
      const frame = placeSite(wp, 7.6, 6, 7);
      const temple = makeDawengongTemple(frame);
      temple.position.set(frame.ox, frame.baseY, frame.oz);
      temple.rotation.y = frame.rot;
      propGroup.add(temple);
    } else if (wp.id === 'mingxing') {
      const frame = placeSite(wp, -7.2, 6, 6);
      const grotto = makeMingxingGrotto(frame);
      grotto.position.set(frame.ox, frame.baseY, frame.oz);
      grotto.rotation.y = frame.rot;
      propGroup.add(grotto);
    } else if (wp.id === 'forest') {
      const scale = .64;
      const frame = placeSite(wp, 8.2, 6, 6, scale);
      const temple = makePinganCourtyard(frame);
      temple.scale.setScalar(scale);
      temple.position.set(frame.ox, frame.baseY, frame.oz);
      temple.rotation.y = frame.rot;
      propGroup.add(temple);
    } else if (!isLake && !['start','exit'].includes(wp.kind) && wp.id!=='brook') {
      const isPeak = wp.kind === 'peak';
      const flag = makeFlag(isPeak ? 0xffd93d : 0xc0392b, isPeak ? 1.45 : 1.05);
      // 把旗杆移到路肩，避免玩家经过航点时被挡住。
      const next = routePointByDist(wp.s < ROUTE_LENGTH ? wp.s + 3 : wp.s - 3);
      const x = wp.x + (next.z - wp.z) * 1.4;
      const z = wp.z - (next.x - wp.x) * 1.4;
      flag.position.set(x, groundY(x, z), z);
      flag.rotation.y = wp.x * 0.7;
      propGroup.add(flag);
      if (isPeak) {
        const f2 = makeFlag(0xc0392b, 0.9);
        f2.position.set(wp.x + 2.2, groundY(wp.x + 2.2, wp.z + 1.4), wp.z + 1.4);
        f2.rotation.y = 1.8;
        propGroup.add(f2);
      }
    }

    // 大爷海高山段里程碑
    if (isLake) {
      // Extend under dry ground to hide LOD seams. UVs retain the unit disc,
      // giving the shader a shore gradient without a second coastline formula.
      const waterGeo = new THREE.CircleGeometry(1, 160);
      const rim = waterGeo.attributes.position;
      for (let i = 1; i < rim.count; i++) {
        const x = rim.getX(i), y = rim.getY(i);
        const r = shoreRadius(Math.atan2(-y, x)) + 1.5;
        rim.setXY(i, x * r, y * r);
      }
      waterGeo.computeBoundingSphere();
      const waterMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uStorm: { value: 0 },
          uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() },
          uSkyColor: { value: new THREE.Color(0xbfd8ea) },
          uMirror:{value:null},uMirrorMatrix:{value:new THREE.Matrix4()},uReflection:{value:0},
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorld;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          uniform float uTime;
          uniform float uStorm;
          uniform vec3 uSunDir;
          uniform vec3 uSkyColor;
          uniform sampler2D uMirror;
          uniform mat4 uMirrorMatrix;
          uniform float uReflection;
          varying vec2 vUv;
          varying vec3 vWorld;
          float wave(vec2 p, float t) {
            return sin(p.x * 1.05 + t * 0.9) * 0.45
                 + sin(p.y * 1.45 - t * 1.15) * 0.35
                 + sin((p.x + p.y) * 0.72 + t * 0.75) * 0.20;
          }
          void main() {
            vec2 p = vWorld.xz - vec2(${LAKE_CENTER.x.toFixed(1)}, ${LAKE_CENTER.z.toFixed(1)});
            p += .62 * sin(p.yx*.91 + sin(p*.6)) + .18 * cos(p.yx*2.38 + uTime*.57);
            float ripples = wave(p*vec2(1.7,5.2)+sin(p.yx),uTime*1.7)*.22
                          + wave(p*vec2(4.,10.7),uTime*2.)*.12;
            float r = length(vUv * 2. - 1.) + ripples * .012;
            float h = wave(p, uTime) * 0.5 + wave(p * 2.2 + vec2(3.0, 1.0), uTime * 1.55) * 0.24;
            float dx = cos(p.x * 1.05 + uTime * 0.9) * 0.47 + cos((p.x + p.y) * 0.72 + uTime * 0.75) * 0.14;
            float dz = cos(p.y * 1.45 - uTime * 1.15) * 0.50 + cos((p.x + p.y) * 0.72 + uTime * 0.75) * 0.14;
            vec3 n = normalize(vec3(-dx*.065 + ripples*.12,1.,-dz*.065 + ripples*.16));
            vec3 V = normalize(cameraPosition - vWorld);
            vec3 L = normalize(uSunDir);
            vec3 H = normalize(L + V);
            float fresnel = pow(1.0 - max(dot(V, n), 0.0), 3.2);
            float spec = pow(max(dot(H, n), 0.0), 96.0) * smoothstep(0.0, 0.2, L.y);
            float daylight = .05 + .95 * smoothstep(-.18,.28,L.y);
            vec3 deep = mix(vec3(.002,.071,.094),vec3(.056,.149,.142),smoothstep(.79,.96,r + h*.028)) * daylight;
            vec3 reflection=uSkyColor*.39;
            if(uReflection>0.){
              vec4 clip=uMirrorMatrix*vec4(vWorld,1.);
              vec2 uv=.5+.5*clip.xy/clip.w;
              vec2 warp=vec2(n.x*.13,(n.z+ripples*.21)*.24);
              float border=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
              vec3 mirrored=texture2D(uMirror,uv+warp*smoothstep(.0,.04,border)).rgb;
              reflection=mix(reflection,mirrored*vec3(.7,.86,1.),uReflection);
            }
            vec3 col = mix(deep * (.94+h*.11), reflection, .025 + fresnel*.69 + uReflection*.085);
            col += vec3(1.0, 0.95, 0.86) * spec * 0.16 * (1.0 - uStorm * 0.85);
            float shore = smoothstep(.88,.99,r+h*.018);
            col += (vec3(.09,.185,.165)*shore + uSkyColor * pow(max(0.,ripples*2.9),5.)*.18)*daylight;
            // Wind leaves fractured plates of pale ice in the sheltered crescent.
            float cell = sin(p.x*1.8+.66*sin(p.y)) + cos(p.y*1.7+.5*p.x) + .51*sin(p.y*3.8-p.x);
            float frost = smoothstep(.96,1.02,r+cell*.013+uStorm*.19) * smoothstep(-3.,5.,p.x-p.y*.4);
            vec3 shelf = vec3(.31,.47,.55)*daylight*(.98+.08*cell);
            shelf += .32*daylight*(1.-smoothstep(.0,.11,abs(cell)));
            col = mix(col,shelf,frost*.91);
            float alpha = .99 - shore * .36;
            gl_FragColor = vec4(col, alpha * (1.0 - uStorm * 0.12));
            #include <colorspace_fragment>
          }`,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.name='Dayehai';
      water.rotation.x = -Math.PI / 2;
      water.position.set(LAKE_CENTER.x, waterY, LAKE_CENTER.z);
      propGroup.add(water);
      noCastShadow.push(water);
      lakeWater = water;

      // 环湖冰碛卵石带
      const shoreRand = seededRand(20260609);
      const shoreRockGeo = makeSculptedRockGeo(902, 0.65, 1);
      const shoreRockMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xf4f5f6, roughness: 0.94, flatShading: true });
      const stones = [];
      for (let i = 0; i < 1910; i++) {
        const talus = i >= 600;
        const ang = !talus ? shoreRand() * Math.PI * 2 :
          i < 1150 ? 2.18 + shoreRand() * 1.2 : .25 - shoreRand() * 1.43;
        const offset = shoreRand() ** 1.4 * (talus ? 12 : 1.9) - .48;
        const {x,z} = lakePoint(ang, offset);
        const size = .055 + shoreRand() ** 2 * (talus ? .48 + .07 * offset : .2);
        if (routeDistance(x,z) < size + 1.3) continue;
        stones.push({x,z,y:groundY(x,z)-size*.065,sx:size*1.2,sy:size*.85,sz:size,
          rx:shoreRand()*.7,ry:shoreRand()*6.28,rz:shoreRand()*.54,
          hsl:[.09,.045,.68+shoreRand()*.3]});
      }
      // Fissured granite behind the station softens the cut into the shelf.
      for (let i = 0; i < 158; i++) {
        const angle = .18 + shoreRand() * .68;
        const offset = 7.45 + 4.2 * shoreRand();
        const {x,z} = lakePoint(angle,offset);
        const width = .32 + shoreRand() ** 2 * 1.3;
        if (routeDistance(x,z) < width + 2.2) continue;
        stones.push({x,z,y:groundY(x,z)-.12,sx:width,sy:width*(1.9+shoreRand()*2.4),sz:width*.78,
          rx:shoreRand()*.36,ry:-angle,rz:-.16+shoreRand()*.32,hsl:[.58,.038,.62+shoreRand()*.23]});
      }
      const blocks = instancedFromItems(shoreRockGeo, shoreRockMat, stones.filter(s => s.sy > .38), false);
      blocks.userData.solidRock = true;
      propGroup.add(blocks, instancedFromItems(stoneGeo, shoreRockMat, stones.filter(s => s.sy <= .38), false));

      // 大爷海干岸（wp.x, wp.z）的粗粝石碑（避开主步道，沿用拔仙台红漆刻字风格）
      const steleX = wp.x - 4.5, steleZ = wp.z + 5.2;
      const steleY = groundY(steleX, steleZ);
      const kit = landmarkKit();
      const lakeGroup = new THREE.Group();
      lakeGroup.position.set(steleX, steleY, steleZ);
      lakeGroup.rotation.y = Math.atan2(wp.x-steleX, wp.z-steleZ);
      const lakeW = .78, lakeH = 1.22, lakeD = .29;
      const lakeStele = new THREE.Mesh(makeRoughSteleGeo(20261209, lakeW, lakeH, lakeD), kit.steleMat);
      lakeStele.position.y = 0.24;
      const lakeInk = makeRedInscriptionMaterial(wp.name, .82, { cell: 230 });
      const lakeLetters = new THREE.Mesh(new THREE.PlaneGeometry(lakeInk.width, lakeInk.height), lakeInk.material);
      lakeLetters.position.set(0, lakeH * 0.57, lakeD * 0.5 + 0.024);
      lakeStele.add(lakeLetters);
      lakeGroup.add(lakeStele);
      const lakeRand = seededRand(20261210), lakeBase = [];
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2 + lakeRand() * 0.4, r = 0.35 + lakeRand() * 0.55;
        const w = 0.45 + lakeRand() * 0.45, h = 0.2 + lakeRand() * 0.22, d = 0.4 + lakeRand() * 0.35;
        lakeBase.push({
          x: Math.cos(a) * r, y: 0.1 + h * 0.35, z: Math.sin(a) * r, sx: w, sy: h, sz: d,
          rx: (lakeRand() - 0.5) * 0.3, ry: lakeRand() * 6.28, rz: (lakeRand() - 0.5) * 0.3,
          hsl: [0.09, 0.03, 0.5 + lakeRand() * 0.16],
        });
      }
      lakeGroup.add(instancedFromItems(kit.slab, kit.rockMat, lakeBase));
      propGroup.add(lakeGroup);
    }

    const labelText = wp.alias ? `${wp.name}（${wp.alias}）` : wp.name;
    const label = makeTextSprite({
      text: labelText, sub: `${wp.alt} m`,
      color: wp.kind === 'peak' ? '#ffe08a' : wp.kind === 'camp' ? '#ffc785' : wp.id === 'mingxing' ? '#ffe6b8' : '#e6eef6',
      bg: 'rgba(10,22,31,0.70)', border: null, width: wp.alias ? 340 : 282, height: 104,
      font: `${wp.alias ? '600 34px' : '600 38px'} "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`,
      subFont: '400 28px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      worldScale: 0.55,
    });
    const labelY = (isLake ? waterY + 5.2 : y + (isCamp ? 5.4 : wp.id === 'ao' ? 10 : 7.6));
    const lx = isLake ? LAKE_CENTER.x : wp.x;
    const lz = isLake ? LAKE_CENTER.z : wp.z;
    label.position.set(lx, labelY, lz);
    label.userData.aspect = label.scale.x / label.scale.y;
    label.userData.worldPos = new THREE.Vector3(lx, labelY, lz);
    labelGroup.add(label);
  }
  // 辅助地形点只显示地名，主航点负责盖章。
  for (const sc of SCENIC_LANDMARKS) {
    const y = groundY(sc.x, sc.z);
    const label = makeTextSprite({
      text: sc.alias ? `${sc.name}（${sc.alias}）` : sc.name,
      sub: `${sc.alt} m`,
      color: '#ffe6b8',
      bg: 'rgba(10,22,31,0.72)', border: null, width: 340, height: 104,
      font: '600 34px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      subFont: '400 28px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      worldScale: 0.55,
    });
    label.position.set(sc.x, y + 7.4, sc.z);
    label.userData.aspect = label.scale.x / label.scale.y;
    label.userData.worldPos = new THREE.Vector3(sc.x, y + 7.4, sc.z);
    labelGroup.add(label);
  }
  const propGroup = allSites;
  propGroup.traverse(o => { if (o.isMesh) o.castShadow = !o.userData.noShadow; });
  districts.push(...buildSettlements(propGroup));
  for (const m of noCastShadow) m.castShadow = false;
  return { propGroup, districts, labelGroup, fireLights, fireFlames, emberSystems, lakeWater, tentGlowMats };
}

// 用最近线段而非稀疏采样点控制主路净距。
function clearing(x,z) {
  return Math.hypot(x-byId.village.x,z-byId.village.z)<52 ||
    Math.hypot(x-byId.summit.x,z-byId.summit.z)<16 ||
    Math.hypot(x-byId.exit.x,z-byId.exit.z)<48 ||
    Math.hypot(x-byId.brook.x,z-byId.brook.z)<23 ||
    Math.hypot(x-byId.fields.x,z-byId.fields.z)<31;
}
function routeDistance(x,z){return project({x,z},null,true).dist}

// 小物件按地块共享几何体与材质，交给视锥裁剪；远离镜头的地块由 world 隐藏。
function detailCells(source, size=110) {
  const blocks = new Map(), group = new THREE.Group();
  const matrix = new THREE.Matrix4(), tint = new THREE.Color();
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix);
    const key = Math.floor(matrix.elements[12]/size) + ',' + Math.floor(matrix.elements[14]/size);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(i);
  }
  for (const indices of blocks.values()) {
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, indices.length);
    indices.forEach((index, i) => {
      source.getMatrixAt(index, matrix);
      source.getColorAt(index, tint);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint);
    });
    mesh.castShadow=source.castShadow;
    mesh.receiveShadow=source.receiveShadow;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

// ---------------- 九重石海 · 削切花岗岩巨石阵（2 种棱角岩型） ----------------
export function buildRocks() {
  const rand = seededRand(20240601);
  const geoTall = makeSculptedRockGeo(101, 0.92, 1); // 尖棱巨岩
  const geoSlab = makeSculptedRockGeo(202, 0.54, 1); // 扁平冰川石板
  const mat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.96, flatShading: true });
  mat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 plane=normalize(cross(dFdx(vAlpine),dFdy(vAlpine)));
      vec2 strataUV=(vAlpine.xz+vec2(.41,.28)*vAlpine.y)*.19;
      vec4 crust=texture2D(uField,strataUV);
      vec4 grain=texture2D(uField,strataUV*3.13);
      float coverNoise=(crust.g-.5)*.91+(grain.r-.5)*.64+(grain.a-.5)*.24;
      float topIce=smoothstep(.38,1.19,plane.y+coverNoise)
        *smoothstep(155.,215.,vAlpine.y+crust.r*16.);
      vec3 granite=diffuseColor.rgb*mix(.74,1.34,crust.a);
      vec3 dust=vec3(.65,.74,.85)*(.58+.48*grain.a+.19*crust.g);
      float coverage=(.21+.57*uTempest)*topIce;
      if (uRoam>.5) {
        float surfaceAlt=vAlpine.y*8.+2000.-plane.z*108.+uTempest*210.;
        coverage=smoothstep(3210.,3760.,surfaceAlt)*smoothstep(.48,1.08,plane.y+coverNoise);
      }
      diffuseColor.rgb=mix(granite,dust,coverage);
    `);
  };
  const N = 5200, HIGH_N = 2050;
  const keyWps = ['scree','scree','array','pyramid','plane','summit'].map(id=>byId[id]);

  const itemsA = [], itemsB = [];
  // Keep the original sampling exclusion for compatibility with the seeded
  // boulder distribution. Actual placement is clipped against the new bank.
  const seedCenter = {x:1848,z:565};
  let placed = 0, guard = 0, trailGuard = 0;
  while (placed < HIGH_N && guard < 60000) {
    guard++;
    const k = keyWps[Math.floor(rand() * keyWps.length)];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * (placed < 900 ? 85 : 310);
    const x = k.x + Math.cos(ang) * rad, z = k.z + Math.sin(ang) * rad;
    // 避开大爷海湖心
    if (Math.hypot(x - seedCenter.x, z - seedCenter.z) < 16) continue;
    const gy = groundY(x, z);
    const alt = gy * ALT_SCALE + 2000;
    if (alt < 3050 || alt > 3680) continue;
    const big = rand() < 0.22;
    const size = big ? 2.4 + rand() * 2.3 : 0.55 + rand() * 1.85;
    const sy = size * (0.55 + rand() * 0.45);
    const sx = size * (0.78 + rand() * 0.52);
    const sz = size * (0.78 + rand() * 0.52);
    if (routeDistance(x, z) < 4.5 + Math.max(sx, sz)) continue;
    const frost = smoothstep(3300, 3680, alt);
    const item = {
      x, y: gy - sy * 0.25, z, sx, sy, sz,
      rx: rand() * Math.PI, ry: rand() * Math.PI * 2, rz: rand() * Math.PI,
      hue: rand() < 0.30 ? 0.60 : 0.09,
      sat: 0.03 + rand() * 0.05,
      lit: 0.28 + rand() * 0.20 + frost * 0.16,
    };
    (rand() < 0.48 ? itemsA : itemsB).push(item);
    placed++;
  }
  while (placed < N && trailGuard < 60000) {
    trailGuard++;
    const p = ROUTE_SAMPLES[Math.floor(rand() * ROUTE_SAMPLES.length)];
    const ang = rand() * Math.PI * 2, rad = 4 + rand() * 31;
    const x = p[0] + Math.cos(ang) * rad, z = p[2] + Math.sin(ang) * rad;
    if (Math.hypot(x - seedCenter.x, z - seedCenter.z) < 16) continue;
    const gy = groundY(x, z);
    const alt = gy * ALT_SCALE + 2000;
    if (alt < 2000 || alt > 3800) continue;
    if (clearing(x,z)) continue;
    const size = .36 + rand() ** 2 * (alt > 2950 ? 4.4 : 1.7);
    const sy = size * (0.55 + rand() * 0.45);
    const sx = size * (0.8 + rand() * 0.5);
    const sz = size * (0.8 + rand() * 0.5);
    if (routeDistance(x, z) < 2.0 + Math.max(sx, sz)) continue;
    const item = {
      x, y: gy - sy * 0.25, z, sx, sy, sz,
      rx: rand() * Math.PI, ry: rand() * Math.PI * 2, rz: rand() * Math.PI,
      hue: rand() * 0.1, sat: 0.03 + rand() * 0.05, lit: 0.30 + rand() * 0.20,
    };
    (rand() < 0.5 ? itemsA : itemsB).push(item);
    placed++;
  }

  // Keep all three story figures clear of procedural rock clusters on every preset.
  const tentAreas = WAYPOINTS.filter(w=>w.kind==='camp').map(w=>{
    const a=routePointByDist(w.s+8);
    return {x:w.x+(a.z-w.z)*1.24,z:w.z-(a.x-w.x)*1.24};
  });
  const figures = STORY_NODES.filter(n => n.kind.startsWith('figure'));
  function supportedRock({x, z, sx, sy, sz, attached}) {
    // Only attached rock fins can stand on a cliff. Sample at the scale
    // of the footing so a small ledge cannot support a large loose block.
    const span = Math.max(sx, sz);
    if (attached || span < .42 || sy >= 2.25*span) return true;
    const r = Math.min(2.5, Math.max(1, span));
    const dx = groundY(x+r, z) - groundY(x-r, z);
    const dz = groundY(x, z+r) - groundY(x, z-r);
    return Math.hypot(dx, dz) <= 2*r*.7;
  }
  const fillInst = (geo, items) => {
    // Filter after generation to preserve the random sequence elsewhere.
    // Keep the water, the narrow terrace and the doors clear of boulders.
    items = items.filter(it => lakeShoreDistance(it.x,it.z) >
      (it.x > LAKE_CENTER.x && it.z > LAKE_CENTER.z ? 7 : 4.9) + Math.max(it.sx,it.sz));
    // Keep randomly distributed solid boulders off the two courts and steps.
    items = items.filter(it => {
      if (Math.abs(it.x-SUMMIT_FRAME.x)>32 || Math.abs(it.z-SUMMIT_FRAME.z)>32) return true;
      const {u,v}=summitLocal(it.x,it.z);
      const margin=Math.max(it.sx,it.sz)*.6;
      return Math.abs(u)>5.4+margin || v < -19-margin || v>10+margin;
    });
    items = items.filter(it => !(it.sy>.18 && tentAreas.some(n=>
      Math.hypot(it.x-n.x,it.z-n.z)<8+Math.max(it.sx,it.sz))) && !figures.some(n =>
      Math.hypot(it.x-n.x,it.z-n.z) < 1.15 + 1.4*Math.max(it.sx,it.sy,it.sz)));
    items = items.filter(supportedRock);
    const inst = new THREE.InstancedMesh(geo, mat, items.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      // Keep attached ribs tall. Reduce free-standing boulders about their
      // ground contact, including the clustered blocks on the stone sea.
      const span = Math.max(it.sx, it.sz);
      if (!it.attached && span > 1.1 && it.sy < 2.25 * span) {
        const factor = .44 + .56 * (1 - smoothstep(1.1, 2.8, span));
        const y = groundY(it.x, it.z);
        const inset = Math.min(it.y - y, -.32 * it.sy);
        it = {...it, y: y + inset * factor, sx: it.sx * factor, sy: it.sy * factor, sz: it.sz * factor};
      }
      e.set(it.rx, it.ry, it.rz,'YXZ'); q.setFromEuler(e);
      v.set(it.x, it.y, it.z); sc.set(it.sx, it.sy, it.sz);
      m.compose(v, q, sc);
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, c.setHSL(it.hue, it.sat, it.lit));
    });
    inst.castShadow = true;
    return inst;
  };
  const group = new THREE.Group();
  const cliffs=new THREE.Group();
  for(const source of [fillInst(geoTall,itemsA),fillInst(geoSlab,itemsB)]){
    const patches=detailCells(source,65);
    for(const cell of patches.children)cell.castShadow=true;
    cliffs.add(...patches.children.slice());
  }
  // Fractured walls follow the contour tangent. Keep the stone runs away
  // from both trails and from the southeast approach to the lake.
  const ribs=[];
  function outcrop(x,z,scale,landmark=false){
    const gx=(groundY(x+3,z)-groundY(x-3,z))/6;
    const gz=(groundY(x,z+3)-groundY(x,z-3))/6;
    const grade=Math.hypot(gx,gz);
    if(!landmark && (grade<.69||groundY(x,z)<64))return;
    const a=Math.atan2(gx,gz),alongX=Math.cos(a),alongZ=-Math.sin(a);
    const n=3+Math.floor(rand()*5);
    for(let j=0;j<n;j++){
      const w=scale*(.4+rand()*.85),h=w*(.8+rand()*1.82);
      const t=(j-n*.5)*scale*.93;
      const px=x+t*alongX+rand()*1.4,pz=z+t*alongZ+rand()*1.4;
      if(routeDistance(px,pz)<w*1.65+4||Math.hypot(px-seedCenter.x,pz-seedCenter.z)<15+w*1.25)continue;
      ribs.push({x:px,y:groundY(px,pz)-h*.31,z:pz,sx:w*1.3,sy:h,sz:w*.71,
        rx:-.23+rand()*.65,ry:a+rand()*.58,rz:-.35+rand()*.72,
        hue:.58+rand()*.07,sat:.035+rand()*.075,lit:.32+rand()*.21});
    }
  }
  for(let i=0;i<2700;i++){
   const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
   outcrop(p[0]+(rand()-.5)*550,p[2]+(rand()-.5)*550,1.5+rand()*5.5);
  }
  for(const [anchor,extent,count,scale] of [[byId.scree,68,137,2.6],[byId.array,49,47,3.6],[seedCenter,85,49,4.5],[byId.pyramid,51,31,3.4]]){
    for(let i=0;i<count;i++){
      const angle=rand()*6.283,dist=16+rand()*extent;
      outcrop(anchor.x+Math.cos(angle)*dist,anchor.z+Math.sin(angle)*dist,scale*(.4+.87*rand()),true);
    }
  }
  // Dedicated RNG for localized landform boulder/scree placement so shared RNG stays untouched:
  // 1) 九重石海: broad downslope discontinuous scree bands with irregular angular blocks & crevices
  // 2) 梁一/梁二: jagged left bedrock cliff outcrops (leaving right smooth scree flank clean)
  // 3) 金字塔: rough left shoulder & NW bastion crags (leaving right long scree chute sleek)
  const zRand=seededRand(20261224);
  const screeMinX = byId.scree.x - 88;
  const pyrBastionX = byId.pyramid.x - 50, pyrBastionZ = byId.pyramid.z - 52;
  let screePlaced=0, screeGuard=0;
  while(screePlaced<2700 && screeGuard<22000){
    screeGuard++;
    // Spread across the whole broad 九重石海 dome/slope, NOT a narrow road-hugging strip
    const s=byId.scree.s-86+zRand()*225;
    const a=routePointByDist(s),b=routePointByDist(s+1);
    const dx=b.x-a.x,dz=b.z-a.z,dl=Math.hypot(dx,dz)||1;
    const rx=-dz/dl,rz=dx/dl;
    const side=(zRand()<.5?-1:1)*(4.0+Math.pow(zRand(),0.78)*108);
    const x=a.x+rx*side+(zRand()-.5)*4.5;
    const z=a.z+rz*side+(zRand()-.5)*4.5;
    // Keep approach saddle clear of dense stone-field blocks
    if(x<screeMinX)continue;
    const band=screeBandVal(x,z);
    // Cluster boulders inside the light-gray scree bands; leave dark vegetation streaks mostly open
    if(band<-0.06 && zRand()<0.88)continue;
    // Irregular clustered blocks with natural dark crevices (no uniform grid or flat steps)
    const cluster=vnoise(x*0.14+3.7,z*0.14+9.1);
    if(cluster<0.30 && zRand()<0.65)continue;
    const w=0.42+Math.pow(zRand(),1.45)*2.55;
    if(routeDistance(x,z)<2.8+w*1.55)continue;
    const gy=groundY(x,z);
    const nx=(groundY(x+1.6,z)-groundY(x-1.6,z))/3.2;
    const nz=(groundY(x,z+1.6)-groundY(x,z-1.6))/3.2;
    const isSlab=zRand()<0.46;
    const sx=w*(isSlab?1.32:1.05)*(0.82+zRand()*0.44);
    const sy=w*(isSlab?0.34+zRand()*0.32:0.55+zRand()*0.52);
    const sz=w*(0.78+zRand()*0.52);
    const lit=0.29+zRand()*0.30+(band>0.35?0.06:0);
    const cool=zRand()<0.74;
    ribs.push({x,z,y:gy-sy*0.42,sx,sy,sz,
      rx:Math.atan2(nz,1)+(zRand()-.5)*0.68,
      ry:zRand()*Math.PI*2,
      rz:-Math.atan2(nx,1)+(zRand()-.5)*0.62,
      hue:cool?0.58+zRand()*0.05:0.13+zRand()*0.06,
      sat:cool?0.025+zRand()*0.035:0.06+zRand()*0.06,
      lit});
    screePlaced++;
  }
  // Close-range angular granite slabs & irregular block clusters with dark crevices along 九重石海 scree bands
  let closePlaced=0, closeGuard=0;
  while(closePlaced<1550 && closeGuard<9500){
    closeGuard++;
    const s=byId.scree.s-80+zRand()*195;
    const a=routePointByDist(s),b=routePointByDist(s+1);
    const dx=b.x-a.x,dz=b.z-a.z,dl=Math.hypot(dx,dz)||1;
    const rx=-dz/dl,rz=dx/dl;
    const side=(zRand()<.5?-1:1)*(1.4+Math.pow(zRand(),1.4)*21);
    const x=a.x+rx*side+(zRand()-.5)*3.2;
    const z=a.z+rz*side+(zRand()-.5)*3.2;
    if(x<screeMinX+3)continue;
    const band=screeBandVal(x,z);
    if(band<-0.08 && zRand()<0.84)continue;
    // Create clustered groups with dark crevice gaps (not a uniform road-hugging fringe)
    if(vnoise(x*0.24+1.3,z*0.24+5.9)<0.36)continue;
    const w=0.34+Math.pow(zRand(),1.2)*0.84;
    if(routeDistance(x,z)<1.02+w*1.42)continue;
    const gy=groundY(x,z);
    const nx=(groundY(x+1.2,z)-groundY(x-1.2,z))/2.4;
    const nz=(groundY(x,z+1.2)-groundY(x,z-1.2))/2.4;
    const isSlab=zRand()<0.55;
    const sx=w*(isSlab?1.38:1.08)*(0.85+zRand()*0.38);
    const sy=w*(isSlab?0.32+zRand()*0.26:0.50+zRand()*0.38);
    const sz=w*(0.80+zRand()*0.48);
    const cool=zRand()<0.70;
    ribs.push({x,z,y:gy-sy*0.44,sx,sy,sz,
      rx:Math.atan2(nz,1)+(zRand()-.5)*0.58,
      ry:zRand()*Math.PI*2,
      rz:-Math.atan2(nx,1)+(zRand()-.5)*0.54,
      hue:cool?0.58+zRand()*0.05:0.16+zRand()*0.06,
      sat:cool?0.025+zRand()*0.03:0.08+zRand()*0.07,
      lit:0.32+zRand()*0.28});
    closePlaced++;
  }
  // 梁一/梁二: jagged dark bedrock cliff crags along the steep left (-side) edge
  for(let i=0;i<150;i++){
    const s=byId.plane.s+115+zRand()*390;
    const a=routePointByDist(s),b=routePointByDist(s+1);
    const dx=b.x-a.x,dz=b.z-a.z,dl=Math.hypot(dx,dz)||1;
    const rx=-dz/dl,rz=dx/dl;
    const off=-(6.2+Math.pow(zRand(),1.15)*26);
    const x=a.x+rx*off,z=a.z+rz*off;
    const w=1.05+zRand()*2.55;
    if(routeDistance(x,z)<3.2+w*1.5)continue;
    ribs.push({x,z,y:groundY(x,z)-w*0.35,sx:w*1.25,sy:w*(0.85+zRand()*1.15),sz:w*0.78,
      rx:(zRand()-.5)*0.55,ry:Math.atan2(dz,dx)+(zRand()-.5)*0.75,rz:(zRand()-.5)*0.6,
      hue:0.59+zRand()*0.04,sat:0.035,lit:0.20+zRand()*0.20});
  }
  // 金字塔: coarse rock crags on the shorter left (-side) shoulder and NW neighbor bastion
  for(let i=0;i<120;i++){
    const onBastion=i<46;
    let x,z,w;
    if(onBastion){
      const ang=zRand()*Math.PI*2,rad=4+Math.sqrt(zRand())*32;
      x=pyrBastionX+Math.cos(ang)*rad;z=pyrBastionZ+Math.sin(ang)*rad;
      w=1.2+zRand()*2.6;
    }else{
      const s=byId.pyramid.s-110+zRand()*185;
      const a=routePointByDist(s),b=routePointByDist(s+1);
      const dx=b.x-a.x,dz=b.z-a.z,dl=Math.hypot(dx,dz)||1;
      const rx=-dz/dl,rz=dx/dl;
      const off=-(7.5+Math.pow(zRand(),0.95)*42);
      x=a.x+rx*off;z=a.z+rz*off;
      w=0.95+zRand()*2.25;
    }
    if(routeDistance(x,z)<3.2+w*1.5)continue;
    ribs.push({x,z,y:groundY(x,z)-w*0.34,sx:w*1.2,sy:w*(0.72+zRand()*0.95),sz:w*0.85,
      rx:(zRand()-.5)*0.5,ry:zRand()*Math.PI*2,rz:(zRand()-.5)*0.5,
      hue:0.58+zRand()*0.05,sat:0.03+zRand()*0.04,lit:0.23+zRand()*0.22});
  }
  // 拔仙台 SE 陡崖/刀脊 + 大爷海 SE 冰斗岩壁 + 北坡西线（大文公庙/明星寺陡崖/溪谷）专用岩块
  // 独立 RNG 保证前段岩石分布与旧版完全一致
  const nsRockRand = seededRand(20261226);
  // 1) 拔仙台东南陡崖与刀脊岩块（对照航拍 20/22/24/25）
  for (let i = 0; i < 85; i++) {
    const ang = -0.15 + nsRockRand() * 1.85; // E -> SE -> S
    const dist = 16 + nsRockRand() * 68;
    const x = byId.summit.x + Math.cos(ang) * dist, z = byId.summit.z + Math.sin(ang) * dist;
    const w = 1.4 + nsRockRand() * 3.4;
    if (routeDistance(x, z) < 3.6 + w * 1.55 || dist < 20) continue;
    ribs.push({
      x, z, y: groundY(x, z) - w * 0.36, sx: w * 1.35, sy: w * (0.9 + nsRockRand() * 1.3), sz: w * 0.82,
      rx: (nsRockRand() - 0.5) * 0.45, ry: ang + (nsRockRand() - 0.5) * 0.6, rz: (nsRockRand() - 0.5) * 0.45,
      hue: 0.59 + nsRockRand() * 0.04, sat: 0.03, lit: 0.24 + nsRockRand() * 0.22,
    });
  }
  // 2) 大爷海东南冰斗陡崖岩块（对照 09a/47）
  for (let i = 0; i < 55; i++) {
    const ang = 0.25 + nsRockRand() * 1.95; // SE -> S
    const dist = 20 + nsRockRand() * 52;
    const x = seedCenter.x + Math.cos(ang) * dist, z = seedCenter.z + Math.sin(ang) * dist;
    const w = 1.3 + nsRockRand() * 2.9;
    if (routeDistance(x, z) < 3.6 + w * 1.55 || Math.hypot(x - seedCenter.x, z - seedCenter.z) < 17 + w) continue;
    ribs.push({
      x, z, y: groundY(x, z) - w * 0.36, sx: w * 1.3, sy: w * (0.85 + nsRockRand() * 1.15), sz: w * 0.85,
      rx: (nsRockRand() - 0.5) * 0.45, ry: nsRockRand() * Math.PI * 2, rz: (nsRockRand() - 0.5) * 0.45,
      hue: 0.58 + nsRockRand() * 0.05, sat: 0.03, lit: 0.22 + nsRockRand() * 0.2,
    });
  }
  // 3) 明星寺背后西侧陡崖花岗岩壁（对照 44_明星寺_土坯房）
  const mxNode = byId.mingxing || SCENIC_LANDMARKS.find(sc => sc.id === 'mingxing');
  if (mxNode) {
    for (let i = 0; i < 60; i++) {
      const s = mxNode.s - 34 + nsRockRand() * 68;
      const a = routePointByDist(s), b = routePointByDist(s + 1);
      const dx = b.x - a.x, dz = b.z - a.z, dl = Math.hypot(dx, dz) || 1;
      const rx = -dz / dl, rz = dx / dl;
      const off = -(12.5 + nsRockRand() * 34); // west (-sd) uphill cliff
      const x = a.x + rx * off, z = a.z + rz * off;
      const w = 1.4 + nsRockRand() * 3.1;
      if (routeDistance(x, z) < 4.5 + w * 1.5 || Math.hypot(x - mxNode.x, z - mxNode.z) < 10.5) continue;
      ribs.push({
        x, z, y: groundY(x, z) - w * 0.35, sx: w * 1.3, sy: w * (0.9 + nsRockRand() * 1.25), sz: w * 0.85,
        rx: (nsRockRand() - 0.5) * 0.4, ry: Math.atan2(dz, dx) + (nsRockRand() - 0.5) * 0.7, rz: (nsRockRand() - 0.5) * 0.4,
        hue: 0.11 + nsRockRand() * 0.05, sat: 0.05, lit: 0.28 + nsRockRand() * 0.22,
      });
    }
  }
  // 4) 大文公庙—归途垭口高山乱石 + 溪谷木桥峡谷两侧岩壁（对照 bykeer 6/27）
  for (let i = 0; i < 90; i++) {
    const upper = i < 45;
    const s = upper
      ? byId.highGate.s - 30 + nsRockRand() * (byId.divide.s - byId.highGate.s + 65)
      : byId.rest.s + 30 + nsRockRand() * (byId.fields.s - byId.rest.s - 50);
    const a = routePointByDist(s), b = routePointByDist(s + 1);
    const dx = b.x - a.x, dz = b.z - a.z, dl = Math.hypot(dx, dz) || 1;
    const rx = -dz / dl, rz = dx / dl;
    const off = (nsRockRand() < 0.5 ? -1 : 1) * (upper ? 9 + nsRockRand() * 36 : 11 + nsRockRand() * 44);
    const x = a.x + rx * off, z = a.z + rz * off;
    const w = upper ? 0.85 + nsRockRand() * 1.85 : 1.2 + nsRockRand() * 2.8;
    if (routeDistance(x, z) < 4.0 + w * 1.55 || clearing(x, z)) continue;
    if (Math.hypot(x - byId.highGate.x, z - byId.highGate.z) < 13) continue;
    ribs.push({
      x, z, y: groundY(x, z) - w * 0.36, sx: w * 1.25, sy: w * (0.65 + nsRockRand() * 0.95), sz: w * 0.88,
      rx: (nsRockRand() - 0.5) * 0.5, ry: nsRockRand() * Math.PI * 2, rz: (nsRockRand() - 0.5) * 0.5,
      hue: upper ? 0.58 + nsRockRand() * 0.05 : 0.24 + nsRockRand() * 0.08,
      sat: upper ? 0.03 : 0.08, lit: 0.22 + nsRockRand() * 0.22,
    });
  }
  // Rock trains on both traverses, ref 04–06. Bias the larger slabs
  // toward the outside of the crest. Keep a clear walking line between them.
  const talus = seededRand(634);
  for (const line of trails) {
    const start = Math.max(line[0][3], byId.baiqi.s);
    const finish = Math.min(line.at(-1)[3], byId.highGate.s);
    for (let s=start; s<finish; s+=.55+talus()*.65) {
      const a=routePointByDist(s,line), b=routePointByDist(s+1,line);
      if (a.y<122 || clearing(a.x,a.z)) continue;
      const high = a.y>176 || (s>byId.plane.s && s<byId.saddle.s);
      if (!high && talus()<.63) continue;
      const length=Math.hypot(b.z-a.z,b.x-a.x) || 1;
      const side=talus()<.5 ? -1 : 1;
      const offset=side*(1.1+talus()**2*7)/length;
      const x=a.x-(b.z-a.z)*offset, z=a.z+(b.x-a.x)*offset;
      const w=.16+talus()**2*Math.min(1.1,Math.abs(offset)*.29);
      if (routeDistance(x,z)<.78+w*1.6 || Math.hypot(x-seedCenter.x,z-seedCenter.z)<14) continue;
      ribs.push({x,z,y:groundY(x,z)-w*.16,sx:w*1.24,sy:w*(.42+talus()*.48),sz:w,
        ry:talus()*6.28,rx:talus()*.6-.3,rz:talus()-.5,hue:.11,sat:.058,lit:.31+talus()*.28});
    }
  }
  // Interrupt the smooth outer edge of the blue-flag traverse with
  // short granite fins. The crest between the clusters stays open.
  const spur=seededRand(23401), wind=branches.find(b=>b.id==='wind');
  for(let s=wind.start+15;s<wind.end-10;s+=14+spur()*24){
    const side=spur()<.5?-1:1;
    for(let j=0;j<10;j++){
      const d=s+spur()*7,a=routePointByDist(d,wind.line),b=routePointByDist(d+1,wind.line);
      const offset=side*(2.4+spur()*5.8)/(Math.hypot(b.x-a.x,b.z-a.z)||1);
      const x=a.x-(b.z-a.z)*offset,z=a.z+(b.x-a.x)*offset;
      const w=.42+spur()*1.12,h=w*(.8+spur()*1.7);
      if(routeDistance(x,z)<1.2+1.45*w)continue;
      ribs.push({x,z,y:groundY(x,z)-h*.08,sx:w,sy:h,sz:w*1.19,rx:.18,ry:Math.atan2(b.x-a.x,b.z-a.z),
        rz:side*(.2+spur()*.24),hue:.09,sat:.067,lit:.33+spur()*.22});
    }
  }
  // Ref 37. A tilted, split outcrop beside the approach to 金字塔.
  // Fracture tall columns into interlocking blocks so the rock grain and
  // facets keep their scale from the apron to the crest.
  const fracture = seededRand(3710);
  function addColumn(block) {
    if (block.sy < 3) {
      ribs.push(block);
      return;
    }
    const layers = Math.ceil(block.sy / 2.6);
    const step = .93 * block.sy / layers;
    for (let j = 0; j < layers; j++) {
      const rise = j * step;
      ribs.push({...block, attached: true, sy: step * 1.11,
        x: block.x - rise * block.rz * Math.cos(block.ry),
        z: block.z + rise * block.rz * Math.sin(block.ry),
        y: block.y - .24 * block.sy + rise + step * .39,
        ry: block.ry + fracture() * 1.1, lit: block.lit * (.86 + fracture() * .32)});
    }
  }
  for(let i=0;i<79;i++){
    const s=byId.pyramid.s-18+talus()*29;
    const a=routePointByDist(s), b=routePointByDist(s+1);
    const d=4+talus()*10, w=.8+talus()*1.55;
    const x=a.x-(b.z-a.z)*d,z=a.z+(b.x-a.x)*d;
    if(routeDistance(x,z)<w*1.7+1)continue;
    const peak=Math.max(0,1-Math.abs(s-byId.pyramid.s+2)/16-Math.abs(d-10)*.105);
    const h=w+peak*(13+talus()*4);
    addColumn({x,z,y:groundY(x,z)+h*.18,sx:w,sy:h,sz:w*1.32,rx:.04,ry:.3+talus()*.5,
      rz:.12+talus()*.19,hue:.08,sat:.066,lit:.34+talus()*.25});
  }
  // Match the tops of the split slabs to a single crest running from the
  // near tooth into the baked hillside, including the hollow in between.
  const joint = seededRand(3704);
  const crestY = groundY(byId.pyramid.x, byId.pyramid.z) + 13;
  for (let i = 0; i < 490; i++) {
    const along = joint()*36 - 21, off = 4 + joint()*25;
    const s = byId.pyramid.s + along;
    const p = routePointByDist(s), a = headingAt(s);
    const x = p.x - Math.cos(a)*off, z = p.z + Math.sin(a)*off;
    const w = .31 + joint() * 1.26;
    if (routeDistance(x,z) < w*1.8 + 1) continue;
    const y = groundY(x,z);
    const ridge = crestY - .79*Math.abs(along + 2) - Math.max((10-off)*1.6, (off-10)*.42);
    const h = Math.max(w, (ridge-y) * (.88 + joint()*.4));
    addColumn({x,z,y:y+.15*h,sx:w,sy:h,sz:w*1.14,rx:joint()*.24,
      ry:.28+joint()*.63,rz:.24*joint(),hue:.095,sat:.07,lit:.36+joint()*.28});
  }
  // Ref 37: a detached tooth across the path and a fan of fractured talus
  // that ties the taller slabs into the underlying slope.
  const apron=seededRand(3703);
  for(let i=0;i<330;i++){
    const tooth=i<16;
    const s=byId.pyramid.s+(tooth?-7+apron()*3:-21+apron()*33);
    const a=routePointByDist(s),b=routePointByDist(s+1);
    const off=tooth?-3.9-apron()*1.6:1.5+apron()*12;
    const x=a.x-(b.z-a.z)*off,z=a.z+(b.x-a.x)*off;
    const w=tooth?.52+apron()*.52:.16+apron()**2*1.32;
    if(routeDistance(x,z)<1.1+1.5*w)continue;
    const h=tooth?1+apron()*3.4:w*(.53+apron()*.83);
    ribs.push({x,z,y:groundY(x,z)+h*.08,sx:w,sy:h,sz:w*1.07,rx:.13,ry:apron()*2,
      rz:apron()*.42-.21,hue:.08,sat:.05,lit:.28+apron()*.3});
  }
  // Raked slabs on the shoulder of 梁三. The pointed slab and its broken
  // neighbours in 06a give a scale reference when looking back at 梁二.
  const rib3=byScenicId.rib3;
  for(const [dx,dz,w,h,lean] of [[2.6,-4.83,.45,3.38,-.06],[2.94,-5.92,.46,2.26,.08],
    [3.36,-5.44,.67,1.39,.24],[2.34,-4.91,.48,1.2,.15],[2.1,-5.65,.62,1.9,-.18],
    [3.36,-6.12,.81,1.25,.33],[3.76,-5.05,.54,.79,-.35],[2.7,-6.8,.63,1.18,.06],
    [3.3,-4.7,.55,1.53,.44],[3.7,-5.72,.74,1.44,-.54],[3.8,-6.3,.76,1.28,.32]]) {
    const x=rib3.x+dx,z=rib3.z+dz;
    ribs.push({x,z,y:groundY(x,z)+h*.21,sx:w,sy:h,sz:w*.71,rx:lean,ry:.32,rz:.075,
      hue:.09,sat:.041,lit:.57});
  }
  // Discontinuous fins along the shoulders. The trail weaves between
  // outcrops, with a lower apron of broken blocks on the downhill side.
  const jointRand = seededRand(603);
  for (let s=byScenicId.rib2.s-9; s<rib3.s-8; s+=4+jointRand()*9) {
    const side = jointRand()<.6 ? -1 : 1;
    const span = 4+jointRand()*12;
    const height = 1.1+jointRand()*3.4;
    const setback = 2.12+jointRand()*2.8;
    for (let i=0; i<span && s+i<rib3.s-8; i+=.48) {
      const p=routePointByDist(s+i), angle=headingAt(s+i);
      const width=.38+jointRand()*.84;
      const off=side*(setback+.21*i+jointRand()**2*4);
      const x=p.x-Math.cos(angle)*off, z=p.z+Math.sin(angle)*off;
      if (routeDistance(x,z)<1.05+width*1.7) continue;
      const h=width+height*Math.sin(Math.PI*i/span)*(.36+jointRand()*.89);
      const y=groundY(x,z);
      ribs.push({x,z,y:y-.16*h,sx:width*.92,sy:h,sz:width*1.4,
        rx:.18*Math.sin(i),ry:angle+1.12*jointRand(),rz:side*(.04+jointRand()*.34),
        hue:.09,sat:.054,lit:.32+jointRand()*.28});
      if (h>1.6) {
        ribs.push({x,z,y,sx:width*1.11,sy:h*.41,sz:width*1.57,
          rx:.72,ry:angle+i,rz:-.44*side,hue:.083,sat:.06,lit:.45});
      }
    }
  }
  // Clustered outcrops break the high ridge and continue down exposed faces.
  const strata=seededRand(4428);
  for(const [start,end] of [[byScenicId.wheat.s-36,byId.buckwheat.s+32],[byScenicId.rib1.s,byScenicId.rib3.s]]){
    for(let s=start;s<end;s+=1.2+strata()*2.6){
      const a=routePointByDist(s),b=routePointByDist(s+1);
      const side=strata()<.5?1:-1;
      const dist=side*(2.1+strata()**2*15);
      const w=.35+strata()*.86;
      for(let i=0;i<5;i++){
        const x=a.x-(b.z-a.z)*dist+(strata()-.5)*3,z=a.z+(b.x-a.x)*dist+(strata()-.5)*3;
        if(routeDistance(x,z)<1.05+w*1.55)continue;
        ribs.push({x,z,y:groundY(x,z)-w*.17,sx:w*.72,sy:w*(.76+strata()*1.3),sz:w,
          rx:side*.25,ry:Math.atan2(b.x-a.x,b.z-a.z),rz:.22,hue:.1,sat:.05,lit:.33+strata()*.27});
      }
    }
  }
  // Broken vertical joints below the summit parapet.
  for(let i=0;i<1760;i++){
    const x=byId.summit.x+strata()*39-14,z=byId.summit.z+4+strata()*30;
    const y=groundY(x,z),w=.31+strata()*.78;
    if(y>219.75||routeDistance(x,z)<4)continue;
    ribs.push({x,y:y-w*.3,z,sx:w,sy:w*(.6+strata()*1.56),sz:w*1.1,rx:-.3+strata()*.51,ry:strata()*1.1,rz:.08+strata()*.31,hue:.09,sat:.06,lit:.28+strata()*.2});
  }
  // Break up repeated spires with lower, split slabs, using the same
  // instance batches and texture coordinates as the steep walls.
  const wallShape=makeSculptedRockGeo(187,.97,1);
  const vertices=wallShape.attributes.position;
  for(let i=0;i<vertices.count;i++){
    const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
    vertices.setY(i, Math.min(y,.63+.16*x-.09*z));
    vertices.setX(i, x+.18*y);
  }
  wallShape.computeVertexNormals();
  const walls=detailCells(fillInst(wallShape,ribs),148);
  for(const cell of walls.children)cell.userData.range=475;
  cliffs.add(...walls.children.slice());
  group.add(cliffs);
  // 沿路径两侧分布碎石，近路细小、远路稍大。复用几何和材质。
  const chips = [];
  // Broken rock ribs meet a narrow tread. Keep the central strip traversable.
  const scatter = seededRand(23400);
  function ridgeDebris(line, start, end, density) {
    for (let s=start; s<end; s+=.09+scatter()*density) {
      const a=routePointByDist(s,line), b=routePointByDist(s+.5,line);
      const side=scatter()<.5?-1:1;
      const gap=.26+scatter()**1.4*7;
      const off=side*gap/(Math.hypot(b.z-a.z,b.x-a.x)||1);
      const x=a.x-(b.z-a.z)*off, z=a.z+(b.x-a.x)*off;
      const w=Math.min(gap*.42,.07+scatter()**2*(.22+gap*.16));
      if (gap>1 && routeDistance(x,z)<w*1.65+.45) continue;
      chips.push({x,z,y:groundY(x,z)-w*.08,sx:w*1.18,sy:w*(.45+scatter()*.68),sz:w,
        rx:scatter()*.6,ry:scatter()*6.28,rz:scatter()-.5,hue:.095,sat:.074,lit:.31+scatter()*.31});
    }
  }
  ridgeDebris(trails[0],byScenicId.wheat.s-52,byId.buckwheat.s+42,.165);
  ridgeDebris(wind.line,wind.start,wind.end,.32);
  ridgeDebris(trails[0],byId.plane.s,byId.saddle.s,.45);
  ridgeDebris(trails[0],byId.scree.s-110,byId.scree.s+130,.085);
  ridgeDebris(trails[0],byId.pyramid.s-70,byId.pyramid.s+45,.15);
  for (let i = 0; i < 14500; i++) {
    const d = rand() * (ROUTE_LENGTH - 1), p = routePointByDist(d), b = routePointByDist(d+1);
    const off = (rand() < .5 ? -1 : 1) * (.78 + rand() ** 2 * 5);
    const x = p.x - (b.z - p.z) * off, z = p.z + (b.x - p.x) * off;
    if (lakeShoreDistance(x,z) < .4 || Math.abs(d-byId.brook.s)<14 || d<45 || d>ROUTE_LENGTH-20) continue;
    const size = (.04 + rand() ** 2 * .22) * Math.min(Math.abs(off), 3);
    chips.push({x, y: groundY(x,z), z, sx: size*1.4, sy:size*.85, sz:size,
      rx:rand(), ry:rand()*6.28, rz:rand(), hue:.08, sat:.07, lit:.29+rand()*.36 });
  }
  // Ref 06c: exposed plates fill the gaps between larger boulders.
  // Shallow embedded chips cross the walking line below the step height.
  for (let i = 0; i < 4300; i++) {
    const s = byId.scree.s - 86 + scatter() * 151;
    const p = routePointByDist(s), angle = headingAt(s);
    const offset = (scatter() - .5) * 19;
    const x = p.x - Math.cos(angle) * offset, z = p.z + Math.sin(angle) * offset;
    const gap = routeDistance(x, z);
    const w = Math.min(.15 + scatter() ** 2 * .63, (gap - .23) * .57);
    if (w < .08) continue;
    chips.push({x, z, y: groundY(x, z) - .09*w, sx: w*1.22, sy: w*(.58 + scatter()*.46), sz: w,
      rx: scatter()-.5, ry: scatter()*Math.PI, rz: scatter()-.5, hue: .095, sat: .043, lit: .28+scatter()*.32});
  }
  for (let i = 0; i < 2400; i++) {
    const s = byId.scree.s - 84 + scatter() * 125;
    const p = routePointByDist(s), angle = headingAt(s);
    const off = (scatter() - .5) * 3.8;
    const x = p.x - Math.cos(angle)*off, z = p.z + Math.sin(angle)*off;
    const w = .17 + scatter()*.34;
    const pitch = Math.atan((groundY(x, z-.25) - groundY(x, z+.25))*2);
    const roll = Math.atan((groundY(x+.25, z) - groundY(x-.25, z))*2);
    chips.push({x,z,y:groundY(x,z)-.019,sx:w,sy:.08+scatter()*.11,sz:w*(.57+scatter()*.52),
      rx:pitch,ry:0,rz:roll,hue:.094,sat:.054,lit:.33+scatter()*.28});
  }
  // Broken scree along the outer walls and the exposed lip, away from the trail.
  for(let i=0;i<2350;i++){
    const x=byId.summit.x+strata()*32-16,z=byId.summit.z+strata()*26-2;
    if(routeDistance(x,z)<.66)continue;
    const w=.043+strata()**2*.32;
    chips.push({x,z,y:groundY(x,z)-w*.1,sx:w*1.32,sy:w*.65,sz:w,
      rx:strata(),ry:strata()*6.28,rz:strata(),hue:.09,sat:.09,lit:.31+strata()*.32});
  }
  // Keep larger stones visible even on the lowest density preset.
  const chipShape = makeSculptedRockGeo(744, .7, 0);
  const blocks = chips.filter(it => it.sy >= .24 && routeDistance(it.x,it.z) > it.sx + .5);
  const solid = fillInst(chipShape, blocks);
  solid.castShadow = false;
  cliffs.add(...detailCells(solid).children.slice());
  const loose = chips.filter(it => it.sy < .24);
  shuffleInstances(loose, scatter);
  const gravel = fillInst(chipShape, loose);
  gravel.castShadow = false;
  const detail = detailCells(gravel);
  group.add(detail);
  return { group, detail, cliffs };
}

// Lower presets draw a prefix of each cell. Mix local clusters into that
// prefix before splitting paired meshes such as tree trunks and foliage.
function shuffleInstances(items, rand) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

// ---------------- 玛尼堆路标（28 座 + 削切叠石 + 红布条） ----------------
export function buildCairns() {
  const rand = seededRand(20240602);
  const stoneGeo = makeSculptedRockGeo(303, 0.68, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.95, flatShading: true });
  const stickGeo = new THREE.CylinderGeometry(0.035, 0.05, 1.5, 5);
  stickGeo.translate(0, 0.75, 0);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 1 });
  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.78, 0.12, 0, 0.06, 0.54, 0.08], 3));
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.9, side: THREE.DoubleSide });

  const candidates = [];
  for (let s = 80; s < ROUTE_LENGTH - 40; s += 12) {
    const p = routePointByDist(s);
    if (groundY(p.x, p.z) * ALT_SCALE + 2000 >= 2950) candidates.push(p);
  }
  const total = Math.min(28, candidates.length);
  const spots = [];
  for (let i = 0; i < total; i++) {
    const p = candidates[Math.floor((i + 0.5) / total * candidates.length)];
    const side = i % 2 ? 1 : -1;
    const next = routePointByDist(p.s + 2);
    const offset = side * (1.55 + rand() * 0.7);
    const x = p.x - (next.z-p.z)*offset, z = p.z + (next.x-p.x)*offset;
    const gy = groundY(x, z);
    spots.push({ x, z, gy, ry: rand() * Math.PI * 2 });
  }

  const stones = new THREE.InstancedMesh(stoneGeo, stoneMat, spots.length * 4);
  const sticks = new THREE.InstancedMesh(stickGeo, stickMat, spots.length);
  const cloths = new THREE.InstancedMesh(clothGeo, clothMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const c = new THREE.Color();
  const sizes = [0.95, 0.68, 0.46, 0.30];
  let k = 0;
  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i];
    let stackH = 0;
    for (let j = 0; j < sizes.length; j++) {
      const size = sizes[j];
      e.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      q.setFromEuler(e);
      v.set(sp.x + (rand() - 0.5) * 0.16, sp.gy + stackH + size * 0.32, sp.z + (rand() - 0.5) * 0.16);
      sc.set(size, size * 0.72, size);
      m.compose(v, q, sc);
      stones.setMatrixAt(k, m);
      stones.setColorAt(k, c.setHSL(0.09, 0.05 + rand() * 0.04, 0.52 + rand() * 0.14));
      stackH += size * 0.55;
      k++;
    }
    q.setFromEuler(e.set(0, sp.ry, 0));
    v.set(sp.x, sp.gy + stackH, sp.z);
    sc.setScalar(1);
    m.compose(v, q, sc);
    sticks.setMatrixAt(i, m);
    v.set(sp.x + Math.sin(sp.ry) * 0.05, sp.gy + stackH + 0.95, sp.z + Math.cos(sp.ry) * 0.05);
    q.setFromEuler(e.set(0.2, sp.ry + 0.6, 0.15));
    m.compose(v, q, sc);
    cloths.setMatrixAt(i, m);
  }
  stones.castShadow = sticks.castShadow = true;
  const g = new THREE.Group();
  g.add(stones, sticks, cloths);
  g.userData.setMode = mode => {
    // 人工彩旗仅用于漫游。野外留下间断的裸石堆。
    sticks.visible = cloths.visible = mode === 'roam';
  };
  return g;
}

// ---------------- 玩家自建路标玛尼堆（共享几何与材质，带反光红布条 + 夜光珠） ----------------
let playerCairnAssets = null;
function getPlayerCairnAssets() {
  if (playerCairnAssets) return playerCairnAssets;
  const stoneGeo = makeSculptedRockGeo(404, 0.68, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8d8b84, roughness: 0.94, flatShading: true });
  const stickGeo = new THREE.CylinderGeometry(0.032, 0.046, 1.55, 5);
  stickGeo.translate(0, 0.775, 0);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0x6a5844, roughness: 1 });
  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.85, 0.14, 0, 0.06, 0.56, 0.08], 3));
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xd93829, emissive: 0x5c140d, emissiveIntensity: 0.65, roughness: 0.75, side: THREE.DoubleSide,
  });
  const beaconGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffd29d, emissive: 0xff9f52, emissiveIntensity: 1.5, roughness: 0.3, toneMapped: false,
  });
  playerCairnAssets = { stoneGeo, stoneMat, stickGeo, stickMat, clothGeo, clothMat, beaconGeo, beaconMat };
  return playerCairnAssets;
}

export function createPlayerCairnObject(x, z, seed = 1) {
  const a = getPlayerCairnAssets();
  const rand = seededRand(20260400 + (Math.round(x * 7 + z * 13 + seed * 31) & 0xffff));
  const gy = groundY(x, z);
  const g = new THREE.Group();
  g.position.set(x, gy, z);
  const sizes = [0.78, 0.56, 0.38, 0.24];
  let stackH = 0;
  for (const size of sizes) {
    const st = new THREE.Mesh(a.stoneGeo, a.stoneMat);
    st.scale.set(size, size * 0.7, size);
    st.position.set((rand() - 0.5) * 0.12, stackH + size * 0.32, (rand() - 0.5) * 0.12);
    st.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    st.castShadow = true;
    g.add(st);
    stackH += size * 0.54;
  }
  const ry = rand() * Math.PI * 2;
  const stick = new THREE.Mesh(a.stickGeo, a.stickMat);
  stick.position.y = stackH;
  stick.rotation.y = ry;
  stick.castShadow = true;
  g.add(stick);
  const cloth = new THREE.Mesh(a.clothGeo, a.clothMat);
  cloth.position.set(Math.sin(ry) * 0.04, stackH + 1.0, Math.cos(ry) * 0.04);
  cloth.rotation.set(0.18, ry + 0.5, 0.12);
  g.add(cloth);
  const beacon = new THREE.Mesh(a.beaconGeo, a.beaconMat);
  beacon.position.set(0, stackH + 1.56, 0);
  g.add(beacon);
  return g;
}

// ---------------- 手绘感松针枝簇贴图 + 秦岭冷杉 & 太白红杉林（告别硬圆锥，1800 棵 / 2 DrawCall） ----------------
// Use a rounded crown normal on both sides of each foliage card, and
// transmit a little skylight through the outer, thinner needle clusters.
function canopyLight(shader){
  shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',
    '#include <normal_fragment_begin>\n normal *= faceDirection;')
    .replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      float tip=abs(vMapUv.x-.5)*1.7+vMapUv.y*.71;
      float mottling=texture2D(uField,vAlpine.xy*.091+vAlpine.z*.053).g;
      float needles=texture2D(uField,vAlpine.xz*.11+vAlpine.y*vec2(.04,.23)).g;
      diffuseColor.rgb*=(.29+.61*tip+.72*mottling)*mix(.52,1.27,smoothstep(.28,.65,needles));
      totalEmissiveRadiance+=diffuseColor.rgb*(.016+.132*smoothstep(-.05,.21,uSunPath.y))*(.36+tip);
    `);
}
function makePineFoliageTexture() {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 640;
  const ctx = c.getContext('2d');
  const rand = seededRand(20260701);
  ctx.lineCap = 'round';
  function twig(x, y, dx, dy, width, shade) {
    ctx.strokeStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')';
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x + dx,y + dy); ctx.stroke();
  }
  twig(192, 6, 0, 626, 9, 98);
  for (let i = 34; i >= 0; i--) {
    const y = 8 + i * 15.5;
    for (const side of [-1,1]) {
      const half = (10 + 159 * Math.pow(i / 34, .86)) * (.32 + rand() * .68);
      const drop = half * (.15 + rand() * .46);
      const light = Math.round(134 + rand()*87 - i*.66);
      twig(192, y, side * half, drop, 4, light - 55);
      for (let j = 0; j < half; j += 3.4) {
        const t = j / half;
        const bx = 192 + side * j, by = y + t * drop;
        const h = (5 + rand() * 29) * (1 - .78 * t);
        const dx = side * h * (.16 + rand() * .55);
        twig(bx, by, dx, h, 4.6, light - 30);
        for (let k = 0; k < 7; k++) {
          const f = rand();
          twig(bx+dx*f, by+h*f, side*(rand()-.36)*15, rand()*14, 2, light + Math.floor(30*t+rand()*24));
        }
        twig(bx,by,side*8,-rand()*10,2.8,light+25);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 3 面交叉星形树冠卡（60° 均分，总仅 6 个三角形/棵，剪影丰满自然）
function makeCrossedFoliageGeo(w, h, yOffset) {
  const planes = 3;
  const pos = [], norm = [], uv = [], idx = [];
  for (let p = 0; p < planes; p++) {
    const a = (p / planes) * Math.PI;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const base = p * 4;
    pos.push(-dx, yOffset, -dz, dx, yOffset, dz, -dx, yOffset + h, -dz, dx, yOffset + h, dz);
    // 法线略微朝上，使树冠均匀承接天光与斜阳，不出现黑面硬折线
    for (let k = 0; k < 4; k++) {
      const radius = (k % 2 ? 1 : -1) * .36;
      norm.push(Math.cos(a)*radius, .68, Math.sin(a)*radius);
    }
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

export function buildTrees() {
  const rand = seededRand(20240603);
  const trunkGeo = new THREE.CylinderGeometry(0.085, 0.205, 3.8, 7);
  trunkGeo.translate(0, 1.5, 0);
  const foliageGeo = makeCrossedFoliageGeo(5.4, 8.6, 1.05);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  trunkMat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 radial=vec2(vAlpine.x+.39*vAlpine.z,vAlpine.z-.73*vAlpine.x);
      vec4 bark=texture2D(uField,radial*.49+vec2(.014,.032)*vAlpine.y);
      diffuseColor.rgb*=.59+bark.a*.86+bark.b*.61;
    `);
  };
  const foliageMat = new THREE.MeshStandardMaterial({
    map: makePineFoliageTexture(),
    color: 0xffffff,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.94,
    metalness: 0,
  });

  foliageMat.onBeforeCompile=canopyLight;
  // Sample the whole watershed in groves. Nearby stands get separate trunks,
  // distant stands use the trunk already painted into the crown.
  // Keep tall conifers off 金字塔's rocky cone/shoulders, 梁一/梁二 bare ridge, 九重石海 scree dome,
  // and clear direct sightlines around the 4 North Slope temples & 平安寺 cloud-viewing rim.
  const mxLandmark = byId.mingxing || SCENIC_LANDMARKS.find(sc => sc.id === 'mingxing');
  const pyrX = byId.pyramid.x, pyrZ = byId.pyramid.z;
  const bastX = pyrX - 50, bastZ = pyrZ - 52;
  const scX = byId.scree.x + 11, scZ = byId.scree.z + 7, scMinX = byId.scree.x - 88;
  const blA = routePointByDist(byId.plane.s + 115), blB = routePointByDist(byId.plane.s + 520);
  const blMinX = Math.min(blA.x, blB.x) - 30, blMaxX = Math.max(blA.x, blB.x) + 30;
  const blMinZ = Math.min(blA.z, blB.z) - 35, blMaxZ = Math.max(blA.z, blB.z) + 35;
  function suppressZoneTree(x,z,alt){
    const j=vnoise(x*0.045+2.3,z*0.045+8.7);
    // 金字塔 cone + NW bastion: clear upper rocky faces & right scree chute
    const pRelX=x-pyrX, pRelZ=z-pyrZ;
    const pD=Math.hypot(pRelX/(pRelZ>0?1.12:0.96),pRelZ/(pRelZ>0?1.32:0.92));
    if(alt>2925 && pD<138+j*24) return true;
    if(alt>2965 && Math.hypot(x-bastX,z-bastZ)<56+j*12) return true;
    // 梁一/梁二 upper blade ridge
    if(alt>3010 && x>-1580 && x<-1300 && z>540 && z<730) return true;
    if(alt>2960 && x>-1100 && x<-550 && z>685 && z<1100) return true;
    if(alt>3040 && x>blMinX && x<blMaxX && z>blMinZ && z<blMaxZ) return true;
    // 九重石海 active scree dome (keep lower saddle shrub/tree margin intact)
    if(alt>3140 && x>scMinX && Math.hypot(x-scX,z-scZ)<135+j*22) return true;
    // Clear direct sightlines around 北坡西线四大古寺与观云台
    if(Math.hypot(x-byId.highGate.x,z-byId.highGate.z)<18) return true;
    if(Math.hypot(x-byId.shelter.x,z-byId.shelter.z)<20) return true;
    if(mxLandmark && Math.hypot(x-mxLandmark.x,z-mxLandmark.z)<14) return true;
    // Keep 平安寺 open grassy courtyard & eastern cloud-viewing vista clear of blocking trees
    if(Math.hypot(x-byId.forest.x,z-byId.forest.z)<24) return true;
    if(x>byId.forest.x+6 && x<byId.forest.x+78 && Math.abs(z-byId.forest.z)<13) return true;
    return false;
  }
  const spots=[];
  function plant(x,z,scale){
    if(Math.abs(x)>WORLD_W/2-30||Math.abs(z)>WORLD_D/2-30)return;
    const y=groundY(x,z),alt=y*ALT_SCALE+2000;
    const band=fbm(x*.012,z*.012,3);
    if(alt<1240||alt>3140+band*155||routeDistance(x,z)<4.25||clearing(x,z))return;
    const gx=(heightAt(x+2,z)-heightAt(x-2,z))*.25;
    const gz=(heightAt(x,z+2)-heightAt(x,z-2))*.25;
    const grade=Math.hypot(gx,gz);
    if(grade>1.12||grade>.61+rand()*.65||band<-.4)return;
    const high=smoothstep(2770,3200,alt);
    const isLarch=rand()<.05+.61*high+.27*band;
    const size=scale*(1-.54*high)*(.84+rand()*.44);
    const spot={x,y,z,scale:size,ry:rand()*6.28,leanX:(rand()-.5)*.1,
      leanZ:(rand()-.5)*.11-high*.074,frost:high,tint:rand(),isLarch};
    if(!suppressZoneTree(x,z,alt)) spots.push(spot);
  }
  for(let i=0;i<6700;i++){
    const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
    const nearby=i<2300;
    const cx=nearby?p[0]+(rand()-.5)*92:(rand()-.5)*(WORLD_W-120);
    const cz=nearby?p[2]+(rand()-.5)*92:(rand()-.5)*(WORLD_D-90);
    const area=fbm(cx*.0031+3,cz*.0031,3);
    const radius=nearby?18:31+rand()*46;
    if(area<-.27||groundY(cx,cz)>166)continue;
    const trees=(nearby?10:26)*(1+area);
    for(let k=0;k<trees;k++){
      const a=rand()*Math.PI*2,d=radius*Math.sqrt(rand());
      plant(cx+Math.cos(a)*d,cz+Math.sin(a)*d,.48+rand()*.67);
    }
  }
  // A broad buffer around the path breaks up a straight corridor of trees.
  for(let i=0;i<1000;i++){
    const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
    const cx=p[0]+(rand()-.5)*650,cz=p[2]+(rand()-.5)*650;
    for(let j=0;j<15;j++)plant(cx+rand()*50,cz+rand()*50,.45+rand()*.53);
  }
  // 北坡西线生态林带补植（独立 RNG，不影响前段）：
  // 1) 归途下坡与放羊寺对岸谷壁太白红杉金秋林（2880–3290m，对照 bykeer 7/8/9/12/13 & 43）
  // 2) 明星寺—平安寺—林间驿地冷杉与混交林（2100–2920m，对照 bykeer 14/18/22-24 & 44/45）
  // 3) 溪谷木桥—山脚值守站合围苍翠混交林壁（1420–2150m，对照 bykeer 27-29 & 46）
  // 4) 东塬营地周边落叶松林（对照 39_东塬营地）
  const nsTreeRand = seededRand(20261225);
  function plantNorth(x, z, scale, forceKind = null) {
    if (Math.abs(x) > WORLD_W / 2 - 30 || Math.abs(z) > WORLD_D / 2 - 30) return;
    const y = groundY(x, z), alt = y * ALT_SCALE + 2000;
    if (alt < 1380 || alt > 3310 || routeDistance(x, z) < 4.5 || clearing(x, z)) return;
    if (suppressZoneTree(x, z, alt)) return;
    const gx = (heightAt(x + 2, z) - heightAt(x - 2, z)) * 0.25;
    const gz = (heightAt(x, z + 2) - heightAt(x, z - 2)) * 0.25;
    const grade = Math.hypot(gx, gz);
    if (grade > 1.15) return;
    const high = smoothstep(2850, 3290, alt);
    const isLarch = forceKind === 'larch' ? true : forceKind === 'mixed' ? false
      : alt > 2940 ? nsTreeRand() < 0.84
      : alt > 2680 ? nsTreeRand() < 0.34
      : nsTreeRand() < 0.08;
    const isMixed = forceKind === 'mixed' || (!isLarch && alt < 2480 && nsTreeRand() < 0.62);
    const size = scale * (1 - 0.34 * high) * (0.82 + nsTreeRand() * 0.48);
    spots.push({
      x, y, z, scale: size, ry: nsTreeRand() * 6.28,
      leanX: (nsTreeRand() - 0.5) * 0.09, leanZ: (nsTreeRand() - 0.5) * 0.1 - high * 0.06,
      frost: high, tint: nsTreeRand(), isLarch, isMixed,
    });
  }
  for (let i = 0; i < 420; i++) {
    const s = byId.divide.s + 20 + nsTreeRand() * (byId.exit.s - byId.divide.s - 35);
    const p = routePointByDist(s);
    const spread = s < byId.forest.s ? 240 : 210;
    const cx = p.x + (nsTreeRand() - 0.5) * spread * 2, cz = p.z + (nsTreeRand() - 0.5) * spread * 2;
    const n = 5 + Math.floor(nsTreeRand() * 7);
    for (let k = 0; k < n; k++) {
      const a = nsTreeRand() * Math.PI * 2, d = (12 + nsTreeRand() * 28) * Math.sqrt(nsTreeRand());
      plantNorth(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0.52 + nsTreeRand() * 0.62);
    }
  }
  // Keep the tents and sightlines open. Thicker stands on the forest side
  // of the 2800 saddle give way to scattered trees on the upper meadows.
  for (const [anchor, count, radius, width, kind] of [
    [byId.camp2900, 230, 19, 32, 'mixed'], [byId.saddle, 180, 18, 37, 'mixed'],
    [byId.west, 120, 23, 35, 'larch'], [byId.east, 145, 22, 41, 'larch'],
    [byId.shelter, 265, 20, 50, 'mixed'], [byId.forest, 365, 24, 46, 'mixed'],
    [byId.brook, 230, 23, 35, 'mixed'], [byId.exit, 240, 48, 33, 'mixed'],
  ]) {
    for (let i = 0; i < count; i++) {
      const a = nsTreeRand() * Math.PI * 2, d = radius + nsTreeRand() * width;
      if (anchor === byId.saddle && Math.sin(a) < -.28) continue;
      plantNorth(anchor.x + Math.cos(a)*d, anchor.z + Math.sin(a)*d, 1 + nsTreeRand()*.56, kind);
    }
  }
  for (const [start, end] of [[byId.village, byId.camp2900], [byId.shelter, byId.exit]]) {
    for (let s = start.s; s < end.s; s += .82) {
      const p = routePointByDist(s), angle = headingAt(s);
      const d = (nsTreeRand() < .5 ? -1 : 1) * (5 + nsTreeRand() ** 1.4 * 45);
      plantNorth(p.x - d*Math.cos(angle), p.z + d*Math.sin(angle), .89 + nsTreeRand()*.57);
    }
  }
  const openCamps = [[byId.saddle, 17], [byId.camp2900, 18], [byId.east, 21]];
  for (let i = spots.length - 1; i >= 0; i--) {
    const tree = spots[i];
    if (openCamps.some(([p, r]) => Math.hypot(tree.x - p.x, tree.z - p.z) < r)) spots.splice(i, 1);
  }
  shuffleInstances(spots, nsTreeRand);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const c = new THREE.Color();
  spots.forEach((t, i) => {
    e.set(t.leanX, t.ry, t.leanZ); q.setFromEuler(e);
    v.set(t.x, t.y - 0.55, t.z);
    sc.set(t.scale, t.scale * (0.90 + t.tint * 0.24), t.scale);
    m.compose(v, q, sc);
    trunks.setMatrixAt(i, m);
    trunks.setColorAt(i, c.setHSL(0.07, 0.31, 0.093 + t.tint * 0.053));
    foliage.setMatrixAt(i, m);
    if (t.isLarch) {
      // 金秋太白红杉：苍金橙褐
      foliage.setColorAt(i, c.setHSL(0.072 + t.tint * 0.03, 0.67, 0.255 + t.tint * 0.125));
    } else if (t.isMixed) {
      // 低海拔峡谷混交林：翠绿阔叶与秋黄斑驳（对照 bykeer 22-29 & 46）
      const autumn = t.tint > 0.72;
      foliage.setColorAt(i, autumn
        ? c.setHSL(0.11 + (t.tint - 0.72) * 0.12, 0.58, 0.24 + t.tint * 0.08)
        : c.setHSL(0.25 + t.tint * 0.08, 0.36, 0.13 + t.tint * 0.09));
    } else {
      // 秦岭冷杉：深苍松绿，高海拔林线微带霜白灰绿
      foliage.setColorAt(i, c.setHSL(0.308 + t.tint * 0.071, Math.max(0.10, 0.30 - t.frost * 0.14), 0.087 + t.tint * 0.093 + t.frost * 0.052));
    }
  });
  trunks.receiveShadow = true;
  trunks.castShadow = true;
  foliage.castShadow = true;
  const g = new THREE.Group();
  for(const source of [trunks,foliage]){
    const cells=detailCells(source,320);
    for(const cell of cells.children)cell.userData.range=source===trunks?250:830;
    g.add(...cells.children.slice());
  }
  return g;
}

// ---------------- 风吹高山苔草丛（纤细尖叶草簇 + 顶点随风摇曳 Shader） ----------------
function makeGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const rand = seededRand(20260702);
  // 22 根由宽到尖的纤细高山弯草叶（外张扇形、尖端收锐，告别钝头葱管感）
  for (let i = 0; i < 22; i++) {
    const t = i / 21;
    const bx = 48 + t * 32 + (rand() - 0.5) * 8;
    const h = 18 + Math.sin(t * Math.PI) * 37 + rand() * 60;
    const fan = (t - 0.5) * 87 + (rand() - 0.5) * 20;
    const tipX = bx + fan;
    const tipY = 126 - h;
    const ctrlX = bx + fan * 0.35;
    const ctrlY = 126 - h * 0.62;
    const halfBase = .8 + rand() * 1.1;
    const grad = ctx.createLinearGradient(bx, 126, tipX, tipY);
    grad.addColorStop(0, 'rgba(118, 124, 96, 0.92)');
    grad.addColorStop(0.5, 'rgba(176, 182, 142, 0.95)');
    grad.addColorStop(1, 'rgba(228, 224, 188, 0.90)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - halfBase, 126);
    ctx.quadraticCurveTo(ctrlX - halfBase * 0.45, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + halfBase * 0.45, ctrlY, bx + halfBase, 126);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGrassTuftGeo() {
  // 低矮丰满的高山苔草比例（脚踝~小腿高，自然贴坡，不再像半人高大葱）
  const w = 1.22, h = 0.65;
  const pos = [], uv = [], idx = [];
  for (let p = 0; p < 2; p++) {
    const a = p * (Math.PI / 2) + 0.4;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const b = p * 4;
    pos.push(-dx, 0, -dz, dx, 0, dz, -dx, h, -dz, dx, h, dz);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

export function buildGrass() {
  const rand = seededRand(20240604);
  const geo = makeGrassTuftGeo();
  const grassUniforms = {
    uMap: { value: makeGrassTexture() },
    uTime: { value: 0 },
    uWind: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfff3de) },
    uSunIntensity: { value: 2.4 },
    uHemiSky: { value: new THREE.Color(0x9ac6ff) },
    uHemiGround: { value: new THREE.Color(0x59493a) },
    uHemiIntensity: { value: 1.2 },
    uFogColor: { value: new THREE.Color(0xcbe0f2) },
    uFogDensity: { value: 0.0015 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: grassUniforms,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime;
      uniform float uWind;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vFogDepth;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.55, 0.58, 0.42);
        #endif
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        // 仅叶梢随风摇曳（uv.y² 保证草根牢牢贴地不漂移）
        float tip = uv.y * uv.y;
        float sway = sin(uTime * (2.1 + uWind * 4.2) + worldPos.x * 0.14 + worldPos.z * 0.11);
        float gust = (0.14 + uWind * 0.52) * tip;
        worldPos.x += (sway * 0.65 + 0.35 + uWind * 0.45) * gust;
        worldPos.z += cos(uTime * 1.7 + worldPos.z * 0.13) * 0.35 * gust;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform float uHemiIntensity;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vFogDepth;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.40) discard;
        vec3 base = tex.rgb * vTint;
        // 柔和草叶受光，与草甸地面色调自然衔接（不发黑抢戏）
        float sunLit = max(uSunDir.y, 0.0) * (0.48 + 0.52 * vUv.y);
        vec3 light = uSunColor * (uSunIntensity * 0.38 * sunLit)
                   + mix(uHemiGround, uHemiSky, 0.55 + 0.40 * vUv.y) * (uHemiIntensity * 0.88);
        vec3 col = base * light * mix(.52,.93,smoothstep(.03,.5,uSunDir.y));
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const N = 44000;
  const inst = new THREE.InstancedMesh(geo, mat, N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const c = new THREE.Color();
  let placed = 0;
  for (let tries = 0; tries < 101000 && placed < N; tries++) {
    const p = ROUTE_SAMPLES[Math.floor(rand() * ROUTE_SAMPLES.length)];
    // 紧贴路线两侧与周边草甸成簇分布
    const spread = rand() < 0.82 ? 21 : 150;
    const x = p[0] + (rand() - 0.5) * spread, z = p[2] + (rand() - 0.5) * spread;
    const y = groundY(x, z);
    const alt = y * ALT_SCALE + 2000;
    if (alt < 2080 || alt > 3440) continue;
    // 避开整个土石山路踩踏带（草丛自然簇生于路沿两侧）
    if (routeDistance(x, z) < 1.35) continue;
    const e2 = 5;
    const slope = Math.hypot(heightAt(x + e2, z) - heightAt(x - e2, z), heightAt(x, z + e2) - heightAt(x, z - e2)) / (4 * e2);
    if (slope > 0.58) continue;
    if (fbm(x * 0.015 + 7, z * 0.015 + 2, 2) < -0.22) continue;
    // Draw rand() before localized zone checks so the rest of the map keeps an identical grass RNG stream
    const gRy = rand() * Math.PI * 2;
    const sc = (.51 + rand() * .93)*(1-.47*smoothstep(3150,3440,alt));
    const syMul = 0.75 + rand() * 0.45;
    const gold = smoothstep(2450, 3080, alt);
    const hue = 0.14 - gold * 0.034 + (rand() - 0.5) * 0.06;
    const lit = 0.288 + rand() * 0.196;
    const gNoise = vnoise(x * 0.08 + 1.7, z * 0.08 + 4.3);
    if (alt > 2960 && Math.hypot(x - byId.pyramid.x, z - byId.pyramid.z) < 128 && (z > byId.pyramid.z - 6 ? gNoise < 0.88 : gNoise < 0.64)) continue;
    if (alt > 3150 && x > byId.scree.x - 88 && Math.hypot(x - (byId.scree.x + 11), z - (byId.scree.z + 7)) < 140 && screeBandVal(x, z) > -0.05 && gNoise < 0.82) continue;
    if (alt > 3120 && x > byId.plane.x + 20 && x < byId.plane.x + 360 && z > byId.plane.z + 45 && z < byId.plane.z + 320 && gNoise < 0.68) continue;
    e.set(0, gRy, 0);
    q.setFromEuler(e);
    v.set(x, y - 0.06, z);
    s.set(sc, sc * syMul, sc);
    m.compose(v, q, s);
    // 将草根投到局部切平面，陡坡两侧也能扎进地面。
    const gx = groundY(x+.5,z) - groundY(x-.5,z);
    const gz = groundY(x,z+.5) - groundY(x,z-.5);
    const a = m.elements;
    a[1] = gx*a[0] + gz*a[2];
    a[9] = gx*a[8] + gz*a[10];
    inst.setMatrixAt(placed, m);
    // 海拔越高越偏秋黄枯草，低谷偏柔绿高山草甸，与地形色带融为一体
    inst.setColorAt(placed, c.setHSL(hue, 0.42 - gold * 0.08, lit));
    placed++;
  }
  inst.count = placed;
  return { mesh: detailCells(inst), uniforms: grassUniforms };
}
// Low juniper, fallen wood and scattered larch leaves, batched by area.
export function groundCover(){
 const rand=seededRand(46191);
 const group=new THREE.Group();
 const shrub=[],timber=[],litter=[];
 const prop=new THREE.Object3D(),c=new THREE.Color();
 const put=(list,x,y,z,w,h,d,rx,ry,rz,color)=>{
   prop.position.set(x,y,z);prop.rotation.set(rx,ry,rz,'YXZ');prop.scale.set(w,h,d);
   prop.updateMatrix();list.push([prop.matrix.clone(),color.clone()]);
 };
 for(let i=0;i<4900;i++){
   const p=ROUTE_SAMPLES[Math.floor(rand()*ROUTE_SAMPLES.length)];
   const x=p[0]+(rand()-.5)*47,z=p[2]+(rand()-.5)*47;
   const y=groundY(x,z),alt=y*ALT_SCALE+2000,r=routeDistance(x,z);
   if(alt>3440||r<2.6||clearing(x,z)||fbm(x*.06,z*.06,2)<-.23)continue;
   if(alt<2920&&r>4&&rand()<.15){
     const a=rand()*Math.PI,l=1.5+rand()*2.3,dx=Math.sin(a)*l*.5,dz=Math.cos(a)*l*.5;
     const h=groundY(x+dx,z+dz),b=groundY(x-dx,z-dz);
     if(Math.abs(h-b)>l*.52 || Math.abs((h+b)/2-y)>.25)continue;
     const w=.105+.106*rand();
     put(timber,x,(h+b)*.5+w*.44,z,w,Math.hypot(l,h-b),w,Math.PI/2-Math.atan2(h-b,l),a,0,c.setHSL(.074,.32,.087+rand()*.038));
   }else{
     const gold=rand()<.13+(alt>2840?.15:0),s=.31+rand()*.64;
     const suppressShrub=(alt>2965 && Math.hypot(x-byId.pyramid.x,z-byId.pyramid.z)<125)
       || (alt>3160 && x>byId.scree.x-84 && Math.hypot(x-(byId.scree.x+11),z-(byId.scree.z+7))<135 && screeBandVal(x,z)>0.08);
     for(let k=0;k<3;k++){
       const xx=x+(rand()-.5)*1.47,zz=z+(rand()-.5)*1.47;
       const h=s*(.46+rand()*.43)*(1-.33*smoothstep(3060,3400,alt));
       const ry=rand()*6.28, hue=gold?.079+rand()*.03:.218+rand()*.079, lit=(gold?.22:.105)+rand()*.071;
       if(!suppressShrub) put(shrub,xx,groundY(xx,zz)-.11,zz,s*1.24,h,s,0,ry,0,c.setHSL(hue,gold?.74:.31,lit));
     }
   }
 }
 for(let i=0;i<1750;i++){
   const d=rand()*(ROUTE_LENGTH-2),a=routePointByDist(d),b=routePointByDist(d+1);
   if(a.y>131||Math.abs(d-byId.brook.s)<11)continue;
   const offset=(rand()-.5)*6;
   for(let j=0;j<11;j++){
     const x=a.x+(b.z-a.z)*offset+rand()-.5,z=a.z-(b.x-a.x)*offset+rand()-.5;
     const y=groundY(x,z);
     const gx=(groundY(x+.12,z)-groundY(x-.12,z))/.24;
     const gz=(groundY(x,z+.12)-groundY(x,z-.12))/.24;
     const angle=rand()*6.283;
     const h=.043+rand()*.091;
     put(litter,x,y+.014,z,h*.41,.01,h,-Math.atan(Math.sin(angle)*gx+Math.cos(angle)*gz),angle,Math.atan(Math.cos(angle)*gx-Math.sin(angle)*gz),c.setHSL(.065+.056*rand(),.52,.12+rand()*.27));
   }
 }
 // Low juniper follows the edge of exposed scree on the high traverses.
 const scrub=seededRand(604), wind=branches.find(b=>b.id==='wind');
 for(const [a,b,line] of [[byScenicId.wheat.s-55,byId.buckwheat.s+52,ROUTE_SAMPLES],
    [byScenicId.rib1.s-52,byScenicId.rib3.s+38,ROUTE_SAMPLES],
    [wind.start+90,wind.end-120,wind.line]]){
   for(let s=a;s<b;s+=.35){
     const t=routePointByDist(s,line),v=routePointByDist(s+1,line);
     const gap=(scrub()<.5?-1:1)*(1.35+scrub()**2*10);
     const x=t.x-(v.z-t.z)*gap,z=t.z+(v.x-t.x)*gap;
     if(routeDistance(x,z)<1.2||vnoise(x*.23,z*.23)<.4)continue;
     for(let i=0;i<5;i++){
       const xx=x+scrub()-.5,zz=z+scrub()-.5,w=.16+scrub()*.39;
       put(shrub,xx,groundY(xx,zz)-.04,zz,w,.074+w*.19,w,0,scrub()*6.28,0,c.setHSL(.22+scrub()*.045,.42,.09+scrub()*.08));
     }
   }
 }
 // Roam adds clusters on the slopes visible below the trail, including
 // branch lines. Separate cells keep the two survival modes unchanged.
 const heath=[], groves=[], heathRand=seededRand(80371);
 for(const line of trails) {
   const end=line.at(-1)[3];
   for(let d=line[0][3];d<end-1;d+=1.4) {
     const a=routePointByDist(d,line),b=routePointByDist(d+1,line);
     const offset=(heathRand()<.5?-1:1)*(3+heathRand()**2*77);
     const x=a.x-(b.z-a.z)*offset,z=a.z+(b.x-a.x)*offset;
     const y=groundY(x,z),alt=y*ALT_SCALE+2000;
     if(alt<2100 || alt>3530 || clearing(x,z) || routeDistance(x,z)<3.5 ||
        lakeShoreDistance(x,z)<1 || vnoise(x*.094,z*.094)<.36)continue;
     const grade=Math.hypot(groundY(x+1,z)-y,groundY(x,z+1)-y);
     if(grade>.77)continue;
     const size=1.3-.93*smoothstep(2720,3530,alt);
     const gold=heathRand()<.18;
     for(let j=0;j<7;j++){
       const xx=x+(heathRand()-.5)*4,zz=z+(heathRand()-.5)*4;
       const w=size*(.45+heathRand()*.9);
       put(heath,xx,groundY(xx,zz)-w*.12,zz,w,.46*w,w,0,heathRand()*6.28,0,
         c.setHSL(gold ? .098 : .21+heathRand()*.075,.46,(gold ? .19 : .076)+heathRand()*.092));
     }
   }
 }
 // Distant crowns share a batch per hillside, without trunks or shadows.
 // Scatter down the flanks rather than adding trees along the open skyline.
 const woodRand=seededRand(80372);
 for(const line of trails) {
   for(let d=line[0][3];d<line.at(-1)[3]-1;d+=2.25) {
     const a=routePointByDist(d,line),b=routePointByDist(d+1,line);
     const side=(woodRand()<.5?-1:1)*(50+woodRand()*310);
     const x=a.x-(b.z-a.z)*side,z=a.z+(b.x-a.x)*side;
     if(Math.abs(x)>WORLD_W/2-55 || Math.abs(z)>WORLD_D/2-55 ||
        groundY(x,z)>159 || routeDistance(x,z)<46)continue;
     const gold=woodRand()<.26;
     for(let i=0;i<25;i++) {
       const xx=x+(woodRand()-.5)*58,zz=z+(woodRand()-.5)*35;
       const y=groundY(xx,zz),alt=y*ALT_SCALE+2000;
       if(alt>3040+165*fbm(xx*.025,zz*.025,2) || clearing(xx,zz) ||
          Math.hypot(groundY(xx+2,zz)-y,groundY(xx,zz+2)-y)>1.48)continue;
       const size=(.57+woodRand()*.53)*(1-.4*smoothstep(2770,3200,alt));
       const amber=gold && alt>2560;
       put(groves,xx,y-.47*size,zz,size,size,size,0,woodRand()*6.28,0,
         c.setHSL(amber ? .085 : .315,amber ? .59 : .34,(amber ? .21 : .083)+woodRand()*.085));
     }
   }
 }
 const foliageMat=new THREE.MeshStandardMaterial({map:makePineFoliageTexture(),alphaTest:.33,side:THREE.DoubleSide,roughness:1});
 foliageMat.onBeforeCompile=canopyLight;
 for(const [list,geo,mat,range] of [
   [groves,makeCrossedFoliageGeo(5.1,7.9,0),foliageMat,600],
   [heath,makeCrossedFoliageGeo(2,1.75,0),foliageMat,170],
   [shrub,makeCrossedFoliageGeo(2,1.75,0),foliageMat,95],
   [timber,new THREE.CylinderGeometry(.78,1,1,7),new THREE.MeshStandardMaterial({roughness:1}),110],
   [litter,new THREE.OctahedronGeometry(1),new THREE.MeshStandardMaterial({roughness:1}),30]]){
   const batch=new THREE.InstancedMesh(geo,mat,list.length);
   list.forEach(([m,t],i)=>{batch.setMatrixAt(i,m);batch.setColorAt(i,t)});
   batch.castShadow=list!==litter && list!==groves;batch.receiveShadow=true;
   const cells=detailCells(batch,list===groves ? 290 : 75);
   for(const mesh of cells.children) {
     mesh.userData.range=range;
     mesh.userData.roamOnly=list===heath || list===groves;
   }
   group.add(...cells.children.slice());
 }
 return group;
}
