// Airport flows: buying, changing and refunding a ticket, the departures board, check-in (dialogue, scale, bag
// choice, seat map, boarding pass), passport control, security and the gate. All texts are Turkish.
import { openSheet, tell } from '../ui/sheets.js';
import { G, pay, earn, absMin, notify, changed, save, passTime, bagRemove } from '../game/state.js';
import { DESTS, destOf, nextDeparture, boardRows, AIRLINE, BAG, CHECKIN_CLOSE, BOARD_OPEN, GATE_CLOSE } from '../data/flights.js';
import { E, findPoi, place, rescan } from '../game/engine.js';
import { eur, fmtClock, fmtDur, esc, hash, rng } from '../core/util.js';
import { toast, setTask, fadeThrough } from '../ui/hud.js';
import { sfx } from '../core/audio.js';
import { IC } from '../ui/icons.js';
import { GROUP_SEATS } from '../game/group_rules.js';

export const ROWS = 26, LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const SEAT_KIND = { A: 'cam kenarı', F: 'cam kenarı', B: 'orta', E: 'orta', C: 'koridor', D: 'koridor' };

/** Friends who fly together (js/game/group_trip.js). null on a journey of one's own: then everything here is as it always was. */
const grp = t => (t?.group ? E.hooks.group || null : null);

// ---------------------------------------------------------------- helpers
export const clockOf = abs => fmtClock(((abs % 1440) + 1440) % 1440);
/** "13:30" today, "13:30 (Gün 2)" on another day */
export function depText(abs) { const day = Math.floor(abs / 1440) + 1; return clockOf(abs) + (day !== G.s.day ? ` (Gün ${day})` : ''); }
/** "E 25–28": the island letter and its counter numbers, read from the terminal that is loaded. */
export function counterText(dest) {
  const poi = E.world?.pois.find(p => p.t === 'checkin' && p.data?.island === dest.island), n = poi?.data?.numbers;
  return n?.length ? `${dest.island} ${n[0]}–${n[n.length - 1]}` : dest.island;
}
const greeting = () => (G.s.min < 12 * 60 ? 'Günaydın' : G.s.min < 18 * 60 ? 'İyi günler' : 'İyi akşamlar');
const facts = rows => `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
const receipt = rows => `<div class="receipt">${rows.map(([k, v]) => `<div><span>${k}</span><span>${v}</span></div>`).join('')}</div>`;
const signed = v => (v > 0 ? '+' : '') + eur(v);

// ---------------------------------------------------------------- ticket rules (no UI)
function makeTicket(dest, dep) {
  const g = G.s.group, group = g && !g.home && g.flight === dep.flight && g.dep === dep.abs;      // the friends' flight, bought again
  return { ...(group ? { group: true } : {}), code: dest.code, flight: dep.flight, dep: dep.abs, price: dest.price, island: dest.island, counter: counterText(dest), gate: dest.gate, checkedIn: false, seat: null, bagMode: null, missed: false, told: {} };
}
/** Buy a ticket. Refuses when a ticket is already held, so a repeated call can never charge twice. */
export function buyTicket(code) {
  const s = G.s, d = destOf(code);
  if (!d || s.ticket) return false;
  const dep = nextDeparture(d, absMin());
  if (!pay(d.price, `Uçak bileti: İstanbul → ${d.city}`)) return false;
  s.ticket = makeTicket(d, dep);
  notify(`Biletin hazır: ${dep.flight}, ${d.city}. Kalkış ${depText(dep.abs)}. Check-in: ${s.ticket.counter}.`, IC.ticket);
  afterTicketChange(); return true;
}
/** Swap the ticket for another city before check-in: the old price comes back, the new one is charged. */
export function changeTicket(code) {
  const s = G.s, t = s.ticket, d = destOf(code);
  if (!t || !d || t.checkedIn || t.code === code) return false;
  if (s.money + t.price < d.price) return false;
  const old = destOf(t.code), dep = nextDeparture(d, absMin());
  earn(t.price, `Bilet iadesi: İstanbul → ${old.city}`);
  pay(d.price, `Uçak bileti: İstanbul → ${d.city}`);
  s.ticket = makeTicket(d, dep);
  notify(`Biletin değişti: ${dep.flight}, ${d.city}. Kalkış ${depText(dep.abs)}. Check-in: ${s.ticket.counter}.`, IC.ticket);
  afterTicketChange(); return true;
}
export function refundTicket() {
  const s = G.s, t = s.ticket;
  if (!t || t.checkedIn) return false;
  earn(t.price, `Bilet iadesi: İstanbul → ${destOf(t.code).city}`);
  s.ticket = null; notify('Biletin iade edildi. Tutar bütçene geri eklendi.', IC.undo);
  afterTicketChange(); return true;
}
/** After a missed flight: move to the next departure to the same city, free of charge. Check-in and seat are kept. */
export function rebook() {
  const s = G.s, t = s.ticket; if (!t || !t.missed) return false;
  const d = destOf(t.code), dep = nextDeparture(d, absMin());
  t.dep = dep.abs; t.flight = dep.flight; t.missed = false; t.told = {};
  notify(`Yeni uçuşun: ${dep.flight}, ${d.city}. Kalkış ${depText(dep.abs)}.${t.checkedIn ? ` Biniş kartın güncellendi: kapı ${t.gate}, koltuk ${t.seat}.` : ` Check-in: ${t.counter}.`}`, IC.ticket);
  afterTicketChange(); return true;
}
function afterTicketChange() { changed('ticket'); refreshQuest(); syncDisplays(true); save(true); rescan(); }

// ---------------------------------------------------------------- quest and marker
export function refreshQuest() {
  if (E.hooks.quest?.()) return;            // outside the terminal another flow owns the task line (see flows/city.js)
  const s = G.s, t = s.ticket; let text, target = null, sub = '', q;
  const land = s.zone === 'landside';
  if (!t) { q = 'pick_flight'; text = 'Uçuşunu seç'; sub = 'Bilet satış ya da kiosk'; target = findPoi(['ticket_desk', 'kiosk']); }
  else if (t.missed) { q = 'rebook'; text = 'Yeni uçuş ayarla'; sub = 'Telefon > Biletler'; target = land ? findPoi(['ticket_desk', 'kiosk']) : null; }
  else if (!t.checkedIn) { q = 'find_checkin'; text = `Check-in kontuarını bul: ${t.counter}`; sub = `Kalkış ${depText(t.dep)}`; target = findPoi(['checkin'], p => p.data?.island === t.island); }
  else if (land) { q = 'passport'; text = 'Pasaport kontrolüne git'; sub = `Kapı ${t.gate}`; target = findPoi(['passport_out']); }
  else if (s.zone === 'after_passport') { q = 'security'; text = 'Güvenlik kontrolünden geç'; sub = `Kapı ${t.gate}`; target = findPoi(['security']); }
  else { q = 'gate'; text = `Kapı ${t.gate}: biniş ${clockOf(t.dep - BOARD_OPEN)}`; sub = `Kalkış ${depText(t.dep)}`; target = findPoi(['gate'], p => p.data?.gate === t.gate); }
  s.quest = q;
  if (E.customTarget && Math.hypot(E.customTarget.x - E.player.x, E.customTarget.z - E.player.z) < 2) E.customTarget = null;
  E.target = E.customTarget || target;
  setTask(E.customTarget ? `Hedef: ${E.customTarget.n}` : text, sub);
}

// ---------------------------------------------------------------- the terminal's screens and the flight clock
let lastSync = '';
export function syncDisplays(force) {
  const w = E.world; if (!w || !w.setBoard) return;
  const now = absMin(), rows = boardRows(now, counterText);
  const key = JSON.stringify(rows.map(r => [r.abs, r.status]));
  if (!force && key === lastSync) return; lastSync = key;
  try {
    w.setBoard(rows);
    for (const d of DESTS) {
      const dep = nextDeparture(d, now - 5, 0), up = d.city.toLocaleUpperCase('tr');
      w.setCounter?.(d.island, `${dep.flight}  ${up}  ${clockOf(dep.abs)}`, { flight: dep.flight, dest: up, time: clockOf(dep.abs) });
      const left = dep.abs - now;
      w.setGate?.(d.gate, `${dep.flight}  ${up}  ${clockOf(dep.abs)}${left <= BOARD_OPEN ? '  BİNİŞ' : ''}`, { flight: dep.flight, dest: up, time: clockOf(dep.abs), boarding: left <= BOARD_OPEN });
    }
  } catch (e) { console.warn('ekranlar güncellenemedi', e); }
}
/** Runs once per game minute: notifications, missed flights, screens. */
export function flightMinute() {
  const s = G.s, t = s.ticket, now = absMin();
  if (t && !t.missed && !t.boarded) {                       // once on board the flight cannot be missed (flows/flight.js)
    const left = t.dep - now, d = destOf(t.code);
    const once = (k, cond, text, sound = 'notify') => { if (cond && !t.told[k]) { t.told[k] = 1; notify(text, IC.depart); toast(text, { icon: IC.depart, ms: 5200 }); sfx(sound); } };
    if (t.group && (left <= GATE_CLOSE || (!t.checkedIn && left <= CHECKIN_CLOSE))) { /* friends wait for each other: nothing is missed */ }
    else if (!t.checkedIn && left <= CHECKIN_CLOSE) {
      t.missed = true; const m = `Check-in kapandı: ${t.flight} uçuşuna yetişemedin. Telefonundan ya da bilet satıştan ücretsiz yeni uçuş ayarlayabilirsin.`;
      notify(m, IC.warn); toast(m, { icon: IC.warn, kind: 'bad', ms: 7000 }); sfx('alert');
    } else if (left <= GATE_CLOSE) {
      t.missed = true; const m = `Kapı kapandı: ${t.flight} uçuşunu kaçırdın. Telefonundan ücretsiz yeni uçuş ayarlayabilirsin.`;
      notify(m, IC.warn); toast(m, { icon: IC.warn, kind: 'bad', ms: 7000 }); sfx('alert');
    } else {
      once('h1', left <= 60 && left > BOARD_OPEN, t.group ? `${d.city} uçağı ${clockOf(t.dep)}'de. Acele etmeyin: uçak hepinizi bekler.` : t.checkedIn ? `${d.city} uçuşuna 1 saat kaldı. Kapı ${t.gate}.` : `${d.city} uçuşuna 1 saat kaldı. Check-in ${clockOf(t.dep - CHECKIN_CLOSE)}'de kapanır: ${t.counter}.`);
      once('board', t.checkedIn && left <= BOARD_OPEN && left > 20, `Biniş başladı: ${t.flight}, ${d.city}. Kapı ${t.gate}.${t.group ? ' Uçak hepinizi bekler.' : ''}`, 'ding');
      once('last', !t.group && t.checkedIn && left <= 20, `Son çağrı: ${t.flight}, ${d.city}. Kapı ${t.gate} ${clockOf(t.dep - GATE_CLOSE)}'de kapanır.`, 'ding');
    }
    if (t.missed) { changed('ticket'); rescan(); save(true); }
  }
  refreshQuest(); syncDisplays(false);
}

// ---------------------------------------------------------------- ticket desk and kiosk
export function openTickets(mode = 'desk') {
  const sh = openSheet({ title: mode === 'kiosk' ? 'Self Servis Bilet' : 'Bilet Satış', sub: `${AIRLINE.name} · Ticket Sales`, icon: IC.ticket });
  const agent = text => (mode === 'desk' ? `<div class="talk"><div class="say them"><small>Görevli</small>${text}</div></div>` : '');
  const note = '<p class="note">Fiyatlar oyunun ekonomisine aittir; gerçek havayolu fiyatı değildir. Her bilette 8 kg kabin ve 20 kg teslim bagajı hakkı vardır.</p>';

  function list(kind) {
    const now = absMin(), t = G.s.ticket;
    const rows = DESTS.map(d => {
      const dep = nextDeparture(d, now), cur = t && t.code === d.code, diff = t ? d.price - t.price : 0;
      return `<button class="item dest${cur ? ' mine' : ''}" data-act="pick" data-code="${d.code}"${cur && kind === 'change' ? ' disabled' : ''}>
        <span class="tx"><b>${d.city}<em>${d.code}</em></b><span>${d.country} · ${dep.flight} · Kalkış ${depText(dep.abs)} · ${fmtDur(d.dur)}</span></span>
        <span class="pr">${eur(d.price)}${kind === 'change' ? `<small>${cur ? 'şimdiki bilet' : diff === 0 ? 'fark yok' : signed(diff) + ' fark'}</small>` : ''}</span></button>`;
    }).join('');
    sh.set(`${agent(kind === 'change' ? 'Elbette. Hangi şehre değiştirmek istersiniz?' : `${greeting()}, hoş geldiniz. Bugün nereye uçmak istersiniz?`)}
      <div class="list">${rows}</div>
      <div class="receipt"><div><span>Mevcut bakiye</span><span>${eur(G.s.money)}</span></div></div>${note}
      ${kind === 'change' ? '<div class="row-btns"><button class="btn ghost" data-act="home">Vazgeç</button></div>' : ''}`);
    sh.on('pick', d => confirm(d.code, kind));
  }

  function confirm(code, kind) {
    const d = destOf(code), dep = nextDeparture(d, absMin()), s = G.s, t = s.ticket;
    const after = kind === 'change' ? s.money + t.price - d.price : s.money - d.price, ok = after >= 0;
    const money = kind === 'change'
      ? [[`Eski bilet iadesi (${destOf(t.code).city})`, '+' + eur(t.price)], [`Yeni bilet (${d.city})`, '−' + eur(d.price)], ['Mevcut bakiye', eur(s.money)], ['Değişim sonrası bakiye', eur(after)]]
      : [['Uçak bileti', eur(d.price)], ['Mevcut bakiye', eur(s.money)], ['Satın alma sonrası bakiye', eur(after)]];
    sh.set(`<div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
      ${facts([['Ülke', d.country], ['Uçuş', dep.flight], ['Kalkış', depText(dep.abs)], ['Uçuş süresi', fmtDur(d.dur)], ['Bagaj hakkı', `${BAG.cabinKg} kg kabin + ${BAG.holdKg} kg teslim`], ['Check-in', counterText(d)]])}
      ${receipt(money)}
      ${ok ? '' : '<div class="warn-box">Bakiyen bu bilete yetmiyor.</div>'}
      <div class="row-btns"><button class="btn" data-act="buy"${ok ? '' : ' disabled'}>${kind === 'change' ? 'Değişimi onayla' : 'Bileti satın al'}</button><button class="btn ghost" data-act="back">Vazgeç</button></div>${note}`);
    sh.on('back', () => list(kind));
    sh.on('buy', (_, btn) => {
      btn.disabled = true;                                    // second tap does nothing
      const done = kind === 'change' ? changeTicket(code) : buyTicket(code);
      if (!done) { toast('İşlem tamamlanamadı.', { kind: 'bad', icon: IC.warn }); home(); return; }
      sfx('pay'); bought();
    });
  }

  function bought() {
    const t = G.s.ticket, d = destOf(t.code);
    sh.set(`${agent(`Biletiniz hazır. Check-in için ${t.counter} numaralı kontuarlara gidebilirsiniz. İyi yolculuklar.`)}
      <div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
      ${facts([['Uçuş', t.flight], ['Kalkış', depText(t.dep)], ['Check-in kontuarı', t.counter], ['Check-in kapanış', clockOf(t.dep - CHECKIN_CLOSE)], ['Ödenen', eur(t.price)], ['Kalan bütçe', eur(G.s.money)]])}
      <p class="note">Bilet telefonuna (Biletler) ve çantana kaydedildi. Check-in yapana kadar bileti buradan iade edebilir ya da değiştirebilirsin.</p>
      <div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>`);
  }

  function mine() {
    const t = G.s.ticket, d = destOf(t.code);
    const locked = t.checkedIn;
    sh.set(`${agent(locked ? 'Check-in yapılmış bilette iade ve değişim yapamıyoruz. İyi yolculuklar.' : 'Biletiniz burada. İade ya da değişim yapabilirim.')}
      <div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
      ${facts([['Uçuş', t.flight], ['Kalkış', depText(t.dep)], ['Check-in kontuarı', t.counter], ['Ödenen', eur(t.price)], ['Durum', locked ? `Check-in yapıldı · koltuk ${t.seat}` : 'Check-in bekliyor']])}
      ${t.group && !locked ? '<p class="note">Bu, arkadaşlarınla ortak uçuşun. Değiştirir ya da iade edersen aynı uçağa binemezsiniz.</p>' : ''}
      ${locked ? '' : `<div class="row-btns"><button class="btn" data-act="change">Bileti değiştir</button><button class="btn dark" data-act="refund">Bileti iade et</button></div>`}
      <div class="row-btns"><button class="btn ghost" data-act="close">Kapat</button></div>`);
    sh.on('change', () => list('change'));
    sh.on('refund', () => {
      const s = G.s, t = s.ticket;
      sh.set(`<div class="route">Bilet iadesi</div>
        ${receipt([[`İade tutarı (${destOf(t.code).city})`, '+' + eur(t.price)], ['Mevcut bakiye', eur(s.money)], ['İade sonrası bakiye', eur(s.money + t.price)]])}
        <div class="row-btns"><button class="btn" data-act="doRefund">İadeyi onayla</button><button class="btn ghost" data-act="home">Vazgeç</button></div>`);
      sh.on('doRefund', (_, btn) => { btn.disabled = true; if (refundTicket()) { sfx('coin'); toast('Bilet iade edildi.', { kind: 'good', icon: IC.undo }); } home(); });
    });
  }

  function missed() {
    const t = G.s.ticket, d = destOf(t.code), dep = nextDeparture(d, absMin());
    sh.set(`${agent(`${t.flight} uçuşunu kaçırmışsınız. Sizi ücretsiz olarak bir sonraki ${d.city} uçuşuna alabilirim.`)}
      <div class="route">İstanbul SAW <i>→</i> ${d.city} ${d.code}</div>
      ${facts([['Yeni uçuş', dep.flight], ['Kalkış', depText(dep.abs)], ['Ücret', 'Ücretsiz'], ['Check-in', t.checkedIn ? `Geçerli · koltuk ${t.seat}` : t.counter]])}
      <div class="row-btns"><button class="btn" data-act="rebook">Yeni uçuşu onayla</button><button class="btn ghost" data-act="close">Sonra</button></div>`);
    sh.on('rebook', (_, btn) => { btn.disabled = true; if (rebook()) { sfx('ok'); toast('Yeni uçuşun ayarlandı.', { kind: 'good', icon: IC.ticket }); } home(); });
  }

  function home() { const t = G.s.ticket; if (!t) list('buy'); else if (t.missed) missed(); else mine(); }
  sh.on('home', home);
  home();
  return sh;
}

// ---------------------------------------------------------------- departures board
export function boardHtml() {
  const now = absMin(), t = G.s.ticket;
  const rows = boardRows(now, counterText, 10).map(r => `<tr class="${t && t.dep === r.abs && t.code === r.code ? 'mine' : ''}"><td>${r.time}</td><td class="c">${r.dest}</td><td>${r.flight}</td><td>${r.counter}</td><td>${r.gate}</td><td class="s${/SON|KAPI/.test(r.status) ? ' hot' : ''}">${r.status}</td></tr>`).join('');
  return `<div class="board"><table><thead><tr><th>Saat</th><th>Varış</th><th>Uçuş</th><th>Kontuar</th><th>Kapı</th><th>Durum</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
export function openBoard() {
  const t = G.s.ticket;
  openSheet({ title: 'Giden Uçuşlar', sub: `Departures · ${fmtClock(G.s.min)}`, icon: IC.board, html: `${boardHtml()}
    <div class="list">${DESTS.map(d => `<div class="item dest"><span class="tx"><b>${d.city}<em>${d.code}</em></b><span>${d.country} · ${fmtDur(d.dur)}</span></span><span class="pr">${eur(d.price)}</span></div>`).join('')}</div>
    <p class="note">${t ? `Senin uçuşun: ${t.flight}, kalkış ${depText(t.dep)}, kapı ${t.gate}.` : 'Bilet almak için bilet satış gişesine ya da mavi kiosklara git.'} Fiyatlar oyunun ekonomisine aittir.</p>
    <div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>` });
}

// ---------------------------------------------------------------- check-in
/** Seats already taken on a flight: the same list every time for the same flight. */
export function occupiedSeats(t) {
  const r = rng(hash(t.flight + ':' + t.dep)), out = new Set();
  for (let row = 1; row <= ROWS; row++) for (const L of LETTERS) if (r() < 0.44) out.add(row + L);
  if (t.group) for (const s of GROUP_SEATS) out.delete(s);
  return out;
}
export function passHtml(t = G.s.ticket) {
  const d = destOf(t.code);
  return `<div class="pass"><div class="pass-top">Biniş Kartı<span lang="en">Boarding Pass</span></div><div class="pass-body">
    <div class="pass-route"><div><b>SAW</b><span>İstanbul</span></div><i class="ic">${IC.plane}</i><div><b>${d.code}</b><span>${d.city}</span></div></div>
    ${facts([['Yolcu', G.s.name], ['Havayolu', AIRLINE.name], ['Uçuş', t.flight], ['Tarih', `Gün ${Math.floor(t.dep / 1440) + 1}`], ['Kalkış', clockOf(t.dep)]])}
    <div class="pass-cut"></div>
    <dl class="facts big">${[['Kapı', t.gate], ['Biniş', clockOf(t.dep - BOARD_OPEN)], ['Koltuk', t.seat], ['Bagaj', t.bagMode === 'hold' ? '1 teslim' : 'Kabin']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <div class="bars" aria-hidden="true"></div>
    <p class="note">Oyun içi biniş kartıdır; gerçek bir seyahat belgesi değildir.</p></div></div>`;
}
export function completeCheckin(bagMode, seat) {
  const s = G.s, t = s.ticket;
  if (!t || t.checkedIn || t.missed) return false;
  if (bagMode === 'cabin' && !pay(BAG.cabinOverFee, 'Kabin bagajı fazla ağırlık ücreti')) return false;
  t.checkedIn = true; t.seat = seat; t.bagMode = bagMode;
  if (bagMode === 'hold') bagRemove('valiz');
  notify(`Check-in tamam: ${t.flight}, koltuk ${seat}, kapı ${t.gate}. Biniş ${clockOf(t.dep - BOARD_OPEN)}.`, IC.ok);
  afterTicketChange(); return true;
}

export function openCheckin(poi) {
  const s = G.s, t = s.ticket, island = poi.data?.island;
  const agentSays = text => tell({ title: `Check-in ${island || ''}`, icon: IC.trolley, text: `<span class="say them" style="display:block;max-width:none"><small>Görevli</small>${text}</span>` });
  if (!t) return agentSays(`${greeting()}. Sistemde biletiniz görünmüyor. Önce bilet satış gişesinden ya da kiosktan uçuşunuzu seçin.`);
  const d = destOf(t.code);
  if (t.missed) return agentSays(`${t.flight} uçuşunun check-in işlemi kapandı. Bilet satış gişesi ya da telefonunuzdan ücretsiz yeni uçuş ayarlayabilirsiniz.`);
  if (t.checkedIn) { openSheet({ title: 'Check-in tamam', icon: IC.ok, html: `<div class="talk"><div class="say them"><small>Görevli</small>İşleminiz tamamlanmış. Pasaport kontrolüne geçebilirsiniz.</div></div>${passHtml(t)}<div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>` }); return; }
  if (island && island !== t.island) return agentSays(`Burası ${island} adası. ${d.city} uçuşunun check-in işlemi ${t.counter} numaralı kontuarlarda yapılıyor.`);

  const sh = openSheet({ title: `Check-in ${t.counter}`, sub: `${t.flight} · ${d.city} · kalkış ${depText(t.dep)}`, icon: IC.trolley });
  const log = [];
  const draw = extra => { sh.set(`<div class="talk">${log.join('')}</div>${extra || ''}`); sh.body.scrollTop = sh.body.scrollHeight; };
  const them = text => log.push(`<div class="say them"><small>Görevli</small>${text}</div>`);
  const me = text => log.push(`<div class="say me"><small>Sen</small>${text}</div>`);
  const choose = opts => new Promise(res => {
    draw(`<div class="choices">${opts.map((o, i) => `<button class="btn${o.ghost ? ' ghost' : ''}" data-act="c" data-i="${i}"${o.off ? ' disabled' : ''}>${o.t}</button>`).join('')}</div>${opts.extra || ''}`);
    sh.on('c', dd => res(+dd.i));
  });
  const kg = v => v.toFixed(1).replace('.', ',') + ' kg';

  (async () => {
    them(`${greeting()}, hangi şehre uçuyorsunuz?`);
    if (await choose([{ t: `${d.dat} gidiyorum.` }, { t: 'Sadece bakıyordum.', ghost: true }]) === 1) { sh.close(); return; }
    me(`${d.dat} gidiyorum.`);
    them(`${d.city}, ${t.flight} sefer sayılı uçuş, kalkış ${clockOf(t.dep)}. Teslim edeceğiniz bagajınız var mı?`);
    let want = (await choose([{ t: 'Evet, valizimi teslim edeceğim.' }, { t: 'Valizimi kabine almak istiyorum.' }])) === 0 ? 'hold' : 'cabin';
    me(want === 'hold' ? 'Evet, valizimi teslim edeceğim.' : 'Valizimi kabine almak istiyorum.');
    them(want === 'hold' ? 'Lütfen valizinizi tartıya koyun.' : 'Kabin bagajını da tartmamız gerekiyor. Lütfen valizinizi tartıya koyun.');
    // the scale
    await new Promise(res => {
      draw(`<div class="scale"><b id="sc">0,0 kg</b><span>Bagaj tartısı<br>hak: ${BAG.holdKg} kg teslim · ${BAG.cabinKg} kg kabin</span></div><div class="choices"><button class="btn" data-act="put">Valizi tartıya koy</button></div>`);
      sh.on('put', (_, btn) => {
        btn.disabled = true; sfx('door');
        const el = sh.q('#sc'), t0 = performance.now();
        const tick = now => {
          const k = Math.min(1, (now - t0) / 1100), v = BAG.suitcaseKg * (1 - Math.pow(1 - k, 3)) + (k < 1 ? Math.sin(now / 40) * 0.25 * (1 - k) : 0);
          if (el.isConnected) el.textContent = kg(Math.max(0, v));
          if (k < 1 && el.isConnected) requestAnimationFrame(tick); else { sfx('beep'); setTimeout(res, 350); }
        };
        requestAnimationFrame(tick);
      });
    });
    let bagMode = null;
    while (!bagMode) {
      if (want === 'hold') {
        them(`${kg(BAG.suitcaseKg)}. Teslim bagajı hakkınız ${BAG.holdKg} kg, ek ücret yok. Valizinizi varışta bagaj bandından alırsınız.`);
        const i = await choose([{ t: 'Valizi teslim et (ücretsiz)' }, { t: 'Vazgeçtim, kabine almak istiyorum', ghost: true }]);
        if (i === 0) { bagMode = 'hold'; me('Teslim ediyorum.'); sfx('roll'); } else { want = 'cabin'; me('Kabine almak istiyorum.'); }
      } else {
        const can = G.s.money >= BAG.cabinOverFee;
        them(`Valiziniz ${kg(BAG.suitcaseKg)}; kabin bagajı sınırı ${BAG.cabinKg} kg. Kabine almak için ${eur(BAG.cabinOverFee)} fazla ağırlık ücreti alıyoruz. İsterseniz ücretsiz teslim edebilirsiniz.`);
        const opts = [{ t: `${eur(BAG.cabinOverFee)} öde, kabine al`, off: !can }, { t: 'Ücretsiz teslim et', ghost: true }];
        opts.extra = receipt([['Fazla ağırlık ücreti', eur(BAG.cabinOverFee)], ['Mevcut bakiye', eur(G.s.money)], ['Ödeme sonrası bakiye', can ? eur(G.s.money - BAG.cabinOverFee) : 'yetersiz']]) + '<p class="note">Ücret, check-in tamamlanırken bütçenden düşer.</p>';
        const i = await choose(opts);
        if (i === 0) { bagMode = 'cabin'; me('Ücreti ödeyip kabine alacağım.'); } else { want = 'hold'; me('O zaman teslim edeyim.'); }
      }
    }
    them('Teşekkürler. Şimdi koltuğunuzu seçelim.');
    const seat = await pickSeat(sh, t, bagMode);
    if (!completeCheckin(bagMode, seat)) { toast('Check-in tamamlanamadı.', { kind: 'bad', icon: IC.warn }); sh.close(); return; }
    sfx('ok');
    sh.head('Biniş kartın hazır', `${t.flight} · ${d.city}`);
    sh.set(`<div class="talk"><div class="say them"><small>Görevli</small>İşleminiz tamam. Biniş kapınız ${t.gate}, biniş ${clockOf(t.dep - BOARD_OPEN)}'de başlar. Önce pasaport kontrolünden, sonra güvenlikten geçeceksiniz. İyi yolculuklar!</div></div>
      ${passHtml(t)}<div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>`);
  })();
  return sh;
}

function pickSeat(sh, t, bagMode) {
  return new Promise(res => {
    const taken = occupiedSeats(t); let sel = null;
    const rows = [];
    for (let r = 1; r <= ROWS; r++) {
      const cell = L => { const id = r + L, tk = taken.has(id); return `<button class="seat${tk ? ' taken' : ''}" data-act="seat" data-id="${id}" aria-label="${id}${tk ? ' dolu' : ''}"${tk ? ' disabled' : ''}>${tk ? '×' : L}</button>`; };
      rows.push(`<div class="r">${cell('A')}${cell('B')}${cell('C')}<span class="n">${r}</span>${cell('D')}${cell('E')}${cell('F')}</div>`);
    }
    sh.head('Koltuk seçimi', `${t.flight} · üstten koltuk planı`);
    sh.set(`<div class="legend"><span><i></i>Boş</span><span><i class="t"></i>Dolu</span><span><i class="s"></i>Seçimin</span><span>A, F cam kenarı · B, E orta · C, D koridor</span></div>
      <div class="cabin"><div class="r head"><span>A</span><span>B</span><span>C</span><span></span><span>D</span><span>E</span><span>F</span></div>${rows.join('')}</div>
      <div class="sticky-foot"><button class="btn" data-act="ok" disabled id="seat-ok">Koltuk seç</button></div>`);
    grp(t)?.seatMap({ sh, taken, pick: id => { sel = id; const b = sh.q('#seat-ok'); b.disabled = !id; b.textContent = id ? `${id} · ${SEAT_KIND[id.slice(-1)]}: onayla` : 'Koltuk seç'; }, get: () => sel });
    sh.on('seat', (dd, el) => {
      if (taken.has(dd.id) || el.classList.contains('fr')) return;
      sh.body.querySelectorAll('.seat.sel').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel'); sel = dd.id;
      const b = sh.q('#seat-ok'); b.disabled = false; b.textContent = `${sel} · ${SEAT_KIND[sel.slice(-1)]}: onayla`;
    });
    sh.on('ok', (_, btn) => { if (!sel) return; btn.disabled = true; res(sel); });
  });
}

// ---------------------------------------------------------------- passport, security, gate
export function openPassport(poi) {
  const s = G.s, t = s.ticket;
  if (!t || !t.checkedIn) return tell({ title: 'Pasaport Kontrolü', icon: IC.passport, text: `<span class="say them" style="display:block;max-width:none"><small>Polis memuru</small>Biniş kartınız olmadan geçemezsiniz. Önce ${t ? `check-in yapın: ${t.counter}` : 'uçuşunuzu seçip check-in yapın'}.</span>` });
  const sh = openSheet({ title: 'Pasaport Kontrolü', sub: 'Passport Control', icon: IC.passport,
    html: `<div class="talk"><div class="say them"><small>Polis memuru</small>${greeting()}. Pasaportunuz ve biniş kartınız lütfen.</div></div>
      <div class="choices"><button class="btn" data-act="show">Pasaportu ve biniş kartını göster</button></div>
      <p class="note">Oyun içi pasaport kullanılır. Oyun hiçbir gerçek kimlik bilgisi istemez.</p>` });
  sh.on('show', () => {
    const d = destOf(t.code);
    sh.set(`<div class="passport"><h3>Türkiye Cumhuriyeti · Pasaport</h3><div class="pg">
        ${facts([['Ad', s.name], ['Belge', 'OYUN-0001'], ['Uçuş', t.flight], ['Varış', `${d.city} ${d.code}`]])}
        <div class="stamp" id="stamp">Çıkış<br>İstanbul SAW<br>Gün ${s.day}</div></div></div>
      <div class="talk" id="pp-talk"></div><div class="row-btns"><button class="btn" data-act="go" id="pp-go" disabled>Devam et</button></div>`);
    setTimeout(() => { const st = sh.q('#stamp'); if (!st) return; st.classList.add('on'); sfx('stamp'); }, 900);
    setTimeout(() => { const tk = sh.q('#pp-talk'); if (!tk) return; tk.innerHTML = '<div class="say them"><small>Polis memuru</small>Teşekkürler, iyi yolculuklar.</div>'; sh.q('#pp-go').disabled = false; }, 1500);
    sh.on('go', (_, btn) => {
      btn.disabled = true; sh.close();
      fadeThrough('Pasaport kontrolü', () => { passTime(4, 'idle'); s.zone = poi.data?.to || 'after_passport'; place(s.zone); flightMinute(); save(true); });
    });
  });
}
export function openSecurity(poi) {
  const s = G.s;
  const sh = openSheet({ title: 'Güvenlik Kontrolü', sub: 'Security Check', icon: IC.shield,
    html: `<div class="talk"><div class="say them"><small>Güvenlik görevlisi</small>Çantanızı, telefonunuzu ve metal eşyalarınızı kutuya koyup banda bırakın, sonra kapıdan geçin.</div></div>
      <div class="choices"><button class="btn" data-act="belt">Eşyaları banda koy</button></div>` });
  sh.on('belt', () => {
    sfx('roll');
    sh.set(`<div class="xray" aria-label="X-ray bandı"><i class="ic">${IC.bag}</i><i class="ic">${IC.phone}</i><i class="ic">${IC.suitcase}</i></div>
      <div class="talk" id="sc-talk"><div class="say them"><small>Güvenlik görevlisi</small>Kapıdan geçebilirsiniz…</div></div>
      <div class="row-btns"><button class="btn" data-act="go" id="sc-go" disabled>Eşyalarını al ve devam et</button></div>`);
    setTimeout(() => { sfx('beep'); const tk = sh.q('#sc-talk'); if (!tk) return; tk.innerHTML = '<div class="say them"><small>Güvenlik görevlisi</small>Temiz. Eşyalarınızı alabilirsiniz, iyi uçuşlar.</div>'; sh.q('#sc-go').disabled = false; }, 2700);
    sh.on('go', (_, btn) => {
      btn.disabled = true; sh.close();
      fadeThrough('Güvenlik kontrolü', () => { passTime(7, 'idle'); s.zone = poi.data?.to || 'airside'; place(s.zone); flightMinute(); save(true); });
    });
  });
}
export function openGate(poi) {
  const s = G.s, t = s.ticket, g = poi.data?.gate, here = DESTS.find(d => d.gate === g);
  const say = text => tell({ title: `Kapı ${g}`, icon: IC.depart, text: `<span class="say them" style="display:block;max-width:none"><small>Kapı görevlisi</small>${text}</span>` });
  if (!t || !t.checkedIn) return say('Biniş kartınız olmadan uçağa binemezsiniz.');
  sfx('scan');
  if (t.missed) { sfx('bad'); return say(`Bu biniş kartı ${t.flight} uçuşuna ait ve o uçuş kapandı. Telefonunuzdaki Biletler bölümünden ücretsiz yeni uçuş ayarlayabilirsiniz.`); }
  if (g !== t.gate) {
    sfx('bad'); E.customTarget = null; refreshQuest();
    return say(`Kartınız bu kapıda geçmiyor. Burası kapı ${g}${here ? `: ${here.city} uçuşu` : ''}. Sizin uçuşunuz ${t.flight}, kapı ${t.gate}. İşaretleri izleyin.`);
  }
  const left = t.dep - absMin();
  if (left > BOARD_OPEN && t.group) { passTime(left - BOARD_OPEN, 'idle'); changed('tick'); flightMinute(); }        // friends wait for people, not for the clock
  else if (left > BOARD_OPEN) return say(`${t.flight} için biniş ${clockOf(t.dep - BOARD_OPEN)}'de başlayacak. Bekleme salonunda oturabilir, saati ekrandan izleyebilirsiniz.`);
  sfx('beep');
  if (E.hooks.board) return E.hooks.board(poi);
  return say(`Biniş kartınız okundu: ${t.flight}, koltuk ${t.seat}. Yolcu köprüsü ve uçak bölümü oyunun bir sonraki aşamasında açılacak; bu sürümde yolculuk burada bitiyor.`);
}
