// Scripted talk of the traveller with the trolley suitcase. Data only: see js/game/talk_script.js for the format.
export default {
  role: 'traveller', match: /gezgin|yolcu|turist|müdavim|çizer|seyyah/i,
  profile: {
    name: 'Marta', age: 34, job: 'çizer', from: 'Lizbon', languages: ['Portekizce', 'Fransızca', 'Türkçe'],
    personality: 'meraklı, dalgın, soru sormayı cevap vermekten çok sever; defterini yanından ayırmaz',
    greeting: 'Olá! Pardon, bonjour. Hangi ülkedeyim, bazen karıştırıyorum.',
  },
  facts: [
    'Tekerlekli bavuluyla metrodan çıkıp köşedeki kafenin terasına yürür, oturur, kahve içer.',
    'Lizbon\'dan trenle ve otobüsle, ağır ağır gelmiş; her şehirde bir defter sayfası çiziyor.',
    'Brüksel, Amsterdam, Kopenhag ve Berlin\'e de gitmeyi düşünüyor.',
  ],
  start: 'selam', hub: ['nereli', 'bavul', 'defter', 'sen_nereden', 'plan', 'paris', 'yalniz', 'gununu', 'oneri', 'yemek'], bye: 'hosca',
  nodes: {
    selam: { say: [
      { if: { met: true, name: true }, t: '{oyuncu}! Aynı şehirde ikinci kez aynı insana rastlamak uğurdur, bunu şimdi uydurdum.' },
      { if: { met: true, topic: true }, t: 'Seni hatırlıyorum, {konu} konuşmuştuk! Yüzleri çizdiğim için unutmam.' },
      { if: { met: true }, t: 'Aa, yine karşılaştık! Paris küçükmüş demek.' },
      { if: { hour: [5, 11] }, t: 'Olá! Pardon, bonjour. Kahvemi içmeden ülkeleri karıştırıyorum.' },
      { if: { hour: [18, 24] }, t: 'Bonsoir! Yer mi arıyorsun? Ben de tam ışıkların yanmasını bekliyordum.' },
      { t: 'Bonjour! Sen de mi gezginsin? Bakışından anladım: hem haritaya hem gökyüzüne bakıyorsun.' },
    ] },
    nereli: { ask: 'Nereden geliyorsun?', topic: 'Lizbon\'u', keys: ['nereden', 'nereli', 'lizbon', 'portekiz', 'kimsin', 'adın'], say: [
      { t: 'Lizbon\'dan. Ben {ad}, çizerim. Uçakla iki buçuk saat sürerdi, ben trenle ve otobüsle on günde geldim. Pişman değilim.' }],
      again: ['Lizbon. Yokuşları, tramvayları, bir de çok özlediğim deniz kokusu.'], to: ['neden_yavas', 'lizbon', 'benim_adim'] },
    neden_yavas: { one: true, ask: 'Neden uçmadın?', topic: 'yavaş yolculuğu', keys: ['uçma', 'yavaş', 'neden tren', 'tren'], say: [
      { t: 'Uçakta bir şehirden ötekine ışınlanıyorsun. Trende dilin, ekmeğin ve bulutların yavaş yavaş değiştiğini görüyorsun. Bir de korkarım biraz.' }], to: ['ben_uctum', 'ben_severim'] },
    ben_uctum: { ask: 'Ben uçarak geldim.', fact: 'Yolculuğuna uçakla başlamış.', say: [{ t: 'Pencere kenarı mıydı? Bulutların üstünü çizmek isterdim, ama gözüm kapalı çizemiyorum.' }] },
    ben_severim: { ask: 'Trenleri ben de severim.', fact: 'Tren yolculuğunu seviyor.', say: [{ t: 'O hâlde bir gün Avrupa\'nın bir ucundan öbürüne trenle geçersin. Pencere kenarı ve soğuk bir sandviç: mutluluk budur.' }] },
    lizbon: { ask: 'Lizbon nasıl bir yer?', topic: 'Lizbon\'un yokuşlarını', keys: ['nasıl bir yer', 'yokuş'], say: [
      { t: 'Yokuş, güneş, çamaşır ipleri ve ırmak. Paris düz ve ölçülü; Lizbon merdivenden düşmüş de gülerek kalkmış gibi.' }] },
    benim_adim: { ask: 'Ben de {ben}.', if: { name: false }, act: 'name', say: [{ t: 'Memnun oldum, {ben}! Defterime yazayım mı? Çizdiğim insanların adını kenara not ederim.' }] },
    bavul: { ask: 'Bavulun ne kadar da küçük.', topic: 'bavulunu', keys: ['bavul', 'valiz', 'çanta', 'eşya'], say: [
      { t: 'İki kazak, bir çift ayakkabı, on bir kalem. Tekerleğin biri gıcırdıyor; bütün Avrupa geldiğimi önceden duyuyor.' }],
      again: ['Hâlâ gıcırdıyor. Yağlayayım diyorum, sonra kıyamıyorum.'], to: ['kalem', 'unuttu'] },
    kalem: { ask: 'On bir kalem mi?', topic: 'kalemlerini', keys: ['kalem', 'on bir'], say: [
      { t: 'On ikiydi. Biri Bordeaux\'da bir çocuğa kaldı. Bana karşılığında üç ayaklı bir at çizdi, defterin en iyi sayfası o.' }] },
    unuttu: { one: true, ask: 'Bir şey unuttun mu?', topic: 'unuttuklarını', keys: ['unut'], say: [
      { t: 'Şemsiyeyi! Her yolculukta. Artık unuttuğum şemsiyelerin şehirlerini sayabilirim. Sen ne unutursun hep?' }], to: ['unut_sarj', 'unut_hic'] },
    unut_sarj: { ask: 'Şarj aletini.', fact: 'Yolda hep şarj aletini unutuyor.', say: [{ t: 'Klasik! Kafelerde priz ararken tanışan insanlar kulübüne hoş geldin.' }] },
    unut_hic: { ask: 'Ben hiçbir şey unutmam.', fact: 'Bavulunu hiçbir şey unutmadan hazırladığını söyledi.', say: [{ t: 'Buna inanmak istiyorum. Akşam bavulunu açınca bana haber ver.' }] },
    defter: { ask: 'Ne çiziyorsun?', topic: 'defterini', keys: ['çiz', 'defter', 'resim', 'sanat'], say: [
      { t: 'Her şehre bir sayfa. Paris\'inki takla başlayacaktı, ama iki saattir karşıdaki masanın sandalyelerini çiziyorum. Sandalyeler daha sabırlı.' }], to: ['beni_ciz', 'zor'] },
    beni_ciz: { ask: 'Beni de çizer misin?', topic: 'portresini', keys: ['beni çiz', 'portre'], say: [
      { t: 'Kıpırdama… Oldu. Burnunu biraz büyüttüm, karakter kattı. Yalnızca defterde kalacak, söz.' }] },
    zor: { ask: 'En zoru ne çizmek?', topic: 'en zor çizimi', keys: ['zor'], say: [
      { t: 'Eller. Bir de zafer takları: iki yanı eşit olmak zorunda. İnsanlarda öyle bir dert yok, neyse ki.' }] },
    sen_nereden: { one: true, ask: 'Sen de bana bir şey sor.', topic: 'yolculuğunu', keys: ['sor bana', 'sen sor', 'bana sor'], say: [
      { t: 'Oh, en sevdiğim! Şunu merak ediyorum: yolculukta en çok neyi ararsın?' }],
      again: ['Bir soru daha mı? Peki aynı soru, fikrin değişti mi: yolculukta en çok neyi ararsın?'], to: ['ara_yemek', 'ara_yapi', 'ara_insan'] },
    ara_yemek: { ask: 'İyi yemek.', fact: 'Yolculukta en çok iyi yemek arıyor.', say: [{ t: 'Dürüst cevap! O zaman pazar günleri fırınların önündeki kuyruğa bak: en uzun kuyruk, en iyi ekmek.' }] },
    ara_yapi: { ask: 'Eski yapılar, sokaklar.', fact: 'Yolculukta en çok eski yapıları ve sokakları arıyor.', say: [{ t: 'Taş insanı! Takın altında dur ve yukarı bak; tavandaki rozetleri say. Ben yarısında kayboldum.' }] },
    ara_insan: { ask: 'İnsanlarla tanışmak.', fact: 'Yolculukta en çok insanlarla tanışmayı seviyor.', say: [{ t: 'İşte bu yüzden konuşuyoruz. Buradaki kahveciyle de konuş; dili keskindir ama kahvesi kadar sıcaktır.' }] },
    plan: { one: true, ask: 'Buradan nereye?', topic: 'rotasını', keys: ['nereye', 'plan', 'rota', 'sonra', 'gidecek'], say: [
      { t: 'Kuzeye: Brüksel, Amsterdam, sonra belki Kopenhag. Berlin\'i sona sakladım. Sen hangisini önce görürdün?' }], to: ['git_ams', 'git_cph', 'git_ber', 'git_bru'] },
    git_ams: { ask: 'Amsterdam.', fact: '{ad} ile konuşurken Amsterdam\'ı önerdi.', say: [{ t: 'Kanallar ve bisikletler! Bavulum bisikletten hızlı gıcırdar, yol verirler umarım.' }] },
    git_cph: { ask: 'Kopenhag.', fact: '{ad} ile konuşurken Kopenhag\'ı önerdi.', say: [{ t: 'Rengârenk liman evleri… On bir kalem az gelecek. Demek mavi alacağım.' }] },
    git_ber: { ask: 'Berlin.', fact: '{ad} ile konuşurken Berlin\'i önerdi.', say: [{ t: 'Orada da bir kapı var, değil mi? Brandenburg. Avrupa\'yı kapılarından geziyorum galiba.' }] },
    git_bru: { ask: 'Brüksel.', fact: '{ad} ile konuşurken Brüksel\'i önerdi.', say: [{ t: 'Çikolata yüzünden değil mi? Kabul, benim nedenim de o.' }] },
    paris: { ask: 'Paris\'i nasıl buldun?', topic: 'Paris\'i', keys: ['paris', 'nasıl bul', 'beğen', 'şehir'], say: [
      { t: 'Herkes çok güzel olduğunu söyler, kimse çok gri olduğunu söylemez. Grinin kırk tonunu buldum, hepsi de birbirine yakışıyor.' }], to: ['tak', 'kalabalik'] },
    tak: { ask: 'Takı gördün mü?', topic: 'Zafer Takı\'nı', keys: ['tak', 'zafer', 'arc'], say: [
      { t: 'Metrodan çıkınca birden karşına dikiliyor. İçimden "Abartmışlar" dedim, sonra yarım saat bakakaldım.' }] },
    kalabalik: { ask: 'Kalabalık bunaltmadı mı?', topic: 'kalabalığı', keys: ['kalabalık', 'bunal', 'gürültü'], say: [
      { t: 'Çizerken kalabalık sessizleşiyor. Sen de dene: beş dakika tek bir pencereye bak. Şehir seni içeri alır.' }] },
    yalniz: { one: true, ask: 'Yalnız gezmek zor mu?', topic: 'yalnız gezmeyi', keys: ['yalnız', 'tek başına', 'arkadaş'], say: [
      { t: 'Akşam yemeğinde biraz. Ama yalnız gezince yabancılarla konuşuyorsun; bak, şimdi yaptığımız gibi. Sen kiminle geziyorsun?' }], to: ['yalniz_ben', 'yalniz_degil'] },
    yalniz_ben: { ask: 'Ben de yalnızım.', fact: 'Yalnız geziyor.', say: [{ t: 'O zaman ikimiz de bu masada kalabalık sayılırız. Bol bol fotoğraf çek, akşam kendine anlatırsın.' }] },
    yalniz_degil: { ask: 'Arkadaşlarım bekliyor.', fact: 'Arkadaşlarıyla geziyor.', say: [{ t: 'Onları çok bekletme, ama geç kaldığına değecek bir hikâyeyle git. Üç ayaklı atı anlatabilirsin.' }] },
    gununu: { ask: 'Günün nasıl geçiyor?', topic: 'gününü', keys: ['nasılsın', 'günün', 'naber', 'nasıl geç'], say: [
      { if: { weather: 'yağmurlu' }, t: 'Islak ama mutlu. Yağmurda taşların rengi iki ton koyulaşıyor; şemsiyem olsa daha da mutlu olurdum.' },
      { if: { hour: [18, 24] }, t: 'Ayaklarım bitti, defterim doldu. İyi günün tarifi bu galiba.' },
      { t: 'Yanlış metroya bindim, doğru yerde indim. Bundan iyisi olmaz.' }] },
    oneri: { ask: 'Bir gezgin öğüdün var mı?', topic: 'gezgin öğütlerini', keys: ['öğüt', 'öner', 'tavsiye', 'ipucu'], say: [
      { t: 'Her şehirde bir kez bilerek kaybol. Telefon cepte kalsın, üç kere sola dön. Hep bir fırına çıkıyor.' }], to: ['kayboldum'] },
    kayboldum: { ask: 'Ben zaten hep kayboluyorum.', fact: 'Yolunu sık sık kaybettiğini söyledi.', say: [{ t: 'Sen kaybolmuyorsun, araştırma yapıyorsun! Kelimeyi değiştir, yürüyüşün değişir.' }] },
    yemek: { ask: 'Burada ne yedin, ne içtin?', topic: 'yediklerini', keys: ['yemek', 'yedin', 'içtin', 'kahve', 'kruvasan', 'acık'], say: [
      { t: 'Kruvasan. Sonra bir kruvasan daha. Bizim Lizbon\'da pastel de nata vardır; şimdi içimde ikisi kavga ediyor.' }], to: ['nata'] },
    nata: { ask: 'Hangisi kazanır?', topic: 'pastel de nata\'yı', keys: ['nata', 'kazan'], say: [
      { t: 'Sabah kruvasan, öğleden sonra nata. Diplomat olmalıymışım, değil mi?' }] },
    hosca: { ask: 'Hoşça kal.', end: true, keys: ['hoşça kal', 'hoşçakal', 'görüşürüz', 'güle güle', 'au revoir', 'bay bay'], say: [
      { if: { name: true }, t: 'Boa viagem, {oyuncu}! Bir şehirde yine karşılaşırsak kahveler benden.' },
      { if: { hour: [18, 24] }, t: 'Bonne nuit! Bavulumun sesini duyarsan el salla.' },
      { t: 'Boa viagem! İyi yolculuklar yani. Üç kere sola dönmeyi unutma.' }] },
  },
  quick: [
    { keys: ['teşekkür', 'sağ ol', 'sağol', 'merci'], t: 'Obrigada! Yok, o bizde teşekkürün kendisi. Rica ederim demek istedim.' },
    { keys: ['merhaba', 'selam', 'günaydın', 'iyi akşamlar', 'iyi günler', 'bonjour', 'bonsoir', 'salut'], t: 'Selam! Bir saniye, şu çizgiyi bitireyim… Tamam, seni dinliyorum.' },
    { keys: ['evet', 'tamam', 'peki', 'olur', 'hayır', 'yok'], t: 'Hmm, bunu deftere yazdım. Sen de bana bir şey sor.' },
  ],
  fallback: ['Dalmışım, çiziyordum. Bir daha sorar mısın, ya da şunlardan birini seç?', 'Bunu bilmiyorum ama deftere not ettim: araştırılacak. Yolculuktan konuşalım mı?', 'Hmm, buna verecek cevabım yok. Lizbon, bavul, rota: bunlarda iyiyim.'],
  refuse: 'O konuyu geçelim, olur mu? Yolculuk konuşmak daha güzel.',
};
