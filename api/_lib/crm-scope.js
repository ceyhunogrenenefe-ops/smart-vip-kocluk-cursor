/**
 * CRM kurum sınırı — tek kural.
 *
 * - super_admin: istediği kurumu seçebilir (?institution_id=). Seçmezse
 *   `superAdminDefault` döner (çoğu uçta null = kurum filtresi yok, eski davranış).
 * - Diğer herkes (admin dahil): YALNIZ kendi kurumu. İstekte başka kurum
 *   gelirse yok sayılır. Kurumu bulunamazsa null döner ve çağıran erişimi
 *   reddetmelidir — kurumsuz kullanıcı artık ana hesap sayılmaz.
 *
 * Ana hesabın (platform) personeli users.institution_id = platform kurumunda
 * kayıtlıdır; bu yüzden ana hesap davranışı değişmez.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID } from './quota-enforce.js';

export { PLATFORM_PRIMARY_INSTITUTION_ID };

export function isSuperAdmin(roleSet) {
  return Boolean(roleSet && typeof roleSet.has === 'function' && roleSet.has('super_admin'));
}

/** Aktörün kendi kurumu: JWT → users tablosu. Bulunamazsa null. */
export async function actorOwnInstitutionId(actor) {
  const fromJwt = String(actor?.institution_id || '').trim();
  if (fromJwt) return fromJwt;
  const sub = String(actor?.sub || '').trim();
  if (!sub) return null;
  try {
    const { data } = await supabaseAdmin.from('users').select('institution_id').eq('id', sub).maybeSingle();
    const id = String(data?.institution_id || '').trim();
    return id || null;
  } catch {
    return null;
  }
}

/**
 * İsteğin çalışacağı kurum.
 * @param {object} actor
 * @param {Set<string>} roleSet
 * @param {string|null|undefined} requested  ?institution_id= / body.institution_id
 * @param {{ superAdminDefault?: string|null }} [opts]
 */
export async function resolveCrmInstitution(actor, roleSet, requested, { superAdminDefault = null } = {}) {
  const want = String(requested || '').trim();
  if (isSuperAdmin(roleSet)) {
    if (want) return want;
    const own = await actorOwnInstitutionId(actor);
    return own || superAdminDefault;
  }
  return actorOwnInstitutionId(actor);
}

/** Ana hesabın genel Meta/WhatsApp/site ayarlarına dokunabilir mi? */
export async function isPlatformOperator(actor, roleSet) {
  if (isSuperAdmin(roleSet)) return true;
  const own = await actorOwnInstitutionId(actor);
  return own === PLATFORM_PRIMARY_INSTITUTION_ID;
}

/** Kayıt bu kuruma mı ait? super_admin her kurumu görür. */
export function sameInstitutionOrSuper(roleSet, rowInstitutionId, institutionId) {
  if (isSuperAdmin(roleSet)) return true;
  const a = String(rowInstitutionId || '').trim();
  const b = String(institutionId || '').trim();
  return Boolean(a && b && a === b);
}
