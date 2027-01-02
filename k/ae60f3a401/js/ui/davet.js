// The way in with friends (brief 56): the card on the title screen for whoever opens <page>#oda=<code>, the shared journey behind it, the first minute in the departures hall.
//
//   prepare()                 before the engine starts: style sheet, and what the loading plate says
//   saved()                   the journey that was begun with the code in the address, or null
//   openRoom(host)            the card. host: { begin(state, isNew), solo(), veil(text), unveil(), hold(on) } from js/main.js. Without a code in the address the way leads back to
//                             the journey that was played last (else to the room whose link was sent from here); only when there is none, a new room is made. The code is put into the address
//   leave()                   away from the friends (back to the title, or into the solo game)
//   sameRoom()                the address still names the room that is being played
//
// Loaded by js/main.js only when it is needed: a solo game never sees any of it. The journey has its own save (js/game/state.js), the solo game is not touched.
import { openSheet, ask, closeAll, closeTop } from './sheets.js';
import { nameOfPlace } from './menu.js';
import { toast, hint } from './hud.js';
import { IC } from './icons.js';
import { PEOPLE, myCard, goOnlineNow, sendLink, roomLink, SECRET } from './friends.js';
import { E, place, storePos, rescan } from '../game/engine.js';
import { G, save, notify, readRoomSave, roomSaves, wipeRoomSave, trimRooms, holdRoom, roomIsMine, isTabKey } from '../game/state.js';
import { dropImage } from '../game/album.js';
import { groupStart } from '../game/group_trip.js';
import { meetingSpot, meetingSpots, facing, taken } from '../game/meeting.js';
import { cleanName, MAX_NAME } from '../net/wire.js';
import { roomName } from '../net/link.js';
import { initAudio, sfx } from '../core/audio.js';
import { eur, esc, fmtClock } from '../core/util.js';

const MINE = 'ts3d.oda.benim', CARD = 'ts3d.friends.v1';           // the room this device has made (its link is offered again);  the card of js/ui/friends.js
const I = { send: '\uf1d8', people: '\uf500', broken: '\uf127', link: '\uf0c1' };
const ic = g => `<i class="ic" aria-hidden="true">${g}</i>`, wait = ms => new Promise(r => setTimeout(r, ms));
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* this visit only */ } };

// ---------------------------------------------------------------- the code in the address
let net = null, F = null;                         // js/net/link.js and the friends of js/game/friends.js
/** { code } or { code: '', broken: true } or null. A messenger may have hung a full stop or a bracket on the link, or cut it off. */
export function inAddress() {
  const m = /[#&]oda=([^&]*)/.exec(location.hash); if (!m) return null; let s = m[1]; try { s = decodeURIComponent(s); } catch (e) { s = s.replace(/%.?.?/g, ' '); }
  s = s.trim().toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''); const cut = /[^a-z0-9-]/.test(s) || s.length < 6 || s.length > 40 || (net?.carrierName() === 'mqtt' && !/^[a-z0-9]+(-[a-z0-9]{4}){3,}$/.test(s));
  return cut ? { code: '', broken: true } : { code: s };
}
const setAddress = (code, push) => { try { history[push ? 'pushState' : 'replaceState']({ dv: 1 }, '', '#oda=' + encodeURIComponent(code)); } catch (e) { /* the link itself is right */ } };
export const saved = () => { const a = inAddress(); return a?.code ? readRoomSave(a.code) : null; };
export const sameRoom = () => !!G.s.oda && inAddress()?.code === G.s.oda;

export function prepare() {
  for (const f of ['css/friends.css', 'css/davet.css']) if (!document.querySelector(`link[href*="${f}"]`)) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../' + f, import.meta.url).href; document.head.append(l); }
  return import('../net/link.js').then(m => { net = m; m.warmUp?.(); }).catch(() => {});
}

// ---------------------------------------------------------------- the card
let H = null, card = null, busy = false, room = '';
const looks = PEOPLE.map(p => Math.floor(Math.random() * p.looks));       // the same person in other clothes: two friends who choose alike still differ

export async function openRoom(host, { note = '' } = {}) {
  H = host; await prepare(); card?.close(); let a = inAddress();
  if (!a) { const code = roomSaves()[0]?.oda || lsGet(MINE) || ''; if (code) setAddress(code, true); a = code && inAddress(); if (!a?.code) { a = { code: newRoom() }; setAddress(a.code, true); } }
  room = a.code; return a.broken ? damaged() : show(note);
}
const newRoom = () => { const code = net ? net.newCode() : 'paris-' + Math.random().toString(36).slice(2, 10); lsSet(MINE, code); return code; };
/** The first time a person is drawn by lot, and the name stays empty with a proposal in it. Later the device remembers both. */
function me() {
  let o = {}; try { o = JSON.parse(lsGet(CARD) || '{}') || {}; } catch (e) { /* a fresh card */ }
  if (!PEOPLE.some(p => p.body === o.body)) { const k = Math.floor(Math.random() * PEOPLE.length); return { ...myCard({ body: PEOPLE[k].body, look: looks[k] }), first: true }; }
  return { ...myCard(), first: !cleanName(o.name) || !lsGet(MINE + '.ad') };
}
function what() {
  const c = net?.carrierName();
  return c === 'mqtt' ? SECRET : 'Yalnız takma adın, görünüşün, oyundaki yerin ve yazdıkların arkadaşlarına gider. Hiçbiri saklanmaz.';
}
const frame = (body, cls = '') => `<div class="dv-wrap ${cls}"><div class="title-sign dv-sign"><i class="ic">${IC.depart}</i><h1 lang="en">Tourist Simulator 3D</h1><p>İstanbul'dan Paris'e</p></div>
  <section class="dv-card" role="dialog" aria-modal="true" aria-labelledby="dv-t"><header>${ic(I.people)}<h2 id="dv-t">Arkadaşlarınla oyna</h2></header>${body}</section></div>`;

function show(note) {
  const old = readRoomSave(room), m = me(), mine = lsGet(MINE) === room; busy = false;
  const lead = note ? `<p class="dv-lead dv-word" role="status">${note}</p>` : old ? `<p class="dv-lead">Yolculuğun seni bekliyor:<br><b>${esc(nameOfPlace(old))}</b> · Gün ${old.day}, ${fmtClock(old.min)} · ${eur(old.money)}</p>`
    : mine ? '<p class="dv-lead">Bağlantıyı arkadaşlarına gönder: Sabiha Gökçen\'de buluşun, aynı uçakla Paris\'e uçun.</p>' : '<p class="dv-lead">Bu bağlantıyı açan herkes Sabiha Gökçen\'de buluşur, aynı uçakla Paris\'e uçarsınız.</p>';
  const sh = card = openSheet({ cls: 'title dv', bare: true, dismiss: false, onClose: () => { if (card === sh) card = null; removeEventListener('resize', room4keys); window.visualViewport?.removeEventListener('resize', room4keys); }, html: frame(`<div class="dv-b">
      <div class="dv-main">${lead}
      ${mine ? `<button class="btn dark dv-send" data-act="send">${ic(I.send)}<span>Bağlantıyı gönder</span></button><p class="dv-url" hidden></p>` : ''}
      <div class="dv-field"><label for="dv-name">Takma adın</label><small id="dv-hint">Gerçek adını yazma</small><input type="text" id="dv-name" maxlength="${MAX_NAME}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" aria-describedby="dv-hint"></div>
      <fieldset class="dv-people"><legend class="fr-sr">Görünüşün</legend><div class="dv-row">${PEOPLE.map((p, i) => `<label class="fr-pt"><input type="radio" name="dv-body" value="${i}" ${p.body === m.body ? 'checked' : ''}><span class="fr-face" style="--r:${i};--c:${p.body === m.body ? m.look : looks[i]}"></span><span class="fr-sr">${p.n}</span></label>`).join('')}</div></fieldset></div>
      <div class="dv-go">${old ? `<button class="btn dv-join" data-act="cont">Devam et</button>` : `<button class="btn dv-join" data-act="join">Katıl</button>`}
      <div class="dv-notes">${old ? '' : '<p>700 € oyun parasıyla başlarsın; Paris biletin (120 €) bütçenden alınmış olur.</p>'}<p>${what()}</p></div>
      <div class="dv-foot">${old ? '<button class="dv-quiet" data-act="again">Baştan başla</button>' : ''}${old || mine ? '<button class="dv-quiet" data-act="new">Yeni oda</button>' : ''}<button class="dv-quiet" data-act="solo">Tek başına oyna</button></div></div></div>`) });
  const name = sh.q('#dv-name'); name.placeholder = m.name; if (!m.first) name.value = m.name;
  name.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
  const row = sh.q('.dv-row'), on = () => row.querySelector('input:checked');
  const middle = smooth => { const l = on()?.parentElement; if (l) row.scrollTo({ left: l.offsetLeft - (row.clientWidth - l.offsetWidth) / 2, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' }); };
  middle(); row.addEventListener('change', () => { sfx('tap'); middle(true); });
  const keep = () => { const i = +(on()?.value ?? 0), n = cleanName(name.value) || m.name; lsSet(MINE + '.ad', cleanName(name.value) ? '1' : ''); return myCard({ name: n, body: PEOPLE[i].body, look: PEOPLE[i].body === m.body ? m.look : looks[i], code: room }); };
  sh.on('send', async () => { keep(); tellSent(await sendLink(), sh.q('.dv-send span'), sh.q('.dv-url')); });
  sh.on('join', () => enter(keep(), true)); sh.on('cont', () => enter(keep(), false));
  sh.on('new', async () => {
    if (old && !(await ask({ title: 'Yeni oda', icon: I.link, text: 'Yeni bir bağlantı yapılır; onu arkadaşlarına yeniden göndermen gerekir. Eski bağlantıda kalanlar seni göremez. Bu yolculuğun silinmez: eski bağlantıyla dönebilirsin.', yes: 'Yeni oda aç', no: 'Vazgeç' }))) return;
    setAddress(newRoom()); sh.close(); openRoom(H);
  });
  sh.on('again', async () => { if (await ask({ title: 'Baştan başla', icon: IC.undo, text: 'Bu yolculuktaki ilerlemen silinir ve Sabiha Gökçen\'den yeniden başlarsın. Tek başına oynadığın oyun etkilenmez.', yes: 'Baştan başla', no: 'Vazgeç' })) enter(keep(), true, true); });
  sh.on('solo', () => { leave(); sh.close(); H.solo(); });
  addEventListener('resize', room4keys); window.visualViewport?.addEventListener('resize', room4keys); room4keys(); return sh;
}
/** The keyboard of a telephone covers the lower half without telling the page: the card then uses only the part that is seen. */
function room4keys() { const w = card?.q('.dv-wrap'), v = window.visualViewport; if (!w) return; const less = v && innerHeight - v.height > 90; w.style.height = less ? Math.round(v.height) + 'px' : ''; w.classList.toggle('keys', !!less || innerHeight < 340 && innerWidth < innerHeight * 1.5); }
function tellSent(how, label, url) {
  if (how === 'closed') return; const was = label.dataset.was ||= label.innerHTML;
  if (how === 'failed') { if (url) { url.textContent = roomLink(); url.hidden = false; } label.textContent = 'Bağlantıyı elle kopyala'; return; }
  label.textContent = how === 'copied' ? 'Kopyalandı' : 'Gönderildi'; setTimeout(() => { label.innerHTML = was; }, 2600);
}
/** The end of the code was lost on the way: a room with half a code would be an empty one, and nobody would know why. */
function damaged() {
  const sh = card = openSheet({ cls: 'title dv', bare: true, dismiss: false, onClose: () => { if (card === sh) card = null; }, html: frame(`<div class="dv-b"><div class="dv-main"><p class="dv-lead">Bu bağlantı eksik gelmiş. Arkadaşından bağlantıyı yeniden göndermesini iste ya da mesajdaki bağlantının tamamına dokun.</p></div>
    <div class="dv-go"><button class="btn" data-act="new">Yeni bir buluşma aç</button><div class="dv-foot"><button class="dv-quiet" data-act="solo">Tek başına oyna</button></div></div></div>`) });
  sh.on('new', () => { setAddress(newRoom()); sh.close(); openRoom(H); });
  sh.on('solo', () => { sh.close(); H.solo(); }); return sh;
}

// ---------------------------------------------------------------- into the journey
/** Which of the game's own presets comes nearest to the person of the card (mirror, photographs, the café). */
const PRESET = { female_adult_05: 1, female_adult_14: 1, female_adult_15: 1, elise: 5, marta: 5, male_adult_02: 0, male_adult_12: 4, male_adult_07: 0, bastien: 6, male_adult_01: 4 };
async function enter(who, isNew, again = false) {
  if (busy) return; const kept = readRoomSave(room);                                                       // as it is now: another tab may have gone on, or begun, since the card was drawn
  if (!again && isNew === !!kept) { card?.close(); return void openRoom(H, { note: kept ? 'Bu yolculuk başka bir sekmede başlamış. Kaldığı yerden sürdürebilirsin.' : 'Bu yolculuğun kaydı bu telefonda artık yok. Baştan katılabilirsin.' }); }
  busy = true; initAudio();                                                              // sound may start only inside a touch
  const code = room, b = card?.q('.dv-join'); if (b) { b.disabled = true; b.textContent = 'Hazırlanıyor…'; }
  let s = isNew ? null : kept; if (isNew) { for (const a of kept?.album || []) dropImage(a.k); wipeRoomSave(code); s = groupStart(who.name); }
  for (const o of trimRooms(code)) for (const a of o.album || []) dropImage(a.k); holdRoom(code);
  s.oda = code; s.name = who.name; s.body = PRESET[who.body] ?? 0; s.person = { body: who.body, look: who.look };
  H.hold(true); H.veil(isNew || s.scene === 'saw' ? 'Sabiha Gökçen\'e giriyorsun…' : 'Kaldığın yer hazırlanıyor…', 'Yolculuk başlıyor'); await wait(80); card?.close();
  try { history.pushState({ dv: 2 }, ''); } catch (e) { /* the back button then leaves the page */ }
  first = false; const on = online(); try { await H.begin(s, isNew); } catch (e) { console.error('ortak yolculuk başlayamadı', e); G.started = false; H.fail('Bir şey ters gitti. Yolculuğun duruyor; yeniden dene.'); }
  if (!G.started) { H.hold(false); busy = false; return; }                                                  // the place did not load: the plate says so and offers to try again
  if (isNew) { H.veil('Arkadaşların aranıyor…'); await Promise.race([on, wait(3500)]); if (F?.online) await wait(450); try { arrive(); } catch (e) { console.error('buluşma yeri', e); } }
  H.hold(false); H.unveil(); busy = false; rescan(); save(true);
  if (isNew) { const t = s.ticket; notify(`Paris biletin hazır: ${t?.flight || 'AK 1829'}. Arkadaşlarınla buluş, sonra birlikte check-in'e gidin.`, IC.ticket); firstWords(t); }
  watch();
}
/** The first minute: how to move, and what comes next. */
function firstWords(t) {
  const touch = matchMedia('(pointer: coarse)').matches; hint(touch ? 'Sol alt: yürü · Sağ taraf: etrafa bak' : 'W A S D: yürü · Fare: bak · E: etkileşim'); setTimeout(() => hint(''), 12000);
  toast(`Birlikte check-in'e gidin: ${t?.counter || 'D adası'}. Üstteki göreve dokunursan kendiliğinden yürürsün.`, { icon: IC.depart, ms: 11000 });
}
/** Comes online with the card of this device. Never throws; `why` is the reason when it did not work. */
let why = '', trying = false, first = false, quiet = false, failedAt = 0, fails = 0;       // quiet: tried again by itself, the bar stays as it is
async function online() {
  if (trying) return; trying = true; why = '';
  try { F ||= (await import('../game/friends.js')).friends; const r = await goOnlineNow({ quiet: true }); why = r && r !== 'stopped' ? r : F.online ? '' : r || 'network'; } catch (e) { console.warn('çevrim içi:', e); why = 'network'; }
  trying = quiet = false; failedAt = performance.now(); fails = why ? fails + 1 : 0;
}
export function leave() { stopWatch(); spot = null; try { F?.goOffline(); } catch (e) { console.warn(e); } }

// ---------------------------------------------------------------- the first minute: my place among the others, and my eyes on them
let spot = null;                                  // where I was put, until I move by myself
const here = () => { const L = []; for (const p of F?.link?.peers?.values() || []) if (p.data?.scene === E.sceneId && !p.data.place && Number.isFinite(p.data.x)) L.push({ id: p.id, x: p.data.x, z: p.data.z }); return L; };
/** Half the angle that is seen sideways, in degrees. */
const half = () => { const c = E.camera; return Math.atan(Math.tan(c.fov * Math.PI / 360) * c.aspect) * 180 / Math.PI; };
function arrive() {
  const L = here(), at = meetingSpot(E.sceneId, F?.link?.me?.id || Math.random(), L, half()); if (!at) return;
  place(at); stand(); storePos();
}
const stand = () => { const p = E.player; spot = { scene: E.sceneId, x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch, to: { yaw: p.yaw, pitch: p.pitch }, seen: '', since: performance.now() }; };
/** The journey itself has put me on a meeting place of another scene (in front of the Arc, js/game/group_trip.js): there I turn to my friends as well. */
let was = null;
function landed() { if (E.world === was || !E.ready) return; was = E.world; const p = E.player; if (spot?.scene !== E.sceneId && meetingSpots(E.sceneId).some(q => Math.hypot(q.x - p.x, q.z - p.z) < 0.03)) stand(); }
/** As long as I have not touched anything: whoever came to the same place at the same moment moves one place on (the larger number), and I turn to a friend who arrives. */
function settle(dt) {
  const p = E.player, m = spot; if (!m) return; if (E.sceneId !== m.scene || Math.hypot(p.x - m.x, p.z - m.z) > 0.02 || Math.abs(p.yaw - m.yaw) > 0.002 || Math.abs(p.pitch - m.pitch) > 0.002) { spot = null; return; }
  const L = here(), t = performance.now(), key = L.map(o => o.id).join(), id = String(F?.link?.me?.id || '');
  if (key !== m.seen) { m.seen = key; m.since = t; }
  if (t - m.since < 6000 && t - (m.at || 0) > 250) {                                                        // a friend who has just come may still be put on his place
    m.at = t; if (L.some(o => String(o.id) < id && taken(p, o))) { arrive(); return; } if (L.length) m.to = facing(m.scene, p, L, half());
  }
  const d = Math.atan2(Math.sin(m.to.yaw - p.yaw), Math.cos(m.to.yaw - p.yaw)), k = Math.min(1, dt * 3.2); if (Math.abs(d) < 0.002 && Math.abs(m.to.pitch - p.pitch) < 0.002) return;
  p.yaw += d * k; p.pitch += (m.to.pitch - p.pitch) * k; m.yaw = p.yaw; m.pitch = p.pitch;
}

// ---------------------------------------------------------------- the bar: on the way, alone, no connection
let timer = 0, raf = 0, bar = null, shut = '', since = 0, lastT = 0;
const WHY = {
  network: ['Bağlantı kurulamadı.', 'Wi‑Fi\'yi kapatıp mobil veriyle dene.<span class="more"> O zamana kadar tek başına gezebilirsin.</span>'], limit: ['Oda dolu.', 'Bir odada en çok 8 kişi olabilir. Biri çıkınca yeniden dene.'],
  no_carrier: ['Buradan çevrim içi olunamıyor.', 'Bağlantıyı telefonunun kendi tarayıcısında aç (Chrome ya da Safari).'],
};
function watch() { stopWatch(); shut = ''; since = lastT = performance.now(); timer = setInterval(look, 400); look(); const f = t => { raf = requestAnimationFrame(f); const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t; if (!E.modal && G.started) { landed(); settle(dt); } }; raf = requestAnimationFrame(f); }
function stopWatch() { clearInterval(timer); cancelAnimationFrame(raf); timer = raf = 0; bar?.el.remove(); bar = null; document.getElementById('hud')?.classList.remove('dv-barred'); }
function look() {
  if (!G.started || !G.s.oda) return stopWatch();
  const a = inAddress(); if (a?.code && a.code !== G.s.oda && F?.online && F.link?.room === roomName(a.code)) { wipeRoomSave(G.s.oda); G.s.oda = room = a.code; lsSet(MINE, a.code); holdRoom(); save(true); }        // "Yeni oda" in the telephone: the journey goes along. (Another link opened in this page: the connection is still in the old room, js/main.js loads the page again)
  if (!roomIsMine()) return away();
  const n = F?.link?.peers?.size || 0, st = F?.link?.state; if (n) first = true;
  if (why === 'network' && !trying && !document.hidden && performance.now() - failedAt > Math.min(60000, 10000 * fails)) { quiet = true; online().then(look); }        // a tunnel, a lift: it comes back by itself
  const want = quiet ? 'fail' : trying ? (performance.now() - since > 1200 ? 'wait' : '') : why ? 'fail' : st === 'open' && !n && !first && !E.rig && E.sceneId !== 'aircraft' ? 'alone' : '';
  if (want !== shut) shut = ''; paint(want && shut !== want ? want : ''); if (!want) shut = '';
}
function paint(k) {
  const hud = document.getElementById('hud'); if ((bar?.k || '') === k || !hud) return; hud.classList.toggle('dv-barred', !!k); bar?.el.remove(); bar = null; if (!k) return;
  const w = WHY[why] || WHY.network, T = { wait: ['Bağlanıyor…', 'Beklerken gezebilirsin.'], alone: ['Çevrim içisin.', 'Arkadaşların bağlantıyı açınca burada görünür.'], fail: w }[k], el = document.createElement('section'); el.className = 'dv-bar ' + k; el.setAttribute('role', 'status');
  el.innerHTML = `<i class="ic dv-i" aria-hidden="true">${k === 'fail' ? I.broken : I.people}</i><p><b>${T[0]}</b> ${T[1]}</p>${k === 'wait' ? '' : `<button class="dv-x" aria-label="Kapat">${ic(IC.x)}</button><button class="btn dv-do">${k === 'fail' ? 'Yeniden dene' : `${ic(I.send)}<span><span class="more">Bağlantıyı </span>gönder</span>`}</button><p class="dv-url" hidden></p>`}`;
  el.querySelector('.dv-x')?.addEventListener('click', () => { sfx('tap'); shut = k; paint(''); });
  el.querySelector('.dv-do')?.addEventListener('click', async () => { sfx('tap'); if (k === 'fail') { why = ''; since = performance.now() - 1200; online().then(look); look(); return; } tellSent(await sendLink(), el.querySelector('.dv-do span'), el.querySelector('.dv-url')); });
  bar = { k, el }; hud.append(el);
}

// ---------------------------------------------------------------- the back button, another tab
/** The same link was opened in another tab of this browser: one player is enough, the newer one goes on. */
function away() { if (!G.started || !G.s.oda) return; leave(); G.started = false; closeAll(); H.title({ note: 'Oyun başka bir sekmede sürüyor. Buradan devam edersen orası durur.' }); }
addEventListener('storage', e => { if (isTabKey(e.key) && !roomIsMine()) away(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && G.started && G.s.oda && !roomIsMine()) away(); });
/** The first press of the back button closes what is open or opens the pause menu; the next one leaves the page (the journey is saved). */
addEventListener('popstate', () => { if (!G.started || !G.s.oda || !sameRoom()) return; try { history.pushState({ dv: 2 }, ''); } catch (e) { /* ignore */ } storePos(); save(true); if (!closeTop()) E.hooks.pause?.(); });
