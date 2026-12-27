// Hero landmark models, built from primitives at real size.
// Metres, Y up, origin on the ground at the footprint centre, main facade towards +Z.
// Everything is procedural: three.js primitives merged per material, textures painted on canvases.
//
//   import { LANDMARK_MODELS, disposeLandmark, setLandmarkNight } from './gfx/landmarks.js';
//   const tower = LANDMARK_MODELS.eiffel();   scene.add(tower);
//
// Every model carries userData:
//   height   total height in metres
//   radius   circumscribed footprint radius (use it to clear the site of generic buildings/trees)
//   solids   [{ x, z, r }]            circles that block walking (local XZ)
//   boxes    [{ x, z, w, d, rot }]    rectangles that block walking (w along local X, d along local Z, rot about Y)
//   photo    { x, y, z }              a good point to aim a camera at
//   update   (dt, t) => void          only on animated models
// Some models add more (galeries: passage and lamps); see each builder. Options: galeries { length }, pyramid { small: false }.
// Ids: eiffel, brandenburg, pyramid, reichstagdome, manneken, galeries, equestrian, sailship.
// Materials and textures are shared through module-level caches; geometry is built fresh per call.

import * as THREE from '../three.js';
import { rng, hash, shade, mix } from '../core/util.js';

export const LANDMARK_MODELS = {};
const MODELS = LANDMARK_MODELS;

const V3 = THREE.Vector3, V2 = THREE.Vector2, M4 = THREE.Matrix4, PI = Math.PI, TAU = Math.PI * 2;
const C = { tex: {}, mat: {}, night: [], nightF: 0 };
const UP = new V3(0, 1, 0);

// ------------------------------------------------------------------ transforms & geometry helpers
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color();

/** Matrix from position, XYZ euler rotation and scale. */
function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new M4().compose(new V3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new V3(sx, sy, sz));
}
const v3 = (x, y, z) => new V3(x, y, z);

/** Give every vertex one colour (linear, for vertexColors materials). */
function paint(geo, hex) {
  _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

/** Planar UVs in metres, chosen per vertex by the dominant normal axis (for boxes and extrusions). */
function boxUV(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  let uv = geo.attributes.uv;
  if (!uv) { uv = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2); geo.setAttribute('uv', uv); }
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
    else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
  }
  return geo;
}
/** Scale native 0..1 UVs (cylinder, lathe, sphere) to metres. */
function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv; if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geo;
}

/** Concatenate geometries (already transformed) into one indexed BufferGeometry; the inputs are disposed. */
function mergeGeos(list) {
  let nv = 0, ni = 0, hasColor = false;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    nv += g.attributes.position.count;
    ni += g.index ? g.index.count : g.attributes.position.count;
    if (g.attributes.color) hasColor = true;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const col = hasColor ? new Float32Array(nv * 3).fill(1) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, c = g.attributes.color, cnt = p.count;
    for (let i = 0; i < cnt; i++) {
      const j = (vo + i) * 3;
      pos[j] = p.getX(i); pos[j + 1] = p.getY(i); pos[j + 2] = p.getZ(i);
      nor[j] = n.getX(i); nor[j + 1] = n.getY(i); nor[j + 2] = n.getZ(i);
      if (u) { uv[(vo + i) * 2] = u.getX(i); uv[(vo + i) * 2 + 1] = u.getY(i); }
      if (c && col) { col[j] = c.getX(i); col[j + 1] = c.getY(i); col[j + 2] = c.getZ(i); }
    }
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo; io += a.length; }
    else { for (let i = 0; i < cnt; i++) idx[io + i] = vo + i; io += cnt; }
    vo += cnt; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

/** Quad strip between two polylines a[i] -> b[i]. u = running length of a (or o.u[i]), v = 0 on a, o.v (default 1) on b. */
function ribbon(a, b, o = {}) {
  const n = a.length, pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), idx = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (i) run += a[i].distanceTo(a[i - 1]);
    const u = o.u ? o.u[i] : run * (o.su ?? 1);
    pos.set([a[i].x, a[i].y, a[i].z, b[i].x, b[i].y, b[i].z], i * 6);
    uv.set([u, o.v0 ?? 0, u, o.v ?? 1], i * 4);
    if (i < n - 1) { const k = i * 2; if (o.flip) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Reverse the winding of an indexed geometry (after mirroring). */
function rewind(g) {
  if (!g.index) return g;
  const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  return g;
}
/** Turn a shell inside out: winding and normals reversed. */
function flipGeo(g) {
  rewind(g); const n = g.attributes.normal;
  if (n) for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
/** Flat convex polygon; points counter-clockwise as seen from its front. UVs in metres. */
function polyGeo(pts) {
  const pos = new Float32Array(pts.length * 3), idx = [];
  pts.forEach((p, i) => pos.set([p.x, p.y, p.z], i * 3));
  for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return boxUV(g);
}

/** Collects geometry per material, then emits one mesh per material. */
class Kit {
  constructor() { this.m = new Map(); }
  add(mat, geo, xf, color) {
    if (xf) { geo.applyMatrix4(xf); if (xf.determinant() < 0) rewind(geo); }
    if (color != null) paint(geo, color);
    let a = this.m.get(mat); if (!a) this.m.set(mat, a = []);
    a.push(geo); return geo;
  }
  /** Box standing on y (centre x,z). UVs in metres. */
  box(mat, sx, sy, sz, x = 0, y = 0, z = 0, ry = 0, color) {
    return boxUV(this.add(mat, new THREE.BoxGeometry(sx, sy, sz), T(x, y + sy / 2, z, 0, ry, 0), color));
  }
  /** Cylinder standing on y. UVs in metres. */
  cyl(mat, rt, rb, h, x = 0, y = 0, z = 0, seg = 12, color, open = false) {
    const g = scaleUV(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), TAU * (rt + rb) / 2, h);
    return this.add(mat, g, T(x, y + h / 2, z), color);
  }
  sph(mat, r, x, y, z, sx = 1, sy = 1, sz = 1, ws = 12, hs = 8, color) {
    return this.add(mat, new THREE.SphereGeometry(r, ws, hs), T(x, y, z, 0, 0, 0, sx, sy, sz), color);
  }
  /** Round or square member from a (radius ra) to b (radius rb). seg 4 = square section. */
  limb(mat, a, b, ra, rb = ra, seg = 6, color, open = true) {
    const d = new V3().subVectors(b, a), len = d.length(); if (len < 1e-4) return null;
    const g = scaleUV(new THREE.CylinderGeometry(rb, ra, len, seg, 1, open), TAU * (ra + rb) / 2, len);
    if (seg === 4) g.rotateY(PI / 4);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, d.divideScalar(len));
    return this.add(mat, g, new M4().compose(new V3().addVectors(a, b).multiplyScalar(0.5), q, new V3(1, 1, 1)), color);
  }
  /** Chain of members along a polyline. */
  path(mat, pts, r, seg = 5, color) { for (let i = 1; i < pts.length; i++) this.limb(mat, pts[i - 1], pts[i], r, r, seg, color); }
  /** Surface of revolution from [[radius, y], ...]. UVs in metres. */
  lathe(mat, prof, seg = 24, x = 0, y = 0, z = 0, color) {
    const pts = prof.map(p => new V2(Math.max(p[0], 0.0001), p[1]));
    let len = 0, rmax = 0; for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
    for (const p of pts) rmax = Math.max(rmax, p.x);
    return this.add(mat, scaleUV(new THREE.LatheGeometry(pts, seg), TAU * rmax * 0.8, len), T(x, y, z), color);
  }
  /** Take over everything collected in another kit, transformed by `xf`. */
  merge(other, xf) { for (const [m, list] of other.m) for (const ge of list) this.add(m, ge, xf); other.m.clear(); return this; }
  /** Emit meshes into `group`. */
  into(group, o = {}) {
    for (const [mat, list] of this.m) {
      if (!list.length) continue;
      const mesh = new THREE.Mesh(mergeGeos(list), mat);
      mesh.castShadow = o.cast !== false && !mat.transparent;
      mesh.receiveShadow = o.receive !== false;
      group.add(mesh);
    }
    this.m.clear(); return group;
  }
}

function finish(group, data) {
  let tris = 0;
  group.traverse(o => { if (o.geometry) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); });
  group.userData = Object.assign({ solids: [], boxes: [], triangles: Math.round(tris) }, data);
  if (!group.userData.photo) group.userData.photo = { x: 0, y: (data.height || 2) * 0.55, z: 0 };
  return group;
}

// ------------------------------------------------------------------ canvas textures
function cv(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}
function mkTex(c, srgb = true, rx = 1, ry = 1) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** Per-pixel grey noise added to a canvas. */
function speckle(x, w, h, amp, seed) {
  const im = x.getImageData(0, 0, w, h), d = im.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 2 * amp; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  x.putImageData(im, 0, 0);
}
/** Soft random blotches (weathering). */
function blotch(x, w, h, n, seed, dark = 'rgba(0,0,0,0.05)', light = 'rgba(255,255,255,0.05)') {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const cx = r() * w, cy = r() * h, rad = (0.04 + r() * 0.16) * w, g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, r() < 0.6 ? dark : light); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { x.setTransform(1, 0, 0, 1, ox, oy); x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2); }
    x.setTransform(1, 0, 0, 1, 0, 0);
  }
}
/** Tangent-space normal map from a greyscale height canvas (white = high). Wraps, so tiles stay seamless. */
function normalFrom(hc, strength = 1.5) {
  const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const [c, x] = cv(w, h), im = x.createImageData(w, h), d = im.data;
  const H = (px, py) => src[(((py + h) % h) * w + ((px + w) % w)) * 4];
  for (let y = 0; y < h; y++) for (let px = 0; px < w; px++) {
    const dx = (H(px + 1, y) - H(px - 1, y)) / 255 * strength, dy = (H(px, y + 1) - H(px, y - 1)) / 255 * strength;
    const l = 1 / Math.hypot(dx, dy, 1), i = (y * w + px) * 4;
    d[i] = (-dx * l * 0.5 + 0.5) * 255; d[i + 1] = (dy * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return c;
}
const texSet = (key, make) => C.tex[key] || (C.tex[key] = make());

/** Coursed stone / brick: { map, normalMap } tiling every `tile` metres. */
function masonry(key, base, o = {}) {
  return texSet(key, () => {
    const S = o.size || 256, bw = o.bw || 64, bh = o.bh || 32, r = rng(hash(key)), tile = o.tile || 4;
    const [c, x] = cv(S, S), [hc, hx] = cv(S, S);
    x.fillStyle = o.joint || shade(base, -0.28); x.fillRect(0, 0, S, S);
    hx.fillStyle = '#5a5a5a'; hx.fillRect(0, 0, S, S);
    const j = o.jw ?? 1;
    for (let row = 0, y = 0; y < S; y += bh, row++) for (let bx = -bw; bx < S + bw; bx += bw) {
      const xx = bx + (row % 2 ? bw / 2 : 0);
      x.fillStyle = shade(base, (r() - 0.5) * (o.vary ?? 0.12)); x.fillRect(xx + j, y + j, bw - j * 2, bh - j * 2);
      const hv = 190 + Math.floor(r() * 40); hx.fillStyle = `rgb(${hv},${hv},${hv})`; hx.fillRect(xx + j + 1, y + j + 1, bw - j * 2 - 2, bh - j * 2 - 2);
    }
    blotch(x, S, S, o.blotch ?? 10, hash(key) + 7);
    speckle(x, S, S, o.grain ?? 8, hash(key) + 1); speckle(hx, S, S, 10, hash(key) + 2);
    return { map: mkTex(c, true, 1 / tile, 1 / tile), normalMap: mkTex(normalFrom(hc, o.bump ?? 1.4), false, 1 / tile, 1 / tile) };
  });
}
/** Unjointed mineral surface (concrete, granite, plaster): { map, normalMap }. */
function mineral(key, base, o = {}) {
  return texSet(key, () => {
    const S = 256, tile = o.tile || 4, [c, x] = cv(S, S), [hc, hx] = cv(S, S), r = rng(hash(key));
    x.fillStyle = base; x.fillRect(0, 0, S, S); hx.fillStyle = '#808080'; hx.fillRect(0, 0, S, S);
    blotch(x, S, S, o.blotch ?? 14, hash(key) + 3);
    if (o.streaks) for (let i = 0; i < o.streaks; i++) { const sx = r() * S; x.fillStyle = `rgba(40,36,30,${0.03 + r() * 0.06})`; x.fillRect(sx, 0, 1 + r() * 3, S); }
    if (o.lines) { x.fillStyle = 'rgba(0,0,0,0.10)'; hx.fillStyle = '#606060'; for (let y = 0; y < S; y += o.lines) { x.fillRect(0, y, S, 1); hx.fillRect(0, y, S, 2); } }
    speckle(x, S, S, o.grain ?? 10, hash(key) + 1); speckle(hx, S, S, o.rough ?? 26, hash(key) + 2);
    return { map: mkTex(c, true, 1 / tile, 1 / tile), normalMap: mkTex(normalFrom(hc, o.bump ?? 0.8), false, 1 / tile, 1 / tile) };
  });
}
/** A tiny flat-colour stripe texture: `cols` across, repeated. */
function stripes(key, cols, vertical = true) {
  return texSet(key, () => {
    const n = cols.length, [c, x] = vertical ? cv(n * 16, 4) : cv(4, n * 16);
    cols.forEach((col, i) => { x.fillStyle = col; vertical ? x.fillRect(i * 16, 0, 16, 4) : x.fillRect(0, i * 16, 4, 16); });
    return mkTex(c, true);
  });
}

// ------------------------------------------------------------------ shared materials
/** Register a material whose emissive glow follows the night factor (0 day .. 1 night). */
function glow(m, k) { C.night.push([m, k]); m.emissiveIntensity = k * C.nightF; return m; }
/** 0 = day, 1 = night: floodlighting, lit windows and lamps of every landmark built so far (and later). */
export function setLandmarkNight(f) {
  C.nightF = f;
  for (const [m, k] of C.night) m.emissiveIntensity = k * f;
}
const std = o => new THREE.MeshStandardMaterial(o);
const MAT = {
  sandstone: () => std({ ...masonry('sandstone', '#c2b189', { tile: 4 }), roughness: 0.92 }),
  limestone: () => std({ ...masonry('limestone', '#d6cdb6', { tile: 5, vary: 0.08 }), roughness: 0.9 }),
  greystone: () => std({ ...masonry('greystone', '#a9a59c', { tile: 4, vary: 0.1 }), roughness: 0.92 }),
  cream: () => std({ ...masonry('cream', '#ece2c8', { tile: 6, vary: 0.05, bw: 128, bh: 64, blotch: 6 }), roughness: 0.85 }),
  granite: () => std({ ...mineral('granite', '#8d8b87', { tile: 2, grain: 22, bump: 1.2 }), roughness: 0.8 }),
  concrete: () => std({ ...mineral('concrete', '#b4b1a8', { tile: 5, streaks: 40, lines: 64, grain: 9 }), roughness: 0.93 }),
  plaster: () => std({ ...mineral('plaster', '#e9e4d8', { tile: 4, grain: 6, bump: 0.4 }), roughness: 0.9 }),
  brick: () => std({ ...masonry('brick', '#8a5a44', { tile: 1.9, bw: 32, bh: 16, joint: '#b9ae9c', vary: 0.22, grain: 12, bump: 1.8 }), roughness: 0.9 }),
  klinker: () => std({ ...masonry('klinker', '#7d5448', { tile: 1.6, bw: 32, bh: 16, joint: '#5d524b', vary: 0.2, grain: 12, bump: 1.6 }), roughness: 0.88 }),
  sandPlain: () => std({ ...mineral('sandplain', '#c2b189', { tile: 3, grain: 7, blotch: 12, bump: 0.5 }), roughness: 0.92 }),
  sandFlute: () => std({ ...fluteTex(), roughness: 0.92 }),
  trim: () => std({ ...trimTex(), roughness: 0.92 }),
  /** clear glazing: shows the sky reflection and what is behind it */
  glass: () => std({ color: 0xc4d9e4, roughness: 0.05, metalness: 0.9, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false }),
  steelPaint: () => std({ color: 0xa4a9ae, roughness: 0.42, metalness: 0.6 }),
  domeSteel: () => glow(std({ color: 0xdfe2e4, roughness: 0.45, metalness: 0.3, side: THREE.DoubleSide, emissive: 0xbcd6ff }), 0.45),
  mirror: () => std({ color: 0xe6ecef, roughness: 0.05, metalness: 1, flatShading: true }),
  bluestone: () => std({ ...mineral('bluestone', '#737a81', { tile: 2, grain: 10, blotch: 14, streaks: 26, bump: 0.8 }), roughness: 0.8 }),
  /** fountain water and jets */
  fountain: () => std({ color: 0xb4d0d9, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.78 }),
  /** paving laid a few centimetres over the city ground: the depth offset keeps it in front of that ground at any distance */
  marble: () => std({ map: marbleTex(), roughness: 0.55, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
  iron: () => std({ color: 0x1b1d1c, roughness: 0.55, metalness: 0.6 }),
  ironGreen: () => std({ color: 0x1f3327, roughness: 0.5, metalness: 0.45 }),
  steel: () => std({ color: 0xb9bdc2, roughness: 0.32, metalness: 0.95 }),
  white: () => std({ color: 0xeeeeea, roughness: 0.6 }),
  bronze: () => std({ color: 0x5a4630, roughness: 0.42, metalness: 0.85 }),
  patina: () => std({ color: 0x6f9c8c, roughness: 0.62, metalness: 0.35 }),
  copper: () => std({ color: 0x79ab99, roughness: 0.6, metalness: 0.3 }),
  gold: () => std({ color: 0xd8a83c, roughness: 0.3, metalness: 1 }),
  glassDark: () => std({ color: 0x1d2a35, roughness: 0.08, metalness: 0.75 }),
  water: () => std({ color: 0x2f5560, roughness: 0.06, metalness: 0.5, transparent: true, opacity: 0.88 }),
  /** generic painted surface: colour comes from vertex colours */
  paint: () => std({ vertexColors: true, roughness: 0.62, metalness: 0.05 }),
  paintMetal: () => std({ vertexColors: true, roughness: 0.4, metalness: 0.6 }),
  /** small lamps and bulbs: always bright warm at night */
  bulb: () => glow(std({ color: 0xfff1cf, emissive: 0xffc56a, roughness: 0.4 }), 3.2),
  wood: () => std({ ...texSet('wood', () => {
    const S = 256, [c, x] = cv(S, S), [hc, hx] = cv(S, S), r = rng(11);
    for (let i = 0; i < 8; i++) {
      x.fillStyle = shade('#7a5a3c', (r() - 0.5) * 0.25); x.fillRect(i * 32, 0, 32, S);
      hx.fillStyle = '#c0c0c0'; hx.fillRect(i * 32 + 1, 0, 30, S); hx.fillStyle = '#404040'; hx.fillRect(i * 32, 0, 1, S);
      x.fillStyle = 'rgba(30,20,10,0.5)'; x.fillRect(i * 32, 0, 1, S);
      for (let k = 0; k < 14; k++) { x.fillStyle = `rgba(40,26,14,${0.05 + r() * 0.1})`; x.fillRect(i * 32 + 2 + r() * 28, 0, 1, S); }
    }
    speckle(x, S, S, 7, 12); speckle(hx, S, S, 14, 13);
    return { map: mkTex(c, true, 1 / 2.4, 1 / 2.4), normalMap: mkTex(normalFrom(hc, 1.2), false, 1 / 2.4, 1 / 2.4) };
  }), roughness: 0.8 }),
};
function mat(name) { return C.mat[name] || (C.mat[name] = MAT[name]()); }

/** Remove a landmark and free its geometry. Shared materials/textures stay cached for the next one. */
export function disposeLandmark(obj) {
  if (!obj) return;
  obj.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) if (m.userData && m.userData.own) { for (const k of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'alphaMap']) if (m[k]) m[k].dispose(); m.dispose(); }
    if (o.isInstancedMesh) o.dispose();
  });
  if (obj.parent) obj.parent.remove(obj);
}
/** Free every cached texture and material (call when no landmark is on screen any more). */
export function disposeLandmarkCaches() {
  for (const k in C.mat) { const m = C.mat[k]; for (const n of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'alphaMap']) if (m[n]) m[n].dispose(); m.dispose(); delete C.mat[k]; }
  for (const k in C.tex) { const t = C.tex[k]; if (t.isTexture) t.dispose(); else for (const n in t) t[n] && t[n].dispose && t[n].dispose(); delete C.tex[k]; }
  C.night.length = 0;
}

// Catmull-Rom through [[x, y], ...] sorted by x: smooth profile lookup.
function curve(pts, x) {
  const n = pts.length; if (x <= pts[0][0]) return pts[0][1]; if (x >= pts[n - 1][0]) return pts[n - 1][1];
  let i = 0; while (x > pts[i + 1][0]) i++;
  const t = (x - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
  const p0 = pts[Math.max(0, i - 1)][1], p1 = pts[i][1], p2 = pts[i + 1][1], p3 = pts[Math.min(n - 1, i + 2)][1];
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}

// ================================================================== EIFFEL TOWER (330 m)
const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));

/** X-braced iron bay with a fine diamond web; alpha-tested. Light grey, tinted by the material colour. */
function latticeTex() {
  return texSet('lattice', () => {
    const S = 512, [c, x] = cv(S, S);
    const ln = (x0, y0, x1, y1) => { x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); };
    x.strokeStyle = '#a3a3a3'; x.lineWidth = 7;
    for (let i = -S; i <= S; i += 64) { ln(i, 0, i + S, S); ln(i + S, 0, i, S); }
    x.strokeStyle = '#dadada'; x.lineWidth = 26; ln(0, 0, S, S); ln(S, 0, 0, S);
    x.strokeStyle = '#8f8f8f'; x.lineWidth = 3; ln(0, 0, S, S); ln(S, 0, 0, S);
    x.fillStyle = '#e8e8e8'; x.fillRect(0, 0, 30, S); x.fillRect(S - 30, 0, 30, S); x.fillRect(0, 0, S, 20); x.fillRect(0, S - 20, S, 20);
    x.fillStyle = '#9a9a9a'; x.fillRect(28, 0, 2, S); x.fillRect(S - 30, 0, 2, S); x.fillRect(0, 18, S, 2); x.fillRect(0, S - 20, S, 2);
    x.fillStyle = '#7c7c7c';     // rivets on the chords
    for (let i = 8; i < S; i += 24) { x.fillRect(12, i, 4, 4); x.fillRect(S - 16, i, 4, 4); x.fillRect(i, 8, 4, 4); x.fillRect(i, S - 12, 4, 4); }
    return mkTex(c, true);
  });
}
function latticeMat(key, color, glowK = 0, glowColor = 0xffa23a) {
  if (C.mat[key]) return C.mat[key];
  const map = latticeTex();
  const m = std({ map, color, alphaTest: 0.3, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.62, metalness: 0.3 });
  if (glowK) { m.emissive = new THREE.Color(glowColor); m.emissiveMap = map; glow(m, glowK); }
  return (C.mat[key] = m);
}
function eiffelMats() {
  const iron = C.mat.eiffelIron || (C.mat.eiffelIron = glow(std({ color: 0x6e5943, roughness: 0.62, metalness: 0.3, emissive: 0xff9a30 }), 0.35));
  const band = C.mat.eiffelBand || (C.mat.eiffelBand = (() => {
    const [c, x] = cv(256, 128);
    x.fillStyle = '#6a5540'; x.fillRect(0, 0, 256, 128);
    x.fillStyle = '#8b7257'; x.fillRect(0, 0, 256, 10); x.fillRect(0, 118, 256, 10); x.fillRect(0, 34, 256, 5);
    for (let i = 0; i < 4; i++) {       // arcade of the first-floor frieze
      const ax = i * 64 + 32;
      x.fillStyle = '#3b2f24'; x.beginPath(); x.moveTo(ax - 24, 118); x.lineTo(ax - 24, 72); x.arc(ax, 72, 24, PI, 0); x.lineTo(ax + 24, 118); x.fill();
      x.strokeStyle = '#96795a'; x.lineWidth = 3; x.beginPath(); x.arc(ax, 72, 24, PI, 0); x.stroke();
      x.fillStyle = '#8b7257'; x.fillRect(i * 64 - 3, 39, 6, 80);
      x.fillStyle = '#4a3b2d'; for (let k = 0; k < 6; k++) x.fillRect(i * 64 + 6 + k * 9, 14, 6, 16);   // gallery railing
    }
    const map = mkTex(c, true);
    return glow(std({ map, roughness: 0.65, metalness: 0.25, emissive: 0xffa040, emissiveMap: map }), 0.9);
  })());
  return { iron, band, lat: latticeMat('eiffelLattice', 0x957a5b, 1.0) };
}
// half-width of the outer faces by height
const EIFFEL_W = [[0, 62.5], [20, 50.6], [40, 40.4], [57.6, 33.2], [80, 26.2], [100, 21.6], [115.7, 18.8], [150, 13.4], [200, 8.6], [250, 5.8], [276, 5.0], [300, 4.3]];

/** Four vertical band faces around a rectangle (outward facing); `tile` metres per texture repeat, v = 0..1 over the height. */
function bandRing(k, m, hx, hz, y0, y1, tile, cx = 0, cz = 0, inward = false, v0 = 0, v1 = 1) {
  const c = [[-hx, hz], [hx, hz], [hx, -hz], [-hx, -hz]];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / tile));
    const p = [v3(cx + a[0], y0, cz + a[1]), v3(cx + b[0], y0, cz + b[1])], q2 = [v3(cx + a[0], y1, cz + a[1]), v3(cx + b[0], y1, cz + b[1])];
    k.add(m, ribbon(p, q2, { u: [0, n], flip: !inward, v0, v: v1 }));
  }
}
/** Horizontal rectangle at height y, facing up or down; UV = (x, z) / cell. */
function flat(k, m, x0, x1, z0, z1, y, cell = 1, up = true) {
  if (x0 > x1) [x0, x1] = [x1, x0];
  if (z0 > z1) [z0, z1] = [z1, z0];
  const a = [v3(x0, y, z0), v3(x1, y, z0)], b = [v3(x0, y, z1), v3(x1, y, z1)];
  const g = ribbon(a, b, { u: [x0 / cell, x1 / cell], v0: z0 / cell, v: z1 / cell, flip: !up });
  return k.add(m, g);
}

MODELS.eiffel = function () {
  const g = new THREE.Group(), k = new Kit(), { iron, band, lat } = eiffelMats(), stone = mat('greystone');
  const W = h => curve(EIFFEL_W, h);
  const L = h => h <= 57.6 ? lerp(16, 11.5, h / 57.6) : lerp(11.5, 8, (h - 57.6) / 58.1);
  // ---- four legs up to the second floor
  const hs = [0, 8, 16, 24, 32, 39, 46, 52, 57.6, 63.5, 69.5, 75, 80.5, 86, 91, 96, 101, 106, 111, 115.7];
  const us = hs.map((_, i) => i);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cor = [[], [], [], []];
    for (const h of hs) {
      const w = W(h), l = L(h);
      cor[0].push(v3(sx * w, h, sz * w)); cor[1].push(v3(sx * (w - l), h, sz * w));
      cor[2].push(v3(sx * (w - l), h, sz * (w - l))); cor[3].push(v3(sx * w, h, sz * (w - l)));
    }
    for (let f = 0; f < 4; f++) k.add(lat, ribbon(cor[f], cor[(f + 1) % 4], { u: us, v: 2 }));
    for (let f = 0; f < 4; f++) for (let i = 1; i < hs.length; i++) k.limb(iron, cor[f][i - 1], cor[f][i], lerp(0.62, 0.42, hs[i] / 116), lerp(0.62, 0.42, hs[i] / 116), 4);
    // horizontal frames tying each leg together every second bay
    for (let i = 2; i < hs.length - 1; i += 2) {
      for (let f = 0; f < 4; f++) k.limb(iron, cor[f][i], cor[(f + 1) % 4][i], 0.3, 0.3, 4);
      k.limb(iron, cor[0][i], cor[2][i], 0.2, 0.2, 4); k.limb(iron, cor[1][i], cor[3][i], 0.2, 0.2, 4);   // cross-bracing inside the leg, seen from below
    }
    for (let i = 0; i + 2 < hs.length; i += 2) for (let f = 0; f < 4; f++) {             // the big X of every panel
      const r = lerp(0.36, 0.22, hs[i] / 116), j = (f + 1) % 4;
      k.limb(iron, cor[f][i], cor[j][i + 2], r, r, 4); k.limb(iron, cor[j][i], cor[f][i + 2], r, r, 4);
    }
    // masonry foot
    k.box(stone, 18, 2.6, 18, sx * 54.3, 0, sz * 54.3);
    k.box(stone, 20, 0.6, 20, sx * 54.3, 0, sz * 54.3);
  }
  // ---- shaft above the second floor
  const hu = [115.7]; while (hu[hu.length - 1] < 270) hu.push(Math.min(276, hu[hu.length - 1] + Math.max(4.6, W(hu[hu.length - 1]) * 0.85)));
  if (hu[hu.length - 1] < 276) hu.push(276);
  const uu = hu.map((_, i) => i);
  const ring = h => { const w = W(h); return [v3(-w, h, w), v3(w, h, w), v3(w, h, -w), v3(-w, h, -w)]; };
  const rings = hu.map(ring);
  for (let f = 0; f < 4; f++) {
    k.add(lat, ribbon(rings.map(r => r[f]), rings.map(r => r[(f + 1) % 4]), { u: uu, v: 2 }));
    for (let i = 1; i < hu.length; i++) { const r = lerp(0.6, 0.3, (hu[i] - 116) / 160); k.limb(iron, rings[i - 1][f], rings[i][f], r, r, 4); }
  }
  for (let i = 1; i < hu.length - 1; i += 2) {                                           // frames and diagonals inside the shaft
    for (let f = 0; f < 4; f++) k.limb(iron, rings[i][f], rings[i][(f + 1) % 4], 0.2, 0.2, 4);
    k.limb(iron, rings[i][0], rings[i][2], 0.16, 0.16, 4); k.limb(iron, rings[i][1], rings[i][3], 0.16, 0.16, 4);
  }
  for (let i = 0; i + 2 < hu.length; i += 2) for (let f = 0; f < 4; f++) {
    const r = lerp(0.3, 0.14, (hu[i] - 116) / 160), j = (f + 1) % 4;
    k.limb(iron, rings[i][f], rings[i + 2][j], r, r, 4); k.limb(iron, rings[i][j], rings[i + 2][f], r, r, 4);
  }
  // ---- platforms: band faces, latticed underside, solid deck
  const deck = (y0, y1, ho, hi, tile) => {
    bandRing(k, band, ho, ho, y0, y1, tile);
    if (hi) {
      bandRing(k, band, hi, hi, y0, y1, tile, 0, 0, true);
      for (const s of [-1, 1]) {
        flat(k, lat, -ho, ho, s * hi, s * ho, y0, 7, false); flat(k, lat, s * hi, s * ho, -hi, hi, y0, 7, false);
        flat(k, iron, -ho, ho, s * hi, s * ho, y1, 1, false); flat(k, iron, s * hi, s * ho, -hi, hi, y1, 1, false);
      }
    } else { flat(k, lat, -ho, ho, -ho, ho, y0, 5, false); flat(k, iron, -ho, ho, -ho, ho, y1, 1, false); }
  };
  deck(53.2, 57.8, 35.6, 13, 5.9);
  for (const o of [16.5, 22.5, 28.5, 34.5]) for (const s of [-1, 1]) {          // girders under the first floor
    k.box(iron, 71.2, 1.3, 0.6, 0, 52.4, s * o); k.box(iron, 0.6, 1.3, 71.2, s * o, 52.4, 0);
  }
  for (const s of [-1, 1]) { k.box(iron, 30, 3.6, 7, 0, 57.8, s * 27); k.box(iron, 7, 3.6, 30, s * 27, 57.8, 0); }   // first-floor pavilions
  deck(113.0, 117.4, 21.0, 0, 5.25);
  for (const o of [6.5, 13.5]) for (const s of [-1, 1]) { k.box(iron, 42, 1.1, 0.5, 0, 112.2, s * o); k.box(iron, 0.5, 1.1, 42, s * o, 112.2, 0); }   // girders under the second floor
  deck(194.8, 196.4, W(196) + 1.6, 0, 5.2);                                              // intermediate platform
  bandRing(k, band, 15.5, 15.5, 117.4, 121.0, 5.2); flat(k, iron, -15.5, 15.5, -15.5, 15.5, 121.0, 1, true);
  deck(273.6, 276.6, 9.3, 0, 4.65);
  bandRing(k, band, 7.6, 7.6, 276.6, 280.6, 3.8); flat(k, iron, -7.6, 7.6, -7.6, 7.6, 280.6, 1, true);
  bandRing(k, band, 5.6, 5.6, 280.6, 282.6, 3.7); flat(k, iron, -5.6, 5.6, -5.6, 5.6, 282.6, 1, true);
  k.add(iron, new THREE.CylinderGeometry(3.2, 4.6, 9.5, 4, 1), T(0, 287.3, 0, 0, PI / 4, 0));       // campanile
  k.sph(iron, 2.6, 0, 292, 0, 1, 0.8, 1, 12, 6);
  k.cyl(iron, 1.0, 1.3, 4, 0, 293.5, 0, 8);
  k.cyl(iron, 0.45, 0.9, 16, 0, 297.5, 0, 8); k.cyl(iron, 0.1, 0.45, 16.5, 0, 313.5, 0, 6);
  for (const y of [300, 304.5, 309]) k.cyl(iron, 1.7, 1.7, 0.5, 0, y, 0, 10);
  // ---- the four great arches and the web above them
  const inner = h => W(h) - L(h);
  const edgeH = xx => { let a = 15, b = 53.2; for (let i = 0; i < 22; i++) { const m2 = (a + b) / 2; if (inner(m2) > xx) a = m2; else b = m2; } return (a + b) / 2; };
  const N = 30, h0 = 15, R = inner(h0), rise = 31, depth = 4.2;
  for (let s = 0; s < 4; s++) {
    const rot = new M4().makeRotationY(s * PI / 2), out = [], inn = [], top = [], uvU = [];
    for (let i = 0; i <= N; i++) {
      const th = PI * i / N, cx = -Math.cos(th), sy = Math.sin(th);
      const ho = h0 + rise * sy, hi = h0 + (rise - depth) * sy, xo = cx * R, xi = cx * (R - depth * 0.9);
      out.push(v3(xo, ho, W(ho) - 0.7)); inn.push(v3(xi, hi, W(hi) - 0.7));
      const ht = Math.abs(xo) > inner(53.2) ? Math.max(ho, edgeH(Math.abs(xo))) : 53.2;
      top.push(v3(xo, ht, W(ht) - 0.7)); uvU.push(i);
    }
    const arch = ribbon(inn, out, { u: uvU }), web = ribbon(out, top, { u: uvU });
    const wu = web.attributes.uv, wp = web.attributes.position;
    for (let i = 0; i < wu.count; i++) wu.setXY(i, wp.getX(i) / 7.6, wp.getY(i) / 7.6);
    k.add(lat, arch, rot); k.add(lat, web, rot);
    const k2 = new Kit(); k2.path(iron, out, 0.5, 4); k2.path(iron, inn, 0.45, 4);
    for (const [m2, list] of k2.m) for (const ge of list) k.add(m2, ge, rot);
  }
  k.into(g);
  const sol = []; for (const sx of [-1, 1]) for (const sz of [-1, 1]) sol.push({ x: sx * 54.3, z: sz * 54.3, r: 11.5 });
  return finish(g, { height: 330, radius: 89, solids: sol, photo: { x: 0, y: 150, z: 0 } });
};

// ================================================================== CLASSICAL PARTS (columns, friezes, horses)
/** Sandstone with vertical flutes (four per repeat) and a drum joint: { map, normalMap }. */
function fluteTex() {
  return texSet('flute', () => {
    const S = 256, [c, x] = cv(S, S), [hc, hx] = cv(S, S);
    x.fillStyle = '#c2b189'; x.fillRect(0, 0, S, S);
    for (let px = 0; px < S; px++) {
      const t = (px % 64) / 64, hgt = 1 - Math.sin(PI * t), v = Math.round(50 + 200 * hgt);     // arris high, channel low
      hx.fillStyle = `rgb(${v},${v},${v})`; hx.fillRect(px, 0, 1, S);
      x.fillStyle = `rgba(74,58,36,${(0.13 * (1 - hgt)).toFixed(3)})`; x.fillRect(px, 0, 1, S);
    }
    x.fillStyle = 'rgba(60,46,28,0.4)'; x.fillRect(0, 0, S, 2); hx.fillStyle = '#202020'; hx.fillRect(0, 0, S, 2);
    blotch(x, S, S, 10, 91); speckle(x, S, S, 7, 92);
    return { map: mkTex(c, true), normalMap: mkTex(normalFrom(hc, 9), false) };
  });
}
/** Atlas for classical trim. Upper half: Doric frieze (four triglyph + metope units). Lower half: a figure relief between two fillets. */
function trimTex() {
  return texSet('trim', () => {
    const S = 512, [c, x] = cv(S, S), [hc, hx] = cv(S, S), r = rng(77);
    x.fillStyle = '#c0af87'; x.fillRect(0, 0, S, S); hx.fillStyle = '#909090'; hx.fillRect(0, 0, S, S);
    for (let i = 0; i < 4; i++) {
      const x0 = i * 128;
      hx.fillStyle = '#585858'; hx.fillRect(x0 + 48, 26, 80, 204);                        // sunk metope
      x.fillStyle = 'rgba(70,54,32,0.20)'; x.fillRect(x0 + 48, 26, 80, 204);
      const mx = x0 + 88, my = 128;                                                       // a figure group in the metope
      for (const [dx, dy, rx, ry] of [[-14, 24, 15, 44], [14, 10, 14, 50], [-14, -36, 10, 11], [15, -52, 10, 11], [0, 60, 30, 12]]) {
        hx.fillStyle = '#b4b4b4'; hx.beginPath(); hx.ellipse(mx + dx, my + dy, rx, ry, 0, 0, TAU); hx.fill();
        x.fillStyle = 'rgba(255,246,225,0.10)'; x.beginPath(); x.ellipse(mx + dx, my + dy, rx, ry, 0, 0, TAU); x.fill();
      }
      for (let b = 0; b < 3; b++) { hx.fillStyle = '#d6d6d6'; hx.fillRect(x0 + 2 + b * 15, 26, 11, 204); x.fillStyle = 'rgba(255,248,228,0.10)'; x.fillRect(x0 + 2 + b * 15, 26, 11, 204); }
      for (let b = 0; b < 2; b++) { hx.fillStyle = '#404040'; hx.fillRect(x0 + 13 + b * 15, 34, 4, 196); x.fillStyle = 'rgba(48,36,20,0.42)'; x.fillRect(x0 + 13 + b * 15, 34, 4, 196); }
    }
    hx.fillStyle = '#e0e0e0'; hx.fillRect(0, 0, S, 24); hx.fillRect(0, 232, S, 24);       // fillets above and below the frieze
    x.fillStyle = 'rgba(52,40,24,0.30)'; x.fillRect(0, 24, S, 3); x.fillRect(0, 230, S, 3);
    // relief panel
    hx.fillStyle = '#e0e0e0'; hx.fillRect(0, 256, S, 26); hx.fillRect(0, 486, S, 26);
    hx.fillStyle = '#5a5a5a'; hx.fillRect(0, 282, S, 204);
    x.fillStyle = 'rgba(70,54,32,0.18)'; x.fillRect(0, 282, S, 204);
    x.fillStyle = 'rgba(52,40,24,0.30)'; x.fillRect(0, 280, S, 3); x.fillRect(0, 484, S, 3);
    const fig = (fx, s) => {
      const parts = [[0, 394 + r() * 6, 15 * s, 70 * s], [(r() - 0.5) * 8, 312 + r() * 8, 11 * s, 12 * s], [(r() < 0.5 ? -1 : 1) * 20 * s, 372, 6, 30], [0, 462, 20 * s, 18]];
      for (const [dx, py, rx, ry] of parts) for (const ox of [-S, 0, S]) {
        hx.fillStyle = '#bcbcbc'; hx.beginPath(); hx.ellipse(fx + dx + ox, py, rx, ry, 0, 0, TAU); hx.fill();
        x.fillStyle = 'rgba(255,246,225,0.11)'; x.beginPath(); x.ellipse(fx + dx + ox, py, rx, ry, 0, 0, TAU); x.fill();
      }
    };
    for (let i = 0; i < 13; i++) fig((i + 0.5) * S / 13 + (r() - 0.5) * 12, 0.85 + r() * 0.3);
    blotch(x, S, S, 14, 78); speckle(x, S, S, 7, 79); speckle(hx, S, S, 8, 80);
    return { map: mkTex(c, true), normalMap: mkTex(normalFrom(hc, 2.4), false) };
  });
}

/**
 * Classical column standing on (x, y0, z): square plinth, moulded base, fluted shaft with entasis, echinus and abacus.
 * h = total height, r = shaft radius at the foot. `stone` takes the mouldings, `fluted` the shaft (u counts flutes / 4, v in metres / 2).
 */
function column(k, stone, fluted, x, y0, z, h, r, seg = 16, flutes = 24) {
  const pl = r * 0.36, ab = r * 0.36, yb = pl + r * 0.5, yt = h - ab - r * 0.55, sh = yt - yb;
  k.box(stone, r * 2.5, pl, r * 2.5, x, y0, z);
  k.lathe(stone, [[r * 1.22, pl], [r * 1.25, pl + r * 0.16], [r * 1.07, pl + r * 0.34], [r, yb]], seg, x, y0, z);
  const g = new THREE.LatheGeometry([[r, yb], [r * 0.985, yb + sh * 0.3], [r * 0.93, yb + sh * 0.65], [r * 0.83, yt]].map(p => new V2(p[0], p[1])), seg);
  const uv = g.attributes.uv, p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * flutes / 4, p.getY(i) / 2);
  k.add(fluted, g, T(x, y0, z));
  k.lathe(stone, [[r * 0.83, yt], [r * 0.87, yt + r * 0.08], [r * 1.14, yt + r * 0.45], [r * 1.18, yt + r * 0.55]], seg, x, y0, z);
  k.box(stone, r * 2.5, ab, r * 2.5, x, y0 + h - ab, z);
}

/** Stylised horse, life size (withers 1.6 m), facing +Z, hooves on y = 0. `lift`: -1 / 1 raises the left / right foreleg. */
function horse(k, m, xf, lift = 0) {
  const q = new Kit();
  q.sph(m, 1, 0, 1.27, 0, 0.3, 0.34, 0.66, 8, 6);
  q.sph(m, 1, 0, 1.33, 0.52, 0.29, 0.38, 0.32, 8, 6);
  q.sph(m, 1, 0, 1.33, -0.52, 0.31, 0.37, 0.36, 8, 6);
  q.limb(m, v3(0, 1.4, 0.6), v3(0, 2.1, 0.98), 0.26, 0.13, 6);                              // neck
  q.limb(m, v3(0, 2.22, 0.9), v3(0, 1.78, 1.38), 0.15, 0.075, 6, undefined, false);         // head
  for (const s of [-1, 1]) {
    q.add(m, new THREE.ConeGeometry(0.045, 0.16, 4), T(s * 0.08, 2.33, 0.9));               // ear
    const up = lift === s, x = s * 0.17, xh = s * 0.19;
    const sh = v3(x, 1.15, 0.55), kn = up ? v3(x, 0.98, 1.02) : v3(x, 0.62, 0.6), hf = up ? v3(x, 0.52, 0.84) : v3(x, 0.04, 0.58);
    q.limb(m, sh, kn, 0.11, 0.07, 5); q.limb(m, kn, hf, 0.066, 0.056, 5, undefined, false);
    const hk = v3(xh, 0.64, -0.76);
    q.limb(m, v3(xh, 1.2, -0.55), hk, 0.14, 0.075, 5); q.limb(m, hk, v3(xh, 0.04, -0.62), 0.066, 0.056, 5, undefined, false);
  }
  q.limb(m, v3(0, 1.55, -0.84), v3(0, 0.78, -1.12), 0.1, 0.04, 5);                          // tail
  k.merge(q, xf);
}

// ================================================================== BRANDENBURG GATE (26 m high, 65.5 m wide, 11 m deep)
/** Chariot with four horses and a winged figure holding a staff with wreath, cross and eagle. Stands on y = 0, faces +Z, 5.1 m high. */
function quadriga(k, m, xf) {
  const q = new Kit(), cz = -1.9, fy = 1.22;
  [-2.1, -0.7, 0.7, 2.1].forEach((x, i) => horse(q, m, T(x, 0, 1.75, 0, 0, 0, 1.35, 1.35, 1.35), i % 2 ? 1 : -1));
  const shell = () => new THREE.CylinderGeometry(1.1, 0.94, 1.3, 10, 1, true, -PI / 2, PI);
  q.add(m, shell(), T(0, 1.83, cz)); q.add(m, flipGeo(shell()), T(0, 1.83, cz));          // chariot front, seen from both sides
  q.cyl(m, 0.97, 0.97, 0.12, 0, 1.1, cz, 10);
  for (const s of [-1, 1]) q.add(m, new THREE.CylinderGeometry(1.05, 1.05, 0.14, 14), T(s * 1.25, 1.05, cz - 0.05, 0, 0, PI / 2));
  q.limb(m, v3(-1.28, 1.05, cz - 0.05), v3(1.28, 1.05, cz - 0.05), 0.07, 0.07, 5);
  q.limb(m, v3(0, 1.2, cz + 0.9), v3(0, 1.72, 2.4), 0.07, 0.06, 5);                        // pole
  q.limb(m, v3(-2.4, 1.8, 2.45), v3(2.4, 1.8, 2.45), 0.06, 0.06, 5);                       // yoke
  q.cyl(m, 0.26, 0.56, 1.85, 0, fy, cz, 8);                                                // robe
  q.limb(m, v3(0, fy + 1.75, cz), v3(0, fy + 2.6, cz), 0.33, 0.26, 8, undefined, false);   // torso
  q.sph(m, 0.22, 0, fy + 2.92, cz + 0.02, 1, 1.1, 1, 8, 6);
  q.limb(m, v3(0.3, fy + 2.48, cz), v3(0.74, fy + 2.42, cz + 0.38), 0.1, 0.075, 5);        // right arm to the staff
  q.limb(m, v3(-0.3, fy + 2.48, cz), v3(-0.46, fy + 1.95, cz + 0.62), 0.1, 0.075, 5);      // left arm with the reins
  for (const s of [-1, 1]) q.add(m, new THREE.SphereGeometry(1, 8, 6), T(s * 0.64, fy + 2.55, cz - 0.4, 0, 0, -s * 0.5, 0.1, 0.9, 0.42));   // wings
  const sx = 0.76, sz = cz + 0.4;
  q.limb(m, v3(sx, fy, sz), v3(sx, 4.2, sz), 0.05, 0.05, 5);                               // staff
  q.add(m, new THREE.TorusGeometry(0.33, 0.07, 5, 12), T(sx, 4.52, sz));                   // oak wreath
  q.box(m, 0.46, 0.14, 0.07, sx, 4.45, sz); q.box(m, 0.14, 0.46, 0.07, sx, 4.29, sz);      // iron cross
  q.sph(m, 0.12, sx, 4.97, sz, 1, 1.05, 1.3, 6, 4);                                        // eagle
  for (const s of [-1, 1]) q.limb(m, v3(sx, 4.96, sz), v3(sx + s * 0.48, 5.08, sz), 0.09, 0.03, 4);
  k.merge(q, xf);
}

MODELS.brandenburg = function () {
  const g = new THREE.Group(), k = new Kit();
  const wall = mat('sandstone'), stone = mat('sandPlain'), flu = mat('sandFlute'), trim = mat('trim'), bronze = mat('patina'), dark = mat('glassDark');
  const rows = [-14.8, -9.25, -3.7, 3.7, 9.25, 14.8], boxes = [], solids = [];
  // ---- six rows (column, partition wall, column): passages of 3.8 m, the middle one 5.65 m
  for (const x of rows) {
    for (const s of [-1, 1]) column(k, stone, flu, x, 0, s * 4.6, 13.5, 0.875, 16, 24);
    k.box(wall, 1.5, 13.5, 7.1, x, 0, 0);
    k.box(stone, 1.72, 0.55, 7.3, x, 0, 0);
    k.box(stone, 1.7, 0.4, 7.3, x, 12.7, 0);
    boxes.push({ x, z: 0, w: 2.2, d: 11.4, rot: 0 });
  }
  // ---- entablature: architrave (its underside is the ceiling of the passages), triglyph frieze, cornice
  k.box(stone, 31.7, 1.1, 11.2, 0, 13.5, 0);
  bandRing(k, trim, 15.8, 5.55, 14.6, 15.9, 6.24, 0, 0, false, 0.5, 1);
  k.box(stone, 32.3, 0.25, 11.8, 0, 15.9, 0);
  k.box(stone, 33.0, 0.5, 12.5, 0, 16.15, 0);
  // ---- attic, stepped up to the block with the relief
  k.box(wall, 31.2, 1.4, 10.7, 0, 16.65, 0);
  k.box(stone, 31.6, 0.2, 11.1, 0, 18.05, 0);
  k.box(stone, 16.4, 2.2, 9.2, 0, 18.25, 0);
  bandRing(k, trim, 8.22, 4.62, 18.25, 20.45, 8.2, 0, 0, false, 0, 0.5);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) k.box(stone, 1.0, 2.2 - (i + 1) * 0.44, 9.2, s * (8.7 + i), 18.25, 0);
  k.box(stone, 16.8, 0.25, 9.6, 0, 20.45, 0);
  k.box(stone, 8.6, 0.2, 7.8, 0, 20.7, 0.2);
  quadriga(k, bronze, T(0, 20.9, 0.2));
  // ---- the two pavilions: a closed house behind a porch of Doric columns under a pediment
  for (const s of [-1, 1]) {
    const xc = s * 24.55, zc = 2.5;
    k.box(stone, 16.2, 0.06, 16.6, xc, 0, zc);
    k.box(wall, 14.6, 7.1, 9.5, xc, 0, -0.75);
    k.box(stone, 14.8, 0.5, 9.7, xc, 0, -0.75);
    k.box(wall, 1.8, 7.9, 8.0, s * 16.4, 0, -1.0);                                         // link to the gate
    boxes.push({ x: xc, z: -0.75, w: 14.6, d: 9.5, rot: 0 }, { x: s * 16.4, z: -1.0, w: 1.8, d: 8, rot: 0 });
    const cols = [[xc - 6.9, 6.95], [xc + 6.9, 6.95]];
    for (let i = 0; i < 6; i++) cols.push([xc + (i - 2.5) * 2.76, 9.9]);
    for (const [cx, cz] of cols) { column(k, stone, flu, cx, 0.06, cz, 7.04, 0.48, 10, 20); solids.push({ x: cx, z: cz, r: 0.62 }); }
    k.box(stone, 14.9, 0.65, 16.0, xc, 7.1, zc);
    bandRing(k, trim, 7.42, 7.98, 7.75, 8.55, 3.84, xc, zc, false, 0.5, 1);
    k.box(stone, 15.9, 0.3, 17.0, xc, 8.55, zc);
    for (const f of [1, -1]) {                                                            // gables with raking cornices
      const z = zc + f * 8.3;
      k.add(stone, polyGeo([v3(xc - f * 7.7, 8.85, z), v3(xc + f * 7.7, 8.85, z), v3(xc, 11.05, z)]));
      for (const t of [-1, 1]) k.limb(stone, v3(xc + t * 8.0, 8.9, z + f * 0.1), v3(xc, 11.22, z + f * 0.1), 0.2, 0.2, 4);
    }
    for (const t of [-1, 1]) {                                                            // roof slopes
      const a = [v3(xc + t * 8.05, 8.86, zc - 8.5), v3(xc + t * 8.05, 8.86, zc + 8.5)], b = [v3(xc, 11.2, zc - 8.5), v3(xc, 11.2, zc + 8.5)];
      k.add(bronze, ribbon(a, b, { flip: t < 0 }));
    }
    k.box(dark, 1.7, 3.3, 0.08, xc, 0.5, 4.0);                                             // door and windows in the porch
    for (const t of [-1, 1]) k.box(dark, 1.1, 2.0, 0.08, xc + t * 3.7, 2.0, 4.0);
    for (const z of [-3.6, -0.75, 2.1]) k.box(dark, 0.08, 2.0, 1.1, xc + s * 7.3, 2.0, z);
  }
  k.into(g);
  return finish(g, { height: 26, radius: 35, boxes, solids, photo: { x: 0, y: 14, z: 0 } });
};

// ================================================================== LOUVRE PYRAMID (21.6 m high, 35.4 m base)
/** One glazed pyramid on a square of half-width `half` at height y0: diagrid of `n` modules per side, edges, glass. */
function glassPyramid(k, glass, steel, cx, cz, half, h, n, y0, rm) {
  const P = v3(cx, y0 + h, cz), cor = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(c => v3(cx + c[0] * half, y0, cz + c[1] * half)), pos = [];
  for (let f = 0; f < 4; f++) {
    const A = cor[f], B = cor[(f + 1) % 4];
    pos.push(A.x, A.y, A.z, B.x, B.y, B.z, P.x, P.y, P.z);
    for (let i = 1; i < n; i++) {
      const t = i / n, D = A.clone().lerp(B, t);
      k.limb(steel, D, B.clone().lerp(P, 1 - t), rm, rm, 4);          // parallel to the left edge
      k.limb(steel, D, A.clone().lerp(P, t), rm, rm, 4);              // parallel to the right edge
    }
    k.limb(steel, A, P, rm * 1.8, rm * 1.8, 4); k.limb(steel, A, B, rm * 1.8, rm * 1.8, 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  k.add(glass, g);
}
/** opts.small === false: only the big pyramid (when the map already supplies the three small ones). */
MODELS.pyramid = function (opts = {}) {
  const g = new THREE.Group(), k = new Kit(), glass = mat('glass'), steel = mat('steelPaint'), base = mat('granite'), dark = mat('glassDark');
  const A = 17.7, H = 21.6, boxes = [{ x: 0, z: 0, w: 35.4, d: 35.4, rot: 0 }];
  k.box(base, A * 2 + 0.5, 0.25, A * 2 + 0.5, 0, 0, 0);
  glassPyramid(k, glass, steel, 0, 0, A, H - 0.25, 18, 0.25, 0.07);
  // entrance on the +Z face: a steel portal three modules wide with dark glass doors
  const ph = 3.0, pw = 5.9, zf = A * (1 - (ph - 0.25) / (H - 0.25));
  k.box(steel, pw + 0.3, 0.22, A + 0.5 - zf, 0, ph, (A + 0.5 + zf) / 2);
  for (const s of [-1, 1]) k.box(steel, 0.16, ph, A + 0.5 - zf, s * (pw / 2 + 0.07), 0, (A + 0.5 + zf) / 2);
  k.box(dark, pw, ph - 0.05, 0.08, 0, 0, A + 0.42);
  for (const s of [-1, 0, 1]) k.box(steel, 0.09, ph, 0.12, s * pw / 6 * 1.0, 0, A + 0.44);
  // three small pyramids, 5 m high, 30 m out (north, east, west)
  const small = opts.small !== false;
  for (const [x, z] of small ? [[0, -30], [30, 0], [-30, 0]] : []) {
    k.box(base, 8.4, 0.2, 8.4, x, 0, z);
    glassPyramid(k, glass, steel, x, z, 4, 4.8, 4, 0.2, 0.06);
    boxes.push({ x, z, w: 8, d: 8, rot: 0 });
  }
  k.into(g);
  return finish(g, { height: H, radius: small ? 36 : 26, boxes, photo: { x: 0, y: 9, z: 0 } });
};

// ================================================================== REICHSTAG DOME (38 m across, 23.5 m high)
MODELS.reichstagdome = function () {
  const g = new THREE.Group(), k = new Kit(), steel = mat('domeSteel'), glass = mat('glass'), mirror = mat('mirror');
  const R = 18.75, H = 23.5, HC = 23.93, SEG = 24;
  const rAt = y => R * Math.sqrt(Math.max(0, 1 - (y / HC) ** 2));
  // 19 levels at equal steps along the shell (an ellipse cut open at the crown): the 17 rings sit on the inner ones
  const fine = []; let len = 0;
  for (let i = 0; i <= 400; i++) {
    const th = i / 400 * Math.asin(H / HC), p = [R * Math.cos(th), HC * Math.sin(th), 0];
    if (i) len += Math.hypot(p[0] - fine[i - 1][0], p[1] - fine[i - 1][1]);
    p[2] = len; fine.push(p);
  }
  const lev = [];
  for (let j = 0, i = 0; j <= 18; j++) { while (i < 400 && fine[i][2] < len * j / 18) i++; lev.push(fine[i]); }
  const at = (p, a, dr = 0, dy = 0) => v3((p[0] + dr) * Math.sin(a), p[1] + dy, (p[0] + dr) * Math.cos(a));
  k.add(glass, new THREE.LatheGeometry(lev.map(p => new V2(p[0], p[1])), SEG));
  for (let i = 0; i < SEG; i++) {                                                          // ribs
    const a = i * TAU / SEG;
    for (let j = 2; j <= 18; j += 2) k.limb(steel, at(lev[j - 2], a), at(lev[j], a), lerp(0.27, 0.11, (j - 2) / 16), lerp(0.27, 0.11, j / 16), 4);
  }
  for (let j = 1; j <= 17; j++) {                                                          // rings: bands lying on the shell, just outside the glass
    const p = lev[j], q = lev[j + 1], d = Math.hypot(q[0] - p[0], q[1] - p[1]), tx = (q[0] - p[0]) / d, ty = (q[1] - p[1]) / d, lo = [], hi = [];
    for (let i = 0; i <= SEG; i++) { const a = i * TAU / SEG; lo.push(at(p, a, ty * 0.06, -tx * 0.06)); hi.push(at(p, a, ty * 0.06 + tx * 0.3, -tx * 0.06 + ty * 0.3)); }
    k.add(steel, ribbon(lo, hi));
  }
  k.lathe(steel, [[R + 0.25, 0], [R + 0.25, 0.9], [R - 0.5, 0.9]], SEG);                    // base ring beam
  k.lathe(steel, [[3.5, H - 0.4], [3.95, H - 0.22], [3.4, H]], SEG);                        // crown ring
  k.add(steel, new THREE.CircleGeometry(R, SEG), T(0, 0.04, 0, -PI / 2));                  // floor
  // mirrored cone, flaring up to the viewing platform
  const cone = []; for (let i = 0; i <= 10; i++) cone.push(new V2(1.8 + 5.4 * (i / 10) ** 1.7, 16.6 * i / 10));
  k.add(mirror, new THREE.LatheGeometry(cone, 20));
  k.cyl(steel, 12.6, 12.6, 0.35, 0, 16.6, 0, SEG);
  // two ramps winding up inside the shell, half a turn apart
  for (let h = 0; h < 2; h++) {
    const N = 68, inn = [], out = [], top = [], lo = [], hi = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, y = 0.9 + 15.9 * t, a = h * PI + t * TAU * 2.4, ro = rAt(y + 1.3) - 0.9, ri = ro - 1.9, sn = Math.sin(a), cs = Math.cos(a);
      out.push(v3(ro * sn, y, ro * cs)); inn.push(v3(ri * sn, y, ri * cs)); top.push(v3(ri * sn, y + 1.0, ri * cs));
      lo.push(v3(ro * sn, y - 0.4, ro * cs)); hi.push(v3(ro * sn, y + 0.35, ro * cs));
    }
    k.add(steel, ribbon(inn, out)); k.add(steel, ribbon(inn, top)); k.add(steel, ribbon(lo, hi));
  }
  k.into(g);
  return finish(g, { height: H, radius: 19, photo: { x: 0, y: 11, z: 0 } });
};

// ================================================================== MANNEKEN PIS (niche 4.4 m, figure 0.58 m)
MODELS.manneken = function () {
  const g = new THREE.Group(), k = new Kit(), stone = mat('bluestone'), bronze = mat('bronze'), iron = mat('iron'), gold = mat('gold'), water = mat('fountain');
  const zb = -1.3, zf = -0.6, zm = (zb + zf) / 2, NR = 0.62, y1 = 1.15, y2 = 2.55, y3 = 3.2;         // back and front of the wall, niche radius, levels
  // ---- wall with a round-headed niche: base, two piers, spandrel, cornice, curved pediment
  k.box(stone, 3.0, y1, 0.8, 0, 0, zb + 0.4);
  k.box(stone, 3.16, 0.14, 0.9, 0, y1 - 0.14, zb + 0.45);
  for (const s of [-1, 1]) {
    k.box(stone, 1.3 - NR, y3 - y1, zf - zb, s * (1.3 + NR) / 2, y1, zm);
    k.box(stone, 0.34, y3 - y1 - 0.5, 0.07, s * 0.98, y1 + 0.15, zf + 0.035);                        // pilaster strip
    k.box(stone, 0.5, 0.12, 0.16, s * 0.94, y2 - 0.06, zf + 0.06);                                   // impost at the springing of the arch
    k.add(stone, new THREE.CylinderGeometry(0.3, 0.3, 0.2, 12), T(s * 1.42, y1 + 0.3, zf - 0.08, PI / 2));   // scrolls of the side consoles
    k.add(stone, new THREE.CylinderGeometry(0.17, 0.17, 0.2, 10), T(s * 1.36, y3 - 0.3, zf - 0.08, PI / 2));
    k.limb(stone, v3(s * 1.5, y1 + 0.45, zf - 0.12), v3(s * 1.4, y3 - 0.4, zf - 0.12), 0.2, 0.1, 4);
  }
  k.box(stone, 2 * NR, y3 - y1, 0.06, 0, y1, zb + 0.03);                                             // thin back behind the niche
  k.add(stone, flipGeo(new THREE.CylinderGeometry(NR, NR, y2 - y1, 12, 1, true, PI / 2, PI)), T(0, (y1 + y2) / 2, zf));
  k.add(stone, flipGeo(new THREE.SphereGeometry(NR, 12, 5, PI, PI, 0, PI / 2)), T(0, y2, zf));
  const arcA = [], arcB = [];
  for (let i = 0; i <= 12; i++) { const a = PI - PI * i / 12; arcA.push(v3(NR * Math.cos(a), y2 + NR * Math.sin(a), zf)); arcB.push(v3(NR * Math.cos(a), y3, zf)); }
  k.add(stone, boxUV(ribbon(arcA, arcB, { flip: true })));                                           // spandrel around the arch
  k.add(stone, new THREE.SphereGeometry(1, 8, 6), T(0, y2 + NR + 0.02, zf + 0.03, 0, 0, 0, 0.2, 0.17, 0.1));   // keystone cartouche
  k.box(stone, 3.2, 0.2, 0.86, 0, y3, zb + 0.43);
  k.add(stone, new THREE.CylinderGeometry(1.25, 1.25, 0.74, 14, 1, false, PI / 2, PI), T(0, y3 + 0.2, zb + 0.4, PI / 2, 0, 0, 1, 1, 0.52));
  k.add(stone, new THREE.CylinderGeometry(0.42, 0.42, 0.8, 10, 1, false, PI / 2, PI), T(0, y3 + 0.2, zb + 0.43, PI / 2, 0, 0, 1, 1, 0.6));
  k.lathe(stone, [[0.1, 0], [0.15, 0.05], [0.07, 0.1], [0.15, 0.22], [0.11, 0.3], [0.03, 0.36]], 8, 0, y3 + 0.82, zb + 0.4);   // urn on top
  // ---- pedestal and the bronze boy
  k.lathe(stone, [[0.2, 0], [0.22, 0.05], [0.13, 0.13], [0.11, 0.44], [0.17, 0.52], [0.19, 0.6]], 10, 0, y1, zf - 0.14);
  const b = new Kit(), L = (a, c, ra, rb, closed) => b.limb(bronze, a, c, ra, rb, 5, undefined, !closed);
  for (const s of [-1, 1]) {
    const kn = v3(s * 0.055, 0.145, 0.025), an = v3(s * 0.05, 0.03, 0.0);
    L(v3(s * 0.045, 0.28, 0.005), kn, 0.047, 0.036); L(kn, an, 0.034, 0.026);
    b.sph(bronze, 1, s * 0.052, 0.018, 0.022, 0.03, 0.02, 0.052, 6, 4);
  }
  b.sph(bronze, 1, 0, 0.315, 0.012, 0.086, 0.082, 0.078, 8, 6);                                      // belly, pushed forward
  b.sph(bronze, 1, 0, 0.405, -0.018, 0.08, 0.085, 0.068, 8, 6);                                      // chest, leaning back
  b.sph(bronze, 0.07, 0, 0.515, -0.025, 1, 1.05, 1, 8, 6);
  b.sph(bronze, 0.074, 0, 0.532, -0.042, 1, 0.9, 1, 8, 5);                                           // curls
  const el = v3(-0.145, 0.345, -0.04), er = v3(0.115, 0.335, 0.02);
  L(v3(-0.08, 0.435, -0.02), el, 0.03, 0.025); L(el, v3(-0.085, 0.305, 0.01), 0.025, 0.022, true);   // left hand on the hip
  L(v3(0.08, 0.435, -0.02), er, 0.03, 0.025); L(er, v3(0.025, 0.268, 0.075), 0.025, 0.022, true);    // right hand in front
  const by = y1 + 0.6, bz = zf - 0.14;
  k.merge(b, T(0, by, bz));
  // ---- basin, water and the jet
  const br = 0.86, bh = 0.74;
  k.add(stone, new THREE.CylinderGeometry(br, br * 0.8, bh, 14, 1, true, -PI / 2, PI), T(0, bh / 2, zf + 0.2));
  k.add(stone, flipGeo(new THREE.CylinderGeometry(br - 0.1, br - 0.1, 0.2, 14, 1, true, -PI / 2, PI)), T(0, bh - 0.1, zf + 0.2));
  const rimA = [], rimB = [];
  for (let i = 0; i <= 14; i++) { const a = -PI / 2 + PI * i / 14; rimA.push(v3(br * Math.sin(a), bh, zf + 0.2 + br * Math.cos(a))); rimB.push(v3((br - 0.1) * Math.sin(a), bh, zf + 0.2 + (br - 0.1) * Math.cos(a))); }
  k.add(stone, boxUV(ribbon(rimA, rimB, { flip: true })));
  k.box(stone, 2 * br, bh, 0.2, 0, 0, zf + 0.1);
  k.add(water, new THREE.CircleGeometry(br - 0.1, 14, PI, PI), T(0, bh - 0.09, zf + 0.2, -PI / 2));
  const jet = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; jet.push(v3(0, by + 0.27 + 0.26 * t - (by + 0.53 - bh + 0.09) * t * t, lerp(bz + 0.085, zf + 0.72, t))); }
  k.path(water, jet, 0.013, 4);
  // ---- iron railing with gilded tips on a low kerb
  const rx = 1.7, rz = 1.2, rh = 1.1, run = [[-rx, zf, -rx, rz], [-rx, rz, rx, rz], [rx, rz, rx, zf]];
  for (const [x0, z0, x1, z1] of run) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 0.115), ry = Math.abs(z1 - z0) > 0.01 ? PI / 2 : 0, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    k.box(stone, len + 0.2, 0.16, 0.2, mx, 0, mz, ry);
    for (const y of [0.3, rh - 0.18]) k.box(iron, len, 0.035, 0.03, mx, y, mz, ry);
    for (let i = 1; i < n; i++) {
      const x = lerp(x0, x1, i / n), z = lerp(z0, z1, i / n);
      k.limb(iron, v3(x, 0.16, z), v3(x, rh, z), 0.011, 0.011, 4);
      k.add(gold, new THREE.ConeGeometry(0.024, 0.1, 4), T(x, rh + 0.05, z));
    }
  }
  for (const [x, z] of [[-rx, zf], [-rx, rz], [rx, rz], [rx, zf]]) { k.box(iron, 0.06, rh + 0.1, 0.06, x, 0.16, z); k.sph(gold, 0.05, x, rh + 0.32, z, 1, 1, 1, 6, 4); }
  k.into(g);
  return finish(g, { height: 4.4, radius: 2.3, boxes: [{ x: 0, z: -0.05, w: 3.6, d: 2.7, rot: 0 }], photo: { x: 0, y: by + 0.3, z: bz } });
};

// ================================================================== GALERIES ROYALES SAINT-HUBERT (arcade, 8 m passage, vault at 18 m)
const GAL = { g0: 5.2, g1: 9.9, top: 14.2, bay: 4, wall: '#c9b28e', panel: '#d3bf9f', trimC: '#e3d6bc' };
/** Painter for facade canvases: coordinates in metres, y up. Returns helpers that draw on colour, height and night-light canvases at once. */
function facadePainter(W, H, mw, mh) {
  const [c, x] = cv(W, H), [hc, hx] = cv(W, H), [ec, ex] = cv(W, H), sx = W / mw, sy = H / mh;
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  const put = (ctx, col, fn) => { if (col == null) return; ctx.fillStyle = col; ctx.beginPath(); fn(ctx); ctx.fill(); };
  const P = {
    c, hc, ec, x, hx, ex, sx, sy,
    /** rectangle x0..x1, y0..y1: colour, height (0..255 or null), light colour (or null) */
    rect(x0, y0, x1, y1, col, hgt, lit) {
      const f = t => t.rect(x0 * sx, H - y1 * sy, (x1 - x0) * sx, (y1 - y0) * sy);
      put(x, col, f); put(hx, hgt == null ? null : `rgb(${hgt},${hgt},${hgt})`, f); put(ex, lit, f);
    },
    /** round-headed opening: jambs from y0 to the springing ys, half-circle of radius (x1 - x0) / 2 above */
    arch(x0, x1, y0, ys, col, hgt, lit) {
      const r = (x1 - x0) / 2, f = t => { t.moveTo(x0 * sx, H - y0 * sy); t.lineTo(x0 * sx, H - ys * sy); t.ellipse((x0 + r) * sx, H - ys * sy, r * sx, r * sy, 0, PI, 0); t.lineTo(x1 * sx, H - y0 * sy); t.closePath(); };
      put(x, col, f); put(hx, hgt == null ? null : `rgb(${hgt},${hgt},${hgt})`, f); put(ex, lit, f);
    },
  };
  return P;
}
function facadeMat(key, P, glowK) {
  if (C.mat[key]) return C.mat[key];
  speckle(P.x, P.c.width, P.c.height, 5, hash(key));
  const map = mkTex(P.c, true), emissiveMap = mkTex(P.ec, true);
  return (C.mat[key] = glow(std({ map, normalMap: mkTex(normalFrom(P.hc, 2.2), false), emissiveMap, emissive: 0xffffff, roughness: 0.78 }), glowK));
}
/** Ground floor, one 4 m bay: an arched shopfront (door between two display windows, fanlight) in a dark timber frame. */
function galLowMat() {
  if (C.mat.galLow) return C.mat.galLow;
  const P = facadePainter(512, 512, GAL.bay, GAL.g0), r = rng(31), fr = '#2a2420', gl = '#27323a';
  P.rect(0, 0, 4, GAL.g0, GAL.wall, 200);
  P.arch(0.42, 3.58, 0, 3.0, GAL.trimC, 230);                                       // archivolt
  P.arch(0.56, 3.44, 0, 3.0, fr, 120);                                              // timber frame
  P.arch(0.68, 3.32, 3.12, 3.12, gl, 80, '#8a6a3c');                                // fanlight
  for (let i = 1; i < 5; i++) { const a = PI * i / 5; P.x.strokeStyle = fr; P.x.lineWidth = 5; P.x.beginPath(); P.x.moveTo(2 * P.sx, 512 - 3.12 * P.sy); P.x.lineTo((2 + 1.32 * Math.cos(a)) * P.sx, 512 - (3.12 + 1.32 * Math.sin(a)) * P.sy); P.x.stroke(); }
  P.rect(0.56, 2.72, 3.44, 3.06, '#1d1a17', 140);                                    // signboard
  P.rect(0.66, 2.86, 3.34, 2.9, '#b08d45', null);
  for (const [x0, x1] of [[0.68, 1.42], [2.58, 3.32]]) {                             // display windows
    P.rect(x0, 0.62, x1, 2.64, gl, 80, '#ffd9a0');
    for (let i = 0; i < 5; i++) { const px = x0 + 0.06 + r() * (x1 - x0 - 0.3), py = 0.66 + r() * 0.5, col = ['#c9a25a', '#8c3b2e', '#e8dcc0', '#4a6b5c', '#b36a3c'][i]; P.rect(px, py, px + 0.16 + r() * 0.1, py + 0.14 + r() * 0.2, col, null, col); }
    P.rect(x0, 1.5, x1, 1.54, '#5a4a36', null, '#5a4a36');                             // shelf
    P.rect(x0, 0.1, x1, 0.5, '#332b25', 150);                                         // panelled stall riser
  }
  P.rect(1.56, 0.06, 2.44, 2.64, '#3a2f27', 110);                                    // door leaf
  P.rect(1.66, 1.0, 2.34, 2.5, gl, 80, '#c79a5c');
  P.rect(1.66, 0.2, 2.34, 0.86, '#2c2520', 95);
  P.rect(2.3, 1.2, 2.34, 1.5, '#c9a45a', 170);                                       // handle
  P.rect(0, 0, 4, 0.06, '#3a3a3c', 215);
  return facadeMat('galLow', P, 0.7);
}
/** First and second floor, two bays (8 m x 9 m): round-headed windows over balustrades, smaller windows above; some are lit at night. */
function galUpMat() {
  if (C.mat.galUp) return C.mat.galUp;
  const hgt = GAL.top - GAL.g0, P = facadePainter(1024, 1024, GAL.bay * 2, hgt), y1 = GAL.g1 - GAL.g0, gl = '#2b343b', cur = '#cfc6b4';
  P.rect(0, 0, 8, hgt, GAL.wall, 200);
  for (let b = 0; b < 2; b++) {
    const x0 = b * 4, lit1 = b === 0 ? '#ffd28c' : '#30281c', lit2 = b === 1 ? '#ffe0a8' : '#241e16';
    P.rect(x0 + 0.75, 0.28, x0 + 3.25, 4.3, GAL.panel, 188);                          // sunk panel of the first floor
    P.rect(x0 + 0.95, 0.3, x0 + 3.05, 0.92, GAL.trimC, 222);                          // balustrade
    for (let i = 0; i < 9; i++) P.rect(x0 + 1.06 + i * 0.22, 0.4, x0 + 1.18 + i * 0.22, 0.82, '#9a8c74', 120);
    P.arch(x0 + 1.02, x0 + 2.98, 0.92, 2.9, GAL.trimC, 232);                          // surround
    P.arch(x0 + 1.16, x0 + 2.84, 0.92, 2.9, '#ece5d6', 150);                          // sash frame
    P.arch(x0 + 1.24, x0 + 2.76, 1.0, 2.9, gl, 70, lit1);
    P.rect(x0 + 1.24, 1.0, x0 + 1.5, 2.9, cur, 90, b === 0 ? '#b99455' : null); P.rect(x0 + 2.5, 1.0, x0 + 2.76, 2.9, cur, 90, b === 0 ? '#b99455' : null);
    P.rect(x0 + 1.97, 1.0, x0 + 2.03, 3.66, '#ece5d6', 150); P.rect(x0 + 1.24, 2.86, x0 + 2.76, 2.93, '#ece5d6', 150);
    P.rect(x0 + 1.9, 3.72, x0 + 2.1, 4.02, GAL.trimC, 240);                           // keystone
    const s0 = y1 + 0.55;                                                              // second floor
    P.rect(x0 + 0.75, y1 + 0.25, x0 + 3.25, y1 + 3.55, GAL.panel, 188);
    P.rect(x0 + 1.12, s0 - 0.16, x0 + 2.88, s0, GAL.trimC, 236);                      // sill
    P.rect(x0 + 1.2, s0, x0 + 2.8, s0 + 2.5, GAL.trimC, 228);
    P.rect(x0 + 1.34, s0 + 0.06, x0 + 2.66, s0 + 2.36, '#ece5d6', 150);
    P.rect(x0 + 1.42, s0 + 0.14, x0 + 2.58, s0 + 2.28, gl, 70, lit2);
    P.rect(x0 + 1.42, s0 + 0.14, x0 + 1.62, s0 + 2.28, cur, 90, b === 1 ? '#b99455' : null); P.rect(x0 + 2.38, s0 + 0.14, x0 + 2.58, s0 + 2.28, cur, 90, b === 1 ? '#b99455' : null);
    P.rect(x0 + 1.97, s0 + 0.14, x0 + 2.03, s0 + 2.28, '#ece5d6', 150); P.rect(x0 + 1.42, s0 + 1.5, x0 + 2.58, s0 + 1.56, '#ece5d6', 150);
    P.rect(x0 + 1.1, s0 + 2.56, x0 + 2.9, s0 + 2.74, GAL.trimC, 240);                 // hood
  }
  return facadeMat('galUp', P, 0.55);
}
/** Glazed vault: 1 m panes between dark iron bars; the alpha channel carries the glass. */
function vaultMat() {
  if (C.mat.galVault) return C.mat.galVault;
  const S = 128, [c, x] = cv(S, S);
  x.clearRect(0, 0, S, S); x.fillStyle = 'rgba(196,220,232,0.26)'; x.fillRect(0, 0, S, S);
  x.fillStyle = '#272b2a'; x.fillRect(0, 0, 8, S); x.fillRect(0, 0, S, 6); x.fillRect(S / 2 - 2, 0, 4, S);
  const map = mkTex(c, true);
  return (C.mat.galVault = std({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true, roughness: 0.15, metalness: 0.45 }));
}
/** Marble paving: light slabs laid diagonally with small dark cabochons, 2 m repeat. */
function marbleTex() {
  return texSet('marble', () => {
    const S = 512, [c, x] = cv(S, S), r = rng(53), h = S / 2;
    x.fillStyle = '#d8d2c6'; x.fillRect(0, 0, S, S);
    for (let i = -1; i < 3; i++) for (let j = -1; j < 3; j++) {                       // diamonds on a diagonal grid
      for (const [ox, oy, col] of [[0, 0, '#e4dfd4'], [h / 2, h / 2, '#c5c0b6']]) {
        const cx = i * h + ox + h / 2, cy = j * h + oy + h / 2;
        x.fillStyle = shade(col, (r() - 0.5) * 0.06); x.beginPath(); x.moveTo(cx, cy - h / 2 + 3); x.lineTo(cx + h / 2 - 3, cy); x.lineTo(cx, cy + h / 2 - 3); x.lineTo(cx - h / 2 + 3, cy); x.fill();
      }
    }
    x.fillStyle = '#3d3f43';
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) for (const [ox, oy] of [[0, 0], [h / 2, h / 2]]) { const cx = i * h + ox, cy = j * h + oy; x.beginPath(); x.moveTo(cx, cy - 22); x.lineTo(cx + 22, cy); x.lineTo(cx, cy + 22); x.lineTo(cx - 22, cy); x.fill(); }
    x.strokeStyle = 'rgba(120,112,100,0.22)'; x.lineWidth = 1.5;
    for (let i = 0; i < 40; i++) { let px = r() * S, py = r() * S; x.beginPath(); x.moveTo(px, py); for (let n = 0; n < 5; n++) { px += (r() - 0.5) * 70; py += (r() - 0.5) * 70; x.lineTo(px, py); } x.stroke(); }
    speckle(x, S, S, 5, 54);
    return mkTex(c, true);
  });
}

MODELS.galeries = function (opts = {}) {
  const g = new THREE.Group(), k = new Kit(), L = Math.max(16, opts.length || 100), hl = L / 2, HW = 4, D = 6, TOP = GAL.top, VR = HW;
  const low = galLowMat(), up = galUpMat(), vault = vaultMat(), pnt = mat('paint'), iron = mat('iron'), floor = mat('marble'), bulb = mat('bulb');
  const nb = Math.max(2, Math.round(L / GAL.bay / 2) * 2), bw = L / nb;                            // an even number of bays
  const cPil = '#d9c6a6', cCor = '#e2d5ba', cBase = '#5f646a', cWall = '#c9bda6', cRoof = '#55595c';
  flat(k, floor, -HW, HW, -hl, hl, 0.04, 2, true);
  for (const s of [-1, 1]) {
    const xf = s * HW, face = (m, y0, y1, n) => k.add(m, ribbon([v3(xf, y0, -hl), v3(xf, y0, hl)], [v3(xf, y1, -hl), v3(xf, y1, hl)], { u: [0, n], flip: s > 0 }));
    face(low, 0, GAL.g0, nb); face(up, GAL.g0, TOP, nb / 2);
    // pilasters on every bay line, their capitals, and the three cornices
    for (let i = 0; i <= nb; i++) {
      const z = -hl + i * bw, zz = Math.max(-hl + 0.3, Math.min(hl - 0.3, z));
      k.box(pnt, 0.22, TOP - 0.9, 0.56, s * (HW - 0.11), 0.4, zz, 0, cPil);
      for (const y of [GAL.g0 - 0.75, GAL.g1 - 0.7]) k.box(pnt, 0.3, 0.26, 0.7, s * (HW - 0.15), y, zz, 0, cCor);
    }
    k.box(pnt, 0.3, 0.42, L, s * (HW - 0.15), 0, 0, 0, cBase);
    k.box(pnt, 0.42, 0.5, L, s * (HW - 0.21), GAL.g0 - 0.5, 0, 0, cCor);
    k.box(pnt, 0.36, 0.4, L, s * (HW - 0.18), GAL.g1 - 0.4, 0, 0, cCor);
    k.box(pnt, 0.6, 0.5, L, s * (HW - 0.3), TOP - 0.5, 0, 0, cCor);
    k.box(pnt, 0.36, 0.2, L, s * (HW - 0.18), TOP - 0.72, 0, 0, cPil);
    // the building behind the facade: outer wall, roof, end walls with one bay each
    const xo = s * (HW + D);
    k.add(pnt, paint(boxUV(ribbon([v3(xo, 0, -hl), v3(xo, 0, hl)], [v3(xo, TOP + 0.6, -hl), v3(xo, TOP + 0.6, hl)], { flip: s < 0 })), cWall));
    k.add(pnt, paint(polyGeo(s > 0 ? [v3(xf, TOP, hl), v3(xo, TOP + 0.6, hl), v3(xo, TOP + 0.6, -hl), v3(xf, TOP, -hl)] : [v3(xf, TOP, -hl), v3(xo, TOP + 0.6, -hl), v3(xo, TOP + 0.6, hl), v3(xf, TOP, hl)]), cRoof));
    for (const e of [-1, 1]) {
      const z = e * hl, xa = Math.min(xf, xo), xb = Math.max(xf, xo), xm = s * (HW + D / 2);
      const end = (m, y0, y1, u0, u1) => k.add(m, ribbon([v3(xa, y0, z), v3(xb, y0, z)], [v3(xa, y1, z), v3(xb, y1, z)], { u: [u0, u1], flip: e > 0 }));
      end(low, 0, GAL.g0, -0.25, 1.25); end(up, GAL.g0, TOP, -0.25, 1.25);
      for (const t of [-1, 1]) k.box(pnt, 1.0, TOP, 0.24, xm + t * 2.5, 0, z + e * 0.1, 0, cPil);
      k.box(pnt, D, 0.5, 0.4, xm, GAL.g0 - 0.5, z + e * 0.16, 0, cCor); k.box(pnt, D, 0.4, 0.36, xm, GAL.g1 - 0.4, z + e * 0.14, 0, cCor);
      k.box(pnt, D + 0.3, 0.6, 0.6, xm, TOP, z + e * 0.2, 0, cCor);
    }
  }
  // ---- iron-and-glass vault: glazed barrel, a rib on every bay line, purlins, glazed lunettes over a tie beam at both ends
  const NA = 10, arc = (z, r = VR) => { const a = []; for (let i = 0; i <= NA; i++) { const t = PI * i / NA; a.push(v3(r * Math.cos(t), TOP + r * Math.sin(t), z)); } return a; };
  const va = arc(-hl), vb = arc(hl), vu = va.map((_, i) => i * 12 / NA);
  const vg = ribbon(va, vb, { u: vu, v: L }); k.add(vault, vg);
  for (let i = 0; i <= nb; i++) k.path(iron, arc(Math.max(-hl + 0.08, Math.min(hl - 0.08, -hl + i * bw)), VR - 0.05), 0.075, 4);
  for (const t of [0.5, 0.2, 0.8]) { const a = PI * t; k.box(iron, 0.14, 0.14, L, (VR - 0.12) * Math.cos(a), TOP + (VR - 0.12) * Math.sin(a) - 0.07, 0); }
  for (const e of [-1, 1]) {
    const z = e * (hl - 0.1), pts = arc(z, VR - 0.05);
    k.add(vault, polyGeo(e > 0 ? pts : pts.slice().reverse()));
    for (let i = 1; i < 6; i++) { const a = PI * i / 6; k.limb(iron, v3(0, TOP, z), v3((VR - 0.1) * Math.cos(a), TOP + (VR - 0.1) * Math.sin(a), z), 0.05, 0.05, 4); }
    k.box(pnt, 2 * HW, 0.5, 0.5, 0, TOP - 0.5, e * (hl - 0.25), 0, cCor);
  }
  // ---- hanging lamps under the ridge, one every second bay
  const lamps = [];
  for (let i = 1; i < nb; i += 2) {
    const z = -hl + i * bw, y = 11.6;
    k.limb(iron, v3(0, TOP + VR - 0.1, z), v3(0, y + 0.75, z), 0.025, 0.025, 4);
    k.add(iron, new THREE.ConeGeometry(0.34, 0.3, 8), T(0, y + 0.62, z));
    k.sph(bulb, 0.3, 0, y + 0.22, z, 1, 1.15, 1, 8, 6);
    k.add(iron, new THREE.TorusGeometry(0.31, 0.025, 4, 10), T(0, y + 0.3, z, PI / 2));
    k.add(iron, new THREE.ConeGeometry(0.07, 0.2, 6), T(0, y - 0.2, z, PI));
    lamps.push({ x: 0, y: y + 0.22, z });
  }
  k.into(g);
  return finish(g, {
    height: TOP + VR + 0.1, radius: Math.hypot(HW + D, hl), passage: { width: 2 * HW, length: L }, lamps,
    boxes: [{ x: HW + D / 2, z: 0, w: D, d: L, rot: 0 }, { x: -(HW + D / 2), z: 0, w: D, d: L, rot: 0 }], photo: { x: 0, y: 8, z: 0 },
  });
};

// ================================================================== EQUESTRIAN STATUE (12 m with its plinth)
MODELS.equestrian = function () {
  const g = new THREE.Group(), k = new Kit(), stone = mat('granite'), pale = mat('sandstone'), bronze = mat('patina');
  // stepped base, die with base and cornice mouldings
  k.box(stone, 6.4, 0.35, 9.6, 0, 0, 0); k.box(stone, 5.6, 0.35, 8.8, 0, 0.35, 0); k.box(stone, 4.8, 0.4, 8.0, 0, 0.7, 0);
  k.box(pale, 4.0, 0.7, 7.2, 0, 1.1, 0); k.box(pale, 3.4, 4.3, 6.6, 0, 1.8, 0);
  k.box(pale, 3.7, 0.25, 6.9, 0, 5.85, 0); k.box(pale, 4.2, 0.4, 7.4, 0, 6.1, 0); k.box(pale, 3.6, 0.3, 6.6, 0, 6.5, 0);
  for (const s of [-1, 1]) { k.box(bronze, 0.06, 2.2, 3.6, s * 1.72, 2.9, 0); k.box(bronze, 1.9, 2.2, 0.06, 0, 2.9, s * 3.32); }   // bronze plaques
  // horse (twice life size) and rider
  const q = new Kit(), m = bronze, L = (a, b, ra, rb, closed) => q.limb(m, a, b, ra, rb, 6, undefined, !closed);
  horse(q, m, null, 1);
  L(v3(0, 1.56, -0.08), v3(0, 2.2, 0.0), 0.21, 0.18, true);                                // torso
  q.sph(m, 0.125, 0, 2.39, 0.03, 1, 1.1, 1, 8, 6);
  q.cyl(m, 0.2, 0.2, 0.035, 0, 2.47, 0.03, 10); q.cyl(m, 0.11, 0.13, 0.13, 0, 2.5, 0.03, 8);   // hat
  q.add(m, new THREE.SphereGeometry(1, 8, 6), T(0, 1.86, -0.26, 0.2, 0, 0, 0.27, 0.46, 0.1));   // cloak
  for (const s of [-1, 1]) {
    const kn = v3(s * 0.36, 1.3, 0.3);
    L(v3(s * 0.17, 1.62, -0.02), kn, 0.11, 0.085); L(kn, v3(s * 0.37, 0.84, 0.2), 0.075, 0.06, true);
    q.sph(m, 1, s * 0.37, 0.8, 0.28, 0.05, 0.045, 0.12, 6, 4);
  }
  const er = v3(0.33, 1.95, 0.22), elb = v3(-0.3, 1.84, 0.12);
  L(v3(0.2, 2.1, 0), er, 0.07, 0.06); L(er, v3(0.36, 2.12, 0.62), 0.06, 0.05, true);       // right arm stretched forward
  L(v3(-0.2, 2.1, 0), elb, 0.07, 0.06); L(elb, v3(-0.1, 1.72, 0.45), 0.06, 0.05, true);    // left hand on the reins
  q.limb(m, v3(-0.1, 1.72, 0.45), v3(0, 2.0, 1.2), 0.012, 0.012, 3);
  k.merge(q, T(0, 6.8, -0.2, 0, 0, 0, 1.97, 1.97, 1.97));
  k.into(g);
  return finish(g, { height: 12, radius: 5.8, boxes: [{ x: 0, z: 0, w: 6.4, d: 9.6, rot: 0 }], photo: { x: 0, y: 9.4, z: 0 } });
};

// ================================================================== SAILING SHIP (moored two-master, hull 24 m, waterline y = 0)
/** Smooth skin through sections (arrays of the same number of points), each with a colour per point. */
function loftGeo(sections, colors, flip = false) {
  const ns = sections.length, np = sections[0].length, pos = new Float32Array(ns * np * 3), col = new Float32Array(ns * np * 3), uv = new Float32Array(ns * np * 2), idx = [];
  for (let i = 0; i < ns; i++) for (let j = 0; j < np; j++) {
    const p = sections[i][j], o = i * np + j; pos.set([p.x, p.y, p.z], o * 3); _c.set(colors[j]); col.set([_c.r, _c.g, _c.b], o * 3); uv.set([p.z / 2.4, j / 2], o * 2);
    if (i < ns - 1 && j < np - 1) { const a = o, b = o + 1, c2 = o + np, d = o + np + 1; if (flip) idx.push(a, c2, b, b, c2, d); else idx.push(a, b, c2, b, d, c2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
MODELS.sailship = function () {
  const g = new THREE.Group(), hull = new THREE.Group(), k = new Kit(), pnt = mat('paint'), wood = mat('wood');
  const HL = 12, B = [[0, 1.75], [0.1, 2.25], [0.25, 2.65], [0.4, 2.8], [0.55, 2.8], [0.7, 2.55], [0.82, 2.0], [0.92, 1.1], [1, 0.07]], SH = [[0, 2.3], [0.3, 1.75], [0.55, 1.6], [0.8, 1.95], [1, 2.6]];
  const cBlack = '#211f1e', cRed = '#5e2c24', cStrake = '#d6cfbc', cSail = '#cfc3a6', cRope = '#2b2723', cHouse = '#b9b1a0';
  // ---- hull: black topsides, pale strake under the rail, red bottom; deck and the inside of the bulwark
  const secs = [], deckP = [], deckS = [], railP = [], railS = [], N = 14;
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -HL + 2 * HL * t, b = curve(B, t), h = curve(SH, t), half = s => [v3(s * 0.96 * b, h, z), v3(s * b, h - 0.42, z), v3(s * b, h - 0.42, z), v3(s * 0.94 * b, 0.12, z), v3(s * 0.94 * b, 0.12, z), v3(s * 0.6 * b, -0.5, z)];
    secs.push([...half(1), v3(0, -0.68, z), ...half(-1).reverse()]);
    deckP.push(v3(-0.92 * b, h - 0.5, z)); deckS.push(v3(0.92 * b, h - 0.5, z)); railP.push(v3(-0.96 * b, h, z)); railS.push(v3(0.96 * b, h, z));
  }
  const sc = [cStrake, cStrake, cBlack, cBlack, cRed, cRed, cRed, cRed, cRed, cBlack, cBlack, cStrake, cStrake];
  k.add(pnt, loftGeo(secs, sc));
  k.add(pnt, polyGeo(secs[0].slice().reverse()), null, cBlack);                            // transom
  k.add(wood, ribbon(deckP, deckS, { u: deckP.map(p => p.z / 2.4), v0: 0, v: 2 }));
  k.add(pnt, ribbon(deckS, railS), null, cHouse); k.add(pnt, ribbon(deckP, railP, { flip: true }), null, cHouse);
  const dk = z => curve(SH, (z + HL) / (2 * HL)) - 0.5;                                    // deck height at z
  // ---- deck house, hatch, wheel box
  k.box(pnt, 2.4, 1.15, 3.6, 0, dk(-6.5), -6.5, 0, cHouse); k.box(wood, 2.6, 0.08, 3.8, 0, dk(-6.5) + 1.15, -6.5);
  k.box(wood, 1.8, 0.4, 2.4, 0, dk(1.2), 1.2); k.box(pnt, 0.7, 0.9, 0.5, 0, dk(-9.6), -9.6, 0, cHouse);
  // ---- two masts with booms, lowered gaffs and furled sails; bowsprit with a furled jib
  const masts = [[4.2, 21.5, 8.2], [-3.4, 18.0, 6.6]], top = [];
  for (const [z, h, bl] of masts) {
    const y0 = dk(z), yb = y0 + 2.3, hd = v3(0, y0 + h * 0.74, z);
    k.limb(wood, v3(0, y0 - 0.3, z), hd, 0.24, 0.17, 8, undefined, false); k.limb(wood, v3(0, y0 + h * 0.7, z), v3(0, y0 + h, z), 0.13, 0.06, 6, undefined, false);
    k.limb(wood, v3(0, yb, z - 0.2), v3(0, yb + 0.25, z - bl), 0.13, 0.1, 6, undefined, false);                  // boom
    k.limb(wood, v3(0, yb + 0.75, z - 0.3), v3(0, yb + 1.0, z - bl * 0.78), 0.09, 0.07, 6, undefined, false);    // gaff, lowered
    k.limb(pnt, v3(0, yb + 0.38, z - 0.45), v3(0, yb + 0.62, z - bl * 0.94), 0.3, 0.24, 7, cSail, false);       // furled sail
    for (let i = 1; i < 6; i++) { const f = i / 6, a = v3(0, yb + 0.38 + 0.24 * f, z - 0.45 - (bl * 0.94 - 0.45) * f); k.add(pnt, new THREE.TorusGeometry(0.29 - 0.05 * f, 0.025, 3, 8), T(a.x, a.y, a.z), cRope); }   // gaskets
    k.cyl(wood, 0.5, 0.5, 0.06, 0, hd.y - 0.9, z, 8);                                      // top
    for (const s of [-1, 1]) for (const dz of [-0.9, 0, 0.9]) k.limb(pnt, v3(s * curve(B, (z + dz + HL) / (2 * HL)) * 0.95, y0 + 0.5, z + dz), v3(s * 0.2, hd.y - 0.8, z), 0.022, 0.022, 3, cRope);   // shrouds
    k.limb(pnt, v3(0, yb + 0.25, z - bl), v3(0, y0 + h * 0.97, z), 0.018, 0.018, 3, cRope);  // topping lift
    top.push(v3(0, y0 + h, z), hd);
  }
  const bow = v3(0, dk(11) + 0.75, 11.2), sprit = v3(0, dk(11) + 1.9, 17.2);
  k.limb(wood, bow, sprit, 0.17, 0.09, 6, undefined, false);
  k.limb(pnt, sprit, top[1], 0.02, 0.02, 3, cRope); k.limb(pnt, sprit, top[0], 0.02, 0.02, 3, cRope);             // stays
  k.limb(pnt, v3(0, dk(10.6) + 0.6, 10.9), v3(0, top[1].y - 2.4, 5.1), 0.02, 0.02, 3, cRope);
  k.limb(pnt, v3(0, sprit.y - 0.2, 16.4), v3(0, top[1].y - 5.2, 6.4), 0.16, 0.1, 6, cSail, false);                // furled jib on its stay
  k.limb(pnt, top[0], top[2], 0.02, 0.02, 3, cRope); k.limb(pnt, top[2], v3(0, dk(-11.6) + 0.5, -11.6), 0.02, 0.02, 3, cRope);
  k.limb(pnt, sprit, v3(0, 0.5, 11.9), 0.03, 0.03, 3, cRope);                              // bobstay
  k.add(pnt, polyGeo([v3(0, top[0].y - 0.1, 4.2), v3(0, top[0].y - 0.9, 4.2), v3(0, top[0].y - 0.5, 2.6)]), null, '#b3262b');   // pennant
  k.add(pnt, polyGeo([v3(0, top[0].y - 0.1, 4.2), v3(0, top[0].y - 0.5, 2.6), v3(0, top[0].y - 0.9, 4.2)]), null, '#b3262b');
  k.into(hull); g.add(hull);
  return finish(g, {
    height: 23, radius: 17.5, boxes: [{ x: 0, z: 0, w: 6, d: 24, rot: 0 }], photo: { x: 0, y: 7, z: 0 },
    update: (dt, t) => { hull.rotation.z = Math.sin(t * 0.7) * 0.014; hull.rotation.x = Math.sin(t * 0.45 + 1) * 0.006; hull.position.y = Math.sin(t * 0.6) * 0.04; },
  });
};
