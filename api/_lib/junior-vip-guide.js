/**
 * Junior VIP — "nereden / nasıl" rehberi. Öğrenciye ve veliye verilecek hazır cevaplar.
 *
 * Adımlar ekrandaki gerçek menü ve düğme adlarıyla yazılmıştır; bir menünün/düğmenin adı değişirse
 * buradaki metin de değişmelidir. Aynı metinler yapay zekâya da bilgi olarak verilir.
 * Velinin öğrenci sayfalarına yetkisi yoktur: veli cevabı yalnız veli paneline yönlendirir.
 */
import { trNorm } from './junior-vip-text.js';
import { JUNIOR_VIP_TEACHER_GUIDE, TEACHER_TASK } from './junior-vip-teacher-guide.js';

const OGRENCI_HESABI = 'Derse girmek ve dosya indirmek için panele öğrencinin hesabıyla (öğrencinin e-postası ve şifresi) giriş yapılır; veli hesabından derse girilemez.';

const go = (path, label) => ({ type: 'navigate', path, label });

/** Sıra önemlidir: ilk eşleşen konu kazanır (özel olan genel olandan önce). */
export const JUNIOR_VIP_GUIDE = [
  {
    id: 'yazili_pdf',
    match: /^(?!.*\byazili.*\b(not|puan|sonuc)).*(\byazili(?!lar(im|imi)?\b)|\byazililar.*\b(pdf|indir|hazir|calis|soru)|\bfoy|\bpdf|\bkonu ozet)/,
    student: {
      reply:
        'Yazılı PDF\'lerin "Yazılıya Hazırlık" sayfasında, şimdi açıyorum.\n1. Sınıfını ve dönemi seç.\n2. "Ders seçin" bölümünden dersine bas.\n3. 1. veya 2. Yazılı altındaki çalışmanın yanındaki "İndir" düğmesine bas.\nBilgisayarda soldaki menüden: Öğrenci Paneli > Yazılıya Hazırlık. Telefonda bana "yazılı PDF" yazman yeterli.',
      action: go('/yazili-hazirlik', 'Yazılıya Hazırlık')
    },
    parent: {
      reply: `Yazılı PDF'leri öğrenci panelindedir, veli hesabından indirilemez.\n1. Çıkış yapıp öğrencinin e-postası ve şifresiyle giriş yapın.\n2. Bilgisayarda soldan Öğrenci Paneli > Yazılıya Hazırlık'ı açın; telefonda Junior VIP'e "yazılı PDF" yazın, sayfayı açar.\n3. Dönemi ve dersi seçip çalışmanın yanındaki "İndir" düğmesine basın.`
    }
  },
  {
    id: 'yazili_not',
    match: /\byazili/,
    student: {
      reply: 'Okul yazılı notların "Yazılılarım" sayfasında, şimdi açıyorum. Bilgisayarda soldaki menüden: Öğrenci Paneli > Yazılılarım.',
      action: go('/student-dashboard/yazili', 'Yazılılarım')
    },
    parent: {
      reply: 'Okul yazılı notları veli panelindeki "Yazılılar" sekmesindedir; notları siz de girebilirsiniz. Sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=yazililar', 'Yazılılar')
    }
  },
  {
    id: 'kayit_izle',
    match: /\b(ders(in|ler|lerin)? )?(kaydi|kayitlari|kaydini|kayitlarini|tekrarini)\b.*\b(izle|nere|nasil|bul)|\bkacirdigim ders/,
    student: {
      reply:
        'Biten dersin kaydını "Canlı Grup Dersleri" sayfasından izleyebilirsin, şimdi açıyorum. Soldaki okla dersin olduğu haftaya geç ve dersin kartındaki "Kaydı izle" düğmesine bas. Düğme yoksa o dersin kaydı henüz hazır olmayabilir.',
      action: go('/class-schedule', 'Canlı Grup Dersleri')
    },
    parent: {
      reply: `Ders kayıtları öğrenci panelindedir. Öğrencinin hesabıyla girip Canlı Grup Dersleri sayfasında dersin olduğu haftaya geçin ve dersin kartındaki "Kaydı izle" düğmesine basın.`
    }
  },
  {
    id: 'ozel_ders',
    match: /\bozel ders|\bbirebir|\bbire bir/,
    student: {
      reply:
        'Özel dersine "Canlı özel derslerim" sayfasından girersin, şimdi açıyorum. Yaklaşan dersin kartındaki "Derse Katıl" düğmesine bas; düğme ders saati yaklaşınca açılır. Menüde: Ders & Görüşmeler (telefonda alttaki "Dersler") > Canlı özel derslerim.',
      action: go('/canli-ozel-ders', 'Canlı özel derslerim')
    },
    parent: {
      reply: `Özel derse öğrencinin hesabıyla girilir: Ders & Görüşmeler (telefonda alttaki "Dersler") > Canlı özel derslerim > "Derse Katıl". Düğme ders saati yaklaşınca açılır. Yeni özel ders talebiniz varsa "İstek / Soru" sekmesinden bize yazabilirsiniz.`
    }
  },
  {
    id: 'etut',
    match: /\betu[td]/,
    student: {
      reply:
        'Etüt Sınıfları sayfasını açıyorum. Sınıfının kartındaki "Etüte Katıl" düğmesine bas. Açılan ekranda Name alanına kendi adını, Access Code alanına 123456 yaz. Menüde: Akademik Merkez > Etüt Sınıfları (telefonda alttaki "Merkez").',
      action: go('/academic-center?tab=study', 'Etüt Sınıfları')
    },
    parent: {
      reply: `Etüde öğrencinin hesabıyla girilir: Akademik Merkez (telefonda alttaki "Merkez") > Etüt Sınıfları > "Etüte Katıl". Açılan ekranda Name alanına öğrencinin adı, Access Code alanına 123456 yazılır.`
    }
  },
  {
    id: 'deneme_takvim',
    match: /\bdeneme.*\b(takvim|program|ne zaman|hangi gun|tarih)|\bsinav takvim/,
    student: {
      reply: 'Deneme günlerini "Deneme Sınav Takvimi" sayfasında görürsün, şimdi açıyorum. Telefonda alttaki "Merkez" sayfasından da ulaşabilirsin.',
      action: go('/deneme-takvimi', 'Deneme Sınav Takvimi')
    },
    parent: {
      reply: `Deneme takvimi öğrenci panelindeki "Deneme Sınav Takvimi" sayfasındadır; öğrencinin hesabıyla açılır. Derslerin gün ve saatlerini ise veli panelindeki "Ders Programı" sekmesinde görebilirsiniz, açıyorum.`,
      action: go('/veli-paneli?tab=program', 'Ders Programı')
    }
  },
  {
    id: 'deneme_sonuc',
    match: /\bdeneme.*\b(sonuc|net|karne|puan|analiz)|\bhata (karne|kitapcig)|\bkarne/,
    student: {
      reply:
        'Deneme/Optik sayfasını açıyorum: "Sonuçlarım" sekmesinde sınav sonuçların, "Analizlerim" sekmesinde ayrıntılı analizin var. Netlerini Öğrenci Paneli > Deneme sınavları sayfasında da görebilirsin.',
      action: go('/academic-center?tab=exam', 'Deneme / Optik')
    },
    parent: {
      reply: 'Deneme sonuçları, netler ve karneler veli panelindeki "Denemeler" sekmesindedir. Sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=denemeler', 'Denemeler')
    }
  },
  {
    id: 'deneme_giris',
    match: /\bdeneme|\boptik/,
    student: {
      reply:
        'Deneme/Optik sayfasını açıyorum. Canlı denemeye girmek için sınıfının kartındaki "Deneme Sınıfına Katıl" düğmesine bas; cevaplarını aynı sayfadaki optik formla işaretle. Deneme Kulübü öğrencileri de denemeye buradan girer. Sayfada kısa bir anlatım videosu da var. Menüde: Akademik Merkez > Deneme / Optik.',
      action: go('/academic-center?tab=exam', 'Deneme / Optik')
    },
    parent: {
      reply: `Denemeye öğrencinin hesabıyla girilir: Akademik Merkez (telefonda alttaki "Merkez") > Deneme / Optik > "Deneme Sınıfına Katıl". Cevaplar aynı sayfadaki optik formla işaretlenir. Sonuçları siz "Denemeler" sekmesinden görürsünüz. Deneme Kulübü'ne yeni kayıt için "İstek / Soru" sekmesinden bize yazabilirsiniz.`
    }
  },
  {
    id: 'devamsizlik',
    match: /\bdevamsiz|\byoklama|\bderse? (girdi|katildi|girmis|katilmis|girmedi|katilmadi)|\bderslere (giriyor|katiliyor)/,
    parent: {
      reply: 'Hangi derslere katıldığını, geç kaldığını ya da katılmadığını "Devamsızlık" sekmesinde görebilirsiniz. Sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=devamsizlik', 'Devamsızlık')
    }
  },
  {
    id: 'sifre',
    match: /\bsifre/,
    student: {
      reply: 'Şifreni "Profilim" sayfasından değiştirebilirsin, şimdi açıyorum. "Şifre değiştir" bölümüne yeni şifreni iki kez yazıp kaydet (en az 6 karakter).',
      action: go('/my-profile', 'Profilim')
    },
    parent: {
      reply: 'Veli panelinin sağ üstündeki "Şifre" düğmesinden şifrenizi değiştirebilirsiniz; paneli açıyorum. Öğrencinin şifresi ise öğrenci hesabındaki "Profilim" sayfasından değişir.',
      action: go('/veli-paneli', 'Veli Paneli')
    }
  },
  {
    id: 'gorusme',
    match: /\bgorusme|\bkoc(um|umuz|la|umla|umuzla)\b/,
    student: {
      reply: 'Koçunla görüşmelerin "Görüşmelerim" sayfasında, şimdi açıyorum. Menüde: Ders & Görüşmeler (telefonda alttaki "Dersler") > Görüşmelerim.',
      action: go('/student-meetings', 'Görüşmelerim')
    },
    parent: {
      reply: 'Koç görüşmesine öğrencinin hesabıyla girilir: Ders & Görüşmeler > Görüşmelerim. Görüşme talebinizi "İstek / Soru" sekmesinden iletebilirsiniz, sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=istek', 'İstek / Soru')
    }
  },
  {
    id: 'soru_sor',
    match: /\bsoru(mu|yu|lari|larimi)? (nasil |nereden |nereye )?sor|\bsoru sor|\bogretmen(e|ime|imize)\b.*\bsor/,
    student: {
      reply: '"Soru Sor" sayfasını açıyorum. Dersini seç, sorunun fotoğrafını ekle ve gönder. Gönderdiğin sorular aynı sayfadaki "Sorularım" bölümünde durur.',
      action: go('/soru-sor', 'Soru Sor')
    },
    parent: {
      reply: 'Bize sorularınızı "İstek / Soru" sekmesinden yazabilirsiniz; cevap aynı sekmede görünür. Sekmeyi açıyorum. Öğrenci ders sorularını kendi hesabındaki "Soru Sor" sayfasından gönderir.',
      action: go('/veli-paneli?tab=istek', 'İstek / Soru')
    }
  },
  {
    id: 'odev',
    match: /\bodev|\banimasyon/,
    student: {
      reply: 'Ödevlerin "Ödevlerim ve Animasyonlarım" sayfasında, şimdi açıyorum. Menüde: Ders & Görüşmeler (telefonda alttaki "Dersler").',
      action: go('/edu-derslerim', 'Ödevlerim ve Animasyonlarım')
    },
    parent: {
      reply: 'Ödevler öğrencinin hesabındaki "Ödevlerim ve Animasyonlarım" sayfasındadır. Haftalık çalışma durumunu "Haftalık Çalışma" sekmesinde görebilirsiniz, açıyorum.',
      action: go('/veli-paneli?tab=calisma', 'Haftalık Çalışma')
    }
  },
  {
    id: 'kitap',
    match: /\bkita(p|b)|\bkargo/,
    student: {
      reply: 'Okuduğun kitaplar "Kitaplarım" sayfasında, şimdi açıyorum. Menüde: Öğrenci Paneli > Kitaplarım.',
      action: go('/student-dashboard/kitaplar', 'Kitaplarım')
    },
    parent: {
      reply: 'Kitap siparişi ve kargo ile ilgili sorularınızı "İstek / Soru" sekmesinden bize yazabilirsiniz, sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=istek', 'İstek / Soru')
    }
  },
  {
    id: 'haftalik_calisma',
    match: /\bhaftalik (plan|calisma|hedef)|\bkac soru/,
    student: {
      reply: 'Haftalık planını açıyorum. Plana çalışma eklemek için bana "bugünkü planıma matematik 40 soru ekle" diyebilirsin. Menüde: Öğrenci Paneli > Haftalık plan.',
      action: go('/weekly-planner', 'Haftalık plan')
    },
    parent: {
      reply: 'Haftalık hedefleri ve çözülen soruları "Haftalık Çalışma" sekmesinde görebilirsiniz. Sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=calisma', 'Haftalık Çalışma')
    }
  },
  {
    id: 'canli_ders',
    match: /^(?=.*\bders)(?=.*\b(gir|katil|nere|nerd|baglan|gorunm|gorem|bulam|acil|acam|link))(?!.*\bcalis)/,
    student: {
      reply:
        'Canlı Grup Dersleri sayfasını açıyorum. Takvimde bugünü seç ve dersin kartındaki "Katıl" düğmesine bas. Name alanına kendi adını, Access Code alanına 123456 yaz. Dersini göremiyorsan sarı "Bugün" düğmesine bas; başka bir haftada olabilirsin. Menüde: Ders & Görüşmeler (telefonda alttaki "Dersler") > Canlı Grup Dersleri.',
      action: go('/class-schedule', 'Canlı Grup Dersleri')
    },
    parent: {
      reply: `Canlı derse öğrencinin hesabıyla girilir: Ders & Görüşmeler (telefonda alttaki "Dersler") > Canlı Grup Dersleri > dersin kartındaki "Katıl". Name alanına öğrencinin adı, Access Code alanına 123456 yazılır. Ders görünmüyorsa sarı "Bugün" düğmesine basın. Ders saatlerini siz "Ders Programı" sekmesinden takip edebilirsiniz.`
    }
  },
  {
    id: 'hesap',
    match: /\bogrenci(nin|min|mizin)? (hesab|panel|giris)|\bcocugumun (hesab|panel)|\bhesab/,
    parent: {
      reply: `${OGRENCI_HESABI} Öğrencinin giriş bilgisi elinizde yoksa "İstek / Soru" sekmesinden bize yazın.`
    }
  },
  {
    id: 'iletisim',
    match: /\b(iletisim|ulas|yetkili|sikayet|talep|istek|odeme|taksit|fatura|yonetim)/,
    parent: {
      reply: '"İstek / Soru" sekmesinden bize yazabilirsiniz; cevabımız aynı sekmede görünür. Sekmeyi açıyorum.',
      action: go('/veli-paneli?tab=istek', 'İstek / Soru')
    }
  }
];

/** Veli panelinde açılabilecek sayfalar (velinin yetkisi yalnız kendi panelinedir). */
export const JUNIOR_VIP_PARENT_NAV = [
  { label: 'Veli Paneli', path: '/veli-paneli', keywords: ['veli paneli', 'ana sayfa', 'özet'] },
  { label: 'Ders Programı', path: '/veli-paneli?tab=program', keywords: ['ders programı', 'program'] },
  { label: 'Haftalık Çalışma', path: '/veli-paneli?tab=calisma', keywords: ['haftalık çalışma'] },
  { label: 'Devamsızlık', path: '/veli-paneli?tab=devamsizlik', keywords: ['devamsızlık', 'yoklama'] },
  { label: 'Denemeler', path: '/veli-paneli?tab=denemeler', keywords: ['deneme'] },
  { label: 'Yazılılar', path: '/veli-paneli?tab=yazililar', keywords: ['yazılı notları', 'yazılılar'] },
  { label: 'İstek / Soru', path: '/veli-paneli?tab=istek', keywords: ['istek', 'soru'] }
];

const HOW =
  /\b(nasil|nere\w*|nerde\w*|nerden|hangi (sayfa|bolum|sekme|menu)\w*|indir\w*|bulam\w*|gorunm\w*|goremi\w*|gorem\w*|girem\w*|giremi\w*|katilam\w*|acilm\w*|acam\w*|yapam\w*|ne yap\w*|yardim|tarif)\b/;

export function isHowQuestion(text) {
  return HOW.test(trNorm(text));
}

/** Öğretmenin tarif istediği mesaj ("nasıl" demese de: "dersi 10 dk ertele"). */
export function isTeacherHelp(text) {
  return isHowQuestion(text) || TEACHER_TASK.test(trNorm(text));
}

const topicsFor = (panel) => (panel === 'teacher' ? JUNIOR_VIP_TEACHER_GUIDE : JUNIOR_VIP_GUIDE);

/** Konu eşleşmesi. Bu panelde cevabı olmayan konu atlanır. */
export function matchGuide(text, panel) {
  const t = trNorm(text);
  for (const g of topicsFor(panel)) {
    if (g[panel] && g.match.test(t)) return { id: g.id, reply: g[panel].reply, actions: g[panel].action ? [{ ...g[panel].action }] : [] };
  }
  return null;
}

/** "yazılı pdf", "etüt sınıfı" gibi yalnız konu adından oluşan kısa mesaj. */
export function matchGuideShort(text, panel) {
  if (trNorm(text).split(' ').length > 4) return null;
  return matchGuide(text, panel);
}

/** Yapay zekâ talimatına eklenen bilgi metni. */
export function guideForPrompt(panel) {
  const lines = topicsFor(panel).filter((g) => g[panel]).map((g) => `- ${g.id}: ${g[panel].reply.replace(/\n/g, ' ')}`);
  return lines.join('\n');
}
