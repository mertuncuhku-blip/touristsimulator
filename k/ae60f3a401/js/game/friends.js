// Playing with a friend, the part in the world (brief 55, package W): who is where, the friend in front of the player, going to him, words and gestures.
//
//   initFriends({ engine: E, state: G })          hangs into the running game. Need not be called: goOnline() does it. Nothing is loaded or asked for before goOnline().
//   await friends.goOnline({ name, body, look, room, blocked })      blocked: lasting ids of people who are blocked from the first moment.  Throws when the modules do not load
//   friends.goOffline()                           takes the friend, his labels and everything else out of the game again
//
//   friends.online    'open' or 'lost' (comes back by itself)      friends.link    the link of js/net/link.js or null: state, reason, me, peers
//   friends.list()    [{ id, name, body, look, scene, place, where, dist, muted, state, act, mine, can, why }]      in order of arrival, blocked ones are not in it
//                     where: a Turkish line ("Paris · Louvre", "Café Passerose'da");  dist: metres, null when he is somewhere else
//                     state: 'here' (same street or same room) | 'near' (same district, one of us is inside a building) | 'away';   seen: he is drawn, and no house stands between us
//                     can: go(id) is possible;  why: if not, the reason in Turkish
//   friends.points()  [{ id, name, x, z, inside }]    the friends of my district for the city map; whoever is in a building stands at its door
//   friends.spot(id)  { x, y, z } where he is drawn, or null       friends.group   the Object3D that holds the people (photo.js: they carry userData.photo like the people of the street)
//   friends.go(id)    -> Promise(true when I stand in front of him)
//   friends.say(text) false: not sent (nothing readable, or faster than one line in 0.7 s)        friends.wave(kind)   a gesture of js/net/wire.js (EMOTES)
//   friends.mute(id, on)   friends.block(id, on)  id of the page or lasting id of the person;   friends.blocked()   the keys
//   friends.on(ev, fn) -> off
//        'state' (link)     'join' (item)     'left' ({ id, name })     'chat' ({ id, name, text, n, old, mine })     'emote' ({ id, name, kind })     'here' ({ id, name })  he has come to where I am
//   friends.tick(dt)  friends.scene(world)        called by the hooks of the engine; calling them once more does no harm
//
// People, traffic and weather are not shared. What others send has been cleaned by js/net/wire.js and is still not believed where the world is concerned: see friend_body.js.
import * as THREE from '../three.js';
import { E, place, free, reachable, rescan, standUp, storePos } from './engine.js';
import { G, advance, save, changed, absMin } from './state.js';
import { toast, fadeThrough } from '../ui/hud.js';
import { ask, closeAll } from '../ui/sheets.js';
import { enterCity, closeCamera, cameraOpen } from '../flows/city.js';
import { enterPlace, leavePlace } from '../flows/indoor.js';
import { travel } from '../flows/travel.js';
import { refundTicket } from '../flows/airport.js';
import { CITY, DISTRICT } from '../data/cities.js';
import { CAFE } from '../data/cafe_px.js';
import { IC } from '../ui/icons.js';
import { bindFriends, tripNow, tripNews, seesFriend, ghost, canJoin, joinGroup } from './group_trip.js';      // [uc:ucus] flying together, brief 56
import { setAmbience, sfx } from '../core/audio.js';
import { esc, fmtClock } from '../core/util.js';
import { allow } from '../net/wire.js';

const NEAREST = 3, SAY = 6000, GAP = 700, WAVE = 800, STEP = 100, TURN = 250, CLOCK = 5;       // people with the near model; ms; minutes
const now = () => performance.now(), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

let S = null, turn = 0, opener = null, hooked = false, session = null;     // S: everything that belongs to one visit; session: the tray of js/flows/cafe_px.js
const subs = {}, muted = new Set(), out = new Set(), wired = new WeakSet();       // muted, out: keys of people
const emit = (ev, ...a) => { for (const f of [...(subs[ev] || [])]) try { f(...a); } catch (e) { console.error('arkadaşlar:', ev, e); } };
const keyOf = p => p.by || p.id;
const isOut = r => out.has(r.key) || out.has(r.id), isMuted = r => muted.has(r.key) || muted.has(r.id);

// ---------------------------------------------------------------- where people are
/** Where I am, in the words of the wire: the street, and the building on it. null while a scene is being built. */
function here() {
  const w = E.world, i = G.s?.inside; if (!w || !E.ready || !G.started) return null;
  if (w.kind === 'interior' && i) return { scene: i.from.scene, place: String(i.poi) };
  return { scene: E.sceneId, place: w.kind === 'city' ? null : G.s.trip?.code || null };
}
const same = (d, h) => !!h && !!d && d.scene === h.scene && d.place === h.place && (seesFriend(d) ?? d.scene !== 'aircraft');      // [uc:ucus]
const cityOfScene = id => CITY[String(id || '').split('_')[0]] || null;
/** The street of this scene, if it stands (I am on it, or just inside one of its buildings). */
const street = id => (E.world?.kind === 'city' && E.sceneId === id ? E.world : E.outer?.id === id ? E.outer.world : null);
const doorOf = d => (d.place && street(d.scene)?.pois.find(p => p.id === d.place)) || null;
function whereOf(d) {
  if (!d?.scene) return 'Yolda'; if (d.scene === 'saw') return 'İstanbul · Sabiha Gökçen'; if (d.scene === 'aircraft') return 'Uçakta'; if (d.scene === 'arrivals') return 'Varış salonunda';
  const c = cityOfScene(d.scene), area = c ? `${c.name} · ${DISTRICT[d.scene] || c.name}` : 'Yolda'; if (!d.place) return area;
  if (/^px:cafe/.test(d.place)) return `${CAFE.name}'da`; const p = doorOf(d); return p ? `${area}, ${p.n} içinde` : `${area}, bir binanın içinde`;
}
/** Why I cannot go to him, or ''. */
function cannot(r) {
  const d = r.d; if (S?.link.state !== 'open') return 'Bağlantı koptu. Yeniden bağlanınca gidebilirsin.'; if (canJoin(r.id)) return '';      // [uc:ucus]
  if (!d?.scene) return `${r.name} şu an yolda. Varınca yanına gidebilirsin.`; if (d.scene === 'aircraft') return `${r.name} uçakta. İnince yanına gidebilirsin.`; if (d.scene === 'arrivals') return `${r.name} havalimanında. Şehre çıkınca yanına gidebilirsin.`;
  if (E.rig || G.s.trip) return 'Önce yolculuğunu bitir, sonra yanına gidebilirsin.';
  if (d.scene === 'saw') return E.sceneId !== 'saw' ? `${r.name} İstanbul'da, havalimanında. Avrupa'ya varınca yanına gidebilirsin.` : reachable(d.x, d.z) ? '' : `${r.name} pasaport kontrolünün öbür yanında.`;
  if (!cityOfScene(d.scene)) return 'Oraya gidilemiyor.'; const k = doorOf(d)?.t; if (d.place && k === 'depot') return 'Depoya yalnız çalışanlar girebilir.'; return '';
}

// ---------------------------------------------------------------- my own state
const phoneOpen = () => !!document.querySelector('#overlay-root .phone-wrap');
const writing = () => !!document.activeElement?.closest?.('.fr-line');
function mine() {
  const p = E.player, h = here(); if (!h) return null; let act = 'idle', item = null; const seat = p.seat?.id ?? null;
  if (cameraOpen()) { act = 'photo'; item = 'camera'; } else if (phoneOpen() || writing()) { act = 'phone'; item = 'phone'; }
  else if (seat) {
    act = 'sit'; if (E.sceneId === 'cafe_px') { const X = session?.(); if (!session) { session = () => null; import('../flows/cafe_px.js').then(m => { session = m.session; }).catch(() => {}); } else if (X?.atTray) { const L = X.items, f = X.busy && L.find(q => q.lift?.parent === E.world.group); if (f) act = f.kind === 'drink' ? 'drink' : 'eat'; item = (f || L.find(q => q.kind === 'drink') || L[0])?.id ?? null; } }
  } else if (!E.modal && p.moving) act = p.running ? 'run' : 'walk';
  return { ...h, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, y: null, yaw: p.yaw, act, seat, item, day: G.s.day, min: Math.floor(G.s.min), trip: null, ...(act === 'idle' && E.rig ? { act: 'sit' } : {}), ...tripNow() };      // [uc:ucus]
}
/** Sends what has changed: what I do at once, walking ten times a second, turning around four times, the clock now and then. */
function send(t) {
  const m = mine(); if (!m) return; const L = S.sent, wait = t - S.sentAt; let go = !L || tripNews(m.trip, L.trip, wait);
  if (L && !go) {
    const far = Math.hypot(m.x - L.x, m.z - L.z), a = Math.abs(wrap(m.yaw - L.yaw)); if (a > 0.02 && Math.abs(wrap(m.yaw - S.yaw)) > 0.002) S.yawAt = t; S.yaw = m.yaw;
    go = ['scene', 'place', 'act', 'seat', 'item'].some(k => m[k] !== L[k]) || (far > 0.015 && wait >= STEP) || (a > 0.1 && wait >= TURN) || (a > 0.02 && t - S.yawAt > 350 && wait >= TURN) || Math.abs((m.day - L.day) * 1440 + m.min - L.min) >= CLOCK;
  }
  if (go) { S.sent = m; S.sentAt = t; S.link.set(m); }
}

// ---------------------------------------------------------------- the others
function record(p) {
  let r = S.who.get(p.id); if (r) return r; const d = p.data;
  r = { id: p.id, key: keyOf(p), p, d, name: d.name, path: null, P: {}, body: null, words: [], waved: d.emote?.n ?? 0, wavedAt: -1e9, wait: 0, here: false, clear: true, look: 0, together: 0 }; S.who.set(p.id, r); newPath(r); return r;
}
function newPath(r) { r.path = new S.Path({ clear: (...a) => !same(r.d, S.at) || S.straight(...a) }); r.path.push(r.d, r.p.at || now()); }
function heard(p, before) {
  const r = record(p), d = p.data; r.d = d; r.name = d.name; r.key = keyOf(p);
  if (before && (before.scene !== d.scene || before.place !== d.place)) { dropBody(r, true); newPath(r); } else r.path.push(d, p.at || now());
  if (d.emote && d.emote.n > r.waved) { r.waved = d.emote.n; const t = now(); if (t - r.wavedAt > WAVE && !isOut(r)) { r.wavedAt = t; r.body?.gesture(d.emote.kind); emit('emote', { id: r.id, name: r.name, kind: d.emote.kind }); } }
}
function told(p, line) {
  const r = record(p); if (isOut(r)) return; if (!isMuted(r) && !line.old) { r.words = [...r.words, { t: line.text, until: now() + SAY }].slice(-2); r.body?.say(line.text); }
  if (!isMuted(r)) emit('chat', { id: r.id, name: r.name, text: line.text, n: line.n, old: !!line.old, mine: false });
}
function dropBody(r, softly = false) { const b = r.body; r.body = null; r.here = false; if (!b) return; if (softly && b.shown && b.w === E.world) { b.leave(); S.leaving.push(b); } else b.dispose(); }
const bodies = () => [...S.who.values()].map(r => r.body).filter(Boolean);

function item(r) {
  const d = r.d, h = S.at, is = same(d, h), why = cannot(r);
  return { id: r.id, name: r.name, body: d.body, look: d.look, scene: d.scene, place: d.place, where: whereOf(d), dist: is && !r.lost ? distOf(r) : null, muted: isMuted(r), state: is ? 'here' : h && d.scene === h.scene ? 'near' : 'away', seen: is && !!r.body?.shown && r.clear, act: d.act, mine: !!r.p.mine, can: !why, why };
}
const distOf = r => { const b = r.body?.shown ? r.body.pos : r.d; return Math.hypot(b.x - E.player.x, b.z - E.player.z); };

// ---------------------------------------------------------------- the world I am in
/** Friends stand in the way like everybody else; whoever keeps pushing gets through, so that nobody can lock me in. */
function wire(w) {
  if (!w || wired.has(w)) return; wired.add(w); const before = w.blocked;
  w.blocked = (x, z, fx, fz) => (before ? before.call(w, x, z, fx, fz) : false) || inTheWay(x, z, fx, fz);
  w.cleanup?.push(() => { if (S) for (const r of S.who.values()) if (r.body?.w === w) dropBody(r); });        // cups go before the models they are copies of
}
function inTheWay(x, z, fx, fz) {
  if (!S?.blocks || !S.blocks(bodies(), x, z, fx, fz)) return false; const t = now(); if (t - S.pushAt > 400) S.push = t; S.pushAt = t; return t - S.push < 900;
}
function scene(w) {
  if (!S || !w) return; if (S.world !== w) { for (const r of S.who.values()) { if (r.body && r.body.w !== w) dropBody(r); } for (const b of S.leaving) b.dispose(); S.leaving = []; S.world = w; (w.cabinRoot || E.scene).add(S.group); if (w.dynamic && !w.dynamic.includes(S.group)) w.dynamic.push(S.group); }
  S.at = here(); wire(w); if (S.goal) { const r = S.who.get(S.goal); if (r && same(r.d, S.at)) beside(r); }
}
/** Is there a house between me and him? Known from the walk mask alone: five closed metres in a row on land count as one (the pillars of the Arc too), hedges, kiosks and cars are thinner. */
function hidden(w, a, b) {
  if (!w.walkable || !w.heights?.dist) return false; const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz); if (L < 2) return false; let run = 0;
  for (let t = 1; t < L - 1; t += 1) { const x = a.x + dx * t / L, z = a.z + dz * t / L; if (!w.walkable(x, z) && w.heights.dist(x, z) <= 0) { if (++run >= 5) return true; } else run = 0; } return false;
}

/** [uc:ucus] The people in the aircraft are children of the cabin, which turns and climbs: for them the eye is where it is in the cabin, everything else is the camera's own. */
let cabinCam = null;
function inCabin(cam) {
  if (cabinCam?.of !== cam) { cabinCam = Object.create(cam); Object.defineProperty(cabinCam, 'position', { value: new THREE.Vector3() }); cabinCam.updateMatrixWorld = () => cam.updateMatrixWorld(); cabinCam.of = cam; }
  const w = E.world.cabinRoot; w.updateWorldMatrix(true, false); cabinCam.position.setFromMatrixPosition(cam.matrixWorld); w.worldToLocal(cabinCam.position); return cabinCam;
}
function tick() {
  if (!S?.link || S.time === E.time) return; S.time = E.time; const t = now(), dt = Math.min(0.5, Math.max(0.001, (t - S.last) / 1000)); S.last = t;
  S.at = here(); send(t); if (!S.at) { S.labels.frame(dt, E.camera, []); return; } const w = E.world, cabin = !!w.cabinRoot, cam = cabin ? inCabin(E.camera) : E.camera, me = cabin && E.rig ? E.rig.eye : E.player, L = [];
  if (S.world !== w) scene(w);
  for (const r of S.who.values()) {
    const d = r.d, on = same(d, S.at) && !isOut(r) && !ghost(r.id); if (on !== r.here) { r.here = on; if (on) emit('here', { id: r.id, name: r.name }); } if (!on) { if (r.body) dropBody(r, true); continue; }
    if (!r.body) r.body = new S.Body({ w, group: S.group, d, name: r.name, id: r.id });
    else if (r.body.body !== d.body || r.body.look !== d.look) { r.body.dispose(); r.body = new S.Body({ w, group: S.group, d, name: r.name, id: r.id }); }
    r.path.at(t, r.P); r.dist = Math.hypot(r.P.x - me.x, r.P.z - me.z); L.push(r);
  }
  L.sort((a, b) => a.dist - b.dist); const tags = [], live = E.ready && G.started;
  L.forEach((r, k) => {
    const b = r.body; b.frame(dt, r.P, r.d, { cam, near: k < NEAREST }); r.lost = b.out; r.words = r.words.filter(q => q.until > t);
    if (b.out || !live) return; if ((r.look -= dt) <= 0) { r.look = 0.3; r.clear = !hidden(w, me, r.P); }
    const h = b.head(b.v3 ||= new THREE.Vector3()); if (!b.shown) { h.set(r.P.x, S.ground(w, r.P.x, r.P.z) + 1.62, r.P.z); } const far = Math.hypot(h.x - me.x, h.z - me.z); if (cabin) { if (b.shown) b.h.eyeWorld(h); else h.applyMatrix4(w.cabinRoot.matrixWorld); } tags.push({ id: r.id, name: r.name, x: h.x, y: h.y, z: h.z, beside: far < 0.75 && !!r.d.seat && !!(E.rig || E.player.seat), dist: cabin && E.rig ? Math.min(far, 2.9) : far, seen: r.clear, words: r.words.map(q => q.t).join('\n') });
  });
  S.leaving = S.leaving.filter(b => { b.frame(dt, b.P || {}, b.d, { cam, near: false }); if (b.gone) b.dispose(); return !b.gone; });
  S.labels.frame(dt, E.camera, tags); sameSeat(L); stepAside(L, w, t); clocks(L, dt); if (E.modal) S.veiled = true; else { S.veiled = false; S.stood = { x: E.player.x, z: E.player.z }; }
}
/** [px:uclu] Two who come through the same door one after the other would stand inside each other and see nobody: whoever finds a friend on his place when he arrives goes one step aside. If both arrive at once, both do, to
 *  different sides (the same behind the passport control, where a black screen puts everybody on one spot); if they meet again, the one with the larger id goes on. As soon as I have walked myself it is over. */
function stepAside(L, w, t) {
  const p = E.player; if (!E.ready || E.modal || !G.started || E.rig || p.seat) return; let b = S.born; const first = b?.w !== w || (S.veiled && !!S.stood && Math.hypot(p.x - S.stood.x, p.z - S.stood.z) > 1.5); if (first) b = S.born = { w, x: p.x, z: p.z, t };
  if (t - b.t > 4000 || Math.hypot(p.x - b.x, p.z - b.z) > 0.05) return; const me = String(S.link.me?.id || ''), r = L.find(q => !q.d.seat && Math.hypot(q.d.x - p.x, q.d.z - p.z) < 0.55 && (first || String(q.id) < me)); if (!r) return;
  const side = String(r.id) < me ? 1 : -1, clear = (x, z) => free(x, z) && S.straight(p.x, p.z, x, z) && !L.some(q => Math.hypot(q.d.x - x, q.d.z - z) < 0.8);
  for (const d of [1.1, 0.85]) for (const a of [1.57, -1.57, 1, -1, 2.2, -2.2, 0, 3.1]) { const x = p.x + Math.sin(p.yaw + a * side) * d, z = p.z + Math.cos(p.yaw + a * side) * d; if (clear(x, z)) { place({ x, z, yaw: p.yaw, pitch: p.pitch }); b.x = p.x; b.z = p.z; return; } }
}
/** Everybody who walks by himself to the counter, the belt or the door of the aircraft gets a place of his own around it: the same places in the same order on all phones, mine by the number of my page. */
function ownPlace(t) {
  const h = here(), L = S?.link ? [...S.who.values()].filter(r => !isOut(r) && same(r.d, h)) : []; if (!L.length || t.t === 'seat_mine') return t; const me = String(S.link.me?.id || ''), i = [me, ...L.map(r => String(r.id))].sort().indexOf(me), far = Math.min(2, (t.r || 1.5) - 0.4);         // the walk ends up to 0.35 m before the point
  const at = standAt(t); if (!at) return t; let all = [at], face = 0, near = 9;
  for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; let d = 0.3; while (d < 1.6 && free(at.x + Math.sin(a) * d, at.z + Math.cos(a) * d, 0.02)) d += 0.1; if (d < near - 1e-6) { near = d; face = a; } }       // the counter: the closed side that is nearest. Side by side in front of it first, behind each other last
  for (const gap of [0.95, 0.75, 0.6]) {                                                                    // where there is little room, closer together
    if (all.length > L.length) break; all = [at];
    for (let d = gap; d <= 2; d += 0.2) for (const g of SIDEWAYS) { if (all.length > L.length) break; const a = face + g, x = at.x + Math.sin(a) * d, z = at.z + Math.cos(a) * d; if (Math.hypot(x - t.x, z - t.z) < far && free(x, z) && S.straight(at.x, at.z, x, z) && all.every(q => Math.hypot(q.x - x, q.z - z) >= gap - 0.01)) all.push({ x, z }); }
  }
  for (let k = 0; k < all.length; k++) { const q = all[(i + k) % all.length]; if (!L.some(r => !r.d.seat && Math.hypot(r.d.x - q.x, r.d.z - q.z) < 0.6)) return { ...t, x: q.x, z: q.z, look: Math.hypot(t.x - q.x, t.z - q.z) > 0.3 ? t : null }; } return t;
}
const SIDEWAYS = [90, 105, 75, 120, 60, 135, 150, 165, 180].flatMap(a => (a < 180 ? [a, -a] : [a])).map(a => a * Math.PI / 180);
const standAt = t => { if (free(t.x, t.z)) return { x: t.x, z: t.z }; for (const d of [0.25, 0.5, 0.75, 1]) for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6, x = t.x + Math.sin(a) * d, z = t.z + Math.cos(a) * d; if (free(x, z)) return { x, z }; } return null; };
/** Two people cannot sit on one chair. Both phones see it within a moment and decide alike: the one with the smaller id stays. */
function sameSeat(L) {
  const id = E.player.seat?.id, me = S.link.me?.id; if (!id || !me || E.modal) return; const r = L.find(q => q.d.seat === id && String(q.id) < String(me)); if (!r) return;
  standUp(); rescan(); toast(`${r.name} bu koltuğa oturdu.`, { icon: IC.chair });
}

// ---------------------------------------------------------------- one clock for both
/** Everybody has his own clock. Whoever stands beside a friend whose clock is ahead may take it over: only forwards, and only the clock. Friends who have flown in together are not asked: the taxi and the
 *  train take different times, and the first thing in front of the Arc should not be a question. */
function clocks(L, dt) {
  const bar = S.bar, free1 = !E.modal && !G.s.trip && E.sceneId !== 'saw' && !cameraOpen(), diff = r => { const d = ((r.d.min - Math.floor(G.s.min)) % 1440 + 1440) % 1440; return d > 10 && d <= 720 ? d : 0; };
  if (bar) { const r = S.who.get(bar.id), d = r && L.includes(r) && r.dist < 25 && diff(r); if (!d) closeBar(); else { bar.el.hidden = !free1; if (bar.d !== d) barText(bar, r, d); } return; }
  if (!free1) return; for (const r of L) { const d = r.dist < 12 && !S.asked.has(r.key) && diff(r); r.together = d ? r.together + dt : 0; if (r.together > 3) { S.asked.add(r.key); if (d <= 90 && G.s.group?.home && r.d.trip?.stage === 'city') { syncClock(r.id, r.name); return; } openBar(r, d); return; } }
}
function barText(b, r, d) { b.d = d; b.text.replaceChildren(...[r.name, fmtClock((G.s.min + d) % 1440), 'Sen', fmtClock(G.s.min)].map((t, i) => { const e = document.createElement(i % 2 ? 'span' : 'b'); e.dir = 'auto'; e.textContent = t; return e; })); }
function openBar(r, d) {
  const hud = document.getElementById('hud'); if (!hud) return; const el = document.createElement('section'); el.className = 'fl-clock'; el.setAttribute('role', 'status');
  el.innerHTML = `<i class="ic" aria-hidden="true">${IC.clock}</i><p aria-label="Saatleriniz farklı"></p><button class="go">Saatimi eşitle</button><button class="x" aria-label="Kapat"><i class="ic" aria-hidden="true">${IC.x}</i></button>`;
  S.bar = { id: r.id, el, text: el.querySelector('p') }; barText(S.bar, r, d); el.querySelector('.go').addEventListener('click', () => { sfx('ok'); syncClock(r.id); closeBar(); }); el.querySelector('.x').addEventListener('click', () => { sfx('tap'); closeBar(); }); hud.append(el);
}
function closeBar() { S?.bar?.el.remove(); if (S) S.bar = null; }
function syncClock(id, who) {
  const r = S?.who.get(id); if (!r) return false; const d = ((r.d.min - Math.floor(G.s.min)) % 1440 + 1440) % 1440; if (!d || d > 720) return false; const s = G.s;
  advance(d); if (s.room?.until) s.room.until += d; if (s.job) for (const k of ['due', 't0']) if (typeof s.job[k] === 'number') s.job[k] += d;         // hotel nights and deliveries lose nothing
  changed('clock'); rescan(); save(true); toast(who ? `Saatin ${who} ile aynı oldu: ${fmtClock(s.min)}.` : `Saatin ${fmtClock(s.min)} oldu.`, { icon: IC.clock, kind: 'good' }); return true;
}

// ---------------------------------------------------------------- going to him
/** A free place in front of him, on the same level and an arm's length from the friends who are with him; otherwise beside him, otherwise the nearest. */
function spotBy(r) {
  const w = E.world, d = r.d, y0 = S.ground(w, d.x, d.z), rest = [...S.who.values()].filter(q => q !== r && same(q.d, d) && !isOut(q)).map(q => q.d), TURN = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, 3.1]; let best = null, cost = 1e9;
  const at = (a, q) => ({ x: d.x + Math.sin(d.yaw + a) * q, z: d.z + Math.cos(d.yaw + a) * q }), level = (o, m) => free(o.x, o.z) && Math.abs(S.ground(w, o.x, o.z) - y0) <= m;
  for (const a of TURN) for (const q of [1.5, 1.8, 1.25, 2]) {
    const o = at(a, q); if (!level(o, 0.06) || !S.straight(o.x, o.z, d.x, d.z) || S.near(o.x, o.z, 0.6, []).length) continue;
    const gap = rest.reduce((m, f) => Math.min(m, Math.hypot(f.x - o.x, f.z - o.z)), 9), c = Math.abs(a) + Math.abs(q - 1.5) + Math.max(0, 1.1 - gap) * 4; if (gap > 0.5 && c < cost) { cost = c; best = o; }
  }
  if (!best) for (const a of TURN) for (const q of [1.5, 1.2, 2, 2.6]) { const o = at(a, q); if (!best && level(o, 0.4)) best = o; }
  best ||= at(0, 1.5); return { ...best, yaw: Math.atan2(d.x - best.x, d.z - best.z) };
}
/** Goes there and looks at him; a friend who is with him comes into the picture as well, as far as he himself stays well inside it. */
function beside(r) {
  place(spotBy(r)); const p = E.player, to = d => Math.atan2(d.x - p.x, d.z - p.z), yaw = to(r.d); let turn = 0, near = 4;
  for (const q of S.who.values()) { const a = wrap(to(q.d) - yaw), l = Math.hypot(q.d.x - p.x, q.d.z - p.z); if (q !== r && same(q.d, r.d) && !isOut(q) && l < near && Math.abs(a) < 1.2) { near = l; turn = Math.max(-0.2, Math.min(0.2, a / 2)); } }
  p.yaw = wrap(yaw + turn); p.pitch = r.d.seat ? -0.12 : 0;
}
const KIND = { mall: 'mall', hotel: 'hotel', cafe: 'cafe', cafe_px: 'cafe_px' };
async function go(id) {
  if (canJoin(id)) return joinGroup(id);                       // [uc:ucus]
  const r = S?.who.get(id); if (!r || S.goal || S.asking) return false; const no = cannot(r); if (no) { toast(no, { icon: IC.info, ms: 5200 }); return false; } const visit = S, s = G.s;
  closeAll(); closeCamera(); S.asking = true;
  try {
    if (s.job?.type === 'courier' && s.job.step === 'carry' && !(await ask({ title: 'Elinde paket var', icon: IC.box, text: `${esc(r.name)} adlı arkadaşının yanına gidersen teslimat süresi işlemeye devam eder.`, yes: 'Yine de git', no: 'Önce teslim edeyim' }))) return false;
    if (E.sceneId === 'saw' && r.d.scene !== 'saw' && !(await ask({ title: 'Havalimanından ayrılıyorsun', icon: IC.plane, text: `${esc(r.name)} ${esc(cityOfScene(r.d.scene).loc)}. Uçağa binmeden yanına gidilsin mi?${s.ticket ? (s.ticket.checkedIn ? ' Check-in yaptığın için biletinin parası geri gelmez.' : ' Biletin iade edilir.') : ''}`, yes: 'Yanına git', no: 'Burada kal' }))) return false;
  } finally { visit.asking = false; }
  if (S !== visit || !S.who.has(id)) { toast('Arkadaşın çevrim dışı oldu.', { icon: IC.info }); return false; } const again = cannot(r); if (again) { toast(again, { icon: IC.info }); return false; }
  S.goal = id; try { return await bring(r); } finally { if (S === visit) S.goal = null; }
}
async function bring(r) {
  const s = G.s, h = here(), cap = `${r.name} ile buluşma`; if (!h) return false; const d = () => r.d; if (E.player.seat) standUp();
  if (same(d(), h)) await fadeThrough(cap, () => beside(r), 350);
  else {
    if (s.inside) { await leavePlace(); if (s.inside || !E.world) return false; }                // a shift that is running asks first, and may keep me
    if (d().scene !== E.sceneId) {
      const saw = E.sceneId === 'saw', to = d(), door = () => (to.place && E.world.pois.find(p => p.id === to.place)) || null;
      const ok = await travel({ caption: cap, scene: to.scene, spawn: { x: to.x, z: to.z, yaw: to.yaw }, n: whereOf({ ...to, place: null }), hold: 500, arrive: async () => {
        if (saw && s.ticket) { if (!refundTicket()) s.ticket = null; } s.trip = null; s.city = E.world.city; s.zone = 'city'; s.quest = 'city'; setAmbience('city'); enterCity();
        const p = door(); if (p) place({ x: p.x, z: p.z, yaw: 0 }); else if (same(d(), here())) beside(r); if (d().place && d().scene === E.sceneId) await inside(r);
      } }); if (!ok) return false;
    } else if (d().place) { await fadeThrough(cap, async () => { const p = doorOf(d()); if (p) place({ x: p.x, z: p.z, yaw: 0 }); await inside(r); }, 100); }
    else await fadeThrough(cap, () => beside(r), 350);
  }
  storePos(); rescan(); save(true); if (!S?.who.has(r.id)) { toast(`${r.name} bu arada çevrim dışı oldu.`, { icon: IC.info }); return false; }
  if (!same(d(), here())) { toast(`${r.name} bu arada başka yere gitti: ${whereOf(d())}.`, { icon: IC.info, ms: 5200 }); return false; } if (distOf(r) > 6) beside(r); return true;
}
/** Through the door of the building he is in. The scene hook puts me beside him while the screen is still dark. */
async function inside(r) { const p = doorOf(r.d), k = p && KIND[p.t]; if (k) await enterPlace(k, p); }

// ---------------------------------------------------------------- online, offline
async function goOnline({ name = 'Gezgin', body = 'male_adult_02', look = 0, room = '', blocked = [], via, address, key } = {}) {
  goOffline(); const my = ++turn; initFriends();
  const [N, W, B, T, F, H] = await Promise.all([import('../net/link.js'), import('../net/wire.js'), import('./friend_body.js'), import('../gfx/friend_label.js'), import('./friend_path.js'), import('../gfx/human/index.js')]);
  if (my !== turn) return null;                    // given up in the meantime
  for (const k of blocked) out.add(k); css();
  const link = (opener || N.openLink)({ room, via, address, key }), group = new THREE.Group(); group.name = 'arkadaslar'; group.userData.ring = true; E.scene.add(group);       // ring: left out when the café takes its picture of the street
  S = { link, W, Body: B.FriendBody, dropGrains: B.dropGrains, blocks: B.blocks, straight: B.straight, ground: B.groundAt, near: H.humansNear, Path: F.FriendPath, labels: new T.FriendLabels(), group, who: new Map(), gone: new Map(), leaving: [], asked: new Set(), chat: [], said: -1e9, waves: 0, sent: null, sentAt: -1e9, yaw: 0, yawAt: 0, last: now(), time: -1, at: null, world: null, goal: null, push: 0, pushAt: -1e9, bar: null, offs: [] };
  const mineOnly = fn => (...a) => { if (S?.link === link) fn(...a); };
  S.offs = [
    link.on('join', mineOnly(p => { const r = record(p); if (!isOut(r)) emit('join', item(r)); })), link.on('update', mineOnly(heard)), link.on('chat', mineOnly(told)),
    link.on('left', mineOnly((p, why) => { const r = S.who.get(p.id); if (!r) return; if (r.d.trip?.who && !isOut(r)) S.gone.set(r.d.trip.who, { name: r.name, trip: r.d.trip, at: now() / 1000, why }); dropBody(r, true); S.who.delete(p.id); if (S.bar?.id === p.id) closeBar(); emit('left', { id: r.id, name: r.name }); })),
    link.on('newer', mineOnly(() => toast('Arkadaşın oyunun daha yeni sürümünde, bu yüzden onu göremiyorsun. Sayfayı yenile; kaldığın yerden sürersin.', { icon: IC.warn, ms: 12000 }))),
    link.on('state', mineOnly(l => { if (l.state === 'refused') for (const r of [...S.who.values()]) dropBody(r); emit('state', l); })),
  ];
  link.set({ name, body, look, chat: [], emote: null }); if (E.world && E.ready) scene(E.world); send(now()); emit('state', link); return link;
}
function goOffline() {
  turn++; const v = S; if (!v) return; const link = v.link; closeBar(); for (const r of v.who.values()) if (r.body) r.body.dispose(); for (const b of v.leaving) b.dispose(); v.who.clear(); v.leaving = []; for (const f of v.offs) f?.(); S = null;
  try { link.close(); } catch (e) { console.warn(e); } v.labels.dispose(); v.dropGrains(); v.group.removeFromParent(); const i = v.world?.dynamic?.indexOf(v.group) ?? -1; if (i >= 0) v.world.dynamic.splice(i, 1); muted.clear(); out.clear(); emit('state', link);
}
function say(text) {
  if (!S || S.link.state !== 'open') return false; const t = now(); if (t - S.said < GAP) return false; const chat = S.W.addLine(S.chat, text, Date.now()); if (chat === S.chat) return false;
  S.said = t; S.chat = chat; S.link.set({ chat }); const l = chat[chat.length - 1]; emit('chat', { id: null, name: S.link.me?.data?.name || '', text: l.text, n: l.n, old: false, mine: true }); return true;
}
function wave(kind = 'wave') {
  if (!S || S.link.state !== 'open' || !S.W.EMOTES.has(kind)) return false; S.waves = S.W.nextN(S.waves, Date.now()); S.link.set({ emote: { n: S.waves, kind } }); return true;
}
/** id of a page or key of a person -> both, as far as they are known. */
function names(id) { const r = S?.who.get(id); return r ? [r.key, r.id] : [id]; }

function css() {
  if (document.getElementById('fl-clock-css')) return; const s = document.createElement('style'); s.id = 'fl-clock-css';
  s.textContent = `.fl-clock{position:absolute;z-index:2;left:50%;bottom:calc(var(--pad-b) + 158px);transform:translateX(-50%);width:min(100% - 20px,372px);display:flex;align-items:center;gap:10px;padding:8px 6px 8px 14px;background:rgba(12,14,20,.93);color:#fff;border-radius:12px;box-shadow:0 10px 28px rgba(4,8,20,.4);pointer-events:auto;font-size:15px;line-height:1.3}
.fl-clock[hidden]{display:none}.fl-clock>.ic{color:var(--sign);font-size:18px;flex:none}.fl-clock p{margin:0;flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,max-content) auto;justify-content:start;gap:1px 10px}.fl-clock b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fl-clock span{font-variant-numeric:tabular-nums}.fl-clock .go{flex:none;min-height:44px;padding:6px 14px;border-radius:8px;background:var(--sign);color:var(--sign-ink);font-weight:700;font-size:15px}
.fl-clock .x{flex:none;width:44px;height:44px;border-radius:8px;color:#fff;font-size:16px}.fl-clock button:focus-visible{outline:3px solid #fff;outline-offset:2px}#hud.cam-on .fl-clock,#hud.fr-on .fl-clock,#hud.fr-carded .fl-clock{display:none}
@media (orientation:portrait) and (max-height:700px){.fl-clock{bottom:calc(var(--pad-b) + 146px)}}@media (orientation:portrait) and (max-height:600px){.fl-clock{bottom:calc(var(--pad-b) + 92px)}}
@media (orientation:landscape) and (max-height:430px){.fl-clock{left:calc(var(--pad-l) + 130px);right:calc(var(--pad-r) + 252px);bottom:calc(var(--pad-b) + 4px);width:auto;max-width:400px;margin:0 auto;transform:none}.lefty .fl-clock{left:calc(var(--pad-l) + 252px);right:calc(var(--pad-r) + 130px)}}`; document.head.append(s);
}

export const friends = {
  get online() { const s = S?.link.state; return s === 'open' || s === 'lost'; }, get link() { return S?.link || null; }, get group() { return S?.group || null; },
  list: () => (S ? [...S.who.values()].filter(r => !isOut(r)).map(item) : []),
  points() { if (!S?.at) return []; const L = []; for (const r of S.who.values()) { if (isOut(r) || r.d.scene !== S.at.scene || !cityOfScene(r.d.scene)) continue; const p = r.d.place ? doorOf(r.d) : r.body?.shown && !S.at.place ? r.body.pos : r.d; if (p) L.push({ id: r.id, name: r.name, x: p.x, z: p.z, inside: !!r.d.place }); } return L; },
  spot(id) { const b = S?.who.get(id)?.body; return b?.shown ? { x: b.pos.x, y: b.pos.y, z: b.pos.z } : null; },
  body: id => S?.who.get(id)?.body || null,                                 // the person himself, for test pages
  // [uc:ucus] for js/game/group_trip.js: the friends' journeys, being put beside somebody, being fetched to where he is, where they stand
  trips: () => (S ? [...S.who.values()].filter(r => r.d.trip && !isOut(r)).map(r => ({ id: r.id, name: r.name, trip: r.d.trip, at: (r.p.at || 0) / 1000, seen: r.d.seen, day: r.d.day, min: r.d.min })) : []),
  gone: () => (S ? [...S.gone.values()] : []),           // who has left while on a journey: { name, trip, at, why }; of one person the last time
  near(id) { const r = S?.who.get(id); if (r && E.world && same(r.d, here())) beside(r); }, places: id => (S ? [...S.who.values()].filter(r => r.d.scene === id && !r.d.place).map(r => ({ x: r.d.x, z: r.d.z })) : []),
  async bring(id) { const r = S?.who.get(id); if (!r || S.goal) return false; const v = S; S.goal = id; try { return await bring(r); } finally { if (S === v) S.goal = null; } },
  go, wave, say, goOnline, goOffline, syncClock,
  mute(id, on = true) { for (const k of names(id)) on ? muted.add(k) : muted.delete(k); const r = S?.who.get(id); if (r && on) r.words = []; },
  block(id, on = true) { for (const k of names(id)) on ? out.add(k) : out.delete(k); if (S) for (const r of S.who.values()) if (on ? isOut(r) : r.key === id) { if (on) { if (r.body) dropBody(r, true); r.words = []; if (S.bar?.id === r.id) closeBar(); } else out.delete(r.id); } },
  blocked: () => [...out],
  on(ev, fn) { (subs[ev] ||= []).push(fn); return () => { subs[ev] = subs[ev].filter(f => f !== fn); }; },
  tick, scene,
};

bindFriends(friends);      // [uc:ucus]

/** Hangs into the frame and the scene changes of the engine. openLink: another link than js/net/link.js (test pages). */
export function initFriends({ openLink } = {}) {
  if (openLink) opener = openLink; if (hooked) return friends; hooked = true;
  E.hooks.walkTo = ownPlace; E.hooks.friends = friends;                       // for the map, the camera and the title screen: they ask here and load nothing themselves
  allow({ scenes: Object.keys(E.scenes || {}) });  // whatever district or room the game has, a friend may be there: an unknown one would make him vanish
  const f0 = E.hooks.frame, s0 = E.hooks.scene; E.hooks.frame = dt => { f0?.(dt); tick(); }; E.hooks.scene = w => { s0?.(w); scene(w); };
  // my page goes to the background (I am writing a message somewhere else): for the others I stand still with the phone in my hand. Said at once, the page may be frozen in a moment
  const away = () => { if (S?.sent && G.started && here()) { S.sent = { ...S.sent, act: 'phone', item: 'phone' }; S.link.set({ act: 'phone', item: 'phone' }); } }; document.addEventListener('visibilitychange', () => { if (document.hidden) away(); });
  return friends;
}
