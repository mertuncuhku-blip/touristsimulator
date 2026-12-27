// The cities: what differs from one to the next (language of the made-up business names, price level, local food)
// and what each kind of place sells. Businesses never carry real brand names: their names are generated here.
// Prices are the game's economy (docs/SPEC.md gives the base: water 2, sandwich 4, coffee 3, hot meal 12).
import { hash } from '../core/util.js';

export const CITY = {
  ams: { code: 'AMS', name: 'Amsterdam', acc: "Amsterdam'ı", loc: "Amsterdam'da", country: 'Hollanda', lang: 'nl', price: 1.15, scene: 'ams_centrum', spawn: 'station',
    sweet: 'stroopwafel', snack: 'bitterbal', street: 'haring', dish: 'pankek', cheese: 'peynir', gifts: ['degirmen', 'lale', 'sabo'] },
  cph: { code: 'CPH', name: 'Kopenhag', acc: "Kopenhag'ı", loc: "Kopenhag'da", country: 'Danimarka', lang: 'da', price: 1.3, scene: 'cph_centrum',
    sweet: 'wienerbrod', snack: 'frikadelle', street: 'polse', dish: 'smorrebrod', gifts: ['denizkizi', 'vikinggemi', 'porselen'] },
  bru: { code: 'BRU', name: 'Brüksel', acc: "Brüksel'i", loc: "Brüksel'de", country: 'Belçika', lang: 'fr', price: 1.05, scene: 'bru_centre',
    sweet: 'pralin', snack: 'kroket', street: 'waffle', dish: 'midye', gifts: ['cikolatakutu', 'dantel', 'mannekenfig'] },
  ber: { code: 'BER', name: 'Berlin', acc: "Berlin'i", loc: "Berlin'de", country: 'Almanya', lang: 'de', price: 1, scene: 'ber_mitte',
    sweet: 'berliner', snack: 'brezel', street: 'currywurst', dish: 'snitzel', gifts: ['ayi', 'kapimaket', 'duvartasi'] },
  par: { code: 'CDG', name: 'Paris', acc: "Paris'i", loc: "Paris'te", country: 'Fransa', lang: 'fr', price: 1.25, scene: 'par_louvre',
    sweet: 'kruvasan', snack: 'krokmosyo', street: 'krep', dish: 'kis', cheese: 'brie', gifts: ['eyfelmaket', 'bere', 'makaron'] },
};
export const cityOf = code => CITY[code] || null;
/** Short names of the districts (scenes) a city is split into. */
export const DISTRICT = { ams_centrum: 'Centrum', ams_museum: 'Museumplein', cph_centrum: 'Indre By', bru_centre: 'Merkez', ber_mitte: 'Mitte', par_louvre: 'Louvre – Les Halles', par_eiffel: 'Eyfel – Trocadéro', par_etoile: 'Étoile – Zafer Takı' };      // [px:etoile]
/** Tram lines that join the districts of a city: [scene, stop key, stop name, minutes along the line]. */
/** City transit lines (tram, metro): [scene, stop key, name, minutes from the first stop]. A ride between two stops takes the difference. */
export const TRAMS = {
  ams: [['ams_centrum', 'tram_cs', 'Centraal', 0], ['ams_centrum', 'tram_dam', 'Dam', 4], ['ams_museum', 'tram_rijks', 'Rijksmuseum', 14], ['ams_museum', 'tram_mplein', 'Museumplein', 17]],
  cph: [['cph_centrum', 'metro_gs', 'Gammel Strand', 0], ['cph_centrum', 'metro_kn', 'Kongens Nytorv', 2], ['cph_centrum', 'metro_mk', 'Marmorkirken', 4]],
  bru: [['bru_centre', 'metro_rogier', 'Rogier (City2)', 0], ['bru_centre', 'metro_brouck', 'De Brouckère', 2], ['bru_centre', 'metro_bourse', 'Bourse', 4], ['bru_centre', 'metro_gare', 'Gare Centrale', 6]],
  ber: [['ber_mitte', 'u_btor', 'Brandenburger Tor', 0], ['ber_mitte', 'u_linden', 'Unter den Linden', 2], ['ber_mitte', 'u_stadtmitte', 'Stadtmitte', 5], ['ber_mitte', 'u_potsdamer', 'Potsdamer Platz', 9]],
  par: [['par_louvre', 'm_halles', 'Les Halles', 0], ['par_louvre', 'm_pontneuf', 'Pont Neuf', 3], ['par_louvre', 'm_palais', 'Palais Royal – Musée du Louvre', 5], ['par_etoile', 'm_etoile', 'Charles de Gaulle – Étoile', 14], ['par_eiffel', 'm_troc', 'Trocadéro', 21], ['par_eiffel', 'm_champ', 'Champ de Mars – Tour Eiffel', 25]],      // [px:etoile] Charles de Gaulle – Étoile
};
/** Trains between the five cities: [price in euro (game economy), minutes]. Durations follow today's usual rail journeys, rounded. */
const RAIL = { 'ams-bru': [30, 120], 'ams-par': [55, 200], 'ams-ber': [60, 380], 'ams-cph': [85, 660], 'bru-par': [40, 85], 'ber-bru': [70, 420], 'bru-cph': [95, 780], 'ber-par': [90, 490], 'ber-cph': [65, 420], 'cph-par': [110, 840] };
/** Where a scene the player is not in lies, and how to get back: "Centrum bölgesinde: tramvayla dön" or "Amsterdam'da (Centrum): trenle dön". */
export function awayText(scene, here) {
  const k = (scene || '').split('_')[0], d = DISTRICT[scene] || 'öbür';
  return CITY[k] && k !== here ? `${CITY[k].loc} (${d}): trenle dön` : `${d} bölgesinde: ${k === 'ams' ? 'tramvayla' : 'metroyla'} dön`;
}
export function railTrip(a, b) { const r = RAIL[[a, b].sort().join('-')]; return r ? { price: r[0], mins: r[1] } : null; }
export const cityByAirport = code => Object.keys(CITY).find(k => CITY[k].code === code) || null;
/** A base price at this city's price level, to the nearest half euro. */
export const priceIn = (city, base) => Math.max(0.5, Math.round(base * (CITY[city]?.price || 1) * 2) / 2);

// ---------------------------------------------------------------- hotels (fixed by the specification, the same in every city)
export const HOTEL = {
  h: { tier: 'hostel', label: 'Hostel', price: 25, text: 'Ortak yatakhane, dolap, ortak duş.' },
  s: { tier: 'standard', label: 'Standart otel', price: 65, text: 'Çift kişilik oda, özel banyo.' },
  l: { tier: 'luxury', label: 'Lüks otel', price: 150, text: 'Süit, oturma köşesi, mermer banyo, şehir manzarası.' },
};
HOTEL.b = HOTEL.s;
export const BREAKFAST = 9;        // hotel breakfast: food +45, water +15
/** Shifts worked inside a building (fixed by the specification): pay on completion, hours of game time, steps, when a shift may start. */
export const SHIFT = {
  cafe: { n: 'Kafe vardiyası', pay: 30, hours: 2, steps: 5, open: [7, 21], meal: 30, mealText: 'personel sandviçi' },
  depot: { n: 'Depo vardiyası', pay: 45, hours: 3, steps: 6, open: [0, 24], meal: 0, mealText: '' },
  hotel: { n: 'Otel vardiyası', pay: 40, hours: 3, steps: 4, open: [8, 20], meal: 30, mealText: 'personel yemeği' },
};

// ---------------------------------------------------------------- what a place is called in Turkish and what it sells
export const KIND_LABEL = {
  cafe: { '': 'Kafe', b: 'Kafe' }, food: { r: 'Restoran', c: 'Lokanta', f: 'Büfe', b: 'Fırın' }, market: { '': 'Market', s: 'Market' },
  shop: { '': 'Dükkân', g: 'Hediyelik eşya', e: 'Elektronik', f: 'Giyim' }, hotel: { h: 'Hostel', s: 'Otel', l: 'Lüks otel', b: 'Pansiyon' },
  rental: { k: 'Bisiklet kiralama', t: 'Tekne kiralama', c: 'Araç kiralama' }, sight: { '': 'Müze · gezi yeri' },
};
export const kindLabel = (c, k) => (KIND_LABEL[c] || {})[k || ''] || (KIND_LABEL[c] || {})[''] || 'Mekân';

/** Menu of a place: [[itemId, price], ...] at the city's price level, or null when the place sells nothing yet. */
export function menuOf(city, c, k) {
  const C = CITY[city] || {}, opt = (id, base) => (id ? [[id, base]] : []);      // local specialities, where the city has them
  let base = null;
  if (c === 'cafe') base = k === 'b' ? [['kahve', 3], ['cay', 2.5], ['meyvesuyu', 3.5], ['su', 2], ['tost', 5], ...opt(C.snack, 5.5), ['corba', 6]]
    : [['kahve', 3], ['cay', 2.5], ['meyvesuyu', 3.5], ['su', 2], ['tost', 5], ['turta', 4.5], ...opt(C.sweet, 3)];
  else if (c === 'food') base = k === 'f' ? [['patat', 4], ['sandvic', 4], ...opt(C.street, 4.5), ['su', 2]]
    : k === 'b' ? [['ekmek', 2], ['sandvic', 4], ['turta', 4.5], ...opt(C.sweet, 3), ['kahve', 3]]
    : k === 'c' ? [['sandvic', 4], ['corba', 6], ['tost', 5], ...opt(C.street, 4.5), ['su', 2], ['kahve', 3]]
    : [['yemek', 12], ['corba', 6], ...opt(C.dish, 9), ['su', 2], ['kahve', 3]];
  else if (c === 'market') base = [['su', 2], ['sandvic', 4], ['elma', 1], ['ekmek', 2], ...opt(C.cheese, 4.5), ['cikolata', 3], ...opt(C.sweet, 3), ['meyvesuyu', 3]];
  else if (c === 'court') base = [['yemek', 12], ['corba', 6], ...opt(C.dish, 9), ['patat', 4], ['tost', 5], ['su', 2], ['meyvesuyu', 3.5], ['kahve', 3]];      // a mall's food court
  else if (c === 'perfume') base = [['parfum', 45], ['deodorant', 6]];
  else if (c === 'shop' && k === 'e') base = [['sarjaleti', 15], ['powerbank', 25]];
  else if (c === 'shop' && k !== 'f') base = [['kartpostal', 2], ['magnet', 6], ...(C.gifts || []).map((id, i) => [id, [9, 7, 5][i] || 6]), ['cikolata', 3], ['su', 2]];
  return base && base.map(([id, b]) => [id, priceIn(city, b)]);
}

// ---------------------------------------------------------------- made-up names
// One table per language: nouns with their article, adjectives, and the patterns for each kind of place ({N} = the name).
const WORDS = {
  nl: {
    nouns: [['De', 'Fiets'], ['De', 'Tulp'], ['De', 'Brug'], ['De', 'Zwaan'], ['De', 'Leeuw'], ['De', 'Molen'], ['De', 'Lantaarn'], ['Het', 'Anker'], ['De', 'Gracht'], ['De', 'Sluis'],
      ['De', 'Boom'], ['Het', 'Huis'], ['De', 'Kat'], ['De', 'Visser'], ['De', 'Gevel'], ['De', 'Bel'], ['De', 'Reiger'], ['Het', 'Raam'], ['De', 'Klomp'], ['De', 'Haring'],
      ['De', 'Steeg'], ['De', 'Zeeman'], ['De', 'Bakker'], ['De', 'Toren'], ['De', 'Boot'], ['Het', 'Schip'], ['De', 'Ster'], ['De', 'Maan'], ['De', 'Zon'], ['De', 'Roos'],
      ['De', 'Linde'], ['Het', 'Wiel'], ['De', 'Sleutel'], ['De', 'Kroon'], ['De', 'Ooievaar'], ['De', 'Meeuw'], ['De', 'Kade'], ['Het', 'Pakhuis']],
    adj: ['Gouden', 'Zilveren', 'Koperen', 'Houten', 'Blauwe', 'Rode', 'Witte', 'Zwarte', 'Groene', 'Gele', 'Oude', 'Kleine', 'Jonge', 'Vrolijke', 'Stille', 'Hoge', 'Dansende', 'Lachende', 'Dappere', 'Wijze'],
    pat: {
      cafe: { '': ['Café {N}', 'Koffiehuis {N}', 'Espressobar {N}', 'Koffie & Thee {N}'], b: ['Bruin Café {N}', 'Eetcafé {N}', 'Café {N}'] },
      food: { r: ['Restaurant {N}', 'Eethuis {N}', 'Bistro {N}', 'Pannenkoekenhuis {N}'], c: ['Lunchroom {N}', 'Broodjeszaak {N}', 'Eetcafé {N}'], f: ['Snackbar {N}', 'Patatzaak {N}'], b: ['Bakkerij {N}', 'Banketbakker {N}'] },
      hotel: { s: ['Hotel {N}', 'Stadshotel {N}', 'Grachtenhotel {N}'], h: ['Hostel {N}', 'Jeugdherberg {N}'], l: ['Grand Hotel {N}', 'Hotel Residentie {N}'], b: ['Pension {N}', 'Logement {N}'] },
      shop: { '': ['Winkel {N}', 'Boekhandel {N}', 'Antiek {N}'], g: ['Souvenirs {N}', 'Cadeauwinkel {N}', 'Bloemenwinkel {N}'], e: ['Elektronica {N}'], f: ['Boetiek {N}', 'Modehuis {N}', 'Kledingwinkel {N}'] },
      market: { '': ['Supermarkt {N}', 'Buurtsuper {N}', 'Kaaswinkel {N}', 'Delicatessen {N}'] },
      rental: { k: ['Fietsverhuur {N}'], t: ['Bootverhuur {N}'], c: ['Autoverhuur {N}'] },
    },
  },
  // Danish: [article, noun, noun in its definite form]; adjectives in the definite form
  da: {
    nouns: [['Den', 'Cykel', 'Cyklen'], ['Den', 'Svane', 'Svanen'], ['Den', 'Løve', 'Løven'], ['Det', 'Anker', 'Ankeret'], ['Den', 'Havfrue', 'Havfruen'], ['Det', 'Skib', 'Skibet'], ['Den', 'Måge', 'Mågen'],
      ['Den', 'Stjerne', 'Stjernen'], ['Den', 'Sol', 'Solen'], ['Den', 'Måne', 'Månen'], ['Den', 'Rose', 'Rosen'], ['Den', 'Krone', 'Kronen'], ['Det', 'Tårn', 'Tårnet'], ['Den', 'Bro', 'Broen'],
      ['Den', 'Havn', 'Havnen'], ['Den', 'Fisker', 'Fiskeren'], ['Den', 'Bager', 'Bageren'], ['Den', 'Kat', 'Katten'], ['Det', 'Hus', 'Huset'], ['Den', 'Nøgle', 'Nøglen'], ['Den', 'Klokke', 'Klokken'],
      ['Den', 'Sømand', 'Sømanden'], ['Den', 'Lygte', 'Lygten'], ['Den', 'Kanal', 'Kanalen'], ['Den', 'Stork', 'Storken'], ['Den', 'Sild', 'Silden'], ['Det', 'Æble', 'Æblet'], ['Den', 'Bøg', 'Bøgen'],
      ['Det', 'Hjørne', 'Hjørnet'], ['Den', 'Viking', 'Vikingen']],
    adj: ['Gyldne', 'Røde', 'Blå', 'Hvide', 'Sorte', 'Grønne', 'Gule', 'Gamle', 'Lille', 'Glade', 'Stille', 'Høje', 'Kloge', 'Tapre', 'Dansende', 'Leende'],
    pat: {
      cafe: { '': ['Café {N}', 'Kaffebar {N}', 'Kaffehus {N}'], b: ['Værtshus {N}', 'Bodega {N}', 'Café {N}'] },
      food: { r: ['Restaurant {N}', 'Spisehus {N}', 'Bistro {N}', 'Smørrebrød {N}'], c: ['Frokoststue {N}', 'Spisested {N}'], f: ['Pølsevogn {N}', 'Grillbar {N}'], b: ['Bageri {N}', 'Konditori {N}'] },
      hotel: { s: ['Hotel {N}', 'Byhotel {N}'], h: ['Hostel {N}', 'Vandrehjem {N}'], l: ['Grand Hotel {N}', 'Hotel Residens {N}'], b: ['Pension {N}', 'Gæstehus {N}'] },
      shop: { '': ['Butik {N}', 'Boghandel {N}', 'Antik {N}'], g: ['Souvenir {N}', 'Gavebutik {N}', 'Blomster {N}'], e: ['Elektronik {N}'], f: ['Modehus {N}', 'Tøjbutik {N}'] },
      market: { '': ['Supermarked {N}', 'Købmand {N}', 'Delikatesse {N}'] },
      rental: { k: ['Cykeludlejning {N}'], t: ['Bådudlejning {N}'], c: ['Biludlejning {N}'] },
    },
  },
  // German: [gender, noun]; adjective stems take the strong ending of the noun's gender ("Goldener Löwe", "Goldene Rose", "Goldenes Schiff")
  de: {
    nouns: [['m', 'Löwe'], ['m', 'Bär'], ['m', 'Adler'], ['m', 'Hirsch'], ['m', 'Stern'], ['m', 'Mond'], ['f', 'Sonne'], ['f', 'Rose'], ['f', 'Linde'], ['f', 'Eiche'], ['f', 'Krone'], ['f', 'Brücke'],
      ['f', 'Laterne'], ['f', 'Glocke'], ['n', 'Tor'], ['n', 'Schiff'], ['n', 'Haus'], ['n', 'Rad'], ['n', 'Ross'], ['m', 'Turm'], ['m', 'Anker'], ['m', 'Schwan'], ['m', 'Fuchs'], ['m', 'Schlüssel'],
      ['m', 'Brunnen'], ['m', 'Bäcker'], ['m', 'Kiez'], ['f', 'Ecke'], ['m', 'Hof'], ['f', 'Mühle']],
    adj: ['Golden', 'Silbern', 'Rot', 'Blau', 'Weiß', 'Schwarz', 'Grün', 'Gelb', 'Alt', 'Klein', 'Fröhlich', 'Still', 'Wild', 'Bunt', 'Kühn', 'Klug'],
    pat: {
      cafe: { '': ['Café {N}', 'Kaffeehaus {N}', 'Kaffeerösterei {N}'], b: ['Kneipe {N}', 'Eckkneipe {N}', 'Café {N}'] },
      food: { r: ['Restaurant {N}', 'Gasthaus {N}', 'Wirtshaus {N}', 'Bistro {N}'], c: ['Imbiss {N}', 'Mittagstisch {N}'], f: ['Imbiss {N}', 'Grill {N}'], b: ['Bäckerei {N}', 'Konditorei {N}'] },
      hotel: { s: ['Hotel {N}', 'Stadthotel {N}'], h: ['Hostel {N}', 'Jugendherberge {N}'], l: ['Grand Hotel {N}', 'Hotel Residenz {N}'], b: ['Pension {N}', 'Gästehaus {N}'] },
      shop: { '': ['Laden {N}', 'Buchhandlung {N}', 'Antiquitäten {N}'], g: ['Souvenirs {N}', 'Geschenke {N}', 'Blumen {N}'], e: ['Elektronik {N}'], f: ['Modehaus {N}', 'Boutique {N}'] },
      market: { '': ['Supermarkt {N}', 'Kiezmarkt {N}', 'Feinkost {N}'] },
      rental: { k: ['Fahrradverleih {N}'], t: ['Bootsverleih {N}'], c: ['Autovermietung {N}'] },
    },
  },
  // French: [article, noun, gender]; adjectives follow the noun as [masculine, feminine]
  fr: {
    nouns: [['Le', 'Lion', 'm'], ['Le', 'Coq', 'm'], ['Le', 'Pont', 'm'], ['Le', 'Jardin', 'm'], ['Le', 'Soleil', 'm'], ['Le', 'Cygne', 'm'], ['Le', 'Chapeau', 'm'], ['Le', 'Phare', 'm'], ['Le', 'Clocher', 'm'],
      ['Le', 'Cheval', 'm'], ['Le', 'Bouquet', 'm'], ['Le', 'Panier', 'm'], ['Le', 'Renard', 'm'], ['Le', 'Tilleul', 'm'], ['La', 'Rose', 'f'], ['La', 'Lune', 'f'], ['La', 'Fontaine', 'f'], ['La', 'Cloche', 'f'],
      ['La', 'Clef', 'f'], ['La', 'Lanterne', 'f'], ['La', 'Colombe', 'f'], ['La', 'Table', 'f'], ['La', 'Maison', 'f'], ['La', 'Plume', 'f'], ['La', 'Couronne', 'f'], ['La', 'Péniche', 'f'],
      ["L'", 'Étoile', 'f'], ["L'", 'Ancre', 'f'], ["L'", 'Oiseau', 'm'], ["L'", 'Hirondelle', 'f']],
    adj: [['Noir', 'Noire'], ['Blanc', 'Blanche'], ['Vert', 'Verte'], ['Bleu', 'Bleue'], ['Rouge', 'Rouge'], ['Doré', 'Dorée'], ["d'Or", "d'Or"], ['Gourmand', 'Gourmande'], ['Joyeux', 'Joyeuse'],
      ['Tranquille', 'Tranquille'], ['Royal', 'Royale'], ['Fleuri', 'Fleurie'], ['Gris', 'Grise'], ['Enchanté', 'Enchantée'], ['Fidèle', 'Fidèle'], ['Voyageur', 'Voyageuse']],
    pat: {
      cafe: { '': ['Café {N}', 'Salon de Thé {N}', '{N}'], b: ['Bar {N}', 'Brasserie {N}', 'Café {N}'] },
      food: { r: ['Restaurant {N}', 'Bistrot {N}', 'Brasserie {N}', 'Auberge {N}'], c: ['Crêperie {N}', 'Comptoir {N}'], f: ['Friterie {N}', 'Snack {N}'], b: ['Boulangerie {N}', 'Pâtisserie {N}'] },
      hotel: { s: ['Hôtel {N}'], h: ['Auberge de Jeunesse {N}', 'Hostel {N}'], l: ['Grand Hôtel {N}', 'Hôtel Palace {N}'], b: ['Pension {N}', "Chambres d'Hôtes {N}"] },
      shop: { '': ['Boutique {N}', 'Librairie {N}', 'Antiquités {N}'], g: ['Souvenirs {N}', 'Cadeaux {N}', 'Fleuriste {N}'], e: ['Électronique {N}'], f: ['Maison de Mode {N}', 'Prêt-à-Porter {N}', 'Boutique {N}'] },
      market: { '': ['Supérette {N}', 'Épicerie {N}', 'Fromagerie {N}', 'Épicerie Fine {N}'] },
      rental: { k: ['Location de Vélos {N}'], t: ['Location de Bateaux {N}'], c: ['Location de Voitures {N}'] },
    },
  },
};
/** How a noun and an optional adjective become a name in each language. */
const MAKE = {
  nl: (n, a) => (a ? `${n[0]} ${a} ${n[1]}` : `${n[0]} ${n[1]}`),
  da: (n, a) => (a ? `${n[0]} ${a} ${n[1]}` : n[2]),
  de: (n, a) => (a ? `${a}${{ m: 'er', f: 'e', n: 'es' }[n[0]]} ${n[1]}` : n[1]),
  fr: (n, a) => { const art = n[0].endsWith("'") ? n[0] : n[0] + ' '; return a ? `${art}${n[1]} ${a[n[2] === 'f' ? 1 : 0]}` : art + n[1]; },
};
/** A stable made-up name for place number `i` of a district. Short enough for a shop sign. */
export function placeName(lang, c, k, i, salt = '') {
  const L = WORDS[lang] ? lang : 'nl', W = WORDS[L], h = hash(salt + ':' + c + ':' + i), pats = (W.pat[c] || {})[k || ''] || (W.pat[c] || {})[''] || ['{N}'];
  const noun = W.nouns[h % W.nouns.length], adj = W.adj[(h >>> 8) % W.adj.length];
  const style = (h >>> 16) % 4, N = MAKE[L](noun, style === 0 ? null : adj);
  return pats[(h >>> 20) % pats.length].replace('{N}', N);
}

// ---------------------------------------------------------------- map links
/** Local metres -> latitude and longitude, from a district's origin. */
export function toLatLng(origin, x, z) {
  return { lat: origin.lat - z / 110574, lng: origin.lng + x / (111320 * Math.cos(origin.lat * Math.PI / 180)) };
}
/** A plain link that opens the real place in Google Maps (search by name near the coordinates). */
export function mapsUrl(origin, x, z, name, cityName) {
  const p = toLatLng(origin, x, z), q = name ? `${name}, ${cityName || ''}` : `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
/** A plain link that opens the real walking route between two points of the district in Google Maps. */
export function routeUrl(origin, x0, z0, x1, z1) {
  const a = toLatLng(origin, x0, z0), b = toLatLng(origin, x1, z1), f = p => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${f(a)}&destination=${f(b)}&travelmode=walking`;
}
