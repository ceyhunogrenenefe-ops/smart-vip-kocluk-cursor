/**
 * Junior VIP — öğretmenin "nereden / nasıl" rehberi (hazır cevaplar + yapay zekâya bilgi).
 *
 * Adımlar ekrandaki gerçek menü ve düğme adlarıyla yazılmıştır; bir menünün/düğmenin adı değişirse
 * buradaki metin de değişmelidir. Junior VIP öğretmen adına ders ekleyip değiştirmez, yolu gösterir.
 */
const go = (path, label) => ({ type: 'navigate', path, label });

const OZEL = go('/canli-ozel-ders/derslerim', 'Özel Derslerim');
const GRUP = go('/class-live-lessons', 'Canlı Grup Dersi');

const topic = (id, match, reply, action) => ({ id, match, teacher: { reply, ...(action ? { action } : {}) } });

/** Sıra önemlidir: ilk eşleşen konu kazanır (özel olan genel olandan önce). */
export const JUNIOR_VIP_TEACHER_GUIDE = [
  topic(
    'yoklama',
    /\byoklama|\bdevamsiz/,
    'Yoklamayı "Canlı Grup Dersi" sayfasından alırsınız, şimdi açıyorum.\n1. Sınıfı seçin, takvimde dersin kartındaki "Yoklama" düğmesine basın.\n2. Her öğrenci için Katıldı, Katılmadı, Geç ya da İzinli seçin. Kamerasını açmayanlarda "Kamera kapalı"yı işaretleyin.\n3. Kaydedin. Kaydettiğinizde katılmayanların velisine mesaj gidebilir; işaretleri önce kontrol edin.\nGeçmiş yoklamalar menüdeki "Yoklama raporu" sayfasındadır.',
    GRUP
  ),
  topic(
    'ses_mikrofon',
    /\bmikrofon|\bses(i|im|imi|ini|ler|li)?\b|\bduy(ul|am|mu|ma)|\bkamera/,
    'Canlı derste ses ve mikrofon için:\n1. Derse girince çıkan soruda "Yalnızca dinle" yerine mikrofonlu katılımı seçin.\n2. Tarayıcı mikrofon ya da kamera izni isterse "İzin ver" deyin.\n3. Ders ekranındaki mikrofon simgesi üstü çizgiliyse kapalıdır; bir kez basıp açın. Kamera simgesi de aynı şekilde çalışır.\nHâlâ ses yoksa adres çubuğunun solundaki simgeden mikrofon iznini açıp sayfayı yenileyin, doğru mikrofonun seçili olduğuna ve başka bir programın (Zoom gibi) onu kullanmadığına bakın. Zoom\'da açılan derste "Bilgisayar sesiyle katıl" seçeneğine basın.'
  ),
  topic(
    'yazili_pdf',
    /\byazili|\bfoy|\bpdf/,
    '"Yazılıya Hazırlık" sayfasını açıyorum. Sınıfı, dersi ve dönemi seçin.\n- Görmek için: çalışmanın yanındaki "İndir" düğmesine basın.\n- Eklemek için: 1. veya 2. Yazılı altındaki çalışmada "PDF yükle" düğmesine basın; öğrenciler aynı yerden indirir.\nSınıf listesi boşsa sizi sınıfa yönetimin eklemesi gerekir.',
    go('/yazili-hazirlik', 'Yazılıya Hazırlık')
  ),
  topic(
    'deneme_takvim',
    /\bdeneme.*\b(takvim|program|ne zaman|hangi gun|tarih)|\bsinav takvim/,
    'Deneme günlerini "Deneme Sınav Takvimi" sayfasında görürsünüz, şimdi açıyorum.',
    go('/deneme-takvimi', 'Deneme Sınav Takvimi')
  ),
  topic(
    'deneme_sonuc',
    /\bdeneme|\bkarne|\bhata kitapcig|\bsinav.*\b(sonuc|analiz|net)|\bnetler/,
    'Deneme sonuçları "Edesis sınav analizi" sayfasında, şimdi açıyorum.\n1. Üstten öğrenciyi ve sınav türünü seçin.\n2. "Analiz" sekmesinde netler ile ders ve konu kırılımı, "Karne ve raporlar" sekmesinde karne PDF\'leri vardır.\nÖğrenci listede yoksa size atanmamış olabilir.',
    go('/edesis-analiz', 'Edesis sınav analizi')
  ),
  topic(
    'kayit_izle',
    /\b(ders|dersin|derslerin|dersimin) (kaydi|kayitlari|kaydini|kayitlarini|tekrari)|\bkaydi(ni)? izle/,
    'Biten grup dersinin kaydı "Canlı Grup Dersi" sayfasındadır, şimdi açıyorum. Sınıfı seçip dersin olduğu haftaya geçin ve dersin kartındaki "Kaydı izle" düğmesine basın. Düğme yoksa kayıt henüz hazır olmayabilir.',
    GRUP
  ),
  topic(
    'grup_saat_degistir',
    /^(?!.*\b(ozel ders|birebir|bire bir))(?=.*\b(grup|sinif))(?=.*\b(ertele|gecik|kaydir|saat|duzenle|degistir|one al|geciyor|gec basla))/,
    'Grup dersinin saatini "Canlı Grup Dersi" sayfasından değiştirirsiniz, şimdi açıyorum.\n1. Sınıfı seçin, dersin kartındaki "Düzenle" düğmesine basın.\n2. "Gecikme / erken bitiş" bölümünde "+10 dk" gibi bir düğmeye basın; başlangıç ve bitiş birlikte kayar.\n3. Seri dersse yalnız bugün için "Yalnızca bu oturum" seçili kalsın, "Kaydet"e basın.\n"Düzenle" telefondaki günlük görünümde çıkmaz; bilgisayardan yapın. Yeni saati öğrencilere ayrıca haber verin.',
    GRUP
  ),
  topic(
    'grup_ders_ekle',
    /^(?!.*\b(ozel ders|birebir|bire bir))(?=.*\b(grup|sinif))(?=.*\b(ekle|olustur|planla|tanimla|yeni|ata))/,
    '"Canlı Grup Dersi" sayfasını açıyorum.\n1. Sınıfı seçin ve "Ders ekle" bölümüne gelin.\n2. Tarihi, tekrarı, süreyi, saati ve ders adını girin.\n3. "Tarihli oturumları oluştur" düğmesine basın. Toplantı bağlantısını boş bırakırsanız sistem kendisi oluşturur.\nSınıf görünmüyorsa sizi o sınıfa yönetimin eklemesi gerekir.',
    GRUP
  ),
  topic(
    'ders_ertele',
    /\bertele|\bgecik|\bkaydir|\bgec basla|\bgec kal|\bdakika (sonra|gec|ileri)|\bdk (sonra|gec|ileri)|^(?=.*\bders)(?=.*\b(saat|tarih|gun|sure))(?=.*\b(degis|duzen|duzelt|guncelle))|\bders\w* (duzenle|degistir)/,
    'Özel dersin saatini "Özel Derslerim" sayfasından değiştirirsiniz, şimdi açıyorum.\n1. Ders listesinde dersi bulup "Düzenle"ye basın. Tekrarlayan dersler tek satırda toplanır; önce satırı açın.\n2. "Başlangıç" saatini yazın. 10 dakika erteleme için 18:00\'i 18:10 yapın; bitiş süreye göre kayar.\n3. Yalnız bugün içinse "Yalnızca bu ders" seçili kalsın, "Kaydet"e basın.\nSistem değişikliği öğrenciye ayrıca mesaj olarak göndermez, siz haber verin. Grup dersinde "Canlı Grup Dersi" sayfasındaki dersin "Düzenle" penceresinde "+10 dk" düğmesi vardır.',
    OZEL
  ),
  topic(
    'ders_iptal',
    /^(?=.*\bders)(?=.*\b(iptal|sil|kaldir))/,
    'Özel dersi iptal etmek için "Özel Derslerim" sayfasını açıyorum. Ders listesinde dersi bulun; yapılmayacaksa "İptal et", yanlış eklendiyse "Sil" deyin. Öğrenciye ayrıca haber verin. Grup dersinde aynı işlem "Canlı Grup Dersi" sayfasındaki dersin "Düzenle" penceresinde, "Ders durumu" alanından yapılır.',
    OZEL
  ),
  topic(
    'ogrenci_atama',
    /^(?=.*\bogrenci)(?=.*\b(bana|listede|gorunm|yok|bulam|cikm))|^(?!.*\bders)(?=.*\bogrenci)(?=.*\b(ata|tanimla|ekle))/,
    'Bir öğrenciye özel ders ekleyebilmeniz için öğrencinin önce size tanımlanması gerekir. Bu tanımı yönetim ya da koç yapar; öğrenci listenizde yoksa onlara yazın. Tanımlandıktan sonra dersleri kendiniz eklersiniz. Size tanımlı öğrencileri "Öğrenciler" sekmesinde görürsünüz, açıyorum.',
    go('/canli-ozel-ders/ogrenciler', 'Öğrenciler')
  ),
  topic(
    'ders_ekle',
    /^(?=.*\bders)(?=.*\b(ekle|olustur|planla|tanimla|yeni|ata))/,
    'Yeni özel dersi "Özel Derslerim" sayfasından eklersiniz, şimdi açıyorum.\n1. "Yeni canlı özel ders" düğmesine basın.\n2. Öğrenciyi, ders adını, tarihi, başlangıç saatini ve süreyi girin. Bağlantıyı boş bırakırsanız sistem kendisi oluşturur.\n3. Her hafta yapılacaksa "Tekrarlayan ders" kutusunu işaretleyip son tarihi seçin.\n4. "Kaydet"e basın.\nÖğrenci listede yoksa size tanımlanması için yönetime ya da koçuna yazın. Grup dersi eklemek için "grup dersi nasıl eklerim" diye sorabilirsiniz.',
    OZEL
  ),
  topic(
    'musaitlik',
    /\bmusait|\buygun saat/,
    '"Müsaitlik Takvimim" sayfasını açıyorum. Ders verebileceğiniz saatin hücresine bir kez basın, "Müsait" olur; yeniden basarsanız kapanır. Haftalık düzeniniz sonraki haftalara aktarılır. Rezervasyon olan saat değişmez.',
    go('/musaitlik-takvimim', 'Müsaitlik takvimim')
  ),
  topic(
    'sifre',
    /\bsifre/,
    'Şifrenizi "Profilim" sayfasından değiştirirsiniz, şimdi açıyorum. "Şifre değiştir" bölümüne yeni şifrenizi iki kez yazıp kaydedin (en az 6 karakter).',
    go('/my-profile', 'Profilim')
  ),
  topic(
    'profil',
    /\bprofil|\bfotograf|\bvitrin|\btanitim|\bucret/,
    '"Profilimi Düzenle" sayfasını açıyorum. Fotoğrafınızı, tanıtım bilgilerinizi ve özel ders ücretinizi buradan girersiniz. Ücret hemen yayına girer; diğer bilgiler onaylandıktan sonra sitede görünür.',
    go('/profilimi-duzenle', 'Profilimi düzenle')
  ),
  topic(
    'odev',
    /\bodev|\banimasyon/,
    '"Ödevlerim ve Animasyonlarım" sayfasını açıyorum; ödev verme ve animasyon ekleme buradadır. Adımları gösteren kısa video "Yardım" sayfasında.',
    go('/edu-panel', 'Ödevlerim ve Animasyonlarım')
  ),
  topic(
    'soru_havuzu',
    /\bsoru havuz|\bogrenci\w* soru|\bsoru\w* (cevapla|yanitla|coz)/,
    '"Soru Havuzu" sayfasını açıyorum. Nasıl kullanıldığını gösteren kısa video "Yardım" sayfasında.',
    go('/soru-havuzu', 'Soru Havuzu')
  ),
  topic(
    'ozel_ders',
    /\bozel ders|\bbirebir|\bbire bir/,
    'Özel dersleriniz "Özel Derslerim" sayfasında, şimdi açıyorum. Dersi başlatmak için dersin kartındaki "Dersi Başlat" düğmesine basın; düğme ders saatinden 2 saat önce açılır. Ders bitince "Ders yapıldı" düğmesine basın. Haftalık görünüm üstteki "Takvim" sekmesindedir.',
    OZEL
  ),
  topic(
    'canli_ders',
    /^(?=.*\b(ders|etu[td]))(?=.*\b(gir|katil|basla|nere|nerd|baglan|gor|bulam|acil|acam|link|davet))/,
    '"Canlı Grup Dersi" sayfasını açıyorum. Sınıfı seçin ve dersin kartındaki "Katıl" düğmesine basın. "Davet linki" düğmesi, öğrenciye gönderebileceğiniz bağlantıyı kopyalar. Dersi göremiyorsanız doğru haftada olduğunuza bakın. Birebir dersler ayrı sayfadadır: Canlı Özel Ders.',
    GRUP
  )
];

/** "nasıl" demeden de tarif istenen işler: "dersi 10 dk ertele", "sesim gitmiyor", "yeni ders ekleyeceğim". */
export const TEACHER_TASK =
  /\b(ertele\w*|gecik\w*|kaydir\w*|ekle\w*|olustur\w*|degis\w*|duzenle\w*|iptal\w*|mikrofon\w*|kamera\w*|sesi?m?|duyul\w*|duyam\w*|duymu\w*|yukle\w*|sifre\w*)\b/;
