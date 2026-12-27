// The way to Claude. The page never holds a key: either the artifact platform makes the call for the viewer (the `sample`
// capability), or the game's own server does (server/ai-proxy.mjs, window.TS_CONFIG.aiEndpoint). Without either, kind is 'none'.
//   getAI() -> Promise<{ kind: 'artifact' | 'server' | 'none', available, reason, ask({ system, messages, game, maxTokens, signal, onText }) -> Promise<string> }>
// ask() rejects with { code, message }: 'aborted' | 'not_granted' | 'rate_limited' | 'refused' | 'failed'.
// `game` is the clean request of js/game/talk_ai.js. The server gets only that and writes the instructions itself.
const fail = (code, message = '') => Object.assign(new Error(message || code), { code });
const none = reason => ({ kind: 'none', available: false, reason, ask: () => Promise.reject(fail('failed', 'bağlı değil')) });
const REASON = {
  off: 'Yapay zekâ sohbeti Ayarlar\'dan kapatıldı.',
  wait: 'Bağlantı aranıyor.',
  no: 'Bu sayfada yapay zekâ bağlantısı kurulmamış.',
  server: 'Oyunun sohbet sunucusu yanıt vermiyor ya da hazır değil.',
  denied: 'Yapay zekâ kullanımına izin verilmedi.',
};
let cur = none(REASON.wait), pending = null, pendingFor = null, off = false, denied = false;
const subs = new Set();
/** Called with the state whenever it changes. */
export const onAI = fn => { subs.add(fn); return () => subs.delete(fn); };
/** The state right now, without waiting. */
export const aiNow = () => (off ? none(REASON.off) : cur);
function set(v) { cur = v; subs.forEach(fn => { try { fn(aiNow()); } catch (e) { console.error(e); } }); return aiNow(); }
/** The player's switch in Settings. */
/* switched on again by hand: a refused permission may be asked for once more */
export function setAIAllowed(v) { if (v && off && denied) { denied = false; pending = null; cur = none(REASON.wait); } off = !v; subs.forEach(fn => fn(aiNow())); }

const DEAD = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];
function lost() { denied = true; set(none(REASON.denied)); }

function artifact(sample) {
  return { kind: 'artifact', available: true, reason: '', async ask({ system, messages, signal, onText }) {
    try {
      const r = await sample([{ role: 'user', content: system }, ...messages], { cache: false, modelTier: 'default', signal, onText: ({ text }) => onText?.(text) });
      return r.text;
    } catch (e) {
      const c = e?.code;
      if (signal?.aborted || c === 'cancelled') throw fail('aborted');
      if (DEAD.includes(c)) { lost(); throw fail('not_granted'); }
      throw fail(c === 'rate_limited' ? 'rate_limited' : c === 'refused' ? 'refused' : 'failed', String(c || e?.message || ''));
    }
  } };
}

function server(url) {
  return { kind: 'server', available: true, reason: '', async ask({ game, signal, onText }) {
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(game), signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); }
    catch (e) { throw fail(signal?.aborted ? 'aborted' : 'failed'); }
    if (!r.ok || !r.body) throw fail(r.status === 429 ? 'rate_limited' : 'failed', 'HTTP ' + r.status);
    // one JSON object per line: { d: 'more text' } ... { done: true } or { error: code }
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', text = '';
    try {
      for (;;) {
        const { value, done } = await rd.read(); buf += dec.decode(value || new Uint8Array(), { stream: !done });
        const lines = buf.split('\n'); buf = done ? '' : lines.pop();
        for (const l of lines) {
          if (!l.trim()) continue; const o = JSON.parse(l);
          if (o.error) throw fail(['rate_limited', 'refused'].includes(o.error) ? o.error : 'failed', o.error);
          if (typeof o.d === 'string') { text += o.d; onText?.(text); }
          if (o.done) return text;
        }
        if (done) throw fail('failed', 'yarım kaldı');
      }
    } catch (e) { rd.cancel().catch(() => {}); throw signal?.aborted ? fail('aborted') : e.code ? e : fail('failed'); }
  } };
}

async function find(url) {
  if (url) {
    // the server says whether it is ready (it may run without a key); it never says more than that
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 6000);
    try { const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }), j = r.ok ? await r.json() : null; if (j?.ready === true) return server(url); }
    catch (e) { /* not reachable */ } finally { clearTimeout(to); }
    return none(REASON.server);
  }
  const use = globalThis.window?.claude?.use; if (typeof use !== 'function') return none(REASON.no);
  try { const s = await window.claude.use('sample'); return typeof s === 'function' ? artifact(s) : none(REASON.no); } catch (e) { return none(REASON.no); }
}
/** Look for a connection. Can take a minute inside the platform: show aiNow() meanwhile and listen with onAI(). */
export function getAI() {
  const url = globalThis.window?.TS_CONFIG?.aiEndpoint || '';
  if (denied) return Promise.resolve(aiNow());
  // a server that was away is asked again; a found connection is kept
  if (!pending || pendingFor !== url || (url && cur.kind === 'none' && cur.reason === REASON.server)) { pendingFor = url; pending = find(url).then(v => (denied ? aiNow() : set(v))); }
  return pending.then(aiNow);
}
/** Tests: start over. */
export function resetAI() { cur = none(REASON.wait); pending = null; denied = false; off = false; }
