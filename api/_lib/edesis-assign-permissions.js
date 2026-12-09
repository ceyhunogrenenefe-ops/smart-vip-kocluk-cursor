/**
 * Edesis deneme atama yetkisi (Aralık 2026).
 * Süper admin, admin ve eğitim koçu (coach) atama yapabilir: sınıf ("Tüm Sınıf")
 * veya belirli öğrenci(ler). Koç kurum sınırı içinde kalır (kurum filtresi ayrıca uygulanır).
 */
const ASSIGN_ROLES = new Set(['super_admin', 'admin', 'coach']);

export function canAssignEdesisExam(actor, tags) {
  const list = Array.isArray(tags) ? tags : [];
  return list.some((t) => ASSIGN_ROLES.has(t)) || ASSIGN_ROLES.has(String(actor?.role || ''));
}

/**
 * Atama penceresindeki öğrenci listesi: koç da süper admin/admin gibi kurumundaki
 * tüm aktif öğrencileri görür (yalnız bu pencere için; diğer Edesis ekranları değişmez).
 */
export function filterAssignTargetStudents(students, actor, tags) {
  const list = Array.isArray(students) ? [...students] : [];
  const isSuper = (Array.isArray(tags) && tags.includes('super_admin')) || actor?.role === 'super_admin';
  const inst = actor?.institution_id;
  const out = inst && !isSuper ? list.filter((s) => !s.institution_id || s.institution_id === inst) : list;
  out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr', { sensitivity: 'base' }));
  return out;
}
