// Airport interiors: the İstanbul Sabiha Gökçen (SAW) international departures terminal and a compact
// arrivals hall for the five destination airports.
//
//   import { buildSAW, buildArrivals } from './world/interiors_air.js';
//   const saw = buildSAW();                      // scene description, see the contract in CLAUDE.md
//   const arr = buildArrivals({ code: 'AMS', city: 'Amsterdam', lang: 'nl' });
//
// Metres, +x east, +z south, y up. Everything is procedural: geometry from primitives merged per material,
// textures painted on canvases (signs, screens, stone, wood). No lights are added except one dim fill light.
//
// SAW in plan (the real floor plan could not be consulted, so the layout is an approximation from general knowledge):
//
//      x = -38        -6     8                34        54
//   z=-48 +-----------+------+----------------+---------+
//         | AIRSIDE   | band |  check-in islands F..A   | <- glass facade to the kerb (east): the 08:30 sun
//         | lounge,   | pass-|  (long axis east-west),  |    comes in here and through the roof strips
//         | gates on  | port |  mezzanine above x 8..14 |
//         | the west  | + sec|            board  START  |
//   z=+48 +-----------+------+----------------+---------+
//
// Three zones that cannot be reached from one another on foot: landside -> POI passport_out (data.to 'after_passport')
// -> POI security (data.to 'airside') -> airside. The apron lies 5.5 m below the lounge floor (west).

import * as THREE from '../three.js';
import { rng, clamp, lerp } from '../core/util.js';

const PI = Math.PI, HALF = PI / 2, TAU = PI * 2;
const V3 = THREE.Vector3, M4 = THREE.Matrix4;
const _a = new V3(), _b = new V3(), _d = new V3(), _s = new V3(), _c = new THREE.Color(), _nm = new THREE.Matrix3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new M4();
const UP = new V3(0, 1, 0);
const FONT = '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", Roboto, Inter, sans-serif';

const COL = {
  white: 0xf1f2f0, panel: 0xe4e6e6, panel2: 0xd2d5d8, mull: 0x3a3f45, dark: 0x1e2125, black: 0x0c0d10,
  desk: 0xe2ded4, top: 0x2a2d32, blue: 0x0b5cad, kiosk: 0x1769d2, red: 0xd22630, navy: 0x1b2e57, rubber: 0x17181a,
  steel: 0xc3c7cb, chrome: 0xdcdfe2, seat: 0xb4b9be, green: 0x3c6a37, green2: 0x5a8a41, planter: 0x7b8085,
  concrete: 0xa8a7a1, asphalt: 0x46484c, yellow: 0xe6b300, grass: 0x71824c, woodTint: 0xffffff, carpet: 0x39424e,
};
const SIGN = { bg: '#0c0d10', tr: '#ffffff', en: '#ffd200', box: '#0b5cad', fg: '#ffffff' };          // SAW: black, white Turkish, yellow English, blue boxes
const SIGN_ARR = { bg: '#10286b', tr: '#ffd200', en: '#ffffff', box: '#ffd200', fg: '#10286b' };      // destination airports: dark blue and yellow

// ====================================================================== geometry kit
const G = { _: {} };
G.box = () => G._.b || (G._.b = new THREE.BoxGeometry(1, 1, 1));
G.plane = () => G._.p || (G._.p = new THREE.PlaneGeometry(1, 1));
G.cyl = (seg = 10, open = false) => G._['c' + seg + open] || (G._['c' + seg + open] = new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 1, open));
G.cone = (seg = 8) => G._['k' + seg] || (G._['k' + seg] = new THREE.ConeGeometry(0.5, 1, seg));
G.ball = (w = 7, h = 5) => G._['s' + w + h] || (G._['s' + w + h] = new THREE.SphereGeometry(0.5, w, h));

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
      else this.u.push(0, 0);
    }
    const ia = geo.index ? geo.index.array : null;
    if (ia) for (let k = 0; k < ia.length; k++) this.i.push(base + ia[k]); else for (let k = 0; k < cnt; k++) this.i.push(base + k);
    this.n += cnt; return this;
  }
  _wuv(x, y, z, nx, ny, nz, tile) {
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    if (ay >= ax && ay >= az) this.u.push(x / tile, z / tile); else if (ax >= az) this.u.push(z / tile, y / tile); else this.u.push(x / tile, y / tile);
  }
  /** One flat quad, corners counter-clockwise seen from its front. uv rect maps a->(u0,v0) b->(u1,v0) c->(u1,v1) d->(u0,v1). */
  quad4(a, b, c, d, col = 0xffffff, uv = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const il = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= il; ny *= il; nz *= il;
    _c.set(col); const base = this.n, pts = [a, b, c, d], rect = Array.isArray(uv) ? uv : null;
    for (let k = 0; k < 4; k++) {
      const q = pts[k]; this.p.push(q[0], q[1], q[2]); this.nr.push(nx, ny, nz); this.c.push(_c.r, _c.g, _c.b);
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
  const nav = {
    cell, ox: x0, oz: z0, w, h, data,
    /** v = 0 opens the cells lying fully inside the rectangle; v = 5 blocks every cell it touches. */
    fill(xa, za, xb, zb, v) {
      const E = 1e-6, f = v === 0;
      const i0 = Math.max(0, f ? Math.ceil((xa - x0) / cell - E) : Math.floor((xa - x0) / cell + E)), i1 = Math.min(w, f ? Math.floor((xb - x0) / cell + E) : Math.ceil((xb - x0) / cell - E));
      const j0 = Math.max(0, f ? Math.ceil((za - z0) / cell - E) : Math.floor((za - z0) / cell + E)), j1 = Math.min(h, f ? Math.floor((zb - z0) / cell + E) : Math.ceil((zb - z0) / cell - E));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) data[j * w + i] = v;
    },
    at(x, z) { const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell); return (i < 0 || j < 0 || i >= w || j >= h) ? 5 : data[j * w + i]; },
  };
  return nav;
}

/** Builder context: a transform stack, named batches per zone, and the walk mask. Primitive calls take local coordinates. */
function makeKit(nav) {
  const batches = new Map(), stack = [new M4()], yaws = [0];
  const K = {
    zone: 'L', M: stack[0], yaw: 0, batches, nav,
    push(x = 0, y = 0, z = 0, ry = 0) { const m = K.M.clone().multiply(new M4().makeRotationY(ry).setPosition(x, y, z)); stack.push(m); yaws.push(K.yaw + ry); K.M = m; K.yaw += ry; },
    pop() { stack.pop(); yaws.pop(); K.M = stack[stack.length - 1]; K.yaw = yaws[yaws.length - 1]; },
    /** Run fn in a frame moved to (x, y, z) and turned by ry (local +Z then points along (sin ry, cos ry)). */
    at(x, y, z, ry, fn) { K.push(x, y, z, ry); try { fn(); } finally { K.pop(); } },
    b(name) { const key = K.zone + ':' + name; let b = batches.get(key); if (!b) batches.set(key, b = new Batch()); return b; },
    xf(x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) { _e.set(rx, ry, rz, 'YXZ'); return _m.compose(_a.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)).premultiply(K.M); },
    /** Box with its centre at (x, z) and its BASE at y. o: { ry, rx, rz, uv, ao } */
    box(name, x, y, z, sx, sy, sz, col, o) { K.b(name).add(G.box(), K.xf(x, y + sy / 2, z, sx, sy, sz, o?.ry || 0, o?.rx || 0, o?.rz || 0), col, o?.uv, o?.ao); },
    /** Upright cylinder, base at y. */
    cyl(name, x, y, z, r, h, col, seg = 10, o) { K.b(name).add(G.cyl(seg, !!o?.open), K.xf(x, y + h / 2, z, r * 2, h, r * 2, o?.ry || 0, o?.rx || 0, o?.rz || 0), col, o?.uv, o?.ao); },
    /** Cylinder between two points. */
    tube(name, ax, ay, az, bx, by, bz, r, col, seg = 5) { K.b(name).add(G.cyl(seg, true), tubeM(ax, ay, az, bx, by, bz, r).premultiply(K.M), col); },
    /** Upright rectangle centred at (x, y, z) whose front looks along (sin ry, cos ry). o: { rx, rz } */
    quad(name, x, y, z, w, h, ry, col = 0xffffff, uv = null, o) { K.b(name).add(G.plane(), K.xf(x, y, z, w, h, 1, ry, o?.rx || 0, o?.rz || 0), col, uv); },
    ball(name, x, y, z, sx, sy, sz, col, o) { K.b(name).add(G.ball(), K.xf(x, y, z, sx, sy, sz), col, null, o?.ao); },
    quad4(name, a, b, c, d, col, uv) { const t = p => { _a.set(p[0], p[1], p[2]).applyMatrix4(K.M); return [_a.x, _a.y, _a.z]; }; K.b(name).quad4(t(a), t(b), t(c), t(d), col, uv); },
    /** Local floor point to world [x, z]. */
    pt(x, z) { _a.set(x, 0, z).applyMatrix4(K.M); return [_a.x, _a.z]; },
    block(x0, z0, x1, z1) { const p = K.pt(x0, z0), q = K.pt(x1, z1); nav.fill(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), 5); },
    open(x0, z0, x1, z1) { const p = K.pt(x0, z0), q = K.pt(x1, z1); nav.fill(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), 0); },
  };
  return K;
}
function tubeM(ax, ay, az, bx, by, bz, r) {
  _a.set(ax, ay, az); _b.set(bx, by, bz); const len = _a.distanceTo(_b);
  _d.subVectors(_b, _a).normalize(); _q.setFromUnitVectors(UP, _d);
  return _m.compose(_a.add(_b).multiplyScalar(0.5), _q, _s.set(r * 2, len, r * 2));
}
const normAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

/** Underside of an arched roof between x0 and x1 (height yFn(x)) for z0..z1; faces down. */
function roofStrip(b, x0, x1, yFn, z0, z1, seg, tile) {
  const base = b.n;
  for (let i = 0; i <= seg; i++) {
    const x = x0 + (x1 - x0) * i / seg, y = yFn(x), dy = (yFn(x + 0.05) - yFn(x - 0.05)) / 0.1, il = 1 / Math.hypot(dy, 1);
    for (const z of [z0, z1]) { b.p.push(x, y, z); b.nr.push(dy * il, -il, 0); b.c.push(1, 1, 1); b.u.push(z / tile, x / tile); }
  }
  for (let i = 0; i < seg; i++) { const a = base + i * 2; b.i.push(a, a + 3, a + 1, a, a + 2, a + 3); }
  b.n += (seg + 1) * 2;
}

/** One arched three-chord truss (two top chords under the roof, one bottom chord, zigzag lacing) spanning x0..x1 at z = 0. */
function trussGeometry(x0, x1, yFn, panels, depthMax, halfW) {
  const b = new Batch(), W = COL.white;
  const tx = i => x0 + (x1 - x0) * i / panels, top = x => yFn(x) - 0.16;
  const bot = x => { const t = (x - x0) / (x1 - x0); return yFn(x) - 0.4 - depthMax * 4 * t * (1 - t); };
  const tube = (ax, ay, az, bx, by, bz, r, seg) => b.add(G.cyl(seg, true), tubeM(ax, ay, az, bx, by, bz, r), W);
  for (let i = 0; i < panels; i++) {
    const xa = tx(i), xb = tx(i + 1), xm = (xa + xb) / 2;
    for (const s of [-1, 1]) {
      tube(xa, top(xa), s * halfW, xb, top(xb), s * halfW, 0.085, 4);
      tube(xa, top(xa), s * halfW, xm, bot(xm), 0, 0.05, 3); tube(xm, bot(xm), 0, xb, top(xb), s * halfW, 0.05, 3);
    }
    tube(xa, top(xa), -halfW, xa, top(xa), halfW, 0.05, 3);
    const xp = i === 0 ? x0 : (tx(i - 1) + xa) / 2, yp = i === 0 ? top(x0) - 0.2 : bot(xp);
    tube(xp, yp, 0, xm, bot(xm), 0, 0.11, 6);
    if (i === panels - 1) tube(xm, bot(xm), 0, x1, top(x1) - 0.2, 0, 0.11, 6);
  }
  tube(x1, top(x1), -halfW, x1, top(x1), halfW, 0.05, 3);
  return { geo: b.geometry(), bot, top };
}

// ====================================================================== canvases and textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function ctex(c, o = {}) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = o.aniso ?? 4;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function speckle(g, x, y, w, h, n, r, cols, a0, a1, s0 = 0.6, s1 = 1.7) {
  for (let i = 0; i < n; i++) { g.globalAlpha = a0 + r() * (a1 - a0); g.fillStyle = cols[(r() * cols.length) | 0]; const s = s0 + r() * (s1 - s0); g.fillRect(x + r() * w, y + r() * h, s, s); }
  g.globalAlpha = 1;
}
/** Polished light-grey stone, one tile = 6.5 m x 6.5 m: slabs 1.3 x 0.65 m, a wide dark band along the left/right edge
 *  (runs east-west in the hall) and a narrow one along the top/bottom edge. */
function texFloor() {
  const S = 1024, c = canvas(S, S), g = c.getContext('2d'), r = rng(11), n = 10, sw = S / n;
  g.fillStyle = '#c3c5c6'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < n; j++) for (let i = 0; i < n / 2; i++) { const t = Math.round((r() - 0.5) * 13); g.fillStyle = `rgb(${195 + t},${197 + t},${198 + t})`; g.fillRect(i * sw * 2, j * sw, sw * 2, sw); }
  speckle(g, 0, 0, S, S, 30000, r, ['#8b8e92', '#e9eaeb', '#a7aaad', '#6d7175', '#d8d6d2'], 0.05, 0.17);
  g.strokeStyle = 'rgba(86,90,94,0.45)'; g.lineWidth = 1.2; g.beginPath();
  for (let k = 0; k <= n; k++) { g.moveTo(0, k * sw); g.lineTo(S, k * sw); }
  for (let k = 0; k <= n / 2; k++) { g.moveTo(k * sw * 2, 0); g.lineTo(k * sw * 2, S); }
  g.stroke();
  const band = (x, y, w, h) => { g.fillStyle = '#484b50'; g.fillRect(x, y, w, h); speckle(g, x, y, w, h, w * h / 26, r, ['#2f3236', '#6b6f74', '#585c61', '#8a8d91'], 0.12, 0.4); };
  band(0, 0, S, 16); band(0, S - 16, S, 16);          // narrow cross band (0.2 m)
  band(0, 0, 36, S); band(S - 36, 0, 36, S);          // main band (0.46 m)
  g.strokeStyle = 'rgba(20,22,24,0.5)'; g.lineWidth = 1; g.strokeRect(36.5, 16.5, S - 73, S - 33);
  return ctex(c, { repeat: true, aniso: 8 });
}
function texWood() {
  const S = 512, c = canvas(S, S), g = c.getContext('2d'), r = rng(23);
  g.fillStyle = '#b08250'; g.fillRect(0, 0, S, S);
  for (let j = 0; j < 8; j++) { const t = (r() - 0.5) * 26; g.fillStyle = `rgb(${176 + t},${130 + t * 0.8},${80 + t * 0.6})`; g.fillRect(0, j * 64, S, 64); }
  for (let i = 0; i < 900; i++) { const y = r() * S, x = r() * S, l = 40 + r() * 200; g.strokeStyle = r() < 0.5 ? `rgba(92,60,30,${0.05 + r() * 0.14})` : `rgba(226,186,130,${0.04 + r() * 0.1})`; g.lineWidth = 0.6 + r() * 1.4; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + l * 0.3, y + (r() - 0.5) * 3, x + l * 0.7, y + (r() - 0.5) * 3, x + l, y + (r() - 0.5) * 2); g.stroke(); }
  g.fillStyle = 'rgba(46,28,12,0.55)'; for (let j = 0; j < 8; j++) g.fillRect(0, j * 64, S, 2);
  g.fillStyle = 'rgba(255,230,190,0.18)'; for (let j = 0; j < 8; j++) g.fillRect(0, j * 64 + 2, S, 1.5);
  return ctex(c, { repeat: true });
}
function texRoof() {
  const S = 256, c = canvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#e9ebec'; g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(120,126,132,0.16)'; for (let y = 6; y < S; y += 8) for (let x = 6; x < S; x += 8) g.fillRect(x, y, 2, 2);
  g.fillStyle = '#c3c8cc'; g.fillRect(0, 0, S, 3); g.fillRect(0, 0, 3, S); g.fillStyle = '#f7f8f8'; g.fillRect(3, 3, S - 3, 1.5); g.fillRect(3, 3, 1.5, S - 3);
  return ctex(c, { repeat: true });
}
function texConcrete() {
  const S = 512, c = canvas(S, S), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = '#a7a6a0'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) { g.globalAlpha = 0.03 + r() * 0.05; g.fillStyle = r() < 0.5 ? '#77766f' : '#c6c5be'; const s = 20 + r() * 90; g.beginPath(); g.ellipse(r() * S, r() * S, s, s * (0.3 + r() * 0.5), r() * 3, 0, 7); g.fill(); }
  g.globalAlpha = 1; speckle(g, 0, 0, S, S, 9000, r, ['#84837d', '#c9c8c2', '#6f6e69'], 0.06, 0.2);
  g.fillStyle = 'rgba(52,52,50,0.75)'; g.fillRect(0, 0, S, 3); g.fillRect(0, 0, 3, S);
  return ctex(c, { repeat: true, aniso: 8 });
}
function texBelt() {
  const c = canvas(64, 256), g = c.getContext('2d');
  g.fillStyle = '#1b1c1e'; g.fillRect(0, 0, 64, 256);
  for (let y = 0; y < 256; y += 32) { g.fillStyle = '#2c2e31'; g.fillRect(0, y, 64, 3); g.fillStyle = '#111213'; g.fillRect(0, y + 3, 64, 2); }
  return ctex(c, { repeat: true });
}

// ---------------------------------------------------------------- pictograms (drawn in a 160 x 160 box)
const cP = (g, pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill(); };
const cR = (g, x, y, w, h, r = 0) => { g.beginPath(); if (r && g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); };
const cO = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
const cL = (g, pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); };
const ICON = {
  up: g => cP(g, [[80, 22], [132, 78], [101, 78], [101, 138], [59, 138], [59, 78], [28, 78]]),
  plane: g => { g.translate(80, 82); g.rotate(-PI / 4); cR(g, -9, -58, 18, 114, 9); cP(g, [[0, -24], [62, 16], [62, 30], [0, 12], [-62, 30], [-62, 16]]); cP(g, [[0, 30], [25, 50], [25, 59], [0, 51], [-25, 59], [-25, 50]]); },
  passport: (g, bg) => { cR(g, 40, 24, 80, 112, 9); g.fillStyle = bg; cO(g, 80, 68, 23); cR(g, 58, 104, 44, 7, 2); cR(g, 65, 118, 30, 6, 2); g.fillStyle = g.strokeStyle; g.lineWidth = 4; g.beginPath(); g.arc(80, 68, 15, 0, TAU); g.stroke(); cL(g, [[65, 68], [95, 68]]); g.beginPath(); g.ellipse(80, 68, 7, 15, 0, 0, TAU); g.stroke(); },
  security: g => { g.lineWidth = 11; cL(g, [[40, 138], [40, 28], [120, 28], [120, 138]]); cO(g, 80, 56, 12); cR(g, 68, 72, 24, 36, 7); cR(g, 68, 104, 10, 34, 4); cR(g, 82, 104, 10, 34, 4); },
  wc: g => { cO(g, 50, 38, 12); cR(g, 37, 54, 26, 46, 6); cR(g, 39, 96, 10, 40, 3); cR(g, 51, 96, 10, 40, 3); cO(g, 110, 38, 12); cP(g, [[110, 52], [133, 104], [87, 104]]); cR(g, 100, 102, 8, 34, 3); cR(g, 112, 102, 8, 34, 3); cR(g, 78.5, 28, 3, 108); },
  cafe: g => { cR(g, 40, 70, 66, 46, 10); g.lineWidth = 9; g.beginPath(); g.arc(108, 90, 14, -1.3, 1.3); g.stroke(); cR(g, 30, 122, 92, 9, 4); g.lineWidth = 6; cL(g, [[58, 58], [53, 47], [60, 36]]); cL(g, [[76, 58], [71, 47], [78, 36]]); cL(g, [[94, 58], [89, 47], [96, 36]]); },
  ticket: (g, bg) => { g.save(); g.translate(80, 80); g.rotate(-0.28); cR(g, -54, -30, 108, 60, 8); g.fillStyle = bg; cO(g, -54, 0, 10); cO(g, 54, 0, 10); for (let y = -24; y < 26; y += 11) cR(g, 20, y, 3, 6); g.restore(); },
  bag: g => { cR(g, 40, 62, 80, 74, 7); g.lineWidth = 9; g.beginPath(); g.arc(80, 62, 22, PI, TAU); g.stroke(); },
  charge: (g, bg) => { cR(g, 30, 54, 90, 54, 9); cR(g, 120, 69, 11, 24, 3); g.fillStyle = bg; cP(g, [[82, 60], [60, 84], [76, 84], [68, 102], [92, 78], [76, 78]]); },
  gate: g => { g.lineWidth = 11; cL(g, [[46, 138], [46, 28], [114, 28], [114, 138]]); cP(g, [[62, 74], [84, 74], [84, 60], [106, 84], [84, 108], [84, 94], [62, 94]]); },
  info: (g, bg) => { cO(g, 80, 80, 56); g.fillStyle = bg; cO(g, 80, 50, 10); cR(g, 71, 68, 18, 50, 4); },
  exit: g => { cR(g, 30, 28, 44, 108, 4); cP(g, [[84, 70], [108, 70], [108, 54], [138, 82], [108, 110], [108, 94], [84, 94]]); },
  suitcase: (g, bg) => { cR(g, 38, 56, 84, 74, 9); g.lineWidth = 9; cL(g, [[64, 54], [64, 38], [96, 38], [96, 54]]); g.fillStyle = bg; cR(g, 56, 56, 6, 74); cR(g, 98, 56, 6, 74); },
  food: g => { cR(g, 50, 28, 6, 40, 3); cR(g, 60, 28, 6, 40, 3); cR(g, 70, 28, 6, 40, 3); cR(g, 50, 60, 26, 12, 5); cR(g, 59, 66, 8, 70, 4); g.beginPath(); g.ellipse(106, 58, 11, 30, 0, 0, TAU); g.fill(); cR(g, 102, 80, 8, 56, 4); },
  bus: (g, bg) => { cR(g, 32, 36, 96, 82, 12); cO(g, 56, 122, 11); cO(g, 104, 122, 11); g.fillStyle = bg; cR(g, 42, 48, 76, 30, 5); cO(g, 48, 100, 5); cO(g, 112, 100, 5); },
  train: (g, bg) => { cR(g, 42, 24, 76, 96, 16); g.lineWidth = 8; cL(g, [[50, 140], [62, 120]]); cL(g, [[110, 140], [98, 120]]); g.fillStyle = bg; cR(g, 52, 38, 56, 34, 6); cO(g, 60, 98, 7); cO(g, 100, 98, 7); },
  taxi: (g, bg) => { cR(g, 26, 78, 108, 36, 9); cP(g, [[46, 80], [58, 54], [102, 54], [114, 80]]); cO(g, 54, 116, 11); cO(g, 106, 116, 11); cR(g, 68, 38, 24, 12, 3); g.fillStyle = bg; cP(g, [[58, 78], [65, 62], [78, 62], [78, 78]]); cP(g, [[84, 78], [84, 62], [95, 62], [102, 78]]); },
  claim: (g, bg) => { cR(g, 46, 38, 68, 62, 8); g.lineWidth = 8; cL(g, [[66, 36], [66, 24], [94, 24], [94, 36]]); cR(g, 22, 112, 116, 10, 5); cO(g, 40, 132, 7); cO(g, 80, 132, 7); cO(g, 120, 132, 7); g.fillStyle = bg; cR(g, 60, 38, 5, 62); cR(g, 95, 38, 5, 62); },
  metro: (g, bg) => { cO(g, 80, 80, 58); g.fillStyle = bg; g.font = `bold 78px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('M', 80, 84); },
};
function drawIcon(g, name, x, y, s, bg, fg) {
  g.save(); g.translate(x, y); g.scale(s / 160, s / 160);
  g.fillStyle = bg; g.fillRect(-3, -3, 166, 166);
  g.fillStyle = fg; g.strokeStyle = fg; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
  (ICON[name] || ICON.info)(g, bg);
  g.restore();
}

/** Shelf-packed pages of sign cells. cell(key, w, h, draw) -> { page, uv, a } (a = width / height). */
class Atlas {
  constructor(bg = '#0c0d10', size = 1024) { this.S = size; this.bg = bg; this.pages = []; this.cache = new Map(); }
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
    const g = p.g; g.save(); g.beginPath(); g.rect(x - 2, y - 2, W, H); g.clip(); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; draw(g, x, y, w, h); g.restore();
    const cell = { page: p.i, uv: [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S], w, h, a: w / h };
    if (key) this.cache.set(key, cell);
    return cell;
  }
}
const _mc = (() => { let g = null; return () => g || (g = canvas(8, 8).getContext('2d')); })();
function textW(txt, px, weight = 'bold') { const g = _mc(); g.font = `${weight} ${px}px ${FONT}`; return g.measureText(txt).width; }
/** Text squeezed horizontally when it is wider than maxW. align: 'left' | 'center' | 'right'. */
function fitText(g, txt, x, y, maxW, px, color, weight = 'bold', align = 'left') {
  g.font = `${weight} ${px}px ${FONT}`; const mw = g.measureText(txt).width, sc = Math.min(1, maxW / Math.max(1, mw));
  g.save(); g.translate(x, y); g.scale(sc, 1); g.fillStyle = color; g.textAlign = align; g.fillText(txt, 0, 0); g.restore();
  return Math.min(mw, maxW);
}
/** Two-line sign text: local language on top, second language below (cap height of both lines >= 64 px). */
function textCell(atlas, tr, en, st = SIGN) {
  return atlas.cell('t|' + tr + '|' + en + '|' + st.bg, Math.min(1016, Math.max(textW(tr, en ? 94 : 124), en ? textW(en, 90) : 0) + 10), 256, (g, x, y, w, h) => {
    g.fillStyle = st.bg; g.fillRect(x - 2, y - 2, w + 4, h + 4);
    if (en) { fitText(g, tr, x + 4, y + 110, w - 8, 94, st.tr); fitText(g, en, x + 4, y + 226, w - 8, 90, st.en); }
    else fitText(g, tr, x + 4, y + 172, w - 8, 124, st.tr);
  });
}
function iconCell(atlas, name, st = SIGN) { return atlas.cell('i|' + name + '|' + st.box, 160, 160, (g, x, y) => drawIcon(g, name, x, y, 160, st.box, st.fg)); }
/** A shop name on a coloured band. */
function nameCell(atlas, text, bg, fg, w = 448, h = 100) {
  return atlas.cell('n|' + text + bg, w, h, (g, x, y) => { g.fillStyle = bg; g.fillRect(x - 2, y - 2, w + 4, h + 4); fitText(g, text, x + w / 2, y + h * 0.72, w - 28, h * 0.62, fg, 'bold', 'center'); });
}

// ---------------------------------------------------------------- lit shop interiors (one 1024 texture, 512 x 256 cells)
const SHOP_CELLS = ['perfume', 'sweets', 'souvenir', 'cafe', 'market', 'books', 'kitchen', 'pharmacy'];
const SHOP_STYLE = {
  perfume: { wall: ['#2a2622', '#3d362f'], shelf: '#f6efe2', glow: 'rgba(255,236,200,0.5)', rows: 4, pal: ['#f3d9a4', '#e8b7c8', '#b9d4ea', '#f0e6d0', '#d9a441', '#c9b6e4', '#ffffff', '#e4c07a'], item: 'bottle' },
  sweets: { wall: ['#5b2d1c', '#7c3e22'], shelf: '#f3e2c4', glow: 'rgba(255,220,170,0.38)', rows: 4, pal: ['#b3202a', '#d9a441', '#6b3a1e', '#7a2a6a', '#e8c98a', '#2f6b4a', '#c8552a'], item: 'box' },
  souvenir: { wall: ['#d8cfbb', '#ece5d6'], shelf: '#8a6a45', glow: 'rgba(255,255,255,0.22)', rows: 4, pal: ['#1f66c1', '#e23b2e', '#f2c230', '#1c9c8c', '#ffffff', '#7a3fa0', '#e8742a'], item: 'round' },
  cafe: { wall: ['#243b38', '#2f4f4a'] },
  market: { wall: ['#dfe4e6', '#f1f4f5'], shelf: '#b9c0c5', rows: 5, pal: ['#e23b2e', '#f2c230', '#2e9e5b', '#1f66c1', '#f08a2a', '#ffffff', '#7ac1e8'], item: 'can' },
  books: { wall: ['#3b2f25', '#4d3c2d'], shelf: '#c9a877', rows: 5, pal: ['#a83232', '#2d5d8a', '#e3d7b8', '#356b45', '#d99a2b', '#5b3b6e', '#f2f2f2', '#222'], item: 'book' },
  kitchen: { wall: ['#cfc8bb', '#efeae0'] },
  pharmacy: { wall: ['#e6eded', '#f6f9f9'], shelf: '#cfd8d8', rows: 5, pal: ['#ffffff', '#3aa66a', '#8fd0b0', '#2f7fbf', '#e9f2f2', '#f0b3b3'], item: 'box' },
};
function paintShop(g, x, y, w, h, kind, r) {
  const st = SHOP_STYLE[kind];
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, st.wall[1]); gr.addColorStop(1, st.wall[0]); g.fillStyle = gr; g.fillRect(x, y, w, h);
  if (!st.rows) {                     // serving wall: menu boards above a back counter with machines, cups and jars
    const n = kind === 'cafe' ? 3 : 4, bw = (w - 40) / n;
    for (let i = 0; i < n; i++) {
      const bx = x + 20 + i * bw + 5, by = y + 16; g.fillStyle = kind === 'cafe' ? '#15171a' : '#1d1410'; g.fillRect(bx, by, bw - 10, 96);
      g.fillStyle = kind === 'cafe' ? '#f2c230' : '#ff8a3c'; g.fillRect(bx + 8, by + 8, bw * 0.45, 9);
      for (let l = 0; l < 6; l++) { g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(bx + 8, by + 27 + l * 11, bw * (0.3 + r() * 0.3), 4); g.fillStyle = '#f2c230'; g.fillRect(bx + bw - 36, by + 27 + l * 11, 14, 4); }
    }
    g.fillStyle = kind === 'cafe' ? '#6e4a2c' : '#9aa0a5'; g.fillRect(x, y + 176, w, 80); g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x, y + 176, w, 4);
    let px = x + 14;
    while (px < x + w - 60) {
      const t = r();
      if (t < 0.3) { g.fillStyle = '#c9ccd0'; g.fillRect(px, y + 126, 46, 50); g.fillStyle = '#2a2c30'; g.fillRect(px + 6, y + 134, 34, 14); g.fillStyle = '#e23b2e'; g.fillRect(px + 34, y + 154, 5, 5); px += 58; }
      else if (t < 0.7) { for (let q = 0; q < 4; q++) { g.fillStyle = '#f4f1ea'; g.fillRect(px + q * 11, y + 160, 9, 16); } px += 54; }
      else { g.fillStyle = ['#c98a3c', '#8a4a2a', '#e8d9b0'][(r() * 3) | 0]; g.fillRect(px, y + 146, 18, 30); g.fillStyle = '#ddd'; g.fillRect(px - 1, y + 142, 20, 5); px += 30; }
    }
    const hg = g.createLinearGradient(0, y + 112, 0, y + 176); hg.addColorStop(0, 'rgba(255,220,160,0)'); hg.addColorStop(1, 'rgba(255,220,160,0.3)'); g.fillStyle = hg; g.fillRect(x, y + 112, w, 64);
    return;
  }
  const rows = st.rows, top = 30, rh = (h - top - 26) / rows;
  for (let j = 0; j < rows; j++) {
    const by = y + top + (j + 1) * rh;
    if (st.glow) { const gg = g.createLinearGradient(0, by - rh, 0, by); gg.addColorStop(0, 'rgba(0,0,0,0)'); gg.addColorStop(1, st.glow); g.fillStyle = gg; g.fillRect(x, by - rh, w, rh); }
    let px = x + 6 + r() * 8;
    while (px < x + w - 16) {
      const col = st.pal[(r() * st.pal.length) | 0]; let iw, ih;
      if (st.item === 'bottle') { iw = 9 + r() * 9; ih = rh * (0.4 + r() * 0.4); g.fillStyle = col; g.fillRect(px, by - ih, iw, ih); g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(px + 1.5, by - ih + 2, 2, ih - 4); g.fillStyle = '#2a2a2a'; g.fillRect(px + iw * 0.3, by - ih - 5, iw * 0.4, 5); }
      else if (st.item === 'book') { iw = 5 + r() * 8; ih = rh * (0.62 + r() * 0.3); g.fillStyle = col; g.fillRect(px, by - ih, iw, ih); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(px + 1, by - ih * 0.8, iw - 2, 2); }
      else if (st.item === 'round') { iw = 12 + r() * 12; ih = iw; const cx = px + iw / 2, cy = by - ih / 2 - 1; g.fillStyle = col; cO(g, cx, cy, iw / 2); g.fillStyle = 'rgba(255,255,255,0.75)'; cO(g, cx, cy, iw / 4.5); g.fillStyle = '#18324f'; cO(g, cx, cy, iw / 9); }
      else if (st.item === 'can') { const cw = 8 + r() * 5, nrep = 2 + ((r() * 4) | 0); ih = rh * (0.45 + r() * 0.3); for (let q = 0; q < nrep; q++) { g.fillStyle = col; g.fillRect(px + q * (cw + 1), by - ih, cw, ih); g.fillStyle = 'rgba(255,255,255,0.4)'; g.fillRect(px + q * (cw + 1) + 1, by - ih * 0.7, cw - 2, ih * 0.22); } iw = nrep * (cw + 1); }
      else { iw = 16 + r() * 26; ih = rh * (0.35 + r() * 0.5); g.fillStyle = col; g.fillRect(px, by - ih, iw, ih); g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(px + 2, by - ih + 2, iw - 4, 3); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(px, by - 3, iw, 3); }
      px += iw + 2 + r() * 5;
    }
    g.fillStyle = st.shelf; g.fillRect(x, by, w, 4); g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, by + 4, w, 3);
  }
  const hg = g.createLinearGradient(0, y, 0, y + 30); hg.addColorStop(0, 'rgba(255,255,255,0.9)'); hg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = hg; g.fillRect(x, y, w, 30);
  if (kind === 'pharmacy') { g.fillStyle = '#1fa85a'; g.fillRect(x + w / 2 - 9, y + 6, 18, 54); g.fillRect(x + w / 2 - 27, y + 24, 54, 18); }
}
function texShops() {
  const c = canvas(1024, 1024), g = c.getContext('2d'), r = rng(77);
  SHOP_CELLS.forEach((kind, k) => { const x = (k % 2) * 512, y = (k >> 1) * 256; g.save(); g.beginPath(); g.rect(x, y, 512, 256); g.clip(); paintShop(g, x, y, 512, 256, kind, r); g.restore(); });
  return ctex(c);
}
const shopUV = kind => { const k = Math.max(0, SHOP_CELLS.indexOf(kind)), x = (k % 2) * 512, y = (k >> 1) * 256, e = 3; return [(x + e) / 1024, 1 - (y + 256 - e) / 1024, (x + 512 - e) / 1024, 1 - (y + e) / 1024]; };

// ---------------------------------------------------------------- dynamic displays
const statusColor = s => (/KAPAN|İPTAL|RÖTAR|GECİK|CLOSED/.test(s) ? '#ff5d55' : /SON|LAST/.test(s) ? '#ff9d3c' : /BİNİŞ|BOARD/.test(s) ? '#ffd200' : /CHECK|ZAMAN|TIME/.test(s) ? '#86e29a' : '#ffffff');
/** Departures board, 1024 x 448: header, column heads, seven rows. rows: [{ time, dest, flight, counter, gate, status }] */
function drawBoard(g, rows, clock) {
  const W = 1024, H = 448;
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = '#06080b'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#0b5cad'; g.fillRect(0, 0, W, 60);
  g.save(); g.translate(12, 6); g.scale(0.3, 0.3); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; ICON.plane(g); g.restore();
  g.font = `bold 40px ${FONT}`; g.fillStyle = '#fff'; g.fillText('GİDEN YOLCU', 70, 44); const w1 = g.measureText('GİDEN YOLCU').width;
  g.fillStyle = '#ffd200'; g.fillText('DEPARTURES', 70 + w1 + 20, 44);
  g.fillStyle = '#fff'; g.textAlign = 'right'; g.fillText(clock || '', W - 16, 44); g.textAlign = 'left';
  const X = { time: 16, dest: 132, flight: 388, counter: 548, gate: 668, status: 752 };
  g.font = `bold 17px ${FONT}`;
  const head = (x, tr, en, mw) => { const w1 = g.measureText(tr + ' ').width, sc = Math.min(1, mw / (w1 + g.measureText(en).width)); g.save(); g.translate(x, 84); g.scale(sc, 1); g.fillStyle = '#c9d2dc'; g.fillText(tr, 0, 0); g.fillStyle = '#d9b400'; g.fillText(en, w1, 0); g.restore(); };
  head(X.time, 'SAAT', 'Time', 106); head(X.dest, 'VARIŞ', 'Destination', 240); head(X.flight, 'UÇUŞ', 'Flight', 150); head(X.counter, 'KONTUAR', 'Desk', 110); head(X.gate, 'KAPI', 'Gate', 76); head(X.status, 'DURUM', 'Remarks', 260);
  const top = 94, rh = 50;
  for (let i = 0; i < 7; i++) {
    const y = top + i * rh, r = rows[i];
    g.fillStyle = i % 2 ? '#0b0e13' : '#12161d'; g.fillRect(0, y, W, rh - 2);
    if (!r) continue;
    const by = y + 37;
    fitText(g, String(r.time ?? ''), X.time, by, 108, 38, '#ffffff');
    fitText(g, String(r.dest ?? ''), X.dest, by, 246, 38, '#ffd200');
    fitText(g, String(r.flight ?? ''), X.flight, by, 150, 36, '#ffffff');
    fitText(g, String(r.counter ?? ''), X.counter, by, 110, 34, '#ffffff');
    fitText(g, String(r.gate ?? ''), X.gate, by, 74, 38, '#ffffff');
    fitText(g, String(r.status ?? ''), X.status, by, 262, 31, statusColor(String(r.status ?? '')));
  }
}
/** One check-in counter screen, 512 x 170. info: { flight, dest, time } or null (closed). */
function drawCounter(g, x, y, code, text, info) {
  g.save(); g.beginPath(); g.rect(x, y, 512, 170); g.clip(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = '#05070a'; g.fillRect(x, y, 512, 170);
  if (!text && !info) { fitText(g, 'KAPALI', x + 256, y + 84, 440, 62, '#6f7780', 'bold', 'center'); fitText(g, 'CLOSED', x + 256, y + 140, 440, 44, '#7d6a16', 'bold', 'center'); g.restore(); return; }
  g.fillStyle = '#d22630'; g.fillRect(x, y, 118, 170); fitText(g, code, x + 59, y + 110, 100, 76, '#fff', 'bold', 'center');
  let l1 = text, l2 = 'Check-in';
  if (info && info.dest) { l1 = info.dest; l2 = [info.flight, info.time].filter(Boolean).join('   '); }
  else if (text && text.includes('\n')) [l1, l2] = text.split('\n');
  fitText(g, String(l1), x + 134, y + 76, 366, 62, '#ffd200');
  fitText(g, String(l2), x + 134, y + 142, 366, 46, '#ffffff');
  g.restore();
}
/** One gate screen, 512 x 170. info: { flight, dest, time, boarding } */
function drawGate(g, x, y, gate, text, info) {
  g.save(); g.beginPath(); g.rect(x, y, 512, 170); g.clip(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = '#05070a'; g.fillRect(x, y, 512, 170);
  g.fillStyle = '#0b5cad'; g.fillRect(x, y, 150, 170);
  fitText(g, 'KAPI', x + 12, y + 34, 70, 24, '#fff'); fitText(g, 'GATE', x + 84, y + 34, 60, 24, '#ffd200');
  fitText(g, String(gate), x + 75, y + 132, 138, 88, '#fff', 'bold', 'center');
  let l1 = text || '', l2 = '';
  if (info && info.dest) { l1 = info.dest; l2 = [info.flight, info.time].filter(Boolean).join('   '); }
  else if (l1.includes('\n')) [l1, l2] = l1.split('\n');
  if (!l1) { fitText(g, 'Lütfen bekleyiniz', x + 164, y + 76, 336, 40, '#aeb6bf'); fitText(g, 'Please wait', x + 164, y + 128, 336, 36, '#8a7618'); g.restore(); return; }
  fitText(g, String(l1), x + 164, y + 64, 336, 56, '#ffd200');
  fitText(g, String(l2), x + 164, y + 112, 336, 40, '#ffffff');
  const boarding = info ? info.boarding : /BİNİŞ/.test(text || '');
  fitText(g, boarding ? 'BİNİŞ · BOARDING' : 'Kapı kapalı · Gate closed', x + 164, y + 156, 336, 32, boarding ? '#86e29a' : '#7f8892');
  g.restore();
}

// ---------------------------------------------------------------- shared props
const ARROW_RZ = { up: 0, left: HALF, right: -HALF, down: PI, upleft: PI / 4, upright: -PI / 4 };
const ARROW_FLIP = { left: 'right', right: 'left', upleft: 'upright', upright: 'upleft' };
/** A sign panel of rows [arrow, icon, text, second text]; its front looks along +Z of the current frame turned by ry,
 *  its bottom edge is at y. o: { st (colours), back (false: one face only), rods (height the hangers rise to), rowH } */
function signBoard(K, atlas, x, y, z, ry, rows, o = {}) {
  const st = o.st || SIGN, rh = o.rowH || 0.92, box = rh * 0.78, th = rh * 0.83, pad = rh * 0.15, gap = rh * 0.1, D = 0.12;
  const cells = rows.map(r => textCell(atlas, r[2], r[3], st)), tw = Math.max(...cells.map(c => c.a * th));
  const hasArrow = rows.some(r => r[0]), hasIcon = rows.some(r => r[1]);
  const W = pad * 2 + (hasArrow ? box + gap : 0) + (hasIcon ? box + gap * 1.6 : 0) + tw, H = rows.length * rh;
  const ox = -(o.anchor || 0) * W / 2, bg = parseInt(st.bg.slice(1), 16);          // anchor -1 / +1: x is the reader's left / right edge
  K.at(x, y, z, ry, () => {
    K.box('matte', ox, 0, 0, W, H, D, bg);
    K.box('metal', ox, -0.03, 0, W + 0.06, 0.03, D + 0.04, COL.mull); K.box('metal', ox, H, 0, W + 0.06, 0.03, D + 0.04, COL.mull);
    for (const face of (o.back === false ? [1] : [1, -1])) {
      K.quad('glow', ox, H / 2, face * (D / 2 + 0.003), W, H, face > 0 ? 0 : PI, bg);
      rows.forEach((r, j) => {
      const cy = H - rh * (j + 0.5); let cx = -W / 2 + pad;
      const put = (cell, w, h, rz) => { K.quad('sign' + cell.page, ox + face * (cx + w / 2), cy, face * (D / 2 + 0.006), w, h, face > 0 ? 0 : PI, 0xffffff, cell.uv, rz ? { rz } : null); cx += w; };
      const a = r[0] && (face < 0 ? (ARROW_FLIP[r[0]] || r[0]) : r[0]);
      if (hasArrow) { if (a) put(iconCell(atlas, 'up', st), box, box, ARROW_RZ[a]); else cx += box; cx += gap; }
      if (hasIcon) { if (r[1]) put(iconCell(atlas, r[1], st), box, box, 0); else cx += box; cx += gap * 1.6; }
      put(cells[j], cells[j].a * th, th, 0);
      });
    }
    if (o.rods) for (const s of [-1, 1]) K.tube('metal', ox + s * (W / 2 - 0.45), H, 0, ox + s * (W / 2 - 0.45), o.rods - y, 0, 0.018, COL.steel, 4);
  });
  return W;
}
/** Text centred on a coloured box (counter numbers, island letters, logos). */
function boxCell(atlas, text, bg, fg, w = 160, h = 160, px = 0) {
  px = px || h * 0.7;
  return atlas.cell('b|' + text + bg + w + 'x' + h, w, h, (g, x, y) => { g.fillStyle = bg; g.fillRect(x - 2, y - 2, w + 4, h + 4); fitText(g, text, x + w / 2, y + h / 2 + px * 0.36, w - 14, px, fg, 'bold', 'center'); });
}
function kioskCell(atlas) {
  return atlas.cell('kioskui', 220, 180, (g, x, y) => {
    g.fillStyle = '#eef3f8'; g.fillRect(x - 2, y - 2, 224, 184); g.fillStyle = '#d22630'; g.fillRect(x, y, 220, 34);
    fitText(g, 'AK  Anka Hava Yolları', x + 8, y + 25, 204, 22, '#fff');
    const b = (bx, by, c, t) => { g.fillStyle = c; cR(g, x + bx, y + by, 96, 56, 8); fitText(g, t, x + bx + 48, y + by + 36, 84, 22, '#fff', 'bold', 'center'); };
    b(10, 46, '#0b5cad', 'Bilet'); b(114, 46, '#1a8a5a', 'Check-in'); b(10, 112, '#5a6470', 'Uçuşlar'); b(114, 112, '#5a6470', 'English');
  });
}
function post(K, x, z) {
  K.cyl('metal', x, 0, z, 0.17, 0.025, COL.steel, 6); K.cyl('metal', x, 0.02, z, 0.027, 0.92, COL.chrome, 5, { open: true }); K.box('metal', x, 0.92, z, 0.075, 0.07, 0.075, COL.dark);
}
/** Belt barrier from (x0, z0) to (x1, z1) on n spans; blocks the walk mask under it. */
function barrier(K, x0, z0, x1, z1, n = 1, col = COL.navy) {
  for (let i = 0; i <= n; i++) post(K, lerp(x0, x1, i / n), lerp(z0, z1, i / n));
  K.box('matte', (x0 + x1) / 2, 0.85, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0), 0.05, 0.012, col, { ry: Math.atan2(-(z1 - z0), x1 - x0) });
  K.block(Math.min(x0, x1) - 0.06, Math.min(z0, z1) - 0.06, Math.max(x0, x1) + 0.06, Math.max(z0, z1) + 0.06);
}
/** Metal beam seating: n seats along local x, facing local +z. onSeat(i, x, z) is called with local seat centres. */
function bench(K, x, z, ry, n, onSeat) {
  K.at(x, 0, z, ry, () => {
    const L = n * 0.58, M = 'metal';
    K.box(M, 0, 0.3, 0, L, 0.07, 0.1, COL.steel);
    for (const s of [-1, 1]) K.box(M, s * (L / 2 - 0.4), 0, 0, 0.07, 0.3, 0.56, COL.steel, { ao: 0.35 });
    for (let i = 0; i < n; i++) {
      const sx = (i - (n - 1) / 2) * 0.58;
      K.box(M, sx, 0.395, 0.03, 0.52, 0.035, 0.46, COL.seat, { rx: -0.06 });
      K.box(M, sx, 0.45, -0.235, 0.52, 0.45, 0.035, COL.seat, { rx: -0.2 });
      if (onSeat) onSeat(i, sx, 0.03);
    }
    for (const s of [-1, 1]) K.box(M, s * L / 2, 0.57, 0.02, 0.04, 0.03, 0.42, COL.dark);
    K.box('matte', L / 2 - 0.3, 0.2, 0, 0.12, 0.09, 0.13, COL.dark);          // socket box under the beam
    K.block(-L / 2 - 0.02, -0.32, L / 2 + 0.02, 0.3);
  });
}
function plant(K, x, z, s = 1) {
  K.box('matte', x, 0, z, 0.8 * s, 0.55 * s, 0.8 * s, COL.planter, { ao: 0.3 });
  const r = rng(Math.round(x * 31 + z * 17) + 99);
  for (let i = 0; i < 5; i++) K.ball('matte', x + (r() - 0.5) * 0.5 * s, (0.95 + r() * 0.9) * s, z + (r() - 0.5) * 0.5 * s, (0.6 + r() * 0.4) * s, (0.7 + r() * 0.5) * s, (0.6 + r() * 0.4) * s, r() < 0.5 ? COL.green : COL.green2, { ao: 0.4 });
  K.block(x - 0.45 * s, z - 0.45 * s, x + 0.45 * s, z + 0.45 * s);
}
function trolley(K, x, z, ry) {
  K.at(x, 0, z, ry, () => {
    const M = 'metal';
    K.box(M, 0, 0.16, 0.05, 0.52, 0.03, 0.8, COL.steel); K.box(M, 0, 0.19, -0.36, 0.5, 0.5, 0.03, COL.steel); K.box(M, 0, 0.6, -0.3, 0.46, 0.22, 0.25, COL.chrome);
    K.box('matte', 0, 0.98, -0.44, 0.56, 0.04, 0.04, COL.blue);
    for (const s of [-1, 1]) { K.box(M, s * 0.25, 0.19, -0.42, 0.03, 0.8, 0.03, COL.steel); K.cyl(M, s * 0.24, 0.05, -0.3, 0.07, 0.04, COL.dark, 6, { rz: HALF }); }
    K.cyl(M, 0, 0.04, 0.4, 0.06, 0.04, COL.dark, 6, { rz: HALF });
  });
}
function cafeTable(K, x, z) {
  K.cyl('metal', x, 0, z, 0.22, 0.03, COL.dark, 8); K.cyl('metal', x, 0.03, z, 0.035, 0.7, COL.dark, 5, { open: true });
  K.cyl('wood', x, 0.73, z, 0.36, 0.035, 0xffffff, 12, { uv: 1.2 });
  K.block(x - 0.3, z - 0.3, x + 0.3, z + 0.3);
}
/** Café chair at (x, z) whose sitter looks along (sin ry, cos ry). */
function cafeChair(K, x, z, ry) {
  K.at(x, 0, z, ry, () => {
    K.box('wood', 0, 0.43, 0, 0.4, 0.035, 0.4, 0xffffff, { uv: 1.2 }); K.box('wood', 0, 0.5, -0.19, 0.38, 0.36, 0.03, 0xffffff, { uv: 1.2, rx: -0.12 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.box('metal', sx * 0.17, 0, sz * 0.17, 0.03, 0.43, 0.03, COL.dark);
    K.block(-0.2, -0.2, 0.2, 0.2);
  });
}
/** A narrow-body airliner, nose towards +Z, wheels on y = -3.8 (the fuselage axis is y = 0). White with a red fin. */
function aircraftGeometry() {
  const b = new Batch(), W = 0xf4f5f6, GREY = 0xc5cad0, RED = COL.red, DARK = 0x18202a, I = new M4();
  const prof = [[18.8, 0.04, -0.36], [18.3, 0.62, -0.3], [17.4, 1.2, -0.15], [16.0, 1.7, -0.03], [14.2, 1.98, 0], [-6, 1.98, 0], [-10, 1.72, 0.22], [-14, 1.2, 0.62], [-17, 0.7, 0.98], [-18.8, 0.3, 1.2], [-19.3, 0.03, 1.26]];
  const SEG = 14, base = b.n;
  for (const [z, r, yo] of prof) for (let j = 0; j <= SEG; j++) {
    const a = j / SEG * TAU, cx = Math.cos(a), sy = Math.sin(a);
    b.p.push(cx * r, yo + sy * r, z); b.nr.push(cx, sy, 0); _c.set(sy < -0.6 ? GREY : W); b.c.push(_c.r, _c.g, _c.b); b.u.push(0, 0);
  }
  for (let ri = 0; ri < prof.length - 1; ri++) for (let j = 0; j < SEG; j++) { const a = base + ri * (SEG + 1) + j, c = a + SEG + 1; b.i.push(a, c, a + 1, a + 1, c, c + 1); }
  b.n += prof.length * (SEG + 1);
  const at = z => { let i = 0; while (i < prof.length - 2 && z < prof[i + 1][0]) i++; const p = prof[i], q = prof[i + 1], t = (z - p[0]) / (q[0] - p[0]); return [lerp(p[1], q[1], t), lerp(p[2], q[2], t)]; };
  const skin = (z, ang, off = 0.015) => { const [r, yo] = at(z); return [Math.cos(ang) * (r + off), yo + Math.sin(ang) * (r + off), z]; };
  for (const s of [-1, 1]) {
    const A = a => (s > 0 ? a : PI - a);
    for (let z = 13; z > -10; z -= 0.8) { const q = [skin(z + 0.13, A(0.14)), skin(z - 0.13, A(0.14)), skin(z - 0.13, A(0.32)), skin(z + 0.13, A(0.32))]; if (s > 0) b.quad4(q[0], q[1], q[2], q[3], DARK); else b.quad4(q[1], q[0], q[3], q[2], DARK); }
    const cw = [skin(17.5, A(0.42), 0.03), skin(16.5, A(0.3), 0.03), skin(16.5, A(0.82), 0.03), skin(17.3, A(0.95), 0.03)];
    if (s > 0) b.quad4(cw[0], cw[1], cw[2], cw[3], DARK); else b.quad4(cw[1], cw[0], cw[3], cw[2], DARK);
  }
  // a tapered slab between two four-point sections; faces are wound so that they look away from the slab's centre
  const slab = (ra, rb, col) => {
    const cen = [0, 0, 0]; for (const p of [...ra, ...rb]) for (let k = 0; k < 3; k++) cen[k] += p[k] / 8;
    const face = (p, q, r2, t) => {
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = t[0] - p[0], vy = t[1] - p[1], vz = t[2] - p[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const out = nx * ((p[0] + r2[0]) / 2 - cen[0]) + ny * ((p[1] + r2[1]) / 2 - cen[1]) + nz * ((p[2] + r2[2]) / 2 - cen[2]);
      if (out >= 0) b.quad4(p, q, r2, t, col); else b.quad4(q, p, t, r2, col);
    };
    for (let k = 0; k < 4; k++) face(ra[k], ra[(k + 1) % 4], rb[(k + 1) % 4], rb[k]);
    face(ra[0], ra[1], ra[2], ra[3]); face(rb[0], rb[1], rb[2], rb[3]);
  };
  for (const s of [-1, 1]) {
    slab([[s * 1.6, -0.8, 3.6], [s * 1.6, -0.86, -2.9], [s * 1.6, -1.32, -2.9], [s * 1.6, -1.36, 3.6]], [[s * 17, 0.44, -4.6], [s * 17, 0.42, -6.3], [s * 17, 0.27, -6.3], [s * 17, 0.27, -4.6]], W);
    slab([[s * 17, 0.44, -4.7], [s * 17, 0.42, -6.3], [s * 16.9, 0.3, -6.3], [s * 16.9, 0.3, -4.7]], [[s * 17.35, 2.3, -5.9], [s * 17.35, 2.3, -6.7], [s * 17.25, 2.3, -6.7], [s * 17.25, 2.3, -5.9]], RED);
    slab([[s * 0.5, 1.06, -15.2], [s * 0.5, 1.2, -18.4], [s * 0.5, 0.98, -18.4], [s * 0.5, 0.82, -15.2]], [[s * 6.2, 1.42, -18.2], [s * 6.2, 1.42, -19.6], [s * 6.2, 1.32, -19.6], [s * 6.2, 1.32, -18.2]], W);
    // engine, pylon, main gear
    b.add(G.cyl(12), I.compose(_a.set(s * 5.8, -2.05, 1.4), _q.setFromEuler(_e.set(HALF, 0, 0)), _s.set(2.2, 3.7, 2.2)), W);
    b.add(G.cyl(12), I.compose(_a.set(s * 5.8, -2.05, 3.27), _q.setFromEuler(_e.set(HALF, 0, 0)), _s.set(1.9, 0.06, 1.9)), DARK);
    b.add(G.cone(10), I.compose(_a.set(s * 5.8, -2.05, -1.0), _q.setFromEuler(_e.set(-HALF, 0, 0)), _s.set(1.3, 1.3, 1.3)), GREY);
    b.add(G.box(), I.compose(_a.set(s * 5.8, -1.05, 1.0), _q.identity(), _s.set(0.28, 0.5, 2.6)), W);
    b.add(G.box(), I.compose(_a.set(s * 3.8, -2.55, -1.2), _q.identity(), _s.set(0.24, 1.6, 0.24)), GREY);
    for (const o of [-0.34, 0.34]) b.add(G.cyl(8), I.compose(_a.set(s * 3.8 + o, -3.23, -1.2), _q.setFromEuler(_e.set(0, 0, HALF)), _s.set(1.14, 0.4, 1.14)), DARK);
  }
  slab([[0.2, 1.6, -11.5], [0.2, 1.9, -17.8], [-0.2, 1.9, -17.8], [-0.2, 1.6, -11.5]], [[0.07, 8.0, -16.6], [0.07, 8.0, -19.4], [-0.07, 8.0, -19.4], [-0.07, 8.0, -16.6]], RED);
  b.add(G.box(), I.compose(_a.set(0, -2.9, 13.6), _q.identity(), _s.set(0.18, 1.3, 0.18)), GREY);
  for (const o of [-0.22, 0.22]) b.add(G.cyl(8), I.compose(_a.set(o, -3.42, 13.6), _q.setFromEuler(_e.set(0, 0, HALF)), _s.set(0.76, 0.24, 0.76)), DARK);
  return b.geometry();
}

// ====================================================================== scene scaffolding (shared by both builders)
const TEX = { floor: texFloor, wood: texWood, roof: texRoof, conc: texConcrete, belt: texBelt, shops: texShops };
const std = o => new THREE.MeshStandardMaterial(o), unlit = o => new THREE.MeshBasicMaterial({ toneMapped: false, ...o });
const MAT = {
  matte: () => std({ vertexColors: true, roughness: 0.8 }),                                  // painted and plastic surfaces
  metal: () => std({ vertexColors: true, roughness: 0.36, metalness: 0.6 }),
  wood: S => std({ vertexColors: true, map: S.tex('wood'), roughness: 0.62 }),
  roof: S => std({ vertexColors: true, map: S.tex('roof'), color: 0xd4d7d9, roughness: 0.92, emissive: 0xffffff, emissiveIntensity: 0.16, shadowSide: THREE.DoubleSide }),
  conc: S => std({ vertexColors: true, map: S.tex('conc'), roughness: 0.95 }),
  glass: () => std({ color: 0xb4d3dc, roughness: 0.05, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
  belt: S => std({ map: S.tex('belt'), roughness: 0.8 }),
  glow: () => unlit({ vertexColors: true }),                                                  // self-lit colour (sign panels, lamps)
  shop: S => unlit({ vertexColors: true, map: S.tex('shops') }),
};
const NO_CAST = { glass: 1, conc: 1, belt: 1 };

/** Kit, lazily made textures and materials, zone groups and the lists of the scene contract. */
function makeScene(id, x0, z0, x1, z1, zoneNames, st = SIGN) {
  const nav = makeNav(x0, z0, x1, z1), K = makeKit(nav), group = new THREE.Group(), zones = {}, texs = {}, mats = {};
  group.name = id;
  for (const z of zoneNames) { zones[z] = new THREE.Group(); zones[z].name = id + ':' + z; group.add(zones[z]); }
  K.zone = zoneNames[0];
  const S = { id, nav, K, atlas: new Atlas(st.bg), st, group, zones, texs, mats, pois: [], seats: [], spawns: {}, people: [[], [], [], []], tick: [], api: {} };
  S.tex = n => texs[n] || (texs[n] = TEX[n]());
  S.mat = n => mats[n] || (mats[n] = n.startsWith('sign') ? unlit({ map: (texs[n] = ctex(S.atlas.pages[+n.slice(4)].c, { aniso: 8 })) }) : MAT[n](S));
  /** A canvas shown on meshes of batch `name` (departure board, counter screens). */
  S.screen = (name, w, h) => { const c = canvas(w, h), tex = ctex(c, { aniso: 8 }); texs[name] = tex; mats[name] = unlit({ map: tex }); return { c, g: c.getContext('2d'), tex }; };
  S.poi = (pid, t, n, x, z, r, data) => { const p = { id: pid, t, n, x, z, r }; if (data) p.data = data; S.pois.push(p); return p; };
  /** prio 0: staff at their posts, 1: the people of the first view, 2: walkers, 3: everyone else. */
  S.npc = (prio, role, zone, x, z, rot = 0, o) => { const s = { role, x, z, rot, zone, prio, ...o }; S.people[prio].push(s); return s; };
  S.seat = (x, z, rot, window = false, y = 0.45) => { S.seats.push({ id: 's' + S.seats.length, x, z, y, rot: normAngle(rot), window }); };
  S.inst = (zone, geo, mat, n, fn, o = {}) => {
    const im = new THREE.InstancedMesh(geo, typeof mat === 'string' ? S.mat(mat) : mat, n), m = new M4();
    for (let i = 0; i < n; i++) { m.identity(); fn(i, m); im.setMatrixAt(i, m); }
    im.castShadow = o.cast !== false; im.receiveShadow = o.receive !== false; im.frustumCulled = false; im.name = o.name || 'instances';
    zones[zone].add(im); return im;
  };
  return S;
}
/** Turn the batches into one mesh per zone and material. */
function assemble(S) {
  for (const [key, b] of S.K.batches) {
    if (!b.n) continue;
    const k = key.indexOf(':'), zone = key.slice(0, k), name = key.slice(k + 1), mat = S.mat(name), lit = !!mat.isMeshStandardMaterial;
    const mesh = new THREE.Mesh(b.geometry(), mat); mesh.name = key;
    mesh.castShadow = lit && !NO_CAST[name]; mesh.receiveShadow = lit && name !== 'glass';
    if (name === 'glass') mesh.renderOrder = 3;
    S.zones[zone].add(mesh);
  }
  S.K.batches.clear();
}
/** The object the engine receives. */
function sceneResult(S, extra) {
  const { nav } = S;
  return {
    id: S.id, kind: 'interior', group: S.group, outdoorLight: true, surface: 'stone',
    nav: { cell: nav.cell, ox: nav.ox, oz: nav.oz, w: nav.w, h: nav.h, data: nav.data },
    pois: S.pois, spawns: S.spawns, seats: S.seats, npcSpots: [].concat(...S.people),
    ...extra, ...S.api,
    update(dt = 0, t = 0, playerPos = null) { for (const f of S.tick) f(dt, t, playerPos); },
    dispose() {
      S.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
      for (const k in S.mats) S.mats[k].dispose();
      for (const k in S.texs) S.texs[k].dispose();
      S.group.removeFromParent(); S.tick.length = 0;
    },
  };
}
/** One dim fill light for the hours when the sky gives nothing; the ceiling glows a little more then. setNight(0..1 | null)
 *  overrides the automatic value, which is read from the engine's sun (the moon is a weak directional light, 0.25;
 *  the sun by day is 1..3). */
function nightLight(S, zone) {
  const fill = new THREE.HemisphereLight(0xfff3e0, 0x8f8a80, 0); fill.name = 'fill'; S.zones[zone].add(fill);
  let set = null, nf = -1, sunL = null;
  S.api.setNight = f => { set = f == null ? null : clamp(+f, 0, 1); };
  S.tick.push(() => {
    const sc = S.group.parent;
    if (sc && (!sunL || sunL.parent !== sc)) sunL = sc.children.find(o => o.isDirectionalLight) || null;
    const f = set ?? (sunL ? 1 - clamp((sunL.intensity - 0.3) / 0.9, 0, 1) : 0);
    if (Math.abs(f - nf) > 0.01) { nf = f; fill.intensity = 0.95 * f; if (S.mats.roof) S.mats.roof.emissiveIntensity = 0.16 + 0.2 * f; }
  });
}
/** Glass wall with mullions in the plane x = c (axis 'z') or z = c (axis 'x'), from a0 to a1 in n bays, top at hFn(a). */
function curtain(K, axis, c, a0, a1, hFn, n, y0 = 0, col = COL.mull) {
  const P = (a, y) => (axis === 'z' ? [c, y, a] : [a, y, c]), len = Math.abs(a1 - a0);
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n, h = hFn(a), p = P(a, 0);
    K.box('metal', p[0], y0, p[2], 0.3, h - y0, 0.3, col);
    if (i < n) { const b = a0 + (a1 - a0) * (i + 1) / n, hb = hFn(b), q = P(b, hb), t = P(a, h); K.quad4('glass', P(a, y0), P(b, y0), q, t); K.tube('metal', t[0], t[1], t[2], q[0], q[1], q[2], 0.1, col, 4); }
  }
  const hmin = Math.min(hFn(a0), hFn(a1)), mid = P((a0 + a1) / 2, 0);
  for (let y = y0 + 3.3; y < hmin - 0.5; y += 3.3) K.box('metal', mid[0], y - 0.06, mid[2], axis === 'z' ? 0.22 : len, 0.12, axis === 'z' ? len : 0.22, col);
}
/** Recessed lit shop window with a name band above it, in a wall whose face is the plane x = wx. dir +1: the wall looks east. */
function shopFront(S, wx, dir, z0, z1, y0, h, kind, name, band, fg = '#ffffff', bh = 1.15) {
  const K = S.K, ry = dir * HALF, zc = (z0 + z1) / 2, w = z1 - z0, n = Math.max(1, Math.round(w / (h * 2))), hex = parseInt(band.slice(1), 16);
  for (let i = 0; i < n; i++) K.quad('shop', wx - dir * 0.55, y0 + h / 2, z0 + (i + 0.5) * w / n, w / n, h, ry, 0xffffff, shopUV(kind));
  for (const z of [z0, z1]) K.box('matte', wx - dir * 0.3, y0, z, 0.7, h + 0.02, 0.3, COL.panel2);
  K.box('matte', wx - dir * 0.3, y0 + h, zc, 0.7, bh, w + 0.3, hex);
  K.quad('glow', wx + dir * 0.055, y0 + h + bh / 2, zc, w + 0.3, bh, ry, hex);
  if (name) { const c = nameCell(S.atlas, name, band, fg), ch = 0.78, cw = Math.min(w - 0.5, ch * c.a); K.quad('sign' + c.page, wx + dir * 0.06, y0 + h + bh / 2, zc, cw, cw / c.a, ry, 0xffffff, c.uv); }
  K.box('metal', wx - dir * 0.02, y0, zc, 0.06, 0.12, w, COL.mull);
}

// ====================================================================== SAW terminal
const ISL = 'ABCDEF', ISL_Z = [31.75, 18.75, 5.75, -5.75, -18.75, -31.75];       // check-in islands, long axis east-west, heads at x = 34
const GATES = [203, 205, 207, 209, 211], GATE_Z = [39, 19.5, 0, -19.5, -39];      // doors in the west glass
const yL = x => 12 + 4.6 * (1 - ((x - 31) / 27) ** 2);                            // underside of the landside roof arc
const yA = x => 11 + 4 * (1 - ((x + 22) / 20) ** 2);                              // and of the airside one
const cellUV = k => { const x = (k % 2) * 512, y = (k >> 1) * 170, e = 2; return [(x + e) / 1024, 1 - (y + 170 - e) / 512, (x + 512 - e) / 1024, 1 - (y + e) / 512]; };
const FLIGHTS0 = [['10:40', 'KOPENHAG', 'AK 1421', 0, 205], ['11:40', 'BRÜKSEL', 'AK 1733', 1, 207], ['12:25', 'BERLİN', 'AK 1305', 2, 203], ['13:00', 'PARİS', 'AK 1829', 3, 209], ['13:30', 'AMSTERDAM', 'AK 1951', 4, 211], ['14:10', 'KOPENHAG', 'AK 1423', 0, 205], ['15:10', 'BRÜKSEL', 'AK 1735', 1, 207]];
const SAW_PARTS = [];

/**
 * İstanbul Sabiha Gökçen, international departures: landside hall, passport control, security, airside lounge, apron.
 * Returns the interior contract plus setBoard(rows, clock?), setCounter(island, text, info?), setGate(gate, text, info?),
 * openGate(gate, open = true, instant = false), setNight(0..1 | null), zoneAt(x, z), sees(x, z), surfaceAt(x, z),
 * npcSpotsAt(zone or spawn name), and the hints the engine hands to the atmosphere: sheltered, ambient, shadowRange,
 * shadowBounds.
 */
export function buildSAW(opts = {}) {
  const S = makeScene('saw', -38, -48, 54, 48, ['C', 'L', 'A']);      // C: always drawn, L: landside, A: airside
  for (const part of SAW_PARTS) part(S, opts);
  assemble(S);
  const res = sceneResult(S, { ceiling: 13, sheltered: true, ambient: 0.62, shadowRange: 66, shadowBounds: new THREE.Box3(new V3(-40, -0.5, -49), new V3(57, 17, 49)) });
  res.update(0, 0, S.spawns.start || null);
  return res;
}

// ---------------------------------------------------------------- floor, light, visibility, screens
SAW_PARTS.push(function core(S) {
  const { K, zones, nav } = S;
  // the walkable areas are opened here, once; everything built afterwards only blocks cells
  nav.fill(8, -47.7, 53.6, 47.7, 0); nav.fill(6.75, 24.1, 8, 27.9, 0);                         // landside hall, toilets recess
  nav.fill(0.85, -9.6, 7.6, 9.6, 0); nav.fill(7.6, -8.4, 8.25, 8.4, 0);                        // between passport control and security
  nav.fill(-5.9, -9.4, 0.15, 9.4, 0); nav.fill(-6.75, -2.3, -5.5, 2.3, 0);                     // behind security, and its way out
  nav.fill(-37.6, -47.7, -6.45, 47.7, 0);                                                     // airside lounge
  // the polished stone floor of the whole terminal: one mesh, mirrored by the engine
  const g = new THREE.BufferGeometry(), P = [[-38, -48], [54, -48], [54, 48], [-38, 48]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(P.flatMap(p => [p[0], 0, p[1]]), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(P.flatMap(p => [(p[1] - 3.25) / 6.5, p[0] / 6.5]), 2));
  g.setIndex([0, 3, 2, 0, 2, 1]);
  const floor = new THREE.Mesh(g, S.mats.floor = std({ map: S.tex('floor'), color: 0xd8dadc, roughness: 0.24, metalness: 0 }));
  floor.name = 'floor'; floor.userData.reflective = true; floor.receiveShadow = true; zones.C.add(floor);
  nightLight(S, 'C');
  // which half is drawn: both only around the passport / security block, where one can see from one into the other
  const vis = { L: true, A: true }, own = new Set(Object.values(zones));
  S.api.sees = (x, z) => (x > 0.5 ? vis.L : (x > -9.9 && Math.abs(z) < 9.9) || vis.A);
  S.api.zoneAt = (x, z) => (x > 0.85 && x < 8.25 && Math.abs(z) < 9.6 ? 'after_passport' : x >= 6.5 ? 'landside' : 'airside');
  S.carpets = [];
  S.api.surfaceAt = (x, z) => { for (const c of S.carpets) if (x >= c[0] && x <= c[2] && z >= c[1] && z <= c[3]) return 'carpet'; return 'stone'; };
  S.tick.push((dt, t, p) => {
    if (p) { const both = p.x > -9.7 && p.x < 8.6 && Math.abs(p.z) < 10.5; vis.L = both || p.x > 0.5; vis.A = both || p.x <= 0.5; }
    zones.L.visible = vis.L; zones.A.visible = vis.A;
    // people are added to the group by the engine: those standing in the half that is not drawn are not drawn either
    if (!(vis.L && vis.A)) for (const o of S.group.children) if (!own.has(o) && o.visible && !S.api.sees(o.position.x, o.position.z)) o.visible = false;
    if (S.texs.belt) S.texs.belt.offset.y = (S.texs.belt.offset.y - dt * 0.32) % 1;
  });
  // the screens: departure board, one cell per check-in island, one cell per gate
  const board = S.screen('board', 1024, 448), cnt = S.screen('counter', 1024, 512), gate = S.screen('gate', 1024, 512);
  let rows = [], clock = '';
  S.api.setBoard = (r, c) => { if (Array.isArray(r)) rows = r; if (c != null) clock = String(c); drawBoard(board.g, rows, clock); board.tex.needsUpdate = true; };
  S.api.setCounter = (island, text, info) => {
    const i = typeof island === 'number' ? island : ISL.indexOf(String(island).toUpperCase()); if (i < 0 || i >= ISL.length) return;
    drawCounter(cnt.g, (i % 2) * 512, (i >> 1) * 170, 'AK', text ? String(text) : '', info || null); cnt.tex.needsUpdate = true;
  };
  S.api.setGate = (gt, text, info) => {
    const i = GATES.indexOf(+gt); if (i < 0) return;
    drawGate(gate.g, (i % 2) * 512, (i >> 1) * 170, GATES[i], text ? String(text) : '', info || null); gate.tex.needsUpdate = true;
  };
  cnt.g.fillStyle = gate.g.fillStyle = '#05070a'; cnt.g.fillRect(0, 0, 1024, 512); gate.g.fillRect(0, 0, 1024, 512);
  S.api.setBoard(FLIGHTS0.map((f, i) => ({ time: f[0], dest: f[1], flight: f[2], counter: `${ISL[f[3]]} ${f[3] * 8 + 1}–${f[3] * 8 + 4}`, gate: f[4], status: i < 2 ? 'CHECK-IN AÇIK' : 'ZAMANINDA' })));
  for (let i = 0; i < ISL.length; i++) { const f = FLIGHTS0.find(q => q[3] === i); S.api.setCounter(i, '', f ? { dest: f[1], flight: f[2], time: f[0] } : null); }
  for (const gt of GATES) { const f = FLIGHTS0.find(q => q[4] === gt); S.api.setGate(gt, '', f ? { dest: f[1], flight: f[2], time: f[0], boarding: false } : null); }
});

// ---------------------------------------------------------------- landside: roof, trusses, glass walls
SAW_PARTS.push(function landShell(S) {
  const { K, atlas } = S; K.zone = 'L';
  const roof = K.b('roof'), glass = K.b('glass');
  for (let k = -7; k <= 6; k++) roofStrip(roof, 6, 55.6, yL, 6.5 * k + 1, 6.5 * k + 5.5, 14, 1.5);        // skin between the skylights
  roofStrip(roof, 6, 55.6, yL, -48.8, -46.5, 14, 1.5); roofStrip(roof, 6, 55.6, yL, 46.5, 48.8, 14, 1.5);
  for (let k = -7; k <= 7; k++) roofStrip(glass, 6, 55.6, yL, 6.5 * k - 1, 6.5 * k + 1, 8, 1);            // skylight strips, 2 m wide
  for (let i = 0; i <= 12; i++) { const x = 14 + 38.8 * i / 12; K.tube('matte', x, yL(x) - 0.09, -48.4, x, yL(x) - 0.09, 48.4, 0.07, COL.white, 4); }
  K.box('matte', 55.6, yL(55.6) - 0.4, 0, 0.3, 0.5, 97.6, COL.white);
  const tr = S.trussL = trussGeometry(14, 52.8, yL, 12, 2.6, 0.9);
  S.inst('L', tr.geo, 'matte', 14, (i, m) => m.makeTranslation(0, 0, 6.5 * (i - 7) + 3.25), { name: 'trusses' });
  for (let k = -7; k <= 6; k++) for (const x of [14, 52.8]) {
    const z = 6.5 * k + 3.25;
    K.cyl('matte', x, 0, z, 0.26, yL(x) - 0.3, COL.white, 12, { ao: 0.1 }); K.cyl('metal', x, 0, z, 0.33, 0.1, COL.steel, 12);
    K.block(x - 0.3, z - 0.3, x + 0.3, z + 0.3);
  }
  // kerb facade (east) with three entrances, and the two gable ends
  curtain(K, 'z', 54, -48, 48, () => 13.3, 30);
  curtain(K, 'x', 48, 8, 54, yL, 14); curtain(K, 'x', -48, 8, 54, yL, 14);
  for (const zc of [-25.6, 0, 25.6]) {
    K.box('matte', 54, 3.2, zc, 0.5, 0.34, 6.9, COL.mull);
    for (const s of [-1, 1]) {
      K.box('matte', 54, 0, zc + s * 3.3, 0.46, 3.2, 0.3, COL.mull);
      K.box('metal', 54, 0, zc + s * 1.6, 0.08, 3.2, 0.1, COL.steel); K.box('metal', 54, 1.02, zc + s * 1.6, 0.06, 0.07, 3.0, COL.steel);
      K.quad('glass', 55.9, 1.65, zc + s * 3.4, 3.8, 3.3, 0); K.box('metal', 57.7, 0, zc + s * 3.4, 0.14, 3.3, 0.14, COL.mull);
    }
    K.quad('matte', 52.2, 0.012, zc, 2.9, 6.3, 0, 0x33363a, null, { rx: -HALF });
    K.box('matte', 55.9, 3.3, zc, 3.9, 0.25, 7.2, COL.white); K.quad('glass', 57.7, 1.65, zc, 6.8, 3.3, HALF);
    signBoard(K, atlas, 53.62, 3.27, zc, -HALF, [[null, 'exit', 'Çıkış', 'Exit']], { rowH: 0.5, back: false });
  }
});

// ---------------------------------------------------------------- landside: check-in islands, ticket desks, board, kiosks
function sawIsland(S, i) {
  const { K, atlas } = S, L = ISL[i], zc = ISL_Z[i], act = zc > 0 ? -1 : 1, n0 = i * 8 + 1, tix = i === 2 || i === 3;
  K.at(27, 0, zc, 0, () => {
    K.box('matte', -6.15, 0, 0, 1.7, 1.5, 4.5, COL.panel, { ao: 0.2 }); K.box('matte', -6.15, 1.5, 0, 1.76, 0.05, 4.56, COL.top);      // tail housing
    K.box('matte', 6.3, 0, 0, 1.4, 3.05, 4.5, COL.panel, { ao: 0.1 });                                                                // head wall
    K.box('matte', 0.15, 2.5, 0, 10.9, 0.55, 4.5, COL.white); K.box('metal', 0.15, 2.46, 0, 10.96, 0.04, 4.56, COL.mull);             // canopy with the screens
    K.box('matte', -0.05, 0, 0, 10.5, 0.42, 1.0, COL.dark, { ao: 0.3 });                                                              // collector belt
    K.quad('belt', -0.05, 0.425, 0, 0.86, 10.5, HALF, 0xffffff, [0, 0, 1, 10.5], { rx: -HALF });
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
      const xk = 4.3 - 2.6 * k, num = n0 + (s === act ? 0 : 4) + k, ry = s > 0 ? 0 : PI;
      K.box('matte', xk + 0.3, 0, s * 1.9, 1.5, 1.05, 0.7, COL.desk, { ao: 0.25 }); K.box('matte', xk + 0.3, 1.05, s * 1.9, 1.56, 0.04, 0.76, COL.top);
      K.box('matte', xk + 0.3, 0.84, s * 2.256, 1.5, 0.09, 0.012, COL.red);
      K.box('matte', xk + 0.55, 1.09, s * 1.72, 0.42, 0.3, 0.05, COL.black, { rx: -s * 0.2 });
      K.box('metal', xk - 0.92, 0, s * 1.72, 0.9, 0.3, 1.06, COL.steel, { ao: 0.3 });                                                 // scale and feed belt
      K.quad('belt', xk - 0.92, 0.305, s * 1.72, 0.78, 1.0, ry, 0xffffff, [0, 0, 1, 1], { rx: -HALF });
      K.box('metal', xk - 0.42, 0, s * 1.9, 0.06, 1.0, 0.7, COL.steel);
      K.cyl('metal', xk - 1.42, 0, s * 2.15, 0.04, 2.5, COL.steel, 6);
      K.quad('counter', xk + 0.2, 2.775, s * 2.262, 1.3, 0.43, ry, 0xffffff, cellUV(i));
      const nc = boxCell(atlas, String(num), SIGN.box, '#ffffff');
      K.quad('sign' + nc.page, xk - 0.85, 2.775, s * 2.262, 0.42, 0.42, ry, 0xffffff, nc.uv);
    }
    const lc = boxCell(atlas, L, SIGN.box, '#ffffff', 256, 256);                                                                      // the letter, on a cube above the head
    K.cyl('metal', 6.3, 3.05, 0, 0.09, 0.5, COL.steel, 6); K.box('matte', 6.3, 3.5, 0, 1.36, 1.36, 1.36, COL.blue);
    for (let f = 0; f < 4; f++) K.quad('sign' + lc.page, 6.3 + Math.sin(f * HALF) * 0.688, 4.18, Math.cos(f * HALF) * 0.688, 1.37, 1.37, f * HALF, 0xffffff, lc.uv);
    if (!tix) {
      const tc = textCell(atlas, 'Check-in', `${n0}–${n0 + 7}`);
      K.quad('glow', 7.006, 1.62, 0, 3.6, 1.5, HALF, 0x0c0d10);
      K.quad('sign' + lc.page, 7.012, 1.62, 1.1, 1.2, 1.2, HALF, 0xffffff, lc.uv);
      K.quad('sign' + tc.page, 7.012, 1.62, -0.62, 1.1 * tc.a, 1.1, HALF, 0xffffff, tc.uv);
    }
    K.block(-7, -2.25, 7, 2.25);
    if (i < 5) {                                                   // island F is closed
      const [px, pz] = K.pt(2.0, act * 3.3);
      S.poi('ci_' + L, 'checkin', 'Check-in ' + L, px, pz, 1.7, { island: L, numbers: [n0, n0 + 1, n0 + 2, n0 + 3] });
      S.npc(0, 'agent', 'landside', 29, zc + act * 1.15, act > 0 ? 0 : PI);
      barrier(K, 1.0, act * 2.8, 1.0, act * 4.2, 1); barrier(K, 3.0, act * 2.8, 3.0, act * 4.2, 1);
      S.bagBelts.push([32.0, 22.0, zc]);
    }
  });
  if (!tix) return;
  // ticket sales at the head of islands C and D, facing the entrance
  const inn = act;                                                 // towards the central aisle, which is also the active side
  K.at(34, 0, zc, 0, () => {
    K.quad('glow', 0.012, 1.225, 0, 4.5, 2.45, HALF, COL.red);
    const logo = boxCell(atlas, 'AK', '#d22630', '#ffffff', 256, 160, 150), nm = boxCell(atlas, 'Anka Hava Yolları', '#d22630', '#ffffff', 640, 96, 70);
    K.quad('sign' + logo.page, 0.02, 1.78, 0, 1.44, 0.9, HALF, 0xffffff, logo.uv);
    K.quad('sign' + nm.page, 0.02, 1.12, 0, 2.6, 0.39, HALF, 0xffffff, nm.uv);
    K.box('matte', 1.25, 2.45, 0, 2.5, 0.86, 4.5, COL.dark);                                                                         // fascia with the sign
    K.quad('glow', 2.506, 2.88, 0, 4.5, 0.86, HALF, COL.red);
    signBoard(K, atlas, 2.5, 2.45, inn * 2.25, HALF, [[null, 'ticket', 'Bilet Satış', 'Ticket Sales']], { rowH: 0.86, back: false, anchor: -inn });
    K.quad('sign' + logo.page, 2.512, 2.88, -inn * 1.45, 1.0, 0.62, HALF, 0xffffff, logo.uv);
    K.box('matte', 1.8, 0, 0, 0.7, 0.78, 4.5, COL.desk, { ao: 0.25 }); K.box('matte', 1.8, 0.78, 0, 0.74, 0.035, 4.5, COL.top);          // counter
    K.box('matte', 2.1, 0.78, 0, 0.12, 0.3, 4.5, COL.desk); K.box('matte', 2.08, 1.08, 0, 0.24, 0.03, 4.5, COL.top);
    K.box('matte', 2.157, 0.46, 0, 0.012, 0.1, 4.5, COL.red);
    for (const s of [-1, 1]) {
      K.box('matte', 1.08, 0, s * 2.2, 2.16, 1.1, 0.1, COL.panel, { ao: 0.2 });
      K.box('matte', 1.72, 0.815, s * 1.1 + 0.3, 0.05, 0.32, 0.46, COL.black); K.box('matte', 0.85, 0, s * 1.1, 0.42, 0.68, 0.42, COL.dark);
    }
    K.block(0, -2.25, 2.25, 2.25);
  });
  S.poi(i === 2 ? 'ticket1' : 'ticket2', 'ticket_desk', 'Bilet Satış', 37.3, zc + inn * 1.1, 1.7);
  S.npc(0, 'agent', 'landside', 34.85, zc + inn * 1.1, HALF, { anim: 'sit', y: 0.24 });   // on a high stool
}

SAW_PARTS.push(function landHall(S) {
  const { K, atlas } = S; K.zone = 'L';
  S.bagBelts = [];
  for (let i = 0; i < 6; i++) sawIsland(S, i);
  // the departures board over the central aisle, with the hall's name above and directions below
  const bx = 32.5, bw = 9.14, bh = 4.0, by = 4.5;
  K.box('matte', bx, by - 0.08, 0, 0.36, bh + 0.16, bw + 0.3, COL.black);
  for (const s of [1, -1]) K.quad('board', bx + s * 0.186, by + bh / 2, 0, bw, bh, s * HALF, 0xffffff, [0, 0, 1, 1]);
  for (const z of [-3.25, 3.25]) K.tube('metal', bx, by + bh, z, bx, S.trussL.bot(bx) - 0.1, z, 0.035, COL.steel, 4);
  signBoard(K, atlas, bx, by + bh + 0.14, 0, HALF, [[null, 'plane', 'Dış Hatlar Gidiş', 'International Departures']], { rowH: 0.95 });
  const wc = signBoard(K, atlas, bx, by - 0.84, 0, HALF, [['up', 'passport', 'Pasaport Kontrolü', 'Passport Control']], { rowH: 0.74, back: false });
  signBoard(K, atlas, bx, by - 0.84, wc / 2 + 0.03, HALF, [['left', 'suitcase', 'Check-in A–C', null]], { rowH: 0.74, anchor: 1 });
  signBoard(K, atlas, bx, by - 0.84, -wc / 2 - 0.03, HALF, [['right', 'suitcase', 'Check-in D–F', null]], { rowH: 0.74, anchor: -1 });
  signBoard(K, atlas, bx, by - 0.84, 0, -HALF, [['up', 'exit', 'Çıkış', 'Exit']], { rowH: 0.74, back: false });
  S.poi('board', 'board', 'Uçuş Bilgi Ekranı', 40.5, 0, 2.6);
  // three blue self-service kiosks, left of the way in
  [6.4, 7.6, 8.8].forEach((z, n) => {
    K.at(41.5, 0, z, HALF, () => {
      K.box('matte', 0, 0, 0, 0.56, 1.18, 0.42, COL.kiosk, { ao: 0.25 }); K.box('matte', 0, 1.14, -0.06, 0.56, 0.5, 0.1, COL.kiosk, { rx: -0.35 });
      const ui = kioskCell(atlas); K.quad('sign' + ui.page, 0, 1.4, 0.03, 0.46, 0.38, 0, 0xffffff, ui.uv, { rx: -0.35 });
      K.box('matte', 0, 0, -0.17, 0.1, 2.3, 0.06, COL.kiosk); K.box('matte', 0, 1.9, -0.17, 0.62, 0.42, 0.07, COL.kiosk);
      const tc = boxCell(atlas, 'Self Servis', '#1769d2', '#ffffff', 300, 100, 58); K.quad('sign' + tc.page, 0, 2.11, -0.13, 0.57, 0.19, 0, 0xffffff, tc.uv);
      K.box('matte', 0.2, 0.86, 0.22, 0.12, 0.1, 0.04, COL.black);
      K.block(-0.3, -0.25, 0.3, 0.25);
    });
    S.poi('kiosk' + (n + 1), 'kiosk', 'Self servis kiosk', 42.5, z, 0.75);
  });
  // information desk, right of the way in
  K.at(42.4, 0, -8.4, HALF, () => {
    K.cyl('matte', 0, 0, 0, 1.05, 1.05, COL.navy, 16, { ao: 0.25 }); K.cyl('matte', 0, 1.05, 0, 1.12, 0.04, COL.top, 16);
    K.cyl('matte', 0, 1.088, 0.15, 0.56, 0.008, 0x17191c, 16);                                  // the well the clerk stands in
    K.cyl('metal', 0, 1.09, -0.55, 0.05, 2.0, COL.steel, 6); K.box('matte', 0, 3.05, -0.55, 0.7, 0.7, 0.7, COL.blue);
    const ic = iconCell(atlas, 'info');
    for (let f = 0; f < 4; f++) K.quad('sign' + ic.page, Math.sin(f * HALF) * 0.356, 3.4, -0.55 + Math.cos(f * HALF) * 0.356, 0.7, 0.7, f * HALF, 0xffffff, ic.uv);
    K.block(-1.1, -1.1, 1.1, 1.1);
  });
  S.poi('info', 'info', 'Danışma', 44.1, -8.4, 1.5);
  // hanging signs at the way in and at the side doors (readers look west: left is south)
  const hang = (x, z, rows, backRows) => {
    signBoard(K, atlas, x, 3.5, z, HALF, rows, { rowH: 0.62, back: false, rods: yL(x) - 0.1 });
    signBoard(K, atlas, x - 0.13, 3.5 + (rows.length - backRows.length) * 0.62, z, -HALF, backRows, { rowH: 0.62, back: false });
  };
  const out = [['up', 'exit', 'Çıkış', 'Exit'], ['up', 'taxi', 'Taksi · Otobüs', 'Taxi · Bus']];
  hang(38, 12.25, [['up', 'plane', 'Dış Hatlar Gidiş', 'International Departures'], ['up', 'suitcase', 'Check-in A–F', null], ['right', 'ticket', 'Bilet Satış', 'Ticket Sales'], ['left', 'wc', 'Tuvaletler', 'Toilets'], ['left', 'cafe', 'Kafe', 'Café']], out);
  hang(38, -12.25, [['up', 'plane', 'Dış Hatlar Gidiş', 'International Departures'], ['up', 'suitcase', 'Check-in A–F', null], ['left', 'ticket', 'Bilet Satış', 'Ticket Sales'], ['left', 'passport', 'Pasaport Kontrolü', 'Passport Control']], out);
  hang(46.5, 25.6, [['up', 'suitcase', 'Check-in A–F', null], ['right', 'ticket', 'Bilet Satış', 'Ticket Sales'], ['right', 'passport', 'Pasaport Kontrolü', 'Passport Control'], ['left', 'cafe', 'Kafe', 'Café']], out);
  hang(46.5, -25.6, [['up', 'suitcase', 'Check-in A–F', null], ['left', 'ticket', 'Bilet Satış', 'Ticket Sales'], ['left', 'passport', 'Pasaport Kontrolü', 'Passport Control'], ['left', 'wc', 'Tuvaletler', 'Toilets']], out);
  // seats with their backs to the glass, trolleys, planters
  for (const zb of [-32.5, -19.5, -13, 13, 19.5, 32.5]) bench(K, 52.55, zb, -HALF, 6, (n, sx, sz) => { const [wx, wz] = K.pt(sx, sz); S.seat(wx, wz, K.yaw); });
  for (let k = 0; k < 6; k++) trolley(K, 52.75, -5.1 - 0.4 * k, -HALF);
  K.block(52.2, -7.6, 53.2, -4.6);
  for (const [x, z] of [[53, 4.7], [53, -8.4], [53, 22.3], [53, -22.3], [53, 29], [53, -29], [15.2, 9.3], [15.2, -9.3], [35.2, 16.2], [35.2, -16.2]]) plant(K, x, z);
  // the game starts here: just inside the middle doors, looking west at the board
  S.spawns.start = { x: 51.5, z: 0, rot: -HALF, pitch: 0.08 };
});

/** Box whose long axis runs from a to b: w wide (horizontally), h high. */
function beam(K, name, a, b, w, h, col, uv) {
  const d = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length(); d.multiplyScalar(1 / len);
  const wd = new V3().crossVectors(d, UP).normalize(), hd = new V3().crossVectors(wd, d);
  const m = new M4().makeBasis(wd.multiplyScalar(w), d.multiplyScalar(len), hd.multiplyScalar(h)).setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2).premultiply(K.M);
  K.b(name).add(G.box(), m, col, uv);
}
/** Run fn without touching the walk mask (decoration on levels nobody walks on). */
function decor(K, fn) { const b = K.block; K.block = () => {}; try { fn(); } finally { K.block = b; } }

// ---------------------------------------------------------------- landside: west wall with shops, mezzanine, toilets, café
SAW_PARTS.push(function landWest(S) {
  const { K, nav, atlas } = S; K.zone = 'L';
  // mezzanine balcony over x 8..14: wooden front, glass balustrade, food court behind (decor: nobody goes up)
  K.box('matte', 11, 4.6, 0, 6, 0.6, 96.6, COL.white);
  K.quad('wood', 14.012, 4.9, 0, 96.6, 0.62, HALF, 0xffffff, 1.6);
  K.quad('wood', 11, 5.205, 0, 6, 96.6, 0, 0xffffff, 1.6, { rx: -HALF });
  for (const [z0, z1] of [[-48.3, 11.3], [13.7, 48.3]]) { K.quad('glass', 13.9, 5.77, (z0 + z1) / 2, z1 - z0, 1.1, HALF); K.tube('metal', 13.9, 6.33, z0, 13.9, 6.33, z1, 0.035, COL.chrome, 5); }
  for (let z = -45.5; z <= 45.5; z += 3.25) { if (Math.abs(z - 12.5) > 1.3) K.box('metal', 13.9, 5.2, z, 0.04, 1.12, 0.06, COL.steel); K.quad('glow', 11, 4.594, z, 0.45, 0.45, 0, 0xfff1d6, null, { rx: HALF }); }
  const UPPER = [['kitchen', 'Anadolu Sofrası', '#7a2e1e'], ['cafe', 'Kahve Durağı', '#243b38'], ['kitchen', 'Simit Fırını', '#8a5a1c'], ['cafe', 'Teras Kafe', '#1b2e57'], ['kitchen', 'Köfteci Usta', '#5b2d1c'], ['sweets', 'Baklava Evi', '#6a1f3a'], ['cafe', 'Çay Bahçesi', '#2f5b3a']];
  UPPER.forEach((u, k) => shopFront(S, 8, 1, -41.85 + 12 * k, -30.15 + 12 * k, 5.25, 3.0, u[0], u[1], u[2]));
  for (const s of [-1, 1]) K.box('wood', 7.7, 5.2, s * 45.15, 0.6, 4.2, 6.3, 0xffffff, { uv: 1.6 });
  K.box('matte', 7.7, 9.4, 0, 0.6, 4.1, 96.6, COL.panel);                                     // wall up to the roof
  K.box('matte', 6.15, 4.6, 0, 0.3, 4.9, 96.6, COL.dark);                                     // backing: keeps the sun out behind the lit pictures
  for (const s of [-1, 1]) K.box('matte', 6.15, 0, s * 28.8, 0.3, 4.6, 38.4, COL.dark);
  decor(K, () => K.at(0, 5.2, 0, 0, () => { for (let z = -40; z <= 40; z += 8) { if (Math.abs(z - 12.5) < 3) continue; cafeTable(K, 12.2, z); cafeChair(K, 11.5, z, HALF); cafeChair(K, 12.9, z, -HALF); } }));
  // ground floor shop fronts (lit pictures in recesses), solid stretches beside the passport opening and the toilets
  const SHOPS = [[-47.7, -34.5, 'market', 'Anka Market', '#b3202a'], [-34.5, -27.9, 'pharmacy', 'Eczane', '#1a7a4a'], [-27.9, -21.3, 'books', 'Kitap · Dergi', '#3b2f25'], [-21.3, -14.7, 'souvenir', 'Hediyelik Eşya', '#7a3fa0'],
    [14.7, 21.3, 'kitchen', 'Simit Fırını', '#8a5a1c'], [28.3, 34.9, 'sweets', 'Lokum · Baklava', '#6a1f3a'], [34.9, 47.7, 'cafe', 'Kahve Durağı', '#243b38']];
  for (const g of SHOPS) shopFront(S, 8, 1, g[0] + 0.15, g[1] - 0.15, 0, 3.3, g[2], g[3], g[4], '#ffffff', 1.3);
  for (const [z0, z1] of [[-14.7, -8.4], [8.4, 14.7], [21.3, 23.7]]) K.box('matte', 7.7, 0, (z0 + z1) / 2, 0.6, 4.6, z1 - z0, COL.panel);
  K.box('matte', 7.7, 3.4, 0, 0.6, 1.2, 16.8, COL.panel);
  const wish = nameCell(atlas, 'İyi Yolculuklar · Have a nice trip', '#1b2e57', '#ffffff', 640, 100);
  for (const s of [-1, 1]) { K.quad('glow', 8.006, 2.2, s * 11.55, 4.6, 1.1, HALF, COL.navy); K.quad('sign' + wish.page, 8.012, 2.2, s * 11.55, 4.2, 0.66, HALF, 0xffffff, wish.uv); }
  // toilets: a recess with two doors
  K.box('matte', 7.7, 3.3, 26, 0.6, 1.3, 4.6, COL.panel);
  for (const z of [23.8, 28.2]) K.box('matte', 7.25, 0, z, 1.5, 3.3, 0.2, 0xcdd6da);
  K.box('matte', 6.4, 0, 26, 0.2, 3.3, 4.6, 0xcdd6da); K.quad('matte', 7.25, 3.3, 26, 1.5, 4.4, 0, COL.white, null, { rx: HALF });
  for (const z of [24.9, 27.1]) { K.box('matte', 6.53, 0, z, 0.06, 2.15, 0.95, COL.navy); K.box('metal', 6.58, 1.0, z + 0.36, 0.03, 0.14, 0.04, COL.chrome); }
  const wci = iconCell(atlas, 'wc'); K.quad('sign' + wci.page, 6.52, 2.72, 26, 0.62, 0.62, HALF, 0xffffff, wci.uv);
  signBoard(K, atlas, 8.0, 3.5, 26, HALF, [[null, 'wc', 'Tuvaletler', 'Toilets']], { rowH: 0.85, back: false });
  S.poi('wc', 'wc', 'Tuvaletler', 7.5, 26, 1.5);
  // café in the south-west corner, by the gable glass
  K.box('wood', 10.7, 0, 41.3, 0.7, 1.1, 9.0, 0xffffff, { uv: 1.6, ao: 0.2 }); K.box('matte', 10.7, 1.1, 41.3, 0.82, 0.04, 9.1, COL.top);
  for (const z of [36.85, 45.75]) K.box('wood', 9.35, 0, z, 2.0, 1.1, 0.1, 0xffffff, { uv: 1.6 });
  K.box('matte', 10.7, 1.14, 39.2, 0.5, 0.1, 1.9, 0xd9b77a); K.box('glass', 10.7, 1.14, 39.2, 0.6, 0.42, 2.0);
  K.box('matte', 10.62, 1.14, 43.4, 0.3, 0.28, 0.36, COL.black); K.box('metal', 8.75, 0.95, 40.6, 0.5, 0.45, 0.7, COL.chrome);
  nav.fill(8.0, 36.7, 11.15, 45.9, 5);
  S.npc(0, 'barista', 'landside', 9.7, 42.4, HALF);
  S.poi('cafe', 'cafe', 'Kafe', 12.1, 42.4, 1.6);
  [[14.6, 38.4], [14.6, 42.4], [14.6, 46.2], [18.0, 37.6], [18.0, 41.4], [18.0, 45.2], [21.4, 39.0], [21.4, 43.0], [21.4, 46.6]].forEach(([x, z], k) => {
    cafeTable(K, x, z);
    for (const s of [-1, 1]) {
      const cx = x + s * 0.68, ry = -s * HALF; cafeChair(K, cx, z, ry);
      if ((k === 4 && s < 0) || (k === 7 && s > 0)) S.npc(3, 'seated', 'landside', cx, z, ry, { y: 0 }); else S.seat(cx, z, ry, z > 44.5);
    }
  });
  for (const x of [12.6, 16.2, 19.8]) plant(K, x, 36.1);
  signBoard(K, atlas, 16.5, 3.3, 35.3, PI, [[null, 'cafe', 'Kafe', 'Café']], { rowH: 0.7, rods: yL(16.5) - 0.1 });
  // escalators to the mezzanine (closed to the player)
  for (const z of [11.9, 13.1]) {
    beam(K, 'matte', [23.0, 0.05, z], [14.1, 5.2, z], 0.86, 0.45, COL.dark);
    for (const s of [-1, 1]) { beam(K, 'metal', [23.3, 0.55, z + s * 0.47], [14.1, 5.75, z + s * 0.47], 0.06, 0.95, COL.steel); beam(K, 'matte', [23.3, 1.06, z + s * 0.47], [14.1, 6.26, z + s * 0.47], 0.09, 0.07, COL.black); }
  }
  nav.fill(14.0, 11.3, 23.5, 13.7, 5);
});

// ---------------------------------------------------------------- passport control and the room behind it
SAW_PARTS.push(function passport(S) {
  const { K, nav, atlas } = S; K.zone = 'L';
  nav.fill(8.25, -8.4, 8.85, 8.4, 5);                                                         // the line of gates: crossed only through the POI
  for (const zb of [-6.3, -2.1, 2.1, 6.3]) {                                                  // booths; lanes lie between them
    const staffed = Math.abs(zb) < 3;
    K.box('matte', 9.7, 0, zb, 1.6, 1.1, 1.5, COL.navy, { ao: 0.2 }); K.box('glass', 9.7, 1.1, zb, 1.56, 1.1, 1.46); K.box('matte', 9.7, 2.2, zb, 1.8, 0.12, 1.7, COL.white);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.box('metal', 9.7 + sx * 0.77, 1.1, zb + sz * 0.72, 0.05, 1.1, 0.05, COL.mull);
    K.quad('glow', 10.512, 0.75, zb, 0.9, 0.2, HALF, 0xffffff); K.quad('glow', 10.66, 2.26, zb, 0.34, 0.34, HALF, staffed ? 0x2fd36b : 0xe03a32);
    K.block(8.9, zb - 0.75, 10.5, zb + 0.75);
  }
  for (const zl of [-4.2, 0, 4.2]) {
    for (const s of [-1, 1]) { K.box('metal', 8.55, 0, zl + s * 1.27, 0.5, 1.02, 0.14, COL.steel); K.box('glass', 8.55, 0.15, zl + s * 0.56, 0.04, 0.85, 1.1); }
    if (zl >= 0) K.quad('matte', 11.25, 0.012, zl, 0.12, 2.4, 0, COL.yellow, null, { rx: -HALF });
  }
  for (const s of [-1, 1]) K.quad('glass', 8.55, 1.7, s * 7.72, 1.36, 3.4, HALF);
  barrier(K, 11.0, -5.5, 11.0, -2.9, 1, COL.red);                                             // the north lane is closed
  K.box('metal', 10.9, 2.62, 0, 0.16, 0.22, 16.8, COL.mull);
  const all = textCell(atlas, 'Tüm Pasaportlar', 'All Passports'), closed = boxCell(atlas, 'KAPALI', '#0c0d10', '#ff5d55', 256, 80, 54);
  for (const zl of [0, 4.2]) { K.quad('glow', 10.985, 3.14, zl, 2.2, 0.62, HALF, 0x0c0d10); K.quad('sign' + all.page, 10.99, 3.14, zl, 0.52 * all.a, 0.52, HALF, 0xffffff, all.uv); }
  K.quad('glow', 10.985, 3.14, -4.2, 2.2, 0.62, HALF, 0x0c0d10); K.quad('sign' + closed.page, 10.99, 3.14, -4.2, 1.5, 0.47, HALF, 0xffffff, closed.uv);
  signBoard(K, atlas, 14.12, 4.5, 0, HALF, [['up', 'passport', 'Pasaport Kontrolü', 'Passport Control'], ['up', 'gate', 'Kapılar 201–212', 'Gates 201–212']], { rowH: 0.92, back: false });
  S.poi('pass', 'passport_out', 'Pasaport Kontrolü', 10.9, 0, 1.6, { to: 'after_passport' });
  S.poi('pass2', 'passport_out', 'Pasaport Kontrolü', 10.9, 4.2, 1.6, { to: 'after_passport' });
  S.npc(0, 'officer', 'landside', 9.7, -2.1, 0, { anim: 'sit', y: 0.3 }); S.npc(0, 'officer', 'landside', 9.7, 2.1, 0, { anim: 'sit', y: 0.3 });   // on the booth's raised floor
  // the room between passport control and security
  for (const s of [-1, 1]) K.box('matte', 4.25, 0, s * 9.75, 7.5, 4.4, 0.3, COL.panel);
  K.quad('matte', 4.25, 4.4, 0, 7.5, 19.2, 0, COL.white, null, { rx: HALF });
  for (const z of [-6, 0, 6]) for (const x of [2.6, 5.8]) K.quad('glow', x, 4.39, z, 1.2, 1.2, 0, 0xfff6e8, null, { rx: HALF });
  barrier(K, 2.3, -1.25, 5.3, -1.25, 2); barrier(K, 2.0, 1.3, 2.0, 4.0, 1, COL.red);
  S.spawns.after_passport = { x: 6.3, z: 0, rot: -HALF };
});

// ---------------------------------------------------------------- security line, the room behind it, the screen wall
SAW_PARTS.push(function security(S) {
  const { K, nav, atlas } = S; K.zone = 'C';
  // an opaque partition with two walk-through arches and two x-ray machines; the south lane is closed
  const wall = (a, b, y0, y1) => K.box('matte', 0.5, y0, (a + b) / 2, 0.3, y1 - y0, Math.abs(b - a), COL.panel);
  wall(-9.9, -3.85, 0, 4.4); wall(3.85, 9.9, 0, 4.4); wall(-1.55, 1.55, 0, 4.4);
  for (const s of [-1, 1]) {
    const zx = s * 3.35, lamp = s < 0 ? 0x2fd36b : 0xe03a32;
    wall(s * 2.45, s * 2.85, 0, 4.4); wall(s * 1.55, s * 2.45, 2.15, 4.4); wall(s * 2.85, s * 3.85, 1.55, 4.4);
    K.box('matte', 0.5, 0, zx, 2.6, 0.72, 0.98, 0xd5d9dd, { ao: 0.2 }); K.box('matte', 0.5, 0.8, zx, 2.6, 0.75, 0.98, 0xe4e7ea);          // x-ray machine
    K.quad('matte', 1.805, 1.08, zx, 0.72, 0.5, HALF, COL.black); K.quad('matte', -0.805, 1.08, zx, 0.72, 0.5, -HALF, COL.black);
    K.box('metal', 3.1, 0.6, zx, 2.6, 0.15, 0.9, COL.steel); K.box('metal', -2.2, 0.6, zx, 2.8, 0.15, 0.9, COL.steel);
    for (const x of [-3.4, -1.1, 2.1, 4.2]) K.box('metal', x, 0, zx, 0.08, 0.6, 0.8, COL.steel);
    K.quad('belt', 0.4, 0.757, zx, 0.7, 8.0, HALF, 0xffffff, [0, 0, 1, 8], { rx: -HALF });
    for (const x of [2.5, 3.6, -2.5]) K.box('matte', x, 0.76, zx, 0.55, 0.1, 0.42, 0x7d848b);
    for (const z of [s * 1.6, s * 2.4]) K.box('matte', 0.5, 0, z, 0.62, 2.15, 0.1, 0xdfe2e5);                                            // metal detector arch
    K.box('matte', 0.5, 2.05, s * 2.0, 0.62, 0.1, 0.9, 0xdfe2e5); K.quad('glow', 0.815, 1.9, s * 1.6, 0.07, 0.22, HALF, lamp);
    nav.fill(-3.65, zx - 0.5, 4.45, zx + 0.5, 5);
  }
  signBoard(K, atlas, 0.66, 2.55, 0, HALF, [[null, 'security', 'Güvenlik Kontrolü', 'Security Check']], { rowH: 0.8, back: false });
  S.poi('sec', 'security', 'Güvenlik Kontrolü', 1.75, -2.0, 1.4, { to: 'airside' });
  S.npc(0, 'security', 'after_passport', 1.5, -0.75, HALF);
  // the room where people collect their things, then the way out to the lounge
  for (const s of [-1, 1]) {
    K.box('matte', -2.95, 0, s * 9.75, 6.6, 4.4, 0.3, COL.panel); K.box('matte', -6.2, 0, s * 6.2, 0.4, 12.6, 7.4, COL.panel);
    K.box('metal', -3.0, 0, s * 6.3, 2.6, 0.78, 0.8, COL.steel, { ao: 0.25 }); K.block(-4.3, s * 6.3 - 0.4, -1.7, s * 6.3 + 0.4);
  }
  K.box('matte', -6.2, 3.0, 0, 0.4, 9.6, 5.0, COL.panel);
  K.quad('matte', -2.95, 4.4, 0, 6.6, 19.8, 0, COL.white, null, { rx: HALF });
  for (const z of [-6, 0, 6]) K.quad('glow', -2.9, 4.39, z, 1.2, 1.2, 0, 0xfff6e8, null, { rx: HALF });
  bench(K, -3.0, 8.85, PI, 4, (n, sx, sz) => { const [wx, wz] = K.pt(sx, sz); S.seat(wx, wz, K.yaw); });
  signBoard(K, atlas, -5.98, 3.06, 0, HALF, [['up', 'gate', 'Kapılar 201–212', 'Gates 201–212'], ['up', 'bag', 'Duty Free', null]], { rowH: 0.6, back: false });
  S.spawns.airside = { x: -1.3, z: -2.0, rot: -HALF };
  // free-standing wall in front of the way out: directions on this side, the departure board on the lounge side
  K.box('matte', -9.6, 0, 0, 0.3, 3.8, 12, COL.panel2); nav.fill(-9.75, -6, -9.45, 6, 5);
  signBoard(K, atlas, -9.44, 0.5, 0, HALF, [['up', 'gate', 'Kapı 207', 'Gate 207'], ['left', 'gate', 'Kapılar 203 · 205', 'Gates 203 · 205'], ['right', 'gate', 'Kapılar 209 · 211', 'Gates 209 · 211'],
    ['left', 'cafe', 'Kafe', 'Café'], ['left', 'wc', 'Tuvaletler', 'Toilets'], ['right', 'bag', 'Duty Free', null]], { rowH: 0.52, back: false });
  K.box('matte', -9.78, 0.62, 0, 0.1, 3.0, 6.7, COL.black);
  K.quad('board', -9.835, 2.12, 0, 6.4, 2.8, -HALF, 0xffffff, [0, 0, 1, 1]);
  S.poi('board_air', 'board', 'Uçuş Bilgi Ekranı', -11.8, 0, 2.2);
});

// ---------------------------------------------------------------- airside lounge: roof, glass to the apron, gates, seats, shops
SAW_PARTS.push(function airside(S) {
  const { K, nav, atlas } = S; K.zone = 'A';
  const roof = K.b('roof'), glass = K.b('glass'), XW = -37.6;
  for (let k = -7; k <= 6; k++) roofStrip(roof, -39.6, -5.6, yA, 6.5 * k + 1, 6.5 * k + 5.5, 10, 1.5);
  roofStrip(roof, -39.6, -5.6, yA, -48.8, -46.5, 10, 1.5); roofStrip(roof, -39.6, -5.6, yA, 46.5, 48.8, 10, 1.5);
  for (let k = -7; k <= 7; k++) roofStrip(glass, -39.6, -5.6, yA, 6.5 * k - 1, 6.5 * k + 1, 6, 1);
  for (let i = 0; i <= 10; i++) { const x = XW + 31 * i / 10; K.tube('matte', x, yA(x) - 0.09, -48.4, x, yA(x) - 0.09, 48.4, 0.07, COL.white, 4); }
  K.box('matte', -39.6, yA(-39.6) - 0.4, 0, 0.3, 0.5, 97.6, COL.white);
  const tr = trussGeometry(XW, -6.6, yA, 10, 2.0, 0.8);
  S.inst('A', tr.geo, 'matte', 14, (i, m) => m.makeTranslation(0, 0, 6.5 * (i - 7) + 3.25), { name: 'trusses' });
  for (let k = -7; k <= 6; k++) { const z = 6.5 * k + 3.25; K.cyl('matte', XW, 0, z, 0.22, yA(XW) - 0.3, COL.white, 12, { ao: 0.1 }); K.block(XW - 0.3, z - 0.3, XW + 0.3, z + 0.3); }
  // glass to the apron (west), in stretches between the gate portals, and the two gable ends
  let z0 = -48;
  for (const zg of [...GATE_Z].sort((a, b) => a - b).concat([null])) {
    const z1 = zg === null ? 48 : zg - 2.2;
    curtain(K, 'z', -38, z0, z1, () => 12.5, Math.max(1, Math.round((z1 - z0) / 3.2)));
    K.box('matte', -37.84, 0, (z0 + z1) / 2, 0.3, 0.3, z1 - z0, COL.panel2);
    if (zg !== null) { curtain(K, 'z', -38, zg - 2.2, zg + 2.2, () => 12.5, 1, 3.3); z0 = zg + 2.2; }
  }
  curtain(K, 'x', 48, -38, -6.4, yA, 10); curtain(K, 'x', -48, -38, -6.4, yA, 10);
  // east wall: duty free, the way in from security (built with it), café, toilets, bookshop
  const EAST = [[-36, -29.4, 'perfume'], [-29.4, -22.8, 'perfume'], [-22.8, -16.2, 'sweets'], [-16.2, -11, 'souvenir'],
    [11, 24.2, 'cafe', 'Kahve Durağı', '#243b38', '#ffffff'], [24.2, 30.8, 'kitchen', 'Simit Fırını', '#8a5a1c', '#ffffff'], [38.6, 45.2, 'books', 'Kitap · Dergi', '#3b2f25', '#ffffff']];
  for (const e of EAST) shopFront(S, -6.4, -1, e[0] + 0.15, e[1] - 0.15, 0, 3.3, e[2], e[3] || 'DUTY FREE', e[4] || '#0c0d10', e[5] || '#ffd200', 1.3);
  for (const [a, b] of [[-48, -36], [-11, -9.9], [9.9, 11], [30.8, 38.6], [45.2, 48]]) K.box('matte', -6.2, 0, (a + b) / 2, 0.4, 4.6, b - a, COL.panel);
  for (const s of [-1, 1]) { K.box('matte', -6.2, 4.6, s * 28.95, 0.4, 8.0, 38.1, COL.panel); K.box('matte', -5.4, 0, s * 28.95, 0.3, 4.6, 38.1, COL.dark); }
  for (const z of [33.4, 36.0]) { K.box('matte', -6.43, 0, z, 0.06, 2.15, 0.95, COL.navy); K.box('metal', -6.48, 1.0, z - 0.36, 0.03, 0.14, 0.04, COL.chrome); }
  signBoard(K, atlas, -6.42, 3.3, 34.7, -HALF, [[null, 'wc', 'Tuvaletler', 'Toilets']], { rowH: 0.85, back: false });
  S.poi('wc_air', 'wc', 'Tuvaletler', -7.5, 34.7, 1.6);
  // five gates: portal with sliding doors, number, desk with a screen, a lane of barriers
  const leaf = new Batch().add(G.box(), new M4().makeScale(0.06, 2.44, 1.3), 0x2b3c50).geometry(), dm = new M4();
  const doors = S.inst('A', leaf, 'metal', 10, (i, m) => m.makeTranslation(-37.95, 1.22, GATE_Z[i >> 1] + (i & 1 ? 0.655 : -0.655)), { name: 'gate doors' });
  const open = GATES.map(() => 0), want = GATES.map(() => 0);
  S.api.openGate = (g, on = true, instant = false) => { const i = GATES.indexOf(+g); if (i < 0) return; want[i] = on ? 1 : 0; if (instant) open[i] = on ? 0.999 : 0.001; };
  S.tick.push(dt => {
    let moved = false;
    for (let i = 0; i < GATES.length; i++) {
      if (open[i] === want[i]) continue;
      open[i] = want[i] > open[i] ? Math.min(1, open[i] + Math.max(dt, 0.001) / 1.6) : Math.max(0, open[i] - Math.max(dt, 0.001) / 1.6); moved = true;
      for (const s of [-1, 1]) doors.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), dm.makeTranslation(-37.95, 1.22, GATE_Z[i] + s * (0.655 + 1.24 * open[i])));
    }
    if (moved) doors.instanceMatrix.needsUpdate = true;
  });
  GATES.forEach((g, gi) => {
    const zg = GATE_Z[gi], nc = boxCell(atlas, String(g), SIGN.box, '#ffffff', 256, 160, 120);
    for (const s of [-1, 1]) K.box('matte', -38, 0, zg + s * 1.75, 0.5, 3.3, 0.9, COL.panel);
    K.box('matte', -38, 2.5, zg, 0.5, 0.8, 2.6, COL.panel);
    K.quad('sign' + nc.page, -37.74, 2.9, zg, 1.12, 0.7, HALF, 0xffffff, nc.uv);
    K.box('matte', -35.4, 0, zg + 3.2, 0.6, 1.1, 1.7, COL.desk, { ao: 0.2 }); K.box('matte', -35.4, 1.1, zg + 3.2, 0.66, 0.04, 1.76, COL.top);
    K.box('matte', -35.094, 0.5, zg + 3.2, 0.012, 0.12, 1.7, COL.red);
    K.block(-36.0, zg + 2.3, -35.05, zg + 4.3);
    K.cyl('metal', -35.9, 0, zg + 4.2, 0.05, 2.25, COL.steel, 6); K.box('matte', -35.9, 2.2, zg + 3.3, 0.1, 0.64, 1.86, COL.black);
    K.quad('gate', -35.845, 2.52, zg + 3.3, 1.74, 0.578, HALF, 0xffffff, cellUV(gi));
    barrier(K, -37.2, zg - 1.45, -34.4, zg - 1.45, 2); barrier(K, -37.2, zg + 1.45, -34.4, zg + 1.45, 2);
    signBoard(K, atlas, -34.2, 3.5, zg - 2.6, 0, [[null, 'gate', 'Kapı ' + g, 'Gate ' + g]], { rowH: 0.8, rods: yA(-34.2) - 0.1 });
    S.poi('gate' + g, 'gate', 'Kapı ' + g, -36.3, zg, 1.5, { gate: String(g) });
    S.npc(0, 'agent', 'airside', -36.25, zg + 3.2, HALF);
  });
  // metal beam seats in blocks south of each gate; the row at the glass faces the apron
  [[5.2, 3], [24.7, 3], [-14.3, 3], [-33.8, 3], [44.3, 1], [-47.2, 1]].forEach(([zs, nb], bi) => {
    const len = nb * 2.9 + (nb - 1) * 0.85;
    K.quad('matte', -33.2, 0.012, zs + len / 2, 7.4, len + 1.0, 0, COL.carpet, null, { rx: -HALF });
    S.carpets.push([-36.9, zs - 0.5, -29.5, zs + len + 0.5]);
    for (let k = 0; k < nb; k++) [[-35.9, -HALF], [-35.0, HALF], [-31.4, -HALF], [-30.5, HALF]].forEach(([x, ry], row) => {
      bench(K, x, zs + 1.45 + k * 3.75, ry, 5, (n, sx, sz) => {
        const [wx, wz] = K.pt(sx, sz), key = bi * 31 + k * 7 + row * 13 + n * 5;
        if (bi === 0 && row === 1 && k === 1 && (n === 1 || n === 3)) S.npc(3, 'seated', 'airside', wx, wz, K.yaw, { y: 0, data: { suitcase: n === 1 } });
        else if (key % 19 === 4) S.npc(3, 'seated', 'airside', wx, wz, K.yaw, { y: 0 });
        else S.seat(wx, wz, K.yaw, row === 0);
      });
    });
  });
  // duty free: shelves on the floor, a black portal with the name, a till
  for (const z of [-31.5, -24.5, -17.5]) for (const x of [-14.6, -10.4]) {
    K.box('matte', x, 0, z, 0.9, 1.5, 3.4, 0xf2efe8, { ao: 0.2 }); K.box('matte', x, 1.5, z, 1.0, 0.05, 3.5, COL.top);
    for (const s of [-1, 1]) K.quad('shop', x + s * 0.456, 0.82, z, 3.3, 1.3, s * HALF, 0xffffff, shopUV(x < -12 ? 'perfume' : 'sweets'));
    K.block(x - 0.45, z - 1.7, x + 0.45, z + 1.7);
  }
  const df = boxCell(atlas, 'DUTY FREE', '#0c0d10', '#ffd200', 640, 128, 100);
  for (const z of [-36.2, -10.8]) { K.box('matte', -17.4, 0, z, 0.5, 4.0, 0.5, COL.black); K.block(-17.65, z - 0.25, -17.15, z + 0.25); }
  K.box('matte', -17.4, 3.2, -23.5, 0.42, 0.8, 25.4, COL.black);
  for (const z of [-31.5, -23.5, -15.5]) { K.quad('glow', -17.612, 3.6, z, 3.4, 0.7, -HALF, 0x0c0d10); K.quad('sign' + df.page, -17.616, 3.6, z, 3.2, 0.64, -HALF, 0xffffff, df.uv); }
  K.box('matte', -12.5, 0, -12.4, 2.6, 1.0, 0.8, COL.black, { ao: 0.2 }); K.box('matte', -12.0, 1.0, -12.4, 0.36, 0.3, 0.3, COL.dark); K.block(-13.8, -12.8, -11.2, -12.0);
  S.poi('duty', 'dutyfree', 'Duty Free', -12.5, -13.7, 1.7);
  S.npc(3, 'staff', 'airside', -12.5, -11.6, PI, { data: { look: { uniform: 'airline' } } });
  // café with tables, a snack kiosk, a charging desk
  K.box('wood', -9.0, 0, 17.6, 0.7, 1.1, 11.0, 0xffffff, { uv: 1.6, ao: 0.2 }); K.box('matte', -9.0, 1.1, 17.6, 0.82, 0.04, 11.1, COL.top);
  K.box('matte', -9.0, 1.14, 14.5, 0.5, 0.1, 1.9, 0xd9b77a); K.box('glass', -9.0, 1.14, 14.5, 0.6, 0.42, 2.0); K.box('matte', -8.95, 1.14, 19.2, 0.3, 0.28, 0.36, COL.black);
  nav.fill(-9.4, 11.9, -6.45, 23.3, 5);
  S.npc(0, 'barista', 'airside', -7.7, 17.6, -HALF);
  S.poi('cafe_air', 'cafe', 'Kafe', -10.5, 17.6, 1.6);
  [[-13.4, 12.8], [-13.4, 21.6], [-13.4, 25.4], [-13.4, 29.2], [-16.6, 12.8], [-16.6, 16.6], [-16.6, 20.4], [-16.6, 24.2], [-16.6, 28]].forEach(([x, z], k) => {
    cafeTable(K, x, z);
    for (const s of [-1, 1]) {
      const cx = x + s * 0.68, ry = -s * HALF; cafeChair(K, cx, z, ry);
      if ((k === 5 && s > 0) || (k === 2 && s < 0)) S.npc(3, 'seated', 'airside', cx, z, ry, { y: 0 }); else S.seat(cx, z, ry);
    }
  });
  K.at(-20.5, 0, 34.5, -HALF, () => {                                         // snack kiosk, front to the west
    K.box('matte', 0, 0, -0.1, 3.4, 2.5, 1.5, 0xf2efe8, { ao: 0.15 }); K.box('matte', 0, 2.5, 0.15, 3.7, 0.5, 2.2, COL.red);
    K.quad('shop', 0, 1.3, 0.656, 3.2, 1.6, 0, 0xffffff, shopUV('market')); K.box('matte', 0, 0, 0.75, 3.4, 0.45, 0.2, COL.dark);
    const nm = boxCell(atlas, 'BÜFE · KIOSK', '#d22630', '#ffffff', 448, 100, 66); K.quad('glow', 0, 2.75, 1.256, 3.7, 0.5, 0, COL.red); K.quad('sign' + nm.page, 0, 2.75, 1.26, 1.9, 0.42, 0, 0xffffff, nm.uv);
    K.block(-1.75, -0.9, 1.75, 0.9);
  });
  S.poi('kf', 'kiosk_food', 'Büfe', -22.4, 34.5, 1.6);
  K.box('matte', -19.5, 0, 9.3, 0.7, 1.05, 2.6, COL.desk, { ao: 0.2 }); K.box('matte', -19.5, 1.05, 9.3, 0.78, 0.04, 2.7, COL.top);
  for (const z of [8.5, 9.3, 10.1]) K.box('matte', -19.5, 1.09, z, 0.16, 0.07, 0.1, COL.black);
  K.block(-19.9, 7.95, -19.1, 10.65);
  signBoard(K, atlas, -19.5, 2.5, 9.3, -HALF, [[null, 'charge', 'Şarj Noktası', 'Charging Point']], { rowH: 0.6, rods: yA(-19.5) - 0.1 });
  S.poi('charge', 'charge', 'Şarj Noktası', -20.5, 9.3, 1.4);
  // signs over the walkway (readers walk north or south)
  const over = (z, ry, rows) => signBoard(K, atlas, -22.5, 3.6, z, ry, rows, { rowH: 0.6, back: false, rods: ry === PI ? yA(-22.5) - 0.1 : 0 });
  over(8.07, PI, [['up', 'gate', 'Kapılar 203 · 205', 'Gates 203 · 205'], ['left', 'cafe', 'Kafe', 'Café'], ['left', 'wc', 'Tuvaletler', 'Toilets']]);
  over(8.2, 0, [['up', 'gate', 'Kapılar 207 · 209 · 211', 'Gates 207 · 209 · 211'], ['right', 'bag', 'Duty Free', null]]);
  over(-8.07, 0, [['up', 'gate', 'Kapılar 209 · 211', 'Gates 209 · 211'], ['right', 'bag', 'Duty Free', null]]);
  over(-8.2, PI, [['up', 'gate', 'Kapılar 203 · 205 · 207', 'Gates 203 · 205 · 207'], ['left', 'cafe', 'Kafe', 'Café'], ['left', 'wc', 'Tuvaletler', 'Toilets']]);
  for (const [x, z] of [[-7.3, -40], [-7.3, -45.5], [-7.3, 46.6], [-18.5, 31], [-24, -6], [-24, 22], [-24, -22], [-11.5, 9.6], [-11.5, -9.6]]) plant(K, x, z);
});

// ---------------------------------------------------------------- apron (5.5 m below the lounge): aircraft, jet bridges, vehicles
SAW_PARTS.push(function apron(S) {
  const { K } = S; K.zone = 'A';
  const Y = -5.5, flat = (x, y, z, w, d, col, tile) => K.quad(tile ? 'conc' : 'matte', x, y, z, w, d, 0, col, tile || null, { rx: -HALF });
  flat(-700, Y - 0.06, 0, 1400, 3000, COL.grass);
  flat(-84, Y, 0, 92, 420, 0xffffff, 7.5);                                                 // concrete apron, x -130..-38
  flat(-143, Y + 0.01, 0, 26, 900, COL.asphalt); flat(-143, Y + 0.02, 0, 0.35, 900, COL.yellow);          // taxiway
  flat(-250, Y + 0.01, 0, 45, 2400, 0x3c3e42);                                              // runway
  for (let z = -600; z <= 600; z += 60) flat(-250, Y + 0.02, z, 0.9, 30, 0xe8e8e8);
  flat(-47, Y + 0.012, 0, 10, 300, 0x55585c);                                               // service road along the building
  for (const x of [-52, -42]) flat(x, Y + 0.02, 0, 0.2, 300, 0xf2f2f2);
  K.box('matte', -38.4, Y, 0, 0.7, 5.5, 97, 0x8f9498);                                      // the lower storey under the lounge
  S.mats.plane = std({ vertexColors: true, roughness: 0.42, metalness: 0.05 });
  const stands = [[-72.8, GATE_Z[0] + 6.5, HALF], [-72.8, GATE_Z[2] + 6.5, HALF], [-72.8, GATE_Z[4] + 6.5, HALF], [-143, -120, PI]];
  S.inst('A', aircraftGeometry(), S.mats.plane, stands.length, (i, m) => m.makeRotationY(stands[i][2]).setPosition(stands[i][0], Y + 3.8, stands[i][1]), { name: 'aircraft' });
  GATE_Z.forEach(zg => {                                                                    // a jet bridge at every gate
    K.cyl('matte', -40.3, -0.35, zg, 1.75, 3.15, 0xe2e5e8, 14); K.cyl('matte', -40.3, Y, zg, 0.4, 5.2, 0x9aa0a6, 8);
    K.quad('matte', -38.56, 1.25, zg, 2.7, 2.5, HALF, 0x15181c);
    beam(K, 'matte', [-41.6, 1.2, zg], [-58.4, -1.0, zg + 2.2], 2.3, 2.5, 0xe2e5e8);
    beam(K, 'matte', [-41.6, 1.45, zg], [-58.4, -0.75, zg + 2.2], 2.34, 0.6, 0x26303c);
    K.box('matte', -59.7, -2.35, zg + 2.9, 3.0, 2.7, 3.0, 0xd9dde1); K.box('matte', -59.7, -2.2, zg + 4.45, 2.3, 2.3, 0.5, 0x23272c);
    K.box('matte', -57.6, Y, zg + 2.1, 0.5, 3.3, 0.5, 0x9aa0a6); K.box('matte', -57.6, Y, zg + 2.1, 0.9, 0.7, 2.4, 0x2a2d31);
  });
  const cart = (x, z, col) => { K.box('matte', x, Y + 0.35, z, 2.6, 1.3, 1.5, col, { ao: 0.2 }); K.box('matte', x, Y, z, 2.2, 0.4, 1.2, 0x1d1f22); };
  for (const st of stands.slice(0, 3)) {
    const zc = st[1];
    flat(-92, Y + 0.02, zc, 76, 0.3, COL.yellow); flat(-58.6, Y + 0.02, zc, 0.3, 4, COL.yellow);
    K.box('matte', -62, Y, zc + 9, 3.0, 1.5, 1.7, 0xf0c21c, { ao: 0.2 }); K.box('matte', -62.6, Y + 1.5, zc + 9, 1.2, 0.7, 1.5, 0x2b2f34);         // tug with carts
    for (let k = 0; k < 3; k++) cart(-66.2 - k * 3.2, zc + 9, k === 1 ? 0x3d5a80 : 0xa9afb5);
    K.box('matte', -78, Y, zc - 12, 6.5, 2.6, 2.4, 0xf4f5f6, { ao: 0.15 }); K.box('matte', -74.2, Y, zc - 12, 1.8, 2.1, 2.3, COL.red);              // service truck
  }
  K.cyl('matte', -190, Y, 140, 3.2, 44, 0xd9dcdf, 10); K.cyl('matte', -190, Y + 44, 140, 5.5, 5, 0x2a3440, 10); K.cyl('matte', -190, Y + 49, 140, 6.2, 0.8, 0xd9dcdf, 10);   // tower
  K.box('matte', -330, Y, -170, 70, 17, 100, 0xbfc4c8); K.box('matte', -340, Y, 60, 60, 14, 80, 0xc9ccce);                                        // hangars far off
});

// ---------------------------------------------------------------- kerb outside the east facade, and the ends of the building
SAW_PARTS.push(function kerb(S) {
  const { K } = S; K.zone = 'L';
  const flat = (x, y, z, w, d, col, tile) => K.quad(tile ? 'conc' : 'matte', x, y, z, w, d, 0, col, tile || null, { rx: -HALF });
  flat(59.5, -0.02, 0, 11, 130, 0xffffff, 3);                                               // pavement, x 54..65
  K.box('matte', 65.1, -0.16, 0, 0.3, 0.15, 130, 0x9a9a96);
  flat(72, -0.15, 0, 14, 170, COL.asphalt);                                                 // drop-off road on the upper level
  for (let z = -60; z <= 60; z += 8) flat(72, -0.14, z, 0.18, 3.2, 0xe9e9e9);
  K.box('matte', 79.2, -0.15, 0, 0.35, 1.25, 170, 0xb5b6b1);
  flat(400, -9.5, 0, 640, 1600, 0x7d8470);                                                  // lower land beyond
  K.box('matte', 122, -9.5, -8, 46, 13.5, 110, 0xc0c4c7); for (const y of [-6.3, -2.9, 0.5]) K.box('matte', 98.9, y, -8, 0.2, 1.5, 110, 0x4a4f55);    // car park
  const car = (x, z, col, len = 4.3, h = 0.72) => { K.box('matte', x, -0.15, z, 1.7, 0.3, len - 0.5, 0x1b1c1e); K.box('matte', x, 0.1, z, 1.8, h, len, col); K.box('matte', x, 0.1 + h, z - 0.2, 1.6, 0.58, len * 0.52, 0x27313b); };
  for (const z of [-12, -6.3, 7.4, 13.1]) car(66.3, z, 0xf2c21a);                             // taxis at the kerb
  car(66.3, -31, 0xe9eaec); car(69.9, 21, 0x7c8794); car(73.6, -3, 0x2f3d55);
  K.box('matte', 66.6, -0.15, 34, 2.5, 0.35, 11, 0x1b1c1e); K.box('matte', 66.6, 0.2, 34, 2.55, 2.9, 11.6, 0xeef0f1); K.box('matte', 66.6, 1.5, 34, 2.59, 1.0, 10.8, 0x27313b);   // airport bus
  // both ends of the terminal: a forecourt and the next wing, seen through the gable glass from either hall
  K.zone = 'C';
  for (const s of [-1, 1]) {
    flat(22, -0.03, s * 63.2, 126, 30, 0xffffff, 3);
    K.box('matte', 8, -5.5, s * 108.4, 96, 17.5, 60, 0xdfe2e4); for (const y of [0.6, 4.6, 8.4]) K.box('matte', 8, y, s * 78.3, 94, 1.7, 0.2, 0x3b4651);
    for (const x of [-28, -10, 22, 40]) { K.cyl('matte', x, 0, s * 60, 0.16, 2.6, 0x5b4a3a, 6); K.ball('matte', x, 4.3, s * 60, 3.4, 4.2, 3.4, COL.green, { ao: 0.35 }); }
  }
});

// ---------------------------------------------------------------- people
SAW_PARTS.push(function people(S) {
  const P = S.people, L = 'landside', A = 'airside';
  S.npc(0, 'agent', L, 42.55, -8.4, HALF, { last: true });                                   // information desk
  // staff in the order they matter when the engine's cap cuts the list: ticket sales, check-in (C and D first), passport,
  // security, gates, cafés, information
  const k0 = s => (s.last ? 9 : s.role === 'agent' && s.zone === L ? (s.anim === 'sit' ? 0 : 1 + Math.abs(s.z) / 100) : s.role === 'officer' ? 2 : s.role === 'security' ? 3 : s.role === 'agent' ? 4 : 5);
  P[0].sort((a, b) => k0(a) - k0(b));
  // the first view: a family reading the board, someone waiting at check-in C and D. npcs.js ranks role 'family' right
  // after the staff, so the people who must not be cut use that role with their own animation.
  S.npc(1, 'family', L, 42.0, -1.0, -HALF, { data: { age: 'adult' } }); S.npc(1, 'family', L, 41.7, -2.2, -HALF, { data: { age: 'adult', backpack: true } });
  S.npc(1, 'family', L, 42.6, -1.65, -HALF, { data: { age: 'child' } });
  S.npc(1, 'family', L, 29.0, 1.15, 0, { anim: 'queue', data: { suitcase: true } });
  S.npc(1, 'family', L, 29.3, -1.15, PI, { anim: 'queue', data: { suitcase: true } });
  // walkers: straight legs on free floor (checked by test/air_view.html)
  S.npc(2, 'passenger', L, 46.5, -10, 0, { anim: 'walk', path: [[46.5, -10], [46.5, 12]], data: { suitcase: true, fromStart: true } });   // crosses in front of the start
  S.npc(2, 'passenger', A, -25.5, -38, 0, { anim: 'walk', path: [[-25.5, -38], [-25.5, 38]], data: { suitcase: true } });
  S.npc(2, 'passenger', L, 38, 0.3, -HALF, { anim: 'walk', path: [[38, 0.3], [16, 0.3]], data: { suitcase: true } });
  S.npc(2, 'passenger', A, -13, 3.5, -HALF, { anim: 'walk', path: [[-13, 3.5], [-27, 3.5], [-27, -17]], data: { suitcase: false } });
  S.npc(2, 'passenger', L, 50, 24, -HALF, { anim: 'walk', path: [[50, 24], [37, 24.5], [37, 12.3]], data: { suitcase: true } });
  S.npc(2, 'passenger', L, 15.5, -40, 0, { anim: 'walk', path: [[15.5, -40], [15.5, -12]], data: { suitcase: false } });
  // suitcases riding the collector belts of the open islands towards the tail housing
  const belts = S.bagBelts, NB = belts.length * 2, tint = [0x2b3a55, 0x8a2f2f, 0x3c3f44, 0x566b4a, 0x7b5a36, 0x444a66];
  if (NB) {
    const bag = new Batch().add(G.box(), new M4().makeScale(0.68, 0.26, 0.44), 0xffffff).add(G.box(), new M4().makeScale(0.2, 0.03, 0.05).setPosition(0, 0.14, 0), 0x333333).geometry(), bm = new M4(), c = new THREE.Color();
    const bags = S.inst('L', bag, 'matte', NB, () => {}, { name: 'belt bags' });
    for (let i = 0; i < NB; i++) bags.setColorAt(i, c.setHex(tint[i % tint.length]));
    let bt = 0;
    S.tick.push(dt => {
      if (!S.zones.L.visible) return;
      bt += dt;
      for (let i = 0; i < NB; i++) {
        const b = belts[i >> 1], len = b[0] - b[1], u = (bt * 0.32 + i * 3.7 + (i & 1) * 4.1) % len;
        bags.setMatrixAt(i, bm.makeRotationY((i % 3) * 0.2 - 0.2).setPosition(b[0] - u, 0.555, b[2]));
      }
      bags.instanceMatrix.needsUpdate = true;
    });
  }
  // everyone else, landside and airside by turns
  const land = P[3].filter(s => s.zone !== A), air = P[3].filter(s => s.zone === A), add = (list, role, zone, x, z, rot, o) => { const s = S.npc(3, role, zone, x, z, rot, o); P[3].pop(); list.push(s); };
  add(land, 'queue', L, 29.0, 14.0, 0, { data: { suitcase: true } }); add(land, 'queue', L, 29.0, -14.0, PI, { data: { suitcase: true } });
  add(land, 'passenger', L, 42.4, 8.8, -HALF, { data: { backpack: true } });               // at a kiosk
  add(land, 'talk', L, 45, -16.4, 0); add(land, 'talk', L, 45, -15.4, PI);
  add(land, 'passenger', L, 40.6, 2.7, -HALF, { anim: 'look_up', data: { suitcase: true } });
  add(land, 'queue', 'after_passport', 4.0, -2.0, -HALF); add(land, 'queue', L, 29.0, 27.0, 0, { data: { suitcase: true } });
  add(land, 'queue', L, 12.3, 0.3, -HALF, { data: { backpack: true } });                    // waiting at passport control
  add(air, 'passenger', A, -12.7, -1.7, HALF, { anim: 'look_up' }); add(air, 'talk', A, -22.0, 12.0, HALF); add(air, 'talk', A, -21.0, 12.0, -HALF);
  add(air, 'queue', A, -33.5, 19.5, -HALF, { data: { suitcase: true } }); add(air, 'passenger', A, -20.6, 10.6, HALF, { data: { backpack: true } });
  P[3].length = 0;
  for (let i = 0; i < Math.max(land.length, air.length); i++) { if (land[i]) P[3].push(land[i]); if (air[i]) P[3].push(air[i]); }
  // the spots that can be seen from a zone (or spawn name), in the same order: lets the engine fill its cap with people
  // of the half the player is in. Every spot carries `zone` and `prio`.
  S.api.npcSpotsAt = at => {
    const all = [].concat(...P), z = at === 'airside' ? [A, 'after_passport'] : at === 'after_passport' ? null : [L, 'after_passport'];
    return z ? all.filter(s => z.includes(s.zone)) : all;
  };
});

// ====================================================================== arrivals of the destination airports
const ARR_T = {
  nl: { arr: 'Aankomst', bag: 'Bagage', exit: 'Uitgang', train: 'Treinen', bus: 'Bussen', taxi: 'Taxi', wc: 'Toiletten', hi: 'Welkom in', city: 'Centrum' },
  da: { arr: 'Ankomst', bag: 'Bagageudlevering', exit: 'Udgang', train: 'Tog · Metro', bus: 'Busser', taxi: 'Taxa', wc: 'Toiletter', hi: 'Velkommen til', city: 'Centrum' },
  fr: { arr: 'Arrivées', bag: 'Bagages', exit: 'Sortie', train: 'Trains', bus: 'Bus', taxi: 'Taxis', wc: 'Toilettes', hi: 'Bienvenue à', city: 'Centre-ville' },
  de: { arr: 'Ankunft', bag: 'Gepäckausgabe', exit: 'Ausgang', train: 'Züge', bus: 'Busse', taxi: 'Taxi', wc: 'Toiletten', hi: 'Willkommen in', city: 'Stadtzentrum' },
};
const ARR_EN = { arr: 'Arrivals', bag: 'Baggage reclaim', exit: 'Exit', train: 'Trains', bus: 'Buses', taxi: 'Taxi', wc: 'Toilets', hi: 'Welcome to', city: 'City centre' };
const ARR_CITY = { AMS: ['Amsterdam', 'Amsterdam'], CPH: ['København', 'Copenhagen'], BRU: ['Bruxelles', 'Brussels'], BER: ['Berlin', 'Berlin'], CDG: ['Paris', 'Paris'] };
const ARR_LANG = { AMS: 'nl', CPH: 'da', BRU: 'fr', BER: 'de', CDG: 'fr' };
/** Baggage carousel: a flat belt on a stadium-shaped track. L straight length, R radius of the belt's centre line. */
const CAR = { L: 8, R: 1.65, RI: 1.1, RO: 2.2, Y: 0.44 }; CAR.P = 2 * CAR.L + TAU * CAR.R;
/** out = [x, z, yaw] of the point s metres along the belt (clockwise seen from above, from the north end of the east side), r metres from the axis. */
function carouselAt(cx, cz, s, r, out) {
  const { L, R, P } = CAR; s = ((s % P) + P) % P;
  if (s < L) { out[0] = cx + r; out[1] = cz - L / 2 + s; out[2] = 0; return out; }
  s -= L;
  if (s < PI * R) { const a = s / R; out[0] = cx + r * Math.cos(a); out[1] = cz + L / 2 + r * Math.sin(a); out[2] = -a; return out; }
  s -= PI * R;
  if (s < L) { out[0] = cx - r; out[1] = cz + L / 2 - s; out[2] = PI; return out; }
  const a = PI + (s - L) / R; out[0] = cx + r * Math.cos(a); out[1] = cz - L / 2 + r * Math.sin(a); out[2] = -a; return out;
}
function drawClaim(g, k, n, text, sub) {
  const x = k * 512;
  g.save(); g.beginPath(); g.rect(x, 0, 512, 170); g.clip();
  g.fillStyle = '#081640'; g.fillRect(x, 0, 512, 170);
  g.fillStyle = '#ffd200'; cR(g, x + 10, 10, 150, 150, 14);
  fitText(g, String(n), x + 85, 132, 130, 130, '#10286b', 'bold', 'center');
  fitText(g, String(text || ''), x + 178, 82, 322, 62, '#ffffff');
  fitText(g, String(sub || ''), x + 178, 142, 322, 42, '#ffd200');
  g.restore();
}

/**
 * Arrivals of a destination airport: glazed corridor from the jet bridge, baggage reclaim with two carousels, exit doors.
 * opts: { code: 'AMS' | 'CPH' | 'BRU' | 'BER' | 'CDG', city, lang: 'nl' | 'da' | 'fr' | 'de' }.
 * Returns the interior contract plus setPlayerBag(visible, colour?), playerBag { x, z, visible }, setClaim(text, sub?),
 * setNight(0..1 | null), shadowRange, shadowBounds, code, lang.
 */
export function buildArrivals(opts = {}) {
  const code = String(opts.code || 'AMS').toUpperCase(), lang = ARR_T[opts.lang] ? opts.lang : (ARR_LANG[code] || 'nl');
  const T = ARR_T[lang], nm = ARR_CITY[code] || [opts.city || code, opts.city || code], local = code === 'BRU' && lang === 'nl' ? 'Brussel' : nm[0];
  const st = SIGN_ARR, en = k => (k === 'train' && lang === 'da' ? 'Trains · Metro' : ARR_EN[k]);
  const row = (arrow, icon, k, extra = '') => [arrow, icon, T[k] + extra, en(k) === T[k] ? null : en(k) + extra];
  const S = makeScene('arrivals_' + code.toLowerCase(), -22, -35, 22, 23, ['C'], st), { K, nav, atlas, zones } = S;
  const H = 7.2, HC = 4.2, zg = -32, Y = -5.5, sign = (x, y, z, ry, rows, o) => signBoard(K, atlas, x, y, z, ry, rows, { st, ...o });
  const flat = (x, y, z, w, d, col, tile) => K.quad(tile ? 'conc' : 'matte', x, y, z, w, d, 0, col, tile || null, { rx: -HALF });
  K.zone = 'C';
  nav.fill(-20.6, -33.6, -15.4, -8, 0); nav.fill(-20.6, -8, 20.6, 21.5, 0);
  // polished floor, one mesh, mirrored by the engine
  const fg = new THREE.BufferGeometry(), FP = [[-21, -34], [21, -34], [21, 22], [-21, 22]];
  fg.setAttribute('position', new THREE.Float32BufferAttribute(FP.flatMap(p => [p[0], 0, p[1]]), 3));
  fg.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  fg.setAttribute('uv', new THREE.Float32BufferAttribute(FP.flatMap(p => [p[0] / 6.5, p[1] / 6.5]), 2));
  fg.setIndex([0, 3, 2, 0, 2, 1]);
  const floor = new THREE.Mesh(fg, S.mats.floor = std({ map: S.tex('floor'), color: 0xd6d0c4, roughness: 0.3, metalness: 0 }));
  floor.name = 'floor'; floor.userData.reflective = true; floor.receiveShadow = true; zones.C.add(floor);
  nightLight(S, 'C');

  // ---- corridor from the jet bridge: glass to the apron on the west side
  for (const s of [-1, 1]) K.box('matte', -21, 0, zg + s * 1.65, 0.5, HC, 0.7, COL.panel);
  K.box('matte', -21, 2.5, zg, 0.5, HC - 2.5, 2.6, COL.panel);
  K.quad('matte', -21.55, 1.25, zg, 2.6, 2.5, HALF, 0x15181c);                                 // the bridge behind the open door
  const gl = boxCell(atlas, 'B' + (11 + code.charCodeAt(0) % 9), st.box, st.fg, 256, 160, 110);
  K.quad('sign' + gl.page, -20.74, 3.05, zg, 1.12, 0.7, HALF, 0xffffff, gl.uv);
  curtain(K, 'z', -21, -30, -8, () => HC, 7);
  K.box('matte', -18, 0, -34.2, 6.8, HC, 0.4, COL.panel);
  K.box('matte', -14.8, 0, -21.2, 0.4, HC, 26.4, COL.panel);
  ['souvenir', 'cafe', 'sweets'].forEach((kind, i) => { const z = -27 + i * 7; K.box('metal', -15.03, 0.9, z, 0.06, 2.0, 3.8, COL.dark); K.quad('shop', -15.065, 1.9, z, 3.6, 1.8, -HALF, 0xffffff, shopUV(kind)); });
  roofStrip(K.b('roof'), -21.4, -14.6, () => HC, -34.4, -8.2, 1, 1.5);
  for (const z of [-30, -24.5, -19, -13.5]) K.quad('glow', -18, HC - 0.015, z, 0.6, 3.2, 0, 0xfff6e8, null, { rx: HALF });
  sign(-18, 2.95, -25.5, PI, [[null, 'plane', `${T.hi} ${local}`, `${ARR_EN.hi} ${nm[1]}`]], { rowH: 0.7, back: false, rods: HC });
  sign(-18, 2.9, -12.5, PI, [row('up', 'claim', 'bag'), row('up', 'exit', 'exit')], { rowH: 0.56, back: false, rods: HC });
  S.spawns.bridge = { x: -18.2, z: -32, rot: 0 };

  // ---- reclaim hall: walls, glass to the apron (west) and to the kerb (south), roof with two skylights
  K.box('matte', 3.2, 0, -8.2, 36.4, H, 0.4, COL.panel);
  K.box('matte', -18, HC, -8.2, 6.8, H - HC, 0.4, COL.panel);
  curtain(K, 'z', -21, -8, 22, () => H, 10);
  curtain(K, 'x', 22, -21, -3, () => H, 6); curtain(K, 'x', 22, 3, 21, () => H, 6); curtain(K, 'x', 22, -3, 3, () => H, 2, 3.1);
  K.box('matte', 0, 2.7, 22, 6.3, 0.4, 0.42, COL.mull);
  K.quad('glass', 0, 1.35, 22, 6, 2.7, 0);
  for (const x of [-1.5, -0.04, 0.04, 1.5]) K.box('metal', x, 0, 22, 0.06, 2.7, 0.09, COL.steel);
  K.quad('matte', 0, 0.012, 20.8, 5.6, 1.8, 0, 0x33363a, null, { rx: -HALF });
  shopFront(S, 21, -1, -7.6, -1.2, 0, 3.0, 'market', 'Kiosk', '#10286b', '#ffd200', 1.1);
  shopFront(S, 21, -1, -0.6, 5.8, 0, 3.0, 'cafe', 'Café', '#3b2f25', '#ffffff', 1.1);
  K.box('matte', 21.2, 4.1, -0.9, 0.4, H - 4.1, 14.2, COL.panel); K.box('matte', 21.85, 0, -0.9, 0.3, 4.2, 14.2, COL.dark);
  K.box('matte', 21.2, 0, -0.9, 0.4, 4.1, 0.3, COL.panel); K.box('matte', 21.2, 0, -7.88, 0.4, 4.1, 0.26, COL.panel);
  K.box('matte', 21.2, 0, 14.0, 0.4, H, 16.4, COL.panel);
  for (const z of [12.2, 14.8]) { K.box('matte', 20.97, 0, z, 0.06, 2.15, 0.95, 0x10286b); K.box('metal', 20.92, 1.0, z - 0.36, 0.03, 0.14, 0.04, COL.chrome); }
  sign(20.96, 2.45, 13.5, -HALF, [row(null, 'wc', 'wc')], { rowH: 0.7, back: false });
  S.poi('wc', 'wc', 'Tuvaletler', 19.7, 13.5, 1.6);
  const roof = K.b('roof'), sky = K.b('glass'), flatH = () => H;
  for (const [a, b] of [[-8.4, 1.5], [3.5, 11.5], [13.5, 22.4]]) roofStrip(roof, -21.4, 21.4, flatH, a, b, 1, 1.5);
  for (const [a, b] of [[1.5, 3.5], [11.5, 13.5]]) roofStrip(sky, -21.4, 21.4, flatH, a, b, 1, 1);
  for (const z of [1.5, 3.5, 11.5, 13.5]) K.box('matte', 0, H - 0.14, z, 42.8, 0.14, 0.16, COL.white);
  for (const x of [-14, -7, 0, 7, 14]) K.box('matte', x, H - 0.8, 7, 0.35, 0.8, 30.4, COL.white);
  for (const x of [-10.5, -3.5, 3.5, 10.5]) for (const z of [-3.5, 7.5, 17.5]) K.quad('glow', x, H - 0.02, z, 1.3, 1.3, 0, 0xfff6e8, null, { rx: HALF });

  // ---- information desk, seats, trolleys
  K.at(0, 0, -5.4, 0, () => {
    K.cyl('matte', 0, 0, 0, 1.05, 1.05, 0x10286b, 16, { ao: 0.25 }); K.cyl('matte', 0, 1.05, 0, 1.12, 0.04, COL.top, 16);
    K.cyl('matte', 0, 1.088, 0.15, 0.56, 0.008, 0x17191c, 16);
    K.cyl('metal', 0, 1.09, -0.55, 0.05, 2.0, COL.steel, 6); K.box('matte', 0, 3.05, -0.55, 0.7, 0.7, 0.7, 0xffd200);
    const ic = iconCell(atlas, 'info', st);
    for (let f = 0; f < 4; f++) K.quad('sign' + ic.page, Math.sin(f * HALF) * 0.356, 3.4, -0.55 + Math.cos(f * HALF) * 0.356, 0.7, 0.7, f * HALF, 0xffffff, ic.uv);
    K.block(-1.1, -1.1, 1.1, 1.1);
  });
  S.poi('info', 'info', 'Danışma', 0, -3.6, 1.5);
  S.npc(0, 'agent', 'hall', 0, -5.25, 0);
  const seat = win => (n, sx, sz) => { const [wx, wz] = K.pt(sx, sz); S.seat(wx, wz, K.yaw, win); };
  bench(K, -9, -7.35, 0, 5, seat(false));
  bench(K, 9, -7.35, 0, 5, (n, sx, sz) => { const [wx, wz] = K.pt(sx, sz); if (n === 1) S.npc(3, 'seated', 'hall', wx, wz, K.yaw, { y: 0, data: { suitcase: true } }); else S.seat(wx, wz, K.yaw); });
  bench(K, 20.3, 18.4, -HALF, 4, seat(false));
  for (const z of [-3.5, 16.5]) bench(K, -19.85, z, -HALF, 4, seat(true));                      // facing the apron
  for (let i = 0; i < 5; i++) trolley(K, -13.9 + i * 0.66, -7.1, 0);
  nav.fill(-14.3, -7.75, -10.9, -6.5, 5);
  for (const [x, z] of [[-4.5, -7.3], [4.5, -7.3], [19.9, 20.8], [-19.9, 20.8]]) plant(K, x, z);

  // ---- two carousels; the screens above them are one canvas
  const CX = [-7, 7], CZ = 7.5, t4 = [0, 0, 0], scr = S.screen('claim', 1024, 256);
  const uvc = k => [(k * 512 + 2) / 1024, 1 - 168 / 256, (k * 512 + 510) / 1024, 1 - 2 / 256];
  const cuts = [0, CAR.L]; for (let i = 1; i <= 10; i++) cuts.push(CAR.L + PI * CAR.R * i / 10);
  cuts.push(2 * CAR.L + PI * CAR.R); for (let i = 1; i <= 10; i++) cuts.push(2 * CAR.L + PI * CAR.R * (1 + i / 10));
  CX.forEach((cx, n) => {
    const at = (s, r, y) => { carouselAt(cx, CZ, s, r, t4); return [t4[0], y, t4[1]]; }, RO = CAR.RO, yb = CAR.Y, yr = CAR.Y + 0.06;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const s0 = cuts[k], s1 = cuts[k + 1] - 1e-5;
      K.quad4('belt', at(s0, RO, yb), at(s0, CAR.RI, yb), at(s1, CAR.RI, yb), at(s1, RO, yb), 0xffffff, [0, s0, 1, s1]);
      K.quad4('metal', at(s1, RO + 0.06, 0), at(s0, RO + 0.06, 0), at(s0, RO + 0.06, yr), at(s1, RO + 0.06, yr), COL.steel);          // skirt
      K.quad4('metal', at(s0, RO + 0.06, yr), at(s0, RO, yr), at(s1, RO, yr), at(s1, RO + 0.06, yr), COL.dark);                    // rim
    }
    K.box('matte', cx, 0, CZ, CAR.RI * 2, 0.95, CAR.L, 0xdfe2e5, { ao: 0.15 });
    for (const s of [-1, 1]) K.cyl('matte', cx, 0, CZ + s * CAR.L / 2, CAR.RI, 0.95, 0xdfe2e5, 14, { ao: 0.15 });
    K.box('matte', cx, 0.95, CZ, CAR.RI * 2 - 0.6, 0.05, CAR.L + 1.0, 0x10286b);
    for (const s of [-1, 1]) K.cyl('metal', cx, 1.0, CZ + s * 1.25, 0.05, 1.0, COL.steel, 6);
    K.box('matte', cx, 1.95, CZ, 0.14, 0.92, 2.9, 0x081640);
    for (const s of [-1, 1]) K.quad('claim', cx + s * 0.074, 2.41, CZ, 2.6, 0.863, s * HALF, 0xffffff, uvc(n));
    nav.fill(cx - 2.3, CZ - CAR.L / 2 - 2.3, cx + 2.3, CZ + CAR.L / 2 + 2.3, 5);
  });
  const claimTxt = [['Istanbul', 'AK'], ['Oslo', T.arr]];
  const paint = () => { for (let k = 0; k < 2; k++) drawClaim(scr.g, k, k + 1, claimTxt[k][0], claimTxt[k][1]); scr.tex.needsUpdate = true; };
  S.api.setClaim = (text, sub) => { if (text != null) claimTxt[0][0] = String(text); if (sub != null) claimTxt[0][1] = String(sub); paint(); };
  paint();
  S.poi('claim', 'claim', 'Bagaj bandı 1', -10.2, CZ, 1.9, { carousel: 1 });
  S.poi('claim_b', 'claim', 'Bagaj bandı 1', -3.8, CZ, 1.9, { carousel: 1 });
  // suitcases going round; the player's own one is a separate mesh on carousel 1
  const bagGeo = tag => {
    const b = new Batch().add(G.box(), new M4().makeScale(0.46, 0.26, 0.7).setPosition(0, 0.13, 0), 0xffffff).add(G.box(), new M4().makeScale(0.16, 0.03, 0.04).setPosition(0, 0.275, 0.2), 0x30343a);
    if (tag) b.add(G.box(), new M4().makeScale(0.1, 0.012, 0.18).setPosition(0.12, 0.268, -0.16), 0xffd200);
    return b.geometry();
  };
  const PH = [0.5, 2.1, 6.2, 8.9, 11.4, 14.8, 17.6, 20.4, 23.6, 1.5, 6.5, 12, 17.2, 22.3], NB = PH.length, tint = [0x2b3a55, 0x8a2f2f, 0x3c3f44, 0x566b4a, 0x7b5a36, 0x444a66, 0x9a9da3];
  const bags = S.inst('C', bagGeo(false), 'matte', NB, () => {}, { name: 'bags' }), bm = new M4(), tc = new THREE.Color();
  for (let i = 0; i < NB; i++) bags.setColorAt(i, tc.setHex(tint[i % tint.length]));
  S.mats.mybag = std({ vertexColors: true, roughness: 0.6, color: 0xc8102e });
  const mine = new THREE.Mesh(bagGeo(true), S.mats.mybag); mine.name = 'player bag'; mine.castShadow = true; mine.visible = false; zones.C.add(mine);
  const pb = S.api.playerBag = { x: 0, z: 0, visible: false };
  S.api.setPlayerBag = (v = true, colour) => { mine.visible = pb.visible = !!v; if (colour != null) S.mats.mybag.color.set(colour); };
  let ct = 0;
  S.tick.push(dt => {
    ct += dt; const d = ct * 0.35;
    if (S.texs.belt) S.texs.belt.offset.y = -(d % 1);
    for (let i = 0; i < NB; i++) { carouselAt(CX[i < 9 ? 0 : 1], CZ, d + PH[i], CAR.R, t4); bags.setMatrixAt(i, bm.makeRotationY(t4[2] + (i % 4) * 0.35 - 0.5).setPosition(t4[0], CAR.Y, t4[1])); }
    bags.instanceMatrix.needsUpdate = true;
    carouselAt(CX[0], CZ, d + 4.1, CAR.R, t4); pb.x = t4[0]; pb.z = t4[1];
    if (mine.visible) { mine.position.set(t4[0], CAR.Y, t4[1]); mine.rotation.y = t4[2] + 0.25; }
  });

  // ---- signs and the way out
  sign(-18, 3.0, -3.2, PI, [row('left', 'claim', 'bag', ' 1 · 2'), row('left', 'exit', 'exit'), row('left', 'wc', 'wc')], { rowH: 0.58, back: false, rods: H });
  sign(0, 3.3, 16, PI, [row('up', 'exit', 'exit'), row('up', 'train', 'train'), row('up', 'bus', 'bus'), row('up', 'taxi', 'taxi')], { rowH: 0.6, back: false, rods: H });
  sign(0, 3.14, 21.72, PI, [[null, 'exit', `${T.exit} · ${T.city}`, `Exit · ${ARR_EN.city}`]], { rowH: 0.72, back: false });
  S.poi('exit_city', 'exit_city', 'Şehre çıkış', 0, 20.3, 2.4, { code });

  // ---- people
  S.npc(2, 'passenger', 'hall', -17.5, -3, 0, { anim: 'walk', path: [[-17.5, -3], [-13, 16.5], [-3.5, 19.7]], data: { suitcase: true } });
  S.npc(2, 'passenger', 'hall', -1.2, 0, 0, { anim: 'walk', path: [[-1.2, 0], [-1.2, 18.5], [1.2, 18.5], [1.2, 0], [-1.0, 0.3]], data: { suitcase: false } });
  S.npc(3, 'passenger', 'hall', -10.4, 4.6, HALF); S.npc(3, 'passenger', 'hall', -10.3, 10.6, HALF, { data: { backpack: true } });
  S.npc(3, 'passenger', 'hall', -3.6, 6.2, -HALF, { anim: 'queue' }); S.npc(3, 'passenger', 'hall', 3.6, 9.4, HALF);
  S.npc(3, 'passenger', 'hall', 10.5, 5.2, -HALF, { data: { suitcase: true } }); S.npc(3, 'talk', 'hall', 12, -3, HALF); S.npc(3, 'talk', 'hall', 13, -3, -HALF);
  S.npc(3, 'passenger', 'hall', 10.4, 9.6, -HALF, { anim: 'look_up' });

  // ---- outside, west: the apron one storey below, the aircraft that has just arrived, its bridge
  flat(-400, Y - 0.06, 0, 757, 1400, COL.grass);
  flat(-70, Y, -20, 97, 300, 0xffffff, 7.5);
  flat(-131, Y + 0.01, 0, 25, 900, COL.asphalt); flat(-131, Y + 0.02, 0, 0.35, 900, COL.yellow);
  K.box('matte', -21.4, Y, -7, 0.7, 5.5, 55, 0x8f9498);
  S.mats.plane = std({ vertexColors: true, roughness: 0.42, metalness: 0.05 });
  const stands = [[-55.8, zg + 6.5, HALF], [-66, 36, HALF + 0.5]];
  S.inst('C', aircraftGeometry(), S.mats.plane, stands.length, (i, m) => m.makeRotationY(stands[i][2]).setPosition(stands[i][0], Y + 3.8, stands[i][1]), { name: 'aircraft' });
  K.cyl('matte', -23.3, -0.35, zg, 1.75, 3.15, 0xe2e5e8, 14); K.cyl('matte', -23.3, Y, zg, 0.4, 5.2, 0x9aa0a6, 8);
  beam(K, 'matte', [-24.6, 1.2, zg], [-41.4, -1.0, zg + 2.2], 2.3, 2.5, 0xe2e5e8);
  beam(K, 'matte', [-24.6, 1.45, zg], [-41.4, -0.75, zg + 2.2], 2.34, 0.6, 0x26303c);
  K.box('matte', -42.7, -2.35, zg + 2.9, 3.0, 2.7, 3.0, 0xd9dde1); K.box('matte', -42.7, -2.2, zg + 4.45, 2.3, 2.3, 0.5, 0x23272c);
  K.box('matte', -40.6, Y, zg + 2.1, 0.5, 3.3, 0.5, 0x9aa0a6); K.box('matte', -40.6, Y, zg + 2.1, 0.9, 0.7, 2.4, 0x2a2d31);
  flat(-75, Y + 0.02, zg + 6.5, 76, 0.3, COL.yellow);
  K.box('matte', -45, Y, zg + 16, 3.0, 1.5, 1.7, 0xf0c21c, { ao: 0.2 }); K.box('matte', -45.6, Y + 1.5, zg + 16, 1.2, 0.7, 1.5, 0x2b2f34);
  for (let k = 0; k < 3; k++) { K.box('matte', -49.2 - k * 3.2, Y + 0.35, zg + 16, 2.6, 1.3, 1.5, k === 1 ? 0x3d5a80 : 0xa9afb5, { ao: 0.2 }); K.box('matte', -49.2 - k * 3.2, Y, zg + 16, 2.2, 0.4, 1.2, 0x1d1f22); }
  K.box('matte', -230, Y, -70, 70, 16, 110, 0xbfc4c8); K.cyl('matte', -185, Y, 95, 3.2, 40, 0xd9dcdf, 10); K.cyl('matte', -185, Y + 40, 95, 5.5, 5, 0x2a3440, 10);

  // ---- outside, south: kerb, road, the town beyond
  flat(120, -0.16, 151, 283, 258, 0x7f8773);
  flat(10, -0.02, 26.5, 62, 9, 0xffffff, 3);
  K.box('matte', 10, -0.15, 31.1, 62, 0.13, 0.25, 0x9a9a96);
  flat(10, -0.14, 37.2, 62, 12, COL.asphalt);
  for (let x = -18; x <= 40; x += 8) flat(x, -0.13, 37.2, 3.2, 0.18, 0xe9e9e9);
  K.box('matte', -21.4, Y, 150, 0.6, 7.9, 260, 0x9a9da0);
  K.box('matte', 0, 3.3, 24.6, 13, 0.25, 5.2, COL.white); for (const x of [-6, 6]) K.cyl('metal', x, 0, 26.9, 0.09, 3.3, COL.steel, 8);
  const car = (x, z, col, len = 4.4) => { K.box('matte', x, -0.14, z, len - 0.5, 0.3, 1.7, 0x1b1c1e); K.box('matte', x, 0.11, z, len, 0.72, 1.8, col); K.box('matte', x - 0.2, 0.83, z, len * 0.52, 0.58, 1.6, 0x27313b); };
  for (const [x, col] of [[-9, 0x22252a], [-3.2, 0xe9eaec], [2.6, 0x22252a]]) { car(x, 32.6, col); K.box('matte', x - 0.2, 1.41, 32.6, 0.5, 0.16, 0.24, 0xffd200); }
  K.box('matte', 21, -0.14, 33, 11, 0.35, 2.5, 0x1b1c1e); K.box('matte', 21, 0.21, 33, 11.6, 2.9, 2.55, 0xeef0f1); K.box('matte', 21, 1.5, 33, 10.8, 1.0, 2.59, 0x27313b);
  car(30, 39.5, 0x7c8794); car(-14, 40, 0x2f3d55);
  for (const [x, z, w, h, col] of [[-6, 62, 30, 15, 0xc9b9a3], [28, 66, 32, 21, 0xb7bfc6], [64, 62, 34, 13, 0xd4c8b8], [102, 70, 40, 24, 0xbfc4c8], [-4, 102, 60, 30, 0xa9b0b8], [72, 112, 70, 38, 0xb8b2a8]]) {
    K.box('matte', x, -0.16, z, w, h, 16, col);
    for (let y = 2.2; y < h - 1; y += 3.2) K.box('matte', x, y, z - 8.05, w - 2, 1.3, 0.1, 0x3b4651);
  }
  for (const x of [-16, -9, 10, 17, 34]) { K.cyl('matte', x, -0.02, 29.6, 0.14, 2.4, 0x5b4a3a, 6); K.ball('matte', x, 4.0, 29.6, 3.0, 3.6, 3.0, COL.green, { ao: 0.35 }); }

  assemble(S);
  const res = sceneResult(S, { ceiling: H, sheltered: true, ambient: 0.62, shadowRange: 45, shadowBounds: new THREE.Box3(new V3(-23, -0.5, -35.5), new V3(23, 8.2, 24)), code, lang });
  res.update(0, 0, S.spawns.bridge);
  return res;
}
