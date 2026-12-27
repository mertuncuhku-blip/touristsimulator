// The carrier through a relay (tools/oda_sunucu.mjs, where the protocol is written down): server-sent events in, POST out. For two browsers on one test machine, and for an own server later.
//   open(room, cb, { address, key }) -> { send(state), close() }        cb: see link.js
// The stream is read with fetch instead of EventSource: the status says why a room does not take us, nothing secret stands in an address, and it is closed the moment the player leaves.
const PLAIN = { method: 'POST', headers: { 'content-type': 'text/plain' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };      // text/plain: no extra question to a server elsewhere
const ANSWER = 8000, DEAD = 12500, BEAT = 5000, PATIENCE = 9000, FLIGHT = 3;       // ms: first answer, no sign from the relay, my own sign of life, trying before giving up; POSTs under way at once
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
/** One key for one open document: a page keeps its id when the connection comes back, and gets a new one when it is loaded again. */
const PAGE = randomKey();

// Anybody can send a link: `?oda=` counts only for this machine, the local network and the page's own host. An address on the internet is the site owner's to set (TS_CONFIG.roomEndpoint).
const NEAR = /^(localhost|.+\.local|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[(::1|f[cd][0-9a-f:]+|fe80:[0-9a-f:]*)\])$/;
/** Where the relay is: ?oda=<address>, TS_CONFIG.roomEndpoint, or the server this page came from. '' when there is no such address. */
export function relayAddress(w = globalThis.window) {
  if (!w) return '';
  const read = v => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u : null; } catch (e) { return null; } }, text = u => (u ? u.origin + u.pathname.replace(/\/+$/, '') : '');
  const asked = new URLSearchParams(w.location.search).get('oda'), u = asked && read(asked);
  if (asked) return u && (NEAR.test(u.hostname) || u.hostname === w.location.hostname) ? text(u) : '';
  return text(read(w.TS_CONFIG?.roomEndpoint || w.location.origin));
}

export function open(room, cb, { address = relayAddress(), key = PAGE } = {}) {
  const born = Date.now(), win = globalThis.window;
  let closed = false, opened = false, away = false, tries = 0, ctl = null, sid = '', heard = 0, skip = null, me = '';       // away: the page has been left, but may be shown again
  let mine = null, dirty = false, flying = 0, seq = 0, spoke = 0, hold = 0;

  const post = async (path, o) => { try { return (await fetch(address + path, { ...PLAIN, body: JSON.stringify(o), signal: AbortSignal.timeout?.(ANSWER) })).status; } catch (e) { return 0; } };
  /** Sends the newest state; what was overtaken is never sent. */
  function pump() {
    if (closed || !dirty || !sid || flying >= FLIGHT || Date.now() < hold) return;
    dirty = false; flying++; spoke = Date.now(); const s = sid;
    post('/oda/durum', { oturum: s, sira: ++seq, durum: mine }).then(status => {
      flying--; if (closed) return;
      if (status === 410) { if (s === sid) again(); }                               // the relay forgot this page: come in again
      else if (status === 0 || status === 429) { if (s === sid) { dirty = true; hold = Date.now() + 400; setTimeout(pump, 420); } }
      else if (status === 413 || status === 400) console.warn('çevrim içi: durum kabul edilmedi', status);
      pump();
    });
  }
  const again = () => { ctl?.abort(); skip?.(); };

  function hear(name, text) {
    heard = Date.now(); if (name === 'nabiz') return;
    let o; try { o = JSON.parse(text); } catch (e) { return; }
    if (name === 'merhaba') { me = String(o.ben); sid = String(o.oturum); seq = 0; hold = 0; opened = true; tries = 0; cb.open({ id: me }); if (mine) { dirty = true; pump(); } }
    else if (name === 'durum' && o.kim) {
      const ids = Object.keys(o.kim).filter(id => /^[0-9a-f]{16}$/.test(id) && id !== me);
      for (const id of ids) if (o.kim[id]) cb.peer(id, o.kim[id], {}); else cb.left(id);
      if (o.tam) cb.only(ids);
    }
  }
  /** One stream from its beginning to its end; says why it ended. */
  async function stream() {
    const c = ctl = new AbortController(), late = setTimeout(() => c.abort(), ANSWER); let r;
    try { r = await fetch(address + '/oda/akis', { ...PLAIN, body: JSON.stringify({ oda: room, anahtar: key }), signal: c.signal }); } finally { clearTimeout(late); }
    if (r.status === 409 || r.status === 503) return 'limit';
    if (r.status >= 500 || r.status === 429) return 'network';
    if (!r.ok || !/^text\/event-stream/.test(r.headers.get('content-type') || '')) return 'no_carrier';                 // some other server
    heard = Date.now(); const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done || closed) return 'network';
      buf += dec.decode(value, { stream: true });
      for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
        let name = '', data = ''; for (const l of buf.slice(0, i).split('\n')) if (l.startsWith('event: ')) name = l.slice(7); else if (l.startsWith('data: ')) data += l.slice(6);
        if (name) hear(name, data); if (closed) return 'network';
      }
      if (buf.length > 1e6) return 'network';
    }
  }
  async function live() {
    while (!closed) {
      let why = 'network'; try { why = await stream(); } catch (e) { /* the connection broke or was cut on purpose */ }
      ctl?.abort(); sid = ''; if (closed) return;
      if (why === 'limit' || (!opened && (why === 'no_carrier' || Date.now() - born > PATIENCE))) { end(); return cb.refused(why); }
      if (opened) cb.lost();
      await new Promise(go => { skip = go; if (!away) setTimeout(go, Math.min(4000, 300 * 2 ** tries++) * (0.7 + Math.random() * 0.6)); }); skip = null;
    }
  }

  // signs of life in both directions; a phone that wakes up or finds the network again does not wait for its turn
  const clock = setInterval(() => {
    const t = Date.now(); if (!sid) return;
    if (t - heard > DEAD) return again();
    if (t - spoke > BEAT) { spoke = t; const s = sid; post('/oda/durum', { oturum: s }).then(status => { if (status === 410 && s === sid) again(); }); }
    pump();
  }, 1000);
  const wake = () => { if (!away && win.document.visibilityState === 'visible' && (!sid || Date.now() - heard > BEAT * 1.5)) again(); };
  const bye = () => { if (!sid) return; const text = JSON.stringify({ oturum: sid }); sid = ''; if (!win?.navigator?.sendBeacon?.(address + '/oda/cik', text)) fetch(address + '/oda/cik', { ...PLAIN, body: text, keepalive: true }).catch(() => {}); };
  const hide = () => { away = true; bye(); ctl?.abort(); }, show = () => { if (away) { away = false; again(); } };        // the page is closed, or kept in memory and shown again with the back button
  const on = [[win, 'pagehide', hide], [win, 'pageshow', show], [win, 'online', () => { if (!away) again(); }], [win, 'offline', () => ctl?.abort()], [win?.document, 'visibilitychange', wake]].filter(e => e[0]?.addEventListener);
  for (const [o, ev, f] of on) o.addEventListener(ev, f);
  function end() {
    closed = true; clearInterval(clock); bye(); ctl?.abort(); skip?.();
    for (const [o, ev, f] of on) o.removeEventListener(ev, f);
  }

  // cb is never called before open() has returned
  if (address) queueMicrotask(live); else queueMicrotask(() => { if (!closed) { end(); cb.refused('no_carrier'); } });
  return { send(state) { mine = state; dirty = true; pump(); }, close() { if (!closed) end(); } };
}
