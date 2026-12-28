// 角色进食与使用物品动作的状态机与姿态曲线（纯逻辑，无 Three.js / DOM 依赖）。

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const ITEM_ACTIONS = Object.freeze({
  eat:       { id: 'eat',       duration: 1.85, priority: 2, allowMove: true,  prop: 'food',   crouch: 0,    hideRightPole: true, hideLeftPole: false },
  drink:     { id: 'drink',     duration: 1.95, priority: 2, allowMove: true,  prop: 'water',  crouch: 0,    hideRightPole: true, hideLeftPole: false },
  fillWater: { id: 'fillWater', duration: 1.65, priority: 3, allowMove: false, prop: 'water',  crouch: 0.65, hideRightPole: true, hideLeftPole: true  },
  lamp:      { id: 'lamp',      duration: 0.78, priority: 2, allowMove: true,  prop: null,     crouch: 0,    hideRightPole: true, hideLeftPole: false },
  cairn:     { id: 'cairn',     duration: 1.25, priority: 3, allowMove: false, prop: 'stone',  crouch: 0.55, hideRightPole: true, hideLeftPole: true  },
  gift:      { id: 'gift',      duration: 1.15, priority: 2, allowMove: true,  prop: 'pouch',  crouch: 0,    hideRightPole: true, hideLeftPole: false },
  treat:     { id: 'treat',     duration: 1.60, priority: 3, allowMove: false, prop: 'medkit', crouch: 0.35, hideRightPole: true, hideLeftPole: true  },
  repair:    { id: 'repair',    duration: 1.60, priority: 3, allowMove: false, prop: 'tool',   crouch: 0.45, hideRightPole: true, hideLeftPole: true  },
  trailMap:  { id: 'trailMap',  duration: 3.40, priority: 1, allowMove: true, prop: 'sat', crouch: 0, hideRightPole: true, hideLeftPole: false },
  photo:     { id: 'photo',     duration: 3.00, priority: 1, allowMove: true, prop: 'sat', crouch: 0, hideRightPole: true, hideLeftPole: true },
  evac:      { id: 'evac',      duration: 1.80, priority: 4, allowMove: true,  prop: 'sat',    crouch: 0,    hideRightPole: true, hideLeftPole: false },
});

export function isItemAction(actionId) {
  return typeof actionId === 'string' && Object.hasOwn(ITEM_ACTIONS, actionId);
}

export function createItemPoseState() {
  return {
    action: null,
    elapsed: 0,
    duration: 0,
    mix: 0,
    prop: null,
  };
}

export function clearItemAction(state) {
  if (!state) return;
  state.action = null;
  state.elapsed = 0;
  state.duration = 0;
  state.mix = 0;
  state.prop = null;
}

export function triggerItemAction(state, actionId) {
  if (!state || !isItemAction(actionId)) return false;
  const next = ITEM_ACTIONS[actionId];
  if (state.action) {
    const cur = ITEM_ACTIONS[state.action];
    if (cur && next.priority < cur.priority) return false;
  }
  state.action = next.id;
  state.elapsed = 0;
  state.duration = next.duration;
  state.mix = 0.001;
  state.prop = next.prop;
  return true;
}

export function stepItemAction(state, dt, ctx = {}) {
  if (!state || !state.action) return null;
  const def = ITEM_ACTIONS[state.action];
  if (!def) {
    clearItemAction(state);
    return null;
  }
  const hardInterrupt = !!(
    ctx.downed
    || (ctx.fallLeft || 0) > 0
    || ctx.tumbling
    || ctx.sliding
    || ctx.airborne
    || ctx.insideTent
    || ctx.crouching
    || ctx.sprinting
    || (!def.allowMove && ctx.moving)
  );
  if (hardInterrupt) {
    clearItemAction(state);
    return null;
  }
  const stepDt = Math.max(0, Math.min(0.25, Number(dt) || 0));
  state.elapsed += stepDt;
  if (state.elapsed >= state.duration) {
    clearItemAction(state);
    return null;
  }
  const u = clamp(state.elapsed / Math.max(1e-4, state.duration), 0, 1);
  const fadeIn = smoothstep(0, 0.18, u);
  const fadeOut = 1 - smoothstep(0.80, 1.0, u);
  state.mix = fadeIn * fadeOut;
  return def;
}

/**
 * 计算当前帧的姿态目标。
 * 约定（对齐 outfit.js）：
 * - arms[0] 为 side=+1（左臂），arms[1] 为 side=-1（右臂）；
 * - shoulder.x < 0 向前/上方抬臂；shoulder.z = -side * inward 向胸口/面部内收；
 * - head.x < 0 抬头，head.x > 0 低头。
 */
export function computeItemPose(state, { reducedMotion = false } = {}) {
  if (!state || !state.action || state.mix <= 0.001) return null;
  const def = ITEM_ACTIONS[state.action];
  if (!def) return null;
  const u = clamp(state.elapsed / Math.max(1e-4, state.duration), 0, 1);
  const mix = state.mix;
  const amp = reducedMotion ? 0.35 : 1;
  const hold = smoothstep(0.18, 0.30, u) * (1 - smoothstep(0.72, 0.86, u));

  const pose = {
    action: def.id,
    mix,
    u,
    prop: def.prop,
    crouchAdd: def.crouch * mix,
    hideRightPole: def.hideRightPole && mix > 0.15,
    hideLeftPole: def.hideLeftPole && mix > 0.15,
    headX: 0,
    headY: 0,
    headZ: 0,
    upperX: 0,
    upperY: 0,
    right: null, // side = -1
    left: null,  // side = +1
    propRotX: 0,
    propRotY: 0,
    propRotZ: 0,
    splash: 0,
  };

  if (def.id === 'eat') {
    // 0.0~0.24 递食到嘴边；0.24~0.76 两口咬合咀嚼；0.76~1.0 收回
    const reach = smoothstep(0.08, 0.28, u) * (1 - smoothstep(0.76, 0.96, u));
    const biteWave = Math.sin(clamp((u - 0.22) / 0.56, 0, 1) * Math.PI * 2.0);
    const bite = Math.max(0, biteWave) * reach * amp;
    const chew = Math.sin(u * Math.PI * 6.5) * hold * amp;
    pose.right = {
      shoulderX: -1.14 - 0.16 * bite - 0.04 * chew,
      shoulderY: 0.18 * reach,
      shoulderZ: 0.36 + 0.06 * bite,
      elbowX: -1.46 - 0.22 * bite - 0.10 * chew,
    };
    pose.upperX = 0.05 * reach * mix;
    pose.upperY = -0.06 * reach * mix;
    pose.headX = (0.10 + 0.07 * chew - 0.04 * bite) * mix;
    pose.headY = 0.06 * reach * mix;
    pose.headZ = -0.05 * bite * mix;
    pose.propRotX = -0.32 - 0.26 * bite;
    pose.propRotZ = 0.16 * reach;
  } else if (def.id === 'drink') {
    // 三段真实饮水：抬壶凑嘴 -> 分两口仰头倾壶吞咽 -> 回正收壶
    const lift = smoothstep(0.05, 0.26, u) * (1 - smoothstep(0.76, 0.96, u));
    const pour = smoothstep(0.22, 0.36, u) * (1 - smoothstep(0.70, 0.84, u));
    const gulp = (0.5 + 0.5 * Math.sin(clamp((u - 0.24) / 0.52, 0, 1) * Math.PI * 3.0)) * pour * amp;
    pose.right = {
      shoulderX: -1.36 - 0.16 * pour * amp - 0.06 * gulp,
      shoulderY: 0.22 * lift,
      shoulderZ: 0.32 + 0.08 * pour,
      elbowX: -1.58 - 0.18 * pour * amp - 0.10 * gulp,
    };
    pose.upperX = (-0.07 * pour * amp) * mix;
    pose.upperY = -0.08 * lift * mix;
    pose.headX = (-0.28 * pour * amp - 0.06 * gulp) * mix;
    pose.headY = 0.05 * lift * mix;
    pose.headZ = (0.07 * pour * amp) * mix;
    pose.propRotX = -0.25 * lift - 0.95 * pour - 0.14 * gulp;
    pose.propRotZ = 0.24 * pour;
  } else if (def.id === 'fillWater') {
    // 四段真实泉眼取水：深蹲前探 -> 倾壶入水舀取(水花) -> 提起甩水拧盖 -> 起身
    const dipIn = smoothstep(0.16, 0.36, u) * (1 - smoothstep(0.56, 0.72, u));
    const capPhase = smoothstep(0.62, 0.78, u) * (1 - smoothstep(0.88, 0.98, u));
    const scoop = Math.sin(clamp((u - 0.20) / 0.45, 0, 1) * Math.PI * 2.5) * dipIn * amp;
    const twist = Math.sin(u * Math.PI * 10.0) * capPhase * amp;
    pose.crouchAdd = (0.72 * smoothstep(0.06, 0.26, u) * (1 - smoothstep(0.78, 0.98, u))) * mix;
    pose.upperX = (0.34 * dipIn + 0.16 * capPhase + 0.12 * (1 - dipIn)) * mix;
    pose.upperY = (-0.12 * dipIn) * mix;
    pose.headX = (0.38 * dipIn + 0.22 * capPhase + 0.18 * (1 - dipIn)) * mix;
    pose.headY = (0.10 * dipIn) * mix;
    pose.right = {
      shoulderX: -0.92 - 0.34 * dipIn - 0.10 * scoop + 0.12 * capPhase,
      shoulderY: 0.16 * dipIn + 0.22 * capPhase,
      shoulderZ: 0.12 + 0.18 * capPhase,
      elbowX: -0.36 - 0.14 * dipIn + 0.12 * scoop - 0.78 * capPhase,
    };
    pose.left = {
      // 舀水时左手搭左膝稳重心，提壶后抬起协助拧紧壶盖
      shoulderX: -0.78 * (1 - capPhase) - 0.96 * capPhase,
      shoulderY: -0.22 * capPhase,
      shoulderZ: -0.14 - 0.16 * capPhase,
      elbowX: -0.44 * (1 - capPhase) - (1.12 + 0.14 * twist) * capPhase,
    };
    pose.propRotX = 0.85 * dipIn + 0.20 * scoop - 0.15 * capPhase;
    pose.propRotZ = -0.24 * dipIn + 0.18 * twist;
    pose.splash = dipIn;
  } else if (def.id === 'lamp') {
    const tap = Math.sin(u * Math.PI * 2.0) * hold * amp;
    pose.right = {
      shoulderX: -2.06 - 0.10 * tap,
      shoulderY: 0.18 * hold,
      shoulderZ: 0.28,
      elbowX: -1.38 - 0.14 * tap,
    };
    pose.headX = -0.06 * hold * mix;
    pose.headZ = -0.09 * hold * amp * mix;
  } else if (def.id === 'cairn') {
    const liftStone = smoothstep(0.16, 0.44, u);
    const setDown = smoothstep(0.46, 0.76, u);
    pose.upperX = (0.30 - 0.10 * liftStone + 0.14 * setDown) * mix;
    pose.headX = (0.34 + 0.06 * setDown) * mix;
    pose.right = {
      shoulderX: -0.92 - 0.32 * liftStone + 0.18 * setDown * amp,
      shoulderY: 0.14,
      shoulderZ: 0.22,
      elbowX: -0.62 + 0.22 * setDown * amp,
    };
    pose.left = {
      shoulderX: -0.88 - 0.28 * liftStone + 0.16 * setDown * amp,
      shoulderY: -0.14,
      shoulderZ: -0.22,
      elbowX: -0.66 + 0.20 * setDown * amp,
    };
  } else if (def.id === 'gift') {
    const extend = smoothstep(0.15, 0.42, u) * (1 - smoothstep(0.72, 0.94, u));
    pose.upperX = 0.12 * extend * mix;
    pose.upperY = -0.10 * extend * mix;
    pose.right = {
      shoulderX: -1.24 - 0.10 * extend,
      shoulderY: 0.12 * extend,
      shoulderZ: 0.08,
      elbowX: -0.28 - 0.08 * (1 - extend),
    };
    pose.headX = 0.06 * mix;
    pose.headY = 0.08 * extend * mix;
  } else if (def.id === 'treat' || def.id === 'repair') {
    const work = Math.sin(u * Math.PI * 5.2) * hold * amp;
    const work2 = Math.cos(u * Math.PI * 5.2) * hold * amp;
    pose.upperX = (0.22 + 0.04 * work2) * mix;
    pose.headX = (0.30 + 0.04 * work) * mix;
    pose.right = {
      shoulderX: -0.88 + 0.10 * work,
      shoulderY: 0.18,
      shoulderZ: 0.30 + 0.05 * work2,
      elbowX: -1.20 - 0.16 * work,
    };
    pose.left = {
      shoulderX: -0.84 - 0.08 * work,
      shoulderY: -0.18,
      shoulderZ: -0.28 - 0.05 * work2,
      elbowX: -1.16 + 0.12 * work,
    };
    pose.propRotZ = 0.25 * work;
  } else if (def.id === 'trailMap' || def.id === 'photo') {
    const photo = def.id === 'photo';
    pose.right = { shoulderX: photo ? -1.38 : -.83, shoulderY: .16, shoulderZ: .17, elbowX: -1.18 };
    if (photo) pose.left = { shoulderX: -1.3, shoulderY: -.18, shoulderZ: -.17, elbowX: -1.26 };
    pose.headX = (photo ? -.08 : .3) * mix;
    pose.propRotX = photo ? .05 : .3;
    pose.propRotZ = photo ? 1.57 : 0;
  } else if (def.id === 'evac') {
    // 高举搜星 -> 低头确认屏幕
    const sky = smoothstep(0.10, 0.35, u) * (1 - smoothstep(0.55, 0.72, u));
    const check = Math.sin(u * Math.PI * 3.0) * hold * amp;
    pose.right = {
      shoulderX: -1.14 - 0.56 * sky,
      shoulderY: 0.14,
      shoulderZ: 0.24 - 0.10 * sky,
      elbowX: -1.26 + 0.48 * sky + 0.06 * check,
    };
    pose.headX = (-0.18 * sky + 0.18 * (1 - sky)) * mix;
    pose.propRotX = -0.35 * sky + 0.22 * (1 - sky);
  }

  return pose;
}
