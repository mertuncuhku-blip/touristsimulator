// Étoile'deki kafenin işletme kartı ve menüsü (docs/briefs/29: "Business card", docs/briefs/38).
// Cephe (js/world/etoile.js), iç mekân (js/world/cafe_px.js), sipariş akışı (js/flows/cafe_px.js) ve sohbet (world.card.menu) buradan okur.
// Ad uydurmadır (passerose: gülhatmi); gerçek bir işletme, zincir ya da logo değildir. Anlaşmalı gerçek bir işletme ileride yalnızca
// bu kart değiştirilerek eklenir (sponsor alanı doldurulur, "Tanıtım" ibaresi görünür).
// Fiyatlar oyun ekonomisidir: taban fiyat × Paris çarpanı (js/data/cities.js, priceIn). Canlı fiyat değildir.
import { priceIn } from './cities.js';

/**
 * Menü. id: js/gfx/food.js içindeki model anahtarı.  n: Türkçe ad, fr: tahtadaki Fransızca ad, base: şehir çarpanından önceki fiyat.
 * use: bitince toplam etki; yudum ve ısırıklara eşit bölünür.  prep: hazırlanış ('espresso' | 'creme' makinede, 'case' vitrinden, 'juice', 'water').
 * kahve 3, su 2, kruvasan 3, portakal suyu 3,5 taban fiyatları şehirdeki öteki kafelerle aynıdır; ötekiler bu kafeye özeldir.
 */
const PRODUCTS = [
  { id: 'espresso', n: 'Espresso', fr: 'Espresso', base: 2.4, use: { energy: 14 }, verb: 'yudum', prep: 'espresso', sec: 'hot', d: 'Küçük, yoğun; üstünde fındık renkli krema.' },
  { id: 'creme', n: 'Sütlü kahve', fr: 'Café crème', base: 3, use: { energy: 12, water: 6, food: 3 }, verb: 'yudum', prep: 'creme', sec: 'hot', d: 'Çift espresso, köpürtülmüş süt.' },
  { id: 'kruvasan', n: 'Tereyağlı kruvasan', fr: 'Croissant au beurre', base: 3, use: { food: 14, energy: 3 }, verb: 'ısırık', prep: 'case', sec: 'case', d: 'Kat kat, bu sabah pişti.' },
  { id: 'ekler', n: 'Çikolatalı ekler', fr: 'Éclair au chocolat', base: 4, use: { food: 16, energy: 5 }, verb: 'ısırık', prep: 'case', sec: 'case', d: 'İçi kremalı, üstü çikolata kaplı.' },
  { id: 'tart', n: 'Meyveli tart', fr: 'Tartelette aux fruits', base: 4.5, use: { food: 16, energy: 4 }, verb: 'ısırık', prep: 'case', sec: 'case', d: 'Pastacı kreması üstünde taze meyve.' },
  { id: 'makaron', n: 'Makaron (üç adet)', fr: 'Trois macarons', base: 4.5, use: { food: 12, energy: 5 }, verb: 'lokma', prep: 'case', sec: 'case', d: 'Üç renk, üç tat.' },
  { id: 'portakal', n: 'Taze portakal suyu', fr: "Jus d'orange pressé", base: 3.5, use: { water: 25, food: 4 }, verb: 'yudum', prep: 'juice', sec: 'cold', d: 'Sipariş gelince sıkılır.' },
  { id: 'su', n: 'Su', fr: 'Eau minérale', base: 2, use: { water: 35 }, verb: 'yudum', prep: 'water', sec: 'cold', d: 'Bir bardak soğuk su.' },
];

export const CAFE = {
  id: 'px:cafe', scene: 'cafe_px', kind: 'cafe', sub: '', city: 'par', lang: 'fr',
  name: 'Café Passerose', tagline: 'Köşedeki mahalle kafesi',
  // cephe: ad levhası altın yaldız serifli harfler, koyu yeşil zemin; tentede yalnız ad
  sign: { text: 'Café Passerose', sub: 'Café · Pâtisserie', font: 'serif', fg: '#f0d9a0', bg: '#12382c', mark: null },
  awning: { text: 'Passerose', fg: '#f6ead0', bg: '#9c2430' },
  glass: ['Petit déjeuner', 'Pâtisserie maison', 'Café · Thé · Chocolat'],        // vitrin camındaki küçük yazılar
  palette: { wall: '#e6d8bb', wall2: '#4a2a18', floor: 'tile', floorTint: '#ffffff', accent: '#8a1f2c', wood: '#4a2a18', metal: '#b38c48', fabric: '#8a1f2c', facade: '#1b5442' },
  mood: 'warm', size: 'm',
  menu: PRODUCTS.map(p => ({ ...p, price: priceIn('par', p.base), tag: p.id === 'creme' || p.id === 'kruvasan' ? 'özel' : '' })),
  specials: ['creme', 'kruvasan'],
  staff: [{ role: 'barista', actor: 'barista' }],     // Élise (js/data/talk/barista.js, js/data/actors.js)
  hours: [0, 24], fee: 0, music: 'cafe', sponsor: null, custom: null,
};
export const productOf = id => CAFE.menu.find(p => p.id === id) || null;
export const SECTIONS = [['hot', 'Kahveler', 'Boissons chaudes'], ['case', 'Vitrinden', 'Pâtisseries'], ['cold', 'Soğuk içecekler', 'Boissons fraîches']];
