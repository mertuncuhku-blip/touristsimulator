// Life in a city: what the places on the street do (cafés, shops, hotels, fountains, tram stops), the sights and the
// camera, the day's jobs, the weather, and the task line while abroad.
import { E, rescan, place, capture, free } from '../game/engine.js';
import { G, pay, earn, notify, save, changed, passTime, absMin, applyUse, onChange } from '../game/state.js';
import { openSheet, tell } from '../ui/sheets.js';
import { toast, setTask } from '../ui/hud.js';
import { openShop } from './shop.js';
import { travel } from './travel.js';
import { CITY, SHIFT, menuOf, kindLabel, mapsUrl, priceIn, TRAMS, DISTRICT, railTrip, awayText } from '../data/cities.js';
import { eur, fmtClock, esc, rng, hash, clamp } from '../core/util.js';
import { sfx } from '../core/audio.js';
import { IC } from '../ui/icons.js';
import { putImage, ALBUM_MAX } from '../game/album.js';
import { enterPlace } from './indoor.js';
import { openWearShop } from '../ui/avatar.js';

export const inCity = () => E.world?.kind === 'city';
const code = () => E.world?.city || G.s.city;
const C = () => CITY[code()] || { name: 'Şehir', acc: 'Şehri', price: 1 };
const clock = abs => fmtClock(((abs % 1440) + 1440) % 1440);
const poiById = id => E.world?.pois.find(o => o.id === id) || null;
/** Let game minutes pass one by one, so warnings and deadlines fire exactly as in live play. */
export function stepTime(mins, activity) { for (let m = 0; m < mins; m++) { passTime(1, activity); E.hooks.minute?.(); } }

// ---------------------------------------------------------------- places on the street
const ICON = { cafe: IC.coffee, food: IC.food, market: IC.cart, shop: IC.shop, hotel: IC.bed, sight: IC.landmark };
export const placeIcon = poi => ICON[poi.t] || IC.shop;
/** The action button's text for a place, or null when there is nothing to do there (yet). */
export function placeLabel(poi) {
  const j = jobAt(poi); if (j) return j.label;
  if (poi.t === 'hotel') return 'Otele gir';
  if (poi.t === 'cafe') return 'Kafeye gir';
  if (poi.t === 'sight') return 'İncele';
  if (fashion(poi)) return 'Alışveriş yap';
  return menuOf(code(), poi.t, poi.data?.k) ? (poi.t === 'cafe' || poi.t === 'food' ? 'Sipariş ver' : 'Alışveriş yap') : null;
}
/** A fashion shop on the street sells what the mall's clothes and shoe shops sell. */
const fashion = poi => poi.t === 'shop' && poi.data?.k === 'f';
export function openPlace(poi) {
  const j = jobAt(poi); if (j) return j.run();
  if (poi.t === 'hotel' || poi.t === 'cafe') return enterPlace(poi.t, poi);
  if (poi.t === 'sight') return openLandmark(poi);
  if (fashion(poi)) return openWearShop('all', { city: code(), title: poi.n, shop: poi.n });
  const items = menuOf(code(), poi.t, poi.data?.k); if (!items) return;
  openShop({ title: poi.n, items, icon: placeIcon(poi), sub: `${kindLabel(poi.t, poi.data?.k)} · ${C().name} fiyatları (oyun ekonomisi)` }, poi);
}

/** Free drinking water: a traveller without money can always drink. */
export function useFountain() {
  const n = G.s.needs;
  if (n.water >= 99) { toast('Susamadın. Çeşme burada, istediğin zaman içebilirsin.', { icon: IC.faucet }); return; }
  passTime(1, 'idle'); applyUse({ water: 40 }); sfx('drink'); save(true);
  toast('Çeşmeden su içtin: su +40. Ücretsiz.', { icon: IC.faucet, kind: 'good' });
}

/** A tram ride between two stops of the district: a paid jump with a fade, not a drivable vehicle. */
/** The direction with the longest clear walk from a point: stepping off a tram you face the street, not a wall. */
export function openYaw(x, z) {
  let best = E.player.yaw, bl = -1;
  for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a); let l = 0; while (l < 45 && free(x + dx * (l + 1.5), z + dz * (l + 1.5))) l += 1.5; if (l > bl) { bl = l; best = a; } }
  return best;
}
/** Where a tram or metro takes you from this stop: the other stops of the city's line (also in its other districts), or the other stops of that kind in this scene. */
const RIDE = { tram: { n: 'Tramvay', sub: 'Tramvay durağı', go: 'Tramvaya bin', ic: IC.tram }, metro: { n: 'Metro', sub: 'Metro istasyonu', go: 'Metroya bin', ic: IC.metro } };
const stopName = n => n.replace(/^[^:]{2,18}: /, '');
function tramStops(poi) {
  const w = E.world, line = TRAMS[w.city] || [], me = line.find(l => l[0] === E.sceneId && l[1] === poi.data?.key);
  if (me) return line.filter(l => l !== me).map(l => ({ scene: l[0], key: l[1], n: l[2], mins: Math.max(3, Math.abs(l[3] - me[3])) }));
  return w.pois.filter(o => o.t === poi.t && o.id !== poi.id).map(o => ({ scene: E.sceneId, key: o.data.key, n: stopName(o.n), mins: Math.max(3, Math.round(Math.hypot(o.x - poi.x, o.z - poi.z) / 300) + 2) }));
}
export const tramLabel = poi => (tramStops(poi).length ? (RIDE[poi.t] || RIDE.tram).go : null);
export function openTram(poi) {
  const w = E.world, s = G.s, fare = priceIn(w.city, 3), stops = tramStops(poi), R = RIDE[poi.t] || RIDE.tram;
  const sh = openSheet({ title: poi.n, sub: R.sub, icon: R.ic,
    html: `<div class="receipt"><div><span>Bütçen</span><span>${eur(s.money)}</span></div><div><span>Tek biniş</span><span>−${eur(fare)}</span></div><div><span>Kalan</span><span>${eur(s.money - fare)}</span></div></div>
      <div class="list">${stops.map((o, i) => `<button class="item" data-act="go" data-i="${i}"${s.money < fare ? ' disabled' : ''}><i class="ic pic">${R.ic}</i><span class="tx"><b>${esc(o.n)}</b><span>${o.scene !== E.sceneId ? `${esc(DISTRICT[o.scene] || '')} bölgesi · ` : ''}yaklaşık ${o.mins} dakika</span></span><span class="pr">${eur(fare)}</span></button>`).join('')}</div>
      ${s.money < fare ? '<div class="warn-box">Bütçen bilete yetmiyor. Yürüyerek de gidebilirsin.</div>' : ''}
      <p class="note">${R.n} yolculuğu kısa bir geçiştir; araç içi sahnesi yok. Bilet fiyatı oyun ekonomisidir.${stops.some(o => o.scene !== E.sceneId) ? ' Şehrin öbür bölgesine geçince harita ve iş teklifleri o bölgeye göre değişir.' : ''}</p>` });
  sh.on('go', (d, b) => {
    const o = stops[+d.i]; if (!o || s.money < fare) return; b.disabled = true;
    sh.close(); sfx('train');
    travel({ caption: `${R.n} · ${o.n}`, scene: o.scene, n: o.n, price: fare, label: `${R.n}: ${stopName(poi.n)} → ${o.n}`, arrive() {
      stepTime(o.mins, 'travel'); enterCity();
      const stop = E.world.pois.find(q => (q.t === 'tram' || q.t === 'metro') && q.data?.key === o.key);
      if (stop) place({ x: stop.x, z: stop.z, yaw: openYaw(stop.x, stop.z) });
      cityQuest();
    } });
  });
}

// ---------------------------------------------------------------- trains between the cities
const hm = m => (m >= 60 ? `${Math.floor(m / 60)} sa${m % 60 ? ` ${m % 60} dk` : ''}` : `${m} dk`);
export const stationLabel = () => 'Tren bileti al';
export function openStation(poi) {
  const w = E.world, s = G.s, here = w.city, from = CITY[here];
  const list = Object.keys(CITY).filter(k => k !== here && CITY[k].scene).map(k => ({ k, c: CITY[k], ...railTrip(here, k) })).filter(o => o.price).sort((a, b) => a.mins - b.mins);
  const sh = openSheet({ title: poi.n, sub: 'Şehirlerarası tren', icon: IC.train,
    html: `<div class="receipt"><div><span>Bütçen</span><span>${eur(s.money)}</span></div></div>
      <div class="list">${list.map(o => `<button class="item" data-act="go" data-k="${o.k}"${s.money < o.price ? ' disabled' : ''}><i class="ic pic">${IC.train}</i><span class="tx"><b>${esc(o.c.name)}</b><span>${esc(o.c.country)} · yaklaşık ${hm(o.mins)}</span></span><span class="pr">${eur(o.price)}<small>kalan ${eur(s.money - o.price)}</small></span></button>`).join('')}</div>
      <div class="warn-box">Yolda da acıkır ve susarsın; uzun yolculuktan önce yanına yiyecek ve su al. Trende oturduğun için enerjin biraz toparlanır.</div>
      <p class="note">Bilet fiyatları oyun ekonomisidir; gerçek tarife değildir. Yolculuk kısa bir geçiştir: tren içi sahnesi yok, saat yolculuk süresi kadar ilerler.${s.room ? ' Otel odan bu şehirde kalır; süresi dolunca çıkış yapılır.' : ''}</p>` });
  sh.on('go', (d, b) => {
    const o = list.find(q => q.k === d.k); if (!o || s.money < o.price) return; b.disabled = true;
    sh.close(); sfx('train');
    travel({ caption: `Tren · ${from.name} → ${o.c.name}`, scene: o.c.scene, spawn: 'station', n: o.c.name, price: o.price, label: `Tren: ${from.name} → ${o.c.name}`, hold: 1100, arrive() {
      s.city = o.k; s.zone = 'city'; stepTime(o.mins, 'sit'); enterCity(); cityQuest();
    } }).then(there => { if (there) notify(`${o.c.name}: trenle geldin (${hm(o.mins)}). Şehri yürüyerek gez; telefonundaki Harita'ya bak.`, IC.train); });
  });
}

// ---------------------------------------------------------------- hotels
// Rooms are taken at the reception inside the hotel (flows/indoor.js); the key runs out here, wherever the player is.
export function roomNow() {
  const s = G.s, r = s.room;
  if (r && absMin() >= r.until) { s.room = null; notify(`${r.name}: oda süren doldu, çıkış yapıldı.`, IC.bed); changed('room'); return null; }
  return r;
}

// ---------------------------------------------------------------- sights
const KIND_TEXT = { b: 'yapı', s: 'meydan', p: 'park', m: 'anıt', f: 'müze · gezi yeri', v: 'cadde', k: 'köprü', w: 'kanal · su kıyısı' };
export function openLandmark(poi) {
  const w = E.world, d = poi.data || {}, lm = w.landmarks?.find(l => l.id === d.lm), rec = G.s.photos.find(p => p.id === d.lm), c = C();
  const url = mapsUrl(w.origin, lm?.x ?? poi.x, lm?.z ?? poi.z, d.o || poi.n, c.name);
  const sh = openSheet({ title: poi.n, sub: `${c.name} · ${KIND_TEXT[lm?.kind] || 'gezi yeri'}`, icon: IC.landmark,
    html: `${d.d ? `<p>${esc(d.d)}</p>` : ''}
      <dl class="facts"><div><dt>Albüm</dt><dd>${rec ? `Fotoğrafı çekildi · Gün ${rec.day}` : 'Henüz fotoğrafı yok'}</dd></div>${lm?.p ? '<div><dt>Gezi listesi</dt><dd>Şehrin ünlü yerlerinden</dd></div>' : ''}</dl>
      <div class="row-btns"><button class="btn" data-act="cam">Kamerayı aç</button><a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener">Google Haritalar'da aç</a></div>
      <p class="note">Bağlantı gerçek yeri yeni sekmede açar. Oyundaki yapı, açık harita verisinden üretilmiş yaklaşık bir modeldir${poi.t === 'sight' ? '; içi oyunda yoktur' : ''}.</p>` });
  sh.on('cam', () => { sh.close(); openCamera(); });
  return sh;
}

// ---------------------------------------------------------------- the camera
/** What the camera is looking at: the best landmark in the frame, and whether it is framed well enough for a paid shot. */
export function frameSubject() {
  const w = E.world, p = E.player, cam = E.camera; if (!w?.landmarks) return null;
  if (Math.abs(p.pitch) > 0.95) return E.hooks.subject?.(null) || null;      // the camera mode judges a frame that looks steeply up or down
  const hf = Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect), fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  let best = null, bs = -1; const seen = [];
  for (const l of w.landmarks) {
    const dx = l.x - p.x, dz = l.z - p.z, d = Math.hypot(dx, dz), R = Math.max(l.r, 5);
    if (d > R * 5 + 70) continue;
    const inside = d < R + 2, ang = d < 0.5 ? 0 : Math.acos(clamp((dx * fx + dz * fz) / d, -1, 1)), half = inside ? 1.2 : Math.asin(Math.min(1, R / d));
    if (inside ? (!'spvw'.includes(l.kind) && ang > 1.3) : ang - half * 0.4 > hf * 0.8) continue;      // a square, park, street or canal you stand in counts whichever way you look
    if (!inside && !l.tall && hidden(w, p.x, p.z, dx / d, dz / d, d - R - 3)) continue;                // a tower shows over the roofs
    const centered = inside ? true : ang < Math.max(0.2, hf * 0.5) && d < R * 3.2 + 45;
    const score = (l.p ? 2 : 1) * (1.2 - Math.min(1, ang / hf)) * (0.3 + Math.min(1, half / hf));
    const c = { l, centered, d, score, inside, R }; seen.push(c);
    if (score > bs) { bs = score; best = c; }
  }
  // in the courtyard of a huge building its circle is all around you: a smaller thing that stands in it, centred in the frame, is the subject
  if (best && best.inside && best.l.kind === 'b') {
    let alt = null;
    for (const c of seen) if (c !== best && !c.inside && c.centered && c.R < best.R * 0.5 && Math.hypot(c.l.x - best.l.x, c.l.z - best.l.z) < best.R && (!alt || c.score > alt.score)) alt = c;
    if (alt) best = alt;
  }
  return E.hooks.subject ? E.hooks.subject(best) : best;
}
/** A row of houses between the camera and the subject: ten metres of built ground in a row along the line of sight. */
function hidden(w, x, z, ux, uz, len) {
  let run = 0;
  for (let t = 5; t < len; t += 2.5) {
    const px = x + ux * t, pz = z + uz * t;
    if (!w.walkable(px, pz) && w.heights.dist(px, pz) <= 0) { if (++run >= 4) return true; } else run = 0;
  }
  return false;
}

let cam = null;
export const cameraOpen = () => !!cam;
export function openCamera() {
  if (cam || !G.started) return;
  const root = document.getElementById('hud'), el = document.createElement('div');
  el.className = 'cam';
  el.innerHTML = `<div class="cam-frame"><i></i><i></i><i></i><i></i></div><div class="cam-name" aria-live="polite"></div>
    <button class="cam-x" aria-label="Kamerayı kapat"><i class="ic">${IC.x}</i></button>
    <button class="cam-shot" aria-label="Fotoğraf çek"><i class="ic">${IC.camera}</i></button><div class="cam-flash"></div>`;
  root.appendChild(el); root.classList.add('cam-on');
  cam = { el, name: el.querySelector('.cam-name'), t: 1, busy: false, text: null };
  el.querySelector('.cam-x').addEventListener('click', closeCamera);
  el.querySelector('.cam-shot').addEventListener('click', shoot);
  cameraTick(1);
}
export function closeCamera() {
  if (!cam) return false;
  cam.el.remove(); document.getElementById('hud').classList.remove('cam-on'); cam = null; return true;
}
function cameraTick(dt) {
  if (!cam) return; cam.t += dt; if (cam.t < 0.25) return; cam.t = 0;
  const hit = inCity() ? frameSubject() : null, j = G.s.job;
  let text = hit ? `Kadrajda: ${hit.l.n}` : inCity() ? 'Kadrajda tanınan bir yer yok' : '';
  if (j && j.type === 'photo' && j.scene === E.sceneId) text = hit && hit.l.id === j.lm ? (hit.centered ? `İş: ${j.n} · kadraj uygun` : `İş: ${j.n} · ortala ve yaklaş`) : `İş: ${j.n} kadrajda değil`;
  if (text !== cam.text) { cam.text = text; cam.name.textContent = text; cam.name.hidden = !text; cam.name.classList.toggle('ok', !!hit && (!j || j.type !== 'photo' || (hit.l.id === j.lm && hit.centered))); }
}
/** Take the picture: the image that is kept is the frame that was really drawn. */
export function shoot() {
  if (!cam || cam.busy || E.modal) return; cam.busy = true; setTimeout(() => { if (cam) cam.busy = false; }, 650);
  const s = G.s, w = E.world, c = C(), hit = inCity() ? frameSubject() : null;
  let url = ''; try { url = capture(560).toDataURL('image/jpeg', 0.72); } catch (e) { url = ''; }
  sfx('shutter'); cam.el.classList.remove('flash'); void cam.el.offsetWidth; cam.el.classList.add('flash');
  const k = 'p' + Date.now().toString(36) + (s.txn % 36).toString(36);
  s.album.push({ k, id: hit?.l.id || '', n: hit?.l.n || streetNow() || (inCity() ? c.name : E.hooks.where?.() || 'İstanbul Sabiha Gökçen'), city: w.city || '', day: s.day, min: Math.floor(s.min) });
  if (url) { const gone = putImage(k, url); if (gone.length) s.album = s.album.filter(a => !gone.includes(a.k)); }
  while (s.album.length > ALBUM_MAX) s.album.shift();
  let msg = hit ? `Fotoğraf: ${hit.l.n}` : 'Fotoğraf albüme eklendi', kind = '';
  if (hit && hit.l.p && !s.photos.some(p => p.id === hit.l.id)) {
    s.photos.push({ id: hit.l.id, n: hit.l.n, city: w.city, day: s.day });
    const n = s.photos.filter(p => p.city === w.city).length; kind = 'good';
    if (s.photos.length === 1) { earn(8, 'İlk fotoğraf ödülü'); msg += ' · ilk fotoğraf ödülü +8 €'; sfx('win'); }
    else msg += ` · yeni yer (${c.name}: ${n})`;
    notify(`Albüme yeni yer eklendi: ${hit.l.n}.`, IC.camera); checkTour();
  }
  const j = s.job;
  if (j && j.type === 'photo' && j.scene === E.sceneId && hit && hit.l.id === j.lm) {
    if (hit.centered) { const paid = j.pay; finishJob(paid, `Fotoğrafçı: ${j.n}`); msg = `İş tamamlandı: ${j.n} · +${eur(paid)}`; kind = 'good'; sfx('win'); }
    else msg += ' · iş için yapıyı ortala ve yaklaş';
  }
  toast(msg, { icon: IC.camera, kind, ms: 4200 }); changed('album'); cityQuest(); save(true);
}
function checkTour() {
  const s = G.s; if (s.tour) return;
  const by = {}; for (const p of s.photos) by[p.city] = (by[p.city] || 0) + 1;
  if (!Object.keys(CITY).every(k => (by[k] || 0) >= 2)) return;
  s.tour = true; earn(100, 'Avrupa turu başarımı'); sfx('win');
  notify('Avrupa turu tamamlandı: beş ülkede on yerin fotoğrafını çektin. Başarım ödülü +100 €. Şehirlerde serbestçe gezmeye devam edebilirsin.', IC.trophy);
  tell({ title: 'Avrupa turu tamamlandı', icon: IC.trophy, text: 'Beş ülkede on ünlü yerin fotoğrafını çektin. Başarım ödülü: <b>+100 €</b>.<br><br>Oyun bitmedi: şehirlerde serbestçe gezebilir, çalışabilir, alışveriş yapabilirsin.' });
}
/** Progress of the tour: photographed famous places per city. */
export function tourProgress() {
  const by = {}; for (const p of G.s.photos) by[p.city] = (by[p.city] || 0) + 1;
  return Object.keys(CITY).map(k => ({ city: k, name: CITY[k].name, country: CITY[k].country, n: by[k] || 0 }));
}

// ---------------------------------------------------------------- jobs
// Courier and tourist photographer are done on the street; the café, depot and hotel shifts are worked inside the
// building the offer names (flows/indoor.js). Offers are drawn once per day and district; a finished or running offer
// cannot be taken again, so one shift never pays twice.
export const JOB_ICON = { courier: IC.box, photo: IC.camera, cafe: IC.coffee, depot: IC.warehouse, hotel: IC.broom };
const hoursText = T => `${String(T.open[0]).padStart(2, '0')}:00 – ${T.open[1]}:00`;
/** Can the shift of this job begin at this hour? */
const shiftOpen = j => { const T = SHIFT[j.type], h = G.s.min / 60; return h >= T.open[0] && h < T.open[1]; };
/** One line that names a job or an offer. */
export const jobTitle = o => (o.type === 'courier' ? `Kurye: ${o.fromN} → ${o.toN}` : o.type === 'photo' ? `Turist fotoğrafçısı: ${o.n}` : `${SHIFT[o.type]?.n || 'İş'}: ${o.atN}`);
/** What a job asks for, in one line (the phone's job list). */
export function jobInfo(o) {
  if (o.type === 'courier') return `yaklaşık ${o.dist} m · süre sınırı ${o.mins} oyun dakikası · ${o.meal ? 'öğün: personel sandviçi' : 'öğün yok'}`;
  if (o.type === 'photo') return 'kamerayı aç, yapıyı kadrajın ortasına al · öğün yok';
  const T = SHIFT[o.type], what = { cafe: 'beş siparişi doğru masalara götür', depot: 'altı koliyi etiketindeki rafa ya da banda taşı', hotel: 'bir odayı hazırla: yatak, banyo, havalandırma' }[o.type];
  return `${T.hours} saat · ${what} · ${T.meal ? 'öğün: ' + T.mealText : 'öğün yok'}${T.open[1] - T.open[0] < 24 ? ` · başlangıç ${hoursText(T)}` : ''}`;
}
export function dayJobs() {
  const s = G.s, w = E.world; if (!inCity()) return [];
  const key = E.sceneId + ':' + s.day;
  if (s.jobs?.key === key) return s.jobs.list;
  // offers of the city's other districts are kept for the day: coming back by tram must not hand out finished jobs again
  const day = ':' + s.day, old = {};
  if (s.jobs) { for (const [k, l] of Object.entries(s.jobs.old || {})) if (k.endsWith(day)) old[k] = l; if (s.jobs.key.endsWith(day)) old[s.jobs.key] = s.jobs.list; }
  if (old[key]) { const kept = old[key]; delete old[key]; s.jobs = { key, list: kept, old }; return kept; }
  const r = rng(hash('jobs:' + key)), list = [], p = E.player, P = w.pois, ok = o => w.reachable(o.x, o.z);
  const near = P.filter(o => o.t === 'food' && o.data.k !== 'b' && ok(o)).map(o => [Math.hypot(o.x - p.x, o.z - p.z), o]).sort((a, b) => a[0] - b[0]).slice(0, 14).map(e => e[1]);
  const dests = P.filter(o => (o.t === 'hotel' || o.t === 'shop' || o.t === 'market') && ok(o)), used = new Set();
  for (let n = 0; n < 3 && near.length; n++) {
    const from = near.splice(Math.floor(r() * near.length), 1)[0];
    const cand = dests.filter(o => { const d = Math.hypot(o.x - from.x, o.z - from.z); return d > 150 && d < 460 && !used.has(o.id); });
    if (!cand.length) continue;
    const to = cand[Math.floor(r() * cand.length)], d = Math.hypot(to.x - from.x, to.z - from.z) * 1.3; used.add(to.id);
    list.push({ id: 'c' + n, type: 'courier', from: from.id, to: to.id, fromN: from.n, toN: to.n, dist: Math.round(d / 10) * 10, pay: clamp(Math.round(7 + d / 70), 8, 15), mins: Math.round(d / 11) + 10, meal: n === 0, state: 'open' });
  }
  const pool = (w.landmarks || []).filter(l => l.p);
  for (let n = 0; n < 2 && pool.length; n++) {
    const l = pool.splice(Math.floor(r() * pool.length), 1)[0], d = Math.hypot(l.fx - p.x, l.fz - p.z);
    list.push({ id: 'p' + n, type: 'photo', lm: l.id, n: l.n, dist: Math.round(d / 10) * 10, pay: clamp(Math.round(10 + d / 70), 10, 20), state: 'open' });
  }
  // one shift of each kind, in a building near where the day began: a café, a market's depot, a hotel
  for (const [type, t, suffix] of [['cafe', 'cafe', ''], ['depot', 'market', ' deposu'], ['hotel', 'hotel', '']]) {
    const c = P.filter(o => o.t === t && ok(o)).map(o => [Math.hypot(o.x - p.x, o.z - p.z), o]).sort((a, b) => a[0] - b[0]).slice(0, 8).map(e => e[1]);
    if (!c.length) continue;
    const at = c[Math.floor(r() * c.length)];
    list.push({ id: type[0] + 's', type, at: at.id, atN: at.n + suffix, dist: Math.round(Math.hypot(at.x - p.x, at.z - p.z) / 10) * 10, pay: SHIFT[type].pay, state: 'open' });
  }
  s.jobs = { key, list, old }; return list;
}
const offerOf = j => { const J = G.s.jobs, k = j.scene + ':' + j.day, list = J ? (J.key === k ? J.list : J.old?.[k]) : null; return list ? list.find(o => o.id === j.id) || null : null; };
export function takeJob(id) {
  const s = G.s; if (s.job) return false;
  const o = dayJobs().find(j => j.id === id && j.state === 'open'); if (!o) return false;
  o.state = 'taken'; s.job = { ...o, scene: E.sceneId, day: s.day, step: o.type === 'courier' ? 'pickup' : o.type === 'photo' ? 'shoot' : 'go' };
  E.customTarget = null;
  notify(o.type === 'courier' ? `Kurye işi alındı: paketi ${o.fromN} adresinden al, ${o.toN} adresine götür. Ücret teslimatta: ${eur(o.pay)}.`
    : o.type === 'photo' ? `Fotoğrafçı işi alındı: ${o.n}. Kamerayı aç, yapıyı kadrajın ortasına al ve çek. Ücret: ${eur(o.pay)}.`
      : `${SHIFT[o.type].n} alındı: ${o.atN}. Kapısına git ve vardiyaya başla (${SHIFT[o.type].hours} saat). Ücret vardiya bitince: ${eur(o.pay)}.`, JOB_ICON[o.type]);
  sfx('ok'); cityQuest(); rescan(); save(true); return true;
}
export function dropJob() {
  const s = G.s, j = s.job; if (!j) return;
  const o = offerOf(j); if (o) o.state = 'open';
  s.job = null; toast('İşi bıraktın. Ücret ödenmedi.', { icon: IC.briefcase }); cityQuest(); rescan(); save(true);
}
/** Pays once: the running job is cleared before the money is booked, and the offer is closed for the day. */
export function finishJob(paid, label) {
  const s = G.s, j = s.job; if (!j) return false;
  s.job = null; const o = offerOf(j); if (o) { o.state = 'done'; o.paid = paid; }
  earn(paid, label); notify(`İş tamamlandı: ${label}. Ücret: ${eur(paid)}.`, IC.briefcase); changed('jobs'); return true;
}
function jobAt(poi) {
  const j = G.s.job; if (!j || j.scene !== E.sceneId) return null;
  if (SHIFT[j.type]) {
    // a shift starts by walking in through the door named in the offer; outside its hours the door is an ordinary one
    if (j.step !== 'go' || poi.id !== j.at || !shiftOpen(j)) return null;
    return { label: 'Vardiyaya başla', run: () => enterPlace(j.type, poi, { name: j.atN, shift: true }) };
  }
  if (j.type !== 'courier') return null;
  if (j.step === 'pickup' && poi.id === j.from) return { label: 'Paketi al', run: () => {
    j.step = 'carry'; j.due = absMin() + j.mins; sfx('ok');
    const m = `Paket sende. ${j.toN} adresine ${clock(j.due)}'e kadar teslim et.`; notify(m, IC.box); toast(m, { icon: IC.box, ms: 5200 });
    cityQuest(); rescan(); save(true);
  } };
  if (j.step === 'carry' && poi.id === j.to) return { label: 'Paketi teslim et', run: () => {
    const late = absMin() > j.due, paid = late ? Math.min(8, j.pay) : j.pay, meal = j.meal;
    if (!finishJob(paid, `Kurye: ${j.fromN} → ${j.toN}`)) return;
    if (meal) applyUse({ food: 30 });
    sfx('win'); cityQuest(); rescan(); save(true);
    tell({ title: 'Teslim edildi', icon: IC.box, text: `${late ? 'Paket geç ulaştı; taban ücret ödendi.' : 'Paket zamanında ulaştı.'} Ücret: <b>${eur(paid)}</b>.${meal ? '<br>Restoran sana bir personel sandviçi verdi: tokluk +30.' : ''}` });
  } };
  return null;
}

// ---------------------------------------------------------------- weather
const WET = { ams: 0.45, cph: 0.45, bru: 0.5, ber: 0.35, par: 0.35 }, TEMP = { ams: 16, cph: 14, bru: 16, ber: 17, par: 19 };
export const WEATHER_TEXT = { sunny: 'Güneşli', cloudy: 'Bulutlu', rain: 'Yağmurlu' };
/** The weather is a function of city, day and time of day, so the phone's forecast is what will really happen. */
export function weatherAt(city, day, hour) {
  const slot = clamp(Math.floor(hour / 6), 0, 3), h = hash(`w:${city}:${day}:${slot}`) / 4294967296, hd = hash(`wd:${city}:${day}`) / 4294967296;
  const first = city === 'par' && day === 1 && !!G.s?.group;                 // [px:uclu] friends who have flown in together see the Arc on a clear day
  const wet = hd < (WET[city] ?? 0.4), kind = first ? 'sunny' : wet ? (h < 0.45 ? 'rain' : h < 0.85 ? 'cloudy' : 'sunny') : (h < 0.62 ? 'sunny' : h < 0.94 ? 'cloudy' : 'rain');
  const temp = Math.round((TEMP[city] ?? 17) + [-4, 1, 3, -2][slot] + (kind === 'sunny' ? 2 : kind === 'rain' ? -2 : 0) + (hd - 0.5) * 6);
  return { kind, temp, slot, clouds: kind === 'sunny' ? 0.15 + h * 0.2 : kind === 'cloudy' ? 0.72 : 0.96, rain: kind === 'rain' ? 0.45 + h : 0 };
}
export const weatherNow = () => weatherAt(code() || 'ams', G.s.day, G.s.min / 60);
function applyWeather(instant) { if (!inCity()) return; const w = weatherNow(); E.atmo?.setWeather?.({ clouds: w.clouds, rain: w.rain }, !!instant); }

// ---------------------------------------------------------------- where am I
let segs = null, segsOf = null, street = '', streetAt = null;
function streetNow() {
  const w = E.world, p = E.player; if (!inCity() || !w.data?.roads) return '';
  if (segsOf !== w) {
    const a = []; for (const r of w.data.roads) { if (r[3] < 0) continue; for (let k = 4; k + 3 < r.length; k += 2) a.push(r[k] / 10, r[k + 1] / 10, r[k + 2] / 10, r[k + 3] / 10, r[3]); }
    segs = new Float32Array(a); segsOf = w; streetAt = null;
  }
  if (streetAt && Math.hypot(p.x - streetAt.x, p.z - streetAt.z) < 7) return street;
  let bd = 45 * 45, bi = -1;
  for (let i = 0; i < segs.length; i += 5) {
    const ax = segs[i], az = segs[i + 1], dx = segs[i + 2] - ax, dz = segs[i + 3] - az, L = dx * dx + dz * dz;
    const t = L > 0 ? clamp(((p.x - ax) * dx + (p.z - az) * dz) / L, 0, 1) : 0, ex = ax + dx * t - p.x, ez = az + dz * t - p.z, d = ex * ex + ez * ez;
    if (d < bd) { bd = d; bi = segs[i + 4]; }
  }
  streetAt = { x: p.x, z: p.z }; street = bi >= 0 ? w.data.roadNames[bi] || '' : '';
  return street;
}
/** The HUD's place line: city and the street the player is on. */
export function placeText() { const st = streetNow(); return st ? `${C().name} · ${st}` : C().name; }

// ---------------------------------------------------------------- task line, minute and frame hooks
/** Owns the task line while the player is in a city. Returns false elsewhere. */
export function cityQuest() {
  if (!inCity()) return false;
  const s = G.s, w = E.world, c = C(), p = E.player, j = s.job && s.job.scene === E.sceneId ? s.job : null;
  let text, sub = '', target = null;
  if (j && j.type === 'courier') {
    if (j.step === 'pickup') { target = poiById(j.from); text = `Paketi al: ${j.fromN}`; sub = `Kurye işi · ${eur(j.pay)}`; }
    else { target = poiById(j.to); text = `Teslim et: ${j.toN}`; sub = `${clock(j.due)}'e kadar · ${eur(j.pay)}`; }
  } else if (j && j.type === 'photo') { target = w.pois.find(o => o.t === 'landmark' && o.data.lm === j.lm) || null; text = `Fotoğrafla: ${j.n}`; sub = `Fotoğrafçı işi · ${eur(j.pay)}`; }
  else if (j) { const T = SHIFT[j.type]; target = poiById(j.at); text = shiftOpen(j) ? `Vardiyaya git: ${j.atN}` : `Vardiya ${hoursText(T)} arasında başlar: ${j.atN}`; sub = `${T.n} · ${T.hours} saat · ${eur(j.pay)}`; }
  else {
    const n = s.photos.filter(q => q.city === w.city).length, done = new Set(s.photos.map(q => q.id));
    let bd = 1e9; for (const o of w.pois) { if (o.t !== 'landmark' || !o.data.p || done.has(o.data.lm)) continue; const d = Math.hypot(o.x - p.x, o.z - p.z); if (d < bd) { bd = d; target = o; } }
    text = n < 2 ? `${c.name}: ünlü yerlerin fotoğrafını çek (${n}/2)` : target ? `${c.acc || c.name} keşfet: ${target.n}` : `${c.acc || c.name} keşfet`;
    sub = s.job ? `Süren işin ${awayText(s.job.scene, w.city)}` : target ? `Yakındaki: ${target.n}` : 'Serbest gezi';
  }
  if (E.customTarget && Math.hypot(E.customTarget.x - p.x, E.customTarget.z - p.z) < 3) E.customTarget = null;
  E.target = E.customTarget || target;
  setTask(E.customTarget ? `Hedef: ${E.customTarget.n}` : text, sub);
  return true;
}
/** What to do next, in a few sentences (shown when the task chip is tapped). */
export function cityHelp() {
  const s = G.s, c = C(), j = s.job && s.job.scene === E.sceneId ? s.job : null;
  if (j && j.type === 'courier') return j.step === 'pickup' ? `Kurye işi: paketi <b>${esc(j.fromN)}</b> adresinden al. Görev işareti kapısını gösterir. Ücret teslimatta ödenir: ${eur(j.pay)}.` : `Paket sende: <b>${esc(j.toN)}</b> adresine ${clock(j.due)}'e kadar götür. Geç kalırsan taban ücret (8 €) ödenir.`;
  if (j && j.type === 'photo') return `Fotoğrafçı işi: <b>${esc(j.n)}</b>. Telefondan kamerayı aç, yapıyı kadrajın ortasına al ve çek. Kamera "kadraj uygun" dediğinde ücret ödenir: ${eur(j.pay)}.`;
  if (j) { const T = SHIFT[j.type]; return `${T.n}: <b>${esc(j.atN)}</b> adresine git; kapıda "Vardiyaya başla" yazar${T.open[1] - T.open[0] < 24 ? ` (${hoursText(T)} arasında)` : ''}. Vardiya ${T.hours} saat sürer ve ücreti (${eur(j.pay)}) bitince ödenir.`; }
  const n = s.photos.filter(q => q.city === code()).length;
  return `${c.name} sokaklarında serbestçe gezebilirsin. Ünlü yerlerin fotoğrafını çek (bu şehirde ${n}/2), kafelere ve alışveriş merkezine gir, marketlerden alışveriş yap, telefondaki İşler uygulamasından iş al, akşam olunca bir otele girip oda tut. Meydanlardaki çeşmelerden su ücretsizdir.`;
}
/** Once per game minute while in a city. */
export function cityMinute() {
  if (!inCity()) return;
  const s = G.s, j = s.job;
  if (j && j.type === 'courier' && j.step === 'carry' && absMin() > j.due && !j.lateTold) { j.lateTold = 1; const m = 'Teslimat gecikti: bu iş artık taban ücreti (8 €) ödüyor.'; notify(m, IC.box); toast(m, { icon: IC.warn, kind: 'bad' }); }
  roomNow(); applyWeather(false); cityQuest();
}
let placeClock = 0, lastPlace = '';
/** Every frame of live play. */
export function cityTick(dt) {
  cameraTick(dt);
  if (!inCity()) return;
  placeClock += dt; if (placeClock < 1) return; placeClock = 0;
  const t = placeText(); if (t !== lastPlace) { lastPlace = t; changed('scene'); }
}
/** Call once at start-up. */
export function initCity() {
  onChange(what => {
    if (what !== 'day' || !inCity() || !G.started) return;
    dayJobs(); notify(`Gün ${G.s.day}: yeni iş teklifleri geldi. Telefon > İşler.`, IC.briefcase);
  });
}
/** After a city scene is loaded or the player is placed in it. */
export function enterCity() {
  if (!inCity()) return;
  const s = G.s, before = s.jobs?.key || '';
  s.city = E.world.city; lastPlace = ''; streetAt = null; applyWeather(true);
  if (s.job && s.job.step === 'work') s.job.step = 'go';            // a shift is worked indoors: on the street it has not begun
  dayJobs();
  // the night was spent indoors: the new day's offers are drawn now
  if (before && s.jobs.key !== before && !before.endsWith(':' + s.day) && G.started) notify(`Gün ${s.day}: yeni iş teklifleri geldi. Telefon > İşler.`, IC.briefcase);
  cityQuest();
}
