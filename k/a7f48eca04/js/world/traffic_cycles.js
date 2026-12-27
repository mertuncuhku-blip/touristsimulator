// Bicycles on the cycle tracks (road class 7 of the map). Where a track ends, riders go on along the street until nobody sees them any more. They keep to the
// right, go the way the cars go in the lane beside the track, follow each other, slow down for bends and brake for the player, for people on foot, for cars and for trams; before a car lane or a tram track they wait for
// whatever is about to pass. A rider steers towards a point of the track a little ahead of him, so he rounds a corner the way a bicycle does. No drawing in here.
//
//   makeCycles({ data, net, hs, sim, trams, router, nav, seed, cap, hidden, free }) -> null (no cycle track, or none wanted) | C
//     free(i, player, hidden): may rider i set out now (his figure is not in use where the player sees it)?
//     C.step(dt, player, W, share)   W: the people of js/world/traffic_people.js; share: 0..1 how many of them are out
//     C.add(W)                       puts the riders into that list, so that the drivers see them and brake for them
//     C.depth(x, z)                  how deep a place lies inside a bicycle (> 0: inside; the player is 0.3 m wide)
//     per rider (typed arrays): alive, px, py, pz, fx, fy, fz (nose), v, spin, steer (+ left), lean (+ right), tint      C.st: counters
import { rng } from '../core/util.js';

const Q = 0.1, R_MIN = 1.7, NOSE = 0.93, FAR = 145, KEEP = 170, MAXE = 900;
const LIKE = [0.3, 0.4, 0.6, 0.7, 0.5, 0.3, 0.3, 4];      // how much a rider likes each class of road

export function makeCycles(o) {
  const { data, net, hs, sim, router, nav, hidden } = o, CAP = o.cap | 0, T = o.trams || null, R = rng(o.seed || 5), abs = Math.abs, min = Math.min, max = Math.max, sqrt = Math.sqrt;
  const raw = data.roads.filter(r => r[0] === 7 && r.length >= 8); if (!CAP || !raw.length) return null;
  const inNav = (x, z) => nav && x > nav.ox && z > nav.oz && x < nav.ox + nav.w * nav.cell && z < nav.oz + nav.h * nav.cell;
  const open = (x, z) => !net.inHouse(x, z) && (!router || !inNav(x, z) || router.walkable(x, z));

  // ---- where cars drive: every lane sample on a grid
  const LC = 12, lanes = new Map(), cellOf = (x, z) => (Math.floor(x / LC) + 2048) * 4096 + Math.floor(z / LC) + 2048;
  for (const g of net.segs) if (!g.dead && !g.ring) for (let k = 0; k <= g.n; k++) { const c = cellOf(g.X[k], g.Z[k]); let a = lanes.get(c); if (!a) lanes.set(c, a = []); a.push(g, k); }
  const around = (x, z, fn) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const a = lanes.get(cellOf(x + i * LC, z + j * LC)); if (a) for (let q = 0; q < a.length; q += 2) fn(a[q], a[q + 1]); } };
  /** 1: cars drive here, 2: trams, 0: neither. */
  const crossed = (x, z) => {
    let f = 0; around(x, z, (g, k) => { if (f) return; const dx = x - g.X[k], dz = z - g.Z[k]; if (abs(dx * g.TX[k] + dz * g.TZ[k]) < g.ds / 2 + 0.3 && abs(dz * g.TX[k] - dx * g.TZ[k]) < 1.7) f = 1; });
    if (!f && net.tracks) net.tracks.near(x, z, j => { const K = net.tracks, dx = x - K.X[j], dz = z - K.Z[j]; if (abs(dx * K.TX[j] + dz * K.TZ[j]) < 1.4 && abs(dz * K.TX[j] - dx * K.TZ[j]) < 1.5) f = 2; });
    const G = net.ring; if (!f && G) { const r = Math.hypot(x - G.x, z - G.z); if (r > G.r0 && r < G.r1) f = 1; }
    return f;
  };

  // ---- the tracks: pieces between the places where they meet, a sample every metre
  const use = new Map(), num = (x, z) => x * 200003 + z, nodes = [], at = new Map(), E = [];
  for (const r of raw) for (let k = 4; k < r.length; k += 2) { const q = num(r[k], r[k + 1]); use.set(q, (use.get(q) || 0) + (k === 4 || k === r.length - 2 ? 2 : 1)); }
  const nodeAt = (x, z) => { const q = num(x, z); let n = at.get(q); if (n === undefined) { at.set(q, n = nodes.length); nodes.push({ x: x * Q, z: z * Q, e: [] }); } return n; };
  function addEdge(pts, w, a, b, link, cls = 7) {
    let L = 0; for (let k = 2; k < pts.length; k += 2) L += Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]); if (L < 0.4) return -1;
    const n = max(1, Math.round(L)), ds = L / n, f = () => new Float32Array(n + 1), e = { id: E.length, a, b, w, n, ds, L, X: f(), Z: f(), TX: f(), TZ: f(), offR: f(), offL: f(), flag: new Uint8Array(n + 1), both: [1, 1], link, cls, dead: false, mx: 0, mz: 0, rad: 0 };
    let k = 0, d0 = 0, l = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);
    for (let i = 0; i <= n; i++) { const d = i * ds; while (d > d0 + l && k + 4 < pts.length) { d0 += l; k += 2; l = Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]); } const t = l ? min(1, (d - d0) / l) : 0; e.X[i] = pts[k] + (pts[k + 2] - pts[k]) * t; e.Z[i] = pts[k + 1] + (pts[k + 3] - pts[k + 1]) * t; }
    for (let i = 0; i <= n; i++) { const p = max(0, i - 1), q = min(n, i + 1), dx = e.X[q] - e.X[p], dz = e.Z[q] - e.Z[p], m = Math.hypot(dx, dz) || 1; e.TX[i] = dx / m; e.TZ[i] = dz / m; }
    // the line to ride on in either direction: right of the middle, round whatever stands on the track (a lamp post, a parked car)
    const street = cls < 5, side = street ? max(0.5, w / 2 - 0.75) : min(0.85, max(0.35, w * 0.26)), tries = street ? [side, side - 0.4, side - 0.8, side - 1.2, side + 0.3, side - 1.6, side - 2.2] : [side, side - 0.3, side + 0.3, side - 0.6, side + 0.6, side - 0.9, side - 1.2];
    for (const [arr, s] of [[e.offR, 1], [e.offL, -1]]) {
      for (let i = 0; i <= n && !e.dead; i++) {
        let got = NaN; for (const t of tries) { const c = t * s, x = e.X[i] - e.TZ[i] * c, z = e.Z[i] + e.TX[i] * c, b = 0.32 * s; if (open(x, z) && open(x - e.TZ[i] * b, z + e.TX[i] * b) && open(x + e.TZ[i] * b, z - e.TX[i] * b)) { got = t; break; } }
        if (got !== got) e.dead = true; arr[i] = got;
      }
      for (let pass = 0; pass < 2; pass++) { let was = arr[0]; for (let i = 1; i < n; i++) { const now = arr[i]; arr[i] = (was + now * 2 + arr[i + 1]) / 4; was = now; } }
    }
    for (let i = 0; i <= n; i++) e.flag[i] = crossed(e.X[i], e.Z[i]);
    const m = n >> 1; e.mx = e.X[m]; e.mz = e.Z[m]; for (let i = 0; i <= n; i++) e.rad = max(e.rad, Math.hypot(e.X[i] - e.mx, e.Z[i] - e.mz));
    // which way people ride: as the cars do in the lane next to it (a wide path carries both ways)
    if (street) { const m = n >> 1; let f = 0, r = 0; around(e.X[m], e.Z[m], (g, k) => { if (g.conn) return; const dx = g.X[k] - e.X[m], dz = g.Z[k] - e.Z[m], c = g.TX[k] * e.TX[m] + g.TZ[k] * e.TZ[m]; if (dx * dx + dz * dz < 64) { if (c > 0.85) f++; else if (c < -0.85) r++; } }); if (f && !r) e.both = [1, 0.2]; else if (r && !f) e.both = [0.2, 1]; }      // (against a one-way street now and then)
    else if (!link && w < 3.4) {
      let vote = 0; for (let i = 0; i <= n; i += 4) { let bd = 81, dir = 0; around(e.X[i], e.Z[i], (g, k) => { if (g.conn || g.slow) return; const dx = g.X[k] - e.X[i], dz = g.Z[k] - e.Z[i], d = dx * dx + dz * dz, c = g.TX[k] * e.TX[i] + g.TZ[k] * e.TZ[i]; if (d < bd && abs(c) > 0.85) { bd = d; dir = c > 0 ? 1 : -1; } }); vote += dir; }
      if (abs(vote) > (n / 4) * 0.4) e.both = vote > 0 ? [1, 0.03] : [0.03, 1];
    }
    E.push(e); if (!e.dead) { nodes[a].e.push(e.id * 2); nodes[b].e.push(e.id * 2 + 1); } return e.id;      // a code is a piece and a direction: 2 * piece, + 1 from its end to its start
  }
  for (const r of raw) { let a = nodeAt(r[4], r[5]), pts = [r[4] * Q, r[5] * Q]; for (let k = 6; k < r.length; k += 2) { pts.push(r[k] * Q, r[k + 1] * Q); if (use.get(num(r[k], r[k + 1])) > 1) { const b = nodeAt(r[k], r[k + 1]); if (a !== b) addEdge(pts, r[1] * Q, a, b, false); a = b; pts = [r[k] * Q, r[k + 1] * Q]; } } }
  // the map breaks tracks off at junctions: where one ends and another begins a little farther on, riders cross over
  const out = c => { const e = E[c >> 1], k = c & 1 ? e.n : 0, s = c & 1 ? -1 : 1; return [e.TX[k] * s, e.TZ[k] * s]; }, joined = new Set();
  for (let n = 0; n < nodes.length; n++) {
    const N = nodes[n]; if (N.e.length !== 1) continue; const d0 = out(N.e[0]); let best = -1, bs = 1e9;
    for (let m = 0; m < nodes.length; m++) {
      const M = nodes[m]; if (m === n || !M.e.length || (N.e[0] >> 1) === (M.e[0] >> 1)) continue; const dx = M.x - N.x, dz = M.z - N.z, d = Math.hypot(dx, dz); if (d > 32 || d < 0.5) continue;
      const c = -(dx * d0[0] + dz * d0[1]) / d; if (c < 0.55) continue; let on = -1; for (const q of M.e) { const u = out(q); on = max(on, (u[0] * dx + u[1] * dz) / d); } if (on < 0.2) continue;
      const sc = d * (3 - c - on); if (sc < bs) { bs = sc; best = m; }
    }
    if (best < 0 || joined.has(n * 65536 + best) || joined.has(best * 65536 + n)) continue; joined.add(n * 65536 + best); addEdge([N.x, N.z, nodes[best].x, nodes[best].z], 2, n, best, true);
  }
  // the streets: their pieces are laid out only when a rider gets there
  const streets = new Map(), usedBy = new Map(), laid = new Set();
  data.roads.forEach((r, q) => { if (r[0] > 6 || r.length < 8) return; for (let k = 4; k < r.length; k += 2) { const c = num(r[k], r[k + 1]); usedBy.set(c, (usedBy.get(c) || 0) + (k === 4 || k === r.length - 2 ? 2 : 1)); let a = streets.get(c); if (!a) streets.set(c, a = []); a.push(q, k); } });
  function grow(node) {
    node.grown = true; if (E.length > MAXE) return; const key = num(Math.round(node.x / Q), Math.round(node.z / Q)), a = streets.get(key); if (!a) return;
    for (let q = 0; q < a.length; q += 2) {
      const r = data.roads[a[q]]; for (const step of [2, -2]) {
        const pts = [node.x, node.z]; let k = a[q + 1] + step, far = -1; for (; k >= 4 && k < r.length; k += step) { pts.push(r[k] * Q, r[k + 1] * Q); if (usedBy.get(num(r[k], r[k + 1])) > 1 || use.has(num(r[k], r[k + 1]))) { far = k; break; } } if (far < 0) continue;
        const id = a[q] * 4096 + min(a[q + 1], far); if (laid.has(id)) continue; laid.add(id); const m = nodeAt(r[far], r[far + 1]), n = at.get(key); if (m !== n) addEdge(pts, r[1] * Q, n, m, false, r[0]);
      }
    }
  }
  // a track that ends in front of a street without touching a corner of it
  for (let n = 0, all = nodes.length; n < all; n++) {
    const M = nodes[n]; if (M.e.length !== 1 || streets.has(num(Math.round(M.x / Q), Math.round(M.z / Q)))) continue; const d0 = out(M.e[0]); let bx = 0, bz = 0, bs = 1e9;
    data.roads.forEach(r => { if (r[0] > 6) return; for (let k = 4; k < r.length; k += 2) { const dx = r[k] * Q - M.x, dz = r[k + 1] * Q - M.z; if (abs(dx) > 16 || abs(dz) > 16) continue; const d = Math.hypot(dx, dz), c = -(dx * d0[0] + dz * d0[1]) / (d || 1), sc = d * (2.2 - c); if (d > 0.5 && d < 16 && c > 0.2 && sc < bs) { bs = sc; bx = r[k]; bz = r[k + 1]; } } });
    if (bs < 1e9) addEdge([M.x, M.z, bx * Q, bz * Q], 2, n, nodeAt(bx, bz), true);
  }
  const live = E.filter(e => !e.dead && !e.link), km = live.reduce((a, e) => a + e.L, 0) / 1000; if (km < 0.06) return null;

  // ---- the riders
  const F = () => new Float32Array(CAP), I = () => new Int16Array(CAP).fill(-1);
  const alive = new Uint8Array(CAP), code = I(), n1 = I(), n2 = I(), n3 = I(), s = F(), v = F(), px = F(), py = F(), pz = F(), hx = F(), hz = F(), fx = F(), fy = F(), fz = F(), spin = F(), steer = F(), lean = F(), tint = F(), top = F(), still = F(), dodge = F(), dodgeT = F(), waits = F(), why = new Uint8Array(CAP);
  const st = { n: 0, spawned: 0, gone: 0, turned: 0, back: 0, held: 0, km: +km.toFixed(2), ends: nodes.filter(n => n.e.length === 1).length, links: joined.size, closed: +(E.reduce((a, e) => a + (e.dead ? e.L : 0), 0) / 1000).toFixed(2) };
  const cum = new Float32Array(live.length), nearE = new Int16Array(live.length); let nearN = 0, total = 0, gx = 1e9, gz = 1e9, started = false;
  const N = new Float64Array(12), D = 0, X = 1, Z = 2, LASTX = 3, LASTZ = 4, PVX = 5, PVZ = 6, FLAG = 7; N[LASTX] = 1e9;
  const H = new Float64Array(2), cars = new Int16Array(sim.CAP), folk = new Int16Array(16);

  /** The point N[D] metres ahead of rider i on his way, into N[X], N[Z]; N[FLAG]: what crosses there. */
  function ahead(i) {
    let c = code[i], u = s[i] + N[D]; for (let h = 0; h < 3; h++) { const l = E[c >> 1].L; if (u <= l) break; const q = h === 0 ? n1[i] : h === 1 ? n2[i] : n3[i]; if (q < 0) break; u -= l; c = q; }
    const e = E[c >> 1], f = (c & 1 ? e.L - u : u) / e.ds; let k = f < 0 ? 0 : f | 0; if (k >= e.n) k = e.n - 1; const t = f - k, tc = t < 0 ? 0 : t > 1 ? 1 : t, tx = e.TX[k] + (e.TX[k + 1] - e.TX[k]) * tc, tz = e.TZ[k] + (e.TZ[k + 1] - e.TZ[k]) * tc;
    const off = c & 1 ? -(e.offL[k] + (e.offL[k + 1] - e.offL[k]) * tc + dodge[i]) : e.offR[k] + (e.offR[k + 1] - e.offR[k]) * tc + dodge[i];
    N[X] = e.X[k] + (e.X[k + 1] - e.X[k]) * t - tz * off; N[Z] = e.Z[k] + (e.Z[k + 1] - e.Z[k]) * t + tx * off; N[FLAG] = e.flag[tc < 0.5 ? k : k + 1];
  }
  /** The way a rider takes at the end of piece c: straight on rather than round a corner, with the traffic rather than against it; back again where the track ends. */
  function choose(c) {
    const e = E[c >> 1], node = nodes[c & 1 ? e.a : e.b], k = c & 1 ? 0 : e.n, sg = c & 1 ? -1 : 1, tx = e.TX[k] * sg, tz = e.TZ[k] * sg; let tot = 0, pick = -1;
    if (!node.grown && node.e.length < 2) grow(node);
    for (let pass = 0; pass < 2; pass++) {
      let u = pass ? R() * tot : 0;
      for (const q of node.e) { if ((q >> 1) === (c >> 1)) continue; const g = E[q >> 1], j = q & 1 ? g.n : 0, w = q & 1 ? -1 : 1, cos = (g.TX[j] * tx + g.TZ[j] * tz) * w, a = (0.03 + max(0, cos + 0.2)) * g.both[q & 1] * LIKE[g.cls]; if (!pass) tot += a; else { pick = q; if ((u -= a) <= 0) break; } }
    }
    return pick >= 0 ? pick : c ^ 1;
  }
  function gather(player) {
    nearN = 0; total = 0; gx = player.x; gz = player.z;
    for (const e of live) { const d = Math.hypot(e.mx - gx, e.mz - gz); if (d > FAR + e.rad) continue; total += e.L * min(1, max(0.05, (FAR + e.rad - d) / (2 * e.rad + 1))); cum[nearN] = total; nearE[nearN++] = e.id; }
  }
  function remove(i) { alive[i] = 0; st.n--; st.gone++; }
  function spawn(player, first) {
    if (!nearN) return; let i = 0; while (i < CAP && (alive[i] || !(first || !o.free || o.free(i, player, hidden)))) i++; if (i >= CAP) return;
    const u = R() * total; let k = 0; while (k < nearN - 1 && cum[k] < u) k++; const e = E[nearE[k]]; if (e.L < 6) return;
    const back = R() * (e.both[0] + e.both[1]) < e.both[0] ? 0 : 1; code[i] = e.id * 2 + back; s[i] = 2 + R() * (e.L - 4); dodge[i] = 0; n1[i] = choose(code[i]); n2[i] = choose(n1[i]); n3[i] = choose(n2[i]);
    N[D] = 0; ahead(i); if (N[FLAG]) return; const x = N[X], z = N[Z], dx = x - player.x, dz = z - player.z, d2 = dx * dx + dz * dz; if (d2 > FAR * FAR || d2 < (first ? 144 : 2025)) return;
    if (!first && hidden) { H[0] = x; H[1] = z; if (!hidden(H, player)) return; }
    for (let j = 0; j < CAP; j++) if (alive[j]) { const ex = px[j] - x, ez = pz[j] - z; if (ex * ex + ez * ez < 36) return; }
    for (let j = 0; j < sim.CAP; j++) if (sim.alive[j]) { const ex = sim.px[j] - x, ez = sim.pz[j] - z; if (ex * ex + ez * ez < 49) return; }
    N[D] = 1.5; ahead(i); const ex = N[X] - x, ez = N[Z] - z, l = Math.hypot(ex, ez) || 1; hx[i] = ex / l; hz[i] = ez / l; px[i] = x; pz[i] = z; top[i] = 4 + R() * 1.9; v[i] = top[i] * 0.8; spin[i] = R() * 6; steer[i] = lean[i] = still[i] = dodgeT[i] = waits[i] = 0; why[i] = 0; tint[i] = R();
    alive[i] = 1; st.n++; st.spawned++; pose(i);
  }
  /** The bicycle's nose from the ground under its wheels. */
  function pose(i) { const x = px[i], z = pz[i], a = hs.at(x + hx[i] * 0.58, z + hz[i] * 0.58), b = hs.at(x - hx[i] * 0.58, z - hz[i] * 0.58), l = sqrt(1.3456 + (a - b) * (a - b)); py[i] = (a + b) / 2; fx[i] = hx[i] * 1.16 / l; fz[i] = hz[i] * 1.16 / l; fy[i] = (a - b) / l; }

  function ride(i, dt, player, W) {
    const vi = v[i], reach = vi * vi / 4.6 + 3, x0 = px[i], z0 = pz[i]; let nc = 0, nf = 0, gap = 1e9, gv = 0, reason = 0;
    for (let j = 0; j < sim.CAP; j++) if (sim.alive[j]) { const dx = sim.px[j] - x0, dz = sim.pz[j] - z0; if (dx * dx + dz * dz < 2500) cars[nc++] = j; }
    if (W) for (let j = 0; j < W.n && nf < 16; j++) { const dx = W.x[j] - x0, dz = W.z[j] - z0; if (dx * dx + dz * dz < (reach + 2) * (reach + 2) && dx * hx[i] + dz * hz[i] > -0.4) folk[nf++] = j; }
    const dxp = player.x - x0, dzp = player.z - z0, near = dxp * dxp + dzp * dzp < (reach + 3) * (reach + 3); N[D] = 0; ahead(i); let was = N[FLAG];
    for (let d = 0.7; d < reach + 1 && gap === 1e9; d += 0.8) {
      N[D] = d; ahead(i); const x = N[X], z = N[Z], f = N[FLAG];
      if (near) { let ex = player.x - x, ez = player.z - z; if (ex * ex + ez * ez < 0.85) { gap = d - 0.5; reason = 4; } else { const t = min(1.2, d / max(1.5, vi)); ex += N[PVX] * t; ez += N[PVZ] * t; if (ex * ex + ez * ez < 0.85) { gap = max(0.6, d - 0.8); reason = 4; } } if (reason) break; }
      for (let q = 0; q < nf; q++) { const j = folk[q], ex = W.x[j] - x, ez = W.z[j] - z, r = W.r[j] + 0.36; if (ex * ex + ez * ez < r * r) { gap = d - 0.5; gv = max(0, W.vx[j] * hx[i] + W.vz[j] * hz[i]); reason = 5; break; } }
      for (let j = 0; j < CAP && !reason; j++) if (j !== i && alive[j]) { const ex = px[j] - x, ez = pz[j] - z; if (ex * ex + ez * ez < 0.75 && (px[j] - x0) * hx[i] + (pz[j] - z0) * hz[i] > 0.3) { gap = d - 1.2; gv = max(0, v[j] * (hx[j] * hx[i] + hz[j] * hz[i])); reason = 1; } }
      for (let q = 0; q < nc && !reason; q++) { const j = cars[q], ex = x - sim.px[j], ez = z - sim.pz[j]; if (abs(ex * sim.gx[j] + ez * sim.gz[j]) < sim.len[j] / 2 + 0.4 && abs(ez * sim.gx[j] - ex * sim.gz[j]) < sim.wid[j] / 2 + 0.4) { gap = d - 0.6; gv = max(0, sim.v[j] * (sim.gx[j] * hx[i] + sim.gz[j] * hz[i])); reason = 6; } }
      if (T && !reason) for (let j = 0; j < T.n; j++) { const ex = x - T.x[j], ez = z - T.z[j]; if (ex * ex + ez * ez < 140 && abs(ex * T.hx[j] + ez * T.hz[j]) < T.hl[j] + 0.5 && abs(ez * T.hx[j] - ex * T.hz[j]) < 1.7) { gap = d - 0.6; reason = 10; break; } }
      // a lane or a track begins here: is something about to pass? (whoever has waited long takes a smaller gap; the drivers see him)
      if (!reason && f && !was && d > 0.9) {
        const late = waits[i] > 10 ? 1.1 : 2.8, x1 = x + hx[i] * 2.4, z1 = z + hz[i] * 2.4;
        if (f === 1) for (let q = 0; q < nc && !reason; q++) { const j = cars[q], vj = sim.v[j]; if (vj < 0.8) continue; for (let t = 0; t < late; t += 0.35) { const cx = sim.px[j] + sim.gx[j] * vj * t, cz = sim.pz[j] + sim.gz[j] * vj * t, ax = cx - x, az = cz - z, bx = cx - x1, bz = cz - z1; if (ax * ax + az * az < 7.5 || bx * bx + bz * bz < 7.5) { reason = 8; break; } } }
        if (T) for (let j = 0; j < T.m && !reason; j++) { if (T.v[j] < 0.4) continue; for (let t = 0; t < 4.5; t += 0.5) { const ax = T.ax[j] + T.dx[j] * T.v[j] * t - x, az = T.az[j] + T.dz[j] * T.v[j] * t - z; if (ax * ax + az * az < 12) { reason = 8; break; } } }
        if (reason) gap = d - 0.75;
      }
      was = f;
    }
    // ---- where to: a point on the track ahead; how sharp the way bends after it
    const look = 1.5 + vi * 0.36; N[D] = look; ahead(i); const tx = N[X] - x0, tz = N[Z] - z0, dist = sqrt(tx * tx + tz * tz) || 0.01, side = tz * hx[i] - tx * hz[i], front = tx * hx[i] + tz * hz[i], x1 = N[X], z1 = N[Z];
    N[D] = look + 2.6; ahead(i); const ux = N[X] - x1, uz = N[Z] - z1, ul = sqrt(ux * ux + uz * uz) || 1, cos = (ux * hx[i] + uz * hz[i]) / ul;
    let k = 2 * side / (dist * dist); if (front < 0) k = side < 0 ? -1 : 1; if (k > 1 / R_MIN) k = 1 / R_MIN; else if (k < -1 / R_MIN) k = -1 / R_MIN;
    let want = min(top[i], 1.8 + 4.4 * max(0, cos)); const bend = sqrt(2.3 / (abs(k) + 0.01)); if (want > bend) want = bend; if (dodgeT[i] > 0 && want > 2.4) want = 2.4;
    if (gap < 1e9) want = min(want, gv + sqrt(4.4 * max(0, gap - 0.45)));
    let acc = (want - vi) * 2.5; if (acc > 1.1) acc = 1.1; else if (acc < -5) acc = -5; let nv = max(0, vi + acc * dt); if (nv < 0.12 && want < 0.3) nv = 0; why[i] = nv < want - 0.5 && !reason ? 0 : reason;
    // ---- held up: after a while he rides round whoever stands there, or turns back
    if (nv < 0.2) { still[i] += dt; if (reason === 8) waits[i] += dt; } else { still[i] = max(0, still[i] - dt * 3); if (nv > 2) waits[i] = 0; }
    if (dodgeT[i] > 0) { dodgeT[i] -= dt; if (dodgeT[i] <= 0) dodge[i] = 0; }
    else if (still[i] > (reason === 4 ? 2 : 4) && reason && reason !== 8 && reason !== 10) {
      let got = 0; for (const c of [-1.1, 1.1, -1.7, 1.7]) { let ok = true; dodge[i] = c; for (let d = 0.6; d < 4.5 && ok; d += 0.7) { N[D] = d; ahead(i); const x = N[X], z = N[Z]; ok = open(x, z) && !(near && (player.x - x) * (player.x - x) + (player.z - z) * (player.z - z) < 0.9); for (let q = 0; q < nf && ok; q++) { const j = folk[q], ex = W.x[j] - x, ez = W.z[j] - z, r = W.r[j] + 0.4; ok = ex * ex + ez * ez > r * r; } for (let q = 0; q < nc && ok; q++) { const j = cars[q], ex = x - sim.px[j], ez = z - sim.pz[j]; ok = !(abs(ex * sim.gx[j] + ez * sim.gz[j]) < sim.len[j] / 2 + 0.5 && abs(ez * sim.gx[j] - ex * sim.gz[j]) < sim.wid[j] / 2 + 0.5); } } if (ok) { got = c; break; } }
      dodge[i] = got; if (got) { dodgeT[i] = 4; still[i] = 0; } else if (still[i] > 14) { code[i] ^= 1; s[i] = max(0, E[code[i] >> 1].L - s[i]); n1[i] = choose(code[i]); n2[i] = choose(n1[i]); n3[i] = choose(n2[i]); still[i] = 0; st.turned++; }
    }
    // ---- one step
    const d = (vi + nv) / 2 * dt; v[i] = nv; if (d < 1e-5) { steer[i] *= 1 - min(1, dt * 2); lean[i] *= 1 - min(1, dt * 4); return true; }
    const a = k * d, ca = Math.cos(a), sa = Math.sin(a), nx = hx[i] * ca - hz[i] * sa, nz = hz[i] * ca + hx[i] * sa, x = x0 + nx * d, z = z0 + nz * d;
    // never into the player, a car or a tram: the last word before he moves
    { const q = min(NOSE, max(-NOSE, (player.x - x) * nx + (player.z - z) * nz)), ex = player.x - x - nx * q, ez = player.z - z - nz * q, q0 = min(NOSE, max(-NOSE, dxp * hx[i] + dzp * hz[i])), e0 = dxp - hx[i] * q0, e1 = dzp - hz[i] * q0, r = ex * ex + ez * ez; if (r < 0.4 && r < e0 * e0 + e1 * e1) { v[i] = 0; st.held++; why[i] = 4; return true; } }
    for (let q = 0; q < nc; q++) for (let c = 0.7; c > -0.8; c -= 0.7) { const j = cars[q], qx = x + nx * c - sim.px[j], qz = z + nz * c - sim.pz[j], q0 = x0 + hx[i] * c - sim.px[j], q1 = z0 + hz[i] * c - sim.pz[j], hl = sim.len[j] / 2 + 0.3, hw = sim.wid[j] / 2 + 0.3, a1 = hl - abs(qx * sim.gx[j] + qz * sim.gz[j]), b1 = hw - abs(qz * sim.gx[j] - qx * sim.gz[j]); if (a1 > 0 && b1 > 0 && min(a1, b1) > min(hl - abs(q0 * sim.gx[j] + q1 * sim.gz[j]), hw - abs(q1 * sim.gx[j] - q0 * sim.gz[j]))) {
      // he is beside a car and would brush it: he turns away from it where he stands
      v[i] = 0; st.held++; why[i] = 6; const away = (sim.pz[j] - z0) * hx[i] - (sim.px[j] - x0) * hz[i] > 0 ? -1 : 1, b = away * 0.9 * dt, cb = Math.cos(b), sb = Math.sin(b), ax = hx[i] * cb - hz[i] * sb, az = hz[i] * cb + hx[i] * sb; still[i] += dt * 1.5;
      if (dodgeT[i] <= 0) { dodge[i] = away * 0.8; dodgeT[i] = 2.5; } if (still[i] < 20) { const m = sqrt(ax * ax + az * az); hx[i] = ax / m; hz[i] = az / m; pose(i); } return true;
    } }
    px[i] = x; pz[i] = z; const l = sqrt(nx * nx + nz * nz); hx[i] = nx / l; hz[i] = nz / l; pose(i);
    spin[i] += d / 0.35; if (spin[i] > 6.2832) spin[i] -= 6.2832; const f = min(1, dt * 7), wantSteer = -Math.atan(k * 1.15), wantLean = Math.atan(nv * nv * k / 9.81); steer[i] += (max(-0.6, min(0.6, wantSteer)) - steer[i]) * f; lean[i] += (max(-0.28, min(0.28, wantLean)) - lean[i]) * f * 0.6;
    let g = (look - dist) / look; if (g > 0.6) g = 0.6; else if (g < -0.7) g = -0.7; s[i] += d * (1 + g);
    while (s[i] > E[code[i] >> 1].L) { if ((n1[i] ^ 1) === code[i]) { H[0] = x; H[1] = z; if (hidden && hidden(H, player)) return false; st.back++; } s[i] -= E[code[i] >> 1].L; code[i] = n1[i]; n1[i] = n2[i]; n2[i] = n3[i]; n3[i] = choose(n2[i]); }
    return true;
  }

  function step(dt, player, W, part) {
    const jx = player.x - N[LASTX], jz = player.z - N[LASTZ], jump = !started || jx * jx + jz * jz > 900; N[LASTX] = player.x; N[LASTZ] = player.z; started = true;
    if (jump || dt <= 0) N[PVX] = N[PVZ] = 0; else { const f = min(1, dt * 6); N[PVX] += (jx / dt - N[PVX]) * f; N[PVZ] += (jz / dt - N[PVZ]) * f; }
    if (jump || (player.x - gx) * (player.x - gx) + (player.z - gz) * (player.z - gz) > 100) gather(player);
    const want = min(CAP, Math.round(total / 38)) * part;
    if (jump) { for (let i = 0; i < CAP; i++) if (alive[i]) remove(i); for (let k = 0; k < 200 && st.n < want; k++) spawn(player, true); }
    else for (let k = 0; k < 3 && st.n < want; k++) spawn(player, false);
    for (let i = 0; i < CAP; i++) {
      if (!alive[i]) continue; const dx = px[i] - player.x, dz = pz[i] - player.z; const r2 = dx * dx + dz * dz, off = E[code[i] >> 1].cls !== 7;
      if (r2 > KEEP * KEEP || (off && r2 > 1600 && hidden && R() < dt * 0.5 && (H[0] = px[i], H[1] = pz[i], hidden(H, player))) || (still[i] > 25 && hidden && (H[0] = px[i], H[1] = pz[i], hidden(H, player)))) { remove(i); continue; }
      if (!ride(i, dt, player, W)) remove(i);
    }
  }
  function add(W) { for (let i = 0; i < CAP; i++) if (alive[i] && W.n < W.x.length) { const k = W.n++; W.x[k] = px[i]; W.z[k] = pz[i]; W.vx[k] = hx[i] * v[i]; W.vz[k] = hz[i] * v[i]; W.r[k] = 0.45; } }
  function depth(x, z) { let best = -1; for (let i = 0; i < CAP; i++) if (alive[i]) { const dx = x - px[i], dz = z - pz[i]; if (dx * dx + dz * dz > 4) continue; const d = min(NOSE + 0.3 - abs(dx * hx[i] + dz * hz[i]), 0.58 - abs(dz * hx[i] - dx * hz[i])); if (d > best) best = d; } return best; }
  return { CAP, st, step, add, depth, alive, px, py, pz, fx, fy, fz, hx, hz, v, spin, steer, lean, tint, why, still, code, s, edges: E, nodes };
}
