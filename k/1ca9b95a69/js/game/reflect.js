// Planar reflection for one horizontal floor mesh (core three only: this is the Reflector idea, done by hand).
// The scene is rendered a second time from a camera mirrored in the floor plane into a small target;
// the floor's own MeshStandardMaterial then mixes that image in by a Fresnel term.
import * as THREE from '../three.js';

export function makeFloorReflection(renderer, floor, { scale = 0.5, strength = 1 } = {}) {
  const box = new THREE.Box3().setFromObject(floor);
  const origin = new THREE.Vector3(0, box.max.y, 0), normal = new THREE.Vector3(0, 1, 0);
  const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const camPos = new THREE.Vector3(), view = new THREE.Vector3(), look = new THREE.Vector3(), target = new THREE.Vector3(), rot = new THREE.Matrix4();
  const cam = new THREE.PerspectiveCamera();
  const texMat = new THREE.Matrix4();
  const half = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
  const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(Math.max(64, Math.round(buf.x * scale)), Math.max(64, Math.round(buf.y * scale)), { type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true });
  if (!half) rt.texture.colorSpace = THREE.SRGBColorSpace; // 8 bit: keep precision in the darks
  rt.texture.minFilter = rt.texture.magFilter = THREE.LinearFilter; rt.texture.generateMipmaps = false;

  const uniforms = { tRefl: { value: rt.texture }, uReflMat: { value: texMat }, uReflK: { value: strength }, uReflPx: { value: new THREE.Vector2(1 / rt.width, 1 / rt.height) } };
  const mats = Array.isArray(floor.material) ? floor.material : [floor.material];
  const saved = mats.map(m => ({ m, obc: m.onBeforeCompile, key: m.customProgramCacheKey, env: m.envMapIntensity }));
  for (const m of mats) {
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uReflMat;\nvarying vec4 vReflUv;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvReflUv = uReflMat * modelMatrix * vec4( transformed, 1.0 );');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tRefl;\nuniform float uReflK;\nuniform vec2 uReflPx;\nvarying vec4 vReflUv;')
        .replace('#include <opaque_fragment>', `
          // five taps: polished stone gives a soft image, not a mirror
          vec2 rflUv = vReflUv.xy / vReflUv.w;
          vec2 rflR = uReflPx * ( 1.5 + 5.0 * roughnessFactor );
          vec3 rflCol = texture2D( tRefl, rflUv ).rgb * 0.34
            + ( texture2D( tRefl, rflUv + rflR ).rgb + texture2D( tRefl, rflUv - rflR ).rgb
            + texture2D( tRefl, rflUv + vec2( rflR.x, -rflR.y ) ).rgb + texture2D( tRefl, rflUv + vec2( -rflR.x, rflR.y ) ).rgb ) * 0.165;
          float rflNdv = saturate( dot( normalize( vViewPosition ), normal ) );
          float rflF = 0.045 + 0.955 * pow( 1.0 - rflNdv, 4.0 );
          float rflK = clamp( ( rflF * 1.15 + 0.05 ) * uReflK * ( 1.0 - roughnessFactor * 0.9 ), 0.0, 0.62 );
          outgoingLight = mix( outgoingLight, rflCol, rflK );
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'floorRefl';
    m.needsUpdate = true;
  }

  function resize() {
    renderer.getDrawingBufferSize(buf);
    rt.setSize(Math.max(64, Math.round(buf.x * scale)), Math.max(64, Math.round(buf.y * scale)));
    uniforms.uReflPx.value.set(1 / rt.width, 1 / rt.height);
  }
  /** Render the mirrored view. Call before the main render of the frame. */
  function render(scene, camera) {
    camPos.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(origin, camPos);
    if (view.dot(normal) > 0) return; // camera is under the floor
    view.reflect(normal).negate().add(origin);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(camPos);
    target.subVectors(origin, look).reflect(normal).negate().add(origin);
    cam.position.copy(view); cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal); cam.lookAt(target);
    cam.near = camera.near; cam.far = camera.far; cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    texMat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // oblique near plane: clip everything below the floor
    plane.setFromNormalAndCoplanarPoint(normal, origin).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = cam.projectionMatrix.elements;
    q.x = (Math.sign(clip.x) + e[8]) / e[0]; q.y = (Math.sign(clip.y) + e[9]) / e[5]; q.z = -1; q.w = (1 + e[10]) / e[14];
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
    const prev = renderer.getRenderTarget(), vis = floor.visible;
    floor.visible = false;
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
    renderer.setRenderTarget(prev); floor.visible = vis;
  }
  function dispose() {
    rt.dispose();
    for (const s of saved) { s.m.onBeforeCompile = s.obc; s.m.customProgramCacheKey = s.key; s.m.envMapIntensity = s.env; s.m.needsUpdate = true; }
  }
  return { render, resize, dispose, uniforms, target: rt };
}
