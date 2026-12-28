import { createHiker, animateHiker, showBubble, disposeSprite } from './player.js';
import { AI_RANGE } from '/shared/encounters.js';
import { aiVisibility, placeHikerBubble } from './ai-visibility.js';
import { groundY } from './relief.js';
import { routePointByDist } from '/shared/mountain.js';
import { distance } from '/shared/progress.js';
import { travellerPosition } from '/shared/stories.js';

// Continue the walk independently of the event slot, including on late join.
// The room shares a route and time once, without per-frame NPC packets.
export function travellers(scene, disposeHiker, surface = groundY) {
  const walkers = new Map();
  function add(plan) {
    if (plan && !plan.hikerId && !walkers.has(plan.id)) walkers.set(plan.id, { plan, hiker: null });
  }
  function clear() {
    for (const { hiker } of walkers.values()) if (hiker) disposeHiker(hiker);
    walkers.clear();
  }
  function update(player, simSec, dt, camera, isNight) {
    let light = null, closest = AI_RANGE;
    for (const [id, walker] of walkers) {
      const { plan } = walker;
      // A room can sit empty for hours. Keep the departure on the same
      // simulation timeline as the approach, even when client clocks differ.
      const now = plan.startSim == null ? Date.now() : plan.start + (simSec - plan.startSim) * 1000;
      const pos = travellerPosition(plan, now);
      const range = distance(player.pos, pos);
      const far = range > AI_RANGE + 12;
      if (far) {
        if (walker.hiker) disposeHiker(walker.hiker);
        walker.hiker = null;
        if (now >= plan.expires) walkers.delete(id);
        continue;
      }
      if (!walker.hiker) {
        const h = (walker.hiker = createHiker('#dc9233', '徒步者', 'light'));
        h.tag.visible = false;
        h.surface = surface;
        h.root.name = 'rescued-' + id;
        scene.add(h.root);
      }
      const h = walker.hiker;
      const elapsed = Math.max(0, (now - plan.start) / 1000);
      h.root.position.set(pos.x, surface(pos.x, pos.z), pos.z);
      if (!aiVisibility(h, range)) continue;
      const ahead = routePointByDist(pos.s + 1),
        behind = routePointByDist(pos.s - 1);
      const heading = Math.atan2(ahead.x - behind.x, ahead.z - behind.z);
      const slope = (surface(ahead.x, ahead.z) - surface(behind.x, behind.z)) / 2;
      const face = plan.face ?? heading;
      const turn = Math.min(1, Math.max(0, (elapsed - 2.9) / 1.1));
      const initial = plan.yaw ?? face;
      const yaw = initial + Math.min(1, elapsed) * Math.atan2(Math.sin(face - initial), Math.cos(face - initial));
      h.root.rotation.y = yaw + turn * Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw));
      h.fatigue = Math.max(0, 100 - elapsed * 25);
      animateHiker(h, dt, pos.speed, slope, 0.15);
      h.headlamp.visible = isNight && plan.kind === 'light';
      if (h.headlamp.visible && range < closest) {
        h.headlamp.material.emissiveIntensity = 2.4;
        light = h;
        closest = range;
      }
      if (elapsed < 5) {
        if (!h.bubble) showBubble(h, '谢谢！我歇一下就走。');
        placeHikerBubble(h, camera, 192);
        h.bubble.sprite.material.opacity = h.tag.material.opacity * Math.min(1, (5 - elapsed) * 2);
      } else if (h.bubble) {
        h.root.remove(h.bubble.sprite);
        disposeSprite(h.bubble.sprite);
        h.bubble = null;
      }
    }
    return light;
  }
  return { add, update, clear };
}
