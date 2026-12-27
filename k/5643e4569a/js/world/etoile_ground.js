// Étoile meydanının zemini: gerçek genişlikte, 14 cm aşağıda taşıt yolu; granit bordür ve oluk; iki tonlu granit yıldızlı ada;
// Champs-Élysées'nin granit levhalı, öteki dilimlerin asfalt kaldırımları; yaya geçitleri; ön avluların parmaklıkları.
//
//   const g = await buildGround({ G, nav, U, quality });      // G: data/districts/par_etoile_extra.js içindeki `ground`
//   g.group, g.heights(hs), g.ownRoad(satır), g.roadY(x, z), g.inRoad(x, z), g.textures, g.mats, g.dispose()
//
// Çokgenler harita verisinden gelir (tools/etoile/ground.py; © OpenStreetMap contributors, Overture Maps Foundation, ODbL).
// Adadaki yıldız deseni yaklaşıktır: gerçek döşemenin ölçülü planı elde edilemedi.
import * as THREE from '../three.js';
import { ETOILE } from '../data/etoile.js';

const DIR = new URL('../../../../assets/textures/stone/', import.meta.url).href;
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

/** Bir doku takımı: renk (sRGB), normal, pürüzlülük (G kanalı). Yüklenemezse düz renk kalır. */
export async function stoneSet(name, aniso = 8) {
  const L = new THREE.TextureLoader(), get = async (part, srgb) => {
    try { const t = await L.loadAsync(DIR + name + '_' + part + (part === 'normal' ? '.jpg' : '.webp')); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
    catch (e) { console.warn('etoile: doku yüklenemedi', name + '_' + part); return null; }
  };
  const [map, normalMap, roughnessMap] = await Promise.all([get('renk', true), get('normal'), get('puruz')]);
  return { map, normalMap, roughnessMap };
}

/** Dünya konumuna bağlı ton farkı (onarım, kir, aşınma) ve ıslaklık. k: 0..1 güç; joints: levha başına ton (metre; 0 = yok). */
export function weather(m, U, k = 1, tag = '', wells = null) {
  m.onBeforeCompile = sh => {
    sh.uniforms.uWet = U.uWet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWp; uniform float uWet;
float eH( vec2 p ) { p = fract( p * vec2( 0.3183099, 0.3678794 ) + 0.1 ); p += dot( p, p.yx + 19.19 ); return fract( p.x * p.y * 95.4307 ); }
float eN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( eH( i ), eH( i + vec2( 1.0, 0.0 ) ), f.x ), mix( eH( i + vec2( 0.0, 1.0 ) ), eH( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ); }`)
      .replace('#include <map_fragment>', `${(wells || []).map(q => { const c = Math.cos(q.rot), s = Math.sin(q.rot), f = v => v.toFixed(4); return `{ vec2 wp = vWp.xz - vec2( ${f(q.x)}, ${f(q.z)} ), wq = vec2( wp.x * ${f(c)} - wp.y * ${f(s)}, wp.x * ${f(s)} + wp.y * ${f(c)} ); if ( abs( wq.x ) < ${f(q.w / 2)} && wq.y > 0.0 && wq.y < ${f(q.l)} ) discard; }`; }).join('\n')}
#include <map_fragment>
float eV = 0.5 * eN( vWp.xz * 0.11 ) + 0.3 * eN( vWp.xz * 0.47 ) + 0.2 * eN( vWp.xz * 1.9 );
diffuseColor.rgb *= ( 1.0 + ${(0.34 * k).toFixed(3)} * ( eV - 0.5 ) ) * ( 1.0 - 0.32 * uWet );`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( clamp( roughnessFactor + 0.12 * ( eV - 0.5 ), 0.05, 1.0 ), 0.2, uWet * 0.85 );');
  };
  m.customProgramCacheKey = () => 'etWeather' + k.toFixed(2) + tag;
  return m;
}

/** Üçgen biriktirici: konum, normal, uv, köşe rengi. */
export class Soup {
  constructor(colors = false) { this.p = []; this.n = []; this.t = []; this.i = []; this.c = colors ? [] : null; }
  get tris() { return this.i.length / 3; }
  v(x, y, z, u, v, nx = 0, ny = 1, nz = 0, c = null) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.t.push(u, v); if (this.c) this.c.push(...(c || [1, 1, 1])); return this.p.length / 3 - 1; }
  /** Dörtgen: köşeler üst yüzü verilen normale bakacak sırada (a, b, c, d). */
  q(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /** Delikli çokgen (halkalar birim * 1/g), yatay yüzey. y(x, z) yükseklik, uv(x, z) -> [u, v]. */
  fill(rings, g, y, uv) {
    const R = rings.map(r => { const o = []; for (let k = 0; k < r.length; k += 2) o.push(new THREE.Vector2(r[k] / g, r[k + 1] / g)); return o; });
    const f = THREE.ShapeUtils.triangulateShape(R[0], R.slice(1)), all = R.flat(), b = this.p.length / 3;
    for (const q of all) { const [u, v] = uv(q.x, q.y); this.v(q.x, y(q.x, q.y), q.y, u, v); }
    for (const [i, j, k] of f) { const A = all[i], B = all[j], C = all[k], up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0; this.i.push(b + i, b + (up ? j : k), b + (up ? k : j)); }
  }
  /** Yerel eksende kutu. M: { x, z, rot, y? } (rot: yaw; yerel +z o yöne bakar). ts: dokunun kapladığı metre. Alt yüz yoktur (alt = true ile eklenir). */
  box(M, x0, y0, z0, x1, y1, z1, c = null, ts = 1, alt = false) {
    const C = Math.cos(M.rot || 0), S = Math.sin(M.rot || 0), my = M.y || 0, W = (x, y, z, u, v, nx, ny, nz) => this.v(M.x + x * C + z * S, my + y, M.z - x * S + z * C, u / ts, v / ts, nx * C + nz * S, ny, -nx * S + nz * C, c);
    this.q(W(x0, y1, z0, x0, z0, 0, 1, 0), W(x0, y1, z1, x0, z1, 0, 1, 0), W(x1, y1, z1, x1, z1, 0, 1, 0), W(x1, y1, z0, x1, z0, 0, 1, 0));
    this.q(W(x0, y0, z1, x0, y0, 0, 0, 1), W(x1, y0, z1, x1, y0, 0, 0, 1), W(x1, y1, z1, x1, y1, 0, 0, 1), W(x0, y1, z1, x0, y1, 0, 0, 1));
    this.q(W(x1, y0, z0, -x1, y0, 0, 0, -1), W(x0, y0, z0, -x0, y0, 0, 0, -1), W(x0, y1, z0, -x0, y1, 0, 0, -1), W(x1, y1, z0, -x1, y1, 0, 0, -1));
    this.q(W(x1, y0, z1, -z1, y0, 1, 0, 0), W(x1, y0, z0, -z0, y0, 1, 0, 0), W(x1, y1, z0, -z0, y1, 1, 0, 0), W(x1, y1, z1, -z1, y1, 1, 0, 0));
    this.q(W(x0, y0, z0, z0, y0, -1, 0, 0), W(x0, y0, z1, z1, y0, -1, 0, 0), W(x0, y1, z1, z1, y1, -1, 0, 0), W(x0, y1, z0, z0, y1, -1, 0, 0));
    if (alt) this.q(W(x0, y0, z1, x0, z1, 0, -1, 0), W(x0, y0, z0, x0, z0, 0, -1, 0), W(x1, y0, z0, x1, z0, 0, -1, 0), W(x1, y0, z1, x1, z1, 0, -1, 0));
  }
  /** Yerel eksende dörtgen: köşeler [x, y, z] önden bakınca saat yönünün tersine; uv dört köşe için. */
  face(M, pts, uv, c = null) {
    const C = Math.cos(M.rot || 0), S = Math.sin(M.rot || 0), w = pts.map(([x, y, z]) => [M.x + x * C + z * S, (M.y || 0) + y, M.z - x * S + z * C]), a = w[0], b = w[1], d = w[3];
    let nx = (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), nz = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]); const L = Math.hypot(nx, ny, nz) || 1; nx /= L; ny /= L; nz /= L;
    this.q(...w.map((q, k) => this.v(q[0], q[1], q[2], uv[k][0], uv[k][1], nx, ny, nz, c)));
  }
  geo() {
    const o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    if (this.c) o.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    o.setIndex(this.i); return o;
  }
}

/** Çokgenlerin içindeki ızgara gözlerini işaretler (çift-tek kuralı; göz merkezi). */
function rasterize(polys, g, nav) {
  const { cell, ox, oz, w, h } = nav, out = new Uint8Array(w * h);
  for (const rings of polys) {
    const rows = new Map();
    for (const r of rings) for (let k = 0, n = r.length; k < n; k += 2) {
      const ax = r[k] / g, az = r[k + 1] / g, bx = r[(k + 2) % n] / g, bz = r[(k + 3) % n] / g; if (az === bz) continue;
      const lo = Math.min(az, bz), hi = Math.max(az, bz), j0 = Math.max(0, Math.ceil((lo - oz) / cell - 0.5)), j1 = Math.min(h - 1, Math.ceil((hi - oz) / cell - 0.5) - 1);
      for (let j = j0; j <= j1; j++) { const z = oz + (j + 0.5) * cell, x = ax + (bx - ax) * (z - az) / (bz - az); let a = rows.get(j); if (!a) rows.set(j, a = []); a.push(x); }
    }
    for (const [j, xs] of rows) {
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) { const i0 = Math.max(0, Math.ceil((xs[k] - ox) / cell - 0.5)), i1 = Math.min(w - 1, Math.ceil((xs[k + 1] - ox) / cell - 0.5) - 1); for (let i = i0; i <= i1; i++) out[j * w + i] = 1; }
    }
  }
  return out;
}

export async function buildGround({ G, nav, U, quality = 'medium', wells = [] }) {
  const group = new THREE.Group(); group.name = 'etoile-zemin';
  const g = G.g, D = G.depth, [ZR, S0, S1, HW, RAMP, AX] = G.zone, ux = Math.sin(AX), uz = -Math.cos(AX), ISLE = ETOILE.island, ROT = ETOILE.arc.rot;
  const inside = (x, z) => { const s = x * ux + z * uz; return Math.max(ZR - Math.hypot(x, z), Math.min(HW - Math.abs(z * ux - x * uz), s - S0, S1 - s)); };
  const roadY = (x, z) => -D * clamp01(inside(x, z) / RAMP);
  const flat = () => 0;

  const [parke, granit, asfalt] = await Promise.all(['parke', 'granit', 'asfalt'].map(n => stoneSet(n, quality === 'low' ? 4 : 12)));
  const mats = [], mat = (set, o, k = 1, tag = '', w = null) => { const m = weather(new THREE.MeshStandardMaterial({ ...set, roughness: 1, metalness: 0, ...o }), U, k, tag, w); mats.push(m); return m; };
  const over = k => ({ polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -2 * k }), N = (a, b = a) => new THREE.Vector2(a, b);
  const info = {};
  const add = (name, soup, m, o = {}) => {
    if (!soup.i.length) return null; const mesh = new THREE.Mesh(soup.geo(), m); mesh.name = name; mesh.receiveShadow = true; mesh.castShadow = false; mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
    if (o.order) mesh.renderOrder = o.order; group.add(mesh); info[name] = soup.tris; return mesh;
  };

  // ---- taşıt yolu. Parke sıraları yola dik uzanır; kavşak halkasında sıralar halka boyunca döner
  const TS = 3.45, road = new Soup(), side = new Soup();
  for (const { a, ring, p } of G.setts) if (!ring) { const c = Math.cos(a), s = Math.sin(a); for (const r of p) road.fill(r, g, roadY, (x, z) => [(z * c - x * s) / TS, (x * c + z * s) / TS]); }
  { const r0 = ISLE.kerb - 0.1, r1 = ISLE.road + 1.2, B = 8, SEG = quality === 'low' ? 120 : 180; polarBands(road, r0, r1, B, SEG, TS, -D); }
  for (const r of G.asphalt) side.fill(r, g, roadY, (x, z) => [x / 2.4, z / 2.4]);
  { const m = mat(parke, { normalScale: N(0.9) }, 1.15); m.color.setRGB(1.12, 1.11, 1.09); add('yol', road, m); }
  { const m = mat(asfalt, { normalScale: N(0.7) }, 1.1); m.color.setRGB(0.34, 0.34, 0.345); add('yan-yol', side, m); }

  // ---- kaldırımlar
  const ca = Math.cos(AX - Math.PI / 2), sa = Math.sin(AX - Math.PI / 2), slab = new Soup(), tar = new Soup();
  for (const r of G.slab) slab.fill(r, g, () => 0.006, (x, z) => [(x * ca + z * sa) / 3.2, (z * ca - x * sa) / 3.2]);
  for (const r of G.tar) tar.fill(r, g, () => 0.006, (x, z) => [x / 2.4, z / 2.4]);
  add('kaldirim-granit', slab, mat(granit, { color: 0xfffcf4 }, 0.9));
  { const m = mat(asfalt, { normalScale: N(0.6) }, 1); m.color.setRGB(0.84, 0.83, 0.8); add('kaldirim-asfalt', tar, m); }

  // ---- bordür taşı, dikey yüzü ve oluk. Çizgiler: gidişe göre solda (-dz, dx) taşıt yolu
  const kerb = new Soup(true), TOP = [1, 1, 1], FACE = [0.8, 0.79, 0.77], GUT = [0.52, 0.51, 0.5], DIRT = [0.46, 0.45, 0.43];
  for (const f of G.kerbs) kerbLine(kerb, f, g, roadY, { TOP, FACE, GUT, DIRT });
  add('bordur', kerb, mat(granit, { color: 0xe6e2da, vertexColors: true, ...over(1) }, 0.8, 'k'));

  // ---- yaya geçitleri: 50 cm'lik beyaz şeritler, 60 cm ara (kavşakta çizgi yoktur)
  const zebra = new Soup();
  for (const [ax, az, bx, bz] of G.cross.map(c => c.map(v => v / g))) {
    const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L, hl = L > 12 ? 2 : 1.5, n = Math.max(2, Math.floor((L - 0.9 + 0.6) / 1.1)), s0 = (L - (n * 1.1 - 0.6)) / 2;
    for (let k = 0; k < n; k++) {
      const s = s0 + k * 1.1, P = (u, v) => { const x = ax + tx * u - tz * v, z = az + tz * u + tx * v; return zebra.v(x, roadY(x, z) + 0.004, z, x / 2.4, z / 2.4); };
      zebra.q(P(s, -hl), P(s, hl), P(s + 0.5, hl), P(s + 0.5, -hl));
    }
  }
  fixUp(zebra);
  { const m = mat(asfalt, { normalScale: N(0.5), ...over(3) }, 1.4, 'z'); m.color.setRGB(2.5, 2.48, 2.38); add('gecit', zebra, m, { order: 1 }); }

  // ---- ada: ortada anıt ekseninde granit levhalar; çevresinde koyu parke üstünde açık granit yıldız
  const c = Math.cos(ROT), s = Math.sin(ROT), core = new Soup(), dark = new Soup(), light = new Soup(), mid = new Soup(), y1 = 0.012;
  disc(core, 26, 72, 0.006, (x, z) => [(x * c - z * s) / 3.6, (x * s + z * c) / 3.6]);
  polarBands(dark, 26, ISLE.kerb - 0.3, 9, quality === 'low' ? 96 : 144, TS, 0.006);
  const th0 = Math.atan2(uz, ux);                                    // yıldızın bir ucu Champs-Élysées'ye bakar
  for (const [a, b] of [[25.5, 26.5], [44.3, 45.7]]) ringBand(light, a, b, 144, y1);
  for (let k = 0; k < 12; k++) {
    const th = th0 + k * Math.PI / 6;
    for (const sg of [-1, 1]) curve(light, t => { const r = 26.5 + 17.8 * t, q = th + sg * (Math.PI / 3) * (1 - Math.cos(t * Math.PI / 2)) ; return [r * Math.cos(q), r * Math.sin(q)]; }, 0.62, 22, y1);
    // dış kuşaktaki on iki uç: tabanı iç halkada, sivri ucu caddenin ekseninde
    const P = (r, q, u, v) => mid.v(r * Math.cos(q), y1, r * Math.sin(q), u, v), H = 0.205, a = P(45.7, th - H, 0, 0), b = P(45.7, th, 1.55, 0), d = P(45.7, th + H, 3.1, 0), e = P(55.7, th, 1.55, 3.1); mid.i.push(a, b, e, b, d, e);
  }
  fixUp(light); fixUp(mid);
  add('ada-levha', core, mat(granit, { color: 0xe2ded6 }, 1, 'w', wells));
  { const m = mat(parke, { normalScale: N(0.9) }, 1, 'w', wells); m.color.setRGB(0.92, 0.87, 0.8); add('ada-koyu', dark, m); }
  add('ada-uclar', mid, mat(granit, { color: 0xd9d2c4, ...over(2) }, 0.9, 'w', wells), { order: 1 });
  add('ada-yildiz', light, mat(granit, { color: 0xfff6e6, ...over(3) }, 0.8, 'w', wells), { order: 2 });

  // ---- yükseklik: taşıt yolu 14 cm aşağıda (yarım metrelik ızgara, aradeğerli)
  const cov = rasterize(G.road, g, nav), raised = [];
  const cover = (x, z) => {
    const fx = (x - nav.ox) / nav.cell - 0.5, fz = (z - nav.oz) / nav.cell - 0.5, i = Math.floor(fx), j = Math.floor(fz); if (i < 0 || j < 0 || i >= nav.w - 1 || j >= nav.h - 1) return 0;
    const k = j * nav.w + i, a = cov[k], b = cov[k + 1], e = cov[k + nav.w], f = cov[k + nav.w + 1]; if (a + b + e + f === 0) return 0;
    const u = fx - i, v = fz - j; return (a + (b - a) * u) * (1 - v) + (e + (f - e) * u) * v;
  };
  const own = new Set();
  return {
    group, info, roadY, mats, G, sets: { parke, granit, asfalt }, lawns: (G.lawn || []).map(p => { const r = p[0], o = []; for (let k = 0; k < r.length; k += 2) o.push([r[k] / g, r[k + 1] / g]); return o; }), inRoad: (x, z) => cover(x, z) > 0.5, inside,
    /** Üstüne çıkılabilen alçak basamaklar: { poly: [[x, z], ...], y }. */
    raise(poly, y) { raised.push({ poly, y }); },
    heights(hs) {
      const at = hs.at;
      hs.at = (x, z) => { let y = at(x, z); const q = cover(x, z); if (q > 0) y += roadY(x, z) * q; else if (raised.length && x * x + z * z < 1600) for (const r of raised) if (inPoly(r.poly, x, z)) y = Math.max(y, r.y); return y; };
    },
    own(roads) { for (const i of G.own) own.add(roads[i]); },
    ownRoad: r => own.has(r),
    dispose() { for (const o of group.children) o.geometry.dispose(); for (const m of mats) m.dispose(); for (const S of [parke, granit, asfalt]) for (const t of Object.values(S)) t?.dispose(); group.parent?.remove(group); },
  };
}

/** Dışbükey ya da içbükey bir çokgenin içindeki yürüme hücrelerini kapatır. poly: [[x, z], ...] (bölge koordinatı). pad: kenardan taşma payı (metre). */
export function blockPolygon(nav, poly, pad = 0) {
  const { cell, ox, oz, w, h, data } = nav; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, n = 0;
  for (const [x, z] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const i0 = Math.max(0, Math.floor((x0 - pad - ox) / cell)), i1 = Math.min(w - 1, Math.ceil((x1 + pad - ox) / cell));
  const j0 = Math.max(0, Math.floor((z0 - pad - oz) / cell)), j1 = Math.min(h - 1, Math.ceil((z1 + pad - oz) / cell));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = ox + (i + 0.5) * cell, pz = oz + (j + 0.5) * cell; let d2 = 1e9;
    if (pad > 0) for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
      const [ax, az] = poly[a], [bx, bz] = poly[b], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz, t = L ? clamp01(((px - ax) * dx + (pz - az) * dz) / L) : 0, ex = ax + dx * t - px, ez = az + dz * t - pz; d2 = Math.min(d2, ex * ex + ez * ez);
    }
    if (d2 < pad * pad || inPoly(poly, px, pz)) { data[j * w + i] = 5; n++; }
  }
  return n;
}
/** Bir çizgi boyunca hücreleri kapatır (zincir, parmaklık). */
export function blockLine(nav, ax, az, bx, bz) {
  const { cell, ox, oz, w, h, data } = nav, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.12));
  for (let k = 0; k <= n; k++) { const i = Math.floor((ax + (bx - ax) * k / n - ox) / cell), j = Math.floor((az + (bz - az) * k / n - oz) / cell); if (i >= 0 && j >= 0 && i < w && j < h) data[j * w + i] = 5; }
}

export function inPoly(p, x, z) { let r = false; for (let a = 0, b = p.length - 1; a < p.length; b = a++) if ((p[a][1] > z) !== (p[b][1] > z) && x < (p[b][0] - p[a][0]) * (z - p[a][1]) / (p[b][1] - p[a][1]) + p[a][0]) r = !r; return r; }

/** Bütün üçgenleri yukarı baktırır. */
function fixUp(s) { for (let k = 0; k < s.i.length; k += 3) { const [a, b, c] = [s.i[k] * 3, s.i[k + 1] * 3, s.i[k + 2] * 3], p = s.p; if ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]) < 0) { const t = s.i[k + 1]; s.i[k + 1] = s.i[k + 2]; s.i[k + 2] = t; } } }

/** Halka biçimli taş döşeme: her kuşak kendi çevresine göre tam sayıda doku yineler, taşlar büyümez. */
function polarBands(o, r0, r1, bands, seg, ts, y) {
  for (let b = 0; b < bands; b++) {
    const a = r0 + (r1 - r0) * b / bands, e = r0 + (r1 - r0) * (b + 1) / bands, rep = Math.max(1, Math.round(Math.PI * (a + e) / ts)), v1 = (e - a) / ts, sh = b * 0.37; let p0 = -1, p1 = -1;
    for (let k = 0; k <= seg; k++) {
      const q = k / seg * Math.PI * 2, c = Math.cos(q), s = Math.sin(q), u = k / seg * rep + sh, i = o.v(a * c, y, a * s, u, 0), j = o.v(e * c, y, e * s, u, v1);
      if (k) o.i.push(p0, i, p1, i, j, p1); p0 = i; p1 = j;
    }
  }
}
function ringBand(o, a, b, seg, y) {
  let p0 = -1, p1 = -1; const L = Math.PI * (a + b), rep = Math.round(L / 2);
  for (let k = 0; k <= seg; k++) { const q = k / seg * Math.PI * 2, c = Math.cos(q), s = Math.sin(q), i = o.v(a * c, y, a * s, k / seg * rep, 0), j = o.v(b * c, y, b * s, k / seg * rep, (b - a) / 2); if (k) o.i.push(p0, i, p1, i, j, p1); p0 = i; p1 = j; }
}
function disc(o, r, seg, y, uv) {
  const m = o.v(0, y, 0, ...uv(0, 0)); let p = -1;
  for (let k = 0; k <= seg; k++) { const q = k / seg * Math.PI * 2, x = r * Math.cos(q), z = r * Math.sin(q), i = o.v(x, y, z, ...uv(x, z)); if (k) o.i.push(m, i, p); p = i; }
}
/** Eğri boyunca şerit. f(t) -> [x, z]. */
function curve(o, f, w, seg, y) {
  let p0 = -1, p1 = -1, d = 0, px = 0, pz = 0;
  for (let k = 0; k <= seg; k++) {
    const t = k / seg, [x, z] = f(t), [ax, az] = f(Math.max(0, t - 0.01)), [bx, bz] = f(Math.min(1, t + 0.01)), L = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / L * w / 2, nz = (bx - ax) / L * w / 2;
    if (k) d += Math.hypot(x - px, z - pz); px = x; pz = z;
    const i = o.v(x - nx, y, z - nz, d / 2, 0.02), j = o.v(x + nx, y, z + nz, d / 2, 0.02 + w / 2); if (k) o.i.push(p0, i, p1, i, j, p1); p0 = i; p1 = j;
  }
}
/** Bordür: üst yüz 30 cm, pahlı kenar, dikey yüz, 40 cm oluk. */
function kerbLine(o, f, g, roadY, C) {
  const n = f.length / 2, P = Array.from({ length: n }, (_, k) => [f[2 * k] / g, f[2 * k + 1] / g]), closed = Math.hypot(P[0][0] - P[n - 1][0], P[0][1] - P[n - 1][1]) < 0.06;
  let d = 0, last = null;
  for (let k = 0; k < n; k++) {
    const [x, z] = P[k], A = P[k ? k - 1 : closed ? n - 2 : 0], B = P[k < n - 1 ? k + 1 : closed ? 1 : n - 1];
    let ax = x - A[0], az = z - A[1], bx = B[0] - x, bz = B[1] - z; const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz); if (la) { ax /= la; az /= la; } if (lb) { bx /= lb; bz /= lb; } if (!la) { ax = bx; az = bz; } if (!lb) { bx = ax; bz = az; }
    let tx = ax + bx, tz = az + bz; const lt = Math.hypot(tx, tz) || 1; tx /= lt; tz /= lt; const mi = Math.min(1.6, 1 / Math.max(0.4, tx * ax + tz * az)), nx = tz * mi, nz = -tx * mi;      // n: kaldırıma doğru
    if (k) d += la; const u = d / 5, y = roadY(x, z), q = (off, yy, v, hx, hy, c) => o.v(x + nx * off, yy, z + nz * off, u, v, -tz * hx, hy, tx * hx, c);
    const row = [q(0.31, 0.013, 0.03, 0, 1, C.TOP), q(0.025, 0.013, 0.17, 0, 1, C.TOP), q(0, -0.014, 0.18, 0.8, 0.6, C.TOP), q(0, y, 0.24, 1, 0, C.DIRT), q(0, y + 0.004, 0.42, 0, 1, C.DIRT), q(-0.4, y + 0.004, 0.6, 0, 1, C.GUT)];
    if (last) for (const [i, j] of [[0, 1], [1, 2], [2, 3], [4, 5]]) o.i.push(last[i], last[j], row[i], row[i], last[j], row[j]);
    last = row;
  }
}
