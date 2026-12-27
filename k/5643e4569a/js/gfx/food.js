// Yiyecek ve içecekler: gerçek modeller (assets/models/food/*.glb), kendi sıvıları, ısırık ve yudum aşamaları.
// Sözleşme (docs/briefs/34, 38):
//   makeFood(id, opts) -> { obj, bites, setBite(n), setLevel(f), update(dt, t), dispose(), ready, lift, rest, ... }
//   foodPicture(id, { renderer, px }) -> Promise<dataURL>   menü görseli: gerçek modelin küçük stüdyo çizimi (önbellekli)
// obj'nin orijini üstünde durduğu yüzeydedir (masa, tepsi), birimi metre, önü +Z; fincanın kulpu +X'tedir.
// Model dosyaları tools/assets/cafe/ betikleriyle üretilir; kaynakları assets/KAYNAKLAR.md içindedir.
import * as THREE from '../three.js';
import { loadModel, spawn, retain, release } from './assets.js';

const TEX_BASE = new URL('../../../../assets/textures/cafe/', import.meta.url);
let QUALITY = 'medium';
/** 'low': porselen ve cam sade malzemeyle, buhar yok. Yeni üretilen nesneleri etkiler. */
export function setFoodQuality(q) { QUALITY = q || 'medium'; }

// ---------------------------------------------------------------- catalogue
// kind 'drink': sips yudumda biter, sıvı düzeyi iner.  kind 'pastry': bites ısırıkta biter, her ısırıkta bir sonraki aşama.
// size: tepside kapladığı yarıçap (m).  hold: elin tuttuğu yer (lift düğümünün yerel koordinatı) ve tutuş biçimi.
export const FOOD = {
  espresso: { kind: 'drink', model: 'food/espresso', liquid: 'crema', sips: 4, steam: 60, size: 0.064, hold: { x: 0.040, y: 0.032, z: 0, grip: 'handle' } },
  creme: { kind: 'drink', model: 'food/creme', liquid: 'foam', sips: 6, steam: 75, size: 0.08, hold: { x: 0.056, y: 0.040, z: 0, grip: 'handle' } },
  kruvasan: { kind: 'pastry', model: 'food/kruvasan', bites: 4, plate: true, size: 0.104, yaw: 3.64, hold: { x: -0.052, y: 0.026, z: 0, grip: 'pinch' } },
  ekler: { kind: 'pastry', model: 'food/ekler', bites: 3, plate: true, size: 0.097, yaw: 3.56, hold: { x: -0.046, y: 0.022, z: 0, grip: 'pinch' } },
  tart: { kind: 'pastry', model: 'food/tart', bites: 3, plate: true, size: 0.097, yaw: 3.49, hold: { x: -0.040, y: 0.013, z: 0, grip: 'pinch' } },
  // üç ayrı makaron: her lokmada biri gider. pieces: tabaktaki yer [x, y, z, rx, ry, rz], model düğümleri p0..p2 kendi merkezinde
  makaron: { kind: 'pastry', model: 'food/makaron', bites: 3, plate: true, size: 0.097, hold: { x: -0.018, y: 0.011, z: 0, grip: 'pinch' }, pieces: [[0.012, 0.0195, 0.021, 0.62, 3.3, 0], [0.024, 0, -0.012, 0, 3.0, 0], [-0.024, 0, -0.004, 0, 3.4, 0]] },
  portakal: { kind: 'drink', model: 'food/bardak', liquid: 'juice', sips: 5, size: 0.04, hold: { x: 0, y: 0.055, z: 0, grip: 'wrap' } },
  su: { kind: 'drink', model: 'food/bardak', liquid: 'water', sips: 4, size: 0.04, hold: { x: 0, y: 0.055, z: 0, grip: 'wrap' } },
};
const PLATE = 'food/tabak';
const LIQ = {
  crema: { tex: 'crema', dark: [0.030, 0.013, 0.005], rough: 0.5, thin: [0.02, 0.62], stain: [0.62, 0.40, 0.19], film: 0.5 },
  foam: { tex: 'foam', dark: [0.36, 0.215, 0.105], rough: 0.62, thin: [0.0, 0.42], stain: [0.80, 0.66, 0.48], film: 0.42 },
  juice: { tex: 'juice', body: [0.93, 0.36, 0.018], rough: 0.32, stain: [0.95, 0.5, 0.06], film: 0.16 },
  water: { body: [0.86, 0.93, 0.95], rough: 0.03 },
};

// ---------------------------------------------------------------- shared resources
const texCache = new Map(), loaded = new Map(), pending = new Map();   // name -> Texture ; model name -> template ; model name -> Promise
function tex(name, srgb = true) {
  let t = texCache.get(name);
  if (!t) {
    t = new THREE.TextureLoader().load(new URL(name + '.webp', TEX_BASE).href);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.flipY = false;
    texCache.set(name, t);
  }
  return t;
}
let blobTex = null;
function blob() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.62)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.34)'); gr.addColorStop(0.82, 'rgba(0,0,0,0.09)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  blobTex = new THREE.CanvasTexture(c); return blobTex;
}
/** Yumuşak temas gölgesi: nesnenin altındaki yüzeye yatan koyu leke (gölge haritası bu ölçekte yetmez). */
function contactShadow(radius, strength = 1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blob(), transparent: true, opacity: 0.55 * strength, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.0006; m.scale.setScalar(radius * 2.5); m.renderOrder = 1; m.name = 'contact'; m.userData.noShadow = true;
  return m;
}
/** Tabağın içindeki temas gölgesi: elips (yarı eksenler rx, rz), y yüksekliğinde. */
function restShade(rx, rz, x, y, z, k) {
  const m = contactShadow(1, k); m.scale.set(rx * 2.5, rz * 2.5, 1); m.position.set(x, y, z); m.userData.k = m.material.opacity; return m;
}
// Şablonlar: bir kez yüklenir ve tutulur (retain), yoksa son kopya kalkınca yükleyici dokuları bırakır ve her sipariş yeniden indirir.
function template(name) {
  let p = pending.get(name);
  if (!p) { p = loadModel(name).then(t => { retain(name); loaded.set(name, t); return t; }); p.catch(() => pending.delete(name)); pending.set(name, p); }
  return p;
}
const modelsOf = (id, model) => { const d = FOOD[id]; return d ? [model || d.model, ...(d.plate ? [PLATE] : [])] : []; };
/** Önceden yükle: sonra makeFood aynı karede dolu nesne döndürür. */
export async function preloadFood(ids = Object.keys(FOOD)) {
  await Promise.all([...new Set(ids.flatMap(id => modelsOf(id)))].map(template));
}
/** Kafeden çıkınca: tutulan şablonları bırak (sahnede kopyası kalmayan modelin geometri ve dokuları boşalır). */
export function unloadFood() {
  for (const name of loaded.keys()) release(name);
  loaded.clear(); pending.clear();
}

// ---------------------------------------------------------------- materials
const lowPorcelain = () => new THREE.MeshStandardMaterial({ color: 0xf3f1ea, roughness: 0.16, metalness: 0 });
/** Cam: saydam, ama yansımalar saydamlıkla sönmez (parlamanın olduğu yerde örtücülük artar). */
function glassMaterial(color = 0xeaf3f1, opacity = 0.16) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.03, metalness: 0, transparent: true, opacity, depthWrite: false, envMapIntensity: 1.25 });
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>',
      'float specA = clamp(dot(totalSpecular, vec3(0.45)), 0.0, 1.0);\n diffuseColor.a = clamp(diffuseColor.a + specA, 0.0, 1.0);\n outgoingLight = mix(totalDiffuse * 0.6 + totalSpecular, outgoingLight, 0.35);\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'food-glass';
  return m;
}
/** Sıvı yüzeyi: doku krema ya da köpük; alfa kanalı kremanın ne kadar dayandığını söyler. uThin yükseldikçe koyu kahve açılır. */
function surfaceMaterial(L) {
  const m = new THREE.MeshStandardMaterial({ map: tex(L.tex), normalMap: tex(L.tex + '_n', false), normalScale: new THREE.Vector2(0.9, 0.9), roughness: L.rough, metalness: 0 });
  const u = m.userData.u = { uThin: { value: L.thin ? L.thin[0] : 0 }, uDark: { value: new THREE.Color().setRGB(...(L.dark || [0, 0, 0])) } };
  if (L.thin) {
    m.onBeforeCompile = sh => {
      sh.uniforms.uThin = u.uThin; sh.uniforms.uDark = u.uDark;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uThin; uniform vec3 uDark; float cremaK = 1.0;')
        .replace('#include <map_fragment>', 'vec4 txl = texture2D(map, vMapUv);\n cremaK = smoothstep(uThin - 0.05, uThin + 0.05, txl.a + 0.0001);\n diffuseColor.rgb = mix(uDark, txl.rgb, cremaK);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.04, roughness, cremaK);')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize(mix(nonPerturbedNormal, normal, 0.15 + 0.85 * cremaK));');
    };
    m.customProgramCacheKey = () => 'food-crema';
  }
  return m;
}

// ---------------------------------------------------------------- liquid in a vessel
const _c = new THREE.Color();
function radiusAt(prof, y) {                    // prof: flat [y0, r0, y1, r1, ...] rising in y
  const n = prof.length / 2; if (y <= prof[0]) return prof[1]; if (y >= prof[2 * n - 2]) return prof[2 * n - 1];
  for (let i = 0; i < n - 1; i++) { const a = prof[2 * i], b = prof[2 * i + 2]; if (y <= b) { const t = (y - a) / Math.max(1e-9, b - a); return prof[2 * i + 1] + (prof[2 * i + 3] - prof[2 * i + 1]) * t; } }
  return prof[2 * n - 1];
}
function discGeometry(seg, rings, yOf) {        // unit disc in XZ, facing +Y; rings: radii 0..1; yOf(r) in metres
  const pos = [], uv = [], idx = [];
  pos.push(0, yOf(0), 0); uv.push(0.5, 0.5);
  for (let k = 1; k < rings.length; k++) for (let s = 0; s < seg; s++) { const a = s / seg * Math.PI * 2, r = rings[k]; pos.push(Math.cos(a) * r, yOf(r), Math.sin(a) * r); uv.push(0.5 + Math.cos(a) * r * 0.5, 0.5 + Math.sin(a) * r * 0.5); }
  for (let s = 0; s < seg; s++) idx.push(0, 1 + (s + 1) % seg, 1 + s);
  for (let k = 1; k < rings.length - 1; k++) for (let s = 0; s < seg; s++) { const a = 1 + (k - 1) * seg + s, b = 1 + (k - 1) * seg + (s + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/**
 * Kabın içindeki sıvı. vessel.userData: inner [y, r, ...] (iç profil), fill [boş düzey, dolu düzey] (m).
 * Parçalar vessel'in çocuğudur: fincan kalkınca sıvı da kalkar.
 */
function makeLiquid(vessel, kind, lo) {
  const L = LIQ[kind], ud = vessel.userData, prof = ud.inner, y0 = ud.fill[0], y1 = ud.fill[1], seg = lo ? 16 : 40, glassy = kind === 'juice' || kind === 'water';
  const g = new THREE.Group(); g.name = 'liquid'; vessel.add(g);
  const disposables = [];
  // surface: flat, with a meniscus that climbs the wall
  const surfGeo = discGeometry(seg, [0, 0.45, 0.8, 0.93, 0.975, 1], r => (r > 0.93 ? 0.0007 * Math.pow((r - 0.93) / 0.07, 2) : 0));
  let surfMat;
  if (kind === 'water') surfMat = glassMaterial(0xdfeeee, 0.12);
  else surfMat = surfaceMaterial(L);
  if (kind === 'juice') { surfMat.emissive = new THREE.Color().setRGB(0.93, 0.36, 0.018); surfMat.emissiveIntensity = 0.18; surfMat.emissiveMap = surfMat.map; }
  const surf = new THREE.Mesh(surfGeo, surfMat); surf.name = 'surface'; surf.receiveShadow = true; g.add(surf); disposables.push(surfGeo, surfMat);
  // body seen through glass: a lathe that follows the inside of the vessel up to the level
  let body = null, bodyRows = 10;
  if (glassy) {
    const n = (bodyRows + 1) * seg, geo = new THREE.BufferGeometry(), idx = [];
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3));
    for (let k = 0; k < bodyRows; k++) for (let s = 0; s < seg; s++) { const a = k * seg + s, b = k * seg + (s + 1) % seg, c = a + seg, d = b + seg; idx.push(a, c, b, b, c, d); }
    for (let s = 0; s < seg; s++) idx.push(n, s, (s + 1) % seg);       // bottom cap
    geo.setIndex(idx);
    const mat = kind === 'water' ? glassMaterial(0xe4f1f1, 0.10)
      : new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...L.body), roughness: L.rough, emissive: new THREE.Color().setRGB(...L.body), emissiveIntensity: 0.22 });
    body = new THREE.Mesh(geo, mat); body.name = 'body'; g.add(body); disposables.push(geo, mat);
  }
  // what the drink leaves on the wall above the level: a line where it stood, streaks below it
  let stain = null; const stainRows = 8, streak = [];
  if (L.stain && !lo) {
    for (let s = 0; s < seg; s++) streak.push(0.35 + 0.65 * Math.abs(Math.sin(s * 12.9898 + 4.1) * 43758.5453 % 1));
    const n = (stainRows + 1) * seg, geo = new THREE.BufferGeometry(), idx = [];
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    for (let k = 0; k < stainRows; k++) for (let s = 0; s < seg; s++) { const a = k * seg + s, b = k * seg + (s + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
    geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: glassy ? THREE.DoubleSide : THREE.FrontSide });
    stain = new THREE.Mesh(geo, mat); stain.name = 'stain'; stain.renderOrder = 2; g.add(stain); disposables.push(geo, mat);
  }
  const api = {
    group: g, level: 1, y: y1, top: y1,
    /** f: 1 = servis edildiği gibi, 0 = bitti (dipte bir iz). */
    set(f) {
      f = Math.min(1, Math.max(0, f)); api.level = f;
      const y = y0 + (y1 - y0) * f, r = radiusAt(prof, y) - 0.0002; api.y = y;
      surf.position.y = y; surf.scale.set(r, 1, r); surf.visible = f > 0.002 || !glassy;
      if (f <= 0.002 && !glassy) { surf.scale.set(r * 0.82, 1, r * 0.82); }                 // dregs: a small dark pool
      if (surfMat.userData.u && L.thin) surfMat.userData.u.uThin.value = L.thin[0] + (L.thin[1] - L.thin[0]) * Math.pow(1 - f, 0.8) + (f <= 0.002 ? 0.3 : 0);
      if (body) {
        const p = body.geometry.attributes.position, nn = body.geometry.attributes.normal, yb = prof[0] + 0.0003;
        for (let k = 0; k <= bodyRows; k++) { const yy = yb + (y - yb) * k / bodyRows, rr = radiusAt(prof, yy) - 0.0003; for (let s = 0; s < seg; s++) { const a = s / seg * Math.PI * 2, i = k * seg + s; p.setXYZ(i, Math.cos(a) * rr, yy, Math.sin(a) * rr); nn.setXYZ(i, Math.cos(a), 0.08, Math.sin(a)); } }
        p.setXYZ((bodyRows + 1) * seg, 0, yb, 0); nn.setXYZ((bodyRows + 1) * seg, 0, -1, 0);
        p.needsUpdate = nn.needsUpdate = true; body.geometry.computeBoundingSphere(); body.visible = f > 0.002;
      }
      if (stain) {
        const p = stain.geometry.attributes.position, nn = stain.geometry.attributes.normal, col = stain.geometry.attributes.color, span = y1 - y, sgn = glassy ? 1 : -1;
        for (let k = 0; k <= stainRows; k++) {
          const t = k / stainRows, yy = y + span * t + (k === stainRows ? 0.0005 : 0), rr = radiusAt(prof, yy) - 0.00025;
          for (let s = 0; s < seg; s++) {
            const a = s / seg * Math.PI * 2, i = k * seg + s; p.setXYZ(i, Math.cos(a) * rr, yy, Math.sin(a) * rr); nn.setXYZ(i, sgn * Math.cos(a), 0.1, sgn * Math.sin(a));
            // strongest at the old level (the stain line), thin streaks further down, nothing right at the surface
            const line = k >= stainRows - 1 ? 1 : 0, film = L.film * streak[s] * (0.25 + 0.75 * t) * (k === 0 ? 0 : 1);
            const al = span < 0.0006 ? 0 : Math.min(0.85, line * 0.55 * (0.6 + 0.4 * streak[(s * 7) % seg]) + film * 0.55);
            col.setXYZW(i, L.stain[0], L.stain[1], L.stain[2], al);
          }
        }
        p.needsUpdate = nn.needsUpdate = col.needsUpdate = true; stain.geometry.computeBoundingSphere(); stain.visible = span >= 0.0006;
      }
    },
    /** Fincan eğilince yüzey yatay kalır (yaklaşık): tilt radyan, dir eğimin yönü (yerel XZ, birim). */
    tilt(angle, dx = 0, dz = 1) {
      if (!angle) { surf.rotation.set(0, 0, 0); surf.position.x = surf.position.z = 0; return; }
      const r = radiusAt(prof, api.y) - 0.0002, k = Math.min(Math.abs(angle), 0.7);
      surf.rotation.set(-angle * dz, 0, angle * dx); surf.scale.set(r * (1 + Math.abs(dx) * (1 / Math.cos(k) - 1)), 1, r * (1 + Math.abs(dz) * (1 / Math.cos(k) - 1)));
      surf.position.x = dx * Math.tan(k) * r * 0.35; surf.position.z = dz * Math.tan(k) * r * 0.35;
    },
    dispose() { for (const d of disposables) d.dispose(); g.removeFromParent(); },
  };
  api.set(1);
  return api;
}

// ---------------------------------------------------------------- steam
const STEAM_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const STEAM_FS = `varying vec2 vUv; uniform float uT; uniform float uA; uniform float uSeed;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main(){
  vec2 p = vUv; float up = p.y * p.y;
  float sway = (n(vec2(p.y * 1.7 - uT * 0.42, uSeed)) - 0.5) * 0.75 * p.y + (n(vec2(p.y * 5.0 - uT * 0.95, uSeed + 9.0)) - 0.5) * 0.22 * p.y;
  float x = (p.x - 0.5 + sway) * 2.0; float w = 0.20 + 0.62 * p.y;
  float core = smoothstep(w, 0.0, abs(x)); core *= core;
  float wisps = n(vec2(x * 2.6 + uSeed * 7.0 + sway * 4.0, p.y * 3.6 - uT * 0.62)) * n(vec2(x * 6.5 - uSeed + sway * 9.0, p.y * 7.5 - uT * 1.15));
  float a = core * smoothstep(0.0, 0.16, p.y) * smoothstep(1.0, 0.25, p.y) * smoothstep(0.10, 0.55, wisps) * (1.0 - 0.4 * up);
  gl_FragColor = vec4(vec3(1.0), a * uA);
}`;
function makeSteam(height, width) {
  const g = new THREE.Group(); g.name = 'steam'; const mats = [];
  const geo = new THREE.PlaneGeometry(width, height, 1, 1); geo.translate(0, height / 2, 0);
  for (let i = 0; i < 2; i++) {
    const m = new THREE.ShaderMaterial({ vertexShader: STEAM_VS, fragmentShader: STEAM_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uT: { value: 0 }, uA: { value: 0 }, uSeed: { value: 1.7 + i * 3.1 } } });
    const p = new THREE.Mesh(geo, m); p.rotation.y = i * 1.1; p.position.set((i - 0.5) * 0.012, 0, (0.5 - i) * 0.008); p.renderOrder = 6; p.userData.noShadow = true; g.add(p); mats.push(m);
  }
  // turn towards whoever looks (round the vertical axis only)
  const wp = new THREE.Vector3();
  g.children[0].onBeforeRender = (r, s, cam) => { g.getWorldPosition(wp); g.rotation.y = Math.atan2(cam.position.x - wp.x, cam.position.z - wp.z) - (g.parent ? worldYaw(g.parent) : 0); };
  return { group: g, set(t, a) { for (const m of mats) { m.uniforms.uT.value = t; m.uniforms.uA.value = a; } g.visible = a > 0.003; }, dispose() { geo.dispose(); mats.forEach(m => m.dispose()); g.removeFromParent(); } };
}
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
function worldYaw(o) { o.getWorldQuaternion(_q); _e.setFromQuaternion(_q, 'YXZ'); return _e.y; }

// ---------------------------------------------------------------- the food object
function dress(root, lo) {
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = !o.userData.noShadow; o.receiveShadow = true;
    const n = o.material?.name || '';
    if (n === 'glass') { o.material = glassMaterial(); o.castShadow = false; o.renderOrder = 4; o.userData.ownMat = true; }
    else if (n === 'crumb' && !o.material.userData.lit) {               // the open crumb is thin and lets light through: a little of its own colour stays in shade
      o.material.userData.lit = true; o.material.emissiveMap = o.material.map; o.material.emissive = new THREE.Color(0.10, 0.075, 0.05); o.material.needsUpdate = true;
    } else if (n === 'porcelain' && (lo || QUALITY === 'low')) { o.material = lowPorcelain(); o.userData.ownMat = true; }
    else if (o.material && 'envMapIntensity' in o.material) o.material.envMapIntensity = 1;
  });
}
/**
 * id: FOOD anahtarı. opts: { lod: 0 | 1 (vitrin ve uzak masa için hafif), plate: false (tabaksız), contact: false (temas gölgesi yok),
 *   model: başka model dosyası (işletme kartı kendi fincanını verebilir; aynı düğüm adları ve extras beklenir) }
 * Dönen nesne hemen kullanılabilir; model önceden yüklenmediyse parçalar `ready` çözülünce gelir.
 */
export function makeFood(id, opts = {}) {
  const def = FOOD[id]; if (!def) return null;
  const lo = opts.lod === 1, drink = def.kind === 'drink', total = drink ? def.sips : def.bites;
  const obj = new THREE.Group(); obj.name = 'food:' + id;
  const lift = new THREE.Group(); lift.name = 'lift'; const rest = new THREE.Group(); rest.name = 'rest'; obj.add(rest, lift);
  if (def.yaw) lift.rotation.y = rest.rotation.y = def.yaw;            // how it lies on the plate (the plate is round)
  const f = {
    id, def, obj, lift, rest, kind: def.kind, bites: total, bite: 0, level: 1, size: def.size, hold: def.hold, ready: null, built: false,
    liquid: null, steam: null, stages: [], crumbs: [], under: null, age: 0, mouthY: 0, _disposed: false, _names: [], _boxes: [],
    /** n ısırık ya da yudum alınmış hâli göster (0 = dokunulmamış, bites = bitti). */
    setBite(n) {
      n = Math.max(0, Math.min(total, Math.round(n))); f.bite = n;
      if (drink) return f.setLevel(1 - n / total);
      f.level = 1 - n / total; if (!f.built) return f;
      if (f.pieces) {                                                     // sıradaki parça elin tutacağı 'lift' içinde, ötekiler tabakta
        f.pieces.forEach((g, i) => { const t = def.pieces[i], on = i === n; g.visible = i >= n; (on ? lift : rest).add(g); if (on) { lift.position.set(t[0], f._py + t[1], t[2]); lift.rotation.set(t[3], t[4], t[5]); g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); } else { g.position.set(t[0], f._py + t[1], t[2]); g.rotation.set(t[3], t[4], t[5]); } });
        if (f.under) f.under.visible = n < total; return f;
      }
      f.stages.forEach((s, i) => { s.visible = i === Math.min(n, f.stages.length - 1) && n < total; });
      f.crumbs.forEach((c, i) => { c.visible = i < n; });
      const b = f._boxes[Math.min(n, f._boxes.length - 1)];
      if (f.under && b) { f.under.scale.set((b.max.x - b.min.x) * 1.28, (b.max.z - b.min.z) * 1.42, 1); f.under.position.x = (b.min.x + b.max.x) / 2; f.under.position.z = (b.min.z + b.max.z) / 2; f.under.visible = n < total; }
      return f;
    },
    /** İçecekte sıvı düzeyi: 1 = servis edildiği gibi, 0 = boş. Yiyecekte en yakın ısırık aşaması. */
    setLevel(v) {
      v = Math.max(0, Math.min(1, v));
      if (!drink) return f.setBite(Math.round((1 - v) * total));
      f.level = v; f.bite = Math.round((1 - v) * total); f.liquid?.set(v); return f;
    },
    /** Elle kaldırılınca altındaki temas gölgesi söner: 0 = yerinde, 1 = havada. */
    raise(k) { if (f.under) { f.under.material.opacity = f.under.userData.k * (1 - Math.min(1, Math.max(0, k))); } return f; },
    /** Elde eğme (yalnızca içecek): yüzey yatay kalır. */
    setTilt(angle, dx, dz) { f.liquid?.tilt(angle, dx, dz); return f; },
    update(dt = 0, t = 0) {
      f.age += dt;
      if (f.steam) { const life = def.steam, a = f.level > 0.05 ? Math.max(0, 1 - f.age / life) : 0; f.steam.set(t, 0.42 * a * Math.min(1, f.age * 0.7)); if (f.liquid) f.steam.group.position.y = f.liquid.y; }
    },
    dispose() {
      if (f._disposed) return; f._disposed = true;
      f.liquid?.dispose(); f.steam?.dispose();
      obj.traverse(o => { if (o.isMesh && o.userData.ownMat) o.material.dispose(); if (o.name === 'contact') { o.geometry.dispose(); o.material.dispose(); } });
      obj.removeFromParent(); for (const n of f._names) release(n);
    },
  };
  const build = (tpl, plateTpl) => {
    if (f._disposed) return;
    const m = spawn(tpl, { prepare: false }); f._names.push(tpl.name); dress(m, lo);
    if (drink) {
      const cup = m.getObjectByName('cup') || m.getObjectByName('glass') || m;
      // the vessel goes up with the hand, everything else stays on the table
      for (const c of [...m.children]) (c === cup ? lift : rest).add(c);
      if (cup.userData.inner) {
        f.liquid = makeLiquid(cup, def.liquid, lo); f.liquid.set(f.level);
        if (def.steam && !lo && QUALITY !== 'low') { f.steam = makeSteam(0.14, 0.085); cup.add(f.steam.group); f.steam.set(0, 0); }
      }
      f.mouthY = (cup.userData.rim || 0.05) + cup.position.y; f.vessel = cup;
      if (rest.children.length && opts.contact !== false) { const r = (cup.userData.rim_r || 0.035) * 0.92; f.under = restShade(r, r, 0, cup.position.y + 0.0007, 0, 0.75); rest.add(f.under); }
    } else {
      let y = 0;
      if (plateTpl && opts.plate !== false) { const p = spawn(plateTpl, { prepare: false }); f._names.push(plateTpl.name); dress(p, lo); rest.add(p); y = p.getObjectByName('plate')?.userData.well ?? 0.0046; }
      m.position.y = y;
      if (def.pieces) { f._py = y; f.pieces = def.pieces.map((t, i) => { const g = new THREE.Group(), c = m.getObjectByName('p' + i); if (c) g.add(c); rest.add(g); return g; }); }
      else for (const c of [...m.children]) {
        if (/^s\d/.test(c.name)) { const i = +c.name.slice(1); f._boxes[i] = new THREE.Box3().setFromObject(c); f.stages[i] = c; c.position.y += y; lift.add(c); }
        else if (/^crumbs/.test(c.name)) { f.crumbs[+c.name.slice(6) - 1] = c; c.position.y += y; c.traverse(o => { o.castShadow = false; }); rest.add(c); }
        else { c.position.y += y; lift.add(c); if (!f.stages.length) f.stages[0] = c; }
      }
      f.stages = f.stages.filter(Boolean); f.crumbs = f.crumbs.filter(Boolean); f._boxes = f._boxes.filter(Boolean);
      if (opts.contact !== false) { f.under = restShade(0.05, 0.03, 0, y + 0.0007, 0, 0.95); rest.add(f.under); }
    }
    if (opts.contact !== false) obj.add(contactShadow(def.size, drink ? 1 : 0.9));
    f.built = true; if (drink) f.setLevel(f.level); else f.setBite(f.bite);
  };
  const model = opts.model || def.model, t0 = loaded.get(model), p0 = def.plate ? loaded.get(PLATE) : null;
  if (t0 && (!def.plate || p0)) { build(t0, p0); f.ready = Promise.resolve(f); }
  else f.ready = Promise.all([template(model), def.plate ? template(PLATE) : null]).then(([a, b]) => { build(a, b); return f; });
  return f;
}

/** Tepsi, peçete gibi yan eşyalar: assets/models/food/<ad>.glb. Promise<Object3D>. */
export async function makeProp(name) {
  const t = await template('food/' + name), o = spawn(t, { prepare: false }); dress(o, false); o.userData.release = () => release(t.name); return o;
}

// ---------------------------------------------------------------- reflection environments and menu pictures
const envCache = new WeakMap();
/**
 * Küçük bir odadan üretilen yansıma ortamı (PMREM). kind: 'day' (pencereden gün ışığı), 'overcast', 'night' (lambalar),
 * 'studio' (menü görselleri). Kafenin kendi ortamı js/world/cafe_px.js içinde odadan çekilir; bu, deneme sayfası ve görseller içindir.
 */
export function foodEnvironment(renderer, kind = 'day') {
  let per = envCache.get(renderer); if (!per) envCache.set(renderer, per = {});
  if (per[kind]) return per[kind];
  const s = new THREE.Scene(), box = (w, h, d, x, y, z, col, k) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); s.add(m); return m; };
  const K = { day: { wall: 0.42, ceil: 0.6, floor: 0.2, win: 9, winCol: 0xdfeaff, lamp: 0 }, overcast: { wall: 0.36, ceil: 0.5, floor: 0.18, win: 4.2, winCol: 0xe6ecf5, lamp: 0 }, night: { wall: 0.05, ceil: 0.06, floor: 0.03, win: 0.05, winCol: 0x24304a, lamp: 16 }, studio: { wall: 0.75, ceil: 1.0, floor: 0.5, win: 6, winCol: 0xffffff, lamp: 0 } }[kind] || {};
  const room = new THREE.Mesh(new THREE.BoxGeometry(9, 3.4, 7), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xd9cdb8).multiplyScalar(K.wall), side: THREE.BackSide })); room.position.y = 0.9; s.add(room);
  box(9, 0.05, 7, 0, 2.58, 0, 0xf2ead8, K.ceil); box(9, 0.05, 7, 0, -0.78, 0, 0x6b5a48, K.floor);
  box(0.05, 2.1, 1.7, -4.4, 0.9, -1.4, K.winCol, K.win); box(0.05, 2.1, 1.7, -4.4, 0.9, 0.9, K.winCol, K.win); box(0.05, 2.1, 1.2, -4.4, 0.9, 2.8, K.winCol, K.win * 0.8);
  box(0.06, 2.3, 0.1, -4.38, 0.9, -0.25, 0x2a1c14, 0.3); box(0.06, 2.3, 0.1, -4.38, 0.9, 2.05, 0x2a1c14, 0.3);                 // window posts
  box(3.2, 1.2, 0.05, 1.2, 0.5, -3.45, 0x3a2418, K.wall * 1.2);                                                                 // dark bar back
  if (K.lamp) for (const [x, z] of [[0.2, 0.1], [-1.6, 1.4], [2.1, -1.2], [1.8, 1.9]]) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc98a).multiplyScalar(K.lamp) })); m.position.set(x, 1.25, z); s.add(m); }
  if (kind === 'studio') { box(2.6, 0.05, 2.6, 0.4, 2.2, 0.6, 0xffffff, 7); box(0.05, 1.6, 2.4, 3.2, 0.8, 0.4, 0xfff0dd, 2.2); }
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, 0.035, 0.05, 30); pm.dispose();
  s.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  per[kind] = rt.texture; return rt.texture;
}

const pics = new Map();
/**
 * Menü görseli: gerçek modelin stüdyo ışığında küçük resmi (dataURL, önbellekli). renderer verilirse onunla, yoksa
 * geçici bir çiziciyle üretilir. Ekrana çizilip hemen kopyalanır; oyun döngüsü aynı karede üstünü yeniden çizer.
 */
export async function foodPicture(id, { renderer = null, px = 256, bg = '#f4ecdc' } = {}) {
  const key = id + ':' + px + ':' + bg; if (pics.has(key)) return pics.get(key);
  const def = FOOD[id]; if (!def) throw new Error('Bilinmeyen ürün: ' + id);
  await preloadFood([id]);
  let own = null;
  if (!renderer) { own = renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.setPixelRatio(1); renderer.setSize(px, px, false); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; }
  const scene = new THREE.Scene(); scene.background = new THREE.Color(bg); scene.environment = foodEnvironment(renderer, 'studio'); scene.environmentIntensity = 0.95;
  const key1 = new THREE.DirectionalLight(0xfff4e4, 2.6); key1.position.set(-0.5, 0.9, 0.45); scene.add(key1, new THREE.HemisphereLight(0xffffff, 0xb9a88e, 0.7));
  const ground = new THREE.Mesh(new THREE.CircleGeometry(0.6, 32), new THREE.MeshStandardMaterial({ color: bg, roughness: 0.85 })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const f = makeFood(id); await f.ready; f.update(3, 3); if (f.steam) f.steam.set(0, 0); scene.add(f.obj);
  const box = new THREE.Box3().setFromObject(f.obj), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), rad = Math.max(size.x, size.z, size.y * 1.3) * 0.5;
  const cam = new THREE.PerspectiveCamera(26, 1, 0.02, 10), d = rad / Math.tan(13 * Math.PI / 180) * 1.08, az = drinkAz(def), el = 0.62;
  cam.position.set(c.x + Math.sin(az) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.cos(az) * Math.cos(el) * d); cam.lookAt(c.x, c.y * 0.9, c.z);
  await new Promise(r => setTimeout(r, 0));                 // let the textures that were just requested arrive when they are cached
  await waitTextures(f.obj);
  // draw into the lower left corner of the canvas and copy it out at once: no waiting from here on, the game's own frames use the same renderer
  const cv = renderer.domElement, vp = new THREE.Vector4(), sc = new THREE.Vector4(); renderer.getViewport(vp); renderer.getScissor(sc);
  const st = renderer.getScissorTest(), ex = renderer.toneMappingExposure, pr = renderer.getPixelRatio(), n = Math.min(px, Math.floor(Math.min(cv.width, cv.height) / pr)), target = renderer.getRenderTarget();
  renderer.setRenderTarget(null); renderer.setViewport(0, 0, n, n); renderer.setScissor(0, 0, n, n); renderer.setScissorTest(true); renderer.toneMappingExposure = 1.05;
  renderer.render(scene, cam);
  const out = document.createElement('canvas'); out.width = out.height = px; const np = Math.round(n * pr);
  out.getContext('2d').drawImage(cv, 0, cv.height - np, np, np, 0, 0, px, px);
  renderer.setViewport(vp); renderer.setScissor(sc); renderer.setScissorTest(st); renderer.toneMappingExposure = ex; renderer.setRenderTarget(target);
  f.dispose(); ground.geometry.dispose(); ground.material.dispose();
  if (own) { own.dispose(); own.forceContextLoss?.(); }
  const url = out.toDataURL('image/jpeg', 0.9); pics.set(key, url); return url;
}
const drinkAz = def => (def.kind === 'drink' ? -0.55 : 0.5);
function waitTextures(root) {
  const list = []; root.traverse(o => { if (!o.isMesh) return; for (const m of [].concat(o.material)) for (const k of ['map', 'normalMap', 'emissiveMap']) { const t = m[k]; if (t && t.image === undefined || (t && t.image && t.image.complete === false)) list.push(t); } });
  if (!list.length) return Promise.resolve();
  return new Promise(res => { const t0 = performance.now(); (function poll() { if (list.every(t => t.image && t.image.complete !== false && (t.image.width || t.image.videoWidth)) || performance.now() - t0 > 4000) res(); else setTimeout(poll, 30); })(); });
}
