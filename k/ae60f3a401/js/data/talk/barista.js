// Scripted talk of the barista in the café near the Étoile. Data only: see js/game/talk_script.js for the format.
export default {
  role: 'barista', match: /barista|garson|kahveci|kafe/i,
  profile: {
    name: 'Élise', age: 29, job: 'barista', from: 'Lyon', languages: ['Fransızca', 'Türkçe'],
    personality: 'hızlı, sıcak, iğneli ama kırmayan; kahve konusunda ciddi',
    greeting: 'Bonjour ! Hoş geldin, tezgâh sende.',
  },
  facts: [
    'Kafe Étoile meydanına birkaç dakika yürüme uzaklığında, küçük bir mahalle kafesi.',
    'Sipariş tezgâhtan verilir; hazırlanan tepsi alınıp boş bir masaya oturulur.',
    'Espresso küçük ve yoğundur; café crème sütlü ve büyüktür. Kruvasan sabah tereyağıyla pişer.',
    'Fransa\'da tezgâhta selam vermeden sipariş verilmez: önce "Bonjour".',
  ],
  start: 'selam', hub: ['siparis', 'menu', 'tavsiye', 'kimsin', 'kahve', 'kruvasan', 'mahalle', 'gorgu', 'gununu', 'mudavim'], bye: 'hosca',
  nodes: {
    selam: { say: [
      { if: { met: true, order: true }, t: 'Tekrar bonjour ! Geçen sefer {siparis} içindi, değil mi? Yanlışsam kızma, bu tezgâhtan çok insan geçiyor.' },
      { if: { met: true, name: true }, t: 'Ah, {oyuncu} ! Müdavim olmaya başladın. Her zamanki yer boşsa kap.' },
      { if: { met: true }, t: 'Bonjour encore ! Yüzünü hatırladım. Bugün ne konuşuyoruz?' },
      { if: { hour: [5, 11] }, t: 'Bonjour ! Fırından yeni çıktılar, kokuyu alıyorsundur. Ben {ad}.' },
      { if: { hour: [11, 15] }, t: 'Bonjour ! Öğle telaşı var ama sana vaktim olur. Ben {ad}.' },
      { if: { hour: [15, 18] }, t: 'Bonjour ! Tam kahve saati. Ben {ad}, sen de belli ki yorgun bir gezginsin.' },
      { t: 'Bonsoir ! Akşam kahvesi cesaret ister. Ben {ad}, hoş geldin.' },
    ] },
    siparis: { ask: 'Sipariş vermek istiyorum.', act: 'order', topic: 'siparişi', keys: ['sipariş', 'bir kahve', 'bir kruvasan', 'kahve istiyorum', 'kruvasan istiyorum', 'alabilir', 'ver bana', 'rica et'], say: [
      { t: 'Harika. Sohbet arasında karıştırmayayım: sipariş tezgâhın önünden veriliyor, "Sipariş ver" düğmesiyle. Seni orada bekliyorum.' }],
      again: ['Tezgâhın önü, "Sipariş ver" düğmesi. Kaçmadım, buradayım.'] },
    menu: { ask: 'Neler var, ne kadar?', topic: 'menüyü', keys: ['menü', 'fiyat', 'kaç euro', 'ne kadar', 'neler var', 'para'], say: [
      { if: { menu: true }, t: 'Tahtadakiler: {menu}. Oyunun fiyatları tabii; pazarlık yok, gülümseme bedava.' },
      { t: 'Hepsi arkamdaki tahtada yazıyor, fiyatlarıyla. Ezbere söylersem yanlış söylerim, sonra kasa bana küser.' }],
      again: ['Menü değişmedi, hâlâ tahtada. Kahve, kruvasan, tatlı bir şeyler.'], to: ['tavsiye', 'ucuz', 'siparis'] },
    ucuz: { ask: 'Bütçem dar, ne içeyim?', topic: 'bütçeyi', keys: ['ucuz', 'bütçe', 'pahalı'], say: [
      { t: 'Espresso. En küçük, en ucuz ve en dürüst içecek odur. Yanına bir bardak su iste, o benden.' }] },
    tavsiye: { one: true, ask: 'Ne önerirsin?', topic: 'önerisini', keys: ['öner', 'tavsiye', 'ne yesem', 'ne içsem', 'en iyi'], say: [
      { if: { hour: [5, 12] }, t: 'Bu saatte café crème ve kruvasan. Üçüncü bir seçenek arayan ya turisttir ya kararsız.' },
      { if: { hour: [12, 18] }, t: 'Öğleden sonra espresso, yanında ufak bir tatlı. Sütlü kahveyi sabah içeriz; ama istersen yaparım, polis çağırmam.' },
      { t: 'Bu saatte portakal suyu derdim. Kahve istersen gece yarısı tavanı seyredersin.' }], to: ['sever_sert', 'sever_sutlu', 'sever_yok'] },
    sever_sert: { ask: 'Kahveyi sert severim.', fact: 'Kahveyi sert seviyor.', say: [{ t: 'Espresso o zaman, şekersiz. İki yudumda biter ama yarım saat konuşur.' }] },
    sever_sutlu: { ask: 'Sütlü severim.', fact: 'Kahveyi sütlü seviyor.', say: [{ t: 'Café crème. Üstüne küçük bir yaprak çizmeye çalışırım; bazen yaprak olur, bazen soğan.' }] },
    sever_yok: { ask: 'Kahve içmem.', fact: 'Kahve içmiyor.', say: [{ t: 'Bir baristaya söylenecek en cesur cümle. Peki, portakal suyu taze. Seni yine de sevdim.' }] },
    kimsin: { ask: 'Sen kimsin?', topic: 'onu', keys: ['kimsin', 'adın', 'nereli', 'kaç yaş'], say: [
      { t: '{ad}. Lyon\'luyum, altı yıldır Paris\'teyim. Önce bir ay kalacaktım; sonra bu makineyle tanıştım.' }],
      again: ['Hâlâ {ad}. Yaka kartım da var, bak.'], to: ['lyon', 'makine', 'benim_adim'] },
    lyon: { ask: 'Lyon\'u özlüyor musun?', topic: 'Lyon\'u', keys: ['lyon', 'özl', 'memleket'], say: [
      { t: 'Annemin yemeklerini, evet. Lyon\'da insanlar yemeğe Paris\'ten daha çok vakit ayırır. Bunu burada yüksek sesle söyleme.' }] },
    makine: { ask: 'Makineyle aşk mı?', topic: 'kahve makinesini', keys: ['makine', 'buhar'], say: [
      { t: 'Aşk ve kavga. Sabah yarım saat ısınmadan konuşmaz, öğlen fazla ısınıp tıslar. Yani tam bir Parisli.' }] },
    benim_adim: { ask: 'Ben de {ben}.', if: { name: false }, act: 'name', say: [{ t: 'Enchantée, {ben}. Bardağın üstüne yazmayız burada, ama aklıma yazdım.' }] },
    kahve: { ask: 'İyi kahvenin sırrı ne?', topic: 'kahvenin sırrını', keys: ['sır', 'nasıl yap', 'espresso', 'kahve', 'köpük', 'crema'], say: [
      { t: 'Taze öğütülmüş çekirdek, temiz makine ve yirmi beş saniye. Daha kısası ekşi, daha uzunu acı olur. Hayat gibi, değil mi?' }],
      again: ['Yirmi beş saniye. Sırrı ikinci kez verdim, artık ortağımsın.'], to: ['crema', 'sut', 'su'] },
    crema: { ask: 'Üstündeki o köpük ne?', topic: 'cremayı', keys: ['crema', 'üstündeki'], say: [
      { t: 'Crema. Basınçla çıkan yağ ve hava; fındık renginde olmalı. Şekeri üstüne bırak, bir an duruyorsa kahve iyidir.' }] },
    sut: { ask: 'Süte neden o sesi çıkarttırıyorsun?', topic: 'süt köpürtmeyi', keys: ['süt', 'ses'], say: [
      { t: 'Buhar sütü önce gerer, sonra döndürür. İyi süt kâğıt yırtar gibi fısıldar. Çığlık atıyorsa barista acemidir.' }] },
    su: { ask: 'Yanında neden su veriyorsunuz?', topic: 'kahvenin yanındaki suyu', keys: ['neden su', 'bardak su'], say: [
      { t: 'Kahveden önce iç, ağzın temizlensin. Sonra içersen bana hakaret sayarım. Şaka. Biraz.' }] },
    kruvasan: { ask: 'Kruvasanlar nasıl?', topic: 'kruvasanı', keys: ['kruvasan', 'croissant', 'hamur', 'tereyağ', 'pain', 'çikolata'], say: [
      { t: 'Tereyağlı, kat kat, her sabah. İyi kruvasan masada iz bırakır: kırıntı yoksa kruvasan değil, ekmektir.' }],
      again: ['Hâlâ kat kat, hâlâ tereyağlı. Sormayı bırakıp birini denesen?'], to: ['batir', 'duz_egri'] },
    batir: { ask: 'Kahveye batırmak ayıp mı?', topic: 'kruvasanı batırmayı', keys: ['batır', 'ayıp'], say: [
      { t: 'Herkes yapar, kimse itiraf etmez. Café crème\'e batır, espressoya batırma; sığmaz, dram çıkar.' }] },
    duz_egri: { ask: 'Neden kimi düz, kimi hilal?', topic: 'kruvasanın biçimini', keys: ['hilal', 'düz', 'biçim'], say: [
      { t: 'Eski bir fırıncı âdeti: düz olan çoğu zaman saf tereyağlı, kıvrık olan margarinli olur. Kesin kural değil, ama düzü seç, pişman olmazsın.' }] },
    mahalle: { ask: 'Bu mahalle nasıl bir yer?', topic: 'mahalleyi', keys: ['mahalle', 'çevre', 'burası', 'semt', 'yakın', 'tak'], say: [
      { t: 'Dışarısı turist, iki sokak içerisi mahalle. Zafer Takı şuracıkta; oraya bakıp burada soluklanırlar. Ben iki dünyanın kapısında duruyorum.' }], to: ['tak', 'sakin'] },
    tak: { ask: 'Takı görmeye değer mi?', topic: 'Zafer Takı\'nı', keys: ['zafer', 'değer mi'], say: [
      { t: 'Değer. Altı yıldır her gün önünden geçiyorum, hâlâ başımı kaldırıyorum. Alt geçitten git; orada bir rehber dolaşır, konuşmayı pek sever.' }] },
    sakin: { ask: 'Sakin bir köşe var mı?', topic: 'sakin köşeleri', keys: ['sakin', 'sessiz', 'köşe'], say: [
      { t: 'Pencerenin yanındaki masa. Sabah onda ışık tam üstüne düşer, kimse de seni rahatsız etmez. Ben bile.' }] },
    gorgu: { ask: 'Burada nasıl sipariş verilir?', topic: 'kafe âdetlerini', keys: ['görgü', 'âdet', 'adet', 'bahşiş', 'nasıl sipariş', 'bonjour'], say: [
      { t: 'Önce "Bonjour". Bu bir selam değil, anahtardır; onsuz kapı açılmaz. Sonra ne istersen, sonuna bir "s\'il vous plaît" ekle.' }], to: ['bahsis', 'bonjour_dene'] },
    bahsis: { ask: 'Bahşiş gerekir mi?', topic: 'bahşişi', keys: ['bahşiş', 'tip'], say: [
      { t: 'Zorunlu değil, servis fiyatın içinde. Birkaç kuruş bırakan olur; asıl bahşiş fincanı devirmemektir.' }] },
    bonjour_dene: { ask: '"Bonjour, s\'il vous plaît!"', fact: 'Fransızca selam vermeyi denedi.', say: [
      { t: 'Oh là là, fena değil! "R"yi boğazından getir, yutma. Bir haftaya seni Parisli sanırlar; iki haftaya da somurtursun.' }] },
    gununu: { one: true, ask: 'Bugün nasıl geçiyor?', topic: 'gününü', keys: ['nasılsın', 'günün', 'nasıl geç', 'naber', 'yoğun'], say: [
      { if: { weather: 'yağmurlu' }, t: 'Yağmur yağınca herkes kafe sever. Islak şemsiyeler, buğulu camlar; işim çok ama keyfim yerinde.' },
      { if: { hour: [5, 11] }, t: 'Üçüncü kahvemdeyim, yani ancak uyandım. Sabahçılar hiç konuşmaz, sen konuşuyorsun, iyi geldi.' },
      { t: 'Bir fincan kırdım, iki özür diledim, sayısız kahve yaptım. Ortalama bir gün. Seninki?' }], to: ['gun_iyi', 'gun_yorgun'] },
    gun_iyi: { ask: 'Çok güzel, geziyorum.', say: [{ t: 'Belli, ayakkabıların söylüyor. Otur biraz; Paris\'i en iyi sandalyeden görürsün.' }] },
    gun_yorgun: { ask: 'Yoruldum açıkçası.', fact: 'Çok yürümüş, yorulmuştu.', say: [{ t: 'O zaman ayaküstü içme, otur. Masaya oturmak dinlenmenin yarısıdır, öteki yarısı şeker.' }] },
    mudavim: { ask: 'Şu müşteriler hep burada mı?', topic: 'müdavimleri', keys: ['müşteri', 'müdavim', 'insanlar', 'kim bu'], say: [
      { t: 'Kimisi sandalyelerden eski. Biri her gün aynı gazeteyi iki kez okur; ilkinde haberleri, ikincisinde insanları.' }], to: ['mudavim2'] },
    mudavim2: { ask: 'Ben de müdavim olur muyum?', topic: 'müdavim olmayı', keys: ['müdavim ol'], say: [
      { t: 'Kural basit: üç gün üst üste gel, aynı şeyi iste, hava hakkında yakın. Üçüncü gün sormadan yaparım.' }] },
    hosca: { ask: 'Hoşça kal.', end: true, keys: ['hoşça kal', 'hoşçakal', 'görüşürüz', 'güle güle', 'au revoir', 'bay bay'], say: [
      { if: { name: true }, t: 'À bientôt, {oyuncu} ! Fincanı masada bırak, ben toplarım.' },
      { if: { hour: [18, 24] }, t: 'Bonne soirée ! Yarın kruvasan tazeyken gel.' },
      { t: 'Bonne journée ! Kapıyı yavaş kapat, cam eski.' }] },
  },
  quick: [
    { keys: ['teşekkür', 'sağ ol', 'sağol', 'merci'], t: 'De rien ! Teşekkür eden müşteriye köpüğü iki parmak fazla koyarım.' },
    { keys: ['merhaba', 'selam', 'günaydın', 'iyi akşamlar', 'iyi günler', 'bonjour', 'bonsoir', 'salut'], t: 'Bonjour, bonjour ! İyi başladın. Kahve mi konuşuyoruz, mahalle mi?' },
    { keys: ['evet', 'tamam', 'peki', 'olur', 'hayır', 'yok'], t: 'Voilà, anlaştık. Sırada ne var?' },
  ],
  fallback: ['Pardon, öğütücü çalışıyordu, duyamadım. Kahve mi sordun?', 'Onu bilmem, ben kahveden anlarım. Menüden ya da mahalleden sor, anlatayım.', 'Bir saniye, süt taşacaktı. Ne diyorduk? Kahve, kruvasan, mahalle: birini seç.'],
  refuse: 'Bunu tezgâhta konuşmayalım. Kahveden söz edelim, daha iyi anlaşırız.',
};
