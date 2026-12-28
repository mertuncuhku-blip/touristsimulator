// Tutuşlar: eşyanın el kemiğine göre yeri ve parmakların duruşu. Değerler, oyuncuların eşyayı gerçekten tuttuğu kliplerden ölçüldü.
//
// El kemiğinin yerel ekseni (sağ el): +x bilekten parmaklara, +y avuç içinin baktığı yön, +z başparmak tarafı. Sol elde z ters.
//   wrap    bardak: avuç ve parmaklar sarar, bardağın ekseni başparmak yönünde (dik)
//   handle  fincan: kulp (eşyada +X) başparmak, işaret ve orta parmak arasında; gövde parmak uçlarının ötesinde
//   pinch   kruvasan, makaron: üç parmakla uçtan
//   phone   telefona bakarken;  phone_ear  kulakta;  camera  iki elle göz hizasında;  pad  sol elde defter;  pen  sağ elde kalem;  trolley  bavul kolu (yalnız el)
// js/gfx/food.js'in `hold: { x, y, z, grip }` alanı olduğu gibi verilebilir: human.hold(food.lift, 'right', food.hold).
import * as THREE from '../../three.js';
import { loadModel, spawn, release } from '../assets.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
export const GRIPS = {
  wrap: { at: v(0.100, 0.050, -0.012), X: v(-1, 0, 0), Y: v(0, 0, 1), flip: 'z', fingers: { clip: 'drink_idle', t: 2, side: 'R' } },
  handle: { at: v(0.107, 0.046, 0.018), X: v(-1, 0, 0), Y: v(0, 0, 1), flip: 'z', fingers: { clip: 'doc_note', t: { f: 4, m: 6 }, side: 'R', curl: { 1: [10, 26, 16], 2: [4, 4, 0], 3: [6, 6, 0], 4: [8, 8, 0] } } },
  pinch: { at: v(0.112, 0.046, 0.018), X: v(1, 0, 0), Y: v(0, 0, 1), flip: 'z', fingers: { clip: 'doc_note', t: { f: 4, m: 6 }, side: 'R', curl: { 1: [6, 12, 6] } } },
  // çağdaş telefon klipteki küçük telefondan geniştir: parmaklar gevşek elden alınır, başparmağı yazma klibi oynatır (live)
  phone: { at: v(0.100, 0.027, 0.004), Y: v(0.78, 0, 0.62), Z: v(0, 1, 0), flip: 'x', live: 'phone_text', fingers: { clip: 'idle', t: 2, side: 'R', thumb: { clip: 'phone_text', t: 8 }, curl: { 1: [0, -4, -6], 2: [0, -4, 0], 3: [4, 6, 0], 4: [8, 10, 0] } } },
  phone_ear: { at: v(0.092, 0.036, 0.030), Y: v(0.95, 0, 0.30), Z: v(0, 1, 0), flip: 'x', fingers: { clip: 'phone_talk', t: 6, side: 'R' } },
  camera: { calib: 'camera', fingers: { clip: 'take_picture', t: 3, side: 'R' }, both: 'take_picture' },      // sol el yalnızca çekerken makinede
  pad: { calib: 'pad', fingers: { clip: 'doc_note', t: { f: 4, m: 6 }, side: 'L' } },
  pen: { at: v(0.120, 0.045, 0.020), X: v(0, 0.55, -0.83), Y: v(-0.55, -0.70, -0.46), flip: 'z', fingers: { clip: 'doc_note', t: { f: 4, m: 6 }, side: 'R' } },
  trolley: { bare: true, fingers: { clip: 'trolley_idle', t: 4, side: 'R' } },
};
GRIPS.cup = GRIPS.handle; GRIPS.glass = GRIPS.wrap;
const SIDE = { left: 'L', right: 'R' };

// ---------------------------------------------------------------- klipten bir anın pozu
const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _m = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1);
function tracksOf(human, clip) {
  const c = human.clip(clip); if (!c) return null;
  if (!c.look) { c.look = new Map(); for (const p in c.parts) for (const t of c.parts[p].tracks) c.look.set(t.name, t); }
  return c;
}
/** Kemiğin yerel dönüşü (klipte yoksa durağan duruş). */
function localAt(human, c, bone, t, q, p) {
  const r = human.rig.rest.get(bone), kq = c.look.get(bone + '.quaternion'), kp = c.look.get(bone + '.position');
  q.copy(r.q); p.copy(r.p);
  if (kq) q.fromArray((kq._ip || (kq._ip = kq.createInterpolant())).evaluate(t)).normalize();
  if (kp) p.fromArray((kp._ip || (kp._ip = kp.createInterpolant())).evaluate(t));
}
/** Bir kemiğin klipteki model uzayı matrisi. */
export function poseAt(human, clip, t, bone) {
  const c = tracksOf(human, clip); if (!c) return null;
  const chain = []; for (let b = human.rig.bone(bone); b && /^Bip01/.test(b.name); b = b.parent) chain.unshift(b.name);
  const m = new THREE.Matrix4();
  for (const n of chain) { localAt(human, c, n, t, _q, _p); m.multiply(_m.compose(_p, _q, ONE)); }
  return m;
}
const timeOf = (human, f) => (typeof f.t === 'object' ? f.t[human.sex] : f.t);
const tipAt = (human, clip, t, bone) => v(0.022, 0, 0).applyMatrix4(poseAt(human, clip, t, bone));

// ---------------------------------------------------------------- eşyanın ele göre yeri
function frame(X, Y, Z) {
  if (!Z) Z = X.clone().cross(Y); else if (!X) X = Y.clone().cross(Z); else if (!Y) Y = Z.clone().cross(X);
  X = X.clone().normalize(); Z = Z.clone().addScaledVector(X, -Z.dot(X)).normalize(); Y = Z.clone().cross(X);
  return new THREE.Matrix4().makeBasis(X, Y, Z);
}
/** Tutma noktası (px,py,pz: eşyanın kendi ekseninde) ele oturacak biçimde eşya -> el matrisi. */
function mountOf(human, g, side, point) {
  if (g.calib) {
    const c = g.fingers.clip, t = timeOf(human, g.fingers), H = poseAt(human, c, t, `Bip01_${side}_Hand`), P = new THREE.Matrix4();
    if (!H) return new THREE.Matrix4();
    if (g.calib === 'camera') {                       // göz hizasında, dik ve öne bakan makine
      const eye = human.eyeInHead.clone().applyMatrix4(poseAt(human, c, t, 'Bip01_Head'));
      P.makeTranslation(eye.x, eye.y - 0.012, eye.z + 0.075);
    } else {                                          // defter: sol elin tuttuğu kenardan kalem ucuna uzanan düzlem, yüzü bedene doğru eğik
      const L = `Bip01_${side}_`, o = side === 'L' ? 'R' : 'L', pen = mountOf(human, GRIPS.pen, o), tip = v(0, 0, 0), n = 7, m = human.clip(c).meta;
      for (let i = 0; i < n; i++) { const k = (m.from || 0) + ((m.to || human.clip(c).dur) - (m.from || 0)) * (i + 0.5) / n; tip.add(v(0, -0.035, 0).applyMatrix4(pen).applyMatrix4(poseAt(human, c, k, `Bip01_${o}_Hand`)).applyMatrix4(poseAt(human, c, k, L + 'Hand').invert())); }
      tip.multiplyScalar(1 / n).applyMatrix4(H);      // yazarken kalem ucunun sol ele göre ortalama yeri
      const th = tipAt(human, c, t, L + 'Finger02'), ix = tipAt(human, c, t, L + 'Finger12'), edge = th.lerp(ix, 0.45), X = edge.clone().sub(tip); if (side !== 'L') X.negate(); X.normalize();
      const N = v(0, 0.86, -0.5); N.addScaledVector(X, -N.dot(X)).normalize(); P.copy(frame(X, N, null));
      P.setPosition(edge.addScaledVector(X, side === 'L' ? -0.100 : 0.100).addScaledVector(N, -0.009));      // yarım kalınlık: kalem ucu kapağın üstünde
    }
    return H.invert().multiply(P);
  }
  const f = side === 'L' ? -1 : 1, mir = a => a && v(a.x, a.y, a.z * f);
  let X = mir(g.X), Y = mir(g.Y), Z = mir(g.Z);
  if (f < 0) { if (g.flip === 'x' && X) X.negate(); if (g.flip === 'z' && Z) Z.negate(); }
  const m = frame(X, Y, Z), at = mir(g.at);
  if (point) at.sub(v(point.x || 0, point.y || 0, point.z || 0).applyMatrix4(m));        // m henüz yalnızca dönüş
  return m.setPosition(at);
}
/** Eşyanın el kemiğine göre yeri (eşya -> el, dönüş ve konum): eli eşyanın durduğu yere göre konumlamak için. */
export function gripMatrix(human, hand, grip) {
  const kind = typeof grip === 'string' ? grip : grip?.grip || 'wrap'; return mountOf(human, GRIPS[kind] || GRIPS.wrap, SIDE[hand] || 'R', typeof grip === 'object' ? grip : null);
}
/** Eşyayı el kemiğine bağlar. grip: ad ya da { grip, x, y, z } (tutulan noktanın eşyadaki yeri). */
export function applyGrip(human, prop, hand, grip) {
  const side = SIDE[hand] || 'R', kind = typeof grip === 'string' ? grip : grip?.grip || 'wrap', g = GRIPS[kind] || GRIPS.wrap;
  const b = human.bone(side + ' Hand'); if (!b || g.bare) return kind;
  const mount = new THREE.Group(); mount.name = 'tutus:' + kind; mount.matrixAutoUpdate = false;
  mount.matrix.copy(mountOf(human, g, side, typeof grip === 'object' ? grip : null)); const s = 1 / human.scale; mount.matrix.scale(v(s, s, s));
  prop.position.set(0, 0, 0); prop.quaternion.identity(); mount.add(prop); b.add(mount); mount.matrixWorldNeedsUpdate = true;
  return kind;
}

// ---------------------------------------------------------------- parmaklar
const cache = new Map();
/** Tutuşun parmak duruşu: [[kemik adı, dördey, parmak], ...]; karşı el için aynalanır. */
function fingersOf(human, kind, side) {
  const key = `${human.sex}:${kind}:${side}`; let a = cache.get(key); if (a) return a;
  const g = GRIPS[kind], f = g?.fingers, c = f && tracksOf(human, f.clip); a = [];
  if (c) {
    const t = timeOf(human, f), z = v(0, 0, 1);
    for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) {
      const from = `Bip01_${f.side}_Finger${i}${k || ''}`, to = `Bip01_${side}_Finger${i}${k || ''}`; if (!human.rig.bone(to)) continue;
      const q = new THREE.Quaternion(), th = i === 0 && f.thumb; localAt(human, th ? tracksOf(human, th.clip) : c, from, th ? th.t : t, q, _p);
      const add = f.curl?.[i]?.[k]; if (add) q.multiply(_q.setFromAxisAngle(z, add * Math.PI / 180 * (f.side === 'L' ? -1 : 1)));
      if (f.side !== side) { q.x = -q.x; q.y = -q.y; }
      a.push([to, q, i]);
    }
  }
  cache.set(key, a); return a;
}
/** Parmakları tutuşa getirir (w 0..1). Karıştırıcıdan sonra her karede çağrılır. */
export function gripPose(human, grip, hand, w = 1) {
  const kind = typeof grip === 'string' ? grip : grip?.grip || 'wrap', g = GRIPS[kind]; if (!g || w <= 0) return;
  const free = g.live && human.playing(g.live), own = SIDE[hand] || 'R', two = g.both ? human.weight(g.both) : 0;
  for (const s of two > 0.01 ? ['L', 'R'] : [own]) {
    const k = s === own ? w : Math.min(w, two);
    for (const [n, q, i] of fingersOf(human, kind, s)) { if (free && !i) continue; const b = human.rig.bone(n); human.touch.mark(b); if (k >= 1) b.quaternion.copy(q); else b.quaternion.slerp(q, k); }
  }
}

// ---------------------------------------------------------------- hazır eşyalar (gerçek ölçüde, CC0; tools/assets/people/props.py)
const MODELS = { phone: 'telefon', phone_ear: 'telefon', camera: 'makine', pad: 'defter', trolley: 'bavul', suitcase: 'bavul' };
let pencil = null;
/** Bütün kopyaların ortak kullandığı ağ; son kopya bırakılınca ekran kartındaki yeri boşalır (dropProp), yeniden gerekince kendiliğinden yüklenir. */
function shared(s) { s.n = (s.n || 0) + 1; const o = new THREE.Mesh(s.g, s.m); o.userData.shared = s; return o; }
/** Kurşun kalem: 17,5 cm, altıgen gövde, açılmış uç; ucu -Y'de, orijin tutulan yerde (uçtan 3,5 cm). */
function makePencil() {
  if (!pencil) {
    const part = (g, c) => { const o = g.toNonIndexed(), n = o.attributes.position.count, a = new Float32Array(n * 3), k = new THREE.Color(c); for (let i = 0; i < n; i++) k.toArray(a, i * 3); o.setAttribute('color', new THREE.BufferAttribute(a, 3)); o.deleteAttribute('uv'); o.computeVertexNormals(); return o; };
    const L = [part(new THREE.CylinderGeometry(0.0037, 0.0037, 0.146, 6).translate(0, 0.0625, 0), 0x1f3f5e), part(new THREE.CylinderGeometry(0.0037, 0.0011, 0.019, 12).translate(0, -0.020, 0), 0xc99a66), part(new THREE.CylinderGeometry(0.0011, 0.0002, 0.006, 8).translate(0, -0.0325, 0), 0x202022), part(new THREE.CylinderGeometry(0.0037, 0.0037, 0.004, 6).translate(0, 0.1375, 0), 0xd8b25a)];
    const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'color']) { const n = L.reduce((s, x) => s + x.attributes[k].array.length, 0), a = new Float32Array(n); let o = 0; for (const x of L) { a.set(x.attributes[k].array, o); o += x.attributes[k].array.length; } g.setAttribute(k, new THREE.BufferAttribute(a, 3)); }
    pencil = { g, m: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }) };
  }
  const o = shared(pencil); o.castShadow = true; o.name = 'kalem'; return o;
}
// telefonun ekranı: harita ve yol çizgisi (uydurma, markasız); hafifçe ışır
let screen = null;
function phoneScreen() {
  if (!screen) {
    const w = 0.0668, h = 0.1405, r = 0.0075, s = new THREE.Shape(); s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r); s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    const g = new THREE.ShapeGeometry(s, 5), uv = g.attributes.uv, P = g.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, P.getX(i) / w + 0.5, P.getY(i) / h + 0.5); g.translate(0, 0, 0.0039);
    const c = document.createElement('canvas'); c.width = 128; c.height = 270; const x = c.getContext('2d'); x.fillStyle = '#e9e6df'; x.fillRect(0, 0, 128, 270);
    x.fillStyle = '#cfe3c4'; x.fillRect(70, 150, 70, 60); x.fillStyle = '#aecbe6'; x.beginPath(); x.moveTo(0, 196); x.bezierCurveTo(40, 176, 60, 226, 128, 232); x.lineTo(128, 252); x.bezierCurveTo(60, 246, 40, 200, 0, 216); x.fill();
    x.strokeStyle = '#ffffff'; x.lineWidth = 7; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.35; x.beginPath(); x.moveTo(62, 112); x.lineTo(62 + Math.cos(a) * 190, 112 + Math.sin(a) * 190); x.stroke(); } x.fillStyle = '#fff'; x.beginPath(); x.arc(62, 112, 17, 0, 7); x.fill(); x.fillStyle = '#cfe3c4'; x.beginPath(); x.arc(62, 112, 9, 0, 7); x.fill();
    x.strokeStyle = '#2b6fd6'; x.lineWidth = 5; x.lineJoin = 'round'; x.beginPath(); x.moveTo(108, 236); x.lineTo(92, 176); x.lineTo(68, 126); x.stroke(); x.fillStyle = '#d23b32'; x.beginPath(); x.arc(64, 104, 7, 0, 7); x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.arc(64, 104, 2.5, 0, 7); x.fill();
    x.fillStyle = '#ffffff'; x.beginPath(); x.roundRect(8, 22, 112, 24, 12); x.fill(); x.fillStyle = '#8a8f98'; x.fillRect(20, 32, 58, 4); x.fillStyle = '#1b2230'; x.fillRect(0, 0, 128, 15); x.fillStyle = '#e8ecf2'; x.fillRect(12, 6, 16, 4); x.fillRect(104, 6, 12, 4);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    screen = { g, m: new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.12 }) };
  }
  const o = shared(screen); o.name = 'ekran'; return o;
}
/** Eşyayı yükler: phone, camera, pad, pen, trolley. Bırakırken dropProp(nesne). */
export async function loadProp(kind) {
  if (kind === 'pen') return makePencil();
  const n = 'people/props/' + MODELS[kind], t = await loadModel(n), o = spawn(t); o.userData.model = n; o.traverse(m => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } }); if (/^phone/.test(kind)) o.add(phoneScreen()); return o;
}
export function dropProp(o) {
  if (!o) return; o.traverse(c => { const s = c.userData.shared; if (s) { c.userData.shared = null; if (--s.n <= 0) { s.g.dispose(); s.m.map?.dispose(); s.m.dispose(); } } }); o.parent?.remove(o); if (o.userData.model) release(o.userData.model);
}
