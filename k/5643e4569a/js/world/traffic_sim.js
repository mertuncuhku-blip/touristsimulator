// The cars that drive: a simulation over the lane network of js/world/traffic_net.js. No drawing in here.
//
//   makeSim(net, { seed, cap, specs, mix, share, hidden, onSpawn }) -> sim
//     sim.step(dt, player { x, z }, people { n, x, z, vx, vz, r } | null, want, trams | null)      sim.depth(x, z)      sim.st (counters)
//     per car i (typed arrays): alive, kind, px, py, pz, fx, fy, fz (nose), v, acc, steer, spin, brake, ind, seg, s, lat, ...
//
// A car follows its lane and the car ahead (2 m + 1 s), keeps under the speed the road, its bends and humps allow, and asks for its curve
// through a junction before it enters: it gets it only while no crossing curve is taken and the lane behind has room, so cars never meet
// inside a junction and never stand on one. It may leave the middle of its lane (lat): to change lanes, to pass a cyclist, to drive round
// somebody who stands in the road; a scooter threads past a queue. The ring has no lanes: every car there has a radius of its own, drifts
// inwards after it came in and outwards before it leaves. Who comes in goes first: cars on the ring stop before the stretch it needs. A car
// that finds its way out taken or cannot get outwards in time drives on to the next avenue, so nobody ever waits on the ring to leave it.
// Cars brake for the player, for everybody else on foot or on a bicycle, and for trams (a tram goes first wherever a lane meets a track). Numbers that change every frame live in typed arrays:
// written into closure variables, passed as arguments or returned they would be boxed one by one.
import { rng } from '../core/util.js';

const A_MAX = 2, B_COMF = 4, B_HARD = 8, GAP = 2, HEADWAY = 1, TAU = Math.PI * 2;
export const BUS = 6, SCOOTER = 7;
/** Why a car brakes (why, and in the end cause): 0 nothing, 1 the car ahead, 2 a red light, 3 it is not its turn, 4 the player, 5 somebody else on foot
 *  or a cyclist, 6 another body in the way, 7 no room behind the junction, 8 a car that crosses, 9 a chain that bites its own tail, 10 a tram. */
const _a = { x: 0, y: 0, z: 0 }, _b = { x: 0, y: 0, z: 0 }, _c = { x: 0, y: 0, z: 0 }, _P = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 1 };

export function makeSim(net, o = {}) {
  const segs = net.segs.slice(), { ctrls } = net, R = rng(o.seed || 20261), SP = o.specs, CAP = o.cap || 40, share = o.share || null, G = net.ring, RING = segs.length;
  const heightAt = net.heightAt || (() => 0), min = Math.min, max = Math.max, abs = Math.abs, sqrt = Math.sqrt;
  // the ring as one more segment, so that every lookup by number works
  segs.push({ id: RING, ring: true, conn: false, L: 1e9, n: 1, ds: 1e9, X: [0, 0], Z: [0, 0], Y: [0, 0], TX: [1, 1], TZ: [0, 0], lim: [7.6, 7.6], row: -9, stopS: 1e9, ctrl: -1, cls: 0, w: 20, outs: [], outW: [], to: -5, from: -5 });
  for (const q of segs) { if (q.conn) q.held = 0; if (q.row === undefined) q.row = -1; if (q.room === undefined) q.room = q.kerb ?? 1.2; if (q.roomL === undefined) q.roomL = q.far ?? 1.2; }
  const U8 = () => new Uint8Array(CAP), I16 = () => new Int16Array(CAP).fill(-1), F = () => new Float32Array(CAP);
  const alive = U8(), kind = U8(), why = U8(), cause = U8(), knot = U8(), ind = new Int8Array(CAP), brake = F();
  const seg = I16(), p1 = I16(), p2 = I16(), nxt = I16(), hold = I16(), lead = I16(), head = I16(), rx = I16(), yc = I16();
  const been = new Int16Array(CAP * 3);                 // the last three junctions a car came through: it does not drive in circles
  const s = F(), v = F(), acc = F(), len = F(), wid = F(), zf = F(), zr = F(), drv = F(), reqT = F(), holdT = F(), stuckT = F(), blockT = F(), pedT = F(), age = F(), yieldT = F();
  const px = F(), py = F(), pz = F(), fx = F(), fy = F(), fz = F(), gx = F(), gz = F(), spin = F(), steer = F(), tint = F();
  const hitBy = I16(), hitT = F(), rest = F(), backed = F(), mute = F();      // whose body stopped it last, and when; how long it still stands after it has backed off; how far it has backed off; until when it does not ask for a junction
  const lat = F(), latR = F(), latS = F(), latT = F();  // sideways, to the right: front axle, rear axle, slope, where it wants to be
  const rr = F(), rp = F(), rs = F(), rsl = F(), rgo = F(), rt = F(), rmin = F();      // on the ring: radius, angle, way since it came in, slope, angle still to go, radius wanted, its inner radius
  const st = { T: 0, n: 0, honks: 0, spawned: 0, recycled: 0, left: 0, unstuck: 0, guard: 0, loud: 0, honkX: 0, honkZ: 0, jam: 0, ringIn: 0, ringOut: 0, ringPast: 0, ringN: 0, passed: 0, changes: 0 };
  const lanes = segs.filter(q => !q.conn && !q.ring && !q.dead && q.L > 24), cum = new Float32Array(lanes.length), nearLane = new Int16Array(lanes.length); let total = 0, nearN = 0, nearX = 1e9, nearZ = 1e9;
  for (const q of lanes) { const m = q.n >> 1; q.mx = q.X[m]; q.mz = q.Z[m]; q.rad = 0; for (let k = 0; k <= q.n; k += 2) q.rad = Math.max(q.rad, Math.hypot(q.X[k] - q.mx, q.Z[k] - q.mz)); }
  const FAR = o.far || 205, KEEP = FAR + 30, NEAR0 = o.near || 58;      // new cars appear between NEAR0 and FAR metres from the player; beyond KEEP they are taken away
  /** The lanes that reach into the ring where cars may appear, with their weights. */
  function gather(player) {
    nearN = 0; total = 0; nearX = player.x; nearZ = player.z; NUM[BUSY] = G ? 400 : 0;
    round1 = !!G && Math.hypot(player.x - G.x, player.z - G.z) < G.r1 + 95;      // the player sees the ring: that is where the cars should be
    for (let i = 0; i < lanes.length; i++) { const q = lanes[i], d = Math.hypot(q.mx - player.x, q.mz - player.z); if (d - q.rad > FAR + 12 || d + q.rad < 20) continue; NUM[BUSY] += q.L * min(1, q.pull) * max(0, min(1, (FAR + q.rad - d) / (2 * q.rad + 1))); total += q.pull * Math.min(q.L, 220) * (round1 && q.toArm >= 0 ? 2.6 : 1); cum[nearN] = total; nearLane[nearN++] = i; }
    // the far ends of the streets the player stands in: from there cars may come although he looks that way (at 180 m a car is a few pixels high)
    endN = 0;
    for (let q = 0; q < nearN; q++) {
      const L = lanes[nearLane[q]], step = max(1, Math.round(5 / L.ds)); if (L.pull < 0.3) continue;
      for (let k = Math.ceil(8 / L.ds); k * L.ds < L.stopS - 20 && endN < ENDS; k += step) {
        const dx = L.X[k] - player.x, dz = L.Z[k] - player.z, r = sqrt(dx * dx + dz * dz); if (r < 178 || r > FAR) continue;
        if (-(L.TX[k] * dx + L.TZ[k] * dz) / r > 0.9 && abs(L.TX[k] * dz - L.TZ[k] * dx) < 32) { endLane[endN] = nearLane[q]; endAt[endN++] = k * L.ds; }
      }
    }
    // ... and the avenues of the ring he stands in
    if (G) for (const A of G.arms) { const ax = A.x - G.x, az = A.z - G.z, l = Math.hypot(ax, az) || 1, dx = player.x - G.x, dz = player.z - G.z, along = (dx * ax + dz * az) / l; A.seen = along > G.r1 && along < 330 && abs(dz * ax - dx * az) / l < 26 ? 3.2 : 1; }
  }
  const mix = o.mix || [30, 20, 13, 20, 8, 7, 0, 0]; let mixTot = 0; for (const m of mix) mixTot += m;
  // ZMAX the hardest braking asked of the car in think(); JAM, CLOCK, LASTX, LASTZ state of step(); GAPV, DV, VI what meet() reads (gap, closing speed,
  // own speed); PD, LT the distance and the offset pathPt() reads; ROOM what roomIn() found; PVX, PVZ the player's speed, PST how long the player has stood still
  const NUM = new Float64Array(30), ZMAX = 0, JAM = 1, CLOCK = 2, LASTX = 3, LASTZ = 4, GAPV = 5, DV = 6, VI = 7, PD = 8, LT = 9, ROOM = 10, PVX = 11, PVZ = 12, PST = 13, LOOK = 14, AD = 15, AS = 16, V0 = 17, SF = 18, SL = 19, LA = 20, LB = 21, LG = 22, LD = 23, KT = 24, TP = 25, AL = 26, SD = 27, TT = 28, BUSY = 29; NUM[LASTX] = NUM[LASTZ] = 1e9;
  let started = false, frame = 0, round1 = false, TRM = null;            // TRM: the trams of this step (js/world/traffic_trams.js), or null
  const HP = new Float64Array(2), ENDS = 96, endLane = new Int16Array(ENDS), endAt = new Float32Array(ENDS); let endN = 0, reach = FAR;      // reach: how far from the player cars are brought in; with few of them (night, a weak phone) they stay nearer
  /** Can the player not see car i just now? */
  function unseen(i, player) { if (!o.hidden) return true; HP[0] = px[i]; HP[1] = pz[i]; return o.hidden(HP, player); }
  
  // ================================================================================================ where a car is
  /** The point NUM[PD] metres along segment S, NUM[LT] to the right of it. */
  function onSeg(S, out) {
    const f = NUM[PD] / S.ds; let i = f < 0 ? 0 : f | 0; if (i >= S.n) i = S.n - 1; const t = f - i, tc = t < 0 ? 0 : t > 1 ? 1 : t, q = NUM[LT];
    out.x = S.X[i] + (S.X[i + 1] - S.X[i]) * t; out.z = S.Z[i] + (S.Z[i + 1] - S.Z[i]) * t; out.y = S.Y[i] + (S.Y[i + 1] - S.Y[i]) * tc;
    if (q !== 0) { out.x -= (S.TZ[i] + (S.TZ[i + 1] - S.TZ[i]) * tc) * q; out.z += (S.TX[i] + (S.TX[i + 1] - S.TX[i]) * tc) * q; }
  }
  /** A place on the ring: radius r, angle ph. */
  function onRing(r, ph, out) { out.x = G.x + r * Math.cos(ph); out.z = G.z - r * Math.sin(ph); out.y = heightAt(out.x, out.z); }
  /** A point of car i's way, NUM[PD] metres from its middle (the way runs back over the segments it came from and on over the next ones), NUM[LT] to the right. */
  function pathPt(i, out) {
    let d = NUM[PD], S = segs[seg[i]];
    if (S.ring) {
      const back = rs[i] + d;
      if (d < 0 && back < 0 && p1[i] >= 0) { S = segs[p1[i]]; NUM[PD] = S.L + back; NUM[LT] += rr[i] - rsl[i] * rs[i] - S.r; onSeg(S, out); return; }
      const go = rgo[i] * rr[i];
      if (d > go && hold[i] >= 0) { S = segs[hold[i]]; d -= go; NUM[LT] += rr[i] + rsl[i] * go - S.r; if (d > S.L) { d -= S.L; S = segs[S.target]; } NUM[PD] = d; onSeg(S, out); return; }
      const r = rr[i] + rsl[i] * d; onRing(r + NUM[LT], rp[i] + d / (0.5 * (r + rr[i])), out); return;
    }
    d += s[i];
    if (d < 0) {
      const q1 = p1[i];
      if (q1 >= 0) {
        S = segs[q1];
        if (S.ring) { const X = segs[seg[i]]; onRing(X.r + X.slope * d + NUM[LT], X.ph + d / X.r, out); return; }      // it has just left the ring: its tail is still on it
        d += S.L; if (d < 0 && p2[i] >= 0) { S = segs[p2[i]]; if (S.ring) { const X = segs[q1]; onRing(X.r + X.slope * d + NUM[LT], X.ph + d / X.r, out); return; } d += S.L; }
      }
    } else if (d > S.L && nxt[i] >= 0) {
      d -= S.L; const N = segs[nxt[i]];
      if (N.ring) { onRing(S.r + S.slope * d + NUM[LT], S.ph + d / S.r, out); return; }
      if (d > N.L && N.conn) { if (N.ringIn !== undefined) { d -= N.L; onRing(N.r + N.slope * d + NUM[LT], N.ph + d / N.r, out); return; } d -= N.L; S = segs[N.target]; } else S = N;
    }
    NUM[PD] = d; onSeg(S, out);
  }
  /** Where the car stands: front and rear axle on its way, each with its own offset. */
  function poseAt(i, P) {
    NUM[PD] = zf[i]; NUM[LT] = lat[i]; pathPt(i, _a); NUM[PD] = zr[i]; NUM[LT] = latR[i]; pathPt(i, _b);
    let dx = _a.x - _b.x, dy = _a.y - _b.y, dz = _a.z - _b.z; const l = sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
    const k = -zr[i]; P.x = _b.x + dx * k; P.y = _b.y + dy * k; P.z = _b.z + dz * k; P.fx = dx; P.fy = dy; P.fz = dz;
  }
  function setPose(i, P) { px[i] = P.x; py[i] = P.y; pz[i] = P.z; fx[i] = P.fx; fy[i] = P.fy; fz[i] = P.fz; const l = sqrt(P.fx * P.fx + P.fz * P.fz) || 1; gx[i] = P.fx / l; gz[i] = P.fz / l; }
  /** How sharply car i can steer at its speed: NUM[KT] the bend (1 / radius), NUM[TP] how far it may turn away from its lane (slope). */
  function nimble(i) { const vi = v[i], k = kind[i] === BUS ? 0.09 : 0.18, kv = 2.4 / (vi * vi + 0.01); NUM[KT] = kv < k ? kv : k; const top = 1.6 / (vi > 0.1 ? vi : 0.1), t = segs[seg[i]].ring ? 0.32 : 0.1; NUM[TP] = top > 0.75 ? 0.75 : top < t ? t : top; }
  /** Drive NUM[LD] metres on: the front axle is NUM[LA] beside the middle of the lane, moves away from it by NUM[LB] per metre and wants to be at NUM[LG]. */
  function glide() {
    const rem = NUM[LG] - NUM[LA], a = rem < 0 ? -rem : rem, q = sqrt(1.3 * NUM[KT] * a), d = NUM[LD]; let want = q < NUM[TP] ? q : NUM[TP]; if (want > a * 0.6) want = a * 0.6; if (rem < 0) want = -want;
    const f = NUM[KT] * d, e = want - NUM[LB]; NUM[LB] += e > f ? f : e < -f ? -f : e; NUM[LA] += NUM[LB] * d;
  }
  /**
   * Would car i at pose P come closer than `margin` to another car? With `nose` 1 only its front half counts (a car may always pull away from one that touches
   * its tail), with 2 only its rear half (the tail that swings out), and only a step that brings the two closer together: two cars side by side can always drive on.
   */
  function touches(i, P, margin, nose) {
    const l = sqrt(P.fx * P.fx + P.fz * P.fz) || 1, hx = P.fx / l, hz = P.fz / l, al = len[i] / 2, aw = wid[i] / 2, bl = nose ? al / 2 : al, sh = nose === 2 ? -bl : nose ? bl : 0, cx = P.x + hx * sh, cz = P.z + hz * sh;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue;
      const dx = px[j] - P.x, dz = pz[j] - P.z, r = al + len[j] / 2 + 1 + margin; if (dx * dx + dz * dz > r * r) continue;
      // the widest gap between the two rectangles along their four axes, now and before the step (written out: numbers as arguments would be allocated)
      const jx = gx[j], jz = gz[j], jl = len[j] / 2, jw = wid[j] / 2; let ex = px[j] - cx, ez = pz[j] - cz, c = abs(hx * jx + hz * jz), sn = abs(hx * jz - hz * jx);
      const now = max(abs(ex * hx + ez * hz) - bl - jl * c - jw * sn, abs(ez * hx - ex * hz) - aw - jl * sn - jw * c, abs(ex * jx + ez * jz) - jl - bl * c - aw * sn, abs(ez * jx - ex * jz) - jw - bl * sn - aw * c);
      if (now >= margin) continue; if (!nose) return j;
      const qx = gx[i], qz = gz[i]; ex = px[j] - px[i] - qx * sh; ez = pz[j] - pz[i] - qz * sh; c = abs(qx * jx + qz * jz); sn = abs(qx * jz - qz * jx);
      const old = max(abs(ex * qx + ez * qz) - bl - jl * c - jw * sn, abs(ez * qx - ex * qz) - aw - jl * sn - jw * c, abs(ex * jx + ez * jz) - jl - bl * c - aw * sn, abs(ez * jx - ex * jz) - jw - bl * sn - aw * c);
      if (now < old - 1e-5) return j;
    }
    return -1;
  }

  // ================================================================================================ junctions
  /** The curve car i takes at the end of lane a (a curve leads to its one lane). `free`: only a curve it may take right now. */
  function pickNext(a, i, free) {
    const S = segs[a]; if (S.conn) return S.ringIn !== undefined ? RING : S.target; const n = S.outs.length; if (!n) return -1;
    let tot = 0, pick = -1, last = -1;
    // away from the player, a way that leads towards his part of town is taken more often than one that leads off: the few cars there are should drive where somebody sees them
    const hx = nearX - S.X[S.n], hz = nearZ - S.Z[S.n], hl = sqrt(hx * hx + hz * hz), home = hl > 70 && hl < 1e6;
    for (let pass = 0; pass < 2; pass++) {
      let u = pass ? R() * tot : 0;
      for (let k = 0; k < n; k++) {
        const c = S.outs[k], C = segs[c]; let w = S.outW[k] - (k ? S.outW[k - 1] : 0);
        if (home) { const T = C.ringIn === undefined ? segs[C.target] : C, ex = T.X[T.n] - S.X[S.n], ez = T.Z[T.n] - S.Z[S.n], q = (ex * hx + ez * hz) / (hl * (sqrt(ex * ex + ez * ez) + 1)); w *= q > 0 ? 1 + 1.6 * q : 1 + 0.65 * q; }
        if (C.ringIn === undefined) {
          const T = segs[C.target], to = T.to;
          if (to === S.from || to === been[i * 3] || to === been[i * 3 + 1] || to === been[i * 3 + 2]) w *= 0.03;      // not back where it came from
          if (blocked[C.target] > 0) w *= 0.02;                                                   // somebody stands in that street and the cars there cannot pass
          // a bus never takes a curve that is closed to it (see busWays in traffic_net.js), and keeps to wide curves and off lanes it would not fit on
          if (kind[i] === BUS) { if (C.noBus) w = 0; else if (T.stopS < 26 && !T.exit) w *= 0.0005; else if (C.tight) w *= 0.01; }
        } else if (kind[i] === BUS) w = 0;
        if (free && (c === nxt[i] || !mayTake(i, c))) w = 0;
        if (!pass) tot += w; else if (w > 0) { last = c; if ((u -= w) < 0) { pick = c; break; } }
      }
      if (!pass && tot <= 0) {
        if (free) return -1;
        // no curve has a weight: any will do (for a bus: any that is open to it)
        let m = 0; for (let k = 0; k < n; k++) if (kind[i] !== BUS || !segs[S.outs[k]].noBus) m++;
        if (!m) return S.outs[(R() * n) | 0];
        let r = (R() * m) | 0; for (let k = 0; k < n; k++) if ((kind[i] !== BUS || !segs[S.outs[k]].noBus) && r-- === 0) return S.outs[k];
      }
    }
    return pick >= 0 ? pick : free ? -1 : last >= 0 ? last : S.outs[n - 1];
  }
  const blocked = new Float32Array(segs.length);          // > 0: the player has held up a car on this lane for a while (seconds this mark still counts)
  const busIn = new Int16Array(net.juncs.length + 1);     // buses on their way round a corner in each junction: such a bus has it to itself (its body sweeps wide)
  function wide(i, c) { const C = segs[c]; return kind[i] === BUS && C.junc >= 0 && (C.turn !== 0 || C.tight); }
  function release(i) { const h = hold[i]; if (h >= 0) { segs[h].held--; if (wide(i, h)) busIn[segs[h].junc]--; hold[i] = -1; } reqT[i] = -1; holdT[i] = 0; }
  function grab(i, c) { hold[i] = c; segs[c].held++; holdT[i] = 0; if (wide(i, c)) busIn[segs[c].junc]++; }
  function remove(i) { release(i); if (seg[i] === RING) st.ringN--; alive[i] = 0; st.n--; }

  /** Free length at the start of lane B for car i, into NUM[ROOM]: up to the last car on it, less the cars that are already on their way in. */
  let roomCar = -1, denyBy = -1, denyWhy = 3;
  function roomIn(B, i) {
    let rear = B.exit ? max(B.L, 40) : B.L, pending = 0, empty = true; const b = B.id; roomCar = -1;
    for (let k = 0; k < CAP; k++) {
      if (!alive[k] || k === i) continue;
      if (seg[k] === b) { const r = s[k] - len[k] / 2; if (r < rear) { rear = r; roomCar = k; } empty = false; }
      else if (p1[k] === b && s[k] - len[k] / 2 < 0) { const r = B.L + s[k] - len[k] / 2; if (r < rear) { rear = r; roomCar = k; } empty = false; }
      else if ((segs[seg[k]].conn && segs[seg[k]].target === b) || (hold[k] >= 0 && segs[hold[k]].target === b)) { pending += len[k] + GAP + 0.5; empty = false; if (roomCar < 0) roomCar = k; }
      else if (segs[seg[k]].row === B.row && s[k] - len[k] / 2 < rear && abs(segs[seg[k]].off + lat[k] - B.off) < (wid[i] + wid[k]) / 2 + 0.1) { const r = s[k] - len[k] / 2; if (r < rear) { rear = r; roomCar = k; } empty = false; }      // half out of the lane beside it
    }
    NUM[ROOM] = empty ? 1e3 : rear - pending - B.keep;     // an empty lane takes a car even if it is shorter than the car
  }
  function lightOf(S) { return S.ctrl >= 0 ? ctrls[S.ctrl].state[S.grp] : 0; }
  /** May car i take curve c now? If not, denyWhy says why (7 no room behind the junction, 8 a crossing car, 3 somebody else's turn) and denyBy which car is in the way. */
  function mayTake(i, c) {
    const C = segs[c]; denyBy = -1;
    if (C.ringIn !== undefined) return mayEnter(i, c);
    if (TRM && C.rails) for (let k = 0; k < C.rails.length; k++) { NUM[LD] = segs[seg[i]].L - s[i] + C.rails[k][1] + len[i] / 2 + 0.6; timeFor(i); if (tramDue(C.rails[k])) { denyWhy = 10; return false; } }
    if (busIn[C.junc] > 0 || wide(i, c)) {
      const cs = net.juncs[C.junc].conns;
      for (let k = 0; k < cs.length; k++) if (segs[cs[k]].held > 0) { denyWhy = 8; for (let q = 0; q < CAP; q++) if (alive[q] && q !== i && hold[q] === cs[k]) { denyBy = q; break; } if (denyBy >= 0) return false; }
    }
    // a curve that crosses this one is in the way until its car has driven past the place where they cross; one that leads into the same lane until its car is
    // so far ahead that this one can follow it (think() then keeps the distance, although they are on two curves)
    const mineTo = segs[seg[i]].L - s[i] + C.L;
    for (let k = 0; k < C.conf.length; k++) {
      const x = C.conf[k], X = segs[x]; if (X.held <= 0) continue; const same = X.target === C.target;
      for (let q = 0; q < CAP; q++) {
        if (!alive[q] || q === i || hold[q] !== x) continue; const at = seg[q] === x ? s[q] : seg[q] === X.target ? X.L + s[q] : -1;
        if (at >= 0 && kind[q] !== BUS && (same ? X.L > 16 && C.L > 16 && v[q] > 2 && mineTo - (X.L - at) > (len[q] + len[i]) / 2 + 7 : at > C.till[k] + max(0, len[q] / 2 - 2.55))) continue;
        denyWhy = 8; denyBy = q; return false;
      }
    }
    roomIn(segs[C.target], i); if (NUM[ROOM] < len[i] + GAP + 0.5) { denyWhy = 7; denyBy = roomCar; return false; }
    denyWhy = 3;
    // whoever has waited long for a curve that crosses this one goes first: nothing new is let in before it
    // (unless it waits for room in another lane: then it would hold everybody up for nothing; after a very long wait
    // the junction is kept free for it all the same, or a side road behind a busy one would never empty)
    for (let k = 0; k < CAP; k++) {
      if (!alive[k] || k === i || hold[k] >= 0 || reqT[k] < 0 || reqT[k] >= reqT[i] || st.T - reqT[k] < 8 || mute[k] > st.T) continue;
      const w = nxt[k]; if (w < 0 || !segs[w].conn || segs[w].junc !== C.junc || segs[w].target === undefined || (C.conf.indexOf(w) < 0 && segs[w].target !== C.target && !wide(k, w))) continue;
      const lk = lightOf(segs[seg[k]]); if (lk === 2 || (lk === 1 && segs[seg[k]].stopS - s[k] - len[k] / 2 > 1) || why[k] === 1 || (why[k] >= 4 && why[k] <= 6) || why[k] === 10) continue;      // (it is not the junction that holds that one up)
      const waited = st.T - reqT[k];
      let first = segs[w].target === C.target || (waited > 24 && waited < 100);
      if (!first) { roomIn(segs[segs[w].target], k); first = NUM[ROOM] >= len[k] + GAP + 0.5; }
      if (first) { denyBy = k; return false; }
    }
    return true;
  }

  // ================================================================================================ trams
  /** How long does car i need for the next NUM[LD] metres? Into NUM[TT], with a second to spare. */
  function timeFor(i) { const vi = v[i], D = max(0, NUM[LD]), e = sqrt(vi * vi + 3 * D), top = max(3, segs[seg[i]].lim[0] || 6); NUM[TT] = D / max(1.6, (vi + (e < top ? e : max(top, vi))) / 2) + 1.1; }
  /** Does a tram get to the place z (see tracks() in traffic_net.js) within NUM[TT] seconds, or stand on it? One that is held up by a car itself does not count. */
  function tramDue(z) {
    const up = z[2], D = TRM;
    for (let t = 0; t < D.m; t++) {
      const hx = D.ax[t], hz = D.az[t], qx = hx - up[0], qz = hz - up[1]; if (qx * qx + qz * qz > 12100) continue;
      const go = max(0, NUM[TT] - D.wt[t]), reach = D.jam[t] > 2.5 ? -1 : min(7.5 * go, D.v[t] * go + 0.55 * go * go) + 2.5;
      for (let k = 0; k < up.length; k += 3) {
        const d = up[k + 2]; if (d > reach && d > 0) continue;
        if (d <= reach) { const ex = hx - up[k], ez = hz - up[k + 1]; if (ex * ex + ez * ez < 2.6) return true; }
        if (d === 0) for (let b = t * 3; b < t * 3 + 3; b++) { const ex = up[k] - D.x[b], ez = up[k + 1] - D.z[b]; if (abs(ex * D.hx[b] + ez * D.hz[b]) < D.hl[b] + 1.3 && abs(ez * D.hx[b] - ex * D.hz[b]) < 1.3) return true; }
      }
    }
    return false;
  }
  /** Tracks ahead on segment S, on which car i's bumper is at `front`: the tram goes first. */
  function railsAhead(i, S, front) {
    const vi = v[i];
    for (let k = 0; k < S.rails.length; k++) {
      const z = S.rails[k], gap = z[0] - front - 0.4; if (gap < -0.9 || gap > vi * vi / 5 + 14 || (gap < vi * vi / 11 && vi > 1.5)) continue;
      NUM[LD] = gap + 0.4 + z[1] - z[0] + len[i] + 0.6; timeFor(i); if (tramDue(z)) { NUM[GAPV] = max(0, gap); NUM[DV] = vi; meet(1, 10, -1); }
    }
  }
  /** Would the step to pose P bring car i into a tram, or deeper into one? */
  function intoTram(i, P) {
    const l = sqrt(P.fx * P.fx + P.fz * P.fz) || 1, hx = P.fx / l, hz = P.fz / l, al = len[i] / 2, aw = wid[i] / 2, D = TRM;
    for (let b = 0; b < D.n; b++) {
      let ex = D.x[b] - P.x, ez = D.z[b] - P.z; if (ex * ex + ez * ez > 160) continue; const jx = D.hx[b], jz = D.hz[b], jl = D.hl[b], jw = 1.22; let c = abs(hx * jx + hz * jz), sn = abs(hx * jz - hz * jx);
      const now = max(abs(ex * hx + ez * hz) - al - jl * c - jw * sn, abs(ez * hx - ex * hz) - aw - jl * sn - jw * c, abs(ex * jx + ez * jz) - jl - al * c - aw * sn, abs(ez * jx - ex * jz) - jw - al * sn - aw * c); if (now > 0.04) continue;
      const qx = gx[i], qz = gz[i]; ex = D.x[b] - px[i]; ez = D.z[b] - pz[i]; c = abs(qx * jx + qz * jz); sn = abs(qx * jz - qz * jx);
      const old = max(abs(ex * qx + ez * qz) - al - jl * c - jw * sn, abs(ez * qx - ex * qz) - aw - jl * sn - jw * c, abs(ex * jx + ez * jz) - jl - al * c - aw * sn, abs(ez * jx - ex * jz) - jw - al * sn - aw * c); if (now < old - 1e-5) return true;
    }
    return false;
  }

  // ================================================================================================ the ring
  /** The angle from b to a, between -PI and PI. */
  function turnTo(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; }
  /**
   * May car i drive onto the ring by way c? It has the right of way: a car on the ring that can still stop will stop. It waits only for a car that is already
   * on the stretch it needs, or too close to it to stop, and lets one go that has stood before this way in for long.
   */
  function mayEnter(i, c) {
    const C = segs[c]; denyWhy = 8;
    if (st.ringN >= (o.ringMax || 22)) { denyWhy = 7; return false; }
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue; const S = segs[seg[j]]; let r = 0, ph = 0, sl = 0;
      if (S.ring) { r = rr[j]; ph = rp[j]; sl = rsl[j]; }
      else if (S.ringIn !== undefined && S.ringIn !== C.ringIn) { const dx = px[j] - G.x, dz = pz[j] - G.z; r = sqrt(dx * dx + dz * dz); ph = Math.atan2(-dz, dx); }
      else continue;
      const g0 = turnTo(C.sweep0, ph) * r - len[j] / 2, g1 = turnTo(C.sweep1, ph) * r + len[j] / 2;
      if (g1 < 0 || g0 > 40) continue;
      if (S.ring && hold[j] >= 0 && rgo[j] * r < g0) continue;                                  // it leaves the ring before
      const re = sl > 0 ? r + sl * max(0, g0) : r; if (re < C.r - 2.5) continue;                 // it stays further in
      if (g0 > v[j] * v[j] / 5.2 + 2.5) { if (yieldT[j] > 5 && yc[j] === c) { denyWhy = 3; denyBy = j; return false; } continue; }
      denyBy = j; return false;
    }
    return true;
  }
  /** Choose where car i leaves the ring: an avenue between a sixth of the ring and nearly all of it ahead, and one of its lanes. */
  function pickExit(i, arm, least) {
    let tot = 0, pick = -1;
    for (let pass = 0; pass < 2; pass++) {
      let u = pass ? R() * tot : 0;
      for (const A of G.arms) {
        if (!A.outs.length) continue; let d = (segs[A.outs[0]].ph - rp[i]) % TAU; if (d < 0) d += TAU; if (d < least) continue;
        const w = Math.pow(A.pull + 0.05, 0.6) * (A.seen || 1) * (round1 ? (d < 1.1 ? 0.12 : d < 2.6 ? 0.4 : d < 5.4 ? 1.7 : 1) : A.id === arm ? 0.12 : d < 1.1 ? 0.4 : d > 5 ? 0.5 : 1);      // (seen from near by, most cars drive half way round and more)
        if (!pass) tot += w; else if ((u -= w) <= 0) { pick = A.id; break; }
      }
    }
    if (pick < 0) { let bd = 1e9; for (const A of G.arms) if (A.outs.length) { let d = (segs[A.outs[0]].ph - rp[i]) % TAU; if (d < least) d += TAU; if (d < bd) { bd = d; pick = A.id; } } }
    const outs = G.arms[pick].outs; let k = 0; while (k < outs.length - 1 && R() < 0.5) k++;
    rx[i] = outs[k]; aim(i);
  }
  /** How far it still is to the way out. */
  function aim(i) { let d = (segs[rx[i]].ph - rp[i]) % TAU; if (d < 0) d += TAU; rgo[i] = d; }
  /** Drive on to the next avenue instead. */
  function nextExit(i) {
    let best = -1, bd = 1e9; const now = segs[rx[i]].ringOut;
    for (const A of G.arms) { if (!A.outs.length || A.id === now) continue; let d = (segs[A.outs[0]].ph - rp[i]) % TAU; if (d < 0.3) d += TAU; if (d < bd) { bd = d; best = A.id; } }
    if (best >= 0) { const outs = G.arms[best].outs; rx[i] = outs[(R() * min(2, outs.length)) | 0]; } st.ringPast++; aim(i); if (rgo[i] < 0.2) rgo[i] += TAU;
  }
  function comeIn(i, C, over) { seg[i] = RING; s[i] = 0; rs[i] = over; rr[i] = C.r + lat[i]; latR[i] -= lat[i]; lat[i] = latS[i] = latT[i] = 0; rsl[i] = C.slope; rp[i] = C.ph + over / C.r; nxt[i] = -1; rmin[i] = G.r0 + 2.6 + R() * 13; yieldT[i] = 0; st.ringN++; st.ringIn++; pickExit(i, C.ringIn, 0.42); }

  // ================================================================================================ what a car does next
  let zWhy = 0, zLead = -1;
  /**
   * One thing ahead: how hard it asks the car to brake. NUM[GAPV] metres ahead, closing at NUM[DV] m/s, own speed NUM[VI].
   * what: 0 a car (2 m + 1 s), 1 a stop line (0.6 m + 0.3 s), 2 somebody on foot (1.2 m + 0.2 s), 3 a car on the ring (1.4 m + 0.6 s). w: the reason, j: the car or -1.
   */
  function meet(what, w, j) {
    const vi = NUM[VI], gap = NUM[GAPV], s0 = what === 0 ? GAP : what === 1 ? 0.6 : what === 2 ? 1.2 : 1.4, th = what === 0 ? HEADWAY : what === 1 ? 0.3 : what === 2 ? 0.2 : 0.6;
    const want = s0 + max(0, vi * th + vi * NUM[DV] / (2 * sqrt(A_MAX * B_COMF))), g = gap < 0.05 ? 0.05 : gap, z = (want / g) * (want / g);
    if (z > NUM[ZMAX]) { NUM[ZMAX] = z; zWhy = w; zLead = j; }
  }
  /** Somebody on foot on car i's way from the stop line of lane a to 9 m behind it (through its next curve)? 4 the player, 5 somebody else, 0 nobody. */
  function footAhead(i, player, W) {
    const A = segs[seg[i]], half = wid[i] / 2 + 0.3, rp2 = (half + 0.3) * (half + 0.3), wn = W ? W.n : 0;
    let got = 0;
    for (let d = 0.6; d < 9.7 && got !== 4; d += 1.5) {
      NUM[PD] = A.stopS - s[i] + d; NUM[LT] = 0; pathPt(i, _c);
      const ex = player.x - _c.x, ez = player.z - _c.z; if (ex * ex + ez * ez < rp2) { got = 4; break; }
      if (!got) for (let w = 0; w < wn; w++) { const ax = W.x[w] - _c.x, az = W.z[w] - _c.z, r = half + W.r[w]; if (ax * ax + az * az < r * r) { got = 5; break; } }
    }
    return got;
  }
  const who = new Int16Array(24);
  /** The people within `reach` metres of car i, into who. */
  function crowd(i, W, reach) { let n = 0; if (W) { const r2 = reach * reach, x = px[i], z = pz[i]; for (let w = 0; w < W.n && n < 24; w++) { const dx = W.x[w] - x, dz = W.z[w] - z; if (dx * dx + dz * dz < r2) who[n++] = w; } } return n; }
  /**
   * People and trams on the way ahead, along the way the car will really take (it may be steering round somebody). The player is also looked for where he will be
   * when the car gets there, so a car brakes for somebody who steps off the kerb in front of it, and it stops well short of somebody who stands in the road: from
   * there it can still drive round him. Sets the braking they ask for; true when the player is close in front.
   */
  function peopleAhead(i, player, W) {
    const vi = v[i], dxp = player.x - px[i], dzp = player.z - pz[i], far = dxp * dxp + dzp * dzp > 40 * 40; if (!TRM && !(W && W.n) && far) return false;
    const front = len[i] / 2, over = front - zf[i], look = vi * vi / (2 * B_COMF) + 7, half = wid[i] / 2 + (stand[i] > 6 ? 0.12 : 0.3), creep = pedT[i] > 12, n = Math.ceil(look / 1.4), wn = crowd(i, W, look + front + 2), onR = segs[seg[i]].ring, go = onR && hold[i] >= 0 ? rgo[i] * rr[i] : 1e9;
    let dPl = 1e9, dWk = 1e9, dTr = 1e9, vWk = 0, vTr = 0, last = 0;
    nimble(i); NUM[LD] = 1.4; if (onR) { NUM[LA] = rr[i]; NUM[LB] = rsl[i]; NUM[LG] = rt[i]; } else { NUM[LA] = lat[i]; NUM[LB] = latS[i]; NUM[LG] = latT[i]; }
    for (let k = 0; k <= n && k * 1.4 < min(dPl, dWk, dTr) + 1.4; k++) {
      const d = k * 1.4, at = front + d; if (k) glide();
      if (onR) { if (at <= go) last = NUM[LA] + NUM[LB] * over - rr[i] - rsl[i] * at; NUM[LT] = last; } else NUM[LT] = NUM[LA] + NUM[LB] * over;
      NUM[PD] = at; pathPt(i, _c);
      if (dPl === 1e9 && !far) {
        const r = half + 0.3; let ex = player.x - _c.x, ez = player.z - _c.z;
        if (ex * ex + ez * ez < r * r) dPl = max(0, d - 0.3);
        else { const t = min(1.5, d / max(2, vi)); ex += NUM[PVX] * t; ez += NUM[PVZ] * t; if (ex * ex + ez * ez < r * r && d > 1) dPl = max(0.6, d - 0.6); }
      }
      if (dWk === 1e9 && wn && !(creep && d > 1.5)) for (let q = 0; q < wn; q++) {
        const w = who[q], ex = W.x[w] - _c.x, ez = W.z[w] - _c.z, r = creep ? half - 0.2 + W.r[w] * 0.6 : half + W.r[w];
        if (ex * ex + ez * ez < r * r) { dWk = max(0, d - 0.25); vWk = max(0, W.vx[w] * gx[i] + W.vz[w] * gz[i]); break; }
      }
      if (dTr === 1e9 && TRM && !onR) for (let w = 0; w < TRM.n; w++) {
        const ex = _c.x - TRM.x[w], ez = _c.z - TRM.z[w]; if (ex * ex + ez * ez > 64) continue;
        if (abs(ex * TRM.hx[w] + ez * TRM.hz[w]) < TRM.hl[w] + 0.5 && abs(ez * TRM.hx[w] - ex * TRM.hz[w]) < 1.3 + wid[i] / 2) { dTr = max(0, d - 0.5); const t = (w / 3) | 0; vTr = max(0, TRM.v[t] * (TRM.dx[t] * gx[i] + TRM.dz[t] * gz[i])); break; }
      }
    }
    if (dPl < 1e9) { const keep = NUM[PST] < 0.7 ? 0 : min(4.2, (NUM[PST] - 0.7) * 4), soft = min(dPl, vi * vi / 8); NUM[GAPV] = max(dPl - keep, soft); NUM[DV] = vi; meet(2, 4, -1); }
    if (dWk < 1e9) { NUM[GAPV] = dWk; NUM[DV] = vi - vWk; meet(2, 5, -1); }
    if (dTr < 1e9) { NUM[GAPV] = dTr; NUM[DV] = vi - vTr; meet(0, 10, -1); }
    if (creep && NUM[V0] > 1) NUM[V0] = 1;
    return dPl < 7;
  }
  /** Bodies on the way ahead, wherever they came from: for cars on the ring and on the ways into and out of it, where lanes say nothing. */
  function bodiesAhead(i) {
    const vi = v[i], front = len[i] / 2, look = vi * vi / 5 + 6, tight = stuckT[i] > 3 ? 0.06 : 0.3, wi = wid[i] / 2;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue; const S = segs[seg[j]];
      if (!S.ring && S.ringIn === undefined && S.ringOut === undefined && !(S.fromArm >= 0 && s[j] < 14)) continue;
      const dx = px[j] - px[i], dz = pz[j] - pz[i], reach = look + front + len[j]; if (dx * dx + dz * dz > reach * reach) continue;
      if (dx * gx[i] + dz * gz[i] < -front) continue;                                       // behind
      const hl = len[j] / 2 + 0.15, hw = wid[j] / 2 + wi + tight, jx = gx[j], jz = gz[j];
      for (let d = 0.2; d < look; d += 1.3) {
        NUM[PD] = front + d; NUM[LT] = 0; pathPt(i, _c); const ex = _c.x - px[j], ez = _c.z - pz[j];
        if (abs(ex * jx + ez * jz) < hl && abs(ez * jx - ex * jz) < hw) { NUM[GAPV] = max(0, d - 0.3); NUM[DV] = vi - max(0, v[j] * (jx * gx[i] + jz * gz[i])); meet(3, 1, j); break; }
      }
    }
  }
  /** Zebras ahead on lane A: stop before one while somebody is on it, and rather before than on it when the cars behind it stand. */
  function zebrasAhead(i, A, front, player, W) {
    const vi = v[i];
    for (let k = 0; k < A.zones.length; k++) {
      const z = A.zones[k], gap = z[0] - front; if (gap < -0.6 || gap > vi * vi / 5 + 12) continue;
      const Z = net.zebras[z[2]], can = gap > vi * vi / 11;
      if (can) {
        let w = 0; const ex = player.x - Z.ax, ez = player.z - Z.az, u = ex * Z.ux + ez * Z.uz, q = abs(ez * Z.ux - ex * Z.uz);
        if (q < Z.hw + 0.4 && u > -0.7 && u < Z.len + 0.7 && NUM[PST] < 4) w = 4;
        if (!w && W) for (let j = 0; j < W.n; j++) { const ax = W.x[j] - Z.ax, az = W.z[j] - Z.az, uu = ax * Z.ux + az * Z.uz; if (uu < 0.2 || uu > Z.len - 0.2 || abs(az * Z.ux - ax * Z.uz) > Z.hw + 0.3) continue; const mx = W.x[j] - px[i], mz = W.z[j] - pz[i]; if (abs(mz * gx[i] - mx * gz[i]) < 4.5) { w = 5; break; } }
        if (w && pedT[i] < 14) { NUM[GAPV] = max(0, gap); NUM[DV] = vi; meet(1, w, -1); }
      }
      keepClear(i, A, z, gap);
    }
  }
  /** A zebra or a track `gap` metres ahead on lane A: when there is no room behind it for car i, it waits before it. */
  function keepClear(i, A, z, gap) {
    let rear = 1e9, vr = 9, who = -1;
    for (let j = 0; j < CAP; j++) if (alive[j] && j !== i && seg[j] === seg[i] && s[j] > s[i]) { const r = s[j] - len[j] / 2; if (r < rear) { rear = r; vr = v[j]; who = j; } }
    if (vr < 1.5 && rear < z[1] + len[i] + 1.2 && rear > z[0]) { NUM[GAPV] = max(0, gap); NUM[DV] = v[i]; meet(1, 1, who); }
    else if (who < 0 && A.stopS < A.L - 0.5 && A.stopS - z[1] < len[i] && A.stopS > z[1] + 0.5 && lightOf(A) !== 0) { NUM[GAPV] = max(0, gap); NUM[DV] = v[i]; meet(1, 2, -1); }
  }
  /** Intelligent driver model: from what think() found to an acceleration; then the timers, the horn and the lamps. */
  function decide(i, dt, mine, turn) {
    const vi = v[i], r = vi / max(NUM[V0], 0.3), r2 = r * r, z = NUM[ZMAX], want = A_MAX * (1 - r2 * r2 - z);
    acc[i] = want < -B_HARD ? -B_HARD : want > A_MAX ? A_MAX : want;
    why[i] = knot[i] ? knot[i] : z > 0.6 ? zWhy : 0; lead[i] = why[i] === zWhy ? zLead : why[i] === 6 ? hitBy[i] : -1;
    const still = vi < 0.15;
    // waiting behind walkers; held up by the player (a honk after 3 s, again every 6 s)
    pedT[i] = (still || pedT[i] > 12) && why[i] === 5 ? pedT[i] + dt : max(0, pedT[i] > 12 ? pedT[i] - dt * 6 : 0);
    if (still && why[i] === 4 && (mine || knot[i] === 4)) {
      blockT[i] += dt; if (blockT[i] > 3) { blockT[i] = -3; st.honks++; st.honkX = px[i]; st.honkZ = pz[i]; } if (stand[i] < 60) stand[i] += dt;
      if (stand[i] > 4 && seg[i] !== RING) blocked[seg[i]] = 5;
    } else { if (blockT[i] > 0 || !still) blockT[i] = 0; if (!still || why[i] !== 4) stand[i] = 0; }
    brake[i] = acc[i] < -0.7 || (still && z > 0.5) ? 1 : 0;
    ind[i] = turn !== 0 ? turn : lat[i] > 0.7 && latT[i] < lat[i] - 0.3 ? 1 : lat[i] < -0.7 && latT[i] > lat[i] + 0.3 ? -1 : 0;
  }
  const stand = F(), held = F();                        // how long the player has held this car up; how long it has stood for his sake, be it behind others
  const pass = U8();                                    // 1: it is on its way round something, and the way is clear (see plan)

  /** What car i does next on a lane or a curve: its acceleration, and its claim on the junction ahead. */
  function think(i, dt, player, W) {
    const a = seg[i], A = segs[a], b = nxt[i], hl = len[i] / 2, si = s[i], vi = v[i], front = si + hl;
    const B = b >= 0 ? segs[b] : null, c = B && B.conn && B.target !== undefined ? B.target : -1, onWay = A.ringIn !== undefined || A.ringOut !== undefined;
    NUM[ZMAX] = 0; NUM[VI] = vi; zWhy = 0; zLead = -1;
    // ---- how fast the road allows; slower beside somebody it drives round
    const li = min(A.n, max(0, Math.round(si / A.ds)));
    let v0 = A.lim[li] * drv[i];
    if (B && !B.ring) v0 = min(v0, sqrt(B.lim[0] * B.lim[0] * drv[i] * drv[i] + 2 * 1.4 * max(0, A.L - si)));
    if (slow[i] > 0) v0 = min(v0, slow[i]);
    NUM[V0] = v0;
    // ---- the car ahead on my way (at the end of a lane there is no driving side by side in it: whose middle is ahead goes first)
    const lo2 = min(lat[i], latT[i]), hi2 = max(lat[i], latT[i]);
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue;
      const sj = seg[j], Sj = segs[sj], rj = s[j] - len[j] / 2; let gap = 1e9; if (Sj.ring) continue;
      if (Sj.row === A.row && A.row >= 0) {                           // the same road, the same direction: is it in my way sideways, now or where it is going?
        const sm = sj === a ? s[j] : s[j] * A.L / Sj.L;
        if (sm > si || (sm === si && j > i)) { const d = Sj.off - A.off, w = (wid[i] + wid[j]) / 2 + 0.15; if (sj === a && A.stopS - front < 7) gap = sm - len[j] / 2 - front; else if (min(lat[j], latT[j]) + d < hi2 + w && max(lat[j], latT[j]) + d > lo2 - w && !(pass[i] && v[j] < (kind[i] >= SCOOTER ? 3 : 0.6) && abs(d + lat[j] - latT[i]) > w - 0.1)) gap = sm - len[j] / 2 - front; }
      }
      else if (A.row >= 0 && Sj.row === (A.row ^ 1)) {                 // it comes the other way, and one of us is over the middle of the road
        const at = A.L - s[j] * A.L / Sj.L - si, w = (wid[i] + wid[j]) / 2 + 0.1; if (at > 0 && at < 45) { const m = -Sj.off - A.off; if (m - max(lat[j], latT[j]) < hi2 + w && m - min(lat[j], latT[j]) > lo2 - w) { NUM[GAPV] = max(0.05, at - hl - len[j] / 2 - 1); NUM[DV] = vi + v[j]; meet(0, 1, j); } }
        continue;
      }
      else if (sj === a) { if (s[j] > si) gap = rj - front; }
      else if (sj === b) gap = A.L - front + rj;
      else if (sj === c) gap = A.L - front + B.L + rj;
      else if (Sj.conn && Sj.target !== undefined && sj !== a && sj !== b) {      // it comes along another curve into the lane I am going to: who has less way left goes first, I follow
        const mine = A.conn && A.target === Sj.target ? A.L - si : hold[i] === b && B && B.conn && B.target === Sj.target ? A.L - si + B.L : -1, his = Sj.L - s[j];
        if (mine > 0 && (his < mine - 0.01 || (his < mine + 0.01 && j < i))) gap = max(0.4, mine - his - (len[i] + len[j]) / 2);
      }
      if (gap === 1e9 && rj < 0 && p1[j] >= 0) {                      // its tail is still on the segment it left
        const q = p1[j]; if (segs[q].ring) continue; const t = segs[q].L + rj;
        if (q === a) { if (t > si) { const w = (wid[i] + wid[j]) / 2 + 0.15; if (latR[j] < hi2 + w && latR[j] > lo2 - w) gap = t - front; } } else if (q === b) gap = A.L - front + t; else if (q === c) gap = A.L - front + B.L + t;
        else if (t < 0 && p2[j] >= 0 && !segs[p2[j]].ring) { const q2 = p2[j], t2 = segs[q2].L + t; if (q2 === a) { if (t2 > si) gap = t2 - front; } else if (q2 === b) gap = A.L - front + t2; }
      }
      if (gap === 1e9 && Sj.conn && Sj.from !== undefined) {          // a car on another curve out of the same lane: until the two curves part
        if (B && B.conn && Sj.from === a) { const q = B.sib.indexOf(sj); if (q >= 0 && rj < B.sibDiv[q]) gap = A.L - front + rj; }
        else if (A.conn && Sj.from === A.from && s[j] > si) { const q = A.sib.indexOf(sj); if (q >= 0 && rj < A.sibDiv[q]) gap = rj - front; }
      }
      if (gap < 1e9) { if (held[j] > 1 && gap > 4) gap = max(gap - 4, min(gap, vi * vi / 8)); NUM[GAPV] = gap; NUM[DV] = vi - v[j]; meet(0, 1, j); }      // (behind a car the player holds up: with room to drive round it)
    }
    if (onWay || (B && B.ringIn !== undefined && A.L - si < 14 && hold[i] >= 0)) bodiesAhead(i);
    // ---- the junction ahead
    let mine = false;
    if (!A.conn && B) {
      const dStop = A.stopS - front, light = lightOf(A);
      if (hold[i] >= 0) {
        // the light changed in time to stop, or it stood too long before a free junction (somebody walks past its bonnet):
        // it gives the junction back, and keeps its place in the order of who came first
        if (dStop > 0 && ((light !== 0 && dStop > (light === 1 ? max(2.8, vi * vi / 6.4 + 1) : vi * vi / 6.4 + 1)) || holdT[i] > 4 || (TRM && B.rails && dStop > vi * vi / 6.4 + 0.4 && !mayTake(i, b) && denyWhy === 10))) { const t0 = reqT[i]; if (holdT[i] > 4 && st.T - hitT[i] < 0.5) mute[i] = st.T + 5; release(i); reqT[i] = t0; }
        else if (dStop > 0 && vi < 0.3) holdT[i] += dt; else holdT[i] = 0;
      }
      if (hold[i] < 0) {
        // (who has stood at the line through the green for want of a gap clears the junction on amber, when the others stop)
        const go = light === 0 || (light === 1 && (dStop < vi * vi / 6.4 + 1 || (dStop < 2.8 && reqT[i] >= 0 && st.T - reqT[i] > 4)));
        // (the first car at a red light counts its wait from when it got there: when the light turns, who came first goes first)
        if (!go) { NUM[GAPV] = dStop; NUM[DV] = vi; meet(1, 2, -1); if (dStop > 7) reqT[i] = -1; else if (reqT[i] < 0) reqT[i] = st.T; }
        else if (mute[i] > st.T) { NUM[GAPV] = max(0.3, dStop); NUM[DV] = vi; meet(1, 6, hitBy[i]); }      // (another car stands in its way: it leaves the junction to that one)
        else if (dStop < vi * 2 + 4) {
          if (reqT[i] < 0) reqT[i] = st.T;
          let take = b;
          if (!mayTake(i, b)) {
            take = -1;
            // first at the line and no way through for a while: the driver takes another way that is free
            if (dStop < 2.5 && vi < 0.2 && A.outs.length > 1 && st.T - reqT[i] > 6 && ((st.T * 2) | 0) !== (((st.T - dt) * 2) | 0)) { take = pickNext(a, i, true); if (take >= 0) nxt[i] = take; }
          }
          // somebody on foot is on the way through the junction: the driver waits at the line and leaves the junction to the others
          // (a driver who has waited long for a gap in the crowd edges in all the same)
          const foot = take >= 0 && dStop > -1 && pedT[i] <= 12 ? footAhead(i, player, W) : 0;
          if (foot) { NUM[GAPV] = dStop > 0 ? dStop : 0; NUM[DV] = vi; meet(1, foot, -1); if (foot === 4) mine = true; }
          else if (take >= 0) grab(i, take);
          else { mayTake(i, b); NUM[GAPV] = dStop; NUM[DV] = vi; meet(1, denyWhy, denyBy === i ? -1 : denyBy); }
        }
      }
      if (A.zones) zebrasAhead(i, A, front, player, W);
    }
    if (TRM) { if (A.rails) { railsAhead(i, A, front); if (!A.conn) for (let k = 0; k < A.rails.length; k++) { const z = A.rails[k], gap = z[0] - front - 0.4; if (gap > -0.6 && gap < vi * vi / 5 + 12) keepClear(i, A, z, gap); } } if (B && B.rails && (A.conn || hold[i] >= 0)) railsAhead(i, B, front - A.L); }
    if (peopleAhead(i, player, W)) mine = true;
    const turn = A.conn ? (onWay ? -1 : A.turn) : B && B.conn && A.L - si < 32 ? (B.ringIn !== undefined ? -1 : B.turn) : 0;
    decide(i, dt, mine, turn);
  }

  /** What car i does next on the ring. */
  function thinkRing(i, dt, player, W) {
    const r = rr[i], hl = len[i] / 2, vi = v[i], X = segs[rx[i]], D = rgo[i] * r;
    NUM[ZMAX] = 0; NUM[VI] = vi; zWhy = 0; zLead = -1; NUM[V0] = 7.9 * drv[i];
    if (D < 34) NUM[V0] = min(NUM[V0], sqrt(X.lim[0] * X.lim[0] + 2 * 1.1 * max(0, D)));
    // ---- somebody comes in: stop before the stretch it needs, unless I am on it already, further in, or leave before
    let waits = false;
    for (let k = 0; k < G.ins.length; k++) {
      const C = segs[G.ins[k]]; if (C.held <= 0) continue;
      if (hold[i] === C.id) continue;
      const g = turnTo(C.sweep0, rp[i]) * r - hl; if (g < -0.7 || g > 34) continue;
      if (g + hl > D && D < 60) continue;
      const re = rsl[i] > 0 ? r + rsl[i] * max(0, g) : r; if (re < C.r - 2.5) continue;
      let who = -1; for (let j = 0; j < CAP; j++) if (alive[j] && hold[j] === C.id) { who = j; break; } if (who < 0 || who === i || (stand[who] > 2.5 && g > -0.5)) continue;
      NUM[GAPV] = max(0, g); NUM[DV] = vi; meet(1, 3, who); if (g < 6 && vi < 1) { waits = true; yc[i] = C.id; }
    }
    yieldT[i] = waits ? yieldT[i] + dt : max(0, yieldT[i] - dt * 2);
    // ---- a car further in that is about to leave cuts across my way: I stay behind it
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i || seg[j] !== RING || hold[j] < 0 || segs[hold[j]].ringOut === undefined || rr[j] > r + 0.5 || (hold[i] >= 0 && segs[hold[i]].ringOut === segs[hold[j]].ringOut)) continue;
      const g = turnTo(rp[j], rp[i]) * r - (len[i] + len[j]) / 2; if (g < -2.5 || g > 24) continue;
      NUM[GAPV] = max(0.3, g); NUM[DV] = vi - v[j]; meet(3, 1, j);
    }
    bodiesAhead(i);
    // ---- the way out: is it free, and am I far enough out?
    if (hold[i] < 0 && D < vi * vi / 5 + 9) {
      if (D > 2) {
        let best = -1, bd = 1.9; const outs = G.arms[X.ringOut].outs, at = r + rsl[i] * D;
        for (let k = 0; k < outs.length; k++) { const q = abs(at - segs[outs[k]].r); if (q < bd && !(blocked[segs[outs[k]].target] > 0)) { bd = q; best = outs[k]; } }
        if (best >= 0 && mayLeave(i, best)) { rx[i] = best; aim(i); if (rgo[i] > Math.PI) nextExit(i); else grab(i, best); }
      }
      if (hold[i] < 0 && D < vi * vi / 6 + 3) nextExit(i);
    }
    drift(i, player, W);
    const mine = peopleAhead(i, player, W);
    decide(i, dt, mine, hold[i] >= 0 || rgo[i] * r < 26 ? -1 : 0);
  }
  /** May car i leave the ring by way c: room in the lane, nobody further out who could not stop? */
  function mayLeave(i, c) {
    const C = segs[c]; roomIn(segs[C.target], i); if (NUM[ROOM] < len[i] + GAP + 1) return false;
    if (C.held > 0) return false;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i || seg[j] !== RING || rr[j] < rr[i] + 0.6) continue;
      const g = turnTo(rp[i], rp[j]) * rr[j] - (len[i] + len[j]) / 2;                      // how far it is behind me
      if (g > -len[i] - len[j] - 6 && g < v[j] * v[j] / 6 + 1 && !(hold[j] >= 0 && turnTo(segs[hold[j]].ph, C.ph) <= 0.02)) return false;
    }
    return true;
  }
  /** The radius car i heads for: inwards after it came in, outwards on a spiral towards its way out, never into a car beside it, and round somebody who stands there. */
  function drift(i, player, W) {
    const r = rr[i], X = segs[rx[i]], left = rgo[i] - 0.3; let want = X.r - max(0, left) * 13.5; if (want < rmin[i]) want = rmin[i];
    let lo = G.r0 + 1.9, hi = G.r1 - 2.2;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue; const S = segs[seg[j]]; if (!S.ring && S.ringIn === undefined && S.ringOut === undefined) continue;
      let rj = 0, ph = 0; if (S.ring) { rj = rr[j]; ph = rp[j]; } else { const dx = px[j] - G.x, dz = pz[j] - G.z; rj = sqrt(dx * dx + dz * dz); ph = Math.atan2(-dz, dx); }
      const along = turnTo(ph, rp[i]) * r, both = (len[i] + len[j]) / 2, dv = v[j] - v[i];
      if (along > both + 2 + max(0, -dv) * 1.2 || along < -both - 2.5 - max(0, dv) * 1.6) continue;
      const w = (wid[i] + wid[j]) / 2 + 0.75 + abs(rsl[i]) * len[i] * 0.4 + (S.ring ? abs(rsl[j]) * len[j] * 0.4 : 0.2); if (rj > r) hi = min(hi, max(r - 0.4, rj - w)); else lo = max(lo, min(r + 0.4, rj + w));
    }
    round(i, player.x, player.z, 0.3, NUM[PST] > 0.8); if (NUM[AD] > 0) { if (NUM[AS] > 0) lo = max(lo, NUM[SL]); else hi = min(hi, NUM[SL]); }
    if (W) for (let w = 0; w < W.n; w++) { round(i, W.x[w], W.z[w], W.r[w], true); if (NUM[AD] > 0) { if (NUM[AS] > 0) lo = max(lo, NUM[SL]); else hi = min(hi, NUM[SL]); } }
    rt[i] = lo > hi ? r : want < lo ? lo : want > hi ? hi : want;
  }
  /** Somebody at (x, z) on the ring ahead of car i: pass on which side, at what radius? NUM[AD] 1 when he matters, NUM[AS] +1 further out / -1 further in, NUM[SL] the radius. */
  function round(i, x, z, size, stands) {
    NUM[AD] = 0; if (!stands) return; const dx = x - G.x, dz = z - G.z, r = sqrt(dx * dx + dz * dz); if (r < G.r0 - 1 || r > G.r1 + 1) return;
    const along = turnTo(Math.atan2(-dz, dx), rp[i]) * r; if (along < -len[i] / 2 - 1 || along > 34) return;
    const w = wid[i] / 2 + size + 0.65, off = r - rr[i]; if (abs(off) > w + 3) return;
    let out = off < 0 ? 1 : -1; if (r - w < G.r0 + 1.9) out = 1; else if (r + w > G.r1 - 2.2) out = -1;
    NUM[AD] = 1; NUM[AS] = out; NUM[SL] = r + out * w; if (abs(off) < w + 1.2 && along < 14 && along > -3) NUM[V0] = min(NUM[V0], 4.2);
  }

  // ================================================================================================ sideways: passing, going round, changing lanes
  const slow = F();                                     // speed limit while it squeezes past somebody (0: none)
  // What is in the way ahead: metres along the way from the car's middle, metres to the right of the lane's middle, half its width, half its length, what it is
  // (1 the player, 2 somebody else on foot or on a bicycle, 3 a slow car a scooter threads past, 4 a car the player holds up), its speed along the way, which car
  const OA = new Float32Array(10), OB = new Float32Array(10), OR = new Float32Array(10), OL = new Float32Array(10), OV = new Float32Array(10), OK = new Uint8Array(10), OJ = new Int16Array(10); let on = 0;
  /** Where on car i's way is the place (HP[0], HP[1])? NUM[AL] metres ahead of its middle, NUM[SD] metres to the right. False when it is not on the next 28 m. */
  function locate(i) {
    let best = 9, d = -len[i] / 2 - 3; NUM[PD] = d; NUM[LT] = 0; pathPt(i, _a); let x0 = _a.x, z0 = _a.z;
    for (d += 2; d < 30; d += 2) {
      NUM[PD] = d; NUM[LT] = 0; pathPt(i, _a); const ex = _a.x - x0, ez = _a.z - z0, l2 = ex * ex + ez * ez, qx = HP[0] - x0, qz = HP[1] - z0; x0 = _a.x; z0 = _a.z; if (l2 < 0.01) continue;
      const u = (qx * ex + qz * ez) / l2; if (u < -0.15 || u > 1.15) continue; const side = (qz * ex - qx * ez) / sqrt(l2); if (abs(side) < best) { best = abs(side); NUM[AL] = d - 2 + 2 * u; NUM[SD] = side; }
    }
    return best < 9;
  }
  function note(what, r, hlen, along, j) { if (on >= 10 || NUM[AL] < -len[i0] / 2 - hlen - 0.6 || NUM[AL] > 27) return; OA[on] = NUM[AL]; OB[on] = NUM[SD]; OR[on] = r; OL[on] = hlen; OV[on] = along; OK[on] = what; OJ[on++] = j; }
  let i0 = 0;
  const airOf = k => OK[k] === 3 ? 0.3 : OK[k] === 4 ? 0.35 : OV[k] > 1 ? 0.75 : stand[i0] > 6 ? 0.28 : 0.5;      // how much air a car leaves beside it
  /** Driving on to the offset NUM[SF], does car i miss everything that is in the way? */
  function clears(i) {
    const front = len[i] / 2, w2 = wid[i] / 2, a0 = zf[i], b0 = zr[i], base = a0 - b0; let back = latR[i], all = 0; nimble(i); NUM[KT] = max(NUM[KT], 0.1); NUM[LD] = 1; NUM[LA] = lat[i]; NUM[LB] = latS[i]; NUM[LG] = NUM[SF];
    for (let k = 0; k < on; k++) all = max(all, OA[k] + OL[k]);
    for (let d = 0; d < all + front + 1; d += 1) {
      if (d) { glide(); back += (NUM[LA] - back) * min(1, 1.1 / base); }
      for (let k = 0; k < on; k++) {
        const from = OA[k] - OL[k] - 0.3 - d, to = OA[k] + OL[k] + 0.3 - d; if (from > front || to < -front) continue;
        const need = w2 + OR[k] + (OK[k] === 3 ? 0.08 : stand[i] > 6 ? 0.13 : 0.2);
        const p = min(front, max(-front, from)), q = min(front, max(-front, to)); if (abs(back + (NUM[LA] - back) * (p - b0) / base - OB[k]) < need || abs(back + (NUM[LA] - back) * (q - b0) / base - OB[k]) < need) return false;
      }
    }
    return true;
  }
  /**
   * Would car i, driving NUM[SF] beside the middle of its lane, have the next NUM[LOOK] metres to itself? Somebody who has waited long behind the player pushes
   * in as soon as whoever comes from behind can brake.
   */
  function sideFree(i) {
    const D = NUM[LOOK], to = NUM[SF], vi = max(v[i], 2.5), hl = len[i] / 2, t = (D + 4) / vi, A = segs[seg[i]], pushy = stand[i] > 3.5;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue; let along = 0, side = 0, same = true; const B = segs[seg[j]], beside = A.row >= 0 && B.row === A.row;
      if (A.row >= 0 && B.row === A.row) { along = s[j] * A.L / B.L - s[i]; side = B.off + lat[j] - A.off; }
      else if (A.row >= 0 && B.row === (A.row ^ 1)) { along = A.L - s[j] * A.L / B.L - s[i]; side = -B.off - lat[j] - A.off; same = false; }
      else {
        const dx = px[j] - px[i], dz = pz[j] - pz[i]; if (dx * dx + dz * dz > 90 * 90) continue; const dot = gx[i] * gx[j] + gz[i] * gz[j];
        along = dx * gx[i] + dz * gz[i]; side = dz * gx[i] - dx * gz[i] + lat[i]; same = dot > 0;
        if (abs(dot) < 0.5) { if (abs(along) < hl + len[j] / 2 + 3 && abs(side - to) < 3.4) return false; continue; }
      }
      const w = (wid[i] + wid[j]) / 2 + 0.3 + (beside && same ? 0.32 * min(1, abs(to - lat[i])) : 0); if (abs(side - to) > w) continue;       // (its corners swing out while it moves over)
      let known = false; for (let k = 0; k < on; k++) if (OJ[k] === j) known = true; if (known) continue;                                // (one of those it wants to pass)
      const both = hl + len[j] / 2;
      if (same) { if (along > -both - 1.5 - (pushy ? v[j] * v[j] / 6 : 1.5 + max(0, v[j] - v[i]) * 2.5) && along < both + 2 + (v[j] < 1.5 ? D : 0)) return false; }
      else if (along > -both && along < both + D + 5 + v[j] * t) return false;
    }
    if (TRM) for (let b = 0; b < TRM.n; b++) {
      const dx = TRM.x[b] - px[i], dz = TRM.z[b] - pz[i]; if (dx * dx + dz * dz > 2500) continue; const along = dx * gx[i] + dz * gz[i], side = dz * gx[i] - dx * gz[i] + lat[i], q = (b / 3) | 0, on = TRM.dx[q] * gx[i] + TRM.dz[q] * gz[i] > 0;
      if (abs(side - to) < 1.6 + wid[i] / 2 && along > -hl - TRM.hl[b] - (on ? 3 + TRM.v[q] * 2.5 : 1) && along < hl + TRM.hl[b] + D + (on ? 2 : 5 + TRM.v[q] * t)) return false;
    }
    return true;
  }
  /** Is there room for car i in lane b beside it, at the same place along the road? */
  function laneFree(i, b) {
    const B = segs[b], at = s[i] * B.L / segs[seg[i]].L;
    for (let j = 0; j < CAP; j++) {
      if (!alive[j] || j === i) continue;
      if (seg[j] === b) { const g = s[j] - at, both = (len[i] + len[j]) / 2; if (g >= 0 ? g < both + 3 + max(0, v[i] - v[j]) * 1.6 + v[i] * 0.4 : -g < both + 3.5 + max(0, v[j] - v[i]) * 2.4 + v[j] * 0.45) return false; }
      else if (segs[seg[j]].row === B.row) { const d = segs[seg[j]].off + lat[j] - B.off, g = abs(s[j] - at); if (abs(d) < (wid[i] + wid[j]) / 2 + 0.2 && g < (len[i] + len[j]) / 2 + 3) return false; }
    }
    return true;
  }
  function changeLane(i, b) {
    const A = segs[seg[i]], B = segs[b], d = A.off - B.off; seg[i] = b; s[i] = s[i] * B.L / A.L; lat[i] += d; latR[i] += d; latT[i] = 0; p1[i] = p2[i] = -1; nxt[i] = pickNext(b, i, false); reqT[i] = -1; st.changes++;
  }
  /** Where in its lane does car i want to drive? Looked at a few times a second. */
  function plan(i, player, W) {
    const two = kind[i] >= SCOOTER; let A = segs[seg[i]]; slow[i] = 0; pass[i] = 0;
    if (A.ring) return;
    // it has come so far over that it is in the next lane rather than in its own
    if (hold[i] < 0 && !A.conn && abs(lat[i]) > 1.2 && s[i] > 1) for (let q = 0; q < 2; q++) { const b = q ? A.right : A.left; if (b < 0 || segs[b].dead) continue; const d = A.off - segs[b].off; if (abs(lat[i] + d) > abs(lat[i]) - 0.3) continue; const to = latT[i]; changeLane(i, b); latT[i] = to + d; A = segs[b]; break; }
    const w2 = wid[i] / 2, hl = len[i] / 2, hiK = max(0, (A.conn ? min(2.4 + w2, A.room) : A.room) - w2 - 0.2), loF = A.conn ? 9 : min(0, w2 + 0.25 - A.roomL), loK = A.conn ? min(0, max(-2.4, w2 + 0.25 - A.roomL)) : max(loF, w2 + 0.12 - A.half), left = A.conn ? 0 : A.stopS - s[i] - hl;
    let want = two && !A.conn ? 0.35 * (tint[i] - 0.5) : 0;
    // ---- somebody who stands in the road, a cyclist, a car the player has held up for long: drive round, if there is room
    on = 0; i0 = i;
    if ((NUM[PST] > 0.9 || stand[i] > 1) && abs(player.x - px[i]) < 30 && abs(player.z - pz[i]) < 30) { HP[0] = player.x; HP[1] = player.z; if (locate(i)) note(1, 0.3, 0, 0, -1); }
    if (W) for (let w = 0; w < W.n && on < 6; w++) {
      const dx = W.x[w] - px[i], dz = W.z[w] - pz[i]; if (dx * dx + dz * dz > 750 || dx * gx[i] + dz * gz[i] < -hl - 1.2) continue;
      const sp = W.vx[w] * W.vx[w] + W.vz[w] * W.vz[w], f = W.vx[w] * gx[i] + W.vz[w] * gz[i]; if (sp >= 0.04 && !(f > 0 && f * f > sp * 0.8)) continue;
      HP[0] = W.x[w]; HP[1] = W.z[w]; if (locate(i)) note(2, W.r[w], 0, f, -1);
    }
    if (!A.conn) for (let j = 0; j < CAP && on < 9; j++) if (alive[j] && j !== i && segs[seg[j]].row === A.row && (held[j] > 3 || (two && left > 9 && kind[j] < SCOOTER && v[j] < 3 && v[j] < v[i] + 1.5))) { NUM[AL] = s[j] * A.L / segs[seg[j]].L - s[i]; if (NUM[AL] < 0 && held[j] > 3) continue; NUM[SD] = segs[seg[j]].off + lat[j] - A.off; note(held[j] > 3 ? 4 : 3, wid[j] / 2, len[j] / 2, v[j], j); }
    let hit = false, near = 99, end = 0, what = 0;
    for (let k = 0; k < on; k++) {
      const c = w2 + OR[k] + airOf(k) - 0.02; if (abs(OB[k] - want) >= c && abs(OB[k] - lat[i]) >= c) continue; if (OV[k] > 1 && OV[k] > v[i] - 0.3 && OV[k] > 0.7 * A.lim[0]) continue;
      hit = true; what = max(what, OK[k] === 3 ? 0 : OV[k] > 1 ? 1 : 2); near = min(near, OA[k] - OL[k]); end = max(end, OA[k] + OL[k] + (OV[k] > 1 ? 14 : 0));
    }
    if (hit) {
      let best = 99, to = 0;
      // beside each of them on either side; the nearest place that misses all of them, on my own side of the road, or over its middle while nobody comes
      for (let side = 0; side < 2; side++) {
        for (let k = 0; k < on; k++) for (let q = -1; q < 2; q += 2) {
          let x = OB[k] + q * (w2 + OR[k] + airOf(k)); const nb = q > 0 ? A.right : A.left;
          if (nb >= 0 && !segs[nb].dead) { const m = segs[nb].off - A.off; if (abs(m - x) < 1.6 && (q > 0 ? m > x : m < x)) x = m; }                        // rather right in the next lane than between the two
          if (x > hiK || x < (side ? loF : loK) || (side && x >= loK)) continue; const far = abs(x - lat[i]) + (abs(x - latT[i]) < 0.15 ? -0.6 : 0); if (far >= best) continue;
          let free = true; for (let m = 0; m < on && free; m++) if (m !== k && abs(OB[m] - x) < w2 + OR[m] + airOf(m) - 0.05) free = false; if (!free) continue;
          NUM[SF] = x; NUM[LOOK] = max(4, end + 4) + (side ? 6 : 0); if (!clears(i) || !sideFree(i)) continue; best = far; to = x;
        }
        if (best < 99 || two || left < end + 12) break;
      }
      if (best < 99) { pass[i] = 1; slow[i] = what === 0 ? 3.6 : what === 1 ? 0 : sqrt(11.5 + 3.2 * max(0, near - hl - 4)); if (abs(latT[i] - to) > 0.6) st.passed++; latT[i] = to; return; }
      if (what === 0 || near < hl + 1 || abs(lat[i]) > 0.35) { latT[i] = lat[i]; return; }
    }
    // ---- back to the middle of the lane, when nobody is there
    if (abs(lat[i] - want) > 0.5) { NUM[SF] = want; NUM[LOOK] = 4; on = 0; if (!sideFree(i)) { latT[i] = lat[i]; return; } }
    latT[i] = want; if (A.conn) return;
    // ---- another lane: past a slow car, or because its driver feels like it
    if (two || kind[i] === BUS || hold[i] >= 0 || left < 38 || s[i] < 14 || v[i] < 1.5 || abs(lat[i]) > 0.3 || (A.left < 0 && A.right < 0)) return;
    const j = lead[i], behind = j >= 0 && why[i] === 1 && v[j] < v[i] * 0.95 + 0.5 && v[j] < A.lim[min(A.n, (s[i] / A.ds) | 0)] * 0.75;
    if (behind ? R() < 0.35 : R() < 0.006) {
      const l = A.left, r = A.right, first = behind || R() < 0.5 ? l : r, second = first === l ? r : l;
      if (first >= 0 && !segs[first].dead && laneFree(i, first)) changeLane(i, first); else if (second >= 0 && !segs[second].dead && laneFree(i, second)) changeLane(i, second);
    }
  }

  /**
   * Why does car i stand, in the end? A car waits for the car ahead, for room behind the junction, for a car that crosses: the reason of the car at the
   * head of that chain counts.
   */
  function settle(i, dt) {
    let r = i, h = 0; for (; h <= CAP && lead[r] >= 0 && alive[lead[r]]; h++) r = lead[r];    // (more steps than there are cars: a ring)
    const c = h > CAP ? 9 : why[r] === 1 || why[r] === 7 || why[r] === 8 ? 0 : why[r];
    cause[i] = c; head[i] = h > CAP ? i : r;
    const legit = c === 2 || c === 4 || (c === 5 && pedT[r] < 45) || c === 10; held[i] = c === 4 && v[i] < 0.15 ? held[i] + dt : 0;
    stuckT[i] = v[i] < 0.15 && !legit ? stuckT[i] + dt : v[i] > 0.5 || legit ? 0 : stuckT[i];
  }

  // ================================================================================================ moving
  const OLD = new Float64Array(16);
  /** Car i stands at an angle and its nose touches another car: it turns back into line on the spot, slowly, so that the two can drive on side by side. */
  function straighten(i, dt) {
    if (seg[i] === RING) {
      const a = rsl[i], b = latR[i], m = 0.22 * dt; if (abs(a) < 0.01 && abs(b) < 0.02) return;
      rsl[i] = a > m ? a - m : a < -m ? a + m : 0; latR[i] = b * max(0, 1 - dt); poseAt(i, _P); if (touches(i, _P, 0.02, 1) >= 0) { rsl[i] = a; latR[i] = b; return; } setPose(i, _P); return;
    }
    const a = lat[i], b = latR[i]; let e = (a - b) / 2; const m = 0.14 * dt; if (e > m) e = m; else if (e < -m) e = -m; if (abs(a - b) < 0.02) return;
    lat[i] = a - e; latR[i] = b + e; latS[i] *= max(0, 1 - dt * 2); poseAt(i, _P); if (touches(i, _P, 0.02, 1) >= 0 || (TRM && intoTram(i, _P))) { lat[i] = a; latR[i] = b; return; } setPose(i, _P);
  }
  /**
   * Two cars stand nose to nose, neither can move: the one that is further out of its lane backs off a little and waits until the other has passed. After a while
   * the other one tries. Nobody backs into a car or towards somebody on foot. (Rare: numbers may be boxed in here.)
   */
  function backOff(i, dt, player, W) {
    const j = hitBy[i], d = 0.45 * dt, hl = len[i] / 2, hw = wid[i] / 2;
    if (backed[i] === 0) {
      if (j < 0 || !alive[j] || hitBy[j] !== i || st.T - hitT[j] > 0.5 || seg[i] === RING || seg[j] === RING || rest[j] > 0 || backed[j] > 0) return;
      const mine = abs(lat[i]) > abs(lat[j]) + 0.02 || (abs(lat[i]) > abs(lat[j]) - 0.02 && i > j); if ((!mine && stuckT[i] < 7) || s[i] < 1) return;
    }
    s[i] -= d; poseAt(i, _P); const l = sqrt(_P.fx * _P.fx + _P.fz * _P.fz) || 1, hx = _P.fx / l, hz = _P.fz / l; let ok = true;
    for (let k = 0; k < CAP && ok; k++) if (alive[k] && k !== i && k !== j) {
      const ex = px[k] - _P.x, ez = pz[k] - _P.z; if (ex * ex + ez * ez > 260) continue; const c = abs(hx * gx[k] + hz * gz[k]), n = abs(hx * gz[k] - hz * gx[k]), al = len[k] / 2, aw = wid[k] / 2, along = ex * hx + ez * hz; if (along > 0) continue;
      if (-along < hl + al * c + aw * n + 0.6 && abs(ez * hx - ex * hz) < hw + al * n + aw * c + 0.15 && abs(ex * gx[k] + ez * gz[k]) < al + hl * c + hw * n + 0.6 && abs(ez * gx[k] - ex * gz[k]) < aw + hl * n + hw * c + 0.15) ok = false;
    }
    const near = (x, z) => { const ex = x - _P.x, ez = z - _P.z, a = ex * hx + ez * hz; return a < 0 && a > -hl - 1.6 && abs(ez * hx - ex * hz) < hw + 0.7; };
    if (near(player.x, player.z)) ok = false; if (W) for (let w = 0; w < W.n && ok; w++) if (near(W.x[w], W.z[w])) ok = false;
    if (!ok || s[i] < 0.3) { s[i] += d; if (backed[i] > 0) { rest[i] = 4; backed[i] = 0; } return; }
    setPose(i, _P); spin[i] -= d / SP[kind[i]].wr; backed[i] += d; if (backed[i] > 2.6) { rest[i] = 4; backed[i] = 0; latT[i] = 0; hitBy[i] = -1; }
  }
  /** Move car i by its speed; false when it left the map. */
  function move(i, dt, player, W) {
    let vi = v[i] + acc[i] * dt; if (vi < 0) vi = 0;
    const d = (v[i] + vi) * 0.5 * dt; v[i] = vi; age[i] += dt;
    if (rest[i] > 0) { rest[i] -= dt; v[i] = 0; return true; }
    if (backed[i] > 0 || (vi < 0.2 && stuckT[i] > 1 && st.T - hitT[i] < 0.5)) {
      if (backed[i] === 0) straighten(i, dt); if (backed[i] > 0 || stuckT[i] > 2.5) backOff(i, dt, player, W);
      if (backed[i] > 0 || rest[i] > 0) { v[i] = 0; return true; }
    }
    if (d < 1e-5) return true;
    const a0 = seg[i], q1 = p1[i], q2 = p2[i], n0 = nxt[i], x0 = rx[i], A = segs[a0]; let step = 0;
    OLD[0] = s[i]; OLD[1] = lat[i]; OLD[2] = latR[i]; OLD[3] = latS[i]; OLD[4] = latT[i]; OLD[5] = rr[i]; OLD[6] = rp[i]; OLD[7] = rs[i]; OLD[8] = rsl[i]; OLD[9] = rgo[i];
    if (A.ring) {
      nimble(i); NUM[LD] = d / sqrt(1 + rsl[i] * rsl[i]); NUM[LA] = rr[i]; NUM[LB] = rsl[i]; NUM[LG] = rt[i]; glide(); rr[i] = NUM[LA]; rsl[i] = NUM[LB]; const dp = NUM[LD] / rr[i]; rp[i] += dp; if (rp[i] > Math.PI) rp[i] -= TAU; rs[i] += d; rgo[i] -= dp;
      latR[i] *= max(0, 1 - d * 0.3);
      if (rgo[i] <= 0) {
        if (hold[i] >= 0) { const X = segs[hold[i]]; step = 2; p2[i] = -1; p1[i] = RING; seg[i] = X.id; s[i] = -rgo[i] * rr[i]; lat[i] = rr[i] - X.r; latR[i] += lat[i]; latS[i] = 0; latT[i] = 0; nxt[i] = X.target; }
        else nextExit(i);
      }
    } else {
      // sideways: the front axle steers, the rear axle follows
      nimble(i); NUM[LD] = d; NUM[LA] = lat[i]; NUM[LB] = latS[i]; NUM[LG] = latT[i]; glide(); lat[i] = NUM[LA]; latS[i] = NUM[LB]; latR[i] += (lat[i] - latR[i]) * min(1, d / (zf[i] - zr[i]) * 1.1);
      let sn = s[i] + d;
      if (sn > A.L) {
        if (n0 < 0) return false;                                                            // the end of a road that leaves the map
        if (!A.conn && hold[i] !== n0) { s[i] = A.L - 0.01; v[i] = 0; return true; }         // not let in (should not happen: it stops at the line)
        sn -= A.L;
        if (n0 === RING) { step = 3; p2[i] = q1; p1[i] = a0; comeIn(i, A, sn); }
        else { step = 1; p2[i] = q1; p1[i] = a0; seg[i] = n0; s[i] = min(sn, segs[n0].L); nxt[i] = segs[n0].conn ? (segs[n0].ringIn !== undefined ? RING : segs[n0].target) : -1; }
      } else s[i] = sn;
    }
    poseAt(i, _P);
    let stop = 0;
    // never into another car, never into the player, never onto somebody right in front of the bumper (a driver who has waited long creeps on all the same)
    const S1 = segs[seg[i]]; let t6 = touches(i, _P, 0.1, 1);
    if (t6 < 0 && (S1.ring || S1.ringIn !== undefined || S1.ringOut !== undefined)) {          // on the ring cars stand close beside each other: the tail must not swing into one of them
      const j = touches(i, _P, 0.06, 2); if (j >= 0) { latR[i] += (pz[j] - pz[i]) * gx[i] - (px[j] - px[i]) * gz[i] > 0 ? -0.04 : 0.04; poseAt(i, _P); t6 = touches(i, _P, 0.05, 2); }
    }
    if (t6 >= 0) { stop = 6; st.guard++; hitBy[i] = t6; hitT[i] = st.T; }
    else if (TRM && intoTram(i, _P)) stop = 10;
    else {
      const l = sqrt(_P.fx * _P.fx + _P.fz * _P.fz) || 1, hx = _P.fx / l, hz = _P.fz / l, hl = len[i] / 2, dx = player.x - _P.x, dz = player.z - _P.z;
      const along = dx * hx + dz * hz, side = dz * hx - dx * hz, PL = 0.38;                 // the player's body (0.3 m) and a little air
      if (abs(along) < hl + PL && abs(side) < wid[i] / 2 + PL) {
        const dx0 = player.x - px[i], dz0 = player.z - pz[i], along0 = dx0 * gx[i] + dz0 * gz[i], side0 = dz0 * gx[i] - dx0 * gz[i];
        const in0 = min(hl + PL - abs(along0), wid[i] / 2 + PL - abs(side0)), in1 = min(hl + PL - abs(along), wid[i] / 2 + PL - abs(side));
        if (in1 > in0) stop = 4;                                                              // the step would push further into the player
      }
      if (!stop && W && W.n) {
        const reach = (hl + 1.2) * (hl + 1.2);
        for (let w = 0; w < W.n; w++) {
          const ex = W.x[w] - _P.x, ez = W.z[w] - _P.z; if (ex * ex + ez * ez > reach) continue;
          const al = ex * hx + ez * hz; if (al < 0 || al > hl + W.r[w] || abs(ez * hx - ex * hz) > wid[i] / 2 + W.r[w] - 0.15) continue;
          if (al < (W.x[w] - px[i]) * gx[i] + (W.z[w] - pz[i]) * gz[i]) { stop = 5; break; }
        }
      }
    }
    if (stop) {                                                                               // take the step back
      v[i] = 0; knot[i] = stop; if (step === 3) { st.ringN--; st.ringIn--; }
      seg[i] = a0; p1[i] = q1; p2[i] = q2; nxt[i] = n0; rx[i] = x0; s[i] = OLD[0]; lat[i] = OLD[1]; latR[i] = OLD[2]; latS[i] = OLD[3]; latT[i] = OLD[4]; rr[i] = OLD[5]; rp[i] = OLD[6]; rs[i] = OLD[7]; rsl[i] = OLD[8]; rgo[i] = OLD[9];
      return true;
    }
    knot[i] = 0;
    if (step === 1) {
      if (segs[seg[i]].conn) { been[i * 3 + 2] = been[i * 3 + 1]; been[i * 3 + 1] = been[i * 3]; been[i * 3] = segs[seg[i]].junc; } else nxt[i] = pickNext(seg[i], i, false);
    } else if (step === 2) { st.ringN--; st.ringOut++; }
    setPose(i, _P);
    spin[i] += d / SP[kind[i]].wr; if (spin[i] > 6.2832) spin[i] -= 6.2832;
    // the front wheels point along the way
    NUM[PD] = zf[i] + 0.9; NUM[LT] = lat[i] + latS[i] * 0.9; pathPt(i, _c); NUM[PD] = zf[i]; NUM[LT] = lat[i]; pathPt(i, _a);
    const tx = _c.x - _a.x, tz = _c.z - _a.z, ang = Math.atan2(tx * gz[i] - tz * gx[i], tx * gx[i] + tz * gz[i]), want = ang < -0.6 ? -0.6 : ang > 0.6 ? 0.6 : ang;
    steer[i] += (want - steer[i]) * min(1, dt * 8);
    // the curve through the junction is free again once the tail has left it; the way into the ring once the car has left the stretch it swept
    const h = hold[i];
    if (h >= 0) { const H = segs[h]; if (H.ringIn !== undefined ? seg[i] === RING && (rs[i] > 9 || turnTo(rp[i], H.sweep1) * rr[i] > len[i] / 2) : seg[i] === H.target && s[i] - len[i] / 2 > 0.3) release(i); }
    return true;
  }

  // ================================================================================================ coming and going
  function fresh(i, k) {
    const Sk = SP[k]; kind[i] = k; len[i] = Sk.len; wid[i] = Sk.wid; zf[i] = Sk.zf; zr[i] = Sk.zr;
    p1[i] = p2[i] = hold[i] = lead[i] = nxt[i] = rx[i] = yc[i] = -1; reqT[i] = -1; pass[i] = 0; held[i] = holdT[i] = stuckT[i] = blockT[i] = pedT[i] = age[i] = yieldT[i] = stand[i] = slow[i] = 0; why[i] = cause[i] = knot[i] = 0; rest[i] = backed[i] = mute[i] = 0; hitT[i] = -9; hitBy[i] = -1; ind[i] = 0; steer[i] = 0; spin[i] = R() * 6; brake[i] = 0; acc[i] = 0;
    lat[i] = latR[i] = latS[i] = latT[i] = 0; been[i * 3] = been[i * 3 + 1] = been[i * 3 + 2] = -1; drv[i] = 0.86 + R() * 0.22; tint[i] = R();
  }
  function whichKind() { let u = R() * mixTot, k = 0; while (k < mix.length - 1 && u >= mix[k]) u -= mix[k++]; return k; }
  function born(i) { alive[i] = 1; st.n++; st.spawned++; if (o.onSpawn) o.onSpawn(i, kind[i], tint[i]); }
  /** Put a car on lane L at distance d; -1 when there is no room. */
  function place(L, d, speedK, kindWanted = -1) {
    let i = 0; while (i < CAP && alive[i]) i++; if (i >= CAP) return -1;
    let k = kindWanted >= 0 ? kindWanted : whichKind();
    if (k === BUS && (L.cls > 2 || L.w < 9 || L.stopS < 40 || L.noBus)) k = 1;                 // a bus keeps to the big roads, and to lanes it can leave again
    const Sk = SP[k];
    if (d - Sk.len / 2 < 1 || d + Sk.len / 2 > L.stopS - 4) return -1;
    // room on the lane: nobody within 9 m ahead or behind (bumper to bumper), nobody about to come in
    for (let j = 0; j < CAP; j++) {
      if (!alive[j]) continue;
      if (seg[j] === L.id && abs(s[j] - d) < (len[j] + Sk.len) / 2 + 9) return -1;
      if (nxt[j] >= 0 && segs[nxt[j]].conn && segs[nxt[j]].target === L.id && d < 30) return -1;
      if (segs[seg[j]].conn && segs[seg[j]].target === L.id && d < 30) return -1;
    }
    if (TRM) { NUM[PD] = d; NUM[LT] = 0; onSeg(L, _c); for (let b = 0; b < TRM.n; b++) { const ex = TRM.x[b] - _c.x, ez = TRM.z[b] - _c.z; if (ex * ex + ez * ez < 900) return -1; } }
    fresh(i, k); seg[i] = L.id; s[i] = d; nxt[i] = pickNext(L.id, i, false);
    poseAt(i, _P); if (touches(i, _P, 0.6, 0) >= 0) return -1;
    setPose(i, _P);
    // a speed from which it can still stop for the line ahead and for the car ahead
    const li = min(L.n, Math.round(d / L.ds)); let v0 = L.lim[li] * drv[i] * speedK;
    v0 = min(v0, sqrt(2 * 2.2 * max(0, L.stopS - d - Sk.len / 2 - 3)));
    for (let j = 0; j < CAP; j++) if (alive[j] && seg[j] === L.id && s[j] > d) v0 = min(v0, v[j] + sqrt(2 * 2.2 * max(0, s[j] - d - (len[j] + Sk.len) / 2 - 4)));
    v[i] = v0; born(i);
    return i;
  }
  /** Put a car on the ring (when the district is filled at once). */
  function placeRing(player) {
    let i = 0; while (i < CAP && alive[i]) i++; if (i >= CAP) return -1;
    let k = whichKind(); if (k === BUS) k = 1; fresh(i, k); seg[i] = RING; s[i] = 0; rs[i] = 99; rr[i] = G.r0 + 3 + R() * 15; rp[i] = (R() * 2 - 1) * Math.PI; rsl[i] = 0; rmin[i] = G.r0 + 2.6 + R() * 13; rt[i] = rr[i]; pickExit(i, -1, 0.9);
    poseAt(i, _P); if (touches(i, _P, 3.5, 0) >= 0) return -1; const dx = _P.x - player.x, dz = _P.z - player.z; if (dx * dx + dz * dz < 64) return -1;
    setPose(i, _P); v[i] = 6; st.ringN++; born(i); return i;
  }
  /** One try to bring a new car in: somewhere out of sight (any place when `anywhere`). */
  function spawn(player, anywhere) {
    if (anywhere && G && st.ringN < (round1 ? 17 : 8)) { const dx = player.x - G.x, dz = player.z - G.z; if (dx * dx + dz * dz < FAR * FAR && R() < (round1 ? 0.6 : 0.4)) return placeRing(player); }
    if (!nearN) return -1;
    if (!anywhere && endN && R() < 0.35) { const k = (R() * endN) | 0, E = lanes[endLane[k]]; return place(E, endAt[k] + R() * 4, 1); }
    const u = R() * total; let lo = 0, hi = nearN - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; }
    const L = lanes[nearLane[lo]], d = 7 + R() * (L.stopS - 18); if (d > L.stopS - 9) return -1;
    NUM[PD] = d; NUM[LT] = 0; onSeg(L, _c);
    const dx = _c.x - player.x, dz = _c.z - player.z, r2 = dx * dx + dz * dz;
    if (anywhere) { if (r2 < 18 * 18 || r2 > reach * reach) return -1; }
    else {
      if (r2 < NEAR0 * NEAR0 || r2 > reach * reach || (r2 > 150 * 150 && R() < 0.55)) return -1;
      // most new cars should come towards the player's part of town, not leave it at once
      const k = min(L.n, Math.round(d / L.ds)), toward = -(L.TX[k] * dx + L.TZ[k] * dz) / sqrt(r2);
      if (toward < 0.15 && R() < 0.8) return -1;
      if (o.hidden) { HP[0] = _c.x; HP[1] = _c.z; if (!o.hidden(HP, player)) return -1; }
    }
    return place(L, d, anywhere ? 0.85 : 1);
  }

  /** One step. want: how many cars there should be. */
  function step(dt, player, W, want, trams) {
    st.T += dt; frame++; TRM = trams || null; reach = FAR * max(0.7, min(1, sqrt(want / 34)));
    for (let k = 0; k < ctrls.length; k++) {
      const c = ctrls[k], p = c.plan; let t = (st.T + c.offset) % c.cycle, a = 2, b = 2;
      if (t < p[0]) a = 0; else if ((t -= p[0]) < p[1]) a = 1; else if ((t -= p[1]) < p[2]) { /* all red */ } else if ((t -= p[2]) < p[3]) b = 0; else if (t - p[3] < p[4]) b = 1;
      if (c.state[0] !== a || c.state[1] !== b) { c.state[0] = a; c.state[1] = b; c.changed = true; }
    }
    // ---- who is here: after a jump of the player (or at the start) the streets are filled at once
    const jx = player.x - NUM[LASTX], jz = player.z - NUM[LASTZ], gx0 = player.x - nearX, gz0 = player.z - nearZ, moved = jx * jx + jz * jz;
    const jump = !started || moved > 900; NUM[LASTX] = player.x; NUM[LASTZ] = player.z; started = true;
    if (jump || moved > 9) { NUM[PVX] = NUM[PVZ] = 0; } else { const f = min(1, dt * 6); NUM[PVX] += (jx / dt - NUM[PVX]) * f; NUM[PVZ] += (jz / dt - NUM[PVZ]) * f; }
    NUM[PST] = NUM[PVX] * NUM[PVX] + NUM[PVZ] * NUM[PVZ] < 0.05 ? min(99, NUM[PST] + dt) : 0;
    if (jump || gx0 * gx0 + gz0 * gz0 > 100) gather(player);
    if (jump) { for (let i = 0; i < CAP; i++) if (alive[i]) remove(i); NUM[JAM] = 0; const all = min(want, 2 + NUM[BUSY] / 26); for (let k = 0; k < want * 40 && st.n < all; k++) spawn(player, true); }
    if ((frame & 15) === 0) for (let k = 0; k < blocked.length; k++) if (blocked[k] > 0) blocked[k] -= dt * 16;
    for (let i = 0; i < CAP; i++) if (alive[i] && ((frame + i) & 7) === 0) plan(i, player, W);
    for (let i = 0; i < CAP; i++) if (alive[i]) { if (seg[i] === RING) thinkRing(i, dt, player, W); else think(i, dt, player, W); }
    for (let i = 0; i < CAP; i++) if (alive[i]) settle(i, dt);
    for (let i = 0; i < CAP; i++) {
      if (!alive[i]) continue;
      if (!move(i, dt, player, W)) { remove(i); st.left++; continue; }
      const dx = px[i] - player.x, dz = pz[i] - player.z, r2 = dx * dx + dz * dz;
      if (r2 > KEEP * KEEP && (seg[i] !== RING || r2 > (KEEP + 90) * (KEEP + 90))) { remove(i); st.recycled++; continue; }      // (the ring is one open place: nobody vanishes from it)
      // a car that stands for no reason (a knot no rule foresaw) is taken away: unseen if possible
      if (stuckT[i] > 40 && head[i] === i && (stuckT[i] > 55 || r2 > 60 * 60) && (stuckT[i] > 55 || unseen(i, player))) { remove(i); st.unstuck++; stuckT.fill(0); continue; }
      // more cars than wanted (night has fallen): the far ones go, unseen; and so does now and then one that drives off, for a new one nearer by
      if (r2 > 110 * 110 && R() < dt * 0.2 && (st.n > want + 1 || (gx[i] * dx + gz[i] * dz > 0.3 * sqrt(r2) && !segs[seg[i]].conn && seg[i] !== RING && hold[i] < 0)) && unseen(i, player)) { remove(i); st.recycled++; }
    }
    // where the streets are full, fewer new cars come: a queue must not grow into a standstill
    let q = 0; for (let i = 0; i < CAP; i++) if (alive[i] && v[i] < 0.5 && cause[i] !== 2 && cause[i] !== 4 && cause[i] !== 5) q++;
    NUM[JAM] += ((st.n ? q / st.n : 0) - NUM[JAM]) * min(1, dt / 4); st.jam = NUM[JAM];
    const full = (NUM[JAM] - 0.07) * 3.2, now = Math.round(min(want * (1 - (full < 0 ? 0 : full > 0.65 ? 0.65 : full)), 2 + NUM[BUSY] / 26));      // (and one car for every 26 m of busy road at most)
    NUM[CLOCK] += dt;
    if (st.n < now && NUM[CLOCK] > 0.12) { NUM[CLOCK] = 0; for (let k = 0; k < 4 && st.n < now; k++) spawn(player, false); }
    // ---- for the others: where the cars are; how loud the traffic is at the player
    let n = 0, loud = 0;
    for (let i = 0; i < CAP; i++) {
      if (!alive[i]) continue;
      const dx = px[i] - player.x, dz = pz[i] - player.z, r2 = dx * dx + dz * dz;
      loud += (0.3 + 0.7 * min(1, v[i] / 9)) / (1 + r2 / 320);
      if (share && n < share.cars.x.length) { share.cars.x[n] = px[i]; share.cars.z[n] = pz[i]; share.cars.yaw[n] = Math.atan2(gx[i], gz[i]); share.cars.v[n] = v[i]; n++; }
    }
    if (share) share.cars.n = n;
    st.loud = min(1, loud * 0.55);
  }
  /** How deep is (x, z) inside a moving car? (> 0 inside; the player is 0.3 m wide) */
  function depth(x, z) {
    let best = -1;
    for (let i = 0; i < CAP; i++) {
      if (!alive[i]) continue;
      const dx = x - px[i], dz = z - pz[i]; if (dx * dx + dz * dz > 64) continue;
      const d = min(len[i] / 2 + 0.35 - abs(dx * gx[i] + dz * gz[i]), wid[i] / 2 + 0.35 - abs(dz * gx[i] - dx * gz[i]));
      if (d > best) best = d;
    }
    return best;
  }
  return { CAP, RING, st, segs, step, depth, spawn, place, remove, lanes, alive, kind, why, cause, lead, head, pedT, ind, seg, p1, p2, nxt, hold, s, v, acc, len, wid, px, py, pz, fx, fy, fz, gx, gz, spin, steer, brake, tint, stuckT, reqT, holdT, yieldT, age, zf, zr, lat, latR, latT, rr, rp, rx, rgo, rsl, rt, stand, held, pass };
}
