// City interiors: the five shopping malls, hotels in three tiers, a street café and a logistics depot.
//
//   import { buildMall, buildHotel, buildCafe, buildWarehouse, makeParcel } from './world/interiors_city.js';
//   const mall = buildMall({ city: 'ams', name: 'Magna Plaza' });        // scene description, see the contract in CLAUDE.md
//   const hotel = buildHotel({ tier: 'standard', city: 'ams', name: 'Hotel Gracht' });   // zones: lobby + room
//   const cafe = buildCafe({ city: 'par', name: 'Café du Coin' });       // also returns tables: [{ id, n, x, z, seatSpots }]
//   const depot = buildWarehouse({ city: 'ber' });                        // + makeParcel('A-17') -> THREE.Mesh (0.5 m box)
//
// Metres, +x east, +z south, y up. Everything is procedural: geometry from primitives merged per material, repeated
// furniture as InstancedMesh, textures painted on canvases. Every builder brings its own lights (outdoorLight: false).
// update(dt, t, playerPos, atmo?) opens the automatic doors within 3 m of the player and moves steps and belts;
// it allocates nothing. The real floor plans were not consulted: the layouts are approximations with the character
// of each place (materials, roof, signage), not surveys.

import * as THREE from '../three.js';
import { rng, clamp, lerp, hash, hexToRgb, mix, shade } from '../core/util.js';

const PI = Math.PI, HALF = PI / 2, TAU = PI * 2;
const V3 = THREE.Vector3, M4 = THREE.Matrix4;
const _a = new V3(), _b = new V3(), _d = new V3(), _s = new V3(), _c = new THREE.Color(), _nm = new THREE.Matrix3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new M4();
const UP = new V3(0, 1, 0);
const SANS = '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", Roboto, sans-serif';
const SERIF = 'Georgia, "Times New Roman", "Liberation Serif", "DejaVu Serif", serif';
const normAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const num = h => parseInt(h.slice(1), 16);

// ====================================================================== geometry kit
const G = { _: {} };
G.box = () => G._.b || (G._.b = new THREE.BoxGeometry(1, 1, 1));
G.plane = () => G._.p || (G._.p = new THREE.PlaneGeometry(1, 1));
G.cyl = (seg = 10, open = false) => G._['c' + seg + open] || (G._['c' + seg + open] = new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 1, open));
G.cone = (seg = 8) => G._['k' + seg] || (G._['k' + seg] = new THREE.ConeGeometry(0.5, 1, seg));
G.ball = (w = 6, h = 4) => G._['s' + w + h] || (G._['s' + w + h] = new THREE.SphereGeometry(0.5, w, h));

/** Collects triangles for one material. All `add*` calls take final (world) coordinates. */
class Batch {
  constructor() { this.p = []; this.nr = []; this.c = []; this.u = []; this.i = []; this.n = 0; }
  get tris() { return this.i.length / 3; }
  /** geo transformed by m. uv: [u0,v0,u1,v1] remaps the source UVs into an atlas cell; a number = tile size (m) for
   *  world-planar UVs. ao: 0..1 darkening of the lowest vertices (a cheap contact shadow). */
  add(geo, m, col = 0xffffff, uv = null, ao = 0) {
    const pa = geo.attributes.position.array, na = geo.attributes.normal.array, ua = geo.attributes.uv ? geo.attributes.uv.array : null;
    const e = m.elements, ne = _nm.getNormalMatrix(m).elements, cnt = pa.length / 3, base = this.n;
    _c.set(col); const cr = _c.r, cg = _c.g, cb = _c.b;
    let y0 = 0, yk = 0;
    if (ao) { if (!geo.boundingBox) geo.computeBoundingBox(); y0 = geo.boundingBox.min.y; yk = 1 / Math.max(1e-6, geo.boundingBox.max.y - y0); }
    const tile = typeof uv === 'number' ? uv : 0, rect = Array.isArray(uv) ? uv : null;
    for (let k = 0; k < cnt; k++) {
      const x = pa[k * 3], y = pa[k * 3 + 1], z = pa[k * 3 + 2];
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const ax = na[k * 3], ay = na[k * 3 + 1], az = na[k * 3 + 2];
      let nx = ne[0] * ax + ne[3] * ay + ne[6] * az, ny = ne[1] * ax + ne[4] * ay + ne[7] * az, nz = ne[2] * ax + ne[5] * ay + ne[8] * az;
      const il = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= il; ny *= il; nz *= il;
      this.p.push(wx, wy, wz); this.nr.push(nx, ny, nz);
      const f = ao ? 1 - ao * (1 - (y - y0) * yk) ** 2 : 1;
      this.c.push(cr * f, cg * f, cb * f);
      if (rect && ua) this.u.push(rect[0] + ua[k * 2] * (rect[2] - rect[0]), rect[1] + ua[k * 2 + 1] * (rect[3] - rect[1]));
      else if (tile) this._wuv(wx, wy, wz, nx, ny, nz, tile);
      else if (ua) this.u.push(ua[k * 2], ua[k * 2 + 1]); else this.u.push(0, 0);
    }
    const ia = geo.index ? geo.index.array : null;
    if (ia) for (let k = 0; k < ia.length; k++) this.i.push(base + ia[k]); else for (let k = 0; k < cnt; k++) this.i.push(base + k);
    this.n += cnt; return this;
  }
  _wuv(x, y, z, nx, ny, nz, tile) {
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    if (ay >= ax && ay >= az) this.u.push(x / tile, z / tile); else if (ax >= az) this.u.push(z / tile, y / tile); else this.u.push(x / tile, y / tile);
  }
  /** One flat quad, corners counter-clockwise seen from its front. uv rect maps a->(u0,v0) b->(u1,v0) c->(u1,v1) d->(u0,v1);
   *  a number = world-planar tile size. col may be an array of four colours (one per corner). */
  quad4(a, b, c, d, col = 0xffffff, uv = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const il = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= il; ny *= il; nz *= il;
    const base = this.n, pts = [a, b, c, d], rect = Array.isArray(uv) ? uv : null, multi = Array.isArray(col);
    if (!multi) _c.set(col);
    for (let k = 0; k < 4; k++) {
      const q = pts[k]; if (multi) _c.set(col[k]);
      this.p.push(q[0], q[1], q[2]); this.nr.push(nx, ny, nz); this.c.push(_c.r, _c.g, _c.b);
      if (rect) this.u.push(k === 1 || k === 2 ? rect[2] : rect[0], k >= 2 ? rect[3] : rect[1]);
      else if (uv) this._wuv(q[0], q[1], q[2], nx, ny, nz, uv); else this.u.push(0, 0);
    }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3); this.n += 4; return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nr, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i);
    return g;
  }
}

/** Walk mask on a 0.25 m grid: 0 walkable, 5 blocked. Starts fully blocked. */
function makeNav(x0, z0, x1, z1, cell = 0.25) {
  const w = Math.round((x1 - x0) / cell), h = Math.round((z1 - z0) / cell), data = new Uint8Array(w * h).fill(5);
  return {
    cell, ox: x0, oz: z0, w, h, data,
    /** v = 0 opens the cells lying fully inside the rectangle; v = 5 blocks every cell it touches. */
    fill(xa, za, xb, zb, v) {
      const E = 1e-6, f = v === 0;
      const i0 = Math.max(0, f ? Math.ceil((xa - x0) / cell - E) : Math.floor((xa - x0) / cell + E)), i1 = Math.min(w, f ? Math.floor((xb - x0) / cell + E) : Math.ceil((xb - x0) / cell - E));
      const j0 = Math.max(0, f ? Math.ceil((za - z0) / cell - E) : Math.floor((za - z0) / cell + E)), j1 = Math.min(h, f ? Math.floor((zb - z0) / cell + E) : Math.ceil((zb - z0) / cell - E));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) data[j * w + i] = v;
    },
    at(x, z) { const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell); return (i < 0 || j < 0 || i >= w || j >= h) ? 5 : data[j * w + i]; },
    /** The engine's rule: the cell and eight points 0.3 m around it are walkable. */
    free(x, z, r = 0.3) { if (this.at(x, z) !== 0) return false; for (let k = 0; k < 8; k++) if (this.at(x + Math.cos(k * PI / 4) * r, z + Math.sin(k * PI / 4) * r) !== 0) return false; return true; },
  };
}

/** Builder context: a transform stack, named batches per zone, and the walk mask. Primitive calls take local coordinates. */
function makeKit(nav) {
  const batches = new Map(), stack = [new M4()], yaws = [0];
  const K = {
    zone: 'main', M: stack[0], yaw: 0, batches, nav,
    push(x = 0, y = 0, z = 0, ry = 0) { const m = K.M.clone().multiply(new M4().makeRotationY(ry).setPosition(x, y, z)); stack.push(m); yaws.push(K.yaw + ry); K.M = m; K.yaw += ry; },
    pop() { stack.pop(); yaws.pop(); K.M = stack[stack.length - 1]; K.yaw = yaws[yaws.length - 1]; },
    /** Run fn in a frame moved to (x, y, z) and turned by ry (local +Z then points along (sin ry, cos ry)). */
    at(x, y, z, ry, fn) { K.push(x, y, z, ry); try { fn(); } finally { K.pop(); } },
    b(name) { const key = K.zone + ':' + name; let b = batches.get(key); if (!b) batches.set(key, b = new Batch()); return b; },
    xf(x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) { _e.set(rx, ry, rz, 'YXZ'); return _m.compose(_a.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)).premultiply(K.M); },
    /** Box with its centre at (x, z) and its BASE at y. o: { ry, rx, rz, uv, ao } */
    box(name, x, y, z, sx, sy, sz, col, o) { K.b(name).add(G.box(), K.xf(x, y + sy / 2, z, sx, sy, sz, o?.ry || 0, o?.rx || 0, o?.rz || 0), col, o?.uv, o?.ao); },
    /** Upright cylinder, base at y. o: { open, rx, rz, uv, ao } */
    cyl(name, x, y, z, r, h, col, seg = 10, o) { K.b(name).add(G.cyl(seg, !!o?.open), K.xf(x, y + h / 2, z, r * 2, h, r * 2, o?.ry || 0, o?.rx || 0, o?.rz || 0), col, o?.uv, o?.ao); },
    cone(name, x, y, z, r, h, col, seg = 8, o) { K.b(name).add(G.cone(seg), K.xf(x, y + h / 2, z, r * 2, h, r * 2, 0, o?.rx || 0, o?.rz || 0), col, null, o?.ao); },
    /** Cylinder between two points. */
    tube(name, ax, ay, az, bx, by, bz, r, col, seg = 5) { K.b(name).add(G.cyl(seg, true), tubeM(ax, ay, az, bx, by, bz, r).premultiply(K.M), col); },
    /** Upright rectangle centred at (x, y, z) whose front looks along (sin ry, cos ry). o: { rx, rz } */
    quad(name, x, y, z, w, h, ry, col = 0xffffff, uv = null, o) { K.b(name).add(G.plane(), K.xf(x, y, z, w, h, 1, ry, o?.rx || 0, o?.rz || 0), col, uv); },
    /** Flat rectangle w (local x) by d (local z) lying at height y, facing up; its picture is upright for someone looking along -Z (local). */
    flat(name, x, y, z, w, d, ry = 0, col = 0xffffff, uv = null) { K.b(name).add(G.plane(), K.xf(x, y, z, w, d, 1, ry, -HALF), col, uv); },
    ball(name, x, y, z, sx, sy, sz, col, o) { K.b(name).add(G.ball(), K.xf(x, y, z, sx, sy, sz), col, null, o?.ao); },
    quad4(name, a, b, c, d, col, uv) { const t = p => { _a.set(p[0], p[1], p[2]).applyMatrix4(K.M); return [_a.x, _a.y, _a.z]; }; K.b(name).quad4(t(a), t(b), t(c), t(d), col, uv); },
    /** Floor (facing up) and ceiling (facing down) rectangles. */
    floor(name, x0, z0, x1, z1, y, col, uv) { K.quad4(name, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], col, uv); },
    ceil(name, x0, z0, x1, z1, y, col, uv) { K.quad4(name, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], col, uv); },
    /** Local floor point to world [x, z]. */
    pt(x, z) { _a.set(x, 0, z).applyMatrix4(K.M); return [_a.x, _a.z]; },
    _rect(x0, z0, x1, z1, v) {
      const c = [K.pt(x0, z0), K.pt(x1, z0), K.pt(x1, z1), K.pt(x0, z1)];
      nav.fill(Math.min(c[0][0], c[1][0], c[2][0], c[3][0]), Math.min(c[0][1], c[1][1], c[2][1], c[3][1]), Math.max(c[0][0], c[1][0], c[2][0], c[3][0]), Math.max(c[0][1], c[1][1], c[2][1], c[3][1]), v);
    },
    block(x0, z0, x1, z1) { K._rect(x0, z0, x1, z1, 5); },
    open(x0, z0, x1, z1) { K._rect(x0, z0, x1, z1, 0); },
    /** Soft dark patch on the floor under furniture. */
    shadow(x, z, w, d, ry = 0) { K.flat('shadow', x, 0.012, z, w, d, ry, 0xffffff, [0, 0, 1, 1]); },
  };
  return K;
}
function tubeM(ax, ay, az, bx, by, bz, r) {
  _a.set(ax, ay, az); _b.set(bx, by, bz); const len = _a.distanceTo(_b);
  _d.subVectors(_b, _a).normalize(); _q.setFromUnitVectors(UP, _d);
  return _m.compose(_a.add(_b).multiplyScalar(0.5), _q, _s.set(r * 2, len, r * 2));
}
/** Geometry made with a private kit (for InstancedMesh). fn(K) draws into batch 'g' around the origin. */
function partGeometry(fn) { const K = makeKit(makeNav(0, 0, 1, 1)); fn(K); return K.b('g').geometry(); }

// ====================================================================== canvases and textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function ctex(c, o = {}) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = o.aniso ?? 4;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const rgb = (h, t = 0) => { const [r, g, b] = hexToRgb(h); return `rgb(${clamp(r + t, 0, 255) | 0},${clamp(g + t, 0, 255) | 0},${clamp(b + t, 0, 255) | 0})`; };
const rgbaS = (h, a) => { const [r, g, b] = hexToRgb(h); return `rgba(${r},${g},${b},${a})`; };
function speckle(g, x, y, w, h, n, r, cols, a0, a1, s0 = 0.6, s1 = 1.7) {
  for (let i = 0; i < n; i++) { g.globalAlpha = a0 + r() * (a1 - a0); g.fillStyle = cols[(r() * cols.length) | 0]; const s = s0 + r() * (s1 - s0); g.fillRect(x + r() * w, y + r() * h, s, s); }
  g.globalAlpha = 1;
}
const cR = (g, x, y, w, h, r = 0) => { g.beginPath(); if (r && g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); };
const cO = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
const cP = (g, pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill(); };

/** Tiled stone or timber floor. o: { n, nx, cols, pat(i,j) -> colour index, stagger, vary, veins, vein, joint, jw, specks, seed, S, extra } */
function texTiles(o) {
  const S = o.S || 1024, c = canvas(S, S), g = c.getContext('2d'), r = rng(o.seed || 3), n = o.n, nx = o.nx || n, tw = S / nx, th = S / n;
  for (let j = 0; j < n; j++) {
    const off = o.stagger && (j & 1) ? tw / 2 : 0;
    for (let i = -1; i < nx; i++) { g.fillStyle = rgb(o.cols[o.pat ? o.pat((i + nx) % nx, j) : 0], (r() - 0.5) * (o.vary ?? 12)); g.fillRect(i * tw + off, j * th, tw + 0.5, th + 0.5); }
  }
  g.lineCap = 'round';
  for (let k = 0; k < (o.veins || 0); k++) {
    const x = r() * S, y = r() * S, l = S * (0.1 + r() * 0.3), a = r() * TAU;
    g.strokeStyle = rgbaS(o.vein || '#ffffff', 0.05 + r() * 0.13); g.lineWidth = 0.6 + r() * 2.2; g.beginPath(); g.moveTo(x, y);
    g.bezierCurveTo(x + Math.cos(a) * l * 0.3 + (r() - 0.5) * 40, y + Math.sin(a) * l * 0.3 + (r() - 0.5) * 40, x + Math.cos(a) * l * 0.7 + (r() - 0.5) * 40, y + Math.sin(a) * l * 0.7 + (r() - 0.5) * 40, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  speckle(g, 0, 0, S, S, o.specks ?? 16000, r, o.speck || ['#ffffff', '#6d6d6d', '#a9a9a9'], 0.03, 0.12);
  g.strokeStyle = o.joint || 'rgba(60,60,60,0.5)'; g.lineWidth = o.jw || 1.4; g.beginPath();
  for (let j = 0; j <= n; j++) { g.moveTo(0, j * th); g.lineTo(S, j * th); }
  for (let j = 0; j < n; j++) { const off = o.stagger && (j & 1) ? tw / 2 : 0; for (let i = 0; i <= nx; i++) { g.moveTo(i * tw + off, j * th); g.lineTo(i * tw + off, (j + 1) * th); } }
  g.stroke();
  if (o.extra) o.extra(g, S, r);
  return ctex(c, { repeat: true, aniso: 8 });
}
/** Mottled plain surface: plaster, concrete, marble, carpet. o: { S, base, cols, blots, specks, extra(g, S, r), seed, aniso } */
function texMottle(o) {
  const S = o.S || 512, c = canvas(S, S), g = c.getContext('2d'), r = rng(o.seed || 5);
  g.fillStyle = o.base; g.fillRect(0, 0, S, S);
  for (let i = 0; i < (o.blots ?? 160); i++) { g.globalAlpha = 0.03 + r() * 0.05; g.fillStyle = o.cols[(r() * o.cols.length) | 0]; const s = S * (0.04 + r() * 0.16); g.beginPath(); g.ellipse(r() * S, r() * S, s, s * (0.3 + r() * 0.5), r() * 3, 0, 7); g.fill(); }
  g.globalAlpha = 1; speckle(g, 0, 0, S, S, o.specks ?? 6000, r, o.cols, 0.05, 0.18);
  if (o.extra) o.extra(g, S, r);
  return ctex(c, { repeat: true, aniso: o.aniso ?? 4 });
}
const texPlaster = () => texMottle({ S: 256, base: '#f3f1ec', cols: ['#e2dfd8', '#ffffff', '#d6d2c9'], blots: 90, specks: 2600, seed: 8 });
const texConcrete = () => texMottle({ base: '#b5b3ac', cols: ['#8d8c86', '#d0cfc8', '#77766f'], specks: 9000, seed: 6, aniso: 8, extra: (g, S, r) => {
  g.fillStyle = 'rgba(70,70,66,0.16)'; for (let y = 0; y < S; y += 32) g.fillRect(0, y + (r() * 3 | 0), S, 1.5);            // board marks
  g.fillStyle = 'rgba(48,48,46,0.6)'; g.fillRect(0, 0, S, 2.5); g.fillRect(0, 0, 2.5, S);                                   // panel joints
  g.fillStyle = 'rgba(40,40,38,0.55)'; for (const [x, y] of [[64, 96], [448, 96], [64, 416], [448, 416]]) cO(g, x, y, 5);    // tie holes
} });
const texMarble = (base, vein, seed = 12) => texMottle({ S: 1024, base, cols: [shade(base, -0.12), shade(base, 0.5), vein], blots: 240, specks: 5000, seed, aniso: 8, extra: (g, S, r) => {
  g.lineCap = 'round';
  for (let k = 0; k < 70; k++) {
    let x = r() * S, y = r() * S, a = r() * TAU; g.strokeStyle = rgbaS(vein, 0.08 + r() * 0.3); g.lineWidth = 0.5 + r() * r() * 4; g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 9; s++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * 38; y += Math.sin(a) * 38; g.lineTo(x, y); } g.stroke();
  }
  g.strokeStyle = 'rgba(60,60,60,0.35)'; g.lineWidth = 1.5; g.strokeRect(0, 0, S, S); g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, S); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.stroke();
} });
const texCarpet = (base, alt, seed = 14) => texMottle({ S: 256, base, cols: [shade(base, -0.25), shade(base, 0.2), alt], blots: 0, specks: 15000, seed, extra: (g, S) => {
  g.strokeStyle = rgbaS(alt, 0.5); g.lineWidth = 3; g.beginPath();
  for (let k = -S; k < S * 2; k += 64) { g.moveTo(k, 0); g.lineTo(k + S, S); g.moveTo(k + S, 0); g.lineTo(k, S); } g.stroke();
} });
/** Timber with the grain along u. rows: boards per tile. */
function texWood(base = '#b08250', rows = 8, seed = 23) {
  const S = 512, c = canvas(S, S), g = c.getContext('2d'), r = rng(seed), rh = S / rows;
  for (let j = 0; j < rows; j++) { g.fillStyle = rgb(base, (r() - 0.5) * 26); g.fillRect(0, j * rh, S, rh + 1); }
  for (let i = 0; i < 900; i++) { const y = r() * S, x = r() * S, l = 40 + r() * 200; g.strokeStyle = r() < 0.5 ? rgbaS(shade(base, -0.5), 0.05 + r() * 0.14) : rgbaS(shade(base, 0.45), 0.04 + r() * 0.1); g.lineWidth = 0.6 + r() * 1.4; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + l * 0.3, y + (r() - 0.5) * 3, x + l * 0.7, y + (r() - 0.5) * 3, x + l, y + (r() - 0.5) * 2); g.stroke(); }
  g.fillStyle = rgbaS(shade(base, -0.7), 0.5); for (let j = 0; j < rows; j++) g.fillRect(0, j * rh, S, 2);
  g.fillStyle = rgbaS(shade(base, 0.6), 0.2); for (let j = 0; j < rows; j++) g.fillRect(0, j * rh + 2, S, 1.5);
  return ctex(c, { repeat: true, aniso: 8 });
}
/** Brick in stretcher bond, one tile = 2 m (courses of 6.25 cm). o: { a, b, mortar, bands: pale stone courses every metre, stone } */
function texBrick(o = {}) {
  const S = 512, c = canvas(S, S), g = c.getContext('2d'), r = rng(o.seed || 9), rows = 32, rh = S / rows, bw = 64;
  g.fillStyle = o.mortar || '#b3a797'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < rows; j++) {
    if (o.bands && j % 16 < 2) { g.fillStyle = rgb(o.stone || '#d9cfb9', (r() - 0.5) * 8); g.fillRect(0, j * rh, S, rh); continue; }
    const off = (j & 1) ? bw / 2 : 0;
    for (let x = -bw; x < S; x += bw) { g.fillStyle = mix(o.a || '#8f4a35', o.b || '#6a3325', r()); g.fillRect(x + off + 1, j * rh + 1, bw - 2, rh - 2); }
  }
  if (o.bands) { g.fillStyle = 'rgba(60,50,40,0.35)'; for (const j of [0, 2, 16, 18]) g.fillRect(0, j * rh, S, 1.2); for (let x = 0; x < S; x += 128) { g.fillRect(x, 0, 1.2, rh * 2); g.fillRect(x + 64, 16 * rh, 1.2, rh * 2); } }
  speckle(g, 0, 0, S, S, 9000, r, ['#3a2a22', '#c9b8a4', '#7a5a48'], 0.04, 0.16);
  return ctex(c, { repeat: true, aniso: 8 });
}
/** Corrugated sheet (ribs run along v). */
function texRibbed(base = '#b9bdc0') {
  const c = canvas(64, 64), g = c.getContext('2d');
  for (let x = 0; x < 64; x++) { const t = Math.sin(x / 64 * TAU * 4); g.fillStyle = rgb(base, t * 26 - 6); g.fillRect(x, 0, 1, 64); }
  return ctex(c, { repeat: true });
}
/** Soft round shadow (alpha only). */
function texBlob() {
  const c = canvas(64, 64), g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.62)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.34)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return ctex(c);
}
/** Glazed roof seen from below: bright panes between bars. o: { pane, pane2, bar, nx, ny, bw, deco } */
function texGlazing(o = {}) {
  const S = 256, c = canvas(S, S), g = c.getContext('2d'), nx = o.nx || 2, ny = o.ny || 2, gr = g.createLinearGradient(0, 0, S, S);
  gr.addColorStop(0, o.pane || '#eef5fb'); gr.addColorStop(1, o.pane2 || o.pane || '#d6e6f4'); g.fillStyle = gr; g.fillRect(0, 0, S, S);
  if (o.deco) o.deco(g, S);
  g.fillStyle = o.bar || '#3c4046'; const bw = o.bw || 7;
  for (let i = 0; i <= nx; i++) g.fillRect(i * S / nx - bw / 2, 0, bw, S);
  for (let j = 0; j <= ny; j++) g.fillRect(0, j * S / ny - bw / 2, S, bw);
  return ctex(c, { repeat: true, aniso: 8 });
}
/** Grooved tread of an escalator step or a conveyor belt surface. */
function texTread(belt = false) {
  const c = canvas(64, 64), g = c.getContext('2d');
  g.fillStyle = belt ? '#232427' : '#3a3d42'; g.fillRect(0, 0, 64, 64);
  if (belt) { g.fillStyle = '#34363a'; for (let y = 0; y < 64; y += 16) g.fillRect(0, y, 64, 2); g.fillStyle = '#18191b'; for (let y = 2; y < 64; y += 16) g.fillRect(0, y, 64, 1.5); g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(8, 30, 20, 3); }
  else { g.fillStyle = '#1d1f22'; for (let y = 0; y < 64; y += 4) g.fillRect(0, y, 64, 1.6); g.fillStyle = '#d9b51c'; g.fillRect(0, 0, 3, 64); g.fillRect(61, 0, 3, 64); g.fillRect(0, 0, 64, 2); g.fillRect(0, 62, 64, 2); }
  return ctex(c, { repeat: true });
}

/** Shelf-packed pages of painted cells (signs, shop displays, posters). cell(key, w, h, draw) -> { page, uv, a } (a = width / height). */
class Atlas {
  constructor(bg = '#101114', size = 1024) { this.S = size; this.bg = bg; this.pages = []; this.cache = new Map(); }
  cell(key, w, h, draw) {
    if (key && this.cache.has(key)) return this.cache.get(key);
    const S = this.S; w = Math.min(S - 4, Math.ceil(w)); h = Math.min(S - 4, Math.ceil(h)); const W = w + 4, H = h + 4;
    let p = null, sh = null;
    for (const q of this.pages) { sh = q.shelves.find(s => s.h === H && s.x + W <= S); if (sh) { p = q; break; } }
    if (!sh) {
      p = this.pages.find(q => q.y + H <= S);
      if (!p) { const c = canvas(S, S), g = c.getContext('2d'); g.fillStyle = this.bg; g.fillRect(0, 0, S, S); p = { c, g, y: 0, shelves: [], i: this.pages.length }; this.pages.push(p); }
      sh = { y: p.y, h: H, x: 0 }; p.shelves.push(sh); p.y += H;
    }
    const x = sh.x + 2, y = sh.y + 2; sh.x += W;
    const g = p.g; g.save(); g.beginPath(); g.rect(x - 2, y - 2, W, H); g.clip(); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.translate(x, y); draw(g, w, h); g.restore();
    const cell = { page: p.i, uv: [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S], w, h, a: w / h };
    if (key) this.cache.set(key, cell);
    return cell;
  }
}
const _mc = (() => { let g = null; return () => g || (g = canvas(8, 8).getContext('2d')); })();
function textW(txt, px, weight = 'bold', font = SANS) { const g = _mc(); g.font = `${weight} ${px}px ${font}`; return g.measureText(txt).width; }
/** Text squeezed horizontally when it is wider than maxW. align: 'left' | 'center' | 'right'. */
function fitText(g, txt, x, y, maxW, px, color, weight = 'bold', align = 'left', font = SANS) {
  g.font = `${weight} ${px}px ${font}`; const mw = g.measureText(txt).width, sc = Math.min(1, maxW / Math.max(1, mw));
  g.save(); g.translate(x, y); g.scale(sc, 1); g.fillStyle = color; g.textAlign = align; g.fillText(txt, 0, 0); g.restore();
  return Math.min(mw, maxW);
}
/** WC pictogram (man and woman) in a w x w box. */
function drawWC(g, x, y, w, fg) {
  g.save(); g.translate(x, y); g.scale(w / 160, w / 160); g.fillStyle = fg;
  cO(g, 50, 38, 12); cR(g, 37, 54, 26, 46, 6); cR(g, 39, 96, 10, 40, 3); cR(g, 51, 96, 10, 40, 3);
  cO(g, 110, 38, 12); cP(g, [[110, 52], [133, 104], [87, 104]]); cR(g, 100, 102, 8, 34, 3); cR(g, 112, 102, 8, 34, 3); cR(g, 78.5, 28, 3, 108);
  g.restore();
}

// ====================================================================== scene assembly
const std = o => new THREE.MeshStandardMaterial(o), unlit = o => new THREE.MeshBasicMaterial({ toneMapped: false, ...o });
function baseMat(S, name) {
  if (name.startsWith('sign')) return unlit({ map: (S.texs[name] = ctex(S.atlas.pages[+name.slice(4)].c, { aniso: 8 })) });
  switch (name) {
    case 'matte': return std({ vertexColors: true, roughness: 0.88 });
    case 'satin': return std({ vertexColors: true, roughness: 0.4 });
    case 'metal': return std({ vertexColors: true, roughness: 0.3, metalness: 0.85 });
    case 'plaster': return std({ vertexColors: true, map: S.tex('plaster', texPlaster), roughness: 0.93 });
    case 'glass': return std({ color: 0xc4dbe4, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
    case 'glow': return unlit({ vertexColors: true });
    case 'mirror': return std({ color: 0xe6edf0, roughness: 0.03, metalness: 1 });
    case 'shadow': return new THREE.MeshBasicMaterial({ map: S.tex('blob', texBlob), color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  throw new Error('interiors_city: unknown material ' + name);
}
/** Kit, lazily made textures and materials, zone groups and the lists of the scene contract. */
function makeScene(id, x0, z0, x1, z1, zones = ['main']) {
  const nav = makeNav(x0, z0, x1, z1), K = makeKit(nav), group = new THREE.Group(); group.name = id;
  const S = { id, nav, K, group, zones: {}, atlas: new Atlas(), texs: {}, mats: {}, pois: [], seats: [], spawns: {}, npcSpots: [], tick: [] };
  for (const z of zones) { const g = new THREE.Group(); g.name = id + ':' + z; group.add(g); S.zones[z] = g; }
  K.zone = zones[0];
  S.tex = (name, make) => S.texs[name] || (S.texs[name] = make());
  S.mat = name => S.mats[name] || (S.mats[name] = baseMat(S, name));
  S.def = (name, m) => (S.mats[name] = m);
  /** Textured lit material with vertex tint and world-planar UVs. */
  S.surf = (name, make, o = {}) => S.def(name, std({ vertexColors: true, map: S.tex(name, make), roughness: 0.9, ...o }));
  S.poi = (pid, t, n, x, z, r = 1.4, data) => { const p = { id: pid, t, n, x, z, r }; if (data) p.data = data; S.pois.push(p); return p; };
  S.seat = (sid, x, z, rot, y = 0.45) => { S.seats.push({ id: sid, x, z, y, rot: normAngle(rot) }); };
  S.npc = (role, x, z, rot = 0, o) => { const s = { role, x, z, rot: normAngle(rot), ...o }; S.npcSpots.push(s); return s; };
  /** One InstancedMesh from a list of matrices. */
  S.inst = (zone, geo, mat, list, name = 'instances') => {
    const im = new THREE.InstancedMesh(geo, typeof mat === 'string' ? S.mat(mat) : mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m)); im.instanceMatrix.needsUpdate = true; im.frustumCulled = false; im.name = name; S.zones[zone].add(im); return im;
  };
  S.light = (zone, l) => { S.zones[zone].add(l); return l; };
  /** Painted cell in the picture atlas and a quad showing it. */
  S.cell = (key, w, h, draw) => S.atlas.cell(key, w, h, draw);
  /** Text plate: o { bg, fg, px, font, weight, pad, h, w, sub, subFg, line (accent colour under the text) } */
  S.label = (text, o = {}) => {
    const px = o.px || 96, font = o.font || SANS, weight = o.weight || 'bold', pad = o.pad ?? 26, h = o.h || Math.round(px * (o.sub ? 2.15 : 1.5));
    const w = o.w || Math.min(1016, Math.max(textW(text, px, weight, font), o.sub ? textW(o.sub, px * 0.52, weight, font) : 0) + pad * 2);
    return S.cell('L|' + text + '|' + (o.sub || '') + '|' + (o.bg || '') + (o.fg || '') + px + font, w, h, (g, cw, ch) => {
      g.fillStyle = o.bg || '#101114'; g.fillRect(-2, -2, cw + 4, ch + 4);
      fitText(g, text, cw / 2, o.sub ? px * 1.02 : ch / 2 + px * 0.35, cw - pad * 2, px, o.fg || '#ffffff', weight, 'center', font);
      if (o.sub) fitText(g, o.sub, cw / 2, px * 1.78, cw - pad * 2, px * 0.52, o.subFg || o.fg || '#ffd200', weight, 'center', font);
      if (o.line) { g.fillStyle = o.line; g.fillRect(pad, ch - 9, cw - pad * 2, 5); }
    });
  };
  /** Upright picture of height hgt (width from the cell's aspect, at most maxW), front along (sin ry, cos ry). */
  S.sign = (c, x, y, z, hgt, ry, maxW = 0) => { let w = hgt * c.a, h = hgt; if (maxW && w > maxW) { h *= maxW / w; w = maxW; } K.quad('sign' + c.page, x, y, z, w, h, ry, 0xffffff, c.uv); return w; };
  S.pic = (c, x, y, z, w, h, ry) => K.quad('sign' + c.page, x, y, z, w, h, ry, 0xffffff, c.uv);
  return S;
}
/** Turn the batches into one mesh per zone and material. */
function assemble(S) {
  for (const [key, b] of S.K.batches) {
    if (!b.n) continue;
    const k = key.indexOf(':'), zone = key.slice(0, k), name = key.slice(k + 1);
    const mesh = new THREE.Mesh(b.geometry(), S.mat(name)); mesh.name = key; mesh.matrixAutoUpdate = false;
    if (name === 'glass') mesh.renderOrder = 3; else if (name === 'shadow') mesh.renderOrder = 1;
    if (name === 'floor' && S.reflective !== false) mesh.userData.reflective = true;
    S.zones[zone].add(mesh);
  }
  S.K.batches.clear();
}
/** The object the engine receives. */
function finish(S, extra) {
  assemble(S);
  const { nav } = S, tick = S.tick;
  return {
    id: S.id, kind: 'interior', group: S.group, outdoorLight: false, surface: 'stone', ceiling: 3,
    nav: { cell: nav.cell, ox: nav.ox, oz: nav.oz, w: nav.w, h: nav.h, data: nav.data },
    pois: S.pois, spawns: S.spawns, seats: S.seats, npcSpots: S.npcSpots,
    ...extra,
    update(dt = 0, t = 0, playerPos = null, atmo = null) { for (let i = 0; i < tick.length; i++) tick[i](dt, t, playerPos, atmo); },
    dispose() {
      S.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
      for (const k in S.mats) S.mats[k].dispose();
      for (const k in S.texs) S.texs[k].dispose();
      S.group.removeFromParent(); tick.length = 0;
    },
  };
}
/** Hemisphere light, one unshadowed key light from above and optional lamps. Returns the hemisphere light. */
function lightRig(S, zone, o = {}) {
  const hemi = S.light(zone, new THREE.HemisphereLight(o.sky ?? 0xfff6e8, o.ground ?? 0x8c8478, o.hemi ?? 1.5));
  const key = new THREE.DirectionalLight(o.keyCol ?? 0xfff4e2, o.key ?? 1.1); key.position.set(o.kx ?? 6, 20, o.kz ?? 9); key.target.position.set(0, 0, 0);
  S.light(zone, key); S.light(zone, key.target);
  for (const [x, y, z, col, int, dist] of o.lamps || []) { const p = new THREE.PointLight(col, int, dist, 1.6); p.position.set(x, y, z); S.light(zone, p); }
  return hemi;
}
/** Street seen through an entrance or a window: sky, a row of house fronts, pavement. Painted per city. */
const STREET = {
  ams: { sky: ['#9cc3e6', '#dbe9f2'], walls: ['#7b4a36', '#8f5a3c', '#5e3a2c', '#a0694a', '#6b4433'], trim: '#efe9dc', gable: 1 },
  cph: { sky: ['#a3c6e4', '#e2edf3'], walls: ['#d8a33c', '#c5533d', '#e3c9a0', '#7f9db0', '#cf7f3a'], trim: '#f3efe6', gable: 0 },
  bru: { sky: ['#a9c2d8', '#e3e9ee'], walls: ['#cdbf9f', '#b9a888', '#d9cdb2', '#a59676'], trim: '#eee7d6', gable: 1 },
  ber: { sky: ['#a6c0da', '#dfe7ee'], walls: ['#c9c4b8', '#b4b0a6', '#d6d0c2', '#9a968c'], trim: '#ecebe6', gable: 0 },
  par: { sky: ['#a8c8e8', '#e6eef4'], walls: ['#d9cfb8', '#cfc4ab', '#e2d9c4'], trim: '#f1ecdf', gable: 0, mansard: '#5a6068' },
};
function paintStreet(g, w, h, city, seed = 3) {
  const st = STREET[city] || STREET.ams, r = rng(seed + hash(city) % 97), sky = g.createLinearGradient(0, 0, 0, h * 0.7);
  sky.addColorStop(0, st.sky[0]); sky.addColorStop(1, st.sky[1]); g.fillStyle = sky; g.fillRect(-2, -2, w + 4, h + 4);
  const gy = h * 0.8; let x = -10;
  while (x < w) {
    const bw = w * (0.11 + r() * 0.09), bh = h * (0.46 + r() * 0.2), top = gy - bh, col = st.walls[(r() * st.walls.length) | 0];
    g.fillStyle = col; g.fillRect(x, top, bw, bh);
    if (st.gable && r() < 0.8) { g.beginPath(); g.moveTo(x, top); g.lineTo(x + bw * 0.5, top - bw * (0.3 + r() * 0.25)); g.lineTo(x + bw, top); g.fill(); }
    if (st.mansard) { g.fillStyle = st.mansard; g.fillRect(x, top - h * 0.07, bw, h * 0.075); g.fillStyle = col; }
    const cols = Math.max(2, Math.round(bw / (w * 0.035))), rows = Math.max(3, Math.round(bh / (h * 0.14)));
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const wx = x + (i + 0.22) * bw / cols, wy = top + (j + 0.25) * bh / rows, ww = bw / cols * 0.56, wh = bh / rows * 0.58;
      g.fillStyle = st.trim; g.fillRect(wx - 1.5, wy - 1.5, ww + 3, wh + 3);
      g.fillStyle = j === rows - 1 ? '#3b3329' : (r() < 0.25 ? '#5d6f7d' : '#2f3c48'); g.fillRect(wx, wy, ww, wh);
      g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(wx, wy, ww, wh * 0.3);
    }
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + bw - 2, top, 2, bh);
    x += bw;
  }
  g.fillStyle = '#8d8a84'; g.fillRect(-2, gy, w + 4, h - gy + 2); g.fillStyle = '#6f6d69'; g.fillRect(-2, gy + (h - gy) * 0.3, w + 4, (h - gy) * 0.22);
  g.fillStyle = 'rgba(255,255,255,0.5)'; for (let k = 0; k < w; k += 46) g.fillRect(k, gy + (h - gy) * 0.4, 22, 2);
  for (let k = 0; k < 4; k++) { const tx = w * (0.1 + 0.27 * k + r() * 0.05), s = h * 0.085; g.fillStyle = '#4b3a2a'; g.fillRect(tx - 1.5, gy - s * 2.2, 3, s * 2.2); g.fillStyle = k % 2 ? '#5f7f3f' : '#4d7038'; cO(g, tx, gy - s * 2.6, s); cO(g, tx - s * 0.7, gy - s * 2.1, s * 0.7); cO(g, tx + s * 0.7, gy - s * 2.2, s * 0.75); }
}
/** Unlit material for everything seen outside (door, windows). Its brightness follows the hour: tick dims it at night. */
function outsideMat(S, name, tex) {
  const m = S.def(name, unlit({ map: tex })); let last = -1;
  S.tick.push((dt, t, p, atmo) => { const n = atmo && typeof atmo.night === 'number' ? atmo.night : 0; if (Math.abs(n - last) > 0.01) { last = n; m.color.setRGB(1 - 0.86 * n, 1 - 0.82 * n, 1 - 0.7 * n); } });
  return m;
}

/**
 * Automatic double sliding door. The opening lies along local x around (x, z); the room is on the side the door "looks"
 * at, (sin ry, cos ry). The two leaves part when the player is within 3 m. o: { w: clear width, h, frame, zone, mat }
 */
function slidingDoor(S, x, z, ry, o = {}) {
  const K = S.K, w = o.w || 3.2, h = o.h || 2.45, lw = w / 2, col = o.frame ?? 0x2b2e33, zone = o.zone || K.zone;
  K.at(x, 0, z, ry, () => {
    K.box('metal', 0, h, 0, w * 2 + 0.3, 0.24, 0.22, col);                                         // header with the drive
    for (const s of [-1, 1]) {
      K.box('metal', s * (w + 0.1), 0, 0, 0.1, h, 0.16, col); K.box('metal', s * lw, 0, 0.05, 0.07, h, 0.08, col);
      K.quad('glass', s * (lw + lw / 2 + 0.03), h / 2, 0.06, lw, h, 0);                           // fixed side lights the leaves park behind
      K.box('metal', s * (lw + lw / 2 + 0.03), 0, 0.06, lw, 0.1, 0.04, col);
    }
    K.box('matte', 0, h - 0.02, 0.14, 0.16, 0.07, 0.06, 0x15171a);                                  // sensor
    K.box('metal', 0, 0, 0, w * 2, 0.012, 0.2, 0x8a8f94);                                           // threshold
  });
  const frame = partGeometry(k => {
    for (const s of [-1, 1]) k.box('g', s * (lw / 2 - 0.035), 0, 0, 0.07, h - 0.04, 0.045, col);
    k.box('g', 0, 0, 0, lw, 0.14, 0.045, col); k.box('g', 0, h - 0.11, 0, lw, 0.07, 0.045, col); k.box('g', 0, 1.02, 0, lw - 0.1, 0.05, 0.02, 0xd8dadc);
  });
  const pane = new THREE.PlaneGeometry(lw - 0.12, h - 0.2); pane.translate(0, h / 2 + 0.02, 0);
  const mats = [new M4(), new M4()], frames = S.inst(zone, frame, 'metal', mats, 'door-frames'), panes = S.inst(zone, pane, 'glass', mats, 'door-glass'); panes.renderOrder = 4;
  const cs = Math.cos(ry), sn = Math.sin(ry), m = new M4().makeRotationY(ry);
  let k = -1, want = 0;
  const put = () => {
    const e = k * k * (3 - 2 * k);
    for (let i = 0; i < 2; i++) { const lx = (i ? 1 : -1) * (lw / 2 + e * (lw - 0.02)); m.elements[12] = x + lx * cs - 0.04 * sn; m.elements[13] = 0.012; m.elements[14] = z - lx * sn - 0.04 * cs; frames.setMatrixAt(i, m); panes.setMatrixAt(i, m); }
    frames.instanceMatrix.needsUpdate = true; panes.instanceMatrix.needsUpdate = true;
  };
  k = 0; put();
  const door = { open: 0 };
  S.tick.push((dt, t, p) => {
    want = p && (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < 9 ? 1 : 0;
    if (k !== want) { k = want > k ? Math.min(1, k + dt * 1.5) : Math.max(0, k - dt * 1.1); door.open = k; put(); }
  });
  return door;
}

// ====================================================================== shared furniture
function plant(K, x, z, s = 1, pot = 0x5b5f63, seed = 0) {
  const r = rng(Math.round(x * 31 + z * 17) + 99 + seed);
  K.cyl('matte', x, 0, z, 0.3 * s, 0.5 * s, pot, 8, { ao: 0.3 });
  K.cyl('matte', x, 0.5 * s, z, 0.03 * s, 0.5 * s, 0x4a3b2a, 4, { open: true });
  for (let i = 0; i < 5; i++) K.ball('matte', x + (r() - 0.5) * 0.5 * s, (0.95 + r() * 0.75) * s, z + (r() - 0.5) * 0.5 * s, (0.55 + r() * 0.35) * s, (0.6 + r() * 0.45) * s, (0.55 + r() * 0.35) * s, r() < 0.5 ? 0x3c6a37 : 0x5a8a41, { ao: 0.45 });
  K.shadow(x, z, 1.3 * s, 1.3 * s); K.block(x - 0.32 * s, z - 0.32 * s, x + 0.32 * s, z + 0.32 * s);
}
/** Indoor tree in a square planter of side p. */
function tree(K, x, z, hgt = 5, p = 1.2, pot = 0x6b6f73, leaf = [0x3f6b34, 0x587f3a]) {
  const r = rng(Math.round(x * 13 + z * 7) + 5);
  K.box('matte', x, 0, z, p, 0.5, p, pot, { ao: 0.3 }); K.box('matte', x, 0.5, z, p - 0.12, 0.03, p - 0.12, 0x3a2f24);
  K.cyl('matte', x, 0.5, z, 0.07, hgt * 0.55, 0x5b4632, 5, { open: true });
  for (let i = 0; i < 7; i++) { const a = r() * TAU, d = r() * hgt * 0.14, s = hgt * (0.2 + r() * 0.14); K.ball('matte', x + Math.cos(a) * d, hgt * (0.58 + r() * 0.3), z + Math.sin(a) * d, s, s * 0.9, s, leaf[i & 1], { ao: 0.4 }); }
  K.shadow(x, z, p * 2, p * 2); K.block(x - p / 2, z - p / 2, x + p / 2, z + p / 2);
}
/** Slab bench along local x, sitter looks along local +z. onSeat(i, wx, wz, yaw) gets world seat centres. */
function bench(K, x, z, ry, len, o = {}, onSeat) {
  K.at(x, 0, z, ry, () => {
    const top = o.top ?? 0xb98a55, leg = o.leg ?? 0x2f3236, n = Math.max(1, Math.round(len / 0.62));
    K.box(o.mat || 'satin', 0, 0.4, 0, len, 0.06, 0.48, top);
    for (const s of [-1, 1]) K.box('metal', s * (len / 2 - 0.22), 0, 0, 0.06, 0.4, 0.42, leg, { ao: 0.3 });
    if (o.back) { K.box(o.mat || 'satin', 0, 0.56, -0.24, len, 0.34, 0.04, top, { rx: -0.14 }); for (const s of [-1, 1]) K.box('metal', s * (len / 2 - 0.22), 0.4, -0.23, 0.05, 0.5, 0.04, leg, { rx: -0.14 }); }
    K.shadow(0, 0, len + 0.5, 1.0); K.block(-len / 2, -0.26, len / 2, 0.24);
    if (onSeat) for (let i = 0; i < n; i++) { const [wx, wz] = K.pt((i - (n - 1) / 2) * (len / n), 0.02); onSeat(i, wx, wz, K.yaw); }
  });
}
/** Chair for InstancedMesh: origin on the floor under the seat, sitter looks along +z. */
function chairGeometry(seat = 0x7a5a3c, leg = 0x26282b, soft = 0) {
  return partGeometry(k => {
    k.box('g', 0, 0.42, 0, 0.42, 0.045, 0.42, seat); k.box('g', 0, 0.52, -0.2, 0.4, 0.38, 0.035, seat, { rx: -0.12 });
    if (soft) k.box('g', 0, 0.455, 0.01, 0.38, 0.04, 0.37, soft);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('g', sx * 0.18, 0, sz * 0.18, 0.03, 0.42, 0.03, leg);
  });
}
/** Table for InstancedMesh: top w x d at height 0.74 on a pedestal. */
function tableGeometry(w = 0.8, d = 0.8, top = 0xd9d2c4, leg = 0x26282b, round = false) {
  return partGeometry(k => {
    if (round) k.cyl('g', 0, 0.71, 0, w / 2, 0.035, top, 14); else k.box('g', 0, 0.71, 0, w, 0.035, d, top);
    k.cyl('g', 0, 0.02, 0, 0.035, 0.7, leg, 6, { open: true }); k.cyl('g', 0, 0, 0, Math.min(w, d) * 0.3, 0.025, leg, 10);
  });
}

// ====================================================================== painted shop displays
// One bay of lit shelving = 3.2 m x 2.4 m on 512 x 384 px. Used behind counters and along shop walls.
const BAY = {
  market: { wall: ['#e3e7e8', '#f4f6f6'], shelf: '#c2c8cc', rows: 5, item: 'can', pal: ['#e23b2e', '#f2c230', '#2e9e5b', '#1f66c1', '#f08a2a', '#ffffff', '#7ac1e8', '#8a4fb0'] },
  clothes: { wall: ['#ebe3d4', '#f7f2e8'], shelf: '#b99a70', rows: 4, item: 'fold', pal: ['#2f4a6b', '#c9b79a', '#8a2f3a', '#e8e2d6', '#3f5a47', '#d9a441', '#1f2226', '#b7c7d6'] },
  shoes: { wall: ['#2c2a2b', '#45403c'], shelf: '#eadcc4', rows: 5, item: 'shoe', glow: 'rgba(255,232,196,0.42)', pal: ['#1c1c1e', '#7a4a2a', '#c9a06a', '#f2efe8', '#8a1f2a', '#2f4a6b', '#d9b23a'] },
  electronics: { wall: ['#141d28', '#25364a'], shelf: '#5f6d7c', rows: 4, item: 'screen', glow: 'rgba(120,190,255,0.25)', pal: ['#2f9bff', '#ff5a3a', '#35d0a0', '#f2c230', '#b06aff', '#ffffff'] },
  perfume: { wall: ['#2a2622', '#3d362f'], shelf: '#f6efe2', rows: 4, item: 'bottle', glow: 'rgba(255,236,200,0.5)', pal: ['#f3d9a4', '#e8b7c8', '#b9d4ea', '#f0e6d0', '#d9a441', '#c9b6e4', '#ffffff', '#e4c07a'] },
  souvenir: { wall: ['#d9d0bc', '#efe8d9'], shelf: '#8a6a45', rows: 4, item: 'round', pal: ['#1f66c1', '#e23b2e', '#f2c230', '#1c9c8c', '#ffffff', '#7a3fa0', '#e8742a'] },
  kitchen: { wall: ['#d6d9d8', '#f2f3f1'], shelf: '#9aa1a6', rows: 3, item: 'pot', tiles: 1, pal: ['#c9ced2', '#8f969c', '#e8e9ea', '#b55a2a', '#3a3d41', '#d9a441'] },
  cafe: { wall: ['#3a2a20', '#54392a'], shelf: '#c9a877', rows: 3, item: 'cup', glow: 'rgba(255,214,160,0.3)', pal: ['#f4efe6', '#e8dcc6', '#c9773a', '#6b3a1e', '#ffffff', '#2f4a47', '#d9a441'] },
};
/** One thing (or a facing of identical things) standing on a shelf at (x, base). Returns the width it used. */
function paintItem(g, type, x, base, s, pal, r, room) {
  const col = pal[(r() * pal.length) | 0], dark = shade(col, -0.35), light = shade(col, 0.4);
  switch (type) {
    case 'can': {
      const n = 2 + (r() * 4 | 0), w = s * (0.22 + r() * 0.16), h = s * (0.5 + r() * 0.45), box = r() < 0.5;
      for (let i = 0; i < n && (i + 1) * (w + 2) < room; i++) { const px = x + i * (w + 2); g.fillStyle = col; cR(g, px, base - h, w, h, box ? 1 : 3); g.fillStyle = light; g.fillRect(px + 1, base - h * 0.68, w - 2, h * 0.3); g.fillStyle = dark; g.fillRect(px + 1, base - h * 0.56, w - 2, h * 0.06); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(px + w - 2, base - h, 2, h); }
      return n * (w + 2);
    }
    case 'fold': {
      const w = s * (0.75 + r() * 0.25), n = 2 + (r() * 4 | 0);
      for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? col : shade(col, (r() - 0.5) * 0.3); cR(g, x, base - (i + 1) * s * 0.15, w, s * 0.14, 3); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x + 2, base - i * s * 0.15 - 1.5, w - 4, 1.5); }
      return w;
    }
    case 'shoe': {
      if (r() < 0.3) { const w = s * 0.62, h = s * 0.55; g.fillStyle = col; cR(g, x, base - h, w, h, 5); g.strokeStyle = dark; g.lineWidth = 3; g.beginPath(); g.arc(x + w / 2, base - h, w * 0.3, PI, TAU); g.stroke(); g.fillStyle = light; g.fillRect(x + w * 0.4, base - h * 0.62, w * 0.2, h * 0.14); return w; }
      const w = s * 0.72, h = s * 0.3;
      g.fillStyle = col; g.beginPath(); g.moveTo(x, base - h * 0.2); g.lineTo(x, base - h); g.lineTo(x + w * 0.38, base - h); g.quadraticCurveTo(x + w * 0.6, base - h * 0.45, x + w, base - h * 0.42); g.lineTo(x + w, base - h * 0.2); g.closePath(); g.fill();
      g.fillStyle = dark; g.fillRect(x, base - h * 0.22, w, h * 0.22); return w;
    }
    case 'screen': {
      if (r() < 0.45) { const w = s * (1.2 + r() * 0.6), h = w * 0.58, gr = g.createLinearGradient(x, base - h, x + w, base); gr.addColorStop(0, col); gr.addColorStop(1, shade(col, -0.6)); g.fillStyle = '#0b0c0e'; cR(g, x, base - h - 5, w, h, 2); g.fillStyle = gr; g.fillRect(x + 2, base - h - 3, w - 4, h - 4); g.fillStyle = 'rgba(255,255,255,0.35)'; cO(g, x + w * 0.7, base - h * 0.75, h * 0.14); g.fillStyle = '#0b0c0e'; g.fillRect(x + w * 0.42, base - 5, w * 0.16, 5); return w; }
      const w = s * 0.2, h = s * 0.4; g.fillStyle = '#e9eaec'; cR(g, x, base - h, w + 8, h, 2); g.fillStyle = col; g.fillRect(x + 3, base - h + 4, w + 2, h * 0.5); return w + 8;
    }
    case 'bottle': {
      const w = s * (0.2 + r() * 0.2), h = s * (0.4 + r() * 0.4);
      g.fillStyle = col; cR(g, x, base - h, w, h, r() < 0.5 ? 2 : w * 0.4); g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillRect(x + w * 0.15, base - h * 0.9, w * 0.18, h * 0.75);
      g.fillStyle = '#c9a24a'; g.fillRect(x + w * 0.3, base - h - s * 0.1, w * 0.4, s * 0.1); return w;
    }
    case 'round': {
      const k = r();
      if (k < 0.35) { const rad = s * (0.2 + r() * 0.14); g.fillStyle = col; cO(g, x + rad, base - rad, rad); g.fillStyle = light; cO(g, x + rad, base - rad, rad * 0.55); g.fillStyle = dark; cO(g, x + rad, base - rad, rad * 0.2); return rad * 2; }
      if (k < 0.7) { const w = s * 0.26, h = s * 0.3; g.fillStyle = col; cR(g, x, base - h, w, h, 3); g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.arc(x + w, base - h * 0.5, h * 0.25, -1.4, 1.4); g.stroke(); g.fillStyle = light; g.fillRect(x + 3, base - h * 0.7, w - 6, h * 0.3); return w + h * 0.3; }
      const w = s * 0.34, h = s * 0.62; g.fillStyle = '#f4f1ea'; g.fillRect(x, base - h, w, h); g.fillStyle = col; g.fillRect(x + 2, base - h + 2, w - 4, h * 0.6); g.fillStyle = dark; g.fillRect(x + 2, base - h * 0.3, w - 4, 2); return w;
    }
    case 'pot': {
      const w = s * (0.4 + r() * 0.4), h = s * (0.25 + r() * 0.3); g.fillStyle = col; cR(g, x, base - h, w, h, 4); g.fillStyle = light; g.fillRect(x + 2, base - h, w - 4, 3); g.fillStyle = dark; g.fillRect(x - 4, base - h * 0.8, 4, 3); g.fillRect(x + w, base - h * 0.8, 4, 3); return w;
    }
    default: {
      const w = s * (0.2 + r() * 0.12), h = s * (0.22 + r() * 0.3), n = 2 + (r() * 3 | 0);
      for (let i = 0; i < n; i++) { g.fillStyle = col; cR(g, x + i * (w + 3), base - h, w, h, 2); g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x + i * (w + 3) + 1, base - h, w - 2, 2.5); }
      return n * (w + 3);
    }
  }
}
function paintBay(g, w, h, kind, seed = 1) {
  const st = BAY[kind] || BAY.market, r = rng(seed * 131 + hash(kind) % 1000), gr = g.createLinearGradient(0, 0, 0, h), rows = st.rows, rh = h / rows;
  gr.addColorStop(0, st.wall[1]); gr.addColorStop(1, st.wall[0]); g.fillStyle = gr; g.fillRect(-2, -2, w + 4, h + 4);
  if (st.tiles) { g.strokeStyle = 'rgba(120,128,132,0.35)'; g.lineWidth = 1; g.beginPath(); for (let x = 0; x < w; x += 24) { g.moveTo(x, 0); g.lineTo(x, h); } for (let y = 0; y < h; y += 24) { g.moveTo(0, y); g.lineTo(w, y); } g.stroke(); }
  for (let j = 0; j < rows; j++) {
    const by = (j + 1) * rh - 8, top = j * rh + 6;
    if (st.glow) { const gl = g.createLinearGradient(0, top, 0, by); gl.addColorStop(0, st.glow); gl.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gl; g.fillRect(0, top, w, by - top); }
    let x = 9 + r() * 8;
    while (x < w - 22) x += paintItem(g, st.item, x, by, Math.min(rh - 16, 70), st.pal, r, w - 8 - x) + 4 + r() * 8;
    g.fillStyle = st.shelf; g.fillRect(0, by, w, 6); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, by + 6, w, 4);
  }
  g.fillStyle = shade(st.shelf, -0.25); g.fillRect(0, 0, 5, h); g.fillRect(w - 5, 0, 5, h);
  const wash = g.createLinearGradient(0, 0, 0, h * 0.4); wash.addColorStop(0, 'rgba(255,250,235,0.3)'); wash.addColorStop(1, 'rgba(255,250,235,0)'); g.fillStyle = wash; g.fillRect(0, 0, w, h * 0.4);
}
const bayCell = (S, kind) => S.cell('bay|' + kind, 512, 384, (g, w, h) => paintBay(g, w, h, kind));
/** A glazed shop front seen from across the hall: optional fascia with a lit word, warm interior, things on show. */
function paintFront(g, w, h, word, o, seed = 1) {
  const r = rng(seed * 77 + 5), fh = word ? h * 0.22 : 0, gr = g.createLinearGradient(0, fh, 0, h), pal = o.pal || ['#2f4a6b', '#8a2f3a', '#d9a441', '#e8e2d6', '#3f5a47', '#1c9c8c'];
  gr.addColorStop(0, o.in1 || '#fff0cf'); gr.addColorStop(1, o.in2 || '#c9a36a'); g.fillStyle = gr; g.fillRect(-2, -2, w + 4, h + 4);
  for (let j = 0; j < 3; j++) { const y = fh + (h - fh) * (0.25 + j * 0.2); g.fillStyle = 'rgba(70,50,30,0.35)'; g.fillRect(0, y, w, 3); for (let x = 6; x < w - 10;) { const bw = 8 + r() * 22, bh = 8 + r() * (h * 0.11); g.fillStyle = pal[(r() * pal.length) | 0]; g.fillRect(x, y - bh, bw, bh); x += bw + 3 + r() * 14; } }
  for (let k = 0; k < 3; k++) { const x = w * (0.14 + k * 0.36 + r() * 0.05), s = h * 0.075, by = h * 0.97; g.fillStyle = pal[(r() * pal.length) | 0]; cO(g, x, by - s * 6.1, s * 0.62); cR(g, x - s * 1.1, by - s * 5.3, s * 2.2, s * 2.8, s * 0.4); g.fillStyle = '#3a3a3e'; g.fillRect(x - s * 0.8, by - s * 2.6, s * 0.65, s * 2.6); g.fillRect(x + s * 0.15, by - s * 2.6, s * 0.65, s * 2.6); }
  for (let k = 0; k < 4; k++) { const x = w * (0.12 + k * 0.25), gl = g.createRadialGradient(x, fh, 2, x, fh, h * 0.5); gl.addColorStop(0, 'rgba(255,250,230,0.5)'); gl.addColorStop(1, 'rgba(255,250,230,0)'); g.fillStyle = gl; g.fillRect(0, fh, w, h - fh); }
  g.fillStyle = o.frame || '#2a2c30'; for (let k = 0; k <= 4; k++) g.fillRect(k * (w - 5) / 4, fh, 5, h - fh); g.fillRect(0, h - 6, w, 6); g.fillRect(0, fh, w, 4);
  if (word) { g.fillStyle = o.fascia || '#22252a'; g.fillRect(-2, -2, w + 4, fh + 2); fitText(g, word, w / 2, fh * 0.74, w * 0.8, fh * 0.56, o.fg || '#ffffff', 'bold', 'center', o.font || SANS); }
}
/** Balustrade pattern on a transparent ground (alpha-tested). */
function texRail(kind, col) {
  const S = 128, c = canvas(S, S), g = c.getContext('2d'); g.fillStyle = g.strokeStyle = col;
  g.fillRect(0, 0, S, 9); g.fillRect(0, S - 12, S, 12); g.fillRect(0, 26, S, 6);
  if (kind === 'iron') { for (const x of [0, 60]) g.fillRect(x, 0, 8, S); g.lineWidth = 7; for (const cx of [32, 96]) { g.beginPath(); g.arc(cx, 76, 22, 0, TAU); g.stroke(); g.beginPath(); g.moveTo(cx - 22, 76); g.lineTo(cx + 22, 76); g.moveTo(cx, 54); g.lineTo(cx, 98); g.stroke(); } }
  else { for (let x = 4; x < S; x += 21) g.fillRect(x, 0, 6, S); g.lineWidth = 6; g.beginPath(); g.moveTo(0, 76); g.lineTo(32, 52); g.lineTo(64, 76); g.lineTo(96, 52); g.lineTo(128, 76); g.stroke(); }
  return ctex(c, { repeat: true });
}

// ====================================================================== shopping malls
const MALLS = {
  ams: { name: 'Magna Plaza', L: 48, VW: 8, GW: 3.5, H1: 5, tiers: 2, roofH: 15.4, roof: 'barrel', rise: 3.4, shopW: 8, row: 'SdSdS',
    floor: { n: 8, cols: ['#d8ccb4', '#4b4f50'], pat: (i, j) => (i + j) & 1, veins: 60, vein: '#ffffff', vary: 10 }, floorTile: 4.8,
    wall: () => texBrick({ bands: 1 }), wallTile: 2, trim: 0xd9cfb9, soffit: 0xeee6d4, iron: 0x26292b, rail: 'iron', railCol: '#26292b', col: 'round', arch: 1,
    sign: { bg: '#17301f', fg: '#e9cb7c', font: SERIF }, accent: 0x1f4a33, sky: { pane: '#eaf2f8', pane2: '#d2e2ef', bar: '#2b2e31', nx: 2, ny: 2, bw: 9 },
    hemi: [0xfff3e0, 0x8a7c6c, 1.5], feature: 'lamp', stall: 'PATAT & KROKET', bench: 0x6b4a32 },
  cph: { name: 'Magasin du Nord', L: 52, VW: 9, GW: 3.5, H1: 4.8, tiers: 2, roofH: 14.6, roof: 'flat', shopW: 8.4, row: 'SdSdS',
    floor: { n: 6, cols: ['#e6dfd0', '#d9cfbb'], pat: (i, j) => (i + j) & 1, veins: 90, vein: '#b9a88a', vary: 8, joint: 'rgba(170,130,60,0.7)', jw: 2 }, floorTile: 4.8,
    wall: texPlaster, wallTile: 3, wallTint: 0xf3ead8, trim: 0xd2b27c, soffit: 0xf6f1e6, iron: 0xb08d4a, rail: 'brass', railCol: '#a8853f', col: 'square',
    sign: { bg: '#f4eee0', fg: '#3b2c1b', font: SERIF }, accent: 0xb08d4a, sky: { pane: '#fff6df', pane2: '#f3e3bd', bar: '#a8853f', nx: 4, ny: 4, bw: 5 },
    hemi: [0xfff1d8, 0x9a8a72, 1.6], feature: 'garden', stall: 'SMØRREBRØD', bench: 0xc9a66b },
  bru: { name: 'City2', L: 54, VW: 10, GW: 3.5, H1: 4.6, tiers: 3, roofH: 18.6, roof: 'flat', shopW: 8.4, row: 'SdSdS',
    floor: { n: 5, cols: ['#eceded', '#dfe1e2', '#3c4045'], pat: (i, j) => (j === 0 ? 2 : (i + j) & 1), vary: 5, joint: 'rgba(120,124,128,0.45)' }, floorTile: 5,
    wall: texPlaster, wallTile: 3, wallTint: 0xf4f5f6, trim: 0xffffff, soffit: 0xfafafa, iron: 0xc9ced3, rail: 'glass', col: 'round',
    sign: { bg: '#2a2d33', fg: '#ffffff', font: SANS }, accent: 0xd6246e, sky: { pane: '#f2f7fb', pane2: '#dbe8f3', bar: '#f4f5f6', nx: 2, ny: 2, bw: 12 },
    hemi: [0xf4f8ff, 0x8d9096, 1.7], feature: 'island', stall: 'WAFFLE & FRITES', bench: 0xf0f0f0 },
  ber: { name: 'Mall of Berlin', L: 64, VW: 9, GW: 3.5, H1: 5, tiers: 2, roofH: 15, roof: 'barrel', rise: 4.2, shopW: 8, row: 'dSdSdSd',
    floor: { n: 8, nx: 4, cols: ['#b9bbbd', '#abaeb1', '#45484d'], pat: (i, j) => (j === 0 ? 2 : (i * 7 + j * 3) % 2), stagger: 1, vary: 7, veins: 30, vein: '#e8e8e8' }, floorTile: 4.8,
    wall: () => texTiles({ S: 512, n: 4, nx: 2, cols: ['#d9d3c4', '#cfc8b8'], pat: (i, j) => (i + j) & 1, stagger: 1, vary: 8, specks: 5000, joint: 'rgba(90,86,78,0.5)' }), wallTile: 2.4,
    trim: 0x3a3d42, soffit: 0xe9eaeb, iron: 0x4a4e54, rail: 'glass', col: 'pier',
    sign: { bg: '#1f2226', fg: '#ffffff', font: SANS }, accent: 0x8a8f96, sky: { pane: '#edf4fa', pane2: '#d5e4f1', bar: '#e9ebed', nx: 2, ny: 1, bw: 8 },
    hemi: [0xf2f6ff, 0x86888c, 1.6], feature: 'trees', stall: 'CURRYWURST', bench: 0x8a8d90 },
  par: { name: 'Forum des Halles', L: 56, VW: 11, GW: 3.5, H1: 4.8, tiers: 1, roofH: 9.6, roof: 'canopy', rise: 5.5, shopW: 8.4, row: 'SdSdS',
    floor: { n: 8, cols: ['#d9d4c6', '#cfc9ba'], pat: (i, j) => (i * 3 + j * 5) % 2, vary: 9, joint: 'rgba(120,112,96,0.5)' }, floorTile: 4.8,
    wall: texConcrete, wallTile: 3, trim: 0xb9b7b0, soffit: 0xe4e2dc, iron: 0x8f949a, rail: 'glass', col: 'round',
    sign: { bg: '#20242a', fg: '#e6f07a', font: SANS }, accent: 0xc9d94a, sky: { pane: '#f0f4b4', pane2: '#d8e290', bar: '#8f9a4a', nx: 1, ny: 6, bw: 7 },
    hemi: [0xf6f8d8, 0x8c8a7c, 1.7], feature: 'patio', stall: 'CRÊPE & GALETTE', bench: 0xb9b7b0 },
};
const SHOPS = {
  market: { n: 'Market', word: 'MARKET', fascia: '#1f7a3d', fg: '#ffffff', back: 0xf4f1e6, rug: 0xc9cdc8, promo: 'TAZE & GÜNLÜK', counter: 0x2e8a4a },
  clothes: { n: 'Giyim', word: 'GİYİM', fascia: '#1d1d1f', fg: '#f2e9d8', back: 0xe9dfcf, rug: 0x9a8a74, promo: 'YENİ SEZON', counter: 0x3a3a3c },
  shoes: { n: 'Ayakkabı & Çanta', word: 'AYAKKABI & ÇANTA', fascia: '#5a2d1c', fg: '#f6e7c8', back: 0x3a3330, rug: 0x6a5646, promo: 'İNDİRİM %30', counter: 0x6b3d28 },
  electronics: { n: 'Elektronik', word: 'ELEKTRONİK', fascia: '#0f3d7a', fg: '#ffffff', back: 0x1a2634, rug: 0x4a535e, promo: 'AKILLI CİHAZLAR', counter: 0x1b4f96 },
  perfume: { n: 'Parfümeri', word: 'PARFÜMERİ', fascia: '#2a2228', fg: '#e9c98a', back: 0x2e2826, rug: 0x5a4e56, promo: 'YENİ KOKULAR', counter: 0x2a2228 },
  souvenir: { n: 'Hediyelik', word: 'HEDİYELİK EŞYA', fascia: '#b3261e', fg: '#ffffff', back: 0xf0e6cf, rug: 0xa87a56, promo: 'ŞEHİR HATIRASI', counter: 0xa32a22 },
};
const DECOR_WORDS = ['OPTİK', 'KİTAP & KIRTASİYE', 'ÇİÇEK', 'OYUNCAK', 'SAAT & TAKI', 'SPOR', 'KUAFÖR', 'EV & YAŞAM'];

function mannequin(K, x, y, z, ry, top, bottom) {
  K.at(x, y, z, ry, () => {
    K.cyl('satin', 0, 0, 0, 0.17, 0.02, 0x9a9da0, 8);
    for (const s of [-1, 1]) { K.box('satin', s * 0.09, 0.02, 0, 0.12, 0.82, 0.13, bottom); K.box('satin', s * 0.24, 0.86, 0, 0.09, 0.56, 0.1, top, { rz: s * 0.1 }); }
    K.box('satin', 0, 0.84, 0, 0.38, 0.6, 0.2, top); K.cyl('satin', 0, 1.44, 0, 0.045, 0.08, 0xe6ded2, 6); K.ball('satin', 0, 1.62, 0, 0.19, 0.23, 0.2, 0xe6ded2);
  });
}
/** Things on show in a shop window: local x is the middle of the window, the riser top is at y = 0.45. */
function display(K, kind, x, w, r) {
  const y = 0.45, z = -0.5;
  if (kind === 'clothes') { const tops = [0x2f4a6b, 0x8a2f3a, 0xd9a441, 0xe8e2d6, 0x3f5a47]; for (const s of [-1, 1]) mannequin(K, x + s * w * 0.24, y, z + s * 0.06, -s * 0.3, tops[(r() * 5) | 0], r() < 0.5 ? 0x26282c : 0x6b6257); return; }
  for (let i = 0; i < 3; i++) {
    const px = x + (i - 1) * w * 0.31, ph = 0.22 + ((i * 2 + 1) % 3) * 0.24, t = y + ph, c = [0x7a4a2a, 0x1c1c1e, 0x8a1f2a, 0x2f4a6b, 0xd9a441, 0x1c9c8c][(r() * 6) | 0];
    K.box('satin', px, y, z, 0.46, ph, 0.46, 0xf3efe6, { ao: 0.12 });
    switch (kind) {
      case 'shoes':
        if (i === 1) { K.box('satin', px, t, z, 0.36, 0.27, 0.14, c); K.box('metal', px, t + 0.27, z, 0.2, 0.13, 0.015, 0xb8924a); }
        else for (const s of [-1, 1]) { K.box('satin', px + s * 0.08, t, z, 0.09, 0.06, 0.27, c, { ry: 0.5 }); K.box('satin', px + s * 0.08 - 0.03, t + 0.05, z - 0.06, 0.085, 0.07, 0.12, c, { ry: 0.5 }); }
        break;
      case 'perfume':
        for (let k = 0; k < 3; k++) { const bx = px + (k - 1) * 0.13, h = 0.1 + r() * 0.08, pc = [0xf3d9a4, 0xe8b7c8, 0xb9d4ea, 0xc9b6e4][(r() * 4) | 0]; K.cyl('satin', bx, t, z + (k % 2) * 0.08, 0.04, h, pc, 6); K.cyl('metal', bx, t + h, z + (k % 2) * 0.08, 0.018, 0.035, 0xc9a24a, 5); }
        break;
      case 'electronics':
        if (i === 1) { K.box('satin', px, t + 0.06, z - 0.05, 0.82, 0.5, 0.035, 0x0c0d0f); K.quad('glow', px, t + 0.31, z - 0.03, 0.78, 0.45, 0, 0x3aa0ff); K.box('satin', px, t, z - 0.05, 0.3, 0.06, 0.16, 0x0c0d0f); }
        else for (const s of [-1, 1]) K.box('satin', px + s * 0.1, t + 0.03, z, 0.13, 0.012, 0.2, 0x111214, { rx: -0.45 });
        break;
      case 'souvenir':
        K.cyl('satin', px - 0.1, t, z, 0.045, 0.1, c, 7); K.ball('satin', px + 0.08, t + 0.1, z, 0.14, 0.14, 0.14, 0xcfe4f2); K.cyl('satin', px + 0.08, t, z, 0.06, 0.04, 0x26282c, 7); K.cone('satin', px, t, z - 0.12, 0.06, 0.24, c, 5);
        break;
      default:
        K.box('satin', px, t, z, 0.42, 0.16, 0.34, 0x8a623c);
        for (let k = 0; k < 6; k++) K.ball('satin', px + ((k % 3) - 1) * 0.12, t + 0.2, z + ((k / 3 | 0) - 0.5) * 0.14, 0.12, 0.12, 0.12, [0xd8342a, 0xf0a22a, 0x7ab33a][(i + (k >> 1)) % 3]);
    }
  }
}
/** A shop that can be entered: local frame with the front on z = 0 and the room behind it (z < 0), a wide. */
function shopUnit(S, P, kind, a, SOF, r, wallCol) {
  const K = S.K, st = SHOPS[kind], hx = a / 2, SD = 6, dw = 2.6, vw = hx - 0.6 - dw / 2, vx = dw / 2 + vw / 2, CH = 3.5, fr = 0x2b2e33;
  K.floor('matte', -hx + 0.1, -SD + 0.05, hx - 0.1, -1.0, 0.006, st.rug);
  for (const s of [-1, 1]) K.box('plaster', s * hx, 0, -SD / 2, 0.2, SOF, SD, 0xf2efe8, { uv: 3 });
  K.quad('plaster', 0, CH / 2, -SD, a, CH, 0, 0xf2efe8, 3);
  K.ceil('plaster', -hx, -SD, hx, 0, CH, 0xfbfaf6, 3);
  for (let i = 0; i < 3; i++) for (const z of [-1.9, -4.1]) K.ceil('glow', (i - 1) * a * 0.3 - 0.6, z - 0.14, (i - 1) * a * 0.3 + 0.6, z + 0.14, CH - 0.012, 0xfff6e0);
  // fascia with the lit name, pilasters
  K.box('satin', 0, 3.3, 0.04, a, SOF - 3.3, 0.5, num(st.fascia)); K.quad('glow', 0, 3.3 + (SOF - 3.3) / 2, 0.295, a, SOF - 3.3, 0, num(st.fascia));
  S.sign(S.label(st.word, { bg: st.fascia, fg: st.fg, font: P.sign.font, px: 110 }), 0, 3.3 + (SOF - 3.3) / 2, 0.3, 0.6, 0, a - 1.4);
  K.box('glow', 0, 3.265, -0.12, a - 1.3, 0.03, 0.07, 0xfff2d0);
  for (const s of [-1, 1]) { K.box('wall', s * (hx - 0.3), 0, 0.02, 0.6, 3.3, 0.56, wallCol, { uv: P.wallTile, ao: 0.18 }); K.block(s * (hx - 0.3) - 0.3, -0.3, s * (hx - 0.3) + 0.3, 0.32); }
  // two shop windows beside the open doorway
  for (const s of [-1, 1]) {
    K.box('satin', s * vx, 0, -0.48, vw, 0.45, 0.96, 0x2a2c30, { ao: 0.25 });
    K.quad('glass', s * vx, 1.875, -0.03, vw, 2.85, 0); K.quad('glass', s * (dw / 2), 1.875, -0.5, 0.94, 2.85, HALF);
    K.box('metal', s * vx, 0.45, -0.03, vw, 0.05, 0.06, fr); K.box('metal', s * (dw / 2), 0, -0.03, 0.07, 3.3, 0.1, fr);
    K.box('satin', s * vx, 0.45, -0.99, vw, 2.75, 0.06, 0xd9d4cc); K.quad('glow', s * vx, 1.8, -0.955, vw - 0.06, 2.66, 0, st.back);
    display(K, kind, s * vx, vw, r);
  }
  S.sign(S.label(st.promo, { bg: st.fascia, fg: st.fg, px: 70 }), -vx, 2.62, -0.95, 0.26, 0, vw - 0.3);
  // inside: shelving on the back and side walls, counter with staff, two floor displays
  const nb = Math.max(2, Math.round((a - 0.6) / 3.2)), bw = (a - 0.6) / nb, cell = bayCell(S, kind), flip = [cell.uv[2], cell.uv[1], cell.uv[0], cell.uv[3]];
  for (let i = 0; i < nb; i++) K.quad('sign' + cell.page, (i - (nb - 1) / 2) * bw, 1.35, -SD + 0.03, bw, 2.4, 0, 0xffffff, i & 1 ? flip : cell.uv);
  K.box('satin', 0, 0, -SD + 0.2, a - 0.4, 0.15, 0.4, 0x3a3a3c); K.box('glow', 0, 2.56, -SD + 0.12, a - 0.6, 0.04, 0.2, 0xfff2d6);
  for (const s of [-1, 1]) {
    if (kind === 'clothes' && s > 0) continue;
    K.quad('sign' + cell.page, s * (hx - 0.11), 1.35, -3.6, 3.2, 2.4, -s * HALF, 0xffffff, s > 0 ? flip : cell.uv); K.box('satin', s * (hx - 0.27), 0, -3.6, 0.34, 0.15, 3.2, 0x3a3a3c);
  }
  K.box('satin', 0, 0, -SD + 1.7, 2.6, 1.0, 0.7, st.counter, { ao: 0.25 }); K.box('satin', 0, 1.0, -SD + 1.7, 2.72, 0.04, 0.8, 0xf1efe9);
  K.box('satin', 0.75, 1.04, -SD + 1.7, 0.34, 0.25, 0.06, 0x1d1f22, { rx: -0.25 }); K.quad('glow', 0.75, 1.17, -SD + 1.66, 0.28, 0.18, PI, 0x9fd0ff, null, { rx: 0.25 });
  S.npc('staff', ...K.pt(-0.3, -SD + 0.95), K.yaw);
  for (const s of [-1, 1]) {
    const gx = s * 2.3, gz = -3.3;
    if (kind === 'clothes') {
      K.tube('metal', gx - 0.7, 1.5, gz, gx + 0.7, 1.5, gz, 0.02, 0xc9ccd0, 4); for (const e of [-1, 1]) K.cyl('metal', gx + e * 0.7, 0, gz, 0.02, 1.5, 0xc9ccd0, 4, { open: true });
      for (let k = 0; k < 9; k++) K.box('matte', gx - 0.6 + k * 0.15, 0.62 + (k % 3) * 0.06, gz, 0.05, 0.84 - (k % 3) * 0.06, 0.42, [0x2f4a6b, 0x8a2f3a, 0xd9a441, 0xe8e2d6, 0x3f5a47, 0x1f2226][(r() * 6) | 0]);
      K.block(gx - 0.75, gz - 0.3, gx + 0.75, gz + 0.3); K.shadow(gx, gz, 2, 1.1);
    } else {
      K.box('satin', gx, 0, gz, 1.5, 0.85, 0.8, 0xe9e4d8, { ao: 0.25 });
      for (let k = 0; k < 5; k++) K.box('satin', gx - 0.56 + k * 0.28, 0.85, gz + (k % 2 ? 0.14 : -0.12), 0.2, 0.1 + r() * 0.2, 0.22, num(BAY[kind].pal[(r() * BAY[kind].pal.length) | 0]));
      K.block(gx - 0.75, gz - 0.4, gx + 0.75, gz + 0.4); K.shadow(gx, gz, 2.1, 1.4);
    }
  }
  if (kind === 'clothes') {             // fitting corner: a tall mirror and two curtained cabins
    K.quad('mirror', hx - 0.115, 1.25, -2.3, 1.1, 2.1, -HALF); for (const e of [-1, 1]) K.box('metal', hx - 0.12, 0.18, -2.3 + e * 0.58, 0.04, 2.16, 0.06, 0xb8924a); K.box('metal', hx - 0.12, 2.3, -2.3, 0.04, 0.06, 1.22, 0xb8924a); K.box('metal', hx - 0.12, 0.14, -2.3, 0.04, 0.06, 1.22, 0xb8924a);
    for (const cz of [-3.7, -4.7]) { K.box('matte', hx - 0.16, 0.1, cz, 0.05, 2.0, 0.86, 0x6a2f3a); K.box('matte', hx - 0.62, 0, cz - 0.5, 1.0, 2.2, 0.05, 0xe2dccf); }
    K.tube('metal', hx - 0.16, 2.12, -5.2, hx - 0.16, 2.12, -3.2, 0.015, 0xb8924a, 4);
    const [mx, mz] = K.pt(hx - 1.3, -2.3); S.poi('mirror', 'mirror', 'Ayna', mx, mz, 1.3);
  }
  K.open(-dw / 2 + 0.04, -1.6, dw / 2 - 0.04, 0.4); K.open(-hx + 0.65, -SD + 2.15, hx - 0.65, -1.0);
  const [px, pz] = K.pt(0, -1.7); S.poi('shop_' + kind, 'shop_' + kind, st.n, px, pz, 1.7);
}
/** A closed front between two shops: real pilasters, fascia and glass, a painted interior half a metre behind. */
function decorFront(S, P, word, b, SOF, k, wallCol) {
  const K = S.K, hx = b / 2, c = S.cell('front|in|' + (k % 2), 512, 240, (g, w, h) => paintFront(g, w, h, null, {}, k % 2 + 3));
  K.box('satin', 0, 3.3, 0.04, b, SOF - 3.3, 0.5, num(P.sign.bg)); K.quad('glow', 0, 3.3 + (SOF - 3.3) / 2, 0.295, b, SOF - 3.3, 0, num(P.sign.bg));
  S.sign(S.label(word, { bg: P.sign.bg, fg: P.sign.fg, font: P.sign.font, px: 96 }), 0, 3.3 + (SOF - 3.3) / 2, 0.3, 0.42, 0, b - 1.4);
  for (const s of [-1, 1]) { K.box('wall', s * (hx - 0.3), 0, 0.02, 0.6, 3.3, 0.56, wallCol, { uv: P.wallTile, ao: 0.18 }); K.block(s * (hx - 0.3) - 0.3, -0.3, s * (hx - 0.3) + 0.3, 0.32); }
  K.quad('glass', 0, 1.7, -0.03, b - 1.2, 3.2, 0); K.box('metal', 0, 0, -0.03, b - 1.2, 0.1, 0.06, 0x2b2e33); K.box('metal', 0, 0, -0.03, 0.06, 3.3, 0.08, 0x2b2e33);
  K.quad('sign' + c.page, 0, 1.7, -0.55, b - 1.2, 3.2, 0, 0xffffff, c.uv); K.box('matte', 0, 0, -0.3, b - 1.2, 0.1, 0.5, 0x3a3a3c);
}
/** Striped arch between two piers in the plane z, with the wall above it up to yTop. Seen from both sides. */
function arch(K, xa, xb, z, ySp, rise, yTop, a, b, wallCol, tile, n = 10) {
  const th = 0.34, hd = 0.2, yIn = t => ySp + rise * Math.sin(PI * t);
  for (let i = 0; i < n; i++) {
    const X0 = xa + (xb - xa) * i / n, X1 = xa + (xb - xa) * (i + 1) / n, a0 = yIn(i / n), a1 = yIn((i + 1) / n), col = i & 1 ? a : b;
    for (const s of [-1, 1]) {
      const zz = z + s * hd, q = (m, p0, p1, p2, p3, c, uv) => (s > 0 ? K.quad4(m, p0, p1, p2, p3, c, uv) : K.quad4(m, p1, p0, p3, p2, c, uv));
      q('satin', [X0, a0, zz], [X1, a1, zz], [X1, a1 + th, zz], [X0, a0 + th, zz], col);
      q('wall', [X0, a0 + th, zz], [X1, a1 + th, zz], [X1, yTop, zz], [X0, yTop, zz], wallCol, tile);
    }
    K.quad4('satin', [X0, a0, z + hd], [X0, a0, z - hd], [X1, a1, z - hd], [X1, a1, z + hd], col);
  }
}
/** A pair of escalators rising towards +x from (xe, 0) to height H: real moving steps (one InstancedMesh). */
function escalators(S, xe, H, casing) {
  const K = S.K, f = 1.1, T = Math.tan(PI / 6), R = H / T, tot = R + f * 2, n = Math.round(tot / 0.4), d = tot / n, yAt = u => clamp((u - f) * T, 0, H);
  const line = [[xe - 0.25, 0], [xe + f, 0], [xe + f + R, H], [xe + tot + 0.25, H]];
  for (const s of [-1, 1]) {
    const zc = s * 0.8, P1 = [xe + f, 0.0], B = [xe + f + 1.9, 0], C = [xe + f + R + 0.2, H - 1.05], P4 = [xe + f + R, H + 0.02];
    for (const e of [-1, 1]) {
      const z = zc + e * 0.52, v = p => [p[0], p[1], z];
      if (e > 0) K.quad4('satin', v(P1), v(B), v(C), v(P4), casing); else K.quad4('satin', v(B), v(P1), v(P4), v(C), casing);
      for (let i = 0; i < 3; i++) {
        const [xa, ya] = line[i], [xb, yb] = line[i + 1], zg = zc + e * 0.47;
        K.quad4('glass', [xa, ya + 0.1, zg], [xb, yb + 0.1, zg], [xb, yb + 0.98, zg], [xa, ya + 0.98, zg]);
        K.tube('satin', xa, ya + 1.0, zg, xb, yb + 1.0, zg, 0.04, 0x141516, 5); K.tube('metal', xa, ya + 0.08, zc + e * 0.5, xb, yb + 0.08, zc + e * 0.5, 0.045, 0xa3a8ad, 4);
      }
      for (const [x, y] of [line[0], line[3]]) K.cyl('satin', x, y, zc + e * 0.47, 0.045, 1.0, 0x141516, 6);
    }
    K.quad4('satin', [B[0], 0.01, zc + 0.52], [B[0], 0.01, zc - 0.52], [C[0], C[1], zc - 0.52], [C[0], C[1], zc + 0.52], casing);
    K.box('satin', xe + f + R + 0.2 + (f + 0.1) / 2, H - 1.05, zc, f + 0.1, 1.07, 1.04, casing);
    K.box('metal', xe + 0.05, 0, zc, 0.6, 0.03, 0.9, 0xa3a8ad); K.box('metal', xe + tot - 0.05, H, zc, 0.6, 0.03, 0.9, 0xa3a8ad);
  }
  const geo = new THREE.BoxGeometry(d - 0.012, 0.3, 0.92); geo.translate(0, -0.15, 0);
  const list = []; for (let i = 0; i < n * 2; i++) list.push(new M4());
  const steps = S.inst(K.zone, geo, S.def('steps', std({ map: S.tex('tread', () => texTread()), roughness: 0.5, metalness: 0.5 })), list, 'escalator-steps'), arr = steps.instanceMatrix.array;
  let off = 0;
  const put = () => {
    for (let i = 0; i < n * 2; i++) { const up = i < n, u = ((up ? i : i - n) * d + (up ? off : tot - off)) % tot, o = i * 16; arr[o + 12] = xe + u; arr[o + 13] = yAt(u) + 0.015; arr[o + 14] = up ? -0.8 : 0.8; }
    steps.instanceMatrix.needsUpdate = true;
  };
  put(); S.tick.push(dt => { off = (off + dt * 0.5) % tot; put(); });
  K.block(xe - 0.3, -1.6, xe + tot + 0.3, 1.6); K.shadow(xe + tot * 0.45, 0, tot * 0.8, 4.2);
  return xe + tot;
}
const clearArea = (nav, x0, z0, x1, z1) => { for (let z = z0; z <= z1; z += 0.2) for (let x = x0; x <= x1; x += 0.2) if (nav.at(x, z) !== 0) return false; return true; };
/** Can a person walk the straight line (engine rule: 0.3 m of free cells around every point)? */
const lineFree = (nav, xa, za, xb, zb) => { const n = Math.max(1, Math.ceil(Math.hypot(xb - xa, zb - za) / 0.1)); for (let i = 0; i <= n; i++) if (!nav.free(xa + (xb - xa) * i / n, za + (zb - za) * i / n)) return false; return true; };

/**
 * One of the five malls. opts: { city: 'ams' | 'cph' | 'bru' | 'ber' | 'par', name }. Long axis east-west, entrance with
 * automatic sliding doors in the west wall, shops on both sides under one to three decor galleries, escalators in the
 * atrium, food court at the east end. Spawn 'door'. POIs: door_out, shop_market, shop_clothes, shop_shoes,
 * shop_electronics, shop_perfume, shop_souvenir, mirror, foodcourt, wc, bench x 2.
 */
export function buildMall(opts = {}) {
  const city = MALLS[opts.city] ? opts.city : 'ams', P = MALLS[city], name = opts.name || P.name, r = rng(hash(city) % 9973 + 1);
  const L = P.L, x0 = -L / 2, x1 = L / 2, vh = P.VW / 2, hw = vh + P.GW, SD = 6, FC = 12, H1 = P.H1, SOF = H1 - 0.45, TOP = P.roofH;
  const xs0 = x0 + 4, xs1 = x1 - FC, WALL = P.wallTint ?? 0xffffff, TILE = P.wallTile, canopy = P.roof === 'canopy', TOPW = canopy ? TOP + P.rise + 0.6 : TOP;
  const S = makeScene('mall_' + city, x0 - 6, -hw - SD - 1, x1 + 1, hw + SD + 1), K = S.K, nav = S.nav;
  S.def('floor', std({ map: S.tex('floor', () => texTiles(P.floor)), roughness: 0.2, metalness: 0 }));
  S.surf('wall', P.wall, { roughness: 0.92 });
  outsideMat(S, 'sky', S.tex('sky', () => texGlazing(P.sky))).side = THREE.DoubleSide;
  outsideMat(S, 'out', S.tex('out', () => { const c = canvas(512, 256); paintStreet(c.getContext('2d'), 512, 256, city); return ctex(c, { repeat: true }); })).side = THREE.DoubleSide;
  if (P.rail !== 'glass') S.def('rail', std({ map: S.tex('rail', () => texRail(P.rail, P.railCol)), alphaTest: 0.35, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.45 }));
  if (P.col === 'square') S.surf('wood', () => texWood('#c9a56c', 4), { roughness: 0.55 });
  const wallQ = (xa, za, xb, zb, y0, y1, ry, m = 'wall', col = WALL) => K.quad(m, (xa + xb) / 2, (y0 + y1) / 2, (za + zb) / 2, Math.hypot(xb - xa, zb - za), y1 - y0, ry, col, TILE);

  // ---- floor and shell
  K.floor('floor', x0 - 5.2, -hw - SD, x1, hw + SD, 0, 0xffffff, P.floorTile);
  nav.fill(x0 + 0.1, -hw, x1 - 0.1, hw, 0);
  wallQ(x0, -hw, x0, -3.4, 0, TOPW, HALF); wallQ(x0, 3.4, x0, hw, 0, TOPW, HALF); wallQ(x0, -3.4, x0, 3.4, 2.7, TOPW, HALF);
  wallQ(x1, -hw, x1, hw, 0, TOPW, -HALF);
  for (const s of [-1, 1]) {
    const ry = s > 0 ? PI : 0, z = s * hw;
    wallQ(x0, z, xs0, z, 0, SOF, ry);
    if (s > 0) wallQ(xs1, z, x1, z, 0, SOF, ry); else { wallQ(xs1, z, xs1 + 2, z, 0, SOF, ry); wallQ(xs1 + 4.4, z, x1, z, 0, SOF, ry); wallQ(xs1 + 2, z, xs1 + 4.4, z, 2.9, SOF, ry); }
    wallQ(x0, z, x1, z, SOF, canopy ? H1 + 3.75 : TOP, ry);
    if (canopy) K.b('out').quad4([x0, H1 + 3.7, s * (hw + 3)], [x1, H1 + 3.7, s * (hw + 3)], [x1, TOPW, s * (hw + 3)], [x0, TOPW, s * (hw + 3)], 0xffffff, [0, 0.42, 3, 1]);
    else K.box('plaster', 0, TOP, s * (vh + P.GW / 2 + 0.2), L, 0.4, P.GW + 0.4, P.soffit, { uv: 3 });
    for (let t = 1; t <= P.tiers; t++) {
      const y = t * H1;
      K.box('plaster', 0, y - 0.45, s * (vh + P.GW / 2), L, 0.45, P.GW, P.soffit, { uv: 3 });
      K.box('satin', 0, y - (P.arch ? 0.16 : 0.6), s * vh, L, P.arch ? 0.34 : 0.8, 0.3, P.trim);
      if (city === 'bru' || city === 'par') K.box('glow', 0, y - 0.3, s * (vh - 0.16) , L, 0.06, 0.02, P.accent);
      const zr = s * (vh - 0.08);
      if (P.rail === 'glass') K.quad('glass', 0, y + 0.72, zr, L, 1.0, 0);
      else K.b('rail').quad4([x0, y + 0.18, zr], [x1, y + 0.18, zr], [x1, y + 1.2, zr], [x0, y + 1.2, zr], 0xffffff, [0, 0, L / 1.1, 1]);
      K.box('metal', 0, y + 1.2, zr, L, 0.05, 0.08, P.iron);
      // decor shop fronts of the gallery
      const nf = Math.round((L - 2) / 8), fw = (L - 2) / nf;
      for (let i = 0; i < nf; i++) {
        const wd = DECOR_WORDS[(i + t * 3 + (s > 0 ? 4 : 0)) % DECOR_WORDS.length];
        const c = S.cell('front|' + wd, 512, 240, (g, w, h) => paintFront(g, w, h, wd, { fascia: P.sign.bg, fg: P.sign.fg, font: P.sign.font }, i + t * 5));
        K.quad('sign' + c.page, x0 + 1 + (i + 0.5) * fw, y + 1.8, s * (hw - 0.03), fw - 0.5, 3.5, ry, 0xffffff, c.uv);
      }
    }
    for (let i = 0; i < Math.round(L / 2.7); i++) { const x = x0 + (i + 0.5) * L / Math.round(L / 2.7); K.ceil('glow', x - 0.13, s * (vh + P.GW / 2) - 0.13, x + 0.13, s * (vh + P.GW / 2) + 0.13, SOF - 0.006, 0xfff3d6); }
  }
  // ---- columns (and arches) along both edges of the atrium, on every level
  const nb = Math.round(L / 5.4), bay = L / nb, stone = P.trim;
  for (const s of [-1, 1]) for (let lv = 0; lv <= P.tiers; lv++) {
    const yb = lv * H1, yt = lv < P.tiers ? (lv + 1) * H1 - 0.45 : (canopy ? 0 : TOP), z = s * vh;
    if (yt <= yb) continue;
    for (let k = 1; k < nb; k++) {
      const x = x0 + k * bay;
      if (P.col === 'round') { K.cyl('satin', x, yb, z, 0.27, yt - yb, city === 'ams' ? 0x8f8a84 : stone, 10, { ao: lv ? 0 : 0.15 }); K.box('satin', x, yb, z, 0.72, 0.32, 0.72, stone); K.box('satin', x, yt - 0.3 - (P.arch ? 1.2 : 0), z, 0.74, 0.3, 0.74, stone); }
      else if (P.col === 'square') { K.box('wood', x, yb, z, 0.56, yt - yb, 0.56, 0xffffff, { uv: 1.6, ao: lv ? 0 : 0.15 }); K.box('metal', x, yb + 0.9, z, 0.6, 0.05, 0.6, P.iron); K.box('metal', x, yt - 0.3, z, 0.66, 0.3, 0.66, P.iron); }
      else K.box('wall', x, yb, z, 0.9, yt - yb, 0.6, WALL, { uv: TILE, ao: lv ? 0 : 0.15 });
      if (!lv) K.block(x - 0.45, z - 0.37, x + 0.45, z + 0.37);
    }
    if (P.arch) for (let k = 0; k < nb; k++) arch(K, x0 + k * bay + (k ? 0.3 : 0), x0 + (k + 1) * bay - (k < nb - 1 ? 0.3 : 0), z, yt - 1.2, 0.8, yt, 0x8f4a35, 0xe2d8c2, WALL, TILE);
  }
  // ---- roof over the atrium
  if (P.roof === 'barrel') {
    const N = 10, pt = i => [TOP + P.rise * Math.sin(PI * i / N), -vh * Math.cos(PI * i / N)];
    for (let i = 0; i < N; i++) {
      const [ya, za] = pt(i), [yb, zb] = pt(i + 1);
      K.b('sky').quad4([x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb], 0xffffff, [0, i * 0.5, L / 2.4, (i + 1) * 0.5]);
      for (const x of [x0 + 0.06, x1 - 0.06]) K.b('sky').quad4([x, TOP, za], [x, TOP, zb], [x, yb, zb], [x, ya, za], 0xffffff, [za / 2.4, 0, zb / 2.4, 1]);
      for (let k = 0; k <= nb; k++) K.tube('metal', x0 + k * bay, ya - 0.06, za, x0 + k * bay, yb - 0.06, zb, 0.07, P.iron, 4);
    }
    for (const i of [2, 5, 8]) { const [y, z] = pt(i); K.tube('metal', x0, y - 0.05, z, x1, y - 0.05, z, 0.045, P.iron, 4); }
  } else if (canopy) {
    const nx = 14, nz = 8, W = hw + 3, f = (x, z) => TOP + P.rise * Math.cos(PI * z / (2.5 * W)) * (0.8 + 0.2 * Math.sin((x - x0) * 0.11)) - 2.2 * (Math.abs(z) / W) ** 3;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const xa = x0 + L * i / nx, xb = x0 + L * (i + 1) / nx, za = -W + 2 * W * j / nz, zb = -W + 2 * W * (j + 1) / nz;
      K.b('sky').quad4([xa, f(xa, za), za], [xb, f(xb, za), za], [xb, f(xb, zb), zb], [xa, f(xa, zb), zb], 0xffffff, [i * 2, j, i * 2 + 2, j + 1]);
      if (j === 0) for (let q = 0; q < nz; q++) { const z0 = -W + 2 * W * q / nz, z1 = -W + 2 * W * (q + 1) / nz; K.tube('metal', xa, f(xa, z0) - 0.1, z0, xa, f(xa, z1) - 0.1, z1, 0.09, P.iron, 4); }
    }
  } else {
    K.ceil('sky', x0, -vh, x1, vh, TOP + 0.3, 0xffffff, 2.4);
    for (let k = 0; k <= nb; k++) K.box('satin', x0 + k * bay, TOP - 0.1, 0, 0.3, 0.45, P.VW, P.trim);
    for (const z of [-vh / 3, vh / 3]) K.box('satin', 0, TOP, z, L, 0.3, 0.2, P.trim);
    for (const s of [-1, 1]) K.box('satin', 0, TOP - 0.1, s * vh, L, 0.5, 0.3, P.trim);
  }
  // big end windows of the atrium
  for (const [x, ry] of [[x0 + 0.04, HALF], [x1 - 0.04, -HALF]]) {
    const y0 = H1 + 1.2, y1 = (canopy ? TOP + P.rise - 1.5 : TOP) - 0.5;
    K.quad('sky', x, (y0 + y1) / 2, 0, P.VW - 1.6, y1 - y0, ry, 0xffffff, 2.4);
    K.box('satin', x, y0 - 0.25, 0, 0.16, 0.25, P.VW - 1.2, P.trim); for (const s of [-1, 1]) K.box('satin', x, y0, s * (P.VW / 2 - 0.7), 0.16, y1 - y0, 0.22, P.trim);
  }

  // ---- entrance (west wall)
  const door = slidingDoor(S, x0, 0, HALF, { w: 3.2, frame: P.iron });
  K.quad('out', x0 - 5, 3.1, 0, 13, 6.5, HALF, 0xffffff, [0, 0, 1, 1]);
  for (const s of [-1, 1]) K.box('matte', x0 - 2.5, 0, s * 3.5, 5, 2.8, 0.2, 0x3a3d42);
  K.ceil('matte', x0 - 5, -3.4, x0, 3.4, 2.72, 0x4a4d52);
  K.floor('matte', x0 + 0.15, -1.7, x0 + 1.7, 1.7, 0.006, 0x2a2c2f);
  S.sign(S.label(name.toUpperCase(), { bg: P.sign.bg, fg: P.sign.fg, font: P.sign.font, px: 120, line: rgb('#' + P.accent.toString(16).padStart(6, '0')) }), x0 + 0.075, 3.45, 0, 0.78, HALF, 6.2);
  K.box('satin', x0 + 0.03, 2.96, 0, 0.06, 1.0, 6.7, num(P.sign.bg));
  for (const [s, txt, sub] of [[-1, 'HOŞ GELDİNİZ', 'WELCOME'], [1, 'KAT PLANI', 'Mağazalar · Yemek katı · WC']]) {
    K.box('satin', x0 + 0.06, 0.9, s * 5.4, 0.08, 2.0, 1.5, 0x23262a);
    S.sign(S.label(txt, { bg: P.sign.bg, fg: P.sign.fg, sub, subFg: '#ffffff', font: P.sign.font, px: 84 }), x0 + 0.11, 1.9, s * 5.4, 0.62, HALF, 1.4);
  }
  S.poi('door_out', 'door_out', 'Çıkış', x0 + 1.3, 0, 1.6);
  S.spawns.door = { x: x0 + 2.6, z: 0, rot: HALF };

  // ---- shop rows
  const nS = (P.row.match(/S/g) || []).length, nd = P.row.length - nS, a = P.shopW, b = (xs1 - xs0 - nS * a) / Math.max(1, nd);
  const kinds = [['market', 'clothes', 'shoes'], ['electronics', 'perfume', 'souvenir']];
  [-1, 1].forEach((s, side) => {
    let x = xs0, si = 0, di = side * 3;
    for (const ch of P.row) {
      const w = ch === 'S' ? a : b, cx = x + w / 2; x += w;
      K.at(cx, 0, s * hw, s > 0 ? PI : 0, () => (ch === 'S' ? shopUnit(S, P, kinds[side][si++], a, SOF, r, WALL) : decorFront(S, P, DECOR_WORDS[di++ % DECOR_WORDS.length], b, SOF, di, WALL)));
      if (ch === 'd') bench(K, cx, s * (hw - 0.75), s > 0 ? PI : 0, Math.min(2.4, b - 1.6), { top: P.bench }, (i, wx, wz, yaw) => S.seat(`w${side}${di}_${i}`, wx, wz, yaw));
    }
  });

  // ---- escalators, bridge, central feature with the two bench POIs
  const xb = escalators(S, x0 + 7.5, H1, city === 'ams' ? 0x3a3d40 : P.trim);
  K.box('plaster', xb + 1.5, H1 - 0.45, 0, 3, 0.45, P.VW, P.soffit, { uv: 3 });
  for (const e of [-1, 1]) { K.box('satin', xb + 1.5 + e * 1.5, H1 - 0.6, 0, 0.2, 0.8, P.VW, P.trim); if (e > 0) K.quad('glass', xb + 2.95, H1 + 0.72, 0, P.VW, 1.0, HALF); else for (const s of [-1, 1]) K.quad('glass', xb + 0.05, H1 + 0.72, s * (vh + 1.6) / 2, vh - 1.6, 1.0, HALF); }
  for (const s of [-1, 1]) for (let i = 0; i < 2; i++) plant(K, xb - 2.4 + i * 1.5, s * 0.75, 0.8, 0x4a4d52, i);
  const xf = Math.min(xs1 - 3.4, (xb + 3 + xs1) / 2 + 0.5), bz = P.feature === 'patio' ? 2.3 : P.feature === 'trees' ? 0.9 : 1.75;
  if (P.feature === 'lamp') {
    K.cyl('satin', xf, 0, 0, 1.0, 0.5, P.trim, 8, { ao: 0.25 }); K.cyl('metal', xf, 0.5, 0, 0.16, 0.5, P.iron, 8); K.cyl('metal', xf, 1.0, 0, 0.07, 3.0, P.iron, 6);
    for (let k = 0; k < 4; k++) { const an = k * HALF + 0.785, dx = Math.cos(an) * 0.75, dz = Math.sin(an) * 0.75; K.tube('metal', xf, 3.5, 0, xf + dx, 3.8, dz, 0.03, P.iron, 4); K.ball('glow', xf + dx, 4.0, dz, 0.36, 0.36, 0.36, 0xfff0c4); }
    K.ball('glow', xf, 4.3, 0, 0.44, 0.44, 0.44, 0xfff0c4); K.block(xf - 1, -1, xf + 1, 1); K.shadow(xf, 0, 3.4, 3.4);
  } else if (P.feature === 'garden') {
    K.box('wood', xf, 0, 0, 2.6, 0.5, 2.6, 0xffffff, { uv: 1.6, ao: 0.25 }); K.box('matte', xf, 0.5, 0, 2.4, 0.04, 2.4, 0x3a2f24); tree(K, xf, 0, 5.5, 0.9, 0x8a6a45);
    for (let k = 0; k < 6; k++) K.ball('matte', xf + Math.cos(k * 1.05) * 0.85, 0.72, Math.sin(k * 1.05) * 0.85, 0.7, 0.5, 0.7, k & 1 ? 0x4d7a3c : 0x6a9346);
    K.block(xf - 1.3, -1.3, xf + 1.3, 1.3); K.shadow(xf, 0, 4.2, 4.2);
  } else if (P.feature === 'island') {
    K.cyl('satin', xf, 0, 0, 1.25, 0.45, 0xf4f5f6, 14, { ao: 0.2 }); K.cone('satin', xf, 0.45, 0, 0.5, 1.9, P.accent, 12); K.block(xf - 1.25, -1.25, xf + 1.25, 1.25); K.shadow(xf, 0, 3.8, 3.8);
    for (let k = 0; k < 9; k++) { const hx = x0 + 9 + k * (L - 24) / 8, hy = H1 + 2.5 + (k * 37 % 50) / 10, c = [P.accent, 0x2fb5c9, 0xf2c230][k % 3]; K.box('glow', hx, hy, ((k * 29) % 30 - 15) / 10, 0.5, 0.5, 0.5, c); K.box('metal', hx, hy + 0.5, ((k * 29) % 30 - 15) / 10, 0.012, TOP - hy - 0.5, 0.012, 0x9a9da0); }
  } else if (P.feature === 'trees') {
    for (const dx of [-3.2, 0, 3.2]) tree(K, xf + dx, 0, 5.2, 1.1, 0x4a4e54);
    K.box('satin', xf, 0, 0, 5.3, 0.3, 0.5, 0x2b2e33); K.box('satin', xf, 0.3, 0, 5.2, 0.02, 0.42, 0x1a2a36); K.block(xf - 2.65, -0.25, xf + 2.65, 0.25);
  } else {
    K.cyl('wall', xf, 0, 0, 2.0, 0.22, WALL, 16, { uv: TILE }); K.cyl('wall', xf, 0.22, 0, 1.4, 0.23, WALL, 14, { uv: TILE }); K.cyl('matte', xf, 0.45, 0, 1.25, 0.04, 0x3a2f24, 14);
    tree(K, xf, 0, 6, 0.7, 0x8f949a); for (let k = 0; k < 5; k++) K.ball('matte', xf + Math.cos(k * 1.26) * 0.8, 0.66, Math.sin(k * 1.26) * 0.8, 0.7, 0.45, 0.7, k & 1 ? 0x4d7a3c : 0x6a9346);
    K.block(xf - 2, -2, xf + 2, 2); K.shadow(xf, 0, 5.4, 5.4);
  }
  [[-1, 'Bank (batı)'], [1, 'Bank (doğu)']].forEach(([e, n], i) => {
    const bx = P.feature === 'trees' ? xf + e * 1.6 : xf + e * (bz + 0.9), bzz = P.feature === 'trees' ? e * bz : 0, ry = P.feature === 'trees' ? (e > 0 ? 0 : PI) : e * HALF;
    bench(K, bx, bzz, ry, 2.4, { top: P.bench, back: 1 }, (k, wx, wz, yaw) => S.seat(`b${i}_${k}`, wx, wz, yaw));
    S.poi('bench' + (i + 1), 'bench', 'Bank', bx + Math.sin(ry) * 0.95, bzz + Math.cos(ry) * 0.95, 1.3);
  });

  // ---- food court: three stalls on the east wall, tables, WC alcove, vending machines
  const stalls = ['IZGARA & DÜRÜM', P.stall, 'TATLI & KAHVE'], stallCol = [0xb3261e, P.accent, 0x5a3a22], sw = hw * 2 / 3, kc = bayCell(S, 'kitchen');
  K.box('satin', x1 - 1.35, 3.25, 0, 2.7, 0.75, hw * 2, 0x26282c);
  stalls.forEach((nm, i) => K.at(x1, 0, -hw + (i + 0.5) * sw, -HALF, () => {
    for (let k = 0; k < 2; k++) K.quad('sign' + kc.page, (k - 0.5) * (sw - 0.3) / 2, 1.4, 0.03, (sw - 0.3) / 2, 2.4, 0, 0xffffff, k ? [kc.uv[2], kc.uv[1], kc.uv[0], kc.uv[3]] : kc.uv);
    K.box('satin', 0, 0, 2.2, sw - 0.5, 1.02, 0.7, stallCol[i], { ao: 0.25 }); K.box('satin', 0, 1.02, 2.2, sw - 0.4, 0.04, 0.82, 0xe9e7e2);
    K.quad('glass', -0.6, 1.3, 2.52, sw * 0.45, 0.46, 0); K.box('glow', -0.6, 1.07, 2.25, sw * 0.42, 0.05, 0.4, 0xffd9a0); K.box('satin', sw * 0.3, 1.06, 2.2, 0.32, 0.3, 0.3, 0x1d1f22);
    for (const e of [-1, 1]) K.box('plaster', e * sw / 2, 0, 1.3, 0.14, 3.25, 2.6, 0xf2efe8, { uv: 3 });
    S.sign(S.label(nm, { bg: '#26282c', fg: i === 1 ? P.sign.fg : '#ffd27a', px: 100, sub: ['Izgara · Dürüm · Ayran', 'Günün yemeği · Sıcak yemek', 'Tatlı · Kahve · Çay'][i], subFg: '#ffffff' }), 0, 3.62, 2.72, 0.6, 0, sw - 0.5);
    K.box('glow', 0, 3.22, 2.4, sw - 0.6, 0.03, 0.25, 0xfff0d0);
    S.npc('staff', ...K.pt(0, 1.2), K.yaw);
    K.block(-sw / 2, 0, sw / 2, 2.62);
  }));
  S.poi('foodcourt', 'foodcourt', 'Yemek katı', x1 - 3.4, 0, 1.9);
  // WC alcove (north wall) and vending machines (south wall)
  const wx = xs1 + 3.2;
  nav.fill(wx - 1.1, -hw - 2.4, wx + 1.1, -hw + 0.4, 0);
  K.box('plaster', wx, 0, -hw - 2.5, 2.4, SOF, 0.1, 0xe9ecee, { uv: 3 }); for (const e of [-1, 1]) K.box('plaster', wx + e * 1.25, 0, -hw - 1.25, 0.1, SOF, 2.5, 0xe9ecee, { uv: 3 });
  K.ceil('plaster', wx - 1.2, -hw - 2.5, wx + 1.2, -hw, 2.9, 0xf6f6f4, 3); K.ceil('glow', wx - 0.5, -hw - 1.5, wx + 0.5, -hw - 1.2, 2.89, 0xf4f8ff);
  const wcC = S.cell('wcdoor', 160, 384, (g, w, h) => { g.fillStyle = '#d7dadd'; g.fillRect(-2, -2, w + 4, h + 4); g.fillStyle = '#eef0f2'; g.fillRect(8, 8, w - 16, h - 12); g.fillStyle = '#0b5cad'; cR(g, 34, 60, 92, 92, 8); drawWC(g, 34, 60, 92, '#ffffff'); g.fillStyle = '#8a8f94'; cR(g, w - 34, h * 0.55, 14, 44, 5); });
  for (const e of [-1, 1]) K.quad('sign' + wcC.page, wx + e * 0.56, 1.05, -hw - 2.44, 0.9, 2.1, 0, 0xffffff, wcC.uv);
  S.sign(S.cell('wcsign', 420, 150, (g, w, h) => { g.fillStyle = '#0b5cad'; g.fillRect(-2, -2, w + 4, h + 4); drawWC(g, 8, 8, 134, '#ffffff'); fitText(g, 'WC', 160, 82, 240, 78, '#ffffff'); fitText(g, 'Tuvaletler', 160, 130, 250, 40, '#ffd200'); }), wx, 3.3, -hw + 0.07, 0.62, 0);
  S.poi('wc', 'wc', 'Tuvaletler', wx, -hw - 0.9, 1.4);
  const vend = S.cell('vend', 200, 384, (g, w, h) => { g.fillStyle = '#15181c'; g.fillRect(-2, -2, w + 4, h + 4); const rr = rng(5); for (let j = 0; j < 6; j++) for (let i = 0; i < 5; i++) { g.fillStyle = ['#e23b2e', '#f2c230', '#2e9e5b', '#1f66c1', '#f08a2a', '#ffffff'][(rr() * 6) | 0]; cR(g, 14 + i * 36, 16 + j * 50, 24, 38, 4); } g.fillStyle = '#2a2f36'; g.fillRect(10, 318, w - 20, 54); });
  for (let i = 0; i < 2; i++) { const vx = xs1 + 2.2 + i * 1.15; K.box('satin', vx, 0, hw - 0.42, 1.0, 1.95, 0.8, i ? 0xb3261e : 0x1b4f96, { ao: 0.2 }); K.quad('sign' + vend.page, vx - 0.08, 1.05, hw - 0.83, 0.7, 1.5, PI, 0xffffff, vend.uv); K.block(vx - 0.5, hw - 0.85, vx + 0.5, hw); }
  for (let i = 0; i < 4; i++) plant(K, xs1 + 5.4 + i * 1.5, hw - 0.5, 0.85, 0x4a4d52, i);
  // tables and chairs (instanced), seats and seated guests
  const tabs = [], chairs = [], spots = [];
  for (const tx of [xs1 + 2.7, xs1 + 5.7]) for (let tz = -hw + 2.1; tz <= hw - 2.1 + 1e-6; tz += 3) {
    if (!clearArea(nav, tx - 1.1, tz - 1.1, tx + 1.1, tz + 1.1)) continue;
    tabs.push(new M4().makeTranslation(tx, 0, tz)); K.shadow(tx, tz, 2.5, 2.5);
    for (let k = 0; k < 4; k++) { const an = k * HALF, cx = tx + Math.sin(an) * 0.72, cz = tz + Math.cos(an) * 0.72; chairs.push(new M4().makeRotationY(an + PI).setPosition(cx, 0, cz)); spots.push([cx, cz, an + PI]); }
  }
  for (const m of tabs) nav.fill(m.elements[12] - 0.4, m.elements[14] - 0.4, m.elements[12] + 0.4, m.elements[14] + 0.4, 5);
  for (const [cx, cz] of spots) nav.fill(cx - 0.2, cz - 0.2, cx + 0.2, cz + 0.2, 5);
  S.inst('main', tableGeometry(0.8, 0.8, 0xe6e0d4), 'satin', tabs, 'tables'); S.inst('main', chairGeometry(P.bench === 0xf0f0f0 ? 0xd9dadc : P.bench), 'satin', chairs, 'chairs');

  // ---- people: staff were added with their counters; walkers on loops, guests at the tables
  spots.forEach(([cx, cz, rot], i) => (i % 5 === 2 ? S.npc('seated', cx, cz, rot, { anim: 'sit' }) : S.seat('fc' + i, cx, cz, rot)));
  const zw = vh + 1.45, cross = (xFrom, xTo) => { const st = xTo > xFrom ? 0.05 : -0.05; for (let x = xFrom; (xTo - x) * st >= 0; x += st) if (lineFree(nav, x, -zw, x, zw)) return x; return null; };
  const xa = cross(x0 + 3.2, x0 + 6), xm = cross(xb + 1.5, xb + 2.9), xe2 = cross(xs1 + 1.1, xs1 - 3);
  const walk = pts => { for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; if (p[0] == null || q[0] == null || !lineFree(nav, p[0], p[1], q[0], q[1])) return; } S.npc('shopper', pts[0][0], pts[0][1], 0, { anim: 'walk', path: pts.concat([pts[0]]), data: { suitcase: false } }); };
  walk([[xa, -zw], [xe2, -zw], [xe2, zw], [xa, zw]]); walk([[xe2, zw], [xa, zw], [xa, -zw], [xe2, -zw]]);
  walk([[x0 + 5.6, -2.7], [xb + 1.5, -2.7], [xb + 1.5, 2.7], [x0 + 5.6, 2.7]]);
  walk([[xm, zw], [xm, -zw], [xa, -zw], [xa, zw]]); walk([[xm, -zw], [xm, zw], [xe2, zw], [xe2, -zw]]);

  // ---- light: the hall follows the daylight in the roof a little
  const hemi = lightRig(S, 'main', { sky: P.hemi[0], ground: P.hemi[1], hemi: P.hemi[2], key: 1.0, kx: 4, kz: 3 }), base = P.hemi[2];
  let ln = -1;
  S.tick.push((dt, t, p, atmo) => { const n = atmo && typeof atmo.night === 'number' ? atmo.night : 0; if (Math.abs(n - ln) > 0.01) { ln = n; hemi.intensity = base * (1 - 0.25 * n); } });
  return finish(S, { ceiling: SOF, surface: 'stone', city, name, door });
}

// ====================================================================== furniture for rooms
/** Sofa or armchair along local x, sitter looks along local +z. onSeat(i, wx, wz, yaw). */
function sofa(K, x, z, ry, len, col, onSeat, leg = 0x2a2420) {
  K.at(x, 0, z, ry, () => {
    const n = Math.max(1, Math.round((len - 0.3) / 0.65)), sw = (len - 0.36) / n;
    K.box('matte', 0, 0.1, 0, len, 0.3, 0.86, col, { ao: 0.25 }); K.box('matte', 0, 0.4, -0.34, len, 0.5, 0.2, col);
    for (const s of [-1, 1]) K.box('matte', s * (len / 2 - 0.09), 0.1, 0, 0.18, 0.56, 0.86, col);
    for (let i = 0; i < n; i++) { const sx = (i - (n - 1) / 2) * sw; K.box('matte', sx, 0.38, 0.06, sw - 0.03, 0.1, 0.62, col); K.box('matte', sx, 0.48, -0.2, sw - 0.05, 0.36, 0.12, col, { rx: -0.2 }); if (onSeat) { const [wx, wz] = K.pt(sx, 0.08); onSeat(i, wx, wz, K.yaw); } }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.box('satin', sx * (len / 2 - 0.08), 0, sz * 0.36, 0.05, 0.1, 0.05, leg);
    K.shadow(0, 0, len + 0.5, 1.4); K.block(-len / 2, -0.44, len / 2, 0.42);
  });
}
/** Bed centred on (x, z), head towards local -z. o: { w, len, frame, cover, sheet, runner, head } */
function bed(K, x, z, ry, o = {}) {
  const w = o.w || 1.6, len = o.len || 2.0, hw = w / 2;
  K.at(x, 0, z, ry, () => {
    K.box(o.mat || 'wood', 0, 0.08, 0, w + 0.06, 0.24, len + 0.04, o.frame ?? 0xffffff, { uv: 1.2, ao: 0.3 }); K.box('matte', 0, 0.32, 0, w, 0.22, len, o.sheet ?? 0xf4f2ee);
    K.box('matte', 0, 0.5, len * 0.14, w + 0.04, 0.07, len * 0.72, o.cover ?? 0xe9e6df); K.box('matte', 0, 0.535, -len * 0.2, w + 0.02, 0.04, 0.12, o.sheet ?? 0xf4f2ee);
    const np = w > 1.2 ? 2 : 1; for (let i = 0; i < np; i++) K.box('matte', (i - (np - 1) / 2) * (w / np), 0.54, -len / 2 + 0.3, w / np - 0.12, 0.13, 0.42, 0xfbfaf7, { rx: -0.12 });
    if (o.runner != null) K.box('matte', 0, 0.565, len * 0.34, w + 0.06, 0.02, 0.5, o.runner);
    if (o.head !== 0) K.box(o.mat || 'wood', 0, 0, -len / 2 - 0.05, w + 0.2, o.head || 1.1, 0.08, o.frame ?? 0xffffff, { uv: 1.2 });
    K.shadow(0, 0, w + 0.7, len + 0.6); K.block(-hw - 0.03, -len / 2 - 0.09, hw + 0.03, len / 2 + 0.02);
  });
}
/** Steel bunk bed, 0.95 x 2.0 m, head towards local -z; the ladder is on the local +x side. */
function bunk(K, x, z, ry, covers, frame = 0x3a3d42) {
  K.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.box('satin', sx * 0.45, 0, sz * 0.98, 0.05, 1.78, 0.05, frame);
    [0.32, 1.3].forEach((y, i) => {
      K.box('satin', 0, y - 0.06, 0, 0.9, 0.06, 1.96, frame); K.box('matte', 0, y, 0, 0.84, 0.14, 1.9, 0xf1efea); K.box('matte', 0, y + 0.14, 0.2, 0.86, 0.05, 1.4, covers[i]);
      K.box('matte', 0, y + 0.15, -0.72, 0.6, 0.1, 0.36, 0xfbfaf7); for (const sx of [-1, 1]) K.box('satin', sx * 0.45, y + 0.3, 0, 0.03, 0.04, 1.96, frame);
      K.box('satin', 0, y + 0.3, -0.98, 0.9, 0.04, 0.03, frame);
    });
    for (const sz of [0.45, 0.8]) K.box('satin', 0.47, 0.1, sz, 0.03, 1.5, 0.03, frame); for (let k = 0; k < 4; k++) K.box('satin', 0.47, 0.3 + k * 0.3, 0.625, 0.03, 0.03, 0.36, frame);
    K.shadow(0, 0, 1.5, 2.5); K.block(-0.48, -1.0, 0.5, 1.0);
  });
}
/** Table or floor lamp with a glowing shade. */
function lamp(K, x, y, z, h = 0.45, shade = 0xffe9c4, base = 0x2a2420) {
  K.cyl('satin', x, y, z, 0.07, 0.02, base, 8); K.cyl('satin', x, y + 0.02, z, 0.015, h - 0.2, base, 5, { open: true }); K.cyl('glow', x, y + h - 0.2, z, 0.13, 0.2, shade, 10, { open: true });
}
/** Gathered curtain: folds of cloth w wide hanging from h, in the plane of local x. */
function curtain(K, x, z, w, h, ry, col, y0 = 0.05) {
  K.at(x, 0, z, ry, () => { const n = Math.max(3, Math.round(w / 0.12)); for (let i = 0; i < n; i++) K.box('matte', -w / 2 + (i + 0.5) * w / n, y0, (i & 1) * 0.05, w / n + 0.01, h - y0, 0.04, col, { ry: (i & 1 ? 0.5 : -0.5) }); });
}
function paintArt(g, w, h, seed, pal) {
  const r = rng(seed * 53 + 7); g.fillStyle = pal[0]; g.fillRect(-2, -2, w + 4, h + 4);
  for (let i = 0; i < 7; i++) { g.globalAlpha = 0.55 + r() * 0.4; g.fillStyle = pal[1 + (r() * (pal.length - 1) | 0)]; if (r() < 0.5) g.fillRect(r() * w * 0.8, r() * h * 0.8, w * (0.15 + r() * 0.4), h * (0.1 + r() * 0.4)); else cO(g, r() * w, r() * h, w * (0.08 + r() * 0.2)); }
  g.globalAlpha = 1; g.strokeStyle = 'rgba(30,26,22,0.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(w * 0.1, h * (0.3 + r() * 0.4)); g.bezierCurveTo(w * 0.4, h * r(), w * 0.6, h * r(), w * 0.92, h * (0.3 + r() * 0.4)); g.stroke();
}
/** Framed picture on a wall. */
function picture(S, x, y, z, w, h, ry, seed, pal = ['#efe7d6', '#2f5d7a', '#c9773a', '#3f5a47', '#d9a441'], frame = 0x2a2420) {
  const K = S.K, c = S.cell('art|' + seed + pal[1], 192, Math.round(192 * h / w), (g, cw, ch) => paintArt(g, cw, ch, seed, pal));
  K.box('satin', x, y - h / 2 - 0.03, z, ry % PI ? 0.03 : w + 0.06, h + 0.06, ry % PI ? w + 0.06 : 0.03, frame);
  K.quad('sign' + c.page, x + Math.sin(ry) * 0.02, y, z + Math.cos(ry) * 0.02, w, h, ry, 0xffffff, c.uv);
}
/** Painted view out of a window: centre panel `dist` beyond the wall and two angled wings, so no gap shows at any angle.
 *  The wall is in the plane of local x, the room on local +z. */
function backdrop(K, mat, x, dist, w, y0, y1, uv = [0, 0, 1, 1]) {
  const u0 = uv[0], u1 = uv[2], um = (u1 - u0) * 0.22, wing = 5;
  K.quad4(mat, [x - w / 2, y0, -dist], [x + w / 2, y0, -dist], [x + w / 2, y1, -dist], [x - w / 2, y1, -dist], 0xffffff, [u0 + um, uv[1], u1 - um, uv[3]]);
  K.quad4(mat, [x - w / 2 - wing, y0, -0.3], [x - w / 2, y0, -dist], [x - w / 2, y1, -dist], [x - w / 2 - wing, y1, -0.3], 0xffffff, [u0, uv[1], u0 + um, uv[3]]);
  K.quad4(mat, [x + w / 2, y0, -dist], [x + w / 2 + wing, y0, -0.3], [x + w / 2 + wing, y1, -0.3], [x + w / 2, y1, -dist], 0xffffff, [u1 - um, uv[1], u1, uv[3]]);
  const vt = uv[3] - (uv[3] - uv[1]) * 0.012;                                 // a lid of plain sky, for looking up through the opening
  K.quad4(mat, [x - w / 2 - wing, y1, -0.3], [x + w / 2 + wing, y1, -0.3], [x + w / 2 + wing, y1, -dist], [x - w / 2 - wing, y1, -dist], 0xffffff, [u0, vt, u1, uv[3]]);
}
/** A window in a wall in the plane of local x at z = 0 (room on +z): reveal, frame, glass, sill. */
function windowAt(K, x, w, y0, y1, frame = 0xf1efe9, bars = 2) {
  const h = y1 - y0;
  K.quad('glass', x, y0 + h / 2, -0.06, w, h, 0);
  for (const s of [-1, 1]) K.box('satin', x + s * w / 2, y0, -0.08, 0.07, h, 0.14, frame);
  K.box('satin', x, y1 - 0.035, -0.08, w, 0.07, 0.14, frame); K.box('satin', x, y0 - 0.04, -0.02, w + 0.16, 0.05, 0.3, frame);
  for (let i = 1; i < bars; i++) K.box('satin', x - w / 2 + i * w / bars, y0, -0.07, 0.05, h, 0.06, frame);
  K.box('matte', x, y0 - 0.5, -0.55, w + 2, 0.12, 0.9, 0x8d8a84);          // ledge outside: hides the lower edge of the view
}
/** City skyline for a high window: sky, a far silhouette with the city's landmark, nearer roofs. */
function paintSkyline(g, w, h, city, seed = 2) {
  const r = rng(seed + hash(city) % 89), sky = g.createLinearGradient(0, 0, 0, h * 0.75);
  sky.addColorStop(0, '#7fb0de'); sky.addColorStop(0.7, '#cfe2f1'); sky.addColorStop(1, '#f1e9da'); g.fillStyle = sky; g.fillRect(-2, -2, w + 4, h + 4);
  g.fillStyle = 'rgba(255,255,255,0.75)'; for (let i = 0; i < 6; i++) { const cx = r() * w, cy = h * (0.1 + r() * 0.3), s = 20 + r() * 40; for (let k = 0; k < 5; k++) { g.globalAlpha = 0.25; cO(g, cx + (k - 2) * s * 0.55, cy + (k % 2) * 6, s * (0.5 + (k % 3) * 0.14)); } } g.globalAlpha = 1;
  const hz = h * 0.62, far = '#8d9aad', mid = { ams: '#8a5a44', cph: '#b0603f', bru: '#a89878', ber: '#9a968c', par: '#b9ad94' }[city] || '#9a968c';
  g.fillStyle = far; for (let x = 0; x < w;) { const bw = 14 + r() * 40, bh = 12 + r() * 46; g.fillRect(x, hz - bh, bw, bh + 4); x += bw; }
  const lx = w * 0.64;
  if (city === 'par') { g.beginPath(); g.moveTo(lx - 46, hz); g.quadraticCurveTo(lx - 8, hz - 70, lx - 3, hz - 190); g.lineTo(lx + 3, hz - 190); g.quadraticCurveTo(lx + 8, hz - 70, lx + 46, hz); g.lineTo(lx + 26, hz); g.quadraticCurveTo(lx, hz - 52, lx - 26, hz); g.fill(); g.fillRect(lx - 24, hz - 62, 48, 5); g.fillRect(lx - 13, hz - 112, 26, 4); }
  else if (city === 'ber') { g.fillRect(lx - 3, hz - 170, 6, 170); cO(g, lx, hz - 118, 13); g.fillRect(lx - 1, hz - 215, 2, 60); g.beginPath(); g.arc(lx - 150, hz - 30, 34, PI, TAU); g.fill(); g.fillRect(lx - 153, hz - 82, 6, 20); }
  else if (city === 'bru') { const pts = [[0, -120], [-34, -98], [34, -98], [0, -76], [-34, -54], [34, -54], [0, -32], [-34, -140 + 20], [0, -160]]; g.strokeStyle = far; g.lineWidth = 4; g.beginPath(); for (const [a, b] of [[0, 3], [3, 6], [1, 3], [2, 3], [4, 3], [5, 3], [0, 8], [1, 4], [2, 5]]) { g.moveTo(lx + pts[a][0], hz + pts[a][1]); g.lineTo(lx + pts[b][0], hz + pts[b][1]); } g.stroke(); for (const [a, b] of pts) cO(g, lx + a, hz + b, 10); g.fillRect(lx - 220, hz - 130, 7, 130); cP(g, [[lx - 226, hz - 130], [lx - 216.5, hz - 176], [lx - 207, hz - 130]]); }
  else if (city === 'cph') { for (const [dx, hh] of [[0, 150], [-120, 110], [140, 96]]) { g.fillRect(lx + dx - 9, hz - hh * 0.6, 18, hh * 0.6); cP(g, [[lx + dx - 11, hz - hh * 0.6], [lx + dx, hz - hh], [lx + dx + 11, hz - hh * 0.6]]); g.fillRect(lx + dx - 1, hz - hh - 16, 2, 18); } }
  else { g.fillRect(lx - 10, hz - 120, 20, 120); g.fillRect(lx - 7, hz - 150, 14, 32); cP(g, [[lx - 8, hz - 150], [lx, hz - 186], [lx + 8, hz - 150]]); cO(g, lx, hz - 190, 5); }
  for (let x = -6; x < w;) {             // nearer roofs
    const bw = 34 + r() * 50, bh = h * (0.14 + r() * 0.2), top = h - bh - h * 0.04; g.fillStyle = rgb(mid, (r() - 0.5) * 30); g.fillRect(x, top, bw, bh + 30);
    if (city === 'ams' || city === 'bru') cP(g, [[x, top], [x + bw / 2, top - bw * 0.4], [x + bw, top]]); else if (city === 'par') { g.fillStyle = '#5a6068'; g.fillRect(x, top - 12, bw, 14); } else if (city === 'cph') { g.fillStyle = '#9a4a34'; cP(g, [[x, top], [x + bw * 0.15, top - 16], [x + bw * 0.85, top - 16], [x + bw, top]]); }
    g.fillStyle = 'rgba(30,40,52,0.75)'; for (let j = 0; j < 3; j++) for (let i = 0; i < Math.floor(bw / 13); i++) g.fillRect(x + 5 + i * 13, top + 8 + j * 20, 6, 10);
    x += bw + 1;
  }
}

// ====================================================================== hotels
const HOTELS = {
  hostel: { n: 'Gezgin Hostel', LW: 9, LD: 7, H: 3.0, RW: 6, RD: 5.5, RH: 2.7, doorX: 3, wall: 0xf2ead8, accent: 0xe07a3a, panel: '#e07a3a', fg: '#ffffff', room: '3', sofa: 0x3f7f8a, desk: 2.4 },
  standard: { n: 'Otel Merkez', LW: 11, LD: 8, H: 3.2, RW: 4.5, RD: 6.5, RH: 2.7, doorX: 0.75, wall: 0xefeae0, accent: 0x2f5d7a, panel: '#23415a', fg: '#ffffff', room: '105', sofa: 0x4a6078, desk: 3.0 },
  luxury: { n: 'Grand Hotel', LW: 14, LD: 10, H: 4.2, RW: 9, RD: 6.5, RH: 3.0, doorX: 1.5, wall: 0xf1ebdf, accent: 0xb8924a, panel: '#2a2420', fg: '#d9b56a', room: '501', sofa: 0x6a2f3a, desk: 3.6 },
};
/** Bathroom in the south-east corner of a room (local frame of the room): partitions, tiles, shower, basin, toilet. */
function bathroom(S, bx0, bz0, bx1, bz1, dz0, dz1, RH, lux) {
  const K = S.K, T = 1.2, W = 0xffffff;
  K.floor('tile', bx0, bz0, bx1, bz1, 0.006, lux ? W : 0xdfe5e6, T);
  K.box('plaster', bx0 - 0.05, 0, (bz0 + dz0) / 2, 0.1, RH, dz0 - bz0, W, { uv: 3 }); K.box('plaster', bx0 - 0.05, 0, (dz1 + bz1) / 2, 0.1, RH, bz1 - dz1, W, { uv: 3 }); K.box('plaster', bx0 - 0.05, 2.05, (dz0 + dz1) / 2, 0.1, RH - 2.05, dz1 - dz0, W, { uv: 3 });
  K.box('plaster', (bx0 + bx1) / 2 - 0.05, 0, bz0 - 0.05, bx1 - bx0 + 0.1, RH, 0.1, W, { uv: 3 });
  K.block(bx0 - 0.1, bz0 - 0.1, bx0, dz0); K.block(bx0 - 0.1, dz1, bx0, bz1); K.block(bx0 - 0.1, bz0 - 0.1, bx1, bz0);
  for (const s of [-1, 1]) K.box('wood', bx0 - 0.05, 0, s < 0 ? dz0 + 0.03 : dz1 - 0.03, 0.14, 2.05, 0.06, W, { uv: 1.2 });
  K.box('wood', bx0 + 0.42, 0, dz0 + 0.03, 0.84, 2.0, 0.04, W, { uv: 1.2 });                                   // door leaf standing open
  // tiled linings
  K.quad('tile', bx0 + 0.005, RH / 2, (bz0 + dz0) / 2, dz0 - bz0, RH, HALF, W, T); K.quad('tile', bx0 + 0.005, RH / 2, (dz1 + bz1) / 2, bz1 - dz1, RH, HALF, W, T);
  K.quad('tile', (bx0 + bx1) / 2, RH / 2, bz0 + 0.005, bx1 - bx0, RH, 0, W, T); K.quad('tile', bx1 - 0.005, RH / 2, (bz0 + bz1) / 2, bz1 - bz0, RH, -HALF, W, T); K.quad('tile', (bx0 + bx1) / 2, RH / 2, bz1 - 0.005, bx1 - bx0, RH, PI, W, T);
  // shower in the north-east corner
  const sx = bx1 - 0.5, sz = bz0 + 0.5, ch = 0xd4d8db;
  K.box('satin', sx, 0, sz, 1.0, 0.07, 1.0, 0xf4f5f5); K.quad('glass', bx1 - 1.0, 1.05, sz, 1.0, 1.95, HALF); K.quad('glass', sx, 1.05, bz0 + 1.0, 1.0, 1.95, 0);
  K.cyl('metal', bx1 - 1.0, 0.07, bz0 + 1.0, 0.018, 1.95, ch, 5); K.box('metal', sx, 2.0, bz0 + 1.0, 1.0, 0.03, 0.03, ch); K.box('metal', bx1 - 1.0, 2.0, sz, 0.03, 0.03, 1.0, ch);
  K.cyl('metal', bx1 - 0.08, 1.0, sz, 0.014, 1.15, ch, 5); K.tube('metal', bx1 - 0.08, 2.15, sz, bx1 - 0.4, 2.12, sz, 0.014, ch, 5); K.cyl('metal', bx1 - 0.4, 2.08, sz, 0.11, 0.03, ch, 10); K.box('metal', bx1 - 0.06, 1.05, sz, 0.05, 0.14, 0.14, ch);
  K.block(bx1 - 1.0, bz0, bx1, bz0 + 1.02);
  // vanity with mirror on the south wall, toilet beside it
  const vx = bx0 + 0.75;
  K.box(lux ? 'tile' : 'satin', vx, 0, bz1 - 0.27, 1.0, 0.82, 0.52, lux ? W : 0xe9e6df, { uv: T, ao: 0.2 }); K.box('satin', vx, 0.82, bz1 - 0.27, 1.06, 0.04, 0.56, lux ? 0x2a2420 : 0xf4f5f5); K.cyl('satin', vx, 0.84, bz1 - 0.3, 0.2, 0.03, 0xffffff, 12);
  K.cyl('metal', vx, 0.86, bz1 - 0.08, 0.014, 0.16, ch, 5); K.tube('metal', vx, 1.02, bz1 - 0.08, vx, 1.0, bz1 - 0.24, 0.012, ch, 4);
  K.quad('mirror', vx, 1.55, bz1 - 0.012, 0.9, 0.9, PI); K.box('glow', vx, 2.05, bz1 - 0.05, 0.8, 0.06, 0.06, 0xfff6e6);
  K.box('matte', vx + 0.62, 0.95, bz1 - 0.04, 0.2, 0.5, 0.04, lux ? 0xf4f2ee : 0x4a8aa0);                         // towel
  K.block(vx - 0.53, bz1 - 0.55, vx + 0.53, bz1);
  const tx = bx1 - 0.3;
  K.box('satin', tx, 0, bz1 - 0.42, 0.38, 0.4, 0.56, 0xf7f8f8, { ao: 0.2 }); K.box('satin', tx, 0.4, bz1 - 0.42, 0.4, 0.03, 0.58, 0xffffff); K.box('satin', tx, 0.4, bz1 - 0.1, 0.4, 0.42, 0.18, 0xf7f8f8);
  K.block(tx - 0.2, bz1 - 0.72, tx + 0.2, bz1);
  K.ceil('glow', (bx0 + bx1) / 2 - 0.3, (bz0 + bz1) / 2 - 0.3, (bx0 + bx1) / 2 + 0.3, (bz0 + bz1) / 2 + 0.3, RH - 0.01, 0xfdfcf6);
  const [px, pz] = K.pt(bx1 - 1.4, bz0 + 0.6); S.poi('shower', 'shower', 'Duş', px, pz, 1.2);
}

/**
 * Hotel. opts: { tier: 'hostel' | 'standard' | 'luxury', city, name }. Two walk zones in one scene: the lobby (reception,
 * seating, corridor with numbered doors) and, far to the east in the same mask, the player's room. Spawns 'door' (lobby
 * entrance), 'lobby' (corridor, outside the room door) and 'room'. POIs: door_out, reception, room_door { to: 'room' },
 * room_exit { to: 'lobby' }, bed, shower, socket, window. Only the zone the player stands in is drawn.
 */
export function buildHotel(opts = {}) {
  const tier = HOTELS[opts.tier] ? opts.tier : 'standard', T = HOTELS[tier], city = STREET[opts.city] ? opts.city : 'ams', name = opts.name || T.n;
  const { LW, LD, H, RW, RD, RH } = T, CL = 9.5, C0 = 1.25, C1 = 3.25, RX = LW + CL + 12, lux = tier === 'luxury', hos = tier === 'hostel', WALL = T.wall, W = 0xffffff, dx = Math.round(LW * 0.4 * 4) / 4;
  const S = makeScene('hotel_' + tier, -1, -1, RX + RW + 1, Math.max(LD, RD) + 1, ['lobby', 'room']), K = S.K, nav = S.nav;
  S.reflective = lux;
  const FT = lux ? 2.4 : hos ? 1.6 : 2.4;
  S.def('floor', std({ map: S.tex('floor', lux ? () => texMarble('#e9e4d8', '#8a7f6c') : hos ? () => texWood('#c8a877', 8) : () => texTiles({ S: 512, n: 4, cols: ['#cfc8ba', '#c4bcad'], pat: (i, j) => (i + j) & 1, vary: 8 })), roughness: lux ? 0.16 : hos ? 0.5 : 0.32 }));
  S.surf('wood', () => texWood(hos ? '#d2b07c' : lux ? '#6b4a32' : '#a9825a', 6), { roughness: 0.5 });
  S.surf('carpet', () => texCarpet(lux ? '#5a2a34' : hos ? '#4a6a7a' : '#3f4f66', lux ? '#b8924a' : '#8a9aa8'), { roughness: 1 });
  S.surf('tile', lux ? () => texMarble('#f1eee8', '#9a968e', 31) : () => texTiles({ S: 512, n: 8, cols: ['#f1f3f3', '#e8ecec'], pat: (i, j) => (i + j) & 1, vary: 4, specks: 2000, joint: 'rgba(150,158,160,0.7)' }), { roughness: 0.25 });
  outsideMat(S, 'out', S.tex('out', () => { const c = canvas(1024, 512); paintStreet(c.getContext('2d'), 1024, 512, city, 9); return ctex(c, { repeat: true }); })).side = THREE.DoubleSide;
  if (lux) outsideMat(S, 'view', S.tex('view', () => { const c = canvas(1024, 512); paintSkyline(c.getContext('2d'), 1024, 512, city); return ctex(c, { repeat: true }); })).side = THREE.DoubleSide;
  const wq = (m, xa, za, xb, zb, y0, y1, ry, col = WALL, t = 3) => K.quad(m, (xa + xb) / 2, (y0 + y1) / 2, (za + zb) / 2, Math.hypot(xb - xa, zb - za), y1 - y0, ry, col, t);

  // ================= lobby
  K.zone = 'lobby';
  K.floor('floor', 0, 0, LW, LD, 0, W, FT); K.floor('floor', dx - 2.6, LD, dx + 2.6, LD + 5, 0, W, FT); K.floor('carpet', LW, C0, LW + CL, C1, 0, W, 1.2);
  nav.fill(0, 0, LW, LD, 0); nav.fill(LW - 0.4, C0, LW + CL, C1, 0);
  wq('plaster', 0, 0, LW, 0, 0, H, 0); wq('plaster', 0, 0, 0, LD, 0, H, HALF);
  wq('plaster', LW, 0, LW, C0, 0, H, -HALF); wq('plaster', LW, C1, LW, LD, 0, H, -HALF); wq('plaster', LW, C0, LW, C1, 2.5, H, -HALF);
  wq('plaster', 0, LD, dx - 2.6, LD, 0, H, PI); wq('plaster', dx + 2.6, LD, LW, LD, 0, H, PI); wq('plaster', dx - 2.6, LD, dx + 2.6, LD, 2.7, H, PI);
  K.ceil('plaster', 0, 0, LW, LD, H, 0xfbfaf6, 3);
  for (let i = 0; i < Math.round(LW / 2.4); i++) for (let j = 0; j < Math.round(LD / 2.6); j++) { const x = (i + 0.5) * LW / Math.round(LW / 2.4), z = (j + 0.5) * LD / Math.round(LD / 2.6); K.ceil('glow', x - 0.11, z - 0.11, x + 0.11, z + 0.11, H - 0.008, 0xfff3d6); }
  K.box('satin', LW / 2, 0, 0.03, LW, 0.1, 0.03, 0x3a332c); K.box('satin', 0.03, 0, LD / 2, 0.03, 0.1, LD, 0x3a332c); K.box('satin', LW - 0.03, 0, (C1 + LD) / 2, 0.03, 0.1, LD - C1, 0x3a332c);
  if (!hos) { K.quad('wood', LW / 2, 0.6, 0.02, LW, 1.0, 0, W, 1.5); K.quad('wood', 0.02, 0.6, LD / 2, LD, 1.0, HALF, W, 1.5); K.box('satin', LW / 2, 1.1, 0.03, LW, 0.04, 0.05, lux ? T.accent : 0x6b5440); K.box('satin', 0.03, 1.1, LD / 2, 0.05, 0.04, LD, lux ? T.accent : 0x6b5440); }
  else { K.quad('glow', LW / 2, 1.3, 0.015, LW, 0.22, 0, T.accent); K.quad('glow', 0.015, 1.3, LD / 2, LD, 0.22, HALF, 0x3f7f8a); }
  // entrance
  const door = slidingDoor(S, dx, LD, PI, { w: 2.4, zone: 'lobby' });
  K.at(dx, 0, LD, PI, () => backdrop(K, 'out', 0, 5, 9, -0.4, 6.1));
  for (const s of [-1, 1]) K.box('matte', dx + s * 2.7, 0, LD + 2.5, 0.2, 2.8, 5, 0x9a958a); K.ceil('matte', dx - 2.7, LD, dx + 2.7, LD + 5, 2.72, 0xc9c4b8);
  K.floor('matte', dx - 1.3, LD - 1.5, dx + 1.3, LD - 0.15, 0.006, 0x2a2c2f);
  S.poi('door_out', 'door_out', 'Çıkış', dx, LD - 1.3, 1.5); S.spawns.door = { x: dx, z: LD - 2.6, rot: PI };
  // reception desk against the north wall
  const rx = Math.round(LW * 0.36 * 4) / 4, DL = T.desk, pan = num(T.panel);
  K.box('satin', rx, 0, 0.04, DL + 1.2, H - 0.25, 0.08, pan); K.quad('glow', rx, (H - 0.25) / 2 + 0.6, 0.085, DL + 1.2, H - 1.45, 0, pan);
  S.sign(S.label(name, { bg: T.panel, fg: T.fg, font: hos ? SANS : SERIF, px: 110 }), rx, Math.min(H - 0.62, 2.75), 0.09, lux ? 0.6 : 0.5, 0, DL + 0.9);
  const keys = S.cell('keys' + tier, 384, 128, (g, w, h) => { g.fillStyle = hos ? '#caa56e' : '#3a2c22'; g.fillRect(-2, -2, w + 4, h + 4); const r = rng(3); for (let j = 0; j < 3; j++) for (let i = 0; i < 10; i++) { g.fillStyle = hos ? '#b08a52' : '#241a14'; g.fillRect(6 + i * 37.4, 6 + j * 40, 33, 36); if (r() < 0.7) { g.fillStyle = hos ? ['#e07a3a', '#3f7f8a', '#f2c230'][(r() * 3) | 0] : '#d9b56a'; g.fillRect(16 + i * 37.4, 14 + j * 40, hos ? 14 : 6, 20); } } });
  K.quad('sign' + keys.page, rx, 1.62, 0.092, Math.min(DL, 2.7), 0.9, 0, W, keys.uv);
  K.box('wood', rx, 0, 1.9, DL, 1.08, 0.7, W, { uv: 1.2, ao: 0.25 }); K.box('satin', rx, 1.08, 1.9, DL + 0.1, 0.045, 0.8, lux ? 0x2a2420 : 0xe9e6df);
  for (const s of [-1, 1]) K.box('wood', rx + s * (DL / 2 - 0.25), 0, 0.9, 0.5, 1.08, 1.4, W, { uv: 1.2, ao: 0.25 });
  if (lux) K.box('glow', rx, 0.06, 2.26, DL - 0.2, 0.03, 0.02, 0xffd98a); else K.box('satin', rx, 0.3, 2.26, DL - 0.3, 0.5, 0.02, T.accent);
  S.sign(S.label('RESEPSİYON', { bg: T.panel, fg: T.fg, sub: 'RECEPTION', subFg: '#ffffff', px: 80 }), rx, 0.72, 2.275, 0.34, 0, DL - 0.6);
  K.box('satin', rx - 0.6, 1.125, 1.85, 0.42, 0.3, 0.04, 0x15171a, { rx: -0.2 }); K.quad('glow', rx - 0.6, 1.28, 1.82, 0.38, 0.24, PI, 0xa9d0f0, null, { rx: 0.2 }); K.cyl('metal', rx + 0.7, 1.125, 2.0, 0.05, 0.04, 0xc9a24a, 8); lamp(K, rx + DL / 2 - 0.3, 1.125, 1.9, 0.42);
  K.block(rx - DL / 2 - 0.02, 0, rx + DL / 2 + 0.02, 2.26); K.shadow(rx, 2.1, DL + 0.6, 1.3);
  S.npc('staff', rx, 1.05, 0); S.poi('reception', 'reception', 'Resepsiyon', rx, 3.0, 1.6);
  // seating in the south-east corner
  const sx = LW - 0.75, sz = LD - 2.6, seat = i => (k, wx, wz, yaw) => S.seat(`l${i}_${k}`, wx, wz, yaw);
  K.floor('carpet', LW - 4.6, LD - 4.4, LW - 0.3, LD - 0.8, 0.005, W, 1.2);
  sofa(K, sx, sz, -HALF, 2.2, T.sofa, seat(0)); sofa(K, LW - 3.0, LD - 1.1, PI, 0.95, T.sofa, seat(1)); sofa(K, LW - 3.0, LD - 4.0, 0, 0.95, T.sofa, (k, wx, wz, yaw) => S.npc('seated', wx, wz, yaw, { anim: 'sit' }));
  K.box('wood', LW - 2.6, 0.12, sz, 0.7, 0.3, 1.1, W, { uv: 1.2 }); K.box('satin', LW - 2.6, 0.42, sz, 0.76, 0.03, 1.16, lux ? 0x2a2420 : 0xe9e6df); K.block(LW - 2.95, sz - 0.55, LW - 2.25, sz + 0.55); K.shadow(LW - 2.6, sz, 1.3, 1.7);
  plant(K, LW - 0.55, LD - 0.6, 1.1, lux ? 0x2a2420 : 0x6b6f73); plant(K, 0.6, LD - 0.6, 1.0, lux ? 0x2a2420 : 0x6b6f73, 3);
  K.cyl('satin', LW - 0.5, 0, LD - 4.3, 0.14, 0.03, 0x2a2420, 8); K.cyl('satin', LW - 0.5, 0.03, LD - 4.3, 0.016, 1.5, 0x2a2420, 5, { open: true }); K.cyl('glow', LW - 0.5, 1.5, LD - 4.3, 0.18, 0.28, 0xffe9c4, 10, { open: true }); K.block(LW - 0.65, LD - 4.45, LW - 0.35, LD - 4.15);
  picture(S, 0.04, 2.0, LD * 0.62, 1.3, 0.9, HALF, 1); picture(S, LW - 0.04, 2.0, LD - 2.6, 1.5, 0.9, -HALF, 2);
  if (hos) {                           // notice board, shared table with stools, vending machine
    const nb = S.cell('notice', 320, 224, (g, w, h) => { g.fillStyle = '#b98a54'; g.fillRect(-2, -2, w + 4, h + 4); fitText(g, 'DUYURU PANOSU', w / 2, 30, w - 30, 24, '#3a2a18', 'bold', 'center'); const r = rng(8); ['Şehir turu', 'Film gecesi', 'Mutfak kuralları', 'Bisiklet kirala', 'Kayıp eşya', 'Wi-Fi'].forEach((t, i) => { const x = 14 + (i % 3) * 100, y = 44 + (i / 3 | 0) * 86; g.fillStyle = ['#fff7c2', '#d6f0ff', '#ffd9d0', '#e2ffd6'][(r() * 4) | 0]; g.fillRect(x, y, 90, 74); fitText(g, t, x + 45, y + 40, 80, 15, '#2a2a2a', 'bold', 'center'); g.fillStyle = '#c0392b'; cO(g, x + 45, y + 8, 4); }); });
    K.box('wood', 0.03, 1.15, LD * 0.3, 0.04, 1.2, 1.7, W, { uv: 1.2 }); K.quad('sign' + nb.page, 0.055, 1.75, LD * 0.3, 1.6, 1.12, HALF, W, nb.uv);
    K.box('wood', 2.0, 0.7, LD - 2.4, 1.8, 0.05, 0.8, W, { uv: 1.2 }); for (const s of [-1, 1]) K.box('satin', 2.0 + s * 0.8, 0, LD - 2.4, 0.06, 0.7, 0.7, 0x2f3236); K.block(1.1, LD - 2.8, 2.9, LD - 2.0); K.shadow(2, LD - 2.4, 2.4, 1.6);
    for (let i = 0; i < 2; i++) { const qx = 1.5 + i * 1.0; K.cyl('satin', qx, 0, LD - 1.55, 0.17, 0.45, [0xe07a3a, 0x3f7f8a][i], 10, { ao: 0.3 }); K.block(qx - 0.17, LD - 1.72, qx + 0.17, LD - 1.38); S.seat('lq' + i, qx, LD - 1.55, PI, 0.45); }
    K.box('satin', LW - 0.5, 0, 4.2, 0.8, 1.9, 0.9, 0x1b4f96, { ao: 0.2 }); K.quad('glow', LW - 0.905, 1.1, 4.2, 0.6, 1.3, -HALF, 0xcfe6ff); K.block(LW - 0.9, 3.75, LW, 4.65);
  } else if (lux) {                    // flower table under a chandelier, columns, luggage trolley
    const cx = LW * 0.55, cz = LD * 0.5;
    K.cyl('tile', cx, 0, cz, 0.16, 0.72, W, 10, { uv: 1.2 }); K.cyl('tile', cx, 0.72, cz, 0.6, 0.05, W, 16, { uv: 1.2 }); K.cyl('satin', cx, 0.77, cz, 0.12, 0.28, 0x23405a, 8);
    for (let k = 0; k < 7; k++) K.ball('matte', cx + Math.cos(k * 0.9) * 0.16, 1.22 + (k % 3) * 0.07, cz + Math.sin(k * 0.9) * 0.16, 0.24, 0.24, 0.24, [0xe9c8d0, 0xf4f0e4, 0xc86a7a][k % 3]);
    K.block(cx - 0.6, cz - 0.6, cx + 0.6, cz + 0.6); K.shadow(cx, cz, 1.9, 1.9);
    K.cyl('metal', cx, H - 1.0, cz, 0.02, 1.0, 0xc9a24a, 5); for (let k = 0; k < 10; k++) { const an = k * TAU / 10, rr = k & 1 ? 0.75 : 0.45; K.ball('glow', cx + Math.cos(an) * rr, H - 1.15 - (k & 1) * 0.2, cz + Math.sin(an) * rr, 0.18, 0.18, 0.18, 0xfff0c8); K.tube('metal', cx, H - 1.0, cz, cx + Math.cos(an) * rr, H - 1.1 - (k & 1) * 0.2, cz + Math.sin(an) * rr, 0.01, 0xc9a24a, 3); }
    for (const px of [2.5, LW - 5.5]) { K.cyl('tile', px, 0, LD - 3.0, 0.24, H, W, 12, { uv: 1.2, ao: 0.12 }); K.box('satin', px, 0, LD - 3.0, 0.62, 0.3, 0.62, 0x2a2420); K.box('satin', px, H - 0.3, LD - 3.0, 0.62, 0.3, 0.62, T.accent); K.block(px - 0.31, LD - 3.31, px + 0.31, LD - 2.69); }
    const tx = dx + 2.3, tz = LD - 1.5, br = 0xc9a24a;
    K.box('carpet', tx, 0.16, tz, 1.1, 0.05, 0.6, W, { uv: 1.2 }); for (const s of [-1, 1]) { K.cyl('metal', tx + s * 0.5, 0.2, tz, 0.018, 1.5, br, 5); K.cyl('satin', tx + s * 0.42, 0, tz, 0.07, 0.14, 0x15171a, 8, { rx: HALF }); } K.tube('metal', tx - 0.5, 1.7, tz, tx + 0.5, 1.7, tz, 0.018, br, 5);
    K.box('matte', tx - 0.15, 0.21, tz, 0.6, 0.4, 0.4, 0x5a3a22); K.box('matte', tx + 0.2, 0.61, tz, 0.4, 0.26, 0.3, 0x23405a); K.block(tx - 0.6, tz - 0.35, tx + 0.6, tz + 0.35);
  } else {                             // brochure stand and a clock
    K.box('wood', 0.25, 0, LD * 0.3, 0.35, 1.3, 0.9, W, { uv: 1.2, ao: 0.2 }); for (let k = 0; k < 6; k++) K.box('matte', 0.44, 0.5 + (k / 3 | 0) * 0.36, LD * 0.3 - 0.28 + (k % 3) * 0.28, 0.02, 0.26, 0.2, [0x2f5d7a, 0xc9773a, 0x3f5a47, 0xd9a441, 0x8a2f3a, 0xe8e2d6][k], { rz: -0.2 });
    K.block(0, LD * 0.3 - 0.5, 0.5, LD * 0.3 + 0.5);
    K.cyl('satin', rx + DL / 2 + 1.3, 2.3, 0.03, 0.22, 0.04, 0xf4f2ee, 14, { rx: HALF }); K.box('satin', rx + DL / 2 + 1.3, 2.3, 0.06, 0.015, 0.15, 0.01, 0x15171a);
  }
  // corridor with six numbered doors; the player's is the last one on the north side
  wq('plaster', LW, C0, LW + CL, C0, 0, 2.5, 0); wq('plaster', LW, C1, LW + CL, C1, 0, 2.5, PI); wq('plaster', LW + CL, C0, LW + CL, C1, 0, 2.5, -HALF);
  K.ceil('plaster', LW, C0, LW + CL, C1, 2.5, 0xfbfaf6, 3);
  S.sign(S.label('ODALAR', { bg: T.panel, fg: T.fg, sub: 'ROOMS', subFg: '#ffffff', px: 72 }), LW - 0.03, 2.82, (C0 + C1) / 2, 0.36, -HALF);
  picture(S, LW + CL - 0.03, 1.55, (C0 + C1) / 2, 1.0, 0.8, -HALF, 4);
  const base = +T.room - (hos ? 2 : 4);
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const x = LW + 1.75 + i * 3, z = s < 0 ? C0 : C1, ry = s < 0 ? 0 : PI, no = String(base + i * 2 + (s > 0 ? 1 : 0)), mine = i === 2 && s < 0;
    K.at(x, 0, z, ry, () => {
      K.box('wood', 0, 0, 0.012, 0.92, 2.06, 0.03, mine ? W : 0xe9e2d6, { uv: 1.2 }); for (const e of [-1, 1]) K.box('satin', e * 0.5, 0, 0.02, 0.08, 2.14, 0.05, 0x3a332c); K.box('satin', 0, 2.06, 0.02, 1.08, 0.08, 0.05, 0x3a332c);
      K.cyl('metal', 0.36, 1.0, 0.05, 0.022, 0.05, 0xc9a24a, 6, { rx: HALF }); K.box('metal', 0.3, 1.0, 0.08, 0.14, 0.02, 0.02, 0xc9a24a);
      S.sign(S.label(no, { bg: lux ? '#2a2420' : '#f1efe9', fg: lux ? '#d9b56a' : '#2a2a2a', px: 100, pad: 18 }), 0, 1.62, 0.03, 0.16, 0);
      K.box('glow', 0.85, 1.9, 0.04, 0.12, 0.22, 0.08, 0xffe9c4);
    });
  }
  const pdx = LW + 1.75 + 6;
  S.poi('room_door', 'room_door', 'Oda ' + T.room, pdx, C0 + 0.6, 1.3, { to: 'room', room: T.room }); S.spawns.lobby = { x: pdx, z: (C0 + C1) / 2, rot: -HALF };
  lightRig(S, 'lobby', { sky: 0xfff1dc, ground: 0x8c8274, hemi: 1.1, key: 0.55, kx: 3, kz: 6, lamps: [[rx, H - 1.1, 3.2, 0xffe2b8, 6, 9], [LW - 2.6, 2.0, LD - 2.6, 0xffdcae, 5, 7]] });

  // ================= the room (its own walk zone, RX metres to the east)
  K.zone = 'room';
  const rdx = T.doorX, wx0 = lux ? 1.25 : RW / 2 - 1.0, wx1 = lux ? 7.25 : RW / 2 + 1.0, wy0 = lux ? 0.35 : 0.9, wy1 = lux ? 2.6 : 2.25;
  K.at(RX, 0, 0, 0, () => {
    K.floor(hos ? 'wood' : 'carpet', 0, 0, RW, RD, 0, W, hos ? 1.6 : 1.2); K.open(0, 0, RW, RD);
    const rw = (xa, za, xb, zb, y0, y1, ry) => wq('plaster', xa, za, xb, zb, y0, y1, ry, WALL);
    rw(0, 0, wx0, 0, 0, RH, 0); rw(wx1, 0, RW, 0, 0, RH, 0); rw(wx0, 0, wx1, 0, 0, wy0, 0); rw(wx0, 0, wx1, 0, wy1, RH, 0);
    rw(0, 0, 0, RD, 0, RH, HALF); rw(RW, 0, RW, RD, 0, RH, -HALF); rw(0, RD, RW, RD, 0, RH, PI);
    K.ceil('plaster', 0, 0, RW, RD, RH, 0xfbfaf6, 3); K.ceil('glow', RW / 2 - 0.25, RD * 0.4 - 0.25, RW / 2 + 0.25, RD * 0.4 + 0.25, RH - 0.008, 0xfff3d6);
    K.box('satin', 0.02, 0, RD / 2, 0.03, 0.09, RD, 0xf4f2ee); K.box('satin', RW - 0.02, 0, RD / 2, 0.03, 0.09, RD, 0xf4f2ee);
    windowAt(K, (wx0 + wx1) / 2, wx1 - wx0, wy0, wy1, lux ? 0x2a2420 : 0xf1efe9, lux ? 4 : 2);
    backdrop(K, lux ? 'view' : 'out', (wx0 + wx1) / 2, 4.5, wx1 - wx0 + 5, lux ? -3.2 : -2.2, lux ? 5.8 : 5.4, [0, lux ? 0 : 0.1, 1, 1]);
    for (const s of [-1, 1]) curtain(K, s < 0 ? wx0 - 0.25 : wx1 + 0.25, 0.1, 0.6, RH - 0.08, 0, lux ? 0x6a2f3a : hos ? 0xe07a3a : 0x4a6078);
    K.box('satin', (wx0 + wx1) / 2, RH - 0.12, 0.12, wx1 - wx0 + 1.4, 0.06, 0.08, lux ? T.accent : 0xd9d6cf);
    // the door back to the corridor
    K.at(rdx, 0, RD, PI, () => { K.box('wood', 0, 0, 0.012, 0.92, 2.06, 0.03, W, { uv: 1.2 }); for (const e of [-1, 1]) K.box('satin', e * 0.5, 0, 0.02, 0.08, 2.14, 0.05, 0x3a332c); K.box('satin', 0, 2.06, 0.02, 1.08, 0.08, 0.05, 0x3a332c); K.cyl('metal', -0.36, 1.0, 0.05, 0.022, 0.05, 0xc9a24a, 6, { rx: HALF }); });
    const [ex, ez] = K.pt(rdx, RD - 0.75); S.poi('room_exit', 'room_exit', 'Koridora çık', ex, ez, 1.2, { to: 'lobby' });
    const look = hos ? [rdx, 0] : lux ? [3.6, 1.2] : [RW / 2 + 0.4, 1.2];
    const [qx, qz] = K.pt(rdx, RD - 1.4); S.spawns.room = { x: qx, z: qz, rot: Math.atan2(look[0] - rdx, look[1] - (RD - 1.4)) };
    const socket = (x, y, z, ry) => { K.box('satin', x, y, z, ry % PI ? 0.012 : 0.16, 0.09, ry % PI ? 0.16 : 0.012, 0xfafafa); K.quad('satin', x + Math.sin(ry) * 0.008, y + 0.045, z + Math.cos(ry) * 0.008, 0.045, 0.045, ry, 0x2a2a2a); K.quad('glow', x + Math.sin(ry) * 0.008 + Math.cos(ry) * 0.05, y + 0.045, z + Math.cos(ry) * 0.008 - Math.sin(ry) * 0.05, 0.016, 0.016, ry, 0x4de08a); };
    const poi = (id, n, x, z, r = 1.2) => { const [a, b] = K.pt(x, z); S.poi(id, id, n, a, b, r); };
    const st = i => (k, wx, wz, yaw) => S.seat(`r${i}_${k}`, wx, wz, yaw);
    if (hos) {
      const cv = [0xe07a3a, 0x3f7f8a, 0xf2c230, 0x6a8f4a, 0x8a4a6a, 0x4a6a9a];
      bunk(K, 0.5, 1.3, 0, [cv[0], cv[1]]); bunk(K, 0.5, 3.5, 0, [cv[2], cv[3]]); bunk(K, RW - 0.5, 1.3, PI, [cv[4], cv[5]]);
      bathroom(S, 4.0, 3.5, RW, RD, 4.0, 5.0, RH, false);
      for (let i = 0; i < 4; i++) { const lx = 0.3 + i * 0.5; K.box('satin', lx, 0, RD - 0.28, 0.48, 1.85, 0.5, [0x3f7f8a, 0xe07a3a][i & 1], { ao: 0.2 }); K.box('metal', lx + 0.15, 1.0, RD - 0.54, 0.03, 0.1, 0.02, 0xc9ccd0); S.sign(S.label(String(i + 1), { bg: '#f1efe9', fg: '#2a2a2a', px: 90, pad: 14 }), lx, 1.5, RD - 0.535, 0.12, PI); }
      K.block(0, RD - 0.55, 2.1, RD);
      K.box('wood', RW - 0.18, 0.95, 2.9, 0.3, 0.04, 0.7, W, { uv: 1.2 }); K.box('satin', RW - 0.14, 0.99, 2.9, 0.1, 0.03, 0.4, 0xfafafa); socket(RW - 0.012, 1.15, 2.9, -HALF); K.box('satin', RW - 0.2, 0.995, 2.72, 0.08, 0.012, 0.15, 0x15171a);
      K.floor('carpet', 1.6, 1.0, 4.2, 3.0, 0.005, W, 1.2);
      K.cyl('wood', 2.9, 0.42, 2.0, 0.4, 0.04, W, 12, { uv: 1.2 }); K.cyl('satin', 2.9, 0, 2.0, 0.04, 0.42, 0x2f3236, 6); K.block(2.5, 1.6, 3.3, 2.4); K.shadow(2.9, 2.0, 1.2, 1.2);
      picture(S, RW - 0.03, 1.7, 0.7, 0.7, 0.9, -HALF, 6, ['#fff3d6', '#e07a3a', '#3f7f8a', '#f2c230']);
      poi('bed', 'Yatak', 1.5, 1.3); poi('socket', 'Priz', RW - 0.8, 2.9); poi('window', 'Pencere', RW / 2, 0.7);
    } else if (!lux) {
      bed(K, RW - 1.1, 2.3, -HALF, { w: 1.6, cover: 0x4a6078, runner: 0x23415a });
      for (const s of [-1, 1]) { K.box('wood', RW - 0.25, 0, 2.3 + s * 1.1, 0.44, 0.5, 0.42, W, { uv: 1.2, ao: 0.2 }); lamp(K, RW - 0.25, 0.5, 2.3 + s * 1.1, 0.4); K.block(RW - 0.48, 2.3 + s * 1.1 - 0.22, RW, 2.3 + s * 1.1 + 0.22); }
      bathroom(S, 1.75, 4.25, RW, RD, 4.75, 5.75, RH, false);
      K.box('wood', 0.3, 0.72, 1.9, 0.56, 0.04, 1.5, W, { uv: 1.2 }); for (const s of [-1, 1]) K.box('wood', 0.3, 0, 1.9 + s * 0.72, 0.52, 0.72, 0.04, W, { uv: 1.2 }); K.block(0, 1.15, 0.6, 2.65);
      K.box('satin', 0.05, 1.25, 1.9, 0.04, 0.6, 1.0, 0x111214); K.quad('glow', 0.073, 1.55, 1.9, 0.92, 0.52, HALF, 0x1c2c40); lamp(K, 0.3, 0.76, 1.3, 0.42); socket(0.012, 0.95, 2.45, HALF);
      K.box('matte', 0.85, 0.42, 1.9, 0.44, 0.06, 0.44, 0x4a6078); K.box('matte', 1.05, 0.48, 1.9, 0.05, 0.42, 0.42, 0x4a6078); for (const a of [-1, 1]) for (const c of [-1, 1]) K.box('satin', 0.85 + a * 0.18, 0, 1.9 + c * 0.18, 0.03, 0.42, 0.03, 0x2a2420); K.block(0.63, 1.68, 1.08, 2.12);
      const [cx, cz] = K.pt(0.85, 1.9); S.seat('r_desk', cx, cz, -HALF);
      K.box('wood', 0.3, 0, 3.7, 0.6, 2.1, 1.0, W, { uv: 1.2, ao: 0.2 }); K.box('satin', 0.605, 0.1, 3.7, 0.01, 1.9, 0.02, 0x2a2420); K.block(0, 3.2, 0.6, 4.2);
      picture(S, RW - 0.03, 1.75, 2.3, 1.1, 0.7, -HALF, 5);
      poi('bed', 'Yatak', RW - 2.6, 2.3); poi('socket', 'Priz', 1.4, 2.6, 1.1); poi('window', 'Pencere', RW / 2, 0.7);
    } else {
      bed(K, RW - 1.2, 1.7, -HALF, { w: 2.0, len: 2.1, cover: 0xefe9dc, runner: 0x6a2f3a, head: 1.5 });
      for (const s of [-1, 1]) { K.box('wood', RW - 0.28, 0, 1.7 + s * 1.3, 0.5, 0.55, 0.45, W, { uv: 1.2, ao: 0.2 }); lamp(K, RW - 0.28, 0.55, 1.7 + s * 1.3, 0.5); K.block(RW - 0.53, 1.7 + s * 1.3 - 0.23, RW, 1.7 + s * 1.3 + 0.23); }
      bathroom(S, 6.0, 3.75, RW, RD, 4.5, 5.5, RH, true);
      K.cyl('carpet', 2.75, 0.004, 2.9, 2.2, 0.006, W, 20, { uv: 1.2 });
      sofa(K, 2.75, 4.0, PI, 2.3, 0x6a2f3a, st(0)); sofa(K, 1.0, 2.6, HALF, 0.95, 0xd9cdb8, st(1)); sofa(K, 4.4, 2.6, -HALF, 0.95, 0xd9cdb8, st(2));
      K.cyl('tile', 2.75, 0.36, 2.6, 0.55, 0.05, W, 16, { uv: 1.2 }); K.cyl('metal', 2.75, 0, 2.6, 0.2, 0.36, 0xc9a24a, 10, { open: true }); K.block(2.2, 2.05, 3.3, 3.15); K.shadow(2.75, 2.6, 1.6, 1.6);
      K.cyl('satin', 2.75, 0.41, 2.6, 0.1, 0.02, 0xf4f2ee, 10); K.cyl('satin', 2.91, 0.41, 2.5, 0.035, 0.09, 0xf4f2ee, 8);
      K.box('wood', 0.28, 0, 4.4, 0.5, 0.85, 1.6, W, { uv: 1.2, ao: 0.2 }); K.box('tile', 0.28, 0.85, 4.4, 0.54, 0.035, 1.66, W, { uv: 1.2 }); lamp(K, 0.28, 0.885, 3.85, 0.55); socket(0.012, 1.05, 4.75, HALF); K.block(0, 3.6, 0.55, 5.2);
      K.box('satin', 0.05, 1.3, 4.4, 0.04, 0.75, 1.3, 0x111214); K.quad('glow', 0.073, 1.675, 4.4, 1.22, 0.67, HALF, 0x1c2c40);
      picture(S, RW - 0.03, 2.0, 1.7, 1.4, 0.6, -HALF, 7, ['#f1ebdf', '#b8924a', '#6a2f3a', '#2a2420']); plant(K, 0.5, 0.6, 1.1, 0x2a2420);
      K.box('wood', 3.6, 0.72, RD - 0.3, 1.3, 0.04, 0.5, W, { uv: 1.2 }); for (const s of [-1, 1]) K.box('metal', 3.6 + s * 0.6, 0, RD - 0.3, 0.03, 0.72, 0.4, 0xc9a24a); K.block(2.95, RD - 0.55, 4.25, RD); K.cyl('satin', 3.6, 0.76, RD - 0.3, 0.09, 0.3, 0x23405a, 8);
      for (let k = 0; k < 5; k++) K.ball('matte', 3.6 + Math.cos(k * 1.3) * 0.1, 1.15 + (k % 2) * 0.08, RD - 0.3 + Math.sin(k * 1.3) * 0.08, 0.2, 0.2, 0.2, k & 1 ? 0xf4f0e4 : 0xe9c8d0);
      poi('bed', 'Yatak', RW - 3.0, 1.7); poi('socket', 'Priz', 1.1, 4.75, 1.1); poi('window', 'Pencere', 3.4, 0.7);
    }
  });
  lightRig(S, 'room', { sky: 0xfff0d8, ground: 0x8c8274, hemi: 1.0, key: 0.5, kx: RX + 2, kz: 4, lamps: [[RX + RW / 2, RH - 0.9, RD * 0.4, 0xffe2b8, 5, 8], [RX + RW - 1, 1.2, 2, 0xffd9a8, 3, 5]] });
  S.zones.room.visible = false;
  let inRoom = false;
  S.tick.push((dt, t, p) => { if (!p) return; const r = p.x > LW + CL + 5; if (r !== inRoom) { inRoom = r; S.zones.room.visible = r; S.zones.lobby.visible = !r; } });
  return finish(S, { ceiling: H, surface: hos ? 'wood' : lux ? 'stone' : 'stone', surfaceAt: x => (x > LW ? (hos && x > LW + CL + 5 ? 'wood' : 'carpet') : hos ? 'wood' : 'stone'), tier, city, name, room: T.room, door });
}

// ====================================================================== cafés
/** Nearest cell centre where a person can stand (engine rule), searched around a wanted point. */
function freeNear(nav, x, z, rMax = 2.5) {
  const c = nav.cell, sx = nav.ox + (Math.floor((x - nav.ox) / c) + 0.5) * c, sz = nav.oz + (Math.floor((z - nav.oz) / c) + 0.5) * c, n = Math.ceil(rMax / c);
  let best = null, bd = 1e9;
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const px = sx + i * c, pz = sz + j * c, d = (px - x) * (px - x) + (pz - z) * (pz - z); if (d < bd && nav.free(px, pz)) { bd = d; best = [px, pz]; } }
  return best || [x, z];
}
const CAFES = {
  ams: { n: 'Kafe Kanal', town: 'AMSTERDAM', wall: 0xefe4cf, ceil: 0xf6f1e6, wood: '#5b3d28', fs: 'wood', floor: () => texWood('#8a623f', 8, 4), tile: ['#f3f1ea', '#2f5f9a'], dots: 1, front: 'tile', accent: '#1f4e79', fg: '#f3ead6', board: '#1d2b24', chair: 0x4a2f1c, top: 0x6b4a32, lamp: 0xc9a24a, round: false, dado: 'wood',
    special: [['Stroopwafel', 'Caramel waffle'], ['Elmalı turta', 'Apple pie']] },
  cph: { n: 'Kafe Liman', town: 'KOPENHAG', wall: 0xf5f3ee, ceil: 0xfbfaf7, wood: '#d9bd92', fs: 'wood', floor: () => texWood('#d2b68c', 8, 5), tile: ['#f1f4f1', '#dfe7e1'], front: 'wood', accent: '#5f7f6c', fg: '#ffffff', board: '#2f3b35', chair: 0xd2b68c, top: 0xf1ede4, lamp: 0x2a2c2f, round: true, dado: null,
    special: [['Tarçınlı çörek', 'Cinnamon roll'], ['Açık sandviç', 'Open sandwich']] },
  bru: { n: 'Kafe Meydan', town: 'BRÜKSEL', wall: 0xf0e8d4, ceil: 0xf7f2e4, wood: '#3d2a1e', fs: 'stone', floor: () => texTiles({ S: 512, n: 4, cols: ['#e9e2cf', '#2f5a45'], pat: (i, j) => (i + j) & 1, vary: 8, specks: 3000 }), tile: ['#2f5a45', '#274c3a'], front: 'tile', accent: '#2f5a45', fg: '#f1e6c8', board: '#20302a', chair: 0x3d2a1e, top: 0xf1eee8, lamp: 0xc9a24a, round: true, dado: 'wood',
    special: [['Waffle', 'Brussels waffle'], ['Sıcak çikolata', 'Hot chocolate']] },
  ber: { n: 'Kafe Köşe', town: 'BERLİN', wall: 0xe6e4df, ceil: 0x4a4c50, wood: '#b08a5a', fs: 'stone', floor: texConcrete, tile: ['#f4f4f2', '#eceae6'], front: 'tile', accent: '#1b1c1e', fg: '#f2c230', board: '#161718', chair: 0x1f2124, top: 0xb08a5a, lamp: 0x1f2124, round: false, dado: 'tile',
    special: [['Reçelli çörek', 'Jam doughnut'], ['Tuzlu simit', 'Pretzel']] },
  par: { n: 'Kafe Rıhtım', town: 'PARİS', wall: 0xf2ead9, ceil: 0xf8f3e6, wood: '#4a2a22', fs: 'stone', floor: () => texTiles({ S: 512, n: 4, cols: ['#ece7da', '#26272a'], pat: (i, j) => (i + j) & 1, vary: 8, specks: 3000 }), tile: ['#f3efe6', '#ebe5d6'], front: 'wood', accent: '#7a1f2a', fg: '#f3e3b8', board: '#2a1a1c', chair: 0x9a7a48, top: 0xf1eee8, lamp: 0xc9a24a, round: true, dado: 'wood',
    special: [['Kruvasan', 'Croissant'], ['Makaron', 'Macaron']] },
};
function paintMenu(g, w, h, title, sub, items, bg, fg, acc) {
  g.fillStyle = bg; g.fillRect(-2, -2, w + 4, h + 4); g.strokeStyle = rgbaS(fg, 0.45); g.lineWidth = 2; g.strokeRect(9, 9, w - 18, h - 18);
  fitText(g, title, 26, 54, w * 0.6, 34, acc, 'bold', 'left', SANS); fitText(g, sub, w - 26, 54, w * 0.3, 19, rgbaS(fg, 0.7), 'bold', 'right', SANS);
  g.fillStyle = acc; g.fillRect(26, 66, w - 52, 3);
  const lh = (h - 92) / items.length;
  items.forEach(([tr, en], i) => { const y = 68 + lh * (i + 0.74); fitText(g, tr, 26, y, w * 0.56, Math.min(30, lh * 0.72), fg, 'bold', 'left', SANS); fitText(g, en, w - 26, y, w * 0.33, Math.min(19, lh * 0.46), rgbaS(fg, 0.62), 'normal', 'right', SANS); });
}
/** Two-group espresso machine, 0.8 m wide, front towards local +z, standing on y. */
function espresso(K, x, y, z, col) {
  K.at(x, y, z, 0, () => {
    const ch = 0xd4d8db;
    K.box('metal', 0, 0.06, -0.03, 0.78, 0.34, 0.4, col, { ao: 0.2 }); K.box('metal', 0, 0.4, -0.03, 0.8, 0.025, 0.46, ch);
    for (const s of [-1, 1]) for (const d of [-0.18, 0.12]) K.cyl('satin', s * 0.33, 0, d, 0.025, 0.06, 0x15171a, 6);
    K.box('satin', 0, 0.03, 0.2, 0.72, 0.05, 0.16, 0x1c1d1f);
    for (const s of [-0.2, 0.2]) { K.cyl('metal', s, 0.21, 0.2, 0.05, 0.08, ch, 10); K.tube('satin', s, 0.2, 0.22, s + 0.03, 0.16, 0.4, 0.015, 0x15171a, 5); K.cyl('satin', s, 0.08, 0.2, 0.035, 0.065, 0xfafafa, 8); }
    for (const s of [-1, 1]) K.tube('metal', s * 0.34, 0.32, 0.17, s * 0.38, 0.1, 0.27, 0.008, ch, 4);
    K.cyl('satin', 0, 0.3, 0.172, 0.04, 0.012, 0xfafafa, 12, { rx: HALF });
    for (let i = 0; i < 4; i++) K.quad('glow', -0.31 + i * 0.065, 0.345, 0.172, 0.035, 0.022, 0, i ? 0xfff0c0 : 0x7fe0a0);
    for (let i = 0; i < 8; i++) K.cyl('satin', -0.27 + (i % 4) * 0.18, 0.425, -0.12 + (i / 4 | 0) * 0.16, 0.04, 0.06, 0xfafafa, 8);
  });
}
/** Glass display case with two levels of pastries. */
function pastryCase(K, x, y, z, len, seed) {
  K.at(x, y, z, 0, () => {
    const dk = 0x2a2c2f;
    K.box('satin', 0, 0, 0, len, 0.06, 0.55, dk); K.box('satin', 0, 0.27, -0.02, len - 0.04, 0.012, 0.46, 0xe4e8ea); K.box('satin', 0, 0.5, 0, len, 0.03, 0.55, dk);
    K.quad('glass', 0, 0.28, 0.275, len, 0.44, 0); K.quad('glass', 0, 0.28, -0.275, len, 0.44, PI);
    for (const s of [-1, 1]) { K.quad('glass', s * len / 2, 0.28, 0, 0.55, 0.44, s * HALF); for (const d of [-1, 1]) K.box('metal', s * (len / 2 - 0.01), 0.06, d * 0.265, 0.02, 0.44, 0.02, 0xc9ccd0); }
    K.box('glow', 0, 0.488, 0.2, len - 0.1, 0.012, 0.03, 0xfff3d6);
    for (let lv = 0; lv < 2; lv++) for (let i = 0; i < 9; i++) {
      const px = -len / 2 + 0.17 + i * (len - 0.34) / 8, py = lv ? 0.282 : 0.06, kind = (i + lv * 2 + seed) % 4;
      K.cyl('satin', px, py, 0, 0.1, 0.008, 0xfafafa, 10);
      if (kind === 0) for (let k = 0; k < 3; k++) K.ball('matte', px - 0.05 + k * 0.05, py + 0.035, (k - 1) * 0.045, 0.13, 0.055, 0.07, 0xc98a3c);
      else if (kind === 1) { K.cyl('matte', px, py + 0.008, 0, 0.085, 0.07, 0x7a4a2a, 10); K.cyl('matte', px, py + 0.078, 0, 0.087, 0.012, 0xf4e9d8, 10); K.ball('matte', px, py + 0.1, 0, 0.03, 0.03, 0.03, 0xc0392b); }
      else if (kind === 2) for (let k = 0; k < 4; k++) K.cyl('matte', px - 0.045 + (k % 2) * 0.09, py + 0.008, -0.04 + (k / 2 | 0) * 0.08, 0.035, 0.03, [0xe9a6b8, 0xb9d98a, 0xf2d27a, 0xc9a3e0][k], 8);
      else { K.box('matte', px, py + 0.008, 0, 0.14, 0.03, 0.09, 0xd9b26a); K.box('matte', px, py + 0.038, 0, 0.145, 0.014, 0.095, 0x6a8f3a); K.box('matte', px, py + 0.052, 0, 0.14, 0.03, 0.09, 0xd9b26a); }
    }
  });
}

/**
 * Café. opts: { city, name }. One room: shop front with a sliding door, service counter with espresso machine and
 * pastry case, six numbered tables. Returns the interior contract plus tables: [{ id, n, x, z, seatSpots: [{ id, x, z, rot, npc }] }].
 * POIs: door_out, counter, table_1 .. table_6. Spawn: door.
 */
export function buildCafe(opts = {}) {
  const city = CAFES[opts.city] ? opts.city : 'ams', C = CAFES[city], name = opts.name || C.n;
  const W = 10, D = 8, H = 3.2, dx = 2.25, WHT = 0xffffff, acc = num(C.accent), fgc = num(C.fg), CX0 = 0.9, CX1 = 7.1, CZ0 = 1.55, CZ1 = 2.2, cz = (CZ0 + CZ1) / 2, ccx = (CX0 + CX1) / 2;
  const S = makeScene('cafe_' + city, -1, -1, W + 1, D + 1), K = S.K, nav = S.nav;
  S.reflective = city === 'bru' || city === 'par';
  S.def('floor', std({ map: S.tex('floor', C.floor), roughness: S.reflective ? 0.28 : 0.62 }));
  S.surf('wood', () => texWood(C.wood, 6), { roughness: 0.5 });
  S.surf('tile', () => texTiles({ S: 512, n: 8, nx: 4, stagger: true, cols: C.tile, pat: C.dots ? (i, j) => ((i === 0 && j === 1) || (i === 2 && j === 5) ? 1 : 0) : (i, j) => (i + j) & 1, vary: 6, specks: 1500, joint: 'rgba(120,120,116,0.75)' }), { roughness: 0.22 });
  outsideMat(S, 'out', S.tex('out', () => { const c = canvas(1024, 512), g = c.getContext('2d'); paintStreet(g, 1024, 512, city, 5); return ctex(c, { repeat: true }); })).side = THREE.DoubleSide;
  const wq = (m, xa, za, xb, zb, y0, y1, ry, col = C.wall, t = 3) => K.quad(m, (xa + xb) / 2, (y0 + y1) / 2, (za + zb) / 2, Math.hypot(xb - xa, zb - za), y1 - y0, ry, col, t);

  // ---- shell
  K.floor('floor', 0, 0, W, D, 0, WHT, C.fs === 'wood' ? 1.6 : city === 'ber' ? 3 : 1.6); nav.fill(0, 0, W, D, 0);
  K.ceil('plaster', 0, 0, W, D, H, C.ceil, 3);
  wq('plaster', 0, 0, W, 0, 0, H, 0); wq('plaster', 0, 0, 0, D, 0, H, HALF); wq('plaster', W, 0, W, D, 0, H, -HALF);
  if (C.dado) { const dh = C.dado === 'tile' ? 1.4 : 1.0, t = C.dado === 'tile' ? 0.8 : 1.5; K.quad(C.dado, 0.012, dh / 2, D / 2, D, dh, HALF, WHT, t); K.quad(C.dado, W - 0.012, dh / 2, D / 2, D, dh, -HALF, WHT, t); K.quad(C.dado, (CX1 + W) / 2, dh / 2, 0.012, W - CX1, dh, 0, WHT, t);
    K.box('satin', 0.03, dh, D / 2, 0.05, 0.04, D, acc); K.box('satin', W - 0.03, dh, D / 2, 0.05, 0.04, D, acc); }
  // front: door on the left, one long window on the right
  wq('plaster', 0, D, W, D, 2.7, H, PI); wq('plaster', 0, D, 0.5, D, 0, 2.7, PI); wq('plaster', 4.0, D, 4.3, D, 0, 2.7, PI); wq('plaster', 9.7, D, W, D, 0, 2.7, PI); wq('plaster', 4.3, D, 9.7, D, 0, 0.5, PI);
  const door = slidingDoor(S, dx, D, PI, { w: 1.6, frame: city === 'cph' ? 0xe9e6df : 0x26282b });
  const fr = city === 'cph' ? 0xe9e6df : city === 'par' ? 0x4a1a22 : 0x26282b;
  K.quad('glass', 7, 1.6, D + 0.03, 5.4, 2.2, PI); for (const x of [4.3, 6.1, 7.9, 9.7]) K.box('metal', x, 0.5, D + 0.02, 0.07, 2.2, 0.1, fr); K.box('metal', 7, 2.63, D + 0.02, 5.4, 0.07, 0.1, fr); K.box('metal', 7, 0.5, D + 0.02, 5.4, 0.06, 0.1, fr);
  K.box('wood', 7, 0.5, D - 0.13, 5.4, 0.04, 0.26, WHT, { uv: 1.2 });
  for (let i = 0; i < 4; i++) { const px = 4.9 + i * 1.4; K.cyl('matte', px, 0.54, D - 0.13, 0.06, 0.1, 0xb5651d, 8); K.ball('matte', px, 0.73, D - 0.13, 0.22, 0.2, 0.22, i & 1 ? 0x4d7a3a : 0x5f8f45); }
  K.floor('matte', -4, D, W + 4, D + 5.4, -0.01, 0x8d8a84); K.at(W / 2, 0, D, PI, () => backdrop(K, 'out', 0, 5.2, W + 4, -0.4, 6.4));
  K.box('matte', 7, 2.6, D + 0.5, 5.8, 0.04, 0.95, acc, { rx: 0.3 }); K.box('matte', dx, 2.75, D + 0.5, 3.6, 0.04, 0.95, acc, { rx: 0.3 });
  K.floor('matte', dx - 1.0, D - 1.3, dx + 1.0, D - 0.15, 0.006, 0x2a2c2f);
  S.poi('door_out', 'door_out', 'Çıkış', dx, D - 1.2, 1.4); S.spawns.door = { x: dx, z: D - 2.4, rot: PI };

  // ---- back bar
  K.quad('tile', 3.75, 1.55, 0.012, 7.1, 1.3, 0, WHT, 0.8);
  K.box('wood', 3.85, 0, 0.35, 6.5, 0.9, 0.6, WHT, { uv: 1.2, ao: 0.25 }); K.box('satin', 3.85, 0.9, 0.35, 6.54, 0.04, 0.64, 0xc9ccd0);
  espresso(K, 2.6, 0.94, 0.4, city === 'ber' ? 0x26282b : city === 'cph' ? 0xf1ede4 : city === 'par' ? 0x8a2f3a : 0xb9bec2);
  K.box('satin', 3.45, 0.94, 0.36, 0.17, 0.3, 0.22, 0x1c1d1f); K.cyl('satin', 3.45, 1.24, 0.36, 0.075, 0.17, 0x4a3324, 8); K.cyl('satin', 3.45, 1.41, 0.36, 0.08, 0.012, 0x15171a, 8);
  K.box('metal', 5.0, 0.94, 0.36, 0.5, 0.012, 0.4, 0xb9bec2); K.tube('metal', 5.0, 0.94, 0.2, 5.0, 1.2, 0.2, 0.014, 0xd4d8db, 5); K.tube('metal', 5.0, 1.2, 0.2, 5.0, 1.17, 0.36, 0.014, 0xd4d8db, 5);
  for (let i = 0; i < 5; i++) K.cyl('satin', 1.2 + (i % 3) * 0.12, 0.94, 0.3 + (i / 3 | 0) * 0.14, 0.045, 0.26 - (i % 2) * 0.06, 0xfafafa, 8);
  K.box('satin', 6.2, 0.94, 0.36, 0.5, 0.36, 0.42, 0xe9eaeb); K.quad('glow', 6.2, 1.12, 0.575, 0.4, 0.26, 0, 0xfff1cf);
  const r = rng(31 + hash(city) % 17), cols = [acc, 0xe9e2d0, 0x8a5a3c, 0xc9a24a, 0x3f5a47, 0x2a2c2f];
  for (const sy of [1.55, 1.93]) {
    K.box('wood', 3.85, sy, 0.15, 6.3, 0.035, 0.26, WHT, { uv: 1.2 }); for (const bx of [0.9, 2.4, 3.85, 5.3, 6.8]) K.box('metal', bx, sy - 0.14, 0.06, 0.02, 0.14, 0.02, 0x2a2c2f);
    for (let x = 0.85; x < 6.9;) { const k = (r() * 4) | 0, w = 0.09 + r() * 0.07;
      if (k === 0) K.box('matte', x + w / 2, sy + 0.035, 0.15, w, 0.2 + r() * 0.06, 0.09, cols[(r() * cols.length) | 0]);
      else if (k === 1) { K.cyl('satin', x + w / 2, sy + 0.035, 0.15, w * 0.42, 0.16, 0xdfe7ea, 8); K.cyl('satin', x + w / 2, sy + 0.195, 0.15, w * 0.44, 0.02, 0x8a5a3c, 8); }
      else if (k === 2) { K.cyl('satin', x + w / 2, sy + 0.035, 0.15, 0.035, 0.18, [0x7a3a1c, 0x2f5a45, 0xc98a3c][(r() * 3) | 0], 8); K.cyl('satin', x + w / 2, sy + 0.215, 0.15, 0.013, 0.08, 0x2a2c2f, 6); }
      else for (let j = 0; j < 3; j++) K.cyl('satin', x + w / 2, sy + 0.035 + j * 0.05, 0.15, 0.04, 0.045, 0xfafafa, 8);
      x += w + 0.05 + r() * 0.12; }
  }
  const items = [
    ['SICAK İÇECEKLER', 'HOT DRINKS', [['Kahve', 'Coffee'], ['Espresso', 'Espresso'], ['Sütlü kahve', 'Latte'], ['Çay', 'Tea'], ['Sıcak çikolata', 'Hot chocolate']]],
    ['SOĞUK İÇECEKLER', 'COLD DRINKS', [['Su', 'Water'], ['Meyve suyu', 'Juice'], ['Buzlu kahve', 'Iced coffee'], ['Limonata', 'Lemonade']]],
    ['YİYECEKLER', 'FOOD', [['Sandviç', 'Sandwich'], C.special[0], C.special[1], ['Günün pastası', 'Cake of the day']]],
  ];
  items.forEach(([t, s, list], i) => { const c = S.cell('menu' + i + city, 600, 250, (g, w, h) => paintMenu(g, w, h, t, s, list, C.board, '#f4efe2', i === 2 ? '#f2c230' : '#e9dcc0')); const mx = 1.75 + i * 2.1; K.box('wood', mx, 2.25, 0.03, 2.0, 0.86, 0.04, WHT, { uv: 1.2 }); S.pic(c, mx, 2.68, 0.055, 1.92, 0.8, 0); });

  // ---- service counter
  K.box('wood', ccx, 0, cz, CX1 - CX0, 1.0, 0.65, WHT, { uv: 1.2, ao: 0.25 }); K.box('satin', ccx, 1.0, cz, CX1 - CX0 + 0.08, 0.05, 0.75, C.top);
  K.box('wood', CX1 - 0.3, 0, (0.65 + CZ0) / 2, 0.6, 1.0, CZ0 - 0.65, WHT, { uv: 1.2 }); K.box('satin', CX1 - 0.3, 1.0, (0.65 + CZ0) / 2, 0.68, 0.05, CZ0 - 0.65, C.top);
  K.box('wood', 0.45, 0.97, cz, 0.9, 0.05, 0.65, WHT, { uv: 1.2 }); K.box('wood', 0.45, 0.12, CZ1 - 0.04, 0.84, 0.72, 0.04, WHT, { uv: 1.2 });
  if (C.front === 'tile') K.quad('tile', ccx, 0.55, CZ1 + 0.006, CX1 - CX0 - 0.3, 0.76, 0, WHT, 0.8); else K.box('satin', ccx, 0.2, CZ1 + 0.005, CX1 - CX0 - 0.3, 0.6, 0.012, acc);
  K.box('satin', ccx, 0, CZ1 + 0.01, CX1 - CX0, 0.1, 0.02, 0x1c1d1f);
  S.sign(S.label(name, { bg: C.accent, fg: C.fg, font: SERIF, px: 100 }), 2.4, 0.56, CZ1 + 0.02, 0.36, 0, 2.6);
  pastryCase(K, 5.3, 1.05, cz, 2.2, hash(city) % 4);
  K.box('satin', 3.4, 1.05, 1.9, 0.14, 0.02, 0.14, 0x2a2c2f); K.box('satin', 3.4, 1.07, 1.9, 0.03, 0.16, 0.03, 0x2a2c2f); K.box('satin', 3.4, 1.2, 1.9, 0.3, 0.2, 0.016, 0x111214, { rx: 0.3 }); K.quad('glow', 3.4, 1.3, 1.888, 0.27, 0.17, PI, 0xa9d0f0, null, { rx: -0.3 });
  K.box('satin', 3.78, 1.05, 2.02, 0.08, 0.035, 0.15, 0x1c1d1f); K.quad('glow', 3.78, 1.087, 1.99, 0.06, 0.05, 0, 0x9fe0b0, null, { rx: -HALF });
  K.cyl('satin', 4.05, 1.05, 2.0, 0.05, 0.12, 0xdfe7ea, 8); for (const cxp of [2.9, 3.02]) K.cyl('satin', cxp, 1.05, 1.75, 0.043, 0.3, 0xfafafa, 8);
  K.cyl('matte', 1.2, 1.05, 1.9, 0.08, 0.12, 0xb5651d, 8); K.ball('matte', 1.2, 1.3, 1.9, 0.3, 0.3, 0.3, 0x4d7a3a);
  const stand = (txt, sub, x) => { const c = S.label(txt, { bg: C.accent, fg: C.fg, sub, subFg: '#ffffff', px: 70 }); K.box('satin', x, 1.05, 2.1, 0.46, 0.02, 0.1, 0x2a2c2f); K.box('satin', x, 1.07, 2.09, 0.46, 0.24, 0.015, acc, { rx: -0.12 }); S.sign(c, x, 1.19, 2.115, 0.22, 0, 0.44); };
  stand('SİPARİŞ', 'ORDER', 2.75); stand('TESLİM', 'PICK-UP', 1.75);
  K.block(0, 0, CX1, CZ1 + 0.02); K.shadow(ccx, CZ1 + 0.15, CX1 - CX0 + 0.4, 0.7);
  for (let i = 0; i < 4; i++) K.ceil('glow', 1.5 + i * 1.6 - 0.12, cz - 0.12, 1.5 + i * 1.6 + 0.12, cz + 0.12, H - 0.008, 0xfff0cf);
  S.npc('barista', 3.4, 1.12, 0); S.npc('barista', 2.6, 1.0, PI);
  // water and napkin station on the north wall, east of the counter
  K.box('wood', 7.85, 0, 0.22, 0.66, 0.9, 0.4, WHT, { uv: 1.2, ao: 0.25 }); K.box('satin', 7.85, 0.9, 0.22, 0.7, 0.03, 0.44, C.top); K.cyl('satin', 7.7, 0.93, 0.22, 0.06, 0.2, 0xdfe7ea, 8); for (let i = 0; i < 3; i++) K.cyl('satin', 7.92 + i * 0.07, 0.93, 0.26, 0.03, 0.09, 0xeef2f3, 6); K.box('matte', 8.0, 0.93, 0.12, 0.14, 0.06, 0.1, 0xfafafa);
  K.block(7.5, 0, 8.2, 0.44);

  // ---- tables
  const T2 = [], T4 = [], CH = [], tables = [], want = [], at = (x, z, ry) => new M4().makeRotationY(ry).setPosition(x, 0, z), taken = { '2a': 1, '4a': 1, '4c': 1, '5b': 1, '6b': 1 };
  const table = (n, x, z, kind, pox, poz) => {
    const four = kind === '4', spots = four ? [[0, -0.78, 0], [0.78, 0, -HALF], [0, 0.78, PI], [-0.78, 0, HALF]] : kind === 'x' ? [[-0.62, 0, HALF], [0.62, 0, -HALF]] : [[0, -0.62, 0], [0, 0.62, PI]];
    (four ? T4 : T2).push(at(x, z, 0));
    const seatSpots = spots.map(([ox, oz, rot], k) => {
      const id = 't' + n + 'abcd'[k], sx = x + ox, sz = z + oz, npc = !!taken[n + 'abcd'[k]];
      CH.push(at(sx, sz, rot));
      if (npc) { S.npc('seated', sx, sz, rot, { anim: 'sit', data: { table: n } }); K.cyl('satin', x + ox * 0.42, 0.745, z + oz * 0.42, 0.065, 0.008, 0xfafafa, 10); K.cyl('satin', x + ox * 0.42, 0.753, z + oz * 0.42, 0.038, 0.055, 0xfafafa, 8); }
      else S.seat(id, sx, sz, rot, 0.45);
      return { id, x: sx, z: sz, rot: normAngle(rot), npc };
    });
    if (four) K.block(x - 0.99, z - 0.99, x + 0.99, z + 0.99); else if (kind === 'x') K.block(x - 0.83, z - 0.35, x + 0.83, z + 0.35); else K.block(x - 0.35, z - 0.83, x + 0.35, z + 0.83);
    K.shadow(x, z, four ? 2.4 : kind === 'x' ? 2.1 : 1.1, four ? 2.4 : kind === 'x' ? 1.1 : 2.1);
    // number block on a short stem: the same digit on all four faces
    const c = S.cell('tn' + n + C.accent, 96, 122, (g, w, h) => { g.fillStyle = C.accent; g.fillRect(-2, -2, w + 4, h + 4); fitText(g, String(n), w / 2, h * 0.84, w - 10, 112, C.fg, 'bold', 'center', SANS); });
    const nx = x + (four ? 0 : kind === 'x' ? 0 : 0.2), nz = z + (four ? 0 : kind === 'x' ? -0.2 : 0);
    K.cyl('metal', nx, 0.745, nz, 0.05, 0.008, 0xc9ccd0, 8); K.cyl('metal', nx, 0.75, nz, 0.008, 0.13, 0xc9ccd0, 4); K.box('satin', nx, 0.88, nz, 0.15, 0.19, 0.15, acc);
    for (let k = 0; k < 4; k++) K.quad('sign' + c.page, nx + Math.sin(k * HALF) * 0.0765, 0.975, nz + Math.cos(k * HALF) * 0.0765, 0.15, 0.19, k * HALF, WHT, c.uv);
    // pendant lamp
    K.cyl('satin', x, 2.2, z, 0.006, H - 2.2, 0x15171a, 4); K.cone('satin', x, 2.0, z, 0.2, 0.22, C.lamp, 12); K.cyl('glow', x, 1.992, z, 0.11, 0.01, 0xffe6b0, 10);
    want.push([n, x + pox, z + poz]);
    tables.push({ id: 't' + n, n, x, z, seatSpots });
  };
  table(1, 5.0, 6.85, 'x', 0, -0.95); table(2, 7.0, 6.85, 'x', 0, -0.95); table(3, 9.0, 6.85, 'x', 0, -0.95);
  table(4, 5.2, 4.4, '4', -1.35, 0); table(5, 8.2, 4.4, '4', -1.35, 0); table(6, 8.75, 1.35, 'z', -0.95, 0);
  S.inst('main', tableGeometry(0.7, 0.7, C.top, 0x26282b, C.round), 'satin', T2, 'tables-2'); S.inst('main', tableGeometry(1.0, 1.0, C.top, 0x26282b, C.round), 'satin', T4, 'tables-4');
  S.inst('main', chairGeometry(C.chair, city === 'par' ? 0x6a4a2a : 0x26282b, city === 'cph' || city === 'ber' ? 0 : acc), 'satin', CH, 'chairs');

  // ---- west wall: bench, plant, house sign; east wall pictures
  bench(K, 0.32, 4.7, HALF, 1.8, { top: num(C.wood), mat: 'satin' }, (i, wx, wz, yaw) => S.seat('b' + i, wx, wz, yaw));
  plant(K, 0.45, 3.1, 1.0, city === 'ber' ? 0x2a2c2f : 0xb5651d); plant(K, W - 0.45, 3.0, 0.9, city === 'ber' ? 0x2a2c2f : 0xb5651d, 2);
  const badge = S.cell('badge' + city + name, 300, 300, (g, w, h) => {
    g.fillStyle = C.accent; g.fillRect(-2, -2, w + 4, h + 4); g.strokeStyle = C.fg; g.lineWidth = 5; g.beginPath(); g.arc(w / 2, h / 2, 132, 0, TAU); g.stroke(); g.lineWidth = 2; g.beginPath(); g.arc(w / 2, h / 2, 120, 0, TAU); g.stroke();
    fitText(g, name, w / 2, h / 2 + 8, 210, 44, C.fg, 'bold', 'center', SERIF); fitText(g, 'KAHVE · PASTA · ÇAY', w / 2, h / 2 + 52, 200, 19, C.fg, 'bold', 'center', SANS); fitText(g, C.town, w / 2, h / 2 - 52, 180, 22, C.fg, 'bold', 'center', SANS);
    g.fillStyle = C.fg; g.beginPath(); g.ellipse(w / 2, 62, 20, 12, 0, 0, TAU); g.fill(); g.fillStyle = C.accent; g.beginPath(); g.ellipse(w / 2, 59, 15, 6, 0, 0, TAU); g.fill();
  });
  K.box('satin', 0.03, 1.45, 4.7, 0.03, 1.1, 1.1, 0x2a2420); S.pic(badge, 0.05, 2.0, 4.7, 1.0, 1.0, HALF);
  const pal = ['#efe7d6', C.accent, '#c9773a', '#3f5a47', '#d9a441'];
  picture(S, W - 0.04, 2.0, 4.4, 1.0, 0.75, -HALF, 11, pal); picture(S, W - 0.04, 2.0, 1.4, 0.7, 0.9, -HALF, 12, pal); picture(S, 8.9, 2.0, 0.04, 0.9, 0.7, 0, 13, pal);
  S.npc('customer', 1.75, 2.9, PI, { data: { suitcase: false } });

  for (const [n, x, z] of want) { const [px, pz] = freeNear(nav, x, z); S.poi('table_' + n, 'table', 'Masa ' + n, px, pz, 1.2, { table: n }); }
  const [kx, kz] = freeNear(nav, 3.4, 2.9); S.poi('counter', 'counter', 'Tezgâh', kx, kz, 1.6);
  lightRig(S, 'main', { sky: 0xfff0d8, ground: 0x8a7f70, hemi: city === 'ber' ? 1.15 : 1.0, key: 0.5, kx: 4, kz: 7, lamps: [[3.6, 2.3, 2.9, 0xffe2b8, 6, 9], [7.0, 2.1, 5.4, 0xffdcae, 6, 9]] });
  return finish(S, { ceiling: H, surface: C.fs, city, name, tables, door });
}

// ====================================================================== warehouse
const KRAFT = [0xc49a62, 0xb98c54, 0xcfa56c, 0xad8048, 0xd2ae7a];
/** Cardboard, nearly white so that the vertex tint gives the colour; seams every 0.4 m make one block read as stacked cartons. */
function texCard() {
  const S = 256, c = canvas(S, S), g = c.getContext('2d'), r = rng(41);
  g.fillStyle = '#ece5d8'; g.fillRect(0, 0, S, S); speckle(g, 0, 0, S, S, 5000, r, ['#b8ad9c', '#ffffff', '#9a8f7e'], 0.05, 0.2);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const x = i * 128, y = j * 128;
    g.fillStyle = 'rgba(250,244,230,0.55)'; g.fillRect(x + 52, y, 24, 128);
    g.fillStyle = 'rgba(40,28,16,0.6)'; g.fillRect(x, y, 128, 2.5); g.fillRect(x, y, 2.5, 128); g.fillStyle = 'rgba(40,28,16,0.16)'; g.fillRect(x, y + 3, 128, 3);
  }
  return ctex(c, { repeat: true });
}
function texBelt() {
  const c = canvas(128, 64), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = '#26272a'; g.fillRect(0, 0, 128, 64); speckle(g, 0, 0, 128, 64, 900, r, ['#3a3b3f', '#17181a'], 0.2, 0.5);
  g.fillStyle = '#131415'; g.fillRect(0, 0, 3, 64); g.fillRect(64, 0, 2, 64);
  g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(3, 0, 1.5, 64); g.fillRect(20, 8, 26, 3); g.fillRect(84, 50, 30, 3);
  g.fillStyle = '#303134'; g.fillRect(0, 0, 128, 4); g.fillRect(0, 60, 128, 4);
  return ctex(c, { repeat: true });
}
/** Loading yard seen through the open door: sheds, a lorry, asphalt. */
function paintYard(g, w, h) {
  const r = rng(77), sky = g.createLinearGradient(0, 0, 0, h * 0.75); sky.addColorStop(0, '#86b6e2'); sky.addColorStop(1, '#e6eef3'); g.fillStyle = sky; g.fillRect(-2, -2, w + 4, h + 4);
  for (let i = 0; i < 7; i++) { const cx = r() * w, cy = h * (0.12 + r() * 0.4), s = 22 + r() * 34; g.fillStyle = 'rgba(255,255,255,0.3)'; for (let k = 0; k < 5; k++) cO(g, cx + (k - 2) * s * 0.6, cy + (k % 2) * 7, s * (0.5 + (k % 3) * 0.15)); }
  const gy = h * 0.77;
  for (let x = -30; x < w;) {
    const bw = 130 + r() * 170, bh = 64 + r() * 50; g.fillStyle = rgb('#b4bbc1', (r() - 0.5) * 26); g.fillRect(x, gy - bh, bw, bh + 2);
    g.fillStyle = 'rgba(0,0,0,0.07)'; for (let k = 0; k < bw; k += 6) g.fillRect(x + k, gy - bh, 1, bh); g.fillStyle = '#59606a'; g.fillRect(x, gy - bh, bw, 5);
    for (let k = 0; k < 3; k++) { g.fillStyle = k === 1 ? '#3f6a9a' : '#8a9198'; g.fillRect(x + 16 + k * (bw - 32) / 3, gy - 32, (bw - 32) / 3 - 10, 32); }
    x += bw + 6 + r() * 40;
  }
  for (let k = 0; k < 5; k++) { const tx = w * (0.05 + k * 0.23 + r() * 0.06); g.fillStyle = '#4b3a2a'; g.fillRect(tx - 1.5, gy - 34, 3, 34); g.fillStyle = k & 1 ? '#5f7f3f' : '#4d7038'; cO(g, tx, gy - 44, 17); cO(g, tx - 11, gy - 34, 12); cO(g, tx + 11, gy - 36, 13); }
  g.fillStyle = '#74726d'; g.fillRect(-2, gy, w + 4, h - gy + 2); g.fillStyle = '#827f7a'; g.fillRect(-2, gy, w + 4, 7);
  g.fillStyle = 'rgba(255,255,255,0.5)'; for (let k = 10; k < w; k += 120) g.fillRect(k, gy + (h - gy) * 0.5, 60, 4);
  const lx = w * 0.5, ly = h * 0.83;                                    // lorry
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(lx - 6, ly - 6, 380, 10);
  g.fillStyle = '#f2f3f3'; g.fillRect(lx, ly - 104, 300, 86); g.fillStyle = '#d9dcde'; g.fillRect(lx, ly - 104, 300, 5); g.fillStyle = '#e8731a'; g.fillRect(lx, ly - 46, 300, 8);
  g.fillStyle = '#2f5d9a'; cR(g, lx + 306, ly - 82, 58, 66, 6); g.fillStyle = '#bcd6ea'; g.fillRect(lx + 330, ly - 74, 30, 24); g.fillStyle = '#3a3d42'; g.fillRect(lx, ly - 18, 300, 6);
  g.fillStyle = '#17181a'; for (const wx of [30, 54, 230, 254, 334]) cO(g, lx + wx, ly - 9, 10);
}
function paintParcel(g, S, label) {
  const r = rng(hash(label) % 9973 + 3);
  g.fillStyle = '#c49a62'; g.fillRect(0, 0, S, S); speckle(g, 0, 0, S, S, 5000, r, ['#a8814c', '#d8b482', '#8f6c3c'], 0.06, 0.22);
  g.fillStyle = 'rgba(90,62,30,0.15)'; for (let y = 6; y < S; y += 7) g.fillRect(0, y, S, 1);
  g.fillStyle = 'rgba(238,226,196,0.62)'; g.fillRect(0, S * 0.05, S, S * 0.12);
  g.strokeStyle = 'rgba(60,40,20,0.75)'; g.lineWidth = 5; g.strokeRect(2, 2, S - 4, S - 4);
  const lw = S * 0.8, lh = S * 0.54, lx = (S - lw) / 2, ly = S * 0.27;
  g.fillStyle = '#fbfaf6'; g.fillRect(lx, ly, lw, lh); g.strokeStyle = '#1b1c1e'; g.lineWidth = 2; g.strokeRect(lx + 1, ly + 1, lw - 2, lh - 2);
  g.fillStyle = '#1b1c1e'; g.fillRect(lx, ly, lw, lh * 0.2); fitText(g, 'KARGO', lx + 9, ly + lh * 0.155, lw * 0.5, lh * 0.15, '#ffffff', 'bold', 'left', SANS);
  fitText(g, label, S / 2, ly + lh * 0.68, lw - 18, lh * 0.46, '#111111', 'bold', 'center', SANS);
  g.fillStyle = '#1b1c1e'; for (let x = lx + 10; x < lx + lw - 12;) { const bw = 1 + (r() * 3 | 0); g.fillRect(x, ly + lh * 0.78, bw, lh * 0.16); x += bw + 1 + (r() * 3 | 0); }
}
const _parcel = { geo: null, mats: new Map() };
/**
 * Parcel for the warehouse job: a 0.5 m cardboard cube standing on its origin, with a printed label (e.g. "A-17", "BANT 2")
 * on every face. Geometry and the material per label are shared between parcels; the caller owns only the Mesh.
 */
export function makeParcel(label = 'KARGO') {
  const key = String(label);
  if (!_parcel.geo) { _parcel.geo = new THREE.BoxGeometry(0.5, 0.5, 0.5); _parcel.geo.translate(0, 0.25, 0); }
  let m = _parcel.mats.get(key);
  if (!m) { const c = canvas(256, 256); paintParcel(c.getContext('2d'), 256, key); m = new THREE.MeshStandardMaterial({ map: ctex(c, { aniso: 8 }), roughness: 0.86 }); _parcel.mats.set(key, m); }
  const mesh = new THREE.Mesh(_parcel.geo, m); mesh.name = 'parcel:' + key; mesh.userData.label = key;
  return mesh;
}
/** Wooden pallet 1.2 (local x) x 1.0 x 0.144 m. */
function pallet(K, x, y, z, ry = 0, col = 0xffffff) {
  K.at(x, y, z, ry, () => {
    for (const s of [-1, 0, 1]) { K.box('wood', 0, 0, s * 0.45, 1.2, 0.022, 0.1, col, { uv: 1.2 }); K.box('wood', s * 0.55, 0.022, 0, 0.1, 0.1, 1.0, col, { uv: 1.2 }); }
    for (let i = 0; i < 5; i++) K.box('wood', 0, 0.122, (i - 2) * 0.22, 1.2, 0.022, 0.12, col, { uv: 1.2 });
  });
}
/** Counterbalance forklift, forks towards local +z. */
function forklift(K, x, z, ry, col = 0xf2a81d) {
  K.at(x, 0, z, ry, () => {
    const dk = 0x26282b, st = 0x3a3d42;
    K.box('satin', 0, 0.22, -0.15, 1.1, 0.56, 1.75, col, { ao: 0.25 }); K.box('satin', 0, 0.78, -0.72, 1.1, 0.42, 0.6, col); K.box('satin', 0, 0.3, -1.06, 1.0, 0.7, 0.1, dk);
    K.box('matte', 0, 0.8, -0.2, 0.52, 0.1, 0.5, 0x1c1d1f); K.box('matte', 0, 0.9, -0.44, 0.52, 0.5, 0.1, 0x1c1d1f, { rx: -0.15 });
    K.tube('satin', 0, 0.78, 0.42, 0, 1.22, 0.26, 0.022, dk, 5); K.cyl('satin', 0, 1.2, 0.26, 0.17, 0.03, dk, 10, { rx: 1.15 });
    for (const sx of [-1, 1]) { K.tube('satin', sx * 0.5, 0.78, 0.6, sx * 0.5, 2.16, 0.45, 0.03, dk, 5); K.tube('satin', sx * 0.5, 1.2, -0.95, sx * 0.5, 2.16, -0.8, 0.03, dk, 5); }
    K.box('satin', 0, 2.14, -0.18, 1.1, 0.05, 1.36, dk); for (let i = 0; i < 4; i++) K.box('satin', -0.36 + i * 0.24, 2.19, -0.18, 0.03, 0.02, 1.3, dk);
    for (const sx of [-1, 1]) { K.cyl('matte', sx * 0.52, 0.2, 0.5, 0.3, 0.2, 0x151617, 12, { rz: HALF }); K.cyl('matte', sx * 0.5, 0.14, -0.72, 0.24, 0.2, 0x151617, 12, { rz: HALF }); K.cyl('satin', sx * 0.63, 0.25, 0.5, 0.12, 0.1, col, 8, { rz: HALF }); }
    for (const sx of [-1, 1]) K.box('satin', sx * 0.3, 0.08, 0.82, 0.09, 2.35, 0.13, st);
    for (const y of [0.3, 1.3, 2.35]) K.box('satin', 0, y, 0.82, 0.6, 0.08, 0.1, st);
    K.cyl('metal', 0, 0.15, 0.8, 0.04, 1.7, 0xc9ccd0, 6); K.box('satin', 0, 0.3, 0.92, 0.95, 0.5, 0.05, dk);
    for (const sx of [-1, 1]) { K.box('metal', sx * 0.26, 0.06, 1.5, 0.1, 0.045, 1.1, 0x8a8f94); K.box('metal', sx * 0.26, 0.06, 0.965, 0.1, 0.5, 0.045, 0x8a8f94); }
    K.cyl('glow', 0.42, 2.19, -0.7, 0.05, 0.09, 0xff8a1a, 8); for (const sx of [-1, 1]) K.box('glow', sx * 0.4, 2.02, 0.5, 0.12, 0.07, 0.03, 0xfff6d8);
    K.box('satin', 0, 0.5, -1.115, 0.7, 0.16, 0.01, 0x111214); K.shadow(0, 0.3, 2.1, 3.6); K.block(-0.68, -1.15, 0.68, 2.08);
  });
}

/**
 * Parcel warehouse (job site). opts: { city, name }. One hall: roller door with the yard outside, a marked pallet area,
 * three racks RAF A-C with a hand-over shelf under each sign, two running belts BANT 1-2, a forklift, more racking.
 * POIs: door_out, pallet, shelf_A, shelf_B, shelf_C, belt_1, belt_2. Spawn: door.
 * Extra: slots { pallet: [8 x {x,y,z}], shelf_A.., belt_1.. : {x,y,z} } = where a parcel from makeParcel() stands,
 * belts [{ id, x0, x1, y, z, speed }] (moving towards +x).
 */
export function buildWarehouse(opts = {}) {
  const name = opts.name || 'Kargo Deposu', city = STREET[opts.city] ? opts.city : 'ber';
  const W = 22, D = 16, H = 6.5, DX = 3.8, DW = 3.6, DH = 3.6, WHT = 0xffffff, YEL = 0xf2c230, BLUE = 0x1f4e9a, AL = 0xb9bec2, DK = 0x26282b, ST = 0x4a4f55;
  const S = makeScene('warehouse', -1, -1, W + 1, D + 1), K = S.K, nav = S.nav, r = rng(61);
  S.reflective = false;
  S.def('floor', std({ map: S.tex('conc', texConcrete), roughness: 0.62 }));
  S.surf('conc', texConcrete, { roughness: 0.9 });
  S.surf('clad', () => texRibbed('#dadee1'), { roughness: 0.55, metalness: 0.2 });
  S.surf('card', texCard, { roughness: 0.9 });
  S.surf('wood', () => texWood('#c9a26a', 6, 9), { roughness: 0.8 });
  const beltTex = S.tex('belt', texBelt); S.def('belt', std({ map: beltTex, roughness: 0.85 }));
  S.def('paint', std({ vertexColors: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  outsideMat(S, 'out', S.tex('out', () => { const c = canvas(1024, 512); paintYard(c.getContext('2d'), 1024, 512); return ctex(c, { repeat: true }); })).side = THREE.DoubleSide;
  outsideMat(S, 'sky', S.tex('sky', () => texGlazing({ pane: '#f6fafc', pane2: '#dfeaf2', bar: '#9aa0a6', nx: 1, ny: 2, bw: 5 })));
  const lab = S.cell('boxlabel', 100, 64, (g, w, h) => { g.fillStyle = '#fbfaf6'; g.fillRect(-2, -2, w + 4, h + 4); g.fillStyle = '#1b1c1e'; g.fillRect(0, 0, w, 12); const q = rng(4); for (let x = 8; x < w - 8;) { const bw = 1 + (q() * 3 | 0); g.fillRect(x, 34, bw, 22); x += bw + 1 + (q() * 3 | 0); } g.fillRect(8, 18, 50, 5); g.fillRect(8, 26, 34, 3); });

  // ---- shell
  K.floor('floor', 0, 0, W, D, 0, WHT, 4); nav.fill(0, 0, W, D, 0);
  K.ceil('clad', 0, 0, W, D, H, 0x8f959b, 0.8);
  const wall = (xa, za, xb, zb, ry) => { const len = Math.hypot(xb - xa, zb - za), cx = (xa + xb) / 2, cz = (za + zb) / 2; K.quad('conc', cx, 0.6, cz, len, 1.2, ry, 0xd9d7cf, 3); K.quad('clad', cx, (1.2 + H) / 2, cz, len, H - 1.2, ry, WHT, 0.8); K.box('satin', cx + Math.sin(ry) * 0.02, 1.18, cz + Math.cos(ry) * 0.02, ry % PI ? 0.03 : len, 0.05, ry % PI ? len : 0.03, BLUE); };
  wall(0, 0, W, 0, 0); wall(0, 0, 0, D, HALF); wall(W, 0, W, D, -HALF); wall(0, D, DX - DW / 2, D, PI); wall(DX + DW / 2, D, W, D, PI);
  K.quad('clad', DX, (DH + H) / 2, D, DW, H - DH, PI, WHT, 0.8);
  K.quad('sky', W / 2, 5.1, 0.03, W - 2, 1.0, 0, WHT, 2);
  for (const tz of [2.5, 6.5, 10.5, 14.5]) {
    K.box('satin', W / 2, H - 0.78, tz, W, 0.12, 0.16, ST); K.box('satin', W / 2, H - 0.13, tz, W, 0.12, 0.16, ST);
    for (let x = 0.5; x < W - 1; x += 1.5) { K.tube('satin', x, H - 0.72, tz, x + 0.75, H - 0.1, tz, 0.03, ST, 4); K.tube('satin', x + 0.75, H - 0.1, tz, x + 1.5, H - 0.72, tz, 0.03, ST, 4); }
    for (const cx of [0.16, W - 0.16]) K.box('satin', cx, 0, tz, 0.26, H, 0.26, ST);
    for (const lx of [3.6, 9.0, 14.4, 19.8]) { K.cyl('satin', lx, H - 1.2, tz, 0.012, 0.42, DK, 4); K.cone('satin', lx, H - 1.46, tz, 0.3, 0.26, 0x3a3d42, 12); K.cyl('glow', lx, H - 1.47, tz, 0.2, 0.012, 0xfffbe8, 12); }
  }
  for (const sz of [4.5, 12.5]) K.ceil('sky', 2, sz - 0.6, W - 2, sz + 0.6, H - 0.012, WHT, 2);

  // ---- roller door and the yard
  for (const s of [-1, 1]) { const px = DX + s * (DW / 2 + 0.09); K.box('satin', px, 0, D - 0.07, 0.18, DH, 0.16, YEL); for (let k = 0; k < 4; k++) K.box('satin', px, 0.3 + k * 0.8, D - 0.075, 0.185, 0.36, 0.165, 0x111214); }
  K.box('satin', DX, DH, D - 0.22, DW + 0.6, 0.44, 0.42, 0x8a8f94);
  S.sign(S.label('ÇIKIŞ', { bg: '#1f8a4c', fg: '#ffffff', sub: 'EXIT', subFg: '#ffffff', px: 80 }), DX, DH + 0.22, D - 0.435, 0.36, PI);
  K.floor('matte', DX - 7, D, DX + 7, D + 10.5, -0.02, 0x74726d); K.at(DX, 0, D, PI, () => backdrop(K, 'out', 0, 10, 14, -0.5, 7.5));
  for (let i = 0; i < 9; i++) K.floor('paint', DX - DW / 2 + i * 0.4, D - 0.55, DX - DW / 2 + i * 0.4 + 0.2, D - 0.03, 0.003, YEL);
  const slat = S.tex('slat', () => { const c = canvas(8, 64), g = c.getContext('2d'); for (let y = 0; y < 64; y++) { g.fillStyle = rgb('#b9bec2', Math.sin(y / 64 * TAU * 4) * 24 - 4); g.fillRect(0, y, 8, 1); } return ctex(c, { repeat: true }); });
  const curtain = new THREE.Mesh(partGeometry(k => { k.quad('g', 0, DH / 2, 0, DW, DH, PI, 0xffffff, [0, 0, 1, DH / 0.36]); k.box('g', 0, 0, 0, DW, 0.1, 0.07, 0x3a3d42); }), S.def('curtain', std({ map: slat, vertexColors: true, roughness: 0.5, metalness: 0.3 })));
  curtain.name = 'roller-door'; curtain.position.set(DX, 0, D + 0.05); S.zones.main.add(curtain);
  let dk = 0; const door = { open: 0 };
  S.tick.push((dt, t, p) => { const want = p && (p.x - DX) * (p.x - DX) + (p.z - D) * (p.z - D) < 9 ? 1 : 0; if (dk !== want) { dk = want > dk ? Math.min(1, dk + dt * 0.8) : Math.max(0, dk - dt * 0.6); door.open = dk; curtain.position.y = dk * dk * (3 - 2 * dk) * 3.3; } });
  S.poi('door_out', 'door_out', 'Çıkış', DX, D - 1.1, 1.5); S.spawns.door = { x: DX, z: D - 2.6, rot: PI };
  K.cyl('satin', 6.2, 0.75, D - 0.13, 0.075, 0.46, 0xc0392b, 8); K.cyl('satin', 6.2, 1.21, D - 0.13, 0.025, 0.1, 0x1c1d1f, 6); K.box('satin', 6.2, 1.5, D - 0.03, 0.26, 0.26, 0.02, 0xc0392b);

  // ---- cartons
  const load = (x, y, z, w, d, h, faces) => {                 // one block of cartons w (x) by d (z), labels on the faces listed ('+z', '-x', ...)
    K.box('card', x, y, z, w, h, d, KRAFT[(r() * KRAFT.length) | 0], { uv: 0.8 });
    for (const f of faces) { const ly = y + 0.2 + (r() * Math.max(0, h - 0.4)); if (f === '+z') K.quad('sign' + lab.page, x + (r() - 0.5) * (w - 0.3), ly, z + d / 2 + 0.004, 0.2, 0.128, 0, WHT, lab.uv); else if (f === '-z') K.quad('sign' + lab.page, x + (r() - 0.5) * (w - 0.3), ly, z - d / 2 - 0.004, 0.2, 0.128, PI, WHT, lab.uv); else K.quad('sign' + lab.page, x + (f === '+x' ? 1 : -1) * (w / 2 + 0.004), ly, z + (r() - 0.5) * (d - 0.3), 0.2, 0.128, f === '+x' ? HALF : -HALF, WHT, lab.uv); }
  };
  const stack = (x, y, z, w, d, hMax, faces) => { if (r() < 0.45) { const h1 = 0.4 + r() * (hMax - 0.4), h2 = 0.4 + r() * (hMax - 0.4); load(x, y, z - d / 4, w, d / 2 - 0.01, h1, faces); load(x, y, z + d / 4, w, d / 2 - 0.01, h2, faces); } else load(x, y, z, w, d, 0.5 + r() * (hMax - 0.5), faces); };

  // ---- pallet area (north-west), the two southern pallets stay empty for the job's parcels
  const slots = { pallet: [] }, PA = [1.0, 1.4, 6.2, 7.6];
  K.floor('paint', PA[0], PA[1], PA[2], PA[1] + 0.1, 0.003, YEL); K.floor('paint', PA[0], PA[3] - 0.1, PA[2], PA[3], 0.003, YEL); K.floor('paint', PA[0], PA[1], PA[0] + 0.1, PA[3], 0.003, YEL); K.floor('paint', PA[2] - 0.1, PA[1], PA[2], PA[3], 0.003, YEL);
  [[2.3, 2.5], [4.9, 2.5], [2.3, 4.5], [4.9, 4.5], [2.3, 6.5], [4.9, 6.5]].forEach(([px, pz], i) => {
    pallet(K, px, 0, pz); K.block(px - 0.62, pz - 0.52, px + 0.62, pz + 0.52); K.shadow(px, pz, 1.8, 1.6);
    if (i < 4) stack(px, 0.144, pz, 1.14, 0.96, 1.5, ['+z', '+x']); else for (const oz of [-0.25, 0.25]) for (const ox of [-0.3, 0.3]) slots.pallet.push({ x: px + ox, y: 0.144, z: pz + oz });
  });
  S.sign(S.label('PALET ALANI', { bg: '#f2c230', fg: '#111111', px: 120 }), 3.6, 2.75, 0.035, 0.62, 0);
  S.sign(S.label(name, { bg: '#1f4e9a', fg: '#ffffff', px: 120 }), 4.4, 3.9, 0.035, 0.8, 0, 6.4);
  for (let i = 0; i < 7; i++) pallet(K, 0.85, i * 0.146, 10.2, HALF + (r() - 0.5) * 0.08); for (let i = 0; i < 4; i++) pallet(K, 0.85, i * 0.146, 11.6, HALF + (r() - 0.5) * 0.08);
  K.block(0.3, 9.55, 1.4, 12.25); K.shadow(0.85, 10.9, 1.6, 3.2);

  // ---- racks
  const rack = (x, z0, z1, id) => {
    const RH = 5.0, bay = (z1 - z0) / 2, lv = [1.55, 3.0, 4.4];
    for (const fz of [z0, z0 + bay, z1]) {
      for (const sx of [-1, 1]) { K.box('satin', x + sx * 0.5, 0, fz, 0.09, RH, 0.07, BLUE); K.box('satin', x + sx * 0.5, 0, fz, 0.17, 0.012, 0.15, BLUE); }
      for (let k = 0; k < 4; k++) K.tube('satin', x + (k & 1 ? 0.5 : -0.5), 0.3 + k * 1.15, fz, x + (k & 1 ? -0.5 : 0.5), 0.3 + (k + 1) * 1.15, fz, 0.018, BLUE, 4);
    }
    for (let li = 0; li < 4; li++) {
      const y = li ? lv[li - 1] : 0;
      for (let b = 0; b < 2; b++) {
        if (li) for (const sx of [-1, 1]) K.box('satin', x + sx * 0.5, y - 0.12, z0 + bay * (b + 0.5), 0.05, 0.12, bay - 0.09, 0xe8731a);
        for (let p = 0; p < 2; p++) {
          const pz = z0 + bay * (b + 0.27 + p * 0.46);
          if (id && li) for (const sx of [-1, 1]) S.sign(S.label(id + '-' + li + (b * 2 + p + 1), { bg: '#f2c230', fg: '#111111', px: 44, pad: 8 }), x + sx * 0.527, y - 0.06, pz, 0.1, sx * HALF);
          if (r() < 0.14) continue;
          K.box('wood', x, y, pz, 1.0, 0.12, 1.2, WHT, { uv: 1.2 }); stack(x, y + 0.12, pz, 0.96, 1.14, li === 3 ? 0.55 : 1.12, ['+x', '-x']);
        }
      }
    }
    for (const sx of [-1, 1]) K.box('satin', x + sx * 0.64, 0, z1 + 0.02, 0.14, 0.4, 0.14, YEL);
    K.block(x - 0.6, z0 - 0.06, x + 0.6, z1 + 0.06); K.shadow(x, (z0 + z1) / 2, 2.0, z1 - z0 + 0.8);
    if (!id) return;
    K.box('satin', x, 0.86, z1 + 0.31, 1.0, 0.04, 0.5, 0xc9ccd0); for (const sx of [-1, 1]) K.box('satin', sx * 0.46 + x, 0, z1 + 0.52, 0.05, 0.86, 0.05, BLUE); K.box('satin', x, 0.3, z1 + 0.52, 0.92, 0.04, 0.04, BLUE);
    K.block(x - 0.55, z1, x + 0.55, z1 + 0.58);
    K.box('satin', x, 2.6, z1 + 0.06, 1.72, 0.88, 0.04, BLUE); S.sign(S.label('RAF ' + id, { bg: '#1f4e9a', fg: '#ffffff', px: 150 }), x, 3.04, z1 + 0.085, 0.8, 0, 1.66);
    slots['shelf_' + id] = { x, y: 0.9, z: z1 + 0.31 };
    const [px, pz] = freeNear(nav, x, z1 + 1.35); S.poi('shelf_' + id, 'shelf', 'Raf ' + id, px, pz, 1.5, { shelf: id });
  };
  const RZ0 = 1.5, RZ1 = 7.2; rack(21.35, RZ0, RZ1, null);

  // ---- belts
  const BX0 = 11.0, BL = W - BX0, belts = [], PN = 8, pm = [];
  const belt = (n, z) => {
    const cx = BX0 + BL / 2;
    K.box('satin', cx, 0.7, z, BL, 0.09, 0.62, DK); K.flat('belt', cx, 0.795, z, BL, 0.6, 0, WHT, [0, 0, BL / 0.8, 1]);
    for (const s of [-1, 1]) { K.box('metal', cx, 0.64, z + s * 0.335, BL, 0.2, 0.05, AL); K.box('metal', cx + 0.6, 0.9, z + s * 0.37, BL - 1.2, 0.035, 0.03, AL); for (let px = BX0 + 1.4; px < W; px += 1.6) K.box('metal', px, 0.84, z + s * 0.37, 0.03, 0.06, 0.03, AL); }
    for (let px = BX0 + 0.5; px < W; px += 1.75) { for (const s of [-1, 1]) K.box('metal', px, 0, z + s * 0.3, 0.06, 0.64, 0.06, AL); K.box('metal', px, 0.2, z, 0.05, 0.05, 0.6, AL); K.box('satin', px, 0, z, 0.12, 0.02, 0.84, DK); }
    // feeder hood the parcels come out of, with the drive beside it
    K.box('satin', BX0 + 0.6, 0, z, 1.2, 0.7, 0.86, BLUE, { ao: 0.2 }); K.box('satin', BX0 + 0.6, 0.8, z - 0.4, 1.2, 0.75, 0.06, BLUE); K.box('satin', BX0 + 0.6, 0.8, z + 0.4, 1.2, 0.75, 0.06, BLUE); K.box('satin', BX0 + 0.6, 1.52, z, 1.2, 0.06, 0.86, BLUE); K.box('satin', BX0 + 0.03, 0.7, z, 0.06, 0.85, 0.8, BLUE);
    for (let i = 0; i < 5; i++) K.box('matte', BX0 + 1.19, 0.86, z - 0.3 + i * 0.15, 0.012, 0.66, 0.135, 0x1c1d1f);
    S.sign(S.label('BANT ' + n, { bg: '#f2c230', fg: '#111111', px: 120 }), BX0 - 0.005, 1.15, z, 0.4, -HALF, 0.8);
    K.box('metal', BX0 + 1.5, 0, z + 0.55, 0.05, 1.05, 0.05, AL); K.box('satin', BX0 + 1.5, 1.0, z + 0.55, 0.2, 0.28, 0.1, 0xe9eaeb); K.cyl('glow', BX0 + 1.46, 1.18, z + 0.49, 0.025, 0.02, 0x3fd17a, 8, { rx: HALF }); K.cyl('satin', BX0 + 1.54, 1.08, z + 0.48, 0.035, 0.035, 0xd22b2b, 8, { rx: HALF });
    // where the belt leaves through the east wall
    K.quad('satin', W - 0.02, 1.16, z, 0.96, 0.74, -HALF, 0x0a0a0b); for (let i = 0; i < 6; i++) K.box('matte', W - 0.07, 0.84, z - 0.4 + i * 0.16, 0.012, 0.7, 0.14, 0x1c1d1f);
    K.box('satin', W - 0.06, 1.54, z, 0.1, 0.09, 1.16, YEL); for (const s of [-1, 1]) K.box('satin', W - 0.06, 0, z + s * 0.53, 0.1, 1.54, 0.09, YEL);
    S.sign(S.label('BANT ' + n, { bg: '#f2c230', fg: '#111111', px: 150 }), W - 0.03, 2.5, z, 0.8, -HALF);
    // hanging marker with the name on four sides
    const c = S.label('BANT ' + n, { bg: '#f2c230', fg: '#111111', px: 150 }), mx = BX0 + 2.2, sh = 0.46, bw = Math.min(1.0, sh * c.a) + 0.06;
    K.box('satin', mx, 2.8, z, bw, sh + 0.06, bw, YEL); for (let k = 0; k < 4; k++) S.sign(c, mx + Math.sin(k * HALF) * (bw / 2 + 0.004), 2.83 + sh / 2, z + Math.cos(k * HALF) * (bw / 2 + 0.004), sh, k * HALF, 1.0);
    for (const s of [-1, 1]) K.cyl('metal', mx + s * 0.3, 2.86 + sh, z, 0.012, H - 2.86 - sh, AL, 4);
    K.block(BX0 - 0.02, z - 0.46, W, z + 0.46); K.shadow(BX0 + BL / 2, z, BL + 0.6, 1.5);
    slots['belt_' + n] = { x: BX0 + 2.2, y: 0.8, z }; belts.push({ id: n, x0: BX0 + 1.2, x1: W, y: 0.8, z, speed: 0.45 });
    for (let i = 0; i < PN / 2; i++) { const s = 0.62 + ((i + n) % 3) * 0.17; pm.push(new M4().makeScale(s, s * (0.7 + (i % 2) * 0.3), s).setPosition(BX0, 0.8, z + ((i * 37 + n * 11) % 9 - 4) * 0.012)); }
    return z;
  };
  const BZ = [belt(1, 11.9), belt(2, 14.2)];
  for (const [id, x] of [['A', 9.5], ['B', 13.5], ['C', 17.5]]) rack(x, RZ0, RZ1, id);
  const proto = makeParcel('KARGO'), bp = S.inst('main', proto.geometry, proto.material, pm, 'belt-parcels'), arr = bp.instanceMatrix.array, TRAVEL = BL + 0.3, start = new Float32Array(PN);
  for (let i = 0; i < PN; i++) start[i] = (i % (PN / 2)) * TRAVEL / (PN / 2) + (i >= PN / 2 ? 1.3 : 0) + ((i * 7) % 5) * 0.22;
  let run = 0, texOff = 0;
  S.tick.push(dt => { run = (run + dt * 0.45) % TRAVEL; texOff = (texOff + dt * 0.45 / 0.8) % 1; beltTex.offset.x = -texOff; for (let i = 0; i < PN; i++) arr[i * 16 + 12] = BX0 + 0.45 + (start[i] + run) % TRAVEL; bp.instanceMatrix.needsUpdate = true; });

  // ---- vehicles, tools, notices
  forklift(K, 7.4, 13.5, -2.6);
  K.at(6.3, 0, 10.4, 0.5, () => { for (const sx of [-1, 1]) K.box('satin', sx * 0.2, 0.06, 0.55, 0.16, 0.05, 1.15, 0xd22b2b); K.box('satin', 0, 0.06, -0.1, 0.6, 0.34, 0.2, 0xd22b2b); K.tube('satin', 0, 0.4, -0.12, 0, 1.15, -0.38, 0.02, DK, 5); K.tube('satin', -0.15, 1.15, -0.38, 0.15, 1.15, -0.38, 0.02, DK, 5); K.block(-0.32, -0.45, 0.32, 1.15); K.shadow(0, 0.4, 1.0, 1.8); });
  S.sign(S.label('DİKKAT! FORKLİFT ÇALIŞIR', { bg: '#f2c230', fg: '#111111', sub: 'CAUTION · FORKLIFT TRAFFIC', subFg: '#111111', px: 64 }), 0.035, 2.3, 13.4, 0.55, HALF);
  S.sign(S.label('BARET VE YELEK ZORUNLU', { bg: '#1f4e9a', fg: '#ffffff', sub: 'HELMET AND VEST REQUIRED', subFg: '#ffffff', px: 64 }), 8.6, 2.3, D - 0.035, 0.55, PI);
  for (const z of [8.05, 9.6]) K.floor('paint', 6.6, z, 21.6, z + 0.1, 0.003, YEL);
  for (const [px, pz] of [[BX0 - 0.35, 11.3], [BX0 - 0.35, 12.5], [BX0 - 0.35, 13.6], [BX0 - 0.35, 14.8]]) { K.cyl('satin', px, 0, pz, 0.07, 0.9, YEL, 8); K.cyl('satin', px, 0.55, pz, 0.072, 0.12, 0x111214, 8); nav.fill(px - 0.08, pz - 0.08, px + 0.08, pz + 0.08, 5); }

  // ---- points of interest and people
  const [ax, az] = freeNear(nav, 3.6, 7.95); S.poi('pallet', 'pallet', 'Palet alanı', ax, az, 1.7);
  BZ.forEach((z, i) => { const [px, pz] = freeNear(nav, BX0 + 2.2, z - 1.0); S.poi('belt_' + (i + 1), 'belt', 'Bant ' + (i + 1), px, pz, 1.5, { belt: i + 1 }); });
  S.npc('worker', 6.9, 4.4, -HALF, { data: { suitcase: false } }); S.npc('worker', 17.2, 10.8, 0, { data: { suitcase: false } });
  const walk = (pts, loop) => { const all = loop ? pts.concat([pts[0]]) : pts; for (let i = 0; i < all.length - 1; i++) if (!lineFree(nav, all[i][0], all[i][1], all[i + 1][0], all[i + 1][1])) return; S.npc('worker', pts[0][0], pts[0][1], 0, { anim: 'walk', path: all, data: { suitcase: false } }); };
  walk([[11.5, 0.7], [15.5, 0.7], [15.5, 8.85], [11.5, 8.85]], true); walk([[7.6, 1.0], [7.6, 8.85], [19.6, 8.85]], false);
  lightRig(S, 'main', { sky: 0xf4f7ff, ground: 0x8c8a84, hemi: 1.1, key: 0.55, kx: 8, kz: 10, lamps: [[6, 4.8, 5, 0xfff4e0, 26, 16], [16, 4.8, 10, 0xfff4e0, 26, 16]] });
  return finish(S, { ceiling: H, surface: 'stone', city, name, slots, belts, door });
}
