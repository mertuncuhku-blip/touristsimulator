// From the gate's card reader to the city: jet bridge, cabin, the flight (watched or skipped) and the arrivals hall.
// The trip lives in G.s.trip = { code, flight, seat, dur (game minutes), hold (suitcase checked in), stage, applied,
// bagAt, claimed }. stage: 'board' (walking to the seat) | 'seated' | 'fly' | 'landed' | 'hall'.
import { E, place, rescan } from '../game/engine.js';
import { G, passTime, absMin, save, notify, changed, bagAdd } from '../game/state.js';
import { openSheet, tell } from '../ui/sheets.js';
import { toast, setTask } from '../ui/hud.js';
import { openShop } from './shop.js';
import { travel } from './travel.js';
import { destOf } from '../data/flights.js';
import { CITY, cityByAirport } from '../data/cities.js';
import { eur, fmtClock, esc, clamp } from '../core/util.js';
import { sfx, setEngine, setAmbience } from '../core/audio.js';
import { IC } from '../ui/icons.js';
import { occupiedSeats, ROWS } from './airport.js';
import { enterCity, weatherAt } from './city.js';

const trip = () => G.s.trip;
/** Friends who fly together (js/game/group_trip.js, brief 56): null on a journey of one's own, and then everything here is as it always was. */
const grp = () => (G.s.trip?.group ? E.hooks.group || null : null);
export const inAircraft = () => E.world?.id === 'aircraft' && !!G.s.trip;
export const inArrivals = () => !!E.world?.setClaim && !!G.s.trip;
const cityKey = tr => cityByAirport(tr.code);
const poi = id => E.world?.pois.find(o => o.id === id) || null;
const PHASE = { parked: 'Kapıda', pushback: 'Kapıdan ayrılış', taxi: 'Piste gidiş', takeoff: 'Kalkış', climb: 'Tırmanış', cruise: 'Seyir', descent: 'Alçalma', landing: 'İniş', taxi_in: 'Kapıya gidiş', arrived: 'Varış' };
/** Central Europe is one hour behind Türkiye in the game's season. */
const ZONE_SHIFT = -60;

// ---------------------------------------------------------------- scene options (also used when a save is reloaded)
export function aircraftOpts() {
  const tr = trip(), d = destOf(tr.code), k = cityKey(tr), land = G.s.min + (tr.dur - tr.applied) + (tr.done ? 0 : ZONE_SHIFT);   // local time at the destination
  const wx = k ? weatherAt(k, G.s.day, clamp(land / 60, 0, 23.9)) : null;
  return { flight: tr.flight, from: 'SAW', to: tr.code, toCity: d.city, fromCity: 'İstanbul', seat: tr.seat, rows: ROWS, occupied: [...occupiedSeats({ flight: tr.flight, dep: tr.dep, group: tr.group })],
    phase: (tr.stage === 'fly' && !grp()?.inAir(tr)) || tr.stage === 'landed' ? 'arrival' : 'boarding', atmosphere: E.atmo, weatherTo: wx ? { clouds: wx.clouds, rain: wx.rain } : undefined, exitTo: 'arrivals' };
}
export function arrivalsOpts() { const tr = trip(), k = cityKey(tr); return { code: tr.code, city: destOf(tr.code).city, lang: CITY[k]?.lang || 'nl' }; }
/** Where a reloaded save without a usable position starts in these scenes. */
export const tripSpawn = id => (id === 'arrivals' ? 'bridge' : trip()?.stage === 'board' ? 'bridge' : 'seat');

// ---------------------------------------------------------------- boarding
export const newTrip = t => ({ code: t.code, flight: t.flight, seat: t.seat, dep: t.dep, dur: destOf(t.code).dur, hold: t.bagMode === 'hold', stage: 'board', applied: 0, ...(t.group ? { group: true } : {}) });
/** Called by the gate once the boarding pass has been read at the right gate, at the right time. */
export function boardFlight() {
  const s = G.s, t = s.ticket; if (!t || s.trip) return;
  const zone = s.zone;
  try { E.world.openGate?.(t.gate, true); } catch (e) { /* the test hall has no doors */ }
  sfx('door');
  return travel({ caption: 'Yolcu köprüsü', scene: 'aircraft', spawn: 'bridge', n: 'Uçak', hold: 500,
    before() { s.trip = newTrip(t); t.boarded = true; s.zone = 'aircraft'; },
    undo() { s.trip = null; t.boarded = false; s.zone = zone; },
    arrive: enterAircraft,
  }).then(there => { if (there) toast(`${t.flight}: yolcu köprüsünden uçağa yürü. Koltuğun ${t.seat}.`, { icon: IC.plane, ms: 5200 }); });
}
/** After the aircraft scene is loaded (boarding or a reloaded save). */
export function enterAircraft() {
  const w = E.world, tr = trip(); if (!w || w.id !== 'aircraft' || !tr) return;
  const F = w.flight, base = w.update.bind(w);
  w.update = (dt, t, p, a) => { F.paused = !F.clock && (E.modal > 0 || !G.started); base(dt, t, p, a); flightFrame(dt); };
  F.on('ding', () => sfx('ding')); F.on('touchdown', () => sfx('thump')); F.on('gear', () => sfx('door'));
  F.on('phase', onPhase); F.on('arrived', () => finishFlight());
  setAmbience('none'); G.s.zone = 'aircraft';
  const sat = tr.group && tr.stage === 'seated'; tr.belt = 0; tr.skip = 0;
  if (tr.stage === 'fly' && grp()?.inAir(tr)) { rig(); hideBar(); takeOff(tr.at); return changed('scene'); }        // friends in the air: my seat, at their time
  if (tr.stage === 'fly' || tr.stage === 'landed') finishFlight(true);     // a save made in the air: the aircraft is at the gate when you come back
  else tr.stage = 'board';
  hideBar(); if (sat) sitDown(); tripQuest(); rescan(); changed('scene');
}
export const crewLabel = () => (trip() ? 'Konuş' : null);
export function talkCrew() {
  const tr = trip(), w = E.world, pose = w.seatPose(tr.seat), row = parseInt(tr.seat, 10), L = tr.seat.slice(-1);
  const where = pose.window ? 'pencere kenarı' : L === 'C' || L === 'D' ? 'koridor kenarı' : 'orta koltuk', side = 'ABC'.includes(L) ? 'solda' : 'sağda';
  const text = tr.stage === 'landed' ? `${destOf(tr.code).city}'e hoş geldiniz. Bizi tercih ettiğiniz için teşekkür ederiz. Çıkış bu kapıdan, yolcu köprüsünün sonunda.`
    : `Hoş geldiniz. Koltuğunuz ${tr.seat}: koridordan ilerleyin, ${row}. sıra, ${side}, ${where}. Sıra numaraları baş üstü dolaplarının altında yazıyor.`;
  tell({ title: 'Kabin görevlisi', icon: IC.user, text: `<span class="say them" style="display:block;max-width:none"><small>Anka Hava Yolları</small>${text}</span>` });
}
export const seatLabel = p => (trip() && trip().stage !== 'landed' ? p.n : null);
function rig() {
  const w = E.world, tr = trip(), pose = w.seatPose(tr.seat), p = E.player;
  E.rig = { parent: w.cabinRoot, eye: grp() ? pose.eye.setY(1.22) : pose.eye, shake: w.flight.shake };
  p.x = pose.stand.x; p.z = pose.stand.z; p.pitch = pose.window ? pose.windowPitch * 0.5 : pose.pitch;
  p.yaw = pose.window ? pose.yaw * 0.4 + pose.windowYaw * 0.6 : pose.yaw;
  p.yaw = grp()?.seatYaw(tr) ?? p.yaw;
}
export function sitDown() {
  const w = E.world, tr = trip(); if (!w?.seatPose || !tr || E.rig) return;
  rig(); if (tr.stage === 'board') tr.stage = 'seated';
  sfx('tap'); showBar(); rescan(); tripQuest(); changed('pose');
}
function standUp() {
  const w = E.world, tr = trip(), pose = w.seatPose(tr.seat);
  E.rig = null; tr.belt = 0; hideBar(); place({ x: pose.stand.x, z: pose.stand.z, yaw: 0, pitch: 0 });
  if (tr.stage === 'seated') tr.stage = 'board';
  rescan(); tripQuest(); changed('pose');
}

// ---------------------------------------------------------------- the flight
let bar = null, barKey = '', barClock = 0;
function showBar() {
  if (!bar) {
    const root = document.getElementById('hud'); bar = document.createElement('div'); bar.className = 'fbar'; root.appendChild(bar); root.classList.add('rig-on');
    bar.addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b && !E.modal && G.started) barAct(b.dataset.f, b); });
  }
  barKey = ''; drawBar();
}
function hideBar() { if (bar) { bar.remove(); bar = null; document.getElementById('hud').classList.remove('rig-on'); } }
function drawBar() {
  if (!bar) return; const tr = trip(), w = E.world, F = w.flight, st = tr.stage, g = grp(), key = g ? g.barKey(tr) : st;
  if (key !== barKey && g?.bar(bar, tr)) barKey = key;
  if (key !== barKey) {
    barKey = key; const d = destOf(tr.code);
    bar.innerHTML = st === 'seated' ? `<div class="fbar-t"><b>Koltuk ${esc(tr.seat)} · ${esc(tr.flight)}</b><span>Kemerini bağlayınca uçuş başlar</span></div><div class="fbar-b"><button class="btn" data-f="belt">Kemeri bağla</button><button class="btn dark" data-f="up">Ayağa kalk</button></div>`
      : st === 'fly' ? `<div class="fbar-t"><b id="fb-ph"></b><span id="fb-sub"></span><i class="fbar-p"><i id="fb-bar"></i></i></div><div class="fbar-b"><button class="btn dark" data-f="order">İkram</button><button class="btn" data-f="skip">Uçuşu atla</button></div>`
      : `<div class="fbar-t"><b>${esc(d.city)}: uçak kapıda</b><span>Yerel saat ${fmtClock(G.s.min)}</span></div><div class="fbar-b"><button class="btn" data-f="up">Kemeri çöz ve kalk</button></div>`;
  }
  if (st === 'fly') {
    const left = Math.round(Math.max(0, tr.dur - tr.applied)), h = Math.floor(left / 60), m = left % 60;
    bar.querySelector('#fb-ph').textContent = `${PHASE[F.phase] || 'Uçuş'} · ${destOf(tr.code).city}`;
    bar.querySelector('#fb-sub').textContent = `${F.onGround ? 'yerde' : Math.round(F.altitude / 100) * 100 + ' m'} · ${Math.round(F.speed * 3.6)} km/sa · kalan ${h ? h + ' sa ' : ''}${m} dk`;
    bar.querySelector('#fb-bar').style.width = (F.progress * 100).toFixed(1) + '%';
  }
}
function barAct(k, b) {
  const tr = trip(), w = E.world, F = w.flight;
  if (k === 'up') { if (tr.stage === 'fly') return; standUp(); }
  else if (k === 'belt') {
    if (grp()?.belt(tr)) { sfx('belt'); drawBar(); tripQuest(); return; }                     // the friends first
    b.disabled = true; takeOff();
  } else if (k === 'skip') { if (grp()?.skip(tr)) { drawBar(); return; } b.disabled = true; F.skip(); }
  else if (k === 'go') { grp()?.go(tr); }
  else if (k === 'order') {
    if (!['climb', 'cruise', 'descent'].includes(F.phase)) { toast('Kabin servisi kalkış ve iniş sırasında kapalı.', { icon: IC.info }); return; }
    openShop({ title: 'Kabin servisi', icon: IC.coffee, sub: 'Anka Hava Yolları · uçak içi fiyatlar (oyun ekonomisi)', items: [['su', 3], ['kahve', 4], ['cay', 3.5], ['meyvesuyu', 4], ['sandvic', 7], ['cikolata', 4]] });
  }
}
/** The doors close. at: Date.now() of the moment they closed (only with friends: a page that was loaded again comes back into the running flight). */
function takeOff(at) {
  const tr = trip(), w = E.world, F = w.flight; if (!F.start()) return;
  tr.stage = 'fly'; if (!at) { tr.t0 = absMin(); tr.applied = 0; } w.clockRate = 0; grp()?.takeOff(tr, F, at); if (!at) sfx('belt'); showBar(); tripQuest();
  toast(at ? 'Uçuştasın; kaldığın yerden devam ediyor.' : 'Kemer bağlandı. Kapılar kapanıyor; iyi uçuşlar.', { icon: IC.plane, ms: 4200 }); save(true);
}
/** The action key (E) while seated: the bar's main step. Skipping is never bound to a key. */
export function rigAct() {
  const tr = trip(); if (!tr || !bar || E.modal || !G.started) return;
  const b = bar.querySelector(tr.stage === 'seated' ? '[data-f="belt"]' : tr.stage === 'landed' ? '[data-f="up"]' : '[data-f="none"]');
  if (b && !b.disabled) barAct(b.dataset.f, b);
}
/** Scene hook: the seat bar and the engines belong to the aircraft only. */
export function tripScene(w) { if (w?.id !== 'aircraft') { hideBar(); setEngine(0); } }
function onPhase(name) {
  const tr = trip(); if (!tr || tr.stage !== 'fly') return;
  const say = { takeoff: 'Kalkış: motorlar tam güçte.', cruise: 'Seyir irtifası: 10 900 m. Kabin servisi açık: İkram düğmesinden sipariş verebilirsin.', descent: 'Alçalma başladı. Kemerler bağlı.', landing: 'İniş.' }[name];
  if (say) toast(say, { icon: IC.plane, ms: 4200 });
}
/** Runs with the world's update, also while a sheet is open (the flight itself is paused then). */
function flightFrame(dt) {
  const w = E.world, tr = trip(); if (!tr || !w?.flight) { setEngine(0); return; }
  const F = w.flight, p = E.player, live = !E.modal && G.started;
  // engines: on the bridge the hum grows towards the door; in the cabin it is steady; seated, it follows the flight
  const door = w.spawns.door, cabin = Math.abs(p.x) < 2.3;
  setEngine(!G.started ? 0 : E.rig || tr.stage === 'landed' ? Math.max(F.engineLevel, 0.06) : cabin ? 0.2 : 0.03 + 0.17 * clamp(1 - Math.hypot(p.x - door.x, p.z - door.z) / 26, 0, 1));
  if (live && !E.rig && !tr[tr.stage === 'landed' ? 'bye' : 'hi']) {
    // the cabin crew speaks first as you pass the door
    const c = poi('crew');
    if (c && Math.hypot(c.x - p.x, c.z - p.z) < 2.6) {
      if (tr.stage === 'landed') { tr.bye = 1; toast('Kabin görevlisi: "Güle güle, iyi günler."', { icon: IC.user, ms: 3600 }); }
      else { tr.hi = 1; const row = parseInt(tr.seat, 10); toast(`Kabin görevlisi: "Hoş geldiniz. Koltuğunuz ${tr.seat}: koridordan ilerleyin, ${row}. sıra, ${'ABC'.includes(tr.seat.slice(-1)) ? 'solda' : 'sağda'}."`, { icon: IC.user, ms: 5600 }); sfx('pop'); }
    }
  }
  if (tr.group && G.started && bar) {                        // what the friends do is seen here: all belted, all want to skip, somebody is still on the way
    if (tr.stage === 'seated' && tr.belt && grp()?.mayStart(tr)) takeOff(); else if (tr.stage === 'fly' && grp()?.maySkip(tr)) { F.skip(); return; }
    if (tr.stage === 'seated') { barClock += dt; if (barClock > 0.3) { barClock = 0; drawBar(); } }
  }
  if (tr.stage !== 'fly' || (!live && !(F.clock && G.started))) return;
  // the same clock whether the flight is watched or skipped: game time is the fastening of the belt plus the flight's
  // progress (minutes spent eating or drinking on board are part of the flight, not added to it)
  const d = tr.t0 + Math.min(tr.dur, F.progress * tr.dur) - absMin();
  if (d > 0.02) passTime(d, 'travel');
  tr.applied = clamp(absMin() - tr.t0, 0, tr.dur);
  barClock += dt; if (barClock > 0.3) { barClock = 0; drawBar(); }
}
/** The hours of the flight are over, and the clock shows the time of the place. */
export function landClock(tr) {
  const s = G.s, rest = (tr.t0 ?? absMin()) + tr.dur - absMin(); if (rest > 0.01) passTime(rest, 'travel');
  tr.applied = tr.dur;
  tr.done = 1;
  s.min += ZONE_SHIFT; if (s.min < 0) { if (s.day > 1) { s.day--; s.min += 1440; } else s.min = 0; }
}
function finishFlight(reloaded) {
  const s = G.s, tr = trip(), w = E.world; if (!tr || (tr.done && !reloaded)) return;
  if (!tr.done) {
    landClock(tr);
    const d = destOf(tr.code);
    notify(`${d.city}: uçak kapıya yanaştı. Yerel saat ${fmtClock(s.min)} (Türkiye'den bir saat geri). ${tr.hold ? 'Valizini bagaj bandından al.' : 'Şehre çıkış işaretlerini izle.'}`, IC.plane);
    toast(`${d.city}'e hoş geldin. Yerel saat ${fmtClock(s.min)}.`, { icon: IC.plane, kind: 'good', ms: 5200 });
  }
  tr.stage = 'landed'; if (w) { delete w.clockRate; if (w.flight) w.flight.clock = null; }
  changed('tick'); changed('scene'); drawBar(); tripQuest(); rescan(); save(true);
}
/** For the phone: where the flight is. */
export function flightInfo() {
  const tr = trip(), F = E.world?.flight; if (!tr || !F) return null;
  const d = destOf(tr.code), left = Math.max(0, tr.dur - tr.applied);
  return { flight: tr.flight, city: d.city, code: d.code, seat: tr.seat, stage: tr.stage, phase: PHASE[tr.stage === 'fly' ? F.phase : tr.stage === 'landed' ? 'arrived' : 'parked'], progress: tr.stage === 'landed' ? 1 : tr.stage === 'fly' ? F.progress : 0,
    altitude: tr.stage === 'fly' ? Math.round(F.altitude / 100) * 100 : 0, speed: tr.stage === 'fly' ? Math.round(F.speed * 3.6) : 0, left, dur: tr.dur, arrive: fmtClock((((G.s.min + left + (tr.done ? 0 : ZONE_SHIFT)) % 1440) + 1440) % 1440) };
}

// ---------------------------------------------------------------- arrival
export const exitLabel = p => (p.data?.active && trip() && !E.rig ? 'Terminale çık' : null);
export function leaveAircraft() {
  const tr = trip(); if (!tr) return;
  setEngine(0); hideBar();
  return travel({ caption: `${destOf(tr.code).city} Havalimanı`, scene: 'arrivals', spawn: 'bridge', n: 'Varış salonu', hold: 500, arrive() { tr.stage = 'hall'; tr.bagAt = absMin() + 5; enterArrivals(); grp()?.spread(); } });
}
export function enterArrivals() {
  const w = E.world, s = G.s, tr = trip(); if (!w?.setClaim || !tr) return;
  setAmbience('terminal'); setEngine(0); s.zone = 'arrivals'; tr.stage = 'hall';
  if (s.ticket) { s.ticket = null; changed('ticket'); }
  if (!tr.bagAt) tr.bagAt = absMin() + 5;
  w.setClaim('İstanbul', tr.flight); w.setPlayerBag(tr.hold && !tr.claimed && absMin() >= tr.bagAt);
  tripQuest(); rescan(); changed('scene');
}
export const claimLabel = () => (trip()?.hold && !trip().claimed ? 'Valizini al' : null);
export function claimBag() {
  const w = E.world, tr = trip(), p = E.player; if (!tr || !tr.hold || tr.claimed) return;
  const b = w.playerBag;
  if (!b.visible) { const m = Math.max(1, Math.ceil(tr.bagAt - absMin())); tell({ title: 'Bagaj bandı 1', icon: IC.suitcase, text: `${esc(tr.flight)} uçuşunun valizleri henüz banda verilmedi. Yaklaşık ${m} dakika sonra dönmeye başlar. Bu sırada oturabilir ya da tuvalete gidebilirsin.` }); return; }
  if (Math.hypot(b.x - p.x, b.z - p.z) > 4.2) { toast('Kırmızı etiketli valizin bandın öbür tarafında. Yanına gelince al.', { icon: IC.suitcase }); return; }
  w.setPlayerBag(false); tr.claimed = true; bagAdd('valiz'); sfx('ok');
  toast('Valizini banttan aldın.', { icon: IC.suitcase, kind: 'good' }); tripQuest(); rescan(); save(true);
}
// transport from the airport to the centre: [id, label, detail, base price, minutes, spawn in the city]
export const RIDES = {
  ams: [['train', 'Tren', 'Havalimanı garından Amsterdam Centraal', 6, 17, 'station'], ['bus', 'Otobüs', 'Havalimanı ekspresi, Centraal önü', 4, 38, 'station'], ['taxi', 'Taksi', 'Kapıdan Dam Meydanı', 48, 24, 'dam']],
  cph: [['train', 'Metro', 'Havalimanından Kongens Nytorv', 5, 15, 'station'], ['bus', 'Otobüs', 'Havalimanı otobüsü, Kongens Nytorv', 4, 35, 'station'], ['taxi', 'Taksi', 'Kapıdan Nyhavn', 42, 20, 'nyhavn']],
  bru: [['train', 'Tren', 'Havalimanı garından Bruxelles-Central', 9, 20, 'station'], ['bus', 'Otobüs', 'Havalimanı otobüsü, Merkez Garı önü', 5, 40, 'station'], ['taxi', 'Taksi', "Kapıdan Grand-Place'a", 45, 25, 'grandplace']],
  ber: [['train', 'Tren', 'Havalimanı ekspresi ve S-Bahn, Brandenburger Tor', 5, 40, 'station'], ['bus', 'Otobüs', 'Ekspres otobüs, Unter den Linden', 4, 55, 'linden'], ['taxi', 'Taksi', "Kapıdan Brandenburg Kapısı'na", 55, 40, 'gate']],
  par: [['train', 'RER B', 'Havalimanından Châtelet – Les Halles', 11, 35, 'station'], ['bus', 'Otobüs', 'Havalimanı otobüsü, Châtelet', 8, 65, 'station'], ['taxi', 'Taksi', "Kapıdan Louvre'a", 56, 45, 'pyramid']],
};
export function openTransport() {
  const s = G.s, tr = trip(); if (!tr) return;
  if (tr.hold && !tr.claimed) { tell({ title: 'Şehre çıkış', icon: IC.suitcase, text: 'Valizin hâlâ bagaj bandında. Önce valizini al; kırmızı etiketli olan seninki.' }); return; }
  const k = cityKey(tr), c = CITY[k], d = destOf(tr.code); let rides = c?.scene ? RIDES[k] : null;
  if (!rides) {
    // the city is not built yet: say so, and keep the traveller moving
    const sh = openSheet({ title: `${d.city}: şehre çıkış`, sub: 'Bu şehir henüz yapım aşamasında', icon: IC.warn,
      html: `<div class="warn-box">${esc(d.city)} şehir merkezi oyunun bu sürümünde yok. Uçuş ve varış salonu tamamlandı; şehir sonraki sürümde eklenecek.</div>
        <p>Yolculuğun burada takılmasın diye, bu sürüme özel ücretsiz bir aktarma var: Amsterdam'a devam edebilirsin.</p>
        <div class="row-btns"><button class="btn" data-act="go">Amsterdam'a aktarma (ücretsiz)</button><button class="btn ghost" data-act="close">Salonda kal</button></div>` });
    sh.on('go', (x, b) => { b.disabled = true; sh.close(); toCity('ams', { spawn: 'station', caption: 'Aktarma uçuşu · Amsterdam', mins: 150, name: 'Amsterdam' }); });
    return;
  }
  const extra = grp()?.rides(tr); if (extra) rides = [...extra.list, ...rides];
  const sh = openSheet({ title: 'Şehir merkezine ulaşım', sub: `${d.city} Havalimanı`, icon: IC.train,
    html: `<div class="receipt"><div><span>Bütçen</span><span>${eur(s.money)}</span></div></div>${extra?.gone ? `<div class="warn-box">${esc(extra.gone)}</div>` : ''}
      <div class="list">${rides.map(([id, n, det, pr, mins]) => `<button class="item" data-act="ride" data-id="${id}"${s.money < pr ? ' disabled' : ''}><i class="ic pic">${id === 'taxi' || id === 'g_taxi' ? IC.taxi : id === 'bus' ? IC.bus : IC.train}</i><span class="tx"><b>${n}</b><span>${det} · ${mins} dakika</span></span><span class="pr">${eur(pr)}<small>kalan ${eur(s.money - pr)}</small></span></button>`).join('')}</div>
      <p class="note">Fiyatlar oyun ekonomisidir. Yolculuk kısa bir geçiştir; araç içi sahnesi yok.</p>` });
  sh.on('ride', (x, b) => {
    const r = rides.find(q => q[0] === x.id); if (!r || s.money < r[3]) return; b.disabled = true;
    sh.close(); sfx(r[0] === 'train' || r[0] === 'g_rer' ? 'train' : 'door'); toCity(k, { spawn: r[5], group: r[6], scene: r[6]?.scene, caption: `${r[1]} · ${d.city}`, mins: r[4], name: d.city, price: r[3], label: `${d.city}: havalimanından merkeze ${r[1].toLocaleLowerCase('tr')}` });
  });
}
function toCity(k, { spawn, caption, mins, name, price, label, scene, group }) {
  const s = G.s;
  return travel({ caption, scene: scene || CITY[k].scene, spawn, n: `${name} şehir merkezi`, price, label, hold: 700, async arrive() {
    if (s.trip?.group) await E.hooks.group?.arrived(group); s.trip = null; s.city = k; s.zone = 'city'; for (let m = 0; m < mins; m++) passTime(1, 'travel');
    setAmbience('city'); enterCity();
  } }).then(there => {
    if (!there) return; if (group) return E.hooks.group?.welcome();
    notify(`${name} şehir merkezindesin. Şehri yürüyerek gez; telefonundaki Harita, Kamera, İşler ve Oteller uygulamalarına bak. Ünlü bir yerin ilk fotoğrafı 8 € kazandırır.`, IC.landmark);
    toast(`${name}: şehir merkezindesin. Önce telefonundaki haritaya bak.`, { icon: IC.map, ms: 6000 });
  });
}

// ---------------------------------------------------------------- task line and minute hook
/** Owns the task line from the jet bridge to the airport's exit. Returns false elsewhere. */
export function tripQuest() {
  const tr = trip(), w = E.world; if (!tr || !(w?.id === 'aircraft' || w?.setClaim)) return false;
  const d = destOf(tr.code); let text, sub = '', target = null;
  if (tr.stage === 'board') { text = `Koltuğunu bul: ${tr.seat}`; sub = `${tr.flight} · ${d.city}`; target = poi('seat_mine'); }
  else if (tr.stage === 'seated' && tr.belt && tr.group) { text = 'Arkadaşların bekleniyor'; sub = 'Herkes kemerini bağlayınca kalkılır'; }
  else if (tr.stage === 'seated') { text = 'Kemerini bağla'; sub = 'Uçuş kemerle başlar'; }
  else if (tr.stage === 'fly') { text = `Uçuş: ${d.city}`; sub = 'Telefondan ilerlemeyi izleyebilirsin'; }
  else if (tr.stage === 'landed') { text = 'Uçaktan in'; sub = `${d.city} Havalimanı`; target = E.rig ? null : poi('bridge_exit'); }
  else if (tr.hold && !tr.claimed) { text = 'Valizini al: bagaj bandı 1'; sub = w.playerBag?.visible ? 'Kırmızı etiketli valiz' : 'Valizler birazdan gelir'; target = poi('claim'); }
  else { text = 'Şehre çık'; sub = 'Ulaşım seçenekleri kapıda'; target = poi('exit_city'); }
  E.target = E.customTarget || target; setTask(text, sub); return true;
}
export function tripMinute() {
  const tr = trip(), w = E.world; if (!tr) return;
  if (tr.stage === 'hall' && w?.setPlayerBag && tr.hold && !tr.claimed && !w.playerBag.visible && absMin() >= tr.bagAt) {
    w.setPlayerBag(true); sfx('roll'); toast('Valizler bantta dönmeye başladı. Seninki kırmızı etiketli.', { icon: IC.suitcase, ms: 4800 });
  }
  tripQuest();
}
/** The HUD's place line in these scenes. */
export function tripPlace() { const tr = trip(); if (!tr) return ''; const d = destOf(tr.code); return E.world?.id === 'aircraft' ? (tr.stage === 'landed' ? `${d.city} · ${tr.flight}` : `Uçak · ${tr.flight}`) : `${d.city} Havalimanı`; }
/** Help text for the task chip. */
export function tripHelp() {
  const tr = trip(), d = destOf(tr.code);
  return { board: `Yolcu köprüsünden uçağa gir, koridordan ${parseInt(tr.seat, 10)}. sıraya yürü ve koltuğuna otur (${tr.seat}). Sıra numaraları baş üstü dolaplarının altında.`, seated: 'Hazır olduğunda alttaki "Kemeri bağla" düğmesine bas: kapılar kapanır ve uçuş başlar.',
    fly: `${d.city} uçuşundasın. Etrafına bakabilir, kabin servisinden sipariş verebilir, ilerlemeyi telefondan izleyebilirsin. "Uçuşu atla" seni doğrudan varışa götürür; geçen oyun süresi ve ihtiyaçların aynı olur.`,
    landed: 'Kemerini çöz, kalk ve ön kapıdan çık. Yolcu köprüsünün sonunda terminale geçersin.', hall: tr.hold && !tr.claimed ? 'Koridoru izle, bagaj bandı 1\'de kırmızı etiketli valizini al. Sonra şehre çıkış kapısına git.' : 'Şehre çıkış kapısına git ve şehir merkezine nasıl gideceğini seç.' }[tr.stage] || '';
}
