// Touch a person to talk. A short tap on the picture looks along the ray under the finger for the nearest person: he stops, turns to the
// player and answers. Bastien, Marta and Élise open their long conversation (js/game/talk.js); a clerk at his desk does what the button of
// the desk does; everybody else says one or two short sentences (js/data/talk/street.js) in a bubble (js/ui/bubble.js).
//
//   initTouchTalk({ ...engine, G, crewFor, startTalk, talking, act, camera, weather, hint, sfx })      // js/main.js, after the hooks are set
//   personAt(clientX, clientY)  -> the person there, or null (nobody, too far, or hidden)              // also for other gestures on a person
//   touchState()                -> { phase, kind, n, text, dist } of the talk that is running, or null
//
// Nothing of the engine is imported: what is needed is handed in. The geometry in the first part is therefore plain arithmetic that also
// runs in Node (test/unit_touch_talk.mjs). No mesh is searched when the player taps: people are upright capsules, walls are the outlines of
// the houses (streets) or the lines that one cut through the room at 1.55 m leaves (rooms; made once, at the first tap that needs it).
import { scriptFor } from '../data/talk/index.js';
import { CITY, cityByAirport } from '../data/cities.js';
import { hello, farewell, both, pickLine, pickWord, isTip, Said } from '../data/talk/street.js';
import { Bubble, MyWords, onScreen } from '../ui/bubble.js';

// ================================================================ geometry
/** A tap is shorter than `ms` and stays closer than `px` to where it began. */
export const TAP = { ms: 280, px: 12 };
/** How far a person can be touched, and up to where one talks without walking up first (m). */
export const REACH = 9, NEAR = 3;
export const BODY = { r: 0.35, h: 1.8, sit: 1.35 };
const STICK_PX = 7;                 // the stick answers from here on (js/game/engine.js: 0.14 of 52 px): such a finger is steering
export const isTap = (ms, px) => ms >= 0 && ms < TAP.ms && px < TAP.px;

/** Follows the fingers from down to up. Times are those of the events: a slow picture does not turn a tap into a press. */
export class Fingers {
  constructor() { this.on = new Map(); }
  down(id, x, y, t, more = {}) { const f = { x, y, t, far: 0, mx: 0, my: 0, ...more }; this.on.set(id, f); return f; }
  /** x, y: where it is now. dx, dy: a mouse that is caught by the page has no place, only movement. */
  move(id, x, y, dx, dy) {
    const f = this.on.get(id); if (!f) return;
    if (dx !== undefined) { f.mx += dx; f.my += dy; f.far = Math.max(f.far, Math.hypot(f.mx, f.my)); } else f.far = Math.max(f.far, Math.hypot(x - f.x, y - f.y));
  }
  /** The finger is lifted: returns it with tap: true or false (null when it never went down here). */
  up(id, x, y, t) { const f = this.on.get(id); if (!f) return null; this.on.delete(id); if (!f.mouse) f.far = Math.max(f.far, Math.hypot(x - f.x, y - f.y)); f.tap = isTap(t - f.t, f.far); return f; }
  drop(id) { this.on.delete(id); }
}

/** The ray through a point of the picture; nx, ny from -1 to 1, up is +. cam: { matrixWorld, projectionMatrix } of three.js. */
export function rayAt(cam, nx, ny) {
  const P = cam.projectionMatrix.elements, M = cam.matrixWorld.elements, x = (nx + P[8]) / P[0], y = (ny + P[9]) / P[5];
  const dx = M[0] * x + M[4] * y - M[8], dy = M[1] * x + M[5] * y - M[9], dz = M[2] * x + M[6] * y - M[10], l = Math.hypot(dx, dy, dz) || 1;
  return { o: { x: M[12], y: M[13], z: M[14] }, d: { x: dx / l, y: dy / l, z: dz / l } };
}
/** How far along the ray it enters an upright capsule whose feet are at (x, y, z); 0 when it starts inside, Infinity when it misses. d is a unit vector. */
export function rayCapsule(o, d, x, y, z, h = BODY.h, r = BODY.r) {
  const X = o.x - x, Z = o.z - z, lo = y + r, hi = Math.max(lo, y + h - r), my = Math.min(hi, Math.max(lo, o.y));
  if (X * X + Z * Z + (o.y - my) ** 2 <= r * r) return 0;
  let best = Infinity; const a = d.x * d.x + d.z * d.z;
  if (a > 1e-9) { const b = X * d.x + Z * d.z, q = b * b - a * (X * X + Z * Z - r * r); if (q >= 0) { const t = (-b - Math.sqrt(q)) / a, py = o.y + d.y * t; if (t >= 0 && py >= lo && py <= hi) best = t; } }
  for (const c of [lo, hi]) { const Y = o.y - c, b = X * d.x + Y * d.y + Z * d.z, q = b * b - (X * X + Y * Y + Z * Z - r * r); if (q >= 0) { const t = -b - Math.sqrt(q); if (t >= 0 && t < best) best = t; } }
  return best;
}
/**
 * How far along the ray it enters something upright between the heights y0 and y1 with the outline poly ([x, z, x, z, ...], closed by itself);
 * Infinity when it misses or passes above or below. A ray that starts inside the outline does not see it: a passage through a house has no wall there.
 */
export function rayPrism(o, d, poly, y0, y1) {
  const n = poly.length, T = []; let before = 0;
  for (let k = 0; k < n; k += 2) {
    const px = poly[k] - o.x, pz = poly[k + 1] - o.z, ex = poly[(k + 2) % n] - poly[k], ez = poly[(k + 3) % n] - poly[k + 1], c = d.x * ez - d.z * ex; if (Math.abs(c) < 1e-9) continue;
    const u = (px * d.z - pz * d.x) / c; if (u < 0 || u >= 1) continue; const t = (px * ez - pz * ex) / c; if (t < 0) before++; else T.push(t);
  }
  if (before & 1 || !T.length) return Infinity; T.sort((a, b) => a - b);
  for (let k = 0; k < T.length; k += 2) {
    const a = o.y + d.y * T[k], b = o.y + d.y * (T[k + 1] ?? T[k]); if (a >= y0 && a <= y1) return T[k];
    if (a > y1 && b < y1) return (y1 - o.y) / d.y; if (a < y0 && b > y0) return (y0 - o.y) / d.y;      // comes down on the top, or up from below
  }
  return Infinity;
}
/** Outlines for round and for square things. rot: turned like three.js rotation.y. */
export const ringOf = (x, z, r, n = 10) => Array.from({ length: n * 2 }, (_, k) => (k & 1 ? z + r * Math.sin((k >> 1) * 2 * Math.PI / n) : x + r * Math.cos((k >> 1) * 2 * Math.PI / n)));
export function boxOf(x, z, hw, hd, rot = 0) { const c = Math.cos(rot), s = Math.sin(rot), out = []; for (const [a, b] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) out.push(x + a * c + b * s, z - a * s + b * c); return out; }

/** The walls of a street: outlines with their heights and a box round each, so that most are passed over at once. */
export class Walls {
  constructor() { this.list = []; }
  add(poly, y0, y1) { let ax = 1e9, az = 1e9, bx = -1e9, bz = -1e9; for (let k = 0; k < poly.length; k += 2) { ax = Math.min(ax, poly[k]); bx = Math.max(bx, poly[k]); az = Math.min(az, poly[k + 1]); bz = Math.max(bz, poly[k + 1]); } this.list.push({ poly, y0, y1, ax, az, bx, bz }); }
  /** The nearest wall along the ray before `max`; Infinity when the way is clear. */
  hit(o, d, max) {
    const ex = o.x + d.x * max, ez = o.z + d.z * max, ax = Math.min(o.x, ex), bx = Math.max(o.x, ex), az = Math.min(o.z, ez), bz = Math.max(o.z, ez); let best = Infinity;
    for (const w of this.list) { if (w.bx < ax || w.ax > bx || w.bz < az || w.az > bz) continue; const t = rayPrism(o, d, w.poly, w.y0, w.y1); if (t < max && t < best) best = t; }
    return best;
  }
}
/** A room cut at the height y: the lines a level plane leaves in its meshes, sorted into squares. Counters, tables and seats are lower and leave none. */
export class Cut {
  constructor(y, cell = 2) { this.y = y; this.cell = cell; this.S = []; this.map = new Map(); }
  line(ax, az, bx, bz) {
    if (Math.abs(ax - bx) + Math.abs(az - bz) < 0.02) return; const n = this.S.length, c = this.cell; this.S.push(ax, az, bx, bz);
    for (let i = Math.floor(Math.min(ax, bx) / c); i <= Math.floor(Math.max(ax, bx) / c); i++) for (let j = Math.floor(Math.min(az, bz) / c); j <= Math.floor(Math.max(az, bz) / c); j++) { const k = i * 65536 + j, a = this.map.get(k); if (a) a.push(n); else this.map.set(k, [n]); }
  }
  /** pos: { count, getX(i), getY(i), getZ(i) }; index: the same with one number, or null; m: 16 numbers that take the mesh into the room. */
  mesh(pos, index, m) {
    const n = pos.count, Y = new Float32Array(n), cut = this.y; let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { const y = Y[i] = m[1] * pos.getX(i) + m[5] * pos.getY(i) + m[9] * pos.getZ(i) + m[13]; if (y < lo) lo = y; if (y > hi) hi = y; }
    if (lo >= cut || hi < cut) return; const E = [0, 0, 0, 0]; let e = 0;
    const cross = (a, b) => {
      const k = (cut - Y[a]) / (Y[b] - Y[a]), x = pos.getX(a) + (pos.getX(b) - pos.getX(a)) * k, y = pos.getY(a) + (pos.getY(b) - pos.getY(a)) * k, z = pos.getZ(a) + (pos.getZ(b) - pos.getZ(a)) * k;
      E[e++] = m[0] * x + m[4] * y + m[8] * z + m[12]; E[e++] = m[2] * x + m[6] * y + m[10] * z + m[14];
    };
    for (let i = 0, N = index ? index.count : n; i + 2 < N; i += 3) {
      const a = index ? index.getX(i) : i, b = index ? index.getX(i + 1) : i + 1, c = index ? index.getX(i + 2) : i + 2, A = Y[a] >= cut, B = Y[b] >= cut, C = Y[c] >= cut; if (A === B && B === C) continue;
      e = 0; if (A !== B) cross(a, b); if (B !== C) cross(b, c); if (A !== C) cross(c, a); this.line(E[0], E[1], E[2], E[3]);
    }
  }
  hit(o, d, max) {
    const c = this.cell, ex = o.x + d.x * max, ez = o.z + d.z * max, S = this.S, seen = new Set(); let best = Infinity;
    for (let i = Math.floor(Math.min(o.x, ex) / c); i <= Math.floor(Math.max(o.x, ex) / c); i++) for (let j = Math.floor(Math.min(o.z, ez) / c); j <= Math.floor(Math.max(o.z, ez) / c); j++) for (const n of this.map.get(i * 65536 + j) || []) {
      if (seen.has(n)) continue; seen.add(n); const px = S[n] - o.x, pz = S[n + 1] - o.z, lx = S[n + 2] - S[n], lz = S[n + 3] - S[n + 1], q = d.x * lz - d.z * lx; if (Math.abs(q) < 1e-9) continue;
      const u = (px * d.z - pz * d.x) / q, t = (px * lz - pz * lx) / q; if (u >= -0.001 && u <= 1.001 && t > 0.01 && t < best && t < max) best = t;
    }
    return best;
  }
}
/** The nearest person along the ray, unless a wall comes first. people: [{ x, y, z, h }]; walls: things with hit(o, d, max). */
export function nearest(o, d, people, walls = [], reach = REACH) {
  let who = null, at = reach; for (const p of people) { const t = rayCapsule(o, d, p.x, p.y, p.z, p.h); if (t < at) { at = t; who = p; } }
  if (!who) return null; for (const w of walls) if (w && w.hit(o, d, at) < at - 0.02) return null;
  return who;
}
/** What has to go into the stick (x: right, z: forward) so that a player looking towards yaw walks in the direction (ux, uz) of the world. */
export const steer = (yaw, ux, uz) => ({ x: uz * Math.sin(yaw) - ux * Math.cos(yaw), z: ux * Math.sin(yaw) + uz * Math.cos(yaw) });

// ================================================================ the game
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const WAIT = { turn: 0.4, twice: 1.2, come: 4.5, hurry: 2.2, again: 25, rest: 40 };      // seconds, see below
const ROOM = { saw: 'air', stub: 'air', aircraft: 'aircraft', arrivals: 'arrivals', mall: 'mall', hotel: 'hotel', cafe: 'cafe', cafe_px: 'cafe', depot: 'depot' };
const STAFF = ['agent', 'officer', 'security', 'barista', 'crew', 'staff', 'worker'];
const DESK = /^(ticket_desk|checkin|info|passport_out|security|gate|cafe|dutyfree|kiosk_food|crew|reception|counter|foodcourt|shop_\w+)$/;
const HINT = 'Konuşmak için insanlara dokun.', HINT_KEY = 'ts3d.touchhint.v1', STOP = 1.9;      // the player stops this far from the person he walks up to
let env = null, E = null, G = null, T = null, clock = 0, vec = null, bound = false, lastMove = -9, words = [], back = [];
const fingers = new Fingers(), said = new Said(), met = new WeakMap(), nature = new WeakMap(), views = new WeakMap();
const guard = fn => { try { return fn(); } catch (e) { console.warn('dokun:', e); return undefined; } };

// ---------------------------------------------------------------- people: one handle for each of the systems that move them
const FULL = { lower: 1, torso: 1, head: 1, armL: 1, armR: 1, handL: 1, handR: 1 }, LEGS = { lower: 1, torso: 1, head: 1, armL: 0, armR: 0, handL: 0, handR: 0 };
class Body {
  /** ref: the object its system keeps; p: the drawn person (js/gfx/people.js or js/gfx/human/street.js); root: the Object3D that system moves. */
  constructor(ref, p, root) { this.ref = ref; this.p = p; this.root = root; this.spin = null; this.held = false; this.quiet = 0; this.till = 0; }
  get human() { return this.p?.h || null; }                  // a real skeleton (js/gfx/human/index.js), or null for the simple people
  get pose() { return 'stand'; }
  get sits() { return this.pose === 'sit'; }
  /** Reads where he is now. False when he cannot be touched: gone, not loaded yet, not drawn. */
  put() {
    const H = this.human; if (H && !H.loaded) return false; const q = H ? H.at : null, e = this.root.matrixWorld.elements;
    this.x = q ? q.x : e[12]; this.y = q ? q.y : e[13]; this.z = q ? q.z : e[14]; this.tall = (H ? H.height : this.p?.height) || 1.72;
    this.h = this.sits ? BODY.sit : this.tall < 1.5 ? this.tall + 0.1 : BODY.h; return this.drawn && Number.isFinite(this.x);
  }
  get drawn() { return this.root.visible !== false; }
  /** Metres from the player's eye, level. The camera is asked, not E.player: a cabin in flight has its own frame. */
  dist() { const e = E.camera.matrixWorld.elements; return Math.hypot(this.x - e[12], this.z - e[14]); }
  /** For the bubble: a point above the hair, and the height of the eyes. */
  head() {
    const H = this.human; if (H?.loaded) { const v = H.eyeWorld(vec); return { x: v.x, y: v.y + 0.3, z: v.z, eye: v.y }; }
    const eye = this.y + (this.pose === 'ride' ? 1.62 : this.sits ? 0.45 + this.tall * 0.41 : this.tall - 0.12); return { x: this.x, y: eye + 0.3, z: this.z, eye };
  }
  get yaw() { return this.root.rotation.y; } set yaw(v) { this.root.rotation.y = v; }
  get turns() { return !this.sits; }
  get home() { return null; }                                // where he looks when nobody talks to him; null: his way tells him
  stay() {}                                                  // every frame while he is held
  go() {}
  /** Stops for the player, or goes on. */
  hold(on) {
    if (this.held === on) return; this.held = on; if (on) return void this.stay(); const H = this.human; this.hush();
    if (H?.loaded) { if (this.spin) H.stop('donus', 0.3); H.setLook(null); H.setMood(null); } this.spin = null; this.go(); if (this.home !== null && this.turns) back.push({ b: this, t: 0 });
  }
  /** Turns on the spot. Somebody with a skeleton steps round with his own clip, the simple people ease round. True when he looks there. */
  face(to, dt) {
    if (!this.turns) return true; const H = this.human;
    if (this.spin) {
      const s = this.spin; s.t += dt * s.rate; const q = s.c.motion.rot.evaluate(Math.min(s.t, s.c.dur)); this.yaw = s.y0 + 2 * Math.atan2(q[1], q[3]) * s.k; if (s.t < s.c.dur * 0.94) return false; this.spin = null;
    }
    const a = wrap(to - this.yaw); if (Math.abs(a) < 0.03) return true;
    if (H?.loaded && Math.abs(a) > 0.8 && this.still) {
      const far = Math.abs(a) > 2.2, n = far ? 'turn_back' : a > 0 ? 'turn_left' : 'turn_right', c = H.clip(n), own = (c?.meta?.yaw || 0) * Math.PI / 180;
      if (c?.motion?.rot && own) { const rate = far ? 1.3 : 1.45; H.play(n, { slot: 'donus', loop: false, speed: rate, fade: 0.2, out: 0.3, mask: this.p?.item ? LEGS : FULL }); this.spin = { c, t: 0, y0: this.yaw, k: (far && a * own < 0 ? a + Math.sign(own) * Math.PI * 2 : a) / own, rate }; return false; }
    }
    const s = clamp(a * Math.min(1, dt * 5), -2.8 * dt, 2.8 * dt); this.yaw += s; return Math.abs(a - s) < 0.3;
  }
  get still() { return true; }                               // he has come to a halt, a turning clip may begin
  /** Moves his mouth and hands for `sec` seconds. */
  speak(text, sec) {
    const H = this.human; this.till = clock + sec * 0.8; this.quiet = 0;
    if (H) { if (!H.loaded) return; H.setMood({ smile: 0.4 }); H.speak(text); if (!this.p?.item && !H.held?.right && !H.held?.left) H.gesture(); } else if (!this.sits && this.pose !== 'ride') this.p?.setAnim?.('talk');
  }
  hush() { const H = this.human; if (H?.loaded) H.stop('talk', 0.5); else if (this.p?.anim === 'talk' && this.rest !== 'talk') this.p.setAnim(this.rest); this.till = 0; }
  get rest() { return 'idle'; }                              // the animation of the simple person when he is silent
  /** Every frame while he is held: he stays, looks at the player and falls silent when his sentence is over. */
  keep(dt) {
    this.stay(); const H = this.human; if (H?.loaded) { if (this.p && 'eye' in this.p) { this.p.eye = 0; this.p.next = Math.max(this.p.next || 0, 2); } H.setLook(E.camera); }
    if (this.till && (H ? !H.talking && (this.quiet += dt) > 0.4 : clock > this.till)) this.hush();
  }
}
/** Walking the streets (js/world/city_people.js). */
class Walker extends Body {
  constructor(m) { super(m, m.p, m.obj); }
  get pose() { return this.held || this.ref.wait > 0.6 ? 'stand' : 'walk'; }
  get drawn() { return this.ref.live && this.ref.obj.visible; }
  get yaw() { return this.ref.rot; } set yaw(v) { this.ref.rot = v; }
  get still() { return this.ref.anim !== 'walk'; }
  stay() { const m = this.ref; if (m.state !== 'talk') { this.was = m.state; m.state = 'talk'; } m.wait = 1; }
  go() { const m = this.ref; if (m.state === 'talk') { m.state = this.was || 'walk'; m.wait = 0.2; } }
}
/** On a bench, in front of a shop, photographing (js/world/city_people.js). */
class Idler extends Body {
  constructor(m) { super(m, m.p, m.obj); }
  get pose() { return /^sit/.test(this.ref.anim || '') ? 'sit' : 'stand'; }
  get drawn() { return this.ref.live && this.ref.obj.visible; }
  get home() { return this.ref.rot; }
  get rest() { return this.ref.anim || 'idle'; }
}
/** On a bicycle: answers in passing. */
class Rider extends Body {
  constructor(m) { super(m, m.p, m.obj); }
  get pose() { return 'ride'; }
  get drawn() { return this.ref.live && this.ref.obj.visible && !!this.ref.obj.parent; }
  put() { const m = this.ref; if (!m.live) return false; this.x = m.x; this.z = m.z; this.y = m.obj.position.y; this.tall = this.p?.height || 1.72; this.h = 1.9; return this.drawn; }
  hold() {} speak(text) { const H = this.human; if (H?.loaded) H.speak(text); }
}
/** The people of a room (js/game/npcs.js): on a path, at a post, on a seat. */
class Roomer extends Body {
  constructor(n) { super(n, n.p, n.p.obj); }
  get pose() { return this.ref.path ? (this.held ? 'stand' : 'walk') : /^sit/.test(this.ref.anim || '') ? 'sit' : 'stand'; }
  get drawn() { return this.root.visible && !!E.crowd?.list.includes(this.ref); }
  get yaw() { return this.ref.path ? this.ref.rot : this.root.rotation.y; } set yaw(v) { if (this.ref.path) this.ref.rot = v; else this.root.rotation.y = v; }
  get home() { return this.ref.path ? null : this.ref.rot; }
  get rest() { return this.ref.anim || 'idle'; }
  stay() { if (this.ref.path) this.ref.wait = Math.max(this.ref.wait, 1); }
  go() { if (this.ref.path) this.ref.wait = 0.2; }
}
/** People with a life of their own (js/game/actors.js, the barista of js/world/cafe_px_people.js). They stop and turn by themselves. */
class Resident extends Body {
  constructor(a) { super(a, null, a.human.obj); }
  get human() { return this.ref.human; }
  get pose() { return this.human.seated ? 'sit' : (this.ref.v || 0) > 0.05 || this.ref.d?.routine === 'passer' ? 'walk' : 'stand'; }
  get drawn() { return !this.ref.hidden && this.human.obj.visible; }
  get turns() { return false; }
  stay() { const a = this.ref; if (!a.held && !a.busy) guard(() => a.hold?.(true)); for (const p of env.crewFor?.(E.world)?.pairs || []) if (p.a === a || p.b === a) p.t = Math.max(p.t, 1.5); }
  go() { const a = this.ref, H = this.human; if (a.held) guard(() => a.hold?.(false)); if (a.gaze) H.setLook(a.gaze); if (a.d?.act === 'call' && H.held?.right) H.play('phone_talk', { slot: 'act', loop: true, fade: 0.5 }); }
}
/** Guests at the tables of the café: only their eyes and mouths take part. */
class Guest extends Body {
  constructor(h) { super(h, null, h.obj); this.look0 = h.look?.target || null; }
  get human() { return this.ref; } get pose() { return this.ref.seated ? 'sit' : 'stand'; } get turns() { return false; }
  go() { this.ref.setLook(this.look0); }
}

/** Everybody in the scene who is near enough to be touched. */
function people(reach = REACH + 1.5) {
  const w = E.world, p = E.camera.matrixWorld.elements, px = p[12], pz = p[14], out = [], near = (x, z) => Math.abs(x - px) < reach && Math.abs(z - pz) < reach, add = b => { if (guard(() => b.put()) && near(b.x, b.z)) out.push(b); };
  const all = new Set([...(Array.isArray(w.actors) ? w.actors : []), ...(env.crewFor?.(w)?.list || [])]); for (const a of all) if (a.human?.obj) add(new Resident(a));
  const F = w.folk; if (F) for (const [list, K] of [[F.walkers, Walker], [F.idlers, Idler], [F.cyclists, Rider]]) for (const m of list || []) if (m.live && near(m.x, m.z)) add(new K(m));
  for (const n of E.crowd?.list || []) add(new Roomer(n));
  for (const h of w.guests || []) if (h?.obj && !all.has(h)) add(new Guest(h));
  return out;
}

// ---------------------------------------------------------------- walls and streets of the scene
const seeThrough = m => !m || m.visible === false || m.transparent || m.opacity < 1 || m.transmission > 0 || m.alphaTest > 0;
const isPerson = o => o.isSkinnedMesh || o.name === 'person' || o.name === 'sokakta' || o.name === 'kisiler' || !!o.userData?.human;
/** The room cut at the height y, in the frame of its own group (the cabin of the aircraft moves). */
function cutRoom(w, y) {
  const cut = new Cut(y), inv = w.group.matrixWorld.clone().invert(), m = inv.clone(), im = inv.clone();
  const walk = o => {
    if (isPerson(o)) return;
    if (o.isMesh && o.geometry?.attributes?.position && ![].concat(o.material).every(seeThrough)) {
      m.multiplyMatrices(inv, o.matrixWorld);
      if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, im); im.premultiply(m); cut.mesh(o.geometry.attributes.position, o.geometry.index, im.elements); }
      else cut.mesh(o.geometry.attributes.position, o.geometry.index, m.elements);
    }
    for (const c of o.children) walk(c);
  };
  walk(w.group); return cut;
}
function streetWalls(w) {
  const W = new Walls(), Q = 0.1;
  for (const b of w.data?.b || []) {      // houses: [height, type, .., .., base, ...., then x, z, .. per corner] in decimetres (tools/build_district.py); type 5 is a houseboat
    const base = b[4] * Q, top = b[0] * Q, poly = []; if (b[1] === 5 || base > 2.2 || top - base < 2) continue;
    for (let k = 9; k + 2 < b.length; k += 3) poly.push(b[k] * Q, b[k + 1] * Q); if (poly.length > 5) W.add(poly, base < 0.6 ? -9 : base, top);
  }
  const place = (o, x, z) => { const e = o.matrixWorld.elements; return [e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14]]; };
  for (const o of w.group.children) {     // hand-made monuments say which ground they stand on
    const u = o.userData || {}; for (const s of u.solids || []) { const [x, z] = place(o, s.x, s.z); W.add(ringOf(x, z, s.r), -9, 60); }
    for (const s of u.boxes || []) { const [x, z] = place(o, s.x, s.z); W.add(boxOf(x, z, s.w / 2, s.d / 2, (o.rotation.y || 0) + (s.rot || 0)), -9, 60); }
  }
  const X = w.extra, S = X?.street?.place; if (X?.arc?.obj) for (const p of X.arc.solids || []) W.add(p.flatMap(([x, z]) => place(X.arc.obj, x, z)), -9, 60);
  for (const c of S?.columns || []) W.add(ringOf(c.x, c.z, 0.7), -9, 4); for (const k of S?.kiosks || []) W.add(boxOf(k.x, k.z, 1.4, 0.9, k.rot || 0), -9, 2.7);
  return W;
}
/** Vehicles near by, where they stand at this moment. Nobody is hidden by a car that one looks over; a van, a bus or a tram hides. */
function vehicles(w, x, z) {
  const W = new Walls(), t = w.traffic, spec = t?.set?.specs || [], P = t?.parked, S = t?.sim, near = (a, b) => Math.abs(a - x) < 18 && Math.abs(b - z) < 18;
  const add = (cx, cz, dx, dz, hl, hw, kind) => { const tall = spec[kind]?.hgt || 1.5, y = w.heightAt?.(cx, cz) ?? 0; W.add(boxOf(cx, cz, hw, hl, Math.atan2(dx, dz)), y - 1, y + (tall > 1.8 ? tall : 0.9)); };
  if (P?.hxz) for (let i = 0; i < P.n; i++) if (P.kind[i] < 7 && near(P.x[i], P.z[i])) add(P.x[i], P.z[i], P.hxz[i * 2], P.hxz[i * 2 + 1], P.half[i * 2], P.half[i * 2 + 1], P.kind[i]);
  if (S?.alive) for (let i = 0; i < S.alive.length; i++) if (S.alive[i] && near(S.px[i], S.pz[i])) add(S.px[i], S.pz[i], S.gx[i], S.gz[i], S.len[i] / 2, S.wid[i] / 2, S.kind[i]);
  for (const tr of w.life?.trams || []) for (const b of tr.boxes || []) if (b && near(b[0], b[1])) W.add(boxOf(b[0], b[1], 1.25, b[4], Math.atan2(b[2], b[3])), -9, 3.4);
  return W;
}
/** What hides people here: things with hit(o, d, max). The still part is worked out once per scene. */
function wallsOf(w) {
  let v = views.get(w); if (!v) views.set(w, v = {});
  if (w.kind === 'city') { v.street ||= guard(() => streetWalls(w)) || new Walls(); return [v.street, guard(() => vehicles(w, E.player.x, E.player.z))]; }
  const y = E.sceneId === 'aircraft' && (E.rig || E.player.eye < 1.4) ? 1.05 : 1.55, key = 'cut' + y;      // in the cabin a seated player does not see through the backs of the seats
  const cut = v[key] ||= guard(() => cutRoom(w, y)) || new Cut(y), M = w.group.matrixWorld.elements;
  return [{ hit(o, d, max) {       // into the frame of the room and back: the group only turns and moves
    const x = o.x - M[12], yy = o.y - M[13], z = o.z - M[14];
    return cut.hit({ x: x * M[0] + yy * M[1] + z * M[2], z: x * M[8] + yy * M[9] + z * M[10] }, { x: d.x * M[0] + d.y * M[1] + d.z * M[2], z: d.x * M[8] + d.y * M[9] + d.z * M[10] }, max);
  } }];
}
/** Is (x, z) on the part of a street where cars drive? */
function onRoad(w, x, z) {
  if (w.kind !== 'city') return false; if (guard(() => w.extra?.ground?.inRoad?.(x, z))) return true;
  let v = views.get(w); if (!v) views.set(w, v = {});
  if (!v.roads) { v.roads = []; for (const r of w.data?.roads || []) if (r[0] <= 3) for (let k = 4; k + 3 < r.length; k += 2) v.roads.push([r[k] * 0.1, r[k + 1] * 0.1, r[k + 2] * 0.1, r[k + 3] * 0.1, r[0] <= 2 ? r[1] * 0.05 - 0.3 : 1.6]); }
  for (const [ax, az, bx, bz, hw] of v.roads) {
    if (x < Math.min(ax, bx) - hw || x > Math.max(ax, bx) + hw || z < Math.min(az, bz) - hw || z > Math.max(az, bz) + hw) continue;
    const ex = bx - ax, ez = bz - az, k = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(x - ax - ex * k, z - az - ez * k) < hw) return true;
  }
  return false;
}

/** The nearest person under a point of the page (pixels) and the ray that found him; walls are not asked yet. */
function under(px, py, reach) {
  const cv = canvas().getBoundingClientRect(), cam = E.camera; cam.updateMatrixWorld();
  const { o, d } = rayAt(cam, (px - cv.left) / cv.width * 2 - 1, 1 - (py - cv.top) / cv.height * 2), b = nearest(o, d, people(reach + 1.5), [], reach); return b && { b, o, d, at: { x: b.x, y: b.y, z: b.z, h: b.h } };
}
/** The person at a point of the page, or null: nobody there, farther than `reach`, or behind a wall. before: what was under the finger when it came down; it counts when somebody has walked out from under it since. */
export function personAt(px, py, reach = REACH, before = null) {
  if (!E?.world || !E.ready) return null;
  for (const u of [under(px, py, reach), before]) if (u && nearest(u.o, u.d, [u.at], wallsOf(E.world), reach)) return u.b;
  return null;
}

// ---------------------------------------------------------------- what somebody is like, and what he has to say
/** A character for life: one of three in the street, by what he is doing and by chance. */
function natureOf(b) {
  let n = nature.get(b.ref); if (!n) nature.set(b.ref, n = { r: Math.random(), s: Math.random() });
  const S = b.p?._st?.S, role = b.ref.s?.role || (b.ref.role === 'barista' ? 'barista' : ''), a = b.ref.anim || '', it = b.p?.item?.kind || (b.p?._st?.propOn?.phone ? 'phone' : ''), key = b.ref.key || '', d = b.ref.d, acts = [];
  if (it === 'phone_ear' || d?.act === 'call') acts.push('call'); else if (it === 'phone' || d?.act === 'phone' || key === 'telefon') acts.push('phone');
  if (['film', 'queue', 'wave', 'look_up'].includes(a)) acts.push(a); if (role === 'queue') acts.push('queue'); if (key === 'gazete') acts.push('read'); if (key.startsWith('sohbet') || d?.with || (env.crewFor?.(E.world)?.pairs || []).some(p => p.a === b.ref)) acts.push('pair');
  if (d?.routine === 'guest' || (b.sits && /teras/i.test(b.p?.seat?.q?.id || ''))) acts.push('terrace'); if (/^pax_\d+[AF]$/.test(b.ref.s?.id || '')) acts.push('window');
  const staff = STAFF.includes(role), child = b.tall < 1.46, busy = acts.length > 0;
  const kind = staff ? 'gorevli' : child ? 'cocuk' : S?.senior ? 'yasli' : a === 'film' || a === 'look_up' ? 'gezgin' : b.pose === 'walk' && !busy && n.r < 0.22 ? 'acele' : n.r > 0.62 ? 'gezgin' : 'yerli';
  return { kind, role: staff ? role : '', acts, easy: child || (n.s < 0.3 && (kind === 'gezgin' || kind === 'yerli')), s: n.s };
}
function setting(b) {
  const w = E.world, street = w.kind === 'city', room = street ? null : ROOM[E.sceneId] || 'air', key = street ? w.city : room === 'arrivals' ? cityByAirport(G.s.trip?.code) : room === 'air' || room === 'aircraft' ? null : G.s.city, n = natureOf(b);
  let lang = room === 'air' || room === 'aircraft' ? 'tr' : CITY[key]?.lang || (street ? w.city === 'bru' ? 'fr' : 'en' : 'en'); if (key === 'bru' && n.s > 0.75) lang = 'nl';      // Brussels speaks both
  return { ...n, city: key, district: w.id, room, lang, hour: (G.s.min / 60) % 24, weather: street ? env.weather?.() || null : null, pose: b.pose, zone: guard(() => w.zoneAt?.(E.player.x, E.player.z)) };
}
const readTime = s => clamp(1.7 + s.length * 0.052, 3, 8);
function show(b, top, text, sec) { words = words.filter(w => { if (w.ref === b.ref || w.mine) { w.b.remove(); return false; } return true; }); words.push({ ref: b.ref, b: new Bubble({ head: () => (guard(() => b.put()) && b.dist() < 13 ? b.head() : null), top, text, sec }) }); }

// ---------------------------------------------------------------- the talk: come (the player walks up) -> turn -> say -> (second tap) say, bye
/** Somebody was touched. quick: the stick is held, so the player neither walks nor turns by himself. */
function touch(b, quick) {
  if (T && T.b.ref === b.ref) return again(); if (T) leave();
  const now = clock, M = met.get(b.ref), c = setting(b), full = b instanceof Resident && scriptFor(b.ref); seenHint(); env.sfx?.('tap');
  if (full) return b.ref.role === 'barista' && b.ref.busy ? show(b, '', pickWord('busy', said), 2.6) : begin(b, c, quick, b.ref);
  if (b.pose === 'ride') { const t = pickWord('ride', said); show(b, '', t, 2.4); return b.speak(t); }
  if (M?.bye > now) { if (now > (M.next || 0)) { M.next = now + 3; const g = farewell(c.lang, c.hour); show(b, both(g), '', 1.8); } return; }      // has said goodbye a moment ago
  if (b.pose === 'walk' && onRoad(E.world, b.x, b.z)) { const t = pickWord('road', said); show(b, '', t, 3); if (b.human?.loaded) b.human.speak(t); return; }
  if (M?.late > now) { const t = pickWord('late', said); M.bye = now + WAIT.again; show(b, '', t, 2.6); if (b.human?.loaded) b.human.speak(t); return; }
  begin(b, c, quick, null);
}
function begin(b, c, quick, actor) {
  const d = b.dist(), desk = !actor && c.kind === 'gorevli' ? deskOf(b) : null, M = met.get(b.ref), hurry = !actor && c.kind === 'acele', p = E.player;
  T = { b, c, actor, desk, phase: 'turn', t: 0, n: M && M.again > clock ? M.n : 0, look: quick || E.rig ? 0 : 1.1, text: '', sec: 0, sent: 0, quick, auto: null, from: { x: p.x, z: p.z } };
  if (desk && E.near?.poi === desk) { T = null; return env.act?.(); }      // the button of this very desk is on the screen: the same thing happens
  b.hold(true); if (E.auto) { T.auto = E.auto; E.auto = null; }
  if (desk || (d > NEAR && !hurry)) {
    if (d > NEAR) words.push({ mine: true, b: new MyWords(both(hello(c.lang, c.hour))) }); T.phase = 'come'; T.way = quick || E.rig || p.seat ? null : plan(desk || b, desk ? 0.3 : STOP);
  }
}
/** The desk in front of a clerk: its point of interest, or null. */
function deskOf(b) { let best = null, bd = 3.4; for (const q of E.world.pois || []) if (DESK.test(q.t) && q.t !== 'talk') { const d = Math.hypot(q.x - b.x, q.z - b.z); if (d < bd && guard(() => E.handlers[q.t]?.label(q))) { bd = d; best = q; } } return best; }

/** How far the player can walk straight towards `to` without leaving the free ground or stepping into the traffic. */
function plan(to, stop) {
  const p = E.player, dx = to.x - p.x, dz = to.z - p.z, d = Math.hypot(dx, dz), ux = dx / d, uz = dz / d, road = onRoad(E.world, p.x, p.z); let s = 0, was = road;
  for (let q = 0.3; q <= d - stop + 0.01; q += 0.3) { const x = p.x + ux * q, z = p.z + uz * q, r = onRoad(E.world, x, z); if ((r && !was) || !env.free(x, z, 0.3)) break; was = r; s = q; }
  return s > 0.5 ? { to, stop, left: s, stuck: 0, x: p.x, z: p.z } : null;
}
/** One frame of walking up. The stick is written like a finger would; false when the player is there or cannot get closer. */
function walk(dt) {
  const w = T.way, p = E.player, dx = w.to.x - p.x, dz = w.to.z - p.z, d = Math.hypot(dx, dz), moved = Math.hypot(p.x - w.x, p.z - w.z); w.left -= moved; w.stuck = moved < 0.2 * dt ? w.stuck + dt : 0; w.x = p.x; w.z = p.z;
  if (d <= w.stop || w.left <= 0.02 || w.stuck > 0.6) return false; const k = clamp((d - w.stop) * 1.4 + 0.25, 0.3, 0.9), s = steer(p.yaw, dx / d, dz / d); E.input.mx = s.x * k; E.input.mz = s.z * k; E.input.run = false; T.walks = true; return true;
}
function halt() { if (T?.walks) { T.walks = false; E.input.mx = E.input.mz = 0; } if (T) T.way = null; }

/** The view turns to the face, softly; it is given back at once when the player looks around himself. */
function aim(dt) {
  if (T.look <= 0) return; const p = E.player, h = T.b.head(), e = E.camera.position;
  if (T.put && (Math.abs(wrap(p.yaw - T.put[0])) > 1e-4 || Math.abs(p.pitch - T.put[1]) > 1e-4)) { T.look = 0; return; }
  if (T.phase !== 'come') T.look -= dt; const d = Math.max(0.6, Math.hypot(h.x - e.x, h.z - e.z)), k = 1 - Math.exp(-dt * 5.5);
  p.yaw += wrap(Math.atan2(h.x - e.x, h.z - e.z) - p.yaw) * k; p.pitch += (clamp(Math.atan2(h.eye + 0.1 - e.y, d), -0.6, 0.6) - p.pitch) * k; T.put = [p.yaw, p.pitch];
}
function answer() {
  const { b, c } = T, first = T.n === 0; halt();
  if (T.actor) {                                              // one of the three with a conversation of their own
    const a = T.actor, d = b.dist(); if (d < NEAR + 0.6 && !a.busy) { T = null; env.cancelAuto?.('manual'); b.held = false; env.startTalk(a); return; }
    T.phase = 'say'; T.t = 0; T.sent = clock; T.sec = T.holds = 3.4; show(b, both(hello(c.lang, c.hour)), 'Yanıma gelin, rahat rahat konuşalım!', T.sec); return;
  }
  if (T.desk && E.near?.poi === T.desk) { leave(); return env.act?.(); }
  const line = pickLine({ ...c, first }, said), lead = !first && isTip(c.city, line) && Math.random() < 0.6 ? pickWord('lead', said) + ' ' : ''; T.text = lead + line; T.n++; T.phase = 'say'; T.t = 0; T.sent = clock; T.sec = readTime(T.text);
  show(b, first ? both(hello(c.lang, c.hour, c.easy)) : '', T.text, T.sec); b.speak(line, T.sec); T.holds = c.kind === 'acele' ? Math.min(WAIT.hurry, T.sec) : T.sec;
  met.set(b.ref, { n: T.n, again: clock + T.sec + WAIT.again, late: c.kind === 'acele' ? clock + WAIT.again : 0 });
}
/** The same person was touched once more. */
function again() {
  if (T.phase !== 'say' || clock - T.sent < WAIT.twice) return; env.sfx?.('tap'); if (T.actor) return answer();
  if (T.c.kind === 'acele') { const t = pickWord('late', said), b = T.b; met.set(b.ref, { n: 2, bye: clock + WAIT.again }); show(b, '', t, 2.6); if (b.human?.loaded) b.human.speak(t); return leave(); }
  if (T.n === 1) answer(); else bye();
}
function bye() {
  const { b, c } = T, g = farewell(c.lang, c.hour); show(b, both(g), c.kind === 'cocuk' ? pickWord('child', said) : '', 2.4); if (b.human?.loaded) { b.human.speak(g.own); b.human.play('nod', { slot: 'bye', loop: false }); }
  met.set(b.ref, { n: 2, bye: clock + WAIT.rest }); leave();
}
/** Lets the person go on. The bubble stays until it has been read. */
function leave() {
  const t = T; if (!t) return; halt(); T = null; t.b.hold(false);
  if (t.auto && !E.auto) { const p = E.player; if (Math.hypot(p.x - t.from.x, p.z - t.from.z) < 0.5) E.auto = t.auto; else if (!t.used) env.autoWalkTo?.(t.auto.target); }      // the walk to a place on the map goes on
}

/** Every frame while the game runs (E.hooks.tick). */
function tick(dt) {
  if (!bound) bind(); clock += dt; if (E.player.moving) lastMove = clock;
  back = back.filter(o => { const b = o.b; o.t += dt; if (b.held || o.t > 5 || !guard(() => b.put())) return false; return !b.face(b.home, dt) || Math.abs(wrap(b.home - b.yaw)) > 0.03; });
  hinting(dt); if (!T) return;
  const b = T.b, x = b.x, z = b.z; if (!guard(() => b.put()) || Math.hypot(b.x - x, b.z - z) > 4 || env.talking?.() || env.camera?.()) return leave();
  T.t += dt; const held = !!E.input.mx || !!E.input.mz; if (held && !T.walks) T.used = true;
  if (b.held) { b.keep(dt); if (b.turns) { const e = b.root.parent?.matrixWorld?.elements, c = E.camera.matrixWorld.elements, own = Math.atan2(c[12] - b.x, c[14] - b.z) - (e ? Math.atan2(e[8], e[10]) : 0), home = b.home; b.face(T.c.kind === 'gorevli' && home !== null ? home + clamp(wrap(own - home), -1.1, 1.1) : own, dt); } }
  aim(dt); if (!T) return;
  if (T.phase === 'come') { if (T.way && !walk(dt)) halt(); if ((!T.way && T.t > 0.9) || T.t > WAIT.come + (T.way ? 1.5 : 0)) answer(); }
  else if (T.phase === 'turn') { if (T.t > WAIT.turn && !(T.actor?.busy && T.t < 5)) answer(); }
  else if (b.held && T.t > T.holds) b.hold(false);                                  // in a hurry: walks on while his words are still to be read
  if (T?.phase === 'say') { if (T.t > T.sec + 0.2 && T.n >= 2) bye(); else if (T.t > T.sec + 0.4 || (b.held && b.dist() > 11)) leave(); }
}
/** Every frame, also behind a sheet: the bubbles stand on their people or are hidden. */
function draw(dt) {
  if (E.modal && T?.walks) halt(); if (!words.length) return; E.camera.updateMatrixWorld();
  const live = !E.modal && G.started && !env.camera?.() && !document.getElementById('hud')?.classList.contains('pk-on'); words = words.filter(w => w.b.update(dt, E.camera, live));
}

// ---------------------------------------------------------------- fingers
const canvas = () => env.canvas || (env.canvas = document.getElementById('game'));
/** Bound with the first frame, so after the engine: its own handler has then already said whether this finger is the one on the stick. */
function bind() {
  bound = true; const cv = canvas(), J = env.inputState, spot = (e, caught) => { const r = cv.getBoundingClientRect(); return caught ? [r.left + r.width / 2, r.top + r.height / 2] : [e.clientX, e.clientY]; }, able = () => !E.modal && G.started && E.ready && !env.talking?.() && !env.camera?.();
  cv.addEventListener('pointerdown', e => {
    if (!able() || (e.pointerType === 'mouse' && e.button !== 0)) return; const mouse = e.pointerType === 'mouse', stick = !mouse && !!J.joy && J.joy.x === e.clientX && J.joy.y === e.clientY;
    if (stick && T?.walks) halt(); if (stick && T) T.look = 0;
    fingers.down(e.pointerId, e.clientX, e.clientY, e.timeStamp, { mouse, stick, caught: mouse && document.pointerLockElement === cv, still: clock - lastMove > 0.4, before: guard(() => under(...spot(e, mouse && document.pointerLockElement === cv), REACH)) });
  });
  cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') fingers.move(e.pointerId, 0, 0, e.movementX, e.movementY); else fingers.move(e.pointerId, e.clientX, e.clientY); });
  cv.addEventListener('pointercancel', e => fingers.drop(e.pointerId));
  cv.addEventListener('pointerup', e => {
    const f = fingers.up(e.pointerId, e.clientX, e.clientY, e.timeStamp); if (!f?.tap || !able()) return;
    // a finger in the corner of the stick steers; it only counts as a touch when it never moved the stick and the player was standing still
    if (f.stick && (f.far >= STICK_PX || !f.still)) return;
    const b = guard(() => personAt(...spot(e, f.caught), REACH, f.before)); if (b) guard(() => touch(b, !f.stick && !!J.joy));
  });
  addEventListener('keydown', e => { if (T?.walks && /^(w|a|s|d|Arrow\w+)$/i.test(e.key)) { halt(); T.look = 0; } });
}

// ---------------------------------------------------------------- the hint, once in a lifetime
let hintSeen = false, hintWait = 14, hintT = 0;
const quiet = () => { const e = document.getElementById('h-hint'); return !e || e.hidden; };
function seenHint() { if (hintT > 0) { hintT = 0; if (document.getElementById('h-hint')?.textContent === HINT) env.hint?.(''); } if (hintSeen) return; hintSeen = true; try { localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* shown again next time */ } }
function hinting(dt) {
  if (hintT > 0) { if ((hintT -= dt) <= 0 && document.getElementById('h-hint')?.textContent === HINT) env.hint?.(''); return; }
  if (hintSeen || (hintWait -= dt) > 0) return; hintWait = 1; if (T || E.rig || !quiet() || env.talking?.() || env.camera?.()) return;
  const cam = E.camera, seen = people(7).some(b => { const p = onScreen(cam, b.x, b.y + b.h * 0.7, b.z); return p.front && Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.6 && b.dist() < 7 && b.pose !== 'ride'; });
  if (seen) { env.hint?.(HINT); hintT = 6; hintSeen = true; try { localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* shown again next time */ } }
}

// ---------------------------------------------------------------- connection
/** What is running now, for tests. */
export const touchState = () => (T ? { phase: T.phase, kind: T.b.constructor.name, nature: T.c.kind, n: T.n, text: T.text, dist: +T.b.dist().toFixed(2), walks: !!T.walks, held: T.b.held, ref: T.b.ref } : null);
export const peopleHere = reach => people(reach);
export const wallsHere = () => wallsOf(E.world);
/** The scene has changed or a sheet of the title is up: everything is let go. */
export function endTouch() { if (T) { const t = T; halt(); T = null; guard(() => t.b.hold(false)); } for (const w of words) w.b.remove(); words = []; back = []; fingers.on.clear(); }
export function initTouchTalk(e) {
  env = e; E = e.E; G = e.G; vec = E.camera?.position?.clone?.() || null; try { hintSeen = localStorage.getItem(HINT_KEY) === '1'; } catch (err) { /* private window: shown each time */ }
  const { tick: t0, frame: f0, scene: s0 } = E.hooks;
  E.hooks.tick = dt => { t0?.(dt); vec ||= E.camera.position.clone(); guard(() => tick(dt)); };
  E.hooks.frame = dt => { f0?.(dt); guard(() => draw(dt)); };
  E.hooks.scene = w => { guard(endTouch); s0?.(w); };
}
