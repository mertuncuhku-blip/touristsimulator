// Humped bridges for a city district, and the small lights that show at night with their streaks on the water.
// The street plan is flat (y = 0). Over water the ground rises with the distance to the nearest shore, so a deck
// that crosses a canal becomes an arch that boats can pass under. Everything that stands on a bridge asks `at(x, z)`.
import * as THREE from '../three.js';

const Q = 0.1;

/**
 * @param water  triangle set { v, i } in decimetres
 * @returns { at(x, z): deck height, under(x, z): height of the underside, dist(x, z): metres to the shore (0 on land), sloped(x, z), H, D }
 */
export function makeHeights(water, x0, z0, x1, z1, H = 1.25, D = 10) {
  const w = Math.ceil(x1 - x0) + 2, h = Math.ceil(z1 - z0) + 2, d = new Float32Array(w * h), v = water.v, ix = water.i;
  for (let k = 0; k < ix.length; k += 3) {
    const ax = v[ix[k] * 2] * Q - x0, az = v[ix[k] * 2 + 1] * Q - z0, bx = v[ix[k + 1] * 2] * Q - x0, bz = v[ix[k + 1] * 2 + 1] * Q - z0, cx = v[ix[k + 2] * 2] * Q - x0, cz = v[ix[k + 2] * 2 + 1] * Q - z0;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-9) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), i1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)));
    const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz))), j1 = Math.min(h - 1, Math.floor(Math.max(az, bz, cz)));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const l1 = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / den, l2 = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / den;
      if (l1 >= -1e-4 && l2 >= -1e-4 && l1 + l2 <= 1.0001) d[j * w + i] = 99;
    }
  }
  for (let j = 1; j < h; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (d[k] > 0) d[k] = Math.min(d[k], d[k - 1] + 1, d[k - w] + 1, d[k - w - 1] + 1.414, d[k - w + 1] + 1.414); }
  for (let j = h - 2; j >= 0; j--) for (let i = w - 2; i > 0; i--) { const k = j * w + i; if (d[k] > 0) d[k] = Math.min(d[k], d[k + 1] + 1, d[k + w] + 1, d[k + w + 1] + 1.414, d[k + w - 1] + 1.414); }
  const dist = (x, z) => {
    const fx = x - x0, fz = z - z0, i = Math.floor(fx), j = Math.floor(fz); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) return 0;
    const k = j * w + i, a = d[k], b = d[k + 1], c = d[k + w], e = d[k + w + 1]; if (a + b + c + e === 0) return 0;
    const u = fx - i, t = fz - j; return (a + (b - a) * u) * (1 - t) + (c + (e - c) * u) * t;
  };
  const hump = q => { if (q <= 1) return 0; const s = Math.min(1, (q - 1) / D); return H * s * s * (3 - 2 * s); };
  const at = (x, z) => hump(dist(x, z));
  const under = (x, z) => { const q = dist(x, z), s = 1 - Math.min(1, q / (D + 1)); return Math.min(hump(q) - 0.35, -0.9 + (H + 0.5) * Math.sqrt(1 - s * s)); };
  const sloped = (x, z) => { const q = dist(x, z); return q > 0.2 && q < D + 1.3; };
  /** True when the ground is one flat level over the whole square (and a little around it). */
  const level = (xa, za, sz) => {
    const i0 = Math.max(0, Math.floor(xa - x0) - 1), i1 = Math.min(w - 1, Math.ceil(xa + sz - x0) + 1), j0 = Math.max(0, Math.floor(za - z0) - 1), j1 = Math.min(h - 1, Math.ceil(za + sz - z0) + 1);
    let lo = 0, hi = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = d[j * w + i]; if (q <= 0) { if (hi) return false; lo++; } else if (q >= D + 1) { if (lo) return false; hi++; } else return false; }
    return true;
  };
  return { at, under, dist, sloped, level, H, D };
}

/** Insert points where a line runs over a slope, so that a strip laid along it follows the deck. */
export function densify(pts, hs, step = 1) {
  const out = [pts[0], pts[1]];
  for (let k = 2; k < pts.length; k += 2) {
    const ax = pts[k - 2], az = pts[k - 1], bx = pts[k], bz = pts[k + 1], len = Math.hypot(bx - ax, bz - az);
    if (len > step * 1.4) {
      const n = Math.ceil(len / step); let wet = false;
      for (let s = 0; s <= n && !wet; s++) wet = hs.sloped(ax + (bx - ax) * s / n, az + (bz - az) * s / n);
      if (wet) for (let s = 1; s < n; s++) out.push(ax + (bx - ax) * s / n, az + (bz - az) * s / n);
    }
    out.push(bx, bz);
  }
  return out;
}

/**
 * What the ground and the walls need to know about the houses around them, on a grid of 1 m cells.
 * Give it every footprint with fill() and every wall that stands on the street and can be seen with wall(). Then
 *   texture(): the distance to the nearest such wall as an R8 texture, (d + 2) / 8 with d < 0 inside a house (for the ground shader);
 *   open(x, z, nx, nz, y): how much sky a wall sees from (x, y, z) looking along (nx, nz): 1 over open ground .. 0 in a narrow shaft.
 */
export function makeField(x0, z0, x1, z1) {
  const w = Math.ceil(x1 - x0), h = Math.ceil(z1 - z0), R = 6, xs = [];
  let top = new Float32Array(w * h), low = new Float32Array(w * h), near = new Float32Array(w * h).fill(R), solid = new Uint8Array(w * h), way = new Uint8Array(w * h);
  /** Cells whose centre lies inside the outline: the roof over them is at `y`, its eaves at `eaves`; with `ground` the house stands on the street there. */
  const fill = (X, Z, n, y, eaves, ground) => {
    let za = 1e9, zb = -1e9; for (let k = 0; k < n; k++) { if (Z[k] < za) za = Z[k]; if (Z[k] > zb) zb = Z[k]; }
    const j0 = Math.max(0, Math.ceil(za - z0 - 0.5)), j1 = Math.min(h - 1, Math.floor(zb - z0 - 0.5));
    for (let j = j0; j <= j1; j++) {
      const z = z0 + j + 0.5; xs.length = 0;
      for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, a = Z[k], b = Z[k2]; if ((a <= z) !== (b <= z)) xs.push(X[k] + (X[k2] - X[k]) * (z - a) / (b - a)); }
      xs.sort((p, q) => p - q);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const i0 = Math.max(0, Math.ceil(xs[s] - x0 - 0.5)), i1 = Math.min(w - 1, Math.floor(xs[s + 1] - x0 - 0.5));
        for (let i = i0; i <= i1; i++) { const c = j * w + i; if (y > top[c]) { top[c] = y; low[c] = eaves; } if (ground) solid[c] = 1; }
      }
    }
  };
  /** How high the houses hide a wall that stands from a to b and faces (nx, nz): the eaves of what is built against it, 0 for nothing. */
  const beside = (ax, az, bx, bz, nx, nz) => {
    let y = 0;
    for (let t = 0.2; t < 0.9; t += 0.15) for (let o = 0.7; o < 2.1; o += 0.65) { const i = Math.floor(ax + (bx - ax) * t + nx * o - x0), j = Math.floor(az + (bz - az) * t + nz * o - z0); if (i >= 0 && j >= 0 && i < w && j < h && low[j * w + i] > y) y = low[j * w + i]; }
    return y;
  };
  /** A wall from a to b; `pad` metres are added to every distance (a tree trunk darkens the ground less than a house does). */
  const wall = (ax, az, bx, bz, pad = 0) => {
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx) - x0 - R)), i1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) - x0 + R)), j0 = Math.max(0, Math.floor(Math.min(az, bz) - z0 - R)), j1 = Math.min(h - 1, Math.ceil(Math.max(az, bz) - z0 + R));
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + i + 0.5 - ax, pz = z0 + j + 0.5 - az; let t = (px * dx + pz * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - dx * t, ez = pz - dz * t, d = Math.sqrt(ex * ex + ez * ez) + pad, c = j * w + i; if (d < near[c]) near[c] = d;
    }
  };
  /** Anything else that stands on the ground. sd(dx, dz): distance from its outline, negative inside; rad: its reach from (cx, cz). */
  const shape = (cx, cz, rad, y, sd) => {
    const i0 = Math.max(0, Math.floor(cx - rad - R - x0)), i1 = Math.min(w - 1, Math.ceil(cx + rad + R - x0)), j0 = Math.max(0, Math.floor(cz - rad - R - z0)), j1 = Math.min(h - 1, Math.ceil(cz + rad + R - z0));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = sd(x0 + i + 0.5 - cx, z0 + j + 0.5 - cz), c = j * w + i, a = Math.abs(d);
      if (d <= 0) { solid[c] = 1; if (y > top[c]) top[c] = y; }
      if (a < near[c]) near[c] = a;
    }
  };
  const STEP = [1.5, 3, 5, 7.5, 10.5, 14, 18, 23, 29, 36], DC = [1, 0.819, 0.819], DS = [0, 0.574, -0.574], DW = [0.5, 0.25, 0.25];
  // a wall facing a row of houses sees the sky above their roofs only: 1 - sin of the angle up to the roof line, for three directions
  const open = (x, z, nx, nz, y) => {
    let sum = 0;
    for (let a = 0; a < 3; a++) {
      const dx = nx * DC[a] - nz * DS[a], dz = nz * DC[a] + nx * DS[a]; let tan = 0;
      for (let s = 0; s < STEP.length; s++) {
        const i = Math.floor(x + dx * STEP[s] - x0), j = Math.floor(z + dz * STEP[s] - z0); if (i < 0 || j < 0 || i >= w || j >= h) break;
        const t = (top[j * w + i] - y) / STEP[s]; if (t > tan) tan = t;
      }
      sum += DW[a] * (1 - tan / Math.sqrt(1 + tan * tan));
    }
    return sum;
  };
  /** A piece of street from a to b, `hw` metres to each side of its middle. */
  const street = (ax, az, bx, bz, hw) => {
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx) - hw - x0)), i1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + hw - x0)), j0 = Math.max(0, Math.floor(Math.min(az, bz) - hw - z0)), j1 = Math.min(h - 1, Math.ceil(Math.max(az, bz) + hw - z0));
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9, r2 = hw * hw;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + i + 0.5 - ax, pz = z0 + j + 0.5 - az; let t = (px * dx + pz * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - dx * t, ez = pz - dz * t; if (ex * ex + ez * ez <= r2) way[j * w + i] = 1;
    }
  };
  /** Does a wall at (x, z) that looks along (nx, nz) look onto a street? The first house in the way ends the search. */
  const onStreet = (x, z, nx, nz, reach = 70) => {
    for (let s = 1.3; s < reach; s += 0.95) {
      const i = Math.floor(x + nx * s - x0), j = Math.floor(z + nz * s - z0); if (i < 0 || j < 0 || i >= w || j >= h) return false;
      const c = j * w + i; if (solid[c]) return false; if (way[c]) return true;
    }
    return false;
  };
  /** Does the point lie in a street with houses on both sides, seen across its direction (tx, tz)? */
  const between = (x, z, tx, tz, reach = 10) => {
    for (const sg of [-1, 1]) {
      let hit = false; for (let s = 1; s <= reach && !hit; s += 0.9) { const i = Math.floor(x - tz * sg * s - x0), j = Math.floor(z + tx * sg * s - z0); hit = i >= 0 && j >= 0 && i < w && j < h && solid[j * w + i] === 1; }
      if (!hit) return false;
    }
    return true;
  };
  const texture = () => {
    const d8 = new Uint8Array(w * h);
    for (let c = 0; c < w * h; c++) { const v = ((solid[c] ? -near[c] : near[c]) + 2) / 8 * 255; d8[c] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5; }
    const tex = new THREE.DataTexture(d8, w, h, THREE.RedFormat, THREE.UnsignedByteType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
    return tex;
  };
  /** Lets go of the maps; what is left is the texture made from them. */
  const free = () => { top = low = near = solid = way = null; };
  return { fill, beside, free, wall, shape, street, onStreet, between, open, texture, box: new THREE.Vector4(x0, z0, 1 / w, 1 / h), w, h };
}

// one pass of Sutherland-Hodgman against an axis-aligned line; a cut point gets the exact line value on that axis
function clip(P, ax, v, sign) {
  const out = [], n = P.length / 2;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n, a = P[k * 2 + ax], b = P[k2 * 2 + ax], ia = sign * (a - v) >= 0, ib = sign * (b - v) >= 0;
    if (ia) out.push(P[k * 2], P[k * 2 + 1]);
    if (ia !== ib) { const t = (v - a) / (b - a), x = P[k * 2] + (P[k2 * 2] - P[k * 2]) * t, z = P[k * 2 + 1] + (P[k2 * 2 + 1] - P[k * 2 + 1]) * t; out.push(ax ? x : v, ax ? v : z); }
  }
  return out;
}
function clipCell(P, x, z, s) {
  P = clip(P, 0, x, 1); if (P.length < 6) return P; P = clip(P, 0, x + s, -1); if (P.length < 6) return P;
  P = clip(P, 1, z, 1); if (P.length < 6) return P; return clip(P, 1, z + s, -1);
}

/**
 * Deck (top and underside) from the bridge triangles. They are cut along a grid: coarse where the ground is level,
 * fine where it slopes. A level cell next to a sloped one shares a straight, level border with it, so nothing gapes.
 * The result comes in square pieces of `chunk` metres so that far or unseen ones can be skipped.
 * @returns [{ top: BufferGeometry, bottom: BufferGeometry | null, tris }]
 */
export function bridgeDeck(tri, hs, y0, fine = 2, per = 3, chunk = 128) {
  const coarse = fine * per, parts = new Map();
  const partOf = (x, z) => { const key = Math.floor(x / chunk) + ',' + Math.floor(z / chunk); let c = parts.get(key); if (!c) { c = { pos: [], nor: [], uv: [], it: [], pb: [], ib: [], nb: 0 }; parts.set(key, c); } return c; };
  const area2 = P => { let a = 0; const n = P.length / 2; for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; a += P[k * 2] * P[k2 * 2 + 1] - P[k2 * 2] * P[k * 2 + 1]; } return a; };
  const fan = (out, base, n, flip) => { for (let k = 1; k < n - 1; k++) { if (flip) out.push(base, base + k + 1, base + k); else out.push(base, base + k, base + k + 1); } };
  const emitTop = P => {
    const n = P.length / 2, a = n < 3 ? 0 : area2(P); if (Math.abs(a) < 2e-4) return;
    const c = partOf(P[0], P[1]), base = c.pos.length / 3;
    for (let k = 0; k < n; k++) {
      const x = P[k * 2], z = P[k * 2 + 1], e = 0.6, gx = (hs.at(x + e, z) - hs.at(x - e, z)) / (2 * e), gz = (hs.at(x, z + e) - hs.at(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
      c.pos.push(x, y0 + hs.at(x, z), z); c.nor.push(-gx / l, 1 / l, -gz / l); c.uv.push(x * 0.5, z * 0.5);
    }
    fan(c.it, base, n, a > 0);
  };
  const emitUnder = P => {
    const n = P.length / 2, a = n < 3 ? 0 : area2(P); if (Math.abs(a) < 2e-4) return;
    let wet = false; for (let k = 0; k < n && !wet; k++) wet = hs.dist(P[k * 2], P[k * 2 + 1]) > 0.3; if (!wet) return;
    const c = partOf(P[0], P[1]), base = c.nb; c.nb += n;
    for (let k = 0; k < n; k++) c.pb.push(P[k * 2], hs.under(P[k * 2], P[k * 2 + 1]), P[k * 2 + 1]);
    fan(c.ib, base, n, a < 0);
  };
  const v = tri.v, ix = tri.i;
  for (let k = 0; k < ix.length; k += 3) {
    const T = [v[ix[k] * 2] * Q, v[ix[k] * 2 + 1] * Q, v[ix[k + 1] * 2] * Q, v[ix[k + 1] * 2 + 1] * Q, v[ix[k + 2] * 2] * Q, v[ix[k + 2] * 2 + 1] * Q];
    const g0 = Math.floor(Math.min(T[0], T[2], T[4]) / coarse), g1 = Math.floor(Math.max(T[0], T[2], T[4]) / coarse), h0 = Math.floor(Math.min(T[1], T[3], T[5]) / coarse), h1 = Math.floor(Math.max(T[1], T[3], T[5]) / coarse);
    for (let gz = h0; gz <= h1; gz++) for (let gx = g0; gx <= g1; gx++) {
      const P = clipCell(T, gx * coarse, gz * coarse, coarse); if (P.length < 6) continue;
      if (hs.level(gx * coarse, gz * coarse, coarse)) { emitTop(P); emitUnder(P); continue; }
      for (let b = 0; b < per; b++) for (let a = 0; a < per; a++) emitTop(clipCell(P, gx * coarse + a * fine, gz * coarse + b * fine, fine));
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) emitUnder(clipCell(P, gx * coarse + a * coarse / 2, gz * coarse + b * coarse / 2, coarse / 2));
    }
  }
  const out = [];
  for (const c of parts.values()) {
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.pos), 3)); top.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(c.nor), 3)); top.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c.uv), 2));
    top.setIndex(new THREE.BufferAttribute(new Uint32Array(c.it), 1)); top.computeBoundingSphere();
    let bottom = null;
    if (c.ib.length) {
      bottom = new THREE.BufferGeometry(); const nb = new Float32Array(c.pb.length); for (let k = 1; k < nb.length; k += 3) nb[k] = -1;
      bottom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.pb), 3)); bottom.setAttribute('normal', new THREE.BufferAttribute(nb, 3));
      bottom.setIndex(new THREE.BufferAttribute(new Uint32Array(c.ib), 1)); bottom.computeBoundingSphere();
    }
    out.push({ top, bottom, tris: (c.it.length + c.ib.length) / 3 });
  }
  return out;
}

/**
 * Side walls of the decks: from the underside up to the walking surface, cut into short pieces along each outer edge.
 * @param face  (corners, uvs, outwardNormal) => void
 * @returns bulbs: flat [x, y, z, ...] points along the arches, for the night lights
 */
export function bridgeSides(edges, hs, y0, face) {
  const bulbs = [];
  for (const [ax, az, bx, bz, cx, cz] of edges) {
    const len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue;
    let nx = (bz - az) / len, nz = -(bx - ax) / len; if (nx * (cx - ax) + nz * (cz - az) > 0) { nx = -nx; nz = -nz; }
    const n = Math.max(1, Math.ceil(len / 1.25));
    for (let s = 0; s < n; s++) {
      const t0 = s / n, t1 = (s + 1) / n, px = ax + (bx - ax) * t0, pz = az + (bz - az) * t0, qx = ax + (bx - ax) * t1, qz = az + (bz - az) * t1;
      // judge by a point just outside the edge: an edge that lies along the shore needs no wall
      const mx = (px + qx) / 2 + nx * 0.7, mz = (pz + qz) / 2 + nz * 0.7; if (hs.dist(mx, mz) < 0.5) continue;
      const tp = y0 + hs.at(px, pz), tq = y0 + hs.at(qx, qz), up = Math.min(tp - 0.3, hs.under(px, pz)), uq = Math.min(tq - 0.3, hs.under(qx, qz)), u0 = len * t0 / 2, u1 = len * t1 / 2;
      face([[px, up, pz], [qx, uq, qz], [qx, tq, qz], [px, tp, pz]], [[u0, 0.985 - (tp - up) / 3.2], [u1, 0.985 - (tq - uq) / 3.2], [u1, 0.985], [u0, 0.985]], [nx, 0, nz]);
      if (hs.dist((px + qx) / 2, (pz + qz) / 2) > 1.6) bulbs.push((px + qx) / 2 + nx * 0.07, (up + uq) / 2 + 0.09, (pz + qz) / 2 + nz * 0.07);
    }
  }
  return bulbs;
}

/**
 * Small glows (bridge bulbs, lanterns) and their streaks on the water. `list` is flat: x, y, z, size (m), r, g, b.
 * The streak of a light is drawn where a flat mirror at the water level would show it, so it moves correctly as the
 * viewer walks; whatever falls on land sits below the street and is hidden by it.
 */
export function makeNightLights(list, U, waterY) {
  const n = list.length / 7, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
  for (let k = 0; k < n; k++) { pos.set([list[k * 7], list[k * 7 + 1], list[k * 7 + 2]], k * 3); size[k] = list[k * 7 + 3]; col.set([list[k * 7 + 4], list[k * 7 + 5], list[k * 7 + 6]], k * 3); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const uni = { uNight: U.uNight, uT: U.uT, uHalfH: { value: 400 }, uWy: { value: waterY } };
  const head = 'uniform float uHalfH; uniform float uWy; attribute vec3 aCol; attribute float aSize; varying vec3 vCol; varying float vPh; varying float vFade;\n';
  const mk = (vs, fs) => new THREE.ShaderMaterial({ uniforms: uni, vertexShader: head + vs, fragmentShader: 'uniform float uNight; uniform float uT; varying vec3 vCol; varying float vPh; varying float vFade;\n' + fs, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const glow = mk(`void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * mv;
  gl_PointSize = min( 96.0, aSize * projectionMatrix[1][1] * uHalfH / max( 0.1, -mv.z ) ); vCol = aCol; vPh = position.x + position.z; vFade = exp( mv.z * 0.004 ); }`,
  `void main() { vec2 c = gl_PointCoord - 0.5; float r2 = dot( c, c ); float a = exp( -r2 * 34.0 ) * 0.55 + exp( -r2 * 300.0 ); gl_FragColor = vec4( vCol * vFade, a * uNight ); }`);
  const streak = mk(`void main() {
  float hp = max( 0.0, position.y - uWy ), he = max( 0.05, cameraPosition.y - uWy ), t = he / ( he + hp );
  vec3 x = vec3( mix( cameraPosition.x, position.x, t ), uWy + 0.03, mix( cameraPosition.z, position.z, t ) );
  vec4 mv = viewMatrix * vec4( x, 1.0 ); gl_Position = projectionMatrix * mv;
  gl_PointSize = min( 160.0, ( 1.6 + aSize * 2.2 ) * projectionMatrix[1][1] * uHalfH / max( 0.1, -mv.z ) ); vCol = aCol; vPh = position.x * 1.7 + position.z; vFade = exp( mv.z * 0.006 ) * min( 1.0, aSize * 1.4 ); }`,
  `void main() { vec2 c = gl_PointCoord - 0.5; float a = exp( -c.x * c.x * 420.0 ) * exp( -c.y * c.y * 11.0 ) * ( 0.55 + 0.45 * sin( c.y * 52.0 + uT * 3.1 + vPh ) ); gl_FragColor = vec4( vCol * vFade, a * uNight * 0.75 ); }`);
  const v2 = new THREE.Vector2();
  const lights = new THREE.Points(geo, glow), mirror = new THREE.Points(geo, streak);
  for (const p of [lights, mirror]) { p.frustumCulled = false; p.matrixAutoUpdate = false; p.visible = false; p.renderOrder = 6; }
  lights.onBeforeRender = r => { uni.uHalfH.value = r.getDrawingBufferSize(v2).y / 2; };
  return { lights, mirror, count: n, setNight(f) { lights.visible = mirror.visible = f > 0.02; }, dispose() { geo.dispose(); glow.dispose(); streak.dispose(); } };
}
