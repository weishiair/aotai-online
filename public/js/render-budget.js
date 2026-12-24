// Only the WebGL drawing buffer is scaled. The DOM, map and pointer coordinates stay in CSS pixels.
const scales = [1, 0.9, 0.8, 0.7, 0.6];
const key = 'aotai.renderScale';
export function savedRenderMode() {
  try {
    const value = localStorage.getItem(key);
    if (value === 'full' || value === '75') return value;
  } catch {}
  return 'auto';
}

export function renderBudget(mode = 'auto') {
  let level = 0, slow = 0, fast = 0, cooldown = 1;
  return {
    get mode() { return mode; },
    reset(next = mode) {
      mode = next;
      level = slow = fast = 0;
      cooldown = 1;
    },
    ratio(width, height, dpr, limit) {
      const native = Math.min(dpr, limit);
      if (mode === 'full') return native;
      if (mode === '75') return native * 0.75;
      // Avoid supersampling past QHD on large and high DPI displays.
      return Math.min(native, Math.sqrt(2560 * 1440 / Math.max(1, width * height))) * scales[level];
    },
    // Evaluate full seconds of gameplay. Ignore a lone long compile, menu or tab switch.
    sample(fps, slowFrames, paused) {
      if (mode !== 'auto') return false;
      if (paused || cooldown > 0) {
        slow = fast = 0;
        if (!paused) cooldown--;
        return false;
      }
      slow = fps < 52 && slowFrames >= 3 ? slow + 1 : 0;
      fast = fps >= 59 && slowFrames === 0 ? fast + 1 : 0;
      if (slow >= 2 && level < scales.length - 1) {
        level += fps < 33 && level < scales.length - 2 ? 2 : 1;
        cooldown = 1;
      } else if (fast >= 12 && level > 0) {
        level--;
        cooldown = 3;
      } else return false;
      slow = fast = 0;
      return true;
    },
  };
}

export function bindRenderBudget(world) {
  const select = document.getElementById('renderScale');
  select.value = world.budget.mode;
  select.addEventListener('change', () => {
    world.budget.reset(select.value);
    world.resize();
    try { localStorage.setItem(key, select.value); } catch {}
  });
  // Display locally only. Do not put driver details in the network protocol or saved games.
  const gl = world.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  const label = document.getElementById('gpuNote');
  label.textContent = gpu ? '渲染设备 · ' + gpu : '浏览器未提供渲染设备名称';
  if (/swiftshader|llvmpipe|software adapter|basic render driver/i.test(gpu || '')) {
    label.textContent += '。检测到软件渲染，请检查浏览器图形加速设置。';
  }
  return gpu;
}
