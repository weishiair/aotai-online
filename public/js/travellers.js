import { createHiker, animateHiker, showBubble, disposeSprite } from './player.js';
import { AI_RANGE } from '/shared/encounters.js';
import { aiVisibility } from './ai-visibility.js';
import { groundY } from './relief.js';
import { routePointByDist } from '/shared/mountain.js';
import { distance } from '/shared/progress.js';
import { travellerPosition } from '/shared/stories.js';

// Continue the walk independently of the event slot, including on late join.
// The room shares a route and time once, without per-frame NPC packets.
export function travellers(scene, disposeHiker, surface = groundY) {
  const walkers = new Map();
  function add(plan) {
    if (plan && !walkers.has(plan.id)) walkers.set(plan.id, { plan, hiker: null });
  }
  function clear() {
    for (const { hiker } of walkers.values()) if (hiker) disposeHiker(hiker);
    walkers.clear();
  }
  function update(player, now, dt, camera) {
    for (const [id, walker] of walkers) {
      const { plan } = walker;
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
        const h = (walker.hiker = createHiker(
          '#dc9233',
          plan.kind === 'npc' ? '小岚' : '灯下的行者',
          'light',
        ));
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
      const face = plan.face ?? heading;
      const turn = Math.min(1, Math.max(0, (elapsed - 2.9) / 1.1));
      const stand = Math.min(1, Math.max(0, (elapsed - 0.7) / 0.7));
      const yaw = 1.4 + stand * Math.atan2(Math.sin(face - 1.4), Math.cos(face - 1.4));
      h.root.rotation.y = yaw + turn * Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw));
      h.fallLeft = Math.max(0, 1 - elapsed / 1.3);
      animateHiker(h, dt, pos.speed);
      const unit =
        (2 * camera.position.distanceTo(h.root.position)) /
        (innerHeight * camera.projectionMatrix.elements[5]);
      const width = Math.min(2.85, unit * 106);
      h.tag.scale.set(width, (width * 84) / 384, 1);
      h.tag.visible = elapsed >= 5;
      h.tag.position.y = 2.08;
      if (elapsed >= 1.3 && elapsed < 5) {
        if (!h.bubble) showBubble(h, '谢谢你！我能自己走了');
        const w = Math.min(4.7, unit * 192);
        h.bubble.sprite.scale.set(w, (w * 88) / 640, 1);
        h.bubble.sprite.position.y = 2.12;
        h.bubble.sprite.material.opacity = h.tag.material.opacity * Math.min(1, (5 - elapsed) * 2);
      } else if (h.bubble) {
        h.root.remove(h.bubble.sprite);
        disposeSprite(h.bubble.sprite);
        h.bubble = null;
      }
    }
  }
  return { add, update, clear };
}
