// Playing with a friend, the screens (brief 55, package U): the phone app "Arkadaşlar", the chat line on the street, the small card of a friend.
//
//   openFriends({ onHome })     the phone app: who you are for the others, inviting, who is there, the chat of this visit. onHome: back to the phone's home screen
//   useFriends(friends)         hands over the `friends` of js/game/friends.js; without it that module is loaded and started when the app is opened for the first time
//   openLine({ write })         the chat line at the top of the screen (write: with the keyboard);   openCard(id)   the small card of one friend
//   for a card on the title screen (somebody has opened a link with a room in it):
//   myCard(patch)               { name, body, look, code } as this device remembers it, the same for that card and for the app; patch: changes it
//   goOnlineNow({ quiet })      online with that card, without the app. -> '' when connected, else why not ('network' | 'limit' | 'no_carrier' | 'not_invited' | 'stopped': the player gave up). The messages on the
//                               street say how it went; quiet: true leaves it to the caller to say that it failed (whyNot(reason) -> [heading, what is the matter, what to do]) or that nobody is there yet
//   roomLink()   sendLink()     <page>#oda=<code>;  hands it to the telephone's own way of sending, or copies it -> 'sent' | 'copied' | 'closed' | 'failed'
//
// Two ways to find each other, and the carrier of js/net/link.js decides which: inside the artifact friends are invited by name and need an account there ('artifact'); everywhere else the link is
// enough, and with public relays ('mqtt') the code in it is also the key, so that a room is never everybody's.
// Nothing here is loaded or asked for before the player opens the app (dynamic import). Everything that other players send is shown with textContent only, never as a link.
// The chat line hangs at the TOP of the screen on purpose: the keyboard of a phone comes from below, and a page inside a frame is not told how high it is.
import { openSheet } from './sheets.js';
import { toast } from './hud.js';
import { E, releasePointer } from '../game/engine.js';
import { G } from '../game/state.js';
import { sfx } from '../core/audio.js';
import { fmtClock, esc } from '../core/util.js';
import { cleanName, cleanText, MAX_NAME, MAX_TEXT } from '../net/wire.js';
import { IC } from './icons.js';

const KEY = 'ts3d.friends.v1', MAX_CODE = 40, GAP = 700, LOG = 200;
const SLOW = 9000, LIMIT = 175000;               // ms: when "this takes longer" is said; the longest wait (js/net/link.js gives up by itself before that)
const I = { people: '\uf500', add: '\uf234', send: '\uf1d8', chat: '\uf075', hand: '\uf256', clap: '\ue1a8', laugh: '\uf59a', cheer: '\uf587', down: '\uf078', broken: '\uf127', share: '\uf1e0', mute: '\uf6a9', camera: '\uf030', shrug: '\uf11a', up: '\uf164' };

/** Who the player can be. Row in assets/img/kisiler.webp = place in this list, column = look (tools/assets/people/portre.js draws it from the game's own models). */
export const PEOPLE = [
  { body: 'female_adult_05', looks: 4, n: 'Siyah küt saçlı kadın' }, { body: 'male_adult_02', looks: 4, n: 'Kazaklı erkek' }, { body: 'female_adult_14', looks: 4, n: 'Kumral küt saçlı kadın' },
  { body: 'male_adult_12', looks: 4, n: 'Kot ceketli erkek' }, { body: 'female_adult_15', looks: 4, n: 'Uzun kızıl saçlı kadın' }, { body: 'male_adult_07', looks: 4, n: 'Dik saçlı erkek' },
  { body: 'elise', looks: 1, n: 'Kısa sarı saçlı kadın' }, { body: 'bastien', looks: 1, n: 'Kır sakallı erkek' }, { body: 'marta', looks: 1, n: 'Saçı toplu kadın' }, { body: 'male_adult_01', looks: 1, n: 'Çizgili tişörtlü erkek' },
];
const SAME = { oyuncu: 'male_adult_02', oyuncu_k: 'female_adult_05', female_adult_13: 'elise', male_adult_05: 'bastien', female_adult_07: 'marta' };       // other names of the same bodies
const NOTHING = 'Henüz yazışma yok.', PHRASES = ['Selam!', 'Buraya gel', 'Bekle beni', 'Kahve içelim mi?', 'Fotoğraf çekelim'];
const GESTURES = [['wave', 'El salla', I.hand, 'El salladın', 'el salladı'], ['clap', 'Alkışla', I.clap, 'Alkışladın', 'alkışladı'], ['cheer', 'Sevin', I.cheer, 'Sevindin', 'sevindi'], ['laugh', 'Gül', I.laugh, 'Güldün', 'güldü'],
  ['nod', 'Onayla', I.up, 'Onayladın', 'onayladı'], ['shrug', 'Omuz silk', I.shrug, 'Omuz silktin', 'omuz silkti']];       // clip, button, sign, said of me, said of him
const didOf = kind => GESTURES.find(g => g[0] === kind || g[0] + '_2' === kind)?.[4];

/** Why it did not work: heading, what is the matter, what to do. */
const WHY = {
  not_invited: () => ['Davetli görünmüyorsun', 'Oyunun sahibi seni paylaş menüsünden davet etmeli.', 'Davet geldiyse, bağlantıyı davet edilen hesapla açtığından emin ol.'],
  no_carrier: () => ['Bu sayfadan çevrim içi olunamıyor', byAccount() ? 'Oyunu arkadaşının gönderdiği bağlantıdan, hesabınla giriş yaparak aç.' : 'Arkadaşının gönderdiği bağlantıyı telefonunun kendi tarayıcısında aç.', 'Tek başına oynamaya burada devam edebilirsin.'],
  limit: () => ['Oda dolu', 'Bir odada en çok 8 kişi olabilir.', bySecret() ? 'Biraz sonra yeniden dene ya da yeni bir oda aç.' : 'Başka bir oda kodu kararlaştırın ya da biraz sonra yeniden dene.'],
  network: () => ['Bağlantı kurulamadı', 'Sunucudan yanıt gelmedi.', 'İnternet bağlantını denetle. Olmazsa Wi-Fi’yi kapatıp mobil veriyle dene.'],
};

export const whyNot = reason => (WHY[reason] || WHY.network)();

const now = () => performance.now();
const mk = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const put = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
const metres = d => (d < 1000 ? `${Math.round(d)}\u00a0m` : `${(d / 1000).toFixed(1).replace('.', ',')}\u00a0km`);
const ic = g => `<i class="ic" aria-hidden="true">${g}</i>`;

// ---------------------------------------------------------------- what this device remembers: the card, the last code, who is blocked. Not the chat.
const P = { name: '', body: '', look: 0, code: '', blocked: [] };             // blocked: [{ k: lasting id of the person, name }]
let loaded = false;
function load() {
  if (loaded) return; loaded = true; let o = {};
  try { o = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { /* storage may be unavailable */ }
  const p = PEOPLE.find(q => q.body === o.body); P.name = cleanName(o.name); P.body = p ? p.body : ''; P.look = p && Number.isInteger(o.look) && o.look > 0 && o.look < p.looks ? o.look : 0;
  P.code = cleanText(o.code, MAX_CODE);
  P.blocked = (Array.isArray(o.blocked) ? o.blocked : []).filter(b => b && typeof b.k === 'string' && b.k).slice(-50).map(b => ({ k: b.k.slice(0, 200), name: cleanName(b.name) || 'Adsız' }));
}
/** The card at the very first opening: the name and the person that the player has chosen for the game. Friends who change nothing still differ by a number and by their clothes. */
function firstCard() {
  const own = cleanName(G.s.name); if (!P.name) P.name = own && own !== 'Gezgin' ? own : 'Gezgin ' + (10 + Math.floor(Math.random() * 90));
  if (!P.body) { P.body = E.people?.PLAYER_LOOKS?.[G.s.body || 0]?.look?.female ? 'female_adult_05' : 'male_adult_02'; P.look = Math.floor(Math.random() * 4); }
  const c = inAddress(); if (c) P.code = c;
}
export function myCard(patch) {
  load(); if (patch) { const p = PEOPLE.find(q => q.body === patch.body); if (p) P.body = p.body; if ('name' in patch) P.name = cleanName(patch.name); if ('code' in patch) { P.code = cleanText(patch.code, MAX_CODE); toAddress(); } if (Number.isInteger(patch.look)) P.look = patch.look; }
  firstCard(); const n = PEOPLE.find(q => q.body === P.body).looks; if (!(P.look >= 0 && P.look < n)) P.look = 0; if (patch) save(); return { name: P.name, body: P.body, look: P.look, code: P.code };
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) { /* kept for this visit only */ } };

// ---------------------------------------------------------------- the link: <page>#oda=<code>. What stands after the # never reaches a server
let net = null, forced = '';                     // js/net/link.js, there as soon as the app is opened
const via = () => forced || net?.carrierName() || '', byAccount = () => via() === 'artifact', bySecret = () => via() === 'mqtt';
/** Where nobody has set a relay (TS_CONFIG), only the attempt shows whether this page can connect at all: no link is promised before that. */
const linkWorks = () => bySecret() || online() || !!window.TS_CONFIG?.roomEndpoint || new URLSearchParams(location.search).has('oda');
const inAddress = () => { try { return cleanText(decodeURIComponent(/[#&]oda=([^&]*)/.exec(location.hash)?.[1] || ''), MAX_CODE); } catch (e) { return ''; } };
/** The address of the page leads back to the same room when it is loaded again. */
function toAddress() { if (inAddress() !== P.code) try { history.replaceState(history.state, '', P.code ? '#oda=' + encodeURIComponent(P.code) : location.pathname + location.search); } catch (e) { /* the link itself is right */ } }
function ownRoom(fresh) { if (fresh || !P.code) P.code = net.newCode(); save(); toAddress(); }
export function roomLink() {
  load(); const u = new URL(location.href); for (const k of [...u.searchParams.keys()]) if (k !== 'oda' && k !== 'aktarici') u.searchParams.delete(k);        // how I look at the game (quality, place) is not my friend's
  u.hash = P.code ? 'oda=' + encodeURIComponent(P.code) : ''; return u.href;
}
export async function sendLink() {
  const url = roomLink();
  if (navigator.share) try { await navigator.share({ title: document.title, text: 'Birlikte gezelim! Bağlantıyı aç, takma adını yaz, katıl. Yolculuk Sabiha Gökçen’de başlıyor.', url }); return 'sent'; } catch (e) { if (e?.name === 'AbortError') return 'closed'; }
  try { await navigator.clipboard.writeText(url); return 'copied'; } catch (e) { return 'failed'; }
}

// ---------------------------------------------------------------- the friends of js/game/friends.js
let F = null, offs = [], timer = 0;
const log = [], heard = new Map(), seen = new Map();             // log: [{ me, k, name, text } | { note }];  heard: id -> { at, wait };  seen: key -> { name, gone }
let unread = 0, fail = '', began = 0, busy = false, last = 'off', openAt = 0, backAt = -1e9, sentAt = -1e9, done = null, turn = 0, lostAt = 0, broken = null, greeted = true, hush = false;       // done: a link whose end the player has already been told;  turn: counts the tries to go online;  broken: the player knows that the connection is gone (its message);  hush: whoever called goOnlineNow says a failure, or that nobody is there, himself

/** via: which carrier is meant, for test pages. */
export function useFriends(f, { via = '' } = {}) {
  forced = via; if (F === f) return; offs.forEach(fn => fn()); offs = []; F = f; load(); if (!f) return;
  for (const [ev, fn] of [['chat', heardChat], ['emote', didSomething], ['state', l => { if (busy && l?.state === 'refused') fail = WHY[l.reason] ? l.reason : 'network'; tick(); }], ['join', tick], ['left', tick]]) { const o = f.on?.(ev, fn); if (typeof o === 'function') offs.push(o); }
  if (f.online) watch();
}
/** The style sheet, where index.html does not name it. */
function style() {
  const css = 'css/friends.css'; if (document.querySelector(`link[href*="${css}"]`)) return Promise.resolve();
  return new Promise(ok => { const l = mk('link'); l.rel = 'stylesheet'; l.href = new URL('../../' + css, import.meta.url).href; l.onload = l.onerror = ok; document.head.appendChild(l); });
}
async function ready() {
  net ||= await import('../net/link.js'); if (!F) { const m = await import('../game/friends.js'); if (!F) { if (!m.friends?.goOnline) m.initFriends?.({ engine: E, state: G }); useFriends(m.friends); } }
}
/** 'off' | 'connecting' | 'open' | 'lost' | 'refused' */
function phase() {
  const l = F?.link, s = l && l !== done ? l.state : ''; if (s === 'open' || s === 'lost' || s === 'connecting' || s === 'refused') return s;
  return busy ? 'connecting' : fail ? 'refused' : 'off';
}
const online = () => { const p = phase(); return p === 'open' || p === 'lost'; };
const peer = id => F?.link?.peers?.get?.(id);
const keyOf = p => p.by || peer(p.id)?.by || p.id;
const isBlocked = p => P.blocked.some(b => b.k === keyOf(p) || b.k === p.id);
/** The others without the blocked ones, in the order in which they came (a list that changes places under the finger is pressed wrongly). */
const people = () => (online() ? (F.list?.() || []).filter(p => !isBlocked(p)) : []);
const person = id => people().find(p => p.id === id);
const nameOf = p => cleanName(p?.name) || 'Adsız';
const lookOf = p => { const d = peer(p.id)?.data; return [p.body ?? d?.body, p.look ?? d?.look ?? 0]; };

function watch() { if (!timer) timer = setInterval(tick, 400); tick(); }
/** Everything that does not come as an event: phases, who came and went, distances. Runs only while the player is online or on the way there. */
function tick() {
  let ph = phase(); const t = now();
  if (ph === 'connecting' && began && t - began > LIMIT) { stop(); fail = 'network'; ph = 'refused'; }
  if (ph !== last) { const was = last; last = ph; change(was, ph); }
  if (ph === 'open') { if (covered()) { if (!greeted) openAt = t; } else { sync(t); if (!greeted) greet(t); } } else if (ph === 'lost' && !broken && t - lostAt > 1500) { note('Bağlantı koptu'); broken = { el: tell('Bağlantı koptu. Kendiliğinden yeniden bağlanıyor.', I.broken, 'bad') }; }        // a moment without a connection is not worth a word
  street(); paint();
  if ((ph === 'off' || ph === 'refused') && !busy && timer) { clearInterval(timer); timer = 0; }
}
/** The loading plate of the game is over everything: what is said now would pass unseen. */
const covered = () => document.getElementById('boot')?.classList.contains('done') === false;
/** A message of the game, unless the panel is open, which shows it by itself. */
function tell(text, icon, kind, ms) { if (V) return null; toast(text, { icon, kind, ms }); return document.getElementById('h-toasts')?.lastElementChild; }
function change(was, ph) {
  if (ph === 'open' && was === 'lost') { backAt = now(); if (broken) { broken.el?.remove(); note('Bağlantı geri geldi'); tell('Yeniden bağlandın.', I.people, 'good'); } broken = null; }
  else if (ph === 'open') { openAt = now(); greeted = false; sfx('ok'); }
  else if (ph === 'lost') { lostAt = now(); broken = null; }
  else if (ph === 'refused') {
    const r = F?.link?.reason; done = F?.link || null; if (!fail) fail = WHY[r] ? r : 'network'; busy = false; turn++; if (done) F.goOffline();        // nothing of a visit that did not come about stays behind
    closeLine(); closeCard(); if (hush) return; sfx('bad'); tell(`Çevrim içi olunamadı. ${WHY[fail]()[1]}`, I.broken, 'bad', 7000);
  } else if (ph === 'off' && was !== 'off') { closeLine(); closeCard(); }
}
const say = (text, sound) => { note(text); if (!V) toast(text + '.', { icon: I.people }); if (sound) sfx('pop'); };
/** The first word, a moment after coming in: by then it is known who is there. */
function greet(t) {
  const L = people().map(nameOf), n = L.length; if (t - openAt < (n ? 1200 : 2500)) return; greeted = true; if (!n && hush) return;
  const who = n < 2 ? L[0] : n < 4 ? `${L.slice(0, -1).join(', ')} ve ${L[n - 1]}` : `${L.slice(0, 2).join(', ')} ve ${n - 2} kişi`; tell(n ? `Bağlandın. ${who} çevrim içi.` : byAccount() ? 'Çevrim içisin. Arkadaşın gelince haber veririz.' : 'Çevrim içisin. Arkadaşların bağlantıyı açınca burada görünür.', I.people, 'good', 5000);
}
/** A gesture that the player could not see. */
function didSomething(m) { const p = person(m?.id), did = didOf(m?.kind); if (p && did && !p.muted && !inSight(p.id)) say(`${nameOf(p)} ${did}`); }
/** Who came, who went: said once. Those who were there before me are only listed; a page that is loaded again is not a farewell. */
function sync(t) {
  const L = people(), keys = new Set(L.map(keyOf)), first = t - openAt < 3000, wait = t - backAt < 9000 ? 9000 : 700;       // the link has waited two seconds itself; after a break of my own the others may still be on their way back
  for (const p of L) { const k = keyOf(p), s = seen.get(k); if (s) { s.gone = 0; s.name = nameOf(p); } else { seen.set(k, { name: nameOf(p), gone: 0 }); if (!first) say(`${nameOf(p)} geldi`, true); } }
  for (const [k, s] of [...seen]) if (!keys.has(k)) { if (!s.gone) s.gone = t; else if (t - s.gone > wait) { seen.delete(k); say(`${s.name} ayrıldı`); } }
}

async function start(quiet = false) {
  hush = quiet; const name = cleanName(P.name), my = ++turn; if (!name) { if (V) badName(); return; }
  P.name = name; if (bySecret()) ownRoom(); save(); forget(); done = F.link || null; began = now(); busy = true; last = 'off'; watch(); let bad = '';
  try { await F.goOnline({ name, body: P.body, look: P.look, room: P.code, blocked: P.blocked.map(b => b.k) }); } catch (e) { console.warn('çevrim içi:', e); bad = WHY[e?.reason] ? e.reason : 'network'; }
  if (my !== turn) return;                         // given up, or begun anew in the meantime
  busy = false; if (bad) fail = bad; watch();
}
export async function goOnlineNow({ quiet = false } = {}) {
  load(); firstCard(); try { await Promise.all([style(), ready()]); } catch (e) { console.warn('arkadaşlar:', e); return 'network'; }
  if (!joined()) await start(quiet); while (phase() === 'connecting') await new Promise(r => setTimeout(r, 150));       // begun by somebody else, or begun anew
  return online() ? '' : fail || 'stopped';
}
function stop() { turn++; began = 0; busy = false; try { F?.goOffline(); } catch (e) { console.error(e); } done = F?.link || null; last = 'off'; forget(); closeLine(); closeCard(); street(); paint(); }
/** The visit is over: its chat and everything known about the others goes. */
function forget() { fail = ''; log.length = 0; unread = 0; seen.clear(); heard.clear(); V?.done.clear(); }

// ---------------------------------------------------------------- the chat of this visit
function add(m) {
  log.push(m); if (log.length > LOG) log.shift();
  for (const box of [L?.log, V?.log]) if (box?.isConnected) { box.querySelector('.fr-none')?.remove(); const end = box.scrollHeight - box.scrollTop - box.clientHeight < 60; box.append(bubble(m, log[log.length - 2])); while (box.children.length > LOG) box.firstElementChild.remove(); if (end || m.me) box.scrollTop = box.scrollHeight; }
}
const note = text => add({ note: text });
/** One line of the chat. Names and texts of others: textContent only. */
function bubble(m, before) {
  if (m.note) return mk('p', 'fr-note', m.note);
  const el = mk('div', 'fr-msg' + (m.me ? ' me' : ''));
  if (!m.me && !(before && before.name === m.name && !before.me)) { const b = mk('b', '', m.name); b.dir = 'auto'; el.append(b); }
  const p = mk('p', '', m.text); p.dir = 'auto'; el.append(p); return el;
}
function fillLog(box, empty) {
  const list = log.filter(m => !m.k || !P.blocked.some(b => b.k === m.k)); box.replaceChildren(...(list.length ? list.map((m, i) => bubble(m, list[i - 1])) : [mk('p', 'fr-none', empty)]));
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}
const refill = () => { if (V?.log) fillLog(V.log, NOTHING); };

/** A line from js/game/friends.js. At most one in 0.7 s from one person; what comes faster waits, and a flood is dropped. */
function heardChat(m) {
  const id = m?.id ?? m?.peer?.id, p = person(id), text = cleanText(m?.text ?? m?.line?.text); if (!text || !p || p.muted || m.mine) return;
  const h = heard.get(id) || { at: -1e9, wait: 0 }, t = now(), at = Math.max(t, h.at + GAP); if (h.wait > 2) return;
  h.at = at; h.wait++; heard.set(id, h);
  const show = () => { h.wait--; const q = person(id); if (q && !q.muted) got({ id, k: keyOf(q), name: nameOf(q), text, old: !!m.old }); };
  if (at <= t) show(); else setTimeout(show, at - t);
}
function got(m) {
  add(m); if (L) sfx('tick'); if (L || V?.screen === 'here') return;
  unread++; street(); if (m.old) return;
  sfx('notify'); if (!V && !inSight(m.id)) peek(m);                            // whoever stands in front of the player has the words above his head
}
/** false: too fast, nothing written, or nobody to hear it. */
function send(text) {
  const t = cleanText(text), n = now(); if (!t || n - sentAt < GAP || phase() !== 'open' || !people().length) return false;
  if (F.say(t) === false) return false; sentAt = n; add({ me: true, text: t }); cool(); return true;
}
function gesture(kind) { const n = now(); if (n - sentAt < GAP || phase() !== 'open' || !people().length) return false; if (F.wave(kind) === false) return false; sentAt = n; note(GESTURES.find(g => g[0] === kind)[3]); cool(); return true; }
function cool() { const el = L?.el; if (!el) return; el.classList.add('cool'); setTimeout(() => el.classList.remove('cool'), GAP); }

// ---------------------------------------------------------------- the phone app
let V = null, opening = false;                   // V: { sh, screen, invite, log, rows, done, onHome }
const FRAME = `<div class="scrim" data-act="close"></div><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="fr-title" tabindex="-1">
  <div class="ph-status"><span class="fr-clock"></span><span>${ic(IC.signal)} <i class="ic fr-bat-i" aria-hidden="true"></i> <span class="fr-bat"></span></span><button class="x" data-act="close" aria-label="Telefonu kapat">${ic(IC.x)}</button></div>
  <div class="ph-screen"><div class="ph-bar"><button data-act="back" class="fr-back" aria-label="Geri">${ic(IC.back)}</button><h3 id="fr-title"></h3></div><div class="ph-body fr-body"></div><div class="fr-foot"></div><div class="fr-sr fr-live" role="status"></div></div></section>`;

export async function openFriends({ onHome } = {}) {
  if (V || opening) return; opening = true; closeLine(); closeCard(); load(); firstCard(); const from = document.activeElement; await Promise.race([style(), new Promise(r => setTimeout(r, 1500))]);
  const sh = openSheet({ cls: 'phone-wrap fr-phone' + (onHome ? ' at' : ''), bare: true, html: FRAME, onClose: () => { V = null; street(); if (from?.isConnected && from !== document.body) from.focus?.({ preventScroll: true }); } });
  V = { sh, screen: '', invite: false, onHome, log: null, rows: new Map(), done: new Map(), more: new Set(), q: s => sh.q(s) }; opening = false; const s = G.s;
  put(V.q('.fr-clock'), fmtClock(s.min)); put(V.q('.fr-bat'), '%' + Math.round(s.battery)); put(V.q('.fr-bat-i'), s.battery > 60 ? IC.batteryFull : s.battery > 25 ? IC.battery : IC.batteryLow);
  for (const [a, fn] of Object.entries(ACT)) sh.on(a, fn);
  sh.el.addEventListener('keydown', keys); sh.el.addEventListener('focusin', roomForKeys); sh.el.addEventListener('focusout', roomForKeys);
  paint(); V.q('.sheet').focus({ preventScroll: true });
  try { await ready(); } catch (e) { console.warn('arkadaşlar:', e); fail = 'network'; }       // the modules of the friends come only now; until then the phone says "Açılıyor"
  if (phase() === 'off') net?.warmUp?.();       // a page may need a while to find out whether it can connect: it starts now, not when the button is pressed
  tick();
}
/** Tab stays inside, Enter in a field does not press anything by accident. */
function keys(e) {
  if (e.key === 'Escape') { e.stopPropagation(); if (V.invite) ACT.back(); else V.sh.close(); return; }
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'text') { e.preventDefault(); e.target.blur(); }
  if (e.key !== 'Tab') return;
  const f = [...V.q('.sheet').querySelectorAll('button, input, summary, [href]')].filter(x => !x.disabled && x.offsetParent); if (!f.length) return;
  const i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
}
/** A field that is being written in goes to the top of the screen: the lower half belongs to the keyboard. */
function roomForKeys(e) {
  const b = V?.q('.fr-body'), on = e.type === 'focusin' && e.target instanceof HTMLInputElement && e.target.type === 'text' && matchMedia('(pointer: coarse)').matches; if (!b) return;
  b.classList.toggle('typing', on); if (on) { const el = e.target.closest('.fr-field, .fr-pass') || e.target; requestAnimationFrame(() => { b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - 8; }); }
}

const ACT = {
  back() { if (V.invite) { V.invite = false; paint(); return; } if (fail) { ACT.ok(); return; } const h = V.onHome; V.sh.close(); h?.(); },
  invite() { V.invite = true; V.screen = ''; paint(); }, play() { V.sh.close(); }, stop, ok() { fail = ''; last = 'off'; paint(); },
  /** Every way online goes through here; the module of the friends may still be missing (a lost connection while the panel opened). */
  async start() { V.invite = false; if (!(F && net)) { fail = ''; paint(); try { await ready(); } catch (e) { fail = 'network'; paint(); return; } } start(); }, retry: () => ACT.start(),
  /** Straight to the telephone's own way of sending; what came of it stands under the link. */
  async send() {
    if (V.screen !== 'invite') { V.invite = true; paint(); } const r = await sendLink(), el = V?.q('.fr-sent'); if (!el) return;
    put(el, { sent: 'Bağlantı paylaşıldı.', copied: 'Kopyalandı. Şimdi arkadaşına gönder.', failed: 'Kopyalanamadı. Bağlantıya basılı tutup kendin kopyala.' }[r] || ''); el.classList.toggle('bad', r === 'failed');
    const go = V.q('.fr-foot [data-act="start"]'); if (go && (r === 'sent' || r === 'copied')) { go.classList.remove('ghost'); V.q('.fr-foot [data-act="send"]').classList.add('ghost'); }       // the next step
  },
  askRoom() { const b = V.q('.fr-new'), on = b.lastElementChild.hidden; b.lastElementChild.hidden = !on; b.firstElementChild.hidden = on; if (on) b.scrollIntoView({ block: 'nearest' }); },
  newRoom() { const on = joined(); if (on) stop(); ownRoom(true); fail = ''; if (on) start(); V.screen = ''; paint(); put(V.q('.fr-sent'), 'Yeni oda hazır. Bu bağlantıyı gönder.'); },
  code() { ACT.ok(); const f = V.q('.fr-fold[data-k=code]'); if (f?.getAttribute('aria-expanded') === 'false') ACT.fold(null, f); V.q('#fr-code')?.focus(); },
  fold(d, el) { const b = V.q('#' + el.getAttribute('aria-controls')), on = b.hidden; b.hidden = !on; el.setAttribute('aria-expanded', on); if (on) b.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); },
  async makeCode() { try { const m = await import('../net/link.js'), i = V?.q('#fr-code'); if (i) { i.value = P.code = m.newCode(); save(); } } catch (e) { put(V?.q('#fr-code-h'), 'Kod üretilemedi; kendin bir kod yaz.'); } },
  write() { V.sh.close(); openLine({ write: true }); },
  more(d) { V.more.has(d.id) ? V.more.delete(d.id) : V.more.add(d.id); refreshHere(); },
  /** Not possible at the moment (he is in the aeroplane, I am in the metro): the reason, in his row. */
  go(d) { const p = person(d.id); V.why = p?.can === false ? p.id : ''; if (V.why) { refreshHere(); return; } goTo(d.id); },
  mute(d) { const p = person(d.id); if (p) { F.mute(d.id, !p.muted); refreshHere(); } },
  block(d) { const p = person(d.id); if (!p) return; const k = keyOf(p); V.done.set(k, { id: p.id, name: nameOf(p) }); block(p, k); refill(); refreshHere(); street(); V.q(`[data-act="unblock"][data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); },
  unblock(d) { V.done.delete(d.k); unblock(d.k); if (V.screen === 'here') { refill(); refreshHere(); } else { V.screen = ''; paint(); } },
};
function block(p, k) { P.blocked = P.blocked.filter(b => b.k !== k).concat({ k, name: nameOf(p) }).slice(-50); save(); seen.delete(k); F.block(p.id, true); if (card?.id === p.id) closeCard(); }
function unblock(k) { P.blocked = P.blocked.filter(b => b.k !== k); save(); F?.block(k, false); }
async function goTo(id) {
  if (!person(id)) return; V?.sh.close(); closeLine(); closeCard();
  try { await F.go(id); } catch (e) { console.warn('yanına git:', e); toast('Yanına gidilemedi. Biraz sonra yeniden dene.', { icon: IC.warn, kind: 'bad' }); }
}

const face = (body, look, cls = '') => { const s = faceAt(body, look); return `<span class="fr-face ${cls}${s ? '' : ' none'}" style="${s}">${s ? '' : ic(IC.user)}</span>`; };
const faceAt = (body, look = 0) => { const r = PEOPLE.findIndex(p => p.body === (SAME[body] || body)); return r < 0 ? '' : `--r:${r};--c:${Math.min(look | 0, PEOPLE[r].looks - 1)}`; };
const setFace = (el, body, look) => { const s = faceAt(body, look); if (el.dataset.f !== s) { el.dataset.f = s; el.style.cssText = s; el.classList.toggle('none', !s); el.innerHTML = s ? '' : ic(IC.user); } };

/** Which screen: 'load' | 'form' | 'wait' | 'fail' | 'here' | 'invite'. Built when it changes, kept up to date otherwise. */
function paint() {
  if (!V) return; const ph = phase();
  const want = !(F && net) && !fail ? 'load' : V.invite ? 'invite' : ph === 'connecting' ? 'wait' : online() ? 'here' : fail ? 'fail' : 'form';
  if (want !== V.screen) {
    const first = !V.screen; V.screen = want; V.log = null; V.rows.clear(); V.none = undefined; const S = SCREEN[want]();
    put(V.q('#fr-title'), S.title || 'Arkadaşlar'); V.q('.fr-back').hidden = !(V.invite || want === 'fail' || V.onHome);
    const b = V.q('.fr-body'), f = V.q('.fr-foot'); b.innerHTML = S.html; b.className = 'ph-body fr-body ' + want; b.scrollTop = 0; f.innerHTML = S.foot || ''; f.hidden = !S.foot; delete f.dataset.k; S.then?.();
    if (!first) put(V.q('.fr-live'), S.say || '');
  }
  REFRESH[want]?.();
}
const btn = (act, text, cls = '', attr = '') => `<button class="btn ${cls}" data-act="${act}" ${attr}>${text}</button>`;
const joined = () => online() || phase() === 'connecting';
/** The little picture of a connection: me, the way, somebody. */
const way = (kind, glyph) => `<div class="fr-way ${kind}" aria-hidden="true">${face(P.body, P.look, 'fr-av')}<span class="fr-dots">${glyph ? ic(glyph) : '<i></i><i></i><i></i>'}</span><span class="fr-face fr-av none">${ic(IC.user)}</span></div>`;
const fold = (id, k, text, open, html) => `<div class="fr-foldbox"><button class="fr-fold" data-act="fold" data-k="${k}" aria-expanded="${open}" aria-controls="${id}">${text}${ic(I.down)}</button><div id="${id}" ${open ? '' : 'hidden'}>${html}</div></div>`;
const blockedList = () => P.blocked.map(b => `<div class="fr-out"><span dir="auto">${esc(b.name)}</span><button class="btn ghost mini" data-act="unblock" data-k="${esc(b.k)}">Engeli kaldır</button></div>`).join('');

const SCREEN = {
  load: () => ({ html: `<div class="fr-mid">${way('go')}<p>Açılıyor…</p></div>` }),
  form: () => ({
    html: `<p class="fr-lead">Arkadaşınla aynı şehirde buluşun: birbirinizi görün, yazışın, birlikte gezin.</p>
      <button class="item" data-act="invite"><i class="ic pic" aria-hidden="true">${I.add}</i><span class="tx"><b>Arkadaşını çağır</b><span>${byAccount() ? 'Üç adımda davet et' : linkWorks() ? 'Bağlantıyı göndermen yeter' : 'Bağlantıyla davet et'}</span></span><i class="ic fr-chev" aria-hidden="true">${IC.next}</i></button>
      <div class="fr-cols"><div>
        <div class="pass fr-pass"><div class="pass-top">Gezgin kartın<span>arkadaşların bunu görür</span></div><div class="fr-pass-b">${face(P.body, P.look, 'fr-me')}
          <div class="fr-field"><label for="fr-name">Takma adın</label><input type="text" id="fr-name" maxlength="${MAX_NAME}" value="${esc(P.name)}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" aria-describedby="fr-name-h fr-name-e"><small id="fr-name-h">Gerçek adını yazma.</small><small class="fr-err" id="fr-name-e" role="alert"></small></div></div></div>
      </div><div>
        <fieldset class="fr-field"><legend>Görünüşün</legend><div class="fr-people">${PEOPLE.map(p => `<label class="fr-pt"><input type="radio" name="fr-body" value="${p.body}" ${p.body === P.body ? 'checked' : ''}>${face(p.body, 0)}<span class="fr-sr">${p.n}</span></label>`).join('')}</div></fieldset>
        <fieldset class="fr-field" id="fr-looks"></fieldset>
      </div></div>
      ${bySecret() ? '' : fold('fr-code-b', 'code', P.code ? 'Oda kodu' : 'Oda kodu ekle', !!P.code, `<div class="fr-field"><label for="fr-code">Oda kodu</label><div class="fr-in"><input type="text" id="fr-code" maxlength="${MAX_CODE}" value="${esc(P.code)}" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" aria-describedby="fr-code-h"><button class="btn dark mini" data-act="makeCode">Kod üret</button></div>
        <small id="fr-code-h">Aynı kodu yazanlar buluşur. Boş bırakırsan bu sayfayı açıp çevrim içi olan herkesle buluşursun. Kod, parola yerine geçmez.</small></div>`)}
      ${P.blocked.length ? fold('fr-blk', 'blk', `Engellediklerin (${P.blocked.length})`, false, blockedList()) : ''}
      <p class="note fr-send-note">${bySecret() ? 'Takma adın, görünüşün, oyundaki yerin ve yazdıkların şifrelenip herkese açık, ücretsiz aktarma sunucularından geçer. Kaydedilmez; bağlantıyı bilmeyen okuyamaz.' : 'Yalnız takma adın, görünüşün, oyundaki yerin ve yazdıkların gider. Hiçbiri saklanmaz.'}</p>`,
    foot: btn('start', 'Çevrim içi ol'),
    then() {
      const name = V.q('#fr-name'), code = V.q('#fr-code');
      name.addEventListener('input', () => { P.name = name.value; put(V.q('#fr-name-e'), ''); name.removeAttribute('aria-invalid'); save(); });
      code?.addEventListener('input', () => { P.code = cleanText(code.value, MAX_CODE); save(); });
      V.q('.fr-people').addEventListener('change', e => { P.body = e.target.value; P.look = 0; mine(); }); V.q('#fr-looks').addEventListener('change', e => { P.look = +e.target.value; mine(true); }); mine();
    },
  }),
  wait: () => ({
    html: `<div class="fr-mid">${way('go')}<h4>Bağlanıyor</h4><p class="fr-soon">Birkaç saniye sürer.</p><p class="fr-slow" hidden>${byAccount() ? 'İlk bağlantı bir dakikayı bulabilir. Ekranda bir izin sorusu varsa yanıtla.' : 'Biraz uzun sürdü.'} Beklerken gezmeye devam edebilirsin; bağlanınca haber veririz.</p></div>`,
    foot: btn('play', 'Oyuna dön', 'dark') + btn('stop', 'Vazgeç', 'ghost'), say: 'Bağlanıyor',
  }),
  fail() {
    const [h, a, b] = (WHY[fail] || WHY.network)();
    return { html: `<div class="fr-mid">${way('no', I.broken)}<h4>${h}</h4><p>${a}</p><p>${b}</p></div>`, say: `${h}. ${a} ${b}`,
      foot: fail === 'no_carrier' ? btn('ok', 'Tamam') : fail === 'limit' ? (bySecret() ? btn('retry', 'Yeniden dene') + btn('invite', 'Yeni oda', 'ghost') : btn('code', 'Oda kodu yaz') + btn('retry', 'Yeniden dene', 'ghost')) : btn('retry', 'Yeniden dene') + btn('ok', 'Geri dön', 'ghost') };
  },
  invite: () => (byAccount() ? {
    title: 'Arkadaşını çağır', say: 'Arkadaşını çağır',
    html: `<ol class="fr-steps">
        <li><div><b>Davet et</b><p>Paylaş menüsünü aç, arkadaşını adıyla ya da e-postasıyla ekle.</p>
          <claude-share hidden class="fr-share"><button type="button" class="btn dark mini">${ic(I.share)}<span class="a">Paylaş menüsünü aç</span><span class="b">Bağlantıyı kopyala</span></button></claude-share><p class="fr-share-no">Paylaş düğmesi, oyunu açtığın sayfanın üst köşesindedir.</p></div></li>
        <li><div><b>Bağlantıyı gönder</b><p>Arkadaşın bağlantıyı kendi telefonunda açsın. Yalnız bağlantıyı göndermek yetmez, önce davet etmelisin.</p></div></li>
        <li><div><b>Buluşun</b><p>İkiniz de telefonda Arkadaşlar’a girip “Çevrim içi ol”a basın.${P.code ? ' Oda kodunuz aynı olsun:' : ''}</p>${P.code ? '<p class="fr-codeplate"></p>' : ''}</div></li></ol>`,
    foot: joined() ? btn('back', 'Tamam', 'dark') : btn('start', 'Çevrim içi ol'),
    then() { put(V.q('.fr-codeplate'), P.code); },
  } : !linkWorks() ? {
    title: 'Arkadaşını çağır', say: 'Önce çevrim içi ol', foot: btn('start', 'Çevrim içi ol'),
    html: `<div class="fr-mid">${way('wait')}<h4>Önce çevrim içi ol</h4><p>Bağlantı kurulunca arkadaşına göndereceğin bağlantı burada görünür.</p></div>`,
  } : {
    title: 'Arkadaşını çağır', say: 'Arkadaşını çağır',
    html: `<ol class="fr-steps">
        <li><div><b>Bağlantıyı gönder</b><p>Bağlantıyı açan herkes bu odaya gelir. Hesap gerekmez.</p><p class="fr-link"></p><p class="fr-sent" role="status"></p></div></li>
        <li><div><b>Buluşun</b><p>${joined() ? 'Arkadaşın bağlantıyı açıp katılınca burada görünür; gelince haber veririz.' : 'Sen de çevrim içi ol. Arkadaşın bağlantıyı açıp katılınca birbirinizi görürsünüz.'}</p></div></li></ol>
      ${bySecret() ? `<div class="fr-new"><button class="fr-act" data-act="askRoom">Yeni oda aç</button><div class="fr-undo" hidden><p>Yeni odanın bağlantısı da yeni olur. Eski bağlantıyı açanlar seni bulamaz.</p><button class="btn dark mini" data-act="newRoom">Yeni oda aç</button><button class="btn ghost mini" data-act="askRoom">Vazgeç</button></div></div>` : ''}`,
    foot: btn('send', navigator.share ? 'Bağlantıyı gönder' : 'Bağlantıyı kopyala') + (joined() ? btn('back', 'Tamam', 'ghost') : btn('start', 'Çevrim içi ol', 'ghost')),
    then() { if (bySecret()) ownRoom(); const l = V.q('.fr-link'); put(l, roomLink()); l.addEventListener('click', () => getSelection()?.selectAllChildren(l)); },
  }),
  here: () => ({
    html: `<div class="fr-plate"><i class="fr-lamp"></i><div><b></b><span dir="auto"></span></div><button class="fr-leave" data-act="stop">Çevrimdışı ol</button></div>
      <section class="fr-list" aria-label="Çevrim içi arkadaşların"></section><div class="fr-none-here" hidden></div>
      <button class="fr-act fr-call" data-act="invite" hidden>${ic(I.add)}<span>Başka bir arkadaşını çağır</span></button>
      <section class="fr-chat"><h3 class="ph-h">Sohbet</h3><div class="fr-log" role="log" aria-label="Bu ziyaretin sohbeti" tabindex="0"></div></section>
      <div class="fr-blkbox"></div><p class="note">Yoldan geçenler, trafik ve hava ortak değildir; herkes kendi oyunundakini görür.</p>`,
    foot: ' ', say: 'Çevrim içisin',                       // its buttons depend on who is there (refreshHere)
    then() { V.log = V.q('.fr-log'); refill(); unread = 0; },
  }),
};
const REFRESH = { here: refreshHere, wait() { const s = V.q('.fr-slow'), on = now() - began > SLOW; if (s && s.hidden === on) { s.hidden = !on; V.q('.fr-soon').hidden = on; if (on) put(V.q('.fr-live'), s.textContent); } } };

function badName() { const i = V.q('#fr-name'); if (!i) { V.invite = false; paint(); return badName(); } i.setAttribute('aria-invalid', 'true'); put(V.q('#fr-name-e'), 'Bir takma ad yaz.'); i.focus(); }
/** The card shows the choice; the clothes belong to the person. */
function mine(keep) {
  const p = PEOPLE.find(q => q.body === P.body), box = V.q('#fr-looks'); save(); setFace(V.q('.fr-me'), P.body, P.look); if (keep) return;
  box.hidden = p.looks < 2; box.innerHTML = p.looks < 2 ? '' : `<legend>Giysin</legend><div class="fr-people">${Array.from({ length: p.looks }, (_, i) => `<label class="fr-pt"><input type="radio" name="fr-look" value="${i}" ${i === P.look ? 'checked' : ''}>${face(p.body, i)}<span class="fr-sr">Giysi ${i + 1}</span></label>`).join('')}</div>`;
}

/** The people who are here: one row each, changed in place, so that nothing jumps under the finger. */
function refreshHere() {
  if (!V || V.screen !== 'here') return; const lost = phase() === 'lost', list = people(), box = V.q('.fr-list'), plate = V.q('.fr-plate'), looking = !lost && now() - openAt < 2500 && !list.length && !seen.size && !V.done.size;
  plate.classList.toggle('lost', lost); put(plate.querySelector('b'), lost ? 'Bağlantı koptu' : 'Çevrim içisin'); put(plate.querySelector('span'), lost ? 'Kendiliğinden yeniden bağlanıyor…' : P.name + (P.code && !bySecret() ? ` · oda: ${P.code}` : ''));
  const ids = new Set(list.map(p => p.id));
  for (const [id, r] of [...V.rows]) if (!ids.has(id)) { r.el.remove(); V.rows.delete(id); }
  for (const p of list) {
    let r = V.rows.get(p.id); if (!r) { r = row(p.id); V.rows.set(p.id, r); box.append(r.el); }
    const name = nameOf(p), open = V.more.has(p.id) !== list.length < 3, near = p.dist != null && p.dist < 2.5;
    setFace(r.face, ...lookOf(p)); put(r.name, name); put(r.where, peer(p.id)?.mine || p.mine ? 'Senin öteki sekmen' : p.where || ''); put(r.dist, [p.dist != null && !near ? `${metres(p.dist)} uzakta` : '', p.muted ? 'susturuldu' : ''].filter(Boolean).join(' · '));
    put(r.why, V.why === p.id && p.can === false ? p.why : ''); r.go.hidden = near; r.near.hidden = !near; r.go.disabled = lost; r.go.setAttribute('aria-label', `${name}: yanına git`);
    r.more.hidden = !open; r.who.setAttribute('aria-expanded', open); put(r.mute.lastElementChild, p.muted ? 'Susturmayı kaldır' : 'Sustur'); r.mute.setAttribute('aria-pressed', !!p.muted);
  }
  // just blocked: what it means, and the way back, in the same place
  for (const [k, d] of V.done) if (!V.q(`.fr-undo[data-k="${CSS.escape(k)}"]`)) {
    const u = mk('div', 'fr-undo'); u.dataset.k = k; u.setAttribute('role', 'status'); const t = mk('p'), b = mk('b', '', d.name); b.dir = 'auto'; t.append(b, ' engellendi. Onu görmezsin, yazdıkları gelmez. O seni, sen çevrimdışı olana ya da başka bir odaya geçene kadar görür.');
    const x = mk('button', 'btn ghost mini', 'Geri al'); x.dataset.act = 'unblock'; x.dataset.k = k; u.append(t, x); box.append(u);
  }
  for (const u of V.sh.el.querySelectorAll('.fr-undo')) if (!V.done.has(u.dataset.k)) u.remove();
  // nobody
  const none = V.q('.fr-none-here'), kind = list.length || lost ? '' : looking ? 'look' : V.done.size ? '' : 'alone';
  if (V.none !== kind) {
    V.none = kind; none.hidden = !kind; none.innerHTML = !kind ? '' : kind === 'look' ? `${way('go')}<p>Arkadaşların aranıyor…</p>`
      : `${way('wait')}<h4>Şu an başka kimse yok</h4><p>${byAccount() ? 'Arkadaşın çevrim içi olunca burada görünür.' : 'Arkadaşın bağlantıyı açıp katılınca burada görünür.'} Sen gezmeye devam et, gelince haber veririz.</p>${bySecret() ? '' : `<p class="note">${P.code ? 'Arkadaşın da aynı oda kodunu yazmalı: <b class="fr-c"></b>' : 'Arkadaşın bir oda kodu yazdıysa sen de aynısını yazmalısın.'}</p>`}`;
    put(none.querySelector('.fr-c'), P.code);
  }
  const foot = V.q('.fr-foot'), want = list.length ? 'write' : kind === 'alone' ? 'invite' : 'play'; if (foot.dataset.k !== want) { foot.dataset.k = want; foot.innerHTML = want === 'write' ? btn('write', 'Mesaj yaz', 'dark') : want === 'invite' ? (byAccount() ? btn('invite', 'Arkadaşını çağır') : btn('send', navigator.share ? 'Bağlantıyı gönder' : 'Bağlantıyı kopyala')) + btn('play', 'Oyuna dön', 'ghost') : btn('play', 'Oyuna dön', 'dark'); }
  V.q('.fr-call').hidden = lost || !list.length || list.length > 6; V.q('.fr-chat').hidden = !list.length && !!V.log.querySelector('.fr-none');
  const old = P.blocked.filter(b => !V.done.has(b.k)), bb = V.q('.fr-blkbox'), sig = old.map(b => b.k).join('|'); if (bb.dataset.k !== sig) { const was = bb.querySelector('.fr-fold')?.getAttribute('aria-expanded') === 'true'; bb.dataset.k = sig; bb.innerHTML = old.length ? fold('fr-blk', 'blk', `Engellediklerin (${old.length})`, was, blockedList()) : ''; for (const x of bb.querySelectorAll('.fr-out')) if (V.done.has(x.querySelector('button').dataset.k)) x.remove(); }
}
function row(id) {
  const el = mk('article', 'fr-row');
  el.innerHTML = `<div class="fr-row-m"><button class="fr-who" data-act="more"><span class="fr-face fr-av"></span><span class="tx"><b dir="auto"></b><span></span><span class="fr-far"></span></span><i class="ic fr-chev" aria-hidden="true">${I.down}</i></button><button class="btn mini" data-act="go">Yanına git</button><span class="fr-near" hidden>Yanında</span></div><p class="fr-why" role="status"></p>
    <div class="fr-row-b"><button class="fr-act" data-act="mute">${ic(I.mute)}<span></span></button><button class="fr-act" data-act="block">${ic(IC.ban)}<span>Engelle</span></button></div>`;
  for (const b of el.querySelectorAll('button')) b.dataset.id = id;
  const q = s => el.querySelector(s); return { el, why: q('.fr-why'), face: q('.fr-av'), name: q('.tx b'), where: q('.tx span'), dist: q('.fr-far'), who: q('.fr-who'), go: q('.btn'), near: q('.fr-near'), more: q('.fr-row-b'), mute: q('[data-act=mute]') };
}

// ---------------------------------------------------------------- on the street: the button, the line, the words of somebody out of sight, the card
let hb = null, L = null, card = null, tapping = false;             // L: { el, log, input }
const hudEl = () => document.getElementById('hud');
/** Called with every tick: the button is there only while somebody else is online (or the line is open). */
function street() {
  const hud = hudEl(); if (!hud) return; const list = people(), n = list.length, side = hud.querySelector('.side'), want = n > 0;
  if (want && !hb && side) { hb = mk('button', 'round fr-btn'); hb.innerHTML = `${ic(I.chat)}<span class="fr-n" hidden></span>`; hb.addEventListener('click', () => { sfx('tap'); openLine(); }); side.append(hb); bindTap(); }
  if (!want && hb) { hb.remove(); hb = null; } else if (hb && !hb.isConnected) side?.append(hb);
  if (hb) { const c = hb.querySelector('.fr-n'); c.hidden = !unread; put(c, unread > 9 ? '9+' : String(unread)); const a = unread ? `Sohbet, ${unread} yeni mesaj` : 'Sohbet'; if (hb.getAttribute('aria-label') !== a) { hb.setAttribute('aria-label', a); hb.title = 'Sohbet (Y)'; } }
  const away = hud.classList.contains('cam-on') || document.body.classList.contains('chatting');         // the camera, or a talk with somebody of the street
  if (L) { if (away || !online()) closeLine(); else lineState(list); }
  if (card) { const p = person(card.id); if (away || !p || E.modal || (p.dist != null && p.dist > 40)) closeCard(); else put(card.sub, near(p)); }
}
const near = p => (p.dist != null ? (p.dist < 2.5 ? 'Yanında' : `${metres(p.dist)} uzakta`) : p.where || '');

export function openLine({ write = false } = {}) {
  const hud = hudEl(); if (!hud || !online()) return; closeCard(); if (L) { if (write) L.input.focus(); return; }
  releasePointer(); unread = 0; const el = mk('section', 'fr-line'); el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Sohbet');
  el.innerHTML = `<header><b>Sohbet</b><span class="fr-line-who" dir="auto"></span><button class="fr-x" aria-label="Sohbeti kapat">${ic(IC.x)}</button></header>
    <div class="fr-log" role="log" aria-live="polite" tabindex="0" aria-label="Son mesajlar"></div>
    <form class="fr-form" novalidate><input type="text" maxlength="${MAX_TEXT}" placeholder="Mesaj yaz" aria-label="Mesajın" autocomplete="off" autocapitalize="sentences" enterkeyhint="send"><span class="fr-left" aria-live="polite"></span><button class="fr-send" aria-label="Gönder">${ic(I.send)}</button></form>
    <div class="fr-quick" role="group" aria-label="Hazır sözler">${PHRASES.map((t, i) => `<button data-p="${i}">${t}</button>`).join('')}</div>
    <div class="fr-quick g" role="group" aria-label="Hareketler">${GESTURES.map(([k, n, g]) => `<button data-g="${k}">${ic(g)}${n}</button>`).join('')}</div>`;
  const q = s => el.querySelector(s); L = { el, log: q('.fr-log'), input: q('input'), who: q('.fr-line-who'), left: q('.fr-left') };
  el.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); closeLine(); } });      // the game's own keys stay still; a key that is let go must reach the game, or the player would walk on
  q('form').addEventListener('submit', e => { e.preventDefault(); if (send(L.input.value)) { sfx('tap'); L.input.value = ''; count(); } });
  L.input.addEventListener('input', count);
  el.addEventListener('mousedown', e => { if (e.target.closest('.fr-quick button, .fr-send') && document.activeElement === L.input) e.preventDefault(); });       // an open keyboard stays open
  el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.classList.contains('fr-x')) { sfx('tap'); closeLine(); } else if (b.dataset.p ? send(PHRASES[b.dataset.p]) : b.dataset.g ? gesture(b.dataset.g) : false) sfx('tap'); });
  hud.append(el); hud.classList.add('fr-on'); fillLog(L.log, 'Yaz ya da aşağıdan seç.'); lineState(people()); size(); addEventListener('resize', size); street(); if (write) L.input.focus({ preventScroll: true });
}
function count() { const n = MAX_TEXT - [...L.input.value].length; put(L.left, n <= 20 ? String(Math.max(0, n)) : ''); }
/** Toasts come below the line. */
function size() { if (L) hudEl().style.setProperty('--fr-h', L.el.offsetHeight + 'px'); }
function lineState(list) {
  const lost = phase() === 'lost', none = !list.length; put(L.who, lost ? 'Bağlantı koptu, yeniden bağlanıyor…' : none ? 'Şu an başka kimse yok' : list.map(nameOf).join(', '));
  const off = lost || none; if (L.off !== off) { L.off = off; L.el.classList.toggle('off', off); for (const b of L.el.querySelectorAll('.fr-quick button, .fr-send')) b.disabled = off; }
}
export function closeLine() { if (!L) return; L.el.remove(); L = null; removeEventListener('resize', size); hudEl()?.classList.remove('fr-on'); document.activeElement?.blur?.(); }       // not back to the button: Enter belongs to the game again

/** Words of somebody the player does not see at the moment: among the messages of the game, a tap opens the line. */
function peek(m) {
  const box = document.getElementById('h-toasts'); if (!box) return; box.querySelector('.fr-peek')?.remove();
  const b = mk('button', 'toast fr-peek'), t = mk('span'), n = mk('b', '', m.name), w = mk('span', '', m.text); n.dir = w.dir = 'auto'; t.append(n, w); b.innerHTML = ic(I.chat); b.append(t);
  b.addEventListener('click', () => { sfx('tap'); b.remove(); openLine(); }); box.append(b); while (box.children.length > 3) box.firstElementChild.remove();
  setTimeout(() => { b.classList.add('out'); setTimeout(() => b.remove(), 450); }, 5000);
}

export function openCard(id) {
  const hud = hudEl(), p = person(id); if (!hud || !p || E.modal) return; if (card?.id === id) return; closeCard(); closeLine(); releasePointer(); sfx('tap');
  const el = mk('section', 'fr-card'), name = nameOf(p); el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', name);
  el.innerHTML = `<div class="fr-card-h"><span class="fr-face fr-av"></span><div><b dir="auto"></b><span></span></div><button class="fr-x" aria-label="Kapat">${ic(IC.x)}</button></div>
    <div class="fr-card-b"><button data-c="wave">${ic(I.hand)}El salla</button><button data-c="write">${ic(I.chat)}Yaz</button><button data-c="photo">${ic(I.camera)}Fotoğrafını çek</button></div>`;
  setFace(el.querySelector('.fr-av'), ...lookOf(p)); put(el.querySelector('b'), name); card = { id, el, sub: el.querySelector('.fr-card-h div span'), t: 0 }; put(card.sub, near(p));
  el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeCard(); } });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return; const c = b.dataset.c; sfx('tap');
    if (c === 'wave') { if (gesture('wave')) toast('El salladın.', { icon: I.hand }); closeCard(); }
    else if (c === 'write') openLine({ write: true });
    else if (c === 'photo') { closeCard(); face2(id); (await import('./photo.js')).openCamera(); }
    else closeCard();
  });
  hud.append(el); hud.classList.add('fr-carded'); card.t = setTimeout(closeCard, 9000);
}
export function closeCard() { if (!card) return; clearTimeout(card.t); card.el.remove(); card = null; hudEl()?.classList.remove('fr-carded'); }

// ---------------------------------------------------------------- where a friend is on the screen
const spot = id => (person(id)?.dist != null && F.spot?.(id)) || null;
/** A house between him and me (the rule by which js/game/friends.js shows only his sign): what he says is then told like something from behind me, and nobody is tapped on through a wall. */
function houseBetween(s) {
  const w = E.world, me = E.player, dx = s.x - me.x, dz = s.z - me.z, far = Math.hypot(dx, dz); if (!w?.walkable || !w.heights?.dist) return false; let run = 0;
  for (let t = 1; t < far - 1; t++) { const x = me.x + dx * t / far, z = me.z + dz * t / far; run = !w.walkable(x, z) && w.heights.dist(x, z) <= 0 ? run + 1 : 0; if (run > 2) return true; } return false;
}
/** The box of a friend in CSS pixels, or null when he is not in front of the camera. */
function boxOf(id) {
  const s = spot(id), c = E.camera, cv = document.getElementById('game'); if (!s || !c || !cv) return null; const v = c.matrixWorldInverse.elements, m = c.projectionMatrix.elements, r = cv.getBoundingClientRect();
  const at = y => { const p = [0, 1, 2].map(i => v[i] * s.x + v[4 + i] * y + v[8 + i] * s.z + v[12 + i]); return p[2] > -0.3 ? null : [r.left + (m[0] * p[0] / -p[2] + 1) / 2 * r.width, r.top + (1 - (m[5] * p[1]) / -p[2]) / 2 * r.height]; };
  const a = at(s.y + 1.85), b = at(s.y); if (!a || !b) return null; const h = Math.max(44, b[1] - a[1]), w = Math.max(44, h * 0.42), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
  return { x, y, l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2, seen: x > r.left && x < r.right && a[1] < r.bottom && b[1] > r.top && !houseBetween(s) };
}
const inSight = id => { const p = person(id); return !!p && p.dist != null && p.dist < 30 && !!boxOf(id)?.seen; };
const face2 = id => { const s = spot(id), p = E.player; if (s && !E.rig) { p.yaw = Math.atan2(s.x - p.x, s.z - p.z); p.pitch = 0; } };
/** A short tap on a friend opens his card; walking and looking around stay as they are. */
function bindTap() {
  const cv = document.getElementById('game'); if (!cv || tapping) return; tapping = true; let d = null;
  cv.addEventListener('pointerdown', e => { d = E.modal || !hb || hudEl().classList.contains('cam-on') ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: now(), way: 0, lock: document.pointerLockElement === cv }; }, { passive: true });
  cv.addEventListener('pointermove', e => { if (d?.id === e.pointerId) d.way = Math.max(d.way + (d.lock ? Math.hypot(e.movementX, e.movementY) : 0), Math.hypot(e.clientX - d.x, e.clientY - d.y)); }, { passive: true });
  cv.addEventListener('pointerup', e => {
    const k = d; d = null; if (!k || k.id !== e.pointerId || now() - k.t > 400 || k.way > 12) return;
    const r = cv.getBoundingClientRect(), x = k.lock ? r.left + r.width / 2 : k.x, y = k.lock ? r.top + r.height / 2 : k.y; let best = null, bd = 1e9;
    for (const p of people()) if (p.dist != null && p.dist < 40) { const b = boxOf(p.id); if (b?.seen && x > b.l && x < b.r && y > b.t && y < b.b && p.dist < bd) { bd = p.dist; best = p.id; } }
    if (best != null) openCard(best); else closeCard();
  }, { passive: true });
  // Y writes: with a mouse the pointer is held by the game, so the button cannot be reached
  addEventListener('keydown', e => { if ((e.key === 'y' || e.key === 'Y') && hb && !L && !E.modal && G.started && !e.repeat && !(e.target instanceof HTMLInputElement) && !hudEl().classList.contains('cam-on')) { e.preventDefault(); openLine({ write: true }); } });
}
