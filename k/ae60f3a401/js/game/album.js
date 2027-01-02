// The photo album. Two halves, kept apart on purpose:
//   what a picture is about (caption, place, hour, what is in the frame, camera settings) lives in the save: G.s.album
//   the pixels stay in this browser: IndexedDB { k, thumb: data URL, full: JPEG blob }. They never travel to the cloud copy.
// Where IndexedDB is refused (private windows, blocked storage) the game goes on: small pictures go to localStorage as in the
// first version of the album, full-size ones live until the page is closed, and onTrouble() listeners are told once.
import { G, changed } from './state.js';

const KEY = 'ts3d.photos.v1', WAIT = 'ts3d.photos.wait', LS_MAX = 18, DB = 'ts3d.album', STORE = 'img';
export const ALBUM_MAX = 60;

const thumbs = new Map();       // k -> data URL, every picture that can be shown
const fulls = new Map();        // k -> Promise<Blob>: still being made or stored, or not storable
const gone = new Set();         // deleted while its picture was still being written
const taken = new Set(), trouble = new Set();
let db = null, told = false;

// ---------------------------------------------------------------- the first version's storage: read always, written only as a fallback
let small = null;
function legacy() {
  if (small) return small;
  try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); small = Array.isArray(a) ? a.filter(e => e && e.k && typeof e.img === 'string') : []; } catch (e) { small = []; }
  return small;
}
function legacyStore() {
  for (let tries = 0; tries < 4; tries++) {
    try { localStorage.setItem(KEY, JSON.stringify(small)); return true; } catch (e) { if (small.length > 4) small.splice(0, 2); else return false; }
  }
  return false;
}
function keepSmall(k, img) { const a = legacy(); if (a.some(e => e.k === k)) return true; a.push({ k, img }); while (a.length > LS_MAX) a.shift(); return legacyStore(); }

// ---------------------------------------------------------------- small pictures on their way to IndexedDB
// The save knows a new picture at once, but making and storing the full-size file takes a moment. If the page is closed in
// that moment the small picture is still here, and the next visit moves it into the album.
function waiting() { try { const a = JSON.parse(localStorage.getItem(WAIT) || '[]'); return Array.isArray(a) ? a.filter(e => e && e.k && typeof e.img === 'string') : []; } catch (e) { return []; } }
function setWaiting(a) { try { if (a.length) localStorage.setItem(WAIT, JSON.stringify(a)); else localStorage.removeItem(WAIT); } catch (e) { /* full or refused: the picture is only less well protected */ } }
const hold = (k, img) => setWaiting([...waiting().filter(e => e.k !== k), { k, img }].slice(-6));
const letGo = k => { const a = waiting(); if (a.some(e => e.k === k)) setWaiting(a.filter(e => e.k !== k)); };
async function recover() {
  for (const { k, img } of left) {
    if (gone.has(k)) { letGo(k); continue; }
    try {
      if (!db) throw new Error('kapalı');
      await tx('readwrite', st => new Promise((res, rej) => { const g = st.get(k); g.onerror = () => rej(g.error); g.onsuccess = () => { if (!g.result) st.put({ k, thumb: img, full: null }); res(); }; }));
      letGo(k);
    } catch (e) { if (keepSmall(k, img)) letGo(k); }
  }
}
const left = waiting(); for (const e of left) thumbs.set(e.k, e.img);

// ---------------------------------------------------------------- IndexedDB
const done = rq => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
/** Run fn(store) in a transaction; resolves when the data is really on the disk. */
function tx(mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode); let out;
    t.oncomplete = () => res(out); t.onabort = t.onerror = () => rej(t.error || new Error('album: yazılamadı'));
    Promise.resolve(fn(t.objectStore(STORE))).then(v => { out = v; }, rej);
  });
}
async function open() {
  try {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE, { keyPath: 'k' });
    db = await Promise.race([done(rq), new Promise((_, rej) => setTimeout(() => rej(new Error('album: IndexedDB yanıt vermedi')), 8000))]);
    db.onversionchange = () => { db.close(); db = null; };
    // only the small pictures are read at the start; a full one is read when it is opened
    await tx('readonly', st => new Promise((res, rej) => {
      const c = st.openCursor(); c.onerror = () => rej(c.error);
      c.onsuccess = () => { const r = c.result; if (!r) return res(); if (!thumbs.has(r.key) && !gone.has(r.key)) thumbs.set(r.key, r.value.thumb); r.continue(); };
    }));
  } catch (e) { console.warn('albüm: IndexedDB kullanılamıyor', e?.message || e); db = null; }
  changed('album');
}
/** Resolves when the stored pictures are known (also when storage is refused). */
export const albumReady = open();
albumReady.then(recover);

function report(kind) { if (told) return; told = true; for (const f of trouble) f(kind); }
async function write(k, thumb, blob) {
  fulls.set(k, blob); const full = await blob; await albumReady;
  if (gone.has(k)) return;
  try {
    if (!db) throw new Error('kapalı');
    await tx('readwrite', st => done(st.put({ k, thumb, full })));
    letGo(k); fulls.delete(k); if (gone.has(k)) await tx('readwrite', st => done(st.delete(k)));
  } catch (e) { const ok = keepSmall(k, thumb); letGo(k); report(ok ? 'small' : 'session'); }
}

// ---------------------------------------------------------------- pictures
let pending = null;             // the full-size frame behind the next putImage(): { blob: Promise<Blob>, tag(k) }
/** The camera hands over the full-size picture just before the album entry is made (js/ui/photo.js). */
export function expect(p) { pending = p; }
/** Keep a picture. Without a pending full-size frame the small one is all there is. Returns keys dropped to make room (none any more: a full album refuses). */
export function putImage(k, dataUrl) {
  thumbs.set(k, dataUrl); gone.delete(k); hold(k, dataUrl);
  const p = pending; pending = null; p?.tag?.(k);
  write(k, dataUrl, Promise.resolve(p?.blob).catch(() => null).then(b => b || toBlob(dataUrl)));
  return [];
}
/** A data URL as a blob, without fetch (the page may not be allowed to use it). */
function toBlob(url) {
  const [h, b] = url.split(','), s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return new Blob([a], { type: h.slice(5).split(';')[0] });
}
/** The small picture as a data URL, or null when this browser does not have it. */
export const getImage = k => thumbs.get(k) || legacy().find(e => e.k === k)?.img || null;
/** The full-size JPEG, or the small one when that is all there is, or null. */
export async function getFull(k) {
  if (fulls.get(k)) return fulls.get(k);
  await albumReady;
  if (db) { try { const r = await tx('readonly', st => done(st.get(k))); if (r?.full) return r.full; } catch (e) { /* fall through to the small one */ } }
  const t = getImage(k); return t ? toBlob(t) : null;
}
export function dropImage(k) {
  thumbs.delete(k); fulls.delete(k); gone.add(k); letGo(k);
  const a = legacy(), i = a.findIndex(e => e.k === k); if (i >= 0) { a.splice(i, 1); legacyStore(); }
  albumReady.then(() => db && tx('readwrite', st => done(st.delete(k)))).catch(e => console.warn('albüm: silinemedi', e));
}
export function wipeImages() {
  for (const k of [...thumbs.keys(), ...fulls.keys()]) gone.add(k);
  thumbs.clear(); fulls.clear(); small = []; try { localStorage.removeItem(KEY); localStorage.removeItem(WAIT); } catch (e) { /* ignore */ }
  albumReady.then(() => db && tx('readwrite', st => done(st.clear()))).catch(e => console.warn('albüm: silinemedi', e));
}

// ---------------------------------------------------------------- the album as other parts of the game see it (tasks, the later feed)
/** An entry: { k, id, n, city, day, min, cap?, scene?, district?, place?, view?: [{ k:'landmark'|'npc'|'food'|'poi', id, n, d, pal? }], out?, cam?: { zoom, fov, ev, roll, look, w, h } } */
export const album = {
  max: ALBUM_MAX,
  /** Newest first. */
  list: () => G.s.album.slice().reverse(),
  get: k => G.s.album.find(a => a.k === k) || null,
  get full() { return G.s.album.length >= ALBUM_MAX; },
  thumb: getImage, picture: getFull, ready: albumReady,
  caption(k, text) { const a = album.get(k); if (!a) return false; a.cap = String(text).replace(/\s+/g, ' ').trim().slice(0, 90); changed('album'); return true; },
  remove(k) { const i = G.s.album.findIndex(a => a.k === k); if (i < 0) return false; G.s.album.splice(i, 1); dropImage(k); changed('album'); return true; },
  /** fn(entry) after a photo was taken. Returns the unsubscribe function. */
  onTaken(fn) { taken.add(fn); return () => taken.delete(fn); },
  /** fn('small' | 'session') once, when full-size pictures cannot be kept beyond this visit. */
  onTrouble(fn) { trouble.add(fn); return () => trouble.delete(fn); },
};
export function announce(entry) { for (const f of taken) { try { f(entry); } catch (e) { console.error(e); } } changed('photo'); }
