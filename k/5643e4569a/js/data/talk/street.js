// What the ordinary people of the game say when the player touches them (js/game/touch_talk.js): passers-by, people on benches and in
// cafés, travellers, staff at their posts. The three guides have their own long conversations (barista.js, guide.js, traveller.js).
// Pure data and a picker: nothing of the engine in here, so test/unit_touch_talk.mjs reads it in Node.
//
// Rules for a line: one or two short sentences (120 letters at most), polite, true for the real place, no brand names, no prices, no
// medical, political or religious jokes. A line that names a place carries the district it is true in.
//
// A line is [text, when]. when, all optional (a line without conditions fits every grown-up who has time):
//   d  district or districts (scene id)        h  [from, to] hour of the day, may pass midnight        w  weather: 'sunny' | 'cloudy' | 'rain'
//   k  who says it, see KIND                   p  how he is: 'walk' | 'stand' | 'sit' | 'ride'         a  what he is doing (animation, or 'phone', 'window')
//   f  only as the first thing he says: what he was doing when the player came up to him
//   r  staff role                              z  part of the airport: 'landside' | 'after_passport' | 'airside'
//
// KIND: 'yerli' lives here, 'gezgin' a visitor too, 'yasli' an old resident, 'acele' in a hurry, 'cocuk' a child, 'gorevli' at work.

// ---------------------------------------------------------------- greetings: [from hour, what is said, in Turkish]
const HELLO = {
  tr: [[5, 'Günaydın!', ''], [11, 'Merhaba!', ''], [18, 'İyi akşamlar!', '']],
  fr: [[5, 'Bonjour !', 'Merhaba!'], [18, 'Bonsoir !', 'İyi akşamlar!']],
  nl: [[5, 'Goedemorgen!', 'Günaydın!'], [12, 'Goedemiddag!', 'İyi günler!'], [18, 'Goedenavond!', 'İyi akşamlar!']],
  da: [[5, 'Godmorgen!', 'Günaydın!'], [10, 'Goddag!', 'İyi günler!'], [18, 'Godaften!', 'İyi akşamlar!']],
  de: [[5, 'Guten Morgen!', 'Günaydın!'], [11, 'Guten Tag!', 'İyi günler!'], [18, 'Guten Abend!', 'İyi akşamlar!']],
  en: [[5, 'Good morning!', 'Günaydın!'], [12, 'Hello!', 'Merhaba!'], [18, 'Good evening!', 'İyi akşamlar!']],
};
const HI = { tr: ['Merhaba!', ''], fr: ['Salut !', 'Selam!'], nl: ['Hoi!', 'Selam!'], da: ['Hej!', 'Selam!'], de: ['Hallo!', 'Merhaba!'], en: ['Hi!', 'Selam!'] };
const BYE = {
  tr: { any: [['Hoşça kalın!', ''], ['Görüşmek üzere!', '']], day: [['İyi günler!', '']], eve: [['İyi akşamlar!', '']] },
  fr: { any: [['Au revoir !', 'Hoşça kalın!'], ['À bientôt !', 'Görüşmek üzere!']], day: [['Bonne journée !', 'İyi günler!']], eve: [['Bonne soirée !', 'İyi akşamlar!']] },
  nl: { any: [['Tot ziens!', 'Hoşça kalın!'], ['Doei!', 'Hoşça kalın!']], day: [['Fijne dag nog!', 'İyi günler!']], eve: [['Fijne avond nog!', 'İyi akşamlar!']] },
  da: { any: [['Farvel!', 'Hoşça kalın!'], ['Hej hej!', 'Hoşça kalın!']], day: [['Hav en god dag!', 'İyi günler!']], eve: [['Hav en god aften!', 'İyi akşamlar!']] },
  de: { any: [['Auf Wiedersehen!', 'Hoşça kalın!'], ['Tschüss!', 'Hoşça kalın!']], day: [['Schönen Tag noch!', 'İyi günler!']], eve: [['Schönen Abend noch!', 'İyi akşamlar!']] },
  en: { any: [['Goodbye!', 'Hoşça kalın!']], day: [['Have a nice day!', 'İyi günler!']], eve: [['Have a nice evening!', 'İyi akşamlar!']] },
};

// ---------------------------------------------------------------- the cities
const AMS = [
  ["Dam'daki saray aslında belediye binası olarak yapılmış. 1808'den beri saray.", { d: 'ams_centrum' }],
  ["Westertoren'in tepesinde bir taç var, gördünüz mü? 85 metreyle şehrin en yüksek kilise kulesi.", { d: 'ams_centrum', k: 'yerli' }],
  ["Westerkerk'te Rembrandt yatıyor. Mezarının tam yerini ise kimse bilmiyor.", { d: 'ams_centrum' }],
  ['Sarayın arkasındaki çarşı eskiden şehrin büyük postanesiymiş. Cephesi görülmeye değer.', { d: 'ams_centrum' }],
  ["Müzelere gidecekseniz 2 numaralı tramvaya binin, Dam'dan geçiyor.", { d: 'ams_centrum', k: 'yerli' }],
  ["Kanal turu iskelesi Damrak'ta, istasyona yakın. Şehri bir de sudan görün.", { d: 'ams_centrum' }],
  ["Nieuwmarkt'taki De Waag eskiden şehir kapısıymış, sonra tartı evi olmuş.", { d: 'ams_centrum' }],
  ["Oude Kerk şehrin ayakta kalan en eski yapısı. Adı da zaten 'Eski Kilise' demek.", { d: 'ams_centrum' }],
  ['Kusura bakmayın, trenim kalkıyor; gara yetişmem lazım!', { d: 'ams_centrum', k: 'acele' }],
  ["Rembrandt'ın 'Gece Devriyesi' Rijksmuseum'da. Sabah erken giderseniz önü daha sakin olur.", { d: 'ams_museum' }],
  ["Rijksmuseum'un altındaki geçitten bisikletler geçer; yürürken dikkat edin.", { d: 'ams_museum' }],
  ["Stedelijk'in beyaz kanadına biz 'küvet' deriz. Görünce anlarsınız!", { d: 'ams_museum', k: 'yerli' }],
  ["Dünyanın en büyük Van Gogh koleksiyonu burada. 'Ayçiçekleri'nin önünden zor ayrıldım.", { d: 'ams_museum', k: 'gezgin' }],
  ["Concertgebouw'un akustiği dünyaca ünlüdür. Bir konserine denk gelirseniz kaçırmayın.", { d: 'ams_museum' }],
  ['Kışın şu havuz buz pisti olur, bütün mahalle kaymaya gelir.', { d: 'ams_museum', k: 'yerli' }],
  ["Merkeze dönmek için 2 numaralı tramvay yeter; Dam'da inersiniz.", { d: 'ams_museum' }],
  ['Güneş çıkınca herkes bu çimlere yayılır. Siz de oturun, çekinmeyin.', { d: 'ams_museum', w: 'sunny', h: [9, 20] }],
  ['Bisiklet yolunda durmayın, hemen zili çalarlar. Ben de öyle öğrendim!', { k: 'gezgin' }],
  ['Bu şehirde insandan çok bisiklet var derler. Biri de benimki!', { k: 'yerli' }],
  ['Evlerin tepesindeki kancaları gördünüz mü? Eşyayı oradan iple yukarı çekeriz.', { k: 'yerli' }],
  ['Eski evlerin bazıları öne eğik yapılmış: eşya yukarı çekilirken duvara çarpmasın diye.', {}],
  ['Kanalların çoğu 17. yüzyılda kazılmış. Eski evler hâlâ ahşap kazıkların üstünde duruyor.', {}],
  ['Ben de turistim! Sabahtan beri kanal boyunca yürüyorum, ayaklarım koptu.', { k: 'gezgin', h: [10, 20] }],
  ['Peyniri tatmadan almayın. Yıllanmışı keskin olur, genci yumuşak.', { k: 'yerli' }],
  ['Kusura bakmayın, toplantıya geç kaldım. İyi gezmeler!', { k: 'acele', h: [8, 18] }],
  ['Acelem var, kusura bakmayın! Tramvayı kaçırmayayım.', { k: 'acele' }],
  ['Elli yıldır bu şehirdeyim, hâlâ bilmediğim bir sokağa rastlıyorum.', { k: 'yasli' }],
];
const CPH = [
  ["Masalcı Andersen, Nyhavn'daki evlerin üçünde oturmuş. Renkleri görünce insan şaşırmıyor.", {}],
  ["Kongens Nytorv'un ortasındaki atlı, Kral V. Christian. Meydanı da o açtırmış.", {}],
  ["Kraliyet Tiyatrosu'nun bugünkü binası 1874'ten kalma. Balesi dünyaca ünlüdür.", {}],
  ["Mermer Kilise'nin kubbesi, İskandinavya'nın en büyük kilise kubbesidir.", {}],
  ["Amalienborg'da birbirinin eşi dört saray var. Ortadaki atlı da Kral V. Frederik.", {}],
  ["Nöbet değişimi öğlen 12'de Amalienborg'da. Muhafızlar Rosenborg'dan yürüyerek gelir.", { h: [8, 11.8], k: 'yerli' }],
  ["Kraliyet taçları Rosenborg'da saklanır. Önündeki Kral Bahçesi'nde dolaşmak ücretsiz.", {}],
  ["Amagertorv'daki leylekli çeşme bizim buluşma yerimizdir. Kime sorsanız gösterir.", { k: 'yerli' }],
  ["Strøget'e araba girmez, rahat rahat yürüyün. Baştan sona bir kilometreden uzun.", {}],
  ['Rıhtımdaki yeni tiyatronun ahşap bir terası var; güneşi orada yakalayın.', { w: 'sunny', h: [8, 20] }],
  ['Metro burada gece de çalışır. Geç kaldım diye telaşlanmayın.', { h: [20, 5], k: 'yerli' }],
  ["'Hygge' diye bir sözümüz var: mum, battaniye, sıcak kahve. Tam bu havanın işi.", { w: ['rain', 'cloudy'], k: 'yerli' }],
  ['Burada bisikletlilerin kendi trafik ışığı var. Karşıya geçerken iki yana da bakın.', {}],
  ["Tarçınlı çöreğe burada 'kanelsnegl' denir: tarçınlı salyangoz. Yemeden dönmeyin!", {}],
  ['Kusura bakmayın, metroya yetişmem lazım!', { k: 'acele' }],
  ['Toplantıya geç kalıyorum, kusura bakmayın. İyi gezmeler!', { k: 'acele', h: [8, 18] }],
  ["Ben de misafirim, İsveç'ten geldim. Trenle köprüyü geçtik, yarım saat kadar sürdü.", { k: 'gezgin' }],
  ['Eski Nikolaj Kilisesi artık sanat galerisi. Kulesi 90 metre, uzaktan bile seçilir.', {}],
  ['Renkli evlerin önünde fotoğraf çektirdim, telefonun hafızası doldu!', { k: 'gezgin' }],
  ['Nyhavn benim gençliğimde denizcilerin semtiydi. Şimdi herkesin.', { k: 'yasli' }],
];
const BRU = [
  ["Belediye Sarayı'nın kulesi 96 metre. Tepesinde altın yaldızlı Aziz Mikail durur.", {}],
  ["Belediye Sarayı'na dikkatli bakın: kulesi tam ortada değil!", {}],
  ["Manneken Pis'i görünce şaşırmayın, küçücüktür. Ama binden fazla kıyafeti var!", {}],
  ["Kral Evi'nde hiçbir kral oturmamış. Felemenkçe adı da 'Ekmek Evi'.", {}],
  ['Saint-Hubert galerilerinin üstü camdır. Yağmurda en güzel yürüyüş orada yapılır.', { w: 'rain' }],
  ['Patates kızartmasını külahta isteyin. Biz mayonezle yeriz.', { k: 'yerli' }],
  ["Waffle'ın iki çeşidi var: Brüksel'inki hafif ve köşeli, Liège'inki şekerli.", {}],
  ['Burada iki dil konuşulur. Sokak tabelaları da hem Fransızca hem Felemenkçedir.', { k: 'yerli' }],
  ['Çizgi roman seviyorsanız duvarlara bakın. Şehirde onlarca çizgi roman resmi var.', {}],
  ['Borsa binasının yontularında genç Rodin de çalışmış. Önünden geçerken başınızı kaldırın.', {}],
  ["Grand-Place'taki lonca evlerinin hepsinin adı var: Kuğu, Kornet, İspanya Kralı…", {}],
  ["Grand-Place'ı ışıklar yanınca görün. Victor Hugo'ya göre dünyanın en güzel meydanıymış.", { h: [16, 24] }],
  ["Dolgulu çikolatayı, yani pralini, Brüksel'de bulmuşlar. Tatmadan dönmeyin.", {}],
  ["Katedral, Grand-Place'a yürüyerek on dakika. Biraz yokuş ama değer.", {}],
  ['Kusura bakmayın, trenim var; gara koşuyorum!', { k: 'acele' }],
  ['Toplantıdan toplantıya koşuyorum, kusura bakmayın!', { k: 'acele', h: [8, 19] }],
  ["Ben de gezginim, Gent'ten günübirlik geldim. Trenle yarım saat sürdü.", { k: 'gezgin' }],
  ["Sainte-Catherine tarafında eskiden liman varmış. Oradaki meydanın adı hâlâ 'Balık Pazarı'.", {}],
  ["Grand-Place'a ilk girdiğimde olduğum yerde kaldım. Yaldızlar güneşte parlıyordu!", { k: 'gezgin', w: 'sunny' }],
  ['Bu sokakların her taşını ezbere bilirim. Siz yine de haritaya bakın!', { k: 'yasli' }],
];
const BER = [
  ["Brandenburg Kapısı'nın tepesindeki dört atlı arabayı zafer tanrıçası sürüyor.", {}],
  ["Brandenburg Kapısı'nın orta geçidinden eskiden yalnızca hükümdar ailesi geçermiş.", {}],
  ["Reichstag'ın cam kubbesinde kıvrılarak yükselen iki rampa var. Manzarası çok güzel.", {}],
  ["Reichstag 1894'te açılmış, cam kubbesi ise 1999'da. Eskiyle yeni üst üste!", {}],
  ["Duvar, Brandenburg Kapısı'nın hemen batısından geçermiş. Yerini bugün çift sıra taş gösteriyor.", {}],
  ["Pariser Platz'taki yapıların çoğu 1990'lardan bu yana yapıldı. Burası yıllarca bomboştu.", { k: 'yerli' }],
  ["Unter den Linden 'ıhlamurların altında' demek. Adını iki yanındaki ağaçlardan alıyor.", {}],
  ['Leipziger Platz sekiz köşelidir. Haritaya bakınca hemen anlaşılır.', {}],
  ["Yaya ışığındaki şapkalı adam Doğu Berlin'den kalma. Hepimiz severiz.", { k: 'yerli' }],
  ['Kırmızıda geçmeyin, çok ayıplarlar! Ben ilk gün öğrendim.', { k: 'gezgin' }],
  ["Currywurst yediniz mi? Köri soslu sosis; Berlin'de doğmuş.", {}],
  ["Brandenburg Kapısı'ndan Potsdamer Platz'a yürüyerek on dakika. Yorulduysanız S-Bahn'la tek durak.", {}],
  ["Kusura bakmayın, S-Bahn'ı kaçırmak üzereyim!", { k: 'acele' }],
  ['İşe yetişmem lazım, kusura bakmayın. Bizde dakika şaşmaz!', { k: 'acele', h: [6, 10] }],
  ["Ben de misafirim, Hamburg'dan geldim. Hızlı trenle iki saate yakın sürüyor.", { k: 'gezgin' }],
  ["Berlin'de Venedik'ten çok köprü var derler. Saymadım ama inanırım.", {}],
  ["Bu saatte Brandenburg Kapısı'nın önü bomboş olur. Fotoğraf için tam zamanı.", { h: [5, 9] }],
  ['Duvar varken bu yoldan geçemezdik. Şimdi her gün buradan yürüyorum.', { k: 'yasli' }],
  ["Leipziger Strasse'deki İletişim Müzesi eskiden posta müzesiymiş. Çocuklar bayılır.", {}],
  ['Haritada yakın görünen yer burada uzak çıkar. Caddeler çok geniş!', { k: 'gezgin' }],
];
const PAR = [
  // round the Arc de Triomphe
  ["Zafer Takı'na alt geçitten gidilir. Merdiveni Champs-Élysées kaldırımında; sakın yoldan geçmeyin.", { d: 'par_etoile' }],
  ["Meydandan on iki cadde çıkar. Haritada yıldıza benzer; eski adı da zaten 'Yıldız'.", { d: 'par_etoile' }],
  ["Takın altındaki ateş 1923'ten beri yanıyor. Her akşam 18.30'da törenle yenilenir.", { d: 'par_etoile' }],
  ["Zafer Takı'nı Napolyon başlatmış ama bittiğini görememiş. 1836'da açılmış.", { d: 'par_etoile' }],
  ['Champs-Élysées iki kilometreye yakın. Ama buradan aşağısı hep iniş, kolay yürünür.', { d: 'par_etoile' }],
  ['Bu meydanda içeri giren arabaya yol verilir. O yüzden hep böyle karışık!', { d: 'par_etoile', k: 'yerli' }],
  ["14 Temmuz'daki geçit töreni Champs-Élysées'de yapılır. O gün iğne atsanız yere düşmez.", { d: 'par_etoile', k: 'yerli' }],
  ['Zafer Takı 50 metreye yakın. Altına girip yukarı bakınca daha iyi anlıyorsunuz.', { d: 'par_etoile' }],
  ["Champs-Élysées'den bakınca, takın sağ ayağındaki büyük kabartmaya 'La Marseillaise' deriz.", { d: 'par_etoile', k: 'yerli' }],
  ['Az kalsın meydanı koşarak geçecektim. Meğer alt geçit varmış!', { d: 'par_etoile', k: 'gezgin' }],
  ['Takın önünde herkes fotoğraf çektiriyor. Ben de sıramı bekleyeceğim!', { d: 'par_etoile', k: 'gezgin' }],
  ['Hava kararınca Zafer Takı aydınlatılır. O zaman bambaşka görünür.', { d: 'par_etoile', h: [16, 24] }],
  // Louvre and Les Halles
  ["Louvre önce kaleymiş, sonra saray olmuş. 1793'ten beri de müze.", { d: 'par_louvre' }],
  ["Mona Lisa'yı görünce şaşırmayın, küçücük bir tablo. Önü hep kalabalık.", { d: 'par_louvre' }],
  ["Palais-Royal'in avlusunda siyah beyaz çizgili sütunlar var. Herkes üstüne çıkıp poz verir.", { d: 'par_louvre' }],
  ["Pont Neuf 'Yeni Köprü' demek ama Paris'in en eski köprüsü.", { d: 'par_louvre' }],
  ["Pont des Arts'a araba girmez. Akşamüstü manzarası çok güzeldir.", { d: 'par_louvre' }],
  ["Louvre'un yanındaki tak, Carrousel Takı. Büyüğünden çok önce bitmiş.", { d: 'par_louvre' }],
  ["Seine tekneleri Pont Neuf'ün oradan kalkar. Şehri bir de sudan görün.", { d: 'par_louvre' }],
  ["Les Halles'de eskiden şehrin sebze meyve hali varmış. Zola oraya 'Paris'in Karnı' demiş.", { d: 'par_louvre' }],
  ["Louvre'u bir günde bitiririm sanmıştım. Bacaklarım tutmuyor!", { d: 'par_louvre', k: 'gezgin' }],
  ['Cam piramit açıldığında çok tartışılmış. Şimdi herkes önünde fotoğraf çektiriyor.', { d: 'par_louvre' }],
  // Eiffel Tower and Trocadéro
  ['Eyfel Kulesi 330 metre. İlk yapıldığında beğenmeyenler çokmuş; şimdi onsuz Paris olmaz.', { d: 'par_eiffel' }],
  ['Hava kararınca kule her saat başı beş dakika ışıl ışıl yanar. Bekleyin, değer.', { d: 'par_eiffel', h: [16, 24] }],
  ['En güzel kule fotoğrafı Trocadéro terasından çekilir. Her misafirimi oraya götürürüm.', { d: 'par_eiffel', k: 'yerli' }],
  ['Kule 1889 sergisi için yapılmış, yirmi yıl sonra sökülecekmiş. İyi ki sökmemişler!', { d: 'par_eiffel' }],
  ['Sıcak günlerde kule birkaç santim uzarmış. Demir işte!', { d: 'par_eiffel', w: 'sunny' }],
  ["Champ-de-Mars eskiden askerlerin talim alanıymış. Adı da savaş tanrısı Mars'tan gelir.", { d: 'par_eiffel' }],
  ['Kulenin ikinci katına merdivenle çıktım: 674 basamak! Siz asansörü bekleyin.', { d: 'par_eiffel', k: 'gezgin' }],
  ['Seine teknesi kulenin yanındaki iskeleden kalkar. Köprülerin altından geçmek çok güzel.', { d: 'par_eiffel' }],
  ['Kule o kadar büyük ki hep yakın görünüyor. Yarım saattir yürüyorum!', { d: 'par_eiffel', k: 'gezgin' }],
  // anywhere in the city
  ["Fırına girince önce 'Bonjour' deyin. Burada her şey selamla başlar.", { k: 'yerli' }],
  ['Kruvasanı sabah yiyin, fırından yeni çıkmışken.', { h: [6, 11] }],
  ['Kusura bakmayın, metroyu kaçıracağım!', { k: 'acele' }],
  ['Acelem var, kusura bakmayın. İyi gezmeler!', { k: 'acele' }],
  ['Ben de gezginim. Haritaya bakmaktan önümü göremiyorum!', { k: 'gezgin' }],
  ['Bu şehirde kaybolmak güzeldir. Her köşeden bir kafe çıkar.', {}],
  ['Kafede ben hep terası seçerim. Keyfin yarısı gelen geçeni seyretmek!', { k: 'yerli' }],
  ['Eve baget alacağım. Ucunu yolda yerim, burada herkes öyle yapar!', { k: 'yerli', h: [7, 20] }],
  ['Kırk yıldır her sabah aynı yolu yürürüm. Bir gün bile bıkmadım.', { k: 'yasli' }],
];
export const CITIES = { ams: AMS, cph: CPH, bru: BRU, ber: BER, par: PAR };

// ---------------------------------------------------------------- hour and weather, in every street
export const SKY = [
  ['Bu saatte sokaklar bizim. Birazdan her yer dolar.', { h: [5, 8] }],
  ['İlk kahvemi içmeden kendime gelemiyorum, kusura bakmayın!', { h: [5.5, 10] }],
  ['Sabah kalabalığı başladı, herkes işe yetişmeye çalışıyor.', { h: [7, 9.5] }],
  ['Öğle arası kısa. Bir şeyler yiyip işe döneceğim.', { h: [12, 14], k: 'yerli' }],
  ['Öğleden sonra uykum geliyor. Bir kahve daha şart!', { h: [14, 17] }],
  ['İş çıkışı kalabalığı! Siz acele etmeyin, keyfinize bakın.', { h: [17, 19.5] }],
  ['Güneş batmak üzere. Fotoğraf çekecekseniz şimdi tam zamanı.', { h: [19.5, 20.9], w: 'sunny' }],
  ['Işıklar yandı, şehir bambaşka oldu. Gece yürüyüşü güzeldir.', { h: [21, 24] }],
  ['Saat geç oldu, ben eve gidiyorum. Siz de biraz dinlenin.', { h: [23, 5], k: 'yerli', p: ['walk', 'stand'] }],
  ['Otele dönüyorum, yarın erken kalkacağım. İyi geceler!', { h: [22, 5], k: 'gezgin', p: ['walk', 'stand'] }],
  ['Şemsiyemi unuttum, saçaktan saçağa koşuyorum!', { w: 'rain', p: 'walk' }],
  ['Bir kafeye girip yağmurun geçmesini bekleyin. Ben de öyle yapacağım.', { w: 'rain', h: [7, 22], p: ['walk', 'stand'] }],
  ['Yağmurda taşlar kayar, adımınıza dikkat edin.', { w: 'rain' }],
  ['Güneşi gören dışarı çıktı! Böyle günde içeride durulmaz.', { w: 'sunny', h: [9, 19.5] }],
  ['Güneşte yürürken su içmeyi unutmayın. Meydanlardaki çeşmeler ücretsiz.', { w: 'sunny', h: [10, 18.5] }],
  ['Hava kapalı ama yağmur yok. Yürümek için birebir!', { w: 'cloudy', h: [7, 20.5] }],
  ['Şu bulutlara bakın! Ne olur ne olmaz, şemsiyemi yanıma aldım.', { w: 'cloudy', h: [7, 20.5] }],
];

// ---------------------------------------------------------------- what somebody is doing just now, in every street
export const DOING = [
  ['Biraz oturdum, ayaklarım dinlensin. Yorulduysanız siz de oturun.', { p: 'sit' }],
  ['Burada oturup gelen geçene bakmayı severim. Zaman nasıl geçiyor, anlamıyorum.', { p: 'sit' }],
  ['Arkadaşımı bekliyorum. Her zamanki gibi geç kaldı!', { p: ['sit', 'stand'] }],
  ['Kitap okuyacaktım ama sokağı seyretmek daha güzel.', { p: 'sit', h: [7, 21] }],
  ['Beş dakikaya kalkacağım diyorum, bir türlü kalkamıyorum!', { p: 'sit' }],
  ['Bir saniye, şu fotoğrafı çekeyim… Tamam! Buyurun?', { a: 'film', f: 1 }],
  ['Şu köşeden çekin, bina kareye tam sığıyor.', { a: 'film' }],
  ['Başımı kaldırınca fark ettim: şu süslemeler ne kadar ince işlenmiş!', { a: 'look_up' }],
  ['Sıra yavaş ilerliyor ama beklemeye değer.', { a: 'queue' }],
  ['Sizi bir arkadaşıma benzettim de ondan el salladım! Kusura bakmayın.', { a: 'wave', f: 1 }],
  ['Seni birazdan ararım, tamam mı?.. Buyurun, nasıl yardımcı olabilirim?', { a: 'call', f: 1 }],
  ['Bir dakika, telefondayım… Evet, buyurun?', { a: 'call', f: 1 }],
  ['Haritaya bakıyordum. Kuzey ne tarafta, onu bile şaşırdım!', { a: 'phone' }],
  ['Arkadaşlara konum atıyorum. Buluşacağımız yeri bir türlü bulamadılar!', { a: 'phone' }],
  ['Terasta yer bulmak şans işi. Oturdum mu bir saat kalkmam!', { a: 'terrace' }],
  ['Kahvemi bitirdim ama yerimden kalkasım yok.', { a: 'terrace' }],
  ['Kruvasanı kahveye batırın, kimse ayıplamaz. Burada herkes yapar!', { a: 'terrace', d: ['par_etoile', 'par_louvre', 'par_eiffel'] }],
  ['Haftada bir burada buluşuruz. Konu hiç bitmez!', { a: 'pair' }],
  // in a hurry
  ['Sonra konuşsak olur mu? Randevuma geç kaldım!', { k: 'acele' }],
  ['Affedersiniz, yetişmem gereken bir yer var!', { k: 'acele' }],
  ['Çok isterdim ama vaktim yok, kusura bakmayın!', { k: 'acele' }],
  // children
  ['Çizgilere basmadan yürümeye çalışıyorum.', { k: 'cocuk', p: ['walk', 'stand'] }],
  ['Annemler şurada bekliyor. Birazdan dondurma yiyeceğiz!', { k: 'cocuk', w: 'sunny' }],
  ['Bu şehrin haritasını ezberledim! Neredeyse…', { k: 'cocuk' }],
  ['Kaç köprüden geçtik, sayıyorum. On ikide kaldım!', { k: 'cocuk', d: ['ams_centrum', 'cph_centrum', 'par_louvre'] }],
  ['Bugün o kadar çok yürüdük ki adımlarımı sayamadım!', { k: 'cocuk', h: [12, 24] }],
];

// ---------------------------------------------------------------- places with a roof
export const ROOMS = {
  air: [      // İstanbul Sabiha Gökçen
    ['Pasaport, biniş kartı, telefon… Üçüncü kez kontrol ediyorum!', {}],
    ['İlk uçuşum, biraz heyecanlıyım. Siz alışkınsınız galiba.', {}],
    ['Kapı numaranızı uçuş ekranından bir daha kontrol edin. Ben hep öyle yaparım.', {}],
    ['Kızımı görmeye gidiyorum. Bavulun yarısı ona götürdüğüm yemekler!', {}],
    ['Erken geldim, rahatım yerinde. Son dakikaya kalınca insan telaşlanıyor.', {}],
    ['Telefonunuzu uçmadan doldurun. Şarj noktaları salonda.', {}],
    ["Avrupa'ya ilk kez mi? İnince şehre trenle geçin, en rahatı o.", {}],
    ['Sabahın köründe kalktım, uykum hâlâ açılmadı. İyi yolculuklar!', { h: [4, 10] }],
    ['Check-in kapanmadan yetişmem lazım, kusura bakmayın!', { k: 'acele', z: 'landside' }],
    ['Kapım kapanıyor, kusura bakmayın!', { k: 'acele', z: 'airside' }],
    ['Kusura bakmayın, beni bekliyorlar!', { k: 'acele' }],
    ['Pasaporttan geçtik, gerisi kolay. Şimdi bir kahve hak ettik!', { z: ['airside', 'after_passport'] }],
    ['Uçakları seyretmeye doyamıyorum. Beklerken hiç sıkılmıyorum.', { z: 'airside' }],
    ['Sıra uzun görünüyor ama çabuk ilerliyor.', { a: 'queue' }],
    ['Oturacak yer buldum ya, uçuşa kadar kalkmam!', { p: 'sit' }],
    ['İlk kez uçağa bineceğim! Cam kenarı benim.', { k: 'cocuk' }],
    ['Bavuluma en sevdiğim kitabı koydum. Uçakta okuyacağım!', { k: 'cocuk' }],
  ],
  aircraft: [
    ['İner inmez güzel bir kahve arayacağım.', {}],
    ['Telefonu uçak moduna aldınız mı? Ben hep unuturum.', {}],
    ['Kalkışta biraz geriliyorum ama belli etmiyorum.', {}],
    ['Kemer bağlı, kitap hazır. Yolculuk çabuk geçer.', { p: 'sit' }],
    ['Bavulu yukarı sığdırdım ya, gerisi kolay!', {}],
    ['Cam kenarını kaptım! Bulutları seyredeceğim.', { a: 'window', h: [6, 20.5] }],
    ['İyi yolculuklar! Ben biraz uyumayı deneyeceğim.', { p: 'sit' }],
    ['Koltuğumu arıyorum, affedersiniz.', { k: 'acele' }],
    ['Cam kenarında ben oturacağım!', { k: 'cocuk' }],
  ],
  arrivals: [
    ['Bavulum hâlâ çıkmadı. Umarım benimle aynı uçağa binmiştir!', {}],
    ['Birini karşılamaya geldim. Uçağı inmiş ama kendisi ortada yok!', {}],
    ['Şehre trenle geçin, hem çabuk hem rahat.', { k: 'yerli' }],
    ['Uzun yoldan geldim. Önce bir kahve, sonra şehir!', {}],
    ['Valizinizi alırken etiketine bakın, hepsi birbirine benziyor.', {}],
    ['Biraz oturayım dedim. Yol yormuş!', { p: 'sit' }],
    ['Kusura bakmayın, beni dışarıda bekliyorlar!', { k: 'acele' }],
    ['Dedem bizi karşılayacak! Hemen tanırım onu.', { k: 'cocuk' }],
  ],
  mall: [
    ['Yalnızca bir çift çorap alacaktım. Elim kolum doldu!', { p: ['walk', 'stand'] }],
    ['Hediye bakıyorum ama bir türlü karar veremedim.', {}],
    ['Yarım saattir çıkışı arıyorum. İçerisi labirent gibi!', { p: ['walk', 'stand'] }],
    ['Kıyafet alacaksanız aynaya bakmadan karar vermeyin.', {}],
    ['Alışveriş bitti, şimdi sıra dinlenmekte.', { p: 'sit' }],
    ['Dışarısı yorucu, burası serin. Biraz nefes alıyorum.', {}],
    ['Kusura bakmayın, beni bekliyorlar!', { k: 'acele' }],
    ['Annemler alışveriş yapıyor, ben vitrinlere bakıyorum.', { k: 'cocuk' }],
  ],
  hotel: [
    ['Odam daha hazır değilmiş, burada bekliyorum.', { h: [8, 15] }],
    ['Kahvaltıyı kaçırmayın, güne iyi başlarsınız.', {}],
    ['Bugün o kadar yürüdüm ki yatağımı özledim.', { h: [15, 24] }],
    ['Yarın için bir gezi planı yapıyorum. Vakit nasıl yetecek, bilmiyorum!', {}],
    ['Kusura bakmayın, taksi bekliyor!', { k: 'acele' }],
    ['Bizim odamızın penceresi sokağa bakıyor!', { k: 'cocuk' }],
  ],
  cafe: [
    ['Burada kahve acele içilmez. Siz de keyfini çıkarın.', {}],
    ['Her gün aynı masaya otururum. Kahvemi sormadan getirirler.', { k: 'yerli' }],
    ['Dışarısı kalabalık, burası sakin. Tam bana göre.', {}],
    ['Pencere kenarı en güzel yer; bütün sokak görünüyor.', { p: 'sit' }],
    ['Karar veremediyseniz günün tatlısını sorun. Ben hep öyle yaparım.', {}],
    ['Kahvemi alıp çıkacağım, kusura bakmayın!', { k: 'acele' }],
    ['Kakaomu bitirince gideceğiz.', { k: 'cocuk' }],
    ['Gazeteyi burada okumak âdetimdir. Sayfa bitene kadar kahve de biter.', { a: 'read' }],
    ['Arkadaşıma konum attım, yine yanlış kafeye gitmiş!', { a: 'phone' }],
    ['Haftada bir burada buluşuruz. Konu hiç bitmez!', { a: 'pair' }],
  ],
  depot: [
    ['Kolay gelsin! Paletlerin arasından geçerken dikkat edin.', { k: ['gorevli', 'yerli'] }],
    ['Şu sıra bitince mola var. Az kaldı!', { k: ['gorevli', 'yerli'] }],
    ['Bugün bant hiç durmadı. Size de kolay gelsin!', { k: ['gorevli', 'yerli'] }],
  ],
};
/** People at work, wherever they are. */
export const STAFF = [
  ['İşleminiz için kontuarın önüne gelebilirsiniz.', { r: 'agent' }],
  ['Uçuşunuzun kontuarını ve kapısını ekranlardan izleyebilirsiniz.', { r: 'agent' }],
  ['Telefonunuzu ve metal eşyanızı tepsiye koymayı unutmayın.', { r: 'security' }],
  ['Teşekkürler. Böyle sırayla ilerleyelim, lütfen.', { r: 'security' }],
  ['Pasaportunuz elinizde olsun, sıra çabuk ilerler.', { r: 'officer' }],
  ['Kapınızı ekrandan kontrol etmeyi unutmayın. İyi yolculuklar.', { r: 'officer' }],
  ['Hoş geldiniz! Siparişi tezgâhın önünden alıyorum.', { r: 'barista' }],
  ['Kahvemiz taze. Karar verince seslenin.', { r: 'barista' }],
  ['Hoş geldiniz. Aradığınız bir şey olursa buradayım.', { r: 'staff' }],
  ['Rahat rahat bakın, acelemiz yok.', { r: 'staff' }],
  ['Hoş geldiniz. Koltuk numaranız biniş kartınızda yazıyor.', { r: 'crew' }],
  ['Bir ihtiyacınız olursa bana seslenin.', { r: 'crew' }],
  ['İşin püf noktası düzen: her şey yerinde olacak.', { r: 'worker' }],
  ['Hoş geldiniz! Size nasıl yardımcı olabilirim?', {}],
];
/** Short words that stand alone. */
export const WORDS = {
  ride: ['Duramam, kusura bakmayın!', 'Dikkat, geçiyorum!', 'Kusura bakmayın, yoldayım!'],      // on a bicycle
  road: ['Yolun ortasında durmayalım! Karşıda konuşuruz.', 'Önce karşıya geçelim, araba geliyor!'],      // crossing a street
  late: ['Gerçekten yetişmem lazım. İyi günler!', 'Özür dilerim, durursam kaçırırım!'],               // asked again, in a hurry
  busy: ['Hemen geliyorum, siparişinizi hazırlıyorum!', 'Bir dakikaya yanınızdayım.'],               // the barista with her hands full
  child: ['Gitmem lazım, beni çağırıyorlar!', 'Bizimkiler bekliyor!'],                                // a child says goodbye
  lead: ['Unutmadan:', 'Bir de şu var:', 'Ha, bir şey daha:'],                                        // before a second line
};

// ---------------------------------------------------------------- choosing
const has = (v, x) => (Array.isArray(v) ? v.includes(x) : v === x);
const within = ([a, b], h) => (a <= b ? h >= a && h < b : h >= a || h < b);
const FREE = ['yerli', 'gezgin', 'yasli'];      // who may say a line that names nobody
/** Does a line fit? c: { district, hour, weather, kind, pose, acts: [..], role, zone, first } */
export function fits([, q], c) {
  if (q.d && !has(q.d, c.district)) return false;
  if (q.h && !(c.hour !== undefined && within(q.h, c.hour))) return false;
  if (q.w && !(c.weather && has(q.w, c.weather))) return false;
  if (q.p && !has(q.p, c.pose)) return false;
  if (q.a && !(c.acts || []).some(a => has(q.a, a))) return false;
  if (q.z && !has(q.z, c.zone)) return false;
  if (q.f && !c.first) return false;
  if (q.r) return q.r === c.role;
  if (q.k) return has(q.k, c.kind) || (c.kind === 'yasli' && has(q.k, 'yerli'));
  return c.kind === 'gorevli' ? false : FREE.includes(c.kind);
}
/** How much a line belongs to this very moment: what somebody is doing counts most, then place and role, then hour and weather. */
const weight = ([, q]) => (q.f ? 14 : q.a ? 5 : 0) + (q.r ? 3 : 0) + (q.d ? 1.6 : 0) + (q.k ? 1.2 : 0) + (q.w ? 1.4 : 0) + (q.h ? 0.8 : 0) + (q.p ? 0.6 : 0) + 1;

/** Every line that fits, as [line, weight]. c.city: 'ams' ... for a street; c.room: a key of ROOMS for a place with a roof. */
export function linesFor(c) {
  const pool = c.room ? ROOMS[c.room] || [] : [...(CITIES[c.city] || []), ...SKY, ...DOING];
  let list = (c.kind === 'gorevli' ? [...STAFF.filter(l => l[1].r === c.role), ...pool] : pool).filter(l => fits(l, c));
  if (!list.length && c.kind === 'gorevli') list = STAFF.filter(l => !l[1].r);
  if (!list.length && c.kind !== 'yerli') list = pool.filter(l => fits(l, { ...c, kind: 'yerli' }));      // nothing for this character here: he speaks like everybody else
  return list.map(l => [l, weight(l)]);
}
/** Keeps what was said lately, so that nobody repeats it: the last twelve lines of everybody together. */
export class Said {
  constructor(n = 12) { this.n = n; this.list = []; }
  add(t) { this.list = this.list.filter(x => x !== t); this.list.push(t); if (this.list.length > this.n) this.list.shift(); }
  /** Age of a line: 0 just now, 1 the one before ...; Infinity when it was not said. */
  age(t) { const i = this.list.lastIndexOf(t); return i < 0 ? Infinity : this.list.length - 1 - i; }
}
const draw = (list, rnd) => { let s = 0; for (const [, w] of list) s += w; let x = rnd() * s; for (const [l, w] of list) if ((x -= w) <= 0) return l; return list.length ? list[list.length - 1][0] : null; };
/** One line that fits, never one of the last twelve; when all of them were said lately, the one said longest ago. */
export function pickLine(c, said, rnd = Math.random) {
  let all = linesFor(c); if (!all.length) return ''; const ear = all.filter(([l]) => l[1].a === 'call'); if (ear.length) all = ear;      // with a telephone at the ear one first puts it down
  const fresh = all.filter(([l]) => said.age(l[0]) === Infinity), l = fresh.length ? draw(fresh, rnd) : all.reduce((a, b) => (said.age(b[0][0]) > said.age(a[0][0]) ? b : a))[0];
  said.add(l[0]); return l[0];
}
/** A piece of advice or knowledge about the city, as against somebody talking about himself: only those take "Bir de şu var:" before them. */
export const isTip = (city, text) => (CITIES[city] || []).some(([t, q]) => t === text && (!q.k || q.k === 'yerli') && !/^(Ben|Biz|Eve|Kafede) /.test(t));
/** One of a few short words, not the one said last. */
export function pickWord(key, said, rnd = Math.random) { const a = WORDS[key], f = a.filter(t => said.age(t) > a.length - 2), t = (f.length ? f : a)[Math.floor(rnd() * (f.length || a.length))]; said.add(t); return t; }

const at = (table, hour) => { let r = table[table.length - 1]; for (const e of table) if (hour >= e[0]) r = e; return hour < table[0][0] ? table[table.length - 1] : r; };
/** A greeting: { own: in the language of the place, tr: the same in Turkish, '' when it is Turkish already }. easy: among young people and children. */
export function hello(lang, hour, easy = false) { if (easy) { const [own, tr] = HI[lang] || HI.en; return { own, tr }; } const [, own, tr] = at(HELLO[lang] || HELLO.en, hour); return { own, tr }; }
/** A goodbye in the same form. */
export function farewell(lang, hour, rnd = Math.random) { const B = BYE[lang] || BYE.en, list = [...B.any, ...(hour >= 18 || hour < 5 ? B.eve : B.day)], [own, tr] = list[Math.min(list.length - 1, Math.floor(rnd() * list.length))]; return { own, tr }; }
/** Both languages in one line: "Bonjour ! · Merhaba!" */
export const both = g => (g.tr ? `${g.own} · ${g.tr}` : g.own);
