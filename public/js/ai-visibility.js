import { MathUtils, Vector3 } from 'three';
import { AI_RANGE } from '/shared/encounters.js';
import { HIKER_HEIGHT } from './player.js';

const screen = new Vector3();
export function placeHikerBubble(h, camera, pixels) {
  const sprite = h.bubble.sprite;
  const position = h.root.position;
  const depth = -screen.copy(position).applyMatrix4(camera.matrixWorldInverse).z;
  if (depth <= 0) return;
  const unit = 2 * depth / (innerHeight * camera.projectionMatrix.elements[5]);
  const width = Math.min(5.6, unit * pixels), height = width * 88 / 640;
  sprite.scale.set(width, height, 1);
  sprite.position.y = HIKER_HEIGHT + .24;
  screen.copy(position).add(sprite.position).project(camera);
  const x = (1 + screen.x) * innerWidth / 2, y = (1 - screen.y) * innerHeight / 2;
  const hud = document.getElementById('centerHud').getBoundingClientRect();
  // On steep climbs put the caption below the boots, clear of the compass.
  // Leave a small dead band so it does not keep switching at the boundary.
  const below = y > 0 && hud.height > 0 && x + pixels / 2 > hud.left && x - pixels / 2 < hud.right &&
    y - height / unit < hud.bottom + (sprite.center.y ? 16 : 4);
  sprite.material.depthTest = !below;
  sprite.center.y = 0;
  if (below) {
    const feet = (1 - screen.copy(position).project(camera).y) * innerHeight / 2;
    sprite.position.y = 0;
    sprite.center.y = 1 + Math.max(8, hud.bottom + 6 - feet) * unit / height;
  }
}

// The outfit and tent hardware normally share materials with real players.
// Give only AI meshes a private set. Alpha hashing preserves opaque depth
// ordering through a distant figure's jacket, pack and layered equipment.
function prepare(h) {
  const copies = (h.aiMaterials ??= new Map());
  h.root.traverse((obj) => {
    if (!obj.isMesh || obj.userData.aiMaterial) return;
    const original = obj.material;
    let m = copies.get(original);
    if (!m) {
      m = original.clone();
      m.onBeforeCompile = original.onBeforeCompile;
      m.alphaHash = true;
      copies.set(original, m);
    }
    obj.material = m;
    obj.userData.aiMaterial = true;
  });
  h.aiTent = h.tent;
}

export function aiVisibility(h, range, arrival = 1) {
  const alpha = (1 - MathUtils.smoothstep(range, AI_RANGE - 46, AI_RANGE)) * arrival;
  h.root.visible = alpha > 0;
  if (!h.root.visible) return 0;
  if (!h.aiMaterials || h.tent !== h.aiTent) prepare(h);
  for (const m of h.aiMaterials.values()) m.opacity = alpha;
  const label = alpha * (1 - MathUtils.smoothstep(range, 48, 82));
  h.tag.material.opacity = label;
  if (h.downedMarker) h.downedMarker.material.opacity = alpha;
  if (h.bubble) h.bubble.sprite.material.opacity = label;
  return alpha;
}

export function disposeAI(h) {
  if (!h.aiMaterials) return;
  // The original lamp material was unique to the head. disposeHiker will
  // dispose its current copy, as well as the original tent dome material.
  for (const [original, copy] of h.aiMaterials) {
    if (copy === h.headlamp?.material) original.dispose();
    else copy.dispose();
  }
  h.aiMaterials.clear();
}
