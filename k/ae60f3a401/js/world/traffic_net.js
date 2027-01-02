// The lane network of a district: where cars drive, how the lanes connect, what crosses what, signals, crossings, the ring.
// Plain numbers, no drawing: the test page and the checks in node use it as it is.
//
//   buildRoadNet(data, { hs, ways, inRoad, zebras, ring }) -> { segs, juncs, ctrls, posts, stopLines, zebras, ring, edges, nodes, tracks, stat }
//     hs       { at(x, z) } heights                       ways    the district's entry of js/data/yol_yonleri.js (one-way streets)
//     inRoad   (x, z) -> bool, where a district draws carriageways at their real width: lanes and kerbs follow it
//     zebras   [[ax, az, bx, bz], ...] zebra crossings, from kerb to kerb        ring  { x, z, r0, r1, mouth } a roundabout without lanes
//   segs[i]  { id, conn, L, n, ds, X, Z, Y, TX, TZ (direction), lim (speed limit), cls, ... } sampled at n + 1 places
//            a lane: { edge, dir, row (edge and dir in one number), idx (0 = next to the kerb), lanes, left, right (its neighbours), off, kerb, half, far,
//                      to, from, stopS, ctrl, grp, outs, outW, exit, entry, keep, zones: [[from, to, zebra], ...], toArm, fromArm }
//            either may have rails: [[from, to, up], ...] where it meets a tram track (see tracks())
//            a curve through a junction: { from, target (lane ids), junc, conf: [curves it crosses], sib, sibDiv, turn }
//            a way into or out of the ring: { from | target, ringIn | ringOut: arm, ph, r, slope }
//
// Right of a direction (tx, tz) is (-tz, tx). Offsets are metres to the right.
import { clamp } from '../core/util.js';

const Q = 0.1;
export const SPEED = [12, 10, 8.5, 6.5, 4.2];      // m/s by road class
const DRAW = [4, 3, 2.2, 1, 0.12];                 // how much traffic a class draws (appearing, choosing a turn)
const A_LAT = 2.2;                                 // m/s2 sideways in a bend
const DS_LANE = 2, DS_CONN = 1;                    // spacing of the path samples
const TWO_LANES = 5;                               // narrower than this there is room for one car only
const HL = 2.55, HW = 1.0;                         // half a car, with a little air: what crosses what

// ---------------------------------------------------------------------------------------------------- polylines
export function polyLen(p) { let l = 0; for (let k = 2; k < p.length; k += 2) l += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]); return l; }
/** The part of a polyline between the distances a and b along it. */
export function polyCut(p, a, b) {
  const out = []; let d = 0;
  for (let k = 0; k + 3 < p.length; k += 2) {
    const x0 = p[k], z0 = p[k + 1], x1 = p[k + 2], z1 = p[k + 3], l = Math.hypot(x1 - x0, z1 - z0), e = d + l;
    if (e > a && d < b && l > 1e-6) {
      const t0 = Math.max(0, (a - d) / l), t1 = Math.min(1, (b - d) / l);
      if (!out.length) out.push(x0 + (x1 - x0) * t0, z0 + (z1 - z0) * t0);
      out.push(x0 + (x1 - x0) * t1, z0 + (z1 - z0) * t1);
    }
    d = e;
  }
  return out;
}
export function polyRev(p) { const o = []; for (let k = p.length - 2; k >= 0; k -= 2) o.push(p[k], p[k + 1]); return o; }
/** Point and direction at distance d along a polyline: [x, z, tx, tz]. */
export function polyAt(p, d) {
  let k = 0, l = 0;
  for (; k + 3 < p.length; k += 2) { l = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); if (d <= l || k + 5 >= p.length) break; d -= l; }
  const t = l > 1e-6 ? d / l : 0, tx = l > 1e-6 ? (p[k + 2] - p[k]) / l : 1, tz = l > 1e-6 ? (p[k + 3] - p[k + 1]) / l : 0;
  return [p[k] + (p[k + 2] - p[k]) * t, p[k + 1] + (p[k + 3] - p[k + 1]) * t, tx, tz];
}
/** Round the corners of a polyline: each bend becomes a short curve whose tangents are at most `reach` long. */
export function fillet(p, reach) {
  const n = p.length / 2; if (n < 3) return p.slice();
  const o = [p[0], p[1]];
  for (let i = 1; i < n - 1; i++) {
    const ax = p[i * 2 - 2], az = p[i * 2 - 1], vx = p[i * 2], vz = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3];
    const la = Math.hypot(vx - ax, vz - az), lb = Math.hypot(bx - vx, bz - vz); if (la < 1e-4 || lb < 1e-4) continue;
    const ux = (vx - ax) / la, uz = (vz - az) / la, wx = (bx - vx) / lb, wz = (bz - vz) / lb, turn = Math.abs(Math.atan2(ux * wz - uz * wx, ux * wx + uz * wz));
    if (turn < 0.07) { o.push(vx, vz); continue; }
    const d = Math.min(reach, la * 0.45, lb * 0.45), sx = vx - ux * d, sz = vz - uz * d, ex = vx + wx * d, ez = vz + wz * d;
    for (let k = 0; k <= 4; k++) { const t = k / 4, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t; o.push(a * sx + b * vx + c * ex, a * sz + b * vz + c * ez); }
  }
  o.push(p[n * 2 - 2], p[n * 2 - 1]);
  return o;
}
/** A polyline moved to the right of its direction by `off` metres (a number, or a function of the distance along it). */
export function offsetRight(p, off) {
  const n = p.length / 2, fn = typeof off === 'function'; if (!fn && Math.abs(off) < 1e-3) return p.slice();
  const o = []; let d = 0;
  for (let i = 0; i < n; i++) {
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) { ax = p[i * 2] - p[i * 2 - 2]; az = p[i * 2 + 1] - p[i * 2 - 1]; const l = Math.hypot(ax, az) || 1; d += l; ax /= l; az /= l; }
    if (i < n - 1) { bx = p[i * 2 + 2] - p[i * 2]; bz = p[i * 2 + 3] - p[i * 2 + 1]; const l = Math.hypot(bx, bz) || 1; bx /= l; bz /= l; }
    if (i === 0) { ax = bx; az = bz; } if (i === n - 1) { bx = ax; bz = az; }
    let mx = -(az + bz), mz = ax + bx; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = (fn ? off(d) : off) / Math.max(0.5, mx * -az + mz * ax);
    const x = p[i * 2] + mx * k, z = p[i * 2 + 1] + mz * k;
    // inside a tight bend the moved line would fold back on itself: leave such points out
    if (o.length >= 2 && i < n - 1 && (x - o[o.length - 2]) * ax + (z - o[o.length - 1]) * az < 0.02) continue;
    o.push(x, z);
  }
  return o;
}
/** Do two rectangles overlap? Centre, heading (unit), half length, half width of each. */
export function boxesMeet(ax, az, ahx, ahz, al, aw, bx, bz, bhx, bhz, bl, bw) {
  const dx = bx - ax, dz = bz - az, c = Math.abs(ahx * bhx + ahz * bhz), s = Math.abs(ahx * bhz - ahz * bhx);
  return !(Math.abs(dx * ahx + dz * ahz) > al + bl * c + bw * s || Math.abs(dz * ahx - dx * ahz) > aw + bl * s + bw * c ||
    Math.abs(dx * bhx + dz * bhz) > bl + al * c + aw * s || Math.abs(dz * bhx - dx * bhz) > bw + al * s + aw * c);
}
const wrap = a => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

// ---------------------------------------------------------------------------------------------------- the network
/** The digits of js/data/yol_yonleri.js for this district, or null when they were made for another version of its file. */
function waysOf(data, ways) {
  if (!ways || ways.n !== data.roads.length) return null;
  let sum = 0; for (const r of data.roads) { sum += r[0]; for (let k = 4; k < r.length; k++) sum += r[k]; }
  return sum === ways.sum ? ways : null;
}

export function buildRoadNet(data, o = {}) {
  const HX = data.size[0] / 2 + data.margin, HZ = data.size[1] / 2 + data.margin, stat = {}, ways = waysOf(data, o.ways), ring = o.ring || null;
  const heightAt = o.hs ? o.hs.at : () => 0;
  stat.ways = !!ways;

  // ---- 1. the car roads as polylines in metres; way: 0 both ways, 1 one way along the points
  let lines = [], at = 0;
  for (const r of data.roads) {
    if (r[0] > 4) continue;
    const code = ways ? +ways.code[at] : 0, kmh = ways ? +ways.kmh[at] * 10 : 0; at++;
    if (code === 3 || (code > 3 && r[0] === 4)) continue;                                      // no cars (closed, buses only, a tunnel), or a private drive
    let pts = [];
    for (let k = 4; k + 1 < r.length; k += 2) { const x = r[k] * Q, z = r[k + 1] * Q, m = pts.length; if (m && Math.hypot(x - pts[m - 2], z - pts[m - 1]) < 0.3) continue; pts.push(x, z); }
    if (pts.length < 4 || polyLen(pts) <= 1.5) continue;
    if (code % 4 === 2) pts = polyRev(pts);
    if (ring && ringRoad(ring, pts)) { stat.ringPieces = (stat.ringPieces || 0) + 1; continue; }        // the ring drives by its own rules (see 3b)
    lines.push({ cls: r[0], w: r[0] > 2 ? Math.min(r[1] * Q, 5.2) : r[1] * Q, name: r[3], bridge: r[2] & 1, pts, way: code % 4 ? 1 : 0, quiet: code > 3, kmh });
  }
  stat.roads = lines.length;

  // Two roads that cross without meeting: the map has one of them in a tunnel or on a bridge, here all is one level.
  // Cars would drive through each other there, so one of the two carries no traffic: a service road rather than a street, then
  // the one that crosses the most roads (a tunnel under a quarter), else the lesser road.
  {
    const grid = new Map(), CG = 24, pairs = new Map(), count = new Int32Array(lines.length);
    lines.forEach((l, li) => {
      l.len = polyLen(l.pts); let d = 0;
      for (let k = 0; k + 3 < l.pts.length; k += 2) {
        const x0 = l.pts[k], z0 = l.pts[k + 1], x1 = l.pts[k + 2], z1 = l.pts[k + 3], sl = Math.hypot(x1 - x0, z1 - z0);
        for (let cx = Math.floor(Math.min(x0, x1) / CG); cx <= Math.floor(Math.max(x0, x1) / CG); cx++) for (let cz = Math.floor(Math.min(z0, z1) / CG); cz <= Math.floor(Math.max(z0, z1) / CG); cz++) {
          const key = cx + ',' + cz; let a = grid.get(key); if (!a) grid.set(key, a = []);
          for (let q = 0; q < a.length; q += 7) {
            const b = lines[a[q]]; if (a[q] === li) continue;
            const bx0 = a[q + 1], bz0 = a[q + 2], bx1 = a[q + 3], bz1 = a[q + 4], dax = x1 - x0, daz = z1 - z0, dbx = bx1 - bx0, dbz = bz1 - bz0, den = dax * dbz - daz * dbx; if (Math.abs(den) < 1e-9) continue;
            const t = ((bx0 - x0) * dbz - (bz0 - z0) * dbx) / den, u = ((bx0 - x0) * daz - (bz0 - z0) * dax) / den; if (t < 0 || t > 1 || u < 0 || u > 1) continue;
            const ta = d + t * sl, tb = a[q + 5] + u * a[q + 6];
            if (ta > 1.2 && ta < l.len - 1.2 && tb > 1.2 && tb < b.len - 1.2) pairs.set(a[q] + ':' + li + ':' + Math.round(ta / 4), [a[q], li]);
          }
          a.push(li, x0, z0, x1, z1, d, sl);
        }
        d += sl;
      }
    });
    let left = [...pairs.values()]; for (const [a, b] of left) { count[a]++; count[b]++; }
    const worse = (a, b) => (lines[a].cls > 3) - (lines[b].cls > 3) || count[a] - count[b] || (lines[b].bridge - lines[a].bridge) || lines[a].cls - lines[b].cls || lines[b].len - lines[a].len;     // > 0: a goes rather than b
    let dropped = 0;
    while (left.length) {
      let w = -1; for (const [a, b] of left) for (const c of [a, b]) if (w < 0 || worse(c, w) > 0) w = c;
      lines[w].drop = true; dropped++;
      left = left.filter(([a, b]) => { if (a !== w && b !== w) return true; count[a]--; count[b]--; return false; });
    }
    stat.crossings = pairs.size; stat.tunnels = dropped; if (dropped) stat.tunnelNames = lines.filter(l => l.drop).map(l => data.roadNames[l.name] || 'class ' + l.cls);
    if (dropped) lines = lines.filter(l => !l.drop);
  }

  // ---- 2. cut a road where another one ends on it
  const cellOf = (x, z, c) => Math.floor(x / c) + ',' + Math.floor(z / c);
  const endGrid = new Map();
  for (const l of lines) for (const k of [0, l.pts.length - 2]) { const key = cellOf(l.pts[k], l.pts[k + 1], 8); let a = endGrid.get(key); if (!a) endGrid.set(key, a = []); a.push(l.pts[k], l.pts[k + 1]); }
  const pieces = [];
  for (const l of lines) {
    const p = l.pts, cuts = []; let d = 0; const len = polyLen(p);
    for (let k = 0; k + 3 < p.length; k += 2) {
      const x0 = p[k], z0 = p[k + 1], x1 = p[k + 2], z1 = p[k + 3], sl = Math.hypot(x1 - x0, z1 - z0);
      for (let cx = Math.floor((Math.min(x0, x1) - 1) / 8); cx <= Math.floor((Math.max(x0, x1) + 1) / 8); cx++) for (let cz = Math.floor((Math.min(z0, z1) - 1) / 8); cz <= Math.floor((Math.max(z0, z1) + 1) / 8); cz++) {
        const a = endGrid.get(cx + ',' + cz); if (!a) continue;
        for (let q = 0; q < a.length; q += 2) {
          const u = clamp(((a[q] - x0) * (x1 - x0) + (a[q + 1] - z0) * (z1 - z0)) / (sl * sl || 1), 0, 1), t = d + u * sl;
          if (t > 1.2 && t < len - 1.2 && Math.hypot(a[q] - x0 - (x1 - x0) * u, a[q + 1] - z0 - (z1 - z0) * u) < 0.7) cuts.push(t);
        }
      }
      d += sl;
    }
    cuts.sort((a, b) => a - b);
    let from = 0;
    for (const c of cuts) { if (c - from < 1.2) continue; pieces.push({ ...l, pts: polyCut(p, from, c) }); from = c; }
    pieces.push({ ...l, pts: from > 0 ? polyCut(p, from, len) : p });
  }

  // ---- 3. nodes: end points that lie together
  const nodes = [], nodeGrid = new Map();
  const nodeAt = (x, z) => {
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) { const a = nodeGrid.get(i + ',' + j); if (a) for (const n of a) if (Math.hypot(nodes[n].x - x, nodes[n].z - z) < 0.8) return n; }
    const key = cx + ',' + cz; let a = nodeGrid.get(key); if (!a) nodeGrid.set(key, a = []);
    a.push(nodes.length); nodes.push({ x, z, ends: [], sig: false, ped: false, arm: -1 }); return nodes.length - 1;
  };
  let edges = [];
  // 3b. a road that runs into the ring ends at the mouth of its avenue: there it becomes an arm of the ring
  const arms = [];
  const atMouth = pc => {
    if (!ring) return pc;
    let p = pc.pts; const R = (k => Math.hypot(p[k] - ring.x, p[k + 1] - ring.z)); const a = R(0), b = R(p.length - 2);
    if (a > ring.mouth && b > ring.mouth) return pc;
    if (a <= ring.mouth && b <= ring.mouth) return null;                                       // (a piece that lies inside the ring altogether)
    const start = a < b, len = polyLen(p); let d = 0; if (!start) p = polyRev(p);
    while (d < len) { const q = polyAt(p, d); if (Math.hypot(q[0] - ring.x, q[1] - ring.z) >= ring.mouth) break; d += 0.25; }
    p = polyCut(p, d, len); if (p.length < 4 || polyLen(p) < 8) return null;
    const q = polyAt(p, 0); arms.push({ x: q[0], z: q[1], ph: Math.atan2(-(q[1] - ring.z), q[0] - ring.x), name: pc.name, node: -1, cls: pc.cls });
    return { ...pc, pts: start ? p : polyRev(p), arm: arms.length - 1, armEnd: start ? 0 : 1 };
  };
  for (const pc0 of pieces) {
    const pc = atMouth(pc0); if (!pc) continue;
    const p = pc.pts, len = polyLen(p); if (p.length < 4 || len < 1.5) continue;
    const a = nodeAt(p[0], p[1]), b = nodeAt(p[p.length - 2], p[p.length - 1]); if (a === b) continue;
    const e = { cls: pc.cls, w: pc.w, name: pc.name, pts: p, a, b, len, way: pc.way, quiet: pc.quiet, kmh: pc.kmh, dual: false, dead: false, sig: [0, 0] };
    if (pc.arm !== undefined) { const n = pc.armEnd ? b : a; nodes[n].arm = pc.arm; arms[pc.arm].node = n; }
    nodes[a].ends.push(e); nodes[b].ends.push(e); edges.push(e);
  }

  // ---- 4. two carriageways of one street: each is one way (the other one runs the other way on its left)
  const segGrid = new Map(), SG = 30;
  edges.forEach((e, ei) => {
    if (e.cls > 2 || e.w < 6.8) return;
    for (let k = 0; k + 3 < e.pts.length; k += 2) {
      const x0 = e.pts[k], z0 = e.pts[k + 1], x1 = e.pts[k + 2], z1 = e.pts[k + 3];
      for (let cx = Math.floor(Math.min(x0, x1) / SG); cx <= Math.floor(Math.max(x0, x1) / SG); cx++) for (let cz = Math.floor(Math.min(z0, z1) / SG); cz <= Math.floor(Math.max(z0, z1) / SG); cz++) {
        const key = cx + ',' + cz; let a = segGrid.get(key); if (!a) segGrid.set(key, a = []); a.push(ei, k);
      }
    }
  });
  let duals = 0;
  edges.forEach((e, ei) => {
    if (e.cls > 2 || e.w < 6.8 || e.len < 12 || (ways && !e.way)) return;
    const n = Math.max(2, Math.round(e.len / 8)); let hit = 0;
    for (let s = 0; s < n; s++) {
      const [px, pz, tx, tz] = polyAt(e.pts, e.len * (s + 0.5) / n), cx = Math.floor(px / SG), cz = Math.floor(pz / SG); let found = false;
      for (let i = cx - 1; i <= cx + 1 && !found; i++) for (let j = cz - 1; j <= cz + 1 && !found; j++) {
        const a = segGrid.get(i + ',' + j); if (!a) continue;
        for (let q = 0; q < a.length && !found; q += 2) {
          const b = edges[a[q]]; if (a[q] === ei || (e.name >= 0 && b.name !== e.name) || (e.name < 0 && b.name >= 0)) continue;
          const k = a[q + 1], x0 = b.pts[k], z0 = b.pts[k + 1], x1 = b.pts[k + 2], z1 = b.pts[k + 3], sl = Math.hypot(x1 - x0, z1 - z0) || 1;
          if ((x1 - x0) / sl * tx + (z1 - z0) / sl * tz > -0.8) continue;                      // it has to run the other way
          const u = clamp(((px - x0) * (x1 - x0) + (pz - z0) * (z1 - z0)) / (sl * sl), 0, 1), dx = x0 + (x1 - x0) * u - px, dz = z0 + (z1 - z0) * u - pz;
          const side = dx * tz - dz * tx, along = dx * tx + dz * tz;                           // left of (tx, tz) is (tz, -tx)
          if (Math.abs(along) < 5 && side > 4.5 && side < (e.name >= 0 ? 42 : 20)) found = true;
        }
      }
      if (found) hit++;
    }
    if (hit / n >= 0.6) { e.dual = true; duals++; }
  });
  stat.dual = duals;
  // without the map's directions a narrow street counts as one way, in the order of its points
  for (const e of edges) { if (!ways && (e.dual || e.w < 6.8)) e.way = 1; e.one = e.way === 1 || e.w < TWO_LANES; }

  // ---- 5. join pieces that only continue each other
  for (let ni = 0; ni < nodes.length; ni++) {
    const N = nodes[ni]; if (N.ends.length !== 2 || N.arm >= 0) continue;
    let [e1, e2] = N.ends; if (e1 === e2 || e1.cls !== e2.cls || Math.abs(e1.w - e2.w) > 0.6 || e1.dual !== e2.dual || e1.way !== e2.way || e1.quiet !== e2.quiet) continue;
    if (e1.one) { if (e1.b !== ni) { const t = e1; e1 = e2; e2 = t; } if (e1.b !== ni || e2.a !== ni) continue; }        // a one-way street keeps its direction
    else { if (e1.b !== ni) { e1.pts = polyRev(e1.pts); const t = e1.a; e1.a = e1.b; e1.b = t; } if (e2.a !== ni) { e2.pts = polyRev(e2.pts); const t = e2.a; e2.a = e2.b; e2.b = t; } }
    if (e1.a === e2.b) continue;                                                                                                  // a loop stays in two pieces
    e1.pts = e1.pts.concat(e2.pts.slice(2)); e1.len = polyLen(e1.pts); e1.b = e2.b; e1.kmh = Math.min(e1.kmh || 99, e2.kmh || 99) % 99; e2.dead = true; N.ends = [];
    const far = nodes[e1.b].ends; far[far.indexOf(e2)] = e1;
  }
  edges = edges.filter(e => !e.dead);

  // ---- 6. signal points: a stop line on the road towards the nearest junction, or a crossing of its own between junctions
  const isJunc = n => nodes[n].ends.length >= 3;
  const splits = new Map(); let sigOn = 0, sigNear = 0;
  for (let k = 0; k + 1 < data.signals.length; k += 2) {
    const sx = data.signals[k] * Q, sz = data.signals[k + 1] * Q; let best = null, bd = 3.0, bt = 0;
    if (ring && Math.hypot(sx - ring.x, sz - ring.z) < ring.mouth + 4) continue;                 // no signals on the ring
    for (const e of edges) {
      const p = e.pts; let d = 0;
      for (let q = 0; q + 3 < p.length; q += 2) {
        const x0 = p[q], z0 = p[q + 1], x1 = p[q + 2], z1 = p[q + 3], sl = Math.hypot(x1 - x0, z1 - z0) || 1;
        if (Math.min(x0, x1) - 3 > sx || Math.max(x0, x1) + 3 < sx || Math.min(z0, z1) - 3 > sz || Math.max(z0, z1) + 3 < sz) { d += sl; continue; }
        const u = clamp(((sx - x0) * (x1 - x0) + (sz - z0) * (z1 - z0)) / (sl * sl), 0, 1), dd = Math.hypot(sx - x0 - (x1 - x0) * u, sz - z0 - (z1 - z0) * u);
        if (dd < bd) { bd = dd; best = e; bt = d + u * sl; }
        d += sl;
      }
    }
    if (best) {
      sigOn++;
      const dA = bt, dB = best.len - bt, okA = dA <= 45 && isJunc(best.a), okB = dB <= 45 && isJunc(best.b);
      if (okA && (!okB || dA <= dB)) { nodes[best.a].sig = true; best.sig[0] = best.sig[0] ? Math.min(best.sig[0], dA) : dA; }
      else if (okB) { nodes[best.b].sig = true; best.sig[1] = best.sig[1] ? Math.min(best.sig[1], dB) : dB; }
      else if (Math.min(dA, dB) > 16) { let a = splits.get(best); if (!a) splits.set(best, a = []); a.push(bt); }
    } else {
      let bn = -1, nd = 25;
      for (let n = 0; n < nodes.length; n++) if (isJunc(n)) { const d = Math.hypot(nodes[n].x - sx, nodes[n].z - sz); if (d < nd) { nd = d; bn = n; } }
      if (bn >= 0) { nodes[bn].sig = true; sigNear++; }
    }
  }
  for (const [e, list] of splits) {
    list.sort((a, b) => a - b); let from = 0, cur = e; const whole = e.pts, total = e.len, endNode = e.b, endSig = e.sig[1];
    for (const t of list) {
      if (t - from < 16 || total - t < 16) continue;
      const [x, z] = polyAt(whole, t), n = nodeAt(x, z); if (nodes[n].ends.length) continue;
      nodes[n].sig = nodes[n].ped = true;
      cur.pts = polyCut(whole, from, t); cur.len = t - from; cur.b = n; cur.sig = [cur.sig[0], 0];
      const nx = { ...e, pts: null, a: n, b: endNode, sig: [0, endSig] }; nodes[n].ends.push(cur, nx); edges.push(nx);
      const far = nodes[endNode].ends; far[far.indexOf(cur)] = nx; cur = nx; from = t;
    }
    if (cur !== e || from > 0) { cur.pts = polyCut(whole, from, total); cur.len = total - from; }
  }
  stat.signalsOnRoad = sigOn; stat.signalsNearJunction = sigNear; stat.pedCrossings = nodes.filter(n => n.ped).length;
  edges.forEach((e, i) => { e.id = i; });
  stat.edges = edges.length;
  beside(edges);
  for (const e of edges) crossSection(e, o.inRoad);

  return finishNet({ data, nodes, edges, stat, HX, HZ, heightAt, ring, arms, zebras: o.zebras || [], bus: o.bus });
}

/** Is this road a piece of the ring itself? */
function ringRoad(ring, p) { for (let k = 0; k < p.length; k += 2) { const r = Math.hypot(p[k] - ring.x, p[k + 1] - ring.z); if (r < ring.r0 - 2 || r > ring.mouth) return false; } return true; }

/**
 * Roads that run beside each other (the two carriageways of an avenue, a slip road): each keeps to its own part of the way between them. Sets e.nR and
 * e.nL, how far a road may reach to its right and its left at most. The map gives the middle of every carriageway, but one width for them all.
 */
function beside(edges) {
  const G = 24, grid = new Map(), key = (i, j) => (i + 4096) * 8192 + j + 4096;
  for (const e of edges) for (let k = 0; k + 3 < e.pts.length; k += 2) {
    const x0 = e.pts[k], z0 = e.pts[k + 1], x1 = e.pts[k + 2], z1 = e.pts[k + 3];
    for (let i = Math.floor(Math.min(x0, x1) / G); i <= Math.floor(Math.max(x0, x1) / G); i++) for (let j = Math.floor(Math.min(z0, z1) / G); j <= Math.floor(Math.max(z0, z1) / G); j++) { const q = key(i, j); let a = grid.get(q); if (!a) grid.set(q, a = []); a.push(e, k); }
  }
  const FAR = 14;
  for (const e of edges) {
    const n = Math.max(2, Math.min(24, Math.round(e.len / 6))), rs = [], ls = [];
    for (let s = 0; s < n; s++) {
      const [px, pz, tx, tz] = polyAt(e.pts, e.len * (s + 0.5) / n); let r = 99, l = 99;
      for (let i = Math.floor((px - FAR) / G); i <= Math.floor((px + FAR) / G); i++) for (let j = Math.floor((pz - FAR) / G); j <= Math.floor((pz + FAR) / G); j++) {
        const a = grid.get(key(i, j)); if (!a) continue;
        for (let q = 0; q < a.length; q += 2) {
          const b = a[q]; if (b === e) continue; const k = a[q + 1], x0 = b.pts[k], z0 = b.pts[k + 1], dx = b.pts[k + 2] - x0, dz = b.pts[k + 3] - z0, sl = Math.hypot(dx, dz) || 1;
          if (Math.abs(dx * tx + dz * tz) < 0.9 * sl) continue;
          const u = clamp(((px - x0) * dx + (pz - z0) * dz) / (sl * sl), 0, 1), ex = x0 + dx * u - px, ez = z0 + dz * u - pz; if (Math.abs(ex * tx + ez * tz) > 1.5) continue;
          const side = ez * tx - ex * tz, D = Math.abs(side); if (D < 1.6 || D > (e.w + b.w) / 2) continue;       // (closer than this it is one road drawn twice)
          const mine = D * e.w / (e.w + b.w); if (side > 0) r = Math.min(r, mine); else l = Math.min(l, mine);
        }
      }
      rs.push(r); ls.push(l);
    }
    rs.sort((a, b) => a - b); ls.sort((a, b) => a - b); const q = Math.floor(n * 0.2); e.nR = rs[q]; e.nL = ls[q];
  }
}

/**
 * How a road's width is used: e.R and e.L metres from the drawn centre line to the right and the left kerb, e.pr and e.pl a strip for
 * parked cars at each of them, e.off[dir] the lanes of each direction as offsets to the right of that direction, kerb lane first.
 */
function crossSection(e, inRoad) {
  e.R = e.L = e.w / 2; e.real = false;
  if (inRoad && e.len > 8) {
    // the district draws this road at its real width: feel for the kerbs on both sides (medians over the road's length)
    const rs = [], ls = [], n = Math.max(3, Math.min(14, Math.round(e.len / 6)));
    for (let s = 0; s < n; s++) {
      const [x, z, tx, tz] = polyAt(e.pts, e.len * (s + 0.5) / n); if (!inRoad(x, z)) continue;
      for (const [sg, out] of [[1, rs], [-1, ls]]) { let d = 0; while (d < 18 && inRoad(x - tz * sg * (d + 0.25), z + tx * sg * (d + 0.25))) d += 0.25; out.push(d); }
    }
    if (rs.length * 2 >= n) {
      const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; }, r = med(rs), l = med(ls);
      if (r + l > 3 && r + l < 34) { e.R = r; e.L = l; e.w = r + l; e.real = true; e.one = e.way === 1 || e.w < TWO_LANES; }
    }
  }
  if (e.nR < e.R || e.nL < e.L) { e.R = Math.max(1.4, Math.min(e.R, e.nR)); e.L = Math.max(1.4, Math.min(e.L, e.nL)); e.w = e.R + e.L; e.shared = true; if (!e.way && e.w < TWO_LANES) e.one = true; }
  const w = e.w, P = 2.05; e.pr = e.pl = 0;                                                    // a parked car, its wheels at the kerb
  if (!e.quiet && e.len > 24 && !e.bridge) {
    if (e.one) {
      const left = !e.dual;
      if (e.cls === 3) { if (w >= 7.4 && left) e.pr = e.pl = P; else if (w >= 5.1) { if (left && (e.name * 7 + e.cls) % 3 === 0) e.pl = P; else e.pr = P; } }
      else if (e.cls === 2 || (e.cls === 1 && e.real)) { e.pr = w >= 7.8 ? P : 0; if (w >= 11 && left) e.pl = P; }
    } else if (e.cls === 3 || e.cls === 2 || (e.cls === 1 && e.real)) { if (w >= 9.8) e.pr = e.pl = P; else if (w >= 7.9) e.pr = P; }
  }
  const U = w - e.pr - e.pl, mid = ((e.R - e.pr) - (e.L - e.pl)) / 2;                          // what is left for driving, and where its middle lies
  e.off = [[], []];
  if (e.one) {
    const n = e.cls >= 3 ? (U >= 7.4 ? 2 : 1) : clamp(Math.floor((U - 0.4) / 2.8), 1, 4), lw = Math.min(3.4, (U - 0.4) / n);
    for (let j = 0; j < n; j++) e.off[0].push(mid + ((n - 1) / 2 - j) * lw);
  } else {
    const half = U / 2, n = e.cls >= 3 && !(e.real && half > 6) ? 1 : clamp(Math.floor((half - 0.35) / 2.75), 1, 4), lw = Math.min(3.4, (half - 0.35) / n), c = n > 1 ? Math.max(half - 0.3 - n * lw / 2, n * lw / 2) : half / 2;
    for (let j = 0; j < n; j++) { const q = c + ((n - 1) / 2 - j) * lw; e.off[0].push(mid + q); e.off[1].push(-mid + q); }
  }
}

/** Lanes, junction curves, what crosses what, signal groups, the ring: the second half of buildRoadNet. */
function finishNet({ data, nodes, edges, stat, HX, HZ, heightAt, ring, arms, zebras, bus }) {
  // ---- 7. how far each road end stays clear of its junction; roads too short to hold a car melt into one junction
  const dirOut = (e, end) => { const d = Math.min(6, e.len * 0.5), p = polyAt(e.pts, end ? e.len - d : d), q = end ? e.b : e.a; const dx = p[0] - nodes[q].x, dz = p[1] - nodes[q].z, l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  const group = nodes.map((_, i) => i), find = i => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  const boundary = n => nodes[n].ends.length === 1 && nodes[n].arm < 0 && (Math.abs(nodes[n].x) > HX - 8 || Math.abs(nodes[n].z) > HZ - 8);
  let trims = null;
  for (let pass = 0; pass < 4; pass++) {
    const at = new Map();                   // junction (group root) -> [{ e, end, dx, dz, hw }]
    for (const e of edges) { if (e.inner) continue; for (const end of [0, 1]) { const g = find(end ? e.b : e.a), d = dirOut(e, end); let a = at.get(g); if (!a) at.set(g, a = []); a.push({ e, end, dx: d[0], dz: d[1], hw: Math.max(e.R, e.L) }); } }
    trims = new Map(); let merged = false;
    const lit = new Set(); for (let n = 0; n < nodes.length; n++) if (nodes[n].sig) lit.add(find(n));
    for (const [g, list] of at) for (const A of list) {
      let t = 0; const n = A.end ? A.e.b : A.e.a;
      if (nodes[n].arm >= 0) t = 0;
      else if (list.length === 1) t = boundary(n) ? 0 : 0.5;
      else if (list.length === 2 && !lit.has(g)) t = 2.2;
      else if (nodes[n].ped && list.length === 2) t = 3;
      else {
        for (const B of list) {
          if (B === A) continue;
          const c = A.dx * B.dx + A.dz * B.dz, s = Math.sqrt(Math.max(0, 1 - c * c));
          if (c < -0.9) continue;                                                           // the road straight across
          if (s < 0.42) { if ((B.end ? B.e.b : B.e.a) === n) t = Math.max(t, Math.min(9, (A.hw + B.hw) / Math.max(s, 0.3))); continue; }   // a fork
          t = Math.max(t, (B.hw + Math.max(0, c) * A.hw) / s + 1.2);
        }
        t = clamp(t, 3, 17);
      }
      trims.set(A.e.id * 2 + A.end, t);
    }
    for (const e of edges) {
      if (e.inner) continue;
      const room = e.len - trims.get(e.id * 2) - trims.get(e.id * 2 + 1);
      if (room < 7 && !boundary(e.a) && !boundary(e.b) && nodes[e.a].arm < 0 && nodes[e.b].arm < 0 && nodes[e.a].ends.length > 1 && nodes[e.b].ends.length > 1) { e.inner = true; group[find(e.a)] = find(e.b); merged = true; }
      else if (room < 7) { const k = e.len / (trims.get(e.id * 2) + trims.get(e.id * 2 + 1) + 7); trims.set(e.id * 2, trims.get(e.id * 2) * k); trims.set(e.id * 2 + 1, trims.get(e.id * 2 + 1) * k); }
    }
    if (!merged) break;
  }
  stat.inner = edges.filter(e => e.inner).length;

  // ---- 8. lanes
  const segs = [], juncOf = new Map(), juncs = [];
  const junc = n => { const g = find(n); let j = juncOf.get(g); if (j === undefined) { j = juncs.length; juncOf.set(g, j); juncs.push({ id: j, x: 0, z: 0, n: 0, ins: [], outs: [], conns: [], sig: false, ped: false, ctrl: -1, arm: -1 }); } return j; };
  for (let n = 0; n < nodes.length; n++) if (nodes[n].ends.length) { const J = juncs[junc(n)]; J.x += nodes[n].x; J.z += nodes[n].z; J.n++; if (nodes[n].sig) J.sig = true; if (nodes[n].ped) J.ped = true; if (nodes[n].arm >= 0) J.arm = nodes[n].arm; }
  for (const J of juncs) { J.x /= J.n; J.z /= J.n; }
  const mkSeg = (pts, conn, o) => {
    const L = polyLen(pts), n = Math.max(1, Math.round(L / (conn ? DS_CONN : DS_LANE))), ds = L / n;
    const X = new Float32Array(n + 1), Z = new Float32Array(n + 1), Y = new Float32Array(n + 1), TX = new Float32Array(n + 1), TZ = new Float32Array(n + 1), lim = new Float32Array(n + 1);
    let k = 0, d0 = 0, sl = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);
    for (let i = 0; i <= n; i++) {
      const d = Math.min(L, i * ds);
      while (d > d0 + sl && k + 5 < pts.length) { d0 += sl; k += 2; sl = Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]); }
      const t = sl > 1e-6 ? clamp((d - d0) / sl, 0, 1) : 0;
      X[i] = pts[k] + (pts[k + 2] - pts[k]) * t; Z[i] = pts[k + 1] + (pts[k + 3] - pts[k + 1]) * t; Y[i] = heightAt(X[i], Z[i]);
    }
    for (let i = 0; i <= n; i++) { const a = i ? i - 1 : 0, b = i < n ? i + 1 : n, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz) || 1; TX[i] = dx / l; TZ[i] = dz / l; }
    const s = { id: segs.length, conn, L, n, ds, X, Z, Y, TX, TZ, lim, ...o }; segs.push(s); return s;
  };
  /** Speed limit at every sample: the road's own, less in bends and on humps, and early enough before them to brake gently. */
  const limits = (s, v0) => {
    const { X, Z, Y, lim, n, ds } = s, w = Math.max(1, Math.round(3 / ds));
    for (let i = 0; i <= n; i++) {
      let v = v0; const a = Math.max(0, i - w), b = Math.min(n, i + w);
      if (b - a >= 2 && i > a && i < b) {
        const ux = X[i] - X[a], uz = Z[i] - Z[a], vx = X[b] - X[i], vz = Z[b] - Z[i], lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
        const ang = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)), kappa = ang / (0.5 * (lu + lv) || 1);
        if (kappa > 1e-4) v = Math.min(v, Math.max(2.8, Math.sqrt(A_LAT / kappa)));
        const bend = Math.abs((Y[b] - Y[i]) / (lv || 1) - (Y[i] - Y[a]) / (lu || 1));                     // a hump or a dip: slower
        if (bend > 0.035) v = Math.min(v, Math.max(3.5, 6.8 - bend * 14));
      }
      lim[i] = v;
    }
    for (let i = n - 1; i >= 0; i--) lim[i] = Math.min(lim[i], Math.sqrt(lim[i + 1] * lim[i + 1] + 2 * 1.4 * ds));
    for (let i = 1; i <= n; i++) lim[i] = Math.min(lim[i], Math.sqrt(lim[i - 1] * lim[i - 1] + 2 * 2.2 * ds));
  };
  const roadSpeed = e => { const v = e.kmh ? Math.min(SPEED[e.cls] * 1.15, e.kmh / 3.6 * 1.08) : SPEED[e.cls]; return e.w < 5 ? Math.min(v, 4.2) : v; };
  for (const e of edges) {
    if (e.inner) continue;
    const tA = trims.get(e.id * 2), tB = trims.get(e.id * 2 + 1), mid = fillet(e.pts, 1 + 0.6 * Math.min(e.w, 14)), mlen = polyLen(mid), k = mlen / e.len, v0 = roadSpeed(e);
    e.lanes = [];
    for (const dir of e.one ? [0] : [0, 1]) {
      const from = dir ? e.b : e.a, to = dir ? e.a : e.b, t1 = dir ? tA : tB, t0 = dir ? tB : tA, sig = e.sig[dir ? 0 : 1], sigBack = e.sig[dir ? 1 : 0], row = [];
      let c = polyCut(mid, tA * k, mlen - tB * k); if (dir) c = polyRev(c);
      e.off[dir].forEach((off, idx) => {
        const pts = offsetRight(c, off); if (pts.length < 4 || polyLen(pts) < 3) return;
        const s = mkSeg(pts, false, { cls: e.cls, w: e.w, off, idx, lanes: e.off[dir].length, edge: e.id, dir, from: junc(from), to: junc(to), nodeFrom: from, nodeTo: to, exit: boundary(to), entry: boundary(from), toArm: nodes[to].arm, fromArm: nodes[from].arm,
          row: e.id * 2 + dir, outs: [], outW: [], ins: 0, stopS: 0, ctrl: -1, grp: 0, post: null, dead: false, hw: e.w / 2, zones: null, keep: 0, left: -1, right: -1, slow: e.w < 5, quiet: e.quiet,
          // from the middle of the lane: to the kerb (or the parked cars) on the right, to the middle line of the road, to the kerb on the far left
          kerb: (dir ? e.L - e.pl : e.R - e.pr) - off, half: e.one ? off + e.L - e.pl : off - (dir ? -1 : 1) * ((e.R - e.pr) - (e.L - e.pl)) / 2, far: off + (dir ? e.R - e.pr : e.L - e.pl), two: !e.one });
        s.stopS = sig > t1 ? clamp(s.L - (sig + 3 - t1), Math.min(6, s.L), s.L) : s.L;
        s.sigAt = sig > 0 ? sig : 0;
        // the crossing at the far side of a signal junction stays free: a car enters this lane only if it can clear it
        if (sigBack > 0 && sigBack - t0 > -2 && sigBack - t0 < s.L - 9) s.keep = Math.max(0, sigBack - t0 + 2.6);
        limits(s, v0); row.push(s); e.lanes.push(s);
        if (!s.exit && s.toArm < 0) juncs[s.to].ins.push(s.id); if (!s.entry && s.fromArm < 0) juncs[s.from].outs.push(s.id);
      });
      for (let j = 0; j < row.length; j++) { row[j].right = j ? row[j - 1].id : -1; row[j].left = j + 1 < row.length ? row[j + 1].id : -1; }
    }
  }
  stat.lanes = segs.length;

  // ---- 8b. zebra crossings: where each lane passes one. Nobody stops on it, cars wait before it for people who cross
  const zebraList = [];
  for (const [ax, az, bx, bz] of zebras) {
    const zl = Math.hypot(bx - ax, bz - az); if (zl < 3) continue;
    const id = zebraList.push({ ax, az, bx, bz, len: zl, ux: (bx - ax) / zl, uz: (bz - az) / zl, hw: 2 }) - 1;
    for (const e of edges) {
      if (e.inner || !e.lanes) continue;
      for (const s of e.lanes) for (let k = 0; k < s.n; k++) {
        const x0 = s.X[k], z0 = s.Z[k], dx = s.X[k + 1] - x0, dz = s.Z[k + 1] - z0; if (Math.abs(x0 - (ax + bx) / 2) > zl / 2 + 4 || Math.abs(z0 - (az + bz) / 2) > zl / 2 + 4) continue;
        const den = dx * (bz - az) - dz * (bx - ax); if (Math.abs(den) < 1e-6) continue;
        const t = ((ax - x0) * (bz - az) - (az - z0) * (bx - ax)) / den, u = ((ax - x0) * dz - (az - z0) * dx) / den; if (t < 0 || t >= 1 || u < 0 || u > 1) continue;
        const c = Math.abs(dx * (bz - az) - dz * (bx - ax)) / (s.ds * zl), half = 2 / Math.max(0.5, c) + 0.4, at = (k + t) * s.ds;
        (s.zones ||= []).push([at - half, at + half, id]); break;
      }
    }
  }
  for (const s of segs) if (s.zones) {
    s.zones.sort((a, b) => a[0] - b[0]);
    // a stop line near a zebra lies before it, not on it or behind it
    if (s.stopS < s.L - 0.5 || nodes[s.nodeTo].sig) for (const z of s.zones) if (z[1] > s.stopS - 1 && z[0] < s.stopS + 9 && z[0] > 7) { s.stopS = Math.min(s.stopS, z[0] - 0.4); break; }
  }
  stat.zebras = zebraList.length;
  /** Would a stop line painted across the lanes of this row at `at` metres (it may lie beyond the end of the lanes) touch a zebra? */
  const paintOnZebra = (s, at, w, c) => {
    if (!zebraList.length) return false; const i = Math.min(s.n, Math.max(0, Math.round(at / s.ds))), tx = s.TX[i], tz = s.TZ[i], d = at - i * s.ds;
    for (const Z of zebraList) {
      const mx = s.X[i] - Z.ax, mz = s.Z[i] - Z.az; if (mx * mx + mz * mz > (Z.len + w + 12) * (Z.len + w + 12)) continue;
      for (let u = -w / 2; u <= w / 2 + 0.01; u += 0.3) { const x = mx + tx * d - tz * (c + u), z = mz + tz * d + tx * (c + u), a = x * Z.ux + z * Z.uz; if (a > -0.4 && a < Z.len + 0.4 && Math.abs(z * Z.ux - x * Z.uz) < Z.hw + 0.55) return true; }
    }
    return false;
  };

  // ---- 9. curves through the junctions. Where a junction is several nodes joined by short pieces of road, the curve
  // follows those pieces from the node it arrives at to the node it leaves from.
  const innerOf = new Map();
  for (const e of edges) if (e.inner) for (const [n, to, rev] of [[e.a, e.b, false], [e.b, e.a, true]]) { let a = innerOf.get(n); if (!a) innerOf.set(n, a = []); a.push({ e, to, rev }); }
  const innerPath = (a, b) => {
    const dist = new Map([[a, 0]]), prev = new Map(), open = [a];
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (dist.get(open[i]) < dist.get(open[bi])) bi = i;
      const n = open.splice(bi, 1)[0]; if (n === b) break;
      for (const h of innerOf.get(n) || []) { const c = dist.get(n) + h.e.len * (h.rev && h.e.one ? 4 : 1); if (!dist.has(h.to) || c < dist.get(h.to)) { dist.set(h.to, c); prev.set(h.to, { n, h }); if (!open.includes(h.to)) open.push(h.to); } }
    }
    if (!prev.has(b)) return null;
    const hops = []; for (let n = b; n !== a;) { const q = prev.get(n); hops.push(q.h); n = q.n; } hops.reverse();
    let pts = [], hi = 9, lo = -9;
    for (const h of hops) { const q = h.rev ? polyRev(h.e.pts) : h.e.pts, r = h.rev ? h.e.L : h.e.R, l = h.rev ? h.e.R : h.e.L; pts = pts.length ? pts.concat(q.slice(2)) : q.slice(); hi = Math.min(hi, r - 1.3); lo = Math.max(lo, h.e.one ? 1.3 - l : 0.9); }
    return { pts, hi, lo: Math.min(lo, hi) };
  };
  const endDir = s => [s.TX[s.n], s.TZ[s.n]], startDir = s => [s.TX[0], s.TZ[0]];
  const curve = (J, a, b) => {
    const A = segs[a], B = segs[b], n = A.n, x0 = A.X[n], z0 = A.Z[n], x3 = B.X[0], z3 = B.Z[0], [tx0, tz0] = endDir(A), [tx1, tz1] = startDir(B);
    const d = Math.hypot(x3 - x0, z3 - z0); if (d < 0.5) return null;
    const cosT = tx0 * tx1 + tz0 * tz1, cross = tx0 * tz1 - tz0 * tx1; let pts = [];
    if (A.nodeTo === B.nodeFrom) {
      if (cosT < -0.75) return null;                                                          // nearly back the way it came
      if (((x3 - x0) * tx0 + (z3 - z0) * tz0) / d < -0.3) return null;                         // a car cannot turn on the spot
      bezier(pts, x0, z0, tx0, tz0, x3, z3, tx1, tz1, d * (0.36 + 0.1 * Math.max(0, -cosT)));
    } else {
      const ip = innerPath(A.nodeTo, B.nodeFrom); if (!ip) return null;
      const mid = offsetRight(ip.pts, clamp((A.off + B.off) / 2, ip.lo, ip.hi)); let q0 = 0, q1 = mid.length;
      while (q0 < q1 && (mid[q0] - x0) * tx0 + (mid[q0 + 1] - z0) * tz0 < 3 && Math.hypot(mid[q0] - x0, mid[q0 + 1] - z0) < 14) q0 += 2;      // points behind the start
      while (q1 > q0 && (x3 - mid[q1 - 2]) * tx1 + (z3 - mid[q1 - 1]) * tz1 < 3 && Math.hypot(mid[q1 - 2] - x3, mid[q1 - 1] - z3) < 14) q1 -= 2;  // points beyond the end
      pts.push(x0, z0, x0 + tx0 * 1.5, z0 + tz0 * 1.5); for (let q = q0; q < q1; q += 2) pts.push(mid[q], mid[q + 1]); pts.push(x3 - tx1 * 1.5, z3 - tz1 * 1.5, x3, z3);
      pts = fillet(pts, 4.5);
    }
    // cross > 0 turns to the right
    const turn = cosT > 0.8 ? 0 : cross > 0 ? -1 : 1;
    const c = mkSeg(pts, true, { cls: Math.max(A.cls, B.cls), w: Math.min(A.w, B.w), from: a, target: b, junc: J.id, conf: [], till: [], sib: [], sibDiv: [], turn, held: 0, dead: false });
    limits(c, Math.min(A.lim[A.n], B.lim[0], Math.max(4.2, Math.min(SPEED[A.cls], SPEED[B.cls]))));
    c.tight = false; for (let q = 0; q <= c.n; q++) if (c.lim[q] < 4.4) c.tight = true;         // a radius under about 9 m
    J.conns.push(c.id); A.outs.push(c.id); B.ins++;
    return c;
  };
  for (const J of juncs) {
    // the lanes of one direction arrive and leave together
    const rows = list => { const m = new Map(); for (const s of list) { const S = segs[s], k = S.edge * 2 + S.dir; let a = m.get(k); if (!a) m.set(k, a = []); a.push(S); } for (const a of m.values()) a.sort((p, q) => p.idx - q.idx); return [...m.values()]; };
    const ins = rows(J.ins), outs = rows(J.outs);
    for (const I of ins) {
      const n = I.length, [tx, tz] = endDir(I[0]);
      const ways = outs.filter(O => O[0].edge !== I[0].edge).map(O => { const [ux, uz] = startDir(O[0]); return { O, a: Math.atan2(tx * uz - tz * ux, tx * ux + tz * uz) }; }).sort((p, q) => q.a - p.a);      // from the right to the left
      // the way straight on: the one that carries on this road (as big, as many lanes), not just the straightest
      const bend = w => Math.abs(w.a) + 0.22 * Math.max(0, w.O[0].cls - I[0].cls) + 0.14 * Math.max(0, n - w.O.length);
      let mid = -1; ways.forEach((w, k) => { if (Math.abs(w.a) < 0.85 && (mid < 0 || bend(w) < bend(ways[mid]))) mid = k; });
      ways.forEach(({ O, a }, k) => {
        const m = O.length;
        if (k === mid) {                                                                      // straight on: every lane, spread over the lanes there are
          for (let j = 0; j < n; j++) { const lo = Math.floor(j * m / n), hi = Math.max(lo, Math.ceil((j + 1) * m / n) - 1); for (let q = lo; q <= hi; q++) curve(J, I[j].id, O[q].id); }
        } else {
          const right = mid >= 0 ? k < mid : a > 0;                                            // a turn: from the lane on that side (without a way straight on, half of the lanes each)
          const c = mid >= 0 || ways.length === 1 ? (ways.length === 1 ? Math.min(n, m) : 1) : Math.min(m, Math.ceil(n / 2));
          for (let j = 0; j < c; j++) curve(J, I[right ? j : n - 1 - j].id, O[right ? j : m - 1 - j].id);
        }
      });
    }
  }
  stat.connectors = segs.length - stat.lanes;

  // ---- 9a. the ring: a way in from every lane that arrives at it, a way out to every lane that leaves
  const R = ring ? ringWays({ ring, arms, segs, mkSeg, limits }) : null;

  // ---- 9b. the map draws a few yards and gateways through houses: a lane on which a car would brush a building carries none
  const inHouse = houseTest(data); let cut = 0;
  for (const s of segs) {
    let hit = false;
    for (let k = 0; k <= s.n && !hit; k++) { const rx = -s.TZ[k] * 0.95, rz = s.TX[k] * 0.95; hit = inHouse(s.X[k], s.Z[k]) || inHouse(s.X[k] + rx, s.Z[k] + rz) || inHouse(s.X[k] - rx, s.Z[k] - rz); }
    if (hit) { s.dead = true; cut++; }
  }
  stat.throughHouses = cut;

  // ---- 9c. tram tracks: where lanes cross them, run along with them, or lie on them the wrong way
  const rails = tracks(data.rail, segs, stat);

  // ---- 10. roads that lead nowhere, or that nothing leads to, carry no cars (into a lane that no curve leads to, drivers come over from the lane beside it)
  const beside = s => [s.left, s.right].some(q => q >= 0 && !segs[q].dead && (segs[q].entry || fedNow[q])); let fedNow = null;
  for (let again = true; again;) {
    again = false;
    const fed = new Uint8Array(segs.length); for (const s of segs) if (s.conn && !s.dead && s.target !== undefined && (s.ringOut !== undefined || !segs[s.from].dead)) fed[s.target] = 1;
    fedNow = fed; for (const s of segs) if (!s.conn && !s.dead && !fed[s.id] && !s.entry && s.L > 40 && beside(s)) fed[s.id] = 2;
    for (const s of segs) {
      if (s.conn || s.dead) continue;
      const out = s.exit || s.outs.some(c => !segs[c].dead && (segs[c].ringIn !== undefined || !segs[segs[c].target].dead));
      if (!out || !(s.entry || fed[s.id])) { s.dead = true; again = true; for (const c of s.outs) segs[c].dead = true; }
    }
    for (const s of segs) if (s.conn && !s.dead && s.target !== undefined && segs[s.target].dead) { s.dead = true; again = true; }
  }
  // what is left may fall apart into pieces; a small ring of streets with no way in or out is dropped as well
  {
    const comp = new Int32Array(segs.length).fill(-1), lenOf = [], open = [], next = segs.map(() => []);
    for (const s of segs) if (s.conn && !s.dead && s.from !== undefined && s.target !== undefined) { next[s.from].push(s.target); next[s.target].push(s.from); }
    if (R) { const hub = [...R.ins, ...R.outs].filter(c => !segs[c].dead).map(c => segs[c].from ?? segs[c].target); for (let k = 1; k < hub.length; k++) { next[hub[0]].push(hub[k]); next[hub[k]].push(hub[0]); } }
    for (const s0 of segs) {
      if (s0.conn || s0.dead || comp[s0.id] >= 0) continue;
      const id = lenOf.length, stack = [s0.id]; comp[s0.id] = id; let len = 0, isOpen = false;
      while (stack.length) { const s = segs[stack.pop()]; len += s.L; if (s.exit || s.entry) isOpen = true; for (const q of next[s.id]) if (comp[q] < 0) { comp[q] = id; stack.push(q); } }
      lenOf.push(len); open.push(isOpen);
    }
    for (const s of segs) if (!s.conn && !s.dead && !open[comp[s.id]] && lenOf[comp[s.id]] < 900) { s.dead = true; for (const c of s.outs) segs[c].dead = true; }
    for (const s of segs) if (s.conn && !s.dead && ((s.from !== undefined && segs[s.from].dead) || (s.target !== undefined && segs[s.target].dead))) s.dead = true;
  }
  let live = 0, liveLen = 0;
  for (const s of segs) { if (s.conn) continue; s.outs = s.outs.filter(c => !segs[c].dead); s.use = 0; if (!s.dead) { live++; liveLen += s.L; } if (s.left >= 0 && segs[s.left].dead) s.left = -1; if (s.right >= 0 && segs[s.right].dead) s.right = -1; }
  if (R) { R.ins = R.ins.filter(c => !segs[c].dead); R.outs = R.outs.filter(c => !segs[c].dead); for (const a of R.arms) { a.ins = a.ins.filter(c => !segs[c].dead); a.outs = a.outs.filter(c => !segs[c].dead); } }
  traffic(segs, edges, R);
  for (const J of juncs) { J.conns = J.conns.filter(c => !segs[c].dead); J.ins = J.ins.filter(c => !segs[c].dead); J.outs = J.outs.filter(c => !segs[c].dead); }
  stat.liveLanes = live; stat.liveKm = +(liveLen / 1000).toFixed(2);

  crossings(segs, juncs, stat);
  busWays({ segs, juncs, inHouse, stat, BUS: bus });

  // ---- 11b. how far a car may move aside from the middle of its lane (room to the right, roomL to the left): to the kerb, on a curve to the nearer kerb of the
  // two streets it joins; less where a house stands inside the width the map gives the road
  for (const s of segs) {
    if (s.dead || s.ring) continue;
    const A = s.conn ? segs[s.from] : s, B = s.conn ? segs[s.target] : s; let r = Math.min(A ? A.kerb : 9, B ? B.kerb : 9), l = Math.min(A ? A.far : 9, B ? B.far : 9);
    for (let k = 0, step = Math.max(1, Math.round(2.4 / s.ds)); k <= s.n; k += step) {
      const x = s.X[k], z = s.Z[k], rx = -s.TZ[k], rz = s.TX[k];
      for (let d = 1.3; d < r + 0.1; d += 1.1) if (inHouse(x + rx * d, z + rz * d)) { r = Math.max(1, d < 1.4 ? 1 : d - 1.3); break; }
      for (let d = 1.3; d < l + 0.1; d += 1.1) if (inHouse(x - rx * d, z - rz * d)) { l = Math.max(1, d < 1.4 ? 1 : d - 1.3); break; }
    }
    s.room = r; s.roomL = l;
  }

  // ---- 12. signals: two groups by the direction the road arrives from; a post at every stop line
  const ctrls = [], posts = [], stopLines = [], lit = J => J && J.sig && J.ins.length && J.conns.length;
  // lights with only a short piece of road between them switch together (same axis, same times): a piece that holds two cars must empty while it is fed
  const team = new Map(), teams = [];
  for (const s of segs) {
    if (s.conn || s.dead || s.ring || s.L > 34 || s.from === s.to) continue; const A = juncs[s.from], B = juncs[s.to]; if (!lit(A) || !lit(B)) continue;
    const a = team.get(A) || [A], b = team.get(B) || [B]; if (a === b || a.length + b.length > 5) continue; for (const J of b) a.push(J); for (const J of a) team.set(J, a);
  }
  for (const J of juncs) if (lit(J)) { const t = team.get(J) || [J]; if (t[0] === J) teams.push(t); }
  for (const t of teams) {
    let main = null; for (const J of t) for (const a of J.ins) { const s = segs[a]; if (!main || s.w > main.w || (s.w === main.w && s.cls < main.cls)) main = s; }
    const [mx, mz] = endDir(main), over = [0, 0]; t.side = 0;
    for (const J of t) for (const a of J.ins) { const s = segs[a], [dx, dz] = endDir(s); s.grp = Math.abs(dx * mx + dz * mz) > 0.707 ? 0 : 1; if (s.grp) t.side++; over[s.grp] = Math.max(over[s.grp], edges[s.edge].R + edges[s.edge].L); }
    t.over = over; for (const J of t) J.team = t;
  }
  stat.teams = teams.filter(t => t.length > 1).length;
  for (const J of juncs) {
    if (!lit(J)) continue; const { over, side } = J.team, first = J.team[0];
    // a piece of road between two lights that hardly holds one car has no second light: whoever has passed the first one drives on through (he would stand on the zebra there)
    const through = s => s.L < 14 && s.from !== s.to && juncs[s.from] && juncs[s.from].team === J.team && juncs[s.from] !== J;
    for (const a of J.ins) if (through(segs[a])) stat.through = (stat.through || 0) + 1; else segs[a].ctrl = ctrls.length;
    const h = Math.abs(Math.sin(first.x * 12.9898 + first.z * 78.233) * 43758.5453) % 1;
    // times: [green, amber, all red] of group 0, then of group 1; a crossing on its own: long green, then red for the walkers
    // (red lasts long enough for somebody on foot to get over the widest road of the group)
    const plan = side ? [clamp(over[1] / 1.3 + 3, 18, 24), 3, 1.5, clamp(over[0] / 1.3 + 1, 14, 24), 3, 1.5] : [24, 3, clamp(over[0] / 1.3 + 4, 12, 26), 0, 0, 0];
    ctrls.push({ id: ctrls.length, junc: J.id, plan, cycle: plan.reduce((a, b) => a + b, 0), offset: h * 41, state: [2, 2], ped: !side });
    J.ctrl = ctrls.length - 1;
    const rows = new Map(); for (const a of J.ins) { const s = segs[a], k = s.edge * 2 + s.dir; if (s.ctrl < 0) continue; let r = rows.get(k); if (!r) rows.set(k, r = []); r.push(s); }
    for (const row of rows.values()) {
      row.sort((p, q) => p.idx - q.idx); const s = row[0], stop = Math.min(...row.map(q => q.stopS - q.L)); for (const q of row) q.stopS = Math.max(Math.min(5, q.L), q.L + stop);      // one line for all lanes
      const last = row[row.length - 1], o0 = s.off + s.kerb, o1 = edges[s.edge].one ? last.off - 1.6 : Math.min(last.off - 1.2, 0.15) + (edges[s.edge].R - edges[s.edge].L) / 2 * (s.dir ? -1 : 1), c = (o0 + o1) / 2 - s.off, wide = Math.max(2, o0 - o1);      // from the kerb to the middle of the road
      // the line lies before a zebra, never on it (also when the zebra begins only behind the end of the lanes); where there is no room for that, nothing is painted
      let back = 0; while (back < 9 && paintOnZebra(s, s.stopS - back, wide, c)) back += 0.3;
      const paint = back === 0 || (back < 9 && s.stopS - back > 6.5); if (paint && back) for (const q of row) q.stopS -= back;
      const i = Math.min(s.n, Math.max(0, Math.round(s.stopS / s.ds))), tx = s.TX[i], tz = s.TZ[i], off = s.stopS - i * s.ds, sx = s.X[i] + tx * off, sz = s.Z[i] + tz * off, out = s.kerb + (edges[s.edge][s.dir ? 'pl' : 'pr'] || 0) + 0.55;
      const p = { x: sx - tz * out, z: sz + tx * out, y: 0, yaw: Math.atan2(-tx, -tz), ctrl: s.ctrl, grp: s.grp, lane: s.id };
      p.y = heightAt(p.x, p.z); for (const q of row) q.post = posts.length; posts.push(p);
      if (paint) stopLines.push({ x: sx - tz * c, z: sz + tx * c, yaw: Math.atan2(tx, tz), w: wide, lane: s.id });
    }
  }
  stat.controllers = ctrls.length; stat.posts = posts.length; stat.junctions = juncs.filter(j => j.conns.length).length;
  return { segs, juncs, ctrls, posts, stopLines, zebras: zebraList, ring: R, edges, nodes, tracks: rails, stat, inHouse, heightAt };
}

/** Points of a cubic curve from (x0, z0) to (x3, z3) with the given directions at its ends, k and k2 metres of tangent. */
function bezier(pts, x0, z0, tx0, tz0, x3, z3, tx1, tz1, k, k2 = k) {
  const N = Math.max(4, Math.ceil(Math.hypot(x3 - x0, z3 - z0) / 1.2));
  for (let i = 0; i <= N; i++) { const t = i / N, u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t; pts.push(b0 * x0 + b1 * (x0 + tx0 * k) + b2 * (x3 - tx1 * k2) + b3 * x3, b0 * z0 + b1 * (z0 + tz0 * k) + b2 * (z3 - tz1 * k2) + b3 * z3); }
}

/**
 * The ring's ways in and out. Everybody drives counter-clockwise seen from above; ph is the angle travelled (x = r cos ph, z = -r sin ph), so
 * it grows as a car drives. An avenue's lanes out of the ring lie before its axis, its lanes into the ring behind it: ways in and out of one
 * avenue never cross. The kerb lane leads to and from the outer part of the ring, the lanes further in to the parts further in.
 */
function ringWays({ ring, arms, segs, mkSeg, limits }) {
  const R = { x: ring.x, z: ring.z, r0: ring.r0, r1: ring.r1, arms: arms.map(a => ({ ...a, ins: [], outs: [] })), ins: [], outs: [] };
  R.arms.sort((p, q) => p.ph - q.ph); R.arms.forEach((a, k) => { a.id = k; });
  const byOld = new Map(arms.map((a, k) => [k, R.arms.find(b => b.node === a.node)]));
  const slope = 0.3;                                          // how far a way in points inwards, a way out outwards, where it meets the ring (metres per metre)
  for (const s of segs.slice()) {
    if (s.conn) continue;
    for (const [arm, into] of [[s.toArm, true], [s.fromArm, false]]) {
      if (arm < 0) continue;
      const A = byOld.get(arm), k = into ? s.n : 0, x0 = s.X[k], z0 = s.Z[k], tx = s.TX[k], tz = s.TZ[k], ph0 = Math.atan2(-(z0 - ring.z), x0 - ring.x), r0 = Math.hypot(x0 - ring.x, z0 - ring.z);
      const r = ring.r1 - 5 - s.idx * 3.6, reach = 8.5 + s.idx * 3.2, ph = ph0 + (into ? 1 : -1) * reach / r, l = Math.hypot(1, slope), c = Math.cos(ph), q = Math.sin(ph);
      const x3 = ring.x + r * c, z3 = ring.z - r * q, sg = into ? -slope : slope, ux = (-q + c * sg) / l, uz = (-c - q * sg) / l, d = Math.hypot(x3 - x0, z3 - z0), pts = [];       // the direction at the ring: along it, a little in or out
      if (into) bezier(pts, x0, z0, tx, tz, x3, z3, ux, uz, d * 0.5, d * 0.42); else bezier(pts, x3, z3, ux, uz, x0, z0, tx, tz, d * 0.42, d * 0.5);
      const g = mkSeg(pts, true, { cls: s.cls, w: s.w, from: into ? s.id : undefined, target: into ? undefined : s.id, junc: -1, conf: [], till: [], sib: [], sibDiv: [], turn: -1, held: 0, dead: false, tight: false, noBus: false, ph, r, slope: sg, arm: A.id, idx: s.idx });
      limits(g, 7);
      if (into) { g.ringIn = A.id; s.outs.push(g.id); A.ins.push(g.id); R.ins.push(g.id); } else { g.ringOut = A.id; s.ins++; A.outs.push(g.id); R.outs.push(g.id); }
      // the stretch of the ring a car on this way sweeps over: from which angle to which, and how far in
      let lo = 1e9, hi = -1e9; for (let i = 0; i <= g.n; i++) { const x = g.X[i] - ring.x, z = g.Z[i] - ring.z; if (Math.hypot(x, z) > ring.r1 + 1) continue; const a = wrap(Math.atan2(-z, x) - ph) * r; lo = Math.min(lo, a); hi = Math.max(hi, a); }
      g.sweep0 = ph + (lo - 1.6) / r; g.sweep1 = ph + (hi + 1.6) / r; g.arrive = r0;
    }
  }
  for (const a of R.arms) { a.ins.sort((p, q) => segs[p].idx - segs[q].idx); a.outs.sort((p, q) => segs[p].idx - segs[q].idx); a.pull = 0; }
  return R;
}

/**
 * Tram tracks. Where a lane or a curve crosses a track, or comes onto one that runs its way, the tram goes first and nobody stops there: rails: [[from, to, up], ...]
 * in metres along the lane; `up` is the way a tram takes to get there, as points of the track [x, z, metres it still has to go, ...], nearest first (0: the place
 * itself). On a track that runs its way a car drives along with the trams (js/world/traffic_trams.js makes them brake for it); a lane that lies on one against its
 * direction carries no cars. Tracks are one way, in the order of their points. Returns them as points 2 m apart: { X, Z, TX, TZ, next, near(x, z, f) }.
 */
function tracks(rail, segs, stat) {
  stat.railLanes = stat.railCrossings = stat.railShared = 0; if (!rail || !rail.length) return null;
  const X = [], Z = [], TX = [], TZ = [], prev = [], next = [], ends = [], G = 4, grid = new Map(), key = (i, j) => (i + 4096) * 8192 + j + 4096, STEP = 2, UP = 66;
  for (const l of rail) {
    if (l.length < 4) continue; const p = l.map(v => v * Q), len = polyLen(p), n = Math.max(1, Math.round(len / STEP)), first = X.length; if (len < 1) continue;
    for (let k = 0; k <= n; k++) { const q = polyAt(p, Math.min(len - 1e-3, k * len / n)), j = X.length; prev.push(k ? [j - 1] : []); next.push(k < n ? [j + 1] : []); X.push(q[0]); Z.push(q[1]); TX.push(q[2]); TZ.push(q[3]); }
    ends.push(first, X.length - 1);
  }
  for (let j = 0; j < X.length; j++) { const k = key(Math.floor(X[j] / G), Math.floor(Z[j] / G)); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(j); }
  const near = (x, z, f) => { const cx = Math.floor(x / G), cz = Math.floor(z / G); for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) { const a = grid.get(key(i, j)); if (a) for (const q of a) f(q); } };
  // where a track begins at, or ends on, another one
  for (let e = 0; e < ends.length; e += 2) {
    const a = ends[e], b = ends[e + 1], joins = (i, j) => !(j >= a && j <= b) && Math.hypot(X[i] - X[j], Z[i] - Z[j]) < 1.7 && TX[i] * TX[j] + TZ[i] * TZ[j] > 0.3, link = (i, j) => { if (!next[i].includes(j)) { next[i].push(j); prev[j].push(i); } };
    near(X[a], Z[a], j => { if (joins(a, j)) link(j, a); }); near(X[b], Z[b], j => { if (joins(b, j)) link(b, j); });
  }
  const seen = new Float32Array(X.length).fill(-1), touched = [];
  const wayTo = seeds => {                       // everywhere a tram can be on its way to one of these points
    const out = [], open = [...seeds]; touched.length = 0; for (const j of seeds) { seen[j] = 0; touched.push(j); }
    for (let h = 0; h < open.length; h++) {
      const j = open[h]; out.push(X[j], Z[j], seen[j]);
      for (const q of prev[j]) { const d = seen[j] + Math.hypot(X[j] - X[q], Z[j] - Z[q]); if (seen[q] >= 0 || d > UP) continue; seen[q] = d; touched.push(q); open.push(q); }
    }
    for (const j of touched) seen[j] = -1; return Float32Array.from(out);
  };
  for (const s of segs) {
    if (s.dead) continue; let against = 0; const zones = [], cur = [null, null];                  // two kinds of places on it: [across a track, along with one]
    for (let k = 0; k <= s.n; k++) {
      const x = s.X[k], z = s.Z[k], tx = s.TX[k], tz = s.TZ[k]; let back = false;
      near(x, z, j => {
        const dx = X[j] - x, dz = Z[j] - z; if (Math.abs(dx * TX[j] + dz * TZ[j]) > STEP * 0.6) return;
        const c = tx * TX[j] + tz * TZ[j], a = Math.abs(c), side = Math.abs(dz * TX[j] - dx * TZ[j]); if (side < 2.75 && a > 0.8) s.railClose = true;      // (no room for a bus beside a tram)
        if (side > 1.35 + 0.95 * a + 0.3 * Math.sqrt(Math.max(0, 1 - a * a))) return;                                                                      // would a slice of a car here touch a tram?
        if (c < -0.88) back = true;
        const t = c > 0.88 ? 1 : 0; let q = cur[t]; if (!q || k - q.k1 > 2) zones.push(q = cur[t] = { k0: k, k1: k, along: t === 1, at: new Set() }); q.k1 = k; if (!t || (k - q.k0) * s.ds < 9) q.at.add(j);
      });
      if (back) against += s.ds;
    }
    if (!zones.length) continue;
    if (!s.conn && ((against > 8 && against > 0.35 * s.L) || against > 26)) { s.dead = true; stat.railLanes++; continue; }
    s.rails = [];
    for (const q of zones) {
      if (q.along) { stat.railShared += (q.k1 - q.k0) * s.ds; if (q.k0 === 0) continue; }        // (on the track already where the lane begins)
      s.rails.push([Math.max(0, (q.k0 - 0.5) * s.ds - 0.3), Math.min(s.L, (q.along ? Math.min(q.k1 * s.ds, q.k0 * s.ds + 9) : (q.k1 + 0.5) * s.ds) + 0.3), wayTo(q.at)]);
    }
    if (!s.rails.length) { s.rails = null; continue; } s.rails.sort((a, b) => a[0] - b[0]); stat.railCrossings += s.rails.length;
    // a line where cars wait lies before the track, not behind it with their tails on it
    if (!s.conn) { const body = s.cls <= 2 && s.w >= 9 && s.idx === 0 ? 13.2 : 5.8; for (let k = s.rails.length - 1; k >= 0; k--) { const q = s.rails[k]; if (q[1] > s.stopS - body && q[0] > 7) s.stopS = Math.min(s.stopS, q[0] - 0.5); } }
  }
  stat.railShared = Math.round(stat.railShared);
  return { X: Float32Array.from(X), Z: Float32Array.from(Z), TX: Float32Array.from(TX), TZ: Float32Array.from(TZ), next, near };
}

/** (x, z) -> is there a building at street level? */
export function houseTest(data) {
  const BG = 24, grid = new Map(), polys = [], cellOf = (x, z) => (Math.floor(x / BG) + 4096) * 8192 + Math.floor(z / BG) + 4096;
  for (const b of data.b) {
    const n = Math.floor((b.length - 9) / 3); if (n < 3 || b[4] > 26) continue;                // (a passage high enough to drive under is no obstacle)
    const p = new Float32Array(n * 2 + 4); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < n; k++) { const x = b[9 + k * 3] * Q, z = b[10 + k * 3] * Q; p[k * 2] = x; p[k * 2 + 1] = z; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    p.set([x0, x1, z0, z1], n * 2);
    const id = polys.push(p) - 1;
    for (let i = Math.floor(x0 / BG); i <= Math.floor(x1 / BG); i++) for (let j = Math.floor(z0 / BG); j <= Math.floor(z1 / BG); j++) { const key = cellOf(i * BG, j * BG); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(id); }
  }
  return (x, z) => {
    const a = grid.get(cellOf(x, z)); if (!a) return false;
    for (const id of a) {
      const p = polys[id], n = p.length / 2 - 2; if (x < p[n * 2] || x > p[n * 2 + 1] || z < p[n * 2 + 2] || z > p[n * 2 + 3]) continue;
      let ins = false; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; }
      if (ins) return true;
    }
    return false;
  };
}

/**
 * Where does traffic that crosses the district drive? The quickest way from every road that comes in to every road that goes out is found
 * once; a road no such way uses (a loop round a square, a hotel drive) sees a car only now and then. Sets use, pull and outW.
 */
function traffic(segs, edges, R) {
  const cost = new Float64Array(segs.length), prev = new Int32Array(segs.length), heap = [];      // (64 bit: the heap's copy of a cost must compare equal)
  const push = (c, id) => { let i = heap.length; heap.push(c, id); while (i > 0) { const q = ((i / 2 - 1) >> 1) * 2; if (heap[q] <= heap[i]) break; const a = heap[q], b = heap[q + 1]; heap[q] = heap[i]; heap[q + 1] = heap[i + 1]; heap[i] = a; heap[i + 1] = b; i = q; } };
  const pop = () => {
    const id = heap[1], lc = heap[heap.length - 2], li = heap[heap.length - 1]; heap.length -= 2;
    if (heap.length) { heap[0] = lc; heap[1] = li; let i = 0; for (;;) { let m = i; const l = i * 2 + 2, r = l + 2; if (l < heap.length && heap[l] < heap[m]) m = l; if (r < heap.length && heap[r] < heap[m]) m = r; if (m === i) break; const a = heap[m], b = heap[m + 1]; heap[m] = heap[i]; heap[m + 1] = heap[i + 1]; heap[i] = a; heap[i + 1] = b; i = m; } }
    return id;
  };
  const time = s => s.L / (s.slow ? 3.5 : SPEED[s.cls]) * (s.quiet ? 6 : 1);
  const exits = segs.filter(s => !s.conn && !s.dead && s.exit);
  for (const src of segs) {
    if (src.conn || src.dead || !src.entry || src.idx > 0) continue;
    cost.fill(Infinity); prev.fill(-1); cost[src.id] = time(src); heap.length = 0; push(cost[src.id], src.id);
    const reach = (t, nc, id) => { if (nc < cost[t]) { cost[t] = nc; prev[t] = id; push(nc, t); } };
    while (heap.length) {
      const c0 = heap[0], id = pop(); if (c0 > cost[id]) continue;
      const S = segs[id];
      if (S.left >= 0) reach(S.left, c0 + 1, id); if (S.right >= 0) reach(S.right, c0 + 1, id);
      for (const c of S.outs) {
        const C = segs[c];
        if (C.ringIn !== undefined) { for (const x of R.outs) { let d = (segs[x].ph - C.ph) % (2 * Math.PI); if (d < 0) d += 2 * Math.PI; reach(segs[x].target, c0 + 4 + d * 68 / 7 + time(segs[segs[x].target]), id); } }
        else reach(C.target, c0 + C.L / 3.5 + (C.turn ? 4 : 0) + time(segs[C.target]), id);
      }
    }
    for (const ex of exits) { if (cost[ex.id] === Infinity || ex.edge === src.edge || ex.idx > 0) continue; for (let q = ex.id; q >= 0; q = prev[q]) segs[q].use++; }
  }
  // the lanes of one direction share their traffic
  for (const e of edges) for (const dir of [0, 1]) { const row = (e.lanes || []).filter(s => s.dir === dir && !s.dead); let u = 0; for (const s of row) u = Math.max(u, s.use); for (const s of row) s.use = u; }
  for (const s of segs) if (!s.conn) s.pull = s.dead ? 0 : DRAW[s.cls] * (0.07 + Math.min(1, s.use / 12)) * (s.slow ? 0.5 : 1) * (s.quiet ? 0.08 : 1) / Math.pow(s.lanes, 0.45);      // how much traffic the lane draws
  // which way a car goes on: mostly straight on, mostly onto the busier road (every lane's pull is known by now); several lanes of one road share its weight
  for (const s of segs) {
    if (s.conn || s.dead) continue; let tot = 0;
    s.outW = s.outs.map(c => { const C = segs[c]; if (C.ringIn !== undefined) return tot += 1; const T = segs[C.target], same = s.outs.filter(q => segs[q].target !== undefined && segs[segs[q].target].edge === T.edge).length; return tot += T.pull * Math.pow(T.lanes, 0.45) / same * (C.turn === 0 ? 2.2 : 1); });
  }
  if (R) for (const a of R.arms) { a.pull = 0; for (const c of a.outs) a.pull = Math.max(a.pull, segs[segs[c].target].pull * Math.pow(segs[segs[c].target].lanes, 0.45)); }
}

/**
 * Which curves cross (or run into the same lane), and how long two curves from the same lane run together. Two curves cross when a car on the
 * one could touch a car on the other: boxes of a car's size are tried along both.
 */
function crossings(segs, juncs, stat) {
  const bounds = S => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k <= S.n; k++) { x0 = Math.min(x0, S.X[k]); x1 = Math.max(x1, S.X[k]); z0 = Math.min(z0, S.Z[k]); z1 = Math.max(z1, S.Z[k]); } S.bb = [x0 - 2.8, x1 + 2.8, z0 - 2.8, z1 + 2.8]; };
  for (const S of segs) if (S.conn && !S.dead) bounds(S);
  const sweepHits = (A, B) => {                 // boxes every 2 m along A against boxes every 2 m along B
    if (A.bb[0] > B.bb[1] || B.bb[0] > A.bb[1] || A.bb[2] > B.bb[3] || B.bb[2] > A.bb[3]) return false;
    const sa = Math.max(1, Math.round(2 / A.ds)), sb = Math.max(1, Math.round(2 / B.ds));
    for (let p = 0; p <= A.n; p += sa) {
      const ax = A.X[p], az = A.Z[p]; if (ax < B.bb[0] - 3 || ax > B.bb[1] + 3 || az < B.bb[2] - 3 || az > B.bb[3] + 3) continue;
      for (let q = 0; q <= B.n; q += sb) { const dx = B.X[q] - ax, dz = B.Z[q] - az; if (dx * dx + dz * dz < 30 && boxesMeet(ax, az, A.TX[p], A.TZ[p], HL, HW, B.X[q], B.Z[q], B.TX[q], B.TZ[q], HL, HW)) return true; }
    }
    return false;
  };
  /** The last place along F (metres) where a car touches one that is anywhere on G. */
  const lastHit = (F, G) => {
    const sf = Math.max(1, Math.round(1.2 / F.ds)), sg = Math.max(1, Math.round(1.6 / G.ds));
    for (let q = F.n; q >= 0; q -= sf) {
      const x = F.X[q], z = F.Z[q]; if (x < G.bb[0] - 3 || x > G.bb[1] + 3 || z < G.bb[2] - 3 || z > G.bb[3] + 3) continue;
      for (let p = 0; p <= G.n; p += sg) { const dx = G.X[p] - x, dz = G.Z[p] - z; if (dx * dx + dz * dz < 30 && boxesMeet(x, z, F.TX[q], F.TZ[q], HL, HW, G.X[p], G.Z[p], G.TX[p], G.TZ[p], HL, HW)) return q * F.ds + 1.6; }
    }
    return 0;
  };
  for (const J of juncs) {
    const cs = J.conns;
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const A = segs[cs[i]], B = segs[cs[j]];
      if (A.from === B.from) {
        // two curves out of the same lane: a car on one follows a car on the other until they have parted, that is until
        // the car behind could no longer touch one that stands on the other curve anywhere from beside it to a length ahead
        let last = 0;
        for (let pass = 0; pass < 2; pass++) {
          const F = pass ? B : A, G = pass ? A : B;
          for (let q = F.n; q >= 0 && q * F.ds > last; q--) {
            const s0 = q * F.ds; let hit = false;
            for (let u = s0; u <= s0 + 2 * HL + 1.5 && !hit; u += 1.2) { const g = Math.round(u / G.ds); if (g > G.n) break; hit = boxesMeet(F.X[q], F.Z[q], F.TX[q], F.TZ[q], HL, HW + 0.25, G.X[g], G.Z[g], G.TX[g], G.TZ[g], HL, HW + 0.25); }
            if (hit) { last = s0; break; }
          }
        }
        const div = last + HL + 1.5;                               // (as a place of the rear end of the car ahead)
        A.sib.push(B.id); A.sibDiv.push(div); B.sib.push(A.id); B.sibDiv.push(div); continue;
      }
      // (till: once a car on the other curve is so far along it, it no longer stands in the way; two curves into one lane: see mayTake() in traffic_sim.js)
      const one = A.target === B.target; if (one || sweepHits(A, B)) { A.conf.push(B.id); A.till.push(one ? 1e9 : lastHit(B, A)); B.conf.push(A.id); B.till.push(one ? 1e9 : lastHit(A, B)); }
    }
    // a car that waits at its line must not stand in the sweep of a curve from another road: move the line back until it is clear
    for (const a of J.ins) {
      const E = segs[a];
      for (let tries = 0; tries < 6; tries++) {
        const sc = E.stopS - 0.6 - 2.3; if (sc < 3) break;
        const k = Math.min(E.n, Math.round(sc / E.ds)), ex = E.TX[k], ez = E.TZ[k], wx = E.X[k], wz = E.Z[k]; let hit = false;
        for (const c of cs) {
          const C = segs[c]; if (segs[C.from].edge === E.edge || wx < C.bb[0] - 3 || wx > C.bb[1] + 3 || wz < C.bb[2] - 3 || wz > C.bb[3] + 3) continue;
          for (let q = 0; q <= C.n && !hit; q++) { const dx = C.X[q] - wx, dz = C.Z[q] - wz; hit = dx * dx + dz * dz < 30 && boxesMeet(wx, wz, ex, ez, HL, HW, C.X[q], C.Z[q], C.TX[q], C.TZ[q], HL, HW); }
          if (hit) break;
        }
        if (!hit) break;
        E.stopS -= 1.5; E.setBack = (E.setBack || 0) + 1.5;
      }
    }
  }
  // Where two roads meet at a narrow angle their lanes lie on top of each other for a while, or a curve runs over the end of a lane it has nothing to do
  // with. Then the line moves back until that stretch is clear, whoever drives over it counts as crossing, and nobody may stop on it
  let lo = 0, hi = 0;
  const touch = (A, a0, a1, B, b0, b1, w = 1.06) => {       // the part of B between b0 and b1 metres that a car on A between a0 and a1 would touch, into lo and hi
    lo = 1e9; hi = -1; const sa = Math.max(1, Math.round(1.5 / A.ds)), sb = Math.max(1, Math.round(1.5 / B.ds)), p1 = Math.min(A.n, Math.ceil(a1 / A.ds)), q1 = Math.min(B.n, Math.ceil(b1 / B.ds));
    for (let p = Math.max(0, Math.floor(a0 / A.ds)); p <= p1; p += sa) {
      const ax = A.X[p], az = A.Z[p];
      for (let q = Math.max(0, Math.floor(b0 / B.ds)); q <= q1; q += sb) { const dx = B.X[q] - ax, dz = B.Z[q] - az; if (dx * dx + dz * dz < 9 && boxesMeet(ax, az, A.TX[p], A.TZ[p], 1, w, B.X[q], B.Z[q], B.TX[q], B.TZ[q], 1, w)) { lo = Math.min(lo, q * B.ds); hi = Math.max(hi, q * B.ds); } }
    }
    return hi >= 0;
  };
  const cross = (a, b) => { if (a === b) return; const A = segs[a], B = segs[b]; if (A.from === B.from) return; const k = A.conf.indexOf(b); if (k >= 0) { A.till[k] = B.till[B.conf.indexOf(a)] = 1e9; return; } A.conf.push(b); A.till.push(1e9); B.conf.push(a); B.till.push(1e9); }, back = (E, to) => { if (to < E.stopS) E.stopS = Math.max(Math.min(4, E.L), to); };
  let narrow = 0;
  for (const J of juncs) {
    const cs = J.conns, into = l => cs.filter(c => segs[c].target === l), near = (A, B) => A.row !== B.row && A.edge !== B.edge;
    for (let i = 0; i < J.ins.length; i++) for (let j = 0; j < J.ins.length; j++) {
      const A = segs[J.ins[i]], B = segs[J.ins[j]]; if (i === j || !near(A, B) || !touch(A, A.L - 40, A.L, B, B.L - 40, B.L)) continue;
      back(B, lo - 1.4); narrow++; for (const c of A.outs) for (const d of B.outs) if (segs[c].junc === segs[d].junc) cross(c, d);
    }
    for (const a of J.ins) for (const b of J.outs) {
      const A = segs[a], B = segs[b]; if (!near(A, B)) continue; const ends = into(b);
      if (touch(B, 0, 40, A, A.L - 40, A.L)) { back(A, lo - 1.4); narrow++; for (const c of A.outs) for (const d of ends) cross(c, d); }
      if (touch(A, A.L - 40, A.L, B, 0, 40)) B.keep = Math.max(B.keep, Math.min(hi + 1.2, B.L - 6));
    }
    for (let i = 0; i < J.outs.length; i++) for (let j = 0; j < J.outs.length; j++) {
      const A = segs[J.outs[i]], B = segs[J.outs[j]]; if (i === j || !near(A, B) || !touch(A, 0, 40, B, 0, 40)) continue;
      B.keep = Math.max(B.keep, Math.min(hi + 1.2, B.L - 6)); narrow++; for (const c of into(A.id)) for (const d of into(B.id)) cross(c, d);
    }
    for (const c of cs) {
      const C = segs[c], from = segs[C.from], to = segs[C.target];
      for (const a of J.ins) { const A = segs[a]; if (a !== C.from && near(A, from) && A.L > 6 && touch(C, 0, C.L, A, Math.max(0, A.stopS - 1), A.L, 0.95)) for (const d of A.outs) cross(c, d); }
      for (const b of J.outs) { const B = segs[b]; if (b !== C.target && near(B, to) && touch(C, 0, C.L, B, 0, 16, 0.95)) { B.keep = Math.max(B.keep, Math.min(hi + 1.2, B.L - 6)); for (const d of into(b)) cross(c, d); } }
    }
  }
  stat.setBack = segs.filter(q => q.setBack).length; stat.narrow = narrow;
}

/**
 * Where a bus must not go: into the smaller roads, and through a curve on which its long body would sweep over the place where cars wait at
 * another stop line of the junction. They could not get out of its way (a bus has the junction to itself), and the bus could not get past
 * them. A lane that leads only into such curves is closed to buses too, and so are the curves into it. Buses keep to the kerb lane.
 */
function busWays({ segs, juncs, inHouse, stat, BUS }) {
  if (!BUS) { for (const s of segs) s.noBus = true; return; }
  const bhl = BUS.len / 2 + 0.2, bhw = BUS.wid / 2 + 0.2, reach2 = (bhl + HL + 1.5) ** 2, _p = [0, 0], _q = [0, 0];
  const small = S => S.cls > 2 || S.w < 9 || S.idx > 0 || !!S.railClose;
  const ptOn = (A, C, T, d, out) => {             // a point of the way A -> C -> T, d metres from the start of curve C
    let S = C; if (d < 0) { S = A; d = Math.max(0, d + A.L); } else if (d > C.L) { S = T; d = Math.min(T.L, d - C.L); }
    const f = d / S.ds, i = Math.min(S.n - 1, Math.max(0, f | 0)), t = f - i; out[0] = S.X[i] + (S.X[i + 1] - S.X[i]) * t; out[1] = S.Z[i] + (S.Z[i + 1] - S.Z[i]) * t;
  };
  const wait = [], cand = [];                     // the first 15 m of the queue behind every stop line of a junction, as boxes of a car's size: lane, x, z, direction
  for (const J of juncs) {
    let nW = -1;
    for (const c of J.conns) {
      const C = segs[c], A = segs[C.from], T = segs[C.target];
      if (small(T) || small(A)) { C.noBus = small(T); continue; }           // (no bus ever arrives on a small road)
      if (nW < 0) {
        nW = 0;
        for (const a of J.ins) { const E = segs[a]; for (let sc = E.stopS - 0.6 - 2.3, n = 0; sc > 2.5 && n < 5; sc -= 3, n++) { const k = Math.min(E.n, Math.round(sc / E.ds)), o = nW++ * 5; wait[o] = a; wait[o + 1] = E.X[k]; wait[o + 2] = E.Z[k]; wait[o + 3] = E.TX[k]; wait[o + 4] = E.TZ[k]; } }
      }
      let nC = 0;                                 // the boxes anywhere near this curve
      for (let k = 0; k < nW; k++) { const o = k * 5, x = wait[o + 1], z = wait[o + 2]; if (wait[o] !== C.from && x > C.bb[0] - 12 && x < C.bb[1] + 12 && z > C.bb[2] - 12 && z < C.bb[3] + 12) cand[nC++] = o; }
      let hit = false;
      // the middle of the bus, from its front axle reaching the curve until its rear axle has left it (before and after, it stands straight in its lane)
      for (let d = -BUS.zf - 1; d <= C.L - BUS.zr + 1 && !hit; d += 1) {
        ptOn(A, C, T, d + BUS.zf, _p); ptOn(A, C, T, d + BUS.zr, _q);
        let dx = _p[0] - _q[0], dz = _p[1] - _q[1]; const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
        const cx = _q[0] - dx * BUS.zr, cz = _q[1] - dz * BUS.zr;
        for (let q = 0; q < nC && !hit; q++) {
          const o = cand[q], ex = wait[o + 1] - cx, ez = wait[o + 2] - cz; if (ex * ex + ez * ez > reach2) continue;
          hit = boxesMeet(cx, cz, dx, dz, bhl, bhw, wait[o + 1], wait[o + 2], wait[o + 3], wait[o + 4], HL, HW);
        }
        // ... nor may a corner or a side of the bus reach into a building
        for (let u = -1; u <= 1 && !hit; u += 0.5) { const ax = cx + dx * u * bhl, az = cz + dz * u * bhl; hit = inHouse(ax - dz * bhw, az + dx * bhw) || inHouse(ax + dz * bhw, az - dx * bhw); }
      }
      C.noBus = hit;
    }
  }
  // a big road on which the side of a bus would brush a building is closed to buses as well
  for (const q of segs) {
    if (q.conn) { if (q.ringIn !== undefined || q.ringOut !== undefined) q.noBus = true; continue; }
    q.noBus = small(q) || !!q.railClose; if (q.dead || q.noBus) continue;
    for (let k = 0; k <= q.n && !q.noBus; k += 2) q.noBus = inHouse(q.X[k] - q.TZ[k] * bhw, q.Z[k] + q.TX[k] * bhw) || inHouse(q.X[k] + q.TZ[k] * bhw, q.Z[k] - q.TX[k] * bhw);
  }
  for (let again = true; again;) {
    again = false;
    for (const q of segs) {
      if (q.dead || q.noBus) continue;
      if (q.conn ? q.target !== undefined && segs[q.target].noBus : q.outs.length > 0 && q.outs.every(c => segs[c].noBus)) { q.noBus = true; again = true; }
    }
  }
  stat.noBusCurves = segs.filter(q => q.conn && !q.dead && q.noBus).length; stat.busLanes = segs.filter(q => !q.conn && !q.dead && !q.noBus).length;
}
