// Flights, prices and the item catalogue. Prices are the game's economy (docs/SPEC.md), not live fares.

export const AIRLINE = { code: 'AK', name: 'Anka Hava Yolları' }; // fictional carrier

/** first: first departure of the day in minutes after midnight; every: minutes between departures. */
export const DESTS = [
  { code: 'CPH', city: 'Kopenhag', dat: "Kopenhag'a", country: 'Danimarka', price: 105, dur: 200, no: 1421, gate: '205', island: 'A', first: 640 },
  { code: 'BRU', city: 'Brüksel', dat: "Brüksel'e", country: 'Belçika', price: 95, dur: 215, no: 1733, gate: '207', island: 'B', first: 700 },
  { code: 'BER', city: 'Berlin', dat: "Berlin'e", country: 'Almanya', price: 80, dur: 180, no: 1305, gate: '203', island: 'C', first: 745 },
  { code: 'CDG', city: 'Paris', dat: "Paris'e", country: 'Fransa', price: 120, dur: 225, no: 1829, gate: '209', island: 'D', first: 780 },
  { code: 'AMS', city: 'Amsterdam', dat: "Amsterdam'a", country: 'Hollanda', price: 110, dur: 225, no: 1951, gate: '211', island: 'E', first: 810 },
];
export const EVERY = 210;          // minutes between two departures to the same city
export const LAST_DEP = 22 * 60;   // no departures after 22:00
export const MIN_LEAD = 80;        // a ticket is sold only for a departure at least this far away
export const CHECKIN_CLOSE = 40;   // check-in closes this many minutes before departure
export const BOARD_OPEN = 40;      // boarding starts
export const GATE_CLOSE = 10;      // gate closes
export const BAG = { cabinKg: 8, holdKg: 20, suitcaseKg: 14.2, cabinOverFee: 25 };

export const destOf = code => DESTS.find(d => d.code === code);

/** All departures of one destination on a given day (absolute minutes since day 1 00:00). */
export function departuresOn(dest, day) {
  const out = [];
  for (let m = dest.first, i = 0; m <= LAST_DEP; m += EVERY, i++) out.push({ abs: (day - 1) * 1440 + m, flight: `${AIRLINE.code} ${dest.no + i * 2}`, code: dest.code });
  return out;
}
/** Next departure of `dest` that leaves at least `lead` minutes after `abs`. Always finds one (looks into following days). */
export function nextDeparture(dest, abs, lead = MIN_LEAD) {
  for (let day = Math.floor(abs / 1440) + 1; ; day++) {
    const hit = departuresOn(dest, day).find(d => d.abs - abs >= lead);
    if (hit) return hit;
  }
}
/** Rows for the departures board, soonest first. */
export function boardRows(abs, counterOf, n = 7) {
  const rows = [];
  for (const d of DESTS) {
    let from = abs - 5;
    for (let k = 0; k < 2; k++) {
      const dep = nextDeparture(d, from, 0); from = dep.abs + 1;
      const left = dep.abs - abs;
      const status = left <= GATE_CLOSE ? 'KAPI KAPANDI' : left <= 20 ? 'SON ÇAĞRI' : left <= BOARD_OPEN ? 'BİNİŞ' : left <= 180 ? 'CHECK-IN AÇIK' : 'ZAMANINDA';
      rows.push({ abs: dep.abs, time: clock(dep.abs), dest: d.city.toLocaleUpperCase('tr'), code: d.code, flight: dep.flight, counter: counterOf ? counterOf(d) : d.island, gate: d.gate, status });
    }
  }
  rows.sort((a, b) => a.abs - b.abs);
  return rows.slice(0, n);
}
const clock = abs => { const m = ((abs % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

/** Item catalogue. use: effect on needs when consumed. keep: cannot be consumed or dropped. */
export const ITEMS = {
  telefon: { n: 'Telefon', ic: '\uf3cd', keep: true, d: 'Biletler, cüzdan, harita ve bildirimler burada.' },
  cuzdan: { n: 'Cüzdan', ic: '\uf555', keep: true, d: 'Bütçen euro olarak burada durur.' },
  pasaport: { n: 'Pasaport', ic: '\uf5ab', keep: true, d: 'Oyun içi pasaport. Gerçek bir belge değildir.' },
  valiz: { n: 'Valiz (14,2 kg)', ic: '\uf5c1', keep: true, d: 'Kıyafetlerin ve eşyaların. Check-in sırasında teslim edebilir ya da kabine alabilirsin.' },
  su: { n: 'Su (0,5 L)', ic: '\ue4c5', use: { water: 35 }, verb: 'İç', sfx: 'drink' },
  sandvic: { n: 'Sandviç', ic: '\uf805', use: { food: 30 }, verb: 'Ye', sfx: 'eat' },
  kahve: { n: 'Kahve', ic: '\uf0f4', use: { energy: 15 }, verb: 'İç', sfx: 'drink', hot: true },
  yemek: { n: 'Sıcak yemek', ic: '\ue4c6', use: { food: 65 }, verb: 'Ye', sfx: 'eat', hot: true },
  simit: { n: 'Simit', ic: '\uf563', use: { food: 14 }, verb: 'Ye', sfx: 'eat' },
  cikolata: { n: 'Çikolata', ic: '\uf564', use: { food: 10, energy: 4 }, verb: 'Ye', sfx: 'eat' },
  parfum: { n: 'Parfüm', ic: '\uf5d0', d: 'Duty free alışverişi. Hediye ya da kendin için.' },
  hediyelik: { n: 'İstanbul magneti', ic: '\uf076', d: 'Hediyelik eşya.' },
  lokum: { n: 'Lokum kutusu', ic: '\uf06b', use: { food: 12 }, verb: 'Ye', sfx: 'eat' },
  // ---- sold in the cities (menus and prices: js/data/cities.js)
  cay: { n: 'Çay', ic: '\uf0f4', use: { energy: 8, water: 8 }, verb: 'İç', sfx: 'drink', hot: true },
  meyvesuyu: { n: 'Portakal suyu', ic: '\ue4f4', use: { water: 25, food: 4 }, verb: 'İç', sfx: 'drink' },
  tost: { n: 'Peynirli tost', ic: '\uf7ec', use: { food: 28 }, verb: 'Ye', sfx: 'eat', hot: true },
  corba: { n: 'Günün çorbası', ic: '\ue4c6', use: { food: 30, water: 10 }, verb: 'İç', sfx: 'eat', hot: true },
  elma: { n: 'Elma', ic: '\uf5d1', use: { food: 8, water: 3 }, verb: 'Ye', sfx: 'eat' },
  ekmek: { n: 'Ekmek', ic: '\uf7ec', use: { food: 20 }, verb: 'Ye', sfx: 'eat' },
  kahvalti: { n: 'Otel kahvaltısı', ic: '\uf7fb', use: { food: 45, water: 15 }, verb: 'Ye', sfx: 'eat', hot: true },
  powerbank: { n: 'Taşınabilir şarj', ic: '\ue55b', use: { battery: 60 }, verb: 'Kullan', sfx: 'beep', d: 'Telefonu bir kez %60 şarj eder.' },
  sarjaleti: { n: 'Telefon şarj aleti', ic: '\uf1e6', keep: true, d: 'Kafede, AVM\'de ve otel lobisinde otururken telefonunu şarj etmeni sağlar.' },
  deodorant: { n: 'Deodorant', ic: '\uf5bd', use: { hygiene: 15 }, verb: 'Kullan', sfx: 'beep' },
  kartpostal: { n: 'Kartpostal', ic: '\uf03e', d: 'Hediyelik.' },
  magnet: { n: 'Şehir magneti', ic: '\uf076', d: 'Hediyelik.' },
  // Amsterdam
  stroopwafel: { n: 'Stroopwafel', ic: '\uf551', use: { food: 12, energy: 4 }, verb: 'Ye', sfx: 'eat', d: 'İki ince gofret arasında karamel şurubu.' },
  bitterbal: { n: 'Bitterballen', ic: '\uf563', use: { food: 20 }, verb: 'Ye', sfx: 'eat', hot: true },
  patat: { n: 'Külahta patates (patat)', ic: '\uf2e7', use: { food: 26 }, verb: 'Ye', sfx: 'eat', hot: true },
  haring: { n: 'Ringa balıklı sandviç', ic: '\uf578', use: { food: 28 }, verb: 'Ye', sfx: 'eat' },
  turta: { n: 'Elmalı turta', ic: '\uf564', use: { food: 20, energy: 4 }, verb: 'Ye', sfx: 'eat' },
  pankek: { n: 'Hollanda pankeki', ic: '\uf563', use: { food: 42 }, verb: 'Ye', sfx: 'eat', hot: true },
  peynir: { n: 'Gouda peyniri', ic: '\uf7ef', use: { food: 22 }, verb: 'Ye', sfx: 'eat' },
  degirmen: { n: 'Minyatür yel değirmeni', ic: '\uf863', d: 'Hediyelik.' },
  lale: { n: 'Lale soğanı paketi', ic: '\uf4d8', d: 'Hediyelik.' },
  sabo: { n: 'Tahta sabo anahtarlık', ic: '\uf084', d: 'Hediyelik.' },
  // Copenhagen
  wienerbrod: { n: 'Wienerbrød (Danimarka çöreği)', ic: '\uf564', use: { food: 16, energy: 4 }, verb: 'Ye', sfx: 'eat', d: 'Kat kat tereyağlı hamur; tarçınlı ya da kremalı.' },
  frikadelle: { n: 'Frikadeller (köfte)', ic: '\uf563', use: { food: 22 }, verb: 'Ye', sfx: 'eat', hot: true },
  polse: { n: 'Sosisli (rød pølse)', ic: '\uf80f', use: { food: 26 }, verb: 'Ye', sfx: 'eat', hot: true },
  smorrebrod: { n: 'Smørrebrød tabağı', ic: '\uf7ec', use: { food: 45 }, verb: 'Ye', sfx: 'eat', d: 'Çavdar ekmeği üstünde balık, yumurta ve turşuyla açık sandviçler.' },
  denizkizi: { n: 'Küçük Deniz Kızı heykelciği', ic: '\uf06b', d: 'Hediyelik.' },
  vikinggemi: { n: 'Viking gemisi maketi', ic: '\uf21a', d: 'Hediyelik.' },
  porselen: { n: 'Mavi desenli porselen tabak', ic: '\uf06b', d: 'Hediyelik.' },
  // Brussels
  pralin: { n: 'Belçika pralini', ic: '\uf564', use: { food: 10, energy: 5 }, verb: 'Ye', sfx: 'eat', d: 'İçi dolgulu el yapımı çikolata.' },
  kroket: { n: 'Peynirli kroket', ic: '\uf563', use: { food: 20 }, verb: 'Ye', sfx: 'eat', hot: true },
  waffle: { n: 'Brüksel waffle\'ı', ic: '\uf551', use: { food: 20, energy: 4 }, verb: 'Ye', sfx: 'eat', hot: true, d: 'Dikdörtgen, çıtır waffle; üstünde pudra şekeri.' },
  midye: { n: 'Patatesli midye (moules-frites)', ic: '\ue4c6', use: { food: 48 }, verb: 'Ye', sfx: 'eat', hot: true },
  cikolatakutu: { n: 'Kutu Belçika çikolatası', ic: '\uf06b', use: { food: 18, energy: 6 }, verb: 'Ye', sfx: 'eat', d: 'Hediyelik; istersen kendin yersin.' },
  dantel: { n: 'Brüksel danteli', ic: '\uf06b', d: 'Hediyelik.' },
  mannekenfig: { n: 'Manneken Pis heykelciği', ic: '\uf06b', d: 'Hediyelik.' },
  // Berlin
  berliner: { n: 'Berliner (reçelli çörek)', ic: '\uf564', use: { food: 16, energy: 4 }, verb: 'Ye', sfx: 'eat' },
  brezel: { n: 'Brezel', ic: '\uf563', use: { food: 18 }, verb: 'Ye', sfx: 'eat' },
  currywurst: { n: 'Currywurst', ic: '\uf80f', use: { food: 30 }, verb: 'Ye', sfx: 'eat', hot: true, d: 'Köri soslu dilimlenmiş sosis; Berlin sokak yemeği.' },
  snitzel: { n: 'Şnitzel', ic: '\ue4c6', use: { food: 48 }, verb: 'Ye', sfx: 'eat', hot: true },
  ayi: { n: 'Berlin ayısı heykelciği', ic: '\uf06b', d: 'Hediyelik.' },
  kapimaket: { n: 'Brandenburg Kapısı maketi', ic: '\uf66f', d: 'Hediyelik.' },
  duvartasi: { n: 'Duvar taşı kopyası', ic: '\uf06b', d: 'Hediyelik: Berlin Duvarı\'ndan bir parçanın kopyası.' },
  // Paris
  kruvasan: { n: 'Kruvasan', ic: '\uf564', use: { food: 14, energy: 3 }, verb: 'Ye', sfx: 'eat' },
  krokmosyo: { n: 'Croque-monsieur', ic: '\uf7ec', use: { food: 28 }, verb: 'Ye', sfx: 'eat', hot: true },
  krep: { n: 'Krep', ic: '\uf563', use: { food: 22 }, verb: 'Ye', sfx: 'eat', hot: true },
  kis: { n: 'Kiş (quiche)', ic: '\ue4c6', use: { food: 40 }, verb: 'Ye', sfx: 'eat', hot: true },
  brie: { n: 'Brie peyniri', ic: '\uf7ef', use: { food: 22 }, verb: 'Ye', sfx: 'eat' },
  eyfelmaket: { n: 'Eyfel Kulesi maketi', ic: '\uf06b', d: 'Hediyelik.' },
  bere: { n: 'Bere', ic: '\uf06b', d: 'Hediyelik.' },
  makaron: { n: 'Kutu makaron', ic: '\uf564', use: { food: 14, energy: 5 }, verb: 'Ye', sfx: 'eat', d: 'Hediyelik; istersen kendin yersin.' },
};
/** Shop menus by POI type. Fixed prices come from the specification (su 2, sandviç 4, kahve 3, sıcak yemek 12). */
export const MENUS = {
  cafe: { title: 'Kafe', items: [['kahve', 3], ['su', 2], ['sandvic', 4], ['simit', 2], ['yemek', 12]] },
  kiosk_food: { title: 'Büfe', items: [['su', 2], ['sandvic', 4], ['cikolata', 3], ['simit', 2]] },
  dutyfree: { title: 'Duty Free', items: [['parfum', 45], ['cikolata', 3], ['lokum', 9], ['hediyelik', 6], ['su', 2]] },
};
