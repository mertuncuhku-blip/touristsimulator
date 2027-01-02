// The link between friends: one room, my state in it, and the states of the others, cleaned. Which carrier is used is known only here and in js/net/carrier_*.js.
//
//   const link = openLink({ room: 'paris-7k2m' });        // returns at once, state 'connecting'
//   link.set({ name, body, look, scene, place, x, z, y, yaw, act, seat, item, emote, chat, day, min });      // any part of it, as often as you like: merged, sent only when something
//                                                         // changed, at most 15 times a second, the newest always arrives. Fields, limits and helpers for chat and gestures: js/net/wire.js
//   link.on('update', (peer, before) => ...) -> off
//   link.close();
//
//   link.via      'artifact' | 'mqtt' | 'http'          link.room   the cleaned code (roomName)          link.since   performance.now() of the last change of state
//   link.state    'connecting' (inside the artifact this can take a minute) | 'open' | 'lost' (comes back by itself) | 'refused' (final: open a new link to try again) | 'closed'
//   link.reason   with 'refused' and 'lost':   'not_invited' this view is not let in (signed out, or not invited by name)   'no_carrier' there is no connection to be had on this page
//                                              'limit' the room is full (8 players)                                          'network' no answer
//   link.me       { id, by, guest, data }      id is null until the room has answered; data: my own state as the others read it
//   link.peers    Map(id -> peer), the others only, 7 at most, in order of arrival; my own second tab is a peer like any other (peer.mine)
//                 peer = { id, by, guest, mine, data, at }      id: one open page, stays through short breaks, new when the page is loaded again
//                                                               by: lasting id of the person or null;   data: state of wire.js, a new object with every update;   at: performance.now() when it came
//   events        'state' (link)   'join' (peer)   'left' (peer, why; about two seconds after he went; why: 'bye' he closed the page or went offline, 'silent' nothing is heard of him any more, 'line' it is my own connection that is gone)   'update' (peer, before: the data it had)   'newer' (once: somebody here plays a later version whose state this one cannot read)
//                 'chat' (peer, { n, text, old })               each line once and in order; old: it was already there when I came in. Faster than one line in 0.7 s (4 at once) is dropped.
// Handlers are called one after the other, never inside openLink(); an error in one is logged and stops nobody else. close() reports 'left' for everybody and then 'closed'.
import { encode, decode, lineReader } from './wire.js';
import * as artifact from './carrier_artifact.js';
import * as mqtt from './carrier_mqtt.js';
import * as relay from './carrier_http.js';
/** A new way to connect is one more file with open() (see `cb` below), a name here, and a line in carrierName(). Nothing else in the game knows which one is used. */
const CARRIERS = { artifact, mqtt, http: relay };

const OTHERS = 7, KNOWN = 40, GAP = 66, LINGER = 2000, RETURN = 8000, ALONE = 20000, OLD = 3000, LINE = 700;       // ms, where it is a time
const now = () => performance.now();

/** Room code -> name of a room. Two phones that write the code a little differently still meet: capitals, Turkish letters and spaces do not matter. Nothing written: everybody's room. */
export function roomName(code) {
  const s = String(code ?? '').normalize('NFKD').replace(/[\p{M}\p{Cf}\p{Cc}]+/gu, '').replace(/ı/g, 'i').toLowerCase().trim(); if (!s) return 'herkes';
  const n = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // a code in another script, in pictures or in signs gets a number of its own instead of falling into everybody's room
  if (n && !/[^\p{Script=Latin}\p{N}\p{P}\p{Z}\s]|[^\x00-\x7f]/u.test(s)) return n.slice(0, 48).replace(/-+$/, '');
  let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return `${n.slice(0, 36) || 'k'}-${h.toString(36)}`;
}
/** A code to give to a friend, without letters that are mistaken for others: 'paris-7k2m'. Over public brokers the code is the only secret, so it is longer there (55 bits): 'paris-7k2m-9x4q-ab3t'. */
export function newCode(word = 'paris', via = carrierName()) {
  const A = 'abcdefhjkmnpqrtuvwxy34679', part = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), v => A[v % A.length]).join('');
  return [roomName(word).slice(0, 20), part(), ...(via === 'mqtt' ? [part(), part()] : [])].join('-');
}
/** Which carrier 'auto' would take: inside the artifact only its own can work; then a relay of our own, if the site has one; then the public brokers, if the site names some; then the server the page came from. */
export const carrierName = () => (artifact.offered() ? 'artifact' : globalThis.window?.TS_CONFIG?.roomEndpoint ? 'http' : mqtt.offered() ? 'mqtt' : 'http');
/** Call when the panel is opened: inside the artifact the platform starts looking for the connection, so that the player does not have to wait for it later. Sends nothing. */
export const warmUp = () => { if (artifact.offered()) artifact.ask(); };

/** via: 'auto' | 'artifact' | 'mqtt' | 'http'. For tests: address (the relay, 'http'), brokers ([{ url, user, pass }], 'mqtt'), key (what this page's id is made from). */
export function openLink({ room = '', via = 'auto', address, brokers, key } = {}) {
  const subs = {}, known = new Map(), readers = new Map(), my = {};
  let carrier = null, timer = 0, sentAt = -1e9, sentKey = '', openedAt = 0, backAt = -1e9, told = false;
  const link = {
    via: via === 'auto' ? carrierName() : via, room: roomName(room), state: 'connecting', reason: null, since: now(), me: { id: null, by: null, guest: false, data: null }, peers: new Map(),
    set(patch) { if (over()) return; Object.assign(my, patch); if (!timer) { const w = sentAt + GAP - now(); if (w <= 0) flush(); else timer = setTimeout(flush, w); } },
    on(ev, fn) { const s = (subs[ev] ||= new Set()), h = { fn }; s.add(h); return () => s.delete(h); },
    /** What the carrier knows about its own lines (which broker answers, how fast), for looking into it on a phone and for tests; null when it has nothing to say. */
    info: () => carrier?.info?.() ?? null,
    close() { if (link.state === 'closed') return; stop(); to('closed'); for (const k in subs) subs[k].clear(); },
  };
  const over = () => link.state === 'closed' || link.state === 'refused';
  const emit = (ev, ...a) => { for (const h of [...(subs[ev] || [])]) if (subs[ev].has(h)) try { h.fn(...a); } catch (e) { console.error(e); } };
  function to(state, reason = null) { if (link.state === state && link.reason === reason) return; link.state = state; link.reason = reason; link.since = now(); emit('state', link); }

  function flush() {
    timer = 0; const o = encode({ ...my, seen: 0 }); if (!o) return;
    const k = JSON.stringify(o); if (k === sentKey) return;
    sentKey = k; sentAt = now(); o.t = Date.now(); link.me.data = decode(o); carrier?.send(o);
  }

  // ---- the others. known: id -> { peer, raw data already cleaned, gone: when it is taken off if it does not come back }; link.peers shows the first seven of them
  function show(k) { link.peers.set(k.peer.id, k.peer); emit('join', k.peer); lines(k.peer, now() - openedAt < OLD); }
  function lines(peer, old) {
    let r = readers.get(peer.id); if (!r) { if (readers.size > 200) readers.delete(readers.keys().next().value); readers.set(peer.id, r = { read: lineReader(), left: 4, at: now() }); }
    const t = now(); r.left = Math.min(4, r.left + (t - r.at) / LINE); r.at = t;
    for (const l of r.read(peer.data.chat)) if (r.left >= 1) { r.left--; emit('chat', peer, { ...l, old }); }
  }
  function remove(id) {
    const k = known.get(id); if (!k) return; known.delete(id);
    if (!link.peers.delete(id)) return;
    emit('left', k.peer, k.why || 'bye');
    for (const o of known.values()) if (link.peers.size < OTHERS && !link.peers.has(o.peer.id)) show(o);
  }
  // ---- what a carrier tells. js/net/carrier_*.js:  open(room, cb, options) -> { send(state), close() }.  send: the whole state as wire.js encodes it, the newest one counts.
  // cb is not called before open() has returned:  open({ id, by, guest }) I am in, or in again;  me({...}) something about me is known only now;  lost() it broke, the carrier goes on trying;  left(id, why) see 'left' above, without a reason it counts as 'bye';
  // refused(reason) final, the carrier has closed itself;  peer(id, state as it came, { by, guest, mine });  only([id]) the complete list of those who are here
  function empty(why) { const L = [...link.peers.values()]; known.clear(); link.peers.clear(); for (const p of L) emit('left', p, why); }
  const cb = {
    open(me) { if (over()) return; Object.assign(link.me, me); if (link.state === 'connecting') openedAt = now(); if (link.state === 'lost') backAt = now(); to('open'); },
    me(me) { Object.assign(link.me, me); },
    lost() { if (link.state === 'open') to('lost', 'network'); },
    refused(reason) { if (over()) return; stop(); if (!over()) to('refused', reason); },
    peer(id, raw, who) {
      if (over()) return; const data = decode(raw); let k = known.get(id);
      if (!data && raw?.v > 1 && !told) { told = true; emit('newer'); }                    // a later version of the game writes something this one cannot read: he is there and I do not see him
      if (!data) { if (k && !(raw && Object.keys(raw).length)) cb.left(id); return; }      // empty: on its way out, or only just let in again; nonsense: the last good state stays
      if (!k) {
        if (known.size >= KNOWN) return;
        k = { peer: { id, by: null, guest: false, mine: false, ...who, data, at: now() }, gone: 0 }; known.set(id, k); if (link.peers.size < OTHERS) show(k); return;
      }
      const before = k.peer.data; Object.assign(k.peer, who); k.gone = 0;
      if (data.seen && data.seen === before.seen) return;                                // the same state again, as after a break: nothing has happened
      Object.assign(k.peer, { data, at: now() });
      if (link.peers.has(id)) { emit('update', k.peer, before); lines(k.peer, false); }
    },
    /** Left: taken off two seconds later, so that nobody blinks when a page is only let in again; and when my own connection has just come back, the others get eight to do the same. */
    left(id, why) { const k = known.get(id); if (k && !k.gone) k.why = why; if (k) k.gone ||= Math.max(now() + LINGER, backAt + RETURN); },
    /** The whole room was told: who is not in the list has left. */
    only(ids) { const s = new Set(ids); for (const id of [...known.keys()]) if (!s.has(id)) cb.left(id); },
  };
  const clock = setInterval(() => {
    const t = now(); for (const [id, k] of [...known]) if (k.gone && t > k.gone && link.state === 'open') remove(id);
    if (link.state === 'lost' && t - link.since > ALONE) empty('line');
  }, 500);
  function stop() { clearInterval(clock); clearTimeout(timer); timer = 0; carrier?.close(); carrier = null; empty('bye'); }

  carrier = (CARRIERS[link.via] || relay).open(link.room, cb, { address, brokers, key });
  return link;
}
