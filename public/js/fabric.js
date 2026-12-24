// 帐篷共用的拼色外帐。用经纬 UV 沿着穹顶铺设门帘、缝线和反光带。
import * as THREE from 'three';

function rainfly() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const shade = ctx.createLinearGradient(0,0,0,256);
  shade.addColorStop(0, '#ffffff');
  shade.addColorStop(.8, '#d2d2d2');
  shade.addColorStop(1, '#676767');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,512,256);
  for (const x of [128,384]) {
    ctx.strokeStyle = '#2c2c2c'; ctx.lineWidth = 4;
    ctx.fillStyle = '#595959';
    ctx.beginPath();
    ctx.moveTo(x-46,256);
    ctx.bezierCurveTo(x-56,52,x+56,52,x+46,256);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#303030'; ctx.fillRect(x-1,93,2,163);
    for (const s of [-1,1]) {
      ctx.fillStyle = '#585858'; ctx.fillRect(x+s*64-2,0,4,256);
      ctx.fillStyle = '#fff'; ctx.fillRect(x+s*64-4,180,8,16);
    }
  }
  ctx.fillStyle = '#353535'; ctx.fillRect(0,223,512,33);
  ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0,220,512,3);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

const fly = rainfly();
export function tentFabric(color, glow = 0) {
  return new THREE.MeshStandardMaterial({
    color, map: fly, roughness: .91, side: THREE.DoubleSide,
    emissive: 0xff8223, emissiveMap: fly, emissiveIntensity: glow
  });
}
