// Étoile'de çok kopyalı parçaların (lamba, bank, baba, zincir, masa, sandalye) uzaklığa ve bakışa göre örneklenmesi.
//
//   const k = new Kind(parent, 'lamba', { items: [{ x, y, z, rot, s?, m?, c?, generic? }], levels: [{ geo, mat, d, more? }, ...], shade: true });
//   k.setNear(partsOf(tpl), 17, 6);      // en yakın 6 kopya tam modelle (parça başına bir çizim)
//   k.lazyNear(17, 6, async () => partsOf(await loadModel(ad)));      // aynısı, ama model oyuncu yaklaşınca iner (k.jobs: başlamış indirmeler)
//   k.update();                          // her karede; göz (eye) kımıldamadıysa hiçbir şey yapmaz
//
// levels[i].d: o düzeyin son uzaklığı (metre); more: dokusuyla kalan parçalar (afiş, ışıklı pano), her biri ayrı bir çizim. Görüş açısının dışındaki kopyalar çizilmez. Gölgeyi tek bir yalın ikiz düşürür:
// o ağ yalnız gölge geçişinde sayılır (count), ana geçişte çizim çağrısı açmaz.
import * as THREE from '../three.js';

/** Çizen kameranın yeri ve yatay yönü. makeProbe() ile doldurulur (oyuncunun gözü, serbest kamera ve fotoğraf kipi için aynı).
 *  all: bakış açısına göre eleme kapalı (kafenin kapısında: içeri girerken sokağın resmi oyuncunun arkasına doğru çekilir). */
export const eye = { x: 1e6, z: 1e6, yaw: 0, cos: -1, all: false };
/** Çizim çağrısı açmayan ölçme ağı: her ana geçişte kameranın yerini ve yönünü yazar. */
export function makeProbe() {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  const o = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), 1), d = new THREE.Vector3(); o.count = 0; o.frustumCulled = false; o.matrixAutoUpdate = false; o.name = 'goz';
  o.onBeforeRender = (r, s, cam) => {
    if (!cam.isPerspectiveCamera) return; const e = cam.matrixWorld.elements; eye.x = e[12]; eye.z = e[14]; cam.getWorldDirection(d); eye.yaw = Math.atan2(d.x, d.z);
    const half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect) + 0.3 + Math.abs(d.y) * 0.8; eye.cos = eye.all || Math.abs(d.y) > 0.55 || half > 2.6 ? -1 : Math.cos(half);
  };
  o.userData.free = () => { g.dispose(); o.material.dispose(); o.dispose(); }; return o;
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0), _m = new THREE.Matrix4(), WHITE = new THREE.Color(1, 1, 1);
export class Kind {
  constructor(parent, name, { items, levels, shade = true, shadeR = 42 }) {
    this.parent = parent; this.name = name; this.near = []; this.d0 = 0; this.cap = 0; this.want = null; this.jobs = []; this.shadeR = shadeR; this.at = { x: 1e7, z: 1e7, yaw: 0, cos: 9 };
    this.tinted = items.some(i => i.c);
    this.items = items.map(o => ({ ...o, m: o.m || new THREE.Matrix4().makeRotationY(o.rot || 0).scale(new THREE.Vector3().setScalar(o.s || 1)).setPosition(o.x, o.y || 0, o.z), generic: o.generic || null, lv: -1, d: 0, v: true }));
    this.levels = levels.map(l => ({ d: l.d, o: this.mk(l.geo, l.mat, items.length), more: (l.more || []).map(p => this.mk(p.geo, p.mat, items.length, p.m)) }));
    this.shade = null;
    if (shade && levels.length) { const s = this.shade = this.mk(levels[0].geo, levels[0].shadeMat || levels[0].mat, items.length); s.castShadow = true; s.visible = true; s.userData.n = 0; s.onBeforeShadow = () => { s.count = s.userData.n; }; s.onAfterShadow = () => { s.count = 0; }; }
  }
  mk(geo, mat, n, local = null) {
    const o = new THREE.InstancedMesh(geo, mat, Math.max(1, n)); o.name = this.name; o.count = 0; o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.matrixAutoUpdate = false; o.visible = false; o.userData.local = local;
    o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); if (this.tinted) { o.setColorAt(0, WHITE); o.instanceColor.setUsage(THREE.DynamicDrawUsage); } this.parent.add(o); return o;
  }
  /** Yakın düzey: modelin parçaları ({ geo, mat, m }), uzaklığı ve en çok kopya sayısı. */
  setNear(parts, d0, cap) { this.d0 = d0; this.cap = Math.min(cap, this.items.length); this.near = parts.map(p => this.mk(p.geo, p.mat, this.cap, p.m)); this.at.cos = 9; this.update(); }
  /** Yakın düzey, modeli oyuncu bir kopyaya d0 + 35 m kalınca indirerek: go() parçaları verir (bölge bırakıldıysa null). */
  lazyNear(d0, cap, go) { this.want = { r: d0 + 35, go: async () => { const p = await go(); if (p) this.setNear(p, d0, cap); } }; this.at.cos = 9; this.update(); }
  update() {
    const a = this.at, moved = Math.hypot(eye.x - a.x, eye.z - a.z) > 1.8; let dy = Math.abs(eye.yaw - a.yaw); if (dy > Math.PI) dy = 2 * Math.PI - dy;
    if (!moved && dy < 0.16 && Math.abs(eye.cos - a.cos) < 0.06) return;
    a.x = eye.x; a.z = eye.z; a.yaw = eye.yaw; a.cos = eye.cos; const sy = Math.sin(a.yaw), cy = Math.cos(a.yaw), cand = []; let min = 1e9;
    for (const it of this.items) { const dx = it.x - a.x, dz = it.z - a.z, d = it.d = Math.hypot(dx, dz); if (d < min) min = d; it.v = d < 6 || dx * sy + dz * cy > d * a.cos; it.n = false; if (this.near.length && d < this.d0) cand.push(it); }
    if (this.want && min < this.want.r) { const w = this.want; this.want = null; this.jobs.push(w.go().catch(e => console.warn('etoile: yakın model inmedi, yalın ikiz kalıyor:', this.name, e?.message || e))); }
    if (cand.length > this.cap) { cand.sort((p, q) => p.d - q.d); cand.length = this.cap; } for (const it of cand) it.n = true;
    const put = (o, k, it) => { o.setMatrixAt(k, o.userData.local ? _m.multiplyMatrices(it.m, o.userData.local) : it.m); if (this.tinted) o.setColorAt(k, it.c || WHITE); }, n = this.levels.map(() => 0); let k = 0, sh = 0;
    for (const it of this.items) {
      let lv = 9; if (it.n) lv = 0; else for (let i = 0; i < this.levels.length; i++) if (it.d < this.levels[i].d) { lv = i + 1; break; }
      if (it.v) { if (lv === 0) { for (const o of this.near) put(o, k, it); k++; } else if (lv < 9) { const l = this.levels[lv - 1], i = n[lv - 1]++; put(l.o, i, it); for (const o of l.more) put(o, i, it); } }
      if (this.shade && lv < 9 && it.d < this.shadeR) put(this.shade, sh++, it);
      if (it.generic && (lv === 9) !== (it.lv === 9 || it.lv === -1)) for (const g of it.generic) { g.mesh.setMatrixAt(g.i, lv === 9 ? g.M : ZERO); g.mesh.instanceMatrix.needsUpdate = true; }
      it.lv = lv;
    }
    const done = (o, c) => { o.count = c; o.visible = c > 0; for (const b of [o.instanceMatrix, o.instanceColor]) if (b && c) { b.clearUpdateRanges(); b.addUpdateRange(0, c * b.itemSize); b.needsUpdate = true; } };
    for (const o of this.near) done(o, k); this.levels.forEach((l, i) => { done(l.o, n[i]); for (const o of l.more) done(o, n[i]); }); if (this.shade) { done(this.shade, sh); this.shade.userData.n = sh; this.shade.count = 0; }
  }
  /** Bilgi: 'yakın+orta+.../toplam'. */
  get text() { return [this.near[0]?.count || 0, ...this.levels.map(l => l.o.count)].join('+') + '/' + this.items.length; }
  dispose() { for (const o of [...this.near, ...this.levels.flatMap(l => [l.o, ...l.more]), this.shade]) if (o) { o.dispose(); o.parent?.remove(o); } }
}

// ---------------------------------------------------------------- şablondan parça ve düz (köşe renkli) ikiz
export function partsOf(tpl) {
  const out = []; tpl.scene.updateMatrixWorld(true);
  tpl.scene.traverse(o => { if (o.isMesh) out.push({ geo: o.geometry, mat: o.material, m: o.matrixWorld.clone(), name: o.name }); });
  return out;
}
const mean = new WeakMap(), LIN = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
/** Dokunun ortalama rengi; ekran kartının uzaktan gösterdiği gibi doğrusal ışıkta ve alfa ağırlıklı toplanır (sRGB'de toplanınca yeşil beyaz örgü olduğundan koyu çıkar). dolu: örtülü pay. */
function meanColor(tex) {
  if (!tex?.image) return null; let c = mean.get(tex.source || tex); if (c) return c;
  c = new THREE.Color(1, 1, 1);
  try { const n = Math.min(256, tex.image.width), k = document.createElement('canvas'); k.width = k.height = n; const g = k.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(tex.image, 0, 0, n, n); const d = g.getImageData(0, 0, n, n).data; let r = 0, e = 0, b = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; r += LIN[d[i]] * a; e += LIN[d[i + 1]] * a; b += LIN[d[i + 2]] * a; w += a; } if (w) c.setRGB(r / w, e / w, b / w); c.dolu = w / (n * n * 255); } catch { /* okunamayan görsel: beyaz */ }
  mean.set(tex.source || tex, c); return c;
}
/** Bütün parçaları tek geometriye indirir: konum, normal, renk (doku ortalaması dahil), aGlow (gece parlayan parça). */
export function bakeFlat(parts, glow = () => 0) {
  const p = [], n = [], c = [], a = [], ix = [], v = new THREE.Vector3(), nm = new THREE.Matrix3(), col = new THREE.Color();
  for (const { geo, mat, m, name } of parts) {
    const P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color, b = p.length / 3, k = glow(mat.name, name), avg = meanColor(mat.map); nm.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); p.push(v.x, v.y, v.z); if (N) v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); else v.set(0, 1, 0); n.push(v.x, v.y, v.z);
      col.copy(mat.color); if (avg) { col.multiply(avg); if (mat.alphaTest > 0) col.multiplyScalar(avg.dolu ?? 1); }      // kesik delikler koyu sayılır
      if (C && mat.vertexColors) { col.r *= C.getX(i); col.g *= C.getY(i); col.b *= C.getZ(i); } c.push(col.r, col.g, col.b); a.push(k);
    }
    if (geo.index) for (let i = 0; i < geo.index.count; i++) ix.push(b + geo.index.getX(i)); else for (let i = 0; i < P.count; i++) ix.push(b + i);
  }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); o.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); o.setAttribute('aGlow', new THREE.Float32BufferAttribute(a, 1)); o.setIndex(ix); return o;
}
/** Köşe renkli ortak malzeme: aGlow olan köşeler gece sıcak ışık verir. */
export function flatMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.uNight;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying float vGlow;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * ( 0.04 + uNight * 5.0 ) * vec3( 1.0, 0.72, 0.4 );');
  };
  m.customProgramCacheKey = () => 'etFlat'; return m;
}
