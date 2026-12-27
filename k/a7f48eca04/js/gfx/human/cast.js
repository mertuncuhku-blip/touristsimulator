// Oyuncu kadrosu: oyundaki ad -> avatar dosyası (assets/models/people/). Kaynak, yaş ve görüntüler: docs/OYUNCULAR.md
//   avatar  model dosyası;  sex  klip kitaplığı (m | f);  idles  ayakta bekleme klipleri;  mood  durağan yüz ifadesi;  scale  boy çarpanı
//   street  sokak kalabalığında kullanılır (street.js);  looks  aynı kişinin başka renk giysileri: üst ve alt giysinin istenen ortalama rengi
//           (createHuman(ad, { look: 1.. }); bölgeler dosyada işlidir: tools/assets/people/cloth.py; çizgili, kısa kollu kişide yoktur)
//   ride    bisiklete bu kişi binemez (dar etek), yerine adı yazılı beden biner
export const CAST = {
  // adı olan üç kişi (js/data/actors.js)
  elise: { avatar: 'female_adult_13', sex: 'f', idles: ['idle', 'idle_2'], mood: { smile: 0.22 }, scale: 0.97 },
  bastien: { avatar: 'male_adult_05', sex: 'm', idles: ['idle_2', 'idle_3'], mood: { smile: 0.2 } },
  marta: { avatar: 'female_adult_07', sex: 'f', idles: ['idle_3', 'idle'], mood: { smile: 0.12 } },
  // oyuncunun birinci şahıs bedeni (uzun kollu, sade giysi)
  oyuncu: { avatar: 'male_adult_02', sex: 'm', idles: ['idle'] },
  oyuncu_k: { avatar: 'female_adult_05', sex: 'f', idles: ['idle'] },
  // kafe konukları ve yoldan geçenler: adları yok, dosya adıyla çağrılır
  female_adult_05: { avatar: 'female_adult_05', sex: 'f', idles: ['idle', 'idle_2'], mood: { smile: 0.14 },
    street: true, looks: [{ top: '#2c3340', bottom: '#2a2b2e' }, { top: '#757c70' }, { top: '#a89c88', bottom: '#28303a' }] },
  female_adult_14: { avatar: 'female_adult_14', sex: 'f', idles: ['idle_2', 'idle_3'], mood: { smile: 0.12 },
    street: true, looks: [{ top: '#4d2f33', bottom: '#23242a' }, { top: '#343f3a' }, { top: '#9b978f', bottom: '#1f2531' }] },
  female_adult_15: { avatar: 'female_adult_15', sex: 'f', idles: ['idle_3', 'idle'], mood: { smile: 0.16 },
    street: true, ride: 'female_adult_05', looks: [{ top: '#5a3835' }, { top: '#475046' }, { top: '#85817c' }] },
  male_adult_01: { avatar: 'male_adult_01', sex: 'm', idles: ['idle', 'idle_2'], mood: { smile: 0.1 }, street: true },
  male_adult_02: { avatar: 'male_adult_02', sex: 'm', idles: ['idle', 'idle_3'], mood: { smile: 0.12 },
    street: true, looks: [{ top: '#2a313e', bottom: '#2b2620' }, { top: '#4e5548' }, { top: '#572f32', bottom: '#20232c' }] },
  male_adult_07: { avatar: 'male_adult_07', sex: 'm', idles: ['idle_2', 'idle'], mood: { smile: 0.12 },
    street: true, looks: [{ top: '#283040', bottom: '#2f2b27' }, { top: '#53473a' }, { top: '#303a34', bottom: '#33383d' }] },
  male_adult_12: { avatar: 'male_adult_12', sex: 'm', idles: ['idle_3', 'idle_2'], mood: { smile: 0.14 },
    street: true, looks: [{ top: '#3d3d40', bottom: '#2f343b' }, { top: '#56483c', bottom: '#5b656b' }, { top: '#3a4540', bottom: '#6d675e' }] },
};
