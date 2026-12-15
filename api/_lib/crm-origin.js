/**
 * CRM kaynak (origin) ayrımı — gelen kutusu ve pipeline süzgeci.
 *
 * Asıl hesap veritabanında yapılır (sql/2026-12-15-crm-origin.sql:
 * crm_origin_from_source + tetikleyiciler). Bu dosya aynı kuralın JS kopyası
 * ve süzgeçte kabul edilen değerlerin listesidir; test ile SQL'le aynı
 * kaldığı denetlenir.
 *
 *   comment : Instagram/Facebook yorumundan ya da yorum → PDF otomasyonundan
 *   ad      : reklamdan (Click-to-DM / Click-to-WhatsApp, reklam formu)
 *   organic : normal mesaj
 *   other   : (yalnız kart) web formu, telefon, excel, referans
 */

export const CRM_ORIGINS = new Set(['comment', 'ad', 'organic']);
export const LEAD_ORIGINS = new Set(['comment', 'ad', 'organic', 'other']);

const COMMENT_SOURCES = new Set(['instagram_comment', 'instagram_live_comment', 'facebook_comment']);
const AD_SOURCES = new Set(['ad', 'instagram_ad', 'facebook_ad']);

/** crm_conversations.ad_source_data → comment | ad | organic */
export function originFromSource(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'organic';
  const source = String(d.source ?? '');
  const sourceType = String(d.source_type ?? '');
  if (COMMENT_SOURCES.has(source) || sourceType === 'post_comment') return 'comment';
  if (
    'ad_id' in d ||
    'ctwa_clid' in d ||
    'campaign_id' in d ||
    'ads_context_data' in d ||
    sourceType.startsWith('ad') ||
    sourceType === 'instagram_ad' ||
    AD_SOURCES.has(source)
  ) {
    return 'ad';
  }
  return 'organic';
}

/** Süzgeç parametresi → geçerli değer ya da '' (süzgeç yok) */
export function parseOriginFilter(raw, allowed = CRM_ORIGINS) {
  const v = String(raw ?? '').trim();
  return allowed.has(v) ? v : '';
}
