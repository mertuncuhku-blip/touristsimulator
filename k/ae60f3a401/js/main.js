// Boot: wires the engine, the HUD and the flows together.
import { E, initEngine, loadScene, enterScene, place, onPoi, sitOn, storePos, rescan, cancelAuto, syncCrowd } from './game/engine.js';
import { G, settings, loadSettings, saveSettings, freshState, startWith, readSave, roomSaves, wipeSave, save, onChange, notify, changed } from './game/state.js';
import { buildHud, showHud, toast, hint } from './ui/hud.js';
import { closeTop, closeAll } from './ui/sheets.js';
import { openPhone } from './ui/phone.js';
import { openTitle, openPause, openSettings, openHelp, applyAudioSettings } from './ui/menu.js';
import { openTickets, openBoard, openCheckin, openPassport, openSecurity, openGate, flightMinute, refreshQuest, syncDisplays } from './flows/airport.js';
import { openShop, openBag, openWc, openCharge, openSeatMenu } from './flows/shop.js';
import { initAudio, sfx, setAmbience, setEngine } from './core/audio.js';
import { IC } from './ui/icons.js';
import { tell } from './ui/sheets.js';
import { cloudLoad } from './game/cloud.js';
import { inCity, placeLabel, openPlace, openLandmark, useFountain, tramLabel, openTram, stationLabel, openStation, cityQuest, cityMinute, cityTick, initCity, enterCity, placeText, cityHelp,
  cameraOpen, dayJobs, takeJob, dropJob, frameSubject, weatherNow } from './flows/city.js';
import { INDOOR, inside, indoorOpts, indoorTag, prepare, enterPlace, leavePlace, enterIndoor, indoorQuest, indoorMinute, indoorTick, indoorPlace, indoorHelp, shopIcon, openMallShop, openFoodcourt, openMirror,
  receptionLabel, openReception, roomDoorLabel, useRoomDoor, leaveRoom, bedLabel, useBed, showerLabel, useShower, socketLabel, useSocket, windowLabel, useWindow,
  counterLabel, useCounter, tableLabel, useTable, palletLabel, usePallet, dropLabel, useDrop, buildCafePxScene } from './flows/indoor.js';      // [px:cafe] buildCafePxScene
import { openCharacter } from './ui/avatar.js';
import { wipeImages, dropImage, album } from './game/album.js';
import { initPhoto, openCamera, closeCamera, shoot } from './ui/photo.js';        // [px:photo]
import { initPhotoPose, poseState } from './game/photo_pose.js';
import { boardFlight, enterAircraft, enterArrivals, aircraftOpts, arrivalsOpts, tripSpawn, crewLabel, talkCrew, seatLabel, sitDown, exitLabel, leaveAircraft, claimLabel, claimBag,
  openTransport, tripQuest, tripMinute, tripPlace, tripHelp, inAircraft, inArrivals, flightInfo, rigAct, tripScene } from './flows/flight.js';
import { dropMapBase } from './ui/citymap.js';
import { CITY } from './data/cities.js';
import { initTalk, talkTick, talkLabel, runTalk, startTalk, endTalk, talking, TIMING as talkTiming } from './game/talk.js';   // [px:talk]
import { applyTalkSettings } from './ui/chat.js';   // [px:talk]
import { endVisit } from './game/npc_memory.js';
import { bindEtoile } from './world/etoile_flow.js';      // [px:etoile]
import { initActors, crewFor } from './game/actors.js';
import { inputState, free, autoWalkTo } from './game/engine.js';
import * as touch from './game/touch_talk.js';      // [px:dokun]
import { streetPeople } from './gfx/human/street.js';
import { initGroupTrip } from './game/group_trip.js';      // [px:davet]

window.TS_BOOT?.here();                        // the game's code has arrived; from here on this file reports faults itself
const q = new URLSearchParams(location.search);
const boot = document.getElementById('boot'), bootMsg = document.getElementById('boot-msg');
const CITIES = ['ams_centrum', 'ams_museum', 'cph_centrum', 'bru_centre', 'ber_mitte', 'par_louvre', 'par_eiffel', 'par_etoile'];      // [px:etoile]
// the scene comes from the save; ?scene= overrides it (test pages and tools)
const forced = ['stub', 'saw', ...CITIES].includes(q.get('scene')) ? q.get('scene') : null;
const TRIP = ['aircraft', 'arrivals'];            // built from the trip in the save (flows/flight.js)
// a building of a city is rebuilt from what the save says the player is in (flows/indoor.js)
const indoorOk = s => !!(s && s.inside && INDOOR.includes(s.scene) && s.inside.kind === s.scene && CITIES.includes(s.inside.from?.scene));
const sceneOf = s => (s && s.trip && TRIP.includes(s.scene) ? s.scene : forced || (indoorOk(s) ? s.scene : s && (s.scene === 'saw' || CITIES.includes(s.scene)) ? s.scene : 'saw'));
const veil = text => { bootMsg.textContent = text; boot.classList.remove('done'); };
let held = false;                               // [px:davet] the veil stays until the friends have been looked for
const unveil = () => { if (!held) boot.classList.add('done'); };
/** The plate says in one sentence what is wrong and offers one button (index.html, TS_BOOT). */
const bootFail = text => { boot.classList.remove('done'); window.TS_BOOT?.fail(text); };

// ---- scenes. Code and data come first (fetch), while the old scene still stands; then the scene is built.
// A file that has not come after 45 s counts as lost. Browsers keep a failed import for good, so it is asked for under a new address the next time.
const lost = {}, late = p => Promise.race([p, new Promise((ok, no) => setTimeout(() => no(new Error('zaman aşımı')), 45000))]);
const bring = async (key, load) => { try { return await late(load(lost[key] ? '?r=' + lost[key] : '')); } catch (e) { lost[key] = (lost[key] || 0) + 1; throw e; } };
const code = name => bring(name, r => import(`./world/${name}.js${r}`)), district = id => bring(id, r => import(`../data/districts/${id}.js${r}`));
const scene = (fetch, build) => Object.assign(async () => build(...await fetch()), { fetch });
E.scenes.saw = scene(() => Promise.all([code('interiors_air')]), m => m.buildSAW({}));
E.scenes.stub = scene(() => Promise.all([code('stub')]), m => m.buildStub());
E.scenes.aircraft = scene(() => Promise.all([code('aircraft')]), m => m.buildAircraft(aircraftOpts()));
E.scenes.arrivals = scene(() => Promise.all([code('interiors_air')]), m => m.buildArrivals(arrivalsOpts()));
for (const [id, fn] of [['mall', 'buildMall'], ['hotel', 'buildHotel'], ['cafe', 'buildCafe'], ['depot', 'buildWarehouse']]) E.scenes[id] = scene(() => Promise.all([code('interiors_city')]), m => prepare(m[fn](indoorOpts()), m));
E.scenes.cafe_px = buildCafePxScene;      // [px:cafe]
const people = id => (REAL_PEOPLE.includes(id) ? streetPeople({ camera: () => E.camera, world: () => E.world }) : E.people), REAL_PEOPLE = ['par_etoile'];
for (const id of CITIES) E.scenes[id] = scene(() => Promise.all([code('city'), district(id)]), (m, d) => m.buildCity(d.default, { quality: E.quality, people: people(id) }));

// what each kind of place does: the label on the action button, its pictogram, and the action
function registerPois() {
  onPoi('ticket_desk', { label: () => (G.s.ticket ? 'Konuş' : 'Bilet al'), icon: IC.ticket, run: () => openTickets('desk') });
  onPoi('kiosk', { label: () => (G.s.ticket ? 'Kioska bak' : 'Bilet al'), icon: IC.ticket, run: () => openTickets('kiosk') });
  onPoi('board', { label: () => 'Uçuşlara bak', icon: IC.board, run: openBoard });
  onPoi('checkin', { label: () => 'Konuş', icon: IC.trolley, run: openCheckin });
  onPoi('cafe', { label: p => (p.data?.place !== undefined ? placeLabel(p) : 'Sipariş ver'), icon: IC.coffee, run: p => (p.data?.place !== undefined ? openPlace(p) : openShop('cafe', p)) });
  // on the streets of a city (flows/city.js)
  for (const [t, icon] of [['food', IC.food], ['market', IC.cart], ['shop', IC.shop], ['hotel', IC.bed], ['sight', IC.landmark]]) onPoi(t, { label: placeLabel, icon, run: openPlace });
  // jet bridge, cabin and the arrivals hall (flows/flight.js)
  onPoi('crew', { label: crewLabel, icon: IC.user, run: talkCrew });
  onPoi('seat_mine', { label: seatLabel, icon: IC.chair, run: sitDown });
  onPoi('bridge_exit', { label: exitLabel, icon: IC.door, run: leaveAircraft });
  onPoi('claim', { label: claimLabel, icon: IC.suitcase, run: claimBag });
  onPoi('exit_city', { label: () => 'Şehre çık', icon: IC.door, run: openTransport });
  // inside the buildings of a city (flows/indoor.js)
  onPoi('mall', { label: () => "AVM'ye gir", icon: IC.shop, run: p => enterPlace('mall', p) });
  onPoi('door_out', { label: () => 'Dışarı çık', icon: IC.door, run: leavePlace });
  onPoi('cafe_px', { label: () => 'Kafeye gir', icon: IC.coffee, run: p => enterPlace('cafe_px', p) });      // [px:cafe]
  for (const k of ['market', 'clothes', 'shoes', 'electronics', 'perfume', 'souvenir']) onPoi('shop_' + k, { label: () => 'Alışveriş yap', icon: shopIcon({ t: 'shop_' + k }), run: openMallShop });
  onPoi('mirror', { label: () => 'Aynaya bak', icon: IC.person, run: openMirror });
  onPoi('foodcourt', { label: () => 'Sipariş ver', icon: IC.food, run: openFoodcourt });
  onPoi('reception', { label: receptionLabel, icon: IC.bellHop, run: openReception });
  onPoi('room_door', { label: roomDoorLabel, icon: IC.key, run: useRoomDoor });
  onPoi('room_exit', { label: () => 'Koridora çık', icon: IC.door, run: leaveRoom });
  onPoi('bed', { label: bedLabel, icon: IC.bed, run: useBed });
  onPoi('shower', { label: showerLabel, icon: IC.shower, run: useShower });
  onPoi('socket', { label: socketLabel, icon: IC.charge, run: useSocket });
  onPoi('window', { label: windowLabel, icon: IC.window, run: useWindow });
  onPoi('counter', { label: counterLabel, icon: IC.coffee, run: useCounter });
  onPoi('table', { label: tableLabel, icon: IC.coffee, run: useTable });
  onPoi('pallet', { label: palletLabel, icon: IC.box, run: usePallet });
  for (const t of ['shelf', 'belt']) onPoi(t, { label: dropLabel, icon: IC.box, run: useDrop });
  onPoi('landmark', { label: () => 'İncele', icon: IC.landmark, run: openLandmark });
  onPoi('fountain', { label: () => 'Su iç', icon: IC.faucet, run: useFountain });
  onPoi('tram', { label: tramLabel, icon: IC.tram, run: openTram });
  onPoi('metro', { label: tramLabel, icon: IC.metro, run: openTram });
  onPoi('station', { label: stationLabel, icon: IC.train, run: openStation });
  onPoi('kiosk_food', { label: () => 'Alışveriş yap', icon: IC.shop, run: p => openShop('kiosk_food', p) });
  onPoi('dutyfree', { label: () => 'Alışveriş yap', icon: IC.shop, run: p => openShop('dutyfree', p) });
  onPoi('wc', { label: () => 'Tuvalete gir', icon: IC.wc, run: openWc });
  onPoi('charge', { label: () => 'Şarj et', icon: IC.charge, run: openCharge });
  onPoi('passport_out', { label: () => 'Pasaportu göster', icon: IC.passport, run: openPassport });
  onPoi('security', { label: () => 'Güvenlikten geç', icon: IC.shield, run: openSecurity });
  onPoi('gate', { label: () => 'Kartı okut', icon: IC.depart, run: openGate });
  onPoi('talk', { label: talkLabel, icon: '\uf075', run: runTalk });   // [px:talk]
  bindEtoile(onPoi);      // [px:etoile]
  onPoi('info', { label: () => 'Danış', icon: IC.info, run: () => {
    if (inArrivals()) return tell({ title: 'Danışma', icon: IC.info, text: `<span class="say them" style="display:block;max-width:none"><small>Danışma görevlisi</small>Hoş geldiniz. Bagaj bantları bu salonda; İstanbul uçuşunun valizleri 1 numaralı banda geliyor. Şehre çıkış kapıları salonun güney ucunda: tren, otobüs ve taksi seçeneklerini orada görürsünüz.</span>` });
    const t = G.s.ticket;
    tell({ title: 'Danışma', icon: IC.info, text: `<span class="say them" style="display:block;max-width:none"><small>Danışma görevlisi</small>${!t ? 'Hoş geldiniz. Bilet satış gişeleri ve mavi self servis kiosklar salonun içinde; siyah levhalardaki "Bilet Satış / Ticket Sales" yazısını izleyin.' : !t.checkedIn ? `Check-in kontuarınız ${t.counter}. Adaların üstündeki harflere bakın.` : `Pasaport kontrolü ve güvenlikten sonra kapınız ${t.gate}. İyi yolculuklar.`} Telefonunuzdaki haritadan da hedef seçebilirsiniz.</span>` });
  } });
}

function doAct() {
  if (cameraOpen()) { if (!E.modal && G.started) shoot(); return; }
  if (E.rig) return rigAct();
  const n = E.near; if (!n || E.modal || !G.started) return;
  cancelAuto('manual');
  if (n.kind === 'seat') { sitOn(n.seat); sfx('tap'); hint(''); }
  else if (n.kind === 'stand') openSeatMenu();
  else E.handlers[n.poi.t]?.run(n.poi);
}

const onTrip = () => !!G.s.trip && (inAircraft() || inArrivals());
// warnings fire once when a need crosses its line and re-arm after it recovers
function needsMinute() {
  const s = G.s, n = s.needs, w = s.warned;
  const once = (k, low, text, icon, kind = '') => {
    if (low && !w[k]) { w[k] = 1; notify(text, icon); toast(text, { icon, kind, ms: 5200 }); sfx('alert'); }
    else if (!low && w[k]) w[k] = 0;
  };
  const air = inAircraft() && G.s.trip?.stage === 'fly';
  once('food', n.food < 25, air ? 'Karnın acıktı: kabin servisinden bir şeyler al (İkram) ya da çantandakini ye.' : 'Karnın acıktı: bir şeyler ye.', IC.food);
  once('water', n.water < 25, air ? 'Susadın: kabin servisinden su al (İkram) ya da çantandakini iç.' : 'Susadın: su iç.', IC.water);
  once('water10', n.water < 10, air ? 'Çok susadın. Kabin servisinden su al ya da çantandaki suyu iç.' : onTrip() ? 'Çok susadın, koşamıyorsun. Su iç; tuvaletteki sebil ücretsiz.' : inCity() ? 'Çok susadın, koşamıyorsun. Su iç; meydanlardaki çeşmeler ücretsiz (Telefon > Harita > Su).' : 'Çok susadın, koşamıyorsun. Su iç; tuvaletlerdeki sebil ücretsiz.', IC.water, 'bad');
  once('energy', n.energy < 30, inCity() || inside() ? 'Yoruldun, yürüyüşün yavaşladı. Otur, kahve iç ya da otelde uyu.' : 'Yoruldun, yürüyüşün yavaşladı. Otur ya da bir kahve iç.', IC.energy);
  once('battery', s.battery < 15, 'Telefon şarjın azaldı. Bir şarj noktası bul.', IC.batteryLow);
}

// ---- [px:davet] the way in with friends (brief 56): <page>#oda=<code> shows the card of js/ui/davet.js instead of the title. That code is loaded only then
let D = null, alone = false;                      // alone: the player has chosen "Tek başına oyna"
const roomInUrl = () => /[#&]oda=/.test(location.hash), bringDavet = async () => (D ||= await bring('davet', r => import(`./ui/davet.js${r}`)));
async function showRoom(opt) {
  titleOpen = false; titleSheet?.close(); titleSheet = null; D?.leave(); showHud(false); G.started = false; endTalk('gone');       // whoever looks at the card does not stand about as a ghost
  try { await bringDavet(); await D.openRoom({ begin, solo: () => { alone = true; showTitle(); }, title: showRoom, hold: on => { held = on; }, fail: bootFail, veil: (text, head) => { veil(text); if (head) boot.querySelector('b').textContent = head; }, unveil }, opt); }
  catch (e) { console.warn('davet:', e); alone = true; showTitle(); toast('Bağlantı kurulamadı. Biraz sonra yeniden dene.', { icon: IC.warn, kind: 'bad' }); }
}
addEventListener('hashchange', () => {            // another link was opened in this very page, or the back button took the code away
  if (!G.started) { if (titleOpen || D) { alone = false; closeAll(); showTitle(); } return; }
  if (roomInUrl() && !D?.sameRoom()) { storePos(); save(true); location.reload(); }
});
/** A new solo game throws the solo pictures away and leaves those of the journey with friends. */
function wipePictures() { const s = readSave(hotData); if (!roomSaves().some(r => r.album?.length)) wipeImages(); else for (const a of s?.album || []) dropImage(a.k); }

let titleOpen = false, titleSheet = null;
function showTitle() {
  if (roomInUrl() && !alone) return void showRoom(); D?.leave();
  titleOpen = true; showHud(false); G.started = false; endTalk('gone');   // [px:talk]
  E.hooks.friends?.goOffline();                              // [px:arkadas] nobody stands about as a ghost while his player looks at the title
  titleSheet = openTitle({
    saved: readSave(hotData), shared: window.claude?.use ? null : roomSaves()[0],
    onContinue: async () => { titleOpen = false; await begin(readSave(hotData)); },
    onNew: async name => { titleOpen = false; wipePictures(); wipeSave(); hotData = null; await begin(freshState(name), true); },
    onPreview: async () => { titleOpen = false; wipePictures(); wipeSave(); hotData = null; await begin(previewState(), true); },
    onFriends: window.claude?.use ? null : () => { alone = false; showRoom(); },
    onParis: async () => { titleOpen = false; wipePictures(); wipeSave(); hotData = null; await begin(parisState(), true); },
  });
}
/** Until the flight exists: a traveller who has just arrived in Amsterdam, with the ticket already paid. */
function previewState() {
  const s = freshState('Gezgin');
  s.money = 590; s.ledger.push({ day: 1, min: 600, t: 'Uçak bileti: İstanbul → Amsterdam (önizleme)', a: -110 });
  s.min = 14 * 60 + 10; s.scene = 'ams_centrum'; s.city = 'ams'; s.zone = 'city'; s.quest = 'city'; s.pos = null; s.preview = true;
  return s;
}

/** Straight to the new Paris quarter: flight already paid, late morning, in front of the Arc de Triomphe. */
function parisState() {
  const s = freshState('Gezgin');
  s.money = 590; s.ledger.push({ day: 1, min: 600, t: 'Uçak bileti: İstanbul → Paris (önizleme)', a: -110 });
  s.min = 10 * 60 + 30; s.scene = 'par_etoile'; s.city = 'par'; s.zone = 'city'; s.quest = 'city'; s.pos = null; s.preview = true;
  return s;
}

/** Walks to the target of the task by itself. false: there is nothing to walk to (sitting, already there). */
function walkOn() {
  const t = E.target, p = E.player; if (!t || E.rig || E.modal || Math.hypot(t.x - p.x, t.z - p.z) < 1.6) return false; sfx('tap');
  if (autoWalkTo(t)) toast('Otomatik yürüyüş başladı. Durdurmak için hareket et.', { icon: IC.walk }); else toast('Oraya yürünecek yol bulunamadı.', { kind: 'bad', icon: IC.warn }); return true;
}
/** Sound, weather, tasks and trip of the scene that is up: after a save is loaded, and when a journey failed and the old scene was put up again. */
function settle() {
  const id = E.sceneId;
  setAmbience(CITIES.includes(id) ? 'city' : INDOOR.includes(id) ? 'indoor' : id === 'aircraft' ? 'none' : 'terminal'); if (id !== 'aircraft') setEngine(0);
  enterCity(); enterIndoor(); if (id === 'aircraft') enterAircraft(); else if (id === 'arrivals') enterArrivals();
}
/** The saved place did not load. The save is untouched: the same button tries again. */
function stuck(e) {
  console.error('kaldığın yer yüklenemedi', e); G.started = false;
  bootFail(`Kaldığın yer yüklenemedi. ${navigator.onLine === false ? 'İnternet bağlantısı yok' : 'Bağlantı koptu ya da çok yavaş'}. Kaydın duruyor; bağlantını denetleyip yeniden dene.`);
}

async function begin(state, isNew) {
  initAudio(); applyAudioSettings();
  startWith(state);
  const s = G.s, id = sceneOf(s), city = CITIES.includes(id), trip = TRIP.includes(id), indoor = INDOOR.includes(id);
  // a save made in another layout (or the test hall) falls back to a spawn of the scene
  const at = (!isNew && s.pos && s.scene === id) ? s.pos : city ? 'station' : trip ? tripSpawn(id) : indoor ? 'door' : (['landside', 'city', 'aircraft', 'arrivals'].includes(s.zone) ? 'start' : s.zone);
  if (!indoor) s.inside = null;
  if (indoor) {
    // the street is usually standing behind the title: keep it, so that the door leads straight back out
    if (E.sceneId === id && E.world?.tag === indoorTag(s)) place(at);
    else {
      veil('İçerisi hazırlanıyor…'); await new Promise(r => setTimeout(r, 60));
      try { if (E.sceneId === s.inside.from.scene && !E.outer) await enterScene(id, at); else await loadScene(id, at); } catch (e) { return stuck(e); }
      unveil();
    }
  } else if (E.sceneId !== id || trip) {
    veil(city ? 'Şehir kuruluyor…' : trip ? 'Yolculuk yükleniyor…' : 'Sabiha Gökçen terminali kuruluyor…'); await new Promise(r => setTimeout(r, 60));
    try { await loadScene(id, at); } catch (e) { return stuck(e); }
    unveil();
  } else place(at);
  if (!trip && s.trip) s.trip = null;                         // a trip whose scene is gone (a test override)
  if (!city && !indoor) { s.city = null; if (s.zone === 'city') s.zone = 'landside'; }
  settle(); storePos(); showHud(true); changed('all');
  if (city) cityMinute(); else if (indoor) indoorMinute(); else if (trip) tripMinute(); else flightMinute();
  syncDisplays(true); rescan(); save(true);
  if (isNew && !s.oda) {
    if (city) {
      const c = CITY[E.world.city];
      const arc = E.sceneId === 'par_etoile';
      notify(arc ? "Paris: Zafer Takı'nın önündesin. Alt geçitten geçip takın altına girebilir, caddedeki Café Passerose'da kahve içebilir, insanlarla konuşabilirsin. Ünlü bir yerin ilk fotoğrafı 8 € kazandırır."
        : `${c.name}: gar meydanındasın. Şehri yürüyerek gez; telefonundaki Harita, Kamera, İşler ve Oteller uygulamalarına bak. Ünlü bir yerin ilk fotoğrafı 8 € kazandırır.`, IC.landmark);
      toast(arc ? "Paris'e hoş geldin. Karşındaki Zafer Takı; caddenin karşısında Café Passerose var." : `${c.name}'a hoş geldin. Önce telefonundaki haritaya bak.`, { icon: arc ? IC.landmark : IC.map, ms: 6500 });
    } else {
      notify('İstanbul Sabiha Gökçen, dış hatlar gidiş. İlk görevin: uçuşunu seç. Acele etme; terminali gezebilir, fiyatları karşılaştırabilirsin.', IC.depart);
      toast('Görev: Uçuşunu seç. Acele yok, önce terminali gezebilirsin.', { icon: IC.depart, ms: 6500 });
    }
    hint(matchMedia('(pointer: coarse)').matches ? 'Sol alt: yürü · Sağ taraf: etrafa bak' : 'W A S D: yürü · Fare: bak · E: etkileşim');
    setTimeout(() => hint(''), 9000);
  }
}

let hotData = null;
async function start(hot) {
  hotData = hot && hot.save ? hot : null;
  loadSettings(); applyTalkSettings();   // [px:talk]
  buildHud({
    camera: openCamera,                                                            // [px:photo]
    act: doAct, phone: () => openPhone('home', { settings: openSettings }), bag: openBag,
    pause: () => openPause({ toTitle: () => { storePos(); save(true); closeAll(); showTitle(); } }),
    task: () => {
      if (G.s.oda && !E.auto && walkOn()) return;          // [px:davet] on a journey with friends one tap on the task is enough
      if (onTrip()) return tell({ title: 'Görev', icon: IC.pin, text: tripHelp() });
      if (inside()) return tell({ title: 'Görev', icon: IC.pin, text: indoorHelp() });
      if (inCity()) return tell({ title: 'Görev', icon: IC.pin, text: `${cityHelp()}<br><br><span class="note">Sağdaki göz düğmesi görev işaretini açıp kapatır. Telefondaki haritadan başka bir yeri hedef seçebilirsin.</span>` });
      const t = G.s.ticket, tx = { pick_flight: 'Bilet satış gişesine ya da mavi kiosklara git ve uçuşunu seç. Acele yok: terminali gezebilir, uçuş ekranındaki fiyatları karşılaştırabilir, kafede oturabilirsin.', find_checkin: `Uçuşunun check-in işlemi ${t?.counter} numaralı kontuarlarda. Siyah levhalardaki "Check-in" yazılarını ve ada harflerini izle.`, passport: 'Biniş kartın hazır. Pasaport kontrolüne yürü.', security: 'Güvenlik kontrolünden geç.', gate: `Kapı ${t?.gate}'e git. Biniş saatine kadar duty free, kafe ve bekleme salonu senin.`, rebook: 'Uçuşunu kaçırdın. Telefonundaki Biletler bölümünden ya da bilet satıştan ücretsiz yeni uçuş ayarla.' }[G.s.quest];
      tell({ title: 'Görev', icon: IC.pin, text: `${tx || ''}<br><br><span class="note">Sağdaki göz düğmesi görev işaretini açıp kapatır. Telefondaki haritadan başka bir yeri hedef seçebilirsin.</span>` });
    },
    placeName: () => (inCity() ? placeText() : inside() ? indoorPlace() : onTrip() ? tripPlace() : 'İstanbul · SAW'),
  });
  registerPois(); initCity(); initPhoto(); initPhotoPose();                        // [px:photo]
  if (roomInUrl()) { boot.querySelector('b').textContent = 'Buluşmaya hazırlanıyor'; await bringDavet().then(() => D.prepare(), e => console.warn('davet:', e)); }      // [px:davet]
  initTalk({ weather: () => (inCity() ? weatherNow().kind : null), place: () => E.hooks.where(), camera: cameraOpen, target: p => { E.customTarget = p; refreshQuest(); } });   // [px:talk]
  E.hooks.act = doAct;
  E.hooks.quest = () => cityQuest() || indoorQuest() || tripQuest();
  E.hooks.board = boardFlight;
  E.hooks.tick = dt => { cityTick(dt); indoorTick(dt); talkTick(dt); };   // [px:talk]
  let lastWorld = null;
  E.hooks.scene = w => { endTalk('gone'); endVisit(); /* [px:talk] */ dropMapBase(lastWorld); lastWorld = w; closeCamera(); tripScene(w); };
  initActors();                                 // Bastien, Marta and the terrace guests come with their scene (js/data/actors.js)
  touch.initTouchTalk({ E, G, inputState, free, autoWalkTo, cancelAuto, crewFor, startTalk, talking, act: doAct, camera: cameraOpen, weather: () => (inCity() ? weatherNow().kind : null), hint, sfx });      // [px:dokun]
  E.hooks.back = () => { settle(); rescan(); }; E.hooks.gone = stuck;
  E.hooks.where = () => (inCity() ? placeText() : inside() ? indoorPlace() : onTrip() ? tripPlace() : 'İstanbul Sabiha Gökçen');
  E.hooks.pause = () => { if (closeCamera()) return; if (!E.modal && G.started) openPause({ toTitle: () => { storePos(); save(true); closeAll(); showTitle(); } }); };
  E.hooks.escape = () => { closeTop(); };
  E.hooks.key = k => { if (E.modal) return; if (k === 'map') openPhone('map', { settings: openSettings }); else if (k === 'phone') openPhone('home', { settings: openSettings }); else if (k === 'bag') openBag(); else if (k === 'marker') { settings.marker = !settings.marker; saveSettings(); } };
  E.hooks.minute = () => { needsMinute(); if (inCity()) cityMinute(); else if (inside()) indoorMinute(); else if (onTrip()) tripMinute(); else flightMinute(); };
  E.hooks.auto = why => { if (why === 'manual') toast('Otomatik yürüyüş iptal edildi.', { icon: IC.walk, ms: 1800 }); else if (why === 'arrived') toast('Hedefe vardın.', { icon: IC.pin, kind: 'good', ms: 1800 }); else toast('Yol kapalı: otomatik yürüyüş durdu.', { icon: IC.warn, kind: 'bad' }); refreshQuest(); };
  E.hooks.autoQ = lvl => toast(`Akıcılık için grafik düzeyi ${lvl === 'low' ? 'düşüğe' : 'ortaya'} alındı.`, { icon: IC.sliders });
  onChange(what => { if (what === 'money' || what === 'bag' || what === 'ticket') save(true); if (what === 'settings') rescan(); });

  initGroupTrip();                               // [px:davet] after all hooks (brief 56, package F)
  let step = 'gl';
  try {
    bootMsg.textContent = 'Grafik motoru başlatılıyor…';
    await initEngine(document.getElementById('game')); step = 'scene';
    // behind the title: the saved city or the terminal (a save made on a trip is rebuilt when the game is continued)
    // (a save made inside a building shows the street in front of its door)
    const room = roomInUrl(), sv = room ? D?.saved() : readSave(hotData), id0 = sceneOf(sv), id = TRIP.includes(id0) ? 'saw' : INDOOR.includes(id0) ? sv.inside.from.scene : id0;
    bootMsg.textContent = CITIES.includes(id) ? 'Şehir kuruluyor…' : 'Sabiha Gökçen terminali kuruluyor…';
    if (!(room && TRIP.includes(id0))) await loadScene(id, INDOOR.includes(id0) ? { x: sv.inside.from.x, z: sv.inside.from.z, yaw: 0 } : sv && sv.scene === id && sv.pos ? sv.pos : CITIES.includes(id) ? 'station' : 'start');
    if (E.world) syncDisplays(true);
  } catch (e) {
    console.error(e);
    bootFail(step === 'gl' ? '3B görüntü açılamadı. Öteki sekmeleri ve uygulamaları kapatıp yeniden dene; olmazsa oyunu Chrome ya da Safari ile aç.'
      : `${navigator.onLine === false ? 'İnternet bağlantısı yok' : 'Bağlantı koptu ya da çok yavaş'}: oyunun dosyaları inmedi. Bağlantını denetleyip yeniden dene; kaydın duruyor.`);
    return;
  }
  unveil();                                   // the veil stays in the page: it covers later scene changes too
  // a cloud copy may arrive later: if it is newer and the title is still showing, offer it there
  const local = readSave(hotData);
  cloudLoad().then(remote => { if (remote && titleOpen && E.modal === 1 && (remote.savedAt || 0) > (local?.savedAt || 0)) { titleSheet?.close(); showTitle(); } });
  // a republish reloads the page: go straight back into the running game instead of the title
  if (hotData?.save && hotData.running) await begin(hotData.save); else showTitle();
  // the code of the scenes to come is brought in while the player is still here: a lost connection in the metro then costs a district's data at most
  setTimeout(() => { for (const n of ['city', 'interiors_city', ...(E.sceneId === 'saw' ? ['aircraft'] : [])]) code(n).catch(() => {}); }, 15000);
}

// keep the running game across a reload caused by a new version of the page
try { window.claude?.hot?.snapshot?.(() => ({ save: G.started ? (storePos(), JSON.parse(JSON.stringify(G.s))) : (readSave(hotData) || null), running: G.started })); } catch (e) { /* not inside the viewer */ }
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d || {})); else start(window.claude?.hot?.data ?? {});

// test hook (used by tools/ and automated checks)
window.__ts = { E, G, settings, flows: { openTickets, openCheckin, openBoard, openPassport, openSecurity, openGate, openBag, openShop, openWc, closeAll, loadScene, openPhone,
  openPlace, openLandmark, useFountain, openTram, openStation, openCamera, closeCamera, shoot, dayJobs, takeJob, dropJob, frameSubject, weatherNow, cityQuest,
  enterPlace, leavePlace, openReception, openCharacter, inside,
  boardFlight, sitDown, leaveAircraft, claimBag, openTransport, flightInfo },
  album, poseState,                                                              // [px:photo]
  begin, freshState, previewState, parisState, flightMinute, place, syncCrowd,
  talk: { startTalk, endTalk, talking, timing: talkTiming },   // [px:talk]
  touch };                                                                       // [px:dokun]
