// The first cars of the game, built by code: lofted from cross-sections. They stand in for the real models of cars.js until araclar.png has arrived, and
// stay when it is missing. Same kinds, places and sizes as the real ones.
//
// A lower body (bonnet, sides with wheel arches, boot) and a greenhouse on top of it (raked screens, roof, pillars, framed glass). Every kind exists twice:
// full detail (<= 1 800 triangles with its wheels) and a far version (<= 300). The triangles of all kinds are stored in ONE half-float texture; the vertex
// shader reads position and normal from it by gl_VertexID and the instance's kind, so one InstancedMesh draws cars of every kind:
//   paint   body panels, tinted per car by instanceColor            (casts the shadow)
//   trim    glass, lamps, plastics, plates: colours from a table
//   wheels  one tyre-and-rim, four instances per car, they turn and steer
//   far     the whole far car in one mesh (paint parts take instanceColor)
//
//   makeLoftSet({ U, quality, maxNear, maxFar, plate, shadows }) -> { group, begin(), arg, add(kind, matrix, near), end(), dispose() }
//   carGeometry(kind, far) -> BufferGeometry   merged and vertex-coloured (paint parts white)
// Models face +Z, origin on the ground under the middle of the car, metres. +X is the car's left side.
import * as THREE from '../three.js';
import { KINDS } from './car_models.js';

// ---------------------------------------------------------------- surfaces
// code -> [name, sRGB colour, roughness, metalness, lowest reflectance at normal incidence]
const M = { PAINT: 0, GLASS: 1, RUBBER: 2, PLASTIC: 3, CHROME: 4, HEAD: 5, TAIL: 6, IND: 7, PLATE: 8, SIGN: 9, GLOSS: 10, ALLOY: 11, SEAM: 12, AMBER: 13 };
const SURF = [
  ['paint', 0xffffff, 0.24, 0.35, 0.075],
  ['glass', 0x1c2227, 0.05, 0.9, 0.2],
  ['rubber', 0x0d0d0e, 0.92, 0, 0.03],
  ['plastic', 0x1b1c1e, 0.7, 0, 0.04],
  ['chrome', 0xc9ccd0, 0.16, 1, 0.5],
  ['head', 0xdfe5ea, 0.14, 0.25, 0.22],
  ['tail', 0xa01014, 0.2, 0.3, 0.08],
  ['indicator', 0xdfe5ea, 0.14, 0.25, 0.22],      // drawn amber in front and red behind until they blink (the shader looks at z)
  ['plate', 0xe8e8e2, 0.55, 0, 0.04],
  ['sign', 0xe9d27a, 0.4, 0, 0.04],
  ['gloss', 0x08090a, 0.12, 0.2, 0.08],
  ['alloy', 0x9a9da1, 0.3, 0.9, 0.3],
  ['seam', 0x050505, 0.9, 0, 0.02],
  ['amber', 0xd9730d, 0.25, 0.2, 0.06],
];
const SURF_LIN = SURF.map(s => { const c = new THREE.Color(s[1]); return [c.r, c.g, c.b]; });

// ---------------------------------------------------------------- the kinds
const BASE = {
  L: 4.6, W: 1.8, H: 1.45, wb: 2.75, fo: 0.9, wr: 0.33, tw: 0.215, gc: 0.165,
  noseH: 0.70, chin: 0.185, tailBot: 0.25, cowlZ: 0.95, cowlH: 0.985, roofFZ: 0.18, roofRZ: -1.05, baseRZ: -1.8, beltR: 1.025, tailH: 0.985,
  tumble: 0.165, planF: 0.875, planR: 0.905, bulgeF: 0.1, bulgeR: 0.055, crown: 0.028, roofCrown: 0.03, sh: 1, rake: 1,
  pillars: [[-0.16, 0.05, M.GLOSS]], glassEnd: -1.0, cowlCurve: 0.1, mirror: 1, sill: M.PAINT, grille: M.GLOSS, doors: [0.86, -0.16, -1.02], rails: 0, sign: 0, lampLow: 0,
};
const SPEC = {
  // sizes and silhouettes measured on the real models that replace these (tools/assets/vehicles/): a late file must not change where a car stands
  hatch: { L: 4.05, W: 1.75, H: 1.45, wb: 2.55, fo: 0.815, wr: 0.315, tw: 0.205, noseH: 0.78, cowlZ: 1.05, cowlH: 0.935, roofFZ: 0.28, roofRZ: -1.66, baseRZ: -1.9, beltR: 0.97, tailH: 0.95,
    pillars: [[-0.16, 0.05, M.GLOSS]], glassEnd: -1.3, doors: [0.86, -0.16, -1.02], bulgeR: 0.045, planR: 0.92 },
  saloon: { L: 4.75, W: 1.85, H: 1.46, wb: 2.82, fo: 0.965, wr: 0.335, tw: 0.223, noseH: 0.74, cowlZ: 1.08, cowlH: 0.94, roofFZ: 0.24, roofRZ: -0.72, baseRZ: -1.64, beltR: 1.012, tailH: 0.99 },
  estate: { L: 4.33, W: 1.75, H: 1.45, wb: 2.83, fo: 0.815, wr: 0.315, tw: 0.205, noseH: 0.78, cowlZ: 1.19, cowlH: 0.935, roofFZ: 0.42, roofRZ: -1.8, baseRZ: -2.04, beltR: 0.97, tailH: 0.95,
    pillars: [[-0.16, 0.05, M.GLOSS], [-1.08, 0.05, M.GLOSS]], glassEnd: -1.6, doors: [0.98, -0.16, -1.1], bulgeR: 0.045, planR: 0.92 },
  suv: { L: 4.366, W: 1.82, H: 1.56, wb: 2.63, fo: 0.868, wr: 0.345, tw: 0.239, gc: 0.2, noseH: 0.9, chin: 0.225, tailBot: 0.3, cowlZ: 1.04, cowlH: 1.035, roofFZ: 0.3, roofRZ: -1.76, baseRZ: -2.05, beltR: 1.09, tailH: 1.07,
    tumble: 0.15, pillars: [[-0.1, 0.05, M.GLOSS], [-1.0, 0.05, M.GLOSS]], glassEnd: -1.6, doors: [0.84, -0.1, -0.98], sill: M.PLASTIC, rails: 1, bulgeR: 0.045, planR: 0.93, sh: 0.9 },
  van: { L: 5.1, W: 1.96, H: 2.25, wb: 3.28, fo: 0.91, wr: 0.34, tw: 0.246, gc: 0.2, noseH: 1.02, chin: 0.225, tailBot: 0.29, cowlZ: 1.86, cowlH: 1.28, roofFZ: 1.06, roofRZ: -2.44, baseRZ: -2.5, beltR: 1.28, tailH: 1.27,
    tumble: 0.075, planF: 0.9, planR: 0.975, bulgeF: 0.085, bulgeR: 0.02, pillars: [], glassEnd: 0.4, doors: [1.72, 0.4, -0.95], sill: M.PLASTIC, sh: 0.55, rake: 0.75, roofCrown: 0.04, crown: 0.02, cowlCurve: 0.07, mirror: 1.35, rearGlass: 0.6 },
  taxi: { L: 4.75, W: 1.85, H: 1.46, wb: 2.82, fo: 0.965, wr: 0.335, tw: 0.223, noseH: 0.74, cowlZ: 1.08, cowlH: 0.94, roofFZ: 0.24, roofRZ: -0.72, baseRZ: -1.64, beltR: 1.012, tailH: 0.99, sign: 1 },
  bus: { L: 12, W: 2.55, H: 2.86, wb: 6.1, fo: 2.78, wr: 0.48, tw: 0.29, gc: 0.3, noseH: 1.1, chin: 0.32, tailBot: 0.36, cowlZ: 5.9, cowlH: 1.16, roofFZ: 5.72, roofRZ: -5.86, baseRZ: -5.93, beltR: 1.16, tailH: 1.15,
    tumble: 0.035, planF: 0.955, planR: 0.975, bulgeF: 0.07, bulgeR: 0.03, pillars: [[4.3, 0.05, M.GLOSS], [2.75, 0.05, M.GLOSS], [1.2, 0.05, M.GLOSS], [-0.35, 0.05, M.GLOSS], [-1.9, 0.05, M.GLOSS], [-3.45, 0.05, M.GLOSS]], glassEnd: -4.95,
    doors: [], sill: M.PAINT, sh: 0.4, rake: 0.3, roofCrown: 0.05, crown: 0.012, cowlCurve: 0.05, mirror: 0, lampLow: 1, grille: M.PAINT, bus: 1 },
};
function spec(kind) {
  const S = { ...BASE, ...SPEC[kind], kind };
  S.zf = S.L / 2 - S.fo; S.zr = S.zf - S.wb; S.Ra = S.wr + 0.048;
  S.foot = Math.sqrt(Math.max(0.01, S.Ra * S.Ra - (S.wr - S.gc) ** 2));       // half width of the arch where it meets the sill
  S.zN = S.L / 2 - S.bulgeF; S.zT = -S.L / 2 + S.bulgeR;
  const dH = S.cowlH - S.noseH, b = S.zN - S.cowlZ, keys = [[S.zT, S.tailH]];
  if (S.baseRZ - S.zT > 0.2) keys.push([S.baseRZ, S.beltR]); else keys[0][1] = S.beltR - 0.012;
  keys.push([S.cowlZ, S.cowlH], [S.cowlZ + 0.4 * b, S.cowlH - 0.2 * dH], [S.cowlZ + 0.76 * b, S.cowlH - 0.56 * dH], [S.zN, S.noseH]);
  S.top = spline(keys);
  S.roof = spline([[S.roofRZ, S.H - 0.05 * S.rake], [S.roofRZ * 0.6 + S.roofFZ * 0.4, S.H - 0.004], [S.roofFZ, S.H - 0.03 * S.rake]]);
  S.halfW = z => { const tF = clamp01((z - (S.zN - 0.62)) / 0.62), tR = clamp01((S.zT + 0.5 - z) / 0.5); return S.W / 2 * (1 - (1 - S.planF) * tF ** 2.2 - (1 - S.planR) * tR ** 2.2); };
  S.bot = z => S.gc + (S.chin - S.gc) * smooth(S.zf + S.foot, S.zN, z) + (S.tailBot - S.gc) * smooth(S.zr - S.foot, S.zT, z);
  S.track = S.W - S.tw - 0.075;
  return S;
}
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Monotone cubic through keys [[x, y], ...] (x ascending): no overshoot between the points. */
function spline(keys) {
  const n = keys.length, xs = keys.map(k => k[0]), ys = keys.map(k => k[1]), d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  return x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// ---------------------------------------------------------------- triangle soup
class Soup {
  constructor() { this.P = []; this.S = []; }
  /** A triangle of surface `m`; it is wound so that it looks towards the direction `want`. */
  tri(a, b, c, m, want) {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (nx * nx + ny * ny + nz * nz < 1e-13) return;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) { const t = b; b = c; c = t; }
    this.P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); this.S.push(m, m, m);
  }
  /** A quad; both halves are wound the same way, so a quad that is folded along its diagonal does not turn one half inside out. */
  quad(a, b, c, d, m, want) {
    if (want) {
      const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];      // the diagonals: their cross product is the mean normal
      if ((uy * vz - uz * vy) * want[0] + (uz * vx - ux * vz) * want[1] + (ux * vy - uy * vx) * want[2] < 0) { const t = b; b = d; d = t; }
    }
    this.tri(a, b, c, m); this.tri(a, c, d, m);
  }
  /** Five faces of a box (no bottom), sizes along x, y, z, centred at c; `top` = surface of the top face if different. */
  box(c, sx, sy, sz, m, faces = {}) {
    const x0 = c[0] - sx / 2, x1 = c[0] + sx / 2, y0 = c[1] - sy / 2, y1 = c[1] + sy / 2, z0 = c[2] - sz / 2, z1 = c[2] + sz / 2;
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], faces.top ?? m, [0, 1, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], faces.front ?? m, [0, 0, 1]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], faces.back ?? m, [0, 0, -1]);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], faces.left ?? m, [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], faces.right ?? m, [-1, 0, 0]);
  }
  get tris() { return this.S.length / 3; }
}
/** Smooth normals (faces at one point are averaged unless they meet at a sharp angle) and a per-vertex shade. */
function finish(T, crease = 0.45) {
  const P = T.P, nv = P.length / 3, nt = nv / 3, fn = new Float32Array(nt * 3), at = new Map(), N = new Float32Array(nv * 3), A = new Float32Array(nv);
  for (let t = 0; t < nt; t++) {
    const o = t * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
    fn[t * 3] = uy * vz - uz * vy; fn[t * 3 + 1] = uz * vx - ux * vz; fn[t * 3 + 2] = ux * vy - uy * vx;       // length = twice the area: big faces weigh more
    for (let c = 0; c < 3; c++) { const k = Math.round(P[o + c * 3] * 400) + ',' + Math.round(P[o + c * 3 + 1] * 400) + ',' + Math.round(P[o + c * 3 + 2] * 400); let l = at.get(k); if (!l) at.set(k, l = []); l.push(t); }
  }
  for (let t = 0; t < nt; t++) {
    const ax = fn[t * 3], ay = fn[t * 3 + 1], az = fn[t * 3 + 2], al = Math.hypot(ax, ay, az) || 1;
    for (let c = 0; c < 3; c++) {
      const v = t * 3 + c, k = Math.round(P[v * 3] * 400) + ',' + Math.round(P[v * 3 + 1] * 400) + ',' + Math.round(P[v * 3 + 2] * 400); let nx = 0, ny = 0, nz = 0;
      for (const f of at.get(k)) { const bx = fn[f * 3], by = fn[f * 3 + 1], bz = fn[f * 3 + 2], bl = Math.hypot(bx, by, bz) || 1; if ((ax * bx + ay * by + az * bz) / (al * bl) > crease) { nx += bx; ny += by; nz += bz; } }
      const l = Math.hypot(nx, ny, nz) || 1; N[v * 3] = nx / l; N[v * 3 + 1] = ny / l; N[v * 3 + 2] = nz / l;
      const s = T.S[v], y = P[v * 3 + 1];
      A[v] = s === M.PAINT ? 0.66 + 0.34 * smooth(0.12, 0.62, y) : s === M.RUBBER ? 0.5 : s === M.PLASTIC ? 0.7 + 0.3 * smooth(0.15, 0.5, y) : 1;
    }
  }
  return { P: new Float32Array(P), N, S: new Uint8Array(T.S), A, n: nv };
}

// ---------------------------------------------------------------- lower body
const NOSE_SB = [0.105, 0.105, 0.1, 0.06, 0.014, 0, 0.004, 0.05], TAIL_SB = [0.075, 0.075, 0.07, 0.045, 0.012, 0, 0.02, 0.08];
/** Half cross-section of the lower body at z: [x, y, z] from the centre of the deck (0) down to the sill (7); 8 = wheel-well liner. */
function ring(S, z, end, arches) {
  const w = S.halfW(z), yT = S.top(z), yB = S.bot(z), sh = S.sh, cr = S.crown;
  const yS = yT - 0.15 * sh;                                                    // the shoulder; under it the side leans out to a soft crease and back in
  const p = [[0, yT + cr], [0.55 * w, yT + cr * 0.72], [w - 0.115 * sh, yT + 0.006], [w - 0.04 * sh, yT - 0.04 * sh], [w - 0.014, yS], [w + 0.006, yB + (yS - yB) * 0.6], [w - 0.012, yB + 0.1], [w - 0.05, yB], null];
  if (arches) for (const za of [S.zf, S.zr]) {
    const dz = z - za; if (Math.abs(dz) > S.foot + 1e-6) continue;
    const yA = Math.abs(dz) > S.foot - 1e-4 ? yB : S.wr + Math.sqrt(Math.max(0, S.Ra * S.Ra - dz * dz));
    p[7] = [w - 0.006, yA]; p[6][1] = Math.max(p[6][1], yA + 0.035); p[5][1] = Math.max(p[5][1], p[6][1] + 0.03);
    if (p[5][1] > p[4][1] - 0.02) p[5][1] = p[4][1] - 0.02;
    if (p[6][1] > p[5][1] - 0.02) p[6][1] = p[5][1] - 0.02;
    if (p[7][1] > p[6][1] - 0.02) p[7][1] = p[6][1] - 0.02;
    p[8] = [w - 0.3, p[7][1] + (yA > yB + 1e-4 ? 0.02 : 0)];
  }
  const sb = end === 1 ? NOSE_SB : end === -1 ? TAIL_SB : null, k = end === 1 ? S.rake : 1;
  for (let j = 0; j < p.length; j++) if (p[j]) p[j][2] = z - (sb ? end * sb[Math.min(j, 7)] * k : 0);
  if (end) { const bulge = end === 1 ? S.bulgeF : S.bulgeR, x2 = p[2][0]; for (const j of [0, 1]) p[j][2] += end * bulge * (1 - (p[j][0] / x2) ** 2); }
  return p;
}
const mir = p => [-p[0], p[1], p[2]];
/** Surfaces of the nose and tail faces: band 0 (deck lip) .. 4 (valance), column 0 outer, 1 inner. */
function faceSurf(S, end, band, outer) {
  if (S.bus) {
    if (band === 4) return M.PLASTIC;
    if (band === 2 && outer) return end === 1 ? M.HEAD : M.TAIL;
    return M.PAINT;
  }
  if (end === 1) {
    if (band === 1) return outer ? M.HEAD : S.grille;
    if (band === 3) return outer ? M.PAINT : M.PLASTIC;
    return band === 4 ? M.PLASTIC : M.PAINT;
  }
  if (band === 1) return outer ? M.TAIL : S.kind === 'suv' || S.kind === 'hatch' ? M.TAIL : M.PAINT;
  if (S.kind === 'van' && band === 2 && outer) return M.TAIL;
  return band === 4 ? M.PLASTIC : M.PAINT;
}
function body(T, S, far) {
  const zs = [];
  if (far) {
    zs.push(S.zT, S.zT + 0.13); if (S.baseRZ - S.zT > 0.3) zs.push(S.baseRZ);
    zs.push(S.cowlZ, (S.cowlZ + S.zN) / 2, S.zN - 0.13, S.zN);
    if (S.bus) zs.splice(2, 0, 0);
  } else {
    const a60 = Math.min(S.Ra * 0.866, S.foot * 0.965), A = [-S.foot, -a60, -S.Ra * 0.5, 0, S.Ra * 0.5, a60, S.foot];       // feet of the arch and points on its circle
    zs.push(S.zT, S.zT + 0.13); if (S.zr - S.foot - (S.zT + 0.13) > 0.35) zs.push((S.zr - S.foot + S.zT + 0.13) / 2);
    for (const a of A) zs.push(S.zr + a);
    const d0 = S.zr + S.foot, d1 = S.zf - S.foot, nm = S.bus ? 5 : 2; for (let k = 1; k <= nm; k++) zs.push(d0 + (d1 - d0) * k / (nm + 1));
    for (const a of A) zs.push(S.zf + a);
    if (S.zN - 0.34 > S.zf + S.foot + 0.06) zs.push(S.zN - 0.34);
    zs.push(S.zN - 0.13, S.zN);
  }
  zs.sort((a, b) => a - b);
  const R = zs.map((z, i) => ring(S, z, i === 0 ? -1 : i === zs.length - 1 ? 1 : 0, !far)), js = far ? [0, 2, 3, 4, 7] : [0, 1, 2, 3, 4, 5, 6, 7];
  const yAx = S.gc + 0.3, hid0 = S.baseRZ + 0.02, hid1 = S.cowlZ - 0.12;
  for (let i = 0; i + 1 < R.length; i++) {
    const a = R[i], b = R[i + 1], last = i + 2 === R.length, first = i === 0;
    for (let q = 0; q + 1 < js.length; q++) {
      const j = js[q], j2 = js[q + 1];
      if (j2 <= 2 && zs[i] > hid0 && zs[i + 1] < hid1) continue;                     // the deck under the greenhouse is never seen
      let m = M.PAINT;
      if (j === 6 && !far) m = S.sill; else if (!far && j === 3 && (last || first)) m = M.IND;
      for (const s of [1, -1]) {
        const f = s > 0 ? p => p : mir, c = [(a[j][0] + b[j2][0]) / 2 * s, (a[j][1] + b[j2][1]) / 2 - (j2 <= 2 ? -1 : yAx), 0];
        T.quad(f(a[j]), f(b[j]), f(b[j2]), f(a[j2]), m, j2 <= 2 ? [0, 1, 0] : [c[0], c[1] * 0.35, 0]);
      }
    }
    if (!far && a[8] && b[8]) {                 // the wheel well: it looks at the wheel
      const zm = (zs[i] + zs[i + 1]) / 2, za = Math.abs(zm - S.zf) < Math.abs(zm - S.zr) ? S.zf : S.zr, want = [0, S.wr - (a[7][1] + b[7][1]) / 2, za - zm];
      for (const s of [1, -1]) { const f = s > 0 ? p => p : mir; T.quad(f(a[7]), f(b[7]), f(b[8]), f(a[8]), M.RUBBER, want); }
    }
  }
  // nose and tail faces: a grid between the two halves of the last ring, bulging forward in the middle
  for (const end of [1, -1]) {
    const r = end === 1 ? R[R.length - 1] : R[0], bulge = end === 1 ? S.bulgeF : S.bulgeR, xi = r[1][0] / r[2][0], rows = far ? [2, 3, 4, 7] : [2, 3, 4, 5, 6, 7], cols = [-1, -xi, 0, xi, 1];
    const pt = (j, c) => (j === 2 ? (c === 0 ? mir(r[2]) : c === 1 ? mir(r[1]) : c === 2 ? r[0] : c === 3 ? r[1] : r[2]) : [r[j][0] * cols[c], r[j][1], r[j][2] + end * bulge * (1 - cols[c] ** 2)]);
    for (let q = 0; q + 1 < rows.length; q++) for (let c = 0; c < 4; c++) {
      const band = far ? [0, 1, 3][q] : q, m = faceSurf(S, end, band, c === 0 || c === 3);
      T.quad(pt(rows[q], c), pt(rows[q], c + 1), pt(rows[q + 1], c + 1), pt(rows[q + 1], c), far && band === 3 && q === 2 ? M.PAINT : m, [0, 0.15, end]);
    }
    S[end === 1 ? 'noseAt' : 'tailAt'] = (j, c) => pt(j, c);
  }
  S.ringAt = z => {            // the side of the body at any z (for seams and handles): interpolated between the stations
    let i = 0; while (i + 2 < zs.length && zs[i + 1] < z) i++;
    const t = clamp01((z - zs[i]) / (zs[i + 1] - zs[i])); return R[i].slice(0, 8).map((p, j) => lerp3(p, R[i + 1][j], t));
  };
}

// ---------------------------------------------------------------- greenhouse
const SINK = 0.04;        // the greenhouse stands this deep in the body, so no gap shows along the belt
/** Half cross-section of the greenhouse where it stands at full height: roof centre (0) .. roof rail (3), glass top (4), glass bottom (5), belt (6). */
function cabRing(S, z) {
  const yb = S.top(z) - SINK, yr = S.roof(z), wb = S.halfW(z) - 0.055 * S.sh - 0.01, wr = wb - S.tumble * (yr - yb) / 0.45, rc = S.roofCrown, e = 0.1 * Math.max(0.5, S.sh);
  const c3 = [wr - 0.015, yr - 0.045, z], c6 = [wb, yb, z];
  return [[0, yr + rc, z + 0.05 * S.rake], [0.5 * wr, yr + rc * 0.75, z + 0.05 * S.rake * 0.75], [wr - e, yr + 0.01, z], c3, lerp3(c3, c6, 0.1), lerp3(c3, c6, 0.88), c6];
}
/** The line where a screen meets the body: everything is down at belt height. `dir` +1 windscreen, -1 rear screen. */
function cabFoot(S, z, dir, far) {
  const yb = S.top(z) - SINK, wb = S.halfW(z) - 0.055 * S.sh - 0.01, cv = dir > 0 ? S.cowlCurve : 0.05 * S.rake, back = dir > 0 && !far ? 0.11 : 0;
  const yb2 = S.top(z - back) - SINK;
  return [[0, yb + 0.004, z + dir * cv], [0.5 * wb, yb + 0.003, z + dir * cv * 0.75], [wb - 0.075, yb, z], [wb, yb, z], [wb, yb2 + 0.004, z - back], [wb, yb2 + 0.002, z - back - 0.004], [wb, yb2, z - back - 0.005]];
}
function cabin(T, S, far) {
  // stations front to rear: each { r: ring, k: what the gap BEHIND it is }
  const st = [], F0 = cabFoot(S, S.cowlZ, 1, far), F3 = cabRing(S, S.roofFZ), R7 = cabRing(S, S.roofRZ), R10 = cabFoot(S, S.baseRZ, -1, far);
  for (const p of R7) if (p[0] === 0 || p === R7[1]) p[2] = S.roofRZ - 0.04 * S.rake * (p[0] === 0 ? 1 : 0.75);
  const mix = (A, B, t) => A.map((p, j) => lerp3(p, B[j], t));
  if (far) {
    st.push({ r: F0, k: 'screen' }, { r: F3, k: 'glass' });
    if (S.glassEnd > S.roofRZ + 0.4) st.push({ r: cabRing(S, S.glassEnd), k: 'panel' });
    st.push({ r: R7, k: 'rear' }, { r: R10 });
  } else {
    st.push({ r: F0, k: 'cowl' }, { r: mix(F0, F3, 0.1), k: 'screen' }, { r: mix(F0, F3, 0.93), k: 'header' }, { r: F3, k: 'glass' });
    for (const [z, hw, m] of S.pillars) st.push({ r: cabRing(S, z + hw), k: 'pillar', m }, { r: cabRing(S, z - hw), k: 'glass' });
    if (S.glassEnd > S.roofRZ + 0.06) st.push({ r: cabRing(S, S.glassEnd), k: 'panel' });
    st.push({ r: R7, k: 'header2' }, { r: mix(R7, R10, 0.1), k: 'rear' }, { r: mix(R7, R10, S.rearGlass ?? 0.9), k: 'cowl2' }, { r: R10 });
  }
  const js = far ? [0, 2, 3, 6] : [0, 1, 2, 3, 4, 5, 6], yAx = S.cowlH - 0.35;
  for (let i = 0; i + 1 < st.length; i++) {
    const a = st[i].r, b = st[i + 1].r, k = st[i].k, raked = k === 'cowl' || k === 'screen' || k === 'header' || k === 'header2' || k === 'rear' || k === 'cowl2';
    for (let q = 0; q + 1 < js.length; q++) {
      const j = js[q], j2 = js[q + 1]; let m = M.PAINT;
      if (j2 <= 2) m = k === 'screen' || k === 'rear' ? M.GLASS : k === 'cowl' ? M.PLASTIC : M.PAINT;                       // roof and screens
      else if (j === 2) m = M.PAINT;                                                                                       // roof edge, pillar faces
      else if (far) m = k === 'glass' || k === 'screen' ? M.GLASS : M.PAINT;
      else if (j === 4) m = k === 'glass' ? M.GLASS : k === 'pillar' ? st[i].m : raked && i < 3 ? M.GLASS : M.PAINT;        // side glass, pillars, the front quarter light
      else if (j === 5) m = (k === 'glass' || k === 'pillar') && !S.bus ? M.GLOSS : M.PAINT;                                  // the strip under the glass
      for (const s of [1, -1]) {
        const f = s > 0 ? p => p : mir, cx = (a[j][0] + b[j2][0]) / 2 * s, cy = (a[j][1] + b[j2][1] + a[j2][1] + b[j][1]) / 4 - yAx;
        T.quad(f(a[j]), f(b[j]), f(b[j2]), f(a[j2]), m, j2 <= 2 ? [0, 1, raked ? (i < 3 ? 0.6 : -0.6) : 0] : [cx, cy * 0.2, 0]);
      }
    }
  }
  S.cab = { F0, F3, R7, R10 };
}

// ---------------------------------------------------------------- small parts
function details(T, S, far) {
  const { F3, R7 } = S.cab;
  if (S.sign) T.box([0, F3[0][1] + 0.075, S.roofFZ - 0.42], 0.34, 0.13, 0.13, M.SIGN);
  if (far) return;
  // door mirrors on a stalk at the foot of the windscreen pillars
  if (S.mirror) for (const s of [1, -1]) {
    const k = S.mirror, zc = S.cowlZ - 0.17, x = (S.halfW(zc) + 0.045 + 0.085 * k) * s, y = S.top(zc) + 0.075 * k;
    T.box([x, y, zc], 0.17 * k, 0.11 * k, 0.075, M.PAINT, { back: M.CHROME });
    T.box([x - s * 0.1 * k, y - 0.04 * k, zc], 0.07, 0.035, 0.05, M.PLASTIC);
  }
  // number plates, a little proud of the faces
  for (const end of [1, -1]) {
    const at = end === 1 ? S.noseAt : S.tailAt, a = at(S.bus ? 5 : 4, 2), b = at(S.bus ? 6 : 5, 2), yc = S.bus ? (a[1] + b[1]) / 2 : a[1] + (b[1] - a[1]) * (end === 1 ? 0.5 : 0.38), z = Math.max(a[2] * end, b[2] * end) * end + end * 0.008;
    T.quad([-0.26, yc - 0.055, z], [0.26, yc - 0.055, z], [0.26, yc + 0.055, z], [-0.26, yc + 0.055, z], M.PLATE, [0, 0, end]);
  }
  // shut lines of the doors, door handles
  const out = 0.004;
  for (let d = 0; d < S.doors.length; d++) for (const s of [1, -1]) {
    const z = S.doors[d], r0 = S.ringAt(z + 0.009), r1 = S.ringAt(z - 0.009);
    for (let j = 3; j < 6; j++) T.quad([(r0[j][0] + out) * s, r0[j][1], r0[j][2]], [(r1[j][0] + out) * s, r1[j][1], r1[j][2]], [(r1[j + 1][0] + out) * s, r1[j + 1][1], r1[j + 1][2]], [(r0[j + 1][0] + out) * s, r0[j + 1][1], r0[j + 1][2]], M.SEAM, [s, 0, 0]);
    if (d > 0) { const h = S.ringAt(z + 0.2), y = h[4][1] - 0.025, x = (h[4][0] + 0.012) * s; T.quad([x, y - 0.014, z + 0.3], [x, y - 0.014, z + 0.12], [x, y + 0.014, z + 0.12], [x, y + 0.014, z + 0.3], S.kind === 'van' ? M.PLASTIC : M.CHROME, [s, 0, 0]); }
  }
  // roof rails
  if (S.rails) for (const s of [1, -1]) { const x = (F3[2][0] + 0.02) * s, z0 = S.roofFZ - 0.12, z1 = S.roofRZ + 0.1, y = Math.max(S.roof(z0), S.roof(z1)) + 0.04; T.box([x, y, (z0 + z1) / 2], 0.035, 0.03, z0 - z1, M.GLOSS); }
  // amber side markers of a van's flanks are left out; a bus gets its doors, a line display and an air unit
  if (S.bus) {
    const x = -(S.W / 2 + 0.006), y0 = S.gc + 0.12, y1 = S.cowlH - 0.03;
    for (const [z0, z1] of [[5.1, 3.95], [0.6, -0.75], [-3.3, -4.45]]) T.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], M.GLASS, [-1, 0, 0]);
    T.box([0, S.H + 0.13, -1.5], 1.7, 0.24, 3.4, M.PAINT);
    const d = S.cab.F3, zc = S.roofFZ + 0.1; T.quad([-0.85, d[0][1] - 0.34, zc], [0.85, d[0][1] - 0.34, zc], [0.85, d[0][1] - 0.1, zc], [-0.85, d[0][1] - 0.1, zc], M.SIGN, [0, 0, 1]);
  }
}
/** Far version only: wheels as eight-sided prisms that stand a little proud of the body. */
function farWheels(T, S) {
  for (const za of [S.zf, S.zr]) for (const s of [1, -1]) {
    const xo = (S.halfW(za) + 0.012) * s, xi = xo - s * S.tw, c = [xo, S.wr, za], pts = [];
    for (let k = 0; k < 8; k++) { const a = (k + 0.5) / 8 * Math.PI * 2; pts.push([Math.cos(a) * S.wr, Math.sin(a) * S.wr]); }
    for (let k = 0; k < 8; k++) {
      const p = pts[k], q = pts[(k + 1) % 8];
      T.tri(c, [xo, S.wr + p[1], za + p[0]], [xo, S.wr + q[1], za + q[0]], M.RUBBER, [s, 0, 0]);
      T.tri([xo + s * 0.004, S.wr, za], [xo + s * 0.004, S.wr + p[1] * 0.58, za + p[0] * 0.58], [xo + s * 0.004, S.wr + q[1] * 0.58, za + q[0] * 0.58], M.ALLOY, [s, 0, 0]);
      if (p[1] + q[1] < 0.2 * S.wr) T.quad([xo, S.wr + p[1], za + p[0]], [xo, S.wr + q[1], za + q[0]], [xi, S.wr + q[1], za + q[0]], [xi, S.wr + p[1], za + p[0]], M.RUBBER, [0, p[1] + q[1], p[0] + q[0]]);
    }
  }
}
// Two-wheelers: a plain stand-in of tubes and boxes, on screen only until their models arrive (or when the file is missing).
const TWO = {
  scooter: { L: 1.84, W: 0.72, H: 1.16, wb: 1.32, zf: 0.66, wr: 0.22, tw: 0.12, tubes: [[0, 0.24, 0.3, 0, 0.9, 0.42, 0.16, M.PAINT], [0, 0.22, 0.32, 0, 0.22, -0.2, 0.17, M.PAINT], [0, 0.46, -0.16, 0, 0.42, -0.82, 0.2, M.PAINT], [0, 0.72, -0.1, 0, 0.72, -0.72, 0.13, M.PLASTIC], [-0.33, 0.95, 0.36, 0.33, 0.95, 0.36, 0.022, M.PLASTIC], [0, 0.42, 0.44, 0, 0.42, 0.86, 0.07, M.PAINT], [0, 0.96, 0.42, 0, 0.96, 0.54, 0.075, M.HEAD], [0, 0.56, -0.86, 0, 0.56, -0.91, 0.05, M.TAIL]] },
  bicycle: { L: 1.86, W: 0.62, H: 1.12, wb: 1.15, zf: 0.575, wr: 0.35, tw: 0.04, tubes: [[0, 0.3, -0.08, 0, 0.85, 0.37, 0.018, M.PAINT], [0, 0.29, -0.08, 0, 0.88, -0.22, 0.017, M.PAINT], [0, 0.35, -0.575, 0, 0.76, -0.2, 0.012, M.PAINT], [0, 0.35, -0.575, 0, 0.3, -0.08, 0.012, M.PAINT], [0, 0.35, 0.575, 0, 1.02, 0.35, 0.016, M.PAINT], [-0.29, 1.09, 0.1, 0.29, 1.09, 0.1, 0.012, M.CHROME], [0, 0.93, -0.35, 0, 0.93, -0.12, 0.06, M.PLASTIC], [0, 0.72, -0.76, 0, 0.8, -0.76, 0.03, M.TAIL], [0, 0.82, 0.46, 0, 0.82, 0.54, 0.045, M.HEAD]] },
};
function twoWheeler(kind, far) {
  const D = TWO[kind], S = { ...D, kind, two: 1, zr: D.zf - D.wb, track: 0, gc: 0.2 }, T = new Soup(), n = far ? 4 : 7;
  for (const [ax, ay, az, bx, by, bz, r, m] of D.tubes) {
    const d = [bx - ax, by - ay, bz - az], l = Math.hypot(...d), u = Math.abs(d[0] / l) > 0.9 ? [0, 1, 0] : [1, 0, 0], v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]].map(k => k / l), w = Math.hypot(...v) || 1;
    const P = [], Q = []; for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r / w, o = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s]; P.push([ax + o[0], ay + o[1], az + o[2]]); Q.push([bx + o[0], by + o[1], bz + o[2]]); }
    for (let k = 0; k < n; k++) { const j = (k + 1) % n, o = [(P[k][0] + P[j][0]) / 2 - ax, (P[k][1] + P[j][1]) / 2 - ay, (P[k][2] + P[j][2]) / 2 - az]; T.quad(P[k], P[j], Q[j], Q[k], m, o); T.tri(P[k], P[j], [ax, ay, az], m, [-d[0], -d[1], -d[2]]); T.tri(Q[k], Q[j], [bx, by, bz], m, d); }
  }
  if (far) for (const za of [S.zf, S.zr]) for (const s of [1, -1]) for (let k = 0; k < 8; k++) { const p = a => [s * S.tw / 2, S.wr + Math.sin(a) * S.wr, za + Math.cos(a) * S.wr]; T.tri([s * S.tw / 2, S.wr, za], p(k / 4 * Math.PI), p((k + 1) / 4 * Math.PI), M.RUBBER, [s, 0, 0]); }
  return { S, data: finish(T) };
}
const built = new Map();
function build(kind, far) {
  const key = kind + (far ? ':far' : ''); let o = built.get(key); if (o) return o;
  if (TWO[kind]) { o = twoWheeler(kind, far); built.set(key, o); return o; }
  const S = spec(kind), T = new Soup();
  body(T, S, far); cabin(T, S, far); details(T, S, far); if (far) farWheels(T, S);
  o = { S, data: finish(T) }; built.set(key, o); return o;
}

/** One wheel: radius 1, width 1, the axle along x, the outer face at +x. Tyre, rim lip, a dished centre and spokes. */
function wheelGeometry() {
  const N = WHEEL_N, T = new Soup(), tyre = 0, alloy = 1, dark = 2;
  const ringAt = (r, x) => { const o = []; for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2; o.push([x, Math.sin(a) * r, Math.cos(a) * r]); } return o; };
  const r0 = ringAt(0.615, 0.4), r2 = ringAt(0.992, 0.37), r3 = ringAt(0.992, -0.4), lip = ringAt(0.55, 0.31), dish = ringAt(0.5, 0.1), hub = ringAt(0.2, 0.35);
  for (let k = 0; k < N; k++) {
    const k2 = (k + 1) % N, out = [0, r2[k][1] + r2[k2][1], r2[k][2] + r2[k2][2]];
    T.quad(r0[k], r0[k2], r2[k2], r2[k], tyre, [1, out[1] * 0.3, out[2] * 0.3]);                 // side wall
    T.quad(r2[k], r2[k2], r3[k2], r3[k], tyre, out);                                          // tread
    T.tri(r3[k], r3[k2], [-0.28, 0, 0], dark, [-1, 0, 0]);                                    // the inner side
    T.quad(r0[k], r0[k2], lip[k2], lip[k], alloy, [1, 0, 0]);                                 // rim lip
    T.quad(lip[k], lip[k2], dish[k2], dish[k], dark, [0.3, -out[1], -out[2]]);                // the barrel behind the spokes
    T.tri(dish[k], dish[k2], [0.1, 0, 0], dark, [1, 0, 0]);
    if (k % 2 === 0) T.quad(lip[k], lip[k2], hub[k2], hub[k], alloy, [1, 0, 0]);              // a spoke
    T.tri(hub[k], hub[k2], [0.37, 0, 0], alloy, [1, 0, 0]);                                   // hub cap
  }
  const d = finish(T, 0.5), col = [[0.012, 0.012, 0.013], [0.56, 0.58, 0.6], [0.02, 0.02, 0.022]], g = new THREE.BufferGeometry(), c = new Float32Array(d.n * 3);
  for (let v = 0; v < d.n; v++) c.set(col[d.S[v]], v * 3);
  g.setAttribute('position', new THREE.BufferAttribute(d.P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(d.N, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const WHEEL_N = 12, WHEEL_TRIS = WHEEL_N * 11;

/**
 * A merged, vertex-coloured geometry of one kind (paint parts are white so an instance colour tints them), wheels included.
 * For parked cars drawn with a plain vertex-colour material; `far` picks the far version (<= 300 triangles).
 */
export function carGeometry(kind, far = true) {
  const { S, data: d } = build(typeof kind === 'number' ? KINDS[kind] : kind, far), P = Array.from(d.P), N = Array.from(d.N), C = [];
  for (let v = 0; v < d.n; v++) { const c = SURF_LIN[d.S[v] === M.IND ? (d.P[v * 3 + 2] < 0 ? M.TAIL : M.AMBER) : d.S[v]], a = d.A[v]; C.push(c[0] * a, c[1] * a, c[2] * a); }
  if (!far) {
    const w = wheelGeometry(), wp = w.attributes.position, wn = w.attributes.normal, wc = w.attributes.color;
    for (const za of [S.zf, S.zr]) for (const s of S.two ? [1] : [1, -1]) for (let v = 0; v < wp.count; v++) {
      P.push(wp.getX(v) * S.tw * s + s * S.track / 2, wp.getY(v) * S.wr + S.wr, wp.getZ(v) * S.wr * s + za); N.push(wn.getX(v) * s, wn.getY(v), wn.getZ(v) * s); C.push(wc.getX(v), wc.getY(v), wc.getZ(v));
    }
    w.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 2), 2));
  return g;
}

// ---------------------------------------------------------------- shaders
const TEXW = 1024;        // texels per row: two per vertex (position + surface, normal + shade)
const glsl = v => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const TABLE = `const vec3 CAR_COL[${SURF.length}] = vec3[${SURF.length}]( ${SURF_LIN.map(c => `vec3( ${c.map(v => v.toFixed(4)).join(', ')} )`).join(', ')} );
const vec3 CAR_RMF[${SURF.length}] = vec3[${SURF.length}]( ${SURF.map(s => `vec3( ${glsl(s[2])}, ${glsl(s[3])}, ${glsl(s[4])} )`).join(', ')} );`;
const PARS_V = `
uniform highp sampler2D uCarGeo; uniform float uNight; uniform float uT; uniform vec3 uPlate;
attribute vec4 aCar;
varying vec4 vCarM; varying vec3 vCarE;
${TABLE}`;
const FETCH = `
int cI = CAR_BASE + int( aCar.x + 0.5 ) * CAR_STRIDE + gl_VertexID;
ivec2 cT = ivec2( ( cI % ${TEXW / 2} ) * 2, cI / ${TEXW / 2} );
vec4 cA = texelFetch( uCarGeo, cT, 0 );`;
// what a vertex looks like: colour, roughness, metalness, and what its lamp does now
const COLOR_V = `${FETCH}
vec4 cB = texelFetch( uCarGeo, cT + ivec2( 1, 0 ), 0 );
int cS = int( cA.w + 0.5 );
vec3 cCol = CAR_COL[ cS ]; vec3 cR = CAR_RMF[ cS ]; vCarE = vec3( 0.0 );
float cOn = smoothstep( 0.28, 0.34, uNight ) * aCar.w;             // aCar: kind, brake, indicator, lights on
#ifdef USE_INSTANCING_COLOR
if ( cS == 0 ) cCol = instanceColor;
#endif
if ( cS == 5 ) vCarE = vec3( 1.0, 0.93, 0.8 ) * ( 0.16 + 3.2 * cOn );
else if ( cS == 6 ) vCarE = vec3( 1.0, 0.012, 0.006 ) * ( 0.08 + 0.42 * cOn + 0.85 * aCar.y );
else if ( cS == 7 ) {
  float cBlink = step( 0.5, fract( uT * 1.35 ) ) * step( 0.5, cA.x * aCar.z );
  if ( cA.z < 0.0 ) { cCol = CAR_COL[ 6 ]; cR = CAR_RMF[ 6 ]; vCarE = vec3( 1.0, 0.012, 0.006 ) * ( 0.08 + 0.42 * cOn + 0.85 * aCar.y ) * ( 1.0 - cBlink ); }
  else { cCol = CAR_COL[ 13 ]; cR = CAR_RMF[ 13 ]; vCarE = vec3( 1.0, 0.4, 0.03 ) * ( 0.05 + 0.3 * cOn ) * ( 1.0 - cBlink ); }      // amber corner lamps beside the headlamps
  vCarE += vec3( 1.0, 0.42, 0.02 ) * 3.2 * cBlink;
}
else if ( cS == 8 ) { cCol = uPlate; vCarE = uPlate * 0.12 * cOn; }
else if ( cS == 9 ) vCarE = vec3( 1.0, 0.78, 0.3 ) * ( 0.1 + 1.5 * cOn );
vColor = cCol * cB.w;
vCarM = vec4( cR.x, cR.y, cB.w, cR.z );`;
function patch(m, U, tex, base, stride, key) {
  m.defines = { ...(m.defines || {}), CAR_BASE: base, CAR_STRIDE: stride };
  m.onBeforeCompile = sh => {
    sh.uniforms.uCarGeo = { value: tex }; sh.uniforms.uNight = U.uNight; sh.uniforms.uT = U.uT; sh.uniforms.uPlate = U.uPlate;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + PARS_V).replace('#include <color_vertex>', COLOR_V)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = cB.xyz;').replace('#include <begin_vertex>', 'vec3 transformed = cA.xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vCarM; varying vec3 vCarE;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vCarM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vCarM.y;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = max( material.specularColor, vec3( vCarM.w ) );')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectSpecular *= vCarM.z * vCarM.z;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vCarE;');
  };
  m.customProgramCacheKey = () => 'car:' + key;
  return m;
}
function depthMaterial(tex, base, stride) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.defines = { CAR_BASE: base, CAR_STRIDE: stride };
  m.onBeforeCompile = sh => {
    sh.uniforms.uCarGeo = { value: tex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform highp sampler2D uCarGeo; attribute vec4 aCar;').replace('#include <begin_vertex>', FETCH + '\nvec3 transformed = cA.xyz;');
  };
  m.customProgramCacheKey = () => 'carDepth';
  return m;
}

// ---------------------------------------------------------------- the set
let shared = null;      // geometry texture and layout, built once per page
function geoTexture() {
  if (shared) { shared.users++; return shared; }
  const near = KINDS.map(k => build(k, false)), far = KINDS.map(k => build(k, true));
  const split = (d, paint) => { const idx = []; for (let t = 0; t < d.n; t += 3) if ((d.S[t] === M.PAINT) === paint) idx.push(t, t + 1, t + 2); return idx; };
  const paints = near.map(o => split(o.data, true)), trims = near.map(o => split(o.data, false)), fars = far.map(o => { const a = []; for (let v = 0; v < o.data.n; v++) a.push(v); return a; });
  const nP = Math.max(...paints.map(a => a.length)), nT = Math.max(...trims.map(a => a.length)), nF = Math.max(...fars.map(a => a.length)), K = KINDS.length;
  const total = (nP + nT + nF) * K, rows = Math.ceil(total / (TEXW / 2)), buf = new Uint16Array(TEXW * rows * 4), h = THREE.DataUtils.toHalfFloat;
  const put = (base, stride, lists, src) => lists.forEach((idx, k) => idx.forEach((v, i) => {
    const d = src[k].data, o = (base + k * stride + i) * 8;
    buf[o] = h(d.P[v * 3]); buf[o + 1] = h(d.P[v * 3 + 1]); buf[o + 2] = h(d.P[v * 3 + 2]); buf[o + 3] = h(d.S[v]);
    buf[o + 4] = h(d.N[v * 3]); buf[o + 5] = h(d.N[v * 3 + 1]); buf[o + 6] = h(d.N[v * 3 + 2]); buf[o + 7] = h(d.A[v]);
  }));
  put(0, nP, paints, near); put(nP * K, nT, trims, near); put((nP + nT) * K, nF, fars, far);
  const tex = new THREE.DataTexture(buf, TEXW, rows, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  const specs = KINDS.map((k, i) => { const S = near[i].S; return { kind: k, two: !!S.two, len: S.L, wid: S.W, hgt: S.H, wb: S.wb, zf: S.zf, zr: S.zr, wr: S.wr, tw: S.tw, track: S.track, triangles: (paints[i].length + trims[i].length) / 3 + (S.two ? 2 : 4) * WHEEL_TRIS, farTriangles: fars[i].length / 3 }; });
  shared = { tex, nP, nT, nF, baseP: 0, baseT: nP * K, baseF: (nP + nT) * K, specs, bytes: buf.byteLength, users: 1 };
  return shared;
}
function slots(n) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Int8Array(n * 3), 3)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); return g; }

/**
 * @param o { U: { uNight, uT }, quality, maxNear, maxFar, maxDecals, plate: colour of the number plates, shadows: the paint mesh casts }
 */
export function makeLoftSet(o = {}) {
  const G = geoTexture(), U = { uNight: o.U?.uNight || { value: 0 }, uT: o.U?.uT || { value: 0 }, uPlate: { value: new THREE.Color(o.plate ?? 0xe8e8e2) } };
  const maxNear = o.maxNear || 12, maxFar = o.maxFar || 96, maxWheel = maxNear * 4, trash = [];
  const group = new THREE.Group(); group.name = 'cars';
  const inst = (n, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.matrixAutoUpdate = false; im.count = 0; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); group.add(im); trash.push(geo, mat, im); return im; };
  // near: two meshes on the same instances
  const gP = slots(G.nP), gT = slots(G.nT), aNear = inst(maxNear, 4); gP.setAttribute('aCar', aNear); gT.setAttribute('aCar', aNear);
  const paint = mk(gP, patch(new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.15 }), U, G.tex, G.baseP, G.nP, 'paint'), maxNear);
  const trim = mk(gT, patch(new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.25, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), U, G.tex, G.baseT, G.nT, 'trim'), maxNear);
  trim.instanceMatrix = paint.instanceMatrix;
  paint.instanceColor = inst(maxNear, 3); paint.castShadow = o.shadows !== false; paint.receiveShadow = true; trim.receiveShadow = true;
  paint.customDepthMaterial = depthMaterial(G.tex, G.baseP, G.nP); trash.push(paint.customDepthMaterial);
  // wheels
  const wmat = new THREE.MeshStandardMaterial({ vertexColors: true });
  wmat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.9, 0.32, smoothstep( 0.1, 0.4, vColor.r ) );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.85 * smoothstep( 0.1, 0.4, vColor.r );');
  };
  wmat.customProgramCacheKey = () => 'carWheel';
  const wheels = mk(wheelGeometry(), wmat, maxWheel); wheels.receiveShadow = true;
  // far
  const gF = slots(G.nF), aFar = inst(maxFar, 4); gF.setAttribute('aCar', aFar);
  const far = mk(gF, patch(new THREE.MeshStandardMaterial({ vertexColors: true }), U, G.tex, G.baseF, G.nF, 'far'), maxFar);
  far.instanceColor = inst(maxFar, 3); far.receiveShadow = true;

  const mN = paint.instanceMatrix.array, cN = paint.instanceColor.array, sN = aNear.array, mW = wheels.instanceMatrix.array, mF = far.instanceMatrix.array, cF = far.instanceColor.array, sF = aFar.array;
  let nN = 0, nF = 0, nW = 0;
  const specs = G.specs;
  // Numbers that go from one function to the next every frame travel in typed arrays: as arguments each would be boxed.
  // arg: paint r, g, b (linear), brake 0..1, indicator -1 / 0 / +1, steer, spin (radians), driven 0 / 1, shadow strength, lamp fade 0..1,
  // metres to the house fronts on the right and on the left (0: unknown), a number 0..1 that belongs to this one car
  const arg = new Float32Array(16);
  /** One wheel of a car of spec S with matrix e: `front` 1 / 0, `s` +1 left / -1 right; steer and spin come from arg. */
  function wheel(e, S, front, s) {
    if (nW >= maxWheel) return;
    const steer = front ? arg[5] : 0, spin = arg[6], x = s * S.track / 2, y = S.wr, z = front ? S.zf : S.zr, r = S.wr, tw = S.tw;
    const o4 = nW++ * 16, cs = Math.cos(steer), sn = Math.sin(steer), cp = Math.cos(spin * s), sp = Math.sin(spin * s);
    // car axes X (left), Y (up), Z (forward) are the columns of e; the wheel's axle, up and forward follow from steer and spin
    const ax = (e[0] * cs - e[8] * sn) * s, ay = (e[1] * cs - e[9] * sn) * s, az = (e[2] * cs - e[10] * sn) * s;
    const fx = (e[8] * cs + e[0] * sn) * s, fy = (e[9] * cs + e[1] * sn) * s, fz = (e[10] * cs + e[2] * sn) * s;
    mW[o4] = ax * tw; mW[o4 + 1] = ay * tw; mW[o4 + 2] = az * tw; mW[o4 + 3] = 0;
    mW[o4 + 4] = (e[4] * cp + fx * sp) * r; mW[o4 + 5] = (e[5] * cp + fy * sp) * r; mW[o4 + 6] = (e[6] * cp + fz * sp) * r; mW[o4 + 7] = 0;
    mW[o4 + 8] = (-e[4] * sp + fx * cp) * r; mW[o4 + 9] = (-e[5] * sp + fy * cp) * r; mW[o4 + 10] = (-e[6] * sp + fz * cp) * r; mW[o4 + 11] = 0;
    mW[o4 + 12] = e[12] + e[0] * x + e[4] * y + e[8] * z; mW[o4 + 13] = e[13] + e[1] * x + e[5] * y + e[9] * z; mW[o4 + 14] = e[14] + e[2] * x + e[6] * y + e[10] * z; mW[o4 + 15] = 1;
  }
  function near(kind, e) {
    if (nN >= maxNear) return false;
    const k = nN++, S = specs[kind]; mN.set(e, k * 16); cN[k * 3] = arg[0]; cN[k * 3 + 1] = arg[1]; cN[k * 3 + 2] = arg[2];
    sN[k * 4] = kind; sN[k * 4 + 1] = arg[3]; sN[k * 4 + 2] = arg[4]; sN[k * 4 + 3] = arg[7];
    wheel(e, S, 1, 1); wheel(e, S, 0, 1); if (!S.two) { wheel(e, S, 1, -1); wheel(e, S, 0, -1); }
    return true;
  }
  function farCar(kind, e) {
    if (nF >= maxFar) return false;
    const k = nF++; mF.set(e, k * 16); cF[k * 3] = arg[0]; cF[k * 3 + 1] = arg[1]; cF[k * 3 + 2] = arg[2]; sF[k * 4] = kind; sF[k * 4 + 1] = arg[3]; sF[k * 4 + 2] = arg[4]; sF[k * 4 + 3] = arg[7];
    return true;
  }
  const set = {
    group, specs, kinds: KINDS, maxNear, maxFar, textureBytes: G.bytes,
    triangles: { paint: G.nP / 3, trim: G.nT / 3, wheel: WHEEL_TRIS, far: G.nF / 3 },
    get nearCount() { return nN; }, get farCount() { return nF; },
    begin() { nN = nF = nW = 0; },
    /** Like the set of cars.js: fill `arg`, then add(kind, matrix, near). */
    arg,
    add(kind, e, wantNear) { if (!wantNear || !near(kind, e)) farCar(kind, e); },
    end() {
      paint.count = trim.count = nN; wheels.count = nW; far.count = nF;
      paint.instanceMatrix.needsUpdate = paint.instanceColor.needsUpdate = aNear.needsUpdate = nN > 0;
      wheels.instanceMatrix.needsUpdate = nW > 0;
      far.instanceMatrix.needsUpdate = far.instanceColor.needsUpdate = aFar.needsUpdate = nF > 0;
      paint.visible = trim.visible = nN > 0; wheels.visible = nW > 0; far.visible = nF > 0;
    },
    dispose() { for (const t of trash) t.dispose(); if (shared && --shared.users <= 0) { shared.tex.dispose(); shared = null; } },
  };
  set.end();
  return set;
}
