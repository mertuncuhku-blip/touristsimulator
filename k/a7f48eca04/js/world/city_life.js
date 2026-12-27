// Things that move through a city district on their own: canal boats on the water, trams on the rails.
// Both travel along the lines of the district file (canal centre lines, tracks), joined into a network at their ends.
import * as THREE from '../three.js';
import { rng } from '../core/util.js';
import { part, merge, litMaterial, boatGeo } from './city_props.js';

const Q = 0.1, UPV = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

/**
 * Lines joined where their ends meet: { nodes: [{ x, z, e: [edge index] }], edges: [{ pts, cum, len, a, b }] }.
 * A line is cut where another one ends on it, so a side canal or a branching track connects.
 */
function network(lines, snap = 4) {
  const ends = []; for (const l of lines) if (l.length >= 4) ends.push([l[0], l[1], l], [l[l.length - 2], l[l.length - 1], l]);
  const cut = [];
  for (const l of lines) {
    if (l.length < 4) continue;
    let cur = [l[0], l[1]];
    for (let k = 2; k < l.length; k += 2) {
      const ax = l[k - 2], az = l[k - 1], bx = l[k], bz = l[k + 1], dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz, hits = [];
      if (len2 > 1e-6) for (const [ex, ez, owner] of ends) { if (owner === l) continue; const t = ((ex - ax) * dx + (ez - az) * dz) / len2; if (t > 0.02 && t < 0.98 && Math.hypot(ax + dx * t - ex, az + dz * t - ez) < snap) hits.push(t); }
      hits.sort((p, q) => p - q);
      for (const t of hits) { const x = ax + dx * t, z = az + dz * t; cur.push(x, z); cut.push(cur); cur = [x, z]; }
      cur.push(bx, bz);
      if (k < l.length - 2 && ends.some(([ex, ez, owner]) => owner !== l && Math.hypot(bx - ex, bz - ez) < snap * 0.5)) { cut.push(cur); cur = [bx, bz]; }
    }
    cut.push(cur);
  }
  const nodes = [], grid = new Map(), edges = [];
  const nodeAt = (x, z) => {
    const gx = Math.round(x / snap), gz = Math.round(z / snap);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const i of grid.get((gx + a) + ',' + (gz + b)) || []) if (Math.hypot(nodes[i].x - x, nodes[i].z - z) < snap) return i;
    const i = nodes.length, k = gx + ',' + gz; nodes.push({ x, z, e: [] }); (grid.get(k) || grid.set(k, []).get(k)).push(i); return i;
  };
  for (const pts of cut) {
    const n = pts.length / 2; if (n < 2) continue;
    const cum = [0]; for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k * 2] - pts[k * 2 - 2], pts[k * 2 + 1] - pts[k * 2 - 1]));
    if (cum[n - 1] < 1) continue;
    const e = { pts, cum, len: cum[n - 1], a: nodeAt(pts[0], pts[1]), b: nodeAt(pts[n * 2 - 2], pts[n * 2 - 1]), i: edges.length, ok: true };
    edges.push(e); nodes[e.a].e.push(e.i); nodes[e.b].e.push(e.i);
  }
  return { nodes, edges };
}
/** Point at `d` metres from end a of an edge; out = [x, z, tangentX, tangentZ]. */
function pointAt(e, d, out) {
  const { pts, cum } = e, n = cum.length; d = Math.max(0, Math.min(e.len, d));
  let lo = 1, hi = n - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
  const k = lo, l = cum[k] - cum[k - 1] || 1, t = (d - cum[k - 1]) / l, ax = pts[k * 2 - 2], az = pts[k * 2 - 1], bx = pts[k * 2], bz = pts[k * 2 + 1];
  out[0] = ax + (bx - ax) * t; out[1] = az + (bz - az) * t; out[2] = (bx - ax) / l; out[3] = (bz - az) / l; return out;
}
/**
 * A traveller on a network: moves by `ds` and picks a way on at each node. At a dead end it turns round, or, on a
 * one-way network (tracks), calls onEnd(traveller) and stops there.
 */
function advance(net, tr, ds, r, oneWay, onEnd) {
  tr.s += ds;
  for (let guard = 0; guard < 8; guard++) {
    const e = net.edges[tr.e]; if (tr.s <= e.len) return;
    const over = tr.s - e.len, ni = tr.fwd ? e.b : e.a, node = net.nodes[ni], q = pointAt(e, tr.fwd ? e.len : 0, [0, 0, 0, 0]), dx = tr.fwd ? q[2] : -q[2], dz = tr.fwd ? q[3] : -q[3];
    const opts = [];
    for (const i of node.e) {
      if (i === tr.e) continue; const c = net.edges[i]; if (!c.ok) continue;
      const fwd = c.a === ni; if (oneWay && !fwd) continue;
      const t = pointAt(c, fwd ? 0.5 : c.len - 0.5, [0, 0, 0, 0]), dot = dx * (fwd ? t[2] : -t[2]) + dz * (fwd ? t[3] : -t[3]);
      if (dot > -0.2) opts.push([i, fwd, dot]);
    }
    if (!opts.length) { if (oneWay) { tr.s = e.len; onEnd && onEnd(tr); } else { tr.fwd = !tr.fwd; tr.s = 0; } return; }
    opts.sort((a, b) => b[2] - a[2]); const o = opts.length > 1 && r() < 0.3 ? opts[1 + Math.floor(r() * (opts.length - 1))] : opts[0];   // mostly straight on
    tr.e = o[0]; tr.fwd = o[1]; tr.s = over;
  }
}
const where = (net, tr, out) => { const e = net.edges[tr.e]; pointAt(e, tr.fwd ? tr.s : e.len - tr.s, out); if (!tr.fwd) { out[2] = -out[2]; out[3] = -out[3]; } return out; };

function tourBoatGeo() {
  const hull = [0.93, 0.93, 0.9], band = [0.1, 0.22, 0.42], glass = [0.1, 0.14, 0.18], frame = [0.9, 0.9, 0.88], deck = [0.5, 0.4, 0.3];
  const wedge = g => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0) p.setX(i, p.getX(i) * 0.18); g.computeVertexNormals(); return g; };
  const parts = [
    part(new THREE.BoxGeometry(3.6, 0.5, 14), hull, 0, 0.42, -1), part(new THREE.BoxGeometry(3.64, 0.42, 14), band, 0, 0.0, -1),
    part(wedge(new THREE.BoxGeometry(3.6, 0.5, 3)), hull, 0, 0.42, 7.5), part(wedge(new THREE.BoxGeometry(3.64, 0.42, 3)), band, 0, 0.0, 7.5),
    part(new THREE.BoxGeometry(3.3, 0.05, 13.6), deck, 0, 0.68, -1),
    part(new THREE.BoxGeometry(3.1, 0.1, 10.6), frame, 0, 1.5, -0.2),
    part(new THREE.BoxGeometry(0.5, 0.5, 0.4), frame, 0, 0.95, 6.2),
  ];
  const g1 = part(new THREE.BoxGeometry(3.2, 0.74, 10.4), glass, 0, 1.08, -0.2); g1.lit = 0.55; parts.push(g1);
  const top = part(new THREE.BoxGeometry(2.3, 0.04, 9.6), [0.16, 0.22, 0.27], 0, 1.57, -0.2); top.lit = 0.25; parts.push(top);
  for (let k = 0; k <= 6; k++) for (const sx of [-1, 1]) parts.push(part(new THREE.BoxGeometry(0.07, 0.8, 0.09), frame, sx * 1.62, 1.08, -5.4 + k * 1.733));
  const lamp = part(new THREE.BoxGeometry(0.22, 0.14, 0.1), [1, 1, 0.9], 0, 0.82, 8.6); lamp.lit = 2; parts.push(lamp);
  return merge(parts);
}
function sloopGeo(r) {
  const base = boatGeo(), list = [{ g: base, c: (x, y, z) => [1, 1, 1], m: new THREE.Matrix4() }];
  // keep the colours of the moored boat and add three simple seated figures
  const cols = base.attributes.color.array.slice(); let ci = 0; list[0].c = () => { const o = [cols[ci], cols[ci + 1], cols[ci + 2]]; ci += 3; return o; };
  const coats = [[0.75, 0.2, 0.18], [0.16, 0.3, 0.5], [0.85, 0.8, 0.7], [0.2, 0.2, 0.22], [0.25, 0.45, 0.3]], skin = [[0.86, 0.68, 0.56], [0.55, 0.38, 0.28], [0.93, 0.78, 0.66]];
  for (const [x, z] of [[-0.35, -1.2], [0.35, 0.6], [-0.3, 0.6]]) {
    list.push(part(new THREE.BoxGeometry(0.42, 0.55, 0.26), coats[(r() * coats.length) | 0], x, 0.78, z), part(new THREE.SphereGeometry(0.115, 7, 5), skin[(r() * skin.length) | 0], x, 1.19, z));
  }
  return merge(list);
}
function tramGeo(end) {
  const white = [0.93, 0.94, 0.95], blue = [0.05, 0.25, 0.62], glass = [0.07, 0.09, 0.11], grey = [0.32, 0.34, 0.36], dark = [0.1, 0.1, 0.11], L = end ? 10 : 8.4, parts = [];
  const taper = g => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0) { p.setX(i, p.getX(i) * 0.72); if (p.getY(i) > 0) p.setZ(i, p.getZ(i) - 0.45); } g.computeVertexNormals(); return g; };
  const zc = end ? -0.6 : 0, bl = end ? L - 1.2 : L;      // the straight part of the body; an end car has a 1.2 m nose at +Z
  parts.push(part(new THREE.BoxGeometry(2.4, 0.5, bl), blue, 0, 0.55, zc), part(new THREE.BoxGeometry(2.4, 0.75, bl), white, 0, 1.175, zc), part(new THREE.BoxGeometry(2.4, 0.7, bl), white, 0, 2.95, zc), part(new THREE.BoxGeometry(1.5, 0.22, bl * 0.7), grey, 0, 3.4, zc));
  const band = part(new THREE.BoxGeometry(2.42, 0.86, bl - 0.2), glass, 0, 2.1, zc); band.lit = 0.5; parts.push(band);
  for (let k = 0; k < 2; k++) for (const sx of [-1, 1]) { const d = part(new THREE.BoxGeometry(0.05, 2.05, 1.3), [0.82, 0.84, 0.86], sx * 1.2, 1.55, zc - bl * 0.25 + k * bl * 0.5); parts.push(d); const w = part(new THREE.BoxGeometry(0.07, 1.1, 1.0), glass, sx * 1.2, 1.9, zc - bl * 0.25 + k * bl * 0.5); w.lit = 0.5; parts.push(w); }
  parts.push(part(new THREE.BoxGeometry(2.3, 0.3, bl - 0.6), dark, 0, 0.18, zc));
  if (end) {
    parts.push(part(taper(new THREE.BoxGeometry(2.4, 0.5, 1.2)), blue, 0, 0.55, L / 2 - 0.6), part(taper(new THREE.BoxGeometry(2.4, 0.75, 1.2)), blue, 0, 1.175, L / 2 - 0.6), part(taper(new THREE.BoxGeometry(2.4, 0.7, 1.2)), white, 0, 2.95, L / 2 - 0.6));
    const ws = part(taper(new THREE.BoxGeometry(2.36, 0.86, 1.2)), glass, 0, 2.1, L / 2 - 0.58); ws.lit = 0.2; parts.push(ws);
    for (const sx of [-1, 1]) { const h = part(new THREE.BoxGeometry(0.24, 0.13, 0.08), [1, 1, 0.92], sx * 0.62, 1.0, L / 2 - 0.02); h.lit = 2.2; parts.push(h); }
    const dest = part(new THREE.BoxGeometry(1.1, 0.2, 0.06), [1, 0.75, 0.2], 0, 2.72, L / 2 - 0.42); dest.lit = 1.2; parts.push(dest);
  } else {
    for (const sz of [-1, 1]) parts.push(part(new THREE.BoxGeometry(2.1, 2.7, 0.5), dark, 0, 1.75, sz * (L / 2 + 0.2)));
    parts.push(part(new THREE.BoxGeometry(0.05, 0.05, 1.7), dark, 0, 3.9, -0.5, 0.5), part(new THREE.BoxGeometry(0.05, 0.05, 1.7), dark, 0, 3.9, 0.5, -0.5), part(new THREE.BoxGeometry(1.5, 0.04, 0.12), dark, 0, 4.32, 0));
  }
  return merge(parts);
}
function wakeTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  for (let y = 0; y < 256; y++) {
    const t = y / 255, half = 4 + t * 26, a = (1 - t) ** 1.6;
    for (const sx of [-1, 1]) { const gr = g.createLinearGradient(32 + sx * (half - 5), 0, 32 + sx * (half + 3), 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.6, `rgba(255,255,255,${0.75 * a})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(sx < 0 ? 32 - half - 3 : 32 + half - 5, y, 8, 1); }
    g.fillStyle = `rgba(255,255,255,${0.22 * a * (0.6 + 0.4 * Math.sin(y * 0.9))})`; g.fillRect(32 - half * 0.55, y, half * 1.1, 1);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/**
 * @param o { group, data, hs, U, waterY, quality }
 * @returns { update(dt, t, player), blocked(x, z, fromX, fromZ), counts, dispose() }
 */
export function addLife(o) {
  const { group, data, hs, U, waterY } = o, r = rng(90210), K = { low: 0.6, medium: 1, high: 1.4 }[o.quality] || 1, trash = [], tmp = [0, 0, 0, 0];
  const HX = data.size[0] / 2 + data.margin, HZ = data.size[1] / 2 + data.margin;

  // ---------------------------------------------------------------- boats
  const canals = network(data.canals.map(l => l.slice(1).map(v => v * Q)), 6);
  for (const e of canals.edges) {        // how much room the canal leaves along this line
    let w = 99; const n = Math.max(2, Math.ceil(e.len / 6));
    for (let k = 1; k < n; k++) { pointAt(e, e.len * k / n, tmp); if (Math.abs(tmp[0]) < HX - 2 && Math.abs(tmp[1]) < HZ - 2) w = Math.min(w, hs.dist(tmp[0], tmp[1])); }
    e.room = w; e.ok = w >= 3.2;
  }
  const boats = [];
  const launch = (kind, need, speed) => {
    const fit = canals.edges.filter(e => e.ok && e.room >= need && e.len > 25); if (!fit.length) return;
    const e = fit[(r() * fit.length) | 0], b = { kind, e: e.i, fwd: r() < 0.5, s: r() * e.len, need, v: speed * (0.85 + r() * 0.3), yaw: 0, sp: 0, ph: r() * 6.28, x: 0, z: 0, first: true };
    boats.push(b);
  };
  const nTour = Math.round(9 * K), nSloop = Math.round(12 * K);
  for (let k = 0; k < nTour; k++) launch(0, 7.2, 2.3);
  for (let k = 0; k < nSloop; k++) launch(1, 3.2, 2.9);
  const tours = boats.filter(b => b.kind === 0), sloops = boats.filter(b => b.kind === 1);
  const boatMat = litMaterial(U, { roughness: 0.55 }, [1, 0.82, 0.55], 1.6), gTour = tourBoatGeo(), gSloop = sloopGeo(r), sloopMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  const imTour = tours.length ? new THREE.InstancedMesh(gTour, boatMat, tours.length) : null, imSloop = sloops.length ? new THREE.InstancedMesh(gSloop, sloopMat, sloops.length) : null;
  const wakeTex = wakeTexture(), wakeGeo = new THREE.PlaneGeometry(1, 1); wakeGeo.rotateX(-Math.PI / 2);
  const wakeMat = new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const imWake = boats.length ? new THREE.InstancedMesh(wakeGeo, wakeMat, boats.length) : null;
  const HC = [0xffffff, 0xdfe8f0, 0xf1e9d6, 0xc9d6c4, 0xe6d0c8, 0x9fb4c8];
  sloops.forEach((b, i) => imSloop.setColorAt(i, _c.set(HC[(r() * HC.length) | 0])));
  for (const im of [imTour, imSloop, imWake]) if (im) { im.frustumCulled = false; im.matrixAutoUpdate = false; im.castShadow = im !== imWake; im.receiveShadow = im !== imWake; group.add(im); }
  if (imWake) imWake.renderOrder = 4;
  trash.push(boatMat, sloopMat, gTour, gSloop, wakeTex, wakeGeo, wakeMat);

  function stepBoats(dt, t, night) {
    let it = 0, is = 0; wakeMat.color.setScalar(1 - 0.88 * night);
    boats.forEach((b, bi) => {
      for (const e of canals.edges) e.ok = e.room >= b.need;      // a boat only takes canals wide enough for it
      where(canals, b, tmp);
      const want = Math.atan2(tmp[2], tmp[3]); if (b.first) { b.yaw = want; b.x = tmp[0]; b.z = tmp[1]; b.first = false; }
      const err = Math.atan2(Math.sin(want - b.yaw), Math.cos(want - b.yaw));
      b.yaw += Math.sign(err) * Math.min(Math.abs(err), dt * 0.45);
      b.sp += (b.v * Math.max(0, Math.cos(err)) ** 3 - b.sp) * Math.min(1, dt * 0.8);      // slow down to turn
      advance(canals, b, b.sp * dt, r, false); where(canals, b, tmp);
      const k = Math.min(1, dt * 2.5); b.x += (tmp[0] - b.x) * k; b.z += (tmp[1] - b.z) * k;
      _m.makeRotationY(b.yaw); _m.multiply(_m2.makeRotationZ(Math.sin(t * 0.9 + b.ph * 1.7) * 0.012)); _m.setPosition(b.x, waterY + 0.06 + Math.sin(t * 1.3 + b.ph) * 0.025, b.z);
      if (b.kind === 0) imTour.setMatrixAt(it++, _m); else imSloop.setMatrixAt(is++, _m);
      // the wake starts near the bow and widens behind
      const len = b.kind === 0 ? 17 : 6, wl = Math.max(0.01, (b.kind === 0 ? 30 : 16) * Math.min(1, b.sp / 1.5)), ww = b.kind === 0 ? 11 : 6, sn = Math.sin(b.yaw), cs = Math.cos(b.yaw), back = wl / 2 - len * 0.32;
      _m.makeRotationY(b.yaw + Math.PI); _m.scale(_p.set(ww, 1, wl)); _m.setPosition(b.x - sn * back, waterY + 0.03, b.z - cs * back);
      imWake.setMatrixAt(bi, _m);
    });
    for (const im of [imTour, imSloop, imWake]) if (im) im.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- trams
  // Tracks are followed in the direction they were drawn (one track per direction). Where a track leaves the map
  // the tram is taken off and put back on a track that enters it.
  const rails = network(data.rail.map(l => l.map(v => v * Q)), 1), trams = [], CAR = [10, 8.4, 10], GAP = 0.9, TOTAL = CAR[0] + CAR[1] + CAR[2] + GAP * 2;
  const incoming = new Array(rails.nodes.length).fill(0); for (const e of rails.edges) incoming[e.b]++;
  const starts = rails.edges.filter(e => e.len > TOTAL + 6), entries = starts.filter(e => !incoming[e.a]);
  const nTram = starts.length ? Math.round(5 * K) : 0;
  const put = (tr, e, s) => {       // on edge e with the head at s; the trail is laid along the edge behind it
    tr.e = e.i; tr.fwd = true; tr.s = s; tr.v = 0; tr.trail = [];
    for (let d = Math.max(0, s - TOTAL - 3); d < s; d += 0.4) { pointAt(e, d, tmp); tr.trail.push(tmp[0], tmp[1]); }
  };
  for (let k = 0; k < nTram; k++) { const e = starts[(r() * starts.length) | 0], tr = { wait: r() * 6, run: 140 + r() * 160, boxes: [], held: 0 }; put(tr, e, TOTAL + 3 + r() * (e.len - TOTAL - 3)); trams.push(tr); }
  const reenter = tr => { const list = entries.length ? entries : starts, e = list[(r() * list.length) | 0]; put(tr, e, TOTAL + 3); tr.wait = 2 + r() * 20; tr.held = 0; };
  const tramMat = litMaterial(U, { roughness: 0.4, metalness: 0.15 }, [1, 0.88, 0.66], 0.95), gEnd = tramGeo(true), gMid = tramGeo(false);
  const imEnd = nTram ? new THREE.InstancedMesh(gEnd, tramMat, nTram * 2) : null, imMid = nTram ? new THREE.InstancedMesh(gMid, tramMat, nTram) : null;
  for (const im of [imEnd, imMid]) if (im) { im.frustumCulled = false; im.matrixAutoUpdate = false; im.castShadow = true; im.receiveShadow = true; group.add(im); }
  trash.push(tramMat, gEnd, gMid);
  const push = (tr, x, z) => { const T = tr.trail, n = T.length; if (!n || Math.hypot(T[n - 2] - x, T[n - 1] - z) > 0.4) { T.push(x, z); if (T.length > 2 * (TOTAL / 0.4 + 40)) T.splice(0, 40); } };
  // the point `back` metres behind the head, measured along the trail
  const behind = (tr, hx, hz, back, out) => {
    const T = tr.trail; let px = hx, pz = hz, left = back;
    for (let k = T.length - 2; k >= 0; k -= 2) { const l = Math.hypot(T[k] - px, T[k + 1] - pz); if (l >= left && l > 1e-6) { out[0] = px + (T[k] - px) * left / l; out[1] = pz + (T[k + 1] - pz) * left / l; return out; } left -= l; px = T[k]; pz = T[k + 1]; }
    out[0] = px; out[1] = pz; return out;
  };
  const a2 = [0, 0], b2 = [0, 0];
  function stepTrams(dt, player) {
    trams.forEach((tr, ti) => {
      where(rails, tr, tmp); const hx = tmp[0], hz = tmp[1], tx = tmp[2], tz = tmp[3];
      // brake for somebody on the track ahead, for a tram in front, and at stops
      let target = 7.5, held = false;
      if (player) { const dx = player.x - hx, dz = player.z - hz, along = dx * tx + dz * tz, side = Math.abs(dx * tz - dz * tx); if (along > -1 && along < 16 && side < 2.1) target = 0; }
      for (const o of trams) if (o !== tr && o.hx !== undefined) { const dx = o.tx0 - hx, dz = o.tz0 - hz, along = dx * tx + dz * tz; if (along > 0 && along < 14 && Math.abs(dx * tz - dz * tx) < 2.2) { target = 0; held = true; } }
      tr.held = held ? tr.held + dt : 0; if (tr.held > 40) reenter(tr);       // two trams nose to nose: take one off
      if (tr.wait > 0) { tr.wait -= dt; target = 0; } else if ((tr.run -= tr.v * dt) < 0) { tr.wait = 9 + r() * 6; tr.run = 180 + r() * 200; }
      tr.v += Math.max(-2.2 * dt, Math.min(1.1 * dt, target - tr.v)); if (tr.v < 0.02 && target === 0) tr.v = 0;
      advance(rails, tr, tr.v * dt, r, true, reenter);
      where(rails, tr, tmp); const x = tmp[0], z = tmp[1]; tr.hx = x; tr.hz = z; push(tr, x, z);
      let off = 0;
      for (let k = 0; k < 3; k++) {
        behind(tr, x, z, off, a2); behind(tr, x, z, off + CAR[k], b2); off += CAR[k] + GAP;
        const ya = hs.at(a2[0], a2[1]), yb = hs.at(b2[0], b2[1]);
        _z.set(a2[0] - b2[0], ya - yb, a2[1] - b2[1]); if (_z.lengthSq() < 1e-6) _z.set(tx, 0, tz); _z.normalize(); if (k === 2) _z.negate();
        _x.crossVectors(UPV, _z).normalize(); _y.crossVectors(_z, _x);
        _m.makeBasis(_x, _y, _z); _m.setPosition((a2[0] + b2[0]) / 2, (ya + yb) / 2 + 0.05, (a2[1] + b2[1]) / 2);
        if (k === 1) imMid.setMatrixAt(ti, _m); else imEnd.setMatrixAt(ti * 2 + (k ? 1 : 0), _m);
        tr.boxes[k] = [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2, _z.x, _z.z, CAR[k] / 2];
        if (k === 2) { tr.tx0 = b2[0]; tr.tz0 = b2[1]; }      // the tail, which the tram behind watches
      }
    });
    if (imEnd) { imEnd.instanceMatrix.needsUpdate = true; imMid.instanceMatrix.needsUpdate = true; }
  }
  // how deep a point is inside a tram body (negative outside)
  const depth = (x, z) => { let d = -1; for (const tr of trams) for (const b of tr.boxes) { const dx = x - b[0], dz = z - b[1], l = Math.hypot(b[2], b[3]) || 1, along = Math.abs(dx * b[2] + dz * b[3]) / l, side = Math.abs(dx * b[3] - dz * b[2]) / l; const q = Math.min(b[4] + 0.35 - along, 1.55 - side); if (q > d) d = q; } return d; };

  if (boats.length) stepBoats(0.001, 0, 0); stepTrams(0.001, null);
  return {
    counts: { tourBoats: tours.length, sloops: sloops.length, trams: trams.length, canalEdges: canals.edges.length, railEdges: rails.edges.length },
    boats, trams,
    update(dt, t, player, night = 0) { const d = Math.min(dt, 0.1); if (boats.length) stepBoats(d, t, night); stepTrams(d, player); },
    /** A step is refused when it ends inside a tram, unless it leads out of one. */
    blocked(x, z, fx, fz) { const d = depth(x, z); return d > 0 && d >= depth(fx, fz); },
    dispose() { for (const t of trash) t.dispose(); },
  };
}
