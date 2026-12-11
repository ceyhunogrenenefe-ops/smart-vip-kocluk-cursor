/**
 * Veli paneli — saf yardımcılar (DB yok, test edilebilir).
 *
 * Kullanıcı adı = velinin cep telefonu. Kimlik anahtarı telefonun son 10 hanesidir
 * (5xxxxxxxxx); 0532…, +90 532…, 90532… hepsi aynı hesaba düşer.
 */
import crypto from 'crypto';

/** Telefon → '5xxxxxxxxx' (TR cep) veya null. */
export function parentPhoneKey(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const last10 = digits.slice(-10);
  return /^5\d{9}$/.test(last10) ? last10 : null;
}

/** Giriş alanına yazılan değer telefon mu? (e-posta değil, en az 10 rakam) */
export function looksLikePhoneLogin(identifier) {
  const s = String(identifier ?? '').trim();
  if (!s || s.includes('@')) return false;
  if (!/^[\d\s()+\-.]+$/.test(s)) return false;
  return parentPhoneKey(s) !== null;
}

export function parentUserIdForPhoneKey(phoneKey) {
  return `parent-${phoneKey}`;
}

/** users.email zorunlu ve benzersiz: velinin bilmesi gerekmeyen iç adres. */
export function parentInternalEmail(phoneKey) {
  return `veli-${phoneKey}@veli.smartkocluk.local`;
}

/** '5321234567' → '0532 123 45 67' */
export function formatPhoneKeyTr(phoneKey) {
  const k = String(phoneKey || '');
  if (!/^5\d{9}$/.test(k)) return k;
  return `0${k.slice(0, 3)} ${k.slice(3, 6)} ${k.slice(6, 8)} ${k.slice(8, 10)}`;
}

/** 6 haneli, baştaki sıfırı olmayan rastgele ilk şifre (WhatsApp'tan okunması kolay). */
export function generateParentPassword() {
  return String(crypto.randomInt(100000, 1000000));
}

/** Velinin kendi belirlediği şifre kuralı. */
export function validateNewParentPassword(pw) {
  const s = String(pw ?? '');
  if (s.length < 6) return 'Şifre en az 6 karakter olmalı.';
  if (s.length > 64) return 'Şifre en fazla 64 karakter olabilir.';
  if (/^\s|\s$/.test(s)) return 'Şifrenin başında/sonunda boşluk olmamalı.';
  return null;
}

/**
 * Öğrenci satırlarını veli telefonuna göre grupla.
 * Arşivdeki (deleted_at dolu) ya da kaydı silinmiş öğrenciler dahil edilmez.
 * @param {Array<{id:string,name?:string,parent_name?:string,parent_phone?:string,institution_id?:string,deleted_at?:string|null,class_level?:string}>} students
 * @returns {Map<string, {phoneKey:string, parentName:string, institutionId:string|null, students:Array<object>}>}
 */
export function groupStudentsByParentPhone(students) {
  const out = new Map();
  for (const s of Array.isArray(students) ? students : []) {
    if (!s || s.deleted_at) continue;
    const key = parentPhoneKey(s.parent_phone);
    if (!key) continue;
    let g = out.get(key);
    if (!g) {
      g = { phoneKey: key, parentName: '', institutionId: s.institution_id || null, students: [] };
      out.set(key, g);
    }
    if (!g.parentName && String(s.parent_name || '').trim()) g.parentName = String(s.parent_name).trim();
    if (!g.institutionId && s.institution_id) g.institutionId = s.institution_id;
    g.students.push(s);
  }
  for (const g of out.values()) {
    g.students.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr'));
  }
  return out;
}

function joinNamesTr(names) {
  const list = names.map((n) => String(n || '').trim()).filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} ve ${list[list.length - 1]}`;
}

/** WhatsApp ile gönderilecek giriş bilgisi mesajı. */
export function buildParentCredentialsMessage({ parentName, studentNames, phoneKey, password, loginUrl, institutionName }) {
  const hitap = String(parentName || '').trim() ? `Sayın ${String(parentName).trim()},` : 'Sayın Veli,';
  const kurum = String(institutionName || '').trim() || 'Smart Koçluk';
  const ogrenci = joinNamesTr(Array.isArray(studentNames) ? studentNames : []);
  const kimin = ogrenci ? `${ogrenci} için ` : '';
  return [
    hitap,
    '',
    `${kurum} veli paneliniz hazır. ${kimin}devamsızlık, deneme sonuçları, yazılı notları ve ders programını buradan takip edebilir; kitap siparişi verebilir ve bize istek/sorularınızı iletebilirsiniz.`,
    '',
    `Giriş: ${loginUrl}`,
    `Kullanıcı adı: ${formatPhoneKeyTr(phoneKey)}`,
    `Şifre: ${password}`,
    '',
    'İlk girişte kendi şifrenizi belirlemeniz istenecek.'
  ].join('\n');
}

/** Talep cevaplandığında veliye giden kısa bildirim. */
export function buildParentRequestReplyMessage({ parentName, reply, loginUrl }) {
  const hitap = String(parentName || '').trim() ? `Sayın ${String(parentName).trim()},` : 'Sayın Veli,';
  return [
    hitap,
    '',
    'Veli panelinden ilettiğiniz talebe cevap verildi:',
    '',
    String(reply || '').trim(),
    '',
    `Panel: ${loginUrl}`
  ].join('\n');
}

export const PARENT_REQUEST_CATEGORIES = ['istek', 'soru', 'oneri', 'sikayet'];
export const PARENT_REQUEST_STATUSES = ['new', 'in_progress', 'answered', 'closed'];

/** Giriş linki: yalnız https ve bilinen biçim; değilse varsayılan. */
export function resolveParentLoginUrl(candidate, fallback = 'https://www.dersonlinevipkocluk.com') {
  const fb = String(fallback || '').replace(/\/+$/, '');
  const raw = String(candidate || '').trim();
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return `${fb}/login`;
    if (/(^|\.)localhost$|vercel\.app$/i.test(u.hostname)) return `${fb}/login`;
    return `${u.origin}/login`;
  } catch {
    return `${fb}/login`;
  }
}

/** Yazılı notu girişi doğrulaması (öğrenci ekranıyla aynı alanlar). */
export function normalizeParentWrittenExamInput(body) {
  const subject = String(body?.subject ?? '').trim();
  const semester = Number(body?.semester);
  const examType = String(body?.exam_type ?? body?.examType ?? '').trim();
  const score = Number(body?.score);
  if (!subject || subject.length > 80) return { error: 'Ders seçin.' };
  if (semester !== 1 && semester !== 2) return { error: 'Dönem 1 veya 2 olmalı.' };
  if (examType !== '1. Yazılı' && examType !== '2. Yazılı') return { error: 'Yazılı 1 veya 2 olmalı.' };
  if (!Number.isFinite(score) || !Number.isInteger(score) || score < 0 || score > 100) {
    return { error: 'Not 0 ile 100 arasında tam sayı olmalı.' };
  }
  return { value: { subject, semester, exam_type: examType, score } };
}

/** Gateway / WhatsApp hata kodlarını yöneticinin anlayacağı Türkçeye çevirir (veli gönderimi). */
export function humanizeParentSendError(err) {
  const raw = String(err || '').trim();
  const low = raw.toLowerCase();
  if (!raw) return 'Gönderilemedi.';
  if (low === 'bad-request' || low.includes('bad-request') || low.includes('bad request')) {
    return 'WhatsApp mesajı reddetti (bad-request). Birkaç dakika sonra tekrar deneyin; sürerse WhatsApp bağlantı sunucusunun kontrol edilmesi gerekir.';
  }
  if (low.includes('session_not_connected') || low.includes('bağlı değil')) {
    return 'Gönderecek WhatsApp hattı bağlı değil. WhatsApp ayarlarından hattı QR ile bağlayıp tekrar deneyin.';
  }
  if (low.includes('number_not_on_whatsapp')) {
    return 'Bu numara WhatsApp kullanmıyor görünüyor. Öğrenci kartındaki veli telefonunu kontrol edin.';
  }
  if (low.includes('timeout') || low.includes('zaman aşımı')) {
    return 'WhatsApp zamanında yanıt vermedi. Birkaç dakika sonra tekrar deneyin.';
  }
  return raw;
}
