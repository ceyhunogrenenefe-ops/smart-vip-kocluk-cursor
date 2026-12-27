/**
 * Özel ders tanımlarken "dersi hangi öğretmen verecek?" kuralı.
 *
 * Yönetici her zaman başka öğretmen seçebilir. Koç/öğretmen hesabı ancak `user_manager`
 * (Kullanıcı Yönetimi) etiketi varsa seçebilir; seçtiği kişi kendi kurumundan, aktif bir
 * öğretmen/koç olmalıdır. Diğerlerinde ders, eskisi gibi tanımlayanın adına yazılır.
 */
import { USER_MANAGER_ROLE } from './user-manager-scope.js';

const norm = (v) => String(v || '').trim().toLowerCase();

export function tagsMayChooseLessonTeacher(tags) {
  return [...(tags || [])].map(norm).includes(USER_MANAGER_ROLE);
}

/** @returns {string|null} hata metni; uygunsa null */
export function chosenLessonTeacherError(actor, target) {
  if (!target) return 'Seçilen öğretmen bulunamadı.';
  const roles = new Set([target.role, ...(Array.isArray(target.roles) ? target.roles : [])].map(norm));
  if (!roles.has('teacher') && !roles.has('coach')) return 'Bu kullanıcı öğretmen olarak atanamaz.';
  if (target.is_active === false) return 'Seçilen öğretmenin hesabı pasif.';
  const own = String(actor?.institution_id || '').trim();
  if (!own || own !== String(target.institution_id || '').trim()) return 'Seçilen öğretmen kurumunuzda değil.';
  return null;
}

/**
 * @param {{ actor: object, requestedId: unknown,
 *   loadTags: (sub: string) => Promise<Iterable<string>>,
 *   loadUser: (id: string) => Promise<object|null> }} args
 * @returns {Promise<{ teacherId: string } | { error: string, status: number }>}
 */
export async function resolveLessonTeacherId({ actor, requestedId, loadTags, loadUser }) {
  const own = String(actor?.sub || '');
  const requested = String(requestedId || '').trim();
  if (!requested || requested === own) return { teacherId: own };
  if (actor.role === 'super_admin' || actor.role === 'admin') return { teacherId: requested };
  if (!tagsMayChooseLessonTeacher(await loadTags(own))) return { teacherId: own };
  const error = chosenLessonTeacherError(actor, await loadUser(requested));
  return error ? { error, status: 400 } : { teacherId: requested };
}
