// Game state, save/load, money ledger and needs. No DOM and no three.js here.
import { clamp } from '../core/util.js';
import { ITEMS } from '../data/flights.js';
import { cloud, cloudPush } from './cloud.js';

const SAVE_KEY = 'ts3d.save.v1', SET_KEY = 'ts3d.settings.v1';
const listeners = new Set();
/** Subscribe to state changes (HUD redraw, autosave). */
export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const changed = what => listeners.forEach(fn => { try { fn(what); } catch (e) { console.error(e); } });

export const settings = { quality: 'medium', lefty: false, sens: 1, music: true, ambience: true, effects: true, marker: true, invertY: false };
export function loadSettings() { try { Object.assign(settings, JSON.parse(localStorage.getItem(SET_KEY) || '{}')); } catch (e) { /* storage may be unavailable */ } }
export function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } changed('settings'); }

export function freshState(name = 'Gezgin') {
  return {
    v: 1, name, day: 1, min: 510,           // day 1, 08:30
    money: 700,
    needs: { food: 85, water: 90, energy: 100, hygiene: 100 },
    battery: 100,
    bag: [{ id: 'sandvic', n: 1 }, { id: 'su', n: 1 }, { id: 'telefon', n: 1 }, { id: 'cuzdan', n: 1 }, { id: 'pasaport', n: 1 }, { id: 'valiz', n: 1 }],
    ticket: null,      // { code, flight, dep(abs), price, counter, gate, checkedIn, seat, bagMode, missed }
    quest: 'pick_flight',
    scene: 'saw', pos: null, // { x, z, yaw, pitch } once the player has moved
    zone: 'landside',
    ledger: [{ day: 1, min: 510, t: 'Başlangıç bütçesi', a: 700 }],
    notifs: [], warned: {}, seen: {}, txn: 0,
    city: null,        // city code once abroad ('ams', ...); null in Türkiye
    photos: [],        // first photo of each place: { id, n, city, day }
    album: [],         // kept pictures: { k, id, n, city, day, min }; the images live in their own storage key (js/game/album.js)
    jobs: null,        // { key, list: [{ id, type, ..., state }] } offers of the day in this district
    job: null,         // the job being done: { id, step, t0 }
    room: null,        // hotel room: { scene, place, tier, name, until (abs min) }
    tour: false,       // the "ten places in five countries" award has been given
    inside: null,      // inside a building of a city: { kind, city, name, k, poi, place, from: { scene, x, z } } (js/flows/indoor.js)
    body: 0,           // which of the character presets the player is (js/gfx/people.js, PLAYER_LOOKS)
    wardrobe: [],      // bought clothes, shoes and bags (ids of js/data/wear.js)
    wear: {},          // what is worn: { top, bottom, shoes, bag }
  };
}
export const G = { s: freshState(), started: false };

export const absMin = (s = G.s) => (s.day - 1) * 1440 + s.min;
export function advance(mins) {
  const s = G.s; s.min += mins;
  while (s.min >= 1440) { s.min -= 1440; s.day++; changed('day'); }
}

// ---- money ----
/** Returns true and books the expense, or false if the balance is too low. Never goes negative. */
export function pay(amount, label) {
  const s = G.s; amount = Math.round(amount * 100) / 100;
  if (amount < 0 || s.money + 1e-9 < amount) return false;
  s.money = Math.round((s.money - amount) * 100) / 100; s.txn++;
  if (amount) s.ledger.push({ day: s.day, min: Math.floor(s.min), t: label, a: -amount });
  changed('money'); return true;
}
export function earn(amount, label) {
  const s = G.s; s.money = Math.round((s.money + amount) * 100) / 100; s.txn++;
  s.ledger.push({ day: s.day, min: Math.floor(s.min), t: label, a: amount }); changed('money');
}

// ---- bag ----
export const bagCount = id => G.s.bag.find(b => b.id === id)?.n || 0;
export function bagAdd(id, n = 1) { const b = G.s.bag.find(x => x.id === id); if (b) b.n += n; else G.s.bag.push({ id, n }); changed('bag'); }
export function bagRemove(id, n = 1) {
  const i = G.s.bag.findIndex(x => x.id === id); if (i < 0 || G.s.bag[i].n < n) return false;
  G.s.bag[i].n -= n; if (!G.s.bag[i].n) G.s.bag.splice(i, 1); changed('bag'); return true;
}
/** Apply an item's effect. Each need is changed independently. */
export function applyUse(use) {
  for (const k in use) { if (k === 'battery') G.s.battery = clamp(G.s.battery + use[k], 0, 100); else G.s.needs[k] = clamp(G.s.needs[k] + use[k], 0, 100); }
  changed('needs');
}
export function consume(id) {
  const it = ITEMS[id]; if (!it?.use || !bagRemove(id)) return false;
  applyUse(it.use); return true;
}

// ---- needs ----
// Change per game hour by activity. Separate rates for each need.
const RATES = {
  idle: { food: -3.0, water: -4.0, energy: -1.5, hygiene: -1.2 },
  walk: { food: -4.5, water: -6.0, energy: -4.0, hygiene: -2.0 },
  run: { food: -7.0, water: -11.0, energy: -10.0, hygiene: -4.0 },
  sit: { food: -2.6, water: -3.2, energy: +3.0, hygiene: -1.0 },
  travel: { food: -4.0, water: -5.0, energy: -2.0, hygiene: -1.5 },
  work: { food: -6.0, water: -7.0, energy: -8.0, hygiene: -4.0 },
  sleep: { food: -2.0, water: -2.5, energy: +12.5, hygiene: -0.8 },
};
/** Let `mins` game minutes pass doing `activity`. The only place where the clock and the needs move. */
export function passTime(mins, activity = 'idle') {
  if (!(mins > 0)) return;
  const s = G.s, r = RATES[activity] || RATES.idle, h = mins / 60;
  for (const k in r) s.needs[k] = clamp(s.needs[k] + r[k] * h, 0, 100);
  s.battery = clamp(s.battery - 2.2 * h, 0, 100);
  advance(mins);
}
export const canRun = () => G.s.needs.water >= 10 && G.s.needs.energy > 5;
/** Movement speed factor from energy (1 = normal). */
export const speedFactor = () => { const e = G.s.needs.energy; return e >= 30 ? 1 : 0.6 + 0.4 * (e / 30); };

// ---- notifications ----
export function notify(text, icon = '\uf0f3') {
  G.s.notifs.unshift({ day: G.s.day, min: Math.floor(G.s.min), text, icon }); if (G.s.notifs.length > 30) G.s.notifs.length = 30;
  changed('notif'); return text;
}

// ---- persistence ----
// Two games side by side: the player's own (solo), and the journey with friends of a link (brief 56). A journey carries the code of its room in `oda` and every code has a slot of its own, so that
// neither the solo game nor another link is ever touched. Only the solo game goes to the cloud. One browser may have the same link open in two tabs: the last one that was entered writes (holdRoom), the other keeps quiet.
const ROOM_KEY = 'ts3d.save.oda.v1:', TAB_KEY = 'ts3d.oda.tab:', ROOMS = 4, TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const good = s => !!s && s.v === 1 && typeof s.money === 'number';
export function holdRoom(code = G.s.oda) { try { localStorage.setItem(TAB_KEY + code, TAB); } catch (e) { /* storage may be unavailable */ } }
/** false: another tab of this browser has taken the journey over. */
export function roomIsMine() { try { return (localStorage.getItem(TAB_KEY + G.s.oda) || TAB) === TAB; } catch (e) { return true; } }
export const isTabKey = k => !!G.s.oda && k === TAB_KEY + G.s.oda;
/** The journey with friends that was begun with this code, or null. */
export function readRoomSave(code) { const s = read(ROOM_KEY + code) || (code && G.s.oda === code ? G.s : null); return good(s) && s.oda === code ? s : null; }
/** Every journey with friends that is kept here, the one that was played last first. */
export function roomSaves() {
  const L = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(ROOM_KEY)) { const s = readRoomSave(k.slice(ROOM_KEY.length)); if (s) L.push(s); } } } catch (e) { /* storage may be unavailable */ }
  return L.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}
export function wipeRoomSave(code) { try { localStorage.removeItem(ROOM_KEY + code); localStorage.removeItem(TAB_KEY + code); } catch (e) { /* ignore */ } }
/** The storage of a page is small: the last few journeys are kept. Returns the ones that were let go (their pictures belong to the caller); `code` stays in any case. */
export function trimRooms(code) { const old = roomSaves().filter(s => s.oda !== code).slice(ROOMS - 1); for (const s of old) wipeRoomSave(s.oda); return old; }
let lastSave = 0, between = 0;
/** While a journey is between two places nothing is written: the save keeps the last moment at which everything in it was true. Calls may be nested. */
export function holdSaves(on) { between = Math.max(0, between + (on ? 1 : -1)); }
export function save(force = false) {
  if (!G.started || between) return;
  const now = Date.now(); if (!force && now - lastSave < 1500) return; lastSave = now;
  G.s.savedAt = now;
  if (G.s.ledger.length > 300) G.s.ledger.splice(1, G.s.ledger.length - 300);   // keep the first line (starting budget) and the newest entries
  if (G.s.oda && !roomIsMine()) return;
  try { localStorage.setItem(G.s.oda ? ROOM_KEY + G.s.oda : SAVE_KEY, JSON.stringify(G.s)); } catch (e) { /* storage may be unavailable; the hot snapshot still holds the state */ }
  if (!G.s.oda) cloudPush(G.s, force);
}
/** The newest valid solo save among this browser, the reload snapshot and the cloud copy. */
export function readSave(hot) {
  const cand = [read(SAVE_KEY), hot?.save, cloud.remote].filter(s => good(s) && !s.oda);
  if (!cand.length) return null;
  cand.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  return cand[0];
}
/** The solo game only. */
export function wipeSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } cloud.remote = null; }
export function startWith(s) { G.s = Object.assign(freshState(), s); G.started = true; changed('all'); }
