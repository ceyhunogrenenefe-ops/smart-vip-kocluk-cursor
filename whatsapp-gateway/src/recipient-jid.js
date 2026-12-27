/**
 * onWhatsApp cevabından gönderim adresini seçer.
 *
 * WhatsApp kişileri artık LID ile tanıyor. Telefon numarasına (…@s.whatsapp.net) şifrelenen mesajı
 * alıcının cihazları ilk seferde açamıyor («Mesaj bekleniyor») ve LID üzerinden tekrar istiyor.
 * Bu yüzden LID varsa doğrudan ona gönderilir; yoksa eskisi gibi numaraya.
 */
export function pickRecipientJid(hit, fallbackPn) {
  const lid = String(hit?.lid || '').trim();
  if (/^\d+@lid$/.test(lid)) return lid;
  return String(hit?.jid || '').trim() || fallbackPn;
}
