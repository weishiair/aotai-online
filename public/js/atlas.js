import { ROUTE_SAMPLES, ROUTE_LENGTH, ALT_SCALE, byId, worldYToAlt } from '../shared/mountain.js';

// Both maps use one locally baked image. Never resample the terrain for a HUD frame.
let tile;
export function reliefTile(win) {
  if (!tile && win?.Image) {
    tile = new win.Image();
    tile.decoding = 'async';
    tile.fetchPriority = 'low';
    tile.src = '/art/traverse-relief.png';
  }
  return tile;
}

const km = s => (s * ALT_SCALE / 1000).toFixed(1);
export function renderItinerary(canvas, mode) {
  if (!canvas) return;
  const panel = canvas.parentElement;
  panel.querySelector('[data-day]').textContent = '1 天约 ' + mode.dayLen/60 + ' 分钟';
  panel.querySelector('[data-tip]').textContent = mode.id === 'roam'
    ? '沿旗行进，途中可以随时停下观景。'
    : mode.id === 'extreme' ? '营地无补给，出发前检查保暖和燃气。' : '高处入夜冷，预留煮食和下山的饮水。';
  if (canvas.dataset.drawn) return;
  const { ao, saddle, lake, summit, exit } = byId;
  panel.querySelector('[data-down]').textContent = km(exit.s - summit.s) + ' km';
  canvas.setAttribute('aria-label', [ao, saddle, lake, summit, exit].map(w =>
    w.name + ' ' + km(w.s) + ' 公里，游戏海拔 ' + w.alt + ' 米').join('。'));
  const g = canvas.getContext('2d');
  if (!g) return;
  const width = 280, bottom = 79;
  canvas.width = width*3; canvas.height = 84*3;
  g.scale(3,3);
  const x = s => 4 + s / ROUTE_LENGTH * (width-8);
  const y = alt => bottom - (alt - 1250) * .023;
  g.strokeStyle='#bfd4e429'; g.lineWidth=.6;
  for (let a=1500; a<=3500; a+=1000) {
    g.beginPath(); g.moveTo(0,y(a)); g.lineTo(width,y(a)); g.stroke();
  }
  const split = ROUTE_SAMPLES.findIndex(p => p[3] >= summit.s);
  const fill = (start,end,ink) => {
    const grad = g.createLinearGradient(0,18,0,bottom);
    grad.addColorStop(0,ink+'72'); grad.addColorStop(1,ink+'08');
    g.beginPath();
    for(let i=start; i<=end; i++) {
      const p=ROUTE_SAMPLES[i];
      g.lineTo(x(p[3]), y(worldYToAlt(p[1])));
    }
    g.lineJoin='round'; g.lineWidth=1.25; g.strokeStyle=ink; g.stroke();
    g.lineTo(x(ROUTE_SAMPLES[end][3]),bottom); g.lineTo(x(ROUTE_SAMPLES[start][3]),bottom);
    g.fillStyle=grad; g.fill();
  };
  fill(0,split,'#ffcb8e'); fill(split,ROUTE_SAMPLES.length-1,'#84e6d1');
  g.font='11px "PingFang SC","Microsoft YaHei",sans-serif';
  for (const [w, label, anchor, dy] of [
    [ao, '鳌山', 'center', -9], [saddle, '2800营地', 'center', 20],
    [summit, '拔仙台 '+summit.alt+' m', 'center', -9], [exit, '值守站', 'end', -33],
  ]) {
    const px=x(w.s), py=y(w.alt);
    g.fillStyle=w===exit?'#9ef8df':'#ffdfb1';
    g.strokeStyle='#13212b';g.lineWidth=1;
    g.beginPath();g.arc(px,py,2.6,0,2*Math.PI);g.fill();g.stroke();
    g.textAlign=anchor;
    g.fillText(label,px,py+dy);
  }
  canvas.dataset.drawn='1';
}
