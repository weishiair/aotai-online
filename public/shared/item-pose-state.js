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
    headZ: 0,
    upperX: 0,
    right: null, // side = -1
    left: null,  // side = +1
    propRotX: 0,
    propRotZ: 0,
  };

  if (def.id === 'eat') {
    const chew = Math.sin(u * Math.PI * 5.2) * hold * amp;
    const bite = Math.sin(u * Math.PI * 2.4) * hold * amp;
    pose.right = {
      shoulderX: -1.12 - 0.10 * bite,
      shoulderZ: 0.34,
      elbowX: -1.42 - 0.16 * chew,
    };
    pose.headX = (0.08 + 0.07 * chew) * mix;
    pose.propRotX = -0.35 - 0.2 * bite;
  } else if (def.id === 'drink') {
    const sip = Math.sin(u * Math.PI * 1.5) * hold * amp;
    pose.right = {
      shoulderX: -1.32 - 0.10 * hold * amp,
      shoulderZ: 0.30,
      elbowX: -1.58 - 0.12 * sip,
    };
    pose.headX = (-0.24 * hold * amp) * mix;
    pose.propRotX = -0.95 * hold;
    pose.propRotZ = 0.22 * hold;
  } else if (def.id === 'fillWater') {
    const scoop = Math.sin(u * Math.PI * 3.0) * hold * amp;
    pose.upperX = 0.22 * mix;
    pose.headX = 0.30 * mix;
    pose.right = {
      shoulderX: -0.96 - 0.12 * scoop,
      shoulderZ: 0.18,
      elbowX: -0.58 + 0.10 * scoop,
    };
    pose.left = {
      shoulderX: -0.84 - 0.08 * scoop,
      shoulderZ: -0.18,
      elbowX: -0.52,
    };
    pose.propRotX = 0.55 + 0.18 * scoop;
  } else if (def.id === 'lamp') {
    const tap = Math.sin(u * Math.PI * 2.0) * hold * amp;
    pose.right = {
      shoulderX: -2.02 - 0.08 * tap,
      shoulderZ: 0.28,
      elbowX: -1.34 - 0.12 * tap,
    };
    pose.headX = -0.05 * hold * mix;
  } else if (def.id === 'cairn') {
    const place = smoothstep(0.20, 0.55, u);
    pose.upperX = 0.24 * mix;
    pose.headX = 0.32 * mix;
    pose.right = {
      shoulderX: -1.06 - 0.12 * place * amp,
      shoulderZ: 0.16,
      elbowX: -0.44 + 0.14 * place * amp,
    };
    pose.left = {
      shoulderX: -0.78,
      shoulderZ: -0.16,
      elbowX: -0.58,
    };
  } else if (def.id === 'gift') {
    pose.upperX = 0.08 * mix;
    pose.right = {
      shoulderX: -1.16,
      shoulderZ: 0.12,
      elbowX: -0.34,
    };
    pose.headX = 0.04 * mix;
  } else if (def.id === 'treat' || def.id === 'repair') {
    const work = Math.sin(u * Math.PI * 5.0) * hold * amp;
    pose.upperX = 0.18 * mix;
    pose.headX = 0.26 * mix;
    pose.right = {
      shoulderX: -0.84 + 0.08 * work,
      shoulderZ: 0.28,
      elbowX: -1.16 - 0.14 * work,
    };
    pose.left = {
      shoulderX: -0.80 - 0.06 * work,
      shoulderZ: -0.26,
      elbowX: -1.12 + 0.10 * work,
    };
  } else if (def.id === 'evac') {
    const check = Math.sin(u * Math.PI * 2.5) * hold * amp;
    pose.right = {
      shoulderX: -1.08,
      shoulderZ: 0.24,
      elbowX: -1.24 + 0.06 * check,
    };
    pose.headX = 0.14 * mix;
  }

  return pose;
}
