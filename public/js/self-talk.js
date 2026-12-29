import { SOAKED_WETNESS, tempStageOf } from '../shared/needs.js';

// 同时出现几种不适时，按顺序只说一句。
const lines = {
  freezing: ['冷……好冷……', '手……不听使唤了。', '得……暖和起来……'],
  health: ['眼前一阵阵发黑……', '不行，得歇一歇了。'],
  'injury-fracture': ['疼……这条腿不敢使劲。', '腿一动就钻心地疼。'],
  exhausted: ['走不动了……', '腿软得撑不住了。'],
  cold: ['好冷……手指都僵了。', '牙怎么一直在打颤……', '得想法子暖和起来。'],
  'injury-frostbite': ['指尖都没知觉了……', '手指又麻又疼。'],
  'injury-sprain': ['嘶……脚踝一使劲就疼。', '这脚怕是扭着了。'],
  altitude: ['头一跳一跳地疼……', '怎么喘都觉得气不够。', '头有点晕……慢点儿。'],
  hydration: ['嗓子干得冒烟了……', '好渴……想喝口水。', '嘴唇都干裂了。'],
  satiety: ['肚子又叫了……', '这会儿要有碗热面就好了。', '饿得前胸贴后背了。'],
  energy: ['眼皮怎么这么沉……', '真想躺下睡一觉。', '困得睁不开眼了……'],
  chill: ['嘶……有点冷了。', '胳膊上都起鸡皮疙瘩了。', '怎么打起冷战了……'],
  wet: ['衣服贴在背上，冰凉的。', '袖口一捏都是水……', '真想换身干衣服。'],
  stamina: ['呼……缓口气。', '腿跟灌了铅似的。', '慢点儿……喘匀了再走。'],
};
const priority = Object.keys(lines);

function discomforts({ needs, injuries }) {
  const active = new Set(needs.warnings?.map(w => w.key));
  // 进食、喝水和治疗的结果比下一次体况预警先到。
  if (needs.hydration >= 25) active.delete('hydration');
  if (needs.satiety >= 25) active.delete('satiety');
  for (const injury of injuries || []) {
    if (injury.treated) active.delete('injury-' + injury.type);
  }
  // 发抖早于失温预警。重症包含轻症，回温时不会倒着再说一遍。
  const stage = tempStageOf(needs.temp ?? 37);
  if (needs.temp < 36.1) active.add('chill');
  if (stage >= 1) active.add('cold');
  if (stage >= 2) active.add('freezing');
  if (needs.wet >= SOAKED_WETNESS) active.add('wet');
  return active;
}

export class SelfTalk {
  lastSpoken = new Map();
  handled = new Set();
  nextAt = 0;
  current = null;

  // 使用真实毫秒计时，睡眠快进和重连校时都不会催出下一句。
  update(s, now) {
    if (!s?.needs || s.stage !== 'active' || s.down || s.evac || s.activity === 'sleeping') {
      this.current = null;
      return '';
    }
    if (s.runId !== this.runId) {
      this.runId = s.runId;
      this.lastSpoken.clear();
      this.handled.clear();
      this.nextAt = 0;
      this.current = null;
    }
    const active = discomforts(s);
    for (const key of this.handled) if (!active.has(key)) this.handled.delete(key);
    // 阈值附近反复进出时，把冷却内的复发视为同一次，不延迟补播。
    for (const key of active) {
      const last = this.lastSpoken.get(key);
      if (last && now < last.nextAt) this.handled.add(key);
    }
    if (this.current && active.has(this.current.key) && now < this.current.until) return this.current.text;
    this.current = null;
    if (now < this.nextAt) return '';
    const key = priority.find(k => active.has(k) && !this.handled.has(k));
    if (!key) return '';
    const last = this.lastSpoken.get(key);

    const choices = lines[key];
    const index = last ? (last.index + 1) % choices.length : Math.floor(Math.random() * choices.length);
    const text = choices[index];
    // 这批不适只说一句。恢复后再次出现时，仍受各自的冷却限制。
    this.handled = active;
    this.lastSpoken.set(key, { nextAt: now + 180_000, index });
    this.nextAt = now + 35_000;
    this.current = { key, text, until: now + 4_000 };
    return text;
  }
}

// 只使用设备上的普通话音色。语音不可用时仍由 HUD 显示完整台词。
let utterance = null;
export function localMandarinVoice() {
  try {
    const voices = window.speechSynthesis?.getVoices() || [];
    return voices.find(v => v.localService && /^(zh|cmn)[-_](CN|Hans)/i.test(v.lang))
      || voices.find(v => v.localService && /^(zh|cmn)[-_](SG|TW)/i.test(v.lang));
  } catch { return null; }
}

export function stopSelfTalkVoice() {
  if (!utterance) return;
  utterance = null;
  window.speechSynthesis.cancel();
}

export function speakSelfTalk(text) {
  const voice = localMandarinVoice();
  if (!voice || !window.SpeechSynthesisUtterance) return;
  const synth = window.speechSynthesis;
  if (synth.pending || synth.speaking || synth.paused) return;
  const line = new SpeechSynthesisUtterance(text);
  line.voice = voice;
  line.lang = voice.lang;
  line.volume = .42;
  line.rate = .93;
  line.onend = line.onerror = () => {
    if (utterance === line) utterance = null;
  };
  utterance = line;
  try { synth.speak(line); } catch { utterance = null; }
}
