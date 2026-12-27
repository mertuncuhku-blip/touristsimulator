// The people of a city district: walkers on the street network, people sitting on benches or standing in front of
// cafés and sights, and cyclists. Everybody lives in a ring around the player and is moved elsewhere when left behind.
import * as THREE from '../three.js';
import { rng } from '../core/util.js';
import { part, merge } from './city_props.js';

const Q = 0.1;

function bikeGeo() {
  const fr = [1, 1, 1], ty = [0.05, 0.05, 0.05], sd = [0.09, 0.07, 0.06], parts = [];
  for (const z of [-0.53, 0.53]) parts.push(part(new THREE.TorusGeometry(0.335, 0.022, 3, 12), ty, 0, 0.357, z, 0, Math.PI / 2, 0));
  const tube = (y0, z0, y1, z1, t = 0.035) => { const l = Math.hypot(y1 - y0, z1 - z0); return part(new THREE.BoxGeometry(t, t, l), fr, 0, (y0 + y1) / 2, (z0 + z1) / 2, -Math.atan2(y1 - y0, z1 - z0), 0, 0); };
  parts.push(tube(0.3, -0.05, 0.9, -0.2), tube(0.86, -0.19, 0.9, 0.36), tube(0.3, -0.05, 0.86, 0.36), tube(0.357, 0.53, 1.06, 0.34), tube(0.3, -0.05, 0.357, -0.53), tube(0.357, -0.53, 0.78, -0.17, 0.025));
  parts.push(part(new THREE.BoxGeometry(0.5, 0.03, 0.03), ty, 0, 1.06, 0.34), part(new THREE.BoxGeometry(0.17, 0.05, 0.27), sd, 0, 0.94, -0.22));
  parts.push(part(new THREE.BoxGeometry(0.34, 0.02, 0.4), ty, 0, 0.74, -0.55));      // rear carrier
  return merge(parts);
}

/**
 * @param o { group, data, hs, router, people, places: [{ x, z, c, front }], seats, sights: [{ x, z, cx, cz }], quality, life }
 * @returns { update(dt, t, player), counts, dispose() }
 */
export function addPeople(o) {
  const { group, data, hs, router, people, seats } = o, r = rng(1789);
  const N = { low: [10, 6, 4], medium: [20, 11, 8], high: [30, 16, 12] }[o.quality] || [20, 11, 8];
  if (!people) return { update() {}, counts: { walkers: 0, idlers: 0, cyclists: 0 }, dispose() {} };

  // ---- the street network with what kind of street each piece is
  const nodes = [], key = new Map(), grid = new Map(), GS = 50;
  const node = (qx, qz) => {
    const k = qx * 131072 + qz; let i = key.get(k);
    if (i === undefined) { const x = qx * Q, z = qz * Q; if (!router.fitAt(x, z)) { key.set(k, -1); return -1; } i = nodes.length; nodes.push({ x, z, e: [] }); key.set(k, i); const g = Math.floor(x / GS) + ',' + Math.floor(z / GS); (grid.get(g) || grid.set(g, []).get(g)).push(i); }
    return i;
  };
  for (const rd of data.roads) {
    if (!(rd[2] & 4)) continue; let prev = -1; const cls = rd[0], w = rd[1] * Q;
    for (let k = 4; k < rd.length; k += 2) { const i = node(rd[k], rd[k + 1]); if (i >= 0 && prev >= 0 && prev !== i) { nodes[prev].e.push({ to: i, cls, w }); nodes[i].e.push({ to: prev, cls, w }); } prev = i; }
  }
  const pickNode = (x, z, r0, r1, fx, fz, test) => {       // a node in the ring, preferably not right in front of the viewer
    for (let tries = 0; tries < 14; tries++) {
      const a = r() * 6.283, d = r0 + r() * (r1 - r0), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, l = grid.get(Math.floor(px / GS) + ',' + Math.floor(pz / GS)); if (!l) continue;
      const i = l[(r() * l.length) | 0], n = nodes[i], dx = n.x - x, dz = n.z - z, dd = Math.hypot(dx, dz); if (dd < r0 || dd > r1 + 30 || !n.e.length) continue;
      if (fx !== undefined && dd < 55 && (dx * fx + dz * fz) / dd > 0.55) continue;
      if (test && !test(n)) continue;
      return i;
    }
    return -1;
  };
  const WEIGHT = { walk: [1, 1, 1, 2.2, 2.2, 3, 2, 0.25, 1], ride: [1.5, 1.5, 1.5, 1.2, 1, 0.15, 0.1, 4, 0.5] };
  const nextEdge = (cur, prev, mode) => {
    const n = nodes[cur], from = prev >= 0 ? nodes[prev] : null; let tot = 0; const opts = [];
    for (const e of n.e) {
      if (e.to === prev && n.e.length > 1) continue;
      let w = WEIGHT[mode][Math.min(8, e.cls)] || 1;
      if (from) { const t = nodes[e.to], ax = n.x - from.x, az = n.z - from.z, bx = t.x - n.x, bz = t.z - n.z, dot = (ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1)); w *= 0.35 + 0.65 * Math.max(0, dot); }
      if (w > 0) { opts.push(e, w); tot += w; }
    }
    if (!opts.length) return n.e[0] || null;
    let k = r() * tot; for (let i = 0; i < opts.length; i += 2) { k -= opts[i + 1]; if (k <= 0) return opts[i]; }
    return opts[opts.length - 2];
  };
  // where on the street somebody keeps to: walkers on the pavement side, cyclists right of the middle
  const lateral = (e, side, mode) => (mode === 'ride' ? (e.cls === 7 ? 0.45 : Math.min(1.6, e.w * 0.28)) : e.cls <= 2 ? side * (e.w / 2 + 1.1) : side * Math.max(0.5, Math.min(2.6, e.w / 2 - 0.7)));
  const aim = (m, mode) => {        // target point at the far end of the current piece of street
    const a = nodes[m.cur], b = nodes[m.next.to], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, lat = lateral(m.next, m.side, mode);
    for (const f of [1, 0.6, 0.3]) { const x = b.x - nx * lat * f, z = b.z - nz * lat * f; if (router.walkable(x, z) && router.walkable((x + m.x) / 2, (z + m.z) / 2)) { m.tx = x; m.tz = z; return; } }
    m.tx = b.x; m.tz = b.z;
  };
  const start = (m, i, mode) => { const n = nodes[i]; m.cur = i; m.prev = -1; m.next = nextEdge(i, -1, mode); m.x = n.x; m.z = n.z; if (m.next) { aim(m, mode); m.rot = Math.atan2(m.tx - m.x, m.tz - m.z); } };
  const stepAlong = (m, dt, speed, mode) => {
    const dx = m.tx - m.x, dz = m.tz - m.z, d = Math.hypot(dx, dz);
    if (d < 0.35) { const to = m.next.to; m.prev = m.cur; m.cur = to; m.next = nextEdge(to, m.prev, mode); if (m.next) aim(m, mode); return; }
    const st = Math.min(d, speed * dt); m.x += dx / d * st; m.z += dz / d * st;
    let da = Math.atan2(dx, dz) - m.rot; da = Math.atan2(Math.sin(da), Math.cos(da)); m.rot += da * Math.min(1, dt * (mode === 'ride' ? 3.5 : 6));
  };

  // ---- walkers
  const walkers = [], all = [];
  const spawnWalker = (m, player, first) => {
    const i = pickNode(player.x, player.z, first ? 8 : 40, first ? 90 : 105, first ? undefined : Math.sin(player.yaw), Math.cos(player.yaw)); if (i < 0) return false;
    start(m, i, 'walk'); if (!m.next) return false;
    m.speed = 1.05 + r() * 0.55; m.side = r() < 0.5 ? -1 : 1; m.state = 'walk'; m.wait = 0; m.goal = null; m.obj.visible = true; m.live = true;
    // some head for a café or a shop near by and go in
    if (o.places && r() < 0.3) { const c = o.places.filter(p => p.front && Math.hypot(p.x - m.x, p.z - m.z) < 90); if (c.length) m.goal = c[(r() * c.length) | 0]; }
    return true;
  };
  const makeOne = (list, extra = {}) => {
    const look = people.randomLook(r), p = people.makePerson(look), m = { p, obj: p.obj, x: 0, z: 0, rot: 0, live: false, acc: 0, casts: [], ...extra };
    p.obj.traverse(c => { if (c.isMesh) m.casts.push(c); });
    if (r() < 0.3) p.setProp('backpack', true);
    p.obj.visible = false; group.add(p.obj); list.push(m); all.push(m); return m;
  };
  for (let k = 0; k < N[0]; k++) makeOne(walkers);

  // ---- people who stay where they are: on benches, in front of cafés, photographing a sight
  const idlers = []; for (let k = 0; k < N[1]; k++) makeOne(idlers);
  const used = new Set();
  const settle = (m, player, first) => {
    const px = player.x, pz = player.z, lo = first ? 6 : 28, near = (x, z) => { const d = Math.hypot(x - px, z - pz); return d > lo && d < 95; };
    const kind = r();
    if (m.spot) { used.delete(m.spot); m.spot = null; }
    if (kind < 0.4 && seats && seats.length) {
      const c = seats.filter(s => near(s.x, s.z) && !used.has(s)); if (!c.length) return false;
      const s = c[(r() * c.length) | 0], side = r() < 0.5 ? -0.55 : 0.55; used.add(s); m.spot = s;
      m.x = s.x + Math.cos(s.rot) * side; m.z = s.z - Math.sin(s.rot) * side; m.rot = s.rot; m.y = s.y - 0.45; m.p.seatHeight = 0.45; m.anim = r() < 0.35 ? 'sit_drink' : 'sit';
    } else if (kind < 0.75 && o.places) {
      const c = o.places.filter(p => p.front && near(p.x, p.z) && !used.has(p)); if (!c.length) return false;
      const pl = c[(r() * c.length) | 0], f = pl.front, t = (r() - 0.5) * 0.5 * f.len, d = 1.1 + r() * 1.2; used.add(pl); m.spot = pl;
      m.x = (f.ax + f.bx) / 2 + (f.bx - f.ax) / f.len * t + f.nx * d; m.z = (f.az + f.bz) / 2 + (f.bz - f.az) / f.len * t + f.nz * d; if (!router.walkable(m.x, m.z)) return false;
      m.rot = Math.atan2(f.nx, f.nz) + (r() - 0.5) * 1.6; m.y = hs.at(m.x, m.z); m.anim = ['idle', 'talk', 'queue', 'wave'][(r() * 3.2) | 0]; m.p.setProp('phone', m.anim === 'idle');
    } else if (o.sights && o.sights.length) {
      const c = o.sights.filter(s => near(s.x, s.z) && !used.has(s)); if (!c.length) return false;
      const s = c[(r() * c.length) | 0], a = r() * 6.283, d = 1 + r() * 3; used.add(s); m.spot = s;
      m.x = s.x + Math.cos(a) * d; m.z = s.z + Math.sin(a) * d; if (!router.walkable(m.x, m.z)) return false;
      m.rot = Math.atan2(s.cx - m.x, s.cz - m.z); m.y = hs.at(m.x, m.z); m.anim = r() < 0.7 ? 'film' : 'look_up'; m.p.setProp('phone', m.anim === 'film');
    } else return false;
    m.p.setAnim(m.anim); m.obj.position.set(m.x, m.y, m.z); m.obj.rotation.y = m.rot; m.obj.visible = true; m.live = true;
    return true;
  };

  // ---- cyclists
  const cyclists = [], bg = bikeGeo(), bikeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), BC = [0x1b1b1b, 0x2f4f6f, 0x7a1f1f, 0xd8d4c8, 0x1f5a3a, 0xc87f1a];
  for (let k = 0; k < N[2]; k++) {
    const g = new THREE.Group(), bike = new THREE.Mesh(bg, bikeMat.clone()); bike.material.color.set(BC[(r() * BC.length) | 0]); bike.castShadow = true; g.add(bike);
    const p = people.makePerson(people.randomLook(r)); p.straddle = 0.12; p.setAnim('ride'); p.obj.position.set(0, 0.95, -0.22); g.add(p.obj);
    g.visible = false; group.add(g); const m = { p, obj: g, bike, x: 0, z: 0, rot: 0, live: false, acc: 0, casts: [] }; cyclists.push(m); all.push(m);
    g.traverse(c => { if (c.isMesh) m.casts.push(c); });
  }
  const spawnCyclist = (m, player, first) => {
    const i = pickNode(player.x, player.z, first ? 20 : 60, first ? 110 : 120, first ? undefined : Math.sin(player.yaw), Math.cos(player.yaw), n => n.e.some(e => e.cls === 7 || e.cls <= 4)); if (i < 0) return false;
    start(m, i, 'ride'); if (!m.next) return false;
    m.speed = 3.6 + r() * 1.8; m.v = m.speed; m.side = 1; m.obj.visible = true; m.live = true; return true;
  };

  let inited = false, turn = 0;
  // near people animate every frame and cast shadows; far ones animate at 10 Hz and cast none
  const lodUpdate = (m, d2, dt, sp) => {
    if (d2 < 900) m.p.update(dt, sp); else { m.acc += dt; if (m.acc > 0.1) { m.p.update(m.acc, sp); m.acc = 0; } }
    const sh = d2 < 1600; if (sh !== m.sh) { m.sh = sh; for (const c of m.casts) c.castShadow = sh; }
  };
  return {
    counts: { walkers: walkers.length, idlers: idlers.length, cyclists: cyclists.length, streetNodes: nodes.length },
    walkers, cyclists, idlers,
    update(dt, t, player) {
      if (!player) return; dt = Math.min(dt, 0.1);
      const px = player.x, pz = player.z;
      if (!inited) { inited = true; for (const m of walkers) spawnWalker(m, player, true); for (const m of idlers) settle(m, player, true); for (const m of cyclists) spawnCyclist(m, player, true); }
      // one of those left behind is brought back each frame
      const m0 = all[turn++ % all.length], far = Math.hypot(m0.x - px, m0.z - pz) > 125;
      if (!m0.live || far) { m0.live = false; m0.obj.visible = false; if (walkers.includes(m0)) spawnWalker(m0, player); else if (idlers.includes(m0)) settle(m0, player); else spawnCyclist(m0, player); }

      for (const m of walkers) {
        if (!m.live) continue;
        const dxp = px - m.x, dzp = pz - m.z, d2 = dxp * dxp + dzp * dzp; let sp = 0;
        if (m.state === 'enter') {       // the last steps to a door, then gone
          const dx = m.tx - m.x, dz = m.tz - m.z, d = Math.hypot(dx, dz);
          if (d < 0.25) { m.live = false; m.obj.visible = false; continue; }
          sp = m.speed * 0.8; const st = Math.min(d, sp * dt); m.x += dx / d * st; m.z += dz / d * st; m.rot = Math.atan2(dx, dz);
        } else if (m.wait > 0) m.wait -= dt;
        else if (!m.next) { m.live = false; m.obj.visible = false; continue; }
        else if (d2 < 1.2 && dxp * Math.sin(m.rot) + dzp * Math.cos(m.rot) > 0) m.wait = 0.5;       // the player stands in the way
        else {
          sp = m.speed; stepAlong(m, dt, sp, 'walk');
          const g = m.goal; if (g && Math.hypot(g.x - m.x, g.z - m.z) < 7) { const f = g.front; m.state = 'enter'; m.tx = (f.ax + f.bx) / 2 - f.nx * 0.25; m.tz = (f.az + f.bz) / 2 - f.nz * 0.25; }
        }
        const a = sp > 0 ? 'walk' : 'idle'; if (a !== m.anim) { m.anim = a; m.p.setAnim(a); }
        m.obj.position.set(m.x, hs.at(m.x, m.z), m.z); m.obj.rotation.y = m.rot; m.obj.visible = d2 < 120 * 120;
        if (m.obj.visible) lodUpdate(m, d2, dt, sp);
      }
      for (const m of idlers) {
        if (!m.live) continue;
        const d2 = (m.x - px) ** 2 + (m.z - pz) ** 2; m.obj.visible = d2 < 110 * 110;
        if (m.obj.visible) lodUpdate(m, d2, dt, 0);
      }
      for (const m of cyclists) {
        if (!m.live) continue;
        if (!m.next) { m.live = false; m.obj.visible = false; continue; }
        const dxp = px - m.x, dzp = pz - m.z, d2 = dxp * dxp + dzp * dzp, ahead = dxp * Math.sin(m.rot) + dzp * Math.cos(m.rot), side = Math.abs(dxp * Math.cos(m.rot) - dzp * Math.sin(m.rot));
        const target = ahead > 0 && ahead < 7 && side < 1.2 ? 0 : m.speed; m.v += Math.max(-6 * dt, Math.min(2 * dt, target - m.v));
        if (m.v > 0.05) stepAlong(m, dt, m.v, 'ride');
        const y = hs.at(m.x, m.z), yf = hs.at(m.x + Math.sin(m.rot) * 0.5, m.z + Math.cos(m.rot) * 0.5);
        m.obj.position.set(m.x, y, m.z); m.obj.rotation.set(-Math.atan2(yf - y, 0.5), m.rot, 0, 'YXZ'); m.obj.visible = d2 < 130 * 130;
        if (m.obj.visible) lodUpdate(m, d2, dt, m.v);
      }
    },
    /** True when somebody walks or rides close in front of a vehicle at (x, z) heading (tx, tz). */
    inFront(x, z, tx, tz, reach = 9) {
      for (const list of [walkers, cyclists]) for (const m of list) { if (!m.live) continue; const dx = m.x - x, dz = m.z - z, along = dx * tx + dz * tz; if (along > 0 && along < reach && Math.abs(dx * tz - dz * tx) < 1.7) return true; }
      return false;
    },
    dispose() { for (const m of all) { group.remove(m.obj); m.p.dispose?.(); if (m.bike) m.bike.material.dispose(); } bg.dispose(); bikeMat.dispose(); },
  };
}
