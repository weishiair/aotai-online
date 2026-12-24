import * as THREE from 'three';

// Only the water pass reads this texture. Render in linear space and clip the
// virtual camera's frustum at the waterline to keep the lake bed out of view.
export function lakeReflection(renderer, scene, camera, lake, labels) {
  const mirror = new THREE.PerspectiveCamera();
  const view = new THREE.Vector3(),
    up = new THREE.Vector3(),
    plane = new THREE.Plane();
  const clip = new THREE.Vector4(),
    corner = new THREE.Vector4();
  const frustum = new THREE.Frustum(),
    matrix = new THREE.Matrix4();
  const uniforms = lake.material.uniforms;
  let target;
  // The linear mirror target needs a different set of shader programs.
  // Compile visible materials over several frames on approach, leaving
  // the regular water shader in use until the first mirror pass is ready.
  let queue = null, ready = false;
  function prepare() {
    if (!queue) {
      queue = [];
      const seen = new Set();
      scene.traverseVisible(obj => {
        if (obj === lake || !obj.material || obj.children.length ||
            !obj.layers.test(mirror.layers) || seen.has(obj.material)) return;
        seen.add(obj.material);
        queue.push(obj);
      });
    }
    const prev = renderer.getRenderTarget();
    const start = performance.now();
    const count = renderer.info.programs.length;
    try {
      renderer.setRenderTarget(target);
      while (queue.length) {
        renderer.compile(queue.pop(), mirror, scene);
        if (renderer.info.programs.length !== count || performance.now() - start > 1) break;
      }
      // A queued link can finish later than compile() returns. Keep the
      // ordinary sky reflection until Chrome reports completion.
      ready = queue.length === 0 && renderer.info.programs.every(p => p.isReady?.() !== false);
    } finally {
      renderer.setRenderTarget(prev);
    }
  }
  function release() {
    target?.dispose();
    target = null;
    uniforms.uMirror.value = null;
    uniforms.uReflection.value = 0;
  }
  return function render(size) {
    const y = lake.position.y,
      distance = lake.position.distanceTo(camera.position);
    uniforms.uReflection.value = 0;
    if (!size || distance > (ready ? 125 : 245)) {
      if (target) release();
      queue = null;
      return;
    }
    if (!ready) {
      if (!target) target = new THREE.WebGLRenderTarget(size, size);
      prepare();
      return;
    }
    if (distance >= 114) return;
    if (camera.position.y <= y + 0.04 || uniforms.uStorm.value > 0.92) return;
    camera.updateMatrixWorld();
    lake.updateWorldMatrix(true, false);
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!frustum.setFromProjectionMatrix(matrix).intersectsObject(lake)) return;
    if (target?.width !== size) {
      release();
      target = new THREE.WebGLRenderTarget(size, size);
    }
    mirror.copy(camera, false);
    mirror.layers.set(0);
    mirror.position.y = 2 * y - camera.position.y;
    camera.getWorldDirection(view);
    view.y *= -1;
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    mirror.up.set(-up.x, up.y, -up.z);
    mirror.lookAt(view.add(mirror.position));
    mirror.updateMatrixWorld();
    plane.setComponents(0, 1, 0, -y).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = mirror.projectionMatrix.elements;
    corner.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    const dot = clip.dot(corner);
    if (dot < 0.0001) return;
    clip.multiplyScalar(2 / dot);
    p[2] = clip.x;
    p[6] = clip.y;
    p[10] = clip.z + 1;
    p[14] = clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    uniforms.uMirrorMatrix.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    const oldTarget = renderer.getRenderTarget(),
      shadows = renderer.shadowMap.autoUpdate,
      visible = labels.visible;
    try {
      lake.visible = labels.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, mirror);
      uniforms.uMirror.value = target.texture;
      uniforms.uReflection.value = 1 - THREE.MathUtils.smoothstep(distance, 74, 114);
    } finally {
      renderer.setRenderTarget(oldTarget);
      renderer.shadowMap.autoUpdate = shadows;
      labels.visible = visible;
      lake.visible = true;
    }
  };
}
