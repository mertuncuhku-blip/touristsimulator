// Étoile'in sokak eşyası: lambalar, banklar, Morris sütunları, gazete büfeleri, otobüs durakları, ağaç ızgaraları, çöp kutuları,
// metro girişleri, ön avluların parmaklığı ve çiti. Modeller assets/models/street ve assets/models/etoile (kaynak: assets/KAYNAKLAR.md).
//
//   const st = buildStreet({ X, data, nav, U, quality, sets, ground });
//   st.group, st.pois, st.ready (o ana dek istenen modeller yerleşince çözülür), st.link({ props, hs }), st.ownBuilding(i), st.update(dt, t, player, night), st.dispose()
//
// Yakındaki parça tam modeldir; orta uzaklıkta hafif ikizi tek çizimde (köşe renkli); daha uzakta şehrin genel lambası ve bankı kalır.
// Yerler: lamba, bank, durak, büfe ve metro merdiveni haritadandır (© OpenStreetMap contributors, Overture Maps Foundation, ODbL);
// Morris sütunları ve çöp kutuları elle seçildi (yaklaşık).
import * as THREE from '../three.js';
import { ETOILE } from '../data/etoile.js';
import { loadModel, retain, release } from '../gfx/assets.js';
import { Soup, weather, blockPolygon, blockLine, inPoly } from './etoile_ground.js';
import { Kind, partsOf, bakeFlat } from './etoile_lod.js';

const Q = 0.1;
/** Yakın modelin ve orta düzeyin uzaklığı (metre), kaliteye göre. */
const RANGE = { low: { near: 0, mid: 38 }, medium: { near: 17, mid: 72 }, high: { near: 30, mid: 110 } };
/** Morris sütunları: kaldırım köşeleri (yaklaşık yerler; gerçek konum listesi elde edilemedi). */
const COLUMNS = [[121.5, 50.5], [112, 14], [70, -78], [-20, -104], [-104, -50], [-88, 72], [38, 112], [196, 66]];

export function buildStreet({ X, data, nav, U, quality = 'medium', sets, ground, flatMat }) {
  const group = new THREE.Group(); group.name = 'etoile-sokak';
  const R = RANGE[quality] || RANGE.medium, low = quality === 'low', trash = [], kinds = [], names = [], glowing = [], pois = [];
  const keep = o => { trash.push(o); return o; };
  const mesh = (soup, m, name, cast = true) => { const o = new THREE.Mesh(keep(soup.geo()), m); o.name = name; o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o); return o; };
  const M = (o, wx = 0, tag = '') => { const m = keep(new THREE.MeshStandardMaterial(o)); if (wx) weather(m, U, wx, tag); return m; };
  const canvasTex = (w, h, draw, rep = false) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = keep(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const free = (x, z) => { const i = Math.floor((x - nav.ox) / nav.cell), j = Math.floor((z - nav.oz) / nav.cell); return i >= 0 && j >= 0 && i < nav.w && j < nav.h && nav.data[j * nav.w + i] === 0; };
  const local = (P, x, z) => [P.x + x * Math.cos(P.rot) + z * Math.sin(P.rot), P.z - x * Math.sin(P.rot) + z * Math.cos(P.rot)];
  const rect = (P, x0, z0, x1, z1) => [local(P, x0, z0), local(P, x1, z0), local(P, x1, z1), local(P, x0, z1)];
  /** En yakın taşıt yolunun yönü ve uzaklığı. */
  const toRoad = (x, z, max = 12) => { let b = null; for (let a = 0; a < 48; a++) { const q = a / 48 * Math.PI * 2, dx = Math.sin(q), dz = Math.cos(q); for (let d = 0.25; d < (b ? b.d : max); d += 0.25) if (ground.inRoad(x + dx * d, z + dz * d)) { b = { yaw: q, d, dx, dz }; break; } } return b; };
  const trees = []; for (let k = 0; k < data.trees.length; k += 2) trees.push([data.trees[k] * Q, data.trees[k + 1] * Q]);
  const lampAt = []; for (let k = 0; k < data.lamps.length; k += 2) lampAt.push([data.lamps[k] * Q, data.lamps[k + 1] * Q]);
  const clash = (x, z, r) => trees.some(p => Math.hypot(p[0] - x, p[1] - z) < r) || lampAt.some(p => Math.hypot(p[0] - x, p[1] - z) < r);
  /** (x, z) çevresinde ağaca, lambaya ve yapıya değmeyen en yakın yer. */
  const spot = (x, z, r) => { for (let d = 0; d < 9; d += 0.5) for (let a = 0; a < 16; a++) { const px = x + Math.cos(a * 0.3927) * d, pz = z + Math.sin(a * 0.3927) * d; let ok = !clash(px, pz, r + 0.5); for (let b = 0; ok && b < 12; b++) ok = free(px + Math.cos(b * 0.5236) * (r + 0.4), pz + Math.sin(b * 0.5236) * (r + 0.4)) && !ground.inRoad(px + Math.cos(b * 0.5236) * (r + 0.6), pz + Math.sin(b * 0.5236) * (r + 0.6)); if (ok) return [px, pz]; } return null; };

  // ---------------------------------------------------------------- yerleşim (modeller beklenmez: yürüme haritası hemen hazır olmalı)
  const place = { shelters: [], kiosks: [], columns: [], bins: [], grates: [], metro: [] }, owned = new Set();
  for (const [x, z] of X.shelters.map(p => p.map(v => v * Q))) {
    const r = toRoad(x, z); if (!r) continue; const s = r.d - 2.25, P = { x: x + r.dx * s, z: z + r.dz * s, rot: r.yaw };
    let ok = true; for (const [u, v] of rect(P, -2.1, -1.0, 2.1, 0.9)) ok &&= free(u, v); if (!ok) continue;
    place.shelters.push(P); blockPolygon(nav, rect(P, -1.95, -0.8, 1.95, 0), 0.05);
  }
  for (const [x0, z0, yl, len, b] of X.kiosks) {
    owned.add(b); const L = len * Q, x = x0 * Q, z = z0 * Q; let rot = Math.atan2(-Math.cos(yl), Math.sin(yl)); const r = toRoad(x, z, 25);
    if (r && Math.sin(rot) * r.dx + Math.cos(rot) * r.dz > 0) rot += Math.PI;                // tezgâh kaldırıma bakar, yola sırtını döner
    for (const o of L > 5 ? [-1.5, 1.5] : [0]) { const P = { x: x + Math.sin(yl) * o, z: z + Math.cos(yl) * o, rot }; place.kiosks.push(P); blockPolygon(nav, rect(P, -1.45, -0.95, 1.45, 0.95), 0.05); }
  }
  COLUMNS.forEach(([x, z], i) => { const s = spot(x, z, 1.0); if (!s) return; place.columns.push({ x: s[0], z: s[1], rot: i * 2.1 }); blockPolygon(nav, Array.from({ length: 8 }, (_, k) => [s[0] + 0.78 * Math.cos(k * 0.785), s[1] + 0.78 * Math.sin(k * 0.785)]), 0.05); });
  for (const s of ETOILE.stations) { const P = { x: s.x + Math.sin(s.rot) * 2.8, z: s.z + Math.cos(s.rot) * 2.8, rot: s.rot + Math.PI, name: s.n }; place.metro.push(P); blockPolygon(nav, rect(P, -1.5, -3, 1.5, 2.8), 0.05); if (s.id !== 'champs') pois.push({ id: 'px:metro-' + s.id, t: 'metro', n: 'Charles de Gaulle – Étoile', x: s.x - Math.sin(s.rot) * 1.0, z: s.z - Math.cos(s.rot) * 1.0, r: 2.4, data: { key: ETOILE.metro.key } }); }
  const lawns = ground.lawns || [];
  for (const [x, z] of trees) if (ground.inside(x, z) > 2 && !lawns.some(p => inPoly(p, x, z)) && !ground.inRoad(x, z)) place.grates.push({ x, z, y: 0.004, rot: (x * 7 + z * 3) % 3.14 });

  // ---------------------------------------------------------------- ön avlular: taş kaide, demir parmaklık, arkasında şimşir çit
  {
    const G = ground.G, g = G.g, base = new Soup(true), rail = new Soup(), hedge = new Soup(true), H = 1.5, B = 0.42, W0 = [1, 1, 1], W1 = [0.82, 0.81, 0.78];
    for (const f of G.fence) {
      const P = Array.from({ length: f.length / 2 }, (_, k) => [f[2 * k] / g, f[2 * k + 1] / g]); let d = 0;
      for (let k = 0; k + 1 < P.length; k++) {
        const [ax, az] = P[k], [bx, bz] = P[k + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.2) continue; const F = { x: ax, z: az, rot: Math.atan2(bx - ax, bz - az) };      // yerel +z çizgi boyunca; bahçe yerel -x'te (solda)
        base.box(F, -0.16, -0.05, -0.05, 0.16, B, L + 0.05, W0, 2); base.box(F, -0.2, B, -0.08, 0.2, B + 0.07, L + 0.08, W1, 2);
        rail.face(F, [[0, B + 0.07, L], [0, B + 0.07, 0], [0, B + 0.07 + H, 0], [0, B + 0.07 + H, L]], [[(d + L) / 1.2, 0], [d / 1.2, 0], [d / 1.2, 1], [(d + L) / 1.2, 1]]);
        const n = Math.max(1, Math.round(L / 6)); for (let i = 0; i <= n; i++) base.box({ ...F, x: ax + (bx - ax) * i / n, z: az + (bz - az) * i / n }, -0.2, -0.05, -0.2, 0.2, i % 2 ? B + 0.07 : B + 0.1, 0.2, W0, 2);
        const m = Math.max(1, Math.round(L / 2.2)); for (let i = 0; i < m; i++) { const a = L * i / m, e = L * (i + 1) / m, j = Math.sin(ax * 3.1 + i * 2.3) * 0.06, s = 0.82 + 0.18 * Math.sin(i * 1.7 + az); hedge.box(F, -1.25 + j, 0, a - 0.02, -0.5 + j, 1.42 + j * 1.5, e + 0.02, [s, s, s], 1.1); }
        blockLine(nav, ax, az, bx, bz); d += L;
      }
    }
    if (base.i.length) {
      mesh(base, M({ ...sets.granit, color: 0xe9e2d2, vertexColors: true, roughness: 1 }, 0.9, 'v'), 'avlu-kaide');
      const rt = canvasTex(256, 256, (c, w, h) => {      // 1,2 m: on demir çubuk, mızrak uçlar, üç yatay lama, halkalı kuşak
        c.clearRect(0, 0, w, h); c.fillStyle = '#16211c'; c.strokeStyle = '#16211c'; const n = 10, s = w / n;
        for (let i = 0; i < n; i++) { const x = (i + 0.5) * s; c.fillRect(x - 3, 26, 6, h - 26); c.beginPath(); c.moveTo(x, 2); c.lineTo(x + 7, 22); c.lineTo(x, 32); c.lineTo(x - 7, 22); c.fill(); }
        for (const y of [44, 78, h - 16]) c.fillRect(0, y, w, 9); c.lineWidth = 5; for (let i = 0; i < n; i++) { c.beginPath(); c.arc((i + 1) * s, 65.5, 8, 0, 7); c.stroke(); c.beginPath(); c.arc(0, 65.5, 8, 0, 7); c.stroke(); }
        c.fillStyle = '#b9973f'; for (let i = 0; i < n; i++) { const x = (i + 0.5) * s; c.beginPath(); c.moveTo(x, 4); c.lineTo(x + 5, 20); c.lineTo(x, 27); c.lineTo(x - 5, 20); c.fill(); }
      }, true);
      mesh(rail, M({ map: rt, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.35 }), 'avlu-parmaklik', !low);
      const leaf = canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#16240f'; c.fillRect(0, 0, w, h); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 2600; i++) { const v = r(), x = r() * w, y = r() * h; c.fillStyle = `hsl(${92 + v * 26},${34 + r() * 22}%,${11 + v * v * 24}%)`; c.beginPath(); c.ellipse(x, y, 2 + r() * 4, 1.4 + r() * 2.2, r() * 3.1, 0, 7); c.fill(); } }, true);
      mesh(hedge, M({ map: leaf, vertexColors: true, roughness: 0.95 }), 'avlu-cit');
      const turf = canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#4d6430'; c.fillRect(0, 0, w, h); let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 5200; i++) { const v = r(); c.strokeStyle = `hsl(${78 + v * 24},${34 + r() * 18}%,${20 + v * 22}%)`; c.lineWidth = 1; const x = r() * w, y = r() * h; c.beginPath(); c.moveTo(x, y); c.lineTo(x + r() * 5 - 2.5, y - 3 - r() * 5); c.stroke(); } }, true), lawn = new Soup();
      for (const p of G.lawn) lawn.fill(p, g, () => 0.012, (x, z) => [x / 2.2, z / 2.2]); if (lawn.i.length) mesh(lawn, M({ map: turf, roughness: 0.98 }, 1.2, 'g'), 'avlu-cim', false);
    }
  }

  // ---------------------------------------------------------------- modeller
  const get = async n => { const t = await loadModel(n); retain(n); if (dead) release(n); else names.push(n); return t; };      // model başka sahnede de kullanılır (kafe salonu): sayaç tutulur
  let ctx = null, linked, dead = false; const link = new Promise(r => { linked = r; });
  const warn = n => e => { console.warn('etoile: model yok, genel parça kalıyor:', n, e?.message || e); return null; };
  async function kind(name, model, items, o = {}) {
    if (!items.length) return null;
    const lo = await get(model + '.lo').catch(warn(model)); if (!lo || dead) return null;
    const all = o.flatParts ? o.flatParts(partsOf(lo)) : partsOf(lo), print = p => PRINT.test(p.mat.name) && !low, more = all.filter(print), flat = keep(bakeFlat(all.filter(p => !print(p)), o.glow || lens)); light(more);
    const k = new Kind(group, name, { items, levels: [{ geo: flat, mat: flatMat, d: (o.mid || 1) * R.mid, more }], shade: !low && o.cast !== false }); kinds.push(k); k.update();
    const d0 = (o.near || 1) * R.near; if (!(d0 > 0)) return k;
    k.lazyNear(d0, o.cap || 8, async () => { const full = await get(model); if (dead) return null; const parts = o.parts ? o.parts(partsOf(full)) : partsOf(full); light(parts); return parts; }); return k;
  }
  /** Işık veren malzemeler (dosyada userData.isik) gece yanar; baskılı pano daha kısık, yazısı patlamasın. */
  const light = parts => { for (const { mat } of parts) if ((mat.userData.isik || lens(mat.name)) && !glowing.some(g => g[0] === mat)) glowing.push([mat, /Panel/.test(mat.name) ? 0.9 : 2.2]); };
  const lens = n => /frosted|opal/i.test(n) ? 1 : 0, PRINT = /Poster_Ilan|Baski|Panel_Isikli/;

  const ready = link.then(async () => {
    const y = p => ({ ...p, y: p.y ?? ctx.hs.at(p.x, p.z) });
    const gen = adopt(ctx.props.cells), key = (x, z) => Math.round(x * 10) + ',' + Math.round(z * 10);
    const lamps = lampAt.map(([x, z]) => { const r = ground.inside(x, z) > 0 ? toRoad(x, z, 6) : null; return y({ x, z, rot: r ? r.yaw : 0, generic: gen.get(key(x, z)) }); });
    const benches = ctx.props.seats.filter(s => s.id.startsWith('bench')).map(s => ({ x: s.x, z: s.z, y: s.y - 0.45, rot: s.rot, generic: gen.get(key(s.x, s.z)) }));
    benches.forEach((b, i) => { if (i % 2) return; const s = 1.65, x = b.x + Math.cos(b.rot) * s, z = b.z - Math.sin(b.rot) * s; if (free(x, z) && !ground.inRoad(x, z) && !clash(x, z, 0.7)) { place.bins.push({ x, z, y: b.y, rot: b.rot }); blockPolygon(nav, [[x - 0.25, z - 0.25], [x + 0.25, z - 0.25], [x + 0.25, z + 0.25], [x - 0.25, z + 0.25]]); } });
    const jobs = [
      kind('lamba', 'street/sokak_lambasi', lamps, { cap: 6 }),
      kind('bank', 'street/paris_bank', benches, { cap: 6 }),
      kind('izgara', 'street/agac_izgarasi', place.grates, { flatParts: ps => ps.map(p => ({ ...p, geo: keep(below(p.geo, p.m, 0.12)) })), parts: ps => ps.map(p => ({ ...p, geo: keep(below(p.geo, p.m, 0.12)) })), mid: 0.4, near: 0.6, cast: false, cap: 6 }),
      kind('morris', 'street/morris_sutunu', place.columns, { mid: 2.4, near: 1.6, cap: 3 }),
      kind('bufe', 'street/gazete_bufesi', place.kiosks, { mid: 2.4, near: 1.6, cap: 2 }),
      kind('durak', 'street/otobus_duragi', place.shelters, { mid: 1.8, near: 1.3, cap: 2 }),
      kind('cop', 'street/cop_kutusu', place.bins, { mid: 0.7, near: 0.8, cap: 3 }),
      kind('metro', 'etoile/metro_girisi', place.metro, { mid: 2.2, near: 1.7, cap: 1, parts: ps => [...ps, ...metroSign()] }),
    ];
    await Promise.all(jobs.map(j => j.catch(e => console.warn('etoile: sokak eşyası', e))));
    return true;
  });
  function metroSign() {
    const m = M({ map: canvasTex(512, 128, (g, w, h) => { g.fillStyle = '#efe6c8'; g.fillRect(0, 0, w, h); g.fillStyle = '#1c4a36'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 86px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.letterSpacing = '10px'; g.fillText('MÉTRO', w / 2 + 4, h / 2 + 6); }), roughness: 0.4 });
    const a = keep(new THREE.PlaneGeometry(1.02, 0.235).translate(-1.39, 2.655, 2.856)), b = keep(new THREE.PlaneGeometry(1.02, 0.235).rotateY(Math.PI).translate(-1.39, 2.655, 2.744));
    return [a, b].map(geo => ({ geo, mat: m, m: new THREE.Matrix4(), name: 'levha' }));
  }

  return {
    group, pois, place, kinds, get ready() { return ready.then(() => Promise.all(kinds.flatMap(k => k.jobs))); }, ownBuilding: i => owned.has(i),
    link(c) { ctx = c; linked(); },
    info: () => ({ cizim: group.children.filter(o => o.visible).length, tur: Object.fromEntries(kinds.map(k => [k.name, k.text])) }),
    update(dt, t, player, night = 0) {
      for (const [m, k] of glowing) m.emissiveIntensity = night * k;
      for (const k of kinds) k.update();
    },
    dispose() { dead = true; for (const k of kinds) k.dispose(); for (const o of trash) o.dispose?.(); for (const n of names) release(n); group.parent?.remove(group); },
  };
}

/** Genel şehir parçalarının (lamba, bank) örneklerini konumlarına göre bulur: 'x,z' (desimetre) -> [{ mesh, i, M }]. */
function adopt(cells) {
  const map = new Map(), M = new THREE.Matrix4();
  for (const c of cells) { if (c.pool) continue; for (const mesh of [c.mesh, c.low]) if (mesh?.isInstancedMesh) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, M); const k = Math.round(M.elements[12] * 10) + ',' + Math.round(M.elements[14] * 10); (map.get(k) || map.set(k, []).get(k)).push({ mesh, i, M: M.clone() }); } }
  return map;
}
/** Bir geometrinin y sınırının altında kalan üçgenleri (ağaç ızgarasının kafesi atılır, yerdeki demir kalır). */
function below(geo, m, y) {
  const P = geo.attributes.position, v = new THREE.Vector3(), ok = new Uint8Array(P.count), src = geo.index, n = src ? src.count : P.count, ix = [];
  for (let i = 0; i < P.count; i++) ok[i] = v.fromBufferAttribute(P, i).applyMatrix4(m).y < y ? 1 : 0;
  for (let i = 0; i < n; i += 3) { const a = src ? src.getX(i) : i, b = src ? src.getX(i + 1) : i + 1, c = src ? src.getX(i + 2) : i + 2; if (ok[a] && ok[b] && ok[c]) ix.push(a, b, c); }
  const o = new THREE.BufferGeometry(); for (const k in geo.attributes) o.setAttribute(k, geo.attributes[k]); o.setIndex(ix); return o;
}
