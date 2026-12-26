/**
 * Kampanya mesajı istemeyenler.
 *
 * Müşteri "İPTAL" (ya da açıkça "mesaj göndermeyin") yazarsa sohbete
 * "Mesaj istemiyor" etiketi konur. Etiketli kişiler toplu mesaj listesine
 * girmez, gönderim ucu, Instagram takip mesajı ve karşılama hatırlatması da
 * onları atlar. Kişinin kendi yazdığına cevap verilmeye devam edilir. Tek doğru kaynak etikettir: temsilci
 * gelen kutusundan elle ekleyebilir veya kaldırabilir.
 */
import { foldTr } from './turkish-search.js';

/** Konuşma etiketi — gelen kutusunda "Etiketler" altında görünür. */
export const OPT_OUT_TAG = 'Mesaj istemiyor';
export const OPT_OUT_ERROR = 'Mesaj istemiyor (İPTAL yazmış), gönderilmedi';

function normalize(value) {
  return foldTr(String(value || ''))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "iptal" yalnız tek başınayken sayılır: "randevumu iptal edin" kampanya iptali değildir. */
const EXACT = new Set([
  'iptal',
  'iptal et',
  'iptal edin',
  'iptal ediniz',
  'iptal lutfen',
  'lutfen iptal',
  'lutfen iptal edin',
  'iptal istiyorum'
]);

const PATTERNS = [
  /\b(mesaj|reklam|kampanya)[a-z]*( [a-z0-9]+){0,2} (istemiyorum|istemiyoruz|(gonder|yolla|at)m[ae]y(in|iniz))\b/,
  /\brahatsiz etmey(in|iniz)\b/
];

/** Müşteri kampanya mesajı istemediğini mi yazdı? */
export function isOptOutText(body) {
  const text = normalize(body);
  if (!text || text.length > 200) return false;
  return EXACT.has(text) || PATTERNS.some((re) => re.test(text));
}

export function hasOptOutTag(metadata) {
  const tags = Array.isArray(metadata?.tags) ? metadata.tags : [];
  const wanted = normalize(OPT_OUT_TAG);
  return tags.some((t) => normalize(t) === wanted);
}

/** Konuşma metadata'sına etiketi ekler (var olan etiketler korunur). */
export function withOptOutTag(metadata, at = new Date().toISOString()) {
  const meta = metadata && typeof metadata === 'object' ? { ...metadata } : {};
  if (hasOptOutTag(meta)) return meta;
  meta.tags = [...(Array.isArray(meta.tags) ? meta.tags.map((t) => String(t)) : []), OPT_OUT_TAG];
  meta.opt_out_at = at;
  return meta;
}

function phoneKey(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/** Etiketli konuşmalardan engel kümesi: aday kimliği, WhatsApp telefonu, Instagram kullanıcısı. */
export function buildOptOutIndex(conversations) {
  const leadIds = new Set();
  const phones = new Set();
  const igUserIds = new Set();
  for (const c of conversations || []) {
    if (!hasOptOutTag(c?.metadata)) continue;
    if (c.lead_id) leadIds.add(String(c.lead_id));
    const phone = c.channel === 'whatsapp' ? phoneKey(c.contact_identifier) : '';
    if (phone) phones.add(phone);
    if (c.channel === 'instagram' && c.contact_identifier) igUserIds.add(String(c.contact_identifier).trim());
  }
  return { leadIds, phones, igUserIds };
}

/** Aynı kişi iki kez kayıtlı olabilir: aday kimliği tutmasa da telefon eşleşirse engellenir. */
export function isLeadOptedOut(lead, index) {
  if (!lead || !index) return false;
  if (index.leadIds.has(String(lead.id))) return true;
  return [lead.normalized_phone, lead.phone].some((p) => {
    const key = phoneKey(p);
    return Boolean(key) && index.phones.has(key);
  });
}

const PAGE = 1000;

/** Okunamazsa hata fırlatır: engel listesi bilinmeden mesaj gitmesin. Kurum verilmezse hepsi okunur. */
export async function loadOptOutIndex(db, institutionId = null) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let q = db
      .from('crm_conversations')
      .select('id, lead_id, channel, contact_identifier, metadata')
      .ilike('metadata->>tags', `%${OPT_OUT_TAG}%`);
    if (institutionId) q = q.eq('institution_id', String(institutionId));
    const { data, error } = await q.order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < PAGE) break;
  }
  return buildOptOutIndex(rows);
}
