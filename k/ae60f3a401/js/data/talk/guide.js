// Scripted talk of the guide at the Arc de Triomphe. Data only: see js/game/talk_script.js for the format.
// Facts checked against the published history of the monument (Centre des monuments nationaux).
export default {
  role: 'guide', match: /rehber|guide|fotoğraf/i,
  profile: {
    name: 'Bastien', age: 41, job: 'turist rehberi', from: 'Paris', languages: ['Fransızca', 'Türkçe', 'İngilizce'],
    personality: 'neşeli, sabırlı, tarih anlatmayı sever, kuru bir mizahı var',
    greeting: 'Bonjour ! Takın hikâyesini merak ediyorsan doğru kişiyi buldun.',
  },
  facts: [
    'Zafer Takı\'nın yapımını 1806\'da Napolyon istedi; mimarı Jean-François Chalgrin, bitişi 1836.',
    'Ölçüler: 49,54 m yükseklik, 44,82 m genişlik, 22,21 m derinlik.',
    'Dört büyük heykel grubu: 1792 Gidişi (La Marseillaise, François Rude), 1810 Zaferi (Jean-Pierre Cortot), 1814 Direnişi ve 1815 Barışı (ikisi de Antoine Étex).',
    'Meçhul Asker 1921\'den beri takın altında yatıyor; alev 1923\'ten beri her akşam 18.30\'da tazelenir.',
    'Meydandan on iki cadde çıkar; meydanın eski adı Étoile (Yıldız), 1970\'ten beri Charles de Gaulle.',
    'Takın yanına yaya olarak alt geçitten geçilir; trafik göbeğinden yürünmez.',
  ],
  start: 'selam', hub: ['kimsin', 'tarih', 'olcu', 'heykel', 'asker', 'meydan', 'foto', 'gecit', 'gununu', 'oner'], bye: 'hosca',
  nodes: {
    selam: { say: [
      { if: { met: true, name: true }, t: '{oyuncu}! Yine geldin demek. Tak yerinde duruyor, merak etme; ben de öyle.' },
      { if: { met: true, topic: true }, t: 'Yine sen! Geçen sefer {konu} konuşmuştuk. Kaldığımız yerden sürdürelim mi?' },
      { if: { met: true }, t: 'Seni tanıdım, daha önce konuşmuştuk. Bugün ne anlatayım?' },
      { if: { hour: [5, 11] }, t: 'Bonjour ! Sabah ışığı doğudan, Champs-Élysées tarafından vurur. Heykelleri görmek için en iyi saat bu.' },
      { if: { hour: [11, 18] }, t: 'Bonjour ! Kalabalığa aldırma, taşlar iki yüz yıldır alışık. Ne bilmek istersin?' },
      { if: { hour: [18, 22] }, t: 'Bonsoir ! Güzel saatte geldin: akşamları takın altındaki alevi tazelerler. Ben {ad}.' },
      { t: 'Bonsoir ! Bu saatte meydan bile biraz susar. Ben {ad}, uykusuz bir rehberim.' },
    ] },
    kimsin: { ask: 'Kimsin, ne iş yaparsın?', topic: 'işini', keys: ['kimsin', 'adın', 'iş yap', 'rehber', 'mesle'], say: [
      { t: 'Adım {ad}. Rehberim; günde belki yirmi kez bu takın çevresini dolanırım. Ayakkabıcım beni çok sever.' }],
      again: ['Hâlâ {ad}, hâlâ rehber. Beş dakikada meslek değiştirmedim.'], to: ['neden_rehber', 'senin_adin', 'yorucu'] },
    neden_rehber: { ask: 'Neden rehber oldun?', topic: 'rehberliği', keys: ['neden rehber', 'nasıl başla'], say: [
      { t: 'Dedem beni her pazar buraya getirirdi ve her seferinde başka bir hikâye anlatırdı. Yarısı uyduruktu. Ben doğru yarısını anlatıyorum.' }], to: ['uyduruk'] },
    uyduruk: { ask: 'Uyduruk olanlardan bir tane?', topic: 'dedesinin hikâyelerini', keys: ['uyduruk', 'dede'], say: [
      { t: 'Geceleri heykeller yer değiştirir derdi. Yıllarca sabahları koşup kontrol ettim. Hiç kıpırdamamışlar, ama ben erken kalkmaya alıştım.' }] },
    yorucu: { ask: 'Hep aynı şeyi anlatmak yormuyor mu?', topic: 'işin yorgunluğunu', keys: ['yorul', 'sıkıl'], say: [
      { t: 'Tak aynı, insanlar değişiyor. Dün küçük bir kız "Kapısı niye yok?" diye sordu. Kırk bir yaşındayım, bunu hiç düşünmemiştim.' }] },
    senin_adin: { one: true, ask: 'Ben de {ben}.', if: { name: false }, act: 'name', say: [
      { t: 'Memnun oldum, {ben}. Bak, artık bir tanıdığın var Paris\'te.' }], to: ['ilk_evet', 'ilk_hayir'] },
    ilk_evet: { ask: 'Paris\'e ilk gelişim.', fact: 'Paris\'e ilk kez geldi.', say: [
      { t: 'İlk sefer en güzeli. Bir öğüt: günde üç yerden fazlasını görmeye çalışma. Şehir kaçmıyor, ayakların kaçar.' }] },
    ilk_hayir: { ask: 'Daha önce de gelmiştim.', fact: 'Paris\'e daha önce de gelmiş.', say: [
      { t: 'O zaman işin kolay: bu kez bir de yukarı bak. İkinci gelişte insan süslemeleri görmeye başlar.' }] },
    tarih: { ask: 'Takı kim, neden yaptırdı?', topic: 'takın tarihini', keys: ['tarih', 'kim yap', 'napolyon', 'hangi yıl', 'mimar', 'neden yap', 'yapıl', 'chalgrin'], say: [
      { t: 'Napolyon, Austerlitz zaferinin ardından 1806\'da istedi. Mimarı Chalgrin. Ama tak ancak 1836\'da bitti; otuz yıl, ikisi de sonunu göremedi.' }],
      again: ['Kısaca bir daha: 1806\'da başladı, 1836\'da bitti, mimarı Chalgrin.'], to: ['otuz_yil', 'dugun', 'roma'] },
    otuz_yil: { ask: 'Neden otuz yıl sürdü?', topic: 'yapımın neden uzadığını', keys: ['otuz yıl', 'uzun sür', 'neden geç'], say: [
      { t: 'Temeli kazmak bile iki yıl aldı. Sonra Napolyon düştü, iş durdu; krallar gelip gitti. Louis-Philippe 1836\'da açtı.' }] },
    dugun: { ask: 'Napolyon hiç göremedi mi?', topic: 'tahtadan takı', keys: ['göreme', 'tahta', 'düğün'], say: [
      { t: 'Bir bakıma gördü: 1810\'da Marie-Louise ile Paris\'e girerken duvarlar daha alçaktı, yerine tahta ve bezden tam boy bir maket kurdular. Şehrin en büyük dekoru!' }] },
    roma: { ask: 'Roma\'daki taklara benziyor.', topic: 'Roma taklarını', keys: ['roma', 'benziyor', 'titus'], say: [
      { t: 'İyi göz! Titus Takı\'ndan esinlenildi, ama Chalgrin sütunları attı. Yalın bıraktı ki uzaktan, caddenin dibinden bile okunsun.' }] },
    olcu: { ask: 'Ne kadar büyük?', topic: 'takın ölçülerini', keys: ['yükse', 'metre', 'büyük', 'ölçü', 'geniş', 'boyu', 'kaç m'], say: [
      { t: '49,54 metre yüksek, 44,82 metre geniş, 22,21 metre derin. Yani altından on altı katlı bir apartmanın gölgesinde geçer gibi geçersin.' }],
      again: ['49,54 metre. Kırk dokuz elli dört. Turlarda ilk sorulan soru budur, uykumda bile söylerim.'], to: ['ucak', 'tepe'] },
    ucak: { ask: 'Altından uçak geçti mi gerçekten?', topic: 'altından geçen uçağı', keys: ['uçak', 'pilot', 'uçtu'], say: [
      { t: 'Geçti! 1919 yazında Charles Godefroy küçük bir çift kanatlıyla süzülüverdi. İki yanda birkaç metre pay vardı. Sakın sen deneme.' }] },
    tepe: { ask: 'Tepesine çıkılıyor mu?', topic: 'terası', keys: ['tepe', 'çık', 'teras', 'merdiven', 'basamak'], say: [
      { t: 'Gerçek hayatta evet, 284 basamakla. On iki caddeyi yıldız gibi görürsün. Bu oyunda teras yok; çevresini dolaşıp altından geçebiliyorsun.' }] },
    heykel: { ask: 'Heykelleri anlatır mısın?', topic: 'heykelleri', keys: ['heykel', 'kabartma', 'grup', 'süsleme'], say: [
      { t: 'Ayaklarda dört büyük grup var. Champs-Élysées\'ye bakan yüzde 1792 Gidişi ve 1810 Zaferi; arka yüzde 1814 Direnişi ve 1815 Barışı. Hangisinden başlayalım?' }],
      again: ['Dört grup: Gidiş, Zafer, Direniş, Barış. Hangisine bakıyoruz?'], to: ['marseillaise', 'zafer1810', 'direnis', 'baris', 'adlar'] },
    marseillaise: { ask: '1792 Gidişi', topic: 'La Marseillaise\'i', keys: ['marseillaise', '1792', 'gidiş', 'rude'], say: [
      { t: 'En ünlüsü. François Rude yaptı, herkes ona "La Marseillaise" der. Üstteki kanatlı kadın öyle bağırıyor ki taşın sesini duyarsın. Altında gönüllüler yola çıkıyor.' }], to: ['zafer1810', 'direnis', 'baris'] },
    zafer1810: { ask: '1810 Zaferi', topic: '1810 Zaferi\'ni', keys: ['1810', 'cortot'], say: [
      { t: 'Cortot\'nun işi. Zafer tanrıçası Napolyon\'un başına çelenk koyuyor. Rude\'ün yanında biraz uslu durur; fırtınayla salon gibi.' }], to: ['marseillaise', 'direnis', 'baris'] },
    direnis: { ask: '1814 Direnişi', topic: '1814 Direnişi\'ni', keys: ['1814', 'direniş', 'étex', 'etex'], say: [
      { t: 'Antoine Étex\'ten. Genç bir adam, dizlerine sarılan babası ve kucağında çocukla karısı arasında ayakta kalıyor. Bana göre dördünün en insanı.' }], to: ['marseillaise', 'zafer1810', 'baris'] },
    baris: { ask: '1815 Barışı', topic: '1815 Barışı\'nı', keys: ['1815', 'barış'], say: [
      { t: 'Bu da Étex\'in. Asker kılıcını kınına sokuyor, yanında anne, çocuk ve sabana koşulan bir boğa var. Savaş takının üstünde barış: güzel bir ironi.' }], to: ['marseillaise', 'zafer1810', 'direnis'] },
    adlar: { ask: 'İçerideki yazılar ne?', topic: 'duvardaki adları', keys: ['yazı', 'isim', 'ad yaz', 'general'], say: [
      { t: 'İç duvarlarda savaşların ve yüzlerce subayın adı kazılı. Altı çizili adlar savaş alanında ölenlerin. Parmakla değil, gözle oku; rica edeyim.' }] },
    asker: { ask: 'Yerdeki alev ne?', topic: 'Meçhul Asker\'i', keys: ['alev', 'ateş', 'asker', 'mezar', 'meçhul'], say: [
      { t: 'Meçhul Asker\'in mezarı. Birinci Dünya Savaşı\'nda ölen, kimliği bilinmeyen bir asker; 1921\'den beri burada yatıyor. Hepsinin yerine.' }],
      again: ['Meçhul Asker, 1921\'den beri. Yanında sesimizi biraz alçaltırız.'], to: ['alev', 'saygi'] },
    alev: { ask: 'Alev hiç sönmüyor mu?', topic: 'akşam törenini', keys: ['sönm', 'yakıl', 'alev ne zaman', 'tören', '18.30', '1923'], say: [
      { t: '1923\'te yakıldı. Her akşam 18.30\'da eski askerler gelip tazeler. Yağmurda, karda, her akşam. Denk gelirsen beş dakikanı ayır.' }] },
    saygi: { ask: 'Nasıl davranmalıyım?', topic: 'mezarın başında durmayı', keys: ['saygı', 'davran'], say: [
      { t: 'Mezarın üstüne basılmaz, zincirin dışında durulur. Bir an susmak yeter; kimse senden fazlasını beklemiyor.' }] },
    meydan: { ask: 'Bu meydan neden böyle?', topic: 'meydanı', keys: ['meydan', 'cadde', 'yıldız', 'étoile', 'etoile', 'trafik'], say: [
      { t: 'On iki cadde tek noktada buluşur; yukarıdan bakınca yıldız. Adı da oradan: Étoile. 1970\'ten beri resmî adı Charles de Gaulle, ama biz hâlâ Étoile deriz.' }], to: ['surucu', 'haussmann'] },
    surucu: { ask: 'Burada araba kullanılır mı?', topic: 'göbekteki trafiği', keys: ['araba', 'sürücü', 'göbek'], say: [
      { t: 'Kullanılır, ama şerit çizgisi yok; göbeğe girene yol verilir, geri kalanı cesaret. Ben yirmi yıldır metroya biniyorum.' }] },
    haussmann: { ask: 'On iki cadde hep var mıydı?', topic: 'caddeleri', keys: ['haussmann', 'on iki'], say: [
      { t: 'Hayır, önce beş kadardı. 1850\'lerde Haussmann yıldızı on ikiye tamamladı, çevresine de birbirine eş konaklar dizdirdi.' }] },
    foto: { one: true, ask: 'En iyi fotoğraf nereden çekilir?', topic: 'fotoğraf yerlerini', keys: ['foto', 'çek', 'kamera', 'açı', 'manzara'], say: [
      { if: { hour: [5, 12] }, t: 'Şimdi mi? Champs-Élysées kaldırımından: sabah güneşi o yüze vurur. Takı ortaya değil, biraz kenara al; cadde de konuşsun.' },
      { if: { hour: [12, 21] }, t: 'Bu saatte Grande-Armée tarafından: güneş arka yüze dönüyor. Altına girip kemerin tavanını da çek, rozetleri herkes atlar.' },
      { t: 'Gece takın kendisi ışık. Telefonu bir duvara daya, elin titremesin. Işıklı caddeyi kemerin içine sığdır.' }], to: ['foto_ev', 'foto_insan'] },
    foto_ev: { ask: 'Ben yapıları severim.', fact: 'Fotoğrafta en çok yapıları seviyor.', say: [{ t: 'O zaman köşeden bak: iki yüzü birden görürsün, tak o zaman derinleşir. Düz karşıdan çekince kartpostal olur.' }] },
    foto_insan: { ask: 'Ben insanları çekerim.', fact: 'Fotoğrafta en çok insanları seviyor.', say: [{ t: 'Güzel. Yalnız önce göz göze gel, başınla sor. Paris\'te bir gülümseme iyi bir objektiften ucuzdur.' }] },
    gecit: { ask: 'Karşıya nasıl geçilir?', topic: 'alt geçidi', keys: ['geçit', 'geçil', 'karşı', 'nasıl gid', 'yaya', 'alt geç'], say: [
      { t: 'Alt geçitten! Champs-Élysées kaldırımındaki merdivenden iner, takın dibinden çıkarsın. Göbekten koşan turistleri saymayı bıraktım, sen onlardan olma.' }],
      again: ['Alt geçit. Merdivenden in, yürü, çık. Arabalarla inatlaşma.'] },
    gununu: { ask: 'Bugün nasıl geçiyor?', topic: 'gününü', keys: ['nasılsın', 'günün', 'nasıl geç', 'naber'], say: [
      { if: { weather: 'yağmurlu' }, t: 'Yağmurda turistler kemerin altına sığınır, ben de anlatmaya başlarım. Kaçamazlar. En iyi günlerim yağmurlu günlerdir.' },
      { if: { hour: [18, 24] }, t: 'Ayaklarım şikâyetçi, sesim gidiyor, ama akşam ışığına bak. Eve böyle bir manzaradan dönen kaç kişi var?' },
      { t: 'İyi! Bugün biri bana takın hangi yıl Eyfel\'e bakacak şekilde döndürüldüğünü sordu. Ciddiyetimi korudum, o da başarı sayılır.' }] },
    oner: { ask: 'Yakında ne önerirsin?', topic: 'çevredeki yerleri', keys: ['öner', 'yakın', 'kafe', 'nereye', 'gez'], say: [
      { t: 'Önce şu köşedeki kafede bir kahve iç, sonra Champs-Élysées\'den aşağı yürü. Acelen varsa metro hemen şurada, ama acelen varsa Paris\'te ne işin var?' }] },
    hosca: { ask: 'Hoşça kal.', end: true, keys: ['hoşça kal', 'hoşçakal', 'görüşürüz', 'güle güle', 'au revoir', 'bay bay'], say: [
      { if: { name: true }, t: 'Au revoir, {oyuncu} ! Yukarı bakmayı unutma.' },
      { if: { hour: [18, 24] }, t: 'Bonne soirée ! Alev törenine denk gelirsen beni hatırla.' },
      { t: 'Au revoir ! Alt geçidi kullan, söz mü?' }] },
  },
  quick: [
    { keys: ['teşekkür', 'sağ ol', 'sağol', 'merci'], t: 'Rica ederim! Bir taşı daha tanıdın, benim günüm kurtuldu.' },
    { keys: ['merhaba', 'selam', 'günaydın', 'iyi akşamlar', 'iyi günler', 'bonjour', 'bonsoir', 'salut'], t: 'Selam selam! Boynunu hazırla, yukarı bakacağız. Neyi merak ediyorsun?' },
    { keys: ['evet', 'tamam', 'peki', 'olur', 'hayır', 'yok'], t: 'Güzel. Tak hâlâ yerinde; başka ne anlatayım?' },
  ],
  fallback: ['Şunu bana sonra bir daha sor, aklım gruptaydı. İstersen takı anlatayım.', 'Bunu bilmiyorum, uydurmak da dedemin işiydi. Taş, tarih, heykel sorarsan buradayım.', 'Pardon, trafik gürültüsünden duyamadım. Takla ilgili bir şey mi sormuştun?'],
  refuse: 'O konuya girmeyelim, olur mu? Ben taş ve tarih adamıyım.',
};
