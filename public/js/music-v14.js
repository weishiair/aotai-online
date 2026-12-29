// v1.4 配乐：主界面使用原创程序化军乐进行曲《铁脊》，
// 山行《山脊呼吸》为随天气、昼夜、扎营与结算状态变化的原创程序化环境配乐。
// - 配乐只负责音乐层，风雪、脚步与叙事声景仍由 audio-v13.js 承担。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
const num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;

const setParam = (param, value, time) => {
  if (!param) return;
  try { param.setValueAtTime(value, time); } catch { try { param.value = value; } catch { /* ignore */ } }
};
const linear = (param, value, time) => {
  if (!param) return;
  try { param.linearRampToValueAtTime(value, time); } catch { try { param.value = value; } catch { /* ignore */ } }
};
const exp = (param, value, time) => {
  if (!param) return;
  const v = Math.max(0.0001, value);
  try { param.exponentialRampToValueAtTime(v, time); } catch { try { param.value = v; } catch { /* ignore */ } }
};
const target = (param, value, time, timeConstant = 0.2) => {
  if (!param) return;
  try { param.setTargetAtTime(value, time, timeConstant); } catch { try { param.value = value; } catch { /* ignore */ } }
};

// ---------------- 主界面曲目：原创暗色军乐进行曲《铁脊》 ----------------
export const MENU_TITLE = '铁脊';
export const MENU_BPM = 104;
export const MENU_BEAT = 60 / MENU_BPM;
export const MENU_STEP = MENU_BEAT / 4; // 16 分音符

const MENU_CHORDS = {
  Dm: { bass: [38, 45, 50], pad: [50, 57, 62, 65] },
  Bb: { bass: [34, 41, 46], pad: [46, 53, 58, 62] },
  F: { bass: [41, 48, 53], pad: [41, 48, 53, 57] },
  C: { bass: [36, 43, 48], pad: [48, 55, 60, 64] },
  Gm: { bass: [43, 50, 55], pad: [43, 50, 55, 58] },
  A: { bass: [33, 40, 45], pad: [45, 52, 57, 61] },
};

const SNARE_PATTERNS = {
  A: [1, 0, 0, 0.45, 0, 0.45, 1, 0, 1, 0, 0.45, 0, 0, 0.45, 1, 0.45],
  B: [1, 0, 0.45, 0, 0, 0.45, 1, 0.45, 1, 0, 0.45, 0, 0.45, 0, 1, 0.45],
  C: [1, 0.35, 0.35, 0.45, 0, 0.45, 1, 0, 1, 0.35, 0.35, 0.45, 0, 0.45, 1, 0.55],
  D: [1, 0, 0.45, 0, 0.45, 0.45, 1, 0, 1, 0, 0.45, 0.45, 0, 0.55, 0.7, 0.85],
};

const BASS_PATTERN_A = [0, -1, 0, 1, 0, -1, 0, 2];
const BASS_PATTERN_B = [0, -1, 0, 1, 0, 2, 1, 0];

const MENU_BAR_SPECS = [
  { chord: 'Dm', snare: 'A', melody: [[0, 62, 1], [1, 65, 0.5], [1.5, 69, 1.5], [3, 67, 0.5], [3.5, 65, 0.5]] },
  { chord: 'Dm', snare: 'A', melody: [[0, 64, 1], [1, 62, 1], [2, 57, 2]] },
  { chord: 'Bb', snare: 'B', melody: [[0, 70, 1.5], [1.5, 69, 0.5], [2, 67, 1], [3, 65, 1]] },
  { chord: 'Bb', snare: 'B', melody: [[0, 62, 1], [1, 65, 0.5], [1.5, 67, 0.5], [2, 65, 2]] },
  { chord: 'F', snare: 'A', melody: [[0, 72, 1.5], [1.5, 69, 0.5], [2, 65, 1], [3, 67, 1]] },
  { chord: 'F', snare: 'A', melody: [[0, 69, 1], [1, 72, 1], [2, 69, 2]] },
  { chord: 'C', snare: 'C', melody: [[0, 67, 1], [1, 64, 0.5], [1.5, 67, 0.5], [2, 72, 1.5], [3.5, 70, 0.5]] },
  { chord: 'C', snare: 'D', melody: [[0, 69, 1], [1, 67, 1], [2, 64, 2]] },
  { chord: 'Dm', snare: 'B', melody: [[0, 62, 1], [1, 65, 0.5], [1.5, 69, 1.5], [3, 70, 0.5], [3.5, 69, 0.5]] },
  { chord: 'Dm', snare: 'B', melody: [[0, 65, 1], [1, 64, 0.5], [1.5, 62, 2.5]] },
  { chord: 'Gm', snare: 'A', melody: [[0, 67, 1.5], [1.5, 70, 0.5], [2, 69, 1], [3, 67, 1]] },
  { chord: 'Gm', snare: 'A', melody: [[0, 62, 1], [1, 67, 1], [2, 70, 2]] },
  { chord: 'A', snare: 'C', melody: [[0, 69, 1.5], [1.5, 73, 0.5], [2, 76, 1], [3, 74, 1]] },
  { chord: 'A', snare: 'C', melody: [[0, 73, 1], [1, 69, 1], [2, 64, 2]] },
  { chord: 'Dm', snare: 'A', melody: [[0, 74, 1.5], [1.5, 69, 0.5], [2, 65, 1], [3, 67, 1]] },
  { chord: 'Dm', snare: 'D', melody: [[0, 69, 1], [1, 65, 0.5], [1.5, 64, 0.5], [2, 62, 2]] },
];

export const MENU_BARS = Object.freeze(MENU_BAR_SPECS.map((spec, i) => Object.freeze({
  chord: MENU_CHORDS[spec.chord],
  snare: SNARE_PATTERNS[spec.snare],
  bassPattern: i % 2 ? BASS_PATTERN_B : BASS_PATTERN_A,
  melody: spec.melody,
})));

// ---------------- 山行：自适应环境配乐《山脊呼吸》 ----------------
export const FIELD_TITLE = '山脊呼吸';
export const FIELD_BEAT = 1.25; // 48 BPM，8 拍一乐句
export const FIELD_STEP = FIELD_BEAT / 2; // 八分音符网格
export const FIELD_PHRASE_SECONDS = FIELD_BEAT * 8;

const FIELD_WARM_SCALE = [62, 64, 66, 69, 71, 74, 76, 78]; // D 大调五声
const FIELD_TENSE_SCALE = [62, 65, 67, 69, 72, 74, 77, 79]; // D 小调五声
const FIELD_WARM_CHORDS = [[50, 57, 64, 69], [47, 54, 59, 66], [43, 50, 57, 62], [45, 52, 57, 64]];
const FIELD_TENSE_CHORDS = [[50, 57, 62, 65], [46, 53, 58, 62], [43, 50, 55, 58], [45, 52, 57, 61]];
const FIELD_MOTIFS = [
  [[0, 0], [1.5, 3], [3, 2], [4.5, 1], [6, 0]],
  [[0, 3], [1, 4], [2.5, 3], [4, 2], [5.5, 1], [7, 0]],
  [[0, 2], [1.5, 1], [3, 0], [4.5, 3], [6, 2]],
  [[0, 4], [1.5, 3], [3, 2], [4, 1], [5.5, 0], [7, 1]],
];

export class MusicDirector {
  constructor(options = {}) {
    this.supported = typeof (options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext) === 'function';
    this._AudioContext = options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext || null;
    this.enabled = options.enabled !== false;
    this.muted = !!options.muted;
    this.paused = !!options.paused;
    this.volume = clamp(num(options.volume, 0.72), 0, 1);
    this.mode = options.mode === 'field' ? 'field' : 'menu';
    this.menuProcedural = options.menuProcedural !== false;
    this.closed = false;
    this.failed = false;
    this.ctx = null;
    this._manual = !!options.manual;
    this._timer = null;
    this._sources = [];
    this._persistentNodes = [];
    this._nodes = {};
    this._noiseBuf = null;
    this._scheduled = 0;
    this._voiceCount = 0;
    this._menuStep = 0;
    this._fieldStep = 0;
    this._nextMenuTime = 0;
    this._nextFieldTime = 0;
    this._lastFieldUpdate = -1;
    this._field = { tension: 0, night: 0, inTent: false, finished: false };
  }

  get debugState() {
    const gain = (key) => {
      const n = this._nodes[key];
      return n && n.gain ? +Number(n.gain.value).toFixed(4) || 0 : 0;
    };
    return {
      supported: this.supported,
      failed: this.failed,
      closed: this.closed,
      enabled: this.enabled,
      muted: this.muted,
      paused: this.paused,
      contextState: this.ctx?.state || (this.supported ? 'uninitialized' : 'unsupported'),
      mode: this.mode,
      volume: this.volume,
      masterGain: gain('master'),
      menu: {
        gain: gain('menuBus'),
        step: this._menuStep,
        bar: Math.floor(this._menuStep / 16) % MENU_BARS.length,
        bpm: MENU_BPM,
        procedural: this.menuProcedural,
      },
      field: {
        gain: gain('fieldBus'),
        phrase: Math.floor(this._fieldStep / 16),
        tension: +this._field.tension.toFixed(3),
        night: +this._field.night.toFixed(3),
        inTent: this._field.inTent,
        finished: this._field.finished,
      },
      scheduled: this._scheduled,
      voices: this._voiceCount,
    };
  }

  _audible() {
    return this.enabled && !this.muted && !this.paused && !this.closed;
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.enabled && !this.closed) this.resume();
    this._applyMaster();
    this._applyModeGains();
    return this.enabled;
  }

  setMuted(muted) {
    this.muted = !!muted;
    this._applyMaster();
    this._applyModeGains();
    return this.muted;
  }

  setPaused(paused) {
    this.paused = !!paused;
    this._applyMaster();
    this._applyModeGains();
    if (!this.paused && this.enabled && !this.muted && this.ctx?.state === 'suspended') {
      try { this.ctx.resume?.(); } catch { /* 等待下一次手势 */ }
    }
    return this.paused;
  }

  setVolume(volume) {
    this.volume = clamp(num(volume, this.volume), 0, 1);
    this._applyMaster();
    return this.volume;
  }

  setMenuProcedural(on) {
    this.menuProcedural = !!on;
    if (!this.menuProcedural) {
      this._menuStep = 0;
      this._nextMenuTime = 0;
    }
    this._pump();
    return this.menuProcedural;
  }

  setMode(mode) {
    const next = mode === 'field' ? 'field' : 'menu';
    if (this.mode === next) return this.mode;
    this.mode = next;
    this._menuStep = 0;
    this._fieldStep = 0;
    this._nextMenuTime = 0;
    this._nextFieldTime = 0;
    this._applyModeGains();
    if (next === 'field') this._applyFieldState(this.ctx?.currentTime || 0);
    this._pump();
    return this.mode;
  }

  update(state = {}) {
    if (this.closed) return;
    const s = state && typeof state === 'object' ? state : {};
    if (Number.isFinite(Number(s.tension))) this._field.tension = clamp(Number(s.tension), 0, 1);
    if (Number.isFinite(Number(s.night))) this._field.night = clamp(Number(s.night), 0, 1);
    if (typeof s.inTent === 'boolean') this._field.inTent = s.inTent;
    if (typeof s.finished === 'boolean') this._field.finished = s.finished;
    if (!this.ctx || this.failed || this.mode !== 'field') return;
    const now = this.ctx.currentTime || 0;
    if (now - this._lastFieldUpdate < 0.25) return;
    this._lastFieldUpdate = now;
    this._applyFieldState(now);
  }

  resume() {
    if (this.closed || !this.supported) return Promise.resolve(false);
    if (!this._ensureContext()) return Promise.resolve(false);
    this._applyMaster();
    this._applyModeGains();
    const ctx = this.ctx;
    let pending = null;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') pending = ctx.resume();
    } catch { /* 自动播放限制下保持静默 */ }
    this._startTimer();
    const settle = () => {
      this._pump();
      return ctx.state === 'running';
    };
    if (pending && typeof pending.then === 'function') {
      return Promise.race([
        pending.then(settle, () => false),
        new Promise((resolve) => setTimeout(() => resolve(settle()), 500)),
      ]);
    }
    return Promise.resolve(settle());
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    for (const src of this._sources) {
      try { src.stop(); } catch { /* 已停止 */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    this._sources.length = 0;
    for (const node of [...Object.values(this._nodes), ...this._persistentNodes]) {
      try { node?.disconnect?.(); } catch { /* ignore */ }
    }
    this._persistentNodes.length = 0;
    try { this.ctx?.close?.(); } catch { /* ignore */ }
  }

  // ---------------- 内部：建图 ----------------
  _ensureContext() {
    if (this.ctx) return true;
    if (!this._AudioContext || this.closed) return false;
    try {
      this.ctx = new this._AudioContext();
    } catch {
      this.failed = true;
      this.supported = false;
      return false;
    }
    try {
      this._buildGraph();
      return true;
    } catch {
      this.failed = true;
      try { this.ctx?.close?.(); } catch { /* ignore */ }
      this.ctx = null;
      return false;
    }
  }

  _osc(type, freq) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    if (osc.frequency) osc.frequency.value = freq;
    return osc;
  }

  _gain(value = 0) {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  _filter(type, freq, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  _chain(nodes) {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
    return nodes[nodes.length - 1];
  }

  _makeNoiseBuffer(seconds = 1) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate || 44100;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makeImpulse(seconds = 2.2, decay = 2.6) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate || 44100;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = ctx.createBuffer(2, len, rate);
    const attack = Math.max(1, Math.floor(rate * 0.008));
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const fade = Math.pow(1 - i / len, decay);
        const env = i < attack ? i / attack : 1;
        data[i] = (Math.random() * 2 - 1) * fade * env;
      }
    }
    return buf;
  }

  _buildGraph() {
    const ctx = this.ctx;
    const master = this._gain(0);
    this._nodes.master = master;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      if (comp.threshold) comp.threshold.value = -18;
      if (comp.knee) comp.knee.value = 16;
      if (comp.ratio) comp.ratio.value = 3;
      if (comp.attack) comp.attack.value = 0.004;
      if (comp.release) comp.release.value = 0.25;
      master.connect(comp);
      comp.connect(ctx.destination);
      this._nodes.compressor = comp;
    } else {
      master.connect(ctx.destination);
    }

    this._noiseBuf = this._makeNoiseBuffer(1);
    const convolver = ctx.createConvolver();
    convolver.buffer = this._makeImpulse(2.2, 2.6);
    const reverbOut = this._gain(0.85);
    convolver.connect(reverbOut);
    reverbOut.connect(master);
    this._nodes.convolver = convolver;
    this._nodes.reverbOut = reverbOut;

    const menuBus = this._gain(0);
    menuBus.connect(master);
    const menuVerb = this._gain(0.18);
    menuBus.connect(menuVerb);
    menuVerb.connect(convolver);
    this._nodes.menuBus = menuBus;
    this._nodes.menuVerb = menuVerb;

    const fieldBus = this._gain(0);
    fieldBus.connect(master);
    const fieldVerb = this._gain(0.34);
    fieldBus.connect(fieldVerb);
    fieldVerb.connect(convolver);
    const fieldTone = this._filter('lowpass', 1750, 0.6);
    fieldTone.connect(fieldBus);
    const fieldPadFilter = this._filter('lowpass', 1300, 0.5);
    fieldPadFilter.connect(fieldTone);
    const fieldDroneFilter = this._filter('lowpass', 400, 0.7);
    fieldDroneFilter.connect(fieldTone);
    const fieldPluckBus = this._gain(1);
    fieldPluckBus.connect(fieldTone);
    const fieldPadBus = this._gain(1);
    fieldPadBus.connect(fieldPadFilter);
    const fieldDroneBus = this._gain(1);
    fieldDroneBus.connect(fieldDroneFilter);
    Object.assign(this._nodes, {
      fieldBus, fieldVerb, fieldTone, fieldPadFilter, fieldDroneFilter,
      fieldPluckBus, fieldPadBus, fieldDroneBus,
    });

    const addDrone = (type, freq, gain, detune = 0) => {
      const osc = this._osc(type, freq);
      if (osc.detune) osc.detune.value = detune;
      const g = this._gain(gain);
      osc.connect(g);
      g.connect(fieldDroneBus);
      try { osc.start(0); } catch { /* ignore */ }
      this._sources.push(osc);
      this._persistentNodes.push(osc, g);
    };
    addDrone('sine', 73.42, 0.05); // D2
    addDrone('sine', 73.42, 0.03, 7); // 微失谐产生缓慢拍频
    addDrone('sine', 110.0, 0.032); // A2
    addDrone('triangle', 146.83, 0.018); // D3

    const tensionGain = this._gain(0);
    const tensionOsc = this._osc('sine', 65.41); // C2，紧张时压入小二度暗流
    tensionOsc.connect(tensionGain);
    tensionGain.connect(fieldDroneBus);
    try { tensionOsc.start(0); } catch { /* ignore */ }
    this._sources.push(tensionOsc);
    this._persistentNodes.push(tensionOsc, tensionGain);
    this._nodes.tensionGain = tensionGain;

    const airSrc = ctx.createBufferSource();
    airSrc.buffer = this._noiseBuf;
    airSrc.loop = true;
    const airFilter = this._filter('bandpass', 900, 0.55);
    const airGain = this._gain(0.014);
    airSrc.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(fieldTone);
    try { airSrc.start(0); } catch { /* ignore */ }
    this._sources.push(airSrc);
    this._persistentNodes.push(airSrc, airFilter, airGain);
    this._nodes.airGain = airGain;

    this._applyFieldState(ctx.currentTime || 0, true);
  }

  _applyMaster() {
    if (!this.ctx || !this._nodes.master) return;
    const value = this._audible() ? this.volume : 0;
    target(this._nodes.master.gain, value, this.ctx.currentTime || 0, 0.08);
  }

  _applyModeGains() {
    if (!this.ctx || !this._nodes.menuBus) return;
    const now = this.ctx.currentTime || 0;
    const audible = this._audible();
    target(this._nodes.menuBus.gain, audible && this.mode === 'menu' ? 1 : 0, now, 0.25);
    target(this._nodes.fieldBus.gain, audible && this.mode === 'field' ? 1 : 0, now, 0.25);
  }

  _applyFieldState(now, immediate = false) {
    if (!this._nodes.fieldTone) return;
    const f = this._field;
    const tension = f.finished ? Math.min(f.tension, 0.12) : f.tension;
    const shelter = f.inTent ? 0.55 : 1;
    const tc = immediate ? 0.01 : 0.8;
    target(this._nodes.fieldTone.frequency, clamp(1850 - tension * 650 - f.night * 180 - (f.inTent ? 450 : 0), 650, 2200), now, tc);
    target(this._nodes.fieldPadFilter.frequency, clamp(1450 - tension * 750 - (f.inTent ? 250 : 0), 420, 1700), now, tc);
    target(this._nodes.fieldDroneFilter.frequency, clamp(430 - tension * 150, 240, 520), now, tc);
    target(this._nodes.tensionGain?.gain, tension * 0.06 * shelter, now, tc);
    target(this._nodes.airGain?.gain, clamp(0.016 - tension * 0.005, 0.004, 0.02) * shelter, now, tc);
    target(this._nodes.fieldPluckBus?.gain, clamp((1 - tension * 0.4) * shelter * (1 - f.night * 0.15), 0.25, 1), now, tc);
    target(this._nodes.fieldPadBus?.gain, clamp(0.85 + tension * 0.25 - f.night * 0.08, 0.5, 1.15), now, tc);
    target(this._nodes.fieldDroneBus?.gain, clamp(1 - tension * 0.15, 0.6, 1), now, tc);
  }

  _startTimer() {
    if (this._manual || this._timer || this.closed) return;
    this._timer = setInterval(() => this._pump(), 80);
    if (this._timer && typeof this._timer.unref === 'function') this._timer.unref();
  }

  _pump() {
    if (this.closed || !this.ctx || this.failed) return;
    const ctx = this.ctx;
    if (ctx.state !== 'running' || !this._audible()) return;
    const now = ctx.currentTime || 0;
    const horizon = now + 0.3;
    if (this.mode === 'menu') {
      if (!this.menuProcedural) return;
      if (this._nextMenuTime < now + 0.02) this._nextMenuTime = now + 0.08;
      let guard = 0;
      while (this._nextMenuTime < horizon && guard++ < 8) {
        this._scheduleMenuStep(this._menuStep, this._nextMenuTime);
        this._menuStep++;
        this._nextMenuTime += MENU_STEP;
      }
    } else {
      if (this._nextFieldTime < now + 0.02) this._nextFieldTime = now + 0.08;
      let guard = 0;
      while (this._nextFieldTime < horizon && guard++ < 4) {
        this._scheduleFieldStep(this._fieldStep, this._nextFieldTime);
        this._fieldStep++;
        this._nextFieldTime += FIELD_STEP;
      }
    }
  }

  _beginVoice(sources, nodes) {
    this._voiceCount++;
    this._scheduled++;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this._voiceCount = Math.max(0, this._voiceCount - 1);
      for (const node of nodes) {
        try { node?.disconnect?.(); } catch { /* ignore */ }
      }
    };
    for (const src of sources) {
      if (src) src.onended = finish;
    }
  }

  // ---------------- 主界面进行曲 ----------------
  _scheduleMenuStep(step, time) {
    const bar = Math.floor(step / 16) % MENU_BARS.length;
    const pos = step % 16;
    const data = MENU_BARS[bar];
    const snareVel = data.snare[pos];
    if (snareVel > 0) this._snare(time, snareVel);
    if (pos === 0 || pos === 8) this._kick(time, pos === 0 ? 0.62 : 0.48);
    if (pos === 6 && bar % 2 === 1) this._kick(time, 0.3);
    if (pos % 2 === 0) {
      const idx = data.bassPattern[pos / 2];
      if (idx >= 0) {
        const midi = data.chord.bass[idx];
        const vel = (pos === 0 || pos === 8) ? 0.88 : 0.62;
        this._brass(time, midi, MENU_STEP * 2 * 0.78, vel);
      }
    }
    const beat = pos / 4;
    for (const [mBeat, midi, durBeats] of data.melody) {
      if (Math.abs(mBeat - beat) < 0.001) {
        this._horn(time, midi, durBeats * MENU_BEAT * 0.92, 0.8);
      }
    }
    if (pos === 0 && bar % 2 === 0) {
      this._menuPad(time, data.chord.pad, MENU_BEAT * 8, 0.9);
    }
  }

  _snare(time, accent = 1) {
    const ctx = this.ctx;
    const bus = this._nodes.menuBus;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    const bp = this._filter('bandpass', 1900, 0.75);
    const g = this._gain(0.0001);
    setParam(g.gain, 0.0001, time);
    exp(g.gain, 0.28 * accent, time + 0.003);
    exp(g.gain, 0.0001, time + 0.11 + 0.05 * accent);
    src.connect(bp);
    bp.connect(g);
    g.connect(bus);
    src.start(time);
    src.stop(time + 0.2);

    const body = this._osc('triangle', 180);
    setParam(body.frequency, 180, time);
    exp(body.frequency, 120, time + 0.08);
    const bg = this._gain(0.0001);
    setParam(bg.gain, 0.0001, time);
    exp(bg.gain, 0.12 * accent, time + 0.004);
    exp(bg.gain, 0.0001, time + 0.12);
    body.connect(bg);
    bg.connect(bus);
    body.start(time);
    body.stop(time + 0.14);
    this._beginVoice([src, body], [src, bp, g, body, bg]);
  }

  _kick(time, vel = 0.6) {
    const osc = this._osc('sine', 120);
    setParam(osc.frequency, 120, time);
    exp(osc.frequency, 42, time + 0.22);
    const g = this._gain(0.0001);
    setParam(g.gain, 0.0001, time);
    exp(g.gain, 0.5 * vel, time + 0.008);
    exp(g.gain, 0.0001, time + 0.34);
    osc.connect(g);
    g.connect(this._nodes.menuBus);
    osc.start(time);
    osc.stop(time + 0.36);
    this._beginVoice([osc], [osc, g]);
  }

  _brass(time, midi, dur, vel = 0.7) {
    const ctx = this.ctx;
    const filter = this._filter('lowpass', 1000, 1.1);
    const g = this._gain(0.0001);
    const sources = [];
    const nodes = [filter, g];
    for (const [detune, scale] of [[-6, 1], [6, 0.85]]) {
      const osc = this._osc('sawtooth', mtof(midi));
      if (osc.detune) osc.detune.value = detune;
      const og = this._gain(scale);
      osc.connect(og);
      og.connect(filter);
      sources.push(osc);
      nodes.push(osc, og);
    }
    filter.connect(g);
    g.connect(this._nodes.menuBus);
    const peak = 0.085 * vel;
    setParam(filter.frequency, 1150, time);
    exp(filter.frequency, 520, time + Math.min(0.22, dur));
    setParam(g.gain, 0.0001, time);
    exp(g.gain, peak, time + 0.028);
    linear(g.gain, peak * 0.72, time + 0.11);
    setParam(g.gain, peak * 0.72, time + Math.max(0.12, dur - 0.06));
    linear(g.gain, 0.0001, time + dur + 0.1);
    for (const osc of sources) {
      osc.start(time);
      osc.stop(time + dur + 0.14);
    }
    this._beginVoice(sources, nodes);
  }

  _horn(time, midi, dur, vel = 0.8) {
    const filter = this._filter('lowpass', 1700, 0.9);
    const g = this._gain(0.0001);
    const sources = [];
    const nodes = [filter, g];
    for (const [type, detune, scale] of [['sawtooth', -4, 0.85], ['triangle', 5, 0.9]]) {
      const osc = this._osc(type, mtof(midi));
      if (osc.detune) osc.detune.value = detune;
      const og = this._gain(scale);
      osc.connect(og);
      og.connect(filter);
      sources.push(osc);
      nodes.push(osc, og);
    }
    filter.connect(g);
    g.connect(this._nodes.menuBus);
    const peak = 0.07 * vel;
    setParam(filter.frequency, 950, time);
    exp(filter.frequency, 1550, time + 0.16);
    setParam(g.gain, 0.0001, time);
    exp(g.gain, peak, time + 0.055);
    linear(g.gain, peak * 0.78, time + 0.18);
    setParam(g.gain, peak * 0.78, time + Math.max(0.2, dur - 0.12));
    linear(g.gain, 0.0001, time + dur + 0.16);
    for (const osc of sources) {
      osc.start(time);
      osc.stop(time + dur + 0.2);
    }
    this._beginVoice(sources, nodes);
  }

  _menuPad(time, notes, dur, vel = 0.9) {
    const filter = this._filter('lowpass', 620, 0.7);
    const g = this._gain(0.0001);
    const sources = [];
    const nodes = [filter, g];
    for (const midi of notes) {
      const osc = this._osc('sawtooth', mtof(midi));
      if (osc.detune) osc.detune.value = midi % 2 ? 4 : -4;
      osc.connect(filter);
      sources.push(osc);
      nodes.push(osc);
    }
    filter.connect(g);
    g.connect(this._nodes.menuBus);
    const peak = 0.024 * vel;
    setParam(g.gain, 0.0001, time);
    exp(g.gain, peak, time + 0.55);
    setParam(g.gain, peak, time + Math.max(0.6, dur - 0.45));
    linear(g.gain, 0.0001, time + dur + 0.55);
    for (const osc of sources) {
      osc.start(time);
      osc.stop(time + dur + 0.7);
    }
    this._beginVoice(sources, nodes);
  }

  // ---------------- 山行环境配乐 ----------------
  _scheduleFieldStep(step, time) {
    const phrase = Math.floor(step / 16);
    const pos = step % 16;
    const phraseIdx = phrase % 4;
    const tense = this._field.tension > 0.5 && !this._field.finished;
    const scale = tense ? FIELD_TENSE_SCALE : FIELD_WARM_SCALE;
    const chords = tense ? FIELD_TENSE_CHORDS : FIELD_WARM_CHORDS;
    if (pos === 0) this._fieldPad(time, chords[phraseIdx], FIELD_PHRASE_SECONDS, 0.9);
    const motif = FIELD_MOTIFS[phraseIdx];
    for (const [beat, degree] of motif) {
      if (Math.round(beat * 2) !== pos) continue;
      const midi = scale[degree % scale.length];
      const vel = (0.9 - this._field.tension * 0.3) * (this._field.inTent ? 0.75 : 1);
      const pan = Math.sin(phrase * 1.7 + degree * 2.1) * 0.32;
      this._pluck(time, midi, vel, pan);
    }
  }

  _fieldPad(time, notes, dur, vel = 0.9) {
    const filter = this._filter('lowpass', 900, 0.5);
    const g = this._gain(0.0001);
    const sources = [];
    const nodes = [filter, g];
    for (const midi of notes) {
      for (const [type, detune, scale] of [['triangle', -3, 1], ['sine', 4, 0.7]]) {
        const osc = this._osc(type, mtof(midi));
        if (osc.detune) osc.detune.value = detune;
        const og = this._gain(scale);
        osc.connect(og);
        og.connect(filter);
        sources.push(osc);
        nodes.push(osc, og);
      }
    }
    filter.connect(g);
    g.connect(this._nodes.fieldPadBus);
    const peak = 0.016 * vel;
    setParam(g.gain, 0.0001, time);
    exp(g.gain, peak, time + 2.4);
    setParam(g.gain, peak, time + Math.max(2.5, dur - 2.2));
    linear(g.gain, 0.0001, time + dur + 3.4);
    for (const osc of sources) {
      osc.start(time);
      osc.stop(time + dur + 3.6);
    }
    this._beginVoice(sources, nodes);
  }

  _pluck(time, midi, vel = 0.8, pan = 0) {
    const ctx = this.ctx;
    const freq = mtof(midi);
    const osc1 = this._osc('triangle', freq);
    const osc2 = this._osc('sine', freq * 2.002);
    const harmonic = this._gain(0.22);
    const filter = this._filter('lowpass', 2600, 0.8);
    const g = this._gain(0.0001);
    osc1.connect(filter);
    osc2.connect(harmonic);
    harmonic.connect(filter);
    filter.connect(g);
    const nodes = [osc1, osc2, harmonic, filter, g];
    let tail = g;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -0.6, 0.6);
      g.connect(panner);
      nodes.push(panner);
      tail = panner;
    }
    tail.connect(this._nodes.fieldPluckBus);
    const peak = 0.11 * vel;
    setParam(g.gain, 0.0001, time);
    exp(g.gain, peak, time + 0.012);
    exp(g.gain, 0.0001, time + 2.6);
    osc1.start(time);
    osc1.stop(time + 2.7);
    osc2.start(time);
    osc2.stop(time + 2.7);
    this._beginVoice([osc1, osc2], nodes);
  }
}
