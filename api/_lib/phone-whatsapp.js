/** TR / uluslararası telefon → +… E.164 (Graph/Meta öncesi normalize). */
export function normalizePhoneToE164(phone) {
  const digits = String(phone || '')
    .replace(/^whatsapp:/i, '')
    .replace(/\D/g, '');
  if (!digits) return null;
  let d = digits;
  // Yanlışlıkla +1 ile birleşmiş TR cep: 1520xxxxxxx (11 hane) → 90520xxxxxxx
  if (d.length === 11 && d.startsWith('1') && /^5\d{9}$/.test(d.slice(1))) {
    d = d.slice(1);
  }
  if (d.length === 12 && /^015\d{9}$/.test(d)) {
    d = `90${d.slice(2)}`;
  }
  if (d.startsWith('90') && d.length >= 12) return `+${d}`;
  // Yalnızca TR cep (05xx…) — Almanya vb. 0 ile başlayan 11 hane yanlışlıkla +90 olmasın
  if (d.startsWith('0') && d.length === 11 && d[1] === '5') return `+90${d.slice(1)}`;
  if (d.length === 10 && d.startsWith('5')) return `+90${d}`;
  if (d.length >= 10 && d.length <= 15) return `+${d}`;
  return null;
}

/** Meta Cloud API `to` alanı: ülke kodu ile rakamlar, + olmadan */
/**
 * WhatsApp işletmeye özel kullanıcı kimliği (BSUID): kullanıcı numarasını gizlediğinde
 * Meta telefon yerine bunu yollar. Biçim: ülke kodu + nokta + harf/rakam (ör. TR.123…, US.ENT.…).
 * Rakamlarına ayrılırsa başka birinin telefonu gibi görünür — asla numaraya çevrilmemeli.
 */
export function isWhatsAppBsuid(value) {
  return /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(String(value || '').trim());
}

/** Meta mesaj gövdesi için alıcı alanı: numara → { to }, BSUID → { recipient }. */
export function metaRecipientField(toOrBsuid) {
  const raw = String(toOrBsuid || '').trim();
  if (isWhatsAppBsuid(raw)) return { recipient: raw };
  return { to: raw };
}

export function normalizePhoneDigitsForMeta(e164OrRaw) {
  if (isWhatsAppBsuid(e164OrRaw)) return String(e164OrRaw).trim();
  const d = String(e164OrRaw || '')
    .replace(/^whatsapp:/i, '')
    .replace(/\D/g, '');
  return d || null;
}
