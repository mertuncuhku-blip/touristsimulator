// What one page tells the others about its player, and the cleaning of what comes back. Pure functions: no DOM, no three.js (test/unit_net.mjs runs them in Node).
//
//   encode(state) -> object | null   short keys, rounded numbers, never more than 3 900 bytes of JSON (the oldest chat lines go first); null while there is no scene or position yet
//   decode(raw)   -> state | null    raw is UNTRUSTED: every field is checked by type, range, length and list, unknown fields are dropped; never throws.
//                                    A wrong name, body, scene or position makes the whole state null; any other wrong field falls back to its default.
//   state = {
//     v: 1,
//     name        1..18 characters
//     body, look  a name of js/gfx/human/cast.js (or its avatar file) and 0 (own clothes) .. number of its `looks`
//     scene       from SCENES (more with allow({ scenes }));   place: id of the interior the player is in, or null on the street
//     x, z, y     metres in the frame of the interior, or of the scene on the street; y is null when it is simply the ground
//     yaw         radians, -PI..PI, 0 looks at +Z
//     act         idle | walk | run | sit | phone | photo | drink | eat
//     seat        id of the seat (world.seats[i].id) or null;   item: what is in the hand (ITEMS) or null
//     emote       { n, kind } or null: a new n is a new gesture (nextN), kind is the clip to play (EMOTES)
//     chat        [{ n, text }], the last 4 lines, n rising (addLine writes them, lineReader reads them)
//     day, min    the player's own clock (min: whole minutes, 0..1439)
//     trip        only there while he flies with friends (js/game/group_rules.js): { flight 'AK 1829', dep (minutes since day 1, whole), stage (TRIP_STAGES), seat '7B' or null,
//                 t (seconds in the air, 0..200), skip (0 | 1: wants to skip the flight), who (8 letters: the same person after loading the page again), via: null | 'taxi' | 'rer' }
//     seen        the sender's Date.now() when this state was taken, filled in by link.js: for playing two samples back with their true distance in time
//   }
// Texts stay plain text (`<b>` arrives as `<b>`): show them with textContent, in an element with dir="auto".
import { CAST } from '../gfx/human/cast.js';

export const MAX_BYTES = 3900, MAX_NAME = 18, MAX_TEXT = 120, MAX_LINES = 4;
export const ACTS = ['idle', 'walk', 'run', 'sit', 'phone', 'photo', 'drink', 'eat'];
/** Gestures: clips that both clip libraries of the people have (assets/models/people/anim_m, anim_f). */
export const EMOTES = new Set(['wave', 'wave_2', 'clap', 'cheer', 'nod', 'shake_head', 'laugh', 'shrug', 'think', 'point_left', 'point_right']);
/** In the hand: js/gfx/food.js and the props of js/gfx/human/props.js. */
export const ITEMS = new Set(['espresso', 'creme', 'kruvasan', 'ekler', 'tart', 'makaron', 'portakal', 'su', 'cup', 'glass', 'croissant', 'phone', 'phone_ear', 'camera', 'pad', 'trolley', 'suitcase']);
export const SCENES = new Set(['saw', 'aircraft', 'arrivals', 'stub', 'ams_centrum', 'ams_museum', 'cph_centrum', 'bru_centre', 'ber_mitte', 'par_louvre', 'par_eiffel', 'par_etoile', 'mall', 'hotel', 'cafe', 'depot', 'cafe_px']);
/** Bodies and how many other clothes each has. */
export const BODIES = new Map();
for (const id in CAST) BODIES.set(id, CAST[id].looks?.length || 0);
for (const id in CAST) if (!BODIES.has(CAST[id].avatar)) BODIES.set(CAST[id].avatar, CAST[id].looks?.length || 0);
/** Lets more ids through: allow({ scenes: Object.keys(E.scenes), items: [...] }). */
export function allow({ scenes = [], items = [], emotes = [] } = {}) {
  const ok = id => typeof id === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(id);
  for (const [set, ids] of [[SCENES, scenes], [ITEMS, items], [EMOTES, emotes]]) for (const id of ids) if (ok(id)) set.add(id);
}

// ---------------------------------------------------------------- text
// Gone for good: control, bidirectional and other invisible characters, private use, lone halves, letters that show nothing. (No lookbehind here: old phones refuse the whole file.)
const DROP = /(?![\u200c\u200d])\p{Cf}|(?!\s)\p{Cc}|[\p{Cs}\p{Co}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufdd0-\ufdef\ufffe\uffff\u{e0100}-\u{e01ef}]/gu;
const JOIN = /[\u200c\u200d]+/g, VARIANT = /[\ufe00-\ufe0f]+/g, PILE = /(\p{M}{3})\p{M}+/gu;
const PICTURE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]$/u, PICTURE_NEXT = /^\p{Extended_Pictographic}/u, KEYCAP = /[\p{Extended_Pictographic}0-9#*]$/u;
const NEEDS_JOINER = /^[\u0600-\u0dff\u1000-\u109f\u1780-\u17ff]$/;                       // Arabic, the scripts of India, Burmese, Khmer
/** One line of plain text: at most `max` characters, nothing invisible, no piles of accents, single spaces. */
export function cleanText(s, max = MAX_TEXT) {
  if (typeof s !== 'string' || !s) return '';
  // everything that goes, goes first, and what is left is composed again, so that a text cleaned twice is the same text. Joiners and variation selectors stay only where they belong:
  // inside a composed emoji, or in a script that writes with them
  s = s.slice(0, max * 8).replace(DROP, '').normalize('NFC').replace(PILE, '$1').replace(VARIANT, (m, i, all) => (KEYCAP.test(all.slice(Math.max(0, i - 2), i)) ? m[0] : ''));
  s = s.replace(JOIN, (m, i, all) => ((PICTURE.test(all.slice(Math.max(0, i - 2), i)) && PICTURE_NEXT.test(all.slice(i + m.length, i + m.length + 2))) || (NEEDS_JOINER.test(all[i - 1] || '') && NEEDS_JOINER.test(all[i + m.length] || '')) ? m[0] : ''));
  s = s.replace(/\s+/g, ' ').normalize('NFC').replace(PILE, '$1').trim();
  const c = Array.from(s); return c.length > max ? c.slice(0, max).join('').replace(/[\u200c\u200d\s]+$/, '') : s;
}
/** A nickname, or '' when nothing readable is left. */
export function cleanName(s) { const n = cleanText(s, MAX_NAME); return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(n) ? n : ''; }

// ---------------------------------------------------------------- numbers and lists
const num = (v, lo, hi) => (typeof v === 'number' && v >= lo && v <= hi ? v : null);        // NaN fails both comparisons
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v + 0 : null);      // + 0: no minus zero
const cm = v => (v === null ? null : Math.round(v * 100) / 100 + 0);
const has = (set, v) => (typeof v === 'string' && set.has(v) ? v : null);
const ID = /^[A-Za-z0-9][\w:.|-]{0,47}$/, id = v => (typeof v === 'string' && ID.test(v) ? v : null);
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const FAR = 20000, N_MAX = 1e12, T_MAX = 1e13, TAU = Math.PI * 2;
const turn = v => { const a = v - TAU * Math.round(v / TAU); return Math.max(-3.141, Math.min(3.141, Math.round(a * 1000) / 1000)) + 0; };

export const TRIP_STAGES = ['checkin', 'passport', 'security', 'gate', 'board', 'seated', 'belted', 'fly', 'landed', 'hall', 'city'], TRIP_VIA = ['taxi', 'rer'];
/** The journey, as a list of eight on the wire. One wrong part and there is none. */
function tripOf(a) {
  if (!Array.isArray(a) || a.length !== 8) return null; const [flight, dep, st, seat, t, skip, who, via] = a, stage = TRIP_STAGES[int(st, 0, TRIP_STAGES.length - 1)], T = num(t, 0, 200);
  if (typeof flight !== 'string' || !/^[A-Z]{2} \d{1,4}$/.test(flight) || int(dep, 0, 1e8) === null || !stage || T === null || (skip !== 0 && skip !== 1) || typeof who !== 'string' || !/^[a-z0-9]{8}$/.test(who)) return null;
  if (seat !== 0 && !(typeof seat === 'string' && /^([1-9]|[12]\d)[A-F]$/.test(seat))) return null; if (int(via, 0, TRIP_VIA.length) === null) return null;
  return { flight, dep: dep + 0, stage, seat: seat || null, t: Math.round(T * 10) / 10 + 0, skip: skip + 0, who, via: TRIP_VIA[via - 1] || null };
}
const tripList = t => (t && typeof t === 'object' ? [t.flight, t.dep, TRIP_STAGES.indexOf(t.stage), t.seat || 0, t.t || 0, t.skip ? 1 : 0, t.who, TRIP_VIA.indexOf(t.via) + 1] : null);

/** The one set of checks for both directions; g(field) gives the raw value, line(entry) the two parts of a chat line or a gesture. */
function check(g, pair) {
  const name = cleanName(g('name')), body = has(BODIES, g('body')), scene = has(SCENES, g('scene')), x = num(g('x'), -FAR, FAR), z = num(g('z'), -FAR, FAR);
  if (!name || !body || !scene || x === null || z === null) return null;
  const e = pair(g('emote')), en = e && int(e[0], 1, N_MAX), ek = e && has(EMOTES, e[1]), yaw = num(g('yaw'), -1000, 1000), min = num(g('min'), 0, 1440);
  const chat = [], raw = g('chat'); let last = Infinity;
  if (Array.isArray(raw)) {
    // from the newest line back; only a handful is ever looked at, whatever the length
    const L = raw.slice(-2 * MAX_LINES).map(pair).filter(l => l && int(l[0], 1, N_MAX) !== null).sort((a, b) => b[0] - a[0]);
    for (const [n, t] of L) { if (chat.length >= MAX_LINES) break; if (n >= last) continue; const text = cleanText(t); if (text) { chat.unshift({ n, text }); last = n; } }
  }
  const trip = tripOf(g('trip'));
  return {
    v: 1, name, body, look: int(g('look'), 0, BODIES.get(body)) ?? 0, scene, place: id(g('place')), x: cm(x), z: cm(z), y: cm(num(g('y'), -200, 1000)), yaw: yaw === null ? 0 : turn(yaw),
    act: ACTS.includes(g('act')) ? g('act') : 'idle', seat: id(g('seat')), item: has(ITEMS, g('item')), emote: en !== null && ek ? { n: en, kind: ek } : null, chat,
    day: int(g('day'), 1, 100000) ?? 1, min: min === null ? 0 : Math.floor(min) % 1440 + 0, seen: int(g('seen'), 0, T_MAX) ?? 0, ...(trip ? { trip } : {}),
  };
}

const KEY = { v: 'v', name: 'n', body: 'b', look: 'l', scene: 's', place: 'p', x: 'x', z: 'z', y: 'y', yaw: 'r', act: 'a', seat: 'q', item: 'i', emote: 'e', chat: 'c', day: 'd', min: 'm', seen: 't', trip: 'j' };
const arr = v => (Array.isArray(v) && v.length === 2 ? v : null);
export function decode(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || own(raw, 'v') !== 1) return null;
    return check(k => own(raw, KEY[k]), arr);
  } catch (e) { return null; }                                // an object that defends itself (getters, proxies)
}
export function encode(state, max = MAX_BYTES) {
  const s = state && check(k => (k === 'name' ? cleanName(state.name) || 'Gezgin' : k === 'body' ? (BODIES.has(state.body) ? state.body : 'male_adult_02') : k === 'day' ? Math.floor(state.day) : k === 'trip' ? tripList(state.trip) : state[k]),
    v => (v && typeof v === 'object' ? [v.n, v.text ?? v.kind] : null));
  if (!s) return null;
  // what is at its default is left out
  const o = { v: 1, n: s.name, b: s.body, s: s.scene, x: s.x, z: s.z, r: s.yaw, d: s.day, m: s.min, t: s.seen };
  for (const [k, v] of [['l', s.look], ['p', s.place], ['q', s.seat], ['i', s.item]]) if (v) o[k] = v;
  if (s.y !== null) o.y = s.y; if (s.act !== 'idle') o.a = s.act; if (s.emote) o.e = [s.emote.n, s.emote.kind]; if (s.trip) o.j = tripList(s.trip);
  o.c = s.chat.map(l => [l.n, l.text]);
  while (o.c.length && bytes(o) > max) o.c.shift();
  if (!o.c.length) delete o.c;
  return o;
}
/** UTF-8 bytes of the JSON text. */
export const bytes = o => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)).length;

// ---------------------------------------------------------------- chat lines and gestures
// n: tenths of a second since 1 January 2026, and always higher than the one before. It goes on rising when the page is opened anew or the player goes offline and online again,
// and the lines of several people can be put in order by it.
const T0 = Date.UTC(2026, 0, 1);
export const nextN = (last = 0, now = Date.now()) => Math.max((last || 0) + 1, Math.floor((now - T0) / 100), 1);
/** Date.now() of the sender's clock for a line written with nextN. */
export const timeOfN = n => T0 + n * 100;
/** My own ring with one more line; the same array when nothing readable was typed. */
export function addLine(chat, text, now = Date.now()) {
  const t = cleanText(text), c = Array.isArray(chat) ? chat : []; if (!t) return c;
  return [...c.slice(1 - MAX_LINES), { n: nextN(c[c.length - 1]?.n, now), text: t }];
}
/** Reads somebody's ring: const read = lineReader(); read(state.chat) -> only the lines not given out before, oldest first, whatever comes twice, late or in a mess. */
export function lineReader() {
  let last = 0;
  return chat => { const out = []; for (const l of chat || []) if (l.n > last) { out.push(l); last = l.n; } return out; };
}
