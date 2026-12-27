// Étoile'in orta adası: granit babalar ve zincirler, alt geçidin (Passage du Souvenir) merdiven kuyuları, Meçhul Asker Anıtı
// (levha, bronz çerçeve, sonsuz ateş, çelenkler, zincirli çevre) ve tonozun altındaki bronz levhalar.
//
//   const isle = buildIsle({ X, nav, U, quality, sets });     // X: data/districts/par_etoile_extra.js; sets: etoile_ground.js'in doku takımları
//   isle.group, isle.pois, isle.update(dt, t, player, night), isle.dispose()
//
// Baba, zincir, merdiven ve anıt çevresinin yeri haritadandır (© OpenStreetMap contributors, Overture Maps Foundation, ODbL).
// Biçimleri ve bronz levhaların yeri yaklaşıktır.
import * as THREE from '../three.js';
import { ETOILE, arcToWorld } from '../data/etoile.js';
import { loadModel, retain, release } from '../gfx/assets.js';
import { Soup, weather, blockPolygon, blockLine } from './etoile_ground.js';
import { Kind, partsOf, bakeFlat } from './etoile_lod.js';

const Q = 0.1;
/** Kapısı açık duran iki zincir: Champs-Élysées ve Grande-Armée tarafı. Buradan iç halkaya girilir. */
const OPEN = [[38.0, 17.7], [-35.4, -17.2]];
export const WELL = { w: 2.3, l: 7.2 };
/** Zemindeki merdiven kuyuları (yalnız adadakiler; kaldırımdakiler çokgenlerden kesilidir). */
export const isleWells = () => ETOILE.underpass.filter(u => u.id.startsWith('isle')).map(u => ({ x: u.stair.x, z: u.stair.z, rot: u.stair.rot, ...WELL }));

export function buildIsle({ X, nav, U, quality = 'medium', sets, flatMat }) {
  const group = new THREE.Group(); group.name = 'etoile-ada';
  const trash = [], low = quality === 'low', put = (x, z) => { const p = arcToWorld(x, z); return [p.x, p.z]; };
  const mesh = (soup, m, name, cast = true) => { const o = new THREE.Mesh(soup.geo(), m); o.name = name; o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o); trash.push(o.geometry); return o; };
  const M = (o, wx = 0, tag = '') => { const m = new THREE.MeshStandardMaterial(o); if (wx) weather(m, U, wx, tag); trash.push(m); return m; };
  const stone = M({ ...sets.granit, color: 0xdcd8cf, vertexColors: true, roughness: 1 }, 0.8, 'v');
  const bronze = M({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.85 });
  const canvasTex = (w, h, draw, srgb = true) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; trash.push(t); return t; };

  // ---- babalar ve zincirler: yakında gerçek model (street/granit_baba, street/baba_zinciri), uzakta yalın ikiz
  const isOpen = (x, z) => OPEN.some(([a, b]) => Math.hypot(a - x, b - z) < 1), kinds = [], names = []; let dead = false, ready;
  {
    const pts = []; for (const l of [X.bollardsInner, X.bollardsOuter]) for (let k = 0; k < l.length; k += 2) pts.push([l[k] * Q, l[k + 1] * Q]);
    const posts = pts.map(([x, z], i) => { const v = 0.94 + ((i * 37) % 17) / 90; blockPolygon(nav, [[x - 0.16, z - 0.16], [x + 0.16, z - 0.16], [x + 0.16, z + 0.16], [x - 0.16, z + 0.16]], 0.05); return { x, z, rot: Math.atan2(-x, -z), c: new THREE.Color(v, v * 0.995, v * 0.98) }; });
    const plain = new THREE.LatheGeometry([[0.165, 0], [0.155, 0.6], [0.11, 0.72], [0, 0.75]].map(p => new THREE.Vector2(...p)), 6), nv = plain.attributes.position.count; trash.push(plain);
    plain.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(nv * 3).map((_, i) => [0.40, 0.385, 0.355][i % 3]), 3)); plain.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(nv), 1));
    const near = (x, z) => { let b = null, d = 0.7; for (const p of pts) { const e = Math.hypot(p[0] - x, p[1] - z); if (e < d) { d = e; b = p; } } return b || [x, z]; };
    const link = canvasTex(128, 64, (g, w, h) => {      // bir yineleme: önden görünen halka + yandan görünen halka
      g.clearRect(0, 0, w, h); g.lineWidth = 13; g.strokeStyle = '#3a3b3c'; g.beginPath(); g.roundRect(2, 12, 78, 40, 20); g.stroke(); g.lineWidth = 3; g.strokeStyle = '#6d6f70'; g.beginPath(); g.roundRect(2, 9, 78, 40, 20); g.stroke();
      g.fillStyle = '#343536'; g.fillRect(66, 24, 62, 16); g.fillRect(0, 24, 14, 16); g.fillStyle = '#5f6162'; g.fillRect(66, 24, 62, 4);
    });
    link.wrapS = THREE.RepeatWrapping;
    const ch = new Soup(), H = 0.6, W = 0.045, n = low ? 5 : 8;
    const hang = (a, b, h0 = H, w = W, sagK = 0.075) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) return; const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, sag = Math.min(0.3, L * sagK), e = 0.15, l = L - 2 * e;
      for (const p of [0, 1]) { let i0 = -1, i1 = -1; for (let k = 0; k <= n; k++) { const t = k / n, d = e + l * t, y = h0 - sag * 4 * t * (1 - t), x = a[0] + tx * d, z = a[1] + tz * d, u = l * t / (w * 4) + p * 0.5, ox = p ? -tz * w : 0, oz = p ? tx * w : 0, oy = p ? 0 : w, i = ch.v(x - ox, y - oy, z - oz, u, 0, -tz * 0.6, 0.8, tx * 0.6), j = ch.v(x + ox, y + oy, z + oz, u, 1, -tz * 0.6, 0.8, tx * 0.6); if (k) ch.q(i0, i, j, i1); i0 = i; i1 = j; } }
    };
    const spans = [];      // modelin boyu 2,19 m; aralığa göre uzar ya da kısalır
    for (const l of X.chains) for (let k = 0; k + 3 < l.length; k += 2) {
      const a = near(l[k] * Q, l[k + 1] * Q), b = near(l[k + 2] * Q, l[k + 3] * Q); if (isOpen((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue; blockLine(nav, a[0], a[1], b[0], b[1]);
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2; if (L < 0.7) continue; spans.push({ x, z, m: new THREE.Matrix4().makeRotationY(Math.atan2(-dz, dx)).scale(new THREE.Vector3((L - 0.4) / 2.19, 1, 1)).setPosition(x, 0, z) });
    }
    const strip = n => { const g = new Soup(); for (const p of [0, 1]) { let i0 = -1, i1 = -1; for (let k = 0; k <= n; k++) { const t = k / n, x = (t - 0.5) * 2.19, y = 0.61 - 0.15 * 4 * t * (1 - t), w = 0.028, u = t * 2.19 / 0.17 + p * 0.5, i = g.v(x, p ? y : y - w, p ? -w : 0, u, 0, 0, 0.8, 0.6), j = g.v(x, p ? y : y + w, p ? w : 0, u, 1, 0, 0.8, 0.6); if (k) g.q(i0, i, j, i1); i0 = i; i1 = j; } } const o = g.geo(); trash.push(o); return o; };
    const chainMat = M({ map: link, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.4 }), D = { low: [16, 120], medium: [42, 170], high: [70, 260] }[quality] || [42, 170];
    kinds.push(new Kind(group, 'babalar', { items: posts, levels: [{ geo: plain, mat: flatMat, d: 420 }], shade: !low }), new Kind(group, 'zincirler', { items: spans, levels: [{ geo: strip(low ? 4 : 8), mat: chainMat, d: D[0] }, { geo: strip(2), mat: chainMat, d: D[1] }], shade: !low, shadeR: 24 }));
    const get = async n => { const t = await loadModel(n); retain(n); if (dead) release(n); else names.push(n); return t; };      // model başka sahnede de kullanılır (kafe salonu): sayaç tutulur
    ready = (async () => {
      const lo = await get('street/granit_baba.lo'); if (dead) return; const g = bakeFlat(partsOf(lo)); trash.push(g);
      kinds[0].dispose(); kinds[0] = new Kind(group, 'babalar', { items: posts, levels: [{ geo: g, mat: flatMat, d: D[0] }, { geo: plain, mat: flatMat, d: 420 }], shade: !low }); kinds[0].update(); if (low) return;
      const hi = quality === 'high', full = n => async () => { const t = await get(n); return dead ? null : partsOf(t); }; kinds[0].lazyNear(hi ? 16 : 9, hi ? 16 : 9, full('street/granit_baba')); kinds[1].lazyNear(hi ? 13 : 7.5, hi ? 12 : 6, full('street/baba_zinciri'));
    })().catch(e => console.warn('etoile: baba ve zincir modeli yok, yalın ikiz kalıyor:', e?.message || e));
    group.userData.hang = hang; group.userData.chain = ch; group.userData.chainMat = chainMat;
  }

  // ---- alt geçidin dört merdiven kuyusu
  const well = new Soup(true), metal = new Soup(true), dark = new Soup(true), W0 = [1, 1, 1], W1 = [0.78, 0.77, 0.75], TILE = [1.08, 1.05, 0.98], BR = [0.36, 0.25, 0.13], IRON = [0.05, 0.075, 0.065];
  for (const u of ETOILE.underpass) stairwell(u.stair, 0.92);
  function stairwell(s, top) {
    const w = WELL.w / 2, L = WELL.l, T = 0.24, n = 21, run = L / n, rise = 0.168, dep = n * rise, P = { x: s.x, z: s.z, rot: s.rot };
    for (let k = 0; k < n; k++) {      // basamaklar: aşağı indikçe karanlık
      const f = 1 - 0.55 * k / n, c = [f, f, f * 0.97], y0 = -k * rise, y1 = y0 - rise, z0 = k * run, z1 = z0 + run;
      well.face(P, [[-w, y1, z0], [w, y1, z0], [w, y0, z0], [-w, y0, z0]].reverse(), [[0, 0], [1.1, 0], [1.1, 0.08], [0, 0.08]], [f * 0.7, f * 0.7, f * 0.68]);
      well.face(P, [[-w, y1, z0], [-w, y1, z1], [w, y1, z1], [w, y1, z0]], [[0, 0], [0, 0.16], [1.1, 0.16], [1.1, 0]], c);
    }
    const D = [0.5, 0.49, 0.47];
    for (const sg of [-1, 1]) {      // yan duvarlar: üst köşe açık, alt köşe koyu
      const x = sg * w, pts = [[x, 0, 0], [x, 0, L], [x, -dep - 0.05, L], [x, -dep - 0.05, 0]]; if (sg > 0) pts.reverse(); well.face(P, pts, pts.map(p => [p[2] / 2, p[1] / 2]), D);
      well.box(P, sg > 0 ? w : -w - T, -0.2, 0.05, sg > 0 ? w + T : -w, top, L + T, W0, 2);
      well.box(P, sg > 0 ? w - 0.04 : -w - T - 0.04, top, 0, sg > 0 ? w + T + 0.04 : -w + 0.04, top + 0.08, L + T + 0.04, W1, 2);
      // tırabzan: eğimli bronz boru ve babası
      for (let k = 0; k < 8; k++) { const a = k / 8, b = (k + 1) / 8, x0 = sg * (w - 0.09), y = q => 0.92 - q * dep + (q === 0 ? 0 : 0), r = 0.022; for (const [dx, dy] of [[-r, 0], [0, r], [r, 0], [0, -r]]) { const ex = dy, ey = -dx; const q0 = [x0 + dx, y(a) + dy, a * L], q1 = [x0 + dx, y(b) + dy, b * L], q2 = [x0 + ex, y(b) + ey, b * L], q3 = [x0 + ex, y(a) + ey, a * L]; metal.face(P, [q0, q3, q2, q1], [[0, 0], [1, 0], [1, 1], [0, 1]], BR); } }
      metal.box(P, sg * (w - 0.09) - 0.025, 0, -0.02, sg * (w - 0.09) + 0.025, 0.95, 0.03, BR);
    }
    well.box(P, -w - T, -0.2, L, w + T, top, L + T, W0, 2); well.box(P, -w - T - 0.04, top, L - 0.04, w + T + 0.04, top + 0.08, L + T + 0.04, W1, 2);
    // dip: geçidin ağzı; lentonun altı karanlık, içeriden sıcak ışık sızar
    const yl = -dep + 2.35; well.face(P, [[-w, 0, L], [w, 0, L], [w, yl, L], [-w, yl, L]], [[0, 0], [1.1, 0], [1.1, 0.7], [0, 0.7]], D);
    dark.face(P, [[-w, yl, L - 0.01], [w, yl, L - 0.01], [w, -dep, L - 0.01], [-w, -dep, L - 0.01]], [[0, 1], [1, 1], [1, 0], [0, 0]], [1, 1, 1]);
    // girişteki yön levhası: parmaklığın dış yüzünde, koyu yeşil emaye
    const C = Math.cos(P.rot), S = Math.sin(P.rot), o = (x, z) => [P.x + x * C + z * S, P.z - x * S + z * C], poly = [o(-w - T, 0), o(w + T, 0), o(w + T, L + T), o(-w - T, L + T)]; blockPolygon(nav, poly, 0.05);
  }
  mesh(well, stone, 'gecit-duvar'); mesh(metal, bronze, 'gecit-metal', false);
  { const tex = canvasTex(128, 128, (g, w, h) => { const a = g.createLinearGradient(0, 0, 0, h); a.addColorStop(0, '#1b1712'); a.addColorStop(0.55, '#57452c'); a.addColorStop(1, '#8a6b42'); g.fillStyle = a; g.fillRect(0, 0, w, h); const r = g.createLinearGradient(0, 0, w, 0); r.addColorStop(0, 'rgba(8,7,6,.75)'); r.addColorStop(0.3, 'rgba(8,7,6,0)'); r.addColorStop(0.7, 'rgba(8,7,6,0)'); r.addColorStop(1, 'rgba(8,7,6,.75)'); g.fillStyle = r; g.fillRect(0, 0, w, h); });
    mesh(dark, M({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 1 }), 'gecit-agzi', false); }

  // levhalar: "Passage du Souvenir" (girişin iki yanındaki duvar başında)
  { const tex = canvasTex(512, 192, (g, w, h) => { g.fillStyle = '#143c2e'; g.fillRect(0, 0, w, h); g.strokeStyle = '#e9e2cc'; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20); g.fillStyle = '#f3eedd'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 52px Georgia, "Times New Roman", serif'; g.fillText('Passage du Souvenir', w / 2, 74); g.font = '400 32px Georgia, "Times New Roman", serif'; g.fillText('Accès à l’Arc de Triomphe', w / 2, 134); });
    const pl = new Soup(), w = WELL.w / 2; for (const { stair: s } of ETOILE.underpass) for (const sg of [-1, 1]) { const x = sg * (w + 0.24 + 0.012), z0 = 0.5, z1 = 1.9, y0 = 0.28, y1 = 0.8, p = sg > 0 ? [[x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1]] : [[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]]; pl.face(s, p, [[0, 0], [1, 0], [1, 1], [0, 1]]); }
    mesh(pl, M({ map: tex, roughness: 0.35, metalness: 0.1 }), 'gecit-levha', false); }

  // ---- Meçhul Asker Anıtı: anıt ekseninde, büyük kemerin Champs-Élysées yanında
  const TB = ETOILE.tomb, R = ETOILE.arc.rot, tomb = { x: TB.x, z: TB.z, rot: R }, sw = TB.slab.w / 2, sd = TB.slab.d / 2, frame = new Soup(true), br2 = new Soup(true), pol = [0.42, 0.42, 0.43];
  frame.box(tomb, -sw - 0.42, 0, -sd - 0.42, sw + 0.42, 0.045, sd + 0.42, [0.72, 0.71, 0.69], 2.2);
  frame.box(tomb, -sw - 0.05, 0.04, -sd - 0.05, sw + 0.05, 0.1, sd + 0.05, pol, 2.2);
  for (const [x0, z0, x1, z1] of [[-sw - 0.12, -sd - 0.12, sw + 0.12, -sd - 0.05], [-sw - 0.12, sd + 0.05, sw + 0.12, sd + 0.12], [-sw - 0.12, -sd - 0.05, -sw - 0.05, sd + 0.05], [sw + 0.05, -sd - 0.05, sw + 0.12, sd + 0.05]]) br2.box(tomb, x0, 0.045, z0, x1, 0.118, z1, [0.42, 0.29, 0.14]);
  mesh(frame, stone, 'mezar-cerceve');
  // yazıt: gerçek levhadaki metin; harfler altın yaldızlı. Okuyan Champs-Élysées yanında durur
  const inscr = low ? 512 : 1024;
  const letters = canvasTex(inscr / 2, inscr, (g, w, h) => {
    g.fillStyle = '#34363a'; g.fillRect(0, 0, w, h); for (let k = 0; k < w * h / 60; k++) { const v = 30 + Math.random() * 70; g.fillStyle = `rgba(${v},${v},${v + 4},.5)`; g.fillRect(Math.random() * w, Math.random() * h, 1.4, 1.4); }
    g.fillStyle = '#d9b25a'; g.textAlign = 'center'; g.textBaseline = 'middle'; const L = [['ICI', 0.2, 0.085], ['REPOSE', 0.3, 0.085], ['UN SOLDAT', 0.4, 0.085], ['FRANÇAIS', 0.5, 0.085], ['MORT', 0.6, 0.085], ['POUR LA PATRIE', 0.7, 0.075], ['1914 · 1918', 0.84, 0.07]];
    for (const [t, y, s] of L) { let f = s * h * 0.62; do { g.font = `600 ${f}px Georgia, "Times New Roman", serif`; f -= 1; } while (g.measureText(t).width > w * 0.84); g.fillText(t, w / 2, y * h); }
  });
  const top = new Soup(); top.face(tomb, [[-sw, 0.112, sd], [sw, 0.112, sd], [sw, 0.112, -sd], [-sw, 0.112, -sd]], [[0, 0], [1, 0], [1, 1], [0, 1]]); mesh(top, M({ map: letters, roughness: 0.2, metalness: 0.05 }), 'mezar-levha', false);

  // sonsuz ateşin bronz kalkanı: kabartma halkalar, çevresinde dışa bakan kılıçlar, ortada namlu ağzı
  const F = { x: TB.flame.x, z: TB.flame.z, rot: R };
  { const lp = [[0.86, 0], [0.86, 0.03], [0.8, 0.055], [0.74, 0.05], [0.7, 0.075], [0.36, 0.11], [0.31, 0.15], [0.22, 0.155], [0.2, 0.19], [0.14, 0.2], [0.115, 0.17], [0.1, 0.05]].map(p => new THREE.Vector2(...p)), g = new THREE.LatheGeometry(lp, low ? 24 : 48), m = M({ color: 0x6f5128, roughness: 0.38, metalness: 0.9 }), o = new THREE.Mesh(g, m); trash.push(g); o.position.set(F.x, 0.045, F.z); o.receiveShadow = true; o.name = 'ates-kalkan'; o.updateMatrix(); o.matrixAutoUpdate = false; group.add(o);
    for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2, P = { x: F.x, z: F.z, rot: a }; br2.box(P, -0.016, 0.1, 0.36, 0.016, 0.142, 0.8, [0.5, 0.36, 0.17]); br2.box(P, -0.05, 0.1, 0.42, 0.05, 0.146, 0.446, [0.5, 0.36, 0.17]); } }
  // çevre: bronz babalar ve zincir (7,0 x 8,2 m)
  const fw = TB.fence.w / 2, fd = TB.fence.d / 2, posts = [];
  for (const [a, b, nn] of [[[-fw, -fd], [fw, -fd], 3], [[fw, -fd], [fw, fd], 4], [[fw, fd], [-fw, fd], 3], [[-fw, fd], [-fw, -fd], 4]]) for (let k = 0; k < nn; k++) { const t = k / nn; posts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  const wp = posts.map(([x, z]) => { const [a, b] = put(x + 0, z + 7.6); return [a, b]; });
  for (let k = 0; k < wp.length; k++) { const [x, z] = wp[k], P = { x, z, rot: R }; br2.box(P, -0.085, 0, -0.085, 0.085, 0.05, 0.085, BR); br2.box(P, -0.03, 0.05, -0.03, 0.03, 0.8, 0.03, BR); br2.box(P, -0.048, 0.8, -0.048, 0.048, 0.87, 0.048, [0.46, 0.33, 0.16]); group.userData.hang(wp[k], wp[(k + 1) % wp.length], 0.74, 0.026, 0.085); }
  blockPolygon(nav, [put(-fw, 7.6 - fd), put(fw, 7.6 - fd), put(fw, 7.6 + fd), put(-fw, 7.6 + fd)], 0.05);
  // çelenkler: üç renkli, levhanın baş ucunda ve ateşin iki yanında
  const fl = new Soup(true), leaf = [0.03, 0.1, 0.035], cols = [[0.02, 0.06, 0.4], [0.85, 0.85, 0.82], [0.55, 0.02, 0.03]];
  for (const [x, z, r, lean, seed] of [[-1.5, 5.0, 0.36, 0.25, 1], [1.5, 5.0, 0.36, 0.25, 2], [0, 10.55, 0.42, 0.1, 3], [-1.0, 10.6, 0.3, 0.15, 4], [1.05, 10.55, 0.32, 0.15, 5]]) {
    const [cx, cz] = put(x, z), n = low ? 40 : 90, rnd = (() => { let s = seed * 7919; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let k = 0; k < n; k++) { const a = rnd() * Math.PI * 2, b = rnd() * Math.PI * 2, rr = r + Math.cos(b) * 0.09, y = 0.13 + Math.abs(Math.sin(b)) * 0.09 + (0.5 - Math.sin(a) * 0.5) * lean * r, s = 0.035 + rnd() * 0.03, green = rnd() < 0.36, c = green ? leaf : cols[Math.floor(a / (Math.PI * 2) * 3)], sh = 0.7 + rnd() * 0.5, cc = [c[0] * sh, c[1] * sh, c[2] * sh], q = rnd() * 3.14, P = { x: cx + Math.cos(a) * rr, y, z: cz + Math.sin(a) * rr, rot: q }, t = rnd() * 0.7 - 0.35;
      fl.face(P, [[-s, -s * t, s], [s, s * t, s], [s, s * t + s * 0.4, -s], [-s, -s * t + s * 0.4, -s]], [[0, 0], [1, 0], [1, 1], [0, 1]], cc); fl.face(P, [[-s, -s, 0], [s, -s, 0], [s, s, 0.2 * s], [-s, s, 0.2 * s]], [[0, 0], [1, 0], [1, 1], [0, 1]], cc); }
  }
  mesh(fl, M({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 'celenkler');

  // ---- tonozun altındaki bronz levhalar (yerde)
  const PL = [
    [-4.6, -6.6, ['4 SEPTEMBRE 1870', 'PROCLAMATION', 'DE LA RÉPUBLIQUE']], [4.6, -6.6, ['11 NOVEMBRE 1918', "RETOUR DE L'ALSACE", 'ET DE LA LORRAINE', 'À LA FRANCE']],
    [-4.6, -1.2, ['18 JUIN 1940', 'APPEL DU GÉNÉRAL', 'DE GAULLE']], [4.6, -1.2, ['AUX MORTS', 'POUR LA FRANCE', '1939 · 1945']],
  ];
  { const atlas = canvasTex(1024, 640, (g, w, h) => PL.forEach(([, , L], i) => { const x = (i % 2) * w / 2, y = Math.floor(i / 2) * h / 2, W = w / 2, H = h / 2; const a = g.createLinearGradient(x, y, x + W, y + H); a.addColorStop(0, '#7a5a2f'); a.addColorStop(0.5, '#8f6c3a'); a.addColorStop(1, '#6a4d27'); g.fillStyle = a; g.fillRect(x, y, W, H); g.strokeStyle = '#d2a960'; g.lineWidth = 6; g.strokeRect(x + 16, y + 16, W - 32, H - 32); g.fillStyle = '#e6c384'; g.textAlign = 'center'; g.textBaseline = 'middle'; const f = L.length > 3 ? 38 : 44; L.forEach((t, k) => { g.font = `${k ? 500 : 700} ${k ? f : f + 6}px Georgia, "Times New Roman", serif`; g.fillText(t, x + W / 2, y + H / 2 + (k - (L.length - 1) / 2) * f * 1.32); }); })), pq = new Soup();
    PL.forEach(([x, z], i) => { const [a, b] = put(x, z), P = { x: a, z: b, rot: R }, u = (i % 2) / 2, v = 1 - Math.floor(i / 2) / 2; pq.face(P, [[-0.8, 0.018, 0.5], [0.8, 0.018, 0.5], [0.8, 0.018, -0.5], [-0.8, 0.018, -0.5]], [[u, v - 0.5], [u + 0.5, v - 0.5], [u + 0.5, v], [u, v]]); br2.box(P, -0.86, 0, -0.56, 0.86, 0.012, 0.56, [0.3, 0.21, 0.1]); });
    mesh(pq, M({ map: atlas, roughness: 0.36, metalness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 'bronz-levhalar', false); }
  mesh(br2, bronze, 'bronz');
  mesh(group.userData.chain, group.userData.chainMat, 'mezar-zinciri', !low);

  // ---- alev: göze dönen tek kart; gürültüyle yükselen iki katman. Gece çevresine sıcak ışık düşer
  const fu = { uT: U.uT, uN: { value: 0 } };
  const flame = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.15, 1, 1).translate(0, 0.5, 0), new THREE.ShaderMaterial({
    uniforms: fu, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false,
    vertexShader: 'varying vec2 vU; void main() { vU = uv; vec4 c = modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ); vec3 d = cameraPosition - c.xyz; d.y = 0.0; d = normalize( d ); vec3 r = vec3( d.z, 0.0, -d.x ); gl_Position = projectionMatrix * viewMatrix * vec4( c.xyz + r * position.x + vec3( 0.0, position.y, 0.0 ), 1.0 ); }',
    fragmentShader: `varying vec2 vU; uniform float uT, uN;
float h( vec2 p ) { p = fract( p * vec2( 0.3183, 0.3679 ) + 0.1 ); p += dot( p, p.yx + 19.19 ); return fract( p.x * p.y * 95.43 ); }
float n( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), f.x ), f.y ); }
void main() {
  float y = vU.y, x = ( vU.x - 0.5 ) * 2.0, w = n( vec2( vU.x * 3.0, y * 2.4 - uT * 2.6 ) ) - 0.5, w2 = n( vec2( vU.x * 6.0 + 9.0, y * 5.0 - uT * 4.4 ) ) - 0.5;
  x += ( w * 0.9 + w2 * 0.35 ) * y * 1.1 + 0.12 * sin( uT * 1.7 ) * y;
  float wd = 0.42 * pow( max( 0.0, 1.0 - y / ( 0.78 + 0.2 * n( vec2( uT * 1.9, 3.0 ) ) ) ), 0.75 ) * ( 0.55 + 0.9 * smoothstep( 0.0, 0.22, y ) );
  float b = 1.0 - smoothstep( wd * 0.35, wd + 0.02, abs( x ) ); b *= smoothstep( 0.0, 0.05, y );
  float core = 1.0 - smoothstep( 0.0, wd * 0.7, abs( x ) + y * 0.22 );
  vec3 c = mix( vec3( 1.0, 0.24, 0.03 ), vec3( 1.0, 0.72, 0.22 ), smoothstep( 0.15, 0.85, b ) ); c = mix( c, vec3( 1.0, 0.95, 0.72 ), core * 0.8 ); c = mix( c, vec3( 0.25, 0.4, 1.0 ), ( 1.0 - smoothstep( 0.0, 0.14, y ) ) * 0.35 );
  float a = b * ( 0.42 + 0.4 * uN ); gl_FragColor = vec4( c * b * ( 0.95 + 0.35 * uN ), a );
}` }));
  flame.position.set(F.x, 0.2, F.z); flame.renderOrder = 6; flame.name = 'alev'; flame.frustumCulled = false; group.add(flame); trash.push(flame.geometry, flame.material);
  const glow = canvasTex(128, 128, (g, w) => { const a = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); a.addColorStop(0, 'rgba(255,255,255,1)'); a.addColorStop(0.25, 'rgba(255,255,255,.42)'); a.addColorStop(0.6, 'rgba(255,255,255,.1)'); a.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = a; g.fillRect(0, 0, w, w); }, false);
  const gm = new THREE.MeshBasicMaterial({ map: glow, color: 0xff8a34, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), pool = new THREE.Mesh(new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2), gm);
  pool.position.set(F.x, 0.125, F.z); pool.renderOrder = 5; pool.name = 'alev-isigi'; group.add(pool); trash.push(pool.geometry, gm);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff9a45, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 })); halo.scale.setScalar(3.4); halo.position.set(F.x, 0.75, F.z); halo.renderOrder = 7; group.add(halo); trash.push(halo.material);

  // ---- noktalar
  const pois = ETOILE.underpass.map(u => ({ id: 'px:gecit-' + u.id, t: 'underpass', n: 'Passage du Souvenir', x: u.x, z: u.z, r: 2.4, data: { from: u.id, to: u.to, label: u.id.startsWith('isle') ? `Alt geçitten çık (${ETOILE.underpass.find(q => q.id === u.to).n})` : 'Alt geçide in (Zafer Takı)' } }));
  { const [x, z] = put(0, 7.6 + fd + 1.1); pois.push({ id: 'px:mechul-asker', t: 'landmark', n: 'Meçhul Asker Anıtı', x, z, r: 3.4, data: { lm: 'par:mechul-asker', o: 'Tombe du Soldat inconnu', kind: 'm', d: "Birinci Dünya Savaşı'nda ölen ve kimliği belirlenemeyen bir Fransız askeri, 11 Kasım 1920'den beri burada yatıyor. Yanındaki ateş ilk kez 11 Kasım 1923'te yakıldı ve her akşam 18.30'da yeniden canlandırılıyor. Levhada \"Burada, vatanı için ölmüş bir Fransız askeri yatıyor\" yazar. Çevresindeki zincirden içeri girilmez." } }); }
  { const [x, z] = put(0, -4); pois.push({ id: 'px:bronz-levhalar', t: 'landmark', n: 'Bronz levhalar', x, z, r: 2.6, data: { lm: 'par:bronz-levhalar', o: 'Arc de Triomphe', kind: 'm', d: "Yere gömülü levhalar Fransa tarihinden günleri anar: Cumhuriyet'in ilanı (4 Eylül 1870), Alsace ve Lorraine'in dönüşü (11 Kasım 1918), General de Gaulle'ün çağrısı (18 Haziran 1940) ve İkinci Dünya Savaşı'nda ölenler. Oyundaki yerleri yaklaşıktır." } }); }

  return {
    group, pois, kinds, get ready() { return Promise.resolve(ready).then(() => Promise.all(kinds.flatMap(k => k.jobs))); },
    info: () => { let t = 0, d = 0; group.traverse(o => { if (o.geometry && o.visible && !(o.isInstancedMesh && !o.count)) { d++; t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); } }); return { cizim: d, ucgen: Math.round(t), tur: Object.fromEntries(kinds.map(k => [k.name, k.text])) }; },
    update(dt, t, player, night = 0) {
      for (const k of kinds) k.update();
      const f = 0.86 + 0.1 * Math.sin(t * 9.1) * Math.sin(t * 5.3) + 0.06 * Math.sin(t * 23.0);
      fu.uN.value = night; gm.opacity = night * 0.62 * f; halo.material.opacity = (0.06 + 0.42 * night) * f;
      flame.visible = halo.visible = pool.visible = !player || Math.hypot(player.x - F.x, player.z - F.z) < 160;
    },
    dispose() { dead = true; for (const k of kinds) k.dispose(); for (const o of trash) o.dispose?.(); for (const n of names) release(n); group.parent?.remove(group); },
  };
}
