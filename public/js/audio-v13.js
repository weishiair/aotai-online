// v1.3 程序化环境声与叙事空间声景（WebAudio，零外部音频文件、零 DOM 控件访问）。
// 设计原则：
// - 所有循环源、振荡器、滤波、StereoPanner、Gain 节点在首次建图时一次性创建，update 期间绝不新建节点；
// - 脚步、心跳、帐布抖动、灯壳蜂鸣均通过对常驻节点的 AudioParam 包络触发，复用而不叠加；
// - 静音（setMuted(true) 或 state.muted=true）立即把所有音量参数归零；
// - 远处含混声是重度低通（<280Hz）的风谷回响，不使用真人录音、不模仿 SOS 节奏或人声求救。
import { STORY_NODES } from '../shared/sites.js';
import { WAYPOINTS } from '../shared/mountain.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TWO_PI = Math.PI * 2;

// 鞋底擦过地面的频段、相对音量和时长。只有松散碎石另加弹落声。
const SCUFF = {
  grass:  { hz: 2150, level: .29, duration: .29 },
  dirt:   { hz: 820,  level: .34, duration: .16 },
  gravel: { hz: 1350, level: .43, duration: .20 },
  rock:   { hz: 1580, level: .32, duration: .12 },
  wood:   { hz: 640,  level: .37, duration: .11 },
  snow:   { hz: 470,  level: .33, duration: .26 },
  ice:    { hz: 3200, level: .44, duration: .23 },
};

// 灯类叙事节点（lampShell 与 figureLamp）
const LAMP_NODES = STORY_NODES.filter((n) => n.kind === 'lampShell' || n.kind === 'figureLamp');
// 帐篷叙事节点（tornTent）
const TENT_NODES = STORY_NODES.filter((n) => n.kind === 'tornTent');
// 遇难者与遗物线索（触发压低非必要环境声与低呼吸/空旷静默）
const RELIC_NODES = STORY_NODES.filter((n) =>
  ['tornTent', 'figure', 'figureLamp', 'cloth', 'figureSit', 'memorialStone'].includes(n.kind));

export class NarrativeAudio {
  constructor(options = {}) {
    this.ctx = null;
    this.closed = false;
    this.muted = false;
    this.resumed = false;
    this.failed = false;
    this.supported = typeof (options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext) === 'function';
    this._AudioContext = options.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext || null;

    this.nodeCount = 0;
    this.sources = [];
    this._nodes = {};
    this._noiseBuf = null;
    this._brownBuf = null;

    // 平滑状态（JS 侧积分，避免依赖 requestAnimationFrame 或动画帧）
    this._clock = 0;
    this._windGain = 0.05;
    this._windFreq = 380;
    this._fireGain = 0;
    this._clothGain = 0;
    this._clothFreq = 850;
    this._lampGain = 0;
    this._lampFreq = 104;
    this._breathGain = 0;
    this._voidGain = 0;
    this._distantGain = 0;
    this._quietMix = 0;
    this._footPanVal = -0.14;
    this._footLastAt = -10;
    this._stepAccum = 0;
    this._lastPhaseIdx = null;
    this._slipStep = -1;
    this._slipSurface = null;
    this._heartTimer = 0;
    this._heartLastAt = -10;
    this._distantNextAt = 11;
    this._distantUntil = -1;
    this._distantPan = 0.4;
    this._cueGainNow = 0;
    this._cueLastAt = -10;
    this._cueKind = '';
    this._cuePan = 0;
    this._stoveGain = 0;
    this._boilGain = 0;
    this._tentFxLastAt = -10;

    // 当前帧调试快照数值
    this._info = {
      weatherMix: 0, nightMix: 0, nearCamp: false, relicProximity: 0,
      clothDist: Infinity, clothPan: 0, lampDist: Infinity, lampPan: 0, lampId: null,
      relicId: null, relicDist: Infinity, distantActive: false,
      mutedAllZero: false,
    };

    if (options.muted === true) this.muted = true;
    // 构造时尝试建图（浏览器手势前 ctx 可能为 suspended，属正常，resume() 恢复）；
    // 若环境不支持 WebAudio 或构造抛错，保持纯 JS 静音降级，不抛异常。
    if (this.supported) this._ensureContext();
  }

  get debug() { return this.debugState; }

  get debugState() {
    const g = (name) => {
      const n = this._nodes[name];
      return n && n.gain ? Number(n.gain.value) || 0 : 0;
    };
    return {
      supported: this.supported,
      failed: this.failed,
      closed: this.closed,
      muted: this.muted,
      contextState: this.ctx?.state || (this.supported ? 'uninitialized' : 'unsupported'),
      resumed: this.resumed,
      nodeCount: this.nodeCount,
      persistentSources: this.sources.length,
      clock: +this._clock.toFixed(3),
      wind: { gain: +g('windGain').toFixed(5), cutoff: +this._windFreq.toFixed(1), suppressed: +this._quietMix.toFixed(3) },
      thunder: { gain: +g('thunderGain').toFixed(5) },
      camp: { gain: +g('fireGain').toFixed(5), near: this._info.nearCamp },
      footstep: { gain: +g('footGain').toFixed(5), lastAt: +this._footLastAt.toFixed(3), pan: +this._footPanVal.toFixed(3) },
      slip: { step: this._slipStep, surface: this._slipSurface, scrape: g('scrapeGain'), impacts: g('gravelGain') },
      heart: { gain: +g('heartGain').toFixed(5), lastAt: +this._heartLastAt.toFixed(3), timer: +this._heartTimer.toFixed(3) },
      tentFlap: {
        gain: +g('clothGain').toFixed(5), dist: +this._info.clothDist.toFixed(2),
        pan: +this._info.clothPan.toFixed(3), audible: g('clothGain') > 0.0005 && !this.muted,
      },
      lampBuzz: {
        gain: +g('lampGain').toFixed(5), dist: +this._info.lampDist.toFixed(2),
        pan: +this._info.lampPan.toFixed(3), sourceId: this._info.lampId, audible: g('lampGain') > 0.0005 && !this.muted,
      },
      breath: { gain: +g('breathGain').toFixed(5), voidGain: +g('voidGain').toFixed(5) },
      quiet: { mix: +this._quietMix.toFixed(3), relicId: this._info.relicId, relicDist: +this._info.relicDist.toFixed(2) },
      distant: {
        gain: +g('distantGain').toFixed(5), active: this._info.distantActive,
        pan: +this._distantPan.toFixed(3), humanSOS: false, lowpassHz: 260,
      },
      nightMix: +this._info.nightMix.toFixed(3),
      weatherMix: +this._info.weatherMix.toFixed(3),
      stove: { gain: +g('stoveGain').toFixed(5), targetGain: +this._stoveGain.toFixed(5), boilGain: +g('boilGain').toFixed(5), targetBoil: +this._boilGain.toFixed(5) },
      tentFx: { gain: +g('tentFxGain').toFixed(5), lastAt: +this._tentFxLastAt.toFixed(3) },
      cue: { kind: this._cueKind, gain: +g('cueGain').toFixed(5), pan: +this._cuePan.toFixed(3), count: this._cueCount || 0 },
    };
  }

  // 轻量提示音（供 main 调用，如 'clue' / 'hazard'）：复用常驻 cueOsc/cueNoise 节点包络触发，不新建节点。
  playCue(kind = 'clue', options = {}) {
    if (this.closed || this.muted) return false;
    if (!this._ensureContext()) return false;
    const k = String(kind || 'clue');
    const t = this._clock;
    // 同类提示 0.45s 内不重复触发，避免连发叠加
    if (k === this._cueKind && t - this._cueLastAt < 0.45) return false;
    this._cueKind = k;
    this._cueLastAt = t;
    this._cueCount = (this._cueCount || 0) + 1;
    this._cuePan = clamp(Number.isFinite(options?.pan) ? options.pan : 0, -0.85, 0.85);
    this._scheduleCue(this.ctx.currentTime || 0, k);
    return true;
  }

  resume() {
    if (this.closed) return Promise.resolve(false);
    if (!this._ensureContext()) return Promise.resolve(false);
    this.resumed = true;
    try {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        const p = this.ctx.resume();
        // 自动播放策略未放行时，部分浏览器 resume Promise 会一直 pending：
        // 加 400ms 兜底超时，避免调用方 await resume() 永久挂起。
        if (p && typeof p.then === 'function') {
          return Promise.race([
            p.then(() => this.ctx?.state === 'running', () => false),
            new Promise((r) => setTimeout(() => r(this.ctx?.state === 'running'), 400)),
          ]);
        }
      }
    } catch { /* 浏览器自动播放限制下保持静默 */ }
    return Promise.resolve(this.ctx?.state === 'running');
  }

  setMuted(m) {
    this.muted = !!m;
    if (!this.ctx || this.closed) return this.muted;
    const now = this.ctx.currentTime || 0;
    if (this.muted) {
      this._zeroAllNow(now);
    } else {
      // 解除静音后从 0 平滑恢复，不瞬间跳变
      this._paramTarget(this._nodes.master?.gain, 1, 0.18);
    }
    return this.muted;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const src of this.sources) {
      try { src.stop(); } catch { /* 已停止 */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    for (const key of Object.keys(this._nodes)) {
      try { this._nodes[key].disconnect(); } catch { /* ignore */ }
    }
    this.sources.length = 0;
    try { this.ctx?.close?.(); } catch { /* ignore */ }
  }

  update(state = {}, dt = 0.016) {
    if (this.closed) return;
    const s = state && typeof state === 'object' ? state : {};
    const stepDt = clamp(Number.isFinite(dt) && dt > 0 ? dt : 0.016, 0.001, 0.25);

    // 外部 state.muted 若显式给出，与之同步
    if (typeof s.muted === 'boolean' && s.muted !== this.muted) {
      this.setMuted(s.muted);
    }

    if (!this.ctx && !this.failed && this.supported) this._ensureContext();
    if (!this.ctx || this.failed) return;

    // 静音：所有声道参数全部归零并立即返回
    if (this.muted) return;

    const now = this.ctx.currentTime || 0;
    this._clock += stepDt;
    const t = this._clock;

    // ---- 位置、相机朝向与声源左右声道计算 ----
    const pos = s.pos || s.playerPos || s.position || null;
    const px = numOr(pos?.x, 0), pz = numOr(pos?.z, 0);
    let fwdX = 0, fwdZ = 1;
    if (typeof s.camera?.getWorldDirection === 'function') {
      const dir = s.camera.getWorldDirection(_tmpDir);
      fwdX = dir.x; fwdZ = dir.z;
      const l = Math.hypot(fwdX, fwdZ) || 1;
      fwdX /= l; fwdZ /= l;
    } else if (s.camForward && Number.isFinite(s.camForward.x)) {
      fwdX = s.camForward.x; fwdZ = numOr(s.camForward.z, 1);
      const l = Math.hypot(fwdX, fwdZ) || 1;
      fwdX /= l; fwdZ /= l;
    } else if (Number.isFinite(s.viewYaw) || Number.isFinite(s.camYaw) || Number.isFinite(s.yaw) || Number.isFinite(s.ry)) {
      const y = numOr(s.viewYaw, numOr(s.camYaw, numOr(s.yaw, s.ry)));
      fwdX = Math.sin(y); fwdZ = Math.cos(y);
    }
    // 右手坐标系：right = forward × up = (-fwdZ, 0, fwdX)
    const rightX = -fwdZ, rightZ = fwdX;
    const panTo = (x, z) => {
      const dx = x - px, dz = z - pz;
      const len = Math.hypot(dx, dz);
      if (len < 0.001) return 0;
      return clamp((dx * rightX + dz * rightZ) / len, -0.88, 0.88);
    };

    // ---- 天气与昼夜 ----
    const weatherMix = numOr(s.weatherMix, s.weatherPhase === 'storm' ? 1 : s.weatherPhase === 'warning' ? 0.36 : numOr(s.windMix, 0));
    const wm = clamp(weatherMix, 0, 1);
    let nightMix = null;
    if (Number.isFinite(s.nightMix)) nightMix = s.nightMix;
    else if (Number.isFinite(s.dayInfo?.nightMix)) nightMix = s.dayInfo.nightMix;
    else if (Number.isFinite(s.timeOfDay)) nightMix = timeOfDayToNight(s.timeOfDay);
    else if (Number.isFinite(s.tod)) nightMix = timeOfDayToNight(s.tod);
    if (nightMix == null) nightMix = s.headlampOn ? 0.75 : 0.15;
    nightMix = clamp(nightMix, 0, 1);
    this._info.weatherMix = wm;
    this._info.nightMix = nightMix;

    // ---- 最近叙事节点距离 ----
    const nearest = (list, maxD = Infinity) => {
      let best = null, bd = maxD;
      for (const n of list) {
        const d = Math.hypot(n.x - px, n.z - pz);
        if (d < bd) { bd = d; best = n; }
      }
      return { node: best, dist: best ? bd : Infinity };
    };
    const tentNear = nearest(TENT_NODES, 90);
    const lampNear = nearest(LAMP_NODES, 90);
    const relicNear = nearest(RELIC_NODES, 80);

    // 靠近遇难者/线索的“静默”接近度（5~26 场景单位内渐强）
    const relicProx = relicNear.dist < 5 ? 1 : relicNear.dist < 28 ? 1 - (relicNear.dist - 5) / 23 : 0;
    this._quietMix = approach(this._quietMix, relicProx, stepDt, 1.6, 0.8); // 离开较慢恢复（tau≈0.8s/1.6s）
    const qm = this._quietMix;
    this._info.relicProximity = relicProx;
    this._info.relicId = relicNear.node?.id || null;
    this._info.relicDist = relicNear.dist;

    // 兼容外部已计算的最近叙事信息（main 的 findNearestNarrativeAudio）
    if (s.nearestNarrative && Number.isFinite(s.nearestNarrative.distance) && s.nearestNarrative.distance < relicNear.dist) {
      const ext = s.nearestNarrative;
      const known = RELIC_NODES.find((n) => n.id === ext.id) || STORY_NODES.find((n) => n.id === ext.id) || null;
      relicNear.node = known || { id: ext.id, kind: ext.kind, x: px, z: pz - Math.max(0.5, ext.distance) };
      relicNear.dist = ext.distance;
    }
    const inShelter = !!(s.camping || s.camp || s.shelter || s.inTent);
    const doorOpenMix = clamp(numOr(s.tentDoorOpen, 0.5), 0, 1);
    const shelterMute = inShelter ? (0.30 - 0.14 * doorOpenMix) : 0;
    const suppressEnv = qm * 0.78 + shelterMute;

    // ---- 1. 风雪低通底噪（靠近遗物时被压低并平滑恢复；帐内门帘拉开时外风略微透入） ----
    const windShelterMul = inShelter ? (0.36 + 0.24 * doorOpenMix) : 1;
    const windBase = (0.042 + wm * 0.24) * windShelterMul;
    const windTarget = windBase * (1 - suppressEnv * 0.72) * (1 - nightMix * 0.12);
    this._windGain = approach(this._windGain, windTarget, stepDt, 2.2, 0.9);
    this._windFreq = 350 + wm * 520 - nightMix * 55 - qm * 90 - (inShelter ? (1 - doorOpenMix) * 140 : 0);
    this._paramTarget(this._nodes.windGain?.gain, this._windGain, 0.35);
    this._paramTarget(this._nodes.windFilter?.frequency, clamp(this._windFreq, 140, 1100), 0.4);

    // 风谷高频轻哨（独立于低频底噪，靠近遗物时同样压掉）
    const whistleTarget = (0.004 + wm * 0.028) * (1 - suppressEnv) * (0.7 + 0.3 * Math.sin(t * 0.43));
    this._paramTarget(this._nodes.gustGain?.gain, Math.max(0, whistleTarget), 0.5);

    // Rain hiss and the sharper rattle of hail on the flysheet.
    const rain = clamp(numOr(s.rain, 0), 0, 1);
    const patter = s.hail ? 1.3 + .55 * Math.sin(t * 59) * Math.sin(t * 37) : 1;
    const rainGain = rain * patter * (inShelter ? .095 : .062) * (1 - suppressEnv * .6);
    this._paramTarget(this._nodes.rainGain?.gain, rainGain, .06);
    this._paramTarget(this._nodes.rainFilter?.frequency, s.hail ? 3800 : inShelter ? 1650 : 2600, .12);

    // The low roll follows the flash by 0.63 seconds on the shared clock.
    const thunder=clamp(numOr(s.thunder,0),0,1);
    const cycle=(numOr(s.simSec,t)+1.3)%7.6;
    const rumble=.16+.84*Math.exp(-.94*cycle)*(.78+.22*Math.sin(12*cycle));
    this._paramTarget(this._nodes.thunderGain?.gain,thunder*rumble*.37*(1-qm*.72)*(inShelter?.48:1),.11);

    // ---- 2. 营地暖频（靠近营地/扎营时柔和暖色底噪；夜晚稍暖、靠近遗物时压低） ----
    let campDist = Infinity;
    if (Array.isArray(WAYPOINTS)) {
      for (const w of WAYPOINTS) {
        if (w.kind !== 'camp') continue;
        const d = Math.hypot(w.x - px, w.z - pz);
        if (d < campDist) campDist = d;
      }
    }
    if (Number.isFinite(s.campDistance)) campDist = Math.min(campDist, s.campDistance);
    const nearCamp = campDist < 36 || inShelter || s.nearCamp === true;
    this._info.nearCamp = nearCamp;
    let fireTarget = 0;
    if (nearCamp) {
      const distFall = campDist < 36 ? Math.pow(clamp(1 - campDist / 36, 0, 1), 1.4) : 0;
      fireTarget = (0.018 * distFall + (inShelter ? 0.036 : 0)) * (1 + nightMix * 0.2) * (1 - qm * 0.75);
    }
    this._fireGain = approach(this._fireGain, fireTarget, stepDt, 1.2, 1.4);
    this._paramTarget(this._nodes.fireGain?.gain, this._fireGain, 0.6);

    // ---- 2B. 帐内炉具喷气嘶嘶声 + 钛锅水沸轻柔咕嘟声 ----
    const stoveActive = !!(inShelter && s.stoveActive);
    const stoveTarget = stoveActive ? 0.042 * (0.9 + 0.1 * Math.sin(t * 17.0)) : 0;
    this._stoveGain = approach(this._stoveGain, stoveTarget, stepDt, 0.25, 0.4);
    this._paramTarget(this._nodes.stoveGain?.gain, this._stoveGain, 0.14);
    // 水沸冒泡感：双频低速拍频模拟锅内咕嘟节律
    const bubble = Math.pow(Math.max(0, Math.sin(t * 7.3) * 0.55 + Math.sin(t * 11.9 + 0.7) * 0.45), 2);
    const boilTarget = stoveActive ? (0.010 + 0.032 * bubble) : 0;
    this._boilGain = approach(this._boilGain, boilTarget, stepDt, 0.15, 0.35);
    this._paramTarget(this._nodes.boilGain?.gain, this._boilGain, 0.08);
    this._paramTarget(this._nodes.boilFilter?.frequency, 360 + bubble * 240, 0.09);

    // ---- 3. 脚步（踩雪短促带通噪声包络，按移动距离/步态相位触发，左右交替 pan） ----
    const speed = Math.max(0, numOr(s.speed, 0));
    const onFoot = s.joined !== false && !s.camping && !s.camp && !s.downed
      && !(s.fallLeft > 0) && s.grounded !== false && s.paused !== true;
    const canStep = onFoot && !s.sliding;
    this._stepAccum += canStep ? speed * stepDt : 0;
    let phaseTriggered = false;
    if (Number.isFinite(s.phase) && canStep) {
      const idx = Math.floor(s.phase / Math.PI);
      if (this._lastPhaseIdx !== null && idx !== this._lastPhaseIdx && Math.abs(idx - this._lastPhaseIdx) <= 2) phaseTriggered = true;
      this._lastPhaseIdx = idx;
    }
    const distStep = this._stepAccum >= 1.45;
    if (distStep) this._stepAccum = 0;
    if (canStep && (phaseTriggered || distStep) && t - this._footLastAt > 0.21) {
      this._footLastAt = t;
      const side = Math.floor(t * 7) % 2 ? 1 : -1;
      this._footPanVal = side * 0.14;
      const stormWear = 0.75 + wm * 0.45;
      this._scheduleFoot(now, (0.05 + Math.min(0.025, speed * 0.0018)) * stormWear, (s.ice?1630:720) + ((t * 137) % 1) * 420);
    }
    // 空闲时间清包络（避免悬浮底噪）
    if (t - this._footLastAt > 0.4) this._paramTarget(this._nodes.footGain?.gain, 0, 0.06);

    // 失衡时即使双脚已停，重心仍在移动。换地表时及时收掉上一串声音。
    const surface = onFoot && s.balancePhase > 0 && SCUFF[s.slipSurface] ? s.slipSurface : null;
    const shift = surface ? Math.floor(s.balancePhase / Math.PI) : -1;
    if (shift !== this._slipStep || surface !== this._slipSurface) {
      this._updateSlip(now, shift, surface, clamp(numOr(s.imbalance, 0), 0, 1));
      this._slipStep = shift;
      this._slipSurface = surface;
    }

    // ---- 4. 心跳（体温低或健康危急时双搏，靠近遗物也保留自身心跳） ----
    const temp = numOr(s.temp, 37);
    const health = numOr(s.needs?.health ?? s.health, 100);
    const coldStress = clamp((34 - temp) / 4.2, 0, 1);
    const healthStress = clamp((35 - health) / 30, 0, 0.8);
    const stress = Math.max(coldStress, healthStress);
    if (stress > 0.02 && !s.downed) {
      this._heartTimer += stepDt * (1 + stress * 0.65);
      const interval = clamp(1.05 - stress * 0.38, 0.55, 1.08);
      if (this._heartTimer >= interval) {
        this._heartTimer = 0;
        this._heartLastAt = t;
        this._scheduleHeartbeat(now, 0.035 + stress * 0.055);
      }
    } else {
      this._heartTimer = Math.min(this._heartTimer, 0.5);
    }

    // ---- 5. 撕裂帐布抖动（靠近 tornTent 才可闻；距离衰减 + 左右声道 pan + 昼夜布料脆度差异） ----
    this._info.clothDist = tentNear.dist;
    this._info.clothPan = tentNear.node ? panTo(tentNear.node.x, tentNear.node.z) : 0;
    let clothTarget = 0;
    if (tentNear.node && tentNear.dist < 36) {
      const att = Math.pow(1 - tentNear.dist / 36, 1.8);
      // 阵风脉动：非规律拍频模拟破布猎猎抖动，叠加持续的裂口拍击
      const gustPulse = Math.pow(Math.max(0, Math.sin(t * 5.7) * 0.6 + Math.sin(t * 9.3 + 1.2) * 0.4), 2);
      const windDrive = 0.45 + wm * 0.9;
      const nightCrisp = 1 + nightMix * 0.22; // 夜间低温帐布更脆硬
      clothTarget = att * (0.012 + gustPulse * 0.055) * windDrive * nightCrisp;
      this._clothFreq = 820 + gustPulse * 620 + (nightMix * 140);
    }
    this._clothGain = approach(this._clothGain, clothTarget, stepDt, 0.08, 0.22);
    this._paramTarget(this._nodes.clothGain?.gain, this._clothGain, 0.07);
    this._paramTarget(this._nodes.clothFilter?.frequency, this._clothFreq, 0.12);
    this._paramTarget(this._nodes.clothPan?.pan, this._info.clothPan, 0.12);

    // ---- 6. 断续电流/灯壳蜂鸣（靠近 lamp 节点才可闻；昼夜影响；断续脉冲） ----
    this._info.lampDist = lampNear.dist;
    this._info.lampId = lampNear.node?.id || null;
    this._info.lampPan = lampNear.node ? panTo(lampNear.node.x, lampNear.node.z) : 0;
    let lampTarget = 0;
    if (lampNear.node && lampNear.dist < 30) {
      const att = Math.pow(1 - lampNear.dist / 30, 1.9);
      // 断续接触不良：确定性方波包络（非连续嗡鸣）
      const wave = Math.sin(t * 3.1) + 0.55 * Math.sin(t * 11.7) + 0.35 * Math.sin(t * 23.3);
      const onDuty = wave > 0.35 ? 1 : wave > -0.25 ? 0.35 : 0.05;
      const nightClear = 1 + nightMix * 0.32; // 夜间环境安静，微弱电流感相对更显
      lampTarget = att * 0.028 * onDuty * nightClear * (s.headlampOn ? 1.18 : 1);
      this._lampFreq = lampNear.node.kind === 'lampShell' ? 98 + nightMix * 6 : 112 + nightMix * 8;
    }
    this._lampGain = approach(this._lampGain, lampTarget, stepDt, 0.03, 0.12);
    this._paramTarget(this._nodes.lampGain?.gain, this._lampGain, 0.05);
    this._paramTarget(this._nodes.lampOsc?.frequency, this._lampFreq, 0.2);
    this._paramTarget(this._nodes.lampPan?.pan, this._info.lampPan, 0.12);

    // ---- 7. 靠近遇难者/线索的低呼吸与空旷静默 ----
    // 低呼吸：非真人语音、极轻的气声低频带通包络（0.23Hz 呼吸周期），仅 relicProx > 0.05 时缓慢浮现
    const breathCycle = 0.5 + 0.5 * Math.sin(t * TWO_PI * 0.23);
    const breathEnv = Math.pow(breathCycle, 1.6);
    const breathTarget = relicProx > 0.03 ? (0.004 + 0.018 * breathEnv) * relicProx * (1 - wm * 0.25) : 0;
    this._breathGain = approach(this._breathGain, breathTarget, stepDt, 0.5, 0.7);
    this._paramTarget(this._nodes.breathGain?.gain, this._breathGain, 0.18);
    if (relicNear.node) this._paramTarget(this._nodes.breathPan?.pan, panTo(relicNear.node.x, relicNear.node.z) * 0.5, 0.25);

    // 空旷静默感：不是完全无声，而是非必要环境声压掉后留出极轻的空旷低频余韵
    const voidTarget = qm * 0.026 * (1 - wm * 0.3);
    this._voidGain = approach(this._voidGain, voidTarget, stepDt, 0.7, 1.1);
    this._paramTarget(this._nodes.voidGain?.gain, this._voidGain, 0.55);

    // ---- 8. 远声含混（风谷/石海深处含混回响，非人声、非 SOS；随昼夜与天气稀疏程度变化） ----
    let distantActive = false;
    if (t >= this._distantNextAt) {
      this._distantUntil = t + 2.6 + ((t * 7.13) % 1.8);
      this._distantNextAt = t + (nightMix > 0.5 ? 21 : 27) + ((t * 3.7) % 9); // 间隔 21~36s，非规律，绝非 SOS 节奏
      this._distantPan = (((t * 19.3) % 2) - 1) * 0.65;
    }
    if (t < this._distantUntil) {
      distantActive = true;
      const life = clamp((this._distantUntil - t) / 2.8, 0, 1);
      const swell = Math.sin(Math.PI * clamp((t - (this._distantUntil - 3.2)) / 3.2, 0, 1));
      // 极轻、重度低通后的回响，随风衰减；靠近遗物时不再叠加远声
      this._distantGain = 0.016 * swell * life * (1 - qm * 0.9) * (1 - wm * 0.4) * (1 + nightMix * 0.2);
    } else {
      this._distantGain = 0;
    }
    this._info.distantActive = distantActive;
    this._paramTarget(this._nodes.distantGain?.gain, this._distantGain, 0.45);
    this._paramTarget(this._nodes.distantPan?.pan, this._distantPan, 0.6);

    this._info.mutedAllZero = false;
  }

  // ---------------- 内部：一次性建图与参数包络 ----------------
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

  _makeNoiseBuffer(seconds, brown = false) {
    const ctx = this.ctx;
    const len = Math.max(1, Math.floor((ctx.sampleRate || 44100) * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.025 * w) / 1.025;
        data[i] = last * 3.2;
      } else {
        // 轻粉噪平滑
        last = (last + 0.08 * w) / 1.08;
        data[i] = last * 2.4;
      }
    }
    // 首尾交叉淡化，保证循环处无咔哒声
    const fade = Math.min(2048, Math.floor(len * 0.05));
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      data[i] = data[i] * k + data[len - fade + i] * (1 - k);
    }
    return buf;
  }

  _track(node) {
    this.nodeCount++;
    return node;
  }

  _startLoop(buf, rate = 1) {
    const src = this._track(this.ctx.createBufferSource());
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = rate;
    this.sources.push(src);
    src.start(0);
    return src;
  }

  _buildGraph() {
    const ctx = this.ctx;
    const out = ctx.destination;
    const makeGain = (v = 0) => {
      const g = this._track(ctx.createGain());
      g.gain.value = v;
      return g;
    };
    const makeFilter = (type, freq, q = 0.8) => {
      const f = this._track(ctx.createBiquadFilter());
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };
    const makePan = (p = 0) => {
      if (typeof ctx.createStereoPanner !== 'function') {
        // 不支持 StereoPanner 的极少数旧环境：退化为直连增益
        const g = makeGain(1);
        g.pan = null;
        return g;
      }
      const pn = this._track(ctx.createStereoPanner());
      pn.pan.value = p;
      return pn;
    };
    const connectChain = (nodes) => {
      for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
    };

    const master = makeGain(this.muted ? 0 : 1);
    master.connect(out);
    this._nodes.master = master;

    // 主噪声缓冲（粉噪）与低频棕色噪声缓冲（暖频/空旷余韵）
    this._noiseBuf = this._makeNoiseBuffer(3.1, false);
    this._brownBuf = this._makeNoiseBuffer(3.7, true);

    // 风雪低通底噪
    const windSrc = this._startLoop(this._noiseBuf, 1);
    const windFilter = makeFilter('lowpass', 380, 0.65);
    const windGain = makeGain(0);
    connectChain([windSrc, windFilter, windGain, master]);
    this._nodes.windFilter = windFilter;
    this._nodes.windGain = windGain;
    const rainFilter = makeFilter('bandpass', 2600, .75);
    const rainGain = makeGain(0);
    connectChain([windSrc, rainFilter, rainGain, master]);
    this._nodes.rainFilter = rainFilter;
    this._nodes.rainGain = rainGain;
    const thunderFilter=makeFilter('lowpass',138,1.5);
    const thunderGain=makeGain(0);
    connectChain([windSrc,thunderFilter,thunderGain,master]);
    this._nodes.thunderFilter=thunderFilter;
    this._nodes.thunderGain=thunderGain;

    // 风哨（带通噪声）
    const gustSrc = this._startLoop(this._noiseBuf, 1.35);
    const gustFilter = makeFilter('bandpass', 560, 2.2);
    const gustGain = makeGain(0);
    connectChain([gustSrc, gustFilter, gustGain, master]);
    this._nodes.gustFilter = gustFilter;
    this._nodes.gustGain = gustGain;

    // 营地暖频底噪
    const fireSrc = this._startLoop(this._brownBuf, 0.82);
    const fireFilter = makeFilter('lowpass', 480, 0.7);
    const fireGain = makeGain(0);
    connectChain([fireSrc, fireFilter, fireGain, master]);
    this._nodes.fireFilter = fireFilter;
    this._nodes.fireGain = fireGain;

    // 脚步（常驻 buffer loop + bandpass + stereo pan + 包络 gain）
    const footSrc = this._startLoop(this._noiseBuf, 1.1);
    const footFilter = makeFilter('bandpass', 880, 0.85);
    const footPan = makePan(0);
    const footGain = makeGain(0);
    connectChain([footSrc, footFilter, footPan, footGain, master]);
    this._nodes.footFilter = footFilter;
    this._nodes.footPan = footPan;
    this._nodes.footGain = footGain;

    // 鞋底擦地与石子磕碰共用脚步噪声源，独立控制两层的起落。
    const slipPan = makePan();
    const scrapeFilter = makeFilter('bandpass', 1350, 0.9);
    const scrapeGain = makeGain();
    const gravelFilter = makeFilter('bandpass', 2400, 4.5);
    const gravelGain = makeGain();
    connectChain([footSrc, scrapeFilter, scrapeGain, slipPan, master]);
    connectChain([footSrc, gravelFilter, gravelGain, slipPan]);
    Object.assign(this._nodes, { scrapeFilter, scrapeGain, gravelFilter, gravelGain, slipPan });

    // 心跳（常驻正弦振荡器，包络门控，双搏）
    const heartOsc = this._track(ctx.createOscillator());
    heartOsc.type = 'sine';
    heartOsc.frequency.value = 54;
    const heartGain = makeGain(0);
    connectChain([heartOsc, heartGain, master]);
    heartOsc.start(0);
    this.sources.push(heartOsc);
    this._nodes.heartOsc = heartOsc;
    this._nodes.heartGain = heartGain;

    // 撕裂帐布抖动（带通噪声 + pan + gain）
    const clothSrc = this._startLoop(this._noiseBuf, 0.95);
    const clothFilter = makeFilter('bandpass', 900, 1.6);
    const clothPan = makePan(0);
    const clothGain = makeGain(0);
    connectChain([clothSrc, clothFilter, clothPan, clothGain, master]);
    this._nodes.clothFilter = clothFilter;
    this._nodes.clothPan = clothPan;
    this._nodes.clothGain = clothGain;

    // 断续电流/灯壳蜂鸣（锯齿波经低通柔化 + pan + gain）
    const lampOsc = this._track(ctx.createOscillator());
    lampOsc.type = 'sawtooth';
    lampOsc.frequency.value = 104;
    const lampFilter = makeFilter('lowpass', 330, 1.4);
    const lampPan = makePan(0);
    const lampGain = makeGain(0);
    connectChain([lampOsc, lampFilter, lampPan, lampGain, master]);
    lampOsc.start(0);
    this.sources.push(lampOsc);
    this._nodes.lampFilter = lampFilter;
    this._nodes.lampPan = lampPan;
    this._nodes.lampGain = lampGain;

    // 低呼吸（气声噪声 → 带通 → pan → gain）
    const breathSrc = this._startLoop(this._noiseBuf, 0.7);
    const breathFilter = makeFilter('bandpass', 520, 1.35);
    const breathPan = makePan(0);
    const breathGain = makeGain(0);
    connectChain([breathSrc, breathFilter, breathPan, breathGain, master]);
    this._nodes.breathFilter = breathFilter;
    this._nodes.breathPan = breathPan;
    this._nodes.breathGain = breathGain;

    // 空旷静默余韵（极低频棕色噪声，经过窄低通，只在遗物旁非必要声压掉后显露空旷感）
    const voidSrc = this._startLoop(this._brownBuf, 0.62);
    const voidFilter = makeFilter('lowpass', 210, 0.9);
    const voidGain = makeGain(0);
    connectChain([voidSrc, voidFilter, voidGain, master]);
    this._nodes.voidFilter = voidFilter;
    this._nodes.voidGain = voidGain;

    // 远声含混（噪声 + 低频正弦共振 → 强低通 260Hz → pan → gain；不模仿人声频段与 SOS 节奏）
    const distantSrc = this._startLoop(this._noiseBuf, 0.48);
    const distantLP = makeFilter('lowpass', 260, 1.8);
    const distantOsc = this._track(ctx.createOscillator());
    distantOsc.type = 'triangle';
    distantOsc.frequency.value = 172;
    const distantOscFilter = makeFilter('lowpass', 220, 0.8);
    const distantMix = makeGain(0.32);
    connectChain([distantOsc, distantOscFilter, distantMix, distantLP]);
    distantOsc.start(0);
    this.sources.push(distantOsc);
    const distantPan = makePan(0);
    const distantGain = makeGain(0);
    connectChain([distantSrc, distantLP, distantPan, distantGain, master]);
    this._nodes.distantLP = distantLP;
    this._nodes.distantPan = distantPan;
    this._nodes.distantGain = distantGain;

    // playCue 提示音通道（常驻正弦振荡器 + gain + pan，不新建节点）
    const cueOsc = this._track(ctx.createOscillator());
    cueOsc.type = 'sine';
    cueOsc.frequency.value = 392;
    const cuePan = makePan(0);
    const cueGain = makeGain(0);
    connectChain([cueOsc, cuePan, cueGain, master]);
    cueOsc.start(0);
    this.sources.push(cueOsc);
    this._nodes.cueOsc = cueOsc;
    this._nodes.cuePan = cuePan;
    this._nodes.cueGain = cueGain;

    // 帐内炉具喷气嘶嘶声（常驻噪声 → 带通 1850Hz → gain）
    const stoveSrc = this._startLoop(this._noiseBuf, 1.45);
    const stoveFilter = makeFilter('bandpass', 1850, 1.6);
    const stoveGain = makeGain(0);
    connectChain([stoveSrc, stoveFilter, stoveGain, master]);
    this._nodes.stoveFilter = stoveFilter;
    this._nodes.stoveGain = stoveGain;

    // 帐内钛锅水沸咕嘟声（常驻棕噪 → 带通 420Hz → gain）
    const boilSrc = this._startLoop(this._brownBuf, 1.15);
    const boilFilter = makeFilter('bandpass', 420, 2.8);
    const boilGain = makeGain(0);
    connectChain([boilSrc, boilFilter, boilGain, master]);
    this._nodes.boilFilter = boilFilter;
    this._nodes.boilGain = boilGain;

    // 帐内短促质感音效通道（拉链滑动 / 睡袋窸窣 / 头灯开关，复用常驻噪声，零新建节点）
    const tentFxSrc = this._startLoop(this._noiseBuf, 1.6);
    const tentFxFilter = makeFilter('bandpass', 1900, 3.2);
    const tentFxPan = makePan(0);
    const tentFxGain = makeGain(0);
    connectChain([tentFxSrc, tentFxFilter, tentFxPan, tentFxGain, master]);
    this._nodes.tentFxFilter = tentFxFilter;
    this._nodes.tentFxPan = tentFxPan;
    this._nodes.tentFxGain = tentFxGain;

    if (this.muted) this._zeroAllNow(ctx.currentTime || 0);
  }

  // The van uses the existing low oscillator and filtered noise channels.
  stopVanCues() {
    if (!this.ctx || !this._cueKind.startsWith('van')) return;
    const now = this.ctx.currentTime;
    for (const gain of [this._nodes.cueGain.gain, this._nodes.tentFxGain.gain]) {
      this._cancel(gain, now);
      this._linear(gain, 0, now + .025);
    }
    this._cueKind = '';
  }

  _scheduleCue(now, kind) {
    if (kind === 'zipper' || kind === 'sleep' || kind === 'lamp') {
      const fxG = this._nodes.tentFxGain?.gain;
      const fxF = this._nodes.tentFxFilter?.frequency;
      const fxP = this._nodes.tentFxPan?.pan;
      if (!fxG) return;
      this._tentFxLastAt = this._clock;
      this._cancel(fxG, now);
      if (fxP) this._setAt(fxP, this._cuePan, now);
      if (kind === 'zipper') {
        // 尼龙拉链“滋啦”扫频短声
        if (fxF) {
          this._setAt(fxF, 1550, now);
          try { fxF.exponentialRampToValueAtTime?.(2900, now + 0.34); } catch {}
        }
        this._setAt(fxG, 0.0001, now);
        this._linear(fxG, 0.085, now + 0.04);
        this._linear(fxG, 0.068, now + 0.28);
        this._exponential(fxG, 0.0001, now + 0.38);
      } else if (kind === 'sleep') {
        // 羽绒睡袋柔和布料窸窣声
        if (fxF) {
          this._setAt(fxF, 560, now);
          try { fxF.exponentialRampToValueAtTime?.(310, now + 0.45); } catch {}
        }
        this._setAt(fxG, 0.0001, now);
        this._linear(fxG, 0.065, now + 0.09);
        this._exponential(fxG, 0.0001, now + 0.48);
      } else {
        // 头灯开关短促清脆机械咔哒声
        if (fxF) this._setAt(fxF, 2400, now);
        this._setAt(fxG, 0.0001, now);
        this._linear(fxG, 0.09, now + 0.008);
        this._exponential(fxG, 0.0001, now + 0.065);
      }
      return;
    }
    const g = this._nodes.cueGain?.gain;
    if (!g) return;
    const freq = this._nodes.cueOsc?.frequency;
    const pan = this._nodes.cuePan?.pan;
    const isHazard = kind === 'hazard' || kind === 'warn';
    this._cancel(g, now);
    if (pan) this._setAt(pan, this._cuePan, now);
    if (freq) {
      // hazard：两次低沉提示音（非 SOS 三短三长节奏）；clue：单次温和木鱼/石磬感低音
      this._setAt(freq, isHazard ? 220 : 392, now);
    }
    const tone = (t0, dur, level, f0, f1) => {
      if (freq) {
        this._setAt(freq, f0, t0);
        if (f1 && freq.exponentialRampToValueAtTime) {
          try { freq.exponentialRampToValueAtTime(f1, t0 + dur); } catch { /* ignore */ }
        }
      }
      this._setAt(g, 0.0001, t0);
      this._linear(g, level, t0 + 0.018);
      this._exponential(g, 0.0001, t0 + dur);
    };
    if (kind.startsWith('van')) {
      const noise = this._nodes.tentFxGain.gain;
      const filter = this._nodes.tentFxFilter.frequency;
      const pan = this._nodes.tentFxPan.pan;
      this._cancel(noise, now);
      this._cancel(filter, now);
      if (pan) this._cancel(pan, now);
      const roll = (offset, duration, hz, level, side) => {
        const start = now + offset;
        this._setAt(filter, hz, start);
        if (pan) this._setAt(pan, side, start);
        this._setAt(noise, .0001, start);
        this._linear(noise, level, start + .015);
        this._exponential(noise, .0001, start + duration);
      };
      if (kind === 'vanStop') {
        tone(now, 1.45, .072, 85, 43);
        roll(0, 1.55, 170, .18, -.3);
      } else if (kind === 'vanLeave') {
        tone(now, 3.9, .046, 58, 119);
        roll(0, 5, 230, .15, -.28);
      } else if (kind === 'vanDoor' || kind === 'vanClose') {
        tone(now, .18, .065, 190, 61);
        roll(0, .13, 2130, .15, -.35);
        for (let i = 0; i < 8; i++) roll(.2 + .135 * i, .13, 460 + i * 36, .1, -.3 + .13 * i);
        tone(now + 1.31, .23, .09, 135, 48);
        roll(1.31, .18, 830, .16, .68);
      } else {
        tone(now, .21, .055, 98, 48);
        roll(0, .33, 910, .09, -.2);
        roll(.53, .27, 740, .07, .2);
      }
    } else if (kind === 'gps') {
      tone(now, 0.09, 0.036, 1080, 1080);
      tone(now + 0.13, 0.11, 0.032, 880, 880);
    } else if (isHazard) {
      tone(now, 0.22, 0.045, 220, 180);
      tone(now + 0.34, 0.26, 0.04, 208, 172);
    } else {
      tone(now, 0.42, 0.032, 392, 368);
    }
  }

  _scheduleFoot(now, amp, freq) {
    const fGain = this._nodes.footGain?.gain;
    const fPan = this._nodes.footPan?.pan;
    const fFreq = this._nodes.footFilter?.frequency;
    if (!fGain) return;
    this._cancel(fGain, now);
    this._setAt(fGain, 0.0001, now);
    this._linear(fGain, amp, now + 0.012);
    this._exponential(fGain, 0.0001, now + 0.14);
    if (fFreq) this._setAt(fFreq, freq, now);
    if (fPan) this._setAt(fPan, this._footPanVal, now);
  }

  _updateSlip(now, shift, surface, risk) {
    const scrape = this._nodes.scrapeGain.gain;
    const impacts = this._nodes.gravelGain.gain;
    const frequency = this._nodes.gravelFilter.frequency;
    const pan = this._nodes.slipPan.pan;
    this._cancel(frequency, now);
    this._cancel(pan, now);
    if (!surface || shift === this._slipStep) {
      // 一次换重心只响一次，跨过材质边界时也不会连响。
      for (const gain of [scrape, impacts]) {
        this._paramImmediate(gain, gain.value, now);
        this._linear(gain, 0, now + .025);
      }
      return;
    }

    const side = shift % 2 ? -1 : 1;
    if (pan) {
      this._setAt(pan, side * .12, now);
      if (surface === 'gravel') this._linear(pan, side * .32, now + .3);
    }
    const level = .055 + .095 * risk;
    const scuff = SCUFF[surface];
    const volume = level * scuff.level;
    this._setAt(this._nodes.scrapeFilter.frequency, scuff.hz, now);
    this._paramImmediate(scrape, 0, now);
    this._linear(scrape, volume, now + .014);
    this._linear(scrape, volume * .56, now + scuff.duration * .3);
    this._exponential(scrape, .0001, now + scuff.duration - .01);
    this._linear(scrape, 0, now + scuff.duration);
    this._paramImmediate(impacts, 0, now);
    if (surface !== 'gravel') return;

    // 大小不同的石子先后弹落，间隔和音色略有变化，越滚越远。
    const count = 3 + Math.round(5 * risk);
    let hit = now + .025;
    for (let i = 0; i < count; i++) {
      const amp = level * (1 - .72 * i / count) * (.8 + Math.random() * .4);
      this._setAt(frequency, 1050 + Math.random() * 2850, hit);
      this._setAt(impacts, 0, hit);
      this._linear(impacts, amp, hit + .0015);
      this._exponential(impacts, .0001, hit + .022);
      this._linear(impacts, 0, hit + .024);
      hit += .025 + Math.random() * .03;
    }
  }

  _scheduleHeartbeat(now, amp) {
    const g = this._nodes.heartGain?.gain;
    if (!g) return;
    const beat = (t0, level) => {
      this._setAt(g, 0.0001, t0);
      this._linear(g, level, t0 + 0.022);
      this._exponential(g, 0.0001, t0 + 0.19);
    };
    this._cancel(g, now);
    beat(now, amp);
    beat(now + 0.21, amp * 0.72);
  }

  _zeroAllNow(now) {
    if (this._nodes.master) this._paramImmediate(this._nodes.master.gain, 0, now);
    const gainKeys = [
      'windGain', 'gustGain', 'rainGain', 'thunderGain', 'fireGain', 'footGain', 'heartGain', 'clothGain',
      'lampGain', 'breathGain', 'voidGain', 'distantGain', 'cueGain',
      'stoveGain', 'boilGain', 'tentFxGain', 'scrapeGain', 'gravelGain',
    ];
    for (const k of gainKeys) {
      const n = this._nodes[k];
      if (n?.gain) this._paramImmediate(n.gain, 0, now);
    }
    this._windGain = 0;
    this._fireGain = 0;
    this._stoveGain = 0;
    this._boilGain = 0;
    this._clothGain = 0;
    this._lampGain = 0;
    this._breathGain = 0;
    this._voidGain = 0;
    this._distantGain = 0;
    this._heartTimer = 0;
    this._slipStep = -1;
    this._slipSurface = null;
    this._info.mutedAllZero = true;
  }

  // AudioParam 安全封装（兼容 mock 与不同浏览器实现）
  _cancel(param, now) {
    if (!param) return;
    try { param.cancelScheduledValues?.(now); } catch { /* ignore */ }
  }
  _paramTarget(param, value, timeConstant = 0.2) {
    if (!param || !this.ctx) return;
    const v = this.muted ? 0 : value;
    const now = this.ctx.currentTime || 0;
    try {
      if (this.muted) {
        this._paramImmediate(param, 0, now);
      } else if (param.setTargetAtTime) {
        param.setTargetAtTime(v, now, Math.max(0.005, timeConstant));
      } else {
        param.value = v;
      }
    } catch {
      try { param.value = v; } catch { /* ignore */ }
    }
  }
  _paramImmediate(param, value, now) {
    try {
      this._cancel(param, now);
      if (param.setValueAtTime) param.setValueAtTime(value, now);
      else param.value = value;
    } catch {
      try { param.value = value; } catch { /* ignore */ }
    }
  }
  _setAt(param, value, time) {
    try {
      if (param.setValueAtTime) param.setValueAtTime(value, time);
      else param.value = value;
    } catch {
      try { param.value = value; } catch { /* ignore */ }
    }
  }
  _linear(param, value, time) {
    try {
      if (param.linearRampToValueAtTime) param.linearRampToValueAtTime(value, time);
      else this._setAt(param, value, time);
    } catch {
      this._setAt(param, value, time);
    }
  }
  _exponential(param, value, time) {
    const v = Math.max(0.00005, value);
    try {
      if (param.exponentialRampToValueAtTime) param.exponentialRampToValueAtTime(v, time);
      else this._setAt(param, v, time);
    } catch {
      this._setAt(param, v, time);
    }
  }
}

const _tmpDir = { x: 0, y: 0, z: -1, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };

function numOr(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function approach(current, target, dt, riseTau, fallTau) {
  const tau = target > current ? riseTau : fallTau;
  const k = 1 - Math.exp(-Math.min(0.25, dt) / Math.max(0.01, tau));
  return current + (target - current) * k;
}
function timeOfDayToNight(tod) {
  // tod 0..1：0.25 日出、0.5 正午、0.75 日落
  const t = ((tod % 1) + 1) % 1;
  const theta = (t - 0.25) * TWO_PI;
  return clamp(0.5 - Math.sin(theta) * 1.4, 0, 1);
}
