// Flying together (brief 56, package F): friends who hold a ticket for the same departure wait for each other, sit side by side, fly on one clock and ride into the city together.
//
//   groupStart(name) -> state     a new shared journey: day 1, 11:30, 580 € (700 € start, 120 € ticket, both in the ledger), Sabiha Gökçen, ticket AK 1829 with `group: true`
//   initGroupTrip()               once, from js/main.js after the engine's hooks are set. Costs nothing and changes nothing while neither the ticket nor the trip is `group`
//   groupInfo() -> null | { flight, city, me, members: [{ id, name, stage, seat, text }], waiting: [names] }
//   joinGroup() -> Promise(bool)  takes me to where the friends are in the journey, whatever is missing on my side
//
// What is decided stands in js/game/group_rules.js; here it is only carried out. js/flows/airport.js and js/flows/flight.js ask E.hooks.group, and only on a group journey. js/game/friends.js hangs itself in with
// bindFriends(), so that nothing of the online part is loaded here.
// In the save: s.group { flight, dep, who, home (1: in Paris), via };  s.ticket.group;  s.trip.group with belt, skip (0 | 1) and at (Date.now() of the moment the doors closed: the flight runs on real time).
import { E, place, rescan, free, storePos } from './engine.js';
import { G, passTime, absMin, save, changed, notify, bagAdd, bagRemove, bagCount, holdSaves } from './state.js';
import { DISTRICT } from '../data/cities.js';
import { destOf, BOARD_OPEN } from '../data/flights.js';
import { toast, setTask } from '../ui/hud.js';
import { closeAll } from '../ui/sheets.js';
import { IC } from '../ui/icons.js';
import { sfx } from '../core/audio.js';
import { esc } from '../core/util.js';
import { travel } from '../flows/travel.js';
import { occupiedSeats, counterText, refreshQuest, flightMinute, syncDisplays } from '../flows/airport.js';
import { newTrip, enterAircraft, enterArrivals, sitDown, landClock, tripQuest } from '../flows/flight.js';
import * as R from './group_rules.js';
export { groupStart, GROUP_TO, GROUP_MIN } from './group_rules.js';

const now = () => performance.now() / 1000, TAXI = 56, RER = 14, HOME = 'par_etoile', GRACE = 12;      // seconds a friend may be ahead before I am offered to be taken to him
let F = null, inited = false, busy = false, choosing = null, beltAt = 0, goNow = false, bar = null, slow = 0, seen = new Map(), fetched = false, closedFor = '';
/** js/game/friends.js: { trips() -> [{ id, name, at, seen, trip }], link, near(id), bring(id) } */
export function bindFriends(f) { F = f; }

/** Me, in the same words as the others; null when I am on no shared journey. */
function me() {
  const s = G.s, stage = G.started ? R.stageOf(s) : null; if (!stage) return null; const g = s.group;
  return { id: F?.link?.me?.id || '', stage, seat: s.trip?.seat || s.ticket?.seat || choosing, flight: g.flight, dep: g.dep, who: g.who };
}
const peers = () => F?.trips?.() || [];
const members = (m = me()) => (m ? R.membersOf(m, peers()) : []);
/** Friends of this flight whose line has broken: we do not leave without a word. */
const absent = (m = me()) => (m ? R.stillExpected(m, F?.gone?.() || [], peers(), now()) : []);

export function groupInfo() {
  const m = me(); if (!m) return null; const L = members(m), t = G.s.trip || G.s.ticket;
  return { flight: m.flight, city: destOf(t?.code || R.GROUP_TO).city, me: { id: m.id, stage: m.stage, seat: m.seat, text: R.WHERE[m.stage] }, members: L.map(q => ({ id: q.id, name: q.name, stage: q.trip.stage, seat: q.trip.seat, text: R.WHERE[q.trip.stage] })), waiting: R.waitingFor(L).map(q => q.name) };
}

// ---------------------------------------------------------------- what the friends are told (js/game/friends.js, mine())
export function tripNow() {
  const m = me(); if (!m) return null; const s = G.s, tr = s.trip, w = E.world, o = { trip: { flight: m.flight, dep: m.dep, stage: m.stage, seat: m.seat || null, t: tr?.stage === 'fly' ? Math.round((w?.flight?.time || 0) * 10) / 10 : 0, skip: tr?.stage === 'fly' && tr.skip ? 1 : 0, who: m.who, via: m.stage === 'city' ? s.group.via : null } };
  if (tr && E.rig && w?.id === 'aircraft') { const q = w.allSeats?.find(a => a.id === tr.seat); if (q) Object.assign(o, { x: q.x, z: q.z, seat: q.id }); }
  return o;
}
/** Has something happened that they should know at once? In the air the time goes out every four seconds. */
export const tripNews = (a, b, wait) => (!a || !b ? a !== b && !!(a || b) : a.stage !== b.stage || a.seat !== b.seat || a.skip !== b.skip || a.via !== b.via || (a.stage === 'fly' && wait > 4000));
/** Is he in the same aircraft or the same hall as I am? null: not a question of the journey. */
export function seesFriend(d) {
  if (d.scene === 'aircraft') { const m = me(); return !!(m && d.trip && G.s.trip && d.trip.flight === m.flight && d.trip.dep === m.dep && R.seesInPlane(m.stage, d.trip.stage)); } return null;
}
export const ghost = id => { const m = me(), L = m && peers(), p = L && L.find(q => q.id === id); return !!p && R.isGhost(m, p, L); };

// ---------------------------------------------------------------- hooks of the airport and the flight
const occupied = () => { const t = G.s.trip || G.s.ticket; return occupiedSeats({ flight: t.flight, dep: t.dep, group: true }); };
const api = {
  /** The seat map: the friends' seats carry the first letter of their name; the first free seat beside them is chosen when it opens. */
  seatMap({ sh, taken, pick, get }) {
    let was = '', byHand = null;
    const draw = () => {
      const m = me(); if (!m || !sh.body.isConnected || !sh.q('#seat-ok')) { clearInterval(clock); if (!G.s.ticket?.checkedIn) choosing = null; return; }
      const theirs = R.seatsOf({ ...m, seat: get() }, members(m)), key = [...theirs].map(([s, q]) => s + q.name).join(); let sel = get();
      if (key !== was || !sel) {
        was = key; for (const e of sh.body.querySelectorAll('.seat.fr')) { e.classList.remove('fr', 'taken'); e.disabled = false; e.textContent = e.dataset.id.slice(-1); e.removeAttribute('style'); e.setAttribute('aria-label', e.dataset.id); }
        for (const [s, q] of theirs) { const e = sh.q(`.seat[data-id="${s}"]`); if (!e) continue; e.classList.add('fr', 'taken'); e.disabled = true; e.textContent = [...q.name][0].toLocaleUpperCase('tr'); e.setAttribute('aria-label', `${s}: ${q.name}`); e.style.cssText = 'background:#1E5AA8;border-color:#123f7a;color:#fff;font-weight:700;font-size:14px'; }
        if (!sel || theirs.has(sel)) {
          if (sel && sel === byHand) toast(`${sel} koltuğunu ${theirs.get(sel).name} aldı.`, { icon: IC.chair });
          sel = R.freeSeat(new Set(theirs.keys()), taken); sh.body.querySelectorAll('.seat.sel').forEach(e => e.classList.remove('sel')); const e = sel && sh.q(`.seat[data-id="${sel}"]`); e?.classList.add('sel'); pick(sel); if (!byHand) e?.scrollIntoView?.({ block: 'center' });
        }
        const L = sh.q('.legend'); let k = L?.querySelector('.fr-key'); if (L && theirs.size && !k) { k = document.createElement('span'); k.className = 'fr-key'; k.innerHTML = '<i style="background:#1E5AA8;border-color:#123f7a"></i>Arkadaşın'; L.insertBefore(k, L.lastElementChild); } if (k) k.hidden = !theirs.size;
      }
      if (sel !== choosing) choosing = sel;
    };
    sh.body.addEventListener('click', e => { const b = e.target.closest('.seat:not(.taken)'); if (b) { byHand = b.dataset.id; setTimeout(draw, 0); } });
    const clock = setInterval(draw, 250); draw();
  },
  /** My belt is fastened. true: the start is a matter of all of us. */
  belt(tr) { tr.belt = 1; beltAt = now(); goNow = false; if (api.mayStart(tr)) return false; toast('Kemerin bağlı. Arkadaşların da bağlayınca kapılar kapanır.', { icon: IC.plane, ms: 3600 }); return true; },
  ask(tr) { return R.mayStart({ members: members(), absent: absent(), waited: tr.belt ? now() - beltAt : 0, go: goNow, linking: F?.link?.state === 'connecting' }); },
  mayStart: tr => api.ask(tr).start,
  go() { goNow = true; sfx('tap'); },
  takeOff(tr, f, at) {
    if (!at) { const d = tr.dep - absMin(); if (d > 0) passTime(d, 'sit'); tr.t0 = tr.dep; tr.at = Date.now(); } tr.belt = 1; tr.skip = 0; f.clock = dt => airTime(tr, f, dt); if (at) { const t = airTime(tr, f, 0); if (t > 1) f.jump(t); } if (tr.stage === 'fly') fetchParis();
  },
  inAir: tr => tr.stage === 'fly' && !tr.done && tr.at > 0 && Date.now() >= tr.at - 5000 && ((Date.now() - tr.at) / 1000 < R.FLIGHT_END || members().some(m => m.trip.stage === 'fly')),
  skip(tr) {
    const st = R.skipState(!!tr.skip, members()); if (st.m === 1) return false;          // alone in the air
    tr.skip = tr.skip ? 0 : 1; const L = R.skipState(!!tr.skip, members()); if (tr.skip && !L.all) toast('Herkes isteyince uçuş atlanır.', { icon: IC.plane }); return true;
  },
  maySkip: tr => !!tr.skip && R.skipState(true, members()).all,
  /** Out of the aircraft at the same moment: side by side, not one inside the other. */
  spread() {
    const m = me(); if (!m) return; const L = members(m), i = R.orderOf(m, L), p = E.player, at = { x: p.x, z: p.z }, there = (F?.places?.(E.sceneId) || []);
    for (let k = 0; k < R.SIDE.length; k++) { const q = R.sideSpot({ ...at, yaw: p.yaw }, i + k); if (free(q.x, q.z) && !there.some(o => Math.hypot(o.x - q.x, o.z - q.z) < 0.8)) { if (Math.hypot(q.x - p.x, q.z - p.z) > 0.01) place({ ...q, yaw: p.yaw, pitch: 0 }); return; } }
  },
  /** A friend sits between me and the window: I sit down looking at him and the window behind him. */
  seatYaw(tr) { const y = R.besideYaw(tr.seat, members().map(q => q.trip)); gaze = null; return y; },
  // ---- the bar under the view of the seat
  barKey(tr) {
    if (tr.stage === 'seated') { if (!tr.belt) return `s${tr.seat}${R.waitText(R.waitingFor(members()))}|${R.absentText(absent())}`; const a = api.ask(tr); return `w${R.waitText(a.waiting)}|${R.absentText(a.absent)}|${a.may}`; }
    if (tr.stage === 'fly') { const k = R.skipState(!!tr.skip, members()); return `f${k.n}/${k.m}${tr.skip ? 1 : 0}`; } return tr.stage;
  },
  bar(el, tr) {
    if (tr.stage === 'seated') {
      const a = tr.belt ? api.ask(tr) : null, L = a ? a.waiting : R.waitingFor(members()), lost = R.absentText(a ? a.absent : absent()), text = [R.waitText(L), lost].filter(Boolean).join(', ');
      el.innerHTML = `<div class="fbar-t"><b></b><span></span></div><div class="fbar-b">${tr.belt ? `${a.may ? '<button class="btn" data-f="go">Beklemeden uç</button>' : ''}<button class="btn dark" data-f="up">Kemeri çöz</button>` : '<button class="btn" data-f="belt">Kemeri bağla</button><button class="btn dark" data-f="up">Ayağa kalk</button>'}</div>`;
      const b = el.querySelector('b'), sp = el.querySelector('span'); b.dir = 'auto'; b.textContent = tr.belt ? (L.length ? `Bekleniyor: ${text}` : text || 'Kapılar kapanıyor') : `Koltuk ${tr.seat} · ${tr.flight}`; sp.textContent = tr.belt ? (a.may ? (lost ? 'Bekleyebilir ya da onsuz uçabilirsin' : 'İstersen onlar olmadan da uçabilirsin') : 'Herkes kemerini bağlayınca kalkılır') : text || 'Herkes hazır, seni bekliyor';
      if (!tr.belt && !members().length && !lost) sp.textContent = 'Kemerini bağlayınca uçuş başlar'; if (tr.belt || text) { const e = tr.belt ? b : sp; e.style.cssText = 'white-space:normal;overflow-wrap:anywhere;line-height:1.2'; } return true;
    }
    if (tr.stage === 'fly') {
      const k = R.skipState(!!tr.skip, members()); el.innerHTML = `<div class="fbar-t"><b id="fb-ph"></b><span id="fb-sub"></span><i class="fbar-p"><i id="fb-bar"></i></i></div><div class="fbar-b"><button class="btn dark" data-f="order">İkram</button><button class="btn" data-f="skip" aria-pressed="${!!tr.skip}">${tr.skip ? '<i class="ic" aria-hidden="true">\uf00c</i> ' : ''}Uçuşu atla${k.m > 1 ? ` (${k.n}/${k.m})` : ''}</button></div>`; return true;
    }
    return false;
  },
  // ---- into the city
  rides() {
    const L = members(), n = L.filter(m => m.trip.stage !== 'city' || m.trip.via === 'taxi').length + 1;
    return { gone: R.goneText(L), list: [['g_taxi', n > 1 ? 'Taksi, ücreti bölüşün' : "Taksi, Zafer Takı'na", n > 1 ? `${TAXI} € ${n} kişiye bölünür; herkes kendi telefonunda seçer, Zafer Takı'nın önünde buluşursunuz` : "Kapıdan Zafer Takı'na", R.taxiShare(TAXI, L), 45, 'station', { scene: HOME, via: 'taxi' }], ['g_rer', 'RER B ve metro 1', "Charles de Gaulle – Étoile, Zafer Takı'nın yanı", RER, 60, 'station', { scene: HOME, via: 'rer' }]] };
  },
  /** I am in the city: from here on my friends find me by s.group. */
  async arrived(ride) { const g = G.s.group; if (!g) return; g.home = 1; g.via = ride?.via || null; if (ride) await meet(); },
  welcome() {
    const L = members().filter(m => m.trip.stage === 'city'); notify("Zafer Takı'nın önündesin. Alt geçitten geçip takın altına girebilir, caddenin karşısındaki Café Passerose'da birlikte oturabilir (Telefon > Harita > Kafe), telefonundaki haritadan şehri görebilirsin.", IC.landmark);
    toast(L.length ? `Paris'e hoş geldin. ${R.names(L)} burada. Caddenin karşısında Café Passerose var.` : "Paris'e hoş geldin. Arkadaşların da buraya gelecek. Caddenin karşısında Café Passerose var.", { icon: IC.landmark, kind: 'good', ms: 6000 });
  },
};
/** The meeting place in front of the Arc (js/game/meeting.js, package D). Without it: where the metro comes up. */
async function meet() {
  try { const M = await import('./meeting.js'), L = F?.places?.(E.sceneId) || [], p = M.meetingSpot(E.sceneId, F?.link?.me?.id || G.s.group.who, L); if (p) return place(p); } catch (e) { console.warn('buluşma yeri', e?.message || e); }
  api.spread();
}

/** One flight for all: real time, not the frames of a slow phone, and never behind the friend who is furthest ahead. */
function airTime(tr, f, dt) {
  const d = Date.now(); let t = (d - tr.at) / 1000; if (!(t >= f.time - 0.05)) t = f.time + dt;           // the phone's clock was set back
  const r = R.catchUp(t, R.groupTime(members(), now()), dt); tr.at = Math.round(d - r.t * 1000); return r.t;
}
/** While we are in the air the quarter around the Arc comes in, one file after the other and behind everything else: its code and map, then the largest of the files that are needed at once
 *  (about 6 MB; the rest comes when we are there). They only go into the browser's store; a file that is missing here is loaded as always. */
function fetchParis() {
  if (fetched) return; fetched = true;
  const models = ['landmarks/arc-etoile.lod2', ...(E.quality === 'low' ? ['paix', 'resistance', 'triomphe', 'depart'].map(n => 'landmarks/arc-groups/' + n) : []), 'etoile/metro_girisi'], files = ['models/vehicles/araclar.png', ...['asfalt', 'granit', 'parke'].map(n => `textures/stone/${n}_renk.webp`)];
  setTimeout(async () => {
    try { await E.scenes[HOME]?.fetch?.(); } catch (e) { fetched = false; return; } if (navigator.connection?.saveData) return;
    const there = () => !['aircraft', 'arrivals'].includes(E.sceneId);
    try { const { fetchAhead } = await import('../gfx/assets.js'); for (const m of models) { if (there()) return; await fetchAhead(m); } } catch (e) { return; }
    for (const f of files) { if (there()) return; try { await (await fetch(new URL('../../../../assets/' + f, import.meta.url), { priority: 'low' })).arrayBuffer(); } catch (e) { return; } }
  }, 9000);
}

// ---------------------------------------------------------------- every frame
function frame(dt) {
  const g = G.s.group; if (!g || !G.started) { if (bar) closeBar(); return; } const m = me(), s = G.s, w = E.world; if (!m) { if (bar) closeBar(); return; }
  if (!w || !E.ready || busy) return;
  // time waits for people
  if (['checkin', 'passport', 'security', 'gate', 'board', 'seated', 'belted'].includes(m.stage) && (E.sceneId === 'saw' || E.sceneId === 'stub' || w.id === 'aircraft')) { if (R.clockHeld(absMin(), m.dep, m.stage)) w.clockRate = 0; else if (w.clockRate === 0) delete w.clockRate; }
  turn(dt, m); const t = performance.now(); if (t - slow < 250) return; slow = t;
  if (s.ticket?.group && w.setBoard && s.ticket.counter === s.ticket.island) { const c = counterText(destOf(s.ticket.code)); if (c !== s.ticket.counter) { s.ticket.counter = c; refreshQuest(); syncDisplays(true); } }
  const L = members(m); clash(m, L); offer(m, L); asks(m, L);
}
let gaze = null, asked = new Set();                // gaze: { key, yaw, pitch }: the way I was turned last
/** A friend wants to skip the flight: said in words, the figure on my button alone is easily missed. */
function asks(m, L) { const W = m.stage === 'fly' ? L.filter(q => q.trip.stage === 'fly' && q.trip.skip) : []; for (const q of W) if (!asked.has(q.id) && !G.s.trip?.skip) toast(`${q.name} uçuşu atlamak istiyor.`, { icon: IC.plane, ms: 5000 }); asked = new Set(W.map(q => q.id)); }
/** On the ground I turn to the friend who sits down beside me, when the doors close back to the window: only as long as I have not looked around by myself. */
function turn(dt, m) {
  const p = E.player, tr = G.s.trip, w = E.world; if (!E.rig || !tr || w?.id !== 'aircraft' || !w.seatPose) { gaze = null; return; }
  if (!gaze) gaze = { yaw: p.yaw, pitch: p.pitch, k: '' }; if (gaze.mine) return; if (Math.abs(p.yaw - gaze.yaw) > 0.003 || Math.abs(p.pitch - gaze.pitch) > 0.003) { gaze.mine = true; return; }
  const T = members(m).map(o => o.trip), q = w.seatPose(tr.seat), face = tr.stage === 'seated' || !q.window ? faceOf(R.besideSeat(tr.seat, T), m) : null, y = tr.stage === 'seated' ? R.besideYaw(tr.seat, T) : q.window ? null : R.besideYaw(tr.seat, T), to = face || (y !== null ? { yaw: y, pitch: -0.06 } : { yaw: q.window ? q.yaw * 0.4 + q.windowYaw * 0.6 : q.yaw, pitch: q.window ? q.windowPitch * 0.5 : q.pitch });
  const k = Math.min(1, dt * 1.8); p.yaw += (to.yaw - p.yaw) * k; p.pitch += (to.pitch - p.pitch) * k; gaze.yaw = p.yaw; gaze.pitch = p.pitch;
}
/** The way I have to look so that his face stands in the free part of a telephone's picture, between the plates at the top and the bar at the bottom, left of the buttons. */
const headAt = {};
function faceOf(seat, m) {
  const id = seat && members(m).find(q => q.trip.seat === seat)?.id, b = id && F.body?.(id), e = E.rig?.eye; if (!b?.shown || !e) return null; const h = b.head(headAt[id] ||= e.clone()), dx = h.x - e.x, dz = h.z - e.z, c = E.camera, t = Math.tan(c.fov * Math.PI / 360);
  return { yaw: Math.atan2(dx, dz) - Math.atan((c.aspect < 1 ? 0.12 : 0) * t * c.aspect), pitch: Math.atan2(h.y - e.y, Math.hypot(dx, dz)) - Math.atan((c.aspect < 1 ? 0.12 : 0) * t) };
}
/** Two with one seat: the larger page id moves over and is told. */
let movedAt = -1e9;
function clash(m, L) {
  if (now() - movedAt < 4) return; const s = G.s, held = s.trip || (s.ticket?.checkedIn ? s.ticket : null); if (!held || !held.seat) return; const c = R.seatMoved(m, L, occupied()); if (!c) return;
  const old = held.seat; movedAt = now(); held.seat = c.seat; if (s.ticket) s.ticket.seat = c.seat; toast(`${old} koltuğunda ${c.by.name} oturuyor. Senin koltuğun artık ${c.seat}.`, { icon: IC.chair, ms: 6000 }); notify(`Koltuğun değişti: ${c.seat}.`, IC.chair);
  if (E.world?.id === 'aircraft' && s.trip) { E.world.setMySeat?.(c.seat); if (E.rig) { const belt = s.trip.belt; E.rig = null; sitDown(); s.trip.belt = belt; } else tripQuest(); }
  changed('ticket'); rescan(); save(true);
}

// ---------------------------------------------------------------- "Yanlarına git"
const CSS = `.gt-bar{position:absolute;z-index:3;left:50%;bottom:calc(var(--pad-b) + 150px);transform:translateX(-50%);width:min(100% - 20px,380px);display:flex;align-items:center;gap:10px;padding:8px 6px 8px 14px;background:rgba(12,14,20,.93);color:#fff;border-radius:12px;box-shadow:0 10px 28px rgba(4,8,20,.4);pointer-events:auto;font-size:15px;line-height:1.3}
.gt-bar[hidden]{display:none}.gt-bar p{margin:0;flex:1;min-width:0;overflow-wrap:break-word}.gt-bar .go{flex:none;min-height:44px;padding:6px 14px;border-radius:8px;background:var(--sign);color:var(--sign-ink);font-weight:700;font-size:15px}.gt-bar .x{flex:none;width:44px;height:44px;border-radius:8px;color:#fff;font-size:16px}
.gt-bar button:focus-visible{outline:3px solid #fff;outline-offset:2px}#hud.cam-on .gt-bar,#hud.fr-on .gt-bar{display:none}`;
function offer(m, L) {
  if (m.stage === 'city') return nearBy(L);
  // since when is he ahead? Whoever was ahead when I first saw him has not just gone on a moment before me
  const t = now(); for (const id of [...seen.keys()]) if (!L.some(q => q.id === id)) seen.delete(id);
  for (const q of L) { const a = R.isAhead(m.stage, q.trip.stage), o = seen.get(q.id); if (!o) seen.set(q.id, { at: a ? -1e9 : 0, a }); else if (a && !o.a) { o.a = true; o.at = t; } else if (!a) o.a = false; }
  const to = R.whereTo(m.stage, L.filter(q => seen.get(q.id).a && t - seen.get(q.id).at > GRACE)), key = to ? to.place + to.who.map(q => q.id + q.name).join() : ''; if (!to || key === closedFor) { if (bar) closeBar(); if (!to) closedFor = ''; return; }
  show(key, R.callText(to), to.who.length > 1 ? 'Yanlarına git' : 'Yanına git', () => joinGroup());
}
/** The bar with one sentence and one button. */
function show(key, text, word, go) {
  if (!bar) {
    const hud = document.getElementById('hud'); if (!hud) return; if (!document.getElementById('gt-css')) { const s = document.createElement('style'); s.id = 'gt-css'; s.textContent = CSS; document.head.append(s); }
    const el = document.createElement('section'); el.className = 'gt-bar'; el.setAttribute('role', 'status'); el.innerHTML = `<p dir="auto"></p><button class="go" data-g="join"></button><button class="x" data-g="x" aria-label="Kapat"><i class="ic" aria-hidden="true">${IC.x}</i></button>`;
    bar = { el, key: '' }; el.querySelector('.go').addEventListener('click', () => { sfx('ok'); const f = bar.go; closeBar(); f(); }); el.querySelector('.x').addEventListener('click', () => { sfx('tap'); closedFor = bar.key; closeBar(); }); hud.append(el);
  }
  bar.go = go; if (bar.key !== key) { bar.key = key; bar.at = now(); bar.el.querySelector('p').textContent = text; bar.el.querySelector('.go').textContent = word; } bar.el.hidden = E.modal > 0;
}
/** In the city: a friend has gone into a café, or has come out in another quarter. Offered once for every place he goes to, for half a minute; not when it was I who went away. */
const apart = new Map();                          // id -> { at: the place, since, mine: we were together there and I left }
function nearBy(L) {
  const t = now(), all = F?.list?.() || [], out = []; for (const id of [...apart.keys()]) if (!all.some(f => f.id === id)) apart.delete(id);
  for (const f of all) {
    if (!L.some(q => q.id === f.id) || !f.scene) continue; const at = `${f.scene}/${f.place || ''}`; let o = apart.get(f.id); if (f.state === 'here') { apart.set(f.id, { at, since: t, mine: true }); continue; }
    if (!o || o.at !== at) apart.set(f.id, o = { at, since: t, mine: false }); if (!o.mine && f.can && t - o.since > GRACE / 2) out.push({ f, at });
  }
  const p = E.player, one = out[0], key = one ? `${one.f.id}@${one.at}` : ''; if (bar && bar.key === key && t - bar.at > 30) { closedFor = key; closeBar(); } if (!one || key === closedFor || E.rig || p.seat || E.auto) { if (bar) closeBar(); return; }
  show(key, `${one.f.name}: ${one.f.where}`, 'Yanına git', () => F.go(one.f.id));
}
function closeBar() { bar?.el.remove(); bar = null; }

/** Can I be taken to this friend by way of the journey? (the button "Yanına git" in the list of friends) */
export function canJoin(id) {
  const m = me(), q = m && members(m).find(p => p.id === id); if (!q) return false; const a = q.trip.stage, i = R.STAGES.indexOf(m.stage), j = R.STAGES.indexOf(a); if (m.stage === 'city') return false;
  return R.isAhead(m.stage, a) || (i < 4 && j < 4 && j > i && (m.stage !== 'checkin' || a !== 'passport'));
}
export async function joinGroup(id) {
  const m = me(); if (!m || busy) return false; const L = members(m); let to;
  if (id) { const q = L.find(p => p.id === id); if (!q || !canJoin(id)) return false; to = R.STAGES.indexOf(q.trip.stage) < 4 ? { place: 'room', who: [q] } : R.whereTo(m.stage, [q]); } else to = R.whereTo(m.stage, L);
  if (!to) return false; busy = true; closeAll(); closeBar(); storePos(); save(true); holdSaves(true);
  // the state runs ahead of the picture until I am there: a page that is closed on the way finds the journey as it was before
  try { return await take(to, m); } catch (e) { console.error('yanlarına git', e); return false; } finally { holdSaves(false); busy = false; rescan(); if (E.world) { storePos(); save(true); } }
}
async function take(to, m) {
  const s = G.s, L = R.missing(s, to.place), who = to.who[0], cap = `${R.names(to.who)} ile buluşma`, keep = JSON.stringify({ ticket: s.ticket, trip: s.trip, zone: s.zone, bag: s.bag, group: s.group, day: s.day, min: s.min, needs: s.needs, battery: s.battery });
  const undo = () => { const k = JSON.parse(keep), g = k.group; Object.assign(s, k, { group: Object.assign(s.group, g) }); changed('all'); };
  /** Whatever is missing at the counters: the seat beside them, the suitcase handed over, the time until boarding. */
  const counters = () => {
    const t = s.ticket; if (!t || s.trip) return; if (!t.checkedIn) { t.seat = R.freeSeat(R.seatsOf({ ...m, seat: null }, members(m)), occupied()); t.bagMode = bagCount('valiz') ? 'hold' : 'cabin'; if (t.bagMode === 'hold') bagRemove('valiz'); t.checkedIn = true; }
  };
  const aboard = () => { counters(); if (s.trip) return; const d = s.ticket.dep - BOARD_OPEN - absMin(); if (d > 0) passTime(d, 'idle'); s.trip = newTrip(s.ticket); s.ticket.boarded = true; s.zone = 'aircraft'; };
  const say = () => { const t = R.doneText(L, { seat: s.trip?.seat || s.ticket?.seat, place: to.place }); if (t) { toast(t, { icon: IC.ok, kind: 'good', ms: 6500 }); notify(t, IC.ok); } };
  let ok = false;
  if (to.place === 'room') {
    ok = await travel({ caption: cap, n: 'Terminal', hold: 400, arrive() { counters(); s.zone = ['passport', 'checkin'].includes(who.trip.stage) ? s.zone : who.trip.stage === 'security' ? 'after_passport' : 'airside'; place(s.zone === 'landside' ? 'start' : s.zone); F.near?.(who.id); flightMinute(); } });
  } else if (to.place === 'seat' || to.place === 'air') {
    const on = E.world?.id === 'aircraft';
    ok = await travel({ caption: cap, scene: 'aircraft', spawn: 'seat', n: 'Uçak', hold: 400, undo, before: aboard, arrive() { if (!on) enterAircraft(); sitDown(); if (to.place === 'air' && s.trip.stage === 'seated') { s.trip.belt = 1; beltAt = now(); goNow = true; } } });
  } else if (to.place === 'hall') {
    ok = await travel({ caption: cap, scene: 'arrivals', spawn: 'bridge', n: 'Varış salonu', hold: 400, undo, before() { aboard(); land(); s.trip.stage = 'hall'; s.trip.bagAt = absMin(); }, arrive() { enterArrivals(); F.near?.(who.id); } });
  } else {
    if (!s.trip) counters(); if (s.trip || s.ticket) { if (!s.trip) aboard(); land(); } if (!bagCount('valiz')) bagAdd('valiz'); s.ticket = null; s.trip = null; s.group.home = 1; s.group.via = null;
    await F.bring(who.id); ok = !!s.city && !['saw', 'aircraft', 'arrivals'].includes(E.sceneId); if (!ok) { undo(); E.hooks.back?.(); } else { const d = (who.day - 1) * 1440 + who.min - absMin(); if (d > 0 && d < 1440) passTime(d, 'travel'); changed('all'); }
  }
  if (ok) { say(); refreshQuest(); } return ok;
}
/** The flight is behind me, on the same clock as the others: 13:00 and the hours of the flight. */
function land() { const tr = G.s.trip; if (tr.done) return; tr.t0 ??= tr.dep; const d = tr.t0 - absMin(); if (d > 0) passTime(d, 'sit'); landClock(tr); tr.stage = 'landed'; }

export function initGroupTrip() {
  if (inited) return; inited = true; E.hooks.group = api; const f0 = E.hooks.frame; E.hooks.frame = dt => { f0?.(dt); try { frame(dt); } catch (e) { if (!frame.told) { frame.told = true; console.error('birlikte uçuş', e); } } };
}
