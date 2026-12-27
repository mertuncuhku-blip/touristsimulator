// The carrier inside a Claude artifact: the capability `room` (window.claude.use('room')). The page cannot reach any other server there.
//   open(room, cb) -> { send(state), close() }        cb: see link.js
// Who gets in: signed-in members of the owner's organisation, and people the owner invited by name in the share menu. Everybody who is in may set presence, so all of it travels there;
// events (`emit`) are not used, because an invited friend may not be allowed to send them. A stand-in with the same rules for tests: test/lib/oda_taklidi.js.
// Players of one code meet in a named room. The platform may refuse named rooms, to everybody or to one viewer, or never answer: whoever is not let in waits in the lobby, the room of all
// who have the page open, with the code in his state (`g`); those in the named room look for him there, and as long as he is there their state goes to the lobby too.
const ANSWER = 90000, JOIN = 14000, PATIENCE = 60000, BRIEF = 2000;       // ms: use() may take a minute, join() ten seconds; how long a join is tried; a shorter break is not one
/** Codes that end it for this page load, and what the player is told. */
const FINAL = { not_granted: 'not_invited', revoked: 'not_invited', capability_disabled: 'no_carrier', capability_removed: 'no_carrier', transform_error: 'no_carrier' };
const wait = ms => new Promise(go => setTimeout(go, ms));
const within = (p, ms, code) => { let t; return Promise.race([p, new Promise((ok, no) => { t = setTimeout(() => no(Object.assign(new Error(code), { code })), ms); })]).finally(() => clearTimeout(t)); };

export const offered = () => typeof globalThis.window?.claude?.use === 'function';
/** The namespace, or null when this view cannot connect. The platform remembers the answer: asking early (when the panel is opened) saves the player the wait. */
export const ask = async () => { try { return (await window.claude.use('room')) || null; } catch (e) { return null; } };

export function open(room, cb) {
  let closed = false, ns = null, r = null, lobby = false, off = [], mine = null, main = null, side = null, edge = 0, opened = false;       // r: the room I am in; lobby: that is the lobby
  const aside = new Set();                                                            // peers of my code who wait in the lobby while I am in the named room
  const refuse = reason => { if (!closed) { end(); cb.refused(reason); } };
  const quiet = () => { off.forEach(f => { try { f(); } catch (e) { /* already gone */ } }); off = []; clearTimeout(edge); };

  /** My state in one room. Only what changed is sent, and null for a field that is gone; the platform merges, bundles and repeats by itself. */
  function place(to, more) {
    let sent = {}, over = false; const keys = new Set(), say = patch => Promise.resolve(to.presence(patch));
    function push() {
      if (over || !mine) return;
      const o = { ...mine, ...more }, patch = {};
      for (const k in o) { const j = JSON.stringify(o[k]); if (sent[k] !== j) { patch[k] = o[k]; sent[k] = j; keys.add(k); } }
      for (const k in sent) if (!(k in o)) { patch[k] = null; delete sent[k]; }
      if (Object.keys(patch).length) say(patch).catch(e => {
        if (over || FINAL[e?.code]) return;                                           // a final code also arrives at the listeners
        if (e?.code === 'invalid_argument') console.warn('çevrim içi: durum kabul edilmedi'); else { sent = {}; setTimeout(push, 1000); }
      });
    }
    return { push, clear() { over = true; const patch = {}; for (const k of keys) patch[k] = null; if (keys.size) say(patch).catch(() => {}); } };
  }
  const settle = () => { const need = !!r && aside.size > 0; if (need && !side) { side = place(ns, { g: room }); side.push(); } else if (!need && side) { side.clear(); side = null; } };

  const other = p => p.kind !== 'agent' && !p.sameTab, coded = p => p.presence?.g === room, ours = p => other(p) && (!lobby || coded(p));
  const who = p => ({ by: p.by ?? null, guest: !!p.guest, mine: !!p.isMe }), tell = p => cb.peer(p.peer, p.presence, who(p));
  /** Everybody who is here now: after a break the platform reports only what changed, and a friend who stood still did not. */
  const all = () => { r.peers().filter(ours).forEach(tell); if (!lobby) ns.peers().filter(p => aside.has(p.peer)).forEach(tell); };

  function listen() {
    const at = r;
    /** Every listener hears about the end; the first one acts on it. */
    const over = e => {
      if (closed || at !== r) return; quiet(); r = main = null; aside.clear(); settle();
      if (FINAL[e?.code]) return refuse(FINAL[e.code]);
      if (e?.code === 'not_permitted') lobby = true;                                   // the named room is not given back
      cb.lost(); enter();
    };
    off.push(at.onConnection(on => {
      if (at !== r) return; clearTimeout(edge);
      if (on) { cb.open({}); all(); } else edge = setTimeout(() => { if (at === r) cb.lost(); }, BRIEF);
    }, over));
    off.push(at.onPeers(({ joined, left, updated }) => {
      if (at !== r) return;
      for (const p of joined) if (p.sameTab) cb.me({ id: p.peer, ...who(p) });
      for (const p of [...joined, ...updated]) if (ours(p)) { aside.delete(p.peer); tell(p); } else if (lobby && other(p)) cb.left(p.peer);
      for (const p of left) if (other(p)) cb.left(p.peer);
      settle();
    }, over));
    if (!lobby) off.push(ns.onPeers(({ joined, left, updated }) => {
      if (at !== r) return; const inside = new Set(at.peers().map(p => p.peer));       // whoever is in the named room is heard there
      for (const p of [...joined, ...updated]) if (other(p) && !inside.has(p.peer)) if (coded(p)) { aside.add(p.peer); tell(p); } else if (aside.delete(p.peer)) cb.left(p.peer);
      for (const p of left) if (aside.delete(p.peer) && !inside.has(p.peer)) cb.left(p.peer);
      settle();
    }, over));
  }
  async function enter() {
    const t0 = Date.now(); let miss = 0;
    for (let k = 0; !closed && !r; k++) {
      if (lobby || typeof ns.join !== 'function') { lobby = true; r = ns; break; }
      try { const got = await within(ns.join(room), JOIN, 'upstream_error'); if (closed) { Promise.resolve(got.leave()).catch(() => {}); return; } r = got; }
      catch (e) {
        const c = e?.code; if (closed) return;
        if (FINAL[c]) return refuse(FINAL[c]);
        if (c === 'not_permitted' || (++miss > 1 && ns.connected())) { lobby = true; continue; }
        if (!opened && Date.now() - t0 > PATIENCE) return refuse('network');
        await wait(Math.min(8000, 700 * 2 ** k));
      }
    }
    if (closed || !r) return;
    const self = r.peers().find(p => p.sameTab); main = place(r, lobby ? { g: room } : {});
    opened = true; listen(); cb.open(self ? { id: self.peer, ...who(self) } : {}); main?.push();
  }
  function end() {
    closed = true; quiet(); const was = r, my = main; r = main = null; aside.clear(); settle(); if (!was) return;
    if (lobby) my.clear(); else Promise.resolve(was.leave()).catch(() => {});
  }

  (async () => {
    try { ns = await within(ask(), ANSWER, 'late'); } catch (e) { return refuse('network'); }
    if (closed) return; if (!ns) return refuse('not_invited');
    enter();
  })();
  return { send(state) { mine = state; main?.push(); side?.push(); }, close() { if (!closed) end(); } };
}
