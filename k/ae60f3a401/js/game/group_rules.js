// Flying together (brief 56, package F): every decision as a small function of what is seen. No DOM, no three.js, no clock of its own (test/unit_group_trip.mjs runs it in Node).
// There is no leader: every phone decides alike from the states it sees; where two could decide differently, the smaller page id wins.
//
// A member: { id, name, at, seen, trip: { flight, dep, stage, seat, t, skip, who, via } }     at: when this state arrived, in seconds of the same clock as `now`;  seen: the sender's own clock when he sent it;  trip: js/net/wire.js
//   stage  one of STAGES;  t: seconds since the doors closed;  skip: wants to skip the flight;  who: a random mark of the journey's save, the same after the page was loaded again;  via: how he left the airport
import { freshState } from './state.js';
import { destOf, nextDeparture, CHECKIN_CLOSE, BOARD_OPEN, GATE_CLOSE } from '../data/flights.js';

export const STAGES = ['checkin', 'passport', 'security', 'gate', 'board', 'seated', 'belted', 'fly', 'landed', 'hall', 'city'];
export const WHERE = { checkin: "check-in'de", passport: 'pasaportta', security: 'güvenlikte', gate: 'kapıda', board: 'uçakta', seated: 'koltuğunda', belted: 'koltuğunda', fly: 'uçakta', landed: 'uçakta', hall: 'varış salonunda', city: "Paris'te" };
export const FLIGHT_END = 111.8, PATIENCE = 20, HURRY = 6;        // seconds: the flight of js/world/aircraft.js; waiting before "Beklemeden uç"; more than this behind the others is a jump
const num = s => STAGES.indexOf(s);
const ON_GROUND = new Set(['board', 'seated', 'belted']), SITS = new Set(['seated', 'belted', 'fly']);

// ---------------------------------------------------------------- the journey
export const GROUP_TO = 'CDG', GROUP_MIN = 11 * 60 + 30;
const mark = () => { const A = 'abcdefghijkmnpqrstuvwxyz23456789', r = new Uint8Array(8); (globalThis.crypto?.getRandomValues ? crypto.getRandomValues(r) : r.forEach((_, i) => { r[i] = Math.random() * 256; })); return Array.from(r, v => A[v % A.length]).join(''); };
/** A new shared journey: day 1, 11:30, the ticket to Paris already bought, in the departures hall of Sabiha Gökçen. */
export function groupStart(name) {
  const s = freshState(name || undefined), d = destOf(GROUP_TO); s.day = 1; s.min = GROUP_MIN; const dep = nextDeparture(d, s.min);
  s.ledger = [{ day: 1, min: s.min, t: 'Başlangıç bütçesi', a: s.money }, { day: 1, min: s.min, t: `Uçak bileti: İstanbul → ${d.city}`, a: -d.price }]; s.money -= d.price; s.txn = 1;
  s.ticket = { code: d.code, flight: dep.flight, dep: dep.abs, price: d.price, island: d.island, counter: d.island, gate: d.gate, checkedIn: false, seat: null, bagMode: null, missed: false, told: {}, group: true };
  s.group = { flight: dep.flight, dep: dep.abs, who: mark(), home: 0, via: null };         // stays when ticket and trip are over: friends who come later find us by it
  s.scene = 'saw'; s.zone = 'landside'; s.quest = 'find_checkin'; s.pos = null; return s;
}
/** Where I am in the shared journey, or null when I am not on one. */
export function stageOf(s) {
  if (!s?.group) return null; const tr = s.trip, t = s.ticket;
  if (tr) return !tr.group ? null : tr.stage === 'seated' ? (tr.belt ? 'belted' : 'seated') : STAGES.includes(tr.stage) ? tr.stage : null;
  if (t) return !t.group ? null : !t.checkedIn ? 'checkin' : s.zone === 'after_passport' ? 'security' : s.zone === 'airside' ? 'gate' : 'passport';
  return s.group.home ? 'city' : null;
}
/** The group: the friends seen online who hold the same flight. My own page of a moment ago (loaded again, not yet gone) is not a friend, and of two pages of one person only the newer counts. */
export function membersOf(me, peers) {
  const L = peers.filter(p => p.trip && p.trip.flight === me.flight && p.trip.dep === me.dep && !isGhost(me, p, peers)); return L.sort((a, b) => (a.id < b.id ? -1 : 1));
}
export function isGhost(me, p, peers) {
  const w = p.trip?.who; if (!w) return false; if (w === me.who) return true;
  return peers.some(q => q !== p && q.trip?.who === w && ((q.seen || 0) > (p.seen || 0) || ((q.seen || 0) === (p.seen || 0) && q.id < p.id)));
}

// ---------------------------------------------------------------- 1. time waits
/** Does my clock stand still? Before check-in closes until I have checked in, before the gate closes until I am on board, at the departure until we take off. */
export const holdAt = (dep, stage) => (stage === 'checkin' ? dep - CHECKIN_CLOSE - 1 : ['passport', 'security', 'gate'].includes(stage) ? dep - GATE_CLOSE - 1 : ON_GROUND.has(stage) ? dep : Infinity);
export const clockHeld = (abs, dep, stage) => abs >= holdAt(dep, stage);
/** Minutes to go forward when I am at the gate before boarding time. */
export const toBoarding = (abs, dep) => Math.max(0, dep - BOARD_OPEN - abs);

// ---------------------------------------------------------------- 2. seats side by side
export const GROUP_ROWS = [7, 8], GROUP_SEATS = GROUP_ROWS.flatMap(r => ['A', 'B', 'C', 'D', 'E', 'F'].map(l => r + l));
const firm = stage => num(stage) > 0;
/** Seats that are the friends': the ones they hold, and the ones they are just choosing. Of two who choose the same one the smaller id keeps it; whoever has his boarding pass keeps it in any case. */
export function seatsOf(me, members, now) {
  const out = new Map(); for (const m of members) { const s = m.trip.seat; if (s && m.trip.stage !== 'city' && m.trip.stage !== 'hall' && !(me.seat === s && keeps(me, m))) out.set(s, m); } return out;
}
/** true: the seat we both have is mine. */
export const keeps = (me, m) => { const a = firm(me.stage), b = firm(m.trip.stage); return a !== b ? a : String(me.id || '~') < String(m.id); };
/** The first free seat: rows 7 and 8, then any seat nobody has. */
export function freeSeat(taken, occupied = new Set(), rows = 26) {
  for (const s of GROUP_SEATS) if (!taken.has(s)) return s;
  for (let r = 1; r <= rows; r++) for (const l of 'ABCDEF') if (!taken.has(r + l) && !occupied.has(r + l)) return r + l; return null;
}
/** Somebody else keeps the seat I have: who, and where I sit now. null: nothing to do. */
export function seatMoved(me, members, occupied) {
  if (!me.seat || num(me.stage) > num('belted')) return null; const m = members.find(q => q.trip.seat === me.seat && num(q.trip.stage) <= num('landed') && !keeps(me, q)); if (!m) return null;
  const seat = freeSeat(seatsOf({ ...me, seat: null }, members), occupied); return seat ? { by: m, seat } : null;
}

/** Where I look from my seat: at the friend between me and the window (and the window behind him), else at the friend towards the aisle. null: nobody beside me, as always. */
export function besideYaw(seat, trips) { return beside(seat, trips)[1]; }
/** The seat of that friend. */
export const besideSeat = (seat, trips) => beside(seat, trips)[0];
function beside(seat, trips) {
  const row = parseInt(seat, 10), k = 'ABCFED'.indexOf(seat.slice(-1)), side = k < 3 ? 'ABC' : 'FED', i = side.indexOf(seat.slice(-1)), w = k < 3 ? 1 : -1, sits = l => !!l && trips.some(t => t.seat === row + l && SITS.has(t.stage));
  return sits(side[i - 1]) ? [row + side[i - 1], w * 1.3] : sits(side[i + 1]) ? [row + side[i + 1], -w * 1.22] : [null, null];
}

// ---------------------------------------------------------------- 4. one start
const list = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ve ${a[a.length - 1]}`);
export const names = L => list(L.map(m => m.name));
/** Who is still on the way to the belt. */
export const waitingFor = members => members.filter(m => num(m.trip.stage) < num('belted'));
/** "Ayşe güvenlikte", "Ayşe ve Can güvenlikte, Ece check-in'de" */
export function waitText(L) {
  const by = new Map(); for (const m of [...L].sort((a, b) => num(b.trip.stage) - num(a.trip.stage))) { const w = m.trip.stage === 'seated' ? 'kemerini bağlıyor' : WHERE[m.trip.stage]; by.set(w, [...(by.get(w) || []), m]); }
  return [...by].map(([w, a]) => `${names(a)} ${w}`).join(', ');
}
/**
 * My belt is fastened. waited: seconds since then; go: I pressed "Beklemeden uç"; linking: the connection is only being made (after loading the page again).
 * absent: friends of this flight whose line has broken (stillExpected): the aircraft does not leave without them by itself, but I need not wait either.
 * start: the doors close now;  waiting: the ones we wait for;  may: "Beklemeden uç" is offered.
 */
export function mayStart({ members, absent = [], waited = 0, go = false, linking = false }) {
  const air = members.some(m => m.trip.stage === 'fly'), L = waitingFor(members);
  const start = air || go || (!L.length && !absent.length && !(linking && waited < 6)); return { start, waiting: start ? [] : L, absent: start ? [] : absent, may: !start && ((L.length > 0 && waited >= PATIENCE) || (absent.length > 0 && waited >= 3)) };
}
/**
 * gone: [{ name, trip, at, why }] who has disappeared, `at` in seconds, `why` as in js/net/link.js: 'silent' his line broke, 'line' mine did, 'bye' he closed the page (or is loading it again: a few seconds are his).
 * Those the aircraft still expects: same flight, on the ground, not back again under another page.
 */
export function stillExpected(me, gone, peers, now) {
  return gone.filter(g => g.trip?.who && g.trip.who !== me.who && g.trip.flight === me.flight && g.trip.dep === me.dep && num(g.trip.stage) < num('fly') && now - g.at < (g.why === 'bye' ? RELOAD : 600) && !peers.some(p => p.trip?.who === g.trip.who));
}
export const RELOAD = 25;
/** "Ece'nin", "Can'ın", "Ayşe'nin", "Umut'un" */
export function ofName(name) {
  const v = /[aeıioöuüâîû](?=[^aeıioöuüâîû]*$)/.exec(String(name).toLocaleLowerCase('tr'))?.[0]; if (!v) return `${name}'nin`;
  const k = /[aıâ]/.test(v) ? 'ı' : /[eiî]/.test(v) ? 'i' : /[ouû]/.test(v) ? 'u' : 'ü'; return `${name}'${/[aeıioöuüâîû]$/i.test(String(name).toLocaleLowerCase('tr')) ? 'n' : ''}${k}n`;
}
export function absentText(L) {
  if (!L.length) return ''; if (L.some(g => g.why === 'line')) return 'Bağlantın koptu'; const a = L.filter(g => g.why !== 'bye'), b = L.filter(g => g.why === 'bye'), out = [];
  if (a.length) out.push(`${list(a.map((g, i) => (i < a.length - 1 ? g.name : ofName(g.name))))} bağlantısı koptu`); if (b.length) out.push(`${list(b.map(g => g.name))} sayfadan çıktı`); return out.join(', ');
}

// ---------------------------------------------------------------- 5. one flight
/** Second of the flight at which the friend who is furthest ahead is now; -1 when nobody is in the air. */
export function groupTime(members, now) { let t = -1; for (const m of members) if (m.trip.stage === 'fly') t = Math.max(t, Math.min(FLIGHT_END, m.trip.t + Math.max(0, now - m.at))); return t; }
/** The next moment of my own flight. t: where it would be by my own clock, dt: seconds since the last one. */
export function catchUp(t, target, dt) {
  const behind = target - t; if (behind <= 0.12) return { t, jump: false };
  if (behind > HURRY) return { t: target, jump: true };
  return { t: t + Math.min(behind, dt * Math.min(0.8, 0.25 + behind * 0.15)), jump: false };
}

// ---------------------------------------------------------------- 6. skipping only together
/** n of m want to skip; all: we land. Those who have landed have agreed, those who are not in the air are not asked. */
export function skipState(want, members) { const L = members.filter(m => m.trip.stage === 'fly'), n = (want ? 1 : 0) + L.filter(m => m.trip.skip).length; return { n, m: L.length + 1, all: want && n === L.length + 1, others: L.filter(m => m.trip.skip) }; }

// ---------------------------------------------------------------- 7. the ride
/** Shared by those who are online and have not gone to the city in another way. */
export const taxiShare = (price, members) => Math.round(price * 100 / (1 + members.filter(m => m.trip.stage !== 'city' || m.trip.via === 'taxi').length)) / 100;
export function goneText(members) {
  const L = members.filter(m => m.trip.stage === 'city'), a = L.filter(m => m.trip.via === 'taxi'), b = L.filter(m => m.trip.via === 'rer'), out = [];
  if (a.length) out.push(`${names(a)} taksiyle gitti.`); if (b.length) out.push(`${names(b)} trenle gitti.`); const c = L.filter(m => !m.trip.via); if (c.length) out.push(`${names(c)} Paris'te.`); return out.join(' ');
}

/** Eight places around the one where everybody comes out, to the right and ahead, so that nobody stands in somebody else and the first one sees the next two; the group counted by page id. */
export const SIDE = [[0, 0], [0.6, 1.7], [-0.6, 1.7], [1.3, 0.4], [-1.3, 0.4], [0, 3.2], [1.5, 2.6], [-1.5, 2.6]];
export const orderOf = (me, members) => [me.id, ...members.map(m => m.id)].map(String).sort().indexOf(String(me.id));
export const sideSpot = (at, i) => { const [r, f] = SIDE[i % SIDE.length], c = Math.cos(at.yaw), s = Math.sin(at.yaw); return { x: at.x - c * r + s * f, z: at.z + s * r + c * f }; };

// ---------------------------------------------------------------- 8. late, lost, thrown out
const PLACE = { board: 'seat', seated: 'seat', belted: 'seat', fly: 'air', landed: 'hall', hall: 'hall', city: 'city' }, FAR = ['seat', 'air', 'hall', 'city'];
const step = s => (num(s) < 4 ? 0 : num(s) < 7 ? 1 : s === 'fly' ? 2 : s === 'landed' ? 3 : s === 'hall' ? 4 : 5);
/** Is this friend so far ahead that I do not get to him by simply going on? In the same terminal: no. I sit and they take off: fastening the belt is enough. */
export function isAhead(stage, his) {
  const a = step(stage), b = step(his); if (b <= a) return false;
  if (a === 1 && b === 2) return stage === 'board'; if (a === 2 && b === 3) return false; return true;
}
/** Where I have to go to be with them: { place: 'seat' | 'air' | 'hall' | 'city', who: [members] }, or null. Where most of them are; if equal, where I am first. */
export function whereTo(stage, members) {
  const by = {}; for (const m of members) if (isAhead(stage, m.trip.stage)) (by[PLACE[m.trip.stage]] ||= []).push(m);
  let best = null; for (const p of FAR) if (by[p] && (!best || by[p].length > best.who.length)) best = { place: p, who: by[p] }; return best;
}
export function callText({ place, who }) {
  const n = names(who); return place === 'seat' ? `${n} uçakta seni bekliyor` : place === 'air' ? `${n} havada, Paris yolunda` : place === 'hall' ? `${n} varış salonunda seni bekliyor` : `${n} Paris'te seni bekliyor`;
}
/** The formalities that are missing on my way there, in order: 'checkin' 'bag' 'passport' 'security' 'flight' 'claim'. */
export function missing(s, place) {
  const st = stageOf(s), L = [], has = s.bag?.some(b => b.id === 'valiz');
  if (!s.trip) {
    if (!s.ticket?.checkedIn) { L.push('checkin'); if (has) L.push('bag'); }
    if (s.zone !== 'airside') { if (s.zone !== 'after_passport') L.push('passport'); L.push('security'); }
  }
  if ((place === 'hall' || place === 'city') && num(st ?? 'checkin') < num('landed')) L.push('flight');
  if (place === 'city' && (s.trip?.hold ? !s.trip.claimed : !s.trip && (s.ticket?.bagMode === 'hold' || L.includes('bag')))) L.push('claim'); return L;
}
/** The one line that says what was done for me. */
export function doneText(L, { seat, place } = {}) {
  const a = []; if (L.includes('checkin')) a.push('check-in yapıldı'); if (L.includes('bag') && !L.includes('claim')) a.push('valizin teslim edildi'); if (L.includes('passport')) a.push('pasaport ve güvenlikten geçtin'); else if (L.includes('security')) a.push('güvenlikten geçtin');
  if (L.includes('claim')) a.push('valizin yanında'); if (place === 'hall') a.push('valizini banttan al'); if (seat && (place === 'seat' || place === 'air')) a.push(`koltuğun ${seat}`);
  const t = a.join(', '); return t ? t[0].toLocaleUpperCase('tr') + t.slice(1) + '.' : '';
}

// ---------------------------------------------------------------- 3. who is drawn
/** Two people in the aircraft see each other when they are in it at the same time: both at the gate, both in the air, both after landing. Whoever sits is seen across the moments in between. */
export function seesInPlane(mine, his) {
  if (ON_GROUND.has(mine)) return ON_GROUND.has(his) || (his === 'fly' && mine !== 'board'); if (mine === 'fly') return SITS.has(his) || his === 'fly' || his === 'landed'; return his === 'landed' || his === 'fly';
}
