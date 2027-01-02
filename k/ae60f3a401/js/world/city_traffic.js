// Road traffic of a city district: moving vehicles, traffic lights, what is parked at the kerb. Contract (city.js depends on it):
//   await addTraffic(o) -> { update(dt, t, player, atmo), blocked(x, z, fromX, fromZ), counts, dispose() }
//   o: { group, data, hs, U ({ uT, uNight, uWet }), quality, router ({ fitAt, walkable, route }), nav ({ cell, ox, oz, w, h, data }),
//        share ({ cars: { n, x, z, yaw, v }, walkers: { n, x, z } }), waterY, style,
//        extra (the district's own module: ground.inRoad where it paints real carriageways), life (city_life.js: the trams),
//        folk () -> city_people.js (used while share.walkers is empty), quay [{ x, z, rot }] places on the quays }
//   blocked(x, z, fromX, fromZ): true when a step to (x, z) would walk into a vehicle
//   counts: numbers for the scene's info: { cars, parked, signals }
// Also returned: honks (how often a driver has sounded the horn at the player), honkAt ({ x, z }: where the last one was),
// loudness (0..1, traffic noise at the player), stopLines ([{ x, z, yaw, w }]: where cars wait at lights), posts (the signal
// posts: { x, y, z, yaw }), parked (what stands at the kerb), net (the lane network) and sim, stats() for the test page.
//
// The parts: traffic_net.js turns the map's roads into lanes, junction curves, signals and the ring round the Arc; traffic_sim.js drives the cars
// over them; traffic_trams.js and traffic_people.js let trams, people and cars see each other; traffic_cycles.js sends riders over the cycle tracks; traffic_parked.js fills the kerbs; traffic_posts.js draws the lights; js/gfx/cars.js draws the vehicles. This file ties them to the
// district, tells the drivers where people and trams are, and decides what is shown. Vehicles live in a ring round the player: they appear out of
// sight and are taken away far off.
import * as THREE from '../three.js';
import { clamp } from '../core/util.js';
import { makeCarSet, paintFor, carSpec, loadCarModels } from '../gfx/cars.js';
import WAYS from '../data/yol_yonleri.js';
import { buildRoadNet } from './traffic_net.js';
import { makeSim, SCOOTER } from './traffic_sim.js';
import { makePeople } from './traffic_people.js';
import { makeTrams } from './traffic_trams.js';
import { makeCycles } from './traffic_cycles.js';
import { parkVehicles } from './traffic_parked.js';
import { makePosts, roadMarks } from './traffic_posts.js';

export { buildRoadNet, makeSim };

const Q = 0.1, BICYCLE = 8, RIDERS = 12;       // the most cyclists js/world/city_people.js sends out
// how much is shown. cars: moving by day; bikes: riders on the cycle tracks; parkN, parkR: parked vehicles at once and how far, smallR: scooters and bicycles among them; poolR, shadeR: light of the lamps on the road, soft shadow
// under a car; postR: signal posts
const LOD = {
  low: { cars: 16, bikes: 2, parkN: 34, parkR: 90, smallR: 48, poolR: 45, shadeR: 42, postR: 90 },
  medium: { cars: 36, bikes: 6, parkN: 90, parkR: 150, smallR: 88, poolR: 90, shadeR: 60, postR: 150 },
  high: { cars: 40, bikes: 10, parkN: 170, parkR: 210, smallR: 130, poolR: 130, shadeR: 85, postR: 190 },
};
const MIX = [30, 20, 13, 20, 6, 8, 1.6, 9];        // hatchback, saloon, estate, crossover, van, taxi, bus, scooter
const PLATE = { ams: 0xe2b100 };                   // number plates: white, yellow in the Netherlands
// the carriageway round the Arc, as the map draws it: from the island's kerb to the outer kerb, 26 m; an avenue begins at the mouth
const RINGS = { par_etoile: { x: 0, z: 0, r0: 56.4, r1: 82.5, mouth: 87 } };

/** What blocks the view at street level: the buildings' footprints on a grid of 4 m. */
function sightGrid(data) {
  const C = 4, HX = data.size[0] / 2 + data.margin, HZ = data.size[1] / 2 + data.margin, w = Math.ceil(2 * HX / C), h = Math.ceil(2 * HZ / C), g = new Uint8Array(w * h);
  for (const b of data.b) {
    const n = Math.floor((b.length - 9) / 3); if (n < 3 || b[0] < 40) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < n; k++) { const x = b[9 + k * 3] * Q, z = b[10 + k * 3] * Q; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let cz = Math.max(0, Math.floor((z0 + HZ) / C)); cz <= Math.min(h - 1, Math.floor((z1 + HZ) / C)); cz++) for (let cx = Math.max(0, Math.floor((x0 + HX) / C)); cx <= Math.min(w - 1, Math.floor((x1 + HX) / C)); cx++) {
      const px = cx * C + C / 2 - HX, pz = cz * C + C / 2 - HZ; let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) { const xi = b[9 + i * 3] * Q, zi = b[10 + i * 3] * Q, xj = b[9 + j * 3] * Q, zj = b[10 + j * 3] * Q; if ((zi > pz) !== (zj > pz) && px < (xj - xi) * (pz - zi) / (zj - zi) + xi) inside = !inside; }
      if (inside) g[cz * w + cx] = 1;
    }
  }
  return { C, HX, HZ, w, h, g };
}

/**
 * A vehicle's matrix, from _m: place (0..2), nose (3..5, unit, may climb), roll (6: + leans to the right) and dive (7: + nose down). Columns: left, up,
 * forward, place. The numbers travel in a typed array because as arguments they would be boxed one by one, every frame.
 */
const _m = new Float64Array(8);
function matrixOf(e) {
  const x = _m[0], y = _m[1], z = _m[2], roll = _m[6], dive = _m[7]; let fx = _m[3], fy = _m[4], fz = _m[5];
  let lx = fz, lz = -fx; const ll = Math.sqrt(lx * lx + lz * lz) || 1; lx /= ll; lz /= ll;
  let ux = fy * lz, uy = fz * lx - fx * lz, uz = -fy * lx, ly = 0;
  if (roll) { const c = Math.cos(roll), s = Math.sin(roll), ax = lx * c + ux * s, ay = uy * s, az = lz * c + uz * s; ux = ux * c - lx * s; uy = uy * c; uz = uz * c - lz * s; lx = ax; ly = ay; lz = az; }
  if (dive) { const ax = fx - ux * dive, ay = fy - uy * dive, az = fz - uz * dive, l = 1 / Math.sqrt(1 + dive * dive); ux = (ux + fx * dive) * l; uy = (uy + fy * dive) * l; uz = (uz + fz * dive) * l; fx = ax * l; fy = ay * l; fz = az * l; }
  e[0] = lx; e[1] = ly; e[2] = lz; e[3] = 0; e[4] = ux; e[5] = uy; e[6] = uz; e[7] = 0; e[8] = fx; e[9] = fy; e[10] = fz; e[11] = 0; e[12] = x; e[13] = y; e[14] = z; e[15] = 1;
}

export async function addTraffic(o) {
  try { return await buildTraffic(o); }
  catch (err) {
    console.warn('[traffic] left out:', err);
    return { update() {}, blocked() { return false; }, counts: { cars: 0, parked: 0, signals: 0 }, honks: 0, loudness: 0, stopLines: [], failed: String(err && err.stack || err), dispose() {} };
  }
}

async function buildTraffic(o) {
  const { group, data, hs, U, router, nav, life } = o, share = o.share || null, QL = LOD[o.quality] || LOD.medium, city = data.city || '', now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  loadCarModels().catch(() => {});                   // the download runs while the streets are worked out (when it fails, the set draws the coded cars and says so)
  let seed = 977; for (let k = 0; k < (data.id || '').length; k++) seed = (seed * 31 + data.id.charCodeAt(k)) >>> 0;
  // the district that paints its own carriageways knows where they are, and where the crossings lie
  const inRoad = o.extra?.ground?.inRoad || null, own = inRoad && RINGS[data.id] ? (await import('../../data/districts/par_etoile_extra.js')).default.ground : null;
  const t0 = now(), net = buildRoadNet(data, { hs, ways: WAYS[data.id], inRoad, ring: own ? RINGS[data.id] : null, zebras: own ? own.cross.map(c => c.map(v => v / own.g)) : [], bus: carSpec('bus') }), t1 = now();
  const root = new THREE.Group(); root.name = 'traffic'; group.add(root);
  const CAP = QL.cars + 6;
  const set = makeCarSet({ U, quality: o.quality, maxNear: CAP + RIDERS, maxFar: QL.parkN + 8, maxDecals: (CAP + RIDERS) * 4 + QL.parkN + 8, plate: PLATE[city] ?? 0xe8e8e2, shadows: o.quality !== 'low' });
  root.add(set.group);

  // ---- may a car appear (or vanish) at a place without the player seeing it?
  const sight = sightGrid(data);
  const VW = new Float64Array(2); VW[1] = 1;          // the way the player looks
  let starving = false;
  function hidden(H, p) {
    const dx = H[0] - p.x, dz = H[1] - p.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
    if ((dx * VW[0] + dz * VW[1]) / d < 0.34) return true;                       // behind the player or far off to the side
    if (starving && d > 190) return true;                                      // an open view all round: far away is good enough
    const n = Math.ceil(d / 3), sx = dx / n, sz = dz / n;
    for (let k = 2; k < n - 1; k++) {
      const cx = Math.floor((p.x + sx * k + sight.HX) / sight.C), cz = Math.floor((p.z + sz * k + sight.HZ) / sight.C);
      if (cx >= 0 && cz >= 0 && cx < sight.w && cz < sight.h && sight.g[cz * sight.w + cx]) return true;      // a building stands in between
    }
    return false;
  }
  /** Metres from (x, z) to the house fronts in the direction (nx, nz): what the paint mirrors. 60: an open place. */
  function front(x, z, nx, nz) {
    for (let d = 2; d < 40; d += 2) { const cx = Math.floor((x + nx * d + sight.HX) / sight.C), cz = Math.floor((z + nz * d + sight.HZ) / sight.C); if (cx >= 0 && cz >= 0 && cx < sight.w && cz < sight.h && sight.g[cz * sight.w + cx]) return d < 3 ? 3 : d; }
    return 60;
  }

  // ---- the vehicles that drive
  const F = () => new Float32Array(CAP), cr = F(), cg = F(), cb = F(), rollS = F(), diveS = F(), frR = F(), frL = F(), _col = new THREE.Color();
  const sim = makeSim(net, { seed, cap: CAP, specs: set.specs, mix: MIX, share, hidden,
    onSpawn(i, k, u) { _col.setHex(paintFor(k, u, city)); cr[i] = _col.r; cg[i] = _col.g; cb[i] = _col.b; rollS[i] = diveS[i] = 0; frR[i] = frL[i] = 0; } });

  // ---- the vehicles that stand
  const t2 = now(), P = router && nav ? parkVehicles({ data, net, hs, router, nav, specs: set.specs, paint: (k, u) => paintFor(k, u, city), city, seed: seed + 17, quay: o.quay, front }) : { n: 0, cells: [], gw: 0, gh: 0, CELL: 64, HX: 0, HZ: 0 }, t3 = now();

  // ---- signal posts, and the paint on the road at them
  const posts = [];
  for (const p of net.posts) {
    // on the kerb to the right of the stop line; where a wall is in the way, closer to the lane
    const L = net.segs[p.lane], i = Math.min(L.n, Math.max(1, Math.round(L.stopS / L.ds))), tx = (L.X[i] - L.X[i - 1]) / L.ds, tz = (L.Z[i] - L.Z[i - 1]) / L.ds, e = net.edges[L.edge];
    let ok = !router || !nav || router.walkable(p.x, p.z) || p.x < nav.ox || p.z < nav.oz || p.x > nav.ox + nav.w * nav.cell || p.z > nav.oz + nav.h * nav.cell;
    for (const back of [0.35, 0.8]) { if (ok) break; const x = p.x + tz * back, z = p.z - tx * back; if (router.walkable(x, z)) { p.x = x; p.z = z; p.y = hs.at(x, z); ok = true; } }
    p.clear = clamp((e.R + e.L) / 1.5, 3, 11);                                 // so long before the cars go the walkers' light turns red
    if (ok) { posts.push(p); if (p.free) shut(p.x, p.z); }
  }
  function shut(x, z) { const i = Math.floor((x - nav.ox) / nav.cell), j = Math.floor((z - nav.oz) / nav.cell); if (i >= 0 && j >= 0 && i < nav.w && j < nav.h) nav.data[j * nav.w + i] = 5; }
  const lights = typeof document !== 'undefined' && posts.length ? makePosts({ posts, ctrls: net.ctrls, quality: o.quality, reach: QL.postR }) : null; if (lights) root.add(lights.group);
  const marks = typeof document !== 'undefined' ? roadMarks({ net, hs, own: !!own, city, lift: own ? 0.006 : 0.036 }) : null; if (marks) root.add(marks);

  // ---- who else is on the street: people on foot and on bicycles, and trams
  const folk = makePeople({ share, folk: o.folk, sim, parked: P, net, router, hs, people: o.people || null, group: root }), W = folk.W;
  const T = makeTrams(life, net), t4 = now(), B = folk.B, bcol = new Float32Array(B.on.length * 3);
  const bikes = makeCycles({ data, net, hs, sim, trams: T, router, nav, seed: seed + 5, cap: QL.bikes, hidden, free: folk.free }), t5 = now(); folk.tracks = bikes;
  for (let k = 0; k < B.on.length; k++) { _col.setHex(paintFor(BICYCLE, B.tint[k], city)); bcol[k * 3] = _col.r; bcol[k * 3 + 1] = _col.g; bcol[k * 3 + 2] = _col.b; }

  // ---- drawing: what is in view; js/gfx/cars.js chooses how finely
  const listP = new Int16Array(QL.parkN + 8), e = new Float32Array(16), api = { cull: true, guide: true, list: null, n: 0, reach: 0 }, A = set.arg; let parkedShown = 0, parkR = QL.parkR, turn = 0;
  function draw(player, night, dt) {
    const px = player.x, pz = player.z, cull = api.cull, lampK = Math.min(1, Math.max(0, (night - 0.28) / 0.06)), shade = 0.5 * (1 - 0.55 * night), fwdX = VW[0], fwdZ = VW[1], sR = QL.shadeR;
    set.begin();
    turn = (turn + 1) % CAP;
    for (let i = 0; i < CAP; i++) {
      if (!sim.alive[i]) continue;
      if (i === turn || frR[i] === 0) { const gx = sim.gx[i], gz = sim.gz[i], a = front(sim.px[i], sim.pz[i], -gz, gx), b = front(sim.px[i], sim.pz[i], gz, -gx); frR[i] = frR[i] ? frR[i] + (a - frR[i]) * 0.5 : a; frL[i] = frL[i] ? frL[i] + (b - frL[i]) * 0.5 : b; }
      const dx = sim.px[i] - px, dz = sim.pz[i] - pz, d2 = dx * dx + dz * dz, k = sim.kind[i], S = set.specs[k], v = sim.v[i], bend = v * v * Math.tan(sim.steer[i]) / S.wb;
      // the body of a car leans out of a bend and dips when it brakes; a rider leans into the bend
      const roll = k >= SCOOTER ? -Math.max(-0.42, Math.min(0.42, Math.atan(bend / 9.81))) : Math.min(0.035, Math.max(-0.035, bend * 0.011)), dive = k >= SCOOTER ? 0 : Math.min(0.028, Math.max(-0.011, -sim.acc[i] * 0.0055)), f = Math.min(1, dt * 5);
      rollS[i] += (roll - rollS[i]) * f; diveS[i] += (dive - diveS[i]) * f;
      if (cull && d2 > 196 && dx * fwdX + dz * fwdZ < Math.sqrt(d2) * 0.3 - 7) continue;         // out of view
      _m[0] = sim.px[i]; _m[1] = sim.py[i]; _m[2] = sim.pz[i]; _m[3] = sim.fx[i]; _m[4] = sim.fy[i]; _m[5] = sim.fz[i]; _m[6] = rollS[i]; _m[7] = diveS[i];
      matrixOf(e);
      A[0] = cr[i]; A[1] = cg[i]; A[2] = cb[i]; A[3] = sim.brake[i]; A[4] = sim.ind[i]; A[5] = sim.steer[i]; A[6] = sim.spin[i]; A[7] = 1;
      A[8] = shade * Math.min(1, (sR - Math.sqrt(d2)) / 12); A[9] = lampK; A[10] = frR[i]; A[11] = frL[i]; A[12] = 0.02 + sim.tint[i] * 0.96;
      set.add(k, e, d2 < 6400, d2 < sR * sR, lampK > 0.01, d2 < QL.poolR * QL.poolR);
    }
    for (let i = 0; i < B.n; i++) {                                                             // the bicycles of everybody who rides one
      if (!B.on[i]) continue; const dx = B.px[i] - px, dz = B.pz[i] - pz, d2 = dx * dx + dz * dz; if (cull && d2 > 196 && dx * fwdX + dz * fwdZ < Math.sqrt(d2) * 0.3 - 7) continue;
      _m[0] = B.px[i]; _m[1] = B.py[i]; _m[2] = B.pz[i]; _m[3] = B.fx[i]; _m[4] = B.fy[i]; _m[5] = B.fz[i]; _m[6] = B.lean[i]; _m[7] = 0; matrixOf(e);
      A[0] = bcol[i * 3]; A[1] = bcol[i * 3 + 1]; A[2] = bcol[i * 3 + 2]; A[3] = A[4] = 0; A[5] = B.steer[i]; A[6] = B.spin[i]; A[7] = 1; A[8] = shade * Math.min(1, (sR - Math.sqrt(d2)) / 12); A[9] = lampK; A[10] = A[11] = 14; A[12] = 0.02 + B.tint[i] * 0.96;
      set.add(BICYCLE, e, d2 < 6400, d2 < sR * sR, lampK > 0.01, false);
    }
    // parked: as far as the number that may be shown reaches (the reach follows the street: short where the kerbs are full)
    let n = 0, more = 0; const R = parkR, R2 = R * R, small = Math.min(R, QL.smallR), small2 = small * small;
    if (P.n) {
      const c0 = Math.max(0, Math.floor((px - R + P.HX) / P.CELL)), c1 = Math.min(P.gw - 1, Math.floor((px + R + P.HX) / P.CELL)), r0 = Math.max(0, Math.floor((pz - R + P.HZ) / P.CELL)), r1 = Math.min(P.gh - 1, Math.floor((pz + R + P.HZ) / P.CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const a = P.cells[r * P.gw + c];
        for (let q = 0; q < a.length; q++) {
          const j = a[q], dx = P.x[j] - px, dz = P.z[j] - pz, d2 = dx * dx + dz * dz;
          if (d2 > R2 || (d2 > small2 && P.kind[j] >= SCOOTER) || (cull && d2 > 196 && dx * fwdX + dz * fwdZ < Math.sqrt(d2) * 0.3 - 7)) continue;
          if (n < QL.parkN) listP[n++] = j; else more++;
        }
      }
      A[3] = A[4] = A[5] = A[6] = A[7] = A[9] = 0;
      for (let q = 0; q < n; q++) {
        const j = listP[q], dx = P.x[j] - px, dz = P.z[j] - pz, d2 = dx * dx + dz * dz; A[0] = P.col[j * 3]; A[1] = P.col[j * 3 + 1]; A[2] = P.col[j * 3 + 2]; A[8] = shade * Math.min(1, (sR - Math.sqrt(d2)) / 12); A[10] = P.hr[j]; A[11] = P.hl[j]; A[12] = P.id[j];
        // at the edge of the reach nothing appears out of thin air: it comes up out of the ground over the last 8 m
        const M = P.mats[j], k = P.kind[j], over = (Math.sqrt(d2) - (k >= SCOOTER ? small : R) + 8) / 8; if (over > 0) { for (let u = 0; u < 16; u++) e[u] = M[u]; e[13] -= over * (set.specs[k].hgt + 0.05); }
        set.add(k, over > 0 ? e : M, d2 < 3600, d2 < sR * sR, false, false);
      }
    }
    parkedShown = api.n = n; api.list = listP; api.reach = R; parkR = more ? Math.max(30, R * (more > 12 ? 0.96 : 0.988)) : n > QL.parkN * 0.9 ? R : Math.min(QL.parkR, R + 0.6);
    set.end();
  }

  function update(dt, t, player, atmo) {
    if (!player) return;
    const night = clamp(atmo && atmo.night !== undefined ? atmo.night : U && U.uNight ? U.uNight.value : 0, 0, 1);
    VW[0] = Math.sin(player.yaw || 0); VW[1] = Math.cos(player.yaw || 0);
    const want = Math.max(6, Math.round(QL.cars * (1 - 0.75 * night)));       // a quarter of them at night, but never an empty town
    starving = sim.st.n < want * 0.6;
    folk.read(dt, player); if (T) T.read();
    if (bikes) { bikes.step(Math.min(dt, 0.1), player, W, 1 - 0.6 * night); bikes.add(W); } folk.mount(Math.min(dt, 0.1), player);
    for (let left = Math.min(dt, 0.25); left > 1e-4; left -= 0.05) sim.step(Math.min(left, 0.05), player, W, want, T);
    if (T) T.hold(sim, dt); if (router && api.guide) folk.guide(Math.min(dt, 0.1), player);
    draw(player, night, dt);
    if (lights) lights.update(player, sim.st.T);
  }
  const honkAt = { x: 0, z: 0 };
  /** Would a step from (fromX, fromZ) to (x, z) lead into a car (or deeper into one)? Parked vehicles close their cells of the walk mask themselves. */
  function blocked(x, z, fromX, fromZ) {
    const d = sim.depth(x, z), b = bikes ? bikes.depth(x, z) : -1;
    return (d > 0 && d > sim.depth(fromX, fromZ) + 1e-4) || (b > 0 && b > bikes.depth(fromX, fromZ) + 1e-4);
  }
  const t6 = now(); await set.arrived;               // the loading screen waits for the models (5 s at most), so that nobody sees the coded ones
  return {
    update, blocked,
    counts: { cars: QL.cars, parked: P.n, signals: posts.length },
    get honks() { return sim.st.honks; }, get loudness() { return sim.st.loud; },
    /** Where the last horn sounded: { x, z } (one object, reused). */
    get honkAt() { honkAt.x = sim.st.honkX; honkAt.z = sim.st.honkZ; return honkAt; },
    stopLines: net.stopLines, net, sim, parked: P, posts, lights, marks, view: api, set, share, people: W, trams: T, bikes, riders: B,
    buildMs: Math.round(t6 - t0), buildParts: { net: Math.round(t1 - t0), parked: Math.round(t3 - t2), bikes: Math.round(t5 - t4), waited: Math.round(now() - t6) },
    stats() { return { moving: sim.st.n, bikes: bikes ? bikes.st.n : 0, near: set.nearCount, far: set.farCount, parkedShown, parkR: +parkR.toFixed(0), posts: lights ? lights.shown : 0, postsNear: lights ? lights.near : 0, people: W.n, honks: sim.st.honks, loud: +sim.st.loud.toFixed(2), jam: +(sim.st.jam || 0).toFixed(2), spawned: sim.st.spawned, recycled: sim.st.recycled, unstuck: sim.st.unstuck, guard: sim.st.guard, ringIn: sim.st.ringIn, ringOut: sim.st.ringOut }; },
    dispose() { folk.dispose(); set.dispose(); if (lights) lights.dispose(); if (marks) { marks.geometry.dispose(); marks.material.dispose(); } group.remove(root); },
  };
}
