// What the named people remember of the player: limited, visible, deletable. Kept only in this browser under its own key,
// apart from the player's save (G.s) and from the state of the world. No DOM here; the clock and the storage can be replaced for tests.
const KEY = 'ts3d.npcmem.v1';
export const LIMITS = { facts: 12, factLen: 100, summary: 400, days: 30 };
const DAY = 86400000;

let now = () => Date.now(), store = null, data = null, on = true, epoch = 0;
const storage = () => { if (store) return store; try { return globalThis.localStorage; } catch (e) { return null; } };
/** Tests: replace the clock and the storage, and forget what was read. */
export function configure(o = {}) { if (o.now) now = o.now; if ('storage' in o) store = o.storage; data = null; }

/** Take out what looks like personal data (e-mail, phone, card, IBAN, links). Used before storing and before sending. */
export function scrub(s) {
  return String(s ?? '')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[silindi]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[silindi]')
    .replace(/\bTR\s?\d{2}(?:\s?\d){10,24}\b/gi, '[silindi]')
    .replace(/\+?\d(?:[\s().-]*\d){7,}/g, m => (/^1\d{3}\s?-?\s?(?:1\d|20)\d\d$/.test(m) ? m : '[silindi]'));   // "1806-1836" is not a phone number
}
const tidy = (s, n) => { const t = scrub(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

function load() {
  if (data) return data;
  try { data = JSON.parse(storage()?.getItem(KEY) || 'null'); } catch (e) { data = null; }
  if (!data || data.v !== 1 || typeof data.npcs !== 'object' || !data.npcs) data = { v: 1, npcs: {} };
  prune(); return data;
}
function prune() {
  const old = now() - LIMITS.days * DAY; let hit = false;
  for (const [id, m] of Object.entries(data.npcs)) {
    if (!m || !Array.isArray(m.facts) || !(m.last > old)) { delete data.npcs[id]; hit = true; continue; }
    const keep = m.facts.filter(f => f && typeof f.t === 'string' && f.at > old); if (keep.length !== m.facts.length) { m.facts = keep; hit = true; }
    if (m.summary && !(m.summaryAt > old)) { m.summary = ''; hit = true; }
    if (m.name && !(m.nameAt > old)) { m.name = ''; hit = true; }
    for (const k of ['topic', 'order']) if (m[k] && !(m[k + 'At'] > old)) { m[k] = ''; hit = true; }
  }
  if (hit) write();
}
function write() {
  const s = storage(); if (!s) return;
  try { if (Object.keys(data.npcs).length) s.setItem(KEY, JSON.stringify(data)); else s.removeItem(KEY); } catch (e) { /* storage may be full or refused */ }
}

// the game open in a second tab: what is deleted there must not be written back from here
globalThis.addEventListener?.('storage', e => {
  if (e.key !== KEY && e.key !== null) return;
  const had = Object.keys(data?.npcs || {}); data = null; load(); if (had.some(id => !data.npcs[id])) epoch++;
});

export const enabled = () => on;
/** Switching the memory off also deletes what was kept. */
export function setEnabled(v) { on = !!v; if (on) load(); else forgetAll(); }   // load() drops what has expired, so old notes go as soon as the game opens
/** Changes with every deletion: a summary that was still being written must not bring a deleted memory back. */
export const stamp = () => epoch;
/** { name, facts: [text], summary, n, last } or null. Expired notes are gone. */
export function recall(id) {
  if (!on) return null; load(); prune();
  const m = data.npcs[id]; if (!m) return null;
  return { name: m.name || '', facts: m.facts.map(f => f.t), summary: m.summary || '', topic: m.topic || '', order: m.order || '', n: m.n || 1, last: m.last };
}
const blank = () => ({ facts: [], summary: '', summaryAt: 0, name: '', nameAt: 0, topic: '', order: '', n: 0, last: 0 });
/** Write at the end of a conversation. note: { facts?: [text], summary?, name?, topic?, order?, visit? } */
export function remember(id, note = {}) {
  if (!on || !id) return; load();
  const m = data.npcs[id] || (data.npcs[id] = blank()), at = now();
  if (note.visit) m.n++;
  m.last = at;
  for (const raw of note.facts || []) {
    const t = tidy(raw, LIMITS.factLen); if (!t || t.includes('[silindi]')) continue;
    m.facts = m.facts.filter(f => f.t !== t); m.facts.push({ t, at });
  }
  if (m.facts.length > LIMITS.facts) m.facts.splice(0, m.facts.length - LIMITS.facts);
  if (note.name) { m.name = tidy(note.name, 24); m.nameAt = at; }
  if (typeof note.summary === 'string' && note.summary.trim()) { m.summary = tidy(note.summary, LIMITS.summary); m.summaryAt = at; }
  if (note.topic) { m.topic = tidy(note.topic, 60); m.topicAt = at; }
  if (note.order) { m.order = tidy(note.order, 60); m.orderAt = at; }
  prune(); write();
}
/** Called by the café when something was ordered: the barista may mention it next time. */
export function rememberOrder(id, text) { const t = tidy(text, 60); if (!t) return; if (on && id && !visit.has(id)) visit.set(id, !!recall(id)); remember(id, { order: t, facts: [`Sipariş etti: ${t}`] }); }
// Orders of the visit that is still going on: id -> had the two met before it. "Last time …" must not be said about the cup the player is still holding.
const visit = new Map();
/** The player has left: what was ordered belongs to "last time" from now on. */
export const endVisit = () => visit.clear();
/** What a greeting may refer to: recall() without the order of this very visit, and null when the two had never met before it. */
export function past(id) { const m = recall(id); return !m || !visit.has(id) ? m : visit.get(id) ? { ...m, order: '' } : null; }
export function forget(id) { load(); delete data.npcs[id]; epoch++; write(); }
export function forgetAll() { data = { v: 1, npcs: {} }; epoch++; write(); }
export function countAll() { if (!on) return 0; load(); prune(); return Object.keys(data.npcs).length; }
