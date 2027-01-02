// The smallest MQTT 3.1.1 client a page needs: one WebSocket, no retained messages, no will, nothing is repeated (QoS 0). Knows nothing about rooms or friends (js/net/carrier_mqtt.js does).
//   connect(url, { id, user, pass, keep = 60, onOpen(), onMessage(topic, bytes), onClose(why) }) -> client
//   client.publish(topic, bytes) -> false when it could not be handed to the socket;   client.subscribe(filter) -> Promise, rejected when the broker says no (return code 0x80);
//   client.ping() -> Promise(ms), rejected when the connection ends first;   client.close(): what was published before still goes out, onClose is not called;
//   client.url, client.open (true after the broker's yes), client.buffered (bytes that the network has not taken yet), client.heard (Date.now() of the last sign of the broker)
// Two things that a stranger can put on a public broker are passed over instead of ending the connection: a message longer than 64 KB (its bytes run by, nothing is kept) and one that was stored there ("retained", we never do that).
// onClose is called once and never before connect() has returned: 'socket' the connection ended or never came, 'refused <code>' the broker does not take us, 'nonsense' it spoke something else.
// There are no timers here: who waits too long for onOpen or ping() closes. An error in a handler is logged and disturbs neither the stream nor the connection.
export const MAX_PACKET = 65536;
const utf8 = new TextEncoder(), text = new TextDecoder();
const field = v => { const b = typeof v === 'string' ? utf8.encode(v) : v; return [Uint8Array.of(b.length >> 8, b.length & 255), b]; };

/** One control packet: first byte, remaining length in 1 to 4 bytes, the parts. */
export function packet(first, ...parts) {
  let n = 0; for (const p of parts) n += p.length;
  const head = [first]; let l = n; do { head.push((l & 127) | (l > 127 ? 128 : 0)); l >>= 7; } while (l);
  const out = new Uint8Array(head.length + n); out.set(head); let i = head.length; for (const p of parts) { out.set(p, i); i += p.length; } return out;
}
/** Cuts a stream into packets, however it arrives: const feed = reader((first, body) => ...); feed(bytes). A message (PUBLISH) that is too long is left out;
 *  throws at any other packet that is too long, and where a length makes no sense. */
export function reader(each, max = MAX_PACKET) {
  let rest = new Uint8Array(0), skip = 0;
  return bytes => {
    let b = bytes; if (skip) { const k = Math.min(skip, b.length); skip -= k; if (k === b.length) return; b = b.subarray(k); }
    if (rest.length) { b = new Uint8Array(rest.length + bytes.length); b.set(rest); b.set(bytes, rest.length); }
    let i = 0;
    for (;;) {
      let n = 0, k = 1, c = 0;
      do { if (i + k >= b.length) { rest = b.slice(i); return; } c = b[i + k]; n += (c & 127) * 128 ** (k - 1); if (c > 127 && k === 4) throw new Error('length'); k++; } while (c > 127);
      if (n > max) { if (b[i] >> 4 !== 3) throw new Error('too long'); const have = b.length - i - k; if (n > have) { skip = n - have; rest = new Uint8Array(0); return; } i += k + n; continue; }
      if (i + k + n > b.length) { rest = b.slice(i); return; }
      const first = b[i], body = b.subarray(i + k, i + k + n); i += k + n; each(first, body);
    }
  };
}

export function connect(url, { id, user, pass, keep = 60, onOpen, onMessage, onClose } = {}) {
  let ws = null, done = false, lastId = 0; const subs = new Map(), pings = [];
  const client = {
    url, open: false, heard: 0, get buffered() { return ws ? ws.bufferedAmount : 0; },
    publish(topic, bytes) { return client.open && put(packet(0x30, ...field(topic), bytes)); },
    subscribe(filter) {
      return new Promise((yes, no) => { const n = lastId = (lastId % 65535) + 1; subs.set(n, { yes, no }); if (!client.open || !put(packet(0x82, Uint8Array.of(n >> 8, n & 255), ...field(filter), Uint8Array.of(0)))) { subs.delete(n); no(new Error('closed')); } });
    },
    ping() { return new Promise((yes, no) => { if (!client.open || !put(packet(0xc0))) return no(new Error('closed')); pings.push({ yes, no, at: Date.now() }); }); },
    close() { if (done) return; if (client.open) put(packet(0xe0)); finish(null); },
  };
  const put = bytes => { try { if (ws.readyState !== 1) return false; ws.send(bytes); return true; } catch (e) { return false; } };
  function finish(why) {
    if (done) return; done = true; client.open = false;
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = null; ws.onerror = () => {}; try { ws.close(); } catch (e) { /* it was never open */ } }
    for (const w of [...subs.values(), ...pings]) w.no(new Error('closed')); subs.clear(); pings.length = 0;
    if (why) tell(onClose, why);
  }
  const bad = () => { throw new Error('nonsense'); }, tell = (fn, ...a) => { try { fn?.(...a); } catch (e) { console.error(e); } };
  function take(first, b) {
    if (done) return;
    if (!client.open) {                                                                                                // the first word has to be the answer to ours
      if (first !== 0x20 || b.length !== 2) bad();
      if (b[1]) return finish('refused ' + b[1]);
      client.open = true; return tell(onOpen);
    }
    const type = first >> 4;
    if (type === 3) {
      if (first & 1) return; if (first & 6 || b.length < 2) bad(); const n = b[0] << 8 | b[1]; if (2 + n > b.length) bad();
      tell(onMessage, text.decode(b.subarray(2, 2 + n)), b.slice(2 + n));
    } else if (first === 0x90) {
      if (b.length !== 3) bad(); const n = b[0] << 8 | b[1], s = subs.get(n); subs.delete(n); if (s) if (b[2] < 3) s.yes(); else s.no(new Error('refused'));
    } else if (first === 0xd0 && !b.length) { const p = pings.shift(); p?.yes(Date.now() - p.at); } else bad();
  }
  const feed = reader(take);
  try {
    ws = new WebSocket(url, 'mqtt'); ws.binaryType = 'arraybuffer';
    ws.onopen = () => (client.heard = Date.now(), put(packet(0x10, ...field('MQTT'), Uint8Array.of(4, 2 | (user != null ? 128 : 0) | (user != null && pass != null ? 64 : 0), keep >> 8, keep & 255), ...field(id),
      ...(user != null ? field(user) : []), ...(user != null && pass != null ? field(pass) : []))));
    ws.onmessage = e => {
      client.heard = Date.now();
      try { if (!(e.data instanceof ArrayBuffer)) bad(); feed(new Uint8Array(e.data)); } catch (err) { finish('nonsense'); }
    };
    ws.onclose = () => finish('socket'); ws.onerror = () => {};                                                         // onclose follows
  } catch (e) { queueMicrotask(() => finish('socket')); }                                                               // an address the browser does not allow
  return client;
}
