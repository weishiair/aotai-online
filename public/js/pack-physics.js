// 极寒生存装备图形轮廓 + Cairn 风格 2D 物理堆叠背包画布（零外部依赖）
import { ITEMS, ITEM_ORDER } from '../shared/catalog.js';

export const GEAR_ICONS = {
  tent: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M20 5L3 33h11l6-12 6 12h11L20 5zm0 11l-4 17h8l-4-17z"/></svg>',
  alpineTent: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M5 33C6 16 12 8 20 8s14 8 15 25H24l-4-11-4 11H5zm15-21c-4 0-7 5-8 14h16c-1-9-4-14-8-14z"/></svg>',
  bag: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M13 6h14c3 0 5 3 5 7l-2 18c-.5 3-3 5-6 5h-8c-3 0-5.5-2-6-5L8 13c0-4 2-7 5-7zm2 5a4 4 0 0010 0H15z"/></svg>',
  downBag: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M13 5h14c3.5 0 6 3 5.5 7.5l-2 18c-.5 3-3 5.5-6.5 5.5h-8c-3.5 0-6-2.5-6.5-5.5l-2-18C7 8 9.5 5 13 5zm-1 11h16v3H12v-3zm1 7h14v3H13v-3z"/></svg>',
  shell: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M14 6l6 4 6-4 8 6-3 10-4-2v15H13V20l-4 2-3-10 8-6z"/></svg>',
  down: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M14 6h12l8 7-3 9-4-1v14H13V21l-4 1-3-9 8-7zm0 11h12v3H14v-3zm0 7h12v3H14v-3z"/></svg>',
  stove: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M20 5c2.5 3.5 4 6 4 8.5a4 4 0 11-8 0c0-2.5 1.5-5 4-8.5zM9 20h22v4H9v-4zm3 6h16l2 9H10l2-9z"/></svg>',
  fuel: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M16 7h8v4h-8V7zm-4 6h16c2 0 3 2 3 4v14c0 2-1.5 3-3 3H12c-1.5 0-3-1-3-3V17c0-2 1-4 3-4z"/></svg>',
  food: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M7 11h26v18H7V11zm4 4v10h18V15H11zm4 3h10v4H15v-4z"/></svg>',
  water: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M16 5h8v4h-8V5zm-3 6h14l2 5v16c0 2-1.5 3-3 3H14c-1.5 0-3-1-3-3V16l2-5z"/></svg>',
  lamp: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M7 16h14v10H7V16zm16 1l10-6v20l-10-6v-8z"/></svg>',
  poles: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M11 6h4l2 28h-3L11 6zm14 0h4l-3 28h-3l2-28zM10 27h9v3h-9v-3zm11 0h9v3h-9v-3z"/></svg>',
  kit: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M15 7h10v4h8v22H7V11h8V7zm3 10v4h-4v4h4v4h4v-4h4v-4h-4v-4h-4z"/></svg>',
  repair: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M25 6a8 8 0 00-8 10L7 26l5 5 10-10a8 8 0 0010-8l-5 5-4-4 5-5z"/></svg>',
  grip: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M6 17h28v7H6v-7zm2 8l3 9 3-9H8zm9 0l3 9 3-9h-6zm9 0l3 9 3-9h-6z"/></svg>',
  rope: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M20 6a14 14 0 100 28 14 14 0 000-28zm0 6a8 8 0 110 16 8 8 0 010-16z"/></svg>',
  sat: '<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M24 4h3v10h-3V4zM13 12h14v22H13V12zm3 4v7h8v-7h-8z"/></svg>',
};

const BODY_SPEC = {
  tent:       { w: 62, h: 36, color: '#39464f', label: '普通帐' },
  alpineTent: { w: 68, h: 40, color: '#7a4028', label: '高山帐' },
  bag:        { w: 56, h: 32, color: '#3b4a44', label: '睡袋' },
  downBag:    { w: 50, h: 30, color: '#2b4f64', label: '羽绒袋' },
  shell:      { w: 44, h: 28, color: '#46545e', label: '冲锋衣' },
  down:       { w: 42, h: 26, color: '#384148', label: '羽绒服' },
  stove:      { w: 34, h: 34, color: '#58636b', label: '炉具' },
  fuel:       { w: 26, h: 28, color: '#6b4739', label: '气罐' },
  food:       { w: 26, h: 18, color: '#56554b', label: '口粮' },
  water:      { w: 24, h: 40, color: '#376175', label: '饮水' },
  lamp:       { w: 26, h: 22, color: '#666d72', label: '头灯' },
  poles:      { w: 16, h: 56, color: '#50585e', label: '杖' },
  kit:        { w: 32, h: 24, color: '#8f3030', label: '急救' },
  repair:     { w: 28, h: 22, color: '#4e565c', label: '维修' },
  grip:       { w: 32, h: 22, color: '#444b52', label: '防滑' },
  rope:       { w: 40, h: 34, color: '#685640', label: '绳' },
  sat:        { w: 24, h: 38, color: '#9c4c24', label: '卫星' },
};

export function createPackPhysics(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    return { syncCart() {}, shake() {}, setActive() {}, resize() {} };
  }
  const ctx = canvas.getContext('2d');
  let bodies = [];
  let active = false;
  let rafId = 0;
  let lastSig = '';
  let lastCart = {};
  let settleFrames = 0;

  function metrics() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(220, Math.round(rect?.width || 280));
    const h = Math.max(180, Math.round(rect?.height || 220));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const bw = Math.min(220, w * 0.78);
    const bh = Math.min(210, h - 18);
    const left = (w - bw) * 0.5;
    const top = (h - bh) * 0.5 + 2;
    return { dpr, w, h, bw, bh, left, top, right: left + bw, bottom: top + bh };
  }

  function makeBody(id, idx, m) {
    const spec = BODY_SPEC[id] || { w: 34, h: 24, color: '#4a5258', label: ITEMS[id]?.name?.slice(0, 3) || id };
    const scale = Math.min(1, m.bw / 228);
    return {
      key: `${id}:${idx}`,
      id,
      label: spec.label,
      w: Math.max(16, Math.round(spec.w * scale)),
      h: Math.max(14, Math.round(spec.h * scale)),
      color: spec.color,
      x: m.left + m.bw * 0.5 + (Math.random() - 0.5) * Math.max(24, m.bw - spec.w - 28),
      y: m.top + 16 + Math.random() * Math.min(48, m.bh * 0.28),
      vx: (Math.random() - 0.5) * 1.4,
      vy: 0.4,
      rot: (Math.random() - 0.5) * 0.28,
    };
  }

  function syncCart(cart) {
    lastCart = cart && typeof cart === 'object' ? { ...cart } : {};
    const wanted = [];
    for (const id of ITEM_ORDER) {
      const qty = Math.max(0, Math.floor(Number(lastCart[id]) || 0));
      if (!qty) continue;
      // 消耗品按视觉代表上限堆入（避免 30 份口粮把画布挤爆）
      const cap = id === 'food' ? 4 : id === 'water' ? 3 : id === 'fuel' ? 3 : 2;
      const count = Math.min(qty, cap);
      for (let i = 0; i < count; i++) wanted.push({ id, idx: i, key: `${id}:${i}` });
    }
    const sig = wanted.map((w) => w.key).join('|');
    if (sig === lastSig) return;
    lastSig = sig;
    const m = metrics();
    const prev = new Map(bodies.map((b) => [b.key, b]));
    bodies = wanted.map(({ id, idx, key }) => prev.get(key) || makeBody(id, idx, m));
    settleFrames = 140;
    if (active) kick();
    else renderOnce();
  }

  function shake() {
    for (const b of bodies) {
      b.vy = -4.2 - Math.random() * 3.4;
      b.vx = (Math.random() - 0.5) * 5.6;
      b.rot = (Math.random() - 0.5) * 0.42;
    }
    settleFrames = 160;
    if (active) kick();
    else renderOnce();
  }

  function stepAndDraw() {
    const m = metrics();
    ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
    ctx.clearRect(0, 0, m.w, m.h);

    // 登山包实体轮廓
    ctx.fillStyle = 'rgba(18, 22, 26, 0.94)';
    ctx.strokeStyle = 'rgba(242, 245, 247, 0.30)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(m.left, m.top, m.bw, m.bh, [22, 22, 14, 14]);
    else ctx.rect(m.left, m.top, m.bw, m.bh);
    ctx.fill();
    ctx.stroke();

    // 顶部束口与背负织带暗示
    ctx.strokeStyle = 'rgba(242, 245, 247, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(m.left + 12, m.top + 24);
    ctx.lineTo(m.right - 12, m.top + 24);
    ctx.stroke();

    if (!bodies.length) {
      ctx.fillStyle = 'rgba(242, 245, 247, 0.36)';
      ctx.font = '600 12px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('空背包 · 点选左侧装备装入', m.w * 0.5, m.h * 0.54);
      return;
    }

    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      a.vy += 0.30;
      a.vx *= 0.93;
      a.vy *= 0.96;
      a.x += a.vx;
      a.y += a.vy;

      if (a.x - a.w * 0.5 < m.left + 8) { a.x = m.left + 8 + a.w * 0.5; a.vx *= -0.35; }
      if (a.x + a.w * 0.5 > m.right - 8) { a.x = m.right - 8 - a.w * 0.5; a.vx *= -0.35; }
      if (a.y + a.h * 0.5 > m.bottom - 8) { a.y = m.bottom - 8 - a.h * 0.5; a.vy *= -0.22; a.rot *= 0.88; }
      if (a.y - a.h * 0.5 < m.top + 10) { a.y = m.top + 10 + a.h * 0.5; a.vy *= -0.2; }

      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = (a.w + b.w) * 0.45 - Math.abs(dx);
        const oy = (a.h + b.h) * 0.45 - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          if (ox < oy) {
            const s = dx < 0 ? -ox * 0.5 : ox * 0.5;
            a.x -= s; b.x += s;
          } else {
            const s = dy < 0 ? -oy * 0.5 : oy * 0.5;
            a.y -= s; b.y += s;
            a.vy *= 0.55; b.vy *= 0.55;
          }
        }
      }

      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.rot);
      ctx.fillStyle = a.color;
      ctx.strokeStyle = 'rgba(242, 245, 247, 0.34)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(-a.w * 0.5, -a.h * 0.5, a.w, a.h, 4);
      else ctx.rect(-a.w * 0.5, -a.h * 0.5, a.w, a.h);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(242, 245, 247, 0.92)';
      ctx.font = '700 9.5px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.label, 0, 0.5);
      ctx.restore();
    }
  }

  function renderOnce() {
    for (let i = 0; i < 6; i++) stepAndDraw();
  }

  function loop() {
    rafId = 0;
    if (!active) return;
    stepAndDraw();
    if (settleFrames-- > 0) rafId = requestAnimationFrame(loop);
  }

  function kick() {
    if (!active || rafId) return;
    rafId = requestAnimationFrame(loop);
  }

  function setActive(on) {
    active = !!on;
    if (active) {
      settleFrames = 120;
      kick();
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function resize() {
    if (!active) return;
    settleFrames = Math.max(settleFrames, 40);
    kick();
  }

  return { syncCart, shake, setActive, resize };
}
