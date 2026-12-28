// Bölgelerin kişileri: kim, hangi beden, nerede, ne yapar. Yalnızca veri; davranışlar js/game/actors.js içindedir (`routine` adıyla).
//
//   id        eşsiz ad (sohbet belleği de bu adla tutulur: değiştirmeyin)
//   human     js/gfx/human/cast.js içindeki ad;  look  başka renk giysi (cast.js "looks", 1'den);  seed  kişiye özgü küçük farklar (göz kırpma, bekleme klibi)
//   role      sohbet metninin adı (js/data/talk/index.js: guide, traveller, barista); boşsa kişiyle konuşulmaz
//   profile   { name, age, job, from, languages, personality, greeting, knows }
//   pace      yürüme hızı (m/sn);  q  en düşük kalite düzeyi (0 düşük, 1 orta, 2 yüksek): zayıf telefonda daha az kişi
//   routine   guide | traveller | guest | passer | stand   ve o davranışın kendi alanları (aşağıda)
//
// Rehberin kısa sözleri sohbet metnindeki doğrulanmış bilgilerden alındı (js/data/talk/guide.js, js/data/etoile.js `sights`).
import { ETOILE } from './etoile.js';
import guide from './talk/guide.js';
import traveller from './talk/traveller.js';

const r2 = v => Math.round(v * 100) / 100, who = s => ({ ...s.profile, knows: s.facts });
const D = ETOILE.cafe.door, C = Math.cos(D.rot), S = Math.sin(D.rot);
/** Kafe cephesine göre nokta: s cephe boyunca (doğuya), d cepheden dışarı (m). */
const cafe = (s, d, extra) => ({ x: r2(D.x + s * C + d * S), z: r2(D.z - s * S + d * C), ...extra });
const M = ETOILE.metro, T = ETOILE.spots.traveller, toArc = p => r2(Math.atan2(-p.x, -p.z));
// yoldan geçenlerin yolları (kafe cephesi ekseninde s, d; js/data/etoile.js ile aynı çerçeve)
const line = L => L.map(([s, d]) => cafe(s, d)), WALK = {
  ic: line([[-54, 8], [-20, 6.4], [-17.4, 4.9], [-8.4, 4.9], [0, 6.3], [7.6, 4.9], [14.8, 4.8], [22, 6], [54, 6.4]]),
  dis: line([[-52, 13], [-17, 14.4], [-7.2, 14.6], [4.4, 14.6], [11.6, 14.5], [15.5, 11], [20, 7.8], [54, 7.9]]),
  capraz: line([[-55, 11], [-16.6, 15], [-7, 14.9], [-1.5, 9], [7.4, 4.3], [14.9, 4.2], [24, 4.6], [50, 4.9]]),
};

// Rehberin durduğu yerlerde, oyuncu yakındaysa söylediği kısa sözler (ETOILE.spots.guide sırasıyla)
const TELL = {
  0: ['Bu taş yığınının yapımını 1806\'da Napolyon istedi. Bittiğinde sene 1836\'ydı.', 'Boyu 49,54 metre. Ben her sabah boynumu buna göre ısıtıyorum.'],
  1: ['Şu gruba bak: 1792 Gidişi, herkes La Marseillaise der. François Rude\'ün işi.', 'Kanatlı Zafer gönüllüleri çağırıyor. Ağzı açık, iki yüz yıldır bağırıyor.'],
  3: ['Başını kaldır, tavana bak. Buradan yürüyüp geçenlerin yarısı bunu kaçırıyor.', 'Meçhul Asker 1921\'den beri burada yatıyor. Alev her akşam 18.30\'da tazelenir.'],
  5: ['Bu yüzdeki iki grup Antoine Étex\'in: 1814 Direnişi ve 1815 Barışı.'],
  6: ['Meydandan on iki cadde çıkar. Eski adı da bu yüzden Étoile: Yıldız.'],
  10: ['Bu, 1810 Zaferi. Cortot yaptı; Zafer, Napolyon\'a taç giydiriyor.'],
};

export const ACTORS = {
  par_etoile: [
    // Bastien: anıtın çevresinde dolanır, durur, bakar, gösterir, fotoğraf çeker
    { id: 'guide', role: 'guide', human: 'bastien', seed: 7, profile: who(guide), pace: 1.12, hello: 'wave', routine: 'guide', path: ETOILE.spots.guide.map((p, i) => ({ ...p, say: TELL[i] })), start: 0, talkRadius: 2.2 },
    // Marta: metro çıkışından tekerlekli bavuluyla kafenin terasına yürür, oturur, çizer, kahve içer, sonra geri döner
    { id: 'traveller', role: 'traveller', human: 'marta', seed: 4, profile: who(traveller), pace: 1.08, hello: 'nod', routine: 'traveller', talkRadius: 2.2,
      home: { x: T[0].x, z: T[0].z, yaw: toArc(M) }, way: [T[1], T[2], cafe(-2.2, 5.2), cafe(1.9, 5.0)], seat: { table: 5, side: 'right' }, park: cafe(2.44, 3.31, { yaw: r2(D.rot + Math.PI) }), cup: 'creme', stay: [80, 150], rest: [30, 60] },
    // terasta oturanlar
    { id: 'teras_m', human: 'male_adult_01', seed: 21, routine: 'guest', seat: { table: 3, side: 'right' }, cup: 'espresso', with: 'teras_f', q: 0 },
    { id: 'teras_f', human: 'female_adult_05', look: 3, seed: 33, routine: 'guest', seat: { table: 3, side: 'left' }, cup: 'creme', with: 'teras_m', q: 0 },
    { id: 'teras_t', human: 'male_adult_02', look: 2, seed: 12, routine: 'guest', seat: { table: 1, side: 'left' }, cup: 'espresso', act: 'phone', q: 1 },
    // kafenin önünden geçenler: kaldırımdan ve yaya geçitlerinden (geçitler cepheden 4,1 m ve 14,6 m açıkta)
    { id: 'gecen_a', human: 'male_adult_12', look: 2, seed: 41, routine: 'passer', line: WALK.ic, pace: 1.36, from: 1, q: 0 },
    { id: 'gecen_b', human: 'female_adult_14', look: 1, seed: 52, routine: 'passer', line: WALK.dis, dir: -1, pace: 1.22, from: 6, act: 'call', q: 1 },
    { id: 'gecen_c', human: 'female_adult_15', look: 2, seed: 63, routine: 'passer', line: WALK.capraz, pace: 1.3, from: 0, q: 1 },
    { id: 'gecen_d', human: 'male_adult_07', look: 1, seed: 74, routine: 'passer', line: WALK.ic.map(p => ({ ...p })), dir: -1, pace: 1.18, from: 7, q: 2 },
  ],
};
