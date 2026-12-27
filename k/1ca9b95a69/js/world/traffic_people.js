// People and cars. The drivers have to know where everybody on foot or on a bicycle is and how fast he goes: from share.walkers when the crowd writes it, else from
// the lists of js/world/city_people.js. The people in those lists know nothing of cars, so here they are guided a little: somebody walking along a street keeps to
// the pavement beside the cars, goes round a car that stands in his way and waits for one that drives past; a cyclist keeps clear of parked cars and waits behind a
// car that stands. (A crowd that writes share.walkers looks after itself.)
//
// Whoever rides a bicycle sits on the real one of js/gfx/cars.js: the first of those cyclists are sent over the cycle tracks (js/world/traffic_cycles.js), the
// others go where they always went. Without such a list the riders of the tracks get figures of their own.
//
//   makePeople({ share, folk, sim, parked, net, router, hs, people, group }) -> { W, read(dt, player), guide(dt, player), tracks (set it: the riders of traffic_cycles.js), mount(dt, player), B }
//     W: { n, x, z, vx, vz, r } what the simulation needs (js/world/traffic_sim.js)
//     B: { n, on, px, py, pz, fx, fy, fz, v, spin, steer, lean, tint } the bicycles to draw, filled by mount()
import * as THREE from '../three.js';

const MAX = 160, CELL = 8, NEAR = 4, MAXB = 24, SEAT_Y = 0.95, SEAT_Z = -0.28, SHOWN = 118;      // (SHOWN: city_people.js moves whoever is farther than 125 m away to another place)
const ON = { to: 0, cls: 7, w: 2 };      // for city_people.js: he is on his way

export function makePeople({ share, folk, sim, parked: P, net, router, hs, people, group }) {
  const F = n => new Float32Array(n), W = { n: 0, x: F(MAX), z: F(MAX), vx: F(MAX), vz: F(MAX), r: F(MAX) }, qx = F(MAX), qz = F(MAX), qvx = F(MAX), qvz = F(MAX);
  let list = null, own = false, turn = 0, spots = null, kept = null, going = null, way = null, wedged = null;

  function take(a, player) { if (a) for (let k = 0; k < a.length && W.n < MAX; k++) { const m = a[k]; if (!m.live || (m.tracked && api.tracks)) continue; const dx = m.x - player.x, dz = m.z - player.z; if (dx * dx + dz * dz > 22500) continue; W.x[W.n] = m.x; W.z[W.n] = m.z; W.n++; } }
  function read(dt, player) {
    const was = W.n; for (let k = 0; k < was; k++) { qx[k] = W.x[k]; qz[k] = W.z[k]; qvx[k] = W.vx[k]; qvz[k] = W.vz[k]; }
    W.n = 0; own = false; const S = share ? share.walkers : null;
    if (S && S.n > 0) { const n = Math.min(S.n, MAX, S.x.length); for (let k = 0; k < n; k++) { W.x[k] = S.x[k]; W.z[k] = S.z[k]; } W.n = n; }
    else { if (!list && folk) list = folk() || null; if (list) { own = true; take(list.walkers, player); take(list.cyclists, player); take(list.idlers, player); } }
    // how fast they go: whoever was nearly there a moment ago, a few places earlier or later in the list (people come and go)
    const lim = 9 * dt + 0.12, lim2 = lim * lim, f = Math.min(1, dt * 8); let at = 0;
    for (let k = 0; k < W.n; k++) {
      let best = -1, bd = lim2; for (let j = at > 3 ? at - 3 : 0; j < at + 5 && j < was; j++) { const dx = W.x[k] - qx[j], dz = W.z[k] - qz[j], d = dx * dx + dz * dz; if (d < bd) { bd = d; best = j; } }
      if (best >= 0 && dt > 1e-4) { at = best + 1; W.vx[k] = qvx[best] + ((W.x[k] - qx[best]) / dt - qvx[best]) * f; W.vz[k] = qvz[best] + ((W.z[k] - qz[best]) / dt - qvz[best]) * f; } else { at++; W.vx[k] = W.vz[k] = 0; }
      W.r[k] = W.vx[k] * W.vx[k] + W.vz[k] * W.vz[k] > 5 ? 0.45 : 0.34;
    }
  }

  // ---------------------------------------------------------------------------------------------------- guiding the people of city_people.js
  const key = (i, j) => (i + 4096) * 8192 + j + 4096;
  /** Is this a place where cars drive or stand? */
  function carSpace(x, z) {
    if (!spots) {
      spots = new Map(); const put = (px, pz) => { const k = key(Math.floor(px / CELL), Math.floor(pz / CELL)); let a = spots.get(k); if (!a) spots.set(k, a = []); a.push(px, pz); };
      for (const s of net.segs) if (!s.dead && !s.ring) for (let k = 0; k <= s.n; k++) put(s.X[k], s.Z[k]);
      for (let j = 0; j < P.n; j++) if (P.kind[j] < 7) for (const d of [-1.4, 0, 1.4]) put(P.x[j] + P.hxz[j * 2] * d, P.z[j] + P.hxz[j * 2 + 1] * d);
    }
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) { const a = spots.get(key(i, j)); if (a) for (let q = 0; q < a.length; q += 2) { const dx = a[q] - x, dz = a[q + 1] - z; if (dx * dx + dz * dz < 2.7) return true; } }
    return false;
  }
  /** Somebody sets out for the next corner: if that lies among the cars, he heads for the nearest place on the pavement beside it. */
  function aside(m) {
    const dx = m.tx - m.x, dz = m.tz - m.z, l = Math.hypot(dx, dz); if (l < 6 || !carSpace(m.tx, m.tz)) return; const ux = dx / l, uz = dz / l;
    for (const back of [0, 3, 6, 9]) for (let o = 0; o < 4.6; o += 0.5) for (let s = 1; s > -2; s -= 2) {
      const x = m.tx - ux * back - uz * o * s, z = m.tz - uz * back + ux * o * s; if (l - back < 5 || !router.walkable(x, z) || carSpace(x, z)) continue;
      let ok = true; for (let f = 0.34; f < 0.9 && ok; f += 0.33) ok = router.walkable(m.x + (x - m.x) * f, m.z + (z - m.z) * f); if (ok) { m.tx = x; m.tz = z; return; }
    }
  }
  // What is around somebody on his way. V: the vehicle looked at (middle, direction, half length, half width, speed); H: himself (place, direction, half width, how far
  // he looks, how far he gets while he moves one metre aside); LO, HI: what each vehicle takes of his way, in metres to the right of him; N: the nearest one right in front of him, and how far he can go to
  // his right and left before he bumps into one that is beside him
  const V = new Float64Array(7), H = new Float64Array(7), LO = new Float64Array(16), HI = new Float64Array(16), N = new Float64Array(7), GAP = 0, KIND = 1, SPEED = 2, DOT = 3, NOSE = 4, RIGHT = 5, LEFT = 6, LONG = 12; let count = 0;
  function look(moves) {
    const hx = H[2], hz = H[3], r = H[4], ex = V[0] - H[0], ez = V[1] - H[1], cx = V[2], cz = V[3], hl = V[4], hw = V[5];
    const along = ex * hx + ez * hz, side = ez * hx - ex * hz, dot = hx * cx + hz * cz, c = Math.abs(dot), s = Math.abs(hx * cz - hz * cx), ea = hl * c + hw * s, es = hl * s + hw * c, gap = along - ea - r;
    if (along < -ea - r || gap > H[5] || side - es - r > 6 || side + es + r < -6 || count >= 16) return;
    const lo = side - es - r, hi = side + es + r; LO[count] = lo; HI[count++] = hi; if (lo > 0) { if (gap < 0.25 + hi * H[6] && lo < N[RIGHT]) N[RIGHT] = lo; } else if (hi < 0 && gap < 0.25 - lo * H[6] && hi > N[LEFT]) N[LEFT] = hi;
    if (gap < 0 && Math.abs(side) > es) { if (side > 0) { if (N[RIGHT] > 0) N[RIGHT] = lo > 0 ? lo : 0; } else if (N[LEFT] < 0) N[LEFT] = hi < 0 ? hi : 0; }      // (he touches it with his side)
    if (Math.abs(side) > es + r || gap >= N[GAP]) return;
    // (in front of a bumper it is the car that waits, and he goes on)
    N[GAP] = gap; N[KIND] = moves; N[SPEED] = V[6]; N[DOT] = dot; N[NOSE] = -(ex * cx + ez * cz) > hl - 0.2 && Math.abs(ez * cx - ex * cz) < hw + r ? 1 : 0;
  }
  function steer(m, id, bike, dt) {
    const dx = m.tx - m.x, dz = m.tz - m.z, l = Math.sqrt(dx * dx + dz * dz); if (l < 0.3) return; const hx = dx / l, hz = dz / l;
    if (((turn + id * 5) & 31) === 0 || kept[id * NEAR] === -2) {                                    // the parked vehicles near by, looked up twice a second
      let n = 0; const reach = bike ? 9 : 6, r2 = reach * reach; for (let q = 0; q < NEAR; q++) kept[id * NEAR + q] = -1;
      const c0 = Math.max(0, Math.floor((m.x - reach + P.HX) / P.CELL)), c1 = Math.min(P.gw - 1, Math.floor((m.x + reach + P.HX) / P.CELL)), r0 = Math.max(0, Math.floor((m.z - reach + P.HZ) / P.CELL)), r1 = Math.min(P.gh - 1, Math.floor((m.z + reach + P.HZ) / P.CELL));
      for (let pass = 0; pass < 2 && n < NEAR; pass++) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const a = P.cells[r * P.gw + c]; for (let q = 0; q < a.length && n < NEAR; q++) { const j = a[q], ex = P.x[j] - m.x, ez = P.z[j] - m.z, d = ex * ex + ez * ez, close = d < 16; if (d < r2 && (pass ? !close : close) && ex * hx + ez * hz > -3) kept[id * NEAR + n++] = j; } }
    }
    count = 0; N[GAP] = N[RIGHT] = 1e9; N[LEFT] = -1e9; H[0] = m.x; H[1] = m.z; H[2] = hx; H[3] = hz; H[4] = bike ? 0.42 : 0.33; H[6] = bike ? 0.45 : 1.1; H[5] = bike ? 2.2 + m.v * 1.1 : 2.2;
    for (let q = 0; q < NEAR; q++) { const j = kept[id * NEAR + q]; if (j < 0) break; V[0] = P.x[j]; V[1] = P.z[j]; V[2] = P.hxz[j * 2]; V[3] = P.hxz[j * 2 + 1]; V[4] = P.half[j * 2]; V[5] = P.half[j * 2 + 1]; V[6] = 0; look(0); }
    for (let i = 0; i < sim.CAP; i++) if (sim.alive[i]) { const ex = sim.px[i] - m.x, ez = sim.pz[i] - m.z; if (ex * ex + ez * ez > 196) continue; V[0] = sim.px[i]; V[1] = sim.pz[i]; V[2] = sim.gx[i]; V[3] = sim.gz[i]; V[4] = sim.len[i] / 2; V[5] = sim.wid[i] / 2; V[6] = sim.v[i]; look(1); }
    if (N[GAP] === 1e9) { if (wedged[id] > 0) wedged[id] = Math.max(0, wedged[id] - dt); return; }
    const gap = N[GAP], v = N[SPEED]; if (wedged[id] > LONG) { wedged[id] += dt; if (wedged[id] > LONG + 3) wedged[id] = 0; return; }      // (caught between vehicles for long: straight on)
    if (bike) {
      // a car that goes the same way or crosses: he stays behind it
      if (N[KIND] && (N[DOT] > 0.5 || (v > 0.6 && N[DOT] > -0.5)) && gap > -0.12) { const top = Math.sqrt(6 * Math.max(0, gap - 0.5)) + (N[DOT] > 0.5 ? v : 0); if (m.v > top) m.v = Math.max(0, top, m.v - 9 * dt); return; }
    } else if (N[KIND] && v > 0.6 && !N[NOSE] && gap > -0.25) { if (gap < 1.1) m.wait = Math.max(m.wait, 0.25); return; }        // it drives past: he lets it go
    // round it: the nearest line to his right or left that is clear of all of them, where there is something to walk on
    let best = 1e9;
    for (let k = 0; k < count; k++) for (let q = 0; q < 2; q++) {
      const sh = q ? HI[k] + 0.04 : LO[k] - 0.04, far = Math.abs(sh) + (sh * way[id] < 0 ? 0.7 : 0); if (far >= Math.abs(best) || Math.abs(sh) > 5 || sh > N[RIGHT] || sh < N[LEFT]) continue;
      let free = true; for (let j = 0; j < count && free; j++) free = sh < LO[j] || sh > HI[j]; if (free && router.walkable(m.x - hz * sh, m.z + hx * sh)) best = sh;
    }
    if (best === 1e9) { wedged[id] += dt; if (!bike) m.wait = Math.max(m.wait, 0.1); else m.v = Math.max(0, m.v - 9 * dt); return; }
    way[id] = best > 0 ? 1 : -1; if (gap < 0.1) wedged[id] += dt;
    // a cyclist slows down until the swerve fits into the way that is left
    if (bike) { const top = Math.max(0.5, Math.max(0, gap - 0.15) * 1.35 / Math.max(0.1, Math.abs(best))); if (m.v > top) m.v = Math.max(top, m.v - 10 * dt); }
    const rate = (bike ? 1.5 : 0.95) * (gap < 0.3 ? 1.6 : 1) * dt, sh = best > rate ? rate : best < -rate ? -rate : best; m.x -= hz * sh; m.z += hx * sh;
    if (gap < 0 && gap > -0.7) { const b = Math.min(-gap, (bike ? m.v : m.speed || 1.3) * dt); m.x -= hx * b; m.z -= hz * b; }      // (at the bumper: sideways first)
  }
  // S: where his next step ends, where he is
  const S = new Float64Array(4);
  function deeper() {      // would that step take him (farther) into vehicle V?
    const hl = V[4] + 0.2, hw = V[5] + 0.2, ax = S[0] - V[0], az = S[1] - V[1], d = Math.min(hl - Math.abs(ax * V[2] + az * V[3]), hw - Math.abs(az * V[2] - ax * V[3])); if (d <= 0) return false;
    const bx = S[2] - V[0], bz = S[3] - V[1]; return d > Math.min(hl - Math.abs(bx * V[2] + bz * V[3]), hw - Math.abs(bz * V[2] - bx * V[3])) + 1e-4;
  }
  /** Does vehicle V stand on the place he is making for? */
  const taken = m => { const ax = m.tx - V[0], az = m.tz - V[1]; return Math.abs(ax * V[2] + az * V[3]) < V[4] + 0.55 && Math.abs(az * V[2] - ax * V[3]) < V[5] + 0.55; };
  /** One person for one frame: his way round the vehicles, and the last word: nobody walks into one. (Whoever is wedged in for long goes on all the same.) */
  function lead(m, id, bike, dt) {
    const was = wedged[id]; S[2] = m.x; S[3] = m.z; steer(m, id, bike, dt); if (wedged[id] > LONG) return;
    const dx = m.tx - m.x, dz = m.tz - m.z, l = Math.sqrt(dx * dx + dz * dz), st = l < 0.05 || (!bike && m.wait > 0) ? 0 : Math.min(l, (bike ? m.v : m.speed || 1.3) * dt) / l; S[0] = m.x + dx * st; S[1] = m.z + dz * st; let hit = false, full = false; const near = l < 5 && wedged[id] > 0.4;
    for (let i = 0; i < sim.CAP && !hit; i++) if (sim.alive[i]) { const ex = sim.px[i] - m.x, ez = sim.pz[i] - m.z; if (ex * ex + ez * ez > 60) continue; V[0] = sim.px[i]; V[1] = sim.pz[i]; V[2] = sim.gx[i]; V[3] = sim.gz[i]; V[4] = sim.len[i] / 2; V[5] = sim.wid[i] / 2; hit = deeper(); if (near && sim.v[i] < 0.3 && taken(m)) full = true; }
    for (let q = 0; q < NEAR && !hit; q++) { const j = kept[id * NEAR + q]; if (j < 0) break; V[0] = P.x[j]; V[1] = P.z[j]; V[2] = P.hxz[j * 2]; V[3] = P.hxz[j * 2 + 1]; V[4] = P.half[j * 2]; V[5] = P.half[j * 2 + 1]; hit = deeper(); if (near && taken(m)) full = true; }
    if (full || (near && l < 1.6 && wedged[id] > 1.5)) { m.x = S[2]; m.z = S[3]; m.tx = m.x; m.tz = m.z; wedged[id] = 0; return; }      // a vehicle stands on his corner: he makes for the next one from here
    if (hit) { m.x = S[2]; m.z = S[3]; if (bike) m.v = 0; else m.wait = Math.max(m.wait, 0.1); if (wedged[id] <= was) wedged[id] = was + dt; }
  }
  /** Once a frame, after the cars have moved. */
  function guide(dt, player) {
    if (!own || !P.cells.length || dt <= 0) return; turn++;
    const A = list.walkers || [], C = list.cyclists || []; if (!kept) { kept = new Int16Array((A.length + C.length) * NEAR).fill(-2); going = new Array(A.length).fill(null); way = new Int8Array(A.length + C.length); wedged = new Float32Array(A.length + C.length); }
    for (let k = 0; k < A.length; k++) {
      const m = A[k]; if (!m.live) { going[k] = null; continue; } if (m.state !== 'walk' || !m.next) continue; const dx = m.x - player.x, dz = m.z - player.z; if (dx * dx + dz * dz > 16900) continue;
      if (going[k] !== m.next) { going[k] = m.next; aside(m); } if (!(m.wait > 0)) lead(m, k, false, dt); else if (wedged[k] > 0) wedged[k] += dt;
    }
    for (let k = 0; k < C.length; k++) { const m = C[k]; if (!m.live || !m.next || m.tracked) continue; const dx = m.x - player.x, dz = m.z - player.z; if (dx * dx + dz * dz <= 16900) lead(m, A.length + k, true, dt); }
  }

  // ---------------------------------------------------------------------------------------------------- the cyclists and their bicycles
  const G = () => F(MAXB), B = { n: 0, on: new Uint8Array(MAXB), px: G(), py: G(), pz: G(), fx: G(), fy: G(), fz: G(), v: G(), spin: G(), steer: G(), lean: G(), tint: G() }, turned = G(); for (let k = 0; k < MAXB; k++) B.tint[k] = (k * 0.618 + 0.11) % 1;
  let figures = null, casts = null, stage = null;
  /** May figure k leave the streets for a cycle track without the player seeing it go? */
  function free(k, player, hidden) { const m = own && list && list.cyclists ? list.cyclists[k] : null; if (!m || !m.live || m.tracked) return true; const dx = m.x - player.x, dz = m.z - player.z; if (dx * dx + dz * dz > 14400) return true; SPOT[0] = m.x; SPOT[1] = m.z; return hidden(SPOT, player); }
  const SPOT = new Float64Array(2);
  /** Rider i of the tracks rides bicycle k. */
  function onTrack(k, C, i) { B.on[k] = 1; B.px[k] = C.px[i]; B.py[k] = C.py[i]; B.pz[k] = C.pz[i]; B.fx[k] = C.fx[i]; B.fy[k] = C.fy[i]; B.fz[k] = C.fz[i]; B.v[k] = C.v[i]; B.spin[k] = C.spin[i]; B.steer[k] = C.steer[i]; B.lean[k] = C.lean[i]; }
  /** He sits in the saddle and leans with the bicycle (his place is given from the ground under it). */
  function sit(obj, lean) { obj.position.set(-Math.sin(lean) * SEAT_Y, Math.cos(lean) * SEAT_Y, SEAT_Z); obj.rotation.z = lean; }
  /** Once a frame, after the riders have moved and before city_people.js moves its people: who sits on which bicycle, and where. */
  function mount(dt, player) {
    const C = api.tracks, L = own && list && list.cyclists && list.cyclists.length ? list.cyclists : null; B.n = 0;
    if (L) {
      const n = Math.min(L.length, MAXB); B.n = n;
      for (let k = 0; k < n; k++) {
        const m = L[k]; if (!m.bike || !m.p) { B.on[k] = 0; continue; } if (m.bike.visible) m.bike.visible = false;
        if (C && k < C.CAP && C.alive[k]) {      // city_people.js will take one step more with him: it starts that step so much farther back
          const v = C.v[k], ex = C.px[k] - player.x, ez = C.pz[k] - player.z; m.tracked = m.live = true; m.next = ON; m.speed = m.v = v; m.rot = Math.atan2(C.hx[k], C.hz[k]); m.x = C.px[k] - C.hx[k] * v * dt; m.z = C.pz[k] - C.hz[k] * v * dt; m.tx = m.x + C.hx[k] * 12; m.tz = m.z + C.hz[k] * 12;
          if (ex * ex + ez * ez > SHOWN * SHOWN) { B.on[k] = 0; if (m.obj.parent) { stage = m.obj.parent; stage.remove(m.obj); } continue; }      // too far to be seen: off the stage
          onTrack(k, C, k); if (!m.obj.parent && stage) stage.add(m.obj);
        } else {
          if (m.tracked) { m.tracked = false; m.live = false; m.next = null; m.obj.visible = false; if (!m.obj.parent && stage) stage.add(m.obj); }      // back to the streets: he is given a new place there
          if (!m.live || !m.next) { B.on[k] = 0; continue; }
          // where the step he is about to take will bring him
          const dx = m.tx - m.x, dz = m.tz - m.z, l = Math.sqrt(dx * dx + dz * dz), st = l < 0.35 ? 0 : Math.min(l, m.v * dt), x = l > 0 ? m.x + dx / l * st : m.x, z = l > 0 ? m.z + dz / l * st : m.z; let da = Math.atan2(dx, dz) - m.rot; da = Math.atan2(Math.sin(da), Math.cos(da)); const turn = l < 0.35 ? 0 : da * Math.min(1, dt * 3.5), rot = m.rot + turn, hx = Math.sin(rot), hz = Math.cos(rot);
          const a = hs ? hs.at(x + hx * 0.5, z + hz * 0.5) : 0, b = hs ? hs.at(x, z) : 0, q = Math.sqrt(0.25 + (a - b) * (a - b)), f = Math.min(1, dt * 3.5); turned[k] += ((dt > 1e-4 ? turn / dt : 0) - turned[k]) * f;
          B.on[k] = 1; B.px[k] = x; B.py[k] = b; B.pz[k] = z; B.fx[k] = hx * 0.5 / q; B.fy[k] = (a - b) / q; B.fz[k] = hz * 0.5 / q; B.v[k] = m.v; B.spin[k] = (B.spin[k] + m.v * dt / 0.35) % 6.2832;
          const w = turned[k], s = Math.atan(w * 1.15 / Math.max(1.2, m.v)), lean = Math.atan(-w * m.v / 9.81); B.steer[k] = s > 0.6 ? 0.6 : s < -0.6 ? -0.6 : s; B.lean[k] = lean > 0.22 ? 0.22 : lean < -0.22 ? -0.22 : lean;      // (w: how fast he turns, + to his left)
        }
        sit(m.p.obj, B.lean[k]);
      }
    } else if (C && people && people.makePerson && group) {
      if (!figures) { figures = []; casts = []; let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let k = 0; k < Math.min(C.CAP, MAXB); k++) { const p = people.makePerson(people.randomLook(r)), g = new THREE.Group(); g.name = 'rider'; g.visible = false; p.straddle = 0.12; p.setAnim('ride'); g.add(p.obj); group.add(g); figures.push({ p, g }); const c = []; g.traverse(q => { if (q.isMesh) c.push(q); }); casts.push(c); } }
      B.n = figures.length;
      for (let k = 0; k < figures.length; k++) {
        const { p, g } = figures[k]; B.on[k] = 0; if (!C.alive[k]) { g.visible = false; continue; } onTrack(k, C, k); const dx = B.px[k] - player.x, dz = B.pz[k] - player.z, d2 = dx * dx + dz * dz; g.visible = d2 < SHOWN * SHOWN; if (!g.visible) continue;
        g.position.set(B.px[k], B.py[k], B.pz[k]); g.rotation.set(-Math.asin(B.fy[k]), Math.atan2(B.fx[k], B.fz[k]), 0, 'YXZ'); sit(p.obj, B.lean[k]); p.update(dt, B.v[k]); const sh = d2 < 1600; if (casts[k].on !== sh) { casts[k].on = sh; for (const q of casts[k]) q.castShadow = sh; }
      }
    }
    for (let k = 0; k < B.n; k++) if (B.on[k]) { const dx = B.px[k] - player.x, dz = B.pz[k] - player.z; if (dx * dx + dz * dz > SHOWN * SHOWN) B.on[k] = 0; }
  }
  const api = { W, B, tracks: null, read, guide, mount, free, dispose() { if (figures) for (const { p, g } of figures) { group.remove(g); p.dispose?.(); } figures = null; } };
  return api;
}
