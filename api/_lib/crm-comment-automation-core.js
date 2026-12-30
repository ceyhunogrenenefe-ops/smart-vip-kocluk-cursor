/**
 * Instagram yorum otomasyonu — saf eşleştirme mantığı (veritabanı / ağ yok).
 *
 * "LGS", "lgs", "Lgs", "LGS'ye", "lgs!" hepsi aynı anahtar kelimeyi tutmalı;
 * "bilgisayar" gibi içinde geçen kelimeler tutmamalı. Türkçe büyük/küçük harf
 * kuralları (I/ı, İ/i) burada özellikle önemli: toLowerCase() "LGS"i doğru
 * çevirir ama "IĞDIR" gibi girdilerde İngilizce kural yanlış sonuç verir.
 */

/** Türkçe küçük harf + şapkasız + tek boşluk. */
export function normalizeForMatch(value) {
  return String(value || '')
    .toLocaleLowerCase('tr')
    .replace(/[ıİ]/g, 'i')
    .replace(/[âÂ]/g, 'a')
    .replace(/[îÎ]/g, 'i')
    .replace(/[ûÛ]/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Metni kelimelere böler. Kesme işareti ve noktalama ayırıcı sayılır ki
 * "lgs'ye", "lgs." ve "#lgs" de "lgs" olarak görünsün.
 */
export function tokenize(value) {
  return normalizeForMatch(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Yorum metni anahtar kelimelerden birini içeriyor mu?
 * @param {string} text yorum metni
 * @param {string[]} keywords anahtar kelimeler (büyük/küçük fark etmez)
 * @param {{ wholeWord?: boolean }} [opts] wholeWord=false ise içinde geçmesi yeter
 * @returns {string|null} eşleşen anahtar kelime (girildiği hâliyle) veya null
 */
export function matchKeyword(text, keywords, opts = {}) {
  const wholeWord = opts.wholeWord !== false;
  const list = (Array.isArray(keywords) ? keywords : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  if (!list.length) return null;

  const normText = normalizeForMatch(text);
  if (!normText) return null;
  const tokens = wholeWord ? new Set(tokenize(text)) : null;

  for (const keyword of list) {
    const normKey = normalizeForMatch(keyword);
    if (!normKey) continue;

    // Çok kelimeli anahtar (“lgs kampı”) her zaman metin içinde aranır
    if (normKey.includes(' ')) {
      if (normText.includes(normKey)) return keyword;
      continue;
    }
    if (wholeWord) {
      if (tokens.has(normKey)) return keyword;
      continue;
    }
    if (normText.includes(normKey)) return keyword;
  }
  return null;
}

/**
 * Bu yoruma hangi otomasyon uygulanmalı?
 *
 * Belirli bir gönderiye tanımlı otomasyon, "tüm gönderiler" otomasyonundan
 * önce gelir; aksi hâlde genel bir kural özel kuralı gölgeler. Eşit
 * durumda önce oluşturulan kazanır, davranış öngörülebilir olsun.
 *
 * @returns {{ automation: object, keyword: string } | null}
 */
export function pickAutomation(automations, { mediaId, originalMediaId, text }) {
  const list = (Array.isArray(automations) ? automations : []).filter((a) => a && a.is_active !== false);
  if (!list.length) return null;

  const media = String(mediaId || '').trim();
  // Reklam kopyasına yazılan yorum, asıl gönderinin otomasyonunu tetikler
  const asil = String(originalMediaId || '').trim();
  const scoped = [];
  const global = [];
  for (const a of list) {
    const target = String(a.media_id || '').trim();
    if (target) {
      if ((media && target === media) || (asil && target === asil)) scoped.push(a);
    } else {
      global.push(a);
    }
  }

  const byCreated = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''));
  for (const group of [scoped.sort(byCreated), global.sort(byCreated)]) {
    for (const automation of group) {
      const keyword = matchKeyword(text, automation.keywords, {
        wholeWord: automation.match_whole_word !== false
      });
      if (keyword) return { automation, keyword };
    }
  }
  return null;
}

/**
 * Yorumun geldiği Instagram hesabında hangi otomasyonlar çalışabilir?
 *
 * - `ig_user_id` dolu otomasyon yalnız o hesaba gelen yorumlarda çalışır.
 * - `ig_user_id` boş (eski / "ana hesap") otomasyon YALNIZ yorum birincil
 *   hesaba geldiyse çalışır. Böylece mevcut otomasyonlar ek hesaplara
 *   sızmaz, ana hesapta eskisi gibi çalışmaya devam eder.
 *
 * @param {object[]} automations
 * @param {{ accountIgUserId?: string|null, isPrimary?: boolean }} account
 * @returns {object[]}
 */
export function automationsForAccount(automations, { accountIgUserId, isPrimary = true } = {}) {
  const account = String(accountIgUserId || '').trim();
  return (Array.isArray(automations) ? automations : []).filter((a) => {
    if (!a) return false;
    const target = String(a.ig_user_id || '').trim();
    if (!target) return isPrimary === true;
    return Boolean(account) && target === account;
  });
}

/** Mesaj metnindeki yer tutucular. */
export function renderAutomationText(template, { username = '', keyword = '' } = {}) {
  return String(template || '')
    .replace(/\{\{\s*username\s*\}\}/gi, username ? `@${String(username).replace(/^@/, '')}` : '')
    .replace(/\{\{\s*keyword\s*\}\}/gi, keyword || '')
    .trim();
}

/**
 * Mesaj metnindeki ilk bağlantıyı çıkarır.
 *
 * Neden: aynı PDF iki ayrı otomasyonda tanımlıysa (farklı gönderi, aynı
 * anahtar kelime) aynı kişi aynı belgeyi iki kez alıyordu — `once_per_user`
 * yalnız kendi otomasyonu içinde koruyor. Bağlantı, otomasyonlar arası
 * tekilleştirme anahtarıdır.
 */
export function mesajdakiBagi(metin) {
  const m = String(metin || '').match(/https?:\/\/[^\s<>"']+/);
  if (!m) return null;
  // Sondaki noktalama bağlantının parçası değildir
  return m[0].replace(/[.,;:!?)\]]+$/, '');
}

/** Yalnız "takip et" daveti gitmiş, PDF'in GİTMEDİĞİ aşamalar. */
const PDF_GITMEDI = new Set(['invite_sent', 'unverified', 'unsupported']);
/** Art arda yazılan yorumlara ikinci davet gitmesin. */
export const DAVET_ARALIGI_MS = 60 * 60 * 1000;

/**
 * Bu kişiye yeniden mesaj gitmemeli mi?
 *
 * Neden (Aralık 2026): takip daveti de dm_status='sent' yazıldığı için, daveti
 * alıp adımı tamamlamayan kişi yeni bir videoya yorum yazınca hiç mesaj
 * almıyordu. PDF gerçekten gittiyse engellenir; yalnız davet gittiyse YENİ
 * yorumda davet yinelenir.
 *
 * @param {Array<{follow_state?: string|null, created_at?: string}>} gonderilenler dm_status='sent' kayıtlar
 * @param {{ davetDeSayilir?: boolean, simdi?: number }} [opts] davetDeSayilir:
 *   telafi eski yorumları tarar; davet almış kişiye kendiliğinden yazmasın.
 */
export function tekrarGonderilmesin(gonderilenler, { davetDeSayilir = false, simdi = Date.now() } = {}) {
  return (gonderilenler || []).some((l) => {
    if (davetDeSayilir || !PDF_GITMEDI.has(String(l?.follow_state || ''))) return true;
    return simdi - Date.parse(l.created_at || '') < DAVET_ARALIGI_MS;
  });
}
