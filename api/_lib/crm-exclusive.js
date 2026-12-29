/**
 * Öğretmene özel aday: reklam → öğretmen kuralıyla bir öğretmene verilen aday
 * (is_exclusive = true) yalnız atandığı kişiye ve yöneticilere görünür.
 * Aynı veliyi hem öğretmen hem arama temsilcisi aramasın diye.
 * Ataması kaldırılırsa (assigned_user_id boş) yeniden herkese görünür.
 */
import { supabaseAdmin } from './supabase-admin.js';

/** Saf: bu kişi bu sohbeti / adayı görebilir mi */
export function canSeeExclusive(row, { userId, isAdmin = false } = {}) {
  if (isAdmin || !row || row.is_exclusive !== true) return true;
  if (!row.assigned_user_id) return true;
  return Boolean(userId) && String(row.assigned_user_id) === String(userId);
}

/** Liste sorgusunu daraltır (crm_conversations ve registration_leads) */
export function scopeExclusive(query, { userId, isAdmin = false } = {}) {
  if (isAdmin) return query;
  const uid = String(userId || '').replace(/[^A-Za-z0-9-]/g, '');
  const parts = ['is_exclusive.eq.false', 'assigned_user_id.is.null'];
  if (uid) parts.push(`assigned_user_id.eq.${uid}`);
  return query.or(parts.join(','));
}

/** Bu kişiden gizlenecek aday kimlikleri */
export async function hiddenLeadIds(institutionId, { userId, isAdmin = false } = {}) {
  const out = new Set();
  if (isAdmin) return out;
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabaseAdmin
      .from('registration_leads')
      .select('id, assigned_user_id')
      .eq('institution_id', institutionId)
      .eq('is_exclusive', true)
      .not('assigned_user_id', 'is', null)
      .order('id', { ascending: true })
      .range(from, from + size - 1);
    if (error) throw error;
    for (const l of data || []) if (String(l.assigned_user_id) !== String(userId || '')) out.add(String(l.id));
    if ((data || []).length < size) return out;
  }
}

/** Saf: yanıttaki dizilerden gizli adaya ait satırları (id ya da lead_id) çıkarır */
export function stripHidden(value, hidden) {
  if (!hidden?.size || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((v) => !(v && typeof v === 'object' && (hidden.has(String(v.lead_id ?? '')) || hidden.has(String(v.id ?? '')))))
      .map((v) => stripHidden(v, hidden));
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripHidden(v, hidden)]));
}
