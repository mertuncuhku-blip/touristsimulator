// Jet bridge, airliner (exterior and full cabin) and the flight sequence: everything between the gate and the
// arrival hall.
//
//   import { buildAircraft } from './world/aircraft.js';
//   const s = buildAircraft({ flight: 'AK 1951', from: 'SAW', to: 'AMS', toCity: 'Amsterdam', seat: '12A', rows: 26,
//                             occupied: ['1A', ...], phase: 'boarding' | 'arrival', atmosphere?,
//                             fromCity?, weatherTo?: { clouds, rain }, exitTo? });
//
// The returned scene follows the engine's interior contract (id, kind, group, nav, pois, spawns, npcSpots, seats: [],
// outdoorLight, update(dt, t, playerPos, atmosphere?), dispose()) and adds:
//   cabinRoot = group   the aircraft node. Parked: identity, and the nav mask is valid. In flight it turns, pitches and
//                       rolls about its main wheels: parent the seated camera to it at seatPose(seat).eye.
//   seatPose(id) -> { eye, look, dir, yaw, pitch, windowLook, windowDir, windowYaw, windowPitch, stand, window, side }
//                       eye, look, windowLook: points in cabinRoot coordinates (look = 2 m ahead, a little to the window
//                       side; windowLook = through the window); dir: unit vectors; yaw / pitch in radians, yaw 0 = +z.
//   pois                crew (t 'crew'), seat_mine ('seat_mine'), galley ('galley'), wc_rear ('wc'),
//                       bridge_exit ('bridge_exit'; data.active becomes true on arrival, data.to = opts.exitTo)
//   spawns              bridge (terminal end), door, aisle, seat (in the aisle beside the player's row)
//   npcSpots            crew_door, crew_rear, pax_<seat> (role 'passenger', anim 'sit'; rows near the player first)
//   allSeats            [{ id: '7B', x, z, y, rot }] every seat of the cabin, for the friends of js/game/friend_body.js;   setMySeat(id): another seat than the one booked
//   cameraHint { near, far: 40000 }, shadowRange, sheltered, fogScale, surface, surfaceAt(x, z)
//   flight              start() skip() seek(seconds) on(event, fn) -> unsubscribe, off(event, fn)
//     phase 'parked' | 'pushback' | 'taxi' | 'takeoff' | 'climb' | 'cruise' | 'descent' | 'landing' | 'taxi_in' | 'arrived'
//     time, duration (seconds), progress 0..1, altitude (m; the cruise shows 10 900), speed (m/s), engineLevel 0..1,
//     shake (Vector3, metres: add it to the seated camera), fade 0..1 (the black of the two cuts; drawn in the scene),
//     veil 0..1 (in cloud), onGround, seatbelt, service.open, heading / pitch / roll, running, paused (settable), marks
//     jump(seconds)       forward to this moment of a running flight; what lies between is not told (events: only 'phase')
//     clock               null, or a function (dt) -> second of the flight: friends who fly together share one time (js/game/group_trip.js); it is never followed backwards
//     events: 'phase' (name), 'rotate', 'gear' ('up' | 'down'), 'ding' ({ seatbelt }), 'service', 'service_end',
//             'touchdown', 'arrived'
//
// Frame: metres, y up. The CABIN FLOOR and the bridge floor are y = 0; the apron is GY = -3.4 below. The aircraft's
// nose points to +z, so its left side (seats A B C, the boarding door) is +x and the rows run towards -z.
// Station `s` = metres behind the nose tip = Z0 - z. An A320-class aircraft: fuselage 3.95 m, 37.6 m long, span 35.8 m,
// seat pitch 0.78 m, 3-3 seating. Dimensions are approximate (no drawings were consulted) and the cabin lay-out is
// simplified: front galley and lavatory, 26 rows, two rear lavatories, rear galley. Every row has two windows.
//
// In flight the worlds outside (the airport left, the sky above the clouds, the airport reached: land, towns and
// airports are stylised, not maps) are children of `outside`, which undoes the motion of cabinRoot, so the sun and sky
// of the engine stay right. Everything is procedural: merged geometry with vertex colours, canvas textures.
import * as THREE from '../three.js';
import { clamp, lerp, smooth, rng, hash } from '../core/util.js';
import { makePerson, randomLook } from '../gfx/people.js';

const PI = Math.PI, HALF = PI / 2, DEG = PI / 180;
export const GY = -3.4;                  // apron level
const RF = 1.975, YC = 0.55;             // fuselage radius; height of its axis above the cabin floor
const RL = 1.86;                         // radius of the cabin lining
const Z0 = 5.4, LEN = 37.57;             // z of the nose tip; length
const PITCH = 0.78, ROW1 = -1.45;        // seat pitch; z of the middle of the row 1 seat cushions
const SEAT_X = { A: 1.52, B: 1.02, C: 0.52, D: -0.52, E: -1.02, F: -1.52 };
const DOOR = 0.43;                       // half width of the boarding door (it is centred on z = 0)
const BX = 8.875, BW = 1.05, BZ1 = 21.6; // bridge: centre line x of the long tunnel, inner half width, terminal end
const PIV = -12.3;                       // z of the main gear: the aircraft turns and rotates about this point
const FONT = '"Sofia Sans", "Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif';
const rowZ = r => ROW1 - (r - 1) * PITCH;
const zOf = s => Z0 - s;

// ====================================================================== small tools
const _m = new THREE.Matrix4(), _m3 = new THREE.Matrix3(), _v = new THREE.Vector3(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _col = new THREE.Color();
/** sRGB hex -> scene-linear [r, g, b] for vertex colours. */
const C = hex => { _col.setHex(hex); return [_col.r, _col.g, _col.b]; };
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

function hash2(i, j) { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
const fbm = (x, z) => vnoise(x, z) * 0.57 + vnoise(x * 2.03 + 17.1, z * 2.03 + 9.2) * 0.29 + vnoise(x * 4.1 + 3.7, z * 4.1 + 31.4) * 0.14;

/** Collects triangles with vertex colours (and uvs) for one mesh. */
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; }
  get count() { return this.p.length / 3; }
  get tris() { return this.i.length / 3; }
  v(x, y, z, nx, ny, nz, col, u = 0, w = 0) { const k = this.p.length / 3; this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col[0], col[1], col[2]); this.u.push(u, w); return k; }
  /** Flat quad a b c d (a bottom-left, b bottom-right, c top-right, d top-left as seen from its front).
   *  uv = [u0, v0, u1, v1]. face = a point the front must look at (the winding is fixed for you). */
  quad(a, b, c, d, col, uv, face) {
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let fl = false;
    if (face) { const mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2, mz = (a[2] + c[2]) / 2; fl = nx * (face[0] - mx) + ny * (face[1] - my) + nz * (face[2] - mz) < 0; }
    if (fl) { nx = -nx; ny = -ny; nz = -nz; }
    const r = uv || [0, 0, 1, 1], k = this.count;
    this.v(a[0], a[1], a[2], nx, ny, nz, col, r[0], r[1]); this.v(b[0], b[1], b[2], nx, ny, nz, col, r[2], r[1]);
    this.v(c[0], c[1], c[2], nx, ny, nz, col, r[2], r[3]); this.v(d[0], d[1], d[2], nx, ny, nz, col, r[0], r[3]);
    if (fl) this.i.push(k, k + 2, k + 1, k, k + 3, k + 2); else this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
    return this;
  }
  /** Append a BufferGeometry transformed by matrix m. */
  add(g, m, col) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, k = this.count, neg = m.determinant() < 0;
    _m3.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(m); _p.fromBufferAttribute(N, i).applyMatrix3(_m3).normalize();
      this.v(_v.x, _v.y, _v.z, _p.x, _p.y, _p.z, col, U ? U.getX(i) : 0, U ? U.getY(i) : 0);
    }
    const n = g.index ? g.index.count : P.count;
    for (let i = 0; i < n; i += 3) {
      const a = g.index ? g.index.getX(i) : i, b = g.index ? g.index.getX(i + 1) : i + 1, c = g.index ? g.index.getX(i + 2) : i + 2;
      if (neg) this.i.push(k + a, k + c, k + b); else this.i.push(k + a, k + b, k + c);
    }
    return this;
  }
  /** Append another Geo (its own colours and uvs) transformed by matrix m. */
  merge(o, m) {
    const k = this.count; _m3.getNormalMatrix(m);
    for (let i = 0; i < o.p.length; i += 3) {
      _v.set(o.p[i], o.p[i + 1], o.p[i + 2]).applyMatrix4(m); _p.set(o.n[i], o.n[i + 1], o.n[i + 2]).applyMatrix3(_m3).normalize();
      this.p.push(_v.x, _v.y, _v.z); this.n.push(_p.x, _p.y, _p.z); this.c.push(o.c[i], o.c[i + 1], o.c[i + 2]);
    }
    for (let i = 0; i < o.u.length; i++) this.u.push(o.u[i]);
    for (let i = 0; i < o.i.length; i++) this.i.push(o.i[i] + k);
    return this;
  }
  /** Box centred on (x, y, z); rotations in radians, applied Y then X then Z. */
  box(sx, sy, sz, x, y, z, col, ry = 0, rx = 0, rz = 0) {
    _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')); _m.compose(_s.set(x, y, z), _q, _p.set(sx, sy, sz));
    return this.add(UNIT_BOX, _m, col);
  }
  /** Cylinder or cone along y, centred on (x, y, z), then turned by rx / rz. */
  cyl(rTop, rBot, h, seg, x, y, z, col, rx = 0, rz = 0, open = false) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
    _q.setFromEuler(_e.set(rx, 0, rz, 'YXZ')); _m.compose(_s.set(x, y, z), _q, _p.set(1, 1, 1));
    return this.add(g, _m, col);
  }
  /** Skin over rings of points (arrays of [x, y, z], all the same length). Options: closed (true) joins the last
   *  point of a ring to its first; col = colour or (ring, point) => colour of that quad; skip(ring, point) leaves a
   *  quad out; away / toward = a point the surface faces away from / towards (closed skins face away from their
   *  middle by default); capA / capB close the first / last ring. Repeat a point in a ring for a hard edge. */
  loft(rings, o = {}) {
    const R = rings.length, N = rings[0].length, closed = o.closed !== false, M = closed ? N : N - 1, col = o.col || [1, 1, 1];
    const nr = new Float32Array(R * N * 3), f = [0, 0, 0];
    const qn = (a, b, c, d) => { const ax = c[0] - a[0], ay = c[1] - a[1], az = c[2] - a[2], bx = d[0] - b[0], by = d[1] - b[1], bz = d[2] - b[2]; f[0] = ay * bz - az * by; f[1] = az * bx - ax * bz; f[2] = ax * by - ay * bx; };
    let ref = o.away || o.toward;
    if (!ref) { ref = [0, 0, 0]; for (const r of rings) for (const q of r) { ref[0] += q[0]; ref[1] += q[1]; ref[2] += q[2]; } ref = ref.map(v => v / (R * N)); }
    let sum = 0;
    for (let r = 0; r < R - 1; r++) for (let k = 0; k < M; k++) {
      const k1 = (k + 1) % N, a = rings[r][k], b = rings[r][k1], c = rings[r + 1][k1], d = rings[r + 1][k];
      qn(a, b, c, d);
      sum += f[0] * ((a[0] + c[0]) / 2 - ref[0]) + f[1] * ((a[1] + c[1]) / 2 - ref[1]) + f[2] * ((a[2] + c[2]) / 2 - ref[2]);
      for (const o3 of [(r * N + k) * 3, (r * N + k1) * 3, ((r + 1) * N + k1) * 3, ((r + 1) * N + k) * 3]) { nr[o3] += f[0]; nr[o3 + 1] += f[1]; nr[o3 + 2] += f[2]; }
    }
    const flip = o.flip !== undefined ? o.flip : (o.toward ? sum > 0 : sum < 0), sg = flip ? -1 : 1;
    for (let j = 0; j < nr.length; j += 3) { const l = Math.hypot(nr[j], nr[j + 1], nr[j + 2]) || 1; nr[j] *= sg / l; nr[j + 1] *= sg / l; nr[j + 2] *= sg / l; }
    const put = (r, k, cc) => { const q = rings[r][k], j = (r * N + k) * 3; return this.v(q[0], q[1], q[2], nr[j], nr[j + 1], nr[j + 2], cc); };
    for (let r = 0; r < R - 1; r++) for (let k = 0; k < M; k++) {
      if (o.skip && o.skip(r, k)) continue;
      const k1 = (k + 1) % N, a = rings[r][k], b = rings[r][k1], c2 = rings[r + 1][k1], d2 = rings[r + 1][k];
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) + Math.abs(c2[0] - d2[0]) + Math.abs(c2[1] - d2[1]) + Math.abs(c2[2] - d2[2]) < 1e-6) continue;   // a repeated point: hard edge, no quad
      const cc = typeof col === 'function' ? col(r, k) : col;
      const A = put(r, k, cc), B = put(r, k1, cc), Cc = put(r + 1, k1, cc), D = put(r + 1, k, cc);
      if (flip) this.i.push(A, Cc, B, A, D, Cc); else this.i.push(A, B, Cc, A, Cc, D);
    }
    const cap = (ring, other, cc) => {
      const m = [0, 0, 0], q = [0, 0, 0]; for (const t of ring) { m[0] += t[0] / N; m[1] += t[1] / N; m[2] += t[2] / N; } for (const t of other) { q[0] += t[0] / N; q[1] += t[1] / N; q[2] += t[2] / N; }
      let nx = m[0] - q[0], ny = m[1] - q[1], nz = m[2] - q[2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const c0 = this.v(m[0], m[1], m[2], nx, ny, nz, cc), k0 = this.count;
      for (const t of ring) this.v(t[0], t[1], t[2], nx, ny, nz, cc);
      const a = ring[0], b = ring[Math.floor(N / 4) || 1];
      const cx = (a[1] - m[1]) * (b[2] - m[2]) - (a[2] - m[2]) * (b[1] - m[1]), cy = (a[2] - m[2]) * (b[0] - m[0]) - (a[0] - m[0]) * (b[2] - m[2]), cz = (a[0] - m[0]) * (b[1] - m[1]) - (a[1] - m[1]) * (b[0] - m[0]);
      const fw = cx * nx + cy * ny + cz * nz > 0;
      for (let k = 0; k < N; k++) { const k1 = (k + 1) % N; if (fw) this.i.push(c0, k0 + k, k0 + k1); else this.i.push(c0, k0 + k1, k0 + k); }
    };
    const capCol = typeof col === 'function' ? col(0, 0) : col;
    if (o.capA) cap(rings[0], rings[1], o.capColA || capCol);
    if (o.capB) cap(rings[R - 1], rings[R - 2], o.capColB || capCol);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
function mesh(geo, mat, o = {}) {
  const m = new THREE.Mesh(geo instanceof Geo ? geo.build() : geo, mat);
  m.castShadow = !!o.cast; m.receiveShadow = o.recv !== false; if (o.order) m.renderOrder = o.order; if (o.name) m.name = o.name;
  m.matrixAutoUpdate = !!o.dynamic; m.updateMatrix();
  return m;
}

/** Monotone cubic through [t, v] keys (no overshoot, continuous slope). f(t), f.rate(t), f.int(t) = integral from the first key. */
function curve(keys) {
  const n = keys.length, T = keys.map(k => k[0]), V = keys.map(k => k[1]), d = [], m = new Array(n).fill(0), I = [0];
  for (let i = 0; i < n - 1; i++) d.push((V[i + 1] - V[i]) / (T[i + 1] - T[i]));
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  m[0] = d[0] || 0; m[n - 1] = d[n - 2] || 0;
  for (let i = 0; i < n - 1; i++) { const h = T[i + 1] - T[i]; I.push(I[i] + h * (0.5 * (V[i] + V[i + 1]) + h * (m[i] - m[i + 1]) / 12)); }
  let i = 0;
  const seg = t => { if (t < T[i]) i = 0; while (i < n - 2 && t > T[i + 1]) i++; return i; };
  const f = t => {
    if (t <= T[0]) return V[0]; if (t >= T[n - 1]) return V[n - 1];
    const j = seg(t), h = T[j + 1] - T[j], s = (t - T[j]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * V[j] + (s3 - 2 * s2 + s) * h * m[j] + (3 * s2 - 2 * s3) * V[j + 1] + (s3 - s2) * h * m[j + 1];
  };
  f.rate = t => {
    if (t <= T[0] || t >= T[n - 1]) return 0;
    const j = seg(t), h = T[j + 1] - T[j], s = (t - T[j]) / h, s2 = s * s;
    return ((6 * s2 - 6 * s) * V[j] + (3 * s2 - 4 * s + 1) * h * m[j] + (6 * s - 6 * s2) * V[j + 1] + (3 * s2 - 2 * s) * h * m[j + 1]) / h;
  };
  f.int = t => {
    if (t <= T[0]) return (t - T[0]) * V[0]; if (t >= T[n - 1]) return I[n - 1] + (t - T[n - 1]) * V[n - 1];
    const j = seg(t), h = T[j + 1] - T[j], s = (t - T[j]) / h, s2 = s * s, s3 = s2 * s, s4 = s3 * s;
    return I[j] + h * (V[j] * (s4 / 2 - s3 + s) + h * m[j] * (s4 / 4 - 2 * s3 / 3 + s2 / 2) + V[j + 1] * (s3 - s4 / 2) + h * m[j + 1] * (s4 / 4 - s3 / 3));
  };
  return f;
}

/** Ground track made of straight lines and circular arcs. Heading h: direction (sin h, cos h); arc angle > 0 turns left. */
function makePath(x, z, h) {
  const segs = [];
  const P = {
    x, z, h, len: 0,
    line(L) { segs.push({ arc: false, d0: P.len, L, x: P.x, z: P.z, h: P.h }); P.x += Math.sin(P.h) * L; P.z += Math.cos(P.h) * L; P.len += L; return P; },
    arc(R, a) {
      const sg = Math.sign(a), cx = P.x + sg * R * Math.cos(P.h), cz = P.z - sg * R * Math.sin(P.h), L = R * Math.abs(a);
      segs.push({ arc: true, d0: P.len, L, cx, cz, R, h: P.h, sg });
      P.h += a; P.x = cx - sg * R * Math.cos(P.h); P.z = cz + sg * R * Math.sin(P.h); P.len += L; return P;
    },
    /** Position and heading at distance d (o.x, o.z, o.h are written). */
    at(d, o) {
      let s = segs[0]; for (let k = 1; k < segs.length && d >= segs[k].d0; k++) s = segs[k];
      const e = d - s.d0;
      if (!s.arc) { o.x = s.x + Math.sin(s.h) * e; o.z = s.z + Math.cos(s.h) * e; o.h = s.h; }
      else { const hh = s.h + s.sg * Math.min(e, s.L) / s.R, over = Math.max(0, e - s.L); o.h = hh; o.x = s.cx - s.sg * s.R * Math.cos(hh) + Math.sin(hh) * over; o.z = s.cz + s.sg * s.R * Math.sin(hh) + Math.cos(hh) * over; }
      return o;
    },
  };
  return P;
}

function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function canvasTex(c, o = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = o.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = o.aniso || 4;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ====================================================================== materials
/** Cabin surfaces: less sky light than outdoors, plus the wash light of the cabin (uniform U.wash, RGB). Sunlight
 *  still comes from the engine's sun (through the shadow map when there is one). */
function cabinize(mat, U) {
  mat.fog = false;
  mat.onBeforeCompile = sh => {
    sh.uniforms.uWash = U.wash; sh.uniforms.uOcc = U.occ;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCabY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCabY = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uWash; uniform float uOcc; varying float vCabY;')
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nirradiance *= uOcc; iblIrradiance *= uOcc; radiance *= uOcc;')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n#ifndef USE_SHADOWMAP\nreflectedLight.directDiffuse *= 0.12; reflectedLight.directSpecular *= 0.12;\n#endif\nreflectedLight.indirectDiffuse += material.diffuseColor * uWash * (0.6 + 0.4 * smoothstep(0.0, 2.1, vCabY));');
  };
  mat.customProgramCacheKey = () => 'ak-cabin';
  return mat;
}
/** Ground seen from the air: `map` is the land-cover picture, uDetail a tiling texture (R = built-up pattern,
 *  G = countryside pattern) and the red channel of the roughness map says which of the two applies. At night
 *  (uniform `night`, 0..1) the streets of the built-up pattern glow. */
function groundize(mat, detail, scale, night) {
  const u = { value: detail }, sc = { value: scale };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uDetail = u; sh.uniforms.uDetScale = sc; sh.uniforms.uNight = night;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vDet; uniform float uDetScale;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDet = position.xz * uDetScale;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail; uniform float uNight; varying vec2 vDet;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef USE_ROUGHNESSMAP\nvec4 dtl = texture2D(uDetail, vDet); vec4 dtl2 = texture2D(uDetail, vDet * 0.117 + 0.31);\ndiffuseColor.rgb *= mix(1.0, (0.5 + mix(dtl.g, dtl.r, texelRoughness.r)) * (0.8 + 0.4 * dtl2.b), texelRoughness.b);\ntotalEmissiveRadiance += uNight * texelRoughness.r * clamp((0.52 - dtl.r) * 4.0, 0.0, 1.0) * (0.2 + 0.8 * dtl2.b) * vec3(0.8, 0.56, 0.3);\n#endif');
  };
  mat.customProgramCacheKey = () => 'ak-ground';
  return mat;
}

// ====================================================================== textures (all painted here)
const WHITE = 0xf2f2f0, RED = 0xc8202a;
const AW = 1024, AH = 1024;
/** Atlas cells in pixels: 55 placards of 200 x 56 on top (row labels), signs and panels below. */
const CELL = {
  galley: [0, 620, 256, 384], psu: [260, 620, 256, 128], exit: [260, 752, 256, 80], board: [260, 836, 400, 92], out: [260, 932, 400, 92],
  title: [664, 620, 360, 84], tail: [664, 708, 180, 180], wc: [848, 708, 88, 88], belt: [936, 708, 88, 88], cockpit: [848, 800, 176, 88], welcome: [664, 892, 360, 90],
};
const labelCell = n => [(n % 5) * 204 + 2, Math.floor(n / 5) * 56, 200, 56];
/** [u0, v0, u1, v1] of a cell (v0 = bottom edge), half a texel inside. */
const cellUV = r => [(r[0] + 0.5) / AW, 1 - (r[1] + r[3] - 0.5) / AH, (r[0] + r[2] - 0.5) / AW, 1 - (r[1] + 0.5) / AH];

function paintAtlas(opts) {
  const cv = makeCanvas(AW, AH), g = cv.getContext('2d');
  g.fillStyle = '#d8d8d4'; g.fillRect(0, 0, AW, AH);
  g.textBaseline = 'middle';
  const text = (s, x, y, font, col, align = 'left') => { g.font = font; g.fillStyle = col; g.textAlign = align; g.fillText(s, x, y); };
  const rr = (x, y, w, h, r, fill, stroke, lw = 2) => { g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } };
  // row placards: "12  A B C" on the left side of the aircraft, "D E F  12" on the right
  for (let row = 1; row <= opts.rows; row++) for (let side = 0; side < 2; side++) {
    const [x, y, w, h] = labelCell((row - 1) * 2 + side);
    g.fillStyle = '#f4f3ee'; g.fillRect(x - 2, y, w + 4, h); rr(x + 2, y + 3, w - 4, h - 6, 7, '#fbfaf6', '#b9b8b2', 1.5);
    const num = String(row), fN = `800 40px ${FONT}`, fL = `700 29px ${FONT}`;
    const mine = row === opts.myRow && (side === 0) === ('ABC'.includes(opts.myLetter));
    if (mine) rr(x + 3, y + 4, w - 6, h - 8, 7, null, '#e0a400', 4);
    const letter = (L, cx) => {
      if (mine && L === opts.myLetter) { g.fillStyle = '#14213f'; g.beginPath(); g.arc(cx, y + h / 2, 17, 0, 7); g.fill(); text(L, cx, y + h / 2 + 2, fL, '#ffd43a', 'center'); }
      else text(L, cx, y + h / 2 + 2, fL, '#33405c', 'center');
    };
    // as read from the aisle when walking aft: the aisle seat is next to the number, the window (pictogram) at the far end
    if (side === 0) {
      text(num, x + 12, y + h / 2 + 2, fN, '#14213f');
      ['C', 'B', 'A'].forEach((L, i) => letter(L, x + 90 + i * 33));
      rr(x + 178, y + 17, 13, 22, 5, null, '#5a6b8c', 2.2);
    } else {
      rr(x + 9, y + 17, 13, 22, 5, null, '#5a6b8c', 2.2);
      ['F', 'E', 'D'].forEach((L, i) => letter(L, x + 44 + i * 33));
      text(num, x + w - 12, y + h / 2 + 2, fN, '#14213f', 'right');
    }
  }
  { // emergency exit placard (cell 52)
    const [x, y, w, h] = labelCell(52); g.fillStyle = '#f4f3ee'; g.fillRect(x - 2, y, w + 4, h); rr(x + 2, y + 3, w - 4, h - 6, 6, '#c8202a');
    text('ACİL ÇIKIŞ', x + w / 2, y + 20, `800 22px ${FONT}`, '#fff', 'center'); text('EMERGENCY EXIT', x + w / 2, y + 41, `600 14px ${FONT}`, '#ffe9e9', 'center');
  }
  { // galley front: cupboards, coffee makers, oven, two trolleys
    const [x, y, w, h] = CELL.galley; const st = g.createLinearGradient(x, y, x + w, y); st.addColorStop(0, '#b7bbc0'); st.addColorStop(0.5, '#cdd1d5'); st.addColorStop(1, '#b2b6bb');
    g.fillStyle = st; g.fillRect(x, y, w, h);
    for (let i = 0; i < 3; i++) { rr(x + 6 + i * 83, y + 6, 78, 84, 4, '#c6cace', '#8d9197'); rr(x + 34 + i * 83, y + 72, 22, 8, 2, '#c8202a'); }
    g.fillStyle = '#2b2e33'; g.fillRect(x + 6, y + 98, w - 12, 96);
    for (let i = 0; i < 2; i++) { rr(x + 16 + i * 70, y + 108, 58, 76, 4, '#17191c', '#555a61'); rr(x + 28 + i * 70, y + 138, 34, 40, 6, '#40444a', '#9aa0a8'); g.fillStyle = '#3ddc84'; g.fillRect(x + 24 + i * 70, y + 116, 8, 4); }
    rr(x + 160, y + 106, 84, 80, 4, '#aeb3b8', '#6d7178'); g.fillStyle = '#1b1d20'; g.fillRect(x + 168, y + 124, 68, 44); rr(x + 172, y + 112, 60, 6, 3, '#dfe2e5');
    g.fillStyle = '#9da2a8'; g.fillRect(x, y + 198, w, 8);
    for (let i = 0; i < 2; i++) {
      rr(x + 8 + i * 122, y + 212, 116, 166, 4, '#c9cdd1', '#7d8188');
      g.strokeStyle = '#9a9ea5'; g.lineWidth = 1.5; for (let k = 1; k < 5; k++) { g.beginPath(); g.moveTo(x + 14 + i * 122, y + 212 + k * 33); g.lineTo(x + 118 + i * 122, y + 212 + k * 33); g.stroke(); }
      rr(x + 50 + i * 122, y + 220, 32, 12, 3, '#c8202a'); rr(x + 44 + i * 122, y + 358, 44, 12, 3, '#2f3237');
    }
  }
  { // passenger service unit: reading lights, air vents, signs, call button
    const [x, y, w, h] = CELL.psu; rr(x, y, w, h, 0, '#e9e8e3'); rr(x + 5, y + 5, w - 10, h - 10, 12, '#f1f0eb', '#bdbcb6', 2);
    for (let i = 0; i < 3; i++) {
      const cx = x + 44 + i * 44; g.fillStyle = '#8a8c8e'; g.beginPath(); g.arc(cx, y + 40, 15, 0, 7); g.fill();
      const lg = g.createRadialGradient(cx, y + 40, 1, cx, y + 40, 12); lg.addColorStop(0, '#fffdf2'); lg.addColorStop(1, '#f1e7c3'); g.fillStyle = lg; g.beginPath(); g.arc(cx, y + 40, 11.5, 0, 7); g.fill();
      g.fillStyle = '#3a3c40'; g.beginPath(); g.arc(cx, y + 90, 14, 0, 7); g.fill(); g.fillStyle = '#9a9da1'; g.beginPath(); g.arc(cx, y + 90, 10, 0, 7); g.fill(); g.fillStyle = '#26282b'; g.beginPath(); g.arc(cx, y + 90, 5, 0, 7); g.fill();
    }
    rr(x + 172, y + 20, 70, 34, 5, '#191b1e', '#6b6e73'); rr(x + 180, y + 72, 24, 24, 6, '#e2861c', '#8a5a1a'); rr(x + 214, y + 72, 24, 24, 12, '#d5d7da', '#8f9296');
    g.fillStyle = '#5b5e62'; for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) { g.beginPath(); g.arc(x + 182 + i * 12, y + 106 + j * 8, 1.8, 0, 7); g.fill(); }
  }
  { // lit "fasten seat belt" tile
    const [x, y, w, h] = CELL.belt; rr(x, y, w, h, 0, '#101114'); g.strokeStyle = '#ffb347'; g.lineWidth = 6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x + 14, y + 50); g.lineTo(x + 36, y + 50); g.moveTo(x + 58, y + 50); g.lineTo(x + 76, y + 50); g.stroke(); rr(x + 34, y + 38, 26, 24, 5, null, '#ffb347', 5);
    g.lineCap = 'butt';
  }
  { // cabin exit sign
    const [x, y, w, h] = CELL.exit; rr(x, y, w, h, 0, '#0b7a3b'); rr(x + 4, y + 4, w - 8, h - 8, 6, null, '#d8ffe6', 2);
    text('ÇIKIŞ', x + 18, y + h / 2 + 2, `800 44px ${FONT}`, '#ffffff'); text('EXIT', x + w - 16, y + h / 2 + 3, `700 30px ${FONT}`, '#d6ffe4', 'right');
  }
  const sign = (cell, tr, en, arrow, extra) => { // airport sign: black, white Turkish, yellow English, blue box
    const [x, y, w, h] = cell; rr(x, y, w, h, 0, '#0c0d10'); rr(x + 8, y + 10, 72, h - 20, 6, '#0b5cad');
    g.save(); g.translate(x + 44, y + h / 2); g.rotate(arrow); g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(-20, 0); g.lineTo(20, 0); g.moveTo(4, -16); g.lineTo(20, 0); g.lineTo(4, 16); g.stroke(); g.restore(); g.lineCap = 'butt';
    text(tr, x + 94, y + 30, `700 30px ${FONT}`, '#ffffff'); text(en, x + 94, y + 66, `600 24px ${FONT}`, '#ffd200');
    if (extra) text(extra, x + w - 12, y + 30, `700 22px ${FONT}`, '#ffffff', 'right');
  };
  sign(CELL.board, 'Uçağa Biniş', 'Boarding', -HALF, opts.flight || '');
  sign(CELL.out, 'Çıkış · Bagaj Alım', 'Exit · Baggage Claim', -HALF);
  { // fuselage title (same white as the paint)
    const [x, y, w, h] = CELL.title; g.fillStyle = '#f2f2f0'; g.fillRect(x, y, w, h);
    text('ANKA', x + 8, y + 44, `800 74px ${FONT}`, '#1b2e57'); g.fillStyle = '#c8202a'; g.beginPath(); g.moveTo(x + 214, y + 62); g.quadraticCurveTo(x + 262, y + 6, x + 350, y + 8); g.quadraticCurveTo(x + 280, y + 26, x + 244, y + 70); g.fill();
    text('HAVA YOLLARI', x + 226, y + 66, `700 17px ${FONT}`, '#1b2e57');
  }
  { // tail logo on red
    const [x, y, w, h] = CELL.tail; g.fillStyle = '#c8202a'; g.fillRect(x, y, w, h); g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(x + 18, y + 120); g.quadraticCurveTo(x + 70, y + 20, x + 166, y + 16); g.quadraticCurveTo(x + 96, y + 56, x + 74, y + 126); g.quadraticCurveTo(x + 50, y + 104, x + 18, y + 120); g.fill();
    text('AK', x + w / 2 + 14, y + 148, `800 46px ${FONT}`, '#fff', 'center');
  }
  { const [x, y, w, h] = CELL.wc; rr(x, y, w, h, 0, '#27496d'); text('WC', x + w / 2, y + 30, `800 30px ${FONT}`, '#fff', 'center');
    g.fillStyle = '#fff'; for (const cx of [x + 28, x + 60]) { g.beginPath(); g.arc(cx, y + 54, 6, 0, 7); g.fill(); g.fillRect(cx - 6, y + 62, 12, 18); } }
  { const [x, y, w, h] = CELL.cockpit; rr(x, y, w, h, 0, '#e9e8e3'); rr(x + 4, y + 4, w - 8, h - 8, 5, '#fff', '#c8202a', 3);
    text('KOKPİT', x + w / 2, y + 32, `800 28px ${FONT}`, '#c8202a', 'center'); text('Yetkisiz giriş yasaktır', x + w / 2, y + 62, `600 13px ${FONT}`, '#333', 'center'); }
  { const [x, y, w, h] = CELL.welcome; rr(x, y, w, h, 0, '#f6f5f1'); g.fillStyle = '#c8202a'; g.beginPath(); g.moveTo(x + 14, y + 62); g.quadraticCurveTo(x + 36, y + 14, x + 84, y + 12); g.quadraticCurveTo(x + 50, y + 32, x + 40, y + 66); g.fill();
    text('Anka Hava Yolları', x + 96, y + 34, `800 27px ${FONT}`, '#1b2e57'); text(`Hoş geldiniz · ${opts.flight || 'AK'}${opts.toCity ? ' · ' + opts.toCity : ''}`, x + 96, y + 66, `600 17px ${FONT}`, '#4a5570'); }
  g.fillStyle = '#ffffff'; g.fillRect(0, AH - 18, 18, 18);        // uv (0, 0): plain white, for faces that only use vertex colours
  return canvasTex(cv, { aniso: 8 });
}

/** Tiling noise on a p x p lattice. */
const tnoise = (x, y, p) => { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), w = (a, b) => hash2(((a % p) + p) % p, ((b % p) + p) % p + p * 7); return lerp(lerp(w(i, j), w(i + 1, j), sx), lerp(w(i, j + 1), w(i + 1, j + 1), sx), sy); };
function pixelTex(n, fn, o) {
  const cv = makeCanvas(n, n), g = cv.getContext('2d'), im = g.createImageData(n, n), d = im.data, out = [0, 0, 0];
  for (let y = 0, k = 0; y < n; y++) for (let x = 0; x < n; x++, k += 4) { fn(x, y, out); d[k] = out[0] * 255; d[k + 1] = out[1] * 255; d[k + 2] = out[2] * 255; d[k + 3] = 255; }
  g.putImageData(im, 0, 0);
  return canvasTex(cv, o);
}
function paintTextures(opts) {
  const T = { atlas: paintAtlas(opts) };
  // carpet / floor grain (grey, tinted by vertex colours)
  T.carpet = pixelTex(64, (x, y, o) => { const v = 0.62 + 0.3 * hash2(x, y) + 0.08 * ((x + y) % 4 === 0 ? 1 : 0) + ((x % 16 === 0 || y % 16 === 0) ? -0.06 : 0); o[0] = o[1] = o[2] = clamp(v, 0, 1); }, { repeat: true, aniso: 8 });
  // concrete and asphalt: blotches and grain
  T.apron = pixelTex(128, (x, y, o) => { const v = 0.66 + 0.2 * tnoise(x / 16, y / 16, 8) + 0.1 * tnoise(x / 4, y / 4, 32) + 0.08 * hash2(x, y); o[0] = o[1] = o[2] = clamp(v, 0, 1); }, { repeat: true, aniso: 8 });
  // ground detail: R built-up (streets and roofs), G countryside, B slow variation
  T.detail = pixelTex(256, (x, y, o) => {
    const bx = x % 32, by = y % 24, street = bx < 3 || by < 3 || (hash2(x >> 5, y / 24 | 0) < 0.3 && bx > 14 && bx < 17);
    const roof = hash2((x / 8 | 0) + 91, (y / 6 | 0) + 17), yard = hash2((x / 8 | 0) + 5, (y / 6 | 0) + 55) < 0.22;
    o[0] = street ? 0.3 : yard ? 0.42 : 0.42 + 0.36 * roof;
    o[1] = 0.36 + 0.2 * tnoise(x / 8, y / 8, 32) + 0.12 * tnoise(x / 2, y / 2, 128) + (tnoise(x / 64, y / 64, 4) > 0.5 && (x + (y >> 1)) % 5 === 0 ? -0.07 : 0);
    o[2] = tnoise(x / 32, y / 32, 8);
  }, { repeat: true, linear: true, aniso: 4 });
  // cloud tops
  T.cloud = pixelTex(256, (x, y, o) => { const a = tnoise(x / 32, y / 32, 8) * 0.55 + tnoise(x / 12, y / 12, 21) * 0.3 + tnoise(x / 4, y / 4, 64) * 0.15, v = 0.52 + 0.48 * smooth(0.3, 0.72, a); o[0] = v * 0.94; o[1] = v * 0.97; o[2] = Math.min(1, v * 1.04); }, { repeat: true, aniso: 8 });
  // fan face: blades and a spinner with a white spiral
  { const cv = makeCanvas(256, 256), g = cv.getContext('2d'); g.fillStyle = '#0a0b0d'; g.fillRect(0, 0, 256, 256); g.translate(128, 128);
    for (let i = 0; i < 24; i++) { g.rotate(PI / 12); const gr = g.createLinearGradient(0, -8, 0, 12); gr.addColorStop(0, '#8d949c'); gr.addColorStop(1, '#23262b'); g.fillStyle = gr; g.beginPath(); g.moveTo(26, -3); g.quadraticCurveTo(80, -20, 122, -9); g.lineTo(122, 14); g.quadraticCurveTo(78, 2, 26, 5); g.fill(); }
    g.fillStyle = '#2a2d33'; g.beginPath(); g.arc(0, 0, 30, 0, 7); g.fill(); g.strokeStyle = '#f2f2f2'; g.lineWidth = 5; g.beginPath(); for (let a = 0; a < 5.2; a += 0.2) g.lineTo(Math.cos(a) * a * 5, Math.sin(a) * a * 5); g.stroke();
    T.fan = canvasTex(cv); T.fan.center.set(0.5, 0.5); }
  return T;
}

// ====================================================================== aircraft: shapes
const fusR = s => s < 6.2 ? RF * Math.sqrt(Math.max(0, 1 - (1 - s / 6.2) ** 2)) : s <= 28 ? RF : RF * (1 - 0.86 * Math.pow(Math.min(1, (s - 28) / (LEN - 28)), 1.7));
const fusY = s => s < 6.2 ? YC - 0.55 * (1 - s / 6.2) ** 2 : s <= 28 ? YC : YC + (RF - fusR(s)) * 0.8;
/** Point of the skin at station s: angle a is measured from +x (the left side) towards the top; off = outside the skin. */
const skinPt = (s, a, off = 0) => { const r = fusR(s) + off; return [r * Math.cos(a), fusY(s) + r * Math.sin(a), zOf(s)]; };
const DOOR_A0 = -16.4 * DEG, DOOR_A1 = 41.8 * DEG;      // the boarding door reaches from the floor to 1.85 m
const WIN_Y = 1.05, WIN_A = Math.asin((WIN_Y - YC) / RF); // cabin windows: height of their middle, and its angle on the skin
/** z of the middle of every cabin window (both sides): one beside each seat row and one between rows. */
const WIN_Z = []; for (let r = 1; r <= 26; r++) WIN_Z.push(rowZ(r) - 0.06, rowZ(r) - 0.45);

/** Smooth patch through P(u, v) (u, v in 0..1), nu x nv quads, facing the point `face`. uv = atlas cell or null. */
function gridPatch(G, P, nu, nv, col, uv, face) {
  const r = uv || [0, 0, 0, 0], k0 = G.count, pts = [], W = nu + 1;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pts.push(P(i / nu, j / nv));
  let fl = null;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = pts[j * W + i], a = pts[j * W + Math.max(i - 1, 0)], b = pts[j * W + Math.min(i + 1, nu)], c = pts[Math.max(j - 1, 0) * W + i], d = pts[Math.min(j + 1, nv) * W + i];
    let nx = (b[1] - a[1]) * (d[2] - c[2]) - (b[2] - a[2]) * (d[1] - c[1]), ny = (b[2] - a[2]) * (d[0] - c[0]) - (b[0] - a[0]) * (d[2] - c[2]), nz = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    if (fl === null) fl = nx * (face[0] - p[0]) + ny * (face[1] - p[1]) + nz * (face[2] - p[2]) < 0;
    if (fl) { nx = -nx; ny = -ny; nz = -nz; }
    G.v(p[0], p[1], p[2], nx, ny, nz, col, lerp(r[0], r[2], i / nu), lerp(r[1], r[3], j / nv));
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = k0 + j * W + i, b = a + 1, c = b + W, d = a + W;
    if (fl) G.i.push(a, c, b, a, d, c); else G.i.push(a, b, c, a, c, d);
  }
  return G;
}
/** Patch lying on the skin, stations s0..s1, angles a0..a1; side -1 = right side of the aircraft (text still reads right). */
function skinPatch(G, s0, s1, a0, a1, col, uv, side = 1, off = 0.012, ns = 2, na = 3) {
  return gridPatch(G, (u, v) => { const q = skinPt(lerp(s0, s1, side > 0 ? u : 1 - u), lerp(a0, a1, v), off); q[0] *= side; return q; }, ns, na, col, uv, [side * 80, YC, zOf((s0 + s1) / 2)]);
}
/** Flat octagon (a rounded window from a distance) on the skin. */
function skinOct(G, s, a, hw, hh, cut, col, side, off = 0.014) {
  const c = skinPt(s, a, off), tx = -Math.sin(a), ty = Math.cos(a), k0 = G.count;
  const pts = [[-hw + cut, -hh], [hw - cut, -hh], [hw, -hh + cut], [hw, hh - cut], [hw - cut, hh], [-hw + cut, hh], [-hw, hh - cut], [-hw, -hh + cut]];
  for (const [dz, dv] of pts) G.v(side * (c[0] + tx * dv), c[1] + ty * dv, c[2] + dz, side * Math.cos(a), Math.sin(a), 0, col);
  for (let i = 1; i < 7; i++) if (side > 0) G.i.push(k0, k0 + i + 1, k0 + i); else G.i.push(k0, k0 + i, k0 + i + 1);
}

/** Outline of an aerofoil section: upper side from the trailing edge to the nose, lower side back, and a blunt
 *  trailing face (hard edges). le = leading edge point; the chord runs to -z; n = unit thickness direction;
 *  tc = thickness / chord; c0..c1 = part of the chord. 2 NU + 3 points; quad 2 NU + 1 is the trailing face. */
const NU = 9;
function foil(le, chord, n, tc, c0 = 0, c1 = 1, camber = 0.014) {
  const up = [], lo = [];
  for (let i = 0; i < NU; i++) {
    const c = c0 + (c1 - c0) * Math.pow(i / (NU - 1), 2.2);
    const yt = 5 * tc * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1015 * c * c * c * c) + 0.0012, yc = 4 * camber * c * (1 - c);
    const z = le[2] - c * chord, a = (yc + yt) * chord, b = (yc - yt) * chord;
    up.push([le[0] + n[0] * a, le[1] + n[1] * a, z + n[2] * a]); lo.push([le[0] + n[0] * b, le[1] + n[1] * b, z + n[2] * b]);
  }
  const ring = [], gap = Math.hypot(up[0][0] - lo[0][0], up[0][1] - lo[0][1]);
  for (let i = NU - 1; i >= 0; i--) ring.push(up[i]);
  ring.push([(up[0][0] + lo[0][0]) / 2, (up[0][1] + lo[0][1]) / 2, up[0][2] + gap * 0.35]);
  for (let i = 0; i < NU; i++) ring.push(lo[i]);
  ring.push(lo[NU - 1].slice(), up[NU - 1].slice());
  return ring;
}
const K_TE = 2 * NU + 1;

// wing planform (left wing; x = distance from the centre line)
const DIH = Math.atan(0.0893), WN = [-Math.sin(DIH), Math.cos(DIH), 0], KINK = 6.4, TIPX = 17.05;
const wLE = x => 12.0 + (x - RF) * 0.51;
const wTE = x => x <= KINK ? 18.6 : 18.6 + (x - KINK) * 0.25;
const wY = x => -1.12 + (x - RF) * 0.0893;
const wTC = x => x <= KINK ? lerp(0.15, 0.118, clamp((x - RF) / (KINK - RF), 0, 1)) : lerp(0.118, 0.105, (x - KINK) / (TIPX - KINK));
const wingSec = (x, c0 = 0, c1 = 1, fat = 1, fwd = 0) => foil([x, wY(x), zOf(wLE(x)) + fwd], wTE(x) - wLE(x), WN, wTC(x) * fat, c0, c1);
/** Point on the wing surface at span x and chord fraction c: side +1 upper, -1 lower; lift = distance off the surface. */
function wingPt(x, c, side = 1, lift = 0) {
  const ch = wTE(x) - wLE(x), tc = wTC(x);
  const yt = 5 * tc * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1015 * c * c * c * c) + 0.0012, h = (4 * 0.014 * c * (1 - c) + side * yt) * ch + side * lift;
  return [x + WN[0] * h, wY(x) + WN[1] * h, zOf(wLE(x) + c * ch)];
}
const ENG_X = 5.75, ENG_Y = -1.80;

/** Fuselage with fin, tailplane, belly fairing and everything painted on it. One mesh. */
function buildFuselage(G) {
  const white = C(WHITE), red = C(RED), glass = C(0x121a24), grey = C(0xc3c8cf), dark = C(0x33363b);
  const A = []; for (let i = 0; i < 40; i++) A.push((-180 + 9 * i) * DEG);
  A[18] = DOOR_A0; A[25] = DOOR_A1;
  const SS = [0, 0.06, 0.25, 0.6, 1.1, 1.7, 2.4, 3.2, 4.1, Z0 - DOOR, Z0 + DOOR, 6.2, 10, 14, 18, 22, 25, 28, -1, 33, 34.5, 36, 37, LEN];
  const rings = SS.map(s => A.map(a => skinPt(s < 0 ? 30.6 - 1.6 * Math.sin(a) : s, a)));   // ring 18 is slanted: the red tail starts there
  G.loft(rings, { col: r => r >= 18 ? red : white, skip: (r, k) => r === 9 && k >= 18 && k < 25, capB: true, capColB: dark });
  // belly fairing under the wing
  const BS = [[10.2, 0], [11.2, 0.8], [12.6, 1], [15.5, 1], [18, 1], [19.6, 0.7], [20.8, 0]], br = [];
  for (const [s, f] of BS) { const ring = []; for (let i = 0; i <= 14; i++) { const t = i / 14, a = (-4 - 172 * t) * DEG, r = RF - 0.02 + f * 0.3 * Math.pow(Math.sin(PI * t), 0.6); ring.push([r * Math.cos(a), YC + r * Math.sin(a) - f * 0.06 * Math.sin(PI * t), zOf(s)]); } br.push(ring); }
  G.loft(br, { closed: false, col: grey, away: [0, YC, zOf(15)] });
  // fin and tailplane
  const fin = y => foil([0, y, zOf(29.9 + (y - 2) * 0.896)], 6.8 - (y - 2) * 0.708, [1, 0, 0], 0.1, 0, 1, 0);
  G.loft([fin(2), fin(5), fin(8.36)], { col: red, capB: true });
  for (const sd of [1, -1]) {
    const n = [-sd * Math.sin(6 * DEG), Math.cos(6 * DEG), 0], st = t => foil([sd * lerp(0.5, 6.2, t), lerp(1.25, 1.85, t), zOf(lerp(32.9, 35.9, t))], lerp(3.4, 1.4, t), n, 0.09, 0, 1, 0);
    G.loft([st(0), st(0.5), st(1)], { col: white, capB: true });
  }
  // painted on: cabin windows, flight deck glazing, doors, titles, tail logo
  for (const sd of [1, -1]) {
    for (const z of WIN_Z) skinOct(G, Z0 - z, WIN_A, 0.115, 0.165, 0.062, glass, sd);
    skinPatch(G, 1.3, 2.1, 52 * DEG, 84 * DEG, glass, null, sd, 0.012, 2, 3);
    skinPatch(G, 2.17, 2.8, 36 * DEG, 64 * DEG, glass, null, sd, 0.012, 2, 3);
    skinPatch(G, 2.87, 3.45, 38 * DEG, 60 * DEG, glass, null, sd, 0.012, 2, 2);
    skinPatch(G, 7.3, 11.7, 27 * DEG, 56.7 * DEG, [1, 1, 1], cellUV(CELL.title), sd, 0.012, 6, 4);
    const outline = (s0, s1, a0, a1) => {                                   // door seams
      const w = 0.012, wa = w / RF;
      skinPatch(G, s0, s0 + w, a0, a1, dark, null, sd, 0.008, 1, 5); skinPatch(G, s1 - w, s1, a0, a1, dark, null, sd, 0.008, 1, 5);
      skinPatch(G, s0, s1, a0, a0 + wa, dark, null, sd, 0.008, 1, 1); skinPatch(G, s0, s1, a1 - wa, a1, dark, null, sd, 0.008, 1, 1);
      skinOct(G, (s0 + s1) / 2, lerp(a0, a1, 0.72), 0.08, 0.1, 0.04, glass, sd);
    };
    if (sd < 0) outline(Z0 - DOOR, Z0 + DOOR, DOOR_A0, DOOR_A1);            // right front service door (the left one is real)
    outline(28.36, 29.14, -15 * DEG, 40 * DEG);                             // rear doors
    for (const s of [14.3, 15.2]) { const w = 0.01; skinPatch(G, s, s + w, 2 * DEG, 31 * DEG, dark, null, sd, 0.008, 1, 3); skinPatch(G, s + 0.5, s + 0.5 + w, 2 * DEG, 31 * DEG, dark, null, sd, 0.008, 1, 3); } // overwing exits
    // tail logo, following the fin's surface
    gridPatch(G, (u, v) => {
      const y = lerp(3.5, 6.3, v), ch = 6.8 - (y - 2) * 0.708, sL = 29.9 + (y - 2) * 0.896, s = lerp(33.4, 36.2, sd > 0 ? u : 1 - u), c = clamp((s - sL) / ch, 0.02, 0.98);
      const yt = 0.5 * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1015 * c * c * c * c) * ch;
      return [sd * (yt + 0.014), y, zOf(s)];
    }, 5, 4, [1, 1, 1], cellUV(CELL.tail), [sd * 80, 5, zOf(34.8)]);
  }
  return G;
}

/** The boarding door (left front): outer skin and inner lining, built in its closed position. */
function buildDoor(Go, Gi) {
  const s0 = Z0 - DOOR + 0.012, s1 = Z0 + DOOR - 0.012, a0 = DOOR_A0 + 0.006, a1 = DOOR_A1 - 0.006, NA = 9;
  const strip = off => [s0, s1].map(s => Array.from({ length: NA }, (_, i) => skinPt(s, lerp(a0, a1, i / (NA - 1)), off)));
  Go.loft(strip(0), { closed: false, col: C(WHITE), away: [0, YC, 0] });
  skinOct(Go, Z0, lerp(a0, a1, 0.72), 0.08, 0.1, 0.04, C(0x121a24), 1, 0.006);
  skinPatch(Go, Z0 - 0.3, Z0 + 0.3, 2 * DEG, 3.2 * DEG, C(0x8a8f96), null, 1, 0.004, 1, 1);        // handle recess
  const lin = C(0xdedcd4), trim = C(0x8d9096);
  Gi.loft(strip(-0.115), { closed: false, col: lin, toward: [0, YC, 0] });
  // edges of the door (seen when it stands open)
  for (const s of [s0, s1]) Gi.loft([0, -0.115].map(off => Array.from({ length: NA }, (_, i) => skinPt(s, lerp(a0, a1, i / (NA - 1)), off))), { closed: false, col: trim, toward: [1.9, 0.9, s === s0 ? 60 : -60] });
  const mid = skinPt(Z0, 0, -0.115);
  Gi.box(0.2, 0.52, 0.7, mid[0] - 0.13, 0.36, 0, C(0xc9c6bd), 0, 0, 0.12);                        // slide bustle
  Gi.box(0.05, 0.05, 0.32, skinPt(Z0, 22 * DEG, -0.17)[0], skinPt(Z0, 22 * DEG, -0.17)[1], 0, trim);   // handle
  Gi.box(0.02, 0.2, 0.16, skinPt(Z0, 31 * DEG, -0.13)[0], skinPt(Z0, 31 * DEG, -0.13)[1], 0, C(0x1a2330), 0, 0, 31 * DEG);   // window
}

/** Left wing with engine and pylon (static part). The right wing is the same geometry mirrored by its group. */
function buildWing(G) {
  const up = C(0xc3c8ce), lo = C(0xb2b7be), edge = C(0x767b83), metal = C(0xd3d6da), white = C(WHITE), dark = C(0x24262a);
  const wcol = (r, k) => k === K_TE ? edge : k >= NU - 2 && k <= NU + 1 ? metal : k < NU ? up : lo;
  G.loft([wingSec(1.5), wingSec(2.05)], { col: wcol, capB: true, capColB: edge });
  G.loft([wingSec(2.05, 0, 0.7), wingSec(6.3, 0, 0.7)], { col: wcol });
  G.loft([wingSec(6.3), wingSec(KINK), wingSec(6.5)], { col: wcol, capA: true, capB: true, capColA: edge, capColB: edge });
  G.loft([wingSec(6.5, 0, 0.7), wingSec(12.5, 0, 0.7)], { col: wcol });
  // aileron part, tip and the upturned sharklet
  const R = 0.7, p1 = 80 * DEG, lArc = R * (p1 - DIH), L = lArc + 1.7, tipY = wY(TIPX), outer = [wingSec(12.5), wingSec(16.4), wingSec(TIPX)];
  for (const l of [lArc * 0.33, lArc * 0.66, lArc, lArc + 0.85, L]) {
    const ph = Math.min(p1, DIH + l / R), e = Math.max(0, l - lArc);
    const x = TIPX + R * (Math.sin(ph) - Math.sin(DIH)) + Math.cos(p1) * e, y = tipY + R * (Math.cos(DIH) - Math.cos(ph)) + Math.sin(p1) * e;
    outer.push(foil([x, y, zOf(wLE(TIPX) + 0.9 * l)], lerp(wTE(TIPX) - wLE(TIPX), 0.55, l / L), [-Math.sin(ph), Math.cos(ph), 0], 0.09));
  }
  G.loft(outer, { col: (r, k) => r >= 3 ? (k === K_TE ? edge : white) : wcol(r, k), capA: true, capB: true, capColA: edge });
  // flap track fairings
  for (const x of [3.9, 8.1, 11.3]) {
    const te = wTE(x), y = wY(x) - 0.3, rings = [[te - 2.7, 0.15], [te - 1.6, 1], [te - 0.2, 1], [te + 0.95, 0.2]].map(([s, f]) => Array.from({ length: 8 }, (_, i) => [x + 0.15 * f * Math.cos(i * PI / 4), y + 0.2 * f * Math.sin(i * PI / 4) + (s > te ? -0.05 : 0), zOf(s)]));
    G.loft(rings, { col: lo, capA: true, capB: true });
  }
  // engine: inlet, cowl, core and plug
  const N = 20, ring = (s, r) => Array.from({ length: N }, (_, i) => [ENG_X + r * Math.cos(i / N * 2 * PI), ENG_Y + r * Math.sin(i / N * 2 * PI), zOf(s)]);
  const prof = [[11.55, 0.87], [11.0, 0.9], [10.88, 0.96], [10.93, 1.04], [11.3, 1.1], [12.0, 1.13], [12.9, 1.04], [13.6, 0.82], [13.6, 0.77], [13.15, 0.74]];
  G.loft(prof.map(q => ring(q[0], q[1])), { col: r => r < 1 ? C(0x8e949b) : r < 3 ? metal : r < 4 ? C(RED) : r < 7 ? white : dark });
  G.loft([ring(13.15, 0.74), ring(13.15, 0.58)], { col: dark, toward: [ENG_X, ENG_Y, zOf(30)] });
  G.loft([[12.9, 0.66], [13.7, 0.6], [14.2, 0.42], [14.24, 0.34]].map(q => ring(q[0], q[1])), { col: C(0x6d7178) });
  G.loft([[14.1, 0.3], [14.85, 0.03]].map(q => ring(q[0], q[1])), { col: C(0x55595f), capB: true });
  // pylon
  const py = (s, yb, yt, hw) => [[ENG_X - hw, yb, zOf(s)], [ENG_X + hw, yb, zOf(s)], [ENG_X + hw, yt, zOf(s)], [ENG_X - hw, yt, zOf(s)]];
  G.loft([py(11.35, -0.8, -0.7, 0.05), py(12.6, -0.95, -0.5, 0.17), py(13.9, -1.02, -0.66, 0.19), py(15.1, -1.2, -0.86, 0.17), py(16.4, -1.02, -0.95, 0.05)], { col: white, capA: true, capB: true });
  return G;
}
/** Moving surfaces of the left wing. Each: { geo, pivot, axis, track } in wing coordinates (geometry relative to pivot). */
function buildWingParts() {
  const v3 = a => new THREE.Vector3(a[0], a[1], a[2]), light = C(0xcdd1d6), edge = C(0x7d828a), metal = C(0xdadcdf), under = C(0x5f646c);
  const rel = (G, p) => { for (let i = 0; i < G.p.length; i += 3) { G.p[i] -= p.x; G.p[i + 1] -= p.y; G.p[i + 2] -= p.z; } return G.build(); };
  const out = { flaps: [], slat: null, spoiler: null };
  for (const [xa, xb] of [[2.08, 6.27], [6.53, 12.47]]) {                                        // flaps
    const G = new Geo(); G.loft([wingSec(xa, 0.725, 1), wingSec(xb, 0.725, 1)], { col: (r, k) => k === K_TE ? edge : light, capA: true, capB: true, capColA: edge, capColB: edge });
    const a = v3(wingPt(xa, 0.725, 0)), b = v3(wingPt(xb, 0.725, 0)), axis = b.clone().sub(a).normalize(), pivot = a.clone().lerp(b, 0.5);
    const track = new THREE.Vector3(WN[0], WN[1], WN[2]).cross(axis).normalize(); if (track.z > 0) track.negate();     // aft, in the wing plane
    track.addScaledVector(new THREE.Vector3(WN[0], WN[1], WN[2]), -0.3).normalize();
    out.flaps.push({ geo: rel(G, pivot), pivot, axis, track });
  }
  { // slats: bare metal shells over the nose of the wing
    const G = new Geo();
    for (const [xa, xb] of [[2.7, 4.95], [6.6, 16.3]]) G.loft([wingSec(xa, 0, 0.115, 1.07, 0.012), wingSec(xb, 0, 0.115, 1.07, 0.012)], { col: (r, k) => k === K_TE ? under : metal, capA: true, capB: true, capColA: edge, capColB: edge });
    const a = v3(wingPt(2.7, 0, 0)), b = v3(wingPt(16.3, 0, 0)), axis = b.clone().sub(a).normalize(), pivot = a.clone().lerp(b, 0.5);
    const track = axis.clone().cross(new THREE.Vector3(WN[0], WN[1], WN[2])).normalize(); if (track.z < 0) track.negate();    // forward
    track.addScaledVector(new THREE.Vector3(WN[0], WN[1], WN[2]), -0.55).normalize();
    out.slat = { geo: rel(G, pivot), pivot, axis, track };
  }
  { // spoilers: four panels ahead of the outer flap, on one hinge line
    const G = new Geo(), c0 = 0.585, c1 = 0.7;
    for (const [xa, xb] of [[6.7, 8.0], [8.05, 9.35], [9.4, 10.7], [10.75, 12.05]]) {
      const A = wingPt(xa, c0, 1, 0.004), B = wingPt(xb, c0, 1, 0.004), Cc = wingPt(xb, c1, 1, 0.022), D = wingPt(xa, c1, 1, 0.022), A2 = wingPt(xa, c0, 1, 0), B2 = wingPt(xb, c0, 1, 0), C2 = wingPt(xb, c1, 1, 0.002), D2 = wingPt(xa, c1, 1, 0.002);
      const upP = [A[0] + WN[0] * 5, A[1] + WN[1] * 5, A[2]], dnP = [A[0] - WN[0] * 5, A[1] - WN[1] * 5, A[2]];
      G.quad(A, B, Cc, D, light, null, upP).quad(A2, B2, C2, D2, under, null, dnP).quad(D, Cc, C2, D2, edge, null, [D[0], D[1], D[2] - 5]);
      G.quad(A, D, D2, A2, edge, null, [A[0] - 5, A[1], A[2]]).quad(B, Cc, C2, B2, edge, null, [B[0] + 5, B[1], B[2]]);
    }
    const a = v3(wingPt(6.7, c0, 1, 0)), b = v3(wingPt(12.05, c0, 1, 0)), axis = b.clone().sub(a).normalize(), pivot = a.clone().lerp(b, 0.5);
    out.spoiler = { geo: rel(G, pivot), pivot, axis, track: new THREE.Vector3() };
  }
  return out;
}
function buildGear(G) {
  const tyre = C(0x1b1c1f), hub = C(0xb9bdc3), leg = C(0xd9dbde), dk = C(0x4a4e55);
  const wheel = (x, y, z, r, w) => { G.cyl(r, r, w, 16, x, y, z, tyre, 0, HALF); G.cyl(r * 0.52, r * 0.52, w + 0.03, 10, x, y, z, hub, 0, HALF); };
  const nz = zOf(5.07), ny = GY + 0.38;
  G.cyl(0.07, 0.085, ny + 1.5, 8, 0, (ny - 1.5) / 2 + 0.0, nz, leg); G.box(0.5, 0.08, 0.08, 0, ny, nz, dk);
  wheel(0.25, ny, nz, 0.38, 0.2); wheel(-0.25, ny, nz, 0.38, 0.2);
  G.box(0.03, 0.75, 0.5, 0.22, -1.75, nz + 0.35, C(WHITE)); G.box(0.03, 0.75, 0.5, -0.22, -1.75, nz + 0.35, C(WHITE));
  for (const sd of [1, -1]) {
    const x = sd * 3.795, my = GY + 0.57;
    G.cyl(0.1, 0.13, my + 1.25, 10, x, (my - 1.25) / 2, PIV, leg); G.box(1.0, 0.12, 0.12, x, my, PIV, dk); G.box(0.08, 0.08, 1.1, x - sd * 0.5, -1.9, PIV + 0.45, dk, 0, -0.6, 0);
    wheel(x + 0.45, my, PIV, 0.57, 0.4); wheel(x - 0.45, my, PIV, 0.57, 0.4);
    G.box(0.03, 0.9, 1.0, x + sd * 0.3, -1.85, PIV, C(0xc3c8cf), 0, 0, sd * 0.35);
  }
  return G;
}

// ====================================================================== cabin
/** Convex polygon (points in order) facing n; uvf(point) -> [u, v] is optional. */
function fan(G, pts, n, col, uvf) {
  const k0 = G.count, a = pts[0], b = pts[1], c = pts[pts.length - 1];
  const cx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), cy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), cz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const fw = cx * n[0] + cy * n[1] + cz * n[2] > 0;
  for (const q of pts) { const t = uvf ? uvf(q) : null; G.v(q[0], q[1], q[2], n[0], n[1], n[2], col, t ? t[0] : 0, t ? t[1] : 0); }
  for (let i = 1; i < pts.length - 1; i++) if (fw) G.i.push(k0, k0 + i, k0 + i + 1); else G.i.push(k0, k0 + i + 1, k0 + i);
  return G;
}
const linR = z => Math.min(RL, fusR(Z0 - z) - 0.115);
/** x of the cabin lining at height y (plain wall, without bins). */
const linX = (z, y) => { const r = linR(z), d = y - fusY(Z0 - z); return Math.sqrt(Math.max(0.01, r * r - d * d)); };
const arcX = y => Math.sqrt(RL * RL - (y - YC) * (y - YC));
/** Half cross-section of the seating area, floor to the middle of the ceiling: side wall, service units, bin,
 *  light cove, ceiling. Points are repeated where an edge must stay sharp; quad 4 is the window band. */
const CAB_PROF = (() => {
  const p = [[arcX(0), 0], [arcX(0.29), 0.29], [arcX(0.55), 0.55], [arcX(0.83), 0.83], [arcX(1.27), 1.27], [arcX(1.44), 1.44], [arcX(1.6), 1.6], [0.74, 1.635], [0.6, 1.67], [0.53, 1.8], [0.485, 1.95], [0.43, 2.1], [0.4, 2.14], [0, 2.2]];
  return [0, 1, 2, 3, 3, 4, 4, 5, 6, 6, 7, 7, 8, 9, 10, 11, 11, 12, 12, 13].map(i => p[i]);
})();
const HS = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.85, 2.0, 2.07];       // heights of the plain lining (door and galley areas)
const Z_FRONT = -0.65, Z_REAR = -21.6, Z_END = -23.9, Z_COCKPIT = 1.5;
const WIN_HW = 0.115, WIN_HH = 0.17;                             // half size of the window opening

function buildCabinShell(o, sh, tx, fl, li, pn) {
  const wall = C(0xe3e1d9), dado = C(0xc4c2ba), psu = C(0xdbd9d1), bin = C(0xecebe5), ceil = C(0xeeede7), reveal = C(0xcbc9c1), mono = C(0xd8d6ce), monoDk = C(0xc2c0b8), trim = C(0x8d9096), seam = C(0xa5a39b), blind = C(0xe9e7df);
  const colK = k => k < 1 ? dado : k < 9 ? wall : k < 11 ? psu : k < 16 ? bin : ceil;
  // ---- lining of the seating area, with the window openings
  const zs = [Z_FRONT]; for (const zw of WIN_Z) zs.push(zw + 0.15, zw - 0.15); zs.push(Z_REAR);
  const B0 = CAB_PROF[3], B1 = CAB_PROF[5], bl = Math.hypot(B1[0] - B0[0], B1[1] - B0[1]) / 2, tX = (B1[0] - B0[0]) / (2 * bl), tY = (B1[1] - B0[1]) / (2 * bl), bx = (B0[0] + B1[0]) / 2, by = (B0[1] + B1[1]) / 2;
  const per = [];                                                 // 24 directions round an opening: corners and five points per side
  for (let i = 0; i < 6; i++) per.push([lerp(-1, 1, i / 6), -1]); for (let i = 0; i < 6; i++) per.push([1, lerp(-1, 1, i / 6)]);
  for (let i = 0; i < 6; i++) per.push([lerp(1, -1, i / 6), 1]); for (let i = 0; i < 6; i++) per.push([-1, lerp(1, -1, i / 6)]);
  for (const sd of [1, -1]) {
    sh.loft(zs.map(z => CAB_PROF.map(p => [sd * p[0], p[1], z])), { closed: false, col: (r, k) => colK(k), skip: (r, k) => k === 4 && r % 2 === 1, toward: [0, 1.1, -11] });
    WIN_Z.forEach((zw, wi) => {
      /** dz along the cabin, dt up the band, out = outboard of the band */
      const P = (dz, dt, out) => [sd * (bx + tX * dt + tY * out), by + tY * dt - tX * out, zw + dz];
      const rect = per.map(([a, b]) => P(a * 0.15, b * bl, 0));
      const oval = (hw, hh, out) => per.map(([a, b]) => { const th = Math.atan2(b, a); return P(Math.cos(th) * hw, Math.sin(th) * hh, out); });
      const ovA = oval(0.13, 0.19, 0.003), ovB = oval(WIN_HW, WIN_HH, 0.075), inw = [-sd * tY, tX, 0];
      for (let i = 0; i < per.length; i++) { const j = (i + 1) % per.length; sh.quad(rect[i], rect[j], ovA[j], ovA[i], wall, null, [0, 1.05, zw]); }
      sh.loft([ovA, ovB], { col: reveal, toward: P(0, 0, 0.04) });
      fan(pn, ovB, inw, [1, 1, 1]);
      const row = (wi >> 1) + 1, rs = hash2(wi * 7 + 3, sd + 5), f = Math.abs(row - o.myRow) <= 1 ? 0 : rs < 0.1 ? 1 : rs < 0.2 ? 0.55 : rs < 0.3 ? 0.28 : 0;
      if (f > 0) sh.quad(P(-0.14, 0.2 - f * 0.4, 0.014), P(0.14, 0.2 - f * 0.4, 0.014), P(0.14, 0.2, 0.014), P(-0.14, 0.2, 0.014), blind, null, [0, 1.05, zw]);   // window blind, partly down
    });
    // bin seams and latches
    for (let b = 0; b <= 13; b++) {
      const z = Z_FRONT + (Z_REAR - Z_FRONT) * b / 13;
      if (b > 0 && b < 13) for (let k = 11; k < 15; k++) { const p = CAB_PROF[k], q = CAB_PROF[k + 1]; sh.quad([sd * (p[0] - 0.003), p[1], z - 0.006], [sd * (p[0] - 0.003), p[1], z + 0.006], [sd * (q[0] - 0.003), q[1], z + 0.006], [sd * (q[0] - 0.003), q[1], z - 0.006], seam, null, [0, 1.6, z]); }
      if (b < 13) sh.box(0.02, 0.03, 0.16, sd * 0.588, 1.69, z + (Z_REAR - Z_FRONT) / 26, trim);
    }
  }
  // ---- plain lining of the door and galley areas, front and rear
  const svc = (z, sd) => {                                        // (the point at 1.85 m is the top of the door opening: same angle as on the skin)
    const r = HS.map(y => { if (y !== 1.85) return [sd * linX(z, y), y, z]; const q = skinPt(Z0 - z, DOOR_A1, -0.115); return [sd * q[0], q[1], z]; });
    r.push([sd * 0.4, 2.14, z], [0, 2.2, z]); return r;
  };
  for (const sd of [1, -1]) {
    sh.loft([Z_COCKPIT, 0.65, DOOR, -DOOR, Z_FRONT].map(z => svc(z, sd)), { closed: false, col: (r, k) => k >= 9 ? ceil : wall, skip: (r, k) => sd > 0 && r === 2 && k < 6, toward: [0, 1.1, 0.4] });
    sh.loft([Z_REAR, -22.8, -22.95, -23.75, Z_END].map(z => svc(z, sd)), { closed: false, col: (r, k) => k >= 9 ? ceil : wall, toward: [0, 1.1, -22.7] });
  }
  // boarding door: frame between skin and lining, threshold
  for (const s of [Z0 - DOOR, Z0 + DOOR]) sh.loft([0, -0.118].map(off => Array.from({ length: 9 }, (_, i) => skinPt(s, lerp(DOOR_A0, DOOR_A1, i / 8), off))), { closed: false, col: trim, toward: [1.9, 0.9, 0] });
  for (const a of [DOOR_A0, DOOR_A1]) sh.quad(skinPt(Z0 - DOOR, a), skinPt(Z0 + DOOR, a), skinPt(Z0 + DOOR, a, -0.118), skinPt(Z0 - DOOR, a, -0.118), trim, null, [1.6, 0.9, 0]);
  sh.box(0.24, 0.03, 2 * DOOR, 1.82, -0.011, 0, C(0x9a9da2));
  // ---- cross walls
  /** Wall across the cabin in the plane z, from x0 out to the lining on side sd, facing dir (+1 looks to +z). */
  const zWall = (G, sd, x0, z, dir, col, zl = z) => {
    const pts = [[sd * x0, 0, z]]; for (const y of HS) pts.push([sd * Math.max(x0, linX(zl, y)), y, z]);
    if (x0 < 0.4) pts.push([sd * 0.4, 2.14, z], [sd * x0, 2.14 + (0.4 - x0) * 0.15, z]); else pts.push([sd * x0, 2.14, z]);
    return fan(G, pts, [0, 0, dir], col);
  };
  /** Wall along the cabin in the plane x, facing dir (+1 looks to +x). */
  const xWall = (G, x, z0, z1, dir, col, y0 = 0, y1 = 2.16) => G.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], col, null, [x + dir * 9, 1, (z0 + z1) / 2]);
  for (const sd of [1, -1]) {
    zWall(sh, sd, 0, Z_COCKPIT, -1, mono);                                                                    // flight deck wall
    zWall(sh, sd, 0.32, Z_FRONT, 1, mono); zWall(sh, sd, 0.32, Z_FRONT - 0.05, -1, mono, Z_FRONT); xWall(sh, sd * 0.32, Z_FRONT - 0.05, Z_FRONT, -sd, monoDk);   // partition before row 1
    zWall(sh, sd, 0.42, 0.65, -1, mono); xWall(sh, sd * 0.42, 0.65, Z_COCKPIT, -sd, mono);                    // front lavatory (left), galley (right)
    zWall(sh, sd, 0.36, Z_REAR, 1, mono); xWall(sh, sd * 0.36, -22.8, Z_REAR, -sd, mono); zWall(sh, sd, 0.36, -22.8, -1, mono);   // rear lavatories
    xWall(sh, sd * 0.354, -22.66, -21.94, -sd, monoDk, 0.02, 1.9); sh.box(0.03, 0.1, 0.03, sd * 0.34, 1.0, -22.56, trim);   // their doors
    li.quad([sd * 0.352, 1.78, -22.36], [sd * 0.352, 1.78, -22.24], [sd * 0.352, 1.81, -22.24], [sd * 0.352, 1.81, -22.36], [0.25, 0.9, 0.4], null, [0, 1.8, -22.3]);
    const wz = -22.3, wu = cellUV(CELL.wc);
    tx.quad([sd * 0.352, 1.5, wz - sd * 0.11], [sd * 0.352, 1.5, wz + sd * 0.11], [sd * 0.352, 1.72, wz + sd * 0.11], [sd * 0.352, 1.72, wz - sd * 0.11], [1, 1, 1], wu);
    zWall(sh, sd, 0, Z_END, 1, mono);                                                                         // rear galley wall
    // closed doors on the lining: right front, both rear
    for (const [zc, on] of [[0, sd < 0], [-23.35, true]]) if (on) {
      gridPatch(sh, (u, v) => { const z = zc + lerp(0.4, -0.4, u), y = lerp(0.04, 1.8, v); return [sd * (linX(z, y) - 0.008), y, z]; }, 1, 6, monoDk, null, [0, 1, zc]);
      sh.box(0.2, 0.5, 0.66, sd * (linX(zc, 0.36) - 0.12), 0.36, zc, C(0xc9c6bd), 0, 0, sd * 0.12);
      sh.box(0.02, 0.2, 0.16, sd * (linX(zc, 1.5) - 0.012), 1.5, zc, C(0x1a2330), 0, 0, sd * 0.5); sh.box(0.04, 0.04, 0.3, sd * (linX(zc, 1.12) - 0.04), 1.12, zc, trim);
    }
  }
  // lavatory door and sign at the front, flight deck door
  sh.quad([1.36, 0.02, 0.644], [0.72, 0.02, 0.644], [0.72, 1.9, 0.644], [1.36, 1.9, 0.644], monoDk, null, [1, 1, -5]); sh.box(0.03, 0.1, 0.03, 0.8, 1.0, 0.63, trim);
  tx.quad([1.15, 1.5, 0.64], [0.93, 1.5, 0.64], [0.93, 1.72, 0.64], [1.15, 1.72, 0.64], [1, 1, 1], cellUV(CELL.wc));
  li.quad([1.1, 1.78, 0.64], [0.98, 1.78, 0.64], [0.98, 1.81, 0.64], [1.1, 1.81, 0.64], [0.25, 0.9, 0.4]);
  sh.quad([0.3, 0, 1.494], [-0.3, 0, 1.494], [-0.3, 1.9, 1.494], [0.3, 1.9, 1.494], monoDk, null, [0, 1, -5]); sh.box(0.05, 0.12, 0.02, -0.22, 1.05, 1.48, trim);
  tx.quad([0.14, 1.52, 1.49], [-0.14, 1.52, 1.49], [-0.14, 1.66, 1.49], [0.14, 1.66, 1.49], [1, 1, 1], cellUV(CELL.cockpit));
  // galley fronts and the welcome plaque
  const gu = cellUV(CELL.galley), gw = gu[0] + (gu[2] - gu[0]) * 0.83;
  tx.quad([-0.42, 0, 0.644], [-1.36, 0, 0.644], [-1.36, 1.7, 0.644], [-0.42, 1.7, 0.644], [1, 1, 1], [gu[0], gu[1], gw, gu[3]]);
  tx.quad([-0.62, 0, Z_END + 0.006], [0.62, 0, Z_END + 0.006], [0.62, 1.86, Z_END + 0.006], [-0.62, 1.86, Z_END + 0.006], [1, 1, 1], gu);
  tx.quad([0.55, 1.36, Z_FRONT + 0.005], [1.45, 1.36, Z_FRONT + 0.005], [1.45, 1.585, Z_FRONT + 0.005], [0.55, 1.585, Z_FRONT + 0.005], [1, 1, 1], cellUV(CELL.welcome));
  // ---- floor
  const rect = (x0, x1, z0, z1, col) => fl.quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1], col, [x0 * 3, z0 * 3, x1 * 3, z1 * 3], [0, 9, 0]);
  const aisle = C(0x3a4a70), under = C(0x2a3553), vinyl = C(0x77797c);
  rect(-0.27, 0.27, Z_REAR, Z_FRONT, aisle); rect(0.27, 1.79, Z_REAR, Z_FRONT, under); rect(-1.79, -0.27, Z_REAR, Z_FRONT, under);
  rect(-1.79, 1.79, Z_FRONT, 0.65, vinyl); rect(-1.72, 1.72, 0.65, Z_COCKPIT, vinyl); rect(-1.79, 1.79, Z_END, Z_REAR, vinyl);
  for (const sd of [1, -1]) li.quad([sd * 0.285, 0.006, Z_REAR], [sd * 0.3, 0.006, Z_REAR], [sd * 0.3, 0.006, Z_FRONT], [sd * 0.285, 0.006, Z_FRONT], [0.35, 0.62, 0.3], null, [0, 9, 0]);   // floor path marking
}

/** One bench of three seats: origin on the floor under the middle seat, facing +z. About 440 triangles. */
function buildBench() {
  const G = new Geo(), fabric = C(0x2c3d68), cush = C(0x25345a), head = C(0xe7e2d6), shell = C(0xb2b6bb), tray = C(0xd8d9d5), net = C(0x363b47), arm = C(0x2a2d35), alu = C(0x9ea4ab), dark = C(0x24262b);
  const ext = (prof, x0, x1, col) => G.loft([x0, x1].map(x => prof.map(p => [x, p[1], p[0]])), { col, capA: true, capB: true });
  const cushion = [[0.24, 0.395], [0.25, 0.44], [0.2, 0.468], [0, 0.45], [-0.2, 0.44], [-0.22, 0.36], [0.2, 0.355]];              // [z, y]
  const back = [[-0.165, 0.42], [-0.205, 0.75], [-0.215, 0.93], [-0.2, 0.975], [-0.222, 1.165], [-0.285, 1.17], [-0.292, 0.75], [-0.245, 0.4]];
  for (const xc of [-0.5, 0, 0.5]) {
    ext(cushion, xc - 0.22, xc + 0.22, (r, k) => k >= 5 ? dark : cush);
    ext(back, xc - 0.215, xc + 0.215, (r, k) => k < 2 ? fabric : k < 5 ? head : shell);
    G.box(0.38, 0.27, 0.018, xc, 0.86, -0.302, tray); G.box(0.05, 0.022, 0.014, xc, 1.012, -0.3, dark);                        // tray table and its latch
    G.box(0.36, 0.25, 0.02, xc, 0.56, -0.28, net, 0, -0.134);                                                                  // seat pocket
  }
  for (const xa of [-0.75, -0.25, 0.25, 0.75]) G.box(0.045, 0.035, 0.34, xa, 0.635, -0.02, arm);
  for (const xa of [-0.76, 0.76]) G.box(0.025, 0.27, 0.4, xa, 0.49, -0.02, shell);
  for (const xl of [-0.5, 0.5]) { G.box(0.035, 0.34, 0.035, xl, 0.17, 0.16, alu); G.box(0.035, 0.34, 0.035, xl, 0.17, -0.18, alu); }
  G.box(1.44, 0.04, 0.4, 0, 0.34, 0, dark); G.box(1.42, 0.025, 0.025, 0, 0.15, 0.2, alu);
  return G.build();
}

/** Things fixed to the cabin: row placards, service units, exit signs, light strips. */
function buildCabinFittings(o, sh, tx, li) {
  const bin = C(0xecebe5), warm = [1, 0.95, 0.86];
  const n = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), c = new THREE.Vector3();
  const pt = (a, b) => [c.x + r.x * a + u.x * b, c.y + r.y * a + u.y * b, c.z + r.z * a + u.z * b];
  for (let row = 1; row <= o.rows; row++) for (const sd of [1, -1]) {
    const z = rowZ(row);
    // placard on the bin, turned towards people coming down the aisle from the front
    n.set(-0.72 * sd, -0.1, 0.69).normalize(); r.set(0.69, 0, 0.72 * sd).normalize(); u.crossVectors(n, r); c.set(sd * 0.6, 1.735, z + 0.12);
    const A = pt(-0.18, -0.05), B = pt(0.18, -0.05), Cc = pt(0.18, 0.05), D = pt(-0.18, 0.05), inner = sd > 0 ? [A, D] : [B, Cc];   // the edge that stands free in the aisle
    tx.quad(A, B, Cc, D, [1, 1, 1], cellUV(labelCell((row - 1) * 2 + (sd > 0 ? 0 : 1))));
    const a2 = [sd * 0.63, inner[0][1], inner[0][2]], d2 = [sd * 0.63, inner[1][1], inner[1][2]];
    sh.quad(inner[0], a2, d2, inner[1], bin, null, [inner[0][0], inner[0][1], inner[0][2] - 5]);                             // back of the wedge
    // service unit above the three seats
    const yA = 1.6 + (1.535 - 1.39) * 0.044 - 0.004, yB = 1.6 + (1.535 - 0.89) * 0.044 - 0.004;
    tx.quad([sd * 1.39, yA, z - 0.075], [sd * 0.89, yB, z - 0.075], [sd * 0.89, yB, z + 0.175], [sd * 1.39, yA, z + 0.175], [1, 1, 1], cellUV(CELL.psu), [sd * 1.1, 0, z]);
    if (row === 10 || row === 11) {                                                                                           // overwing exit rows
      const ze = z - 0.27, q = cellUV(labelCell(52));
      tx.quad([sd * 0.511, 1.83, ze - sd * 0.15], [sd * 0.511, 1.83, ze + sd * 0.15], [sd * 0.488, 1.914, ze + sd * 0.15], [sd * 0.488, 1.914, ze - sd * 0.15], [1, 1, 1], q);
    }
  }
  for (const zc of [-0.2, rowZ(10) - 0.39, Z_REAR - 0.15]) {                                                                   // exit signs under the ceiling
    sh.box(0.48, 0.16, 0.03, 0, 2.05, zc, C(0x0b5a2e)); const q = cellUV(CELL.exit);
    tx.quad([-0.23, 1.978, zc + 0.0155], [0.23, 1.978, zc + 0.0155], [0.23, 2.122, zc + 0.0155], [-0.23, 2.122, zc + 0.0155], [1, 1, 1], q);
    tx.quad([0.23, 1.978, zc - 0.0155], [-0.23, 1.978, zc - 0.0155], [-0.23, 2.122, zc - 0.0155], [0.23, 2.122, zc - 0.0155], [1, 1, 1], q);
  }
  for (const sd of [1, -1]) li.quad([sd * 0.428, 2.099, Z_REAR], [sd * 0.428, 2.099, Z_FRONT], [sd * 0.398, 2.139, Z_FRONT], [sd * 0.398, 2.139, Z_REAR], warm, null, [0, 1.5, -11]);   // light coves
  for (const [z0, z1] of [[-0.35, 0.35], [-23.65, -23.0]]) li.quad([-0.22, 2.155, z0], [0.22, 2.155, z0], [0.22, 2.155, z1], [-0.22, 2.155, z1], warm, null, [0, 0, z0]);
}

/** Invisible tube inside the skin that only casts shadows: sunlight enters the cabin through the windows alone. */
function buildCaster(G) {
  const w = [1, 1, 1], rr = RF - 0.06;
  const aLo = Math.asin((0.905 - YC) / rr), aHi = Math.asin((1.23 - YC) / rr);
  const A = [-180, -150, -120, -90, -60, -30, -5].map(d => d * DEG).concat([aLo, aHi], [45, 70, 90, 110, 135].map(d => d * DEG), [PI - aHi, PI - aLo]);
  const SS = [0, 0.3, 1.2, 2.6, 4.2, 5.6]; for (const zw of WIN_Z) SS.push(Z0 - zw - WIN_HW, Z0 - zw + WIN_HW); SS.push(28, 30, 33, 36, LEN);
  G.loft(SS.map(s => { const r = Math.max(0.02, fusR(s) - 0.06), cy = fusY(s); return A.map(a => [r * Math.cos(a), cy + r * Math.sin(a), zOf(s)]); }),
    { col: w, skip: (r, k) => (k === 7 || k === 14) && r >= 6 && r < 6 + 2 * WIN_Z.length && (r - 6) % 2 === 0, capB: true });
  return G;
}

/** Service trolley, origin on the floor in the middle of the aisle. */
function buildTrolley() {
  const G = new Geo(), body = C(0xc6cacf), dark = C(0x2b2e33), red = C(RED);
  G.box(0.3, 0.9, 0.8, 0, 0.57, 0, body); G.box(0.306, 0.08, 0.806, 0, 0.9, 0, red); G.box(0.32, 0.02, 0.82, 0, 1.03, 0, dark);
  for (const z of [-0.2, 0.2]) { G.box(0.304, 0.74, 0.012, 0, 0.5, z * 2 - Math.sign(z) * 0.005, dark); }
  for (const x of [-0.12, 0.12]) for (const z of [-0.33, 0.33]) G.cyl(0.05, 0.05, 0.04, 8, x, 0.06, z, dark, 0, HALF);
  for (const z of [-0.43, 0.43]) G.box(0.26, 0.02, 0.02, 0, 0.98, z, dark);
  const cols = [0x2f6fb5, 0xe08a1e, 0x4a2a1a, 0xd9dde2, 0x2f6fb5, 0xc7372f];
  cols.forEach((cl, i) => G.cyl(0.028, 0.032, 0.2, 8, (i % 2 ? 0.07 : -0.07), 1.14, -0.25 + (i >> 1) * 0.12, C(cl)));
  G.cyl(0.04, 0.04, 0.16, 8, 0, 1.12, 0.2, C(0xf2f2f2)); G.cyl(0.06, 0.07, 0.2, 10, 0, 1.14, 0.32, C(0x8d9299));
  return G.build();
}

// ====================================================================== jet bridge
/** x of the skin at height y in the cross-section through z (never less than 0.3). */
const skinX = (z, y) => { const s = Z0 - z, r = fusR(s), d = y - fusY(s); return Math.sqrt(Math.max(0.09, r * r - d * d)); };
/** Glazed tunnel from the terminal (z = BZ1) along -z, one right-angle turn, then along -x to the cab at the door.
 *  Floor y = 0. st = structure, fl = floor covering, gl = glass, sg = signs (atlas), li = lights. */
function buildBridge(st, fl, gl, sg, li) {
  const panel = C(0xd3d6d9), frame = C(0x8b9198), dark = C(0x2a2c31), dark2 = C(0x1f2125), roofC = C(0xe6e8ea), steel = C(0x9aa0a7), rubber = C(0x54595f);
  const H0 = 0.5, H1 = 2.1, HC = 2.35, T = 0.1;
  /** Wall on the axis-aligned line (xa, za)-(xb, zb): low panel, glass band with posts, header. */
  const wallOf = (xa, za, xb, zb, glazed = true) => {
    const alongZ = Math.abs(zb - za) > Math.abs(xb - xa), L = alongZ ? Math.abs(zb - za) : Math.abs(xb - xa), cx = (xa + xb) / 2, cz = (za + zb) / 2;
    const bx = (len, hgt, y, t, col, off = 0) => alongZ ? st.box(t, hgt, len, cx, y, cz + off, col) : st.box(len, hgt, t, cx + off, y, cz, col);
    if (!glazed) { bx(L, 2.75, 1.125, T, panel); return; }
    bx(L, H0 + 0.25, (H0 - 0.25) / 2, T, panel); bx(L, 2.5 - H1, (2.5 + H1) / 2, T, panel);
    const n = Math.max(1, Math.round(L / 1.28));
    for (let i = 0; i <= n; i++) bx(0.1, H1 - H0, (H0 + H1) / 2, T + 0.02, frame, -L / 2 + L * i / n);
    gl.quad([xa, H0, za], [xb, H0, zb], [xb, H1, zb], [xa, H1, za], [1, 1, 1]);
  };
  const slab = (x0, x1, z0, z1) => {
    st.box(x1 - x0, 0.25, z1 - z0, (x0 + x1) / 2, -0.125, (z0 + z1) / 2, frame); st.box(x1 - x0, 0.15, z1 - z0, (x0 + x1) / 2, HC + 0.075, (z0 + z1) / 2, roofC);
    fl.quad([x0, 0.003, z0], [x1, 0.003, z0], [x1, 0.003, z1], [x0, 0.003, z1], rubber, [x0 * 2, z0 * 2, x1 * 2, z1 * 2], [0, 9, 0]);
  };
  const xw = BX - BW - T / 2, xe = BX + BW + T / 2, zn = BW + T / 2;                // wall centre lines
  slab(xw - T / 2, xe + T / 2, -zn - T / 2, BZ1); slab(4, xw - T / 2, -zn - T / 2, zn + T / 2); slab(1.93, 4, -1.3, 1.8);
  wallOf(xw, zn + T / 2, xw, BZ1); wallOf(xe, -zn - T / 2, xe, BZ1); wallOf(4, -zn, xe + T / 2, -zn); wallOf(4, zn, xw - T / 2, zn);
  wallOf(2.0, -1.25, 4.05, -1.25, false); wallOf(2.0, 1.75, 4.05, 1.75, false); wallOf(4.0, zn, 4.0, 1.8, false); wallOf(4.0, -1.3, 4.0, -zn, false);
  // terminal end: wall with a closed double door
  st.box(2 * BW + 2 * T, 2.75, 0.1, BX, 1.125, BZ1 + 0.05, panel);
  for (const sd of [1, -1]) { st.box(0.86, 2.1, 0.05, BX + sd * 0.45, 1.05, BZ1 - 0.02, C(0x6d7682)); st.box(0.5, 0.9, 0.06, BX + sd * 0.45, 1.45, BZ1 - 0.022, C(0x18222e)); st.box(0.03, 0.3, 0.07, BX + sd * 0.07, 1.05, BZ1 - 0.03, steel); }
  // canopy against the fuselage: two curtains and a hood (seen from both sides)
  for (const z of [-1.25, 1.75]) for (const f of [-1, 1]) gridPatch(st, (u, v) => { const y = lerp(-0.25, 2.5, v); return [lerp(2.02, skinX(z, y) + 0.03, u), y, z + f * 0.01]; }, 3, 8, dark, null, [3, 1, z + f * 30]);
  for (const f of [-1, 1]) gridPatch(st, (u, v) => { const z = lerp(-1.25, 1.75, v); return [lerp(2.02, skinX(z, 2.5) + 0.03, u), 2.5 + f * 0.01, z]; }, 3, 6, dark2, null, [1.5, 2.5 + f * 30, 0]);
  st.box(0.1, 0.06, 2.9, 1.975, -0.04, 0.25, dark);
  // supports: column under the turn, wheeled bogie under the outer tunnel
  st.cyl(0.42, 0.42, -GY - 0.25, 14, BX, (GY - 0.25) / 2, 0, steel); st.box(1.4, 0.2, 1.4, BX, GY + 0.1, 0, frame);
  for (const z of [-1.05, 1.05]) { st.box(0.22, -GY - 0.7, 0.22, 5.6, (GY - 0.25) / 2 + 0.22, z, steel); st.cyl(0.4, 0.4, 0.3, 14, 5.6, GY + 0.4, z * 1.25, dark, HALF, 0); }
  st.box(0.34, 0.3, 3.0, 5.6, GY + 0.62, 0, C(0xe0a81c));
  // lights and signs
  for (let z = 2.2; z < BZ1 - 1; z += 2.6) li.quad([BX - 0.13, HC - 0.004, z], [BX + 0.13, HC - 0.004, z], [BX + 0.13, HC - 0.004, z + 1.2], [BX - 0.13, HC - 0.004, z + 1.2], [1, 0.97, 0.9], null, [BX, 0, z]);
  for (const x of [2.6, 5.0, 7.0]) li.quad([x, HC - 0.004, -0.13], [x + 1.0, HC - 0.004, -0.13], [x + 1.0, HC - 0.004, 0.13], [x, HC - 0.004, 0.13], [1, 0.97, 0.9], null, [x, 0, 0]);
  const ub = cellUV(CELL.board), uo = cellUV(CELL.out), y0 = 1.98, y1 = 2.28;
  st.box(1.34, 0.34, 0.05, BX, 2.13, 16, dark2); st.box(0.05, 0.34, 1.34, 6.2, 2.13, 0, dark2);
  sg.quad([BX - 0.65, y0, 16.027], [BX + 0.65, y0, 16.027], [BX + 0.65, y1, 16.027], [BX - 0.65, y1, 16.027], [1, 1, 1], ub);
  sg.quad([BX + 0.65, y0, 15.973], [BX - 0.65, y0, 15.973], [BX - 0.65, y1, 15.973], [BX + 0.65, y1, 15.973], [1, 1, 1], uo);
  sg.quad([6.227, y0, 0.65], [6.227, y0, -0.65], [6.227, y1, -0.65], [6.227, y1, 0.65], [1, 1, 1], ub);
  sg.quad([6.173, y0, -0.65], [6.173, y0, 0.65], [6.173, y1, 0.65], [6.173, y1, -0.65], [1, 1, 1], uo);
}

// ====================================================================== walking: nav mask, points of interest
function buildNav() {
  const cell = 0.25, ox = -2.625, oz = -24.5, w = 51, h = 186, data = new Uint8Array(w * h).fill(5);
  const open = (x0, x1, z0, z1) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = ox + (i + 0.5) * cell, z = oz + (j + 0.5) * cell; if (x > x0 && x < x1 && z > z0 && z < z1) data[j * w + i] = 0; } };
  open(-0.375, 0.375, -23.75, -0.5);          // aisle (three cells)
  open(-1.625, 1.875, -0.5, 0.5);             // between the front doors
  open(-0.375, 0.375, 0.5, 1.25);             // towards the flight deck door
  open(-1.625, 1.625, -23.75, -23);           // between the rear doors
  open(1.875, 2.625, -0.5, 0.5);              // boarding door
  open(2.625, 4.125, -1, 1.25);               // bridge cab
  open(4.125, 7.875, -1, 1);                  // bridge, outer tunnel
  open(7.875, 9.875, -1, 21.5);               // bridge, turn and long tunnel
  return { cell, ox, oz, w, h, data };
}

// ====================================================================== outside world: land seen from the air
// World frame of an airport: our stand at the origin, nose to +z (the terminal), ground y = 0. The runway lies along
// z at x = RWY_X, west of the stand; the taxi lane runs along x at z = TAXI_Z. Both airports share this plan.
// The land is stylised (noise, hand-placed coasts, towns and roads): it is not a map of the real places.
const RWY_X = -175, RWY_Z0 = -1400, RWY_Z1 = 800, TAXI_Z = -60, TURN_R = 29, STAND_R = 20;
const WARP = 0.1, WORLD_S = 26000, WORLD_CX = RWY_X, WORLD_CZ = -1200;
const AIRPORT = { x0: -420, x1: 420, z0: -1750, z1: 980 };
const KIND = {
  IST: { sign: 'İSTANBUL SABİHA GÖKÇEN', clouds: 0.3, base: 640, wall: 0xdcdfe2, glass: 0x35506a, roof: 0xb9bdc2, accent: 0x1b2e57 },
  AMS: { sign: 'AMSTERDAM SCHIPHOL', clouds: 0.6, base: 560, wall: 0xcfd6dc, glass: 0x2f4a5e, roof: 0x8f989f, accent: 0x12356b },
  CPH: { sign: 'KØBENHAVN KASTRUP', clouds: 0.5, base: 600, wall: 0xd9d2c4, glass: 0x30505a, roof: 0x9a938a, accent: 0x7a4b2a },
  BER: { sign: 'BERLIN BRANDENBURG', clouds: 0.45, base: 620, wall: 0xd6cdb6, glass: 0x2e4756, roof: 0xa49f93, accent: 0x9c1a2b },
  CDG: { sign: 'PARIS CHARLES DE GAULLE', clouds: 0.4, base: 640, wall: 0xc9c8c4, glass: 0x34505f, roof: 0x9b9a96, accent: 0x21356e },
  BRU: { sign: 'BRUSSELS AIRPORT', clouds: 0.65, base: 540, wall: 0xd2d4d6, glass: 0x2b4458, roof: 0x8c9196, accent: 0x004f9f },
};
const warp = t => WARP * t / (1 - (1 - WARP) * Math.abs(t)), unwarp = x => x / (WARP + (1 - WARP) * Math.abs(x));
const hx = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];

/** Land cover of a place: returns cover(x, z, o) that fills o = { r, g, b (sRGB 0..1), u urban 0..1, w water 0|1, h height, d detail strength }. */
function landModel(kind) {
  const set = (o, c, k = 1) => { o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; };
  const mixc = (o, c, t) => { o.r += (c[0] - o.r) * t; o.g += (c[1] - o.g) * t; o.b += (c[2] - o.b) * t; };
  const fields = (o, x, z, sx, sz, rot, pal) => {
    const c = Math.cos(rot), s = Math.sin(rot), u = (x * c + z * s) / sx, iu = Math.floor(u), iv = Math.floor((z * c - x * s) / sz + hash2(iu, 77));
    set(o, pal[(hash2(iu * 3 + 11, iv * 5 + 7) * pal.length) | 0], 0.92 + 0.16 * hash2(iu + 31, iv + 3));
  };
  const town = (list, x, z) => { let m = 0; for (const t of list) { const d = 1 - Math.hypot(x - t[0], z - t[1]) / t[2] + (vnoise(x / 260 + t[0], z / 260) - 0.5) * 0.5; if (d > m) m = d; } return smooth(0, 0.25, m); };
  const inEll = (list, x, z) => { for (const e of list) { const dx = (x - e[0]) / e[2], dz = (z - e[1]) / e[3]; if (dx * dx + dz * dz + (vnoise(x / 400 + e[0], z / 400) - 0.5) * 0.35 < 1) return true; } return false; };
  const region = (x, z, s) => hash2(Math.floor(x / s) + 5, Math.floor(z / s) + 9) - 0.5;
  const water = (o, c) => { o.w = 1; o.d = 0.12; set(o, c); };
  const start = o => { o.u = 0; o.w = 0; o.h = 0; o.d = 1; };
  switch (kind) {
    case 'IST': {   // Marmara coast ahead and to the left of the take-off, islands, hills inland, a dense city
      const isl = [[-4300, -6600, 800, 500], [-5900, -5300, 600, 400], [-2700, -7900, 500, 350]], urb = hx(0xb3a596), urb2 = hx(0xc9c0b3), scrub = hx(0x8d9a61), forest = hx(0x4a6a3e), deep = hx(0x1d4e72), shal = hx(0x3e879f);
      return (x, z, o) => {
        start(o);
        const s = -0.64 * (x - RWY_X) - 0.77 * z - 3300 - 1200 * (fbm(x / 2200 + 3, z / 2200) - 0.5);
        if (s > 0 && !inEll(isl, x, z)) { water(o, shal); mixc(o, deep, clamp(s / 1400, 0, 1)); return; }
        const inland = clamp(-s / 2600, 0, 1), hill = fbm(x / 2600 + 7, z / 2600 + 1), f = smooth(0.55, 0.66, hill) * smooth(0.2, 0.6, inland);
        o.u = smooth(0.3, 0.52, fbm(x / 1500 + 40, z / 1500 + 3) + 0.4 * (1 - inland)) * (1 - f);
        set(o, scrub, 0.9 + 0.2 * vnoise(x / 500, z / 500)); mixc(o, urb, o.u); if (o.u > 0.5 && vnoise(x / 330 + 9, z / 330) > 0.62) mixc(o, urb2, 0.7);
        mixc(o, forest, f); o.h = s > 0 ? 0 : Math.max(0, hill - 0.5) * 1100 * inland;
      };
    }
    case 'AMS': {   // polders in long strips, canals, lakes, glasshouses, brick towns, the North Sea far to the west
      const pal = [0x6fa046, 0x7fae4f, 0x5d9440, 0x8cb85a, 0x9aa757, 0x8a7a55, 0x79a64a].map(hx), towns = [[1900, -4200, 900], [-2500, -1500, 700], [3500, 900, 1100], [-1400, -6300, 800], [5600, -3200, 1700], [-5200, 2500, 1000]];
      const lakes = [[2700, -2500, 900, 480], [-3600, 2000, 650, 1100], [-900, -9000, 1500, 700]], brick = hx(0xa58c7c), lake = hx(0x3b5d6c), glass = hx(0xd0dcdf), sea = hx(0x4e7485);
      return (x, z, o) => {
        start(o);
        if (x < -9500 - 900 * (fbm(x / 1500, z / 1500) - 0.5)) return water(o, sea);
        if (inEll(lakes, x, z)) return water(o, lake);
        fields(o, x, z, 75, 540, 0.2 + region(x, z, 2600) * 1.2, pal);
        if (fbm(x / 900 + 1, z / 900 + 8) > 0.67) { set(o, glass, 0.85 + 0.15 * (Math.floor(x / 40) & 1)); o.d = 0.4; }
        o.u = town(towns, x, z); mixc(o, brick, o.u);
      };
    }
    case 'CPH': {   // the airport on the coast: the Sound to the east and south, the city to the north-west
      const pal = [0x86a84f, 0x9cb35c, 0xc6b96a, 0x7ba04a, 0xd6cc52, 0x8fae55].map(hx), city = hx(0xb08a76), park = hx(0x6f9a4d), deep = hx(0x2c5f80), shal = hx(0x4d8ba0), isl = [[5600, -1700, 1500, 2300]];
      return (x, z, o) => {
        start(o);
        const n = (fbm(x / 1800 + 2, z / 1800 + 5) - 0.5) * 900, e = Math.min(1250 + n - x, 2500 + n - z);
        if (e < 0 && !inEll(isl, x, z)) { water(o, shal); mixc(o, deep, clamp(-e / 1200, 0, 1)); return; }
        fields(o, x, z, 260, 200, 0.5, pal);
        o.u = e < 0 ? 0 : smooth(-2200, -3600, z) * smooth(1100, 300, x); mixc(o, city, o.u);
        if (o.u > 0.5 && vnoise(x / 600, z / 600) > 0.7) { mixc(o, park, 0.85); o.u = 0; }
      };
    }
    case 'BER': {   // pine forest, lakes, big fields, towns of slab blocks
      const pal = [0x8fa457, 0xa9a85e, 0x7c9a4e, 0xb9aa6a, 0x9db060].map(hx), pine = hx(0x3b5a37), lake = hx(0x33556a), urb = hx(0xaaa69c), towns = [[-1500, -3900, 1100], [2500, -1900, 900], [500, -6700, 1700], [4300, 2300, 1000], [-4800, -800, 800], [-1900, 500, 800], [1500, 900, 700]];
      const lakes = [[-3000, -3000, 1300, 480], [3300, -5300, 800, 1500], [1900, 2700, 700, 380], [-5400, 1200, 550, 1400], [6500, -1500, 900, 600], [-2400, 2500, 900, 420]];
      return (x, z, o) => {
        start(o);
        if (inEll(lakes, x, z)) return water(o, lake);
        fields(o, x, z, 420, 330, 0.3 + region(x, z, 3000), pal);
        const f = smooth(0.5, 0.56, fbm(x / 2100 + 9, z / 2100 + 2)); mixc(o, pine, f); if (f > 0.5) o.d = 0.6;
        o.u = town(towns, x, z); mixc(o, urb, o.u); o.h = 25 * fbm(x / 3000, z / 3000);
      };
    }
    case 'CDG': {   // wide wheat fields, small woods, villages
      const pal = [0xcdbb6e, 0xd8c97f, 0xa9b35c, 0x86a34d, 0xb59a5e, 0xe0d48d, 0x9bb058].map(hx), wood = hx(0x4a683c), urb = hx(0xb7a898), towns = [[-2300, -3000, 520], [1900, -4700, 620], [3700, -1300, 460], [-4000, 700, 560], [900, -7400, 950], [5600, -5400, 1300], [-5200, -4800, 700], [-1700, 2100, 430], [1500, 2000, 450], [2900, 300, 400]];
      return (x, z, o) => {
        start(o);
        fields(o, x, z, 460, 320, region(x, z, 2800) * 1.6, pal);
        mixc(o, wood, smooth(0.62, 0.66, fbm(x / 1700 + 4, z / 1700 + 6)));
        o.u = town(towns, x, z); mixc(o, urb, o.u); o.h = 45 * fbm(x / 3500 + 2, z / 3500);
      };
    }
    default: {      // BRU: small green fields, woods, many suburbs, the city to the west
      const pal = [0x7fa64b, 0x95b257, 0xa8a35a, 0x6f9a45, 0x8aad52, 0xb2a866].map(hx), wood = hx(0x3f6138), urb = hx(0xa9958a), towns = [[-1800, -2900, 900], [2100, -4100, 800], [3400, 600, 700], [-600, -6200, 1100], [4600, -6800, 900], [-4200, 1500, 900]];
      return (x, z, o) => {
        start(o);
        fields(o, x, z, 230, 190, region(x, z, 2200) * 1.4, pal);
        mixc(o, wood, smooth(0.54, 0.6, fbm(x / 2300 + 14, z / 2300 + 3)));
        o.u = Math.max(town(towns, x, z), smooth(-3600, -5200, x)); mixc(o, urb, o.u); o.h = 35 * fbm(x / 3200 + 8, z / 3200);
      };
    }
  }
}
/** Roads, railways and waterways drawn over the land picture: { pts: [[x, z], ...], w metres, col }. */
function landLines(kind) {
  const road = '#d9d5cc', minor = '#c9c5bb', rail = '#5c5a58', wat = '#41616f';
  switch (kind) {
    case 'IST': {
      const par = D => { const p = []; for (let x = -11000; x <= 11000; x += 700) p.push([x, -(3300 - D + 0.64 * (x - RWY_X)) / 0.77 + Math.sin(x / 1700 + D) * 180]); return p; };
      return [{ pts: par(1000), w: 30, col: road }, { pts: par(2700), w: 38, col: road }, { pts: [[450, 900], [900, -300], [1500, -1900], [1700, -3000]], w: 22, col: minor }, { pts: [[-3000, 2500], [-2200, 600], [-2500, -1500]], w: 20, col: minor }, { pts: [[500, -1800], [-300, -2500], [-500, -3400]], w: 18, col: minor }];
    }
    case 'AMS': return [{ pts: [[-9000, 3200], [-2500, 1500], [900, 1400], [4000, -600], [9000, -2500]], w: 34, col: road }, { pts: [[1500, 6000], [1200, 1300]], w: 26, col: road }, { pts: [[-8000, -3500], [-3000, -3000], [600, -3300], [3500, -5200], [9000, -6000]], w: 46, col: wat }, { pts: [[-1500, 4200], [-1900, 1500], [-2600, -200], [-2300, -2800], [-600, -3400]], w: 30, col: wat }, { pts: [[1300, 4200], [1500, 1600], [2400, -400]], w: 26, col: wat }, { pts: [[600, -3300], [900, -9000]], w: 30, col: wat }];
    case 'CPH': return [{ pts: [[-6000, -1500], [-1500, 1200], [600, 1350], [1700, 1650]], w: 32, col: road }, { pts: [[-900, -6000], [-600, -2500], [-400, 900]], w: 24, col: minor }, { pts: [[-7000, 600], [-2500, 1500], [900, 1750]], w: 12, col: rail }];
    case 'BER': return [{ pts: [[-10000, -2200], [-3000, -1300], [800, -1600], [5000, -3200], [10000, -3600]], w: 36, col: road }, { pts: [[700, -1600], [900, -9000]], w: 28, col: road }, { pts: [[-9000, 1500], [9000, 300]], w: 12, col: rail }];
    case 'CDG': return [{ pts: [[-700, 9000], [600, 1400], [900, -1700], [-500, -9000]], w: 36, col: road }, { pts: [[1300, 9000], [1500, 1000], [400, -9000]], w: 12, col: rail }, { pts: [[9500, 1500], [6000, 2300], [4200, 1300], [2600, 2400], [900, 1500], [-800, 2700], [-2600, 1700], [-4300, 2900], [-6500, 2000], [-9500, 3000]], w: 90, col: wat }];
    default: return [{ pts: [[-9000, -3000], [-3500, -2000], [-1200, 600], [-900, 4000], [-2500, 9000]], w: 34, col: road }, { pts: [[-1000, 700], [3000, -500], [9000, -1200]], w: 30, col: road }, { pts: [[-4200, 9000], [-3600, 2000], [-3900, -4000], [-3000, -9000]], w: 50, col: wat }];
  }
}
/** Land picture (1024, stretched like the terrain grid: fine near the airport, coarse far away) and its
 *  companion map: R built-up, G roughness, B strength of the detail texture. */
function paintLand(kind, cover) {
  const n = 512, cv = makeCanvas(n, n), g = cv.getContext('2d'), im = g.createImageData(n, n), d = im.data;
  const rv = makeCanvas(n, n), rg = rv.getContext('2d'), rim = rg.createImageData(n, n), rd = rim.data, o = { r: 0, g: 0, b: 0, u: 0, w: 0, h: 0, d: 1 };
  for (let j = 0, k = 0; j < n; j++) {
    const z = WORLD_CZ + WORLD_S * warp((j + 0.5) / n * 2 - 1);
    for (let i = 0; i < n; i++, k += 4) {
      const x = WORLD_CX + WORLD_S * warp((i + 0.5) / n * 2 - 1); cover(x, z, o);
      const v = o.w ? 0.94 + 0.12 * vnoise(x / 700, z / 700) : 0.9 + 0.2 * vnoise(x / 240, z / 240);
      d[k] = clamp(o.r * v, 0, 1) * 255; d[k + 1] = clamp(o.g * v, 0, 1) * 255; d[k + 2] = clamp(o.b * v, 0, 1) * 255; d[k + 3] = 255;
      rd[k] = o.u * 255; rd[k + 1] = o.w ? 44 : 240; rd[k + 2] = o.d * 255; rd[k + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0); rg.putImageData(rim, 0, 0);
  const N = 1024, big = makeCanvas(N, N), b = big.getContext('2d'); b.imageSmoothingEnabled = true; b.drawImage(cv, 0, 0, N, N); b.lineCap = 'round';
  const tu = x => (unwarp((x - WORLD_CX) / WORLD_S) + 1) / 2 * N, tv = z => (unwarp((z - WORLD_CZ) / WORLD_S) + 1) / 2 * N;
  const mpp = (x, z) => { const t = Math.max(Math.abs(unwarp((x - WORLD_CX) / WORLD_S)), Math.abs(unwarp((z - WORLD_CZ) / WORLD_S))), q = 1 - (1 - WARP) * t; return 2 * WORLD_S / N * WARP / (q * q); };
  for (const L of landLines(kind)) {
    b.strokeStyle = L.col;
    for (let s = 0; s < L.pts.length - 1; s++) {
      const [x0, z0] = L.pts[s], [x1, z1] = L.pts[s + 1], m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 180));
      for (let q = 0; q < m; q++) { const xa = lerp(x0, x1, q / m), za = lerp(z0, z1, q / m), xb = lerp(x0, x1, (q + 1) / m), zb = lerp(z0, z1, (q + 1) / m); b.lineWidth = Math.max(1.15, L.w / mpp((xa + xb) / 2, (za + zb) / 2)); b.beginPath(); b.moveTo(tu(xa), tv(za)); b.lineTo(tu(xb), tv(zb)); b.stroke(); }
    }
  }
  return { map: canvasTex(big, { aniso: 8 }), rough: canvasTex(rv, { linear: true }) };
}
/** Terrain grid with a rectangular hole for the airport. Returns { geo, hole: { x0, x1, z0, z1 } }. */
function buildTerrain(cover) {
  const n = 104, W = n + 1, pos = new Float32Array(W * W * 3), uv = new Float32Array(W * W * 2), idx = [], o = { r: 0, g: 0, b: 0, u: 0, w: 0, h: 0, d: 1 };
  const gx = [], gz = []; for (let i = 0; i <= n; i++) { gx.push(WORLD_CX + WORLD_S * warp(i / n * 2 - 1)); gz.push(WORLD_CZ + WORLD_S * warp(i / n * 2 - 1)); }
  let i0 = 0, i1 = n, j0 = 0, j1 = n;
  while (gx[i0 + 1] <= AIRPORT.x0) i0++; while (gx[i1 - 1] >= AIRPORT.x1) i1--; while (gz[j0 + 1] <= AIRPORT.z0) j0++; while (gz[j1 - 1] >= AIRPORT.z1) j1--;
  const hole = { x0: gx[i0], x1: gx[i1], z0: gz[j0], z1: gz[j1], gx: gx.slice(i0, i1 + 1), gz: gz.slice(j0, j1 + 1) };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = gx[i], z = gz[j], k = j * W + i, dx = Math.max(hole.x0 - x, 0, x - hole.x1), dz = Math.max(hole.z0 - z, 0, z - hole.z1);
    cover(x, z, o);
    pos[k * 3] = x; pos[k * 3 + 1] = o.h * smooth(300, 2400, Math.hypot(dx, dz)); pos[k * 3 + 2] = z; uv[k * 2] = i / n; uv[k * 2 + 1] = 1 - j / n;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (i >= i0 && i < i1 && j >= j0 && j < j1) continue;
    const a = j * W + i, b = a + 1, c = a + W, e = c + 1; idx.push(a, c, b, b, c, e);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
  return { geo, hole };
}

// ====================================================================== outside world: airport
/** Glazed wall from (ax, az) to (bx, bz): rows of spandrel and glass with mullions, no overlapping faces. */
function glazed(G, ax, az, bx, bz, y0, y1, face, o) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 3)), rows = Math.max(1, Math.round((y1 - y0) / 4)), rh = (y1 - y0) / rows;
  const P = (s, y) => [ax + (bx - ax) * s, y, az + (bz - az) * s];
  for (let r = 0; r < rows; r++) {
    const ya = y0 + r * rh, yb = ya + rh * 0.3, yc = ya + rh;
    G.quad(P(0, ya), P(1, ya), P(1, yb), P(0, yb), o.wall, null, face);
    for (let i = 0; i < n; i++) {
      const sa = i / n, sb = (i + 0.1) / n, sc = (i + 1) / n;
      G.quad(P(sa, yb), P(sb, yb), P(sb, yc), P(sa, yc), o.frame, null, face); G.quad(P(sb, yb), P(sc, yb), P(sc, yc), P(sb, yc), hash2(i, r + n) < 0.12 ? o.lit : o.glass, null, face);
    }
  }
}
/** Parked airliner with few triangles, in our aircraft's own frame (nose at z = 5.4, cabin floor y = 0). */
function miniJet(tail) {
  const g = new Geo(), white = C(0xeef0f1), grey = C(0xb8bdc3), dk = C(0x2b2d31);
  const ring = s => { const r = fusR(s), cy = fusY(s); return Array.from({ length: 8 }, (_, i) => [r * Math.cos(i * PI / 4), cy + r * Math.sin(i * PI / 4), zOf(s)]); };
  g.loft([0.05, 1.2, 4, 8, 20, 28, 33, LEN].map(ring), { col: r => r >= 5 ? tail : white, capB: true });
  for (const sd of [1, -1]) {
    const A = [sd * 1.5, wY(RF), zOf(12.2)], B = [sd * TIPX, wY(TIPX), zOf(wLE(TIPX))], Cc = [sd * TIPX, wY(TIPX), zOf(wTE(TIPX))], D = [sd * 1.5, wY(RF), zOf(18.6)];
    g.quad(A, B, Cc, D, grey, null, [0, 50, -10]).quad(A, B, Cc, D, grey, null, [0, -50, -10]);
    const sA = [sd * 0.6, 1.3, zOf(33)], sB = [sd * 6.2, 1.85, zOf(35.9)], sC = [sd * 6.2, 1.85, zOf(37.3)], sD = [sd * 0.6, 1.3, zOf(36.3)];
    g.quad(sA, sB, sC, sD, white, null, [0, 50, -30]).quad(sA, sB, sC, sD, white, null, [0, -50, -30]);
    g.cyl(1.05, 0.8, 3.3, 8, sd * ENG_X, ENG_Y, zOf(12.5), white, HALF, 0); g.box(0.9, 1.5, 0.5, sd * 3.8, GY + 0.75, PIV, dk);
    g.quad([0.02 * sd, 2, zOf(29.9)], [0.02 * sd, 8.36, zOf(35.6)], [0.02 * sd, 8.36, zOf(37.9)], [0.02 * sd, 2, zOf(36.7)], tail, null, [sd * 50, 5, -30]);
  }
  g.box(0.5, 1.3, 0.5, 0, GY + 0.65, zOf(5.07), dk);
  return g;
}
const STANDS = [-90, -45, 0, 45, 90, 135];
/** Airport ground (rectangles on one grid, nothing overlaps), painted markings, buildings and vehicles. */
function buildAirfield(kind, K, hole, arrival, ground, paint, props, lamps) {
  const rz0 = RWY_Z0, rz1 = RWY_Z1, steel = C(0x9aa0a7), white = C(0xe9e9e5), yellow = C(0xe6b400), dk = C(0x2b2d31), orange = C(0xe8641b), red = C(RED);
  const X0 = -118, X1 = 185;                                                     // apron and terminal zone
  const F = [[hole.x0, hole.x1, hole.z0, hole.z1, 0], [RWY_X - 30, RWY_X + 30, rz0 - 60, rz1 + 60, 5], [RWY_X - 22.5, RWY_X + 22.5, rz0, rz1, 1],
    [RWY_X + 22.5, X1, TAXI_Z - 12, TAXI_Z + 12, 2], [X0, X1, TAXI_Z + 12, 36, 3], [X0, X1, 36, 135, 4], [-65, X1, -345, -250, 3], [70, 94, -250, TAXI_Z - 12, 2]];
  const COL = [0x7a9a4e, 0x44464a, 0x55575b, 0xb9bab5, 0x5f6165, 0x6a6c70].map(C);
  const uniq = a => [...new Set(a)].sort((p, q) => p - q), xs = uniq(F.flatMap(f => [f[0], f[1]]).concat(hole.gx)), zs = uniq(F.flatMap(f => [f[2], f[3]]).concat(hole.gz));
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2; let t = 0;
    for (const f of F) if (cx > f[0] && cx < f[1] && cz > f[2] && cz < f[3]) t = f[4];
    ground.quad([xs[i], 0, zs[j]], [xs[i + 1], 0, zs[j]], [xs[i + 1], 0, zs[j + 1]], [xs[i], 0, zs[j + 1]], COL[t], [xs[i] / 24, zs[j] / 24, xs[i + 1] / 24, zs[j + 1] / 24], [cx, 99, cz]);
  }
  ground.quad([hole.x0 - 200, -40, hole.z0 - 200], [hole.x1 + 200, -40, hole.z0 - 200], [hole.x1 + 200, -40, hole.z1 + 200], [hole.x0 - 200, -40, hole.z1 + 200], COL[0], null, [0, 99, 0]);   // behind any hairline gap at the rim
  // ---- paint
  const Y = 0.02, stripe = (x0, z0, x1, z1, w, col) => { const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1, nx = -dz / l * w / 2, nz = dx / l * w / 2; paint.quad([x0 - nx, Y, z0 - nz], [x0 + nx, Y, z0 + nz], [x1 + nx, Y, z1 + nz], [x1 - nx, Y, z1 - nz], col, null, [x0, 99, z0]); };
  const arc = (cx, cz, R, a0, a1, n, w, col) => { for (let k = 0; k < n; k++) { const a = lerp(a0, a1, k / n), b = lerp(a0, a1, (k + 1) / n); stripe(cx + R * Math.sin(a), cz - R * Math.cos(a), cx + R * Math.sin(b), cz - R * Math.cos(b), w, col); } };
  for (let z = rz0 + 90; z < rz1 - 90; z += 60) stripe(RWY_X, z, RWY_X, z + 30, 0.9, white);
  for (const sd of [-1, 1]) {
    stripe(RWY_X + sd * 21, rz0, RWY_X + sd * 21, rz1, 0.9, white);
    for (let z = rz0 + 15; z < rz1 - 6; z += 30) stripe(RWY_X + sd * 23.3, z, RWY_X + sd * 28.7, z + 5.4, 0.9, yellow);       // shoulder stripes
  }
  for (const [ze, dir] of [[rz0, 1], [rz1, -1]]) {
    for (let k = -4; k < 4; k++) stripe(RWY_X + (k + 0.5) * 4.6, ze + dir * 6, RWY_X + (k + 0.5) * 4.6, ze + dir * 36, 1.8, white);
    for (const sd of [-1, 1]) { stripe(RWY_X + sd * 9, ze + dir * 400, RWY_X + sd * 9, ze + dir * 445, 8, white); for (const dd of [150, 300, 600]) stripe(RWY_X + sd * 10, ze + dir * dd, RWY_X + sd * 10, ze + dir * (dd + 22), 5, white); }
  }
  stripe(RWY_X + TURN_R, TAXI_Z, X1 - 6, TAXI_Z, 0.3, yellow);
  arc(RWY_X + TURN_R, TAXI_Z - TURN_R, TURN_R, PI, PI + HALF, 6, 0.3, yellow); arc(RWY_X + TURN_R, TAXI_Z + TURN_R, TURN_R, -HALF, 0, 6, 0.3, yellow);
  for (let k = 0; k < 4; k++) stripe(RWY_X + 48 + k * 0.9, TAXI_Z - 10, RWY_X + 48 + k * 0.9, TAXI_Z + 10, 0.3, yellow);
  for (const sx of STANDS) {
    arc(sx - STAND_R, TAXI_Z + STAND_R, STAND_R, 0, HALF, 5, 0.3, yellow); stripe(sx, TAXI_Z + STAND_R, sx, 2, 0.3, yellow); stripe(sx - 1.5, 0.33, sx + 1.5, 0.33, 0.3, yellow);
    stripe(sx - 22.5, TAXI_Z + 14, sx - 22.5, 20, 0.2, red);
  }
  // ---- terminal, gate pavilions, neighbours
  const pal = { wall: C(K.wall), glass: C(K.glass), frame: C(0x9aa0a6), lit: C(0x6f8ea6), roof: C(K.roof) }, acc = C(K.accent);
  const building = (x0, x1, z0, z1, y1) => {
    glazed(props, x0, z0, x1, z0, 0, y1, [0, 0, z0 - 1e4], pal); glazed(props, x1, z1, x0, z1, 0, y1, [0, 0, z1 + 1e4], pal);
    glazed(props, x0, z1, x0, z0, 0, y1, [x0 - 1e4, 0, 0], pal); glazed(props, x1, z0, x1, z1, 0, y1, [x1 + 1e4, 0, 0], pal);
    props.box(x1 - x0 + 2, 0.6, z1 - z0 + 2, (x0 + x1) / 2, y1 + 0.3, (z0 + z1) / 2, pal.roof);
  };
  building(-115, 180, 36, 84, 16);
  const tails = [0x1b4a9c, 0xd9a400, 0x2a7d4f, 0x6a2c8a, 0x0f8aa8, 0xc8202a];
  STANDS.forEach((sx, k) => {
    building(sx - 6, sx + 24, 22, 36, 10);
    if (sx === 0) return;
    props.box(2.3, 2.75, 20.5, sx + BX, 4.525, 11.6, pal.wall); props.box(2.42, 1.3, 19, sx + BX, 4.7, 11.6, pal.glass); props.box(6.2, 2.75, 2.3, sx + 5.5, 4.525, 0, pal.wall); props.cyl(0.42, 0.42, 3.15, 8, sx + BX, 1.575, 0, steel);
    if (sx < 0 || hash2(k + 3, kind.charCodeAt(0)) > 0.35) props.merge(miniJet(C(tails[(k + kind.charCodeAt(1)) % tails.length])), _m.makeTranslation(sx, -GY, 0));
  });
  props.box(7, 40, 7, 165, 20, 110, pal.wall); props.box(12, 5, 12, 165, 42.5, 110, pal.glass); props.box(13, 0.8, 13, 165, 45.4, 110, pal.roof); props.cyl(0.15, 0.15, 8, 6, 165, 49.8, 110, steel);
  for (const h0 of [-30, 50, 130]) { props.box(66, 18, 58, h0, 9, -376, C(0xd7dadd)); props.box(60, 13, 0.6, h0, 6.5, -346.6, C(0x8fa3b5)); props.box(66.6, 2, 58.6, h0, 15.5, -376, acc); }
  for (let k = 0; k < 3; k++) props.cyl(11, 11, 13, 16, 290 + k * 28, 6.5, -300, white);
  // ---- lights (drawn unlit, so they also show at night)
  const lw = [3, 2.9, 2.5], lb = [0.5, 0.9, 3], lr = [3, 0.35, 0.25], lg = [0.4, 3, 0.9];
  for (let z = rz0; z <= rz1; z += 60) for (const sd of [-1, 1]) lamps.box(0.6, 0.6, 0.6, RWY_X + sd * 30.5, 0.4, z, lw);
  for (let k = -4; k <= 4; k++) { lamps.box(0.6, 0.5, 0.6, RWY_X + k * 5, 0.3, rz1 + 2, lg); lamps.box(0.6, 0.5, 0.6, RWY_X + k * 5, 0.3, rz0 - 2, lr); }
  for (let x = RWY_X + 60; x < X1; x += 30) for (const sd of [-1, 1]) lamps.box(0.45, 0.45, 0.45, x, 0.3, TAXI_Z + sd * 12.6, lb);
  for (const sx of STANDS) for (const dx of [-3, 21]) { props.cyl(0.25, 0.35, 16, 6, sx + dx, 8 + 10, 23.5, steel); lamps.box(2.2, 0.7, 1, sx + dx, 26.2, 23.2, lw); }
  props.box(2.4, 0.9, 0.2, RWY_X + 44, 0.85, TAXI_Z - 15, yellow); props.box(2.4, 0.9, 0.2, RWY_X + 44, 0.85, TAXI_Z + 15, yellow);
  // ---- vehicles at our stand (on arrival they wait outside it)
  const dx = arrival ? -26 : 0, dl = arrival ? 14 : 0, bag = [0x2f6fb5, 0xc8202a, 0x2b2d31, 0x2a7d4f, 0x7a4b2a, 0xd9a400].map(C);
  const train = (x, z0, n) => {                                                   // baggage tug and carts, heading +z
    props.box(1.5, 1.3, 2.6, x, 0.75, z0, bag[0]); props.box(1.3, 0.5, 0.9, x, 1.6, z0 - 0.5, dk);
    for (let k = 0; k < n; k++) { const z = z0 - 3.7 - k * 3.6; props.box(1.7, 0.25, 3, x, 0.6, z, steel); for (let b = 0; b < 4; b++) props.box(0.7, 0.45 + 0.2 * hash2(b, k + n), 0.6, x - 0.4 + (b & 1) * 0.8, 1.0, z - 0.75 + (b >> 1) * 1.4, bag[(b * 2 + k) % 6]); }
  };
  props.box(2.6, 1.1, 5, 0, 0.75, 10.4, yellow); props.box(2.2, 0.9, 1.6, 0, 1.75, 11.6, dk); if (!arrival) props.box(0.14, 0.14, 6.9, 0, 0.45, 4.4, steel);     // push-back tug and tow bar
  train(-8.5 + dx, -11.5, 3); train(14.5 + dl, 5.5, 2);
  props.box(1.9, 0.9, 4.2, -7.3 + dx, 0.55, -20.6, white); props.box(6.8, 0.35, 1.5, -5.4 + dx, 1.75, -20.6, C(0xdfe1e3), 0, 0, 0.24);                           // belt loader
  props.box(2.5, 2.6, 8, 10.5 + dl, 1.7, -19.5, C(0xe6e8ea)); props.box(2.4, 2.2, 2.2, 10.5 + dl, 1.4, -14.2, red);                                               // fuel truck
  props.box(2.4, 1, 7, -5.4 + dx, 0.9, 1.8, dk); props.box(2.5, 2.5, 5.6, -5.4 + dx, arrival ? 2.75 : 4.5, 1.2, white); props.box(2.3, 2, 1.7, -5.4 + dx, 2.0, 5.4, acc); // catering truck
  if (!arrival) { props.box(0.12, 3.2, 0.12, -5.4, 2.4, 0, steel, 0, 0.7, 0); props.box(0.12, 3.2, 0.12, -5.4, 2.4, 2.4, steel, 0, -0.7, 0); for (const [x, z] of [[19.5, -17], [19.5, -23], [-19.5, -17], [-19.5, -23], [7.6, -2.5], [-7.6, -2.5]]) props.cyl(0.05, 0.22, 0.6, 6, x, 0.3, z, orange); }
}

// ====================================================================== outside world: towns, clouds, assembly
function roofBox(roof, wall) {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), n = g.attributes.normal, c = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) { const q = n.getY(i) > 0.5 ? roof : wall; c[i * 3] = q[0]; c[i * 3 + 1] = q[1]; c[i * 3 + 2] = q[2]; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
}
function buildTurbine() {
  const g = new Geo(), w = C(0xe9ebec); g.cyl(1.5, 2.3, 90, 8, 0, 45, 0, w); g.box(3, 3, 8, 0, 91, 1, w);
  for (let k = 0; k < 3; k++) { const a = k * 2.0944 + 0.4; g.box(1.6, 40, 0.5, Math.sin(a) * 20, 91 + Math.cos(a) * 20, 5.2, w, 0, 0, -a); }
  return g.build();
}
/** InstancedMesh from flat data: x, y, z, sx, sy, sz, ry, r, g, b per instance. */
function instances(geo, mat, data) {
  const n = data.length / 10, im = new THREE.InstancedMesh(geo, mat, n), col = new THREE.Color();
  for (let i = 0, k = 0; i < n; i++, k += 10) {
    _q.setFromAxisAngle(_v.set(0, 1, 0), data[k + 6]); im.setMatrixAt(i, _m.compose(_p.set(data[k], data[k + 1], data[k + 2]), _q, _s.set(data[k + 3], data[k + 4], data[k + 5])));
    im.setColorAt(i, col.setRGB(data[k + 7], data[k + 8], data[k + 9]));
  }
  im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.matrixAutoUpdate = false; im.updateMatrix(); im.computeBoundingSphere();
  return im;
}
/** Cloud heaps: [cx, cy, cz, size] -> a few flattened blobs each. */
function puffData(r, clusters, d = []) {
  for (const [cx, cy, cz, S] of clusters) {
    const n = 4 + (r() * 3 | 0);
    for (let i = 0; i < n; i++) { const s = S * (i ? 0.35 + 0.5 * r() : 1), k = i ? 1 : 0; d.push(cx + k * (r() - 0.5) * S * 1.1, cy + k * (r() - 0.35) * S * 0.22, cz + k * (r() - 0.5) * S * 1.1, s, s * (0.42 + 0.2 * r()), s * (0.8 + 0.3 * r()), r() * 6.28, 1, 1, 1); }
  }
  return d;
}
function worldExtras(kind, props) {
  const white = C(0xe9ebec), dk = C(0x2b2d31), hull = [0x7a2a22, 0x1f2a3a, 0x2c4a3e].map(C), stone = C(0xd8d2c4);
  const ship = (x, z, ry, L, k) => { props.box(L * 0.16, 7, L, x, 2, z, hull[k % 3], ry); props.box(L * 0.13, 9, L * 0.16, x - Math.sin(ry) * L * 0.36, 9, z - Math.cos(ry) * L * 0.36, white, ry); };
  const church = (x, z, ry) => { const tx = x + Math.sin(ry) * 12, tz = z + Math.cos(ry) * 12; props.box(9, 11, 24, x, 5.5, z, stone, ry); props.box(6, 18, 6, tx, 9, tz, stone, ry); props.cyl(0.2, 4.2, 20, 4, tx, 28, tz, C(0x5a5f66)); };
  if (kind === 'IST') {
    for (let k = 0; k < 8; k++) { const D = 4300 + hash2(k, 3) * 3200, L = (hash2(k, 9) - 0.5) * 10000; ship(RWY_X - 0.64 * D + 0.77 * L, -0.77 * D - 0.64 * L, 0.9 + hash2(k, 5), 90 + hash2(k, 7) * 160, k); }
    for (const [x, z] of [[-700, -2500], [520, -3300], [-1600, -1950], [900, -2100]]) {      // mosques
      props.box(26, 12, 26, x, 6, z, stone); props.add(new THREE.SphereGeometry(12, 14, 7, 0, 2 * PI, 0, HALF), _m.makeTranslation(x, 12, z), C(0x9fa9ad));
      for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { props.cyl(1.1, 1.3, 40, 6, x + a * 15, 20, z + b * 15, stone); props.cyl(0.05, 1.5, 7, 6, x + a * 15, 43.5, z + b * 15, C(0x6a7479)); }
    }
  } else if (kind === 'CPH') {                                                                // the bridge over the Sound
    const ax = 1700, az = 1650, bx = 9500, bz = 3900, L = Math.hypot(bx - ax, bz - az), ry = Math.atan2(bx - ax, bz - az);
    props.box(26, 3, L, (ax + bx) / 2, 31, (az + bz) / 2, C(0xb8bcc0), ry);
    for (let d = 150; d < L; d += 330) props.box(6, 30, 9, ax + (bx - ax) * d / L, 15, az + (bz - az) * d / L, C(0xa9adb1), ry);
    for (const f of [0.45, 0.55]) for (const sd of [-1, 1]) props.box(7, 200, 7, lerp(ax, bx, f) + Math.cos(ry) * sd * 14, 100, lerp(az, bz, f) - Math.sin(ry) * sd * 14, C(0xc4c7ca), ry);
    for (let k = 0; k < 5; k++) ship(2600 + hash2(k, 1) * 5000, -6500 + hash2(k, 2) * 9000, hash2(k, 4) * 3, 80 + hash2(k, 6) * 120, k);
  } else if (kind === 'BER') {                                                                // a television tower on the skyline
    props.cyl(4, 7, 250, 8, -9000, 125, -13000, C(0xb9bcc0)); props.add(new THREE.SphereGeometry(17, 12, 8), _m.makeTranslation(-9000, 205, -13000), C(0xc9ccd0)); props.cyl(0.3, 1.5, 110, 6, -9000, 305, -13000, C(RED));
    church(-1500, -3900, 0.4); church(2500, -1900, 1.2);
  } else if (kind === 'AMS') {
    church(1900, -4200, 0.3); church(-2500, -1500, 1.0);
    for (const [x, z] of [[-900, 1500], [640, 1900], [-700, -2200]]) {                        // windmills
      props.cyl(3, 5.5, 14, 8, x, 7, z, C(0x6b4a36)); props.cyl(0.3, 3.4, 4, 8, x, 16, z, dk);
      for (let k = 0; k < 4; k++) { const a = k * HALF + 0.5; props.box(1.6, 11, 0.3, x + Math.sin(a) * 6, 15 + Math.cos(a) * 6, z + 3.6, white, 0, 0, -a); }
    }
  } else { church(-2300, -3000, 0.2); church(1900, -4700, 1.1); church(3700, -1300, 0.6); church(-1800, -2900, 0.9); }
}
/** Everything outside the aircraft at one airport. kind = IST or a destination code; arrival = our stand is still empty. */
function buildWorld(kind, ctx, arrival, name) {
  const { T, M } = ctx, K = KIND[kind] || { ...KIND.BRU, sign: String(name || kind).toLocaleUpperCase('tr') }, group = new THREE.Group(), own = [], r = rng(hash('world' + kind));
  group.name = 'world-' + kind;
  const cover = landModel(kind), tex = paintLand(kind, cover), { geo, hole } = buildTerrain(cover);
  const tm = groundize(new THREE.MeshStandardMaterial({ map: tex.map, roughnessMap: tex.rough, roughness: 1, metalness: 0 }), T.detail, 1 / 640, ctx.U.night);
  group.add(mesh(geo, tm, { recv: false, name: 'terrain' }));
  const add = (G, mat, p) => { const m = mesh(G, mat, p); own.push(m.geometry); group.add(m); return m; };
  const ground = new Geo(), paint = new Geo(), props = new Geo(), lamps = new Geo(); buildAirfield(kind, K, hole, arrival, ground, paint, props, lamps); worldExtras(kind, props);
  props.box(91, 9.4, 0.5, -30, 21.2, 35.9, C(0x2b2d31));
  add(ground, M.ground, { name: 'airfield' }); add(paint, M.groundPaint, { recv: false }); add(props, M.props, { cast: true, name: 'props' }); add(lamps, M.blight, { recv: false });
  // name of the airport on the terminal roof
  const cv = makeCanvas(1024, 96), g = cv.getContext('2d'); g.fillStyle = '#' + K.accent.toString(16).padStart(6, '0'); g.fillRect(0, 0, 1024, 96);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 62px ${FONT}`; g.fillText(K.sign, 512, 52, 990);
  const signTex = canvasTex(cv), signMat = new THREE.MeshBasicMaterial({ map: signTex });
  add(new Geo().quad([15, 16.8, 35.6], [-75, 16.8, 35.6], [-75, 25.2, 35.6], [15, 25.2, 35.6], [1, 1, 1], [0, 0, 1, 1]), signMat, { recv: false });
  // houses and blocks where the land is built up
  const dense = kind === 'IST', sp = dense ? 62 : 50, redShare = { IST: 0.62, AMS: 0.85, CPH: 0.85, BER: 0.3, CDG: 0.7 }[kind] ?? 0.75, red = [], flat = [], c = { r: 0, g: 0, b: 0, u: 0, w: 0, h: 0, d: 1 };
  const x0 = dense ? -3900 : -5600, x1 = dense ? 3600 : 6200, z0 = dense ? -7600 : -7800, z1 = dense ? 1500 : 3000;
  for (let z = z0; z < z1; z += sp) for (let x = x0; x < x1; x += sp) {
    const px = x + (r() - 0.5) * sp * 0.6, pz = z + (r() - 0.5) * sp * 0.6, pick = r();
    if (px > hole.x0 - 40 && px < hole.x1 + 40 && pz > hole.z0 - 40 && pz < hole.z1 + 40) continue;
    cover(px, pz, c); if (c.w || c.u < 0.55) continue;
    if (pick > (Math.abs(px - RWY_X) < 900 ? 1 : 0.34) * (dense ? 0.5 : 0.9) || red.length + flat.length > 32000) continue;
    const dxh = Math.max(hole.x0 - px, 0, px - hole.x1), dzh = Math.max(hole.z0 - pz, 0, pz - hole.z1), y = c.h * smooth(300, 2400, Math.hypot(dxh, dzh)) - 3;
    const slab = kind === 'BER' && r() < 0.22, tower = dense && r() < 0.025, w = slab ? 60 + r() * 30 : 12 + r() * 16, d = slab ? 13 : 12 + r() * 14;
    const h = 3 + (slab ? 18 + r() * 16 : tower ? 50 + r() * 60 : dense ? 9 + r() * r() * 28 : c.u > 0.9 && kind !== 'CDG' ? 9 + r() * 12 : 6 + r() * 7);
    const v = 0.78 + r() * 0.25, list = !slab && !tower && r() < redShare ? red : flat;
    list.push(px, y, pz, w, h, d, hash2(Math.floor(px / 500), Math.floor(pz / 500)) * PI + (r() < 0.5 ? 0 : HALF), v, v * (0.96 + r() * 0.06), v * (0.9 + r() * 0.1));
  }
  const gRed = roofBox(C(0xb55a3c), C(0xe6dfd0)), gFlat = roofBox(C(0x9a9a98), C(0xdad8d2)); own.push(gRed, gFlat);
  if (red.length) group.add(instances(gRed, M.props, red)); if (flat.length) group.add(instances(gFlat, M.props, flat));
  // wind turbines
  const tb = [];
  if (kind === 'AMS') for (let k = 0; k < 9; k++) tb.push(-2500 - k * 60, 0, 2700 - k * 340, 1, 1, 1, 1.6, 1, 1, 1, 2300 + k * 70, 0, 2700 - k * 340, 1, 1, 1, 4.7, 1, 1, 1);
  if (kind === 'CPH') for (let k = 0; k < 18; k++) { const a = 0.1 + k * 0.074; tb.push(3200 + 1500 * Math.sin(a), 0, 1200 - 1500 * Math.cos(a), 1, 1, 1, 4.7, 1, 1, 1); }
  if (tb.length) { const tg = buildTurbine(); own.push(tg); group.add(instances(tg, M.props, tb)); }
  // cumulus at the cloud base
  const cl = []; for (let k = 0, n = Math.round(14 + 44 * K.clouds); k < n; k++) cl.push([(r() - 0.5) * 18000, K.base + 90 + r() * 260, -11000 + r() * 17000, 260 + r() * 420]);
  group.add(instances(ctx.blob, M.cloud, puffData(r, cl)));
  return { group, kind, K, buildings: (red.length + flat.length) / 10, dispose() { geo.dispose(); for (const q of own) q.dispose(); tm.dispose(); tex.map.dispose(); tex.rough.dispose(); signTex.dispose(); signMat.dispose(); group.traverse(q => { if (q.isInstancedMesh) q.dispose(); }); group.removeFromParent(); } };
}
/** Above the weather: a cloud deck far below with heaps rising out of it. Repeats every `tile` metres. */
function buildSky(ctx) {
  const { M, T } = ctx, group = new THREE.Group(), r = rng(4242), tile = 3000; group.name = 'above-clouds';
  T.cloud.repeat.set(32, 32);
  const plane = new THREE.PlaneGeometry(96000, 96000).rotateX(-HALF), deck = mesh(plane, M.deck, { recv: false }); group.add(deck);
  const base = puffData(r, [[500, 40, 600, 330], [2000, 70, 1900, 420]]), d = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) for (let k = 0; k < base.length; k += 10) { d.push(base[k] + i * tile, base[k + 1], base[k + 2] + j * tile); for (let q = 3; q < 10; q++) d.push(base[k + q]); }
  const puffs = instances(ctx.blob, M.cloud, d); group.add(puffs);
  return { group, tile, dispose() { plane.dispose(); puffs.dispose(); group.removeFromParent(); } };
}

// ====================================================================== flight
const PHASES = ['parked', 'pushback', 'taxi', 'takeoff', 'climb', 'cruise', 'descent', 'landing', 'taxi_in', 'arrived'];
const kindOf = code => { const c = String(code || '').toUpperCase(); return c === 'SAW' || c === 'IST' ? 'IST' : c; };
const wave = x => (Math.sin(x) + 0.6 * Math.sin(2.33 * x + 1.3) + 0.35 * Math.sin(4.71 * x + 2.9)) / 1.6;
const BELT_ON = { seatbelt: true }, BELT_OFF = { seatbelt: false }, WX_HIGH = { clouds: 0.08, rain: 0 }, WX_FAIR = { clouds: 0.3, rain: 0 };

/** The flight is a fixed time line: all that is shown is a function of the time, so seek() and skip() are exact.
 *  Two cuts (fade to black) shorten the taxi out and in; the two passages through cloud hide the change of world. */
function makeFlight(ctx) {
  const { o, M, U, T, group, outside, bridge, cabin, gear, trolley, setSurfaces, setFlex, setDoor } = ctx;
  const sg = SEAT_X[o.myLetter] > 0 ? -1 : 1;               // turns and banks go to the player's side (-1 = left wing down)
  // ---- time marks, seconds
  const cutA = 4.6, roll = 19.4, rot = 29.6, lift = 31.4, cruise = 48.4, desc = 67.4, fin = 82.9, td = 84.9, cutB = 95.1, stop = 109.1, end = 111.8;
  const START = [0, 0, cutA, roll, lift, cruise, desc, fin, cutB, end];        // when PHASES[i] begins
  // ---- motion: speed along the track (m/s), height of the wheels (m), attitude (degrees)
  const push = curve([[1.4, 0], [2.4, 0.9], [4.2, 5.2], [cutA + 0.4, 6.4]]);
  const vA = curve([[cutA, 10.5], [cutA + 6.5, 10.5], [cutA + 8, 7], [roll - 0.6, 7], [roll + 0.4, 9], [roll + 2, 17], [roll + 5, 38], [rot, 71], [lift, 80], [lift + 6, 105], [lift + 17, 150], [lift + 20, 165]]);
  const altA = curve([[lift, 0], [lift + 2, 22], [lift + 6, 170], [lift + 11, 410], [lift + 15, 640], [lift + 17, 740], [lift + 20, 860]]);
  const vB = curve([[desc - 1, 150], [desc + 3, 120], [td - 8, 88], [td - 2, 74], [td, 70], [td + 1.2, 64], [td + 4, 40], [td + 7.5, 20], [cutB, 12], [cutB + 1, 11]]);
  const altB = curve([[desc - 1, 540], [desc, 500], [desc + 3.1, 390], [td - 9, 205], [td - 4.5, 80], [td - 1.9, 24], [td - 0.6, 4], [td, 0]]);
  const vC = curve([[cutB, 6], [cutB + 6, 5.2], [stop - 3.5, 3.4], [stop - 1.2, 1.2], [stop, 0]]);
  const pitchC = curve([[rot, 0], [lift, 8.5], [lift + 2.5, 14], [lift + 8, 13], [lift + 14, 9], [cruise + 2, 4], [cruise + 6, 2.5], [desc - 4, 2.5], [desc, -0.5], [desc + 4, -2], [td - 7, -1.5], [td - 3.2, 0.5], [td - 0.4, 4.6], [td + 0.5, 3.8], [td + 2.3, -0.6], [td + 7, -0.5], [td + 10, 0]]);
  const rollC = curve([[lift + 3.4, 0], [lift + 6, 16], [cruise - 2.4, 16], [cruise + 1.1, 3], [cruise + 4, 0], [cruise + 7, 5], [desc - 7, 5], [desc - 4, 0], [desc - 1, 15], [td - 10.5, 15], [td - 7.6, 0]]);
  const eng = curve([[0, 0.06], [1.5, 0.06], [cutA - 0.5, 0.2], [cutA + 1, 0.3], [roll - 1, 0.26], [roll + 1.6, 1], [lift + 6, 1], [lift + 12, 0.86], [cruise + 3, 0.62], [desc - 5, 0.6], [desc - 1, 0.32], [td - 9, 0.36], [td - 4, 0.5], [td - 1, 0.34], [td + 0.2, 0.2], [td + 1.6, 0.82], [td + 6, 0.8], [td + 8.2, 0.24], [stop - 0.5, 0.22], [stop + 1.5, 0.12], [end, 0.06]]);
  // ---- ground tracks. A: taxi lane -> line up -> runway -> climbing turn. B: final approach and landing run, built
  // backwards from the touch-down point. C: the last metres to the stand, built backwards from the stand.
  const S = { x: 0, z: PIV, h: 0, alt: 0, v: 0 };
  const L1 = vA.int(cutA + 8), pA = makePath(RWY_X + TURN_R + L1, TAXI_Z, -HALF).line(L1).arc(TURN_R, -HALF);
  pA.line(vA.int(lift + 4.6) - pA.len).arc(4700, -sg * 0.6).line(60000);
  const sTD = vB.int(td), pB = makePath(RWY_X, RWY_Z1 - 400, 0).line(sTD - vB.int(td - 7.6)).arc(3800, sg * 0.7).line(60000);
  const dC = vC.int(stop), pC = makePath(0, PIV, PI).line(PIV - TAXI_Z - STAND_R).arc(STAND_R, HALF).line(600);
  const hC = pA.at(vA.int(cruise), S).h, hD0 = pB.at(sTD - vB.int(desc), S).h + PI, hD = hC + Math.atan2(Math.sin(hD0 - hC), Math.cos(hD0 - hC));
  const hS = t => lerp(hC, hD, smooth(cruise + 1, desc - 1, t)), V_CRUISE = 232, NS = 96, trail = new Float32Array(NS * 2 + 2);
  for (let i = 1; i <= NS; i++) { const h = hS(cruise + (i - 0.5) / NS * (desc - cruise)), ds = V_CRUISE * (desc - cruise) / NS; trail[i * 2] = trail[i * 2 - 2] + Math.sin(h) * ds; trail[i * 2 + 1] = trail[i * 2 - 1] + Math.cos(h) * ds; }
  const altShow = curve([[cruise, altA(cruise)], [cruise + 9, 10900], [desc - 8, 10900], [desc + 3.1, altB(desc + 3.1)]]);
  const vShow = curve([[cruise, vA(cruise)], [cruise + 8, V_CRUISE], [desc - 6, V_CRUISE], [desc + 3, vB(desc + 3)]]);
  function pose(t) {
    if (t < cutA) { S.x = 0; S.z = PIV - push(t); S.h = 0; S.alt = 0; S.v = -push.rate(t); }
    else if (t < cruise) { pA.at(vA.int(t), S); S.alt = altA(t); S.v = vA(t); }
    else if (t < desc) { S.x = 0; S.z = 0; S.h = hS(t); S.alt = 0; S.v = V_CRUISE; }
    else if (t < cutB) { pB.at(sTD - vB.int(t), S); S.h += PI; S.alt = altB(t); S.v = vB(t); }
    else if (t < stop) { pC.at(dC - vC.int(t), S); S.h += PI; S.alt = 0; S.v = vC(t); }
    else { S.x = 0; S.z = PIV; S.h = 0; S.alt = 0; S.v = 0; }
  }
  const veilAt = t => t < cruise ? smooth(cruise - 3.5, cruise - 0.2, t) : t < (cruise + desc) / 2 ? 1 - smooth(cruise + 0.4, cruise + 2.6, t) : t < desc ? smooth(desc - 2.4, desc - 0.2, t) : 1 - smooth(desc + 0.8, desc + 3.1, t);

  // ---- what is outside: the airport we leave (A), the sky above the clouds (S), the airport we reach (B)
  const blob = ctx.blob = new THREE.IcosahedronGeometry(0.5, 1), kA = kindOf(o.from), kB = kindOf(o.to), worlds = { A: null, B: null };
  let sky = null, shown = '';
  function need(key) {
    if (key === 'S') { if (!sky) { sky = buildSky(ctx); sky.group.visible = false; outside.add(sky.group); } return sky; }
    if (!worlds[key]) { const w = worlds[key] = buildWorld(key === 'A' ? kA : kB, ctx, key === 'B', key === 'A' ? o.fromCity : o.toCity); w.group.visible = false; outside.add(w.group); }
    return worlds[key];
  }
  function show(key) {
    if (shown === key) return; shown = key; need(key);
    if (worlds.A) worlds.A.group.visible = key === 'A'; if (worlds.B) worlds.B.group.visible = key === 'B'; if (sky) sky.group.visible = key === 'S';
  }
  // cloud around the aircraft (shells: far things vanish first, the wing tip before the engine) and the black of the cuts
  const eye = new THREE.Vector3(SEAT_X[o.myLetter] * 1.04, 1.17, rowZ(o.myRow) - 0.1), vg = new Geo();
  for (const r of [5, 8, 11, 14, 18, 23, 30]) vg.add(new THREE.SphereGeometry(r, 14, 9), _m.identity(), [1, 1, 1]);
  const veilMesh = mesh(vg, M.veil, { recv: false, order: 10 }); veilMesh.position.copy(eye); veilMesh.updateMatrix(); veilMesh.visible = false; group.add(veilMesh);
  const fadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false });
  const fadeMesh = mesh(new THREE.SphereGeometry(60, 8, 6), fadeMat, { recv: false, order: 9990 }); fadeMesh.position.copy(eye); fadeMesh.updateMatrix(); fadeMesh.visible = false; fadeMesh.frustumCulled = false; group.add(fadeMesh);
  ctx.own.push(blob, veilMesh.geometry, fadeMesh.geometry);

  // ---- cabin service: a trolley comes down the aisle, stops one row ahead of the player, then goes on
  const mz = rowZ(o.myRow), sv = { z0: 0.35, zs: clamp(mz + 1.0, -22, -0.45), t1: cruise + 5, t2: desc - 4.4 };
  sv.t0 = Math.max(lift + 9, sv.t1 - Math.max(0.8, sv.z0 - sv.zs)); sv.back = sv.zs > -12; sv.z3 = sv.back ? sv.z0 : -23.3; sv.t3 = sv.t2 + Math.max(0.8, Math.abs(sv.z3 - sv.zs) / 1.3);
  const trolleyZ = t => t < sv.t0 || t > sv.t3 ? NaN : t < sv.t1 ? lerp(sv.z0, sv.zs, smooth(sv.t0, sv.t1, t)) : t < sv.t2 ? sv.zs : lerp(sv.zs, sv.z3, smooth(sv.t2, sv.t3, t));
  let crew = null, crewTried = false, crewAnim = '', lastTz = 0;
  function needCrew() {
    if (crewTried) return crew; crewTried = true;
    try { const look = randomLook(rng(hash(o.flight + ':crew'))); look.uniform = 'crew'; look.age = 'adult'; crew = makePerson(look); crew.obj.visible = false; cabin.add(crew.obj); } catch (e) { crew = null; console.warn('aircraft: cabin crew', e); }
    return crew;
  }

  // ---- events
  const subs = {}, marks = [
    [cutA, 'phase', 'taxi'], [roll, 'phase', 'takeoff'], [rot, 'rotate'], [lift, 'phase', 'climb'], [lift + 1.6, 'gear', 'up'], [cruise, 'phase', 'cruise'], [cruise + 2, 'ding', BELT_OFF],
    [sv.t1, 'service'], [sv.t2, 'service_end'], [desc - 2.2, 'ding', BELT_ON], [desc, 'phase', 'descent'], [desc + 7.5, 'gear', 'down'], [fin, 'phase', 'landing'], [td, 'touchdown'],
    [cutB, 'phase', 'taxi_in'], [end, 'phase', 'arrived'], [end, 'ding', BELT_OFF], [end, 'arrived'],
  ].sort((p, q) => p[0] - q[0]);
  let mk = 0, started = false, cutFade = 0, skipFade = 0;
  const emit = (name, arg) => { const l = subs[name]; if (l) for (let i = 0; i < l.length; i++) { try { l[i](arg, F); } catch (e) { console.error(e); } } };

  // ---- the sky module (optional): thin haze aloft, no rain inside, little cloud above the weather
  let atm = null, fogK = -1, wxKey = '', wx0 = null, shelter0 = false;
  const wxB = o.weatherTo || { clouds: (KIND[kB] || KIND.BRU).clouds, rain: 0 };
  function attach(a) {
    atm = a; fogK = -1;
    try { const w = a.weather; if (w) wx0 = { clouds: w.clouds, rain: w.rain }; } catch (e) { wx0 = null; }
    if ('sheltered' in a) { shelter0 = a.sheltered; a.sheltered = true; }
  }
  function sync(t) {
    if (!atm) return;
    const k = t < lift ? 0.3 : t < cruise ? lerp(0.3, 0.06, smooth(lift, lift + 9, t)) : t < desc ? 0.09 : lerp(0.075, 0.3, smooth(td - 6, td + 6, t));
    if (Math.abs(k - fogK) > 0.002) { fogK = k; atm.setFogScale?.(k); }
    const key = t < cruise ? 'A' : t < desc ? 'S' : 'B';
    if (key !== wxKey) { if (wxKey && atm.setWeather) atm.setWeather(key === 'S' ? WX_HIGH : key === 'B' ? wxB : wx0 || WX_FAIR, true); wxKey = key; }
  }
  function daylight() {
    const el = atm && typeof atm.sunElevation === 'number' ? atm.sunElevation : 40, day = clamp((el + 5) / 15, 0.03, 1), hor = atm && atm.horizonColor;
    M.cloud.emissiveIntensity = 0.3 * day; M.deck.emissiveIntensity = 0.25 * day;
    const night = U.night.value = 1 - smooth(-7, 1, el); M.props.emissive.setRGB(0.1 * night, 0.085 * night, 0.06 * night);
    _col.setScalar(0.12 + 0.88 * day); if (hor && hor.isColor) M.veil.color.copy(hor).lerp(_col, 0.6); else M.veil.color.copy(_col);
  }
  // the engine's camera must see 40 km in flight; scene.cameraHint says so, this is the safety net
  let cam = null, camFar = 0, camT = 0;
  const visit = q => { if (!cam && q.isPerspectiveCamera) cam = q; };
  function farPlane(dt) {
    if (cam) { if (cam.far < 39000) { camFar = camFar || cam.far; cam.far = 40000; cam.updateProjectionMatrix(); } return; }
    camT -= dt; if (camT > 0) return; camT = 0.5;
    let root = group; while (root.parent) root = root.parent;
    if (root !== group) root.traverse(visit);
  }

  /** Put everything in the state of time t. */
  function apply(t) {
    const key = t < cruise ? 'A' : t < desc ? 'S' : 'B';
    if (key === 'S' && t > cruise + 0.12) need('B');
    show(key); pose(t);
    const live = started && t < end, air = t >= lift && t < td, v = Math.abs(S.v), veil = veilAt(t), sp = clamp(v / 80, 0, 1);
    // vibration: wheels on the ground, cloud, touch-down, reverse thrust
    let a = 0.001 + 0.0055 * veil;
    if (!air) a += 0.0105 * sp + (v > 0.3 ? 0.0012 : 0);
    if (t >= lift) a += 0.004 * (1 - smooth(lift, lift + 2.5, t));
    if (t >= td) a += 0.028 * Math.exp(-(t - td) * 2.2) + 0.004 * smooth(td + 0.8, td + 1.8, t) * (1 - smooth(td + 6, td + 8.5, t));
    if (!live) a = 0;
    F.shake.set(0.55 * a * wave(27.3 * t + 1.7), a * wave(31.7 * t), 0.3 * a * wave(23.9 * t + 4.1));
    const sway = air ? 1 : 0;
    const pitch = pitchC(t) + a * 14 * wave(19.3 * t + 0.4) + sway * 0.25 * Math.sin(0.61 * t + 2);
    const bank = sg * rollC(t) + a * 18 * wave(16.1 * t + 2.2) + sway * (0.6 * Math.sin(0.83 * t) + 0.9 * veil * Math.sin(2.9 * t + 1));
    // the aircraft turns about its main wheels; `outside` undoes that, so the worlds only have to slide
    group.rotation.set(-pitch * DEG, S.h, bank * DEG);
    _v.set(0, GY, PIV).applyQuaternion(group.quaternion); group.position.set(-_v.x, GY - _v.y, PIV - _v.z);
    outside.quaternion.copy(group.quaternion).invert(); outside.position.copy(group.position).negate().applyQuaternion(outside.quaternion);
    if (key === 'S') {
      const u = clamp((t - cruise) / (desc - cruise), 0, 1) * NS, i = Math.min(NS - 1, Math.floor(u)), f = u - i, tile = sky.tile;
      const sx = lerp(trail[i * 2], trail[i * 2 + 2], f), sz = lerp(trail[i * 2 + 1], trail[i * 2 + 3], f), up = smooth(cruise - 0.5, cruise + 9, t) * (1 - smooth(desc - 7, desc - 0.3, t));
      sky.group.position.set(tile * Math.floor(sx / tile) - sx, GY - lerp(120, 700, up), tile * Math.floor(sz / tile) - sz);
    } else {
      const wg = worlds[key].group, docked = 1 - smooth(0.5, 2.3, t) + smooth(stop + 0.3, stop + 2.3, t);
      wg.position.set(-S.x, GY - S.alt, PIV - S.z);
      if (bridge.parent !== wg) wg.add(bridge);
      bridge.position.set(1.6 * (1 - docked), -GY, 0);
    }
    setDoor(1 - smooth(0, 1.2, t) + smooth(stop + 1.3, stop + 2.5, t));
    // wing: flaps and slats for take-off and landing, spoilers, bending with the lift
    const flaps = 0.4 * smooth(cutA + 0.5, cutA + 5, t) * (1 - smooth(lift + 4, lift + 10, t)) + smooth(desc + 1.5, td - 6, t) * (1 - smooth(cutB + 1, cutB + 7, t));
    const brake = smooth(td + 0.15, td + 0.9, t) * (1 - smooth(td + 8.6, td + 10, t)) + 0.35 * smooth(desc + 3.5, desc + 5, t) * (1 - smooth(td - 10, td - 8.5, t));
    setSurfaces(flaps, Math.min(1, flaps * 2.5), brake);
    gear.visible = !(t > lift + 3.2 && t < desc + 7.5);
    const liftK = t < lift ? 0.8 * sp * sp : t < td ? 1 : 1 - smooth(td + 0.15, td + 1.5, t), flex = lerp(-0.008, 0.048, liftK), bounce = a * 1.6 + (air ? 0.0015 : 0);
    setFlex(flex + bounce * Math.sin(17.3 * t), flex + bounce * Math.sin(17.3 * t + 1.1));
    // cabin light: bright at the gate, dimmed for take-off and landing, warm in the cruise
    const dim = smooth(1.5, 4, t) * (1 - smooth(cruise + 1.5, cruise + 4.5, t)) + smooth(desc - 3, desc - 0.5, t) * (1 - smooth(stop + 0.5, stop + 2.5, t));
    const warm = smooth(cruise + 1.5, cruise + 4.5, t) * (1 - smooth(desc - 3, desc - 0.5, t)), br = 1 - dim - warm, li = 1 - 0.62 * dim;
    U.wash.value.setRGB(0.5 * br + 0.15 * dim + 0.46 * warm, 0.48 * br + 0.16 * dim + 0.38 * warm, 0.44 * br + 0.21 * dim + 0.27 * warm);
    M.light.color.setRGB(li, li * (1 - 0.1 * warm), li * (1 - 0.28 * warm));
    M.veil.opacity = 1 - Math.pow(1 - 0.992 * veil, 1 / 7); veilMesh.visible = veil > 0.004;
    cutFade = live ? 1 - smooth(0.08, 0.75, Math.min(Math.abs(t - cutA), Math.abs(t - cutB))) : 0;
    // service
    const tz = trolleyZ(t), on = tz === tz;
    trolley.visible = on; if (on) trolley.position.z = tz;
    if (on && needCrew()) { crew.obj.position.set(0, 0, tz + 0.72); crew.obj.rotation.y = sv.back && t > sv.t2 + 0.25 ? 0 : PI; }
    if (crew) crew.obj.visible = on;
    F.service.open = t >= sv.t1 && t < sv.t2;
    // numbers for the phone, the sound and the camera
    let i = 1; while (i < 9 && t >= START[i + 1]) i++;
    F.phase = t >= end ? 'arrived' : started ? PHASES[i] : 'parked';
    F.time = t; F.progress = t / end; F.onGround = !air; F.veil = veil; F.heading = S.h; F.pitch = pitch; F.roll = bank;
    F.altitude = t < cruise || t >= desc + 3.1 ? S.alt : altShow(t); F.speed = t < cruise || t >= desc + 3 ? v : vShow(t);
    F.engineLevel = eng(t); F.seatbelt = t < end && !(t >= cruise + 2 && t < desc - 2.2);
    ctx.exitPoi.data.active = t >= end;
    sync(t);
  }

  const F = {
    phase: 'parked', progress: 0, time: 0, duration: end, altitude: 0, speed: 0, engineLevel: 0.06, shake: new THREE.Vector3(), fade: 0, veil: 0,
    heading: 0, pitch: 0, roll: 0, onGround: true, seatbelt: true, service: { open: false }, running: false, paused: false, clock: null,
    marks: { cutA, roll, rotate: rot, liftoff: lift, cruise, descent: desc, final: fin, touchdown: td, cutB, stop, end },
    on(name, fn) { (subs[name] || (subs[name] = [])).push(fn); return () => F.off(name, fn); },
    off(name, fn) { const l = subs[name], i = l ? l.indexOf(fn) : -1; if (i >= 0) l.splice(i, 1); },
    /** Begin the flight (the door closes, the bridge pulls back). False if it has begun or is over. */
    start() { if (started || F.time >= end) return false; started = true; F.running = true; mk = 0; apply(0); emit('phase', 'pushback'); return true; },
    /** Jump to the gate at the destination. */
    skip() { if (F.time >= end) return false; started = true; F.running = false; skipFade = 1; mk = marks.length; apply(end); emit('phase', 'arrived'); emit('arrived'); return true; },
    /** Tests: show the state at `seconds` without firing events. */
    seek(seconds) { const t = clamp(+seconds || 0, 0, end); started = started || t > 0; mk = 0; while (mk < marks.length && marks[mk][0] <= t) mk++; apply(t); if (t >= end) F.running = false; },
    jump(seconds) { if (seconds >= end) return F.skip(); if (!F.running || seconds <= F.time) return false; skipFade = Math.max(skipFade, 0.9); F.seek(seconds); emit('phase', F.phase); return true; },
    update(dt, time, playerPos, a) {
      if (a && a !== atm) { attach(a); sync(F.time); }
      farPlane(dt); daylight();
      if (F.running && !F.paused) {
        const t = Math.min(end, F.clock ? Math.max(F.time, F.clock(dt)) : F.time + dt);
        if (F.clock && t - F.time > 6) F.jump(t);
        apply(t);
        while (mk < marks.length && marks[mk][0] <= t) { const m = marks[mk++]; emit(m[1], m[2]); }
        if (t >= end) F.running = false;
      }
      if (skipFade > 0) skipFade = Math.max(0, skipFade - dt * 1.5);
      F.fade = Math.max(cutFade, skipFade); fadeMat.opacity = F.fade; fadeMesh.visible = F.fade > 0.004;
      T.fan.rotation = (T.fan.rotation + dt * (1.5 + 40 * F.engineLevel)) % (2 * PI);
      if (crew && crew.obj.visible) {
        const z = trolley.position.z, sp = dt > 0 ? Math.min(2, Math.abs(z - lastTz) / dt) : 0, an = sp > 0.08 ? 'walk' : 'idle'; lastTz = z;
        if (an !== crewAnim) { crewAnim = an; crew.setAnim(an); }
        crew.update(dt, sp);
      }
    },
    dispose() {
      for (const k in worlds) if (worlds[k]) worlds[k].dispose();
      if (sky) sky.dispose(); fadeMat.dispose(); if (crew) crew.dispose();
      if (atm) { atm.setFogScale?.(1); if ('sheltered' in atm) atm.sheltered = shelter0; }
      if (cam && camFar) { cam.far = camFar; cam.updateProjectionMatrix(); }
      for (const k in subs) delete subs[k];
    },
  };
  if (o.atmosphere) attach(o.atmosphere);
  if (o.phase === 'arrival') { F.time = end; apply(end); } else apply(0);
  return F;
}

// ====================================================================== entry point
function makeMaterials(T, U) {
  const S = p => new THREE.MeshStandardMaterial(p);
  return {
    paint: S({ vertexColors: true, map: T.atlas, roughness: 0.42, metalness: 0 }),
    wing: S({ vertexColors: true, roughness: 0.5, metalness: 0.25 }),
    fan: S({ map: T.fan, roughness: 0.55, metalness: 0.3 }),
    cab: cabinize(S({ vertexColors: true, roughness: 0.85 }), U),
    cabTex: cabinize(S({ vertexColors: true, map: T.atlas, roughness: 0.8, emissive: 0xffffff, emissiveMap: T.atlas, emissiveIntensity: 0.1 }), U),
    floor: cabinize(S({ vertexColors: true, map: T.carpet, roughness: 0.95 }), U),
    light: new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }),
    pane: S({ color: 0xa9bccb, transparent: true, opacity: 0.1, roughness: 0.06, depthWrite: false, fog: false }),
    caster: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: THREE.FrontSide }),
    bridge: S({ vertexColors: true, roughness: 0.8, metalness: 0.05 }),
    bridgeFloor: S({ vertexColors: true, map: T.carpet, roughness: 0.9 }),
    glass: S({ color: 0x9fc3d4, transparent: true, opacity: 0.16, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide }),
    blight: new THREE.MeshBasicMaterial({ vertexColors: true }),
    ground: S({ vertexColors: true, map: T.apron, roughness: 0.93 }),
    groundPaint: S({ vertexColors: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
    props: S({ vertexColors: true, roughness: 0.72, metalness: 0.05 }),
    cloud: S({ color: 0xffffff, roughness: 1, emissive: 0x8d99a8, emissiveIntensity: 0.3 }),
    deck: S({ map: T.cloud, roughness: 1, emissive: 0x8d99a8, emissiveIntensity: 0.25 }),
    veil: new THREE.MeshBasicMaterial({ color: 0xeef1f4, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false, fog: false }),
  };
}
function parseSeat(id) { const m = /^(\d{1,2})([A-F])$/.exec(String(id || '').toUpperCase()); return m ? { row: +m[1], letter: m[2] } : null; }

/**
 * @param {object} opts { flight, from, to, toCity, seat, rows, occupied, phase: 'boarding' | 'arrival', atmosphere }
 * @returns the scene object described in docs/briefs/09-aircraft.md. `group` itself is the cabin root.
 */
export function buildAircraft(opts = {}) {
  const mine = parseSeat(opts.seat) || { row: 12, letter: 'A' };
  const o = {
    flight: opts.flight || 'AK 1951', from: opts.from || 'SAW', to: String(opts.to || 'AMS').toUpperCase(), toCity: opts.toCity || '', rows: clamp((opts.rows | 0) || 26, 4, 26),
    seat: mine.row + mine.letter, myRow: mine.row, myLetter: mine.letter, phase: opts.phase === 'arrival' ? 'arrival' : 'boarding', atmosphere: opts.atmosphere || null,
    fromCity: opts.fromCity || '', weatherTo: opts.weatherTo || null,
  };
  o.myRow = clamp(o.myRow, 1, o.rows); o.seat = o.myRow + o.myLetter;
  o.occupied = [...new Set(opts.occupied || [])].map(parseSeat).filter(s => s && s.row <= o.rows && s.row + s.letter !== o.seat);
  const T = paintTextures(o), U = { wash: { value: new THREE.Color(0.5, 0.48, 0.44) }, occ: { value: 0.35 }, night: { value: 0 } }, M = makeMaterials(T, U);
  const group = new THREE.Group(); group.name = 'aircraft'; group.rotation.order = 'YXZ';
  const outside = new THREE.Group(); outside.name = 'outside'; group.add(outside);       // moved against the cabin: its local frame is the scene's
  const own = [];                                                                           // geometries to free
  const add = (parent, G, mat, p) => { const m = mesh(G, mat, p); own.push(m.geometry); parent.add(m); return m; };

  // ---- airframe
  const frame = new THREE.Group(); frame.name = 'airframe'; group.add(frame);
  add(frame, buildFuselage(new Geo()), M.paint, { name: 'fuselage' });
  const door = new THREE.Group(), Go = new Geo(), Gi = new Geo(); buildDoor(Go, Gi); add(door, Go, M.paint); add(door, Gi, M.cab); frame.add(door);
  const wingGeo = buildWing(new Geo()).build(), parts = buildWingParts(), fanGeo = new THREE.CircleGeometry(0.87, 24);
  own.push(wingGeo, fanGeo, parts.slat.geo, parts.spoiler.geo, ...parts.flaps.map(f => f.geo));
  const wings = [1, -1].map(sd => {
    const g = new THREE.Group(); g.scale.x = sd; frame.add(g);
    g.add(mesh(wingGeo, M.wing, { cast: true }));
    const fan = mesh(fanGeo, M.fan); fan.position.set(ENG_X, ENG_Y, zOf(11.52)); fan.updateMatrix(); g.add(fan);
    const dyn = p => { const m = mesh(p.geo, M.wing, { cast: true, dynamic: true }); m.position.copy(p.pivot); g.add(m); return m; };
    return { sd, g, flaps: parts.flaps.map(dyn), slat: dyn(parts.slat), spoiler: dyn(parts.spoiler) };
  });
  const gear = add(frame, buildGear(new Geo()), M.wing, { cast: true, name: 'gear' });
  const surf = { flaps: -1, slats: -1, spoilers: -1 };
  /** Flaps, slats, spoilers: 0 = stowed, 1 = fully out. */
  function setSurfaces(flaps, slats, spoilers) {
    if (Math.abs(flaps - surf.flaps) > 1e-4) { surf.flaps = flaps; for (const w of wings) w.flaps.forEach((m, i) => { const p = parts.flaps[i]; m.position.copy(p.pivot).addScaledVector(p.track, flaps * 0.55); m.quaternion.setFromAxisAngle(p.axis, -flaps * 0.6); }); }
    if (Math.abs(slats - surf.slats) > 1e-4) { surf.slats = slats; for (const w of wings) { const p = parts.slat; w.slat.position.copy(p.pivot).addScaledVector(p.track, slats * 0.3); w.slat.quaternion.setFromAxisAngle(p.axis, slats * 0.36); } }
    if (Math.abs(spoilers - surf.spoilers) > 1e-4) { surf.spoilers = spoilers; for (const w of wings) w.spoiler.quaternion.setFromAxisAngle(parts.spoiler.axis, spoilers * 0.8); }
  }
  /** Wing bending, radians at the root: positive lifts the tips. */
  function setFlex(left, right) {
    const px = RF, py = wY(RF);
    wings.forEach((w, i) => { const a = i ? right : left, c = Math.cos(a), s = Math.sin(a); w.g.rotation.z = w.sd * a; w.g.position.set(w.sd * (px - (px * c - py * s)), py - (px * s + py * c), 0); });
  }
  setSurfaces(0, 0, 0); setFlex(0, 0);
  /** Boarding door: 1 = open (parked forward, outside the skin), 0 = closed. */
  function setDoor(k) { door.position.set(0.13 * k, 0, 0.93 * k); door.visible = true; }

  // ---- cabin
  const cabin = new THREE.Group(); cabin.name = 'cabin'; group.add(cabin);
  const sh = new Geo(), tx = new Geo(), fl = new Geo(), li = new Geo(), pn = new Geo();
  buildCabinShell(o, sh, tx, fl, li, pn); buildCabinFittings(o, sh, tx, li);
  add(cabin, sh, M.cab, { name: 'shell' }); add(cabin, tx, M.cabTex); add(cabin, fl, M.floor); add(cabin, li, M.light, { recv: false }); add(cabin, pn, M.pane, { recv: false, order: 20 });
  const benchGeo = buildBench(); own.push(benchGeo);
  const seats = new THREE.InstancedMesh(benchGeo, M.cab, o.rows * 2); seats.name = 'seats'; seats.receiveShadow = true; seats.matrixAutoUpdate = false;
  { let k = 0; for (let r = 1; r <= o.rows; r++) for (const sd of [1, -1]) seats.setMatrixAt(k++, _m.makeTranslation(sd * 1.02, 0, rowZ(r))); seats.instanceMatrix.needsUpdate = true; seats.computeBoundingSphere(); }
  cabin.add(seats);
  add(cabin, buildCaster(new Geo()), M.caster, { cast: true, recv: false, name: 'caster' });
  const trolleyGeo = buildTrolley(); own.push(trolleyGeo);
  const trolley = mesh(trolleyGeo, M.cab, { dynamic: true }); trolley.visible = false; cabin.add(trolley);

  // ---- jet bridge (stands in the world of the airport the aircraft is parked at)
  const bridge = new THREE.Group(); bridge.name = 'bridge';
  { const st = new Geo(), bf = new Geo(), gl = new Geo(), sg = new Geo(), bl = new Geo(); buildBridge(st, bf, gl, sg, bl);
    add(bridge, st, M.bridge, { cast: true }); add(bridge, bf, M.bridgeFloor); add(bridge, gl, M.glass, { recv: false, order: 15 }); add(bridge, sg, M.paint); add(bridge, bl, M.blight, { recv: false }); }

  // ---- walking
  const nav = buildNav(), mz = rowZ(o.myRow);
  const pois = [
    { id: 'crew', t: 'crew', n: 'Kabin görevlisi', x: -0.75, z: 0.1, r: 1.3, data: { flight: o.flight } },
    { id: 'seat_mine', t: 'seat_mine', n: `Otur (${o.seat})`, x: 0, z: mz, r: 0.8, data: { seat: o.seat, row: o.myRow, letter: o.myLetter } },
    { id: 'galley', t: 'galley', n: 'Mutfak', x: -0.7, z: -23.4, r: 0.8, data: {} },
    { id: 'wc_rear', t: 'wc', n: 'Tuvalet', x: 0, z: -22.3, r: 0.9, data: {} },
    { id: 'bridge_exit', t: 'bridge_exit', n: 'Terminale çık', x: BX, z: 20.9, r: 1.3, data: { active: o.phase === 'arrival', to: opts.exitTo || null } },
  ];
  const spawns = { bridge: { x: BX, z: 20.6, rot: PI }, door: { x: 3.0, z: 0, rot: -HALF }, seat: { x: 0, z: mz, rot: 0 }, aisle: { x: 0, z: -0.9, rot: PI } };
  const npcSpots = [
    { id: 'crew_door', role: 'crew', x: -0.95, y: 0, z: 0.15, rot: HALF, anim: 'idle' },
    { id: 'crew_rear', role: 'crew', x: 0.95, y: 0, z: -23.35, rot: 0, anim: 'idle' },
    ...o.occupied.sort((a, b) => Math.abs(a.row - o.myRow) - Math.abs(b.row - o.myRow) || a.letter.localeCompare(b.letter))
      .map(s => ({ id: 'pax_' + s.row + s.letter, role: 'passenger', seat: s.row + s.letter, x: SEAT_X[s.letter], y: 0, z: rowZ(s.row), rot: 0, anim: 'sit' })),
  ];
  /** Where the head is when seated (cabin coordinates) and where to look: `look` is a point 2 m ahead, a little to the
   *  window side; `windowLook` a point seen through the window (the aisle seats get the view across the row). */
  function seatPose(seatId) {
    const s = parseSeat(seatId) || mine, sd = Math.sign(SEAT_X[s.letter]), win = s.letter === 'A' || s.letter === 'F', mid = s.letter === 'B' || s.letter === 'E', z = rowZ(clamp(s.row, 1, 26));
    const eye = new THREE.Vector3(SEAT_X[s.letter] + (win ? sd * 0.08 : 0), 1.17, z - 0.1);
    const dir = (win ? new THREE.Vector3(sd * 0.34, -0.1, 0.94) : mid ? new THREE.Vector3(sd * 0.36, -0.08, 0.93) : new THREE.Vector3(sd * 0.16, -0.05, 0.99)).normalize();
    const out = (win ? new THREE.Vector3(sd * 0.97, -0.17, 0.17) : mid ? new THREE.Vector3(sd * 0.9, -0.12, 0.42) : new THREE.Vector3(sd * 0.82, -0.08, 0.56)).normalize();
    return {
      eye, dir, look: eye.clone().addScaledVector(dir, 2), yaw: Math.atan2(dir.x, dir.z), pitch: Math.asin(dir.y),
      windowDir: out, windowLook: eye.clone().addScaledVector(out, 2), windowYaw: Math.atan2(out.x, out.z), windowPitch: Math.asin(out.y),
      stand: { x: 0, z, rot: 0 }, window: win, side: sd,
    };
  }

  const ctx = { o, T, M, U, group, outside, frame, cabin, bridge, door, gear, wings, trolley, own, setSurfaces, setFlex, setDoor, exitPoi: pois.find(q => q.id === 'bridge_exit') };
  const flight = makeFlight(ctx);
  let disposed = false;
  const allSeats = []; for (let r = 1; r <= o.rows; r++) for (const l in SEAT_X) allSeats.push({ id: r + l, x: SEAT_X[l], z: rowZ(r), y: 0.41, rot: 0 });
  const setMySeat = id => { const s = parseSeat(id), p = pois.find(q => q.id === 'seat_mine'); if (!s || s.row > o.rows) return; const n = s.row + s.letter; p.n = `Otur (${n})`; p.z = spawns.seat.z = rowZ(s.row); p.data = { seat: n, row: s.row, letter: s.letter }; };
  const scene = {
    id: 'aircraft', kind: 'interior', group, cabinRoot: group, nav, pois, spawns, npcSpots, seats: [], allSeats, setMySeat, ceiling: 2.2, outdoorLight: true, shadowRange: 24, sheltered: true, fogScale: 0.3,
    surface: 'carpet', surfaceAt: (x, z) => x > 2 ? 'metal' : 'carpet', cameraHint: { near: 0.08, far: 40000 },
    seatPose, flight, bridge, parts: { door, gear, wings, trolley, setSurfaces, setFlex, setDoor },
    update(dt, t, playerPos, atmosphere) { if (!disposed) flight.update(dt, t, playerPos, atmosphere); },
    dispose() {
      if (disposed) return; disposed = true; flight.dispose();
      for (const g of own) g.dispose(); for (const k in M) M[k].dispose(); for (const k in T) T[k].dispose();
      seats.dispose(); group.removeFromParent();
    },
  };
  return scene;
}

