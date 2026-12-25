/**
 * Yazılıya hazırlık — kurumun hazır çalışmaları (5–11. sınıf, 1. dönem 2. yazılı).
 *
 * PDF'ler onlinevipdershane.com'daki Yazılı Soruları bölümünde yayındadır; burada yalnızca
 * adresleri üretilir. Tabloya satır yazılmaz: öğretmen takibi ve hatırlatma listesi
 * öğretmenin kendi yüklemelerini saymaya devam eder, yeni açılan sınıflar da otomatik görür.
 *
 * 1. çalışma: konu özeti · 2. çalışma: yazılı soruları · 3. çalışma: 100 soruluk çalışma (yalnız 5–8)
 */

/** PDF'lerin sahibi kurum: Online Vip Dershane Ders ve Koçluk. Başka kurumlara gösterilmez. */
export const HAZIR_KURUM_ID = '73323d75-eea1-4552-8bba-d50555423589';
export const HAZIR_YUKLEYEN = 'Online VIP Dershane';

const KOK = 'https://onlinevipdershane.com/assets/yazili-sorulari/2026-2027-1-donem-2-yazili';
const YAYIN = '2026-12-24T21:00:00.000Z';
const ON_EK = 'hazir';
const DONEM = 1;
const YAZILI = 2;

const ORTAOKUL = [5, 6, 7, 8];
const LISE = [9, 10, 11];
const SEVIYELER = [...ORTAOKUL, ...LISE];

const CALISMALAR = [
  { calisma: 1, ek: 'konu-ozeti', ad: 'Konu özeti', siniflar: SEVIYELER },
  { calisma: 2, ek: 'sorulari', ad: 'Yazılı soruları', siniflar: SEVIYELER },
  { calisma: 3, ek: '100-soruda', ad: '100 soruluk ek çalışma', siniflar: ORTAOKUL }
];

const DERSLER = [
  { key: 'turkce', slug: 'turkce', ad: 'TÜRKÇE', siniflar: [5, 6, 7, 8], esles: (s) => s === 'turkce' },
  { key: 'matematik', slug: 'matematik', ad: 'MATEMATİK', siniflar: SEVIYELER, esles: (s) => s === 'matematik' },
  {
    key: 'fen',
    slug: 'fen-bilimleri',
    ad: 'FEN BİLGİSİ',
    siniflar: [5, 6, 7, 8],
    esles: (s) => ['fen', 'fen bilgisi', 'fen bilimleri'].includes(s)
  },
  { key: 'sosyal', slug: 'sosyal-bilgiler', ad: 'SOSYAL BİLGİLER', siniflar: [5, 6, 7], esles: (s) => s === 'sosyal bilgiler' },
  { key: 'inkilap', slug: 'inkilap-tarihi', ad: 'İNKILAP TARİHİ', siniflar: [8], esles: (s) => /inkilap/.test(s) },
  { key: 'ingilizce', slug: 'ingilizce', ad: 'İNGİLİZCE', siniflar: [5, 6, 7, 8], esles: (s) => s === 'ingilizce' },
  { key: 'din', slug: 'din-kulturu', ad: 'DİN KÜLTÜRÜ', siniflar: [5, 6, 7, 8], esles: (s) => /^din( |$)/.test(s) },
  {
    key: 'edebiyat',
    slug: 'edebiyat',
    ad: 'EDEBİYAT',
    siniflar: LISE,
    esles: (s) => ['edebiyat', 'turk dili ve edebiyati'].includes(s)
  },
  { key: 'fizik', slug: 'fizik', ad: 'FİZİK', siniflar: LISE, esles: (s) => s === 'fizik' },
  { key: 'kimya', slug: 'kimya', ad: 'KİMYA', siniflar: LISE, esles: (s) => s === 'kimya' },
  { key: 'biyoloji', slug: 'biyoloji', ad: 'BİYOLOJİ', siniflar: LISE, esles: (s) => s === 'biyoloji' }
];

function sade(ders) {
  return String(ders || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/â/g, 'a')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sınıfın seviyesi 5–11 değilse ya da sınıf başka kurumdaysa null. LGS sınıfları 8. sınıftır. */
export function hazirSeviye(sinif) {
  if (String(sinif?.institution_id || '') !== HAZIR_KURUM_ID) return null;
  const s = String(sinif?.class_level || '').trim().toLocaleUpperCase('tr');
  if (s === 'LGS') return 8;
  return SEVIYELER.find((n) => String(n) === s) ?? null;
}

/** Ders programda ya da öğretmenin yüklemesinde nasıl yazıldıysa aynı adla göster; ders iki kez çıkmasın. */
function dersAdiSec(ders, bilinenDersler) {
  return bilinenDersler.find((d) => ders.esles(sade(d))) || ders.ad;
}

/**
 * @param {{id:string,class_level?:string,institution_id?:string,name?:string}[]} siniflar
 * @param {Record<string,string[]>} subjectsByClass
 * @param {{class_id:string,subject:string}[]} yuklenenler
 */
export function hazirCalismalar(siniflar, subjectsByClass = {}, yuklenenler = []) {
  const out = [];
  for (const sinif of siniflar || []) {
    const seviye = hazirSeviye(sinif);
    if (!seviye) continue;
    const bilinen = [
      ...(subjectsByClass[sinif.id] || []),
      ...yuklenenler.filter((f) => String(f.class_id) === String(sinif.id)).map((f) => f.subject)
    ];
    for (const ders of DERSLER) {
      if (!ders.siniflar.includes(seviye)) continue;
      const subject = dersAdiSec(ders, bilinen);
      for (const c of CALISMALAR) {
        if (!c.siniflar.includes(seviye)) continue;
        out.push({
          id: `${ON_EK}~${sinif.id}~${ders.key}~${c.calisma}`,
          class_id: sinif.id,
          class_name: sinif.name || '',
          teacher_user_id: '',
          teacher_name: HAZIR_YUKLEYEN,
          subject,
          donem: DONEM,
          yazili: YAZILI,
          calisma: c.calisma,
          file_name: c.ad,
          raf_adi: c.ad,
          updated_at: YAYIN,
          mine: false
        });
      }
    }
  }
  return out;
}

export function hazirIdMi(id) {
  return String(id || '').startsWith(`${ON_EK}~`);
}

export function hazirIdSinifi(id) {
  return hazirIdMi(id) ? String(id).split('~')[1] || '' : '';
}

/** İndirme adresi; sınıf bu çalışmayı görmüyorsa null. Sınıf yetkisini çağıran denetler. */
export function hazirIndirme(id, sinif) {
  if (!hazirIdMi(id)) return null;
  const [, classId, dersKey, calismaNo] = String(id).split('~');
  const seviye = hazirSeviye(sinif);
  if (!seviye || String(sinif.id) !== classId) return null;
  const ders = DERSLER.find((d) => d.key === dersKey && d.siniflar.includes(seviye));
  const c = CALISMALAR.find((x) => String(x.calisma) === calismaNo && x.siniflar.includes(seviye));
  if (!ders || !c) return null;
  const dosya = `${seviye}-sinif-${ders.slug}-1-donem-2-yazili-${c.ek}.pdf`;
  return { url: `${KOK}/${dosya}`, name: dosya };
}
