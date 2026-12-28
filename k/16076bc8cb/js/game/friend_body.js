// The friend as a person in my world (brief 55, package W). Loaded by js/game/friends.js when the player goes online; nothing here talks to the network.
//
//   const b = new FriendBody({ w, group, d, name, id })        w: the world he is in;  d: his newest state (js/net/wire.js, already cleaned)
//   b.frame(dt, P, d, c)                                       P: where js/game/friend_path.js has him now;  c: { cam, near, talk }
//   b.say(text)   b.gesture(kind)   b.leave()                  leave: fades, then b.gone
//   b.shown       he is drawn at the moment;   b.pos   his place;   b.head(out)   the point between his eyes;   b.seat   the seat he has taken, or null
//   b.dispose()
//
// It is a person of js/gfx/human like everybody on the street. His phone says where he is, which way he looks, on which seat he sits and what he does; everything that makes it look like a person
// happens here: he turns into the direction he walks in and goes backwards when he looks the other way, walks up to the chair and sits down, lifts his own cup from the table, looks at me when his
// phone looks at mine. What his phone says about places is not believed: outside the walk mask of my world he is not drawn, and seats are only those that exist here.
import * as THREE from '../three.js';
import { createHuman } from '../gfx/human/index.js';
import { loadProp, dropProp } from '../gfx/human/props.js';
import { E, cellAt } from './engine.js';
import { follow } from './friend_path.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), ease = k => k * k * (3 - 2 * k);
const FAR = 115, SHADOW = 38, FADE = 0.26, NEAR = 12, BODY = 0.42, SIDE = 0.55;              // m, m, s, m, m, m
const DRINKS = new Set(['espresso', 'creme', 'portakal', 'su']), PASTRY = new Set(['kruvasan', 'ekler', 'tart', 'makaron']);
const UP = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();

export const groundAt = (w, x, z) => (w.heightAt ? w.heightAt(x, z) : 0);
/** The nearest place within `r` metres where one can stand: [x, z], or null. */
export function standable(x, z, r = 0.6) {
  if (cellAt(x, z) === 0) return [x, z];
  for (let q = 0.2; q <= r + 1e-6; q += 0.2) for (let k = 0; k < 12; k++) { const a = k / 6 * Math.PI, X = x + Math.cos(a) * q, Z = z + Math.sin(a) * q; if (cellAt(X, Z) === 0) return [X, Z]; }
  return null;
}
/** Can one walk straight from a to b? A closed stretch of less than 0.8 m (a kerb stone, a post) does not count. */
export function straight(ax, az, bx, bz) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 0.2); let shut = 0;
  for (let i = 1; i < n; i++) { const k = i / n; if (cellAt(ax + (bx - ax) * k, az + (bz - az) * k) === 0) shut = 0; else if (++shut * 0.2 >= 0.8) return false; }
  return true;
}

// ---------------------------------------------------------------- seats: an id means the same seat on both phones
const taken = new Map();                          // seat -> { w, n: how many friends sit there, own: it was offered to me before }
/** The two ends of a bench whose middle a friend has taken. */
export function sideSeat(w, q, s) { const all = (w.frSides ||= new Map()), id = `${q.id}:${s}`; let o = all.get(id); if (!o) { const k = s === 'l' ? SIDE : -SIDE; all.set(id, o = { ...q, id, x: q.x + Math.cos(q.rot) * k, z: q.z - Math.sin(q.rot) * k, of: q }); } return o; }
export function findSeat(w, id) {
  if (!id || !w) return null; const m = /^(bench.*):([lr])$/.exec(id); if (m) { const q = findSeat(w, m[1]); return q ? sideSeat(w, q, m[2]) : null; }
  for (const L of [w.allSeats, w.seats]) { const q = L?.find(s => s.id === id); if (q) return q; }
  for (const [q, t] of taken) if (t.w === w && q.id === id) return q;
  for (const i of w.folk?.idlers || []) { const q = i.p?.seat?.q; if (q?.id === id) return q; }
  return null;
}
const onList = (w, q, on) => { const L = w.seats, i = L ? L.indexOf(q) : -1; if (!L) return false; if (on && i < 0) L.push(q); else if (!on && i >= 0) L.splice(i, 1); return i >= 0; };
/** Keeps a seat for a friend: nobody else is offered it, and whoever idles there goes elsewhere. */
function keepSeat(w, q) {
  let t = taken.get(q); if (!t) taken.set(q, t = { w, n: 0, own: false }); t.n++; watchSeat(q, t);
}
function watchSeat(q, t) {
  const w = t.w; if (onList(w, q, false)) t.own = true;
  for (const i of w.folk?.idlers || []) if (i.p?.seat && Math.hypot(i.x - q.x, i.z - q.z) < 1.2) { t.own = true; i.live = false; i.obj.visible = false; }       // he settles somewhere else, as when the player has walked away
  if (/^bench/.test(q.id) && !q.of) for (const s of ['l', 'r']) { const o = sideSeat(w, q, s); if (!taken.has(o)) onList(w, o, true); }                                 // there is still room beside him
}
function freeSeat(q) {
  const t = taken.get(q); if (!t || --t.n > 0) return; taken.delete(q); const w = t.w; if (t.own && !q.of) onList(w, q, true);
  if (!q.of) for (const s of ['l', 'r']) { const o = w.frSides?.get(`${q.id}:${s}`); if (o) onList(w, o, false); }
}
const tableOf = (w, q) => {
  if (w.tables && q.table != null) return w.tables[q.table] || null; const m = /^px:teras(\d+)$/.exec(q.id), t = m && w.extra?.cafe?.tables?.[Math.floor(m[1] / 2)];
  return t ? { x: t.x, z: t.z, y: groundAt(w, t.x, t.z) + 0.722 } : null;
};

/** The far twin of a person does not reach for things by itself (low quality shows only that one). */
const farHands = q => { if (q.level !== 'far' || !q.loaded || !(q.reachTo.left?.w > 0 || q.reachTo.right?.w > 0)) return; q._reachHands(); for (const n of q.rig.list) n.updateMatrix(); };

/** Grainy copies of materials, for coming and going: solid enough to need no sorting, and gone within a quarter of a second. Built and compiled in the background; until then, and on a phone that cannot
 *  compile in the background or runs at low quality, he is simply there or not. */
const grains = new Map();                         // material -> its copy, null while it is being compiled
const matsOf = L => [...new Set(L.meshes.flatMap(m => m.material))], canGrain = () => E.quality !== 'low' && !!E.renderer?.extensions.has('KHR_parallel_shader_compile');
function grainFor(h) {
  const L = h.rig?.levels?.[h.rig.used]; if (!L || !canGrain()) return null; const M = matsOf(L), miss = M.filter(m => !grains.has(m)); if (!miss.length) return M.every(m => grains.get(m)) ? L : null;
  const made = new Map(); for (const m of miss) {
    const c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; if (Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey')) c.customProgramCacheKey = m.customProgramCacheKey; c.alphaHash = true; c.alphaToCoverage = false; c.opacity = m.opacity * 0.5; made.set(m, c); grains.set(m, null);
  }
  const was = L.meshes.map(m => m.material); for (const m of L.meshes) m.material = Array.isArray(m.material) ? m.material.map(o => made.get(o) || o) : made.get(m.material) || m.material;
  let done; try { done = E.renderer.compileAsync(h.obj, E.camera, E.scene); } catch (e) { done = Promise.reject(e); } L.meshes.forEach((m, i) => { m.material = was[i]; });
  done.then(() => { for (const [m, c] of made) if (grains.get(m) === null) grains.set(m, c); else c.dispose(); }).catch(e => console.warn('arkadaş, geçiş:', e?.message || e)); return null;
}
/** Called when the player goes offline. */
export function dropGrains() { for (const c of grains.values()) c?.dispose(); grains.clear(); }

export class FriendBody {
  constructor({ w, group, d, name, id }) {
    this.w = w; this.group = group; this.id = id; this.name = name; this.body = d.body; this.look = d.look; this.d = d; this.t = 0; this.dt = 0; this.dist = 1e3; this.gone = false; this.dead = false;
    let seed = 7; for (const c of String(id)) seed = (seed * 31 + c.charCodeAt(0)) % 99991;
    const h = this.h = createHuman(d.body, { seed, look: d.look || undefined, maxDist: FAR, nearDist: NEAR, manualVisible: true }); h.obj.visible = false; h.obj.userData.photo = { kind: 'npc', n: name, id }; group.add(h.obj);
    this.pos = h.obj.position; this.o = { x: d.x, z: d.z, ux: 0, uz: 0 };                   // o: where he is on the ground (the clips of sitting and turning move the body a little around it)
    this.k = 0; this.to = 1; this.hop = null; this.state = 'new'; this.job = null; this.seat = null; this.things = new Map(); this.prop = null; this.v = 0; this.back = false; this.turnT = 0; this.off = new THREE.Vector3(0, 1.62, 0); this.gaze = new THREE.Vector3(); this.slow = 0; this.out = false; this.emoting = null; this.quiet = 0; this.busy = false; this.undo = null;
  }
  get shown() { return this.h.loaded && this.h.obj.visible; }
  /** The point between his eyes, quiet enough for a label. */
  head(out) { return out.copy(this.pos).add(this.off); }

  // ---------------------------------------------------------------- every frame
  frame(dt, P, d, c) {
    this.solid(); const h = this.h, o = this.o, cam = c.cam; this.dt = dt; this.t += dt; this.P = P; this.d = d; this.c = c; this.dist = Math.hypot(cam.position.x - this.pos.x, cam.position.z - this.pos.z);
    if (this.close !== c.near) { this.close = c.near; h.nearDist = c.near ? NEAR : 0; h.opts.always = c.near; }
    // his phone may say anything: he is only where one can be
    const q = this.wanted(), g = q ? [q.x, q.z] : standable(P.x, P.z); this.out = !g; if (g && !q) { P.x = g[0]; P.z = g[1]; }
    if (P.hop !== this.hop) { this.hop = P.hop; if (this.state === 'new' || Math.hypot(P.x - o.x, P.z - o.z) > 1.2) this.run(this.appear()); }
    if (this.undo && q !== this.seat) { this.undo(); this.undo = null; this.busy = false; this.job = null; }      // he got up in the middle of a sip
    if (!this.job) {
      if (this.state === 'stand' && q) this.run(this.sitDown(q));
      else if (this.state === 'seated' && q !== this.seat) this.run(this.getUp());
      else if (this.state === 'stand') this.walk(dt, P);
    }
    this.step();
    // the fade
    const to = this.out || this.leaving ? 0 : this.to; this.k = to > this.k ? Math.min(to, this.k + dt / FADE) : Math.max(to, this.k - dt / FADE); if (this.leaving && this.k <= 0) this.gone = true;
    const soft = this.k > 0 && this.k < 1 && h.loaded && grainFor(h); h.obj.visible = (soft ? this.k > 0.02 : this.k > 0.5) && this.dist < FAR && !(this.dist < 0.4 && this.state !== 'seated');           // whoever stands inside my own head is not drawn
    if (h.loaded) { this.doings(dt); this.eyes(dt); this.slowly(dt); }
    h.update(dt, cam); farHands(h); for (const f of this.things.values()) f.update?.(dt, this.t);
    if (soft && h.obj.visible && h.rig.levels[h.rig.used] === soft) this.grain(soft);
    if (h.obj.visible) { h.eyeWorld(_a).applyMatrix4(_m.copy(h.obj.matrixWorld).invert()).applyAxisAngle(UP, h.obj.rotation.y); if (_a.lengthSq() < 6) this.off.lerp(_a, 1 - Math.exp(-dt * 9)); }      // through his own space: the matrix may be one picture old
  }
  /** Shows him as thin as he is at the moment, for this one picture; the next frame begins with the real materials again. */
  grain(L) { this.was = L.meshes.map(m => [m, m.material]); const one = m => { const c = grains.get(m); c.opacity = m.opacity * this.k; c.alphaTest = m.alphaTest * this.k; return c; }; for (const m of L.meshes) m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material); }
  solid() { if (!this.was) return; for (const [m, r] of this.was) m.material = r; this.was = null; }
  run(gen) { this.job = gen; this.busy = false; this.step(); }
  step() { if (!this.job) return; const j = this.job; try { if (j.next().done && this.job === j) this.job = null; } catch (e) { console.warn('arkadaş:', e); if (this.job === j) this.job = null; } }
  *wait(s) { for (let t = 0; t < s; t += this.dt) yield; }
  *until(f, max) { for (let t = 0; t < max && !f(); t += this.dt) yield; }
  *hide() { this.to = 0; yield* this.until(() => this.k <= 0, 1); }

  /** The seat of my world on which he sits on his phone, or null. */
  wanted() {
    const s = this.d.seat; if (!s) return null; if (this._sid !== s || this._sw !== this.w || (!this._sq && this.t > this._st)) { this._sid = s; this._sw = this.w; this._st = this.t + 1; this._sq = findSeat(this.w, s); }
    const q = this._sq; return q && q.id !== E.player.seat?.id && Math.hypot(q.x - this.d.x, q.z - this.d.z) < 2.5 ? q : null;             // the seat has to be where he is, and nobody sits on my knees
  }

  // ---------------------------------------------------------------- places
  put(x, z, yaw) { const o = this.o, h = this.h; o.x = x; o.z = z; h.motion = null; h.spin = null; if (h.loaded) h.stop('move', 0.01); this.pos.set(x, groundAt(this.w, x, z), z); h.obj.rotation.y = yaw; this.back = false; h.obj.updateMatrixWorld(true); }
  /** Comes into sight: new here, or after a jump. */
  *appear() {
    const h = this.h; if (this.state !== 'new') { yield* this.hide(); this.release(); if (h.loaded && h.seated) { h.motion = null; h.seat = null; h.setPose('stand', { fade: 0 }); } } this.to = 0; this.state = 'hidden';
    while (!h.loaded) yield; this.w.light?.dress?.(h.obj); if (canGrain()) yield* this.until(() => grainFor(h), 0.8); const q = this.wanted();
    if (q) { this.keep(q); this.sit(q, true); this.state = 'seated'; } else { this.put(this.P.x, this.P.z, this.P.yaw); this.state = 'stand'; }
    this.to = 1;
  }
  /** Follows his phone on foot. */
  walk(dt, P) {
    const h = this.h, o = this.o, ob = h.obj, x0 = o.x, z0 = o.z; if (!h.loaded) return;
    const m = follow(o, P, dt), v = dt > 0 ? m / dt : 0; this.v += (v - this.v) * (1 - Math.exp(-dt * 9)); const p = this.pos;
    if (h.inMotion) { if (m < 0.004) { o.x = x0; o.z = z0; return; } h.motion = null; h.stop('move', 0.2); }          // he walks on in the middle of a turn
    p.x = o.x; p.z = o.z; const y = groundAt(this.w, p.x, p.z); p.y += (y - p.y) * Math.min(1, dt * 14); if (Math.abs(y - p.y) > 0.5) p.y = y;
    if (m > 0.0005 && this.v > 0.12) {
      const a = Math.atan2(o.x - x0, o.z - z0), off = Math.abs(wrap(a - P.yaw)); this.back = off > (this.back ? 1.55 : 1.95); h.spin = null; this.turnT = 0;
      const w = wrap(a + (this.back ? Math.PI : 0) - ob.rotation.y); ob.rotation.y += clamp(w * Math.min(1, dt * 9), -7 * dt, 7 * dt);
    } else {
      const a = Math.abs(wrap(P.yaw - ob.rotation.y)); this.turnT = a > 0.6 ? this.turnT + dt : a > 0.35 ? this.turnT + dt * 0.2 : 0;
      if (this.turnT > 0.3 && !h.spin) { this.turnT = 0; h.turnTo(P.yaw); }
    }
  }
  /** One step towards a point on the way to a chair; true when he is there. */
  toward(x, z, pace = 1.25) {
    const p = this.pos, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), ob = this.h.obj; if (d < 0.06) return true; const s = Math.min(d, pace * this.dt); p.x += dx / d * s; p.z += dz / d * s; this.o.x = p.x; this.o.z = p.z;
    if (d > 0.25) { const w = wrap(Math.atan2(dx, dz) - ob.rotation.y); ob.rotation.y += clamp(w * Math.min(1, this.dt * 8), -6 * this.dt, 6 * this.dt); } return false;
  }

  // ---------------------------------------------------------------- sitting
  keep(q) { if (this.seat === q) return; this.release(); this.seat = q; keepSeat(this.w, q); }
  release() { this.clearTable(); if (this.seat) { freeSeat(this.seat); this.seat = null; } }
  sit(q, instant, side = 'right', onEnd) {
    const w = this.w, floor = groundAt(w, q.x, q.z), rel = clamp(String(q.id).startsWith('px:') ? (q.kind === 's' ? 0.45 : 0.46) : (q.y ?? 0.45) - floor, 0.38, 0.6), back = q.kind === 's' ? 0.075 : 0;
    const S = { x: q.x - Math.sin(q.rot) * back, z: q.z - Math.cos(q.rot) * back, y: rel, rot: q.rot, floor }; this.o.x = q.x; this.o.z = q.z; this.h.sit(S, { table: !!tableOf(w, q), side, instant, onEnd }); if (instant) this.h.obj.updateMatrixWorld(true); return S;
  }
  *sitDown(q) {
    const h = this.h, p = this.pos, w = this.w, table = !!tableOf(w, q); this.putAway(); h.stop('act', 0.3); this.state = 'toSeat'; this.keep(q);
    let best = null; for (const side of table ? ['right', 'left'] : ['right']) { const e = h.seatEntry(q, { table, side }), d = Math.hypot(e.x - p.x, e.z - p.z) + (cellAt(e.x, e.z) === 0 ? 0 : 4); if (!best || d < best.d) best = { ...e, side, d }; }
    if (this.dist > 45 || best.d > 3) { yield* this.hide(); this.sit(q, true); this.to = 1; }              // no way to walk up to it, or too far away to be seen
    else {
      if (h.inMotion) { h.motion = null; h.stop('move', 0.2); } yield* this.until(() => this.toward(best.x, best.z), 3);
      if (Math.abs(wrap(best.yaw - h.obj.rotation.y)) > 0.5) { let ok = false; h.turnTo(best.yaw, { onEnd: () => { ok = true; } }); yield* this.until(() => ok, 3); }
      let ok = false; this.sit(q, false, best.side, () => { ok = true; }); yield* this.until(() => ok, 8);
    }
    this.state = 'seated';
  }
  *getUp() {
    const h = this.h; this.putAway(); h.stop('act', 0.3); this.state = 'rising';
    if (this.dist > 45) { yield* this.hide(); h.motion = null; h.seat = null; h.setPose('stand', { fade: 0 }); this.put(this.P.x, this.P.z, this.P.yaw); this.to = 1; }
    else { let ok = false; h.rise({ onEnd: () => { ok = true; } }); yield* this.until(() => ok, 6); this.o.x = this.pos.x; this.o.z = this.pos.z; }
    this.release(); this.state = 'stand';
  }

  // ---------------------------------------------------------------- what he does
  doings(dt) {
    const h = this.h, act = this.k > 0.6 && !h.inMotion && (this.state === 'stand' || this.state === 'seated') ? this.d.act : '';
    if (this.emoting) { if (h.playing(this.emoting)) return; this.emoting = null; }
    if (this.seat && this.state === 'seated') this.serve(this.d.item);
    const want = act === 'phone' ? 'phone' : act === 'photo' ? 'camera' : null; this.actT = act === this.act ? this.actT + dt : 0; this.act = act;
    if (this.prop && this.prop.kind !== want && (this.actT > 0.25 || !act)) this.putAway(); if (want && !this.prop && this.actT > 0.4 && !this.busy) this.take(want);
    if (!this.busy && this.state === 'seated' && !this.job && (act === 'drink' || act === 'eat') && !(this.t < this.again)) { const f = this.things.get(this.d.item); if (f?.built) { this.again = this.t + 7; this.run(act === 'drink' && f.kind === 'drink' ? this.sip(f) : f.kind === 'pastry' ? this.bite(f) : this.sip(f)); } }
    if (act !== 'drink' && act !== 'eat') this.again = 0;
    if (h.playing('talk')) { this.quiet = h.talking ? 0 : this.quiet + dt; if (this.quiet > 0.5) h.stop('talk'); }
  }
  async take(kind) {
    const T = this.prop = { kind, obj: null }; let o = null; try { o = await loadProp(kind); } catch (e) { console.warn('arkadaşın eşyası:', kind, e?.message || e); }
    if (this.dead || this.prop !== T) { if (o) dropProp(o); return; } const h = this.h; if (!o) return; T.obj = o; this.w.light?.dress?.(o); h.hold(o, 'right', kind);
    if (kind === 'phone') h.play('phone_text', { loop: true, fade: 0.5, slot: 'act' }); else h.play('take_picture', { loop: 'pingpong', fade: 0.5, slot: 'act', from: 2.7, to: 4.6, speed: 0.55 });
  }
  putAway() { const T = this.prop; if (!T) return; this.prop = null; if (T.obj) { this.h.stop('act', 0.45); this.h.hold(null, 'right'); dropProp(T.obj); } }
  gesture(kind) {
    const h = this.h; if (!h.loaded || !this.h.has(kind) || this.busy || h.inMotion) return false; this.putAway(); h.play(kind, { slot: 'act', loop: false, fade: 0.3, out: 0.5, ...(kind === 'clap' ? { to: 4 } : kind === 'cheer' ? { to: 4.5 } : {}) }); this.emoting = kind; return true;
  }
  say(text) { const h = this.h; if (!h.loaded) return 0; const s = h.speak(text); this.quiet = 0; if (!this.emoting && !this.busy && !this.prop && !h.playing('talk')) h.gesture(); return s; }
  leave() { this.leaving = true; }

  // ---------------------------------------------------------------- where he looks
  eyes() {
    const h = this.h, p = this.pos, P = this.P, cam = this.c.cam, rot = h.obj.rotation.y, dx = cam.position.x - p.x, dz = cam.position.z - p.z, me = this.dist < 8 && this.dist > 0.4 && Math.abs(wrap(Math.atan2(dx, dz) - P.yaw)) < (this.atMe ? 0.42 : 0.28);
    if (this.busy) { this.atMe = false; return; }
    if (me !== this.atMe) { this.atMe = me; h.setMood(me ? { smile: 0.38 } : null); }
    if (me) { h.setLook(cam); return; }
    const a = rot + clamp(wrap(P.yaw - rot), -1.15, 1.15); if (this.prop?.kind === 'phone' || Math.abs(a - rot) < 0.12) { h.setLook(null); return; }
    this.gaze.set(p.x + Math.sin(a) * 5, p.y + 1.55, p.z + Math.cos(a) * 5); h.setLook(this.gaze);
  }
  /** Things that need no attention in every frame. */
  slowly(dt) {
    if ((this.slow -= dt) > 0) return; this.slow = 0.4; const h = this.h, near = this.dist < SHADOW; if (near !== this.sh || h.rig?.used !== this.used) { this.sh = near; this.used = h.rig?.used; h.rig?.setShadows?.(near && !this.w.light?.dress); }
    this.w.light?.dress?.(h.obj); if (this.seat) { const t = taken.get(this.seat); if (t) watchSeat(this.seat, t); }
  }

  // ---------------------------------------------------------------- the table in front of him
  /** Puts what he has ordered on his side of the table. It stays there until he gets up, three things at most. */
  serve(id) {
    if (!id || this.things.has(id) || this.things.size > 2 || !(DRINKS.has(id) || PASTRY.has(id))) return; const T = tableOf(this.w, this.seat); if (!T) return; const seat = this.seat, n = this.things.size, slot = { update: null, dispose() {} }; this.things.set(id, slot);
    import('../gfx/food.js').then(F => {
      if (this.dead || this.seat !== seat || this.things.get(id) !== slot) return; const f = F.makeFood(id, { steam: false }), dx = seat.x - T.x, dz = seat.z - T.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, s = [0, 0.13, -0.13][n];
      f.obj.position.set(T.x + ux * 0.15 - uz * s, T.y, T.z + uz * 0.15 + ux * s); f.obj.rotation.y = seat.rot + 2.25; f.obj.visible = false; this.things.set(id, f); this.group.add(f.obj); f.obj.updateMatrixWorld(true);
      f.ready.then(() => { if (this.dead || this.things.get(id) !== f) return; this.w.light?.dress?.(f.obj); f.lift.updateWorldMatrix(true, false); f.obj.visible = true; }).catch(() => {});
    }).catch(e => console.warn('fincan:', e?.message || e));
  }
  clearTable() { for (const f of this.things.values()) f.dispose(); this.things.clear(); if (this.busy) { this.busy = false; this.undo = null; this.h.grab('right', null); } }

  *tween(sec, fn) { let t = 0; while (t < sec) { t = Math.min(sec, t + this.dt); fn(ease(t / sec)); yield; } }
  /** One sip: takes the cup by its handle, lifts it to his lips, tilts it, sets it back on its saucer; the hand follows the cup (as in js/game/actors.js). */
  *sip(f) {
    const h = this.h, L = f.lift; if (!L || h.held.right || !h.loaded) return; const par = L.parent, P0 = L.position.clone(), Q0 = L.quaternion.clone(); par.updateWorldMatrix(true, false); L.updateWorldMatrix(true, false);
    const A = new THREE.Vector3(), QA = new THREE.Quaternion(), inv = par.matrixWorld.clone().invert(), qi = new THREE.Quaternion(), M = new THREE.Vector3(), F = new THREE.Vector3(), tip = new THREE.Vector3(), q = new THREE.Quaternion();
    L.matrixWorld.decompose(A, QA, _a); par.getWorldQuaternion(qi).invert(); const rim = f.vessel?.userData.rim_r || 0.036, up = f.mouthY || 0.06, tall = up > 0.09;
    const pose = (k, tl) => {
      h.mouthWorld(M, F); F.y = 0; F.normalize(); const yaw = Math.atan2(F.x, F.z) + Math.PI + (tall ? 0 : 0.55); q.setFromAxisAngle(_a.set(-F.z, 0, F.x), tl).multiply(_q.setFromAxisAngle(_a.set(0, 1, 0), yaw)); _q2.copy(QA).slerp(q, k);
      tip.copy(F).multiplyScalar(-rim * 0.97).setY(up).applyQuaternion(_q.setFromAxisAngle(_a.set(-F.z, 0, F.x), tl)); M.addScaledVector(F, 0.006).sub(tip); M.y -= 0.004;
      _a.copy(A).lerp(M, k); _a.y += Math.sin(k * Math.PI) * 0.02 + Math.min(1, k * 8) * 0.008 * (1 - k); L.position.copy(_a.applyMatrix4(inv)); L.quaternion.copy(qi).multiply(_q2);
      const l = _m.makeRotationFromQuaternion(_q.setFromAxisAngle(_b.set(0, 1, 0), -yaw)); _b.copy(F).negate().applyMatrix4(l); f.setTilt?.(tl, _b.x, _b.z);
    };
    this.busy = true; this.undo = () => { L.position.copy(P0); L.quaternion.copy(Q0); f.raise?.(0); f.setTilt?.(0, 0, 1); h.stop('act', 0.3); h.grab('right', null, null, { time: 0.3 }); };
    const m = h.sex === 'm', at = m ? 3.2 : 3.6; h.setLook(A); yield* this.wait(0.3); h.grab('right', L, f.hold, { time: 0.8, swivel: 0.22 }); yield* this.wait(0.95); f.raise?.(1);
    h.play('drink', { slot: 'act', loop: false, from: at - 1.15, to: m ? 7 : 7.1, fade: 0.7, out: 0.8, mask: { torso: 0.25, head: 0.5, armR: 1 } }); h.setLook(null);
    const low = 1 - (f.level ?? 1), deep = 0.36 + low * 0.5; yield* this.tween(1.15, k => pose(k, 0)); yield* this.tween(0.4, k => pose(1, deep * k)); const l0 = f.level ?? 1, l1 = Math.max(0.06, l0 - 0.16);
    yield* this.tween(0.8, k => { pose(1, deep); f.setLevel?.(l0 + (l1 - l0) * k); }); yield* this.tween(0.35, k => pose(1, deep * (1 - k))); h.stop('act', 1);
    yield* this.tween(1.05, k => pose(1 - k, 0)); L.position.copy(P0); L.quaternion.copy(Q0); f.raise?.(0); f.setTilt?.(0, 0, 1); yield* this.wait(0.12); h.grab('right', null, null, { time: 0.7 }); this.busy = false; this.undo = null; yield* this.wait(0.5);
  }
  /** One bite: the piece goes from the plate to his mouth and back. */
  *bite(f) {
    const h = this.h, L = f.lift; if (!L || h.held.right || !h.loaded || f.bite >= f.bites) return; const par = L.parent, P0 = L.position.clone(), Q0 = L.quaternion.clone(); par.updateWorldMatrix(true, false); L.updateWorldMatrix(true, false);
    const A = new THREE.Vector3(), QA = new THREE.Quaternion(), inv = par.matrixWorld.clone().invert(), qi = new THREE.Quaternion(), M = new THREE.Vector3(), F = new THREE.Vector3(), q = new THREE.Quaternion(); L.matrixWorld.decompose(A, QA, _a); par.getWorldQuaternion(qi).invert();
    const pose = k => {
      h.mouthWorld(M, F); F.y = 0; F.normalize(); const dx = F.x * 0.62 - F.z * 0.78, dz = F.z * 0.62 + F.x * 0.78; q.setFromAxisAngle(_a.set(0, 1, 0), Math.atan2(dz, -dx)); _q2.copy(QA).slerp(q, k);       // the end that is eaten points at the mouth, the hand holds the other one
      M.x += dx * 0.055; M.z += dz * 0.055; M.y -= 0.02; _a.copy(A).lerp(M, k); _a.y += Math.sin(k * Math.PI) * 0.03; L.position.copy(_a.applyMatrix4(inv)); L.quaternion.copy(qi).multiply(_q2);
    };
    this.busy = true; this.undo = () => { L.position.copy(P0); L.quaternion.copy(Q0); h.grab('right', null, null, { time: 0.3 }); }; h.setLook(A); yield* this.wait(0.3); h.grab('right', L, f.hold, { time: 0.7, swivel: 0.2 }); yield* this.wait(0.85); h.setLook(null); yield* this.tween(1, pose); yield* this.wait(0.25);
    f.setBite?.(Math.min(f.bites, f.bite + 1)); yield* this.tween(0.35, () => pose(1)); if (f.bite >= f.bites) { f.obj.visible = f.bites > 0; }
    yield* this.tween(1, k => pose(1 - k)); L.position.copy(P0); L.quaternion.copy(Q0); yield* this.wait(0.1); h.grab('right', null, null, { time: 0.6 }); this.busy = false; this.undo = null; h.speak('mmm'); yield* this.wait(0.8);
  }

  dispose() { if (this.dead) return; this.solid(); this.dead = true; this.gone = true; this.job = null; this.putAway(); this.release(); this.h.dispose(); this.h.obj.removeFromParent(); }
}
/** Is a friend in the way between here and there? Going away from him is always allowed. */
export function blocks(bodies, x, z, fx, fz) {
  for (const b of bodies) { if (!b.shown || b.w !== E.world) continue; const r = b.state === 'seated' ? 0.34 : BODY, d = Math.hypot(b.pos.x - x, b.pos.z - z); if (d < r && d < Math.hypot(b.pos.x - fx, b.pos.z - fz) - 1e-6) return true; } return false;
}
