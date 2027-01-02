// Title screen, pause menu, settings and the short "how to play" card.
import { openSheet, ask, closeTop } from './sheets.js';
import { G, settings, saveSettings } from '../game/state.js';
import { E, setQuality, inputState } from '../game/engine.js';
import { eur, fmtClock, esc } from '../core/util.js';
import { setGroup, setMusic } from '../core/audio.js';
import { IC } from './icons.js';
import { talkSettings, bindTalkSettings } from './chat.js';   // [px:talk]
import { CITY } from '../data/cities.js';

/** The place of a save, in two words. */
export const nameOfPlace = s => { const id = s.inside?.from?.scene || s.scene; return id === 'saw' ? 'Sabiha Gökçen' : id === 'aircraft' ? 'Uçakta' : id === 'arrivals' ? 'Varış salonu' : CITY[String(id).split('_')[0]]?.name || 'Yolda'; };

export function applyAudioSettings() { setGroup('music', settings.music); setGroup('ambience', settings.ambience); setGroup('effects', settings.effects); setMusic(settings.music); }

export function openSettings() {
  const sh = openSheet({ title: 'Ayarlar', sub: 'Settings', icon: IC.gear });
  const sw = (k, label, sub = '') => `<div class="set"><span class="lb" id="lb-${k}">${label}${sub ? `<small>${sub}</small>` : ''}</span><button class="sw${settings[k] ? ' on' : ''}" role="switch" aria-checked="${!!settings[k]}" aria-labelledby="lb-${k}" data-act="sw" data-k="${k}"></button></div>`;
  function draw() {
    const qs = [['auto', 'Otomatik'], ['low', 'Düşük'], ['medium', 'Orta'], ['high', 'Yüksek']];
    sh.set(`<div class="set"><span class="lb">Grafik düzeyi<small>Şu an: ${{ low: 'düşük', medium: 'orta', high: 'yüksek' }[E.quality]} · yaklaşık ${Math.round(E.fps)} kare/sn</small></span>
        <div class="seg">${qs.map(([k, n]) => `<button class="${settings.quality === k ? 'on' : ''}" data-act="q" data-k="${k}">${n}</button>`).join('')}</div></div>
      <div class="set"><span class="lb">Performans ölçer<small>Kare hızını bu telefonda ölçer; sonucu kopyalayıp paylaşabilirsin</small></span><button class="btn ghost" data-act="perf">Aç</button></div>
      <div class="set"><label for="set-sens">Kamera hassasiyeti</label><input id="set-sens" type="range" min="0.4" max="2.2" step="0.1" value="${settings.sens}"></div>
      ${sw('lefty', 'Solak modu', 'Joystick sağda, etkileşim düğmesi solda')}
      ${sw('invertY', 'Dikey bakışı ters çevir')}
      ${sw('marker', 'Görev işareti', 'Hedefin üstündeki sarı işaret ve uzaklık')}
      ${sw('music', 'Müzik')}${sw('ambience', 'Ortam sesi', 'Terminal uğultusu, anonslar')}${sw('effects', 'Efektler', 'Adım, düğme, ödeme sesleri')}
      ${talkSettings() /* [px:talk] */}
      <p class="note">Düşük: gölge ve zemin yansıması kapalı. Orta: gölge ve yarım çözünürlükte yansıma. Yüksek: tam ayrıntı. Otomatik, akıcılığa göre kendisi seçer.</p>
      <div class="row-btns"><button class="btn" data-act="close">Tamam</button></div>`);
    sh.q('#set-sens').addEventListener('input', e => { settings.sens = +e.target.value; saveSettings(); });
  }
  sh.on('sw', d => { settings[d.k] = !settings[d.k]; saveSettings(); applyAudioSettings(); draw(); });
  sh.on('perf', async () => { const m = await import('./perf.js'); while (closeTop()); m.openPerf(); });
  sh.on('q', d => { settings.quality = d.k; saveSettings(); if (d.k !== 'auto') setQuality(d.k); draw(); });
  bindTalkSettings(sh, draw);   // [px:talk]
  draw();
  return sh;
}

export function openHelp() {
  const kbd = inputState.kbd;
  openSheet({ title: 'Nasıl oynanır', icon: IC.help, html: `
    <div class="list">
      <div class="item"><i class="ic pic">${IC.walk}</i><span class="tx"><b>Yürü</b><span>Telefonda: ekranın sol altını basılı tutup sürükle. Sonuna kadar itersen koşarsın. Bilgisayarda: W A S D, koşmak için Shift.</span></span></div>
      <div class="item"><i class="ic pic">${IC.eye}</i><span class="tx"><b>Etrafına bak</b><span>Telefonda: ekranın sağ tarafında parmağını sürükle; iki parmakla aynı anda yürüyüp bakabilirsin. Bilgisayarda: fare.</span></span></div>
      <div class="item"><i class="ic pic">${IC.tap}</i><span class="tx"><b>Etkileşim</b><span>Bir gişeye, kiosk ya da koltuğa yaklaşınca sarı düğme çıkar${kbd ? ' (klavyede E)' : ''}.</span></span></div>
      <div class="item"><i class="ic pic">${IC.phone}</i><span class="tx"><b>Telefon ve çanta</b><span>Biletler, cüzdan, harita ve bildirimler telefonda. Yiyecek ve içecekler çantada. Klavyede: P telefon, B çanta, M harita, T görev işareti, Esc duraklat.</span></span></div>
      <div class="item"><i class="ic pic">${IC.food}</i><span class="tx"><b>İhtiyaçlar</b><span>Tokluk, su ve enerji zamanla azalır; yürümek ve koşmak hızlandırır. Menüler açıkken oyun saati ve ihtiyaçlar durur.</span></span></div>
    </div><div class="row-btns"><button class="btn" data-act="close">Anladım</button></div>` });
}

export function openPause({ toTitle }) {
  const s = G.s;
  const sh = openSheet({ title: 'Duraklatıldı', sub: `Gün ${s.day} · ${fmtClock(s.min)} · ${eur(s.money)}`, icon: IC.pause,
    html: `<div class="choices"><button class="btn" data-act="close">Devam et</button><button class="btn ghost" data-act="settings">Ayarlar</button><button class="btn ghost" data-act="help">Nasıl oynanır</button><button class="btn ghost" data-act="title">Ana menüye dön</button></div>
      <p class="note">İlerlemen kendiliğinden kaydedilir. Bu menü açıkken saat ve ihtiyaçlar durur.</p>` });
  sh.on('settings', openSettings); sh.on('help', openHelp);
  sh.on('title', () => { sh.close(); toTitle(); });
  return sh;
}

/** Title screen over the live 3D view. `saved`: a saved game or null.  `shared`: the journey with friends that was played last, or null. */
export function openTitle({ saved, shared, onContinue, onNew, onPreview, onParis, onFriends }) {      // onFriends: null where friends cannot come by link
  const sh = openSheet({ cls: 'title', bare: true, dismiss: false, html: `<div class="title-wrap">
      <div class="title-sign"><i class="ic">${IC.depart}</i><h1 lang="en">Tourist Simulator 3D</h1><p>İstanbul'dan Avrupa'ya</p></div>
      <div class="title-btns">
        ${saved ? `<button class="btn" data-act="cont">Devam et</button>` : ''}
        ${onFriends ? `<button class="btn ${saved && !((shared?.savedAt || 0) > (saved.savedAt || 0)) ? 'ghost' : ''}" data-act="friends" style="flex-basis:100%"><i class="ic" aria-hidden="true">\uf500</i>${shared ? `<span>Arkadaşlarına dön<small style="display:block;font:600 13px/1.2 var(--f-body);letter-spacing:0;text-transform:none">${nameOfPlace(shared)}, Gün ${shared.day}, ${fmtClock(shared.min)}</small></span>` : 'Arkadaşlarınla oyna'}</button>` : ''}
        <button class="btn ${saved || onFriends ? 'ghost' : ''}" data-act="paris">Yeni Paris: Zafer Takı</button>
        <button class="btn ghost" data-act="new">Yeni oyun (İstanbul'dan)</button>
        <button class="btn ghost" data-act="preview">Amsterdam önizlemesi</button>
        <button class="btn ghost" data-act="settings">Ayarlar</button>
      </div>
      <p class="title-meta">${saved ? `Kayıtlı oyun: Gün ${saved.day}, ${fmtClock(saved.min)}, ${eur(saved.money)}. ` : ''}İstanbul Sabiha Gökçen'den uçuş ve beş şehir: Amsterdam, Kopenhag, Brüksel, Berlin, Paris. Oyun gerçek kimlik, pasaport ya da banka bilgisi istemez; fiyatlar oyun içidir.</p>
      <details class="title-more"><summary>Bu sürümde neler var?</summary>
        <p>Bu bir önizleme: yeni parçalar ilk kez bir arada. En yenisi Paris'te Zafer Takı'nın çevresi: takın çevresinde dolaş, alt geçitten altına gir, Café Passerose'da sipariş verip iç, fotoğraf çek. Yoldan geçen birine dokununca seninle konuşur; Bastien, Marta ve Élise ile uzun uzun sohbet edebilirsin. Paris'in binaları ve yoldaki araçlar da yeni.</p>
        ${onFriends ? '<p>Arkadaşlarınla oyna: bağlantıyı gönder, Sabiha Gökçen\'de buluşun, aynı uçakla Paris\'e uçun. Hesap gerekmez; bir buluşmada en çok 8 kişi olabilir.</p>' : ''}
        <p>Öteki bölümler: Sabiha Gökçen terminali ve uçuş; Amsterdam, Kopenhag, Brüksel ve Berlin; Paris'te Louvre – Les Halles ile Eyfel – Trocadéro. Sokaklar ve yapılar gerçek harita verisinden kurulur; dükkân adları uydurmadır.</p>
        <p>Tramvay, metro ve şehirlerarası tren (kısa bir geçişle), içine girilen AVM'ler, oteller ve kafeler, kıyafet alışverişi, kurye, fotoğrafçı ve vardiyalı işler.</p>
        <p>Henüz yok: arabaya binip sürmek, metroda ya da otobüste oturarak yolculuk, tekne turu. Ağaçlar hâlâ eski, yenileri hazırlanıyor.</p>
      </details>
      <p class="title-meta">Şehir verisi: © OpenStreetMap contributors, Overture Maps Foundation (ODbL). <a href="kaynaklar.html" target="_blank" rel="noopener" style="color:inherit">Kaynaklar ve lisanslar</a></p>
    </div>` });
  sh.on('settings', openSettings); sh.on('friends', () => onFriends());      // the card of js/ui/davet.js takes the place of this screen
  sh.on('cont', () => { sh.close(); onContinue(); });
  sh.on('preview', async () => {
    if (!(await ask({ title: 'Amsterdam önizlemesi', text: `Önizleme, havalimanı ve uçuş bölümünü atlayıp seni doğrudan Amsterdam Centraal'in önüne bırakır: Gün 1, bilet parası düşülmüş olarak 590 €. Yolculuğun tamamı için "Yeni oyun" ile İstanbul'dan başla.${saved ? '<br><br><b>Kayıtlı oyunun silinir.</b>' : ''}`, yes: saved ? 'Kaydı sil ve başla' : 'Amsterdam\'a git', no: 'Vazgeç', icon: IC.depart, danger: !!saved }))) return;
    sh.close(); onPreview();
  });
  sh.on('paris', async () => {
    if (saved && !(await ask({ title: 'Yeni Paris', text: 'Uçuşu atlayıp doğrudan Zafer Takı\'nın önünde başlarsın: Gün 1, bilet parası düşülmüş olarak 590 €. Kayıtlı oyunun silinir.', yes: "Zafer Takı'na git", no: 'Vazgeç', icon: IC.landmark }))) return;
    sh.close(); onParis();
  });
  sh.on('new', async () => {
    if (saved && !(await ask({ title: 'Yeni oyun', text: 'Kayıtlı oyunun silinecek ve Gün 1, 700 € ile yeniden başlayacaksın. Emin misin?', yes: 'Kaydı sil ve başla', no: 'Vazgeç', icon: IC.trash, danger: true }))) return;
    const ns = openSheet({ title: 'Yolcu adı', sub: 'Biniş kartında görünür', icon: IC.user,
      html: `<p>Biniş kartına yazılacak bir takma ad seç. Gerçek adını yazman gerekmez.</p><input type="text" id="player-name" maxlength="18" value="Gezgin" autocomplete="off" aria-label="Takma ad">
        <div class="row-btns"><button class="btn" data-act="go">Yolculuğa başla</button><button class="btn ghost" data-act="close">Vazgeç</button></div>` });
    ns.on('go', () => { const name = (ns.q('#player-name').value || '').trim().slice(0, 18) || 'Gezgin'; ns.close(); sh.close(); onNew(name); });
  });
  return sh;
}
