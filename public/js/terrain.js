import * as THREE from 'three';
import { weatherSurface, foothillsGrid } from './alpine.js';
import { landscape } from './tiles.js';
import { talusMap } from './talus.js';
import { groundY } from './relief.js';
import { FIELD, BRIDGE, bridgeUV, LAKE_CENTER, LAKE_WATER_Y, heightAt, lakeShoreDistance, buildWorldNormalMap } from '/shared/height.js';
import { HAZARD_REGIONS } from '/shared/sites.js';
import { inHazard } from '/shared/hazard-shape.js';
import { ALT_SCALE, ROUTE_SAMPLES, WORLD_W, WORLD_D, byId, byScenicId, branches, trails, ROUTE_LENGTH, headingAt, routePointByDist } from '/shared/mountain.js';
import { bed, ledge, seededRand, stone, groundLight, summitFissures, gravel, rockColor } from './landform.js';
import { biomes, coverUV, coverAt, routeDistance, reserved, footprint, shadeOrigin, contactMap, focusShadows } from './habitat.js';
export { seededRand } from './landform.js';
export { buildWaypoints } from './landmarks.js';
export { buildRocks } from './bedrock.js';
export { buildTrees, groundCover } from './woodland.js';

const smoothstep = (a,b,x) => THREE.MathUtils.smoothstep(x,a,b);
// Align the tread with the local shadows. An integer number of texels per
// scene unit keeps the narrow edges stationary when the grid shifts.
const pathScale = 12, pathSize = shadeOrigin.z * pathScale;
const tread = new Uint8Array(pathSize * pathSize);
const path = new THREE.DataTexture(tread, pathSize, pathSize, THREE.RedFormat);
path.magFilter = THREE.LinearFilter;
path.minFilter = THREE.LinearMipmapLinearFilter;
path.generateMipmaps = true;

function treadAt(x, z) {
  const u = Math.floor((x-shadeOrigin.x)*pathScale);
  const v = Math.floor((z-shadeOrigin.y)*pathScale);
  if (u < 0 || v < 0 || u >= pathSize || v >= pathSize) return 0;
  return tread[v*pathSize+u]/255;
}

function stoneCluster(x, z) {
  return .16*Math.sin(2.5*x+.6*z)+.13*Math.sin(3*z-1.53*x);
}

// Sample the same tread and ground cover as the near-field grass and loose chips.
const rockLanes = HAZARD_REGIONS.filter(region => region.kind === 'rockfall');
export function slipSurfaceAt(feet, trail, ground, ice) {
  const { x, y, z } = feet;
  if (ice) return 'ice';
  if (ground?.snow >= .25) return 'snow';
  if (ground?.ice >= .12) return 'ice';
  if (lakeShoreDistance(x,z) < .3) return null;
  const { u, v } = bridgeUV(x,z);
  if (Math.abs(u) < BRIDGE.width/2 && Math.abs(v) < BRIDGE.length/2) return 'wood';
  if (y > groundY(x,z) + .04) return 'rock';
  if (reserved(x,z,0,true)) return 'dirt';
  if (rockLanes.some(lane => inHazard(lane, feet))) return 'gravel';
  if (trail?.branchId === 'wind' && trail.dist < .4) return 'gravel';
  if (treadAt(x,z) > .36) return 'dirt';
  const { rock, trees } = coverAt(x,z,y);
  if (rock >= .49 && rock + stoneCluster(x,z) - .09 > .5) return 'gravel';
  return trees > .5 ? 'dirt' : 'grass';
}

// Long stretches of bare rock carry no dirt. In open grass, remnants of
// tread follow the same bends on every visit, regardless of the weather.
function trailWear(s, trees, rock, mode) {
  if (mode === 'roam' || s < 45 || s > byId.fields.s - 42) return 1;
  const patches = .5 + .25*Math.sin(s*.143) + .16*Math.sin(s*.347) + .09*Math.sin(s*1.03);
  const wear = patches + .5*trees - .46*rock - (mode === 'extreme' ? .13 : 0);
  return smoothstep(.33,.77,wear) * (1-smoothstep(.5,.76,rock));
}

function paintTrail(a, b, mode) {
  const [x,y,z,s] = a, [bx,by,bz,end] = b;
  const {x: left, y: top} = shadeOrigin;
  const x0 = Math.max(0, Math.floor((Math.min(x,bx)-left-.4)*pathScale));
  const x1 = Math.min(pathSize, Math.ceil((Math.max(x,bx)-left+.4)*pathScale));
  const z0 = Math.max(0, Math.floor((Math.min(z,bz)-top-.4)*pathScale));
  const z1 = Math.min(pathSize, Math.ceil((Math.max(z,bz)-top+.4)*pathScale));
  if (x0 >= x1 || z0 >= z1) return;
  const startCover = coverAt(x,z,y), endCover = coverAt(bx,bz,by);
  const dx = bx-x, dz = bz-z, lengthSq = dx*dx + dz*dz || 1;
  for (let row = z0; row < z1; row++) {
    const v = top + (row+.5)/pathScale - z;
    for (let col = x0; col < x1; col++) {
      const u = left + (col+.5)/pathScale - x;
      const t = THREE.MathUtils.clamp((u*dx + v*dz)/lengthSq, 0, 1);
      const distance = Math.hypot(u-dx*t, v-dz*t);
      if (distance >= .4) continue;
      const along = THREE.MathUtils.lerp(s,end,t);
      const trees = THREE.MathUtils.lerp(startCover.trees,endCover.trees,t);
      const rock = THREE.MathUtils.lerp(startCover.rock,endCover.rock,t);
      const wear = trailWear(along,trees,rock,mode);
      const radius = (mode === 'roam' ? .34 : .13 + .12*wear) + .033*Math.sin(along*2.63);
      const index = row*pathSize + col;
      tread[index] = Math.max(tread[index], 255*wear*(1-smoothstep(.035,radius,distance)));
    }
  }
}

let pathMode;
function focusGround(feet, mode) {
  const {x,y} = shadeOrigin;
  focusShadows(feet);
  if (x === shadeOrigin.x && y === shadeOrigin.y && mode === pathMode) return;
  pathMode = mode;
  tread.fill(0);
  for (const line of trails) {
    for (let i=1; i<line.length; i++) paintTrail(line[i-1],line[i],mode);
  }
  path.needsUpdate = true;
}

export function setStoneImage(image) {
  stone.image = image;
  stone.needsUpdate = true;
}

function mountainMaterial() {
  const normals = buildWorldNormalMap();
  const { w, h, across, along } = foothillsGrid;
  const maxX = WORLD_W*(w-1)/(2*across), maxZ = WORLD_D*(h-1)/(2*along);
  const wheat = byScenicId.wheat, wheatAngle = headingAt(wheat.s);
  const hollow = byId.hollow, hollowAngle = headingAt(hollow.s);
  const normalMap = new THREE.DataTexture(normals.data, normals.width, normals.height, THREE.RGBAFormat);
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({roughness:.97});
  mat.userData.feet = new THREE.Vector3();
  mat.userData.soles = [new THREE.Vector3(), new THREE.Vector3()];
  const talus = talusMap();
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      uShadeOrigin: {value:shadeOrigin}, uContact:{value:contactMap},
      uSoles: {value:mat.userData.soles},
      uLand: {value:biomes}, uCoverRect: {value:coverUV}, uStone: {value:stone},
      uPath: {value:path}, uNormals: {value:normalMap}, uTalus:{value:talus}, uFeet: {value:mat.userData.feet},
    });
    shader.vertexShader = 'varying vec3 faceNormal;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n faceNormal=normal;');
    shader.fragmentShader = summitFissures + `
      varying vec3 faceNormal;
      uniform sampler2D uStone, uNormals, uLand, uPath, uTalus;
      uniform sampler2D uContact;
      uniform vec3 uFeet, uShadeOrigin;
      uniform vec3 uSoles[2];
      float bootShade(vec3 offset) {
        offset.y *= 2.;
        return exp(-dot(offset, offset) * 830.);
      }
      uniform vec4 uCoverRect;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 p = vAlpine;
      vec2 xz = p.xz;
      float range = distance(cameraPosition,p);
      vec2 contactUV = (xz-uShadeOrigin.xy)/uShadeOrigin.z;
      vec2 surveyUV = xz/vec2(${WORLD_W.toFixed(5)},${WORLD_D.toFixed(5)})+.5;
      vec4 survey = texture2D(uNormals,(surveyUV*vec2(2048.,1024.)+.5)/vec2(2049.,1025.));
      vec3 dem = normalize(vec3(survey.r*2.-1.,max(survey.b,.01),survey.g*2.-1.));
      vec2 edge = min(surveyUV,1.-surveyUV);
      float surveyed = smoothstep(.0,.012,min(edge.x,edge.y));
      vec3 face = normalize(mix(faceNormal,dem,.61*surveyed*smoothstep(25.,151.,range)));
      float slope = 1.-face.y;
      vec4 sampleCover = texture2D(uLand,(xz-uCoverRect.xy)/uCoverRect.zw);
      vec4 satellite = coverAt(p)*surveyed;
      vec4 horizon = reliefAt(p)*surveyed;
      vec4 hill = texture2D(uField,xz*.00217);
      vec2 wind = mat2(.82,-.57,.57,.82)*xz;
      vec4 sward = texture2D(uField,wind*.0172 + .14*hill.rg);
      vec2 cut = vec2(.65*xz.x-.76*xz.y,.76*xz.x+.65*xz.y);
      vec4 swale = texture2D(uField,cut*vec2(.0035,.016) + .24*hill.rg + .031*sward.gr);
      float subalpine = smoothstep(118.,175.,p.y + 18.*(hill.g-.5) - face.z*11.);
      float wood = mix((1.-subalpine)*.93,satellite.g,satellite.a*.42);
      float bare = mix(.053+.28*subalpine,satellite.r,satellite.a*.42);
      float bias = sampleCover.a;
      wood = mix(wood,sampleCover.g,bias);
      bare = mix(bare,sampleCover.r,bias);
      float desiccation = mix(.25,sampleCover.b,bias);
      float band = smoothstep(.37,.76,swale.g+.46*(sward.r-.55));
      vec2 cobbleUV = wind*.165 + .071*sward.gr;
      vec4 clast = texture2D(uField,cobbleUV);
      vec4 clump = texture2D(uField,cobbleUV*.319);
      float fragments = .44*sward.g+.27*swale.g+.17*clump.r+.12*clast.g;
      vec2 streak = vec2(xz.x-.45*xz.y, p.y-.17*xz.x+.23*xz.y);
      vec4 vein = texture2D(uField,streak*vec2(.039,.011)+.086*sward.gr);
      vec4 fibres = texture2D(uField,wind*vec2(1.13,2.32)+.07*clast.gr,-.58);
      float grain = texture2D(uStone,wind*1.03+.047*fibres.gr).g;
      float grit = texture2D(uStone,wind*.092+.051*clump.rg).g;
      // Rock tongues run down the concave flank. The break in slope and
      // the local strike matter more than elevation alone at the treeline.
      float slab = smoothstep(.145,.39,slope+.091*(band-.54));
      float scarp = smoothstep(.245,.49,slope+.087*(vein.r-.54));
      vec2 toBasin = xz-vec2(${LAKE_CENTER.x}.0,${LAKE_CENTER.z}.0);
      float basinR = length(toBasin);
      float moraine = (1.-smoothstep(50.,94.,basinR))*smoothstep(23.,33.,basinR);
      float tundra = moraine*smoothstep(.21,.62,.49- .017*toBasin.y + .48*(sward.r-.54));
      float heath = (1.-smoothstep(43.,89.,basinR))*smoothstep(19.,30.,basinR)
        *smoothstep(.16,.5,swale.g-.25*vein.r)* (1.-smoothstep(.13,.28,slope));
      bare -= .51*tundra+.24*heath;
      desiccation = max(desiccation,max(heath,tundra));
      wood *= 1.-.8*max(heath,tundra);
      // Bronze grass reappears between the granite tongues on the summit.
      vec2 summitOffset = xz - vec2(${byId.summit.x}.0,${byId.summit.z}.0);
      float crest = 1.-smoothstep(34.,102.,length(summitOffset));
      bare -= crest*(.32+1.12*(sward.r-.56));
      float shoulder = 0.;
      vec2 summit = xz - vec2(-41.,1110.);
      if (dot(summit,summit)<840.) {
        float u = dot(summit,vec2(.796,-.605));
        float v = dot(summit,vec2(.605,.796));
        // Low turf follows the right shoulder halfway up the crest in 37.
        shoulder = (1.-smoothstep(-2.4,.3,u+.35*v+2.1*(clump.r-.55)))
          *(1.-smoothstep(182.1,187.5,p.y))*(1.-smoothstep(13.,27.,length(summit)));
        bare += .33*(1.-smoothstep(3.8,9.,length(summit)));
      }
      // Pale ribbons of talus beside the narrow spine of 麦秸岭, visible
      // in both oblique and head-on views of the saddle (04, 04:48).
      vec2 blade = xz - vec2(${wheat.x},${wheat.z});
      float rockfall = 0.;
      if (dot(blade,blade)<38100.) {
        vec2 uv = mat2(${Math.cos(wheatAngle)},${Math.sin(wheatAngle)},
          ${-Math.sin(wheatAngle)},${Math.cos(wheatAngle)}) * blade;
        float channel = abs(sin((uv.y-.35*uv.x+4.1*(sward.r-.51)+1.8*(clast.g-.52))*.47));
        float trough = (1.-smoothstep(.15,.78,channel))*smoothstep(2.6,11.,-uv.x);
        float lip = smoothstep(-.4,6.6,uv.x)*(1.-smoothstep(10.,33.,uv.x));
        bare += (.32*lip+.41*trough-.081)*(1.-smoothstep(27.,82.,length(blade)));
        // The adjoining high shoulder is one continuous grass ridge. The
        // stone runs fan to the right in the reverse view at 05:09.
        float descent = 9.7-.31*uv.y-uv.x;
        float window = smoothstep(35.,79.,uv.y)*(1.-smoothstep(129.,154.,uv.y));
        window *= smoothstep(-.3,8.3,descent)*(1.-smoothstep(72.,99.,descent));
        float position = uv.y-.68*uv.x+3.7*(sward.r-.51)+2.46*(clump.g-.56)+1.16*(clast.g-.5);
        float line = abs(sin(.241*position+.76*sin(.092*position)));
        float ribbon = 1.-smoothstep(.16,.68,line+.36*(clast.r-.54));
        float crown = smoothstep(130.,154.,position)*(1.-smoothstep(156.,181.,position));
        rockfall = window*(.64*ribbon+.36*crown);
        bare += window*(-.09+.33*crown)+.92*rockfall;
      }
      // Two old avalanche tracks on the back slope of 水窝子. Deep grass
      // fills the gap between them and continues down into the hollow.
      vec2 cirque = xz - vec2(${hollow.x},${hollow.z});
      if (dot(cirque,cirque)<3030.) {
        vec2 uv = mat2(${Math.cos(hollowAngle)},${Math.sin(hollowAngle)},
          ${-Math.sin(hollowAngle)},${Math.cos(hollowAngle)}) * cirque;
        float across = uv.x-1.59*sin(.31*uv.y) + 3.2*(clump.g-.5);
        float lobe = abs(abs(across) - (6.2 + .12*uv.y));
        float width = max(1.,.26*uv.y) * (across<0. ? 1.08 : .76);
        float apron = smoothstep(10.,22.,uv.y)*(1.-smoothstep(31.,46.,uv.y));
        bare += .62*apron*(1.-smoothstep(.63*width,1.46*width,lobe));
      }
      // On the successive steps of 九重石海 the finer stone flows slide
      // around long, tapering islands of turf (especially below the crest).
      vec2 seaOffset = xz - vec2(${byId.scree.x},${byId.scree.z});
      if (dot(seaOffset,seaOffset)<10100.) {
        vec2 alongSea = mat2(.82,.57,-.57,.82)*seaOffset;
        float tongue = abs(sin(.28*alongSea.x+.073*alongSea.y+4.36*(hill.g-.53)+2.1*(clump.r-.51)));
        float ledge = smoothstep(.41,.68,swale.g+.46*(fibres.g-.54)+.21*cos(.31*alongSea.y));
        bare -= .67*(1.-smoothstep(.08,.41,tongue))*ledge*(1.-smoothstep(48.,97.,length(seaOffset)));
      }
      float soil = bare + 1.34*(fragments-.562) + .41*(vein.g-.57) + slab*(.19+.31*band);
      float barePatches = smoothstep(.382,.685,soil + .48*(grit-.33) + .146*(clast.a-.51)-.39*shoulder);
      float granite = max(scarp*(1.-.86*shoulder),barePatches);
      float shade = smoothstep(.19,.75,wood+.82*(sward.r-.55)+.34*(clump.g-.54))*(1.-slab);
      float forest = smoothstep(.33,.73,sward.r*.42+hill.g*.31+clump.r*.27);
      vec3 grove = mix(vec3(.012,.029,.019),vec3(.073,.127,.043),forest);
      float moss = smoothstep(.417,.68,.37*hill.g+.23*sward.r+.27*clump.g+.13*vein.r);
      vec3 turf = mix(vec3(.039,.074,.016),vec3(.172,.226,.056),moss);
      vec3 rust = mix(vec3(.097,.049,.021),vec3(.32,.199,.077),.62*moss+.38*clast.r);
      float dry = smoothstep(.21,.89,desiccation+.46*(swale.r-.57)+.47*(clump.g-.54));
      vec3 grass = mix(mix(turf,rust,dry),grove,shade);
      grass = mix(grass,rust*(1.07+.39*clast.g),max(heath,tundra));
      float tufts = .39*clast.g + .34*clump.r + .27*fibres.r;
      grass *= clamp(.36+1.27*(tufts-.17)+.56*(grit-.31)+.69*(grain-.24),.29,1.83);
      grass *= mix(.73,1.23,smoothstep(.34,.74,clast.r+fibres.g*.27-.15));
      grass *= 1.-.16*shade*(1.-smoothstep(.06,.36,clump.b));
      // The same stone grain continues across the solid outcrops. Warp
      // bands of joints, with sparse cross-cuts on the exposed part only.
      vec3 power = face*face;
      power *= power;
      power /= max(.0001,power.x+power.y+power.z);
      vec3 rockUV = vec3(p.x+.38*p.z,p.y-.39*p.x+.24*p.z,p.z-.39*p.x);
      vec4 plates = texture2D(uField,rockUV.xz*vec2(.061,.137)+.131*clump.rg);
      float fleck = texture2D(uStone,rockUV.xz*.087+.057*clump.gr).g;
      if (uDetail>.5) {
        vec2 cutX = rockUV.zy, cutZ = rockUV.xy;
        plates = plates*power.y + texture2D(uField,cutZ*vec2(.036,.119)+.096*clast.rg)*power.z
          + texture2D(uField,cutX*vec2(.046,.107)+.098*clast.rg)*power.x;
        fleck = fleck*power.y + texture2D(uStone,cutZ*.143).g*power.z + texture2D(uStone,cutX*.151).g*power.x;
      }
      float fissure = (1.-smoothstep(.006,.136,plates.b+.18*(grit-.41)))*smoothstep(.39,.62,clump.r);
      float shadow = smoothstep(.07,.54,.63*grit+.27*fleck+.1*grain);
      float tone = clamp(.34*vein.r + .37*plates.r + .16*clump.r + .52*fleck-.09,0.,1.);
      vec3 shale = mix(vec3(.063,.058,.05),vec3(.449,.427,.385),tone);
      shale *= (.39+.79*fleck+.83*grain+.27*grit)*(.53+.64*shadow)*(1.-.36*fissure);
      shale *= (1.-.22*scarp)*(.72+.35*clast.r+.13*band);
      // On the talus, fallen blocks lie over finer splinters. Vary deposit
      // size across each fan. Use the same relief for light and colour.
      vec2 fan = mat2(.67,-.74,.74,.67)*xz;
      vec4 coarse = texture2D(uTalus,fan*.0406+.041*sward.rg);
      vec4 chips = texture2D(uTalus,wind*.176+.019*clump.gr);
      vec4 debris = mix(chips,coarse,smoothstep(.29,.78,swale.r + .31*(clump.g-.54)));
      float scree = smoothstep(.22,.65,soil+.36*(clast.r-.54))*(1.-.62*scarp);
      float lightness = (.35+.74*debris.g)*(.59+.83*debris.b+.19*debris.a);
      shale *= mix(1.,lightness,scree)*(1.-.15*crest-.08*moraine);
      float debrisRelief = mix(.029*chips.r,.091*debris.r,scree);
      shale *= 1.+1.56*rockfall;
      shale = weatheredFace(shale, p, slope);
      vec3 base = mix(grass,shale,granite*(1.-.67*heath));
      // 17, 22. Pockets of dry turf and broken paving between the walls.
      // The old temple floors have less open soil than the approach track.
      if (dot(summitOffset,summitOffset)<1120.) {
        vec2 court = summitLocal(p);
        float cap = (1.-smoothstep(3.2,8.8,abs(court.x))) * smoothstep(-18.,-14.,court.y)
          * (1.-smoothstep(9.,17.,court.y)) * (1.-smoothstep(.29,.59,slope));
        vec4 dust = texture2D(uTalus,fan*.534+.013*clump.gr);
        float chip = smoothstep(.132,.351,chips.r+.19*(fibres.r-.54));
        float tuft = smoothstep(.448,.637,.62*clast.r+.29*clump.r+.19*fibres.g);
        vec3 sod = mix(vec3(.041,.034,.018),vec3(.23,.17,.074),tuft)*(.19+1.06*fibres.r+.33*grain);
        vec3 gritColor = vec3(.221,.192,.154)*(.37+.46*chips.b+.72*grain+.48*grit);
        vec3 fill = mix(sod,gritColor,chip*.94)*(.21+.85*chips.g)*(.37+.72*dust.g+.28*dust.r);
        base = mix(base,fill,cap*.96);
        // Lift the edges of the flakes underfoot, fading to the ordinary
        // mountain normals as the chips approach pixel size.
        float micro = (.018*chips.r+.008*dust.r)*(1.-smoothstep(4.,16.,range));
        vec3 sx = dFdx(p), sy = dFdy(p);
        vec3 a = cross(sy,face), b = cross(face,sx);
        float det = dot(sx,a);
        vec3 grad = sign(det)*(dFdx(micro)*a+dFdy(micro)*b)/max(abs(det),1.e-8);
        face = normalize(face - grad*cap);
      }
      if (basinR<80.) {
        float talus = 1.-smoothstep(18.,25.,abs(toBasin.y+9.));
        float bankCover = (1.-smoothstep(25.,36.,abs(toBasin.x)))*talus;
        base *= 1.+.29*bankCover;
        float altitude = abs(p.y-${LAKE_WATER_Y});
        float beach = (1.-smoothstep(.36,1.67,altitude))*(1.-smoothstep(26.,43.,length(toBasin)));
        float gravel = .62*clast.r+.38*clump.g;
        vec3 sand = mix(vec3(.145,.098,.054),vec3(.606,.49,.357),gravel)*(.37+1.33*grain+.63*grit);
        sand = mix(sand,shale*1.45,smoothstep(.34,.67,clump.g+.37*(grit-.38)));
        float darkShore = 1.-smoothstep(.085,.241+.29*clast.g,altitude);
        sand *= 1.-darkShore*.49;
        // A light fan of granite descends from the steep face. Darker
        // wet gravel marks the water edge, with sedge on the low sill.
        float stripes = abs(sin(.49*(toBasin.x-.51*toBasin.y)+1.48*sward.g+.91*clump.r));
        float head = smoothstep(12.,28.,toBasin.y)*(1.-smoothstep(37.,66.,toBasin.y));
        float chute = (1.-smoothstep(.26,.82,stripes))*(1.-smoothstep(18.,49.,abs(toBasin.x)));
        // Clusters of light spalls streak the russet fell above the huts.
        // Fan them out on the apron beneath a dark triangle of intact rock.
        float slopeRun = toBasin.x-.35*toBasin.y+1.62*(sward.g-.51)+.79*(clump.g-.56);
        float channel = abs(sin(.18*slopeRun+.59*sin(.46*slopeRun)));
        float fanWidth = .13+.213*smoothstep(5.,26.,toBasin.y)+.14*(fibres.g-.52);
        float gullies = 1.-smoothstep(fanWidth,fanWidth+.23,channel+.13*(clast.g-.5));
        float spills = head*(1.-smoothstep(23.,47.,abs(toBasin.x)));
        float streaks = max(.41*chute*head,gullies*spills);
        float glow = smoothstep(.21,.73,plates.g+.24*(coarse.g-.5));
        vec3 quartz = vec3(.47,.447,.40)*(.43+.56*grain+.63*grit+.28*glow);
        vec3 sedge = vec3(.269,.155,.081)*(.52+.71*fibres.g+.46*clast.g);
        base = mix(base,sedge,spills*.39*(1.-scarp));
        base = mix(base,mix(quartz,shale*1.87,.33),streaks*.96);
        float sandFan = (1.-smoothstep(6.8,12.8,altitude))*smoothstep(-12.,5.,toBasin.x);
        sand *= 1.33+.58*sandFan;
        base = mix(base,sand*(.42+.74*chips.g)*(.76+.48*chips.b),beach);
      }
      // Thin, wet gravel near the main current. The lower gravel bars
      // pick up a dark mossy tint as they feather into the forest soil.
      vec2 crossing = xz-vec2(${BRIDGE.x},${BRIDGE.z});
      if (dot(crossing,crossing)<350.) {
        vec2 ravine = mat2(${Math.cos(BRIDGE.angle)},${Math.sin(BRIDGE.angle)},
          ${-Math.sin(BRIDGE.angle)},${Math.cos(BRIDGE.angle)})*crossing;
        float along = ravine.x;
        float center = .053*along+.78*sin(.276*along)+.21*sin(.63*along+.14);
        float width = abs(ravine.y-center);
        float banks = (1.-smoothstep(1.7,4.3,width+1.61*(clump.g-.53)))*(1.-smoothstep(14.,17.6,abs(along)));
        float wet = 1.-smoothstep(1.13,2.36,width+.48*(clast.r-.56));
        vec3 soil = shale*(.47+chips.g*.61)*mix(vec3(.76,.8,.67),vec3(.31,.42,.42),wet);
        base = mix(base,soil,banks);
        granite = max(granite,banks);
      }
      // Only actual terrace treads carry furrows and crops.
      vec2 valley = xz-vec2(${byId.fields.x},${byId.fields.z});
      float farm = 1.-smoothstep(23.,43.,length(valley));
      if (dot(valley,valley)<2450.){
        vec2 field = mat2(${FIELD.c},${FIELD.s},${-FIELD.s},${FIELD.c})*valley;
        float level = (p.y-(field.x>0.? ${FIELD.base(1)} : ${FIELD.base(-1)}))/${FIELD.rise};
        float plot = (1.-smoothstep(.01,.041,abs(level-floor(level+.5)))) *
          smoothstep(6.8,7.8,abs(field.x)) * (1.-smoothstep(32.,36.,abs(field.x))) *
          smoothstep(-16.,-14.,field.y)*(1.-smoothstep(21.,24.,field.y));
        float stepEdge = 7.6+sign(field.x)*(.082*field.y+1.26*sin(.163*field.y-.83))+.004*field.y*field.y;
        float row = floor(level+.5);
        float line = abs(field.x)-stepEdge-${FIELD.width}*row;
        float strips = cos((line-.37)*14.1196);
        float split = 2.7+6.31*sin(row*1.74+sign(field.x));
        float divider = 1.-smoothstep(.32,.61,abs(field.y-split));
        float type = mod(row+step(0.,field.x)+step(split,field.y)*2.,3.);
        vec3 grainField = mix(vec3(.079,.143,.029),vec3(.364,.243,.063),1.-abs(1.-type));
        float crop = smoothstep(-.081,.21,line)*(1.-smoothstep(3.17,3.43,line))*(1.-divider);
        vec3 furrow = mix(vec3(.137,.084,.037),grainField,.84*crop);
        vec3 levee = mix(vec3(.071,.094,.027),vec3(.172,.26,.04),.61*clump.g+.28*sward.r)*(.65+grain+grit*.41);
        base = mix(base,levee,farm*.82*(1.-smoothstep(34.,40.,abs(field.x))));
        base = mix(base,furrow*(.75+.28*strips+.34*clast.g+.21*grain),plot);
      }
      vec2 lane = xz-vec2(${byId.village.x},${byId.village.z});
      float street = (1.-smoothstep(1.27,1.49,abs(lane.x)+.07*clast.g)) * (1.-smoothstep(29.,42.,abs(lane.y)));
      vec2 yard = xz-vec2(${byId.exit.x},${byId.exit.z});
      float square = 1.-smoothstep(2.31,5.62,length(yard)+.67*(clump.g-.52));
      float groundRange = length(xz-uFeet.xz);
      float localFade = 1.-smoothstep(20.,30.,groundRange);
      float track = texture2D(uPath,contactUV).r * localFade;
      float worn = track*smoothstep(.08,.68,track+.32*(clast.g-.51)+.22*(fibres.g-.5));
      // Keep the nearest footfalls legible longer than the bend ahead.
      float contrast = (1.-.32*uRain)*(1.-.27*uTempest)*(1.-smoothstep(.04,.53,uSnowCover));
      #if defined(USE_FOG) && defined(FOG_EXP2)
        contrast *= 1.-.48*smoothstep(.012,.18,fogDensity);
        contrast *= 1.-smoothstep(.16,.95,groundRange*fogDensity);
      #endif
      float trail = worn*mix(.47*contrast*(1.-.9*granite),.79*(1.-.48*granite),uRoam);
      vec3 dirt = mix(vec3(.102,.068,.032),vec3(.36,.25,.136),.3*clast.r+.7*grain);
      dirt *= (.51+.58*chips.g)*(.87+.28*chips.b);
      float ruts = smoothstep(.06,.43,track)*(1.-smoothstep(.53,.87,track));
      float laneEdge = smoothstep(.022,.27,track);
      base = mix(base,dirt,max(trail,.79*square));
      base = mix(base,dirt*vec3(1.37,1.21,1.12),farm*(.57*laneEdge+.43*ruts));
      float seams = 1.-smoothstep(.007,.036,abs(fract(lane.y*.58+.056*lane.x)-.5));
      float wheel = 1.-smoothstep(.063,.41,abs(abs(lane.x)-.69+.073*clump.g));
      float smoke = 1.-.18*wheel-.24*seams-.29*smoothstep(1.01,1.57,abs(lane.x));
      base = mix(base,vec3(.312,.285,.239)*(.51+.64*grain+.61*grit+.16*clump.r)*smoke,street);
      float snowDistance = smoothstep(20.,148.,distance(cameraPosition.xz,xz));
      float snowField = mix(uSnowCover,weatherAtPoint(xz).b,snowDistance*uWeatherEnabled);
      float pockets = hill.g*.34+clast.r*.29+clump.g*.37;
      float blanket = smoothstep(.03,.8,snowField+(.47-pockets)*.62)*smoothstep(.0,.11,snowField);
      float frost = smoothstep(197.,219.,p.y+18.*(hill.r-.5)-face.z*12.)*(1.-.8*bias);
      float snow = (1.-smoothstep(.13,.42,slope))*max(blanket,frost*.23*(1.-uWeatherEnabled));
      base = mix(base,vec3(.79,.82,.83)*(.74+.41*clump.g),snow);
      float light = (.82+.33*survey.a)*clamp(1.15-.49*(horizon.a-.4)-.29*horizon.b,.71,1.18);
      vec2 margin = min(contactUV,1.-contactUV);
      float shadeWeight = (1.-smoothstep(21.,31.,groundRange))*smoothstep(.01,.082,min(margin.x,margin.y));
      float ambient = texture2D(uContact,contactUV).r;
      light *= 1.-.87*shadeWeight*ambient;
      vec3 delta = p-uFeet;
      float contact = 0.;
      if (groundRange < .4) {
        contact = max(bootShade(p-uSoles[0]), bootShade(p-uSoles[1]));
      }
      diffuseColor.rgb = base*light*(1.-.46*exp(-dot(delta,delta)*24.))*(1.-.82*contact);
      float rockBump = mix(.009*fibres.g+.016*grain+.028*grit+.024*clump.r,
        .067*fleck+.026*grain+.121*shadow+.053*plates.r-.074*fissure,granite);
      rockBump += debrisRelief*max(granite,trail);
      rockBump *= (1.-smoothstep(31.,125.,range))*(1.-.77*snow)*step(.5,uDetail);
    `).replace('#include <normal_fragment_begin>',`
      #include <normal_fragment_begin>
      normal = normalize(mat3(viewMatrix)*face);
    `);
    groundLight(shader);
    weatherSurface(shader,true);
    // Gradually lose contrast over the final ranges of the GLO-30 grid.
    // On the low northern plain the outermost posts meet the sky colour.
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      #include <fog_fragment>
      #ifdef USE_FOG
        vec2 limits = abs(vAlpine.xz) / vec2(${maxX},${maxZ});
        float rim = smoothstep(.69,1.,max(limits.x,limits.y));
        gl_FragColor.rgb = mix(gl_FragColor.rgb,fogColor,rim);
      #endif
    `);
  };
  return mat;
}

export function rollingGranite() {
  return new THREE.InstancedMesh(bed[1],
    new THREE.MeshStandardMaterial({map:stone, color:0xe2d5cc,roughness:.96,flatShading:true}),32);
}

export function buildTerrain(foothills) {
  const material = mountainMaterial();
  const terrain = landscape(material, foothills);
  terrain.userData.updateSoles = hiker => {
    const soles = material.userData.soles;
    for (let i = 0; i < soles.length; i++) {
      if (hiker?.root.visible && hiker.body.visible) {
        hiker.legs[i].ankle.localToWorld(soles[i].set(0, -.126, .06));
      } else {
        soles[i].set(0, -10000, 0);
      }
    }
  };
  return terrain;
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
  sc.setScalar(.32);
  for (let i = 0; i < markerDists.length; i++) {
    const { s, line } = markerDists[i];
    const p = routePointByDist(s,line);
    const pNext = routePointByDist(s+2,line);
    flags.setColorAt(i, new THREE.Color(line===ROUTE_SAMPLES ? 0xff4828 : 0x3ac9ff));
    let tx = pNext.x - p.x, tz = pNext.z - p.z;
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const side = (i % 2 === 0 ? 1 : -1);
    const mx = p.x + (-tz) * side * (HALF_W + 0.42);
    const mz = p.z + tx * side * (HALF_W + 0.42);
    const my = groundY(mx, mz);
    pos.set(mx, my + 0.22, mz);
    eul.set(0.04 * side, Math.atan2(tx, tz), -0.05 * side);
    q.setFromEuler(eul);
    m.compose(pos, q, sc);
    stakes.setMatrixAt(i, m);

    pos.set(mx, my + 0.41, mz);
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

// ---------------- 玛尼堆路标（28 座 + 削切叠石 + 红布条） ----------------
export function buildCairns() {
  const rand = seededRand(20240602);
  const stoneGeo = ledge[1];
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
    // Pick a small shelf beside the path. At the exposed blades a fixed
    // lateral offset can put the whole stack on the wall below the trail.
    const offset = side * (1.55 + rand() * .7);
    let best;
    for (const shift of [0, 2, -2, 4, -4, 7, -7, 11, -11]) {
      const point = routePointByDist(p.s + shift), angle = headingAt(point.s);
      for (const d of [offset, -offset, 1.42*offset, -1.42*offset]) {
        const x = point.x - Math.cos(angle)*d, z = point.z + Math.sin(angle)*d;
        if (routeDistance(x,z)<1.1 || reserved(x,z,.4) || lakeShoreDistance(x,z)<1) continue;
        const gy = groundY(x,z);
        const slope = Math.max(Math.abs(groundY(x+.24,z)-gy), Math.abs(groundY(x-.24,z)-gy),
          Math.abs(groundY(x,z+.24)-gy), Math.abs(groundY(x,z-.24)-gy));
        const score = slope + Math.abs(shift)*.006;
        if (!best || score < best.score) best = { x, z, gy, score };
      }
    }
    if (!best) continue;
    footprint(best.x,best.z,.51);
    spots.push({ ...best, ry: rand() * Math.PI * 2 });
  }

  const stones = new THREE.InstancedMesh(stoneGeo, gravel, spots.length * 4);
  const sticks = new THREE.InstancedMesh(stickGeo, stickMat, spots.length);
  const cloths = new THREE.InstancedMesh(clothGeo, clothMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const c = new THREE.Color();
  const sizes = [0.50, 0.36, 0.25, 0.16];
  let k = 0;
  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i];
    let stackH = -.095;
    for (let j = 0; j < sizes.length; j++) {
      const size = sizes[j];
      e.set(rand() * .13 - .065, rand() * Math.PI * 2, rand() * .12 - .06);
      q.setFromEuler(e);
      v.set(sp.x + (rand() - 0.5) * 0.09, sp.gy + stackH + size * 0.32, sp.z + (rand() - 0.5) * 0.09);
      sc.set(size * 1.28, size * 0.72, size);
      m.compose(v, q, sc);
      stones.setMatrixAt(k, m);
      stones.setColorAt(k, c.set(rockColor(rand)));
      stackH += size * 0.55;
      k++;
    }
    q.setFromEuler(e.set(0, sp.ry, 0));
    v.set(sp.x, sp.gy + stackH, sp.z);
    sc.setScalar(0.54);
    m.compose(v, q, sc);
    sticks.setMatrixAt(i, m);
    v.set(sp.x + Math.sin(sp.ry) * 0.03, sp.gy + stackH + 0.52, sp.z + Math.cos(sp.ry) * 0.03);
    q.setFromEuler(e.set(0.2, sp.ry + 0.6, 0.15));
    m.compose(v, q, sc);
    cloths.setMatrixAt(i, m);
  }
  stones.receiveShadow = stones.castShadow = sticks.castShadow = true;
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
  const stoneGeo = bed[2];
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
  g.scale.setScalar(0.54);
  return g;
}

// ---------------- 风吹高山苔草丛（纤细尖叶草簇 + 顶点随风摇曳 Shader） ----------------
function makeGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const rand = seededRand(20260702);
  // 26 根自然收尖的高山苔草叶（256px 抗锯齿，略增叶基宽度避免第一人称近看变成黑色细针）
  for (let i = 0; i < 26; i++) {
    const t = i / 25;
    const bx = 86 + t * 84 + (rand() - 0.5) * 14;
    const h = 52 + Math.sin(t * Math.PI) * 86 + rand() * 96;
    const fan = (t - 0.5) * 144 + (rand() - 0.5) * 28;
    const tipX = bx + fan;
    const tipY = 252 - h;
    const ctrlX = bx + fan * 0.36;
    const ctrlY = 252 - h * 0.60;
    const halfBase = 2.6 + rand() * 2.4;
    const grad = ctx.createLinearGradient(bx, 252, tipX, tipY);
    grad.addColorStop(0, 'rgba(122, 126, 98, 0.94)');
    grad.addColorStop(0.5, 'rgba(182, 184, 144, 0.96)');
    grad.addColorStop(1, 'rgba(232, 224, 186, 0.92)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - halfBase, 252);
    ctx.quadraticCurveTo(ctrlX - halfBase * 0.42, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + halfBase * 0.42, ctrlY, bx + halfBase, 252);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGrassTuftGeo() {
  // 匹配 2 倍人物比例的高山苔草（纵向 3 段细分，强风下呈自然弧形弯伏而非僵直拉长）
  const w = 0.64, h = 0.34, segs = 3;
  const pos = [], uv = [], idx = [];
  for (let p = 0; p < 2; p++) {
    const a = p * (Math.PI / 2) + 0.4;
    const dx = Math.cos(a) * w * 0.5, dz = Math.sin(a) * w * 0.5;
    const base = p * (segs + 1) * 2;
    for (let s = 0; s <= segs; s++) {
      const ty = s / segs;
      pos.push(-dx, h * ty, -dz, dx, h * ty, dz);
      uv.push(0, ty, 1, ty);
    }
    for (let s = 0; s < segs; s++) {
      const r0 = base + s * 2;
      const r1 = r0 + 2;
      idx.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    }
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
    uWindDir: { value: new THREE.Vector2(1,0) },
    uSnow: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfff3de) },
    uSunIntensity: { value: 2.4 },
    uHemiSky: { value: new THREE.Color(0x9ac6ff) },
    uHemiGround: { value: new THREE.Color(0x59493a) },
    uHemiIntensity: { value: 1.2 },
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: grassUniforms,
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime;
      uniform float uWind;
      uniform vec2 uWindDir;
      varying vec2 vUv;
      varying vec3 vTint;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.55, 0.58, 0.42);
        #endif
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        float size = length(instanceMatrix[1].xyz);
        #ifdef FINE_GRASS
          float edge = smoothstep(8.,11.7,length(cameraPosition.xz-worldPos.xz));
          worldPos.y -= size*edge*.37;
        #endif
        // 保长弧形弯伏：大风把草尖压低弯伏贴地，严控水平位移不超过草高，避免斜向拉丝
        float wClamp = clamp(uWind, 0.0, 1.0);
        float bend = uv.y * uv.y;
        float phase = uTime * (1.8 + wClamp * 2.6) + worldPos.x * 0.22 + worldPos.z * 0.19;
        float sway = sin(phase) * 0.55 + sin(phase * 1.9 + 1.3) * 0.25;
        float lean = (0.045 + wClamp * 0.165) * bend * min(1.,size*1.61);
        float dx = (0.55 * wClamp + sway * (0.48 + 0.28 * wClamp)) * lean;
        float dz = cos(phase * 0.85 + worldPos.z * 0.17) * (0.26 + 0.18 * wClamp) * lean;
        // 按实际弯曲幅度同步压低叶梢高度，保持草叶自然弧长
        float disp2 = dx * dx + dz * dz;
        worldPos.xz += uWindDir*dx + vec2(-uWindDir.y,uWindDir.x)*dz;
        worldPos.y -= min(0.18 * bend, disp2 * 1.55);
        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uSnow;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform float uHemiIntensity;
      #include <fog_pars_fragment>
      varying vec2 vUv;
      varying vec3 vTint;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.42) discard;
        vec3 base = tex.rgb * vTint;
        // 暴风雪/积雪时草尖挂霜覆雪，避免雪地上出现纯黑尖刺
        float frost = clamp(uSnow, 0.0, 1.0) * (0.42 + 0.48 * vUv.y);
        base = mix(base, vec3(0.76, 0.81, 0.86), frost * 0.72);
        // 柔和草叶受光，与草甸/雪地色调自然衔接（不发黑抢戏）
        float sunLit = max(uSunDir.y, 0.0) * (0.48 + 0.52 * vUv.y);
        vec3 light = uSunColor * (uSunIntensity * 0.38 * sunLit)
                   + mix(uHemiGround, uHemiSky, 0.55 + 0.40 * vUv.y) * (uHemiIntensity * 0.95);
        vec3 col = base * max(light, vec3(0.24)) * mix(.62,.95,smoothstep(.03,.5,uSunDir.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });

  // Use the same cover as the material and tree layers. Place short
  // tussocks in patches, leaving uninterrupted gaps in the stone rivers.
  const count = 58500;
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  let placed = 0;
  for (let i = 0; i < 22100 && placed < count; i++) {
    const line = i % 11 ? ROUTE_SAMPLES : trails[1 + i%2];
    const j = Math.min(line.length-2, Math.floor(rand()*(line.length-1)));
    const [a,,b] = line[j], [ax,,bz] = line[j+1];
    const angle = Math.atan2(ax-a, bz-b);
    const off = (.52+rand()**2*(i%4 ? 7 : 39)) * (rand()<.5 ? -1 : 1);
    const along = rand();
    const x = a + (ax-a)*along + off*Math.cos(angle);
    const z = b + (bz-b)*along - off*Math.sin(angle);
    const y = heightAt(x,z);
    const zone = coverAt(x,z,y);
    if (rand() < zone.rock*.97 || y>214 || (reserved(x,z) && y<10)) continue;
    const shade = .123+.129*(1-zone.dry);
    const height = (.57+rand()*.61)*(1-.57*smoothstep(118,181,y));
    for (let k=0; k<6 && placed<count; k++) {
      const u = x+(rand()-.5)*1.68, w = z+(rand()-.5)*1.68;
      if (routeDistance(u,w)<.18) continue;
      placed += tuftAt(inst,placed,u,groundY(u,w),w,rand()*6.28,height*(.61+.54*rand()),.61+.46*rand(),
        shade+.048*(rand()-.5),.37+.17*rand(),.152+.143*rand());
    }
  }
  function tuftAt(mesh, index, x, y, z, gRy, sc, syMul, hue, saturation, lit) {
    e.set(0, gRy, 0);
    q.setFromEuler(e);
    v.set(x,y-Math.min(.03,sc*.049),z);
    s.set(sc, sc * syMul, sc);
    m.compose(v, q, s);
    // 将草根投到局部切平面，陡坡两侧也能扎进地面。
    const gx = groundY(x+.5,z) - groundY(x-.5,z);
    const gz = groundY(x,z+.5) - groundY(x,z-.5);
    if (Math.hypot(gx,gz) > .86) return 0;
    const a = m.elements;
    a[1] = gx*a[0] + gz*a[2];
    a[9] = gx*a[8] + gz*a[10];
    mesh.setMatrixAt(index,m);
    mesh.setColorAt(index,c.setHSL(hue,saturation,lit));
    return 1;
  }
  inst.count = placed;
  const fine = new THREE.ShaderMaterial({
    uniforms: grassUniforms, defines: { FINE_GRASS: 1 }, side: THREE.DoubleSide, fog: true,
    vertexShader: mat.vertexShader, fragmentShader: mat.fragmentShader,
  });
  const near = new THREE.Group();
  const update = nearCover(near,geo,fine,tuftAt);
  return { mesh: detailCells(inst), uniforms: grassUniforms, near, update };
}

// The close-up layer follows the player on a fixed grid. Keep 25 slots and
// replace only cells crossed since the previous frame. Positions are seeded
// by the cell, so walking backwards or changing resolution is repeatable.
function nearCover(group, tuft, grass, tuftAt) {
  const cells = [], width = 6, count = 540;
  const transform = new THREE.Object3D(), tint = new THREE.Color();
  function instances(geometry, material, n) {
    const mesh = new THREE.InstancedMesh(geometry,material,n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n*3),3).setUsage(THREE.DynamicDrawUsage);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function fill(cell, col, row) {
    cell.col = col;
    cell.row = row;
    cell.mode = pathMode;
    const rand = seededRand(Math.imul(col,57163) ^ Math.imul(row,77191));
    const { tufts, stones } = cell;
    const cx = (col+.5)*width, cz = (row+.5)*width;
    const zone = coverAt(cx,cz);
    const scree = smoothstep(.49,.86,zone.rock);
    tufts.count = stones.count = 0;
    for (let i=0; i<count; i++) {
      const x = (col+rand())*width, z = (row+rand())*width;
      if (reserved(x,z,0,true) || lakeShoreDistance(x,z)<1.85) continue;
      // Where the tread breaks, let the same grass and gravel cross it.
      const wear = treadAt(x,z);
      const y = groundY(x,z);
      const cluster = stoneCluster(x,z);
      if (rand()<zone.rock + cluster - .09 || wear > .36) {
        if (stones.count>=count/3 || rand()>.65) continue;
        const size = (.037+.19*rand()**2)*(1-.91*wear);
        // Flat fragments span the gaps between the solid boulders in stone fields.
        const span = size*(1+1.55*scree);
        transform.scale.set(span,size*(.31+.34*rand()),span*(.49+.37*rand()));
        transform.position.set(x,y,z);
        transform.rotation.set(rand()*.37-.08,rand()*Math.PI*2,rand()*.46-.23,'YXZ');
        transform.updateMatrix();
        stones.setMatrixAt(stones.count,transform.matrix);
        stones.setColorAt(stones.count++,tint.set(rockColor(rand)).multiplyScalar(.72+rand()*.55));
      } else if (zone.rock<.79 && rand()+cluster>.16) {
        const alpine = smoothstep(119,182,y);
        const size = (.22+.43*rand()**2)*(1-.38*alpine)*(.91+cluster);
        const hue = .223-.132*zone.dry+(rand()-.5)*.061;
        const light = (.117+.139*rand())*(1-.42*zone.trees);
        tufts.count += tuftAt(tufts,tufts.count,x,y,z,rand()*6.28,size,.51+.53*rand(),hue,.39+.325*rand(),light);
      }
    }
    for (const mesh of [tufts,stones]) {
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      mesh.userData.total = mesh.count;
      mesh.computeBoundingSphere();
    }
  }
  return (feet, eye, density, mode) => {
    focusGround(feet,mode);
    group.visible = eye.y-feet.y < 18;
    if (!group.visible) return;
    const i = Math.floor(feet.x/width), j = Math.floor(feet.z/width);
    for (let col=i-2; col<=i+2; col++) for (let row=j-2; row<=j+2; row++) {
      const slot = ((col%5+5)%5)*5 + (row%5+5)%5;
      const cell = cells[slot] ??= { tufts:instances(tuft,grass,count), stones:instances(bed[1],gravel,count/3) };
      if (col!==cell.col || row!==cell.row || mode!==cell.mode) fill(cell,col,row);
      cell.tufts.count = Math.ceil(cell.tufts.userData.total*density);
      cell.stones.count = Math.ceil(cell.stones.userData.total*density);
    }
  };
}
