import assert from 'node:assert/strict';
import {
  prepModeGuide,
  formatActionableWarning,
  formatActionableWarnings,
  TrekGuide,
} from '../../public/shared/trek-guide.js';

// 1. 准备页三模式说明均完整
for (const mode of ['roam', 'trek', 'extreme']) {
  const g = prepModeGuide(mode);
  assert.ok(g.title && g.badge && Array.isArray(g.bullets) && g.bullets.length >= 2, `${mode} prep guide present`);
}
assert.ok(prepModeGuide('trek').bullets.some((b) => b.includes('M') && b.includes('导航')), 'trek prep guide mentions map/nav');

// 2. 警报症状 → 可执行指引（桌面与触屏区分）
assert.ok(formatActionableWarning({ key: 'hydration', label: '缺水' }, { touch: false }).includes('按 G'));
assert.ok(formatActionableWarning({ key: 'hydration', label: '缺水' }, { touch: true }).includes('喝水'));
assert.ok(formatActionableWarning({ key: 'temp', label: '重度失温' }, { inTent: false }).includes('按 C'));
assert.ok(formatActionableWarning({ key: 'temp', label: '重度失温' }, { inTent: true }).includes('煮热食'));
assert.ok(formatActionableWarning({ key: 'injury-sprain', label: '扭伤未处理' }, { inTent: false }).includes('急救包'));
const combined = formatActionableWarnings([
  { key: 'satiety', label: '饥饿' },
  { key: 'hydration', label: '缺水' },
]);
assert.ok(combined.includes('进食') && combined.includes('缺水'), 'keeps actionable primary and concise secondary');

// 3. 开局 4 步微引导与存储持久化
const store = new Map();
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const guide = new TrekGuide({ storage });
guide.resetRun('trek', { resumed: false });

const step1 = guide.update(0.2, { distanceUnits: 0 });
assert.equal(step1?.id, 'onboard:move', 'starts on move step');
guide.markCameraTurned();
const step2 = guide.update(0.2, { distanceUnits: 9 });
assert.equal(step2?.id, 'onboard:map', 'advances to map step after move + turn');
guide.markMapOpened();
const step3 = guide.update(0.2, { distanceUnits: 12 });
assert.equal(step3?.id, 'onboard:camp', 'advances to camp step after map open');
guide.markCampOpened();
const step4 = guide.update(0.2, { distanceUnits: 15 });
assert.equal(step4?.id, 'onboard:survival', 'advances to survival step after camp open');
guide.markSurvivalAction();
const afterOnboard = guide.update(0.2, { distanceUnits: 16 });
assert.equal(afterOnboard, null, 'completes onboarding cleanly');

// 4. 首次情境提示（每项每局只触发 1 次）
const warnTip = guide.update(0.2, { weatherPhase: 'warning', inTent: false });
assert.equal(warnTip?.id, 'weather_warn', 'triggers weather warning camp tip');
for (let i = 0; i < 20; i++) guide.update(1, { weatherPhase: 'warning', inTent: false });
assert.equal(guide.update(0.2, { weatherPhase: 'warning', inTent: false }), null, 'weather warning tip does not repeat');

const nightTip = guide.update(0.2, { isNight: true, headlampOn: false, hasLamp: true });
assert.equal(nightTip?.id, 'night_lamp');
assert.ok(nightTip.text.includes('按 H'), 'desktop night tip mentions H');
for (let i = 0; i < 15; i++) guide.update(1, { isNight: true, headlampOn: false, hasLamp: true });

const spring = { id: 'w-2900', name: '2900营地泉眼' };
const waterTip = guide.update(0.2, { nearFullWater: spring });
assert.equal(waterTip?.id, 'water_full');
assert.ok(waterTip.text.includes(spring.name) && waterTip.text.includes('按 F 补水'));
assert.equal(guide.update(0.2, {}), null, 'leaving the spring clears the tip');

const steepTip = guide.update(0.2, { steady: false, slope: -0.28, activitySec: 25 });
assert.equal(steepTip?.id, 'steep_steady');
assert.ok(steepTip.text.includes('V'));
for (let i = 0; i < 15; i++) guide.update(1, { steady: false, slope: -0.28, activitySec: 25 });

// 5. 偏航提醒（持续 >= 4 秒触发，导航开启时不触发）
assert.equal(guide.update(2, { navOn: true, offRouteUnits: 60 }), null, 'no off-route tip when nav is on');
assert.equal(guide.update(2, { navOn: false, offRouteUnits: 55 }), null, 'requires sustained off-route');
const offTip = guide.update(2.2, { navOn: false, offRouteUnits: 55, altScale: 8 });
assert.equal(offTip?.id, 'off_route:1');
assert.ok(offTip.text.includes('440 米') && offTip.text.includes('M'));

// 6. 关闭引导持久化 & 非 trek 模式不弹引导
guide.dismiss();
assert.equal(guide.update(0.2, { isNight: true, hasLamp: true }), null, 'dismissed guide returns null');
const guide2 = new TrekGuide({ storage });
assert.equal(guide2.dismissed, true, 'dismissed preference persists');
guide2.restore();
guide2.resetRun('roam', { resumed: false });
assert.equal(guide2.update(0.2, { distanceUnits: 0 }), null, 'roam mode stays silent');

console.log('PASS trek-guide covers prep summary, actionable warnings, onboarding, and one-shot contextual tips');
