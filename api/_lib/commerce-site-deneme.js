/**
 * Sitede kartla ödenen deneme kulübünün satıcıya düşen siparişi.
 * Hediye değildir (veli ödedi); ayrı kodla işaretlenir ki CRM listesinde ikinci kez görünmesin.
 */
export const SITE_CLUB_PROVIDER = 'site';
export const SITE_CLUB_COUPON_CODE = 'SITE-DENEME';
const LABEL = 'SİTEDEN ÖDENDİ (deneme kulübü)';

const clean = (v, max = 160) =>
  String(v || '')
    .replace(/[·|\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Aynı ödemenin aynı öğrencisi için tekil iz: «Site: ZRT123-1.» (nokta: -1 ile -10 karışmasın) */
export function siteClubRef(merchantOid, index = 0) {
  const oid = String(merchantOid || '').replace(/[^A-Za-z0-9-]/g, '');
  if (!oid) throw new Error('Ödeme numarası yok');
  return `Site: ${oid}-${Number(index) + 1}.`;
}

export function siteClubOrderNotes({ studentName, altPhone, cargoNote, ref } = {}) {
  return [
    LABEL,
    clean(studentName, 120) && `Öğrenci: ${clean(studentName, 120)}`,
    clean(altPhone, 30) && `Yedek tel: ${clean(altPhone, 30)}`,
    clean(cargoNote) && `Kargo notu: ${clean(cargoNote)}`,
    ref,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function isSiteClubOrder(order) {
  if (!order) return false;
  return String(order.coupon_code || '') === SITE_CLUB_COUPON_CODE || String(order.notes || '').startsWith(LABEL);
}
