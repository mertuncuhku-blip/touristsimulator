// Everyday interactions: shops and cafés, the bag, toilets and the water fountain, charging, sitting and waiting.
import { openSheet, tell } from '../ui/sheets.js';
import { G, pay, bagAdd, bagCount, consume, applyUse, passTime, changed, save, absMin } from '../game/state.js';
import { ITEMS, MENUS, BOARD_OPEN, destOf } from '../data/flights.js';
import { E, standUp } from '../game/engine.js';
import { eur, esc, clamp, fmtClock } from '../core/util.js';
import { toast, fadeThrough } from '../ui/hud.js';
import { sfx } from '../core/audio.js';
import { IC } from '../ui/icons.js';
import { passHtml, flightMinute, clockOf, depText } from './airport.js';
import { openCharacter } from '../ui/avatar.js';

const NEED = { food: 'Tokluk', water: 'Su', energy: 'Enerji', hygiene: 'Hijyen', battery: 'Şarj' };
export const useText = use => Object.entries(use || {}).map(([k, v]) => `${NEED[k]} ${v > 0 ? '+' : ''}${v}`).join(' · ');

// ---------------------------------------------------------------- shops
/** kind: a key of MENUS, or a menu object { title, items: [[itemId, price], ...], icon?, sub?, top? (html above the list) }. */
export function openShop(kind, poi) {
  const menu = typeof kind === 'string' ? MENUS[kind] : kind; if (!menu) return;
  const sh = openSheet({ title: poi?.n || menu.title, sub: menu.sub || 'Fiyatlar oyunun ekonomisine aittir', icon: menu.icon || (kind === 'cafe' ? IC.coffee : IC.shop) });
  function list() {
    sh.set(`${menu.top || ''}<div class="receipt"><div><span>Bütçen</span><span>${eur(G.s.money)}</span></div></div>
      <div class="list">${menu.items.map(([id, price]) => {
        const it = ITEMS[id];
        return `<button class="item" data-act="pick" data-id="${id}" data-price="${price}"><i class="ic pic">${it.ic}</i>
          <span class="tx"><b>${it.n}</b><span>${it.use ? useText(it.use) : esc(it.d || '')}</span></span><span class="pr">${eur(price)}</span></button>`;
      }).join('')}</div>`);
  }
  sh.on('pick', d => {
    const it = ITEMS[d.id], price = +d.price, after = G.s.money - price, ok = after >= 0;
    sh.set(`<div class="item"><i class="ic pic">${it.ic}</i><span class="tx"><b>${it.n}</b><span>${it.use ? useText(it.use) : esc(it.d || '')}</span></span><span class="pr">${eur(price)}</span></div>
      <div class="receipt"><div><span>${it.n}</span><span>${eur(price)}</span></div><div><span>Mevcut bakiye</span><span>${eur(G.s.money)}</span></div><div><span>Satın alma sonrası bakiye</span><span>${ok ? eur(after) : 'yetersiz'}</span></div></div>
      ${ok ? '' : '<div class="warn-box">Bütçen yetmiyor. Su sebilinden ücretsiz su içebilirsin.</div>'}
      <div class="row-btns">
        ${it.use ? `<button class="btn" data-act="buy" data-id="${d.id}" data-price="${price}" data-how="now"${ok ? '' : ' disabled'}>Satın al, şimdi ${it.verb === 'İç' ? 'iç' : it.verb === 'Ye' ? 'ye' : 'kullan'}</button>` : ''}
        ${!it.hot ? `<button class="btn ${it.use ? 'dark' : ''}" data-act="buy" data-id="${d.id}" data-price="${price}" data-how="bag"${ok ? '' : ' disabled'}>Satın al, çantaya koy</button>` : ''}
        <button class="btn ghost" data-act="list">Vazgeç</button></div>`);
  });
  sh.on('list', list);
  sh.on('buy', (d, btn) => {
    sh.body.querySelectorAll('[data-act=buy]').forEach(b => { b.disabled = true; });   // one payment per confirmation
    const it = ITEMS[d.id], price = +d.price;
    if (!pay(price, `${menu.title}: ${it.n}`)) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); list(); return; }
    sfx('pay');
    if (d.how === 'now' && it.use) { applyUse(it.use); setTimeout(() => sfx(it.sfx || 'eat'), 180); toast(`${it.n}: ${useText(it.use)}`, { kind: 'good', icon: it.ic }); passTime(it.hot ? 8 : 3, 'sit'); }
    else { bagAdd(d.id); toast(`${it.n} çantana kondu.`, { kind: 'good', icon: IC.bag }); }
    save(true); list();
  });
  list();
  return sh;
}

// ---------------------------------------------------------------- bag
export function openBag() {
  const sh = openSheet({ title: 'Çanta', sub: 'Yanındakiler', icon: IC.bag });
  function draw() {
    const s = G.s, t = s.ticket;
    const rows = s.bag.map(b => {
      const it = ITEMS[b.id]; if (!it) return '';
      return `<div class="item"><i class="ic pic">${it.ic}</i><span class="tx"><b>${it.n}${b.n > 1 ? ` × ${b.n}` : ''}</b><span>${it.use ? useText(it.use) : esc(it.d || '')}</span></span>
        ${it.use ? `<button class="btn mini" data-act="use" data-id="${b.id}">${it.verb}</button>` : ''}</div>`;
    }).join('');
    const tk = t ? `<button class="item mine" data-act="ticket"><i class="ic pic">${IC.ticket}</i><span class="tx"><b>${t.checkedIn ? 'Biniş kartı' : 'Uçak bileti'}: SAW → ${t.code}</b><span>${t.flight} · kalkış ${depText(t.dep)}${t.missed ? ' · KAÇIRILDI' : t.checkedIn ? ` · kapı ${t.gate} · koltuk ${t.seat}` : ` · check-in ${t.counter}`}</span></span><i class="ic">${IC.next}</i></button>` : '';
    const wear = (s.wardrobe || []).length;
    sh.set(`<div class="list">${tk}${rows}<button class="item" data-act="me"><i class="ic pic">${IC.person}</i><span class="tx"><b>Karakter ve kıyafetler</b><span>${wear ? `${wear} parça kıyafetin var` : 'Görünüşün; kıyafetler alışveriş merkezlerinde satılır'}</span></span><i class="ic">${IC.next}</i></button></div>
      <p class="note">Yiyecek ve içecekleri istediğin zaman kullanabilirsin.</p>`);
  }
  sh.on('me', () => { sh.close(); openCharacter(); });
  sh.on('use', d => { const it = ITEMS[d.id]; if (consume(d.id)) { sfx(it.sfx || 'eat'); toast(`${it.n}: ${useText(it.use)}`, { kind: 'good', icon: it.ic }); save(true); } draw(); });
  sh.on('ticket', () => {
    const t = G.s.ticket; if (!t) return draw();
    sh.set(`${t.checkedIn ? passHtml(t) : `<div class="route">İstanbul SAW <i>→</i> ${destOf(t.code).city} ${t.code}</div><dl class="facts"><div><dt>Uçuş</dt><dd>${t.flight}</dd></div><div><dt>Kalkış</dt><dd>${depText(t.dep)}</dd></div><div><dt>Check-in</dt><dd>${t.counter}</dd></div><div><dt>Ödenen</dt><dd>${eur(t.price)}</dd></div></dl>`}
      <div class="row-btns"><button class="btn ghost" data-act="back">Geri</button></div>`);
  });
  sh.on('back', draw);
  draw();
}

// ---------------------------------------------------------------- toilets and the water fountain
export function openWc() {
  const air = E.world?.id === 'aircraft';                     // an aircraft lavatory has no drinking fountain
  const sh = openSheet({ title: air ? 'Tuvalet' : 'Tuvaletler', sub: air ? 'Lavatory' : 'Toilets · su sebili', icon: IC.wc });
  const draw = () => sh.set(`<div class="list">
      <button class="item" data-act="wash"><i class="ic pic">${IC.wc}</i><span class="tx"><b>Tuvaleti kullan, elini yüzünü yıka</b><span>Hijyen +25 · 6 dakika</span></span><span class="pr">Ücretsiz</span></button>
      ${air ? '' : `<button class="item" data-act="drink"><i class="ic pic">${IC.tap}</i><span class="tx"><b>Su sebilinden iç</b><span>Su +25 · 1 dakika</span></span><span class="pr">Ücretsiz</span></button>`}
    </div><p class="note">Şu an: hijyen %${Math.round(G.s.needs.hygiene)}, su %${Math.round(G.s.needs.water)}.</p>`);
  sh.on('wash', () => { passTime(6, 'idle'); applyUse({ hygiene: 25 }); sfx('drink'); toast('Ferahladın: Hijyen +25', { kind: 'good', icon: IC.wc }); if (E.hooks.minute) E.hooks.minute(); else flightMinute(); save(true); draw(); });
  sh.on('drink', () => { passTime(1, 'idle'); applyUse({ water: 25 }); sfx('drink'); toast('Su içtin: Su +25', { kind: 'good', icon: IC.water }); save(true); draw(); });
  draw();
}

// ---------------------------------------------------------------- charging
export function openCharge() {
  const b = Math.round(G.s.battery);
  if (b >= 99) return tell({ title: 'Şarj Noktası', icon: IC.charge, text: 'Telefonunun şarjı dolu.' });
  const sh = openSheet({ title: 'Şarj Noktası', sub: 'Charging Point', icon: IC.charge,
    html: `<p>Telefon şarjı: <b class="mono">%${b}</b></p><div class="list">
      <button class="item" data-act="c" data-m="15"><i class="ic pic">${IC.charge}</i><span class="tx"><b>15 dakika şarj et</b><span>Şarj +30</span></span></button>
      <button class="item" data-act="c" data-m="40"><i class="ic pic">${IC.charge}</i><span class="tx"><b>40 dakika şarj et</b><span>Şarj +80</span></span></button></div>
      <p class="note">Şarj sırasında oyun saati ilerler.</p>` });
  sh.on('c', d => { sh.close(); waitFor(+d.m, 'Telefon şarj oluyor', () => { G.s.battery = clamp(G.s.battery + (+d.m) * 2 + (+d.m) * 2.2 / 60, 0, 100); toast(`Şarj: %${Math.round(G.s.battery)}`, { kind: 'good', icon: IC.charge }); }); });
}

// ---------------------------------------------------------------- sitting and waiting
/** Let game time pass while resting. Never runs past the start of boarding without saying so. */
export function waitFor(mins, caption, after) {
  const t = G.s.ticket;
  if (t && t.checkedIn && !t.missed) {
    const toBoard = t.dep - BOARD_OPEN - absMin();
    if (toBoard > 0 && mins > toBoard) { mins = Math.ceil(toBoard); toast('Biniş saatine kadar bekledin.', { icon: IC.depart }); }
  }
  return fadeThrough(`${caption || 'Bekliyorsun'} · ${mins} dk`, () => {
    // step minute by minute so notifications and missed-flight checks happen exactly as in live play
    for (let m = 0; m < mins; m++) { passTime(1, 'sit'); if (E.hooks.minute) E.hooks.minute(); else flightMinute(); }
    after?.(); changed('tick'); save(true);
  }, 800);
}
export function openSeatMenu() {
  const t = G.s.ticket, now = absMin();
  const toBoard = t && t.checkedIn && !t.missed ? t.dep - BOARD_OPEN - now : 0;
  const sh = openSheet({ title: 'Oturuyorsun', sub: `Saat ${fmtClock(G.s.min)} · otururken enerjin toplanır`, icon: IC.chair,
    html: `<div class="list">
      <button class="item" data-act="w" data-m="15"><i class="ic pic">${IC.wait}</i><span class="tx"><b>15 dakika bekle</b></span></button>
      <button class="item" data-act="w" data-m="30"><i class="ic pic">${IC.wait}</i><span class="tx"><b>30 dakika bekle</b></span></button>
      <button class="item" data-act="w" data-m="60"><i class="ic pic">${IC.wait}</i><span class="tx"><b>1 saat bekle</b></span></button>
      ${toBoard > 1 ? `<button class="item mine" data-act="w" data-m="${Math.ceil(toBoard)}"><i class="ic pic">${IC.depart}</i><span class="tx"><b>Biniş saatine kadar bekle</b><span>${clockOf(t.dep - BOARD_OPEN)} · ${Math.ceil(toBoard)} dakika</span></span></button>` : ''}
      ${G.s.inside && bagCount('sarjaleti') ? `<button class="item" data-act="plug"${G.s.battery >= 99 ? ' disabled' : ''}><i class="ic pic">${IC.plug}</i><span class="tx"><b>Telefonu şarj et</b><span>${G.s.battery >= 99 ? 'Şarj dolu' : `şarj aletinle · 30 dakika · şimdi %${Math.round(G.s.battery)}`}</span></span></button>` : ''}
    </div><div class="row-btns"><button class="btn" data-act="up">Kalk</button><button class="btn ghost" data-act="close">Oturmaya devam et</button></div>` });
  sh.on('w', d => { sh.close(); waitFor(+d.m); });
  sh.on('plug', (d, b) => { b.disabled = true; sh.close(); waitFor(30, 'Telefon şarj oluyor', () => { G.s.battery = clamp(G.s.battery + 62, 0, 100); toast(`Şarj: %${Math.round(G.s.battery)}`, { kind: 'good', icon: IC.charge }); }); });
  sh.on('up', () => { sh.close(); standUp(); });
}
