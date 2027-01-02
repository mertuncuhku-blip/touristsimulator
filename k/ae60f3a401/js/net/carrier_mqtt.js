// The carrier for a page without a server of its own: free public MQTT brokers, several at once, everything encrypted with a key that only the link (#oda=<code>) contains.
//   open(room, cb, { brokers, key }) -> { send(state), close(), info() }        cb: see link.js;   brokers: [{ url, user?, pass?, name? }], name: when one broker has several addresses;   key: 16 hex digits, this page's id, for tests
//
// Every page keeps a connection to ALL brokers and listens on each to `ts3d/1/<room, 32 hex>/+`; it speaks on `ts3d/1/<room>/<page id>`.
// Packet: 1 byte version, 12 random bytes, AES-GCM of a JSON text with the topic as additional data. What cannot be read is dropped without a word. The JSON:
//   q  rising number: the same one through several brokers counts once, an older one is dropped          u  pages of whom I do not know yet whether they are there: answer me
//   t  'h' hello, answer me | 's' state | 'b' bye          d  the whole state as wire.js encodes it          p  the browser it comes from (a number that means something in this room only)
//   m  the brokers that work for the sender (4 hex digits each), only in packets that go out on all of them          j  seconds since he came in: the ninth is the one who came last
//   w  the page is in the background and may be silent for so many seconds          k  pages that have asked me (`u`)
// Whoever knows the topic can record packets and play them again. So nobody is shown before he has heard ME: my page id, new with every document, stands in one of his packets (`u` or `k`). That takes one
// more way there and back than believing the first packet, and needs no clock. If somebody who has the link speaks in my name, I hear it, take a higher number and speak again.
// The whole state goes out every 4 s on all brokers. What changes in between goes only where it is needed: for each friend the broker through which his packets reach me first.
// Every page hears its own packets come back. That is the proof that a broker works: one that swallows them is left out after a second and given up after 13.
import { connect } from './mqtt.js';

const BEAT = 4000, GAP = 125, AGAIN = 400, SILENT = 12000, AWAY = 180, DEAD = 13000, START = 20000, ANSWER = 300, REACH = 10000;        // ms; AWAY: s
const SLOW = 12000, SLOWEST = 22000, PATIENCE = 50000, PROBE = 3000, MUTE = 7500, ASK = 5000, GRACE = 8000, ASLEEP = 3000, OTHERS = 7, KNOWN = 40, MAX = 8192, VERSION = 1, ROOT = 'ts3d/1/', JUMP = 1e6, LEAP = 1e9;
const hex = b => Array.from(b, v => v.toString(16).padStart(2, '0')).join(''), random = n => hex(crypto.getRandomValues(new Uint8Array(n))), utf8 = new TextEncoder(), text = new TextDecoder();
/** One id for one open document: it stays when the connection comes back, and is a new one when the page is loaded again. The number goes on rising however often the player goes offline and online. */
const PAGE = random(8); let count = 0;
const tag = url => { let h = 2166136261; for (const c of url) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return ((h >>> 16) ^ (h & 65535)).toString(16).padStart(4, '0'); };
/** This browser, so that somebody who opens the link a second time does not stand beside himself. Never sent: what is sent is made from it and the room. */
function device() { try { const s = globalThis.localStorage, k = 'ts3d.cihaz'; let v = s.getItem(k); if (!/^[0-9a-f]{32}$/.test(v || '')) s.setItem(k, v = random(16)); return v; } catch (e) { return random(16); } }

// Anybody can send a link: `?aktarici=` counts only for this machine and the local network (the rule of carrier_http.js). Addresses on the internet are the site builder's to set.
const NEAR = /^(localhost|.+\.local|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[(::1|f[cd][0-9a-f:]+|fe80:[0-9a-f:]*)\])$/;
/** The brokers: ?aktarici=<url>[,<url>...] on a test machine, or TS_CONFIG.brokers. */
export function brokerList(w = globalThis.window) {
  if (!w) return [];
  const clean = (b, near) => { try { const u = new URL(b.url); return /^wss?:$/.test(u.protocol) && (!near || NEAR.test(u.hostname)) ? { url: u.href, user: b.user, pass: b.pass, name: b.name } : null; } catch (e) { return null; } };
  const asked = new URLSearchParams(w.location?.search || '').get('aktarici'), L = asked ? asked.split(',').map(url => clean({ url }, true)) : Array.isArray(w.TS_CONFIG?.brokers) ? w.TS_CONFIG.brokers.map(b => b && clean(b)) : [];
  return L.filter((b, i) => b && L.findIndex(o => o?.url === b.url) === i).slice(0, 8);
}
export const offered = () => brokerList().length > 0;

/** The secrets of a room, made from its code. */
async function secrets(room, mark) {
  const s = crypto.subtle, base = await s.importKey('raw', utf8.encode(room), 'PBKDF2', false, ['deriveBits']);
  const b = new Uint8Array(await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode('ts3d oda 1'), iterations: 100000 }, base, 384)), id = hex(b.subarray(32));
  return { topic: ROOT + id + '/', aes: await s.importKey('raw', b.subarray(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']), by: hex(new Uint8Array(await s.digest('SHA-256', utf8.encode(mark + id))).subarray(0, 8)) };
}

export function open(room, cb, { brokers = brokerList(), key } = {}) {
  const id = /^[0-9a-f]{16}$/.test(key || '') ? key : PAGE, win = globalThis.window, doc = win?.document, mark = device(), pages = new Map(), sent = { packets: 0, bytes: 0 };
  let closed = false, away = false, S = null, up = false, opened = 0, mine = null, bye = null, beatAt = -1e9, saidAt = -1e9, changeAt = 0, againAt = 0, fullAt = 0, answerAt = 0, answerTo = new Set(), timer = 0, rest = 0, busy = 0, way = null;

  // ---- time in which this page was awake. A phone that slept for a minute must not believe that everybody else was silent for a minute
  let slept = 0, last = performance.now();
  const now = () => { const t = performance.now(); if (t - last > ASLEEP) slept += t - last - 500; last = t; return t - slept; };
  const born = now(), hidden = () => doc?.visibilityState === 'hidden';

  // ---- the brokers
  const L = brokers.map(b => ({ ...b, tag: tag(b.name || b.url), c: null, sub: false, out: [], rtt: 0, tries: 0, proven: false, next: 0, since: 0, limit: 0, lag: 0 }));
  /** Works, as far as one can know: nothing of mine is overdue there. */
  const good = b => b.sub && b.c && b.c.buffered < MAX && !(b.out.length && now() - b.out[0].at > Math.max(900, 3 * b.rtt + 300));
  const ready = () => L.filter(b => b.sub), working = () => { const G = L.filter(good); return G.length ? G : ready(); };
  function dial(b) {
    b.since = now(); b.sub = false; b.out = []; b.limit = 0;
    const c = b.c = connect(b.url, {
      id: 'ts' + random(8), user: b.user, pass: b.pass, onOpen: () => join(b), onClose: () => { if (b.c === c) drop(b); },
      onMessage: (topic, bytes) => { if (b.c === c) hear(b, topic, bytes); },
    });
  }
  /** As soon as both are there, the connection and the key. */
  function join(b) {
    if (closed || !S || b.sub || !b.c?.open) return; const c = b.c;
    c.subscribe(S.topic + '+').then(() => { if (b.c !== c || closed) return; b.sub = true; entered(b); }, () => { if (b.c === c) drop(b); });
  }
  function drop(b) {
    const c = b.c, was = b.sub; b.c = null; b.sub = false; b.out = []; b.limit = 0; c?.close(); if (closed || away) return;
    const w = Math.min(b.proven || !up ? 8000 : 60000, 500 * 2 ** b.tries++) * (0.7 + Math.random() * 0.6); b.next = now() + w; plan(w);        // one that never worked is asked less and less while others carry us
    if (was) { if (ready().length) full(100); else if (up) { up = false; cb.lost(); } }
  }
  function entered(b) {
    const first = !up; up = true;
    if (first) { const t = now(); if (!opened) opened = Date.now(); for (const p of pages.values()) p.at = Math.max(p.at, t - SILENT + GRACE); cb.open({ id, by: S.by }); if (closed) return; }
    emit('h', [b], true); prepare(); full(ANSWER);                                         // the others learn that this broker works for me too
  }

  // ---- sending
  /** Seconds matter where every way takes long: from the last sign of life, longer with every try. */
  const tooLong = (b, t) => { const c = b.c; if (c.heard && !b.lag) b.lag = Math.max(1, t - b.since); return t - Math.max(b.since, c.heard ? t - (Date.now() - c.heard) : 0) > Math.min(SLOWEST, SLOW + b.tries * 5000); };
  async function pack(o) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), topic = S.topic + id, body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(topic) }, S.aes, utf8.encode(JSON.stringify(o))));
    const out = new Uint8Array(13 + body.length); out[0] = VERSION; out.set(iv, 1); out.set(body, 13); return out;
  }
  /** What the others shall see: whoever has put the page away stands there with the phone in his hand. */
  function shown() {
    const t = mine.t || 0; if (hidden()) { if (rest <= t) rest = Math.max(Date.now(), t + 1); return { ...mine, a: mine.a === 'sit' ? 'sit' : 'phone', t: rest }; }
    return t > rest ? mine : { ...mine, t: rest + 1 };                          // back again: newer than what they saw last
  }
  const put = (b, bytes) => { if (!b.c?.publish(S.topic + id, bytes)) return; sent.packets++; sent.bytes += bytes.length; if (b.out.length < 64) b.out.push({ bytes, at: now() }); };
  function emit(t, to, all) {
    if (closed || away || !S) return; const o = { q: ++count, t, p: S.by };
    if (mine) o.d = shown(); if (hidden()) o.w = AWAY; if (all) { o.m = L.filter(good).map(b => b.tag); o.j = opened ? Math.round((Date.now() - opened) / 1000) : 0; }
    const T = now(), who = f => { const A = []; for (const [k, p] of pages) if (f(p) && A.length < OTHERS) A.push(k); return A.length ? A : undefined; }; o.u = who(p => !p.sure && T - p.at < SILENT); o.k = who(p => T - p.asked < ASK);
    const cs = to.map(b => b.c); pack(o).then(bytes => { if (!closed && !away) to.forEach((b, i) => { if (b.sub && b.c === cs[i]) put(b, bytes); }); }).catch(() => {});
  }
  /** The bye is made ahead of time: a page that is being closed cannot wait for the encryption. Its number is higher than all that will be sent until the next one is made. */
  function prepare() { const q = count + JUMP; pack({ q, t: 'b' }).then(bytes => { bye = { q, bytes }; }).catch(() => {}); }
  function leave() { if (bye && S) { for (const b of ready()) put(b, bye.bytes); count = Math.max(count, bye.q); bye = null; } }

  function full(ms = 0) { const t = now() + ms; if (!fullAt || t < fullAt) { fullAt = t; plan(ms); } }
  /** For every friend who is looking the broker over which we reach each other fastest, one for all if that costs nobody much; all of them for somebody of whom nothing is known yet. */
  function needed() {
    const W = working(), set = new Set(), t = now(), sum = new Map(W.map(b => [b, 0])), one = [];
    for (const p of pages.values()) {
      if (p.w || p.gone) continue; const can = W.filter(b => !p.m || p.m.has(b.tag)), cost = new Map();
      for (const b of can) { const v = p.via.get(b.tag); if (v && t - v.at < REACH) cost.set(b, v.late + b.rtt / 10 - (b === way ? 40 : 0)); }
      if (!cost.size) { for (const b of can.length ? can : W) set.add(b); continue; }
      const least = Math.min(...cost.values()); one.push([...cost].find(c => c[1] === least)[0]);
      for (const b of W) sum.set(b, sum.get(b) + (cost.has(b) && cost.get(b) <= least + 80 ? cost.get(b) : Infinity));
    }
    if (one.length) { const [b, v] = [...sum].reduce((x, y) => (y[1] < x[1] ? y : x)); if (v < Infinity) set.add(way = b); else for (const o of one) set.add(o); }
    return [...set];
  }
  function send(state) { mine = state; if (closed || away) return; againAt = 0; if (!changeAt) changeAt = Math.max(now(), saidAt + GAP); plan(changeAt - now()); }

  function plan(ms) { const at = performance.now() + Math.max(0, ms); if (timer && timer.at <= at) return; if (timer) clearTimeout(timer.h); timer = { at, h: setTimeout(() => { timer = 0; work(); }, Math.max(0, ms)) }; }
  function work() {
    if (closed || away) return; const t = now();
    for (const b of L) {
      if (!b.c) { if (t >= b.next) dial(b); }
      else if (!b.sub) { if (tooLong(b, t)) drop(b); }                                               // it took the connection and says nothing
      else if (b.out.length && (t - b.out[0].at > DEAD || (b.limit && t > b.limit))) drop(b);             // it says nothing any more
    }
    if (closed) return; const R = ready(); if (R.length > 1 && R.every(b => b.out.length && t - b.out[0].at > Math.max(MUTE, 3 * b.rtt + 1500))) fresh();                   // all of them silent at once: it is my own network
    if (!opened && t - born > (L.some(b => b.lag > 1500) ? PATIENCE : START)) { end(); return cb.refused('network'); }
    if (up) for (const [k, p] of pages) if (!p.gone && silent(p, t)) { p.gone = true; show(k, p); twins(p); }
    if (up && S) {
      const again = againAt && t >= againAt - 5, say = changeAt && t >= changeAt - 5;
      if (t - beatAt >= BEAT - 20 || (fullAt && t >= fullAt - 5) || (again && t - beatAt > 1500)) { beatAt = saidAt = t; fullAt = againAt = changeAt = 0; emit('s', ready(), true); prepare(); }
      else if (say || again) { saidAt = t; changeAt = 0; const N = needed(); if (N.length) emit('s', N, false); againAt = say && N.length ? t + AGAIN : 0; }
      if (answerAt && t >= answerAt - 5) { const A = [...answerTo].filter(b => b.sub); answerAt = 0; answerTo.clear(); if (A.length) emit('s', A, true); }
    }
    let next = 500; for (const at of [up && fullAt, up && againAt, up && answerAt, up && changeAt]) if (at) next = Math.min(next, at - t); plan(Math.max(5, next));
  }

  // ---- hearing
  function hear(b, topic, bytes) {
    if (!S || bytes.length > MAX || bytes.length < 30 || bytes[0] !== VERSION || !topic.startsWith(S.topic)) return; const from = topic.slice(S.topic.length); if (!/^[0-9a-f]{16}$/.test(from)) return;
    if (from === id) {                                                                                     // my own packet came back
      const i = b.out.findIndex(o => o.bytes.length === bytes.length && o.bytes.every((v, k) => v === bytes[k])); if (i < 0) return read(topic, bytes, o => { if (o.q > count && o.q <= count + LEAP) { count = o.q; full(200); } });      // not from me: somebody speaks in my name
      const ms = now() - b.out[i].at; b.rtt = b.rtt ? b.rtt * 0.8 + ms * 0.2 : ms; b.out.splice(0, i + 1); b.tries = b.limit = 0; b.proven = true; return;
    }
    const at = now(); read(topic, bytes, o => take(b, from, o, at));
  }
  function read(topic, bytes, then) {
    if (busy > 63) return; busy++;                                                                          // somebody floods the topic: what is too much is not even looked at
    crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(1, 13), additionalData: utf8.encode(topic) }, S.aes, bytes.subarray(13)).then(v => { const o = JSON.parse(text.decode(v)); if (!closed && !away && o && typeof o === 'object') then(o); }).catch(() => {}).finally(() => { busy--; });
  }
  function take(b, from, o, at) {
    let p = pages.get(from); if (!Number.isSafeInteger(o.q) || o.q < 1 || o.q > (p?.q || 0) + LEAP || !['h', 's', 'b'].includes(o.t)) return;
    if (p && o.q <= p.q) { if (o.q === p.full) arrived(p, b, at); return; }
    const asks = Array.isArray(o.u) && o.u.includes(id), hears = asks || (Array.isArray(o.k) && o.k.includes(id));
    if (!p) { if (o.t === 'b' || (pages.size >= KNOWN && !forget())) return; pages.set(from, p = page()); p.gone = true; full(ANSWER * Math.random()); }
    if (!p.sure && !hears) { p.at = at; p.wall = Date.now(); return; }                                     // an old packet played again, or somebody who has not heard me yet: I ask him (`u`)
    if (asks) { p.asked = at; full(60); }
    const fresh = p.gone || !p.q, woke = p.w && !o.w; p.q = o.q; p.sure = true; p.at = at; p.wall = Date.now(); if (o.m) { p.full = o.q; p.first = at; p.from = b.tag; } arrived(p, b, at);
    if (o.t === 'b') { p.gone = p.bye = true; show(from, p); return twins(p); }
    p.gone = p.bye = false; const w = Number.isInteger(o.w) && o.w > 0 ? Math.min(o.w, AWAY) : 0; if (w && !p.w) p.put = p.wall; p.w = w; if (typeof o.p === 'string' && /^[0-9a-f]{16}$/.test(o.p)) p.by = o.p;
    if (Array.isArray(o.m)) p.m = new Set(o.m.slice(0, 16)); if (o.d && typeof o.d === 'object') p.d = o.d;
    if (Number.isFinite(o.j) && p.since === null) p.since = Date.now() - o.j * 1000;
    if (o.t === 'h') answer(b); else if (fresh || woke) full(ANSWER * Math.random());
    if (tooMany()) { end(); return cb.refused('limit'); }
    show(from, p); if (!closed) twins(p);
  }
  const page = () => ({ q: 0, at: now(), wall: Date.now(), full: 0, first: 0, from: '', put: 0, by: null, w: 0, m: null, d: null, since: null, via: new Map(), gone: false, bye: false, on: false, asked: -1e9, sure: false });
  /** The same packet through a second broker: that one is later by so much. */
  function arrived(p, b, at) {
    const v = p.via.get(b.tag); if (!v) p.via.set(b.tag, { at, late: at - Math.max(p.first, at - 2000) }); else v.at = at;
    if (at > p.first && b.tag !== p.from && v) { const f = p.via.get(p.from); if (f) f.late *= 0.7; v.late = v.late * 0.7 + (at - p.first) * 0.3; }
  }
  function answer(b) { answerTo.add(b); if (!answerAt) { const w = Math.random() * ANSWER; answerAt = now() + w; plan(w); } }
  /** Pages that left are remembered for a while: a late or replayed packet must not bring them back. */
  function forget() { let old = null, k0; for (const [k, p] of pages) if (p.gone && (!old || p.wall < old.wall)) { old = p; k0 = k; } if (old) pages.delete(k0); return !!old; }
  const silent = (p, t) => (p.w ? Date.now() - p.wall > p.w * 1000 && t - p.at > SILENT : t - p.at > SILENT);

  /** One browser stands there once: a page in the background gives way to another page of the same browser. */
  function double(p, k) {
    if (!p.w || !p.by) return false; if (p.by === S.by) return true;
    for (const [o, q] of pages) if (o !== k && q.by === p.by && !q.gone && q.d && (!q.w || q.put > p.put || (q.put === p.put && o < k))) return true; return false;
  }
  function show(k, p) {
    const on = !p.gone && !!p.d && !double(p, k);
    if (on) { p.on = true; cb.peer(k, p.d, { by: p.by, mine: p.by === S.by }); } else if (p.on) { p.on = false; cb.left(k, p.bye || !p.gone ? 'bye' : 'silent'); }
  }
  function twins(p) { if (p.by) for (const [k, o] of [...pages]) if (o !== p && o.by === p.by && !o.gone && o.on === double(o, k)) show(k, o); }
  /** The room holds eight. Only who has just come in goes again, and of several who came together the last. */
  function tooMany() {
    if (!opened || Date.now() - opened > 5000) return false; let n = 0;
    for (const [k, p] of pages) if (!p.gone && p.since !== null && !double(p, k)) { const d = p.since - opened; if (d < -1500 || (d <= 1500 && k < id)) n++; } return n > OTHERS;
  }

  // ---- the phone: locked, put into the pocket, another network, the page kept in memory and shown again
  function wake() {
    if (closed || away) return; const t = now(); for (const p of pages.values()) if (!p.w) p.at = Math.min(p.at, t - SILENT + GRACE);
    for (const b of L) if (!b.c) { b.tries = 0; b.next = 0; } else if (b.sub) { b.out = []; b.limit = t + Math.max(PROBE, 3 * b.rtt + 1000); } else if (t - b.since > 2000) { const c = b.c; b.c = null; c.close(); b.tries = 0; b.next = 0; }
    beatAt = -1e9; emit('h', ready(), true); plan(0);
  }
  /** Another network: the old lines are most likely dead and nobody says so. New ones at once; the fastest old one stays until it has failed the test, in case it still works. */
  function fresh() { const R = ready().sort((a, b) => a.rtt - b.rtt); for (const b of R.slice(1)) { const c = b.c; b.c = null; b.sub = false; b.out = []; c.close(); } if (R[0]) R[0].since = now(); wake(); }
  const net = win?.navigator?.connection; let type = net?.type; const moved = () => { if (net.type !== type) { type = net.type; fresh(); } };                          // the event also comes for every change of speed
  const seen = () => { if (hidden()) { if (up) emit('s', ready(), true); } else wake(); };
  const hide = () => { if (away) return; leave(); away = true; for (const b of L) { const c = b.c; b.c = null; b.sub = false; b.out = []; c?.close(); } if (up) { up = false; cb.lost(); } };
  const back = () => { if (!away) return; away = false; for (const b of L) { b.tries = 0; b.next = 0; } plan(0); };
  const on = [[win, 'pagehide', hide], [win, 'pageshow', back], [win, 'online', () => { if (!away) fresh(); }], [net, 'change', moved], [doc, 'visibilitychange', seen]].filter(e => e[0]?.addEventListener);
  for (const [o, ev, f] of on) o.addEventListener(ev, f);
  function end() {
    if (closed) return; leave(); closed = true; if (timer) clearTimeout(timer.h); timer = 0; for (const b of L) { const c = b.c; b.c = null; b.sub = false; c?.close(); }
    for (const [o, ev, f] of on) o.removeEventListener(ev, f);
  }

  // cb is never called before open() has returned
  queueMicrotask(async () => {
    if (closed) return; if (!L.length || !globalThis.crypto?.subtle || !room || room === 'herkes') { end(); return cb.refused('no_carrier'); }        // without a code there is no secret
    work(); try { const s = await secrets(room, mark); if (closed) return; S = s; } catch (e) { if (!closed) { end(); cb.refused('no_carrier'); } return; }
    for (const b of L) join(b);
  });
  return {
    send, close: end,
    /** For tests and for looking into it on a phone; nothing about anybody. */
    info: () => ({ id, sent: { ...sent }, brokers: L.map(b => ({ url: b.url, on: b.sub, good: good(b), ms: Math.round(b.rtt), tries: b.tries })), pages: [...pages].map(([k, p]) => ({ id: k, gone: p.gone, on: p.on, w: p.w })), way: way?.url || '' }),
  };
}
