// 文字精灵（名称牌 / 航点标签 / 聊天气泡），canvas 绘制 → Sprite
import * as THREE from 'three';

const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export function makeTextSprite({ text, sub = null, color = '#ffffff', bg = 'rgba(12,18,26,0.78)', border = null, width = 512, height = 118, font = '600 46px ' + FONT_STACK, subFont = '400 34px ' + FONT_STACK, worldScale = 1 }) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');

  // 圆角背景
  const r = 26;
  ctx.beginPath();
  ctx.moveTo(r, 0); ctx.lineTo(width - r, 0); ctx.arcTo(width, 0, width, r, r);
  ctx.lineTo(width, height - r); ctx.arcTo(width, height, width - r, height, r);
  ctx.lineTo(r, height); ctx.arcTo(0, height, 0, height - r, r);
  ctx.lineTo(0, r); ctx.arcTo(0, 0, r, 0, r); ctx.closePath();
  ctx.fillStyle = bg; ctx.fill();
  if (border) { ctx.lineWidth = 6; ctx.strokeStyle = border; ctx.stroke(); }

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (sub) {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(text, width / 2, height * 0.36, width - 40);
    ctx.fillStyle = '#aebdc9';
    ctx.font = subFont;
    ctx.fillText(sub, width / 2, height * 0.72, width - 40);
  } else {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(text, width / 2, height / 2, width - 40);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.layers.set(1);
  sprite.center.set(0.5, 0); // 底部锚定，向上生长
  const w = width / 36 * worldScale, h = height / 36 * worldScale;
  sprite.scale.set(w, h, 1);
  return sprite;
}
