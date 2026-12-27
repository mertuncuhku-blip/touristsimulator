// Kafenin küçük eşyaları: vitrindeki tepsiler ve hamur işleri, makinenin üstündeki fincanlar, tabaklar, bardaklar, saksılar.
// Hepsi gerçek modellerin hafif kopyalarıdır (assets/models/food/vitrin.glb, tools/assets/cafe/build_display.py) ve çok kopya çizilir.
// Vitrindeki her tür, menüdeki ürünle aynı modeldir; sipariş verilince tepsiden bir tane eksilir (w.display.take).
import * as THREE from '../three.js';
import { loadModel, retain, release } from '../gfx/assets.js';

const UP = new THREE.Vector3(0, 1, 0), rnd = s => () => (s = (s * 48271) % 2147483647) / 2147483647;
export async function addProps(w, { quality = 'medium' } = {}) {
  const L = w.light, P = w.plan.parts, low = quality === 'low', tpl = await loadModel('food/vitrin').catch(e => { console.warn('kafe: vitrin eşyası yok', e.message); return null; }); if (!tpl) return w;
  const M = new Map(), src = new Map(), plants = w.plan.plants || [], tools = await loadModel('cafe/barista').catch(e => { console.warn('kafe: barista aletleri yok', e.message); return null; }), green = plants.length ? await loadModel('cafe/bitki').catch(e => { console.warn('kafe: saksı modeli yok', e.message); return null; }) : null;
  for (const [n, t] of [['food/vitrin', tpl], ['cafe/bitki', green], ['cafe/barista', tools]]) {
    if (!t) continue; retain(n); w.cleanup.push(() => release(n)); t.scene.updateMatrixWorld(true);
    t.scene.traverse(o => { if (o.isMesh) { let q = o; while (q.parent && q.parent !== t.scene) q = q.parent; const k = src.has(o.name) || !q.name ? o.name : q.name; (src.get(k) || src.set(k, []).get(k)).push(o); } });
  }
  const mat = m => { let c = M.get(m); if (!c) { c = m.clone(); if (low) c.normalMap = null; L.patch(c); M.set(m, c); w.cleanup.push(() => c.dispose()); } return c; }, q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
  /** list: [x, y, z, yaw, scale, devirme] */
  const put = (name, list) => {
    const parts = src.get(name); if (!parts || !list.length) return null; const out = [];
    for (const p of parts) { const im = new THREE.InstancedMesh(p.geometry, mat(p.material), list.length), a = new THREE.Matrix4(); im.name = 'esya:' + name; im.matrixAutoUpdate = false;
      list.forEach((t, i) => { q.setFromEuler(e.set(t[5] || 0, t[3] || 0, 0, 'YXZ')); a.compose(v.set(t[0], t[1], t[2]), q, s.setScalar(t[4] || 1)).multiply(p.matrixWorld); im.setMatrixAt(i, a); }); im.computeBoundingSphere(); im.userData.list = list; w.group.add(im); out.push(im); }
    return out;
  };
  // ---- vitrin: alt tabla ve üç cam raf
  const [cx, , cz] = P['pasta-vitrini'], shelf = [0.750, 0.900, 1.045, 1.190], r = rnd(91), trays = [], goods = { kruvasan: [], ekler: [], tart: [], makaron0: [], makaron1: [], makaron2: [] }, has = k => src.has(k);
  const grid = (kind, tx, ty, tz, nx, nz, dx, dz, yaw, jitter = 0.25) => { if (!has(kind)) return; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) goods[kind].push([tx + (i - (nx - 1) / 2) * dx + (r() - 0.5) * 0.006, ty, tz + (j - (nz - 1) / 2) * dz + (r() - 0.5) * 0.006, yaw + (r() - 0.5) * jitter, 0.94 + r() * 0.1]); };
  const tray = (x, y, z) => { trays.push([cx + x, y, cz + z, 0, 1]); return [cx + x, y + 0.0018, cz + z]; };
  const row = (k, y, z, kind, ...a) => { const t = tray(k, y, z); grid(kind, ...t, ...a); };
  row(-0.43, shelf[0], 0.10, 'kruvasan', 2, 2, 0.185, 0.105, 0.1); row(0, shelf[0], 0.10, 'kruvasan', 2, 2, 0.185, 0.105, -0.1); row(0.43, shelf[0], 0.10, has('tart') ? 'tart' : 'kruvasan', ...(has('tart') ? [3, 2, 0.118, 0.112, 0] : [2, 2, 0.185, 0.105, 0.15]));
  if (has('ekler')) { row(-0.41, shelf[1], 0.04, 'ekler', 5, 1, 0.068, 0.1, Math.PI / 2, 0.06); row(0.02, shelf[1], 0.04, 'ekler', 5, 1, 0.068, 0.1, Math.PI / 2, 0.06); } else row(-0.2, shelf[1], 0.04, 'kruvasan', 2, 2, 0.185, 0.105, 0.05);
  if (has('makaron0')) for (const [x, k, z] of [[0.44, 1, 0.04], [-0.42, 2, 0.0]]) { const t = tray(x, shelf[k], z); for (let j = 0; j < 4; j++) grid('makaron' + (j + k) % 3, t[0], t[1], t[2] + (j - 1.5) * 0.054, 6, 1, 0.056, 0.1, r() * 6, 5); }
  if (has('tart')) row(0.42, shelf[2], 0.0, 'tart', 3, 2, 0.118, 0.112, 0); row(0, shelf[2], 0.0, 'kruvasan', 2, 2, 0.185, 0.105, 0.12);
  put('tabla', trays); const meshes = {}; for (const k in goods) meshes[k] = put(k, goods[k]);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  w.display = {
    /** Vitrinden baristaya en yakın olanı eksiltir; yerini döndürür (barista maşayla buradan alır). */
    take(kind) { if (kind === 'makaron') { this.take('makaron1'); this.take('makaron2'); kind = 'makaron0'; } const m = meshes[kind], l = goods[kind]; if (!m || !l?.length) return null; let bi = -1, bz = 99; const far = t => t[2] + t[1] * 0.2 + Math.abs(t[0] - cx - 0.1) * 0.7; l.forEach((t, i) => { if (!t.gone && far(t) < bz) { bz = far(t); bi = i; } }); if (bi < 0) return null; l[bi].gone = true; for (const im of m) { im.setMatrixAt(bi, zero); im.instanceMatrix.needsUpdate = true; } return { x: l[bi][0], y: l[bi][1], z: l[bi][2], rot: l[bi][3] }; },
    /** Biten tepsi yeniden dolar. */
    refill() { for (const k in goods) if (goods[k].some(t => t.gone)) { goods[k].forEach((t, i) => { if (!t.gone) return; t.gone = false; for (const im of meshes[k] || []) { im.setMatrixAt(i, new THREE.Matrix4().compose(v.set(t[0], t[1], t[2]), q.setFromAxisAngle(UP, t[3]), s.setScalar(t[4])).multiply(src.get(k)[im.userData.part || 0].matrixWorld)); im.instanceMatrix.needsUpdate = true; } }); } },
  };
  for (const k in meshes) meshes[k]?.forEach((im, i) => { im.userData.part = i; });
  // ---- espresso makinesinin üstünde ısınan fincanlar, yanında tabak kulesi; rafta bardaklar
  const [mx, my, mz] = P['espresso-makinesi'], cups = [], dishes = [], glasses = [];
  for (let j = 0; j < (low ? 2 : 3); j++) for (let i = 0; i < 7; i++) { if (!i && !j) continue; const x = mx - 0.29 + i * 0.096 + (r() - 0.5) * 0.008, z = mz + 0.075 - j * 0.105, y = my + 0.477, a = r() * 0.8 - 1.9; cups.push([x, y, z, a, 1]); if ((i * 7 + j * 3) % 5 < 2) cups.push([x + 0.002, y + 0.036, z, a + 0.4, 1]); }
  for (let i = 0; i < (low ? 6 : 12); i++) dishes.push([4.18, 0.921 + i * 0.0062, -6.78, r() * 6, 1]); for (let i = 0; i < 7; i++) dishes.push([4.18, 0.921 + i * 0.0062, -6.63, r() * 6, 1]);
  if (has('bardak')) for (let j = 0; j < 2; j++) for (let i = 0; i < 9; i++) glasses.push([2.98 + i * 0.105 + (r() - 0.5) * 0.01, 1.697, -7.03 + j * 0.085, r() * 6, 1]);
  for (let i = 0; i < 8; i++) dishes.push([mx - 0.29, my + 0.477 + i * 0.0062, mz + 0.10, r() * 6, 1]);            // makinenin üstünde, baristanın aldığı tabaklar
  put('fincan', cups); put('altlik', dishes); w.glasses = put('bardak', glasses);
  // ---- baristanın aletleri: tek tek hareket eder (js/flows/cafe_px.js, brew ve fetch). home: durdukları yer
  const one = (name, x, y, z, rot, tilt = 0) => { const g = new THREE.Group(); g.name = 'alet:' + name; for (const p of src.get(name)) { const m = new THREE.Mesh(p.geometry, mat(p.material)); m.matrixAutoUpdate = false; m.matrix.copy(p.matrixWorld); m.name = name; g.add(m); } g.position.set(x, y, z); g.rotation.set(tilt, rot, 0); g.userData.home = { x, y, z, rot, q: g.quaternion.clone() }; w.group.add(g); w.dynamic.push(g); return g; };
  if (has('portafiltre')) {
    w.tools = { kol: one('portafiltre', mx - 0.148, my + 0.286, mz + 0.079, 0), surahi: one('surahi', mx, my + 0.1135, mz + 0.150, 0.5), soguk: one('surahi', 2.2, 0.6, -5.7, 0), masa: one('masa', cx + 0.17, shelf[1] + 0.0045, cz - 0.13, -1.2) }; w.tools.soguk.visible = false;
    put('posa_kutusu', [[3.95, my, -6.70, 0.4, 1]]);
  }
  // ---- saksılar (gölgeleri ışık haritasında: tools/assets/cafe/plan.py, PLANTS)
  for (const k of ['bitki_buyuk', 'bitki_kucuk']) if (has(k)) put(k, plants.filter(t => t[0] === k).map(([, x, y, z, r, s]) => [x, y, z, r, s]));
  return w;
}
