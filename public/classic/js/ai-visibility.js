import { MathUtils } from 'three';
import { AI_RANGE } from '/shared/encounters.js';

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
