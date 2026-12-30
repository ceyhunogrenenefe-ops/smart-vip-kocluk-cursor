import { normalizedUserRolesFromDb } from './user-roles-fetch.js';

const norm = (v) => String(v || '').trim().toLowerCase();

function roleSetOf(actor, tags) {
  return new Set([norm(actor?.role), ...(Array.isArray(tags) ? tags : []).map(norm)].filter(Boolean));
}

/**
 * Aktör "yalnız kendi öğrencileri" kapsamında mı?
 * Koç + yönetici çift rolünde yönetici önceliklidir: kurumundaki bütün öğrencilere erişir.
 * Kurumu tanımlı olmayan yönetici genişletilmez (kurum süzgeci uygulanamaz), koç kapsamında kalır.
 */
export function isCoachScopedActor(actor, tags) {
  const roles = roleSetOf(actor, tags);
  if (roles.has('super_admin') || !roles.has('coach')) return false;
  if (roles.has('admin') && String(actor?.institution_id || '').trim()) return false;
  return true;
}

/**
 * Asıl rolü koç, ek rolü yönetici olan aktörü öğrenci erişim kontrolünde yönetici olarak ele alır.
 * Ek rol token'dan değil veritabanından okunur; diğer roller aynen döner.
 */
export async function asAdminIfCoachAdmin(actor, loadRoles = normalizedUserRolesFromDb) {
  if (norm(actor?.role) !== 'coach' || !String(actor?.institution_id || '').trim()) return actor;
  const roles = (await loadRoles(actor.sub)) || [];
  return roles.map(norm).includes('admin') ? { ...actor, role: 'admin' } : actor;
}

/**
 * Erişim kontrolünü önce aktörün kendi rolüyle, reddedilirse (koç + yönetici ise) yönetici olarak yapar.
 * Böylece koçun kendi öğrencisine erişimi hiçbir durumda daralmaz. `check` boolean ya da { ok } döner.
 */
export async function checkAsCoachThenAdmin(actor, check, loadRoles = normalizedUserRolesFromDb) {
  const own = await check(actor);
  if (own === true || own?.ok) return own;
  const promoted = await asAdminIfCoachAdmin(actor, loadRoles);
  return promoted === actor ? own : check(promoted);
}
