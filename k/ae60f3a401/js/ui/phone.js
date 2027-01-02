// The in-game phone: tickets, wallet with the account history, terminal map with targets, notifications, clock.
import { openSheet, ask } from './sheets.js';
import { G, settings, absMin, changed, save } from '../game/state.js';
import { E, reachable, autoWalkTo, cancelAuto } from '../game/engine.js';
import { destOf, BOARD_OPEN, CHECKIN_CLOSE, nextDeparture } from '../data/flights.js';
import { eur, fmtClock, esc } from '../core/util.js';
import { toast } from './hud.js';
import { sfx } from '../core/audio.js';
import { IC } from './icons.js';
import { passHtml, depText, clockOf, rebook, refreshQuest, boardHtml } from '../flows/airport.js';
import { inCity, dayJobs, takeJob, dropJob, JOB_ICON, jobTitle, jobInfo, weatherAt, weatherNow, WEATHER_TEXT, tourProgress } from '../flows/city.js';
import { inside } from '../flows/indoor.js';
import { mountCityMap } from './citymap.js';
import { CITY, HOTEL, routeUrl, DISTRICT, awayText } from '../data/cities.js';
import { album as photos } from '../game/album.js';
import { openCamera, settingsText, ownPage, canShare, fileName, deviceSaver, captionOut } from './photo.js';
import { flightInfo } from '../flows/flight.js';

// map categories: [label, POI types, colour, glyph]
const CATS = [
  ['Bilet', ['ticket_desk', 'kiosk'], '#8E1B2E', IC.ticket], ['Check-in', ['checkin'], '#1E5AA8', IC.trolley],
  ['Yeme içme', ['cafe', 'kiosk_food', 'foodcourt', 'counter'], '#B5651D', IC.coffee], ['Alışveriş', ['dutyfree', 'shop_market', 'shop_clothes', 'shop_shoes', 'shop_electronics', 'shop_perfume', 'shop_souvenir', 'mirror'], '#6B3FA0', IC.shop],
  ['Tuvalet', ['wc'], '#2E7D5B', IC.wc], ['Kontrol', ['passport_out', 'security'], '#131C33', IC.passport],
  ['Kapılar', ['gate'], '#C23A3A', IC.depart], ['Diğer', ['board', 'charge', 'info'], '#5B6684', IC.info],
  // inside the buildings of a city
  ['Otel', ['reception', 'room_door', 'bed', 'shower', 'socket', 'window'], '#14233D', IC.bed], ['İş', ['pallet', 'shelf', 'belt', 'table'], '#C23A3A', IC.briefcase], ['Çıkış', ['door_out', 'room_exit'], '#131C33', IC.door],
];
const PALS = ['pals', 'Arkadaşlar', '\uf500', '#1F6B4A'];      // [px:uclu]
const catOf = t => CATS.find(c => c[1].includes(t));
// city map filters: [label, test (null: today's job places), colour, glyph]
const CCATS = [
  ['Turistik', o => o.t === 'landmark' || o.t === 'sight', '#8E1B2E', IC.landmark], ['Kafe', o => o.t === 'cafe' || o.t === 'cafe_px', '#1F6B4A', IC.coffee],
  ['Yemek', o => o.t === 'food', '#B5651D', IC.food], ['AVM · mağaza', o => o.t === 'shop' || o.t === 'market' || o.t === 'mall', '#6B3FA0', IC.shop],
  ['Otel', o => o.t === 'hotel', '#14233D', IC.bed], ['İstasyon', o => o.t === 'station' || o.t === 'tram' || o.t === 'metro' || o.t === 'pier', '#1E5AA8', IC.train],
  ['İş', null, '#C23A3A', IC.briefcase], ['Su', o => o.t === 'fountain', '#2A7FB8', IC.faucet],
];
const KIND = { landmark: 'gezi yeri', sight: 'müze · gezi yeri', cafe: 'kafe', cafe_px: 'kafe · içinde sipariş ve masa', food: 'yeme içme', shop: 'mağaza', market: 'market', mall: 'AVM', hotel: 'otel', station: 'gar', tram: 'tramvay durağı', metro: 'metro', pier: 'iskele', fountain: 'ücretsiz içme suyu' };

export function openPhone(start = 'home', hooks = {}) {
  const s = G.s;
  if (s.battery <= 0) {
    openSheet({ title: 'Telefon kapalı', icon: IC.batteryOut, html: `<p>Telefonunun şarjı bitti. Bir şarj noktası bul (levhalarda: Şarj Noktası / Charging Point).</p><p class="note">Biniş kartın çantanda da duruyor.</p><div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>` });
    return;
  }
  const sh = openSheet({ cls: 'phone-wrap', bare: true, html: `<div class="scrim"></div><section class="sheet" role="dialog" aria-modal="true" aria-label="Telefon">
      <div class="ph-status"><span id="ph-clock"></span><span><i class="ic">${IC.signal}</i> <i class="ic" id="ph-bat"></i> <span id="ph-pct"></span></span><button class="x" data-act="close" aria-label="Telefonu kapat"><i class="ic">${IC.x}</i></button></div>
      <div class="ph-screen"><div class="ph-bar"><button data-act="home" id="ph-back" aria-label="Ana ekran"><i class="ic">${IC.back}</i></button><h3 id="ph-title"></h3></div><div class="ph-body" id="ph-body"></div></div></section>` });
  sh.q('.scrim').addEventListener('click', () => sh.close());
  const body = sh.q('#ph-body'), title = sh.q('#ph-title'), back = sh.q('#ph-back');
  const status = () => {
    sh.q('#ph-clock').textContent = fmtClock(s.min); sh.q('#ph-pct').textContent = '%' + Math.round(s.battery);
    sh.q('#ph-bat').textContent = s.battery > 60 ? IC.batteryFull : s.battery > 25 ? IC.battery : IC.batteryLow;
  };
  let cmap = null;
  const screen = (t, html, isHome) => { cmap?.destroy(); cmap = null; onAlbum = ''; title.textContent = t; body.innerHTML = html; body.scrollTop = 0; back.style.visibility = isHome ? 'hidden' : 'visible'; status(); };

  function home() {
    const unread = s.notifs.filter(n => !n.read).length, t = s.ticket;
    const city = inCity() || inside(), r = s.room && absMin() < s.room.until ? s.room : null, j = s.job;
    const apps = city ? [['map', 'Harita', IC.map, '#1E5AA8'], ['camera', 'Kamera', IC.camera, '#131C33'], ['album', 'Albüm', IC.images, '#6B3FA0'], ['jobs', 'İşler', IC.briefcase, '#C23A3A', j ? '•' : ''],
      ['hotels', 'Oteller', IC.bed, '#14233D'], ['wallet', 'Cüzdan', IC.wallet, '#2E7D5B'], ['weather', 'Hava', IC.cloudSun, '#2A7FB8'], ['tickets', 'Biletler', IC.ticket, '#8E1B2E'],
      ['notifs', 'Bildirimler', IC.bell, '#B5651D', unread || ''], PALS, ['settings', 'Ayarlar', IC.gear, '#5B6684']]
      : [['tickets', 'Biletler', IC.ticket, '#8E1B2E', t && t.missed ? '!' : ''], ['wallet', 'Cüzdan', IC.wallet, '#2E7D5B'], ['map', 'Harita', IC.map, '#1E5AA8'],
        ['flights', 'Uçuşlar', IC.board, '#131C33'], ['camera', 'Kamera', IC.camera, '#2A7FB8'], ['album', 'Albüm', IC.images, '#6B3FA0'], ['notifs', 'Bildirimler', IC.bell, '#C23A3A', unread || ''], PALS, ['settings', 'Ayarlar', IC.gear, '#5B6684']];
    if (city) return screen('Telefon', `<div class="clockface">${fmtClock(s.min)}<small>Gün ${s.day} · ${CITY[E.world.city || s.city]?.name || ''}${s.inside ? ' · ' + esc(s.inside.name) : ''}</small></div>
      <div class="apps">${apps.map(([id, n, ic, col, dot]) => `<button class="app" data-act="app" data-id="${id}"><i class="ic" style="background:${col}">${ic}</i>${n}${dot ? `<span class="dot">${dot}</span>` : ''}</button>`).join('')}</div>
      ${j ? `<button class="item mine" data-act="app" data-id="jobs"><i class="ic pic">${JOB_ICON[j.type]}</i><span class="tx"><b>İşin sürüyor</b><span>${esc(jobTitle(j))} · ${eur(j.pay)}</span></span></button>` : ''}
      ${r ? `<button class="item" data-act="app" data-id="hotels"><i class="ic pic">${IC.key}</i><span class="tx"><b>Odan: ${esc(r.name)}</b><span>çıkış ${fmtClock(r.until % 1440)}</span></span></button>` : ''}`, true);
    const fi = flightInfo(); if (fi) apps.unshift(['flight', 'Uçuş', IC.plane, '#1E5AA8']);
    screen('Telefon', `<div class="clockface">${fmtClock(s.min)}<small>Gün ${s.day} · ${fi ? `${fi.flight} · ${fi.city}` : s.trip ? destOf(s.trip.code).city + ' Havalimanı' : 'İstanbul Sabiha Gökçen'}</small></div>
      <div class="apps">${apps.map(([id, n, ic, col, dot]) => `<button class="app" data-act="app" data-id="${id}"><i class="ic" style="background:${col}">${ic}</i>${n}${dot ? `<span class="dot">${dot}</span>` : ''}</button>`).join('')}</div>
      ${t ? `<button class="item mine" data-act="app" data-id="tickets"><i class="ic pic">${IC.depart}</i><span class="tx"><b>${t.flight} · ${destOf(t.code).city}</b><span>${t.missed ? 'Kaçırıldı: yeni uçuş ayarla' : `Kalkış ${depText(t.dep)}${t.checkedIn ? ` · kapı ${t.gate} · biniş ${clockOf(t.dep - BOARD_OPEN)}` : ` · check-in ${t.counter}`}`}</span></span></button>` : '<p class="note">Henüz satın alınmış bir uçuşun yok.</p>'}`, true);
  }

  function tickets() {
    const t = s.ticket;
    if (!t) return screen('Biletler', `<p>Henüz biletin yok.</p><p class="note">Terminaldeki bilet satış gişesinden ya da mavi self servis kiosklardan uçuşunu seçebilirsin.</p>`);
    const d = destOf(t.code);
    if (t.missed) {
      const dep = nextDeparture(d, absMin());
      return screen('Biletler', `<div class="warn-box">${t.flight} uçuşunu kaçırdın.</div><div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
        <dl class="facts"><div><dt>Sonraki uçuş</dt><dd>${dep.flight}</dd></div><div><dt>Kalkış</dt><dd>${depText(dep.abs)}</dd></div><div><dt>Ücret</dt><dd>Ücretsiz</dd></div></dl>
        <button class="btn" data-act="rebook">Ücretsiz yeni uçuş ayarla</button>`);
    }
    screen('Biletler', t.checkedIn ? passHtml(t) : `<div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
      <dl class="facts"><div><dt>Ülke</dt><dd>${d.country}</dd></div><div><dt>Uçuş</dt><dd>${t.flight}</dd></div><div><dt>Kalkış</dt><dd>${depText(t.dep)}</dd></div><div><dt>Check-in</dt><dd>${t.counter}</dd></div><div><dt>Check-in kapanış</dt><dd>${clockOf(t.dep - CHECKIN_CLOSE)}</dd></div><div><dt>Ödenen</dt><dd>${eur(t.price)}</dd></div></dl>
      <p class="note">Check-in yapana kadar bileti bilet satış gişesinde ya da kioskta iade edebilir, değiştirebilirsin.</p>`);
  }

  function wallet() {
    const rows = s.ledger.slice().reverse().map(l => `<div class="led"><span>${esc(l.t)}<small>Gün ${l.day} · ${fmtClock(l.min)}</small></span><span class="a ${l.a >= 0 ? 'pos' : 'neg'}">${l.a >= 0 ? '+' : '−'}${eur(Math.abs(l.a))}</span></div>`).join('');
    const out = s.ledger.filter(l => l.a < 0).reduce((a, l) => a - l.a, 0), inc = s.ledger.filter((l, i) => l.a > 0 && i > 0).reduce((a, l) => a + l.a, 0);
    screen('Cüzdan', `<div class="clockface">${eur(s.money)}<small>Bütçen · tek para birimi euro</small></div>
      <dl class="facts"><div><dt>Toplam gider</dt><dd>${eur(out)}</dd></div><div><dt>İade ve gelir</dt><dd>${eur(inc)}</dd></div></dl>
      <h3 style="font-size:18px">Hesap geçmişi</h3><div>${rows}</div>`);
  }

  // ------------------------------------------------------------ city: map
  let ccat = 0;
  function cityItems() {
    const w = E.world, p = E.player, c = CCATS[ccat]; let list;
    if (c[1]) list = w.pois.filter(c[1]);
    else {
      const ids = new Set(), lms = new Set(), j = s.job && s.job.scene === E.sceneId ? s.job : null;
      const mark = (o, id) => { if (o.type === 'courier') ids.add(id); else if (o.type === 'photo') lms.add(o.lm); else ids.add(o.at); };
      if (j) mark(j, j.step === 'pickup' ? j.from : j.to);
      for (const o of dayJobs()) if (o.state === 'open') mark(o, o.from);
      list = w.pois.filter(o => ids.has(o.id) || (o.t === 'landmark' && lms.has(o.data.lm)));
    }
    return list.map(o => ({ o, d: Math.hypot(o.x - p.x, o.z - p.z) })).sort((a, b) => (b.o.t === 'cafe_px') - (a.o.t === 'cafe_px') || a.d - b.d);       // the one with a kitchen, a waitress and your own table first
  }
  function cityMap() {
    const w = E.world;
    screen('Harita', `<div class="mapbox city"><canvas id="ph-map"></canvas>
        <div class="map-btns"><button data-act="mz" data-f="1.5" aria-label="Yakınlaştır"><i class="ic">${IC.plus}</i></button><button data-act="mz" data-f="0.667" aria-label="Uzaklaştır"><i class="ic">${IC.minus}</i></button><button data-act="mme" aria-label="Konumuma git"><i class="ic">${IC.locate}</i></button></div></div>
      <div class="chips" id="ph-chips">${CCATS.map((c, i) => `<button class="chip" data-act="ccat" data-i="${i}">${c[0]}</button>`).join('')}</div>
      <div id="ph-target"></div><div class="list" id="ph-list"></div>
      <p class="note">Haritayı sürükle; iki parmakla ya da düğmelerle yakınlaştır. Bir işarete ya da listedeki bir yere dokununca hedef olur. Otomatik yürüyüş, hareket ettiğin an iptal olur.</p>
      <p class="note">${esc(w.credit || '')}</p>`);
    cmap = mountCityMap(sh.q('#ph-map'), w, { onPick: m => (m.friend ? pals() : setTarget(m.id)) });
    fillCity();
  }
  function fillCity() {
    const w = E.world, p = E.player, items = cityItems(), c = CCATS[ccat], t = E.target;
    sh.q('#ph-chips').querySelectorAll('.chip').forEach((b, i) => b.classList.toggle('on', i === ccat));
    cmap.setMarkers(items.slice(0, 160).map(({ o }) => ({ id: o.id, x: o.x, z: o.z, col: c[2], glyph: c[3], n: o.n, label: ccat === 0 && o.data?.p ? o.n : '', big: !!o.data?.p })));
    sh.q('#ph-target').innerHTML = t ? `<div class="item mine"><i class="ic pic">${IC.target}</i><span class="tx"><b>${esc(t.n)}</b><span>${Math.round(Math.hypot(t.x - p.x, t.z - p.z))} m${E.customTarget ? '' : ' · görev hedefi'}</span></span>
        <button class="btn mini" data-act="auto">Otomatik yürü</button>${E.customTarget ? `<button class="btn mini ghost" data-act="clear">Kaldır</button>` : ''}</div>
      <a class="maplink" href="${esc(routeUrl(w.origin, p.x, p.z, t.x, t.z))}" target="_blank" rel="noopener"><i class="ic">${IC.link}</i> Gerçek rotayı Google Haritalar'da aç</a>` : '';
    sh.q('#ph-list').innerHTML = items.slice(0, 12).map(({ o, d }) => `<button class="item" data-act="target" data-id="${esc(o.id)}"><i class="ic pic" style="background:${c[2]}">${c[3]}</i><span class="tx"><b>${esc(o.n)}</b><span>${KIND[o.t] || ''} · ${Math.round(d)} m</span></span><i class="ic">${IC.target}</i></button>`).join('')
      || `<p class="note">${ccat === 6 ? 'Bugün açık iş yok ya da hepsi tamamlandı.' : 'Bu türde yer yok.'}</p>`;
  }
  function setTarget(id) {
    const o = E.world.pois.find(x => x.id === id); if (!o) return;
    E.customTarget = o; settings.marker = true; refreshQuest(); changed('settings');
    if (inCity() && cmap) { cmap.center(o.x, o.z); fillCity(); body.scrollTop = 0; } else map();
  }

  // ------------------------------------------------------------ city: hotels, jobs, album, weather
  function hotels() {
    const r = s.room && absMin() < s.room.until ? s.room : null;
    if (inside()) return screen('Oteller', `${r ? `<div class="item mine"><i class="ic pic">${IC.key}</i><span class="tx"><b>Odan: ${esc(r.name)}</b><span>${r.no ? `oda ${esc(r.no)} · ` : ''}çıkış ${fmtClock(r.until % 1440)}</span></span></div>` : '<p>Şu an tutulmuş bir odan yok.</p>'}<p class="note">Otel listesi sokakta görünür: dışarı çıkınca bu uygulamadan bir oteli hedef seçebilirsin.</p>`);
    if (!inCity()) return screen('Oteller', '<p>Oteller, vardığın şehirde listelenir.</p>');
    const w = E.world, p = E.player;
    const all = w.pois.filter(o => o.t === 'hotel').map(o => ({ o, d: Math.hypot(o.x - p.x, o.z - p.z) })).sort((a, b) => a.d - b.d);
    const tier = k => {
      const H = HOTEL[k], list = all.filter(x => (x.o.data.k || 's') === k).slice(0, 3);
      return `<h3 class="ph-h">${H.label}<span>${eur(H.price)} / gece</span></h3><p class="note">${H.text}</p><div class="list">${list.map(x => `<button class="item" data-act="target" data-id="${esc(x.o.id)}"><i class="ic pic" style="background:#14233D">${IC.bed}</i><span class="tx"><b>${esc(x.o.n)}</b><span>${Math.round(x.d)} m</span></span><span class="pr">${eur(H.price)}</span></button>`).join('') || '<p class="note">Bu bölgede yok.</p>'}</div>`;
    };
    screen('Oteller', `${r ? `<div class="item mine"><i class="ic pic">${IC.key}</i><span class="tx"><b>Odan: ${esc(r.name)}</b><span>${r.scene !== E.sceneId ? `${awayText(r.scene, E.world?.city)} · ` : ''}çıkış ${fmtClock(r.until % 1440)} · uyumak, duş ve şarj için otele girip odana git</span></span></div>` : ''}
      ${['h', 's', 'l'].map(tier).join('')}
      <p class="note">Fiyatlar oyun ekonomisidir ve her şehirde aynıdır. Bir otele dokununca haritada hedef olur; kapısından içeri girilir, oda resepsiyonda tutulur.</p>`);
  }
  function jobs() {
    const out = inCity(), j = s.job;
    if (!out && !inside()) return screen('İşler', '<p>Bu bölgede iş teklifi yok.</p><p class="note">İş teklifleri şehirlerde gelir.</p>');
    // inside a building the offers drawn on the street today are shown; new ones are drawn on the street
    const key = (out ? E.sceneId : s.inside.from.scene) + ':' + s.day, list = out ? dayJobs() : (s.jobs && (s.jobs.key === key ? s.jobs.list : s.jobs.old?.[key])) || [];
    const mine = o => j && j.id === o.id && j.day === s.day && j.scene === (out ? E.sceneId : s.inside.from.scene);
    const row = (o, act) => {
      const away = act && out && o.scene && o.scene !== E.sceneId ? `${awayText(o.scene, E.world?.city)} · ` : '';
      const btn = o.state === 'done' ? `<span class="pr">${eur(o.paid ?? o.pay)}<small>ödendi</small></span>` : act ? '<button class="btn mini ghost" data-act="jdrop">Bırak</button>' : `<button class="btn mini" data-act="jtake" data-id="${o.id}"${j || !out ? ' disabled' : ''}>Kabul et</button>`;
      return `<div class="item${act ? ' mine' : ''}"${o.state === 'done' ? ' style="opacity:.62"' : ''}><i class="ic pic">${JOB_ICON[o.type]}</i><span class="tx"><b>${esc(jobTitle(o))}</b><span>${away}${jobInfo(o)}</span><span>Ücret ${eur(o.pay)} · iş bitince ödenir${act && o.step === 'work' ? ' · vardiya sürüyor' : ''}</span></span>${btn}</div>`;
    };
    const old = j && !list.some(mine) ? row(j, true) : '';
    screen('İşler', `<p class="note">Gün ${s.day} teklifleri. Aynı anda tek iş alınır; ücret yalnızca iş tamamlanınca ödenir, aynı iş iki kez ödenmez. Gün değişince yeni teklifler gelir.</p>
      <div class="list">${old}${list.map(o => row(o, mine(o))).join('') || (out ? '<p>Bugün teklif yok.</p>' : '<p>Bugünün teklifleri sokağa çıkınca gelir.</p>')}</div>
      <p class="note">${out ? 'Kurye ve fotoğrafçı işleri sokakta yapılır; kafe, depo ve otel vardiyaları teklifte yazan binanın içinde.' : 'Yeni iş kabul etmek için sokağa çık.'}</p>`);
  }
  // ------------------------------------------------------------ the album: grid, one picture, the full-size view
  let onAlbum = '';                                             // '' elsewhere, 'grid', or the key of the picture shown
  function album() {
    const tour = tourProgress(), total = tour.reduce((a, t) => a + Math.min(2, t.n), 0), n = s.album.length, max = photos.max;
    const cells = photos.list().map(a => { const img = photos.thumb(a.k); return `<button class="shot" data-act="photo" data-k="${esc(a.k)}">${img ? `<img src="${img}" alt="${esc(a.cap || a.n)}">` : `<span class="noimg"><i class="ic">${IC.image}</i></span>`}<span>${esc(a.cap || a.n)}</span></button>`; }).join('');
    screen('Albüm', `<div class="tour"><b>Avrupa turu: ${total}/10 yer${s.tour ? ' · tamamlandı' : ''}</b><div class="tour-row">${tour.map(t => `<span class="${t.n >= 2 ? 'ok' : ''}">${t.name} ${Math.min(2, t.n)}/2</span>`).join('')}</div></div>
      <div class="pk-count${n >= max ? ' full' : ''}"><span>${n}/${max} fotoğraf</span><i><b style="width:${Math.min(100, n / max * 100)}%"></b></i></div>
      ${n >= max ? '<div class="warn-box">Albüm dolu. Yeni fotoğraf çekmek için bir fotoğrafı açıp sil.</div>' : ''}
      ${cells ? `<div class="shots pk-grid">${cells}</div>` : '<p>Albüm boş. Kamerayı aç ve ilk fotoğrafını çek; ünlü bir yerin ilk fotoğrafı 8 € ödül kazandırır.</p>'}
      <div class="row-btns"><button class="btn" data-act="app" data-id="camera">Kamerayı aç</button></div>
      <p class="note">Fotoğraflar yalnızca bu tarayıcıda saklanır; bulut kaydına eklenmez.</p>`);
    onAlbum = 'grid';
  }
  photos.ready.then(() => { if (onAlbum === 'grid' && body.isConnected) album(); });      // the stored pictures may arrive after the page
  const VIEW_ICON = { landmark: IC.landmark, npc: IC.user, food: IC.food, poi: IC.pin };
  function photo(k, edit) {
    const a = photos.get(k); if (!a) return album();
    const img = photos.thumb(k), cap = a.cap || a.n;
    screen('Fotoğraf', `${img ? `<button class="pk-open" data-act="pfull" data-k="${esc(k)}" aria-label="Tam ekran aç"><img class="photo-big" src="${img}" alt="${esc(cap)}"></button>` : '<p class="note">Bu fotoğrafın görseli bu tarayıcıda yok (başka bir cihazda çekilmiş olabilir).</p>'}
      ${edit ? `<div class="pk-cap"><input id="ph-cap" maxlength="90" enterkeyhint="done" aria-label="Açıklama" value="${esc(cap)}"><button class="btn mini" data-act="pcap" data-k="${esc(k)}">Kaydet</button></div>`
      : `<div class="pk-cap"><p>${esc(cap)}</p><button class="btn mini ghost" data-act="pedit" data-k="${esc(k)}">Düzenle</button></div>`}
      ${a.view?.length ? `<div class="list">${a.view.slice(0, 4).map(v => `<div class="item" style="min-height:48px;padding:6px 10px"><i class="ic pic" style="width:32px;height:32px;font-size:14px">${VIEW_ICON[v.k] || IC.pin}</i><span class="tx"><b style="font-size:15px">${esc(v.n)}</b><span>${v.d < 10 ? String(v.d).replace('.', ',') : Math.round(v.d)} m uzakta</span></span></div>`).join('')}</div>` : ''}
      <dl class="facts"><div><dt>Yer</dt><dd>${esc(a.place || a.n)}</dd></div><div><dt>Şehir</dt><dd>${CITY[a.city]?.name || 'İstanbul'}${a.district ? ' · ' + esc(a.district) : ''}</dd></div><div><dt>Tarih</dt><dd>Gün ${a.day} · ${fmtClock(a.min)}</dd></div>${a.cam ? `<div><dt>Kamera</dt><dd>${settingsText(a.cam)}</dd></div>` : ''}</dl>
      <div class="row-btns">${img ? `<button class="btn" data-act="pfull" data-k="${esc(k)}">Tam ekran</button>` : ''}<button class="btn ghost" data-act="app" data-id="album">Albüme dön</button><button class="btn ghost" data-act="pdel" data-k="${esc(k)}">Sil</button></div>`);
    onAlbum = k;
    if (edit) { const i = sh.q('#ph-cap'); i.focus(); i.addEventListener('keydown', e => { if (e.key === 'Enter') saveCap(k); else if (e.key === 'Escape') { e.stopPropagation(); photo(k); } }); }
  }
  function saveCap(k) { const v = sh.q('#ph-cap')?.value.trim(); if (v) { photos.caption(k, v); save(true); } photo(k); }
  /** The full-size picture on an empty screen. A page inside a viewer cannot start a download, so the browser's own long press is the way out. */
  async function fullView(k) {
    const a = photos.get(k), blob = await photos.picture(k); if (!a || !blob) return toast('Bu fotoğrafın görseli bu tarayıcıda yok.', { icon: IC.image, kind: 'bad' });
    const url = URL.createObjectURL(blob), name = fileName(a), file = new File([blob], name, { type: 'image/jpeg' }), share = canShare(file), touch = matchMedia('(pointer: coarse)').matches;
    const v = openSheet({ cls: 'pk-full', bare: true, onClose: () => setTimeout(() => URL.revokeObjectURL(url), 30000),
      html: `<div class="pk-pic"><img src="${url}" alt="${esc(a.cap || a.n)}"></div><footer><p><b>${esc(a.cap || a.n)}</b><span>${touch ? 'Kaydetmek için fotoğrafa uzun bas.' : 'Kaydetmek için fotoğrafa sağ tıkla.'}</span></p>
        ${deviceSaver() ? '<button class="btn" data-act="keep">Cihaza kaydet</button>' : share ? '<button class="btn" data-act="share">Paylaş</button>' : ownPage() ? `<a class="btn" href="${url}" download="${name}">İndir</a>` : ''}<button class="btn ghost" data-act="close">Kapat</button></footer>` });
    const say = t => { const e = v.q('footer p span'); if (e) e.textContent = t; };          // toasts lie under this screen
    v.on('keep', (_, b) => {
      b.disabled = true;
      Promise.resolve().then(() => deviceSaver().save({ filename: name, data: blob })).then(() => say('Fotoğraf cihazına kaydedildi.'), () => say('Kaydedilmedi. Fotoğrafa uzun basarak da kaydedebilirsin.')).finally(() => { b.disabled = false; });
    });
    v.on('share', () => { navigator.share({ files: [file], text: captionOut(a) }).catch(e => { if (e?.name !== 'AbortError') say('Paylaşım açılamadı. Fotoğrafa uzun basarak da kaydedebilirsin.'); }); });
  }
  function weather() {
    if (!inCity() && !inside()) return screen('Hava', '<p>Terminalin içindesin. Hava durumu, vardığın şehirde görünür.</p>');
    const id = E.world.city || s.city, now = weatherNow(), slots = ['Gece', 'Sabah', 'Öğleden sonra', 'Akşam'], ic = k => (k === 'sunny' ? IC.sun : k === 'cloudy' ? IC.cloud : IC.cloudRain);
    const day = d => `<div class="wx-row">${[0, 1, 2, 3].map(i => { const x = weatherAt(id, d, i * 6 + 1); return `<div class="${d === s.day && i === now.slot ? 'on' : ''}"><small>${slots[i]}</small><i class="ic">${ic(x.kind)}</i><b>${x.temp}°</b><span>${WEATHER_TEXT[x.kind]}</span></div>`; }).join('')}</div>`;
    screen('Hava', `<div class="clockface"><i class="ic">${ic(now.kind)}</i> ${now.temp}°<small>${CITY[id]?.name || ''} · ${WEATHER_TEXT[now.kind]}</small></div>
      <h3 class="ph-h">Bugün</h3>${day(s.day)}<h3 class="ph-h">Yarın</h3>${day(s.day + 1)}
      <p class="note">Oyunun kendi hava durumudur; gerçek hava verisi değildir.${now.kind === 'rain' ? ' Yağmurda kaldırımlar ıslanır.' : ''}</p>`);
  }

  function flight() {
    const f = flightInfo(); if (!f) return screen('Uçuş', '<p>Şu an bir uçuşta değilsin.</p>');
    const h = Math.floor(f.left / 60), m = Math.round(f.left % 60);
    screen('Uçuş', `<div class="route">İstanbul SAW <i>→</i> ${f.city} ${f.code}</div>
      <div class="fprog"><i style="width:${(f.progress * 100).toFixed(1)}%"></i></div>
      <dl class="facts"><div><dt>Uçuş</dt><dd>${f.flight}</dd></div><div><dt>Koltuk</dt><dd>${f.seat}</dd></div><div><dt>Durum</dt><dd>${f.phase}</dd></div>
        <div><dt>İrtifa</dt><dd>${f.altitude ? f.altitude.toLocaleString('tr') + ' m' : 'yerde'}</dd></div><div><dt>Hız</dt><dd>${f.speed} km/sa</dd></div><div><dt>Kalan süre</dt><dd>${f.stage === 'landed' ? 'indi' : `${h ? h + ' sa ' : ''}${m} dk`}</dd></div>
        <div><dt>Varış (yerel saat)</dt><dd>${f.arrive}</dd></div></dl>
      <p class="note">Telefon açıkken uçuş bekler; kapatınca devam eder. Varış saati ${f.city} yerel saatidir (Türkiye'den bir saat geri).</p>`);
  }

  let cat = -1;
  function map() {
    if (inCity()) return cmap && body.contains(sh.q('#ph-map')) ? fillCity() : cityMap();
    const w = E.world; if (!w) return screen('Harita', '<p>Harita yok.</p>');
    if (E.rig) return screen('Harita', '<p>Koltuğunda oturuyorsun. Uçuşun nerede olduğunu görmek için ana ekrandaki <b>Uçuş</b> uygulamasını aç.</p>');
    const p = E.player;
    if (cat >= 0 && !w.pois.some(o => CATS[cat][1].includes(o.t))) cat = -1;
    const pois = w.pois.filter(o => E.handlers[o.t] && catOf(o.t)).map(o => ({ o, c: catOf(o.t), d: Math.hypot(o.x - p.x, o.z - p.z), ok: reachable(o.x, o.z) }));
    const shown = pois.filter(x => cat < 0 || CATS[cat] === x.c).sort((a, b) => (b.ok - a.ok) || a.d - b.d);
    screen('Harita', `<div class="mapbox"><canvas id="ph-map"></canvas></div>
      <div class="chips"><button class="chip${cat < 0 ? ' on' : ''}" data-act="cat" data-i="-1">Tümü</button>${CATS.map((c, i) => (pois.some(x => x.c === c) ? `<button class="chip${cat === i ? ' on' : ''}" data-act="cat" data-i="${i}">${c[0]}</button>` : '')).join('')}</div>
      ${E.target ? `<div class="item mine"><i class="ic pic">${IC.target}</i><span class="tx"><b>Hedef: ${esc(E.target.n)}</b><span>${Math.round(Math.hypot(E.target.x - p.x, E.target.z - p.z))} m</span></span>
        <button class="btn mini" data-act="auto">Otomatik yürü</button>${E.customTarget ? `<button class="btn mini ghost" data-act="clear">Kaldır</button>` : ''}</div>` : ''}
      <div class="list">${shown.map(x => `<button class="item" data-act="target" data-id="${esc(x.o.id)}"${x.ok ? '' : ' disabled'}><i class="ic pic" style="background:${x.c[2]}">${x.c[3]}</i><span class="tx"><b>${esc(x.o.n)}</b><span>${x.ok ? Math.round(x.d) + ' m' : s.inside ? 'başka bölümde' : 'kontrol noktasının öbür tarafında'}</span></span><i class="ic">${IC.target}</i></button>`).join('')}</div>
      <p class="note">Bir yeri hedef seçince görev işareti oraya döner. Otomatik yürüyüş, joystick ya da tuşla hareket ettiğin an iptal olur.</p>`);
    drawMap(sh.q('#ph-map'), w, shown.map(x => x));
  }
  function drawMap(cv, w, list) {
    const n = w.nav, k = Math.max(1, Math.min(3, Math.floor(1100 / n.w)));
    cv.width = n.w * k; cv.height = n.h * k;
    const g = cv.getContext('2d');
    if (!w._mapImg) {
      const c = document.createElement('canvas'); c.width = n.w; c.height = n.h; const cg = c.getContext('2d'), im = cg.createImageData(n.w, n.h);
      for (let i = 0; i < n.data.length; i++) { const v = n.data[i] === 0; im.data[i * 4] = v ? 244 : 148; im.data[i * 4 + 1] = v ? 246 : 160; im.data[i * 4 + 2] = v ? 248 : 174; im.data[i * 4 + 3] = 255; }
      cg.putImageData(im, 0, 0); w._mapImg = c;
    }
    g.imageSmoothingEnabled = false; g.drawImage(w._mapImg, 0, 0, cv.width, cv.height);
    const X = x => (x - n.ox) / n.cell * k, Z = z => (z - n.oz) / n.cell * k, r = Math.max(7, cv.width / 90);
    for (const { o, c, ok } of list) { g.globalAlpha = ok ? 1 : 0.35; g.fillStyle = c[2]; g.beginPath(); g.arc(X(o.x), Z(o.z), r, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = r * 0.3; g.stroke(); }
    g.globalAlpha = 1;
    if (E.target) { g.strokeStyle = '#FFC629'; g.lineWidth = r * 0.55; g.beginPath(); g.arc(X(E.target.x), Z(E.target.z), r * 1.9, 0, 7); g.stroke(); }
    const p = E.player; g.save(); g.translate(X(p.x), Z(p.z)); g.rotate(-p.yaw);         // yaw 0 looks south (down on the map)
    g.fillStyle = '#FFC629'; g.strokeStyle = '#131C33'; g.lineWidth = r * 0.3; g.beginPath(); g.moveTo(0, r * 2.1); g.lineTo(r * 1.2, -r * 1.2); g.lineTo(0, -r * 0.5); g.lineTo(-r * 1.2, -r * 1.2); g.closePath(); g.fill(); g.stroke(); g.restore();
  }

  function notifs() {
    const rows = s.notifs.map(n => `<div class="item"><i class="ic pic">${n.icon || IC.bell}</i><span class="tx"><b style="font-size:14.5px;font-weight:600">${esc(n.text)}</b><span>Gün ${n.day} · ${fmtClock(n.min)}</span></span></div>`).join('');
    s.notifs.forEach(n => { n.read = 1; }); changed('notif');
    screen('Bildirimler', rows ? `<div class="list">${rows}</div>` : '<p>Bildirim yok.</p>');
  }
  const flights = () => screen('Uçuşlar', `${boardHtml()}<p class="note">Giden uçuşlar: İstanbul Sabiha Gökçen. Fiyatlar oyunun ekonomisine aittir.</p>`);

  // [px:uclu] the friends (js/ui/friends.js) are loaded only when somebody opens them
  const pals = async () => { try { const m = await import('./friends.js'); if (!sh.el.isConnected) return; sh.close(); m.openFriends({ onHome: () => openPhone('home', hooks) }); } catch (e) { console.warn('arkadaşlar:', e); toast('Arkadaşlar açılamadı. Bağlantını denetleyip yeniden dene.', { icon: IC.warn, kind: 'bad' }); } };
  const APPS = { tickets, wallet, map, notifs, flights, flight, hotels, jobs, album, weather, pals, camera: () => { sh.close(); openCamera(); }, settings: () => { sh.close(); hooks.settings?.(); } };
  sh.on('home', home);
  sh.on('app', d => APPS[d.id]?.());
  sh.on('cat', d => { cat = +d.i; map(); });
  sh.on('rebook', (_, b) => { b.disabled = true; if (rebook()) { sfx('ok'); toast('Yeni uçuşun ayarlandı.', { kind: 'good', icon: IC.ticket }); } tickets(); });
  sh.on('target', d => setTarget(d.id));
  sh.on('ccat', d => { ccat = +d.i; fillCity(); });
  sh.on('mz', d => cmap?.zoom(+d.f));
  sh.on('mme', () => cmap?.center(E.player.x, E.player.z));
  sh.on('jtake', (d, b) => { b.disabled = true; if (takeJob(d.id)) toast('İş alındı. Görev işareti seni yönlendirir.', { icon: IC.briefcase, kind: 'good' }); jobs(); });
  sh.on('jdrop', (d, b) => { b.disabled = true; dropJob(); jobs(); });
  sh.on('photo', d => photo(d.k));
  sh.on('pedit', d => photo(d.k, true));
  sh.on('pcap', d => saveCap(d.k));
  sh.on('pfull', d => fullView(d.k));
  sh.on('pdel', async d => {
    const a = photos.get(d.k); if (!a) return album();
    if (await ask({ title: 'Fotoğraf silinsin mi?', icon: IC.trash, danger: true, yes: 'Sil', text: `<b>${esc(a.cap || a.n)}</b><br>Silinen fotoğraf geri getirilemez.` })) { photos.remove(d.k); save(true); album(); }
  });
  sh.on('clear', () => { E.customTarget = null; cancelAuto('manual'); refreshQuest(); map(); });
  sh.on('auto', () => { const t = E.target; sh.close(); if (!t || !autoWalkTo(t)) toast('Oraya yürünecek yol bulunamadı.', { kind: 'bad', icon: IC.warn }); else toast('Otomatik yürüyüş başladı. Durdurmak için hareket et.', { icon: IC.walk }); });
  (APPS[start] || home)();
  if (start === 'home') home();
  if (start === 'album' && hooks.photo) photo(hooks.photo);
  const close0 = sh.close; sh.close = () => { cmap?.destroy(); cmap = null; close0(); };
  return sh;
}
