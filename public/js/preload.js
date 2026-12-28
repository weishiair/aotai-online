// Start downloads before the world, room connections or resume handlers exist.
import { GRID_COLS, GRID_ROWS } from '../shared/mountain.js';
import { reliefTile } from './atlas.js';
import { alpineTables, foothillsGrid } from './alpine.js';

async function binary(url, size, progress, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error(url + ' HTTP ' + response.status);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, offset);
    offset += value.length;
    progress(offset / size);
  }
  if (offset !== size) throw Error(url + ' 文件不完整');
  return bytes.buffer;
}

// Both GLO-30 grids are one terrain resource in the loading screen. Reuse
// either successful half if the other transfer needs a retry.
function terrainLoader() {
  const grids = [
    { url: '/shared/pass-v14.bin', size: GRID_COLS*GRID_ROWS*2 },
    { url: '/art/foothills.bin', size: foothillsGrid.w*foothillsGrid.h*2 },
  ];
  const bytes = grids[0].size + grids[1].size;
  return async (report, signal) => {
    const loaded = grids.map(g => g.data?.byteLength || 0);
    const tasks = grids.map(async (g, i) => {
      if (g.data) return;
      g.data = await binary(g.url, g.size, f => {
        loaded[i] = f*g.size;
        report((loaded[0]+loaded[1])/bytes);
      }, signal);
    });
    // Wait for both streams. A fast error on the small ring must not
    // discard a healthy 16 MB elevation download or overlap its retry.
    const results = await Promise.allSettled(tasks);
    const failure = results.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
    return { height: grids[0].data, foothills: grids[1].data };
  };
}

async function picture(source, signal) {
  const image = typeof source === 'string' ? new Image() : source;
  if (typeof source === 'string') image.src = source;
  // Removing src cancels the transfer but may leave decode() pending in Chrome.
  const cancelled = new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      image.removeAttribute('src');
      reject(signal.reason);
    }, { once: true });
  });
  await Promise.race([image.decode(), cancelled]);
  return image;
}

export async function prepareResources() {
  const label = document.getElementById('bootStatus');
  const meter = document.getElementById('bootProgress');
  const count = document.getElementById('bootCount');
  const retry = document.getElementById('bootRetry');
  const jobs = [
    ['terrain', '地形', terrainLoader()],
    ...alpineTables.map(({ name, label, w, h }) =>
      [name, label, (report, signal) => binary('/art/' + name + '.bin', w * h * 4, report, signal)]),
    ['stone', '岩石贴图', (_, signal) => picture('/art/granite.jpg', signal)],
    ['map', '地形图', (_, signal) => picture(reliefTile(window, true), signal)],
    ['cover', '封面', (_, signal) => picture('/art/dawn.jpg', signal)],
  ].map(([key, name, load]) => ({ key, name, load, fraction: 0, ready: false }));

  function render() {
    const done = jobs.filter(job => job.ready).length;
    meter.value = jobs.reduce((total, job) => total + job.fraction, 0);
    const text = done + ' / ' + jobs.length;
    if (count.textContent !== text) count.textContent = text;
  }
  meter.max = jobs.length;
  async function download(job) {
    const controller = new AbortController();
    let timer;
    function report(fraction) {
      job.fraction = fraction;
      render();
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 30000);
    }
    try {
      report(0);
      job.value = await job.load(report, controller.signal);
      job.ready = true;
      job.fraction = 1;
    } catch (error) {
      controller.abort();
      job.fraction = 0;
      console.warn(job.name, error);
    } finally {
      clearTimeout(timer);
      render();
    }
  }

  while (true) {
    label.textContent = '正在下载场景资源';
    await Promise.all(jobs.filter(job => !job.ready).map(download));
    const failed = jobs.filter(job => !job.ready);
    if (!failed.length) break;
    label.textContent = failed.map(job => job.name).join('、') + '下载失败，请检查网络';
    retry.hidden = false;
    await new Promise(resolve => retry.addEventListener('click', resolve, { once: true }));
    retry.hidden = true;
  }
  label.textContent = '正在准备山景';
  const { terrain, ...assets } = Object.fromEntries(jobs.map(job => [job.key, job.value]));
  return { ...assets, ...terrain };
}
