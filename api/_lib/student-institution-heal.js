import { supabaseAdmin } from './supabase-admin.js';

/**
 * Kurumu boş kalan öğrenciyi tamamlar.
 *
 * Kurumsuz öğrenci (institution_id = NULL) sınıf / ders seçme ekranlarında listelenmez;
 * örn. 4B'de 8 öğrenci varken 7'si görünür. Bu yardımcılar boş kurumu güvenilir bir
 * kaynaktan doldurur ve dolu kurumu asla değiştirmez.
 */

function cleanId(v) {
  const s = String(v ?? '').trim();
  return s.length ? s : null;
}

async function userInstitution(userId) {
  const id = cleanId(userId);
  if (!id) return null;
  const { data } = await supabaseAdmin.from('users').select('institution_id').eq('id', id).maybeSingle();
  return cleanId(data?.institution_id);
}

/**
 * Sırayla: bağlı kullanıcı hesabının kurumu → koçun kurumu.
 * @returns {Promise<string|null>}
 */
export async function inferStudentInstitutionId({ userId, coachId } = {}) {
  return (await userInstitution(userId)) || (await userInstitution(coachId)) || null;
}

/**
 * Öğrenci (ve bağlı öğrenci kullanıcı hesabı) kurumsuzsa verilen kurumu yazar.
 * Hata fırlatmaz; ana işlemi bozmamak için yalnız uyarı loglar.
 */
export async function fillMissingStudentInstitution(studentIds, institutionId) {
  const inst = cleanId(institutionId);
  const ids = [...new Set((studentIds || []).map(cleanId).filter(Boolean))];
  if (!inst || !ids.length) return { updated: 0 };
  try {
    const { data: rows } = await supabaseAdmin
      .from('students')
      .select('id,user_id,institution_id')
      .in('id', ids);
    const missing = (rows || []).filter((r) => !cleanId(r.institution_id));
    if (!missing.length) return { updated: 0 };
    const now = new Date().toISOString();
    await supabaseAdmin
      .from('students')
      .update({ institution_id: inst, updated_at: now })
      .in(
        'id',
        missing.map((r) => r.id)
      )
      .is('institution_id', null);
    const userIds = missing.map((r) => cleanId(r.user_id)).filter(Boolean);
    if (userIds.length) {
      await supabaseAdmin
        .from('users')
        .update({ institution_id: inst, updated_at: now })
        .in('id', userIds)
        .eq('role', 'student')
        .is('institution_id', null);
    }
    return { updated: missing.length };
  } catch (e) {
    console.warn('[student-institution-heal]', e instanceof Error ? e.message : e);
    return { updated: 0 };
  }
}
