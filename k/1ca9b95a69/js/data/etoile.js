// Paris örnek bölgesi (par_etoile): yerlerin konumu. Sözleşme: docs/briefs/34-paris-ornek-bolge.md, madde 6.
// Bütün konumlar bölge koordinatında: metre, +x doğu, +z güney; (0, 0) Zafer Takı'nın merkezi
// (48,873777 K, 2,295037 D; Overture verisindeki yapı izinin ağırlık merkezi). `rot` bir yaw açısıdır (radyan):
// 0 güneye (+z), π/2 doğuya (+x) bakar; oyuncu ve modeller için aynıdır (modelin +Z yüzü o yöne döner).
// Kaynak: tools/etoile/ (Overture Maps, © OpenStreetMap contributors, ODbL). Elle seçilenler aşağıda belirtildi.

const BEARING = 115.6;                         // Champs-Élysées ekseninin pusula açısı (veriden: 115,63°; Grande-Armée 295,59°)
const ROT = Math.PI - BEARING * Math.PI / 180;  // anıtın rotation.y değeri: modelin +Z yüzü (doğu cephesi) Champs-Élysées'ye bakar
const C = Math.cos(ROT), S = Math.sin(ROT), r2 = v => Math.round(v * 100) / 100;

/** Anıtın kendi eksenindeki bir nokta (x: genişlik, +x kuzey ucu; z: derinlik, +z Champs-Élysées yönü) -> bölge koordinatı. */
export function arcToWorld(x, z) { return { x: r2(x * C + z * S), z: r2(-x * S + z * C) }; }
/** Bölge koordinatı -> anıtın kendi ekseni. */
export function worldToArc(x, z) { return { x: r2(x * C - z * S), z: r2(x * S + z * C) }; }
const A = (x, z, extra) => ({ ...arcToWorld(x, z), ...extra });
/** (x, z) noktasından (tx, tz) noktasına bakan yaw. */
const yawTo = (x, z, tx, tz) => r2(Math.atan2(tx - x, tz - z));

// ---- kafe: Champs-Élysées ile rue Arsène-Houssaye köşesindeki yapı (bölge verisinde 319 numaralı şekil),
// kuzey kaldırım. Cephe: (167.3, 41.0) -> (180.6, 47.5), dışa bakan yön güney-güneybatı (Champs-Élysées).
const FA = { ax: 167.3, az: 41.0, bx: 180.6, bz: 47.5 }, FL = Math.hypot(FA.bx - FA.ax, FA.bz - FA.az);
const FT = [(FA.bx - FA.ax) / FL, (FA.bz - FA.az) / FL], FN = [-FT[1], FT[0]];      // cephe boyunca (doğuya), cepheden dışarı
const FM = [(FA.ax + FA.bx) / 2, (FA.az + FA.bz) / 2], OUT = r2(Math.atan2(FN[0], FN[1]));
const front = (s, d) => ({ x: r2(FM[0] + FT[0] * s + FN[0] * d), z: r2(FM[1] + FT[1] * s + FN[1] * d) });

export const ETOILE = {
  district: 'par_etoile',
  origin: { lat: 48.873777, lng: 2.295037 },

  // Zafer Takı: ölçüler metre. Büyük kemer anıtın Z ekseni boyunca (Champs-Élysées <-> Grande-Armée), yan kemer X ekseni boyunca geçer.
  arc: {
    x: 0, z: 0, rot: Math.round(ROT * 1000) / 1000, bearing: BEARING,
    size: { w: 44.82, d: 22.21, h: 49.54 },
    vault: { great: { w: 14.62, h: 29.19 }, side: { w: 8.44, h: 18.68 } },
    // dört ayağın zemindeki izi, anıtın kendi ekseninde [x0, z0, x1, z1] (yürünmez)
    piers: [[7.31, 4.22, 22.41, 11.105], [7.31, -11.105, 22.41, -4.22], [-22.41, 4.22, -7.31, 11.105], [-22.41, -11.105, -7.31, -4.22]],
  },

  // Orta ada: r = zincirli iç halka (anıtın çevresindeki babalar), plaza = yaya döşemesinin yarıçapı, kerb = adanın kenarı
  // (dış baba halkası); döner kavşağın taşıt yolu kerb ile road arasındadır.
  island: { r: 56.4, chain: 39.7, plaza: 45, kerb: 56.4, road: 82.5 },

  // Anıtın altındaki Meçhul Asker Anıtı (anıt ekseninde): levha ve çevresindeki zincirli alan; üstüne çıkılmaz.
  tomb: { ...A(0, 7.6), slab: { w: 2.4, d: 4.6 }, fence: { w: 7.0, d: 8.2 }, flame: A(0, 4.6) },

  cafe: {
    building: 319,                                   // data.b içindeki sıra; e2e testi konumla doğrular
    front: FA,                                       // cephe çizgisi (A batı ucu, B doğu ucu)
    door: { ...front(0, 0), rot: OUT },              // kapının eşiği, cephe üzerinde; rot dışarıya (sokağa) bakar
    stand: { ...front(0, 1.4), rot: OUT },           // kapının önünde durulan nokta (POI ve kafeden çıkınca oyuncunun yeri)
    // teras: masa merkezleri; rot sokağa bakar (sandalyeler Paris usulü yan yana, yüzü caddeye)
    terrace: [-5.7, -3.5, 3.5, 5.7].flatMap(s => [1.5, 3.4].map(d => ({ ...front(s, d), rot: OUT }))),
    // vitrinden görünen salonun resmi (tools/etoile/vitrin.mjs çeker): göz sokakta, kapının önünde; z: resim düzlemi (camın arkası), kat: ön ve orta sıranın düzlemi, bar: vitrinin ve tezgâhın ön yüzü. Kapının ekseninde, metre
    glass: { eye: [0, 1.6, 3.2], z: -0.36, x: 4.5, h: 3.4, back: -7.1, cut: [-2.1, -4.4], kat: [-0.86, -2.75], bar: { z: -4.9, x: -0.6, x1: 0.78, y: 1.32, y1: 1.1 } },
    poi: { id: 'px:cafe', t: 'cafe_px', to: 'cafe_px' },   // kapı POI'si: data.to = 'cafe_px' (iç mekân: brif 38)
  },

  // Passage du Souvenir: kaldırımdaki iki merdiven ağzı ve adadaki iki çıkış. `to` öteki ucun id'sidir.
  // (x, z) merdivenin başında durulan nokta; `stair` merdiven kuyusunun ekseni: üst ucu ve iniş yönü (yaw).
  underpass: [
    { id: 'champs', n: 'Champs-Élysées kaldırımı', x: 103.5, z: 26.9, to: 'isle_e', stair: { x: 102.1, z: 26.2, rot: yawTo(102.1, 26.2, 95.4, 23.0) } },
    { id: 'isle_e', n: 'Zafer Takı (ada)', ...A(28.1, 4.0), to: 'champs', stair: { ...A(28.1, 5.4), rot: r2(Math.atan2(S, C)) } },
    { id: 'armee', n: 'Grande-Armée kaldırımı', x: -80.7, z: -58.2, to: 'isle_w', stair: { x: -79.3, z: -57.5, rot: yawTo(-79.3, -57.5, -73.1, -54.3) } },
    { id: 'isle_w', n: 'Zafer Takı (ada)', ...A(28.1, -4.0), to: 'armee', stair: { ...A(28.1, -5.4), rot: r2(Math.atan2(-S, -C)) } },
  ],

  // İstasyonun yüzeydeki üç merdiveni (haritadaki yer altına inen basamaklar; üst uç ve iniş yönü). İçine girilmez.
  stations: [
    { id: 'champs', n: 'Champs-Élysées', x: 140.4, z: 31.5, rot: yawTo(140.4, 31.5, 149.1, 35.5) },
    { id: 'friedland', n: 'Avenue de Friedland', x: 133.8, z: -30.3, rot: yawTo(133.8, -30.3, 141.2, -31.5) },
    { id: 'armee', n: 'Avenue de la Grande Armée', x: -130.2, z: -27.5, rot: yawTo(-130.2, -27.5, -137.9, -31.0) },
  ],

  // Metro çıkışı: Champs-Élysées'nin kuzey kaldırımı (durak anahtarı m_etoile). rot: çıkınca bakılan yön (Zafer Takı).
  metro: { x: 138.7, z: 29.6, rot: yawTo(138.7, 29.6, 0, 0), key: 'm_etoile' },

  spots: {
    // rehber / sokak fotoğrafçısı: anıtın çevresinde ve büyük kemerin altında bir tur (zincirli halkanın içinde).
    // wait: saniye durur; look: baktığı nokta (y metre).
    guide: [
      A(0, 27, { wait: 6, look: { ...arcToWorld(0, 11), y: 30 } }),
      A(13, 19, { wait: 8, look: { ...arcToWorld(14.4, 11), y: 9 } }),      // La Marseillaise'in önü
      A(5.4, 13), A(5.4, 1, { wait: 5, look: { ...arcToWorld(0, 0), y: 29 } }),   // tonozun altı: yukarı, kasetlere
      A(5.4, -13), A(13, -19, { wait: 6, look: { ...arcToWorld(14.4, -11), y: 9 } }),
      A(0, -27, { wait: 5, look: { ...arcToWorld(0, -11), y: 30 } }),
      A(-13, -19), A(-5.4, -13), A(-5.4, 13),
      A(-13, 19, { wait: 8, look: { ...arcToWorld(-14.4, 11), y: 9 } }),     // Le Triomphe de 1810'un önü
    ],
    // yolcu: metro çıkışından kafe terasına
    traveller: [{ x: 139.5, z: 38.0 }, { x: 152, z: 42.5 }, { x: 163, z: 45.6 }, { x: 170.6, z: 47.4 }, { ...front(-3.5, 2.2), sit: true }],
    // fotoğraf noktaları (rot: bakış yönü)
    photo: [
      { id: 'champs150', x: 144.8, z: 45.0, rot: yawTo(144.8, 45.0, 0, 0), note: "Champs-Élysées kaldırımından, 150 m" },
      { id: 'ucceyrek60', ...A(24, 44), rot: yawTo(arcToWorld(24, 44).x, arcToWorld(24, 44).z, 0, 0), note: 'Doğu cephesi ve kuzey yan yüz, 50 m (ada, iki baba halkasının arası)' },
      { id: 'marseillaise', ...A(14.4, 17.5), rot: yawTo(arcToWorld(14.4, 17.5).x, arcToWorld(14.4, 17.5).z, arcToWorld(14.4, 11).x, arcToWorld(14.4, 11).z), note: 'La Marseillaise ayağının dibi' },
      { id: 'tonoz', ...A(5.2, 0), rot: yawTo(arcToWorld(5.2, 0).x, arcToWorld(5.2, 0).z, 0, 0), note: 'Büyük tonozun altı' },
      { id: 'armee', ...A(-10, -34), rot: yawTo(arcToWorld(-10, -34).x, arcToWorld(-10, -34).z, 0, 0), note: 'Batı cephesi (Grande-Armée tarafı)' },
    ],
  },

  // Anıtın üzerindeki eserler: anıt ekseninde konum (y: bakılacak yükseklik). Metinler kısa ve doğrulanabilir bilgilerdir.
  sights: [
    { id: 'depart', n: 'Le Départ de 1792 (La Marseillaise)', at: [14.4, 11.1, 9], stand: A(14.4, 16.5),
      d: "François Rude'ün yontu grubu (1833–1836): kanatlı Zafer, gönüllüleri savaşa çağırır. Doğu cephesinde, Champs-Élysées'den bakınca sağdaki ayakta." },
    { id: 'triomphe', n: 'Le Triomphe de 1810', at: [-14.4, 11.1, 9], stand: A(-14.4, 16.5),
      d: "Jean-Pierre Cortot'nun yontu grubu: Zafer, Napolyon'a taç giydirir. Doğu cephesinde, soldaki ayakta." },
    { id: 'resistance', n: 'La Résistance de 1814', at: [-14.4, -11.1, 9], stand: A(-14.4, -16.5),
      d: "Antoine Étex'in yontu grubu: 1814 işgaline karşı direniş. Batı cephesinde, Grande-Armée'den bakınca sağdaki ayakta." },
    { id: 'paix', n: 'La Paix de 1815', at: [14.4, -11.1, 9], stand: A(14.4, -16.5),
      d: "Antoine Étex'in yontu grubu: 1815 barışı. Batı cephesinde, soldaki ayakta." },
  ],
};
