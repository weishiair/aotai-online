// 权威可复用的移动、失衡、滑坠、止滑与绳索拦截规则。
// 浏览器 main.js 与离线矩阵回放共用本模块（碰撞回调由调用方传入：浏览器传岩石碰撞，纯规则传地表碰撞）。
import { move } from './movement.js';

export const SLIP_PROTECTION_SECONDS = 0.2;

/**
 * 执行一帧本地移动预测。
 * actor: 拥有 pos:{x,y,z}, mode, derived, needs, stamina, fatigue, tempStage, wet, steady, sprinting,
 *        lock, assisted, carryingId, injury/injuries, hazardEffects, restrictions, footing 字段。
 * input: { x, z, sprint, jump }
 * ctx: { dt, heightAt, surfaceHeightAt, storm, collision, steadyInput }
 * 返回事件列表：[{ type: 'slideStart'|'brace'|'fall'|'criticalDown', severity, cause }]
 */
export function stepLocomotion(actor, input, ctx) {
  const { dt, heightAt, surfaceHeightAt, storm = 0, collision = null } = ctx;
  const events = [];
  const wasSliding = actor.sliding, wasFall = actor.fallLeft, prevDanger = actor.danger || 0;
  const len = Math.hypot(input.x || 0, input.z || 0);
  const sprintWant = !!input.sprint && !actor.steady;
  const c = ctx.storm != null ? storm : 0;

  // 地面静止时缓慢恢复重心稳定
  actor.recover = Math.max(0, (actor.recover || 0) - dt);
  if (actor.grounded && !actor.sliding && !actor.fallLeft && !actor.camping && actor.mode !== 'roam') {
    // 失衡增长由 movement.move 计算；这里提供坡度/横风/暗冰对 risk 的补充在 movement 内部通过 actor 参数生效
  }

  move(actor, { x: input.x || 0, z: input.z || 0, sprint: sprintWant, jump: !!input.jump }, dt, heightAt, surfaceHeightAt, c, collision);

  if (!wasSliding && actor.sliding) events.push({ type: 'slideStart', cause: actor.riskCause || '脚下打滑' });
  if (wasSliding && !actor.sliding && !actor.fallLeft && (actor.brace || 0) >= SLIP_PROTECTION_SECONDS) events.push({ type: 'brace' });
  if (!wasFall && actor.fallLeft > 0) {
    const sev = actor.impact || 1.6;
    events.push({ type: 'fall', severity: sev, critical: !!actor.critical });
    if (actor.critical) events.push({ type: 'criticalDown', cause: 'fall' });
  }
  actor.dangerPeak = Math.max(actor.dangerPeak || 0, actor.danger || 0);
  return events;
}
