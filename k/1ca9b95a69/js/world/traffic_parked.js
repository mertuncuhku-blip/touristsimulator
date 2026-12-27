// What stands at the kerb: parked cars, rows of scooters and of bicycles, and the cars on the quays. No drawing in here.
//
//   parkVehicles({ data, net, hs, router, nav, specs, paint, city, seed, quay, front }) -> P
//     net      the lane network (js/world/traffic_net.js): it keeps a strip of 2.05 m free at the kerbs where there is room (e.pr, e.pl)
//     specs    sizes by kind (js/gfx/cars.js)          paint  (kind, 0..1) -> colour        quay  [{ x, z, rot }] places on the quays (city_props.js)
//     front    (x, z, nx, nz) -> metres to the next house front that way
//   P: { n, kind, x, z, mat (16 numbers each), mats [views], col, hxz (unit nose), half (half length, half width), id (0..1), hr, hl (house fronts), cells, ... }
//
// They stand where the ground under them is free, where a walker gets past on both sides, and never on or right behind a crossing, before a stop, a
// door, a place where the player arrives, or where cars drive. Their cells of the walk mask are closed.
import * as THREE from '../three.js';
import { rng, clamp } from '../core/util.js';
import { boxesMeet } from './traffic_net.js';

const Q = 0.1, STRIP = 2.05, SCOOTER = 7, BICYCLE = 8;
const PICK = [[0, 34], [1, 22], [2, 14], [3, 20], [4, 10]];
// how full the kerbs are, and which share of the stretches are rows of scooters or bicycles
const FULL = { par: 0.84, bru: 0.8, ber: 0.78, ams: 0.72, cph: 0.66 }, TWO = { par: [0.2, 0.08], bru: [0.05, 0.07], ber: [0.06, 0.14], ams: [0.08, 0.3], cph: [0.05, 0.32] };

export function parkVehicles({ data, net, hs, router, nav, specs, paint, city, seed, quay, front }) {
  const R = rng(seed), out = [], KG = 16, keep = new Map(), key = (i, j) => (i + 4096) * 8192 + j + 4096;
  const put = (x, z, r) => { const k = key(Math.floor(x / KG), Math.floor(z / KG)); let a = keep.get(k); if (!a) keep.set(k, a = []); a.push(x, z, r); };
  const flat = (list, r) => { if (list) for (let k = 0; k + 1 < list.length; k += 2) put(list[k] * Q, list[k + 1] * Q, r); };
  const along = (p, f, step, r) => { for (let k = 0; k + 3 < p.length; k += 2) { const ax = p[k] * f, az = p[k + 1] * f, dx = p[k + 2] * f - ax, dz = p[k + 3] * f - az, l = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(l / step)); for (let i = 0; i <= n; i++) put(ax + dx * i / n, az + dz * i / n, r); } };
  const clearOf = (x, z, hx, hz, hl, hw, edge) => {
    const cx = Math.floor(x / KG), cz = Math.floor(z / KG);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
      const a = keep.get(key(i, j)); if (!a) continue;
      for (let q = 0; q < a.length; q += 3) {
        let r = a[q + 2]; if (r < 0) { if (-1 - r === edge) continue; r = 1.12; }
        const dx = a[q] - x, dz = a[q + 1] - z, u = Math.max(0, Math.abs(dx * hx + dz * hz) - hl), v = Math.max(0, Math.abs(dz * hx - dx * hz) - hw);
        if (u * u + v * v < r * r) return false;
      }
    }
    return true;
  };
  for (const r of data.roads) if (r[0] > 4) along(r.slice(4), Q, 1.5, 1.5);                       // footpaths, cycle paths, steps
  for (const p of net.posts) p.free = clearOf(p.x, p.z, 1, 0, 0.05, 0.05, -9);                    // (nobody's way leads through this signal post: it may stand in the walk mask)
  for (const s of data.stops || []) put(s.x * Q, s.z * Q, 9);
  for (const p of data.places || []) put(p.x * Q, p.z * Q, 2.6);
  for (const p of data.names || []) if (p.sx !== undefined) put(p.sx * Q, p.sz * Q, 5);
  for (const k in data.spawns || {}) put(data.spawns[k].x, data.spawns[k].z, 7);
  flat(data.trees, 0.75); flat(data.lamps, 0.6); flat(data.benches, 1.4); flat(data.bikes, 2.2); flat(data.signals, 6);
  for (const l of data.rail || []) along(l, Q, 2, 2.0);
  for (const z of net.zebras || []) along([z.ax, z.az, z.bx, z.bz], 1, 1.5, 6.5);                  // 5 m clear before a crossing
  for (const p of net.posts) put(p.x, p.z, 1.5);
  // where cars drive; a lane does not count against the strip beside it (the network has seen to that)
  for (const s of net.segs) { if (s.dead || s.ring) continue; const r = s.conn ? (s.noBus ? 1.1 : 1.35) : -1 - (s.edge ?? 0); for (let k = 0; k <= s.n; k++) put(s.X[k], s.Z[k], r); }
  // in a bend the tail of a vehicle cuts the corner and its nose swings out, further than the strip a lane keeps free: the bodies of a van (and of a bus where one may
  // come) on their way through every bend, [x, z, nose x, nose z, half length, half width] each
  const swept = new Map(), SG = 12;
  const sweep = (X, Z, n, S) => {
    const D = [0]; for (let k = 1; k < n; k++) D.push(D[k - 1] + Math.hypot(X[k] - X[k - 1], Z[k] - Z[k - 1]));
    const at = [0, 0, 0], T = D[n - 1], hl = S.len / 2, hw = S.wid / 2, point = (d, w) => { let k = at[w]; while (k < n - 2 && D[k + 1] < d) k++; at[w] = k; const f = (d - D[k]) / (D[k + 1] - D[k] || 1); return [X[k] + (X[k + 1] - X[k]) * f, Z[k] + (Z[k + 1] - Z[k]) * f]; };
    for (let d = -S.zr + 0.01; d < T - S.zf; d += 1.2) {
      const a = point(d + S.zr, 0), m = point(d, 1), b = point(d + S.zf, 2); let hx = b[0] - a[0], hz = b[1] - a[1]; const l = Math.hypot(hx, hz) || 1; hx /= l; hz /= l;
      if (Math.abs((m[0] - a[0]) * hz - (m[1] - a[1]) * hx) < 0.03) continue;                       // straight on
      const x = a[0] - hx * S.zr, z = a[1] - hz * S.zr, k = key(Math.floor(x / SG), Math.floor(z / SG)); let g = swept.get(k); if (!g) swept.set(k, g = []); g.push(x, z, hx, hz, hl, hw);
    }
  };
  {
    const van = specs[4], bus = specs[6], X = new Float32Array(4096), Z = new Float32Array(4096), kerbs = s => net.edges[s.edge] && (net.edges[s.edge].pr || net.edges[s.edge].pl);
    for (const s of net.segs) {
      if (s.dead || s.conn || s.ring) continue; if (kerbs(s)) { sweep(s.X, s.Z, s.n + 1, van); if (!s.noBus && s.cls < 3 && s.w >= 9) sweep(s.X, s.Z, s.n + 1, bus); }
      for (const c of s.outs) {
        const C = net.segs[c], T = net.segs[C.target]; if (C.dead || !T || !(kerbs(s) || kerbs(T))) continue; let n = 0;
        for (let k = Math.max(0, s.n - Math.ceil(16 / s.ds)); k < s.n; k++) { X[n] = s.X[k]; Z[n++] = s.Z[k]; }
        for (let k = 0; k < C.n; k++) { X[n] = C.X[k]; Z[n++] = C.Z[k]; }
        for (let k = 0; k <= Math.min(T.n, Math.ceil(16 / T.ds)); k++) { X[n] = T.X[k]; Z[n++] = T.Z[k]; }
        sweep(X, Z, n, van); if (!C.noBus) sweep(X, Z, n, bus);
      }
    }
  }
  const inSweep = (x, z, hx, hz, hl, hw) => {
    const i0 = Math.floor(x / SG), j0 = Math.floor(z / SG);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) { const g = swept.get(key(i, j)); if (g) for (let q = 0; q < g.length; q += 6) if (boxesMeet(x, z, hx, hz, hl, hw, g[q], g[q + 1], g[q + 2], g[q + 3], g[q + 4] + 0.1, g[q + 5] + 0.22)) return true; }
    return false;
  };
  const inMask = (x, z) => x > nav.ox + 2 && z > nav.oz + 2 && x < nav.ox + nav.w * nav.cell - 2 && z < nav.oz + nav.h * nav.cell - 2;
  const _col = new THREE.Color(), sloped = hs.sloped || (() => false);
  const shut = (x, z, hx, hz, hl, hw) => {
    for (let p = -hl; p <= hl; p += 0.25) for (let q = -hw; q <= hw; q += 0.25) {
      const i = Math.floor((x + hx * p - hz * q - nav.ox) / nav.cell), j = Math.floor((z + hz * p + hx * q - nav.oz) / nav.cell);
      if (i >= 0 && j >= 0 && i < nav.w && j < nav.h) nav.data[j * nav.w + i] = 5;
    }
  };
  /** Put a vehicle of kind k at (x, z), nose along (hx, hz), if it may stand there. (ox, oz): the way to the kerb: somebody on foot gets past on that side and on the other. */
  const stand = (k, x, z, hx, hz, ox, oz, edge) => {
    const S = specs[k], hl = S.len / 2, hw = S.wid / 2;
    if (!inMask(x, z) || sloped(x, z) || (hs.dist && hs.dist(x, z) > 0)) return false;
    const y = hs.at(x, z), yf = hs.at(x + hx * S.zf, z + hz * S.zf), yr = hs.at(x + hx * S.zr, z + hz * S.zr);
    if (Math.abs(yf - yr) > 0.2 || Math.abs(y - (yf + yr) / 2) > 0.05) return false;
    const n = S.two ? 2 : 5, m = S.two ? 1 : 2;
    for (let p = -n; p <= n; p++) for (let q = -m; q <= m; q++) { const px = x + hx * p * hl / n - hz * q * hw / m, pz = z + hz * p * hl / n + hx * q * hw / m; if (!router.walkable(px, pz)) return false; if ((p === n || p === -n) && Math.abs(hs.at(px, pz) - y) > 0.09) return false; }
    const reach = Math.abs(hx * ox + hz * oz) * hl + Math.abs(hz * ox - hx * oz) * hw, side = Math.abs(hx * ox + hz * oz) < 0.5 ? hl * 0.8 : hw;
    for (let p = -1; p <= 1; p += S.two ? 2 : 1) { const ax = x - oz * p * side, az = z + ox * p * side; if (!router.fitAt(ax + ox * (reach + 0.85), az + oz * (reach + 0.85)) || !router.fitAt(ax - ox * (reach + 0.95), az - oz * (reach + 0.95))) return false; }
    if (!clearOf(x, z, hx, hz, hl + 0.15, hw, edge) || inSweep(x, z, hx, hz, hl, hw)) return false;
    _col.setHex(paint(k, R()));
    out.push({ x, y: (yf + yr) / 2, z, hx, hz, slope: (yf - yr) / S.wb, kind: k, r: _col.r, g: _col.g, b: _col.b, id: 0.02 + R() * 0.96 });
    return true;
  };

  // ---- the kerbs of the streets: from lane s, `side` +1 at the kerb on its right, -1 (one-way streets) at the one on its left
  const full = FULL[city] ?? 0.7, [pScooter, pBike] = TWO[city] || [0.05, 0.1], tot = PICK.reduce((a, b) => a + b[1], 0);
  const row = (e, s, side) => {
    if (R() < 0.06) return;                                                                     // a side of the street where nobody parks
    const inner = side > 0 ? s.kerb : s.far, dense = full * (0.75 + R() * 0.4), end = (s.stopS < s.L - 0.5 ? s.stopS - 5 : s.L - 5); let d = Math.max(4.5, s.keep || 0) + R() * 2.5;
    const at = (dd, off) => { const f = clamp(dd / s.ds, 0, s.n - 0.001), i = f | 0, t = f - i, tx = s.TX[i] + (s.TX[i + 1] - s.TX[i]) * t, tz = s.TZ[i] + (s.TZ[i + 1] - s.TZ[i]) * t, l = Math.hypot(tx, tz) || 1, ox = -tz / l * side, oz = tx / l * side; return [s.X[i] + (s.X[i + 1] - s.X[i]) * t + ox * off, s.Z[i] + (s.Z[i + 1] - s.Z[i]) * t + oz * off, tx / l, tz / l, ox, oz]; };
    while (d < end - 4) {
      const u = R();
      if (u > dense) { d += 3 + R() * 9; continue; }                                             // nobody here: a gate, a gap, a loading place
      const v = R(), k0 = v < pScooter ? SCOOTER : v < pScooter + pBike ? BICYCLE : 0;
      if (k0) {
        // a row of two-wheelers across the strip, all leaning into the same angle
        const S = specs[k0], count = k0 === SCOOTER ? 3 + (R() * 6 | 0) : 5 + (R() * 9 | 0), gap = S.wid + (k0 === SCOOTER ? 0.24 : 0.06), turn = (R() - 0.5) * 0.7, flip = R() < 0.6 ? 1 : -1, c = Math.cos(turn), q = Math.sin(turn);
        for (let n = 0; n < count && d < end; n++) {
          const [x, z, tx, tz, ox, oz] = at(d + gap / 2, inner + STRIP - S.len / 2 * c - 0.12 - R() * 0.12), j = (R() - 0.5) * 0.1, f = R() < 0.1 ? -flip : flip, nx = (ox * (c - q * j) + tx * (q + c * j)) * f, nz = (oz * (c - q * j) + tz * (q + c * j)) * f, l = Math.hypot(nx, nz);
          if (R() > 0.12) stand(k0, x, z, nx / l, nz / l, ox, oz, e.id);
          d += gap / Math.max(0.8, c) + R() * 0.12;
        }
        d += 0.9 + R(); continue;
      }
      // a few cars one behind the other
      for (let run = 1 + (R() * 7 | 0); run > 0 && d < end - 4; run--) {
        let w = R() * tot, k = 0; for (const [kk, p] of PICK) { if (w < p) { k = kk; break; } w -= p; }
        const S = specs[k], [x, z, tx, tz, ox, oz] = at(d + S.len / 2, inner + STRIP - S.wid / 2 - 0.06 - R() * 0.14), j = (R() - 0.5) * 0.045, l = Math.hypot(1, j);
        if (d + S.len > end) break;
        if (!stand(k, x, z, (tx - tz * j) / l, (tz + tx * j) / l, ox, oz, e.id)) { d += 1.5; if (R() < 0.3) break; continue; }
        d += S.len + 0.55 + R() * 0.75;
      }
      d += 0.6 + R();
    }
  };
  for (const e of net.edges) {
    if (e.inner || !e.lanes || !e.lanes.length || (!e.pr && !e.pl)) continue;
    const L = e.lanes.filter(s => !s.dead); if (!L.length) continue;
    for (const dir of [0, 1]) {
      const lanes = L.filter(s => s.dir === dir); if (!lanes.length) continue; lanes.sort((a, b) => a.idx - b.idx);
      if (lanes[0].idx === 0 && (dir ? e.pl : e.pr)) row(e, lanes[0], 1);
      const last = lanes[lanes.length - 1]; if (e.one && last.idx === last.lanes - 1 && e.pl) row(e, last, -1);
    }
  }
  // ---- along the quays, nose either way
  for (const q of quay || []) {
    let w = R() * tot, k = 0; for (const [kk, p] of PICK) { if (w < p) { k = kk; break; } w -= p; } if (k === 4) k = 0;
    const s = Math.sin(q.rot), c = Math.cos(q.rot), ax = -c, az = s;
    if (!stand(k, q.x, q.z, s, c, ax, az, -1) && k) stand(0, q.x, q.z, s, c, ax, az, -1);
  }
  // no two of them in each other's way
  {
    const g = new Map(), ok = [];
    for (const c of out) {
      const hl = specs[c.kind].len / 2, hw = specs[c.kind].wid / 2, gi = Math.floor(c.x / 8), gj = Math.floor(c.z / 8); let free = true;
      for (let i = gi - 1; i <= gi + 1 && free; i++) for (let j = gj - 1; j <= gj + 1 && free; j++) for (const o of g.get(key(i, j)) || []) { if (boxesMeet(c.x, c.z, c.hx, c.hz, hl + 0.04, hw + 0.02, o.x, o.z, o.hx, o.hz, specs[o.kind].len / 2, specs[o.kind].wid / 2)) { free = false; break; } }
      if (!free) continue;
      const k = key(gi, gj); let a = g.get(k); if (!a) g.set(k, a = []); a.push(c); ok.push(c);
    }
    out.length = 0; for (const c of ok) out.push(c);
  }
  // ---- typed arrays; the vehicles sorted into squares
  const n = out.length, CELL = 64, HX = data.size[0] / 2 + data.margin, HZ = data.size[1] / 2 + data.margin, gw = Math.ceil(2 * HX / CELL), gh = Math.ceil(2 * HZ / CELL);
  const P = { n, CELL, HX, HZ, gw, gh, kind: new Uint8Array(n), x: new Float32Array(n), z: new Float32Array(n), col: new Float32Array(n * 3), mat: new Float32Array(n * 16), mats: [], cells: [], hxz: new Float32Array(n * 2), half: new Float32Array(n * 2), id: new Float32Array(n), hr: new Float32Array(n), hl: new Float32Array(n), byKind: new Array(9).fill(0) };
  const lists = Array.from({ length: gw * gh }, () => []);
  out.forEach((c, i) => {
    const S = specs[c.kind]; shut(c.x, c.z, c.hx, c.hz, S.len / 2, S.wid / 2); P.byKind[c.kind]++;
    P.kind[i] = c.kind; P.x[i] = c.x; P.z[i] = c.z; P.col.set([c.r, c.g, c.b], i * 3); P.hxz[i * 2] = c.hx; P.hxz[i * 2 + 1] = c.hz; P.half[i * 2] = S.len / 2; P.half[i * 2 + 1] = S.wid / 2; P.id[i] = c.id;
    P.hr[i] = front(c.x, c.z, -c.hz, c.hx); P.hl[i] = front(c.x, c.z, c.hz, -c.hx);
    // columns: left, up, forward, place; a two-wheeler leans on its stand
    const l = Math.hypot(1, c.slope), fx = c.hx / l, fy = c.slope / l, fz = c.hz / l, lx = c.hz, lz = -c.hx, ux = fy * lz, uy = fz * lx - fx * lz, uz = -fy * lx, t = S.two ? 0.13 : 0, ct = Math.cos(t), st = Math.sin(t);
    const m = P.mat.subarray(i * 16, i * 16 + 16); m.set([lx * ct - ux * st, -uy * st, lz * ct - uz * st, 0, ux * ct + lx * st, uy * ct, uz * ct + lz * st, 0, fx, fy, fz, 0, c.x, c.y, c.z, 1]); P.mats.push(m);
    lists[clamp(Math.floor((c.z + HZ) / CELL), 0, gh - 1) * gw + clamp(Math.floor((c.x + HX) / CELL), 0, gw - 1)].push(i);
  });
  P.cells = lists.map(a => Int16Array.from(a));
  return P;
}
