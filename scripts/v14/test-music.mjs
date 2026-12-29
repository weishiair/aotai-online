// 原创配乐模块离线单测：用最小 WebAudio mock 验证排程、模式切换、静音与清理。
import assert from 'node:assert/strict';
import {
  MusicDirector, MENU_BARS, MENU_BPM, MENU_TITLE, FIELD_TITLE, FIELD_PHRASE_SECONDS,
} from '../../public/js/music-v14.js';

class MockParam {
  constructor(value = 0) { this.value = value; this.events = []; }
  setValueAtTime(value, time) { this.value = value; this.events.push(['set', value, time]); }
  linearRampToValueAtTime(value, time) { this.value = value; this.events.push(['linear', value, time]); }
  exponentialRampToValueAtTime(value, time) {
    if (!(value > 0)) throw new Error('exponential target must be positive');
    this.value = value;
    this.events.push(['exp', value, time]);
  }
  setTargetAtTime(value, time, tc) { this.value = value; this.events.push(['target', value, time, tc]); }
  cancelScheduledValues(time) { this.events.push(['cancel', time]); }
}

class MockNode {
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    this.gain = new MockParam(1);
    this.frequency = new MockParam(440);
    this.detune = new MockParam(0);
    this.Q = new MockParam(1);
    this.pan = new MockParam(0);
    this.threshold = new MockParam(0);
    this.knee = new MockParam(0);
    this.ratio = new MockParam(1);
    this.attack = new MockParam(0);
    this.release = new MockParam(0);
    this.connections = [];
    this.disconnected = false;
    this.started = false;
    this.stopped = false;
    this.buffer = null;
    this.loop = false;
    this.onended = null;
  }
  connect(dest) { this.connections.push(dest); return dest; }
  disconnect() { this.disconnected = true; }
  start(time = 0) { this.started = true; this.startTime = time; }
  stop(time = 0) { this.stopped = true; this.stopTime = time; }
}

class MockBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(channel) { return this.data[channel]; }
}

class MockAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.destination = new MockNode(this, 'destination');
    this.nodes = [];
    this.resumeCount = 0;
    this.closeCount = 0;
  }
  _node(kind) {
    const node = new MockNode(this, kind);
    this.nodes.push(node);
    return node;
  }
  createGain() { return this._node('gain'); }
  createOscillator() { return this._node('oscillator'); }
  createBiquadFilter() { return this._node('filter'); }
  createBufferSource() { return this._node('bufferSource'); }
  createStereoPanner() { return this._node('panner'); }
  createDynamicsCompressor() { return this._node('compressor'); }
  createConvolver() { return this._node('convolver'); }
  createBuffer(channels, length, sampleRate) { return new MockBuffer(channels, length, sampleRate); }
  resume() { this.resumeCount++; this.state = 'running'; return Promise.resolve(); }
  close() { this.closeCount++; this.state = 'closed'; return Promise.resolve(); }
}

// 1. 乐谱数据完整性：原创 16 小节，全部音符在合理 MIDI 范围。
assert.equal(MENU_TITLE, '铁脊');
assert.equal(FIELD_TITLE, '山脊呼吸');
assert.equal(MENU_BPM, 104);
assert.equal(MENU_BARS.length, 16);
assert.equal(FIELD_PHRASE_SECONDS, 10);
for (const [i, bar] of MENU_BARS.entries()) {
  assert.equal(bar.snare.length, 16, `第 ${i + 1} 小节军鼓网格应为 16 步`);
  assert.equal(bar.bassPattern.length, 8, `第 ${i + 1} 小节低音网格应为 8 步`);
  assert.ok(bar.chord.bass.length >= 3 && bar.chord.pad.length >= 3, `第 ${i + 1} 小节和弦不完整`);
  for (const midi of [...bar.chord.bass, ...bar.chord.pad, ...bar.melody.map((m) => m[1])]) {
    assert.ok(Number.isFinite(midi) && midi >= 21 && midi <= 108, `第 ${i + 1} 小节存在非法音高 ${midi}`);
  }
  for (const [beat, , dur] of bar.melody) {
    assert.ok(beat >= 0 && beat < 4 && dur > 0 && beat + dur <= 4.01, `第 ${i + 1} 小节旋律越界`);
  }
}

// 2. 不支持 WebAudio 时静默降级。
if (typeof globalThis.AudioContext === 'undefined') {
  const silent = new MusicDirector({ AudioContext: undefined, manual: true });
  assert.equal(silent.supported, false);
  assert.equal(await silent.resume(), false);
  assert.equal(silent.debugState.contextState, 'unsupported');
  silent.close();
}

// 3. 菜单进行曲排程、静音、开关与音量。
const ctx = new MockAudioContext();
const music = new MusicDirector({
  AudioContext: class { constructor() { return ctx; } },
  manual: true,
  mode: 'menu',
  volume: 0.72,
});
assert.equal(music.supported, true);
assert.equal(await music.resume(), true);
assert.equal(ctx.state, 'running');
assert.equal(music.debugState.contextState, 'running');
assert.equal(music.debugState.menu.gain, 1);
assert.equal(music.debugState.masterGain, 0.72);
ctx.currentTime = 0.2;
music._pump();
assert.ok(music.debugState.scheduled > 0, '菜单模式应排入音符');
assert.ok(music.debugState.menu.step >= 2, '应推进 16 分音符步进');
for (let i = 0; i < 24; i++) {
  ctx.currentTime += 0.25;
  music._pump();
}
assert.ok(music.debugState.menu.step > 16, '排程应跨过至少一小节');
assert.ok(music.debugState.scheduled > 30, '应持续产生多声部音符');

// 外部主界面曲目启用时暂停原创进行曲，失败回退时恢复。
const beforeSuppress = music.debugState.scheduled;
music.setMenuProcedural(false);
ctx.currentTime += 0.5;
music._pump();
assert.equal(music.debugState.scheduled, beforeSuppress, '外部曲目启用时不应叠加原创进行曲');
assert.equal(music.debugState.menu.procedural, false);
music.setMenuProcedural(true);
ctx.currentTime += 0.5;
music._pump();
assert.ok(music.debugState.scheduled > beforeSuppress, '回退时应恢复原创进行曲');
assert.equal(music.debugState.menu.procedural, true);

music.setMuted(true);
assert.equal(music.debugState.muted, true);
assert.equal(music.debugState.masterGain, 0);
assert.equal(music.debugState.menu.gain, 0);
const mutedCount = music.debugState.scheduled;
ctx.currentTime += 1;
music._pump();
assert.equal(music.debugState.scheduled, mutedCount, '静音时不应继续排程');
music.setMuted(false);
assert.equal(music.debugState.masterGain, 0.72);
assert.equal(music.debugState.menu.gain, 1);
music._pump();
assert.ok(music.debugState.scheduled > mutedCount, '解除静音后恢复排程');

music.setEnabled(false);
assert.equal(music.debugState.enabled, false);
assert.equal(music.debugState.masterGain, 0);
assert.equal(music.debugState.menu.gain, 0);
music.setEnabled(true);
assert.equal(music.debugState.enabled, true);
assert.equal(music.debugState.masterGain, 0.72);
music.setVolume(0.5);
assert.equal(music.debugState.masterGain, 0.5);
music.setVolume(0.72);

// 4. 切换到山行环境配乐，并验证自适应参数与暂停。
const beforeField = music.debugState.scheduled;
music.setMode('field');
assert.equal(music.debugState.mode, 'field');
assert.equal(music.debugState.menu.gain, 0);
assert.equal(music.debugState.field.gain, 1);
ctx.currentTime += 0.2;
music._pump();
assert.ok(music.debugState.scheduled > beforeField, '山行模式应排入持续音与乐句');
music.update({ tension: 0.9, night: 0.6, inTent: true, finished: false });
ctx.currentTime += 0.4;
music.update({ tension: 0.9, night: 0.6, inTent: true, finished: false });
const field = music.debugState.field;
assert.equal(field.tension, 0.9);
assert.equal(field.night, 0.6);
assert.equal(field.inTent, true);
assert.equal(field.finished, false);
assert.ok(music._nodes.fieldTone.frequency.value < 1200, '风雨与帐内应压低音色');
assert.ok(music._nodes.tensionGain.gain.value > 0, '紧张层应打开');

music.setPaused(true);
assert.equal(music.debugState.paused, true);
assert.equal(music.debugState.masterGain, 0);
assert.equal(music.debugState.field.gain, 0);
const pausedCount = music.debugState.scheduled;
ctx.currentTime += 1;
music._pump();
assert.equal(music.debugState.scheduled, pausedCount, '暂停时不应排程');
music.setPaused(false);
assert.equal(music.debugState.masterGain, 0.72);
assert.equal(music.debugState.field.gain, 1);

music.update({ finished: true, tension: 0.9, night: 0.2, inTent: false });
ctx.currentTime += 0.4;
music.update({ finished: true, tension: 0.9, night: 0.2, inTent: false });
assert.ok(music._nodes.tensionGain.gain.value < 0.02, '结算后应收起紧张层');
assert.equal(music.debugState.field.finished, true);

// 5. 清理后停止并释放上下文。
music.close();
assert.equal(music.closed, true);
assert.equal(ctx.closeCount, 1);
assert.equal(ctx.state, 'closed');
assert.equal(music.debugState.closed, true);

console.log('PASS music-v14: 16 小节原创进行曲、自适应山行配乐、静音/开关/暂停与清理');
