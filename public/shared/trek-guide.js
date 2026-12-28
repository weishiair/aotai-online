// 沉浸模式（trek）行前摘要、警报操作建议与情境式轻引导状态机（纯逻辑，无 DOM 依赖）。

const STORAGE_KEY = 'aotai-v14-trek-guide-dismissed';

export const PREP_MODE_GUIDES = {
  roam: {
    badge: '完整路迹 · 轻松观景',
    title: '风景漫游提示',
    bullets: [
      '保留连续土路、密集路旗与导航辅助，适合先熟悉路线与操作。',
      '倒地后可自动送回最近安全点，途中可按 P 隐藏界面观景。',
    ],
  },
  trek: {
    badge: '默认无导航 · 真实生存',
    title: '沉浸穿越行前提示',
    bullets: [
      '默认关闭小地图与罗盘指向，随时按 M 看大地图（图内可直接开关导航辅助）。',
      '2900 营地、西塬、放羊寺各备 1 份应急干粮，走到补给箱旁按 F 或在手记领取。',
      '变天预警先按 C 预览背风扎营；入夜按 H 开头灯，陡坡碎石按 V 切稳步。',
    ],
  },
  extreme: {
    badge: '无导航 · 无营地补给',
    title: '极境挑战行前提示',
    bullets: [
      '预算 ¥3,000 且营地无应急干粮，出发前务必核对保暖、食水与燃气余量。',
      '默认关闭导航辅助；总重超 20 kg 无法加速和跨越，陡坡失衡风险更高。',
    ],
  },
};

export function prepModeGuide(modeId) {
  return PREP_MODE_GUIDES[modeId] || PREP_MODE_GUIDES.trek;
}

export function formatActionableWarning(warning, { touch = false, inTent = false } = {}) {
  if (!warning) return '';
  const key = String(warning.key || '');
  const label = String(warning.label || '').trim();
  if (!label) return '';
  if (key === 'exhausted') return label;
  if (key === 'temp') {
    if (label.includes('重度')) {
      return inTent
        ? '重度失温 · 立即煮热食或睡眠回温'
        : touch ? '重度失温 · 立即点「扎营」找背风处避险' : '重度失温 · 立即按 C 找背风处扎营或进帐煮热食';
    }
    return inTent
      ? '体温下降 · 帐内可煮热食或烘干潮湿衣物'
      : touch ? '体温下降 · 留意保暖，必要时点「扎营」' : '体温下降 · 必要时按 C 扎营或进帐煮热食';
  }
  if (key === 'health') return '健康危急 · 及时补给、回温并处理伤势';
  if (key === 'hydration') {
    return touch
      ? '缺水 · 点底栏「喝水」，空瓶靠近泉眼点补水'
      : '缺水 · 按 G 喝水，空瓶靠近泉眼按 F 补水';
  }
  if (key === 'satiety') {
    if (inTent) return '饥饿 · 帐内煮食 +45 饱腹并回温';
    return touch
      ? '饥饿 · 点底栏「进食」或扎营煮食'
      : '饥饿 · 点底栏「进食」干吃，或按 C 进帐煮食';
  }
  if (key === 'stamina') {
    return touch
      ? '体力不足 · 停步喘息恢复，勿持续疾跑'
      : '体力不足 · 松开 Shift 停步休息恢复';
  }
  if (key === 'energy') {
    if (inTent) return '精力透支 · 选择睡眠恢复精力';
    return touch
      ? '精力透支 · 找背风处点「扎营」睡眠恢复'
      : '精力透支 · 按 C 找背风处扎营睡眠恢复';
  }
  if (key === 'altitude') return `${label} · 放缓攀升、停步休整或适当下撤`;
  if (key.startsWith('injury-')) {
    return inTent
      ? `${label} · 帐内点「治疗」用急救包处理`
      : touch ? `${label} · 扎营后用急救包治疗` : `${label} · 按 C 扎营后用急救包治疗`;
  }
  return label;
}

export function formatActionableWarnings(warnings, opts = {}) {
  if (!Array.isArray(warnings) || !warnings.length) return '';
  const primary = formatActionableWarning(warnings[0], opts);
  if (warnings.length === 1) return primary;
  const second = String(warnings[1]?.label || '').trim();
  return second ? `${primary}　｜　${second}` : primary;
}

const ONBOARD_STEPS = [
  {
    id: 'move',
    desktop: '引导 1/4 · WASD 移动、按住鼠标拖动转向，沿村口红旗出村',
    touch: '引导 1/4 · 左摇杆移动、右手滑动转向，沿村口红旗出村',
  },
  {
    id: 'map',
    desktop: '引导 2/4 · 沉浸模式默认关导航：按 M 看地图（图内可一键开导航辅助）',
    touch: '引导 2/4 · 沉浸模式默认关导航：点右上「地图」看路线（图内可开导航）',
  },
  {
    id: 'camp',
    desktop: '引导 3/4 · 遇变天或夜色按 C 预览背风营地；按 J 查手记、下一站与应急干粮',
    touch: '引导 3/4 · 遇变天点「扎营」先看选址评估；点「手记」查下一站与应急干粮',
  },
  {
    id: 'survival',
    desktop: '引导 4/4 · 底栏可进食，G 喝水、H 开头灯、陡坡按 V 切稳步 · 祝平安出山',
    touch: '引导 4/4 · 底栏可进食/喝水/头灯，陡坡点「稳步」防滑 · 祝平安出山',
  },
];

export class TrekGuide {
  constructor({ storage = null } = {}) {
    this._storage = storage;
    this.dismissed = this._loadDismissed();
    this.mode = 'trek';
    this.resetRun('trek');
  }

  _loadDismissed() {
    try { return this._storage?.getItem?.(STORAGE_KEY) === '1'; } catch { return false; }
  }

  _saveDismissed(on) {
    try {
      if (on) this._storage?.setItem?.(STORAGE_KEY, '1');
      else this._storage?.removeItem?.(STORAGE_KEY);
    } catch {}
  }

  dismiss() {
    this.dismissed = true;
    this.activeTip = null;
    this._saveDismissed(true);
  }

  restore() {
    this.dismissed = false;
    this._saveDismissed(false);
  }

  resetRun(mode = 'trek', { resumed = false } = {}) {
    this.mode = mode;
    this.stepIndex = (mode === 'trek' && !resumed) ? 0 : ONBOARD_STEPS.length;
    this.stepShownSec = 0;
    this.seen = new Set();
    this.activeTip = null; // { id, text, remainSec, kind }
    this.offRouteSec = 0;
    this.offRouteCount = 0;
    this.offRouteCooldown = 0;
    this.events = {
      moved: false,
      cameraTurned: false,
      mapOpened: false,
      navToggled: false,
      campOpened: false,
      journalOpened: false,
      survivalActed: false,
    };
  }

  markCameraTurned() { this.events.cameraTurned = true; }
  markMapOpened() { this.events.mapOpened = true; }
  markNavToggled() { this.events.navToggled = true; }
  markCampOpened() { this.events.campOpened = true; }
  markJournalOpened() { this.events.journalOpened = true; }
  markSurvivalAction() { this.events.survivalActed = true; }

  _showTip(id, text, durationSec = 10, kind = 'context') {
    this.activeTip = { id, text, remainSec: durationSec, kind };
    return this.activeTip;
  }

  update(dt, ctx = {}) {
    if (this.dismissed || this.mode !== 'trek' || ctx.finished || ctx.downed) {
      this.activeTip = null;
      return null;
    }
    const stepDt = Math.max(0, Math.min(2, Number(dt) || 0));
    const touch = !!ctx.touch;
    const pick = (d, t) => (touch ? t : d);

    if (this.offRouteCooldown > 0) this.offRouteCooldown = Math.max(0, this.offRouteCooldown - stepDt);
    if (this.activeTip) {
      this.activeTip.remainSec -= stepDt;
      const leftWater = this.activeTip.id === 'water_full' &&
        (this.activeTip.sourceId !== ctx.nearFullWater?.id || ctx.inTent || ctx.building);
      if (leftWater || this.activeTip.remainSec <= 0) this.activeTip = null;
    }

    const dist = Number(ctx.distanceUnits) || 0;
    if (dist >= 8) this.events.moved = true;

    // 1. 优先检查高价值首次情境提示（每项每局只触发 1 次；偏航最多 2 次）
    if (!ctx.inTent && !ctx.building) {
      if (ctx.weatherPhase === 'warning' && !this.seen.has('weather_warn')) {
        this.seen.add('weather_warn');
        this._showTip(
          'weather_warn',
          pick('即将起风雪 · 按 C 提前预览附近背风扎营点', '即将起风雪 · 点「扎营」提前看附近背风点'),
          11,
        );
      } else if (ctx.isNight && !ctx.headlampOn && !this.seen.has('night_lamp')) {
        this.seen.add('night_lamp');
        const msg = ctx.hasLamp
          ? pick('夜色降临 · 按 H 打开头灯照亮脚下', '夜色降临 · 点底栏「头灯」照亮脚下')
          : pick('夜色降临 · 未携头灯，建议按 C 找背风处扎营过夜', '夜色降临 · 未携头灯，建议点「扎营」过夜');
        this._showTip('night_lamp', msg, 10);
      } else if (ctx.nearSupplyCamp && !this.seen.has(`supply:${ctx.nearSupplyCamp}`)) {
        this.seen.add(`supply:${ctx.nearSupplyCamp}`);
        this._showTip(
          `supply:${ctx.nearSupplyCamp}`,
          pick(
            `已到「${ctx.nearSupplyCamp}」· 有应急干粮，按 J 在手记概要领取`,
            `已到「${ctx.nearSupplyCamp}」· 有应急干粮，点「手记」领取`,
          ),
          11,
        );
      } else if (!ctx.steady && (Math.abs(ctx.slope || 0) >= 0.24 || (ctx.danger || 0) > 0.14) && (ctx.activitySec || 0) > 15 && !this.seen.has('steep_steady')) {
        this.seen.add('steep_steady');
        this._showTip(
          'steep_steady',
          pick('前方坡陡易滑 · 按 V 切稳步防滑，下坡勿持续疾跑', '前方坡陡易滑 · 点「稳步」防滑，下坡勿疾跑'),
          9,
        );
      } else if (ctx.nearFullWater && !this.seen.has('water_full')) {
        this.seen.add('water_full');
        this._showTip(
          'water_full',
          pick(
            `路过「${ctx.nearFullWater.name}」· 水瓶当前已满，饮水有空余后可按 F 补水`,
            `路过「${ctx.nearFullWater.name}」· 水瓶当前已满，饮水有空余后可点补水`,
          ),
          9,
        );
        this.activeTip.sourceId = ctx.nearFullWater.id;
      }
    }

    // 偏离主路/支路检测（仅在导航辅助关闭且不在帐内时生效）
    const offUnits = Number(ctx.offRouteUnits) || 0;
    if (!ctx.navOn && !ctx.inTent && offUnits >= 48) {
      this.offRouteSec += stepDt;
      if (this.offRouteSec >= 4 && this.offRouteCooldown <= 0 && this.offRouteCount < 2 && !this.activeTip) {
        this.offRouteCount++;
        this.offRouteCooldown = 90;
        const meters = Math.round(offUnits * (ctx.altScale || 8));
        this._showTip(
          `off_route:${this.offRouteCount}`,
          pick(
            `已偏离主路约 ${meters} 米 · 按 M 看地图核对方向，或在图内开启导航辅助`,
            `已偏离主路约 ${meters} 米 · 点「地图」核对方向，或在图内开导航`,
          ),
          11,
        );
      }
    } else {
      this.offRouteSec = Math.max(0, this.offRouteSec - stepDt * 2);
    }

    if (this.activeTip) return { ...this.activeTip, canDismiss: true };

    // 2. 开局 4 步自然微引导
    if (this.stepIndex < ONBOARD_STEPS.length) {
      this.stepShownSec += stepDt;
      const step = ONBOARD_STEPS[this.stepIndex];
      let done = false;
      if (step.id === 'move') done = dist >= 10 || (this.events.moved && this.events.cameraTurned);
      else if (step.id === 'map') done = this.events.mapOpened || this.events.navToggled || dist >= 50 || this.stepShownSec >= 24;
      else if (step.id === 'camp') done = this.events.campOpened || this.events.journalOpened || dist >= 115 || this.stepShownSec >= 24;
      else if (step.id === 'survival') done = this.events.survivalActed || this.stepShownSec >= 16;

      if (done) {
        this.stepIndex++;
        this.stepShownSec = 0;
      }
      if (this.stepIndex < ONBOARD_STEPS.length) {
        const cur = ONBOARD_STEPS[this.stepIndex];
        return {
          id: `onboard:${cur.id}`,
          kind: 'onboard',
          step: this.stepIndex + 1,
          total: ONBOARD_STEPS.length,
          text: touch ? cur.touch : cur.desktop,
          canDismiss: true,
        };
      }
    }
    return null;
  }
}
