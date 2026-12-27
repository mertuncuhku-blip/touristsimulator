// Inside the buildings of a city: the mall and its shops, hotels (reception, corridor, room), cafés, and the shifts
// worked indoors (café, depot, hotel). The street scene stays alive while the player is inside (engine: enterScene /
// leaveScene), so stepping out again does not rebuild the city. What the player is in is kept in G.s.inside.
import { E, enterScene, leaveScene, loadScene, place, rescan, storePos } from '../game/engine.js';
import { G, pay, notify, save, changed, absMin, applyUse } from '../game/state.js';
import { openSheet, tell, ask } from '../ui/sheets.js';
import { toast, fadeThrough, setTask } from '../ui/hud.js';
import { openShop } from './shop.js';
import { notLoaded } from './travel.js';
import { CITY, HOTEL, BREAKFAST, SHIFT, menuOf } from '../data/cities.js';
import { ITEMS } from '../data/flights.js';
import { eur, fmtClock, esc, rng, hash, shuffle } from '../core/util.js';
import { sfx, setAmbience } from '../core/audio.js';
import { IC } from '../ui/icons.js';
import { enterCity, roomNow, finishJob, dropJob, weatherNow, WEATHER_TEXT, stepTime, openYaw, JOB_ICON } from './city.js';
import { openWearShop, openCharacter } from '../ui/avatar.js';

export const INDOOR = ['mall', 'hotel', 'cafe', 'depot', 'cafe_px'];      // [px:cafe]
// [px:cafe] the café at the Étoile brings its own flow (js/flows/cafe_px.js); it is loaded when it is first needed
let cafePx = null; const loadCafePx = async () => (cafePx ||= await import('./cafe_px.js'));
export const buildCafePxScene = async () => prepare(await (await loadCafePx()).build(), {});
const I = () => G.s.inside;
export const inside = () => !!I() && E.world?.kind === 'interior' && INDOOR.includes(E.sceneId);
const C = () => CITY[I()?.city] || { name: 'Şehir', price: 1 };
const H = () => HOTEL[I()?.k] || HOTEL.s;
const clock = abs => fmtClock(((abs % 1440) + 1440) % 1440);
const P = id => E.world?.pois.find(o => o.id === id) || null;
const say = (who, t) => `<span class="say them" style="display:block;max-width:none"><small>${who}</small>${t}</span>`;
/** What the scene builders are given (main.js): the building the save says the player is in. */
export function indoorOpts() { const i = I() || {}; return { city: i.city || 'ams', name: i.name, tier: (HOTEL[i.k] || HOTEL.s).tier }; }
export const indoorTag = s => (s?.inside ? [s.inside.kind, s.inside.city, s.inside.name, s.inside.k || ''].join('|') : '');
/** Finish a freshly built interior before the engine takes it: the city's pace of time, staff in uniform, the parcel maker. */
export function prepare(w, mod) {
  w.clockRate = 0.12; w.tag = indoorTag(G.s); w.makeParcel = mod.makeParcel;
  if (w.id.startsWith('hotel')) for (const sp of w.npcSpots) if (sp.role === 'staff') sp.data = { ...sp.data, look: { uniform: 'hotel' } };
  return w;
}

// ---------------------------------------------------------------- in and out
/** Walk in from the street. kind: 'mall' | 'hotel' | 'cafe' | 'depot'; poi: the door on the street; o.shift: to work the shift taken for this door. */
export function enterPlace(kind, poi, o = {}) {
  const s = G.s, p = E.player, w = E.world; if (s.inside || !w || w.kind !== 'city' || !INDOOR.includes(kind)) return null;
  const info = { kind, city: w.city, name: o.name || poi.n, k: poi.data?.k || '', poi: poi.id, place: poi.data?.place ?? poi.data?.key ?? null, from: { scene: E.sceneId, x: +p.x.toFixed(2), z: +p.z.toFixed(2) } };
  sfx('door'); let lost = false;
  return fadeThrough(info.name, async () => {
    storePos(); E.customTarget = null; s.inside = info;
    if (kind === 'cafe_px') { try { (await loadCafePx()).beforeEnter(); } catch (e) { console.warn(e); } }      // [px:cafe] the street seen through the window is taken from the live scene
    try { await enterScene(kind, 'door'); } catch (e) { console.warn('iç mekân gelmedi:', kind, e?.message || e); lost = true; s.inside = null; enterCity(); rescan(); return; }
    if (o.shift) startShift(); enterIndoor(); storePos(); changed('all'); rescan(); save(true);
  }, 450).then(async () => { if (lost && await notLoaded(info.name)) return enterPlace(kind, poi, o); });
}
/** Back to the street, in front of the door that was used. */
export async function leavePlace() {
  const s = G.s, i = I(); if (!i) return;
  if (working()) {
    const yes = await ask({ title: 'Vardiya bitmedi', icon: IC.briefcase, text: 'Şimdi çıkarsan iş bırakılır ve ücret ödenmez. Çıkmak istiyor musun?', yes: 'Çık, işi bırak', no: 'Vardiyaya dön', danger: true });
    if (!yes) return;
    dropJob();
  }
  sfx('door'); let lost = false; const city = C().name;
  return fadeThrough(city, async () => {
    const f = i.from, at = { x: f.x, z: f.z, yaw: 0 }; E.customTarget = null;
    // a game that was loaded indoors has no street behind the door yet: if it does not come, the player stays in the room
    if (!E.outer) { try { await loadScene(f.scene, at); } catch (e) { console.warn('sokak gelmedi:', f.scene, e?.message || e); lost = true; return; } }
    clearWork(); if (i.kind === 'cafe_px') cafePx?.exitCafe();      // [px:cafe]
    s.inside = null; leaveScene(at);
    place({ x: f.x, z: f.z, yaw: openYaw(f.x, f.z) });
    setAmbience('city'); enterCity(); storePos(); changed('all'); rescan(); save(true);
  }, 450).then(async () => { if (lost && await notLoaded(`${city} sokağı`)) return leavePlace(); });
}
/** After an interior is loaded (walked into, or restored from a save). */
export function enterIndoor() {
  if (!inside()) return;
  setAmbience('indoor'); if (I().kind === 'cafe_px') cafePx?.enterCafe();      // [px:cafe]
  setupWork(); indoorQuest();
}
const inRoom = () => { const sp = E.world?.spawns; return !!(sp?.room && sp.lobby) && E.player.x > (sp.room.x + sp.lobby.x) / 2; };

// ---------------------------------------------------------------- the mall
const SHOP_ICON = { market: IC.cart, clothes: IC.shirt, shoes: IC.shoe, electronics: IC.plug, perfume: IC.spray, souvenir: IC.gift };
export const shopIcon = poi => SHOP_ICON[poi.t.slice(5)] || IC.shop;
export function openMallShop(poi) {
  const i = I(), kind = poi.t.slice(5), sub = `${i.name} · ${C().name} fiyatları (oyun ekonomisi)`;
  if (kind === 'clothes' || kind === 'shoes') return openWearShop(kind, { city: i.city, title: poi.n, shop: `${i.name} ${poi.n}` });
  const items = kind === 'market' ? menuOf(i.city, 'market') : kind === 'souvenir' ? menuOf(i.city, 'shop', 'g') : kind === 'electronics' ? menuOf(i.city, 'shop', 'e') : menuOf(i.city, 'perfume');
  return openShop({ title: `${i.name} ${poi.n}`, items, icon: shopIcon(poi), sub }, poi);
}
export const openFoodcourt = poi => openShop({ title: `${I().name} yemek katı`, items: menuOf(I().city, 'court'), icon: IC.food, sub: `${C().name} fiyatları (oyun ekonomisi) · masalara oturabilirsin` }, poi);
export const openMirror = () => openCharacter({ mirror: true });

// ---------------------------------------------------------------- the hotel
const myRoom = () => { const r = roomNow(), i = I(); return r && i && r.scene === i.from.scene && r.place === i.place ? r : null; };
const roomNo = () => E.world?.room || '';
/** Check-out is at 11:00, at least six hours after booking. */
function checkoutAfter(now) { let t = now - (now % 1440) + 660; while (t - now < 360) t += 1440; return t; }
export const receptionLabel = () => (working('hotel') ? 'Konuş' : 'Resepsiyon');
export function openReception() {
  const s = G.s, i = I(), T = H(), j = working('hotel');
  if (j) return shiftDesk(j);
  const sh = openSheet({ title: i.name, sub: `${T.label} · resepsiyon`, icon: IC.bellHop });
  function draw() {
    const r = myRoom(), other = r ? null : roomNow(), hour = s.min / 60, morning = hour >= 6.5 && hour < 10.5;
    if (!r) {
      sh.set(`${say('Resepsiyon', `Hoş geldiniz. ${T.text} Gecelik ${eur(T.price)}; çıkış saat 11:00.`)}
        <div class="receipt"><div><span>Bütçen</span><span>${eur(s.money)}</span></div><div><span>Bir gece · ${T.label}</span><span>−${eur(T.price)}</span></div><div><span>Kalan</span><span>${eur(s.money - T.price)}</span></div></div>
        ${other ? `<p class="note">Şu an ${esc(other.name)} adresinde odan var (çıkış ${clock(other.until)}). Burada oda tutarsan o oda bırakılır, ücreti geri verilmez.</p>` : ''}
        ${s.money < T.price ? '<div class="warn-box">Bütçen bu odaya yetmiyor. Telefondaki İşler uygulamasından iş alabilir ya da Oteller uygulamasından daha uygun bir yer arayabilirsin.</div>' : ''}
        <div class="row-btns"><button class="btn" data-act="book"${s.money < T.price ? ' disabled' : ''}>Oda tut: ${eur(T.price)}</button><button class="btn ghost" data-act="close">Vazgeç</button></div>`);
      return;
    }
    sh.set(`${say('Resepsiyon', `Odanız ${roomNo()} numara, koridorda. Çıkış ${clock(r.until)} (${Math.max(1, Math.round((r.until - absMin()) / 60))} saat sonra). Kahvaltı 06:30 – 10:30 arasında.`)}
      <div class="list">
        <button class="item" data-act="breakfast"${morning && s.money >= BREAKFAST ? '' : ' disabled'}><i class="ic pic">${IC.food}</i><span class="tx"><b>Otel kahvaltısı</b><span>${morning ? 'tokluk +45, su +15 · 20 dakika' : '06:30 – 10:30 arasında'}</span></span><span class="pr">${eur(BREAKFAST)}</span></button>
      </div>
      <p class="note">Uyumak, duş almak ve telefonunu şarj etmek için odana git: görev işareti oda kapısını gösterir.</p>
      <div class="row-btns"><button class="btn ghost" data-act="leave">Odayı bırak</button><button class="btn" data-act="close">Kapat</button></div>`);
  }
  sh.on('book', (d, b) => {
    b.disabled = true;
    if (!pay(T.price, `${i.name}: bir gece (${T.label})`)) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); draw(); return; }
    s.room = { scene: i.from.scene, place: i.place, tier: T.tier, name: i.name, until: checkoutAfter(absMin()), no: roomNo() };
    sfx('ok'); notify(`${i.name}: oda kartın verildi, oda ${roomNo()}. Çıkış ${clock(s.room.until)}.`, IC.key); changed('room'); indoorQuest(); rescan(); save(true); draw();
  });
  sh.on('breakfast', (d, b) => {
    b.disabled = true;
    if (!pay(BREAKFAST, `${i.name}: kahvaltı`)) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); draw(); return; }
    sh.close(); sfx('eat');
    fadeThrough('Kahvaltı…', () => { stepTime(20, 'sit'); applyUse({ food: 45, water: 15 }); save(true); }).then(() => toast('Kahvaltı ettin: tokluk +45, su +15.', { icon: IC.food, kind: 'good' }));
  });
  sh.on('leave', (d, b) => { b.disabled = true; s.room = null; changed('room'); indoorQuest(); rescan(); save(true); toast('Odayı bıraktın.', { icon: IC.key }); draw(); });
  draw();
  return sh;
}
export const roomDoorLabel = () => (myRoom() || working('hotel')?.got ? 'Odaya gir' : 'Kapıyı dene');
export function useRoomDoor(poi) {
  if (!myRoom() && !working('hotel')?.got) { sfx('bad'); return toast('Kapı kilitli. Oda kartı resepsiyonda verilir.', { icon: IC.lock }); }
  sfx('door');
  return fadeThrough(`Oda ${poi.data?.room || roomNo()}`, () => { place('room'); indoorQuest(); rescan(); storePos(); save(true); }, 350);
}
export function leaveRoom() { sfx('door'); return fadeThrough('Koridor', () => { place('lobby'); indoorQuest(); rescan(); storePos(); save(true); }, 350); }
const noRoom = () => toast('Bu oda senin değil. Resepsiyondan oda tutabilirsin.', { icon: IC.lock });
export const bedLabel = () => (todo('bed') ? 'Yatağı topla' : 'Yat');
export function useBed() {
  const s = G.s, j = todo('bed'); if (j) return roomTask(j, 'bed', 'Yatağı topluyorsun…', 'Yatak toplandı');
  const r = myRoom(); if (!r) return noRoom();
  const hour = s.min / 60, night = hour >= 20 || hour < 6, now = absMin(), day0 = now - (now % 1440), wake = Math.min(hour >= 20 ? day0 + 1440 + 450 : day0 + 450, r.until), nap = Math.min(now + 120, r.until);
  const sh = openSheet({ title: 'Yatak', sub: `Oda ${roomNo()} · çıkış ${clock(r.until)}`, icon: IC.bed,
    html: `<div class="list">${night ? `<button class="item mine" data-act="sleep" data-to="${wake}"><i class="ic pic">${IC.bed}</i><span class="tx"><b>Sabaha kadar uyu</b><span>${clock(wake)}'da uyanırsın · enerjin dolar</span></span></button>`
      : `<button class="item" data-act="sleep" data-to="${nap}"><i class="ic pic">${IC.bed}</i><span class="tx"><b>İki saat kestir</b><span>enerji +25 · gece uykusu 20:00'den sonra</span></span></button>`}</div>
      <p class="note">Uyurken oyun saati ilerler; uyanınca telefonun da şarj olmuş olur.</p><div class="row-btns"><button class="btn ghost" data-act="close">Vazgeç</button></div>` });
  sh.on('sleep', (d, b) => {
    b.disabled = true; const mins = Math.max(1, +d.to - absMin()), long = mins > 180; sh.close();
    fadeThrough(long ? 'Uyuyorsun…' : 'Kestiriyorsun…', () => {
      stepTime(mins, 'sleep'); s.battery = 100; changed('needs');
      if (long) notify(`Günaydın. Gün ${s.day}, saat ${fmtClock(s.min)}. Telefonun şarj oldu.`, IC.sun);
      indoorQuest(); save(true);
    }, long ? 1500 : 900).then(() => toast(long ? `Günaydın: Gün ${s.day}, ${fmtClock(s.min)}.` : 'Dinlendin.', { icon: IC.sun, kind: 'good' }));
  });
  return sh;
}
export const showerLabel = () => (todo('shower') ? 'Banyoyu temizle' : 'Duş al');
export function useShower() {
  const s = G.s, j = todo('shower'); if (j) return roomTask(j, 'shower', 'Banyoyu temizliyorsun…', 'Banyo temizlendi');
  if (!myRoom()) return noRoom();
  return fadeThrough('Duş alıyorsun…', () => { stepTime(15, 'idle'); s.needs.hygiene = 100; changed('needs'); save(true); }).then(() => toast('Duş aldın: hijyen doldu.', { icon: IC.shower, kind: 'good' }));
}
export const socketLabel = () => (myRoom() ? 'Telefonu şarj et' : null);
export function useSocket() {
  const s = G.s; if (!myRoom()) return noRoom();
  if (s.battery >= 99) return toast('Telefonunun şarjı dolu.', { icon: IC.charge });
  return fadeThrough('Telefon şarj oluyor…', () => { stepTime(30, 'sit'); s.battery = 100; changed('needs'); save(true); }).then(() => toast('Telefonun şarj oldu.', { icon: IC.charge, kind: 'good' }));
}
export const windowLabel = () => (todo('window') ? 'Odayı havalandır' : 'Pencereden bak');
export function useWindow() {
  const j = todo('window'); if (j) return roomTask(j, 'window', 'Odayı havalandırıyorsun…', 'Oda havalandırıldı');
  const w = weatherNow(), h = G.s.min / 60, part = h < 6 ? 'Gece' : h < 12 ? 'Sabah' : h < 18 ? 'Öğleden sonra' : h < 22 ? 'Akşam' : 'Gece';
  return tell({ title: 'Pencere', icon: IC.window, text: `${part}, saat ${fmtClock(G.s.min)}. ${C().name} üzerinde hava <b>${WEATHER_TEXT[w.kind].toLowerCase()}</b>, ${w.temp}°.${w.kind === 'rain' ? ' Kaldırımlar ıslak; yağmurluk işe yarar.' : ''}` });
}

// ---------------------------------------------------------------- shifts (café, depot, hotel)
/** The shift being worked in this building, optionally of one type. */
function working(type) { const j = G.s.job; return j && j.step === 'work' && SHIFT[j.type] && (!type || j.type === type) ? j : null; }
const stepMins = j => Math.round(SHIFT[j.type].hours * 60 / SHIFT[j.type].steps);
/** A room task of the hotel shift that is still to do. */
const todo = key => { const j = working('hotel'); return j && j.got && !j.tasks[key] ? j : null; };
function startShift() {
  const s = G.s, j = s.job, i = I(); if (!j || j.step !== 'go' || !SHIFT[j.type] || j.at !== i.poi || j.scene !== i.from.scene || j.type !== i.kind) return false;
  j.step = 'work'; j.n = 0; j.t0 = absMin(); j.cur = null;
  if (j.type === 'depot') {
    const r = rng(hash(`depot:${j.scene}:${j.day}:${j.id}`)), dest = shuffle(['RAF A', 'RAF B', 'RAF C', 'BANT 1', 'BANT 2'], r);
    j.list = dest.concat(dest[Math.floor(r() * dest.length)]).slice(0, SHIFT.depot.steps);
  }
  if (j.type === 'hotel') { j.got = 0; j.tasks = {}; }
  const m = j.type === 'cafe' ? 'Vardiya başladı. Tezgâha git, siparişi al ve doğru masaya götür: beş sipariş.'
    : j.type === 'depot' ? 'Vardiya başladı. Palet alanından koli al; etiketinde yazan rafa ya da banda götür: altı koli.'
      : 'Vardiya başladı. Resepsiyona git ve görev listesini al.';
  notify(m, JOB_ICON[j.type]); toast(m, { icon: JOB_ICON[j.type], ms: 5600 });
  return true;
}
function endShift(j) {
  const T = SHIFT[j.type], name = I().name;
  if (!finishJob(T.pay, `${T.n}: ${name}`)) return;
  if (T.meal) applyUse({ food: T.meal });
  clearWork(); if (E.world) E.world.seatsOff = false;
  sfx('win'); indoorQuest(); rescan(); save(true);
  tell({ title: 'Vardiya bitti', icon: IC.briefcase, text: `${T.n} tamamlandı (${T.hours} saat). Ücret: <b>${eur(T.pay)}</b>.${T.meal ? `<br>Bir ${T.mealText} verildi: tokluk +${T.meal}.` : ''}` });
}
// ---- café: five orders from the counter to the right tables
export const counterLabel = () => { const j = working('cafe'); return j ? (j.cur ? 'Siparişi sor' : 'Siparişi al') : 'Sipariş ver'; };
export function useCounter(poi) {
  const i = I(), j = working('cafe');
  if (!j) return openShop({ title: i.name, items: menuOf(i.city, 'cafe', i.k), icon: IC.coffee, sub: `Kafe · ${C().name} fiyatları (oyun ekonomisi) · masalara oturabilirsin` }, poi);
  if (!j.cur) {
    const r = rng(hash(`order:${j.scene}:${j.day}:${j.id}:${j.n}`)), tables = E.world.pois.filter(o => o.t === 'table' && o.data.table !== j.last);
    const t = tables[Math.floor(r() * tables.length)], item = ['kahve', 'cay', 'turta', 'tost', 'meyvesuyu', 'kahve'][Math.floor(r() * 6)];
    j.cur = { table: t.data.table, item }; j.last = t.data.table; sfx('ding'); save(true);
  }
  toast(`Sipariş ${j.n + 1}/${SHIFT.cafe.steps}: Masa ${j.cur.table} · ${ITEMS[j.cur.item].n}.`, { icon: IC.coffee, ms: 4600 });
  indoorQuest(); rescan();
}
export const tableLabel = () => (working('cafe')?.cur ? 'Servis et' : null);
export function useTable(poi) {
  const j = working('cafe'); if (!j || !j.cur) return;
  if (poi.data.table !== j.cur.table) { sfx('bad'); stepTime(2, 'work'); return toast(`Yanlış masa: sipariş Masa ${j.cur.table} için. Burası Masa ${poi.data.table}.`, { kind: 'bad', icon: IC.warn }); }
  stepTime(stepMins(j), 'work'); j.n++; j.cur = null; sfx('ok');
  if (j.n >= SHIFT.cafe.steps) return endShift(j);
  toast(`Masa ${poi.data.table}: servis edildi (${j.n}/${SHIFT.cafe.steps}). Tezgâha dön.`, { kind: 'good', icon: IC.coffee });
  indoorQuest(); rescan(); save(true);
}
// ---- depot: six parcels from the pallet to the shelf or the belt printed on their label
const work = { pile: [], carried: null, moving: [], put: {} };
const destOf = label => (label.startsWith('RAF') ? 'shelf_' + label.slice(4) : 'belt_' + label.slice(5));
function clearWork() {
  for (const m of [...work.pile, work.carried, ...work.moving.map(x => x.m), ...Object.values(work.put).flat()]) m?.removeFromParent();
  work.pile = []; work.carried = null; work.moving = []; work.put = {};
}
function setupWork() {
  clearWork(); const w = E.world, j = working(); if (!w) return;
  w.seatsOff = !!j;                                   // nobody sits down in the middle of a shift
  if (!j || j.type !== 'depot' || !w.slots || !w.makeParcel) return;
  const slots = w.slots.pallet;
  for (let k = j.n + (j.cur ? 1 : 0); k < j.list.length; k++) { const m = w.makeParcel(j.list[k]), sl = slots[k % slots.length]; m.position.set(sl.x, sl.y, sl.z); m.rotation.y = ((k * 37) % 7 - 3) * 0.06; w.group.add(m); work.pile[k] = m; }
  if (j.cur) { work.carried = w.makeParcel(j.cur); w.group.add(work.carried); carry(); }
}
function carry() {
  const m = work.carried; if (!m) return;
  const c = E.camera.position, p = E.player, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  m.position.set(c.x + fx * 0.64, c.y - 0.8, c.z + fz * 0.64); m.rotation.y = p.yaw;
}
export const palletLabel = () => { const j = working('depot'); return j && !j.cur && j.n < j.list.length ? 'Koli al' : null; };
export function usePallet() {
  const j = working('depot'); if (!j || j.cur) return;
  j.cur = j.list[j.n]; work.carried = work.pile[j.n] || E.world.makeParcel(j.cur); work.pile[j.n] = null; if (!work.carried.parent) E.world.group.add(work.carried);
  carry(); sfx('pop'); toast(`Koli ${j.n + 1}/${j.list.length}: etikette ${j.cur} yazıyor.`, { icon: IC.box, ms: 4200 });
  indoorQuest(); rescan(); save(true);
}
export const dropLabel = () => (working('depot')?.cur ? 'Koliyi yerleştir' : null);
export function useDrop(poi) {
  const w = E.world, j = working('depot'); if (!j || !j.cur) return;
  if (poi.id !== destOf(j.cur)) { sfx('bad'); stepTime(2, 'work'); return toast(`Yanlış yer: etikette ${j.cur} yazıyor. Burası ${poi.n}.`, { kind: 'bad', icon: IC.warn }); }
  const m = work.carried, sl = w.slots[poi.id]; work.carried = null;
  if (m && sl) {
    if (poi.t === 'belt') { const b = (w.belts || []).find(x => 'belt_' + x.id === poi.id); m.position.set(sl.x, sl.y, sl.z); m.rotation.y = 0; work.moving.push({ m, x1: b ? b.x1 : sl.x + 6, v: b ? b.speed : 0.45 }); sfx('belt'); }
    else { const list = work.put[poi.id] = work.put[poi.id] || [], c = list.length; m.position.set(sl.x, sl.y + (c % 2) * 0.5, sl.z + Math.floor(c / 2) * 0.54); m.rotation.y = 0; list.push(m); sfx('thump'); }
  } else m?.removeFromParent();
  stepTime(stepMins(j), 'work'); j.n++; j.cur = null;
  if (j.n >= j.list.length) return endShift(j);
  toast(`${poi.n}: koli yerleşti (${j.n}/${j.list.length}). Palet alanına dön.`, { kind: 'good', icon: IC.box });
  indoorQuest(); rescan(); save(true);
}
// ---- hotel: get the list at the reception, prepare the room (bed, bathroom, window), report back
function roomTask(j, key, caption, done) {
  return fadeThrough(caption, () => { stepTime(stepMins(j), 'work'); j.tasks[key] = 1; j.n++; indoorQuest(); rescan(); save(true); }, 700)
    .then(() => toast(`${done} (${j.n}/${SHIFT.hotel.steps - 1}).${j.n >= SHIFT.hotel.steps - 1 ? ' Resepsiyona haber ver.' : ''}`, { kind: 'good', icon: IC.broom }));
}
function shiftDesk(j) {
  const left = [['bed', 'yatağı topla'], ['shower', 'banyoyu temizle'], ['window', 'odayı havalandır']].filter(([k]) => !j.tasks[k]).map(e => e[1]);
  if (!j.got) {
    const sh = openSheet({ title: I().name, sub: 'Otel vardiyası', icon: IC.bellHop,
      html: `${say('Resepsiyon', `Hoş geldin. Bugün ${roomNo()} numaralı odayı hazırlayacaksın: yatağı topla, banyoyu temizle, odayı havalandır. Bitince bana haber ver.`)}
        <div class="row-btns"><button class="btn" data-act="got">Oda kartını ve görev listesini al</button></div>` });
    sh.on('got', (d, b) => { b.disabled = true; j.got = 1; sfx('ok'); sh.close(); toast(`Oda kartı sende: oda ${roomNo()}, koridorda.`, { icon: IC.key, kind: 'good' }); indoorQuest(); rescan(); save(true); });
    return sh;
  }
  if (left.length) return tell({ title: I().name, icon: IC.bellHop, text: say('Resepsiyon', `Oda ${roomNo()} henüz hazır değil. Kalan işler: ${left.join(', ')}.`) });
  const sh = openSheet({ title: I().name, sub: 'Otel vardiyası', icon: IC.bellHop,
    html: `${say('Resepsiyon', `Oda ${roomNo()} hazır görünüyor. Kartı bırakabilirsin; eline sağlık.`)}<div class="row-btns"><button class="btn" data-act="done">Oda kartını teslim et, vardiyayı bitir</button></div>` });
  sh.on('done', (d, b) => { b.disabled = true; sh.close(); stepTime(stepMins(j), 'work'); j.n++; endShift(j); });
  return sh;
}

// ---------------------------------------------------------------- task line, place line, minute and frame hooks
/** Owns the task line while the player is inside a building of a city. Returns false elsewhere. */
export function indoorQuest() {
  if (!inside()) return false;
  const i = I(), j = working(), p = E.player;
  let text, sub = '', target = null;
  if (j && j.type === 'cafe') {
    if (j.cur) { target = P('table_' + j.cur.table); text = `Masa ${j.cur.table}: ${ITEMS[j.cur.item].n} götür`; } else { target = P('counter'); text = 'Tezgâhtan siparişi al'; }
    sub = `Kafe vardiyası · ${j.n}/${SHIFT.cafe.steps} sipariş · ${eur(j.pay)}`;
  } else if (j && j.type === 'depot') {
    if (j.cur) { target = P(destOf(j.cur)); text = `Koliyi götür: ${j.cur}`; } else { target = P('pallet'); text = 'Palet alanından koli al'; }
    sub = `Depo vardiyası · ${j.n}/${j.list.length} koli · ${eur(j.pay)}`;
  } else if (j) {
    const key = ['bed', 'shower', 'window'].find(k => !j.tasks[k]);
    if (!j.got) { target = P('reception'); text = 'Resepsiyondan görev listesini al'; }
    else if (key) { target = inRoom() ? P(key) : P('room_door'); text = inRoom() ? { bed: 'Yatağı topla', shower: 'Banyoyu temizle', window: 'Odayı havalandır' }[key] : `Oda ${roomNo()}'e git`; }
    else { target = inRoom() ? P('room_exit') : P('reception'); text = 'Resepsiyona haber ver'; }
    sub = `Otel vardiyası · ${j.n}/${SHIFT.hotel.steps} adım · ${eur(j.pay)}`;
  } else if (i.kind === 'hotel') {
    const r = myRoom();
    if (r) { target = inRoom() ? null : P('room_door'); text = inRoom() ? `Odan: ${roomNo()}` : `Odana git: ${roomNo()}`; sub = `${i.name} · çıkış ${clock(r.until)}`; }
    else { target = inRoom() ? P('room_exit') : P('reception'); text = `${i.name}: resepsiyon`; sub = `${H().label} · gecelik ${eur(H().price)}`; }
  } else if (i.kind === 'mall') { text = `${i.name}: mağazaları gez`; sub = 'Market, giyim, ayakkabı, elektronik, parfümeri, hediyelik, yemek katı'; }
  else if (i.kind === 'cafe') { text = i.name; sub = 'Tezgâhtan sipariş ver, bir masaya otur'; target = P('counter'); }
  else if (i.kind === 'cafe_px') { const c = cafePx?.cafeQuest(); text = c?.text || i.name; sub = c?.sub || ''; target = c?.target || null; }      // [px:cafe]
  else { text = i.name; sub = G.s.job ? '' : 'Burada şu an yapılacak iş yok'; target = P('door_out'); }
  if (E.customTarget && Math.hypot(E.customTarget.x - p.x, E.customTarget.z - p.z) < 2) E.customTarget = null;
  E.target = E.customTarget || target;
  setTask(E.customTarget ? `Hedef: ${E.customTarget.n}` : text, sub);
  return true;
}
/** The HUD's place line. */
export function indoorPlace() { const i = I(); return i ? `${C().name} · ${i.name}` : ''; }
/** What to do here, in a few sentences (shown when the task chip is tapped). */
export function indoorHelp() {
  const i = I(), j = working();
  if (j && j.type === 'cafe') return `Kafe vardiyası: tezgâhtan siparişi al, numarası yazan masaya götür. Beş sipariş doğru masaya ulaşınca vardiya biter ve <b>${eur(j.pay)}</b> ödenir; yanında bir personel sandviçi verilir. Yanlış masa sayılmaz. Vardiya bitmeden çıkarsan ücret ödenmez.`;
  if (j && j.type === 'depot') return `Depo vardiyası: palet alanından bir koli al, etiketinde yazan rafa (A, B, C) ya da banda (1, 2) götür. Altı koli yerine ulaşınca <b>${eur(j.pay)}</b> ödenir. Vardiya bitmeden çıkarsan ücret ödenmez.`;
  if (j) return `Otel vardiyası: resepsiyondan oda kartını al, odada yatağı topla, banyoyu temizle, odayı havalandır; sonra resepsiyona haber ver. Bitince <b>${eur(j.pay)}</b> ödenir ve personel yemeği verilir.`;
  if (i.kind === 'hotel') return myRoom() ? `Odan ${roomNo()} numara. Yatakta uyuyabilir (20:00'den sonra sabaha kadar), duş alabilir, prizde telefonunu şarj edebilirsin. Kahvaltı 06:30 – 10:30 arasında resepsiyonda. Çıkış kapısı lobide.` : `Resepsiyonda oda tutabilirsin: ${H().label}, gecelik ${eur(H().price)}. Oda kartı olmadan oda kapısı açılmaz.`;
  if (i.kind === 'mall') return `${esc(i.name)}: mağazaların önündeki noktalarda alışveriş yap. Giyim mağazasındaki aynada karakterini görebilir, aldığın kıyafetleri giyebilirsin. Yemek katında sıcak yemek var; tuvaletlerdeki su sebili ücretsiz. Çıkış kapısı batı ucunda.`;
  if (i.kind === 'cafe_px') return cafePx?.HELP || '';      // [px:cafe]
  if (i.kind === 'cafe') return 'Tezgâhtan sipariş ver; boş bir sandalyeye oturup dinlenebilirsin. Çıkış kapısı girdiğin yerde.';
  return 'Çıkış kapısı girdiğin yerde.';
}
/** Once per game minute while inside. */
export function indoorMinute() { if (!inside()) return; roomNow(); indoorQuest(); }
/** Every frame of live play: the parcel in the player's arms and the ones riding a belt. */
export function indoorTick(dt) {
  if (work.carried) carry();
  for (let k = work.moving.length - 1; k >= 0; k--) { const o = work.moving[k]; o.m.position.x += o.v * dt; if (o.m.position.x > o.x1) { o.m.removeFromParent(); work.moving.splice(k, 1); } }
}
